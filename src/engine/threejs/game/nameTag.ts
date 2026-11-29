import * as THREE from "three";

/** The name's foot stands this far above the road under the car, and the name shows up to this far away. */
const LABEL_LIFT = 1.5,
  LABEL_REACH = 320;
const LABEL_WIDE = 512,
  LABEL_TALL = 72;
/** A car the camera stands inside, as in the cockpit view, shows no name. */
export const EYE_CLEAR = 3.2;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * The username above a car: a see-through navy box that leans as the HUD's panels do, always facing the camera.
 * Shared by the online players' cars, the records panel's ghosts and the watched run's car. Add `sprite` to the car's group.
 */
export function createNameTag() {
  const canvas = document.createElement("canvas");
  canvas.width = LABEL_WIDE;
  canvas.height = LABEL_TALL;
  const context = canvas.getContext("2d")!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false });
  const sprite = new THREE.Sprite(material);
  // The label's foot, not its middle, stands at its place above the car.
  sprite.center.set(0.5, 0);
  sprite.position.y = LABEL_LIFT;
  let written = "";
  return {
    sprite,
    write(name: string) {
      if (name === written) return;
      written = name;
      const pad = 22,
        lean = 7,
        top = 4,
        foot = LABEL_TALL - 4,
        mid = LABEL_WIDE / 2,
        room = LABEL_WIDE - 2 * (pad + lean);
      context.clearRect(0, 0, LABEL_WIDE, LABEL_TALL);
      let size = 34;
      const font = () => (context.font = `italic 800 ${size}px "Segoe UI", Inter, "Helvetica Neue", Arial, sans-serif`);
      font();
      let wide = context.measureText(name).width;
      // A long name is written smaller to fit.
      if (wide > room) {
        size *= room / wide;
        wide = room;
        font();
      }
      const half = wide / 2 + pad;
      context.beginPath();
      context.moveTo(mid - half + lean, top);
      context.lineTo(mid + half + lean, top);
      context.lineTo(mid + half - lean, foot);
      context.lineTo(mid - half - lean, foot);
      context.closePath();
      context.fillStyle = "rgba(9, 20, 46, 0.6)";
      context.fill();
      context.fillStyle = "rgba(255,255,255,0.8)";
      context.fillRect(mid - half - lean, foot - 4, 2 * half, 4);
      context.fillStyle = "#fff";
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(name, mid, (top + foot) / 2 + 1);
      texture.needsUpdate = true;
    },
    /** Sizes the name for its distance from the camera, so it reads the same near and far; `opacity` fades it with its car. */
    fit(away: number, opacity = 1) {
      const tall = clamp(away * 0.044, 0.6, 14);
      sprite.visible = away < LABEL_REACH && away > EYE_CLEAR && opacity > 0.001;
      sprite.scale.set((tall * LABEL_WIDE) / LABEL_TALL, tall, 1);
      material.opacity = opacity;
    },
    dispose() {
      texture.dispose();
      material.dispose();
    },
  };
}

export type NameTag = ReturnType<typeof createNameTag>;