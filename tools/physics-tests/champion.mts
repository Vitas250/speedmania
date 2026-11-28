// The champion-time driver: drives each track from the start gate to the finish on the game's Rapier physics along a smooth
// racing line, slowing for what the line's bends allow, one air-brake tap on every jump. Where a run touches a wall, flips or
// stops, it slows a little more over the stretch before that spot and drives again, until the run is clean. Each track is
// driven with several plans for how fast to take the bends (CORNERS) and the fastest clean run kept.
//
//   node --import ./register.mjs champion.mts                  all tracks, exact steering (what champion times are set from)
//   TRACKS=1,8 KEYS=1 node --import ./register.mjs champion.mts   tracks 1 and 8, driven with the keyboard instead
//
// Prints each track's fastest clean run and the champion time it gives (tracks.ts: the run plus 1%, rounded to the nearest
// twentieth of a second). The keyboard driver (left, right or neither, held a few steps, through the game's steering ramp) is
// far clumsier than a skilled player with the new steering ramp, so it is only a rough check.
import { RAPIER, STEP } from "./lib.mts";
import { createBody, createReport, spawnBody, type CarBody } from "../../src/engine/threejs/game/physics.ts";
import { createTrack, type Ramp, type TrackPoint } from "../../src/engine/threejs/game/track.ts";
import { TRACKS } from "../../src/engine/threejs/game/tracks.ts";
import { buildWorld, placeCar, stepCarWorld } from "../../src/engine/threejs/game/rapier/car.ts";

type Track = ReturnType<typeof createTrack>;
const point = (): TrackPoint => ({ x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 });
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
/** Half the car's width at its tyres' outer faces, in metres. */
const CAR_HALF_WIDTH = 1.27;
// A precise player at a keyboard: left, right or neither, each choice held for this many steps (the game ramps the steering
// toward full lock), and the air brake comes this many steps after its moment.
const KEY_HOLD = 4,
  TAP_LATE = 6;
/** The game's keyboard steering ramp (sim.ts KEY_STEER): toward full lock at `on` a second, back at `back`, slower on grass. */
const KEY_STEER = { on: 5, back: 10, grass: 2 / 3 };
/** Each retry slows the stretch before a wall touch by this share, over this many metres. */
const RETRY = { slower: 0.03, before: 140, most: 80 };
/**
 * How fast the line plans its bends, as a share of the speed the steering's full turn rate (2.3 / (1 + v / 75)) holds round
 * them: the car corners faster than that rate alone says. Each track is driven with every plan, and the fastest clean run
 * kept: where a plan is too fast, its retries find the bend's real limit.
 */
const CORNERS = (process.env.CORNERS ?? "1,1.25,1.5,1.75,2,2.5,3").split(",").map(Number);

