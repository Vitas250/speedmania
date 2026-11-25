import * as THREE from "three";
import type { CarMaterials } from "./car.ts";
import type { Block } from "./carCockpit.ts";

type Add = (geometry: THREE.BufferGeometry, material: THREE.Material, shadow?: boolean) => THREE.Mesh;

/** Points round each of the tub's sections. */
export const TUB_SEGMENTS = 160;
const QUARTER = TUB_SEGMENTS / 4;
/** Of each half section's points, these run from the underside's centre to the side's widest point; the rest go over the top. */
export const LOWER_POINTS = 28;
/** The tub's sections start at the middle of its underside, so its sides carry no seam. */
export const TUB_START = -Math.PI / 2;

/**
 * The wide sides' section, in metres: a deck (SHOULDER of the way up the top) running out to the side, an outer top
 * edge and a tuck in at the foot. The cockpit block rises out of the deck's middle (see `tubRing`).
 * In the rear section (`soft` 0) the sides are upright with REAR_EDGE's rounded edges; on the side panels (`soft` 1) the top edge
 * rounds over a third of the panel's height, the side curves all the way down and the foot tucks well in.
 */
const SHOULDER = 0.44,
  SOFT_TUCK = 0.07;
/**
 * The rear section's edges, in metres, the same at every section from the side panels' end to the tail's face, so its
 * sides run straight back and stand upright: the top edge's rounding across and down, and the foot's tuck across and up.
 */
const REAR_EDGE = { across: 0.08, down: 0.09, tuckX: 0.045, tuckY: 0.09 };
/** The deck rises this much from its outer edges to the middle: gently curved from side to side. */
export const CROWN = 0.025;
/** The wide sections' flat underside stands this far over the floor's top, so the two never flicker through each other. */
export const LIFT = 0.008;
/** How much a radian of turn counts against a metre of length when spacing points round the section: corners get more. */
const TURN = 0.15;

const lerp = (a: number, b: number, s: number) => a + (b - a) * s;

/** `count` + 1 points along a line, closer together where it turns. */
function even(line: number[][], count: number) {
  const points = line.filter((p, i) => i === 0 || Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) > 1e-6);
  const along = [0];
  for (let i = 1; i < points.length; i++) {
    let turn = 0;
    if (i > 1) {
      const d =
        Math.atan2(points[i][1] - points[i - 1][1], points[i][0] - points[i - 1][0]) -
        Math.atan2(points[i - 1][1] - points[i - 2][1], points[i - 1][0] - points[i - 2][0]);
      turn = Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
    }
    along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]) + TURN * turn);
  }
  const total = along[along.length - 1],
    out: number[][] = [];
  // A section shrunk to a point: every point is that one.
  if (total < 1e-9) return Array.from({ length: count + 1 }, () => [...points[0]]);
  let k = 0;
  for (let n = 0; n <= count; n++) {
    const target = (total * n) / count;
    while (k < along.length - 2 && along[k + 1] < target) k++;
    const s = Math.min(1, (target - along[k]) / (along[k + 1] - along[k] || 1));
    out.push([points[k][0] + (points[k + 1][0] - points[k][0]) * s, points[k][1] + (points[k + 1][1] - points[k][1]) * s]);
  }
  return out;
}

/** A section's edge sizes: the top edge's rounding across and down, and the foot's tuck across and up. */
export function sideRounding(station: number[]) {
  // `inset`: a section drawn that far in from the tail's outline (its face's frame), whose top corners round about the same centres.
  const [, , top, bottom, cy, , , , , deck = 0, soft = 0, inset = 0] = station,
    low = cy - bottom + LIFT,
    height = (deck || cy + top * SHOULDER) - low;
  return {
    low,
    height,
    across: lerp(REAR_EDGE.across - inset, height / 3, soft),
    down: lerp(REAR_EDGE.down - inset, height / 2, soft),
    tuckX: lerp(REAR_EDGE.tuckX, SOFT_TUCK, soft),
    tuckY: lerp(REAR_EDGE.tuckY, height / 2, soft),
  };
}

