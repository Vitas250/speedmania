# Design palette

The game's design colours, carried over to the Godot version. In the web version they live in
`src/engine/threejs/game/palette.ts` (and the menus' CSS variables in `src/engine/threejs/ui/speed.css`).

## Main colours

| Name | Hex | Used for |
|---|---|---|
| Primary | `#1A1AE5` | the road's side strips, the half-hoops and stadium arches over the road, cleared checkpoints, the menus' and race screen's accent, GO (blinking with Secondary) |
| Secondary | `#8BEEF4` | the diamond colour: the start arch, the champion medal's coin, GO (blinking with Primary) |

## Secondary family (diamond shades, lightest to darkest)

| Name | Hex | Used for |
|---|---|---|
| Light Teal | `#C9F6FA` | No-Grip ice (solid), the menu's flying particles, the car stand's outlines, the diamond's top face |
| Teal | `#5CC3DC` | the menu background's horizon glow, the diamond's lit facets |
| Deeper Teal | `#2A86AD` | the start arch's word and arrows, the diamond's mid facets |
| Ocean Blue | `#1F6996` | the diamond's outline |
| Navy | `#0E2B5C` | the diamond's shadowed facets |
| Dark Navy | `#0A1F45` | the darkest shade |

## Menu shades of Primary (web version)

The menus use shades of Primary for depth and readability:

| Name | Hex | Used for |
|---|---|---|
| Primary light accent | `#7E7EF5` | accent text and outlines on dark panels |
| Primary mid | `#3F3FE8` | mid tones |
| Primary pale | `#D3D3FA` | pale tints and glows |
| Primary deep | `#0B0B6B` | dark backgrounds and text on light accents |
| Primary dark | `#18188F` | dark tones |

## Other fixed colours

- Lines on the road (start, finish, Engine-Off, ramps): `#FFFFFF`.
- The champion medal keeps its own diamond colours (Secondary family above), not tied to Primary.
- The campaign's tier colours and the car paint choices are their own and do not follow the palette.
