// Track 8's ramp up to the bridge: the car rolled off its barrier's outer edge at low speed. Where does it end up, and does any
// point of it pass through the barrier's outer face (from outside into the wall or under the road)?
import { RAPIER, STEP } from "./lib.mts";
import * as THREE from "three";
import { createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack, WALL } from "../../src/engine/threejs/game/track.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { CAR_HULL } from "../../src/engine/threejs/game/carShape.ts";
import { unroll } from "../../src/engine/threejs/game/rapier/mapping.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 }; const U: any = { s: 0, lat: 0, x: 0, y: 0, z: 0, free: false, sectionS: NaN, sectionLat: NaN, sectionAbove: NaN };
const track = createTrack(TRACKS.find((d) => d.id === 8)!);
const q = new THREE.Quaternion(), pt = new THREE.Vector3();
for (const s0 of (process.env.SS ?? "720,760,800,860,940").split(",").map(Number)) for (const side of [1, -1]) for (const kmh of [25, 60]) {
  track.at(s0, fr); const lat = side * (track.half(s0) + WALL / 2 + 0.7);
  const w = buildWorld(RAPIER, track); const b = createBody(); spawnBody(b, track, s0);
  b.x = fr.x - Math.cos(fr.heading) * lat; b.z = fr.z + Math.sin(fr.heading) * lat; b.lat = lat; b.y = track.ground(s0, 0) + 1.4; b.roll = side * 0.4; const v = kmh / 3.6; b.vx = Math.sin(b.yaw) * v; b.vz = Math.cos(b.yaw) * v; placeCar(w, b);
  const r = createReport(); let inside = 0, under = 0;
  for (let t = 0; t < 4; t += STEP) {
    stepCarWorld(w, b, 0, 0.5, 0, r, false);
    const rr = w.chassis.rotation(), p = w.chassis.translation(); q.set(rr.x, rr.y, rr.z, rr.w);
    for (const [x, y, z] of CAR_HULL) {
      pt.set(x, y - 0.62, z).applyQuaternion(q).add(new THREE.Vector3(p.x, p.y, p.z));
      unroll(track, pt.x, pt.y, pt.z, b.s, U); if (U.free) continue;
      const across = Math.abs(U.lat) - track.half(U.s), above = U.y - track.ground(U.s, U.lat);
      if (across > 0.1 && across < WALL - 0.1 && above < 1.0 && above > -1.1) inside = Math.max(inside, Math.min(across, WALL - across));
      if (Math.abs(U.lat) < track.half(U.s) - 0.3 && above < -0.3) under = Math.max(under, -above);
    }
  }
  const p = w.chassis.translation(); w.free();
  console.log(`s${s0} side${side} ${kmh} km/h: ends s${b.s.toFixed(0)} lat${b.lat.toFixed(1)} y${p.y.toFixed(1)} (road at ${track.ground(b.s, 0).toFixed(1)}), ${b.free ? "off the course" : "on the course"}; deepest in the wall ${(inside * 100).toFixed(0)} cm, under the road ${(under * 100).toFixed(0)} cm${inside > 0.15 || under > 0.3 ? "  <<<" : ""}`);
}