const outlines = new WeakMap<number[], number[][][]>();
/** A station's wide section, its right half: from the underside's centre to the side's widest point, and on to the top's centre. */
function outline(station: number[]) {
  const found = outlines.get(station);
  if (found) return found;
  const [, w, top, , cy, , , , , deck = 0] = station,
    { low, across, down, tuckX, tuckY } = sideRounding(station),
    shoulder = deck || cy + top * SHOULDER,
    deckAt = (x: number) => shoulder + CROWN * (1 - (x / w) ** 2),
    edge = deckAt(w - across),
    widest = low + tuckY;
  const lower: number[][] = [];
  for (let k = 0; k <= 30; k++) lower.push([((w - tuckX) * k) / 30, low]);
  for (let k = 1; k <= 20; k++) {
    const a = -Math.PI / 2 + (k / 20) * (Math.PI / 2);
    lower.push([w - tuckX + tuckX * Math.cos(a), widest + tuckY * Math.sin(a)]);
  }
  const upper: number[][] = [];
  for (let k = 0; k <= 4; k++) upper.push([w, widest + ((edge - down - widest) * k) / 4]);
  for (let k = 1; k <= 24; k++) {
    const a = (k / 24) * (Math.PI / 2);
    upper.push([w - across + across * Math.cos(a), edge - down + down * Math.sin(a)]);
  }
  for (let k = 1; k <= 80; k++) {
    const x = (w - across) * (1 - k / 80);
    upper.push([x, deckAt(x)]);
  }
  const result = [even(lower, QUARTER), even(upper, QUARTER)];
  outlines.set(station, result);
  return result;
}

/** The point `t` of the way round a station's wide section, from the underside's centre, up the right side and over. */
export function slabPoint(station: number[], t: number) {
  const [lower, upper] = outline(station);
  const q = (((t % 1) + 1) % 1) * 4,
    part = Math.min(3, Math.floor(q)),
    s = q - part;
  const [list, along, side] = part === 0 ? [lower, s, 1] : part === 1 ? [upper, s, 1] : part === 2 ? [upper, 1 - s, -1] : [lower, 1 - s, -1];
  const f = along * QUARTER,
    k = Math.min(QUARTER - 1, Math.floor(f)),
    r = f - k;
  return [side * (list[k][0] + (list[k + 1][0] - list[k][0]) * r), list[k][1] + (list[k + 1][1] - list[k][1]) * r];
}

/** The radius of the soft curve where the cockpit block meets the deck, in metres. */
export const BLOCK_FILLET = 0.1;
/** Points taken round each half section before they are spaced out, and the step across the block's top. */
const DENSE = 480,
  GRID = 0.002;
/** How softly the block leaves the surface under it where it rises gently, as at its front: the blend's reach in metres. */
const BLEND = 0.08;
const softMax = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + (h * h * k) / 4;
};
const softMin = (a: number, b: number, k: number) => -softMax(-a, -b, k);

/**
 * The top of a half section from its widest point in to the centre, with the cockpit block raised out of it. The
 * block's dome stands on the surface and the join is rolled round with a ball of BLOCK_FILLET's radius (a closing:
 * every inside corner it cannot reach is filled), so the two meet in one round curve with no edge.
 */
function raise(upper: number[][], block: Block) {
  // The stretch of the top that runs steadily in toward the centre, as far out as the fillet reaches.
  const reach = block.w + 2.5 * BLOCK_FILLET;
  let s = upper.length - 1;
  while (s > 0 && upper[s - 1][0] >= upper[s][0] - 1e-9 && upper[s - 1][0] <= reach) s--;
  const field = upper.slice(s).reverse(),
    X = field[field.length - 1][0];
  if (X < 1e-6) return upper;
  const surface = (x: number) => {
    x = Math.abs(x);
    if (x >= X) {
      const [a, b] = [field[field.length - 2], field[field.length - 1]];
      return b[1] + ((b[1] - a[1]) / Math.max(b[0] - a[0], 1e-6)) * (x - X);
    }
    let i = 0;
    while (i < field.length - 2 && field[i + 1][0] < x) i++;
    const [a, b] = [field[i], field[i + 1]];
    return a[1] + ((b[1] - a[1]) * (x - a[0])) / Math.max(b[0] - a[0], 1e-9);
  };
  const { w, c, top, floor } = block;
  const dome = (x: number) => {
    x = Math.abs(x);
    const y = x < w ? c + top * Math.sqrt(1 - (x / w) ** 2) : c - (x - w) * 50;
    return floor === Infinity ? y : softMin(y, floor, 0.02);
  };
  const n = Math.ceil(X / GRID),
    dx = X / n,
    m = Math.ceil(BLOCK_FILLET / dx),
    pad = 2 * m;
  // The surface with the dome on it, from -X - pad to X + pad.
  const raised = Array.from({ length: 2 * (n + pad) + 1 }, (_, k) => {
    const x = (k - n - pad) * dx,
      under = surface(x);
    return under + softMax(dome(x) - under, 0, BLEND);
  });
  const ball = Array.from({ length: m + 1 }, (_, k) => Math.sqrt(Math.max(0, BLOCK_FILLET ** 2 - (k * dx) ** 2)));
  const grown = raised.map((_, k) => {
    let best = -Infinity;
    for (let d = -m; d <= m; d++) {
      const v = raised[k + d];
      if (v !== undefined) best = Math.max(best, v + ball[Math.abs(d)]);
    }
    return best;
  });
  const rolled: number[][] = [];
  for (let i = n; i >= 0; i--) {
    const k = i + n + pad;
    let best = Infinity;
    for (let d = -m; d <= m; d++) best = Math.min(best, grown[k + d] - ball[Math.abs(d)]);
    rolled.push([i * dx, best]);
  }
  return [...upper.slice(0, s), ...rolled];
}

