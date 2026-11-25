import * as THREE from "three";
import type { CarMaterials } from "./car.ts";
import { TAIL_LIGHT_H, buildRearLights } from "./carLights.ts";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { CROWN, LIFT, NARROW, NOSE, TUB_SEGMENTS, TUB_START, bodyStations, cutInlets, planWidth, slabPoint, tubRing } from "./carSides.ts";
import { STEPS, resample } from "./carCurves.ts";
import { GLASS, blockAt } from "./carCockpit.ts";
import { buildPlatform, platformGeometry } from "./carFloor.ts";

const power = (value: number, exponent: number) => Math.sign(value) * Math.abs(value) ** exponent;
/** A spot on the livery texture that is plain paint: parts without stripes or panel lines point here. */
const PLAIN = [0.5, 0.02];

/** How square a station is at its full `square` value: a wide rectangle with softly rounded corners. */
const SQUARE = 5;

/**
 * A point on a shell's section: the lower half is as square as `squareness`, the upper half as `peak`, lower for a ridged top.
 * A station's own `square`, from 0 to 1, takes both toward a rounded rectangle; its `slab`, from 0 to 1, toward
 * the wide sides' section (carSides.ts), measured round from the underside's centre.
 */
function section(station: number[], angle: number, squareness: number, peak: number) {
  const [, w, top, bottom, cy, cx = 0, square = 0, pointed = 0, slab = 0] = station;
  const sin = Math.sin(angle),
    shape = sin > 0 ? peak - pointed : squareness,
    exponent = 2 / (shape + (SQUARE - shape) * square);
  const x = cx + power(Math.cos(angle), exponent) * w,
    y = cy + power(sin, exponent) * (sin > 0 ? top : bottom);
  if (slab <= 0) return [x, y];
  const [sx, sy] = slabPoint(station, (angle - TUB_START) / (Math.PI * 2));
  return [x + (sx - x) * slab, y + (sy - y) * slab];
}

/**
 * Smooth shell lofted through [z, halfWidth, heightAbove, heightBelow, centreY, centreX] stations, rear to front.
 * Its texture runs round the section (u, 0.25 at the top) and along the length (v).
 * `bands` keeps only the stretch between two stations, shaded as part of the whole shell,
 * so two materials can share one unbroken surface.
 */
