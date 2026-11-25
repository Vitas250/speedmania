import type { Object3D } from "three";

/** Owns only a visual child's local Y and scale, never its facing or collision body. */
export function createVisualFeedback(visual: Object3D, { duration = 0.24, pop = 0.16, bob = 0.04, cadence = 10 } = {}) {
  if (!Number.isFinite(duration) || duration <= 0) throw new RangeError("Feedback duration must be positive");
  const restScale = visual.scale.clone();
  const restY = visual.position.y;
  let remaining = 0,
    phase = 0;
  return {
    // Retrigger one bounded envelope; rapid events never accumulate objects or timers.
    pulse() {
      remaining = duration;
    },
    update(delta: number, activity = 0) {
      const step = Math.max(0, delta);
      const moving = Math.min(1, Math.max(0, activity));
      remaining = Math.max(0, remaining - step);
      const strength = (remaining / duration) ** 2;
      phase = (phase + step * cadence * moving) % (Math.PI * 2);
      visual.scale.copy(restScale).multiplyScalar(1 + pop * strength);
      visual.position.y = restY + Math.abs(Math.sin(phase)) * bob * moving;
      return strength; // Also usable for a brief material flash; zero means restore it.
    },
    reset() {
      remaining = 0;
      phase = 0;
      visual.scale.copy(restScale);
      visual.position.y = restY;
    },
  };
}
