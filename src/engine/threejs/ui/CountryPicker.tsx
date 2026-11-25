import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { COUNTRIES, countryName } from "./countries.ts";
import Flag from "./Flag.tsx";

/** A searchable list of countries: type to narrow it, then pick one with a click or Enter. */
export default function CountryPicker({ value, onPick, disabled }: { value: string | null; onPick(code: string): void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const list = useMemo(() => {
    const text = query.trim().toLowerCase();
    return text ? COUNTRIES.filter((country) => country.name.toLowerCase().includes(text) || country.code.toLowerCase() === text) : COUNTRIES;
  }, [query]);
  const pick = (code: string) => {
    onPick(code);
    setOpen(false);
    input.current?.blur();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && open && list[0]) {
      event.preventDefault();
      event.stopPropagation();
      pick(list[0].code);
    } else if (event.key === "Escape" && open) {
      // Closes the list without leaving the screen.
      event.stopPropagation();
      setOpen(false);
    } else if (event.key === "ArrowDown" && open) {
      event.preventDefault();
      event.currentTarget.closest(".sm-country")?.querySelector<HTMLElement>(".sm-country-list button")?.focus();
    }
  };
  return (
    <div
      className="sm-country"
      onBlur={(event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setOpen(false)}
    >
      <label className="sm-input">
        <Flag code={open ? null : value} />
        <input
          ref={input}
          value={open ? query : (countryName(value) ?? "")}
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
          aria-label="Country"
          placeholder={open ? "Search" : "Country"}
          onFocus={() => {
            setQuery("");
            setOpen(true);
          }}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
        />
      </label>
      {open && (
        <ul className="sm-country-list" role="listbox" aria-label="Countries">
          {list.length === 0 && <li data-note>No match</li>}
          {list.map((country) => (
            <li key={country.code}>
              <button
                type="button"
                role="option"
                aria-selected={country.code === value}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick(country.code)}
              >
                <span>
                  <Flag code={country.code} />
                  {country.name}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}