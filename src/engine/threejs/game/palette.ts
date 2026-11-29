/**
 * The game's design colours (also listed in docs/design-palette.md, for the Godot version). Change one here and everything
 * built from it follows.
 */

/** Primary: the road's side strips, the half-hoops and stadium arches over it, cleared checkpoints, and the menus' accent. */
export const PRIMARY = 0x1a1ae5;
/** Secondary: the diamond's colour. The start arch, the champion medal's coin. */
export const SECONDARY = 0x8beef4;

/** The secondary's family of shades, lightest to darkest. */
export const LIGHT_TEAL = 0xc9f6fa;
export const TEAL = 0x5cc3dc;
export const DEEPER_TEAL = 0x2a86ad;
export const OCEAN_BLUE = 0x1f6996;
export const NAVY = 0x0e2b5c;
export const DARK_NAVY = 0x0a1f45;

/** The No-Grip ice: light teal, solid. */
export const ICE = LIGHT_TEAL;

/** A colour as CSS, for canvases. */
export const css = (color: number, alpha = 1) => `rgba(${(color >> 16) & 255},${(color >> 8) & 255},${color & 255},${alpha})`;
