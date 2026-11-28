import { Actor } from 'base44:runtime/actors';

// The two always-on multiplayer servers, by room id: "rounds" and "timeattack". Each loops through the 15 campaign tracks
// in order and owns the clock: every phase has a server end time that all players count down to. Cars pass through each
// other and are driven on each player's own device; the server passes on where they are, as the track rooms do, and
// takes finish times only after the same checks as the leaderboard, plus a check against its own clock.

const MODES = { rounds: 'Rounds', timeattack: 'Time attack' };
const TRACK_COUNT = 15;
const MAX_PLAYERS = 16;

// Champion time in ms and checkpoint count per track: mirrors the leaderboard's list (shared/leaderboard.ts).
const TRACKS = {
  1: [19350, 2], 2: [21400, 2], 3: [21850, 2],
  4: [32050, 3], 5: [31350, 3], 6: [32550, 3],
  7: [31850, 4], 8: [37350, 4], 9: [36250, 4],
  10: [37300, 4], 11: [38200, 4], 12: [37650, 4],
  13: [48000, 5], 14: [52950, 5], 15: [51350, 5],
};

// Rounds
const ROUNDS_PER_TRACK = 5;
const WIN_POINTS = 50;
const POINTS = [10, 6, 4, 3, 2, 1];
// Before GO: room to load a new track, less between rounds on the same one. The 3-2-1 takes the last 2.1 s.
const FIRST_COUNTDOWN_MS = 7000;
const NEXT_COUNTDOWN_MS = 4500;
// Once the first player finishes, the others have this long; whoever has not finished by then is DNF.
const FINISH_WINDOW_MS = 20000;
// The round standings stay up this long after the round ends.
const RESULTS_MS = 10000;
const PODIUM_MS = 8000;

// Time attack
const SESSION_MS = 5 * 60000;
// The track's standings stay up this long before the next track.
const STANDINGS_MS = 20000;

// A finish time must agree with the server's clock: no faster than the time since the run started allows, and not
// far slower than it either (frame hitches and the network can hold a client's clock back a little).
const CLOCK_AHEAD_MS = 2000;
const CLOCK_BEHIND_MS = 8000;

// As the track rooms: a dropped socket keeps its seat this long; poses go out together at most this often.
const GRACE_MS = 10000;
const FLUSH_MS = 40;
const POSE_SIZE = 10;
const CHAT_LENGTH = 160;
const CHAT_BURST = 6;
const CHAT_WINDOW_MS = 10000;
const COLOR = /^#[0-9a-f]{6}$/i;
// Catching up a server nobody has looked at for a long while: past this many phases it starts afresh from now.
const CATCH_UP = 500;

/** A run counts when it passes every checkpoint in order and is not implausibly short: the leaderboard's own rule. */
function validRun(track, time, splits) {
  const def = TRACKS[track];
  if (!def || !Number.isInteger(time) || !Array.isArray(splits)) return false;
  if (time < (def[0] * 2) / 3 || time > 3600000) return false;
  if (splits.length !== def[1] + 1 || splits[def[1]] !== time) return false;
  return splits.every((split, i) => Number.isInteger(split) && split > (i ? splits[i - 1] : 0));
}

/** The longest a round may run when nobody finishes: three times the champion time, at least a minute and a half. */
const roundLimit = (track) => Math.max(90000, TRACKS[track][0] * 3);
const nextTrack = (track) => (track % TRACK_COUNT) + 1;
const pointsFor = (place) => POINTS[place - 1] ?? 1;

/** What the server shows of a player. Connection ids and user ids never leave it. */
const shown = ({ seat, username, country, paint, accent }) => ({ seat, username, country: country ?? null, paint, accent });

export default class MatchServer extends Actor {
  static callable = ['status'];

  // conn.id -> { seat, userId, username, country, paint, accent, gone }
  players = new Map();
  nextSeat = 1;
  // The match: see fresh(). Persisted at every change of phase, score or time.
  match = null;
  poses = new Map();
  unsent = new Set();
  sentAt = 0;
  flushTimer = null;
  phaseTimer = null;
  chatted = new Map();
  wakeAt = 0;

