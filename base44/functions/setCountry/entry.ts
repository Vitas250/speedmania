import { caller, cleanCountry, playerOf, unauthorized } from '../../shared/leaderboard.ts';

// Sets the signed-in player's country, a two-letter code; its flag shows by their name on the leaderboards and in the menu.
export default async function (req) {
  try {
    const session = await caller(req);
    if (!session) return unauthorized();
    const { user, db } = session;
    const body = await req.json().catch(() => ({}));
    const country = cleanCountry(body.country);
    if (!country) return Response.json({ error: 'invalid' }, { status: 400 });

    const player = await playerOf(db, user.id);
    if (!player) return Response.json({ error: 'No username yet' }, { status: 404 });

    await db.Player.update(player.id, { country });
    return Response.json({ country });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}