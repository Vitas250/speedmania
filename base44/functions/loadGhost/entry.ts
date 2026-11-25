import { bestOf, caller, cleanUsername, hasGhost, playerOf, readGhost, unauthorized } from '../../shared/leaderboard.ts';

// The ghost of a best run on a track: that run's time, its replay and the car's colours on it.
// The caller's own by default; with `username`, that player's, for the in-game records table to race or watch.
export default async function (req) {
  try {
    const session = await caller(req);
    if (!session) return unauthorized();
    const { user, db, files } = session;
    const { track, username } = await req.json().catch(() => ({}));
    if (!Number.isInteger(track)) return Response.json({ error: 'Unknown track' }, { status: 400 });
    if (username !== undefined && !cleanUsername(username)) return Response.json({ error: 'Invalid username' }, { status: 400 });

    const row = username === undefined
      ? await bestOf(db, user.id, track)
      : (await db.TrackTime.filter({ track, username: cleanUsername(username).username }, 'time', 1))[0] ?? null;
    if (!row || !hasGhost(row)) return Response.json({ error: 'No ghost saved' }, { status: 404 });
    // The colours the player picked on the Style screen; the run's own when they have none on their account.
    const [replay, player] = await Promise.all([readGhost(files, row.ghost), playerOf(db, row.user_id)]);
    // Each colour on its own: one not stored comes back null, and the game shows the Style screen's white for it.
    return Response.json({ time: row.time, replay, paint: player?.paint || row.paint || null, accent: player?.accent || row.accent || null });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}