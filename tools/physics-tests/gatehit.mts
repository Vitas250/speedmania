// From the grass into every arch's feet: along the course (both ways) and straight in from the side. The car must stop at them.
import RAPIER from "@dimforge/rapier3d-deterministic-compat";
import { STEP, createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack, WALL } from "../../src/engine/threejs/game/track.ts";
import { GROUND_Y } from "../../src/engine/threejs/game/grass.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { gateSites, gateSize } from "../../src/engine/threejs/game/gateShape.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
import { scenerySolids } from "../../src/engine/threejs/game/rapier/scenery.ts";
await RAPIER.init();
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
let bad = 0, total = 0;
for (const def of TRACKS) {
  const track = createTrack(def);
  const t0 = performance.now(); const n = scenerySolids(track).length; const ms = performance.now() - t0;
  const sites = gateSites(track); const out: string[] = [];
  for (const s of [sites.start, sites.finish, ...sites.checkpoints]) {
    track.world(s, fr);
    const size = gateSize(track.half(s)), mid = (size.footIn + size.footOut) / 2, footHalf = size.depth / 2 + 0.3;
    const fx = Math.sin(fr.heading), fz = Math.cos(fr.heading), lx = -Math.cos(fr.heading), lz = Math.sin(fr.heading); // lat +: (lx,lz)
    const runs: { name: string; o: number; a: number; dx: number; dz: number; pass: (o: number, a: number) => boolean }[] = [];
    for (const side of [1, -1]) {
      for (const dir of [1, -1]) runs.push({ name: `side${side} along${dir}`, o: side * mid, a: -dir * 25, dx: fx * dir, dz: fz * dir, pass: (o, a) => dir * a > footHalf + 0.5 });
      runs.push({ name: `side${side} in`, o: side * (size.footOut + 20), a: 0, dx: lx * -side, dz: lz * -side, pass: (o) => side * o < size.footIn - 0.5 });
    }
    for (const run of runs) for (const kmh of [60, 150]) {
      const sx = fr.x + lx * run.o + fx * run.a, sz = fr.z + lz * run.o + fz * run.a;
      const w = buildWorld(RAPIER, track); const b = createBody(); spawnBody(b, track, s);
      b.free = true; b.x = sx; b.z = sz; b.y = GROUND_Y + 0.05; b.yaw = Math.atan2(run.dx, run.dz); b.pitch = b.roll = 0;
      const v = kmh / 3.6; b.vx = run.dx * v; b.vz = run.dz * v; b.vy = 0;
      placeCar(w, b);
      const r = createReport(); let t = 0, through = false, peak = -1e9, stopAt = 0;
      while (t < 2.5) {
        stepCarWorld(w, b, 0, 1, 0, r, false); t += STEP;
        const p = w.chassis.translation();
        const o = (p.x - fr.x) * lx + (p.z - fr.z) * lz, a = (p.x - fr.x) * fx + (p.z - fr.z) * fz;
        // Only on the grass beside the road is the foot in the way; a car on the road side has hit the wall instead.
        if (run.pass(o, a) && Math.abs(o) > size.footIn - 1) through = true;
        peak = Math.max(peak, p.y - GROUND_Y); stopAt = run.name.endsWith("in") ? o : a;
      }
      w.free(); total++;
      if (through || peak > 3) { bad++; out.push(`  s${s.toFixed(0)} ${run.name} ${kmh}: ${through ? "THROUGH " : ""}${peak > 3 ? `LAUNCH${peak.toFixed(1)} ` : ""}end ${stopAt.toFixed(1)}`); }
    }
  }
  console.log(`track ${def.id}: ${n} solids (${ms.toFixed(0)} ms)${out.length ? "\n" + out.join("\n") : ", gates solid"}`);
}
console.log(`${bad}/${total} flagged`);
