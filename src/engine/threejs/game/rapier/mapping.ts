import * as THREE from "three";
import { WALL, createFrame, type Track, type TrackPoint } from "../track.ts";

/**
 * The game lays every track out unrolled, as flat road, and draws loops and wall rides bent into shape from it (see track.ts):
 * the car's body, the camera, the checkpoints and the rest of the game work in that unrolled course. Rapier drives the car on the
 * road as built. These two turn one into the other: a pose in the built world into the unrolled course, and back.
 */

const cross = createFrame(),
  centre: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 },
  shifted = new THREE.Vector3(),
  basis = new THREE.Matrix4(),
  turn = new THREE.Quaternion(),
  unwind = new THREE.Quaternion(),
  upward = new THREE.Vector3(0, 1, 0);

/** Where along the course a built-world point is: the distance whose cross-section it lies in, found near `hint`. */
function sectionOf(track: Track, x: number, y: number, z: number, hint: number) {
  // How far the point stands ahead of the cross-section at s, along the road there.
  const ahead = (s: number) => {
    track.frame(s, cross);
    return (x - cross.x) * cross.fx + (y - cross.y) * cross.fy + (z - cross.z) * cross.fz;
  };
  const top = track.roadEnd;
  let s = Math.min(top, Math.max(0, hint));
  // A few steps of moving the section onto the point: on a loop the road turns, so it takes more than one.
  for (let i = 0; i < 6; i++) {
    const step = ahead(s);
    s = Math.min(top, Math.max(0, s + Math.max(-20, Math.min(20, step))));
    if (Math.abs(step) < 1e-3) break;
  }
  return s;
}

/** The rotation that stands the unrolled course's frame at s on the road as built there (see standOnTrack in sim.ts). */
function builtTurn(track: Track, s: number, out: THREE.Quaternion) {
  track.frame(s, cross);
  track.at(s, centre);
  basis.set(cross.lx, cross.ux, cross.fx, 0, cross.ly, cross.uy, cross.fy, 0, cross.lz, cross.uz, cross.fz, 0, 0, 0, 0, 1);
  return out.setFromRotationMatrix(basis).multiply(unwind.setFromAxisAngle(upward, -centre.heading));
}

export interface Unrolled {
  s: number;
  lat: number;
  /** The point on the unrolled course; when `free`, the point as it is in the built world. */
  x: number;
  y: number;
  z: number;
  /**
   * Off the road where the road is bent into a loop or up onto a wall (on the grass beside a loop, or under a wall ride): no
   * point of the unrolled course stands for it, so the point is kept as it is in the world, with `s` and `lat` as near as the
   * flat course gives them.
   */
  free: boolean;
  /**
   * Off a loop's or wall ride's road but in its cross-section (beside it, under it): where it is across that section and how
   * far off its road, as the section's own frame reads it; NaN elsewhere. For a free point, the only reading near those walls.
   */
  sectionS: number;
  sectionLat: number;
  sectionAbove: number;
}

/** Within this far above a loop's or wall ride's road (plus a car's height), a point is on it; a free point within NEAR_BACK. */
const NEAR = 3,
  NEAR_BACK = 1.5;

/** How the plain road is moved from its unrolled place where it is built, at s off loops and wall rides. */
const shiftOf = (track: Track, s: number, out: { x: number; z: number }) => {
  track.place(s, 0, 0, shifted);
  track.at(s, centre);
  out.x = shifted.x - centre.x;
  out.z = shifted.z - centre.z;
  return out;
};
const shift = { x: 0, z: 0 },
  tried = { x: 0, z: 0 };

/**
 * Takes a point of the built world back onto the unrolled course, near `hint` (its distance along the course a moment ago).
 * `wasFree`: the point was free a moment ago, so it must come closer to the road to be on it again.
 */
export function unroll(track: Track, x: number, y: number, z: number, hint: number, out: Unrolled, wasFree = false): Unrolled {
  out.free = false;
  out.sectionS = out.sectionLat = out.sectionAbove = NaN;
  if (!track.warped) {
    const spot = track.locate(x, z, hint);
    return Object.assign(out, { s: spot.s, lat: spot.lat, x, y, z });
  }
  const s = sectionOf(track, x, y, z, hint);
  if (track.special(s)) {
    // A loop or a wall ride: across the cross-section and up off its road, laid back flat.
    track.frame(s, cross);
    track.at(s, centre);
    const dx = x - cross.x,
      dy = y - cross.y,
      dz = z - cross.z;
    const lat = -(dx * cross.lx + dy * cross.ly + dz * cross.lz),
      above = dx * cross.ux + dy * cross.uy + dz * cross.uz,
      near = wasFree ? NEAR_BACK : NEAR;
    out.sectionS = s;
    out.sectionLat = lat;
    out.sectionAbove = above;
    // On the road between its walls, or flying close over it; past the walls is the grass.
    if (Math.abs(above) < near + 1.5 && Math.abs(lat) < track.half(s) + WALL) {
      return Object.assign(out, {
        s,
        lat,
        x: centre.x - Math.cos(centre.heading) * lat,
        y: centre.y + above,
        z: centre.z + Math.sin(centre.heading) * lat,
      });
    }
  }
  // Plain road, moved along by the loops behind it: moved back. Which loops are behind it is not known for a point off the road,
  // so each way the road is moved near here is tried, and the one that puts the point beside the road moved that way is it.
  let first: { s: number; lat: number } | null = null;
  for (let at = hint - 400; at <= hint + 400; at += 40) {
    const probe = Math.min(track.roadEnd, Math.max(0, at));
    if (track.special(probe)) continue;
    shiftOf(track, probe, tried);
    const spot = track.locate(x - tried.x, z - tried.z, hint);
    first ??= { s: spot.s, lat: spot.lat };
    if (track.special(spot.s)) continue;
    shiftOf(track, spot.s, shift);
    if (Math.abs(shift.x - tried.x) + Math.abs(shift.z - tried.z) > 0.01) continue;
    return Object.assign(out, { s: spot.s, lat: spot.lat, x: x - tried.x, y, z: z - tried.z });
  }
  // Off the road beside a loop or under a wall ride.
  const spot = first ?? { s: hint, lat: 0 };
  return Object.assign(out, { s: spot.s, lat: spot.lat, x, y, z, free: true });
}

/** Turns a rotation in the built world at s into the rotation on the unrolled course (the identity off loops and wall rides). */
export function unrollTurn(track: Track, s: number, built: THREE.Quaternion, out: THREE.Quaternion) {
  if (!track.special(s)) return out.copy(built);
  return out.copy(built).premultiply(builtTurn(track, s, turn).invert());
}

/** Turns a rotation on the unrolled course at s into the rotation in the built world. */
export function buildTurn(track: Track, s: number, unrolled: THREE.Quaternion, out: THREE.Quaternion) {
  if (!track.special(s)) return out.copy(unrolled);
  // Premultiplied, so `out` may be `unrolled` itself.
  return out.copy(unrolled).premultiply(builtTurn(track, s, turn));
}

/** Puts a point of the unrolled course in the built world. */
export function build(track: Track, x: number, y: number, z: number, hint: number, out: THREE.Vector3) {
  if (!track.warped) return out.set(x, y, z);
  track.lift(x, y, z, hint, out);
  return out;
}
