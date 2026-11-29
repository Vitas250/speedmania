/**
 * The fine lines: ribs 7 cm apart running along the road, worked out per pixel from the metres across the centre line.
 * The turbo pads, the road and every strip painted on it (side strips, edge lines, dashes) share them, on the same
 * coordinates, so the lines run on unbroken from one to the next.
 */
export const FINE_LINES = /* glsl */ `
const float RIB = 0.07;
float fineH;
// 1 on a rib's crest, 0 in the groove between two.
float fineLine(float across) {
  return 0.5 + 0.5 * cos(6.2831853 * across / RIB);
}
// Fine detail fades to its average before it is small enough to shimmer: gone by the time a pixel covers half a rib, so the
// ribs never break up into lines that come and go.
float fineLineFade(vec2 metres) {
  float fw = max(fwidth(metres.x), fwidth(metres.y));
  return 1.0 - smoothstep(0.15 * RIB, 0.35 * RIB, fw);
}
// The road at \`metres\`: the road colour on each crest, 15% of the way to the line colour in each groove (faint lines),
// their mean far off. Sets the ribs' relief too, lower than the pads' and strips', so the light adds little contrast.
vec3 fineRoad(vec2 metres, vec3 road, vec3 lines) {
  float fade = fineLineFade(metres);
  float rib = fineLine(metres.x);
  fineH = rib * fade * 0.001;
  return mix(road, lines, 0.15 * (1.0 - mix(0.5, rib, fade)));
}
`;

/** GLSL: the turbo pads' shading of the ribs over a colour already in `diffuseColor` (`metres` is [across, along]). */
export const fineLineShade = (metres: string) => /* glsl */ `{
  float fade = fineLineFade(${metres});
  float rib = fineLine((${metres}).x);
  diffuseColor.rgb *= mix(0.92, 0.8 + 0.2 * rib, fade);
  fineH = rib * fade * 0.0025;
}`;

/** GLSL, after normal_fragment_maps: the ribs catch the light, the normal following their tiny relief (`fineH`). */
export const FINE_LINES_NORMAL = /* glsl */ `
{
  vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
  vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
  float det = dot(sx, r1);
  vec2 dh = vec2(dFdx(fineH), dFdy(fineH));
  vec3 grad = sign(det) * (dh.x * r1 + dh.y * r2);
  normal = normalize(abs(det) * normal - grad);
}
`;
