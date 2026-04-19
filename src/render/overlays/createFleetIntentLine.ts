import * as THREE from "three";
import type { FleetRecord } from "../../core/gen/systemTypes";

export function createFleetIntentLine(fleet: FleetRecord): THREE.Line {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.BufferAttribute(new Float32Array(6), 3),
  );

  const material = new THREE.LineBasicMaterial({
    color: fleet.color,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });

  return new THREE.Line(geometry, material);
}

export function updateFleetIntentLine(
  line: THREE.Line,
  fleet: FleetRecord,
  start: THREE.Vector3,
  end: THREE.Vector3,
): void {
  const positions = line.geometry.getAttribute("position");
  const material = line.material;

  positions.setXYZ(0, start.x, start.y, start.z);
  positions.setXYZ(1, end.x, end.y, end.z);
  positions.needsUpdate = true;

  if (material instanceof THREE.LineBasicMaterial) {
    material.opacity =
      fleet.mode === "transit"
        ? 0.26 + fleet.readiness * 0.22
        : fleet.missionType === "blockade"
          ? 0.3 + fleet.blockadeStrength * 0.18
          : 0.18;
  }
}
