import * as THREE from "three";
import { WHEEL_RADIUS, buildCar, createCarMaterials } from "./car.ts";
import type { Pose, RivalCars, RoomPlayer } from "./room.ts";
import type { WheelGeometry } from "./wheel.ts";
import { EYE_CLEAR, createNameTag, type NameTag } from "./nameTag.ts";

/** A rival is drawn this far behind the newest word of it, so a pose stands on each side of the moment drawn and the car moves smoothly between them. */
const DELAY_MS = 150;
/** Further than this from where it should be, the moment drawn jumps there in one go. */
const SNAP_MS = 400;
/** With no newer pose to hand, a car carries on along its last two for this long. */
const COAST_MS = 100;
/** Poses kept per car: about a second of driving. */
const KEPT = 16;
/** A rival standing in the player's own car, as on the start line, would flicker through it: it stays hidden, as the ghost does. */
const CAR_CLEAR = 0.2;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

interface Rival {
  car: ReturnType<typeof buildCar>;
  livery: ReturnType<typeof createCarMaterials>;
  label: NameTag;
  username: string;
  /** The car's latest poses, oldest first. */
  poses: Pose[];
  /** When the newest pose came, on the page's clock. */
  heardAt: number;
  /** The moment being drawn, on the sender's clock. */
  clock: number | null;
  /** How far the wheels have turned, in radians. */
  turned: number;
}

/**
 * The other players in the track's online race: each a car in its player's colours with their username above it.
 * The cars are shown where their players drive them and pass through the player's own.
 */
export function createRivals(scene: THREE.Scene, envMap: THREE.Texture, wheelGeometry: WheelGeometry) {
  const racing = new Map<number, Rival>();
  // Cars of players who left wait here for the next to join, so none is built twice.
  const spare: Rival[] = [];
  const from = new THREE.Vector3(),
    to = new THREE.Vector3(),
    turn = new THREE.Quaternion(),
    next = new THREE.Quaternion();

  function build(): Rival {
    const livery = createCarMaterials("#1f5fd6", "#ffffff", envMap);
    const car = buildCar(livery.materials, wheelGeometry);
    const label = createNameTag();
    car.group.add(label.sprite);
    car.group.visible = false;
    scene.add(car.group);
    return { car, livery, label, username: "", poses: [], heardAt: 0, clock: null, turned: 0 };
  }

  // When set, only these seats' cars show: a Rounds round's racers, not those watching it.
  let shownSeats: Set<number> | null = null;

  return {
    only(seats: Set<number> | null) {
      shownSeats = seats;
    },
    /** A rival's car while it is on the road, for a spectator's camera to follow. */
    follow(seat: number) {
      const rival = racing.get(seat);
      return rival && rival.poses.length && (!shownSeats || shownSeats.has(seat)) ? rival.car.group : null;
    },
    set(players: RoomPlayer[]) {
      const seats = new Set(players.map((player) => player.seat));
      for (const [seat, rival] of racing) {
        if (seats.has(seat)) continue;
        racing.delete(seat);
        rival.car.group.visible = false;
        spare.push(rival);
      }
      for (const { seat, username, paint, accent } of players) {
        let rival = racing.get(seat);
        if (!rival) {
          rival = spare.pop() ?? build();
          rival.poses = [];
          rival.clock = null;
          racing.set(seat, rival);
        }
        rival.livery.setPaint(paint);
        rival.livery.setAccent(accent);
        if (rival.username !== username) rival.label.write((rival.username = username));
      }
    },
    pose(seat: number, pose: Pose) {
      const rival = racing.get(seat);
      if (!rival || pose.length !== 10) return;
      const newest = rival.poses[rival.poses.length - 1];
      // A clock that ran backwards is a new start: what came before is dropped.
      if (newest && pose[0] <= newest[0]) {
        rival.poses = [];
        rival.clock = null;
      }
      rival.poses.push(pose);
      if (rival.poses.length > KEPT) rival.poses.shift();
      rival.heardAt = performance.now();
      rival.livery.setSpeed(Math.abs(pose[9]) * 3.6);
    },
    /** Each frame of the race: stands every rival where it was a moment ago. `eye` is the camera and `own` the player's car. */
    update(dt: number, eye: THREE.Vector3, own: THREE.Vector3) {
      const now = performance.now();
      for (const [seat, rival] of racing) {
        const { poses, car, label } = rival;
        const last = poses.length - 1;
        if (last < 0 || (shownSeats && !shownSeats.has(seat))) {
          car.group.visible = false;
          continue;
        }
        // The moment drawn runs with the frame and is nudged towards where it should be; too far out, it jumps there.
        const due = poses[last][0] - DELAY_MS + (now - rival.heardAt);
        const ran = rival.clock === null ? due : rival.clock + dt * 1000;
        const clock = (rival.clock = Math.abs(due - ran) > SNAP_MS ? due : ran + (due - ran) * Math.min(1, dt * 4));
        // The two poses the moment falls between; past the newest, the last two carry the car on a little.
        let k = last;
        while (k > 1 && poses[k - 1][0] > clock) k--;
        const a = poses[Math.max(k - 1, 0)],
          b = poses[k],
          span = b[0] - a[0];
        from.set(a[1], a[2], a[3]);
        to.set(b[1], b[2], b[3]);
        let t = span > 0 ? clamp((clock - a[0]) / span, 0, 1 + COAST_MS / span) : 1;
        // A respawn or a restart moves a car in an instant: it is shown before, then after, never sliding between.
        if (from.distanceTo(to) > 8 + 2.5 * Math.max(Math.abs(a[9]), Math.abs(b[9])) * (span / 1000)) t = t < 1 ? 0 : 1;
        car.group.position.lerpVectors(from, to, t);
        car.group.quaternion.slerpQuaternions(turn.set(a[4], a[5], a[6], a[7]).normalize(), next.set(b[4], b[5], b[6], b[7]).normalize(), Math.min(t, 1));
        const part = Math.min(t, 1),
          speed = a[9] + (b[9] - a[9]) * part;
        rival.turned += (speed * dt) / WHEEL_RADIUS;
        car.roll(rival.turned, speed, a[8] + (b[8] - a[8]) * part);
        const away = car.group.position.distanceTo(eye);
        car.group.visible = away > EYE_CLEAR && car.group.position.distanceToSquared(own) > CAR_CLEAR ** 2;
        // The name grows with distance, so it reads the same near and far.
        label.fit(away);
      }
    },
    /** Facts for preview checks. */
    debug: () =>
      [...racing].map(([seat, rival]) => ({
        seat,
        username: rival.username,
        visible: rival.car.group.visible,
        poses: rival.poses.length,
        at: rival.car.group.position.toArray().map(Math.round),
      })),
  } satisfies RivalCars & Record<string, unknown>;
}