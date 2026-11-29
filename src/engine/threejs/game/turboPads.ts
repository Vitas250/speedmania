import * as THREE from "three";
import { KERB, type Span, type Track } from "./track.ts";
import { gridSweep } from "./roadSweep.ts";
import { DEFAULT_BRIGHT, PRIMARY, ROAD, ROAD_LINES } from "./palette.ts";
import { FINE_LINES, FINE_LINES_NORMAL } from "./fineLines.ts";

/**
 * The turbo pads: one kind, the default colour at 80% over the road (its fine lines show through) with chevrons in the
 * default bright colour (palette.ts). The kerbs along a pad keep the default colour.
 */
const PAD = PRIMARY,
  ARROWS = DEFAULT_BRIGHT,
  PAD_OPACITY = 0.8;
// Painted markings lie on the road surface; the offset keeps them from flickering against it.
const FLUSH = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };

/**
 * The grating and chevrons, worked out per pixel from where on the pad it lies, so nothing is stretched and no image is loaded.
 * `vTurbo` is [metres across from the centre line, metres along from the pad's start, the pad's half width there].
 */
const FRAGMENT_HEAD = /* glsl */ `
uniform vec3 turboBase;
uniform vec3 turboMark;
uniform vec3 uRoad;
uniform vec3 uRoadLines;
varying vec4 vTurbo;
${FINE_LINES}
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
{
  // The road under the pad, worked out here on the same coordinates, so the pad lies over it at 80% without being see-through.
  vec3 under = fineRoad(vTurbo.xy, uRoad, uRoadLines);
  vec3 pad = mix(under, turboBase, ${PAD_OPACITY.toFixed(2)});
  // The chevrons: solid, with the strips' light shading of the fine lines.
  float fade = fineLineFade(vTurbo.xy);
  vec3 mark = turboMark * mix(0.92, 0.8 + 0.2 * fineLine(vTurbo.x), fade);
  diffuseColor.rgb = mix(pad, mark, turboChevrons(vTurbo));
}
`;

// The ribs catch the light.
const FRAGMENT_NORMAL = /* glsl */ `
#include <normal_fragment_maps>
${FINE_LINES_NORMAL}
`;

/** One brushed-metal ribbed material for every pad of a colour on the track. */
function turboMaterial(base: number, mark: number, envMap: THREE.Texture) {
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.6,
    metalness: 0,
    envMap,
    envMapIntensity: 0.6,
    emissive: base,
    emissiveIntensity: 0.12,
    ...FLUSH,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.turboBase = { value: new THREE.Color(base) };
    shader.uniforms.turboMark = { value: new THREE.Color(mark) };
    shader.uniforms.uRoad = { value: new THREE.Color(ROAD) };
    shader.uniforms.uRoadLines = { value: new THREE.Color(ROAD_LINES) };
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

/** Every turbo pad alike, the tracks' Red Turbo pads too: default at 80% over the road with default bright chevrons, kerb to kerb. */
export function createTurboPads(track: Track, envMap: THREE.Texture) {
  const group = new THREE.Group();
  const pads = [...track.turbos, ...track.redTurbos].sort((a, b) => a.s0 - b.s0);
  if (pads.length) group.add(padMesh(track, pads, turboMaterial(PAD, ARROWS, envMap)));
  return group;
}

/** The colour the kerbs take at `s` along a turbo pad, or null off the pads. */
export function turboKerb(track: Track, s: number) {
  const on = (spans: Span[]) => spans.some((span) => s >= span.s0 && s < span.s1);
  return on(track.turbos) || on(track.redTurbos) ? PRIMARY : null;
}