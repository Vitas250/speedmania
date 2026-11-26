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

/** How many pieces the road's collision mesh has across its width. */
const ACROSS = 16;
/** How high the walls across the two ends of the road stand, in metres. */
const END_WALL_HIGH = 3;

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
 * - the walls across the two ends of the road.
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
  const walls = gridSweep(track, whole, (s) => {
    const W = track.half(s),
      low = under(s);
    return [
      [
        [-W - WALL, low],
        [-W - WALL, CAP_TOP],
        [-W, CAP_TOP],
        [-W, low],
      ],
      [
        [W, low],
        [W, CAP_TOP],
        [W + WALL, CAP_TOP],
        [W + WALL, low],
      ],
    ];
  });
  // The end walls: a sheet across the road at each end, from below the road to well above the car.
  const ends = gridSweep(
    track,
    [
      { s0: track.startWall - 0.02, s1: track.startWall },
      { s0: track.endWall, s1: track.endWall + 0.02 },
    ],
    (s) => {
      const W = track.half(s) + WALL;
      return [
        [
          [-W, -1],
          [-W, END_WALL_HIGH],
        ],
        [
          [-W, END_WALL_HIGH],
          [W, END_WALL_HIGH],
        ],
        [
          [W, END_WALL_HIGH],
          [W, -1],
        ],
      ];
    },
    { clamp: true },
  );
  // The wheels stand on the road; the walls only push the car's body back. A tyre pressed against a wall's face does not
  // climb it.
  // The car's sides meet the side walls' faces in walls.ts, against their true shape; here they are for its body alone (landing
  // on a wall's top, lying against one on its side).
  // Under raised road (a loop, a wall ride, a bridge), its deck's underside, facing down: the road is solid from below too. A car
  // under a loop's rising road meets the deck's underside, rather than coming up through the road onto it.
  const raised: { s0: number; s1: number }[] = [];
  let from = -1;
  const lifted = (s: number) => wallFoot(track, s) === -DECK;
  for (let s = 0; s <= track.roadEnd; s += 1) {
    if (lifted(s) && from < 0) from = Math.max(0, s - 1);
    if (!lifted(s) && from >= 0) {
      raised.push({ s0: from, s1: s });
      from = -1;
    }
  }
  if (from >= 0) raised.push({ s0: from, s1: track.roadEnd });
  const meshes = [toMesh(road, true), toMesh(walls, false), toMesh(ends, false)];
  if (raised.length) {
    const underside = gridSweep(
      track,
      raised,
      (s) => {
        const W = track.half(s) + WALL;
        // Right to left: the triangles face down.
        return [
          [
            [W, -DECK],
            [0, -DECK],
            [-W, -DECK],
          ],
        ];
      },
      { clamp: true },
    );
    meshes.push({ ...toMesh(underside, false), underside: true });
  }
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
