/** Pings answered: the clock goes by the quickest of the last few, the one least held up on the way. */
const KEEP = 8;
/** Pings go out quickly at first, to find the clock in a second or two, then now and then to keep it there. */
const FIRST_PINGS = 5,
  FIRST_GAP_MS = 400,
  GAP_MS = 5000;

/**
 * The server's clock as this page sees it: server time = Date.now() + offset().
 * A ping's answer, halfway through its round trip, gives it; the quickest answers have the least delay in them.
 * Every match message is a floor for it too: a message can't arrive before the server sent it.
 */
export function createServerClock() {
  let answers: Array<{ trip: number; offset: number }> = [],
    floor = -Infinity,
    pings = 0,
    pingAt = 0;
  return {
    reset() {
      answers = [];
      floor = -Infinity;
      pings = pingAt = 0;
    },
    /** A match message stamped `now` on the server's clock has just arrived. */
    heard(now: number) {
      floor = Math.max(floor, now - Date.now());
    },
    /** The answer to a ping sent at `sent` on this page's clock, stamped `now` on the server's. */
    answer(sent: number, now: number) {
      const back = Date.now(),
        trip = back - sent;
      if (!Number.isFinite(trip) || trip < 0 || trip > 10000) return;
      answers.push({ trip, offset: now - (sent + back) / 2 });
      if (answers.length > KEEP) answers.shift();
    },
    /** When a ping is due: its send time on this page's clock, else null. */
    due() {
      const now = Date.now();
      if (now - pingAt < (pings < FIRST_PINGS ? FIRST_GAP_MS : GAP_MS)) return null;
      pings++;
      pingAt = now;
      return now;
    },
    offset() {
      if (!answers.length) return Number.isFinite(floor) ? floor : 0;
      const best = answers.reduce((a, b) => (b.trip < a.trip ? b : a));
      return Math.max(best.offset, floor);
    },
  };
}