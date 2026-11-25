import { resample, spline } from "./carCurves.ts";
import { CROWN } from "./carSides.ts";

/**
 * The cockpit block: the raised centre of the body, from the tail to its front, painted behind the roll hoop and
 * glass ahead of it. Its painted part is the body's own shell (carSides.ts raises the shell's top into it and rounds
 * the join into the deck); the glass sits just over the block's shape ahead of the hoop.
 */
export interface Block {
  /** The dome's half-width at its centre line `c`, its centre's height and its top above that. */
  w: number;
  c: number;
  top: number;
  /** Inside the glass the paint stops at this height: the cockpit's floor round the driver. */
  floor: number;
}

/** The block's front: 36% of the way from the front axle (z 1.5) to the rear axle (z -1.45). */
export const BLOCK_FRONT = 1.5 - 2.95 * 0.36;
/** The roll hoop, where the paint ends and the glass begins. */
export const HOOP_Z = -0.25;
/** The block is this much wider than the spine it replaces, at every height. */
export const BLOCK_WIDEN = 1.2;
/** The glass stands this far off the paint's shape, so the two never flicker through each other. */
const GLASS_GAP = 0.003;
/** The glass's centre line, and the cockpit floor's height inside it. */
const GLASS_CENTRE = 0.63,
  FLOOR = 0.75;

/** The engine cover's key sections [z, half-width, top, bottom, centre], from its end to the roll hoop. */
const COVER = [
  [-1.855, 0.05, 0.04, 0.05, 0.6],
  [-1.5, 0.13, 0.15, 0.08, 0.66],
  [-1.0, 0.2, 0.26, 0.06, 0.69],
  [-0.75, 0.23, 0.295, 0.1, 0.68],
  [-0.5, 0.26, 0.325, 0.08, 0.66],
];
/** Behind this the cover settles into the deck along one smooth curve, meeting it level. */
const COVER_END = COVER[0][0],
  COVER_RAMP = COVER[1][0],
  DECK_CENTRE = 0.635 + CROWN;

/**
 * The canopy's stations from the roll hoop to its tip, `length` long: one clean teardrop. Its top and its width each
 * follow a single smooth curve, its centre stays level, and the stations crowd toward the tip, where it curves fastest.
 */
function canopy(length: number, widen: number) {
  return Array.from({ length: 12 }, (_, i) => {
    const u = 1 - (1 - i / 11) ** 1.3,
      z = HOOP_Z + length * u;
    const top = 0.012 + 0.338 * Math.sqrt(Math.max(0, 1 - u ** 1.8));
    const width = (0.02 + 0.26 * Math.sqrt(Math.max(0, 1 - u ** 3)) * (1 + 0.35 * u)) * widen;
    return [z, width, top, 0.05 - 0.038 * u * u, GLASS_CENTRE];
  });
}

// The cover keeps the line it had, running on into the canopy as it first stood.
const ORIGINAL_CANOPY = canopy(1.13, 1);
const coverKeys = [...COVER, ORIGINAL_CANOPY[0], ORIGINAL_CANOPY[1]];
const [coverWidth, coverTop, , coverCentre] = [1, 2, 3, 4].map((c) =>
  spline(
    coverKeys.map((key) => key[0]),
    coverKeys.map((key) => key[c]),
  ),
);
const coverHeight = (z: number) => coverTop(z) + coverCentre(z);
const RAMP_HEIGHT = coverHeight(COVER_RAMP) - DECK_CENTRE,
  RAMP_SLOPE = (coverHeight(COVER_RAMP + 0.001) - coverHeight(COVER_RAMP - 0.001)) / 0.002;

/** The glass's shape, closely stepped: the paint follows it between these rings exactly as the glass's mesh does. */
const GLASS_SHAPE = resample(canopy(BLOCK_FRONT - HOOP_Z, BLOCK_WIDEN)).stations;
/** The glass itself: the shape, a hair outside the paint everywhere past the hoop, where the two meet edge to edge. */
export const GLASS = GLASS_SHAPE.map(([z, w, top, bottom, c], i) => (i ? [z, w + GLASS_GAP, top + GLASS_GAP, bottom + GLASS_GAP, c] : [z, w, top, bottom, c]));

/** The block's section at `z`, or null where the body has none. */
export function blockAt(z: number): Block | null {
  if (z < COVER_END || z > BLOCK_FRONT) return null;
  if (z <= HOOP_Z) {
    const c = coverCentre(z);
    let height = coverHeight(z);
    if (z < COVER_RAMP) {
      // A cubic from level with the deck to the cover's own line and slope.
      const length = COVER_RAMP - COVER_END,
        s = (z - COVER_END) / length;
      height = DECK_CENTRE + RAMP_HEIGHT * (3 * s * s - 2 * s ** 3) + RAMP_SLOPE * length * (s ** 3 - s * s);
    }
    return { w: coverWidth(z) * BLOCK_WIDEN, c, top: height - c, floor: Infinity };
  }
  let i = 0;
  while (i < GLASS_SHAPE.length - 2 && GLASS_SHAPE[i + 1][0] < z) i++;
  const a = GLASS_SHAPE[i],
    b = GLASS_SHAPE[i + 1],
    s = Math.min(1, Math.max(0, (z - a[0]) / (b[0] - a[0])));
  return { w: a[1] + (b[1] - a[1]) * s, c: GLASS_CENTRE, top: a[2] + (b[2] - a[2]) * s, floor: FLOOR };
}