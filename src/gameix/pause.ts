// Gameix-owned. The game's one pause: Studio's Edit mode, a hidden branch tab and any pause menu all go through it.
export type PauseSource = "studio" | "hidden" | "player";
export type PauseHandler = { pause(): void; resume(): void };

const holders = new Set<PauseSource>();
const handlers = new Set<PauseHandler>();
const listeners = new Set<(paused: boolean) => void>();
const hiddenListeners = new Set<(hidden: boolean) => void>();

// Runs every callback even when one throws, then rethrows the first failure.
function runAll(callbacks: Array<() => void>) {
  const failures: unknown[] = [];
  for (const callback of callbacks) {
    try {
      callback();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length) throw failures[0];
}

function changed(paused: boolean) {
  runAll([
    ...[...handlers].map((handler) => () => (paused ? handler.pause() : handler.resume())),
    ...[...listeners].map((listener) => () => listener(paused)),
  ]);
}

export function isPaused() {
  return holders.size > 0;
}

/** Studio shows another branch tab, so the game is off screen and needn't draw or play sound either. */
export function isHidden() {
  return holders.has("hidden");
}

/** Runs when the game's branch tab is hidden or shown, for work beyond pausing such as stopping rendering. */
export function onHiddenChange(listener: (hidden: boolean) => void) {
  hiddenListeners.add(listener);
  return () => hiddenListeners.delete(listener);
}

export function pauseGame(source: PauseSource) {
  if (holders.has(source)) return;
  holders.add(source);
  try {
    if (holders.size === 1) changed(true);
  } finally {
    if (source === "hidden") runAll([...hiddenListeners].map((listener) => () => listener(true)));
  }
}

export function resumeGame(source: PauseSource) {
  if (!holders.delete(source)) return;
  try {
    if (holders.size === 0) changed(false);
  } finally {
    if (source === "hidden") runAll([...hiddenListeners].map((listener) => () => listener(false)));
  }
}

/** Runs `pause`/`resume` whenever the game pauses or resumes; returns the unregister function. */
export function registerPause(handler: PauseHandler) {
  handlers.add(handler);
  if (isPaused()) handler.pause();
  return () => handlers.delete(handler);
}

export function onPauseChange(listener: (paused: boolean) => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

if (typeof window !== "undefined") {
  window.addEventListener("gameix:studio-pause", () => pauseGame("studio"));
  window.addEventListener("gameix:studio-resume", () => resumeGame("studio"));
  // Confirming tells Studio this game can pause, so it keeps the hidden tab's game loaded; a failing handler still confirms.
  const hide = () => {
    try {
      pauseGame("hidden");
    } finally {
      window.dispatchEvent(new Event("gameix:studio-hidden"));
    }
  };
  window.addEventListener("gameix:studio-hide", hide);
  window.addEventListener("gameix:studio-show", () => {
    try {
      resumeGame("hidden");
    } finally {
      window.dispatchEvent(new Event("gameix:studio-shown"));
    }
  });
  // The game can load after Studio hid its tab; the runtime mirrors that on <html> too.
  if (document.documentElement.dataset.gameixHidden === "true") hide();
  // The game can load after Studio switched to Edit; the runtime mirrors the mode on <html>.
  if (document.documentElement.dataset.gameixMode === "edit") pauseGame("studio");
}
