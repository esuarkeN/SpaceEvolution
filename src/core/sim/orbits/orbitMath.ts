import { addVectors, ZERO_VECTOR, type Vector3Like } from "../../shared/math";
import type { OrbitalElements } from "./orbitTypes";

export interface OrbitableRecord {
  id: string;
  orbit?: OrbitalElements;
}

function normalizeRadians(value: number): number {
  const fullTurn = Math.PI * 2;
  return ((value % fullTurn) + fullTurn) % fullTurn;
}

export function solveKeplerEquation(meanAnomaly: number, eccentricity: number): number {
  let eccentricAnomaly = eccentricity < 0.8 ? meanAnomaly : Math.PI;

  for (let iteration = 0; iteration < 8; iteration += 1) {
    const delta =
      (eccentricAnomaly - eccentricity * Math.sin(eccentricAnomaly) - meanAnomaly) /
      (1 - eccentricity * Math.cos(eccentricAnomaly));
    eccentricAnomaly -= delta;
  }

  return eccentricAnomaly;
}

export function getLocalOrbitPosition(
  orbit: OrbitalElements,
  timeDays: number,
): Vector3Like {
  const meanMotion = (Math.PI * 2) / orbit.orbitalPeriodDays;
  const meanAnomaly =
    normalizeRadians(
      orbit.meanAnomalyAtEpoch + meanMotion * (timeDays - orbit.epochDays),
    );

  const eccentricAnomaly = solveKeplerEquation(meanAnomaly, orbit.eccentricity);
  const xPrime = orbit.semiMajorAxis * (Math.cos(eccentricAnomaly) - orbit.eccentricity);
  const yPrime =
    orbit.semiMajorAxis *
    Math.sqrt(1 - orbit.eccentricity * orbit.eccentricity) *
    Math.sin(eccentricAnomaly);

  const cosNode = Math.cos(orbit.longitudeOfAscendingNode);
  const sinNode = Math.sin(orbit.longitudeOfAscendingNode);
  const cosPeriapsis = Math.cos(orbit.argumentOfPeriapsis);
  const sinPeriapsis = Math.sin(orbit.argumentOfPeriapsis);
  const cosInclination = Math.cos(orbit.inclination);
  const sinInclination = Math.sin(orbit.inclination);

  return {
    x:
      (cosNode * cosPeriapsis - sinNode * sinPeriapsis * cosInclination) * xPrime +
      (-cosNode * sinPeriapsis - sinNode * cosPeriapsis * cosInclination) * yPrime,
    y:
      (sinNode * cosPeriapsis + cosNode * sinPeriapsis * cosInclination) * xPrime +
      (-sinNode * sinPeriapsis + cosNode * cosPeriapsis * cosInclination) * yPrime,
    z:
      sinPeriapsis * sinInclination * xPrime +
      cosPeriapsis * sinInclination * yPrime,
  };
}

export function resolveWorldPosition(
  entityId: string,
  records: Map<string, OrbitableRecord>,
  timeDays: number,
): Vector3Like {
  const record = records.get(entityId);

  if (!record) {
    return ZERO_VECTOR;
  }

  if (!record.orbit || !record.orbit.parentId) {
    return record.orbit ? getLocalOrbitPosition(record.orbit, timeDays) : ZERO_VECTOR;
  }

  const parentPosition = resolveWorldPosition(record.orbit.parentId, records, timeDays);
  const localPosition = getLocalOrbitPosition(record.orbit, timeDays);
  return addVectors(parentPosition, localPosition);
}
