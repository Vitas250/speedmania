import Flag from "./Flag.tsx";
import GhostEye from "./GhostEye.tsx";
import type { GameActions, HudFacts } from "../game/sim.ts";
import type { BoardRow } from "../game/online.ts";
import { formatTime } from "../game/storage.ts";
import "./records-eye.css";

interface LineProps {
  rank: number | null;
  username: string;
  country?: string | null;
  time: number | null;
  own?: boolean;
  /** This row's ghost is on: the GHOST setting for the player's own row, a pick for anyone else's. */
  ghost: boolean;
  onGhost: () => void;
  /** The record has a saved run, to race as a ghost and to watch. */
  available: boolean;
  /** The row's run is being watched. */
  watched: boolean;
  /** The row's run is on its way. */
  loading: boolean;
  onWatch: () => void;
}

function Line({ rank, username, country, time, own, ghost, onGhost, available, watched, loading, onWatch }: LineProps) {
  return (
    <li
      data-own={own || undefined}
      data-watched={watched || undefined}
      data-loading={loading || undefined}
      data-watchable={available || undefined}
      onClick={available ? onWatch : undefined}
    >
      <em>{rank ?? "–"}</em>
      <Flag code={country} />
      <b>{username}</b>
      <i className="sm-mono">{time === null ? "--:--.---" : formatTime(time)}</i>
      <GhostEye on={ghost} name={username} onToggle={onGhost} missing={!available} loading={loading} />
    </li>
  );
}

/**
 * Race HUD, at the screen's left edge: the track's fastest leaderboard times, with the player's own line in green.
 * The Records button shows and hides it. Each row's eye races that record's ghost; clicking a row watches its run.
 */
export default function Records({ facts, actions }: { facts: HudFacts; actions: GameActions }) {
  const { account, board, boardState } = facts;
  const mine = (row: BoardRow) => row.username === board?.me?.username;
  const top = board?.top ?? [];
  // The player's own eye is the GHOST setting and their run is the one on this device; every other row's is a pick saved for this track.
  const row = (username: string, own: boolean, saved?: boolean) => ({
    ghost: own ? facts.settings.ghost : facts.picks.includes(username),
    onGhost: () => actions.pickGhost(username, own),
    available: own ? facts.ownGhost : Boolean(saved),
    watched: facts.watching === username,
    loading: facts.ghostLoading.includes(username),
    onWatch: () => actions.watch(username, own),
  });
  return (
    <aside className="sm-records" data-ghosts aria-label="Records">
      <h3>Records</h3>
      {!board ? (
        <p>{boardState === "failed" ? "Leaderboard unreachable." : "Loading"}</p>
      ) : (
        <>
          {/* Ten rows show at once; the rest scroll under the title. Scrolling with the mouse must not take the keys from the car. */}
          <ol onMouseDown={(event) => event.preventDefault()}>
            {top.length === 0 && <li data-note>No times posted yet.</li>}
            {top.map((entry, i) => (
              <Line key={i} {...entry} own={mine(entry)} country={entry.country ?? (mine(entry) ? account.country : null)} {...row(entry.username, mine(entry), entry.ghost)} />
            ))}
          </ol>
          {/* The player's own line stays under the list when the list does not show it. */}
          <ol onMouseDown={(event) => event.preventDefault()}>
            {board.me
              ? !top.some(mine) && <Line {...board.me} country={board.me.country ?? account.country} own {...row(board.me.username, true)} />
              : account.username && <Line rank={null} username={account.username} country={account.country} time={null} own {...row(account.username, true)} />}
          </ol>
        </>
      )}
    </aside>
  );
}