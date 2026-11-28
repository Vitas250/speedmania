// From the grass beside each track's straight, into the outside of the barrier: at angles and speeds, forward and reversing.
import RAPIER from "@dimforge/rapier3d-deterministic-compat";
import * as THREE from "three";
import { STEP, createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack, createFrame, WALL } from "../../src/engine/threejs/game/track.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { scenerySolids } from "../../src/engine/threejs/game/rapier/scenery.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
await RAPIER.init();
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
let bad = 0, total = 0;
for (const def of TRACKS) {
  const track = createTrack(def);
  // Plain straight road, every 20 m (not on loops, wall rides, ramps, the bridge, or near the ends).
  const candidates = []; for (let s = 60; s < track.roadEnd - 60; s += 20) { if (track.special(s - 30) || track.special(s + 30) || track.rampHeight(s) || (def.bridge && s > def.bridge.s0 - 50 && s < def.bridge.s1 + 50)) continue; const a = createFrame(), c = createFrame(); track.frame(s - 15, a); track.frame(s + 15, c); if (a.fx * c.fx + a.fz * c.fz < 0.998) continue; candidates.push(s); }
  const out = []; const solids = scenerySolids(track); let skipped = 0;
  // Whether a car standing at (x, z) would be inside something solid (a stand beside the barrier, an arch's foot).
  const inside = (x, z) => solids.some((o) => { if (o.kind !== "box") return Math.hypot(o.a.x - x, o.a.z - z) < o.radius + 2.5; const d = new THREE.Vector3(x - o.at.x, 0, z - o.at.z).applyQuaternion(o.turn.clone().invert()); return Math.abs(d.x) < o.half.x + 2.5 && Math.abs(d.z) < o.half.z + 2.5 && o.at.y - o.half.y < 1.5; });
  for (const side of [1, -1]) for (const ang of [10, 30, 60]) for (const kmh of [40, 120, -40]) {
    const th = ang * Math.PI / 180; let s0 = null;
    for (const s of candidates) { track.at(s, fr); const lat = side * (track.half(s) + WALL + 1.6 + 6 * Math.tan(th)); if (!inside(fr.x - Math.cos(fr.heading) * lat, fr.z + Math.sin(fr.heading) * lat)) { s0 = s; break; } }
    if (s0 === null) { skipped++; continue; }
    const w = buildWorld(RAPIER, track); const b = createBody(); spawnBody(b, track, s0);
    track.at(s0, fr); const half = track.half(s0), lat = side * (half + WALL + 1.6 + 6 * Math.tan(th));
    b.x = fr.x - Math.cos(fr.heading) * lat; b.z = fr.z + Math.sin(fr.heading) * lat; b.lat = lat; b.y = -0.6 + 0.05;
    // Heading toward the wall (or, reversing, tail toward it).
    const toward = kmh > 0 ? 1 : -1; b.yaw = fr.heading + side * th * toward; const v = kmh / 3.6; b.vx = Math.sin(b.yaw) * v; b.vz = Math.cos(b.yaw) * v;
    placeCar(w, b);
    const r = createReport(); let t = 0, peak = -1e9, through = false, flipped = false, hit = false;
    while (t < 3) {
      const vk = (Math.sin(b.yaw) * b.vx + Math.cos(b.yaw) * b.vz) * 3.6;
      stepCarWorld(w, b, 0, kmh > 0 && vk < kmh ? 1 : 0, kmh < 0 ? 1 : 0, r, false); t += STEP;
      if (r.wall) hit = true;
      peak = Math.max(peak, w.chassis.translation().y);
      if (Math.abs(b.lat) < half) through = true;
      if (Math.abs(b.roll) > 1.4 || Math.abs(b.pitch) > 1.2) flipped = true;
    }
    w.free(); total++;
    const flags = []; if (peak > 1.4) flags.push(`LAUNCH${peak.toFixed(1)}m`); if (through) flags.push("THROUGH"); if (flipped) flags.push("FLIP"); if (!hit) flags.push("no-hit");
    if (flags.some((f) => f !== "no-hit")) bad++;
    if (flags.length) out.push(`  side ${side} ${ang}° ${kmh}km/h: peak ${peak.toFixed(2)} ${flags.join(" ")}`);
  }
  console.log(`track ${def.id}: ${18 - skipped} runs${out.length ? "\n" + out.join("\n") : ", all clean"}`);
}
console.log(`${bad}/${total} flagged`);
