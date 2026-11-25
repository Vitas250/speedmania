import * as THREE from "three";

/** Height above the road, in metres, at which the contact shadows are gone. */
const FADE_HEIGHT = 3;

/** A soft round patch: dark out to `core` of its radius, fading smoothly to nothing by `edge`. */
function blobTexture(core: number, edge = 1) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const context = canvas.getContext("2d")!;
  const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    // A smooth falloff, so the patch has no visible rim.
    const fade = Math.min(1, Math.max(0, (t - core) / (edge - core)));
    const alpha = 1 - fade * fade * (3 - 2 * fade);
    gradient.addColorStop(t, `rgba(0,0,0,${alpha.toFixed(3)})`);
  }
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const shade = (map: THREE.Texture) =>
  new THREE.MeshBasicMaterial({
    map,
    color: 0x000000,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    // Drawn flush on the road's own surface: the depth offset, not a lift, keeps it from flickering through.
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });

/**
 * Soft shadows on the road where the car meets it: a dark patch under each tire and a wide light one under the body.
 * `group` holds the body's patch and lies flat on the road, forward +Z like the car. Each of `tires` is placed on its own,
 * on the road straight under its wheel; its `offset` is that wheel's contact point in the car's frame.
 * `wheels` are the wheel pivots, which stand on the car's floor at their radius.
 */
export function createContactShadows(wheels: THREE.Object3D[]) {
  const texture = blobTexture(0.25),
    // Under a tire: darkest in the middle, gone well before the patch's edge, so no halo spreads round the wheel.
    tireTexture = blobTexture(0.08);
  const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const tireMaterial = shade(tireTexture),
    bodyMaterial = shade(texture);
  const box = new THREE.Box3(),
    footprint = new THREE.Vector3(),
    middle = new THREE.Vector3();
  const group = new THREE.Group();
  const body = new THREE.Mesh(plane, bodyMaterial);
  body.scale.set(2.9, 1, 5.8);
  body.renderOrder = 1;
  group.add(body);
  const tires = wheels.map((pivot) => {
    // The tire's own width and where it sits, read from the wheel as built (the car still stands unturned at the origin).
    pivot.updateWorldMatrix(true, true);
    box.setFromObject(pivot).getSize(footprint);
    box.getCenter(middle);
    const radius = pivot.position.y;
    const mesh = new THREE.Mesh(plane, tireMaterial);
    // Centred on the tire's contact point: under the middle of its tread, below its axle.
    mesh.userData.offset = new THREE.Vector3(middle.x, 0, pivot.position.z);
    // An oval past the tread: well over a third wider on each side, and longer nose to tail than across.
    mesh.userData.size = [footprint.x * 1.75, radius * 2.4];
    mesh.renderOrder = 2;
    return mesh;
  });
  // The tires' patches stand in the world on their own, not in the body's frame.
  const tireRoot = new THREE.Group();
  tireRoot.add(...tires);

  const local = new THREE.Vector3();
  return {
    /** Add both to the scene. */
    group,
    tireRoot,
    tires,
    /** On the menu's flat floor: every patch in the car's own frame. */
    follow(car: THREE.Object3D) {
      group.position.copy(car.position);
      group.rotation.set(0, car.rotation.y, 0);
      group.updateMatrixWorld();
      for (const tire of tires) {
        tire.position.copy(local.copy(tire.userData.offset).applyMatrix4(group.matrixWorld));
        tire.quaternion.copy(group.quaternion);
      }
    },
    /** Shows the shadows for the car standing this high above the road: lighter and wider as it rises. */
    setHeight(height: number) {
      const t = THREE.MathUtils.clamp(height / FADE_HEIGHT, 0, 1);
      group.visible = tireRoot.visible = t < 1;
      if (!group.visible) return;
      tireMaterial.opacity = 0.95 * (1 - t) ** 2;
      bodyMaterial.opacity = 0.5 * (1 - t);
      const spread = 1 + t * 1.6;
      for (const tire of tires) {
        const [width, length] = tire.userData.size;
        tire.scale.set(width * spread, 1, length * spread);
      }
      body.scale.set(2.9 * (1 + t * 0.5), 1, 5.8 * (1 + t * 0.3));
    },
    dispose() {
      texture.dispose();
      tireTexture.dispose();
      plane.dispose();
      tireMaterial.dispose();
      bodyMaterial.dispose();
    },
  };
}