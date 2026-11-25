import { useEffect, useState } from "react";
import Flag from "./Flag.tsx";
import type { HudFacts } from "../game/sim.ts";

/** True while Tab is held down. Letting go anywhere, or leaving the window, lets go of it. */
export function useTabHeld() {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.code !== "Tab") return;
      event.preventDefault();
      setHeld(true);
    };
    const up = (event: KeyboardEvent) => event.code === "Tab" && setHeld(false);
    const release = () => setHeld(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", release);
    };
  }, []);
  return held;
}

/** Centre of the screen: everyone in the track's online race, numbered in the order they joined, the player's own line in green. */
export default function OnlinePlayers({ facts }: { facts: HudFacts }) {
  const { state, roster } = facts.room;
  const me = facts.account.username;
  return (
    <aside className="sm-online-list sm-slant" aria-label="Online">
      <h3>
        <span>Online</span>
      </h3>
      {/* Ten rows show at once; the rest scroll under the title. Scrolling with the mouse must not take the keys from the car. */}
      <ol onMouseDown={(event) => event.preventDefault()}>
        {state !== "live" ? (
          <li data-note>{state === "full" ? "Race full" : state === "connecting" ? "Connecting" : "Offline"}</li>
        ) : (
          roster.map((player, i) => (
            <li key={player.seat} data-own={player.username === me || undefined}>
              <em>{i + 1}</em>
              {/* As in the records table: the player's own flag comes from their profile when the race has none for them. */}
              <Flag code={player.country ?? (player.username === me ? facts.account.country : null)} />
              <b>{player.username}</b>
            </li>
          ))
        )}
      </ol>
    </aside>
  );
}