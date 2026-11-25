import * as THREE from "three";
import { dampHeading } from "../movement.ts";
import { TOP } from "./physics.ts";
import type { CameraMode } from "./storage.ts";

/** The chase view's size: its camera and the point it looks at stand this share of their full distance from the car, so the view is nearer at the same angle. */
const CHASE_SCALE = 0.9;

/** A camera's smooth follow of one car: where its heading and height have caught up to. */
export interface Follow {
  yaw: number;
  y: number;
}

/**
 * The player's camera setting, following a car: the chase and close views ride behind it with a smooth follow, the cockpit
 * sits in it. The same for the player's own car and a watched run's.
 */
export function createFollowCamera(camera: THREE.PerspectiveCamera, view: () => CameraMode) {
  const flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI),
    scratch = new THREE.Vector3(),
    aim = new THREE.Vector3();
  /**
   * `x`, `y`, `z` and `yaw` are the car as the course lays it out. `ride` keeps the view to loops and walls: a function lifts a
   * point onto the road as built, "car" takes the car's own up. Answers the share of top speed, for the field of view.
   */
  return function follow(
    dt: number,
    state: Follow,
    x: number,
    y: number,
    z: number,
    yaw: number,
    speed: number,
    object: THREE.Object3D,
    ride: ((point: THREE.Vector3, up?: THREE.Vector3) => void) | "car" | null,
  ) {
    const ratio = Math.min(speed / TOP, 1.4);
    state.yaw = dampHeading(state.yaw, yaw, dt, 7);
    state.y += (y - state.y) * (1 - Math.exp(-9 * dt));
    const mode = view();
    if (mode === "cockpit") {
      camera.position.copy(scratch.set(0, 1.04, 0.8).applyMatrix4(object.matrixWorld));
      camera.quaternion.copy(object.quaternion).multiply(flip);
      return ratio;
    }
    const close = mode === "close",
      scale = close ? 1 : CHASE_SCALE;
    const distance = ((close ? 4.6 : 7.4) + ratio * 1.2) * scale,
      height = (close ? 1.55 : 2.7) * scale;
    if (ride === "car") {
      // Round a loop or along a wall the view rides with the car itself.
      camera.position.set(0, height, -distance).applyMatrix4(object.matrixWorld);
      aim.set(0, scale, 8 * scale).applyMatrix4(object.matrixWorld);
      camera.up.set(0, 1, 0).applyQuaternion(object.quaternion);
    } else {
      camera.position.set(x - Math.sin(state.yaw) * distance, state.y + height, z - Math.cos(state.yaw) * distance);
      // The aim point: 8 m ahead of the car and 1 m above the road, at the view's scale.
      aim.set(x + Math.sin(state.yaw) * 8 * scale, state.y + scale, z + Math.cos(state.yaw) * 8 * scale);
      if (ride) {
        // Round a loop or along a wall the camera rides the road with the car.
        ride(camera.position, camera.up);
        ride(aim);
      }
    }
    camera.lookAt(aim);
    return ratio;
  };
}