function loft(given: number[][], squareness = 2, peak = squareness, striped = true, segments = SEGMENTS, bands?: [number, number], start = 0, steps = STEPS) {
  const positions: number[] = [],
    uvs: number[] = [],
    indices: number[] = [];
  const { stations, along } = resample(given, steps);
  const ring = segments + 1,
    last = stations.length - 1;
  stations.forEach((station, i) => {
    const points = ringPoints(station, segments, squareness, peak, start);
    for (let j = 0; j <= segments; j++) {
      positions.push(points[j][0], points[j][1], station[0]);
      // The stripes and panel lines stay where they were on the stations as given.
      if (striped) uvs.push(j / segments, 0.08 + 0.92 * along[i]);
      else uvs.push(PLAIN[0], PLAIN[1]);
    }
  });
  for (let i = 0; i < last; i++) {
    for (let j = 0; j < segments; j++) {
      const a = i * ring + j,
        b = a + 1,
        c = b + ring,
        d = a + ring;
      indices.push(a, b, c, a, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  weldSeam(geometry, ring, last);
  if (bands) geometry.setIndex(indices.slice(bands[0] * steps * segments * 6, bands[1] * steps * segments * 6));
  return geometry;
}

/**
 * A section's points round from `start`. The tub's sections (those starting under its centre) are drawn by carSides,
 * with the cockpit block raised out of their top; every other shell's are even steps round its own section.
 */
function ringPoints(station: number[], segments: number, squareness: number, peak: number, start: number) {
  if (start === TUB_START) return tubRing(segments, (t) => section(station, start + t * Math.PI * 2, squareness, peak), blockAt(station[0]));
  return Array.from({ length: segments + 1 }, (_, j) => section(station, start + (j / segments) * Math.PI * 2, squareness, peak));
}

/** The first and last column of each ring are the same line: one shared normal hides the seam. */
function weldSeam(geometry: THREE.BufferGeometry, ring: number, last: number) {
  const normal = geometry.attributes.normal,
    a = new THREE.Vector3(),
    b = new THREE.Vector3();
  for (let i = 0; i <= last; i++) {
    a.fromBufferAttribute(normal, i * ring).add(b.fromBufferAttribute(normal, i * ring + ring - 1)).normalize();
    normal.setXYZ(i * ring, a.x, a.y, a.z);
    normal.setXYZ(i * ring + ring - 1, a.x, a.y, a.z);
  }
}

/** Points round every shell's section: enough that the curves read as curves, not flat facets. */
const SEGMENTS = 64;

/** The height of a shell's top at `z`, on its smoothed curve. */
function topAt(given: number[][], z: number) {
  const { stations } = resample(given);
  const i = Math.max(0, stations.findIndex((station) => station[0] >= z) - 1),
    [a, b] = [stations[i], stations[i + 1]];
  const s = (z - a[0]) / (b[0] - a[0]);
  return a[4] + a[2] + (b[4] + b[2] - a[4] - a[2]) * s;
}

/** A flat end for a loft: the section at one station, facing rearward or forward. */
function cap(station: number[], forward: boolean, squareness = 2, peak = squareness, segments = SEGMENTS, start = 0) {
  const z = station[0];
  const shape = new THREE.Shape(),
    points = ringPoints(station, segments, squareness, peak, start);
  for (let j = 0; j < segments; j++) {
    const [x, y] = points[j];
    if (j) shape.lineTo(forward ? x : -x, y);
    else shape.moveTo(forward ? x : -x, y);
  }
  const geometry = new THREE.ShapeGeometry(shape);
  if (!forward) geometry.rotateY(Math.PI);
  return plain(geometry.translate(0, 0, z));
}

/** Paints a whole part in plain paint. */
function plain<T extends THREE.BufferGeometry>(geometry: T) {
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, PLAIN[0], PLAIN[1]);
  return geometry;
}

/** A flat outline of [along, up] points, `thickness` wide, standing lengthwise at x = 0; `along` runs rearward. */
function plate(points: number[][], thickness: number) {
  const shape = new THREE.Shape(points.map(([along, up]) => new THREE.Vector2(along, up)));
  return new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false }).translate(0, 0, -thickness / 2).rotateY(Math.PI / 2);
}

const UP = new THREE.Vector3(0, 1, 0);
/** A slim round strut between two points. */
export function strut(from: number[], to: number[], radius = 0.013) {
  const a = new THREE.Vector3(...from),
    b = new THREE.Vector3(...to);
  const geometry = new THREE.CylinderGeometry(radius, radius, a.distanceTo(b), 6);
  geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, b.clone().sub(a).normalize()));
  return geometry.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
}

type Add = (geometry: THREE.BufferGeometry, material: THREE.Material, shadow?: boolean) => THREE.Mesh;

// The tub, one shell from the tail to the tip of the nose. The tail is a wide, low rectangle with small even corners,
// ending in a flat face in line with the rear tires' back edges. From above the body is one bottle-shaped outline: a
// thin nose widening slowly into one rounded bulge each side, then curving in to the straight rear section between the
// rear tires (carSides.ts draws that outline, its softly rounded sections and their stations).
const TUB = [
  [-1.88, planWidth(-1.88), 0.08, 0.18, 0.48, 0, 0, 0, 1, 0.635, 0],
  ...bodyStations(),
];
// The cockpit block, painted engine cover and glass, rises out of the tub's own top (carCockpit.ts, carSides.ts).
/** Where the livery's stripes and panel lines were laid along the tub: one even step between each of these z, tail to tip. */
const LINE_Z = [-1.955, -1.6, -1.0, -0.55, 0.05, 0.6, 1.0, 1.5, 1.8, 1.9];
/** How far along the livery a point of the tub at `z` lies, from 0 to 1. */
function alongLines(z: number) {
  if (z >= LINE_Z[LINE_Z.length - 1]) return 1;
  const k = Math.max(0, LINE_Z.findIndex((at) => at > z) - 1);
  return (k + Math.max(0, (z - LINE_Z[k]) / (LINE_Z[k + 1] - LINE_Z[k]))) / (LINE_Z.length - 1);
}

