import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * The one arch every start, checkpoint and finish uses: a wide, low part of a large circle over the road, its band's ends
 * meeting the ground at 60 degrees on a light grey foot just outside each barrier. All sizes follow the road's half width,
 * so the band keeps its proportions at every size. Local axes: x across the road, y up, z along it; the front faces -z.
 */
/** The angle the band's outer edge meets the feet at, from upright. */
// Steep enough, with the feet's height, that the underside clears the chase camera across the whole road.
const END = (60 * Math.PI) / 180;
/** The feet's top, where the band stands on them, above the road. */
export const FOOT_H = 1.5;
/** The feet and legs go this far under the road's level, into the ground. */
const FOOT_LOW = -0.65;
/** The underside body and its inner ring end this high, over the legs. */
const RING_CUT = FOOT_H + 0.35;
/** Lights along the underside. */
const LIGHTS = 18;
/** Steps along every curved part: enough that the arch reads perfectly round even close up. */
const STEPS = 480;

export interface GateSize {
  half: number;
  /** The band's thickness, about 5% of the arch's width. */
  t: number;
  /** Front to back. */
  depth: number;
  /** The circle's centre height and the band's outer, inner and the underside ring's radii. */
  yc: number;
  outer: number;
  inner: number;
  ring: number;
  /** The band's top, above the road. */
  top: number;
  footIn: number;
  footOut: number;
}

export function gateSize(half: number): GateSize {
  const xo = half + 3,
    t = 0.05 * 2 * xo,
    outer = xo / Math.sin(END),
    yc = FOOT_H - outer * Math.cos(END);
  return { half, t, depth: 1.75 * t, yc, outer, inner: outer - t, ring: outer - t - t / 3, top: yc + outer, footIn: half + 1.25, footOut: half + 3.15 };
}

/**
 * Whether a car `tall` metres high, its bottom `above` metres over the road, `lat` metres across it from the middle, fits under
 * the arch's band there: it passes through the arch, not over it and not into it. A start, checkpoint or finish counts only
 * so.
 */
export function underGate(half: number, lat: number, above: number, tall: number) {
  const { yc, inner } = gateSize(half);
  return Math.abs(lat) < inner && above + tall <= yc + Math.sqrt(inner * inner - lat * lat);
}

/** The angle from upright at which a circle of radius `r` round (0, yc) comes down to height `y`. */
const reach = (r: number, yc: number, y: number) => Math.acos(THREE.MathUtils.clamp((y - yc) / r, -1, 1));

/** A point of a cross-section: radius from the arch's centre, depth along z, and its normal in that plane. */
type ProfilePoint = [r: number, z: number, nr: number, nz: number];

/** A cross-section with sharp corners: each side its own strip, so the corners stay crisp. */
function rectProfile(r0: number, r1: number, z0: number, z1: number) {
  const strips: ProfilePoint[][] = [
    [[r1, z0, 0, -1], [r0, z0, 0, -1]],
    [[r0, z0, -1, 0], [r0, z1, -1, 0]],
    [[r0, z1, 0, 1], [r1, z1, 0, 1]],
    [[r1, z1, 1, 0], [r1, z0, 1, 0]],
  ];
  const loop: Array<[number, number]> = [[r1, z0], [r0, z0], [r0, z1], [r1, z1]];
  return { strips, loop };
}

/** A cross-section with rounded corners: one strip all round, its shading smooth across the corners. */
function roundProfile(r0: number, r1: number, z0: number, z1: number, round: number) {
  // Each corner's centre and the angle its quarter circle starts at, going round from the outer front corner.
  const corners: Array<[number, number, number]> = [
    [r1 - round, z0 + round, 0],
    [r0 + round, z0 + round, -Math.PI / 2],
    [r0 + round, z1 - round, Math.PI],
    [r1 - round, z1 - round, Math.PI / 2],
  ];
  const loop: ProfilePoint[] = [];
  // Each corner a quarter circle; the flat sides run between them.
  corners.forEach(([cr, cz, start]) => {
    for (let k = 0; k <= 6; k++) {
      const a = start - (k / 6) * (Math.PI / 2);
      loop.push([cr + round * Math.cos(a), cz + round * Math.sin(a), Math.cos(a), Math.sin(a)]);
    }
  });
  return { strips: [[...loop, loop[0]]], loop: loop.map(([r, z]) => [r, z] as [number, number]) };
}

