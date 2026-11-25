import * as THREE from "three";
import type { Span, Track } from "./track.ts";
import { roadRows } from "./roadRows.ts";

/** A line across the road: [lateral offset, height], with an optional opacity third. */
export type Strip = Array<[lat: number, up: number, alpha?: number]>;

/**
 * Sweeps cross-section strips along the road as one smooth surface each: the rows share their vertices,
 * so the normals blend from one row to the next and curves show no facets. Separate strips meet in sharp edges.
 * Rows stand on the road's own rows (roadRows.ts) from each span's start, as the road's own sweep does, so the pieces line up.
 * `clamp` stops each span at its own end. `uv` adds an `aRoad` attribute of [lateral offset, distance] in metres; `alpha` adds white vertex colours with the strips' opacity.
 */
export function gridSweep(track: Track, spans: Span[], strips: (s: number) => Strip[], options: { uv?: boolean; alpha?: boolean; clamp?: boolean } = {}) {
  const positions: number[] = [],
    uvs: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const point = new THREE.Vector3();
  for (const { s0, s1 } of spans) {
    // `clamp` ends each span exactly at its end instead of on the road's next row past it.
    const along = roadRows(track, s0, s1, options.clamp);
    const rows = along.length - 1;
    // Each strip is its own grid of (rows + 1) by its point count.
    const shape = strips(s0);
    for (let k = 0; k < shape.length; k++) {
      const base = positions.length / 3,
        width = shape[k].length;
      for (let row = 0; row <= rows; row++) {
        const s = along[row];
        for (const [lat, up, alpha] of strips(s)[k]) {
          track.place(s, lat, up, point);
          positions.push(point.x, point.y, point.z);
          if (options.uv) uvs.push(lat, s);
          if (options.alpha) colors.push(1, 1, 1, alpha ?? 1);
        }
      }
      for (let row = 0; row < rows; row++)
        for (let i = 0; i < width - 1; i++) {
          const a = base + row * width + i,
            b = a + 1,
            d = a + width,
            c = d + 1;
          indices.push(a, b, c, a, c, d);
        }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  if (options.uv) geometry.setAttribute("aRoad", new THREE.Float32BufferAttribute(uvs, 2));
  if (options.alpha) geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 4));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}