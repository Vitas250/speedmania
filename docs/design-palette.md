# Design palette

The game's design colours, carried over to the Godot version. In the web version they live in
`src/engine/threejs/game/palette.ts` (and the menus' CSS variables in `src/engine/threejs/ui/speed.css`).

## Main colours

| Name | Hex | Used for |
|---|---|---|
| Default | `#304fe8` | the road's side strips (also along turbo pads), the turbo pads' arrows, the bridge pillars' collars, cleared checkpoints, the menus' and race screen's colour, GO (blinking with Secondary) |
| Default Bright | `#CFDEFC` | the turbo pads, pale tints in the menus |
| Secondary | `#8BEEF4` | the diamond colour: the start arch, the decorative arches (half-hoops, stadium arches), the logo's MANIA, the race screen's shortcut keys, the champion medal's coin, GO (blinking with Default) |

## Secondary family (diamond shades, lightest to darkest)

| Name | Hex | Used for |
|---|---|---|
| Light Teal | `#C9F6FA` | No-Grip ice (solid), the menu's flying particles, the car stand's outlines, the diamond's top face |
| Teal | `#5CC3DC` | the menu background's horizon glow, the diamond's lit facets |
| Deeper Teal | `#2A86AD` | the start arch's word and arrows, the diamond's mid facets |
| Ocean Blue | `#1F6996` | the diamond's outline |
| Navy | `#0E2B5C` | the diamond's shadowed facets |
| Dark Navy | `#0A1F45` | the darkest shade |

## Menu text

- Light menu text and outlines on the dark panels: white `#FFFFFF` at 80% opacity; the medal rows' text at 90%.
- The menus' darker tones use Navy and Dark Navy (above); their pale tints use Default Bright. No other shades are made up.

## Other fixed colours

- Lines on the road (start, finish, Engine-Off, ramps): `#FFFFFF`.
- The champion medal keeps its own diamond colours (Secondary family above), not tied to Default.
- The campaign's tier colours and the car paint choices are their own and do not follow the palette.
