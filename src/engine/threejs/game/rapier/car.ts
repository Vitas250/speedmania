import type RAPIER_NS from "@dimforge/rapier3d-deterministic-compat";
import type { Collider, ColliderDesc, DynamicRayCastVehicleController, RigidBody, Shape, World } from "@dimforge/rapier3d-deterministic-compat";
import * as THREE from "three";
import { GRAVITY, STEP, onRoad, type CarBody, type StepReport } from "../physics.ts";
import { FIRST_SHIFT_SECONDS, GEAR_STARTS_KMH, SHIFT_SECONDS } from "../gearbox.ts";
import type { Track } from "../track.ts";
import { GRASS_TOP, trackMeshes } from "./colliders.ts";
import { scenerySolids } from "./scenery.ts";
import { CAR_FLOOR, CAR_HULL, CAR_WHEELS, FLOOR_HALF } from "../carShape.ts";
import { build, buildTurn, unroll, unrollTurn, type Unrolled } from "./mapping.ts";
import { DRAG as WALL_DRAG, pushOffWalls, roadUp, type WallContact } from "./walls.ts";

type Rapier = typeof RAPIER_NS;

/** The car's mass, in kg. Its drive is set as acceleration, so the mass only matters for how it meets the world. */
const MASS = 900;
/** The box the car's turning inertia is worked out from: half its width, height and length, in metres. Not a shape it collides with. */
const BOX = { x: 0.78, y: 0.16, z: 2.15 };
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
 * The anti-roll bars (and a wall's push kept from tipping the car, see keepUpright) hold the car to the road only as firmly as
 * the road presses on its tyres: fully from this push of its springs up, less below, not at all with its wheels touching but
 * carrying nothing. A car going light (stopped on a wall ride's steep face, propped on its nose against a barrier) is
 * gravity's to tip and topple, as a real one is; a car pressed on by its speed is held. `load` is a share of the car's weight,
 * by how far its springs are squeezed (a car at rest on level ground squeezes them by SAG). Only slow: from `fast` m/s (90 km/h) up, they hold
 * fully, as they always did, and between `slow` and `fast` they go over to it: at speed a car goes light for a moment over
 * every crest and kerb, and held less there it would trip and roll.
 */
const HOLD = { load: 0.5, slow: 12, fast: 25 };
/**
 * The tyres' grip, the drive, the steering's hold on the car's turning, the anti-roll bars and the wall's push kept from tipping
 * it all act through tyres standing on the road. Leaning off the road's angle by more than `on` degrees (on its side or its
 * tail, after a crash), they let go, gone by `over`: a car on one wheel and its side is turned and righted only by what it lies
 * on, as a real one is. Held on there, the steering turned a car on its side about its own up, which points across the road
 * (it rolled it over), and a tyre on its edge, pressed hard into the road as the car came down, gripped it as if upright and
 * threw it round.
 */
const LEANING = { on: 20, over: 45 };
/**
 * The air on a flying car: at AIR_SPEED (m/s, about 300 km/h) it swings the nose toward the way the car is flying with
 * AIR_SWING (radians a second, a second, per radian off), settling in about a second; slower, less, with the square of speed.
 */
const AIR_SPEED = 83,
  AIR_SWING = 30;
/**
 * A flying car's nose drops on below its flight as it falls: from the moment it leaves the ground, its nose aims `rate`
 * (radians a second, 11°) further down every second, up to `most` (11°) below the way it flies. So the longer the fall, the
 * steeper the nose, all the way down, rather than lying along a flight that only slowly bends over.
 */
const DIVE = { rate: 0.2, most: 0.2 };
/**
 * What meets what: the road, the grass, a raised deck's underside and the scenery meet the car's body and its outline (the
 * outline's hull and floor); the walls meet its body (its sides meet the side walls' faces in walls.ts). No car meets another:
 * none of a car's shapes meets the car's own groups, so cars sharing a world pass through each other, as the other players'
 * cars do on screen. Rapier's groups: which groups a shape is in (high 16 bits) and which it meets (low 16 bits).
 */
const ROAD = 1,
  WALL = 2,
  BODY = 4;
const group = (member: number, meets: number) => (member << 16) | meets;
const GROUPS = {
  road: group(ROAD, BODY),
  wall: group(WALL, BODY),
  body: group(BODY, ROAD | WALL),
  tyre: group(BODY, ROAD),
};
/**
 * A box sliding fast over the road's triangles (bottoming out on a landing, a nose-first touchdown) was held back at every seam
 * between them when its edges were sharp: its edges are rounded off by this much, in metres, keeping its outer size.
 */
const EDGE = 0.02;
/**
 * The car's body, two shapes joined into one, the wheels being rays (the vehicle controller) and not part of it:
 *  - its outline as drawn (carShape.ts: low over its nose and front tyres, up to its roll hoop and rear wing, out to the rear
 *    tyres' outer faces). It carries the car's mass, and meets the road, the grass, a deck's underside, the scenery and the walls'
 *    tops, outsides and ends; the car lies on it on its roof or its side. `narrower` (metres a side) keeps it just inside the line
 *    the side walls hold the car to (walls.ts), so it never meets a wall's face, which walls.ts handles. `friction`: bodywork on
 *    concrete.
 *  - its floor, from the floor's underside (CAR_FLOOR.low above the bottom of the wheels) up to the outline's bottom, between the
 *    wheels (`floorHalf` a side, inside their inner faces), from the front tyres' front to the rear tyres' back. Only a car pressed
 *    down past its springs (a hard landing) touches the road with it, and it slides freely: bottoming out takes the car's weight,
 *    not its speed. Made one shape with the outline, it left a car on its roof rocking for ever.
 */
const BODY_SHAPE = { narrower: 0.04, friction: 0.2, floorHalf: FLOOR_HALF };
/** The outline's points, in the car's physics frame (its origin RIDE above the bottom of the wheels). */
function bodyShape() {
  const widest = Math.max(...CAR_HULL.map(([x]) => Math.abs(x))),
    squeeze = (widest - BODY_SHAPE.narrower) / widest;
  return new Float32Array(CAR_HULL.flatMap(([x, y, z]) => [x * squeeze, y - RIDE, z]));
}
/**
 * The tyres as drawn, each a solid the shape of its tyre. The wheels' rays carry the car on its treads, but a ray is a line
 * down the middle of its tyre: a car leaning over, or lying on its side, sank its tyres' edges into the grass up to their hubs,
 * and the springs, reaching the ground again, threw it up. Level on its wheels, each tyre's bottom is cut off level with the
 * floor's underside (CAR_FLOOR.low), so the springs carry the car and it meets the road with its tyres only where it bottoms
 * out on its floor too. Leaning over from `flat` to `over` (its roll, against the road's up, or the ground's off the road), the
 * cut eases away to none in `levels` steps, so its tyres stand on their edges and sides as a real car's do. They meet the road
 * and the grass only (walls.ts handles the walls).
 */
const TYRE = { flat: (12 * Math.PI) / 180, over: (35 * Math.PI) / 180, levels: 34 };
function tyreShape(wheel: (typeof CAR_WHEELS)[number], side: number, cut: number) {
  const points: number[] = [],
    r = wheel.radius - EDGE,
    out = wheel.half - EDGE;
  for (const across of [-out, out])
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      points.push(side * wheel.track + across, Math.max(cut + EDGE, wheel.radius + r * Math.cos(a)) - RIDE, wheel.z + r * Math.sin(a));
    }
  return new Float32Array(points);
}
const tyreUp = new THREE.Vector3(),
  tyreSide = new THREE.Vector3(),
  tyreQuat = new THREE.Quaternion();
/**
 * Each tyre's cut for how far the car leans over (see TYRE): against the road's up on the road, the ground's off it. And how far
 * a tyre standing on its edge holds the middle of its tread (where its ray reaches down) off the ground, a share of its half
 * width (`edge`): its spring is set that much longer (levelSuspension), so a car leaning on its tyres' edges still stands on its
 * springs and drives, rather than lying on its tyres with its rays short of the ground.
 */
function cutTyres(w: CarWorld, body: CarBody) {
  const r = w.chassis.rotation();
  tyreQuat.set(r.x, r.y, r.z, r.w);
  if (onRoad(w.track, body)) roadUp(w.track, body.s, body.lat, tyreUp);
  else tyreUp.set(0, 1, 0);
  const upright = tyreSide.set(0, 1, 0).applyQuaternion(tyreQuat).dot(tyreUp),
    roll = upright <= 0 ? Math.PI / 2 : Math.asin(Math.min(1, Math.abs(tyreSide.set(1, 0, 0).applyQuaternion(tyreQuat).dot(tyreUp)))),
    lean = Math.min(1, Math.max(0, (roll - TYRE.flat) / (TYRE.over - TYRE.flat))),
    level = Math.round((1 - lean) * TYRE.levels);
  w.edge = lean * Math.sin(roll);
  for (const tyre of w.tyres)
    if (tyre.level !== level) {
      tyre.collider.setShape(tyre.shapes[level]);
      tyre.level = level;
    }
}
/** How upright the car stands, 0 to 1 (see LEANING): its up against the road's up on the road, the ground's off it. */
function uprightness(w: CarWorld, body: CarBody) {
  const r = w.chassis.rotation();
  tyreQuat.set(r.x, r.y, r.z, r.w);
  if (onRoad(w.track, body)) roadUp(w.track, body.s, body.lat, tyreUp);
  else tyreUp.set(0, 1, 0);
  const level = tyreSide.set(0, 1, 0).applyQuaternion(tyreQuat).dot(tyreUp),
    on = Math.cos((LEANING.on * Math.PI) / 180),
    over = Math.cos((LEANING.over * Math.PI) / 180);
  return Math.max(0, Math.min(1, (level - over) / (on - over)));
}
/** The floor's bottom and top above the bottom of the wheels: up to the outline's lowest point. */
const FLOOR_LOW = CAR_FLOOR.low,
  FLOOR_TOP = Math.min(...CAR_HULL.map(([, y]) => y));
/**
 * Fast, Rapier steps the car in pieces no longer than `length` metres of its travel, up to `most` of them a step. Sliding over the
 * road's triangles at 500 km/h, a whole step's travel crossed several seams between them, and Rapier's contacts held the car
 * back at them: it went a fraction of the way its speed should take it, step after step, though its speed stayed, so the car
 * and the camera stalled on a hard landing and then caught up. In shorter pieces it slides on. Only while its body is on the
 * road or the ground (it bottomed out, landed nose first, lies on its side), from the step after it touched down: the
 * touch-down itself is one step, as always. Slower than about 260 km/h, one piece anyway.
 */
const SUBSTEP = { length: 0.3, most: 8 };

const energySpin = new THREE.Vector3(),
  energyTurn = new THREE.Quaternion();
/** The car's energy of motion, per kg: its speed's and its spin's (in its own frame, with its turning inertia). */
function motionEnergy(w: CarWorld) {
  const { chassis, inertia } = w;
  const v = chassis.linvel(),
    r = chassis.rotation(),
    spin = chassis.angvel();
  energySpin.set(spin.x, spin.y, spin.z).applyQuaternion(energyTurn.set(r.x, r.y, r.z, r.w).invert());
  return (v.x * v.x + v.y * v.y + v.z * v.z + (inertia.x * energySpin.x ** 2 + inertia.y * energySpin.y ** 2 + inertia.z * energySpin.z ** 2) / MASS) / 2;
}

/**
 * A collision takes energy from what it stops, and never gives it more than it came in with. Rapier's step, though, can: a car
 * wedged between two things (fallen off a wall's top into the gap before a stand) or caught on a seam was pushed apart by
 * its solver at tens of metres a second, out of nothing, and flung spinning high into the air. So whatever energy of motion the
 * step adds beyond what falling gives (gravity's, by how far the car came down) is taken back off its speed and spin alike.
 * `spare` (m²/s², per kg) leaves the solver's small corrections alone.
 */
const KEEP_ENERGY = { spare: 2 };
function keepEnergy(w: CarWorld, before: number, heightBefore: number) {
  const { chassis } = w;
  const allowed = before + Math.max(0, GRAVITY * (heightBefore - chassis.translation().y)) + KEEP_ENERGY.spare,
    now = motionEnergy(w);
  if (now <= allowed) return;
  const k = Math.sqrt(allowed / now),
    v = chassis.linvel(),
    spin = chassis.angvel();
  chassis.setLinvel({ x: v.x * k, y: v.y * k, z: v.z * k }, true);
  chassis.setAngvel({ x: spin.x * k, y: spin.y * k, z: spin.z * k }, true);
}

/** Whether the car's body (not its wheels) touches anything: the road, the ground, a wall, the scenery (see SUBSTEP). */
function bodyOnGround(w: CarWorld) {
  const { chassis, world } = w;
  let touching = false;
  for (let k = 0; k < chassis.numColliders() && !touching; k++) {
    const own = chassis.collider(k);
    world.contactPairsWith(own, (other) => {
      if (touching) return;
      world.contactPair(own, other, (manifold) => {
        if (manifold.numContacts()) touching = true;
      });
    });
  }
  return touching;
}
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
/**
 * The engine, as acceleration (m/s², a second): at full throttle it drives the car on with a fixed power (`power`, per kg of
 * car), so the slower the car the harder it pulls, up to what its tyres can put down from a standstill (`traction`). There is
 * no speed limit: the air holds the car back with the square of its speed, and on the flat the two meet at `top` (m/s, 800
 * km/h), which the car comes ever closer to and never quite reaches. Downhill it goes faster, uphill slower. Through the
 * gearbox (gearbox.ts): while a gear changes, the engine drives nothing.
 */
const ENGINE = { traction: 40, power: 700, top: 800 / 3.6 };
/** The air's drag on the car, in m/s² at 1 m/s, growing with the square of speed: on the ground and in the air alike. */
const AIR_DRAG = ENGINE.power / ENGINE.top ** 3;
/**
 * Off the throttle the engine holds the car back (`engine`, a share of its speed a second; on a No-Grip patch, `slick`: its
 * tyres can hardly pass it on); with the engine off (Engine-Off, a gear change), only the rolling tyres do (`roll`, m/s²).
 */
const COAST = { engine: 0.12, slick: 0.04, roll: 0.3 };
/**
 * Going down a gear, the car must be this much slower than the speed the gear above starts at, as a share of it: a car
 * that has just changed up and lost a little speed (a wall scrape, a climb) stays in its gear.
 */
const DOWNSHIFT_MARGIN = 0.25;
/**
 * A turbo pad pushes the car along its arrows with `push` m/s² (about 3 g), throttle or not, from the moment it meets the pad to
 * the moment it leaves it: the same kick at any speed, where the engine's own pull fades as the car goes faster. The pad
 * pushes the car, its tyres do not: so it comes on top of all the drive the tyres can put down, which at low speed is already
 * all the engine's. Going the arrows' way, it fades out toward the car's top speed, as the cube of its share of it, so a pad
 * never carries the car past it. Driven onto against its arrows, it pushes the car back just as hard: it slows it, stops it
 * and carries it back off the way it came.
 */
const TURBO = { push: 30 };
/** On the grass the engine drives the car this much more weakly than on the road: it accelerates half as fast. */
const GRASS_DRIVE = 1 / 2;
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
 * Drift. It starts with the brake: pressed while steering (more than `steer`), faster than `from` (m/s, 180 km/h). Everything
 * about it eases in and out: nothing in it changes at once.
 *  - The tyres hand the car over to the slide: as the drift sets in (`on` a second), they let go of the road sideways, down to
 *    `keep` of their grip, and the drift itself carries the car round, as fast as its turning (below) asks; as it fades, they
 *    take the car back. The car is never left with nothing turning it.
 *  - Its path turns harder than its tyres' grip alone would take it round: steered fully into it, at the steering's full rate
 *    for its speed, times 1 + `bend` × the angle (radians). It eases there from the car's own turning as the drift starts,
 *    and toward whatever the steering asks from then on, over about `ease` seconds: a drift is a big, heavy slide, not a flick
 *    from side to side. Fading out, it goes over to the steering's own turn faster, over about `settle` seconds, so the path
 *    and the nose come back into line together. What the tyres still add or take is trimmed out step by step (`trim`).
 *  - The tail swings out to a slip angle, over about `swing` seconds, and is held there (turning toward it at `catch` a second
 *    for each radian off it); as the drift ends, back in line over about `unswing` seconds, and the tyres take the car back only as it
 *    comes into line (fully under `aligned` radians of slip, shared out above).
 *    The angle starts at `start` (radians). The brake held swings it on out toward `most`, `grow` a second; let go, it eases
 *    back toward `least` plus `steerAngle` at full lock, `relax` a second. Steering less narrows it, down to half. Fading
 *    out, the car straightens along its path.
 *  - The brake and the steering need not come at the very same moment: the brake with the steering turned within `grace`
 *    seconds before it (a steering key tapped), or the steering with the brake let go of within `brakeGrace` seconds before it
 *    (a brake tapped as the car turns in), starts it, the way the driver means. Braked well before turning in, it is braking.
 *  - It lasts while the car is steered into it and is fast enough: down to `hold` m/s (100 km/h).
 *  - It ends steering the other way (more than `counter`: the car catches it and straightens, at `cut` a second), letting go of
 *    the steering (less than `release`) for longer than `grace` (a key tapped through a drift holds it), or slowing below
 *    `hold` (both fade out, at `off` a second).
 *  - It always costs speed, the more the wider the angle: the tyres scrub `scrub0` + `scrub` × sin(angle) m/s², a second, and
 *    the engine's drive goes into spinning the rear tyres, `power` of it. Far less than the brakes, which take 70: a sharp turn
 *    is quicker drifted than braked for.
 *  - The brakes, held, only bite `brake` of their bite: they set the angle, not the speed.
 */
const DRIFT = {
  from: 50,
  hold: 28,
  steer: 0.3,
  counter: 0.2,
  release: 0.15,
  start: 0.25,
  most: 0.55,
  least: 0.15,
  steerAngle: 0.15,
  grow: 0.35,
  relax: 0.35,
  keep: 0.15,
  catch: 6,
  ease: 0.4,
  swing: 0.1,
  unswing: 0.25,
  settle: 0.15,
  aligned: 0.6,
  inLine: 0.035,
  bend: 1,
  trim: 0.15,
  scrub0: 6,
  scrub: 24,
  power: 0.8,
  brake: 0.2,
  on: 12,
  off: 4,
  cut: 8,
  grace: 0.2,
  brakeGrace: 0.15,
};
/**
 * The brakes take no more than this share of the tyres' grip, as a racing car's anti-lock brakes hold them: the rest still
 * steers the car while it brakes hard.
 */
const ABS = 0.85;
/** How fast the grip left over for turning follows the brakes and the drive, a second: it changes over a tenth of a second. */
const GRIP_EASE = 10;
/**
 * A tyre marks the road sliding across its own way, faster than `from` m/s and at more than `angle` (radians, 5°) off the way
 * it rolls: the wider its slide, the darker, fully at `full` (30°). So a light drift marks lightly and a deep one darkly. The
 * rear tyres also mark worked past `strain` of their grip by the brakes or a turn (fully at `strained`): braking hard at low
 * speed, cornering at the limit. Only the rear: the front tyres run in the same lines. In a drift the front tyres, turned along
 * the car's path, run in lines of their own and mark too. Every tyre that marks marks as dark as the darkest (see markSkids).
 */
const SKID = { from: 1.5, angle: 0.09, full: 0.52, strain: 0.85, strained: 1.6 };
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
/** A tyre's solid, its shapes from no cut to the floor's, and the one it has (see TYRE). */
interface Tyre {
  collider: Collider;
  shapes: Shape[];
  level: number;
}

export interface CarWorld {
  world: World;
  chassis: RigidBody;
  vehicle: DynamicRayCastVehicleController;
  track: Track;
  /** The car's body, and its turning inertia about its own axes. */
  shell: Collider;
  tyres: Tyre[];
  /** Each tyre's grip as the drive last set it, before its share for how far the car leans (see LEANING). */
  slips: number[];
  /** How far a tyre on its edge holds its tread's middle up, a share of its half width (see cutTyres). */
  edge: number;
  inertia: { x: number; y: number; z: number };
  /** The side walls' push on the car in its last step (see walls.ts). */
  wall: WallContact;
  /** How much the springs' preload round a loop is trimmed by, in metres. */
  trim: number;
  /** How much the steering holds the car's turning, 0 to 1: it lets go against a wall (see stepCarWorld). */
  steered: number;
  /** How far into a drift the car is, 0 to 1 (see DRIFT). */
  drift: number;
  /**
   * Whether it is drifting: a drift starts only with the brake. (A slide that started by itself on a hard turn at very high
   * speed was taken out: half a second into a held turn it changed how sharply the car turned, with the keys unchanged.)
   */
  drifting: "brake" | null;
  /** Which way it drifts: the steering's side as it started, 1 or -1. */
  driftSide: number;
  /** The slip angle the drift swings the car to, in radians, before the steering narrows it (see DRIFT). */
  driftAngle: number;
  /** How fast the drift is fading out, a second: let go, or caught by steering the other way. */
  driftOff: number;
  /** How long ago the brake was last down, and the steering last turned enough to start a drift and to which side; how long a
   * drift's steering has been let go. In seconds (see DRIFT's `grace`). */
  braked: number;
  turned: number;
  turnSide: number;
  letGo: number;
  /** The way the car went on its last step, across the road under it, while it knows it; and how fast a drift wants that
   * path to turn (radians a second), and the trim to the push sideways that turns it so (m/s²). See DRIFT. */
  path: THREE.Vector3;
  pathKnown: boolean;
  want: number;
  trim2: number;
  /** How long the car has been flying, in seconds (see DIVE). */
  airTime: number;
  /** Whether its body was sliding on the road or the ground after the last step (see SUBSTEP). */
  scraping: boolean;
  /** The slip angle the drift is swinging the car to, eased (see DRIFT), in radians. */
  slipAim: number;
  /** The tyres' grip left over for turning, eased (see GRIP_EASE), in m/s². */
  sideGrip: number;
  /** How hard the tyres are worked, as a share of their grip, by the brakes or a turn: past SKID's `strain`, they mark. */
  strain: number;
  /** The gear it is in, from 1 (see gearbox.ts), and how long its gear change has left to go, in seconds. */
  gear: number;
  shifting: number;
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
  // weight would tip the car onto its side in every hard corner. Its turning inertia is a box's (BOX), heavier against roll than
  // that box alone, for the same reason.
  const inertia = { x: (MASS / 12) * (4 * BOX.y ** 2 + 4 * BOX.z ** 2) * 2, y: (MASS / 12) * (4 * BOX.x ** 2 + 4 * BOX.z ** 2), z: (MASS / 12) * (4 * BOX.x ** 2 + 4 * BOX.y ** 2) * 4 };
  // The car's one body shape (see BODY_SHAPE): it carries the car's mass, meets the road, the grass, a deck's underside, the
  // scenery and the walls' tops, outsides and ends, and the car lies on it on its roof or its side, or bottoms out on it.
  const shell = world.createCollider(
    R.ColliderDesc.convexHull(bodyShape())!
      // Bodywork on concrete slides: it is the tyres that grip. Its own slipperiness wins over what it touches (Rapier otherwise
      // averages the two), and bottoming out on a landing takes the car's weight more than its speed.
      .setFriction(BODY_SHAPE.friction)
      .setFrictionCombineRule(R.CoefficientCombineRule.Min)
      .setRestitution(0.05)
      .setCollisionGroups(GROUPS.body)
      .setMassProperties(MASS, { x: 0, y: WEIGHT_HIGH - RIDE, z: 0 }, inertia, { w: 1, x: 0, y: 0, z: 0 }),
    chassis,
  );
  // Its floor, joined to the outline's underside (see BODY_SHAPE).
  world.createCollider(
    R.ColliderDesc.roundCuboid(BODY_SHAPE.floorHalf - EDGE, (FLOOR_TOP - FLOOR_LOW) / 2 - EDGE, (CAR_FLOOR.front - CAR_FLOOR.back) / 2 - EDGE, EDGE)
      .setTranslation(0, (FLOOR_TOP + FLOOR_LOW) / 2 - RIDE, (CAR_FLOOR.front + CAR_FLOOR.back) / 2)
      .setDensity(0)
      .setFriction(0)
      .setFrictionCombineRule(R.CoefficientCombineRule.Min)
      .setRestitution(0.05)
      .setCollisionGroups(GROUPS.body),
    chassis,
  );
  // The tyres (see TYRE): each with its shape at every cut, from none to the floor's.
  const tyres: Tyre[] = [];
  for (const wheel of CAR_WHEELS)
    for (const side of [-1, 1]) {
      const shapes = Array.from({ length: TYRE.levels + 1 }, (_, k) => new R.RoundConvexPolyhedron(tyreShape(wheel, side, (FLOOR_LOW * k) / TYRE.levels), undefined, EDGE));
      const collider = world.createCollider(
        R.ColliderDesc.roundConvexHull(tyreShape(wheel, side, FLOOR_LOW), EDGE)!
          .setDensity(0)
          .setFriction(BODY_SHAPE.friction)
          .setFrictionCombineRule(R.CoefficientCombineRule.Min)
          .setRestitution(0.05)
          .setCollisionGroups(GROUPS.tyre),
        chassis,
      );
      tyres.push({ collider, shapes, level: TYRE.levels });
    }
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
    // less would slide it off the road in the turns the tracks were laid out for.
    vehicle.setWheelFrictionSlip(i, GRIP);
    vehicle.setWheelSideFrictionStiffness(i, SIDE_STIFFNESS);
  });
  return {
    world,
    chassis,
    vehicle,
    track,
    shell,
    tyres,
    slips: WHEELS.map(() => GRIP),
    edge: 0,
    inertia,
    wall: { touching: false, onTop: false, push: new THREE.Vector3(), tread: 0, treadUp: new THREE.Vector3() },
    trim: 0,
    steered: 1,
    drift: 0,
    drifting: null,
    driftSide: 1,
    driftAngle: 0,
    driftOff: DRIFT.off,
    braked: Infinity,
    turned: Infinity,
    turnSide: 1,
    letGo: 0,
    path: new THREE.Vector3(),
    pathKnown: false,
    want: 0,
    trim2: 0,
    airTime: 0,
    scraping: false,
    slipAim: 0,
    sideGrip: 0,
    strain: 0,
    gear: 1,
    shifting: 0,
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
  // Put down afresh: in the gear for its speed, not drifting.
  w.gear = gearFor(Math.hypot(body.vx, body.vy, body.vz) * 3.6);
  w.shifting = w.drift = w.trim2 = w.strain = w.letGo = 0;
  w.braked = w.turned = Infinity;
  w.scraping = false;
  w.drifting = null;
  w.pathKnown = false;
}

