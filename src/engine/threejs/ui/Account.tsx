import { useState } from "react";
import CountryPicker from "./CountryPicker.tsx";
import { countryName, flagUrl } from "./countries.ts";
import { MenuButton, Panel, type ScreenProps } from "./parts.tsx";
import ProfileDelete from "./ProfileDelete.tsx";
import SignOut from "./SignOut.tsx";
import UsernameChange, { PROBLEMS } from "./UsernameChange.tsx";
import type { Account, NameProblem } from "../game/account.ts";
import { offline } from "../game/online.ts";

const LABELS: Record<Account["state"], [name: string, note: string]> = {
  signedOut: ["Signed out", "Sign in to race"],
  checking: ["Connecting", "Checking your profile"],
  unnamed: ["Signed in", "Choose a username"],
  ready: ["", "Times post to the leaderboards"],
  offline: ["Offline", "Times saved on this device"],
};

/** Main menu badge: the signed-in player who is driving. */
export function ProfileBadge({ facts }: ScreenProps) {
  const { state, username, country } = facts.account;
  if (state === "signedOut") return null;
  const [name, note] = LABELS[state];
  const url = country ? flagUrl(country) : undefined;
  return (
    <div className="sm-panel sm-profile" data-signed={state === "ready" || state === "unnamed" || undefined}>
      {/* The player's flag once they have set a country; until then a driver's head and shoulders, on solid green once signed in. */}
      {url ? (
        <img className="sm-profile-flag" src={url} alt={countryName(country)} title={countryName(country)} draggable={false} />
      ) : (
        <i>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="7.2" r="4.2" />
            <path d="M3.5 21c0-4.9 3.8-7.6 8.5-7.6s8.5 2.7 8.5 7.6z" />
          </svg>
        </i>
      )}
      <span>
        {username ? <span className="sm-name">{username}</span> : name}
        <small>{note}</small>
      </span>
    </div>
  );
}

/** While a signed-in player's profile is read: a circular loader over the menu. */
export function ConnectingOverlay() {
  return (
    <div className="sm-overlay sm-blur" role="status" aria-label="Signing in">
      <i className="sm-spinner" />
    </div>
  );
}

/** Signed in without a username: pick one that no other player holds, and the country whose flag shows by it. */
export function UsernameOverlay({ actions }: ScreenProps) {
  const [name, setName] = useState("");
  const [country, setCountry] = useState<string | null>(null);
  const [problem, setProblem] = useState<NameProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = name.trim().length >= 3 && country !== null && !busy;
  const submit = async () => {
    if (!ready || !country) return;
    setBusy(true);
    setProblem(await actions.claimUsername(name, country));
    setBusy(false);
  };
  return (
    <Panel className="sm-overlay sm-blur">
      <div className="sm-card sm-result-card sm-pause-card">
        <div className="sm-card-preview">
          <h3>
            <span>Choose your username</span>
          </h3>
        </div>
        <label className="sm-input">
          <input
            data-first
            value={name}
            maxLength={24}
            autoComplete="off"
            spellCheck={false}
            aria-label="Username"
            placeholder="Username"
            onChange={(event) => {
              setName(event.target.value);
              setProblem(null);
            }}
            onKeyDown={(event) => event.key === "Enter" && void submit()}
          />
        </label>
        <CountryPicker value={country} onPick={setCountry} disabled={busy} />
        <p className="sm-card-note sm-card-text" data-problem={problem ? true : undefined} role="status">
          <span>
            {problem
              ? PROBLEMS[problem]
              : "3 to 24 letters, numbers, dots, dashes or underscores. Your username and flag show on the leaderboards."}
          </span>
        </p>
        <MenuButton onClick={ready ? () => void submit() : undefined}>{busy ? "Checking" : "Confirm"}</MenuButton>
        <MenuButton ghost onClick={actions.signOut}>
          Sign out
        </MenuButton>
      </div>
    </Panel>
  );
}

/** Settings: the country whose flag shows by the player's name, saved as soon as it is picked. */
function CountryField({ facts, actions }: ScreenProps) {
  const [status, setStatus] = useState<"idle" | "busy" | "saved" | "failed">("idle");
  const pick = async (code: string) => {
    if (code === facts.account.country) return;
    setStatus("busy");
    setStatus((await actions.setCountry(code)) ? "saved" : "failed");
  };
  return (
    <>
      <span>Country</span>
      <CountryPicker value={facts.account.country ?? null} onPick={(code) => void pick(code)} disabled={status === "busy"} />
      {status !== "idle" && (
        <span role="status" data-tone={status === "saved" ? "good" : status === "failed" ? "bad" : undefined}>
          {status === "busy" ? "Saving" : status === "saved" ? "Saved." : "Could not reach the server. Try again."}
        </span>
      )}
    </>
  );
}

/** Settings: change the username and country, sign out, and erase the profile with its online times. */
export function AccountField({ facts, actions }: ScreenProps) {
  const [renaming, setRenaming] = useState(false);
  const { state, username } = facts.account;
  return (
    <div className="sm-field">
      <span>Online profile</span>
      {/* The username on a line of its own, with its change button under it. */}
      {renaming && state === "ready" ? (
        <UsernameChange facts={facts} actions={actions} onDone={() => setRenaming(false)} />
      ) : (
        <div className="sm-row">
          {username ? <span className="sm-name">{username}</span> : <span>{LABELS[state][0]}</span>}
          {state === "ready" && (
            <button className="sm-chip" onClick={() => setRenaming(true)}>
              Change username
            </button>
          )}
        </div>
      )}
      {state === "ready" && <CountryField facts={facts} actions={actions} />}
      {/* Under a dividing line: sign out, then delete. Offline nobody is signed in, so neither shows. */}
      {!offline && state !== "signedOut" && state !== "checking" && (
        <div className="sm-row sm-divided">
          <SignOut facts={facts} actions={actions} />
          {state === "ready" && <ProfileDelete facts={facts} actions={actions} />}
        </div>
      )}
    </div>
  );
}