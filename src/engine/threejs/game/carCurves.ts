/** Sections drawn per stretch between two given stations. */
export const STEPS = 4;

/**
 * The stations with more in between, on a smooth curve through the given ones (a monotone cubic per value,
 * so it never bulges past them), and how far along the given stations each one is, from 0 to 1.
 */
export function resample(given: number[][], steps = STEPS) {
  const n = given.length,
    size = Math.max(...given.map((station) => station.length));
  const rows = given.map((station) => Array.from({ length: size }, (_, c) => station[c] ?? 0));
  const slopes = Array.from({ length: size }, (_, c) => {
    const rise = rows.slice(1).map((row, i) => row[c] - rows[i][c]);
    return rows.map((_, i) => {
      if (i === 0) return rise[0];
      if (i === n - 1) return rise[n - 2];
      const a = rise[i - 1],
        b = rise[i];
      if (a * b <= 0) return 0;
      return Math.sign(a) * Math.min(Math.abs(a + b) / 2, 3 * Math.min(Math.abs(a), Math.abs(b)));
    });
  });
  const stations: number[][] = [],
    along: number[] = [];
  for (let i = 0; i < n - 1; i++)
    for (let k = 0; k < steps; k++) {
      const s = k / steps,
        h00 = 2 * s ** 3 - 3 * s ** 2 + 1,
        h10 = s ** 3 - 2 * s ** 2 + s,
        h01 = 3 * s ** 2 - 2 * s ** 3,
        h11 = s ** 3 - s ** 2;
      stations.push(rows[i].map((value, c) => h00 * value + h10 * slopes[c][i] + h01 * rows[i + 1][c] + h11 * slopes[c][i + 1]));
      along.push((i + s) / (n - 1));
    }
  stations.push(rows[n - 1]);
  along.push(1);
  return { stations, along };
}

/** Natural cubic spline through [x, y] points: smooth in its slope and its curvature. */
export function spline(xs: number[], ys: number[]) {
  const n = xs.length,
    h = xs.slice(1).map((x, i) => x - xs[i]);
  const m = new Array(n).fill(0),
    c = new Array(n).fill(0),
    d = new Array(n).fill(0);
  // Tridiagonal solve for the second derivatives, zero at both ends.
  for (let i = 1; i < n - 1; i++) {
    const a = h[i - 1],
      b = 2 * (h[i - 1] + h[i]),
      r = 6 * ((ys[i + 1] - ys[i]) / h[i] - (ys[i] - ys[i - 1]) / h[i - 1]);
    const denom = b - a * c[i - 1];
    c[i] = h[i] / denom;
    d[i] = (r - a * d[i - 1]) / denom;
  }
  for (let i = n - 2; i > 0; i--) m[i] = d[i] - c[i] * m[i + 1];
  return (x: number) => {
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const t = x - xs[i],
      u = xs[i + 1] - x;
    return (m[i] * u ** 3 + m[i + 1] * t ** 3) / (6 * h[i]) + (ys[i] / h[i] - (m[i] * h[i]) / 6) * u + (ys[i + 1] / h[i] - (m[i + 1] * h[i]) / 6) * t;
  };
}