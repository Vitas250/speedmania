// Drifting along the inside (and outside) wall of every curve on every track: brake tap with full steer into the turn, held.
// How far the drawn car goes into the wall's face, how far it leans off the road, how low it sinks, and whether it gets stuck.
import { RAPIER, STEP, wrap } from "./lib.mts";
import * as THREE from "three";
import { createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack } from "../../src/engine/threejs/game/track.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { CAR_HULL, CAR_WHEELS } from "../../src/engine/threejs/game/carShape.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
import { unroll } from "../../src/engine/threejs/game/rapier/mapping.ts";
const RIDE = 0.62;
const pts = [...CAR_HULL.map(([x, y, z]) => new THREE.Vector3(x, y - RIDE, z)), ...CAR_WHEELS.flatMap(({ z, track, radius, half }) => [1, -1].flatMap((side) => Array.from({ length: 12 }, (_, k) => new THREE.Vector3(side * (track + half), radius + radius * 0.94 * Math.sin((k * Math.PI) / 6) - RIDE, z + radius * 0.94 * Math.cos((k * Math.PI) / 6)))))];
const where = { s: 0, lat: 0, x: 0, y: 0, z: 0, free: false, sectionS: NaN, sectionLat: NaN, sectionAbove: NaN };
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
const q = new THREE.Quaternion(), at = new THREE.Vector3(), pt = new THREE.Vector3();
/** Deepest any drawn point goes into a side wall's face (positive: inside), and deepest any goes below the road. */
function depth(w: any, b: any, track: any) {
  const rr = w.chassis.rotation(), p = w.chassis.translation(); q.set(rr.x, rr.y, rr.z, rr.w); at.set(p.x, p.y, p.z);
  let wall = -Infinity, under = -Infinity;
  for (const l of pts) {
    pt.copy(l).applyQuaternion(q).add(at);
    unroll(track, pt.x, pt.y, pt.z, b.s, where); if (where.free) continue;
    const above = where.y - (track.ground(where.s, where.lat) - track.rampHeight(where.s));
    if (above < 1.0 && above > -0.5) wall = Math.max(wall, Math.abs(where.lat) - track.half(where.s));
    if (Math.abs(where.lat) < track.half(where.s) - 0.2) under = Math.max(under, -above);
  }
  return { wall, under };
}
const only = process.env.TRACKS ? process.env.TRACKS.split(",").map(Number) : null;
let bad = 0, total = 0;
for (const def of TRACKS.filter((d) => !only || only.includes(d.id))) {
  const track = createTrack(def); let s = 0; const curves: any[] = [];
  for (const seg of def.segments) { if (seg.radius && Math.abs(seg.radius) <= 300 && seg.len > 40 && !track.special(s + 5) && !track.special(s + seg.len)) curves.push({ s, len: seg.len, radius: seg.radius }); s += seg.len; }
  const out: string[] = [];
  for (const c of curves) for (const kmh of [220, 320]) for (const which of ["inside", "outside"]) {
    const h0 = track.at(c.s + 5, fr).heading, h1 = track.at(c.s + 25, fr).heading; const turnRight = wrap(h1 - h0) < 0;
    const into = turnRight ? 1 : -1; // steer into the turn
    // Start beside the wall it will run along: the inside for "inside", the outside for "outside".
    const insideLat = (turnRight ? -1 : 1) * (track.half(c.s) - 2.2) * (which === "inside" ? -1 : 1) * -1;
    const w = buildWorld(RAPIER, track); const b = createBody(); spawnBody(b, track, c.s - 20);
    track.at(c.s - 20, fr); b.x = fr.x - Math.cos(fr.heading) * insideLat; b.z = fr.z + Math.sin(fr.heading) * insideLat; b.lat = insideLat; b.y = track.ground(c.s - 20, insideLat) + 0.02;
    b.roll = Math.atan(fr.tanBank); const v = kmh / 3.6; b.vx = Math.sin(b.yaw) * v; b.vz = Math.cos(b.yaw) * v; placeCar(w, b);
    const r = createReport(); let t = 0, worstWall = -Infinity, worstUnder = -Infinity, worstLean = 0, touchT = 0, slowest = 1e9;
    while (t < 2.5 && b.s < c.s + c.len) {
      const steer = into * (which === "inside" ? 1 : 0.6);
      stepCarWorld(w, b, steer, 1, !process.env.NODRIFT && t > 0.25 && t < 0.45 ? 1 : 0, r, false); t += STEP;
      if (t < 0.3) continue;
      const d = depth(w, b, track); worstWall = Math.max(worstWall, d.wall); worstUnder = Math.max(worstUnder, d.under);
      track.at(b.s, fr); worstLean = Math.max(worstLean, Math.abs(wrap(b.roll - Math.atan(fr.tanBank))) * 57.3);
      if (r.wall) touchT += STEP; slowest = Math.min(slowest, Math.hypot(b.vx, b.vz) * 3.6);
    }
    w.free(); total++;
    const flags: string[] = [];
    if (worstWall > 0.06) flags.push(`IN-WALL${(worstWall * 100).toFixed(0)}cm`);
    if (worstUnder > 0.08) flags.push(`IN-ROAD${(worstUnder * 100).toFixed(0)}cm`);
    if (worstLean > 8) flags.push(`LEAN${worstLean.toFixed(0)}°`);
    if (flags.length) { bad++; out.push(`  s${c.s} R${c.radius} ${kmh} ${which}: wall ${(worstWall * 100).toFixed(0)}cm under ${(worstUnder * 100).toFixed(0)}cm lean ${worstLean.toFixed(0)}° touch ${touchT.toFixed(1)}s min ${slowest.toFixed(0)} ${flags.join(" ")}`); }
  }
  console.log(`track ${def.id}: ${curves.length} curves${out.length ? "\n" + out.join("\n") : ", clean"}`);
}
console.log(`${bad}/${total} drift runs flagged`);
