import { countries } from "country-flag-icons";

// The 3:2 flags, one small image each, loaded only where a flag shows.
const FLAGS = import.meta.glob<string>("/node_modules/country-flag-icons/3x2/*.svg", { eager: true, query: "?url", import: "default" });

export const flagUrl = (code: string) => FLAGS[`/node_modules/country-flag-icons/3x2/${code}.svg`];

const names = new Intl.DisplayNames(["en"], { type: "region" });

/** A two-letter code's English name; the set's regional flags, such as GB-ENG, have none. */
function nameOf(code: string) {
  try {
    return names.of(code) ?? code;
  } catch {
    return code;
  }
}

/** Every country with a flag and an English name, in alphabetical order. */
export const COUNTRIES = countries
  .filter((code) => /^[A-Z]{2}$/.test(code))
  .map((code) => ({ code, name: nameOf(code) }))
  .filter((country) => country.name !== country.code && flagUrl(country.code))
  .sort((a, b) => a.name.localeCompare(b.name));

export const countryName = (code: string | null | undefined) => (code ? COUNTRIES.find((country) => country.code === code)?.name : undefined);