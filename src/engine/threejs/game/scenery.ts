import * as THREE from "three";
import { type SkyName, type Track, type TrackPoint } from "./track.ts";
import { createGateKit, type GateKind } from "./gates.ts";
import type { Quality } from "./storage.ts";
import { createStands } from "./grandstands.ts";
import { createClouds, type CloudLook } from "./clouds.ts";
import { createStars } from "./stars.ts";
import { createBirds } from "./birds.ts";
import { GRASS_SHADE, createGrassGroundMaterial } from "./grassTexture.ts";
import { GROUND_Y } from "./grass.ts";
import type { GrassClear } from "./grassMask.ts";

/** Time of day: the sky dome, its sun and clouds, and the light and haze they cast on the course. */
export interface Sky {
  stops: Array<[number, string]>;
  sun: { color: number; radius: number; position: [number, number, number] };
  clouds: CloudLook;
  fog: number;
  /** Hemisphere fill: sky colour, ground colour, intensity. */
  fill: [number, number, number];
  light: { color: number; intensity: number; direction: [number, number, number] };
  ground: number;
  /** Stars scattered over the dome; night only. */
  stars?: number;
}

export const SKIES: Record<SkyName, Sky> = {
  sunset: {
    stops: [
      [0, "#27357a"],
      [0.3, "#7a5a9c"],
      [0.42, "#e58a7c"],
      [0.5, "#ffc27a"],
      [0.56, "#c98a7e"],
      [1, "#3a3550"],
    ],
    sun: { color: 0xfff0c0, radius: 110, position: [-1250, 150, 1900] },
    clouds: { coverage: 0.34, light: [0xffb050, 2.2], top: [0xf0a070, 0.8], bottom: [0x4a2c40, 0.9], haze: 0xeaa080, glow: [0xffb070, 0.45] },
    fog: 0xeaa080,
    fill: [0xffd2b0, 0x4c5c8c, 1.7],
    light: { color: 0xffd9a8, intensity: 2.6, direction: [-0.5, 0.42, 0.75] },
    ground: 0x35506a,
  },
  midday: {
    stops: [
      [0, "#1c5fc4"],
      [0.3, "#3f8de0"],
      [0.44, "#8cc4f4"],
      [0.5, "#d3ecfd"],
      [0.56, "#a9cbe2"],
      [1, "#55708a"],
    ],
    sun: { color: 0xffffff, radius: 80, position: [-600, 2100, 1100] },
    clouds: { coverage: 0.36, light: [0xffffff, 1], top: [0xf4f8ff, 0.95], bottom: [0x9aa8c0, 0.85], haze: 0xd6eaf8, glow: [0xffffff, 0.1] },
    fog: 0xd6eaf8,
    fill: [0xe2efff, 0x66798c, 1.5],
    light: { color: 0xfffaf0, intensity: 3, direction: [-0.3, 0.9, 0.4] },
    ground: 0x3e6f72,
  },
  afternoon: {
    stops: [
      [0, "#2a5fb4"],
      [0.3, "#6a9fda"],
      [0.44, "#f2d9a8"],
      [0.5, "#ffe6b0"],
      [0.56, "#d4b58c"],
      [1, "#5c5a58"],
    ],
    sun: { color: 0xfff3cf, radius: 100, position: [-1500, 800, 1500] },
    clouds: { coverage: 0.38, light: [0xfff0c8, 0.9], top: [0xfff2e0, 0.9], bottom: [0xa09aa8, 0.8], haze: 0xdde2e2, glow: [0xfff0c8, 0.25] },
    fog: 0xdde2e2,
    fill: [0xffe8c4, 0x5a6a7c, 1.6],
    light: { color: 0xffe2b0, intensity: 2.8, direction: [-0.6, 0.62, 0.5] },
    ground: 0x45695e,
  },
  dusk: {
    stops: [
      [0, "#0b1030"],
      [0.3, "#2b235e"],
      [0.43, "#8a3d78"],
      [0.5, "#ff7a45"],
      [0.55, "#7a3a5c"],
      [1, "#1c1a30"],
    ],
    sun: { color: 0xff9a5a, radius: 100, position: [-1500, 60, 1800] },
    clouds: { coverage: 0.34, light: [0xff8a48, 1.8], top: [0xd07858, 0.6], bottom: [0x2e2034, 0.9], haze: 0x6c5c8e, glow: [0xff7a45, 0.45] },
    fog: 0x6c5c8e,
    fill: [0xb9a6e8, 0x3a3358, 1.55],
    light: { color: 0xff9c66, intensity: 2.2, direction: [-0.55, 0.3, 0.78] },
    ground: 0x2f3050,
  },
  // Night: a moon and stars overhead, and the cool white of the floodlights on the course.
  night: {
    stops: [
      [0, "#02040c"],
      [0.3, "#060d24"],
      [0.44, "#0e1c44"],
      [0.5, "#1a2f66"],
      [0.56, "#0c1630"],
      [1, "#04060e"],
    ],
    sun: { color: 0xe6eeff, radius: 60, position: [-1100, 1250, 1700] },
    clouds: { coverage: 0.25, light: [0xc8d6ff, 0.35], top: [0x5a6684, 0.4], bottom: [0x1c2234, 0.7], haze: 0x1a2236, glow: [0x9fb4e8, 0.18] },
    fog: 0x1a2236,
    fill: [0x7f9be0, 0x1a2238, 1],
    light: { color: 0xeaf1ff, intensity: 2.5, direction: [-0.35, 0.85, 0.4] },
    ground: 0x16203a,
    stars: 2000,
  },
};