/**
 * A drift's path (see DRIFT). Out of a drift, it only notes how fast the path turns. In one, the path's turning eases toward
 * what the drift asks (steered into it), or, fading out, toward what the steering asks of the tyres (`turnTo`); and the drift
 * carries the car round at it, for its share of the car (the rest is still the tyres'): the push across the path that turns it
 * so, and that holds it against gravity's pull across a banked road, as the tyres would.
 */
function drivePath(w: CarWorld, velocity: { x: number; y: number; z: number }, steer: number, turnTo: number) {
  const dt = STEP;
  const rising = velocity.x * up.x + velocity.y * up.y + velocity.z * up.z;
  flight.set(velocity.x - up.x * rising, velocity.y - up.y * rising, velocity.z - up.z * rising);
  const speed = flight.length();
  if (speed < 3) {
    w.pathKnown = false;
    w.trim2 = 0;
    return;
  }
  flight.multiplyScalar(1 / speed);
  const turned = w.pathKnown ? Math.asin(Math.max(-1, Math.min(1, lever.crossVectors(w.path, flight).dot(up)))) / dt : 0;
  w.path.copy(flight);
  const known = w.pathKnown;
  w.pathKnown = true;
  if (!w.drift || !known) {
    w.want = turned;
    w.trim2 = 0;
    return;
  }
  const into = Math.max(0, Math.min(1, steer * w.driftSide)),
    aim = w.drifting ? -w.driftSide * into * (2.3 / (1 + speed / 75)) * (1 + DRIFT.bend * w.driftAngle) : turnTo;
  w.want += (aim - w.want) * (1 - Math.exp(-dt / (w.drifting ? DRIFT.ease : DRIFT.settle)));
  across.crossVectors(up, flight);
  // Against a wall the drift does not push the car on into it: the wall, not the slide, says where its path goes there, and
  // what it holds back is not trimmed out (it would only press the car harder into the wall). The wall takes that push
  // instead, and the car rubs along it as hard as it is pressed, as on any push of a wall (walls.ts): a drift along a wall
  // scrubs off far more speed than one on the open road.
  const pressing = w.want * speed + GRAVITY * across.y + w.trim2,
    walled = w.wall.touching && across.dot(w.wall.push) * pressing < 0;
  if (walled) {
    const rub = Math.min(speed, WALL_DRAG * Math.abs(pressing) * w.drift * dt) * MASS;
    w.chassis.applyImpulse({ x: -flight.x * rub, y: -flight.y * rub, z: -flight.z * rub }, true);
  }
  // What the tyres still do is trimmed out, a little each step.
  if (walled) w.trim2 *= Math.exp(-10 * dt);
  else w.trim2 = Math.max(-60, Math.min(60, w.trim2 + (w.want - turned) * speed * DRIFT.trim));
  const push = walled ? 0 : (w.want * speed + GRAVITY * across.y + w.trim2) * w.drift;
  across.multiplyScalar(push * MASS * dt);
  w.chassis.applyImpulse({ x: across.x, y: across.y, z: across.z }, true);
}

