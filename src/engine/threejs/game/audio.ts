import * as THREE from "three";
import { createMusicLoop } from "./musicLoop.ts";
import { RACE_INTRO_SECONDS, createRaceMusic } from "./raceMusic.ts";
import { createCountdownSound } from "./countdownSound.ts";
import { createEngineSound } from "./engineSound.ts";
import type { EngineInput } from "./engineModel.ts";
import { createFinishSound } from "./finishSound.ts";
import type { Medal } from "./storage.ts";

// Library effects: Kenney "Interface Sounds", "Impact Sounds" and "Music Jingles" (CC0). Music: generated for this game.
const BASE = "https://wixmp-41f3dba9821647c997b48b7b.wixmp.com/gameix/a/da505f39-8745-4844-894b-592675b172b6/";
const CLIPS = {
  click: `${BASE}kenney-interface-sounds-55710b3194d8a3c2.wav`,
  checkpoint: `${BASE}kenney-interface-sounds-a96571ffe4b19a73.wav`,
};
/** The thump's loudest, at full strength: two steps of 20% over the landing it was first made for, still well under clipping. */
const THUMP_GAIN = 0.4 * 1.2 * 1.2;
/** A server's countdown hits are put back on its clock once they drift this many seconds off it. */
const FOLLOW_SLACK = 0.02;
// The generated menu theme, cleaned up: rumble cut, bass centred and tightened, fizz tamed, glued and limited to -1 dB, soft edges, same loudness.
const MENU_MUSIC = "https://base44.app/api/apps/6af62d7a50678113ce60f1f6/files/mp/public/6af62d7a50678113ce60f1f6/21e3705d5_speedmania-menu-dawn-stadium-polished-v3.wav";
// Keep the original cues intact so the driving-music audition is easy to undo.
const RACE_TRACKS = {
  sunlitBounce: {
    url: `${BASE}75809fdb2530e4782f1da8eca4f17120e58cb381155b65f7964d4e37c6a41fcb.wav`,
    intro: 0.02,
    beat: 16.02,
    end: 112.02,
  },
  risingLine: {
    url: "https://media.base44.com/files/public/6af62d7a50678113ce60f1f6/c689e8411_rising-line-test-129bpm-fsharp-minor-90s.wav",
    intro: 0,
    // 129 BPM: start at the first full-groove downbeat, on bar 3.
    // Repeat 40 complete bars, ending on the matching chord before the file's fade.
    beat: (60 / 129) * 4 * 2,
    end: (60 / 129) * 4 * 42,
  },
  perforatedLandscape: {
    url: `${BASE}uploaded-8d5a7cd0-d244-4ddf-9782-cda99ab51428.mp3`,
    intro: 0,
    // 127 BPM: the drum groove's first kick, after the pad intro.
    // Repeat 100 complete bars, up to the closing hit before the fade.
    beat: 7.6,
    end: 196.6,
  },
};
const RACE_MUSIC = RACE_TRACKS.perforatedLandscape;
// Race music sits under the engine and the checkpoint chime.
const MUSIC_LEVEL = { menu: 0.32, race: 0.22 * 1.2 };

export type MusicKind = "menu" | "race" | "none";

