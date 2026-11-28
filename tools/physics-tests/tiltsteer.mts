// A car coming down on the road on its side, or on its tail, slowly (after a crash), with the steering held left, right or
// not at all: on its side the steering must not turn it (the tyres in the air cannot). Measures how differently the three
// tumble: the most the car's own spin differs between steering left and right while it leans more than 40°, and the flips.
import { RAPIER, STEP } from "./lib.mts";
import * as THREE from "three";
import { createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack } from "../../src/engine/threejs/game/track.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
const track = createTrack(TRACKS.find((d) => d.id === 15)!);
const q = new THREE.Quaternion(), up = new THREE.Vector3();
let worst = 0, flagged = 0, total = 0;
for (const roll of [40, 55, 70, 85]) for (const pitch of [0, 35, 65]) for (const kmh of [40, 80]) {
  const trace: Array<Array<{ x: number; y: number; z: number; lean: boolean }>> = [];
  const flips: number[] = [], grounded: number[] = [];
  for (const steer of [-1, 1, 0]) {
    const w = buildWorld(RAPIER, track), b = createBody(); spawnBody(b, track, 3650);
    b.y += 1.6; b.roll = (roll * Math.PI) / 180; b.pitch = (pitch * Math.PI) / 180;
    const v = kmh / 3.6; b.vx = Math.sin(b.yaw) * v; b.vz = Math.cos(b.yaw) * v; placeCar(w, b);
    const r = createReport(), path: Array<{ x: number; y: number; z: number; lean: boolean }> = [];
    let f = 0, was = false, g = 0;
    for (let t = 0; t < 2; t += STEP) {
      stepCarWorld(w, b, steer, 1, 0, r);
      const rr = w.chassis.rotation(); q.set(rr.x, rr.y, rr.z, rr.w); up.set(0, 1, 0).applyQuaternion(q);
      const lean = up.y < Math.cos((40 * Math.PI) / 180), av = w.chassis.angvel();
      if (lean && b.grounded) g++;
      path.push({ x: av.x, y: av.y, z: av.z, lean });
      const flipped = up.y < 0; if (flipped && !was) f++; was = flipped;
    }
    w.free(); trace.push(path); flips.push(f); grounded.push(g);
  }
  // The difference in spin between steering left and right, over steps where both cars lean more than 40°.
  let diff = 0;
  for (let i = 0; i < trace[0].length; i++) {
    const a = trace[0][i], c = trace[1][i];
    if (!a.lean || !c.lean) break;
    diff = Math.max(diff, Math.hypot(a.x - c.x, a.y - c.y, a.z - c.z));
  }
  total++; worst = Math.max(worst, diff);
  const flag = diff > 1;
  if (flag) flagged++;
  if (flag || process.env.ALL) console.log(`roll ${roll}° pitch ${pitch}° ${kmh} km/h: spin differs by up to ${diff.toFixed(1)} rad/s left vs right while leaning; flips L/R/none ${flips.join("/")}; leaning on a wheel ${grounded.join("/")} steps${flag ? "  <<<" : ""}`);
}
console.log(`${flagged}/${total} drops where the steering turns a leaning car; worst ${worst.toFixed(1)} rad/s`);
