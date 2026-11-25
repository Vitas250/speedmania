import type { Object3D } from "three";
import type { FromMatch, MatchFacts, MatchMessage, ServerId, ToMatch } from "./matchTypes.ts";
import { createServerClock } from "./serverClock.ts";

/** What the multiplayer servers need of the game. */
export interface MatchHost {
  getMatch(): MatchFacts | null;
  setMatch(match: MatchFacts | null): void;
  send(message: ToMatch): void;
  /** The player's seat on the server, 0 before it is known. */
  seat(): number;
  rivals: { only(seats: Set<number> | null): void; follow(seat: number): Object3D | null };
  /** Loads a track and shows the race on it, the car on the grid and nothing started. */
  showTrack(id: number): void;
  /** Starts a run: counting down to the server's GO in Rounds, on the player's own countdown in Time attack. */
  startRun(goAt?: number): void;
  /** Watches the race: the player's car leaves the road. */
  spectate(): void;
  /** Ends the player's run where it stands, if one is on. */
  stopRun(): void;
  /** Whether the player's car is in a run: counting down or racing, not finished. */
  running(): boolean;
  /** The track loaded in the race, or 0 outside one. */
  loadedTrack(): number;
  /** The server counted the player's finish: of this time in Time attack, the round's in Rounds (null). */
  counted(time: number | null): void;
}

/**
 * The player's side of a multiplayer server. The server owns the clock and the match; this follows it: it loads each
 * track, starts each run, puts players who are not in a round in the stands, and sends the server each start and finish.
 */
export function createMultiplayer(host: MatchHost) {
  let server: ServerId | null = null,
    // The run the server's match last started for this player: a track, round and GO in Rounds, a session in Time attack.
    runKey = "",
    popups = 0,
    syncedAt = 0;
  const clock = createServerClock();

  const match = () => host.getMatch();
  const entrant = (message: Pick<MatchMessage, "entrants">) => message.entrants?.find(([seat]) => seat === host.seat())?.[1];

  function rounds(message: MatchMessage, fresh: boolean) {
    const mine = entrant(message);
    // The server marks a finish it took, in time or in the late-finish window; a DNF is never marked.
    if (mine === "finished") host.counted(null);
    const live = message.phase === "countdown" || message.phase === "running";
    // In a round only its racers' cars show; those watching it are off the road.
    host.rivals.only(live ? new Set((message.entrants ?? []).filter(([, state]) => state !== "out").map(([seat]) => seat)) : null);
    if (message.phase === "countdown") {
      const key = `${message.track}:${message.round}:${message.goAt}`;
      // Each countdown starts once: the same one heard again, or after giving it up, changes nothing.
      if (mine === "racing" && key !== runKey) {
        runKey = key;
        host.startRun(message.goAt);
      } else if (!mine && fresh) host.spectate();
    } else if (message.phase === "running") {
      // Joined mid-round, or out of it: the stands until the next round.
      if (!mine || mine === "out") {
        if (fresh || host.running()) host.spectate();
      }
    } else if (host.running()) host.stopRun();
  }

  function timeAttack(message: MatchMessage, fresh: boolean) {
    host.rivals.only(null);
    if (message.phase === "open") {
      // Each track's session starts a run; joining mid-session races at once with the time left.
      const key = `${message.track}:${message.ends}`;
      if (fresh || key !== runKey) {
        runKey = key;
        host.startRun();
      }
    } else if (message.phase === "podium" && host.running()) host.stopRun();
  }

  return {
    get server() {
      return server;
    },
    join(id: ServerId) {
      server = id;
      runKey = "";
      clock.reset();
      host.setMatch(null);
    },
    leave() {
      server = null;
      host.rivals.only(null);
      host.setMatch(null);
    },
    /** The server's clock, in ms. */
    now: () => Date.now() + (match()?.offset ?? 0),
    receive(message: FromMatch) {
      if (!server) return;
      const current = match();
      if (message.type === "rejected") return;
      if (message.type === "pong") {
        clock.answer(message.t, message.now);
        if (current) host.setMatch({ ...current, offset: clock.offset() });
        return;
      }
      if (message.type === "best") {
        host.counted(message.time);
        if (message.improved && current) host.setMatch({ ...current, popup: { id: ++popups, text: `New best · P${message.pos}` } });
        return;
      }
      if (message.mode !== server) return;
      const { now, ...rest } = message;
      clock.heard(now);
      host.setMatch({ ...rest, offset: clock.offset(), seat: host.seat(), popup: current?.popup ?? null });
      // A new track, or the first word from the server: the race loads on it.
      const fresh = !current || host.loadedTrack() !== message.track;
      if (fresh) host.showTrack(message.track);
      if (message.mode === "rounds") rounds(message, fresh);
      else timeAttack(message, fresh);
    },
    /**
     * Restart in a race on a server. Rounds: gives the round up for no points, to watch until the next. Time attack: a new
     * run, while the session's time lasts.
     */
    restart() {
      const current = match();
      if (!current) return;
      if (current.mode === "rounds") {
        if ((current.phase === "countdown" || current.phase === "running") && entrant(current) === "racing") {
          host.send({ type: "giveup" });
          host.setMatch({ ...current, entrants: current.entrants?.map(([seat, state]) => [seat, seat === current.seat ? "out" : state]) });
          host.spectate();
        }
      } else if (current.phase === "open") host.startRun();
    },
    /** Every frame: a phase still shown well past its end asks the server again, at most every two seconds. */
    watch() {
      const current = match();
      if (!server || !current) return;
      // The server's clock, by the round trip of a ping now and then.
      const sent = clock.due();
      if (sent !== null) host.send({ type: "ping", t: sent });
      const now = Date.now();
      if (now + current.offset < current.ends + 1500 || now - syncedAt < 2000) return;
      syncedAt = now;
      host.send({ type: "sync" });
    },
    /** The player's run reached GO: Time attack starts its clock on the server. */
    go() {
      if (match()?.mode === "timeattack") host.send({ type: "start" });
    },
    finish(time: number, splits: number[]) {
      host.send({ type: "finish", time, splits });
    },
    /** In Time attack a run left unfinished after the time is up no longer holds the track open. */
    abandon() {
      if (match()?.mode === "timeattack") host.send({ type: "abort" });
    },
    /** The car a spectator follows: the best-placed player still in the round. */
    leader() {
      const current = match();
      if (!current) return null;
      const states = new Map(current.entrants ?? []);
      for (const row of current.table) {
        if (!row.seat || row.seat === current.seat || !states.has(row.seat) || states.get(row.seat) === "out") continue;
        const car = host.rivals.follow(row.seat);
        if (car) return car;
      }
      for (const [seat, state] of current.entrants ?? []) {
        const car = seat !== current.seat && state !== "out" ? host.rivals.follow(seat) : null;
        if (car) return car;
      }
      return null;
    },
  };
}