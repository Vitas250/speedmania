import * as THREE from "three";

/** Texels per side of the asphalt tile, and the metres of road one tile covers. */
export const ASPHALT_SIZE = 2048;
export const ASPHALT_TILE = 5;
/** How far a packed slope (0..1 around 0.5) stretches: stored = 0.5 + slope per texel * SLOPE_PACK. */
export const ASPHALT_SLOPE_PACK = 2;

let cached: THREE.DataTexture | null = null;

/**
 * One seamless tile of fine aggregate, made once and shared by every track's road:
 * R tone (a multiplier of the road colour, stored halved, averaging exactly 1), G roughness offset round 0.5,
 * B and A the surface's slope across and along the road. Stones of mixed sizes sit in a darker, matte binder;
 * a few are light, a few dark, a few glossy. Mipmapped and anisotropically filtered, so it stays crisp at shallow angles
 * and settles into an even tone in the distance.
 */
export function asphaltTexture() {
  if (cached) return cached;
  const N = ASPHALT_SIZE,
    count = N * N;
  const height = new Float32Array(count),
    tone = new Float32Array(count),
    rough = new Float32Array(count);
  let seed = 0x5eed1234;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // The binder between the stones: low, darker and matte.
  for (let i = 0; i < count; i++) {
    height[i] = 0.08 + random() * 0.04;
    tone[i] = 0.42 + random() * 0.08;
    rough[i] = 0.08;
  }
  // Stones: [how many, smallest and largest radius in texels, lowest and highest top]. A texel is about 2.4 mm,
  // so the aggregate runs about 1.5 to 4 cm across, over a fine grit that fills the binder up close.
  const classes: Array<[number, number, number, number, number]> = [
    [7000, 5.5, 8.2, 0.75, 1],
    [17000, 4, 5.5, 0.55, 0.85],
    [38000, 3, 4, 0.4, 0.7],
    [150000, 1, 2, 0.15, 0.35],
  ];
  for (const [stones, r0, r1, h0, h1] of classes) {
    for (let n = 0; n < stones; n++) {
      const cx = random() * N,
        cy = random() * N,
        r = r0 + (r1 - r0) * random() ** 1.5,
        top = h0 + (h1 - h0) * random();
      // Irregular stones: squashed and turned at random.
      const squash = 0.65 + random() * 0.35,
        turn = random() * Math.PI,
        cos = Math.cos(turn),
        sin = Math.sin(turn);
      const kind = random();
      // A crisp mix: many light stones, many dark ones, the rest round the road's own tone.
      const shade = kind < 0.24 ? 1.6 + random() * 0.3 : kind < 0.44 ? 0.32 + random() * 0.18 : 0.8 + random() * 0.45;
      // Polished tops are a little glossier; a few glossy and a few matte specks.
      const gloss = random(),
        finish = gloss < 0.03 ? -0.15 : gloss > 0.97 ? 0.15 : -0.04 + (random() - 0.5) * 0.06;
      const reach = Math.ceil(r);
      for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const px = Math.floor(cx) + dx,
            py = Math.floor(cy) + dy;
          const ox = px + 0.5 - cx,
            oy = py + 0.5 - cy,
            u = ox * cos + oy * sin,
            w = (oy * cos - ox * sin) / squash,
            d2 = (u * u + w * w) / (r * r);
          if (d2 >= 1) continue;
          const h = top * Math.sqrt(1 - d2);
          // The tile wraps, so stones cross its edges seamlessly.
          const i = (((py % N) + N) % N) * N + (((px % N) + N) % N);
          if (h <= height[i]) continue;
          height[i] = h;
          tone[i] = shade;
          rough[i] = finish;
        }
      }
    }
  }
  // The tone averages exactly 1, so the road keeps its colour overall.
  let sum = 0;
  for (let i = 0; i < count; i++) sum += tone[i];
  const scale = count / sum;
  const data = new Uint8Array(count * 4);
  const pack = (value: number) => Math.max(0, Math.min(255, Math.round(value * 255)));
  for (let y = 0; y < N; y++) {
    const up = ((y + 1) % N) * N,
      down = ((y - 1 + N) % N) * N,
      row = y * N;
    for (let x = 0; x < N; x++) {
      const i = row + x;
      const slopeX = (height[row + ((x + 1) % N)] - height[row + ((x - 1 + N) % N)]) / 2,
        slopeY = (height[up + x] - height[down + x]) / 2;
      data[i * 4] = pack((tone[i] * scale) / 2);
      data[i * 4 + 1] = pack(0.5 + rough[i]);
      data[i * 4 + 2] = pack(0.5 + slopeX * ASPHALT_SLOPE_PACK);
      data[i * 4 + 3] = pack(0.5 + slopeY * ASPHALT_SLOPE_PACK);
    }
  }
  cached = roadDataTexture(data, N);
  return cached;
}

/** A seamless, mipmapped, anisotropically filtered data tile on the road's coordinates. */
export function roadDataTexture(data: Uint8Array, N: number) {
  const texture = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  // Three clamps this to the GPU's own maximum.
  texture.anisotropy = 16;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}