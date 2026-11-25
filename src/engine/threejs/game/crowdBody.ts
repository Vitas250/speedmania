import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** Which colour each piece of a spectator takes: the crowd shader picks skin, hair or clothes for it, person by person. */
export const PART = { skin: 0, hair: 1, top: 2, upperArm: 3, foreArm: 4, thigh: 5, shin: 6, shoe: 7, longHair: 8, cap: 9, skirt: 10, waist: 11 };

export interface BodyModel {
  height: number;
  /** Half the distance between the shoulder joints, in metres. */
  shoulders: number;
  /** How thick the limbs and body are. */
  build: number;
  female: boolean;
}

/** Four builds: a tall man, a stocky man, a woman and a shorter, slimmer woman. */
export const BODY_MODELS: BodyModel[] = [
  { height: 1.84, shoulders: 0.215, build: 1, female: false },
  { height: 1.74, shoulders: 0.235, build: 1.2, female: false },
  { height: 1.68, shoulders: 0.185, build: 0.95, female: true },
  { height: 1.59, shoulders: 0.175, build: 0.86, female: true },
];

/** The one body every spectator shares; each build is this body scaled. */
const BASE = { height: 1.75, shoulders: 0.2, legs: 0.097 };
/** How a build scales the shared body: across the shoulders, in height, and front to back. */
export function bodyScale(model: BodyModel, out: THREE.Vector3) {
  const tall = model.height / BASE.height;
  return out.set(model.shoulders / BASE.shoulders, tall, tall * model.build);
}

type V = [number, number, number];
const UP = new THREE.Vector3(0, 1, 0);

/** Marks a piece: its part, its bone (0 none, 1 upper arm, 2 forearm), the joint it turns about or shrinks into, and its elbow. */
function tag(geometry: THREE.BufferGeometry, part: number, bone = 0, pivot: V = [0, 0, 0], elbow: V = [0, 0, 0]) {
  geometry.deleteAttribute("uv");
  const n = geometry.attributes.position.count;
  const tags = new Float32Array(n * 2),
    pivots = new Float32Array(n * 3),
    elbows = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    tags[i * 2] = part;
    tags[i * 2 + 1] = bone;
    pivots.set(pivot, i * 3);
    elbows.set(elbow, i * 3);
  }
  geometry.setAttribute("aTag", new THREE.BufferAttribute(tags, 2));
  geometry.setAttribute("aPivot", new THREE.BufferAttribute(pivots, 3));
  geometry.setAttribute("aElbow", new THREE.BufferAttribute(elbows, 3));
  return geometry;
}

/** A smooth open tube from one joint to the next, a little narrower at its far end. */
function tube(from: V, to: V, r0: number, r1: number, sides: number) {
  const a = new THREE.Vector3(...from),
    b = new THREE.Vector3(...to),
    dir = b.clone().sub(a);
  const geometry = new THREE.CylinderGeometry(r1, r0, dir.length(), sides, 1, true);
  geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize()));
  geometry.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return geometry;
}

/**
 * One spectator standing at the origin, facing +z, in about 250 points: legs and shoes, a skirt each person shows or
 * hides, body, arms with hands, head and hair. The same figure from up close to the far crowd images.
 */
function buildCrowdBody() {
  const H = BASE.height,
    lx = BASE.legs,
    sh = BASE.shoulders;
  const parts: THREE.BufferGeometry[] = [];
  const add = (geometry: THREE.BufferGeometry, part: number, bone = 0, pivot?: V, elbow?: V) => parts.push(tag(geometry, part, bone, pivot, elbow));
  const head: V = [0, 0.925 * H, 0.01];
  for (const s of [-1, 1]) {
    add(new THREE.SphereGeometry(1, 4, 2).scale(0.05, 0.045, 0.12).translate(s * lx, 0.03, 0.045), PART.shoe);
    add(tube([s * lx, 0.03 * H, 0.01], [s * lx, 0.28 * H, 0.005], 0.042, 0.05, 5), PART.shin);
    add(tube([s * lx, 0.28 * H, 0.005], [s * lx * 1.08, 0.54 * H, 0], 0.052, 0.068, 6), PART.thigh);
  }
  add(new THREE.CapsuleGeometry(0.1, 0.2 * H, 1, 6).scale(sh / 0.1, 1, 0.7).translate(0, 0.665 * H, 0), PART.top);
  add(new THREE.SphereGeometry(0.066 * H, 6, 4).scale(0.92, 1.1, 1).translate(...head), PART.skin);
  // Hair down over the back of the head, clear of the face.
  add(new THREE.SphereGeometry(0.071 * H, 6, 2, 0, Math.PI * 2, 0, Math.PI * 0.55).rotateX(-0.42).scale(0.96, 1.08, 1.02).translate(head[0], head[1] + 0.004, head[2] - 0.006), PART.hair);
  add(new THREE.CylinderGeometry(lx + 0.07, lx + 0.13, 0.17 * H, 5, 1, true).translate(0, 0.455 * H, 0), PART.skirt, 0, [0, 0.52 * H, 0]);
  for (const s of [-1, 1]) {
    const shoulder: V = [s * sh, 0.8 * H, 0],
      elbow: V = [s * (sh + 0.02), 0.615 * H, -0.01],
      wrist: V = [s * (sh + 0.025), 0.45 * H, 0.015];
    add(tube(shoulder, elbow, 0.042, 0.038, 5), PART.upperArm, 1, shoulder);
    add(tube(elbow, wrist, 0.036, 0.03, 5), PART.foreArm, 2, shoulder, elbow);
    add(new THREE.SphereGeometry(0.026 * H, 3, 2).scale(0.8, 1.2, 0.7).translate(wrist[0], wrist[1] - 0.025, wrist[2]), PART.skin, 2, shoulder, elbow);
  }
  const body = mergeGeometries(parts)!;
  parts.forEach((part) => part.dispose());
  return body;
}

let body: THREE.BufferGeometry | null = null;
/** The crowd's one body, built once. */
export const crowdBody = () => (body ??= buildCrowdBody());