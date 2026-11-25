// Gameix-owned. Phaser-only, so Three.js games never import Phaser through the shared pause.
import type Phaser from "phaser";
import type { PauseHandler } from "./pause";

/** Default Phaser pause: freezes the running scenes (update, clock, tweens, input) and the playing sounds. */
export function pausePhaser(game: Phaser.Game): PauseHandler {
  const scenes = new Set<Phaser.Scene>();
  const sounds = new Set<Phaser.Sound.BaseSound>();
  // Only what is running now, so scenes and sounds the game paused itself stay paused.
  const pauseSounds = (playing: Phaser.Sound.BaseSound[]) => {
    for (const sound of playing) {
      // A scene's pause event may have paused it already; that pause belongs to the game.
      if (!sound.isPlaying) continue;
      sounds.add(sound);
      sound.pause();
    }
  };
  const pauseScenes = () => {
    const running = game.scene.getScenes(true);
    for (const scene of running) {
      scenes.add(scene);
      // scene.scene.pause() only queues until the next step, which a hidden iframe may skip before resume.
      game.scene.pause(scene);
    }
    return running.length > 0;
  };
  // Scenes started while paused, e.g. a scene picked in Studio, start paused along with the sounds they started.
  // Other sounds played while paused, such as pause-menu clicks, keep playing.
  // Sounds are read before scenes pause, since pausing emits the scenes' pause events and they may play a sound.
  const pauseLateScenes = () => {
    const playing = game.sound.getAllPlaying();
    if (pauseScenes()) pauseSounds(playing);
  };
  return {
    pause() {
      const playing = game.sound.getAllPlaying();
      pauseScenes();
      pauseSounds(playing);
      game.events.on("poststep", pauseLateScenes);
    },
    resume() {
      game.events.off("poststep", pauseLateScenes);
      for (const scene of scenes) {
        if (!game.scene.isPaused(scene)) continue;
        // Keys released while paused never saw their keyup.
        scene.input?.keyboard?.resetKeys();
        game.scene.resume(scene);
      }
      for (const sound of sounds) if (sound.isPaused) sound.resume();
      scenes.clear();
      sounds.clear();
    },
  };
}