/**
 * A cross-section swept round the arch's circle, each of its points from where its own radius meets height `cut`
 * on one side to the other, so both ends stand flat on that height. Normals follow the circle: no facets.
 */
function sweep(profile: { strips: ProfilePoint[][]; loop: Array<[number, number]> }, yc: number, cut: number) {
  const positions: number[] = [],
    normals: number[] = [],
    index: number[] = [];
  const span = (r: number) => reach(r, yc, cut);
  const vertex = (r: number, z: number, nr: number, nz: number, a: number) => {
    positions.push(r * Math.sin(a), yc + r * Math.cos(a), z);
    normals.push(nr * Math.sin(a), nr * Math.cos(a), nz);
    return positions.length / 3 - 1;
  };
  /** Adds a triangle, wound so it faces the way its normals point. */
  const tri = (a: number, b: number, c: number) => {
    const p = (i: number) => new THREE.Vector3(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
    const face = p(b).sub(p(a)).cross(p(c).sub(p(a)));
    const n = new THREE.Vector3(normals[a * 3] + normals[b * 3] + normals[c * 3], normals[a * 3 + 1] + normals[b * 3 + 1] + normals[c * 3 + 1], normals[a * 3 + 2] + normals[b * 3 + 2] + normals[c * 3 + 2]);
    if (face.dot(n) >= 0) index.push(a, b, c);
    else index.push(a, c, b);
  };
  for (const strip of profile.strips) {
    const rows = strip.map(([r, z, nr, nz]) => {
      const end = span(r),
        row: number[] = [];
      for (let k = 0; k <= STEPS; k++) row.push(vertex(r, z, nr, nz, end - (2 * end * k) / STEPS));
      return row;
    });
    for (let j = 0; j + 1 < rows.length; j++)
      for (let k = 0; k < STEPS; k++) {
        tri(rows[j][k], rows[j + 1][k], rows[j + 1][k + 1]);
        tri(rows[j][k], rows[j + 1][k + 1], rows[j][k + 1]);
      }
  }
  // The flat ends, standing on the cut, facing straight down.
  for (const side of [1, -1]) {
    const ids = profile.loop.map(([r, z]) => {
      const a = side * span(r),
        id = vertex(r, z, 0, 0, a);
      normals.splice(id * 3, 3, 0, -1, 0);
      return id;
    });
    for (let k = 1; k + 1 < ids.length; k++) tri(ids[0], ids[k], ids[k + 1]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(index);
  return geometry;
}

/** A flat outline made solid from z0 to z1. */
function solid(shape: THREE.Shape, z0: number, z1: number) {
  return new THREE.ExtrudeGeometry(shape, { depth: z1 - z0, curveSegments: 1, bevelEnabled: false }).translate(0, 0, z0);
}

/** Both sides of a part built for the right side. */
function mirrored(geometry: THREE.BufferGeometry) {
  const left = geometry.clone().applyMatrix4(new THREE.Matrix4().makeScale(-1, 1, 1));
  // Mirroring turns the faces inside out; put their winding back.
  const index = left.index;
  if (index) for (let i = 0; i < index.count; i += 3) {
    const b = index.getX(i + 1);
    index.setX(i + 1, index.getX(i + 2));
    index.setX(i + 2, b);
  }
  else {
    const p = left.attributes.position as THREE.BufferAttribute;
    for (const name of Object.keys(left.attributes)) {
      const attribute = left.attributes[name] as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i += 3)
        for (let c = 0; c < attribute.itemSize; c++) {
          const b = attribute.getComponent(i + 1, c);
          attribute.setComponent(i + 1, c, attribute.getComponent(i + 2, c));
          attribute.setComponent(i + 2, c, b);
        }
    }
  }
  return mergeGeometries([geometry.index ? geometry.toNonIndexed() : geometry, left.index ? left.toNonIndexed() : left])!;
}

/** A footprint across x0..x1 and along z, its corners cut by `chamfer`, made solid from y0 to y1. */
function block(x0: number, x1: number, zHalf: number, y0: number, y1: number, chamfer: number) {
  const shape = new THREE.Shape();
  // Drawn in x and -z, then stood up so the outline lies flat and the solid rises along y.
  const pts = [
    [x0 + chamfer, -zHalf],
    [x1 - chamfer, -zHalf],
    [x1, -zHalf + chamfer],
    [x1, zHalf - chamfer],
    [x1 - chamfer, zHalf],
    [x0 + chamfer, zHalf],
    [x0, zHalf - chamfer],
    [x0, -zHalf + chamfer],
  ];
  pts.forEach(([x, z], i) => (i ? shape.lineTo(x, -z) : shape.moveTo(x, -z)));
  shape.closePath();
  const bevel = 0.05;
  return new THREE.ExtrudeGeometry(shape, { depth: y1 - y0 - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 1 })
    .rotateX(-Math.PI / 2)
    .translate(0, y0 + bevel, 0);
}

/** A tapered leg: wider at the foot, from y0 up to y1, across z. */
function leg(xBottom: [number, number], xTop: [number, number], y0: number, y1: number, zHalf: number) {
  const shape = new THREE.Shape();
  shape.moveTo(xBottom[0], y0);
  shape.lineTo(xBottom[1], y0);
  shape.lineTo(xTop[1], y1);
  shape.lineTo(xTop[0], y1);
  shape.closePath();
  return solid(shape, -zHalf, zHalf);
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number, angle = 0) =>
  new THREE.BoxGeometry(w, h, d).rotateZ(angle).translate(x, y, z).toNonIndexed();

/** Tags every point of a part with one value, for the lights' wave. */
const tag = (geometry: THREE.BufferGeometry, value: number) =>
  geometry.setAttribute("aWave", new THREE.Float32BufferAttribute(new Array(geometry.attributes.position.count).fill(value), 1));

export interface GateGeometry {
  size: GateSize;
  /** The coloured front band; carries `aGate` (circle centre height, inner radius, thickness) for its panels, chevrons and outline. */
  band: THREE.BufferGeometry;
  /** Dark navy: the body under and behind the band with its inner ring, the back frame behind the band, and the legs. */
  dark: THREE.BufferGeometry;
  /** The thin light line along the inner ring's edge, and the light grey feet. */
  light: THREE.BufferGeometry;
  /** The glowing rectangles along the underside and the strips low on the feet; `aWave` places each in the wave. */
  glow: THREE.BufferGeometry;
}

export function buildGateGeometry(half: number): GateGeometry {
  const size = gateSize(half),
    { t, depth, yc, outer, inner, ring } = size;
  const front = -depth / 2,
    bandBack = front + 0.6 * t,
    ringFront = front + 0.25 * t,
    zHalf = depth / 2;

  // The band: one smooth rounded section swept from foot to foot.
  const band = sweep(roundProfile(inner, outer, front, bandBack, 0.06 * t), yc, FOOT_H);
  band.setAttribute("aGate", new THREE.Float32BufferAttribute(new Array(band.attributes.position.count).fill(0).flatMap(() => [yc, inner, t]), 3));

  // Each leg stands just outside the barrier and rises into the underside body above it.
  const legs = mirrored(leg([half + 0.97, half + 1.65], [half + 1.03, half + 1.45], FOOT_LOW, legTop(size), 0.32 * depth));
  // The flat parts' texture coordinates go: no part of the arch uses them.
  const plain = (geometry: THREE.BufferGeometry) => geometry.deleteAttribute("uv");
  const dark = mergeGeometries([
    // The underside body with its inner ring, its front inside the band where they meet so no faces share a plane.
    sweep(rectProfile(ring, outer - 0.03 * t, ringFront, zHalf - 0.02 * t), yc, RING_CUT).toNonIndexed(),
    // The back frame: wholly behind the band, a thin even edge of it showing above the band all the way over.
    sweep(rectProfile(outer - 0.3 * t, outer + 0.08 * t, bandBack + 0.04 * t, zHalf), yc, FOOT_H).toNonIndexed(),
    plain(legs),
  ])!;

  const footHalf = depth / 2 + 0.3;
  const light = mergeGeometries([
    // Just proud of the inner ring's underside, so the two never fight over which shows.
    sweep(rectProfile(ring - 0.004, ring + 0.05 * t, ringFront - 0.012, ringFront + 0.02), yc, RING_CUT + 0.003).toNonIndexed(),
    plain(mirrored(block(size.footIn, size.footOut, footHalf, FOOT_LOW, FOOT_H, 0.16))),
  ])!;

  // Alternating long and short lights set across the underside, evenly from one end of the ring to the other.
  // Their wave place runs 0 to 1 from the driver's left (+x) to their right (-x).
  const span = reach(ring, yc, RING_CUT + 0.45),
    bodyMid = (ringFront + zHalf) / 2,
    bodyDepth = zHalf - ringFront,
    lights: THREE.BufferGeometry[] = [];
  for (let k = 0; k < LIGHTS; k++) {
    const a = span - (2 * span * k) / (LIGHTS - 1),
      r = ring - 0.012;
    lights.push(tag(box((0.06 + 0.1 * t) / 2, 0.03, (k % 2 ? 0.3 : 0.62) * bodyDepth, r * Math.sin(a), yc + r * Math.cos(a), bodyMid, -a), k / LIGHTS));
  }
  // A strip low along each foot's side facing the road, steady.
  lights.push(tag(box(0.03, 0.14, footHalf * 1.6, size.footIn - 0.015, 0.22, 0), -1), tag(box(0.03, 0.14, footHalf * 1.6, -(size.footIn - 0.015), 0.22, 0), -1));
  return { size, band, dark, light, glow: mergeGeometries(lights)! };
}

/** Where each leg ends at the top, up in the underside body. */
const legTop = ({ half, yc, ring }: GateSize) => Math.max(RING_CUT, yc + Math.sqrt(Math.max(0, ring ** 2 - (half + 1.03) ** 2))) + 0.25;

/** A solid block of an arch, in its own frame: its middle, its half sizes and its turn about z (the arch's along-road axis). */
export interface GateBlock {
  x: number;
  y: number;
  z: number;
  hx: number;
  hy: number;
  hz: number;
  turn: number;
}

/**
 * The arch as solid blocks for the physics, `drop` metres of it under the road: the feet, the legs and the piers each a box,
 * and the band with the body under it as boxes round the circle, end to end. A car meets the arch as it is drawn, within a few
 * centimetres.
 */
export function gateBlocks(half: number, drop: number): GateBlock[] {
  const size = gateSize(half),
    { yc, outer, ring, depth, footIn, footOut } = size;
  const blocks: GateBlock[] = [];
  const footHalf = depth / 2 + 0.3,
    top = legTop(size);
  for (const side of [-1, 1]) {
    blocks.push({ x: side * (footIn + footOut) / 2, y: (FOOT_LOW + FOOT_H) / 2, z: 0, hx: (footOut - footIn) / 2, hy: (FOOT_H - FOOT_LOW) / 2, hz: footHalf, turn: 0 });
    blocks.push({ x: side * (half + 1.31), y: (FOOT_LOW + top) / 2, z: 0, hx: 0.34, hy: (top - FOOT_LOW) / 2, hz: 0.32 * depth, turn: 0 });
    if (drop > 0.4) {
      const height = drop + FOOT_LOW;
      blocks.push({ x: side * (footIn + footOut) / 2, y: FOOT_LOW - height / 2, z: 0, hx: (footOut - footIn - 0.3) / 2, hy: height / 2, hz: depth / 2, turn: 0 });
    }
  }
  // Round the circle from foot to foot, each block a slice of the ring from the underside's inner edge to the band's outside.
  const PIECES = 32,
    span = reach(outer, yc, FOOT_H),
    middle = (ring + outer) / 2;
  for (let k = 0; k < PIECES; k++) {
    const a = -span + (2 * span * (k + 0.5)) / PIECES;
    blocks.push({ x: middle * Math.sin(a), y: yc + middle * Math.cos(a), z: 0, hx: (outer * span) / PIECES + 0.02, hy: (outer - ring) / 2, hz: depth / 2, turn: -a });
  }
  return blocks;
}

/** Where the arches stand along the course: the start's, the finish's and each checkpoint's. */
export function gateSites(track: { startS: number; finishS: number; checkpoints: number[] }) {
  return { start: track.startS + 7, finish: track.finishS + 2, checkpoints: track.checkpoints };
}

/** A navy pier under each foot, down to the ground `drop` metres under the road, for an arch on raised road. */
export function buildPiers(size: GateSize, drop: number) {
  const height = drop + FOOT_LOW,
    x = (size.footIn + size.footOut) / 2,
    w = size.footOut - size.footIn - 0.3;
  return mergeGeometries([box(w, height, size.depth, x, FOOT_LOW - height / 2, 0), box(w, height, size.depth, -x, FOOT_LOW - height / 2, 0)])!;
}