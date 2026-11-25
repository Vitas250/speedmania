import * as THREE from "three";
import { ASPHALT_TILE, asphaltTexture } from "./asphaltTexture.ts";
import { PATCH_SLOPE_PACK, PATCH_UNTURN, PATCH_UV, asphaltPatchTexture } from "./asphaltPatches.ts";
import { addLampPools } from "./lampPools.ts";

/** Metres of road the fine detail copy of the grain tile covers. */
const DETAIL_TILE = 0.8;
/** How strongly the stones of the base tile and of the detail copy tilt the surface: low, so the road still reads flat. */
const BASE_BUMP = 0.75,
  DETAIL_BUMP = 0.45;
/** How far the stones' tone spreads round the road colour: above 1 for a contrastier surface at mid distance. */
const STONE_CONTRAST = 1.25;

/** Road coordinates in metres, passed from the vertex shader, and value noise over them. */
export const ROAD_VERTEX = (shader: THREE.WebGLProgramParametersWithUniforms) => {
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nattribute vec2 aRoad;\nvarying vec2 vRoad;")
    .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRoad = aRoad;");
};
export const ROAD_NOISE = `varying vec2 vRoad;
float roadHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float roadNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(roadHash(i), roadHash(i + vec2(1.0, 0.0)), u.x), mix(roadHash(i + vec2(0.0, 1.0)), roadHash(i + vec2(1.0, 1.0)), u.x), u.y);
}`;

/** Tilts the normal by a slope over the road's metres (a GLSL vec2 expression), so the stones' relief catches the light. */
export const roadBump = (slope: string) => `{
  vec2 roadSlope = ${slope};
  vec2 dHdxy = vec2(dot(roadSlope, dFdx(vRoad)), dot(roadSlope, dFdy(vRoad)));
  vec3 sigmaX = dFdx(-vViewPosition), sigmaY = dFdy(-vViewPosition);
  vec3 r1 = cross(sigmaY, normal), r2 = cross(normal, sigmaX);
  float det = dot(sigmaX, r1) * faceDirection;
  normal = normalize(abs(det) * normal - sign(det) * (dHdxy.x * r1 + dHdxy.y * r2));
}`;

/**
 * Matte dark asphalt with a fine, contrasty grain and soft patches a few metres across. A shared, mipmapped aggregate tile (see asphaltTexture) runs on the road's own coordinates
 * in metres, so the grain is the same size on straights, curves, ramps and loops; a finer, turned copy adds detail
 * up close and fades out with distance. Soft 30-60 m tone shifts hide the tiling, and faint streaks run along the road. The stones tilt the normal and the clear coat a little,
 * so the sky's reflection breaks up softly on them. No bands repeat along or across the road.
 */
export function createAsphaltMaterial(envMap: THREE.Texture) {
  const grainMap = asphaltTexture();
  const material = new THREE.MeshPhysicalMaterial({
    color: 0x2a2c30,
    roughness: 0.64,
    metalness: 0,
    clearcoat: 0.2,
    clearcoatRoughness: 0.45,
    envMap,
    envMapIntensity: 0.8,
  });
  material.onBeforeCompile = (shader) => {
    ROAD_VERTEX(shader);
    shader.uniforms.uAsphalt = { value: grainMap };
    shader.uniforms.uPatches = { value: asphaltPatchTexture() };
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
${ROAD_NOISE}
uniform sampler2D uAsphalt;
uniform sampler2D uPatches;
// The detail copy is turned, so its rows never line up with the base tile's.
const mat2 ROAD_TURN = mat2(0.766, 0.643, -0.643, 0.766);`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
// Metres a pixel covers here: the fine detail fades out before it could shimmer.
float roadSpan = length(fwidth(vRoad));
float roadNear = 1.0 - smoothstep(0.0015, 0.006, roadSpan);
vec4 roadTex = texture2D(uAsphalt, vRoad * ${(1 / ASPHALT_TILE).toFixed(4)});
vec4 roadFine = texture2D(uAsphalt, ROAD_TURN * vRoad * ${(1 / DETAIL_TILE).toFixed(4)});
// Soft, wide shifts of tone every 30-60 m, so the tile never shows.
float roadLarge = (roadNoise(vRoad * vec2(0.025, 0.018)) - 0.5) * 0.7 + (roadNoise(vRoad * vec2(0.055, 0.035) + 31.0) - 0.5) * 0.3;
// Softer patches a few metres across, slightly lighter or darker, turned so they never line up with the road.
float roadPatch = (roadNoise(ROAD_TURN * vRoad * 0.22 + 13.0) - 0.5) * 0.65 + (roadNoise(ROAD_TURN * vRoad * 0.5 + 57.0) - 0.5) * 0.35;
// Faint long streaks along the road.
float roadStreak = (roadNoise(vec2(vRoad.x * 4.0, vRoad.y * 0.03) + 7.0) - 0.5) * (1.0 - smoothstep(0.01, 0.05, roadSpan));
// The medium layer: binder patches and stone clusters 10-40 cm across, on a 7.3 m tile turned off the stones'.
vec4 roadMed = texture2D(uPatches, ${PATCH_UV});
float roadStones = max(0.12, 1.0 + (roadTex.r * 2.0 - 1.0) * ${STONE_CONTRAST.toFixed(2)});
float roadTone = roadStones * mix(1.0, roadFine.r * 2.0, 0.4 * roadNear) * (1.0 + (roadMed.r - 0.5));
diffuseColor.rgb *= roadTone * (1.0 + roadLarge * 0.12 + roadPatch * 0.14 + roadStreak * 0.05);`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor + (roadTex.g - 0.5) + (roadFine.g - 0.5) * 0.5 * roadNear + (roadMed.g - 0.5) + roadLarge * 0.06, 0.3, 1.0);`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
${roadBump(`(roadTex.ba - 0.5) * ${BASE_BUMP.toFixed(3)} + ((roadFine.ba - 0.5) * ROAD_TURN) * ${DETAIL_BUMP.toFixed(3)} * roadNear + ((roadMed.ba - 0.5) * ${PATCH_UNTURN}) * ${(1 / PATCH_SLOPE_PACK).toFixed(3)}`)}`,
      )
      .replace(
        "#include <clearcoat_normal_fragment_maps>",
        // The clear coat follows the stones partly, so the sky's reflection breaks up softly on them.
        "#include <clearcoat_normal_fragment_maps>\nclearcoatNormal = normalize(mix(clearcoatNormal, normal, 0.5));",
      )
      .replace(
        "#include <lights_physical_fragment>",
        `#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
material.clearcoatRoughness = clamp(material.clearcoatRoughness + (roadTex.g - 0.5) * 0.6, 0.05, 1.0);
#endif`,
      );
  };
  const grain = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    grain(shader, renderer);
    reflectionsOnly(shader);
    addLampPools(shader);
  };
  material.customProgramCacheKey = () => "speedmania-asphalt";
  return material;
}

/** The environment map adds only reflections, no extra fill light, so the sun and sky light the surface as before. */
export function reflectionsOnly(shader: THREE.WebGLProgramParametersWithUniforms) {
  shader.fragmentShader = shader.fragmentShader.replace("#include <lights_fragment_maps>", "#include <lights_fragment_maps>\niblIrradiance = vec3(0.0);");
}

/** Makes a material's environment map reflect only. */
export function reflective<T extends THREE.Material>(material: T) {
  material.onBeforeCompile = reflectionsOnly;
  material.customProgramCacheKey = () => "speedmania-reflective";
  return material;
}