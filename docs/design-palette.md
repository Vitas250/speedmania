# Design palette

The game's design colours, carried over to the Godot version. In the web version they live in
`src/engine/threejs/game/palette.ts` (and the menus' CSS variables in `src/engine/threejs/ui/speed.css`).

## Main colours

| Name | Hex | Used for |
|---|---|---|
| Default | `#1A5EE5` | the road's side strips (also along turbo pads), the turbo pads, the bridge pillars' collars, cleared checkpoints, the menus' and race screen's colour, GO (blinking with Secondary) |
| Default Bright | `#CCDDFF` | the turbo pads' arrows, pale tints in the menus |
| Secondary | `#8BEEF4` | the diamond colour: the start arch, the decorative arches (half-hoops, stadium arches), the logo's MANIA, the race screen's shortcut keys, the champion medal's coin, GO (blinking with Default) |

## Road

| Name | Hex | Used for |
|---|---|---|
| Road | `#21242C` | the road's surface between the side strips |
| Road Lines | `#2A2C30` | the road's fine-line texture, faint (15%) over Road |
| Road Marking | `#D5D7DD` | the dashes down the middle of the road (red where the engine is off), the start and finish lines, the thin lines along the inside of the side strips, the personal-best ghost (at 20%) |

The road, its side strips and the turbo pads share one texture: fine lines 7 cm apart running along the road, lined up so
they run on unbroken from the road across the strips and the pads. On the road they are drawn faintly in Road Lines; on the
strips and pads they are a light shading of the strip's or pad's own colour.

## Secondary family (diamond shades, lightest to darkest)

| Name | Hex | Used for |
|---|---|---|
| Light Teal | `#C9F6FA` | No-Grip ice (with a frosted, scratched ice texture in Teal, Deeper Teal and white), the menu's flying particles, the car stand's edge, inner ring and halo, the diamond's top face |
| Teal | `#5CC3DC` | the menu background's horizon glow, the diamond's lit facets |
| Deeper Teal | `#2A86AD` | the start arch's word and arrows, the diamond's mid facets |
| Ocean Blue | `#1F6996` | the diamond's outline |
| Navy | `#0E2B5C` | the diamond's shadowed facets |
| Dark Navy | `#0A1F45` | the darkest shade |

## Menu text

- Light menu text and outlines on the dark panels: white `#FFFFFF` at 80% opacity; the medal rows' text at 90%.
- The menus' darker tones use Navy and Dark Navy (above); their pale tints use Default Bright. No other shades are made up.

## Other fixed colours

- Lines on the road (Engine-Off, ramps): `#FFFFFF`.
- The champion medal keeps its own diamond colours (Secondary family above), not tied to Default.
- The campaign's tier colours and the car paint choices are their own and do not follow the palette.
