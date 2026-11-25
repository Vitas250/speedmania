import { useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from "react";
import OnlinePlayers, { useTabHeld } from "./ui/OnlinePlayers.tsx";
import "../../gameix/hud/hud.css";
import "./ui/speed.css";
import "./ui/online.css";
import "./ui/race-online.css";
import "./ui/track-online.css";
import "./ui/records.css";
import "./ui/countries.css";
import "./ui/live-map.css";
import "./ui/settings.css";
import "./ui/multiplayer.css";
import "./ui/badge.css";
import LiveMap from "./ui/LiveMap.tsx";
import { MatchBox, MatchOverlay, MatchPopup, MatchRestart, MatchTable, betweenRuns } from "./ui/MatchHud.tsx";
import { MultiplayerScreen } from "./ui/Multiplayer.tsx";
import { SERVER_NAMES } from "./game/matchTypes.ts";
import Records from "./ui/Records.tsx";
import { RaceChat, RaceNotices } from "./ui/RaceOnline.tsx";
import type { GameActions, HudFacts, Live } from "./game/sim.ts";
import { offline } from "./game/online.ts";
import { formatDelta, formatTime } from "./game/storage.ts";
import { ConnectingOverlay, UsernameOverlay } from "./ui/Account.tsx";
import SignInGate from "./ui/SignIn.tsx";
import { GarageScreen, MainMenu, PauseOverlay, ResultsOverlay, SettingsScreen, TrackSelect } from "./ui/Screens.tsx";

interface HudStore {
  subscribe(listener: () => void): () => void;
  getSnapshot(): HudFacts;
}

const time = (ms: number | null | undefined) => (ms == null ? "--:--.---" : formatTime(ms));

function PacePanel({ facts, live }: { facts: HudFacts; live: Live }) {
  const rows = [...Array.from({ length: facts.checkpoints }, (_, i) => `CP ${i + 1}`), "Finish"];
  return (
    <div className="sm-pace">
      <LiveMap id={facts.trackId} live={live} />
      <p className="sm-pace-track">
        <span>
          {String(facts.trackId).padStart(2, "0")} - {facts.trackName}
        </span>
      </p>
      <header>
        <span>{facts.match ? SERVER_NAMES[facts.match.mode] : "Personal best"}</span>
        <small>{facts.account.state === "ready" ? "Online" : "Offline"}</small>
      </header>
      {rows.map((label, i) => {
        const best = facts.bestSplits?.[i];
        const run = facts.runSplits[i];
        const delta = best !== undefined && run !== undefined ? run - best : null;
        return (
          <div key={label} data-now={i === facts.checkpoint}>
            <span>{label}</span>
            <span className="sm-mono">{time(best)}</span>
            <span className={`sm-mono ${delta === null ? "" : delta <= 0 ? "sm-ahead" : "sm-behind"}`}>
              {delta === null ? (run === undefined ? "" : time(run)) : formatDelta(delta)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function TouchControls({ live }: { live: Live }) {
  const hold = (key: "accel" | "brake" | "steer", value: number) => ({
    onPointerDown: (event: PointerEvent) => {
      event.preventDefault();
      live.touch[key] = value;
    },
    onPointerUp: () => (live.touch[key] = 0),
    onPointerCancel: () => (live.touch[key] = 0),
    onPointerLeave: () => (live.touch[key] = 0),
  });
  return (
    <div className="sm-touch">
      <div>
        <button aria-label="Steer left" {...hold("steer", -1)}>
          ◀
        </button>
        <button aria-label="Steer right" {...hold("steer", 1)}>
          ▶
        </button>
      </div>
      <div>
        <button aria-label="Brake" {...hold("brake", 1)}>
          Brake
        </button>
        <button aria-label="Accelerate" {...hold("accel", 1)}>
          Gas
        </button>
      </div>
    </div>
  );
}

function RaceHud({ facts, actions, live }: { facts: HudFacts; actions: GameActions; live: Live }) {
  const [listOpen, setListOpen] = useState(false);
  const tabHeld = useTabHeld();
  const { match } = facts;
  // Rounds: Restart and Del give the round up.
  const restart = match?.mode === "rounds" ? "Give up" : "Restart";
  return (
    <>
      {/* Keep keyboard focus on the game when these are clicked mid-race. */}
      <div className="sm-top-left" onMouseDown={(event) => event.preventDefault()}>
        <button className="sm-icon" onClick={actions.pause} aria-label="Pause">
          II
        </button>
        <button className="sm-icon" onClick={() => actions.setSettings({ muted: !facts.settings.muted })}>
          Sound: {facts.settings.muted ? "off" : "on"}
        </button>
        {/* As in the campaign; on Time attack, Records shows and hides the live ranking. No ghost or toggle in Rounds. */}
        {match?.mode !== "rounds" && (
          <button className="sm-icon" onClick={() => actions.setSettings({ ghost: !facts.settings.ghost })}>
            Ghost: {facts.settings.ghost ? "on" : "off"}
          </button>
        )}
        {match && (
          <button className="sm-icon" onClick={actions.respawn}>
            Respawn
          </button>
        )}
        <button className="sm-icon" onClick={actions.retry}>
          {restart}
        </button>
        {/* On a server the ranking is always up, so the toggle is the campaign's alone. Offline there are no records. */}
        {!match && !offline && (
          <button className="sm-icon" data-live aria-pressed={facts.records} onClick={actions.toggleRecords}>
            Records
          </button>
        )}
      </div>
      <RaceNotices facts={facts} />
      {match ? <MatchTable match={match} /> : facts.records && !offline && <Records facts={facts} actions={actions} />}
      {match && <MatchBox match={match} />}
      {match && <MatchPopup match={match} />}
      {match?.mode === "timeattack" && <MatchRestart at={facts.restartAt} />}
      <div className="sm-checkpoints">
        Checkpoints {facts.checkpoint} / {facts.checkpoints}
      </div>
      <div className="sm-top-right">
        <div className="sm-speed sm-mono">
          <span ref={(element) => void (live.speed = element)}>0</span>
          <small>km/h</small>
        </div>
        <div className="sm-mono">Best {time(facts.best)}</div>
        <div className="sm-mono">Previous {time(facts.previous)}</div>
      </div>
      {facts.count && (
        <div key={facts.count} className="sm-count" data-go={facts.count === "GO"}>
          {facts.count}
        </div>
      )}
      <div className="sm-timer">
        {facts.engineOff && <span className="sm-split sm-engine-off">Engine off</span>}
        {facts.split && (
          <span className="sm-split sm-mono" data-tone={facts.split.tone}>
            {facts.split.text}
          </span>
        )}
        <strong className="sm-mono" ref={(element) => void (live.timer = element)}>
          00:00.000
        </strong>
      </div>
      <PacePanel facts={facts} live={live} />
      {/* Bottom left: the online race's chat stands on the key hints. */}
      <div className="sm-dock" data-covered={facts.paused || (facts.phase === "finished" && !match) || undefined} data-paused={facts.paused || undefined} {...(facts.paused ? { inert: "" } : {})}>
        <RaceChat facts={facts} actions={actions} live={live} listOpen={listOpen} toggleList={() => setListOpen((open) => !open)} />
        <div className="sm-controls">
          <span>
            <b>W/↑</b>Gas
          </span>
          <span>
            <b>S/↓/Space</b>Brake
          </span>
          <span>
            <b>A D/← →</b>Steer
          </span>
          <span>
            <b>Enter</b>Respawn
          </span>
          <span>
            <b>Del</b>
            {restart}
          </span>
          <span>
            <b>C</b>Camera
          </span>
        </div>
      </div>
      {facts.phase !== "finished" && <TouchControls live={live} />}
      {facts.room.state !== "off" && (listOpen || tabHeld) && <OnlinePlayers facts={facts} />}
    </>
  );
}

export default function Hud({ state, actions, live }: { state: HudStore; actions: GameActions | null; live: Live }) {
  const facts = useSyncExternalStore(state.subscribe, state.getSnapshot, state.getSnapshot);
  if (!actions) return <div id="hud" className="gameix-hud-frame" />;
  const props = { facts, actions };
  // On the pause and results cards the keys go to the HUD, not the car: T reaches the chat from there too.
  const chatKey = (event: KeyboardEvent) => {
    if (facts.screen !== "race" || facts.paused || event.code !== "KeyT" || event.target instanceof HTMLInputElement) return;
    live.chat?.focus();
    event.preventDefault();
  };
  return (
    <div id="hud" className="gameix-hud-frame">
      <div className="sm-root" onClickCapture={actions.click} onKeyDown={chatKey}>
        {facts.screen === "menu" && <MainMenu {...props} />}
        {facts.screen === "tracks" && <TrackSelect {...props} />}
        {facts.screen === "garage" && <GarageScreen {...props} />}
        {facts.screen === "settings" && <SettingsScreen {...props} />}
        {facts.screen === "multiplayer" && <MultiplayerScreen {...props} />}
        {facts.screen === "race" && <RaceHud {...props} live={live} />}
        {facts.screen === "race" && betweenRuns(facts) && !facts.paused && <MatchOverlay {...props} />}
        {facts.screen === "race" && facts.paused && <PauseOverlay {...props} />}
        {/* On a server the finish is the server's: its results come between runs. */}
        {facts.screen === "race" && facts.phase === "finished" && !facts.match && <ResultsOverlay {...props} />}
        {/* Outside a race: the sign-in everyone needs, then the username a signed-in player still needs. */}
        {facts.screen !== "race" && facts.account.state === "signedOut" && <SignInGate {...props} />}
        {facts.screen !== "race" && facts.account.state === "checking" && <ConnectingOverlay />}
        {facts.screen !== "race" && facts.account.state === "unnamed" && <UsernameOverlay {...props} />}
      </div>
    </div>
  );
}