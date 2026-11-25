import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { buildCar, createCarMaterials } from "./car.ts";
import { DEFAULT_GARAGE } from "./storage.ts";
import { createNameTag } from "./nameTag.ts";
import type { WheelGeometry } from "./wheel.ts";

/** A picked ghost's see-through share. */
export const GHOST_OPACITY = 0.5;

/** Every material of a car's livery, by its place in the livery (such as "wheel.rim"). */
function byPath(materials: object, prefix = "", into = new Map<string, THREE.Material>()) {
  for (const [key, value] of Object.entries(materials)) {
    if ((value as THREE.Material)?.isMaterial) into.set(prefix + key, value as THREE.Material);
    else if (value && typeof value === "object") byPath(value, `${prefix}${key}.`, into);
  }
  return into;
}

/** A vertex attribute as plain floats, so every part merges with every other. */
function plain(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) {
  const size = attribute.itemSize,
    out = new Float32Array(attribute.count * size);
  for (let i = 0; i < attribute.count; i++) for (let k = 0; k < size; k++) out[i * size + k] = attribute.getComponent(i, k);
  return new THREE.BufferAttribute(out, size);
}

/**
 * A car part as plain triangles, one piece per material: a part drawn with several materials, as the body shell with its
 * paint and its floor, splits along its material groups.
 */
function pieces(mesh: THREE.Mesh): Array<{ geometry: THREE.BufferGeometry; material: THREE.Material }> {
  const source = mesh.geometry;
  if (!Array.isArray(mesh.material)) return [{ geometry: source.index ? source.toNonIndexed() : source.clone(), material: mesh.material }];
  const materials = mesh.material;
  return source.groups.flatMap(({ start, count, materialIndex = 0 }) => {
    const material = materials[materialIndex];
    if (!material) return [];
    const part = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(source.attributes)) part.setAttribute(name, attribute);
    if (source.index) {
      part.setIndex(Array.from(source.index.array.slice(start, start + count)));
      const flat = part.toNonIndexed();
      return [{ geometry: flat, material }];
    }
    // Unindexed: the group's vertices, copied out.
    const flat = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(source.attributes)) {
      const size = attribute.itemSize,
        out = new Float32Array(count * size);
      for (let i = 0; i < count; i++) for (let k = 0; k < size; k++) out[i * size + k] = attribute.getComponent(start + i, k);
      flat.setAttribute(name, new THREE.BufferAttribute(out, size));
    }
    return [{ geometry: flat, material }];
  });
}

/** Lit only by the car's own glow: drawn as they are, with no depth of their own. */
const SURFACE_ONLY = new Set(["badge", "display", "brakeGlow", "wheel.halo", "wheel.blur"]);

/**
 * The complete race car, as the player's own, with every visible part merged into one shape per livery material, standing at rest.
 * Built once and shared by every ghost: positions, normals and texture coordinates.
 */
function buildTemplate(wheelGeometry: WheelGeometry, envMap: THREE.Texture) {
  const livery = createCarMaterials(DEFAULT_GARAGE.paint, DEFAULT_GARAGE.accent, envMap);
  const paths = new Map([...byPath(livery.materials)].map(([path, material]) => [material, path]));
  const car = buildCar(livery.materials, wheelGeometry);
  car.group.updateMatrixWorld(true);
  const groups = new Map<string, { path: string; parts: THREE.BufferGeometry[] }>();
  let meshes = 0;
  car.group.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    // Hidden at rest, as the spin blur: hidden on the ghost too.
    for (let up: THREE.Object3D | null = mesh; up; up = up.parent) if (!up.visible) return;
    meshes++;
    for (const piece of pieces(mesh)) addPiece(mesh, piece.geometry, piece.material);
  });
  function addPiece(mesh: THREE.Mesh, source: THREE.BufferGeometry, material: THREE.Material) {
    const path = paths.get(material);
    if (!path) return void source.dispose();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", plain(source.getAttribute("position")));
    if (source.getAttribute("normal")) geometry.setAttribute("normal", plain(source.getAttribute("normal")));
    else geometry.computeVertexNormals();
    if (source.getAttribute("uv")) geometry.setAttribute("uv", plain(source.getAttribute("uv")));
    geometry.applyMatrix4(mesh.matrixWorld);
    source.dispose();
    // Parts merge with others of the same material and the same attributes.
    const key = `${path}|${geometry.getAttribute("uv") ? "uv" : ""}`;
    const group = groups.get(key) ?? { path, parts: [] };
    group.parts.push(geometry);
    groups.set(key, group);
  }
  const shapes = [...groups.values()].map(({ path, parts }) => {
    const geometry = mergeGeometries(parts)!;
    parts.forEach((part) => part.dispose());
    return { path, geometry };
  });
  // The depth pass: every surface but the ones painted flat over others.
  const solid = shapes.filter((shape) => !SURFACE_ONLY.has(shape.path)).map((shape) => {
    const only = new THREE.BufferGeometry();
    only.setAttribute("position", shape.geometry.getAttribute("position"));
    return only;
  });
  const whole = mergeGeometries(solid)!;
  solid.forEach((geometry) => geometry.dispose());
  const triangles = shapes.reduce((sum, shape) => sum + shape.geometry.getAttribute("position").count / 3, 0);
  // Only its shapes are kept: the stand-in livery's textures and materials go.
  for (const material of byPath(livery.materials).values()) {
    for (const value of Object.values(material)) if ((value as THREE.Texture | null)?.isTexture) (value as THREE.Texture).dispose();
    material.dispose();
  }
  return { shapes, whole, triangles, meshes };
}

