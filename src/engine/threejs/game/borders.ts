import * as THREE from "three";
import { DECK, SKIRT, WALL, type SkyName, type Track } from "./track.ts";
import { gridSweep, type Strip } from "./roadSweep.ts";
import { reflective } from "./asphalt.ts";

/** The white cap's underside and top; the black wall face runs up to the underside. Visual only: the walls stop the car as before. */
export const CAP_LOW = 0.9,
  CAP_TOP = 1.05;
/** The grey stripe along the middle of the wall face, about a sixth of its height. */
export const STRIPE_LOW = 0.37,
  STRIPE_TOP = 0.53;
export const WALL_BLACK = 0x0b0c0e,
  STRIPE_GREY = 0x8a8f98,
  CAP_WHITE = 0xf2f4f7;
const GLOW = 0xdfeaff;
/** How bright the light under the cap burns, by time of day: subtle in daylight, clearly glowing at night. */
const GLOW_STRENGTH: Record<SkyName, number> = { midday: 0.16, afternoon: 0.18, sunset: 0.24, dusk: 0.55, night: 1 };

// The cap's rounded nose toward the road: a half-round over the cap's height, its centre a little inside the wall face,
// so the cap overhangs the face toward the track by 6 cm.
const RADIUS = (CAP_TOP - CAP_LOW) / 2,
  MIDDLE = (CAP_TOP + CAP_LOW) / 2,
  NOSE = 0.015,
  OUTER = WALL + 0.03,
  CORNER = 0.04;
/** A point on the nose's round, `degrees` from its top (90) through its front (180) to its bottom (270), `out` metres beyond it. */
const nose = (degrees: number, out = 0): [number, number] => {
  const angle = (degrees * Math.PI) / 180;
  return [NOSE + (RADIUS + out) * Math.cos(angle), MIDDLE + (RADIUS + out) * Math.sin(angle)];
};
const range = (from: number, to: number, steps: number) => Array.from({ length: steps + 1 }, (_, i) => from + ((to - from) * i) / steps);
/** The cap's outline as [distance out from the wall face, height], from its outer foot up, over the top and round the nose. */
const CAP_OUTLINE: Array<[number, number]> = [
  [OUTER, CAP_LOW],
  ...range(0, 90, 4).map((degrees): [number, number] => {
    const angle = (degrees * Math.PI) / 180;
    return [OUTER - CORNER + CORNER * Math.cos(angle), CAP_TOP - CORNER + CORNER * Math.sin(angle)];
  }),
  ...range(90, 270, 12).map((degrees) => nose(degrees)),
];

/**
 * The border along both sides of the road: a glossy black wall with a grey stripe along its face,
 * under a rounded white cap with a soft cool light hidden beneath it.
 * One material for each part, and one continuous sweep each, so every curve and join is seamless.
 */
export function createBorders(track: Track, envMap: THREE.Texture) {
  const { bridge } = track.def;
  const spans = [{ s0: 0, s1: track.roadEnd }];
  const under = (s: number) => (track.special(s) || (bridge && s >= bridge.s0 && s <= bridge.s1) ? -DECK : -SKIRT);
  /** Each side's strips from one outline of [distance out from the wall face, height]; the right side runs it the other way round. */
  const sides = (s: number, outline: Strip): Strip[] => {
    const W = track.half(s);
    return [
      outline.map(([out, up, alpha]) => [-W - out, up, alpha]),
      outline.map(([out, up, alpha]): [number, number, number?] => [W + out, up, alpha]).reverse(),
    ];
  };

  const wall = new THREE.Mesh(
    gridSweep(track, spans, (s) => {
      const W = track.half(s),
        low = under(s);
      return [
        [[-W - WALL, low], [-W - WALL, CAP_LOW]],
        [[-W - WALL, CAP_LOW], [-W, CAP_LOW]],
        [[-W, CAP_LOW], [-W, 0]],
        [[W, 0], [W, CAP_LOW]],
        [[W, CAP_LOW], [W + WALL, CAP_LOW]],
        [[W + WALL, CAP_LOW], [W + WALL, low]],
        [[W + WALL, low], [-W - WALL, low]],
      ];
    }),
    // Mostly matte: only a faint, soft sheen.
    reflective(new THREE.MeshStandardMaterial({ color: WALL_BLACK, roughness: 0.65, metalness: 0, envMap, envMapIntensity: 0.25 })),
  );
  // The stripe stands a few millimetres proud of the face.
  const stripe = new THREE.Mesh(
    gridSweep(track, spans, (s) =>
      sides(s, [
        [-0.005, STRIPE_TOP],
        [-0.005, STRIPE_LOW],
      ]),
    ),
    reflective(new THREE.MeshStandardMaterial({ color: STRIPE_GREY, roughness: 0.4, metalness: 0.2, envMap, envMapIntensity: 0.6, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })),
  );
  const cap = new THREE.Mesh(
    gridSweep(track, spans, (s) => [
      ...sides(s, CAP_OUTLINE),
      // The underside, from the nose back to the outer foot.
      ...sides(s, [
        [NOSE, CAP_LOW],
        [OUTER, CAP_LOW],
      ]),
    ]),
    reflective(new THREE.MeshPhysicalMaterial({ color: CAP_WHITE, roughness: 0.42, metalness: 0, clearcoat: 0.25, clearcoatRoughness: 0.4, envMap, envMapIntensity: 0.6 })),
  );
  // The hidden light: a bright line along the underside of the nose, its wash down the black face, and a faint sheen on the road beside it.
  const strength = GLOW_STRENGTH[track.def.sky];
  const line = 0.45 + 0.55 * strength,
    wash = 0.6 * strength,
    sheen = 0.22 * strength;
  const glow = new THREE.Mesh(
    gridSweep(
      track,
      spans,
      (s) => [
        ...sides(
          s,
          range(190, 262, 6).map((degrees) => [...nose(degrees, 0.003), line] as [number, number, number]),
        ),
        ...sides(s, [
          [-0.009, CAP_LOW, wash],
          [-0.009, 0.74, wash * 0.32],
          [-0.009, 0.36, 0],
        ]),
        ...sides(s, [
          [0, 0.004, sheen],
          [-0.5, 0.004, sheen * 0.3],
          [-1.4, 0.004, 0],
        ]),
      ],
      { alpha: true },
    ),
    new THREE.MeshBasicMaterial({
      color: GLOW,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      // One-sided: every piece of the light faces the road, so from behind a wall or under the deck it is never drawn.
      // Drawn from both sides, its strong depth offset pulled it through the wall and deck where they are seen edge-on.
      side: THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
  );
  glow.renderOrder = 1;
  const group = new THREE.Group();
  group.add(wall, stripe, cap, glow);
  return group;
}