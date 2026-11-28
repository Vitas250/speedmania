import { ThreejsVerificationAPI } from "../../gameix/threejs-verification.ts";
import type { ThreeRuntime } from "./runtime.ts";
import type { Game } from "./game/sim.ts";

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
}