export function createAudio() {
  const context = THREE.AudioContext.getContext() as unknown as AudioContext;
  const master = context.createGain();
  master.connect(context.destination);
  let volume = 0.8,
    engineVolume = 0.5,
    muted = false,
    unlocked = false,
    frozen = false,
    wanted: MusicKind = "none";
  const clips = Object.fromEntries(
    Object.entries(CLIPS).map(([name, url]) => {
      const element = new Audio(url);
      element.preload = "auto";
      return [name, element];
    }),
  ) as Record<keyof typeof CLIPS, HTMLAudioElement>;
  // Race drums: lift the kick's thump and the snare's crack.
  const kick = context.createBiquadFilter(),
    snare = context.createBiquadFilter();
  kick.type = snare.type = "peaking";
  kick.frequency.value = 70;
  kick.Q.value = 1;
  kick.gain.value = 5;
  snare.frequency.value = 2800;
  snare.Q.value = 0.8;
  snare.gain.value = 3.5;
  kick.connect(snare);
  snare.connect(context.destination);
  // Preload during menus; starting a race never waits for a music download.
  const menuTrack = createMusicLoop(MENU_MUSIC);
  const raceTrack = createRaceMusic(context, kick, RACE_MUSIC);
  /** When the countdown began, on the audio clock: its numbers and cues follow it. */
  let countdownAt: number | null = null;
  const level = () => (muted ? 0 : volume);
  const finishSound = createFinishSound(context, master);
  const countdownSound = createCountdownSound(context, master);

  // A single layered engine graph, created only after a player gesture.
  let engine: ReturnType<typeof createEngineSound> | undefined;
  function startEngine() {
    if (engine) return;
    engine = createEngineSound(context, master);
    engine.setVolume(engineVolume);
  }

  function applyLevels() {
    master.gain.value = level();
    engine?.setVolume(engineVolume);
    menuTrack.volume = level() * MUSIC_LEVEL.menu;
    raceTrack.volume = level() * MUSIC_LEVEL.race;
  }

  function syncMusic() {
    if (wanted === "menu" && unlocked && !frozen) void menuTrack.play().catch(() => {});
    else menuTrack.pause();
    // Playback starts only after a player gesture; the audio clock freezes with the game.
    if (wanted === "race") {
      if (unlocked && !frozen) raceTrack.start();
    } else {
      raceTrack.stop();
      countdownAt = null;
    }
  }

  function tone(frequency: number, duration: number, type: OscillatorType = "sine", gainValue = 0.25, glide = 0) {
    if (!unlocked) return;
    const oscillator = context.createOscillator(),
      gain = context.createGain(),
      now = context.currentTime;
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, now);
    if (glide) oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, frequency + glide), now + duration);
    gain.gain.setValueAtTime(gainValue, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    oscillator.connect(gain);
    gain.connect(master);
    oscillator.start(now);
    oscillator.stop(now + duration + 0.02);
  }

  /**
   * The moment of the audio clock reaching the speakers now: what is scheduled for it is heard now. The output timestamp pairs
   * it with the page's clock; without one, the audio clock less the output's delay.
   */
  function heardNow() {
    const heard = context.getOutputTimestamp?.();
    if (heard?.contextTime && heard.performanceTime) return heard.contextTime + (performance.now() - heard.performanceTime) / 1000;
    return context.currentTime - (context.outputLatency || context.baseLatency || 0);
  }
  /** The countdown follows a server's clock rather than starting on the audio clock. */
  let following = false;
  /**
   * A server's countdown, every frame until GO: its 3 is `lead` seconds off on the server's clock. The hits are scheduled on
   * the audio clock for that moment, less the time sound takes to reach the speakers, so each is heard as its number shows.
   * Audio that is locked, suspended or frozen schedules nothing; once it runs, and whenever the two clocks part (a hidden tab,
   * a clock correction), the hits are put back on time, leaving out the beats already gone.
   */
  function followCountdown(lead: number) {
    if (!following || !unlocked || frozen || context.state !== "running") return;
    const at = heardNow() + lead;
    if (countdownAt !== null && Math.abs(at - countdownAt) < FOLLOW_SLACK) return;
    countdownAt = at;
    countdownSound.start(at);
    raceTrack.duck(at, at + RACE_INTRO_SECONDS);
  }

  function play(name: keyof typeof CLIPS, gain = 0.7) {
    if (!unlocked || frozen) return;
    const clip = clips[name].cloneNode() as HTMLAudioElement;
    clip.volume = Math.min(1, level() * gain);
    void clip.play().catch(() => {});
  }

  return {
    /** Call from a player gesture; browsers keep audio locked until then. */
    unlock() {
      if (unlocked) return;
      unlocked = true;
      if (!frozen) void context.resume().catch(() => {});
      startEngine();
      applyLevels();
      syncMusic();
    },
    setLevels(nextVolume: number, nextMuted: boolean, nextEngineVolume = engineVolume) {
      volume = nextVolume;
      muted = nextMuted;
      engineVolume = nextEngineVolume;
      applyLevels();
    },
    music(kind: MusicKind) {
      if (kind === wanted) return;
      wanted = kind;
      countdownSound.stop();
      finishSound.stop();
      applyLevels();
      syncMusic();
    },
    /**
     * Every launch, instant retries too: a fresh countdown on the audio clock. The race music starts as the track is entered
     * and rises to full from half over 4 s; on a retry it plays on and rises back to full over 2 s.
     */
    raceMusic(lead?: number) {
      finishSound.stop();
      countdownSound.stop();
      // A server's countdown: its 3 is `lead` seconds off on the server's clock, and followCountdown keeps the hits on it.
      following = lead !== undefined;
      countdownAt = following ? null : context.currentTime;
      wanted = "race";
      raceTrack.fadeTo(1, 2);
      applyLevels();
      // The countdown hits, and the music's dip from the 3 until GO under them.
      if (following) followCountdown(lead!);
      else if (unlocked) {
        countdownSound.start(countdownAt!);
        raceTrack.duck(countdownAt!, countdownAt! + RACE_INTRO_SECONDS);
      } else raceTrack.clearDuck();
      syncMusic();
      return true;
    },
    followCountdown,
    introRemaining() {
      return unlocked && context.state === "running" && countdownAt !== null && !following ? countdownAt + RACE_INTRO_SECONDS - context.currentTime : null;
    },
    state() {
      const race = raceTrack.state();
      return { ...race, kind: wanted, unlocked, frozen, level: level() * MUSIC_LEVEL.race * race.fader };
    },
    finish(newBest: boolean, medal: Medal) {
      // The music plays on under the finish, lowered to half over a second.
      raceTrack.fadeTo(0.5, 1);
      if (unlocked && !frozen) finishSound.play(newBest, medal);
    },
    engine(delta: number, input: EngineInput) {
      if (unlocked && !frozen) engine?.update(delta, input);
    },
    silenceEngine() { engine?.silence(); },
    resetEngine() { engine?.reset(); },
    engineState() { return engine?.state() ?? null; },
    play,
    turbo(strength: 1 | 2 = 1) {
      if (unlocked && !frozen) engine?.boost(strength);
    },
    /**
     * Every impact, a landing or a hit on a wall, block or ramp: one low thump, louder the harder it was
     * (`strength` 0 to 1), each a few percent off in pitch so repeats never sound the same.
     */
    thump(strength: number) {
      if (frozen) return;
      const pitch = 1 + (Math.random() * 2 - 1) * 0.04;
      tone(90 * pitch, 0.22, "sine", THUMP_GAIN * (0.45 + 0.55 * Math.min(1, Math.max(0, strength))), -50 * pitch);
    },
    /** Engine-Off: a falling tone as the power cuts, a rising one as it returns. */
    power(on: boolean) {
      tone(on ? 170 : 440, 0.4, "sawtooth", 0.14, on ? 330 : -320);
    },
    respawn() {
      tone(520, 0.2, "triangle", 0.2, -260);
    },
    freeze() {
      frozen = true;
      // A server's countdown runs on while the game is away: its hits are scheduled afresh on coming back.
      if (following) {
        countdownSound.stop();
        countdownAt = null;
      }
      void context.suspend().catch(() => {});
      syncMusic();
    },
    unfreeze() {
      frozen = false;
      if (unlocked) void context.resume().catch(() => {});
      syncMusic();
    },
    dispose() {
      menuTrack.dispose();
      raceTrack.dispose();
      kick.disconnect();
      snare.disconnect();
      engine?.dispose();
      finishSound.dispose();
      countdownSound.dispose();
      master.disconnect();
    },
  };
}

export type GameAudio = ReturnType<typeof createAudio>;