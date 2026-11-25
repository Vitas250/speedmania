/**
 * The menu floodlights' life: every bar twinkles softly on its own slow cycle. One design for all of them;
 * only each bar's seeded timing differs. Pure functions of the seed and the time in seconds, so the motion
 * is the same at any frame rate.
 */
const hash = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

export interface Lamp {
  /** Twinkle cycle, 1 to 3 seconds. */
  cycle: number;
  phase: number;
  phase2: number;
}

export function lampSeed(index: number): Lamp {
  const seed = index * 13.37 + 1;
  return {
    cycle: 1 + 2 * hash(seed),
    phase: 2 * Math.PI * hash(seed + 1),
    phase2: 2 * Math.PI * hash(seed + 2),
  };
}

/** The flare's brightness (1 = as designed; 0.75 to 1 twinkling) and its size (0.95 to 1.05). */
export function lampAt(lamp: Lamp, t: number) {
  const w =
    0.5 +
    0.35 * Math.sin((2 * Math.PI * t) / lamp.cycle + lamp.phase) +
    0.15 * Math.sin((2 * Math.PI * t) / (lamp.cycle * 2.3) + lamp.phase2);
  return { bright: 0.75 + 0.25 * w, scale: 0.95 + 0.1 * w };
}

/** Reduced motion: every light steady, as designed. */
export const STEADY = { bright: 1, scale: 1 } as const;