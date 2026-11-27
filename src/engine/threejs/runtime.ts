import * as THREE from "three";
import { registerInput, type InputController } from "./input.ts";
import { disposeScene } from "./dispose.ts";
import { isHidden, isPaused, onHiddenChange, registerPause, resumeGame } from "../../gameix/pause.ts";
import { GameVerification } from "./game-verification.ts";
import { createAntialias } from "./antialias.ts";

export interface ThreeRuntimeOptions {
  scene?: THREE.Scene;
  camera?: THREE.Camera;
  renderer?: THREE.WebGLRenderer;
  /** This mount's HUD store from createHudState; preview checks report it. */
  state?: { getSnapshot(): object };
  document?: Document;
  window?: Window;
  ResizeObserver?: typeof ResizeObserver;
  onResize?(info: { width: number; height: number; camera: THREE.Camera; renderer: THREE.WebGLRenderer }): void;
  update?(delta: number, runtime: ThreeRuntime): void;
}

export interface ThreeRuntime {
  scene: THREE.Scene;
  camera: THREE.Camera;
  renderer: THREE.WebGLRenderer;
  readonly state: { getSnapshot(): object } | undefined;
  /** The game's GameVerification on the dev server, so the game can hand it what shortcuts need; undefined in published builds. */
  readonly verification: GameVerification | undefined;
  readonly input: InputController;
  /** Turns the final picture's 4x multisampled anti-aliasing on or off; it takes effect on the next frame. */
  setAntialias(on: boolean): void;
  own<T extends { dispose?: () => void }>(resource: T): T;
  onDispose(cleanup: () => void): void;
  dispose(): void;
}

const hosts = new WeakMap<HTMLElement, ThreeRuntime>();

