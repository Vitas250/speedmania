import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { SkyName, Track, TrackPoint } from "./track.ts";
import type { Quality } from "./storage.ts";
import { beamMaterial, cellGeometry, cellMaterial, coneGeometry, glowMaterial, housingGeometry, housingMaterial, steelMaterial, type HeadSize } from "./floodlightParts.ts";
import { setLampPools } from "./lampPools.ts";

/** Where the mast stands behind its stand, and where its head hangs, in the stand's own frame (x back from the front, toward the road is -x). */
const MAST_X = 6,
  MAST_HEIGHT = 40,
  HEAD_BACK = 3.8,
  HEAD_Y = 41.6;
/** The head, with a 4 x 6 grid of LED cells on its front. */
const HEAD: HeadSize = { depth: 0.8, height: 3.4, width: 5.6, rows: 4, cols: 6, fins: 14, bar: 0.16 };
/** How far below horizontal the head may lean. */
const TILT_MIN = (30 * Math.PI) / 180,
  TILT_MAX = (45 * Math.PI) / 180;
/** The beam's radius at the lamp and how fast it widens. */
const BEAM_START = 2.2,
  BEAM_SPREAD = Math.tan((12 * Math.PI) / 180);
/** How the lamps burn under each sky: LED cells, the glow round the head, the beams and the pools on the road (light added per pixel, lampPools.ts). Off by day. */
const LOOK: Record<SkyName, { led: number; glow: number; beam: number; pool: number }> = {
  midday: { led: 0, glow: 0, beam: 0, pool: 0 },
  afternoon: { led: 0, glow: 0, beam: 0, pool: 0 },
  sunset: { led: 0.85, glow: 0.25, beam: 0, pool: 0 },
  dusk: { led: 1, glow: 0.55, beam: 0.07, pool: 0.25 },
  night: { led: 1, glow: 0.8, beam: 0.14, pool: 0.6 },
};
/** Lower quality dims the beams, then drops them; the LEDs, glow and pools stay. */
const BEAM_QUALITY: Record<Quality, number> = { high: 1, medium: 0.55, low: 0 };

/** Mast, base plate, arm and yoke, in the stand's frame. */
function mastGeometry(depth: number) {
  const x = depth + MAST_X,
    head = depth + HEAD_BACK;
  const parts = [
    new THREE.CylinderGeometry(0.32, 0.62, MAST_HEIGHT, 16).translate(x, MAST_HEIGHT / 2, 0),
    new THREE.BoxGeometry(1.8, 0.25, 1.8).translate(x, 0.12, 0),
    new THREE.CylinderGeometry(0.42, 0.42, 0.3, 16).translate(x, MAST_HEIGHT, 0),
    // The arm out to the yoke, the yoke's cross bar and its two side plates, which hold the head on its hinge.
    new THREE.BoxGeometry(x - head + 0.3, 0.35, 0.35).translate((x + head) / 2, MAST_HEIGHT, 0),
    new THREE.BoxGeometry(0.35, 0.35, HEAD.width + 0.7).translate(head, MAST_HEIGHT, 0),
    ...[-1, 1].map((side) => new THREE.BoxGeometry(0.3, HEAD_Y - MAST_HEIGHT + 0.4, 0.15).translate(head, (MAST_HEIGHT + HEAD_Y) / 2, side * (HEAD.width / 2 + 0.2))),
  ];
  const merged = mergeGeometries(parts.map((part) => part.toNonIndexed()))!;
  parts.forEach((part) => part.dispose());
  return merged;
}

/**
 * Floodlight masts behind every other stand: a tapered steel mast, a yoke and a finned head with a grid of LED cells,
 * leant down at the road. After dark the cells burn, a tight glow sits round each head, soft beams fall to the track and
 * a pool of light lies on the road below. No real lights: everything is instanced or merged into one draw, additive and unshadowed.
 */
