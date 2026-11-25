import type Phaser from "phaser";

export function installStudioRuntime(): void;

export function observePhaserGames(
  phaser: typeof Phaser,
  options?: { loadScene?: (id: string) => Promise<unknown> | undefined },
): void;
