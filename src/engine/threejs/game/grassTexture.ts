import * as THREE from "three";
import { addGroundHaze } from "./groundHaze.ts";
import { addLampPools } from "./lampPools.ts";

/** Texels per side of the grass tile, and the metres of ground one tile covers. */
const SIZE = 2048;
export const GRASS_TILE = 4;

/** The grass's colours, linear: the dark roots between blades, mid blades and the yellow-green tips. */
export const GRASS_ROOT = new THREE.Color(0x1d3311);
export const GRASS_MID = new THREE.Color(0x3f6424);
export const GRASS_TIP = new THREE.Color(0x8aa646);

/** How bright the grass's own colour is under each sky: the moonlit and dusky fields lie darker, as the ground did. */
export const GRASS_SHADE: Record<string, number> = { night: 0.2, dusk: 0.6 };

/** The blades' own colour, averaged over their height and shades as the blade shader paints them. */
function bladeAverage() {
  const lower = GRASS_ROOT.clone().add(GRASS_MID).multiplyScalar(0.5);
  const upper = GRASS_MID.clone().lerp(GRASS_TIP, 0.265);
  return lower.add(upper).multiplyScalar(0.5);
}
/** The colour the ground must average to: the 3D grass seen from a distance, its blades with the dark gaps between them. */
const GROUND_TARGET = GRASS_ROOT.clone().lerp(bladeAverage(), 0.78);

let cached: { map: THREE.Texture; normalMap: THREE.Texture; match: THREE.Color } | null = null;

/**
 * One seamless tile of dense grass seen from above, made once and shared by every track: layers of short curved
 * blades, dark ones first and lighter, yellow-tipped ones over them, on dark soil. The colour map carries the blades;
 * a second map carries their relief (RGB, the surface's normal) and how matte each spot is (A).
 * Both are mipmapped and anisotropically filtered, so the field stays crisp at a shallow angle and even in the distance.
 */
