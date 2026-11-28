import type { RigidBody } from "@dimforge/rapier3d-deterministic-compat";
import * as THREE from "three";
import { CAP_TOP } from "../borders.ts";
import { STEP } from "../physics.ts";
import { CAR_FLOOR, CAR_HULL, CAR_WHEELS, FLOOR_HALF, carSidePoints } from "../carShape.ts";
import { WALL, type Track } from "../track.ts";
import { wallFoot } from "./colliders.ts";
import { unroll, type Unrolled } from "./mapping.ts";

/**
 * The car against the track's side walls, worked out against the walls' true shape rather than Rapier's triangle meshes of
 * them. A wall's face is the edge of the road, its half-width out from the centreline in the road's own frame, on straights,
 * curves, narrowings, loops and wall rides alike: so each point down the car's sides is taken onto the unrolled course
 * (mapping.ts), and where it would end the step past the face it is pushed back, with an impulse at that point. A real
 * barrier's push: it stops the corner going in, gives back a little of the speed it came in with, and drags along its face;
 * the car's own mass and turning inertia decide how the push moves it and swings its nose. It never tips the car: the push
 * meets the car's side above its weight, and on a car pressed along a wall (a scrape, a drift along a turn's inside) that
 * leaned it off the road, a little more each step, until the wheels on one side were in the road and those on the other
 * in the wall. So the push turns the car only about its own up. On Rapier's meshes the car's sides caught
 * on the seams between triangles, now and then, and were flung off the wall.
 *
 * Rapier still has the walls for everything else: the car's body landing on a wall's top or flying into its outside.
 */

/** How much of the speed a corner comes into a wall with the wall gives back, and how hard the wall drags on it sliding along. */
const BOUNCE = 0.12;
export const DRAG = 0.3;
/**
 * A point already this far into a wall (metres) is pushed out of it at most this much a step: a wall stops what comes at it,
 * whatever its speed, but a point found deep in it (a car rolling off a wall's top down beside it) is eased out, not shot out.
 * Undone at once, half a metre of it flung a car sideways at a hundred metres a second.
 */
const CORRECT = 0.1;
/** Coming into the wall slower than this, in m/s, it gives nothing back: a car leaning on it stays on it. */
const BOUNCE_FROM = 2;
/** Rounds of pushes, each on every point, so pushes at the car's two ends settle together. */
const ROUNDS = 4;
/**
 * The points down the car's sides that meet a wall, in its own frame (carShape.ts): its side as one straight line at its widest,
 * the rear tyres' outer faces, along its tyres, at its weight's height and its tyres' tops; and its nose and wing past them.
 * Each side's, the right's first; y up from the bottom of the wheels.
 */
const SIDES = [1, -1].map((side) =>
  carSidePoints().map(([x, y, z]) => [side * x, y, z] as const),
);

export interface WallContact {
  /** Whether a wall's face pushed the car this step, and the way it pushed it (summed, not normalised). */
  touching: boolean;
  push: THREE.Vector3;
  /** Whether the car lies on a wall's top (see TOP). */
  onTop: boolean;
  /** How hard its tyres were pressed onto walls' tops this step (an impulse), and the tops' up, weighted by it (see TREAD). */
  tread: number;
  treadUp: THREE.Vector3;
}

/**
 * The walls' flat tops, worked out here too rather than by Rapier's triangles of them: sliding fast along a top where it rises
 * into a banked turn, the car's body met Rapier's seams between its triangles as steps facing back down the road and was flung
 * high into the air. Every point of the car's outline and floor (carShape.ts) that would end the step sunk into a wall's top,
 * having been at most `reach` metres under it (coming down onto it, or lying on it, rather than pressed into the face), is
 * pushed back up out of it, square to the top, and dragged along it as the faces drag.
 * Its push turns the car about every axis: a car balanced on a wall's narrow top tips off it as a real one would.
 */
const TOP = { reach: 0.08, firm: 0.3 };
/**
 * The points of the car's outline, floor and tyres, in its own frame (y up from the bottom of the wheels), that meet a wall's
 * top: the outline's; a grid over the floor's underside, close enough across (a third of a metre) that a few always stand on a
 * top narrower than the floor; and each tyre's tread round its bottom, across its width, so a tyre over a top stands on it
 * rather than sinking into it (the wheels are rays, which only the road and the grass stop).
 */