/** One host, canvas, input registration, ResizeObserver, and renderer-owned loop. */
export function createThreeRuntime(host: HTMLElement, options: ThreeRuntimeOptions = {}): ThreeRuntime {
  hosts.get(host)?.dispose();
  const scene = options.scene ?? new THREE.Scene();
  const camera = options.camera ?? new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  // The canvas itself is not multisampled: anti-aliasing is done on the final picture, so it can be switched on and off.
  // With a stencil buffer: the tyres' marks use it to darken each spot of road only once (see skidMarks.ts).
  const renderer = options.renderer ?? new THREE.WebGLRenderer({ antialias: false, stencil: true });
  const antialias = createAntialias(renderer);
  const doc = options.document ?? document;
  const target = options.window ?? window;
  const Resize = options.ResizeObserver ?? ResizeObserver;
  const owned = new Set<{ dispose?: () => void }>();
  const cleanups: Array<() => void> = [];
  let verification: GameVerification | undefined;
  let input: InputController,
    observer: ResizeObserver | undefined,
    disposed = false,
    lastTime: number | undefined;
  const runtime: ThreeRuntime = {
    scene,
    camera,
    renderer,
    state: options.state,
    get verification() {
      return verification;
    },
    get input() {
      return input;
    },
    setAntialias: antialias.set,
    own(resource) {
      owned.add(resource);
      return resource;
    },
    onDispose(cleanup) {
      cleanups.push(cleanup);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      const failures: unknown[] = [];
      // A failed game cleanup must not prevent any other owner from releasing resources.
      for (const cleanup of [
        () => renderer.setAnimationLoop(null),
        () => observer?.disconnect(),
        () => input?.dispose(),
        ...cleanups.splice(0).reverse(),
        () => disposeScene(scene, owned),
        () => antialias.dispose(),
        () => renderer.dispose(),
        () => renderer.domElement.remove(),
      ]) {
        try {
          cleanup();
        } catch (error) {
          failures.push(error);
        }
      }
      if (hosts.get(host) === runtime) hosts.delete(host);
      if (failures.length) throw failures[0];
    },
  };
  try {
    host.appendChild(renderer.domElement);
    input = registerInput(host, target, doc);
    const resize = () => {
      if (disposed) return;
      const width = Math.max(1, host.clientWidth),
        height = Math.max(1, host.clientHeight);
      renderer.setPixelRatio(Math.min(target.devicePixelRatio || 1, 2));
      renderer.setSize(width, height, false);
      const perspective = camera as THREE.PerspectiveCamera,
        orthographic = camera as THREE.OrthographicCamera;
      if (perspective.isPerspectiveCamera) perspective.aspect = width / height;
      else if (orthographic.isOrthographicCamera) {
        const center = (orthographic.left + orthographic.right) / 2;
        const halfWidth = ((orthographic.top - orthographic.bottom) * width) / height / 2;
        orthographic.left = center - halfWidth;
        orthographic.right = center + halfWidth;
      }
      (camera as THREE.PerspectiveCamera | THREE.OrthographicCamera).updateProjectionMatrix();
      options.onResize?.({ width, height, camera, renderer });
    };
    observer = new Resize(resize);
    observer.observe(host);
    resize();
    const resetClock = () => {
      lastTime = undefined;
      input.clear();
    };
    target.addEventListener("blur", resetClock);
    doc.addEventListener("visibilitychange", resetClock);
    runtime.onDispose(() => {
      target.removeEventListener("blur", resetClock);
      doc.removeEventListener("visibilitychange", resetClock);
    });
    runtime.onDispose(registerPause({ pause: resetClock, resume: resetClock }));
    // Pause state outlives the game; release the player's hold but keep Studio's.
    runtime.onDispose(() => resumeGame("player"));
    // Dev server only: published builds leave out the verification API and the game's shortcuts.
    if (import.meta.env?.DEV) {
      verification = new GameVerification(runtime);
      runtime.onDispose(verification.install());
    }
    // A lost WebGL context pauses the loop instead of crashing; Three.js rebuilds its GPU resources when the browser restores it.
    let contextLost = false;
    const canvas = renderer.domElement;
    const onContextLost = (event: Event) => {
      event.preventDefault();
      contextLost = true;
      lastTime = undefined;
    };
    const onContextRestored = () => {
      contextLost = false;
      lastTime = undefined;
      // Shadow maps are redrawn on the next frame.
      renderer.shadowMap.needsUpdate = true;
    };
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);
    runtime.onDispose(() => {
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
    });
    const frame = (time: number) => {
      if (disposed || doc.hidden || contextLost) {
        lastTime = undefined;
        return;
      }
      // Paused games keep drawing so Studio can still show and resize them.
      if (isPaused()) {
        lastTime = undefined;
        antialias.render(scene, camera);
        return;
      }
      const delta = lastTime === undefined ? 0 : Math.min(Math.max((time - lastTime) / 1000, 0), 0.05);
      lastTime = time;
      options.update?.(delta, runtime);
      antialias.render(scene, camera);
    };
    renderer.setAnimationLoop(frame);
    // A hidden branch tab's game stops drawing and its Three.js audio goes quiet until Studio shows it again.
    let audioSuspendedByHide = false;
    const applyHidden = (hidden: boolean) => {
      if (disposed) return;
      lastTime = undefined;
      renderer.setAnimationLoop(hidden ? null : frame);
      // Three's types name its own AudioContext class here; at runtime it returns the browser's shared context.
      const audio = THREE.AudioContext.getContext() as unknown as globalThis.AudioContext;
      // Showing resumes only audio that hiding suspended, so another pause's silence stays.
      if (hidden && audio.state === "running") {
        audioSuspendedByHide = true;
        void audio.suspend().catch(() => {});
      } else if (!hidden && audioSuspendedByHide) {
        audioSuspendedByHide = false;
        void audio.resume().catch(() => {});
      }
    };
    runtime.onDispose(onHiddenChange(applyHidden));
    // A game that loads behind a hidden tab starts out hidden, audio included.
    if (isHidden()) applyHidden(true);
    hosts.set(host, runtime);
    return runtime;
  } catch (error) {
    runtime.dispose();
    throw error;
  }
}