/** The race fog's density: 1 - exp(-(d * density)^2) of the haze at d metres. */
export const FOG_DENSITY = 0.00203;
const fogHex = (hex: number) => `#${hex.toString(16).padStart(6, "0")}`;

const EMERALD = 0x00a36c;
const point = (): TrackPoint => ({ x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 });

export function gradientTexture(stops: Array<[number, string]>, height = 256) {
  const canvas = document.createElement("canvas");
  canvas.width = 4;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  const gradient = context.createLinearGradient(0, 0, 0, height);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  context.fillStyle = gradient;
  context.fillRect(0, 0, 4, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createSky(sky: Sky) {
  const group = new THREE.Group();
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(2600, 32, 16),
    new THREE.MeshBasicMaterial({
      // Unchanged above about 10 degrees; from there down the sky melts into the fog, so ground and sky meet in one gradient.
      map: gradientTexture([...sky.stops.filter(([at]) => at <= 0.44), [0.5, fogHex(sky.fog)], [1, fogHex(sky.fog)]]),
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
    }),
  );
  group.add(dome);
  const sun = new THREE.Mesh(
    new THREE.CircleGeometry(sky.sun.radius, 32),
    new THREE.MeshBasicMaterial({ color: sky.sun.color, fog: false }),
  );
  sun.position.set(...sky.sun.position);
  sun.lookAt(0, 0, 0);
  group.add(sun);
  const clouds = createClouds(sky.clouds, sun.position);
  group.add(clouds);
  if (sky.stars) group.add(createStars(sky.stars, clouds.material));
  return group;
}

/** Everything on a track except the road itself. */
export function createStadium(track: Track, quality: Quality, renderer: THREE.WebGLRenderer) {
  const sky = SKIES[track.def.sky];
  const group = new THREE.Group();
  // A grass field all round the course, its edge far beyond where the fog has swallowed it.
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(14000, 14000).rotateX(-Math.PI / 2), createGrassGroundMaterial(14000, GRASS_SHADE[track.def.sky] ?? 1));
  const frame = point();
  // The ground lies under the middle of the course.
  track.world(track.length / 2, frame);
  ground.position.set(frame.x, GROUND_Y, frame.z);
  ground.receiveShadow = true;
  const stands = createStands(track, quality, renderer);
  group.add(ground, stands.group);

  const seat = (object: THREE.Object3D, s: number) => {
    track.world(s, frame);
    object.position.set(frame.x, frame.y, frame.z);
    object.rotation.y = frame.heading;
    group.add(object);
  };
  // Where the grass keeps clear: the feet of each gantry and arch, a metre round them, and the stands.
  const clear: GrassClear = { discs: [], stands: stands.sites };
  /** The two feet of something seated at s, `out` metres either side of the centerline and `along` metres forward. */
  const feet = (s: number, out: number, along: number, radius: number) => {
    track.world(s, frame);
    const c = Math.cos(frame.heading),
      n = Math.sin(frame.heading);
    for (const side of [-1, 1]) clear.discs.push([frame.x + c * out * side + n * along, frame.z - n * out * side + c * along, radius + 1]);
  };
  // The start, every checkpoint and the finish: one shared arch, coloured by what it is.
  const gate = createGateKit(track.def.sky, renderer.capabilities.getMaxAnisotropy());
  const placeGate = (kind: GateKind, s: number) => {
    const half = track.half(s);
    track.world(s, frame);
    const built = gate(kind, half, frame.y - GROUND_Y);
    seat(built.group, s);
    feet(s, half + 2.2, 0, 1.3);
    return built;
  };
  placeGate("start", track.startS + 7);
  placeGate("finish", track.finishS + 2);
  const arches = track.checkpoints.map((s) => placeGate("checkpoint", s));
  // Flocks of birds high over the course, by day and at sunset.
  const birds = createBirds(track, sky.fog, FOG_DENSITY);
  if (birds) group.add(birds);

  // Bold stadium arches vaulting over the course.
  const vault = new THREE.TorusGeometry(74, 2.4, 10, 64, Math.PI);
  const trim = new THREE.TorusGeometry(74, 0.5, 6, 64, Math.PI);
  const vaultMaterial = new THREE.MeshStandardMaterial({ color: 0x1d3160, roughness: 0.55 });
  const trimMaterial = new THREE.MeshStandardMaterial({ color: EMERALD, emissive: EMERALD, emissiveIntensity: 0.9 });
  // One near the start, one every 640 m, clear of the jumps, loops, wall rides and the tunnel, and one behind the finish.
  const vaults = track.def.vaults ?? [track.finishS + 60];
  if (!track.def.vaults) {
    const { tunnel } = track.def;
    for (let s = 210; s < track.finishS - 200; s += 640) {
      if (track.ramps.some((ramp) => s > ramp.s0 - 60 && s < ramp.s1 + 160)) continue;
      if ([-120, -60, 0, 60, 120].some((d) => track.special(s + d)) || (tunnel && s > tunnel.s0 - 30 && s < tunnel.s1 + 30)) continue;
      vaults.push(s);
    }
  }
  for (const s of vaults) {
    const arch = new THREE.Group();
    arch.add(new THREE.Mesh(vault, vaultMaterial));
    const line = new THREE.Mesh(trim, trimMaterial);
    line.position.z = -2.6;
    arch.add(line);
    seat(arch, s);
    arch.position.y = -2;
    feet(s, 74, -1.3, 3);
  }
  return { group, sky: createSky(sky), arches, crowd: stands.update, crowdQuality: stands.setQuality, clear };
}