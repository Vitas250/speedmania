import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { AccountField, ProfileBadge } from "./Account.tsx";
import CampaignGrid, { TIERS } from "./CampaignGrid.tsx";
import Coin from "./Coin.tsx";
import EngineVolume from "./EngineVolume.tsx";
import { OnlinePill } from "./Multiplayer.tsx";
import { MULTIPLAYER_OPEN } from "../game/matchTypes.ts";
import { Board, Rank } from "./Leaderboards.tsx";
import { Hints, MenuButton, Panel, TrackPreview, type ScreenProps } from "./parts.tsx";
import PlayLabel from "./PlayLabel.tsx";
import PlayFlag from "./PlayFlag.tsx";
import ResetProgress from "./ResetProgress.tsx";
import TrackOnline from "./TrackOnline.tsx";
import CampaignOnline from "./CampaignOnline.tsx";
import useSlantLine from "./useSlantLine.ts";
import type { HudFacts } from "../game/sim.ts";
import { offline } from "../game/online.ts";
import { RACE_ONLINE_SWITCH, formatDelta, formatTime, medalFor, medalTimes, type CameraMode, type Quality } from "../game/storage.ts";
import { CAMPAIGN_SIZE, TIER_SIZE, TRACKS, isUnlocked, trackDef } from "../game/tracks.ts";

const MEDALS = ["champion", "gold", "silver", "bronze"] as const;

export const CONTROLS: Array<[keys: string, action: string]> = [
  ["W / ↑", "Accelerate"],
  ["S / ↓", "Brake / reverse"],
  ["Space", "Brake / air brake"],
  ["A D / ← →", "Steer"],
  ["Enter", "Respawn at checkpoint"],
  ["Del / Backspace", "Restart run"],
  ["C", "Change camera"],
  ["1 / 2 / 3", "Chase / Close / Cockpit camera"],
  ["G", "Toggle ghost"],
  ["R", "Toggle records"],
  ["M", "Toggle sound"],
  ["T", "Chat in an online race"],
  ["Esc", "Pause"],
];

/** The medal held on every campaign track: the lowest of them, or none while any track lacks one. */
function campaignMedal(bests: HudFacts["bests"]) {
  let lowest = 0;
  for (const track of TRACKS) {
    const medal = medalFor(bests[track.id], track.champion);
    if (!medal) return null;
    lowest = Math.max(lowest, MEDALS.indexOf(medal));
  }
  return MEDALS[lowest];
}

export function MainMenu(props: ScreenProps) {
  const { facts, actions } = props;
  const medal = campaignMedal(facts.bests);
  // The profile and the title stand on the line of the buttons' slanted left edges.
  const nav = useSlantLine<HTMLElement>();
  return (
    <Panel className="sm-screen">
      <ProfileBadge {...props} />
      <h1 className="sm-title">
        Speed<em>Mania</em>
      </h1>
      <nav className="sm-nav" ref={nav}>
        {/* A medal on every track earns the Play button's flag. */}
        <MenuButton
          first
          badge={medal && <Coin medal={medal} />}
          art={medal ? <PlayFlag /> : undefined}
          onClick={() => actions.go("tracks")}
        >
          {facts.account.state === "offline" && !offline ? "Campaign offline" : "Campaign"}
        </MenuButton>
        {/* Offline there are no servers to join: the button stays in line, disabled. */}
        {MULTIPLAYER_OPEN && (
          <MenuButton badge={<OnlinePill facts={facts} />} onClick={offline ? undefined : () => actions.go("multiplayer")}>
            Multiplayer
          </MenuButton>
        )}
        <MenuButton onClick={() => actions.go("garage")}>Style</MenuButton>
        <MenuButton onClick={() => actions.go("settings")}>Settings</MenuButton>
      </nav>
      <Hints />
    </Panel>
  );
}

