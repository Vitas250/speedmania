import { caller, cleanCountry, cleanUsername, playerOf, unauthorized } from '../../shared/leaderboard.ts';

// Gives the signed-in player a username no other player holds, compared without regard to case, and the country they picked with it.
export default async function (req) {
  try {
    const session = await caller(req);
    if (!session) return unauthorized();
    const { user, db } = session;
    const body = await req.json().catch(() => ({}));
    const name = cleanUsername(body.username);
    if (!name) return Response.json({ error: 'invalid' }, { status: 400 });

    const existing = await playerOf(db, user.id);
    if (existing) return Response.json({ username: existing.username });

    const taken = await db.Player.filter({ username_key: name.key }, 'created_date', 1);
    if (taken.length) return Response.json({ error: 'taken' }, { status: 409 });

    const country = cleanCountry(body.country);
    const created = await db.Player.create({
      user_id: user.id,
      username: name.username,
      username_key: name.key,
      ...(country ? { country } : {}),
    });
    // Two players can pass the check in the same instant: the earliest record keeps the name.
    const holders = await db.Player.filter({ username_key: name.key }, 'created_date', 10);
    const first = holders.reduce((a, b) =>
      a.created_date < b.created_date || (a.created_date === b.created_date && a.id < b.id) ? a : b, created);
    if (first.id !== created.id) {
      await db.Player.delete(created.id);
      return Response.json({ error: 'taken' }, { status: 409 });
    }
    return Response.json({ username: name.username });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}