/**
 * One of the tub's sections as `segments` + 1 points, from the underside's centre up the right side, over the top
 * and back down the left: the section drawn by `base` (which takes the share of the way round, 0 to 0.5 for the right
 * half), with the cockpit block raised out of its top, its points spaced along it, closer where it turns.
 */
export function tubRing(segments: number, base: (t: number) => number[], block: Block | null) {
  const half = segments / 2,
    dense = Array.from({ length: DENSE + 1 }, (_, k) => base((k / DENSE) * 0.5));
  dense[0][0] = dense[DENSE][0] = 0;
  let widest = 0;
  dense.forEach((p, i) => {
    if (p[0] > dense[widest][0] + 1e-9) widest = i;
  });
  const upper = block ? raise(dense.slice(widest), block) : dense.slice(widest);
  const right = [...even(dense.slice(0, widest + 1), LOWER_POINTS), ...even(upper, half - LOWER_POINTS).slice(1)];
  return Array.from({ length: segments + 1 }, (_, j) => (j <= half ? right[j] : [-right[segments - j][0], right[segments - j][1]]));
}

/** A smooth curve through [z, value] points, rising and falling only where they do (monotone cubic), held beyond them. */
function curve(points: number[][]) {
  const n = points.length,
    d = points.slice(1).map(([z, v], i) => (v - points[i][1]) / (z - points[i][0]));
  const m = points.map((_, i) => {
    if (i === 0 || i === n - 1) return 0;
    const a = d[i - 1],
      b = d[i];
    if (a * b <= 0) return 0;
    const ha = points[i][0] - points[i - 1][0],
      hb = points[i + 1][0] - points[i][0];
    return (3 * (ha + hb)) / ((2 * hb + ha) / a + (hb + 2 * ha) / b);
  });
  return (z: number) => {
    if (z <= points[0][0]) return points[0][1];
    if (z >= points[n - 1][0]) return points[n - 1][1];
    let i = 0;
    while (z > points[i + 1][0]) i++;
    const h = points[i + 1][0] - points[i][0],
      s = (z - points[i][0]) / h;
    return (
      (2 * s ** 3 - 3 * s ** 2 + 1) * points[i][1] +
      (s ** 3 - 2 * s ** 2 + s) * h * m[i] +
      (3 * s ** 2 - 2 * s ** 3) * points[i + 1][1] +
      (s ** 3 - s ** 2) * h * m[i + 1]
    );
  };
}
/** From 0 to 1 between `from` and `to`, smooth in its slope and its curvature, so reflections show no line where it starts or ends. */
const smooth = (from: number, to: number, z: number) => {
  const t = THREE.MathUtils.clamp((z - from) / (to - from), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
};

/** A place along the wheelbase, from the front axle (0) to the rear axle (1), as z. */
const AT = (share: number) => 1.5 - 2.95 * share;
/** The widest half-width: the middles of the rear tires. */
export const BODY_HALF_WIDTH = 1.0;

/**
 * The body from above, as a share of its widest width at each place along the wheelbase: a thin nose widening slowly
 * into the bulge each side, whose outer face runs straight along the car from 55% to 70%, then a curve in to the
 * straight rear section between the rear tires. Each end of the straight stretch rounds off into the curves beside it.
 */
const PLAN_LINES = curve(
  [
    [1.08, 0.646],
    [0.87, 0.646],
    [0.825, 0.725],
    [0.78, 0.86],
    [0.74, 0.97],
    [0.725, 1.0],
    [0.525, 1.0],
    [0.51, 0.97],
    [0.48, 0.84],
    [0.45, 0.61],
    [0.25, 0.35],
    [0, 0.25],
    // The nose's own narrowing ahead of the front axle, so the curve runs on into it at the same slope.
    [-0.1017, 0.17],
    // Past the nose's last full section, so the taper runs on through it at an even slope.
    [-0.2, 0.0926],
  ].map(([share, width]) => [AT(share), width * BODY_HALF_WIDTH]),
);
/** How far along the car the outline is softened, in metres: every join between its stretches becomes a round curve. */
const PLAN_SOFT = 0.035;
const SOFT_TAPS = Array.from({ length: 41 }, (_, k) => {
  const d = ((k - 20) / 20) * 3 * PLAN_SOFT;
  return [d, Math.exp(-0.5 * (d / PLAN_SOFT) ** 2)];
});
const SOFT_SUM = SOFT_TAPS.reduce((sum, [, weight]) => sum + weight, 0);
/** Where the side panels end and the straight rear section starts, its half-width, and the stretch ahead of it where the softening fades out. */
const REAR_START = AT(0.87),
  REAR_HALF = 0.646 * BODY_HALF_WIDTH,
  REAR_FADE = 0.09;
/**
 * The body is narrowed by one fixed amount each side, a tenth of the wide parts' full width shared between the two sides,
 * from the tail through the side panels; ahead of them it eases smoothly to nothing, so the nose keeps its width from
 * NARROW_TO (a quarter of the way back from the front axle) forward.
 */
export const NARROW = 0.1 * BODY_HALF_WIDTH;
const NARROW_FROM = 0.2,
  NARROW_TO = AT(0.25);
/** The outline from above as first drawn: its lines, softened along the car; from the side panels' end back it is exactly the rear section's width. */
const WIDE_PLAN = (z: number) => {
  const soft = SOFT_TAPS.reduce((sum, [d, weight]) => sum + PLAN_LINES(z + d) * weight, 0) / SOFT_SUM;
  return REAR_HALF + (soft - REAR_HALF) * smooth(REAR_START, REAR_START + REAR_FADE, z);
};
const FULL_AT = WIDE_PLAN(NARROW_FROM),
  NONE_AT = WIDE_PLAN(NARROW_TO);
/**
 * The outline, narrowed. Ahead of NARROW_FROM the narrowing eases out by the outline's own width, so the taper into
 * the nose keeps its even slope and runs on smoothly, with no flat stretch, crease or bump.
 */
const PLAN = (z: number) => {
  const wide = WIDE_PLAN(z);
  return wide - (z <= NARROW_FROM ? NARROW : NARROW * smooth(NONE_AT, FULL_AT, wide));
};
/** The tub's height values along the car, through the sections it had: core top, underside depth and centre. */
const NOSE_TOP = curve([[0.6, 0.25], [1.0, 0.19], [1.5, 0.14]]),
  TOP = (z: number) => (z < 0.6 ? 0.1 + 0.15 * smooth(-1.7, -0.75, z) : NOSE_TOP(z)),
  BOTTOM = curve([[-1.6, 0.26], [-1.3, 0.3], [0.1, 0.29], [0.3, 0.28], [0.6, 0.27], [1.0, 0.22], [1.5, 0.15]]),
  CENTRE = curve([[0.1, 0.5], [0.3, 0.49], [0.6, 0.47], [1.0, 0.44], [1.5, 0.4]]);
/** Sections drawn from between the rear tires to the nose's last full section, evenly along the car. */
const BODY_STATIONS = 85,
  BODY_FROM = -1.6,
  BODY_TO = 1.8;

/**
 * The nose: from the side, its top one straight line rising evenly from the tip back to the cockpit block, its
 * underside level; across, every section the same soft shape (a little wider than tall, rounded top corners).
 * It takes over from the body's own lines between NOSE_FROM and NOSE_FULL.
 */
export const NOSE = { z: BODY_TO, top: 0.47, slope: 0.195, bottom: 0.2 };
const NOSE_FROM = 0.25,
  NOSE_FULL = 0.65,
  /** Taken off the tub's top exponent (1.7): the nose's top rounds at 2.4, with soft corners and no ridge. */
  NOSE_POINTED = -0.7;
const noseTop = (z: number) => NOSE.top + NOSE.slope * (NOSE.z - z);

/** The body's half-width at `z`, on the plan's curve. */
export const planWidth = (z: number) => PLAN(z);

/**
 * The tub's stations from between the rear tires to just behind the front axle, rear to front:
 * [z, half-width, top, bottom, centre, 0, 0, 0, wide section's share, deck height, softness]. The sections are the wide
 * ones from the tail to the bulge, so the two are one surface, softening from the tail's upright sides into the side
 * panels' rounded ones; the deck settles gently toward the rear. Ahead of the bulge they turn over a long stretch into
 * the tub's own rounded sections, which run on into the nose.
 */
export function bodyStations() {
  return Array.from({ length: BODY_STATIONS + 1 }, (_, k) => {
    const z = BODY_FROM + ((BODY_TO - BODY_FROM) * k) / BODY_STATIONS;
    // Toward the nose the body's lines give way to the nose's straight top and level underside.
    const n = smooth(NOSE_FROM, NOSE_FULL, z),
      upper = lerp(CENTRE(z) + TOP(z), noseTop(z), n),
      lower = lerp(CENTRE(z) - BOTTOM(z), NOSE.bottom, n),
      cy = lerp(CENTRE(z), (upper + lower) / 2, n);
    return [
      z,
      PLAN(z),
      upper - cy,
      cy - lower,
      cy,
      0,
      0,
      NOSE_POINTED * n,
      1 - smooth(-0.15, 0.55, z),
      0.635 + 0.045 * smooth(-1.2, -0.45, z),
      // The side panels' soft edges turn into the rear section's along the curve in between them.
      smooth(AT(0.87), AT(0.7), z),
    ];
  });
}

/**
 * The air opening on each side, on the front of the bulge facing forward and outward: along (z) and up (y), corner
 * radius (its share along z, where the body runs at about 40 degrees), the rounded paint lip leading into it, and depths, in metres.
 */
const INLET = { rear: -0.153, front: 0.115, low: 0.3, high: 0.61, radius: 0.04, squash: 0.75, lip: 0.02, grille: 0.08, depth: 0.12 };
/** The stretch of the tub's surface rebuilt round the opening reaches at least this far past it. */
const MARGIN = 0.015;
/** Points along each straight side and round each corner of the opening's outline. */
// About a row of the shell apart, so the surface rebuilt round the opening is made of small, even triangles that follow its curves.
const SIDE_STEPS = 30,
  CORNER_STEPS = 12,
  LIP_STEPS = 6;
const MIRROR = new THREE.Matrix4().makeScale(-1, 1, 1);

/** A rounded rectangle along and up the side, its corners `squash` as long along z: always the same number of points. */
function roundedLoop(rear: number, front: number, low: number, high: number, r: number, squash: number) {
  const rz = r * squash,
    loop: number[][] = [];
  const corners = [
    [front - rz, high - r, 0],
    [rear + rz, high - r, Math.PI / 2],
    [rear + rz, low + r, Math.PI],
    [front - rz, low + r, Math.PI * 1.5],
  ];
  corners.forEach(([cz, cy, from], c) => {
    for (let k = 0; k <= CORNER_STEPS; k++) {
      const a = from + (k / CORNER_STEPS) * (Math.PI / 2);
      loop.push([cz + rz * Math.cos(a), cy + r * Math.sin(a)]);
    }
    const [nz, ny, next] = corners[(c + 1) % 4],
      end = [cz + rz * Math.cos(from + Math.PI / 2), cy + r * Math.sin(from + Math.PI / 2)],
      start = [nz + rz * Math.cos(next), ny + r * Math.sin(next)];
    for (let k = 1; k < SIDE_STEPS; k++) loop.push([lerp(end[0], start[0], k / SIDE_STEPS), lerp(end[1], start[1], k / SIDE_STEPS)]);
  });
  return loop;
}

/** Turns each triangle to face the way its vertex normals point. */
function orient(geometry: THREE.BufferGeometry) {
  const p = geometry.attributes.position,
    n = geometry.attributes.normal,
    index = Array.from(geometry.index!.array);
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    c = new THREE.Vector3(),
    sum = new THREE.Vector3(),
    v = new THREE.Vector3();
  for (let t = 0; t < index.length; t += 3) {
    a.fromBufferAttribute(p, index[t]);
    b.fromBufferAttribute(p, index[t + 1]).sub(a);
    c.fromBufferAttribute(p, index[t + 2]).sub(a);
    sum.fromBufferAttribute(n, index[t]).add(v.fromBufferAttribute(n, index[t + 1])).add(v.fromBufferAttribute(n, index[t + 2]));
    if (b.cross(c).dot(sum) < 0) [index[t + 1], index[t + 2]] = [index[t + 2], index[t + 1]];
  }
  geometry.setIndex(index);
  return geometry;
}

function part(points: THREE.Vector3[], normals: THREE.Vector3[], uvs: number[][], index: number[]) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points.flatMap((p) => [p.x, p.y, p.z]), 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals.flatMap((p) => [p.x, p.y, p.z]), 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs.flat(), 2));
  geometry.setIndex(index);
  return orient(geometry);
}

