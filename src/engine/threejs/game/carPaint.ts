import * as THREE from "three";

/** The flake texture's size in pixels, and the flake cell in pixels: seamless, 256 cells across. */
const SIZE = 1024,
  CELL = 4;
/** Metres one flake tile covers on the body: flakes of about 5 mm. */
const FLAKE_TILE = 1.2;
/** Metres one tile of the gentle gloss variation covers. */
const GLOSS_TILE = 7;
/** How far a flake tilts the base layer's normal. */
const FLAKE_TILT = 0.2;

let flakeTexture: THREE.DataTexture | null = null;

/**
 * The shared flake texture, made once: rgb is each flake's tilt (a random direction, 0.5 = flat), a is a soft,
 * seamless noise for slight variation in the clear coat's gloss. Mipmaps average the tilts away with distance,
 * so far off the paint is a smooth, even colour and never shimmers.
 */
function flakes() {
  if (flakeTexture) return flakeTexture;
  let seed = 0x2f6b;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const cells = SIZE / CELL;
  // One flake per cell, jittered inside it, each with its own tilt.
  const centre = new Float32Array(cells * cells * 2),
    tilt = new Float32Array(cells * cells * 3);
  for (let i = 0; i < cells * cells; i++) {
    centre[i * 2] = 0.1 + random() * 0.8;
    centre[i * 2 + 1] = 0.1 + random() * 0.8;
    // Most flakes lie almost flat; a few stand at a steeper angle and catch the light as sparkles.
    const z = random() * 2 - 1,
      a = random() * Math.PI * 2,
      r = Math.sqrt(1 - z * z),
      size = random() < 0.25 ? 0.75 + random() * 0.25 : 0.2 + random() * 0.4;
    tilt.set([Math.cos(a) * r * size, Math.sin(a) * r * size, z * size], i * 3);
  }
  // Soft gloss variation: periodic value noise, two octaves, seamless over the tile.
  const lattice = (period: number) => Float32Array.from({ length: period * period }, random);
  const octaves: Array<[number, Float32Array, number]> = [
    [6, lattice(6), 0.65],
    [14, lattice(14), 0.35],
  ];
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const noise = (x: number, y: number) => {
    let sum = 0;
    for (const [period, grid, weight] of octaves) {
      const fx = (x / SIZE) * period,
        fy = (y / SIZE) * period,
        ix = Math.floor(fx),
        iy = Math.floor(fy),
        u = smooth(fx - ix),
        v = smooth(fy - iy);
      const at = (cx: number, cy: number) => grid[(cy % period) * period + (cx % period)];
      sum += weight * ((at(ix, iy) * (1 - u) + at(ix + 1, iy) * u) * (1 - v) + (at(ix, iy + 1) * (1 - u) + at(ix + 1, iy + 1) * u) * v);
    }
    return sum;
  };
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    const cy = Math.floor(y / CELL),
      py = (y + 0.5) / CELL;
    for (let x = 0; x < SIZE; x++) {
      const cx = Math.floor(x / CELL),
        px = (x + 0.5) / CELL;
      // The nearest flake centre among the 3x3 cells round this one, wrapping at the edges.
      let best = 1e9,
        flake = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx,
            ny = cy + dy,
            k = ((ny + cells) % cells) * cells + ((nx + cells) % cells);
          const ex = nx + centre[k * 2] - px,
            ey = ny + centre[k * 2 + 1] - py,
            d = ex * ex + ey * ey;
          if (d < best) (best = d), (flake = k);
        }
      const o = (y * SIZE + x) * 4;
      data[o] = 128 + tilt[flake * 3] * 127;
      data[o + 1] = 128 + tilt[flake * 3 + 1] * 127;
      data[o + 2] = 128 + tilt[flake * 3 + 2] * 127;
      data[o + 3] = noise(x, y) * 255;
    }
  }
  const texture = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return (flakeTexture = texture);
}

/**
 * Turns a glossy paint into metallic paint under its clear coat:
 * - fine flakes from the shared texture, laid on the body from three sides (it has no tiling UVs), tilt the base
 *   layer's normal and polish it a touch, so they sparkle in the highlights and toward the sun;
 *   the clear coat keeps the smooth normal, so its sharp sky reflections stay over the flake;
 * - the colour flops a little: richer face-on, deeper on panels turning away;
 * - the clear coat's gloss varies very slightly over the body.
 * It reads the paint from the material's own colour and texture, so it works with every paint.
 */
export function metallicPaint(material: THREE.MeshPhysicalMaterial) {
  const texture = flakes();
  material.onBeforeCompile = (shader, renderer) => {
    texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
    shader.uniforms.uFlake = { value: texture };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vFlakePos, vFlakeNormal;\nvarying mat3 vFlakeBasis;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvFlakePos = transformed;\nvFlakeNormal = objectNormal;\nvFlakeBasis = normalMatrix;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vFlakePos, vFlakeNormal;
varying mat3 vFlakeBasis;
uniform sampler2D uFlake;
vec4 flakeSample(vec3 p, vec3 w, float scale) {
  return texture2D(uFlake, p.zy * scale) * w.x + texture2D(uFlake, p.xz * scale) * w.y + texture2D(uFlake, p.xy * scale) * w.z;
}`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
vec3 flakeW = pow(abs(normalize(vFlakeNormal)), vec3(4.0));
flakeW /= flakeW.x + flakeW.y + flakeW.z;
vec3 flakeTilt = flakeSample(vFlakePos, flakeW, ${(1 / FLAKE_TILE).toFixed(4)}).rgb * 2.0 - 1.0;
float flakeGloss = flakeSample(vFlakePos, flakeW, ${(1 / GLOSS_TILE).toFixed(4)}).a;
// Steeper flakes are a touch more polished, so they glint.
roughnessFactor *= 1.0 - 0.45 * smoothstep(0.35, 0.85, length(flakeTilt));`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
{
  float facing = saturate(dot(normal, normalize(vViewPosition)));
  diffuseColor.rgb *= mix(0.8, 1.06, facing);
  vec3 tilt = vFlakeBasis * flakeTilt;
  tilt -= normal * dot(normal, tilt);
  normal = normalize(normal + tilt * ${FLAKE_TILT.toFixed(2)});
}`,
      )
      .replace(
        "#include <lights_physical_fragment>",
        `#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
material.clearcoatRoughness = clamp(material.clearcoatRoughness + (flakeGloss - 0.5) * 0.05, 0.02, 1.0);
#endif`,
      );
  };
  material.customProgramCacheKey = () => "sm-metallic-paint-v2";
  return material;
}