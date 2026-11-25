import { base44 } from "../../../api/base44Client.js";
import { OFFLINE } from "../../../lib/backend.js";

/** No backend: the game plays offline and makes no online calls. */
export const offline = OFFLINE;

/** A finished run as the leaderboard takes it: checkpoint times, then the finish time. */
export interface Run {
  track: number;
  time: number;
  splits: number[];
}

/** The account's best run on a track; `ghost` when the account holds that run's replay. */
export interface OnlineTime extends Run {
  ghost: boolean;
}

export interface BoardRow {
  rank: number;
  username: string;
  /** The player's country as a two-letter code, when they have set one. */
  country?: string | null;
  time: number;
  /** The player is racing on this track online right now. */
  online?: boolean;
  /** The account holds this run's replay, so its ghost can be raced and watched. */
  ghost?: boolean;
}

/** A best run's ghost as the account holds it: the replay and the car's colours on it (null when never saved). */
export interface SavedGhost {
  time: number;
  replay: number[];
  paint?: string | null;
  accent?: string | null;
}

/** A track's fastest times, the player's own position and the usernames of everyone racing on it online right now. */
export interface Board {
  track: number;
  top: BoardRow[];
  me: BoardRow | null;
  racing: string[];
}

const call = async <T>(name: string, payload: object = {}) => (await base44.functions.invoke(name, payload)).data as T;

/** HTTP status of a failed call, when it has one. */
export const status = (error: unknown) => (error as { status?: number } | null)?.status;

/** What a failed call says went wrong, when it says so. */
export const message = (error: unknown) => (error as { message?: string } | null)?.message;

export const signedIn = () => base44.auth.hasToken();
export const signOut = () => base44.auth.logout(window.location.href);
/** Signs in with an email and password; the calls after it carry the session. */
export const signIn = (email: string, password: string) => base44.auth.loginViaEmailPassword(email, password);
/** Leaves for Google's sign-in and comes back to the game signed in. */
export const signInWithGoogle = () => base44.auth.loginWithProvider("google", "/");
/** Creates an account; a 6-digit code goes to the email, and the account opens once it is confirmed. */
export const register = (email: string, password: string) => base44.auth.register({ email, password });
/** Confirms a new account's email with its code, which signs the player in. */
export async function verifyEmail(email: string, otpCode: string) {
  const result = (await base44.auth.verifyOtp({ email, otpCode })) as { access_token?: string } | null;
  if (!result?.access_token) throw new Error("Could not confirm the code. Try again.");
  base44.auth.setToken(result.access_token);
}
export const resendCode = (email: string) => base44.auth.resendOtp(email);
export const requestPasswordReset = (email: string) => base44.auth.resetPasswordRequest(email);

/** Posts the runs that beat the player's online bests; answers with their username and country, their online best on each track and its rank. */
export const sync = (runs: Run[], look: { paint: string; accent: string }) =>
  call<{ username: string | null; country?: string | null; ranks: Record<number, number>; times: OnlineTime[] }>("syncPlayer", { runs, paint: look.paint, accent: look.accent });
/** Keeps the replay of the player's best run on a track with their account: uploaded to private storage, then tied to that time. */
export async function saveGhost(track: number, time: number, replay: number[], colors: { paint: string; accent: string }) {
  // Gzipped: a run's poses shrink to about a third.
  const zipped = await new Response(new Blob([JSON.stringify(replay)]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
  const file = new File([zipped], `ghost-${track}.json.gz`, { type: "application/gzip" });
  const { file_uri } = await base44.integrations.Core.UploadPrivateFile({ file });
  return call<{ saved: true }>("saveGhost", { track, time, ghost: file_uri, paint: colors.paint, accent: colors.accent });
}
/** The replay of a best run on a track, with its time and colours: the player's own, or with `username` that player's. Rejects with 404 when there is none. */
export const loadGhost = (track: number, username?: string) => call<SavedGhost>("loadGhost", username === undefined ? { track } : { track, username });
export const claim = (username: string, country: string) => call<{ username: string }>("claimUsername", { username, country });
export const setCountry = (country: string) => call<{ country: string }>("setCountry", { country });
/** Rejects with 409 when another player holds the name, 400 when it is not a valid one. */
export const available = (username: string) => call<{ available: true }>("renameUsername", { username, check: true });
export const rename = (username: string) => call<{ username: string }>("renameUsername", { username });
/** A track's leaderboard, with the numbers of the tracks anyone is racing on online right now; a server not yet updated leaves those out. */
export const board = (track: number) => call<Board & { busy?: number[] }>("leaderboard", { track });
/** The best posted times on a track of the players with these usernames; a server not yet updated answers with the track's whole table instead. */
export const racerTimes = (track: number, players: string[]) =>
  call<{ times?: Record<string, number>; top?: BoardRow[]; me?: BoardRow | null }>("leaderboard", { track, players });
export const erase = () => call<{ deleted: true }>("deleteAccount");
/** Erases the player's posted times; the username stays. */
export const eraseTimes = () => call<{ deleted: true }>("deleteAccount", { timesOnly: true });