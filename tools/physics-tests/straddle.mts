// A car at a standstill with one side's wheels up on a wall's top and the other's on the road; throttle (and steering away from
// the wall) for a few seconds: does it drive off, or is it stuck?
import { RAPIER, STEP } from "./lib.mts";
import { createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack, WALL } from "../../src/engine/threejs/game/track.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
const track = createTrack(TRACKS.find((d) => d.id === Number(process.env.T ?? 8))!); const s0 = Number(process.env.S ?? 3300); track.at(s0, fr);
for (const side of (process.env.SIDES ?? '1,-1').split(',').map(Number)) for (const off of (process.env.OFFS ?? '0.3,0.6').split(',').map(Number)) for (const steer of (process.env.STEERS ? process.env.STEERS.split(',').map(Number) : [0, -side, side])) for (const gas of (process.env.GAS ?? '1,-1').split(',').map(Number)) {
  const lat = side * (track.half(s0) + off - 0.92);   // the outer wheels over the wall's top, `off` metres in from its road edge
  const w = buildWorld(RAPIER, track); const b = createBody(); spawnBody(b, track, s0);
  b.x = fr.x - Math.cos(fr.heading) * lat; b.z = fr.z + Math.sin(fr.heading) * lat; b.lat = lat; b.y = 1.6; b.roll = -side * 0.5; placeCar(w, b);
  const r = createReport();
  for (let t = 0; t < 1.5; t += STEP) stepCarWorld(w, b, 0, 0, 0, r, false);
  const settledLat = b.lat, s1 = b.s; let wh = ""; for (let i = 0; i < 4; i++) wh += w.vehicle.wheelIsInContact(i) ? "o" : ".";
  for (let t = 0, n = 0; t < 3; t += STEP, n++) { stepCarWorld(w, b, steer, gas > 0 ? 1 : 0, gas < 0 ? 1 : 0, r, gas < 0); if (process.env.TR && n % 30 === 0) { let wh = ""; for (let i = 0; i < 4; i++) wh += w.vehicle.wheelIsInContact(i) ? "o" : "."; const f: string[] = []; for (let i = 0; i < 4; i++) f.push((w.vehicle.wheelSuspensionForce(i) ?? 0).toFixed(0)); console.log(`   t${t.toFixed(2)} v${(Math.hypot(b.vx, b.vz) * 3.6).toFixed(0)} lat${b.lat.toFixed(2)} roll${(b.roll * 57.3).toFixed(0)} pitch${(b.pitch*57.3).toFixed(0)} ${wh} susp[${f.join(",")}] face${w.wall.touching ? Math.hypot(w.wall.push.x, w.wall.push.y, w.wall.push.z).toFixed(0) : "-"} top${w.wall.onTop} tread${w.wall.tread.toFixed(0)} touching${b.touching} steered${w.steered.toFixed(2)}`); const parts: string[] = []; const ch = w.chassis; for (let k = 0; k < ch.numColliders(); k++) { const c = ch.collider(k); w.world.contactPairsWith(c, (o: any) => w.world.contactPair(c, o, (m: any) => { if (!m.numContacts()) return; const nn = m.normal(); let imp = 0; for (let q = 0; q < m.numContacts(); q++) imp += m.contactImpulse(q); parts.push(`car${k}->grp${o.collisionGroups().toString(16)} n(${nn.x.toFixed(2)},${nn.y.toFixed(2)},${nn.z.toFixed(2)}) imp${imp.toFixed(0)}`); })); } console.log("      " + parts.join(" | ")); } }
  w.free();
  console.log(`side${side} off${off} steer${steer} ${gas > 0 ? "gas" : "reverse"}: settled lat${settledLat.toFixed(2)} roll${(b.roll * 57.3).toFixed(0)} wheels ${wh}; after 3 s moved ${(b.s - s1).toFixed(1)} m along, lat ${b.lat.toFixed(2)}, ${(Math.hypot(b.vx, b.vz) * 3.6).toFixed(0)} km/h`);
}
