import RAPIER from "@dimforge/rapier3d-deterministic-compat";
import { STEP, createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack } from "../../src/engine/threejs/game/track.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
await RAPIER.init();
export { RAPIER, STEP };
export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** A flat 160 m wide straight, `len` long, with optional turbo spans and a No-Grip stretch. */
export function pad(len = 30000, extra: any = {}) {
  return createTrack({ id: 99, name: "pad", champion: 60000, sky: "midday", segments: [{ len }], half: 600, checkpoints: [len - 200], vaults: [], ...extra } as any);
}
/** Runs a car on a track from s0 at kmh, inputs(t, b, w) → [steer, accel, brake]; each(t, b, w) after each step; stops when stop() true. */
export function run(track: any, s0: number, kmh: number, inputs: any, secs: number, each?: any) {
  const w = buildWorld(RAPIER, track); const b = createBody(); spawnBody(b, track, s0);
  if (track.def.id === 99) { const gone: any[] = []; w.world.forEachCollider((c: any) => { const sh = c.shape; if (c.parent()?.isFixed() && (sh.type === RAPIER.ShapeType.Capsule || (sh.type === RAPIER.ShapeType.Cuboid && sh.halfExtents.x < 1000))) gone.push(c); }); for (const c of gone) w.world.removeCollider(c, false); }
  const v = kmh / 3.6; b.vx = Math.sin(b.yaw) * v; b.vz = Math.cos(b.yaw) * v; placeCar(w, b);
  const r = createReport(); let t = 0;
  while (t < secs) {
    const [steer, accel, brake] = inputs(t, b, w);
    stepCarWorld(w, b, steer, accel, brake, r, brake > 0); t += STEP;
    if (each?.(t, b, w, r) === true) break;
  }
  w.free();
  return { b, t };
}
export const kmh = (b: any) => Math.hypot(b.vx, b.vz) * 3.6;
