import type { Track, TrackPoint } from "./track.ts";

/** What a wall hit leaves the car doing for a moment: its nose turns `left` radians more, at `rate` radians a second. */
export interface WallTurn {
  left: number;
  rate: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const lerp = (a: number, b: number, t: number) => a + (b - a) * clamp(t, 0, 1);
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const DEGREES = 180 / Math.PI;
/** Coming back into a wall faster than this, in m/s, is a fresh hit even while still touching it. */
const FRESH = 4;
/** Every fresh hit sends the car back off the wall at least this fast, in m/s, so it is not left pressed against it. */
const SEPARATE = 1.2;
/** The nose's turn on a hit: this share of its angle to the wall, at most this many radians, over this many seconds. */
const TURN_SHARE = 0.5,
  TURN_MAX = 0.2,
  TURN_TIME = 0.1;
/** While scraping with its nose into the wall, the wall eases it back toward parallel at up to this rate a second. */
const SCRAPE_ALIGN = 4;
/** The nose eases back in full once the car slides along the wall this fast, in m/s, and less below: a car held still keeps its angle. */
const ALIGN_SPEED = 6;
/**
 * How square the nose is to the wall (the cosine of its angle to the wall's face), between which the nose goes from easing back
 * in full to keeping its angle: a nose pushed into the wall inside the grip's reach is held, not swung round by the wall.
 */
const ALIGN_SQUARE = 0.6,
  HOLD_SQUARE = 0.85;
/**
 * Wall friction: each m/s the car presses into the wall stops up to this much of its slide along it. A car pushing its nose into
 * the wall within atan(WALL_GRIP) of square (about 37°) is held where it is; at a shallower angle its engine beats the friction,
 * and it slides off along the wall, smoothly gathering speed.
 */
const WALL_GRIP = 0.75;
/** Once the car is sliding along the wall, faster than SLIP_SPEED m/s, its grip falls to this: a car that breaks loose slides off cleanly. */
const WALL_SLIDE = 0.55,
  SLIP_SPEED = 1;
/**
 * Scraping costs speed: while the car presses on a wall, its slide along it fades by this share a second. At racing speed that
 * beats the engine, so a car rubbing a wall always slows down (on a banked turn too, where the bank leans it onto the inner
 * wall); with the tyres scrubbing (see physics.ts), full throttle against a wall settles at about 120 km/h.
 */
const SCRAPE_DRAG = 0.45;

/** Share of its speed the car keeps after hitting a wall at this many degrees: sliding off a scrape, losing most head-on. */
function kept(angle: number) {
  if (angle < 20) return lerp(0.95, 0.85, angle / 20);
  if (angle < 60) return lerp(0.8, 0.5, (angle - 20) / 40);
  return lerp(0.5, 0.2, (angle - 60) / 30);
}

interface Hit {
  x: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  turn: WallTurn;
}

/**
 * A car meets a wall whose face points `nx, nz` (a unit vector on the ground, back toward the road).
 *
 * Coming in faster than FRESH, it is a crash: its speed into the wall goes, with a small bounce; its speed along the wall
 * stays, less the more squarely it hit. Its nose turns once, a little and quickly, toward the wall's line (head-on, a little
 * further the way it was already angled).
 *
 * Slower than that, the car is pressing on the wall, steadily and without bouncing: it stops moving into it, and the press
 * grips the wall (see WALL_GRIP), so a nose pushed squarely into it is held still, and a car at a shallower angle slides off
 * along it, losing speed as it rubs (see SCRAPE_DRAG). While it slides, a nose pointed into the wall eases back toward parallel;
 * the wall never turns the nose toward itself.
 * `rub` is how much the wall grips and drags, 1 for a wall the car runs into: on a wall ride the low wall is the floor the
 * car's weight rests on, and pressing on it there is gravity, not the car driving into it, so it grips and drags hardly at all.
 * Returns the speed the hit took, in m/s.
 */
export function hitWall(car: Hit, nx: number, nz: number, dt: number, rub = 1) {
  const into = car.vx * nx + car.vz * nz;
  const wx = -nz,
    wz = nx,
    hx = Math.sin(car.yaw),
    hz = Math.cos(car.yaw);
  // Parallel to the wall, the way the nose points along it, and how far the nose stands off that line.
  const way = Math.sign(hx * wx + hz * wz || car.vx * wx + car.vz * wz) || 1,
    off = wrap(Math.atan2(way * wx, way * wz) - car.yaw);
  if (-into <= FRESH) {
    if (into < 0) {
      car.vx -= into * nx;
      car.vz -= into * nz;
      const slide = car.vx * wx + car.vz * wz,
        friction = lerp(WALL_GRIP, WALL_SLIDE, Math.abs(slide) / SLIP_SPEED) * rub,
        grip = Math.sign(slide) * Math.min(Math.abs(slide), friction * -into);
      car.vx -= grip * wx;
      car.vz -= grip * wz;
      // This step's move went at the speed before the grip: take back the part it stopped, so a car held by the wall does not creep.
      car.x -= grip * wx * dt;
      car.z -= grip * wz * dt;
    }
    rubWall(car, nx, nz, dt, rub);
    return 0;
  }
  if (into >= 0) return 0;
  const alongX = car.vx - into * nx,
    alongZ = car.vz - into * nz,
    along = Math.hypot(alongX, alongZ);
  const speed = Math.hypot(car.vx, car.vz),
    angle = Math.asin(Math.min(1, -into / speed)) * DEGREES;
  // A harder hit bounces a little more: 10% of the speed into the wall, up to 25%, and always enough to come off it.
  const bounce = Math.max(SEPARATE, -into * (0.1 + 0.15 * clamp(-into / 40, 0, 1))),
    left = Math.min(along, Math.sqrt(Math.max(0, (kept(angle) * speed) ** 2 - bounce * bounce)));
  const scale = along > 1e-6 ? left / along : 0;
  car.vx = alongX * scale + nx * bounce;
  car.vz = alongZ * scale + nz * bounce;

  let turn: number;
  if (angle < 60) turn = clamp(off * TURN_SHARE, -TURN_MAX, TURN_MAX);
  else {
    // Head-on: a little further the way the car was already angled off square to the wall; square on, no turn at all.
    const facing = hx * -nx + hz * -nz >= 0 ? 1 : -1,
      square = Math.atan2(-nx * facing, -nz * facing);
    turn = clamp(wrap(car.yaw - square) * 0.5, -0.15, 0.15);
  }
  car.turn.left = turn;
  car.turn.rate = Math.abs(turn) / TURN_TIME;
  return speed - Math.hypot(car.vx, car.vz);
}

/**
 * A car rubbing along a wall whose face points `nx, nz`, right up against it: the rub costs speed (see SCRAPE_DRAG), and a nose
 * pointed into the wall eases back toward parallel as the car slides, unless it is pushed in squarely enough to be held.
 * It never stops the car moving toward the wall: only the wall itself does that (see hitWall). `rub`: see hitWall.
 */
export function rubWall(car: { vx: number; vz: number; yaw: number }, nx: number, nz: number, dt: number, rub = 1) {
  const wx = -nz,
    wz = nx,
    hx = Math.sin(car.yaw),
    hz = Math.cos(car.yaw);
  const drag = (car.vx * wx + car.vz * wz) * (1 - Math.exp(-SCRAPE_DRAG * rub * dt));
  car.vx -= drag * wx;
  car.vz -= drag * wz;
  const square = -(hx * nx + hz * nz);
  if (square > 0) {
    const way = Math.sign(hx * wx + hz * wz || car.vx * wx + car.vz * wz) || 1,
      off = wrap(Math.atan2(way * wx, way * wz) - car.yaw),
      sliding = clamp(Math.abs(car.vx * wx + car.vz * wz) / ALIGN_SPEED, 0, 1),
      loose = clamp((HOLD_SQUARE - square) / (HOLD_SQUARE - ALIGN_SQUARE), 0, 1);
    car.yaw += off * (1 - Math.exp(-SCRAPE_ALIGN * sliding * loose * dt));
  }
}

/** Runs the rest of the last wall hit's turn of the nose. */
export function followWall(car: { yaw: number; turn: WallTurn }, dt: number) {
  if (!car.turn.left) return;
  const step = Math.sign(car.turn.left) * Math.min(Math.abs(car.turn.left), car.turn.rate * dt);
  car.yaw += step;
  car.turn.left -= step;
}

const edge: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };

