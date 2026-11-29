import * as THREE from "three";
import { DEEPER_TEAL, PRIMARY, SECONDARY } from "./palette.ts";
import type { SkyName } from "./track.ts";
import { FOOT_H, buildGateGeometry, buildPiers, type GateGeometry } from "./gateShape.ts";
import { backWordGeometry, gateWord } from "./gateText.ts";

export type GateKind = "start" | "checkpoint" | "finish";

const NAVY = 0x16264a,
  FOOT_GREY = 0xc3c8d0;
/** The band's colour and its darker chevrons; the checkpoint's white band has its chevrons in its word's light grey. */
const BANDS: Record<GateKind, { base: number; dark: number }> = {
  // The start: the secondary colour, its word and chevrons in deeper teal (palette.ts).
  start: { base: SECONDARY, dark: DEEPER_TEAL },
  checkpoint: { base: 0xffffff, dark: 0x949cab },
  finish: { base: 0xf02a30, dark: 0x8a1218 },
};
/** The word on each band, in its chevrons' paint. */
const LETTERS: Record<GateKind, number> = { start: BANDS.start.dark, checkpoint: BANDS.checkpoint.dark, finish: BANDS.finish.dark };
const GLOWS: Record<GateKind, number> = { start: SECONDARY, checkpoint: 0x2f8bff, finish: 0xff2b3a };
/** The band's own glow, a share of its paint: keeps its true colour in daylight and readable at night. */
const BAND_GLOW: Record<SkyName, number> = { midday: 0.6, afternoon: 0.6, sunset: 0.65, dusk: 0.7, night: 0.75 };
/** Where the underside lights' wave stands, 0 to 1 along the row; once round every two seconds, for every arch. */
const GATE_TIME = { value: 0 };
const tickWave = () => void (GATE_TIME.value = (performance.now() % 2000) / 2000);

/**
 * The band's panels, chevrons and outline, worked out per pixel from where on the circle the point lies,
 * so they stay exact whatever the mesh: `aGate` is the circle's centre height, the band's inner radius and its thickness.
 */
const BAND_HEAD = /* glsl */ `
uniform vec3 gateBase;
uniform vec3 gateDark;
uniform vec3 gateNavy;
uniform float gateGlow;
uniform sampler2D gateText;
uniform vec3 gateTextColor;
uniform float gateTextAspect;
uniform float gateClearTop;
varying vec3 vGatePos;
varying vec3 vGateDims;
const float GATE_FOOT = ${FOOT_H.toFixed(3)};
float gateStep(float edge, float x) {
  float aa = max(fwidth(x), 1e-4);
  return smoothstep(edge - aa, edge + aa, x);
}
`;
const BAND_COLOR = /* glsl */ `
#include <color_fragment>
{
  float yc = vGateDims.x, inner = vGateDims.y, T = vGateDims.z;
  vec2 p = vec2(vGatePos.x, vGatePos.y - yc);
  float r = length(p), a = atan(p.x, p.y);
  // Along the band's middle line, and across it from that line, in metres.
  float rMid = inner + 0.5 * T;
  float aEnd = acos(clamp((GATE_FOOT - yc) / rMid, -1.0, 1.0));
  float L = 2.0 * aEnd * rMid;
  float along = (a + aEnd) * rMid;
  float n = abs(r - rMid);
  // Six equal panels, split by thin, slightly darker seams straight across the band.
  float panel = L / 6.0;
  float k = floor(along / panel + 0.5);
  float seam = (1.0 - gateStep(0.02, abs(along - k * panel))) * step(0.5, k) * step(k, 5.5);
  // Four chevrons up from each foot, square to the band and pointing up it to the top, both sides mirrored.
  // They start clear of the slanted cut where the band stands on its foot. Each is the down-pointing one turned half round
  // its own centre: the same place, size and spacing (the 0.324 T keeps each centre where it was).
  float s = (aEnd - abs(a)) * rMid;
  float aIn = acos(clamp((GATE_FOOT - yc) / inner, -1.0, 1.0));
  float q = s + 0.9 * n - (aEnd - aIn) * rMid - 0.574 * T;
  float period = 0.7 * T, width = 0.26 * T;
  float row = floor(q / period), f = q - row * period;
  float aq = max(fwidth(q), 1e-4);
  float stripe = smoothstep(-aq, aq, f) * (1.0 - smoothstep(width - aq, width + aq, f));
  float chevron = stripe * step(0.0, row) * step(row, 3.5) * (1.0 - gateStep(0.36 * T, n));
  vec3 paint = mix(gateBase, gateDark, chevron);
  // The start's band has no seam at its top centre, so its word sits on one clean panel.
  seam *= 1.0 - gateClearTop * step(2.5, k) * step(k, 3.5);
  paint *= 1.0 - 0.14 * seam;
  // The word at the top centre, bent along the band and read left to right by drivers coming towards it.
  vec2 wordUv = vec2(0.5 - a * rMid / (T * gateTextAspect), 0.5 + (r - rMid) / T);
  float letters = texture2D(gateText, wordUv).a * step(0.0, wordUv.x) * step(wordUv.x, 1.0);
  paint = mix(paint, gateTextColor, letters);
  // A thin dark outline along the outer and inner edges.
  float outline = 1.0 - gateStep(0.035, 0.5 * T - n);
  diffuseColor.rgb = mix(paint, gateNavy, outline);
}
`;

