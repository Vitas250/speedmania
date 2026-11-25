import { GHOST_MAX_MS, showsRun } from "./ghost.ts";
import * as online from "./online.ts";
import { storeSave, type Save } from "./storage.ts";

/** Signed out: nobody drives until they sign in. Unnamed: signed in without a username. Offline: signed in, service unreachable. */
export interface Account {
  state: "signedOut" | "checking" | "unnamed" | "ready" | "offline";
  username: string | null;
  /** The player's country as a two-letter code, once they have set one. */
  country?: string | null;
}

export interface OnlineFacts {
  account: Account;
  /** The player's leaderboard position by track number. */
  ranks: Record<number, number>;
  board: online.Board | null;
  boardState: "loading" | "ready" | "failed";
  /** The numbers of the tracks anyone is racing on online right now, as last read with a leaderboard. */
  busy: number[];
  sync: "idle" | "busy" | "failed";
}

export type NameProblem = "taken" | "invalid" | "failed";

/** Why a step of signing in was refused, in the server's words; `unverified` when the account's email still waits for its code. */
export interface AuthProblem {
  message: string;
  unverified?: boolean;
}

const SIGNED_OUT: Account = { state: "signedOut", username: null };

/** What a refused username request says is wrong with the name. */
function nameProblem(error: unknown): NameProblem {
  const code = online.status(error);
  return code === 409 ? "taken" : code === 400 ? "invalid" : "failed";
}

function authProblem(error: unknown): AuthProblem {
  const message = online.message(error) || "Could not reach the server. Try again.";
  return { message, unverified: online.status(error) === 400 && /verif/i.test(message) };
}

/** With no backend the player drives straight away, as when the service cannot be reached. */
const OFFLINE_ACCOUNT: Account = { state: "offline", username: null };

export function onlineFacts(): OnlineFacts {
  return {
    account: online.offline ? OFFLINE_ACCOUNT : online.signedIn() ? { state: "checking", username: null } : SIGNED_OUT,
    ranks: {},
    board: null,
    boardState: "loading",
    busy: [],
    sync: "idle",
  };
}

interface Store {
  getSnapshot(): OnlineFacts;
  update(patch: Partial<OnlineFacts>): void;
}

