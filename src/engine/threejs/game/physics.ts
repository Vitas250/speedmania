import type { Track, TrackPoint } from "./track.ts";

/**
 * The car's state and the race's rules about where it is, shared by the game and its Rapier physics (rapier/car.ts, which
 * steps the car).
 */

/** The car drives in steps of this many seconds (60 a second), whatever the frame rate. */
export const STEP = 1 / 60;
/** The camera's reference speed, in m/s (see followCamera.ts). */
export const TOP = 95;
/** The game's gravity, in m/s². */
export const GRAVITY = 32;

export interface CarBody {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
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
   * out flat has no place for it (see rapier/mapping.ts).
   */
  free: boolean;
}

/** What one step did, for sounds, effects and the race. */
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
});
export const createReport = (): StepReport => ({ speed: 0, rolling: 0, landed: false, impact: 0, turbo: false, wall: false, crash: 0 });

const frame: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };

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
}
