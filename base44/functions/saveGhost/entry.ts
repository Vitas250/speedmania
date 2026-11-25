import { bestOf, caller, cleanColor, hasGhost, readGhost, unauthorized, validGhost } from '../../shared/leaderboard.ts';

// Keeps the ghost of the caller's best run on a track with their account, so every device they sign in on can race it,
// and other players can race or watch it from the records table. The game uploads the replay to private storage and names
// the file here, with the car's paint and accent colours; it is kept only when it is a replay of that run.
export default async function (req) {
  try {
    const session = await caller(req);
    if (!session) return unauthorized();
    const { user, db, files } = session;
    const { track, time, ghost, paint, accent } = await req.json().catch(() => ({}));
    if (!Number.isInteger(track) || !Number.isInteger(time) || typeof ghost !== 'string' || !ghost || ghost.length > 500) {
      return Response.json({ error: 'Invalid ghost' }, { status: 400 });
    }

    // Only the run that stands as the caller's best keeps a ghost.
    const row = await bestOf(db, user.id, track);
    if (!row || row.time !== time) return Response.json({ error: 'Not your best time on this track' }, { status: 409 });
    if (hasGhost(row)) return Response.json({ saved: true });

    const replay = await readGhost(files, ghost).catch(() => null);
    if (!validGhost(replay, time)) return Response.json({ error: 'Invalid ghost' }, { status: 400 });
    const colors = {};
    if (cleanColor(paint)) colors.paint = cleanColor(paint);
    if (cleanColor(accent)) colors.accent = cleanColor(accent);
    await db.TrackTime.update(row.id, { ghost, ghost_time: time, ...colors });
    return Response.json({ saved: true });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}