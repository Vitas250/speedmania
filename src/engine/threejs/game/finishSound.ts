import type { Medal } from "./storage.ts";

/** Sample-accurate original flourish; no network request on the finish-line trigger. */
export function createFinishSound(context: AudioContext, output: AudioNode) {
  let cancelVoice: (() => void) | undefined;
  let cheerBuffer: AudioBuffer | undefined;
  let disposed = false;
  const loading = new AbortController();
  // Predecode once; the finish never waits for a download or starts late after a retry.
  void fetch("https://wixmp-41f3dba9821647c997b48b7b.wixmp.com/gameix/a/da505f39-8745-4844-894b-592675b172b6/766dbfdbea84999921d42383e4ed054734e4d18d28f213c85e23c80b6285dcc9.wav", { signal: loading.signal })
    .then((response) => {
      if (!response.ok) throw new Error(`Crowd audio: ${response.status}`);
      return response.arrayBuffer();
    })
    .then((data) => context.decodeAudioData(data))
    .then((buffer) => { if (!disposed) cheerBuffer = buffer; })
    .catch((error) => { if (!disposed) console.warn("Crowd cheer unavailable; finish jingle remains playable.", error); });
  const noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  const impulse = context.createBuffer(2, Math.round(context.sampleRate * 0.35), context.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = impulse.getChannelData(channel);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 3) * 0.45;
  }

  function stop() { cancelVoice?.(); cancelVoice = undefined; }

  return {
    stop,
    play(newBest: boolean, medal: Medal) {
      stop();
      if (disposed) return 0;
      const now = context.currentTime;
      const jingleDuration = newBest ? 2.05 : 1.35;
      const duration = jingleDuration + 0.5;
      const scale = newBest ? 1 : 0.75;
      const nodes: AudioNode[] = [];
      const sources: AudioScheduledSourceNode[] = [];
      const own = <T extends AudioNode>(node: T): T => { nodes.push(node); return node; };
      const bus = own(context.createGain());
      bus.gain.value = 1.05;
      const ceiling = own(context.createBiquadFilter());
      ceiling.type = "lowpass";
      ceiling.frequency.value = 6500;
      bus.connect(ceiling).connect(output);
      const reverb = own(context.createConvolver());
      reverb.buffer = impulse;
      const wet = own(context.createGain());
      wet.gain.value = 0.16;
      bus.connect(reverb).connect(wet).connect(ceiling);
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        sources.forEach((source) => { source.onended = null; source.stop(); });
        nodes.forEach((node) => node.disconnect());
      };
      cancelVoice = cleanup;
      const voice = (frequency: number, offset: number, length: number, volume: number, bell = false) => {
        const osc = own(context.createOscillator());
        sources.push(osc);
        osc.type = bell ? "sine" : "triangle";
        osc.frequency.value = frequency;
        const envelope = own(context.createGain());
        const start = now + offset;
        envelope.gain.setValueAtTime(0, start);
        envelope.gain.linearRampToValueAtTime(volume * scale, start + 0.009);
        envelope.gain.exponentialRampToValueAtTime(Math.max(0.0001, volume * scale * 0.45), start + length * 0.45);
        envelope.gain.exponentialRampToValueAtTime(0.0001, start + length);
        osc.connect(envelope).connect(bus);
        osc.start(start);
        osc.stop(start + length + 0.02);
      };

      // Instant bright but rounded air sweep, followed by C–E–G–C–E.
      const sweep = own(context.createBufferSource());
      sources.push(sweep);
      sweep.buffer = noise;
      const sweepFilter = own(context.createBiquadFilter());
      sweepFilter.type = "bandpass";
      sweepFilter.Q.value = 0.6;
      sweepFilter.frequency.setValueAtTime(900, now);
      sweepFilter.frequency.exponentialRampToValueAtTime(4200, now + 0.12);
      const sweepGain = own(context.createGain());
      sweepGain.gain.setValueAtTime(0, now);
      sweepGain.gain.linearRampToValueAtTime(0.14 * scale, now + 0.025);
      sweepGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
      sweep.connect(sweepFilter).connect(sweepGain).connect(bus);
      sweep.start(now);
      sweep.stop(now + 0.22);
      [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((frequency, index) => {
        const at = 0.055 + index * (newBest ? 0.075 : 0.055);
        voice(frequency, at, 0.3, 0.085);
        voice(frequency * 2, at, 0.36, 0.022, true);
      });
      const chordAt = newBest ? 0.43 : 0.34;
      [261.63, 329.63, 392, 523.25].forEach((frequency) => voice(frequency, chordAt, newBest ? 1.18 : 0.58, 0.065));
      if (newBest) {
        voice(130.81, chordAt, 1.2, 0.045, true);
        [1567.98, 2093, 2637.02, 2093].forEach((frequency, index) => voice(frequency, 0.52 + index * 0.13, 0.48, 0.025, true));
      }
      // Results display the medal immediately: add its distinct chime on the same clock.
      if (medal) {
        const pitch = { bronze: 659.25, silver: 783.99, gold: 1046.5, champion: 1318.51 }[medal];
        voice(pitch, 0.015, 0.42, 0.065, true);
        voice(pitch * 1.5, 0.075, 0.38, 0.028, true);
      }
      if (cheerBuffer) {
        const cheer = own(context.createBufferSource());
        sources.push(cheer);
        cheer.buffer = cheerBuffer;
        const envelope = own(context.createGain());
        const start = now + 0.18;
        const originalLength = Math.min(cheerBuffer.duration, jingleDuration - 0.35);
        const length = originalLength + 0.5;
        // Sustain the crowd's middle rather than slowing or pitching down the voices.
        cheer.loop = true;
        cheer.loopStart = cheerBuffer.duration * 0.2;
        cheer.loopEnd = cheerBuffer.duration * 0.65;
        envelope.gain.setValueAtTime(0, start);
        // The recorded crowd has a much lower average level than the synth voices.
        const cheerLevel = newBest ? 0.48 : 0.38;
        envelope.gain.linearRampToValueAtTime(cheerLevel, start + Math.min(0.08, length / 4));
        envelope.gain.setValueAtTime(cheerLevel, start + originalLength * 0.55);
        envelope.gain.linearRampToValueAtTime(0, start + length);
        cheer.connect(envelope).connect(bus);
        cheer.start(start);
        cheer.stop(start + length);
      }
      // Silent audio-clock sentinel cleans the graph after the shimmer/reverb tail; pauses naturally.
      const end = own(context.createBufferSource());
      end.buffer = context.createBuffer(1, 1, context.sampleRate);
      sources.push(end);
      end.connect(bus);
      end.onended = cleanup;
      end.start(now + duration);
      return duration;
    },
    dispose() {
      disposed = true;
      loading.abort();
      stop();
      cheerBuffer = undefined;
    },
  };
}