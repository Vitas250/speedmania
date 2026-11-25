/** Fade-in on entering the menu, fade-out on leaving it, in seconds. */
const FADE_IN = 1.5;
const FADE_OUT = 0.8;

/**
 * Loops a generated track on two alternating streams: the next pass fades in over the last four
 * seconds while this one fades out. Starting and stopping fade the whole loop in and out.
 */
export function createMusicLoop(url: string) {
  const streams = [new Audio(url), new Audio(url)];
  streams.forEach((stream) => { stream.preload = "auto"; stream.volume = 0; });
  let active = 0, volume = 0, running = false, primed = false, mixing = false, frame = 0, disposed = false;
  /** The start/stop fade, 0 to 1, and where it is heading. */
  let fade = 0, fadeTarget = 0, lastTick = 0;
  /** When the next pass comes in. */
  const turn = (stream: HTMLAudioElement) => stream.duration - Math.min(4, stream.duration / 2);

  function applyLevels() {
    const current = streams[active];
    const from = turn(current);
    const progress = mixing && current.duration > from
      ? Math.max(0, Math.min(1, (current.currentTime - from) / (current.duration - from)))
      : 0;
    // Equal-power fade, so the level never dips or bumps along it.
    const level = volume * Math.sin((fade * Math.PI) / 2);
    current.volume = level * Math.cos(progress * Math.PI / 2);
    streams[1 - active].volume = level * Math.sin(progress * Math.PI / 2);
  }

  function halt() {
    running = false;
    fade = 0;
    cancelAnimationFrame(frame);
    streams.forEach((stream) => stream.pause());
    applyLevels();
  }

  function tick(now: number) {
    if (!running || disposed) return;
    const dt = lastTick ? Math.min(0.1, (now - lastTick) / 1000) : 0;
    lastTick = now;
    fade = fadeTarget > fade ? Math.min(1, fade + dt / FADE_IN) : Math.max(0, fade - dt / FADE_OUT);
    if (fade === 0 && fadeTarget === 0) return halt();
    const current = streams[active];
    const next = streams[1 - active];
    const at = turn(current);
    // Seeking the idle stream a moment early wakes it, so it starts on time.
    if (!primed && current.currentTime >= at - 2) {
      primed = true;
      next.currentTime = 0;
    }
    if (!mixing && current.currentTime >= at) {
      mixing = true;
      void next.play().then(() => {
        if (!running || disposed) next.pause();
      }).catch(() => {});
    }
    applyLevels();
    if (current.ended) {
      current.pause();
      active = 1 - active;
      primed = false;
      mixing = false;
      applyLevels();
    }
    frame = requestAnimationFrame(tick);
  }

  return {
    get volume() { return volume; },
    set volume(value: number) { volume = Math.max(0, Math.min(1, value)); applyLevels(); },
    async play() {
      if (disposed) return;
      fadeTarget = 1;
      // Already playing, or fading out: it simply turns back up.
      if (running) return;
      running = true;
      try {
        await Promise.all(streams.map((stream, index) =>
          index === active || mixing ? stream.play() : Promise.resolve()));
        if (!running || disposed) { streams.forEach((stream) => stream.pause()); return; }
        cancelAnimationFrame(frame);
        lastTick = 0;
        frame = requestAnimationFrame(tick);
      } catch (error) {
        running = false;
        streams.forEach((stream) => stream.pause());
        throw error;
      }
    },
    /** Fades out, then stops; in a hidden tab, where frames stop, it stops at once. */
    pause() {
      fadeTarget = 0;
      if (running && document.hidden) halt();
    },
    dispose() {
      disposed = true;
      running = false;
      cancelAnimationFrame(frame);
      streams.forEach((stream) => { stream.pause(); stream.removeAttribute("src"); stream.load(); });
    },
  };
}