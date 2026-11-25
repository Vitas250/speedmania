import * as THREE from "three";

/** The suspension arms' radius, as they always were. */
const ARM_RADIUS = 0.013;
/** The hub's inner face, as a share of the wheel's half-width in from its centre: just inside the tire's inner edge. */
const HUB_FACE = 0.95;
/** The hub's depth, how far each arm runs into it, and the margin of hub left round the arms' ends, in metres. */
const HUB_DEPTH = 0.055,
  EMBED = 0.008,
  MARGIN = 0.007;
/** The slim stub from the hub to the brake disc's centre: its radius, and where it stops, as a share of the half-width out from the centre (the disc's own axle starts just past it). */
const STUB_RADIUS = 0.055,
  STUB_END = 0.15;

const UP = new THREE.Vector3(0, 1, 0);
const armGeometry = new THREE.CylinderGeometry(ARM_RADIUS, ARM_RADIUS, 1, 6);
const along = new THREE.Vector3(),
  end = new THREE.Vector3();

/** Lays a unit arm between two points. */
function lay(mesh: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3) {
  along.subVectors(to, from);
  mesh.position.addVectors(from, to).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(UP, along.clone().normalize());
  mesh.scale.set(1, along.length(), 1);
}

/** An axle-wise cylinder in a pivot's own space, between two x. */
function axleCylinder(radius: number, from: number, to: number) {
  return new THREE.CylinderGeometry(radius, radius, Math.abs(to - from), 28)
    .rotateZ(-Math.PI / 2)
    .translate((from + to) / 2, 0, 0);
}

/**
 * One wheel's wishbones and hub. The hub sits in the wheel's steering pivot, so it steers with the wheel but never
 * spins; it is a compact dark disc just inside the tire's inner edge, with a slim stub out to the brake disc's centre.
 * Each arm keeps its line from the body and runs on into the hub; while the wheel steers, its outer end moves with
 * the hub, so it stays attached.
 */
export function buildSuspension(options: {
  body: THREE.Object3D;
  pivot: THREE.Object3D;
  arms: [number[], number[]][];
  half: number;
  side: number;
  trim: THREE.Material;
  hub: THREE.Material;
  steers: boolean;
}) {
  const { body, pivot, arms, half, side, trim, hub, steers } = options;
  const face = pivot.position.x - side * half * HUB_FACE,
    stop = face + side * EMBED;
  let reach = 0;
  const parts = arms.map(([from, to]) => {
    const a = new THREE.Vector3(...from),
      b = new THREE.Vector3(...to);
    // The arm's own straight line, run on to just inside the hub's face.
    const t = (stop - a.x) / (b.x - a.x),
      tip = a.clone().lerp(b, t);
    // The tip as the pivot holds it, so it can turn with the wheel.
    const held = tip.clone().sub(pivot.position);
    reach = Math.max(reach, Math.hypot(held.y, held.z));
    const mesh = new THREE.Mesh(armGeometry, trim);
    lay(mesh, a, tip);
    body.add(mesh);
    return { mesh, a, held };
  });
  if (steers)
    for (const { mesh, a, held } of parts) {
      let shown = 0;
      mesh.frustumCulled = false;
      mesh.onBeforeRender = () => {
        if (pivot.rotation.y === shown) return;
        shown = pivot.rotation.y;
        lay(mesh, a, end.copy(held).applyQuaternion(pivot.quaternion).add(pivot.position));
        mesh.updateMatrixWorld();
      };
    }
  const radius = reach + ARM_RADIUS + MARGIN,
    inner = -side * half * HUB_FACE,
    outer = inner + side * HUB_DEPTH;
  const geometry = axleCylinder(radius, inner, outer);
  const stub = axleCylinder(STUB_RADIUS, outer, side * half * STUB_END);
  for (const part of [geometry, stub]) pivot.add(new THREE.Mesh(part, hub));
}