// The car coming down on the grass tilted (rolled), at speed: how far its tyres sink into the grass, and how hard it bounces
// back up after touching (the largest upward speed it gains after the first touch).
import { RAPIER, STEP } from "./lib.mts";
import * as THREE from "three";
import { createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack } from "../../src/engine/threejs/game/track.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { CAR_WHEELS } from "../../src/engine/threejs/game/carShape.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
import { GRASS_TOP } from "../../src/engine/threejs/game/rapier/colliders.ts";
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
const track = createTrack(TRACKS.find((d) => d.id === 8)!); const s0 = 300; track.at(s0, fr);
const q = new THREE.Quaternion(), pt = new THREE.Vector3();
let bad = 0, total = 0;
for (const roll of (process.env.ROLLS ?? "20,40,60,80").split(",").map(Number)) for (const kmh of (process.env.KMHS ?? "100,300").split(",").map(Number)) for (const drop of (process.env.DROPS ?? "0.5,1.5").split(",").map(Number)) for (const spin of (process.env.SPINS ?? "0,2").split(",").map(Number)) {
  const w = buildWorld(RAPIER, track); const b = createBody(); spawnBody(b, track, s0);
  b.free = true; b.x = fr.x - Math.cos(fr.heading) * 40; b.z = fr.z + Math.sin(fr.heading) * 40; b.y = GRASS_TOP + drop + 1; b.yaw = fr.heading; b.pitch = 0; b.roll = (roll * Math.PI) / 180;
  const v = kmh / 3.6; b.vx = Math.sin(b.yaw) * v; b.vz = Math.cos(b.yaw) * v; placeCar(w, b);
  if (spin) w.chassis.setAngvel({ x: Math.sin(b.yaw) * spin, y: 0, z: Math.cos(b.yaw) * spin }, true);
  const r = createReport(); let touched = false, sink = 0, rise = 0, lowVy = 0, bounces = 0, lastVy = 0;
  for (let t = 0; t < 2.5; t += STEP) {
    stepCarWorld(w, b, 0, 0, 0, r, false);
    const rr = w.chassis.rotation(), p = w.chassis.translation(), vy = w.chassis.linvel().y; q.set(rr.x, rr.y, rr.z, rr.w);
    const tilted = new THREE.Vector3(0, 1, 0).applyQuaternion(q).y < Math.cos(Math.PI / 6);
    // The tyres as drawn: points round each tyre's tread, across its width.
    for (const wheel of CAR_WHEELS) for (const side of [-1, 1]) for (const across of [-1, 0, 1]) for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      pt.set(side * (wheel.track + across * wheel.half), wheel.radius + wheel.radius * Math.cos(a) - 0.62, wheel.z + wheel.radius * Math.sin(a)).applyQuaternion(q).add(new THREE.Vector3(p.x, p.y, p.z));
      if (tilted && GRASS_TOP - pt.y > sink) { sink = GRASS_TOP - pt.y; if (process.env.TRACE && sink > 0.05) { const up = new THREE.Vector3(0,1,0).applyQuaternion(q), rt = new THREE.Vector3(1,0,0).applyQuaternion(q); console.log(`  t${t.toFixed(3)} sink ${(sink*100).toFixed(0)}cm wheel z${wheel.z} side${side} across${across} a${k} up.y ${up.y.toFixed(2)} right.y ${rt.y.toFixed(2)} levels ${w.tyres.map((x)=>x.level).join(',')} rays ${[0,1,2,3].map((i)=>w.vehicle.wheelIsInContact(i)?1:0).join('')} v ${w.chassis.linvel().y.toFixed(2)}`); } }
    }
    if (!touched && (b.touching || b.grounded)) touched = true;
    if (touched) { if (vy > 1.5 && lastVy <= 1.5) bounces++; rise = Math.max(rise, vy); }
    if (process.env.VY && touched && t < 1.5 && Math.round(t / STEP) % 3 === 0) { const up = new THREE.Vector3(0,1,0).applyQuaternion(q), rt = new THREE.Vector3(1,0,0).applyQuaternion(q); const av = w.chassis.angvel(); console.log(`  t${t.toFixed(3)} y ${(p.y - GRASS_TOP).toFixed(2)} vy ${vy.toFixed(2)} up.y ${up.y.toFixed(2)} right.y ${rt.y.toFixed(2)} spin ${Math.hypot(av.x, av.y, av.z).toFixed(1)} lv ${w.tyres[0].level} rays ${[0,1,2,3].map((i)=>w.vehicle.wheelIsInContact(i)?1:0).join('')} touch ${b.touching?1:0}`); }
    lastVy = vy;
  }
  w.free(); total++;
  const flag = (roll >= 30 && sink > 0.08) || rise > 2;
  if (flag) bad++;
  if (flag || process.env.ALL) console.log(`roll ${roll}° spin ${spin} ${kmh} km/h from ${drop} m: tyres sank up to ${(sink * 100).toFixed(0)} cm into the grass; after touching, rose up to ${rise.toFixed(1)} m/s (${bounces} bounces)${flag ? "  <<<" : ""}`);
}
console.log(`${bad}/${total} grass landings flagged`);
