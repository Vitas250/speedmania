import * as THREE from "three";
import { ROAD_MARKING } from "./palette.ts";
import { CAR_WHEELS } from "./carShape.ts";
import { buildBody } from "./carBody.ts";
import { buildSuspension } from "./carHubs.ts";
import { metallicPaint } from "./carPaint.ts";
import { NARROW, drawGrille } from "./carSides.ts";
import { buildWheel, createWheelMaterials, type WheelGeometry, type WheelMaterials } from "./wheel.ts";

export interface CarMaterials {
  /** Glossy body paint; its texture carries the painted stripes and panel lines. */
  paint: THREE.Material;
  /** Carbon fibre: rear wing, end plates and suspension. */
  trim: THREE.Material;
  /** Satin near-black: the floor and its diffuser fins. */
  floor?: THREE.Material;
  accent: THREE.Material;
  wheel: WheelMaterials;
  /** Brushed metal details. */
  alloy: THREE.Material;
  /** Dark grey metal: the wheel hubs the arms meet. */
  hub?: THREE.Material;
  /** Satin black: intakes and the visor. */
  dark: THREE.Material;
  glass: THREE.Material;
  helmet: THREE.Material;
  badge?: THREE.Material;
  display?: THREE.Material;
  /** Glossy piano black: the tail's recessed rear panel. */
  piano?: THREE.Material;
  /** Satin black for the light housings and bezels, seen from inside and out. */
  housing?: THREE.Material;
  /** Dark grey mesh set back in the side air openings. */
  grille?: THREE.Material;
  /** The brake lights: dim red as tail lights, bright red under braking. */
  brake?: THREE.Material;
  /** A soft glow tight round each brake light, only while braking. */
  brakeGlow?: THREE.Material;
}

/** The brake lights' red. */
const BRAKE_RED = new THREE.Color(0xff1a1a);
/** The tail lights' share of the full red while not braking. */
const TAIL_DIM = 0.3;
/** Seconds the brake lights take to come fully on or off. */
const BRAKE_FADE = 0.1;

/** A soft rectangle of light, fading to nothing at every edge: stretched over a light, it stays close round it. */
function glowTexture() {
  const { canvas, texture, context } = canvasTexture(64, 32);
  const image = context.createImageData(canvas.width, canvas.height);
  const fade = (t: number) => Math.min(1, Math.min(t, 1 - t) * 2.6) ** 2;
  for (let y = 0; y < canvas.height; y++)
    for (let x = 0; x < canvas.width; x++) {
      const i = (y * canvas.width + x) * 4;
      image.data.set([255, 255, 255, Math.round(255 * fade((x + 0.5) / canvas.width) * fade((y + 0.5) / canvas.height))], i);
    }
  context.putImageData(image, 0, 0);
  texture.needsUpdate = true;
  return texture;
}

function canvasTexture(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return { canvas, texture, context: canvas.getContext("2d")! };
}

function drawBadge(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d")!;
  context.font = "italic 900 54px Arial, sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = "#f4f8ff";
  context.fillText("SM", canvas.width / 2, canvas.height / 2 + 3);
}

/** The display: three white digits with a faint glow, on nothing: the tail's black recess is their background. */
function drawSpeed(canvas: HTMLCanvasElement, value: number) {
  const context = canvas.getContext("2d")!;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.font = "700 68px 'Courier New', monospace";
  context.textAlign = "center";
  context.textBaseline = "alphabetic";
  context.fillStyle = "#ffffff";
  context.shadowColor = "rgba(255,255,255,0.55)";
  context.shadowBlur = 12;
  // At 80%: the digits and their glow alike.
  context.globalAlpha = 0.8;
  // The digits' own outline is centred on the panel both ways, so the gap round them is even.
  const text = String(Math.round(value)).padStart(3, "0"),
    ink = context.measureText(text);
  context.fillText(
    text,
    canvas.width / 2 + (ink.actualBoundingBoxLeft - ink.actualBoundingBoxRight) / 2,
    canvas.height / 2 + (ink.actualBoundingBoxAscent - ink.actualBoundingBoxDescent) / 2,
  );
  context.globalAlpha = 1;
  context.shadowBlur = 0;
}

/**
 * The paint as it wraps each body shell: across is round the shell (a quarter of the way is its top),
 * down is nose to tail. The bottom strip is plain paint.
 */
function drawLivery(context: CanvasRenderingContext2D, paint: string, accent: string) {
  const { width, height } = context.canvas;
  // The body wears the main colour alone, with no lines on it; the accent goes to the wheel rims.
  context.fillStyle = paint;
  context.fillRect(0, 0, width, height);
}

