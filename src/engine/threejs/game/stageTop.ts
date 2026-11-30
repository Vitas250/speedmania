import * as THREE from "three";
import { LIGHT_TEAL } from "./palette.ts";
import { grainTexture } from "./standMetal.ts";

/** The turntable's top design, in metres from its centre (top radius 3.3): one thin ring near the rim. (It had ticks out to the rim.) */
const RING = 2.86,
  LINE = 0.011;
/** The design's teal. */
const TEAL = new THREE.Color(LIGHT_TEAL),
  STRENGTH = 0.95;

/** The grain, sized to the stand: about 4 mm per texel, whatever the part's texture coordinates span. */
function grain(repeatX: number, repeatY: number) {
  const map = grainTexture().clone();
  map.repeat.set(repeatX, repeatY);
  map.needsUpdate = true;
  return map;
}

/** Finely grained dark blue metal: the stand's sides. */
export function stageSideMaterial(color: number, circumference: number, height: number) {
  const map = grain(Math.round(circumference / 1.05), height / 1.05);
  return new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.3, roughnessMap: map, bumpMap: map, bumpScale: 0.025 });
}

/**
 * The stand's top: the same grained metal, with the ring drawn exactly per pixel, so their edges are clean
 * at any distance and screen size, with no glow round them. A line thinner than a pixel is drawn a pixel wide and
 * dimmed to match, so it never flickers.
 */
export function stageTopMaterial(color: number, diameter: number) {
  const map = grain(Math.round(diameter / 1.05), Math.round(diameter / 1.05));
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.3, metalness: 0.3, roughnessMap: map, bumpMap: map, bumpScale: 0.025 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.designColor = { value: TEAL.clone().multiplyScalar(STRENGTH) };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vDesign;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvDesign = position.xz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vDesign;\nuniform vec3 designColor;")
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        {
          float r = length(vDesign);
          // The ring is measured by the screen size of a pixel across it, and edged over one pixel.
          vec2 dir = r > 1e-4 ? vDesign / r : vec2(1.0, 0.0);
          vec2 dx = dFdx(vDesign), dy = dFdy(vDesign);
          float pxR = max(abs(dot(dx, dir)) + abs(dot(dy, dir)), 1e-5);
          // A line thinner than a pixel is drawn a pixel wide and dimmed to match.
          float wR = max(${LINE.toFixed(4)}, pxR);
          float dRing = abs(r - ${RING.toFixed(4)});
          float ring = (1.0 - smoothstep(wR * 0.5 - pxR * 0.5, wR * 0.5 + pxR * 0.5, dRing)) * ${LINE.toFixed(4)} / wR;
          totalEmissiveRadiance += designColor * ring;
        }`,
      );
  };
  return material;
}