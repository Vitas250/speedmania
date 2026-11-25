import { filter, gain } from './audioGraph.js';

// All percussion is synthesized here, not sampled from another recording.
export function createDrumKit(context, mix, random) {
  const rate = context.sampleRate;
  const make = (seconds, sample) => {
    const buffer = context.createBuffer(1, Math.ceil(seconds * rate), rate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      const time = i / rate;
      const edge = Math.min(1, time / 0.0007, (seconds - time) / 0.008);
      data[i] = sample(time, i) * Math.max(0, edge);
    }
    return buffer;
  };
  const noise = () => random() * 2 - 1;
  let phase = 0;
  const kick = make(0.43, (time) => {
    const hz = 46.25 + 101 * Math.exp(-time / 0.016) + 29 * Math.exp(-time / 0.066);
    phase += 2 * Math.PI * hz / rate;
    const body = Math.sin(phase) * Math.exp(-time / 0.108);
    const knock = Math.sin(phase * 2.05) * 0.12 * Math.exp(-time / 0.018);
    const click = noise() * 0.075 * Math.exp(-time / 0.0034);
    return Math.tanh((body + knock + click) * 1.38) * 0.92;
  });
  const snare = make(0.24, (time) => {
    const body = Math.sin(2 * Math.PI * 182 * time) * 0.63 * Math.exp(-time / 0.032);
    const snap = noise() * 0.48 * Math.exp(-time / 0.046);
    return body + snap;
  });
  const clap = make(0.25, (time) => {
    let envelope = 0;
    for (const [offset, level] of [[0, 0.56], [0.011, 0.8], [0.023, 1]]) {
      if (time >= offset) envelope += level * Math.exp(-(time - offset) / 0.006);
    }
    if (time > 0.029) envelope += 0.65 * Math.exp(-(time - 0.029) / 0.044);
    return noise() * envelope * 0.65;
  });
  const metallic = (time) => [3511, 4723, 6133, 7919, 10039, 11447]
    .reduce((value, hz) => value + Math.sin(2 * Math.PI * hz * time) * 0.058, 0);
  const closed = make(0.075, (time) => (noise() * 0.7 + metallic(time)) * Math.exp(-time / 0.018));
  const open = make(0.27, (time) => (noise() * 0.57 + metallic(time)) * Math.exp(-time / 0.074));
  const shaker = make(0.085, (time) => noise() * (1 - Math.exp(-time / 0.003)) * Math.exp(-time / 0.022));
  const rim = make(0.09, (time) => (
    Math.sin(2 * Math.PI * 763 * time) * 0.48 + Math.sin(2 * Math.PI * 1681 * time) * 0.31 + noise() * 0.12
  ) * Math.exp(-time / 0.012));
  let tomPhase = 0;
  const tom = make(0.29, (time) => {
    tomPhase += 2 * Math.PI * (110 + 82 * Math.exp(-time / 0.021)) / rate;
    return Math.sin(tomPhase) * Math.exp(-time / 0.081) * 0.7 + noise() * 0.09 * Math.exp(-time / 0.012);
  });
  const cymbal = make(1.15, (time) => (noise() * 0.67 + metallic(time) * 0.5) * Math.exp(-time / 0.25));
  const reverse = context.createBuffer(1, cymbal.length, rate);
  const cymbalData = cymbal.getChannelData(0);
  const reverseData = reverse.getChannelData(0);
  for (let i = 0; i < reverse.length; i++) reverseData[i] = cymbalData[cymbal.length - 1 - i];

  const snareBus = filter(context, 'highpass', 135, filter(context, 'lowpass', 7900, mix.drums));
  snareBus.connect(gain(context, 0.8, mix.room));
  const clapBus = filter(context, 'highpass', 820, filter(context, 'lowpass', 6500, mix.drums));
  clapBus.connect(gain(context, 0.9, mix.room));
  const shakerBus = filter(context, 'highpass', 3300, filter(context, 'lowpass', 8200, mix.drums));
  const cymbalBus = filter(context, 'highpass', 4100, filter(context, 'lowpass', 9900, mix.drums));
  const percussionBus = filter(context, 'lowpass', 6800, mix.drums);
  percussionBus.connect(gain(context, 0.4, mix.room));

  function hit(buffer, time, level, destination, pan = 0, speed = 1) {
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = speed;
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
    source.start(Math.max(0, time));
    source.stop(Math.max(0, time) + buffer.duration / speed + 0.01);
  }

  return {
    kick(time, velocity = 1) {
      hit(kick, time, velocity * 0.91, mix.drums);
      mix.kickAt(time);
    },
    backbeat(time, velocity = 1) {
      hit(snare, time, velocity * 0.39, snareBus);
      hit(clap, time + 0.006, velocity * 0.3, clapBus, 0.08);
    },
    ghostSnare: (time, velocity = 0.3) => hit(snare, time, velocity * 0.32, snareBus, -0.08),
    closedHat: (time, velocity = 1, pan = 0.18) => hit(closed, time, velocity * 0.19, mix.hats, pan),
    openHat: (time, velocity = 1) => hit(open, time, velocity * 0.24, mix.hats, -0.16),
    shaker: (time, velocity = 1, pan = 0.35) => hit(shaker, time, velocity * 0.09, shakerBus, pan),
    rim: (time, velocity = 1) => hit(rim, time, velocity * 0.27, percussionBus, 0.27),
    tom: (time, velocity = 1, low = false) => hit(tom, time, velocity * 0.4, percussionBus, low ? 0.24 : -0.25, low ? 0.75 : 1),
    crash: (time, velocity = 1) => hit(cymbal, time, velocity * 0.2, cymbalBus, -0.22),
    reverse: (end, velocity = 1) => hit(reverse, end - reverse.duration, velocity * 0.22, cymbalBus, 0.24),
  };
}