/** What still stands between the player and the next tier. */
function lockNote(facts: HudFacts) {
  const built = TRACKS.length;
  for (let tier = 1; tier * TIER_SIZE < built; tier++) {
    if (!isUnlocked(tier * TIER_SIZE + 1, facts.bests)) {
      return `Earn Bronze or better on every ${TIERS[tier - 1][0]} track to open ${TIERS[tier][0]}.`;
    }
  }
  return built < CAMPAIGN_SIZE ? `Tracks ${String(built + 1).padStart(2, "0")}–${CAMPAIGN_SIZE} are locked.` : "";
}

export function TrackSelect(props: ScreenProps) {
  const { facts, actions } = props;
  const times = medalTimes(facts.champion);
  const earned = medalFor(facts.best, facts.champion);
  const rank = earned ? MEDALS.indexOf(earned) : MEDALS.length;
  const back = () => actions.go("menu");
  // Offline there are no leaderboards or online players: the medals show, and the online panels stay hidden.
  const boards = facts.boards && !offline;
  return (
    <Panel className="sm-screen sm-campaign" onBack={back}>
      <h2 className="sm-heading">Campaign</h2>
      <div className="sm-campaign-body">
        {/* Each open tile carries its medal, or the player's leaderboard position. */}
        <CampaignGrid
          {...props}
          badge={(track) =>
            boards ? <Rank rank={facts.ranks[track]} /> : <Coin medal={medalFor(facts.bests[track], trackDef(track).champion)} />
          }
        />
        {RACE_ONLINE_SWITCH && !offline && <CampaignOnline {...props} />}
        {/* Racing alone and unseen, the player sees nobody online either. */}
        {facts.settings.campaignOnline && !offline && <TrackOnline facts={facts} />}
        <div className="sm-card">
          <TrackPreview facts={facts} />
          {boards ? (
            <Board {...props} />
          ) : (
            <>
              <div className="sm-card-best">
                <span>
                  <small>Personal best</small>
                  <strong className="sm-mono">{facts.best === null ? "--:--.---" : formatTime(facts.best)}</strong>
                </span>
              </div>
              {MEDALS.map((medal, i) => (
                <div key={medal} className="sm-card-row" data-earned={i >= rank || undefined} data-best={i === rank || undefined}>
                  <span>
                    <Coin medal={medal} />
                    <b>{medal}</b>
                    <i className="sm-mono">{formatTime(times[medal])}</i>
                  </span>
                </div>
              ))}
            </>
          )}
          <MenuButton first onClick={actions.startRace} art={<PlayFlag />}>
            <PlayLabel facts={facts} />
          </MenuButton>
          {lockNote(facts) && (
            <p className="sm-card-note">
              <span>{lockNote(facts)}</span>
            </p>
          )}
        </div>
      </div>
      <div className="sm-slant sm-back">
        {!offline && (
          <MenuButton ghost onClick={() => actions.showBoards(!facts.boards)}>
            {facts.boards ? "Show medals" : "Show records"}
          </MenuButton>
        )}
        <MenuButton onClick={back}>Back</MenuButton>
      </div>
      <Hints back />
    </Panel>
  );
}

// Sixteen of each, shown as two rows of eight.
const PAINTS = [
  ...["#00a36c", "#1f5fd6", "#16357f", "#e8483f", "#f2c14e", "#f2f5fa", "#8a5fd6", "#f28b3c"],
  ...["#20252f", "#8bd645", "#59c2ff", "#8a1f33", "#b5651d", "#a4adba", "#e2408f", "#12b5c9"],
];
const ACCENTS = [
  ...["#35f0a8", "#7df7ff", "#ffe14d", "#ff6ad5", "#ff7a3c", "#ffffff", "#ff4d4d", "#4d8dff"],
  ...["#2ee6c8", "#b6ff3c", "#ffb000", "#b46bff", "#ff2e7e", "#ff9d8a", "#3cff5a", "#9db4ff"],
];

