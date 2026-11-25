import * as THREE from "three";
import type { SkyName } from "./track.ts";

/**
 * The stand lamps' light, faked in the shared crowd and stand materials: no real light per lamp. A warm white from
 * above and in front, strongest under each lamp, set by the sky. Every crowd level and the terraces read the same uniforms.
 */
export const STAND_LAMP = { value: 0 };
export const STAND_LAMP_COLOR = { value: new THREE.Color(0xfff0d8) };
/** How strongly the lamps light the stands under each sky. */
const STRENGTH: Record<SkyName, number> = { midday: 0, afternoon: 0, sunset: 0.12, dusk: 0.45, night: 0.75 };
export const setStandLamp = (sky: SkyName) => (STAND_LAMP.value = STRENGTH[sky] ?? 0);

/** Lamps every 4.5 m along the roof's front edge, from -24.75 m. */
const LAMP_STEP = 4.5,
  LAMP_FIRST = -24.75;
/** How much lamp light reaches a spot at `z` along the stand and `x` back from its front: brightest under a lamp, a little less deep inside. */
export function lampReach(x: number, z: number, depth: number) {
  const under = 0.5 + 0.5 * Math.cos((2 * Math.PI * (z - LAMP_FIRST)) / LAMP_STEP);
  return (0.68 + 0.32 * under) * (1 - 0.22 * Math.min(1, Math.max(0, x / depth)));
}
export const LAMP_REACH_GLSL = /* glsl */ `float standLampReach(float x, float z, float depth) {
  float under = 0.5 + 0.5 * cos(6.2831853 * (z - (${LAMP_FIRST.toFixed(2)})) / ${LAMP_STEP.toFixed(2)});
  return (0.68 + 0.32 * under) * (1.0 - 0.22 * clamp(x / depth, 0.0, 1.0));
}`;

/**
 * Adds the lamp light to a standard material's shader. `reach` is a vertex-shader expression for how much light the
 * spot gets; the light comes from the stand's front and above, turned with each instance.
 */
export function addStandLamp(shader: THREE.WebGLProgramParametersWithUniforms, reach: string, vertexHead = "") {
  shader.uniforms.uStandLamp = STAND_LAMP;
  shader.uniforms.uStandLampColor = STAND_LAMP_COLOR;
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", `#include <common>\nvarying vec3 vLampDir;\nvarying float vLampReach;\n${vertexHead}`)
    .replace(
      "#include <project_vertex>",
      `#include <project_vertex>
vLampDir = normalize((viewMatrix * modelMatrix * instanceMatrix * vec4(-0.52, 0.85, 0.0, 0.0)).xyz);
vLampReach = ${reach};`,
    );
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", "#include <common>\nuniform float uStandLamp;\nuniform vec3 uStandLampColor;\nvarying vec3 vLampDir;\nvarying float vLampReach;")
    .replace(
      "#include <lights_fragment_end>",
      `#include <lights_fragment_end>
reflectedLight.directDiffuse += diffuseColor.rgb * uStandLampColor * (uStandLamp * vLampReach * (0.3 + 0.7 * max(dot(normal, vLampDir), 0.0)));`,
    );
}