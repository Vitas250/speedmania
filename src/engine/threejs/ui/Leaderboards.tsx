import Flag from "./Flag.tsx";
import { MenuButton, type ScreenProps } from "./parts.tsx";
import type { BoardRow } from "../game/online.ts";
import { formatTime } from "../game/storage.ts";

/** Campaign tile badge: the player's leaderboard position on that track. */
export function Rank({ rank }: { rank?: number }) {
  if (!rank) return null;
  return (
    <em className="sm-rank">
      Top <b>{rank}</b>
    </em>
  );
}

/** `live` false, as with RACE ONLINE off: nobody shows as in a race. */
function Row({ row, own, country, live }: { row: BoardRow; own?: boolean; country?: string | null; live: boolean }) {
  return (
    <div className="sm-card-row" data-best={own || undefined} data-earned={own || undefined}>
      <span>
        <em>{row.rank}</em>
        <Flag code={row.country ?? (own ? country : null)} />
        <b className="sm-name">{row.username}</b>
        {live && row.online && <span className="sm-badge sm-ingame">In-game</span>}
        <i className="sm-mono">{formatTime(row.time)}</i>
      </span>
    </div>
  );
}

/** A line of plain text in a card. */
export function Note({ children }: { children: string }) {
  return (
    <p className="sm-card-note sm-card-text">
      <span>{children}</span>
    </p>
  );
}

/** Campaign card: the selected track's fastest times in a scrolling list; the player's own line follows it. */
export function Board({ facts, actions }: ScreenProps) {
  const { account, board, boardState } = facts;
  if (!board) {
    if (boardState !== "failed") return <Note>Loading</Note>;
    return (
      <>
        <Note>Leaderboard unreachable.</Note>
        <MenuButton ghost onClick={() => actions.showBoards(true)}>
          Retry
        </MenuButton>
      </>
    );
  }
  const mine = (row: BoardRow) => row.username === board.me?.username;
  const live = facts.settings.campaignOnline;
  return (
    <>
      <div className="sm-board">
        {board.top.length ? board.top.map((row, i) => <Row key={i} row={row} own={mine(row)} country={account.country} live={live} />) : <Note>No times posted yet.</Note>}
      </div>
      {/* The player's own line follows the list only when the list does not already show it. */}
      {board.me ? (
        !board.top.some(mine) && <Row row={board.me} own country={account.country} live={live} />
      ) : (
        account.username && (
          <div className="sm-card-row" data-best>
            <span>
              <em>–</em>
              <Flag code={account.country} />
              <b className="sm-name">{account.username}</b>
              <i className="sm-mono">--:--.---</i>
            </span>
          </div>
        )
      )}
    </>
  );
}