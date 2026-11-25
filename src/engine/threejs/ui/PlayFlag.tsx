import "./play-flag.css";

// A big chequered flag waving behind the campaign's Play label: white checks with gaps the button's green shows through.
// Each square's edges follow the cloth's wave, so the squares curve and grow and shrink a little along it.
const COLUMNS = 12,
  ROWS = 5,
  WIDE = 288,
  TALL = 120,
  /** Points along each edge of a square, so its curve stays smooth at any size. */
  EDGE = 6;

/** A point of the cloth, `u` across and `v` down, both 0 to 1, as the wave carries it. */
function point(u: number, v: number) {
  const wave = 2 * Math.PI * 1.32 * u;
  // The checks bunch and spread along the wave; the free end flutters more than the start.
  const x = WIDE * (u + 0.04375 * Math.sin(2 * Math.PI * 1.68 * u)) + 7.5 * Math.sin(Math.PI * v) * Math.cos(wave);
  const y = TALL * (0.5 + (v - 0.5) * (1 + 0.18 * Math.sin(wave + 0.6))) + (9 + 9 * u) * Math.sin(wave - 0.4);
  return `${x.toFixed(2)},${y.toFixed(2)}`;
}

/** One square's outline, its four edges each traced along the wave. */
function square(row: number, column: number) {
  const u0 = column / COLUMNS,
    u1 = (column + 1) / COLUMNS,
    v0 = row / ROWS,
    v1 = (row + 1) / ROWS;
  const along = (from: number, to: number) => Array.from({ length: EDGE }, (_, i) => from + ((to - from) * i) / EDGE);
  const points = [
    ...along(u0, u1).map((u) => point(u, v0)),
    ...along(v0, v1).map((v) => point(u1, v)),
    ...along(u1, u0).map((u) => point(u, v1)),
    ...along(v1, v0).map((v) => point(u0, v)),
  ];
  return `M${points.join("L")}Z`;
}

const CHECKS = Array.from({ length: ROWS * COLUMNS }, (_, i) => {
  const row = Math.floor(i / COLUMNS),
    column = i % COLUMNS;
  return (row + column) % 2 ? "" : square(row, column);
}).join("");

export default function PlayFlag() {
  return (
    <svg className="sm-play-flag" viewBox={`0 -14 ${WIDE} ${TALL + 28}`} preserveAspectRatio="xMinYMid slice" aria-hidden="true">
      <path d={CHECKS} />
    </svg>
  );
}