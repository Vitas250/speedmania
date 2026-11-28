// A car scraping along a straight wall: steering into it at speed. How much speed it loses, and how often the wall touches.
import RAPIER from "@dimforge/rapier3d-deterministic-compat";
import { STEP, createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack, createFrame } from "../../src/engine/threejs/game/track.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
await RAPIER.init();
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
for (const id of [1, 5, 15]) {
  const def = TRACKS.find((d) => d.id === id)!; const track = createTrack(def);
  const cands = []; for (let s = 100; s < track.roadEnd - 300; s += 20) { const a = createFrame(), c = createFrame(); track.frame(s, a); track.frame(s + 250, c); if (a.fx * c.fx + a.fz * c.fz > 0.999 && !track.special(s) && !track.rampHeight(s + 100) && !track.special(s + 250)) { cands.push(s); s += 300; } }
  const rows = [];
  for (const s0 of cands.slice(0, 2)) for (const kmh of [150, 300]) for (const steer of [0.05, 0.2]) for (const side of [1, -1]) {
    const w = buildWorld(RAPIER, track); const b = createBody(); spawnBody(b, track, s0); track.at(s0, fr);
    const lat = side * (track.half(s0) - 2); b.x = fr.x - Math.cos(fr.heading) * lat; b.z = fr.z + Math.sin(fr.heading) * lat; b.lat = lat;
    const v = kmh / 3.6; b.vx = Math.sin(b.yaw) * v; b.vz = Math.cos(b.yaw) * v; placeCar(w, b);
    const r = createReport(); let t = 0, touch = 0, n = 0, sum = 0;
    // Steering toward this side's wall (right is -lat... try both signs: whichever reaches the wall).
    while (t < 2.5) { const vk = Math.hypot(b.vx, b.vz) * 3.6; stepCarWorld(w, b, -side * steer, 1, 0, r); t += STEP; if (t > 0.5) { n++; sum += vk; if (w.wall.touching) touch++; } }
    w.free(); rows.push({ s0, kmh, steer, side, mean: sum / n, touch: touch / n, end: Math.hypot(b.vx, b.vz) * 3.6 });
  }
  const touched = rows.filter((r) => r.touch > 0.2);
  console.log(`track ${id}: ` + touched.map((r) => `${r.kmh}/${r.steer}/${r.side}: mean ${r.mean.toFixed(0)} end ${r.end.toFixed(0)} touch ${(r.touch * 100).toFixed(0)}%`).join("; "));
}
