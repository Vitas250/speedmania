import type RAPIER_NS from "@dimforge/rapier3d-deterministic-compat";
import type { Collider, ColliderDesc, DynamicRayCastVehicleController, RigidBody, World } from "@dimforge/rapier3d-deterministic-compat";
import * as THREE from "three";
import { BOOST_TOP, CAR_HALF_LENGTH, CAR_HALF_WIDTH, GRAVITY, STEP, SUPER_TOP, TOP, onRoad, type CarBody, type StepReport } from "../physics.ts";
import type { Track } from "../track.ts";
import { GRASS_TOP, trackMeshes } from "./colliders.ts";
import { scenerySolids } from "./scenery.ts";
import { CAR_FLOOR, CAR_HULL } from "../carShape.ts";
import { build, buildTurn, unroll, unrollTurn, type Unrolled } from "./mapping.ts";
import { pushOffWalls, type WallContact } from "./walls.ts";

type Rapier = typeof RAPIER_NS;

/** The car's mass, in kg. Its drive is set as acceleration, so the mass only matters for how it meets the world. */
const MASS = 900;
/**
 * The body's box for collisions: half its width, height and length, in metres, and the height of its middle above the bottom of
 * the wheels. Narrower than the wheels, which stand out to the sides; thin and high, so the suspension can take a hard landing
 * through its whole travel before the body would touch the road.
 */
const BOX = { x: 0.78, y: 0.16, z: 2.15, high: 0.66 };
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
const SUSPENSION = { rest: 0.4, travel: 0.34, stiffness: 140, compression: 12, relaxation: 30 };
const SAG = GRAVITY / (4 * SUSPENSION.stiffness);
/**
 * The anti-roll bars, with all four wheels down: how fast they bring the car's roll to what they want each second, and the
 * roll rate they want per radian the car leans off the road's angle (how stiff a spring back to it).
 */
const ANTI_ROLL = 12,
  ROLL_SPRING = 14,
  ANTI_PITCH = 8,
  PITCH_SPRING = 9;
/**
 * The air on a flying car: at AIR_SPEED (m/s, about 300 km/h) it swings the nose toward the way the car is flying with
 * AIR_SWING (radians a second, a second, per radian off), settling in about a second; slower, less, with the square of speed.
 */
const AIR_SPEED = 83,
  AIR_SWING = 30;
/**
 * What meets what: the road, the grass, a raised deck's underside and the scenery meet the car's body and its outline (the
 * outline's hull and floor); the walls meet its body (its sides meet the side walls' faces in walls.ts). No car meets another:
 * none of a car's shapes meets the car's own groups, so cars sharing a world pass through each other, as the other players'
 * cars do on screen. Rapier's groups: which groups a shape is in (high 16 bits) and which it meets (low 16 bits).
 */
const ROAD = 1,
  WALL = 2,
  BODY = 4,
  OUTER = 16;
const group = (member: number, meets: number) => (member << 16) | meets;
const GROUPS = {
  road: group(ROAD, BODY | OUTER),
  wall: group(WALL, BODY),
  body: group(BODY, ROAD | WALL),
  outline: group(OUTER, ROAD),
};
/** How high the car's weight sits above the bottom of its wheels, in metres. */
const WEIGHT_HIGH = 0.12;
/**
 * The tyres' grip, a racing tyre's: how many times the road's push on them they can turn into drive, braking and cornering,
 * all three together (see stepCarWorld); and how firmly they resist sliding sideways. With the downforce's added load, about
 * the game's own cornering at every speed; on a wall ride, only so much of it is left over from holding the car up against
 * gravity, and a slow car's is not enough.
 */
const GRIP = 1.7,
  SIDE_STIFFNESS = 2;
/** The air's push onto the road at AIR_SPEED (300 km/h), in g, growing with the square of speed: a racing car's. */
const DOWNFORCE = 0.8;
/** The springs are preloaded for up to this many g of load beyond the car's weight. */
const LEVEL_MOST = 20,
  /** How fast the preload is trimmed to hold the car at its ride height: share per second per metre off it. */
  LEVEL_TRIM = 8,
  /** How much of the squeeze the springs' stiffness says a load gives them they take in Rapier, measured: about half. */
  SPRING_SHARE = 0.55;
/**
 * The arcade steering (the car turns at the steering's rate, held by its tyres; a wall swings its nose along itself and cannot
 * roll it) fades in between these speeds, in m/s. Below, the car is the physics' alone: its tyres steer it and hold it, and
 * gravity turns it, as a real car stopped on a wall ride's face against its barrier topples off its nose or tail.
 */
const ARCADE = { from: 2, to: 10 };
/** How fast the steering lets go of the car against a wall and takes it back off one, a second. */
const STEER_BACK = 12;
/**
 * How well the tyres grip what they stand on, as a share of their grip on the asphalt: the grass, and a No-Grip patch's
 * polished sheet, near ice. Driving, braking and cornering alike: each tyre on its own surface.
 */
const SURFACE = { grass: 0.55, noGrip: 0.15 };
/**
 * On ice the tyres cannot carry the car round, but the steering still pivots it, at this share of its rate: it slides on along
 * its way, crooked, and its barely biting tyres bring its path round to its nose only slowly.
 */
const ICE_TURN = 0.5;
/**
 * Drift: throttle, brake and steering held together, from this speed (m/s, about 90 km/h): the rear tyres let go of the road
 * sideways, down to `rear` of their grip, and the car swings its tail out to a slip angle the steering sets, up to `angle`
 * (radians) at full lock, and holds it there (turning toward it at `catch` a second for each radian off it), while it carries
 * on round along its path. Steering less, or the other way, swings it back. The brakes, held, only scrub it (`brake` of their
 * bite). It sets in and lets go at these rates a second: letting go of the brake, the rear tyres bite again and the car
 * straightens along its way. Started, it holds down to `hold` m/s.
 */