/** The gear for a speed in km/h. */
function gearFor(kmh: number) {
  let gear = 1;
  while (gear < GEAR_STARTS_KMH.length && kmh >= GEAR_STARTS_KMH[gear]) gear++;
  return gear;
}

/**
 * The gearbox, on the ground: up a gear as the car reaches the next one's speed, one gear at a time, each change taking
 * SHIFT_SECONDS with the engine driving nothing; slowing well below a gear's speed (DOWNSHIFT_MARGIN), straight down to the
 * gear for its speed, at once (the engine is revved to match). None starts while a change is going on.
 */
function shiftGears(w: CarWorld, kmh: number) {
  if (w.shifting > 0) return;
  if (w.gear < GEAR_STARTS_KMH.length && kmh >= GEAR_STARTS_KMH[w.gear]) {
    w.shifting = w.gear === 1 ? FIRST_SHIFT_SECONDS : SHIFT_SECONDS;
    w.gear++;
  } else while (w.gear > 1 && kmh < GEAR_STARTS_KMH[w.gear - 1] * (1 - DOWNSHIFT_MARGIN)) w.gear--;
}

/** The engine's drive at full throttle at a speed (m/s), as acceleration (see ENGINE). */
/**
 * What touching a side wall costs the car's speed, on top of the wall's own drag where it touches (walls.ts DRAG), and taken
 * off the whole car (not at the touch, where it would also spin it):
 *  - a hit, by how hard the car came into the wall: for every m/s it was heading into it (beyond `from`), `cost` m/s of its
 *    speed along the wall. The wall alone barely slowed a car bumping it at a shallow angle at speed: it swung the car
 *    parallel to itself in a few hundredths of a second, too short for its drag to tell;
 *  - sliding along it, `scrape` times how hard the wall pushes the car off it, as a drag. With the wall's drag alone, a car
 *    riding a wall round a bend at full throttle lost next to nothing, and was faster than one driving the bend clean.
 * Clean driving never touches a wall, so neither changes it.
 */
