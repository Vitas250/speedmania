import { useEffect, useState, type ReactNode } from "react";
import Flag from "./Flag.tsx";
import { Panel, type ScreenProps } from "./parts.tsx";
import type { MatchFacts, MatchRow } from "../game/matchTypes.ts";
import type { HudFacts } from "../game/sim.ts";
import { formatTime } from "../game/storage.ts";

/** Milliseconds left until a moment on the server's clock, re-read four times a second. */
function useLeft(match: MatchFacts, at: number | null | undefined) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(timer);
  }, []);
  return at == null ? null : Math.max(0, at - (Date.now() + match.offset));
}

/** m:ss, rounded up so 0:00 is the very end. */
export function clock(ms: number) {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

const own = (match: MatchFacts, row: MatchRow) => row.seat !== null && row.seat === match.seat;

/** Left edge, in the records table's place: Rounds standings or Time attack's live ranking, the player's row in green. */
export function MatchTable({ match }: { match: MatchFacts }) {
  const rounds = match.mode === "rounds";
  return (
    // Both modes use the campaign's Records table, the player's row in bright green.
    <aside className="sm-records" aria-label={rounds ? "Standings" : "Live ranking"}>
      <h3>{rounds ? "Standings" : "Live ranking"}</h3>
      <ol onMouseDown={(event) => event.preventDefault()}>
        {match.table.length === 0 && <li data-note>Waiting for players</li>}
        {match.table.map((row, i) => (
          <li key={`${row.seat}-${row.username}`} data-own={own(match, row) || undefined}>
            <em>{i + 1}</em>
            <Flag code={row.country} />
            <b>{row.username}</b>
            <i className="sm-mono">{rounds ? row.total ?? 0 : row.time == null ? "--:--.---" : formatTime(row.time)}</i>
          </li>
        ))}
      </ol>
    </aside>
  );
}

/** How the player stands in this Rounds round. */
const entry = (match: MatchFacts) => match.entrants?.find(([seat]) => seat === match.seat)?.[1];

/** Right of centre, bare like the speed above it: Time attack's time left, or Rounds' red last call once someone has finished. */
export function MatchBox({ match }: { match: MatchFacts }) {
  const rounds = match.mode === "rounds";
  const left = useLeft(match, match.ends);
  const finishLeft = useLeft(match, match.phase === "running" ? match.finishBy : null);
  const mine = entry(match);
  const timeLeft = match.phase === "open" ? left : 0;
  if (!rounds || finishLeft !== null)
    return (
      <div className="sm-match-clock" data-alert={rounds || undefined}>
        <strong className="sm-mono">{clock((rounds ? finishLeft : timeLeft) ?? 0)}</strong>
      </div>
    );
  return (
    <div className="sm-match-box">
      {match.phase === "running" && (!mine || mine === "out") && (
        <p className="sm-match-note">
          <span>Spectating</span>
        </p>
      )}
    </div>
  );
}

/** Top centre, for a moment: "New best · P3". */
export function MatchPopup({ match }: { match: MatchFacts }) {
  const [shown, setShown] = useState<number | null>(null);
  useEffect(() => {
    if (!match.popup) return;
    setShown(match.popup.id);
    const timer = setTimeout(() => setShown(null), 2600);
    return () => clearTimeout(timer);
  }, [match.popup]);
  if (!match.popup || shown !== match.popup.id) return null;
  return (
    <div key={match.popup.id} className="sm-match-popup">
      <span>{match.popup.text}</span>
    </div>
  );
}

/** Time attack, after a finish: "Restart in 5s" under the popup, counting down to the run that starts by itself. */
export function MatchRestart({ at }: { at: number | null }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 100);
    return () => clearInterval(timer);
  }, []);
  if (at === null) return null;
  return (
    <p className="sm-match-restart">
      <span>Restart in {Math.max(1, Math.ceil((at - performance.now()) / 1000))}s</span>
    </p>
  );
}

function Row({ match, row, place, value, gain, total }: { match: MatchFacts; row: MatchRow; place: string; value: string; gain?: string; total?: string }) {
  return (
    <div className="sm-card-row sm-match-row" data-earned={own(match, row) || undefined} data-best={own(match, row) || undefined}>
      <span>
        <em>{place}</em>
        <Flag code={row.country} />
        <b>{row.username}</b>
        {gain !== undefined && <small className="sm-gain">{gain}</small>}
        {total !== undefined && <small className="sm-mono sm-match-total">{total}</small>}
        <i className="sm-mono">{value}</i>
      </span>
    </div>
  );
}

/** How long the round standings stay up once the round ends: the server's results phase. */
const STANDINGS_MS = 10000;

/** Between rounds and tracks: the round's results, the standings, then the podium, over the race. */
export function MatchOverlay({ facts }: ScreenProps) {
  const match = facts.match!;
  const rounds = match.mode === "rounds";
  // While the round runs, the wait is its end timer and then the table's own 10 seconds.
  const nextAt = match.phase === "running" ? (match.finishBy == null ? null : match.finishBy + STANDINGS_MS) : match.ends;
  const left = useLeft(match, nextAt);
  const seconds = Math.ceil((left ?? 0) / 1000);
  let title: string, rows: ReactNode, note: string;
  if (rounds) {
    // Live while the round runs, with its finishers so far; then the whole round, the DNFs last.
    title = "Round standings";
    // A player's total is the Standings table's, so the two always agree.
    const totalOf = (row: MatchRow) => row.total ?? match.table.find((line) => line.seat !== null && line.seat === row.seat)?.total ?? 0;
    const results = match.results ?? [];
    rows = results.map((row, i) => (
      <Row key={i} match={match} row={row} place={row.pos ? String(row.pos) : "–"} gain={`+${row.points ?? 0}`} total={String(totalOf(row))} value={row.time == null ? "DNF" : formatTime(row.time)} />
    ));
    note = left === null ? "" : results.some((row) => totalOf(row) >= 50) ? `${match.table[0]?.username ?? ""} wins · Next track in ${seconds}` : `Next round in ${seconds}`;
  } else {
    // Time attack's track standings: every player, those with no time after the rest.
    title = "Standings";
    rows = match.podium.map((row, i) => <Row key={i} match={match} row={row} place={String(i + 1)} value={row.time == null ? "--:--.---" : formatTime(row.time)} />);
    note = `Next track in ${seconds}`;
  }
  return (
    <Panel className="sm-overlay sm-match-overlay">
      <div className="sm-card sm-result-card sm-pause-card">
        <div className="sm-card-preview">
          <h3>
            <span>{title}</span>
          </h3>
        </div>
        {rows}
        {note && (
          <p className="sm-card-note">
            <span>{note}</span>
          </p>
        )}
      </div>
    </Panel>
  );
}

/** Whether a server's match is between runs, with its results card up. */
export const betweenRuns = (facts: HudFacts) => {
  const match = facts.match;
  if (!match) return false;
  // Rounds: once someone has finished, everyone no longer racing watches the round standings fill in.
  if (match.mode === "rounds" && match.phase === "running") return Boolean(match.results?.length) && entry(match) !== "racing";
  return ["results", "standings", "podium"].includes(match.phase);
};