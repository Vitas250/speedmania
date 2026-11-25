import * as THREE from "three";
import type { Track } from "./track.ts";
import type { GrassLevel } from "./storage.ts";
import { GRASS_MID, GRASS_ROOT, GRASS_SHADE, GRASS_TIP } from "./grassTexture.ts";
import { buildGrassMask, type GrassClear } from "./grassMask.ts";
import { addGroundHaze } from "./groundHaze.ts";
import { addLampPools } from "./lampPools.ts";

/** Where the ground lies; the blades stand on it. */
export const GROUND_Y = -0.6;

/** [pattern size m, blades, fade in from, to, fade out from, to, blade width m, height scale] */
type Band = [number, number, number, number, number, number, number, number];
/** The last band never fades out: the field's shrink ends it. */
const ON = 1e6;

/**
 * Bands of blades round the camera, each a fixed pattern that wraps round it (beyond where it shows), so the blades
 * stay put in the world as the camera moves and nothing is rebuilt. Each band grows in as the one before shrinks away,
 * so the field gets sparser, with wider blades, further out. Over the last 50 m of the range the blades shrink until
 * they lie flat in the ground's texture, so there is no edge. Each pattern is at least twice as wide as its band reaches.
 */
const LEVELS: Record<Exclude<GrassLevel, "low">, { range: number; bands: Band[] }> = {
  high: {
    range: 150,
    bands: [
      [44, 50000, -2, -1, 14, 20, 0.035, 1],
      [100, 44000, 14, 20, 36, 44, 0.06, 1.05],
      [150, 38000, 36, 44, 62, 70, 0.1, 1.1],
      [230, 40000, 62, 70, 102, 110, 0.16, 1.12],
      [330, 44000, 102, 110, ON, ON, 0.24, 1.14],
    ],
  },
  medium: {
    range: 80,
    bands: [
      [44, 30000, -2, -1, 14, 20, 0.045, 1],
      [100, 26000, 14, 20, 36, 44, 0.075, 1.05],
      [180, 34000, 36, 44, ON, ON, 0.13, 1.1],
    ],
  },
};
/** Blades drawn at each level. */
export const GRASS_BLADES = Object.fromEntries(Object.entries(LEVELS).map(([level, { bands }]) => [level, bands.reduce((sum, band) => sum + band[1], 0)]));
/** Where the blades start shrinking: this far short of the range's end. */
const SHRINK = 50;

const VERTEX = /* glsl */ `
#include <begin_vertex>
{
  float size = aBand.x;
  vec2 rel = mod(aSpot.xy - cameraPosition.xz + 0.5 * size, size) - 0.5 * size;
  vec2 spot = cameraPosition.xz + rel;
  float dist = length(rel);
  float show = smoothstep(aBand.y, aBand.z, dist) * (1.0 - smoothstep(aFade.x, aFade.y, dist));
  // None on the track, by its walls or under the stands and structures.
  vec2 maskUv = (spot - uMaskMin) / uMaskSize;
  show *= smoothstep(0.6, 0.35, texture2D(uMask, maskUv).r);
  float h = (0.3 + 0.45 * aSpot.z) * aFade.z * show * (1.0 - smoothstep(uRange.x, uRange.y, dist));
  float t = position.y;
  vec2 across = vec2(cos(aSpot.w), sin(aSpot.w)), lean = vec2(-across.y, across.x);
  // Each blade curves over a little; the wind sways it, in slow waves rolling across the field.
  float wave = sin(uTime * 1.1 + dot(spot, vec2(0.09, 0.05))) * 0.6 + sin(uTime * 1.9 + dot(spot, vec2(-0.04, 0.12)) + aSpot.z * 6.28) * 0.3;
  vec2 bend = (lean * (0.12 + 0.3 * fract(aSpot.z * 7.31)) + vec2(0.8, 0.45) * wave * 0.16) * h * t * t;
  float width = aBand.w * (0.7 + 0.6 * fract(aSpot.z * 13.7)) * step(0.005, h) * (1.0 - t * 0.85);
  transformed = vec3(spot.x + across.x * position.x * width + bend.x, ${GROUND_Y.toFixed(2)} + t * h, spot.y + across.y * position.x * width + bend.y);
  vGrassT = t;
  vGrassShade = fract(aSpot.z * 31.7);
}`;

/**
 * Real blades of grass round the camera, over the ground's texture: one instanced draw, positioned entirely on the GPU.
 * They take the sky's light and the car's shadow but cast none, and every track keeps its own mask of where nothing grows.
 */