/**
 * The face of the side wall the car's footprint is right up against, within `reach` metres of it, and the gap to it, or null
 * when every point of the footprint stands clear of both walls by more than that. Moves nothing.
 */
export function sideWallAt(car: { x: number; z: number; yaw: number; s: number }, track: Track, halfWidth: number, halfLength: number, reach: number) {
  const fx = Math.sin(car.yaw),
    fz = Math.cos(car.yaw),
    rx = -fz,
    rz = fx;
  let closest = -reach,
    side = 0,
    at = 0;
  for (const l of [halfLength, 0, -halfLength])
    for (const w of [halfWidth, -halfWidth]) {
      const spot = track.locate(car.x + fx * l + rx * w, car.z + fz * l + rz * w, car.s),
        over = Math.abs(spot.lat) - (track.half(spot.s) - 0.05);
      if (over >= closest) {
        closest = over;
        side = Math.sign(spot.lat);
        at = spot.s;
      }
    }
  if (!side) return null;
  track.at(at, edge);
  // `gap`: how far the footprint's nearest point stands off the wall (0 or less: touching it).
  return { nx: side * Math.cos(edge.heading), nz: -side * Math.sin(edge.heading), gap: -closest };
}

/**
 * Keeps the car's whole footprint (its four corners and the middle of each side, each found on the road where it stands)
 * inside the side walls. The deepest point that has gone past a wall moves the car straight back out along that wall's
 * face, in this step; a few passes settle a footprint touching at more than one point. Returns the face it met, or null.
 */
export function clearSideWalls(car: { x: number; z: number; yaw: number; s: number }, track: Track, halfWidth: number, halfLength: number) {
  const fx = Math.sin(car.yaw),
    fz = Math.cos(car.yaw),
    rx = -fz,
    rz = fx;
  let face: { nx: number; nz: number } | null = null;
  for (let pass = 0; pass < 3; pass++) {
    let deepest = 0,
      side = 0,
      at = 0;
    for (const l of [halfLength, 0, -halfLength])
      for (const w of [halfWidth, -halfWidth]) {
        const spot = track.locate(car.x + fx * l + rx * w, car.z + fz * l + rz * w, car.s),
          over = Math.abs(spot.lat) - (track.half(spot.s) - 0.05);
        if (over > deepest) {
          deepest = over;
          side = Math.sign(spot.lat);
          at = spot.s;
        }
      }
    if (deepest <= 0) break;
    track.at(at, edge);
    // The face points back across the road, away from the side the car has gone past.
    const nx = side * Math.cos(edge.heading),
      nz = -side * Math.sin(edge.heading);
    car.x += nx * deepest;
    car.z += nz * deepest;
    face ??= { nx, nz };
  }
  return face;
}