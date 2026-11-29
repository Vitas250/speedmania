// Reversing after a drift: a car that braked and steered into a drift toward a wall, stopped, then holds the brake to
// reverse. The drift must fade out and the car reverse at full speed (a drift still fading as the car started backward
// was held for good: the car reversed at 3-4 km/h).
import { RAPIER, STEP } from "./lib.mts";
import { createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack } from "../../src/engine/threejs/game/track.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
let bad = 0, total = 0;
for (const id of [15, 14, 1]) for (const kmh of [200, 250, 300]) for (const steer of [0.8, -0.8]) {
  const track = createTrack(TRACKS.find((d) => d.id === id)!);
  // Reversing out the way a driver would: straight, or steering either way, whichever gets the car going (a car left with its
  // tail against a wall at an angle has to steer out); and the drift it ended with, which must be gone either way.
  let best = 0, driftLeft = 0;
  for (const back of [0, 0.6, -0.6]) {
    const w = buildWorld(RAPIER, track), b = createBody(); spawnBody(b, track, track.roadEnd - 120);
    const v = kmh / 3.6; b.vx = Math.sin(b.yaw) * v; b.vz = Math.cos(b.yaw) * v; placeCar(w, b);
    const r = createReport();
    for (let t = 0; t < 1.2; t += STEP) stepCarWorld(w, b, t < 0.6 ? steer : 0, 1, 1, r, true);
    let fastest = 0;
    for (let t = 0; t < 5; t += STEP) { stepCarWorld(w, b, back, 0, 1, r, true); fastest = Math.max(fastest, -(b.vx * Math.sin(b.yaw) + b.vz * Math.cos(b.yaw)) * 3.6); }
    best = Math.max(best, fastest); driftLeft = Math.max(driftLeft, w.drift);
    w.free();
  }
  total++; const flag = best < 20 || driftLeft > 0.2; if (flag) bad++;
  if (flag || process.env.ALL) console.log(`track ${id} ${kmh} km/h steer ${steer}: fastest reverse ${best.toFixed(0)} km/h, drift left ${driftLeft.toFixed(2)}${flag ? "  <<<" : ""}`);
}
console.log(`${bad}/${total} runs where the car could not reverse after a drift`);
