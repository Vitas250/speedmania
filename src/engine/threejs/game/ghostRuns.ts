import { reachFinish, showsRun } from "./ghost.ts";
import * as online from "./online.ts";
/** A player with no Style colours stored races and is watched in the STYLE screen's white paint and white accent swatches. */
export const NO_STYLE = { paint: "#f2f5fa", accent: "#ffffff" };

/** A record's run, ready to race or watch: its replay and the car's colours on it. */
export interface GhostRun {
  username: string;
  time: number;
  replay: number[];
  paint: string;
  accent: string;
}

/**
 * Other players' record runs, fetched from the leaderboard only when asked for and kept for the rest of the session.
 * A run is known by its track, username and record time, so a beaten record fetches the new one.
 */
export function createGhostLibrary() {
  const asked = new Map<string, Promise<GhostRun | null>>(),
    done = new Map<string, GhostRun>();
  const key = (track: number, username: string, time: number) => `${track}:${username}:${time}`;
  return {
    /** The run already fetched, or null while it is not. */
    peek: (track: number, username: string, time: number) => done.get(key(track, username, time)) ?? null,
    /** Fetches the run, once; null when it cannot be had. A failed fetch is tried again the next time it is asked for. */
    load(track: number, username: string, time: number) {
      const id = key(track, username, time);
      const known = asked.get(id);
      if (known) return known;
      const request = online
        .loadGhost(track, username)
        .then((found): GhostRun | null =>
          // Only the run of this row's record: a server that answers with another run is turned down.
          found.time === time && showsRun(found.replay, found.time)
            ? { username, time: found.time, replay: reachFinish(found.replay, found.time), paint: found.paint || NO_STYLE.paint, accent: found.accent || NO_STYLE.accent }
            : null,
        )
        .catch(() => null)
        .then((run) => {
          if (run) done.set(id, run);
          else asked.delete(id);
          return run;
        });
      asked.set(id, request);
      return request;
    },
  };
}

export type GhostLibrary = ReturnType<typeof createGhostLibrary>;