const HIT = { cost: 0.25, from: 1, scrape: 0.2 };
const hitNormal = new THREE.Vector3(),
  hitSlide = new THREE.Vector3();
function wallHit(w: CarWorld, before: { x: number; y: number; z: number }) {
  if (!w.wall.touching) return;
  hitNormal.copy(w.wall.push);
  const pushed = hitNormal.length();
  if (pushed < 1e-6) return;
  hitNormal.multiplyScalar(1 / pushed);
  const into = -(before.x * hitNormal.x + before.y * hitNormal.y + before.z * hitNormal.z);
  const now = w.chassis.linvel();
  hitSlide.set(now.x, now.y, now.z).addScaledVector(hitNormal, -(now.x * hitNormal.x + now.y * hitNormal.y + now.z * hitNormal.z));
  const sliding = hitSlide.length();
  if (sliding < 1e-3) return;
  // In m/s off the speed along the wall: the hit's, and the scrape's (the wall's push this step is an impulse).
  const off = HIT.cost * Math.max(0, into - HIT.from) + (HIT.scrape * pushed) / MASS,
    cut = (Math.min(sliding, off) * MASS) / sliding;
  w.chassis.applyImpulse({ x: -hitSlide.x * cut, y: -hitSlide.y * cut, z: -hitSlide.z * cut }, true);
}
const topUp = new THREE.Vector3(),
  topWay = new THREE.Vector3(),
  topQuat = new THREE.Quaternion();