/** The nose's top under the badge, as it stood between straight stations 1.0 and 1.5. */
const LINEAR_NOSE_TOP = 0.63 + (0.54 - 0.63) * 0.44;
/** How far the rounded tip reaches past the tub's last full section, in metres: the nose ends where it always did. */
const TIP_REACH = 0.15;
/** Sections drawn round the tip, closer together toward its front. */
const TIP_STEPS = 24;

/**
 * The tub and its nose as one shell, so the shading runs on unbroken: past its last full section the nose
 * rounds off into a neat, closed end. Each section is the last full one scaled on a half-ellipse, eased along the
 * nose's own taper from above and its rising top line from the side, so the tip leaves the nose at its angles,
 * keeps the nose's shape across and closes square to the length.
 */
function tubShell() {
  const base = TUB[TUB.length - 1],
    [z0, w0, h0, , cy0] = base;
  const widthSlope = (planWidth(z0) - planWidth(z0 - 0.01)) / 0.01,
    easeW = (-widthSlope * TIP_REACH) / w0,
    easeH = ((NOSE.slope / 2) * TIP_REACH) / h0;
  const tip = Array.from({ length: TIP_STEPS }, (_, k) => {
    const u = Math.sin((((k + 1) / TIP_STEPS) * Math.PI) / 2),
      round = Math.sqrt(Math.max(0, 1 - u * u)),
      [z, w, top, bottom, , ...rest] = base;
    // The centre keeps falling with the top line, so the underside stays level until it rounds up into the end.
    return [z + u * TIP_REACH, w * round * (1 - easeW * u), top * round * (1 - easeH * u), bottom * round * (1 - easeH * u), cy0 - (NOSE.slope / 2) * u * TIP_REACH, ...rest];
  });
  const geometry = loft([...TUB, ...tip], 2.6, 1.7, true, TUB_SEGMENTS, undefined, TUB_START);
  const position = geometry.attributes.position,
    uv = geometry.attributes.uv,
    ring = TUB_SEGMENTS + 1;
  // The stripes and panel lines stay where they were on the tub as given, and run on to the tip.
  // They are placed by where along the car they fall, so the body's shape does not move them.
  for (let i = 0; i < uv.count; i += ring) {
    const along = alongLines(position.getZ(i));
    for (let j = 0; j < ring; j++) uv.setY(i + j, 0.08 + 0.92 * along);
  }
  // The very tip is a single point facing straight ahead.
  const normal = geometry.attributes.normal;
  for (let j = 0; j < ring; j++) normal.setXYZ(uv.count - ring + j, 0, 0, 1);
  return { geometry, inlets: cutInlets(geometry) };
}

/**
 * The body's painted pieces joined into one mesh. Where two pieces meet point for point and face the same way, their
 * normals are averaged, so the shading and the reflections run on across the join unbroken.
 */
