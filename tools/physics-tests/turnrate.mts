// Holding a turn at high speed on a flat, wide road: how fast the car's path turns (its direction of travel, degrees a
// second) over the first 2.5 s, at full and partial steering. The turn must not suddenly tighten while the keys stay the same.
import { STEP, pad, run } from "./lib.mts";
const track = pad();
let worst = 0;
for (const kmh of (process.env.KMHS ?? "300,420,480,540").split(",").map(Number)) for (const steer of [0.6, 1]) {
  let last = 0, first = true, drifted = -1; const rates: number[] = [];
  run(track, 200, kmh, () => [steer, 1, 0], 2.5, (t: number, b: any, w: any) => {
    const now = Math.atan2(b.vx, b.vz);
    if (!first) rates.push((Math.abs(Math.atan2(Math.sin(now - last), Math.cos(now - last))) / STEP) * 57.3);
    first = false; last = now;
    if (drifted < 0 && w.drifting) drifted = t;
  });
  const at = (t: number) => { const i = Math.round(t / STEP); return rates.slice(i - 3, i + 3).reduce((a, c) => a + c, 0) / 6; };
  // The biggest rise of the turn rate after it has settled (from 0.4 s on), in degrees a second.
  const settled = at(0.4); let peak = settled; for (let t = 0.4; t < 2.45; t += 0.05) peak = Math.max(peak, at(t));
  worst = Math.max(worst, peak - settled);
  console.log(`${kmh} km/h steer ${steer}: path turns ${[0.2, 0.4, 0.6, 0.8, 1.0, 1.5, 2.0].map((t) => at(t).toFixed(1)).join(" / ")} °/s at 0.2/0.4/0.6/0.8/1.0/1.5/2.0 s; slide from ${drifted >= 0 ? drifted.toFixed(2) + " s" : "never"}; rises ${(peak - settled).toFixed(1)} °/s after settling${peak - settled > 2 ? "  <<<" : ""}`);
}
console.log(`worst rise of a held turn after settling: ${worst.toFixed(1)} °/s`);
