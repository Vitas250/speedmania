import { DECK, type Track, type TrackPoint } from "./track.ts";
import { clearSideWalls, followWall, hitWall, rubWall, sideWallAt, type WallTurn } from "./walls.ts";
/** A car touching a side wall, its footprint at it to within this many metres: the rounding of the step, nothing more. */
const TOUCH = 0.002;
/** A car on a wall and not moving off it, turning about its point of contact, is kept on the wall by up to this much a step: one step of the sharpest turn. */
const PIVOT_REACH = 0.1;

/** The car drives in steps of this many seconds, in the game and under the test bot alike, whatever the frame rate. */
export const STEP = 1 / 60;
export const TOP = 95,
  BOOST_TOP = 128,
  SUPER_TOP = 150,
  GRAVITY = 32;
// Car footprint: outer tyre faces and the nose-to-wing length.
export const CAR_HALF_WIDTH = 1.27,
  CAR_HALF_LENGTH = 2.25;
// A Turbo pad pushes a car that meets it the wrong way back along its arrows: how hard, and up to what speed.
const PAD_PUSH = 110,
  PAD_CARRY = 20;
// Half the wheelbase and the tyre's radius: a car that lands tilted stands on the tyres of one axle, this far from its middle.
const AXLE = 1.5,
  TYRE = 0.44;
// In the air the nose turns down one and a half times as fast as the car's path does, so it reads at racing speed;
// and the steepest it gets, which still keeps the tip of the nose off the road.
const NOSE_DROP = 1.5,
  MAX_DIVE = 0.6;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
/** The angle of the car's path through the air: above level as it climbs, below as it falls. */
const climb = (vy: number, forward: number) => Math.atan2(vy, Math.max(Math.abs(forward), 20));

export interface CarBody {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  /** How fast the nose is rising, in radians a second; negative as it drops. */
  spin: number;
  /** In the air: how far the nose stands above its turning path, set as the car leaves the ground. */
  launch: number;
  /** The air brake has locked the car's angle until it touches down. */
  locked: boolean;
  /** The brake was down on the step before: the air brake takes a fresh press. */
  braking: boolean;
  vx: number;
  vy: number;
  vz: number;
  grounded: boolean;
  s: number;
  lat: number;
  boost: number;
  /** The running boost came from a Red Turbo pad. */
  surge: boolean;
  inTurbo: boolean;
  /** It came onto the Turbo pad under it against the arrows, and is being carried back off. */
  against: boolean;
  /** It was touching a wall or a block at the end of the last step: staying against it is a scrape, not a fresh hit. */
  touching: boolean;
  /**
   * Its pose is the world's, not the unrolled course's: off the road beside a loop or under a wall ride, where the course laid
   * out flat has no place for it (only with the trial Rapier physics; see rapier/mapping.ts).
   */
  free: boolean;
  /** Where its last wall hit is turning its nose. */
  turn: WallTurn;
  /** The face of the wall it touched on the last step, pointing back toward the road. */
  faceX: number;
  faceZ: number;
}

/** What one step did, for sounds, effects and the test bot. */
export interface StepReport {
  speed: number;
  /** Speed along the car's own heading; negative in reverse. */
  rolling: number;
  landed: boolean;
  /** How hard it came down when it landed, in m/s. */
  impact: number;
  turbo: boolean;
  wall: boolean;
  /** Speed lost running into a block; 0 when it hit none. */
  crash: number;
}

export const createBody = (): CarBody => ({
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
  pitch: 0,
  roll: 0,
  spin: 0,
  launch: 0,
  locked: false,
  braking: false,
  vx: 0,
  vy: 0,
  vz: 0,
  grounded: true,
  free: false,
  s: 0,
  lat: 0,
  boost: 0,
  surge: false,
  inTurbo: false,
  against: false,
  touching: false,
  turn: { left: 0, rate: 0 },
  faceX: 0,
  faceZ: 0,
});
export const createReport = (): StepReport => ({ speed: 0, rolling: 0, landed: false, impact: 0, turbo: false, wall: false, crash: 0 });

const frame: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
const probe: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };

/**
 * Whether the car is on the road: its middle between the walls, and on the road or over it. Not off on the grass beside it,
 * nor under it where it is raised (a loop's, a wall ride's, the bridge's). Lines count, and pads and zones act, only here.
 */
export function onRoad(track: Track, body: CarBody) {
  return !body.free && Math.abs(body.lat) <= track.half(body.s) && body.y - track.ground(body.s, body.lat) > -1;
}

