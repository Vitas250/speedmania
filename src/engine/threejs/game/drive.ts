import { STEP, createReport, stepCar, type CarBody, type StepReport } from "./physics.ts";
import type { Track } from "./track.ts";

const POSE = ["x", "y", "z", "yaw", "pitch", "roll", "s"] as const;
/** Where the car stands on the road and how it is turned. */
export type CarPose = Pick<CarBody, (typeof POSE)[number]>;
const pose = (): CarPose => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, s: 0 });

/**
 * Drives the car in whole steps of STEP however long each frame took, so the same driving gives the same run on every screen.
 * The steps run up to one ahead of the clock. `shown` is the car between the last two: where it is at the clock's time.
 */
export function createDrive(body: CarBody) {
  const before = pose(),
    shown = pose(),
    step = createReport(),
    report = createReport();
  let steps = 0,
    clock = 0;
  return {
    shown,
    /** Seconds the car has driven this run: the race clock reads this, so it never parts from the steps. */
    clock: () => clock,
    /** A new run: the clock at zero and no step driven. */
    reset() {
      steps = clock = 0;
    },
    /** The car was put somewhere in an instant: it is shown there, not on its way there. */
    place() {
      for (const key of POSE) before[key] = shown[key] = body[key];
    },
    /**
     * Moves the clock on by a frame and drives every step that starts by then. `pressed` is whether the brake is down at all,
     * which the air brake goes by. `each` hears of each step: where along the road it started, and when on the clock.
     * Returns what the frame's steps did between them.
     */
    advance(dt: number, track: Track, steer: number, accel: number, brake: number, pressed: boolean, each?: (from: number, start: number) => void): StepReport {
      clock += dt;
      report.landed = report.turbo = report.wall = false;
      report.crash = report.impact = 0;
      for (; steps * STEP <= clock; steps++) {
        for (const key of POSE) before[key] = body[key];
        stepCar(body, track, STEP, steer, accel, brake, step, pressed);
        report.speed = step.speed;
        report.rolling = step.rolling;
        report.landed ||= step.landed;
        report.impact = Math.max(report.impact, step.impact);
        report.turbo ||= step.turbo;
        report.wall ||= step.wall;
        report.crash = Math.max(report.crash, step.crash);
        each?.(before.s, steps * STEP);
      }
      // How far the clock is into the step driven last.
      const t = clock / STEP - (steps - 1);
      for (const key of POSE) shown[key] = before[key] + (body[key] - before[key]) * t;
      return report;
    },
  };
}