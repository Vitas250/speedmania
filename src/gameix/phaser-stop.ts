// Gameix-owned. Phaser-only, like phaser-pause.ts.
import type Phaser from "phaser";

// The scene manager's stop ignores scenes mid-transition, so those shut down directly.
function shutDown(game: Phaser.Game, scene: Phaser.Scene) {
  if (scene.sys.isTransitioning()) scene.sys.shutdown();
  else game.scene.stop(scene);
}

// Runs every scene's handlers, then rethrows the first failure.
function shutDownAll(game: Phaser.Game) {
  const failures: unknown[] = [];
  for (const scene of game.scene.getScenes(false)) {
    try {
      shutDown(game, scene);
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length) throw failures[0];
}

function shutDownBooted(game: Phaser.Game) {
  try {
    shutDownAll(game);
  } catch (error) {
    // Throwing out of "ready" would skip Game.start(), whose first step runs the pending destroy.
    queueMicrotask(() => {
      throw error;
    });
  }
}

/** Destroys the game after a SHUTDOWN for every scene; `game.destroy()` alone emits only DESTROY. */
export function stopPhaser(game: Phaser.Game) {
  // A game stopped while booting creates its scenes on "ready", after the scene manager's own listener.
  if (!game.isRunning) game.events.once("ready", () => shutDownBooted(game));
  try {
    shutDownAll(game);
  } finally {
    game.destroy(true);
  }
}
