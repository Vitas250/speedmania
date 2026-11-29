/**
 * The track's shared colours. ROAD_BLUE is the road's default colour: its side strips (trackMeshes.ts), the half-hoops of
 * light over it (structures.ts) and the trim line along the stadium arches (scenery.ts). Change it here to recolour them
 * all together.
 */
export const ROAD_BLUE = 0x1f5fd6;

/** `color` laid over white at `share` opacity, as a hex colour. */
function overWhite(color: number, share: number) {
  const channel = (shift: number) => Math.round(255 * (1 - share) + ((color >> shift) & 0xff) * share);
  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
}

/** The No-Grip ice: the road's blue at 15% over white (#dde7f9 for the default blue), one solid colour. */
export const ICE = overWhite(ROAD_BLUE, 0.15);
