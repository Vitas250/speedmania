import { fromLateReplay } from "./ghost.ts";

export type CameraMode = "chase" | "close" | "cockpit";
export type Quality = "low" | "medium" | "high";
export type GrassLevel = "low" | "medium" | "high";
export type Medal = "champion" | "gold" | "silver" | "bronze" | null;

export interface Settings {
  volume: number;
  engineVolume: number;
  muted: boolean;
  camera: CameraMode;
  ghost: boolean;
  quality: Quality;
  /** Low: the ground's grass texture only; medium and high: real blades round the camera too, out to 80 and 150 m. */
  grass: GrassLevel;
  /** 4x multisampled smoothing of edges. */
  antialias: boolean;
  /** Campaign tracks are raced in their online room: off, the player races alone and unseen, with leaderboards and ghosts as ever. */
  campaignOnline: boolean;
}

export interface Garage {
  paint: string;
  accent: string;
}

export interface BestRun {
  time: number;
  splits: number[];
  /** The run for the ghost to drive: the car's pose at GO and at every step after it. */
  replay: number[];
}

export interface TrackRecord {
  best: BestRun | null;
  previous: number | null;
}

export interface Save {
  /** One-time engine-volume reset; later player adjustments remain unchanged. */
  engineVolumeResetApplied: boolean;
  /**
   * One-time records reset for the game's new physics (Rapier): best times and ghosts set with the old physics are dropped
   * once; settings and the car's colours stay.
   */
  physicsRecordsResetApplied: boolean;
  settings: Settings;
  garage: Garage;
  /** Records by track number. */
  tracks: Record<number, TrackRecord>;
}

const KEY = "speedmania.save.v1";

/** The car's colours before the player picks any on the Style screen. */
export const DEFAULT_GARAGE: Garage = { paint: "#16357f", accent: "#ffffff" };

/** The campaign's RACE ONLINE switch shows only in the preview; in the published game every player races online. */
export const RACE_ONLINE_SWITCH = import.meta.env.DEV;

const defaults = (): Save => ({
  engineVolumeResetApplied: true,
  physicsRecordsResetApplied: true,
  settings: { volume: 0.8, engineVolume: 0.5, muted: false, camera: "chase", ghost: true, quality: "high", grass: "high", antialias: true, campaignOnline: true },
  garage: { ...DEFAULT_GARAGE },
  tracks: {},
});

/** A record as it was saved. Before replays were timed from GO, a best run kept its poses as `ghost`. */
interface SavedRecord {
  best?: (Omit<BestRun, "replay"> & { replay?: number[]; ghost?: number[] }) | null;
  previous?: number | null;
}

const record = (raw: SavedRecord | undefined): TrackRecord => {
  const best = raw?.best;
  return {
    best: best && Number.isFinite(best.time) ? { time: best.time, splits: best.splits, replay: best.replay ?? fromLateReplay(best.ghost ?? []) } : null,
    previous: typeof raw?.previous === "number" ? raw.previous : null,
  };
};

export function loadSave(): Save {
  const base = defaults();
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as (Partial<Omit<Save, "tracks">> & { tracks?: Record<number, SavedRecord> } & SavedRecord) | null;
    if (!raw) return base;
    const resetEngineVolume = raw.engineVolumeResetApplied !== true,
      resetRecords = raw.physicsRecordsResetApplied !== true;
    const engineVolume = resetEngineVolume ? base.settings.engineVolume : raw.settings?.engineVolume;
    const tracks: Record<number, TrackRecord> = {};
    if (!resetRecords) {
      for (const [id, entry] of Object.entries(raw.tracks ?? {})) tracks[Number(id)] = record(entry);
      // Saves from before the campaign hold Sunline Sprint's record at the top level.
      if (!raw.tracks && (raw.best || raw.previous != null)) tracks[1] = record(raw);
    }
    const save: Save = {
      ...base,
      settings: {
        ...base.settings, ...raw.settings,
        // With the switch hidden, a player who once turned it off races online again.
        campaignOnline: RACE_ONLINE_SWITCH ? (raw.settings?.campaignOnline ?? base.settings.campaignOnline) : true,
        engineVolume: typeof engineVolume === "number" && Number.isFinite(engineVolume)
          ? Math.max(0, Math.min(1, engineVolume)) : base.settings.engineVolume,
      },
      garage: { ...base.garage, ...raw.garage },
      tracks,
    };
    // Persist the new volume and marker together, even before the player changes a setting.
    // Other players' ghost picks last only for a visit: picks an older save still holds are dropped from it.
    if (resetEngineVolume || resetRecords || "ghosts" in raw) storeSave(save);
    return save;
  } catch {
    return base;
  }
}

export function storeSave(save: Save) {
  try {
    localStorage.setItem(KEY, JSON.stringify(save));
  } catch {
    // Storage can be unavailable; the run still counts for this session.
  }
}

export function formatTime(ms: number) {
  const total = Math.max(0, Math.round(ms));
  const minutes = Math.floor(total / 60000);
  const seconds = Math.floor((total % 60000) / 1000);
  const millis = total % 1000;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
}

export function formatDelta(ms: number) {
  return `${ms < 0 ? "-" : "+"}${(Math.abs(ms) / 1000).toFixed(3)}`;
}

/** Gold, silver and bronze sit 7%, 20% and 45% behind the champion time. */
export function medalTimes(champion: number) {
  return {
    champion,
    gold: Math.round(champion * 1.07),
    silver: Math.round(champion * 1.2),
    bronze: Math.round(champion * 1.45),
  };
}

export function medalFor(time: number | null | undefined, champion: number): Medal {
  if (time == null) return null;
  const times = medalTimes(champion);
  if (time <= times.champion) return "champion";
  if (time <= times.gold) return "gold";
  if (time <= times.silver) return "silver";
  if (time <= times.bronze) return "bronze";
  return null;
}