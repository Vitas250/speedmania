/** Each of 3, 2, 1 shows this long, in seconds; GO comes after the 1. */
export const COUNT_SECONDS = 0.5;
export const COUNTDOWN_SECONDS = COUNT_SECONDS * 3;
/** A countdown beat this many seconds late still plays, at once; later than this it is left out. */
const BEAT_LATE = 0.03;

/** The counts' chord roots, a step up each time (A3, B3, C#4); GO resolves to D, an octave above. */
const COUNT_ROOTS = [220, 246.94, 277.18];
const GO_ROOT = 587.33;
/** The countdown's overall level into the game's master, under the limiter. */
const TRIM = 0.56;

/** A stereo room tail: decaying noise, smoothed so it has no fizz, with a soft onset. */
function createImpulse(context: BaseAudioContext, seconds: number) {
  const rate = context.sampleRate,
    length = Math.round(rate * seconds),
    impulse = context.createBuffer(2, length, rate);
  for (let channel = 0; channel < 2; channel++) {
    const data = impulse.getChannelData(channel);
    let smooth = 0;
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      // A one-pole low-pass that closes as the tail fades: bright early, darker late.
      const k = 0.55 - 0.4 * (i / length);
      smooth += ((Math.random() * 2 - 1) - smooth) * k;
      data[i] = smooth * Math.exp(-t * (6.5 / seconds)) * Math.min(1, t / 0.006) * 0.5;
    }
  }
  return impulse;
}

