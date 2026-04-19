import { describe, expect, it } from "vitest";
import { generateStarSystem } from "../core/gen/systemGenerator";
import { stepDiplomacyState } from "../core/sim/civs/diplomacySimulation";
import { recalculateFactionSummaries } from "../core/sim/stateHydration";

describe("diplomacy pressure", () => {
  it("worsens relations when unrest and imbalance climb", () => {
    const system = generateStarSystem({
      universeSeed: "worldbox-in-space",
      systemSeed: "aurelion-reach",
      systemName: "Aurelion Reach",
    });
    system.diplomacy[0]!.relationScore = -18;
    system.diplomacy[0]!.tension = 0.62;
    system.diplomacy[0]!.trust = 0.22;
    system.diplomacy[0]!.incidentLevel = 0.32;
    const relationBefore = { ...system.diplomacy[0]! };

    for (const colony of system.colonies) {
      if (colony.ownerFactionId === "faction-meridian-league") {
        colony.unrest = 0.82;
        colony.prosperity = 0.22;
        colony.blockadePressure = 0.3;
      } else {
        colony.industrialOutput = 20;
        colony.prosperity = 0.76;
      }
    }

    system.tradeRoutes[0]!.blockadePressure = 0.4;
    system.tradeRoutes[0]!.effectiveThroughput = system.tradeRoutes[0]!.throughput * 0.5;
    system.fleets
      .filter((fleet) => fleet.ownerFactionId === "faction-helion-combine")
      .forEach((fleet) => {
        fleet.strength += 18;
        fleet.readiness = 0.82;
      });

    recalculateFactionSummaries(system);
    stepDiplomacyState(system);

    expect(system.diplomacy[0]!.relationScore).toBeLessThan(relationBefore.relationScore);
    expect(system.diplomacy[0]!.tension).toBeGreaterThan(relationBefore.tension);
    expect(system.diplomacy[0]!.conflictState).not.toBe("peace");
    expect(system.diplomacy[0]!.blockadePressure).toBeGreaterThan(0);
  });
});
