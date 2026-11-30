import * as THREE from "three";
import { DEEPER_TEAL, LIGHT_TEAL, TEAL, css } from "./palette.ts";
import { stageSideMaterial, stageTopMaterial } from "./stageTop.ts";
import { glowMaterial, paint, radial } from "./stagePaint.ts";
import { createBackdrop } from "./menuBackdrop.ts";

/** Height of the turntable's top above the mirror floor. */
export const TURNTABLE_HEIGHT = 0.22;
const TURNTABLE_RADIUS = 3.3,
  FLOOR = 150;

/** Low rotating display disc with a thin glowing teal edge. */
function createTurntable(edge: THREE.Material) {
  const group = new THREE.Group();
  group.name = "turntable";
  // Plain dark blue with one ring near its edge, drawn crisp per pixel (stageTop.ts).
  const top = new THREE.Mesh(
    new THREE.CircleGeometry(TURNTABLE_RADIUS, 96).rotateX(-Math.PI / 2),
    stageTopMaterial(0x101c3c, TURNTABLE_RADIUS * 2),
  );
  top.position.y = TURNTABLE_HEIGHT;
  top.receiveShadow = true;
  const side = new THREE.Mesh(
    new THREE.CylinderGeometry(TURNTABLE_RADIUS, TURNTABLE_RADIUS + 0.12, TURNTABLE_HEIGHT, 96, 1, true).translate(
      0,
      TURNTABLE_HEIGHT / 2,
      0,
    ),
    stageSideMaterial(0x16284f, Math.PI * 2 * TURNTABLE_RADIUS, TURNTABLE_HEIGHT),
  );
  const line = new THREE.Mesh(new THREE.TorusGeometry(TURNTABLE_RADIUS, 0.04, 8, 128).rotateX(Math.PI / 2), edge);
  line.position.y = TURNTABLE_HEIGHT;
  group.add(top, side, line);
  return group;
}

/** Menu stage: a huge dark round arena at night (menuBackdrop.ts), a mirror floor and the car's turntable. */
export function createMenuStage(canvas: HTMLCanvasElement) {
  const group = new THREE.Group();
  // Everything the floor mirrors lives in `upper`; a flipped copy sits under the floor.
  const upper = new THREE.Group();

  const backdrop = createBackdrop(canvas);
  group.add(backdrop.sky);
  upper.add(backdrop.mirrored);

  // Turntable with a teal edge and a light teal halo spilling onto the floor.
  const edge = new THREE.MeshBasicMaterial({ color: TEAL });
  const turntable = createTurntable(edge);
  const haloMaterial = glowMaterial(
    radial([
      [0, css(LIGHT_TEAL, 0)],
      [0.62, css(LIGHT_TEAL, 0)],
      [0.78, css(LIGHT_TEAL, 0.55)],
      [0.97, css(LIGHT_TEAL, 0)],
      [1, css(LIGHT_TEAL, 0)],
    ]),
  );
  const span = ((TURNTABLE_RADIUS + 0.12) / 0.78) * 2;
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(span, span).rotateX(-Math.PI / 2), haloMaterial);
  halo.position.y = 0.02;
  halo.renderOrder = 4;
  upper.add(turntable, halo);

  const lower = upper.clone(true);
  lower.scale.y = -1;
  // Reflected lights smear along the glossy floor.
  lower.traverse((object) => {
    if ((object as THREE.Sprite).isSprite) object.scale.y *= 1.8;
  });
  const turntables = [turntable, lower.getObjectByName("turntable")!];
  // The floor mirrors only the car and its turntable: the stadium's rings, lamps and particles have no reflection.
  lower.remove(lower.getObjectByName("backdrop")!);

  // Mirror floor: as before round the car; farther out a dark glossy blue glass (darker to the right and
  // toward the camera) that lets the rings, lamps and green horizon show through, melting into the sky's
  // own reflection at its edge.
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(FLOOR, 128).rotateX(-Math.PI / 2),
    // Diffuse only: the gloss comes from the mirrored copy, not from light highlights.
    new THREE.MeshLambertMaterial({
      color: 0x050a18,
      emissive: 0xffffff,
      // Canvas top is the far side, its right the camera's right.
      emissiveMap: paint(256, 256, (context) => {
        const depth = context.createLinearGradient(0, 70, 0, 150);
        depth.addColorStop(0, "#0a2236");
        depth.addColorStop(1, "#04121e");
        context.fillStyle = depth;
        context.fillRect(0, 0, 256, 256);
        const side = context.createLinearGradient(128, 0, 256, 0);
        side.addColorStop(0, "rgba(2,8,14,0)");
        side.addColorStop(1, "rgba(2,8,14,0.6)");
        context.fillStyle = side;
        context.fillRect(0, 0, 256, 256);
        // The green horizon glow lies on the far floor, strongest left of the car and behind it.
        context.save();
        context.translate(112, 96);
        context.scale(1.6, 1);
        const green = context.createRadialGradient(0, 0, 0, 0, 0, 40);
        green.addColorStop(0, css(TEAL, 0.5));
        green.addColorStop(0.5, css(DEEPER_TEAL, 0.3));
        green.addColorStop(1, css(DEEPER_TEAL, 0));
        context.fillStyle = green;
        context.fillRect(-60, -40, 120, 80);
        context.restore();
        // The car's own patch keeps its old look.
        const clear = context.createRadialGradient(128, 128, 0, 128, 128, 8);
        clear.addColorStop(0, "rgba(0,0,0,1)");
        clear.addColorStop(0.45, "rgba(0,0,0,1)");
        clear.addColorStop(1, "rgba(0,0,0,0)");
        context.fillStyle = clear;
        context.fillRect(0, 0, 256, 256);
      }),
      transparent: true,
      alphaMap: radial([
        [0, "rgb(165,165,165)"],
        [0.03, "rgb(168,168,168)"],
        [0.25, "rgb(190,190,190)"],
        // A long, gentle fade: far off the floor's edge squeezes into a few pixels, so a short fade there read as a line.
        [0.4, "rgb(140,140,140)"],
        [0.6, "rgb(70,70,70)"],
        [0.8, "rgb(25,25,25)"],
        [1, "rgb(0,0,0)"],
      ]),
    }),
  );
  floor.renderOrder = 3;
  group.add(lower, upper, floor);

  // Soft spotlight from above, plus cool and teal rim lights from behind the car.
  const spot = new THREE.SpotLight(0xeaf4ff, 4.5, 0, 0.42, 0.9, 0);
  spot.position.set(0, 11, 3);
  spot.target.position.set(0, 0.5, 0);
  const coolRim = new THREE.DirectionalLight(0x9cc8ff, 1.7);
  coolRim.position.set(-9, 6, -14);
  const tealRim = new THREE.DirectionalLight(TEAL, 1);
  tealRim.position.set(12, 4, -9);
  group.add(spot, spot.target, coolRim, coolRim.target, tealRim, tealRim.target);

  let clock = 0;
  return {
    group,
    /** Lays the stadium's rings and floodlights out for the menu camera as it now stands. */
    layout: backdrop.layout,
    /** Turns the platform to `spin`, pulses its halo, and lets the floodlights and green particles live. */
    update(delta: number, spin: number) {
      clock += delta;
      backdrop.update(delta);
      turntables.forEach((table) => (table.rotation.y = spin));
      haloMaterial.opacity = 0.82 + 0.18 * Math.sin(clock * 1.3);
    },
  };
}