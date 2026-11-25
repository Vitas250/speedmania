import { useLayoutEffect, useRef } from "react";

/** The lean of the slanted containers, as in the stylesheet's --slant. */
const SLANT = Math.tan((12 * Math.PI) / 180);

/**
 * For a slanted stack of buttons: whatever stands above it in the same column moves right,
 * so its bottom-left corner lies on the line the buttons' left edges make.
 */
export default function useSlantLine<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  // After every render: the profile above the title comes and goes with the account.
  useLayoutEffect(() => {
    const stack = ref.current,
      column = stack?.parentElement;
    if (!stack || !column) return;
    const align = () => {
      const foot = stack.getBoundingClientRect().bottom;
      for (let above = stack.previousElementSibling; above; above = above.previousElementSibling) {
        const rise = foot - above.getBoundingClientRect().bottom;
        (above as HTMLElement).style.transform = `translateX(${(rise * SLANT).toFixed(1)}px)`;
      }
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(column);
    return () => observer.disconnect();
  });
  return ref;
}