import * as THREE from "three";
import { gateBlocks, gateSites } from "../gateShape.ts";
import { ROOF_SIZE, STAND, STAND_DEPTH, STAND_TOP, roofFrame, stepTop } from "../standStructure.ts";
import { standSites } from "../stands.ts";
import { GROUND_Y } from "../grass.ts";
import { HEAD, HOOP, VAULT, hoopSites, supportSites, vaultSites } from "../structures.ts";
import { CAP_TOP } from "../borders.ts";
import { GROUND, SKIRT, WALL, type Track, type TrackPoint } from "../track.ts";

/**
 * The solid things round the course, for the car to meet as it meets the road: the walls across the road's two ends, the
 * start, checkpoint and finish arches (their feet, legs, piers and band), the bridge's pillars and crossheads, the loops'
 * towers, the half-hoops of light, the stadium arches and the stands with their floodlight masts. Each is placed where the scenery draws it (scenery.ts, structures.ts,
 * grandstands.ts), from the same placement code, as boxes and as round tubes laid end to end.
 */

/** A box: its middle, its half sizes along its own axes, and its turn. */
export interface SolidBox {
  kind: "box";
  at: THREE.Vector3;
  half: THREE.Vector3;
  turn: THREE.Quaternion;
}
/** A round tube from `a` to `b`, rounded at its ends. */
export interface SolidTube {
  kind: "tube";
  a: THREE.Vector3;
  b: THREE.Vector3;
  radius: number;
}
export type Solid = SolidBox | SolidTube;

/** Where the floodlight mast stands behind its stand, in the stand's frame, and how thick and tall it is (floodlights.ts). */
const MAST = { x: 6, radius: 0.5, height: 40 };
/** Pieces of a half-hoop and of a stadium arch, end to end. */
const HOOP_PIECES = 16,
  VAULT_PIECES = 32;

