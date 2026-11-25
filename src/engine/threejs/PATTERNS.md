# Optional gameplay patterns

Use only patterns that fit the approved design. They do not select a camera or
change the neutral starter. Keep runtime.ts, input.ts, dispose.ts and state.ts.
These helpers also work independently; game-specific rules stay in Game.tsx or
your own gameplay files.

## Camera-relative ground movement

Import `cameraRelativeDirection` from `./movement.ts`. Reuse one Vector3 per
mounted runtime. In the `update` option passed to `createThreeRuntime(element, { state, update })`:

```js
cameraRelativeDirection(runtime.input.axis(), runtime.camera, movement);
movement.multiplyScalar(speed * delta);
player.position.add(movement);
```

The camera's world orientation determines forward on XZ; an overhead camera uses
screen right to resolve forward. Diagonal input has the same speed as axial input.
Apply this after camera orientation changes. Use world-relative or flying movement
instead when the design calls for it. Parent transforms require world-space player
positions or conversion back to the parent's coordinates.

## Responsive movement, smooth facing

3D models should turn through intermediate orientations by default, rather than
snap between keyboard directions. Keep translation responsive; rotate the visual
model separately so turn smoothing does not add input lag or rotate collision
bounds. `dampHeading` from `./movement.ts` handles the shortest yaw arc, including
crossing -PI/PI. Its default response of 12 per second settles about 95% of a turn
in 0.25 seconds; tune it for the approved character and pace.

For a visual child group whose authored front is local -Z, retain `targetHeading`
outside the update callback, initialized to the visual's starting yaw:

```js
cameraRelativeDirection(runtime.input.axis(), runtime.camera, movement);
if (movement.lengthSq() > 1e-6) {
  targetHeading = Math.atan2(-movement.x, -movement.z);
}
visual.rotation.y = dampHeading(visual.rotation.y, targetHeading, delta);
movement.multiplyScalar(speed * delta); // Translation responds immediately.
// Apply the existing movement/collision step to player.position.
```

Adapt the heading for the model's front axis. This example assumes an unrotated
player parent; convert world facing into the visual's parent space otherwise.
For flying characters use a reused target Quaternion and slerp with
`1 - Math.exp(-response * delta)`, not a fixed per-frame fraction. Keep aiming and
movement independent for strafing games, and follow the approved vehicle steering
rules. Deliberately stepped/grid-based turns may snap. Preserve the last desired
facing when input stops. Reset current and target facing together, including any
lean/bob offsets, and let the runtime pause gate freeze the animation. Verify
quick direction changes, 180-degree reversals, angle wraparound and restart.

## Simple solids and triggers

Import `moveAgainstBoxes` and `overlapsBounds` from `./collision.ts`.
Use world-space Box3 bounds and a Vector3 of the player's half extents. Replace the
position add above with:

```js
moveAgainstBoxes(player.position, movement, halfSize, solidBounds);
playerBounds.min.copy(player.position).sub(halfSize);
playerBounds.max.copy(player.position).add(halfSize);
if (overlapsBounds(playerBounds, hazardBounds)) round.finish("lost");
```

Solids sweep the whole XZ move to prevent crossing thin walls or finite corners and
allow sliding along them. Spawn outside solids. Recalculate bounds when world objects
move. This supports axis-aligned ground bodies; rotated meshes need conservative
boxes. It has no gravity, restitution or rigid-body solver. Trigger overlaps check
the current position; for fast motion or thin triggers, add a game-specific swept
check or substeps. Contact counts as overlap, so a trigger at a solid boundary fires.

## Round transitions, objectives and results

Import `createRound` and `createObjective` from `./round.ts`. Build fresh world
facts with a factory, once per mount:

```js
const pickupIds = ["north", "east", "west"];
const round = createRound(() => ({
  pickups: createObjective(pickupIds),
  health: 3,
  elapsed: 0,
  velocity: new THREE.Vector3(),
}));
```

Start is `ready -> playing`; finish accepts `playing -> won/lost`, the status both engines
publish. The first result wins, preventing a late objective from replacing a loss in the same update.
Only update movement, hazards, timers and objectives while `round.state.status ===
"playing"`. Read `round.state` each update, not a state captured before reset.
For pickups, guard status again after hazards, then use
`round.state.pickups.collect(id)` to hide that pickup and publish the new count
only when it returns true. Unknown and already-collected IDs do nothing.
`pickups.complete` can win immediately or unlock an exit trigger, according to
the approved design. A game with no collectibles need not use createObjective.

Publish compact discrete HUD facts with the existing store:

```js
function publish() {
  hud.update({ status: round.state.status, collected: round.state.pickups.collected });
}
function start() {
  if (round.start()) { runtime.input.focus(); publish(); }
}
```

