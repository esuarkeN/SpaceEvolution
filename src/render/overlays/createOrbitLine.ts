import * as THREE from "three";
import { getLocalOrbitPosition } from "../../core/sim/orbits/orbitMath";
import type { OrbitalElements } from "../../core/sim/orbits/orbitTypes";

export function createOrbitLine(
  orbit: OrbitalElements,
  color: string,
  opacity = 0.35,
): THREE.LineLoop {
  const segments = 160;
  const positions = new Float32Array(segments * 3);

  for (let index = 0; index < segments; index += 1) {
    const t = orbit.epochDays + (orbit.orbitalPeriodDays * index) / segments;
    const point = getLocalOrbitPosition(orbit, t);
    positions[index * 3] = point.x;
    positions[index * 3 + 1] = point.y;
    positions[index * 3 + 2] = point.z;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));

  const material = new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity,
  });

  return new THREE.LineLoop(geometry, material);
}
