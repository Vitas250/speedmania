import * as THREE from "three";
import type { Quality } from "./storage.ts";

/** How a sky's clouds look: how much of the sky they cover, and their colours. Colours are [hex, intensity]. */
export interface CloudLook {
  coverage: number;
  /** The sun's or moon's light: the bright rims and the glow through thin cloud near it. */
  light: [number, number];
  /** Cloud lit by the sky, where little cloud lies between it and the light. */
  top: [number, number];
  /** Cloud in its own shade: thick cores and undersides. */
  bottom: [number, number];
  /** What far clouds fade into at the horizon. */
  haze: number;
  /** A soft glow in the sky round the sun or moon. */
  glow: [number, number];
}

// Low quality leaves out the fine detail that frays the edges.
let detail = 1;
export function setCloudQuality(level: Quality) {
  detail = level === "low" ? 0 : 1;
}

/** The clouds' cover, shared by the sky's clouds and the stars behind them, so both see the same clouds at the same moment. */
export const CLOUD_GLSL = /* glsl */ `
uniform float uCoverage, uTime, uDetail;
// The cloud shell: a layer this high over a ground this curved, so far clouds shrink toward the horizon instead of stretching.
const float R = 12000.0, H = 1200.0, SCALE = 1000.0;
// Wind in metres a second: a cloud crosses the sky in about four minutes; the detail runs a little faster.
const vec2 WIND = vec2(38.0, 17.0);
float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), u.x), u.y);
}
// Each octave turned, shifted and scaled by 2.03, so no two line up and no pattern repeats.
const mat2 OCT = mat2(1.624, 1.218, -1.218, 1.624);
float fbm(vec2 p, int n) {
  float sum = 0.0, a = 0.5, norm = 0.0;
  for (int i = 0; i < 5; i++) {
    if (i >= n) break;
    sum += a * noise(p);
    norm += a;
    p = OCT * p + vec2(17.3, 9.1);
    a *= 0.5;
  }
  return sum / norm;
}
// Cloud density at q on the shell. far: 0 overhead, 1 at the horizon, where the fine detail fades out.
float density(vec2 q, float far, bool fine) {
  vec2 base = q + WIND * uTime / SCALE;
  // A huge, slow map of where clouds gather: big clouds, small ones and open sky.
  float gather = fbm(q * 0.06 + WIND * uTime / (SCALE * 4.0) + vec2(3.7, 1.9), 2);
  vec2 warp = vec2(fbm(base * 0.45 + vec2(5.2, 1.3), 2), fbm(base * 0.45 + vec2(1.7, 9.2), 2));
  float shape = fbm(base + (warp - 0.5) * 0.9, 5);
  float threshold = 0.5 + (0.5 - uCoverage) * 0.45 - (gather - 0.5) * 0.35;
  float d = smoothstep(threshold, threshold + 0.1, shape);
  if (fine && uDetail > 0.0 && d > 0.0) {
    // Finer, faster noise frays the edges into wisps and leaves the cores full.
    float wisp = fbm(q * 4.1 + WIND * 1.35 * uTime / SCALE + vec2(7.1, 3.3), 3);
    d = clamp(d * 1.35 - wisp * 0.4 * (1.0 - d * 0.7) * (1.0 - far), 0.0, 1.0);
  }
  return d;
}
// How much cloud covers the sky in this direction, as the clouds draw it: 0 clear, 1 solid.
float cloudAlpha(vec3 dir) {
  if (dir.y <= 0.0) return 0.0;
  float b = R * dir.y, t = -b + sqrt(b * b + 2.0 * R * H + H * H);
  float far = smoothstep(2600.0, 5700.0, t);
  return density(dir.xz * t / SCALE, far, true) * mix(1.0, 0.55, far) * smoothstep(0.0, 0.05, dir.y);
}`;

const SKY = /* glsl */ `
uniform vec3 uSunDir, uLight, uTop, uBottom, uHaze, uGlow;
varying vec3 vDir;
${CLOUD_GLSL}
void main() {
  vec3 dir = normalize(vDir);
  float mu = max(dot(dir, uSunDir), 0.0);
  vec3 glow = uGlow * (pow(mu, 6.0) * 0.3 + pow(mu, 40.0) * 0.7) * smoothstep(-0.06, 0.04, dir.y);
  vec4 cloud = vec4(0.0);
  if (dir.y > 0.0) {
    // Where the view meets the shell, from a camera standing on the curved ground.
    float b = R * dir.y, t = -b + sqrt(b * b + 2.0 * R * H + H * H);
    vec2 q = dir.xz * t / SCALE;
    float far = smoothstep(2600.0, 5700.0, t);
    float d = density(q, far, true);
    if (d > 0.002) {
      // One more look, a little toward the light: thick cloud there means shade, thin means light.
      vec2 toward = normalize(uSunDir.xz + 1e-4) * (0.1 + 0.15 * (1.0 - uSunDir.y));
      float shadow = density(q + toward, far, false);
      float lit = exp(-shadow * 1.3) * mix(1.0, 0.85, d);
      vec3 color = mix(uBottom, uTop, lit);
      // Silver lining: thin edges near the light shine; light passes through thin cloud round it.
      float edge = (1.0 - d) * (1.0 - d);
      color += uLight * (edge * pow(mu, 5.0) * 1.4 + pow(mu, 14.0) * 0.35 * (1.0 - d * 0.6));
      // Far clouds grow thinner and fainter, and melt into the haze at the horizon.
      color = mix(color, uHaze, far * 0.55);
      float alpha = d * mix(1.0, 0.55, far) * smoothstep(0.0, 0.05, dir.y);
      cloud = vec4(linearToOutputTexel(vec4(color, 1.0)).rgb * alpha, alpha);
    }
  }
  // The glow shows through thin cloud and fades behind thick.
  gl_FragColor = vec4(cloud.rgb + linearToOutputTexel(vec4(glow, 1.0)).rgb * (1.0 - cloud.a * 0.7), cloud.a);
}`;

const linear = ([hex, intensity]: [number, number]) => new THREE.Color(hex).multiplyScalar(intensity);

/**
 * Soft clouds drawn straight in the sky shader every frame: layered 2D noise on a curved shell, shaded by one more
 * look toward the sun or moon. No ray march and no render targets; the dome draws after the track, with depth testing,
 * so sky hidden behind the stands and road costs nothing. The dome sits inside the sun and stars, so clouds pass in front of them.
 */
export function createClouds(look: CloudLook, sunDirection: THREE.Vector3) {
  const start = performance.now();
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: sunDirection.clone().normalize() },
      uLight: { value: linear(look.light) },
      uTop: { value: linear(look.top) },
      uBottom: { value: linear(look.bottom) },
      uHaze: { value: new THREE.Color(look.haze) },
      uGlow: { value: linear(look.glow) },
      uCoverage: { value: look.coverage },
      uTime: { value: 0 },
      uDetail: { value: 1 },
    },
    vertexShader: "varying vec3 vDir;\nvoid main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: SKY,
    side: THREE.BackSide,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    fog: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(2200, 48, 24), material);
  dome.frustumCulled = false;
  // Transparent, so it draws after the opaque track; first among see-through things, so the floodlight halos draw over it.
  dome.renderOrder = -1;
  dome.onBeforeRender = () => {
    material.uniforms.uTime.value = (performance.now() - start) / 1000;
    material.uniforms.uDetail.value = detail;
  };
  // Freed with the sky.
  const dispose = dome.geometry.dispose.bind(dome.geometry);
  dome.geometry.dispose = () => {
    dispose();
    material.dispose();
  };
  return dome;
}