Buttons call start/reset; they never create another runtime. When calling finish,
publish only if it returned true. Add progression as local game rules when requested;
pausing always goes through `src/gameix/pause.ts`; there is no configurable transition graph.

## World progress, event feedback and secondary motion

Make objective changes visible in the world: hide a collected item, fill a socket,
raise a flag or illuminate the destination. Choose a cue consistent with the
approved art; do not rely only on a counter or color. An activated destination
still follows the approved win condition (for example, return home).

`createVisualFeedback` from `./feedback.ts` provides one reusable scale pulse and
movement-driven bob per visual child. It owns only that child's local Y and scale;
it never changes smooth facing, physics or the player's world position. Create it
once per mount after setting the model's rest pose. Its update returns a fading
0–1 pulse strength for optional material feedback. Retriggering restarts the same
envelope without queuing effects. Use a separate child for other Y/scale animation.

For example, with game-owned player/goal visuals, a dedicated player material,
an authored goal marker and colors selected from the approved palette:

```js
const collectCue = createVisualFeedback(playerVisual);
const hitCue = createVisualFeedback(hitVisual, { pop: 0, bob: 0 });
const goalCue = createVisualFeedback(goalVisual, { pop: 0.1, bob: 0 });
const restEmissive = playerMaterial.emissive.clone();
const restIntensity = playerMaterial.emissiveIntensity;
const hitColor = new THREE.Color(damageColor);

function collect(id) {
  if (round.state.status !== "playing" || !round.state.pickups.collect(id)) return;
  pickupById.get(id).visible = false;
  collectCue.pulse();
  if (round.state.pickups.complete) {
    goalMarker.visible = true; // Authored shape/flag/light surface: an additional cue beyond color.
    goalCue.pulse();
  }
  publish();
}
function updateFeedback(delta, movementAmount) {
  collectCue.update(delta, movementAmount); // 0 while idle; normalized speed while moving.
  const hit = hitCue.update(delta);
  playerMaterial.emissive.copy(restEmissive).lerp(hitColor, hit);
  playerMaterial.emissiveIntensity = restIntensity + hit * 0.6;
  goalCue.update(delta);
}
function resetFeedback() {
  collectCue.reset(); hitCue.reset(); goalCue.reset();
  goalMarker.visible = false;
  playerMaterial.emissive.copy(restEmissive);
  playerMaterial.emissiveIntensity = restIntensity;
}
```

Call `hitCue.pulse()` only on accepted damage, not every overlapping frame. Pair
it with the game's health change and invulnerability rules. Call `goalCue.pulse()`
once on a successful `round.finish("won")`; a loss should have its own readable
pose or brief reaction and results. Run `updateFeedback` inside the runtime's
update even after a terminal result so its short envelope can finish, with movement
amount zero. Gate gameplay separately. Studio pause freezes both. Call resetFeedback
in every restart path; no effect should survive as stale color, scale or height.
If hazards restart instantly, put a brief impact cue at the contact point that is
independent of the reset player, or show a concise retry cue; do not silently teleport.

The bob is a modest walking example, not universal animation. For a van, set bob
to zero and rotate reused wheel meshes by distance travelled / wheel radius.
Animate collectibles gently around their authored rest height; never accumulate
offsets with `position.y += sin(...)`. Prefer one or two relevant cues, not constant
motion on all scenery. Share geometry/materials where safe, but use a dedicated
material for an object's damage flash so other objects do not flash with it.

## Complete restart

Use the same reset path for ready, won, lost and an in-play restart:

```js
function reset() {
  round.reset();
  runtime.input.clear();
  player.position.copy(spawn);
  player.rotation.copy(spawnRotation);
  for (const pickup of pickups) pickup.mesh.visible = true;
  for (const hazard of hazards) hazard.reset();
  resetCamera(); // Restore the approved camera and any follow target.
  hud.replace({ status: "ready", objective: "Collect every crystal", collected: 0, health: round.state.health });
}
```

Reset all game-owned facts: velocity, health, score, elapsed time, cooldowns,
invulnerability, triggers, enemies, pickup visibility and camera targets. Cancel
pending game timers/tweens and audio as part of this same path; prefer delta-driven
timers in round state. Register final cleanup with runtime.onDispose. Factories
create fresh Sets, arrays and vectors; never return a shared initial object. Reset reuses existing
meshes, renderer, loop and input. Returning to ready means the player starts again;
call start explicitly after reset only if the approved game restarts immediately.

Independently play start, blocked movement, losing to a hazard, winning the objective, and
restart from both results and during play. Verify every object and counter returns,
held keys do not move the ready player, and resize/reload/project switching retain
one working canvas without errors.
