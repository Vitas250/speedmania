/**
 * The Rapier physics trial runs beside the game's own physics: open the game with `?physics=rapier` to drive it.
 * Without the flag nothing changes and Rapier is never loaded.
 */
export const RAPIER_MODE = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("physics") === "rapier";
