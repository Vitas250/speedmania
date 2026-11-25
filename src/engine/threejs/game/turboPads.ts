import * as THREE from "three";
import { KERB, type Span, type Track } from "./track.ts";
import { gridSweep } from "./roadSweep.ts";

/** The turbo pads' surface colours; the kerbs along each pad take the same colour. */
export const YELLOW_TURBO = 0xffd21e,
  RED_TURBO = 0xd9252b;
const DARK_GREY = 0x34373d,
  WHITE = 0xf2f4f7,
  SEAM = 0xc4c9d0;
// Painted markings lie on the road surface; the offset keeps them from flickering against it.
const FLUSH = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };

/**
 * The grating and chevrons, worked out per pixel from where on the pad it lies, so nothing is stretched and no image is loaded.
 * `vTurbo` is [metres across from the centre line, metres along from the pad's start, the pad's half width there].
 */
const FRAGMENT_HEAD = /* glsl */ `
uniform vec3 turboBase;
uniform vec3 turboMark;
uniform vec3 turboSeam;
varying vec4 vTurbo;
// Square tiles of grating, each filled with fine ribs running along the road.
const float TILE = 0.6;
const float RIB = 0.07;
const float SEAM_WIDTH = 0.012;
// One row of chevrons every PERIOD metres: two double chevrons side by side, tips forward.
const float PERIOD = 10.0;
float band(float d, float width) {
  float aa = max(fwidth(d), 1e-4);
  return smoothstep(-aa, aa, d) * (1.0 - smoothstep(width - aa, width + aa, d));
}
float turboChevrons(vec4 t) {
  // As many whole rows as the pad holds, centred along it; each row's chevrons sit in the middle of its PERIOD.
  float rows = max(1.0, floor(t.w / PERIOD));
  float u = t.y - 0.5 * t.w + 0.5 * rows * PERIOD;
  if (u < 0.0 || u > rows * PERIOD) return 0.0;
  float y = mod(u, PERIOD) - 0.5 * PERIOD + 0.6;
  // Each side's chevron is mirrored from the distance off the centre line, which runs on smoothly across it:
  // no jump in the middle for the edge smoothing to smear into a line.
  float centre = 0.47 * t.z, reach = 0.38 * t.z;
  float x = abs(abs(t.x) - centre) / reach;
  float ax = max(fwidth(x), 1e-4);
  float inside = 1.0 - smoothstep(1.0 - ax, 1.0 + ax, x);
  float m = 0.0;
  for (int k = 0; k < 2; k++) m = max(m, band(y - float(k) * 2.6 + 3.0 * x, 1.6));
  return m * inside;
}
`;

const FRAGMENT_COLOR = /* glsl */ `
#include <color_fragment>
float turboH;
{
  vec2 metres = vTurbo.xy;
  float fw = max(fwidth(metres.x), fwidth(metres.y));
  // Fine detail fades to its average before it is small enough to shimmer.
  // Both are gone by the time a pixel covers half a rib or a seam's width, so neither breaks up into lines that come and go.
  float ribFade = 1.0 - smoothstep(0.15 * RIB, 0.35 * RIB, fw);
  float seamFade = 1.0 - smoothstep(0.5 * SEAM_WIDTH, 1.5 * SEAM_WIDTH, fw);
  // The tiles are set half a tile across, so the centre line falls in the middle of a tile, never on a seam.
  vec2 f = fract(metres / TILE + vec2(0.5, 0.0));
  float edge = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)) * TILE;
  float seamAa = max(fw, 1e-4);
  float seam = (1.0 - smoothstep(SEAM_WIDTH - seamAa, SEAM_WIDTH + seamAa, edge)) * seamFade + (1.0 - seamFade) * 0.05;
  float rib = 0.5 + 0.5 * cos(6.2831853 * metres.x / RIB);
  vec3 tint = mix(turboBase, turboMark, turboChevrons(vTurbo));
  tint *= mix(0.92, 0.8 + 0.2 * rib, ribFade);
  diffuseColor.rgb = mix(tint, turboSeam, seam * 0.75);
  turboH = (rib * ribFade * 0.0025) - seam * 0.002;
}
`;

// The ribs and seams catch the light: the surface's normal follows their tiny relief, worked out from screen-space slopes.
const FRAGMENT_NORMAL = /* glsl */ `
#include <normal_fragment_maps>
{
  vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
  vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
  float det = dot(sx, r1);
  vec2 dh = vec2(dFdx(turboH), dFdy(turboH));
  vec3 grad = sign(det) * (dh.x * r1 + dh.y * r2);
  normal = normalize(abs(det) * normal - grad);
}
`;

/** One brushed-metal grating material for every pad of a colour on the track. */
function turboMaterial(base: number, mark: number, envMap: THREE.Texture) {
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.42,
    metalness: 0.3,
    envMap,
    envMapIntensity: 0.6,
    emissive: base,
    emissiveIntensity: 0.12,
    ...FLUSH,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.turboBase = { value: new THREE.Color(base) };
    shader.uniforms.turboMark = { value: new THREE.Color(mark) };
    shader.uniforms.turboSeam = { value: new THREE.Color(SEAM) };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 turboUv;\nvarying vec4 vTurbo;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvTurbo = turboUv;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\n" + FRAGMENT_HEAD)
      .replace("#include <color_fragment>", FRAGMENT_COLOR)
      .replace("#include <normal_fragment_maps>", FRAGMENT_NORMAL);
  };
  material.customProgramCacheKey = () => "turbo-grating";
  return material;
}

/** The pads of one colour: the road's own surface between the kerbs, square across at each end. */
function padMesh(track: Track, spans: Span[], material: THREE.Material) {
  // The same points across as the asphalt under it, so the pad lies exactly on it.
  const geometry = gridSweep(
    track,
    spans,
    (s) => {
      const W = track.half(s) - KERB;
      return [
        [
          [-W, 0],
          [-0.18, 0],
          [0.18, 0],
          [W, 0],
        ],
      ];
    },
    { uv: true, clamp: true },
  );
  // Where each point lies on its pad: across, along from the pad's start, and the pad's half width there.
  const uv = geometry.getAttribute("aRoad");
  const pad = new Float32Array(uv.count * 4);
  for (let i = 0; i < uv.count; i++) {
    const lat = uv.getX(i),
      s = uv.getY(i);
    const span = spans.find((entry) => s >= entry.s0 - 0.01 && s <= entry.s1 + 0.01) ?? spans[0];
    pad.set([lat, s - span.s0, track.half(s) - KERB, span.s1 - span.s0], i * 4);
  }
  geometry.setAttribute("turboUv", new THREE.BufferAttribute(pad, 4));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}

/** Yellow pads with dark grey chevrons, Red Turbo pads with white ones, both on a metal grating from kerb to kerb. */
export function createTurboPads(track: Track, envMap: THREE.Texture) {
  const group = new THREE.Group();
  if (track.turbos.length) group.add(padMesh(track, track.turbos, turboMaterial(YELLOW_TURBO, DARK_GREY, envMap)));
  if (track.redTurbos.length) group.add(padMesh(track, track.redTurbos, turboMaterial(RED_TURBO, WHITE, envMap)));
  return group;
}

/** The turbo colour the kerbs take at `s`, or null off the pads. */
export function turboKerb(track: Track, s: number) {
  const on = (spans: Span[]) => spans.some((span) => s >= span.s0 && s < span.s1);
  return on(track.turbos) ? YELLOW_TURBO : on(track.redTurbos) ? RED_TURBO : null;
}