// Every track at full throttle, steering only (no braking), and with a braking driver that slows for what the road ahead
// allows: lap time, top speed, wall hits, flips, falls.
import { RAPIER, STEP, wrap } from "./lib.mts";
import { createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack } from "../../src/engine/threejs/game/track.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 }, fr2 = { ...fr };
const only = process.env.TRACKS ? process.env.TRACKS.split(",").map(Number) : null;
const CAP = Number(process.env.CAP ?? 1e9);
for (const def of TRACKS.filter((d) => !only || only.includes(d.id))) {
  const track = createTrack(def);
  const b = createBody(); spawnBody(b, track, track.startS);
  b.x += Number(process.env.JIT ?? 0); const w = buildWorld(RAPIER, track); placeCar(w, b);
  const r = createReport(); let t = 0, crashes = 0, maxCrash = 0, flips = 0, wasFlipped = false, frees = 0, top = 0, drifts = 0, wasDrift = false, minY = 1e9;
  while (t < 200 && b.s < track.finishS) {
    track.at(b.s + 18, fr); const lk = wrap(fr.heading - b.yaw);
    const steer = Math.max(-1, Math.min(1, -(lk * 3 + b.lat * 0.06)));
    const vk = Math.hypot(b.vx, b.vz) * 3.6; top = Math.max(top, vk);
    stepCarWorld(w, b, steer, vk < CAP ? 1 : 0, vk > CAP + 15 ? 1 : 0, r); t += STEP;
    if (r.crash > 15) { crashes++; maxCrash = Math.max(maxCrash, r.crash); if (process.env.EV) console.log(`  crash t${t.toFixed(2)} s${b.s.toFixed(0)} lat${b.lat.toFixed(1)} ${vk.toFixed(0)}kmh crash${(r.crash*3.6).toFixed(0)} roll${(b.roll*57.3).toFixed(0)} pitch${(b.pitch*57.3).toFixed(0)} free${b.free}`); }
    const flipped = Math.abs(b.roll) > 1.6; if (flipped && !wasFlipped) { flips++; if (process.env.EV) console.log(`  flip t${t.toFixed(2)} s${b.s.toFixed(0)} lat${b.lat.toFixed(1)} ${vk.toFixed(0)}kmh`); } wasFlipped = flipped;
    if (b.free) frees++;
    if (w.drifting && !wasDrift) drifts++; wasDrift = !!w.drifting;
  }
  w.free();
  console.log(`track ${def.id}${track.warped ? "*" : " "}: ${b.s >= track.finishS ? t.toFixed(1) + "s" : "DNF@" + b.s.toFixed(0) + "/" + track.finishS.toFixed(0)} top ${top.toFixed(0)} crashes${crashes}${maxCrash ? "(max" + (maxCrash * 3.6).toFixed(0) + "kmh)" : ""}${flips ? " FLIPS" + flips : ""}${frees ? " free" + frees : ""}${drifts ? " slides" + drifts : ""}`);
}
