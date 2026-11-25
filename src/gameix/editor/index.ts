import { installIdleVerification } from "../verification";

// Scene ids come from Studio; without a path separator they can only name a file inside src/scenes.
const importScene = (id: string) =>
  /[/\\]/.test(id)
    ? Promise.reject(new Error(`Invalid scene id "${id}".`))
    : import(/* @vite-ignore */ `/src/scenes/${encodeURIComponent(id)}.scene.ts`);

// Settles once the Studio bridge observes Phaser.Game; resolves immediately in production builds.
export const editorReady: Promise<void> = import.meta.env.DEV
  ? Promise.all([import("phaser"), import("./bridge.js")])
      .then(([{ default: Phaser }, { installStudioRuntime, observePhaserGames }]) => {
        installStudioRuntime();
        observePhaserGames(Phaser, {
          // Imported by URL, not import.meta.glob: Base44's dev server can keep serving a stale glob after scenes are added.
          loadScene: importScene,
        });
      })
      .catch((error: unknown) => console.warn("Gameix editor bridge unavailable", error))
  : Promise.resolve();

// Dev server only, from page load, so preview checks can wait for the game to start.
if (import.meta.env.DEV) installIdleVerification(window);
