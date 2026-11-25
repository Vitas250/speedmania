import { countryName, flagUrl } from "./countries.ts";

/** A country's flag in a 3:2 frame, as tall as the capitals beside it, leaning like the menus. Without a country the frame stays empty, so names still line up. */
export default function Flag({ code }: { code?: string | null }) {
  const url = code ? flagUrl(code) : undefined;
  if (!url) return <i className="sm-cflag" aria-hidden="true" />;
  return <img className="sm-cflag" src={url} alt={countryName(code)} title={countryName(code)} draggable={false} />;
}