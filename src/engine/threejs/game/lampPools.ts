import * as THREE from "three";
import { STAND_LAMP_COLOR } from "./standLight.ts";

/**
 * The pole floodlights' pools of light, worked out per pixel in the road and ground materials: each pool is a soft oval
 * round the spot a lamp is aimed at, stretched along its aim, so it lies on the surface as built (curves, banks, ramps).
 * Only the pools nearest the camera go to the shaders, as a short list refreshed a few times a second. No real lights.
 */
const MAX = 12;
/** Each pool's reach in metres: along the lamp's aim, and across it. */
const ALONG = 12,
  ACROSS = 8;
/** Refreshed this often, or sooner once the camera has moved this far. */
const SORT_MS = 250,
  SORT_METRES = 15;

const uniforms = {
  uPoolCenter: { value: Array.from({ length: MAX }, () => new THREE.Vector3()) },
  uPoolAxis: { value: Array.from({ length: MAX }, () => new THREE.Vector2(1, 0)) },
  uPoolCount: { value: 0 },
  uPoolStrength: { value: 0 },
  uPoolColor: STAND_LAMP_COLOR,
};

let pools: Array<{ center: THREE.Vector3; axis: THREE.Vector2 }> = [];
let sortedAt = -1;
const sortedFrom = new THREE.Vector3();

/** The loaded track's pools and how strongly they light; none by day. */
export function setLampPools(next: typeof pools, strength: number) {
  pools = strength > 0 ? next : [];
  uniforms.uPoolStrength.value = strength;
  uniforms.uPoolCount.value = 0;
  sortedAt = -1;
}

/** Sends the pools nearest the camera to the shaders. */
export function updateLampPools(camera: THREE.Vector3) {
  if (!pools.length) return;
  const now = performance.now();
  if (sortedAt >= 0 && now - sortedAt < SORT_MS && camera.distanceToSquared(sortedFrom) < SORT_METRES ** 2) return;
  sortedAt = now;
  sortedFrom.copy(camera);
  const near = [...pools].sort((a, b) => a.center.distanceToSquared(camera) - b.center.distanceToSquared(camera)).slice(0, MAX);
  near.forEach((pool, i) => {
    uniforms.uPoolCenter.value[i].copy(pool.center);
    uniforms.uPoolAxis.value[i].copy(pool.axis);
  });
  uniforms.uPoolCount.value = near.length;
}

/** Adds the pools to a standard material's lighting: they light its own colour, so texture, lines and reflections stay as they are. */
export function addLampPools(shader: THREE.WebGLProgramParametersWithUniforms) {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nvarying vec3 vPoolWorld;")
    .replace("#include <project_vertex>", "#include <project_vertex>\nvPoolWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
  shader.fragmentShader = shader.fragmentShader
    .replace(
      "#include <common>",
      `#include <common>
varying vec3 vPoolWorld;
uniform vec3 uPoolCenter[${MAX}];
uniform vec2 uPoolAxis[${MAX}];
uniform int uPoolCount;
uniform float uPoolStrength;
uniform vec3 uPoolColor;`,
    )
    .replace(
      "#include <lights_fragment_end>",
      `#include <lights_fragment_end>
if (uPoolCount > 0) {
  float poolLight = 0.0;
  for (int i = 0; i < ${MAX}; i++) {
    if (i >= uPoolCount) break;
    vec3 d = vPoolWorld - uPoolCenter[i];
    vec2 a = uPoolAxis[i];
    float u = dot(d.xz, a) / ${ALONG.toFixed(1)}, v = (d.x * a.y - d.z * a.x) / ${ACROSS.toFixed(1)};
    // A soft oval that fades out to nothing; well above or below its spot (a bridge, the ground under a ramp) it lights nothing.
    poolLight += exp(-2.0 * (u * u + v * v)) * (1.0 - smoothstep(3.0, 8.0, abs(d.y)));
  }
  reflectedLight.directDiffuse += diffuseColor.rgb * uPoolColor * (uPoolStrength * min(poolLight, 1.5));
}`,
    );
}

/** A plain material that takes the pools. */
export function pooled<T extends THREE.Material>(material: T) {
  material.onBeforeCompile = addLampPools;
  material.customProgramCacheKey = () => "speedmania-lamp-pools";
  return material;
}