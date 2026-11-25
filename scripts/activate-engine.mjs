import { cpSync, existsSync, lstatSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const STARTER_VERSION = "three-foundations-v2";
const folders = { phaser: "phaser", three: "threejs" };
const compact = (text) => text.replace(/\s/g, "");
// Any layout of the neutral entry counts, so formatting src/engine/Game.jsx can't block activation.
const isNeutralPage = (text) => compact(text) === compact("export default function Game() { return null; }");

function safeTree(directory) {
  if (!existsSync(directory)) return;
  if (lstatSync(directory).isSymbolicLink()) throw new Error(`Refusing symlink: ${directory}`);
  if (lstatSync(directory).isDirectory()) {
    for (const file of readdirSync(directory)) safeTree(path.join(directory, file));
  }
}

function atomicWrite(file, content) {
  const staged = `${file}.gameix-stage`;
  if (existsSync(staged) && lstatSync(staged).isSymbolicLink()) throw new Error(`Refusing symlink: ${staged}`);
  writeFileSync(staged, content);
  renameSync(staged, file);
}

function moveStarter(source, destination, { staged, rename, beforePromote }) {
  try {
    rename(source, destination);
  } catch (error) {
    // Snapshot-restored sandboxes refuse to rename restored directories; a fresh copy can be renamed.
    if (error.code !== "EXDEV") throw error;
    cpSync(source, staged, { recursive: true, errorOnExist: true, force: false });
    beforePromote();
    rename(staged, destination);
  }
}

/** Remote Base44 approval hook. A completed activation never copies files again. */
export function activateEngine(engine, root = process.cwd(), { afterMove = () => {}, rename = renameSync } = {}) {
  if (!Object.hasOwn(folders, engine)) throw new Error(`Unsupported engine: ${engine}`);
  const src = path.join(root, "src");
  const selected = folders[engine];
  const source = path.join(src, "templates", selected);
  const destination = path.join(src, "engine", selected);
  const staged = `${destination}.gameix-stage`;
  const marker = path.join(root, ".gameix-engine.json");
  for (const relative of ["src", "src/engine", "src/templates", ".gameix-engine.json", "src/active-engine.js"]) {
    const file = path.join(root, relative);
    if (existsSync(file) && lstatSync(file).isSymbolicLink()) throw new Error(`Refusing symlink: ${file}`);
  }
  const previous = existsSync(marker) ? JSON.parse(readFileSync(marker, "utf8")) : undefined;
  if (previous && (previous.engine !== engine || previous.version !== STARTER_VERSION)) {
    throw new Error("This app already has another starter. Preserve its generated code; create a fresh app instead.");
  }
  if (previous?.stage === "active") return previous;
  if (previous && previous.stage !== "activating") throw new Error("Invalid engine activation marker.");
  const page = path.join(src, "engine", "Game.jsx");
  const wrapper = `export { default } from "./${selected}/Game";\n`;
  safeTree(page);
  safeTree(source);
  safeTree(destination);
  safeTree(staged);
  for (const folder of Object.values(folders)) safeTree(path.join(src, "templates", folder));
  if (!previous) {
    if (!existsSync(source) || existsSync(destination))
      throw new Error("Starter missing or destination already contains app code.");
    if (!isNeutralPage(readFileSync(page, "utf8"))) throw new Error("Refusing to replace existing game entry.");
  } else {
    const current = readFileSync(page, "utf8");
    if (!isNeutralPage(current) && current !== wrapper) {
      throw new Error("Game entry changed during activation. Refusing to overwrite it.");
    }
  }
  if (existsSync(source) && existsSync(destination)) {
    // Only a copy that was promoted but whose source wasn't deleted yet leaves both folders safely.
    if (!previous?.copied) throw new Error("Ambiguous interrupted activation; both starter folders exist.");
    rmSync(source, { recursive: true, force: true });
  }
  if (!existsSync(source) && !existsSync(destination))
    throw new Error("Interrupted activation lost its starter folder.");
  const state = { engine, version: STARTER_VERSION, stage: "activating" };
  atomicWrite(marker, `${JSON.stringify(state)}\n`);
  // Drop a copy an interrupted fallback left, even when this run's rename succeeds.
  rmSync(staged, { recursive: true, force: true });
  if (existsSync(source)) {
    moveStarter(source, destination, {
      staged,
      rename,
      beforePromote: () => atomicWrite(marker, `${JSON.stringify({ ...state, copied: true })}\n`),
    });
  }
  afterMove();
  atomicWrite(page, wrapper);
  atomicWrite(path.join(src, "active-engine.js"), `export const activeEngine = "${engine}";\n`);
  // Remove only the two owned starter payloads, leaving unrelated app and shared infrastructure alone.
  for (const folder of Object.values(folders))
    rmSync(path.join(src, "templates", folder), { recursive: true, force: true });
  state.stage = "active";
  atomicWrite(marker, `${JSON.stringify(state)}\n`);
  return state;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Exclusive process lock; an interrupted process can be retried without resetting the app.
  const lock = path.resolve(".gameix-engine.lock");
  try {
    const fd = await import("node:fs").then(({ openSync }) => openSync(lock, "wx"));
    await import("node:fs").then(({ closeSync }) => {
      writeFileSync(fd, String(process.pid));
      closeSync(fd);
    });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    safeTree(lock);
    const pid = Number(readFileSync(lock, "utf8"));
    if (!Number.isInteger(pid) || pid < 1) throw new Error("Invalid activation lock; inspect before retrying.");
    try {
      process.kill(pid, 0);
      throw new Error("Another activation is running.");
    } catch (check) {
      if (check.code !== "ESRCH") throw check;
    }
    rmSync(lock);
    // Retry through a new process so it acquires the exclusive lock normally.
    const { spawnSync } = await import("node:child_process");
    process.exit(spawnSync(process.execPath, [process.argv[1], process.argv[2]], { stdio: "inherit" }).status ?? 1);
  }
  try {
    console.log(JSON.stringify(activateEngine(process.argv[2])));
  } finally {
    rmSync(lock);
  }
}
