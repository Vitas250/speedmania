import * as THREE from "three";
import type { SkyName } from "./track.ts";
import { LAMP_REACH_GLSL, addStandLamp, setStandLamp } from "./standLight.ts";
import { roofMetal, trimMetal } from "./standMetal.ts";

/** A grandstand's terraces: tiers of wide standing steps, with aisle stairs across them. */
export const STAND = { tiers: 7, stepDepth: 2, stepHeight: 1.2, front: 1.6, length: 54, aisles: [-13.5, 0, 13.5], aisleWidth: 1.6 };
export const STAND_DEPTH = STAND.tiers * STAND.stepDepth;
export const STAND_TOP = STAND.front + STAND.tiers * STAND.stepHeight;
/** The height of a tier's step. */
export const stepTop = (tier: number) => STAND.front + tier * STAND.stepHeight;
/** Light under the roof: the deeper into the stand, the darker. */
export const roofShade = (x: number) => 0.92 - 0.32 * Math.min(1, Math.max(0, x / STAND_DEPTH));

const NAVY = 0x16264a,
  EMERALD = 0x00a36c,
  RISER = 0x2a4a8a,
  TREAD = 0x18223e,
  NOSING = 0x4a5a80,
  SIDE = 0x1c2a52,
  AISLE = 0x3a4560,
  ROOF = 0x1d3160,
  STEEL = 0x0f1830;

type V = [number, number, number];
const tone = (hex: number, k: number) => new THREE.Color(hex).multiplyScalar(k);

/** Collects quads and boxes with soft baked shading in their vertex colours. */
class Builder {
  private p: number[] = [];
  private n: number[] = [];
  private c: number[] = [];
  private v = new THREE.Vector3();
  private e1 = new THREE.Vector3();
  private e2 = new THREE.Vector3();
  quad(a: V, b: V, c: V, d: V, ca: THREE.Color, cb = ca, cc = cb, cd = cc) {
    this.e1.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    this.e2.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    this.e1.cross(this.e2).normalize();
    const corners = [a, b, c, a, c, d],
      colors = [ca, cb, cc, ca, cc, cd];
    corners.forEach((q, i) => {
      this.p.push(q[0], q[1], q[2]);
      this.n.push(this.e1.x, this.e1.y, this.e1.z);
      this.c.push(colors[i].r, colors[i].g, colors[i].b);
    });
  }
  /** A box placed by `matrix`, darker toward its foot and on its underside. */
  box(size: V, matrix: THREE.Matrix4, color: number, foot = 0.7, under = 0.6) {
    const geometry = new THREE.BoxGeometry(...size).toNonIndexed();
    const position = geometry.attributes.position,
      normal = geometry.attributes.normal;
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
    const base = new THREE.Color(color);
    for (let i = 0; i < position.count; i++) {
      const rise = position.getY(i) / size[1] + 0.5;
      this.v.fromBufferAttribute(normal, i);
      const shade = (foot + (1 - foot) * rise) * (this.v.y < -0.5 ? under : 1);
      this.v.applyMatrix3(normalMatrix).normalize();
      this.n.push(this.v.x, this.v.y, this.v.z);
      this.v.fromBufferAttribute(position, i).applyMatrix4(matrix);
      this.p.push(this.v.x, this.v.y, this.v.z);
      this.c.push(base.r * shade, base.g * shade, base.b * shade);
    }
    geometry.dispose();
  }
  geometry() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.p, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.n, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.c, 3));
    return geometry;
  }
}

const at = (x: number, y: number, z: number) => new THREE.Matrix4().makeTranslation(x, y, z);
/** The roof's own frame: its centre, tilted up toward the back. */
export const roofFrame = () => at(STAND_DEPTH / 2 - 0.6, STAND_TOP + 5.2, 0).multiply(new THREE.Matrix4().makeRotationZ(0.12));
/** Along the roof's front edge, where the front beam and the floodlights hang. */
export const ROOF_FRONT = -(STAND_DEPTH + 3) / 2 + 1.3;

