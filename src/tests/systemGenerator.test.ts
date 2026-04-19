import { describe, expect, it } from "vitest";
import { generateStarSystem } from "../core/gen/systemGenerator";

describe("system generator", () => {
  it("produces the same seeded system every time", () => {
    const seedConfig = {
      universeSeed: "worldbox-in-space",
      systemSeed: "aurelion-reach",
      systemName: "Aurelion Reach",
    };

    expect(generateStarSystem(seedConfig)).toEqual(generateStarSystem(seedConfig));
  });

  it("produces the expected vertical-slice population of bodies", () => {
    const system = generateStarSystem({
      universeSeed: "worldbox-in-space",
      systemSeed: "aurelion-reach",
      systemName: "Aurelion Reach",
    });

    expect(system.bodies.filter((body) => body.kind === "planet")).toHaveLength(4);
    expect(system.bodies.filter((body) => body.kind === "moon")).toHaveLength(2);
    expect(system.stations).toHaveLength(3);
    expect(system.factions).toHaveLength(2);
    expect(system.colonies.length).toBeGreaterThanOrEqual(5);
    expect(system.diplomacy).toHaveLength(1);
    expect(system.fleets).toHaveLength(4);
    expect(system.tradeRoutes.every((route) => route.effectiveThroughput > 0)).toBe(true);
  });
});
