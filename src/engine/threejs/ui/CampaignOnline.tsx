import type { ScreenProps } from "./parts.tsx";
import "./campaign-online.css";

/** Campaign screen, under the table: whether campaign tracks are raced in their online room, or alone and unseen. */
export default function CampaignOnline({ facts, actions }: ScreenProps) {
  const on = facts.settings.campaignOnline;
  return (
    <div className="sm-slant sm-campaign-online">
      <button
        type="button"
        className="sm-menu-btn"
        role="switch"
        aria-checked={on}
        onClick={() => actions.setSettings({ campaignOnline: !on })}
        onPointerEnter={(event) => event.currentTarget.focus()}
      >
        <span>Race online</span>
        <i className="sm-switch" data-on={on || undefined} aria-hidden="true">
          <b>{on ? "On" : "Off"}</b>
        </i>
      </button>
    </div>
  );
}