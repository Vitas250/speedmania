import { caller, cleanUsername, playerOf, unauthorized } from '../../shared/leaderboard.ts';

// Changes the signed-in player's username to one no other player holds, compared without regard to case.
// With check set it only answers whether the name is free and changes nothing.
export default async function (req) {
  try {
    const session = await caller(req);
    if (!session) return unauthorized();
    const { user, db } = session;
    const body = await req.json().catch(() => ({}));
    const name = cleanUsername(body.username);
    if (!name) return Response.json({ error: 'invalid' }, { status: 400 });

    const player = await playerOf(db, user.id);
    if (!player) return Response.json({ error: 'No username to change' }, { status: 404 });

    const taken = async () =>
      (await db.Player.filter({ username_key: name.key }, 'created_date', 10)).some((other) => other.user_id !== user.id);
    if (await taken()) return Response.json({ error: 'taken' }, { status: 409 });
    if (body.check) return Response.json({ available: true });

    await db.Player.update(player.id, { username: name.username, username_key: name.key });
    // Another player can take the name in the same instant: this one then goes back to the name it had.
    if (await taken()) {
      await db.Player.update(player.id, { username: player.username, username_key: player.username_key });
      return Response.json({ error: 'taken' }, { status: 409 });
    }
    // The leaderboard rows carry the name; renaming to the same name again repairs them if this step failed.
    await db.TrackTime.updateMany({ user_id: user.id }, { $set: { username: name.username } });
    return Response.json({ username: name.username });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}