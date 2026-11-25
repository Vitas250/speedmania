import * as THREE from "three";
import { MULTIPLAYER_OPEN } from "./matchTypes.ts";
import { CENTRE_LAYOUT, PORTRAIT_LAYOUT, homeLayout, type StadiumLayout } from "./stadium.ts";

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Frames the menu camera on the car's stand at `show` (its floor's centre), for the screen and window,
 * and returns the stadium layout of that screen's group: home group (home, Style, Settings) cut on the
 * right, campaign group (Campaign, Multiplayer) centred.
 */
export function frameMenu(
  camera: THREE.PerspectiveCamera,
  show: THREE.Vector3,
  standHeight: number,
  screen: string,
  width: number,
  height: number,
): StadiumLayout {
  const aspect = width / height,
    portrait = aspect < 1,
    campaignGroup = screen === "tracks" || screen === "multiplayer";
  camera.fov = portrait ? 56 : 38;
  camera.clearViewOffset();
  // Pull back on narrow screens so the whole turntable stays in frame.
  if (portrait) {
    const distance = Math.max(13, 11.6 / aspect);
    camera.position.set(show.x, show.y + 2.4, show.z + distance);
    camera.lookAt(show.x, show.y + 2.6 + (distance - 13) * 0.18, show.z);
    return PORTRAIT_LAYOUT;
  }
  if (campaignGroup) {
    // Campaign and server list: the car sits low and centred, under the grid or the server cards.
    const reach = Math.max(1, 1.7 / aspect);
    camera.position.set(show.x, show.y + 2.6, show.z + 20 * reach);
    camera.lookAt(show.x, show.y + 0.5 + 3.85 * reach, show.z);
    return CENTRE_LAYOUT;
  }
  // Menu, garage and settings: the turntable fills the free area right of the left-hand panel, below the light ring.
  // The panel's right edge follows the menu's CSS.
  const pad = clamp(Math.min(width, height) * 0.04, 14, 44);
  const navHeight = (MULTIPLAYER_OPEN ? 4 : 3) * Math.min(64, height * 0.11) + 30;
  // The main menu's buttons: width, lean and hover nudge. Garage and settings keep the same framing, so the scene never shifts.
  const panel = Math.min(460, width * 0.34) + navHeight * 0.085 + 10;
  const left = pad + panel + 60,
    right = width - 40;
  // Pixels per metre at the turntable: half the screen wide, less when the side gaps
  // or the room under it for the floor reflection would not fit.
  const scale = Math.max(12, Math.min((width * 0.5) / 6.84, (right - left) / 7.25, (height * 0.38 - 40) / 2.3));
  const distance = height / (2 * Math.tan((camera.fov * Math.PI) / 360) * scale);
  // Looking down about 9 degrees keeps the turntable's top in view.
  camera.position.set(show.x, show.y + standHeight + distance * 0.156, show.z + distance * 0.988);
  camera.lookAt(show.x, show.y + standHeight, show.z);
  // Shift the framing, not the scene: the turntable's centre lands mid-way across the free area, 62% down.
  camera.setViewOffset(width, height, width / 2 - (left + right) / 2, height * (0.5 - 0.62), width, height);
  // Style and Settings hold a tall panel on the left: no floodlights behind it. The rings stay as on the home screen.
  return { ...homeLayout((left + right) / 2 / width, height), lampsFrom: screen === "menu" ? 0 : left / width };
}