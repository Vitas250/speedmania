import * as THREE from "three";

/** The grain repeats every this many metres on every stand: 256 texels, so about 4 mm each. */
export const GRAIN_TILE = 1;
const SIZE = 256;

let grain: THREE.DataTexture | null = null;
/**
 * A fine, even metal grain: soft speckle with no direction. Each texel is drawn on its own, so the tile repeats
 * without a seam or a pattern; mipmaps calm it to an even tone from far away.
 */
export function grainTexture() {
  if (grain) return grain;
  const data = new Uint8Array(SIZE * SIZE * 4);
  let seed = 91;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const v = 0.5 + (rand() - 0.5) * 0.8,
        g = Math.round(255 * Math.min(1, Math.max(0, v))),
        i = (y * SIZE + x) * 4;
      // Red: the bump height. Green: the roughness factor, kept near 1 so the material's roughness holds on average.
      data[i] = g;
      data[i + 1] = Math.round(255 * (0.86 + 0.14 * (g / 255)));
      data[i + 2] = g;
      data[i + 3] = 255;
    }
  grain = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
  grain.magFilter = THREE.LinearFilter;
  grain.minFilter = THREE.LinearMipmapLinearFilter;
  grain.generateMipmaps = true;
  grain.anisotropy = 4;
  grain.repeat.set(1 / GRAIN_TILE, 1 / GRAIN_TILE);
  grain.needsUpdate = true;
  return grain;
}

/** Every stand metal made, so each track's own sky can be set as what they reflect. */
const metals: THREE.MeshStandardMaterial[] = [];
const keep = (material: THREE.MeshStandardMaterial) => (metals.push(material), material);

/** The loaded track's sky and lights, reflected softly in the roofs and trims: their sheen moves with the view. */
export function setStandEnvironment(texture: THREE.Texture | null) {
  for (const material of metals) {
    material.envMap = texture;
    material.needsUpdate = true;
  }
}

/** The green roof trim: deep metallic emerald, its sheen lighter in the light and darker green in shadow, finely grained. */
export function trimMetal(color: number) {
  const map = grainTexture();
  return keep(new THREE.MeshStandardMaterial({
    color,
    metalness: 0.6,
    roughness: 0.36,
    roughnessMap: map,
    bumpMap: map,
    bumpScale: 0.12,
    // A little of its own glow, so it stays green and never goes black in the dark.
    emissive: color,
    emissiveIntensity: 0.14,
    envMapIntensity: 0.55,
  }));
}

/** The roof: its own colour in its vertex colours, as a softly sheened, finely grained metal. */
export function roofMetal() {
  const map = grainTexture();
  return keep(new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.25, roughness: 0.5, roughnessMap: map, bumpMap: map, bumpScale: 0.08, envMapIntensity: 0.22 }));
}