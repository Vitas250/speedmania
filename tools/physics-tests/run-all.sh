#!/bin/sh
# Runs the whole physics regression suite (several minutes, many in parallel) and writes one text file per test into
# results/ (or the folder given as the first argument). Compare with baseline/ (see README.md).
cd "$(dirname "$0")" || exit 1
OUT=${1:-results}
mkdir -p "$OUT"
for f in wallhit curvehit presshit gap rampside ends outside loopalong loopout gatehit landall2 roam online scrape; do
  node --import ./register.mjs $f.mts > "$OUT/$f.txt" 2>&1 &
done
node --import ./register.mjs wrstart.mts 12 1300 -7.5 5 300 > "$OUT/wrstart.txt" 2>&1 &
(
  QUIET=1 KMH=450,490,530 LATS=-4,0,4 YAWS=-15,0,15 node --import ./register.mjs land12.mts > "$OUT/land12.txt" 2>&1
  node --import ./register.mjs laps.mts > "$OUT/laps.txt" 2>&1
  node --import ./register.mjs drifthug.mts > "$OUT/drifthug.txt" 2>&1
  node --import ./register.mjs tyrecap.mts > "$OUT/tyrecap.txt" 2>&1
  node --import ./register.mjs capland.mts > "$OUT/capland.txt" 2>&1
  node --import ./register.mjs straddle.mts > "$OUT/straddle.txt" 2>&1
  node --import ./register.mjs grassroll.mts > "$OUT/grassroll.txt" 2>&1
  node --import ./register.mjs tiltsteer.mts > "$OUT/tiltsteer.txt" 2>&1
  node --import ./register.mjs turnrate.mts > "$OUT/turnrate.txt" 2>&1
  node --import ./register.mjs wallcost.mts > "$OUT/wallcost.txt" 2>&1
  node --import ./register.mjs revdrift.mts > "$OUT/revdrift.txt" 2>&1
  SS=720,740,760,770,780,790,800,860,940 node --import ./register.mjs rampedge.mts > "$OUT/rampedge.txt" 2>&1
) &
wait
for f in "$OUT"/*.txt; do b=$(basename "$f"); printf '%-14s now: %s\n%-14s was: %s\n' "$b" "$(tail -1 "$f" | cut -c1-110)" "" "$(tail -1 "baseline/$b" 2>/dev/null | cut -c1-110)"; done
