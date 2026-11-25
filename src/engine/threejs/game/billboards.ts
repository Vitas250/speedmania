import * as THREE from "three";

/**
 * Many glowing screen-facing quads in one draw: one shared material, each instance with its own place, size
 * (its matrix) and brightness (`aAlpha`). The floor's mirrored copy shares the geometry, so it follows every
 * change; its own material dims it and can stretch it down the floor.
 */
export function billboardMaterial(map: THREE.Texture, opacity: number, stretch = 1) {
  return new THREE.ShaderMaterial({
    uniforms: { map: { value: map }, opacity: { value: opacity }, stretch: { value: stretch } },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `
      attribute float aAlpha;
      uniform float stretch;
      varying vec2 vUv;
      varying float vAlpha;
      void main() {
        vUv = uv;
        vAlpha = aAlpha;
        vec4 centre = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vec2 size = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz) * stretch);
        centre.xy += position.xy * size;
        gl_Position = projectionMatrix * centre;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      uniform float opacity;
      varying vec2 vUv;
      varying float vAlpha;
      void main() {
        vec4 texel = texture2D(map, vUv);
        gl_FragColor = vec4(texel.rgb, texel.a * opacity * vAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

export function createBillboards(name: string, map: THREE.Texture, count: number, opacity: number) {
  const geometry = new THREE.PlaneGeometry(1, 1);
  const alpha = new THREE.InstancedBufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("aAlpha", alpha);
  const mesh = new THREE.InstancedMesh(geometry, billboardMaterial(map, opacity), count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.name = name;
  const matrix = new THREE.Matrix4(),
    hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < count; i++) mesh.setMatrixAt(i, hidden);
  return {
    mesh,
    map,
    /** Places one quad, `size` across, at `brightness`; a null place hides it. */
    set(index: number, place: THREE.Vector3 | null, size = 0, brightness = 0) {
      mesh.setMatrixAt(index, place ? matrix.makeScale(size, size, 1).setPosition(place) : hidden);
      alpha.setX(index, place ? brightness : 0);
    },
    commit() {
      mesh.instanceMatrix.needsUpdate = alpha.needsUpdate = true;
    },
    /** The floor's copy: same quads, dimmed to `opacity`, stretched `stretch` times down the floor. */
    mirror(copy: THREE.InstancedMesh, mirrorOpacity: number, stretch: number) {
      copy.instanceMatrix = mesh.instanceMatrix;
      copy.material = billboardMaterial(map, mirrorOpacity, stretch);
    },
  };
}