/** A smooth line through the corridor between the walls, as a lateral offset every `spacing` metres. */
function racingLine(track: Track, spacing: number) {
  const frame = point();
  // A big jump flies further, so the straight run-out it needs is longer.
  const landing = (ramp: Ramp) => ramp.s1 + (ramp.pier || ramp.height <= 4 ? 130 : 40 * ramp.height);
  // Where the line keeps clear of each block, with the same room to spare as beside a wall.
  const clear = track.blocks.map((block) => {
    const jump = track.ramps.find((ramp) => block.s0 > ramp.s0 && block.s0 - 100 < landing(ramp));
    return { s0: (jump ? jump.s0 : block.s0) - 40, s1: block.s1 + 10, side: block.side, edge: block.from - CAR_HALF_WIDTH - 1.7 };
  });
  let offsets = new Float64Array(0);
  for (let step = spacing * 4; step >= spacing; step /= 2) {
    const count = Math.floor(track.length / step) + 1;
    const cx = new Float64Array(count),
      cz = new Float64Array(count),
      rx = new Float64Array(count),
      rz = new Float64Array(count),
      low = new Float64Array(count),
      high = new Float64Array(count),
      next = new Float64Array(count),
      straight = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      const s = i * step;
      track.at(s, frame);
      cx[i] = frame.x;
      cz[i] = frame.z;
      rx[i] = -Math.cos(frame.heading);
      rz[i] = Math.sin(frame.heading);
      const slick = track.onNoGrip(s) ? 1 : 0;
      // The car cannot turn on No-Grip or in the air: from the foot of a ramp to its landing the line is straight too.
      straight[i] = slick || track.ramps.some((ramp) => s >= ramp.s0 && s < landing(ramp)) ? 1 : 0;
      const room = track.half(s) - CAR_HALF_WIDTH - 1.7;
      const pad = [...track.turbos, ...track.redTurbos].some((turbo) => s > turbo.s0 - 30 && s < turbo.s1 + 10);
      const jump = track.ramps.some((ramp) => s > ramp.s0 - 40 && s < landing(ramp));
      // Round a loop and along a wall ride it keeps to the middle, and on No-Grip it leaves more room.
      high[i] = s < track.startS + 12 ? 0 : Math.min(room - slick * 1.5, pad || track.grade(s) || track.lean(s) ? 3 : jump ? 5 : room);
      low[i] = -high[i];
      for (const zone of clear) {
        if (s < zone.s0 || s > zone.s1) continue;
        if (zone.side > 0) high[i] = Math.min(high[i], zone.edge);
        else low[i] = Math.max(low[i], -zone.edge);
      }
      const f = Math.min((i * step) / (step * 2), offsets.length - 1.001);
      next[i] = offsets.length ? offsets[Math.floor(f)] + (offsets[Math.floor(f) + 1] - offsets[Math.floor(f)]) * (f - Math.floor(f)) : 0;
      next[i] = clamp(next[i], low[i], high[i]);
    }
    const patches: Array<[number, number]> = [];
    for (let i = 2; i < count - 2; i++) {
      if (!straight[i]) continue;
      if (straight[i - 1] && patches.length) patches[patches.length - 1][1] = i;
      else patches.push([i, i]);
    }
    const layChords = () => {
      for (const [first, last] of patches) {
        const a = first - 1,
          b = last + 1;
        for (let attempt = 0; attempt < 3; attempt++) {
          const x0 = cx[a] + rx[a] * next[a],
            z0 = cz[a] + rz[a] * next[a];
          const dx = cx[b] + rx[b] * next[b] - x0,
            dz = cz[b] + rz[b] * next[b] - z0;
          let over = 0;
          for (let j = first; j <= last; j++) {
            next[j] = ((x0 - cx[j]) * dz - (z0 - cz[j]) * dx) / (rx[j] * dz - rz[j] * dx);
            const excess = next[j] - clamp(next[j], low[j], high[j]);
            if (Math.abs(excess) > Math.abs(over)) over = excess;
          }
          if (!over) break;
          next[a] = clamp(next[a] - over, low[a], high[a]);
          next[b] = clamp(next[b] - over, low[b], high[b]);
        }
      }
    };
    for (let pass = 0; pass < 1500; pass++) {
      for (let i = 2; i < count - 2; i++) {
        if (straight[i]) continue;
        const wx = (k: number) => cx[i + k] + rx[i + k] * next[i + k],
          wz = (k: number) => cz[i + k] + rz[i + k] * next[i + k];
        const tx = (4 * (wx(-1) + wx(1)) - wx(-2) - wx(2)) / 6,
          tz = (4 * (wz(-1) + wz(1)) - wz(-2) - wz(2)) / 6;
        const wanted = (tx - cx[i]) * rx[i] + (tz - cz[i]) * rz[i];
        next[i] = clamp(next[i] + 0.7 * (wanted - next[i]), low[i], high[i]);
      }
      layChords();
    }
    offsets = next;
  }
  return offsets;
}

