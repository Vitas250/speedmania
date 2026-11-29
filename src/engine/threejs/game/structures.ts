import * as THREE from "three";
import { PRIMARY, SECONDARY } from "./palette.ts";
import { DECK, GROUND, WALL, createFrame, type Track, type TrackPoint } from "./track.ts";

const NAVY = 0x16264a,
  // The pier collars' glow: the default colour; the half-hoops', the secondary (palette.ts).
  GLOW = PRIMARY,
  HOOP_GLOW = SECONDARY;

/** Yellow-and-black diagonal stripes, 0.4 m wide on a surface mapped in metres. */
function hazardStripes() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#ffd21e";
  context.fillRect(0, 0, 64, 64);
  context.fillStyle = "#10141c";
  for (let x = -64; x < 128; x += 32) {
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x + 16, 0);
    context.lineTo(x - 48, 64);
    context.lineTo(x - 64, 64);
    context.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1 / 1.6, 1 / 1.6);
  return texture;
}

/** A column standing from the ground up to `top`, `width` square, turned to `heading`. */
export interface Column {
  x: number;
  top: number;
  z: number;
  heading: number;
  width: number;
}
/** A bridge pier's crosshead under the deck: its middle, its turn and lean, and its length across the road. */
export interface Head {
  x: number;
  y: number;
  z: number;
  heading: number;
  tilt: number;
  length: number;
  /** The road block over it, if one stands on it. */
  block: Track["blocks"][number] | undefined;
}
/** A crosshead's height and thickness along the road. */
export const HEAD = { height: 0.9, depth: 2.4 };
/** A half-hoop of light: its radius is the road's half width and the wall and this, and its tube this much of its radius. */
export const HOOP = { out: 2.4, tube: 0.045, drop: 0.4 };

/** Where the special road's supports stand: the bridge's pillars and crossheads, and the towers carrying each loop. */
export function supportSites(track: Track) {
  const columns: Column[] = [],
    heads: Head[] = [];
  const point: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
  /** A column from the ground up to `top`; none where there is less than 2 m under it. */
  const column = (x: number, top: number, z: number, heading: number, width: number) => {
    if (top - GROUND >= 2) columns.push({ x, top, z, heading, width });
  };
  // Bridge: a pair of pillars under the deck, joined by a crosshead.
  for (const s of track.piers) {
    track.world(s, point);
    const block = track.blocks.find((entry) => entry.s0 < s && entry.s1 > s);
    const reach = track.half(s) + WALL - 1.2,
      top = point.y - DECK,
      // A head that is a block stays level and stands up through the deck; any other leans with the deck above it.
      tilt = block ? 0 : point.tanBank;
    for (const side of [-1, 1]) {
      column(point.x - Math.cos(point.heading) * reach * side, top + reach * side * tilt, point.z + Math.sin(point.heading) * reach * side, point.heading, 2);
    }
    heads.push({ x: point.x, y: top - HEAD.height / 2, z: point.z, heading: point.heading, tilt, length: 2 * reach + 2, block });
  }
  // Loop: four towers stand outside the circle and carry it at half height.
  const cross = createFrame();
  for (const loop of track.loops) {
    track.at(loop.s0, point);
    for (const quarter of [0.25, 0.75]) {
      track.frame(loop.s0 + loop.around * quarter, cross);
      const out = (quarter < 0.5 ? 1 : -1) * 2.4;
      for (const side of [-1, 1]) {
        const reach = (track.half(loop.s0) + WALL + 0.9) * side;
        column(cross.x + cross.lx * reach + Math.sin(point.heading) * out, cross.y, cross.z + cross.lz * reach + Math.cos(point.heading) * out, point.heading, 1.6);
      }
    }
  }
  return { columns, heads };
}

/**
 * The half-hoops of light over the road, by distance: the tunnel's every 16 m, alternating the secondary colour and white; and
 * the Engine-Off gates', two red hoops where the power cuts and two in the secondary colour where it returns.
 */
export function hoopSites(track: Track) {
  const hoops: { s: number; look: "glow" | "pale" | "cut" }[] = [];
  const { tunnel } = track.def;
  if (tunnel) {
    let count = 0;
    for (let s = tunnel.s0; s <= tunnel.s1; s += 16) hoops.push({ s, look: count++ % 2 ? "pale" : "glow" });
  }
  for (const zone of track.engineOff) {
    for (const step of [0, 6]) {
      hoops.push({ s: zone.s0 + step, look: "cut" });
      hoops.push({ s: zone.s1 + step, look: "glow" });
    }
  }
  return hoops;
}

