// Drives the Rapier car into the side walls of every track's straights (and, with CURVES=1, the outside wall of its curves):
// at several speeds and angles, hands off the wheel, throttle held; measures what the hit does.
import RAPIER from "@dimforge/rapier3d-deterministic-compat";
import { STEP, createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack, WALL } from "../../src/engine/threejs/game/track.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
await RAPIER.init();
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const only = process.env.TRACKS ? process.env.TRACKS.split(",").map(Number) : null;
const speeds = (process.env.SPEEDS ?? "80,200,400").split(",").map(Number), angles = (process.env.ANGLES ?? "5,15,30").split(",").map(Number);
const verbose = !!process.env.VERBOSE;
let bad = 0, total = 0;
function straightAt(track) {
  for (const len of [260, 200, 150, 110]) { const s = straightOf(track, len); if (s !== null) { straightLen = len - 60; return s; } }
  return null;
}
let straightLen = 200;
function straightOf(track, len) {
  // A stretch of 200 m that turns less than 1° and has no loop, wall ride, ramp or narrowing: its start.
  for (let s = track.startS + 100; s < track.finishS - 250; s += 10) {
    let ok = true; const h0 = track.at(s, fr).heading, w0 = track.half(s);
    for (let x = s; x < s + len; x += 5) { if (track.special(x) || track.rampHeight(x) > 0 || Math.abs(wrap(track.at(x, fr).heading - h0)) > 0.017 || Math.abs(track.half(x) - w0) > 0.01 || Math.abs(fr.tanBank) > 0.06) { ok = false; break; } }
    if (ok) return s;
  }
  return null;
}
for (const def of TRACKS.filter((d) => !only || only.includes(d.id))) {
  const track = createTrack(def); const s0 = straightAt(track);
  if (s0 === null) { console.log(`track ${def.id}: no straight found`); continue; }
  const out = [];
  for (const kmh of speeds) for (const ang of angles) for (const side of [1, -1]) {
    const w = buildWorld(RAPIER, track); const b = createBody(); spawnBody(b, track, s0);
    track.at(s0, fr); const h = fr.heading, half = track.half(s0);
    // Start so the car meets the wall about 25 m on: lat chosen back from the wall along the angle.
    const th = (ang * Math.PI) / 180, runUp = Math.min(25, (2 * half - 4) / Math.tan(th)), startLat = side * (half - 1.3 - runUp * Math.tan(th));
    b.x = fr.x - Math.cos(h) * startLat; b.z = fr.z + Math.sin(h) * startLat; b.lat = startLat;
    b.yaw = h - side * th; const v = kmh / 3.6; b.vx = Math.sin(b.yaw) * v; b.vz = Math.cos(b.yaw) * v; b.y = track.ground(s0, startLat);
    placeCar(w, b);
    const r = createReport(); let t = 0, hit = -1, vHit = 0, approach = 0, rebound = 0, rise = 0, tilt = 0, crossed = false, flipped = false, vAfter = 0, yawAfter = 0, gotOff = false;
    let prevLat = b.lat;
    while (t < 2.2 && b.s < s0 + straightLen) {
      stepCarWorld(w, b, 0, 1, 0, r); t += STEP;
      track.at(b.s, fr);
      const latV = (b.lat - prevLat) / STEP * side; prevLat = b.lat; // toward the wall: positive
      if (hit < 0 && r.wall) { hit = t; vHit = Math.hypot(b.vx, b.vz); approach = Math.max(approach, latV); }
      if (hit < 0) approach = latV;
      if (hit >= 0) {
        rebound = Math.max(rebound, -latV);
        rise = Math.max(rise, b.y - track.ground(b.s, b.lat));
        tilt = Math.max(tilt, Math.abs(b.roll - Math.atan(fr.tanBank)) * 57.3, Math.abs(b.pitch) * 57.3);
        if (side * b.lat < -half + 2.5) crossed = true;
        if (Math.abs(b.roll) > 1.5) flipped = true;
        if (Math.abs(b.lat) > half + WALL) gotOff = true;
        if (t - hit < 0.6) { vAfter = Math.hypot(b.vx, b.vz); yawAfter = wrap(b.yaw - fr.heading) * side * 57.3; }
      }
    }
    w.free(); total++;
    const loss = hit < 0 ? 0 : (vHit - vAfter) * 3.6, restitution = approach > 0.3 ? rebound / approach : 0;
    const flags = [];
    if (hit < 0) flags.push("NO-HIT");
    if (restitution > 0.5) flags.push(`BOUNCE${restitution.toFixed(1)}`);
    if (rise > 0.25) flags.push(`LIFT${rise.toFixed(2)}m`);
    if (tilt > 12) flags.push(`TILT${tilt.toFixed(0)}`);
    if (crossed) flags.push("CROSSED");
    if (flipped) flags.push("FLIP");
    if (gotOff) flags.push("OFF");
    if (yawAfter < -12) flags.push(`NOSE-AWAY${(-yawAfter).toFixed(0)}`);
    if (flags.length) bad++;
    if (verbose || flags.length) out.push(`  ${kmh}km/h ${ang}° ${side > 0 ? "R" : "L"}: lost ${loss.toFixed(0)}km/h in 0.6s, in ${approach.toFixed(1)}m/s back ${rebound.toFixed(1)}m/s, nose ${yawAfter.toFixed(0)}°, rise ${rise.toFixed(2)} tilt ${tilt.toFixed(0)} ${flags.join(" ")}`);
  }
  console.log(`track ${def.id} (straight at s${s0}, half ${track.half(s0)}):${out.length ? "\n" + out.join("\n") : " all clean"}`);
}
console.log(`${bad}/${total} hits flagged`);