function bandMaterial(kind: GateKind, sky: SkyName, anisotropy: number) {
  const { base, dark } = BANDS[kind];
  const word = gateWord(kind, anisotropy);
  // Painted metal with a gentle sheen, lit from within a little so its colour holds in shade and at night.
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.gateBase = { value: new THREE.Color(base) };
    shader.uniforms.gateDark = { value: new THREE.Color(dark) };
    shader.uniforms.gateNavy = { value: new THREE.Color(NAVY) };
    shader.uniforms.gateGlow = { value: BAND_GLOW[sky] };
    shader.uniforms.gateText = { value: word.texture };
    shader.uniforms.gateTextColor = { value: new THREE.Color(LETTERS[kind]) };
    shader.uniforms.gateTextAspect = { value: word.aspect };
    shader.uniforms.gateClearTop = { value: kind === "start" ? 1 : 0 };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec3 aGate;\nvarying vec3 vGatePos;\nvarying vec3 vGateDims;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGatePos = position;\nvGateDims = aGate;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\n" + BAND_HEAD)
      .replace("#include <color_fragment>", BAND_COLOR)
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance = diffuseColor.rgb * gateGlow;");
  };
  material.customProgramCacheKey = () => "gate-band";
  return material;
}

/** The underside lights: one glow, its brightness a soft wave along the row between off and full, by the shared clock. */
// Unlit and never brighter than its own colour: no light, sheen or overflow tints it, so the wave only scales its strength.
function glowMaterial(color: number) {
  const material = new THREE.MeshBasicMaterial({ color });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.gateTime = GATE_TIME;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aWave;\nuniform float gateTime;\nvarying float vGlow;")
      .replace(
        "#include <begin_vertex>",
        // aWave below zero: a steady light.
        // One bright peak about five lights wide, fading evenly to off on both sides; it wraps round the row seamlessly.
        "#include <begin_vertex>\nfloat gateD = fract(aWave - gateTime + 0.5) - 0.5;\nvGlow = aWave < 0.0 ? 1.0 : exp(-gateD * gateD / 0.0256);",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vGlow;")
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb *= vGlow;");
  };
  material.customProgramCacheKey = () => "gate-glow";
  return material;
}

/**
 * Builds every start, checkpoint and finish arch on a track from one shape, one set of parts per road width, and one
 * material for each colour, shared by every arch.
 */
export function createGateKit(sky: SkyName, anisotropy = 1) {
  const navy = new THREE.MeshStandardMaterial({ color: NAVY, roughness: 0.55, metalness: 0.15 });
  const grey = new THREE.MeshStandardMaterial({ color: FOOT_GREY, roughness: 0.55, metalness: 0.1 });
  const kinds: GateKind[] = ["start", "checkpoint", "finish"];
  const bands = Object.fromEntries(kinds.map((kind) => [kind, bandMaterial(kind, sky, anisotropy)])) as Record<GateKind, THREE.MeshStandardMaterial>;
  // The word on the arch's navy back, in the band's paint and finish, glowing as the band does.
  const backWords = Object.fromEntries(
    kinds.map((kind) => [
      kind,
      new THREE.MeshStandardMaterial({
        color: LETTERS[kind],
        map: gateWord(kind, anisotropy).texture,
        emissive: LETTERS[kind],
        emissiveIntensity: BAND_GLOW[sky],
        roughness: 0.45,
        metalness: 0,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    ]),
  ) as Record<GateKind, THREE.MeshStandardMaterial>;
  const backShapes = new Map<string, THREE.BufferGeometry>();
  const lights = { start: glowMaterial(GLOWS.start), checkpoint: glowMaterial(GLOWS.checkpoint), finish: glowMaterial(GLOWS.finish) },
    // A cleared checkpoint's lights: the primary colour (palette.ts).
    cleared = glowMaterial(PRIMARY);
  const shapes = new Map<number, GateGeometry>();

  /** One arch of a kind over road `half` metres wide each side, its road `drop` metres over the ground. */
  function build(kind: GateKind, half: number, drop: number) {
    const key = Math.round(half * 100);
    let parts = shapes.get(key);
    if (!parts) shapes.set(key, (parts = buildGateGeometry(half)));
    const group = new THREE.Group();
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, shadow = true) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = shadow;
      group.add(mesh);
      return mesh;
    };
    add(parts.band, bands[kind]);
    const backKey = `${kind}:${key}`;
    let back = backShapes.get(backKey);
    if (!back) {
      const { inner, t, yc, depth } = parts.size;
      backShapes.set(backKey, (back = backWordGeometry(inner + t / 2, yc, t, gateWord(kind, anisotropy).aspect, depth / 2 + 0.004)));
    }
    add(back, backWords[kind], false);
    add(parts.dark, navy);
    add(parts.light, grey);
    const glowing = add(parts.glow, lights[kind], false);
    // The wave's clock moves on as the lights are drawn: one number for every arch.
    glowing.onBeforeRender = tickWave;
    // On raised road, a navy pier carries each foot down to the ground.
    if (drop > 0.4) add(buildPiers(parts.size, drop), navy);
    return {
      group,
      /** A checkpoint's lights turn the primary colour once it is cleared. */
      setPassed(passed: boolean) {
        glowing.material = passed ? cleared : lights[kind];
      },
    };
  }
  return build;
}

export type Gate = ReturnType<ReturnType<typeof createGateKit>>;