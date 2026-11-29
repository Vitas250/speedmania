import * as THREE from "three";
import { CENTER_LINES, ICE, ICE_OPACITY, PRIMARY } from "./palette.ts";
import { addLampPools } from "./lampPools.ts";
import { reflectionsOnly } from "./asphalt.ts";
import { type Span, type Track, type TrackPoint } from "./track.ts";
import { roadRows } from "./roadRows.ts";
import { createEndWalls } from "./endWalls.ts";
import { createAsphaltMaterial } from "./asphalt.ts";
import { createBorders } from "./borders.ts";
import { createRampMetalMaterial } from "./rampMetal.ts";
import { gridSweep, type Strip } from "./roadSweep.ts";
import { dashSpans } from "./dashes.ts";
import { createTurboPads, turboKerb } from "./turboPads.ts";
import { createStructures } from "./structures.ts";
import { createRoadPaint } from "./roadPaint.ts";

type Profile = Array<[lat: number, up: number]>;

/** Sweeps a cross-section along the track; profile points run left to right over the top. */
function sweep(
  track: Track,
  s0: number,
  s1: number,
  profile: (s: number) => Profile,
  color: (s: number, k: number) => number,
) {
  const positions: number[] = [],
    colors: number[] = [],
    normals: number[] = [],
    road: number[] = [];
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    c = new THREE.Vector3(),
    d = new THREE.Vector3(),
    e1 = new THREE.Vector3(),
    e2 = new THREE.Vector3(),
    tint = new THREE.Color();
  // The road's own rows, so the kerbs and ramp sides meet the asphalt row for row.
  const rows = roadRows(track, s0, s1);
  /** The face normal of the cell between rows i and i + 1, at the profile's k-th piece. */
  const faceNormal = (i: number, k: number, out: THREE.Vector3) => {
    const s = rows[i],
      next = rows[i + 1];
    const near = profile(s),
      far = profile(next);
    track.place(s, near[k][0], near[k][1], a);
    track.place(s, near[k + 1][0], near[k + 1][1], b);
    track.place(next, far[k + 1][0], far[k + 1][1], c);
    e1.subVectors(b, a);
    e2.subVectors(c, a);
    return out.crossVectors(e1, e2).normalize();
  };
  // Each row's normals are the mean of the cells either side of it, so along the road the shading runs on unbroken;
  // across it, each piece of the profile keeps its own, so a ramp's square edges stay sharp.
  const here = new THREE.Vector3(),
    before = new THREE.Vector3(),
    after = new THREE.Vector3(),
    rowNear = new THREE.Vector3(),
    rowFar = new THREE.Vector3();
  for (let i = 0; i < rows.length - 1; i++) {
    const s = rows[i],
      next = rows[i + 1];
    const near = profile(s),
      far = profile(next);
    for (let k = 0; k < near.length - 1; k++) {
      faceNormal(i, k, here);
      rowNear.copy(here);
      rowFar.copy(here);
      if (i > 0) rowNear.add(faceNormal(i - 1, k, before)).normalize();
      if (i + 2 < rows.length) rowFar.add(faceNormal(i + 1, k, after)).normalize();
      track.place(s, near[k][0], near[k][1], a);
      track.place(s, near[k + 1][0], near[k + 1][1], b);
      track.place(next, far[k + 1][0], far[k + 1][1], c);
      track.place(next, far[k][0], far[k][1], d);
      tint.setHex(color(s, k));
      // Each corner's place on the road in metres, [lateral offset, distance], for the paint's grain.
      // The height counts in the offset, so a ramp's upright side gets the grain unstretched.
      const corner = (point: [number, number], at: number): [number, number] => [point[0] + point[1], at];
      const corners: Array<[number, number]> = [
        corner(near[k], s),
        corner(near[k + 1], s),
        corner(far[k + 1], next),
        corner(near[k], s),
        corner(far[k + 1], next),
        corner(far[k], next),
      ];
      const rowOf = [rowNear, rowNear, rowFar, rowNear, rowFar, rowFar];
      [a, b, c, a, c, d].forEach((v, j) => {
        positions.push(v.x, v.y, v.z);
        normals.push(rowOf[j].x, rowOf[j].y, rowOf[j].z);
        colors.push(tint.r, tint.g, tint.b);
        road.push(...corners[j]);
      });
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("aRoad", new THREE.Float32BufferAttribute(road, 2));
  return geometry;
}

/** One geometry from several stretches of road. */
function sweepAll(track: Track, spans: Span[], profile: (s: number) => Profile, color: (s: number, k: number) => number) {
  return merge(spans.map((span) => sweep(track, span.s0, span.s1, profile, color)));
}

/** One geometry from several sweeps. */
function merge(parts: THREE.BufferGeometry[]) {
  const merged = new THREE.BufferGeometry();
  for (const [name, size] of [["position", 3], ["normal", 3], ["color", 3], ["aRoad", 2]] as const) {
    const data = parts.flatMap((part) => Array.from(part.getAttribute(name).array));
    merged.setAttribute(name, new THREE.Float32BufferAttribute(data, size));
  }
  parts.forEach((part) => part.dispose());
  return merged;
}

const BLUE = PRIMARY,
  NAVY = 0x16264a,
  RED = 0xe8483f,
  // The white painted on the road: 8% under pure white.
  PAINT_WHITE = 0xdfe1e6,
  // Pure white: the start and finish lines, the Engine-Off lines, and the ramps' side strips and front band.
  LINE_WHITE = 0xffffff;
/** How wide the thin white lines are: along the inside of each kerb, and across the road where Engine-Off starts and ends. */
const EDGE_LINE = 0.12,
  ZONE_LINE = 0.3;
// Painted markings lie on the road surface; the offset keeps them from flickering against it.
const FLUSH = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };

/** Asphalt with solid blue kerbs between black walls, the jump ramps, turbo pads and No-Grip patches. `envMap` is what their polished surfaces reflect. */
export function createTrackMeshes(track: Track, envMap: THREE.Texture) {
  const group = new THREE.Group();
  // Polished asphalt from kerb to kerb, one surface for the whole road.
  const asphalt = new THREE.Mesh(
    gridSweep(
      track,
      [{ s0: 0, s1: track.roadEnd }],
      (s) => {
        const W = track.half(s);
        return [
          [
            [-W + 1.5, 0],
            [-0.18, 0],
            [0.18, 0],
            [W - 1.5, 0],
          ],
        ];
      },
      { uv: true },
    ),
    createAsphaltMaterial(envMap),
  );
  // The kerbs, as before; where the engine is off they and the centre line run red.
  // Kerbs, edge lines and dashes take the floodlights' pools as the asphalt does, so a pool runs over them unbroken.
  // Every painted strip on the asphalt is a thin coat over its grain (roadPaint.ts).
  const paint = createRoadPaint({ vertexColors: true, roughness: 0.82 });
  // One solid colour each: blue, red where the engine is off, a turbo pad's colour along a pad. (They were striped with white.)
  const kerbColor = (s: number) => (track.onEngineOff(s) ? RED : (turboKerb(track, s) ?? BLUE));
  const kerbs = new THREE.Mesh(
    merge([
      sweep(track, 0, track.roadEnd, (s): Profile => [[-track.half(s), 0], [-track.half(s) + 1.5, 0]], kerbColor),
      sweep(track, 0, track.roadEnd, (s): Profile => [[track.half(s) - 1.5, 0], [track.half(s), 0]], kerbColor),
    ]),
    paint,
  );
  // A thin solid white line along the inner edge of each kerb, on the kerb itself (over its colour, whatever it is), so the
  // blocks laid across the lane up to the kerbs (turbo pads, ramps) never cover it.
  const edgeLines = new THREE.Mesh(
    gridSweep(track, [{ s0: 0, s1: track.roadEnd }], (s) => {
      const W = track.half(s);
      return [
        [
          [-W + 1.5 - EDGE_LINE, 0],
          [-W + 1.5, 0],
        ],
        [
          [W - 1.5, 0],
          [W - 1.5 + EDGE_LINE, 0],
        ],
      ];
    }, { uv: true }),
    createRoadPaint({ color: PAINT_WHITE, roughness: 0.6, ...FLUSH }),
  );
  // The centre dashes, painted on the road: 8 m in every 16, CENTER_LINES, red where the engine is off.
  // They stop short of every block with markings of its own: turbo pads, start and finish lines, No-Grip and Engine-Off lines.
  const dashLane = () => [
    [
      [-0.18, 0],
      [0.18, 0],
    ] as Strip,
  ];
  const [white, red] = dashSpans(track);
  const dashes = [
    [white, CENTER_LINES],
    [red, RED],
  ].map(([spans, color]) => new THREE.Mesh(gridSweep(track, spans as Span[], dashLane, { clamp: true, uv: true }), createRoadPaint({ color: color as number, roughness: 0.82, ...FLUSH })));
  group.add(asphalt, kerbs, edgeLines, ...dashes, createBorders(track, envMap), createEndWalls(track, envMap), createStructures(track));

  /** The lane between the kerbs at s, cut into equal cells. */
  const lane = (s: number, cells: number): Profile => {
    const W = track.half(s);
    return Array.from({ length: cells + 1 }, (_, i) => [-W + 1.5 + ((2 * W - 3) * i) / cells, 0]);
  };
  // Start and finish lines painted across the lane.
  const lines = new THREE.Mesh(
    sweep(
      track,
      track.startS + 6,
      track.startS + 8,
      (s) => lane(s, 1),
      () => LINE_WHITE,
    ),
    createRoadPaint({ vertexColors: true, roughness: 0.7, ...FLUSH }, false),
  );
  group.add(lines);
  // The finish: the same plain white line as the start (it was a checkered band).
  const finishLine = new THREE.Mesh(
    sweep(
      track,
      track.finishS,
      track.finishS + 2,
      (s) => lane(s, 1),
      () => LINE_WHITE,
    ),
    lines.material,
  );
  group.add(finishLine);

  const point: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
  if (track.ramps.length) {
    // Ramps and piers: the sides carry a white strip where the road has its kerbs, the surface is the road's asphalt.
    // The surface is exactly the height the car drives on.
    const side = (s: number, left: boolean): Profile => {
      const h = track.rampHeight(s),
        W = track.half(s);
      return left
        ? [
            [-W + 0.02, 0],
            [-W + 0.02, h],
            [-W + 1.5, h],
          ]
        : [
            [W - 1.5, h],
            [W - 0.02, h],
            [W - 0.02, 0],
          ];
    };
    const sideColor = (left: boolean) => (_s: number, k: number) => ((left ? k === 0 : k === 1) ? NAVY : LINE_WHITE);
    const sides = new THREE.Mesh(
      merge([true, false].map((left) => sweepAll(track, track.ramps, (s) => side(s, left), sideColor(left)))),
      createRoadPaint({ vertexColors: true, side: THREE.DoubleSide, ...FLUSH }, false),
    );
    // The same asphalt as the road, on the same road coordinates, so its grain runs on unbroken where the ramp starts.
    const rampLane = (s: number): Strip[] => {
      const h = track.rampHeight(s),
        W = track.half(s);
      return [
        [
          [-W + 1.5, h],
          [-0.18, h],
          [0.18, h],
          [W - 1.5, h],
        ],
      ];
    };
    // One brushed black metal for every ramp and pier on the track, from stripe to stripe and up to the lip.
    const rampMetal = Object.assign(createRampMetalMaterial(envMap), FLUSH);
    const surface = new THREE.Mesh(gridSweep(track, track.ramps, rampLane, { uv: true, clamp: true }), rampMetal);
    // A thin matte black strip across the full width at each ramp's lip.
    const lipStrip = new THREE.Mesh(
      gridSweep(
        track,
        track.ramps.map((ramp) => ({ s0: ramp.s1 - 0.18, s1: ramp.s1 })),
        (s) => {
          const h = track.rampHeight(s),
            W = track.half(s);
          return [
            [
              [-W + 0.02, h],
              [W - 0.02, h],
            ],
          ];
        },
        { clamp: true },
      ),
      new THREE.MeshStandardMaterial({ color: 0x050607, roughness: 0.85, metalness: 0, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
    );
    // A white band across the lane just before the black strip, as deep as the side stripes are wide.
    const lipBand = new THREE.Mesh(
      gridSweep(
        track,
        track.ramps.map((ramp) => ({ s0: ramp.s1 - 0.18 - 1.48, s1: ramp.s1 - 0.18 })),
        (s) => {
          const h = track.rampHeight(s),
            W = track.half(s);
          return [
            [
              [-W + 1.5, h],
              [W - 1.5, h],
            ],
          ];
        },
        { clamp: true, uv: true },
      ),
      createRoadPaint({ color: LINE_WHITE, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }, false),
    );
    // A thin white line across the lane where the road's asphalt meets each ramp and pier: the kerb edge lines' white, width and finish.
    const entryLine = new THREE.Mesh(
      gridSweep(
        track,
        track.ramps.map((ramp) => ({ s0: ramp.s0, s1: ramp.s0 + 0.12 })),
        (s) => {
          const h = track.rampHeight(s),
            W = track.half(s);
          return [
            [
              [-W + 1.5, h],
              [W - 1.5, h],
            ],
          ];
        },
        { clamp: true, uv: true },
      ),
      // Drawn over the ramp's metal, which already sits a step above the road.
      createRoadPaint({ color: LINE_WHITE, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }, false),
    );
    group.add(sides, surface, lipStrip, lipBand, entryLine);
    // Lip face closing each ramp's far end.
    const lipMaterial = new THREE.MeshStandardMaterial({ color: NAVY, roughness: 0.6 });
    for (const ramp of track.ramps) {
      const lip = new THREE.Mesh(new THREE.BoxGeometry(2 * track.half(ramp.s1) - 0.04, ramp.height, 0.3), lipMaterial);
      track.at(ramp.s1, point);
      track.place(ramp.s1, 0, ramp.height / 2, lip.position);
      lip.rotation.y = point.heading;
      group.add(lip);
    }
  }

  // Turbo pads: a metal grating from kerb to kerb with chevrons pointing down the road.
  group.add(createTurboPads(track, envMap));

  if (track.noGrip.length) {
    // No-Grip: a glossy sheet from kerb to kerb, the default colour at 15% over the road (palette.ts ICE), lit as the road is.
    const sheet = (s: number) => lane(s, 1);
    const iceMaterial = new THREE.MeshStandardMaterial({ color: ICE, transparent: true, opacity: ICE_OPACITY, depthWrite: false, roughness: 0.12, metalness: 0, ...FLUSH });
    iceMaterial.onBeforeCompile = (shader) => {
      reflectionsOnly(shader);
      addLampPools(shader);
    };
    iceMaterial.customProgramCacheKey = () => "speedmania-ice";
    const ice = new THREE.Mesh(
      sweepAll(
        track,
        track.noGrip,
        sheet,
        () => 0xffffff,
      ),
      iceMaterial,
    );
    ice.receiveShadow = true;
    group.add(ice);
  }

  if (track.engineOff.length) {
    // Engine-Off: a thin white line across the lane where the power cuts, and another where it returns (they were striped red
    // and emerald bands).
    const zoneLines = new THREE.Mesh(
      gridSweep(
        track,
        track.engineOff.flatMap((zone) => [
          { s0: zone.s0 - ZONE_LINE, s1: zone.s0 },
          { s0: zone.s1, s1: zone.s1 + ZONE_LINE },
        ]),
        (s) => {
          const W = track.half(s);
          return [
            [
              [-W + 1.5, 0],
              [W - 1.5, 0],
            ],
          ];
        },
        { clamp: true, uv: true },
      ),
      createRoadPaint({ color: LINE_WHITE, roughness: 0.6, ...FLUSH }),
    );
    group.add(zoneLines);
  }
  // Every piece of the track takes the car's shadow: pads, lines, bands, ramps, loops, walls and blocks.
  group.traverse((object) => {
    if ((object as THREE.Mesh).isMesh) object.receiveShadow = true;
  });
  return group;
}