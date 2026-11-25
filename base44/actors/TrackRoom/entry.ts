import { Actor } from 'base44:runtime/actors';

// The online race of one campaign track; its room id is "track-<number>". Everyone on the track sees the others drive,
// reads their chat and hears who joins and leaves. Each car is driven on its player's own device and the cars pass
// through each other, so the room only passes on where each car is: times reach the leaderboard through its own checks.

const TRACKS = 15;
const MAX_PLAYERS = 16;
// A dropped connection keeps its seat this long, so a blip does not read as leaving and joining.
const GRACE_MS = 10000;
// While anyone is racing, the room confirms its players to the registry this often.
const BEAT_MS = 60000;
// Cars' poses go out together, at most this often.
const FLUSH_MS = 40;
// A pose is ten numbers: the sender's clock in ms, position, rotation as a quaternion, steering and speed.
const POSE_SIZE = 10;
const CHAT_LENGTH = 160;
// Chat messages a player may send in any CHAT_WINDOW_MS: one more than the game lets through, so none timed on the edge is lost.
const CHAT_BURST = 6;
const CHAT_WINDOW_MS = 10000;
const COLOR = /^#[0-9a-f]{6}$/i;

/** The track a room id names, or 0. */
function trackOf(id) {
  const found = /^track-(\d{1,2})$/.exec(id);
  const track = found ? Number(found[1]) : 0;
  return track >= 1 && track <= TRACKS ? track : 0;
}

/** What the room shows of a player. Connection ids and user ids never leave it. */
const shown = ({ seat, username, country, paint, accent }) => ({ seat, username, country: country ?? null, paint, accent });

export default class TrackRoom extends Actor {
  // conn.id -> { seat, userId, username, paint, accent, gone }. `gone` is when the player's socket dropped, 0 while it is attached.
  players = new Map();
  nextSeat = 1;
  // seat -> the car's latest pose, and the seats whose pose has yet to go out. In memory only: a room that slept
  // holds none, and the cars send theirs again as they move or as someone joins.
  poses = new Map();
  unsent = new Set();
  sentAt = 0;
  timer = null;
  // conn.id -> when its recent chat messages came.
  chatted = new Map();
  // When the next sweep is due.
  sweepAt = 0;
  // Registry writes, one after another.
  writing = Promise.resolve();

  async handleStart() {
    const saved = await this.storage.get('players');
    if (saved) this.players = new Map(saved);
    this.sweepAt = (await this.storage.get('sweepAt')) ?? 0;
    this.nextSeat = Math.max(0, ...[...this.players.values()].map((player) => player.seat)) + 1;
    // A wake keeps the sockets attached without running handleConnect again: the seats are squared with them here.
    if (this.reconcile(Date.now())) await this.save();
    await this.arm();
  }

  async handleConnect(conn) {
    const userId = conn.identity?.type === 'authenticated' ? conn.identity.userId : null;
    // Only signed-in players race, and only on a real track.
    if (!userId || !trackOf(this.instanceId)) return this.refuse(conn, 'closed');
    let player = this.players.get(conn.id);
    if (!player) {
      if (this.players.size >= MAX_PLAYERS) return this.refuse(conn, 'full');
      const profile = await this.profileOf(userId).catch(() => null);
      if (!profile) return this.refuse(conn, 'closed');
      // While the username was read the same connection may have come again, or the race may have filled.
      player = this.players.get(conn.id);
      if (!player && this.players.size >= MAX_PLAYERS) return this.refuse(conn, 'full');
      if (!player) {
        player = { seat: this.nextSeat++, userId, username: profile.username, country: profile.country, paint: '#1f5fd6', accent: '#ffffff', gone: 0 };
        this.players.set(conn.id, player);
        // The newcomer learns its seat before the room announces it.
        conn.send({ type: 'you', seat: player.seat });
        this.broadcast({ type: 'joined', player: shown(player) });
        this.sendState(conn);
        await this.save();
        await this.publish();
        return this.arm();
      }
    }
    // The connection id is the client's own word: it takes a seat back only for the user who holds it.
    if (player.userId !== userId) return this.refuse(conn, 'closed');
    // A returning connection takes its seat back with nothing announced: blips and reloads are routine.
    player.gone = 0;
    conn.send({ type: 'you', seat: player.seat });
    this.sendState(conn);
    await this.save();
    await this.arm();
  }

  async handleMessage(conn, msg) {
    if (typeof msg !== 'object' || msg === null) return;
    const player = this.players.get(conn.id);
    if (!player) return;
    // A message proves the socket: a seat marked dropped while the room slept is attached after all.
    player.gone = 0;
    if (msg.type === 'pose') this.takePose(player, msg.pose);
    else if (msg.type === 'chat') this.takeChat(conn, player, msg.text);
    else if (msg.type === 'look') await this.takeLook(player, msg.paint, msg.accent);
    else if (msg.type === 'leave') await this.leave([conn.id]);
  }

