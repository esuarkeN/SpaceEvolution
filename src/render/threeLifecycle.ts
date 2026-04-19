import * as THREE from "three";

const TEXTURE_KEYS = [
  "map",
  "alphaMap",
  "aoMap",
  "bumpMap",
  "displacementMap",
  "emissiveMap",
  "envMap",
  "lightMap",
  "metalnessMap",
  "normalMap",
  "roughnessMap",
  "specularMap",
  "gradientMap",
] as const;

export function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (
      mesh.geometry &&
      !(mesh.geometry.userData && (mesh.geometry.userData as Record<string, unknown>).sharedResource)
    ) {
      mesh.geometry.dispose();
    }

    const material = mesh.material;
    if (Array.isArray(material)) {
      for (const entry of material) {
        disposeMaterial(entry);
      }
    } else if (material) {
      disposeMaterial(material);
    }
  });
}

export function disposeChildren(group: THREE.Object3D): void {
  for (const child of [...group.children]) {
    disposeObjectTree(child);
    group.remove(child);
  }
}

export function disposeMaterial(material: THREE.Material): void {
  for (const key of TEXTURE_KEYS) {
    const texture = (material as unknown as Record<string, unknown>)[key];
    if (texture instanceof THREE.Texture) {
      texture.dispose();
    }
  }

  material.dispose();
}
