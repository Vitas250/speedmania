import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { STAND_LAMP_COLOR } from "./standLight.ts";
import { FOG_DENSITY } from "./scenery.ts";

/**
 * The pieces every floodlight shares, pole and roof alike: a finned head with a grid of LED cells, the tight glow round
 * it and the soft additive beam. Each kind sets only its size and how strongly it burns.
 */
export interface HeadSize {
  depth: number;
  height: number;
  width: number;
  rows: number;
  cols: number;
  fins: number;
  /** The frame and grid bars' thickness. */
  bar: number;
}

/** The light's colour: the stand lamps' warm white, as on the crowd. */
export const lampColor = () => STAND_LAMP_COLOR.value.clone();

/** The haze the race fog would lay over additive light at this distance, matched by hand. */
export const fogGlsl = () => /* glsl */ `float lampFog(float d) { float k = d * ${FOG_DENSITY.toFixed(6)}; return exp(-k * k); }`;

/** Merges parts into one geometry and frees them. */
const merge = (parts: THREE.BufferGeometry[]) => {
  const merged = mergeGeometries(parts.map((part) => (part.index ? part.toNonIndexed() : part)))!;
  parts.forEach((part) => part.dispose());
  return merged;
};
export { merge as mergeParts };

/** The head's housing: back box, cooling fins, front frame and the bars between the cells. Its front faces -x, centred on the origin. */
export function housingGeometry({ depth, height, width, rows, cols, fins, bar }: HeadSize) {
  const parts: THREE.BufferGeometry[] = [new THREE.BoxGeometry(depth * 0.7, height - bar * 0.6, width - bar * 0.6).translate(depth * 0.1, 0, 0)];
  for (let i = 0; i < fins; i++) parts.push(new THREE.BoxGeometry(depth * 0.56, height - bar * 3, bar * 0.4).translate(depth / 2 + depth * 0.25, 0, -width / 2 + bar * 2.5 + (i * (width - bar * 5)) / (fins - 1)));
  const front = -depth / 2,
    t = bar * 1.25;
  parts.push(new THREE.BoxGeometry(t, bar, width).translate(front, height / 2 - bar / 2, 0), new THREE.BoxGeometry(t, bar, width).translate(front, -height / 2 + bar / 2, 0));
  parts.push(new THREE.BoxGeometry(t, height, bar).translate(front, 0, width / 2 - bar / 2), new THREE.BoxGeometry(t, height, bar).translate(front, 0, -width / 2 + bar / 2));
  for (let r = 1; r < rows; r++) parts.push(new THREE.BoxGeometry(bar, bar * 0.45, width).translate(front, -height / 2 + (r * height) / rows, 0));
  for (let c = 1; c < cols; c++) parts.push(new THREE.BoxGeometry(bar, height, bar * 0.45).translate(front, 0, -width / 2 + (c * width) / cols));
  return merge(parts);
}

/** The LED cells, set just behind the grid bars. */
export function cellGeometry({ depth, height, width, rows, cols, bar }: HeadSize) {
  const parts: THREE.BufferGeometry[] = [];
  const ch = height / rows - bar * 0.9,
    cw = width / cols - bar * 0.9;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      parts.push(new THREE.BoxGeometry(bar * 0.4, ch, cw).translate(-depth / 2 + bar * 0.12, -height / 2 + ((r + 0.5) * height) / rows, -width / 2 + ((c + 0.5) * width) / cols));
  return merge(parts);
}

/** Places copies of a geometry, one per matrix, in a single geometry. */
export function placeAll(geometry: THREE.BufferGeometry, matrices: THREE.Matrix4[]) {
  const merged = merge(matrices.map((matrix) => geometry.clone().applyMatrix4(matrix)));
  geometry.dispose();
  return merged;
}

