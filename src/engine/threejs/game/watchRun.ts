import * as THREE from "three";
import { WHEEL_RADIUS, buildCar, createCarMaterials } from "./car.ts";
import { placeGhost, replayEnd } from "./ghost.ts";
import type { GhostRun } from "./ghostRuns.ts";
import { createNameTag } from "./nameTag.ts";
import type { WheelGeometry } from "./wheel.ts";

/** Seconds the car stands at the finish before the run starts again. */
const HOLD = 1.5;
/** Seconds between the two moments the car's speed and turn are read from. */
const LOOK = 0.05;

/**
 * Watching a record's run from the in-game records panel: the full, solid race car in that player's colours, with their name
 * above it, drives the replay from GO and starts again from the line once it has finished. The game's own camera follows it.
 */
export function createRunWatcher(scene: THREE.Scene, envMap: THREE.Texture, wheelGeometry: WheelGeometry) {
  let car: ReturnType<typeof buildCar> | null = null,
    livery: ReturnType<typeof createCarMaterials> | null = null,
    run: GhostRun | null = null,
    time = 0,
    spin = 0,
    steer = 0,
    speed = 0;
  const tag = createNameTag(),
    ahead = new THREE.Object3D(),
    forward = new THREE.Vector3(),
    next = new THREE.Vector3();
  const heading = (object: THREE.Object3D, into: THREE.Vector3) => {
    into.set(0, 0, 1).applyQuaternion(object.quaternion);
    return Math.atan2(into.x, into.z);
  };
  return {
    /** Starts watching this run from its start. */
    show(next: GhostRun) {
      if (!car) {
        livery = createCarMaterials(next.paint, next.accent, envMap);
        car = buildCar(livery.materials, wheelGeometry);
        car.group.add(tag.sprite);
        scene.add(car.group);
      }
      livery!.setPaint(next.paint);
      livery!.setAccent(next.accent);
      tag.write(next.username);
      run = next;
      time = spin = steer = speed = 0;
      placeGhost(car.group, run.replay, 0);
      car.group.visible = true;
    },
    hide() {
      run = null;
      if (car) car.group.visible = false;
    },
    /** Drives the watched car on by a frame. True when it went back to the line, for the camera to join it there. */
    update(dt: number) {
      if (!car || !livery || !run) return false;
      const end = replayEnd(run.replay);
      time += dt;
      const restarted = time > end + HOLD;
      if (restarted) time = 0;
      const at = Math.min(time, end);
      placeGhost(car.group, run.replay, at);
      car.group.updateMatrixWorld();
      // Speed and turn from where the car is a moment on, for its wheels, steering and speed display.
      const moving = at < end;
      if (moving) placeGhost(ahead, run.replay, Math.min(at + LOOK, end));
      speed = moving ? next.copy(ahead.position).sub(car.group.position).length() / LOOK : 0;
      const turn = moving ? Math.atan2(Math.sin(heading(ahead, forward) - heading(car.group, forward)), Math.cos(heading(ahead, forward) - heading(car.group, forward))) / LOOK : 0;
      const want = Math.max(-1, Math.min(1, -turn / ((2.3 / (1 + speed / 75)) * Math.max(Math.min(speed / 14, 1), 0.2))));
      steer += (want - steer) * (1 - Math.exp(-12 * dt));
      spin += (speed * dt) / WHEEL_RADIUS;
      car.roll(spin, speed, steer);
      livery.setSpeed(speed * 3.6);
      livery.setBrake(false, dt);
      return restarted;
    },
    /** Sizes the name for the camera, once the camera has moved for the frame. */
    fitName(eye: THREE.Vector3) {
      if (car) tag.fit(car.group.position.distanceTo(eye));
    },
    /** The watched car, for the camera to follow; null while nothing is watched. */
    car: () => (run && car ? car.group : null),
    /** Its speed, in metres a second. */
    speed: () => speed,
    heading: () => (car ? heading(car.group, forward) : 0),
    /** Where the watched car is, for the crowd and the other cars to take their detail from. */
    position: () => car?.group.position ?? null,
  };
}