  get mode() {
    return MODES[this.instanceId] ? this.instanceId : null;
  }

  async handleStart() {
    const saved = await this.storage.get('players');
    if (saved) this.players = new Map(saved);
    this.match = (await this.storage.get('match')) ?? null;
    this.wakeAt = (await this.storage.get('wakeAt')) ?? 0;
    this.nextSeat = Math.max(0, ...[...this.players.values()].map((player) => player.seat)) + 1;
    // A wake keeps the sockets attached without running handleConnect again: the seats are squared with them here.
    const attached = new Set(this.getConnections().map((conn) => conn.id));
    const now = Date.now();
    for (const [id, player] of this.players) player.gone = attached.has(id) ? 0 : player.gone || now;
    if (this.mode) await this.tick();
  }

  /** The lobby's view of the server, for anyone: its track, phase and how many are in it. */
  async status() {
    if (!this.mode) return null;
    await this.tick();
    return { mode: this.mode, track: this.match.track, phase: this.match.phase, players: this.players.size, max: MAX_PLAYERS };
  }

  async handleConnect(conn) {
    const userId = conn.identity?.type === 'authenticated' ? conn.identity.userId : null;
    if (!userId || !this.mode) return this.refuse(conn, 'closed');
    await this.tick();
    let player = this.players.get(conn.id);
    if (player && player.userId !== userId) return this.refuse(conn, 'closed');
    if (!player) {
      if (this.players.size >= MAX_PLAYERS) return this.refuse(conn, 'full');
      const profile = await this.profileOf(userId).catch(() => null);
      if (!profile) return this.refuse(conn, 'closed');
      player = this.players.get(conn.id);
      if (!player && this.players.size >= MAX_PLAYERS) return this.refuse(conn, 'full');
      if (!player) {
        player = { seat: this.nextSeat++, userId, username: profile.username, country: profile.country, paint: '#1f5fd6', accent: '#ffffff', gone: 0 };
        this.players.set(conn.id, player);
        this.admit(player);
        conn.send({ type: 'you', seat: player.seat });
        this.broadcast({ type: 'joined', player: shown(player) });
        this.sendState(conn);
        await this.save();
        this.broadcastMatch();
        return this.arm();
      }
    }
    player.gone = 0;
    conn.send({ type: 'you', seat: player.seat });
    this.sendState(conn);
    conn.send(this.matchMessage());
    await this.savePlayers();
    await this.arm();
  }

  async handleMessage(conn, msg) {
    if (typeof msg !== 'object' || msg === null) return;
    const player = this.players.get(conn.id);
    if (!player) return;
    player.gone = 0;
    // The server's clock for the player to set theirs by, answered at once, before anything that could hold it up.
    if (msg.type === 'ping') {
      if (Number.isFinite(msg.t)) conn.send({ type: 'pong', t: msg.t, now: Date.now() });
      return;
    }
    // Any word from a player catches up a phase whose end has passed, should a wake have been missed.
    if (this.match && this.match.ends <= Date.now()) await this.tick();
    if (msg.type === 'pose') return this.takePose(player, msg.pose);
    // A player whose phase has run out asks again: the match as it now stands.
    if (msg.type === 'sync') {
      await this.tick();
      return conn.send(this.matchMessage());
    }
    if (msg.type === 'chat') return this.takeChat(conn, player, msg.text);
    if (msg.type === 'look') return this.takeLook(player, msg.paint, msg.accent);
    if (msg.type === 'leave') return this.leave([conn.id]);
    await this.tick();
    if (msg.type === 'finish') await this.takeFinish(conn, player, msg.time, msg.splits);
    else if (msg.type === 'giveup') await this.takeGiveUp(player);
    else if (msg.type === 'start') await this.takeStart(player);
    else if (msg.type === 'abort') await this.takeAbort(player);
  }

  async handleClose(conn) {
    const player = this.players.get(conn.id);
    if (!player || player.gone) return;
    player.gone = Date.now();
    await this.savePlayers();
    await this.arm();
  }

  async handleWake(key) {
    if (!key.startsWith('tick')) return;
    this.wakeAt = 0;
    await this.tick();
  }

