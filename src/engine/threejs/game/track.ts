import type { Vector3 } from "three";
import { average, round as roundLine } from "./trackSmooth.ts";

const round = (values: ArrayLike<number>, reach: number, sharpen?: boolean) => roundLine(values, reach, DS, sharpen);

export const HALF_WIDTH = 11;
/** The road is laid out, and built, in rows this many metres apart. */
export const DS = 1;
/** The course's easing reaches were first set in samples 2 m apart: this turns them into samples of DS. */
const PER = 2 / DS;
/** Reaches, in metres, of the rounding that takes the creases out of the road's height, banking and width. */
const ROUND_HEIGHT = 18,
  ROUND_BANK = 8,
  ROUND_WIDTH = 8;
/** The blue-and-white side strip's width at each edge of the road, in metres. */
export const KERB = 1.5;
/** The kerbs' stripes: each colour runs this many metres along the road. */
export const KERB_STRIPE = 4;
export const WALL = 0.9;
/** Height of the stadium floor. */
export const GROUND = -0.6;
/** Thickness of a bridge deck; its pillars' heads sit level under the middle of it. */
export const DECK = 1.2;
/** How far the road's solid sides reach below it. */
export const SKIRT = 14;
/** A bridge's deck clears the ground by at least this, in metres, where it stands on pillars, open beneath. */
export const DECK_CLEAR = 2;

export type SkyName = "sunset" | "midday" | "afternoon" | "dusk" | "night";

/** One piece of road. A positive radius turns left and a positive bank tilts with it; rise is its climb in metres. */
export interface Segment {
  len: number;
  radius?: number;
  bank?: number;
  rise?: number;
}
export interface Span {
  s0: number;
  s1: number;
}
/** A jump: the ramp climbs to `height` at its lip. A pier instead holds the road level while the ground falls away, and ends in a drop. */
export interface Ramp extends Span {
  height: number;
  pier?: boolean;
}
/** A stretch where the road narrows to `half` metres each side of the centerline. */
export interface Narrow extends Span {
  half: number;
}
/** A vertical loop on a straight: the road leaves the ground at `s0` and lands `shift` metres to the right of where it left. */
export interface Loop {
  s0: number;
  radius: number;
  shift: number;
}
/** A wall ride: the road rolls about its low edge up to `roll` radians; positive leans left, as banking does. */
export interface WallRide extends Span {
  roll: number;
}
/** A bridge pillar's head where it stands up through the banked deck: a solid obstacle across the low side of the road. */
export interface Block extends Span {
  /** The side of the road it stands on: -1 left, 1 right. */
  side: number;
  /** Distance from the centerline where it is tall enough to hit; it reaches from there out to the wall. */
  from: number;
  /** Height it gains over the road for each metre further from the centerline. */
  rise: number;
}

export interface TrackDef {
  id: number;
  name: string;
  /** Clean test-bot time in milliseconds; gold, silver and bronze follow from it. */
  champion: number;
  sky: SkyName;
  segments: Segment[];
  /** Road height along the course; without it the segments' rises add up. */
  hills?: (s: number) => number;
  /** Samples a turn takes to ease in and out; 0 joins arcs and straights directly. */
  ease?: number;
  /** Passes of the bank easing; two keep steep banks free of creases. */
  bankPasses?: number;
  /** Metres of rounding where turns meet straights, for a course laid out with no easing; it moves the road only centimetres. */
  round?: number;
  /** Half the road's width in metres; 11 when omitted. */
  half?: number;
  narrow?: Narrow[];
  checkpoints: number[];
  ramps?: Ramp[];
  turbos?: Span[];
  redTurbos?: Span[];
  noGrip?: Span[];
  /** Stretches where the engine cuts out and the car can only coast. */
  engineOff?: Span[];
  loops?: Loop[];
  walls?: WallRide[];
  /** A stretch roofed with light hoops. */
  tunnel?: Span;
  /** A raised stretch built as a thin deck on pillars instead of solid sides. */
  bridge?: Span;
  /** Distances of the stadium arches over the course; placed automatically when omitted. */
  vaults?: number[];
}

export interface TrackPoint {
  x: number;
  y: number;
  z: number;
  heading: number;
  tanBank: number;
  slope: number;
}

/** A cross-section of the built road: its centre and its left, up and forward axes. */
export interface Frame {
  x: number;
  y: number;
  z: number;
  lx: number;
  ly: number;
  lz: number;
  ux: number;
  uy: number;
  uz: number;
  fx: number;
  fy: number;
  fz: number;
}
export const createFrame = (): Frame => ({ x: 0, y: 0, z: 0, lx: 1, ly: 0, lz: 0, ux: 0, uy: 1, uz: 0, fx: 0, fy: 0, fz: 1 });

