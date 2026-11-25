import { BEAT, BAR, DURATION, filter, gain, oscillator } from './audioGraph.js';

export const CHORDS = [
  { name: 'F♯m', root: 42, notes: [57, 61, 66], pad: [54, 61, 66, 69] },
  { name: 'D', root: 38, notes: [57, 62, 66], pad: [54, 62, 66, 69] },
  { name: 'A', root: 45, notes: [57, 61, 64], pad: [57, 61, 64, 69] },
  { name: 'E', root: 40, notes: [56, 59, 64], pad: [56, 59, 64, 68] },
];
export const HOOK = [66, 69, 73, 71, 69, 68, 64, 66];
const HOOK_BEATS = [0.5, 1.25, 2, 2.75, 3.5, 4.75, 5.5, 7];

export function createSynths(context, mix, random) {
  const noise = context.createBuffer(2, context.sampleRate * 5, context.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const samples = noise.getChannelData(channel);
    for (let i = 0; i < samples.length; i++) samples[i] = random() * 2 - 1;
  }

  function envelope(destination, time, length, peak, attack, release, sustain = 0.55) {
    const node = gain(context, 0, destination);
    const hold = Math.max(time + attack + 0.025, time + length - release);
    node.gain.setValueAtTime(0.00001, time);
    node.gain.linearRampToValueAtTime(peak, time + attack);
    node.gain.exponentialRampToValueAtTime(Math.max(0.00002, peak * sustain), hold);
    node.gain.exponentialRampToValueAtTime(0.00001, time + length);
    return node;
  }

  function noiseVoice(time, length, destination) {
    const source = context.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    source.connect(destination);
    source.start(Math.max(0, time), random() * 3);
    source.stop(time + length);
  }

  function bass(time, root, velocity = 1, length = 0.115, bright = 1) {
    const amp = envelope(mix.bass, time, length + 0.045, 0.23 * velocity, 0.005, 0.044, 0.42);
    const tone = filter(context, 'lowpass', 1250 * bright, amp, 0.9);
    tone.frequency.setValueAtTime(1250 * bright, time);
    tone.frequency.exponentialRampToValueAtTime(290, time + length);
    oscillator(context, tone, root, time, length + 0.06, { type: 'sawtooth', level: 0.58 });
    oscillator(context, tone, root, time, length + 0.06, { type: 'triangle', level: 0.66 });
  }

  function sub(time, root, velocity = 1) {
    const amp = envelope(mix.sub, time, BEAT * 0.43, 0.32 * velocity, 0.009, 0.056, 0.73);
    oscillator(context, amp, root - 12, time, BEAT * 0.44, { type: 'sine' });
  }

  function pad(time, chord, length, velocity = 1) {
    const amp = envelope(mix.pads, time, length + 0.65, 0.088 * velocity, time === 0 ? 0.55 : 0.8, 0.85, 0.82);
    for (let index = 0; index < chord.pad.length; index++) {
      const note = chord.pad[index];
      oscillator(context, amp, note, time, length + 0.7, { level: 0.29, detune: -7, pan: -0.65 });
      oscillator(context, amp, note, time, length + 0.7, { level: 0.27, detune: 7, pan: 0.65 });
      oscillator(context, amp, note, time, length + 0.7, { type: 'triangle', level: 0.22 });
    }
  }

  function stab(time, chord, velocity = 1, bright = 1) {
    const length = BEAT * 0.71;
    const amp = envelope(mix.stabs, time, length, 0.165 * velocity / chord.notes.length, 0.007, 0.13, 0.3);
    const tone = filter(context, 'lowpass', 4500 * bright, amp, 0.76);
    tone.frequency.setValueAtTime(4500 * bright, time);
    tone.frequency.exponentialRampToValueAtTime(1000, time + length * 0.8);
    for (const note of chord.notes) {
      oscillator(context, tone, note, time, length + 0.02, { level: 0.8, detune: -5, pan: -0.4 });
      oscillator(context, tone, note, time, length + 0.02, { level: 0.7, detune: 5, pan: 0.4 });
      oscillator(context, tone, note + 12, time, length + 0.02, { type: 'triangle', level: 0.16 });
    }
  }

  function leadNote(time, note, velocity = 1, echo = false) {
    const length = BEAT * 0.83;
    const destination = echo ? mix.echoInput : mix.lead;
    const amp = envelope(destination, time, length, 0.117 * velocity, 0.013, 0.14, 0.48);
    const tone = filter(context, 'lowpass', echo ? 1750 : 4400, amp, 0.6);
    tone.frequency.setValueAtTime(echo ? 1750 : 4400, time);
    tone.frequency.exponentialRampToValueAtTime(echo ? 1000 : 1600, time + length * 0.8);
    oscillator(context, tone, note, time, length + 0.02, { type: 'triangle', level: 0.64 });
    oscillator(context, tone, note, time, length + 0.02, { level: 0.48, detune: -4, pan: -0.28 });
    oscillator(context, tone, note, time, length + 0.02, { level: 0.43, detune: 4, pan: 0.28 });
    oscillator(context, tone, note + 12, time, length + 0.02, { type: 'sine', level: 0.11 });
  }

  function hook(time, velocity = 1) {
    HOOK.forEach((note, index) => leadNote(time + HOOK_BEATS[index] * BEAT, note, velocity * (index === 2 ? 1 : 0.86)));
  }

  function swell(time, chord, length = BAR, velocity = 1) {
    const amp = envelope(mix.air, time, length, 0.05 * velocity, length * 0.63, length * 0.24, 0.92);
    const tone = filter(context, 'lowpass', 2800, amp);
    for (const [index, note] of chord.notes.entries()) {
      oscillator(context, tone, note + 12, time, length, { type: 'triangle', level: 0.7, pan: (index - 1) * 0.55 });
      oscillator(context, tone, note + 12, time, length, { type: 'sine', level: 0.45, detune: 5, pan: (1 - index) * 0.55 });
    }
  }

  function riser(end, length, velocity = 1) {
    const time = Math.max(0, end - length);
    length = end - time;
    const amp = gain(context, 0, mix.air);
    amp.gain.setValueAtTime(0.0001, time);
    amp.gain.exponentialRampToValueAtTime(0.095 * velocity, end - 0.045);
    amp.gain.linearRampToValueAtTime(0.00001, end);
    const tone = filter(context, 'bandpass', 450, filter(context, 'lowpass', 9600, amp), 0.72);
    tone.frequency.setValueAtTime(450, time);
    tone.frequency.exponentialRampToValueAtTime(7000, end);
    noiseVoice(time, length, tone);
  }

  function downlift(time, velocity = 1) {
    const length = BEAT * 1.8;
    const amp = envelope(mix.air, time, length, 0.065 * velocity, 0.015, length * 0.6, 0.2);
    const tone = filter(context, 'lowpass', 7500, amp);
    tone.frequency.setValueAtTime(7500, time);
    tone.frequency.exponentialRampToValueAtTime(650, time + length);
    noiseVoice(time, length, tone);
  }

  function atmosphere() {
    const amp = gain(context, 0.006, mix.air);
    const tone = filter(context, 'bandpass', 3100, amp, 0.36);
    for (let time = 0; time <= DURATION; time += BAR * 2) {
      amp.gain.linearRampToValueAtTime(0.005 + random() * 0.006, Math.min(time, DURATION));
      tone.frequency.linearRampToValueAtTime(1900 + random() * 2100, Math.min(time, DURATION));
    }
    noiseVoice(0, DURATION, tone);
  }

  return { bass, sub, pad, stab, leadNote, hook, swell, riser, downlift, atmosphere };
}