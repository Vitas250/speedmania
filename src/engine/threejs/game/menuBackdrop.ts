import * as THREE from "three";
import { TEAL } from "./palette.ts";

import { createStadium, type StadiumLayout } from "./stadium.ts";

/**
 * The menu backdrop: a huge dark round arena at night, seen through haze. One sky dome carries every
 * gradient (navy top, blue glow up high, green horizon, dark corners); its lower half doubles as the
 * floor's reflection of the sky. Over it: the stadium's rings and floodlights (stadium.ts, laid out per
 * screen group, the floodlights twinkling and green particles drifting by the horizon). Angles are from the stand, 0 = straight ahead
 * of the home camera, positive to its right.
 */

function createSky() {
  const resolution = new THREE.Vector2(1, 1);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    uniforms: {
      uRes: { value: resolution },
      cTop: { value: new THREE.Color("#061629") },
      cMid: { value: new THREE.Color("#1f4f8a") },
      cGlow: { value: new THREE.Color("#2f5c9a") },
      cGreen: { value: new THREE.Color(TEAL) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec2 uRes;
      uniform vec3 cTop, cMid, cGlow, cGreen;
      varying vec3 vDir;
      float bell(float x, float s) { return exp(-x * x / (s * s)); }
      // e: degrees above the horizon, a: degrees right of straight ahead.
      vec3 skyAt(float e, float a) {
        vec3 col = mix(cMid, cTop, smoothstep(2.0, 13.0, e));
        col = mix(col, cGlow, 0.9 * bell(e - 8.5, 5.5) * bell(a - 9.0, 27.0));
        col = mix(col, cGreen, 0.95 * bell(e, 4.5) * bell(a + 8.0, 40.0));
        // The arena darkens away from the stand's front.
        return col * mix(1.0, 0.4, smoothstep(30.0, 95.0, abs(a)));
      }
      void main() {
        vec3 d = normalize(vDir);
        float e = degrees(asin(clamp(d.y, -1.0, 1.0)));
        float a = degrees(atan(d.x, -d.z));
        vec3 col = skyAt(abs(e), a);
        // Below the horizon: the sky's reflection in the glossy floor, darker toward the bottom and the right.
        if (e < 0.0) col *= mix(1.0, 0.62, smoothstep(0.0, 1.5, -e)) * mix(1.0, 0.3, smoothstep(0.5, 14.0, -e)) * mix(1.0, 0.65, smoothstep(0.0, 35.0, a));
        // Soft dark corners.
        vec2 uv = gl_FragCoord.xy / uRes - 0.5;
        col *= 1.0 - 0.62 * smoothstep(0.42, 0.9, length(uv * vec2(1.2, 1.0)));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
        // A touch of dither so the wide gradients never band.
        gl_FragColor.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(500, 64, 48), material);
  sky.renderOrder = -10;
  sky.onBeforeRender = (renderer) => renderer.getDrawingBufferSize(resolution);
  return sky;
}

export function createBackdrop(canvas: HTMLCanvasElement) {
  const sky = createSky();
  // Everything the floor mirrors.
  const mirrored = new THREE.Group();
  mirrored.name = "backdrop";
  // The stadium carries the rings, the floodlights and the green particles by the horizon.
  const stadium = createStadium(canvas);
  mirrored.add(stadium.group);

  return {
    sky,
    mirrored,
    /** Twinkles the floodlights and moves the green particles on. */
    update: stadium.update,
    /** Lays the stadium out for the menu camera as it now stands. */
    layout: (camera: THREE.PerspectiveCamera, aspect: number, plan: StadiumLayout) => stadium.layout(camera, aspect, plan),
    /** The floor's copy of the backdrop reflects softly: its own dimmer materials. */
    soften(reflection: THREE.Object3D) {
      const dimmed = new Map<THREE.Material, THREE.Material>();
      reflection.traverse((object) => {
        const item = object as THREE.Mesh | THREE.Sprite;
        if (!item.material || Array.isArray(item.material)) return;
        let material = dimmed.get(item.material);
        if (!material) {
          material = item.material.clone();
          material.opacity *= 0.4;
          dimmed.set(item.material, material);
        }
        item.material = material;
      });
      stadium.bind(reflection);
    },
  };
}