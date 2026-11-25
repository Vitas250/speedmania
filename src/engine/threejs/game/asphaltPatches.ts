import * as THREE from "three";
import { roadDataTexture } from "./asphaltTexture.ts";

/** Texels per side of the medium-detail tile, and the metres of road it covers: not a multiple of the stone tile's 5 m. */
const PATCH_SIZE = 1024;
export const PATCH_TILE = 7.3;
/** Stored slope = 0.5 + tilt (metres per metre) * PATCH_SLOPE_PACK. */
export const PATCH_SLOPE_PACK = 2.5;
/** How high the patches stand over the binder round them, in metres. */
const RELIEF = 0.008;

let cached: THREE.DataTexture | null = null;

/**
 * The asphalt's medium layer, made once and shared: soft, uneven patches of binder and clusters of stones
 * 10 to 40 cm across, up to about 15% lighter or darker. R tone offset round 0.5, G roughness offset round 0.5,
 * B and A the patches' tilt across and along the road. Seamless, warped so it never forms lines.
 */
export function asphaltPatchTexture() {
  if (cached) return cached;
  const N = PATCH_SIZE;
  const hash = (x: number, y: number, salt: number) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(salt, 2246822519);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  // Value noise that repeats every `cells` cells across the tile, so the tile stays seamless.
  const noise = (u: number, v: number, cells: number, salt: number) => {
    const x = u * cells,
      y = v * cells,
      i = Math.floor(x),
      j = Math.floor(y),
      fx = x - i,
      fy = y - j,
      sx = fx * fx * (3 - 2 * fx),
      sy = fy * fy * (3 - 2 * fy);
    const at = (a: number, b: number) => hash(((a % cells) + cells) % cells, ((b % cells) + cells) % cells, salt);
    const top = at(i, j) + (at(i + 1, j) - at(i, j)) * sx,
      bottom = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * sx;
    return (top + (bottom - top) * sy) * 2 - 1;
  };
  const height = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let u = x / N,
        v = y / N;
      // A soft warp bends the patches into irregular blobs.
      u += noise(u, v, 9, 1) * 0.012;
      v += noise(u, v, 9, 2) * 0.012;
      // About 30, 15 and 8 cm features.
      const n = noise(u, v, 24, 3) * 0.55 + noise(u, v, 48, 4) * 0.3 + noise(u, v, 96, 5) * 0.15;
      height[y * N + x] = n;
    }
  }
  const data = new Uint8Array(N * N * 4);
  const pack = (value: number) => Math.max(0, Math.min(255, Math.round(value * 255)));
  const texel = PATCH_TILE / N;
  for (let y = 0; y < N; y++) {
    const row = y * N,
      up = ((y + 1) % N) * N,
      down = ((y - 1 + N) % N) * N;
    for (let x = 0; x < N; x++) {
      const i = row + x,
        n = height[i];
      // Up to about 15% lighter (stone clusters) or darker (binder), with a soft limit.
      const tone = 0.15 * Math.tanh(n * 2.2);
      const tiltX = ((height[row + ((x + 1) % N)] - height[row + ((x - 1 + N) % N)]) / (2 * texel)) * RELIEF,
        tiltY = ((height[up + x] - height[down + x]) / (2 * texel)) * RELIEF;
      data[i * 4] = pack(0.5 + tone);
      // The binder is a little more matte than the stone clusters.
      data[i * 4 + 1] = pack(0.5 - n * 0.05);
      data[i * 4 + 2] = pack(0.5 + tiltX * PATCH_SLOPE_PACK);
      data[i * 4 + 3] = pack(0.5 + tiltY * PATCH_SLOPE_PACK);
    }
  }
  cached = roadDataTexture(data, N);
  return cached;
}

/** GLSL: the medium layer's tile coordinates, turned 23 degrees and offset so it never lines up with the stone tile. */
export const PATCH_UV = `(mat2(0.9205, 0.3907, -0.3907, 0.9205) * vRoad * ${(1 / PATCH_TILE).toFixed(5)} + vec2(0.37, 0.61))`;
/** GLSL: the turn back from the patch tile to the road, for its tilt. */
export const PATCH_UNTURN = "mat2(0.9205, 0.3907, -0.3907, 0.9205)";