# AEROBOOST: start plan

Everything decided so far for **AEROBOOST**, the desktop game built in Godot from this web version. Read this first, then
`docs/physics-spec.md` (section 16 before the rest) and `docs/design-palette.md`. Nothing has been built yet; work
starts when the owner says go.

---

## 1. Decisions

| Topic | Decision |
|---|---|
| What it is | A **new game**, built in Godot 4 from this web version. The web version stays as it is and is not developed further. |
| Name | **AEROBOOST** (chosen 2026-11-30). |
| Repository | A **new private** GitHub repository, `aeroboost`. Nothing is moved or renamed in this web repository. |
| Mentions | The new repository must not mention the platforms this web version was first built and hosted on. Only this game, its own tools and its own services. |
| Platforms | **Desktop only**: Windows and macOS first, Steam later. Never the web. |
| Engine | Godot 4 (4.7.2 is installed at `/Applications/Godot.app`), Forward+ renderer. |
| Physics | Rapier through the Godot Rapier add-on, cross-platform deterministic build; collisions done by the engine with solid shapes; the car's feel rules kept. See `physics-spec.md` section 16. |
| Anti-cheat | Later: the server replays a record's inputs and accepts it only if it reaches the same time. Inputs are recorded from the first release. |
| Car-to-car collisions | Never. Each player's car runs on its own machine. |
| Ghosts | Pose recordings (as the web version, 20 per second) plus the per-step input recording. |
| Multiplayer | Multiplayer-first game: accounts, per-account settings and car styling, records, rooms. |
| Backend | Not built yet. Recommended: self-hosted Nakama (open source, official Godot 4 client) on a server, ghosts in object storage. Decide when that stage starts. |
| Who builds | Claude writes and tests everything. The owner designs (Figma, Blender) and may tweak visuals in the Godot editor. |

---

## 2. What the owner wants that the web version does not have

1. **Menus redesigned completely**: designed by the owner in Figma (see 5), then built in Godot's UI.
2. **The car shown in the menus with a camera moving around it in 3D**, replacing the web version's stage scene.
3. **Boost**: a new physics feature, designed and tuned only after the port passes its tests (physics-spec 16.6).
4. **The owner's own car model** from Blender (imported as `.glb`).
5. **Better graphics**: sky, clouds, reflections and more 3D objects in the world.

Not in this list, so kept as in the web version: the tracks, the driving feel, the race rules, the palette.

---

## 3. Order of work

1. **Set up**: the new private repository, the Godot project, the Rapier add-on, the folder layout and a git habit for
   owner edits vs Claude edits (owner edits in the editor are committed separately and never overwritten).
2. **Track 15 ("Final Gauntlet") prototype**, in stages, each checked before the next:
   1. Road only: the track shape, side strips, markings and palette; the car on the straights and banked turns.
   2. The hard pieces: the loop, the tunnel and wall ride, the bridge and its drop, the jumps.
   3. Surfaces and zones: ice, turbo, Engine-Off, checkpoints and finish.
   4. The look: night sky, floodlights and lighting, compared side by side with the web version (4.3).
   5. **Go / no-go**: track 15 passes the physics tests (physics-spec 16.5), including the determinism check.
3. **The other 14 tracks** (the same pieces in other arrangements), all passing the tests.
4. **Menus** from the owner's Figma design, with the orbiting car camera.
5. **The owner's car model**, whenever it is ready (it does not depend on the steps above).
6. **Boost.**
7. **Graphics pass**: sky, clouds, reflections, world objects.
8. **Accounts, records, ghosts and multiplayer** on the chosen backend; then record verification by input replay.
9. **Medal times** re-set with the champion-time driver once the physics is final.

---

## 4. What carries over, and how

### 4.1 Bring into the new repository

| From here | Use there |
|---|---|
| `docs/physics-spec.md` | The physics blueprint and acceptance test |
| `tools/physics-tests/` and its `baseline/` | The reference results; the tests are rewritten for Godot against the same numbers |
| `docs/design-palette.md` | The palette, exact values |
| `src/engine/threejs/game/tracks.ts` | The 15 tracks' data (segments, sections, zones, medal times), exported to a plain data file |
| `src/engine/threejs/game/track.ts`, `roadRows.ts`, `trackSmooth.ts` | The track builder's maths, translated |
| This file | The plan |

The code itself is translated, not imported: Godot cannot run the web code. Rapier is the same engine on both sides.

### 4.2 The track look, exactly

