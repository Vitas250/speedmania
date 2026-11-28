// Pressed along every curve's walls, and every straight's: how far the car's drawn sides (tyres, body) stay from the wall's
// face. They should touch it: a few cm at most, never inside it.
import RAPIER from "@dimforge/rapier3d-deterministic-compat";
import * as THREE from "three";
import { STEP, createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack } from "../../src/engine/threejs/game/track.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { CAR_HULL, CAR_WHEELS } from "../../src/engine/threejs/game/carShape.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
import { unroll } from "../../src/engine/threejs/game/rapier/mapping.ts";
await RAPIER.init();
const RIDE = 0.62;
// The drawn car: its tyres' outer rims and its hull.
const pts = [...CAR_HULL.map(([x, y, z]) => new THREE.Vector3(x, y - RIDE, z)), ...CAR_WHEELS.flatMap(({ z, track, radius, half }) => [1, -1].flatMap((side) => Array.from({ length: 12 }, (_, k) => new THREE.Vector3(side * (track + half), radius + radius * 0.94 * Math.sin((k * Math.PI) / 6) - RIDE, z + radius * 0.94 * Math.cos((k * Math.PI) / 6)))))];
const where = { s: 0, lat: 0, x: 0, y: 0, z: 0, free: false, sectionS: NaN, sectionLat: NaN, sectionAbove: NaN };
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const only = process.env.TRACKS ? process.env.TRACKS.split(",").map(Number) : null;
/** The closest the car's drawn side comes to a wall's face (negative: inside it). */
function closest(w, b, track) {
  const rr = w.chassis.rotation(), p = w.chassis.translation(); const q = new THREE.Quaternion(rr.x, rr.y, rr.z, rr.w); const at = new THREE.Vector3(p.x, p.y, p.z);
  let best = Infinity;
  for (const l of pts) {
    const pt = l.clone().applyQuaternion(q).add(at);
    unroll(track, pt.x, pt.y, pt.z, b.s, where); if (where.free) continue;
    const above = where.y - (track.ground(where.s, where.lat) - track.rampHeight(where.s)); if (above > 1.0 || above < -0.3) continue;
    best = Math.min(best, track.half(where.s) - Math.abs(where.lat));
  }
  return best;
}
const rows = []; let bad = 0, total = 0;
for (const def of TRACKS.filter((d) => !only || only.includes(d.id))) {
  const track = createTrack(def); let s = 0; const spots = [];
  for (const seg of def.segments) { if (!track.special(s + 5) && !track.special(s + seg.len) && seg.len > 30 && track.rampHeight(s + 5) === 0) spots.push({ s, len: seg.len, radius: seg.radius ?? 0 }); s += seg.len; }
  const out = [];
  for (const c of spots.slice(0, 8)) for (const kmh of [100, 250]) for (const which of ["inside", "outside"]) {
    if (!c.radius && which === "outside") continue;
    const h0 = track.at(c.s + 5, fr).heading, h1 = track.at(c.s + 25, fr).heading; const turnRight = c.radius ? wrap(h1 - h0) < 0 : true;
    const steerInto = (which === "inside" ? turnRight : !turnRight) ? 1 : -1;
    const w = buildWorld(RAPIER, track); const b = createBody(); spawnBody(b, track, c.s + 2);
    track.at(c.s + 2, fr); b.roll = Math.atan(fr.tanBank); b.y += 0.05; const v = kmh / 3.6; b.vx = Math.sin(b.yaw) * v; b.vz = Math.cos(b.yaw) * v; placeCar(w, b);
    const r = createReport(); let t = 0, touchedAt = -1, sum = 0, n = 0, worstIn = Infinity;
    while (t < 2.5 && b.s < c.s + Math.min(c.len, 120)) {
      const vk = Math.hypot(b.vx, b.vz) * 3.6;
      stepCarWorld(w, b, steerInto * 0.5, vk < kmh ? 1 : 0, vk > kmh + 20 ? 1 : 0, r); t += STEP;
      if (touchedAt < 0 && w.wall.touching) touchedAt = t;
      if (touchedAt < 0 || t < touchedAt + 0.4) continue;
      const g = closest(w, b, track); if (!Number.isFinite(g)) continue;
      // Riding along the wall (within 20 degrees of it), as in a scrape along a turn: not a spun car hitting it nose first.
      if (Math.abs(wrap(b.yaw - track.at(b.s, fr).heading)) > 0.35) continue;
      worstIn = Math.min(worstIn, g); if (w.wall.touching) { sum += g; n++; }
    }
    w.free(); total++;
    if (!n) continue;
    const mean = sum / n; rows.push(mean);
    const flags = []; if (mean > 0.07) flags.push(`GAP${(mean * 100).toFixed(0)}cm`); if (worstIn < -0.04) flags.push(`IN${(-worstIn * 100).toFixed(0)}cm`);
    if (flags.length) { bad++; out.push(`  s${c.s} R${c.radius} ${kmh} ${which}: mean ${(mean * 100).toFixed(1)}cm worst ${(worstIn * 100).toFixed(1)}cm ${flags.join(" ")}`); }
  }
  console.log(`track ${def.id}:${out.length ? "\n" + out.join("\n") : " touching"}`);
}
rows.sort((a, b) => a - b);
console.log(`${bad}/${total} flagged; touching gap median ${(rows[rows.length >> 1] * 100).toFixed(1)}cm, 90% ${(rows[Math.floor(rows.length * 0.9)] * 100).toFixed(1)}cm`);
