import * as THREE from "three";
import { CARD_METRES, bakeCrowdStrip } from "./crowdCards.ts";
import { LAMP_REACH_GLSL, addStandLamp } from "./standLight.ts";
import { STAND_DEPTH } from "./standStructure.ts";

/** Seconds, shared by every spectator's animation. */
export const CROWD_TIME = { value: 0 };

// A fixed screen-space pattern: one level of detail dissolves into the next where their distance bands meet, with no popping.
const DITHER = "float crowdDither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }";

const PEOPLE_VERTEX_HEAD = /* glsl */ `#include <common>
attribute vec2 aTag;
attribute vec3 aPivot, aElbow, aHair, aTop, aBottom;
attribute vec4 aSkin, aAnim;
uniform float uCrowdTime;
varying vec3 vCrowd;
varying float vCrowdDist;
mat3 crowdRx(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 crowdRz(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }`;

// Each person's pose this moment: clapping, arms raised, waving or bouncing, on their own timing and speed.
const PEOPLE_POSE = /* glsl */ `#include <beginnormal_vertex>
float crowdPart = aTag.x, crowdBone = aTag.y, crowdStyle = aSkin.w;
float sleeves = mod(crowdStyle, 3.0), legWear = mod(floor(crowdStyle / 3.0), 3.0);
float hasCap = mod(floor(crowdStyle / 9.0), 2.0), longHair = mod(floor(crowdStyle / 18.0), 2.0), whiteShoes = floor(crowdStyle / 36.0);
float ct = uCrowdTime * aAnim.y + aAnim.x, mode = aAnim.z;
float side = aPivot.x < 0.0 ? -1.0 : 1.0;
float flexU = 0.06 * sin(ct * 0.7), abdU = 0.1, flexF = -0.15, abdF = 0.0, hop = 0.02 * max(0.0, sin(ct * 2.0));
if (mode < 0.5) {
  float k = 0.5 + 0.5 * sin(ct * 2.0);
  flexU = -1.15; abdU = 0.05; flexF = -0.75; abdF = -0.35 - 0.45 * k;
} else if (mode < 1.5) {
  flexU = -2.75 + 0.18 * sin(ct); abdU = 0.35 + 0.12 * sin(ct * 1.3); flexF = -0.15;
  hop = 0.04 * max(0.0, sin(ct * 2.0));
} else if (mode < 2.5) {
  if (side < 0.0) { flexU = -0.35; abdU = 2.45; flexF = 0.0; abdF = 0.55 * sin(ct * 3.0); }
} else {
  flexU = -0.25 + 0.2 * sin(ct * 2.0); abdU = 0.12;
  hop = 0.08 * max(0.0, sin(ct * 2.0));
}
mat3 crowdUpper = crowdRx(flexU) * crowdRz(side * abdU);
mat3 crowdFore = crowdRx(flexF) * crowdRz(side * abdF);
if (crowdBone > 1.5) objectNormal = crowdUpper * (crowdFore * objectNormal);
else if (crowdBone > 0.5) objectNormal = crowdUpper * objectNormal;`;

const PEOPLE_PLACE = /* glsl */ `#include <begin_vertex>
float crowdShow = crowdPart > 9.5 && crowdPart < 10.5 ? step(1.5, legWear) : crowdPart > 8.5 && crowdPart < 9.5 ? hasCap : crowdPart > 7.5 && crowdPart < 8.5 ? longHair : 1.0;
if (crowdBone > 1.5) transformed = crowdUpper * (crowdFore * (transformed - aElbow) + aElbow - aPivot) + aPivot;
else if (crowdBone > 0.5) transformed = crowdUpper * (transformed - aPivot) + aPivot;
else transformed = mix(aPivot, transformed, crowdShow);
transformed.y += hop;
transformed.x += 0.015 * sin(ct * 0.5);
vec3 crowdColor = aSkin.rgb;
if (crowdPart < 0.5) crowdColor = aSkin.rgb;
else if (crowdPart < 1.5) crowdColor = aHair;
else if (crowdPart < 2.5) crowdColor = aTop;
else if (crowdPart < 3.5) crowdColor = sleeves > 0.5 ? aTop : aSkin.rgb;
else if (crowdPart < 4.5) crowdColor = sleeves > 1.5 ? aTop : aSkin.rgb;
else if (crowdPart < 5.5) crowdColor = aBottom;
else if (crowdPart < 6.5) crowdColor = legWear > 0.5 && legWear < 1.5 ? aBottom : aSkin.rgb;
else if (crowdPart < 7.5) crowdColor = whiteShoes > 0.5 ? vec3(0.75) : vec3(0.025);
else if (crowdPart < 8.5) crowdColor = aHair;
else if (crowdPart < 9.5) crowdColor = aBottom * 0.85;
else crowdColor = aBottom;
// Darker deeper under the roof.
vCrowd = crowdColor * aAnim.w;
vCrowdDist = distance((modelMatrix * instanceMatrix * vec4(0.0, 1.0, 0.0, 1.0)).xyz, cameraPosition);`;

