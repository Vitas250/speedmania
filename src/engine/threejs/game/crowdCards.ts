import * as THREE from "three";
import { BODY_MODELS, bodyScale, crowdBody } from "./crowdBody.ts";
import { LAYOUT, dressPerson, emptyDress } from "./crowdDress.ts";

/** Metres of crowd one width of the far crowd image shows: 26 people, 0.6 m apart, as on the steps. */
export const CARD_METRES = 15.6;
const PEOPLE = 26;
const TEX_W = 2048,
  TEX_H = 304;
/** The image's height in metres: tall enough for raised arms. */
export const CARD_HEIGHT = (CARD_METRES * TEX_H) / TEX_W;

/** Fills fully clear texels with the colour of their nearest neighbours, so blurred mip levels keep the crowd's colours at its edges. */
function bleed(data: Uint8Array, w: number, h: number) {
  const fill = (row: number, from: number, to: number, step: number, src: number) => {
    for (let x = from; x !== to; x += step) {
      const i = (row * w + x) * 4;
      if (data[i + 3] > 0) src = i;
      else if (src >= 0) data.copyWithin(i, src, src + 3);
    }
  };
  for (let y = 0; y < h; y++) {
    fill(y, 0, w, 1, -1);
    fill(y, w - 1, -1, -1, -1);
  }
  // Rows above the tallest arm take the colour of the row under them.
  for (let y = 1; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (data[i + 3] === 0 && data[i] + data[i + 1] + data[i + 2] === 0) data.copyWithin(i, i - w * 4, i - w * 4 + 3);
    }
}

const RW = TEX_W * 2,
  RH = TEX_H * 2;

/** Down to size, four texels into one, weighted by cover so edges keep their colour; then the clear texels are bled. */
function shrink(big: Uint8Array) {
  const data = new Uint8Array(TEX_W * TEX_H * 4);
  for (let y = 0; y < TEX_H; y++)
    for (let x = 0; x < TEX_W; x++) {
      let r = 0,
        g = 0,
        bl = 0,
        a = 0;
      for (const [dx, dy] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ]) {
        const i = ((y * 2 + dy) * RW + x * 2 + dx) * 4,
          w = big[i + 3];
        r += big[i] * w;
        g += big[i + 1] * w;
        bl += big[i + 2] * w;
        a += w;
      }
      if (a > 0) data.set([r / a, g / a, bl / a, a / 4], (y * TEX_W + x) * 4);
    }
  bleed(data, TEX_W, TEX_H);
  return data;
}

function stripTexture(data: Uint8Array, colorSpace: THREE.ColorSpace) {
  const texture = new THREE.DataTexture(data, TEX_W, TEX_H, THREE.RGBAFormat);
  texture.colorSpace = colorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/**
 * The far crowd images, baked once at load from the crowd's own figures: one standing row in their colours and poses,
 * tiling side to side. One image holds their plain colours, the other the direction their surface faces at each spot,
 * so the far crowd is lit in the game exactly as the figures are. Read back to the CPU, so they survive a lost graphics context.
 */
export function bakeCrowdStrip(renderer: THREE.WebGLRenderer, color: THREE.Material, normal: THREE.Material, time: { value: number }) {
  let seed = 41;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const matrices: number[] = [],
    dress = emptyDress();
  const dummy = new THREE.Object3D(),
    build = new THREE.Vector3();
  for (let i = 0; i < PEOPLE; i++) {
    if (rand() < 0.04) continue;
    const b = Math.floor(rand() * BODY_MODELS.length),
      z = (i + 0.5) * (CARD_METRES / PEOPLE) + (rand() - 0.5) * 0.14,
      x = (rand() - 0.5) * 0.12,
      turn = -Math.PI / 2 + (rand() - 0.5) * 0.5,
      scale = 0.95 + rand() * 0.1;
    bodyScale(BODY_MODELS[b], build).multiplyScalar(scale);
    // Once in place and once a width either side, so the image wraps without a seam.
    for (const shift of [-CARD_METRES, 0, CARD_METRES]) {
      dummy.position.set(x, 0, z + shift);
      dummy.rotation.set(0, turn, 0);
      dummy.scale.copy(build);
      dummy.updateMatrix();
      matrices.push(...dummy.matrix.elements);
    }
    dressPerson(rand, BODY_MODELS[b].female, dress, 1, 1);
    // The two copies wear the same.
    for (const [name, size] of LAYOUT) {
      const own = dress[name].slice(-size);
      dress[name].push(...own, ...own);
    }
  }

  const base = crowdBody();
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(base.index);
  for (const [name, attribute] of Object.entries(base.attributes)) geometry.setAttribute(name, attribute);
  for (const [name, size] of LAYOUT) geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(dress[name]), size));
  const mesh = new THREE.InstancedMesh(geometry, color, matrices.length / 16);
  (mesh.instanceMatrix.array as Float32Array).set(matrices);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  // Seen straight from the road: across the image runs along the row.
  const camera = new THREE.OrthographicCamera(0, CARD_METRES, CARD_HEIGHT, 0, 0.1, 40);
  camera.position.set(-20, 0, 0);
  camera.lookAt(0, 0, 0);

  const previous = renderer.getRenderTarget(),
    clear = renderer.getClearColor(new THREE.Color()),
    clearAlpha = renderer.getClearAlpha(),
    now = time.value;
  time.value = 1.3;
  renderer.setClearColor(0x000000, 0);
  const pass = (material: THREE.Material, colorSpace: THREE.ColorSpace) => {
    const target = new THREE.WebGLRenderTarget(RW, RH);
    target.texture.colorSpace = colorSpace;
    mesh.material = material;
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    const big = new Uint8Array(RW * RH * 4);
    renderer.readRenderTargetPixels(target, 0, 0, RW, RH, big);
    target.dispose();
    return stripTexture(shrink(big), colorSpace);
  };
  const strip = { color: pass(color, THREE.SRGBColorSpace), normal: pass(normal, THREE.NoColorSpace) };
  renderer.setRenderTarget(previous);
  renderer.setClearColor(clear, clearAlpha);
  time.value = now;
  geometry.dispose();
  return strip;
}