import * as THREE from "three";
import { CAR_WHEELS } from "./carShape.ts";

/** A tyre's mark for one step of the car: where it touches, across which way, how dark, and whether on the grass. */
export interface SkidStep {
  on: boolean;
  x: number;
  y: number;
  z: number;
  ax: number;
  ay: number;
  az: number;
  strength: number;
  grass: boolean;
}

/** Pieces of mark kept, all four tyres together: the oldest give way to the newest. */
const PIECES = 3000;
/** A piece is laid each time a tyre has slid this far (metres), and no further than this: further, the mark breaks. */
const STRIDE = 0.35,
  GAP = 4;
/** Just over the road, so the mark lies on it rather than in it. */
const LIFT = 0.02;
/** Black rubber on the asphalt, and torn grass, at their darkest; the lightest mark is `faint` of that (30% black). */
const RUBBER = { r: 0, g: 0, b: 0, a: 0.6 },
  TURF = { r: 0.16, g: 0.12, b: 0.06, a: 0.5 },
  FAINT = 0.5;
/** Each tyre's width, the wheels in the physics' order: front pair, then rear pair. */
const WIDTHS = [CAR_WHEELS[0], CAR_WHEELS[0], CAR_WHEELS[1], CAR_WHEELS[1]].map((wheel) => wheel.half * 2 * 0.9);
/** Where each tyre meets the road under the drawn car, in its own frame, in the same order (left of the car first). */
const TOUCH = [CAR_WHEELS[0], CAR_WHEELS[0], CAR_WHEELS[1], CAR_WHEELS[1]].map((wheel, i) => new THREE.Vector3(i % 2 ? -wheel.track : wheel.track, 0, wheel.z));

/**
 * The tyres' marks on the road and the grass: where a tyre slides across the way it rolls (drifting, sliding on ice, skidding
 * off the road), a dark strip trails behind it, as wide as the tyre and as dark as the slide is hard. One mesh for every mark.
 */
export function createSkidMarks() {
  // The ring of laid pieces, and after it one more piece for each tyre: its mark's tip, from where it was last laid up to the
  // tyre itself as drawn this frame, so a mark always runs right up to its tyre.
  const ALL = PIECES + WIDTHS.length;
  const positions = new Float32Array(ALL * 4 * 3),
    colors = new Float32Array(ALL * 4 * 4),
    index = new Uint32Array(ALL * 6);
  for (let k = 0; k < ALL; k++) index.set([k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3], k * 6);
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage),
    color = new THREE.BufferAttribute(colors, 4).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("position", position);
  geometry.setAttribute("color", color);
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      // Each spot of road is darkened once, by the first mark drawn over it: where marks cross or lie over each other (front
      // and rear tyres, one lap's over the last), the rubber does not stack up toward black.
      stencilWrite: true,
      stencilRef: 1,
      stencilFunc: THREE.NotEqualStencilFunc,
      stencilZPass: THREE.ReplaceStencilOp,
    }),
  );
  // The marks lie all over the track: never culled as one.
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;

  let next = 0,
    dirty = false;
  /** Where each tyre's mark last reached, while it is marking. */
  const last: (SkidStep | null)[] = WIDTHS.map(() => null);

  const corner = (vertex: number, x: number, y: number, z: number) => positions.set([x, y + LIFT, z], vertex * 3);
  /** Lays one piece of tyre i's mark from where it was to where it is: into the ring, or as its tip (`at`). */
  const lay = (i: number, from: SkidStep, to: SkidStep, at = next) => {
    const half = WIDTHS[i] / 2,
      v = at * 4;
    corner(v, from.x - from.ax * half, from.y - from.ay * half, from.z - from.az * half);
    corner(v + 1, from.x + from.ax * half, from.y + from.ay * half, from.z + from.az * half);
    corner(v + 2, to.x + to.ax * half, to.y + to.ay * half, to.z + to.az * half);
    corner(v + 3, to.x - to.ax * half, to.y - to.ay * half, to.z - to.az * half);
    for (const [k, step] of [
      [0, from],
      [1, from],
      [2, to],
      [3, to],
    ] as const) {
      const tone = step.grass ? TURF : RUBBER;
      colors.set([tone.r, tone.g, tone.b, tone.a * (FAINT + (1 - FAINT) * step.strength)], (v + k) * 4);
    }
    if (at === next) next = (next + 1) % PIECES;
    dirty = true;
  };
  /** Hides tyre i's tip. */
  const hideTip = (i: number) => {
    const v = (PIECES + i) * 4;
    for (let k = 0; k < 4; k++) {
      if (!colors[(v + k) * 4 + 3]) continue;
      colors[(v + k) * 4 + 3] = 0;
      dirty = true;
    }
  };
  const tipStep: SkidStep = { on: true, x: 0, y: 0, z: 0, ax: 0, ay: 0, az: 0, strength: 0, grass: false },
    spot = new THREE.Vector3();

  return {
    mesh,
    /** The tyres' marks for the steps since the last frame, each step all four tyres. */
    add(steps: SkidStep[][]) {
      for (const tyres of steps)
        tyres.forEach((step, i) => {
          const from = last[i];
          if (!step.on) {
            last[i] = null;
            return;
          }
          if (!from) {
            last[i] = { ...step };
            return;
          }
          const run = Math.hypot(step.x - from.x, step.y - from.y, step.z - from.z);
          if (run > GAP) last[i] = { ...step };
          else if (run >= STRIDE) {
            lay(i, from, step);
            last[i] = { ...step };
          }
        });
    },
    /**
     * Each marking tyre's tip, up to where the tyre stands on the road as the car is drawn this frame (`car`, the drawn car,
     * its origin at the bottom of its wheels): then the marks go to the GPU.
     */
    tip(car: THREE.Object3D) {
      WIDTHS.forEach((_, i) => {
        const from = last[i];
        if (!from) return hideTip(i);
        spot.copy(TOUCH[i]).applyMatrix4(car.matrixWorld);
        if (Math.hypot(spot.x - from.x, spot.y - from.y, spot.z - from.z) > GAP) return hideTip(i);
        Object.assign(tipStep, from, { x: spot.x, y: spot.y, z: spot.z });
        lay(i, from, tipStep, PIECES + i);
      });
      if (!dirty) return;
      position.needsUpdate = color.needsUpdate = true;
      dirty = false;
    },
    /** The car was put somewhere else: its marks start afresh rather than join across the jump. */
    lift() {
      last.fill(null);
      WIDTHS.forEach((_, i) => hideTip(i));
    },
    /** A new run or track: no marks. */
    clear() {
      colors.fill(0);
      positions.fill(0);
      next = 0;
      last.fill(null);
      position.needsUpdate = color.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    },
  };
}
