import type { GameStatus } from "../../gameix/hud/game-status.ts";

/** Local round facts only. makeInitial must create fresh nested state on every call. */
export type RoundStatus = Exclude<GameStatus, "loading">;

export function createRound<T extends object>(makeInitial: () => T) {
  const fresh = (): T & { status: RoundStatus } => ({ ...makeInitial(), status: "ready" });
  let state = fresh();
  return {
    get state() {
      return state;
    },
    start() {
      if (state.status !== "ready") return false;
      state.status = "playing";
      return true;
    },
    finish(result: "won" | "lost") {
      if (result !== "won" && result !== "lost") throw new Error("Expected won or lost.");
      if (state.status !== "playing") return false;
      state.status = result;
      return true;
    },
    reset() {
      state = fresh();
      return state;
    },
  };
}

/** A finite set of unique objective IDs; collect returns true only the first time. */
export function createObjective<Id>(ids: Iterable<Id>) {
  const remaining = new Set(ids);
  const total = remaining.size;
  return {
    collect: (id: Id) => remaining.delete(id),
    has: (id: Id) => remaining.has(id),
    get total() {
      return total;
    },
    get collected() {
      return total - remaining.size;
    },
    get complete() {
      return remaining.size === 0;
    },
  };
}
