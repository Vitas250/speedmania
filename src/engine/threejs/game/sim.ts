import * as THREE from "three";
import type { ThreeRuntime } from "../runtime.ts";
import type { GameStatus } from "../../../gameix/hud/game-status.ts";
import { registerPause, resumeGame } from "../../../gameix/pause.ts";
import { createAudio } from "./audio.ts";
import { RACE_INTRO_SECONDS } from "./raceMusic.ts";
import { COUNT_SECONDS } from "./countdownSound.ts";
import { WHEEL_RADIUS, buildCar, createCarMaterials, createGhostMaterials } from "./car.ts";
import { createCarEnvironment } from "./environment.ts";
import { createWheelGeometry } from "./wheel.ts";
import { TURNTABLE_HEIGHT, createMenuStage } from "./menuStage.ts";
import { frameMenu } from "./menuCamera.ts";
import { STEP, TOP, createBody, onRoad, spawnBody } from "./physics.ts";
import { createRapierDrive } from "./rapier/drive.ts";
import { createContactShadows } from "./contactShadows.ts";
import { createSkidMarks } from "./skidMarks.ts";
import { CAR_HULL, CAR_NOSE, CAR_TAIL } from "./carShape.ts";
import { underGate } from "./gateShape.ts";
import { SHADOW_REACH, aimSun } from "./sunShadow.ts";
import { FOG_DENSITY, SKIES, createStadium } from "./scenery.ts";
import {
  formatDelta,
  formatTime,
  loadSave,
  medalFor,
  storeSave,
  type CameraMode,
  type Garage,
  type Medal,
  type Save,
  type Settings,
} from "./storage.ts";
import { createReplayRecorder, placeGhost, reachFinish, showsRun } from "./ghost.ts";
import { createRecordGhosts } from "./recordGhosts.ts";
import { createRunWatcher } from "./watchRun.ts";
import { createFollowCamera } from "./followCamera.ts";
import { WALL, createFrame, createTrack, type TrackPoint } from "./track.ts";
import { createTrackMeshes } from "./trackMeshes.ts";
import { setCloudQuality } from "./clouds.ts";
import { GROUND_Y, createGrassField } from "./grass.ts";
import { createRoadEnvironment } from "./roadEnvironment.ts";
import { setStandEnvironment } from "./standMetal.ts";
import { TRACKS, isUnlocked, trackDef } from "./tracks.ts";
import { createAccount, onlineFacts, type OnlineFacts } from "./account.ts";
import { createRivals } from "./rivals.ts";
import { createRoom, roomFacts, type RoomFacts } from "./room.ts";
import { MULTIPLAYER_OPEN, type FromMatch, type MatchFacts, type ServerId, type ServerStatus } from "./matchTypes.ts";
import { createMultiplayer } from "./multiplayer.ts";
import { createServerList } from "./servers.ts";
import { createSpectator } from "./spectate.ts";
import { createServerBests } from "./serverBests.ts";

export type Screen = "menu" | "tracks" | "garage" | "settings" | "multiplayer" | "race";
export type Phase = "idle" | "countdown" | "running" | "finished";

export interface RunResult {
  time: number;
  medal: Medal;
  delta: number | null;
  newBest: boolean;
}

export interface HudFacts extends OnlineFacts {
  status: GameStatus;
  objective: string;
  screen: Screen;
  phase: Phase;
  count: string | null;
  /** The selected track: its number, name, champion time and checkpoint count. */
  trackId: number;
  trackName: string;
  champion: number;
  checkpoints: number;
  checkpoint: number;
  split: { text: string; tone: "ahead" | "behind" | "neutral" } | null;
  runSplits: number[];
  best: number | null;
  bestSplits: number[] | null;
  previous: number | null;
  /** Best time on every track, by track number. */
  bests: Record<number, number | null>;
  /** Whether any time is saved at all. */
  progress: boolean;
  /** The other players whose ghosts are picked in the selected track's in-game records panel, by username. */
  picks: string[];
  /** The player's own best on the selected track has its run saved, for their ghost and for watching. */
  ownGhost: boolean;
  /** The records row whose run is being watched, by username; null while driving. */
  watching: string | null;
  /** Records rows whose runs are on their way, by username. */
  ghostLoading: string[];
  /** The campaign screen shows leaderboard positions and records in place of medals. */
  boards: boolean;
  /** The track's online race: who is in it and what they have said. */
  room: RoomFacts;
  /** The race's records table, the track's leaderboard at the screen's left edge, is shown. */
  records: boolean;
  result: RunResult | null;
  /** The car is in an Engine-Off stretch and can only coast. */
  engineOff: boolean;
  paused: boolean;
  settings: Settings;
  garage: Garage;
  /** The multiplayer server's match while the player is on one, else null. */
  match: MatchFacts | null;
  /** Both servers' tracks and players, as the lobby last read them. */
  servers: Partial<Record<ServerId, ServerStatus>>;
  /** The server the player is joining, until its match arrives. */
  joining: ServerId | null;
  /** Time attack: when, on performance.now's clock, a finished run restarts by itself; null with none waiting. */
  restartAt: number | null;
}

export interface HudStore {
  getSnapshot(): HudFacts;
  update(patch: Partial<HudFacts>): void;
}

/** Per-frame readouts and touch input shared with the HUD without going through the store. */
export interface Live {
  timer: HTMLElement | null;
  speed: HTMLElement | null;
  /** The chat's text box, for T to start typing in. */
  chat: HTMLInputElement | null;
  /** Draws the race's live map with the car at this place of the world, facing this way. */
  map: ((x: number, z: number, heading: number) => void) | null;
  touch: { steer: number; accel: number; brake: number };
}

const SHOW = new THREE.Vector3(0, -600, 0);
const CAMERAS: CameraMode[] = ["chase", "close", "cockpit"];
/** The ghost shows once it is this many metres from the car. */
const GHOST_CLEAR = 0.2;
/** While the campaign screen is up, the selected track's table and its players online are read again this often, in milliseconds. */
const BOARD_REFRESH_MS = 15000;
/** Time attack: a finished run restarts by itself this long after the finish. */
const AUTO_RESTART_MS = 5000;
/** How far the sun stands from the car, in metres; its shadow's depth range is set close round this. */
const SUN_DISTANCE = 140;
/** A server's countdown hits are scheduled this many seconds before its 3, so the first is on time however the frames fall. */
const HITS_AHEAD = 0.25;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
/**
 * Steering keys (and the touch buttons) are on or off: the steering they give swings toward full lock at `on` a second, so it
 * takes a fifth of a second to get there, and back toward the middle (letting go, or swapping sides) at `back`, twice as
 * fast. A gamepad's stick steers as far as it is pushed, at once.
 */
const KEY_STEER = { on: 5, back: 10, grass: 2 / 3 };
/**
 * Below this speed (m/s, 50 km/h) with the throttle and the brake both held, the brake wins and the throttle does nothing:
 * stopped, the car reverses on S (Space only stops it). Faster, both work together (a drift's brake with the throttle on). With the throttle winning at a
 * standstill instead, the car crept forward until the brake caught it, and hung at a crawl between the two.
 */
const BOTH_PEDALS = 14;
/** How high the car stands, from the bottom of its wheels to its roll hoop (carShape.ts), for passing under the arches. */
const CAR_TALL = Math.max(...CAR_HULL.map(([, y]) => y));

/**
 * The other players whose ghosts are picked in each track's in-game records panel, by username: kept for this visit only,
 * so every player's eye but the player's own starts off when the game opens.
 */
const ghostPicks: Record<number, string[]> = {};

/** The selected track's facts and every track's best time. */
function trackFacts(save: Save, id: number) {
  const def = trackDef(id),
    record = save.tracks[def.id];
  return {
    objective: `Set a time on ${def.name}`,
    trackId: def.id,
    trackName: def.name,
    champion: def.champion,
    checkpoints: def.checkpoints.length,
    best: record?.best?.time ?? null,
    bestSplits: record?.best?.splits ?? null,
    previous: record?.previous ?? null,
    bests: Object.fromEntries(TRACKS.map((track) => [track.id, save.tracks[track.id]?.best?.time ?? null])),
    progress: Object.values(save.tracks).some((entry) => entry.best !== null || entry.previous !== null),
    picks: ghostPicks[def.id] ?? [],
    ownGhost: Boolean(record?.best && showsRun(record.best.replay, record.best.time)),
  };
}

