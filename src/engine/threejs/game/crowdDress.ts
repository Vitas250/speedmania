// What each spectator wears and how they move, shared by the stands' crowds and the far crowd images baked from them.

// Soft, slightly muted colours: mostly white, teal, blue, pink, red, yellow and black.
const TOPS = [0xe6e3dc, 0xe6e3dc, 0x3f9a96, 0x4b74b8, 0xd48ca4, 0xbf5650, 0xd9bd5c, 0x25272d, 0x25272d, 0x6fa7c9, 0x2f6f6c];
const JEANS = [0x3b4f74, 0x2b3a58, 0x4a5a7a, 0x25272d];
const BOTTOMS = [0x25272d, 0xe6e3dc, 0x8a7f6a, 0x3f9a96, 0xbf5650, 0x4b74b8, 0xd48ca4];
const SKINS = [0xf0cfb0, 0xe8bf9c, 0xd9a882, 0xc28c62, 0x9a6640, 0x6e4a30, 0x4e3322];
const HAIRS = [0x1b1511, 0x1b1511, 0x2e2018, 0x4a3020, 0x7a5230, 0xc9a66b, 0xa04a2a, 0x8d8d8d];

/** Each person's data, per instance: colours, clothing style, animation and the light they stand in. */
export const LAYOUT = [
  ["aSkin", 4],
  ["aHair", 3],
  ["aTop", 3],
  ["aBottom", 3],
  ["aAnim", 4],
  ["aLamp", 1],
] as const;
export type Name = (typeof LAYOUT)[number][0];
export type Dress = Record<Name, number[]>;
export const emptyDress = () => Object.fromEntries(LAYOUT.map(([name]) => [name, [] as number[]])) as Dress;

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const push = (list: number[], hex: number) => list.push(toLinear(((hex >> 16) & 255) / 255), toLinear(((hex >> 8) & 255) / 255), toLinear((hex & 255) / 255));

/** Dresses one person into `out`: `shade` is the light under the roof, `lamp` how much stand-lamp light reaches them. */
export function dressPerson(rand: () => number, female: boolean, out: Dress, shade: number, lamp: number) {
  const pick = <T,>(list: T[]) => list[Math.floor(rand() * list.length)];
  const sleeves = rand() < 0.2 ? 0 : rand() < 0.75 ? 1 : 2;
  const legs = female ? (rand() < 0.3 ? 2 : rand() < 0.5 ? 1 : 0) : rand() < 0.45 ? 1 : 0;
  const style = sleeves + 3 * legs + 9 * Number(rand() < (female ? 0.08 : 0.25)) + 18 * Number(rand() < (female ? 0.6 : 0.05)) + 36 * Number(rand() < 0.5);
  push(out.aSkin, pick(SKINS));
  out.aSkin.push(style);
  push(out.aHair, pick(HAIRS));
  push(out.aTop, pick(TOPS));
  push(out.aBottom, legs === 1 ? pick(JEANS) : pick(BOTTOMS));
  // Phase, speed, move (clap, arms up, wave, bounce) and the shade under the roof.
  const roll = rand();
  out.aAnim.push(rand() * Math.PI * 2, 3.2 + rand() * 1.6, roll < 0.35 ? 0 : roll < 0.55 ? 1 : roll < 0.7 ? 2 : 3, shade);
  out.aLamp.push(lamp);
}