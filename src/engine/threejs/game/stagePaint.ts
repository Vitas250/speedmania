import * as THREE from "three";

/** Canvas-painted texture in sRGB. */
export function paint(width: number, height: number, draw: (context: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d")!);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Top-to-bottom gradient strip. */
export function vertical(stops: Array<[number, string]>, height = 256) {
  return paint(4, height, (context) => {
    const gradient = context.createLinearGradient(0, 0, 0, height);
    for (const [offset, color] of stops) gradient.addColorStop(offset, color);
    context.fillStyle = gradient;
    context.fillRect(0, 0, 4, height);
  });
}

/** Centre-to-edge gradient square. */
export function radial(stops: Array<[number, string]>, size = 256) {
  return paint(size, size, (context) => {
    const half = size / 2;
    const gradient = context.createRadialGradient(half, half, 0, half, half, half);
    for (const [offset, color] of stops) gradient.addColorStop(offset, color);
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
  });
}

/** A point on the menu bowl, at an angle measured from its far side. */
export const onBowl = (angle: number, radius: number, y: number) =>
  new THREE.Vector3(Math.sin(angle) * radius, y, -Math.cos(angle) * radius);

/** Additive glow. */
export const glowMaterial = (map: THREE.Texture, opacity = 1) =>
  new THREE.MeshBasicMaterial({
    map,
    opacity,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });