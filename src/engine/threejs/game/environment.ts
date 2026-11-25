import * as THREE from "three";

/**
 * Reflection environment for the car: a dusk stadium bowl with floodlight banks, drawn in code and
 * prefiltered once. The caller owns the returned target; its texture goes on the car's materials.
 */
export function createCarEnvironment(renderer: THREE.WebGLRenderer) {
  const scene = new THREE.Scene();
  const canvas = document.createElement("canvas");
  canvas.width = 4;
  canvas.height = 256;
  const context = canvas.getContext("2d")!;
  const gradient = context.createLinearGradient(0, 0, 0, 256);
  // Zenith to ground, with a pale band of stadium glow on the horizon.
  for (const [offset, color] of [
    [0, "#060b1c"],
    [0.35, "#10214a"],
    [0.47, "#39588f"],
    [0.5, "#7a94c4"],
    [0.53, "#2a3140"],
    [1, "#0b0d12"],
  ] as Array<[number, string]>)
    gradient.addColorStop(offset, color);
  context.fillStyle = gradient;
  context.fillRect(0, 0, 4, 256);
  const sky = new THREE.CanvasTexture(canvas);
  sky.colorSpace = THREE.SRGBColorSpace;
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(60, 32, 16), new THREE.MeshBasicMaterial({ map: sky, side: THREE.BackSide })));

  // Light panels brighter than white, so polished metal picks up crisp highlights.
  const panel = new THREE.BoxGeometry(1, 1, 1);
  const lamp = (degrees: number, height: number, width: number, tall: number, color: THREE.Color) => {
    const mesh = new THREE.Mesh(panel, new THREE.MeshBasicMaterial({ color }));
    const angle = (degrees * Math.PI) / 180;
    mesh.position.set(Math.sin(angle) * 34, height, Math.cos(angle) * 34);
    mesh.scale.set(width, tall, 0.5);
    mesh.lookAt(0, 0, 0);
    scene.add(mesh);
  };
  const white = new THREE.Color(6, 6.5, 7);
  for (const degrees of [8, 41, 79, 118, 150, 189, 224, 262, 297, 333]) lamp(degrees, 15, 7, 2.5, white);
  lamp(60, 30, 22, 1.2, white);
  lamp(240, 30, 22, 1.2, white);
  lamp(200, 4, 16, 1, new THREE.Color(0.2, 2.4, 1.6));

  const generator = new THREE.PMREMGenerator(renderer);
  const target = generator.fromScene(scene, 0.03, 0.1, 100);
  generator.dispose();
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
    mesh.geometry?.dispose();
    mesh.material?.dispose();
  });
  sky.dispose();
  return target;
}