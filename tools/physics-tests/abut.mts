// Under track 8's bridge, on the grass, driving back toward the ramp's solid end (and on tracks 14, 15): where does it stop?
import { RAPIER, STEP } from "./lib.mts";
import { createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack, sideFoot } from "../../src/engine/threejs/game/track.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
import { GRASS_TOP } from "../../src/engine/threejs/game/rapier/colliders.ts";
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
for (const id of [8, 14, 15]) { const def = TRACKS.find((d) => d.id === id)!; const track = createTrack(def); const b0 = (def as any).bridge.s0;
  let end = b0; while (sideFoot(track, end) < -2) end++;
  for (const kmh of [30, 90]) for (const lat of [0, 5]) {
    const s0 = end + 40; track.at(s0, fr);
    const w = buildWorld(RAPIER, track); const b = createBody(); spawnBody(b, track, s0);
    b.free = true; b.x = fr.x - Math.cos(fr.heading) * lat; b.z = fr.z + Math.sin(fr.heading) * lat; b.y = GRASS_TOP + 0.05; b.yaw = fr.heading + Math.PI; b.pitch = 0; b.roll = 0;
    const v = kmh / 3.6; b.vx = Math.sin(b.yaw) * v; b.vz = Math.cos(b.yaw) * v; placeCar(w, b);
    const r = createReport(); let topY = -9, lowest = 9;
    for (let t = 0; t < 4; t += STEP) { stepCarWorld(w, b, 0, 0.6, 0, r, false); const p = w.chassis.translation(); topY = Math.max(topY, p.y - GRASS_TOP); }
    const p = w.chassis.translation(); w.free();
    console.log(`track ${id}: solid ramp ends at s${end} (road ${track.ground(end, 0).toFixed(1)} m); from s${s0} lat${lat} at ${kmh} km/h backward: ends s${b.s.toFixed(0)} lat${b.lat.toFixed(1)} height ${(p.y - GRASS_TOP).toFixed(2)} m, highest ${topY.toFixed(2)} m, ${b.free ? "free" : "mapped"}`);
  } }