export function GarageScreen({ facts, actions }: ScreenProps) {
  const { garage } = facts;
  const back = () => actions.go("menu");
  const swatches = (colors: string[], current: string, key: "paint" | "accent") => (
    <div className="sm-row">
      {colors.map((color, i) => (
        <button
          key={color}
          className="sm-swatch"
          data-first={key === "paint" && i === 0 ? true : undefined}
          style={{ background: color }}
          aria-label={`${key} ${color}`}
          aria-pressed={current === color}
          onClick={() => actions.setGarage({ [key]: color })}
        />
      ))}
    </div>
  );
  return (
    <Panel className="sm-screen" onBack={back}>
      <div className="sm-card sm-garage-card">
        {/* The title stands on the card's leaning top-left corner. */}
        <h2 className="sm-heading">Style</h2>
        <div className="sm-card-preview">
          <h3>
            <span>Choose your paint</span>
          </h3>
        </div>
        <div className="sm-card-best">
          <span>
            <small>Paint</small>
            {swatches(PAINTS, garage.paint, "paint")}
          </span>
        </div>
        <div className="sm-card-best">
          <span>
            <small>Accent</small>
            {swatches(ACCENTS, garage.accent, "accent")}
          </span>
        </div>
        <MenuButton onClick={back}>Back</MenuButton>
      </div>
      <Hints back />
    </Panel>
  );
}

function Choice<T extends string>({ options, value, onPick }: { options: T[]; value: T; onPick(option: T): void }) {
  return (
    <div className="sm-row">
      {options.map((option) => (
        <button key={option} className="sm-chip" aria-pressed={value === option} onClick={() => onPick(option)}>
          {option}
        </button>
      ))}
    </div>
  );
}

export function ControlsList() {
  return (
    <div className="sm-keys">
      {CONTROLS.map(([keys, action]) => (
        <span key={keys} style={{ display: "contents" }}>
          <b>{keys}</b>
          <span>{action}</span>
        </span>
      ))}
      <b>Gamepad</b>
      <span>Stick steer · RT gas · LT brake · Y respawn · Back restart · RB camera · Start pause</span>
    </div>
  );
}

export function SettingsFields({ facts, actions }: ScreenProps) {
  const { settings } = facts;
  return (
    <>
      <div className="sm-field">
        <span>Volume</span>
        <div className="sm-row">
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={settings.volume}
            aria-label="Volume"
            onChange={(event) => actions.setSettings({ volume: Number(event.target.value) })}
          />
          <button className="sm-chip" aria-pressed={settings.muted} onClick={() => actions.setSettings({ muted: !settings.muted })}>
            {settings.muted ? "Muted" : "Mute"}
          </button>
        </div>
      </div>
      <EngineVolume value={settings.engineVolume} onChange={(engineVolume) => actions.setSettings({ engineVolume })} />
      <div className="sm-field">
        <span>Camera</span>
        <Choice<CameraMode> options={["chase", "close", "cockpit"]} value={settings.camera} onPick={(camera) => actions.setSettings({ camera })} />
      </div>
      <div className="sm-field">
        <span>Ghost</span>
        <Choice options={["on", "off"]} value={settings.ghost ? "on" : "off"} onPick={(value) => actions.setSettings({ ghost: value === "on" })} />
      </div>
      <div className="sm-field">
        <span>Graphics quality</span>
        <Choice<Quality> options={["low", "medium", "high"]} value={settings.quality} onPick={(quality) => actions.setSettings({ quality })} />
      </div>
      <div className="sm-field">
        <span>Grass</span>
        <Choice<"low" | "medium" | "high"> options={["low", "medium", "high"]} value={settings.grass} onPick={(grass) => actions.setSettings({ grass })} />
      </div>
      <div className="sm-field">
        <span>Anti-aliasing</span>
        <Choice options={["on", "off"]} value={settings.antialias ? "on" : "off"} onPick={(value) => actions.setSettings({ antialias: value === "on" })} />
      </div>
    </>
  );
}

export function SettingsScreen(props: ScreenProps) {
  return <SettingsLayout {...props} back={() => props.actions.go("menu")} />;
}

