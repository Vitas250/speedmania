// From the grass beside each loop and wall ride, straight at its side: the car must stay outside its road.
import RAPIER from "@dimforge/rapier3d-deterministic-compat";
import { STEP, createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack, createFrame, WALL } from "../../src/engine/threejs/game/track.ts";
import { GROUND_Y } from "../../src/engine/threejs/game/grass.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
import { unroll } from "../../src/engine/threejs/game/rapier/mapping.ts";
await RAPIER.init();
const only = process.argv[2] ? +process.argv[2] : null, oneS = process.argv[3] ? +process.argv[3] : null;
const cross = createFrame();
const u = { s: 0, lat: 0, x: 0, y: 0, z: 0, free: false, sectionS: NaN, sectionLat: NaN, sectionAbove: NaN };
let bad = 0, total = 0;
for (const def of TRACKS) {
  if (only !== null && def.id !== only) continue;
  const track = createTrack(def);
  const spans: [number, number][] = [];
  for (const l of track.loops) spans.push([l.s0, l.s1]);
  for (const wr of def.walls ?? []) spans.push([wr.s0, wr.s1]);
  if (!spans.length) continue;
  const out: string[] = [];
  for (const [a, z] of spans) {
    for (let k = 1; k < 16; k++) {
      const s = a + ((z - a) * k) / 16;
      if (oneS !== null && Math.round(s) !== oneS) continue;
      track.frame(s, cross);
      // Only where the section's walls come down near the grass: higher, the car passes under.
      for (const side of [1, -1]) for (const ang of [0, 40]) for (const kmh of [60, 140]) {
        const half = track.half(s);
        // The wall's outside face on this side, in the world: lat = side*(half+WALL).
        const reach = side * (half + WALL);
        const fx = cross.x - cross.lx * reach, fy = cross.y - cross.ly * reach, fz = cross.z - cross.lz * reach;
        if (fy - GROUND_Y > 4) continue;
        // Out along the ground, away from the road, 7 m.
        let ox = -cross.lx * side, oz = -cross.lz * side; const n = Math.hypot(ox, oz); ox /= n; oz /= n;
        const th = (ang * Math.PI) / 180 * (k % 2 ? 1 : -1);
        const sx = fx + ox * 8, sz = fz + oz * 8;
        unroll(track, sx, GROUND_Y, sz, s, u, true);
        if (!u.free && Math.abs(u.lat) < track.half(u.s) + WALL + 2) continue; // on another stretch of road: not the grass
        const w = buildWorld(RAPIER, track); const b = createBody(); spawnBody(b, track, s);
        // Heading back toward the face, turned by th.
        const dx = -ox * Math.cos(th) - oz * Math.sin(th), dz = -oz * Math.cos(th) + ox * Math.sin(th);
        b.free = true; b.x = sx; b.z = sz; b.y = GROUND_Y + 0.05; b.yaw = Math.atan2(dx, dz); b.pitch = b.roll = 0;
        const v = kmh / 3.6; b.vx = dx * v; b.vz = dz * v; b.vy = 0;
        placeCar(w, b);
        const r = createReport(); let t = 0, inside = false, peak = -1e9, flipped = false, hit = false;
        while (t < 2.5) {
          stepCarWorld(w, b, 0, 1, 0, r, false); t += STEP;
          if (r.wall) hit = true;
          const p = w.chassis.translation();
          peak = Math.max(peak, p.y - GROUND_Y);
          unroll(track, p.x, p.y, p.z, s, u, true);
          // Inside the section, between its walls and within its road's thickness.
          if (!Number.isNaN(u.sectionS) && Math.abs(u.sectionLat) < track.half(u.sectionS) + WALL - 0.3 && u.sectionAbove > -0.9 && u.sectionAbove < 3) inside = true;
          if (oneS !== null && side === 1 && ang === 40 && kmh === 60) { const q = w.chassis.linvel(); console.log(`t${t.toFixed(2)} p ${p.x.toFixed(1)},${(p.y - GROUND_Y).toFixed(2)},${p.z.toFixed(1)} v ${q.x.toFixed(1)},${q.y.toFixed(1)},${q.z.toFixed(1)} free ${b.free} s ${b.s.toFixed(1)} lat ${b.lat.toFixed(1)} sec ${u.sectionS.toFixed(1)}/${u.sectionLat.toFixed(1)}/${u.sectionAbove.toFixed(2)} wall ${r.wall} roll ${b.roll.toFixed(2)} pitch ${b.pitch.toFixed(2)}`); }
          if (Math.abs(b.roll) > 1.4 || Math.abs(b.pitch) > 1.2) flipped = true;
        }
        w.free(); total++;
        const flags = []; if (inside) flags.push("INSIDE"); if (peak > 3) flags.push(`LAUNCH${peak.toFixed(1)}`); if (flipped) flags.push("FLIP");
        if (flags.length) { bad++; out.push(`  s${s.toFixed(0)} h${(fy - GROUND_Y).toFixed(1)} side ${side} ${ang}° ${kmh}: ${flags.join(" ")}${hit ? " (wall)" : ""}`); }
      }
    }
  }
  console.log(`track ${def.id}:${out.length ? "\n" + out.join("\n") : " clean"}`);
}
console.log(`${bad}/${total} flagged`);
