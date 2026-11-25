import * as THREE from "three";
import { DS, WALL, type Track } from "./track.ts";

/** Longest rows, where the road runs dead straight and level enough to need no more. */
const LONGEST = 4;
/** A longer row is used only where it stays this close, in metres, to the road between its ends. */
const TOLERANCE = 0.004;
/** And only where the road turns by less than this over it, in radians: every turn is built in DS-metre rows. */
const STRAIGHT = 0.0005;

const cache = new WeakMap<Track, number[]>();
const point = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
const a = new THREE.Vector3(),
  b = new THREE.Vector3(),
  p = new THREE.Vector3();

/** Whether a row from s to s + length lies on the road all along it, out to both walls. */
function fits(track: Track, s: number, length: number) {
  if (s + length > track.roadEnd) return false;
  // Ramps, loops and wall rides keep the full detail.
  if (track.ramps.some((ramp) => s + length > ramp.s0 - 2 && s < ramp.s1 + 2)) return false;
  for (let x = s; x <= s + length; x += DS) if (track.special(x)) return false;
  // A pad, patch or band that starts or ends inside the row would take its colour or markings off its true line.
  const edges = [...track.turbos, ...track.redTurbos, ...track.noGrip, ...track.engineOff].flatMap((span) => [span.s0, span.s1]);
  if (edges.some((edge) => edge > s + 1e-6 && edge < s + length - 1e-6)) return false;
  const start = track.at(s, point).heading;
  if (Math.abs(track.at(s + length, point).heading - start) > STRAIGHT) return false;
  for (const side of [-1, 0, 1]) {
    const lat = (x: number) => side * (track.half(x) + WALL);
    track.place(s, lat(s), 0, a);
    track.place(s + length, lat(s + length), 0, b);
    for (let x = s + DS; x < s + length; x += DS) {
      track.place(x, lat(x), 0, p);
      if (p.distanceTo(a.clone().lerp(b, (x - s) / length)) > TOLERANCE) return false;
    }
  }
  return true;
}

/**
 * Where the road's rows stand, from 0 to its end: DS metres apart through every turn, twist, climb, ramp and loop,
 * and up to LONGEST metres apart only where the road runs straight. Every piece of the road built along it shares these
 * rows, so they line up; the rows fall on whole stripes, so the kerbs change colour only between rows.
 */
function allRows(track: Track) {
  let rows = cache.get(track);
  if (rows) return rows;
  rows = [0];
  let s = 0;
  while (s < track.roadEnd - 1e-6) {
    let step = DS;
    for (let length = LONGEST; length > DS; length /= 2) {
      if (Math.abs(s / length - Math.round(s / length)) < 1e-6 && fits(track, s, length)) {
        step = length;
        break;
      }
    }
    s = Math.min(track.roadEnd, s + step);
    rows.push(s);
  }
  cache.set(track, rows);
  return rows;
}

/**
 * The rows of a stretch from s0 to s1: it starts at s0 and takes the road's own rows inside it. `clamp` ends it at s1;
 * otherwise on the first whole DS past s0 at or beyond s1, as the stretch was always built.
 */
export function roadRows(track: Track, s0: number, s1: number, clamp = false) {
  const end = clamp ? s1 : s0 + Math.max(1, Math.ceil((s1 - s0 - 0.001) / DS)) * DS;
  const out = [s0];
  for (const s of allRows(track)) if (s > s0 + 1e-6 && s < end - 1e-6) out.push(s);
  // Past the road's last row, whole DS steps on.
  for (let s = Math.max(out[out.length - 1], track.roadEnd) + DS; s < end - 1e-6; s += DS) out.push(s);
  out.push(end);
  return out;
}