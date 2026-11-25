import { useEffect, useRef } from "react";
import { createTrack } from "../game/track.ts";
import { trackDef } from "../game/tracks.ts";
import { createRouteMap } from "./routeMap.ts";

const WIDTH = 480,
  HEIGHT = 130,
  MARGIN = 16;

/** Draws the whole course, centred and fitted inside a canvas of this size in pixels, `margin` clear all round. */
function drawRoute(context: CanvasRenderingContext2D, id: number, width: number, height: number, margin: number, lineScale = 1) {
  const route = createRouteMap(createTrack(trackDef(id)));
  const xs = route.points.map((point) => point[0]),
    ys = route.points.map((point) => point[1]);
  const minX = Math.min(...xs),
    minY = Math.min(...ys);
  const wide = Math.max(...xs) - minX,
    tall = Math.max(...ys) - minY;
  // The card's strip is wide: a course longer than it is wide is turned a quarter, start on the left.
  const turned = tall > wide;
  const [left, top, spanX, spanY] = turned ? [-(minY + tall), minX, tall, wide] : [minX, minY, wide, tall];
  const scale = Math.max(1e-6, Math.min((width - 2 * margin) / spanX, (height - 2 * margin) / spanY));
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, width, height);
  context.translate((width - spanX * scale) / 2, (height - spanY * scale) / 2);
  context.scale(scale, scale);
  context.translate(-left, -top);
  if (turned) context.rotate(Math.PI / 2);
  route.draw(context, lineScale / scale);
}

/**
 * Route map of a track: the whole road from above with its jumps, turbo pads and No-Grip patches.
 * With `fit` it draws at its own size on screen, at the screen's pixel density, so it stays sharp.
 */
export default function TrackThumb({ id, fit = false }: { id: number; fit?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current,
      context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    if (!fit) return drawRoute(context, id, WIDTH, HEIGHT, MARGIN);
    const paint = () => {
      const ratio = window.devicePixelRatio || 1;
      const width = Math.round(canvas.clientWidth * ratio),
        height = Math.round(canvas.clientHeight * ratio);
      if (!width || !height) return;
      canvas.width = width;
      canvas.height = height;
      // Line weights a little under the campaign card's, which is drawn large and shown smaller.
      // The margin clears the widest mark, a loop's ring, which reaches 12.5 line units from the road's centre.
      const line = 0.8 * ratio;
      drawRoute(context, id, width, height, 14 * line, line);
    };
    paint();
    const observer = new ResizeObserver(paint);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [id, fit]);
  return <canvas ref={ref} className="sm-thumb" width={WIDTH} height={HEIGHT} aria-hidden />;
}