export function scenerySolids(track: Track): Solid[] {
  const solids: Solid[] = [];
  const point: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
  const place = new THREE.Matrix4(),
    piece = new THREE.Matrix4(),
    spin = new THREE.Quaternion(),
    tilt = new THREE.Euler(),
    spot = new THREE.Vector3();
  /** A box in a frame `frame` (seated at a point, turned about y): its middle and turn in that frame. */
  const box = (frame: THREE.Matrix4, x: number, y: number, z: number, hx: number, hy: number, hz: number, turn = spin.identity()) => {
    piece.compose(new THREE.Vector3(x, y, z), turn, new THREE.Vector3(1, 1, 1)).premultiply(frame);
    const at = new THREE.Vector3(),
      rotation = new THREE.Quaternion();
    piece.decompose(at, rotation, new THREE.Vector3());
    solids.push({ kind: "box", at, half: new THREE.Vector3(hx, hy, hz), turn: rotation });
  };
  /** A frame seated at (x, y, z), turned by `heading` about y, as the scenery seats its pieces. */
  const seat = (x: number, y: number, z: number, heading: number) =>
    place.compose(new THREE.Vector3(x, y, z), spin.setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading), new THREE.Vector3(1, 1, 1));
  /** A half ring in a frame's x-y plane, `radius` round and `tube` thick, as round tubes end to end. */
  const halfRing = (frame: THREE.Matrix4, radius: number, tube: number, pieces: number) => {
    for (let k = 0; k < pieces; k++) {
      const a0 = (Math.PI * k) / pieces,
        a1 = (Math.PI * (k + 1)) / pieces;
      solids.push({
        kind: "tube",
        a: new THREE.Vector3(radius * Math.cos(a0), radius * Math.sin(a0), 0).applyMatrix4(frame),
        b: new THREE.Vector3(radius * Math.cos(a1), radius * Math.sin(a1), 0).applyMatrix4(frame),
        radius: tube,
      });
    }
  };

  // The walls across the road's two ends (endWalls.ts): a block from the face the car meets to where the road stops, as
  // wide as the road and its side walls, from deep in the ground up to the top of the walls' caps.
  for (const [inner, outer] of [
    [track.startWall, 0],
    [track.endWall, track.roadEnd],
  ]) {
    const middle = (inner + outer) / 2;
    track.world(middle, point);
    track.place(middle, 0, (CAP_TOP - SKIRT) / 2, spot);
    const frame = seat(spot.x, spot.y, spot.z, point.heading).clone();
    box(frame, 0, 0, 0, track.half(inner) + WALL, (CAP_TOP + SKIRT) / 2, Math.abs(inner - outer) / 2);
  }

  // The arches over the start, each checkpoint and the finish.
  const sites = gateSites(track);
  for (const s of [sites.start, sites.finish, ...sites.checkpoints]) {
    track.world(s, point);
    const frame = seat(point.x, point.y, point.z, point.heading).clone();
    for (const b of gateBlocks(track.half(s), point.y - GROUND_Y))
      box(frame, b.x, b.y, b.z, b.hx, b.hy, b.hz, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), b.turn));
  }

  // The bridge's pillars and crossheads, and the loops' towers.
  const { columns, heads } = supportSites(track);
  for (const c of columns) {
    const frame = seat(c.x, (c.top + GROUND) / 2, c.z, c.heading).clone();
    box(frame, 0, 0, 0, c.width / 2, (c.top - GROUND) / 2, c.width / 2);
  }
  for (const h of heads) {
    place.makeTranslation(h.x, h.y, h.z);
    box(place.clone(), 0, 0, 0, h.length / 2, HEAD.height / 2, HEAD.depth / 2, new THREE.Quaternion().setFromEuler(tilt.set(0, h.heading, -Math.atan(h.tilt), "YXZ")));
  }

  // The half-hoops of light over the road, standing on the grass outside the walls.
  for (const { s } of hoopSites(track)) {
    track.world(s, point);
    const radius = track.half(s) + WALL + HOOP.out;
    halfRing(seat(point.x, point.y - HOOP.drop, point.z, point.heading).clone(), radius, radius * HOOP.tube, HOOP_PIECES);
  }

  // The stadium arches vaulting over the course.
  for (const s of vaultSites(track)) {
    track.world(s, point);
    halfRing(seat(point.x, VAULT.y, point.z, point.heading).clone(), VAULT.radius, VAULT.tube, VAULT_PIECES);
  }

  // The stands, a step of terrace each from its front up to its back, and the masts behind every other one. In a stand's own
  // frame x runs back from its front, y up and z along it.
  standSites(track, STAND.length, STAND_DEPTH).forEach((site, i) => {
    const frame = seat(site.x, site.y, site.z, site.heading + (site.side > 0 ? Math.PI : 0)).clone();
    // Side by side, not one inside another: a box's top hidden inside the next would catch a car sliding over the steps.
    for (let tier = 0; tier < STAND.tiers; tier++) {
      const x0 = tier === 0 ? -0.3 : tier * STAND.stepDepth,
        x1 = (tier + 1) * STAND.stepDepth,
        y1 = stepTop(tier);
      box(frame, (x0 + x1) / 2, y1 / 2, 0, (x1 - x0) / 2, y1 / 2, STAND.length / 2);
    }
    // Its back wall, and its roof, tilted up toward the back over the terraces (standStructure.ts): a car flying over the stands
    // lands on the roof rather than falling through it.
    box(frame, STAND_DEPTH + 0.4, (STAND_TOP + 6) / 2, 0, 0.4, (STAND_TOP + 6) / 2, STAND.length / 2);
    box(frame.clone().multiply(roofFrame()), 0, 0, 0, ROOF_SIZE[0] / 2, ROOF_SIZE[1] / 2, ROOF_SIZE[2] / 2);
    if (i % 2 === 0) {
      const foot = new THREE.Vector3(STAND_DEPTH + MAST.x, 0, 0).applyMatrix4(frame);
      solids.push({ kind: "tube", a: foot, b: foot.clone().setY(foot.y + MAST.height), radius: MAST.radius });
    }
  });
  return solids;
}
