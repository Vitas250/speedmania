/**
 * The small green particles by the menu's horizon: each fades in, drifts slowly up and sideways on a soft
 * curve, fades out, and a new one comes at another free spot. New ones are born at an even, slightly random
 * rhythm, so about TARGET are on screen at any time. Places are screen units: `u` across the width, `lift`
 * down from the top of their band in screen heights. Timing is in seconds, the same at any frame rate.
 */
export const MOTES = 16;
/** About this many live at once: lives average 8 s, one is born every 8 / TARGET s. */
const TARGET = 12;
/** Fade in and fade out, in seconds. */
export const FADE = 2;
/** The band's height, in screen heights. */
export const BAND = 0.11;

const rand = (from: number, to: number) => from + Math.random() * (to - from);
const ease = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

interface Mote {
  live: boolean;
  age: number;
  life: number;
  u: number;
  lift: number;
  du: number;
  dlift: number;
  bend: number;
  size: number;
  bright: number;
}

export interface MoteView {
  u: number;
  lift: number;
  /** Its size, in screen heights. */
  size: number;
  alpha: number;
}

export function createMotes() {
  const motes: Mote[] = Array.from({ length: MOTES }, () => ({
    live: false,
    age: 0,
    life: 1,
    u: 0,
    lift: 0,
    du: 0,
    dlift: 0,
    bend: 0,
    size: 0,
    bright: 0,
  }));
  let first = true,
    nextBirth = 0,
    checkIn = 0;

  const place = (mote: Mote) => {
    const p = mote.age / mote.life,
      e = ease(p);
    return { u: mote.u + mote.du * e + mote.bend * Math.sin(Math.PI * p), lift: mote.lift + mote.dlift * e };
  };

  /** A new particle at a free spot, `age` seconds into its life; false when no free spot turned up. */
  function spawn(mote: Mote, age: number, aspect: number, free: (u: number, lift: number) => boolean) {
    for (let tries = 0; tries < 12; tries++) {
      const u = rand(0.03, 0.97),
        lift = rand(0.1, 0.9) * BAND;
      if (!free(u, lift)) continue;
      // Farther ones look a little smaller and softer.
      const far = Math.random(),
        distance = rand(0.02, 0.04),
        angle = rand(25, 70) * (Math.PI / 180),
        side = Math.random() < 0.5 ? -1 : 1,
        life = rand(6, 10);
      Object.assign(mote, {
        live: true,
        life,
        age: Math.min(age, life * 0.95),
        u,
        lift,
        du: side * distance * Math.cos(angle),
        dlift: -distance * Math.sin(angle) * aspect,
        bend: rand(-0.3, 0.3) * distance,
        size: 0.02 - 0.009 * far,
        bright: 1 - 0.45 * far,
      });
      return true;
    }
    return false;
  }

  return {
    /** Advances them by `dt` seconds; `still` (reduced motion) holds them where they are. */
    step(dt: number, still: boolean, aspect: number, free: (u: number, lift: number) => boolean) {
      if (first) {
        // The menu opens with them already at every stage of their lives, so they never come or go together.
        first = false;
        for (let i = 0; i < TARGET; i++) spawn(motes[i], ((i + Math.random()) / TARGET) * 8, aspect, free);
        nextBirth = rand(0.4, 1.0);
        return;
      }
      if (still) return;
      checkIn -= dt;
      const recheck = checkIn <= 0;
      if (recheck) checkIn = 1;
      for (const mote of motes) {
        if (!mote.live) continue;
        mote.age += dt;
        if (mote.age >= mote.life) mote.live = false;
        // One that the menus now cover (another screen came up) fades out from here.
        else if (recheck && mote.life - mote.age > FADE) {
          const at = place(mote);
          if (!free(at.u, at.lift)) mote.life = mote.age + FADE;
        }
      }
      nextBirth -= dt;
      if (nextBirth <= 0) {
        const slot = motes.find((mote) => !mote.live);
        // No free spot yet: try again shortly.
        nextBirth = slot && spawn(slot, 0, aspect, free) ? rand(0.58, 0.75) : 0.25;
      }
    },
    /** Each particle as it now stands; null for a slot not in use. */
    view(index: number, still: boolean): MoteView | null {
      const mote = motes[index];
      if (!mote.live) return null;
      const fade = ease(mote.age / FADE) * ease((mote.life - mote.age) / FADE);
      return { ...place(mote), size: mote.size, alpha: mote.bright * (still ? 1 : fade) };
    },
  };
}