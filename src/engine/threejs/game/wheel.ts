import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** Parts left out (the ghost has no brakes, glow halo or spin blur) are simply not built. */
export interface WheelMaterials {
  rubber: THREE.Material;
  rim: THREE.Material;
  lip: THREE.Material;
  glow: THREE.Material;
  disc?: THREE.Material;
  caliper?: THREE.Material;
  halo?: THREE.Material;
  blur?: THREE.Material;
}

const TURN = Math.PI * 2;

function canvasTexture(width: number, height: number, draw: (context: CanvasRenderingContext2D) => void, color = true) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d")!);
  const texture = new THREE.CanvasTexture(canvas);
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** The tread's arrow lines: how many go round the tire (an even number), how wide each is drawn and how deep it is cut. */
interface Tread {
  count: number;
  width: number;
  depth: number;
}
const TREADS: Record<"fine" | "bold", Tread> = {
  /** The first tread, kept to go back to: fine, shallow lines set close together. */
  fine: { count: 72, width: 3.5, depth: 0.5 },
  /** Bolder lines, cut deeper and set further apart. */
  bold: { count: 58, width: 5, depth: 0.75 },
};
/** The tread the tires wear. */
const TREAD = TREADS.bold;
/** Tread texture pixels round the whole tire, and how far along it an arrow's tip leads its two ends. */
const AROUND = 2304,
  REACH = 64;

/** Two arrows of the directional tread, repeated round the tire; the canvas height spans it from bead to bead. */
function treadTexture(color: boolean, tread: Tread) {
  // The canvas is as wide as two arrows' spacing, so the arrows keep their shape however far apart they are set.
  const width = Math.round((2 * AROUND) / tread.count),
    pitch = width / 2;
  const texture = canvasTexture(
    width,
    256,
    (context) => {
      if (color) {
        // Dark rubber, a shade lighter on the shoulders so the rounded shape reads.
        const gradient = context.createLinearGradient(0, 0, 0, 256);
        for (const [offset, shade] of [
          [0, "#15171a"],
          [0.2, "#1a1c20"],
          [0.3, "#30343b"],
          [0.37, "#1c1e22"],
          [0.63, "#1c1e22"],
          [0.7, "#30343b"],
          [0.8, "#1a1c20"],
          [1, "#15171a"],
        ] as Array<[number, string]>)
          gradient.addColorStop(offset, shade);
        context.fillStyle = gradient;
      } else context.fillStyle = "#fff";
      context.fillRect(0, 0, width, 256);
      context.strokeStyle = color ? "#08090b" : "#000";
      context.lineWidth = tread.width;
      // Every arrow that reaches into the canvas, so the pattern joins up where it repeats.
      for (let offset = -pitch * Math.ceil(REACH / pitch); offset <= width; offset += pitch) {
        context.beginPath();
        context.moveTo(offset, 95);
        context.lineTo(offset + REACH, 128);
        context.lineTo(offset, 161);
        context.stroke();
      }
    },
    color,
  );
  texture.wrapS = THREE.RepeatWrapping;
  texture.repeat.set(tread.count / 2, 1);
  return texture;
}

/** Brake disc face: friction ring with drilled holes and slots around a dark centre. */
function discTexture() {
  return canvasTexture(256, 256, (context) => {
    const circle = (radius: number, fill: string, x = 128, y = 128) => {
      context.beginPath();
      context.arc(x, y, radius, 0, TURN);
      context.fillStyle = fill;
      context.fill();
    };
    context.fillStyle = "#3b4048";
    context.fillRect(0, 0, 256, 256);
    circle(126, "#9aa1aa");
    circle(60, "#3b4048");
    for (const ring of [78, 98, 116])
      for (let i = 0; i < 24; i++) {
        const angle = (i / 24) * TURN + ring * 0.03;
        circle(3.2, "#16181c", 128 + Math.cos(angle) * ring, 128 + Math.sin(angle) * ring);
      }
    context.strokeStyle = "#16181c";
    context.lineWidth = 3;
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * TURN;
      context.beginPath();
      context.moveTo(128 + Math.cos(angle) * 68, 128 + Math.sin(angle) * 68);
      context.lineTo(128 + Math.cos(angle + 0.5) * 122, 128 + Math.sin(angle + 0.5) * 122);
      context.stroke();
    }
  });
}

