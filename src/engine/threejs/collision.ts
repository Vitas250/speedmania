import type { Box3 } from "three";

type Axis = "x" | "z";
type Vec3 = { x: number; y: number; z: number };
const AXES: Axis[] = ["x", "z"];

/** Contact counts as overlap. Use world-space THREE.Box3 bounds for simple triggers. */
export function overlapsBounds(a: Box3, b: Box3) {
  return (
    a.min.x <= b.max.x &&
    a.max.x >= b.min.x &&
    a.min.y <= b.max.y &&
    a.max.y >= b.min.y &&
    a.min.z <= b.max.z &&
    a.max.z >= b.min.z
  );
}

/** Move an axis-aligned body on XZ, sweeping the whole move against static boxes.
 * position is its center, halfSize its extents, displacement is speed * delta.
 * Start outside solids. This is wall sliding, not rigid-body physics or jumping.
 */
export function moveAgainstBoxes<P extends Vec3>(
  position: P,
  displacement: { x: number; z: number },
  halfSize: Vec3,
  solids: Iterable<Box3>,
): P {
  const remaining = { x: displacement.x, z: displacement.z };
  // Each contact removes one movement axis; two passes also resolve wall corners.
  for (let pass = 0; pass < 2; pass++) {
    let time = 1,
      blockedAxis: Axis | undefined,
      contactPosition = 0;
    for (const box of solids) {
      if (position.y + halfSize.y <= box.min.y || position.y - halfSize.y >= box.max.y) continue;
      let entry = -Infinity,
        exit = Infinity,
        entryAxis: Axis = "x";
      for (const axis of AXES) {
        const near = box.min[axis] - halfSize[axis];
        const far = box.max[axis] + halfSize[axis];
        const delta = remaining[axis];
        if (delta === 0) {
          if (position[axis] <= near || position[axis] >= far) {
            exit = -Infinity;
            break;
          }
          continue;
        }
        const a = (near - position[axis]) / delta;
        const b = (far - position[axis]) / delta;
        const axisEntry = Math.min(a, b);
        if (axisEntry > entry) {
          entry = axisEntry;
          entryAxis = axis;
        }
        exit = Math.min(exit, Math.max(a, b));
      }
      if (entry >= 0 && entry < exit && entry <= time && exit > 0) {
        time = entry;
        blockedAxis = entryAxis;
        contactPosition =
          remaining[entryAxis] > 0
            ? box.min[entryAxis] - halfSize[entryAxis]
            : box.max[entryAxis] + halfSize[entryAxis];
      }
    }
    position.x += remaining.x * time;
    position.z += remaining.z * time;
    if (!blockedAxis) break;
    position[blockedAxis] = contactPosition;
    remaining.x *= 1 - time;
    remaining.z *= 1 - time;
    remaining[blockedAxis] = 0;
  }
  return position;
}
