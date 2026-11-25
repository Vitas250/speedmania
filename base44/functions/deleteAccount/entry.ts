import { caller, unauthorized } from '../../shared/leaderboard.ts';

// Erases the caller's leaderboard times and frees their username; with `timesOnly` the username stays.
export default async function (req) {
  try {
    const session = await caller(req);
    if (!session) return unauthorized();
    const { user, db } = session;
    // Times first: if this stops half-way the username still exists and the player can try again.
    const { timesOnly } = await req.json().catch(() => ({}));
    await db.TrackTime.deleteMany({ user_id: user.id });
    if (timesOnly !== true) await db.Player.deleteMany({ user_id: user.id });
    return Response.json({ deleted: true });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}