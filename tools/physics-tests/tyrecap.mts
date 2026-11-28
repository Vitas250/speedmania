// A car landing with one side's tyres over a wall's top: how far do those tyres sink into it?
import { RAPIER, STEP } from "./lib.mts";
import * as THREE from "three";
import { createBody, createReport, spawnBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack, WALL } from "../../src/engine/threejs/game/track.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { CAP_TOP } from "../../src/engine/threejs/game/borders.ts";
import { CAR_WHEELS } from "../../src/engine/threejs/game/carShape.ts";
import { unroll } from "../../src/engine/threejs/game/rapier/mapping.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";
const fr = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 }; const U: any = { s: 0, lat: 0, x: 0, y: 0, z: 0, free: false, sectionS: NaN, sectionLat: NaN, sectionAbove: NaN };
const track = createTrack(TRACKS.find((d) => d.id === 8)!); const s0 = 2000; track.at(s0, fr);
const q = new THREE.Quaternion(), pt = new THREE.Vector3();
for (const off of [-0.92, -0.75, 0.75, 0.92]) for (const kmh of [150, 327]) {
  const w = buildWorld(RAPIER, track); const b = createBody(); spawnBody(b, track, s0); const lat = track.half(s0) + WALL / 2 + off;
  b.x = fr.x - Math.cos(fr.heading) * lat; b.z = fr.z + Math.sin(fr.heading) * lat; b.lat = lat; b.y = 2.2; const v = kmh / 3.6; b.vx = Math.sin(b.yaw) * v; b.vz = Math.cos(b.yaw) * v; placeCar(w, b);
  const r = createReport(); let worst = 0;
  for (let t = 0; t < 1; t += STEP) {
    stepCarWorld(w, b, 0, 0, 0, r, false);
    const rr = w.chassis.rotation(), p = w.chassis.translation(); q.set(rr.x, rr.y, rr.z, rr.w);
    for (const wheel of CAR_WHEELS) for (const side of [-1, 1]) {
      pt.set(side * wheel.track, -0.62, wheel.z).applyQuaternion(q).add(new THREE.Vector3(p.x, p.y, p.z));
      unroll(track, pt.x, pt.y, pt.z, b.s, U); if (U.free) continue;
      const across = Math.abs(U.lat) - track.half(U.s), above = U.y - track.ground(U.s, U.lat);
      if (across > 0.05 && across < WALL - 0.05 && above > CAP_TOP - 0.6) worst = Math.max(worst, CAP_TOP - above);
    }
  }
  w.free(); console.log(`tyres over the top (car ${off > 0 ? "out" : "in"} by ${Math.abs(off)}) ${kmh} km/h: deepest a tyre sank into the top ${(worst * 100).toFixed(0)} cm`);
}
