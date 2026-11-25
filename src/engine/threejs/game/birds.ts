import * as THREE from "three";
import type { SkyName, Track, TrackPoint } from "./track.ts";


/**
 * Flocks of birds high over the course: decoration only, no shadows, collisions or physics.
 * Every bird is one instance of a single mesh with one material; the flocks steer on the CPU (a handful of numbers a frame)
 * and the formation, banking and wing beats are worked out on the graphics card.
 */

const MAX_FLOCKS = 4;
/** Flocks per time of day: the full number by day, a little fewer at sunset, none at night. */
const FLOCKS: Record<SkyName, [number, number]> = { midday: [3, 4], afternoon: [3, 4], sunset: [2, 3], dusk: [2, 3], night: [0, 0] };
const COLOR: Record<SkyName, number> = { midday: 0x3a3e46, afternoon: 0x383a40, sunset: 0x141118, dusk: 0x121016, night: 0x000000 };
const SPEED = 13;
/** Birds are drawn larger than life, and spaced to match, so they read from far below. */
const SIZE = 2.2;
/** Birds fade into the haze from here and are gone at FAR, where flocks come in and leave. */
const FADE = 1050,
  FAR = 1350;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** One bird, metres, facing +z with its wings along x: a slim body and tail, and two wings swept back to their tips. */
function birdGeometry() {
  const tri: number[] = [],
    wing: number[] = [];
  const add = (points: number[][], span: boolean) => {
    for (const [x, z] of points) {
      tri.push(x, 0, z);
      wing.push(span ? x / 1.9 : 0);
    }
  };
  add([[0, 0.75], [-0.15, 0.1], [0.15, 0.1], [-0.15, 0.1], [0, -0.55], [0.15, 0.1]], false);
  add([[0, -0.4], [-0.28, -0.85], [0.28, -0.85]], false);
  for (const side of [-1, 1]) {
    const q = (x: number, z: number) => [x * side, z];
    add([q(0.12, 0.3), q(0.12, -0.2), q(0.95, 0.24), q(0.95, 0.24), q(0.12, -0.2), q(0.95, -0.22)], true);
    add([q(0.95, 0.24), q(0.95, -0.22), q(1.6, 0.05), q(1.6, 0.05), q(0.95, -0.22), q(1.9, -0.4)], true);
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(tri, 3));
  geometry.setAttribute("aWing", new THREE.Float32BufferAttribute(wing, 1));
  return geometry;
}

const VERTEX = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute float aWing;
attribute vec4 aBird;  // flock, wing beats per second, beat phase, glide phase
attribute vec4 aSlot;  // place in the V (across, along), place in the loose group (across, along)
attribute vec3 aLift;  // height in the flock, wobble phase, size
uniform float uTime;
uniform vec4 uFlockA[${MAX_FLOCKS}];  // centre x, y, z, heading
uniform vec4 uFlockB[${MAX_FLOCKS}];  // shape (0 V, 1 group), bank
varying float vDist;
vec2 turn(vec2 p, float h) { return vec2(p.x * cos(h) + p.y * sin(h), -p.x * sin(h) + p.y * cos(h)); }
void main() {
  int f = int(aBird.x + 0.5);
  vec4 A = uFlockA[f], B = uFlockB[f];
  float t = uTime;
  // Now and then a bird stops beating and glides, wings held a little up.
  float n = sin(t * 0.23 + aBird.w) + 0.6 * sin(t * 0.51 + aBird.w * 1.7);
  float glide = smoothstep(0.9, 1.3, n);
  float beat = t * aBird.y * 6.2831853 + aBird.z;
  float flap = mix(sin(beat) * 0.62, 0.14, glide);
  vec3 p = position * aLift.z;
  float span = abs(aWing);
  float a = flap * (0.7 + 0.6 * span);
  p.y += sin(a) * abs(p.x);
  p.x *= cos(a);
  p.y -= 0.1 * sin(beat) * (1.0 - glide);
  // Bank into the flock's turn, then face its way.
  float bank = B.y;
  p.xy = vec2(p.x * cos(bank) - p.y * sin(bank), p.x * sin(bank) + p.y * cos(bank));
  vec2 slot = mix(aSlot.xy, aSlot.zw, B.x) + vec2(sin(t * 0.3 + aLift.y), cos(t * 0.23 + aLift.y * 1.3)) * 2.0;
  float h = A.w + 0.05 * sin(t * 0.4 + aLift.y);
  vec2 xz = turn(slot, A.w) + turn(p.xz, h);
  vec3 world = A.xyz + vec3(xz.x, p.y + aLift.x + 0.8 * sin(t * 0.4 + aLift.y), xz.y);
  vec4 view = viewMatrix * vec4(world, 1.0);
  vDist = length(view.xyz);
  gl_Position = projectionMatrix * view;
  #include <logdepthbuf_vertex>
}
`;

const FRAGMENT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uColor;
uniform vec3 uHaze;
uniform float uFade;
uniform float uDensity;
varying float vDist;
void main() {
  #include <logdepthbuf_fragment>
  // A lighter haze than the ground's, so the silhouettes read against the sky far off.
  float d = vDist * uDensity * 0.5;
  vec3 color = mix(uColor, uHaze, 0.5 * (1.0 - exp(-d * d)));
  float alpha = uFade * (1.0 - smoothstep(${FADE.toFixed(1)}, ${FAR.toFixed(1)}, vDist));
  gl_FragColor = vec4(color, alpha);
  #include <colorspace_fragment>
}
`;

