import { createEngineModel, type EngineInput } from "./engineModel.ts";
import processorUrl from "./engineCombustion.worklet.js?url";
import { createTurboSound } from "./turboSound.ts";

// The shared audio context survives menu/race remounts; register this processor only once per context.
const registrations = new WeakMap<AudioContext, Promise<void>>();
function prepareProcessor(context: AudioContext) {
  let registration = registrations.get(context);
  if (!registration) {
    registration = context.audioWorklet.addModule(processorUrl);
    registrations.set(context, registration);
  }
  return registration;
}

/** Combustion engine plus an independently mixed pad-entry speed sweep. */
export function createEngineSound(context: AudioContext, output: AudioNode) {
  const model = createEngineModel();
  const level = context.createGain();
  const cabin = context.createGain();
  level.gain.value = 0.8;
  cabin.gain.value = 1;
  cabin.connect(level).connect(output);
  const presence = context.createBiquadFilter();
  presence.type = "highshelf";
  // Lift the newly generated firing detail and air, while leaving the bass body intact.
  presence.frequency.value = 3000;
  presence.gain.value = 5;
  // Ease the ear-sensitive upper mids without muffling the combustion detail or air above them.
  const softness = context.createBiquadFilter();
  softness.type = "peaking";
  softness.frequency.value = 2600;
  softness.Q.value = 1.1;
  softness.gain.value = -1.5;
  presence.connect(softness).connect(cabin);
  // The overlay shares volume/mute and pause, but bypasses the exhaust EQ and RPM envelope.
  const turbo = createTurboSound(context, level);
  let node: AudioWorkletNode | null = null;
  let disposed = false, enabled = false, volume = 0.8, error: string | null = null;

  function parameter(name: string, value: number, seconds = 0.012) {
    const param = node?.parameters.get(name);
    if (!param) return;
    param.cancelScheduledValues(context.currentTime);
    param.setTargetAtTime(value, context.currentTime, seconds);
  }
  function apply() {
    const state = model.state();
    parameter("rpm", state.rpm, 0.008);
    parameter("load", state.load);
    parameter("pace", state.pace, 0.1);
    parameter("boost", state.boost, 0.006);
    parameter("cut", state.cut, 0.003);
    parameter("blip", state.blip, 0.008);
    parameter("running", enabled && !state.countdown ? 1 : 0, 0.006);
    parameter("countdown", state.countdown ? 1 : 0);
    // Gently de-emphasize the metallic band as road speed builds; retain air above it.
    const speedMix = Math.max(0, Math.min(1, (state.pace - 0.55) / 0.55));
    const fast = speedMix * speedMix * (3 - 2 * speedMix);
    softness.gain.setTargetAtTime(-1.5 - fast * 3, context.currentTime, 0.15);
    presence.gain.setTargetAtTime(5 - fast * 1.5, context.currentTime, 0.15);
    cabin.gain.setTargetAtTime(state.cockpit ? 0.78 : 1, context.currentTime, 0.12);
  }

  // Called after the existing player-gesture audio unlock, never during page load.
  if (context.audioWorklet) {
    void prepareProcessor(context).then(() => {
      if (disposed) return;
      node = new AudioWorkletNode(context, "speed-mania-combustion-v6", {
        numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1],
      });
      node.connect(presence);
      node.onprocessorerror = () => {
        error = "Engine audio stopped";
        console.warn("Engine audio stopped; reload the game to retry.");
      };
      apply();
    }).catch(() => {
      if (disposed) return;
      error = "Engine audio could not start";
      console.warn("Engine audio could not start. Other game sounds remain available.");
    });
  } else {
    error = "Audio processing is unavailable in this browser";
    console.warn("This browser cannot start the combustion engine sound.");
  }

  return {
    setVolume(value: number) {
      if (disposed) return;
      volume = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0.8;
      level.gain.setTargetAtTime(volume, context.currentTime, 0.02);
    },
    reset() {
      if (disposed) return;
      enabled = false;
      turbo.stop();
      model.reset();
      node?.port.postMessage({ type: "reset" });
      apply();
    },
    silence() {
      if (disposed) return;
      turbo.stop();
      if (!enabled) return;
      enabled = false;
      parameter("running", 0, 0.008);
    },
    boost(strength: 1 | 2 = 1) {
      if (disposed) return;
      turbo.play(strength);
    },
    update(delta: number, input: EngineInput) {
      if (disposed) return;
      enabled = !input.countdown;
      model.update(delta, input);
      // Use the actual boost input, not the exhaust model's deliberately lingering boost envelope.
      turbo.update(model.state().pace, input.idle ? 0 : input.boost, enabled);
      apply();
    },
    state() {
      const state = model.state();
      return {
        rpm: Math.round(state.rpm), gear: state.gear, throttle: state.load,
        shifting: state.shift !== null, shift: state.shift, shiftId: state.shiftId,
        cut: state.cut, airborne: state.airborne, boost: state.boost,
        countdown: state.countdown, enabled, volume, cockpit: state.cockpit,
        highCutHz: 11000, voices: !disposed && node ? 1 : 0, ready: Boolean(node) && !error, error,
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      enabled = false;
      if (node) {
        node.port.postMessage({ type: "dispose" });
        node.onprocessorerror = null;
        node.disconnect();
        node.port.close();
        node = null;
      }
      turbo.stop();
      turbo.dispose();
      presence.disconnect();
      softness.disconnect();
      cabin.disconnect();
      level.disconnect();
    },
  };
}