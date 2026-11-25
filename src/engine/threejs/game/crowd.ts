import * as THREE from "three";
import type { Quality } from "./storage.ts";
import { BODY_MODELS, bodyScale, crowdBody } from "./crowdBody.ts";
import { CROWD_TIME, crowdMaterials } from "./crowdMaterials.ts";
import { CARD_HEIGHT, CARD_METRES } from "./crowdCards.ts";
import { LAYOUT, dressPerson, emptyDress, type Name } from "./crowdDress.ts";
import { STAND, STAND_DEPTH, roofShade, stepTop } from "./standStructure.ts";
import { lampReach } from "./standLight.ts";

/**
 * The 3D figures fade into the far crowd images over this band, in metres: a 15 m dither, where people are tiny on
 * screen. The images reach on to the fog. Lower quality pulls only the 3D figures in; the images always fill every stand.
 */
const BANDS: Record<Quality, [number, number]> = {
  high: [235, 250],
  medium: [135, 150],
  low: [65, 80],
};
/** A stand is cut into this many sections along its length; only sections near enough carry 3D figures. */
const CHUNKS = 6;
const CHUNK_RADIUS = 10.5;
/** A section is taken in this much early, and let go this much late, so nothing switches back and forth or arrives late. */
const LEAD = 3,
  HOLD = 3;
/** The sections are sorted again this often, or sooner once the camera has moved this far. */
const SORT_MS = 250,
  SORT_METRES = 12;
/** Two standing rows on each step, this far back from its front edge. */
const ROWS = [0.55, 1.4];

