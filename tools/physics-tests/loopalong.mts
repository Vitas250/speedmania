// On the grass in line with each loop, driving along the course (both ways) into its footprint: under its rising road and past
// it. The car must never end up inside a loop's road (between its walls, within its deck).
import RAPIER from "@dimforge/rapier3d-deterministic-compat";
import { STEP, createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack, createFrame, WALL } from "../../src/engine/threejs/game/track.ts";
import { GROUND_Y } from "../../src/engine/threejs/game/grass.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
import { unroll } from "../../src/engine/threejs/game/rapier/mapping.ts";
await RAPIER.init();
const f0 = createFrame(), f1 = createFrame();
const u = { s: 0, lat: 0, x: 0, y: 0, z: 0, free: false, sectionS: NaN, sectionLat: NaN, sectionAbove: NaN };
let bad = 0, total = 0;
for (const def of TRACKS) {
  const track = createTrack(def);
  if (!track.loops.length) continue;
  const out: string[] = [];
  for (const loop of track.loops) {
    track.frame(loop.s0, f0); track.frame(loop.s1, f1);
    let lx = -f0.lx, lz = -f0.lz; const ln = Math.hypot(lx, lz); lx /= ln; lz /= ln; // toward +lat
    let fx = f0.fx, fz = f0.fz; const fn = Math.hypot(fx, fz); fx /= fn; fz /= fn;
    const oExit = (f1.x - f0.x) * lx + (f1.z - f0.z) * lz;
    const lo = Math.min(0, oExit) - 4, hi = Math.max(0, oExit) + 4;
    for (let i = 0; i <= 10; i++) {
      const o = lo + ((hi - lo) * i) / 10;
      for (const dir of [1, -1]) for (const kmh of [60, 150]) {
        const back = loop.radius + 30;
        const sx = f0.x + lx * o - fx * dir * back, sz = f0.z + lz * o - fz * dir * back;
        unroll(track, sx, GROUND_Y, sz, loop.s0, u, true);
        if (!u.free && Math.abs(u.lat) < track.half(u.s) + WALL + 1.5) continue; // starts on a road: skip
        const w = buildWorld(RAPIER, track); const b = createBody(); spawnBody(b, track, loop.s0);
        b.free = true; b.x = sx; b.z = sz; b.y = GROUND_Y + 0.05; b.yaw = Math.atan2(fx * dir, fz * dir); b.pitch = b.roll = 0;
        const v = kmh / 3.6; b.vx = fx * dir * v; b.vz = fz * dir * v; b.vy = 0;
        placeCar(w, b);
        const r = createReport(); let t = 0, inside = "", peak = -1e9, flipped = false;
        while (t < 4) {
          stepCarWorld(w, b, 0, 1, 0, r, false); t += STEP;
          const p = w.chassis.translation();
          peak = Math.max(peak, p.y - GROUND_Y);
          unroll(track, p.x, p.y, p.z, loop.s0 + loop.around / 2, u, true);
          if (!inside && !Number.isNaN(u.sectionS) && Math.abs(u.sectionLat) < track.half(u.sectionS) + WALL - 0.3 && u.sectionAbove > -0.9 && u.sectionAbove < 2.5) inside = `t${t.toFixed(2)} s${u.sectionS.toFixed(0)} lat${u.sectionLat.toFixed(1)} up${u.sectionAbove.toFixed(2)}`;
          if (Math.abs(b.roll) > 1.4 || Math.abs(b.pitch) > 1.2) flipped = true;
        }
        w.free(); total++;
        const flags = []; if (inside) flags.push("INSIDE " + inside); if (peak > 3) flags.push(`LAUNCH${peak.toFixed(1)}`); if (flipped) flags.push("FLIP");
        if (flags.length) { bad++; out.push(`  lane ${o.toFixed(1)} dir ${dir} ${kmh}: ${flags.join(" ")}`); }
      }
    }
  }
  console.log(`track ${def.id}:${out.length ? "\n" + out.join("\n") : " clean"}`);
}
console.log(`${bad}/${total} flagged`);
