// Gameix-owned. Helpers for verification.ts.
export type Key = { code: string; key: string; keyCode: number };
export type VerificationWindow = Window & typeof globalThis & { __gameix?: Record<string, unknown> };

const namedKeys: Record<string, [key: string, keyCode: number]> = {
  ArrowLeft: ["ArrowLeft", 37],
  ArrowUp: ["ArrowUp", 38],
  ArrowRight: ["ArrowRight", 39],
  ArrowDown: ["ArrowDown", 40],
  Enter: ["Enter", 13],
  Escape: ["Escape", 27],
  Tab: ["Tab", 9],
  Backspace: ["Backspace", 8],
  Space: [" ", 32],
  ShiftLeft: ["Shift", 16],
  ShiftRight: ["Shift", 16],
};

/** A KeyboardEvent.code name (ArrowLeft, KeyW, Digit1, Space) or a single letter, digit or space. */
export function keyFor(name: string): Key | undefined {
  const code = name.length === 1 ? codeForCharacter(name) : name;
  if (code === undefined) return undefined;
  if (Object.hasOwn(namedKeys, code)) {
    const [key, keyCode] = namedKeys[code];
    return { code, key, keyCode };
  }
  const letter = /^Key([A-Z])$/.exec(code)?.[1];
  if (letter) return { code, key: letter.toLowerCase(), keyCode: letter.charCodeAt(0) };
  const digit = /^Digit(\d)$/.exec(code)?.[1];
  if (digit) return { code, key: digit, keyCode: digit.charCodeAt(0) };
  return undefined;
}

function codeForCharacter(character: string) {
  if (character === " ") return "Space";
  if (/^[a-z]$/i.test(character)) return `Key${character.toUpperCase()}`;
  if (/^\d$/.test(character)) return `Digit${character}`;
  return undefined;
}

export function keyEvent(win: VerificationWindow, type: string, { code, key, keyCode }: Key, shiftKey: boolean) {
  const event = new win.KeyboardEvent(type, { code, key, shiftKey, bubbles: true, cancelable: true });
  // Phaser reads keyCode, which a synthetic event leaves at 0.
  for (const name of ["keyCode", "which"]) Object.defineProperty(event, name, { get: () => keyCode });
  return event;
}

export const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Resolves to `timedOut` when the predicate's promise outlives `ms`. */
export async function settle(predicate: () => unknown, ms: number, timedOut: symbol) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(predicate),
      new Promise((resolve) => (timer = setTimeout(() => resolve(timedOut), ms))),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
