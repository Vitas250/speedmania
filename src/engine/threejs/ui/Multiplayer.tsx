import { useLayoutEffect, useRef } from "react";
import TrackThumb from "./TrackThumb.tsx";
import PlayFlag from "./PlayFlag.tsx";
import { Hints, MenuButton, Panel, type ScreenProps } from "./parts.tsx";
import { SERVERS, SERVER_MAX, SERVER_NAMES, type ServerId } from "../game/matchTypes.ts";
import type { HudFacts } from "../game/sim.ts";
import { offline } from "../game/online.ts";
import { trackDef } from "../game/tracks.ts";

/** Each description line starts on a line of its own. */
const ABOUT: Record<ServerId, { text: string[]; rules: string[] }> = {
  rounds: {
    text: ["Everyone starts together."],
    rules: ["Score points", "First to 50 points wins"],
  },
  timeattack: {
    text: ["Unlimited runs against the clock."],
    rules: ["5 minutes per track", "Best time wins"],
  },
};

/** Players on both servers, as the lobby last read them; null before the first read. */
export function onlineCount(facts: HudFacts) {
  const known = SERVERS.map((id) => facts.servers[id]).filter(Boolean);
  return known.length ? known.reduce((sum, server) => sum + server!.players, 0) : null;
}

/** The main menu's "● 23 online" on the Multiplayer button: both servers' players together, shown once anyone is on one. */
export function OnlinePill({ facts }: { facts: HudFacts }) {
  const count = onlineCount(facts);
  if (!count) return null;
  return (
    <b className="sm-online-pill">
      <i />
      {count} online
    </b>
  );
}

function ServerCard({ id, facts, actions, first }: ScreenProps & { id: ServerId; first: boolean }) {
  const status = facts.servers[id];
  const about = ABOUT[id];
  const full = Boolean(status && status.players >= status.max);
  const joining = facts.joining === id;
  // Only a signed-in player with a username races online.
  const open = facts.account.state === "ready" && !facts.joining && !full;
  const def = status ? trackDef(status.track) : null;
  return (
    <article className="sm-server">
      {/* The Paint card's green title strip. */}
      <div className="sm-card-preview">
        <h3>
          <span>{SERVER_NAMES[id]}</span>
        </h3>
      </div>
      <div className="sm-server-about">
        <p>
          {about.text.map((line) => (
            <span key={line} className="sm-server-line">
              {line}
            </span>
          ))}
        </p>
        {/* Offline there are no servers, so nothing is live. */}
        {!offline && (
          <b className="sm-badge sm-live">
            <i />
            Live
          </b>
        )}
      </div>
      <ul>
        {about.rules.map((rule) => (
          <li key={rule}>
            <span>{rule}</span>
          </li>
        ))}
      </ul>
      <div className="sm-server-track" data-sky={def?.sky}>
        <span>
          <small>Now racing</small>
          <strong>{def ? `${String(def.id).padStart(2, "0")} · ${def.name}` : "--"}</strong>
        </span>
        {/* The map takes the room right of the name, kept clear of the box's leaning right edge. */}
        <div className="sm-server-map">{def && <TrackThumb id={def.id} fit />}</div>
      </div>
      <div className="sm-server-foot">
        <span>
          <small>Players</small>
          <strong>{`${status ? status.players : "-"} / ${status?.max ?? SERVER_MAX}`}</strong>
        </span>
        <MenuButton first={first} onClick={open ? () => actions.joinServer(id) : undefined} art={<PlayFlag />}>
          {offline ? "Offline" : full ? "Full" : joining ? "Joining" : "Join"}
        </MenuButton>
      </div>
    </article>
  );
}

/**
 * The cards lean as one block about the foot of Back, so the Rounds card's left edge continues Back's.
 * The block is narrowed so its right edge is that line turned half round the screen's centre:
 * as far from the right edge at the top as the left line is from the left edge at the bottom.
 */
function useMirroredEdges() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const cards = ref.current,
      stage = cards?.parentElement,
      back = stage?.nextElementSibling as HTMLElement | null,
      screen = stage?.parentElement;
    if (!cards || !back || !screen) return;
    const fit = () => {
      // The cards sit centred, wherever that leaves them: they lean about the foot of Back, however far below it is.
      const foot = back.getBoundingClientRect().bottom;
      cards.style.transformOrigin = `0 ${(foot - cards.getBoundingClientRect().top).toFixed(1)}px`;
      if (matchMedia("(max-width: 760px)").matches) return void (cards.style.width = "");
      const slant = Math.tan((Math.abs(parseFloat(getComputedStyle(cards).getPropertyValue("--slant"))) * Math.PI) / 180);
      const box = screen.getBoundingClientRect();
      const shrink = slant * (2 * (foot - box.top) - box.height);
      cards.style.width = `calc(100% - ${Math.max(0, shrink).toFixed(1)}px)`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(screen);
    observer.observe(cards);
    return () => observer.disconnect();
  }, []);
  return ref;
}

/** The two always-on servers side by side: their mode, rules, current track and players, read live. */
export function MultiplayerScreen(props: ScreenProps) {
  const back = () => props.actions.go("menu");
  const cards = useMirroredEdges();
  return (
    <Panel className="sm-screen sm-multi" onBack={back}>
      {/* Between the title's room and Back, the cards stand centred. */}
      <div className="sm-multi-stage">
        <div className="sm-multi-cards" ref={cards}>
          {/* The title stands upright over the Rounds card's leaning top-left corner. */}
          <h2 className="sm-heading">Multiplayer</h2>
          {SERVERS.map((id, i) => (
            <ServerCard key={id} id={id} first={i === 0} {...props} />
          ))}
        </div>
      </div>
      <div className="sm-slant sm-back">
        <MenuButton onClick={back}>Back</MenuButton>
      </div>
      <Hints back />
    </Panel>
  );
}