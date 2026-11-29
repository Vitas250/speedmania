// Medal emblems, lit from the top-left: a raised cut gem for Champion, a star engraved into the rest.

const CX = 50,
  CY = 53,
  OUTER = 40,
  INNER = 16.5;
const STAR = Array.from({ length: 10 }, (_, k) => {
  const angle = (k * 36 * Math.PI) / 180,
    radius = k % 2 ? INNER : OUTER;
  return `${(CX + radius * Math.sin(angle)).toFixed(1)},${(CY - radius * Math.cos(angle)).toFixed(1)}`;
}).join(" ");

// Cut gem: flat table on top, crown facets down to the girdle, pavilion down to the point.
const GEM = "30,22 70,22 89,41 50,84 11,41";
/**
 * Champion's gem: a light diamond blue of its own (not the game's blue), lightest to deepest facet, and the dark line round
 * it that makes it stand out on its bright coin.
 */
const GEM_TONES = ["#ffffff", "#7fe3ff", "#12b4e6", "#075f8c"],
  GEM_EDGE = "#04435f";
const GEM_FACETS: Array<[points: string, tone: number]> = [
  ["30,22 70,22 66,41 34,41", 0],
  ["11,41 30,22 34,41", 1],
  ["70,22 89,41 66,41", 2],
  ["11,41 34,41 50,84", 2],
  ["34,41 66,41 50,84", 1],
  ["66,41 89,41 50,84", 3],
];

/** Medal coin; without a medal it is the faint outline where one will go. */
export default function Coin({ medal }: { medal?: string | null }) {
  if (!medal) return <span className="sm-coin" />;
  return (
    <span className="sm-coin" data-medal={medal}>
      {medal === "champion" ? (
        // The gem spans 22 to 84 down the drawing; the view is shifted so it sits mid-coin.
        <svg viewBox="0 3 100 100" aria-hidden="true">
          <polygon points={GEM} fill={GEM_EDGE} opacity={0.35} transform="translate(2.5 3.5)" />
          {GEM_FACETS.map(([points, tone]) => (
            <polygon key={points} points={points} fill={GEM_TONES[tone]} />
          ))}
          <polygon points={GEM} fill="none" stroke={GEM_EDGE} strokeWidth={3.5} strokeLinejoin="round" />
          <polyline points="30,22 70,22" fill="none" stroke={GEM_TONES[0]} strokeWidth={1.5} strokeLinecap="round" opacity={0.9} />
        </svg>
      ) : (
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <defs>
            <clipPath id="sm-star-in">
              <polygon points={STAR} />
            </clipPath>
            <mask id="sm-star-out">
              <rect width="100" height="100" fill="#fff" />
              <polygon points={STAR} fill="#000" />
            </mask>
          </defs>
          {/* The far rim of the cut catches the light. */}
          <g mask="url(#sm-star-out)">
            <polygon points={STAR} fill="#fff" opacity={0.75} transform="translate(2.5 3)" />
          </g>
          <polygon points={STAR} fill="#000" opacity={0.28} />
          {/* The near wall of the cut lies in shadow. */}
          <g clipPath="url(#sm-star-in)">
            <polygon points={STAR} fill="none" stroke="#000" strokeWidth={7} opacity={0.3} transform="translate(3.5 4)" />
          </g>
        </svg>
      )}
    </span>
  );
}