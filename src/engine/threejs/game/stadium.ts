import * as THREE from "three";
import { LIGHT_TEAL, css } from "./palette.ts";
import { paint } from "./stagePaint.ts";
import { createBillboards } from "./billboards.ts";
import { STEADY, lampAt, lampSeed } from "./menuLights.ts";
import { MOTES, createMotes } from "./menuMotes.ts";
import { createUiCover } from "./uiCover.ts";

/**
 * The menu stadium: now only the green particles by the horizon (menuMotes.ts). The two glowing arena rings and the
 * floodlight pairs above the main ring (each bar with its own twinkling star flare, menuLights.ts) are still laid out,
 * as the particles follow their path, but are no longer drawn. It is laid out from the menu camera's own view, so its rings always cross the whole
 * screen and leave it at both edges, at set heights, on any window size. Everything stands at one depth
 * in the scene, so the glossy floor mirrors it as before.
 *
 * Screen positions: u across (0 left edge, 1 right edge), v down (0 top, 1 bottom); sizes are fractions
 * of the screen's height, so the stadium keeps its proportions.
 */

/** A ring on screen: highest at `peakU`, at height `peak`; at `left` and `right` on the edges. */
export interface Arc {
  peakU: number;
  peak: number;
  left: number;
  right: number;
}

export interface StadiumLayout {
  ring: Arc;
  /** "left": the pairs run on from the left edge; "centre": a pair in the middle, the others mirrored about it. */
  lamps: "left" | "centre";
  /** The main ring dims a little toward the left (home group). */
  dimLeft: boolean;
  /** Pairs whose centre lies left of this u stay dark: they would sit behind a left-hand panel. */
  lampsFrom?: number;
}

/**
 * Home group (home, Style, Settings): the main ring runs between the logo and the buttons, enters at the left
 * edge 29.5% down, is highest (23%) over the car at `carU` and leaves the right edge still high (24%).
 */
export const homeLayout = (carU: number, height: number): StadiumLayout => ({
  // On short windows the buttons start higher (their top is about 41.7% - 72 px down): the ring stays 2% above them.
  ring: { peakU: carU, peak: 0.23, left: Math.min(0.295, 0.417 - 72 / height - 0.02), right: 0.24 },
  lamps: "left",
  dimLeft: true,
});

/**
 * Campaign group (Campaign, Multiplayer): centred and symmetrical, highest mid-screen 49.5% down, 54.5% at both
 * edges: high enough over the floor that the lights and their reflection stand well apart.
 */
export const CENTRE_LAYOUT: StadiumLayout = {
  ring: { peakU: 0.5, peak: 0.495, left: 0.545, right: 0.545 },
  lamps: "centre",
  dimLeft: false,
};

/** Tall screens: centred under the menus, above the car. */
export const PORTRAIT_LAYOUT: StadiumLayout = {
  ring: { peakU: 0.5, peak: 0.555, left: 0.585, right: 0.585 },
  lamps: "centre",
  dimLeft: false,
};

const SAMPLES = 180,
  U_FROM = -0.12,
  U_TO = 1.12,
  /** View depth everything stands at, in metres. */
  DEPTH = 120,
  MAX_PAIRS = 16;
const RING_MAIN = 0.036,
  RING_SECOND = 0.03,
  /** The second ring runs this far under the main one. */
  SECOND_DROP = 0.055;
const PAIR_SPACING = 0.267,
  PAIR_GAP = 0.07,
  PAIR_LIFT = 0.03,
  /** On the home group the first pair stands this far along the ring from the left edge. */
  FIRST_PAIR = 0.206;

