import type { Span, Track } from "./track.ts";

/** How far the dashes stop short of a marked block, in metres. */
const CLEAR = 0.5;
/** The gap between two dashes, which is also the least room left between a turbo pad and the dashes before and after it. */
const PAD_GAP = 8;

/** Removes the stretches in `cuts` from `spans`. */
export function subtract(spans: Span[], cuts: Span[]) {
  let out = spans;
  for (const cut of cuts)
    out = out.flatMap((span) => {
      if (cut.s1 <= span.s0 || cut.s0 >= span.s1) return [span];
      return [
        { s0: span.s0, s1: cut.s0 },
        { s0: cut.s1, s1: span.s1 },
      ].filter((part) => part.s1 - part.s0 > 0.05);
    });
  return out;
}

/**
 * The centre dashes, 8 m in every 16, cut away wherever a block has markings of its own:
 * turbo pads, ramps and piers, the start and finish lines, No-Grip patches and their warning bands, and the Engine-Off bands.
 * Returns the white dashes and the red ones inside Engine-Off zones.
 */
export function dashSpans(track: Track): [Span[], Span[]] {
  // A dash a turbo pad would cut, or that would stand closer to it than the dashes' own gap, is left out whole:
  // before and after a pad the dashes are always full length, at least a normal gap from it.
  const pads = [...track.turbos, ...track.redTurbos];
  const dashes = Array.from({ length: Math.ceil(track.roadEnd / 16) }, (_, i) => ({ s0: i * 16, s1: Math.min(i * 16 + 8, track.roadEnd) })).filter(
    (dash) => !pads.some((pad) => dash.s1 > pad.s0 - PAD_GAP && dash.s0 < pad.s1 + PAD_GAP),
  );
  const marked: Span[] = [
    ...track.ramps,
    { s0: track.startS + 6, s1: track.startS + 8 },
    { s0: track.finishS, s1: track.finishS + 4 },
    ...track.noGrip.flatMap((patch) => [{ s0: patch.s0 - 14, s1: patch.s0 - 4 }, patch]),
    ...track.engineOff.flatMap((zone) => [
      { s0: zone.s0 - 12, s1: zone.s0 },
      { s0: zone.s1, s1: zone.s1 + 12 },
    ]),
  ].map((span) => ({ s0: span.s0 - CLEAR, s1: span.s1 + CLEAR }));
  const clear = subtract(dashes, marked);
  // Split at the Engine-Off zones, so each dash takes one colour.
  const red = clear.flatMap((span) => track.engineOff.map((zone) => ({ s0: Math.max(span.s0, zone.s0), s1: Math.min(span.s1, zone.s1) })).filter((part) => part.s1 - part.s0 > 0.05));
  return [subtract(clear, track.engineOff), red];
}