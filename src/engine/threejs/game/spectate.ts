import * as THREE from "three";

/** A spectator's chase view: behind and above another player's car, riding the road with it, eased so it never jolts. */
export function createSpectator(camera: THREE.PerspectiveCamera) {
  const eye = new THREE.Vector3(),
    want = new THREE.Vector3(),
    aim = new THREE.Vector3(),
    forward = new THREE.Vector3(),
    up = new THREE.Vector3();
  let ready = false;
  return {
    /** The next car followed is joined at once, not swung to. */
    reset() {
      ready = false;
    },
    /** Frames the car; false when there is none to follow. */
    update(dt: number, target: THREE.Object3D | null) {
      if (!target) return false;
      forward.set(0, 0, 1).applyQuaternion(target.quaternion);
      up.set(0, 1, 0).applyQuaternion(target.quaternion);
      want.copy(target.position).addScaledVector(forward, -6.7).addScaledVector(up, 2.4);
      if (!ready || eye.distanceTo(want) > 40) eye.copy(want);
      else eye.lerp(want, 1 - Math.exp(-6 * dt));
      ready = true;
      aim.copy(target.position).addScaledVector(forward, 7).addScaledVector(up, 0.9);
      camera.position.copy(eye);
      camera.up.copy(up);
      camera.lookAt(aim);
      return true;
    },
  };
}