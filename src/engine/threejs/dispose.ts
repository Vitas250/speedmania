import type { Material, Object3D, Scene, Texture } from "three";

type Disposable = { dispose?: () => void };
type Uniforms = Record<string, { value?: unknown }>;
type MeshLike = Object3D & {
  geometry?: Disposable;
  material?: Material | Material[];
  skeleton?: Disposable;
  isLight?: boolean;
  dispose?: () => void;
};

const isTexture = (value: unknown): value is Texture => Boolean((value as Texture | null | undefined)?.isTexture);

/** The runtime owns resources attached to its scene, including removed objects registered via own(). */
export function disposeScene(scene: Scene, owned: Iterable<Disposable> = []) {
  const resources = new Set<Disposable>(owned);
  const addMaterial = (material: Material | undefined) => {
    if (!material) return;
    resources.add(material);
    for (const value of Object.values(material)) if (isTexture(value)) resources.add(value);
    const uniforms = (material as { uniforms?: Uniforms }).uniforms ?? {};
    for (const uniform of Object.values(uniforms)) {
      if (isTexture(uniform?.value)) resources.add(uniform.value);
    }
  };
  scene.traverse((object: MeshLike) => {
    if (object.geometry) resources.add(object.geometry);
    for (const material of [object.material].flat()) addMaterial(material);
    if (object.skeleton) resources.add(object.skeleton);
    if (object.isLight) resources.add(object); // Light.dispose releases its shadow render targets.
  });
  for (const resource of [scene.background, scene.environment]) if (isTexture(resource)) resources.add(resource);
  for (const resource of resources) resource.dispose?.();
  scene.clear();
}
