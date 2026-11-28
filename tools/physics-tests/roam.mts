// Random drives over the grass round each track, into whatever is there: nothing may fling the car or let it sink through.
import * as THREE from "three";
import RAPIER from "@dimforge/rapier3d-deterministic-compat";
import { STEP, createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack, WALL } from "../../src/engine/threejs/game/track.ts";
import { GROUND_Y } from "../../src/engine/threejs/game/grass.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { scenerySolids } from "../../src/engine/threejs/game/rapier/scenery.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
import { unroll } from "../../src/engine/threejs/game/rapier/mapping.ts";
await RAPIER.init();
let seed = 7; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
const u = { s: 0, lat: 0, x: 0, y: 0, z: 0, free: false, sectionS: NaN, sectionLat: NaN, sectionAbove: NaN };
let bad = 0, total = 0, hits = 0;
for (const def of TRACKS) {
  const track = createTrack(def); const out: string[] = [];
  const w = buildWorld(RAPIER, track); const solids = scenerySolids(track);
  const inside = (x, z) => solids.some((o) => { if (o.kind !== "box") return Math.hypot(o.a.x - x, o.a.z - z) < o.radius + 2.5; const d = new THREE.Vector3(x - o.at.x, 0, z - o.at.z).applyQuaternion(o.turn.clone().invert()); return Math.abs(d.x) < o.half.x + 2.5 && Math.abs(d.z) < o.half.z + 2.5 && o.at.y - o.half.y < 1.5; });
  for (let k = 0; k < 40; k++) {
    const s = 20 + rand() * (track.roadEnd - 40); track.world(s, fr);
    const side = rand() < 0.5 ? -1 : 1, lat = side * (track.half(s) + WALL + 2 + rand() * 60);
    const sx = fr.x - Math.cos(fr.heading) * lat, sz = fr.z + Math.sin(fr.heading) * lat;
    unroll(track, sx, GROUND_Y, sz, s, u, true);
    if (!u.free && Math.abs(u.lat) < track.half(u.s) + WALL + 2) continue;
    const startsInside = inside(sx, sz);
    const b = createBody(); spawnBody(b, track, s);
    const yaw = rand() * Math.PI * 2, kmh = 50 + rand() * 150;
    b.free = true; b.x = sx; b.z = sz; b.y = GROUND_Y + 0.05; b.yaw = yaw; b.pitch = b.roll = 0; b.vx = Math.sin(yaw) * kmh / 3.6; b.vz = Math.cos(yaw) * kmh / 3.6; b.vy = 0;
    placeCar(w, b);
    const r = createReport(); let t = 0, peak = -1e9, low = 1e9, stopped = false, last = -1;
    while (t < 3) {
      stepCarWorld(w, b, 0, 1, 0, r, false); t += STEP;
      const p = w.chassis.translation(), v = w.chassis.linvel(); const sp = Math.hypot(v.x, v.y, v.z);
      if (last >= 0 && sp < last - 8) stopped = true; last = sp;
      peak = Math.max(peak, p.y - GROUND_Y); low = Math.min(low, p.y - GROUND_Y);
      if (!Number.isFinite(p.y)) { peak = NaN; break; }
    }
    total++; if (stopped) hits++;
    if (startsInside) { if (!(peak < 6)) console.log(`  (started inside a stand or arch at s${s.toFixed(0)}: thrown out, peak ${peak.toFixed(1)})`); continue; }
    // Ramps and jumps are on the road; out here the car may ride up onto something low, but not fly.
    if (!(peak < 6) || low < -0.6) { bad++; out.push(`  s${s.toFixed(0)} lat ${lat.toFixed(0)} ${kmh.toFixed(0)}km/h: peak ${peak.toFixed(1)} low ${low.toFixed(2)}`); }
  }
  w.free();
  console.log(`track ${def.id}:${out.length ? "\n" + out.join("\n") : " clean"}`);
}
console.log(`${bad}/${total} flagged; ${hits} runs hit something hard`);
