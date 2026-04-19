import { clamp, type Vector3Like } from "../../shared/math";
import type { FleetRecord } from "../../gen/systemTypes";
import { resolveWorldPosition, type OrbitableRecord } from "../orbits/orbitMath";

export function resolveFleetWorldPosition(
  fleet: FleetRecord,
  lookup: Map<string, OrbitableRecord>,
  simulationDays: number,
): Vector3Like {
  if (fleet.mode === "transit" && fleet.destinationEntityId) {
    const origin = resolveWorldPosition(fleet.originEntityId, lookup, simulationDays);
    const destination = resolveWorldPosition(
      fleet.destinationEntityId,
      lookup,
      simulationDays,
    );
    const progress = clamp(fleet.transitProgress, 0, 1);

    return {
      x: origin.x + (destination.x - origin.x) * progress,
      y: origin.y + (destination.y - origin.y) * progress,
      z: origin.z + (destination.z - origin.z) * progress,
    };
  }

  return resolveWorldPosition(fleet.currentEntityId, lookup, simulationDays);
}
