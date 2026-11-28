// Track 12's first wall ride: the car resting at the foot of the face against the barrier, facing along the road, then full
// throttle, steered to hold its line; measures how smoothly it pulls away.
import RAPIER from "@dimforge/rapier3d-deterministic-compat";
import * as THREE from "three";
import { STEP, createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack, createFrame } from "../../src/engine/threejs/game/track.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
await RAPIER.init();
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
const [id, s0, lat0, secs, every] = process.argv.slice(2).map(Number);
const track = createTrack(TRACKS.find((d) => d.id === id));
const w = buildWorld(RAPIER, track); const b = createBody(); spawnBody(b, track, s0);
track.at(s0, fr); b.x = fr.x - Math.cos(fr.heading) * lat0; b.z = fr.z + Math.sin(fr.heading) * lat0; b.lat = lat0; b.y = track.ground(s0, lat0) + 0.05;
placeCar(w, b);
// Let it settle where it lies for a second.
const r = createReport(); let t = 0;
for (; t < 1; t += STEP) stepCarWorld(w, b, 0, 0, 0, r);
const hold = b.lat; let prevAbove = null, prevVn = 0, flips = 0, maxJump = 0, n = 0;
const q = new THREE.Quaternion(), F = createFrame();
console.log(`settled at lat${b.lat.toFixed(2)} above${(b.y - track.ground(b.s, b.lat)).toFixed(2)} roll${(b.roll * 57.3).toFixed(0)}`);
for (; t < 1 + secs; t += STEP) {
  track.at(b.s + 15, fr); const lk = wrap(fr.heading - b.yaw);
  const steer = Math.max(-1, Math.min(1, -(lk * 3 + (b.lat - hold) * 0.15)));
  stepCarWorld(w, b, steer, 1, 0, r);
  const above = b.y - track.ground(b.s, b.lat);
  // Speed off the road's face (in the road's own frame: the unrolled vy).
  const vn = b.vy;
  if (Math.sign(vn) !== Math.sign(prevVn) && Math.abs(vn - prevVn) > 1) flips++;
  maxJump = Math.max(maxJump, above);
  prevVn = vn;
  let wh = ""; for (let i = 0; i < 4; i++) wh += w.vehicle.wheelIsInContact(i) ? "o" : ".";
  if (n++ % (every || 6) === 0) console.log(`t${(t - 1).toFixed(2)} s${b.s.toFixed(1)} lat${b.lat.toFixed(2)} ${(Math.hypot(b.vx, b.vy, b.vz) * 3.6).toFixed(0)}kmh above${above.toFixed(2)} vOff${vn.toFixed(2)} roll${(b.roll * 57.3).toFixed(1)} pitch${(b.pitch * 57.3).toFixed(1)} ${wh}${w.wall.touching ? " WALL" : ""}${r.wall ? " touch" : ""}${b.free ? " FREE" : ""}`);
}
console.log(`off-the-road speed reversals >1m/s: ${flips}, highest above road ${maxJump.toFixed(2)}`);
