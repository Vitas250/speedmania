// What touching a wall costs at high speed.
//  1. Glancing hits: on a long straight, the car aimed at the wall at a shallow angle, hands off, throttle held: speed lost
//     between just before the hit and half a second after it.
//  2. Riding a wall round a bend: the car runs along the bend's outer wall at full throttle and lets the wall turn it (no
//     steering), against a clean run through the same bend steered round it off the wall: the speed each has 150 m on, and
//     the time each takes. Riding the wall must cost more than driving the bend clean.
import { RAPIER, STEP, wrap } from "./lib.mts";
import { createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack } from "../../src/engine/threejs/game/track.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
const place = (track: any, b: any, s: number, lat: number, yaw: number, kmh: number) => {
  track.at(s, fr); b.x = fr.x - Math.cos(fr.heading) * lat; b.z = fr.z + Math.sin(fr.heading) * lat; b.lat = lat; b.y = track.ground(s, lat); b.roll = Math.atan(fr.tanBank) * Math.cos(yaw); b.yaw = fr.heading + yaw;
  const v = kmh / 3.6; b.vx = Math.sin(b.yaw) * v; b.vz = Math.cos(b.yaw) * v;
};
// 1. Glancing hits on track 1 (straight with parallel walls from s100 to s220).
{
  const track = createTrack(TRACKS[0]);
  const rows: string[] = [];
  for (const angle of [3, 6, 10, 15, 25]) for (const kmh of [300, 480]) {
    const w = buildWorld(RAPIER, track), b = createBody(); spawnBody(b, track, 110);
    const yaw = (-angle * Math.PI) / 180, lat = track.half(110) - 1.3 - Math.tan(-yaw) * 25;
    place(track, b, 110, lat, yaw, kmh); placeCar(w, b);
    const r = createReport(); let before = 0, hitAt = -1, after = 0;
    for (let t = 0; t < 2; t += STEP) {
      const v = Math.hypot(b.vx, b.vz) * 3.6;
      stepCarWorld(w, b, 0, 1, 0, r);
      if (hitAt < 0 && w.wall.touching) { hitAt = t; before = v; }
      if (hitAt >= 0 && t - hitAt <= 0.5) after = Math.hypot(b.vx, b.vz) * 3.6;
    }
    w.free();
    rows.push(`${angle}° at ${kmh}: ${hitAt < 0 ? "no hit" : `-${(before - after).toFixed(0)} km/h (${((1 - after / before) * 100).toFixed(1)}%)`}`);
  }
  console.log("glancing hits: " + rows.join("; "));
}
// 2. Riding the outer wall round bends.
let riderFaster = 0, total = 0;
for (const [id, s0] of (process.env.BENDS ?? "14:4560,2:900,11:2300,6:1200").split(",").map((p) => p.split(":").map(Number))) {
  const track = createTrack(TRACKS.find((d) => d.id === id)!);
  track.at(s0 + 60, fr); const h1 = fr.heading; track.at(s0, fr); const turn = wrap(h1 - fr.heading);
  const outer = turn > 0 ? -1 : 1; // the bend's outer side, in lat
  for (const kmh of [330, 430]) {
    const result: string[] = [];
    const times: number[] = [];
    for (const mode of ["wall", "clean", "ride"]) {
      const w = buildWorld(RAPIER, track), b = createBody(); spawnBody(b, track, s0);
      place(track, b, s0, mode !== "clean" ? outer * (track.half(s0) - 1.3) : 0, 0, kmh); placeCar(w, b);
      const r = createReport(); let t = 0, touched = 0, lostTouching = 0;
      while (t < 6 && b.s < s0 + 150) {
        track.at(b.s + 25, fr);
        const steer = mode === "wall" ? 0 : mode === "ride" ? -Math.sign(turn) * 0.5 : Math.max(-1, Math.min(1, -(wrap(fr.heading - b.yaw) * 3 + b.lat * 0.08)));
        const vb = Math.hypot(b.vx, b.vz); stepCarWorld(w, b, steer, 1, 0, r); t += STEP; if (w.wall.touching) { touched += STEP; lostTouching += vb - Math.hypot(b.vx, b.vz); }
      }
      const v = Math.hypot(b.vx, b.vz) * 3.6; w.free();
      times.push(t);
      result.push(`${mode} ${b.s >= s0 + 150 ? t.toFixed(3) + " s" : "DNF"} exit ${v.toFixed(0)} km/h touching ${touched.toFixed(2)} s${touched > 0.1 ? ` (${((lostTouching * 3.6) / touched).toFixed(0)} km/h lost a second touching)` : ""}`);
    }
    total++; if (times[0] < times[1]) riderFaster++;
    console.log(`track ${id} bend at s${s0} (${(turn * 57.3).toFixed(0)}° over 60 m) from ${kmh} km/h: ${result.join(" | ")}${times[0] < times[1] ? "  <<< riding the wall is faster" : ""}`);
  }
}
console.log(`${riderFaster}/${total} bends where riding the wall is faster than driving it clean`);
