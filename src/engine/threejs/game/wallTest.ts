import { CAR_HALF_LENGTH, CAR_HALF_WIDTH, STEP, createBody, createReport, spawnBody, stepCar } from "./physics.ts";
import type { Track, TrackPoint } from "./track.ts";

/**
 * For preview checks: drives a stand-in car, apart from the race, into the side wall at `angle` degrees and `kmh`,
 * on the left (-1) or right (1), with the throttle and `steer` held. Reports its speed just after the hit and two seconds on,
 * how far its footprint ever reached past the wall's face, how far it turned, and whether it ever sat stopped against the wall.
 */
export function wallTest(track: Track, angle: number, kmh: number, side: number, s = 150, steer = 0) {
  const probe = createBody(),
    report = createReport(),
    point: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
  spawnBody(probe, track, s);
  track.at(s, point);
  const a = (angle * Math.PI) / 180,
    gap = 1.5 + Math.abs(Math.cos(a)) * CAR_HALF_WIDTH + Math.abs(Math.sin(a)) * CAR_HALF_LENGTH,
    lat = side * (track.half(s) - gap);
  probe.x = point.x - Math.cos(point.heading) * lat;
  probe.z = point.z + Math.sin(point.heading) * lat;
  probe.lat = lat;
  probe.yaw = point.heading - side * a;
  const v = kmh / 3.6;
  probe.vx = Math.sin(probe.yaw) * v;
  probe.vz = Math.cos(probe.yaw) * v;
  const yaw0 = probe.yaw;
  let deepest = 0,
    hitAt = -1,
    before = v,
    after = 0,
    stuck = 0,
    away = 0;
  for (let i = 0; i < 120; i++) {
    const speed = Math.hypot(probe.vx, probe.vz);
    // A held `steer` turns the other way, away from the wall, a second after the hit.
    stepCar(probe, track, STEP, hitAt >= 0 && i > hitAt + 60 ? -steer : steer, 1, 0, report);
    if (report.wall && hitAt < 0) before = speed;
    if (hitAt >= 0 && i === hitAt + 60) away = track.half(probe.s) - Math.abs(probe.lat);
    const fx = Math.sin(probe.yaw),
      fz = Math.cos(probe.yaw);
    for (const l of [CAR_HALF_LENGTH, 0, -CAR_HALF_LENGTH])
      for (const w of [CAR_HALF_WIDTH, -CAR_HALF_WIDTH]) {
        const spot = track.locate(probe.x + fx * l - fz * w, probe.z + fz * l + fx * w, probe.s);
        deepest = Math.max(deepest, Math.abs(spot.lat) - track.half(spot.s));
      }
    if (report.wall && hitAt < 0) hitAt = i;
    if (hitAt >= 0 && i === hitAt) after = report.speed;
    if (hitAt >= 0 && i > hitAt + 30 && report.speed < 2) stuck++;
  }
  return {
    kmh,
    angle,
    side,
    atHit: Math.round(before * 3.6),
    afterHit: Math.round(after * 3.6),
    kept: +(after / before).toFixed(2),
    fromWallAt1s: +away.toFixed(1),
    after2s: Math.round(report.speed * 3.6),
    deepestCm: Math.round(deepest * 100),
    turnedDeg: Math.round(((probe.yaw - yaw0) * 180) / Math.PI),
    fromWallM: +(track.half(probe.s) - Math.abs(probe.lat)).toFixed(1),
    stuck,
  };
}

/** The loaded track's curves, tightest first: where each is tightest and its radius there, in metres. */
export function findCurves(track: Track, count = 6) {
  const a: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 },
    b: TrackPoint = { ...a },
    found: { s: number; radius: number }[] = [];
  for (let s = 60; s < track.finishS - 60; s += 5) {
    const k = Math.abs(track.at(s + 5, a).heading - track.at(s - 5, b).heading) / 10;
    if (k > 1 / 400 && !track.special(s) && !found.some((c) => Math.abs(c.s - s) < 80)) found.push({ s, radius: Math.round(1 / k) });
    else {
      const near = found.find((c) => Math.abs(c.s - s) < 80);
      if (near && 1 / k < near.radius) Object.assign(near, { s, radius: Math.round(1 / k) });
    }
  }
  return found.sort((x, y) => x.radius - y.radius).slice(0, count);
}

/**
 * For preview checks: a stand-in car running down a curve at `kmh` with the throttle held, a little off the curve's
 * outer wall and pointed `angle` degrees into it. `steerAway` seconds after its first wall contact it steers fully
 * away (never, if null). Reports how long it took to leave the wall, how much of the time it touched it, how far its
 * roll strayed from the road's, whether it left the road surface, and how deep it ever went into the wall.
 */
