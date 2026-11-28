// The car flying at speed, coming down onto a side wall's flat top: how it lands. Track T at s S, across at the wall's middle
// plus an offset, from a height, at a speed, falling at vy. Measures how high it is flung after touching, its worst pitch
// and roll, and where it ends.
import { RAPIER, STEP } from "./lib.mts";
import { createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack, WALL } from "../../src/engine/threejs/game/track.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { unroll } from "../../src/engine/threejs/game/rapier/mapping.ts";
const U: any = { s: 0, lat: 0, x: 0, y: 0, z: 0, free: false, sectionS: NaN, sectionLat: NaN, sectionAbove: NaN };
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
const track = createTrack(TRACKS.find((d) => d.id === Number(process.env.T ?? 8))!);
const s0 = Number(process.env.S ?? 2100); track.at(s0, fr);
const mid = track.half(s0) + WALL / 2;
let bad = 0, total = 0;
for (const side of (process.env.SIDES ?? '1,-1').split(',').map(Number)) for (const off of (process.env.OFFS ?? "-1.2,-0.6,0,0.6").split(",").map(Number)) for (const kmh of (process.env.KMH ?? "250,434").split(",").map(Number)) for (const vy of (process.env.VY ?? "-4,-10").split(",").map(Number)) {
  const lat = side * (mid + off);
  const w = buildWorld(RAPIER, track); const b = createBody(); spawnBody(b, track, s0);
  if (process.env.NOSCENERY) { const gone: any[] = []; w.world.forEachCollider((c: any) => { const sh = c.shape; if (c.parent()?.isFixed() && (sh.type === RAPIER.ShapeType.Capsule || (sh.type === RAPIER.ShapeType.Cuboid && sh.halfExtents.x < 1000))) gone.push(c); }); for (const c of gone) w.world.removeCollider(c, false); }
  b.x = fr.x - Math.cos(fr.heading) * lat; b.z = fr.z + Math.sin(fr.heading) * lat; b.lat = lat; b.y = track.ground(s0, 0) + Number(process.env.H ?? 2.5);
  const v = kmh / 3.6; b.vx = Math.sin(b.yaw) * v; b.vz = Math.cos(b.yaw) * v; b.vy = vy; placeCar(w, b);
  const lv = w.chassis.linvel(); w.chassis.setLinvel({ x: lv.x, y: vy, z: lv.z }, true);
  const realStep = w.world.step.bind(w.world); let simT = 0;
  w.world.step = (...a: any[]) => { const v0 = w.chassis.linvel(); const before = { x: v0.x, y: v0.y, z: v0.z }; const res = realStep(...a); const v1 = w.chassis.linvel(); if (process.env.STEPLOG && simT > Number(process.env.STEPLOG) && simT < Number(process.env.STEPLOG) + 0.06) { const parts: string[] = []; const ch = w.chassis; for (let k = 0; k < ch.numColliders(); k++) { const c = ch.collider(k); w.world.contactPairsWith(c, (o: any) => w.world.contactPair(c, o, (m: any) => { if (!m.numContacts()) return; const nn = m.normal(); let where = ""; if (Math.abs(nn.y) < 0.97) for (let q = 0; q < m.numContacts(); q++) { const lp = m.localContactPoint1(q), lp2 = m.localContactPoint2(q); where += ` [p1(${lp?.x.toFixed(2)},${lp?.y.toFixed(2)},${lp?.z.toFixed(2)}) p2(${lp2?.x.toFixed(1)},${lp2?.y.toFixed(2)},${lp2?.z.toFixed(1)}) d${m.contactDist(q).toFixed(3)}]`; } parts.push(`car${k}->grp${o.collisionGroups().toString(16)} n(${nn.x.toFixed(2)},${nn.y.toFixed(2)},${nn.z.toFixed(2)}) pts${m.numContacts()}${where}`); })); } console.log(`    step dt${w.world.timestep.toFixed(4)} vy ${before.y.toFixed(1)} -> ${v1.y.toFixed(1)}  vxz ${Math.hypot(before.x, before.z).toFixed(0)} -> ${Math.hypot(v1.x, v1.z).toFixed(0)} :: ${parts.join(" | ")}`); } return res; };
  const r = createReport(); let touched = -1, flung = 0, pitch = 0, roll = 0, worstSpin = 0; const log: string[] = [];
  for (let t = 0, n = 0; t < 2.5; t += STEP, n++) {
    simT = t;
    stepCarWorld(w, b, 0, 0, 0, r, false);
    if (process.env.CONTACTS && t > Number(process.env.CONTACTS) && t < Number(process.env.CONTACTS) + 0.12) { const parts: string[] = []; const ch = w.chassis; for (let k = 0; k < ch.numColliders(); k++) { const c = ch.collider(k); w.world.contactPairsWith(c, (o: any) => w.world.contactPair(c, o, (m: any) => { if (!m.numContacts()) return; const nn = m.normal(); let d = 0; for (let q = 0; q < m.numContacts(); q++) d = Math.min(d, m.contactDist(q)); let where = ""; if (Math.abs(nn.y) < 0.97) { for (let q = 0; q < m.numContacts(); q++) { const sp = m.solverContactPoint(q); if (!sp) continue; unroll(track, sp.x, sp.y, sp.z, b.s, U); where += ` [s${U.s.toFixed(2)} lat${U.lat.toFixed(2)} up${(U.y - track.ground(U.s, U.lat)).toFixed(2)}]`; } } parts.push(`car${k}${where}->shape${o.shapeType()} grp${o.collisionGroups().toString(16)} n(${nn.x.toFixed(2)},${nn.y.toFixed(2)},${nn.z.toFixed(2)}) d${d.toFixed(2)} pts${m.numContacts()}`); })); } const lv = w.chassis.linvel(); console.log(`   c t${t.toFixed(3)} v(${lv.x.toFixed(0)},${lv.y.toFixed(1)},${lv.z.toFixed(0)}) wall${w.wall.touching} push(${w.wall.push.x.toFixed(0)},${w.wall.push.y.toFixed(0)},${w.wall.push.z.toFixed(0)}) :: ${parts.join(" | ")}`); }
    const p = w.chassis.translation(), av = w.chassis.angvel(), up = p.y - (track.ground(b.s, Math.max(-track.half(b.s), Math.min(track.half(b.s), b.lat))) + 0.62);
    if (touched < 0 && (r.landed || r.crash > 1 || b.touching || b.grounded)) touched = t;
    if (touched >= 0) { flung = Math.max(flung, up); pitch = Math.max(pitch, Math.abs(b.pitch) * 57.3); roll = Math.max(roll, Math.abs(b.roll) * 57.3); worstSpin = Math.max(worstSpin, Math.hypot(av.x, av.y, av.z) * 57.3); }
    if (process.env.V && n % Number(process.env.EVERY ?? 4) === 0 && t < Number(process.env.VT ?? 1.2)) { let wh = ""; for (let i = 0; i < 4; i++) wh += w.vehicle.wheelIsInContact(i) ? "o" : "."; log.push(`    t${t.toFixed(2)} up${up.toFixed(2)} lat${b.lat.toFixed(2)} vy${w.chassis.linvel().y.toFixed(1)} pitch${(b.pitch*57.3).toFixed(0)} roll${(b.roll*57.3).toFixed(0)} spin${(Math.hypot(av.x,av.y,av.z)*57.3).toFixed(0)} ${wh}${b.touching?" T":""}${w.wall.touching?" W"+Math.hypot(w.wall.push.x,w.wall.push.y,w.wall.push.z).toFixed(0):""}${w.wall.onTop?" TOP":""}${r.landed?" LAND":""}${r.crash>1?" CRASH"+(r.crash*3.6).toFixed(0):""}`); }
  }
  w.free(); total++;
  const flags: string[] = [];
  if (flung > 3) flags.push(`FLUNG${flung.toFixed(1)}m`);
  if (pitch > 45) flags.push(`PITCH${pitch.toFixed(0)}`);
  if (roll > 60) flags.push(`ROLL${roll.toFixed(0)}`);
  if (worstSpin > 400) flags.push(`SPIN${worstSpin.toFixed(0)}°/s`);
  if (flags.length) bad++;
  if (flags.length || process.env.ALL) console.log(`side${side} off${off} ${kmh}km/h vy${vy}: flung≤${flung.toFixed(1)}m pitch≤${pitch.toFixed(0)} roll≤${roll.toFixed(0)} spin≤${worstSpin.toFixed(0)} end lat${b.lat.toFixed(1)} ${flags.join(" ")}`);
  if (process.env.V) console.log(log.join("\n"));
}
console.log(`${bad}/${total} landings on the wall top flagged`);
