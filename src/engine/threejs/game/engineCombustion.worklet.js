// The audio thread's own names, read from its global scope.
const { sampleRate, AudioWorkletProcessor, registerProcessor } = globalThis;
/* Self-contained audio-thread module. No oscillator nodes, timers, network calls or per-event node allocation. */
const TAU = Math.PI * 2;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const smooth = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
// Level the actual exhaust energy rather than an RPM lookup: resonance changes with load and boost too.

class Resonator {
  constructor(type, frequency, q) {
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
    this.configure(type, frequency, q);
  }
  configure(type, frequency, q) {
    const angle = TAU * Math.min(frequency, sampleRate * 0.44) / sampleRate;
    const c = Math.cos(angle), alpha = Math.sin(angle) / (2 * q), a0 = 1 + alpha;
    if (type === "bandpass") {
      this.b0 = alpha / a0; this.b1 = 0; this.b2 = -alpha / a0;
    } else if (type === "highpass") {
      this.b0 = (1 + c) / (2 * a0); this.b1 = -(1 + c) / a0; this.b2 = this.b0;
    } else {
      this.b0 = (1 - c) / (2 * a0); this.b1 = (1 - c) / a0; this.b2 = this.b0;
    }
    this.a1 = -2 * c / a0; this.a2 = (1 - alpha) / a0;
  }
  tick(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
  clear() { this.x1 = this.x2 = this.y1 = this.y2 = 0; }
}

class CombustionProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "rpm", defaultValue: 1500, minValue: 1500, maxValue: 8500, automationRate: "k-rate" },
      { name: "load", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "pace", defaultValue: 0, minValue: 0, maxValue: 1.6, automationRate: "k-rate" },
      { name: "boost", defaultValue: 0, minValue: 0, maxValue: 2, automationRate: "k-rate" },
      { name: "cut", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "blip", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "running", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "countdown", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
    ];
  }

  constructor() {
    super();
    this.seed = 0x65ac2d19;
    this.alive = true;
    this.rpm = 1500;
    this.enginePower = 0.05;
    this.revLevel = 1;
    this.gate = 0;
    this.clock = 0;
    this.nextFire = 1;
    this.firingCount = 0;
    this.subPhase = 0;
    this.resetLeft = 0;
    this.resetLength = Math.ceil(sampleRate * 0.015);
    this.ring = new Float32Array(2 ** Math.ceil(Math.log2(sampleRate * 0.09)));
    this.mask = this.ring.length - 1;
    this.cursor = 0;
    this.pipe = new Float32Array(Math.ceil(sampleRate * 0.025));
    this.pipeCursor = 0;
    this.pipeDamped = 0;
    this.intakeNoise = 0;
    this.popArmed = false;
    this.pops = 0;
    this.nextPop = 0;
    // Smaller cylinder-to-cylinder differences prevent a repeating lumpy/wobbling envelope.
    this.cylinderLevel = [1, 0.96, 0.99, 1.02, 0.97, 1.01, 0.96, 1];
    this.cylinderTime = [0.002, -0.005, 0.0036, -0.0016, 0.0044, -0.0032, 0.0016, -0.0018];
    // Short sine thumps with colored air inside their decay, generated once into reusable kernels.
    this.deep = Array.from({ length: 8 }, (_, i) => this.thump(114 + i * 1.7, 0.034, 0.0065, 0.07));
    this.open = Array.from({ length: 8 }, (_, i) => this.thump(194 + i * 2.1, 0.03, 0.0055, 0.11));
    // Broadband firing detail supplies real high-end energy, not just EQ on low sine thumps.
    // Short, varied bursts keep the extra clarity tied to combustion rather than a steady whine.
    this.edge = Array.from({ length: 8 }, (_, i) => this.thump(1650 + i * 115, 0.008, 0.0016, 0.06, 0.0004, 0.25));
    this.burble = this.thump(88, 0.042, 0.009, 0.045);
    this.pop = this.thump(96, 0.055, 0.012, 0.15);
    this.chest = new Resonator("bandpass", 120, 0.85);
    this.throat = new Resonator("bandpass", 400, 1.05);
    this.exhaustTone = new Resonator("lowpass", 1800, 0.65);
    this.intakeHigh = new Resonator("highpass", 280, 0.7);
    this.surgeBand = new Resonator("bandpass", 950, 0.8);
    this.surgeLow = new Resonator("lowpass", 1500, 0.7);
    this.surgeHigh = new Resonator("highpass", 600, 0.7);
    this.dc = new Resonator("highpass", 28, 0.7);
    this.ceilingA = new Resonator("lowpass", 11000, 0.707);
    this.ceilingB = new Resonator("lowpass", 11000, 0.707);
    this.filters = [this.chest, this.throat, this.exhaustTone, this.intakeHigh, this.surgeBand, this.surgeLow, this.surgeHigh, this.dc, this.ceilingA, this.ceilingB];
    this.port.onmessage = ({ data }) => {
      if (data.type === "dispose") { this.alive = false; this.port.onmessage = null; }
      else if (data.type === "reset") this.resetLeft = this.resetLength;
    };
  }

  random() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  thump(frequency, seconds, decay, air, attack = 0.0008, overtones = 1) {
    const buffer = new Float32Array(Math.ceil(sampleRate * seconds));
    const envelope = new Float32Array(buffer.length);
    let colored = 0, total = 0, weight = 0;
    const noiseRate = 1 - Math.exp(-TAU * 900 / sampleRate);
    for (let i = 0; i < buffer.length; i++) {
      const t = i / sampleRate;
      const env = (1 - Math.exp(-t / attack)) * Math.exp(-t / decay) * smooth((seconds - t) / 0.005);
      const phase = TAU * (frequency * t + frequency * 0.32 * 0.003 * (1 - Math.exp(-t / 0.003)));
      colored += (this.random() * 2 - 1 - colored) * noiseRate;
      envelope[i] = env;
      buffer[i] = env * (Math.sin(phase) + overtones * (0.22 * Math.sin(phase * 2) + 0.09 * Math.sin(phase * 3) + 0.035 * Math.sin(phase * 4)) + colored * air);
      total += buffer[i]; weight += env;
    }
    // Remove each burst's DC without sharp boundaries. All bursts begin and end at silence.
    const offset = total / weight;
    for (let i = 0; i < buffer.length; i++) buffer[i] -= offset * envelope[i];
    return buffer;
  }

  fire(brightness, cut, boost) {
    const cylinder = this.firingCount++ & 7;
    const deep = this.deep[cylinder], open = this.open[cylinder], edge = this.edge[cylinder];
    const amount = this.cylinderLevel[cylinder] * (0.98 + this.random() * 0.04);
    // More of the long, low thump under load/boost; never sharpen events into an impulse train.
    const bright = clamp(brightness + boost * 0.035, 0.08, 0.85);
    // Overlapping bright bursts become a metallic buzz at high firing rates; taper just that layer.
    const detail = 1 - smooth((this.rpm - 4200) / 3300) * 0.5;
    const length = cut > 0.001 ? this.burble.length : deep.length;
    for (let i = 0; i < length; i++) {
      const pulse = (deep[i] || 0) * (1 - bright) + (open[i] || 0) * bright
        + (edge[i] || 0) * (0.24 + bright * 0.32) * detail;
      const burble = this.burble[i] || 0;
      this.ring[(this.cursor + i) & this.mask] += amount * (pulse * (1 - cut * 0.6) + burble * cut * 0.6);
    }
    this.nextFire = 1 + this.cylinderTime[cylinder] + (this.random() - 0.5) * 0.008;
  }

  clear() {
    this.ring.fill(0); this.pipe.fill(0);
    this.filters.forEach((filter) => filter.clear());
    this.clock = this.cursor = this.pipeCursor = this.firingCount = 0;
    this.pipeDamped = this.intakeNoise = this.subPhase = this.gate = 0;
    this.enginePower = 0.05;
    this.revLevel = 1;
    this.nextFire = 1;
    this.pops = 0; this.popArmed = false;
  }

  process(_inputs, outputs, parameters) {
    if (!this.alive) return false;
    const out = outputs[0][0];
    const targetRpm = parameters.rpm[0];
    const load = parameters.load[0], boost = parameters.boost[0], pace = parameters.pace[0];
    const cut = parameters.cut[0], blip = parameters.blip[0];
    const countdown = parameters.countdown[0];
    const running = countdown > 0.5 ? 0 : parameters.running[0];
    // Menus/Engine-Off do no synthesis once their short fade has become inaudible.
    if (running < 0.00001 && this.gate < 0.00001 && this.resetLeft === 0) { out.fill(0); return true; }
    const rise = clamp((targetRpm - 1500) / 7000, 0, 1);
    const toneHz = 4400 + load * 2200 + rise * 1800 + boost * 120;
    this.exhaustTone.configure("lowpass", toneHz, 0.65);
    const brightness = 0.12 + rise * 0.38 + load * 0.16;
    // Do not retune the delay on a pad: moving its comb notches can cancel the engine's firing note.
    const delaySamples = sampleRate * 0.0083;
    const delayWhole = Math.floor(delaySamples), delayFraction = delaySamples - delayWhole;
    const pipeRate = 1 - Math.exp(-TAU * 1150 / sampleRate);
    const intakeRate = 1 - Math.exp(-TAU * 2800 / sampleRate);
    const rpmRate = 1 - Math.exp(-1 / (sampleRate * 0.008));
    const gateRate = 1 - Math.exp(-1 / (sampleRate * 0.008));
    // Average over more firing cycles so loudness correction does not pump with each pulse.
    const powerRate = 1 - Math.exp(-1 / (sampleRate * 0.12));
    const levelRate = 1 - Math.exp(-1 / (sampleRate * 0.2));
    const targetEnergy = 0.22 + rise * 0.035;
    // Clean combustion path: retain the pulse body without nonlinear saturation.
    const clutch = 1 - cut * 0.7;
    // Overlapping thumps otherwise cancel at high firing rates; preserve the roar above the sine rumble.
    const highRev = smooth((rise - 0.4) / 0.6);
    const roarCompensation = 1.2 + 0.8 * highRev;
    const roarGain = roarCompensation * (0.68 + load * 0.6 + rise * 0.18 + blip * 0.12) * (1 + boost * 0.18);
    const subGain = (0.22 + load * 0.14) * (1 + boost * 0.25);
    const intakeGain = 0.012 + load * 0.02;
    // One bounded boost lift, after energy leveling, instead of multiplying several loudness jumps.
    const trim = 0.36 * (0.78 + load * 0.22) * (1 + pace * 0.35) * (1 + boost * 0.09);
    if (load > 0.6 && running > 0.5 && countdown < 0.5) this.popArmed = true;
    if (load < 0.22 && this.popArmed) {
      this.popArmed = false;
      if (targetRpm < 3800 && running > 0.5 && countdown < 0.5) {
        this.pops = 2;
        this.nextPop = Math.floor(sampleRate * (0.09 + this.random() * 0.08));
      }
    }
    if (running < 0.5 || countdown > 0.5) this.pops = 0;

    for (let i = 0; i < out.length; i++) {
      // Narrow only the audible pitch excursion; transmission timing and vehicle physics stay intact.
      const soundRpm = 1500 + (targetRpm - 1500) * 0.88;
      this.rpm += (soundRpm - this.rpm) * rpmRate;
      this.gate += (running - this.gate) * gateRate;
      const firing = this.rpm / 60 * 4;
      this.clock += firing / sampleRate;
      if (this.clock >= this.nextFire) {
        this.clock -= this.nextFire;
        this.fire(brightness, cut, boost);
      }
      if (this.pops && --this.nextPop <= 0) {
        for (let p = 0; p < this.pop.length; p++) this.ring[(this.cursor + p) & this.mask] += this.pop[p] * 0.18;
        this.pops--;
        this.nextPop = Math.floor(sampleRate * (0.17 + this.random() * 0.16));
      }
      const pulse = this.ring[this.cursor];
      this.ring[this.cursor] = 0;
      this.cursor = (this.cursor + 1) & this.mask;
      let at = this.pipeCursor - delayWhole;
      if (at < 0) at += this.pipe.length;
      const previous = at === 0 ? this.pipe.length - 1 : at - 1;
      const reflection = this.pipe[at] * (1 - delayFraction) + this.pipe[previous] * delayFraction;
      this.pipeDamped += (reflection - this.pipeDamped) * pipeRate;
      this.pipe[this.pipeCursor] = pulse * 0.72 + this.pipeDamped * 0.26;
      if (++this.pipeCursor === this.pipe.length) this.pipeCursor = 0;
      // Reduce comb-like exhaust ringing at high revs, without filtering away the open top end.
      const pipe = pulse * 0.68 + reflection * (0.48 - highRev * 0.26);
      const chest = this.chest.tick(pipe), throat = this.throat.tick(pipe);
      const exhaust = this.exhaustTone.tick(pipe * 0.7 + chest * (1.3 + boost * 0.15) + throat * 0.75);
      this.subPhase = (this.subPhase + firing * 0.5 / sampleRate) % 1;
      const sub = Math.sin(TAU * this.subPhase) * subGain;
      const noise = this.random() * 2 - 1;
      this.intakeNoise += (noise - this.intakeNoise) * intakeRate;
      // The firings themselves provide the bright texture; no continuous upper sine tones.
      const intake = this.intakeHigh.tick(this.intakeNoise) * intakeGain;
      const air = this.surgeLow.tick(this.surgeHigh.tick(this.surgeBand.tick(noise)));
      const whoosh = air * boost * 0.012;
      const mix = (exhaust * roarGain + sub + intake) * 0.46;
      const engine = this.ceilingB.tick(this.ceilingA.tick(this.dc.tick(mix)));
      this.enginePower += (engine * engine - this.enginePower) * powerRate;
      const levelTarget = clamp(targetEnergy / Math.sqrt(Math.max(0.0001, this.enginePower)), 0.45, 2.5);
      this.revLevel += (levelTarget - this.revLevel) * levelRate;
      // Measure before the clutch so the leveler never fights a deliberate gear-shift dip.
      // Exactly 5% below the previous engine-only output; turbo volume is independent.
      let signal = (engine * trim * this.revLevel * clutch + whoosh) * this.gate * (0.95 * 0.95);
      if (this.resetLeft > 0) {
        signal *= this.resetLeft / this.resetLength;
        if (--this.resetLeft === 0) this.clear();
      }
      out[i] = signal;
    }
    return true;
  }
}

registerProcessor("speed-mania-combustion-v6", CombustionProcessor);