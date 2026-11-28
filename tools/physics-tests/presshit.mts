// Every curve (and a straight) of every track: hold a speed and steer hard into the inside wall, then the outside wall, for
// 2.5 s; measure how deep any part of the car goes into the wall, how far it sinks into or lifts off the road, its lean
// against the road and its spin.
import RAPIER from "@dimforge/rapier3d-deterministic-compat";
import * as THREE from "three";
import { STEP, createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack } from "../../src/engine/threejs/game/track.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { carSidePoints } from "../../src/engine/threejs/game/carShape.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
import { unroll } from "../../src/engine/threejs/game/rapier/mapping.ts";
await RAPIER.init();
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const only = process.env.TRACKS ? process.env.TRACKS.split(",").map(Number) : null;
const speeds = (process.env.SPEEDS ?? "100,200").split(",").map(Number);
const where = { s: 0, lat: 0, x: 0, y: 0, z: 0, free: false };
function penetration(w, b, track) {
  const rr = w.chassis.rotation(), p = w.chassis.translation(); const qq = new THREE.Quaternion(rr.x, rr.y, rr.z, rr.w);
  let worst = 0;
  for (const [x, y, z] of [1, -1].flatMap((side) => carSidePoints().map(([x, y, z]) => [side * x, y - 0.62, z]))) {
    const pt = new THREE.Vector3(x, y, z).applyQuaternion(qq).add(new THREE.Vector3(p.x, p.y, p.z));
    unroll(track, pt.x, pt.y, pt.z, b.s, where); if (where.free) continue;
    const above = where.y - (track.ground(where.s, where.lat) - track.rampHeight(where.s)); if (above > 1.0 || above < -0.3) continue;
    worst = Math.max(worst, Math.abs(where.lat) - track.half(where.s));
  }
  return worst;
}
let bad = 0, total = 0;
for (const def of TRACKS.filter((d) => !only || only.includes(d.id))) {
  const track = createTrack(def); const out = [];
  let s = 0; const curves = [];
  for (const seg of def.segments) { if (seg.radius && !track.special(s + 5) && seg.len > 30) curves.push({ s, len: seg.len, radius: seg.radius }); s += seg.len; }
  for (const c of curves) for (const kmh of speeds) for (const which of ["inside", "outside"]) {
    // Which way is the inside: the way the road turns.
    const h0 = track.at(c.s + 5, fr).heading, h1 = track.at(c.s + 25, fr).heading; const turnRight = wrap(h1 - h0) < 0;
    const intoRight = which === "inside" ? turnRight : !turnRight; const steerInto = intoRight ? 1 : -1;
    const w = buildWorld(RAPIER, track); const b = createBody(); spawnBody(b, track, c.s + 2);
    track.at(c.s + 2, fr); b.roll = Math.atan(fr.tanBank); b.y += 0.05; const v = kmh / 3.6; b.vx = Math.sin(b.yaw) * v; b.vz = Math.cos(b.yaw) * v; placeCar(w, b);
    for (let k = 0; k < 6; k++) stepCarWorld(w, b, 0, 0, 0, createReport());
    const r = createReport(); let t = 0, pen = 0, sink = 0, lift = 0, tilt = 0, spin = 0, flipped = false, touched = false, steady = 0, steadyN = 0;
    while (t < 2.5 && b.s < c.s + c.len) {
      const vk = Math.hypot(b.vx, b.vz) * 3.6;
      stepCarWorld(w, b, steerInto, vk < kmh ? 1 : 0, vk > kmh + 20 ? 1 : 0, r); t += STEP; track.at(b.s, fr);
      if (!touched && w.wall.touching) touched = true;
      if (!touched) continue;
      const p = penetration(w, b, track), above = b.y - track.ground(b.s, b.lat);
      pen = Math.max(pen, p); if (t > 0.6) { steady += p; steadyN++; }
      sink = Math.min(sink, above); lift = Math.max(lift, above);
      { const rr = w.chassis.rotation(); const carUp = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(rr.x, rr.y, rr.z, rr.w));
        const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
        track.place(b.s + 0.5, b.lat, 0, B); track.place(b.s - 0.5, b.lat, 0, A); B.sub(A); track.place(b.s, b.lat - 0.5, 0, C); track.place(b.s, b.lat + 0.5, 0, A); C.sub(A);
        const roadUp = new THREE.Vector3().crossVectors(C, B).normalize(); if (roadUp.y < 0) roadUp.negate();
        tilt = Math.max(tilt, Math.acos(Math.min(1, Math.abs(carUp.dot(roadUp)))) * 57.3); }
      spin = Math.max(spin, Math.abs(w.chassis.angvel().y));
      if (Math.abs(b.roll) > 1.5) flipped = true;
    }
    w.free(); total++;
    const flags = [];
    const steadyPen = steadyN ? steady / steadyN : 0;
    if (steadyPen > 0.03) flags.push(`IN-WALL${(steadyPen * 100).toFixed(0)}cm`);
    if (sink < -0.12) flags.push(`SINK${(-sink * 100).toFixed(0)}cm`);
    if (lift > 0.25) flags.push(`LIFT${lift.toFixed(2)}`);
    if (tilt > 15) flags.push(`TILT${tilt.toFixed(0)}`);
    if (spin > 8) flags.push(`SPIN${spin.toFixed(1)}`);
    if (flipped) flags.push("FLIP");
    if (flags.length) bad++;
    if (flags.length || process.env.VERBOSE) out.push(`  curve s${c.s} R${c.radius} bank${(c.bank ?? 0)} ${kmh}km/h into ${which}: ${touched ? "" : "never touched "}peak pen ${(pen * 100).toFixed(0)}cm sink${(sink * 100).toFixed(0)}cm lift${lift.toFixed(2)} tilt${tilt.toFixed(0)} spin${spin.toFixed(1)} ${flags.join(" ")}`);
  }
  console.log(`track ${def.id}: ${curves.length} curves${out.length ? "\n" + out.join("\n") : ", all clean"}`);
}
console.log(`${bad}/${total} runs flagged`);
