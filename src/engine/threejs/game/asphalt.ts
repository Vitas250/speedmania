import * as THREE from "three";
import { addLampPools } from "./lampPools.ts";
import { ROAD, ROAD_LINES } from "./palette.ts";
import { FINE_LINES, FINE_LINES_NORMAL } from "./fineLines.ts";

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

/**
 * The road between the kerbs: a pale surface (palette ROAD) with the turbo pads' fine lines running along it in ROAD_LINES,
 * on the road's own coordinates in metres, so the lines are the same size on straights, curves, ramps and loops and run on
 * unbroken into the pads and the strips painted on the road. Far off, where the lines are finer than a pixel, they settle
 * into their average.
 */
export function createAsphaltMaterial(envMap: THREE.Texture) {
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.6,
    metalness: 0,
    envMap,
    envMapIntensity: 0.6,
  });
  material.onBeforeCompile = (shader) => {
    ROAD_VERTEX(shader);
    shader.uniforms.uRoad = { value: new THREE.Color(ROAD) };
    shader.uniforms.uRoadLines = { value: new THREE.Color(ROAD_LINES) };
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec2 vRoad;\nuniform vec3 uRoad;\nuniform vec3 uRoadLines;\n${FINE_LINES}`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
{
  float fade = fineLineFade(vRoad);
  float rib = fineLine(vRoad.x);
  // The line colour in each groove, the road colour on each crest; their mean far off.
  diffuseColor.rgb = mix(uRoadLines, uRoad, mix(0.5, rib, fade));
  fineH = rib * fade * 0.0025;
}`,
      )
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${FINE_LINES_NORMAL}`);
    reflectionsOnly(shader);
    addLampPools(shader);
  };
  material.customProgramCacheKey = () => "speedmania-road-lines";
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