All sizes in metres, colours from the palette. The source files hold the full detail.

| Element | Spec | Source |
|---|---|---|
| Road surface | Road `#21242C`, with the fine lines: ribs 0.07 m apart running along the road (a cosine across), Road Lines `#2A2C30` at 15% in each groove; faint relief; the lines fade to their average before a pixel covers half a rib | `asphalt.ts`, `fineLines.ts` |
| Side strips | 1.5 m wide each side, solid Default; red where the engine is off; the turbo pad colour (Default) along a pad; the same fine lines as light shading (0.8-1.0) | `trackMeshes.ts`, `roadPaint.ts` |
| Strip edge lines | 0.12 m, on the strip's inner edge, Road Marking `#D5D7DD` | `trackMeshes.ts` |
| Centre dashes | 0.36 m wide, 8 m in every 16 m, Road Marking; red in Engine-Off zones; they stop short of every block with markings of its own | `dashes.ts` |
| Start and finish lines | 2 m deep across the lane, Road Marking; start at `startS + 6`, finish at `finishS` | `trackMeshes.ts` |
| Engine-Off lines | 0.3 m, white, where the power cuts and where it returns | `trackMeshes.ts` |
| Turbo pads | Kerb to kerb, solid Default, chevrons in Default Bright (a row of two double chevrons every 10 m, tips forward), the fine lines as shading, lit exactly like the road | `turboPads.ts` |
| No-Grip ice | Kerb to kerb, Light Teal, glossy; an 8 m tile of frost, faint skate scratches, specks and fine grain; soft diagonal waves of Teal and Deeper Teal repeating every 20 m; each end fades from and into the road over 20 m | `iceTexture.ts` |
| Ramps | Brushed black metal surface; white side strips, a white band before the lip, a thin black strip at the lip, a thin white entry line | `trackMeshes.ts`, `rampMetal.ts` |
| Arches and hoops | Start arch Secondary with Deeper Teal word and arrows; half-hoops glowing Secondary; cleared checkpoints Default; bridge pier collars Default | `gates.ts`, `structures.ts`, `scenery.ts` |
| Personal-best ghost | Road Marking at 20% | `car.ts` (`createGhostMaterials`) |

### 4.3 Keeping it faithful

The same hex value can look different under Godot's lighting. For each track, take screenshots from the same camera
spots in the web version and in Godot, compare them side by side, and tune the **lighting** until they read the same.
The palette is the source of truth: adjust the lighting, never the colours.

---

## 5. Design files

| What | Where |
|---|---|
| Menu screens and palette | Figma file "SPEEDMANIA Menus" (owner's Wix drafts): `https://www.figma.com/design/tdrfQVJzg4tCMNyBoNSkYm`. Six screens captured from this version (main menu, Campaign, Style, Settings, race screen, pause) and the palette as variables. The owner redesigns there; the Godot menus are built from the redesign. Not captured: the finish screen and the online screens. |
| Menu redesign file | Figma file "AEROBOOST Menus Redesign (1920×1080)": `https://www.figma.com/design/LqQXlezlLArZedjB2UuLaU`. Page "0 · Redesign guide" (hand-off checklist, states board, palette); page "1 · Current screens" (seven screens at 1920×1080: main menu, Campaign, Style, Settings, race screen, pause and Multiplayer, with the live-3D areas marked and a notes card above each, plus empty frames for finish/results, countdown, loading, sign-in/account, records). This is the file the owner redesigns and hands back. |
| Car model | The owner, in Blender, starting from the current car exported as `AEROBOOST car (current).glb` (in the owner's "Claude Projects" folder: real size in metres, +Y up, front toward +Z, wheels named by corner, materials named by part, no textures). The finished model comes back as `.glb`. |

---

## 6. How the Godot project is built

- **Nodes by default**, so everything visible can be tweaked in the Godot editor. **MultiMesh** for things repeated in
  large numbers (lights, posts, decor), in chunks so off-screen parts are skipped. Godot's low-level RenderingServer only
  where the profiler proves a hot spot, and never for anything the owner wants to edit.
- **Reusable scenes** for every track piece (arch, turbo pad, ramp, block, hoop, mast), editable in the editor.
- **glTF / Blender imports** for the car and decor; Godot particles, shaders and animation for effects.
- **A track editor tool inside the Godot editor**, planned early, because it decides how tracks are stored.
- **Testing**: headless test drivers for the physics tests, and Godot's Movie Maker mode to record clips for visual
  checks.
