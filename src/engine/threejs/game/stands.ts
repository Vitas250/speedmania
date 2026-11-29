import { HALF_WIDTH, WALL, type Track, type TrackPoint } from "./track.ts";

/**
 * The old grandstands' footprint: the floodlight masts still stand where they stood, behind every other one (the stands and
 * their crowds were taken out).
 */
export const STAND_LENGTH = 54,
  STAND_DEPTH = 14;

export interface StandSite {
  x: number;
  y: number;
  z: number;
  heading: number;
  /** -1 on the left of the road, +1 on the right. */
  side: number;
}

/** A site with its distance set back from the usual line, its outward direction and its direction along the road. */
interface Placed extends StandSite {
  back: number;
  ox: number;
  oz: number;
  ax: number;
  az: number;
}

/**
 * Grandstand positions: both sides of the road every 62 m. A stand is a straight block, so where the road
 * bends into it the stand moves back from the road until its whole length is clear, or is left out.
 */
export function standSites(track: Track, length: number, depth: number): StandSite[] {
  const frame: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
  // The centerline every 2 m, to measure each stand against.
  const count = Math.floor(track.length / 2) + 1;
  const roadX = new Float64Array(count),
    roadZ = new Float64Array(count);
  for (let k = 0; k < count; k++) {
    track.world(k * 2, frame);
    roadX[k] = frame.x;
    roadZ[k] = frame.z;
  }
  // From the centerline to a stand: half the road, the wall and a metre of air.
  const clearance = HALF_WIDTH + WALL + 1;
  // A stand's ground plan runs from its front panel to the floodlight mast behind it.
  const rear = depth + 7.5,
    half = length / 2;

  const clearOfRoad = (site: Placed, s: number) => {
    for (let k = 0; k < count; k++) {
      const dx = roadX[k] - site.x,
        dz = roadZ[k] - site.z;
      // Other parts of the course keep 60 m from the stand's front.
      if (Math.abs(k * 2 - s) >= 140 && Math.hypot(dx, dz) <= 60) return false;
      const out = dx * site.ox + dz * site.oz,
        along = dx * site.ax + dz * site.az;
      const gap = Math.hypot(Math.max(-0.3 - out, 0, out - rear), Math.max(Math.abs(along) - half, 0));
      if (gap < clearance) return false;
    }
    return true;
  };

  const middle = (rear - 0.3) / 2,
    reachOut = (rear + 0.3) / 2 + 0.5,
    reachAlong = half + 0.5;
  /** Whether two stands' ground plans touch, tested along each stand's own two directions. */
  const overlap = (a: Placed, b: Placed) => {
    const dx = b.x + b.ox * middle - a.x - a.ox * middle,
      dz = b.z + b.oz * middle - a.z - a.oz * middle;
    for (const [nx, nz] of [
      [a.ox, a.oz],
      [a.ax, a.az],
      [b.ox, b.oz],
      [b.ax, b.az],
    ]) {
      const reach =
        reachOut * (Math.abs(a.ox * nx + a.oz * nz) + Math.abs(b.ox * nx + b.oz * nz)) +
        reachAlong * (Math.abs(a.ax * nx + a.az * nz) + Math.abs(b.ax * nx + b.az * nz));
      if (Math.abs(dx * nx + dz * nz) > reach) return false;
    }
    return true;
  };

  const placed: Placed[] = [];
  for (let s = 70; s < track.length - 30; s += 62) {
    // No stands beside a loop or a wall ride.
    if ([-40, 0, 40].some((d) => track.special(s + d))) continue;
    for (const side of [-1, 1]) {
      track.world(s, frame);
      const ax = Math.sin(frame.heading),
        az = Math.cos(frame.heading);
      const ox = -az * side,
        oz = ax * side;
      // Try the usual line first, then up to 24 m further from the road.
      for (let back = 0; back <= 24; back += 4) {
        const lat = HALF_WIDTH + 5 + back;
        const site: Placed = {
          x: frame.x + ox * lat,
          y: Math.min(frame.y, 0) - 0.4,
          z: frame.z + oz * lat,
          heading: frame.heading,
          side,
          back,
          ox,
          oz,
          ax,
          az,
        };
        // Stands on the usual line keep their usual spacing; one that is set back must also miss its neighbours.
        if (!clearOfRoad(site, s) || placed.some((other) => (other.back || back) && overlap(other, site))) continue;
        placed.push(site);
        break;
      }
    }
  }
  return placed;
}