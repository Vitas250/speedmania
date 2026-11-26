import type RAPIER_NS from "@dimforge/rapier3d-deterministic-compat";
import type { Collider, DynamicRayCastVehicleController, RigidBody, World } from "@dimforge/rapier3d-deterministic-compat";
import * as THREE from "three";
import { BOOST_TOP, CAR_HALF_LENGTH, CAR_HALF_WIDTH, GRAVITY, STEP, SUPER_TOP, TOP, type CarBody, type StepReport } from "../physics.ts";
import type { Track } from "../track.ts";
import { GRASS_TOP, trackMeshes } from "./colliders.ts";

type Rapier = typeof RAPIER_NS;

/** The car's mass, in kg. Its drive is set as acceleration, so the mass only matters for how it meets the world. */
const MASS = 900;
/** The body's box: half its width, height and length, in metres. Narrower than the wheels, which stand out to the sides. */
const BOX = { x: 0.78, y: 0.24, z: 2.15 };
/** The car's middle stands this high above the bottom of its wheels: the frame the game draws the car in has its origin there. */
const RIDE = 0.62;
/** Where the wheels hang from the body, in the body's frame: across, down the suspension, and along. */
const WHEELS = [
  { x: 0.92, z: 1.5, radius: 0.42, front: true },
  { x: -0.92, z: 1.5, radius: 0.42, front: true },
  { x: 0.92, z: -1.45, radius: 0.46, front: false },
  { x: -0.92, z: -1.45, radius: 0.46, front: false },
];
/**
 * Suspension: unloaded length, travel, and stiffness (in Rapier's terms, acceleration per metre of squeeze per wheel): the car's
 * weight squeezes each wheel's spring by SAG, and the wheels hang that much lower than ride height when unloaded, so the car
 * stands at ride height. Damping just under critical, so it settles in a bounce.
 */
const SUSPENSION = { rest: 0.3, travel: 0.25, stiffness: 140, compression: 8, relaxation: 11 };
const SAG = GRAVITY / (4 * SUSPENSION.stiffness);
/**
 * The anti-roll bars, with all four wheels down: how fast they bring the car's roll to what they want each second, and the
 * roll rate they want per radian the car leans off the road's angle (how stiff a spring back to it).
 */
const ANTI_ROLL = 12,
  ROLL_SPRING = 14;
/** How high the car's weight sits above the bottom of its wheels, in metres. */
const WEIGHT_HIGH = 0.12;
/** The tyres' grip: how many times the load each can take before it slides, and how firmly they resist sliding sideways. */
const GRIP = 6,
  SIDE_STIFFNESS = 2;
/** Between the front wheels and the rear: the length that turns the steering into the car's turn. */
const WHEELBASE = WHEELS[0].z - WHEELS[2].z;

const euler = new THREE.Euler(),
  quat = new THREE.Quaternion(),
  forward = new THREE.Vector3(),
  up = new THREE.Vector3(),
  normal = new THREE.Vector3(),
  contactNormal = new THREE.Vector3(),
  lever = new THREE.Vector3(),
  origin = new THREE.Vector3();

/** A track's Rapier world: the track's solid shapes, the grass and the car. */
export interface CarWorld {
  world: World;
  chassis: RigidBody;
  vehicle: DynamicRayCastVehicleController;
  track: Track;
  /** Whether the wheels stand on this: the road and the grass, not the walls. */
  drivable: (collider: Collider) => boolean;
  free(): void;
}

