const movementCodes = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "ArrowUp",
  "ArrowLeft",
  "ArrowDown",
  "ArrowRight",
  "Space",
  // Tab must not move focus off the game.
  "Tab",
]);

/** Focus belongs to this game container, never to another preview or a HUD text field. */
export function registerInput(host: HTMLElement, target: Window = window, doc: Document = document) {
  const down = new Set<string>();
  const previousTabIndex = host.getAttribute("tabindex");
  host.tabIndex = 0;
  const clear = () => down.clear();
  const focus = () => host.focus({ preventScroll: true });
  const keydown = (event: KeyboardEvent) => {
    if (doc.activeElement !== host || event.ctrlKey || event.metaKey || event.altKey) return;
    if (movementCodes.has(event.code)) event.preventDefault();
    down.add(event.code);
  };
  const keyup = (event: KeyboardEvent) => down.delete(event.code);
  const visibility = () => {
    if (doc.hidden) clear();
  };
  host.addEventListener("pointerdown", focus);
  host.addEventListener("blur", clear);
  target.addEventListener("keydown", keydown);
  target.addEventListener("keyup", keyup);
  target.addEventListener("blur", clear);
  doc.addEventListener("visibilitychange", visibility);
  let disposed = false;
  const controller = {
    down,
    clear,
    focus,
    axis: () => ({
      x: Number(down.has("KeyD") || down.has("ArrowRight")) - Number(down.has("KeyA") || down.has("ArrowLeft")),
      y: Number(down.has("KeyW") || down.has("ArrowUp")) - Number(down.has("KeyS") || down.has("ArrowDown")),
    }),
    /** The throttle and the brake, each on its own: held together, both are on. */
    pedals: () => ({
      throttle: Number(down.has("KeyW") || down.has("ArrowUp")),
      brake: Number(down.has("KeyS") || down.has("ArrowDown")),
    }),
    dispose() {
      if (disposed) return;
      disposed = true;
      clear();
      host.removeEventListener("pointerdown", focus);
      host.removeEventListener("blur", clear);
      target.removeEventListener("keydown", keydown);
      target.removeEventListener("keyup", keyup);
      target.removeEventListener("blur", clear);
      doc.removeEventListener("visibilitychange", visibility);
      if (previousTabIndex === null) host.removeAttribute("tabindex");
      else host.setAttribute("tabindex", previousTabIndex);
    },
  };
  return controller;
}

export type InputController = ReturnType<typeof registerInput>;