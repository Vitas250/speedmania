import { randomSource } from './audioGraph.js';

// A real RIFF/WAVE file: stereo, uncompressed 24-bit little-endian PCM, with TPDF dither.
// Both channels share one gain, so normalization preserves the stereo image.
export async function encodeWav(buffer, onProgress = () => {}) {
  if (buffer.numberOfChannels !== 2) throw new Error('The test render must be stereo.');
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  const frames = buffer.length;
  let peak = 0;
  let sumSquares = 0;
  const waveform = new Array(160).fill(0);
  const binSize = Math.ceil(frames / waveform.length);
  for (let i = 0; i < frames; i++) {
    const localPeak = Math.max(Math.abs(left[i]), Math.abs(right[i]));
    if (!Number.isFinite(localPeak)) throw new Error('The render contains invalid audio samples.');
    peak = Math.max(peak, localPeak);
    sumSquares += left[i] * left[i] + right[i] * right[i];
    const bin = Math.min(waveform.length - 1, Math.floor(i / binSize));
    waveform[bin] = Math.max(waveform[bin], localPeak);
  }
  if (peak < 0.000001) throw new Error('The render was silent; no empty WAV was exported.');
  const normalization = 10 ** (-1.2 / 20) / peak;
  const pcmBytes = frames * 2 * 3;
  const bytes = new ArrayBuffer(44 + pcmBytes);
  const view = new DataView(bytes);
  const text = (offset, value) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + pcmBytes, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * 6, true);
  view.setUint16(32, 6, true);
  view.setUint16(34, 24, true);
  text(36, 'data');
  view.setUint32(40, pcmBytes, true);

  const random = randomSource(903129);
  let offset = 44;
  for (let block = 0; block < frames; block += 65536) {
    const end = Math.min(block + 65536, frames);
    for (let i = block; i < end; i++) {
      for (let channel = 0; channel < 2; channel++) {
        const sample = channel ? right[i] : left[i];
        const dither = random() - random();
        const pcm = Math.max(-8388608, Math.min(8388607, Math.round(sample * normalization * 8388607 + dither)));
        view.setUint8(offset++, pcm & 255);
        view.setUint8(offset++, (pcm >> 8) & 255);
        view.setUint8(offset++, (pcm >> 16) & 255);
      }
    }
    onProgress(end / frames);
    // Yield to the test page while encoding; there is no realtime audio or playback.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  return {
    blob: new Blob([bytes], { type: 'audio/wav' }),
    waveform: waveform.map((value) => Number((value / peak).toFixed(3))),
    stats: {
      seconds: frames / buffer.sampleRate,
      sampleRate: buffer.sampleRate,
      channels: 2,
      bitDepth: 24,
      frames,
      bytes: bytes.byteLength,
      samplePeakDb: -1.2,
      rmsDb: Number((20 * Math.log10(Math.sqrt(sumSquares / (frames * 2)) * normalization)).toFixed(2)),
    },
  };
}