// Landings on every track: on a straight, in a curve, and on the grass beside the road; upside down, on its side, on its tail,
// on its nose and at a slant; still and moving. Drawn as the game draws it at 120 Hz.
import RAPIER from "@dimforge/rapier3d-deterministic-compat";
import * as THREE from "three";
import { STEP, createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack, createFrame, WALL } from "../../src/engine/threejs/game/track.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { scenerySolids } from "../../src/engine/threejs/game/rapier/scenery.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
await RAPIER.init();
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const only = process.env.TRACKS ? process.env.TRACKS.split(",").map(Number) : null;
const POSES = [["roof", 180, 0, 1.6], ["side", 90, 0, 1.8], ["tail", 0, 86, 2.7], ["nose", 0, -86, 2.7], ["slant", 140, 25, 2.2]];
const KEYS = ["x", "y", "z", "yaw", "pitch", "roll", "s"];
let bad = 0, total = 0;
for (const def of TRACKS.filter((d) => !only || only.includes(d.id))) {
  const track = createTrack(def);
  const section = createFrame(), centre = { ...fr }, basis = new THREE.Matrix4(), turnQ = new THREE.Quaternion(), unwind = new THREE.Quaternion(), upward = new THREE.Vector3(0, 1, 0), obj = new THREE.Object3D();
  const draw = (p, free) => {
    obj.rotation.set(-p.pitch, p.yaw, -p.roll, "YXZ");
    if (!track.warped || free) { obj.position.set(p.x, p.y, p.z); return; }
    const s = track.lift(p.x, p.y, p.z, p.s, obj.position);
    if (track.special(s)) { track.frame(s, section); track.at(s, centre); basis.set(section.lx, section.ux, section.fx, 0, section.ly, section.uy, section.fy, 0, section.lz, section.uz, section.fz, 0, 0, 0, 0, 1); obj.quaternion.premultiply(unwind.setFromAxisAngle(upward, -centre.heading)).premultiply(turnQ.setFromRotationMatrix(basis)); }
  };
  // Spots: a straight, a curve, the grass beside the straight.
  let straight = null, curve = null, s = 0;
  for (const seg of def.segments) { const mid = s + seg.len / 2; if (!track.special(mid) && track.rampHeight(mid) === 0) { if (!seg.radius && straight === null && seg.len > 100 && mid > track.startS + 50) straight = mid; if (seg.radius && curve === null) curve = mid; } s += seg.len; }
  // The grass: beside the straight, out past any stand or arch (clear open grass, 15 m from any solid).
  let grassLat = track.half(straight ?? 0) + WALL + 5;
  if (straight !== null) { const solids = scenerySolids(track); track.at(straight, fr);
    const near = (lat) => { const x = fr.x - Math.cos(fr.heading) * lat, z = fr.z + Math.sin(fr.heading) * lat; return solids.some((o) => { const p = o.kind === "box" ? o.at : o.a; const r = o.kind === "box" ? Math.hypot(o.half.x, o.half.z) : o.radius + o.a.distanceTo(o.b); return Math.hypot(p.x - x, p.z - z) < r + 15; }); };
    while (near(grassLat) && grassLat < 400) grassLat += 5; }
  const spots = [["straight", straight, 0], ["curve", curve, 0], ["grass", straight, grassLat]].filter((x) => x[1] !== null);
  const out = [];
  for (const [where, s0, lat] of spots) for (const [pose, roll, pitch, height] of POSES) for (const kmh of [0, 50]) {
    const w = buildWorld(RAPIER, track); const b = createBody(); spawnBody(b, track, s0);
    track.at(s0, fr); b.x = fr.x - Math.cos(fr.heading) * lat; b.z = fr.z + Math.sin(fr.heading) * lat; b.lat = lat; b.y = (lat ? -0.6 : track.ground(s0, lat)) + height;
    b.roll = (roll * Math.PI) / 180; b.pitch = (pitch * Math.PI) / 180; const v = kmh / 3.6; b.vx = Math.sin(b.yaw) * v; b.vz = Math.cos(b.yaw) * v;
    placeCar(w, b);
    const r = createReport(); let t = 0, n = 0, landed = -1, peakAfter = -1e9, groundAt = 0, badFrames = 0, settled = -1, still = 0, jitter = 0;
    const before = {}, q = new THREE.Quaternion(), qB = new THREE.Quaternion(), real = new THREE.Vector3(), realB = new THREE.Vector3();
    while (t < 7) {
      for (const k of KEYS) before[k] = b[k]; const bf = b.free; qB.copy(q); realB.copy(real);
      stepCarWorld(w, b, 0, 0, 0, r); t += STEP;
      const rr = w.chassis.rotation(), pp = w.chassis.translation(); q.set(rr.x, rr.y, rr.z, rr.w);
      real.set(0, -0.62, 0).applyQuaternion(q).add(new THREE.Vector3(pp.x, pp.y, pp.z));
      if (n++ === 0) continue;
      if (landed < 0 && r.wall) { landed = t; groundAt = pp.y; }
      if (landed >= 0) peakAfter = Math.max(peakAfter, pp.y - groundAt);
      for (const f of [0.5, 1]) {
        const blend = bf === b.free ? f : 1, p = {};
        for (const k of KEYS) p[k] = before[k] + (b[k] - before[k]) * blend;
        const qa = new THREE.Quaternion().setFromEuler(new THREE.Euler(-before.pitch, before.yaw, -before.roll, "YXZ")), qb = new THREE.Quaternion().setFromEuler(new THREE.Euler(-b.pitch, b.yaw, -b.roll, "YXZ"));
        const e = new THREE.Euler().setFromQuaternion(qa.slerp(qb, blend), "YXZ"); p.pitch = -e.x; p.roll = -e.z; p.yaw = before.yaw + wrap(e.y - before.yaw);
        draw(p, b.free);
        if (obj.position.distanceTo(realB.clone().lerp(real, f)) > 0.3 || obj.quaternion.angleTo(qB.clone().slerp(q, f)) * 57.3 > 20) badFrames++;
      }
      let wheels = 0; for (let k = 0; k < 4; k++) if (w.vehicle.wheelIsInContact(k)) wheels++;
      const lv = w.chassis.linvel(), av = w.chassis.angvel(), moving = Math.max(wheels >= 3 ? 0 : Math.hypot(lv.x, lv.y, lv.z), Math.hypot(av.x, av.y, av.z));
      if (landed >= 0) { still = moving < 0.3 ? still + STEP : 0; if (still > 0.5 && settled < 0) settled = t - 0.5 - landed; if (settled >= 0) jitter = Math.max(jitter, moving); }
    }
    const nose = new THREE.Vector3(0, 0, 1).applyQuaternion(q), upY = new THREE.Vector3(0, 1, 0).applyQuaternion(q).y;
    w.free(); total++;
    const flags = [];
    if (badFrames) flags.push(`FLICKER${badFrames}`);
    if (peakAfter > 1.2) flags.push(`BOUNCE${peakAfter.toFixed(1)}m`);
    if (settled < 0) flags.push("NEVER-SETTLES"); else if (settled > 4) flags.push(`SLOW-SETTLE${settled.toFixed(1)}s`);
    if (jitter > 0.3) flags.push(`JITTER${jitter.toFixed(2)}`);
    if (Math.abs(nose.y) > 0.7) flags.push("STANDS-ON-END");
    if (flags.length) bad++;
    if (flags.length || process.env.VERBOSE) out.push(`  ${where} ${pose} ${kmh}km/h: settled ${settled < 0 ? "-" : settled.toFixed(1) + "s"} after landing, ends ${upY > 0.5 ? "on wheels" : upY < -0.5 ? "on roof" : "on side"} ${flags.join(" ")}`);
  }
  console.log(`track ${def.id}: ${spots.length * POSES.length * 2} landings${out.length ? "\n" + out.join("\n") : ", all clean"}`);
}
console.log(`${bad}/${total} landings flagged`);
