import * as THREE from "three";
import { SKIRT, WALL, type Track } from "./track.ts";
import { reflective } from "./asphalt.ts";
import { CAP_LOW, CAP_TOP, CAP_WHITE, STRIPE_GREY, STRIPE_LOW, STRIPE_TOP, WALL_BLACK } from "./borders.ts";

/** The walls that close the road across its two ends, in the side borders' glossy black, grey stripe and white top. */
export function createEndWalls(track: Track, envMap: THREE.Texture) {
  const positions: number[] = [],
    normals: number[] = [],
    colors: number[] = [];
  const corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const edge = new THREE.Vector3(),
    normal = new THREE.Vector3(),
    tint = new THREE.Color();
  /** One flat face from its four [distance, lateral offset, height] corners, in order round it. */
  const face = (points: Array<[number, number, number]>, color: number) => {
    points.forEach(([s, lat, up], i) => track.place(s, lat, up, corners[i]));
    normal.subVectors(corners[1], corners[0]).cross(edge.subVectors(corners[2], corners[0])).normalize();
    tint.setHex(color);
    for (const i of [0, 1, 2, 0, 2, 3]) {
      positions.push(corners[i].x, corners[i].y, corners[i].z);
      normals.push(normal.x, normal.y, normal.z);
      colors.push(tint.r, tint.g, tint.b);
    }
  };
  // Each wall runs from the face the car meets out to where the road stops.
  for (const [inner, outer] of [
    [track.startWall, 0],
    [track.endWall, track.roadEnd],
  ]) {
    const W = track.half(inner),
      reach = W + WALL;
    // The face toward the road: black, the grey stripe across its middle, black again up to the white top.
    for (const [low, high, color] of [
      [0, STRIPE_LOW, WALL_BLACK],
      [STRIPE_LOW, STRIPE_TOP, STRIPE_GREY],
      [STRIPE_TOP, CAP_LOW, WALL_BLACK],
      [CAP_LOW, CAP_TOP, CAP_WHITE],
    ])
      face(
        [
          [inner, -W, low],
          [inner, W, low],
          [inner, W, high],
          [inner, -W, high],
        ],
        color,
      );
    face(
      [
        [inner, -W, CAP_TOP],
        [inner, W, CAP_TOP],
        [outer, W, CAP_TOP],
        [outer, -W, CAP_TOP],
      ],
      CAP_WHITE,
    );
    // The far side closes the whole cut end of the road, down to the foot of its sides.
    face(
      [
        [outer, -reach, -SKIRT],
        [outer, reach, -SKIRT],
        [outer, reach, CAP_TOP],
        [outer, -reach, CAP_TOP],
      ],
      WALL_BLACK,
    );
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  // Seen from either side, so the faces need no particular winding.
  const walls = new THREE.Mesh(
    geometry,
    reflective(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0, envMap, envMapIntensity: 0.25, side: THREE.DoubleSide })),
  );
  walls.receiveShadow = true;
  return walls;
}