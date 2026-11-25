/** Moving average over `reach` samples each way, counting only samples on the course. */
export function average(values: Float64Array, reach: number) {
  const out = new Float64Array(values.length);
  for (let i = 0; i < values.length; i++) {
    let sum = 0,
      count = 0;
    for (let k = -reach; k <= reach; k++) {
      const j = i + k;
      if (j < 0 || j >= values.length) continue;
      sum += values[j];
      count++;
    }
    out[i] = sum / count;
  }
  return out;
}

/**
 * Rounds the creases out of a line sampled every `step` metres, keeping it where it is: a near-Gaussian blur over `reach`
 * metres each way, sharpened back (2S - S·S) so steady curves, slopes and banks keep their shape and only the creases go.
 * Past each end the line runs straight on, so its ends stay put. Unsharpened, it never overshoots: for widths, which must not bulge.
 */
export function round(values: ArrayLike<number>, reach: number, step: number, sharpen = true): Float64Array<ArrayBuffer> {
  const r = Math.max(1, Math.round(reach / step)),
    n = values.length;
  const blur = (input: Float64Array<ArrayBuffer>) => {
    let v = input;
    for (let pass = 0; pass < 3; pass++) {
      const from = v,
        out = new Float64Array(n);
      const get = (i: number) => (i < 0 ? 2 * from[0] - from[Math.min(-i, n - 1)] : i >= n ? 2 * from[n - 1] - from[Math.max(2 * (n - 1) - i, 0)] : from[i]);
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += get(k);
      for (let i = 0; i < n; i++) {
        out[i] = sum / (2 * r + 1);
        sum += get(i + r + 1) - get(i - r);
      }
      v = out;
    }
    return v;
  };
  const once = blur(Float64Array.from(values));
  if (!sharpen) return once;
  const twice = blur(once);
  return once.map((value, i) => 2 * value - twice[i]);
}