/** The bold stadium arches vaulting over the course: a half ring this big round, its tube this thick, its middle this far down. */
export const VAULT = { radius: 74, tube: 2.4, y: -2 };

/**
 * Where the stadium arches stand: the track's own list, or one near the start and one every 640 m, clear of the jumps, loops,
 * wall rides and the tunnel, and one behind the finish.
 */
export function vaultSites(track: Track) {
  if (track.def.vaults) return track.def.vaults;
  const vaults = [track.finishS + 60];
  const { tunnel } = track.def;
  for (let s = 210; s < track.finishS - 200; s += 640) {
    if (track.ramps.some((ramp) => s > ramp.s0 - 60 && s < ramp.s1 + 160)) continue;
    if ([-120, -60, 0, 60, 120].some((d) => track.special(s + d)) || (tunnel && s > tunnel.s0 - 30 && s < tunnel.s1 + 30)) continue;
    vaults.push(s);
  }
  return vaults;
}

/** What holds the special road up: bridge pillars, loop towers and the tunnel's light hoops. */
export function createStructures(track: Track) {
  const group = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: NAVY, roughness: 0.55, metalness: 0.15 });
  const glow = new THREE.MeshStandardMaterial({ color: GLOW, emissive: GLOW, emissiveIntensity: 1.3 }),
    hoopGlow = new THREE.MeshStandardMaterial({ color: HOOP_GLOW, emissive: HOOP_GLOW, emissiveIntensity: 0.9 });
  const box = new THREE.BoxGeometry(1, 1, 1);
  const point: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
  const { columns, heads } = supportSites(track);
  // Each column with a lit collar under its head.
  for (const { x, top, z, heading, width } of columns) {
    const shaft = new THREE.Mesh(box, steel);
    shaft.scale.set(width, top - GROUND, width);
    shaft.position.set(x, (top + GROUND) / 2, z);
    shaft.rotation.y = heading;
    shaft.castShadow = true;
    const collar = new THREE.Mesh(box, glow);
    collar.scale.set(width + 0.12, 0.35, width + 0.12);
    collar.position.set(x, top - 1.2, z);
    collar.rotation.y = heading;
    group.add(shaft, collar);
  }

  let warning: THREE.MeshBasicMaterial | undefined;
  for (const { x, y, z, heading, tilt, length, block } of heads) {
    const head = new THREE.Mesh(box, steel);
    head.scale.set(length, HEAD.height, HEAD.depth);
    head.position.set(x, y, z);
    head.rotation.set(0, heading, -Math.atan(tilt), "YXZ");
    group.add(head);
    if (!block) continue;
    // Hazard stripes on the face a block turns to oncoming cars: the part of the head that stands above the road.
    const top = y + HEAD.height / 2,
      end = length / 2,
      face = new THREE.Shape();
    face.moveTo(DECK / block.rise, 0);
    face.lineTo(end, 0);
    face.lineTo(end, -0.9);
    face.lineTo(Math.min((DECK + 0.9) / block.rise, end), -0.9);
    face.closePath();
    const plate = new THREE.Mesh(new THREE.ShapeGeometry(face), (warning ??= new THREE.MeshBasicMaterial({ map: hazardStripes(), side: THREE.DoubleSide })));
    plate.position.set(x - Math.sin(heading) * 1.23, top, z - Math.cos(heading) * 1.23);
    // The face is drawn outward from the centerline: turned about, that is the road's right.
    plate.rotation.y = heading + (block.side > 0 ? Math.PI : 0);
    group.add(plate);
  }

  // The half-hoops of light over the road.
  const tube = new THREE.TorusGeometry(1, HOOP.tube, 8, 40, Math.PI);
  const looks = {
    glow: hoopGlow,
    pale: new THREE.MeshStandardMaterial({ color: 0xf2f5fa, emissive: 0xdfeaff, emissiveIntensity: 1.1 }),
    cut: new THREE.MeshStandardMaterial({ color: 0xff3b30, emissive: 0xff2a20, emissiveIntensity: 1.6 }),
  };
  for (const { s, look } of hoopSites(track)) {
    track.world(s, point);
    const mesh = new THREE.Mesh(tube, looks[look]);
    mesh.scale.setScalar(track.half(s) + WALL + HOOP.out);
    mesh.position.set(point.x, point.y - HOOP.drop, point.z);
    mesh.rotation.y = point.heading;
    group.add(mesh);
  }
  return group;
}