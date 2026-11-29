# Physics regression tests (Rapier car)

Headless scripts that drive the Rapier car (`src/engine/threejs/game/rapier/`) through the real tracks with Node, no
browser. They are the acceptance test for any physics change, and for the Godot port (`docs/physics-spec.md`,
"Reference results"). `baseline/` holds their output for the current physics.

Run everything (a few minutes, from the repo root):

    tools/physics-tests/run-all.sh

It prints each test's summary line now and in `baseline/`. Run one test with
`cd tools/physics-tests && node --import ./register.mjs <name>.mts`; many take options as environment variables (see the
top of each file, e.g. `TRACKS=8,14`).

| Test | What it does |
|---|---|
| `wallhit` | drives into the side walls of every straight at 80/200/400 km/h and 5/15/30° |
| `curvehit` | the same into the outside wall of curves |
| `presshit` | steers hard into the inside and outside wall of every curve: how deep the car goes in, how it sinks or lifts |
| `gap` | pressed along walls: the drawn tyres and body must touch the face, never go inside it |
| `rampside` | off every ramp toward the side: no invisible walls, and a high car flies over the barrier |
| `ends` | the walls across the road's ends stop the car; no wall pushes on open grass |
| `outside` | from the grass into the outside of the barrier, forward and reversing |
| `loopalong`, `loopout` | from the grass into each loop's and wall ride's footprint: the car must stay outside their road |
| `gatehit` | from the grass into every arch's feet: the car must stop |
| `landall2` | 450 landings on every track: road, curve, grass; upside down, on its side, nose, tail, slanted |
| `roam` | random drives over the grass into whatever is there: nothing may fling the car or let it sink |
| `online` | checkpoints, finish and road zones count on the road, not on the grass beside or under raised road |
| `scrape` | steering into a straight wall at speed: speed lost and how often it touches |
| `wrstart` | track 12's wall ride: pulling away from rest at the foot of its face |
| `land12` | track 12's fast jump onto the wall ride: stalls and smoothness |
| `laps` | a flat-out test driver laps all 15 tracks (times, crashes, flips) |
| `laps_ev` | the same with events printed (`EV=1`), start offset `JIT` |
| `drifthug` | drifts along every curve's walls |
| `tyrecap`, `capland`, `straddle` | barrier tops: tyres on them, landing on them, driving off them |
| `grassroll` | landing tilted on the grass (tyres must not sink) |
| `turnrate` | a turn held at 300-540 km/h on a flat road: the car's turn must stay steady, never suddenly tighten |
| `wallcost` | what touching a wall costs: glancing hits at 3-25°, and riding a bend's outer wall against driving it clean |
| `revdrift` | reversing after a drift into a wall: the drift must fade and the car get going backward |
| `tiltsteer` | a car coming down on its side or tail: the steering must not turn it while it leans past 45° |
| `rampedge`, `abut` | the bridge ramps on tracks 8, 14 and 15 |
| `champion` | not a regression test: the champion-time driver, which sets each track's champion (medal) time; see its header |

The lap test is chaotic at 500 km/h: a 1 cm different start can change a lap. Before calling a lap a regression, rerun
it with a few `JIT` offsets (`JIT=0.01 TRACKS=14 node --import ./register.mjs laps_ev.mts`).
