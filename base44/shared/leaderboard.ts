// Rules shared by the leaderboard functions: who is calling, what a username and a posted run must look like.
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';

// Champion time in milliseconds and checkpoint count per track.
// Mirrors the game's track list: change both together when a track is re-timed or re-laid.
export const TRACKS = {
  1: [19350, 2], 2: [21400, 2], 3: [21850, 2],
  4: [32050, 3], 5: [31350, 3], 6: [32550, 3],
  7: [31850, 4], 8: [37350, 4], 9: [36250, 4],
  10: [37300, 4], 11: [38200, 4], 12: [37650, 4],
  13: [48000, 5], 14: [52950, 5], 15: [51350, 5],
};

/** Whoever is calling, signed in or not (then `user` is null), and the records and ghost files these functions reach for them. */
export async function visitor(req) {
  const base44 = createClientFromRequest(req);
  const user = await base44.auth.me().catch((e) => (e.status === 401 ? null : Promise.reject(e)));
  return { user, db: base44.asServiceRole.entities, files: base44.asServiceRole.integrations.Core };
}

/** The signed-in caller and the records they may reach through these functions, or null. */
export async function caller(req) {
  const session = await visitor(req);
  return session.user ? session : null;
}

export const unauthorized = () => Response.json({ error: 'Unauthorized' }, { status: 401 });

/** 3 to 24 letters, digits, dots, dashes or underscores, starting with a letter or digit. */
export function cleanUsername(raw) {
  const username = typeof raw === 'string' ? raw.trim() : '';
  return /^[A-Za-z0-9][A-Za-z0-9._-]{2,23}$/.test(username) ? { username, key: username.toLowerCase() } : null;
}

/** A country as a two-letter code in capitals, or null. */
export function cleanCountry(raw) {
  return typeof raw === 'string' && /^[A-Z]{2}$/.test(raw) ? raw : null;
}

/** The country of each of these users, by user id; users without one are left out. */
export async function countriesOf(db, userIds) {
  const ids = [...new Set(userIds)];
  if (!ids.length) return new Map();
  const players = await db.Player.filter({ user_id: { $in: ids } }, 'created_date', ids.length + 10);
  return new Map(players.filter((player) => player.country).map((player) => [player.user_id, player.country]));
}

/** A run counts when it names a real track, passes every checkpoint in order and is not implausibly short. */
export function validRun(run) {
  const def = run && TRACKS[run.track];
  if (!def || !Number.isInteger(run.time) || !Array.isArray(run.splits)) return false;
  if (run.time < (def[0] * 2) / 3 || run.time > 3600000) return false;
  if (run.splits.length !== def[1] + 1 || run.splits[def[1]] !== run.time) return false;
  return run.splits.every((split, i) => Number.isInteger(split) && split > (i ? run.splits[i - 1] : 0));
}

export async function playerOf(db, userId) {
  const found = await db.Player.filter({ user_id: userId }, 'created_date', 1);
  return found[0] ?? null;
}

/** Position of a time on a track: one more than the number of faster times. */
export async function rankOf(db, track, time) {
  return 1 + (await db.TrackTime.count({ track, time: { $lt: time } }));
}

/** A player's fastest posted time on a track, or null. */
export async function bestOf(db, userId, track) {
  const found = await db.TrackTime.filter({ track, user_id: userId }, 'time', 1);
  return found[0] ?? null;
}

// A race's list of players counts while its room confirmed it this recently; the room does so every minute.
const RACE_FRESH_MS = 180000;

/** The users racing online right now, by track number, as each race's room last reported; a track with nobody on it is left out. */
export async function racingNow(db) {
  const rooms = await db.RaceRoom.filter({ seen: { $gt: Date.now() - RACE_FRESH_MS } }, '-seen', 50);
  const tracks = new Map();
  for (const room of rooms) {
    if (!room.user_ids?.length) continue;
    tracks.set(room.track, new Set([...(tracks.get(room.track) ?? []), ...room.user_ids]));
  }
  return tracks;
}

/** Whether the account holds the ghost of a posted time: a replay file of that very run. */
export const hasGhost = (row) => Boolean(row.ghost) && row.ghost_time === row.time;

/**
 * A ghost is the car's pose, six numbers, at GO and at every 0.05 s of the run after it.
 * It counts when it covers the run it is for; runs over five minutes keep none. Mirrors the game's replay format.
 */
export function validGhost(replay, time) {
  if (!Array.isArray(replay) || replay.length % 6 || time > 300000) return false;
  const poses = replay.length / 6;
  const steps = time / 50;
  return poses >= steps - 1 && poses <= steps + 3 && replay.every(Number.isFinite);
}

// The largest ghost file read: a five-minute run, with room to spare.
const GHOST_BYTES = 500000;

/** The replay a ghost file in private storage holds; rejects when the file cannot be read or is too large to be one. */
export async function readGhost(files, uri) {
  const { signed_url } = await files.CreateFileSignedUrl({ file_uri: uri, expires_in: 60 });
  const file = await fetch(signed_url, { signal: AbortSignal.timeout(10000) });
  if (!file.ok || Number(file.headers.get('content-length')) > GHOST_BYTES) throw new Error('Ghost file unavailable');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > GHOST_BYTES) throw new Error('Ghost file unavailable');
  // Ghosts are saved gzipped; older ones are plain JSON.
  const gzipped = bytes[0] === 0x1f && bytes[1] === 0x8b;
  const text = gzipped ? await unzip(bytes) : new TextDecoder().decode(bytes);
  if (text.length > GHOST_BYTES * 4) throw new Error('Ghost file unavailable');
  return JSON.parse(text);
}

async function unzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(stream).text();
}

/** A car colour as #rrggbb, or null. */
export function cleanColor(raw) {
  return typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw) ? raw.toLowerCase() : null;
}

/** Runs tasks a few at a time; the first failure stops the rest. */
export async function inBatches(tasks, size = 6) {
  for (let i = 0; i < tasks.length; i += size) await Promise.all(tasks.slice(i, i + size).map((task) => task()));
}