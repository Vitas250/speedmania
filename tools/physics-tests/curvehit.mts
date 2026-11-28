// Every curve of every track: the car takes it at each speed, steered round it, too fast to hold it at the higher speeds, so
// it slides out onto the outside wall; measures what the scrape does.
import RAPIER from "@dimforge/rapier3d-deterministic-compat";
import { STEP, createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack, WALL } from "../../src/engine/threejs/game/track.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
await RAPIER.init();
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const only = process.env.TRACKS ? process.env.TRACKS.split(",").map(Number) : null;
const speeds = (process.env.SPEEDS ?? "120,250,400").split(",").map(Number);
let bad = 0, total = 0;
for (const def of TRACKS.filter((d) => !only || only.includes(d.id))) {
  const track = createTrack(def); const out = [];
  let s = 0; const curves = [];
  for (const seg of def.segments) { if (seg.radius && !track.special(s + 5)) curves.push({ s, len: seg.len, radius: seg.radius }); s += seg.len; }
  for (const c of curves) for (const kmh of speeds) {
    const w = buildWorld(RAPIER, track); const b = createBody(); spawnBody(b, track, c.s + 2);
    track.at(c.s + 2, fr); b.roll = Math.atan(fr.tanBank); const v = kmh / 3.6; b.vx = Math.sin(b.yaw) * v; b.vz = Math.cos(b.yaw) * v; placeCar(w, b);
    const r = createReport(); let t = 0, hit = -1, rise = 0, tilt = 0, flipped = false, off = false, lastLat = b.lat, kick = 0, speedHit = 0, minSpeed = 1e9, latSpeedMax = 0;
    while (t < 2.5 && b.s < c.s + c.len + 40) {
      track.at(b.s + 18, fr); const lk = wrap(fr.heading - b.yaw);
      const steer = Math.max(-1, Math.min(1, -(lk * 3 + b.lat * 0.06)));
      const vk = Math.hypot(b.vx, b.vz) * 3.6;
      stepCarWorld(w, b, steer, vk < kmh ? 1 : 0, 0, r); t += STEP; track.at(b.s, fr);
      const latV = (b.lat - lastLat) / STEP; lastLat = b.lat;
      if (hit < 0 && r.wall) { hit = t; speedHit = Math.hypot(b.vx, b.vz); }
      if (hit >= 0) {
        rise = Math.max(rise, b.y - track.ground(b.s, b.lat));
        tilt = Math.max(tilt, Math.abs(b.roll - Math.atan(fr.tanBank)) * 57.3);
        if (Math.abs(b.roll) > 1.5) flipped = true;
        if (Math.abs(b.lat) > track.half(b.s) + WALL) off = true;
        latSpeedMax = Math.max(latSpeedMax, -Math.sign(b.lat) * latV); // moving away from the wall it is on
        const av = w.chassis.angvel(); kick = Math.max(kick, Math.abs(av.y));
        minSpeed = Math.min(minSpeed, Math.hypot(b.vx, b.vz));
      }
    }
    w.free(); total++;
    const flags = [];
    if (rise > 0.3) flags.push(`LIFT${rise.toFixed(2)}`);
    if (tilt > 15) flags.push(`TILT${tilt.toFixed(0)}`);
    if (flipped) flags.push("FLIP");
    if (off) flags.push("OFF");
    if (latSpeedMax > 12) flags.push(`THROWN${latSpeedMax.toFixed(0)}m/s`);
    if (kick > 4) flags.push(`SPIN${kick.toFixed(1)}`);
    if (flags.length) bad++;
    if (flags.length || process.env.VERBOSE) out.push(`  curve s${c.s} R${c.radius} ${kmh}km/h: ${hit < 0 ? "no hit" : `hit at ${(speedHit * 3.6).toFixed(0)}, lowest ${(minSpeed * 3.6).toFixed(0)}`} rise${rise.toFixed(2)} tilt${tilt.toFixed(0)} away${latSpeedMax.toFixed(1)} spin${kick.toFixed(1)} ${flags.join(" ")}`);
  }
  console.log(`track ${def.id}: ${curves.length} curves${out.length ? "\n" + out.join("\n") : ", all clean"}`);
}
console.log(`${bad}/${total} curve runs flagged`);
