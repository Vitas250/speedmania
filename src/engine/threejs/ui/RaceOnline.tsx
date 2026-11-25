import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ScreenProps } from "./parts.tsx";
import { CHAT_LENGTH } from "../game/room.ts";
import { SERVER_MAX } from "../game/matchTypes.ts";
import type { HudFacts, Live } from "../game/sim.ts";

/** Top left, under the buttons: who has just joined or left the track's online race. */
export function RaceNotices({ facts }: { facts: HudFacts }) {
  return (
    <div className="sm-notices" role="log">
      {facts.room.notices.map((notice) => (
        <p key={notice.id} data-left={!notice.joined || undefined}>
          <b className="sm-name">{notice.username}</b> {notice.joined ? "joined" : "left"} the {facts.room.server ? "server" : "game"}
        </p>
      ))}
    </div>
  );
}

/** Bottom left: the online race's chat, each line as "username: message". T starts typing, Enter sends, Esc goes back to driving. */
export function RaceChat({ facts, actions, live, listOpen, toggleList }: ScreenProps & { live: Live; listOpen: boolean; toggleList: () => void }) {
  const { state, players, chat, server } = facts.room;
  const [text, setText] = useState("");
  const [held, setHeld] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);
  // The newest line stays in view, unless the player has scrolled up to read.
  const atFoot = useRef(true);
  useEffect(() => {
    if (atFoot.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [chat]);
  if (state === "off") return null;

  /** Hands the keys back: to the card on screen, or to the car. */
  const leave = () => {
    const card = box.current?.closest(".sm-root")?.querySelector<HTMLElement>(".sm-overlay [data-first]");
    if (card) card.focus();
    else actions.focusGame();
  };
  const send = (event: FormEvent) => {
    event.preventDefault();
    const message = text.trim();
    // Too many messages too fast: this one waits in the box.
    if (message && !actions.sendChat(message)) return setHeld(true);
    setText("");
    leave();
  };
  return (
    <div className="sm-chat sm-slant" ref={box}>
      <header>
        {/* On a multiplayer server: its players out of its places. */}
        <span>Chat</span>
        {state === "live" ? (
          // Shows and hides the player list, as holding Tab does; the keys stay with the car.
          <button className="sm-chat-players" aria-pressed={listOpen} onMouseDown={(event) => event.preventDefault()} onClick={toggleList}>
            <span>{server ? `${players} / ${SERVER_MAX} players` : `${players} ${players === 1 ? "player" : "players"}`}</span>
          </button>
        ) : (
          <span>{state === "full" ? "Race full" : "Connecting"}</span>
        )}
      </header>
      {/* Scrolling the log with the mouse must not take the keys from the car. */}
      <div
        className="sm-chat-log"
        ref={log}
        onMouseDown={(event) => event.preventDefault()}
        onScroll={(event) => {
          const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
          atFoot.current = scrollHeight - scrollTop - clientHeight < 8;
        }}
      >
        {chat.map((line) => (
          <p key={line.id}>
            <b>{line.username}:</b> {line.text}
          </p>
        ))}
      </div>
      <form onSubmit={send} data-held={held || undefined}>
        <input
          ref={(element) => void (live.chat = element)}
          value={text}
          maxLength={CHAT_LENGTH}
          disabled={state !== "live"}
          placeholder="Press T to chat"
          aria-label="Chat message"
          autoComplete="off"
          onChange={(event) => {
            setText(event.target.value);
            setHeld(false);
          }}
          // Typing stays in the box: the car and the cards hear none of it.
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Escape") leave();
          }}
        />
      </form>
    </div>
  );
}