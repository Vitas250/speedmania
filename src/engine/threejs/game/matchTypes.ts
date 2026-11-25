/** The two always-on multiplayer servers, by room id. */
export type ServerId = "rounds" | "timeattack";
export const SERVERS: ServerId[] = ["rounds", "timeattack"];
export const SERVER_MAX = 16;
/** Multiplayer is open in the editor's preview and the published game. */
export const MULTIPLAYER_OPEN = true;
export const SERVER_NAMES: Record<ServerId, string> = { rounds: "Rounds", timeattack: "Time attack" };

/** A line of a server's table, its round results or its podium. `seat` is null for a player no longer on the server. */
export interface MatchRow {
  seat: number | null;
  username: string;
  country: string | null;
  /** Rounds: points in all, and from the last round. */
  total?: number;
  last?: number;
  /** Time attack: best time this track. Round results: the finish time, null for none. */
  time?: number | null;
  /** Round results: finish place, null when the player did not finish, and the points it scored. */
  pos?: number | null;
  points?: number;
}

export type RoundsPhase = "countdown" | "running" | "results" | "standings" | "podium";
export type AttackPhase = "open" | "overtime" | "podium";

/** The match as the server sends it. All times are on the server's clock, in ms. */
export interface MatchMessage {
  type: "match";
  mode: ServerId;
  now: number;
  track: number;
  phase: RoundsPhase | AttackPhase;
  ends: number;
  table: MatchRow[];
  podium: MatchRow[];
  round?: number;
  rounds?: number;
  goAt?: number;
  finishBy?: number | null;
  /** Rounds: each player in the round, by seat, and how they stand in it. */
  entrants?: Array<[number, "racing" | "finished" | "out"]>;
  results?: MatchRow[];
}

export type FromMatch =
  | MatchMessage
  /** Time attack: this player's finish, and their place on the ranking. */
  | { type: "best"; time: number; improved: boolean; pos: number }
  /** A finish time the server would not take. */
  | { type: "rejected" }
  /** A ping's answer: its send time on the player's clock, and the server's clock as it answered. */
  | { type: "pong"; t: number; now: number };

export type ToMatch =
  | { type: "finish"; time: number; splits: number[] }
  | { type: "giveup" }
  | { type: "start" }
  | { type: "abort" }
  /** The phase's end has passed with no word: asks the server for the match as it now stands. */
  | { type: "sync" }
  /** Asks for the server's clock: `t` is the player's own clock as it is sent. */
  | { type: "ping"; t: number };

/** The match as the HUD shows it. `offset` turns the page's clock into the server's: server time = Date.now() + offset. */
export interface MatchFacts extends Omit<MatchMessage, "type" | "now"> {
  offset: number;
  /** The player's own seat, for their highlighted row. */
  seat: number;
  /** Time attack's "New best · P3", shown briefly; a new id shows it again. */
  popup: { id: number; text: string } | null;
}

/** What the lobby shows of a server. */
export interface ServerStatus {
  mode: ServerId;
  track: number;
  phase: string;
  players: number;
  max: number;
}