/** Synthesized jet turbine: low fan body and layered compressor harmonics, without the air loop. */
export function createTurboSound(context: AudioContext, output: AudioNode) {
  const fan = context.createOscillator();
  const compressor = context.createOscillator();
  const twin = context.createOscillator();
  const fanWave = context.createPeriodicWave(
    new Float32Array(7), new Float32Array([0, 1, 0.55, 0.32, 0.19, 0.10, 0.05]),
  );
  const coreWave = context.createPeriodicWave(
    new Float32Array(5), new Float32Array([0, 1, 0.32, 0.12, 0.04]),
  );
  fan.setPeriodicWave(fanWave);
  compressor.setPeriodicWave(coreWave);
  twin.setPeriodicWave(coreWave);
  twin.detune.value = -9;
  const fanLevel = context.createGain();
  const coreLevel = context.createGain();
  fanLevel.gain.value = 0.85;
  coreLevel.gain.value = 0.16;
  const tone = context.createBiquadFilter();
  tone.type = "lowpass";
  tone.frequency.value = 3600;
  tone.Q.value = 0.55;
  const level = context.createGain();
  level.gain.value = 0;
  fan.connect(fanLevel).connect(tone);
  compressor.connect(coreLevel).connect(tone);
  twin.connect(coreLevel);
  tone.connect(level).connect(output);
  fan.start();
  compressor.start();
  twin.start();
  let disposed = false, strength = 0, startedAt = -Infinity, lastBoostAt = -Infinity;

  return {
    play(value: 1 | 2) {
      if (disposed) return;
      strength = value;
      startedAt = lastBoostAt = context.currentTime;
    },
    update(pace: number, boost: number, running: boolean) {
      if (disposed) return;
      const now = context.currentTime;
      const speed = Math.max(0, Math.min(1.6, pace));
      const age = now - startedAt;
      // Slow crossings get a brief spool, not a drone for the entire pad/physics-boost duration.
      const duration = (0.4 + Math.min(speed, 1) * 1.4) * (strength === 2 ? 1.3 : 1) + 0.5;
      const envelope = Math.max(0, Math.min(1, (duration - age) / 0.22));
      const moving = Math.min(1, speed / 0.18);
      if (boost > 0) lastBoostAt = now;
      // Preserve the added half-second even when the vehicle's boost expires first.
      const active = running && strength > 0 && now - lastBoostAt < 0.5;
      // These follow road speed directly, independent of engine RPM/gear and its long boost tail.
      fan.frequency.setTargetAtTime(95 + speed * 230, now, 0.035);
      compressor.frequency.setTargetAtTime(420 + speed * 1100, now, 0.045);
      twin.frequency.setTargetAtTime(420 + speed * 1100, now, 0.05);
      tone.frequency.setTargetAtTime(2200 + speed * 1600, now, 0.05);
      const gain = active ? envelope * moving * (0.055 + speed * 0.055) * (strength === 2 ? 1.2 : 1) : 0;
      level.gain.setTargetAtTime(gain, now, gain > level.gain.value ? 0.045 : 0.055);
    },
    stop() {
      if (disposed) return;
      strength = 0;
      startedAt = lastBoostAt = -Infinity;
      level.gain.cancelScheduledValues(context.currentTime);
      level.gain.setTargetAtTime(0, context.currentTime, 0.008);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const source of [fan, compressor, twin]) {
        source.stop();
        source.disconnect();
      }
      fanLevel.disconnect();
      coreLevel.disconnect();
      tone.disconnect();
      level.disconnect();
    },
  };
}