export function buildWorld(R: Rapier, track: Track): CarWorld {
  const world = new R.World({ x: 0, y: -GRAVITY, z: 0 });
  world.timestep = STEP;
  const ground = world.createRigidBody(R.RigidBodyDesc.fixed());
  const drivable = new Set<number>();
  for (const mesh of trackMeshes(track)) {
    const collider = world.createCollider(R.ColliderDesc.trimesh(mesh.vertices, mesh.indices, R.TriMeshFlags.FIX_INTERNAL_EDGES).setFriction(0.9), ground);
    if (mesh.drivable) drivable.add(collider.handle);
  }
  // The grass: a slab under everything, wide enough for any track.
  drivable.add(world.createCollider(R.ColliderDesc.cuboid(8000, 5, 8000).setTranslation(0, GRASS_TOP - 5, 0).setFriction(0.7), ground).handle);

  const chassis = world.createRigidBody(R.RigidBodyDesc.dynamic().setCcdEnabled(true).setCanSleep(false));
  // The weight sits low, close to where the tyres meet the road, as arcade racers set it: with the tyres' racing grip a higher
  // weight would tip the car onto its side in every hard corner. Heavier against roll than its box alone, for the same reason.
  const inertia = { x: (MASS / 12) * (4 * BOX.y ** 2 + 4 * BOX.z ** 2) * 2, y: (MASS / 12) * (4 * BOX.x ** 2 + 4 * BOX.z ** 2), z: (MASS / 12) * (4 * BOX.x ** 2 + 4 * BOX.y ** 2) * 4 };
  world.createCollider(
    R.ColliderDesc.cuboid(BOX.x, BOX.y, BOX.z).setFriction(0.3).setRestitution(0.05).setMassProperties(MASS, { x: 0, y: WEIGHT_HIGH - RIDE, z: 0 }, inertia, { w: 1, x: 0, y: 0, z: 0 }),
    chassis,
  );
  // The wheels are rays, which pass through walls: a box out to the wheels' outer faces, nose to wing (the footprint the game's
  // own physics keeps out of the walls), set at axle height clear of the road, stops them at a wall as the body is stopped.
  // It sits low, close to the car's weight, so a wall it slides along does not lever the car over.
  world.createCollider(
    R.ColliderDesc.cuboid(CAR_HALF_WIDTH, 0.12, CAR_HALF_LENGTH).setTranslation(0, 0.4 - RIDE, 0).setDensity(0).setFriction(0.1).setRestitution(0.05),
    chassis,
  );
  const vehicle = world.createVehicleController(chassis);
  vehicle.indexUpAxis = 1;
  vehicle.setIndexForwardAxis = 2;
  WHEELS.forEach((wheel, i) => {
    vehicle.addWheel({ x: wheel.x, y: wheel.radius - RIDE + SUSPENSION.rest - SAG, z: wheel.z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, SUSPENSION.rest, wheel.radius);
    vehicle.setWheelMaxSuspensionTravel(i, SUSPENSION.travel);
    // Rapier's default cap on a spring's force holds up a far lighter car: this one carries the car through hard landings.
    vehicle.setWheelMaxSuspensionForce(i, MASS * GRAVITY * 4);
    vehicle.setWheelSuspensionStiffness(i, SUSPENSION.stiffness);
    vehicle.setWheelSuspensionCompression(i, SUSPENSION.compression);
    vehicle.setWheelSuspensionRelaxation(i, SUSPENSION.relaxation);
    // Grip: the game's car corners at its top speeds with more than 3 g to the side, as a racing game's car does; tyres with
    // less would slide it off the road where the game's own physics holds it.
    vehicle.setWheelFrictionSlip(i, GRIP);
    vehicle.setWheelSideFrictionStiffness(i, SIDE_STIFFNESS);
  });
  return {
    world,
    chassis,
    vehicle,
    track,
    drivable: (collider: Collider) => drivable.has(collider.handle),
    free() {
      world.free();
    },
  };
}

/** Puts the car where the game's car body stands, at rest: its middle at ride height over the body's origin. */
export function placeCar(w: CarWorld, body: CarBody) {
  quat.setFromEuler(euler.set(-body.pitch, body.yaw, -body.roll, "YXZ"));
  origin.set(0, RIDE, 0).applyQuaternion(quat).add(new THREE.Vector3(body.x, body.y, body.z));
  w.chassis.setTranslation(origin, true);
  w.chassis.setRotation(quat, true);
  w.chassis.setLinvel({ x: body.vx, y: body.vy, z: body.vz }, true);
  w.chassis.setAngvel({ x: 0, y: 0, z: 0 }, true);
}

/**
 * One step of the car in its Rapier world. The engine, brakes and coasting work exactly as the game's own physics does them
 * (the same acceleration, top speeds and turbo boosts), pushing the car along its nose while its wheels are on something; the
 * steering turns the front wheels so the car turns as sharply as it does in the game. Everything else (the suspension, grip,
 * gravity, every collision) is Rapier's. Writes the result into the game's car body.
 */
export function stepCarWorld(w: CarWorld, body: CarBody, steer: number, accel: number, brake: number, report: StepReport) {
  const { chassis, vehicle, world, track } = w;
  report.landed = report.turbo = report.wall = false;
  report.crash = report.impact = 0;
  const dt = STEP;
  const rotation = chassis.rotation();
  quat.set(rotation.x, rotation.y, rotation.z, rotation.w);
  forward.set(0, 0, 1).applyQuaternion(quat);
  const velocity = chassis.linvel();
  const speedBefore = Math.hypot(velocity.x, velocity.y, velocity.z),
    fallBefore = velocity.y;
  const along = velocity.x * forward.x + velocity.y * forward.y + velocity.z * forward.z;
  let wheelsDown = 0;
  for (let i = 0; i < WHEELS.length; i++) if (vehicle.wheelIsInContact(i)) wheelsDown++;
  const grounded = wheelsDown > 0;

  if (grounded) {
    // The game's own drive, as a change of speed along the nose this step.
    const slick = track.onNoGrip(body.s),
      dead = track.onEngineOff(body.s),
      top = body.boost > 0 ? (body.surge ? SUPER_TOP : BOOST_TOP) : TOP;
    let v = along;
    if (accel > 0 && !dead) v += accel * (body.boost > 0 ? (body.surge ? 95 : 70) : 46) * (slick ? 0.3 : 1) * Math.max(0, 1 - v / top) * dt;
    else v -= v * (slick ? 0.08 : dead ? 0.1 : 0.35) * dt;
    const brakes = slick ? 0.2 : 1;
    if (brake > 0 && (v > 1 || !dead)) v = v > 1 ? v - 70 * brakes * brake * dt : Math.max(v - 26 * brakes * brake * dt, -22);
    // Pushed through the share of the wheels on the ground, so a car on two wheels drives on half its grip.
    const push = (v - along) * MASS * (wheelsDown / WHEELS.length);
    chassis.applyImpulse({ x: forward.x * push, y: forward.y * push, z: forward.z * push }, true);
  }
  // Steering: the car turns at the game's own rate for its speed, as it does in the game's own physics (an arcade racer's
  // steering: the tyres point where the car turns and grip it round, they do not slide it into a spin). The front wheels
  // turn to match, so the tyres agree with the turn.
  const speed = Math.abs(along),
    rate = 2.3 / (1 + speed / 75),
    yawRate = -steer * rate * Math.max(-1, Math.min(1, along / 14)),
    angle = Math.min(0.6, Math.atan((rate * Math.min(1, speed / 14) * WHEELBASE) / Math.max(speed, 0.5)));
  for (let i = 0; i < WHEELS.length; i++) vehicle.setWheelSteering(i, WHEELS[i].front ? -steer * angle * Math.sign(along || 1) : 0);
  if (grounded) {
    // The turn about the car's own up, set to the steering's; how it pitches stays the physics'.
    up.set(0, 1, 0).applyQuaternion(quat);
    const share = wheelsDown / WHEELS.length,
      spin = chassis.angvel(),
      around = spin.x * up.x + spin.y * up.y + spin.z * up.z,
      change = (yawRate - around) * share;
    let x = spin.x + up.x * change,
      y = spin.y + up.y * change,
      z = spin.z + up.z * change;
    // Anti-roll bars: with its wheels down, the car is held to the road's own angle side to side (a spring back toward it,
    // and its roll damped hard), so a hard corner or a wall it scrapes leans it a little and lets it go, rather than tipping
    // it up the wall or onto its roof.
    normal.set(0, 0, 0);
    for (let i = 0; i < WHEELS.length; i++) {
      const n = vehicle.wheelIsInContact(i) ? vehicle.wheelContactNormal(i) : null;
      if (n) normal.add(contactNormal.set(n.x, n.y, n.z));
    }
    if (normal.lengthSq() > 0) {
      normal.normalize();
      // How far the car leans off the road's angle, about its own nose (positive: it should turn that way to sit level).
      const lean = lever.crossVectors(up, normal).dot(forward),
        rolling = x * forward.x + y * forward.y + z * forward.z,
        fix = (lean * ROLL_SPRING - rolling) * (1 - Math.exp(-ANTI_ROLL * share * dt));
      x += forward.x * fix;
      y += forward.y * fix;
      z += forward.z * fix;
    }
    chassis.setAngvel({ x, y, z }, true);
  }

  vehicle.updateVehicle(dt, undefined, undefined, w.drivable);
  world.step();
  readCar(w, body);

  // What the step did, for the sounds, effects and race.
  const after = chassis.linvel();
  report.speed = Math.hypot(after.x, after.z);
  report.rolling = after.x * Math.sin(body.yaw) + after.z * Math.cos(body.yaw);
  if (!grounded && body.grounded) {
    report.impact = Math.max(0, -fallBefore);
    report.landed = report.impact > 8;
  }
  // Touching something: a real contact point between the car's body and the world, not just shapes standing close together.
  let touching = false;
  for (let i = 0; i < chassis.numColliders(); i++) {
    const mine = chassis.collider(i);
    world.contactPairsWith(mine, (other) => world.contactPair(mine, other, (manifold) => void (touching ||= manifold.numContacts() > 0)));
  }
  report.wall = touching;
  if (touching) report.crash = Math.max(0, speedBefore - Math.hypot(after.x, after.y, after.z));
  body.touching = touching;
  turbo(body, track, report);
  return report;
}

/** Reads the car out of its Rapier world into the game's car body: its origin, angles, velocity and place on the road. */
export function readCar(w: CarWorld, body: CarBody) {
  const { chassis, vehicle, track } = w;
  const p = chassis.translation(),
    r = chassis.rotation(),
    v = chassis.linvel();
  quat.set(r.x, r.y, r.z, r.w);
  origin.set(0, -RIDE, 0).applyQuaternion(quat).add(new THREE.Vector3(p.x, p.y, p.z));
  euler.setFromQuaternion(quat, "YXZ");
  body.x = origin.x;
  body.y = origin.y;
  body.z = origin.z;
  // The game's heading runs on past ±π as the car turns round and round: kept continuous, not wrapped.
  body.yaw += Math.atan2(Math.sin(euler.y - body.yaw), Math.cos(euler.y - body.yaw));
  body.pitch = -euler.x;
  body.roll = -euler.z;
  body.vx = v.x;
  body.vy = v.y;
  body.vz = v.z;
  let down = false;
  for (let i = 0; i < WHEELS.length; i++) down ||= vehicle.wheelIsInContact(i);
  body.grounded = down;
  const spot = track.locate(body.x, body.z, body.s);
  body.s = spot.s;
  body.lat = spot.lat;
}

/** Turbo pads boost the car as they do in the game's own physics, driving along their arrows. */
function turbo(body: CarBody, track: Track, report: StepReport) {
  if (body.grounded) {
    const surge = track.onRedTurbo(body.s, body.lat),
      inTurbo = surge || track.onTurbo(body.s, body.lat);
    const heading = Math.atan2(Math.sin(body.yaw), Math.cos(body.yaw));
    track.at(body.s, point);
    const facing = Math.cos(heading - point.heading) > 0;
    if (inTurbo && facing) {
      body.boost = Math.max(body.boost, surge ? 3.2 : 1.8);
      if (surge) body.surge = true;
    }
    report.turbo = inTurbo && facing && !body.inTurbo;
    body.inTurbo = inTurbo && facing;
  }
  body.boost = Math.max(0, body.boost - STEP);
  if (!body.boost) body.surge = false;
}
const point = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
