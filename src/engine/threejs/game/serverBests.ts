import { storeSave, type Save } from "./storage.ts";

/** A finished run on a multiplayer server, waiting for the server to say it counted. */
interface ServerRun {
  track: number;
  time: number;
  splits: number[];
  replay: number[];
  at: number;
}

/** An unanswered finish is forgotten after this long: the server took it as nothing (a DNF, or a run it never started). */
const ANSWER_MS = 60000;

/**
 * Personal bests set on the Rounds and Time attack servers. A finish the server counts is kept as the track's best on this
 * device exactly as a campaign best is, when it beats it, and posted to the leaderboard by the account's own sync, whose
 * server keeps it only when it beats the stored best. Its ghost then goes with the account as a campaign best's does.
 */
export function createServerBests(save: Save, post: () => Promise<boolean>, onSaved: () => void) {
  let waiting: ServerRun[] = [];

  /** Keeps the run as the track's best when it beats it; true when it did. */
  function keep(run: ServerRun) {
    const record = (save.tracks[run.track] ??= { best: null, previous: null });
    if (record.best && record.best.time <= run.time) return false;
    record.best = { time: run.time, splits: run.splits, replay: run.replay };
    storeSave(save);
    onSaved();
    void post();
    return true;
  }

  return {
    /** A run crossed the finish line with every checkpoint passed; it is sent to the server and waits here for its answer. */
    finished(run: Omit<ServerRun, "at">) {
      const now = performance.now();
      waiting = [...waiting.filter((entry) => now - entry.at < ANSWER_MS), { ...run, at: now }];
    },
    /**
     * The server counted a finish. Time attack names its time; a Rounds round counts one finish per player, its latest.
     * Each counted finish is kept once: a repeated answer finds nothing waiting.
     */
    counted(time: number | null) {
      const run = time === null ? waiting.at(-1) : waiting.find((entry) => entry.time === time);
      waiting = time === null ? [] : waiting.filter((entry) => entry !== run);
      return run ? keep(run) : false;
    },
    /** A new Rounds round: a finish from an earlier one that the server never counted is dropped. */
    clear() {
      waiting = [];
    },
  };
}