interface Flock {
  x: number;
  y: number;
  z: number;
  heading: number;
  omega: number;
  mode: "arrive" | "circle" | "leave";
  ax: number;
  az: number;
  driftX: number;
  driftZ: number;
  radius: number;
  dir: number;
  timer: number;
  base: number;
  exit: number;
  phase: number;
}

/** The flocks over a track, hazed toward the race fog's colour and density; null at night. */
export function createBirds(track: Track, haze: number, density: number) {
  const sky = track.def.sky;
  const [few, many] = FLOCKS[sky];
  if (!many) return null;
  // High over everything: the stands, the floodlights, the stadium vaults and the highest part of the road.
  const point: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
  let top = 0;
  for (let s = 0; s <= track.length; s += 10) top = Math.max(top, track.world(s, point).y);
  // The stadium vaults stand 74 m over the road; the lowest flock flies 20 m clear of their tops.
  const floor = top + 95;

  const count = Math.round(rand(few, many));
  const flocks: Flock[] = [];
  const bird: number[] = [],
    slot: number[] = [],
    lift: number[] = [];
  for (let f = 0; f < count; f++) {
    const size = Math.round(rand(5, 15));
    for (let k = 0; k < size; k++) {
      // The V: a leader, then pairs one each side, 6 m across and 5 m back per place.
      const rank = Math.ceil(k / 2),
        side = k % 2 ? -1 : 1;
      const vx = side * rank * 6,
        vz = -rank * 5;
      // The loose group: the same order in a ragged block of rows, at least 7 m apart.
      const row = Math.floor(k / 3),
        col = (k % 3) - 1;
      const gx = col * 8.5 + (row % 2 ? 4 : 0) + rand(-1, 1),
        gz = -row * 8 + rand(-1, 1);
      slot.push(vx * SIZE, vz * SIZE, gx * SIZE, gz * SIZE);
      bird.push(f, rand(2.2, 3.1), rand(0, Math.PI * 2), rand(0, Math.PI * 2));
      lift.push(rand(-2.5, 2.5) * SIZE, rand(0, Math.PI * 2), rand(0.9, 1.15) * SIZE);
    }
    // Spread along the course, off to one side of it; the first circles ahead of the start.
    track.world(f === 0 ? Math.min(track.length, track.startS + rand(150, 350)) : rand(0, track.length), point);
    const out = (Math.random() < 0.5 ? -1 : 1) * rand(80, 250);
    flocks.push(spawn(point.x + Math.cos(point.heading) * out, point.z - Math.sin(point.heading) * out, true));
  }

  /** A flock circling an anchor, or, given where it enters, coming in from there toward the anchor. */
  function spawn(ax: number, az: number, circling: boolean, entry?: [number, number]): Flock {
    const away = rand(0, Math.PI * 2);
    const radius = rand(120, 220);
    const [x, z] = entry ?? [ax + Math.sin(away) * radius, az + Math.cos(away) * radius];
    return {
      x,
      y: 0,
      z,
      heading: circling ? away + Math.PI / 2 : Math.atan2(ax - x, az - z),
      omega: 0,
      mode: circling ? "circle" : "arrive",
      ax,
      az,
      driftX: rand(-1.2, 1.2),
      driftZ: rand(-1.2, 1.2),
      radius,
      dir: Math.random() < 0.5 ? -1 : 1,
      timer: rand(40, 100),
      base: floor + rand(0, 50),
      exit: 0,
      phase: rand(0, 100),
    };
  }

  const geometry = birdGeometry();
  geometry.instanceCount = bird.length / 4;
  geometry.setAttribute("aBird", new THREE.InstancedBufferAttribute(new Float32Array(bird), 4));
  geometry.setAttribute("aSlot", new THREE.InstancedBufferAttribute(new Float32Array(slot), 4));
  geometry.setAttribute("aLift", new THREE.InstancedBufferAttribute(new Float32Array(lift), 3));
  const flockA = Array.from({ length: MAX_FLOCKS }, () => new THREE.Vector4()),
    flockB = Array.from({ length: MAX_FLOCKS }, () => new THREE.Vector4());
  const uniforms = {
    uTime: { value: 0 },
    uFlockA: { value: flockA },
    uFlockB: { value: flockB },
    uColor: { value: new THREE.Color(COLOR[sky]) },
    uHaze: { value: new THREE.Color(haze) },
    uFade: { value: 0 },
    uDensity: { value: density },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = false;
  // Drawn after the sky and its clouds, behind everything solid.
  mesh.renderOrder = 5;

  const ahead = new THREE.Vector3();
  let last = 0,
    shownAt = 0;
  /** Moves each flock on: circling and drifting over the course, now and then leaving while a new one comes in from far off. */
  function steer(flock: Flock, dt: number, eye: THREE.Vector3) {
    flock.timer -= dt;
    flock.ax += flock.driftX * dt;
    flock.az += flock.driftZ * dt;
    const rx = flock.x - flock.ax,
      rz = flock.z - flock.az,
      d = Math.hypot(rx, rz) || 1;
    let desired = flock.heading;
    if (flock.mode === "arrive") {
      desired = Math.atan2(-rx, -rz);
      if (d < flock.radius * 1.3) flock.mode = "circle";
    } else if (flock.mode === "circle") {
      // Round the anchor, pulled back onto its circle.
      const pull = (d - flock.radius) / flock.radius;
      const tx = flock.dir * (rz / d) - (rx / d) * pull,
        tz = flock.dir * (-rx / d) - (rz / d) * pull;
      desired = Math.atan2(tx, tz);
      if (flock.timer < 0) {
        flock.mode = "leave";
        flock.exit = flock.heading + rand(-0.5, 0.5);
      }
    } else desired = flock.exit;
    // Gentle turns: the turn rate eases toward what the course asks for, never past 0.11 rad/s.
    const want = THREE.MathUtils.clamp(wrap(desired - flock.heading) * 0.4, -0.11, 0.11);
    flock.omega += (want - flock.omega) * (1 - Math.exp(-dt * 0.7));
    flock.heading += flock.omega * dt;
    flock.x += Math.sin(flock.heading) * SPEED * dt;
    flock.z += Math.cos(flock.heading) * SPEED * dt;
    flock.phase += dt;
    flock.y = flock.base + 6 * Math.sin(flock.phase * 0.05) + 4 * Math.sin(flock.phase * 0.11 + 1.3);
    // Out of sight, past the haze: a new flock comes in from far off toward the sky ahead of the view.
    if (Math.hypot(flock.x - eye.x, flock.z - eye.z) > FAR + 250) {
      // It enters just beyond sight, off to one side of the way ahead, so it is never seen appearing.
      const side = (Math.random() < 0.5 ? -1 : 1) * rand(0.3, 1.2),
        ex = ahead.x * Math.cos(side) + ahead.z * Math.sin(side),
        ez = -ahead.x * Math.sin(side) + ahead.z * Math.cos(side);
      const entry: [number, number] = [eye.x + ex * (FAR + 120), eye.z + ez * (FAR + 120)];
      Object.assign(flock, spawn(eye.x + ahead.x * 450 + rand(-300, 300), eye.z + ahead.z * 450 + rand(-300, 300), false, entry));
    }
  }

  mesh.onBeforeRender = (_renderer, _scene, camera) => {
    const now = performance.now() / 1000;
    if (!shownAt) shownAt = last = now;
    const dt = Math.min(0.1, now - last);
    last = now;
    // The birds fly into view over a few seconds when the race's sky comes up.
    uniforms.uFade.value = Math.min(1, (now - shownAt) / 4);
    uniforms.uTime.value = now % 10000;
    camera.getWorldDirection(ahead).setY(0).normalize();
    flocks.forEach((flock, f) => {
      if (dt > 0) steer(flock, dt, camera.position);
      flockA[f].set(flock.x, flock.y, flock.z, flock.heading);
      // V or loose group, slowly trading between the two.
      flockB[f].set(0.5 + 0.5 * Math.sin(flock.phase * 0.03 + f * 2), THREE.MathUtils.clamp(-flock.omega * 3, -0.35, 0.35), 0, 0);
    });
  };
  return mesh;
}