const DRIFT = { from: 25, hold: 12, rear: 0.3, angle: 0.6, catch: 4, brake: 0.1, on: 10, off: 6 };
/** A tyre sliding across its own way faster than this, in m/s, marks the road; fully at `full`. */
const SKID = { from: 3, full: 9 };
/** Between the front wheels and the rear: the length that turns the steering into the car's turn. */
const WHEELBASE = WHEELS[0].z - WHEELS[2].z;

const euler = new THREE.Euler(),
  quat = new THREE.Quaternion(),
  forward = new THREE.Vector3(),
  up = new THREE.Vector3(),
  normal = new THREE.Vector3(),
  contactNormal = new THREE.Vector3(),
  lever = new THREE.Vector3(),
  flight = new THREE.Vector3(),
  side = new THREE.Vector3(),
  curve = new THREE.Vector3(),
  gravity = new THREE.Vector3(0, -GRAVITY, 0),
  origin = new THREE.Vector3(),
  spot = new THREE.Vector3(),
  spinBefore = new THREE.Vector3(),
  wallNormal = new THREE.Vector3(),
  ground = new THREE.Vector3(),
  drive = new THREE.Vector3(),
  level = new THREE.Vector3(),
  corner = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()],
  across = new THREE.Vector3(),
  lengthwise = new THREE.Vector3(),
  built = new THREE.Quaternion(),
  turn = new THREE.Quaternion(),
  unrolled: Unrolled = { s: 0, lat: 0, x: 0, y: 0, z: 0, free: false, sectionS: NaN, sectionLat: NaN, sectionAbove: NaN },
  surface = WHEELS.map(() => 1);

/** A tyre's mark on what it stands on, for a step: where (in the world), across which way it lies, and how dark. */
export interface Skid {
  on: boolean;
  x: number;
  y: number;
  z: number;
  /** Across the tyre: its axle's way. */
  ax: number;
  ay: number;
  az: number;
  /** 0 to 1. */
  strength: number;
  grass: boolean;
}

/** A track's Rapier world: the track's solid shapes, the grass and the car. */
export interface CarWorld {
  world: World;
  chassis: RigidBody;
  vehicle: DynamicRayCastVehicleController;
  track: Track;
  /** The car's body, and its turning inertia about its own axes. */
  shell: Collider;
  inertia: { x: number; y: number; z: number };
  /** The side walls' push on the car in its last step (see walls.ts). */
  wall: WallContact;
  /** How much the springs' preload round a loop is trimmed by, in metres. */
  trim: number;
  /** How much the steering holds the car's turning, 0 to 1: it lets go against a wall (see stepCarWorld). */
  steered: number;
  /** How far into a drift the car is, 0 to 1 (see DRIFT). */
  drift: number;
  /** The grass's collider, to tell the tyres on it. */
  grass: number;
  /** Each wheel's tyre after the last step: where it touches, and whether and how hard it slides (see SKID). */
  skids: Skid[];
  /** Whether the wheels stand on this: the road and the grass; not the walls, a deck's underside or the scenery. */
  drivable: (collider: Collider) => boolean;
  free(): void;
}

