import type { HudFacts } from "../game/sim.ts";

/** The Play buttons' label. While the leaderboards cannot be reached: Play offline. */
export default function PlayLabel({ facts }: { facts: HudFacts }) {
  return facts.account.state === "offline" ? <>Play offline</> : <>Play</>;
}