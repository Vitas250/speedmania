// Gameix-owned. Three.js-only; never imports three, so Phaser games can keep it.
import { VerificationAPI } from "./verification.ts";

type VerifiedRuntime = {
  renderer: { domElement: HTMLCanvasElement };
  input: { focus(): void };
  state?: { getSnapshot(): object };
};

/** Drives a Three.js runtime for preview checks and reports its HUD store; a subclass types the full runtime. */
export class ThreejsVerificationAPI<Runtime extends VerifiedRuntime = VerifiedRuntime> extends VerificationAPI {
  protected readonly engine = "threejs";
  protected readonly runtime: Runtime;

  constructor(runtime: Runtime) {
    super();
    this.runtime = runtime;
  }

  protected canvas() {
    return this.runtime.renderer.domElement;
  }

  // Keyboard input only reacts while the host has focus.
  protected focus() {
    this.runtime.input.focus();
  }

  protected hudState(): object {
    if (!this.runtime.state) throw new Error("Pass the HUD store to createThreeRuntime as `state`.");
    return { ...this.runtime.state.getSnapshot() };
  }
}