export type Track = ReturnType<typeof createTrack>;

/**
 * How far below the road its sides come down at s (and its underside, between them): on a loop or a wall ride, and on the bridge
 * where its deck clears the ground by DECK_CLEAR, to the deck's underside, open beneath; elsewhere into the ground, solid. Up
 * the ramp onto a bridge, where its deck still runs low over the ground, the ramp is solid, an embankment: open, it left a
 * gap narrowing to nothing under the deck that a car beside the ramp slid into.
 */
export function sideFoot(track: Track, s: number) {
  if (track.special(s)) return -DECK;
  const bridge = track.def.bridge;
  if (!bridge || s < bridge.s0 || s > bridge.s1) return -SKIRT;
  const W = track.half(s),
    lowest = Math.min(track.ground(s, -W), track.ground(s, 0), track.ground(s, W));
  return lowest - DECK - GROUND >= DECK_CLEAR ? -DECK : -SKIRT;
}

const within = (spans: Span[], s: number) => spans.some((span) => s >= span.s0 && s <= span.s1);

export function createTrack(def: TrackDef) {
  const { segments } = def;
  // Each pad's ends sit on the nearest edge between two kerb stripes, so the kerbs change colour only on whole stripes.
  const onStripes = (spans: Span[]) =>
    spans.map(({ s0, s1 }) => ({ s0: Math.round(s0 / KERB_STRIPE) * KERB_STRIPE, s1: Math.round(s1 / KERB_STRIPE) * KERB_STRIPE }));
  const turbos = onStripes(def.turbos ?? []),
    redTurbos = onStripes(def.redTurbos ?? []),
    noGrip = def.noGrip ?? [],
    engineOff = def.engineOff ?? [],
    walls = def.walls ?? [];
  const length = segments.reduce((sum, segment) => sum + segment.len, 0);
  const n = Math.floor(length / DS) + 1;
  const px = new Float32Array(n),
    py = new Float32Array(n),
    pz = new Float32Array(n),
    heading = new Float32Array(n),
    tanBank = new Float32Array(n);
  const rawBank = new Float64Array(n),
    rawCurve = new Float64Array(n);
  let start = 0,
    index = 0,
    base = 0;
  for (let i = 0; i < n; i++) {
    const s = i * DS;
    while (index < segments.length - 1 && s >= start + segments[index].len) {
      base += segments[index].rise ?? 0;
      start += segments[index].len;
      index++;
    }
    const segment = segments[index];
    rawBank[i] = segment.bank ?? 0;
    rawCurve[i] = segment.radius ? 1 / segment.radius : 0;
    const t = Math.min(Math.max((s - start) / segment.len, 0), 1);
    py[i] = def.hills ? def.hills(s) : base + (segment.rise ?? 0) * t * t * (3 - 2 * t);
  }
  // Turns ease in and out, so the road bends without a sudden change of curvature.
  // The easing works on the 2 m samples the courses were laid out and driven on, so every turn keeps its exact line.
  const coarse = Float64Array.from({ length: Math.floor(length / 2) + 1 }, (_, j) => rawCurve[Math.min(j * PER, n - 1)]);
  const eased = def.ease ? average(coarse, def.ease) : coarse;
  const curve = Float64Array.from({ length: n }, (_, i) => eased[Math.floor(i / PER)]);
  let x = 0,
    z = 0,
    h = 0;
  for (let i = 0; i < n; i++) {
    px[i] = x;
    pz[i] = z;
    heading[i] = h;
    x += Math.sin(h + (curve[i] * DS) / 2) * DS;
    z += Math.cos(h + (curve[i] * DS) / 2) * DS;
    h += curve[i] * DS;
  }
  // A course laid out with no easing is rounded where its turns meet its straights, in place: the road keeps its line
  // to within centimetres, and its heading follows the rounded line.
  if (def.round) {
    const rx = round(px, def.round),
      rz = round(pz, def.round);
    for (let i = 0; i < n; i++) {
      const a = Math.max(i - 1, 0),
        b = Math.min(i + 1, n - 1);
      const turned = Math.atan2(rx[b] - rx[a], rz[b] - rz[a]) - heading[i];
      heading[i] += Math.atan2(Math.sin(turned), Math.cos(turned));
      px[i] = rx[i];
      pz[i] = rz[i];
    }
  }
  // Road width: the track's own, easing into each narrow stretch, with no crease where the easing starts and ends.
  let halves = new Float64Array(n).fill(def.half ?? HALF_WIDTH);
  if (def.narrow?.length) {
    for (let i = 0; i < n; i++) for (const span of def.narrow) if (i * DS >= span.s0 && i * DS <= span.s1) halves[i] = span.half;
    halves = round(average(halves, 12 * PER), ROUND_WIDTH, false);
  }
  // Ease banking in and out so the road twists smoothly, then round off where each twist starts and ends.
  let bank = rawBank;
  for (let pass = 0; pass < (def.bankPasses ?? 2); pass++) bank = average(bank, 18 * PER);
  bank = round(bank, ROUND_BANK);
  for (let i = 0; i < n; i++) tanBank[i] = Math.tan(bank[i]);
  // Bank about the low outer edge: the whole cross-section, walls included, stays above the terrain.
  // That lift is rounded too, so where the bank changes sides the road has no crease.
  const raised = round(Float64Array.from({ length: n }, (_, i) => (halves[i] + WALL) * Math.abs(tanBank[i])), ROUND_HEIGHT);
  for (let i = 0; i < n; i++) py[i] += raised[i];

  const startS = 24;
  const finishS = length - 160;
  // The road is built up to its last sample but one, and a wall closes it across each end.
  const roadEnd = (n - 2) * DS;
  // The faces of those two walls that the car meets.
  const startWall = WALL,
    endWall = roadEnd - WALL;

  /** Sample index and the fraction past it at distance s. */
  const cell = (s: number) => Math.min(Math.max(s / DS, 0), n - 1.001);
  const sampled = (values: ArrayLike<number>, s: number) => {
    const f = cell(s),
      i = Math.floor(f);
    return values[i] + (values[i + 1] - values[i]) * (f - i);
  };
  /** Half the road's width at distance s. */
  const half = (s: number) => sampled(halves, s);

  // A bridge stands on a pair of pillars every 48 m, wherever its deck is high enough to need them.
  const piers: number[] = [];
  if (def.bridge) {
    for (let s = def.bridge.s0 + 24; s < def.bridge.s1; s += 48) if (sampled(py, s) - DECK - GROUND >= DECK_CLEAR) piers.push(s);
  }
  // A pillar's head is level, so where the deck banks steeply it stands up through the low side, a metre or more
  // over the kerb. That is a solid block, from where it clears the road by a wheel's ride height out to the wall.
  const blocks: Block[] = [];
  for (const s of piers) {
    const tan = sampled(tanBank, s),
      rise = Math.abs(tan);
    if (half(s) * rise - DECK >= 1) blocks.push({ s0: s - 1.2, s1: s + 1.2, side: -Math.sign(tan), from: (DECK + 0.25) / rise, rise });
  }

  // A pier's drop is however far the ground has fallen by its end.
  const ramps: Ramp[] = (def.ramps ?? []).map((ramp) => (ramp.pier ? { ...ramp, height: sampled(py, ramp.s0) - sampled(py, ramp.s1) } : ramp));
  const rampHeight = (s: number) => {
    for (const ramp of ramps) {
      if (s < ramp.s0 || s > ramp.s1) continue;
      if (ramp.pier) return sampled(py, ramp.s0) - sampled(py, s);
      const t = (s - ramp.s0) / (ramp.s1 - ramp.s0);
      return ramp.height * t * t;
    }
    return 0;
  };
  const rampSlope = (s: number) => {
    for (const ramp of ramps) {
      if (s < ramp.s0 || s > ramp.s1) continue;
      const i = Math.floor(cell(s));
      if (ramp.pier) return -(py[i + 1] - py[i]) / DS;
      const span = ramp.s1 - ramp.s0;
      return (2 * ramp.height * (s - ramp.s0)) / (span * span);
    }
    return 0;
  };

  /** Centerline frame at distance s; y excludes the ramps. */
  function at(s: number, out: TrackPoint): TrackPoint {
    const f = cell(s);
    const i = Math.floor(f),
      t = f - i;
    out.x = px[i] + (px[i + 1] - px[i]) * t;
    out.y = py[i] + (py[i + 1] - py[i]) * t;
    out.z = pz[i] + (pz[i + 1] - pz[i]) * t;
    out.heading = heading[i] + (heading[i + 1] - heading[i]) * t;
    out.tanBank = tanBank[i] + (tanBank[i + 1] - tanBank[i]) * t;
    out.slope = (py[i + 1] - py[i]) / DS + rampSlope(s);
    return out;
  }

  /** Nearest centerline distance and signed lateral offset (right is positive), searching near hintS. */
  function locate(wx: number, wz: number, hintS: number) {
    const hint = Math.round(hintS / DS);
    let best = Math.min(Math.max(hint, 0), n - 1),
      bestDistance = Infinity;
    for (let i = Math.max(0, hint - 6 * PER); i <= Math.min(n - 1, hint + 10 * PER); i++) {
      const dx = wx - px[i],
        dz = wz - pz[i];
      const distance = dx * dx + dz * dz;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    }
    const hd = heading[best];
    const dx = wx - px[best],
      dz = wz - pz[best];
    return {
      s: best * DS + dx * Math.sin(hd) + dz * Math.cos(hd),
      lat: -dx * Math.cos(hd) + dz * Math.sin(hd),
    };
  }

  const scratch: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
  /** Road surface height under a point, ramps included. */
  function ground(s: number, lat: number) {
    at(s, scratch);
    return scratch.y + lat * scratch.tanBank + rampHeight(s);
  }

  // Loops and wall rides. The car drives them as plain flat road: the course is laid out unrolled for the
  // driving, and built bent into shape. A loop ends beside where it began, so the road after it sits
  // one loop's length back from where the unrolled course puts it.
  const loops = (def.loops ?? []).map((loop) => {
    const around = 2 * Math.PI * loop.radius,
      hd = heading[Math.round(loop.s0 / DS)];
    return {
      ...loop,
      s1: loop.s0 + around,
      around,
      dx: -Math.sin(hd) * around - Math.cos(hd) * loop.shift,
      dz: -Math.cos(hd) * around + Math.sin(hd) * loop.shift,
    };
  });
  const warped = loops.length + walls.length > 0;
  const offset = { x: 0, z: 0 };
  const shiftAt = (s: number) => {
    offset.x = offset.z = 0;
    for (const loop of loops) {
      if (s < loop.s1) continue;
      offset.x += loop.dx;
      offset.z += loop.dz;
    }
    return offset;
  };
  const loopAt = (s: number) => loops.find((loop) => s > loop.s0 && s < loop.s1);
  /** How far the road is rolled onto its side at distance s, in radians. */
  const lean = (s: number) => {
    for (const wall of walls) {
      if (s <= wall.s0 || s >= wall.s1) continue;
      const blend = Math.min(110, (wall.s1 - wall.s0) / 3);
      const t = Math.min(1, (s - wall.s0) / blend, (wall.s1 - s) / blend);
      return wall.roll * t * t * (3 - 2 * t);
    }
    return 0;
  };
  /** How much of a wall ride's full roll the road has at distance s: 0 flat, 1 on the wall. */
  const rolled = (s: number) => {
    const wall = walls.find((entry) => s > entry.s0 && s < entry.s1);
    return wall ? lean(s) / wall.roll : 0;
  };
  /** Sine of the road's climb around a loop: 1 straight up, -1 straight down, 0 elsewhere. */
  const grade = (s: number) => {
    const loop = loopAt(s);
    return loop ? Math.sin((s - loop.s0) / loop.radius) : 0;
  };
  /** Whether the built road at s is bent away from the unrolled one. */
  const special = (s: number) => warped && (loopAt(s) !== undefined || lean(s) !== 0);

  /** The built road's cross-section at distance s. */
  function frame(s: number, out: Frame): Frame {
    const loop = loopAt(s);
    const from = loop ? loop.s0 : s;
    at(from, scratch);
    shiftAt(from);
    const fx = Math.sin(scratch.heading),
      fz = Math.cos(scratch.heading),
      rx = -fz,
      rz = fx;
    if (loop) {
      const phi = (s - loop.s0) / loop.radius,
        cos = Math.cos(phi),
        sin = Math.sin(phi);
      // Around the circle, sliding sideways so the exit clears the entry.
      const forward = loop.radius * sin,
        side = loop.shift * (phi - sin) / (2 * Math.PI);
      out.x = scratch.x + offset.x + fx * forward + rx * side;
      out.y = scratch.y + loop.radius * (1 - cos);
      out.z = scratch.z + offset.z + fz * forward + rz * side;
      const drift = (loop.shift * (1 - cos)) / loop.around;
      const tx = fx * cos + rx * drift,
        tz = fz * cos + rz * drift;
      const length = Math.hypot(tx, sin, tz);
      out.fx = tx / length;
      out.fy = sin / length;
      out.fz = tz / length;
      // The road faces the middle of the loop.
      const nx = -fx * sin,
        nz = -fz * sin;
      const lx = cos * out.fz - nz * out.fy,
        ly = nz * out.fx - nx * out.fz,
        lz = nx * out.fy - cos * out.fx;
      const across = Math.hypot(lx, ly, lz);
      out.lx = lx / across;
      out.ly = ly / across;
      out.lz = lz / across;
      out.ux = out.fy * out.lz - out.fz * out.ly;
      out.uy = out.fz * out.lx - out.fx * out.lz;
      out.uz = out.fx * out.ly - out.fy * out.lx;
      return out;
    }
    const roll = lean(s),
      cos = Math.cos(roll),
      sin = Math.sin(roll);
    // The low edge stays on the ground; the rest of the road swings up about it.
    const low = -Math.sign(roll) * (half(s) + WALL);
    out.x = scratch.x + offset.x + rx * (1 - cos) * low;
    out.y = scratch.y - sin * low;
    out.z = scratch.z + offset.z + rz * (1 - cos) * low;
    out.lx = -rx * cos;
    out.ly = -sin;
    out.lz = -rz * cos;
    out.ux = -rx * sin;
    out.uy = cos;
    out.uz = -rz * sin;
    out.fx = fx;
    out.fy = 0;
    out.fz = fz;
    return out;
  }

  const cross = createFrame();
  /** World position at distance s, lateral offset lat and height above the road. */
  function place(s: number, lat: number, up: number, target: Vector3) {
    if (special(s)) {
      frame(s, cross);
      return target.set(cross.x - cross.lx * lat + cross.ux * up, cross.y - cross.ly * lat + cross.uy * up, cross.z - cross.lz * lat + cross.uz * up);
    }
    at(s, scratch);
    target.set(scratch.x - Math.cos(scratch.heading) * lat, scratch.y + lat * scratch.tanBank + up, scratch.z + Math.sin(scratch.heading) * lat);
    if (warped) {
      shiftAt(s);
      target.x += offset.x;
      target.z += offset.z;
    }
    return target;
  }

  /** The built centerline at distance s, for scenery and maps. */
  function world(s: number, out: TrackPoint): TrackPoint {
    at(s, out);
    if (!warped) return out;
    if (special(s)) {
      const hd = out.heading;
      frame(s, cross);
      out.x = cross.x;
      out.y = cross.y;
      out.z = cross.z;
      out.heading = hd;
    } else {
      shiftAt(s);
      out.x += offset.x;
      out.z += offset.z;
    }
    return out;
  }

  /** Moves a point of the unrolled course to its place on the built one, and gives the road's up there; returns its distance along the course. */
  function lift(wx: number, wy: number, wz: number, hintS: number, target: Vector3, up?: Vector3) {
    let s = locate(wx, wz, hintS).s;
    if (!special(s)) {
      shiftAt(s);
      target.set(wx + offset.x, wy, wz + offset.z);
      up?.set(0, 1, 0);
      return s;
    }
    at(s, scratch);
    s += (wx - scratch.x) * Math.sin(scratch.heading) + (wz - scratch.z) * Math.cos(scratch.heading);
    at(s, scratch);
    const lat = -(wx - scratch.x) * Math.cos(scratch.heading) + (wz - scratch.z) * Math.sin(scratch.heading),
      above = wy - scratch.y;
    frame(s, cross);
    target.set(cross.x - cross.lx * lat + cross.ux * above, cross.y - cross.ly * lat + cross.uy * above, cross.z - cross.lz * lat + cross.uz * above);
    up?.set(cross.ux, cross.uy, cross.uz);
    return s;
  }

  return {
    def,
    length,
    n,
    startS,
    finishS,
    roadEnd,
    startWall,
    endWall,
    checkpoints: def.checkpoints,
    ramps,
    turbos,
    redTurbos,
    noGrip,
    engineOff,
    loops,
    walls,
    piers,
    blocks,
    warped,
    at,
    locate,
    ground,
    place,
    half,
    special,
    grade,
    lean,
    rolled,
    frame,
    world,
    lift,
    rampHeight,
    /** Turbo pads are ten metres wide down the middle of the road. */
    // Turbo pads run the road's full width, between the kerbs.
    onTurbo: (s: number, lat: number) => Math.abs(lat) < half(s) - KERB && within(turbos, s),
    /** Red Turbo pads are the same width and hit harder. */
    onRedTurbo: (s: number, lat: number) => Math.abs(lat) < half(s) - KERB && within(redTurbos, s),
    /** No-Grip patches span the road from kerb to kerb. */
    onNoGrip: (s: number) => within(noGrip, s),
    onEngineOff: (s: number) => within(engineOff, s),
  };
}