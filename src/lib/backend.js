/**
 * Offline mode: the game runs with no backend at all. The player drives without signing in, times and ghosts stay
 * on this device, and the leaderboards, live races and multiplayer servers are switched off.
 *
 * It turns on by itself when no Base44 app is configured (a plain `npm run dev`), or with VITE_OFFLINE=true.
 */
const env = import.meta.env;

export const OFFLINE = env.VITE_OFFLINE === 'true' || (!env.VITE_BASE44_APP_ID && !env.VITE_BASE44_APP_BASE_URL);
