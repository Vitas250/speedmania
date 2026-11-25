import { useState } from "react";
import ConfirmPopup from "./ConfirmPopup.tsx";
import type { ScreenProps } from "./parts.tsx";

/** Settings: the Delete profile button and the pop-up that confirms it. */
export default function ProfileDelete({ facts, actions }: ScreenProps) {
  const [state, setState] = useState<"closed" | "open" | "busy" | "failed">("closed");
  const busy = state === "busy";
  const erase = async () => {
    setState("busy");
    // On success the profile is gone and this button with it.
    if (!(await actions.deleteProfile())) setState("failed");
  };
  return (
    <>
      <button className="sm-chip" data-danger onClick={() => setState("open")}>
        Delete profile
      </button>
      {state !== "closed" && (
        <ConfirmPopup
          title="Delete profile"
          confirm={busy ? "Deleting" : "Delete"}
          busy={busy}
          problem={state === "failed" ? "Could not delete the profile. Try again." : null}
          onConfirm={() => void erase()}
          onCancel={() => setState("closed")}
        >
          Delete <b className="sm-name">{facts.account.username}</b> and all your online times?
          <small>This cannot be undone.</small>
        </ConfirmPopup>
      )}
    </>
  );
}