/** The spectators of every stand on a track: one 3D figure for everyone near enough, crowd images beyond. */
export function createCrowd(sites: THREE.Matrix4[], quality: Quality, renderer: THREE.WebGLRenderer) {
  const shared = crowdMaterials(renderer);
  let band = BANDS[quality],
    sortedAt = -1;
  /** Sets where the 3D figures hand over to the crowd images; the sections are picked again on the next update. */
  const setQuality = (next: Quality) => {
    band = BANDS[next];
    shared.people.band.value.set(-2, -1, band[0], band[1]);
    shared.card.band.value.set(band[0], band[1]);
    sortedAt = -1;
  };

  let seed = 23;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const half = STAND.length / 2;
  // Standing places along a row, clear of the aisles, grouped by section.
  const places: number[][] = Array.from({ length: CHUNKS }, () => []);
  for (let z = -half + 0.5; z <= half - 0.5; z += 0.6)
    if (STAND.aisles.every((a) => Math.abs(z - a) > STAND.aisleWidth / 2 + 0.25)) places[Math.min(CHUNKS - 1, Math.floor(((z + half) / STAND.length) * CHUNKS))].push(z);

  const people = { matrix: [] as number[], ...emptyDress() };
  const start = new Int32Array(sites.length * CHUNKS),
    end = new Int32Array(sites.length * CHUNKS);
  const centers = new Float32Array(sites.length * CHUNKS * 3);
  const dummy = new THREE.Object3D(),
    world = new THREE.Matrix4(),
    point = new THREE.Vector3(),
    build = new THREE.Vector3();
  sites.forEach((site, s) => {
    for (let c = 0; c < CHUNKS; c++) {
      const id = s * CHUNKS + c;
      point.set(STAND_DEPTH / 2, stepTop(3) + 1, -half + ((c + 0.5) * STAND.length) / CHUNKS).applyMatrix4(site);
      centers.set([point.x, point.y, point.z], id * 3);
      start[id] = people.matrix.length / 16;
      for (let r = 0; r < STAND.tiers; r++)
        for (const row of ROWS)
          for (const z of places[c]) {
            // Full rows, with only a few small gaps.
            if (rand() < 0.04) continue;
            const model = BODY_MODELS[Math.floor(rand() * BODY_MODELS.length)];
            const x = r * STAND.stepDepth + row;
            dummy.position.set(x + (rand() - 0.5) * 0.12, stepTop(r), z + (rand() - 0.5) * 0.14);
            // Facing the road, each turned a little their own way.
            dummy.rotation.set(0, -Math.PI / 2 + (rand() - 0.5) * 0.5, 0);
            dummy.scale.copy(bodyScale(model, build).multiplyScalar(0.95 + rand() * 0.1));
            dummy.updateMatrix();
            people.matrix.push(...world.multiplyMatrices(site, dummy.matrix).elements);
            dressPerson(rand, model.female, people, roofShade(x), lampReach(x, z, STAND_DEPTH));
          }
      end[id] = people.matrix.length / 16;
    }
  });
  const master = {
    matrix: new Float32Array(people.matrix),
    ...(Object.fromEntries(LAYOUT.map(([name]) => [name, new Float32Array(people[name])])) as Record<Name, Float32Array>),
  };
  const total = Math.max(1, master.matrix.length / 16);

  // One mesh for every 3D figure on the track, holding only the sections near enough.
  const base = crowdBody();
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(base.index);
  for (const [name, attribute] of Object.entries(base.attributes)) geometry.setAttribute(name, attribute);
  for (const [name, size] of LAYOUT) geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(total * size), size).setUsage(THREE.DynamicDrawUsage));
  const figures = new THREE.InstancedMesh(geometry, shared.people.material, total);
  figures.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  figures.count = 0;
  figures.frustumCulled = false;

  // Far off: one crowd image per row in each section between the aisles.
  const edges = [-half + 0.3, ...STAND.aisles.flatMap((a) => [a - STAND.aisleWidth / 2 - 0.2, a + STAND.aisleWidth / 2 + 0.2]), half - 0.3];
  const sections: Array<[number, number]> = [];
  for (let i = 0; i < edges.length; i += 2) sections.push([(edges[i] + edges[i + 1]) / 2, edges[i + 1] - edges[i]]);
  const cardCount = sites.length * STAND.tiers * ROWS.length * sections.length;
  const cardGeometry = new THREE.PlaneGeometry(1, CARD_HEIGHT).rotateY(-Math.PI / 2).translate(0, CARD_HEIGHT / 2, 0);
  const cardData = new Float32Array(cardCount * 4),
    cardDepth = new Float32Array(cardCount);
  cardGeometry.setAttribute("aCard", new THREE.InstancedBufferAttribute(cardData, 4));
  cardGeometry.setAttribute("aCardDepth", new THREE.InstancedBufferAttribute(cardDepth, 1));
  const cards = new THREE.InstancedMesh(cardGeometry, shared.card.material, cardCount);
  cards.frustumCulled = false;
  let n = 0;
  for (const site of sites)
    for (let r = 0; r < STAND.tiers; r++)
      ROWS.forEach((row, k) => {
        for (const [zc, width] of sections) {
          const x = r * STAND.stepDepth + row;
          dummy.position.set(x, stepTop(r) + k * 0.04, zc);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, width);
          dummy.updateMatrix();
          cards.setMatrixAt(n, world.multiplyMatrices(site, dummy.matrix));
          cardData.set([rand(), roofShade(x), width / CARD_METRES, zc], n * 4);
          cardDepth[n] = x;
          n++;
        }
      });

  const group = new THREE.Group();
  group.add(figures, cards);

  /** Which sections carry 3D figures. */
  const near = new Uint8Array(sites.length * CHUNKS);
  const sortedFrom = new THREE.Vector3();
  setQuality(quality);
  const attributes = [figures.instanceMatrix, ...LAYOUT.map(([name]) => geometry.getAttribute(name) as THREE.InstancedBufferAttribute)];
  /** Copies the near sections' people into the mesh. */
  function fill() {
    let filled = 0;
    for (let id = 0; id < near.length; id++) {
      const a = start[id],
        e = end[id];
      if (!near[id] || e === a) continue;
      (figures.instanceMatrix.array as Float32Array).set(master.matrix.subarray(a * 16, e * 16), filled * 16);
      for (const [name, size] of LAYOUT) (geometry.getAttribute(name).array as Float32Array).set(master[name].subarray(a * size, e * size), filled * size);
      filled += e - a;
    }
    figures.count = filled;
    for (const attribute of attributes) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, filled * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  }

  return {
    group,
    setQuality,
    /**
     * Animates the crowd and, a few times a second (more often only while the camera moves fast), picks the sections that
     * carry 3D figures. A section joins well before its people start to fade into the crowd images and leaves only after
     * they have; the shaders do the crossfade per person, so nothing pops. The mesh is refilled only when the set changes.
     */
    update(camera: THREE.Vector3) {
      const now = performance.now();
      CROWD_TIME.value = now / 1000;
      if (sortedAt >= 0 && now - sortedAt < SORT_MS && camera.distanceToSquared(sortedFrom) < SORT_METRES ** 2) return;
      sortedAt = now;
      sortedFrom.copy(camera);
      let changed = false;
      for (let id = 0; id < near.length; id++) {
        const d = Math.hypot(centers[id * 3] - camera.x, centers[id * 3 + 1] - camera.y, centers[id * 3 + 2] - camera.z);
        const next = d - CHUNK_RADIUS - LEAD - SORT_METRES - (near[id] ? HOLD : 0) < band[1] ? 1 : 0;
        changed ||= next !== near[id];
        near[id] = next;
      }
      if (changed) fill();
    },
  };
}