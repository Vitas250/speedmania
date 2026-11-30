/**
 * The game's design colours (also listed in docs/design-palette.md, for the Godot version). Change one here and everything
 * built from it follows.
 */

/** Default (primary): the road's side strips, the bridge pillars' collars, cleared checkpoints, and the menus' colour. */
export const PRIMARY = 0x1a5ee5;
/** Default bright: a light partner to the default, set aside for later use. */
export const DEFAULT_BRIGHT = 0xccddff;
/** Secondary: the diamond's colour. The start arch, the decorative arches (half-hoops, stadium arches), the logo's MANIA, the champion medal's coin. */
export const SECONDARY = 0x8beef4;

/** The secondary's family of shades, lightest to darkest. */
export const LIGHT_TEAL = 0xc9f6fa;
export const TEAL = 0x5cc3dc;
export const DEEPER_TEAL = 0x2a86ad;
export const OCEAN_BLUE = 0x1f6996;
export const NAVY = 0x0e2b5c;
export const DARK_NAVY = 0x0a1f45;

/** Road: the road's surface between the kerbs. */
export const ROAD = 0xc7cad1;
/** Road lines: the road's fine lines (its texture), drawn faintly (15%) over the road colour. */
export const ROAD_LINES = 0x2a2c30;
/** Centre lines: the dashes down the middle of the road, the start and finish lines, and the thin lines along the side strips. */
export const CENTER_LINES = 0x4c5567;

/** The No-Grip ice: the default colour at 15% over the road. */
export const ICE = PRIMARY;
export const ICE_OPACITY = 0.15;

/** A colour as CSS, for canvases. */
export const css = (color: number, alpha = 1) => `rgba(${(color >> 16) & 255},${(color >> 8) & 255},${color & 255},${alpha})`;