/** Terraces, front wall, back wall, roof and the beams under it, in one geometry. */
function terraceGeometry() {
  const b = new Builder();
  const { tiers, stepDepth, length } = STAND,
    half = length / 2,
    panel = 3;
  let seed = 5;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let r = 0; r < tiers; r++) {
    const y0 = r === 0 ? 0 : stepTop(r - 1),
      y1 = stepTop(r),
      x0 = r * stepDepth,
      x1 = x0 + stepDepth;
    const front = roofShade(x0),
      back = roofShade(x1) * (r < tiers - 1 ? 0.6 : 0.9);
    for (let z = -half; z < half - 0.01; z += panel) {
      const z1 = Math.min(half, z + panel),
        v = 1 + (rand() - 0.5) * 0.12;
      if (r > 0) {
        // The step face toward the road, darker where it meets the step below.
        b.quad([x0, y0, z], [x0, y0, z1], [x0, y1, z1], [x0, y1, z], tone(RISER, v * front * 0.6), undefined, tone(RISER, v * front), undefined);
        b.quad([x0 - 0.004, y0, z - 0.02], [x0 - 0.004, y0, z + 0.02], [x0 - 0.004, y1, z + 0.02], [x0 - 0.004, y1, z - 0.02], tone(RISER, 0.4 * front));
      }
      // The step top, darker into the corner at the back.
      b.quad([x0, y1, z], [x1, y1, z], [x1, y1, z1], [x0, y1, z1], tone(TREAD, v * front * 1.05), tone(TREAD, v * back), undefined, tone(TREAD, v * front * 1.05));
      b.quad([x0, y1 + 0.003, z - 0.015], [x1, y1 + 0.003, z - 0.015], [x1, y1 + 0.003, z + 0.015], [x0, y1 + 0.003, z + 0.015], tone(TREAD, 0.55 * front));
      b.quad([x0, y1 + 0.004, z], [x0 + 0.1, y1 + 0.004, z], [x0 + 0.1, y1 + 0.004, z1], [x0, y1 + 0.004, z1], tone(NOSING, front));
    }
    // Lighter concrete where the aisles cross the step.
    for (const a of STAND.aisles) {
      const w = STAND.aisleWidth / 2;
      b.quad([x0, y1 + 0.005, a - w], [x1, y1 + 0.005, a - w], [x1, y1 + 0.005, a + w], [x0, y1 + 0.005, a + w], tone(AISLE, front), tone(AISLE, back), undefined, tone(AISLE, front));
      // A half step up to the next tier.
      if (r < tiers - 1) b.box([1, STAND.stepHeight / 2, STAND.aisleWidth], at(x1 - 0.5, y1 + STAND.stepHeight / 4, a), AISLE, 0.6);
    }
    for (const z of [-half, half]) b.quad([x0, 0, z], [x1, 0, z], [x1, y1, z], [x0, y1, z], tone(SIDE, 0.55), undefined, tone(SIDE, 1), undefined);
  }
  // Front wall along the bottom, with panel seams.
  b.box([0.3, STAND.front + 0.2, length], at(-0.15, (STAND.front + 0.2) / 2, 0), NAVY, 0.55);
  for (let z = -half + 4.5; z < half; z += 4.5) b.quad([-0.304, 0, z - 0.02], [-0.304, 0, z + 0.02], [-0.304, STAND.front + 0.2, z + 0.02], [-0.304, STAND.front + 0.2, z - 0.02], tone(NAVY, 0.45));
  // Back wall; beams under the roof (the roof itself is its own metal part).
  b.box([0.8, STAND_TOP + 6, length], at(STAND_DEPTH + 0.4, (STAND_TOP + 6) / 2, 0), NAVY, 0.6);
  const roof = roofFrame();
  for (let z = -24; z <= 24; z += 6) b.box([STAND_DEPTH + 1.8, 0.45, 0.2], roof.clone().multiply(at(0.3, -0.475, z)), STEEL, 0.8, 0.7);
  b.box([0.35, 0.5, length], roof.clone().multiply(at(ROOF_FRONT, -0.5, 0)), STEEL, 0.8, 0.7);
  return b.geometry();
}

/** The roof's size: deep over the terraces, thick, and half a metre longer than the stand at each end. */
export const ROOF_SIZE: V = [STAND_DEPTH + 3, 0.5, STAND.length + 1];

/**
 * The flat roof, as it always stood, shaded as before in its vertex colours (its underside darker). Its texture
 * coordinates run in metres across each face, so the metal grain is the same size everywhere.
 */
function roofGeometry() {
  const geometry = new THREE.BoxGeometry(...ROOF_SIZE),
    position = geometry.attributes.position,
    normal = geometry.attributes.normal,
    uv = geometry.attributes.uv,
    colors: number[] = [],
    base = new THREE.Color(ROOF);
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)],
      [nx, ny] = [Math.abs(normal.getX(i)), Math.abs(normal.getY(i))];
    if (ny > 0.5) uv.setXY(i, x, z);
    else if (nx > 0.5) uv.setXY(i, z, y);
    else uv.setXY(i, x, y);
    const shade = normal.getY(i) < -0.5 ? 0.55 : 1;
    colors.push(base.r * shade, base.g * shade, base.b * shade);
  }
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  return geometry.applyMatrix4(roofFrame());
}

