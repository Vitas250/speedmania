import { useEffect, useRef } from "react";
import type { Live } from "../game/sim.ts";
import { createTrack, type TrackPoint } from "../game/track.ts";
import { trackDef } from "../game/tracks.ts";
import { createRouteMap } from "./routeMap.ts";

// The frame is four to three, FRAME pixels of the picture wide; the picture is a little wider, to fill the leaning frame (live-map.css).
const FRAME = 400,
  HEIGHT = 300,
  WIDTH = 488;
/** Metres of course across the frame. */
const VIEW = 875;
/** The frame's width in pixels of the campaign card's map: the road is drawn as heavy here as there. */
const CARD_PIXELS = 200;
/** The car stands this far down the frame, so more of the road ahead shows than of the road behind. */
const CAR_AT = 0.62;
/** Half the length of the car's arrow, in the picture's pixels. */
const ARROW = 17;

/**
 * Race HUD, the top of the pace panel: the track's route map under its sky, as on its campaign card.
 * It turns about the car, whose arrow always points up the frame, so the road ahead lies ahead on the map.
 */
export default function LiveMap({ id, live }: { id: number; live: Live }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const context = ref.current?.getContext("2d");
    if (!context) return;
    const track = createTrack(trackDef(id));
    const route = createRouteMap(track);
    /** Draws the map with the car at this place of the world, facing this way. */
    const draw = (x: number, z: number, heading: number) => {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, WIDTH, HEIGHT);
      context.translate(WIDTH / 2, HEIGHT * CAR_AT);
      context.rotate(heading);
      context.scale(FRAME / VIEW, FRAME / VIEW);
      // The map lies at minus the world's x and z.
      context.translate(x, z);
      route.draw(context, VIEW / CARD_PIXELS);
      // The car: an arrow in the picture's own pixels, larger than the map's dots.
      context.setTransform(1, 0, 0, 1, WIDTH / 2, HEIGHT * CAR_AT);
      context.beginPath();
      context.moveTo(0, -ARROW);
      context.lineTo(ARROW * 0.72, ARROW * 0.8);
      context.lineTo(0, ARROW * 0.38);
      context.lineTo(-ARROW * 0.72, ARROW * 0.8);
      context.closePath();
      context.lineJoin = "round";
      context.strokeStyle = "#0b1a3a";
      context.lineWidth = 9;
      context.stroke();
      context.strokeStyle = "#ffffff";
      context.lineWidth = 4.5;
      context.stroke();
      context.fillStyle = "rgba(255,255,255,0.8)";
      context.fill();
    };
    // Until the race's first frame the car stands on the start line.
    const start: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
    track.world(track.startS, start);
    draw(start.x, start.z, start.heading);
    live.map = draw;
    return () => {
      if (live.map === draw) live.map = null;
    };
  }, [id, live]);
  return (
    <figure className="sm-map" data-sky={trackDef(id).sky} aria-hidden>
      <canvas ref={ref} width={WIDTH} height={HEIGHT} />
    </figure>
  );
}