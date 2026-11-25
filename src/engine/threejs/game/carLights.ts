import * as THREE from "three";
import type { CarMaterials } from "./car.ts";

/** The tail's centre brake light: its red's width and height, in metres. */
const CENTRE_LIGHT_W = 0.344;
export const TAIL_LIGHT_H = 0.022;

type Add = (geometry: THREE.BufferGeometry, material: THREE.Material, shadow?: boolean) => THREE.Mesh;

/** A rounded rectangle centred on the origin, `width` by `height`. */
function roundedRect(width: number, height: number, radius: number, path: THREE.Path = new THREE.Shape()) {
  const x = width / 2,
    y = height / 2,
    r = Math.min(radius, x, y);
  path.moveTo(-x + r, -y);
  path.lineTo(x - r, -y);
  path.quadraticCurveTo(x, -y, x, -y + r);
  path.lineTo(x, y - r);
  path.quadraticCurveTo(x, y, x - r, y);
  path.lineTo(-x + r, y);
  path.quadraticCurveTo(-x, y, -x, y - r);
  path.lineTo(-x, -y + r);
  path.quadraticCurveTo(-x, -y, -x + r, -y);
  return path;
}

/** A flat rounded rectangle facing rearward. */
const panel = (width: number, height: number, radius: number) =>
  new THREE.ShapeGeometry(roundedRect(width, height, radius) as THREE.Shape, 6).rotateY(Math.PI);

/**
 * The tail's lights and display, each in its own black housing: a light channel along the rear wing's trailing edge,
 * a centre light above the display, and the speed display set into the tail. The brake lights glow only close round themselves.
 */
export function buildRearLights(m: CarMaterials, add: Add, tail: { face: number; light: number; display: number; number: number; wingBack: number; span: number }) {
  const housing = m.housing ?? m.dark,
    light = m.brake ?? m.accent;
  const glow = (geometry: THREE.BufferGeometry, x: number, y: number, z: number) => {
    if (!m.brakeGlow) return;
    const mesh = add(geometry, m.brakeGlow, false);
    mesh.position.set(x, y, z);
    mesh.renderOrder = 3;
  };

  // Rear wing: a thin black channel along the back of the main blade, full width, a red strip set in it.
  const wingY = 0.86 + 0.093,
    wingBack = tail.wingBack,
    span = tail.span;
  add(new THREE.BoxGeometry(span - 0.02, 0.026, 0.004).translate(0, wingY, wingBack), housing, false);
  for (const side of [-1, 1]) add(new THREE.BoxGeometry(span - 0.02, 0.005, 0.022).translate(0, wingY + side * 0.0105, wingBack - 0.011), housing, false);
  add(new THREE.BoxGeometry(span - 0.04, 0.012, 0.004).translate(0, wingY, wingBack - 0.008), light, false);
  glow(new THREE.PlaneGeometry(span + 0.06, 0.07), 0, wingY, wingBack - 0.024);

  // Centre light: right along the top edge of the black panel, centred on it, just off the panel's floor.
  const centreY = tail.light,
    base = tail.display - 0.001;
  add(panel(CENTRE_LIGHT_W, TAIL_LIGHT_H, 0.01).translate(0, centreY, base - 0.003), light, false);
  glow(new THREE.PlaneGeometry(CENTRE_LIGHT_W + 0.108, 0.08), 0, centreY, base - 0.015);

  // Speed display: the white digits alone, just off the floor of the tail's black panel and centred on it.
  // The plane shows the display texture at 0.00234 m a pixel.
  if (m.display) {
    const display = add(new THREE.PlaneGeometry(0.375, 0.159375), m.display, false);
    display.position.set(0, tail.number, tail.display - 0.002);
    display.rotation.y = Math.PI;
    display.renderOrder = 1;
  }
}