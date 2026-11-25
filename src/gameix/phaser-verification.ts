// Gameix-owned. Phaser-only, like phaser-pause.ts.
import type Phaser from "phaser";
import { message } from "./verification-utils.ts";
import { VerificationAPI } from "./verification.ts";

/** Drives a Phaser game for preview checks; `state` is the HUD's `gameState`. */
export class PhaserVerificationAPI extends VerificationAPI {
  protected readonly engine = "phaser";
  protected readonly game: Phaser.Game;
  readonly #state: { getSnapshot(): object };

  constructor(game: Phaser.Game, state: { getSnapshot(): object }) {
    super();
    this.game = game;
    this.#state = state;
  }

  getState() {
    const state = super.getState();
    try {
      // Paused scenes stay listed, so a check still sees the scene under a pause overlay.
      const scenes = this.game.scene
        .getScenes(false)
        .filter(({ sys }) => sys.isActive() || sys.isPaused())
        .map(({ sys }) => ({ key: sys.settings.key, status: sys.isActive() ? "running" : "paused" }));
      return { ...state, scenes };
    } catch (error) {
      return { stateError: message(error), ...state };
    }
  }

  /** The scene with that key, or null. */
  getScene<T extends Phaser.Scene = Phaser.Scene>(key: string): T | null {
    try {
      return (this.game.scene.getScene(key) as T | null) ?? null;
    } catch {
      return null;
    }
  }

  protected canvas() {
    return this.game.canvas;
  }

  protected toClient(x: number, y: number) {
    const rect = this.game.canvas.getBoundingClientRect();
    const { displayScale } = this.game.scale;
    return { x: rect.left + x / displayScale.x, y: rect.top + y / displayScale.y };
  }

  protected hudState(): object {
    return { ...this.#state.getSnapshot() };
  }
}