const TOP_POINTS: (readonly [number, number, number])[] = [
  ...CAR_HULL,
  ...CAR_WHEELS.flatMap((wheel) =>
    [-1, 1].flatMap((side) =>
      [-0.85, 0, 0.85].flatMap((across) =>
        [-0.9, -0.45, 0, 0.45, 0.9].map(
          (angle) => [side * (wheel.track + across * wheel.half), wheel.radius * (1 - Math.cos(angle)), wheel.z + wheel.radius * Math.sin(angle)] as const,
        ),
      ),
    ),
  ),
  ...[-1, -0.5, 0, 0.5, 1].flatMap((u) =>
    [0, 0.25, 0.5, 0.75, 1].map((v) => [u * FLOOR_HALF, CAR_FLOOR.low, CAR_FLOOR.back + (CAR_FLOOR.front - CAR_FLOOR.back) * v] as const),
  ),
];

/**
 * TOP_POINTS from here to TREAD_END are the tyres' treads. A tyre standing on a top rolls along it: the top drags it only
 * sideways, not along the way it rolls, and the car drives on it (car.ts), as it does on the road.
 */
const TREAD_START = CAR_HULL.length,
  TREAD_END = TREAD_START + CAR_WHEELS.length * 2 * 3 * 5;

const quat = new THREE.Quaternion(),
  inverse = new THREE.Quaternion(),
  local = new THREE.Vector3(),
  point = new THREE.Vector3(),
  arm = new THREE.Vector3(),
  speed = new THREE.Vector3(),
  ahead = new THREE.Vector3(),
  normal = new THREE.Vector3(),
  slide = new THREE.Vector3(),
  twist = new THREE.Vector3(),
  rolling = new THREE.Vector3(),
  carUp = new THREE.Vector3(),
  turnBy = new THREE.Vector3(),
  lift = new THREE.Vector3(),
  a = new THREE.Vector3(),
  b = new THREE.Vector3(),
  c = new THREE.Vector3(),
  where: Unrolled = {
    s: 0,
    lat: 0,
    x: 0,
    y: 0,
    z: 0,
    free: false,
    sectionS: NaN,
    sectionLat: NaN,
    sectionAbove: NaN,
  },
  here: Unrolled = {
    s: 0,
    lat: 0,
    x: 0,
    y: 0,
    z: 0,
    free: false,
    sectionS: NaN,
    sectionLat: NaN,
    sectionAbove: NaN,
  },
  now = { s: 0, lat: 0, above: 0 },
  then = { s: 0, lat: 0, above: 0 };

/**
 * Pushes the car out of the side walls for this step, before Rapier's: `chassis` with its origin `ride` above the bottom of
 * its wheels, its mass and its turning inertia about its own axes. `hint` is its distance along the course a moment ago.
 */
