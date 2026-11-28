// Track 12's jump onto the wall ride: from s0 at kmh, throttle held, steering to hold a line. Logs the car's true speed, how
// fast its place on the course moves, where it is across and above the road, its wheels, and the drawn pose's step jumps.
import { RAPIER, STEP, wrap } from "./lib.mts";
import { createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack } from "../../src/engine/threejs/game/track.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
const track = createTrack(TRACKS.find((d) => d.id === Number(process.env.T ?? 12))!);
const s0 = Number(process.env.S ?? 1700), from = Number(process.env.FROM ?? 2050), to = Number(process.env.TO ?? 2250);
for (const kmh of (process.env.KMH ?? "530").split(",").map(Number)) for (const lat0 of (process.env.LATS ?? "0").split(",").map(Number)) for (const yawOff of (process.env.YAWS ?? "0").split(",").map(Number)) {
  const w = buildWorld(RAPIER, track); const b = createBody(); spawnBody(b, track, s0);
  track.at(s0, fr); b.x = fr.x - Math.cos(fr.heading) * lat0; b.z = fr.z + Math.sin(fr.heading) * lat0; b.lat = lat0; b.y = track.ground(s0, lat0) + 0.03;
  const v = kmh / 3.6; b.vx = Math.sin(b.yaw) * v; b.vz = Math.cos(b.yaw) * v; placeCar(w, b);
  const realStep = w.world.step.bind(w.world); let pre: any = null, post: any = null;
  w.world.step = (...a: any[]) => { const p = w.chassis.translation(), v = w.chassis.linvel(); pre = { p: { x: p.x, y: p.y, z: p.z }, v: { x: v.x, y: v.y, z: v.z } }; const res = realStep(...a); const p2 = w.chassis.translation(), v2 = w.chassis.linvel(); post = { p: { x: p2.x, y: p2.y, z: p2.z }, v: { x: v2.x, y: v2.y, z: v2.z } }; return res; };
  const r = createReport(); let n = 0, maxPitch = 0, maxUp = 0, maxRoll = 0, maxCrash = 0, stalls = 0, lastTrue = kmh, lastS = b.s, lastP = { ...w.chassis.translation() }, worstStall = 0, worstJump = 0, minTrue = 1e9; const log: string[] = [];
  let yawSet = false;
  for (let t = 0; t < 4 && b.s < to; t += STEP, n++) {
    if (!yawSet && b.s > 1855 && yawOff) { const av = w.chassis.angvel(); w.chassis.setAngvel({ x: av.x, y: av.y + yawOff / 57.3, z: av.z }, true); yawSet = true; }
    track.at(b.s + 25, fr); const lk = wrap(fr.heading - b.yaw);
    const steer = Math.max(-1, Math.min(1, -(lk * 2 + (b.lat - lat0) * 0.05)));
    stepCarWorld(w, b, b.grounded ? steer : 0, 1, 0, r, false);
    const p = w.chassis.translation(), lv = w.chassis.linvel();
    const trueV = Math.hypot(lv.x, lv.y, lv.z) * 3.6, moved = Math.hypot(p.x - lastP.x, p.y - lastP.y, p.z - lastP.z) / STEP * 3.6, sRate = (b.s - lastS) / STEP * 3.6;
    if (b.s > from) { const lost = (lastTrue - moved) / Math.max(lastTrue, 1); if (lost > 0.3) stalls++; worstStall = Math.max(worstStall, lost); worstJump = Math.max(worstJump, Math.abs(sRate - moved)); minTrue = Math.min(minTrue, trueV); }
    if (process.env.TC && b.s > from && (lastTrue - moved) / Math.max(lastTrue, 1) > 0.5) {
      const parts: string[] = []; const ch = w.chassis;
      for (let k = 0; k < ch.numColliders(); k++) { const c = ch.collider(k); w.world.contactPairsWith(c, (o: any) => w.world.contactPair(c, o, (m: any, flipped: boolean) => { if (!m.numContacts()) return; const nn = m.normal(); let d = 0; for (let q = 0; q < m.numContacts(); q++) d = Math.min(d, m.contactDist(q)); parts.push(`car${k}->h${o.handle.toFixed ? o.handle : o.handle} shape${o.shapeType()} grp${o.collisionGroups().toString(16)} n(${nn.x.toFixed(2)},${nn.y.toFixed(2)},${nn.z.toFixed(2)}) depth${d.toFixed(2)} flip${flipped}`); })); }
      const d = { x: (post.p.x - pre.p.x) / STEP, y: (post.p.y - pre.p.y) / STEP, z: (post.p.z - pre.p.z) / STEP }; console.log(`    in-step: v before (${pre.v.x.toFixed(0)},${pre.v.y.toFixed(0)},${pre.v.z.toFixed(0)}) moved at (${d.x.toFixed(0)},${d.y.toFixed(0)},${d.z.toFixed(0)}) v after (${post.v.x.toFixed(0)},${post.v.y.toFixed(0)},${post.v.z.toFixed(0)}); outside step moved (${((p.x - lastP.x) / STEP - d.x).toFixed(0)},${((p.y - lastP.y) / STEP - d.y).toFixed(0)},${((p.z - lastP.z) / STEP - d.z).toFixed(0)})`);
      const vv = w.chassis.linvel(); console.log(`  STALL t${t.toFixed(3)} s${b.s.toFixed(1)} moved${moved.toFixed(0)} of ${lastTrue.toFixed(0)} vel(${vv.x.toFixed(0)},${vv.y.toFixed(0)},${vv.z.toFixed(0)}) pitch${(b.pitch*57.3).toFixed(0)} wall${w.wall.touching} :: ${parts.join(" | ")}`);
    }
    lastTrue = trueV;
    if (b.s > from && n % Number(process.env.EVERY ?? 6) === 0) { let wh = ""; for (let i = 0; i < 4; i++) wh += w.vehicle.wheelIsInContact(i) ? "o" : "."; log.push(`  t${t.toFixed(2)} s${b.s.toFixed(1)} sRate${sRate.toFixed(0)} moved${moved.toFixed(0)} hud${(r.speed * 3.6).toFixed(0)} true${trueV.toFixed(0)} lat${b.lat.toFixed(1)} up${(b.y - track.ground(b.s, b.lat)).toFixed(2)} roll${(b.roll * 57.3).toFixed(0)} pitch${(b.pitch * 57.3).toFixed(0)} ${wh}${b.free ? " FREE" : ""}${r.landed ? " LAND" + r.impact.toFixed(0) : ""}${r.wall ? " WALL" : ""}${r.crash > 1 ? " CRASH" + (r.crash * 3.6).toFixed(0) : ""}`); }
    if (b.s > from) { maxPitch = Math.max(maxPitch, Math.abs(b.pitch) * 57.3); if (b.s > Number(process.env.LANDED ?? 0)) maxUp = Math.max(maxUp, b.y - track.ground(b.s, b.lat)); maxRoll = Math.max(maxRoll, Math.abs(b.roll) * 57.3); maxCrash = Math.max(maxCrash, r.crash * 3.6); }
    lastS = b.s; lastP = { x: p.x, y: p.y, z: p.z };
  }
  w.free();
  (globalThis as any).SUM ??= { runs: 0, stalls: 0, rolled: 0, crashes: 0, worstCrash: 0, slow: 0 }; const S = (globalThis as any).SUM; S.runs++; S.stalls += stalls; if (maxRoll > 30) S.rolled++; if (maxCrash > 100) S.crashes++; S.worstCrash = Math.max(S.worstCrash, maxCrash); S.slow += minTrue;
  if (!process.env.QUIET) console.log(`${kmh} km/h lat${lat0} yaw${yawOff}: roll≤${maxRoll.toFixed(0)} pitch≤${maxPitch.toFixed(0)} up≤${maxUp.toFixed(1)} end lat${b.lat.toFixed(1)} s${b.s.toFixed(0)} crash≤${maxCrash.toFixed(0)} ${stalls} steps lost over 30% of their travel (worst ${(worstStall * 100).toFixed(0)}%); course vs travel off by up to ${worstJump.toFixed(0)} km/h; slowest ${minTrue.toFixed(0)}`);
  if (process.env.V) console.log(log.join("\n"));
}
const S = (globalThis as any).SUM; console.log(`SUMMARY ${S.runs} landings: ${S.stalls} stalled steps, ${S.rolled} rolled past 30°, ${S.crashes} crashes over 100 km/h (worst ${S.worstCrash.toFixed(0)}), mean slowest ${(S.slow / S.runs).toFixed(0)} km/h`);
