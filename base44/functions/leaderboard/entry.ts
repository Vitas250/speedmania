import { TRACKS, cleanUsername, countriesOf, hasGhost, racingNow, rankOf, visitor } from '../../shared/leaderboard.ts';

// The most usernames asked about at once: two full races. Every line carries its player's country for the flag.
const ASKED = 32;

// The 50 fastest times on a track, as usernames, countries and times, each marked when its player is racing on that track online right now,
// with the numbers of the tracks anyone is racing on. Anyone may read it, signed in or not; a signed-in caller also gets
// their own position and the usernames of everyone racing on the track.
// Asked about `players`, a list of usernames, it answers a signed-in caller with only those players' best times on the track,
// by username, for the race's live ranking.
export default async function (req) {
  try {
    const { user, db } = await visitor(req);
    const { track, players: asked } = await req.json().catch(() => ({}));
    if (!Number.isInteger(track) || !TRACKS[track]) return Response.json({ error: 'Unknown track' }, { status: 400 });

    if (asked !== undefined) {
      if (!Array.isArray(asked)) return Response.json({ error: 'players must be a list of usernames' }, { status: 400 });
      const names = [...new Set(asked.map((name) => cleanUsername(name)?.username).filter(Boolean))].slice(0, ASKED);
      const rows = user && names.length ? await db.TrackTime.filter({ track, username: { $in: names } }, 'time', 200) : [];
      // Fastest first: a player's first row is their best.
      const times = {};
      for (const row of rows) times[row.username] ??= row.time;
      return Response.json({ track, times });
    }

    const [found, mine, races] = await Promise.all([
      db.TrackTime.filter({ track }, 'time', 50),
      user ? db.TrackTime.filter({ track, user_id: user.id }, 'time', 1) : [],
      // Who is racing is an extra: the table still shows when it cannot be read.
      racingNow(db).catch(() => new Map()),
    ]);
    const racing = races.get(track) ?? new Set();
    // One line per player: fastest first, so a player's first row is their best.
    const players = new Set();
    const rows = found.filter((row) => !players.has(row.user_id) && players.add(row.user_id));
    const own = mine[0];
    const [rank, racers, countries] = await Promise.all([
      own ? rankOf(db, track, own.time) : 0,
      // Everyone racing here, with a time on the table or not, in alphabetical order: an extra like the marks.
      user && racing.size ? db.Player.filter({ user_id: { $in: [...racing] } }, 'username_key', 50).catch(() => []) : [],
      // The flags are an extra too: the table still shows without them.
      countriesOf(db, [...rows, ...(own ? [own] : [])].map((row) => row.user_id)).catch(() => new Map()),
    ]);
    // Equal times share a rank.
    const top = rows.map((row) => ({
      rank: rows.findIndex((other) => other.time === row.time) + 1,
      username: row.username,
      country: countries.get(row.user_id) ?? null,
      time: row.time,
      online: racing.has(row.user_id),
      // The account holds this run's replay: its ghost can be raced and watched.
      ghost: hasGhost(row),
    }));
    const me = own
      ? { rank, username: own.username, country: countries.get(own.user_id) ?? null, time: own.time, online: racing.has(own.user_id), ghost: hasGhost(own) }
      : null;
    const busy = [...races.keys()].sort((a, b) => a - b);
    return Response.json({ track, top, me, racing: [...new Set(racers.map((player) => player.username))], busy });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}