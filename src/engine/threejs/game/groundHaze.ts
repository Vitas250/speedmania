import type * as THREE from "three";

/**
 * Humid air over the field: a haze on the ground and the grass only, in the fog's own colour, on top of the race fog.
 * None in the first 80 m, about half where the 3D grass ends on high (150 m), all but complete by 250 m, so the flat
 * field behind the blades and the far ground melt into the sky with no line or strip. Built into the material: no extra pass.
 */
export const HAZE_START = 80,
  HAZE_SCALE = 90;

/** Adds the ground haze to a standard material's shaders, in its onBeforeCompile. */
export function addGroundHaze(shader: THREE.WebGLProgramParametersWithUniforms) {
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nvarying vec3 vHazeWorld;")
    // The world position, not a distance: it interpolates exactly across the huge ground plane's few vertices,
    // so each pixel measures its own distance from the camera.
    .replace("#include <fog_vertex>", "#include <fog_vertex>\nvHazeWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", "#include <common>\nvarying vec3 vHazeWorld;")
    .replace(
      "#include <fog_fragment>",
      `#include <fog_fragment>
#ifdef USE_FOG
{
  float hazeK = max(distance(vHazeWorld, cameraPosition) - ${HAZE_START.toFixed(1)}, 0.0) / ${HAZE_SCALE.toFixed(1)};
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, 1.0 - exp(-hazeK * hazeK));
}
#endif`,
    );
}