export interface GhostCar {
  group: THREE.Group;
  setColors(paint: string, accent: string): void;
  setName(username: string): void;
  /** 0 hides it. `eye` is the camera, for the name's size. */
  setOpacity(opacity: number, eye?: THREE.Vector3): void;
}

/**
 * See-through ghost cars for the picked records: the full race car in each player's colours. Each ghost first lays its own
 * depth with no colour, then draws its colours only on that nearest surface: one clean see-through car, with nothing of its
 * inside or far side showing through. No shadows, no collisions: they are only drawn.
 */
export function createGhostCars(wheelGeometry: WheelGeometry, envMap: THREE.Texture) {
  let template: ReturnType<typeof buildTemplate> | null = null;
  const made: Array<() => void> = [];
  const get = () => (template ??= buildTemplate(wheelGeometry, envMap));
  return {
    /** The shared car: its triangles and the car parts merged into it, for the frame budget. */
    stats: () => ({ triangles: get().triangles, parts: get().meshes, drawn: get().shapes.length + 1 }),
    /** A new ghost car; `slot` keeps each ghost's two passes together in the drawing order. */
    make(slot: number): GhostCar {
      const { shapes, whole } = get();
      const group = new THREE.Group();
      const order = 1000 + slot * 2;
      const depth = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true, side: THREE.DoubleSide });
      const depthMesh = new THREE.Mesh(whole, depth);
      depthMesh.renderOrder = order;
      group.add(depthMesh);
      // The ghost's own livery: the player's car materials, see-through, drawn on the depth just laid.
      const livery = createCarMaterials(DEFAULT_GARAGE.paint, DEFAULT_GARAGE.accent, envMap);
      const materials = byPath(livery.materials);
      // Each part's opacity at a full ghost: 50% for solid parts, set once; parts already see-through on the player's car keep theirs.
      const base = new Map<THREE.Material, number>();
      for (const material of new Set(materials.values())) {
        // Cut-out textures, such as the badge, are marked transparent at full opacity: those take 50% too.
        base.set(material, material.transparent && material.opacity < 1 ? material.opacity : GHOST_OPACITY);
        Object.assign(material, { transparent: true, depthWrite: false, depthFunc: THREE.LessEqualDepth });
      }
      for (const { path, geometry } of shapes) {
        const mesh = new THREE.Mesh(geometry, materials.get(path)!);
        mesh.renderOrder = order + 1;
        group.add(mesh);
      }
      const tag = createNameTag();
      tag.sprite.renderOrder = order + 1;
      group.add(tag.sprite);
      group.traverse((object) => {
        object.castShadow = object.receiveShadow = false;
        // The ghost moves every frame and stands wherever the replay put it; it is never culled by a stale bound.
        object.frustumCulled = false;
      });
      group.visible = false;
      made.push(() => {
        depth.dispose();
        tag.dispose();
        for (const material of base.keys()) {
          for (const value of Object.values(material)) if ((value as THREE.Texture | null)?.isTexture) (value as THREE.Texture).dispose();
          material.dispose();
        }
      });
      return {
        group,
        setColors(paint, accent) {
          livery.setPaint(paint);
          livery.setAccent(accent);
        },
        setName: tag.write,
        setOpacity(opacity, eye) {
          group.visible = opacity > 0.001;
          if (!group.visible) return;
          // `opacity` is GHOST_OPACITY for a full ghost, less as it fades out at its finish.
          for (const [material, share] of base) material.opacity = share * (opacity / GHOST_OPACITY);
          tag.fit(eye ? group.position.distanceTo(eye) : 0, opacity / GHOST_OPACITY);
        },
      };
    },
    dispose() {
      made.forEach((free) => free());
      if (template) [...template.shapes.map((shape) => shape.geometry), template.whole].forEach((geometry) => geometry.dispose());
    },
  };
}