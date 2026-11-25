import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { MenuButton, Panel } from "./parts.tsx";

interface Props {
  title: string;
  /** Label of the red button that goes through with it. */
  confirm: string;
  /** While the action runs, neither button responds. */
  busy?: boolean;
  /** Nothing is erased: the confirm button stays green instead of red. */
  calm?: boolean;
  /** Shown in red in place of the question. */
  problem?: string | null;
  onConfirm(): void;
  onCancel(): void;
  /** The question; a <small> inside it shows as a red warning on its own line. */
  children: ReactNode;
}

/** A pop-up that asks before an action goes through; red when it erases something for good. */
export default function ConfirmPopup({ title, confirm, busy, calm, problem, onConfirm, onCancel, children }: Props) {
  // Drawn over the whole game rather than inside the settings list, so the dim and blur cover every element of the screen.
  return createPortal(
    // Keys pressed in the pop-up stay in it, so Escape closes it without leaving the screen under it.
    <div onKeyDown={(event) => event.stopPropagation()}>
      <Panel className={`sm-overlay sm-blur sm-confirm${calm ? "" : " sm-danger"}`} onBack={busy ? undefined : onCancel}>
        <div className="sm-card sm-result-card sm-pause-card">
          <div className="sm-card-preview">
            <h3>
              <span>{title}</span>
            </h3>
          </div>
          <p className="sm-card-note sm-card-text" data-problem={problem ? true : undefined} role="status">
            <span>{problem || children}</span>
          </p>
          <MenuButton onClick={busy ? undefined : onConfirm}>{confirm}</MenuButton>
          <MenuButton first ghost onClick={busy ? undefined : onCancel}>
            Cancel
          </MenuButton>
        </div>
      </Panel>
    </div>,
    document.querySelector(".sm-root") ?? document.body,
  );
}