function createNoise(context: BaseAudioContext, seconds: number) {
  const buffer = context.createBuffer(2, Math.round(context.sampleRate * seconds), context.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

/**
 * The launch sequence: three layered count hits climbing in pitch, a riser under them, and a big GO.
 * Everything is scheduled on the audio clock from one start time; a new start fades the old run out first.
 */
export function createCountdownSound(context: BaseAudioContext, output: AudioNode) {
  const reverb = context.createConvolver();
  reverb.buffer = createImpulse(context, 2.4);
  // A fast, hard-kneed limiter, then the trim: peaks stay under -1 dB.
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -4;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.12;
  const trim = context.createGain();
  trim.gain.value = TRIM;
  reverb.connect(limiter);
  limiter.connect(trim).connect(output);
  const noise = createNoise(context, 2.5);

  /** One countdown's worth of voices: they all go through `dry` and `send`, so the run can be faded as one. */
  function createRun(when: number) {
    const nodes: AudioNode[] = [];
    const sources = new Set<AudioScheduledSourceNode>();
    const own = <T extends AudioNode>(node: T): T => (nodes.push(node), node);
    const dry = own(context.createGain()),
      send = own(context.createGain());
    dry.connect(limiter);
    send.connect(reverb);
    const release = () => nodes.forEach((node) => node.disconnect());

    function play(source: AudioScheduledSourceNode, at: number, end: number) {
      sources.add(source);
      source.onended = () => {
        sources.delete(source);
        if (!sources.size) release();
      };
      source.start(at);
      source.stop(end);
    }
    /** A gain that rises over `attack`, then falls smoothly to silence by `end`. */
    function envelope(at: number, peak: number, attack: number, end: number) {
      const gain = own(context.createGain());
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(peak, at + attack);
      gain.gain.exponentialRampToValueAtTime(peak * 0.0005, end - 0.01);
      gain.gain.linearRampToValueAtTime(0, end);
      return gain;
    }
    function oscillator(type: OscillatorType, frequency: number, at: number, end: number, detune = 0) {
      const osc = own(context.createOscillator());
      osc.type = type;
      osc.frequency.setValueAtTime(frequency, at);
      osc.detune.value = detune;
      play(osc, at, end + 0.02);
      return osc;
    }
    function panner(pan: number) {
      const node = own(context.createStereoPanner());
      node.pan.value = pan;
      return node;
    }
    function noiseSource(at: number, end: number, offset = 0) {
      const source = own(context.createBufferSource());
      source.buffer = noise;
      source.loop = true;
      source.loopStart = offset;
      play(source, at, end + 0.02);
      return source;
    }
    function filter(type: BiquadFilterType, frequency: number, q: number, at: number) {
      const node = own(context.createBiquadFilter());
      node.type = type;
      node.Q.value = q;
      node.frequency.setValueAtTime(frequency, at);
      return node;
    }
    /** A sine that drops in pitch: the deep thump, centred. */
    function drop(at: number, from: number, to: number, glide: number, peak: number, end: number) {
      const osc = oscillator("sine", from, at, end);
      osc.frequency.exponentialRampToValueAtTime(to, at + glide);
      osc.connect(envelope(at, peak, 0.004, end)).connect(dry);
    }
    /** A chord of detuned saws, spread wide, through one opening-and-closing low-pass. */
    function stab(at: number, notes: number[], peak: number, end: number, open: [number, number, number], spread: number, wet: number) {
      const tone = filter("lowpass", open[0], 0.7, at);
      tone.frequency.exponentialRampToValueAtTime(open[1], at + 0.04);
      tone.frequency.exponentialRampToValueAtTime(open[2], end);
      const amp = envelope(at, peak, peak >= 0.5 ? 0.012 : 0.006, end);
      tone.connect(amp);
      amp.connect(dry);
      const wetGain = own(context.createGain());
      wetGain.gain.value = wet;
      amp.connect(wetGain).connect(send);
      const detunes = [-8, 8];
      notes.forEach((note, n) => {
        for (const [v, detune] of detunes.entries()) {
          const voice = oscillator("sawtooth", note, at, end, detune);
          const level = own(context.createGain());
          level.gain.value = 1 / (notes.length * detunes.length);
          voice.connect(level).connect(panner((v ? 1 : -1) * spread * (0.5 + 0.5 * ((n + 1) / notes.length)))).connect(tone);
        }
      });
    }

    // A run started late, joined mid-countdown or put back on time, leaves out the beats already gone: a beat at most
    // BEAT_LATE late still plays, at once; one any later would sound out of step with its number.
    const startedAt = context.currentTime;
    const gone = (at: number) => at < startedAt - BEAT_LATE;

    // 3, 2, 1: sub thump, a climbing chord stab, and a metallic tick.
    COUNT_ROOTS.forEach((root, i) => {
      const at = when + COUNT_SECONDS * i;
      if (gone(at)) return;
      drop(at, 95, 46, 0.14, 0.55, at + 0.34);
      drop(at, 2 * root, root, 0.05, 0.12, at + 0.16);
      stab(at, [root, root * 1.5, root * 2, root * 3], 0.42, at + 0.5, [2500, 5500, 1600], 0.55, 0.32);
      for (const [frequency, pan] of [[3150, -0.25], [4730, 0.25]]) {
        oscillator("sine", frequency, at, at + 0.06).connect(envelope(at, 0.05, 0.0015, at + 0.06)).connect(panner(pan)).connect(dry);
      }
    });

    // The riser, from the 3 to GO: a noise sweep opening up and a drone climbing an octave, cut cleanly at GO.
    const go = when + COUNTDOWN_SECONDS;
    // Joined partway, the riser picks up where it stands, its sweeps following the audio clock.
    if (go > startedAt) {
    const sweep = filter("bandpass", 260, 0.9, when);
    sweep.frequency.exponentialRampToValueAtTime(5200, go);
    const swell = own(context.createGain());
    swell.gain.setValueAtTime(0, when);
    swell.gain.linearRampToValueAtTime(0.006, when + 0.15);
    swell.gain.exponentialRampToValueAtTime(0.075, go - 0.012);
    swell.gain.linearRampToValueAtTime(0, go);
    noiseSource(when, go).connect(sweep).connect(swell).connect(dry);
    const droneTone = filter("lowpass", 420, 0.6, when);
    droneTone.frequency.exponentialRampToValueAtTime(900, go);
    const drone = own(context.createGain());
    drone.gain.setValueAtTime(0, when);
    drone.gain.linearRampToValueAtTime(0.05, when + 0.3);
    drone.gain.linearRampToValueAtTime(0.12, go - 0.012);
    drone.gain.linearRampToValueAtTime(0, go);
    droneTone.connect(drone).connect(dry);
    for (const detune of [-6, 6]) {
      const osc = oscillator("triangle", 55, when, go, detune);
      osc.frequency.exponentialRampToValueAtTime(110, go);
      osc.connect(droneTone);
    }
    }

    // GO: a deep impact, a wide brass-like chord an octave above the counts, an air sweep, a soft crash, and a long tail.
    if (!gone(go)) {
    drop(go, 130, 36, 0.7, 0.85, go + 1.2);
    drop(go, 210, 82, 0.12, 0.28, go + 0.24);
    stab(go, [GO_ROOT / 2, GO_ROOT, GO_ROOT * 1.26, GO_ROOT * 1.498, GO_ROOT * 2], 0.5, go + 1.5, [700, 5200, 1500], 0.8, 0.5);
    const air = filter("bandpass", 900, 0.8, go);
    air.frequency.exponentialRampToValueAtTime(8000, go + 0.28);
    noiseSource(go, go + 0.4, 0.7).connect(air).connect(envelope(go, 0.09, 0.02, go + 0.4)).connect(dry);
    const crashHigh = filter("highpass", 4200, 0.7, go),
      crashSoft = filter("lowpass", 11000, 0.7, go),
      crash = envelope(go, 0.07, 0.005, go + 1.7),
      crashWet = own(context.createGain());
    crashWet.gain.value = 0.3;
    noiseSource(go, go + 1.7, 1.3).connect(crashHigh).connect(crashSoft).connect(crash);
    crash.connect(dry);
    crash.connect(crashWet).connect(send);
    }
    // Nothing left to play: the run's buses are let go at once.
    if (!sources.size) release();

    return {
      /** Fades the whole run out over 30 ms and ends its voices: no click, no overlap. */
      stop() {
        const now = context.currentTime;
        for (const bus of [dry, send]) {
          bus.gain.cancelScheduledValues(now);
          bus.gain.setValueAtTime(bus.gain.value, now);
          bus.gain.linearRampToValueAtTime(0, now + 0.03);
        }
        sources.forEach((source) => {
          try { source.stop(now + 0.04); } catch { /* already ended */ }
        });
      },
    };
  }

  let run: ReturnType<typeof createRun> | null = null;
  function stop() {
    run?.stop();
    run = null;
  }
  return {
    start(when: number) {
      stop();
      run = createRun(when);
    },
    stop,
    dispose() {
      stop();
      reverb.disconnect();
      limiter.disconnect();
      trim.disconnect();
    },
  };
}