/** The angle of the road, nose to tail, where a car that has just left the ground will come down: a thrown point's path. */
function landingAngle(track: Track, body: CarBody) {
  const frame = point();
  let x = body.x,
    y = body.y,
    z = body.z,
    vy = body.vy,
    s = body.s;
  for (let i = 0; i < 1200; i++) {
    x += body.vx * STEP;
    z += body.vz * STEP;
    vy -= 32 * STEP;
    y += vy * STEP;
    track.at(s, frame);
    // Along the course by the way the car moves along the road's heading here.
    s += (body.vx * Math.sin(frame.heading) + body.vz * Math.cos(frame.heading)) * STEP;
    const lat = (x - frame.x) * -Math.cos(frame.heading) + (z - frame.z) * Math.sin(frame.heading);
    if (vy < 0 && y <= track.ground(s, clamp(lat, -track.half(s), track.half(s)))) break;
  }
  track.at(s, frame);
  const turned = body.yaw - frame.heading;
  return Math.atan(frame.slope * Math.cos(turned) - frame.tanBank * Math.sin(turned));
}

interface Run {
  finished: boolean;
  timeMs: number;
  splitsMs: number[];
  /** Where along the course each wall touch, flip or stop began, and the speed along the car's nose there (m/s). */
  touches: Array<[number, number]>;
  wallSteps: number;
  flips: number;
  drifts: number;
  topKmh: number;
}

/** Whether the car's body touches anything but the road and the grass: scenery, or a wall's face where Rapier has it. */
function hitsSolid(w: ReturnType<typeof buildWorld>) {
  let touching = false;
  for (let i = 0; i < w.chassis.numColliders() && !touching; i++) {
    const mine = w.chassis.collider(i);
    w.world.contactPairsWith(mine, (other) => {
      if (touching || w.drivable(other)) return;
      w.world.contactPair(mine, other, (manifold) => {
        for (let k = 0; k < manifold.numContacts() && !touching; k++) touching = manifold.contactDist(k) < 0.005;
      });
    });
  }
  return touching;
}

