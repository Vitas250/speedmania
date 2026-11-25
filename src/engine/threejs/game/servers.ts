import { base44 } from "../../../api/base44Client.js";
import { OFFLINE } from "../../../lib/backend.js";
import { SERVERS, type ServerId, type ServerStatus } from "./matchTypes.ts";

/** While the main menu or the Multiplayer screen is up, the servers' tracks and players are read this often. */
const POLL_MS = 5000;

interface Store {
  update(patch: { servers: Partial<Record<ServerId, ServerStatus>> }): void;
}

/** The lobby's view of both multiplayer servers. Asking never takes a seat on them. */
export function createServerList(hud: Store) {
  let at = -Infinity,
    busy = false;
  return {
    /** Reads both servers when the last read is old enough; `now` reads them at once. */
    poll(now = false) {
      const time = performance.now();
      // With no backend there are no servers to read.
      if (OFFLINE || busy || (!now && time - at < POLL_MS)) return;
      at = time;
      busy = true;
      void Promise.all(SERVERS.map((id) => base44.actors.MatchServer(id).status().catch(() => null)))
        .then((list) => hud.update({ servers: Object.fromEntries(list.filter((entry) => entry).map((entry) => [entry!.mode, entry!])) }))
        .finally(() => (busy = false));
    },
  };
}