/** The player's online profile: username, posted times and leaderboards. `onTimes` runs when the account's times replace ones saved on this device. */
export function createAccount(hud: Store, save: Save, onTimes: () => void) {
  let live = true,
    running = false,
    again = false,
    boardRequest = 0,
    timesRequest = 0;
  const account = () => hud.getSnapshot().account;
  const runs = () =>
    Object.entries(save.tracks).flatMap(([id, record]) =>
      record.best ? [{ track: Number(id), time: record.best.time, splits: record.best.splits }] : [],
    );

  /** The account's times are the player's on every device: one that beats this device's, or stands where it has none, is saved here, so medals and personal bests follow the account. */
  function adopt(times: online.Run[]) {
    let changed = false;
    for (const { track, time, splits } of times) {
      const record = (save.tracks[track] ??= { best: null, previous: null });
      if (record.best && record.best.time <= time) continue;
      // The run was driven on another device: a ghost saved here stays until that run's own arrives from the account.
      record.best = { time, splits, replay: record.best?.replay ?? [] };
      changed = true;
    }
    if (!changed) return;
    storeSave(save);
    onTimes();
  }

  // Ghosts sent or fetched since the game opened, as track:time; they go one at a time.
  const tried = new Set<string>();
  let ghosts: Promise<void> = Promise.resolve();

  /** Keeps each best run's ghost with the account: sends the ones driven on this device, fetches the ones driven on another. */
  async function shareGhosts(times: online.OnlineTime[]) {
    for (const { track, time, ghost } of times) {
      if (!live) return;
      const best = save.tracks[track]?.best,
        key = `${track}:${time}`;
      if (!best || best.time !== time || tried.has(key)) continue;
      const own = showsRun(best.replay, time);
      if (own === ghost || (own && time > GHOST_MAX_MS)) continue;
      tried.add(key);
      try {
        if (own) await online.saveGhost(track, time, best.replay, save.garage);
        else {
          const found = await online.loadGhost(track);
          // The best may have been beaten while its ghost was on the way.
          const current = save.tracks[track]?.best;
          if (current?.time === time && found.time === time && showsRun(found.replay, time)) {
            current.replay = found.replay;
            storeSave(save);
          }
        }
      } catch {
        // Tried again the next time the game opens.
      }
    }
  }

  /** Posts this device's best times and reads back the username, the account's times and their ranks; one request at a time. */
  async function sync() {
    if (online.offline || account().state === "signedOut") return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    hud.update({ sync: "busy" });
    try {
      // The Style screen's colours go with it, for this player's ghosts and watched runs on other players' screens.
      const reply = await online.sync(runs(), save.garage);
      const { username, ranks, times } = reply;
      if (!live) return;
      // A reply without the country field keeps the one already known, so a just-saved flag never drops.
      const country = "country" in reply ? (reply.country ?? null) : (account().country ?? null);
      adopt(times);
      ghosts = ghosts.then(() => shareGhosts(times));
      hud.update({ account: username ? { state: "ready", username, country } : { state: "unnamed", username: null }, ranks, sync: "idle" });
    } catch (error) {
      if (!live) return;
      // A rejected sign-in must sign in again; any other failure keeps the profile and is retried on the next sync.
      if (online.status(error) === 401) hud.update({ account: SIGNED_OUT, ranks: {}, sync: "idle" });
      else hud.update({ account: account().state === "checking" ? { state: "offline", username: null } : account(), sync: "failed" });
    } finally {
      running = false;
      if (again && live) {
        again = false;
        void sync();
      }
    }
  }

  /**
   * Posts a new best in the background, as sync does, trying again a few times while the service cannot be reached;
   * true once it has been posted. A best still unposted after that stays on this device and goes with the next sync.
   */
  async function postBest() {
    for (const wait of [2000, 6000, 20000, 0]) {
      await sync();
      while (running) await new Promise((resolve) => setTimeout(resolve, 100));
      if (!live || hud.getSnapshot().sync !== "failed") return live;
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    }
    return false;
  }

  /** Loads a track's leaderboard and who is racing on it; a newer request replaces an older one still on its way. A quiet load keeps what is shown until it answers. */
  async function loadBoard(track: number, quiet = false) {
    const request = ++boardRequest;
    if (online.offline) {
      hud.update({ board: null, boardState: "failed", busy: [] });
      return;
    }
    if (!quiet) hud.update({ board: null, boardState: "loading" });
    try {
      // The tracks with racers on them outlast the table, which empties while the next track's loads.
      // A server not yet updated answers without them: then no track is marked, as when nobody is racing.
      const { busy = [], ...board } = await online.board(track);
      if (live && request === boardRequest) hud.update({ board, boardState: "ready", busy });
    } catch {
      // A table already shown stays through a quiet load that fails.
      if (live && request === boardRequest && !hud.getSnapshot().board) hud.update({ boardState: "failed", busy: [] });
    }
  }

  /** The best posted times on a track of the players in its race, by username; null when they could not be read or a newer request has replaced this one. */
  async function racerTimes(track: number, players: string[]) {
    const request = ++timesRequest;
    if (online.offline) return null;
    try {
      const { times, top = [], me } = await online.racerTimes(track, players);
      if (!live || request !== timesRequest) return null;
      // A server not yet updated answers with the track's whole table: the times are read from its lines.
      return times ?? Object.fromEntries([...top, ...(me ? [me] : [])].map((row) => [row.username, row.time]));
    } catch {
      return null;
    }
  }

  /** Erases the player's posted times, keeping the username; false when the service could not be reached. */
  async function eraseTimes() {
    // A sync still on its way would post the times again.
    while (running) await new Promise((resolve) => setTimeout(resolve, 100));
    try {
      await online.eraseTimes();
    } catch {
      return false;
    }
    if (live) hud.update({ ranks: {}, board: null, boardState: "loading" });
    return true;
  }

  /** One step of signing in: resolves with why it was refused, or null. A step that signs the player in then reads their profile. */
  async function attempt(step: () => Promise<unknown>, entering = false): Promise<AuthProblem | null> {
    try {
      await step();
    } catch (error) {
      return authProblem(error);
    }
    if (entering && live) {
      hud.update({ account: { state: "checking", username: null } });
      void sync();
    }
    return null;
  }

  return {
    sync,
    postBest,
    loadBoard,
    racerTimes,
    eraseTimes,
    /** Preview checks: shows these facts as the profile; a leaderboard still on its way does not replace them, the next one asked for does. */
    preview(facts: Partial<OnlineFacts>) {
      boardRequest++;
      hud.update(facts);
    },
    dispose: () => void (live = false),
    actions: {
      /** Resolves with why the sign-in was refused, or null once the player is in and their profile is being read. */
      signIn: (email: string, password: string) => attempt(() => online.signIn(email, password), true),
      signInWithGoogle: online.signInWithGoogle,
      /** Resolves with why the account was refused, or null once its confirmation code is in the mail. */
      register: (email: string, password: string) => attempt(() => online.register(email, password)),
      /** Resolves with why the code was refused, or null once it has opened the account and signed the player in. */
      verifyEmail: (email: string, code: string) => attempt(() => online.verifyEmail(email, code), true),
      resendCode: (email: string) => attempt(() => online.resendCode(email)),
      /** Asks for a reset link; the answer is the same whether or not an account uses the email. */
      requestPasswordReset: (email: string) => attempt(() => online.requestPasswordReset(email)).then(() => null),
      signOut: online.signOut,
      /** Resolves with what is wrong with the name, or null once it belongs to the player. */
      async claimUsername(name: string, country: string): Promise<NameProblem | null> {
        try {
          const { username } = await online.claim(name, country);
          if (live) hud.update({ account: { state: "ready", username, country } });
          void sync();
          return null;
        } catch (error) {
          return nameProblem(error);
        }
      },
      /** Resolves with what is wrong with a new name, or null when the player can take it; changes nothing. */
      async checkUsername(name: string): Promise<NameProblem | null> {
        try {
          await online.available(name);
          return null;
        } catch (error) {
          return nameProblem(error);
        }
      },
      /** Resolves with what is wrong with the name, or null once the player's username and posted times carry it. */
      async renameUsername(name: string): Promise<NameProblem | null> {
        try {
          const { username } = await online.rename(name);
          if (live) hud.update({ account: { ...account(), state: "ready", username } });
          return null;
        } catch (error) {
          return nameProblem(error);
        }
      },
      /** Resolves true once the player's flag is this country's; the leaderboards show it from their next read. */
      async setCountry(code: string) {
        try {
          const { country } = await online.setCountry(code);
          if (live) hud.update({ account: { ...account(), country } });
          return true;
        } catch {
          return false;
        }
      },
      /** Erases the username and online times, then signs out; false when the service could not be reached. */
      async deleteProfile() {
        try {
          await online.erase();
        } catch {
          return false;
        }
        online.signOut();
        return true;
      },
    },
  };
}