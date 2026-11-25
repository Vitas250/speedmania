import * as THREE from "three";
import { WALL, createFrame, type Track, type TrackPoint } from "./track.ts";
import { STAND_DEPTH, STAND } from "./standStructure.ts";

/** How far the blades stay from the road's walls and from every structure, in metres. */
const GAP = 1;

/** What stands on the ground beside the road: round feet [x, z, radius] and the stands' placements. */
export interface GrassClear {
  discs: Array<[number, number, number]>;
  stands: THREE.Matrix4[];
}

/** The feet of what holds the special road up, beside the walls: the loop towers and the hoops of tunnels and Engine-Off gates. */
function structureFeet(track: Track, discs: GrassClear["discs"]) {
  const point: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 },
    cross = createFrame();
  // As structures.ts places them: four towers 1.6 m square, just outside the loop's walls.
  for (const loop of track.loops) {
    track.at(loop.s0, point);
    for (const quarter of [0.25, 0.75]) {
      track.frame(loop.s0 + loop.around * quarter, cross);
      const out = (quarter < 0.5 ? 1 : -1) * 2.4;
      for (const side of [-1, 1]) {
        const reach = (track.half(loop.s0) + WALL + 0.9) * side;
        discs.push([cross.x + cross.lx * reach + Math.sin(point.heading) * out, cross.z + cross.lz * reach + Math.cos(point.heading) * out, 1.15 + GAP]);
      }
    }
  }
  const hoops: number[] = [];
  const { tunnel } = track.def;
  if (tunnel) for (let s = tunnel.s0; s <= tunnel.s1; s += 16) hoops.push(s);
  for (const zone of track.engineOff) hoops.push(zone.s0, zone.s0 + 6, zone.s1, zone.s1 + 6);
  for (const s of hoops) {
    track.world(s, point);
    const reach = track.half(s) + WALL + 2.4;
    for (const side of [-1, 1]) discs.push([point.x - Math.cos(point.heading) * reach * side, point.z + Math.sin(point.heading) * reach * side, 0.2 + GAP]);
  }
}

/**
 * Where no blade may grow, seen from above: the road to a metre past its walls, its two cut ends, and a metre round
 * every stand, gantry, arch foot and tower. White is bare; the ground beyond the mask's edge is all grass.
 */
export function buildGrassMask(track: Track, clear: GrassClear) {
  const point: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
  // The built road runs from the outside of the start wall (s = 0) to the outside of the end wall.
  const road: Array<[number, number, number]> = [];
  for (let s = 0; s < track.roadEnd + 2; s += 2) {
    const at = Math.min(s, track.roadEnd);
    track.world(at, point);
    road.push([point.x, point.z, track.half(at) + WALL + GAP]);
  }
  // A metre past each cut end.
  const reachOut = (from: [number, number, number], to: [number, number, number]): [number, number, number] => {
    const dx = from[0] - to[0],
      dz = from[1] - to[1],
      length = Math.hypot(dx, dz) || 1;
    return [from[0] + (dx / length) * GAP, from[1] + (dz / length) * GAP, from[2]];
  };
  road.unshift(reachOut(road[0], road[1]));
  road.push(reachOut(road[road.length - 1], road[road.length - 2]));

  const discs = [...clear.discs];
  structureFeet(track, discs);
  // A stand's ground plan in its own frame: from its front panel back past the floodlight mast, along its length.
  const standBack = STAND_DEPTH + 7.5 + GAP,
    standFront = -0.3 - GAP,
    standHalf = STAND.length / 2 + GAP;

  let minX = Infinity,
    minZ = Infinity,
    maxX = -Infinity,
    maxZ = -Infinity;
  const grow = (x: number, z: number, r: number) => {
    minX = Math.min(minX, x - r);
    maxX = Math.max(maxX, x + r);
    minZ = Math.min(minZ, z - r);
    maxZ = Math.max(maxZ, z + r);
  };
  for (const [x, z, r] of road) grow(x, z, r);
  for (const [x, z, r] of discs) grow(x, z, r);
  for (const m of clear.stands) grow(m.elements[12], m.elements[14], standBack + standHalf);
  // A clear border keeps the mask's edge texels empty.
  minX -= 8;
  minZ -= 8;
  maxX += 8;
  maxZ += 8;
  // Half a metre a texel where the course allows, so the gap round the walls stays close to a metre.
  const metres = Math.max(0.5, Math.max(maxX - minX, maxZ - minZ) / 4096);
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil((maxX - minX) / metres);
  canvas.height = Math.ceil((maxZ - minZ) / metres);
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#000";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.setTransform(1 / metres, 0, 0, 1 / metres, -minX / metres, -minZ / metres);
  context.fillStyle = context.strokeStyle = "#fff";
  // The road: square ends, round joins where it bends.
  context.lineCap = "butt";
  for (let k = 1; k < road.length; k++) {
    const [ax, az] = road[k - 1],
      [bx, bz, reach] = road[k];
    context.lineWidth = reach * 2;
    context.beginPath();
    context.moveTo(ax, az);
    context.lineTo(bx, bz);
    context.stroke();
    if (k < road.length - 1) {
      context.beginPath();
      context.arc(bx, bz, reach, 0, Math.PI * 2);
      context.fill();
    }
  }
  for (const [x, z, r] of discs) {
    context.beginPath();
    context.arc(x, z, r, 0, Math.PI * 2);
    context.fill();
  }
  for (const m of clear.stands) {
    const e = m.elements;
    // The stand's own x (back from the road) and z (along it), laid on the ground.
    context.setTransform(e[0] / metres, e[2] / metres, e[8] / metres, e[10] / metres, (e[12] - minX) / metres, (e[14] - minZ) / metres);
    context.fillRect(standFront, -standHalf, standBack - standFront, standHalf * 2);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.generateMipmaps = false;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  return { texture, min: new THREE.Vector2(minX, minZ), size: new THREE.Vector2(canvas.width * metres, canvas.height * metres) };
}