export function pushOffWalls(
  track: Track,
  chassis: RigidBody,
  ride: number,
  mass: number,
  inertia: { x: number; y: number; z: number },
  hint: number,
  lat: number,
  out: WallContact,
) {
  out.touching = out.onTop = false;
  out.push.set(0, 0, 0);
  out.tread = 0;
  out.treadUp.set(0, 0, 0);
  // Nowhere near a wall: nothing to do (half the car's diagonal and a step's travel sideways to spare).
  // Off the flat course (lat NaN: beside a loop or under a wall ride), each point finds its own way.
  if (
    Math.abs(lat) < track.half(hint) - 4 ||
    Math.abs(lat) > track.half(hint) + WALL + 4
  )
    return out;
  const r = chassis.rotation();
  quat.set(r.x, r.y, r.z, r.w);
  inverse.copy(quat).invert();
  carUp.set(0, 1, 0).applyQuaternion(quat);
  // Which side of each wall the car itself is on, by its centre: beyond a wall's middle, it is outside that wall (fallen over
  // it onto the grass, say), and every point of it that meets the wall meets its outside face, however far one corner has
  // dug in past the middle. Read point by point, a car lying against a wall's outside could have a corner pushed through to
  // the road's side, flinging the whole car back over the wall.
  const centre = chassis.translation();
  let beyond = 0;
  if (read(track, point.set(centre.x, centre.y, centre.z), hint, here, now) && Math.abs(now.lat) > track.half(now.s) + WALL / 2)
    beyond = Math.sign(now.lat);
  const coming = new Map<number, number>();
  for (let round = 0; round < ROUNDS; round++)
    for (let side = 0; side < SIDES.length; side++)
      for (let i = 0; i < SIDES[side].length; i++) {
        const key = side * 1000 + i;
        const [x, y, z] = SIDES[side][i];
        const p = chassis.translation(),
          com = chassis.worldCom();
        point
          .copy(local.set(x, y - ride, z))
          .applyQuaternion(quat)
          .add(arm.set(p.x, p.y, p.z));
        arm.set(point.x - com.x, point.y - com.y, point.z - com.z);
        pointSpeed(chassis, arm, speed);
        ahead.copy(point).addScaledVector(speed, STEP);
        // Which face it comes at: the wall's face toward the road from the road, its outside face from beyond the wall (off
        // the road on the grass, say). It is pushed back out the way it came.
        if (!read(track, point, hint, here, now)) continue;
        const wallSide = Math.sign(now.lat),
          outside = wallSide === beyond || wallSide * now.lat > track.half(now.s) + WALL / 2;
        if (!read(track, ahead, hint, where, then)) continue;
        const half = track.half(then.s),
          depth = outside
            ? half + WALL - wallSide * then.lat
            : wallSide * then.lat - half;
        // Not into the face; or through the wall altogether; or over its top or under its foot. Seen from the road the face
        // runs up from the road; from outside, from its foot (on a banked turn's high side it stands tall; under raised road,
        // a loop's, a wall ride's or the bridge's, it ends at the deck's underside).
        if (depth <= 0 || depth > WALL / 2 + 0.4) continue;
        const foot = outside ? wallFoot(track, then.s) : -1;
        // Coming down onto the wall's top from above it is landing on its cap: Rapier's mesh of the wall takes that.
        if (then.above > CAP_TOP || then.above < foot || now.above > CAP_TOP)
          continue;
        // Nearer the top than the face, come down onto it: the top's (see TOP).
        if (CAP_TOP - then.above < depth && now.above > CAP_TOP - TOP.reach) continue;
        faceNormal(
          track,
          then.s,
          wallSide,
          Math.min(CAP_TOP, Math.max(0, then.above)),
          outside ? WALL : 0,
          normal,
        );
        if (outside) normal.negate();
        // The push along the road's surface: the walls stand straight up while a banked road leans, and a push square to the
        // face would press the car down into the road on a bank's low side (loading its tyres, which drive it harder into the
        // wall) and lift it off the road on the high side, flinging it over the wall. Walls built square to the road would not.
        // From outside, from the grass, along the ground. A wall's outside that faces more down than sideways (a loop's or a
        // wall ride's, turned over with its road) is left to Rapier's meshes of it: pushed along the ground it has nothing to
        // push with, and pushed square to it a car under it would be pressed down into the grass.
        if (outside) lift.set(0, 1, 0);
        else roadUp(track, then.s, then.lat, lift);
        normal.addScaledVector(lift, -normal.dot(lift));
        if (outside && normal.length() < 0.5) continue;
        normal.normalize();
        // How fast it came at the face, the first time round: a fast hit gets a little of it back.
        let into = coming.get(key);
        if (into === undefined) coming.set(key, (into = speed.dot(normal)));
        // Enough push to end the step on the face, and the bounce; but of how far the point is in the wall already, no more than
        // CORRECT a step (see CORRECT).
        const already = Math.max(0, outside ? track.half(now.s) + WALL - wallSide * now.lat : wallSide * now.lat - track.half(now.s)),
          give =
            (depth / STEP - Math.max(0, already - CORRECT) / STEP + (into < -BOUNCE_FROM ? -BOUNCE * into : 0)) *
            massAt(arm, normal, mass, inertia);
        if (give <= 0) continue;
        pushAt(normal, give);
        out.touching = true;
        out.push.addScaledVector(normal, give);
        // The face's drag on the point sliding along it, as much as its push can carry.
        pointSpeed(chassis, arm, speed);
        slide.copy(speed).addScaledVector(normal, -speed.dot(normal));
        const sliding = slide.length();
        if (sliding < 1e-4) continue;
        slide.multiplyScalar(1 / sliding);
        const drag = Math.min(
          DRAG * give,
          sliding * massAt(arm, slide, mass, inertia),
        );
        pushAt(slide, -drag);
      }
  // The walls' tops (see TOP).
  for (let round = 0; round < ROUNDS; round++)
    for (let i = 0; i < TOP_POINTS.length; i++) {
      const [x, y, z] = TOP_POINTS[i];
      const p = chassis.translation(),
        com = chassis.worldCom();
      point
        .copy(local.set(x, y - ride, z))
        .applyQuaternion(quat)
        .add(arm.set(p.x, p.y, p.z));
      arm.set(point.x - com.x, point.y - com.y, point.z - com.z);
      pointSpeed(chassis, arm, speed);
      ahead.copy(point).addScaledVector(speed, STEP);
      if (!read(track, point, hint, here, now) || !read(track, ahead, hint, where, then)) continue;
      const across = Math.abs(then.lat) - track.half(then.s),
        depth = CAP_TOP - then.above;
      // Over the top, sunk into it, and having come down onto it rather than in through a face.
      if (across < 0 || across > WALL || depth <= 0 || now.above < CAP_TOP - TOP.reach) continue;
      // Pressed into the face just under the top, deeper under the top than into the face, and not above the top a moment
      // ago: the face's (as the face loop has it), not lifted onto the top. Lifted, the top of a tyre leaning on a barrier
      // (a car on a banked road's low side) was hung on the barrier's top, and held the car there.
      if (depth > across && now.above < CAP_TOP) continue;
      roadUp(track, then.s, then.lat, normal);
      // Its speed into the top taken away, and how far it has sunk into it undone over a few steps (`firm` of it a step), rather
      // than all at once with a bounce, as the faces do: pushed so hard, a car landing half on a top rolled right over.
      // (Its sinking once a step, the first time round; its speed into the top every time round, as it changes.)
      // The top drags on the point as hard as it truly presses on it (stopping it coming in), not as hard as it is lifted back
      // out of how far it sank: that lift, fighting the car's anti-roll springs on a car half on a top, would have it dragging
      // many times its weight, and held it there at full throttle.
      const sunk = round === 0 ? Math.max(0, CAP_TOP - now.above) : 0,
        mass1 = massFull(arm, normal, mass, inertia),
        pressing = Math.max(0, -speed.dot(normal)) * mass1;
      pushFull(normal, pressing + ((sunk * TOP.firm) / STEP) * mass1);
      out.onTop = true;
      pointSpeed(chassis, arm, speed);
      slide.copy(speed).addScaledVector(normal, -speed.dot(normal));
      const tread = i >= TREAD_START && i < TREAD_END;
      if (tread) {
        out.tread += pressing;
        out.treadUp.addScaledVector(normal, pressing);
        rolling.set(0, 0, 1).applyQuaternion(quat).addScaledVector(normal, -rolling.dot(normal));
        if (rolling.lengthSq() > 1e-6) slide.addScaledVector(rolling.normalize(), -slide.dot(rolling));
      }
      const sliding = slide.length();
      if (sliding < 1e-4 || pressing <= 0) continue;
      slide.multiplyScalar(1 / sliding);
      pushFull(slide, -Math.min(DRAG * pressing, sliding * massFull(arm, slide, mass, inertia)));
    }
  return out;

  /** A push of `amount` along `way` at the point (the arm from the car's weight), turning the car about every axis (see TOP). */
  function pushFull(way: THREE.Vector3, amount: number) {
    chassis.applyImpulse({ x: way.x * amount, y: way.y * amount, z: way.z * amount }, true);
    turnBy.crossVectors(arm, way).multiplyScalar(amount);
    chassis.applyTorqueImpulse({ x: turnBy.x, y: turnBy.y, z: turnBy.z }, true);
  }

  /** The car's mass as a push at the arm along a direction meets it, turning it about every axis (see pushFull). */
  function massFull(lever: THREE.Vector3, along: THREE.Vector3, m: number, I: { x: number; y: number; z: number }) {
    twist.crossVectors(lever, along).applyQuaternion(inverse);
    return 1 / (1 / m + (twist.x * twist.x) / I.x + (twist.y * twist.y) / I.y + (twist.z * twist.z) / I.z);
  }

  /**
   * A push of `amount` along `way` at the point (the arm from the car's weight): it moves the car, and turns it only about its
   * own up, never tipping it.
   */
  function pushAt(way: THREE.Vector3, amount: number) {
    chassis.applyImpulse(
      { x: way.x * amount, y: way.y * amount, z: way.z * amount },
      true,
    );
    const spin = turnBy.crossVectors(arm, way).dot(carUp) * amount;
    chassis.applyTorqueImpulse(
      { x: carUp.x * spin, y: carUp.y * spin, z: carUp.z * spin },
      true,
    );
  }

  /** The car's mass as a push at the arm along a direction meets it: what it takes to change that point's speed along it by 1 m/s. Only
   * about its up does the push turn it (see pushAt). */
  function massAt(
    lever: THREE.Vector3,
    along: THREE.Vector3,
    m: number,
    I: { x: number; y: number; z: number },
  ) {
    twist.crossVectors(lever, along).applyQuaternion(inverse);
    return 1 / (1 / m + (twist.y * twist.y) / I.y);
  }
}

