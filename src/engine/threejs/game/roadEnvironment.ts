import * as THREE from "three";
import { SKIES, gradientTexture } from "./scenery.ts";
import type { SkyName } from "./track.ts";

/** How bright the floodlights stand in the road's reflections, by time of day. */
const LAMPS: Record<SkyName, number> = { midday: 1.1, afternoon: 1.2, sunset: 1.5, dusk: 2.4, night: 4.5 };

/**
 * What the track's polished surfaces reflect: its own sky, sun and a ring of floodlights, prefiltered once per track.
 * The caller owns the returned target.
 */
export function createRoadEnvironment(renderer: THREE.WebGLRenderer, name: SkyName) {
  const sky = SKIES[name];
  const scene = new THREE.Scene();
  const map = gradientTexture(sky.stops);
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), new THREE.MeshBasicMaterial({ map, side: THREE.BackSide })));
  const sun = new THREE.Mesh(new THREE.SphereGeometry(2.4, 16, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(sky.sun.color).multiplyScalar(3) }));
  sun.position.set(...sky.sun.position).normalize().multiplyScalar(44);
  scene.add(sun);
  const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 1.05, 1.12).multiplyScalar(LAMPS[name]) }),
    panel = new THREE.BoxGeometry(5, 1.6, 0.5);
  for (let i = 0; i < 14; i++) {
    const angle = (i / 14) * Math.PI * 2;
    const mesh = new THREE.Mesh(panel, lamp);
    mesh.position.set(Math.sin(angle) * 42, 16, Math.cos(angle) * 42);
    mesh.lookAt(0, 0, 0);
    scene.add(mesh);
  }
  const generator = new THREE.PMREMGenerator(renderer);
  const target = generator.fromScene(scene, 0.02, 0.1, 100);
  generator.dispose();
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
    mesh.geometry?.dispose();
    mesh.material?.dispose();
  });
  map.dispose();
  return target;
}