/** Stands the car still on the centerline at distance s, facing down the road. */
export function spawnBody(body: CarBody, track: Track, s: number) {
  track.at(s, frame);
  Object.assign(body, {
    x: frame.x,
    z: frame.z,
    y: track.ground(s, 0),
    yaw: frame.heading,
    pitch: 0,
    roll: 0,
    spin: 0,
    launch: 0,
    locked: false,
    braking: false,
    vx: 0,
    vy: 0,
    vz: 0,
    grounded: true,
    free: false,
    s,
    lat: 0,
    boost: 0,
    surge: false,
    inTurbo: false,
    against: false,
    touching: false,
  });
  body.turn.left = 0;
}

/**
 * Advances the car by dt seconds under steer (-1..1, right positive), accel and brake (0..1).
 * `pressed` is whether the driver has the brake down at all, which is what the air brake goes by:
 * on the keyboard a held throttle cancels the brake on the ground, and must not cancel the air brake.
 */
export function stepCar(body: CarBody, track: Track, dt: number, steer: number, accel: number, brake: number, report: StepReport, pressed = brake > 0) {
  report.landed = report.turbo = report.wall = false;
  report.crash = report.impact = 0;
  const before = body.s,
    headingBefore = track.warped ? track.at(before, frame).heading : 0;
  /**
   * How much a side wall whose face points `nx, nz` grips and drags a car on it at distance s: 1 for a wall the car runs
   * into. On a wall ride the low wall is the floor the car's weight rests on, and pressing on it there is gravity, not the
   * car driving into it: the more the road is rolled, the less it grips and drags, so a car resting there drives on along it.
   */
  const wallRub = (nx: number, nz: number, s: number) => {
    const lean = track.warped ? track.lean(s) : 0;
    if (!lean) return 1;
    track.at(s, probe);
    // Gravity pulls a car down the rolled road; the wall it pulls it onto faces back up it.
    const floor = (nx * -Math.cos(probe.heading) + nz * Math.sin(probe.heading)) * Math.sin(lean) > 0;
    return floor ? Math.cos(lean) ** 2 : 1;
  };
  const fx = Math.sin(body.yaw),
    fz = Math.cos(body.yaw),
    rx = -fz,
    rz = fx;
  let forward = body.vx * fx + body.vz * fz,
    lateral = body.vx * rx + body.vz * rz;
  if (body.grounded) {
    // No-Grip: the tyres barely bite, so the car keeps sliding the way it was already going.
    const slick = track.onNoGrip(body.s);
    // Engine-Off: no drive and no reverse. The car rolls on, losing about 10 m/s for every 100 m.
    const dead = track.onEngineOff(body.s);
    const top = body.boost > 0 ? (body.surge ? SUPER_TOP : BOOST_TOP) : TOP;
    // The engine drives the car up to its top speed and never holds it back: speed gained on a Turbo pad
    // stays once the boost runs out, until the driver eases off, brakes, turns hard or hits something.
    // Rubbing a wall, the tyres scrub and drive at half strength: with the scrape's drag (see walls.ts), a car sliding along a
    // wall slows down above about 120 km/h, and below that still gathers speed gently, so it can always drive off along it.
    // Resting on a wall ride's low wall is not rubbing it (see wallRub).
    const scrub = body.touching ? 1 - 0.5 * wallRub(body.faceX, body.faceZ, before) : 1;
    // The speed the car is really rolling at, before the engine's push this step: what steering needs.
    const rolling = forward;
    if (accel > 0 && !dead) forward += accel * (body.boost > 0 ? (body.surge ? 95 : 70) : 46) * (slick ? 0.3 : 1) * scrub * Math.max(0, 1 - forward / top) * dt;
    else forward -= forward * (slick ? 0.08 : dead ? 0.1 : 0.35) * dt;
    const brakes = slick ? 0.2 : 1;
    if (brake > 0 && (forward > 1 || !dead)) forward = forward > 1 ? forward - 70 * brakes * brake * dt : Math.max(forward - 26 * brakes * brake * dt, -22);
    // Braking while turning at speed breaks traction into a drift.
    const drifting = brake > 0 && Math.abs(steer) > 0.3 && forward > 25;
    lateral *= Math.exp(-(slick ? 0.35 : drifting ? 1.8 : 10) * dt);
    const rate = (2.3 / (1 + Math.abs(forward) / 75)) * (drifting ? 1.5 : 1);
    body.vx = fx * forward + rx * lateral;
    body.vz = fz * forward + rz * lateral;
    // Steering needs the car rolling. Against a wall that holds it still, it does not turn on the spot: it backs off or slides
    // away first, and steers as it rolls.
    const steering = body.touching ? rolling : forward;
    // Steering off a wall the car is touching turns as sharply as at low speed, so it comes away at any speed.
    const away = body.touching && -steer * (fz * body.faceX - fx * body.faceZ) > 0;
    body.yaw -= steer * (away ? Math.max(rate, 2.3) : rate) * clamp(steering / 14, -1, 1) * dt;
  } else {
    // In the air the car cannot be steered. Its nose turns down with the car's path from the moment it leaves the ground,
    // at a steady rate, the way a car pitches off the end of a ramp; it never comes back up.
    // Air brake: one fresh press of the brake locks the angle it has reached until it touches down.
    if (pressed && !body.braking) body.locked = true;
    const from = body.pitch;
    if (!body.locked) body.pitch = Math.max(Math.min(from, NOSE_DROP * climb(body.vy, forward) + body.launch), -MAX_DIVE);
    body.spin = (body.pitch - from) / dt;
    body.roll *= Math.exp(-2 * dt);
  }
  body.braking = pressed;
  body.x += body.vx * dt;
  body.z += body.vz * dt;
  const located = track.locate(body.x, body.z, body.s);
  body.s = located.s;
  body.lat = located.lat;
  track.at(body.s, frame);
  const tx = Math.sin(frame.heading),
    tz = Math.cos(frame.heading),
    sx = -tz,
    sz = tx;
  if (track.warped && body.grounded) {
    // Gravity on the bent road: it slows the climb round a loop and speeds the way down, and pulls the car down a wall ride.
    const lean = track.lean(body.s);
    // A road rolled onto its side carries the car round its turn: the further it is rolled, the less of the turn
    // is left for the steering, so on the wall the car holds its height instead of running up it.
    const carried = (frame.heading - headingBefore) * track.rolled(body.s),
      cos = Math.cos(carried),
      sin = Math.sin(carried),
      vx = body.vx;
    body.vx = vx * cos + body.vz * sin;
    body.vz = body.vz * cos - vx * sin;
    body.yaw += carried;
    const along = -GRAVITY * 0.6 * track.grade(body.s) * dt,
      down = -GRAVITY * 1.25 * Math.sin(lean) * dt;
    body.vx += tx * along + sx * down;
    body.vz += tz * along + sz * down;
  }
  // Walls, blocks and barriers. Every one stops the car's footprint, so a wheel or the nose never passes inside it,
  // and meets it the same way: see hitWall. A wall's turn of the nose comes first, so the footprint is kept out as it ends up.
  followWall(body, dt);
  let touching = false;
  const hit = (nx: number, nz: number, rub = 1) => {
    touching = true;
    body.faceX = nx;
    body.faceZ = nz;
    report.crash = Math.max(report.crash, hitWall(body, nx, nz, dt, rub));
  };
  /** Moves the car straight onto a side wall it stands this far off, along the wall's face. */
  const onto = (nx: number, nz: number, gap: number) => {
    body.x -= nx * gap;
    body.z -= nz * gap;
    const spot = track.locate(body.x, body.z, body.s);
    body.s = spot.s;
    body.lat = spot.lat;
    track.at(body.s, frame);
  };
  const face = clearSideWalls(body, track, CAR_HALF_WIDTH, CAR_HALF_LENGTH);
  if (face) {
    const spot = track.locate(body.x, body.z, body.s);
    body.s = spot.s;
    body.lat = spot.lat;
    track.at(body.s, frame);
    hit(face.nx, face.nz, wallRub(face.nx, face.nz, body.s));
    report.wall = true;
  } else if (body.touching) {
    // On the side wall it touched on the last step, though not into it this step. A wall counts only while the car is touching
    // it: a car moving off it is free at once. One not moving off it stays on it, as a real one does, turning about the point it
    // touches with, so its nose easing round or a hair of rounding does not lift it off and drop it back, which makes it judder;
    // it goes on rubbing along it step after step.
    const near = sideWallAt(body, track, CAR_HALF_WIDTH, CAR_HALF_LENGTH, PIVOT_REACH);
    const toward = near ? body.vx * near.nx + body.vz * near.nz : 0;
    if (near && (toward <= 0 || near.gap <= TOUCH)) {
      if (toward <= 0 && near.gap > 0) onto(near.nx, near.nz, near.gap);
      const rub = wallRub(near.nx, near.nz, body.s);
      if (toward < 0) hit(near.nx, near.nz, rub);
      else {
        touching = true;
        body.faceX = near.nx;
        body.faceZ = near.nz;
        rubWall(body, near.nx, near.nz, dt, rub);
      }
      report.wall = true;
    }
  }
  if (touching && body.vx * body.faceX + body.vz * body.faceZ <= 0) {
    // A car on a side wall and not moving off it turns about the point it touches the wall with, as a real one does: as its nose
    // eases round this step, that point stays on the wall instead of swinging a hair off it, so the rub carries on smoothly.
    const on = sideWallAt(body, track, CAR_HALF_WIDTH, CAR_HALF_LENGTH, PIVOT_REACH);
    if (on && on.gap > 0) onto(on.nx, on.nz, on.gap);
  }
  const turned = body.yaw - frame.heading;
  // The footprint's reach across the road and along it.
  const sideways = Math.abs(Math.cos(turned)) * CAR_HALF_WIDTH + Math.abs(Math.sin(turned)) * CAR_HALF_LENGTH,
    lengthways = Math.abs(Math.cos(turned)) * CAR_HALF_LENGTH + Math.abs(Math.sin(turned)) * CAR_HALF_WIDTH;
  // Blocks: a pillar's head standing up through a banked bridge deck.
  for (const block of track.blocks) {
    // How far the footprint reaches past the block's near face, its far face and its inner end.
    const front = body.s + lengthways - block.s0,
      back = block.s1 - body.s + lengthways,
      inside = block.side * body.lat + sideways - block.from;
    if (front <= 0 || back <= 0 || inside <= 0) continue;
    // A car in the air passes over a block that stands lower than it flies.
    const tall = Math.min(block.side * body.lat + sideways, track.half(body.s)) * block.rise - DECK;
    if (!body.grounded && body.y - track.ground(body.s, body.lat) >= tall) continue;
    // The face the footprint went through this step: a step's whole travel counts, so a fast car never passes through.
    const moved = body.s - before;
    if (front <= Math.max(moved, 0) + 0.5 || front < Math.min(back, inside)) {
      // Its near face.
      body.x -= tx * (front + 0.01);
      body.z -= tz * (front + 0.01);
      body.s -= front + 0.01;
      hit(-tx, -tz);
    } else if (back <= Math.max(-moved, 0) + 0.5 || back < inside) {
      // Backing into its far face.
      body.x += tx * (back + 0.01);
      body.z += tz * (back + 0.01);
      body.s += back + 0.01;
      hit(tx, tz);
    } else {
      // Alongside: its inner end, facing the middle of the road.
      body.x -= sx * block.side * (inside + 0.01);
      body.z -= sz * block.side * (inside + 0.01);
      body.lat -= block.side * (inside + 0.01);
      hit(-sx * block.side, -sz * block.side);
    }
  }
  // A ramp ends in a wall as high as its jump: the lip, or the drop off a pier. A car coming back up the road
  // below the top of it runs into that wall instead of being lifted onto the ramp.
  for (const ramp of track.ramps) {
    if (before < ramp.s1 || body.y > track.ground(ramp.s1, body.lat) - 0.3) continue;
    const closing = body.vx * tx + body.vz * tz;
    // The wall stops the tail. A car that came down just past the lip, its tail still over the ramp, is held by its middle instead.
    const tail = closing <= 0 && before - lengthways > ramp.s1 - 0.5 ? lengthways : 0,
      short = ramp.s1 + tail + 0.01 - body.s;
    if (short <= 0) continue;
    body.x += tx * short;
    body.z += tz * short;
    body.s += short;
    hit(tx, tz);
  }
  // The walls across the two ends of the road stop the footprint as the side walls do.
  const overrun = Math.max(track.startWall + 0.05 + lengthways - body.s, 0) + Math.min(track.endWall - 0.05 - lengthways - body.s, 0);
  if (overrun) {
    body.x += tx * overrun;
    body.z += tz * overrun;
    body.s += overrun;
    const way = Math.sign(overrun);
    hit(tx * way, tz * way);
  }
  body.touching = touching;
  // Vertical: follow the road, leave it over crests and the ramp lips.
  const ground = track.ground(body.s, body.lat);
  const along = body.vx * tx + body.vz * tz,
    across = body.vx * sx + body.vz * sz;
  const fx2 = Math.sin(body.yaw),
    fz2 = Math.cos(body.yaw);
  // The road's own angle under the car, nose to tail and side to side.
  const pitch = Math.atan(frame.slope * (fx2 * tx + fz2 * tz) + frame.tanBank * (fx2 * sx + fz2 * sz));
  const roll = Math.atan(frame.slope * (-fz2 * tx + fx2 * tz) + frame.tanBank * (-fz2 * sx + fx2 * sz));
  // A car tilted off the road stands on one axle: the wheels at that end touch first,
  // and its middle rides this far above the road until the other end comes down.
  const standing = () => AXLE * Math.abs(Math.sin(body.pitch - pitch)) + TYRE * (1 - Math.cos(body.pitch - pitch));
  if (body.grounded) {
    const before = standing();
    // The suspension swings the body onto the road: a car that came down off the road's angle rocks onto its wheels, once, and settles.
    body.spin += ((pitch - body.pitch) * 200 - body.spin * 13) * dt;
    body.pitch += body.spin * dt;
    body.roll += (roll - body.roll) * (1 - Math.exp(-14 * dt));
    // Its middle comes down with the end that was still in the air.
    body.y += standing() - before;
  }
  const tilt = body.pitch - pitch,
    rest = standing();
  // A wall only stops the car across the road: its climb up a banked road's side goes with the speed the wall took,
  // so wall contact never lifts it off the road.
  if (touching && body.grounded) body.vy = Math.min(body.vy, frame.slope * along + frame.tanBank * across);
  body.vy -= GRAVITY * dt;
  body.y += body.vy * dt;
  if (body.y <= ground + rest + 0.02) {
    // The road's own rise under the car.
    const follow = frame.slope * along + frame.tanBank * across;
    let rebound = 0;
    if (!body.grounded) {
      // Touchdown: how hard the car came down onto the road.
      const impact = follow - body.vy;
      report.landed = impact > 8;
      report.impact = impact;
      // Landing at the road's own angle keeps the car's speed; the further off it lands, the more the hit takes, up to 14%.
      const loss = Math.min(0.14, Math.max(0, Math.abs(tilt) - 0.04) * 0.3) * clamp(impact / 10, 0, 1);
      body.vx *= 1 - loss;
      body.vz *= 1 - loss;
      // The suspension takes a soft landing whole; a hard one throws the car back up once, a hand's height at most.
      rebound = clamp((impact - 6) * 0.15, 0, 2.5);
      body.locked = false;
    }
    body.y = ground + rest;
    body.vy = follow + rebound;
    body.grounded = true;
  } else if (body.y - ground - rest > 0.15) {
    // Leaving the ground: the nose starts down from the angle it has now.
    if (body.grounded) body.launch = body.pitch - NOSE_DROP * climb(body.vy, body.vx * fx2 + body.vz * fz2);
    body.grounded = false;
  }
  if (body.grounded) {
    const surge = track.onRedTurbo(body.s, body.lat),
      inTurbo = surge || track.onTurbo(body.s, body.lat);
    // A pad drives the car the way its arrows point. A car that comes onto it against them, turned round or in reverse,
    // is slowed, stopped and carried back off the way it came, and gets no boost until it has left the pad.
    const against = inTurbo && (body.against || along < 0 || fx2 * tx + fz2 * tz <= 0);
    if (against) {
      const push = Math.min((surge ? 1.4 : 1) * PAD_PUSH * dt, PAD_CARRY - along);
      if (push > 0) {
        body.vx += tx * push;
        body.vz += tz * push;
      }
      body.boost = 0;
    } else if (inTurbo) {
      body.boost = Math.max(body.boost, surge ? 3.2 : 1.8);
      if (surge) body.surge = true;
    }
    // The boost's sound belongs to a car the pad is driving forward, not to one it is pushing back.
    report.turbo = inTurbo && !against && !body.inTurbo;
    body.inTurbo = inTurbo && !against;
    body.against = against;
  }
  body.boost = Math.max(0, body.boost - dt);
  if (!body.boost) body.surge = false;
  report.speed = Math.hypot(body.vx, body.vz);
  report.rolling = body.vx * Math.sin(body.yaw) + body.vz * Math.cos(body.yaw);
  return report;
}