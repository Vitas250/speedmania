import type { BufferGeometry } from "three";
import { CAP_TOP } from "../borders.ts";
import { GROUND_Y } from "../grass.ts";
import { gridSweep } from "../roadSweep.ts";
import { DECK, SKIRT, WALL, type Track } from "../track.ts";

/**
 * A triangle mesh for a Rapier collider: its corners and the corner numbers of each triangle; `drivable` when wheels stand on
 * it; `smooth` when Rapier is to smooth over the seams between its triangles.
 */
export interface Mesh {
  vertices: Float32Array;
  indices: Uint32Array;
  drivable: boolean;
  smooth: boolean;
  /** A raised deck's underside: it stops the car's whole outline, as the road does, but no wheel stands on it. */
  underside?: boolean;
}

/**
 * The side walls' faces are cut into rows (see trackMeshes): two spread over their depth below the road, one `near` (metres)
 * under the road's level and one at `road` above it, under the cap.
 */
const FACE_ROWS = { near: -0.5, road: 0.3 };
/** How many pieces the road's collision mesh has across its width. */
const ACROSS = 16;

const toMesh = (geometry: BufferGeometry, drivable: boolean, smooth = true): Mesh => {
  const indices = new Uint32Array(geometry.getIndex()!.array);
  const mesh = {
    vertices: new Float32Array(geometry.getAttribute("position").array),
    indices,
    drivable,
    smooth,
  };
  geometry.dispose();
  return mesh;
};

/**
 * The solid shapes of a track, built the same way as the track the player sees (gridSweep, the road as built), so they
 * line up with it exactly:
 * - the road surface from wall to wall, ramps included, at the height the car drives on;
 * - each side wall: its face toward the road up to the top of its cap, the cap, and its outer face down to its foot;
 * The walls across the road's two ends are solid blocks with the scenery (scenery.ts).
 */
export function trackMeshes(track: Track): Mesh[] {
  const whole = [{ s0: 0, s1: track.roadEnd }];
  // The road, as one sheet across its full width; on a ramp it is the ramp's surface.
  const road = gridSweep(track, whole, (s) => {
    const W = track.half(s),
      h = track.rampHeight(s);
    // Pieces a metre or so across, not a quarter of the road: where the road twists (round a loop that shifts sideways, into a
    // wall ride), each piece is slightly creased, and wide ones would rock the wheels from side to side as they cross them.
    return [Array.from({ length: ACROSS + 1 }, (_, i) => [-W + (2 * W * i) / ACROSS, h])];
  });
  // The side walls, as the borders are drawn: up the face, across the cap and down the outside to the foot. The face toward the
  // road goes on down below the road too: a wall that ended at the road's surface would leave an edge there, and a car pressed
  // against the wall low down would catch on it and be levered up the wall.
  const under = (s: number) => wallFoot(track, s);
  // The faces are cut into rows near the top (FACE_ROWS): a face in one piece from its foot, metres down, up to the cap was made of
  // triangles a metre long and many metres tall, and Rapier, meeting such a needle at the cap's edge (a car sliding along the
  // wall's top where it starts to lean into a banked turn), took its surface to point back up the road and flung the car.
  const walls = gridSweep(track, whole, (s) => {
    const W = track.half(s),
      low = under(s),
      // As many rows at every station (the sweep needs it), spread between the foot and the road, the last ones close under
      // the cap.
      rows = [low + (FACE_ROWS.near - low) * 0.45, low + (FACE_ROWS.near - low) * 0.8, FACE_ROWS.near, FACE_ROWS.road];
    // Faces only: the tops are walls.ts's (see its TOP).
    const up = [...rows.map((y): [number, number] => [0, y]), [0, CAP_TOP] as [number, number]],
      face = (lat: number, rising: boolean) => {
        const column = [[lat, low] as [number, number], ...up.map(([, y]): [number, number] => [lat, y])];
        return rising ? column : column.reverse();
      };
    return [face(-W - WALL, true), face(-W, false), face(W, true), face(W + WALL, false)];
  });
  // The end walls: a sheet across the road at each end, from below the road to well above the car.
  // The wheels stand on the road; the walls only push the car's body back. A tyre pressed against a wall's face does not
  // climb it.
  // The car's sides meet the side walls' faces in walls.ts, against their true shape; here they are for its body alone (landing
  // on a wall's top, lying against one on its side).
  // The underside, across from one wall's foot to the other's, as the borders draw it: under raised road (a loop, a wall ride,
  // a bridge) the deck's underside; elsewhere deep in the ground. Where the two meet (a bridge's ends, where the road comes
  // down onto its embankment) it closes the embankment's face. The road is solid from below: a car under a loop's falling road
  // or a bridge's end meets it, rather than coming up through the road onto it. Right to left: the triangles face down.
  const underside = gridSweep(
    track,
    whole,
    (s) => {
      const W = track.half(s) + WALL,
        low = wallFoot(track, s);
      return [
        [
          [W, low],
          [0, low],
          [-W, low],
        ],
      ];
    },
    { clamp: true },
  );
  const meshes = [toMesh(road, true), toMesh(walls, false), { ...toMesh(underside, false), underside: true }];
  return meshes;
}

/**
 * How far under the road a side wall's outside comes down at s: on raised road (a loop, a wall ride, the bridge) to the deck's
 * underside, open beneath; elsewhere its skirt goes on down into the ground.
 */
export function wallFoot(track: Track, s: number) {
  const bridge = track.def.bridge;
  return track.special(s) || (bridge !== undefined && s >= bridge.s0 && s <= bridge.s1) ? -DECK : -SKIRT;
}

/** The grass all around the track: its top is the grass the player sees. */
export const GRASS_TOP = GROUND_Y;
