# Three.js visual baseline

Apply this from the first playable onward, including short requests. Follow the approved
art direction and camera. It needs no additional renderer, physics or
postprocessing package.

## Actual models with distinctive silhouettes

Use the completed current design images listed in the approved build prompt as
the modeling references. Inspect their pixels with `view_game_image` using each
exact asset ID before writing the corresponding model. Reuse these images;
the first build does not need a second reference-generation step. Preserve the
recognizable silhouette, proportions, major parts, palette and material character
in real 3D geometry, and carry over the distinctive secondary forms, construction
details and material boundaries that give each subject its identity. Let
environment references guide world composition and lighting.
Images in asset history may be superseded and do not establish approval.
If an image is unavailable, work from its brief and report the image comparison
as `not_checked` instead of claiming a visual match.

Before building the rest of the game, establish the primary subject in its reusable
model factory and compare an enlarged three-quarter render with the reference.
Identify the main contour, length/width/height ratios, major part placement, surface
continuity and distinguishing features. Correct these before adding decoration;
matching colors and adding armor plates cannot repair a different silhouette.

Build characters and props as named game-local factories returning THREE.Group
objects. For streamlined or organic subjects, loft cross-sections along the main
axis with smoothly varying width and height, connected surfaces and appropriate
vertex normals. Use shaped, swept or bevelled geometry for flowing appendages and
inset surfaces. Compose boxes, spheres, cylinders, cones, capsules and toruses where
they match the intended form; do not flatten a rounded body into stacked plates.
A tree has a trunk and crown, a rover has a body and wheels, a
lantern has a casing and handle. Choose forms that fit this game's design.
Vary scale, rotation and material intentionally. An unadorned cube is a starter,
unless the approved game calls for that abstract form. Keep the initial gameplay scope small,
but give its key player, goal and hazards distinct three-dimensional identities.
Avoid flat sprites, image planes or billboards as stand-ins for 3D subjects. Supplied real models may be loaded;
never invent model/texture URLs or depend on unavailable assets.

Keep proportions and collision bounds consistent. Size details to remain visible
at the gameplay camera distance. Reuse geometry/materials within one runtime when
appropriate.

## Generated 3D assets

For detailed subjects, use `generate_game_3d_model` with the approved image assetId.
Choose `faceLimit` for camera distance, visible instance count and target devices
(1k–100k, default 30k). Poll `get_game_generation_job` until complete and load the
returned GLB URL through GLTFLoader. Keep code-defined geometry for simple shapes,
terrain and placeholders. These assets are static meshes; do not assume rigging,
animation clips or separate semantic parts.

Inspect and normalize the model's scale, pivot and forward axis. Use intentional
lighting and materials, reuse loaded geometry for repeated units and use simple
collision shapes rather than triangle-mesh collisions. Check the model both close
up and at gameplay distance; use LODs where needed and dispose owned resources.

## Fidelity and performance

Reference fidelity sets the visible geometry requirements. Preserve silhouette,
curvature, proportions and defining construction details. A small gameplay scope
is not a low-detail modeling requirement. Do not impose a blanket low-poly style,
triangle cap or primitives-only rule unless the approved design requests it.
Use enough shaped geometry and segments to reproduce visible curves without faceting.
Optimize repeated geometry/materials, draw calls, hidden surfaces and distant objects
first. Simplify a visible subject only for a measured performance problem; compare
before/after renders at the gameplay camera and preserve its defining forms.

## Palette, materials, light and depth

Choose a coherent palette from the approved direction: a ground/world family,
recognizable player accent, and distinct goal/hazard treatments. Shapes and contrast
must also communicate roles. Keep large surfaces at useful mid-tones unless the
design requests a dark setting; near-black everywhere loses depth.

Use a motivated key light aimed at the play area: a sun-like DirectionalLight for
an outdoor scene, or a localized PointLight/SpotLight when that fits the space.
Add a gentle HemisphereLight as sky/ground fill to reveal shadowed faces. Fill is
not the main light; excessive ambient light flattens the scene. If a scene is too
dark, first inspect key-light position/intensity and material colors, rather than
raising exposure indiscriminately. Keep MeshStandardMaterial metalness low when
there is no environment to reflect. Choose roughness intentionally.

Where shadows help ground the subjects, enable runtime.renderer.shadowMap.enabled,
set castShadow on the key light and important meshes, and receiveShadow on the
ground. Fit the directional light's shadow camera to the play area; all three
flags and coverage are required. Use a modest shadow map and avoid casting every
decorative object's shadow. Inspect the result before claiming shadows work.

The neutral Game.tsx demonstrates a key light, hemisphere fill, a shadow-casting
subject and a receiving slab with visible thickness. Its small 512px shadow map
and fitted camera are for that tiny example only. Replace its forms, colors and
light placement with the approved world; fit shadow coverage to that world's
bounds. Ground contact, side faces and overlapping forms should establish depth
without obscuring the player. Prefer one shadow-casting key; start local accent
lights without shadows and add them only where they clarify a landmark or event.
Use material emissive/color changes, with a shape cue (see PATTERNS.md), for goal activation before adding more lights.

Match scene.background to the world's mood. For scenes with distance, fog can add
depth and hide the far clip. Start its band beyond the active playfield at the
normal camera distance, so it does not obscure the gameplay. Prefer self-contained
lighting and materials for this slice; elaborate effects are unnecessary.

## Camera composition and resize

Keep the approved camera type, angle, movement and gameplay visibility. Tune
orthographic span or perspective distance to the relevant world bounds so the
action is prominent. Keep useful room for movement and essential HUD.

Fit the gameplay bounds at both portrait and landscape sizes through the existing
runtime onResize callback. Include visible model height and approved camera tilt
when fitting; a ground-plane width/height alone may clip raised objects. A scrolling
world needs a useful view of nearby action rather than fitting the whole level.
Do not change the approved perspective to compensate for poor framing.

## Observe before finishing

Inspect the rendered game at desktop and mobile sizes. Check model identity and
scale, light/shadow readability, goal/hazard distinction, prominent action framing
and HUD obstruction against the approved design. Check these during active play,
not only on the start screen. Report observed evidence or not_checked. The user's
short request must receive these basics without a separate request for polish.
Compare the important models with the same design reference images at the actual
gameplay camera distance. Correct the largest silhouette, proportion and material
mismatches before finishing; a matching color palette alone is insufficient.

## Visual revisions after the first build

For a requested appearance improvement or redesign, create the new visual target
before editing its geometry:

1. Read `get_game_design_document` and inspect the current image.
2. Call `generate_game_model_reference` with the matching `referenceId`, the current
   `revision`, the `sourceAssetId`, a unique `requestId`, and a `name` and
   `description` for the requested new design.
3. Wait for its generation outcome. Keep the target model unchanged while pending;
   other requested gameplay work may continue.
4. Call `save_game_model_reference` with the exact same inputs and returned job ID.
   Proceed only after `saved: true`, then inspect that asset with `view_game_image`.
5. Model the saved target, compare an enlarged three-quarter render and the normal
   gameplay view, correct silhouette and proportion mismatches before adding
   detail, then material mismatches before finishing.

The saved image supersedes the earlier image for that slot in the build prompt or
chat history. A failed or unavailable reference, or a missing
`generate_game_model_reference` or `save_game_model_reference` tool, is a blocked
visual revision: keep the existing model and report that the revision cannot be
completed instead of silently skipping it. Explicit requests to match an existing
image use that image;
gameplay-only changes, bug fixes and conversation do not generate new references.
State which image was saved and what visual comparisons were actually observed.
