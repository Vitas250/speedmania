import * as THREE from "three";
import type { SkyName } from "./track.ts";
import type { Quality } from "./storage.ts";
import { ROOF_FRONT, roofFrame } from "./standStructure.ts";
import { beamMaterial, cellGeometry, cellMaterial, coneGeometry, glowMaterial, housingGeometry, housingMaterial, mergeParts, placeAll, steelMaterial, type HeadSize } from "./floodlightParts.ts";

/** A small floodlight unit, the pole lights' head in miniature, with a 2 x 4 grid of LED cells. */
const UNIT: HeadSize = { depth: 0.3, height: 0.5, width: 0.9, rows: 2, cols: 4, fins: 6, bar: 0.05 };
/** The units hang along the roof's front edge every 4.5 m, as the lamps did, from this far under the roof's frame. */
const SPOTS = Array.from({ length: 12 }, (_, i) => -24.75 + i * 4.5),
  HANG = -1.15;
/** Leant 45 degrees down toward the track, the roof's own slope taken out. */
const TILT = Math.PI / 4,
  ROOF_SLOPE = 0.12;
/** A short beam: its radius at the unit, how fast it widens and how long it runs. */
const BEAM = { start: 0.42, spread: Math.tan((18 * Math.PI) / 180), length: 7 };

/** Off by day; after dark the cells burn, with a small glow and a faint short beam. Fainter at dusk. */
const LOOK: Record<SkyName, { led: number; glow: number; beam: number }> = {
  midday: { led: 0, glow: 0, beam: 0 },
  afternoon: { led: 0, glow: 0, beam: 0 },
  sunset: { led: 0.85, glow: 0.12, beam: 0 },
  dusk: { led: 1, glow: 0.22, beam: 0.035 },
  night: { led: 1, glow: 0.35, beam: 0.06 },
};

/**
 * The floodlight units under every stand's roof edge. One stand's units are built once and instanced over every stand,
 * so each part is one draw for the whole track. No real lights: the crowd and terraces keep their faked lamp light.
 */
export function createRoofLights(sites: THREE.Matrix4[], sky: SkyName, quality: Quality) {
  const look = LOOK[sky] ?? LOOK.midday;
  const group = new THREE.Group();
  if (!sites.length) return { group, setQuality: (_: Quality) => {} };
  const roof = roofFrame(),
    level = new THREE.Matrix4().makeRotationZ(-ROOF_SLOPE);
  // Each unit's hinge, upright, and the unit itself leant on it.
  const hinges = SPOTS.map((z) => roof.clone().multiply(new THREE.Matrix4().makeTranslation(ROOF_FRONT, HANG, z)).multiply(level));
  const units = hinges.map((hinge) => hinge.clone().multiply(new THREE.Matrix4().makeRotationZ(TILT)));

  // A yoke from the roof's front beam: a cross bar and two side plates holding the unit at its middle.
  const yoke = placeAll(
    mergeParts([
      new THREE.BoxGeometry(0.08, 0.08, UNIT.width + 0.16).translate(0, 0.36, 0),
      ...[-1, 1].map((side) => new THREE.BoxGeometry(0.06, 0.42, 0.04).translate(0, 0.15, side * (UNIT.width / 2 + 0.04))),
    ]),
    hinges,
  );

  const instanced = (geometry: THREE.BufferGeometry, material: THREE.Material, matrices: THREE.Matrix4[]) => {
    const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
    matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
    // The bounds cover every stand, so culling never drops one at the screen's edge.
    mesh.computeBoundingSphere();
    group.add(mesh);
    return mesh;
  };
  instanced(yoke, steelMaterial(), sites);
  instanced(placeAll(housingGeometry(UNIT), units), housingMaterial(), sites);
  instanced(placeAll(cellGeometry(UNIT), units), cellMaterial(look.led), sites);
  if (!look.led) return { group, setQuality: (_: Quality) => {} };

  // A small soft glow just in front of each unit.
  const front = new THREE.Matrix4().makeTranslation(-UNIT.depth / 2 - 0.15, 0, 0);
  const glows = sites.flatMap((site) => units.map((unit) => site.clone().multiply(unit).multiply(front)));
  const glow = instanced(new THREE.PlaneGeometry(1, 1), glowMaterial(look.glow, 1.4), glows);
  glow.frustumCulled = false;
  glow.renderOrder = 2;

  // A short faint beam out of each unit's face, fading fast along it and at its edges.
  const down = new THREE.Vector3(0, -1, 0),
    dir = new THREE.Vector3(),
    start = new THREE.Vector3(),
    turn = new THREE.Quaternion(),
    one = new THREE.Vector3(1, 1, 1);
  const cones = units.map((unit) => {
    start.set(-UNIT.depth / 2 - 0.02, 0, 0).applyMatrix4(unit);
    dir.set(-1, 0, 0).transformDirection(unit);
    return new THREE.Matrix4().compose(start, turn.setFromUnitVectors(down, dir), one);
  });
  const beamMat = beamMaterial(look.beam, 2.6, [3, 12]);
  const beams = instanced(placeAll(coneGeometry(BEAM.start, BEAM.start + BEAM.length * BEAM.spread, BEAM.length, 16), cones), beamMat, sites);
  beams.renderOrder = 3;

  // The beams are for high quality; the LEDs and glow stay at every level.
  const setQuality = (next: Quality) => {
    beams.visible = next === "high" && look.beam > 0;
  };
  setQuality(quality);
  return { group, setQuality };
}