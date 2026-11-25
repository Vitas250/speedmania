/**
 * Where the menus cover the game's canvas: the boxes of every visible painted element (a background, text,
 * an image) in the HUD, with a margin. Read at most twice a second.
 */
const MARGIN = 0.025;

export function createUiCover(canvas: HTMLCanvasElement) {
  let rects: DOMRect[] = [],
    readAt = -Infinity;

  function read() {
    rects = [];
    const root = document.querySelector(".sm-root");
    if (!root) return;
    const area = window.innerWidth * window.innerHeight;
    for (const element of root.querySelectorAll<HTMLElement>("*")) {
      const style = getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") continue;
      // The slanted buttons and cards paint their backgrounds on ::before and ::after.
      const fills = (look: CSSStyleDeclaration) =>
        !/rgba\(0, 0, 0, 0\)|transparent/.test(look.backgroundColor) || look.backgroundImage !== "none";
      const painted =
        fills(style) ||
        fills(getComputedStyle(element, "::before")) ||
        fills(getComputedStyle(element, "::after")) ||
        /^(BUTTON|INPUT|H1|H2|H3)$/.test(element.tagName) ||
        element.tagName === "svg" ||
        element.tagName === "IMG" ||
        [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
      if (!painted) continue;
      const rect = element.getBoundingClientRect();
      // A box over most of the window is a screen's frame, not a menu.
      if (rect.width && rect.height && rect.width * rect.height < area * 0.5) rects.push(rect);
    }
  }

  /** Whether a screen spot (u across, v down, 0 to 1) lies on or near the menus. */
  return (u: number, v: number) => {
    const now = performance.now();
    if (now - readAt > 500) {
      readAt = now;
      read();
    }
    const box = canvas.getBoundingClientRect(),
      x = box.left + u * box.width,
      y = box.top + v * box.height,
      margin = MARGIN * box.height;
    return rects.some((r) => x > r.left - margin && x < r.right + margin && y > r.top - margin && y < r.bottom + margin);
  };
}