/**
 * The green trim along the roof's front edge, its outer faces where they always were. Across, it is the old bar less
 * the roof's own front edge, so the two never fill the same space: where they meet they share one surface, and at each
 * end the trim's squared cap and the roof's end lie in one plane, edge to edge, with nothing to flicker.
 */
function trimGeometry() {
  const [front, back, low, high] = [-2.2, -1.8, STAND_TOP + 3.8, STAND_TOP + 4.7],
    roof = roofFrame(),
    corner = (x: number, y: number) => new THREE.Vector3(x, y, 0).applyMatrix4(roof);
  const [w, h] = [ROOF_SIZE[0] / 2, ROOF_SIZE[1] / 2];
  const bottomFront = corner(-w, -h),
    topFront = corner(-w, h);
  // Where the roof's top and underside cross the trim's back face.
  const along = (from: THREE.Vector3) => from.y + Math.tan(0.12) * (back - from.x);
  const outline = [
    [front, low],
    [back, low],
    [back, along(bottomFront)],
    [bottomFront.x, bottomFront.y],
    [topFront.x, topFront.y],
    [back, along(topFront)],
    [back, high],
    [front, high],
  ];
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  return new THREE.ExtrudeGeometry(shape, { depth: ROOF_SIZE[2], bevelEnabled: false, curveSegments: 1 }).translate(0, 0, -ROOF_SIZE[2] / 2);
}

/** Thin metal railings up both sides of every aisle. */
function railingGeometry() {
  const b = new Builder();
  const last = STAND.tiers - 1;
  const p0 = new THREE.Vector2(0.3, stepTop(0) + 1),
    p1 = new THREE.Vector2(last * STAND.stepDepth + 0.3, stepTop(last) + 1);
  const span = p1.clone().sub(p0),
    tilt = Math.atan2(span.y, span.x);
  for (const a of STAND.aisles)
    for (const z of [a - STAND.aisleWidth / 2 + 0.06, a + STAND.aisleWidth / 2 - 0.06]) {
      b.box([span.length() + 0.1, 0.05, 0.05], at((p0.x + p1.x) / 2, (p0.y + p1.y) / 2, z).multiply(new THREE.Matrix4().makeRotationZ(tilt)), 0xffffff, 1, 1);
      for (let r = 0; r <= last; r++) b.box([0.04, 1, 0.04], at(r * STAND.stepDepth + 0.3, stepTop(r) + 0.5, z), 0xffffff, 1, 1);
    }
  return b.geometry();
}

/** The terraces take the stand lamps' light, as the crowd on them does. */
function litByLamps(material: THREE.MeshStandardMaterial) {
  material.onBeforeCompile = (shader) => addStandLamp(shader, `standLampReach(position.x, position.z, ${STAND_DEPTH.toFixed(1)})`, LAMP_REACH_GLSL);
  material.customProgramCacheKey = () => "speedmania-stand-lit";
  return material;
}

type Part = "body" | "roof" | "edge" | "glow" | "rail";
let materials: Record<Part, THREE.MeshStandardMaterial> | null = null;
let geometries: Record<Part, THREE.BufferGeometry> | null = null;

/** Every stand's structure, one instanced mesh per material across all the track's stands. */
export function createStandStructure(sites: THREE.Matrix4[], sky: SkyName) {
  materials ??= {
    body: litByLamps(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.05, side: THREE.DoubleSide })),
    // The roof and its green front edge: grained metal, one material each for every stand.
    roof: litByLamps(roofMetal()),
    edge: trimMetal(EMERALD),
    glow: new THREE.MeshStandardMaterial({ color: EMERALD, emissive: EMERALD, emissiveIntensity: 1.4 }),
    rail: new THREE.MeshStandardMaterial({ color: 0xb4bfd0, metalness: 0.6, roughness: 0.4 }),
  };
  geometries ??= {
    body: terraceGeometry(),
    rail: railingGeometry(),
    roof: roofGeometry(),
    edge: trimGeometry(),
    // A thin glowing line along the front wall.
    glow: new THREE.BoxGeometry(0.02, 0.06, STAND.length).translate(-0.31, STAND.front - 0.12, 0),
  };
  setStandLamp(sky);
  const group = new THREE.Group();
  const place = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
    const mesh = new THREE.InstancedMesh(geometry, material, sites.length);
    sites.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
    // The bounds cover every stand, so culling never drops one at the screen's edge.
    mesh.computeBoundingSphere();
    group.add(mesh);
  };
  for (const key of ["body", "roof", "edge", "glow", "rail"] as const) place(geometries[key], materials[key]);
  // The floodlight units under the roof edge are their own part (roofLights.ts).
  return group;
}