function joinShell(pieces: THREE.BufferGeometry[]) {
  const geometry = mergeGeometries(pieces)!;
  const position = geometry.attributes.position,
    normal = geometry.attributes.normal;
  const groups = new Map<string, number[]>();
  for (let i = 0; i < position.count; i++) {
    const key = [position.getX(i), position.getY(i), position.getZ(i)].map((c) => Math.round(c * 2e4)).join();
    const group = groups.get(key);
    if (group) group.push(i);
    else groups.set(key, [i]);
  }
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    sum = new THREE.Vector3(),
    smoothed: [number, THREE.Vector3][] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    for (const i of group) {
      a.fromBufferAttribute(normal, i);
      sum.set(0, 0, 0);
      for (const j of group) if (a.dot(b.fromBufferAttribute(normal, j)) > 0.7) sum.add(b);
      smoothed.push([i, sum.clone().normalize()]);
    }
  }
  for (const [i, n] of smoothed) normal.setXYZ(i, n.x, n.y, n.z);
  return geometry;
}

/** A section drawn `d` in from a station's outline all round, moved `dz` along. */
const inset = ([z, w, top, bottom, ...rest]: number[], d: number, dz: number) => [z + dz, w - d, top - d, bottom - d, ...rest];

/** The tail's rear face: the outer edge's radius, the flat rim inside it, the rim's rounded inner edge and the recess's depth, in metres. */
const TAIL_EDGE = 0.03,
  TAIL_RIM = 0.025,
  RECESS_EDGE = 0.01,
  RECESS_DEPTH = 0.03;
/** The painted frame round the black panel, the same on its top and both sides: about 5% of the rear face's width. */
export const TAIL_FRAME = TAIL_EDGE + TAIL_RIM + RECESS_EDGE;
/** The tail's top at its middle, and the black panel's top and bottom there. */
const TAIL_TOP = TUB[0][9] + CROWN,
  PANEL_TOP = TAIL_TOP - TAIL_FRAME,
  PANEL_BOTTOM = TUB[0][4] - TUB[0][3] + LIFT;
/** The centre light runs right along the top of the black panel, its top on the panel's edge. */
export const TAIL_LIGHT_Y = PANEL_TOP - TAIL_LIGHT_H / 2;
/** The panel's centre height: the number sits there. */
export const RECESS_MID_Y = (PANEL_TOP + PANEL_BOTTOM) / 2;
/** A tail section drawn `d` in at the sides and `top` in at the top (its deck too), its lower edge left on the floor, moved `dz` along. */
const frame = ([z, w, up, down, ...rest]: number[], d: number, top: number, dz: number) => {
  const station = [z + dz, w - d, up - top, down, ...rest];
  if (station[9]) station[9] -= top;
  station[11] = top;
  return station;
};
/** The rear face, where the display sits: the tub's end plus its rounded outer edge. */
export const TAIL_FACE = TUB[0][0] - TAIL_EDGE;
/** The recess's floor, which the display lies just behind. */
export const RECESS_FLOOR = TAIL_FACE + RECESS_DEPTH;

/**
 * The tail's end, in from the recess to the tub: a piano-black recess filling almost the whole face, whose wall rounds
 * out over a thin painted rim, even on its top and sides, then a softly rounded outer edge turning forward into the tail.
 * Along the bottom nothing is inset: the recess runs down to the tail's lower edge, so no paint shows under it.
 */
function tailProfile() {
  const end = TUB[0],
    rim = TAIL_EDGE + TAIL_RIM,
    wall = rim + RECESS_EDGE,
    quarter = (k: number) => (k / 5) * (Math.PI / 2);
  return [
    frame(end, wall, wall, RECESS_FLOOR - end[0]),
    frame(end, wall, wall, (RECESS_FLOOR + TAIL_FACE + RECESS_EDGE) / 2 - end[0]),
    // The rim's inner edge: from the wall round to face straight back.
    ...Array.from({ length: 6 }, (_, k) => {
      const d = rim + RECESS_EDGE * Math.cos(quarter(k));
      return frame(end, d, d, TAIL_FACE + RECESS_EDGE * (1 - Math.sin(quarter(k))) - end[0]);
    }),
    frame(end, (rim + TAIL_EDGE) / 2, (rim + TAIL_EDGE) / 2, TAIL_FACE - end[0]),
    // The outer edge: from facing back round to run forward into the tail.
    ...Array.from({ length: 6 }, (_, k) => {
      const t = quarter(5 - k),
        d = TAIL_EDGE * (1 - Math.cos(t));
      return frame(end, d, d, TAIL_FACE + TAIL_EDGE * (1 - Math.sin(t)) - end[0]);
    }),
  ];
}
const TAIL_PROFILE = tailProfile();