export function createFloodlights(track: Track, masts: THREE.Matrix4[], depth: number, quality: Quality) {
  const look = LOOK[track.def.sky] ?? LOOK.midday;
  const group = new THREE.Group();
  if (!masts.length) {
    setLampPools([], 0);
    return { group, setQuality: (_: Quality) => {} };
  }

  // The centerline every 3 m, to find the road each mast lights.
  const frame: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
  const road: THREE.Vector3[] = [];
  for (let s = 0; s <= track.length; s += 3) {
    track.world(s, frame);
    road.push(new THREE.Vector3(frame.x, frame.y, frame.z));
  }

  const headMatrices: THREE.Matrix4[] = [],
    glowAt: THREE.Matrix4[] = [],
    beams: THREE.BufferGeometry[] = [],
    pools: Array<{ center: THREE.Vector3; axis: THREE.Vector2 }> = [];
  const inverse = new THREE.Matrix4(),
    local = new THREE.Vector3(),
    start = new THREE.Vector3(),
    dir = new THREE.Vector3(),
    down = new THREE.Vector3(0, -1, 0),
    turn = new THREE.Quaternion(),
    one = new THREE.Vector3(1, 1, 1);
  for (const site of masts) {
    const mastAt = new THREE.Vector3(depth + MAST_X, 0, 0).applyMatrix4(site);
    let target = road[0];
    for (const point of road) if ((point.x - mastAt.x) ** 2 + (point.z - mastAt.z) ** 2 < (target.x - mastAt.x) ** 2 + (target.z - mastAt.z) ** 2) target = point;
    // The road's centre in the stand's frame: the head leans down toward it, within 30 to 45 degrees.
    local.copy(target).applyMatrix4(inverse.copy(site).invert());
    const hx = depth + HEAD_BACK;
    const tilt = THREE.MathUtils.clamp(Math.atan2(HEAD_Y - local.y, hx - local.x), TILT_MIN, TILT_MAX);
    const head = site.clone().multiply(new THREE.Matrix4().makeTranslation(hx, HEAD_Y, 0)).multiply(new THREE.Matrix4().makeRotationZ(tilt));
    headMatrices.push(head);
    start.set(-HEAD.depth / 2 - 0.1, 0, 0).applyMatrix4(head);
    glowAt.push(head.clone().multiply(new THREE.Matrix4().makeTranslation(-HEAD.depth / 2 - 0.6, 0, 0)));

    // The beam: an open cone from the head's face to the pool on the road.
    dir.copy(target).sub(start);
    const length = dir.length();
    dir.normalize();
    beams.push(coneGeometry(BEAM_START, BEAM_START + length * BEAM_SPREAD, length).applyMatrix4(new THREE.Matrix4().compose(start, turn.setFromUnitVectors(down, dir), one)));

    // The pool lies round the spot the lamp is aimed at, stretched along its aim; the road and ground draw it.
    pools.push({ center: target.clone(), axis: new THREE.Vector2(dir.x, dir.z).normalize() });
  }
  setLampPools(pools, look.pool);

  const instanced = (geometry: THREE.BufferGeometry, material: THREE.Material, matrices: THREE.Matrix4[]) => {
    const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
    matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
    // The bounds cover every mast, so culling never drops one at the screen's edge.
    mesh.computeBoundingSphere();
    group.add(mesh);
    return mesh;
  };
  instanced(mastGeometry(depth), steelMaterial(), masts);
  instanced(housingGeometry(HEAD), housingMaterial(), headMatrices);
  instanced(cellGeometry(HEAD), cellMaterial(look.led), headMatrices);
  if (!look.led) {
    beams.forEach((beam) => beam.dispose());
    return { group, setQuality: (_: Quality) => {} };
  }

  const glow = instanced(new THREE.PlaneGeometry(1, 1), glowMaterial(look.glow, 7.5), glowAt);
  glow.renderOrder = 2;
  // Each glow grows round its head in the shader, past the bounds culling knows.
  glow.frustumCulled = false;

  // The beams: see-through cones, all in one draw.
  const beamMat = beamMaterial(look.beam, 1.8, [4, 20]);
  const beamMesh = new THREE.Mesh(mergeGeometries(beams)!, beamMat);
  beams.forEach((beam) => beam.dispose());
  beamMesh.renderOrder = 3;
  group.add(beamMesh);

  const setQuality = (next: Quality) => {
    const scale = BEAM_QUALITY[next];
    beamMat.uniforms.uStrength.value = look.beam * scale;
    beamMesh.visible = look.beam * scale > 0;
  };
  setQuality(quality);
  return { group, setQuality };
}