/** The Settings screen over a paused race: centred, untitled, without the online profile and progress sections. */
export function RaceSettings(props: ScreenProps & { back(): void }) {
  return <SettingsLayout {...props} race />;
}

function SettingsLayout(props: ScreenProps & { back(): void; race?: boolean }) {
  const { back, race } = props;
  const list = useHeadingOnList();
  useCentredLean(list, Boolean(race));
  return (
    <Panel className={race ? "sm-screen sm-settings sm-race-settings" : "sm-screen sm-settings"} onBack={back}>
      {!race && <h2 className="sm-heading">Settings</h2>}
      <div className="sm-side" ref={list}>
        {!race && (
          <>
            <AccountField {...props} />
            <ResetProgress {...props} />
          </>
        )}
        <SettingsFields {...props} />
        <div className="sm-field">
          <span>Controls</span>
          <ControlsList />
        </div>
      </div>
      {/* Back stays in place under the list while the settings scroll. */}
      <div className="sm-slant sm-side-foot">
        <MenuButton first onClick={back}>
          Back
        </MenuButton>
      </div>
      {!race && <Hints back />}
    </Panel>
  );
}

/**
 * Settings: the list leans about the foot of Back under it, so its top-left corner lies right of the screen's edge.
 * The title above moves right to start exactly at that corner, on wide and narrow screens alike.
 */
function useHeadingOnList() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = ref.current,
      heading = list?.previousElementSibling as HTMLElement | null,
      foot = list?.nextElementSibling as HTMLElement | null,
      screen = list?.parentElement;
    if (!list || !heading || !foot || !screen) return;
    const align = () => {
      const slant = Math.tan((Math.abs(parseFloat(getComputedStyle(list).getPropertyValue("--slant"))) * Math.PI) / 180);
      const rise = foot.getBoundingClientRect().bottom - list.getBoundingClientRect().top;
      // The foot's bottom-left corner is where the list's left edge starts; the title starts there too.
      heading.style.transform = `translateX(${(rise * slant).toFixed(1)}px)`;
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(screen);
    return () => observer.disconnect();
  }, []);
  return ref;
}

/** In-race Settings: the leaning column is shifted left by half its lean, so it looks centred. */
function useCentredLean(ref: { current: HTMLDivElement | null }, on: boolean) {
  useLayoutEffect(() => {
    const list = ref.current,
      foot = list?.nextElementSibling as HTMLElement | null,
      root = list?.closest(".sm-root");
    if (!on || !list || !foot || !root) return;
    const fit = () => {
      const slant = Math.tan((Math.abs(parseFloat(getComputedStyle(list).getPropertyValue("--slant"))) * Math.PI) / 180);
      const shift = `${(-(foot.getBoundingClientRect().bottom - list.getBoundingClientRect().top) * slant) / 2}px 0`;
      list.style.translate = foot.style.translate = shift;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(root);
    return () => observer.disconnect();
  }, [ref, on]);
}

export function PauseOverlay(props: ScreenProps) {
  const { actions } = props;
  // "back" is the pause menu come back to from Settings, with Settings selected.
  const [view, setView] = useState<"pause" | "settings" | "back">("pause");
  const inSettings = view === "settings";
  const card = useRef<HTMLDivElement>(null);
  // The race ignores the gamepad while paused, so it is read here: Start resumes; in Settings, Start or B goes back.
  useEffect(() => {
    let frame = 0,
      held = true;
    const poll = () => {
      const pad = navigator.getGamepads?.().find((candidate) => candidate && candidate.connected);
      const pressed = Boolean(pad?.buttons[9]?.pressed || (inSettings && pad?.buttons[1]?.pressed));
      if (pressed && !held) return inSettings ? setView("back") : actions.resume();
      held = pressed;
      frame = requestAnimationFrame(poll);
    };
    frame = requestAnimationFrame(poll);
    // Esc closes the menu as it opened it, wherever focus is; in Settings it goes back to the menu instead.
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.code === "Escape" && !event.repeat && !inSettings) actions.resume();
    };
    window.addEventListener("keydown", escape);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", escape);
    };
  }, [actions, inSettings]);
  // Runs after the menu's own focus on Resume.
  useEffect(() => {
    if (view === "back") card.current?.querySelector<HTMLElement>("button:nth-of-type(3)")?.focus();
  }, [view]);
  if (inSettings) return <RaceSettings {...props} back={() => setView("back")} />;
  return (
    <Panel className="sm-overlay" onBack={actions.resume}>
      <div className="sm-card sm-result-card sm-pause-card" ref={card}>
        <div className="sm-card-preview">
          <h3>
            <span>Paused</span>
          </h3>
        </div>
        <MenuButton first onClick={actions.resume}>
          Resume
        </MenuButton>
        <MenuButton ghost onClick={actions.retry}>
          {props.facts.match?.mode === "rounds" ? "Give up" : "Restart"}
        </MenuButton>
        <MenuButton ghost onClick={() => setView("settings")}>
          Settings
        </MenuButton>
        {/* On a server: back to the server list. */}
        {props.facts.match ? (
          <MenuButton ghost onClick={actions.leaveServer}>
            Leave server
          </MenuButton>
        ) : (
          <MenuButton ghost onClick={() => actions.go("tracks")}>
            Back to menu
          </MenuButton>
        )}
      </div>
    </Panel>
  );
}