/**
 * A car with its tyres on a wall's top (see walls.ts TREAD) drives along it, as on the road: the engine
 * and the brakes, as much as the tyres' grip on the top (GRIP times how hard it presses them) can put down, along its nose
 * over the top. A car resting with its tyres on a barrier drives off it.
 */
function driveOnTop(w: CarWorld, accel: number, brake: number, speedBefore: number, dt: number) {
  const { chassis } = w;
  if (w.wall.tread <= 0) return;
  topUp.copy(w.wall.treadUp).normalize();
  const r = chassis.rotation();
  topWay.set(0, 0, 1).applyQuaternion(topQuat.set(r.x, r.y, r.z, r.w)).addScaledVector(topUp, -topWay.dot(topUp));
  const level = topWay.length();
  if (level < 0.3) return;
  topWay.multiplyScalar(1 / level);
  const v0 = chassis.linvel(),
    along = v0.x * topWay.x + v0.y * topWay.y + v0.z * topWay.z;
  let v = along;
  if (accel > 0) v += accel * engineDrive(Math.max(along, speedBefore)) * dt;
  if (brake > 0) v = v > 1 ? v - 70 * brake * dt : Math.max(v - 26 * brake * dt, -22);
  const most = (GRIP * w.wall.tread) / MASS,
    push = Math.max(-most, Math.min(most, v - along)) * MASS;
  chassis.applyImpulse({ x: topWay.x * push, y: topWay.y * push, z: topWay.z * push }, true);
}
const engineDrive = (speed: number) => Math.min(ENGINE.traction, ENGINE.power / Math.max(speed, 1));

/**
 * Whether the car starts, holds or ends a drift this step (see DRIFT), and how far into it it is. Only on the ground:
 * in the air a drift holds as it is, and lands with the car.
 */
