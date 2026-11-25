import * as THREE from "three";
import { placeGhost, replayEnd } from "./ghost.ts";
import { GHOST_OPACITY, createGhostCars, type GhostCar } from "./ghostCar.ts";
import type { GhostRun } from "./ghostRuns.ts";
import type { WheelGeometry } from "./wheel.ts";

/** Seconds a ghost takes to fade out at its finish. */
const FADE = 0.5;
/** A ghost standing this close to the player's car, as off the line, is hidden so it does not flicker through it. */
const CLEAR = 0.2;

/**
 * The ghosts picked in the in-game records panel, racing with the player: each frame, every picked run that has loaded stands
 * where its car was at the same moment after GO, and fades out at its finish. A ghost picked or dropped mid-run shows or goes at once.
 */
export function createPickedGhosts(scene: THREE.Scene, wheelGeometry: WheelGeometry, envMap: THREE.Texture) {
  const cars = createGhostCars(wheelGeometry, envMap);
  const pool: Array<GhostCar & { run: GhostRun | null }> = [];
  const hideAll = () => pool.forEach((car) => car.setOpacity(0));
  return {
    hide: hideAll,
    /** Stands these runs' ghosts at this race time; `shown` false hides them all, as in the countdown. `eye` is the camera, for the names. */
    update(runs: GhostRun[], time: number, shown: boolean, car: THREE.Vector3, eye: THREE.Vector3) {
      runs.forEach((run, i) => {
        const ghost = (pool[i] ??= Object.assign(cars.make(i), { run: null as GhostRun | null }));
        if (!ghost.group.parent) scene.add(ghost.group);
        if (!shown) return ghost.setOpacity(0);
        if (ghost.run !== run) {
          ghost.run = run;
          ghost.setColors(run.paint, run.accent);
          ghost.setName(run.username);
        }
        const end = replayEnd(run.replay);
        placeGhost(ghost.group, run.replay, Math.min(time, end));
        const fade = time <= end ? 1 : Math.max(0, 1 - (time - end) / FADE);
        ghost.setOpacity(ghost.group.position.distanceToSquared(car) < CLEAR ** 2 ? 0 : GHOST_OPACITY * fade, eye);
      });
      for (let i = runs.length; i < pool.length; i++) pool[i].setOpacity(0);
    },
    stats: cars.stats,
    dispose: cars.dispose,
  };
}