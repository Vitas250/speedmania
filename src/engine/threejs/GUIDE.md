# Three.js foundations

Use Three.js 0.184.0. Gameix has already activated `src/engine/threejs/`.
Keep the active `Game.tsx`, `runtime.ts`, `input.ts`, `dispose.ts`, `state.ts`, and React `Hud.tsx`.
Extend the game through these foundations; do not rebuild the renderer, resize observer or input system.

Read `VISUALS.md` before implementation; it is this engine's visual baseline. Keep the first playable small: it needs no
extra game mechanics, elaborate effects or generated art.

- In a React effect call `createThreeRuntime(host, {state, camera?, update(delta, runtime), onResize?})` and return `() => runtime.dispose()` as the cleanup callback.
  It owns one canvas, renderer animation loop, focus-scoped keyboard input, container resize and teardown.
  Movement uses seconds (`delta`, capped at 0.05), not frames. Perspective and orthographic cameras resize.
- Smooth visible character turns by default while keeping movement responsive. Use delta-based shortest-path
  angle damping or quaternion slerp; preserve independent aim and the approved controls. See PATTERNS.md.
- Show progress in world objects as well as HUD counters. Give relevant collection, damage and outcomes
  distinct brief feedback, and use purposeful secondary motion. PATTERNS.md includes a bounded,
  resettable feedback example; effects stay in the runtime update, not React state or extra timers. Verify these responses during active play, including restart.
- Use `runtime.input.axis()` or `.down`; focus with `.focus()` when starting. Blur and hidden tabs clear held keys.
  Do not bind window listeners in gameplay or let movement keys steal typing in HUD controls.
- Add owned objects to `runtime.scene`. Register removed objects' geometry, material and textures with `runtime.own(resource)`.
  Register extra subscriptions/timers with `runtime.onDispose(cleanup)`. Do not share disposable resources between mounted runtimes.
- Create one `createHudState({ status, objective, ...facts })` per mount and pass it to `createThreeRuntime` as `state`; `.update(patch)` publishes discrete facts and `.replace(freshState)` resets them.
  `status` is the `GameStatus` both engines publish: `ready`, `playing`, `won` or `lost` (`loading` before play is possible).
  Render screen-space counters, objectives, menus and results in the React HUD inside this game's React tree.
  Only interactive controls get `pointer-events: auto`. Never publish positions or rotations every frame.
- Pause through the Gameix-owned `src/gameix/pause.ts`. While paused the runtime keeps rendering but skips `update`, and clears held keys; while Studio shows another branch tab it stops rendering too.
  Anything outside `update` (HUD countdowns, `setTimeout`/`setInterval`, HTML audio) registers `registerPause({ pause, resume })` and passes the returned cleanup to `runtime.onDispose`.
  These handlers only freeze and unfreeze; they never show or hide UI. A pause menu, if the game has one, calls `pauseGame("player")` / `resumeGame("player")` and draws itself.
- The runtime installs `GameVerification` as `window.__gameix.verification` on the dev server (see "Checking the running game" in GAMEIX.md); it reports the HUD store, and `press` focuses the host first.
  Add the game's facts and shortcuts as methods of `GameVerification` in `game-verification.ts` (`this.runtime` is the full runtime; for anything else a shortcut needs, declare a field on `GameVerification`, such as `round?: ReturnType<typeof createRound>` with `import type { createRound } from "./round.ts"`, and set it from `Game.tsx` with `if (runtime.verification) runtime.verification.round = round;`; `runtime.verification` is undefined in published builds), never in the Gameix-owned `src/gameix/*verification*.ts` files, and do not add window globals.
- Restart resets gameplay state and HUD facts. It does not create another renderer, input registration or loop.
  Keep camera and world rules from the approved design; the neutral cube is only an initialization example.
- Read `PATTERNS.md` when the approved game needs camera-relative ground movement, simple solids/triggers,
  round transitions, objectives or complete restart. Optional `movement.ts`, `collision.ts` and `round.ts`
  compose with the existing runtime; use only what the game needs and preserve the approved camera.
- Independently check start, input, objective, resize, restart, reload and remount cleanup.
