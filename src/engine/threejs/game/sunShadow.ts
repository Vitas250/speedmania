import * as THREE from "three";

/** Half the width of the ground the sun's shadow covers round the car, in metres. */
export const SHADOW_REACH = 18;

const basis = new THREE.Matrix4(),
  across = new THREE.Vector3(),
  up = new THREE.Vector3(),
  origin = new THREE.Vector3(),
  centre = new THREE.Vector3();

/**
 * Centres the sun's shadow on a point, `offset` being where the sun stands from it.
 * The centre moves in whole shadow-map texels across the light, so the shadow's edges do not shimmer as the car drives.
 */
export function aimSun(sun: THREE.DirectionalLight, point: THREE.Vector3, offset: THREE.Vector3) {
  const texel = (2 * SHADOW_REACH) / sun.shadow.mapSize.x;
  // The shadow camera's own axes: it looks from the sun at its target, upright.
  basis.lookAt(offset, origin, sun.shadow.camera.up);
  basis.extractBasis(across, up, centre);
  const u = point.dot(across),
    v = point.dot(up);
  centre
    .copy(point)
    .addScaledVector(across, Math.round(u / texel) * texel - u)
    .addScaledVector(up, Math.round(v / texel) * texel - v);
  sun.target.position.copy(centre);
  sun.position.copy(centre).add(offset);
}