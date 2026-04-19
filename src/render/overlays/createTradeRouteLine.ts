import * as THREE from "three";
import type { TradeRouteRecord } from "../../core/gen/systemTypes";

const RESOURCE_COLORS: Record<TradeRouteRecord["resource"], string> = {
  food: "#87e8b1",
  metals: "#c1c8d6",
  rareMaterials: "#d7a7ff",
  fuel: "#8cd8ff",
  energy: "#ffca7d",
  components: "#9ab7ff",
};

export function createTradeRouteLine(route: TradeRouteRecord): THREE.Line {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.BufferAttribute(new Float32Array(6), 3),
  );

  const material = new THREE.LineBasicMaterial({
    color: RESOURCE_COLORS[route.resource],
    transparent: true,
    opacity: computeRouteOpacity(route),
    depthWrite: false,
  });

  return new THREE.Line(geometry, material);
}

export function updateTradeRouteLine(
  line: THREE.Line,
  route: TradeRouteRecord,
  start: THREE.Vector3,
  end: THREE.Vector3,
): void {
  const positions = line.geometry.getAttribute("position");
  const material = line.material;

  positions.setXYZ(0, start.x, start.y, start.z);
  positions.setXYZ(1, end.x, end.y, end.z);
  positions.needsUpdate = true;
  line.computeLineDistances?.();

  if (material instanceof THREE.LineBasicMaterial) {
    const base = new THREE.Color(RESOURCE_COLORS[route.resource]);
    const stressed = new THREE.Color("#ff8f72");
    material.color.copy(base).lerp(stressed, route.blockadePressure * 0.55);
    material.opacity = computeRouteOpacity(route);
  }
}

function computeRouteOpacity(route: TradeRouteRecord): number {
  const throughputRatio =
    route.throughput > 0 ? route.effectiveThroughput / route.throughput : 0;

  return clampOpacity(
    0.12 +
      route.throughput * 0.018 +
      throughputRatio * 0.34 -
      route.blockadePressure * 0.18,
  );
}

function clampOpacity(value: number): number {
  return Math.min(0.9, Math.max(0.08, value));
}
