# SPEEDMANIA car physics: specification for the Godot port

Source of truth: `main`, physics last changed in commit `e965c08` (web version, TypeScript + Three.js +
`@dimforge/rapier3d-deterministic-compat` 0.21.0; the game's only physics since the old one was removed). Written at
`889de32` and kept up to date with every physics change since (leaning, wall-hit cost, no speed slide, reverse after a
drift). The test baseline (`tools/physics-tests/baseline/`) is from `e965c08`.

**Read section 16 first.** It says how the Godot game is to be built from this document: the car's *feel* rules carry
over as they are, but the collision workarounds of the web version (analytic walls, energy clamp, substeps and the like)
are replaced by solid collision shapes the physics engine handles itself. Sections 1-15 describe the web version as it is.
Files described: `src/engine/threejs/game/rapier/{car,walls,colliders,scenery,mapping,drive,mode}.ts`,
`src/engine/threejs/game/{physics,sim,track,carShape,gateShape,gearbox,skidMarks,engineModel}.ts`.

---

## 1. Purpose and how to use this document

- This is the blueprint for porting the car physics to **Godot 4 + Rapier** (the appsinacup `godot-rapier-physics`
  plugin, which replaces Godot's physics server). That plugin does **not** expose Rapier's
  `DynamicRayCastVehicleController`, so the wheels and suspension must be rebuilt in Godot (section 6 describes exactly
  what the web version relies on).
- The reader is not expected to read the TypeScript. Every constant, formula and ordering rule that matters is here.
- **Every number is tuned. Keep them.** Most were found by play-testing and headless test runs over all 15 tracks; the
  "Pitfalls" section (13) says what breaks when they change. If a value has to change because Godot's Rapier behaves
  differently from Rapier JS (the suspension is the likely place, see 6.6), change it to reproduce the behaviour, not the
  number, and record why.
- **The order of operations in a step matters** (section 7.1). Many rules read state from the previous step or from
  before Rapier's step and act after it.
- The "Reference results" section is the **acceptance test**: the port is done when it reproduces those results.
- Where the code is unclear or its comments disagree with it, this document says "unclear in code" or lists it in
  section 15. Nothing here is guessed; where Rapier-internal behaviour is described from Rapier's source rather than from
  the game's code, that is said.
- The game's first, analytic physics (`stepCar`) has been removed from the code; only `STEP`, `GRAVITY`, `onRoad`,
  `spawnBody`, `CarBody` and `StepReport` remain in `physics.ts`, shared with the Rapier car.

---

## 2. Units, frames, step, determinism

### 2.1 Units

| Quantity | Unit |
|---|---|
| length | metres |
| time | seconds |
| mass | kg |
| speed | m/s (km/h only where stated: km/h = m/s × 3.6) |
| angles | radians |
| impulses | kg·m/s (Rapier `applyImpulse`), torque impulses kg·m²/s |

### 2.2 World and gravity

| Constant | Value | Where |
|---|---|---|
| `GRAVITY` | `32` m/s² (not 9.81: the game's gravity is about 3.26 real g) | `physics.ts` |
| World gravity vector | `(0, -32, 0)` | `buildWorld` |

When code comments say "g" (e.g. "downforce 0.8 g", "preloaded for 20 g"), the formulas use `GRAVITY = 32`. When they say
"about 3 g" for the turbo's 30 m/s² they mean real g (30 / 9.81). Use the formulas, not the words.

### 2.3 Axes (world and car)

- World: right-handed, **y up** (Three.js). Godot is also right-handed, y up, so world coordinates map 1:1.
- Car frame (Rapier chassis body frame): **x across (+x is the car's LEFT), y up, z forward (+z is the nose)**.
  - Check: the game's "right" vector for heading `yaw` is `(-cos yaw, 0, sin yaw)`; at yaw 0 forward is `(0,0,1)` and
    right is `(-1,0,0)`.
  - Godot's convention "forward is -Z" is only a convention for cameras/`look_at`. Keep the car's nose on **+Z** in the
    port, or convert every vector in this document consistently.
- Heading `yaw`: rotation about +y; positive turns the nose toward +x (left). Steering input `steer` is −1..1, **right
  positive**; positive steer gives a negative yaw rate.
- Euler order used to turn (pitch, yaw, roll) into a quaternion: `Euler(-pitch, yaw, -roll, "YXZ")`, i.e. the game's
  `pitch` is minus the rotation about x and `roll` is minus the rotation about z. Reading back: `yaw = euler.y`,
  `pitch = -euler.x`, `roll = -euler.z` (YXZ). Godot's default Euler order is also YXZ.
- The game keeps `yaw` continuous (it runs past ±π): `body.yaw += atan2(sin(euler.y - body.yaw), cos(euler.y - body.yaw))`.
- Wheel order everywhere: **0 front-left, 1 front-right, 2 rear-left, 3 rear-right** (x = +0.92 is left).

### 2.4 The car's origins

- The **game's car body** (`CarBody`: x, y, z, yaw, pitch, roll, ...) has its origin at the **bottom of the wheels**
  (ground contact level), on the **unrolled course** (section 3).
- The **Rapier chassis** has its origin `RIDE = 0.62` m above the bottom of the wheels, along the car's up axis
  (`origin = bodyPos + R·(0, RIDE, 0)`), in the **built world**.
- Every car-frame point in this document is given either "above the bottom of the wheels" (carShape.ts convention:
  y up from the wheel bottoms) or "in the chassis frame" (= that y minus `RIDE`). Each table says which.

### 2.5 Fixed step

| Constant | Value | Notes |
|---|---|---|
| `STEP` | `1/60` s (**60 Hz**, not 120) | `physics.ts`; the same for the game and the test harnesses |
| `world.timestep` | `STEP`, or `STEP / pieces` while substepping (section 10.1) | restored to `STEP` after |
| Rapier `numInternalPgsIterations` | `2` (all other integration parameters at Rapier's defaults) | see Pitfalls |

What the port needs from the engine: game code that runs **before** each physics step (reading the last wheel state,
applying impulses, setting angular velocity, the wheel update), the ability to run one step as **several shorter
pieces** (10.1), and game code **after** the step (energy check, keepUpright, reading the pose and contacts). The web
version steps Rapier by hand (`world.step()`). Whether the Godot Rapier plugin allows stepping a space manually is not
known from this code; if it does not, the substep rule must be emulated another way and the acceptance test rerun.

Stepping loop (`rapier/drive.ts`): a clock accumulates real frame time; steps run while `steps * STEP <= clock`, so the
steps run just ahead of the clock (the first step runs at clock 0). Inputs are sampled once per rendered frame and held
for all steps of that frame. Rendering interpolates the pose between the last two steps: position and the game's `s`
linearly, rotation by quaternion slerp (blending Euler angles spun a car on its roof through half a turn); between a
non-free and a free pose there is no blend (t = 1).

### 2.6 Determinism

- The web version uses the **deterministic** Rapier build (`@dimforge/rapier3d-deterministic-compat` 0.21.0).
- Fixed 60 Hz stepping, no frame-time-dependent physics; all per-step rules use `STEP` (never the frame `dt`) except the
  keyboard steering ramp (section 11.3), which is applied per rendered frame to the input.
- Fact to know for the port: in the current code, **ghosts are pose recordings**, not input replays (`ghost.ts`: a pose
  of x, y, z, yaw, pitch, roll every 0.05 s, rounded to 1 mm / 0.001 rad). So ghost playback does not depend on
  deterministic stepping today. Determinism is still required for: the reference results being reproducible run to run,
  a future bot, and any future input-replay or server validation. The port should use a deterministic build of the
  Godot Rapier plugin (if the plugin offers one) and a fixed physics tick, and must not mix frame `delta` into physics.
- Note: the game code itself uses JavaScript `Math.sin/cos/exp/atan2/sqrt`; those are not guaranteed bit-identical across
  platforms either, so the existing determinism is "same build, same machine" in practice. Unclear in code whether
  cross-platform determinism was ever verified.
- **Decided for the Godot game: cross-platform determinism is required.** Records will later be verified by replaying the
  player's inputs on a server (a different machine and OS from the player's), so a replay must give bit-identical results
  everywhere. See 16.2.

---

## 3. Track model the physics depends on

The game lays every track out **unrolled**: a flat centreline with heading, height, bank and width, sampled every
`DS = 1` m. Loops and wall rides are drawn and built bent into shape from it. The game's car body, checkpoints, pads and
camera work on the unrolled course; Rapier simulates the car on the road **as built**. `mapping.ts` converts between the
two (3.6).

### 3.1 Track constants (`track.ts`, `borders.ts`, `grass.ts`)

| Constant | Value | Meaning |
|---|---|---|
| `HALF_WIDTH` | `11` m | default road half width (`def.half` overrides) |
| `DS` | `1` m | sample / row spacing along the course |
| `KERB` | `1.5` m | kerb strip at each edge, inside the walls |
| `WALL` | `0.9` m | side wall thickness (face toward road at `±half`, outside face at `±(half + WALL)`) |
| `CAP_TOP` | `1.05` m | wall top height above the road surface (`borders.ts`; `CAP_LOW = 0.9` is visual only) |
| `GROUND` | `-0.6` m | stadium floor height |
| `GROUND_Y` = `GRASS_TOP` | `-0.6` m | top of the grass |
| `DECK` | `1.2` m | bridge deck thickness |
| `SKIRT` | `14` m | how far the road's solid sides reach below it |
| `DECK_CLEAR` | `2` m | a bridge deck stands open on pillars only where it clears the ground by this |
| `startS` | `24` | spawn distance at the start |
| `finishS` | `length - 160` | finish line distance |
| `roadEnd` | `(n - 2) * DS` | where the built road ends (`n = floor(length/DS) + 1` samples) |
| `startWall` | `WALL` (0.9) | the face of the start end wall the car meets |
| `endWall` | `roadEnd - WALL` | the face of the finish end wall |

### 3.2 Coordinates on the course: `s`, `lat`, `above`

- `s`: distance along the centreline (m).
- `lat`: signed lateral offset, **right positive**.
- `above`: height above the road surface at (s, lat).

Functions (all on the unrolled course unless said):

- `at(s)` → centreline point: x, y, z, heading, tanBank linearly interpolated between samples;
  `slope = (py[i+1] - py[i]) / DS + rampSlope(s)`. `y` excludes ramps.
- `locate(x, z, hintS)` → nearest sample `i` searched in `[hint - 12, hint + 20]` samples (`6*PER .. 10*PER`, `PER = 2`),
  then `s = i*DS + dx*sin(hd) + dz*cos(hd)`, `lat = -dx*cos(hd) + dz*sin(hd)` with `hd = heading[i]`.
- `half(s)`: road half width, interpolated (narrow stretches are eased in).
- `ground(s, lat) = at(s).y + lat * at(s).tanBank + rampHeight(s)` (the surface height including ramps).
- `rampHeight(s)`: on a ramp `height * t²`, `t = (s - s0)/(s1 - s0)`; on a pier `py(s0) - py(s)` (road held level while
  the ground falls away; a pier's `height` is the total drop). 0 elsewhere.
- `place(s, lat, up)` → built-world point. Off special sections: `(x - cos(hd)*lat, y + lat*tanBank + up,
  z + sin(hd)*lat)` plus the loop shift offset (3.4); **`up` is vertical here**, not along the road normal. On special
  sections it uses the section frame: `centre - l*lat + u*up`.
- Banking: the road banks about its **low outer edge** (walls included), so `py += round((half + WALL) * |tanBank|)`.

### 3.3 Special sections

`special(s) = warped && (inside a loop || lean(s) != 0)`; `warped` = the track has any loop or wall ride.

**Loops** (`def.loops`: `s0`, `radius R`, `shift`): `s1 = s0 + 2πR`. Inside, with `φ = (s - s0)/R`:

```
forward = R * sin φ
side    = shift * (φ - sin φ) / (2π)
centre  = start(s0) + offset + f*forward + r*side,   y = y0 + R*(1 - cos φ)
tangent = (fx*cos φ + rx*drift, sin φ, fz*cos φ + rz*drift) normalised,  drift = shift*(1 - cos φ)/(2πR)
```

(f, r = forward and right at s0). The road faces the loop's middle. After a loop the built road continues one loop
length back and `shift` to the right: offset added for each loop behind s:
`dx = -sin(hd)*2πR - cos(hd)*shift`, `dz = -cos(hd)*2πR + sin(hd)*shift`.
`grade(s) = sin((s - s0)/R)` inside a loop (1 straight up, -1 straight down).

**Wall rides** (`def.walls`: `s0, s1, roll`): `lean(s) = roll * smoothstep(t)`, `t = min(1, (s - s0)/blend,
(s1 - s)/blend)`, `blend = min(110, (s1 - s0)/3)`. The road rolls about its low edge
`low = -sign(roll) * (half + WALL)`; frame: `l = (-r cos, -sin, -r cos)`, `u = (-r sin, cos, -r sin)`.
`rolled(s) = lean(s)/roll` (0 flat, 1 fully on the wall).

### 3.4 Bridge, deck, skirt, piers

- `sideFoot(s)` = how far below the road its sides (and its underside) come down:
  - special section: `-DECK` (-1.2);
  - bridge where `min(ground(s,-W), ground(s,0), ground(s,W)) - DECK - GROUND >= DECK_CLEAR`: `-DECK` (open beneath);
  - everywhere else, including the ramp up onto a bridge while its deck is still low: `-SKIRT` (-14), solid
    (an embankment).
- Piers: on a bridge, a pair of pillars every 48 m from `s0 + 24`, where the deck clears the ground by `DECK_CLEAR`.
  In Rapier mode pillars and their crossheads are solid scenery boxes (section 4.5). (`track.blocks`, the pillar heads as
  analytic blocks, are only used by the old physics.)

### 3.5 `onRoad`

```
onRoad(body) = !body.free && |body.lat| <= half(body.s) && body.y - ground(body.s, body.lat) > -1
```

On the road between its walls, on it or over it; not on the grass beside it, not under it (a loop's, a wall ride's, the
bridge's). Lines count, and pads and zones act, only when `onRoad`.

### 3.6 Built world ↔ unrolled course (`mapping.ts`), and "free"

- `build(point)`: unrolled → built (`track.lift`): non-special: add the loop shift offset; special: by the section frame.
- `buildTurn(s, q)`: rotation on the unrolled course → built: identity off special sections; on them premultiply by
  `B(s)`, where `B(s)` = rotation matrix with columns (l, u, f) of the built frame at s, times a rotation of `-heading(s)`
  about y.
- `unrollTurn(s, q)` = premultiply by `B(s)⁻¹`.
- `unroll(x, y, z, hint, wasFree)`:
  1. Non-warped track: `locate(x, z, hint)`, y unchanged. Never free.
  2. `s = sectionOf(point)`: starting at `hint` (clamped to `[0, roadEnd]`), up to 6 iterations of
     `s += clamp(ahead(s), -20, 20)` where `ahead` = distance of the point ahead of the cross-section at s along `f`;
     stop when `|ahead| < 1e-3`.
  3. If `special(s)`: section `lat = -(d·l)`, `above = d·u` (d = point - section centre). Record
     `sectionS/Lat/Above`. If `|above| < near + 1.5` and `|lat| < half(s) + WALL` (`near = NEAR = 3`, or `NEAR_BACK = 1.5`
     if the car was free last step), the point is on the section: unrolled point =
     `(cx - cos(hd)*lat, cy + above, cz + sin(hd)*lat)` with c = `at(s)`.
  4. Otherwise plain road moved by the loops behind it: for `at = hint-400 .. hint+400` step 40, skip special probes,
     try un-shifting the point by the probe's offset, `locate` it, accept if the located s is not special and its own
     offset equals the tried one (within 0.01). Return that.
  5. Nothing fits: **free**. The pose is kept as in the world, `s, lat` from the first try (or `hint, 0`).
- A free car (beside a loop, under a wall ride) has `body.free = true`; its pose is world, `onRoad` is false, wall code
  passes `lat = NaN`.

---

## 4. World colliders

### 4.1 Collision groups

Rapier groups: `(member << 16) | meets`; two shapes collide if each one's member bits meet the other's filter.

| Group | Value | Member | Meets |
|---|---|---|---|
| `ROAD` | 1 | | |
| `WALL` | 2 | | |
| `BODY` | 4 | | |
| `GROUPS.road` | | ROAD | BODY |
| `GROUPS.wall` | | WALL | BODY |
| `GROUPS.body` | | BODY | ROAD \| WALL |
| `GROUPS.tyre` | | BODY | ROAD |

| Collider | Group | Friction | Combine | Restitution | Wheels (rays) stand on it |
|---|---|---|---|---|---|
| Road surface trimesh | road | `0.9` | default (Average) | default (0) | **yes** |
| Deck underside trimesh | road | `0` | default | default | no |
| Side wall faces trimesh | wall | `0.9` | default | default | no |
| Scenery solids (boxes, capsules) | road | `0.5` | default | default | no |
| Grass slab | road | `0.7` | default | default | **yes** |
| Car outline (convex hull) | body | `0.2` | **Min** | `0.05` | — |
| Car floor (round box) | body | `0` | **Min** | `0.05` | — |
| Car tyres (4 round convex hulls, see 5.5) | tyre | `0.2` | **Min** | `0.05` | — |

Effective values (Rapier: the higher-priority combine rule wins, Max > Multiply > Min > Average; both use Average by
default): outline against road = `min(0.2, 0.9) = 0.2`; floor = `0`; tyres = `0.2`; restitution against the world
`average(0.05, 0) = 0.025`. **The port must reproduce these effective values**, whatever Godot's material combine
options are.

Consequences: no car meets another car (BODY never meets BODY; the other players' cars and ghosts are only drawn). The
tyre solids meet the road, underside, grass **and scenery** (scenery is in the ROAD group), but not wall faces. The
outline and floor meet everything including wall faces (but the outline is narrowed to stay inside the analytic wall
line, 5.3).

### 4.2 Road surface trimesh

- One sheet from wall to wall (`-half .. +half`) at the driving height, ramps included (`lat, rampHeight(s)` per point).
- `ACROSS = 16` pieces across the width (pieces about a metre across, see Pitfalls).
- Rows along the road at the road's own rows (`roadRows.ts`): `DS` (1 m) apart through every turn, twist, climb, ramp and
  loop, and up to 4 m apart only on dead straight level road (and never across a pad/patch/zone edge).
- Built with Rapier's `TriMeshFlags.FIX_INTERNAL_EDGES` (all three meshes are "smooth"). In Godot: use the plugin's
  equivalent internal-edge fix for trimeshes if available; if not, the EDGE rounding and SUBSTEP rules (5.4, 10.1) are
  what protects against seam stalls.

### 4.3 Side wall faces trimesh (`FACE_ROWS`)

- **Faces only. The wall tops (caps) are not in Rapier**: they are handled analytically (9.2).
- At each row along the road, four columns: left outside face at `lat = -half - WALL` (rising), left road-side face at
  `-half` (descending), right road-side face at `+half` (rising), right outside face at `+half + WALL` (descending).
  Each column runs from `low = wallFoot(s)` (= `sideFoot`, 3.4) up through the rows
  `[low + (near - low)*0.45, low + (near - low)*0.8, near, road]` to `CAP_TOP`, with
  `FACE_ROWS = { near: -0.5, road: 0.3 }`.
- The road-side face goes on below the road down to the foot (a wall ending at the road surface left an edge a car
  pressed low against the wall caught on and was levered up the wall).
- These faces exist for the car's body (outline and floor) only: lying against a wall on its side, flying into its
  outside. The car's sides meet the faces analytically (9.1).

### 4.4 Deck underside trimesh

- Across from one wall's foot to the other: `[(W, low), (0, low), (-W, low)]`, `W = half + WALL`, `low = wallFoot(s)`,
  ordered right to left so the triangles face **down**; swept with `clamp` (ends exactly at the road's ends).
- Under raised road (loop, wall ride, bridge) it is the deck's underside; elsewhere it is deep in the ground (`-SKIRT`).
  Where the two meet it closes the embankment's face. The road is solid from below.
- Friction `0` (a car squeezed under a low deck must slide back out). Group road (meets the body). Not drivable.

### 4.5 Scenery solids (`scenery.ts`)

All in group road, friction 0.5, fixed. Built from the same placement code that draws them:

- **End walls** (the walls across the road's two ends): one box each, from the face the car meets (`startWall`,
  `endWall`) to where the road stops (`0`, `roadEnd`); half extents `(half(inner) + WALL, (CAP_TOP + SKIRT)/2,
  |inner - outer|/2)`, centred at `place(middle, 0, (CAP_TOP - SKIRT)/2)`, turned by the heading there.
- Start, checkpoint and finish arches: their blocks (feet, legs, piers, band) as boxes (`gateBlocks`).
- Bridge pillars (boxes from `GROUND` to their top) and crossheads (`HEAD = { height: 0.9, depth: 2.4 }`, tilted with
  the deck); loop towers (same `supportSites` code).
- Half-hoops of light: half rings as 16 capsules each; stadium arches: half rings as 32 capsules.
- Floodlight masts: capsule radius 0.5, height 40, at every other site of `standSites` (54 m by 14 m footprints both sides
  of the road), 6 m behind the footprint's back. (The grandstands and their crowds that stood there were removed.)
- Capsules are Rapier capsules (half height = length/2, radius) rotated from +y onto the segment direction.

### 4.6 Grass

- One cuboid, half extents `(8000, 5, 8000)`, centre `y = GRASS_TOP - 5` (top at -0.6). Friction `0.7`. Group road.
  **Drivable** (wheels stand on it); grip there is reduced by the surface factor (7.15).

---

## 5. The car body

### 5.1 Mass, inertia, centre of mass

| Constant | Value | Notes |
|---|---|---|
| `MASS` | `900` kg | drive is set as acceleration; mass matters for meeting the world |
| `BOX` | `{ x: 0.78, y: 0.16, z: 2.15 }` (half sizes, m) | only for inertia, not a collision shape |
| `RIDE` | `0.62` m | chassis origin above the wheel bottoms |
| `WEIGHT_HIGH` | `0.12` m | centre of mass above the wheel bottoms |

Inertia (principal, in the chassis frame, identity principal frame):

```
Ix = (MASS/12) * (4*BOX.y² + 4*BOX.z²) * 2   = 2788.86 kg·m²   (pitch, about the car's x)
Iy = (MASS/12) * (4*BOX.x² + 4*BOX.z²)       = 1569.27 kg·m²   (yaw)
Iz = (MASS/12) * (4*BOX.x² + 4*BOX.y²) * 4   =  760.80 kg·m²   (roll, about the car's z)
```

Centre of mass in the chassis frame: `(0, WEIGHT_HIGH - RIDE, 0) = (0, -0.50, 0)`. Mass and inertia are set explicitly on
the outline collider (`setMassProperties`); the floor and tyre colliders have density 0. Total mass 900.

Rigid body: dynamic, **CCD enabled**, **can never sleep**. Angular and linear damping: Rapier defaults (0); the game does
its own (sections 7-8).

### 5.2 Car shape data (`carShape.ts`, y above the wheel bottoms)

`NARROW = 0.1 * BODY_HALF_WIDTH = 0.1 * 1.0 = 0.1`.

| `CAR_WHEELS` | z | track (wheel centre x) | radius | half width |
|---|---|---|---|---|
| front | `1.5` | `0.98 - NARROW = 0.88` | `0.42` | `0.21` |
| rear | `-1.45` | `1.0 - NARROW = 0.90` | `0.46` | `0.25` |

| Constant | Value |
|---|---|
| `CAR_NOSE` | `1.95` |
| `CAR_TAIL` | `-2.03` |
| `WING_HALF` | `0.54` |
| `FLOOR_HALF` | `0.62` (floor half width for the physics, inside the wheels' inner faces) |
| `CAR_FLOOR` | `{ x: 0.86, low: 0.17, top: 0.31, back: -1.87, front: 1.92 }` |
| `CAR_TALL` | `max y of CAR_HULL = 1.03` |
| `FLOOR_TOP` | `min y of CAR_HULL = 0.46` |
| `FLOOR_LOW` | `CAR_FLOOR.low = 0.17` |

`CAR_HULL` (53 points, x, y above wheel bottoms, z), the convex hull of the drawn car from 0.46 m up:

```
[-0.54, 0.78, -2.03], [0.54, 0.78, -2.03], [-0.54, 1.02, -2.03], [0.54, 1.02, -2.03],
[-0.54, 1.03, -2.03], [0.54, 1.03, -2.03], [-1.15, 0.46, -1.91], [1.15, 0.46, -1.91],
[-1.15, 0.58, -1.89], [1.15, 0.58, -1.89], [-1.15, 0.69, -1.85], [1.15, 0.69, -1.85],
[-1.15, 0.79, -1.78], [1.15, 0.79, -1.78], [-0.54, 1.03, -1.71], [-0.51, 1.03, -1.71],
[0.54, 1.03, -1.71], [-1.15, 0.86, -1.68], [1.15, 0.86, -1.68], [-1.15, 0.9, -1.57],
[1.15, 0.9, -1.57], [-1.15, 0.92, -1.45], [1.15, 0.92, -1.45], [-1.15, 0.9, -1.33],
[1.15, 0.9, -1.33], [-1.15, 0.86, -1.22], [1.15, 0.86, -1.22], [-1.15, 0.79, -1.12],
[1.15, 0.79, -1.12], [-1.15, 0.69, -1.05], [1.15, 0.69, -1.05], [-1.15, 0.58, -1.01],
[1.15, 0.58, -1.01], [-1.15, 0.46, -0.99], [1.15, 0.46, -0.99], [0, 0.98, -0.21],
[0, 0.98, -0.19], [0, 0.98, -0.17], [-1.09, 0.84, 1.5], [1.09, 0.84, 1.5],
[-1.09, 0.83, 1.61], [1.09, 0.83, 1.61], [-1.09, 0.78, 1.71], [1.09, 0.78, 1.71],
[-1.09, 0.72, 1.8], [1.09, 0.72, 1.8], [-1.09, 0.63, 1.86], [1.09, 0.63, 1.86],
[-1.09, 0.53, 1.91], [1.09, 0.53, 1.91], [-1.09, 0.46, 1.92], [1.09, 0.46, 1.92],
[0, 0.46, 1.95]
```

### 5.3 Outline (convex hull) collider

`BODY_SHAPE = { narrower: 0.04, friction: 0.2, floorHalf: FLOOR_HALF }`

- Points: each `CAR_HULL` point with `x * squeeze`, `y - RIDE`, `z`, where `widest = max|x| = 1.15` and
  `squeeze = (widest - narrower) / widest = 1.11/1.15 = 0.965217`. So the hull is 1.11 m a side at its widest: 4 cm inside
  the line (1.15) where the analytic side walls hold the car (9.1), so it never meets a wall face during normal scrapes.
- Convex hull collider, friction 0.2 (Min), restitution 0.05, group body, carries mass and inertia (5.1).
- It is what the car lies on on its roof or side, meets the deck underside, scenery, wall faces from outside, the
  grass.

### 5.4 Floor collider (round box)

`EDGE = 0.02` m: every box-like car shape has its edges rounded by this, keeping its outer size.

```
round cuboid half extents = (floorHalf - EDGE, (FLOOR_TOP - FLOOR_LOW)/2 - EDGE, (CAR_FLOOR.front - CAR_FLOOR.back)/2 - EDGE)
                          = (0.60, 0.125, 1.875), border radius EDGE = 0.02  → outer half size (0.62, 0.145, 1.895)
centre (chassis frame)    = (0, (FLOOR_TOP + FLOOR_LOW)/2 - RIDE, (CAR_FLOOR.front + CAR_FLOOR.back)/2) = (0, -0.305, 0.025)
```

Density 0, friction **0** (Min), restitution 0.05, group body. A **separate collider** from the outline (merging them
into one convex shape made a car on its roof rock forever). Only a car pressed down past its springs (hard landing)
touches the road with it; it slides freely, so bottoming out takes weight, not speed.

Floor clearance at ride height: 0.17 m (floor underside 0.17 above the wheel bottoms). Derived: the floor touches level
ground at a spring compression of `SAG + 0.17 = 0.227` m, before the spring's travel limit (0.34).

### 5.5 Tyre solids (`TYRE`, `cutTyres`)

`TYRE = { flat: 12° = 0.20944 rad, over: 35° = 0.61087 rad, levels: 34 }`

- Four tyre colliders (one per wheel; `CAR_WHEELS` front/rear × sides `-1, +1`), each a **round convex hull** (border
  `EDGE`), density 0, friction 0.2 (Min), restitution 0.05, group **tyre** (meets road-group colliders only).
- Shape at cut height `cut` (above wheel bottoms), for a wheel with `radius`, `half`, `track`, `z`, side `±1`:

  ```
  r = radius - EDGE, out = half - EDGE
  for across in [-out, +out], for k in 0..23:  a = 2πk/24
     point = ( side*track + across,
               max(cut + EDGE, radius + r*cos a) - RIDE,
               z + r*sin a )
  ```

  i.e. a 24-sided cylinder of the tyre's size, its bottom cut off flat at `cut`.
- 35 precomputed shapes per tyre: level `k = 0..34` has `cut = FLOOR_LOW * k / 34`. Level 34 = cut level with the floor
  underside (0.17): upright, the springs carry the car and the tyres only touch the road when it bottoms out. Level 0 =
  no cut (full round tyre).
- Each step (`cutTyres`, before the vehicle update), from the chassis rotation:

  ```
  ref    = onRoad ? roadUp(s, lat) : (0,1,0)
  upright= carUp · ref
  roll   = upright <= 0 ? π/2 : asin(min(1, |carX · ref|))        (carX = car's x axis in world)
  lean   = clamp((roll - TYRE.flat) / (TYRE.over - TYRE.flat), 0, 1)
  level  = round((1 - lean) * TYRE.levels)
  w.edge = lean * sin(roll)
  ```

  Swap each tyre's shape to `shapes[level]` only if the level changed. Initial level 34.
- `w.edge` lengthens the springs when leaning (6.4), so a car on its tyres' edges still stands on its springs.
- Note: the tyre solids use `CAR_WHEELS` track (0.88 / 0.90), the suspension rays use x = ±0.92 (section 15).

### 5.6 Other body facts

- `bodyOnGround(w)`: true if any chassis collider has a contact manifold with at least one contact point (any contact,
  including Rapier's predicted ones). Used for SUBSTEP.
- "Touching" for the report uses real contacts only: any contact point with `contactDist < 0.005`.

---

## 6. Wheels and suspension

### 6.1 Constants

| Constant | Value | Notes |
|---|---|---|
| `WHEELS[0..1]` (front) | `x = ±0.92, z = 1.5, radius 0.42` | ray positions, +x first (left) |
| `WHEELS[2..3]` (rear) | `x = ±0.92, z = -1.45, radius 0.46` | |
| `SUSPENSION.rest` | `0.4` m | unloaded length (before preload/edge) |
| `SUSPENSION.travel` | `0.34` m | max travel |
| `SUSPENSION.stiffness` | `140` | per wheel, acceleration per metre (force = stiffness × squeeze × chassis mass) |
| `SUSPENSION.compression` | `12` | damping while compressing, per wheel (× mass) |
| `SUSPENSION.relaxation` | `30` | damping while extending |
| `SAG` | `GRAVITY / (4 * stiffness) = 32/560 = 0.0571429` m | each spring's squeeze under a quarter of the weight |
| max suspension force | `MASS * GRAVITY * 12 = 345600` N per wheel | Rapier's default (6000) is far too low |
| `GRIP` (friction slip) | `1.7` | base; overwritten every grounded step (7.10) |
| `SIDE_STIFFNESS` | `2` | side friction stiffness |
| `WHEELBASE` | `WHEELS[0].z - WHEELS[2].z = 2.95` m | |
| up axis index | `1` (y) | forward axis index `2` (z) (only affects Rapier's `currentVehicleSpeed`, unused) |

Wheel setup (chassis frame): connection point `(x, radius - RIDE + rest - SAG, z)` → front `y = 0.142857`, rear
`y = 0.182857`; direction `(0, -1, 0)`; axle `(-1, 0, 0)`; rest length `0.4`; radius as above.

So the ray from the connection point reaches `rest + radius` down, i.e. to `SAG` below the wheel bottoms at ride
height. On level ground at ride height the spring length is `rest - SAG` (compressed by `SAG`) and the four springs
hold exactly the car's weight by the formula: `4 * 140 * SAG * 900 = 900 * 32`.

### 6.2 What the rays hit

`vehicle.updateVehicle(dt, undefined, undefined, w.drivable)`: the wheel rays only see colliders for which
`drivable(collider)` is true: **the road surface trimesh and the grass slab**. Not walls, wall tops, the deck underside,
scenery, or the car itself.

### 6.3 Rapier `DynamicRayCastVehicleController` behaviour the game relies on

The following is how Rapier's controller works (from Rapier's source, a port of Bullet's `btRaycastVehicle`; verify
details against the Rapier version used). The port must reimplement it. Per call `updateVehicle(dt)`:

1. **Wheel transforms**: hard point `HP = chassisXform * connection`; `dir = R * (0,-1,0)`; the axle is the chassis axle
   `R * (-1,0,0)` turned by the wheel's steering angle about the wheel's up (`-dir`): positive steering turns the wheel
   to the left.
2. **Ray cast** per wheel: `raylen = restLength + radius`, ray from `HP` along `dir * raylen`, solid, filtered (6.2).
   - Hit at fraction `t` with normal `n`: in contact; `groundObject` = hit collider; contact point `P = HP + dir*raylen*t`;
     `length = t*raylen - radius`, clamped to `[rest - travel, rest + travel]` (in practice only the lower clamp acts,
     because the ray ends at `rest + radius`). If the ray started inside the collider (`t = 0`), the normal comes from a
     second cast from the ray's end back up against that collider (negated), with a fallback normal if none.
   - `den = n · dir`; `vP = chassis velocity at P`; `proj = n · vP`.
     If `den >= -0.1`: `relVel = 0`, `clippedInv = 10`; else `inv = -1/den`, `relVel = proj * inv`, `clippedInv = inv`.
   - Miss: not in contact, `length = rest`, `relVel = 0`, `clippedInv = 1`, `n = -dir`.
3. **Suspension force** per wheel in contact:
   ```
   F = stiffness * (rest - length) * clippedInv
   F -= (relVel < 0 ? compression : relaxation) * relVel
   F = max(0, F * chassisMass)                      → this is what wheelSuspensionForce(i) returns
   impulse = n * min(F, maxSuspensionForce) * dt   applied at P
   ```
   Not in contact: F = 0.
4. **Friction** per wheel in contact (after the suspension impulses):
   - `axle' = normalize(axle - n*(axle·n))` (axle on the contact plane); `fwd = normalize(n × axle')`.
   - Side impulse: `side = -0.2 * (axle' · vP) / (1/m + axle'·((I⁻¹ (rP × axle')) × rP))`
     (Rapier's `resolve_single_unilateral` against fixed ground: a damped impulse with constant 0.2 against the
     chassis's effective mass along the axle at P), then `side *= sideFrictionStiffness` (2 here, so 0.4 of what
     stops the point's sideways motion, per wheel, per step).
   - Forward impulse: the game never sets engine force or brake on the controller, so the rolling friction limit is 0
     and **the forward impulse is 0: the wheels roll freely**. All drive and braking are the game's own impulses (7.9).
   - Friction circle: `maxImp = F * dt * frictionSlip`; with `x = forward*0.5`, `y = side*1.0`: if `x² + y² > maxImp²`
     the wheel slides and both impulses are scaled by `maxImp / sqrt(x² + y²)`.
   - The side impulse is applied along `axle'` at `P` moved toward the centre of mass along the chassis up by
     `(1 - rollInfluence)` of its height difference: `P' = P - up * ((P - COM)·up) * (1 - 0.1)` (Rapier's default roll
     influence 0.1, not changed by the game).
5. Getters the game reads (state of the **last** `updateVehicle` call):
   `wheelIsInContact(i)`, `wheelSuspensionForce(i)`, `wheelSuspensionLength(i)`, `wheelSuspensionRestLength(i)`,
   `wheelContactPoint(i)`, `wheelContactNormal(i)`, `wheelGroundObject(i)`, `wheelSteering(i)`.

Important: `updateVehicle` is called by the game **once per step, before `world.step()`**. It applies its impulses
directly to the chassis velocity. At the start of the next step the game reads the controller's state, which therefore
describes the pose before the last Rapier step (one step stale). The port must keep this exact timing.

Setters the game uses per step: `setWheelSteering(i, angle)`, `setWheelFrictionSlip(i, value)`,
`setWheelSuspensionRestLength(i, value)`, `setWheelMaxSuspensionTravel(i, value)`.

### 6.4 `levelSuspension` (loop preload, trim, edge lengthening)

Constants: `LEVEL_MOST = 20` (g of extra preload at most), `LEVEL_TRIM = 8` (share per second per metre),
`SPRING_SHARE = 0.55` (measured: the share of the squeeze the stiffness formula predicts that Rapier's springs actually
take), `DOWNFORCE = 0.8`, `AIR_SPEED = 83`.

Called each step with `speed = grounded ? speedBefore : 0`:

```
loop = !body.free ? the loop with s0 < body.s < s0 + 2πR : none
load = 1
if loop and speed > 0:
    carUpY = (chassis rotation applied to (0,1,0)).y
    load += speed²/R/GRAVITY + carUpY - 1 + DOWNFORCE*(speed/AIR_SPEED)²
    mean = average wheelSuspensionLength over wheels in contact
    if any in contact: w.trim += (rest - SAG - mean) * LEVEL_TRIM * STEP
    w.trim = clamp(w.trim, -0.3, 0.3)
else:
    w.trim = 0
extra = clamp((load - 1)*SAG*SPRING_SHARE + w.trim, -0.8*SAG, LEVEL_MOST*SAG)
for each wheel i:
    edge = w.edge * (front ? 0.21 : 0.25)          (CAR_WHEELS half width)
    restLength(i)  = 0.4 + extra + edge
    maxTravel(i)   = 0.34 + max(0, extra) + edge
```

Only on loops (a preloaded spring stores load; a jolt off it elsewhere would fling the car). Stiffness and damping are
never changed.

### 6.5 Grip share via friction slip

Each grounded step the friction slip of wheel i is set to

```
frictionSlip(i) = GRIP * surface[i] * left * (1 - w.drift * (1 - DRIFT.keep))
left = grip > 0 ? sideGrip / grip : 1
```

(see 7.10-7.11). In the air it keeps the last value.

### 6.6 Measured facts about Rapier's suspension (calibration warning)

- `wheelSuspensionForce` was measured to read about **3.3 × m·g at rest** and about **1 × m·g pulling away** (from the
  project's tuning notes; whether per wheel or summed is not recorded). This is why the "planted" measure (8.4) uses the
  springs' squeeze, not the force. The formula in 6.3 predicts a total of 1 × m·g at rest; the reason for the
  difference is unclear in code.
- `SPRING_SHARE = 0.55` was likewise measured (Rapier's springs took about half the squeeze the stiffness predicts).
- The grip budget (7.10) is `GRIP * Σ(force_i * surface_i) / MASS`, so it inherits whatever `wheelSuspensionForce`
  really returns. **A faithful reimplementation of 6.3 may change the effective grip, braking, cornering and loop
  ride height.** Calibrate against the Reference results; keep the behaviour, adjust the constants if you must, and
  record it.

---

## 7. The driving model, in step order

### 7.1 The order of `stepCarWorld` (one step of `STEP`)

1. Reset the report. Read chassis rotation `q`, `forward = q·(0,0,1)`, velocity `v`, `speedBefore = |v|` (3D),
   `fallBefore = body.vy` (unrolled course), `along = v·forward`.
2. `wheelsDown` = wheels in contact (from the last vehicle update); `grounded = wheelsDown > 0`.
3. Per wheel `surface[i]` (7.15); `load = Σ F_i`, `held = Σ F_i * surface[i]`, `grassy = Σ F_i on grass` (wheels in
   contact); `onGrass = grassy/load` (0 if load 0); `grips = held/load` (1 if load 0).
4. `planted` from the springs' squeeze (8.4).
5. Slip angle: `up = q·(0,1,0)`, `side = up × forward` (car's left), `slip = atan2(-(v·side), along)` (positive = sliding
   to its right). `steerDrift(...)` (7.12).
6. Air drag impulse (7.6).
7. If grounded: downforce (7.7); gearbox (7.3); engine, coast, brakes (7.4-7.5); grip clamp (7.10); drive impulse along
   the ground (7.8); turbo push (7.9); side grip and friction slip (7.11); drift scrub (7.12).
   Else: `pathKnown = false`, `trim2 = 0`, `strain = 0`.
8. `shifting = max(0, shifting - STEP)`.
9. Steering: front wheel angle (7.13), set every step (also in the air).
10. If grounded: the turn about the car's up, drift path, anti-roll and anti-pitch → `setAngvel` (7.14, 8.5).
    Else if `!body.touching` (previous step): `airborne` (8.1-8.2).
11. If `grounded || body.touching`: `body.locked = false`. If grounded: `airTime = 0`. `body.braking = pressed`.
12. `cutTyres` (5.5); `levelSuspension(grounded ? speedBefore : 0)` (6.4); `vehicle.updateVehicle(STEP)` (6.3);
    `markSkids` (12).
13. `spinBefore = angvel` (before walls). `pushOffWalls` (9). `driveOnTop` (9.3).
14. `pieces` (10.1); `energyBefore`, `heightBefore`; `world.step()` `pieces` times at `STEP/pieces`; `keepEnergy` (10.2);
    `w.scraping = bodyOnGround()`.
15. If `(grounded || (!body.free && body.y - ground(body.s, body.lat) < 0.6)) && speedBefore > ARCADE.from`:
    `keepUpright(spinBefore, planted)` (8.6). (`body` here is still the previous step's.)
16. `readCar` (7.17).
17. Report (11.4): speed, rolling, landing, touching, crash; `turbo()` (pad state for the next step).

Note: steps 7 and 10 read `w.sideGrip`, `w.drift`, etc. updated earlier in the same step; the vehicle state is always
the previous update's.

### 7.2 Inputs to the step

`steer` (-1..1, right positive), `accel` (0..1), `brake` (0..1), `pressed` (brake down at all, for the air brake). See
11.2-11.3 for how the game forms them.

### 7.3 Gearbox

`GEAR_STARTS_KMH = [0, 100, 230, 380, 560, 770]` (six gears), `SHIFT_SECONDS = 0.5`, `FIRST_SHIFT_SECONDS = 0.3`,
`DOWNSHIFT_MARGIN = 0.25`.

Only when grounded, with `kmh = speedBefore * 3.6`:

```
if shifting > 0: nothing
elif gear < 6 and kmh >= GEAR_STARTS_KMH[gear]:      shifting = (gear == 1 ? 0.3 : 0.5); gear += 1
else: while gear > 1 and kmh < GEAR_STARTS_KMH[gear-1] * (1 - 0.25): gear -= 1      (instant, rev-matched)
```

`shifting` counts down every step (air too). While `shifting > 0` the engine drives nothing ("not connected").
`placeCar` resets: `gear = gearFor(|v| km/h)` (highest gear whose start ≤ speed), `shifting = 0`.

### 7.4 Engine

`ENGINE = { traction: 40, power: 700, top: 800/3.6 = 222.222 }`

```
engineDrive(speed) = min(ENGINE.traction, ENGINE.power / max(speed, 1))      (m/s²)
```

Full throttle: fixed power per kg (700), capped at 40 m/s² from standstill (crossover at 17.5 m/s = 63 km/h). No speed
limit: air drag balances power on the flat at `top` (800 km/h).

Grounded, with `road = onRoad(body)`, `slick = road && onNoGrip(s)`, `dead = road && onEngineOff(s)`:

```
connected = !dead && shifting == 0
engine    = engineDrive(max(along, speedBefore)) * (1 - onGrass*(1 - GRASS_DRIVE))      GRASS_DRIVE = 1/2
v = along; drag = 0
if accel > 0 and connected:  v += accel * engine * (1 - w.drift*DRIFT.power) * STEP          DRIFT.power = 0.8
else: drag = (connected ? v*(slick ? COAST.slick : COAST.engine)
                        : sign(v)*min(|v|, COAST.roll)) * STEP
```

`COAST = { engine: 0.12, slick: 0.04, roll: 0.3 }`: off the throttle the engine holds the car back by 12% of its speed
a second (4% on No-Grip); out of gear (shifting) or engine off, only rolling resistance 0.3 m/s². Note the coast branch
also runs with the throttle held while shifting or on Engine-Off. Coasting drag is applied outside the grip budget.

The engine uses the car's whole speed (`speedBefore`), not the speed along its nose: a car sliding crooked gets no extra
drive.

### 7.5 Brakes and ABS

```
brakes = 1 - min(1, 4*w.drift) * (1 - DRIFT.brake)                 DRIFT.brake = 0.2
if brake > 0 and (v > 1 or !dead):
    v = v > 1 ? v - 70*brakes*brake*STEP
              : max(v - 26*brakes*brake*STEP, -22)                 (reverse: 26 m/s² up to 22 m/s backwards)
```

No reverse on Engine-Off. `ABS = 0.85`: braking takes at most 85% of the grip budget (7.10). Note the `max(..., -22)`
can lift a car already rolling backwards faster than 22 m/s up toward -22 (then limited by grip).

### 7.6 Air drag (ground and air)

```
AIR_DRAG = ENGINE.power / ENGINE.top³ = 700 / 222.222³ = 6.3788e-5   (m/s² per (m/s)²)
if speedBefore > 1: impulse = v * (-AIR_DRAG * speedBefore * MASS * STEP)
```

### 7.7 Downforce (grounded only)

```
normal = speedBefore > 1 ? normalize(up - flight*(up·flight)) : up      (flight = v/|v|: square to the airflow)
press  = -MASS * GRAVITY * DOWNFORCE * (along/AIR_SPEED)² * (wheelsDown/4) * STEP       DOWNFORCE = 0.8, AIR_SPEED = 83
impulse = normal * press
```

Only with wheels down; in the air the car flies without it.

### 7.8 Grip budget and the drive impulse

```
grip   = GRIP * held / MASS                    (m/s²; GRIP = 1.7, held = Σ F_i * surface_i)
most   = grip * STEP
change = clamp(v - along,  -most * (brake > 0 && along > 1 ? ABS : 1),  most)
push   = (change - drag) * MASS
strain = (brake > 0 && along > 1 && grip > 0) ? 70*brakes*brake / grip : 0
```

Direction: along the ground under the wheels, not the nose:

```
g = roadNormal()            (see below)
if |g|² > 0: g = normalize(g); d = forward - g*(forward·g); level = |d|
             drive = level > 0.3 ? d * push/level : 0        (stood on its nose or tail: no push)
else:        drive = forward * push
apply impulse drive
```

`roadNormal()`: with all 4 wheels down, the normal of the plane through the four contact points:
`across = c0 + c2 - c1 - c3`, `lengthwise = c0 + c1 - c2 - c3`, `n = lengthwise × across` (if `|n|² > 1e-8`); otherwise
(fewer wheels, or degenerate) the sum of the contact normals of the wheels in contact (unnormalised). Zero if none.

### 7.9 Turbo pads

`TURBO = { push: 30 }` (m/s²).

If `body.inTurbo` (set by the previous step's `turbo()`, 11.4), grounded:

```
way  = body.against ? -1 : 1
kick = way * 30 * (way > 0 && along > 0 ? max(0, 1 - (speedBefore/ENGINE.top)³) : 1) * MASS * STEP
dir  = forward - g*(forward·g)   (g from 7.8 if non-zero)
if |dir| > 0.3: impulse = dir/|dir| * kick
```

Throttle or not; on top of the tyres' drive (not grip-capped). Against the arrows it pushes back just as hard.

### 7.10 Side grip handover and friction slip

```
used     = |change| / STEP
sideGrip = sqrt(max(0, grip² - used²))
left     = grip > 0 ? sideGrip/grip : 1
frictionSlip(i) = GRIP * surface[i] * left * (1 - w.drift*(1 - DRIFT.keep))        DRIFT.keep = 0.15
w.sideGrip += (sideGrip - w.sideGrip) * (1 - exp(-GRIP_EASE*STEP))                  GRIP_EASE = 10
```

`w.sideGrip` (eased over about a tenth of a second) is what limits the turn (7.14).

### 7.11 Drift scrub (grounded, `drift > 0`, `speedBefore > 1`)

```
scrub = -(DRIFT.scrub0 + DRIFT.scrub*|sin(slip)|) * w.drift * MASS * STEP        scrub0 = 6, scrub = 24
flat  = v - up*(v·up);  if |flat| > 1: impulse = flat/|flat| * scrub
```

### 7.12 Drift state machine (`steerDrift`)

Note: the automatic slide at very high speed (`SLIDE`: steering > 0.9 above 470 km/h for 0.5 s started a drift without the
brake) was removed: half a second into a held turn it changed how sharply the car turned with the keys unchanged (`turnrate`
test). A drift starts only with the brake. Anything below that mentions SLIDE, `slideTime` or a "speed" drift is obsolete.


`DRIFT` constants:

| Key | Value | Meaning |
|---|---|---|
| `from` | `50` m/s (180 km/h) | min speed to start a brake drift |
| `hold` | `28` m/s (100.8 km/h) | brake drift ends below this |
| `steer` | `0.3` | steering beyond this counts as "turned" |
| `counter` | `0.2` | steering the other way beyond this catches the drift |
| `release` | `0.15` | steering into it less than this counts as let go |
| `start` | `0.25` rad | initial angle |
| `most` | `0.55` rad | angle grows toward this with the brake held |
| `least` | `0.15` rad | angle relaxes toward `least + steerAngle × into` with the brake off |
| `steerAngle` | `0.15` rad | |
| `grow` | `0.35` rad/s | |
| `relax` | `0.35` rad/s | |
| `keep` | `0.15` | tyres' sideways grip left at full drift |
| `catch` | `6` /s | turn rate per radian of slip error |
| `ease` | `0.4` s | path turning eases toward the drift's ask |
| `swing` | `0.1` s | slip aim eases out |
| `unswing` | `0.25` s | slip aim eases back |
| `settle` | `0.15` s | path turning eases back toward the steering's |
| `aligned` | `0.6` rad | drift share held ≥ \|slip\|/aligned while fading, **only going forward** (`speed > 1` and `\|slip\| < π/2`; reversing, the path runs opposite the nose, which read as a half-turn slide and held the drift for good: the car then reversed at a crawl, test `revdrift`) |
| `inLine` | `0.035` rad | nose hold while fading (7.14) |
| `bend` | `1` | path turn × (1 + bend × angle) |
| `trim` | `0.15` | trim gain |
| `scrub0`, `scrub` | `6`, `24` m/s² | |
| `power` | `0.8` | share of engine drive lost while drifting |
| `brake` | `0.2` | brake bite while drifting |
| `on` | `12` /s | drift share rises |
| `off` | `4` /s | fades (let go / too slow) |
| `cut` | `8` /s | fades (caught by counter-steer) |
| `grace` | `0.2` s | steering-before-brake window; let-go tolerance |
| `brakeGrace` | `0.15` s | brake-before-steering window |

`SLIDE = { from: 130 (468 km/h), hold: 118 (424.8 km/h), steer: 0.9, after: 0.5 s, angle: 0.1 rad, steerAngle: 0.06 rad }`.

State: `drifting ∈ {null, "brake", "speed"}`, `drift` (0..1), `driftSide` (±1), `driftAngle`, `driftOff`, `slideTime`,
`braked`, `turned`, `turnSide`, `letGo`. Initial: `braked = turned = ∞`, `driftOff = DRIFT.off`, `drift = 0`.

Each step, with `speed = speedBefore`:

```
if grounded:
    slideTime = (!drifting && speed > 130 && |steer| > 0.9) ? slideTime + STEP : 0
    braked    = brake > 0 ? 0 : braked + STEP
    if |steer| > 0.3: turned = 0; turnSide = sign(steer)  else turned += STEP
    braking = braked <= 0.15 && turned <= 0.2 && steer*turnSide > 0.15
    start   = braking && speed > 50 ? "brake" : slideTime > 0.5 ? "speed" : null
    if !drifting and start:
        drifting = start; driftSide = sign(steer); letGo = 0
        driftAngle = max(start == "speed" ? 0.1 : 0.25, drift * driftAngle)
        slideTime = 0
    if drifting:
        if brake > 0: drifting = "brake"
        into = steer * driftSide
        if into < -0.2:                       drifting = null; driftOff = DRIFT.cut (8)
        elif (letGo = into < 0.15 ? letGo + STEP : 0) > 0.2
             or speed < (drifting == "brake" ? 28 : 118):
                                              drifting = null; driftOff = DRIFT.off (4)
        else:
            toward = drifting == "speed" ? 0.1 + 0.06*min(1, into)
                   : brake > 0 ? 0.55 : 0.15 + 0.15*min(1, into)
            rate = (brake > 0 ? DRIFT.grow : DRIFT.relax) * STEP          (both 0.35)
            driftAngle += clamp(toward - driftAngle, -rate, rate)
# every step, ground or air:
drift += ((drifting ? 1 : 0) - drift) * (1 - exp(-(drifting ? 12 : driftOff) * STEP))
if !drifting and drift > 0: drift = max(drift, min(1, |slip|/0.6))
if drift < 1e-3 and !drifting: drift = 0
```

In the air the drift holds as it is (no start/end checks) and lands with the car.

### 7.13 Front wheel angle

```
speed   = |along|
rate    = 2.3 / (1 + speed/75)                                   (the game's own turn rate, rad/s at full lock)
yawRate = -steer * rate * clamp(along/14, -1, 1)
angle   = min(0.6, atan(rate * WHEELBASE / max(speed, 0.5)))
arcade  = clamp((speed - ARCADE.from) / (ARCADE.to - ARCADE.from), 0, 1)        ARCADE = { from: 2, to: 10 }
caught  = clamp(-steer*angle - slip*w.drift, -0.6, 0.6)
steering(front wheels) = caught; rear = 0
```

The front wheels point where the steering turns them going forward or back (not flipped in reverse). In a drift they
are turned on round along the car's path (`- slip*drift`). At a crawl they go to full lock (0.6) and the tyres turn the
car (about 4.4 m radius).

### 7.14 The turn about the car's up (grounded)

The game sets the car's yaw rate directly (arcade steering) and leaves pitch/roll to the physics, then adds the
anti-roll/anti-pitch corrections (8.5). With `share = wheelsDown/4`, `spin = angvel`, `around = spin·up`,
`side = up × forward`:

```
pull   = -GRAVITY * side.y                              (gravity's pull across the road)
turnTo = yawRate
if speed > 3:
    one   = (pull - w.sideGrip)/along;  other = (pull + w.sideGrip)/along
    turnTo = clamp(yawRate, min(one, other, 0), max(one, other, 0))
    if |yawRate| > |turnTo| + 1e-3: strain = max(strain, |yawRate*along - pull| / max(w.sideGrip, 1))
ice    = 1 - min(1, grips/0.5)
turnTo += (yawRate*ICE_TURN - turnTo) * ice                  ICE_TURN = 0.5
drivePath(v, steer, turnTo)                                   (below)
if w.drift > 0 and speed > 3:
    into   = clamp(steer*driftSide, 0, 1)
    angled = drifting ? -driftSide * driftAngle * (0.5 + 0.5*into) : 0
    slipAim += (angled - slipAim) * (1 - exp(-STEP / (drifting ? 0.1 : 0.25)))
    hold   = drifting ? drift : max(drift, min(1, |slip|/DRIFT.inLine))
    turnTo += (w.want + (slipAim - slip)*DRIFT.catch - turnTo) * hold
else: slipAim = slip
w.steered += ((wallTouching ? 0 : 1) - w.steered) * (1 - exp(-STEER_BACK*STEP))        STEER_BACK = 12
steeringK = arcade * w.steered * min(1, grips/0.5)²
change    = (turnTo - around) * share * steeringK
spin     += up * change
```

`wallTouching` = the analytic side walls pushed the car in the **previous** step (`w.wall.touching`, 9.1). Then the
anti-roll/anti-pitch (8.5) adjust `spin`, and `setAngvel(spin)`.

**`drivePath(v, steer, turnTo)`** (the drift's path; called every grounded step):

```
flight = v - up*(v·up);  speed = |flight|
if speed < 3: pathKnown = false; trim2 = 0; return
flight /= speed
turned = pathKnown ? asin(clamp((path × flight)·up, -1, 1)) / STEP : 0
path = flight; known = pathKnown; pathKnown = true
if drift == 0 or !known: want = turned; trim2 = 0; return
into = clamp(steer*driftSide, 0, 1)
aim  = drifting ? -driftSide * into * (2.3/(1 + speed/75)) * (1 + DRIFT.bend*driftAngle) : turnTo
want += (aim - want) * (1 - exp(-STEP / (drifting ? DRIFT.ease : DRIFT.settle)))
across   = up × flight
pressing = want*speed + GRAVITY*across.y + trim2
walled   = w.wall.touching && (across · w.wall.push) * pressing < 0
if walled:
    rub = min(speed, WALL_DRAG * |pressing| * drift * STEP) * MASS          WALL_DRAG = walls DRAG = 0.3
    impulse -flight * rub
    trim2 *= exp(-10*STEP)
else:
    trim2 = clamp(trim2 + (want - turned)*speed*DRIFT.trim, -60, 60)
push = walled ? 0 : (want*speed + GRAVITY*across.y + trim2) * drift
impulse across * push * MASS * STEP
```

So during a drift the drift itself carries the car round (sideways impulse), for its share `drift` of the car; against
a wall it does not push into the wall but rubs along it.

### 7.15 Surfaces

`SURFACE = { grass: 0.55, noGrip: 0.15 }`, asphalt 1. Per tyre (`surfaceGrip`):

```
not in contact                            → 1
ground object is the grass collider       → 0.55
no No-Grip spans, or body.free, or !onRoad → 1
touch point P; middle = chassis translation; h = heading at body.s
s'   = body.s   + dx*sin(h) + dz*cos(h)      (dx, dz = P - middle)
lat' = body.lat - dx*cos(h) + dz*sin(h)
|lat'| <= half(s') && onNoGrip(s')        → 0.15, else 1
```

| Surface | Grip | Drive | Steering | Coast | Other |
|---|---|---|---|---|---|
| Asphalt | 1 | full | full | engine 12%/s | |
| Grass (per wheel on the grass collider) | 0.55 | × `(1 - onGrass*(1 - 1/2))` | key ramp × 2/3 (11.3) | as asphalt | |
| No-Grip (per wheel on the patch, car on road) | 0.15 | grip-limited | `ICE_TURN` pivot; steering hold × `min(1, grips/0.5)²` | `COAST.slick` 4%/s (car on road and in a No-Grip span) | |
| Engine-Off (car on road in span) | 1 | none | full | rolling 0.3 m/s² | brakes work, no reverse |
| Turbo / Red Turbo pad (car on road, `|lat| < half - KERB`) | 1 | full | full | | 30 m/s² push (7.9) |

Red Turbo pads behave exactly as Turbo pads in the Rapier car (the sound differs only by `body.surge`, which the Rapier
car always sets false). Pad spans are snapped to the 4 m kerb stripes (`KERB_STRIPE`).

### 7.16 Ice (No-Grip) summary

Low `surface` reduces `held` → `grip`, friction slip, and `grips`. `ice = 1 - min(1, grips/0.5)`: the turn target goes
toward `yawRate * 0.5` and the steering's hold on the yaw rate drops with `min(1, grips/0.5)²`, so the car pivots while
sliding on along its path.

### 7.17 `readCar` and `placeCar`

`readCar` (after the Rapier step):

```
p, r, v = chassis translation, rotation, linvel
origin  = p + r·(0, -RIDE, 0)                       (wheel bottoms)
where   = unroll(origin, hint body.s, wasFree body.free)
q       = where.free ? r : unrollTurn(where.s, r)
body.free = where.free; body.x/y/z = where.x/y/z
yaw continuous; pitch = -euler.x; roll = -euler.z      (YXZ of q)
turn    = where.free ? identity : inverse(turnOf(where.s))         turnOf(s) = buildTurn(s, identity)
body.v  = turn · v
body.grounded = any wheel in contact (last vehicle update)
body.s, body.lat = where.s, where.lat
```

`placeCar` (start, respawn, track change: "put down at rest"):

```
q      = Euler(-pitch, yaw, -roll, YXZ)
origin = body.pos + q·(0, RIDE, 0)
if free: built = q, turn = identity
else:    origin = build(origin, body.s); built = buildTurn(body.s, q); turn = turnOf(body.s)
chassis: translation origin, rotation built, linvel turn·body.v, angvel 0
gear = gearFor(|body.v| km/h); shifting = drift = slideTime = trim2 = strain = letGo = 0
braked = turned = ∞; scraping = false; drifting = null; pathKnown = false
```

Before placing at rest on the road (not free, grounded, zero roll and zero velocity) the drive sets
`body.roll = atan(tanBank(s))` so the car sits at the bank's angle. Spawn (`spawnBody`): on the centreline at s
(`startS` or the last checkpoint), `y = ground(s, 0)`, heading of the road, all angles and velocities 0, `grounded`.

---

## 8. In the air and off the wheels

### 8.1 Airborne vs touching

`grounded` = any wheel ray in contact. Off its wheels:

- `!body.touching` (no contact last step): **flying** → `airborne()` (air brake, air swing, DIVE).
- `body.touching` (lying on its roof/side, standing on its tail, on a wall top): not flying; neither the air brake nor
  the air's swing acts; gravity and what it lies on turn it. The air brake lock is released.

### 8.2 `airborne()`

Constants: `AIR_SPEED = 83` m/s, `AIR_SWING = 30` (rad/s² per rad at AIR_SPEED), `DIVE = { rate: 0.2, most: 0.2 }`.

```
if pressed and !body.braking: body.locked = true                 (a fresh press of the brake)
if body.locked: setAngvel(0); return                              (angle frozen until it touches down)
spin = angvel; airTime += STEP
if speed > 1:
    flight = v/speed
    dive   = min(DIVE.most, DIVE.rate*airTime)
    across = (0,1,0) × flight; level = |across|
    if level > 0.2: across /= level; flight = rotate(flight, about across, by dive)     (dips the aim below the flight)
    lever  = forward × flight
    off    = atan2(|lever|, forward·flight)
    strength = (speed/AIR_SPEED)²; swing = AIR_SWING*strength; damping = 2*0.85*sqrt(swing)
    if 1e-4 < off < 0.75π: spin += lever/|lever| * swing*off*STEP
    curve = (flight × gravityVec)/speed                  (gravityVec = (0,-32,0): the flight's own turning)
    if level > 0.2 and dive < DIVE.most: curve += across * DIVE.rate
    settle  = 1 - exp(-damping*STEP)
    rolling = spin·forward; rollFade = exp(-0.5*STEP*sqrt(strength))
    p = spin - forward*rolling
    p += ((curve - forward*(curve·forward)) - p) * settle         (pitch/yaw eased toward the flight's turning)
    spin = p + forward*rolling*rollFade                          (roll only lightly damped)
setAngvel(spin)
```

`body.braking = pressed` is stored every step (7.1 step 11), so the lock needs a fresh press each flight. Lock is
released when grounded or touching.

### 8.3 Landing

Reported when the car was not grounded at the start of the step and `readCar` finds a wheel in contact:
`impact = max(0, -fallBefore)` (the unrolled-course vertical speed before the step), `landed = impact > 8`. There is no
special landing logic in the Rapier car: springs, floor and anti-pitch take it.

### 8.4 Planted (HOLD)

`HOLD = { load: 0.5, slow: 12, fast: 25 }`

```
squeeze = Σ over wheels in contact of max(0, restLength_i - length_i)
planted = max( min(1, squeeze / (4*SAG*HOLD.load)),
               clamp((speedBefore - 12)/(25 - 12), 0, 1) )
```

Fully planted with half the car's weight's squeeze, or from 25 m/s (90 km/h) whatever the squeeze; in between it
fades over from the squeeze measure. Scales the anti-roll/anti-pitch and keepUpright. Rationale: a car going light at
low speed (stopped on a wall ride's face, propped on its nose) is gravity's to tip; at speed it goes light over every
crest and would trip if held less.

### 8.5 Anti-roll and anti-pitch (grounded)

`ANTI_ROLL = 12`, `ROLL_SPRING = 14`, `ANTI_PITCH = 8`, `PITCH_SPRING = 9`.

With `n = normalize(roadNormal())` (7.8; skipped if zero) and `spin` from 7.14:

```
lean    = (up × n) · forward
rolling = spin · forward
fix     = (lean*ROLL_SPRING - rolling) * (1 - exp(-ANTI_ROLL*share*planted*STEP))
spin   += forward * fix
if wheelsDown > 1:
    side     = up × forward
    tilt     = (up × n) · side
    pitching = spin · side
    lvl      = (tilt*PITCH_SPRING - pitching) * (1 - exp(-ANTI_PITCH*share*planted*STEP))
    spin    += side * lvl
setAngvel(spin)
```

There is no self-righting: a car on its roof stays there until a respawn.

### 8.6 keepUpright (after Rapier's step)

Condition (7.1 step 15): on its wheels, or just off them (`!body.free && body.y - ground < 0.6`), and
`speedBefore > ARCADE.from (2)`, and the side walls pushed the car this step (`w.wall.touching`). Then:

```
spin   = angvel (after the step); up = car up
around = spin·up; was = spinBefore·up            (spinBefore = angvel just before pushOffWalls)
kept   = spinBefore + up*(around - was)          (new yaw, old roll/pitch)
angvel = planted >= 1 ? kept : spin + (kept - spin)*planted
```

So while a wall pushes it, the step cannot change the car's roll and pitch (the walls stand upright while the road
banks; their push would roll the car over). The tyres' turning before the walls is kept.

---

### 8.7 Leaning off the road (`LEANING = { on: 20, over: 45 }`)

`upright` = how upright the car stands, 0..1: with `level = carUp · groundUp` (groundUp = `roadUp(s, lat)` on the road,
`(0,1,0)` off it), `upright = clamp((level − cos 45°) / (cos 20° − cos 45°), 0, 1)`. Computed once per step, before the
drive. It scales everything the game does through tyres standing on the road:

- the grip budget: `grip = GRIP · held · upright / MASS` (7.8), so the drive and brakes;
- each wheel's friction slip: `slips[i] · upright`, where `slips[i]` is what the drive sets (7.10). Off the wheels, the
  friction slip is still set to `slips[i] · upright` every step, so a car coming down leaning touches with leaning grip;
- the steering's hold on the turn (7.14): `steering = arcade · steered · min(1, grips/0.5)² · upright`;
- anti-roll and anti-pitch (8.5): `planted · upright` in place of `planted`;
- keepUpright (8.6): called with `planted · upright`.

Upright (within 20°) nothing changes. Past 45°, a car on its side or tail is turned and righted only by what it lies on.
Without this, the steering turned a car on its side about its own up (pointing across the road: it rolled it), and a tyre
on its edge, pressed hard into the road on touchdown, gripped as if upright and threw the car round (a 500 km/h arch hit on
track 15: the car bounced off correctly, then swung itself round and flipped). Test: `tiltsteer` (0 / 24).

`driveOnTop` (9.3) runs every step, also with wheels down: a car hanging half off a barrier drives with both.

## 9. Walls (analytic)

The side walls' faces and their tops are worked out against their true shape (the road's edge at `±half(s)` in the
road's own frame, on straights, curves, narrowings, loops and wall rides) rather than by Rapier's triangles. This runs
**before** Rapier's step, as impulses on the chassis, once per step (not per substep).

Constants (`walls.ts`): `BOUNCE = 0.12`, `DRAG = 0.3`, `CORRECT = 0.1` m, `BOUNCE_FROM = 2` m/s, `ROUNDS = 4`,
`TOP = { reach: 0.08, firm: 0.3 }`.

Call: `pushOffWalls(track, chassis, RIDE, MASS, inertia, hint = body.s, lat = body.free ? NaN : body.lat, out)`.
Output `WallContact = { touching, push (sum of face push vectors × amount), onTop, tread, treadUp }`, reset each call.

Early out: `|lat| < half(hint) - 4` or `|lat| > half(hint) + WALL + 4` → nothing (with `lat = NaN` neither is true, so a
free car is always processed).

### 9.1 Side faces

**Points** (`SIDES`): `carSidePoints()` once with `x` as given and once mirrored (`x * -1`), y above the wheel bottoms:

| # | x | y | z |
|---|---|---|---|
| 1-10 | `±1.15` | `0.12` and `0.87` | `1.92, 0.9625, 0.005, -0.9525, -1.91` (5 evenly from the front tyres' leading edge `1.5 + 0.42` to the rear tyres' trailing edge `-1.45 - 0.46`) |
| 11 | `±planWidth(CAR_NOSE) = ±0.1206` | `0.35` | `1.95` (nose tip) |
| 12 | `±0.54` | `0.9` | `-2.03` (wing corner) |

`1.15 = max(front.track + front.half, rear.track + rear.half)` = the rear tyres' outer faces; 0.12 is about the weight's
height, 0.87 the tyres' tops. 12 points × 2 sides = 24.

**`read(point)`** → (s, lat, above) or false:
- `unroll(point, hint)`. Not free: false if `s < startWall` or `s > endWall` (end walls are Rapier's); false if not
  special and `|locate(unrolled.x, unrolled.z, s).s - s| > 0.5` (the point is not square across from that stretch: out
  on the grass round a bend, the walls only stand beside the road). `above = y - (ground(s, lat) - rampHeight(s))`
  (above the road ignoring ramps: walls do not rise with a ramp).
- Free: false if `sectionS` is NaN; else (sectionS, sectionLat, sectionAbove).

**Which side of the wall the car is on** (`beyond`): read the chassis centre; if `|lat| > half + WALL/2`,
`beyond = sign(lat)`, else 0. A point on that wall's side meets its outside face, however far it has dug in.

**Per point, for `round = 0..3`, for each side, for each point** (velocities change as pushes apply):

```
point  = chassis.pos + q·(x, y - RIDE, z);  arm = point - COM;  speed = pointVelocity(arm)
ahead  = point + speed*STEP
now  = read(point);  if false: skip
wallSide = sign(now.lat)
outside  = wallSide == beyond || wallSide*now.lat > half(now.s) + WALL/2
then = read(ahead); if false: skip
depth = outside ? half(then.s) + WALL - wallSide*then.lat : wallSide*then.lat - half(then.s)
skip if depth <= 0 or depth > WALL/2 + 0.4                          (not into the face, or through the wall)
foot = outside ? wallFoot(then.s) : -1
skip if then.above > CAP_TOP or then.above < foot or now.above > CAP_TOP
skip if CAP_TOP - then.above < depth and now.above > CAP_TOP - TOP.reach   (nearer the top: the top's job)
normal = faceNormal(then.s, wallSide, clamp(then.above, 0, CAP_TOP), outside ? WALL : 0)   (points toward the road)
if outside: normal = -normal
lift = outside ? (0,1,0) : roadUp(then.s, then.lat)
normal -= lift*(normal·lift)                                         (push along the road surface / the ground)
skip if outside and |normal| < 0.5                                   (a face turned over: left to Rapier's mesh)
normal = normalize(normal)
into = first-round value of speed·normal for this point (cached per point)
already = max(0, outside ? half(now.s) + WALL - wallSide*now.lat : wallSide*now.lat - half(now.s))
give = ( depth/STEP - max(0, already - CORRECT)/STEP + (into < -BOUNCE_FROM ? -BOUNCE*into : 0) ) * massAt(arm, normal)
skip if give <= 0
pushAt(normal, give); out.touching = true; out.push += normal*give
speed = pointVelocity(arm)                                           (after the push)
slide = speed - normal*(speed·normal); sliding = |slide|; skip if < 1e-4
slide /= sliding
pushAt(slide, -min(DRAG*give, sliding*massAt(arm, slide)))         (face drag)
```

Notes: depth is in `lat` units of the unrolled course. `CORRECT`: penetration already present at the start is undone at
most 0.1 m a step beyond what stops the point arriving deeper. Bounce gives back 12% of the first-round approach speed
only above 2 m/s.

**Helpers:**

```
pointVelocity(arm) = v + ω × arm
massAt(arm, dir)   = 1 / (1/m + (t.y)²/I.y),  t = q⁻¹·(arm × dir)       (yaw only)
pushAt(dir, a):    linear impulse dir*a;  torque impulse carUp * ((arm × dir)·carUp * a)    (turns only about the car's up)
massFull(arm, dir) = 1 / (1/m + t.x²/I.x + t.y²/I.y + t.z²/I.z)
pushFull(dir, a):  linear impulse dir*a;  torque impulse (arm × dir)*a                       (all axes)
```

`q` and `carUp` are taken once at the start of `pushOffWalls`.

`faceNormal(s, side, above, beyond)`: with `edge(x) = side*(half(x) + beyond)`:
`b = place(s+0.5, edge(s+0.5), above) - place(s-0.5, edge(s-0.5), above)` (along the face, following narrowings),
`c = place(s, edge(s), above+1) - place(s, edge(s), above)` (up the face), `n = normalize(b × c)`, flipped to point
toward `place(s, edge(s) - side, above)` (the road).

`roadUp(s, lat)`: `b = place(s+0.5, lat) - place(s-0.5, lat)`, `c = place(s, lat-0.5) - place(s, lat+0.5)`,
`n = normalize(c × b)`, flipped to agree with `place(s, lat, 1) - place(s, lat, 0)`.

What the walls do to the rest of the step: `w.wall.touching` → the steering lets go (`w.steered` eases to 0, 7.14),
keepUpright (8.6), the drift's push stops at the wall and rubs instead (7.14 `drivePath`), the report counts it.

### 9.2 Wall tops

**Points** (`TOP_POINTS`, y above the wheel bottoms), 138 in all:

1. All 53 `CAR_HULL` points (unsqueezed).
2. Tyre treads (indices `TREAD_START = 53` to `TREAD_END = 53 + 2*2*3*5 = 113`): for each axle, side `±1`,
   `across ∈ {-0.85, 0, 0.85}`, `angle ∈ {-0.9, -0.45, 0, 0.45, 0.9}` rad:
   `(side*(track + across*half), radius*(1 - cos angle), z + radius*sin angle)` with `CAR_WHEELS` values.
3. Floor grid: `u ∈ {-1, -0.5, 0, 0.5, 1}`, `v ∈ {0, 0.25, 0.5, 0.75, 1}`:
   `(u*FLOOR_HALF, CAR_FLOOR.low, back + (front - back)*v)` = `(u*0.62, 0.17, -1.87 + 3.79v)`.

**For `round = 0..3`, for each point:**

```
point, arm, speed, ahead as in 9.1
now = read(point); then = read(ahead); skip if either false
across = |then.lat| - half(then.s);  depth = CAP_TOP - then.above
skip unless 0 <= across <= WALL and depth > 0 and now.above >= CAP_TOP - TOP.reach
normal = roadUp(then.s, then.lat)
sunk   = round == 0 ? max(0, CAP_TOP - now.above) : 0
m1     = massFull(arm, normal)
pressing = max(0, -speed·normal) * m1
pushFull(normal, pressing + sunk*TOP.firm/STEP * m1);  out.onTop = true
speed = pointVelocity(arm); slide = speed - normal*(speed·normal)
if tread point:
    out.tread += pressing; out.treadUp += normal*pressing
    roll = q·(0,0,1) projected on the top plane; if |roll|² > 1e-6: slide -= rollDir*(slide·rollDir)   (treads roll freely along)
sliding = |slide|; skip if < 1e-4 or pressing <= 0
pushFull(slide/sliding, -min(DRAG*pressing, sliding*massFull(arm, slide/sliding)))
```

The top stops the speed into it (no bounce) and undoes 30% of the sinking per step, once per step (round 0 only). Its
drag follows how hard the point truly presses (`pressing`), not the lift out of sinking. Its push turns the car about
every axis (a car balanced on a narrow top tips off as a real one would). `reach = 0.08`: a point must have been at most
8 cm under the top before the step (coming down onto it, or resting on it), not pushed into the face.

Face or top: a point pressed into the face just under the top (deeper below the top than into the face) and not above the
top at the start of the step is the face's, not lifted onto the top: `if (depth > across && now.above < CAP_TOP) continue`.
Without it, the top of a tyre leaning on a barrier (a car on a banked road's low side, track 14) was lifted onto the barrier's
top and hung the car there: it could not drive or steer off.

### 9.2b What touching a wall costs (`HIT = { cost: 0.25, from: 1, scrape: 0.2 }`, car.ts `wallHit`)

After `pushOffWalls`, with `n` = the wall's push direction (normalised `wall.push`) and `into` = the speed the car came into
the wall with this step (`-velocityBefore · n`): the car's speed along the wall loses
`cost · max(0, into − from) + scrape · |wall.push| / MASS` m/s (capped at that speed), as an impulse at the centre of mass
(no turn). The wall's own drag where it touches stays `DRAG = 0.3` (more there spun a car pressed against a wall). Measured
on a straight (`wallcost`): a glancing hit costs about 3% at 3°, 7% at 6°, 16% at 10°, 25% at 15°, 50% at 25°; riding a
bend's outer wall costs about 75-165 km/h a second of contact, and is always slower than driving the bend clean.

### 9.3 driveOnTop (car off its wheels' rays, tyres on a wall top)

Called after `pushOffWalls` when `!grounded`:

```
if w.wall.tread <= 0: return
topUp  = normalize(w.wall.treadUp)
way    = q·(0,0,1) - topUp*(...·topUp);  level = |way|;  if level < 0.3: return;  way /= level
along  = v·way;  x = along
if accel > 0: x += accel * engineDrive(max(along, speedBefore)) * STEP
if brake > 0: x = x > 1 ? x - 70*brake*STEP : max(x - 26*brake*STEP, -22)
most  = GRIP * w.wall.tread / MASS
impulse way * clamp(x - along, -most, most) * MASS
```

No gearbox, coast, ABS, surfaces or drift here. A car resting on its tyres on a barrier drives off it.

### 9.4 End walls

The walls across the two ends of the road are Rapier scenery boxes (4.5). The analytic code ignores points past
`startWall`/`endWall`.

---

## 10. Safety rules

### 10.1 SUBSTEP

`SUBSTEP = { length: 0.3, most: 8 }`

```
pieces = w.scraping ? min(8, max(1, ceil(speedBefore*STEP / 0.3))) : 1
world.timestep = STEP/pieces; repeat pieces times: world.step(); world.timestep = STEP
w.scraping = bodyOnGround()        (after the step, for the next step)
```

Only while the car's **body** (not its wheels) was touching something after the previous step, i.e. from the step
after touch-down. All game impulses (vehicle, walls, drive) are applied once, before the pieces. Why: Rapier held a box
sliding fast over trimesh seams back at every seam (it covered a fraction of its travel each step while keeping its
speed), so the car and camera stalled on hard landings and then caught up. Substepping the touch-down step itself made
hard landings bounce, so it starts one step later. With `STEP = 1/60` two pieces start above 18 m/s (see section 15 on
the comment's "260 km/h").

### 10.2 keepEnergy

`KEEP_ENERGY = { spare: 2 }` (m²/s² per kg).

```
motionEnergy = ( |v|² + (Ix*ωx'² + Iy*ωy'² + Iz*ωz'²)/MASS ) / 2        ω' = q⁻¹·ω (car frame)
before step:  E0 = motionEnergy, h0 = chassis y
after step:   allowed = E0 + max(0, GRAVITY*(h0 - y)) + 2
              if E > allowed: k = sqrt(allowed/E); v *= k; ω *= k
```

A collision takes energy, never gives more: Rapier's solver pushed a car wedged between two things (fallen off a wall's
top into the gap before a stand, caught on a seam) apart at tens of m/s, out of nothing. Energy is measured with its own
scratch quaternion (see Pitfalls). `E0` is measured after all of the game's impulses for the step (vehicle, walls,
drive, `driveOnTop`) and just before the first piece of `world.step`; the check runs once, after the last piece. So it
limits only what Rapier's own step adds.

---

## 11. Race logic tied to physics

### 11.1 Checkpoints and finish (`crossLines`)

Called after **every physics step** with `from` = the car's `s` before the step and `start` = the step's start time on
the race clock:

```
skip unless phase is running and not finished
skip unless onRoad(body)                         (after the step)
through(line) = underGate(half(line), body.lat, body.y - ground(body.s, body.lat), CAR_TALL)
crossed(line) = from < line && body.s >= line && through(line)
crossTime     = start + STEP*(line - from)/max(body.s - from, 1e-6)
next checkpoint (in order) crossed → record at crossTime
all checkpoints done and finishS crossed → finish at crossTime
```

`CAR_TALL = 1.03` (highest `CAR_HULL` point). `underGate(half, lat, above, tall)`:

```
xo = half + 3;  t = 0.05*2*xo;  outer = xo / sin(60°);  yc = FOOT_H - outer*cos(60°)     FOOT_H = 1.5
inner = outer - t
underGate = |lat| < inner  &&  above + tall <= yc + sqrt(inner² - lat²)
```

(For `half = 11`: inner 14.766, yc -6.583, so 8.18 m clear at the centre.) Lines count only when the whole car passes
under the arch's band: not flying over it, not hitting it.

### 11.2 Pedals (`sim.ts`)

```
steer = clamp(keySteer + padStick, -1, 1)     (pad stick dead zone 0.12; pad buttons 14/15 also steer)
accel = max(keys, pad, touch); brake = max(keys, pad, touch)
signedSpeed = body.v · (sin yaw, 0, cos yaw)
Space held and (signedSpeed > 0.5 or !grounded): brake = 1        (Space brakes but never reverses; in the air it is the air brake)
pressed = brake > 0
if accel > 0 and (brake > 0 or Space held) and signedSpeed < BOTH_PEDALS: accel = 0       BOTH_PEDALS = 14 m/s
countdown: steer = accel = brake = 0
finished:  steer = accel = 0; brake = |(vx, vz)| > 2 ? 1 : 0
```

Below 50 km/h with both pedals, the brake wins (stopped, S reverses). Faster, both work together (a drift's brake with
the throttle on).

### 11.3 Keyboard steering ramp

`KEY_STEER = { on: 5, back: 10, grass: 2/3 }`, per rendered frame `dt`:

```
grass = body.grounded && !onRoad(body) ? 2/3 : 1
swing = (wanted != 0 && keySteer*wanted >= 0 ? 5*grass : 10) * dt
keySteer += clamp(wanted - keySteer, -swing, swing)
```

Full lock in 0.2 s (0.3 s on the grass), back to centre (or across) at twice the speed. A gamepad stick steers as far as
it is pushed, at once.

### 11.4 StepReport and `turbo()`

| Field | Meaning in the Rapier car |
|---|---|
| `speed` | `hypot(body.vx, body.vz)` (unrolled course, horizontal) |
| `rolling` | `body.vx*sin(yaw) + body.vz*cos(yaw)` (negative in reverse) |
| `landed`, `impact` | 8.3 |
| `wall` | touching: a real body contact (`contactDist < 0.005`) or `w.wall.touching` or `w.wall.onTop` |
| `crash` | if touching: `max(0, speedBefore - |v after|)` (3D), else 0 |
| `turbo` | the car just came onto a pad going its way (for the sound) |

`body.touching = touching` (used next step by `airborne` gating and the air brake release).

`turbo(body)` at the end of the step (state for the next step's push):

```
inTurbo = against = false
if body.grounded and onRoad(body):
    inTurbo = onTurbo(s, lat) || onRedTurbo(s, lat)         (|lat| < half - KERB, within a span)
    against = inTurbo && cos(wrap(body.yaw) - heading(s)) < 0
report.turbo = inTurbo && !against && !(body.inTurbo && !body.against)
body.inTurbo = inTurbo; body.against = against; body.surge = false
body.boost = inTurbo && !against ? 0.4 : max(0, body.boost - STEP)      (engine sound only; BOOST_RPM = 700 in engineModel.ts)
```

The game turns the report into sounds and camera jolts (thump when `landed` with `(impact - 8)/22`, or
`crash > 1.5` with `crash/50`; view jolt when `crash > 4`): visual/audio only.

### 11.5 Respawn

Enter / pad button 3 while running: `spawnBody` at the last checkpoint passed (or `startS`), then `placeCar` at rest
(7.17). Skid marks are lifted (not joined across the jump).

---

## 12. Skid marks (visual)

`SKID = { from: 1.5, angle: 0.09 (5°), full: 0.52 (30°), strain: 0.85, strained: 1.6 }`. Computed in `markSkids` right
after `updateVehicle` each step, rear wheels first (order 2, 3, 0, 1):

```
worked = clamp((w.strain - 0.85)/(1.6 - 0.85), 0, 1)
for each wheel in contact (else skid.on = false):
    axle = q·(-1,0,0), turned about car up by wheelSteering(i) for front wheels; roll dir = up × axle
    vP   = v + ω × (P - COM)
    slide = |vP·axle|; rolling = |vP·rollDir|; angle = atan2(slide, rolling)
    sliding = slide > 1.5 && angle > 0.09 ? min(1, (angle - 0.09)/(0.52 - 0.09)) : 0
    front and w.drift > 0.3 and rear > 0: sliding = max(sliding, rear*w.drift)
    rear wheel: rear = max(rear, sliding)
    strained = front ? 0 : worked
    on = sliding > 0 || strained > 0 || (slide > 1.5 && angle > 0.09)
    strength = max(sliding, strained); position = P; across = axle; grass = on the grass collider
darkest = max strength of marking tyres; every marking tyre gets strength = darkest
```

Drawing (`skidMarks.ts`): black, alpha `0.42 * (0.5 + 0.5*strength)` (21% to 42%), width `2*half*0.9` of the tyre, a
piece every 0.35 m of slide, broken if the tyre moved more than 4 m, 0.02 m above the surface, 3000 pieces ring buffer,
the tip drawn up to the drawn tyre every frame. Each spot of road is darkened only once (stencil: marks never stack up
toward black). Same black on grass.

---

## 13. Pitfalls found during tuning

Each line: the rule or constant, and the bug it prevents. Keep these when porting.

**Rapier contacts and meshes**

1. `EDGE = 0.02` rounding of the floor (and tyre hulls): a sharp box sliding fast over trimesh seams was held back at
   every seam (it went about half its way each step at 138 m/s in a bare Rapier test); the car and camera stalled on hard
   landings. Not a CCD problem; soft CCD was tried and was worse.
2. `SUBSTEP` (0.3 m pieces, up to 8) only while the body scrapes: same seam stall. Tried and rejected: carrying on
   position correction (rolled the car).
3. Substepping starts the step **after** touch-down: substepping the touch-down itself made hard landings bounce (a
   flip on track 14's pillar heads).
4. Wall caps removed from Rapier, handled analytically (9.2): sliding fast along a top where it rises into a banked turn,
   Rapier's seams acted as steps facing back down the road and flung the car up to 28 m. Not fixable with flags,
   shapes or substeps.
5. Wall faces cut into rows near the top (`FACE_ROWS`): one face from its foot metres down to the cap made needle
   triangles; Rapier, meeting one at the cap's edge, took its surface to point back up the road and flung the car.
6. Side faces analytic (9.1): on Rapier's meshes a 5° scrape at 400 km/h was suddenly spun at 10 rad/s and thrown
   across the road; on curves every seam held a scraping car to a third of its speed; at a wall ride's foot it juddered.
7. `numInternalPgsIterations = 2`: with 1, a car pressed hard along a wall sank centimetres into its face, caught on the
   seams and was held to a third of its speed.
8. Road faces continue below the road to the foot: a wall ending at the road surface left an edge that levered a car up
   the wall.
9. `ACROSS = 16` road pieces across: on twisted loops wide (quarter-road) pieces were creased and rocked the wheels.
10. Separate outline and floor colliders: one merged convex shape left a car on its roof rocking forever.
11. Outline 4 cm narrower than the wall line: it must never meet a wall face during scrapes (the analytic walls do that).
12. Floor friction 0 and Min combine: bottoming out takes weight, not speed.
13. Deck underside friction 0: a car squeezed under a low deck was held fast by grip; slick, the deck's slope pushes it
    out and it reverses away.
14. Bridge ramps solid until the deck clears `DECK_CLEAR`: the open wedge under a low deck let a car slide in under it.
15. End walls as solid boxes: their old mesh had no face across the road, so cars drove through.
16. Stand terraces as boxes side by side, not nested: a box top hidden inside the next caught a car sliding over the
    steps. Stand roofs and back walls solid.
17. Report touching only for `contactDist < 0.005`: Rapier keeps predicted contacts ahead of shapes about to meet (a
    moving car's floor over the road).

**Walls (analytic)**

18. `CORRECT = 0.1`: undoing deep penetration at once (a car rolling off a wall's top beside it, half a metre in) shot
    the car sideways at about 100 m/s into the stands.
19. Wall face chosen by the car's **centre** (`beyond`): read point by point, a car lying against a wall's outside had a
    corner pushed through to the road side and was flung back over the wall.
20. Face push along the road surface (normal minus its `roadUp` part): square to the upright face it pressed the car
    down into a bank's low side (loading its tyres, which drove it harder into the wall; sank 17 cm) and lifted it off
    the high side, over the wall.
21. Face push turns the car only about its up (`pushAt`, `massAt` yaw only): pressed along a wall it leaned the car off
    the road a little each step until one side's wheels were in the road and the other's in the wall (track 15).
22. keepUpright measured with the spin from **before** the walls push: the wall must not roll the car; the tyres may.
23. Two point heights on the sides (0.12 and 0.87): on banked turns the car leans while the walls stand upright; with one
    height its top went up to 35 cm into the wall on the low side.
24. `read()` "not square across" check: without it points on the grass round a bend were read against road they are not
    beside (invisible walls). Walls also stop at the end walls and do not rise with ramps.
25. Outside faces turned more down than sideways (loops, wall rides turned over) are left to Rapier: pushed along the
    ground there is nothing to push with; pushed square a car under them would be pressed into the grass.
26. `TOP.reach = 0.08`: at 0.3 cars climbed walls (face contacts were taken as top contacts).
27. Top push stops the speed into the top and undoes sinking at `firm = 0.3` per step, no bounce: pushed out at once with
    a bounce, a car landing half on a top rolled right over.
28. Top sinking correction once per step (round 0) and drag by `pressing` only: the lift out of sinking, fighting the
    anti-roll springs on a car half on a top, produced drag many times its weight and held it there at full throttle.
29. Tyre tread points in TOP_POINTS: tyres over a wall top stood 8-12 cm sunk into it (rays only see road and grass).
30. Treads roll along the top (no drag along their rolling direction) and `driveOnTop`: a car resting on a barrier on
    its tyres could not drive off.

**Car and suspension**

31. Planted measured by **spring squeeze**, not `wheelSuspensionForce` (reads about 3.3 m·g at rest, about 1 m·g pulling
    away).
32. `HOLD` fades to full hold from 25 m/s: at speed a car goes light over every crest and kerb and would trip and roll.
33. Max suspension force `MASS*GRAVITY*12`: Rapier's default cap held a far lighter car; hard landings (20 m/s falls)
    went through the springs.
34. `levelSuspension` only round loops: at 11 g fixed springs bottomed out and dragged the body (wheels drawn in the
    road); at the top of a slow loop they pushed the car off. Elsewhere a preload stores energy and a jolt (wall hit at
    top speed) would fling the car.
35. Tyre solids with lean-dependent cut and spring lengthening by `edge`: a car leaning over or on its side sank its tyre
    edges into the grass to the hubs and the springs threw it back up.
36. `WEIGHT_HIGH = 0.12` low and roll inertia ×4: with racing grip a higher weight tipped the car onto its side in every
    hard corner.
37. `roadNormal` from the plane of the four contact points: per-triangle normals jump from piece to piece and shook the
    anti-roll aim.
38. Anti-pitch only with more than one wheel down: one wheel cannot hold the car's pitch.
39. Downforce square to the airflow: along the car's up it drove a slightly nose-down car forward.
40. Drive and turbo along the ground under the wheels (`level > 0.3`): along the nose, a car tipped up (tail on a wall,
    half over a kerb) was driven up into the air.
41. Engine drive on the car's whole speed: sliding crooked must not gain drive.
42. Shared scratch quaternion: `motionEnergy` uses its own scratch quaternion; sharing the module's `quat` clobbered a
    value still in use elsewhere in the step. In the port, never share mutable temporaries between functions of one step.

**Steering, drift, air**

43. `ARCADE` 2..10 m/s: below it the car is the physics' alone; held by the steering, a car stood on its nose against a
    wall ride's barrier took over 6 s to topple (now under 1-2 s).
44. Front wheel angle not flipped in reverse: a flipped angle fought the arcade steering's own reverse turn.
45. `STEER_BACK = 12` ease: the steering snapping on and off with a scrape's contact shook the car.
46. `GRIP_EASE = 10`: letting go of the brakes in a turn made the turn freeze, then jump.
47. Drift fades out no faster than the car comes back into line (`aligned`, `inLine`): tyres biting with the tail still
    out snapped the path round to the nose.
48. Drift push stops at a wall (`walled`) and rubs: it pressed the car harder into the wall.
49. `airborne` only when not touching: lying on its roof or standing on its tail, the air brake froze the car each step
    and a car stood on its tail took 6 s to topple.
50. `DIVE.most = 0.2` (11°): 17° flipped the car on track 14's big jump.
51. Spawn at rest on a bank with roll = bank angle: level, its floor was in the road on the high side.
52. Loop velocity conversion done once (`turnOf`): converting twice made the speedometer read near 0 on the way up and
    down while the car kept its speed.

**Input**

53. `BOTH_PEDALS = 14`: the old rule "throttle wins when stopped" made a stopped car with both pedals creep forward until
    the brake caught it and hover at 2-6 km/h ("reverse stuck").

---

## 14. Reference results

The acceptance test. The scripts are in `tools/physics-tests/` (see its README); their full output for commit `e965c08`
is in `tools/physics-tests/baseline/`, which is the authority if it and this summary ever differ. A port reproduces the car when its own versions of these tests give these
numbers, or better, and the laps come within a few tenths of a second. Flagged runs are not all bugs: each script flags
anything worth a look, and the counts below are the accepted level.

**Laps** (flat-out test driver, `laps.mts`; times in seconds, top speed in km/h; `*` = see `baseline/laps.txt`):

| Track | Result | Track | Result |
|---|---|---|---|
| 1 | 19.5 s, top 535 | 9* | 37.0 s, top 527 |
| 2 | 21.5 s, top 623 | 10 | 38.7 s, top 548 |
| 3 | 22.7 s, top 549 | 11 | 38.7 s, top 504, 1 crash (59 km/h) |
| 4 | 31.7 s, top 475 | 12* | 39.3 s, top 535, 1 crash (62 km/h) |
| 5 | 32.5 s, top 477 | 13 | 51.0 s, top 528 |
| 6 | 38.0 s, top 463, 4 crashes (max 232 km/h) | 14 | DNF at s2577 of 5800 (flips there; other start offsets finish) |
| 7* | 33.2 s, top 562 | 15* | DNF at s5402 of 5406, 2 crashes, 1 flip (open item) |
| 8 | 35.7 s, top 523 | | |

These are the test driver's laps, not the champion times (those are set by `champion.mts` and live in `tracks.ts`).

The test driver is chaotic at 500 km/h: a 1 cm different start can change a lap (`laps_ev.mts` with `JIT`). Compare
over several start offsets.

**Collisions and landings:**

| Test | Accepted result |
|---|---|
| `wallhit` | 0 / 270 hits flagged |
| `curvehit` | 30 / 279 curve runs flagged |
| `presshit` | 0 / 372 |
| `gap` | 7 / 340 flagged; a touching car's sides run 1.7 cm off the wall (median), 4.6 cm (90%) |
| `rampside` | 0 / 276 pushed by an invisible wall; 257 fly over the barrier |
| `ends` | 0 / 540 end-wall runs through; 1 / 539 grass drives pushed by a wall that isn't there |
| `outside` | 0 / 270 |
| `loopalong` / `loopout` | 0 / 48, 0 / 256 |
| `gatehit` | 0 / 1008 |
| `landall2` | 7 / 450 landings flagged |
| `roam` | 0 / 600 flagged (271 runs hit something hard) |
| `online` | 0 / 350 wrong, 0 onRoad mismatches |
| `wrstart` | 0 speed reversals > 1 m/s; highest 0.05 m above the road |
| `land12` | 27 landings: 99 stalled steps, none rolled past 30°, no crash over 100 km/h (worst 75), mean slowest 378 km/h |
| `drifthug` | 31 / 352 drift runs flagged |
| `tyrecap` | 0 cm: no tyre sinks into a barrier top |
| `capland` | 25 / 32 wall-top landings flagged (this test flags any throw, roll or spin; see baseline for each) |
| `straddle` | half on a barrier (`off0.3`): drives off in most runs; fully beached (`off0.6`) on one side drives off, on the other it stands on its tail (stuck, as a real car would be) |
| `grassroll` | 3 / 32 tilted grass landings flagged; tyres sink at most a few cm while leaning |
| `tiltsteer` | 0 / 24: no steering effect on a car leaning past 45° |
| `turnrate` | a held turn at 300-540 km/h never tightens after settling (worst rise 0.0 °/s); e.g. 540 km/h full lock 45.8 → 44.6 °/s over 2 s |
| `wallcost` | glancing hits cost about 1-3% at 3°, 7% at 6°, 15-17% at 10°, 25% at 15°; riding a bend's outer wall is always slower than driving it clean (see baseline) |
| `revdrift` | 0 / 18: the car always reverses normally after a drift into a wall |
| `rampedge` | the car always lands on the grass outside the ramp, never inside it; some runs end under the bridge where it stands high on pillars (open there by design) |
| `scrape` | per track, speed (mean / end, km/h) and wall-touch share; see baseline |

---|---|
| `wallhit` | 0 / 270 hits flagged |
| `curvehit` | 33 / 279 curve runs flagged |
| `presshit` | 0 / 372 |
| `gap` | 0 / 340 flagged; a touching car's sides run 1.3 cm off the wall (median), 3.3 cm (90%) |
| `rampside` | 0 / 276 pushed by an invisible wall; 261 fly over the barrier |
| `ends` | 0 / 540 end-wall runs through; 1 / 539 grass drives pushed by a wall that isn't there |
| `outside` | 0 / 270 |
| `loopalong` / `loopout` | 0 / 48, 0 / 256 |
| `gatehit` | 0 / 1008 |
| `landall2` | 9 / 450 landings flagged |
| `roam` | 0 / 600 flagged (271 runs hit something hard) |
| `online` | 0 / 350 wrong, 0 onRoad mismatches |
| `wrstart` | 0 speed reversals > 1 m/s; highest 0.05 m above the road |
| `land12` | 27 landings: 96 stalled steps, none rolled past 30°, no crash over 100 km/h (worst 56), mean slowest 426 km/h |
| `drifthug` | 16 / 352 drift runs flagged |
| `tyrecap` | 0 cm: no tyre sinks into a barrier top |
| `capland` | 25 / 32 wall-top landings flagged (this test flags any throw, roll or spin; see baseline for each) |
| `straddle` | half on a barrier (`off0.3`): drives off in most runs, 13-100 km/h after 3 s; fully beached (`off0.6`) on one side drives off, on the other it stands on its tail (stuck, as a real car would be) |
| `grassroll` | 3 / 32 tilted grass landings flagged; tyres sink at most a few cm while leaning |
| `tiltsteer` | 0 / 24: no steering effect on a car leaning past 45° |
| `rampedge` | the car always lands on the grass outside the ramp, never inside it; 4 runs end under the bridge where it stands high on pillars (open there by design) |
| `scrape` | per track, speed (mean / end, km/h) and wall-touch share; see baseline |

---

## 15. Open items, and code/comment inconsistencies

No `TODO`/`FIXME` comments exist in the physics code. Open items from the commit history:

- Landings on wall tops at 250/327/434 km/h: 5 of 48 thrown more than 3 m (crashes into a stand's end at 434 km/h, or
  tipping off over the edge) (commit `bb6d0fc`; the stands have since been removed, floodlight masts remain).
- Landing stall on track 12's jump onto the wall ride reduced, not gone: 88 held-back steps over 27 landings (was 233)
  (commit `a3c28d5`).
- Track 15: the flat-out test driver clips the CP4 arch (s3630) after the 3 m Engine-Off jump at about 470 km/h.
- Track 8: the flat-out test driver sometimes tips over when its last jump lands half on the barrier.
- Crashes into a stand's end at about 434 km/h could deflect the car upward (energy-neutral, but looked odd). The stands
  are gone; the same can happen against any solid the analytic walls do not cover.
- Reported in play (2026-11-30): a car starting against a barrier in a corner and turning on the spot can push a tyre or
  its body into the barrier, and some fast hits still look wrong. Cause: the side walls are not solids for Rapier but the
  analytic point pushes of section 9, which test a fixed set of points (the parts between them are not tested) and ease
  a deep overlap out by at most `CORRECT` = 0.1 m a step. Not fixed in the web version; the Godot game builds the walls as
  solids instead (section 16).
- Undecided: lengthen the wall-ride twist from 110 m to 220 m. At 480 km/h the 110 m twist throws the car up toward the
  wall ride's top edge at about 5 g (real physics of that shape); 220 m rides clean in tests but changes the look.
- Wheels are fixed to the body in the drawn car; the tyre solids are cut while upright for that reason (5.5). Moving the
  drawn wheels and the tyre solids with the springs would let the tyres be full shapes all the time (suggested for the
  Godot port).

Inconsistencies found while writing this spec (decide which is intended):

1. `SUBSTEP` comment says "Slower than about 260 km/h, one piece anyway", but with `length = 0.3` and `STEP = 1/60` a
   second piece starts above 18 m/s (65 km/h). 260 km/h would match `length = 1.2`. The code (0.3) is what was tested.
2. Suspension rays sit at `x = ±0.92`; the tyre solids, tread points, side-wall points and skid mark positions use
   `CAR_WHEELS` tracks 0.88 (front) and 0.90 (rear).
3. `surfaceGrip` comment and `onNoGrip` doc say No-Grip spans "between the kerbs" / "kerb to kerb", but the code tests
   `|lat| <= half(s)` (wall to wall).
4. `track.ts` has two contradicting comments on `onTurbo` ("ten metres wide down the middle" and "the road's full width,
   between the kerbs"); the code is `|lat| < half(s) - KERB`.
5. Tyre comment says the tyres "meet the road and the grass only" and scenery comment says "no wheel stands on it", but
   the tyre group meets the ROAD group, which includes the scenery solids and the deck underside. The rays do not stand
   on them; the tyre solids do collide with them.
6. Stale comments about wall caps being in Rapier: `colliders.ts` header ("its face ... up to the top of its cap, the cap,
   and its outer face"), the end-wall comment in `trackMeshes` (no end-wall mesh is built there; they are scenery boxes),
   `walls.ts` header ("Rapier still has the walls for ... landing on a wall's top") and the face-loop comment ("Coming
   down onto the wall's top ... Rapier's mesh of the wall takes that"), and `BODY_SHAPE` ("meets ... the walls' tops").
   The code: caps are analytic only (9.2).
7. `ARCADE` comment says the wall's "cannot roll it" fades in with ARCADE; the code gates keepUpright on
   `speedBefore > ARCADE.from` (hard cut at 2 m/s) and scales it by `planted`, not by the ARCADE fade.
8. Rapier `wheelSuspensionForce` measured at about 3.3 m·g at rest (tuning notes) vs the ~1 m·g the controller's formula
   predicts; reason unclear in code (6.6). It sets the effective grip budget.
9. Determinism: ghosts are pose recordings, so the deterministic Rapier build is not what ghost playback relies on today
   (2.6).
10. `CarWorld` has a doubled doc comment (the world's and the tyre's), and the `shell` field's doc says "The car's
    body, and its turning inertia" (the inertia is a separate field). Cosmetic.
11. `DRIFT`'s comment does not mention `inLine` (0.035), which holds the nose while fading out (7.14).

---

## 16. Building it in Godot (AEROBOOST): the engine handles collisions, the car keeps its feel

Decided with the game's owner on 2026-11-30. This section overrides sections 1-15 wherever they say how *collisions* are
done; it does not change how the car *drives*.

### 16.1 The rule

- **The car's feel carries over unchanged**: every rule and number that makes the car drive the way it does (the list in
  16.3, "Feel"). These are the game's design, not workarounds.
- **Collisions are the physics engine's job.** The web version had to work around Rapier's thin triangle-mesh walls (the
  car caught on the seams between triangles and was flung), so it took the side walls and their tops away from Rapier and
  pushed the car off them with its own code, then added more rules to cover what that missed. Those are patches (16.3,
  "Patch"). In Godot, every wall, barrier top, end wall and scenery piece is a **solid with real volume**, the car collides
  with its **full shape**, and the patches start out **absent**.
- **A patch comes back only if a test proves it is needed**, and then it is written down here with the exact failure it
  fixes and the test that shows it. "Fewer rules" is the goal; "no rules at all" is not a promise.
- **Collisions must behave realistically**: a wall always stops the car, at any speed and angle, including a car turning
  on the spot against it; a hit gives back a little speed (a real barrier is not a trampoline); sliding along a wall loses
  speed by friction; a car hit hard enough may spin, lift or roll as a real car would. The *feel* of a wall hit (how much
  speed it costs) is tuned to the web numbers (16.5) with the engine's friction and bounce and the wall-hit cost rule
  (`HIT`, 9.2b), never with point pushes.

### 16.2 Engine and determinism

- **Rapier**, through the Godot Rapier add-on (appsinacup `godot-rapier-physics`), with its **cross-platform deterministic**
  build. Not Godot's Jolt: Godot's Jolt build is not cross-platform deterministic, and records are to be verified later by
  replaying the player's inputs on a server (2.6). Not Godot's `VehicleBody3D` (it cannot do the wheel model below).
- No car-to-car collisions, ever. Each player's car is simulated on its own machine; the server only replays a submitted
  record afterwards. So nothing needs to run in lock-step during a race.
- Fixed 60 Hz physics tick (`STEP`), the only clock the car uses. Nothing frame-rate-dependent may reach the car. In the web
  version the keyboard steering ramp (11.3) runs per rendered frame: in Godot it runs per physics step, so a replay of
  the inputs reproduces it.
- **Record inputs from the first release**: per step, the throttle, brake, steer (after the ramp) and any other control
  (respawn; boost when it exists), next to the pose ghost (2.6). Records set before input recording exists can never be
  verified.
- The car's own per-step maths must be deterministic across platforms too, not just Rapier: avoid platform maths
  libraries whose `sin`/`cos`/`exp`/`atan2` can differ between systems. The safest place for the car's step is next to
  Rapier in the same deterministic layer (Rust), with the rest of the game in GDScript. Decide in the prototype; verify
  by running the same input recording on macOS, Windows and Linux and comparing the final pose bit for bit.
- Wheels: the add-on does not expose Rapier's ray-cast vehicle controller, so the wheels and suspension are rebuilt to
  behave as section 6 describes (6.6 warns about the suspension force calibration).

### 16.3 Every rule: keep (feel), drop (patch), or re-check

**Feel: keep as written, same numbers.**

| Section | Rule |
|---|---|
| 2 | Units, axes, `STEP` 1/60 s, `GRAVITY` 32 m/s² |
| 3 | The track model, `s`/`lat`/`above`, `onRoad`, special sections |
| 5.1-5.3 | Mass, inertia, centre of mass, the car's outline shape |
| 6 | Wheels and suspension behaviour (rebuilt, see 16.2) |
| 7.1-7.17 | The driving model in its step order: gearbox, engine, brakes and ABS, air drag, downforce, grip budget, turbo pads, side grip and friction slip, drift scrub, the drift state machine (with the forward-only fade hold), front wheel angle, the turn about the car's up, surfaces (asphalt 1, grass 0.55, No-Grip 0.15), ice |
| 8.1-8.5 | Airborne vs touching, landing, planted (HOLD), anti-roll and anti-pitch |
| 8.6 | keepUpright (the arcade "the car stays on its wheels" help; feel, but re-check it is not hiding collision problems) |
| 8.7 | `LEANING`: grip, steering, anti-roll and keepUpright fade out as the car leans past 20-45° |
| 9.2b | `HIT`: what touching a wall costs (`cost 0.25`, `from 1`, `scrape 0.2`), applied at the centre of mass from the engine's contact with the wall instead of from `pushOffWalls` |
| 9.3 | driveOnTop: a car standing on its tyres on a barrier top can drive off it (re-check: with solid tops the tyres may stand on them directly) |
| 11 | Race logic: checkpoints and finish from either side in any order as the car's leading end reaches the arch middle, pedals, steering ramp (per physics step now), step report, respawn |
| 12 | Skid marks |

**Patch: do not build at first; bring back only if a test fails without it (16.1).**

| Section | Web workaround | Godot instead |
|---|---|---|
| 4.3 | Side wall faces as thin triangle meshes, caps left out | Each barrier as **solid convex pieces** (one box or convex hull per stretch, the face, the cap and the outer side together, slightly overlapping their neighbours, a few metres long on curves), matching the drawn barrier |
| 9 intro, 9.1 | `pushOffWalls`: point pushes on a fixed list of points down the car's sides, `ROUNDS`, `CORRECT` 0.1 m/step ease-out, push only turns the car about its up | The engine's contact between the car's full shape and the solid walls. `BOUNCE` 0.12 and `DRAG` 0.3 become the wall material's **restitution** and **friction**, tuned until the wall tests match (16.5) |
| 9.2 | Analytic wall tops: probe points over the car's hull, tyres and floor, `TOP` reach/firm | The solid barrier's top face |
| 9.4 | Analytic code skipping past the end walls | Nothing needed (end walls are solids already) |
| 10.1 | `SUBSTEP`: up to 8 shorter steps while the body slides (seam stalls on trimesh) | Rapier's continuous collision detection on the car, solver iterations, and smooth road geometry. Re-check with `land12` and `landall2` |
| 10.2 | `keepEnergy`: clamp energy a collision adds (Rapier pushing a wedged car out at tens of m/s) | Try without. If the engine ever adds energy, prefer fixing the geometry; keep the clamp only as a last-resort guard, documented |
| 5.4 | Floor as a rounded box (`EDGE` 0.02) so it slides over trimesh seams | Re-test with a plain box; the road stays a mesh (loops, banks), so this one may stay |
| 5.5 | Tyre solids cut while upright, because the drawn wheels do not move with the springs | Move the drawn wheels and the tyre solids with the suspension, so the tyres are full shapes all the time (open item, 15) |

**Engine settings, not rules.**

| Section | Note |
|---|---|
| 4.1 | Collision groups as listed |
| 4.2 | The road surface stays a triangle mesh (it cannot be convex: loops, banks, wall rides); use the add-on's internal-edge smoothing (the equivalent of `FIX_INTERNAL_EDGES`) |
| 4.4-4.6 | Deck underside, scenery solids and grass as described (they are solids already) |

### 16.4 Collision geometry

- Every solid the car can touch is a **closed volume**: boxes, convex hulls, capsules. Thin single-sided surfaces only for
  the drivable road (the wheels' rays and the car's floor meet it), never for walls.
- Barriers follow the road's rows (`roadRows`) so solid and drawn barrier match; pieces overlap a little so there is no gap
  or step between them. If seams between pieces ever catch a sliding car, merge longer straight runs into one piece.
- The car: its outline hull (5.3), floor (5.4) and four full tyre solids (5.5, moving with the suspension); continuous
  collision detection on.
- Loops and wall rides: their road is drivable mesh; their side barriers and deck undersides are solids like any other.

### 16.5 Tests: what "done" means

The web tests are the reference (section 14). In Godot each is rewritten against the same tracks and the same numbers:

- **Feel tests must match** the web numbers: `laps` (within a few tenths), `turnrate`, `wallcost`, `scrape`, `drifthug`,
  `revdrift`, `tiltsteer`, `wrstart`, `online`, the checkpoint and finish rules.
- **Collision tests must be at least as good**, judged by realism, not by copying patch behaviour: `wallhit`, `curvehit`,
  `presshit`, `gap` (nothing visibly inside a wall), `ends`, `outside`, `loopalong`, `loopout`, `gatehit`, `rampside`
  (no invisible walls), `landall2`, `land12`, `roam`, `tyrecap`, `capland`, `straddle`, `grassroll`, `rampedge`.
- **New tests** for what the web version gets wrong:
  - **Turn on the spot against a barrier**: start touching a wall (side, nose, tail, in a corner of a curve), full lock
    both ways, with gas, brake and reverse, on every track's straights and tightest curves. Nothing of the car may end
    up inside the barrier (body or tyres, measured on the solid shapes), at any step.
  - **High-speed hits**: head-on and 5-60° into barriers, end walls, arch feet, pillars and masts at 100, 300 and 480 km/h:
    never through, never launched into the air by the contact alone, speed loss in line with `wallcost`.
  - **Determinism**: one recorded input run per track replayed on macOS, Windows and Linux: identical final pose.
- First target: **track 15 ("Final Gauntlet")**, the first track built in Godot; it has every element (loop, banked turns,
  chicane, two No-Grip patches, Red Turbo into a tunnel and wall ride, Engine-Off with a jump, narrow bridge with a pier
  drop, last big jump).

### 16.6 Added in Godot only

**Boost** is a new feature of the Godot game, not of the web version. It is designed and tuned after track 15 passes the
tests above, so the port is checked against an unchanged car first. Its rules, numbers and tests are added to this
document when they are decided.
