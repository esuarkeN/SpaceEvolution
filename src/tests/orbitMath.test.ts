import { describe, expect, it } from "vitest";
import { getLocalOrbitPosition, resolveWorldPosition } from "../core/sim/orbits/orbitMath";
import type { OrbitalElements } from "../core/sim/orbits/orbitTypes";

describe("orbit math", () => {
  const circularOrbit: OrbitalElements = {
    parentId: "star",
    semiMajorAxis: 1,
    eccentricity: 0,
    inclination: 0,
    longitudeOfAscendingNode: 0,
    argumentOfPeriapsis: 0,
    meanAnomalyAtEpoch: 0,
    orbitalPeriodDays: 100,
    epochDays: 0,
  };

  it("resolves a circular orbit analytically", () => {
    const quarterOrbit = getLocalOrbitPosition(circularOrbit, 25);

    expect(quarterOrbit.x).toBeCloseTo(0, 4);
    expect(quarterOrbit.y).toBeCloseTo(1, 4);
    expect(quarterOrbit.z).toBeCloseTo(0, 4);
  });

  it("resolves parent-child orbital chains", () => {
    const lookup = new Map([
      ["planet", { id: "planet", orbit: circularOrbit }],
      [
        "moon",
        {
          id: "moon",
          orbit: {
            ...circularOrbit,
            parentId: "planet",
            semiMajorAxis: 0.1,
            orbitalPeriodDays: 10,
          },
        },
      ],
    ]);

    const position = resolveWorldPosition("moon", lookup, 0);
    expect(position.x).toBeCloseTo(1.1, 4);
    expect(position.y).toBeCloseTo(0, 4);
  });
});