/** The tail face's painted rim and outer edge, drawn round with the tub's own points so the two meet point for point. */
const tailBand = () => loft(TAIL_PROFILE, 2.6, 1.7, false, TUB_SEGMENTS, [2, TAIL_PROFILE.length - 1], TUB_START);

/** The black recess: its wall and its floor. */
const tailRecess = () => [
  loft(TAIL_PROFILE, 2.6, 1.7, false, TUB_SEGMENTS, [0, 2], TUB_START),
  cap(TAIL_PROFILE[0], false, 2.6, 1.7, TUB_SEGMENTS, TUB_START),
];

/** Behind this the body's underside is dark like the floor, so no paint shows under the tail's panel. */
const DARK_UNDER_Z = -1.4;
/** Ahead of the rear wheels the underside is dark too, on to the nose's tip: a thin, even shadow line under the body. */
const POD_SHADOW = [-1.0, 2.0];
/** The rear wing's leading edge: the blade's trailing edge lies at the very back, just past the tail's face. */
const WING_Z = -1.605;
/** At the very tail everything below the panel's bottom edge, plus a sliver, is dark too: no painted line under it. */
const TAIL_BOTTOM = TUB[0][4] - TUB[0][3],
  TAIL_DARK_Z = -1.725,
  TAIL_DARK_RISE = 0.025;

/** Splits a painted shell: its downward-facing surfaces toward the tail take the floor's dark finish. */
function darkUnder(geometry: THREE.BufferGeometry) {
  const index = geometry.index!,
    position = geometry.attributes.position,
    normal = geometry.attributes.normal;
  const painted: number[] = [],
    dark: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const tri = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    const z = tri.reduce((sum, v) => sum + position.getZ(v), 0) / 3,
      y = tri.reduce((sum, v) => sum + position.getY(v), 0) / 3,
      down = tri.reduce((sum, v) => sum + normal.getY(v), 0) / 3;
    const pod = z > POD_SHADOW[0] && z < POD_SHADOW[1] && down < -0.6;
    const under = pod || (z < DARK_UNDER_Z && (down < -0.6 || (z < TAIL_DARK_Z && y < TAIL_BOTTOM + TAIL_DARK_RISE)));
    (under ? dark : painted).push(...tri);
  }
  geometry.setIndex([...painted, ...dark]);
  geometry.clearGroups();
  geometry.addGroup(0, painted.length, 0);
  geometry.addGroup(painted.length, dark.length, 1);
  return geometry;
}

/** The wing's supports: each a quarter of the blade's span out from the centre, upright, near the deck's rear edge. */
/** The rear wing's blade span: narrowed with the rear by the body's fixed amount each side, so it overhangs the rear as before. */
export const WING_SPAN = 1.24 - 2 * NARROW;
/** Its endplates' centres. */
const ENDPLATE_X = WING_SPAN / 2 + 0.005;
export const STRUT_X = WING_SPAN / 4,
  STRUT_Z = -1.79;

let shellParts: ReturnType<typeof buildShell> | null = null;
/** The body's shell, its openings, the tail's recess and the glass: worked out once and shared by every car. */
function buildShell() {
  const tub = tubShell();
  // The tub with the cockpit block, the surface round the air openings and the tail's painted face: one mesh, smooth across every join.
  const body = darkUnder(joinShell([tub.geometry, ...tub.inlets.painted, tailBand()]));
  const glass = [loft(GLASS, 2, 2, false, SEGMENTS, undefined, 0, 1), cap(GLASS[GLASS.length - 1], true)];
  return { body, inlets: tub.inlets, recess: tailRecess(), glass, platform: platformGeometry(tub.geometry) };
}

