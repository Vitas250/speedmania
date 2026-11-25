import { COUNTDOWN_SECONDS } from "./countdownSound.ts";

export const RACE_INTRO_SECONDS = COUNTDOWN_SECONDS;

export interface RaceTrack {
  url: string;
  /** Start of a three-second pads-only selection in the source file. */
  intro: number;
  /** First full-groove downbeat; all repeats return here. */
  beat: number;
  /** Matching downbeat at the end of the loop, before any outro. */
  end: number;
}

/** Where the music starts, as a share of its full level, and how long it takes to reach it. */
const ENTRY_LEVEL = 0.5,
  ENTRY_SECONDS = 4;
/** The countdown dip: about -4 dB under a soft low-pass, back to full over half a second at GO. */
const DUCK_LEVEL = 0.63,
  DUCK_CLOSED = 4000,
  DUCK_OPEN = 20000,
  DUCK_RETURN = 0.5;

/**
 * One buffered voice that plays from the full groove the moment it may, and loops by the audio clock.
 * It keeps playing across restarts; only `stop` ends it. Its fades run on the audio clock too, so they are smooth at any frame rate.
 */
export function createRaceMusic(context: AudioContext, output: AudioNode, track: RaceTrack) {
  const gain = context.createGain(),
    fader = context.createGain(),
    // The countdown's dip: a little lower and a little softer from the 3 until GO.
    duck = context.createGain(),
    soften = context.createBiquadFilter();
  soften.type = "lowpass";
  soften.Q.value = 0.5;
  soften.frequency.value = DUCK_OPEN;
  fader.connect(duck).connect(soften).connect(gain);
  gain.connect(output);
  /** Puts the dip back to nothing at once. */
  function clearDuck() {
    const now = context.currentTime;
    duck.gain.cancelScheduledValues(now);
    soften.frequency.cancelScheduledValues(now);
    duck.gain.setValueAtTime(1, now);
    soften.frequency.setValueAtTime(DUCK_OPEN, now);
  }
  const loading = new AbortController();
  let buffer: AudioBuffer | undefined,
    source: AudioBufferSourceNode | null = null,
    wanted = false,
    /** The share of full level the music is heading for. */
    target = 1,
    voiceAt = 0,
    disposed = false,
    failed = false;

  /** Moves the fader smoothly from where it stands now to `to` over `seconds`. */
  function ramp(to: number, seconds: number, from = fader.gain.value) {
    const now = context.currentTime;
    fader.gain.cancelScheduledValues(now);
    fader.gain.setValueAtTime(from, now);
    fader.gain.linearRampToValueAtTime(to, now + seconds);
  }

  function begin() {
    if (!buffer || source || disposed || !wanted) return;
    const voice = context.createBufferSource();
    voice.buffer = buffer;
    voice.loop = true;
    voice.loopStart = 0;
    voice.loopEnd = buffer.duration;
    voice.connect(fader);
    // It enters at half level and rises to where it is meant to be.
    ramp(target, ENTRY_SECONDS * Math.abs(target - ENTRY_LEVEL) / (1 - ENTRY_LEVEL) || 0.01, ENTRY_LEVEL);
    voiceAt = context.currentTime;
    voice.start(voiceAt);
    source = voice;
  }

  function stop() {
    wanted = false;
    clearDuck();
    source?.stop();
    source?.disconnect();
    source = null;
  }

  void fetch(track.url, { signal: loading.signal })
    .then((response) => {
      if (!response.ok) throw new Error(`Music request failed (${response.status})`);
      return response.arrayBuffer();
    })
    .then((data) => context.decodeAudioData(data))
    .then((decoded) => {
      if (disposed) return;
      const rate = decoded.sampleRate;
      const startFrame = Math.round(track.beat * rate);
      const endFrame = Math.round(track.end * rate);
      if (startFrame < 0 || endFrame <= startFrame || endFrame > decoded.length) {
        throw new Error("Race music cue points are outside the track");
      }
      // Only the full groove enters playback: no generated build-up or outro, and no media file is copied to the app.
      const prepared = context.createBuffer(decoded.numberOfChannels, endFrame - startFrame, rate);
      const seam = Math.min(Math.round(rate * 0.008), endFrame - startFrame, startFrame);
      for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
        const original = decoded.getChannelData(channel);
        const samples = prepared.getChannelData(channel);
        samples.set(original.subarray(startFrame, endFrame));
        // Smooth the loop return into the groove's first downbeat; leave its first attack untouched.
        for (let i = 0; i < seam; i++) {
          const t = (i + 1) / seam;
          const mix = t * t * (3 - 2 * t);
          const index = prepared.length - seam + i;
          samples[index] += (original[startFrame - seam + i] - samples[index]) * mix;
        }
      }
      buffer = prepared;
      begin();
    })
    .catch((error) => {
      if (disposed) return;
      failed = true;
      console.warn("Race music could not load; racing remains available.", error);
    });

  return {
    set volume(value: number) {
      gain.gain.value = Math.max(0, Math.min(1, value));
    },
    /** Starts the music with its fade-in; while it plays already, nothing changes. */
    start() {
      if (disposed) return;
      wanted = true;
      begin();
    },
    /** Heads smoothly for `level` (a share of full) over `seconds`; music still to start enters toward it. */
    fadeTo(level: number, seconds: number) {
      target = level;
      if (source) ramp(level, seconds);
    },
    /** Dips the music from `from` until `until` (the 3 and GO, on the audio clock), from wherever it stands now. */
    duck(from: number, until: number) {
      const now = context.currentTime;
      duck.gain.cancelScheduledValues(now);
      soften.frequency.cancelScheduledValues(now);
      duck.gain.setValueAtTime(duck.gain.value, now);
      soften.frequency.setValueAtTime(soften.frequency.value, now);
      duck.gain.linearRampToValueAtTime(DUCK_LEVEL, from + 0.15);
      soften.frequency.exponentialRampToValueAtTime(DUCK_CLOSED, from + 0.15);
      duck.gain.setValueAtTime(DUCK_LEVEL, until);
      soften.frequency.setValueAtTime(DUCK_CLOSED, until);
      duck.gain.linearRampToValueAtTime(1, until + DUCK_RETURN);
      soften.frequency.exponentialRampToValueAtTime(DUCK_OPEN, until + DUCK_RETURN);
    },
    clearDuck,
    stop,
    state() {
      return {
        duck: duck.gain.value,
        tone: soften.frequency.value,
        loaded: Boolean(buffer),
        failed,
        voices: source ? 1 : 0,
        /** The share of full level it plays at now. */
        fader: source ? fader.gain.value : 0,
        /** Seconds since this voice began; a restart of the song would set it back to 0. */
        playing: source ? context.currentTime - voiceAt : null,
        loopEnd: buffer?.duration ?? null,
      };
    },
    dispose() {
      disposed = true;
      loading.abort();
      stop();
      buffer = undefined;
      fader.disconnect();
      duck.disconnect();
      soften.disconnect();
      gain.disconnect();
    },
  };
}