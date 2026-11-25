import * as THREE from "three";
import type { GateKind } from "./gates.ts";

/** The menus' and HUD's lettering, as bold upright capitals. */
const FONT = `"Segoe UI", Inter, "Helvetica Neue", Arial, sans-serif`;
const WORDS: Record<GateKind, string> = { start: "START", checkpoint: "CHECKPOINT", finish: "FINISH" };
/** Texture height in pixels, the band's height; the capitals fill this share of it. */
const HEIGHT = 256,
  CAP = 0.51,
  /** Stroke thickness as a share of the capitals' height, close to the chevrons' stripes. */
  BOLD = 0.27,
  /** Clear space between letters, as a share of their height. */
  SPACING = 0.18,
  /** The letters' lean: how far right the top sits per unit of height. 0 keeps them upright. */
  LEAN = 0,
  /** Working size the letters are drawn and measured at before they are scaled into the texture. */
  WORK = 360;

interface Ink {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** The box round the drawn pixels themselves, not the font's text box. */
function inkBox(context: CanvasRenderingContext2D, width: number, height: number): Ink {
  const pixels = context.getImageData(0, 0, width, height).data;
  let x0 = width,
    x1 = -1,
    y0 = height,
    y1 = -1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (pixels[(y * width + x) * 4 + 3] > 127) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return { x0, x1: x1 + 1, y0, y1: y1 + 1 };
}

/** One upright letter on its own canvas, all sharing a baseline, thickened by `line` pixels of stroke. */
function drawLetter(letter: string, line: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.ceil(WORK * 1.8);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.font = `900 ${WORK}px ${FONT}`;
  context.fillStyle = context.strokeStyle = "#fff";
  context.lineJoin = "round";
  context.textBaseline = "alphabetic";
  const x = WORK * 0.4,
    y = WORK * 1.3;
  if (line > 0) {
    context.lineWidth = line;
    context.strokeText(letter, x, y);
  }
  context.fillText(letter, x, y);
  return { canvas, ink: inkBox(context, canvas.width, canvas.height) };
}

/**
 * The word's letters as they are actually drawn: bolder, spaced evenly by their ink, then leaned about the word's
 * middle height, so its visual centre sits exactly in the middle of the canvas, both ways.
 */
function drawWord(text: string) {
  // How thick the font's own stem is, and how much stroke brings it up to BOLD.
  const plain = drawLetter("I", 0),
    cap = plain.ink.y1 - plain.ink.y0,
    stem = plain.ink.x1 - plain.ink.x0;
  const line = Math.max(0, (BOLD * cap - stem) / (1 - BOLD));
  const letters = [...text].map((letter) => drawLetter(letter, line));
  const y0 = Math.min(...letters.map((l) => l.ink.y0)),
    y1 = Math.max(...letters.map((l) => l.ink.y1)),
    inkH = y1 - y0,
    gap = SPACING * inkH;
  const wordW = letters.reduce((sum, l) => sum + l.ink.x1 - l.ink.x0, 0) + gap * (letters.length - 1);
  const scale = (CAP * HEIGHT) / inkH;
  // Room each side for the lean and the mipmaps' spread.
  const pad = Math.round(HEIGHT * 0.15);
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(wordW * scale + LEAN * inkH * scale) + 2 * pad;
  canvas.height = HEIGHT;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  // Upright word space (x along it, y down from the letters' top) into the texture: scaled, leaned about its middle, centred.
  const tx = canvas.width / 2 - (scale * wordW) / 2 + scale * LEAN * (inkH / 2),
    ty = HEIGHT / 2 - (scale * inkH) / 2;
  context.setTransform(scale, 0, -LEAN * scale, scale, tx, ty);
  let x = 0;
  for (const { canvas: source, ink } of letters) {
    const w = ink.x1 - ink.x0;
    context.drawImage(source, ink.x0, y0, w, inkH, x, 0, w, inkH);
    x += w + gap;
  }
  context.setTransform(1, 0, 0, 1, 0, 0);
  return { canvas, context };
}

export interface GateWord {
  /** White, its alpha the letters: mipmapped and filtered as sharply as the device allows. */
  texture: THREE.DataTexture;
  /** Width over height: the word's length along the band, in band heights. */
  aspect: number;
}

const words = new Map<GateKind, GateWord>();

/** Each word's texture, made once and shared by every arch on every track. */
export function gateWord(kind: GateKind, anisotropy: number): GateWord {
  let word = words.get(kind);
  if (word) return word;
  const { canvas, context } = drawWord(WORDS[kind]);
  // Pure white with the letters in alpha, rows flipped so the texture's top is the word's top: no dark fringes as it filters.
  const { width, height } = canvas,
    pixels = context.getImageData(0, 0, width, height).data,
    data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const to = ((height - 1 - y) * width + x) * 4;
      data[to] = data[to + 1] = data[to + 2] = 255;
      data[to + 3] = pixels[(y * width + x) * 4 + 3];
    }
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  word = { texture, aspect: width / height };
  words.set(kind, word);
  return word;
}

/**
 * The word for the arch's back, read from behind: a strip bent along the band's middle line, lying on the navy back face
 * at `z`, facing +z. Its texture runs left to right for a viewer behind the arch.
 */
export function backWordGeometry(rMid: number, yc: number, t: number, aspect: number, z: number) {
  const span = (t * aspect) / 2 / rMid,
    steps = 48,
    positions: number[] = [],
    uvs: number[] = [],
    index: number[] = [];
  for (let k = 0; k <= steps; k++) {
    const u = k / steps,
      a = -span + 2 * span * u;
    for (const [v, r] of [[0, rMid - t / 2], [1, rMid + t / 2]]) {
      positions.push(r * Math.sin(a), yc + r * Math.cos(a), z);
      uvs.push(u, v);
    }
    if (k) {
      const i = 2 * k;
      index.push(i - 2, i, i - 1, i - 1, i, i + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(new Array(positions.length / 3).fill(0).flatMap(() => [0, 0, 1]), 3));
  geometry.setIndex(index);
  return geometry;
}