import { useId } from "react";

export default function EngineVolume({ value, onChange }: { value: number; onChange(value: number): void }) {
  const id = useId();
  const percent = Math.round(value * 100);
  return (
    <div className="sm-field">
      <span id={`${id}-label`}>Engine Volume</span>
      <div className="sm-row">
        <input
          id={id}
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={value}
          aria-labelledby={`${id}-label`}
          aria-valuetext={`${percent}%`}
          onChange={(event) => onChange(Number(event.target.value))}
        />
        <output htmlFor={id} className="sm-mono">{percent}%</output>
      </div>
    </div>
  );
}