/** What a people material draws: the lit figures, or for the far crowd bake, their plain colours or their surface directions. */
export type PeopleMode = "lit" | "color" | "normal";
const BAKE_OUT: Record<Exclude<PeopleMode, "lit">, string> = {
  color: "gl_FragColor = vec4(vCrowd, 1.0);",
  normal: "gl_FragColor = vec4(normalize(normal) * 0.5 + 0.5, 1.0);",
};

export function peopleMaterial(mode: PeopleMode = "lit") {
  const band = { value: new THREE.Vector4(-2, -1, 1e8, 2e8) };
  const material = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCrowdTime = CROWD_TIME;
    shader.uniforms.uBand = band;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", PEOPLE_VERTEX_HEAD)
      .replace("#include <beginnormal_vertex>", PEOPLE_POSE)
      .replace("#include <begin_vertex>", PEOPLE_PLACE);
    addStandLamp(shader, "aLamp", "attribute float aLamp;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nuniform vec4 uBand;\nvarying vec3 vCrowd;\nvarying float vCrowdDist;\n${DITHER}`)
      .replace(
        "#include <color_fragment>",
        `float crowdD = crowdDither(gl_FragCoord.xy);
if (smoothstep(uBand.x, uBand.y, vCrowdDist) < 1.0 - crowdD || 1.0 - smoothstep(uBand.z, uBand.w, vCrowdDist) < crowdD) discard;
diffuseColor.rgb = vCrowd;`,
      );
    if (mode !== "lit") shader.fragmentShader = shader.fragmentShader.replace("#include <opaque_fragment>", BAKE_OUT[mode]);
  };
  material.customProgramCacheKey = () => `speedmania-crowd-${mode}`;
  return { material, band };
}

/**
 * The far crowd: the figures' baked colours, one strip per row, fading in where they fade out. Each texel is lit by the
 * baked direction of the figure's surface there, under the same lights and material as the figures, so it matches them under every sky.
 */
function cardMaterial(map: THREE.Texture, normals: THREE.Texture) {
  const band = { value: new THREE.Vector2(1e8, 2e8) };
  const material = new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.85, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCardBand = band;
    shader.uniforms.uCardNormals = { value: normals };
    // The bake's view: across is along the row (+z), up is up, toward the viewer is toward the road (-x); here turned with each card.
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 aCard;\nattribute float aCardDepth;\nvarying float vCardDist;\nvarying float vCardShade;\nvarying vec3 vCardX, vCardY, vCardZ;")
      .replace("#include <uv_vertex>", "#include <uv_vertex>\nvMapUv = vec2(uv.x * aCard.z + aCard.x, uv.y);")
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
vCardDist = distance((modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz, cameraPosition);
vCardShade = aCard.y;
mat3 cardTurn = normalMatrix * mat3(instanceMatrix);
vCardX = normalize(cardTurn * vec3(0.0, 0.0, 1.0));
vCardY = normalize(cardTurn * vec3(0.0, 1.0, 0.0));
vCardZ = normalize(cardTurn * vec3(-1.0, 0.0, 0.0));`,
      );
    // Lamp light by where along the stand this part of the strip lies.
    addStandLamp(shader, `standLampReach(aCardDepth, aCard.w + (uv.x - 0.5) * aCard.z * ${CARD_METRES.toFixed(2)}, ${STAND_DEPTH.toFixed(1)})`, LAMP_REACH_GLSL);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nuniform vec2 uCardBand;\nuniform sampler2D uCardNormals;\nvarying float vCardDist;\nvarying float vCardShade;\nvarying vec3 vCardX, vCardY, vCardZ;\n${DITHER}`)
      .replace(
        "#include <normal_fragment_maps>",
        `vec3 cardN = texture2D(uCardNormals, vMapUv).xyz * 2.0 - 1.0;
normal = normalize(vCardX * cardN.x + vCardY * cardN.y + vCardZ * cardN.z);`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
// Thin figures average out to faint cover in the small mip levels; this keeps them as solid far off as near.
vec2 cardTexels = vMapUv * vec2(textureSize(map, 0));
float cardLod = max(0.0, 0.5 * log2(max(dot(dFdx(cardTexels), dFdx(cardTexels)), dot(dFdy(cardTexels), dFdy(cardTexels)))));
diffuseColor.a *= 1.0 + cardLod * 0.25;
if (smoothstep(uCardBand.x, uCardBand.y, vCardDist) < 1.0 - crowdDither(gl_FragCoord.xy)) discard;
diffuseColor.rgb *= vCardShade;`,
      );
  };
  material.customProgramCacheKey = () => "speedmania-crowd-card-lit";
  return { material, band };
}

let shared: { people: ReturnType<typeof peopleMaterial>; card: ReturnType<typeof cardMaterial> } | null = null;
/** One set of crowd materials for every stand on every track; the far crowd images are baked the first time. */
export function crowdMaterials(renderer: THREE.WebGLRenderer) {
  if (shared) return shared;
  const color = peopleMaterial("color").material,
    normal = peopleMaterial("normal").material;
  const strip = bakeCrowdStrip(renderer, color, normal, CROWD_TIME);
  color.dispose();
  normal.dispose();
  return (shared = { people: peopleMaterial(), card: cardMaterial(strip.color, strip.normal) });
}