/** Where the finished run went: this device only, or the leaderboard as well. */
function postNote(facts: HudFacts) {
  if (facts.account.state !== "ready") return "Saved on this device.";
  if (facts.sync === "busy") return "Posting to the leaderboard";
  if (facts.sync === "failed") return "Saved on this device. Leaderboard unreachable.";
  const rank = facts.ranks[facts.trackId];
  return rank ? `Leaderboard rank ${rank}` : "Saved on this device.";
}

export function ResultsOverlay({ facts, actions }: ScreenProps) {
  const result = facts.result;
  if (!result) return null;
  const times = medalTimes(facts.champion);
  const rank = result.medal ? MEDALS.indexOf(result.medal) : MEDALS.length;
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Delete" || event.key === "Backspace") actions.retry();
  };
  return (
    <div onKeyDown={onKeyDown}>
      <Panel className="sm-overlay" onBack={() => actions.go("tracks")}>
        <div className="sm-card sm-result-card">
          <TrackPreview facts={facts} />
          <div className="sm-card-best">
            <span>
              <small>Finish time · {result.medal ? `${result.medal} medal` : "No medal"}</small>
              <strong className="sm-mono">{formatTime(result.time)}</strong>
              <b className={result.newBest ? "sm-ahead" : result.delta !== null ? "sm-behind" : undefined}>
                {result.delta === null
                  ? "First personal best"
                  : result.newBest
                    ? `New personal best ${formatDelta(result.delta)}`
                    : `${formatDelta(result.delta)} off personal best`}
              </b>
            </span>
          </div>
          {MEDALS.map((medal, i) => (
            <div key={medal} className="sm-card-row" data-earned={i >= rank || undefined} data-best={i === rank || undefined}>
              <span>
                <Coin medal={medal} />
                <b>{medal}</b>
                <i className="sm-mono">{formatTime(times[medal])}</i>
              </span>
            </div>
          ))}
          <MenuButton first onClick={actions.retry}>
            Retry
          </MenuButton>
          {/* The last track has no next one; a next track in a tier still locked shows disabled. */}
          {facts.trackId < CAMPAIGN_SIZE && (
            <MenuButton ghost onClick={isUnlocked(facts.trackId + 1, facts.bests) ? actions.nextTrack : undefined}>
              Next track
            </MenuButton>
          )}
          <MenuButton ghost onClick={() => actions.go("tracks")}>
            Back to menu
          </MenuButton>
          <p className="sm-card-note">
            <span>{postNote(facts)}</span>
          </p>
        </div>
      </Panel>
    </div>
  );
}