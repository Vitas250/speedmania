import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";

import { gameState } from "./game-state";
import "./hud.css";

function Hud() {
  const state = useSyncExternalStore(gameState.subscribe, gameState.getSnapshot, gameState.getSnapshot);
  return (
    <div className="gameix-hud-frame">
      <span className="gameix-hud-objective">{state.objective}</span>
    </div>
  );
}

export function mountHud() {
  const container = document.getElementById("hud");
  if (!container) throw new Error("HUD root #hud is missing.");
  // Each mount owns its element, so a hot-reloaded game can mount before the previous HUD unmounts.
  const element = container.appendChild(document.createElement("div"));
  element.style.display = "contents";
  const root = createRoot(element);
  root.render(<Hud />);
  return () => {
    root.unmount();
    element.remove();
  };
}
