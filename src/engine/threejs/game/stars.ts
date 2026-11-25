import * as THREE from "three";
import { CLOUD_GLSL } from "./clouds.ts";

/** The stars' distance: inside the sky's gradient dome, outside the clouds' dome. */
const RADIUS = 2400;
/** No star lies lower than this (the sine of about 6 degrees over the horizon). */
const LOWEST = 0.1;
/** How many stars are clearly bright, and how many of those twinkle. */
const BRIGHT = 32,
  TWINKLING = 14;

const VERTEX = /* glsl */ `
attribute float aBright, aSize, aPhase;
attribute vec3 aTint;
uniform float uScale;
varying vec3 vColor;
varying float vSigma, vPoint;
${CLOUD_GLSL}
void main() {
  // Hidden behind the clouds, faint through their thin edges.
  float clear = 1.0 - smoothstep(0.03, 0.45, cloudAlpha(normalize(position)));
  // A few bright stars swell and fade a little, slowly.
  float twinkle = aPhase < 0.0 ? 1.0 : 1.0 + 0.15 * sin(uTime * 0.7 + aPhase) * sin(uTime * 0.31 + aPhase * 1.7);
  vColor = aTint * aBright * clear * twinkle;
  // A soft dot never under about a pixel across, drawn where the star truly lies between pixels: it neither flickers nor pops.
  vSigma = max(0.55, aSize * uScale * 0.3);
  vPoint = clear < 0.01 ? 0.0 : ceil(vSigma * 6.0);
  gl_PointSize = vPoint;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAGMENT = /* glsl */ `
varying vec3 vColor;
varying float vSigma, vPoint;
void main() {
  float r = length(gl_PointCoord - 0.5) * vPoint;
  gl_FragColor = vec4(vColor * exp(-0.5 * (r / vSigma) * (r / vSigma)), 1.0);
}`;

/**
 * The night's stars: one set of points with one material, laid out once in code. Most are tiny and faint, fewer
 * medium, a handful bright; mostly white, some faintly blue or warm; scattered in clumps and a faint band, thinning and
 * fading toward the horizon. The clouds' own cover hides them, so none shows through a cloud.
 */
export function createStars(count: number, clouds: THREE.ShaderMaterial) {
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const onSphere = () => {
    const y = random() * 2 - 1,
      a = random() * Math.PI * 2,
      f = Math.sqrt(1 - y * y);
    return new THREE.Vector3(Math.sin(a) * f, y, Math.cos(a) * f);
  };
  // Where stars gather: clumps of different sizes, and a faint band across the sky.
  const lumps = Array.from({ length: 16 }, () => ({ at: onSphere(), r: 0.15 + 0.35 * random(), amp: 0.4 + 1.2 * random() }));
  const band = onSphere();
  const most = 0.25 + 0.9 + lumps.reduce((sum, lump) => sum + lump.amp, 0);
  const gather = (d: THREE.Vector3) =>
    0.25 + 0.9 * Math.exp(-(d.dot(band) ** 2) / 0.02) + lumps.reduce((sum, { at, r, amp }) => sum + amp * Math.exp(-((Math.acos(Math.min(1, d.dot(at))) / r) ** 2)), 0);
  const fade = (y: number) => THREE.MathUtils.smoothstep(y, LOWEST, 0.45);

  const dirs: THREE.Vector3[] = [];
  while (dirs.length < count) {
    const d = onSphere();
    if (d.y < LOWEST) continue;
    // Fewer toward the horizon, and uneven everywhere.
    if (random() > 0.25 + 0.75 * fade(d.y) || random() * most > gather(d)) continue;
    dirs.push(d);
  }

  const positions = new Float32Array(count * 3),
    bright = new Float32Array(count),
    size = new Float32Array(count),
    phase = new Float32Array(count),
    tint = new Float32Array(count * 3);
  let brightCount = 0;
  dirs.forEach((d, i) => {
    positions.set([d.x * RADIUS, d.y * RADIUS, d.z * RADIUS], i * 3);
    const kind = random();
    let b: number, s: number, p = -1;
    if (brightCount < BRIGHT && d.y > 0.25 && kind < 0.05) {
      b = 0.8 + 0.2 * random();
      s = 2.4 + 0.6 * random();
      if (brightCount < TWINKLING) p = random() * Math.PI * 2;
      brightCount++;
    } else if (kind < 0.17) {
      b = 0.38 + 0.27 * random();
      s = 1.6 + 0.6 * random();
    } else {
      b = 0.1 + 0.22 * random() ** 1.5;
      s = 1 + 0.5 * random();
    }
    bright[i] = b * (0.35 + 0.65 * THREE.MathUtils.smoothstep(d.y, LOWEST, 0.5));
    size[i] = s;
    phase[i] = p;
    const t = random();
    tint.set(t < 0.18 ? [0.82, 0.9, 1] : t < 0.28 ? [1, 0.9, 0.76] : [0.97, 0.98, 1], i * 3);
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aBright", new THREE.BufferAttribute(bright, 1));
  geometry.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
  geometry.setAttribute("aPhase", new THREE.BufferAttribute(phase, 1));
  geometry.setAttribute("aTint", new THREE.BufferAttribute(tint, 3));
  const { uCoverage, uTime, uDetail } = clouds.uniforms;
  const material = new THREE.ShaderMaterial({
    uniforms: { uCoverage, uTime, uDetail, uScale: { value: 1 } },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const stars = new THREE.Points(geometry, material);
  stars.frustumCulled = false;
  // Before the clouds, which draw over them.
  stars.renderOrder = -2;
  stars.onBeforeRender = (renderer) => (material.uniforms.uScale.value = renderer.getPixelRatio());
  return stars;
}