  refuse(conn, reason) {
    conn.send({ type: 'refused', reason });
    conn.reject(4001, reason);
  }

  sendState(conn) {
    conn.send({
      type: 'state',
      players: [...this.players.values()].map(shown),
      cars: [...this.poses].map(([seat, pose]) => [seat, ...pose]),
    });
  }

  async profileOf(userId) {
    const [player] = await this.client.asServiceRole.entities.Player.filter({ user_id: userId }, 'created_date', 1);
    return player?.username ? { username: player.username, country: player.country ?? null } : null;
  }

  // ---- The match ----

  /** A new match on a track, at its first phase from `at`. */
  fresh(track, at, scores = {}) {
    if (this.mode === 'rounds') {
      return { track, phase: 'countdown', ends: at + FIRST_COUNTDOWN_MS, goAt: at + FIRST_COUNTDOWN_MS, round: 1, finishBy: null, entrants: this.entrantsNow(), scores, results: [], podium: [], podiumKind: null };
    }
    return { track, phase: 'open', ends: at + SESSION_MS, bests: {}, runs: {}, podium: [] };
  }

  /** Everyone seated, as racing in the round about to start. */
  entrantsNow() {
    const entrants = {};
    for (const player of this.players.values()) entrants[player.userId] = { state: 'racing', time: null };
    return entrants;
  }

  /** A newcomer's place: a score line in Rounds, and a seat in a round that has yet to start. */
  admit(player) {
    const match = this.match;
    if (this.mode !== 'rounds' || !match) return;
    const line = (match.scores[player.userId] ??= { username: player.username, country: player.country, total: 0, last: 0 });
    line.username = player.username;
    line.country = player.country;
    if (match.phase === 'countdown') match.entrants[player.userId] ??= { state: 'racing', time: null };
  }

  /** Runs every phase whose end has passed, sweeps out players gone past their grace, and arms the next wake. */
  async tick() {
    if (!this.mode) return;
    const now = Date.now();
    let changed = false;
    if (!this.match) {
      this.match = this.fresh(1, now);
      for (const player of this.players.values()) this.admit(player);
      changed = true;
    }
    const over = [...this.players].filter(([, player]) => player.gone && now - player.gone >= GRACE_MS).map(([id]) => id);
    if (over.length) {
      await this.leave(over, false);
      changed = true;
    }
    if (this.mode === 'rounds' && this.match.phase === 'running' && this.roundDone()) {
      this.match.ends = Math.min(this.match.ends, now);
    }
    if (this.mode === 'timeattack' && this.match.phase === 'overtime' && !Object.keys(this.match.runs).length) {
      this.match.ends = Math.min(this.match.ends, now);
    }
    let steps = 0;
    while (this.match.ends <= now) {
      if (++steps > CATCH_UP) {
        this.match = this.fresh(nextTrack(this.match.track), now);
        for (const player of this.players.values()) this.admit(player);
        break;
      }
      this.advance(this.match.ends);
      changed = true;
    }
    if (changed) {
      await this.saveMatch();
      this.broadcastMatch();
    }
    await this.arm();
  }

  /** Moves the match on from the phase that ended `at`. */
  advance(at) {
    const match = this.match;
    if (this.mode === 'rounds') {
      if (match.phase === 'countdown') {
        match.phase = 'running';
        match.ends = match.goAt + roundLimit(match.track);
        // Nobody to race the round: it ends at once.
        if (this.roundDone()) match.ends = at;
      } else if (match.phase === 'running') {
        this.score();
        match.phase = 'results';
        match.ends = at + RESULTS_MS;
      } else if (match.phase === 'results' || match.phase === 'standings') {
        const winner = this.standings().find((line) => line.total >= WIN_POINTS);
        // A track runs round after round until someone reaches the winning points; then, with no podium, a new match on the next track.
        if (winner) {
          for (const line of Object.values(match.scores)) Object.assign(line, { total: 0, last: 0 });
          match.track = nextTrack(match.track);
          this.startRound(at, 1, FIRST_COUNTDOWN_MS);
        } else this.startRound(at, match.round + 1, NEXT_COUNTDOWN_MS);
      } else if (match.phase === 'podium') {
        // A match won starts again from nothing; either way the next track loads.
        if (match.podiumKind === 'winner') for (const line of Object.values(match.scores)) Object.assign(line, { total: 0, last: 0 });
        match.track = nextTrack(match.track);
        this.startRound(at, 1, FIRST_COUNTDOWN_MS);
      }
      return;
    }
    // When the time is up the track ends at once: runs still on the road do not count.
    if (match.phase === 'open' || match.phase === 'overtime') {
      match.phase = 'podium';
      match.runs = {};
      // The track's standings: every player on the server, those with no time after the rest.
      match.podium = this.ranking();
      match.ends = at + STANDINGS_MS;
    } else if (match.phase === 'podium') {
      this.match = this.fresh(nextTrack(match.track), at);
    }
  }

