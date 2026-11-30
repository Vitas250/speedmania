import * as THREE from "three";
import { DEEPER_TEAL, ICE, TEAL, css } from "./palette.ts";
import { ROAD_NOISE, ROAD_VERTEX, reflectionsOnly } from "./asphalt.ts";
import { addLampPools } from "./lampPools.ts";

/** Texels per side of the ice tile, and the metres of road it covers (about 4 mm a texel). */
const SIZE = 2048;
const TILE = 8;
/** Metres of road one repeat of the diagonal waves covers: 2.5 tiles, so the waves are big and spread out. */
const WAVE_TILE = 20;

let cached: THREE.CanvasTexture | null = null;

/**
 * One seamless tile of skating-rink ice, painted once and shared: light teal, with soft cloudy frost, a few faint curved
 * skate scratches, fine specks and an all-over grain. (The diagonal waves are drawn over it in the material, larger.) Every stroke is drawn
 * again across each edge it crosses, so the tile repeats with no seam.
 */
function iceTexture() {
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const c = canvas.getContext("2d")!;
  let seed = 0x1ce5eed;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  /** Draws `stroke` at its place and again shifted by a tile wherever it could cross an edge. */
  const wrapped = (stroke: (dx: number, dy: number) => void) => {
    for (const dx of [-SIZE, 0, SIZE]) for (const dy of [-SIZE, 0, SIZE]) stroke(dx, dy);
  };
  const blob = (color: number, alpha: number, x: number, y: number, rx: number, ry: number) =>
    wrapped((dx, dy) => {
      c.save();
      c.translate(x + dx, y + dy);
      c.scale(1, ry / rx);
      const g = c.createRadialGradient(0, 0, 0, 0, 0, rx);
      g.addColorStop(0, css(color, alpha));
      g.addColorStop(1, css(color, 0));
      c.fillStyle = g;
      c.fillRect(-rx, -rx, rx * 2, rx * 2);
      c.restore();
    });

  c.fillStyle = css(ICE);
  c.fillRect(0, 0, SIZE, SIZE);
  // Milky frost over it.
  for (let i = 0; i < 40; i++) blob(0xffffff, 0.06 + random() * 0.12, random() * SIZE, random() * SIZE, 60 + random() * 300, 40 + random() * 200);


  // Skate scratches: fewer and gentler, thin and faint, mostly along the road (the tile's height).
  c.lineCap = "round";
  for (let i = 0; i < 140; i++) {
    const x = random() * SIZE,
      y = random() * SIZE,
      angle = Math.PI / 2 + (random() - 0.5) * 2.4,
      length = 120 + random() * 900,
      bend = (random() - 0.5) * 0.9;
    const ex = x + Math.cos(angle) * length,
      ey = y + Math.sin(angle) * length;
    const mx = (x + ex) / 2 - Math.sin(angle) * length * bend * 0.5,
      my = (y + ey) / 2 + Math.cos(angle) * length * bend * 0.5;
    c.strokeStyle = css(0xffffff, 0.12 + random() * 0.16);
    c.lineWidth = 0.8 + random() * 0.8;
    wrapped((dx, dy) => {
      c.beginPath();
      c.moveTo(x + dx, y + dy);
      c.quadraticCurveTo(mx + dx, my + dy, ex + dx, ey + dy);
      c.stroke();
    });
  }
  // Fine specks of frost and chipped ice.
  for (let i = 0; i < 2600; i++) {
    const x = random() * SIZE,
      y = random() * SIZE,
      r = 0.6 + random() * 1.8;
    c.fillStyle = css(0xffffff, 0.2 + random() * 0.4);
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  }

  // Grain: every texel a little lighter or darker, over small clumps a few texels across, like frozen crystals.
  const grain = c.getImageData(0, 0, SIZE, SIZE),
    g = grain.data;
  const CLUMP = 4,
    clumps = SIZE / CLUMP,
    clump = new Float32Array(clumps * clumps).map(() => random() * 2 - 1);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      const shade = 1 + (random() * 2 - 1) * 0.05 + clump[((y / CLUMP) | 0) * clumps + ((x / CLUMP) | 0)] * 0.035;
      g[i] = Math.min(255, g[i] * shade);
      g[i + 1] = Math.min(255, g[i + 1] * shade);
      g[i + 2] = Math.min(255, g[i + 2] * shade);
    }
  }
  c.putImageData(grain, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 16;
  cached = texture;
  return texture;
}

/**
 * The No-Grip ice: glossy, the painted ice tile on the road's own metres (the geometry's `aRoad`), blended with a
 * rescaled copy of itself over a slow noise, so no repeat shows down a long patch. Lit as the road is.
 */
export function createIceMaterial(envMap: THREE.Texture, params: THREE.MeshStandardMaterialParameters) {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, metalness: 0, envMap, envMapIntensity: 0.3, ...params });
  material.onBeforeCompile = (shader) => {
    ROAD_VERTEX(shader);
    shader.uniforms.uIce = { value: iceTexture() };
    shader.uniforms.uTeal = { value: new THREE.Color(TEAL) };
    shader.uniforms.uDeepTeal = { value: new THREE.Color(DEEPER_TEAL) };
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${ROAD_NOISE}\nuniform sampler2D uIce;\nuniform vec3 uTeal;\nuniform vec3 uDeepTeal;`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
{
  vec2 iceUv = vRoad / ${TILE.toFixed(1)};
  vec4 iceA = texture2D(uIce, iceUv);
  // Not turned, so the scratches keep running along the road.
  vec4 iceB = texture2D(uIce, iceUv * 0.73 + vec2(0.37, 0.61));
  diffuseColor.rgb *= mix(iceA.rgb, iceB.rgb, smoothstep(0.3, 0.7, roadNoise(vRoad * 0.12)));
  // Clearer, deeper ice in soft diagonal waves: sines across the road at a slant, bent together by a slow wobble like
  // ripples, each crest a soft ridge of Teal or Deeper Teal.
  vec2 w = vRoad / ${WAVE_TILE.toFixed(1)};
  float bend = 0.6 * sin(6.2831853 * (w.x + 2.0 * w.y) + 1.3) + 0.35 * sin(6.2831853 * (3.0 * w.x - w.y) + 0.4);
  float crestA = pow(0.5 + 0.5 * sin(6.2831853 * (3.0 * w.x + 4.0 * w.y) + bend + 1.1), 5.0);
  float crestB = pow(0.5 + 0.5 * sin(6.2831853 * (2.0 * w.x + 3.0 * w.y) + bend + 4.0), 8.0);
  float crestC = pow(0.5 + 0.5 * sin(6.2831853 * (5.0 * w.x + 6.0 * w.y) + bend + 2.6), 6.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, uTeal, crestA * 0.34);
  diffuseColor.rgb = mix(diffuseColor.rgb, uDeepTeal, crestB * 0.22);
  diffuseColor.rgb = mix(diffuseColor.rgb, uTeal, crestC * 0.16);
}`,
      );
    reflectionsOnly(shader);
    addLampPools(shader);
  };
  material.customProgramCacheKey = () => "speedmania-ice-texture";
  return material;
}
