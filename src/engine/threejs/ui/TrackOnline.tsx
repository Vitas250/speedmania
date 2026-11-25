import { Note } from "./Leaderboards.tsx";
import type { HudFacts } from "../game/sim.ts";

/** Campaign screen: the players racing online on the selected track right now, in a small window under the table; its list scrolls. */
export default function TrackOnline({ facts }: { facts: HudFacts }) {
  const { board, boardState } = facts;
  return (
    <div className="sm-card sm-racing">
      <div className="sm-card-preview">
        <h3>
          <span>Online on track {String(facts.trackId).padStart(2, "0")}</span>
        </h3>
      </div>
      <div className="sm-racing-list">
        {!board ? (
          <Note>{boardState === "failed" ? "Online players unreachable." : "Loading"}</Note>
        ) : board.racing.length ? (
          board.racing.map((username) => (
            <div key={username} className="sm-card-row">
              <span>
                <i />
                <b className="sm-name">{username}</b>
              </span>
            </div>
          ))
        ) : (
          <Note>Nobody online right now.</Note>
        )}
      </div>
    </div>
  );
}