/**
 * Where a point is against the road: on the unrolled course, or beside a loop or wall ride in its section. False: neither,
 * or nowhere beside the walls: past either end of the road (in or behind the walls across its ends), or where its nearest
 * part along the course is not square across from it (out on the grass round a bend, read against a stretch of road it is
 * not beside), as the walls only stand beside the road.
 */
function read(
  track: Track,
  at: THREE.Vector3,
  hint: number,
  scratch: Unrolled,
  out: { s: number; lat: number; above: number },
) {
  unroll(track, at.x, at.y, at.z, hint, scratch);
  if (!scratch.free) {
    // Past the walls across the road's ends (in them, or behind them): those are Rapier's.
    if (scratch.s < track.startWall || scratch.s > track.endWall) return false;
    if (
      !track.special(scratch.s) &&
      Math.abs(track.locate(scratch.x, scratch.z, scratch.s).s - scratch.s) >
        0.5
    )
      return false;
    out.s = scratch.s;
    out.lat = scratch.lat;
    // Above the road itself: a ramp or a pier is a block on the road between the walls, and the walls do not rise with it.
    out.above =
      scratch.y -
      (track.ground(scratch.s, scratch.lat) - track.rampHeight(scratch.s));
    return true;
  }
  if (Number.isNaN(scratch.sectionS)) return false;
  out.s = scratch.sectionS;
  out.lat = scratch.sectionLat;
  out.above = scratch.sectionAbove;
  return true;
}