  startRound(at, round, wait) {
    const match = this.match;
    Object.assign(match, { phase: 'countdown', round, goAt: at + wait, ends: at + wait, finishBy: null, entrants: this.entrantsNow(), results: [], podium: [], podiumKind: null });
  }

  /** Every entrant has finished or given up. */
  roundDone() {
    return Object.values(this.match.entrants).every((entry) => entry.state !== 'racing');
  }

  /** Points by finish order; whoever did not finish scores nothing. */
  score() {
    const match = this.match;
    for (const line of Object.values(match.scores)) line.last = 0;
    match.results = this.roundRows(true);
    for (const row of match.results) {
      const line = match.scores[row.userId];
      line.last = row.points;
      line.total += row.points;
    }
  }

  /** The round's finishers by time, with the points their place scores; once the round is over, the DNFs after them. */
  roundRows(over) {
    const match = this.match;
    const rows = Object.entries(match.entrants)
      .filter(([userId, entry]) => entry.state === 'finished' && match.scores[userId])
      .sort((a, b) => a[1].time - b[1].time)
      .map(([userId, entry], i) => ({ userId, pos: i + 1, time: entry.time, points: pointsFor(i + 1) }));
    if (over) {
      for (const [userId, entry] of Object.entries(match.entrants)) {
        if (entry.state !== 'finished' && match.scores[userId]) rows.push({ userId, pos: null, time: null, points: 0 });
      }
    }
    return rows;
  }

  /** The score lines of the players seated now, most points first. */
  standings() {
    const seated = new Map([...this.players.values()].map((player) => [player.userId, player.seat]));
    // While the round runs, its finishers' points count at once, as on the round standings.
    const live = new Map(this.match.phase === 'running' ? this.roundRows(false).map((row) => [row.userId, row.points]) : []);
    // Every player on the server, in the order they joined; one with no score yet has 0 points.
    const scores = this.match.scores ?? {};
    return [...this.players.values()]
      .filter((player, i, all) => all.findIndex((other) => other.userId === player.userId) === i)
      .map(({ userId, username, country }) => {
        const line = scores[userId];
        return { userId, seat: seated.get(userId), username, country: country ?? null, total: (line?.total ?? 0) + (live.get(userId) ?? 0), last: live.get(userId) ?? line?.last ?? 0 };
      })
      // Equal points keep the join order.
      .sort((a, b) => b.total - a.total || b.last - a.last);
  }

