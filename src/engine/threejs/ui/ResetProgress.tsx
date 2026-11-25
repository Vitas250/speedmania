import { useState } from "react";
import ConfirmPopup from "./ConfirmPopup.tsx";
import type { ScreenProps } from "./parts.tsx";

/** Settings: the Reset progress button and the pop-up that confirms it. */
export default function ResetProgress({ facts, actions }: ScreenProps) {
  const [state, setState] = useState<"closed" | "open" | "busy" | "failed">("closed");
  const busy = state === "busy";
  // Times posted from another device count as progress too.
  const empty = !facts.progress && !Object.keys(facts.ranks).length;
  const erase = async () => {
    setState("busy");
    setState((await actions.resetProgress()) ? "closed" : "failed");
  };
  return (
    <div className="sm-field">
      <span>Progress</span>
      <div className="sm-row">
        <button className="sm-chip" disabled={empty} onClick={() => setState("open")}>
          {empty ? "No progress saved" : "Reset progress"}
        </button>
      </div>
      {state !== "closed" && (
        <ConfirmPopup
          title="Reset progress"
          confirm={busy ? "Erasing" : "Erase"}
          busy={busy}
          problem={state === "failed" ? "Could not reach the leaderboard. Nothing was erased. Try again." : null}
          onConfirm={() => void erase()}
          onCancel={() => setState("closed")}
        >
          Erase all times, medals, ghosts and your online leaderboard times?
          <small>This cannot be undone.</small>
        </ConfirmPopup>
      )}
    </div>
  );
}