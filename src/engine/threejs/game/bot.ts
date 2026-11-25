import { CAR_HALF_WIDTH, STEP, createBody, createReport, spawnBody, stepCar, type CarBody } from "./physics.ts";
import { DS, createTrack, type Ramp, type TrackDef, type TrackPoint } from "./track.ts";

/** The test bot: drives a track cleanly from the start gate to the finish with the game's own car physics. */
export interface BotRun {
  finished: boolean;
  timeMs: number;
  splitsMs: number[];
  /** Steps spent against a wall; a clean run has none. */
  wallSteps: number;
  /** Blocks run into; a clean run has none. */
  crashes: number;
  /** Each flight as [take-off distance, landing distance, seconds in the air]. */
  flights: Array<[from: number, to: number, seconds: number]>;
  topSpeed: number;
  /** Slowest speed after the launch; a stuck car shows up here. */
  slowest: number;
  /** Largest tilt of the car in radians, to catch unexpected flips. */
  maxTilt: number;
}

const point = (): TrackPoint => ({ x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 });
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
// A precise player at a keyboard, as the champion times are set for: the steering is full left, straight or full right,
// each choice held for this many steps, and the air brake comes this many steps after its moment.
const KEY_HOLD = 4,
  TAP_LATE = 6;

/** The angle of the road, nose to tail, where a car that has just left the ground will come down. */
function landingAngle(track: ReturnType<typeof createTrack>, body: CarBody) {
  const probe = { ...body },
    report = createReport();
  for (let i = 0; i < 600 && !probe.grounded; i++) stepCar(probe, track, STEP, 0, 0, 0, report);
  const frame = track.at(probe.s, point()),
    turned = probe.yaw - frame.heading;
  return Math.atan(frame.slope * Math.cos(turned) - frame.tanBank * Math.sin(turned));
}

