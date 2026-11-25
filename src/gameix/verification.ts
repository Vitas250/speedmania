// Gameix-owned. The dev-server API preview checks use: window.__gameix.verification.
import { isPaused } from "./pause.ts";
import { keyEvent, keyFor, message, settle, sleep, type VerificationWindow } from "./verification-utils.ts";

type WaitResult =
  | { ok: true; value: unknown; elapsedMs: number }
  | { ok: false; elapsedMs: number; error?: string; state: object };

const MAX_WAIT_MS = 15_000;

function methodNames(prototype: object) {
  return Object.getOwnPropertyNames(prototype).filter(
    (name) => name !== "constructor" && typeof Object.getOwnPropertyDescriptor(prototype, name)?.value === "function",
  );
}

// The instance's prototypes, from its own class up to Object.prototype (excluded).
function prototypes(instance: object) {
  const chain: object[] = [];
  for (let prototype = Object.getPrototypeOf(instance); prototype !== Object.prototype;) {
    chain.push(prototype);
    prototype = Object.getPrototypeOf(prototype);
  }
  return chain;
}

/** Drives the running game for preview checks; idle until an engine subclass is installed. */
export class VerificationAPI {
  protected readonly engine: "phaser" | "threejs" | null = null;
  #target: VerificationWindow | undefined;
  #methods: string[] | undefined;

  constructor() {
    // Scripts may destructure methods, such as `const { press } = window.__gameix.verification`.
    const self = this as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const name of new Set(prototypes(this).flatMap(methodNames))) self[name] = self[name].bind(this);
  }

  /** The game's canvas, if one is running. */
  protected canvas(): HTMLCanvasElement | null | undefined {
    return undefined;
  }

  /** Gives the game keyboard focus before press(); engines that listen on window need nothing. */
  protected focus() {}

  /** Maps tap() coordinates to client coordinates; by default they are offsets from the canvas's top left. */
  protected toClient(x: number, y: number) {
    const rect = this.canvas()?.getBoundingClientRect();
    return { x: (rect?.left ?? 0) + x, y: (rect?.top ?? 0) + y };
  }

  /** The HUD store's facts, read apart from gameState() so a failing override keeps them. */
  protected hudState(): object {
    return {};
  }

  /** The game's own facts for getState(). */
  protected gameState(): object {
    return {};
  }

  getState() {
    this.#current();
    const facts = {};
    let stateError: string | undefined;
    for (const read of [() => this.hudState(), () => this.gameState()]) {
      try {
        Object.assign(facts, read());
      } catch (error) {
        stateError ??= message(error);
      }
    }
    return {
      ...facts,
      ...(stateError === undefined ? {} : { stateError }),
      engine: this.engine,
      paused: isPaused(),
      methods: (this.#methods ??= this.#shortcuts()),
    };
  }

  async waitFor(predicate: () => unknown, { timeoutMs = 5000, intervalMs = 50 } = {}): Promise<WaitResult> {
    const limit = Number.isFinite(timeoutMs) ? Math.min(Math.max(timeoutMs, 0), MAX_WAIT_MS) : MAX_WAIT_MS;
    const start = Date.now();
    const timedOut = Symbol("timed out");
    let error: string | undefined;
    for (;;) {
      try {
        const value = await settle(predicate, Math.max(0, limit - (Date.now() - start)), timedOut);
        if (value && value !== timedOut) return { ok: true, value, elapsedMs: Date.now() - start };
        error = undefined;
      } catch (caught) {
        error = message(caught);
      }
      const elapsedMs = Date.now() - start;
      if (elapsedMs >= limit) return { ok: false, elapsedMs, ...(error ? { error } : {}), state: this.#lastState() };
      await sleep(Math.min(intervalMs, limit - elapsedMs));
    }
  }

  async press(names: string | string[], { holdMs = 100 } = {}) {
    const pressed = (Array.isArray(names) ? names : [names]).map((name) => {
      const key = keyFor(name);
      if (!key) throw new Error(`Unknown key "${name}". Use a KeyboardEvent.code such as ArrowLeft, KeyW or Space.`);
      return key;
    });
    const shift = pressed.some(({ key }) => key === "Shift");
    const win = this.#current();
    this.focus();
    const element = win.document.activeElement ?? win.document.body;
    for (const key of pressed) element.dispatchEvent(keyEvent(win, "keydown", key, shift));
    await sleep(holdMs);
    for (const key of [...pressed].reverse()) element.dispatchEvent(keyEvent(win, "keyup", key, shift));
  }

  async tap({ x, y, holdMs = 50 }: { x?: number; y?: number; holdMs?: number } = {}) {
    const win = this.#current();
    const canvas = this.canvas();
    if (!canvas) throw new Error("No game is running, or it has no canvas.");
    const rect = canvas.getBoundingClientRect();
    let point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    if (x !== undefined && y !== undefined) {
      point = this.toClient(x, y);
    }
    const init = { clientX: point.x, clientY: point.y, bubbles: true, cancelable: true };
    const pointer = { ...init, pointerId: 1, pointerType: "mouse", isPrimary: true };
    const send = (type: string, buttons: number) => {
      canvas.dispatchEvent(new win.PointerEvent(`pointer${type}`, { ...pointer, buttons }));
      canvas.dispatchEvent(new win.MouseEvent(`mouse${type}`, { ...init, buttons }));
    };
    send("move", 0);
    send("down", 1);
    await sleep(holdMs);
    send("up", 0);
    canvas.dispatchEvent(new win.MouseEvent("click", init));
  }

  /** Makes this game window.__gameix.verification; returns the uninstall function. */
  install(target: VerificationWindow = window) {
    this.#target = target;
    target.__gameix = { ...target.__gameix, verification: this };
    return () => this.uninstall();
  }

  /** Puts an idle API back unless a newer game already replaced this one. */
  uninstall() {
    const target = this.#target;
    if (target?.__gameix?.verification === this) new VerificationAPI().install(target);
  }

  #current() {
    const target: VerificationWindow = this.#target ?? window;
    if (target.__gameix?.verification !== this) {
      throw new Error("This game was replaced or stopped; read window.__gameix.verification again.");
    }
    return target;
  }

  #lastState() {
    try {
      return this.getState();
    } catch (error) {
      return { stateError: message(error) };
    }
  }

  // The game's shortcuts: methods and arrow fields its own class adds.
  #shortcuts() {
    const [own, ...parents] = prototypes(this);
    const inherited = new Set([VerificationAPI.prototype, ...parents].flatMap(methodNames));
    const methods = new Set([own, ...parents].flatMap(methodNames));
    // Own function properties that aren't bound methods are arrow fields.
    const fields = Object.keys(this).filter(
      (name) => !methods.has(name) && typeof (this as Record<string, unknown>)[name] === "function",
    );
    return [...new Set([...fields, ...methodNames(own)])].filter((name) => !inherited.has(name));
  }
}

/** Installs an idle window.__gameix.verification at page load, so checks can wait for the game to start. */
export function installIdleVerification(target: VerificationWindow = window) {
  if (!target.__gameix?.verification) new VerificationAPI().install(target);
}
