import * as THREE from "three";
import { LOWER_POINTS, TUB_SEGMENTS } from "./carSides.ts";

type Add = (geometry: THREE.BufferGeometry, material: THREE.Material, shadow?: boolean) => THREE.Mesh;

/** The platform's thickness under the body, its rounded lower edge, and how far inside the body's outline its edge stays, in metres. */
const THICKNESS = 0.03,
  EDGE = 0.008,
  INSET = 0.035;
/** Its edge goes no higher up the body's curved underside than this over the underside's centre, so it stays under the body. */
const RISE = 0.025;
/** Its rear end, just ahead of the tail's lower edge, and its narrowest front end. */
const REAR_Z = -1.87,
  MIN_HALF = 0.035;
/** Points across each half of it, round each rounded lower edge, and sections either side over which its outline is smoothed. */
const ACROSS = 16,
  BEVEL = 3,
  SMOOTH = 3;

type Line = number[][];
/** The body's underside at one of its sections: its points from the underside's centre out to the side's widest point. */
const underLine = (position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, row: number): Line =>
  Array.from({ length: LOWER_POINTS + 1 }, (_, j) => [position.getX(row * (TUB_SEGMENTS + 1) + j), position.getY(row * (TUB_SEGMENTS + 1) + j)]);

/** The underside's height at `x` across a section. */
function heightAt(line: Line, x: number) {
  let j = 1;
  while (j < LOWER_POINTS && line[j][0] < x) j++;
  const [a, b] = [line[j - 1], line[j]];
  return a[1] + ((b[1] - a[1]) * (x - a[0])) / Math.max(b[0] - a[0], 1e-9);
}

/**
 * How far out the platform may reach under a section: inside the widest point, and no further than the underside's last
 * point below RISE, so it never reaches into a stretch of the body rebuilt round the air openings.
 */
function reach(line: Line, open: (j: number) => boolean) {
  const low = line[0][1];
  let j = 0;
  while (j < LOWER_POINTS && line[j + 1][1] - low <= RISE && open(j)) j++;
  return Math.min(line[LOWER_POINTS][0] - INSET, line[j][0]);
}

/**
 * The platform under the body: a thin plate lying tight against the body's underside, its outline following the body's
 * from above a little inside it, from the nose to just ahead of the tail's face. Its top is the underside itself, so only
 * its sides, its rounded lower edges and its bottom are drawn: nothing lies on the body's surface to flicker against it.
 */
