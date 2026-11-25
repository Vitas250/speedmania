import type { GameStatus } from "../../gameix/hud/game-status.ts";
import { createSharedState } from "../../gameix/hud/shared-state.ts";

type HudFacts = { status: GameStatus; objective: string };

// A separate store per mounted game; publish discrete HUD facts, including the status both engines share.
export function createHudState<T extends HudFacts>(initial: T) {
  // Widens the initial literals, so the store accepts every status.
  return createSharedState<Omit<T, keyof HudFacts> & HudFacts>(initial);
}
