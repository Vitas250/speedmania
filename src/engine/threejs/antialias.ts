import * as THREE from "three";

/**
 * 4x multisampled anti-aliasing for the final picture, at the screen's own resolution.
 * The scene is drawn into a multisampled buffer that stores colours exactly as the screen does (already converted for
 * display, blended the same way), then copied to the screen pixel for pixel, so the picture looks the same, only with smooth edges.
 */
export function createAntialias(renderer: THREE.WebGLRenderer) {
  const size = new THREE.Vector2();
  const target = new THREE.WebGLRenderTarget(1, 1, {
    samples: Math.min(4, renderer.capabilities.maxSamples),
    depthBuffer: true,
    // The tyres' marks need it, as on the canvas (see skidMarks.ts).
    stencilBuffer: true,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    generateMipmaps: false,
  });
  // Marked as the screen's own kind of buffer, so shaders write display-ready colours into it, as they do on the canvas,
  // and kept as a plain 8-bit buffer so blending and the copy leave those colours untouched.
  (target as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true;
  target.texture.colorSpace = THREE.SRGBColorSpace;
  target.texture.internalFormat = "RGBA8";
  const copy = new THREE.Mesh(
    new THREE.BufferGeometry()
      .setAttribute("position", new THREE.Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3))
      .setAttribute("uv", new THREE.Float32BufferAttribute([0, 2, 0, 0, 2, 0], 2)),
    new THREE.ShaderMaterial({
      uniforms: { picture: { value: target.texture } },
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: "uniform sampler2D picture; varying vec2 vUv; void main() { gl_FragColor = texture2D(picture, vUv); }",
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  copy.frustumCulled = false;
  const copyCamera = new THREE.OrthographicCamera();
  let on = true;
  return {
    set(enabled: boolean) {
      on = enabled;
    },
    get enabled() {
      return on;
    },
    render(scene: THREE.Object3D, camera: THREE.Camera) {
      if (!on || target.samples === 0) return renderer.render(scene, camera);
      renderer.getDrawingBufferSize(size);
      if (target.width !== size.x || target.height !== size.y) target.setSize(size.x, size.y);
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.setRenderTarget(previous);
      renderer.render(copy, copyCamera);
    },
    dispose() {
      target.dispose();
      copy.geometry.dispose();
      copy.material.dispose();
    },
  };
}