function drive(track: Track, lineX: Float64Array, lineZ: Float64Array, limit: Float64Array, spacing: number, keyboard: boolean): Run {
  const count = limit.length;
  const sample = (values: Float64Array, s: number) => {
    const f = clamp(s / spacing, 0, count - 1.001);
    const i = Math.floor(f);
    return values[i] + (values[i + 1] - values[i]) * (f - i);
  };
  const frame = point(),
    body = createBody(),
    report = createReport();
  spawnBody(body, track, track.startS);
  const w = buildWorld(RAPIER, track);
  placeCar(w, body);
  const run: Run = { finished: false, timeMs: 0, splitsMs: [], touches: [], wallSteps: 0, flips: 0, drifts: 0, topKmh: 0 };
  let time = 0,
    checkpoint = 0,
    landing = 0,
    key = 0,
    keyLeft = 0,
    keySteer = 0,
    tapWait = 0,
    wasWall = false,
    wasFlipped = false,
    wasDrift = false;
  try {
    while (time < 240) {
      const forward = body.vx * Math.sin(body.yaw) + body.vz * Math.cos(body.yaw);
      // Aim at the line a third of a second ahead.
      const ahead = body.s + clamp(forward * 0.34, 9, 40);
      const dx = sample(lineX, ahead) - body.x,
        dz = sample(lineZ, ahead) - body.z;
      // A wall ride carries the car round its turn, so that part of the way to the aim point needs no steering.
      const rolled = track.rolled(body.s),
        carry = rolled ? ((track.at(ahead, frame).heading - track.at(body.s, frame).heading) * rolled) / 2 : 0;
      const off = Math.atan2(dx, dz) - body.yaw - carry;
      const turn = (2 * Math.max(forward, 5) * Math.sin(Math.atan2(Math.sin(off), Math.cos(off)))) / Math.hypot(dx, dz);
      const rate = (2.3 / (1 + Math.abs(forward) / 75)) * Math.max(clamp(forward / 14, -1, 1), 0.2);
      let steer = clamp(-turn / rate, -1, 1),
        accel = 1,
        brake = 0;
      const allowed = Math.min(sample(limit, body.s), sample(limit, body.s + forward * 0.1));
      if (forward > allowed + 1) accel = 0;
      // Brake in a straight line: braking with the steering on starts a drift.
      if (forward > allowed + 5) brake = 1;
      if (!body.grounded) {
        steer = accel = 0;
        // The air brake: one tap as the nose comes down to the angle of the road it will land on.
        brake = !body.locked && !body.braking && body.pitch <= landing && --tapWait < 0 ? 1 : 0;
      } else {
        tapWait = keyboard ? TAP_LATE : 0;
        if (keyboard) {
          // Braking, the keys let go.
          // Each choice of key is held KEY_HOLD steps: the key that moves the ramped steering toward the steering wanted (full
          // lock its way, or none to ease it back), or, close enough, the key that holds it there.
          if (--keyLeft < 0) {
            const want = brake ? 0 : steer,
              eps = 0.1;
            if (want > keySteer + eps) key = want > 0 ? 1 : 0;
            else if (want < keySteer - eps) key = want < 0 ? -1 : 0;
            else key = Math.abs(want) < eps ? 0 : Math.sign(want) * (Math.abs(keySteer) < Math.abs(want) ? 1 : 0);
            keyLeft = KEY_HOLD - 1;
          }
          const grass = body.grounded && Math.abs(body.lat) > track.half(body.s) ? KEY_STEER.grass : 1;
          const swing = (key !== 0 && keySteer * key >= 0 ? KEY_STEER.on * grass : KEY_STEER.back) * STEP;
          keySteer += clamp(key - keySteer, -swing, swing);
          steer = keySteer;
          // The brake waits until the steering has let go: braking with it on starts a drift.
          if (Math.abs(keySteer) > 0.25) brake = 0;
        } else if (brake) steer = 0;
      }
      const wasGrounded = body.grounded,
        previousS = body.s;
      stepCarWorld(w, body, steer, accel, brake, report, brake > 0);
      time += STEP;
      if (wasGrounded && !body.grounded) landing = landingAngle(track, body);
      // A wall's face or top, or scenery: not the road or the grass under it (a hard landing bottoms out on the road).
      const walled = w.wall.touching || w.wall.onTop || hitsSolid(w);
      if (walled) {
        run.wallSteps++;
        if (!wasWall) run.touches.push([body.s, Math.max(forward, 10)]);
      }
      wasWall = walled;
      const flipped = Math.abs(body.roll) > 1.6;
      if (flipped && !wasFlipped) {
        run.flips++;
        run.touches.push([body.s, Math.max(forward, 10)]);
      }
      wasFlipped = flipped;
      if (w.drifting && !wasDrift) {
        run.drifts++;
        if (process.env.TRACE) console.log(`    drift at s${body.s.toFixed(0)} ${(forward * 3.6).toFixed(0)} km/h, steer ${steer.toFixed(2)}, brake ${brake}`);
      }
      wasDrift = !!w.drifting;
      run.topKmh = Math.max(run.topKmh, report.speed * 3.6);
      const crossed = (line: number) => previousS < line && body.s >= line;
      const crossTime = (line: number) => time - STEP * (1 - (line - previousS) / Math.max(body.s - previousS, 1e-6));
      const next = track.checkpoints[checkpoint];
      if (next !== undefined && crossed(next)) {
        run.splitsMs.push(Math.round(crossTime(next) * 1000));
        checkpoint++;
      }
      if (checkpoint === track.checkpoints.length && crossed(track.finishS)) {
        run.finished = true;
        run.timeMs = Math.round(crossTime(track.finishS) * 1000);
        break;
      }
      // Fallen off, or stuck: no clean run from here.
      if (body.free && time > 3 && Math.abs(body.lat) > track.half(body.s) + 30) break;
    }
  } finally {
    w.free();
  }
  if (!run.finished) run.timeMs = Math.round(time * 1000);
  if (!run.finished) run.touches.push([body.s, 60]);
  return run;
}