/** Lit wheel materials for the player's car; every glossy surface reflects `envMap`, and the glowing lines take the livery's accent. */
export function createWheelMaterials(envMap: THREE.Texture, accent: string, paint: string) {
  // The brake caliper wears the car's paint.
  const caliper = new THREE.MeshStandardMaterial({ color: paint, metalness: 0.3, roughness: 0.35, envMap });
  const glow = new THREE.MeshStandardMaterial({ emissiveIntensity: 1.5, roughness: 0.4 });
  // Soft light spilling off the glow ring: a white ring tinted by the accent.
  const halo = new THREE.MeshBasicMaterial({
    map: canvasTexture(128, 128, (context) => {
      const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
      gradient.addColorStop(0, "rgba(255,255,255,0)");
      gradient.addColorStop(0.72, "rgba(255,255,255,0)");
      gradient.addColorStop(0.83, "rgba(255,255,255,0.55)");
      gradient.addColorStop(0.94, "rgba(255,255,255,0)");
      gradient.addColorStop(1, "rgba(255,255,255,0)");
      context.fillStyle = gradient;
      context.fillRect(0, 0, 128, 128);
    }),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  // The rims, and their smear at speed, wear the accent colour.
  const rim = new THREE.MeshPhysicalMaterial({ metalness: 0.6, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.1, envMap });
  const setAccent = (value: string) => {
    rim.color.set(value);
    materials.blur?.color.set(value);
    glow.emissive.set(value);
    // Unlit, the lines are a dark shade of the same colour.
    glow.color.set(value).multiplyScalar(0.05);
    halo.color.set(value);
  };
  const materials: WheelMaterials & { blur: THREE.MeshStandardMaterial } = {
    rubber: new THREE.MeshStandardMaterial({
      map: treadTexture(true, TREAD),
      bumpMap: treadTexture(false, TREAD),
      bumpScale: TREAD.depth,
      roughness: 0.7,
      envMap,
    }),
    rim,
    lip: new THREE.MeshPhysicalMaterial({
      color: 0xdfe5ec,
      metalness: 0.95,
      roughness: 0.15,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
      envMap,
    }),
    glow,
    disc: new THREE.MeshStandardMaterial({ map: discTexture(), metalness: 0.8, roughness: 0.4, envMap }),
    caliper,
    halo,
    // Smeared spokes at speed: denser toward the hub, where the spokes crowd together.
    blur: new THREE.MeshStandardMaterial({
      color: 0x2b3038,
      metalness: 0.9,
      roughness: 0.3,
      envMap,
      alphaMap: canvasTexture(
        4,
        64,
        (context) => {
          const gradient = context.createLinearGradient(0, 0, 0, 64);
          gradient.addColorStop(0, "#e6e6e6");
          gradient.addColorStop(1, "#8c8c8c");
          context.fillStyle = gradient;
          context.fillRect(0, 0, 4, 64);
        },
        false,
      ),
      transparent: true,
      opacity: 0,
      depthWrite: false,
    }),
  };
  setAccent(accent);
  return { materials, setAccent, setPaint: (value: string) => caliper.color.set(value) };
}

// Parts are authored at radius 1 and half-width 0.5, then turned so the axle is +X with the outer face at +0.5.
/** For lathes and cylinders, which are built around +Y. */
const aroundAxle = <T extends THREE.BufferGeometry>(geometry: T, x = 0) => geometry.rotateZ(-Math.PI / 2).translate(x, 0, 0);
/** For flat parts, which are built facing +Z. */
const facingOut = <T extends THREE.BufferGeometry>(geometry: T, x = 0) => geometry.rotateY(Math.PI / 2).translate(x, 0, 0);

function merge(...parts: THREE.BufferGeometry[]) {
  const merged = mergeGeometries(parts.map((part) => (part.index ? part.toNonIndexed() : part)));
  parts.forEach((part) => part.dispose());
  return merged;
}

const lathe = (points: number[][], segments = 48) =>
  aroundAxle(
    new THREE.LatheGeometry(
      points.map(([radius, across]) => new THREE.Vector2(radius, across)),
      segments,
    ),
  );

/** Wheel geometry shared by every wheel of every car. */
export function createWheelGeometry() {
  // Tire cross-section from the tread centre to the outer bead: crowned tread, round shoulder, bulging sidewall.
  const half = new THREE.SplineCurve(
    [
      [1, 0],
      [0.998, 0.15],
      [0.992, 0.28],
      [0.975, 0.38],
      [0.94, 0.45],
      [0.89, 0.49],
      [0.82, 0.5],
      [0.75, 0.49],
      [0.69, 0.465],
      [0.645, 0.43],
      [0.62, 0.4],
    ].map(([radius, across]) => new THREE.Vector2(radius, across)),
  ).getPoints(20);
  const sidewall = (radius: number) => {
    const i = half.findIndex((point) => point.x <= radius);
    const a = half[i - 1],
      b = half[i];
    return a.y + ((b.y - a.y) * (radius - a.x)) / (b.x - a.x);
  };
  const profile = [
    ...half
      .slice(1)
      .reverse()
      .map((point) => [point.x, -point.y]),
    ...half.map((point) => [point.x, point.y]),
  ];
  // Raised ring on each sidewall, coloured as plain sidewall rubber.
  const ridge = (side: number) => {
    const ring = facingOut(new THREE.TorusGeometry(0.86, 0.012, 6, 48), side * sidewall(0.86));
    const uv = ring.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, 0, 0.9);
    return ring;
  };
  const tire = merge(lathe(profile), ridge(-1), ridge(1));

  // In the accent colour: a thin stripe on the outer sidewall and the ring just inside the rim lip.
  const stripe = lathe([0.76, 0.745, 0.73, 0.715].map((radius) => [radius, sidewall(radius) + 0.005]));
  const glow = merge(stripe, facingOut(new THREE.TorusGeometry(0.565, 0.012, 8, 48), 0.4));

  // Rim barrel seen from inside, hub and axle stub.
  const barrel = merge(
    lathe([
      [0.6, 0.42],
      [0.6, -0.42],
      [0.625, -0.405],
    ]),
    aroundAxle(new THREE.CylinderGeometry(0.17, 0.2, 0.12, 24), 0.25),
    aroundAxle(new THREE.CylinderGeometry(0.11, 0.11, 0.12, 16), 0.14),
  );

  // Five twin spokes: chunky, waisted, and dished so they sit back from the lip.
  const outline = new THREE.Shape();
  outline.moveTo(-0.05, 0.13);
  outline.lineTo(0.05, 0.13);
  outline.quadraticCurveTo(0.024, 0.36, 0.042, 0.598);
  outline.lineTo(-0.042, 0.598);
  outline.quadraticCurveTo(-0.024, 0.36, -0.05, 0.13);
  const spoke = new THREE.ExtrudeGeometry(outline, {
    depth: 0.07,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 2,
    curveSegments: 6,
  })
    .rotateX(0.2)
    .translate(0, 0, 0.2);
  const spread = (10 * Math.PI) / 180;
  const spokes = facingOut(
    merge(
      ...Array.from({ length: 10 }, (_, i) => spoke.clone().rotateZ((Math.floor(i / 2) / 5) * TURN + (i % 2 ? spread : -spread))),
    ),
  );
  spoke.dispose();

  // Polished lip, hub cap and a flat-sided centre nut.
  const nut = new THREE.CylinderGeometry(0.045, 0.045, 0.04, 6).toNonIndexed();
  nut.computeVertexNormals();
  const lip = merge(
    lathe([
      [0.645, 0.41],
      [0.64, 0.445],
      [0.615, 0.457],
      [0.59, 0.445],
      [0.583, 0.4],
    ]),
    aroundAxle(new THREE.CylinderGeometry(0.09, 0.1, 0.03, 24), 0.325),
    aroundAxle(nut, 0.36),
  );

  const disc = aroundAxle(new THREE.CylinderGeometry(0.5, 0.5, 0.03, 40), 0.1);
  // Caliper clamped over the upper rear of the disc; centred on its own thickness so it suits both sides.
  const jaw = new THREE.Shape();
  jaw.absarc(0, 0, 0.54, -0.5, 0.5, false);
  jaw.absarc(0, 0, 0.3, 0.5, -0.5, true);
  const caliper = facingOut(
    new THREE.ExtrudeGeometry(jaw, { depth: 0.17, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 1, curveSegments: 8 })
      .translate(0, 0, -0.085)
      .rotateZ(0.45),
  );

  const halo = facingOut(new THREE.RingGeometry(0.48, 0.68, 48), 0.462);
  // Cone just in front of the spokes, from the rim to the hub.
  const blur = lathe(
    [
      [0.598, 0.41],
      [0.15, 0.32],
    ],
    40,
  );
  return { tire, glow, barrel, spokes, lip, disc, caliper, halo, blur };
}

export type WheelGeometry = ReturnType<typeof createWheelGeometry>;

/** Where the brake disc sits along the axle, in authored units. */
const DISC_OFFSET = 0.1;

/** One wheel centred on its axle. `side` is +1 when the outer face points to +X, -1 when it points to -X. */
export function buildWheel(geometry: WheelGeometry, m: WheelMaterials, radius: number, halfWidth: number, side: number) {
  const spin = new THREE.Group();
  const face = new THREE.Group();
  face.scale.set(halfWidth / 0.5, radius, radius);
  if (side < 0) face.rotation.y = Math.PI;
  spin.add(face);
  const add = (part: THREE.BufferGeometry, material?: THREE.Material) => {
    if (!material) return undefined;
    const mesh = new THREE.Mesh(part, material);
    face.add(mesh);
    return mesh;
  };
  add(geometry.tire, m.rubber)!.castShadow = true;
  add(geometry.glow, m.glow);
  add(geometry.barrel, m.rim);
  add(geometry.lip, m.lip);
  add(geometry.disc, m.disc);
  add(geometry.halo, m.halo);
  const spokes = add(geometry.spokes, m.rim)!;
  const blur = add(geometry.blur, m.blur);
  if (blur) blur.visible = false;
  // The caliper belongs to the upright: it steers with the wheel but does not spin.
  let caliper: THREE.Mesh | undefined;
  if (m.caliper) {
    caliper = new THREE.Mesh(geometry.caliper, m.caliper);
    caliper.scale.copy(face.scale);
    caliper.position.x = side * DISC_OFFSET * face.scale.x;
  }
  return { spin, spokes, blur, caliper };
}