/** The bodywork between the wheels. Forward is +Z; every part stays clear of the wheels, steered or not. */
export function buildBody(m: CarMaterials, add: Add) {
  const shell = (shellParts ??= buildShell());
  add(shell.body, m.paint).material = [m.paint, m.floor ?? m.dark];
  shell.inlets.addInside(m, add);
  for (const part of shell.recess) add(part, m.piano ?? m.dark, false);

  buildPlatform(shell.platform, m.floor ?? m.trim, add);

  // Driver under a low smoked canopy, the front of the cockpit block; the painted wall behind the helmet is the tub's own.
  const helmet = add(new THREE.SphereGeometry(0.14, 20, 14), m.helmet, false);
  helmet.position.set(0, 0.72, -0.02);
  // Visor: a band across the front of the helmet, just above its middle.
  const visor = add(new THREE.SphereGeometry(0.144, 20, 8, Math.PI / 2 - 0.95, 1.9, Math.PI * 0.3, Math.PI * 0.22), m.dark, false);
  visor.position.copy(helmet.position);
  // The glass and its closed tip.
  for (const part of shell.glass) add(part, m.glass, false).renderOrder = 2;

  // Small low rear wing between the rear wheels: a thin curved profile on slim supports.
  const profile = new THREE.Shape();
  profile.moveTo(0, 0);
  profile.quadraticCurveTo(0.18, 0.02, 0.36, 0.1);
  profile.lineTo(0.36, 0.086);
  profile.quadraticCurveTo(0.18, -0.006, 0, -0.016);
  const wing = new THREE.ExtrudeGeometry(profile, { depth: WING_SPAN, bevelEnabled: false, curveSegments: 10 }).translate(0, 0, -WING_SPAN / 2).rotateY(Math.PI / 2);
  add(wing.translate(0, 0.86, WING_Z), m.trim);
  for (const side of [-1, 1]) {
    const endplate = plate(
      [
        [-0.05, -0.2],
        [0.3, -0.2],
        [0.42, -0.08],
        [0.42, 0.16],
        [0.1, 0.16],
        [-0.05, 0.04],
      ],
      0.02,
    );
    add(endplate.translate(side * ENDPLATE_X, 0.86, WING_Z), m.trim);
    add(new THREE.BoxGeometry(0.026, 0.014, 0.32).translate(side * ENDPLATE_X, 1.027, WING_Z - 0.26), m.accent, false);
    // The supports rise straight up from inside the deck to inside the blade.
    add(strut([side * STRUT_X, 0.62, STRUT_Z], [side * STRUT_X, 0.884, STRUT_Z], 0.016), m.trim);
  }
  buildRearLights(m, add, { face: TAIL_FACE, light: TAIL_LIGHT_Y, display: RECESS_FLOOR, number: RECESS_MID_Y, wingBack: WING_Z - 0.362, span: WING_SPAN });
  // Nose badge, curved to lie on the nose.
  if (m.badge) {
    const decal = new THREE.PlaneGeometry(0.34, 0.17, 10, 1);
    const spot = decal.attributes.position;
    for (let i = 0; i < spot.count; i++) spot.setZ(i, -0.17 * (1 - Math.sqrt(1 - (spot.getX(i) / 0.3) ** 2)));
    const mesh = add(decal, m.badge, false);
    mesh.rotation.x = -Math.PI / 2 + 0.18;
    // It sat 8 mm over the nose as first built, between straight stations: it stays that high over the smooth nose.
    mesh.position.set(0, 0.598 + topAt(TUB, 1.22) - LINEAR_NOSE_TOP, 1.22);
    mesh.renderOrder = 1;
  }
}