export function grassTextures() {
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#" + GRASS_ROOT.getHexString(THREE.SRGBColorSpace);
  context.fillRect(0, 0, SIZE, SIZE);
  let seed = 0x9a55;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const colour = new THREE.Color();
  context.lineCap = "round";
  // Layers from the shaded depths of the sward up to the sunlit top blades.
  const layers: Array<[count: number, from: THREE.Color, to: THREE.Color, light: number]> = [
    [26000, GRASS_ROOT, GRASS_MID, 0.75],
    [24000, GRASS_MID, GRASS_MID, 0.95],
    [16000, GRASS_MID, GRASS_TIP, 1.05],
    // A fine, dense layer of short thin blades, dark and light, so the ground reads as thick grass rather than a lawn.
    [70000, GRASS_ROOT, GRASS_MID, 0.8],
    [50000, GRASS_MID, GRASS_TIP, 1],
  ];
  layers.forEach(([count, from, to, light], layer) => {
    const fine = layer >= 3;
    for (let i = 0; i < count; i++) {
      const x = random() * SIZE,
        y = random() * SIZE,
        angle = random() * Math.PI * 2,
        length = fine ? 8 + random() * 16 : 18 + random() * 46,
        bend = (random() - 0.5) * 0.9;
      const ex = x + Math.cos(angle) * length,
        ey = y + Math.sin(angle) * length;
      const cx = (x + ex) / 2 + Math.cos(angle + Math.PI / 2) * bend * length * 0.5,
        cy = (y + ey) / 2 + Math.sin(angle + Math.PI / 2) * bend * length * 0.5;
      colour.copy(from).lerp(to, random()).multiplyScalar(light * (0.82 + random() * 0.36));
      context.strokeStyle = "#" + colour.getHexString(THREE.SRGBColorSpace);
      context.lineWidth = fine ? 1 + random() * 1.2 : 2 + random() * 3;
      // A blade near an edge is drawn again across it, so the tile wraps seamlessly.
      const reach = length + 6;
      for (const ox of x < reach ? [0, SIZE] : x > SIZE - reach ? [0, -SIZE] : [0])
        for (const oy of y < reach ? [0, SIZE] : y > SIZE - reach ? [0, -SIZE] : [0]) {
          context.beginPath();
          context.moveTo(x + ox, y + oy);
          context.quadraticCurveTo(cx + ox, cy + oy, ex + ox, ey + oy);
          context.stroke();
        }
    }
  });
  // Relief from brightness: lighter blades stand higher than the dark depths between them.
  const pixels = context.getImageData(0, 0, SIZE, SIZE).data;
  const height = new Float32Array(SIZE * SIZE);
  const linear = Array.from({ length: 256 }, (_, v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : Math.pow((v / 255 + 0.055) / 1.055, 2.4)));
  let sumR = 0,
    sumG = 0,
    sumB = 0;
  for (let i = 0; i < height.length; i++) {
    height[i] = (pixels[i * 4] * 0.3 + pixels[i * 4 + 1] * 0.59 + pixels[i * 4 + 2] * 0.11) / 255;
    sumR += linear[pixels[i * 4]];
    sumG += linear[pixels[i * 4 + 1]];
    sumB += linear[pixels[i * 4 + 2]];
  }
  // Tints the tile so that, averaged, it is the colour of the 3D grass seen from afar.
  const n = height.length;
  const match = new THREE.Color(GROUND_TARGET.r / (sumR / n), GROUND_TARGET.g / (sumG / n), GROUND_TARGET.b / (sumB / n));
  const relief = new Uint8Array(SIZE * SIZE * 4);
  const STRENGTH = 2.2;
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      const dx = (height[y * SIZE + ((x + 1) % SIZE)] - height[y * SIZE + ((x - 1 + SIZE) % SIZE)]) * STRENGTH,
        dy = (height[((y + 1) % SIZE) * SIZE + x] - height[((y - 1 + SIZE) % SIZE) * SIZE + x]) * STRENGTH;
      const inv = 1 / Math.hypot(dx, dy, 1);
      relief[i * 4] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      relief[i * 4 + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      relief[i * 4 + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      // The depths are the most matte; blade tops a touch less.
      relief[i * 4 + 3] = Math.round((1 - height[i] * 0.6) * 255);
    }
  const finish = (texture: THREE.Texture) => {
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = true;
    // Three clamps this to the GPU's own maximum.
    texture.anisotropy = 16;
    texture.needsUpdate = true;
    return texture;
  };
  const map = finish(new THREE.CanvasTexture(canvas));
  map.colorSpace = THREE.SRGBColorSpace;
  // Rows run the same way in both maps, so the relief lies under the blades it was made from.
  map.flipY = false;
  const normalMap = finish(new THREE.DataTexture(relief, SIZE, SIZE, THREE.RGBAFormat));
  cached = { map, normalMap, match };
  return cached;
}

/** The ground's grass: the shared tile laid in metres across the whole field, with soft 20-50 m patches so it never shows. */
export function createGrassGroundMaterial(size: number, shade: number) {
  const { map, normalMap, match } = grassTextures();
  const material = new THREE.MeshStandardMaterial({ color: match.clone().multiplyScalar(shade), map, normalMap, normalScale: new THREE.Vector2(0.6, 0.6), roughness: 1, metalness: 0 });
  const repeat = size / GRASS_TILE;
  material.onBeforeCompile = (shader) => {
    // One material per track, so the tiling is set on the shader rather than on the shared textures.
    shader.uniforms.uGrassRepeat = { value: repeat };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uGrassRepeat;")
      .replace("#include <uv_vertex>", "#include <uv_vertex>\nvMapUv = uv * uGrassRepeat;\nvNormalMapUv = vMapUv;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
float grassHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float grassNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(grassHash(i), grassHash(i + vec2(1.0, 0.0)), u.x), mix(grassHash(i + vec2(0.0, 1.0)), grassHash(i + 1.0), u.x), u.y);
}`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
{
  // Metres across the field; soft darker and lighter patches every 20-50 m, and smaller clumps of a few metres.
  vec2 m = vMapUv * ${GRASS_TILE.toFixed(1)};
  float patches = (grassNoise(m / 38.0) - 0.5) * 0.6 + (grassNoise(m / 17.0 + 5.3) - 0.5) * 0.3 + (grassNoise(m / 3.7 + 11.1) - 0.5) * 0.25;
  diffuseColor.rgb *= 1.0 + patches * 0.38;
}`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        "#include <roughnessmap_fragment>\nroughnessFactor = mix(0.85, 1.0, texture2D(normalMap, vNormalMapUv).a);",
      );
    addGroundHaze(shader);
    addLampPools(shader);
  };
  material.customProgramCacheKey = () => "speedmania-grass-ground";
  return material;
}