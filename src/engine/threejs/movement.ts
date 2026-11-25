import type { Camera, Vector3 } from "three";

/** Unit movement on the XZ ground plane. axis.y means toward the camera's view. */
export function cameraRelativeDirection(axis: { x: number; y: number }, camera: Camera, target: Vector3) {
  camera.updateWorldMatrix(true, false);
  const matrix = camera.matrixWorld.elements;
  let forwardX = -matrix[8],
    forwardZ = -matrix[10];
  const length = Math.hypot(forwardX, forwardZ);
  if (length > 1e-6) {
    forwardX /= length;
    forwardZ /= length;
  } else {
    // A directly overhead camera has no projected forward; use its screen right.
    const rightLength = Math.hypot(matrix[0], matrix[2]);
    forwardX = matrix[2] / rightLength;
    forwardZ = -matrix[0] / rightLength;
  }
  return target.set(-forwardZ * axis.x + forwardX * axis.y, 0, forwardX * axis.x + forwardZ * axis.y).clampLength(0, 1);
}

/** Shortest-path visual turning in radians; delta is seconds, response is per second. */
export function dampHeading(current: number, target: number, delta: number, response = 12) {
  const difference = Math.atan2(Math.sin(target - current), Math.cos(target - current));
  const blend = 1 - Math.exp(-Math.max(0, response) * Math.max(0, delta));
  return current + difference * blend;
}
