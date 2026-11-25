import { caller, cleanColor, hasGhost, inBatches, playerOf, rankOf, unauthorized, validRun } from '../../shared/leaderboard.ts';

// Saves any of the caller's runs that beat their posted best, then returns their username, their best time on each track,
// its rank and whether the account holds that run's ghost, with the player's country (null when none is set).
export default async function (req) {
  try {
    const session = await caller(req);
    if (!session) return unauthorized();
    const { user, db } = session;
    const body = await req.json().catch(() => ({}));
    const runs = Array.isArray(body.runs) ? body.runs.slice(0, 30) : [];

    const player = await playerOf(db, user.id);
    if (!player) return Response.json({ username: null, country: null, ranks: {}, times: [] });
    // The car colours picked on the Style screen, for the player's ghosts and watched runs on other devices.
    const paint = cleanColor(body.paint),
      accent = cleanColor(body.accent);
    const look = paint && accent && (paint !== player.paint || accent !== player.accent) ? () => db.Player.update(player.id, { paint, accent }) : null;

    // Fastest first, so the first row seen for a track is the one to keep.
    const rows = await db.TrackTime.filter({ user_id: user.id }, 'time', 200);
    const best = new Map();
    const tasks = look ? [look] : [];
    for (const row of rows) {
      if (best.has(row.track)) tasks.push(() => db.TrackTime.delete(row.id));
      else best.set(row.track, { id: row.id, time: row.time, splits: row.splits, ghost: hasGhost(row) });
    }
    const seen = new Set();
    for (const run of runs) {
      if (!validRun(run) || seen.has(run.track)) continue;
      seen.add(run.track);
      const { track, time, splits } = run;
      const row = best.get(track);
      if (!row) {
        best.set(track, { time, splits, ghost: false });
        tasks.push(() => db.TrackTime.create({ user_id: user.id, username: player.username, track, time, splits }));
      } else if (time < row.time) {
        row.time = time;
        row.splits = splits;
        // The ghost on file is of the slower run.
        row.ghost = false;
        tasks.push(() => db.TrackTime.update(row.id, { time, splits }));
      }
    }
    await inBatches(tasks);

    const ranks = {};
    await inBatches([...best].map(([track, row]) => async () => {
      ranks[track] = await rankOf(db, track, row.time);
    }));
    // The account's times, so every device shows the same personal bests and medals.
    const times = [...best].map(([track, { time, splits, ghost }]) => ({ track, time, splits, ghost }));
    return Response.json({ username: player.username, country: player.country ?? null, ranks, times });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}