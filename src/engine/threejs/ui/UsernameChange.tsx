import { useState } from "react";
import type { ScreenProps } from "./parts.tsx";
import type { NameProblem } from "../game/account.ts";

export const PROBLEMS: Record<NameProblem, string> = {
  taken: "That username is taken.",
  invalid: "Use 3 to 24 letters, numbers, dots, dashes or underscores.",
  failed: "Could not reach the server. Try again.",
};

/** Settings: type a new username, check that it is free, then confirm the change. */
export default function UsernameChange({ facts, actions, onDone }: ScreenProps & { onDone(): void }) {
  const [name, setName] = useState(facts.account.username ?? "");
  // Confirm opens only once the name as typed has been checked and found free.
  const [status, setStatus] = useState<"idle" | "busy" | "free" | NameProblem>("idle");
  const busy = status === "busy";
  const check = async () => {
    setStatus("busy");
    setStatus((await actions.checkUsername(name)) ?? "free");
  };
  const confirm = async () => {
    setStatus("busy");
    const problem = await actions.renameUsername(name);
    if (problem) setStatus(problem);
    else onDone();
  };
  return (
    <>
      <div className="sm-row sm-rename">
        <input
          value={name}
          maxLength={24}
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
          aria-label="New username"
          placeholder="New username"
          onChange={(event) => {
            setName(event.target.value);
            setStatus("idle");
          }}
          onKeyDown={(event) => event.key === "Enter" && !busy && void (status === "free" ? confirm() : check())}
        />
        <button className="sm-chip" disabled={busy || name.trim().length < 3 || status === "free"} onClick={() => void check()}>
          Check
        </button>
        <button className="sm-chip" data-confirm disabled={status !== "free"} onClick={() => void confirm()}>
          Confirm
        </button>
        <button className="sm-chip" disabled={busy} onClick={onDone}>
          Cancel
        </button>
      </div>
      <span role="status" data-tone={status === "free" ? "good" : status === "idle" || busy ? undefined : "bad"}>
        {status === "idle"
          ? "Check that the name is free, then confirm."
          : busy
            ? "Checking"
            : status === "free"
              ? "Available."
              : PROBLEMS[status]}
      </span>
    </>
  );
}