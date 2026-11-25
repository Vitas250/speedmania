interface Props {
  on: boolean;
  name: string;
  onToggle: () => void;
  /** The record has no saved run: the eye is dim and cannot be clicked. */
  missing?: boolean;
  /** The record's run is on its way. */
  loading?: boolean;
}

/** A records row's ghost switch: the same open eye on every row; only its colour and opacity show whether it is on. */
export default function GhostEye({ on, name, onToggle, missing, loading }: Props) {
  return (
    <button
      type="button"
      className="sm-eye"
      aria-pressed={on}
      aria-disabled={missing || undefined}
      data-loading={loading || undefined}
      data-tip={missing ? "No ghost available" : undefined}
      aria-label={missing ? `${name}: no ghost available` : `${name}'s ghost`}
      onClick={(event) => {
        // The eye is its own switch: a click on it is never a click on the row.
        event.stopPropagation();
        if (!missing) onToggle();
      }}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M2 12C5 6.5 8.5 4.5 12 4.5S19 6.5 22 12C19 17.5 15.5 19.5 12 19.5S5 17.5 2 12Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        <circle cx="12" cy="12" r="3.6" fill="currentColor" />
      </svg>
    </button>
  );
}