export function platformGeometry(shell: THREE.BufferGeometry) {
  const position = shell.attributes.position,
    ring = TUB_SEGMENTS + 1,
    sections: { z: number; line: Line; row: number }[] = [];
  // The shell's cells still in place (those round the air openings are cut out), by their first point.
  const cut = shell.index!,
    cells = new Set<number>();
  for (let k = 0; k < cut.count; k += 6) cells.add(cut.getX(k));
  /** Whether the cells either side of a section, from point j out to the next, are the shell's own surface. */
  const open = (row: number) => (j: number) => cells.has(row * ring + j) && (row === 0 || cells.has((row - 1) * ring + j));
  for (let row = 0; (row + 1) * ring <= position.count; row++) {
    const z = position.getZ(row * ring);
    if (sections.length && z <= sections[sections.length - 1].z) break;
    const line = underLine(position, row);
    // The rear end lies between two of the body's sections: drawn there on the straight line between them, as the body is.
    if (z >= REAR_Z && !sections.length && row > 0) {
      const z0 = position.getZ((row - 1) * ring),
        before = underLine(position, row - 1),
        s = (REAR_Z - z0) / (z - z0);
      sections.push({ z: REAR_Z, row, line: line.map(([x, y], j) => [before[j][0] + (x - before[j][0]) * s, before[j][1] + (y - before[j][1]) * s]) });
    }
    if (z > REAR_Z) sections.push({ z, line, row });
  }
  // The outline, smoothed along the car without ever reaching further out than the body allows.
  const raw = sections.map(({ line, row }) => reach(line, open(row))),
    within = raw.map((_, i) => Math.min(...raw.slice(Math.max(0, i - SMOOTH), i + SMOOTH + 1))),
    edges = within.map((_, i) => {
      const near = within.slice(Math.max(0, i - SMOOTH), i + SMOOTH + 1);
      return near.reduce((sum, e) => sum + e, 0) / near.length;
    });
  const last = edges.findIndex((e, i) => i > 0 && e < MIN_HALF);
  const kept = sections.slice(0, last < 0 ? undefined : last).map((section, i) => ({ ...section, edge: edges[i] }));

  // Each section's profile, right side to left: down the side, round the lower edge, along the bottom and back up.
  const profile = ({ line, edge }: (typeof kept)[number]) => {
    const top = heightAt(line, edge),
      right: number[][] = [[edge, top]];
    for (let k = 0; k <= BEVEL; k++) {
      const a = (k / BEVEL) * (Math.PI / 2);
      right.push([edge - EDGE + EDGE * Math.cos(a), top - THICKNESS + EDGE - EDGE * Math.sin(a)]);
    }
    for (let k = 1; k < ACROSS; k++) {
      const x = (edge - EDGE) * (1 - k / ACROSS);
      right.push([x, Math.min(heightAt(line, x), top) - THICKNESS]);
    }
    const middle = [0, line[0][1] - THICKNESS];
    return [...right, middle, ...right.slice().reverse().map(([x, y]) => [-x, y])];
  };
  const loops = kept.map(profile),
    count = loops[0].length,
    positions: number[] = [],
    index: number[] = [];
  kept.forEach(({ z }, i) => loops[i].forEach(([x, y]) => positions.push(x, y, z)));
  for (let i = 0; i < kept.length - 1; i++)
    for (let k = 0; k < count - 1; k++) {
      const a = i * count + k,
        b = a + 1,
        c = b + count,
        d = a + count;
      index.push(a, c, b, a, d, c);
    }
  const sides = new THREE.BufferGeometry();
  sides.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  sides.setIndex(index);
  sides.computeVertexNormals();
  // The two ends: flat, closed along the top inside the body.
  const end = (i: number, forward: boolean) => {
    const shape = new THREE.Shape(loops[i].map(([x, y]) => new THREE.Vector2(forward ? x : -x, y)));
    const geometry = new THREE.ShapeGeometry(shape);
    if (!forward) geometry.rotateY(Math.PI);
    return geometry.translate(0, 0, kept[i].z);
  };
  const parts = [sides, end(0, false), end(kept.length - 1, true)];
  for (const part of parts) if (part.attributes.uv) part.deleteAttribute("uv");
  /** The bottom's height at its centre at `z`, for the diffuser's fins. */
  const bottomAt = (z: number) => {
    let i = 0;
    while (i < kept.length - 2 && kept[i + 1].z < z) i++;
    const [a, b] = [kept[i], kept[i + 1]];
    return a.line[0][1] + ((b.line[0][1] - a.line[0][1]) * (z - a.z)) / (b.z - a.z) - THICKNESS;
  };
  return { parts, bottomAt };
}

/** Where the diffuser's fins start, and how long they are toward the rear: they end inside the platform's rear end. */
const FIN_FRONT = -1.6,
  FIN_LENGTH = 0.25;

/**
 * The platform, and under its rear the diffuser's upright fins: each short and thick with rounded edges, leaning with
 * the platform's rising bottom, its top set into the platform.
 */
export function buildPlatform(platform: ReturnType<typeof platformGeometry>, material: THREE.Material, add: Add) {
  for (const part of platform.parts) add(part, material);
  const side = new THREE.Shape();
  side.moveTo(0, 0.006);
  side.lineTo(FIN_LENGTH, 0.006);
  side.lineTo(FIN_LENGTH, -0.018);
  side.quadraticCurveTo(FIN_LENGTH - 0.005, -0.032, FIN_LENGTH - 0.025, -0.032);
  side.quadraticCurveTo(0.1, -0.028, 0, -0.002);
  const front = platform.bottomAt(FIN_FRONT),
    rise = Math.atan2(platform.bottomAt(FIN_FRONT - FIN_LENGTH) - front, FIN_LENGTH);
  const fin = new THREE.ExtrudeGeometry(side, { depth: 0.022, curveSegments: 4, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.006, bevelSegments: 2 })
    .translate(0, 0, -0.011)
    .rotateZ(rise)
    .rotateY(Math.PI / 2);
  for (const x of [-0.3, -0.12, 0.12, 0.3]) add(fin.clone().translate(x, front, FIN_FRONT), material, false);
  fin.dispose();
}