export function createGrassField() {
  const blade = new THREE.InstancedBufferGeometry();
  // A thin blade: four rows narrowing to a point; x across (-0.5..0.5 of its width), y up (0..1 of its height).
  const rows = [0, 0.3, 0.6, 0.85];
  const position = rows.flatMap((y) => [-0.5, y, 0, 0.5, y, 0]).concat([0, 1, 0]);
  blade.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  blade.setAttribute("normal", new THREE.Float32BufferAttribute(position.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  blade.setIndex([0, 1, 3, 0, 3, 2, 2, 3, 5, 2, 5, 4, 4, 5, 7, 4, 7, 6, 6, 7, 8]);

  const uniforms = {
    uTime: { value: 0 },
    uRange: { value: new THREE.Vector2(100, 150) },
    uMask: { value: null as THREE.Texture | null },
    uMaskMin: { value: new THREE.Vector2() },
    uMaskSize: { value: new THREE.Vector2(1, 1) },
    uRoot: { value: GRASS_ROOT.clone() },
    uMid: { value: GRASS_MID.clone() },
    uTip: { value: GRASS_TIP.clone() },
  };
  const material = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
attribute vec4 aSpot, aBand, aFade;
uniform float uTime;
uniform vec2 uRange;
uniform sampler2D uMask;
uniform vec2 uMaskMin, uMaskSize;
varying float vGrassT, vGrassShade;`,
      )
      // Lit as the ground is, from straight up, so the blades melt into its texture.
      .replace("#include <beginnormal_vertex>", "vec3 objectNormal = vec3(0.0, 1.0, 0.0);")
      .replace("#include <begin_vertex>", VERTEX);
    addGroundHaze(shader);
    addLampPools(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 uRoot, uMid, uTip;\nvarying float vGrassT, vGrassShade;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
diffuseColor.rgb = (vGrassT < 0.5 ? mix(uRoot, uMid, vGrassT * 2.0) : mix(uMid, uTip, (vGrassT - 0.5) * 2.0 * vGrassShade)) * (0.82 + 0.36 * vGrassShade);`,
      );
  };
  material.customProgramCacheKey = () => "speedmania-grass-blades";
  const mesh = new THREE.Mesh(blade, material);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  const start = performance.now();
  mesh.onBeforeRender = () => {
    uniforms.uTime.value = (performance.now() - start) / 1000;
  };

  let level: GrassLevel | null = null;
  return {
    mesh,
    /** Lays out the blades for a grass level; low has none. */
    setLevel(next: GrassLevel) {
      if (next === level) return;
      level = next;
      if (next === "low") return;
      const { range, bands } = LEVELS[next];
      uniforms.uRange.value.set(range - SHRINK, range);
      const total = GRASS_BLADES[next];
      const spots = new Float32Array(total * 4),
        sizes = new Float32Array(total * 4),
        fades = new Float32Array(total * 4);
      let seed = 0x6a55,
        i = 0;
      const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      for (const [size, count, in0, in1, out0, out1, width, height] of bands)
        for (let k = 0; k < count; k++, i++) {
          spots.set([random() * size, random() * size, random(), random() * Math.PI * 2], i * 4);
          sizes.set([size, in0, in1, width], i * 4);
          fades.set([out0, out1, height, 0], i * 4);
        }
      // The old buffers leave the GPU; the new ones go up on the next frame.
      blade.dispose();
      blade.setAttribute("aSpot", new THREE.InstancedBufferAttribute(spots, 4));
      blade.setAttribute("aBand", new THREE.InstancedBufferAttribute(sizes, 4));
      blade.setAttribute("aFade", new THREE.InstancedBufferAttribute(fades, 4));
      blade.instanceCount = total;
    },
    /** Takes the track's sky shade and its mask of where nothing grows. */
    setTrack(track: Track, clear: GrassClear) {
      const shade = GRASS_SHADE[track.def.sky] ?? 1;
      uniforms.uRoot.value.copy(GRASS_ROOT).multiplyScalar(shade);
      uniforms.uMid.value.copy(GRASS_MID).multiplyScalar(shade);
      uniforms.uTip.value.copy(GRASS_TIP).multiplyScalar(shade);
      const mask = buildGrassMask(track, clear);
      uniforms.uMask.value?.dispose();
      uniforms.uMask.value = mask.texture;
      uniforms.uMaskMin.value.copy(mask.min);
      uniforms.uMaskSize.value.copy(mask.size);
    },
    dispose() {
      blade.dispose();
      material.dispose();
      uniforms.uMask.value?.dispose();
    },
  };
}