import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { createThreeRuntime } from "./runtime.ts";
import { createHudState } from "./state.ts";
import Hud from "./Hud.tsx";
import { createGame, initialFacts, type Game as RaceGame, type GameActions, type Live } from "./game/sim.ts";
import "../../style.css";

export default function Game() {
  const host = useRef<HTMLDivElement>(null);
  const [state] = useState(() => createHudState(initialFacts()));
  const [live] = useState<Live>(() => ({ timer: null, speed: null, chat: null, map: null, touch: { steer: 0, accel: 0, brake: 0 } }));
  const [actions, setActions] = useState<GameActions | null>(null);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    state.replace(initialFacts());
    let game: RaceGame | undefined;
    const runtime = createThreeRuntime(element, {
      state,
      camera: new THREE.PerspectiveCamera(60, 1, 0.3, 4500),
      update: (delta) => game?.update(delta),
      onResize: ({ width, height }) => game?.resize(width, height),
    });
    try {
      game = createGame(runtime, state, live);
      game.resize(Math.max(1, element.clientWidth), Math.max(1, element.clientHeight));
    } catch (error) {
      runtime.dispose();
      throw error;
    }
    if (runtime.verification) runtime.verification.game = game.debug;
    // Dev-server preview shortcut: /?race=<track distance>&track=<number> opens straight into a run.
    const warp = import.meta.env.DEV ? new URLSearchParams(location.search).get("race") : null;
    if (warp !== null) {
      game.debug.startRace(Number(new URLSearchParams(location.search).get("track")) || undefined);
      game.debug.skipCountdown();
      if (Number(warp) > 0) game.debug.warpTo(Number(warp));
    }
    // Dev-server preview shortcut: with /?race, &match=rounds or &match=timeattack shows a sample server match on the HUD.
    const sample = import.meta.env.DEV ? new URLSearchParams(location.search).get("match") : null;
    if (warp !== null && (sample === "rounds" || sample === "timeattack")) {
      const names = ["speedy_k", "driftqueen", "VITAS", "nitro_dan", "loopmaster", "turbo_t", "Asaf", "Uri"];
      const rounds = sample === "rounds";
      game.debug.showMatch({
        mode: sample,
        track: 1,
        phase: rounds ? "running" : "open",
        ends: Date.now() + 222000,
        round: 3,
        rounds: 5,
        finishBy: rounds ? Date.now() + 12000 : null,
        entrants: names.map((_, i) => [i + 1, "racing"]),
        table: names.map((username, i) => ({ seat: i + 1, username, country: i % 3 ? "US" : "IL", total: 32 - i * 4, last: [10, 6, 0, 0, 4, 3, 0, 1][i], time: i < 7 ? 21218 + i * 300 : null })),
        results: [],
        podium: [],
        offset: 0,
        seat: 3,
        popup: rounds ? null : { id: 1, text: "New best · P3" },
      });
    }
    // Dev-server preview shortcut: /?screen=tracks opens straight on a menu screen.
    const screen = import.meta.env.DEV ? new URLSearchParams(location.search).get("screen") : null;
    if (screen === "tracks" || screen === "garage" || screen === "settings" || screen === "multiplayer") game.actions.go(screen);
    // With &track=<number> the campaign screen opens on that track's card; &medals opens its medals view.
    if (screen === "tracks") {
      game.debug.selectTrack(Number(new URLSearchParams(location.search).get("track")));
      if (new URLSearchParams(location.search).has("medals")) game.actions.showBoards(false);
    }
    // Dev-server preview shortcut: &profile=<username> shows the signed-in screens with sample standings;
    // an empty &profile= shows the username step, and &signin the sign-in a signed-out visitor meets.
    const profile = import.meta.env.DEV ? new URLSearchParams(location.search).get("profile") : null;
    if (profile) {
      const names = ["Vela.Kite", "north_arc", "Juno-7", "Brakeless", "Okapi", "Tarn", "Mica_22", "Halden", "Pip.Rally", "Quillon", "Sora-K", profile, "Ibex", "Lumen"];
      const flags = ["US", "IL", "NP", "BR", "JP", "DE", "CH", "GB", "FR", "CA", "KR", "IL", "SE", null];
      const top = names.map((username, i) => ({ rank: i + 1, username, country: flags[i], time: 21340 + i * 217, online: i % 5 === 1 }));
      // Racing on the track: the players marked on the table, and two with no time on it.
      const racing = [...top.filter((row) => row.online).map((row) => row.username), "Rook_17", "Zephyr"];
      game.debug.showProfile({
        account: { state: "ready", username: profile, country: "IL" },
        ranks: { 1: 12, 2: 3, 3: 148 },
        board: { track: 1, top, me: top[11], racing },
        boardState: "ready",
        busy: [1, 8, 13],
      });
    } else if (profile === "") game.debug.showProfile({ account: { state: "unnamed", username: null } });
    else if (import.meta.env.DEV && new URLSearchParams(location.search).has("signin")) {
      game.debug.showProfile({ account: { state: "signedOut", username: null } });
    }
    setActions(game.actions);
    return () => {
      setActions(null);
      runtime.dispose();
    };
  }, [state, live]);
  return (
    <div id="game-shell" onPointerDownCapture={() => actions?.unlockAudio()} onKeyDownCapture={() => actions?.unlockAudio()}>
      <div id="game" ref={host} />
      <Hud state={state} actions={actions} live={live} />
    </div>
  );
}