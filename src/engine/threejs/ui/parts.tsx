import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import TrackThumb from "./TrackThumb.tsx";
import type { GameActions, HudFacts } from "../game/sim.ts";
import { trackDef } from "../game/tracks.ts";

export interface ScreenProps {
  facts: HudFacts;
  actions: GameActions;
}

/** Arrow keys move between buttons, Escape goes back, and the first button takes focus. */
export function Panel({ className, onBack, children }: { className: string; onBack?: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("[data-first]")?.focus();
  }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && onBack) {
      // The key stops here: going back can hand focus to the game, which would otherwise take this same Esc as a new press.
      event.stopPropagation();
      return onBack();
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if ((event.target as HTMLElement).tagName === "INPUT") return;
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled)")];
    const index = items.indexOf(document.activeElement as HTMLElement);
    items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    event.preventDefault();
  };
  return (
    <div ref={ref} className={className} onKeyDown={onKeyDown}>
      {children}
    </div>
  );
}

export function Hints({ back }: { back?: boolean }) {
  return (
    <div className="sm-hints">
      <span>
        <b>Enter</b>Select
      </span>
      <span>
        <b>↑ ↓</b>Navigate
      </span>
      {back && (
        <span>
          <b>Esc</b>Back
        </span>
      )}
    </div>
  );
}

interface MenuButtonProps {
  first?: boolean;
  ghost?: boolean;
  /** Shown at the button's right end, such as a medal. */
  badge?: ReactNode;
  /** Sends the form it stands in, in place of an action of its own. */
  submit?: boolean;
  onClick?: () => void;
  /** Artwork behind the label, clipped to the button. */
  art?: ReactNode;
  children: ReactNode;
}

/** One row of a menu stack; without an action it stays in line but disabled. */
export function MenuButton({ first, ghost, badge, submit, onClick, art, children }: MenuButtonProps) {
  return (
    <button
      type={submit ? "submit" : "button"}
      className="sm-menu-btn"
      data-ghost={ghost || undefined}
      data-first={first || undefined}
      data-flag={art ? true : undefined}
      disabled={!onClick && !submit}
      onClick={onClick}
      onPointerEnter={(event) => event.currentTarget.focus()}
    >
      {art}
      <span>{children}</span>
      {badge}
    </button>
  );
}

/** Card header: the track's route map under its sky, with its number and name. */
export function TrackPreview({ facts }: { facts: HudFacts }) {
  return (
    <div className="sm-card-preview" data-sky={trackDef(facts.trackId).sky}>
      <TrackThumb id={facts.trackId} />
      <h3>
        <span>
          {String(facts.trackId).padStart(2, "0")} · {facts.trackName}
        </span>
      </h3>
    </div>
  );
}