  async handleClose(conn) {
    const player = this.players.get(conn.id);
    if (!player || player.gone) return;
    // The socket may only have dropped: the seat waits for it before the player has left.
    player.gone = Date.now();
    await this.save();
    await this.arm();
  }

  async handleWake(key) {
    if (key !== 'sweep') return;
    this.sweepAt = 0;
    const now = Date.now();
    const changed = this.reconcile(now);
    const over = [...this.players].filter(([, player]) => player.gone && now - player.gone >= GRACE_MS).map(([id]) => id);
    // Whoever stayed away past the grace has left; either way the registry hears who is still racing.
    if (over.length) await this.leave(over);
    else if (this.players.size) {
      if (changed) await this.save();
      await this.publish();
    }
    await this.arm();
  }

  /** Turns a connection away. The reason goes ahead of the close, so the game stops redialling. */
  refuse(conn, reason) {
    conn.send({ type: 'refused', reason });
    conn.reject(4001, reason);
  }

  /** Tells a connection who is racing and where their cars last stood. */
  sendState(conn) {
    conn.send({
      type: 'state',
      players: [...this.players.values()].map(shown),
      cars: [...this.poses].map(([seat, pose]) => [seat, ...pose]),
    });
  }

  /** The username the signed-in user races under and their flag's country, or null: the record the leaderboard reads. */
  async profileOf(userId) {
    const [player] = await this.client.asServiceRole.entities.Player.filter({ user_id: userId }, 'created_date', 1);
    return player?.username ? { username: player.username, country: player.country ?? null } : null;
  }

  /** Squares the seats with the sockets attached: a seat without one starts its grace. True when a seat changed. */
  reconcile(now) {
    const attached = new Set(this.getConnections().map((conn) => conn.id));
    let changed = false;
    for (const [id, player] of this.players) {
      const gone = attached.has(id) ? 0 : player.gone || now;
      if (gone === player.gone) continue;
      player.gone = gone;
      changed = true;
    }
    return changed;
  }

  takePose(player, pose) {
    if (!Array.isArray(pose) || pose.length !== POSE_SIZE) return;
    if (!pose.every((value) => Number.isFinite(value) && Math.abs(value) < 1e9)) return;
    this.poses.set(player.seat, pose);
    this.unsent.add(player.seat);
    const wait = this.sentAt + FLUSH_MS - Date.now();
    if (wait <= 0) this.flush();
    else this.timer ??= setTimeout(() => this.flush(), wait);
  }

  /** Sends each player the cars that moved since the last send, their own left out. */
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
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
    // One line of plain text: control characters and runs of spaces become single spaces.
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
    await this.save();
    this.broadcast({ type: 'look', seat: player.seat, paint, accent });
  }

  /** Takes players out of the race and tells the others. */
  async leave(ids) {
    for (const id of ids) {
      const player = this.players.get(id);
      if (!player) continue;
      this.players.delete(id);
      this.poses.delete(player.seat);
      this.unsent.delete(player.seat);
      this.chatted.delete(id);
      this.broadcast({ type: 'left', seat: player.seat });
    }
    await this.save();
    await this.publish();
  }

  save() {
    return this.storage.put('players', [...this.players.entries()]);
  }

  /** Arms the next sweep: when the nearest grace runs out, or a beat from now. */
  async arm() {
    if (!this.players.size) return;
    const now = Date.now();
    const graces = [...this.players.values()].filter((player) => player.gone).map((player) => player.gone + GRACE_MS);
    const at = Math.max(now + 1000, Math.min(now + BEAT_MS, ...graces));
    // A sweep already due sooner stands: arming again would only put it off.
    if (this.sweepAt > now && this.sweepAt <= at) return;
    this.sweepAt = at;
    await this.storage.put('sweepAt', at);
    await this.schedule('sweep', at);
  }

  /**
   * Tells the registry who is racing here, for the leaderboards' in-game mark. One write at a time, each with the
   * players of its own moment; a write that fails is made good by the next beat.
   */
  publish() {
    this.writing = this.writing.then(() => this.writeRegistry()).catch(() => {});
    return this.writing;
  }

  async writeRegistry() {
    const rooms = this.client.asServiceRole.entities.RaceRoom;
    const track = trackOf(this.instanceId);
    const user_ids = [...new Set([...this.players.values()].map((player) => player.userId))];
    const row = { track, user_ids, seen: Date.now() };
    // Wakes are at-least-once, so a second row could have been made: the earliest is the room's.
    const [own] = await rooms.filter({ track }, 'created_date', 1);
    if (own) await rooms.update(own.id, row);
    else await rooms.create(row);
  }
}