const additive = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false } as const;
const smooth = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** Glow band: a crisp cyan-white core inside a soft light-blue halo. */
const ringTexture = () =>
  paint(4, 256, (context) => {
    const gradient = context.createLinearGradient(0, 0, 0, 256);
    gradient.addColorStop(0, "rgba(92,200,240,0)");
    gradient.addColorStop(0.25, "rgba(92,200,240,0.07)");
    gradient.addColorStop(0.42, "rgba(92,200,240,0.3)");
    gradient.addColorStop(0.46, "rgba(221,246,255,1)");
    gradient.addColorStop(0.54, "rgba(221,246,255,1)");
    gradient.addColorStop(0.58, "rgba(92,200,240,0.3)");
    gradient.addColorStop(0.75, "rgba(92,200,240,0.07)");
    gradient.addColorStop(1, "rgba(92,200,240,0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 4, 256);
  });

/** A star flare: small white core, a few thin sharp rays and a soft glow. */
const flareTexture = () =>
  paint(256, 256, (context) => {
    const glow = context.createRadialGradient(128, 128, 0, 128, 128, 128);
    glow.addColorStop(0, "rgba(255,255,255,1)");
    glow.addColorStop(0.04, "rgba(255,255,255,1)");
    glow.addColorStop(0.1, "rgba(200,236,255,0.4)");
    glow.addColorStop(0.35, "rgba(92,200,240,0.06)");
    glow.addColorStop(1, "rgba(92,200,240,0)");
    context.fillStyle = glow;
    context.fillRect(0, 0, 256, 256);
    context.globalCompositeOperation = "lighter";
    for (const [rotation, length, width, alpha] of [
      [0, 1, 0.012, 0.95],
      [Math.PI / 2, 0.55, 0.014, 0.7],
      [Math.PI / 4, 0.32, 0.014, 0.45],
      [-Math.PI / 4, 0.32, 0.014, 0.45],
    ]) {
      context.save();
      context.translate(128, 128);
      context.rotate(rotation);
      context.scale(length, width);
      const ray = context.createRadialGradient(0, 0, 0, 0, 0, 128);
      ray.addColorStop(0, `rgba(235,248,255,${alpha})`);
      ray.addColorStop(1, "rgba(235,248,255,0)");
      context.fillStyle = ray;
      context.beginPath();
      context.arc(0, 0, 128, 0, Math.PI * 2);
      context.fill();
      context.restore();
    }
  });

/**
 * The one lamp design every floodlight bar uses, on every screen: bar and flare sizes (fractions of the
 * screen's height) and brightness. Nothing varies per bar but its place and its lean along the ring.
 */
const LAMP = { bar: 0.083, barOpacity: 0.88, flare: 0.13, flareOpacity: 0.95 } as const;

/** A short rounded lamp bar with a soft light-blue glow. */
const barTexture = () =>
  paint(128, 48, (context) => {
    context.shadowColor = "rgba(92,200,240,0.9)";
    context.shadowBlur = 12;
    context.fillStyle = "#f2fbff";
    context.beginPath();
    context.roundRect(24, 17, 80, 14, 7);
    context.fill();
    context.shadowBlur = 0;
    context.fill();
  });

/** An empty band of quads along a curve, filled in by the layout. */
function ribbon() {
  const count = (SAMPLES + 1) * 2,
    uvs: number[] = [],
    indices: number[] = [];
  for (let i = 0; i <= SAMPLES; i++) {
    uvs.push(i / SAMPLES, 0, i / SAMPLES, 1);
    if (i < SAMPLES) indices.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

/** A curve on screen, sampled in screen-height units (x across, y down), with its length so far at each sample. */
function trace(arc: Arc, aspect: number, drop = 0) {
  const xs: number[] = [],
    ys: number[] = [],
    run: number[] = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const u = U_FROM + ((U_TO - U_FROM) * i) / SAMPLES,
      d = u - arc.peakU,
      span = d < 0 ? arc.peakU : 1 - arc.peakU,
      edge = d < 0 ? arc.left : arc.right;
    xs.push(u * aspect);
    ys.push(arc.peak + (edge - arc.peak) * (d / span) ** 2 + drop);
    run.push(i ? run[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]) : 0);
  }
  return { xs, ys, run };
}
type Path = ReturnType<typeof trace>;

/** The unit direction along the path at a sample. */
function tangentAt(path: Path, i: number) {
  const a = Math.max(0, i - 1),
    b = Math.min(SAMPLES, i + 1);
  const tx = path.xs[b] - path.xs[a],
    ty = path.ys[b] - path.ys[a],
    length = Math.hypot(tx, ty);
  return [tx / length, ty / length] as const;
}

/** The green particles' glow and brightness. */
const MOTE_OPACITY = 0.8;
const moteTexture = () =>
  paint(32, 32, (context) => {
    const gradient = context.createRadialGradient(16, 16, 0, 16, 16, 16);
    gradient.addColorStop(0, css(0xffffff, 1));
    gradient.addColorStop(0.3, css(LIGHT_TEAL, 0.55));
    gradient.addColorStop(1, css(LIGHT_TEAL, 0));
    context.fillStyle = gradient;
    context.fillRect(0, 0, 32, 32);
  });

const reducedMotion = typeof window !== "undefined" ? window.matchMedia?.("(prefers-reduced-motion: reduce)") : undefined;

/** `canvas` is the game's own: the green particles appear only where no menu covers it. */
export function createStadium(canvas: HTMLCanvasElement) {
  const covered = createUiCover(canvas);
  /** The part the floor mirrors. */
  const group = new THREE.Group();
  const ringMaterial = new THREE.MeshBasicMaterial({ map: ringTexture(), vertexColors: true, side: THREE.DoubleSide, ...additive });
  const main = new THREE.Mesh(ribbon(), ringMaterial),
    second = new THREE.Mesh(ribbon(), ringMaterial);
  for (const mesh of [main, second]) mesh.frustumCulled = false;
  // The rings, floodlight bars and their flares are not drawn (taken out of the menus): their path is still worked out,
  // as the particles drift along under it.

  const bar = barTexture();
  // Every bar's flare and every green particle: one shared material each, drawn in one go.
  const flares = createBillboards("stadium-flares", flareTexture(), MAX_PAIRS * 2, LAMP.flareOpacity),
    motes = createBillboards("stadium-motes", moteTexture(), MOTES, MOTE_OPACITY),
    moteLife = createMotes(),
    lamps = Array.from({ length: MAX_PAIRS * 2 }, (_, k) => lampSeed(k)),
    flareAt = Array.from({ length: MAX_PAIRS * 2 }, () => null as THREE.Vector3 | null);
  /** The floor's copy of the particles, and a spare point for finding where a reflection shows. */
  let moteMirror: THREE.InstancedMesh | null = null;
  const mirrored = new THREE.Vector3();
  let flareSize = 0,
    clock = 0,
    shown = { aspect: 1, perHeight: 1, ring: null as Path | null };
  group.add(motes.mesh);
  type Lamps = { bars: THREE.Sprite[] };
  const pairs = Array.from({ length: MAX_PAIRS }, (_, i) => {
    // Each pair leans with the ring, so it has its own copy of the shared bar material; only its rotation differs.
    const material = new THREE.SpriteMaterial({ map: bar, opacity: LAMP.barOpacity, ...additive });
    const bars = [0, 1].map((j) => {
      const sprite = new THREE.Sprite(material);
      sprite.name = `stadium-lamp-${i}-${j}`;
      return sprite;
    });
    return { bars, mirror: null as Lamps | null };
  });

  // Screen to scene.
  const point = new THREE.Vector3(),
    toLocal = new THREE.Matrix4();
  let camera: THREE.PerspectiveCamera;
  /** A point on screen at the stadium's depth, in the stage's own space. */
  const atDepth = (u: number, v: number, out: THREE.Vector3) => {
    out.set(2 * u - 1, 1 - 2 * v, 0.5).applyMatrix4(camera.projectionMatrixInverse);
    return out.multiplyScalar(DEPTH / -out.z).applyMatrix4(camera.matrixWorld).applyMatrix4(toLocal);
  };

  function fill(mesh: THREE.Mesh, path: Path, aspect: number, half: number, place: typeof atDepth, glow: (u: number) => number) {
    const positions = mesh.geometry.getAttribute("position") as THREE.BufferAttribute,
      colors = mesh.geometry.getAttribute("color") as THREE.BufferAttribute;
    for (let i = 0; i <= SAMPLES; i++) {
      const [tx, ty] = tangentAt(path, i);
      // Straight out from the curve, toward the top of the screen.
      const nx = ty,
        ny = -tx;
      for (const [k, side] of [
        [0, -1],
        [1, 1],
      ]) {
        place((path.xs[i] + nx * half * side) / aspect, path.ys[i] + ny * half * side, point);
        positions.setXYZ(i * 2 + k, point.x, point.y, point.z);
        const g = glow(path.xs[i] / aspect);
        colors.setXYZ(i * 2 + k, g, g, g);
      }
    }
    positions.needsUpdate = colors.needsUpdate = true;
  }

  /** The place and direction at a length along the path. */
  function along(path: Path, s: number) {
    let i = 0;
    while (i < SAMPLES - 1 && path.run[i + 1] < s) i++;
    const t = (s - path.run[i]) / Math.max(1e-6, path.run[i + 1] - path.run[i]);
    const tx = path.xs[i + 1] - path.xs[i],
      ty = path.ys[i + 1] - path.ys[i],
      length = Math.hypot(tx, ty);
    return { x: path.xs[i] + tx * t, y: path.ys[i] + ty * t, tx: tx / length, ty: ty / length };
  }
  /** The length along the path at a place across the screen. */
  const lengthAt = (path: Path, u: number) => {
    const f = ((u - U_FROM) / (U_TO - U_FROM)) * SAMPLES,
      i = Math.min(SAMPLES - 1, Math.floor(f));
    return path.run[i] + (path.run[i + 1] - path.run[i]) * (f - i);
  };

  const api = {
    group,
    /** Finds the floor's mirrored copies of the lamps and particles: dimmer, the lamps' light smeared down the floor. */
    bind(reflection: THREE.Object3D) {
      pairs.forEach((pair, i) => {
        pair.mirror = { bars: [0, 1].map((j) => reflection.getObjectByName(`stadium-lamp-${i}-${j}`) as THREE.Sprite) };
      });
      flares.mirror(reflection.getObjectByName("stadium-flares") as THREE.InstancedMesh, LAMP.flareOpacity * 0.4, 1.8);
      moteMirror = reflection.getObjectByName("stadium-motes") as THREE.InstancedMesh;
      motes.mirror(moteMirror, MOTE_OPACITY * 0.4, 1);
    },
    /** Twinkles the floodlights and moves the green particles on by `dt` seconds of real time. */
    update(dt: number) {
      const { ring, aspect, perHeight } = shown;
      if (!ring) return;
      const still = reducedMotion?.matches ?? false;
      clock += dt;
      flareAt.forEach((at, k) => {
        const look = still ? STEADY : lampAt(lamps[k], clock);
        flares.set(k, at, flareSize * look.scale, look.bright);
      });
      flares.commit();
      // The particles' band runs under the second ring, by the green horizon.
      const top = (u: number) => ring.ys[Math.round(((u - U_FROM) / (U_TO - U_FROM)) * SAMPLES)] + SECOND_DROP + 0.035;
      // A spot is free when neither the particle nor its reflection on the floor would sit on a menu.
      moteMirror?.updateWorldMatrix(true, false);
      const free = (u: number, lift: number) => {
        const v = top(u) + lift;
        if (u < 0.02 || u > 0.98 || covered(u, v)) return false;
        if (!moteMirror) return true;
        const seen = atDepth(u, v, mirrored).applyMatrix4(moteMirror.matrixWorld).project(camera);
        return !covered((seen.x + 1) / 2, (1 - seen.y) / 2);
      };
      moteLife.step(dt, still, aspect, free);
      for (let i = 0; i < MOTES; i++) {
        const mote = moteLife.view(i, still);
        motes.set(i, mote && atDepth(mote.u, top(mote.u) + mote.lift, point), mote ? mote.size * perHeight : 0, mote?.alpha ?? 0);
      }
      motes.commit();
    },
    /** Lays the stadium out for the camera as it now stands. */
    layout(view: THREE.PerspectiveCamera, aspect: number, plan: StadiumLayout) {
      camera = view;
      camera.updateMatrixWorld();
      group.updateWorldMatrix(true, false);
      toLocal.copy(group.matrixWorld).invert();
      const ring = trace(plan.ring, aspect),
        under = trace(plan.ring, aspect, SECOND_DROP);
      const mainGlow = (u: number) => (plan.dimLeft ? 0.75 + 0.25 * smooth(0, 0.55, u) : 0.95);
      fill(main, ring, aspect, RING_MAIN / 2, atDepth, mainGlow);
      fill(second, under, aspect, RING_SECOND / 2, atDepth, (u) => 0.9 * mainGlow(u));

      // The pairs: evenly spaced along the main ring, each the same small way straight out from it.
      const end = ring.run[SAMPLES],
        places: Array<{ s: number }> = [];
      if (plan.lamps === "left") {
        for (let s = lengthAt(ring, 0) + FIRST_PAIR; s < end; s += PAIR_SPACING) places.push({ s });
      } else {
        const middle = lengthAt(ring, 0.5);
        for (let k = -MAX_PAIRS; k <= MAX_PAIRS; k++) {
          const s = middle + k * PAIR_SPACING;
          if (s > 0 && s < end) places.push({ s });
        }
      }
      const perHeight = (2 * DEPTH * Math.tan((camera.fov * Math.PI) / 360)) / camera.zoom;
      // Under a left-hand panel (Style, Settings) the pairs there stay dark; the others keep their places.
      const lit = places.filter((place) => along(ring, place.s).x / aspect >= (plan.lampsFrom ?? 0));
      shown = { aspect, perHeight, ring };
      // Every bar gives off the same star flare, centred on it (drawn, twinkling, by update).
      flareSize = LAMP.flare * perHeight;
      pairs.forEach((pair, i) => {
        const place = lit[i],
          shown = Boolean(place) && i < MAX_PAIRS;
        const mirror = pair.mirror;
        for (const sprite of [...pair.bars, ...(mirror ? mirror.bars : [])]) sprite.visible = shown;
        pair.bars.forEach((_, j) => (flareAt[i * 2 + j] = null));
        if (!place) return;
        const { x, y, tx, ty } = along(ring, place.s);
        const cx = x + ty * PAIR_LIFT,
          cy = y - tx * PAIR_LIFT,
          lean = Math.atan2(-ty, tx);
        (pair.bars[0].material as THREE.SpriteMaterial).rotation = lean;
        if (mirror) (mirror.bars[0].material as THREE.SpriteMaterial).rotation = -lean;
        pair.bars.forEach((sprite, j) => {
          const side = j ? 1 : -1;
          atDepth((cx + tx * side * (PAIR_GAP / 2)) / aspect, cy + ty * side * (PAIR_GAP / 2), sprite.position);
          sprite.scale.set(LAMP.bar * perHeight, LAMP.bar * 0.375 * perHeight, 1);
          if (mirror) {
            mirror.bars[j].position.copy(sprite.position);
            mirror.bars[j].scale.set(sprite.scale.x, sprite.scale.y * 1.8, 1);
          }
          flareAt[i * 2 + j] = sprite.position.clone();
        });
      });
      // Drawn at once, so a new screen never shows a frame without its lights.
      api.update(0);
    },
  };
  return api;
}