export function curveWallTest(track: Track, s: number, kmh: number, angle = 6, steerAway: number | null = 0.1, seconds = 3) {
  const probe = createBody(),
    report = createReport(),
    point: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 },
    ahead: TrackPoint = { ...point };
  spawnBody(probe, track, s);
  track.at(s, point);
  // The outer side: where the road's heading turns away from.
  track.at(s + 10, ahead);
  const turning = Math.atan2(Math.sin(ahead.heading - point.heading), Math.cos(ahead.heading - point.heading)),
    side = turning > 0 ? 1 : -1,
    a = (angle * Math.PI) / 180;
  const lat = side * (track.half(s) - CAR_HALF_WIDTH - 1.2);
  probe.x = point.x - Math.cos(point.heading) * lat;
  probe.z = point.z + Math.sin(point.heading) * lat;
  probe.lat = lat;
  probe.y = track.ground(s, lat);
  probe.yaw = point.heading - side * a;
  const v = kmh / 3.6;
  probe.vx = Math.sin(probe.yaw) * v;
  probe.vz = Math.cos(probe.yaw) * v;
  const frame: TrackPoint = { ...point };
  let hitAt = -1,
    leftAt = -1,
    touches = 0,
    rollOff = 0,
    lifted = 0,
    lastWall = -1,
    nearWallAir = 0,
    airAt: number[] = [],
    deepest = 0;
  const steps = Math.round(seconds / STEP);
  for (let i = 0; i < steps; i++) {
    // Once off the wall it straightens up, as a driver would.
    const steering = steerAway !== null && hitAt >= 0 && leftAt < 0 && (i - hitAt) * STEP >= steerAway;
    // Steering away from the outer wall is steering toward the inside of the curve: right is positive, the wall's side is `side`.
    stepCar(probe, track, STEP, steering ? -side : 0, 1, 0, report);
    if (report.wall) {
      touches++;
      if (hitAt < 0) hitAt = i;
    }
    const gap = track.half(probe.s) - Math.abs(probe.lat);
    const fx = Math.sin(probe.yaw),
      fz = Math.cos(probe.yaw);
    let nearest = Infinity;
    for (const l of [CAR_HALF_LENGTH, 0, -CAR_HALF_LENGTH])
      for (const w of [CAR_HALF_WIDTH, -CAR_HALF_WIDTH]) {
        const spot = track.locate(probe.x + fx * l - fz * w, probe.z + fz * l + fx * w, probe.s);
        deepest = Math.max(deepest, Math.abs(spot.lat) - track.half(spot.s));
        nearest = Math.min(nearest, track.half(spot.s) - Math.abs(spot.lat));
      }
    if (steering && leftAt < 0 && !report.wall && nearest > 0.3) leftAt = i;
    track.at(probe.s, frame);
    const cy = Math.cos(probe.yaw),
      sy = Math.sin(probe.yaw),
      ch = Math.cos(frame.heading),
      sh = Math.sin(frame.heading);
    const roadRoll = Math.atan(frame.slope * (-cy * sh + sy * ch) + frame.tanBank * (cy * ch + sy * sh));
    // From a moment after the hit, once the car has settled onto the road's own angle.
    if (hitAt >= 0 && i > hitAt + 12) {
      if (probe.grounded) rollOff = Math.max(rollOff, Math.abs(probe.roll - roadRoll));
      else lifted++;
    }
    if (report.wall) lastWall = i;
    // In the air while touching the wall or within a fifth of a second of it.
    if (!probe.grounded && lastWall >= 0 && i - lastWall <= 12) {
      if (!nearWallAir) airAt = [Math.round(probe.s), +((i - hitAt) * STEP).toFixed(2)];
      nearWallAir++;
    }
    void gap;
  }
  return {
    kmh,
    side,
    hit: hitAt >= 0,
    leftWallAfter: steerAway === null || leftAt < 0 ? null : +((leftAt - hitAt) * STEP - steerAway).toFixed(2),
    touchingSec: +(touches * STEP).toFixed(2),
    endKmh: Math.round(report.speed * 3.6),
    rollOffDeg: +((rollOff * 180) / Math.PI).toFixed(1),
    airborneSteps: lifted,
    airborneAtWall: nearWallAir,
    /** Where along the road, and how long after the first hit, it first left the road near a wall. */
    airAt,
    /** Where the car was at the end: distance along the road. */
    endS: Math.round(probe.s),
    deepestCm: Math.round(deepest * 100),
  };
}