/** Closed bands of quads through equal loops of points, in order. */
function bands(loops: THREE.Vector3[][], normals: THREE.Vector3[][], uvs: number[][]) {
  const count = loops[0].length,
    index: number[] = [];
  for (let l = 0; l < loops.length - 1; l++)
    for (let k = 0; k < count; k++) {
      const next = (k + 1) % count,
        a = l * count;
      index.push(a + k, a + next, a + count + next, a + k, a + count + next, a + count + k);
    }
  return part(loops.flat(), normals.flat(), loops.flatMap(() => uvs), index);
}

type SurfacePoint = { p: THREE.Vector3; n: THREE.Vector3; v: number };
/** Rings between the hole's rim and the cut's edge. */
const BAND_RINGS = 4;

/**
 * The shell's surface from the hole's rim out to the cut's edge, in the shell's own grid: rings laid on the surface a
 * step further out each time, then one strip zipped onto the edge's own points. It follows the shell's curve, never
 * folds, and shares every point of the rim and of the cut, so nothing can show through.
 */
function bandToEdge(
  contour: THREE.Vector2[],
  holeLine: THREE.Vector2[],
  edge: number[],
  rim: SurfacePoint[],
  onGrid: (p: THREE.Vector2) => SurfacePoint,
  onEdge: (n: number) => SurfacePoint,
) {
  const centre = holeLine.reduce((sum, p) => sum.add(p), new THREE.Vector2()).divideScalar(holeLine.length);
  const spin = Math.sign(THREE.ShapeUtils.area(holeLine)),
    a0 = Math.atan2(holeLine[0].y - centre.y, holeLine[0].x - centre.x);
  /** How far round from the hole's first point, the way the hole runs, from 0 to 2π. */
  const round = (p: THREE.Vector2) => {
    const a = (Math.atan2(p.y - centre.y, p.x - centre.x) - a0) * spin;
    return ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  };
  // The edge taken the way the hole runs, from the point nearest round from its first.
  let order = contour.map((_, k) => k);
  if (Math.sign(THREE.ShapeUtils.area(contour)) !== spin) order.reverse();
  const first = order.reduce((best, k) => (Math.min(round(contour[k]), Math.PI * 2 - round(contour[k])) < Math.min(round(contour[best]), Math.PI * 2 - round(contour[best])) ? k : best), order[0]);
  order = [...order.slice(order.indexOf(first)), ...order.slice(0, order.indexOf(first))];
  const outer = order.map((k) => contour[k]);
  // Each edge point's angle, rising steadily all the way round.
  const pb: number[] = [];
  outer.forEach((p, k) => {
    let a = round(p);
    if (k === 0 && a > Math.PI) a -= Math.PI * 2;
    while (k > 0 && a < pb[k - 1] - Math.PI) a += Math.PI * 2;
    pb.push(k > 0 ? Math.max(a, pb[k - 1]) : a);
  });
  const pa = holeLine.map(round);
  /** The edge at an angle round. */
  const edgeAt = (a: number) => {
    const C = outer.length;
    for (let k = 0; k < C; k++) {
      const from = pb[k],
        to = k + 1 < C ? pb[k + 1] : pb[0] + Math.PI * 2;
      for (const shift of [0, Math.PI * 2, -Math.PI * 2])
        if (a + shift >= from && a + shift <= to) return outer[k].clone().lerp(outer[(k + 1) % C], to > from ? (a + shift - from) / (to - from) : 0);
    }
    return outer[0].clone();
  };
  const targets = holeLine.map((_, k) => edgeAt(pa[k]));

  const points: SurfacePoint[] = [...rim],
    M = holeLine.length,
    index: number[] = [];
  for (let r = 1; r < BAND_RINGS; r++) points.push(...holeLine.map((p, k) => onGrid(p.clone().lerp(targets[k], r / BAND_RINGS))));
  for (let r = 0; r < BAND_RINGS - 1; r++)
    for (let k = 0; k < M; k++) {
      const a = r * M,
        next = (k + 1) % M;
      index.push(a + k, a + next, a + M + next, a + k, a + M + next, a + M + k);
    }
  // The last ring zipped onto the edge's own points, in step round the hole.
  const A = (BAND_RINGS - 1) * M,
    B = points.length,
    C = outer.length;
  points.push(...order.map((k) => onEdge(edge[k])));
  const angA = (i: number) => (i < M ? pa[i] : pa[i - M] + Math.PI * 2),
    angB = (j: number) => (j < C ? pb[j] : pb[j - C] + Math.PI * 2);
  for (let i = 0, j = 0; i < M || j < C; ) {
    if (j >= C || (i < M && angA(i + 1) <= angB(j + 1))) {
      index.push(A + (i % M), A + ((i + 1) % M), B + (j % C));
      i++;
    } else {
      index.push(A + (i % M), B + ((j + 1) % C), B + (j % C));
      j++;
    }
  }
  return part(
    points.map((s) => s.p),
    points.map((s) => s.n),
    points.map((s) => [0.5, s.v]),
    index,
  );
}

