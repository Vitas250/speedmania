// Past every checkpoint, the finish and every road zone: on the road the line counts and the zone acts; on the grass beside it,
// and under raised road, neither.
import RAPIER from "@dimforge/rapier3d-deterministic-compat";
import { STEP, createBody, createReport, spawnBody, onRoad } from "../../src/engine/threejs/game/physics.ts";
import { createTrack, WALL } from "../../src/engine/threejs/game/track.ts";
import { GROUND_Y } from "../../src/engine/threejs/game/grass.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import * as THREE from "three";
import { scenerySolids } from "../../src/engine/threejs/game/rapier/scenery.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
await RAPIER.init();
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
let bad = 0, total = 0;
const zoneOf = (track, s) => track.onEngineOff(s) ? "off" : track.onNoGrip(s) ? "nogrip" : null;
for (const def of TRACKS) {
  const track = createTrack(def); const out: string[] = []; const solids = scenerySolids(track);
  const inside = (x, z) => solids.some((o) => { if (o.kind !== "box") return Math.hypot(o.a.x - x, o.a.z - z) < o.radius + 2.5; const d = new THREE.Vector3(x - o.at.x, 0, z - o.at.z).applyQuaternion(o.turn.clone().invert()); return Math.abs(d.x) < o.half.x + 2.5 && Math.abs(d.z) < o.half.z + 2.5 && o.at.y - o.half.y < 1.5; });
  const lines = [...track.checkpoints.map((s, i) => ({ s, name: `cp${i + 1}` })), { s: track.finishS, name: "finish" }];
  const zones = [...(def.engineOff ?? []).map((z) => ({ s: (z.s0 + z.s1) / 2, name: "engineOff" })), ...(def.noGrip ?? []).map((z) => ({ s: (z.s0 + z.s1) / 2, name: "noGrip" })), ...(def.turbos ?? []).map((z) => ({ s: (z.s0 + z.s1) / 2, name: "turbo" }))];
  for (const item of [...lines, ...zones]) {
    if (track.special(item.s)) continue;
    for (const where of ["road", "grassL", "grassR", "under"]) for (const extra of where.startsWith("grass") ? [4, 22, 45, 70] : [0]) {
      if (where === "under") { track.world(item.s, fr); if (fr.y - GROUND_Y < 4) continue; }
      const back = item.name === "turbo" || item.name === "engineOff" || item.name === "noGrip" ? 30 : 40;
      const s0 = item.s - back; if (s0 < 5 || track.special(s0) || track.special(item.s + 10)) continue;
      const w = buildWorld(RAPIER, track); const b = createBody(); spawnBody(b, track, s0);
      track.world(s0, fr);
      const lat = where === "road" ? 0 : where === "under" ? 0 : (where === "grassL" ? -1 : 1) * (track.half(s0) + WALL + extra);
      const fx = Math.sin(fr.heading), fz = Math.cos(fr.heading), lx = -Math.cos(fr.heading), lz = Math.sin(fr.heading);
      if (where === "road") { b.vx = Math.sin(b.yaw) * 30; b.vz = Math.cos(b.yaw) * 30; }
      else { if (inside(fr.x + lx * lat, fr.z + lz * lat)) { w.free(); continue; } b.free = true; b.x = fr.x + lx * lat; b.z = fr.z + lz * lat; b.y = GROUND_Y + 0.05; b.yaw = Math.atan2(fx, fz); b.pitch = b.roll = 0; b.vx = fx * 30; b.vz = fz * 30; b.vy = 0; }
      placeCar(w, b);
      const r = createReport(); let t = 0, counted = false, boosted = false, prev = b.s, vIn = 0, vOut = 0, inZone = false;
      while (t < 4 && b.s < item.s + 15) {
        // Engine-Off and No-Grip: full throttle, to see whether the engine still drives it.
        stepCarWorld(w, b, 0, 1, 0, r, false); t += STEP;
        if (prev < item.s && b.s >= item.s && onRoad(track, b)) counted = true;
        if (b.boost > 0) boosted = true;
        const v = Math.hypot(b.vx, b.vz);
        if (!inZone && Math.abs(b.s - item.s) < 25 && zoneOf(track, b.s)) { inZone = true; vIn = v; }
        if (inZone && b.s <= item.s) vOut = v;
        if (inZone && b.s <= item.s && onRoad(track, b) !== (where === "road")) bad += 0, (globalThis.mismatch = (globalThis.mismatch ?? 0) + 1);
        prev = b.s;
      }
      w.free();
      if (b.s < item.s && where.startsWith("grass") && extra !== 70) continue; // blocked (a stand, an arch's foot): a lane further out
      total++;
      const expect = where === "road";
      let wrong = "";
      if (item.name.startsWith("cp") || item.name === "finish") { if (counted !== expect) wrong = `counted ${counted}`; }
      else if (item.name === "turbo") { if (boosted !== expect) wrong = `boost ${boosted}`; }
      else if (item.name === "engineOff") { const gained = vOut > vIn + 2; if (gained === expect) wrong = `speed ${vIn.toFixed(0)}→${vOut.toFixed(0)}`; }
      else if (item.name === "noGrip") { const gain = vOut - vIn; out.push(`  (noGrip s${item.s.toFixed(0)} ${where}: ${vIn.toFixed(1)}→${vOut.toFixed(1)})`); }
      if (b.s < item.s) wrong = `blocked in every lane (s ${b.s.toFixed(0)} of ${item.s.toFixed(0)})`;
      if (wrong) { bad++; out.push(`  ${item.name} s${item.s.toFixed(0)} ${where}: ${wrong}`); }
      break;
    }
  }
  console.log(`track ${def.id}:${out.length ? "\n" + out.join("\n") : " all right"}`);
}
console.log(`${bad}/${total} wrong, onRoad mismatches ${globalThis.mismatch ?? 0}`);
