import type { Span, Track, TrackPoint } from "../game/track.ts";

/** The route is sampled this often along the course, in metres. */
const STEP = 8;

/**
 * A track's route seen from above, in metres, with the start at the bottom: the car's right is the map's right.
 * The campaign card and the race's live map draw it alike: the road with its jumps, loops, turbo pads and patches.
 */
export function createRouteMap(track: Track) {
  const frame: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
  const points: Array<[number, number]> = [];
  for (let s = 0; s <= track.length; s += STEP) {
    track.world(s, frame);
    points.push([-frame.x, -frame.z]);
  }
  const at = (s: number) => points[Math.min(points.length - 1, Math.max(0, Math.round(s / STEP)))];
  const line = (span: Span) => {
    const path = new Path2D();
    for (let s = span.s0; s <= span.s1; s += STEP) path.lineTo(...at(s));
    path.lineTo(...at(span.s1));
    return path;
  };
  const paint = (spans: Span[], color: string) => spans.map((span) => ({ path: line(span), color }));
  const course = line({ s0: track.startS, s1: track.finishS });
  const marks = [
    ...paint(track.noGrip, "#bfeaf8"),
    ...paint(track.engineOff, "#ff5a5a"),
    ...paint(track.turbos, "#ffffff"),
    ...paint(track.redTurbos, "#ffffff"),
    ...paint(track.walls, "#7df7ff"),
  ];
  const ramps = paint(
    track.ramps.map((span) => ({ s0: span.s0 - 10, s1: span.s1 + 10 })),
    "rgba(255,255,255,0.8)",
  );

  /**
   * Draws the route in the context's own units, which are metres until the caller scales them.
   * `unit` is how many of them one pixel of the campaign card's map covers: it sets every line's weight.
   */
  function draw(context: CanvasRenderingContext2D, unit: number) {
    const stroke = (path: Path2D, color: string, width: number) => {
      context.strokeStyle = color;
      context.lineWidth = width * unit;
      context.stroke(path);
    };
    const ring = (s: number, radius: number, color: string, width: number) => {
      context.beginPath();
      context.arc(...at(s), radius * unit, 0, Math.PI * 2);
      context.strokeStyle = color;
      context.lineWidth = width * unit;
      context.stroke();
    };
    const dot = (s: number, radius: number, fill: string, edge: string) => {
      context.beginPath();
      context.arc(...at(s), radius * unit, 0, Math.PI * 2);
      context.fillStyle = fill;
      context.fill();
      ring(s, radius, edge, 3);
    };
    context.lineCap = context.lineJoin = "round";
    stroke(course, "#0b1a3a", 12);
    stroke(course, "#f2f5fa", 9);
    stroke(course, "#5d6571", 6);
    context.lineCap = "butt";
    for (const mark of marks) stroke(mark.path, mark.color, 6);
    // A loop is a ring beside the road.
    for (const loop of track.loops) {
      ring(loop.s0 + loop.around / 2, 9, "#0b1a3a", 7);
      ring(loop.s0 + loop.around / 2, 9, "rgba(255,255,255,0.8)", 4);
    }
    for (const ramp of ramps) stroke(ramp.path, ramp.color, 6);
    track.checkpoints.forEach((s) => dot(s, 5, "#0b1a3a", "rgba(255,255,255,0.8)"));
    dot(track.startS, 6, "#1a5ee5", "#ffffff");
    dot(track.finishS, 6, "#ffffff", "#10141c");
  }

  return { points, draw };
}