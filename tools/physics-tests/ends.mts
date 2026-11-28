// The walls across the road's ends stop the car, from the road and from the grass; and on the grass anywhere round the track
// (behind the start and past the finish especially) no side wall pushes the car unless one is really there.
import RAPIER from "@dimforge/rapier3d-deterministic-compat";
import * as THREE from "three";
import { STEP, createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack, WALL } from "../../src/engine/threejs/game/track.ts";
import { GROUND_Y } from "../../src/engine/threejs/game/grass.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
await RAPIER.init();
let seed = 11; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const only = process.env.TRACKS ? process.env.TRACKS.split(",").map(Number) : null;
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 }, P = new THREE.Vector3();
let bad = 0, total = 0, phantomRuns = 0, roams = 0;
for (const def of TRACKS.filter((d) => !only || only.includes(d.id))) {
  const track = createTrack(def); const out: string[] = [];
  // Every 0.5 m of the built road: its centre, heading and half width, to find real walls by brute force.
  const samples = []; for (let s = 0; s <= track.roadEnd; s += 0.5) { const p = new THREE.Vector3(); track.place(s, 0, 0, p); track.world(s, fr); samples.push({ s, x: p.x, y: p.y, z: p.z, h: fr.heading, half: track.half(s), special: track.special(s) }); }
  /** How far the nearest real wall face is from a world point (Infinity if none beside it). */
  const realWall = (x, y, z) => { let best = Infinity; for (const c of samples) { if (c.special) continue; const dx = x - c.x, dz = z - c.z; const along = dx * Math.sin(c.h) + dz * Math.cos(c.h); if (Math.abs(along) > 0.3) continue; const lat = Math.abs(-dx * Math.cos(c.h) + dz * Math.sin(c.h)); if (lat > c.half + WALL + 3) continue; best = Math.min(best, Math.abs(lat - c.half), Math.abs(lat - c.half - WALL)); } return best; };
  const w = buildWorld(RAPIER, track);
  // (a) Into each end wall from the road, forward and reversing, at a few speeds and across the road.
  for (const [end, s0, dir] of [["start", 25, -1], ["finish", track.roadEnd - 25, 1]] as const) for (const kmh of [30, 80, 150]) for (const off of [-0.6, 0, 0.6]) for (const reverse of [false, true]) {
    const b = createBody(); spawnBody(b, track, s0); track.at(s0, fr);
    const lat = off * track.half(s0); b.x = fr.x - Math.cos(fr.heading) * lat; b.z = fr.z + Math.sin(fr.heading) * lat; b.lat = lat;
    // Facing along the course; moving toward the end (backward if reversing into it).
    const facing = reverse ? -dir : dir; if (facing < 0) b.yaw += Math.PI;
    const v = (kmh / 3.6) * dir; b.vx = Math.sin(fr.heading) * v; b.vz = Math.cos(fr.heading) * v;
    placeCar(w, b);
    const r = createReport(); let t = 0, past = false;
    while (t < 3) { stepCarWorld(w, b, 0, reverse ? 0 : 1, reverse ? 1 : 0, r, reverse); t += STEP; if (end === "start" ? b.s < 0 : b.s > track.roadEnd) past = true; }
    total++; if (past) { bad++; out.push(`  ${end} ${kmh}km/h lat ${lat.toFixed(1)} ${reverse ? "reversing" : "forward"}: THROUGH (s ${b.s.toFixed(1)})`); }
  }
  // (b) Free drives on the grass: behind the start and past the finish, and all round.
  for (let k = 0; k < 36; k++) {
    let sx, sz;
    if (k < 24) { const atEnd = k % 2 ? 0 : track.roadEnd; track.world(atEnd, fr); const back = (k % 2 ? -1 : 1) * (5 + rand() * 50), side = (rand() - 0.5) * 80; sx = fr.x + Math.sin(fr.heading) * back - Math.cos(fr.heading) * side; sz = fr.z + Math.cos(fr.heading) * back + Math.sin(fr.heading) * side; }
    else { const s = rand() * track.roadEnd; track.world(s, fr); const lat = (rand() < 0.5 ? -1 : 1) * (track.half(s) + WALL + 3 + rand() * 40); sx = fr.x - Math.cos(fr.heading) * lat; sz = fr.z + Math.sin(fr.heading) * lat; }
    if (realWall(sx, 0, sz) < 3) continue;
    const b = createBody(); spawnBody(b, track, k < 24 ? (k % 2 ? 0 : track.roadEnd) : 0);
    const yaw = rand() * Math.PI * 2, kmh = 40 + rand() * 120;
    b.free = true; b.x = sx; b.z = sz; b.y = GROUND_Y + 0.05; b.yaw = yaw; b.pitch = b.roll = 0; b.vx = Math.sin(yaw) * kmh / 3.6; b.vz = Math.cos(yaw) * kmh / 3.6; b.vy = 0;
    placeCar(w, b);
    const r = createReport(); let t = 0, phantom = "";
    while (t < 3) {
      stepCarWorld(w, b, Math.sin(t * 2 + k), 1, 0, r, false); t += STEP;
      if (w.wall.touching && !phantom) { const p = w.chassis.translation(); const d = realWall(p.x, p.y, p.z); if (d > 3.5) phantom = `t${t.toFixed(2)} at ${p.x.toFixed(0)},${p.z.toFixed(0)} s ${b.s.toFixed(0)} lat ${b.lat.toFixed(1)} (nearest wall ${d === Infinity ? "none" : d.toFixed(1) + " m"})`; }
    }
    roams++; if (phantom) { phantomRuns++; out.push(`  grass ${k < 24 ? (k % 2 ? "behind start" : "past finish") : "beside"}: PHANTOM wall push ${phantom}`); }
  }
  w.free();
  console.log(`track ${def.id}:${out.length ? "\n" + out.join("\n") : " ends solid, no phantom walls"}`);
}
console.log(`${bad}/${total} end-wall runs through; ${phantomRuns}/${roams} grass drives pushed by a wall that isn't there`);
