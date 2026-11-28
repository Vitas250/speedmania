import { NARROW, planWidth } from "./carSides.ts";

/**
 * The car's shape as drawn, for the physics to meet the world with: the wheels (the widest part of the car, out past its body)
 * and the body's outline from above. Car frame as drawn: x across, y up from the bottom of the wheels, z forward.
 */

/** Each axle: where it is along the car, how far out each wheel's middle sits, and the tyre's radius and half its width. */
export const CAR_WHEELS = [
  { z: 1.5, track: 0.98 - NARROW, radius: 0.42, half: 0.21 },
  { z: -1.45, track: 1.0 - NARROW, radius: 0.46, half: 0.25 },
] as const;

/** The nose's tip and the rear wing's trailing edge, along the car, and half the wing's span (carBody.ts). */
export const CAR_NOSE = 1.95,
  CAR_TAIL = -2.03,
  WING_HALF = 0.54;

/**
 * Points down the right side of the car that meet a wall (mirrored for the left), in its own frame: its side as one straight
 * line at its widest, the rear tyres' outer faces, from the front tyres' leading edge to the rear tyres' trailing edge, at the
 * height of its weight and at its tyres' tops; and the nose's tip and the rear wing's corners, past the tyres. Pressed flat
 * along a wall, the rear tyres touch it and the front ones (a little narrower) run a few centimetres off it; and the side,
 * one straight line, slides along the wall rather than catching on it.
 */
export function carSidePoints() {
  const [front, rear] = CAR_WHEELS,
    widest = Math.max(front.track + front.half, rear.track + rear.half),
    ahead = front.z + front.radius,
    behind = rear.z - rear.radius;
  const points: [number, number, number][] = [];
  for (let k = 0; k <= 4; k++) for (const y of [0.12, 0.87]) points.push([widest, y, ahead + ((behind - ahead) * k) / 4]);
  points.push([planWidth(CAR_NOSE), 0.35, CAR_NOSE], [WING_HALF, 0.9, CAR_TAIL]);
  return points;
}

/** Half the width of the car's floor as the physics has it: between the wheels, inside their inner faces (rapier/car.ts). */
export const FLOOR_HALF = 0.62;

/** The car's floor as drawn: half its width, its bottom and top above the bottom of the wheels, and its back and front. */
export const CAR_FLOOR = { x: 0.86, low: 0.17, top: 0.31, back: -1.87, front: 1.92 };

/**
 * The car's outline for the physics: the convex hull of the car as drawn (carBody.ts and its tyres), from 0.46 m over the
 * bottom of its wheels up (clear of the road over the whole of the springs' travel), to the centimetre. Low over the nose and the front tyres, up to the roll hoop and the rear wing. Taken from the drawn car;
 * if its shape changes, take it again.
 */
export const CAR_HULL: readonly (readonly [number, number, number])[] = [
  [-0.54, 0.78, -2.03], [0.54, 0.78, -2.03], [-0.54, 1.02, -2.03], [0.54, 1.02, -2.03],
  [-0.54, 1.03, -2.03], [0.54, 1.03, -2.03], [-1.15, 0.46, -1.91], [1.15, 0.46, -1.91],
  [-1.15, 0.58, -1.89], [1.15, 0.58, -1.89], [-1.15, 0.69, -1.85], [1.15, 0.69, -1.85],
  [-1.15, 0.79, -1.78], [1.15, 0.79, -1.78], [-0.54, 1.03, -1.71], [-0.51, 1.03, -1.71],
  [0.54, 1.03, -1.71], [-1.15, 0.86, -1.68], [1.15, 0.86, -1.68], [-1.15, 0.9, -1.57],
  [1.15, 0.9, -1.57], [-1.15, 0.92, -1.45], [1.15, 0.92, -1.45], [-1.15, 0.9, -1.33],
  [1.15, 0.9, -1.33], [-1.15, 0.86, -1.22], [1.15, 0.86, -1.22], [-1.15, 0.79, -1.12],
  [1.15, 0.79, -1.12], [-1.15, 0.69, -1.05], [1.15, 0.69, -1.05], [-1.15, 0.58, -1.01],
  [1.15, 0.58, -1.01], [-1.15, 0.46, -0.99], [1.15, 0.46, -0.99], [0, 0.98, -0.21],
  [0, 0.98, -0.19], [0, 0.98, -0.17], [-1.09, 0.84, 1.5], [1.09, 0.84, 1.5],
  [-1.09, 0.83, 1.61], [1.09, 0.83, 1.61], [-1.09, 0.78, 1.71], [1.09, 0.78, 1.71],
  [-1.09, 0.72, 1.8], [1.09, 0.72, 1.8], [-1.09, 0.63, 1.86], [1.09, 0.63, 1.86],
  [-1.09, 0.53, 1.91], [1.09, 0.53, 1.91], [-1.09, 0.46, 1.92], [1.09, 0.46, 1.92],
  [0, 0.46, 1.95],
];
