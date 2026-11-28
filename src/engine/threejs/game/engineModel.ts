import { GEAR_STARTS_KMH } from "./gearbox.ts";

export interface EngineInput {
  /** Read-only vehicle speed in metres per second. This model never drives the car. */
  speed: number;
  throttle: number;
  grounded: boolean;
  idle: boolean;
  cockpit: boolean;
  reverse: boolean;
  boost: number;
  normalTopSpeed: number;
  countdown?: boolean;
  /** The gear the car's physics is in, when it drives through a gearbox: the sound changes gear with it. */
  gear?: number;
}

export const IDLE_RPM = 1500;
export const REDLINE_RPM = 8500;
const STARTS_KMH = GEAR_STARTS_KMH;
const LAST_REDLINE_KMH = 1000;
/** How far a turbo pad revs the engine up within its gear, at once as the car meets the pad: the pitch jumps with the kick. */
const BOOST_RPM = 700;
const UPSHIFT_SECONDS = 0.1;
const DOWNSHIFT_SECONDS = 0.14;
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const finite = (x: number, fallback = 0) => Number.isFinite(x) ? x : fallback;
const ease = (x: number) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
const follow = (from: number, to: number, dt: number, seconds: number) => from + (to - from) * (1 - Math.exp(-dt / seconds));
const bottomRpm = (gear: number) => gear === 1 ? IDLE_RPM : REDLINE_RPM * 0.7;
const topKmh = (gear: number) => STARTS_KMH[gear] ?? LAST_REDLINE_KMH;

/** Sound-only six-speed transmission, with explicit clutch cuts and rev-matched downshifts. */
export function createEngineModel() {
  const initial = () => ({
    rpm: IDLE_RPM, gear: 1, load: 0, speed: 0, pace: 0, boost: 0,
    airborne: false, cockpit: false, countdown: false,
    shift: null as "up" | "down" | null, shiftId: 0, cut: 0, blip: 0,
  });
  const state = initial();
  let launchTime = 0, cooldown = 0, shiftTime = 0;
  let shiftFrom = IDLE_RPM, shiftTo = IDLE_RPM;
  let anchorKmh = 0, anchorRpm = IDLE_RPM, previousBoost = 0;

  function reset() {
    Object.assign(state, initial());
    launchTime = cooldown = shiftTime = previousBoost = 0;
    shiftFrom = shiftTo = anchorRpm = IDLE_RPM;
    anchorKmh = 0;
  }

  return {
    reset,
    state: () => state,
    update(delta: number, input: EngineInput) {
      const dt = clamp(finite(delta), 0, 0.1);
      const speed = Math.abs(finite(input.speed));
      const kmh = speed * 3.6;
      const throttle = input.countdown ? 0 : clamp(finite(input.throttle), 0, 1);
      state.speed = clamp(speed, 0, 160);
      // Road-speed loudness carries across gear changes instead of falling with each RPM drop.
      state.pace = clamp(speed / Math.max(1, finite(input.normalTopSpeed, 95)), 0, 1.6);
      state.countdown = Boolean(input.countdown);
      state.cockpit = input.cockpit;
      state.airborne = !input.grounded && !input.idle && !state.countdown;
      state.load = follow(state.load, throttle, dt, throttle > state.load ? 0.055 : 0.12);
      const wantedBoost = input.idle || state.countdown ? 0 : clamp(finite(input.boost), 0, 2);
      if (wantedBoost) previousBoost = wantedBoost;
      state.boost = follow(state.boost, wantedBoost, dt, wantedBoost > state.boost ? 0.018 : previousBoost === 2 ? 0.95 : 0.65);
      cooldown = Math.max(0, cooldown - dt);
      state.cut = state.blip = 0;

      const parked = input.idle || input.reverse || state.countdown || speed < 0.7;
      if (parked) {
        state.gear = 1;
        state.shift = null;
        launchTime = 0;
        anchorKmh = 0;
        anchorRpm = IDLE_RPM;
      } else {
        // The existing acceleration reaches 100 km/h before one second: hold only the sound.
        launchTime = Math.min(1, launchTime + dt);
        if (!state.shift && !state.airborne && cooldown === 0) {
          let next = state.gear;
          if (input.gear) next = input.gear;
          else if (next < 6 && kmh >= topKmh(next) && (next !== 1 || launchTime >= 1)) next++;
          else if (next > 1 && kmh < STARTS_KMH[next - 1] - 12) next--;
          if (next !== state.gear) {
            state.shift = next > state.gear ? "up" : "down";
            state.gear = next;
            state.shiftId++;
            shiftTime = 0;
            shiftFrom = state.rpm;
            if (state.shift === "up") shiftTo = Math.max(IDLE_RPM, shiftFrom * 0.7);
            else {
              const progress = clamp((kmh - STARTS_KMH[next - 1]) / (topKmh(next) - STARTS_KMH[next - 1]), 0, 1);
              shiftTo = Math.min(REDLINE_RPM, Math.max(shiftFrom * 1.12, bottomRpm(next) + progress * (REDLINE_RPM - bottomRpm(next))));
            }
            cooldown = 0.32;
          }
        }
      }

      if (state.shift) {
        const up = state.shift === "up";
        const duration = up ? UPSHIFT_SECONDS : DOWNSHIFT_SECONDS;
        shiftTime = Math.min(duration, shiftTime + dt);
        const progress = shiftTime / duration;
        // A continuous 30% glide during the clutch cut, not an instantaneous pitch step.
        state.rpm = shiftFrom + (shiftTo - shiftFrom) * ease(progress);
        if (up) state.cut = ease(shiftTime / 0.018) * (1 - ease((shiftTime - 0.075) / 0.025));
        else state.blip = Math.sin(Math.PI * progress);
        if (progress >= 1) {
          state.shift = null;
          anchorKmh = up ? Math.min(kmh, topKmh(state.gear) - 1) : STARTS_KMH[state.gear - 1];
          anchorRpm = up ? Math.max(IDLE_RPM, shiftTo - state.boost * BOOST_RPM) : bottomRpm(state.gear);
        }
      } else {
        let progress = (kmh - anchorKmh) / Math.max(1, topKmh(state.gear) - anchorKmh);
        if (state.gear === 1) progress = Math.min(progress, launchTime);
        let target = anchorRpm + progress * (REDLINE_RPM - anchorRpm);
        // Pads rev the engine up within this gear, never an artificial jump into top gear.
        target += state.boost * BOOST_RPM;
        if (state.load < 0.25) target -= (0.25 - state.load) * 1000;
        if (state.airborne) target += 400 + state.load * 350;
        if (state.countdown) target = IDLE_RPM;
        else if (input.idle) target = IDLE_RPM;
        else if (input.reverse) target = IDLE_RPM + clamp(speed / 22, 0, 1) * 3100 + state.load * 400;
        else if (speed < 0.7) target = IDLE_RPM + state.load * 1500;
        state.rpm = follow(state.rpm, clamp(target, IDLE_RPM, REDLINE_RPM), dt, state.countdown ? 0.13 : state.airborne ? 0.1 : 0.055);
      }
      state.rpm = clamp(state.rpm, IDLE_RPM, REDLINE_RPM);
      return state;
    },
  };
}