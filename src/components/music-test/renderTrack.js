import { BPM, BEAT, BAR, DURATION, SAMPLE_RATE, createMix, randomSource } from './audioGraph.js';
import { createDrumKit } from './drumKit.js';
import { CHORDS, HOOK, createSynths } from './synthVoices.js';
import { encodeWav } from './wav.js';

export const TRACK = {
  title: 'Rising Line',
  filename: 'rising-line-test-129bpm-fsharp-minor-90s.wav',
  bpm: BPM,
  key: 'F♯ minor',
  duration: DURATION,
  sections: [
    { name: 'Bass, pad + riser', start: 0, bars: '01–02' },
    { name: 'Full groove', start: BAR * 2, bars: '03–12' },
    { name: 'Four-bar breakdown', start: BAR * 12, bars: '13–16' },
    { name: 'Full return + lead hook', start: BAR * 16, bars: '17–32' },
    { name: 'Driving groove · hook out', start: BAR * 32, bars: '33–48' },
  ],
};

/** Build a fresh, deterministic score in an inaudible offline context. Never touch the game's AudioContext. */
export async function renderTestTrack(onProgress = () => {}) {
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!Offline) throw new Error('Offline audio rendering is not available in this browser.');
  const context = new Offline(2, Math.round(DURATION * SAMPLE_RATE), SAMPLE_RATE);
  const random = randomSource();
  const mix = createMix(context, random);
  const drums = createDrumKit(context, mix, random);
  const synth = createSynths(context, mix, random);
  const sixteenth = BEAT / 4;
  // 54% sixteenth swing: only alternate 16ths move; kick and backbeat remain locked.
  const swing = sixteenth * 0.08;
  const kicks = [];
  onProgress({ stage: 'Arranging the instruments', value: 0.02 });
  synth.atmosphere();

  function scheduleBar(bar) {
    const time = bar * BAR;
    const intro = bar < 2;
    const breakdown = bar >= 12 && bar < 16;
    const groove = !intro && !breakdown;
    const phrase = Math.floor(bar / 8);
    const chord = CHORDS[Math.floor(bar / 2) % CHORDS.length];

    if (bar % 2 === 0) synth.pad(time, chord, BAR * 2, breakdown ? 1.35 : intro ? 1.15 : 0.88);

    if (!breakdown) {
      const pattern = phrase % 2 ? [2, 3, 6, 7, 10, 11, 13, 14, 15] : [2, 3, 6, 7, 10, 11, 14, 15];
      for (const step of pattern) {
        const accent = step % 4 === 2;
        const velocity = (accent ? 0.98 : step === 13 ? 0.37 : 0.64) * (intro ? 0.76 : 1);
        const noteTime = time + step * sixteenth + (step % 2 ? swing : 0);
        const octavePickup = bar % 8 === 7 && step === 15;
        synth.bass(noteTime, chord.root + (octavePickup ? 12 : 0), velocity, sixteenth * (accent ? 0.88 : 0.63), intro ? 0.65 : 1 + phrase * 0.055);
        if (accent) synth.sub(noteTime, chord.root, intro ? 0.78 : 1);
      }
    }

    if (groove) {
      for (let beat = 0; beat < 4; beat++) {
        const kickTime = time + beat * BEAT;
        drums.kick(kickTime, bar === 16 && beat === 0 ? 1.07 : 1);
        kicks.push(kickTime);
        if (beat === 1 || beat === 3) drums.backbeat(kickTime, beat === 3 ? 1.02 : 0.97);
        drums.openHat(time + (beat + 0.5) * BEAT, 0.87 + (beat % 2) * 0.1);
      }
      for (let step = 0; step < 16; step++) {
        const hitTime = time + step * sixteenth + (step % 2 ? swing : 0);
        if (step % 4 !== 2) {
          const accent = step % 4 === 0 ? 0.76 : step % 2 ? 0.37 : 0.57;
          drums.closedHat(hitTime, accent * (0.92 + random() * 0.12), step % 2 ? 0.24 : 0.12);
        }
        if (step % 2 || phrase >= 2) drums.shaker(hitTime + 0.003, step % 2 ? 0.88 : 0.46, step % 2 ? -0.32 : 0.36);
      }
      const stabBeats = phrase % 2 ? [0.5, 1.5, 2.75, 3.5] : [0.5, 1.75, 2.5, 3.25];
      stabBeats.forEach((position, index) => synth.stab(time + position * BEAT, chord, index === 0 ? 1 : 0.82, phrase >= 2 ? 1.07 : 0.86));
      if (bar % 4 === 2) drums.rim(time + 2.75 * BEAT + swing, 0.42);
    }

    // Lead appears for bars 17–32, then leaves at bar 33. The breakdown previews the same eight notes.
    if (bar % 2 === 0 && (breakdown || (bar >= 16 && bar < 32))) synth.hook(time, breakdown ? 0.72 : 1);
    // Faint, filtered fragments are echoes rather than a second competing melody.
    if ([9, 35, 43].includes(bar)) {
      synth.leadNote(time + 2.75 * BEAT, HOOK[0], 0.4, true);
      synth.leadNote(time + 3.5 * BEAT, HOOK[1], 0.33, true);
    }

    if (bar % 8 === 7) {
      synth.swell(time, chord, BAR, breakdown ? 1.45 : 0.76);
      if (groove) {
        drums.tom(time + 3.25 * BEAT, 0.53);
        drums.rim(time + 3.5 * BEAT, 0.6);
        drums.tom(time + 3.75 * BEAT + swing, 0.66, true);
        drums.ghostSnare(time + 2.75 * BEAT + swing, 0.32);
      }
    }
  }

  // Every new section has a noise rise and a reverse cymbal; drops resolve with a soft downlifter.
  for (const bar of [2, 8, 12, 16, 24, 32, 40]) {
    const end = bar * BAR;
    const strong = bar === 2 || bar === 16;
    synth.riser(end, BAR * (bar === 16 ? 4 : strong ? 2 : 1), strong ? 1 : 0.56);
    drums.reverse(end, strong ? 0.84 : 0.47);
    if (bar !== 12) {
      drums.crash(end, bar === 16 ? 1 : 0.66);
      synth.downlift(end, strong ? 1 : 0.58);
    }
  }

  // Keep only four bars of future voices in the graph, rather than thousands of
  // silent, not-yet-started nodes. Suspend just BEFORE each boundary so every
  // next note can still be scheduled at its exact, sample-accurate score time.
  for (let bar = 0; bar < 4; bar++) scheduleBar(bar);
  const progressTasks = [];
  for (let firstBar = 4; firstBar < 48; firstBar += 4) {
    progressTasks.push(context.suspend(firstBar * BAR - 0.06).then(async () => {
      for (let bar = firstBar; bar < firstBar + 4; bar++) scheduleBar(bar);
      onProgress({ stage: 'Rendering 90 seconds offline', value: 0.06 + context.currentTime / DURATION * 0.79 });
      await context.resume();
    }));
  }
  onProgress({ stage: 'Rendering 90 seconds offline', value: 0.06 });
  const rendered = await context.startRendering();
  await Promise.all(progressTasks);
  onProgress({ stage: 'Encoding the stereo WAV', value: 0.87 });
  const result = await encodeWav(rendered, (value) => onProgress({ stage: 'Encoding the stereo WAV', value: 0.87 + value * 0.13 }));
  return {
    ...result,
    filename: TRACK.filename,
    arrangement: {
      bpm: BPM,
      progression: CHORDS.map((chord) => chord.name),
      chordBars: 2,
      fullGrooveAt: 2 * BAR,
      breakdownStart: 12 * BAR,
      breakdownEnd: 16 * BAR,
      leadEnters: 16 * BAR,
      leadLeaves: 32 * BAR,
      firstKick: kicks[0],
      kickCount: kicks.length,
      kicksDuringBreakdown: kicks.filter((time) => time >= 12 * BAR && time < 16 * BAR).length,
      renderedBy: 'OfflineAudioContext',
    },
  };
}