import type { Connection } from "@base44/sdk";
import type { Object3D } from "three";
import { base44 } from "../../../api/base44Client.js";
import { SERVER_NAMES, type FromMatch, type ServerId, type ServerStatus, type ToMatch } from "./matchTypes.ts";

/** A player in the track's online race, as its room shows them. */
export interface RoomPlayer {
  /** The player's number in the room. */
  seat: number;
  username: string;
  /** The country of their flag, as a two-letter code. */
  country?: string | null;
  paint: string;
  accent: string;
}

/** Where a car stands, as ten numbers: its sender's clock in ms, position, rotation as a quaternion, steering and speed in m/s. */
export type Pose = number[];

export interface ChatLine {
  id: number;
  username: string;
  text: string;
}

export interface RoomNotice {
  id: number;
  username: string;
  joined: boolean;
  /** When the notice leaves the screen, on the page's clock. */
  until: number;
}

/** The track's online race as the HUD shows it. */
export interface RoomFacts {
  /** off: not in an online race. full: the track's race has no place left. */
  state: "off" | "connecting" | "live" | "full";
  /** Players in the race, this one included. */
  players: number;
  /** Who they are, in the order they joined. */
  roster: Array<{ seat: number; username: string; country: string | null }>;
  chat: ChatLine[];
  notices: RoomNotice[];
  /** The multiplayer server's name, or null in a track's own online race. */
  server: string | null;
}

export const roomFacts = (): RoomFacts => ({ state: "off", players: 0, roster: [], chat: [], notices: [], server: null });

/** Where the other players' cars are drawn. */
export interface RivalCars {
  /** Shows a car for each of these players and no other. */
  set(players: RoomPlayer[]): void;
  /** A car's newest pose. */
  pose(seat: number, pose: Pose): void;
}

type FromRoom =
  | { type: "you"; seat: number }
  | { type: "state"; players: RoomPlayer[]; cars: number[][] }
  | { type: "joined"; player: RoomPlayer }
  | { type: "left"; seat: number }
  | { type: "look"; seat: number; paint: string; accent: string }
  | { type: "poses"; cars: number[][] }
  | { type: "chat"; username: string; text: string }
  | { type: "refused"; reason: string };

type ToRoom =
  | { type: "look"; paint: string; accent: string }
  | { type: "pose"; pose: Pose }
  | { type: "chat"; text: string }
  | { type: "leave" };

declare module "@base44/sdk" {
  interface ActorRegistry {
    TrackRoom: { toClient: FromRoom; toServer: ToRoom; methods: Record<never, never> };
    // A multiplayer server: a track room's messages, and its match's.
    MatchServer: { toClient: FromRoom | FromMatch; toServer: ToRoom | ToMatch; methods: { status: () => ServerStatus | null } };
  }
}

interface Store {
  getSnapshot(): { room: RoomFacts };
  update(patch: { room: RoomFacts }): void;
}

/** The car's pose goes to the room 15 times a second. */
const SEND_MS = 66;
const NOTICE_MS = 6000;
const NOTICES = 4;
const CHAT_LINES = 60;
export const CHAT_LENGTH = 160;
/** A player may send this many chat messages in any CHAT_WINDOW_MS; the room holds to the same. */
const CHAT_BURST = 5,
  CHAT_WINDOW_MS = 10000;

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

/**
 * The player's place in the online race of the track they are driving: one room per track, where everyone sees the
 * others drive, chats, and hears who joins and leaves. `look` is the player's paint and accent.
 */