export function buildWorld(R: Rapier, track: Track): CarWorld {
  const world = new R.World({ x: 0, y: -GRAVITY, z: 0 });
  world.timestep = STEP;
  // Two passes of the contact solver inside each of its iterations, not one: with one, a car pressed hard along a wall (round
  // the outside of a fast turn) sinks centimetres into its face, catches on the seams between its pieces, and is held back to
  // a third of its speed while still moving at full speed.
  world.integrationParameters.numInternalPgsIterations = 2;
  const ground = world.createRigidBody(R.RigidBodyDesc.fixed());
  const drivable = new Set<number>();
  for (const mesh of trackMeshes(track)) {
    const collider = world.createCollider(
      R.ColliderDesc.trimesh(mesh.vertices, mesh.indices, mesh.smooth ? R.TriMeshFlags.FIX_INTERNAL_EDGES : undefined)
        // A deck's underside holds nothing by its grip: a car driven in under one where it comes down low is squeezed between
        // it and the ground, as hard as its springs push it up, and any grip there would hold it fast. Slick, the deck's
        // slope pushes it back out, and it reverses away.
        .setFriction(mesh.underside ? 0 : 0.9)
        .setCollisionGroups(mesh.drivable || mesh.underside ? GROUPS.road : GROUPS.wall),
      ground,
    );
    if (mesh.drivable) drivable.add(collider.handle);
  }
  // The solid scenery round the course (rapier/scenery.ts): the car meets it with its body and its whole outline, as it meets
  // the road, but no wheel stands on it.
  for (const solid of scenerySolids(track)) {
    let desc: ColliderDesc;
    if (solid.kind === "box") {
      desc = R.ColliderDesc.cuboid(solid.half.x, solid.half.y, solid.half.z).setTranslation(solid.at.x, solid.at.y, solid.at.z).setRotation(solid.turn);
    } else {
      const length = across.subVectors(solid.b, solid.a).length();
      turn.setFromUnitVectors(lengthwise.set(0, 1, 0), across.normalize());
      desc = R.ColliderDesc.capsule(length / 2, solid.radius)
        .setTranslation((solid.a.x + solid.b.x) / 2, (solid.a.y + solid.b.y) / 2, (solid.a.z + solid.b.z) / 2)
        .setRotation(turn);
    }
    world.createCollider(desc.setFriction(0.5).setCollisionGroups(GROUPS.road), ground);
  }
  // The grass: a slab under everything, wide enough for any track.
  const grass = world.createCollider(R.ColliderDesc.cuboid(8000, 5, 8000).setTranslation(0, GRASS_TOP - 5, 0).setFriction(0.7).setCollisionGroups(GROUPS.road), ground).handle;
  drivable.add(grass);

  const chassis = world.createRigidBody(R.RigidBodyDesc.dynamic().setCcdEnabled(true).setCanSleep(false));
  // The weight sits low, close to where the tyres meet the road, as arcade racers set it: with the tyres' racing grip a higher
  // weight would tip the car onto its side in every hard corner. Heavier against roll than its box alone, for the same reason.
  const inertia = { x: (MASS / 12) * (4 * BOX.y ** 2 + 4 * BOX.z ** 2) * 2, y: (MASS / 12) * (4 * BOX.x ** 2 + 4 * BOX.z ** 2), z: (MASS / 12) * (4 * BOX.x ** 2 + 4 * BOX.y ** 2) * 4 };
  const shell = world.createCollider(
    R.ColliderDesc.cuboid(BOX.x, BOX.y, BOX.z)
      .setTranslation(0, BOX.high - RIDE, 0)
      // A body sliding on the road or along a wall glides: it is the tyres that grip, not the bodywork. Its own slipperiness
      // wins over the road's and the walls' grip (Rapier otherwise averages the two).
      .setFriction(0.05)
      .setFrictionCombineRule(R.CoefficientCombineRule.Min)
      .setRestitution(0.05)
      .setCollisionGroups(GROUPS.body)
      .setMassProperties(MASS, { x: 0, y: WEIGHT_HIGH - BOX.high, z: 0 }, inertia, { w: 1, x: 0, y: 0, z: 0 }),
    chassis,
  );
  // The wheels are rays, which pass through walls: a box out to the wheels' outer faces, nose to wing (the footprint the game's
  // own physics keeps out of the walls), stops them at a wall as the body is stopped. It meets the walls only, never the road,
  // so it can sit at the height of the car's weight: a wall's push then goes through the weight and cannot lever the car over,
  // however hard it scrapes along it.
  // The car's whole outline as drawn (carShape.ts): low over its nose and front tyres, up to its roll hoop and rear wing. It
  // meets the road, the grass, a deck's underside and the scenery: a car that lands on its roof or its side lies on them,
  // rather than sinking into the road down to its body's box, and a car under a low deck meets it where it is seen to.
  world.createCollider(
    R.ColliderDesc.convexHull(new Float32Array(CAR_HULL.flatMap(([x, y, z]) => [x, y - RIDE, z])))!
      .setDensity(0)
      // Bodywork scraping on concrete: its own friction, not averaged up toward the road's grip.
      .setFriction(0.4)
      .setFrictionCombineRule(R.CoefficientCombineRule.Min)
      .setRestitution(0.05)
      .setCollisionGroups(GROUPS.outline),
    chassis,
  );
  // The car's floor as drawn (carShape.ts), meeting what the outline meets: pressed down far enough (a hard landing, a low deck
  // pushing it down), the car bottoms out on it instead of sinking on its springs until the wheels are in the ground. It
  // slides freely: bottoming out takes the car's weight, not its speed, and a car squeezed under a low deck can slide out.
  world.createCollider(
    R.ColliderDesc.cuboid(CAR_FLOOR.x, (CAR_FLOOR.top - CAR_FLOOR.low) / 2, (CAR_FLOOR.front - CAR_FLOOR.back) / 2)
      .setTranslation(0, (CAR_FLOOR.top + CAR_FLOOR.low) / 2 - RIDE, (CAR_FLOOR.front + CAR_FLOOR.back) / 2)
      .setDensity(0)
      .setFriction(0)
      .setFrictionCombineRule(R.CoefficientCombineRule.Min)
      .setRestitution(0.05)
      .setCollisionGroups(GROUPS.outline),
    chassis,
  );
  const vehicle = world.createVehicleController(chassis);
  vehicle.indexUpAxis = 1;
  vehicle.setIndexForwardAxis = 2;
  WHEELS.forEach((wheel, i) => {
    vehicle.addWheel({ x: wheel.x, y: wheel.radius - RIDE + SUSPENSION.rest - SAG, z: wheel.z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, SUSPENSION.rest, wheel.radius);
    vehicle.setWheelMaxSuspensionTravel(i, SUSPENSION.travel);
    // Rapier's default cap on a spring's force holds up a far lighter car: this one takes the car through hard landings, a fall
    // of 20 m/s and more caught on the springs.
    vehicle.setWheelMaxSuspensionForce(i, MASS * GRAVITY * 12);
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
    shell,
    inertia,
    wall: { touching: false, push: new THREE.Vector3() },
    trim: 0,
    steered: 1,
    drift: 0,
    grass,
    skids: WHEELS.map(() => ({ on: false, x: 0, y: 0, z: 0, ax: 0, ay: 0, az: 0, strength: 0, grass: false })),
    drivable: (collider: Collider) => drivable.has(collider.handle),
    free() {
      world.free();
    },
  };
}

/**
 * Puts the car where the game's car body stands, at rest: its middle at ride height over the body's origin. The body is on the
 * unrolled course (see mapping.ts); the car goes on the road as built, in a loop or on a wall ride turned with it.
 */
export function placeCar(w: CarWorld, body: CarBody) {
  const { track } = w;
  quat.setFromEuler(euler.set(-body.pitch, body.yaw, -body.roll, "YXZ"));
  origin.set(0, RIDE, 0).applyQuaternion(quat).add(spot.set(body.x, body.y, body.z));
  // A free car's pose is already the world's (see mapping.ts).
  if (body.free) {
    built.copy(quat);
    turn.identity();
  } else {
    build(track, origin.x, origin.y, origin.z, body.s, origin);
    buildTurn(track, body.s, quat, built);
    turnOf(track, body.s, turn);
  }
  w.chassis.setTranslation(origin, true);
  w.chassis.setRotation(built, true);
  spot.set(body.vx, body.vy, body.vz).applyQuaternion(turn);
  w.chassis.setLinvel(spot, true);
  w.chassis.setAngvel({ x: 0, y: 0, z: 0 }, true);
}

/**
 * How well tyre i grips what it stands on (see SURFACE): the grass by its collider; a No-Grip patch where the tyre's touch,
 * taken along the course from the car's place on it, is on the patch between the kerbs, and the car on the road itself.
 */
function surfaceGrip(w: CarWorld, body: CarBody, i: number) {
  const { vehicle, chassis, track } = w;
  if (!vehicle.wheelIsInContact(i)) return 1;
  if (vehicle.wheelGroundObject(i)?.handle === w.grass) return SURFACE.grass;
  if (!track.noGrip.length || body.free || !onRoad(track, body)) return 1;
  const touch = vehicle.wheelContactPoint(i),
    middle = chassis.translation();
  if (!touch) return 1;
  track.at(body.s, point);
  const dx = touch.x - middle.x,
    dz = touch.z - middle.z,
    s = body.s + dx * Math.sin(point.heading) + dz * Math.cos(point.heading),
    lat = body.lat - dx * Math.cos(point.heading) + dz * Math.sin(point.heading);
  return Math.abs(lat) <= track.half(s) && track.onNoGrip(s) ? SURFACE.noGrip : 1;
}

/**
 * Each tyre's mark for this step (see SKID): sliding across the way it rolls. The front tyres are taken pointing the way the
 * car's own turning would roll them on a clean line (the steering's angle is the arcade steering's, not theirs), so a car
 * cornering on its grip leaves no marks and one sliding (drifting, on ice) leaves four.
 */
function markSkids(w: CarWorld) {
  const { vehicle, chassis } = w;
  const r = chassis.rotation(),
    v = chassis.linvel(),
    spin = chassis.angvel(),
    com = chassis.worldCom();
  quat.set(r.x, r.y, r.z, r.w);
  up.set(0, 1, 0).applyQuaternion(quat);
  forward.set(0, 0, 1).applyQuaternion(quat);
  const along = v.x * forward.x + v.y * forward.y + v.z * forward.z,
    turning = spin.x * up.x + spin.y * up.y + spin.z * up.z,
    turned = Math.abs(along) > 1 ? Math.atan((turning * WHEELBASE) / along) : 0;
  for (let i = 0; i < WHEELS.length; i++) {
    const skid = w.skids[i];
    const touch = vehicle.wheelIsInContact(i) ? vehicle.wheelContactPoint(i) : null;
    if (!touch) {
      skid.on = false;
      continue;
    }
    // The tyre's axle, turned with the steering for the front ones.
    lever.set(-1, 0, 0).applyQuaternion(quat);
    if (WHEELS[i].front) lever.applyAxisAngle(up, turned);
    const rx = touch.x - com.x,
      ry = touch.y - com.y,
      rz = touch.z - com.z;
    // How fast the tyre's touch slides along its axle.
    const slide = Math.abs(
      (v.x + spin.y * rz - spin.z * ry) * lever.x + (v.y + spin.z * rx - spin.x * rz) * lever.y + (v.z + spin.x * ry - spin.y * rx) * lever.z,
    );
    skid.on = slide > SKID.from;
    skid.strength = Math.min(1, (slide - SKID.from) / (SKID.full - SKID.from));
    skid.x = touch.x;
    skid.y = touch.y;
    skid.z = touch.z;
    skid.ax = lever.x;
    skid.ay = lever.y;
    skid.az = lever.z;
    skid.grass = vehicle.wheelGroundObject(i)?.handle === w.grass;
  }
}

/** The turn from the unrolled course to the road as built at s: none off loops and wall rides. */
function turnOf(track: Track, s: number, out: THREE.Quaternion) {
  return buildTurn(track, s, out.identity(), out);
}

/**
 * One step of the car in its Rapier world. The engine, brakes and coasting work exactly as the game's own physics does them
 * (the same acceleration, top speeds and turbo boosts), pushing the car along its nose while its wheels are on something; the
 * steering turns the front wheels so the car turns as sharply as it does in the game. Everything else (the suspension, grip,
 * gravity, every collision) is Rapier's. Writes the result into the game's car body.
 */
export function stepCarWorld(w: CarWorld, body: CarBody, steer: number, accel: number, brake: number, report: StepReport, pressed = brake > 0) {
  const { chassis, vehicle, world, track } = w;
  report.landed = report.turbo = report.wall = false;
  report.crash = report.impact = 0;
  const dt = STEP;
  const rotation = chassis.rotation();
  quat.set(rotation.x, rotation.y, rotation.z, rotation.w);
  forward.set(0, 0, 1).applyQuaternion(quat);
  const velocity = chassis.linvel();
  const speedBefore = Math.hypot(velocity.x, velocity.y, velocity.z),
    // Falling, on the unrolled course: onto the road, wherever it is turned.
    fallBefore = body.vy;
  const along = velocity.x * forward.x + velocity.y * forward.y + velocity.z * forward.z;
  let wheelsDown = 0;
  for (let i = 0; i < WHEELS.length; i++) if (vehicle.wheelIsInContact(i)) wheelsDown++;
  const grounded = wheelsDown > 0;
  // Each tyre's grip on what it stands on (see SURFACE), and all four's together, by how hard each is pressed.
  let load = 0,
    held = 0;
  for (let i = 0; i < WHEELS.length; i++) {
    surface[i] = surfaceGrip(w, body, i);
    if (!vehicle.wheelIsInContact(i)) continue;
    const force = vehicle.wheelSuspensionForce(i) ?? 0;
    load += force;
    held += force * surface[i];
  }
  const grips = load > 0 ? held / load : 1;
  // Drift: throttle, brake and steering together, fast enough (see DRIFT). Once going it holds as the car slows.
  const drifting =
    grounded && accel > 0 && brake > 0 && Math.abs(steer) > 0.3 && (along > DRIFT.from || (w.drift > 0.5 && along > DRIFT.hold));
  w.drift += ((drifting ? 1 : 0) - w.drift) * (1 - Math.exp(-(drifting ? DRIFT.on : DRIFT.off) * STEP));

  let sideGrip = 0;
  if (grounded) {
    // Downforce: the air presses a fast car onto the road it is on, in proportion to the square of its speed, and so the
    // tyres grip harder. Only with its wheels on the road: in the air, the car flies as it would without it.
    up.set(0, 1, 0).applyQuaternion(quat);
    const press = -MASS * GRAVITY * DOWNFORCE * (along / AIR_SPEED) ** 2 * (wheelsDown / WHEELS.length) * dt;
    chassis.applyImpulse({ x: up.x * press, y: up.y * press, z: up.z * press }, true);
    // The game's own drive, as a change of speed along the nose this step.
    // No-Grip and Engine-Off are stretches of the road: on the grass beside them, or under them, the car drives as anywhere.
    const road = onRoad(track, body),
      slick = road && track.onNoGrip(body.s),
      dead = road && track.onEngineOff(body.s),
      top = body.boost > 0 ? (body.surge ? SUPER_TOP : BOOST_TOP) : TOP;
    let v = along,
      drag = 0;
    // Up to the top speed of the car's whole speed, not of how fast it goes along its nose: a car sliding crooked (drifting)
    // is not driven on past its top speed by it.
    if (accel > 0 && !dead) v += accel * (body.boost > 0 ? (body.surge ? 95 : 70) : 46) * Math.max(0, 1 - Math.max(v, speedBefore) / top) * dt;
    // Coasting, the air and the rolling tyres slow it: not the tyres' grip, which it does not use.
    else drag = v * (slick ? 0.08 : dead ? 0.1 : 0.35) * dt;
    // Drifting, the brakes held only scrub the car (see DRIFT).
    const brakes = 1 - w.drift * (1 - DRIFT.brake);
    if (brake > 0 && (v > 1 || !dead)) v = v > 1 ? v - 70 * brakes * brake * dt : Math.max(v - 26 * brakes * brake * dt, -22);
    // The tyres' grip, all told: in proportion to how hard the road presses them, so a car on two wheels has half of it, and
    // one too slow to be held to a loop's roof or a wall ride's face cannot drive itself up it, and falls. The drive and the
    // brakes take what they need of it first, up to all of it; what is left holds the car sideways (Rapier's tyre friction,
    // set to it) and turns it.
    // On a slippery surface, as much less as it grips (see SURFACE).
    const grip = (GRIP * held) / MASS,
      most = grip * dt,
      change = Math.max(-most, Math.min(most, v - along)),
      push = (change - drag) * MASS;
    // Along the ground under the wheels, as tyres push, not along the car's nose: a car tipped up (its tail on a wall, half
    // over a kerb) would otherwise be driven up into the air. Stood on its nose or tail, its wheels push it nowhere.
    roadNormal(vehicle, wheelsDown, ground);
    if (ground.lengthSq() > 0) {
      ground.normalize();
      drive.copy(forward).addScaledVector(ground, -forward.dot(ground));
      const level = drive.length();
      drive.multiplyScalar(level > 0.3 ? push / level : 0);
    } else drive.copy(forward).multiplyScalar(push);
    chassis.applyImpulse({ x: drive.x, y: drive.y, z: drive.z }, true);
    const used = Math.abs(change) / dt;
    sideGrip = Math.sqrt(Math.max(0, grip * grip - used * used));
    // Each tyre sideways: what is left of its grip on its own surface; the rear ones let go in a drift.
    const left = grip > 0 ? sideGrip / grip : 1;
    for (let i = 0; i < WHEELS.length; i++)
      vehicle.setWheelFrictionSlip(i, GRIP * surface[i] * left * (WHEELS[i].front ? 1 : 1 - w.drift * (1 - DRIFT.rear)));
  }
  // Steering: the car turns at the game's own rate for its speed, as it does in the game's own physics (an arcade racer's
  // steering: the tyres point where the car turns and grip it round, they do not slide it into a spin). The front wheels
  // turn to match, so the tyres agree with the turn.
  const speed = Math.abs(along),
    rate = 2.3 / (1 + speed / 75),
    yawRate = -steer * rate * Math.max(-1, Math.min(1, along / 14)),
    // At a crawl the front wheels turn to full lock, and it is the tyres that turn the car (see ARCADE).
    angle = Math.min(0.6, Math.atan((rate * WHEELBASE) / Math.max(speed, 0.5))),
    arcade = Math.max(0, Math.min(1, (speed - ARCADE.from) / (ARCADE.to - ARCADE.from)));
  // The front wheels point where the steering turns them, going forward or back: reversing, the car's nose then swings the
  // other way, as a real car's does and as the game's steering has it.
  for (let i = 0; i < WHEELS.length; i++) vehicle.setWheelSteering(i, WHEELS[i].front ? -steer * angle : 0);
  if (grounded) {
    // The turn about the car's own up, set to the steering's; how it pitches stays the physics'.
    up.set(0, 1, 0).applyQuaternion(quat);
    const share = wheelsDown / WHEELS.length,
      spin = chassis.angvel(),
      around = spin.x * up.x + spin.y * up.y + spin.z * up.z;
    // Against a wall, the wall swings the nose along itself, as a real one does when it takes the car's front corner, and the
    // steering cannot turn it back in: else the tyres drive the car on into the wall's face. Steering away is the driver's.
    // Only as sharp a turn as the grip left over can hold the car round, with gravity's pull across the road (on a wall ride,
    // down its face) helping the turn one way and taking grip the other. Gravity stronger than the grip: the car turns only as
    // the driver steers it, and slides.
    side.crossVectors(up, forward);
    const pull = -GRAVITY * side.y;
    let turnTo = yawRate;
    if (speed > 3) {
      const one = (pull - sideGrip) / along,
        other = (pull + sideGrip) / along;
      turnTo = Math.max(Math.min(one, other, 0), Math.min(Math.max(one, other, 0), yawRate));
    }
    // On ice, the steering pivots the car while it slides on (see ICE_TURN).
    const ice = 1 - Math.min(1, grips / 0.5);
    turnTo += (yawRate * ICE_TURN - turnTo) * ice;
    // Drifting, the car turns as its path does and swings its tail out to the slip angle the steering sets (see DRIFT).
    if (w.drift > 0 && speed > 3) {
      side.crossVectors(up, forward);
      const slip = Math.atan2(-(velocity.x * side.x + velocity.y * side.y + velocity.z * side.z), along),
        drifted = turnTo + (-steer * DRIFT.angle - slip) * DRIFT.catch;
      turnTo += (drifted - turnTo) * w.drift;
    }
    // Against a wall, the steering lets go of how the car turns: the wall's push on its corner and the tyres turn it, as they
    // would a real one, rather than the steering holding the nose into the wall (driving the car on into its face) or away
    // from it (driving it off across the road).
    // Smoothly, not at once: a scrape's contact comes and goes from step to step, and the steering snapping on and off with it
    // would shake the car.
    w.steered += ((wallFacing(w, wallNormal) ? 0 : 1) - w.steered) * (1 - Math.exp(-STEER_BACK * dt));
    // On ice (a No-Grip patch) the steering barely holds the car's turning: a car set turning keeps turning, until steered
    // the other way, and the tyres, barely biting, take it round. On grass and asphalt it holds it.
    const steering = arcade * w.steered * Math.min(1, grips / 0.5) ** 2;
    const change = (turnTo - around) * share * steering;
    let x = spin.x + up.x * change,
      y = spin.y + up.y * change,
      z = spin.z + up.z * change;
    // Anti-roll bars: with its wheels down, the car is held to the road's own angle side to side (a spring back toward it,
    // and its roll damped hard), so a hard corner or a wall it scrapes leans it a little and lets it go, rather than tipping
    // it up the wall or onto its roof.
    roadNormal(vehicle, wheelsDown, normal);
    if (normal.lengthSq() > 0) {
      normal.normalize();
      // How far the car leans off the road's angle, about its own nose (positive: it should turn that way to sit level).
      const lean = lever.crossVectors(up, normal).dot(forward),
        rolling = x * forward.x + y * forward.y + z * forward.z,
        fix = (lean * ROLL_SPRING - rolling) * (1 - Math.exp(-ANTI_ROLL * share * dt));
      x += forward.x * fix;
      y += forward.y * fix;
      z += forward.z * fix;
      // Nose to tail the same, more gently: a car that lands nose first rocks onto its wheels once and settles at the road's
      // angle, rather than see-sawing over its springs. Only with more than one wheel down: one wheel cannot hold the car's pitch.
      if (wheelsDown > 1) {
        side.crossVectors(up, forward);
        const tilt = lever.crossVectors(up, normal).dot(side),
          pitching = x * side.x + y * side.y + z * side.z,
          level = (tilt * PITCH_SPRING - pitching) * (1 - Math.exp(-ANTI_PITCH * share * dt));
        x += side.x * level;
        y += side.y * level;
        z += side.z * level;
      }
    }
    chassis.setAngvel({ x, y, z }, true);
  } else if (!body.touching) airborne(w, body, velocity, speedBefore, pressed);
  // Off its wheels but lying on something (its roof, its side, standing on its tail): not flying, so neither the air brake
  // nor the air acts on it; gravity and what it lies on turn it, as they would a real one.
  // Back on the ground, the air brake lets go, and a car rolling back onto its wheels is on them.
  if (grounded || body.touching) body.locked = false;
  body.braking = pressed;

  levelSuspension(w, body, grounded ? speedBefore : 0);
  vehicle.updateVehicle(dt, undefined, undefined, w.drivable);
  markSkids(w);
  // The turning before the walls push the car and Rapier steps it: a wall's push is kept from rolling or pitching it (see
  // keepUpright), the tyres' is not.
  const turning = chassis.angvel();
  spinBefore.set(turning.x, turning.y, turning.z);
  pushOffWalls(track, chassis, RIDE, MASS, w.inertia, body.s, body.free ? NaN : body.lat, w.wall);
  world.step();
  // On its wheels, or just off them: a car flying into a wall from a jump is the wall's to tumble.
  if ((grounded || (!body.free && body.y - track.ground(body.s, body.lat) < 0.6)) && speedBefore > ARCADE.from) keepUpright(w, spinBefore);
  readCar(w, body);

  // What the step did, for the sounds, effects and race.
  const after = chassis.linvel();
  report.speed = Math.hypot(body.vx, body.vz);
  report.rolling = body.vx * Math.sin(body.yaw) + body.vz * Math.cos(body.yaw);
  if (!grounded && body.grounded) {
    report.impact = Math.max(0, -fallBefore);
    report.landed = report.impact > 8;
  }
  // Touching something: a real contact point between the car's body and the world, not just shapes standing close together
  // (Rapier keeps contact points a little ahead of shapes that are about to meet, a moving car's floor over the road among them).
  let touching = false;
  for (let i = 0; i < chassis.numColliders(); i++) {
    const mine = chassis.collider(i);
    world.contactPairsWith(mine, (other) =>
      world.contactPair(mine, other, (manifold) => {
        for (let k = 0; k < manifold.numContacts() && !touching; k++) touching = manifold.contactDist(k) < 0.005;
      }),
    );
  }
  touching ||= w.wall.touching;
  report.wall = touching;
  if (touching) report.crash = Math.max(0, speedBefore - Math.hypot(after.x, after.y, after.z));
  body.touching = touching;
  turbo(body, track, report);
  return report;
}

/**
 * Round a loop the springs are preloaded for the load on the car, as a race car's ride-height control does, so it rides at its
 * own height however hard the loop presses it on: its speed squared over the loop's radius, gravity's pull onto the road or
 * off it (off it upside down at the top), and the downforce. That is over 10 g at full speed, which would bottom out springs
 * soft enough for a bump and drag the car's body along the road, and next to nothing at the top of a slow loop, where springs
 * set for the car's weight would push it off the road. Each spring is set longer, or shorter, by as much as the load beyond
 * the car's weight squeezes it; its stiffness, and so its damping, stay as they are. Only round loops: a preloaded spring
 * stores the load, and a jolt (a wall hit at top speed) that lifts the car off it would fling the car into the air.
 */
function levelSuspension(w: CarWorld, body: CarBody, speed: number) {
  const { vehicle, track, chassis } = w;
  const loop = body.free ? undefined : track.def.loops?.find((each) => body.s > each.s0 && body.s < each.s0 + 2 * Math.PI * each.radius);
  let load = 1;
  if (loop && speed > 0) {
    const r = chassis.rotation();
    level.set(0, 1, 0).applyQuaternion(quat.set(r.x, r.y, r.z, r.w));
    load += speed ** 2 / loop.radius / GRAVITY + level.y - 1 + DOWNFORCE * (speed / AIR_SPEED) ** 2;
    // Trimmed by how far the springs stand from their length at ride height, for what the estimate misses.
    let length = 0,
      down = 0;
    for (let i = 0; i < WHEELS.length; i++)
      if (vehicle.wheelIsInContact(i)) {
        length += vehicle.wheelSuspensionLength(i) ?? 0;
        down++;
      }
    if (down) w.trim += (SUSPENSION.rest - SAG - length / down) * LEVEL_TRIM * STEP;
    w.trim = Math.max(-0.3, Math.min(0.3, w.trim));
  } else w.trim = 0;
  const extra = Math.max(-0.8 * SAG, Math.min(LEVEL_MOST * SAG, (load - 1) * SAG * SPRING_SHARE + w.trim));
  for (let i = 0; i < WHEELS.length; i++) {
    vehicle.setWheelSuspensionRestLength(i, SUSPENSION.rest + extra);
    vehicle.setWheelMaxSuspensionTravel(i, SUSPENSION.travel + Math.max(0, extra));
  }
}

/**
 * The road's up under the car. With all four wheels down, square to the plane through where they touch it: those points lie on
 * the road itself, where the normals of the pieces of its mesh each wheel stands on jump from piece to piece, and would shake
 * the anti-roll bars' aim. With fewer, the normals.
 */
function roadNormal(vehicle: DynamicRayCastVehicleController, wheelsDown: number, out: THREE.Vector3) {
  out.set(0, 0, 0);
  if (wheelsDown === WHEELS.length) {
    const at = (i: number, into: THREE.Vector3) => {
      const p = vehicle.wheelContactPoint(i);
      return p ? into.set(p.x, p.y, p.z) : into.set(0, 0, 0);
    };
    // Front left and right, rear left and right: WHEELS' order.
    at(0, corner[0]);
    at(1, corner[1]);
    at(2, corner[2]);
    at(3, corner[3]);
    across.copy(corner[0]).add(corner[2]).sub(corner[1]).sub(corner[3]);
    lengthwise.copy(corner[0]).add(corner[1]).sub(corner[2]).sub(corner[3]);
    out.crossVectors(lengthwise, across);
    if (out.lengthSq() > 1e-8) return out;
  }
  for (let i = 0; i < WHEELS.length; i++) {
    const n = vehicle.wheelIsInContact(i) ? vehicle.wheelContactNormal(i) : null;
    if (n) out.add(contactNormal.set(n.x, n.y, n.z));
  }
  return out;
}

/**
 * Whether a side wall pushed the car in its last step, and the way it pushed it (out of the wall, into `out`).
 */
function wallFacing(w: CarWorld, out: THREE.Vector3) {
  out.copy(w.wall.push);
  return w.wall.touching;
}

/**
 * A car on its wheels scraping a wall: the wall slows it and swings its nose, but does not tip it. The game's walls stand
 * straight up while the road leans into its banked turns, so a wall's push meets the leaning car off its weight, and would
 * roll it over onto its roof: so while a wall pushes it, the step leaves the car's roll and pitch as they were.
 */
function keepUpright(w: CarWorld, before: THREE.Vector3) {
  const { chassis } = w;
  if (!wallFacing(w, wallNormal)) return;
  const r = chassis.rotation(),
    spin = chassis.angvel();
  quat.set(r.x, r.y, r.z, r.w);
  up.set(0, 1, 0).applyQuaternion(quat);
  // The new turning about the car's own up (its yaw), with the turning about its other axes kept from before the step.
  const around = spin.x * up.x + spin.y * up.y + spin.z * up.z,
    was = before.dot(up);
  chassis.setAngvel({ x: before.x + up.x * (around - was), y: before.y + up.y * (around - was), z: before.z + up.z * (around - was) }, true);
}

/**
 * The car in the air, its wheels on nothing.
 *
 * The air brake: one fresh press of the brake in the air freezes the car's angle exactly as it is, until it touches down.
 *
 * Otherwise the air acts on it as on any fast car: its body catches the airflow like an arrow's feathers, so its nose swings
 * to follow the way it is flying (down a jump's fall, nose first), harder the faster it goes, and the air slows its turning.
 * This acts on the car's real turning, on top of what it took off with: a car that left a ramp tumbling keeps tumbling, slowed
 * and straightened by the air. Its roll is the air's to damp only.
 */
function airborne(w: CarWorld, body: CarBody, velocity: { x: number; y: number; z: number }, speed: number, pressed: boolean) {
  const { chassis } = w;
  if (pressed && !body.braking) body.locked = true;
  if (body.locked) {
    chassis.setAngvel({ x: 0, y: 0, z: 0 }, true);
    return;
  }
  const dt = STEP,
    spin = chassis.angvel();
  let x = spin.x,
    y = spin.y,
    z = spin.z;
  if (speed > 1) {
    // The turn that would point the nose along the flight, as an axis and an angle.
    flight.set(velocity.x / speed, velocity.y / speed, velocity.z / speed);
    lever.crossVectors(forward, flight);
    const off = Math.atan2(lever.length(), forward.dot(flight));
    // The air's grip on the car grows with the square of its speed: at AIR_SPEED it swings the nose with AIR_SWING, and damps the
    // swing so it settles without overshooting.
    const strength = (speed / AIR_SPEED) ** 2,
      swing = AIR_SWING * strength,
      damping = 2 * 0.85 * Math.sqrt(swing);
    if (off > 1e-4 && off < Math.PI * 0.75) {
      lever.multiplyScalar((swing * off * dt) / lever.length());
      x += lever.x;
      y += lever.y;
      z += lever.z;
    }
    // The air slows the car's turning against the airflow, not against the world: gravity bends a falling car's flight down,
    // and the airflow, and the nose with it, turn with it. So the swing is damped relative to the flight's own turning, and
    // a nose that has caught the flight follows it down without lagging.
    curve.crossVectors(flight, gravity).multiplyScalar(1 / speed);
    const fade = Math.exp(-damping * dt),
      settle = 1 - fade;
    const rolling = x * forward.x + y * forward.y + z * forward.z,
      rollFade = Math.exp(-0.5 * dt * Math.sqrt(strength));
    // Pitch and yaw: eased toward the flight's turning. Roll: only a little damped.
    let px = x - forward.x * rolling,
      py = y - forward.y * rolling,
      pz = z - forward.z * rolling;
    const curveRoll = curve.dot(forward);
    px += (curve.x - forward.x * curveRoll - px) * settle;
    py += (curve.y - forward.y * curveRoll - py) * settle;
    pz += (curve.z - forward.z * curveRoll - pz) * settle;
    x = px + forward.x * rolling * rollFade;
    y = py + forward.y * rolling * rollFade;
    z = pz + forward.z * rolling * rollFade;
  }
  chassis.setAngvel({ x, y, z }, true);
}

/**
 * Reads the car out of its Rapier world into the game's car body: its origin, angles, velocity and place on the road, taken
 * from the road as built back onto the unrolled course the rest of the game works in.
 */
export function readCar(w: CarWorld, body: CarBody) {
  const { chassis, vehicle, track } = w;
  const p = chassis.translation(),
    r = chassis.rotation(),
    v = chassis.linvel();
  built.set(r.x, r.y, r.z, r.w);
  origin.set(0, -RIDE, 0).applyQuaternion(built).add(spot.set(p.x, p.y, p.z));
  const where = unroll(track, origin.x, origin.y, origin.z, body.s, unrolled, body.free);
  if (where.free) quat.copy(built);
  else unrollTurn(track, where.s, built, quat);
  body.free = where.free;
  euler.setFromQuaternion(quat, "YXZ");
  body.x = where.x;
  body.y = where.y;
  body.z = where.z;
  // The game's heading runs on past ±π as the car turns round and round: kept continuous, not wrapped.
  body.yaw += Math.atan2(Math.sin(euler.y - body.yaw), Math.cos(euler.y - body.yaw));
  body.pitch = -euler.x;
  body.roll = -euler.z;
  if (where.free) turn.identity();
  else turnOf(track, where.s, turn).invert();
  spot.set(v.x, v.y, v.z).applyQuaternion(turn);
  body.vx = spot.x;
  body.vy = spot.y;
  body.vz = spot.z;
  let down = false;
  for (let i = 0; i < WHEELS.length; i++) down ||= vehicle.wheelIsInContact(i);
  body.grounded = down;
  body.s = where.s;
  body.lat = where.lat;
}

/** Turbo pads boost the car as they do in the game's own physics, driving along their arrows. */
function turbo(body: CarBody, track: Track, report: StepReport) {
  // Off the road, on the grass or under it, there are no pads under it.
  if (body.grounded && onRoad(track, body)) {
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