export function initialFacts(): HudFacts {
  const save = loadSave();
  return {
    status: "ready",
    screen: "menu",
    phase: "idle",
    count: null,
    checkpoint: 0,
    split: null,
    runSplits: [],
    result: null,
    engineOff: false,
    paused: false,
    boards: true,
    room: roomFacts(),
    records: true,
    settings: save.settings,
    garage: save.garage,
    match: null,
    servers: {},
    joining: null,
    restartAt: null,
    watching: null,
    ghostLoading: [],
    ...trackFacts(save, 1),
    ...onlineFacts(),
  };
}

/** Frees a removed part of the scene. */
function release(root: THREE.Object3D) {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    mesh.geometry?.dispose();
    for (const material of [mesh.material].flat()) {
      if (!material) continue;
      for (const value of Object.values(material)) if ((value as THREE.Texture | null)?.isTexture) (value as THREE.Texture).dispose();
      material.dispose();
    }
  });
  root.removeFromParent();
}

export function createGame(runtime: ThreeRuntime, hud: HudStore, live: Live) {
  const save = loadSave();
  const { scene, renderer } = runtime;
  const camera = runtime.camera as THREE.PerspectiveCamera;
  const audio = createAudio();
  // Times read from the account show at once: personal bests, medals and the tiers they open.
  const account = createAccount(hud, save, () => hud.update(trackFacts(save, selected)));
  audio.setLevels(save.settings.volume, save.settings.muted, save.settings.engineVolume);

  // World: the selected track is built when its race starts and replaces the one before it.
  let selected = 1,
    def = trackDef(selected),
    track = createTrack(def),
    stadium = createStadium(track, save.settings.quality, renderer),
    // What the track's polished asphalt and walls reflect: its own sky and lights.
    roadEnv = createRoadEnvironment(renderer, def.sky);
  runtime.onDispose(() => roadEnv.dispose());
  const world = new THREE.Group();
  world.add(createTrackMeshes(track, roadEnv.texture), stadium.group);
  setStandEnvironment(roadEnv.texture);
  // Real grass blades round the camera, kept off the loaded track.
  const grass = createGrassField();
  grass.setLevel(save.settings.grass);
  grass.setTrack(track, stadium.clear);
  scene.add(grass.mesh);
  runtime.onDispose(grass.dispose);
  const stage = createMenuStage(renderer.domElement);
  stage.group.position.copy(SHOW);
  scene.add(world, stadium.sky, stage.group, camera);
  // Exponential haze: about 4% at 100 m, under a third at 300 m, half by 410 m, gone into the sky by 1 km.
  // The ground and grass take an extra haze of their own on top (groundHaze.ts).
  const raceFog = new THREE.FogExp2(0xd9907a, FOG_DENSITY);
  const raceBackground = new THREE.Color(0xd9907a),
    menuBackground = new THREE.Color(0x02040c);

  const hemisphere = new THREE.HemisphereLight(0xffd2b0, 0x2a3558, 1.1);
  const sun = new THREE.DirectionalLight(0xffd9a8, 2.6);
  // The sun's shadow covers only the ground round the car and moves with it, so all its detail is spent there.
  Object.assign(sun.shadow.camera, { left: -SHADOW_REACH, right: SHADOW_REACH, top: SHADOW_REACH, bottom: -SHADOW_REACH, near: SUN_DISTANCE - 45, far: SUN_DISTANCE + 40 });
  // A short depth range keeps the depths precise, so the offsets can be tiny: a larger one lets light leak
  // under the tires, a lighter band between each tire and its shadow. These meet the tires with no acne on the bodywork.
  sun.shadow.bias = -0.00002;
  sun.shadow.normalBias = 0.003;
  scene.add(hemisphere, sun, sun.target);
  // Filtered over a few texels by the shadow's radius: smooth, soft edges.
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const sunRace = new THREE.Vector3(),
    sunMenu = new THREE.Vector3(-0.2, 1, 0.35).normalize().multiplyScalar(SUN_DISTANCE);

  // Cars
  const environment = runtime.own(createCarEnvironment(renderer));
  const livery = createCarMaterials(save.garage.paint, save.garage.accent, environment.texture);
  const wheelGeometry = createWheelGeometry();
  const car = buildCar(livery.materials, wheelGeometry);
  const mirror = buildCar(livery.materials, wheelGeometry);
  mirror.group.scale.y = -1;
  const ghost = buildCar(createGhostMaterials(), wheelGeometry);
  ghost.group.traverse((object) => (object.castShadow = false));
  ghost.group.visible = false;
  scene.add(car.group, mirror.group, ghost.group);
  // The tyres' marks where they slide (the physics knows each tyre's slide).
  const skidMarks = runtime.own(createSkidMarks());
  scene.add(skidMarks.mesh);
  // The in-game records panel: other players' runs, fetched when picked or watched; their ghosts race with the player,
  // and a watched run drives the full car in its player's colours.
  const picked = createRecordGhosts(scene, wheelGeometry, environment.texture, hud, save, ghostPicks, () => selected, () => Boolean(multi.server));
  runtime.onDispose(picked.dispose);
  const watcher = createRunWatcher(scene, environment.texture, wheelGeometry);
  // Soft patches on the road under the tires and the body, so the car sits on it.
  const contact = createContactShadows(car.wheels.map((wheel) => wheel.parent!));
  scene.add(contact.group, contact.tireRoot);
  runtime.onDispose(contact.dispose);
  // The other players in the track's online race, and the room that tells of them.
  const rivals = createRivals(scene, environment.texture, wheelGeometry);
  const room = createRoom(hud, rivals, () => save.garage, (message) => onMatch(message));
  const servers = createServerList(hud);
  const spectator = createSpectator(camera);

  // Simulation state
  // The car drives in fixed steps; `shown` is where a frame finds it between two of them.
  const body = createBody(),
    drive = createRapierDrive(body),
    shown = drive.shown,
    recorder = createReplayRecorder();
  let mode: "menu" | "race" = "menu",
    phase: Phase = "idle",
    time = 0,
    countdown = 0,
    countdownFollowsMusic = false,
    shownCount: string | null = null,
    goTimer = 0,
    checkpoint = 0,
    /** The checkpoints passed this run, by index, in any order; and the one passed last, where a respawn puts the car. */
    passed = new Set<number>(),
    lastPassed = -1,
    finishAt: number | null = null,
    runSplits: number[] = [],
    splitTimer = 0,
    engineOff = false,
    jolt = 0,
    crashQuiet = 0,
    thumpQuiet = 0,
    wheelSpin = 0,
    steerVisual = 0,
    /** The steering the keys and touch buttons have swung to (see KEY_STEER). */
    keySteer = 0,
    baseFov = 60,
    aspect = 1,
    viewWidth = 1280,
    viewHeight = 720,
    menuSpin = 0.6,
    menuScreen: Screen = "menu",
    boards = true,
    boardAt = 0,
    prevKeys = new Set<string>(),
    prevPad: boolean[] = [],
    /** The records row being watched; the player's own run waits, paused, until it is left. */
    watching: string | null = null,
    watchAsk = 0,
    /** The picked ghosts' race time: the run's clock, running on after the player's finish so they reach theirs. */
    ghostClock = 0;
  /** The camera's smooth follow, for the player's car and for a watched run's: each keeps its own, so leaving a run finds the player's view as it was. */
  const driveView = { yaw: 0, y: 0 },
    watchView = { yaw: 0, y: 0 };
  /** The selected track's saved record. */
  const record = () => (save.tracks[selected] ??= { best: null, previous: null });
  // Implausibly short runs are not recorded.
  const minValidMs = () => (def.champion * 2) / 3;
  /** Only a signed-in player with a username drives; while the service cannot be reached, their times wait on this device. */
  const admitted = () => {
    const { state } = hud.getSnapshot().account;
    return state === "ready" || state === "offline";
  };
  /** The track's online race is for signed-in players with a username. A restart stays in it; one turned away before tries again. */
  // With RACE CAMPAIGN ONLINE off the room is never joined: nobody sees the player, and they see nobody.
  const joinRoom = () => (hud.getSnapshot().account.state === "ready" && save.settings.campaignOnline ? room.enter(def.id) : room.leave());

  // A multiplayer server: its match runs on the server's clock, and a player out of a round watches from the stands.
  let spectating = false,
    /** Rounds: the server's GO for the run counting down, on its clock; null for a run on the player's own countdown. */
    serverGoAt: number | null = null,
    /** The countdown's hits and music start as its 3 comes up. */
    musicPending = false,
    /** The campaign track selected before joining, selected again on leaving. */
    campaignTrack = 1;
  const multi = createMultiplayer({
    getMatch: () => hud.getSnapshot().match,
    setMatch: (match) => hud.update(match ? { match, joining: null } : { match }),
    send: room.send,
    seat: room.seat,
    rivals,
    showTrack,
    startRun: (goAt) => resetRun(goAt),
    spectate,
    stopRun,
    running: () => mode === "race" && !spectating && (phase === "countdown" || phase === "running"),
    loadedTrack: () => (mode === "race" ? def.id : 0),
    counted: (at) => void serverBests.counted(at),
  });
  // A server finish that counted is a personal best like a campaign one: on this device, the leaderboard and the medals.
  const serverBests = createServerBests(save, account.postBest, () => hud.update(trackFacts(save, selected)));
  function onMatch(message: FromMatch) {
    multi.receive(message);
  }
  const showOwnCar = (on: boolean) => (car.group.visible = contact.group.visible = contact.tireRoot.visible = on);

  /** Clicking a records row: watches that run, switches to it from another, or stops on the one watched. */
  async function watch(username: string, own: boolean) {
    if (mode !== "race" || multi.server) return;
    if (watching === username) return stopWatching();
    const ask = ++watchAsk;
    const run = own ? picked.ownRun(username) : await picked.fetchRun(username);
    if (!run || ask !== watchAsk || mode !== "race" || multi.server) return;
    watching = username;
    showOwnCar(false);
    ghost.group.visible = false;
    picked.hide();
    audio.silenceEngine();
    watcher.show(run);
    snapWatchView();
    hud.update({ watching });
  }

  /** The watched car's view stands straight behind it, with no follow to catch up. */
  function snapWatchView() {
    watchView.yaw = watcher.heading();
    watchView.y = watcher.position()?.y ?? 0;
  }

  /** Back to the player's own car, just where and as it was. */
  function stopWatching() {
    watchAsk++;
    if (watching === null) return;
    watching = null;
    watcher.hide();
    showOwnCar(true);
    camera.up.set(0, 1, 0);
    // A countdown left while watching counts on from where it stood.
    countdownFollowsMusic = false;
    hud.update({ watching: null });
    runtime.input.focus();
  }

  /** A frame spent watching: the player's run stands still while the watched car drives. */
  function watchFrame(dt: number) {
    // Back at the line, the view joins the car there rather than swinging back down the track.
    if (watcher.update(dt)) snapWatchView();
    const watched = watcher.car();
    if (watched) {
      // The player's own camera setting and follow, on the watched car as it stands on the road.
      const { x, y, z } = watched.position;
      const ratio = followCamera(dt, watchView, x, y, z, watcher.heading(), watcher.speed(), watched, track.warped ? "car" : null);
      camera.fov = baseFov + ratio * 13;
    }
    camera.updateProjectionMatrix();
    watcher.fitName(camera.position);
    stadium.sky.position.copy(camera.position);
    const at = watcher.position() ?? car.group.position;
    aimSun(sun, at, sunRace);
    stadium.crowd(camera.position);
    rivals.update(dt, camera.position, at);
    room.update(car.group, steerVisual, 0, phase === "idle");
    audio.silenceEngine();
    if (hud.getSnapshot().records && performance.now() - boardAt >= BOARD_REFRESH_MS) loadBoard(true);
  }

  /** A server's track: loaded and shown, the car standing on the grid with no run started. */
  function showTrack(id: number) {
    resumeGame("player");
    stopWatching();
    picked.clear();
    forgetPicks();
    selected = id;
    hud.update({ ...trackFacts(save, selected), screen: "race", status: "playing" });
    loadTrack();
    setMode("race");
    spawnAt(track.startS);
    drive.reset();
    spectating = false;
    serverGoAt = null;
    musicPending = false;
    showOwnCar(true);
    camera.up.set(0, 1, 0);
    phase = "idle";
    checkpoint = 0;
    passed = new Set();
    lastPassed = -1;
    runSplits = [];
    engineOff = false;
    ghost.group.visible = false;
    stadium.arches.forEach((arch) => arch.setPassed(false));
    if (live.timer) live.timer.textContent = formatTime(0);
    hud.update({ phase, count: null, checkpoint, split: null, runSplits, result: null, engineOff, restartAt: null });
  }

  /** Off the road for the rest of the round: the camera follows the leader. */
  function spectate() {
    spectating = true;
    phase = "idle";
    serverGoAt = null;
    musicPending = false;
    showOwnCar(false);
    spectator.reset();
    ghost.group.visible = false;
    audio.silenceEngine();
    hud.update({ phase, count: null, split: null, engineOff: false });
  }

  /** The server ended the round or the track: a run still on stops where it is. */
  function stopRun() {
    if (phase === "running") multi.abandon();
    phase = "finished";
    serverGoAt = null;
    hud.update({ phase, count: null, split: null, restartAt: null });
  }

  /** Joins a multiplayer server; the race opens when its match arrives. */
  function joinServer(id: ServerId) {
    if (!MULTIPLAYER_OPEN || mode !== "menu" || hud.getSnapshot().account.state !== "ready" || multi.server) return;
    campaignTrack = selected;
    multi.join(id);
    room.join(id);
    hud.update({ joining: id });
  }

  /** Leaves the server, back to the campaign's own track and race room. */
  function leaveServer() {
    multi.leave();
    room.leave();
    spectating = false;
    serverGoAt = null;
    musicPending = false;
    showOwnCar(true);
    camera.up.set(0, 1, 0);
    selected = campaignTrack;
    hud.update({ ...trackFacts(save, selected), joining: null });
  }

  /** Restart: a new run in the campaign; on a server, as its mode allows. */
  function restart() {
    if (multi.server) multi.restart();
    else resetRun();
  }

  /** Builds the selected track in place of the loaded one. */
  function loadTrack() {
    if (def.id === selected) return;
    [...world.children].forEach(release);
    release(stadium.sky);
    def = trackDef(selected);
    track = createTrack(def);
    skidMarks.clear();
    stadium = createStadium(track, save.settings.quality, renderer);
    roadEnv.dispose();
    roadEnv = createRoadEnvironment(renderer, def.sky);
    world.add(createTrackMeshes(track, roadEnv.texture), stadium.group);
    setStandEnvironment(roadEnv.texture);
    scene.add(stadium.sky);
    grass.setTrack(track, stadium.clear);
  }

  /** The blades show in a race when the grass setting is medium or high. */
  const showGrass = () => {
    grass.setLevel(save.settings.grass);
    grass.mesh.visible = mode === "race" && save.settings.grass !== "low";
  };
  // Frame times in a race: grass falls back a level when the game stays under 50 FPS for a few seconds.
  let slowFor = 0,
    lastFrame = 0;
  function watchFrameRate() {
    const now = performance.now(),
      gap = (now - lastFrame) / 1000;
    lastFrame = now;
    // A long gap is a hidden tab or a pause, not a slow frame.
    if (!grass.mesh.visible || gap > 0.5) return void (slowFor = 0);
    // Slow time builds up and good frames pay it back twice as fast, so a hitch or two never counts.
    slowFor = gap > 1 / 50 ? slowFor + gap : Math.max(0, slowFor - gap * 2);
    if (slowFor > 3) {
      slowFor = 0;
      setSettings({ grass: save.settings.grass === "high" ? "medium" : "low" });
    }
  }

  function applyQuality() {
    const quality = save.settings.quality;
    const cap = quality === "low" ? 1 : quality === "medium" ? 1.5 : 2;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap));
    runtime.setAntialias(save.settings.antialias);
    setCloudQuality(quality);
    stadium.crowdQuality(quality);
    const shadows = quality !== "low";
    renderer.shadowMap.enabled = shadows;
    sun.castShadow = shadows;
    const size = quality === "high" ? 4096 : 2048;
    sun.shadow.radius = quality === "high" ? 4 : 3;
    if (sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.set(size, size);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
  }

  // The car drives loops and wall rides as flat road; this stands it on the road as built.
  const section = createFrame(),
    centre: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 },
    basis = new THREE.Matrix4(),
    turn = new THREE.Quaternion(),
    unwind = new THREE.Quaternion(),
    upward = new THREE.Vector3(0, 1, 0);
  /** Puts an object posed on the unrolled course, its rotation already set, in its place on the road as built. */
  function standOnTrack(object: THREE.Object3D, x: number, y: number, z: number) {
    // A free car (off the road beside a loop or under a wall ride) is posed in the world as it is.
    if (!track.warped || body.free) object.position.set(x, y, z);
    else {
      const s = track.lift(x, y, z, shown.s, object.position);
      if (track.special(s)) {
        track.frame(s, section);
        track.at(s, centre);
        basis.set(section.lx, section.ux, section.fx, 0, section.ly, section.uy, section.fy, 0, section.lz, section.uz, section.fz, 0, 0, 0, 0, 1);
        object.quaternion.premultiply(unwind.setFromAxisAngle(upward, -centre.heading)).premultiply(turn.setFromRotationMatrix(basis));
      }
    }
    object.updateMatrixWorld();
  }

  const under: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
  function placeCar() {
    car.group.rotation.set(-shown.pitch, shown.yaw, -shown.roll, "YXZ");
    standOnTrack(car.group, shown.x, shown.y, shown.z);
    // The contact shadows lie on the road under the car, at the road's own angle there, whatever the car does in the air; under
    // a car off the road (past its walls, or free beside a loop or under a wall ride), on the grass.
    const offRoad = (lat: number, s: number) => Math.abs(lat) > track.half(s) + WALL;
    const free = body.free || offRoad(body.lat, shown.s),
      ground = free ? GROUND_Y : track.ground(shown.s, body.lat);
    track.at(shown.s, under);
    const tx = Math.sin(under.heading),
      tz = Math.cos(under.heading),
      fx = Math.sin(shown.yaw),
      fz = Math.cos(shown.yaw);
    const pitch = free ? 0 : Math.atan(under.slope * (fx * tx + fz * tz) + under.tanBank * (-fx * tz + fz * tx));
    const roll = free ? 0 : Math.atan(under.slope * (-fz * tx + fx * tz) + under.tanBank * (fz * tz + fx * tx));
    contact.group.rotation.set(-pitch, shown.yaw, -roll, "YXZ");
    standOnTrack(contact.group, shown.x, ground, shown.z);
    // Each tire's patch: straight down from its wheel to the road, lying at the road's own angle at that spot.
    const cos = Math.cos(shown.yaw),
      sin = Math.sin(shown.yaw);
    for (const tire of contact.tires) {
      const { x: ox, z: oz } = tire.userData.offset as THREE.Vector3;
      const wx = shown.x + ox * cos + oz * sin,
        wz = shown.z - ox * sin + oz * cos;
      const hit = free ? null : track.locate(wx, wz, shown.s);
      if (!hit || offRoad(hit.lat, hit.s)) {
        tire.rotation.set(0, shown.yaw, 0, "YXZ");
        standOnTrack(tire, wx, GROUND_Y, wz);
        continue;
      }
      track.at(hit.s, under);
      // The rise of a ramp counts in the road's slope there.
      const climb = under.slope + (track.rampHeight(hit.s + 0.25) - track.rampHeight(hit.s - 0.25)) * 2;
      const tx2 = Math.sin(under.heading),
        tz2 = Math.cos(under.heading);
      const tirePitch = Math.atan(climb * (fx * tx2 + fz * tz2) + under.tanBank * (-fx * tz2 + fz * tx2));
      const tireRoll = Math.atan(climb * (-fz * tx2 + fx * tz2) + under.tanBank * (fz * tz2 + fx * tx2));
      tire.rotation.set(-tirePitch, shown.yaw, -tireRoll, "YXZ");
      standOnTrack(tire, wx, track.ground(hit.s, hit.lat), wz);
    }
    contact.setHeight(Math.max(0, shown.y - ground));
  }

  function spawnAt(s: number) {
    spawnBody(body, track, s);
    drive.place();
    skidMarks.lift();
    driveView.yaw = body.yaw;
    driveView.y = body.y;
    jolt = 0;
    car.spinBlur(0);
    placeCar();
    // A respawn moves the car in an instant; the replay carries on from where it lands.
    recorder.jump(car.group);
  }

  function setMode(next: "menu" | "race") {
    mode = next;
    const racing = next === "race";
    camera.clearViewOffset();
    camera.up.set(0, 1, 0);
    world.visible = stadium.sky.visible = racing;
    showGrass();
    stage.group.visible = mirror.group.visible = !racing;
    // Each track races under its tier's sky.
    const sky = SKIES[def.sky];
    raceFog.color.set(sky.fog);
    raceBackground.set(sky.fog);
    // The sun stands a little higher than the sky's own, so the car's shadow falls mostly under it.
    sunRace.set(...sky.light.direction).normalize();
    sunRace.y += 0.6;
    sunRace.normalize().multiplyScalar(SUN_DISTANCE);
    // The showroom has no sky behind it, so no haze.
    scene.fog = racing ? raceFog : null;
    scene.background = racing ? raceBackground : menuBackground;
    hemisphere.color.set(racing ? sky.fill[0] : 0x6f9cff);
    hemisphere.groundColor.set(racing ? sky.fill[1] : 0x05122a);
    sun.color.set(racing ? sky.light.color : 0xd6e6ff);
    // The menu is a night scene: the stage's own spot and rim lights carry the car.
    hemisphere.intensity = racing ? sky.fill[2] : 0.55;
    sun.intensity = racing ? sky.light.intensity : 1.1;
    // Stop menu music before resetRun starts the pads with the countdown.
    // Instant retries stay in race mode and leave the playing music untouched.
    audio.music(racing ? "none" : "menu");
    if (!racing) {
      stopWatching();
      picked.clear();
      room.leave();
      phase = "idle";
      ghost.group.visible = false;
      audio.silenceEngine();
      livery.setSpeed(0);
      livery.setBrake(false, 1);
      car.spinBlur(0);
      car.group.position.copy(SHOW).setY(SHOW.y + TURNTABLE_HEIGHT);
      car.group.rotation.set(0, menuSpin, 0);
      car.steering.forEach((pivot) => (pivot.rotation.y = 0.3));
      frameMenuCamera();
    }
  }

  function frameMenuCamera() {
    // One stadium, laid out for the screen's group as the camera now frames it.
    stage.layout(camera, aspect, frameMenu(camera, SHOW, TURNTABLE_HEIGHT, menuScreen, viewWidth, viewHeight));
    aimSun(sun, SHOW, sunMenu);
  }

  /** A new run from the grid. `goAt` is a Rounds server's GO: the countdown runs to it on the server's clock. */
  function resetRun(goAt?: number) {
    if (!multi.server) joinRoom();
    stopWatching();
    spectating = false;
    showOwnCar(true);
    camera.up.set(0, 1, 0);
    skidMarks.clear();
    spawnAt(track.startS);
    drive.reset();
    recorder.start(car.group);
    // The menu shows the car with its wheels turned; on the grid they point straight ahead.
    steerVisual = 0;
    car.steering.forEach((pivot) => (pivot.rotation.y = 0));
    audio.resetEngine();
    phase = "countdown";
    time = 0;
    serverGoAt = goAt ?? null;
    if (goAt !== undefined) serverBests.clear();
    musicPending = goAt !== undefined;
    countdown = goAt === undefined ? RACE_INTRO_SECONDS : (goAt - multi.now()) / 1000;
    countdownFollowsMusic = goAt === undefined && audio.raceMusic();
    shownCount = goAt === undefined ? "3" : null;
    goTimer = 0;
    checkpoint = 0;
    passed = new Set();
    lastPassed = -1;
    finishAt = null;
    runSplits = [];
    splitTimer = 0;
    engineOff = false;
    runtime.input.clear();
    stadium.arches.forEach((arch) => arch.setPassed(false));
    ghost.group.visible = false;
    ghostClock = 0;
    if (live.timer) live.timer.textContent = formatTime(0);
    hud.update({
      status: "playing",
      screen: "race",
      phase,
      count: shownCount,
      checkpoint: 0,
      split: null,
      runSplits: [],
      result: null,
      engineOff,
      paused: false,
      restartAt: null,
    });
    runtime.input.focus();
  }

  /** Entering a track: every other player's eye starts off. Restarts, respawns, the pause menu and watching keep them. */
  function forgetPicks() {
    for (const id of Object.keys(ghostPicks)) delete ghostPicks[Number(id)];
    hud.update({ picks: [] });
  }

  function startRace() {
    resumeGame("player");
    if (mode !== "race") {
      forgetPicks();
      loadTrack();
      setMode("race");
    }
    resetRun();
  }

  /** From the finish: races the track after this one, when it is open. */
  function nextTrack() {
    if (phase !== "finished" || !isUnlocked(selected + 1, hud.getSnapshot().bests)) return;
    selected++;
    forgetPicks();
    // Another track, another race: its records are read afresh.
    hud.update(trackFacts(save, selected));
    loadBoard();
    resumeGame("player");
    loadTrack();
    setMode("race");
    resetRun();
  }

  /** Picks an open track on the campaign screen. */
  function selectTrack(id: number) {
    if (mode !== "menu" || !isUnlocked(id, hud.getSnapshot().bests)) return;
    selected = id;
    hud.update(trackFacts(save, selected));
    loadBoard();
  }

  function go(screen: Exclude<Screen, "race">) {
    if (multi.server) leaveServer();
    resumeGame("player");
    menuScreen = screen;
    if (mode !== "menu") setMode("menu");
    else frameMenuCamera();
    engineOff = false;
    // The campaign screen opens on the leaderboards and keeps its view through a race; the main menu puts it back on them.
    if (screen === "menu") boards = true;
    hud.update({
      status: "ready",
      screen,
      phase: "idle",
      count: null,
      split: null,
      result: null,
      engineOff,
      paused: false,
      boards,
      restartAt: null,
    });
    if (screen === "tracks") refreshBoards();
  }

  /** In a race: shows or hides the records table. */
  function toggleRecords() {
    if (mode !== "race") return;
    const records = !hud.getSnapshot().records;
    hud.update({ records });
    if (records && !multi.server) loadBoard(true);
  }

  /** Reads the selected track's table and who is racing on it, which the campaign screen shows in both its views. A quiet read keeps what is shown until it answers. */
  function loadBoard(quiet = false) {
    boardAt = performance.now();
    void account.loadBoard(selected, quiet);
  }

  /** Reads the player's ranks and the selected track's table afresh. */
  function refreshBoards() {
    void account.sync();
    loadBoard();
  }

  /** Campaign screen: swaps the medals for leaderboard positions and the selected track's records, or back. */
  function showBoards(on: boolean) {
    if (mode !== "menu" || menuScreen !== "tracks") return;
    boards = on;
    hud.update({ boards });
    if (on) refreshBoards();
  }

  function respawn() {
    // Not once the car has crossed the finish line: the run is over, a moment before the clock shows it.
    if (phase !== "running" || finishAt !== null) return;
    spawnAt(lastPassed >= 0 ? track.checkpoints[lastPassed] : track.startS);
    audio.respawn();
  }

  /** The pause menu opens over the race, which runs on: only the player's driving stops while it is up. */
  function pause() {
    // On a server the race goes on after the finish: the pause menu is how to leave it.
    if (mode !== "race" || (phase === "finished" && !multi.server) || hud.getSnapshot().paused) return;
    hud.update({ paused: true });
  }

  function resume() {
    hud.update({ paused: false });
    runtime.input.focus();
  }

  function setSettings(patch: Partial<Settings>) {
    Object.assign(save.settings, patch);
    storeSave(save);
    audio.setLevels(save.settings.volume, save.settings.muted, save.settings.engineVolume);
    if (patch.quality) applyQuality();
    if (patch.antialias !== undefined) runtime.setAntialias(patch.antialias);
    if (patch.grass) showGrass();
    // Turned off: any presence still showing goes at once.
    if (patch.campaignOnline === false && !multi.server) room.leave();
    // Turned on: who is racing now is read afresh, for the table's lights, the online window and the IN-GAME badges.
    if (patch.campaignOnline === true && mode === "menu") loadBoard(true);
    hud.update({ settings: { ...save.settings } });
  }

  /**
   * Erases every saved time, split, medal and ghost, and a signed-in player's leaderboard times; settings and the garage stay.
   * False, with nothing erased here, when the leaderboard could not be reached.
   */
  async function resetProgress() {
    if (!(await account.eraseTimes())) return false;
    save.tracks = {};
    storeSave(save);
    ghost.group.visible = false;
    // Tiers that the erased medals had opened close again.
    if (!isUnlocked(selected, {})) selected = 1;
    hud.update(trackFacts(save, selected));
    return true;
  }

  function setGarage(patch: Partial<Garage>) {
    Object.assign(save.garage, patch);
    storeSave(save);
    livery.setPaint(save.garage.paint);
    livery.setAccent(save.garage.accent);
    hud.update({ garage: { ...save.garage } });
    // The account takes the colours once the player has settled on them.
    clearTimeout(lookTimer);
    lookTimer = setTimeout(() => void account.sync(), 1500);
  }
  let lookTimer: ReturnType<typeof setTimeout> | undefined;
  runtime.onDispose(() => clearTimeout(lookTimer));

  /** A records row's eye: the player's own is the GHOST setting; another player's ghost is picked or dropped for the selected track. */
  function pickGhost(username: string, own: boolean) {
    if (own) return setSettings({ ghost: !save.settings.ghost });
    const picks = ghostPicks[selected] ?? [];
    // A ghost turned on is fetched now and joins the race as soon as it is here, in time with the run.
    if (!picks.includes(username)) void picked.fetchRun(username);
    ghostPicks[selected] = picks.includes(username) ? picks.filter((name) => name !== username) : [...picks, username];
    hud.update({ picks: ghostPicks[selected] });
  }

  function cycleCamera() {
    setSettings({ camera: CAMERAS[(CAMERAS.indexOf(save.settings.camera) + 1) % CAMERAS.length] });
  }

  /** The car went through checkpoint `index` at `at` seconds: each counts once, in whatever order they are passed. */
  function crossCheckpoint(index: number, at: number) {
    if (passed.has(index)) return;
    const ms = Math.round(at * 1000);
    passed.add(index);
    lastPassed = index;
    runSplits = [...runSplits, ms];
    checkpoint = passed.size;
    stadium.arches[index].setPassed(true);
    audio.play("checkpoint");
    // Against the best run's split for as many checkpoints passed.
    const reference = record().best?.splits[checkpoint - 1];
    const delta = reference === undefined ? null : ms - reference;
    splitTimer = 2.6;
    hud.update({
      checkpoint,
      runSplits,
      split:
        delta === null
          ? { text: formatTime(ms), tone: "neutral" }
          : { text: formatDelta(delta), tone: delta <= 0 ? "ahead" : "behind" },
    });
  }

  function finishRun(at: number) {
    const ms = Math.round(at * 1000);
    phase = "finished";
    time = at;
    if (live.timer) live.timer.textContent = formatTime(ms);
    // On a server the time goes to the server alone: campaign bests, medals, ghosts and leaderboards stay as they were.
    if (multi.server) {
      // A full run waits for the server's word; once it counts, it is saved as a campaign best would be.
      const complete = checkpoint === track.checkpoints.length,
        best = record().best?.time ?? null,
        newBest = complete && ms >= minValidMs() && (best === null || ms < best);
      if (complete) {
        serverBests.finished({ track: def.id, time: ms, splits: [...runSplits, ms], replay: reachFinish(recorder.poses(), ms) });
        multi.finish(ms, [...runSplits, ms]);
      }
      audio.finish(newBest, medalFor(ms, def.champion));
      // Time attack: the next run starts by itself a few seconds on, unless the player restarts first.
      hud.update({ status: "won", phase, split: null, restartAt: multi.server === "timeattack" ? performance.now() + AUTO_RESTART_MS : null });
      return;
    }
    // Checkpoint order is enforced while driving; implausibly short runs are not recorded.
    const valid = checkpoint === track.checkpoints.length && ms >= minValidMs();
    const saved = record();
    const previousBest = saved.best?.time ?? null;
    const newBest = valid && (previousBest === null || ms < previousBest);
    if (valid) {
      // The replay is kept up to the finish line itself.
      if (newBest) saved.best = { time: ms, splits: [...runSplits, ms], replay: reachFinish(recorder.poses(), ms) };
      saved.previous = ms;
      storeSave(save);
      // A new best goes to the leaderboard; the records table then shows it.
      if (newBest) void account.sync().then(() => loadBoard(true));
    }
    const medal = medalFor(ms, def.champion);
    audio.finish(newBest, medal);
    hud.update({
      ...trackFacts(save, selected),
      status: "won",
      phase,
      split: null,
      // A run that ends under the pause menu goes straight to its results.
      paused: false,
      result: { time: ms, medal, delta: previousBest === null ? null : ms - previousBest, newBest },
    });
  }

  function readPad() {
    const pad = navigator.getGamepads?.().find((candidate) => candidate && candidate.connected);
    if (!pad) return { steer: 0, accel: 0, brake: 0, buttons: [] as boolean[] };
    const value = (index: number) => pad.buttons[index]?.value ?? 0;
    const stick = Math.abs(pad.axes[0] ?? 0) > 0.12 ? pad.axes[0] : 0;
    return {
      steer: clamp(stick + value(15) - value(14), -1, 1),
      accel: Math.max(value(7), value(0)),
      brake: Math.max(value(6), value(2)),
      buttons: pad.buttons.map((button) => button.pressed),
    };
  }

  const lineFrame: TrackPoint = { x: 0, y: 0, z: 0, heading: 0, tanBank: 0, slope: 0 };
  /**
   * A step of the run took the car into a checkpoint's or the finish's arch: the car's leading end (its nose, or its tail
   * reversing) reached the middle of the arch, from either side. The checkpoints count in any order; the finish once all are
   * passed. The moment is worked out within the step, so it is the same at any frame rate.
   */
  function crossLines(from: number, start: number) {
    if (phase !== "running" || finishAt !== null) return;
    // Only on the road: driving past a line on the grass beside it, or under it, crosses nothing.
    if (!onRoad(track, body)) return;
    // And only through its arch: under the band, not flying over it or hitting it on the way.
    const through = (line: number) => underGate(track.half(line), body.lat, body.y - track.ground(body.s, body.lat), CAR_TALL);
    // The car's ends along the road, ahead of and behind its middle: its nose and tail as it faces the road here.
    const along = Math.cos(body.yaw - track.at(body.s, lineFrame).heading),
      ahead = Math.max(CAR_NOSE * along, CAR_TAIL * along),
      behind = Math.min(CAR_NOSE * along, CAR_TAIL * along);
    /** When in the step the car's leading end reached the line, or null if it did not. */
    const reached = (line: number) => {
      if (!through(line)) return null;
      const moved = body.s - from;
      // Coming up the road: its front end; coming back down it: its back end.
      if (from + ahead < line && body.s + ahead >= line) return start + (STEP * (line - from - ahead)) / Math.max(moved, 1e-6);
      if (from + behind > line && body.s + behind <= line) return start + (STEP * (line - from - behind)) / Math.min(moved, -1e-6);
      return null;
    };
    track.checkpoints.forEach((line, index) => {
      if (passed.has(index)) return;
      const at = reached(line);
      if (at !== null) crossCheckpoint(index, at);
    });
    if (checkpoint === track.checkpoints.length) {
      const at = reached(track.finishS);
      if (at !== null) finishAt = at;
    }
  }

  /** Drives the car through the frame, then lets the sounds and the wheels follow. */
  function step(dt: number, steer: number, accel: number, brake: number, pressed: boolean) {
    const report = drive.advance(dt, track, steer, accel, brake, pressed, crossLines);
    skidMarks.add(drive.takeSkids());
    if (report.turbo) audio.turbo(body.surge ? 2 : 1);
    // Landings and hits share one thump, at most one per impact: scraping on along a wall costs no speed, so plays nothing,
    // and a short pause keeps a hit and the landing that follows it from stacking up.
    thumpQuiet = Math.max(0, thumpQuiet - dt);
    const strength = Math.max(report.landed ? (report.impact - 8) / 22 : -1, report.crash > 1.5 ? report.crash / 50 : -1);
    if (strength >= 0 && !thumpQuiet) {
      audio.thump(strength);
      thumpQuiet = 0.15;
    }
    // Running into a block: one jolt of the view per crash, however long the contact lasts.
    crashQuiet = Math.max(0, crashQuiet - dt);
    if (report.crash > 4 && !crashQuiet) {
      jolt = Math.min(1, report.crash / 50);
      crashQuiet = 0.3;
    }
    wheelSpin += (report.rolling * dt) / WHEEL_RADIUS;
    steerVisual += (steer - steerVisual) * (1 - Math.exp(-12 * dt));
    car.roll(wheelSpin, report.rolling, steerVisual);
    placeCar();
    // The tyres' marks run right up to the tyres as drawn.
    skidMarks.tip(car.group);
    return report.speed;
  }

  /** The ghost drives the personal best: it stands where that run's car was at this moment of the race. */
  function updateGhost() {
    const best = record().best,
      replay = best && reachFinish(best.replay, best.time);
    // The player's campaign best races with them on Time attack; no ghost in Rounds.
    ghost.group.visible = Boolean(multi.server !== "rounds" && replay && save.settings.ghost && phase !== "countdown" && placeGhost(ghost.group, replay, time));
    // Standing in the car itself, as off the line before the two runs part, its surfaces would flicker through the car's: it stays hidden.
    if (ghost.group.visible && ghost.group.position.distanceToSquared(car.group.position) < GHOST_CLEAR ** 2) ghost.group.visible = false;
  }

  const followCamera = createFollowCamera(camera, () => save.settings.camera);
  /** Lifts a point of the course onto the road as built, about the player's car. */
  const rideRoad = (point: THREE.Vector3, up?: THREE.Vector3) => void track.lift(point.x, point.y, point.z, shown.s, point, up);

  function updateCamera(dt: number, speed: number) {
    // A spectator rides behind the leader; with nobody to follow, the view stays on the grid.
    const followed = spectating ? multi.leader() : null;
    if (followed && spectator.update(dt, followed)) {
      camera.fov = baseFov;
      camera.updateProjectionMatrix();
      stadium.sky.position.copy(camera.position);
      aimSun(sun, followed.position, sunRace);
      return;
    }
    const ratio = followCamera(dt, driveView, shown.x, shown.y, shown.z, shown.yaw, speed, car.group, track.warped && !body.free ? rideRoad : null);
    // A crash shakes the view and settles in under half a second.
    if (jolt > 0 && dt > 0) {
      camera.position.x += (Math.random() - 0.5) * jolt * 0.6;
      camera.position.y += (Math.random() - 0.5) * jolt * 0.6;
      jolt = Math.max(0, jolt - dt * 2.4);
    }
    camera.fov = baseFov + ratio * 13;
    camera.updateProjectionMatrix();
    stadium.sky.position.copy(camera.position);
    aimSun(sun, car.group.position, sunRace);
  }

  function updateRace(dt: number, pad: ReturnType<typeof readPad>) {
    const { input } = runtime;
    const hit = (code: string) => input.down.has(code) && !prevKeys.has(code);
    const padHit = (index: number) => Boolean(pad.buttons[index]) && !prevPad[index];
    // The pause menu runs on over the race: its own buttons answer, and the car gets no controls.
    const paused = hud.getSnapshot().paused;
    // Watching a record's run: ESC comes back to the player's car; nothing else of theirs moves meanwhile.
    if (watching !== null) {
      if (!paused && (hit("Escape") || padHit(9))) return stopWatching();
      // The camera keys work as when driving.
      if (!paused) {
        if (hit("KeyC") || padHit(5)) cycleCamera();
        CAMERAS.forEach((view, i) => {
          if (hit(`Digit${i + 1}`) || hit(`Numpad${i + 1}`)) setSettings({ camera: view });
        });
      }
      return watchFrame(dt);
    }
    // A server that turned the player away, or could not be reached: back to the server list.
    if (multi.server && (hud.getSnapshot().room.state === "off" || hud.getSnapshot().room.state === "full")) return go("multiplayer");
    if (!paused) {
      if (hit("Escape") || padHit(9)) return pause();
      // On a server Del gives a Rounds round up, or starts a new Time attack run.
      if (hit("Delete") || hit("Backspace") || padHit(8)) return restart();
      if (hit("KeyC") || padHit(5)) cycleCamera();
      // 1, 2 and 3, on the number row or the keypad: chase, close and cockpit views.
      CAMERAS.forEach((view, i) => {
        if (hit(`Digit${i + 1}`) || hit(`Numpad${i + 1}`)) setSettings({ camera: view });
      });
      // No ghost on a Rounds server; on a server the ranking is always up, so no records toggle.
      if (hit("KeyG") && multi.server !== "rounds") setSettings({ ghost: !save.settings.ghost });
      if (hit("KeyR") && !multi.server) toggleRecords();
      if (hit("KeyM")) setSettings({ muted: !save.settings.muted });
      // T starts a chat message: the keys go to its box until it is sent or left.
      if (hit("KeyT")) live.chat?.focus();
      if (phase === "finished" && (hit("Enter") || padHit(0))) return restart();
      if (phase === "finished" && padHit(1) && !multi.server) return go("tracks");
      if (hit("Enter") || padHit(3)) respawn();
    }
    const { restartAt } = hud.getSnapshot();
    if (restartAt !== null && performance.now() >= restartAt) {
      hud.update({ restartAt: null });
      if (phase === "finished") return restart();
    }
    // While the records table is up it stays current, by the clock.
    if (!multi.server && hud.getSnapshot().records && performance.now() - boardAt >= BOARD_REFRESH_MS) loadBoard(true);

    const axis = paused ? { x: 0, y: 0 } : input.axis(),
      keys = paused ? { throttle: 0, brake: 0 } : input.pedals();
    const wanted = paused ? 0 : clamp(axis.x + live.touch.steer, -1, 1);
    // On the grass the steering keys turn the wheels more slowly, `grass` as fast: full lock in 0.3 s.
    const grass = body.grounded && !onRoad(track, body) ? KEY_STEER.grass : 1;
    const swing = (wanted !== 0 && keySteer * wanted >= 0 ? KEY_STEER.on * grass : KEY_STEER.back) * dt;
    keySteer = paused ? 0 : keySteer + clamp(wanted - keySteer, -swing, swing);
    // The throttle and the brake work each on its own, held together too: the brake is one brake, on S, Down and Space alike.
    let steer = paused ? 0 : clamp(keySteer + pad.steer, -1, 1),
      accel = paused ? 0 : Math.max(keys.throttle, pad.accel, live.touch.accel),
      brake = paused ? 0 : Math.max(keys.brake, pad.brake, live.touch.brake);
    // Read the pedal before the movement lock; engine audio remains muted until GO.
    const signedSpeed = body.vx * Math.sin(body.yaw) + body.vz * Math.cos(body.yaw);
    // Space only brakes: unlike S, it never reverses once the car has stopped. In the air it is the air brake at any speed.
    if (!paused && input.down.has("Space") && (signedSpeed > 0.5 || !body.grounded)) brake = 1;
    // The air brake goes by the brake being down at all.
    const pressed = !paused && brake > 0;
    // Slow with both held, the brake wins (see BOTH_PEDALS).
    if (accel > 0 && (brake > 0 || (!paused && input.down.has("Space"))) && signedSpeed < BOTH_PEDALS) accel = 0;
    const engineThrottle = Math.max(accel, signedSpeed < 0.5 ? brake : 0);
    if (phase === "countdown") {
      // Numbers, scheduled synth cues and groove share one clock on every restart.
      if (serverGoAt !== null) {
        // Rounds: every player counts to the server's GO; the 3 and its music come up as the last stretch begins.
        countdown = (serverGoAt - multi.now()) / 1000;
        // The numbers and the hits both go by the server's GO: the hits are scheduled ahead on the audio clock for it, and
        // put back on it whenever they part, so a late start, a hidden tab or a clock correction never leaves them out of step.
        if (musicPending && countdown <= RACE_INTRO_SECONDS + HITS_AHEAD) {
          musicPending = false;
          audio.raceMusic(countdown - RACE_INTRO_SECONDS);
        } else if (!musicPending) audio.followCountdown(countdown - RACE_INTRO_SECONDS);
      } else {
        const musicRemaining = countdownFollowsMusic ? audio.introRemaining() : null;
        countdown = musicRemaining === null ? countdown - dt : Math.min(countdown, musicRemaining);
      }
      const label = countdown > RACE_INTRO_SECONDS ? null : countdown > 0 ? String(Math.min(3, Math.ceil(countdown / COUNT_SECONDS))) : "GO";
      if (label !== shownCount) {
        shownCount = label;
        hud.update({ count: label });
      }
      if (countdown <= 0) {
        // Only the part of this frame after GO belongs to driving and the race timer.
        dt = Math.min(dt, Math.max(0, -countdown));
        phase = "running";
        serverGoAt = null;
        goTimer = 0.9;
        hud.update({ phase });
        multi.go();
      } else steer = accel = brake = 0;
    }
    if (phase === "finished") {
      steer = accel = 0;
      brake = Math.hypot(body.vx, body.vz) > 2 ? 1 : 0;
    }
    // Waiting on a server's next run, or watching from the stands, the car stays where it is.
    const speed = phase === "countdown" || phase === "idle" ? 0 : step(dt, steer, accel, brake, pressed);
    // The brake lights come on with the brake, and with the stop after the finish.
    livery.setBrake(phase !== "countdown" && (pressed || brake > 0), dt);
    // Engine-Off: the engine falls silent on the way in and fires again on the way out.
    const cut = phase === "running" && track.onEngineOff(body.s) && onRoad(track, body);
    if (cut !== engineOff) {
      engineOff = cut;
      audio.power(!cut);
      hud.update({ engineOff });
    }
    if (phase === "running") {
      time = drive.clock();
      if (goTimer > 0 && (goTimer -= dt) <= 0) hud.update({ count: null });
      if (splitTimer > 0 && (splitTimer -= dt) <= 0) hud.update({ split: null });
      // The ghost replays the car as it stood on the built road.
      recorder.record(car.group, time);
      // The steps run just ahead of the clock: the run ends once the clock reaches the moment the car crossed the line.
      if (finishAt !== null && time >= finishAt) finishRun(finishAt);
      else if (live.timer) live.timer.textContent = formatTime(time * 1000);
    }
    updateGhost();
    // The picked ghosts race from GO on the run's clock, and run on to their own finish after the player's.
    ghostClock = phase === "running" ? time : phase === "finished" ? ghostClock + dt : 0;
    picked.update(ghostClock, phase === "running" || phase === "finished", car.group.position, camera.position);
    updateCamera(dt, speed);
    // The crowd moves, and takes the detail its distance from the view needs.
    stadium.crowd(camera.position);
    // The live map turns about the car as it stands on the built road.
    live.map?.(car.group.position.x, car.group.position.z, shown.yaw);
    // The online race: the other cars as the view now stands, and word of this one to them.
    rivals.update(dt, camera.position, car.group.position);
    room.update(car.group, steerVisual, speed, phase === "idle");
    multi.watch();
    const kmh = speed * 3.6;
    livery.setSpeed(kmh);
    if (live.speed) live.speed.textContent = String(Math.round(kmh));
    if (phase === "countdown" || phase === "idle" || engineOff) audio.silenceEngine();
    else {
      // Driven through a gearbox (Rapier), the sound changes gear with it, and the engine lets off through each change.
      const gearbox = drive.gearbox(track);
      audio.engine(dt, {
        speed,
        boost: phase === "running" && body.boost > 0 ? (body.surge ? 2 : 1) : 0,
        normalTopSpeed: TOP,
        gear: gearbox?.gear,
        throttle: phase === "finished" || gearbox?.shifting ? 0 : engineThrottle,
        grounded: body.grounded,
        idle: phase === "finished",
        cockpit: save.settings.camera === "cockpit",
        reverse: -signedSpeed > 1,
      });
    }
  }

  function updateMenu(dt: number, pad: ReturnType<typeof readPad>) {
    // Car and turntable share one turn every 20 seconds.
    menuSpin += dt * (Math.PI / 10);
    stage.update(dt, menuSpin);
    car.group.rotation.y = menuSpin;
    contact.follow(car.group);
    contact.setHeight(0);
    // The reflection stands under the mirror floor.
    mirror.group.position.copy(SHOW).setY(SHOW.y - TURNTABLE_HEIGHT);
    mirror.group.rotation.y = menuSpin;
    mirror.steering.forEach((pivot) => (pivot.rotation.y = 0.3));
    // The main menu and the server list show both servers' tracks and players, by the clock.
    const shown = hud.getSnapshot().screen;
    if (MULTIPLAYER_OPEN && (shown === "menu" || shown === "multiplayer")) servers.poll();
    // A server that turned the player away: the list shows why.
    const roomState = hud.getSnapshot().room.state;
    if (multi.server && (roomState === "off" || roomState === "full")) {
      leaveServer();
      servers.poll(true);
    }
    // Under the sign-in and username pop-ups the gamepad does not reach the menus.
    if (!admitted()) return;
    // The campaign screen keeps its table and its players online current, by the clock: frames may come slowly.
    if (menuScreen === "tracks" && performance.now() - boardAt >= BOARD_REFRESH_MS) loadBoard(true);
    const screen = hud.getSnapshot().screen;
    if (pad.buttons[0] && !prevPad[0]) {
      if (screen === "menu") go("tracks");
      else if (screen === "tracks") startRace();
    }
    if (pad.buttons[1] && !prevPad[1] && screen !== "menu") go("menu");
  }

  // In the menus focus sits on their buttons, not the game, so M is heard here; a text box keeps its own letters.
  const menuMute = (event: KeyboardEvent) => {
    if (mode !== "menu" || event.code !== "KeyM" || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    const typing = document.activeElement as HTMLElement | null;
    if (typing && (typing.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(typing.tagName))) return;
    setSettings({ muted: !save.settings.muted });
  };
  window.addEventListener("keydown", menuMute);
  runtime.onDispose(() => window.removeEventListener("keydown", menuMute));

  applyQuality();
  setMode("menu");
  runtime.onDispose(registerPause({ pause: audio.freeze, resume: audio.unfreeze }));
  runtime.onDispose(audio.dispose);
  runtime.onDispose(account.dispose);
  runtime.onDispose(room.dispose);
  void account.sync();

  return {
    update(dt: number) {
      const pad = readPad();
      if (mode === "race") {
        watchFrameRate();
        updateRace(dt, pad);
      }
      else updateMenu(dt, pad);
      prevKeys = new Set(runtime.input.down);
      prevPad = pad.buttons;
    },
    resize(width: number, height: number) {
      aspect = width / height;
      viewWidth = width;
      viewHeight = height;
      baseFov = aspect < 1 ? 80 : 60;
      applyQuality();
      if (mode === "menu") frameMenuCamera();
    },
    actions: {
      unlockAudio: audio.unlock,
      click: () => audio.play("click", 0.5),
      go,
      showBoards,
      selectTrack,
      startRace: () => void (admitted() && startRace()),
      /** Restart from the race's buttons and cards; on a server, give up or a new run as the mode allows. */
      retry: () => {
        if (!multi.server) return startRace();
        multi.restart();
        resume();
      },
      joinServer,
      leaveServer: () => go("multiplayer"),
      nextTrack,
      respawn,
      pause,
      resume,
      setSettings,
      setGarage,
      resetProgress,
      cycleCamera,
      pickGhost,
      watch: (username: string, own: boolean) => void watch(username, own),
      toggleRecords,
      sendChat: room.chat,
      /** Hands the keys back to the car. */
      focusGame: () => runtime.input.focus(),
      ...account.actions,
    },
    /** Facts and jumps for preview checks. */
    debug: {
      state: () => ({
        phase,
        physicsReady: drive.ready(),
        checkpointsPassed: [...passed],
        finished: finishAt !== null,
        trackId: def.id,
        trackS: Math.round(body.s),
        speed: Math.round(Math.hypot(body.vx, body.vz)),
        timeMs: Math.round(time * 1000),
        grounded: body.grounded,
        ghostVisible: ghost.group.visible,
        watching,
        music: audio.state(),
        engineSound: audio.engineState(),
        account: hud.getSnapshot().account.state,
        room: room.debug(),
        rivals: rivals.debug(),
        server: multi.server,
        spectating,
        match: hud.getSnapshot().match && { phase: hud.getSnapshot().match!.phase, track: hud.getSnapshot().match!.track, ends: hud.getSnapshot().match!.ends },
      }),
      /** Shows a sample online profile and standings in place of what the leaderboard service says. */
      showProfile: account.preview,
      /** Shows a sample server match on the race HUD, in place of a server's. */
      showMatch: (match: MatchFacts) => hud.update({ match, room: { ...hud.getSnapshot().room, state: "live", players: match.table.length, server: `${match.mode === "rounds" ? "Rounds" : "Time attack"} server` } }),
      /** Shows a track's card on the campaign screen whether or not its tier is unlocked. */
      selectTrack(id: number) {
        if (mode !== "menu" || !TRACKS.some((entry) => entry.id === id)) return;
        selected = id;
        hud.update(trackFacts(save, selected));
        loadBoard();
      },
      /** Starts a race; a track number opens that track whether or not its tier is unlocked. */
      startRace(id?: number) {
        if (id && TRACKS.some((entry) => entry.id === id)) {
          if (mode !== "menu") go("tracks");
          selected = id;
          hud.update(trackFacts(save, selected));
        }
        startRace();
      },
      skipCountdown() {
        if (phase === "countdown") {
          countdownFollowsMusic = false;
          countdown = 0.01;
        }
      },
      warpTo(s: number) {
        spawnAt(s);
      },
      finishNow() {
        if (phase !== "running") return;
        track.checkpoints.forEach((_, index) => crossCheckpoint(index, time));
        time = Math.max(time, minValidMs() / 1000 + 9);
        finishRun(time);
      },
    },
  };
}

export type Game = ReturnType<typeof createGame>;
export type GameActions = Game["actions"];