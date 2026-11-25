import type { HudFacts } from "../game/sim.ts";
import { offline } from "../game/online.ts";

/** The Play buttons' label. While the leaderboards cannot be reached: Play offline. In offline mode it stays Play. */
export default function PlayLabel({ facts }: { facts: HudFacts }) {
  return facts.account.state === "offline" && !offline ? <>Play offline</> : <>Play</>;
}