/** Drives a track until a run is clean, slowing a little before each wall touch, flip or stop of the run before. */
export function championRun(def: (typeof TRACKS)[number], keyboard: boolean, corner: number) {
  const track = createTrack(def);
  const spacing = 8;
  const offsets = racingLine(track, spacing);
  const count = offsets.length;
  const frame = point();
  const lineX = new Float64Array(count),
    lineZ = new Float64Array(count),
    limit = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    track.at(i * spacing, frame);
    lineX[i] = frame.x - Math.cos(frame.heading) * offsets[i];
    lineZ[i] = frame.z + Math.sin(frame.heading) * offsets[i];
  }
  // Fastest speed the steering can hold through each point of the line (the game's turn rate, 2.3 / (1 + v / 75) at full
  // lock, times `corner`), then braking distances backwards.
  for (let i = 0; i < count; i++) {
    const a = Math.max(i - 1, 0),
      b = Math.min(i + 1, count - 1);
    const before = Math.atan2(lineX[i] - lineX[a], lineZ[i] - lineZ[a]),
      after = Math.atan2(lineX[b] - lineX[i], lineZ[b] - lineZ[i]);
    const bend = Math.abs(Math.atan2(Math.sin(after - before), Math.cos(after - before))) / spacing;
    limit[i] = bend < 1e-5 ? 300 : Math.min(300, (-bend + Math.sqrt(bend * bend + (4 * bend * 2.3 * corner) / 75)) / ((2 * bend) / 75));
  }
  const backwards = () => {
    for (let i = count - 2; i >= 0; i--) {
      const s = i * spacing;
      const slowing = track.onNoGrip(s) ? 10 : track.noGrip.some((patch) => s > patch.s0 - 150 && s < patch.s0) ? 18 : 45;
      limit[i] = Math.min(limit[i], Math.sqrt(limit[i + 1] ** 2 + 2 * slowing * spacing));
    }
  };
  backwards();
  let run = drive(track, lineX, lineZ, limit, spacing, keyboard),
    tries = 1;
  while ((!run.finished || run.touches.length) && tries < RETRY.most) {
    // Over the stretch before each touch, no faster than the car went there, less a little.
    for (const [at, speed] of run.touches)
      for (let i = Math.max(0, Math.floor((at - RETRY.before) / spacing)); i <= Math.min(count - 1, Math.ceil(at / spacing)); i++)
        limit[i] = Math.min(limit[i], speed) * (1 - RETRY.slower);
    backwards();
    if (process.env.TRACE) console.log(`  try ${tries}: ${run.finished ? (run.timeMs / 1000).toFixed(2) + " s" : "DNF"} touches at ${run.touches.map(([at, v]) => at.toFixed(0) + "@" + (v * 3.6).toFixed(0)).join(" ")}`);
    run = drive(track, lineX, lineZ, limit, spacing, keyboard);
    tries++;
  }
  return { run, tries };
}

/** The champion time an exact-steering run gives: plus 1%, rounded to the nearest twentieth of a second (tracks.ts). */
export const championTime = (ms: number) => Math.round((ms * 1.01) / 50) * 50;

const only = process.env.TRACKS ? process.env.TRACKS.split(",").map(Number) : null;
const modes = process.env.KEYS ? [true] : [false];
for (const def of TRACKS.filter((d) => !only || only.includes(d.id)))
  for (const keyboard of modes) {
    let best: ReturnType<typeof championRun> | null = null,
      bestCorner = 0;
    const tried: string[] = [];
    for (const corner of CORNERS) {
      const result = championRun(def, keyboard, corner);
      const clean = result.run.finished && !result.run.touches.length;
      tried.push(`${corner}:${clean ? (result.run.timeMs / 1000).toFixed(2) : "x"}`);
      if (clean && (!best || result.run.timeMs < best.run.timeMs)) {
        best = result;
        bestCorner = corner;
      }
    }
    const run = best?.run;
    console.log(
      `track ${def.id} ${def.name} [${keyboard ? "keys" : "hands"}]: ${run ? (run.timeMs / 1000).toFixed(3) + " s" : "NO CLEAN RUN"} (plan ${bestCorner}; ${tried.join(" ")}); ` +
        (run ? `drifts ${run.drifts}, top ${run.topKmh.toFixed(0)} km/h; splits ${run.splitsMs.map((ms) => (ms / 1000).toFixed(2)).join(" ")}; ` : "") +
        `champion ${run && !keyboard ? championTime(run.timeMs) : "-"} (now ${def.champion})`,
    );
  }