  /** Time attack: the seated players by best time this track, those without one last. */
  ranking() {
    const bests = this.match.bests ?? {};
    return [...this.players.values()]
      .filter((player, i, all) => all.findIndex((other) => other.userId === player.userId) === i)
      .map((player) => ({ userId: player.userId, seat: player.seat, username: player.username, country: player.country ?? null, time: bests[player.userId]?.time ?? null }))
      // Equal times, and players with none, keep the order they joined the server in.
      .sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity) || 0);
  }

  /** Where a finish time sits on this track's ranking. */
  placeOf(userId) {
    return this.ranking().findIndex((line) => line.userId === userId) + 1;
  }

  /** A finish time agrees with the server's clock for a run that started at `startAt`. */
  inTime(time, startAt) {
    const ran = Date.now() - startAt;
    return time <= ran + CLOCK_AHEAD_MS && time >= ran - CLOCK_BEHIND_MS;
  }

  async takeFinish(conn, player, time, splits) {
    const match = this.match;
    const fair = validRun(match.track, time, splits);
    if (this.mode === 'rounds') {
      const entry = match.entrants[player.userId];
      if (match.phase !== 'running' || entry?.state !== 'racing') return;
      if (!fair || !this.inTime(time, match.goAt)) return conn.send({ type: 'rejected' });
      entry.state = 'finished';
      entry.time = time;
      // The round ends once nobody is left racing; otherwise the first finish starts the others' countdown.
      if (this.roundDone()) match.ends = Date.now();
      else if (match.finishBy === null) {
        match.finishBy = Math.min(match.ends, Date.now() + FINISH_WINDOW_MS);
        match.ends = match.finishBy;
      }
      await this.saveMatch();
      this.broadcastMatch();
      return this.tick();
    }
    const startAt = match.runs[player.userId];
    if (startAt === undefined || (match.phase !== 'open' && match.phase !== 'overtime')) return;
    delete match.runs[player.userId];
    if (!fair || !this.inTime(time, startAt)) {
      conn.send({ type: 'rejected' });
    } else {
      const best = match.bests[player.userId];
      const improved = !best || time < best.time;
      if (improved) match.bests[player.userId] = { time };
      conn.send({ type: 'best', time, improved, pos: this.placeOf(player.userId) });
    }
    if (match.phase === 'overtime' && !Object.keys(match.runs).length) match.ends = Date.now();
    await this.saveMatch();
    this.broadcastMatch();
    await this.tick();
  }

  async takeGiveUp(player) {
    const entry = this.match.entrants?.[player.userId];
    if (this.mode !== 'rounds' || entry?.state !== 'racing') return;
    entry.state = 'out';
    if (this.match.phase === 'running' && this.roundDone()) this.match.ends = Date.now();
    await this.saveMatch();
    this.broadcastMatch();
    await this.tick();
  }

  /** Time attack: a run starts at its GO; a restart is a new start. New runs wait for the next track once the time is up. */
  async takeStart(player) {
    if (this.mode !== 'timeattack' || this.match.phase !== 'open') return;
    this.match.runs[player.userId] = Date.now();
    await this.saveMatch();
  }

  async takeAbort(player) {
    if (this.mode !== 'timeattack' || this.match.runs[player.userId] === undefined) return;
    delete this.match.runs[player.userId];
    if (this.match.phase === 'overtime' && !Object.keys(this.match.runs).length) this.match.ends = Date.now();
    await this.saveMatch();
    await this.tick();
  }

  /** The match as every player sees it: server times, rows by seat and username, never user ids. */
  matchMessage() {
    const match = this.match;
    const strip = ({ userId, ...line }) => line;
    const base = { type: 'match', mode: this.mode, now: Date.now(), track: match.track, phase: match.phase, ends: match.ends, podium: match.podium.map(strip) };
    if (this.mode === 'rounds') {
      const seats = new Map([...this.players.values()].map((player) => [player.userId, player.seat]));
      const names = match.scores;
      return {
        ...base,
        round: match.round,
        rounds: ROUNDS_PER_TRACK,
        goAt: match.goAt,
        finishBy: match.finishBy,
        entrants: Object.entries(match.entrants).filter(([userId]) => seats.has(userId)).map(([userId, entry]) => [seats.get(userId), entry.state]),
        table: this.standings().map(strip),
        // While the round runs: its finishers so far, their totals counting this round's points; once it is over, the round as scored.
        results: (match.phase === 'running' ? this.roundRows(false) : match.results).map((row) => ({
          seat: seats.get(row.userId) ?? null,
          username: names[row.userId]?.username ?? '',
          country: names[row.userId]?.country ?? null,
          pos: row.pos,
          time: row.time,
          points: row.points,
          total: (names[row.userId]?.total ?? 0) + (match.phase === 'running' ? row.points : 0),
        })),
      };
    }
    return { ...base, table: this.ranking().map(strip) };
  }

  broadcastMatch() {
    if (this.players.size) this.broadcast(this.matchMessage());
  }

  /** Arms the next wake: the phase's end or the nearest grace running out. While awake a timer keeps phase changes on time. */
  async arm() {
    if (!this.match) return;
    const now = Date.now();
    const graces = [...this.players.values()].filter((player) => player.gone).map((player) => player.gone + GRACE_MS);
    const at = Math.max(now + 250, Math.min(this.match.ends, ...graces));
    clearTimeout(this.phaseTimer);
    this.phaseTimer = setTimeout(() => void this.tick(), at - now);
    // Nobody here: the server sleeps, and the next look at it catches up.
    if (!this.players.size) return;
    if (this.wakeAt > now && this.wakeAt <= at) return;
    this.wakeAt = at;
    await this.storage.put('wakeAt', at);
    // Each wake has a key of its own: one set while another is firing is never taken for it and dropped.
    await this.schedule(`tick:${at}:${now}`, at);
  }

  // ---- As the track rooms ----

  takePose(player, pose) {
    if (!Array.isArray(pose) || pose.length !== POSE_SIZE) return;
    if (!pose.every((value) => Number.isFinite(value) && Math.abs(value) < 1e9)) return;
    this.poses.set(player.seat, pose);
    this.unsent.add(player.seat);
    const wait = this.sentAt + FLUSH_MS - Date.now();
    if (wait <= 0) this.flush();
    else this.flushTimer ??= setTimeout(() => this.flush(), wait);
  }

  flush() {
    clearTimeout(this.flushTimer);
    this.flushTimer = null;
    this.sentAt = Date.now();
    const cars = [...this.unsent].map((seat) => [seat, ...this.poses.get(seat)]);
    this.unsent.clear();
    for (const conn of this.getConnections()) {
      const own = this.players.get(conn.id)?.seat;
      const others = cars.filter((car) => car[0] !== own);
      if (own && others.length) conn.send({ type: 'poses', cars: others });
    }
  }

  takeChat(conn, player, raw) {
    if (typeof raw !== 'string') return;
    const line = raw.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim();
    const text = [...line].slice(0, CHAT_LENGTH).join('');
    if (!text) return;
    const now = Date.now();
    const recent = (this.chatted.get(conn.id) ?? []).filter((at) => now - at < CHAT_WINDOW_MS);
    if (recent.length >= CHAT_BURST) return;
    recent.push(now);
    this.chatted.set(conn.id, recent);
    this.broadcast({ type: 'chat', username: player.username, text });
  }

  async takeLook(player, paint, accent) {
    if (typeof paint !== 'string' || typeof accent !== 'string' || !COLOR.test(paint) || !COLOR.test(accent)) return;
    if (paint === player.paint && accent === player.accent) return;
    player.paint = paint;
    player.accent = accent;
    await this.savePlayers();
    this.broadcast({ type: 'look', seat: player.seat, paint, accent });
  }

  /** Takes players out of the server and tells the others. Their run ends with them; Rounds keeps their points for a return. */
  async leave(ids, settle = true) {
    for (const id of ids) {
      const player = this.players.get(id);
      if (!player) continue;
      this.players.delete(id);
      this.poses.delete(player.seat);
      this.unsent.delete(player.seat);
      this.chatted.delete(id);
      const stays = [...this.players.values()].some((other) => other.userId === player.userId);
      if (this.match && !stays) {
        if (this.mode === 'rounds' && this.match.entrants[player.userId]?.state === 'racing') this.match.entrants[player.userId].state = 'out';
        if (this.mode === 'timeattack') delete this.match.runs[player.userId];
      }
      this.broadcast({ type: 'left', seat: player.seat });
    }
    await this.savePlayers();
    if (settle) {
      await this.saveMatch();
      await this.tick();
      this.broadcastMatch();
    }
  }

  savePlayers() {
    return this.storage.put('players', [...this.players.entries()]);
  }

  saveMatch() {
    return this.storage.put('match', this.match);
  }

  async save() {
    await this.savePlayers();
    await this.saveMatch();
  }
}