/** The speed of the point at `arm` from the car's weight. */
function pointSpeed(
  chassis: RigidBody,
  arm: THREE.Vector3,
  out: THREE.Vector3,
) {
  const v = chassis.linvel(),
    w = chassis.angvel();
  return out.set(
    v.x + w.y * arm.z - w.z * arm.y,
    v.y + w.z * arm.x - w.x * arm.z,
    v.z + w.x * arm.y - w.y * arm.x,
  );
}

/** The road's own up at s, lat: square to its surface. */
export function roadUp(track: Track, s: number, lat: number, out: THREE.Vector3) {
  track.place(s + 0.5, lat, 0, b);
  track.place(s - 0.5, lat, 0, a);
  b.sub(a);
  track.place(s, lat - 0.5, 0, c);
  track.place(s, lat + 0.5, 0, a);
  c.sub(a);
  out.crossVectors(c, b).normalize();
  track.place(s, lat, 0, a);
  track.place(s, lat, 1, c);
  if (out.dot(c.sub(a)) < 0) out.negate();
  return out;
}

/**
 * A face of the wall on `side` at s, `above` the road, `beyond` metres out from the road's edge (0 its face toward the road,
 * WALL its outside face): square to the face, pointing toward the road.
 */
function faceNormal(
  track: Track,
  s: number,
  side: number,
  above: number,
  beyond: number,
  out: THREE.Vector3,
) {
  const edge = (x: number) => side * (track.half(x) + beyond);
  // Along the face (the road narrows and widens, so the face is not always along the road), and up it.
  track.place(s - 0.5, edge(s - 0.5), above, a);
  track.place(s + 0.5, edge(s + 0.5), above, b);
  b.sub(a);
  track.place(s, edge(s), above, a);
  track.place(s, edge(s), above + 1, c);
  c.sub(a);
  out.crossVectors(b, c).normalize();
  // Toward the road.
  track.place(s, edge(s) - side, above, b);
  if (out.dot(b.sub(a)) < 0) out.negate();
  return out;
}
