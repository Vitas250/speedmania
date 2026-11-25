import * as THREE from "three";
import { DECK, GROUND, WALL, createFrame, type Track, type TrackPoint } from "./track.ts";

const NAVY = 0x16264a,
  EMERALD = 0x00a36c;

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

/** What holds the special road up: bridge pillars, loop towers and the tunnel's light hoops. */
export function createStructures(track: Track) {
  const group = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: NAVY, roughness: 0.55, metalness: 0.15 });
  const glow = new THREE.MeshStandardMaterial({ color: EMERALD, emissive: EMERALD, emissiveIntensity: 1.3 });
  const box = new THREE.BoxGeometry(1, 1, 1);
  const point: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
  /** A column from the ground up to `top`, with a lit collar under its head. */
  const column = (x: number, top: number, z: number, heading: number, width: number) => {
    if (top - GROUND < 2) return;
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
  };

  // Bridge: a pair of pillars under the deck, joined by a crosshead.
  const { tunnel } = track.def;
  let warning: THREE.MeshBasicMaterial | undefined;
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
    const head = new THREE.Mesh(box, steel);
    head.scale.set(2 * reach + 2, 0.9, 2.4);
    head.position.set(point.x, top - 0.45, point.z);
    head.rotation.set(0, point.heading, -Math.atan(tilt), "YXZ");
    group.add(head);
    if (!block) continue;
    // Hazard stripes on the face a block turns to oncoming cars: the part of the head that stands above the road.
    const end = reach + 1,
      face = new THREE.Shape();
    face.moveTo(DECK / block.rise, 0);
    face.lineTo(end, 0);
    face.lineTo(end, -0.9);
    face.lineTo(Math.min((DECK + 0.9) / block.rise, end), -0.9);
    face.closePath();
    const plate = new THREE.Mesh(new THREE.ShapeGeometry(face), (warning ??= new THREE.MeshBasicMaterial({ map: hazardStripes(), side: THREE.DoubleSide })));
    plate.position.set(point.x - Math.sin(point.heading) * 1.23, top, point.z - Math.cos(point.heading) * 1.23);
    // The face is drawn outward from the centerline: turned about, that is the road's right.
    plate.rotation.y = point.heading + (block.side > 0 ? Math.PI : 0);
    group.add(plate);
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

  /** A half-hoop of light over the road at distance s. */
  let hoop: THREE.TorusGeometry | undefined;
  const ring = (s: number, material: THREE.Material) => {
    track.world(s, point);
    const mesh = new THREE.Mesh((hoop ??= new THREE.TorusGeometry(1, 0.045, 8, 40, Math.PI)), material);
    mesh.scale.setScalar(track.half(s) + WALL + 2.4);
    mesh.position.set(point.x, point.y - 0.4, point.z);
    mesh.rotation.y = point.heading;
    group.add(mesh);
  };

  // Tunnel: hoops every 16 m, alternating emerald and white.
  if (tunnel) {
    const pale = new THREE.MeshStandardMaterial({ color: 0xf2f5fa, emissive: 0xdfeaff, emissiveIntensity: 1.1 });
    let count = 0;
    for (let s = tunnel.s0; s <= tunnel.s1; s += 16) ring(s, count++ % 2 ? pale : glow);
  }

  // Engine-Off: a red gate of two hoops where the power cuts, an emerald one where it returns.
  if (track.engineOff.length) {
    const cut = new THREE.MeshStandardMaterial({ color: 0xff3b30, emissive: 0xff2a20, emissiveIntensity: 1.6 });
    for (const zone of track.engineOff) {
      for (const step of [0, 6]) {
        ring(zone.s0 + step, cut);
        ring(zone.s1 + step, glow);
      }
    }
  }
  return group;
}