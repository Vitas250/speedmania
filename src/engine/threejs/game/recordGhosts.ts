import * as THREE from "three";
import { reachFinish, showsRun } from "./ghost.ts";
import { createGhostLibrary, type GhostRun } from "./ghostRuns.ts";
import type { Board } from "./online.ts";
import { createPickedGhosts } from "./pickedGhosts.ts";
import type { Save } from "./storage.ts";
import type { WheelGeometry } from "./wheel.ts";

interface Store {
  getSnapshot(): { board: Board | null; account: { username: string | null } };
  update(patch: { ghostLoading: string[] }): void;
}

/**
 * The in-game records panel's runs: each row's run fetched once when its ghost is picked or it is watched, the row showing
 * it is on the way meanwhile, and the picked ghosts that race the player from each start.
 */
export function createRecordGhosts(
  scene: THREE.Scene,
  wheelGeometry: WheelGeometry,
  envMap: THREE.Texture,
  hud: Store,
  save: Save,
  picks: Record<number, string[]>,
  track: () => number,
  onServer: () => boolean,
) {
  const library = createGhostLibrary();
  const picked = createPickedGhosts(scene, wheelGeometry, envMap);
  const loading = new Set<string>(),
    asked = new Set<string>();

  /** The selected track's records row for a username, from the panel's table. */
  function boardRow(username: string) {
    const { board } = hud.getSnapshot();
    if (board?.track !== track()) return null;
    return [...board.top, board.me].find((row) => row?.username === username) ?? null;
  }

  /** A records row's run; null when the row has none. */
  function fetchRun(username: string): Promise<GhostRun | null> {
    const row = boardRow(username);
    if (!row?.ghost) return Promise.resolve(null);
    const ready = library.peek(track(), username, row.time);
    if (ready) return Promise.resolve(ready);
    loading.add(username);
    hud.update({ ghostLoading: [...loading] });
    return library.load(track(), username, row.time).finally(() => {
      loading.delete(username);
      hud.update({ ghostLoading: [...loading] });
    });
  }

  /** The player's own best run on the selected track, from this device, in their own colours. */
  function ownRun(username: string): GhostRun | null {
    const best = save.tracks[track()]?.best;
    if (!best || !showsRun(best.replay, best.time)) return null;
    return { username, time: best.time, replay: reachFinish(best.replay, best.time), paint: save.garage.paint, accent: save.garage.accent };
  }

  /** The runs picked for this track as they stand now, those already loaded: a pick made or dropped mid-run counts at once. */
  function pickedRuns(): GhostRun[] {
    if (onServer()) return [];
    const { board, account } = hud.getSnapshot();
    if (board?.track !== track()) return [];
    const me = board.me?.username ?? account.username;
    return (picks[track()] ?? []).flatMap((name) => {
      const row = name === me ? null : boardRow(name);
      if (!row?.ghost) return [];
      const run = library.peek(track(), name, row.time);
      // A pick whose run is not here yet, as after its record was beaten: fetched once, it joins as soon as it lands.
      const id = `${track()}:${name}:${row.time}`;
      if (!run && !asked.has(id)) {
        asked.add(id);
        void fetchRun(name);
      }
      return run ? [run] : [];
    });
  }

  return {
    fetchRun,
    ownRun,
    /** Each frame of a race: the picked ghosts stand at this race time. See createPickedGhosts. */
    update(time: number, shown: boolean, car: THREE.Vector3, eye: THREE.Vector3) {
      picked.update(pickedRuns(), time, shown, car, eye);
    },
    stats: picked.stats,
    hide: picked.hide,
    clear: picked.hide,
    dispose: picked.dispose,
  };
}