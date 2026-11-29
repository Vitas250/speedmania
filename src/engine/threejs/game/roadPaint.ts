import * as THREE from "three";
import { ROAD_VERTEX } from "./asphalt.ts";
import { addLampPools } from "./lampPools.ts";
import { FINE_LINES, FINE_LINES_NORMAL, fineLineShade } from "./fineLines.ts";

/**
 * Road paint: the strips laid on the road (side strips, edge lines, dashes, start and finish lines), each one solid colour
 * with the turbo pads' fine lines over it, on the road's coordinates, so the lines run on unbroken across every strip edge.
 * Geometry needs the `aRoad` attribute (see roadSweep).
 */
export function createRoadPaint(params: THREE.MeshStandardMaterialParameters, pools = true) {
  const material = new THREE.MeshStandardMaterial({ metalness: 0, ...params, roughness: 0.65 });
  material.onBeforeCompile = (shader) => {
    ROAD_VERTEX(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec2 vRoad;\n${FINE_LINES}`)
      .replace("#include <color_fragment>", `#include <color_fragment>\n${fineLineShade("vRoad")}`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${FINE_LINES_NORMAL}`);
    if (pools) addLampPools(shader);
  };
  material.customProgramCacheKey = () => `speedmania-road-paint-${params.vertexColors ? "v" : "c"}${pools ? "p" : ""}`;
  return material;
}
