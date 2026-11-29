import * as THREE from "three";
import type { Track } from "./track.ts";
import type { Quality } from "./storage.ts";
import { STAND_DEPTH, STAND_LENGTH, standSites } from "./stands.ts";
import { createFloodlights } from "./floodlights.ts";
import { updateLampPools } from "./lampPools.ts";

/** The floodlight masts along both sides of the course, where the old grandstands stood (every other one). */
export function createStands(track: Track, quality: Quality) {
  const group = new THREE.Group();
  const dummy = new THREE.Object3D();
  const sites = standSites(track, STAND_LENGTH, STAND_DEPTH).map((site) => {
    dummy.position.set(site.x, site.y, site.z);
    dummy.rotation.y = site.heading + (site.side > 0 ? Math.PI : 0);
    dummy.updateMatrix();
    return dummy.matrix.clone();
  });
  const lights = createFloodlights(track, sites.filter((_, i) => i % 2 === 0), STAND_DEPTH, quality);
  group.add(lights.group);
  // The nearest floodlight pools go to the road's shaders, a few times a second.
  const update = (camera: THREE.Vector3) => updateLampPools(camera);
  return { group, update, setQuality: (next: Quality) => lights.setQuality(next) };
}
