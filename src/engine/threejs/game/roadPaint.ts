import * as THREE from "three";
import { ASPHALT_TILE, asphaltTexture } from "./asphaltTexture.ts";
import { ROAD_VERTEX, roadBump } from "./asphalt.ts";
import { addLampPools } from "./lampPools.ts";

/** Share of the stone tile that is binder between the stones (its G channel at 148, stones at 110-125). */
const BINDER_SHARE = 0.456;
/** How much darker the paint sinks into the gaps than it lies on the stone tops. */
const GAP_DEPTH = 0.12;

/**
 * Road paint: a thin coat over the asphalt's own stone layer, on the road's coordinates, so the stones run on unbroken
 * across every strip edge. The gaps between the stones read darker, where the paint sinks in, and the stone tops a touch
 * lighter; the colour stays the strip's own on average, at every distance. The relief is the stones', half as strong.
 * Geometry needs the `aRoad` attribute (see roadSweep).
 */
export function createRoadPaint(params: THREE.MeshStandardMaterialParameters, pools = true) {
  const grainMap = asphaltTexture();
  // A little smoother than the asphalt.
  const material = new THREE.MeshStandardMaterial({ metalness: 0, ...params, roughness: 0.65 });
  material.onBeforeCompile = (shader) => {
    ROAD_VERTEX(shader);
    shader.uniforms.uAsphalt = { value: grainMap };
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vRoad;\nuniform sampler2D uAsphalt;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
vec4 paintTex = texture2D(uAsphalt, vRoad * ${(1 / ASPHALT_TILE).toFixed(4)});
// 1 in the binder, 0 on a stone: linear in the texture, so its filtered average stays the binder's share far off.
float paintGap = clamp((paintTex.g - 0.494) / 0.0863, 0.0, 1.0);
diffuseColor.rgb *= 1.0 + ${GAP_DEPTH.toFixed(3)} * (${BINDER_SHARE.toFixed(3)} - paintGap);`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        "#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + (paintGap - 0.5) * 0.08, 0.6, 0.7);",
      )
      // Half the asphalt's stone relief (its BASE_BUMP), so the coat follows the stones but a little smoother.
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${roadBump("(paintTex.ba - 0.5) * 0.375")}`);
    if (pools) addLampPools(shader);
  };
  material.customProgramCacheKey = () => `speedmania-road-paint-${params.vertexColors ? "v" : "c"}${pools ? "p" : ""}`;
  return material;
}