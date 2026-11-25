import * as THREE from "three";

/** Seconds between the poses of a replay. */
const STEP = 0.05;
/** A pose is six numbers: x, y, z, yaw, pitch and roll. */
const POSE = 6;
/** The longest run whose ghost the account keeps, in milliseconds. */
export const GHOST_MAX_MS = 300000;

/** Whether a replay is of a run with this finish time: it holds a pose for GO and for every step up to the finish. */
export function showsRun(replay: number[], ms: number) {
  const poses = replay.length / POSE,
    steps = ms / 1000 / STEP;
  return poses >= steps - 1 && poses <= steps + 3;
}

const angles = new THREE.Euler(),
  spot = new THREE.Vector3(),
  turn = new THREE.Quaternion(),
  next = new THREE.Quaternion();
const round = (value: number) => Math.round(value * 1000) / 1000;

/**
 * Keeps a run as the car's pose at GO and at every STEP of race time after it, for the ghost to drive.
 * Frames rarely end on a STEP, so each pose is placed between the car as the frame found it and as it left it.
 */
export function createReplayRecorder() {
  let poses: number[] = [],
    lastTime = 0;
  const lastSpot = new THREE.Vector3(),
    lastTurn = new THREE.Quaternion();
  const write = (position: THREE.Vector3, quaternion: THREE.Quaternion) => {
    angles.setFromQuaternion(quaternion, "YXZ");
    poses.push(round(position.x), round(position.y), round(position.z), round(angles.y), round(-angles.x), round(-angles.z));
  };
  /** The car was set down somewhere else in an instant: the poses that follow start from there. */
  const jump = (car: THREE.Object3D) => {
    lastSpot.copy(car.position);
    lastTurn.copy(car.quaternion);
  };
  return {
    /** A new run, with the car standing where GO will find it. */
    start(car: THREE.Object3D) {
      // A new list: the one before may be the saved best.
      poses = [];
      lastTime = 0;
      jump(car);
      write(lastSpot, lastTurn);
    },
    jump,
    /** After a frame of the run has moved the car: writes every pose that fell due during it. */
    record(car: THREE.Object3D, time: number) {
      for (let due = STEP * (poses.length / POSE); due <= time; due = STEP * (poses.length / POSE)) {
        const t = (due - lastTime) / (time - lastTime);
        write(spot.lerpVectors(lastSpot, car.position, t), turn.slerpQuaternions(lastTurn, car.quaternion, t));
      }
      jump(car);
      lastTime = time;
    },
    poses: () => poses,
  };
}

/** Stands the ghost where the replay's car was this long after GO. False once the replay has run out. */
export function placeGhost(ghost: THREE.Object3D, replay: number[], time: number) {
  const position = time / STEP,
    index = Math.floor(position),
    a = index * POSE,
    b = a + POSE,
    t = position - index;
  if (b + POSE > replay.length) return false;
  const mix = (k: number) => replay[a + k] + (replay[b + k] - replay[a + k]) * t;
  ghost.position.set(mix(0), mix(1), mix(2));
  // Turn the short way between the two poses, whichever way up the road has the car.
  turn.setFromEuler(angles.set(-replay[a + 4], replay[a + 3], -replay[a + 5], "YXZ"));
  next.setFromEuler(angles.set(-replay[b + 4], replay[b + 3], -replay[b + 5], "YXZ"));
  ghost.quaternion.slerpQuaternions(turn, next, t);
  return true;
}

const reached = new WeakMap<number[], number[]>();
/**
 * A replay that carries on to its run's finish time: poses run out a step early when the finish falls between two,
 * so the car's last motion carries on past the line. Kept per replay, so a replay is extended once.
 */
export function reachFinish(replay: number[], ms: number) {
  const need = Math.floor(ms / 1000 / STEP) + 2;
  if (replay.length / POSE >= need || replay.length < 2 * POSE) return replay;
  const known = reached.get(replay);
  if (known) return known;
  const out = replay.slice();
  while (out.length / POSE < need) {
    const n = out.length;
    for (let k = 0; k < POSE; k++) {
      let change = out[n - POSE + k] - out[n - 2 * POSE + k];
      // Angles turn the short way.
      if (k >= 3) change = Math.atan2(Math.sin(change), Math.cos(change));
      out.push(round(out[n - POSE + k] + change));
    }
  }
  reached.set(replay, out);
  return out;
}

/** The last moment of race time a replay can stand a car at, in seconds: its finish. */
export const replayEnd = (replay: number[]) => Math.max(0, (replay.length / POSE - 2) * STEP);

/** Replays saved before they were timed from GO began one step into the run: the first pose is doubled to stand in for the start line. */
export const fromLateReplay = (poses: number[]) => [...poses.slice(0, POSE), ...poses];