/** A smooth line through the corridor between the walls, as a lateral offset every `spacing` metres. */
function racingLine(track: ReturnType<typeof createTrack>, spacing: number) {
  const frame = point();
  // A big jump flies further, so the straight run-out it needs is longer.
  const landing = (ramp: Ramp) => ramp.s1 + (ramp.pier || ramp.height <= 4 ? 130 : 40 * ramp.height);
  // Where the line keeps clear of each block, with the same room to spare as beside a wall: from 40 m before it
  // to 10 m past it, and from before the take-off when a jump lands that close to it.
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
      slick = new Uint8Array(count),
      straight = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      const s = i * step;
      track.at(s, frame);
      cx[i] = frame.x;
      cz[i] = frame.z;
      rx[i] = -Math.cos(frame.heading);
      rz[i] = Math.sin(frame.heading);
      slick[i] = track.onNoGrip(s) ? 1 : 0;
      // The car cannot turn on No-Grip or in the air: from the foot of a ramp to its landing the line is straight too.
      straight[i] = slick[i] || track.ramps.some((ramp) => s >= ramp.s0 && s < landing(ramp)) ? 1 : 0;
      // Start on the grid slot, cross turbo pads down the middle, and take jumps near it.
      const room = track.half(s) - CAR_HALF_WIDTH - 1.7;
      const pad = [...track.turbos, ...track.redTurbos].some((turbo) => s > turbo.s0 - 30 && s < turbo.s1 + 10);
      const jump = track.ramps.some((ramp) => s > ramp.s0 - 40 && s < landing(ramp));
      // Round a loop and along a wall ride it keeps to the middle, and on No-Grip it leaves more room: it cannot correct there.
      high[i] = s < track.startS + 12 ? 0 : Math.min(room - slick[i] * 1.5, pad || track.grade(s) || track.lean(s) ? 3 : jump ? 5 : room);
      low[i] = -high[i];
      for (const zone of clear) {
        if (s < zone.s0 || s > zone.s1) continue;
        if (zone.side > 0) high[i] = Math.min(high[i], zone.edge);
        else low[i] = Math.max(low[i], -zone.edge);
      }
      // Carry the coarser pass over as the starting guess.
      const f = Math.min((i * step) / (step * 2), offsets.length - 1.001);
      next[i] = offsets.length ? offsets[Math.floor(f)] + (offsets[Math.floor(f) + 1] - offsets[Math.floor(f)]) * (f - Math.floor(f)) : 0;
      next[i] = clamp(next[i], low[i], high[i]);
    }
    // No-Grip patches and jumps, each as its first and last sample.
    const patches: Array<[number, number]> = [];
    for (let i = 2; i < count - 2; i++) {
      if (!straight[i]) continue;
      if (straight[i - 1] && patches.length) patches[patches.length - 1][1] = i;
      else patches.push([i, i]);
    }
    /** Lays the line straight across each No-Grip patch and each jump: the car cannot turn there. */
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
            // Where the chord crosses this sample's line across the road.
            next[j] = ((x0 - cx[j]) * dz - (z0 - cz[j]) * dx) / (rx[j] * dz - rz[j] * dx);
            const excess = next[j] - clamp(next[j], low[j], high[j]);
            if (Math.abs(excess) > Math.abs(over)) over = excess;
          }
          if (!over) break;
          // The chord leaves the road: move both its ends across by as much and lay it again.
          next[a] = clamp(next[a] - over, low[a], high[a]);
          next[b] = clamp(next[b] - over, low[b], high[b]);
        }
      }
    };
    for (let pass = 0; pass < 1500; pass++) {
      for (let i = 2; i < count - 2; i++) {
        if (straight[i]) continue;
        // Least bending: each point moves toward where its four neighbours say a smooth curve would pass.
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

/**
 * Drives from the start gate, or from a standing start at distance `from` as after a respawn there.
 * `keyboard` drives as a precise player at a keyboard does, in place of the bot's own exact hands.
 */
export function runBot(def: TrackDef, from?: number, keyboard = false): BotRun {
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
  // Fastest speed the steering can hold through each point of the line, then braking distances backwards.
  for (let i = 0; i < count; i++) {
    const a = Math.max(i - 1, 0),
      b = Math.min(i + 1, count - 1);
    const before = Math.atan2(lineX[i] - lineX[a], lineZ[i] - lineZ[a]),
      after = Math.atan2(lineX[b] - lineX[i], lineZ[b] - lineZ[i]);
    const bend = Math.abs(Math.atan2(Math.sin(after - before), Math.cos(after - before))) / spacing;
    // Yaw rate v * bend must stay within 80% of full lock, 2.3 / (1 + v / 75).
    limit[i] = bend < 1e-5 ? 200 : Math.min(200, (-bend + Math.sqrt(bend * bend + (4 * bend * 1.84) / 75)) / ((2 * bend) / 75));
  }
  // The brakes barely bite on No-Grip, so braking for what follows a patch starts before it;
  // and it slows early and gently on the way to a patch, to arrive settled rather than sliding.
  for (let i = count - 2; i >= 0; i--) {
    const s = i * spacing;
    const slowing = track.onNoGrip(s) ? 10 : track.noGrip.some((patch) => s > patch.s0 - 150 && s < patch.s0) ? 18 : 45;
    limit[i] = Math.min(limit[i], Math.sqrt(limit[i + 1] ** 2 + 2 * slowing * spacing));
  }
  const sample = (values: Float64Array, s: number) => {
    const f = clamp(s / spacing, 0, count - 1.001);
    const i = Math.floor(f);
    return values[i] + (values[i + 1] - values[i]) * (f - i);
  };

  const body = createBody(),
    report = createReport();
  spawnBody(body, track, from ?? track.startS);
  const run: BotRun = { finished: false, timeMs: 0, splitsMs: [], wallSteps: 0, crashes: 0, flights: [], topSpeed: 0, slowest: Infinity, maxTilt: 0 };
  let time = 0,
    checkpoint = track.checkpoints.filter((s) => from !== undefined && s <= from).length,
    airFrom = -1,
    airTime = 0,
    landing = 0,
    key = 0,
    keyLeft = 0,
    owed = 0,
    tapWait = 0;
  while (time < 180) {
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
    // Brake in a straight line where possible: braking with lock on starts a drift.
    if (forward > allowed + 5 && (Math.abs(steer) < 0.3 || forward > allowed + 14)) brake = 1;
    if (!body.grounded) {
      steer = accel = 0;
      // The air brake: one tap as the nose comes down to the angle of the road it will land on, for a landing that keeps its speed.
      brake = !body.locked && !body.braking && body.pitch <= landing && --tapWait < 0 ? 1 : 0;
    } else {
      tapWait = keyboard ? TAP_LATE : 0;
      if (keyboard) {
        // Each choice of key is held; what it steers over or under by is owed to the next one.
        if (--keyLeft < 0) {
          owed += steer * KEY_HOLD;
          key = owed > KEY_HOLD / 2 ? 1 : owed < -KEY_HOLD / 2 ? -1 : 0;
          owed = clamp(owed - key * KEY_HOLD, -2 * KEY_HOLD, 2 * KEY_HOLD);
          keyLeft = KEY_HOLD - 1;
        }
        steer = key;
      }
    }
    const previousS = body.s,
      wasGrounded = body.grounded;
    stepCar(body, track, STEP, steer, accel, brake, report);
    time += STEP;
    if (report.wall) run.wallSteps++;
    if (report.crash) run.crashes++;
    run.topSpeed = Math.max(run.topSpeed, report.speed);
    if (time > 4) run.slowest = Math.min(run.slowest, report.speed);
    run.maxTilt = Math.max(run.maxTilt, Math.abs(body.pitch), Math.abs(body.roll));
    if (wasGrounded && !body.grounded) {
      airFrom = previousS;
      airTime = 0;
      landing = landingAngle(track, body);
    }
    if (!body.grounded) airTime += STEP;
    else if (airFrom >= 0) {
      run.flights.push([Math.round(airFrom), Math.round(body.s), Math.round(airTime * 100) / 100]);
      airFrom = -1;
    }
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
  }
  if (!run.finished) run.timeMs = Math.round(time * 1000);
  return run;
}

/** Layout facts the campaign rules depend on: flat respawns, clear road, no crossing over itself. */
export function inspectTrack(def: TrackDef) {
  const track = createTrack(def);
  const frame = point(),
    other = point();
  let lowest = Infinity,
    highest = -Infinity,
    closest = Infinity;
  for (let s = 0; s < track.length; s += DS) {
    track.at(s, frame);
    lowest = Math.min(lowest, frame.y);
    highest = Math.max(highest, frame.y);
    for (let q = s + 120; q < track.length; q += 8) {
      track.at(q, other);
      closest = Math.min(closest, Math.hypot(other.x - frame.x, other.z - frame.z));
    }
  }
  const respawns = [track.startS, ...track.checkpoints].map((s) => {
    const before = track.at(s - 6, point()),
      here = track.at(s, point()),
      after = track.at(s + 6, point());
    return {
      s,
      bank: Math.round(Math.atan(here.tanBank) * 1000) / 1000,
      slope: Math.round(here.slope * 1000) / 1000,
      bend: Math.round((after.heading - before.heading) * 1000) / 1000,
    };
  });
  return {
    length: track.length,
    raceMetres: track.finishS - track.startS,
    lowest: Math.round(lowest * 100) / 100,
    highest: Math.round(highest * 100) / 100,
    /** Nearest approach of two different parts of the course, centre to centre. */
    closestApproach: Math.round(closest),
    respawns,
  };
}