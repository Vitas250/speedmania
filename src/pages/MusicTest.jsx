import { useEffect, useRef, useState } from 'react';
import { Download, Headphones } from 'lucide-react';
import { TRACK, renderTestTrack } from '../components/music-test/renderTrack.js';
import '../components/music-test/musicTest.css';

// This route is an isolated audition, with no connection to the game's audio, saves or menus.
const SAVED_RENDER = {
  url: 'https://base44.app/api/apps/6af62d7a50678113ce60f1f6/files/mp/public/6af62d7a50678113ce60f1f6/c689e8411_rising-line-test-129bpm-fsharp-minor-90s.wav',
  stats: { seconds: 90, sampleRate: 48000, channels: 2, bitDepth: 24, bytes: 25920044, samplePeakDb: -1.2, rmsDb: -11.86 },
  waveform: [0.6,0.581,0.655,0.637,0.708,0.637,0.872,0.944,0.875,0.968,0.936,0.86,0.936,0.885,0.944,0.96,0.877,0.967,0.869,0.954,0.951,0.837,0.95,0.946,0.891,0.955,0.886,0.937,0.971,0.845,0.955,0.855,0.944,0.942,0.864,0.972,0.849,0.944,0.941,0.712,0.175,0.272,0.201,0.264,0.225,0.21,0.136,0.277,0.233,0.198,0.215,0.226,0.942,0.955,0.893,0.959,0.847,0.976,0.962,0.856,0.974,0.914,0.961,0.959,0.824,0.967,0.978,0.923,0.937,0.883,1,0.965,0.871,0.978,0.862,0.956,0.97,0.828,0.968,0.879,0.965,0.965,0.853,0.978,0.83,0.966,0.977,0.894,0.984,0.866,0.964,0.974,0.858,0.973,0.889,0.96,0.99,0.983,0.961,0.856,0.982,0.936,0.884,0.965,0.839,0.963,0.94,0.853,0.969,0.952,0.895,0.951,0.856,0.941,0.958,0.854,0.944,0.861,0.946,0.946,0.905,0.956,0.905,0.975,0.942,0.891,0.951,0.83,0.958,0.948,0.861,0.959,0.884,0.933,0.959,0.834,0.944,0.844,0.951,0.945,0.865,0.967,0.86,0.935,0.934,0.871,0.941,0.867,0.962,0.967,0.888,0.952,0.949,0.894,0.96,0.865,0.947,0.968,0.813,0.039],
};
const timestamp = (seconds) => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, '0')}`;

export default function MusicTest() {
  const [result, setResult] = useState(SAVED_RENDER);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const downloadRequest = useRef(null);
  const mounted = useRef(true);
  const working = useRef(false);
  const objectUrl = useRef(null);
  const audio = useRef(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      downloadRequest.current?.abort();
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    };
  }, []);

  useEffect(() => {
    if (audio.current) audio.current.volume = 0.75;
  }, [result]);

  const render = async () => {
    if (working.current || downloading) return;
    working.current = true;
    audio.current?.pause();
    setError('');
    setProgress({ stage: 'Preparing the instruments', value: 0 });
    try {
      // Give the button a paint before constructing the offline graph.
      await new Promise((resolve) => setTimeout(resolve, 40));
      const rendered = await renderTestTrack((next) => {
        if (mounted.current) setProgress(next);
      });
      if (!mounted.current) return;
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      const url = URL.createObjectURL(rendered.blob);
      objectUrl.current = url;
      setResult({ url, stats: rendered.stats, waveform: rendered.waveform });
    } catch (problem) {
      if (mounted.current) setError(problem.message || 'The offline render could not be completed. Please try again.');
    } finally {
      working.current = false;
      if (mounted.current) setProgress(null);
    }
  };

  const download = async () => {
    if (!result || downloading || working.current) return;
    setDownloading(true);
    setError('');
    try {
      // A same-origin Blob forces an actual download, including for hosted WAVs.
      if (!objectUrl.current) {
        downloadRequest.current = new AbortController();
        const response = await fetch(result.url, { signal: downloadRequest.current.signal });
        if (!response.ok) throw new Error('The WAV could not be downloaded. You can render a fresh copy below.');
        const blob = await response.blob();
        if (!mounted.current) return;
        objectUrl.current = URL.createObjectURL(blob);
      }
      const link = document.createElement('a');
      link.href = objectUrl.current;
      link.download = TRACK.filename;
      document.body.append(link);
      link.click();
      link.remove();
    } catch (problem) {
      if (mounted.current) setError(problem.message || 'The download failed. Please try again.');
    } finally {
      downloadRequest.current = null;
      if (mounted.current) setDownloading(false);
    }
  };

  return (
    <main className="music-test">
      <div className="mt-wrap">
        <header>
          <div className="mt-eyebrow">STANDALONE MUSIC TEST · 01</div>
          <h1>{TRACK.title}</h1>
          <p className="mt-intro">An instrumental house track, temporarily playing during races so you can audition it while driving.</p>
          <div className="mt-specs">
            <span>129 BPM</span><span>F♯ minor</span><span>90 seconds</span><span>48 kHz · 24-bit stereo WAV</span>
          </div>
        </header>

        <section className="mt-card" aria-label="Test track player and download">
          <div className="mt-card-top">
            <div className="mt-chords">F♯m → D → A → E</div>
            <span className="mt-small">Two bars per chord · No vocals</span>
          </div>
          {result && (
            <>
              {result.waveform && (
                <svg className="mt-wave" viewBox="0 0 800 80" preserveAspectRatio="none" role="img" aria-label="Waveform of the rendered 90-second track">
                  {result.waveform.map((peak, index) => <rect key={index} x={index * 5} y={40 - Math.max(1, peak * 37)} width="3" height={Math.max(2, peak * 74)} rx="1" fill="#42daa4" opacity={0.55 + peak * 0.45} />)}
                </svg>
              )}
              <audio key={result.url} ref={audio} controls preload="metadata" src={result.url} aria-label="Listen to Rising Line test track" />
            </>
          )}
          <div className="mt-actions">
            {result && !progress ? (
              <button className="mt-primary" onClick={download} disabled={downloading}><Download size={18} aria-hidden="true" />{downloading ? 'Preparing download…' : 'Download test track'}</button>
            ) : (
              <button className="mt-primary" onClick={render} disabled={!!progress}><Headphones size={18} aria-hidden="true" />{progress ? 'Rendering…' : 'Render 90-second test track'}</button>
            )}
            {result && !progress && <button className="mt-secondary" onClick={render} disabled={downloading}>Render again in this browser</button>}
          </div>
          {progress && (
            <div className="mt-progress" role="status" aria-live="polite">
              <span className="mt-small">{progress.stage} · {Math.round(progress.value * 100)}%</span>
              <progress value={progress.value} max="1" aria-label="Offline render progress" />
            </div>
          )}
          {error && <p className="mt-status mt-error" role="alert">{error}</p>}
          <p className="mt-status">{result ? 'Ready to listen or download. Playback starts only when you press play.' : 'Renders silently with Web Audio / OfflineAudioContext. Download and playback become available when the WAV is ready.'}</p>
          {result && <p className="mt-small">90.000 seconds · {(result.stats.bytes / 1000000).toFixed(1)} MB · −1.2 dBFS sample peak</p>}
        </section>

        <section aria-labelledby="mt-arrangement">
          <h2 id="mt-arrangement">Listening guide</h2>
          <ol className="mt-sections">
            {TRACK.sections.map((section) => <li key={section.start}><time>{timestamp(section.start)}</time><span>{section.name}</span></li>)}
          </ol>
        </section>
        <p className="mt-foot">Synthesized entirely in code. No samples from other recordings. The original driving track is preserved for restoration; your saved progress is unchanged.</p>
      </div>
    </main>
  );
}