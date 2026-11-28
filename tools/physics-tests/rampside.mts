// Off every ramp and pier toward the side: no wall may push a car that is higher than the drawn wall (invisible walls), and a
// car flying high over the barrier goes over it.
import RAPIER from "@dimforge/rapier3d-deterministic-compat";
import * as THREE from "three";
import { STEP, createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack, WALL } from "../../src/engine/threejs/game/track.ts";
import { CAP_TOP } from "../../src/engine/threejs/game/borders.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { CAR_HULL, carSidePoints } from "../../src/engine/threejs/game/carShape.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
import { unroll } from "../../src/engine/threejs/game/rapier/mapping.ts";
await RAPIER.init();
const RIDE = 0.62;
// The car's lowest points: its tyres' bottoms and the hull's bottom corners.
const low = [...CAR_HULL.map(([x, y, z]) => new THREE.Vector3(x, (y < 0.5 ? 0.02 : y) - RIDE, z)), ...[1, -1].flatMap((s) => carSidePoints().map(([x, y, z]) => new THREE.Vector3(s * x, y - RIDE, z)))];
const where = { s: 0, lat: 0, x: 0, y: 0, z: 0, free: false, sectionS: NaN, sectionLat: NaN, sectionAbove: NaN };
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
let invisible = 0, total = 0, over = 0;
for (const def of TRACKS) {
  const track = createTrack(def); if (!track.ramps.length) continue; const out = [];
  const w = buildWorld(RAPIER, track);
  for (const ramp of track.ramps) for (const side of [1, -1]) for (const kmh of [150, 250, 350]) for (const steer of [0.15, 0.4]) {
    const s0 = ramp.s0 - 60; if (s0 < 5 || track.special(s0)) continue;
    const b = createBody(); spawnBody(b, track, s0); track.at(s0, fr);
    const lat = side * (track.half(s0) - 2.5); b.x = fr.x - Math.cos(fr.heading) * lat; b.z = fr.z + Math.sin(fr.heading) * lat; b.lat = lat;
    const v = kmh / 3.6; b.vx = Math.sin(b.yaw) * v; b.vz = Math.cos(b.yaw) * v; placeCar(w, b);
    const r = createReport(); let t = 0, bad = "", crossed = false;
    while (t < 4 && b.s < ramp.s1 + 200) {
      const vk = Math.hypot(b.vx, b.vz) * 3.6;
      // Steer toward this side's wall once at the ramp.
      stepCarWorld(w, b, b.s > ramp.s0 - 5 ? side * steer : 0, vk < kmh ? 1 : 0, 0, r); t += STEP;
      if (!b.free && Math.abs(b.lat) > track.half(b.s) + WALL + 1.5) crossed = true;
      if (w.wall.touching && !bad) {
        // The car's lowest point over the road (the road itself: walls don't rise with ramps).
        const rr = w.chassis.rotation(), p = w.chassis.translation(); const q = new THREE.Quaternion(rr.x, rr.y, rr.z, rr.w);
        let lowest = Infinity;
        for (const l of low) { const pt = l.clone().applyQuaternion(q).add(new THREE.Vector3(p.x, p.y, p.z)); unroll(track, pt.x, pt.y, pt.z, b.s, where); if (where.free) continue; lowest = Math.min(lowest, where.y - (track.ground(where.s, where.lat) - track.rampHeight(where.s))); }
        if (lowest > CAP_TOP + 0.1) bad = `pushed by a wall ${(lowest - CAP_TOP).toFixed(2)} m under the car (s ${b.s.toFixed(0)}, ramp ${ramp.s0}-${ramp.s1}${ramp.pier ? " pier" : ""})`;
      }
    }
    total++; if (crossed) over++;
    if (bad) { invisible++; out.push(`  side ${side} ${kmh}km/h steer ${steer}: INVISIBLE WALL ${bad}`); }
  }
  w.free();
  console.log(`track ${def.id}: ${track.ramps.length} ramps${out.length ? "\n" + out.join("\n") : ", no invisible walls"}`);
}
console.log(`${invisible}/${total} runs pushed by an invisible wall; ${over} runs flew over the barrier`);