/** A small woven pattern, repeated across carbon parts. */
function carbonTexture() {
  const { texture, context } = canvasTexture(16, 16);
  for (let i = 0; i < 4; i++) {
    const x = (i % 2) * 8,
      y = (i >> 1) * 8,
      across = (i % 2) === (i >> 1);
    const gradient = across ? context.createLinearGradient(x, 0, x + 8, 0) : context.createLinearGradient(0, y, 0, y + 8);
    gradient.addColorStop(0, "#0c0d10");
    gradient.addColorStop(0.5, "#2a2d33");
    gradient.addColorStop(1, "#0c0d10");
    context.fillStyle = gradient;
    context.fillRect(x, y, 8, 8);
  }
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(18, 18);
  return texture;
}

/** The player's livery: paint, accent glow, the "SM" nose badge and the rear speed display. */
export function createCarMaterials(paint: string, accent: string, envMap: THREE.Texture) {
  const lit = (parameters: THREE.MeshPhysicalMaterialParameters) => new THREE.MeshPhysicalMaterial({ envMap, envMapIntensity: 0.6, ...parameters });
  const badge = canvasTexture(128, 64);
  drawBadge(badge.canvas);
  // Three digits with even padding all round.
  const speed = canvasTexture(SPEED_PANEL[0], SPEED_PANEL[1]);
  const brake = new THREE.MeshBasicMaterial({ color: BRAKE_RED.clone().multiplyScalar(TAIL_DIM), side: THREE.DoubleSide });
  const brakeGlow = new THREE.MeshBasicMaterial({
    color: BRAKE_RED,
    map: glowTexture(),
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  let braking = 0;
  const livery = canvasTexture(256, 512);
  livery.texture.anisotropy = 4;
  const grille = canvasTexture(16, 16);
  drawGrille(grille.context);
  grille.texture.wrapS = grille.texture.wrapT = THREE.RepeatWrapping;
  grille.texture.anisotropy = 4;
  const accentMaterial = lit({ color: accent, emissive: accent, emissiveIntensity: 1.4, roughness: 0.4 });
  const helmet = lit({ color: accent, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.1 });
  const wheel = createWheelMaterials(envMap, accent, paint);
  const materials: CarMaterials = {
    // Gentle metallic paint: fine flake under a sharp clear coat.
    paint: metallicPaint(lit({ map: livery.texture, roughness: 0.28, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1 })),
    trim: lit({ map: carbonTexture(), roughness: 0.42, metalness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.3 }),
    accent: accentMaterial,
    wheel: wheel.materials,
    alloy: lit({ color: 0xaab2bd, roughness: 0.38, metalness: 0.9, envMapIntensity: 1, side: THREE.DoubleSide }),
    dark: lit({ color: 0x08090c, roughness: 0.6 }),
    hub: lit({ color: 0x3a3e45, roughness: 0.4, metalness: 0.85 }),
    // Smoked glass: dark, with the stadium lights sharp on it.
    glass: lit({ color: 0x0a1118, roughness: 0.04, metalness: 0.3, transparent: true, opacity: 0.72, depthWrite: false, envMapIntensity: 1 }),
    helmet,
    badge: new THREE.MeshBasicMaterial({ map: badge.texture, transparent: true, depthWrite: false }),
    display: new THREE.MeshBasicMaterial({ map: speed.texture, transparent: true, depthWrite: false }),
    // Piano black: deep black under a sharp clear coat, inside the tail's recess.
    piano: lit({ color: 0x030304, roughness: 0.1, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 0.7 }),
    housing: lit({ color: 0x08090c, roughness: 0.6, side: THREE.DoubleSide }),
    grille: lit({ map: grille.texture, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.4 }),
    // Satin near-black for the floor and its fins: darker than the carbon, still clear of the road.
    floor: lit({ color: 0x1a1b1e, roughness: 0.62, metalness: 0.1, clearcoat: 0.25, clearcoatRoughness: 0.45 }),
    brake,
    brakeGlow,
  };
  const colors = { paint, accent };
  const repaint = () => {
    drawLivery(livery.context, colors.paint, colors.accent);
    livery.texture.needsUpdate = true;
  };
  repaint();
  let shownSpeed = -1;
  drawSpeed(speed.canvas, 0);
  return {
    materials,
    setPaint(value: string) {
      if (value === colors.paint) return;
      colors.paint = value;
      wheel.setPaint(value);
      repaint();
    },
    setAccent(value: string) {
      if (value === colors.accent) return;
      colors.accent = value;
      accentMaterial.color.set(value);
      accentMaterial.emissive.set(value);
      helmet.color.set(value);
      wheel.setAccent(value);
      repaint();
    },
    /** Brings the brake lights toward fully on (braking) or tail-light dim over a tenth of a second; a `dt` of 1 or more sets them at once. */
    setBrake(on: boolean, dt: number) {
      const next = THREE.MathUtils.clamp(braking + (on ? 1 : -1) * (dt / BRAKE_FADE), 0, 1);
      if (next === braking) return;
      braking = next;
      brake.color.copy(BRAKE_RED).multiplyScalar(TAIL_DIM + (1 - TAIL_DIM) * braking);
      brakeGlow.opacity = 0.75 * braking;
    },
    setSpeed(value: number) {
      const rounded = Math.round(value);
      if (rounded === shownSpeed) return;
      shownSpeed = rounded;
      drawSpeed(speed.canvas, rounded);
      speed.texture.needsUpdate = true;
    },
  };
}

/** The speed display's texture in pixels, room for the three digits and their glow; the body shows it at 0.003125 m a pixel. */
export const SPEED_PANEL = [160, 68];

/** One see-through material for the personal-best ghost: the road marking colour at 20% (palette.ts). */
export function createGhostMaterials(): CarMaterials {
  const ghost = new THREE.MeshBasicMaterial({ color: ROAD_MARKING, transparent: true, opacity: 0.2, depthWrite: false });
  const wheel = { rubber: ghost, rim: ghost, lip: ghost, glow: ghost };
  return { paint: ghost, trim: ghost, accent: ghost, wheel, alloy: ghost, dark: ghost, glass: ghost, helmet: ghost };
}

/** The radius the wheels are shown rolling at, in metres. */
export const WHEEL_RADIUS = 0.44;

// Each wheel sits in by the body's fixed narrowing, so the gaps to the body stay as they were (carShape.ts).
const [FRONT, REAR] = CAR_WHEELS;
/** Where the rear arms leave the rear section: in with its side. */
const REAR_ARM_X = 0.5 - NARROW;

/** Open-wheel time-attack car. Forward is +Z, wheels rest on y = 0. */
export function buildCar(m: CarMaterials, wheelGeometry: WheelGeometry) {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, shadow = true) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = shadow;
    body.add(mesh);
    return mesh;
  };
  buildBody(m, add);

  // Exposed wheels: the spinning part sits in a pivot that steers; the caliper stays with the pivot.
  const wheels: THREE.Object3D[] = [],
    steering: THREE.Object3D[] = [],
    spokes: THREE.Object3D[] = [],
    blurs: THREE.Object3D[] = [];
  for (const [z, track, radius, half, front] of [
    [FRONT.z, FRONT.track, FRONT.radius, FRONT.half, 1],
    [REAR.z, REAR.track, REAR.radius, REAR.half, 0],
  ]) {
    for (const side of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.set(side * track, radius, z);
      const wheel = buildWheel(wheelGeometry, m.wheel, radius, half, side);
      pivot.add(wheel.spin);
      if (wheel.caliper) pivot.add(wheel.caliper);
      group.add(pivot);
      wheels.push(wheel.spin);
      spokes.push(wheel.spokes);
      if (wheel.blur) blurs.push(wheel.blur);
      if (front) steering.push(pivot);
      // Wishbones: an upper and a lower pair of slim arms from the tub to the upright.
      // The rear pair leaves the wide tub's side wall.
      const inner = side * (front ? 0.12 : REAR_ARM_X),
        spread = front ? 0.16 : 0.24,
        upright = side * (track - half);
      const arms: [number[], number[]][] = [];
      for (const dy of [0.09, -0.11])
        for (const dz of [spread, -spread]) arms.push([[inner, radius + dy * 0.5, z + dz], [upright, radius + dy, z]]);
      // Each arm runs on into a hub in the wheel, which steers with it (carHubs.ts).
      buildSuspension({ body, pivot, arms, half, side, trim: m.trim, hub: m.hub ?? m.trim, steers: Boolean(front) });
    }
  }
  /** 0 shows the spokes sharp; rising to 1 a smeared disc takes over so fast spokes do not strobe. */
  const spinBlur = (amount: number) => {
    if (!m.wheel.blur) return;
    m.wheel.blur.opacity = amount;
    blurs.forEach((blur) => (blur.visible = amount > 0));
    spokes.forEach((part) => (part.visible = amount < 1));
  };
  return {
    group,
    body,
    wheels,
    steering,
    spinBlur,
    /** Shows the wheels rolling: how far they have turned in radians, their speed in m/s, and the steering from -1 to 1. */
    roll(turned: number, speed: number, steer: number) {
      wheels.forEach((wheel) => (wheel.rotation.x = turned));
      steering.forEach((pivot) => (pivot.rotation.y = -steer * 0.36));
      // Spokes start to strobe near 15 m/s; the smear is fully in by then.
      spinBlur(Math.min(1, Math.max(0, (Math.abs(speed) - 6) / 10)));
    },
  };
}