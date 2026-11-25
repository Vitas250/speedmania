import * as THREE from "three";
import type { Track } from "./track.ts";
import type { Quality } from "./storage.ts";
import { standSites } from "./stands.ts";
import { STAND, STAND_DEPTH, createStandStructure } from "./standStructure.ts";
import { createCrowd } from "./crowd.ts";
import { createFloodlights } from "./floodlights.ts";
import { createRoofLights } from "./roofLights.ts";
import { updateLampPools } from "./lampPools.ts";

/** Standing terraces both sides of the course with their crowds, and the floodlight masts behind them. */
export function createStands(track: Track, quality: Quality, renderer: THREE.WebGLRenderer) {
  const group = new THREE.Group();
  const depth = STAND_DEPTH;
  // Stands line both sides wherever a whole stand fits beside the road.
  const dummy = new THREE.Object3D();
  const sites = standSites(track, STAND.length, depth).map((site) => {
    dummy.position.set(site.x, site.y, site.z);
    dummy.rotation.y = site.heading + (site.side > 0 ? Math.PI : 0);
    dummy.updateMatrix();
    return dummy.matrix.clone();
  });
  // The structure sets the sky's lamp light before the crowd is baked and drawn.
  group.add(createStandStructure(sites, track.def.sky));
  const crowd = createCrowd(sites, quality, renderer);
  group.add(crowd.group);

  // Floodlight masts behind every other stand.
  const masts = sites.filter((_, i) => i % 2 === 0);
  const lights = createFloodlights(track, masts, depth, quality);
  // The small floodlight units under every roof edge.
  const roofLights = createRoofLights(sites, track.def.sky, quality);
  group.add(lights.group, roofLights.group);
  const setQuality = (next: Quality) => {
    crowd.setQuality(next);
    lights.setQuality(next);
    roofLights.setQuality(next);
  };
  // The crowd moves and the nearest floodlight pools go to the road's shaders, a few times a second.
  const update = (camera: THREE.Vector3) => {
    crowd.update(camera);
    updateLampPools(camera);
  };
  return { group, sites, update, setQuality };
}