/**
 * Cuts the air openings into the tub's lofted shell, one each side, and returns what fills them: the shell's own
 * surface rebuilt round each hole (sharing the cut edge's points and normals, so no seam shows), a soft rounded paint
 * lip turning down into it, dark walls, a mesh grille set back inside and a dark back.
 */
export function cutInlets(geometry: THREE.BufferGeometry) {
  const N = TUB_SEGMENTS,
    ring = N + 1,
    position = geometry.attributes.position,
    normal = geometry.attributes.normal,
    uv = geometry.attributes.uv;
  const { rear, front, low, high, radius: r, squash, lip } = INLET;
  // The surface's hole: the opening grown by the lip all round.
  const outer = { rear: rear - lip * squash, front: front + lip * squash, low: low - lip, high: high + lip };
  const rows = position.count / ring,
    node = (i: number, j: number) => i * ring + j;
  const zAt = (i: number) => position.getZ(node(i, 0)),
    yAt = (i: number, j: number) => position.getY(node(i, j));
  /** The fractional row at `z`. */
  const rowOf = (z: number) => {
    let i = 0;
    while (i < rows - 2 && zAt(i + 1) < z) i++;
    return i + (z - zAt(i)) / (zAt(i + 1) - zAt(i));
  };
  /** The fractional column on row `i` at height `y`, going up the right side from the underside's centre. */
  const colOf = (i: number, y: number) => {
    let j = 0;
    while (j < N / 2 - 1 && yAt(i, j + 1) < y) j++;
    return j + (y - yAt(i, j)) / (yAt(i, j + 1) - yAt(i, j));
  };

  const onRow = (i: number, y: number) => {
    const f = colOf(i, y),
      j = Math.floor(f),
      a = node(i, j),
      b = node(i, j + 1),
      s = f - j;
    return {
      x: lerp(position.getX(a), position.getX(b), s),
      n: new THREE.Vector3().fromBufferAttribute(normal, a).lerp(new THREE.Vector3().fromBufferAttribute(normal, b), s),
      v: lerp(uv.getY(a), uv.getY(b), s),
    };
  };
  /** The shell's surface at a point along and up its right side. */
  const at = (z: number, y: number) => {
    const f = rowOf(z),
      i = Math.floor(f),
      s = f - i,
      A = onRow(i, y),
      B = onRow(i + 1, y);
    return { p: new THREE.Vector3(lerp(A.x, B.x, s), y, z), n: A.n.lerp(B.n, s).normalize(), v: lerp(A.v, B.v, s) };
  };

  const opening = roundedLoop(rear, front, low, high, r, squash),
    hole = roundedLoop(outer.rear, outer.front, outer.low, outer.high, r + lip, squash);
  const axis = at((rear + front) / 2, (low + high) / 2).n,
    inside = opening.map(([z, y]) => at(z, y)),
    rim = hole.map(([z, y]) => at(z, y));

  // The hole in the shell's own grid of rows and columns, and close round it the cells it covers, one more each way:
  // only those are rebuilt, so the shell keeps its own smooth surface everywhere else, right up to a narrow band round the hole.
  const grid = (z: number, y: number) => {
    const f = rowOf(z),
      i = Math.floor(f);
    return [f, lerp(colOf(i, y), colOf(i + 1, y), f - i)];
  };
  const dense: number[][] = [];
  hole.forEach(([z, y], k) => {
    const [nz, ny] = hole[(k + 1) % hole.length];
    for (let t = 0; t < 4; t++) dense.push(grid(lerp(z, nz, t / 4), lerp(y, ny, t / 4)));
  });
  const iMin = Math.floor(Math.min(...dense.map(([f]) => f))) - 1,
    iMax = Math.floor(Math.max(...dense.map(([f]) => f))) + 1;
  /** For each row of cells, the columns cut: from ja up to (not including) jb. */
  const ja: number[] = [],
    jb: number[] = [];
  for (let i = iMin; i <= iMax; i++) {
    const near = dense.filter(([f]) => f >= i - 1 && f <= i + 2).map(([, g]) => g);
    ja[i] = Math.floor(Math.min(...near)) - 1;
    jb[i] = Math.ceil(Math.max(...near)) + 1;
  }

  // The shell keeps every cell but those round the openings.
  const index = Array.from(geometry.index!.array),
    kept: number[] = [];
  for (let c = 0; c < index.length / 6; c++) {
    const i = Math.floor(c / N),
      j = c % N;
    const cut = i >= iMin && i <= iMax && ((j >= ja[i] && j < jb[i]) || (j >= N - jb[i] && j < N - ja[i]));
    if (!cut) for (let k = 0; k < 6; k++) kept.push(index[c * 6 + k]);
  }
  geometry.setIndex(kept);

  // The cut's edge: every shell point round it in order, so the rebuilt band shares each one and leaves no gap.
  const edge: number[] = [];
  const walk = (i: number, from: number, to: number) => {
    for (let j = from; j !== to; j += Math.sign(to - from)) edge.push(node(i, j));
  };
  for (let i = iMin; i <= iMax; i++) {
    edge.push(node(i, ja[i]));
    walk(i + 1, ja[i], i < iMax ? ja[i + 1] : jb[iMax]);
  }
  for (let i = iMax; i >= iMin; i--) {
    edge.push(node(i + 1, jb[i]));
    walk(i, jb[i], i > iMin ? jb[i - 1] : ja[iMin]);
  }
  // Triangulated in the grid, scaled to metres, where the surface never folds over itself.
  const du = (zAt(iMax + 1) - zAt(iMin)) / (iMax + 1 - iMin),
    mid = Math.round((iMin + iMax) / 2),
    dv =
      Math.hypot(
        position.getX(node(mid, jb[mid])) - position.getX(node(mid, ja[mid])),
        position.getY(node(mid, jb[mid])) - position.getY(node(mid, ja[mid])),
      ) / (jb[mid] - ja[mid]);
  const contour = edge.map((n) => new THREE.Vector2((Math.floor(n / ring) * du), (n % ring) * dv)),
    holeLine = hole.map(([z, y]) => {
      const [f, g] = grid(z, y);
      return new THREE.Vector2(f * du, g * dv);
    });
  const surface = bandToEdge(contour, holeLine, edge, rim, (p) => {
    // A point of the grid, on the shell's own surface between its four nearest points.
    const f = p.x / du,
      g = p.y / dv,
      i = Math.min(Math.floor(f), rows - 2),
      j = Math.floor(g),
      s = f - i,
      t = g - j;
    const weights = [(1 - s) * (1 - t), s * (1 - t), (1 - s) * t, s * t],
      corners = [node(i, j), node(i + 1, j), node(i, j + 1), node(i + 1, j + 1)];
    const out = { p: new THREE.Vector3(), n: new THREE.Vector3(), v: 0 },
      tmp = new THREE.Vector3();
    corners.forEach((n, k) => {
      out.p.addScaledVector(tmp.fromBufferAttribute(position, n), weights[k]);
      out.n.addScaledVector(tmp.fromBufferAttribute(normal, n), weights[k]);
      out.v += uv.getY(n) * weights[k];
    });
    out.n.normalize();
    return out;
  }, (n) => ({ p: new THREE.Vector3().fromBufferAttribute(position, n), n: new THREE.Vector3().fromBufferAttribute(normal, n), v: uv.getY(n) }));
  const sunk = (d: number) => inside.map((s) => s.p.clone().addScaledVector(axis, -d));
  // The lip: a quarter round from the surface at the hole down to the walls' top, a lip's depth in.
  // Where the surface curves away (over the panel's top edge) the rim stands deeper than the opening's outline: the
  // walls then start a lip's depth under the rim, so the lip always turns in, never out over the surface.
  const wallTop = inside.map((s, k) => {
      const deep = Math.min(s.p.dot(axis), rim[k].p.dot(axis)) - lip;
      return s.p.clone().addScaledVector(axis, deep - s.p.dot(axis));
    }),
    toward = rim.map((s, k) => wallTop[k].clone().sub(s.p).addScaledVector(axis, lip)),
    inward = toward.map((a) => a.clone().normalize());
  const lipLoops: THREE.Vector3[][] = [],
    lipNormals: THREE.Vector3[][] = [];
  for (let t = 0; t <= LIP_STEPS; t++) {
    const a = (t / LIP_STEPS) * (Math.PI / 2);
    lipLoops.push(rim.map((s, k) => s.p.clone().addScaledVector(toward[k], Math.sin(a)).addScaledVector(axis, -lip * (1 - Math.cos(a)))));
    lipNormals.push(rim.map((s, k) => s.n.clone().multiplyScalar(Math.cos(a)).addScaledVector(inward[k], Math.sin(a)).normalize()));
  }
  const rimUv = rim.map((s) => [0.5, s.v]);
  const lipBand = bands(lipLoops, lipNormals, rimUv);
  const walls = bands([wallTop, sunk(INLET.depth)], [inward, inward], rimUv);
  const faces = THREE.ShapeUtils.triangulateShape(
    opening.map(([z, y]) => new THREE.Vector2(z, y)),
    [],
  ).flat();
  const facing = opening.map(() => axis),
    meshUv = opening.map(([z, y]) => [z / 0.025, y / 0.025]);
  const grille = part(sunk(INLET.grille), facing, meshUv, faces),
    back = part(sunk(INLET.depth), facing, meshUv, faces);

  const both = (geometry: THREE.BufferGeometry) => [geometry, orient(geometry.clone().applyMatrix4(MIRROR))];
  return {
    /** The painted surface round each opening and its lip: they join the body's own shell. */
    painted: [...both(surface), ...both(lipBand)],
    /** The dark walls, grille and back inside each opening. */
    addInside(m: CarMaterials, add: Add) {
      const dark = m.housing ?? m.dark;
      for (const [geometry, material] of [
        [walls, dark],
        [grille, m.grille ?? m.dark],
        [back, dark],
      ] as [THREE.BufferGeometry, THREE.Material][])
        for (const side of both(geometry)) add(side, material, false);
    },
  };
}

/** A fine diagonal mesh on a clear ground, for the openings' grilles; it repeats seamlessly. */
export function drawGrille(context: CanvasRenderingContext2D) {
  const size = context.canvas.width;
  context.clearRect(0, 0, size, size);
  context.strokeStyle = "#5d636c";
  context.lineWidth = size * 0.14;
  for (const shift of [-size, 0, size]) {
    context.beginPath();
    context.moveTo(shift, 0);
    context.lineTo(shift + size, size);
    context.moveTo(shift + size, 0);
    context.lineTo(shift, size);
    context.stroke();
  }
}