function steerDrift(w: CarWorld, steer: number, brake: number, speed: number, grounded: boolean, slip: number) {
  const dt = STEP;
  if (grounded) {
    // The brake and the steering, each just now or a moment ago (see DRIFT's `grace`).
    w.braked = brake > 0 ? 0 : w.braked + dt;
    if (Math.abs(steer) > DRIFT.steer) {
      w.turned = 0;
      w.turnSide = Math.sign(steer);
    } else w.turned += dt;
    // Still steered (more than `release`) the way it turned: a driver who has let go of the steering means to go straight.
    const braking = w.braked <= DRIFT.brakeGrace && w.turned <= DRIFT.grace && steer * w.turnSide > DRIFT.release;
    const start = braking && speed > DRIFT.from ? "brake" : null;
    if (!w.drifting && start) {
      w.drifting = start;
      w.driftSide = Math.sign(steer);
      w.letGo = 0;
      w.driftAngle = Math.max(DRIFT.start, w.drift * w.driftAngle);
    }
    if (w.drifting) {
      if (brake > 0) w.drifting = "brake";
      // Steering into the drift, as a share of full lock: negative, steering out of it.
      const into = steer * w.driftSide;
      if (into < -DRIFT.counter) {
        w.drifting = null;
        w.driftOff = DRIFT.cut;
      } else if ((w.letGo = into < DRIFT.release ? w.letGo + dt : 0) > DRIFT.grace || speed < DRIFT.hold) {
        w.drifting = null;
        w.driftOff = DRIFT.off;
      } else {
        const toward = brake > 0 ? DRIFT.most : DRIFT.least + DRIFT.steerAngle * Math.min(1, into),
          rate = (brake > 0 ? DRIFT.grow : DRIFT.relax) * dt;
        w.driftAngle += Math.max(-rate, Math.min(rate, toward - w.driftAngle));
      }
    }
  }
  w.drift += ((w.drifting ? 1 : 0) - w.drift) * (1 - Math.exp(-(w.drifting ? DRIFT.on : w.driftOff) * dt));
  // Fading out, the slide hands the car back to the tyres no faster than it comes back into line: with its tail still out,
  // tyres biting at once would snap its path round to its nose. Only going forward: reversing, the car's path runs the other
  // way from its nose, which read as a slide half a turn wide and held a drift that had not finished fading for good (it
  // weakened the brakes that reverse the car and scrubbed its speed: after a drift into a wall the car reversed at a crawl).
  if (!w.drifting && w.drift > 0 && speed > 1 && Math.abs(slip) < Math.PI / 2) w.drift = Math.max(w.drift, Math.min(1, Math.abs(slip) / DRIFT.aligned));
  if (w.drift < 1e-3 && !w.drifting) w.drift = 0;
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
 * Each tyre's mark for this step (see SKID): how far it slides across the way it rolls, and how hard it is worked. The front
 * tyres are taken pointing where they are steered, so a car cornering on its grip leaves no marks, and in a drift (where the
 * front wheels are turned along the car's path) mostly the rear tyres mark.
 */
function markSkids(w: CarWorld) {
  const { vehicle, chassis } = w;
  const r = chassis.rotation(),
    v = chassis.linvel(),
    spin = chassis.angvel(),
    com = chassis.worldCom();
  quat.set(r.x, r.y, r.z, r.w);
  up.set(0, 1, 0).applyQuaternion(quat);
  const worked = Math.max(0, Math.min(1, (w.strain - SKID.strain) / (SKID.strained - SKID.strain)));
  // The rear tyres first (WHEELS' order is front, front, rear, rear): in a drift the front ones mark with them.
  let rear = 0;
  for (const i of [2, 3, 0, 1]) {
    const skid = w.skids[i];
    const touch = vehicle.wheelIsInContact(i) ? vehicle.wheelContactPoint(i) : null;
    if (!touch) {
      skid.on = false;
      continue;
    }
    // The tyre's axle, turned with the steering for the front ones, and the way it rolls.
    lever.set(-1, 0, 0).applyQuaternion(quat);
    if (WHEELS[i].front) lever.applyAxisAngle(up, vehicle.wheelSteering(i) ?? 0);
    drive.crossVectors(up, lever);
    const rx = touch.x - com.x,
      ry = touch.y - com.y,
      rz = touch.z - com.z;
    // How fast the tyre's touch moves, along its axle (sliding) and along its way (rolling).
    const vx = v.x + spin.y * rz - spin.z * ry,
      vy = v.y + spin.z * rx - spin.x * rz,
      vz = v.z + spin.x * ry - spin.y * rx;
    const slide = Math.abs(vx * lever.x + vy * lever.y + vz * lever.z),
      rolling = Math.abs(vx * drive.x + vy * drive.y + vz * drive.z),
      angle = Math.atan2(slide, rolling);
    let sliding = slide > SKID.from && angle > SKID.angle ? Math.min(1, (angle - SKID.angle) / (SKID.full - SKID.angle)) : 0;
    if (WHEELS[i].front && w.drift > 0.3 && rear > 0) sliding = Math.max(sliding, rear * w.drift);
    if (!WHEELS[i].front) rear = Math.max(rear, sliding);
    const strained = WHEELS[i].front ? 0 : worked;
    skid.on = sliding > 0 || strained > 0 || (slide > SKID.from && angle > SKID.angle);
    skid.strength = Math.max(sliding, strained);
    skid.x = touch.x;
    skid.y = touch.y;
    skid.z = touch.z;
    skid.ax = lever.x;
    skid.ay = lever.y;
    skid.az = lever.z;
    skid.grass = vehicle.wheelGroundObject(i)?.handle === w.grass;
  }
  // Every tyre that marks marks as dark as the darkest: the car's slide is one slide, front and rear alike.
  let darkest = 0;
  for (const skid of w.skids) if (skid.on) darkest = Math.max(darkest, skid.strength);
  for (const skid of w.skids) if (skid.on) skid.strength = darkest;
}

/** The turn from the unrolled course to the road as built at s: none off loops and wall rides. */
function turnOf(track: Track, s: number, out: THREE.Quaternion) {
  return buildTurn(track, s, out.identity(), out);
}

/**
 * One step of the car in its Rapier world. The engine (through its gearbox), the brakes, coasting, the turbo pads and the drift
 * push the car along and across its way while its wheels are on something (see ENGINE, TURBO, DRIFT); the steering turns the
 * front wheels so the car turns as sharply as it does in the game. Everything else (the suspension, grip, gravity, the air,
 * every collision) is Rapier's. Writes the result into the game's car body.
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
  const grounded = wheelsDown > 0,
    upright = uprightness(w, body);
  // Each tyre's grip on what it stands on (see SURFACE), and all four's together, by how hard each is pressed.
  let load = 0,
    held = 0,
    grassy = 0;
  for (let i = 0; i < WHEELS.length; i++) {
    surface[i] = surfaceGrip(w, body, i);
    if (!vehicle.wheelIsInContact(i)) continue;
    const force = vehicle.wheelSuspensionForce(i) ?? 0;
    load += force;
    held += force * surface[i];
    if (surface[i] === SURFACE.grass) grassy += force;
  }
  // The share of the car's weight on the grass.
  const onGrass = load > 0 ? grassy / load : 0;
  const grips = load > 0 ? held / load : 1;
  // How firmly the road presses on the tyres, for the anti-roll bars, slow (see HOLD).
  // The springs' squeeze: each carries a quarter of the car's weight squeezed by SAG.
  let squeeze = 0;
  for (let i = 0; i < WHEELS.length; i++)
    if (vehicle.wheelIsInContact(i)) squeeze += Math.max(0, (vehicle.wheelSuspensionRestLength(i) ?? 0) - (vehicle.wheelSuspensionLength(i) ?? 0));
  const planted = Math.max(Math.min(1, squeeze / (4 * SAG * HOLD.load)), Math.min(1, Math.max(0, (speedBefore - HOLD.slow) / (HOLD.fast - HOLD.slow))));
  // How far the car's path is swung off its nose: positive, sliding to its right.
  up.set(0, 1, 0).applyQuaternion(quat);
  side.crossVectors(up, forward);
  const slip = Math.atan2(-(velocity.x * side.x + velocity.y * side.y + velocity.z * side.z), along);
  steerDrift(w, steer, brake, speedBefore, grounded, slip);
  // The air, on the ground and in the air alike, holds the car back with the square of its speed (see ENGINE).
  if (speedBefore > 1) {
    const air = -AIR_DRAG * speedBefore * MASS * dt;
    chassis.applyImpulse({ x: velocity.x * air, y: velocity.y * air, z: velocity.z * air }, true);
  }

  let sideGrip = 0;
  if (grounded) {
    // Downforce: the air presses a fast car onto the road it is on, in proportion to the square of its speed, and so the
    // tyres grip harder. Only with its wheels on the road: in the air, the car flies as it would without it. Square to the
    // airflow, as a wing's push is: along the car's up, it would drive a car riding a fraction nose down on along the road.
    up.set(0, 1, 0).applyQuaternion(quat);
    if (speedBefore > 1) {
      flight.set(velocity.x / speedBefore, velocity.y / speedBefore, velocity.z / speedBefore);
      normal.copy(up).addScaledVector(flight, -up.dot(flight)).normalize();
    } else normal.copy(up);
    const press = -MASS * GRAVITY * DOWNFORCE * (along / AIR_SPEED) ** 2 * (wheelsDown / WHEELS.length) * dt;
    chassis.applyImpulse({ x: normal.x * press, y: normal.y * press, z: normal.z * press }, true);
    // The game's own drive, as a change of speed along the nose this step.
    // No-Grip and Engine-Off are stretches of the road: on the grass beside them, or under them, the car drives as anywhere.
    const road = onRoad(track, body),
      slick = road && track.onNoGrip(body.s),
      dead = road && track.onEngineOff(body.s);
    shiftGears(w, speedBefore * 3.6);
    const connected = !dead && w.shifting === 0,
      // At the car's whole speed, not how fast it goes along its nose: a car sliding crooked (drifting) gets no more drive
      // for it.
      // On the grass, weaker (see GRASS_DRIVE), by the share of the car's weight on it.
      engine = engineDrive(Math.max(along, speedBefore)) * (1 - onGrass * (1 - GRASS_DRIVE));
    let v = along,
      drag = 0;
    // The engine; drifting, much of it goes into spinning the rear tyres (see DRIFT).
    if (accel > 0 && connected) v += accel * engine * (1 - w.drift * DRIFT.power) * dt;
    // Off the throttle, the engine holds it back; out of gear or switched off, only the rolling tyres do. Not the tyres'
    // grip, which it does not use.
    else drag = (connected ? v * (slick ? COAST.slick : COAST.engine) : Math.sign(v) * Math.min(Math.abs(v), COAST.roll)) * dt;
    // Drifting, the brakes held only scrub the car (see DRIFT).
    const brakes = 1 - Math.min(1, 4 * w.drift) * (1 - DRIFT.brake);
    if (brake > 0 && (v > 1 || !dead)) v = v > 1 ? v - 70 * brakes * brake * dt : Math.max(v - 26 * brakes * brake * dt, -22);
    // The tyres' grip, all told: in proportion to how hard the road presses them, so a car on two wheels has half of it, and
    // one too slow to be held to a loop's roof or a wall ride's face cannot drive itself up it, and falls. The drive and the
    // brakes take what they need of it first, up to all of it; what is left holds the car sideways (Rapier's tyre friction,
    // set to it) and turns it.
    // On a slippery surface, as much less as it grips (see SURFACE).
    // Braking, no more than ABS of it: the rest steers.
    // A tyre leaning over on its edge has next to none of its grip (see LEANING).
    const grip = (GRIP * held * upright) / MASS,
      most = grip * dt,
      change = Math.max(-most * (brake > 0 && along > 1 ? ABS : 1), Math.min(most, v - along)),
      push = (change - drag) * MASS;
    // How hard the brakes work the tyres, for their marks (see SKID).
    w.strain = brake > 0 && along > 1 && grip > 0 ? (70 * brakes * brake) / grip : 0;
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
    // A turbo pad pushes the car along its arrows, on top of what its tyres do (see TURBO).
    if (body.inTurbo) {
      // Along the car's nose over the road: forward on a car facing the arrows, back on one facing against them.
      const way = body.against ? -1 : 1,
        kick = way * TURBO.push * (way > 0 && along > 0 ? Math.max(0, 1 - (speedBefore / ENGINE.top) ** 3) : 1) * MASS * dt;
      lever.copy(forward);
      if (ground.lengthSq() > 0) lever.addScaledVector(ground, -forward.dot(ground));
      const level = lever.length();
      if (level > 0.3) chassis.applyImpulse({ x: (lever.x / level) * kick, y: (lever.y / level) * kick, z: (lever.z / level) * kick }, true);
    }
    const used = Math.abs(change) / dt;
    sideGrip = Math.sqrt(Math.max(0, grip * grip - used * used));
    // Each tyre sideways: what is left of its grip on its own surface; drifting, they hand the car over to the slide.
    const left = grip > 0 ? sideGrip / grip : 1;
    for (let i = 0; i < WHEELS.length; i++) {
      w.slips[i] = GRIP * surface[i] * left * (1 - w.drift * (1 - DRIFT.keep));
      vehicle.setWheelFrictionSlip(i, w.slips[i] * upright);
    }
    // The grip left for turning follows the brakes and the drive over a moment, not at once: let go of the brakes in a turn,
    // and the car takes the turn up smoothly.
    w.sideGrip += (sideGrip - w.sideGrip) * (1 - Math.exp(-GRIP_EASE * dt));
    // Drifting, the sliding tyres scrub the car's speed, the more the wider its angle (see DRIFT): against its way, along the
    // road.
    if (w.drift > 0 && speedBefore > 1) {
      const scrub = -(DRIFT.scrub0 + DRIFT.scrub * Math.abs(Math.sin(slip))) * w.drift * MASS * dt,
        rising = velocity.x * up.x + velocity.y * up.y + velocity.z * up.z;
      flight.set(velocity.x - up.x * rising, velocity.y - up.y * rising, velocity.z - up.z * rising);
      const flat = flight.length();
      if (flat > 1) chassis.applyImpulse({ x: (flight.x / flat) * scrub, y: (flight.y / flat) * scrub, z: (flight.z / flat) * scrub }, true);
    }
  } else {
    w.pathKnown = false;
    w.trim2 = w.strain = 0;
    // Coming down leaning over, its tyres touch with only as much of their grip as they have on their edges.
    for (let i = 0; i < WHEELS.length; i++) vehicle.setWheelFrictionSlip(i, w.slips[i] * upright);
  }
  w.shifting = Math.max(0, w.shifting - dt);
  // Steering: the car turns at the game's own rate for its speed, as the game's first physics turned it (an arcade racer's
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
  // Drifting, the front wheels are turned on round to point along the car's path, as a driver catches a slide: else they
  // would slide across it, braking the car as hard as their full grip and swinging its nose on round.
  const caught = Math.max(-0.6, Math.min(0.6, -steer * angle - slip * w.drift));
  for (let i = 0; i < WHEELS.length; i++) vehicle.setWheelSteering(i, WHEELS[i].front ? caught : 0);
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
      const one = (pull - w.sideGrip) / along,
        other = (pull + w.sideGrip) / along;
      turnTo = Math.max(Math.min(one, other, 0), Math.min(Math.max(one, other, 0), yawRate));
      // Asked for more turn than the grip holds: the tyres are worked to their limit, and mark (see SKID).
      if (Math.abs(yawRate) > Math.abs(turnTo) + 1e-3) w.strain = Math.max(w.strain, Math.abs(yawRate * along - pull) / Math.max(w.sideGrip, 1));
    }
    // On ice, the steering pivots the car while it slides on (see ICE_TURN).
    const ice = 1 - Math.min(1, grips / 0.5);
    turnTo += (yawRate * ICE_TURN - turnTo) * ice;
    // Drifting, the car turns as its path does (see drivePath) and swings its tail out to the drift's slip angle, narrower as
    // the steering eases (see DRIFT). Fading out of a drift, it straightens: its nose swings back along its path as the rear
    // tyres bite again.
    drivePath(w, velocity, steer, turnTo);
    if (w.drift > 0 && speed > 3) {
      // The slip angle it swings to, eased: out to the drift's as it starts, back to none as it ends (see DRIFT).
      const into = Math.max(0, Math.min(1, steer * w.driftSide)),
        angled = w.drifting ? -w.driftSide * w.driftAngle * (0.5 + 0.5 * into) : 0;
      w.slipAim += (angled - w.slipAim) * (1 - Math.exp(-dt / (w.drifting ? DRIFT.swing : DRIFT.unswing)));
      // Fading out, the slide keeps hold of the nose until the car is back in line: the steering turning the nose away from a
      // path the tyres have not yet caught would have them snap it round when they bite.
      const hold = w.drifting ? w.drift : Math.max(w.drift, Math.min(1, Math.abs(slip) / DRIFT.inLine));
      turnTo += (w.want + (w.slipAim - slip) * DRIFT.catch - turnTo) * hold;
    } else w.slipAim = slip;
    // Against a wall, the steering lets go of how the car turns: the wall's push on its corner and the tyres turn it, as they
    // would a real one, rather than the steering holding the nose into the wall (driving the car on into its face) or away
    // from it (driving it off across the road).
    // Smoothly, not at once: a scrape's contact comes and goes from step to step, and the steering snapping on and off with it
    // would shake the car.
    w.steered += ((wallFacing(w, wallNormal) ? 0 : 1) - w.steered) * (1 - Math.exp(-STEER_BACK * dt));
    // On ice (a No-Grip patch) the steering barely holds the car's turning: a car set turning keeps turning, until steered
    // the other way, and the tyres, barely biting, take it round. On grass and asphalt it holds it.
    const steering = arcade * w.steered * Math.min(1, grips / 0.5) ** 2 * upright;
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
        fix = (lean * ROLL_SPRING - rolling) * (1 - Math.exp(-ANTI_ROLL * share * planted * upright * dt));
      x += forward.x * fix;
      y += forward.y * fix;
      z += forward.z * fix;
      // Nose to tail the same, more gently: a car that lands nose first rocks onto its wheels once and settles at the road's
      // angle, rather than see-sawing over its springs. Only with more than one wheel down: one wheel cannot hold the car's pitch.
      if (wheelsDown > 1) {
        side.crossVectors(up, forward);
        const tilt = lever.crossVectors(up, normal).dot(side),
          pitching = x * side.x + y * side.y + z * side.z,
          level = (tilt * PITCH_SPRING - pitching) * (1 - Math.exp(-ANTI_PITCH * share * planted * upright * dt));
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
  if (grounded) w.airTime = 0;
  body.braking = pressed;

  cutTyres(w, body);
  levelSuspension(w, body, grounded ? speedBefore : 0);
  vehicle.updateVehicle(dt, undefined, undefined, w.drivable);
  markSkids(w);
  // The turning before the walls push the car and Rapier steps it: a wall's push is kept from rolling or pitching it (see
  // keepUpright), the tyres' is not.
  const turning = chassis.angvel();
  spinBefore.set(turning.x, turning.y, turning.z);
  pushOffWalls(track, chassis, RIDE, MASS, w.inertia, body.s, body.free ? NaN : body.lat, w.wall);
  wallHit(w, velocity);
  // Tyres on a wall's top drive too, beside any wheels on the road or the grass: a car hanging half off a barrier pushes with both.
  driveOnTop(w, accel, brake, speedBefore, dt);
  // Fast and sliding on its body, Rapier steps the car in shorter pieces (see SUBSTEP).
  const pieces = w.scraping ? Math.min(SUBSTEP.most, Math.max(1, Math.ceil((speedBefore * dt) / SUBSTEP.length))) : 1;
  const energyBefore = motionEnergy(w),
    heightBefore = chassis.translation().y;
  world.timestep = dt / pieces;
  for (let k = 0; k < pieces; k++) world.step();
  world.timestep = dt;
  keepEnergy(w, energyBefore, heightBefore);
  w.scraping = bodyOnGround(w);
  // On its wheels, or just off them: a car flying into a wall from a jump is the wall's to tumble.
  if ((grounded || (!body.free && body.y - track.ground(body.s, body.lat) < 0.6)) && speedBefore > ARCADE.from) keepUpright(w, spinBefore, planted * upright);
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
  touching ||= w.wall.touching || w.wall.onTop;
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
    const edge = w.edge * CAR_WHEELS[WHEELS[i].front ? 0 : 1].half;
    vehicle.setWheelSuspensionRestLength(i, SUSPENSION.rest + extra + edge);
    vehicle.setWheelMaxSuspensionTravel(i, SUSPENSION.travel + Math.max(0, extra) + edge);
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
function keepUpright(w: CarWorld, before: THREE.Vector3, planted: number) {
  const { chassis } = w;
  if (!wallFacing(w, wallNormal)) return;
  const r = chassis.rotation(),
    spin = chassis.angvel();
  quat.set(r.x, r.y, r.z, r.w);
  up.set(0, 1, 0).applyQuaternion(quat);
  // The new turning about the car's own up (its yaw), with the turning about its other axes kept from before the step.
  const around = spin.x * up.x + spin.y * up.y + spin.z * up.z,
    was = before.dot(up);
  // As firmly as the tyres are pressed on the road (see HOLD): a car going light is the wall's to tip.
  const kept = { x: before.x + up.x * (around - was), y: before.y + up.y * (around - was), z: before.z + up.z * (around - was) };
  if (planted >= 1) chassis.setAngvel(kept, true);
  else chassis.setAngvel({ x: spin.x + (kept.x - spin.x) * planted, y: spin.y + (kept.y - spin.y) * planted, z: spin.z + (kept.z - spin.z) * planted }, true);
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
  w.airTime += dt;
  if (speed > 1) {
    // The turn that would point the nose along the flight, dipped below it as it falls (see DIVE), as an axis and an angle.
    flight.set(velocity.x / speed, velocity.y / speed, velocity.z / speed);
    const dive = Math.min(DIVE.most, DIVE.rate * w.airTime);
    across.set(0, 1, 0).cross(flight);
    const level = across.length();
    if (level > 0.2) flight.applyAxisAngle(across.multiplyScalar(1 / level), dive);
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
    // And the dip deepening, while it does.
    if (level > 0.2 && dive < DIVE.most) curve.addScaledVector(across, DIVE.rate);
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

/**
 * Whether the car is on a turbo pad, and facing the way of its arrows or against them: the next step pushes it along them (see
 * TURBO). Every pad alike, the tracks' Red Turbo pads too. Its boost is only for the engine's sound now: it lingers a moment
 * after the pad.
 */
function turbo(body: CarBody, track: Track, report: StepReport) {
  let inTurbo = false,
    against = false;
  // Off the road, on the grass or under it, there are no pads under it.
  if (body.grounded && onRoad(track, body)) {
    const heading = Math.atan2(Math.sin(body.yaw), Math.cos(body.yaw));
    track.at(body.s, point);
    inTurbo = track.onTurbo(body.s, body.lat) || track.onRedTurbo(body.s, body.lat);
    // Facing against its arrows, the pad pushes the car back (see TURBO).
    against = inTurbo && Math.cos(heading - point.heading) < 0;
  }
  // The boost's sound and the engine's rev-up are for a car the pad drives on, not one it pushes back.
  report.turbo = inTurbo && !against && !(body.inTurbo && !body.against);
  body.inTurbo = inTurbo;
  body.against = against;
  body.surge = false;
  body.boost = inTurbo && !against ? 0.4 : Math.max(0, body.boost - STEP);
}
const point = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