export function createRoom(hud: Store, rivals: RivalCars, look: () => { paint: string; accent: string }, onMatch: (message: FromMatch) => void) {
  // A track room's connection is typed as a server's: a server takes every message a track room does, and more.
  let connection: Connection<"MatchServer"> | null = null,
    // One per page load: a dropped connection takes its seat back, and two tabs never share one.
    connectionId: string | undefined,
    // The room's id: "track-<number>", or a server's.
    key = "",
    seat = 0,
    enteredAt = 0,
    sentAt = 0,
    told: Pose = [],
    resend = false,
    nextId = 0;
  const players = new Map<number, RoomPlayer>();
  const chatted: number[] = [];
  const facts = () => hud.getSnapshot().room;
  const show = (patch: Partial<RoomFacts>) => hud.update({ room: { ...facts(), ...patch } });
  /** How many are racing, and who. */
  const roster = () => ({
    players: players.size,
    roster: [...players.values()]
      .sort((a, b) => a.seat - b.seat)
      .map(({ seat, username, country }) => ({ seat, username, country: country ?? null })),
  });
  const showCars = () => rivals.set([...players.values()].filter((player) => player.seat !== seat));
  const notice = (username: string, joined: boolean) =>
    [...facts().notices, { id: ++nextId, username, joined, until: performance.now() + NOTICE_MS }].slice(-NOTICES);
  const place = (cars: number[][]) => {
    for (const [other, ...pose] of cars) if (other !== seat) rivals.pose(other, pose);
  };

  /** Ends the connection and shows the race as left, full or out of reach. */
  function close(state: RoomFacts["state"]) {
    connection?.close();
    connection = null;
    seat = 0;
    players.clear();
    rivals.set([]);
    hud.update({ room: { ...roomFacts(), state } });
  }

  function receive(from: Connection<"MatchServer">, message: FromRoom | FromMatch) {
    if (from !== connection) return;
    switch (message.type) {
      case "you":
        seat = message.seat;
        from.send({ type: "look", ...look() });
        break;
      case "state":
        players.clear();
        for (const player of message.players) players.set(player.seat, player);
        showCars();
        place(message.cars);
        // Everyone here has yet to see this car.
        resend = true;
        show({ state: "live", ...roster() });
        break;
      case "joined": {
        const { player } = message;
        players.set(player.seat, player);
        showCars();
        resend = true;
        show({ ...roster(), ...(player.seat !== seat && { notices: notice(player.username, true) }) });
        break;
      }
      case "left": {
        const player = players.get(message.seat);
        if (!player) break;
        players.delete(message.seat);
        showCars();
        show({ ...roster(), notices: notice(player.username, false) });
        break;
      }
      case "look": {
        const player = players.get(message.seat);
        if (!player) break;
        players.set(message.seat, { ...player, paint: message.paint, accent: message.accent });
        showCars();
        break;
      }
      case "poses":
        place(message.cars);
        break;
      case "chat":
        show({ chat: [...facts().chat, { id: ++nextId, username: message.username, text: message.text }].slice(-CHAT_LINES) });
        break;
      case "refused":
        close(message.reason === "full" ? "full" : "off");
        break;
      default:
        onMatch(message);
    }
  }

  /** Opens a connection to a room; `server` is the multiplayer server's name shown in the chat. */
  function open(opened: Connection<"MatchServer">, server: string | null) {
    enteredAt = performance.now();
    hud.update({ room: { ...roomFacts(), state: "connecting", server } });
    connection = opened;
    opened.subscribe((message) => receive(opened, message));
  }

  /** Leaves the race; the others hear of it at once. */
  function leave() {
    if (!connection && facts().state === "off") return;
    connection?.send({ type: "leave" });
    close("off");
  }

  return {
    /** Joins a track's race. Already in it, nothing changes; in another track's, the player leaves that one first. */
    enter(id: number) {
      if (connection && key === `track-${id}`) return;
      leave();
      key = `track-${id}`;
      const opened = base44.actors.TrackRoom(key).connect({ id: (connectionId ??= crypto.randomUUID()) });
      open(opened as unknown as Connection<"MatchServer">, null);
    },
    /** Joins a multiplayer server, leaving any race the player is in first. */
    join(server: ServerId) {
      if (connection && key === server) return;
      leave();
      key = server;
      open(base44.actors.MatchServer(server).connect({ id: (connectionId ??= crypto.randomUUID()) }), `${SERVER_NAMES[server]} server`);
    },
    /** Sends the server a match message. */
    send(message: ToMatch) {
      connection?.send(message);
    },
    /** The player's seat in the room, 0 before it is known. */
    seat: () => seat,
    leave,
    /**
     * Each frame of the race: clears notices that have had their time, and tells the room where the car is.
     * A spectator's car is not on the road: `quiet` sends nothing.
     */
    update(car: Object3D, steer: number, speed: number, quiet = false) {
      const now = performance.now();
      const { notices } = facts();
      if (notices.length && notices[0].until <= now) show({ notices: notices.filter((entry) => entry.until > now) });
      // Nobody to tell: alone in the race, or not in it yet.
      if (quiet || !connection || !seat || players.size < 2 || now - sentAt < SEND_MS) return;
      const { position, quaternion } = car;
      const pose = [
        Math.round(now - enteredAt),
        round(position.x, 2),
        round(position.y, 2),
        round(position.z, 2),
        round(quaternion.x, 4),
        round(quaternion.y, 4),
        round(quaternion.z, 4),
        round(quaternion.w, 4),
        round(steer, 2),
        round(speed, 1),
      ];
      // A car standing still has nothing new to tell, until someone joins who has not seen it.
      if (!resend && pose.every((value, i) => !i || value === told[i])) return;
      sentAt = now;
      told = pose;
      resend = false;
      connection.send({ type: "pose", pose });
    },
    /** Says something to the race. False when the race is not live or the player has sent too many messages too fast. */
    chat(text: string) {
      const now = performance.now();
      while (chatted.length && now - chatted[0] >= CHAT_WINDOW_MS) chatted.shift();
      if (!connection || facts().state !== "live" || chatted.length >= CHAT_BURST) return false;
      chatted.push(now);
      connection.send({ type: "chat", text: text.slice(0, CHAT_LENGTH) });
      return true;
    },
    dispose: leave,
    /** Facts for preview checks. */
    debug: () => ({ state: facts().state, room: connection ? key : "", seat, players: players.size }),
  };
}