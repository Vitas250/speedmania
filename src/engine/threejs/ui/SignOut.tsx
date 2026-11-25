import { useState } from "react";
import ConfirmPopup from "./ConfirmPopup.tsx";
import type { ScreenProps } from "./parts.tsx";

/** Settings: the Sign out button and the pop-up that confirms it. */
export default function SignOut({ actions }: ScreenProps) {
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <button className="sm-chip" onClick={() => setConfirming(true)}>
        Sign out
      </button>
      {confirming && (
        <ConfirmPopup title="Sign out" confirm="Sign out" calm onConfirm={actions.signOut} onCancel={() => setConfirming(false)}>
          Sign out of your profile? Your username and online times are kept.
        </ConfirmPopup>
      )}
    </>
  );
}