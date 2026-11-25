// Audio audition utilities only. Nothing in the game imports this directory.
export const BPM = 129;
export const BEAT = 60 / BPM;
export const BAR = BEAT * 4;
export const DURATION = 90;
export const SAMPLE_RATE = 48000;

export function randomSource(seed = 129071) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export const frequency = (midi) => 440 * 2 ** ((midi - 69) / 12);

export function gain(context, value, destination) {
  const node = context.createGain();
  node.gain.value = value;
  if (destination) node.connect(destination);
  return node;
}

export function filter(context, type, hz, destination, q = 0.7) {
  const node = context.createBiquadFilter();
  node.type = type;
  node.frequency.value = hz;
  node.Q.value = q;
  if (destination) node.connect(destination);
  return node;
}

export function oscillator(context, destination, midi, time, duration, { type = 'sawtooth', level = 1, detune = 0, pan = 0 } = {}) {
  const source = context.createOscillator();
  source.type = type;
  source.frequency.value = frequency(midi);
  source.detune.value = detune;
  const volume = gain(context, level, destination);
  const owned = [source, volume];
  if (pan) {
    const position = context.createStereoPanner();
    position.pan.value = pan;
    position.connect(volume);
    source.connect(position);
    owned.push(position);
  } else source.connect(volume);
  source.onended = () => owned.forEach((node) => node.disconnect());
  source.start(time);
  source.stop(time + duration);
}

export function impulse(context, seconds, decay, random) {
  const buffer = context.createBuffer(2, Math.ceil(seconds * context.sampleRate), context.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const samples = buffer.getChannelData(channel);
    let color = 0;
    for (let i = 0; i < samples.length; i++) {
      const time = i / context.sampleRate;
      color = color * 0.57 + (random() * 2 - 1) * 0.43;
      const position = Math.max(0, (time - 0.014) / (seconds - 0.014));
      samples[i] = time < 0.014 ? 0 : color * Math.exp(-decay * position) * (1 - position);
    }
    // Discrete early reflections lend the snare a small, real room rather than a wash.
    for (const [time, level] of [[0.026, 0.38], [0.041, 0.25], [0.063, 0.16]]) {
      samples[Math.floor((time + channel * 0.0027) * context.sampleRate)] += level;
    }
  }
  return buffer;
}

function duck(parameter, time, floor, recovery = BEAT * 0.73) {
  parameter.setValueAtTime(1, Math.max(0, time - 0.004));
  parameter.linearRampToValueAtTime(floor, time + 0.005);
  parameter.setValueAtTime(floor, time + 0.028);
  parameter.exponentialRampToValueAtTime(1, time + recovery);
}

export function createMix(context, random) {
  const output = gain(context, 1, context.destination);
  output.gain.setValueAtTime(0, 0);
  output.gain.linearRampToValueAtTime(1, 0.025);
  output.gain.setValueAtTime(1, DURATION - 0.65);
  output.gain.linearRampToValueAtTime(0, DURATION - 0.008);

  const glue = context.createDynamicsCompressor();
  glue.threshold.value = -14;
  glue.knee.value = 12;
  glue.ratio.value = 2.4;
  glue.attack.value = 0.016;
  glue.release.value = 0.18;
  glue.connect(output);

  const polish = filter(context, 'lowpass', 15800, glue);
  const smoothHighs = filter(context, 'highshelf', 7800, polish);
  smoothHighs.gain.value = -2.4;
  const clearMids = filter(context, 'peaking', 310, smoothHighs, 0.8);
  clearMids.gain.value = -1.3;
  const subsonic = filter(context, 'highpass', 25, clearMids);
  const sum = gain(context, 0.86, subsonic);

  const padDuck = gain(context, 1, sum);
  const stabDuck = gain(context, 1, sum);
  const bassDuck = gain(context, 1, sum);
  const spaceDuck = gain(context, 1, sum);
  const padLevel = gain(context, 0.88, padDuck);
  const padTone = filter(context, 'lowpass', 1600, padLevel);
  const pads = filter(context, 'highpass', 230, padTone);
  const stabs = filter(context, 'highpass', 210, gain(context, 0.9, stabDuck));
  const bass = filter(context, 'highpass', 95, gain(context, 0.95, bassDuck));
  const sub = filter(context, 'lowpass', 105, gain(context, 1, bassDuck));
  const lead = filter(context, 'highpass', 260, gain(context, 0.9, sum));
  const drums = gain(context, 0.89, sum);
  const hats = filter(context, 'highpass', 4800, filter(context, 'lowpass', 10600, gain(context, 0.78, sum)));
  const air = filter(context, 'highpass', 1000, filter(context, 'lowpass', 8500, gain(context, 0.68, spaceDuck)));

  // A slow shared filter breathes over the pad; all pitched content stays above the sub.
  const motion = context.createOscillator();
  motion.type = 'sine';
  motion.frequency.value = 1 / (BAR * 13);
  motion.connect(gain(context, 580, padTone.frequency));
  motion.start(0);
  motion.stop(DURATION);

  const hall = context.createConvolver();
  hall.buffer = impulse(context, 1.55, 4.8, random);
  hall.connect(filter(context, 'lowpass', 5800, gain(context, 0.19, spaceDuck)));
  padTone.connect(gain(context, 0.4, hall));
  stabs.connect(gain(context, 0.22, hall));
  lead.connect(gain(context, 0.32, hall));
  air.connect(gain(context, 0.38, hall));

  const room = context.createConvolver();
  room.buffer = impulse(context, 0.31, 5.8, random);
  room.connect(filter(context, 'lowpass', 6400, gain(context, 0.16, sum)));

  // Ping-pong repeats: a dotted eighth is 3/4 of a quarter-note beat.
  const delayLeft = context.createDelay(2);
  const delayRight = context.createDelay(2);
  delayLeft.delayTime.value = BEAT * 0.75;
  delayRight.delayTime.value = BEAT * 0.75;
  const echoInput = gain(context, 0.27, delayLeft);
  stabs.connect(echoInput);
  lead.connect(gain(context, 0.65, echoInput));
  for (const [delay, next, pan] of [[delayLeft, delayRight, -0.72], [delayRight, delayLeft, 0.72]]) {
    const tone = filter(context, 'lowpass', 4700);
    delay.connect(tone);
    tone.connect(gain(context, 0.34, next));
    const position = context.createStereoPanner();
    position.pan.value = pan;
    tone.connect(position);
    position.connect(gain(context, 0.56, spaceDuck));
  }

  return {
    drums, hats, pads, stabs, bass, sub, lead, air, room, echoInput,
    kickAt(time) {
      duck(padDuck.gain, time, 0.53);
      duck(stabDuck.gain, time, 0.57);
      duck(bassDuck.gain, time, 0.36, BEAT * 0.46);
      duck(spaceDuck.gain, time, 0.64);
    },
  };
}