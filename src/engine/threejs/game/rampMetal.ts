import * as THREE from "three";
import { ROAD_NOISE, ROAD_VERTEX, reflectionsOnly } from "./asphalt.ts";

/**
 * Black powder-coated steel for the driving surface of ramps and piers: a fine, even orange-peel bump with no direction.
 * The bumps are drawn in the shader from the road's own coordinates in metres, so they never repeat, and they bend the
 * surface normal, so soft satin highlights catch across them. The finest fade out with distance: close up it reads
 * as texture, far off as a smooth dark surface, with no shimmer.
 */
export function createRampMetalMaterial(envMap: THREE.Texture) {
  const material = new THREE.MeshStandardMaterial({
    color: 0x161719,
    metalness: 0.7,
    roughness: 0.55,
    envMap,
    // Low enough that a bright or warm sky leaves it black, set apart from the sunlit asphalt.
    envMapIntensity: 0.4,
  });
  material.onBeforeCompile = (shader) => {
    ROAD_VERTEX(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
${ROAD_NOISE}
// The coat's height in metres at p: fine dense peel over a softer, wider ripple.
float peel(vec2 p, float fine, float mid) {
  return (roadNoise(p * 170.0) - 0.5) * 0.00035 * fine + (roadNoise(p * 55.0 + 9.0) - 0.5) * 0.0007 * mid;
}`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
{
  float span = length(fwidth(vRoad));
  float fine = 1.0 - smoothstep(0.0015, 0.006, span);
  float mid = 1.0 - smoothstep(0.004, 0.02, span);
  if (mid > 0.0) {
    // The peel's slope down and across the road, then carried to the screen to tilt the normal.
    const float e = 0.0015;
    vec2 grad = vec2(peel(vRoad + vec2(e, 0.0), fine, mid) - peel(vRoad - vec2(e, 0.0), fine, mid),
      peel(vRoad + vec2(0.0, e), fine, mid) - peel(vRoad - vec2(0.0, e), fine, mid)) / (2.0 * e);
    vec2 dHdxy = vec2(dot(grad, dFdx(vRoad)), dot(grad, dFdy(vRoad)));
    vec3 sigmaX = dFdx(-vViewPosition), sigmaY = dFdy(-vViewPosition);
    vec3 r1 = cross(sigmaY, normal), r2 = cross(normal, sigmaX);
    float det = dot(sigmaX, r1) * faceDirection;
    normal = normalize(abs(det) * normal - sign(det) * (dHdxy.x * r1 + dHdxy.y * r2));
  }
}`,
      );
    reflectionsOnly(shader);
  };
  material.customProgramCacheKey = () => "speedmania-ramp-peel";
  return material;
}