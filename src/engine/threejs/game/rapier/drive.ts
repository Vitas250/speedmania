import type RAPIER_NS from "@dimforge/rapier3d-deterministic-compat";
import * as THREE from "three";
import { createDrive } from "../drive.ts";
import { STEP, createReport, type CarBody, type StepReport } from "../physics.ts";
import type { Track } from "../track.ts";
import { buildWorld, placeCar, stepCarWorld, type CarWorld, type Skid } from "./car.ts";

type Rapier = typeof RAPIER_NS;

let loading: Promise<Rapier> | null = null;
/** Loads Rapier once: its WebAssembly comes in its own file, fetched only when the trial is on. */
export function loadRapier() {
  loading ??= import("@dimforge/rapier3d-deterministic-compat").then(async (module) => {
    const R = module.default;
    await R.init();
    return R;
  });
  return loading;
}

/**
 * The game's drive (see drive.ts), with the car driven by Rapier instead of the game's own physics: the same steps of STEP,
 * the same clock, the same car body for the rest of the game to read. Until Rapier has loaded, it drives exactly as the game's
 * own drive does.
 */
export function createRapierDrive(body: CarBody) {
  const classic = createDrive(body);
  const POSE = ["x", "y", "z", "yaw", "pitch", "roll", "s"] as const;
  const shown = classic.shown,
    before = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, s: 0, free: false },
    step = createReport(),
    report = createReport();
  let R: Rapier | null = null,
    car: CarWorld | null = null,
    placed = false,
    steps = 0,
    clock = 0;
  /** The tyres' marks for each step since they were last taken (see takeSkids). */
  let skids: Skid[][] = [];
  void loadRapier().then((rapier) => void (R = rapier));

  const active = (track: Track) => R !== null;
  /** The car's world for this track, built when the track changes. */
  const worldFor = (track: Track) => {
    if (car?.track !== track) {
      car?.free();
      car = buildWorld(R!, track);
      placed = false;
    }
    if (!placed) {
      // Put down at rest on the road (the start, a respawn), the car sits on it as it leans: level on a banked turn, its floor
      // would be in the road on the high side.
      if (!body.free && body.grounded && !body.roll && !body.vx && !body.vy && !body.vz) body.roll = Math.atan(track.at(body.s, spot).tanBank);
      placeCar(car, body);
      placed = true;
    }
    return car;
  };

  return {
    shown,
    /** Whether Rapier is driving the car on this track. */
    rapierOn: (track: Track) => active(track),
    clock: () => clock,
    /** The gear the car is in and whether it is changing gear, while Rapier drives it (see gearbox.ts). */
    gearbox: (track: Track) => (active(track) && car?.track === track ? { gear: car.gear, shifting: car.shifting > 0 } : null),
    /** The tyres' marks for each step since this was last asked, all four tyres each step (see skidMarks.ts). */
    takeSkids() {
      const taken = skids;
      skids = [];
      return taken;
    },
    reset() {
      classic.reset();
      steps = clock = 0;
    },
    /** The car was put somewhere in an instant: Rapier's car goes there too, at rest. */
    place() {
      classic.place();
      for (const key of POSE) before[key] = body[key];
      placed = false;
    },
    advance(dt: number, track: Track, steer: number, accel: number, brake: number, pressed: boolean, each?: (from: number, start: number) => void): StepReport {
      if (!active(track)) {
        const result = classic.advance(dt, track, steer, accel, brake, pressed, each);
        clock = classic.clock();
        return result;
      }
      const w = worldFor(track);
      clock += dt;
      report.landed = report.turbo = report.wall = false;
      report.crash = report.impact = 0;
      for (; steps * STEP <= clock; steps++) {
        for (const key of POSE) before[key] = body[key];
        before.free = body.free;
        stepCarWorld(w, body, steer, accel, brake, step, pressed);
        skids.push(w.skids.map((skid) => ({ ...skid })));
        report.speed = step.speed;
        report.rolling = step.rolling;
        report.landed ||= step.landed;
        report.impact = Math.max(report.impact, step.impact);
        report.turbo ||= step.turbo;
        report.wall ||= step.wall;
        report.crash = Math.max(report.crash, step.crash);
        each?.(before.s, steps * STEP);
      }
      // Between a pose on the unrolled course and a free one in the world (see mapping.ts) there is nothing to blend: it is shown
      // where it is.
      const t = before.free === body.free ? clock / STEP - (steps - 1) : 1;
      for (const key of POSE) shown[key] = before[key] + (body[key] - before[key]) * t;
      // The turn between the two steps as one rotation, the short way round: blending the three angles one by one would spin a
      // car lying on its roof through a whole turn when its roll flips between +180° and -180°, or one standing on its tail
      // when its heading and roll swap places.
      from.setFromEuler(euler.set(-before.pitch, before.yaw, -before.roll, "YXZ"));
      to.setFromEuler(euler.set(-body.pitch, body.yaw, -body.roll, "YXZ"));
      euler.setFromQuaternion(from.slerp(to, t), "YXZ");
      shown.pitch = -euler.x;
      shown.roll = -euler.z;
      // The heading runs on round and round (see car.ts): kept continuous from the last step's.
      shown.yaw = before.yaw + wrap(euler.y - before.yaw);
      return report;
    },
  };
}

const spot = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const from = new THREE.Quaternion(),
  to = new THREE.Quaternion(),
  euler = new THREE.Euler();
