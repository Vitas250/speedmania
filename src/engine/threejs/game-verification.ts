import { ThreejsVerificationAPI } from "../../gameix/threejs-verification.ts";
import type { ThreeRuntime } from "./runtime.ts";
import type { Game } from "./game/sim.ts";
import { inspectTrack, runBot } from "./game/bot.ts";
import { trackDef } from "./game/tracks.ts";

// Preview checks use it as window.__gameix.verification: add the game's facts and shortcuts (GAMEIX.md).
export class GameVerification extends ThreejsVerificationAPI<ThreeRuntime> {
  game?: Game["debug"];

  protected gameState(): object {
    return this.game?.state() ?? {};
  }

  /** Launches a race from any screen: the selected track, or the track with this number. */
  startRace(trackId?: number) {
    this.game?.startRace(trackId);
  }

  /** Ends the 3-2-1 countdown immediately. */
  skipCountdown() {
    this.game?.skipCountdown();
  }

  /** Places the car on the centerline at a track distance in metres. */
  warpTo(distance: number) {
    this.game?.warpTo(distance);
  }

  /** Completes the current run through every checkpoint and the finish. */
  win() {
    this.game?.finishNow();
  }

  /**
   * Drives a track to the finish with the test bot, off-screen, from the start or from a standing start at a distance,
   * and reports the run and the layout. `keyboard` drives as a precise player at a keyboard does: the run champion times are set from.
   */
  botRun(trackId: number, from?: number, keyboard = false) {
    const def = trackDef(trackId);
    return { track: def.name, run: runBot(def, from, keyboard), layout: inspectTrack(def) };
  }
}