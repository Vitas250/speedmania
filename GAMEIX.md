# Gameix shared workspace

Standalone Phaser workspaces that retain `src/main.ts` are already initialized.
Their entry imports `src/game.ts`, with scenes in `src/scenes/`; implement those
files without activation. Apply the Phaser guide
`src/templates/phaser/GUIDE.md` to that layout, mapping its active engine game/scenes
paths to `src/game.ts` and `src/scenes/`. Its helpers, such as `character-states.ts`
and `gestures.ts`, stay in `src/templates/phaser/`; import them from there. The activation workflow below applies to
Base44 apps, which do not have the standalone entry.

This is one neutral Base44 template. Gameix provisions it while the design is being reviewed.
Only Gameix approval may activate an engine; Gameix runs `node scripts/activate-engine.mjs phaser` or `three`.
Do not edit the engine marker or unpack starters yourself. Activation selects one starter into
`src/engine/`, removes unused starter payloads, and refuses to overwrite an activated game.
After activation, read `src/engine/<selected-folder>/GUIDE.md` (phaser or threejs) and the docs it points to; ignore other starters.

Follow the approved design. Keep game rules outside `src/gameix/`; preserve its editor bridge and `src/gameix/*verification*.ts`.
React owns screen-space UI; the active runtime owns world state. Publish discrete HUD snapshots,
not positions every frame. Clean up input, resources, subscriptions, and rendering on unmount.
Keep the game responsive to its container and playable inside the authenticated Base preview.
Let the playfield fill its container edge-to-edge; do not inset it in a decorative frame.
React HUD ownership is a rendering boundary, not a requirement to add UI. During active
play use compact essential status at the edges and contextual interaction prompts.
Keep the aiming, movement and interaction area clear. Put full controls and detailed
objectives in help/pause screens. Tutorial and radio captions should be brief and
dismissible rather than persistent cards. Avoid duplicate desktop keyboard/button bars;
keep necessary touch controls usable on mobile. An empty HUD is valid.
Every game pauses through `src/gameix/pause.ts`, as the active starter guide describes. Studio
pauses the game there while the user edits, so pausing must freeze movement, timers and
sound whether or not the game has a pause menu. Keep the runtime's pause wiring in `runtime.ts`.

## Checking the running game

On the dev server (the Base44 preview, Studio and `npm run dev`) the page exposes `window.__gameix.verification`
from load; published builds leave it and the game's shortcuts out. Each mounted game replaces it, and a replaced
one throws "read window.__gameix.verification again", so read it afresh in each call, for example
`const v = () => window.__gameix.verification`. Until a game starts it is an idle API whose `getState().engine` is
`null`, so wait for it before checking: `await v().waitFor(() => v().getState().engine, { timeoutMs: 8000 })`.
Check the game through it instead of reading `src/gameix/editor`, writing polling loops, dispatching synthetic
events or adding window globals.

- `getState()` returns the game's facts (the HUD state, whose `status` is `loading`, `ready`, `playing`, `won`
  or `lost` in both engines, and whatever the game adds) plus `engine`, `paused`,
  `methods` (the game's shortcuts) and, in Phaser, `scenes` (`{ key, status }` for running and paused scenes).
  A failing reader adds `stateError` and keeps the other facts.
- `waitFor(predicate, { timeoutMs = 5000, intervalMs = 50 })` polls a sync or async predicate until it
  returns a truthy value. It never rejects: it resolves `{ ok: true, value, elapsedMs }` or
  `{ ok: false, elapsedMs, error?, state }`. Timeouts are capped at 15 seconds.
- `press(keys, { holdMs = 100 })` focuses the game, holds one key or several, then releases them. Keys are
  `KeyboardEvent.code` names such as `ArrowLeft`, `KeyW`, `Space`, `Enter`, `Escape` and `Digit1`, or single
  characters. Unknown names reject.
- `tap({ x?, y?, holdMs = 50 })` taps the canvas at game coordinates in Phaser, CSS pixels from the canvas's
  top left in Three.js, or its center without coordinates.
- In Phaser, `getScene(key)` returns the scene with that key, or `null`.

The game adds its own facts and shortcuts in the `GameVerification` class in `game-verification.ts`, next to
`runtime.ts`, which installs it; never edit the Gameix-owned `src/gameix/*verification*.ts` files.
Override `gameState()` to return the game's facts; it runs only when called, so it may report positions without
publishing them every frame. Add a method to `GameVerification` itself for each state a check must reach: jumps
such as `win()`, `lose()` and `nextLevel()`, and, only when a criterion needs one, rule toggles such as
`setInvincible(on)` or `freezeTimer(on)`. In Phaser, look scenes up when a method runs, for example
`this.getScene<PlayScene>("Play")?.win()`, so restarts need no bookkeeping. Keep helpers `#private` so `methods`
lists only shortcuts, and do not reuse the names above.

Base44 stops a preview script after 30 seconds, so keep each check under 20 seconds, for example:

```js
const v = () => window.__gameix.verification;
await v().waitFor(() => v().getState().engine, { timeoutMs: 8000 });
const before = v().getState();
await v().press("ArrowRight", { holdMs: 500 });
const moved = await v().waitFor(() => v().getState().playerX > before.playerX, { timeoutMs: 2000 });
v().win();
const won = await v().waitFor(() => v().getState().status === "won", { timeoutMs: 3000 });
return { before, moved, won };
```