export const housingMaterial = () => new THREE.MeshStandardMaterial({ color: 0x1d2229, metalness: 0.6, roughness: 0.5 });
export const steelMaterial = () => new THREE.MeshStandardMaterial({ color: 0x7c8590, metalness: 0.55, roughness: 0.45 });
/** By day grey glass with a faint sheen of the sky; lit, each cell burns white. */
export const cellMaterial = (led: number) =>
  new THREE.MeshStandardMaterial({
    color: led ? 0xffffff : 0x56606c,
    metalness: 0.3,
    roughness: 0.12,
    emissive: led ? lampColor() : new THREE.Color(0x26303e),
    emissiveIntensity: led || 0.4,
  });

const additive = (shader: Pick<THREE.ShaderMaterialParameters, "uniforms" | "vertexShader" | "fragmentShader">, extra: Partial<THREE.ShaderMaterialParameters> = {}) =>
  new THREE.ShaderMaterial({ ...shader, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, ...extra });
export { additive as additiveMaterial };

/** A soft glow `radius` metres round each instance's origin, always facing the camera and fading fast, with no edge. */
export function glowMaterial(strength: number, radius: number) {
  return additive({
    uniforms: { uColor: { value: lampColor() }, uStrength: { value: strength } },
    vertexShader: /* glsl */ `
varying vec2 vUv;
varying float vDist;
void main() {
  vUv = uv * 2.0 - 1.0;
  vec4 centre = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vDist = -centre.z;
  centre.z += ${(radius / 3).toFixed(2)};
  centre.xy += position.xy * ${(radius * 2).toFixed(2)};
  gl_Position = projectionMatrix * centre;
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uColor;
uniform float uStrength;
varying vec2 vUv;
varying float vDist;
${fogGlsl()}
void main() {
  float g = pow(max(0.0, 1.0 - length(vUv)), 4.0);
  gl_FragColor = vec4(uColor * uStrength * g * lampFog(vDist), 1.0);
}`,
  });
}

/** An open cone from `start` metres wide at the origin to `end` wide, `length` metres down -y; aT runs 0 at the lamp to 1 at its end. */
export function coneGeometry(start: number, end: number, length: number, segments = 28) {
  const cone = new THREE.CylinderGeometry(start, end, length, segments, 4, true).translate(0, -length / 2, 0);
  const pos = cone.getAttribute("position");
  const along = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) along[i] = -pos.getY(i) / length;
  cone.setAttribute("aT", new THREE.BufferAttribute(along, 1));
  return cone;
}

/**
 * A see-through beam: brightest at the lamp, fading along its length (faster with a higher `falloff`) and toward its
 * edges, and thinning out close to the camera so driving through one never washes the view. Instanced or not.
 */
export function beamMaterial(strength: number, falloff: number, near: [number, number]) {
  return additive(
    {
      uniforms: { uColor: { value: lampColor() }, uStrength: { value: strength } },
      vertexShader: /* glsl */ `
attribute float aT;
varying float vT;
varying vec3 vNormal, vWorld;
void main() {
  vT = aT;
  mat4 placed = modelMatrix;
#ifdef USE_INSTANCING
  placed = modelMatrix * instanceMatrix;
#endif
  vec4 world = placed * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormal = normalize(mat3(placed) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}`,
      fragmentShader: /* glsl */ `
uniform vec3 uColor;
uniform float uStrength;
varying float vT;
varying vec3 vNormal, vWorld;
${fogGlsl()}
void main() {
  float d = distance(vWorld, cameraPosition);
  vec3 view = (cameraPosition - vWorld) / d;
  float edge = pow(abs(dot(normalize(vNormal), view)), 2.0);
  float along = pow(1.0 - vT, ${falloff.toFixed(2)}) * smoothstep(0.0, 0.05, vT);
  float near = smoothstep(${near[0].toFixed(1)}, ${near[1].toFixed(1)}, d);
  gl_FragColor = vec4(uColor * uStrength * edge * along * near * lampFog(d), 1.0);
}`,
    },
    { side: THREE.DoubleSide },
  );
}