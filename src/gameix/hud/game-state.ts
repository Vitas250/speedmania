import type { GameStatus } from "./game-status";
import { createSharedState } from "./shared-state";

export type GameState = {
  status: GameStatus;
  objective: string;
};

export const gameState = createSharedState<GameState>({
  status: "loading",
  objective: "Preparing game",
});
