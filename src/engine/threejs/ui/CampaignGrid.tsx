import type { ReactNode } from "react";
import { Lock } from "lucide-react";
import type { ScreenProps } from "./parts.tsx";
import { isUnlocked, trackDef } from "../game/tracks.ts";

/** Tier name, bar colour and the tint its label is written in. */
export const TIERS = [
  ["White", "#f2f5fa", "#7c8aa3"],
  ["Green", "#35d07f", "#0c6b3b"],
  ["Blue", "#2f7bff", "#0b3c9c"],
  ["Red", "#ff4b4b", "#8c1616"],
  ["Black", "#0d1017", "#6d778c"],
];

/** The 15 track tiles under their tier bars; each open tile carries the badge the screen gives it. */
export default function CampaignGrid({ facts, actions, badge }: ScreenProps & { badge(track: number): ReactNode }) {
  return (
    <div className="sm-grid">
      {/* Each bar names its tier in a darker or lighter tint of its own colour. */}
      {TIERS.map(([name, color, ink]) => (
        <div key={name} className="sm-tier" style={{ background: color, color: ink }}>
          <span>{name}</span>
        </div>
      ))}
      {Array.from({ length: 15 }, (_, i) => {
        const number = (i % 5) * 3 + Math.floor(i / 5) + 1;
        const locked = !isUnlocked(number, facts.bests);
        const label = String(number).padStart(2, "0");
        // With RACE ONLINE off the player sees nobody racing.
        const busy = facts.settings.campaignOnline && facts.busy.includes(number);
        return (
          <button
            key={number}
            className="sm-tile"
            disabled={locked}
            aria-pressed={number === facts.trackId}
            aria-label={`Track ${label}, ${locked ? "locked" : trackDef(number).name}${busy ? ", players racing now" : ""}`}
            onClick={() => actions.selectTrack(number)}
          >
            <span>
              {/* A green light at the number's shoulder while anyone is racing on the track online. */}
              <span className="sm-tile-no">
                {label}
                {busy && <i className="sm-busy" />}
              </span>
              {locked ? <Lock className="sm-lock" strokeWidth={2.5} /> : badge(number)}
            </span>
          </button>
        );
      })}
    </div>
  );
}