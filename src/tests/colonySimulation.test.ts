import { describe, expect, it } from "vitest";
import { generateStarSystem } from "../core/gen/systemGenerator";
import { stepStarSystem } from "../core/sim/starSystemSimulation";

function createSystem() {
  return generateStarSystem({
    universeSeed: "worldbox-in-space",
    systemSeed: "aurelion-reach",
    systemName: "Aurelion Reach",
  });
}

describe("colony simulation", () => {
  it("initializes seeded colony and pop-group state", () => {
    const system = createSystem();
    const colony = system.colonies.find(
      (entry) => entry.locationEntityId === "body-planet-2",
    );

    expect(colony).toBeDefined();
    expect(colony?.popGroups).toHaveLength(6);
    expect(colony?.totalPopulation).toBeGreaterThan(100_000);
    expect(colony?.pressureSummary.length).toBeGreaterThan(0);
  });

  it("raises unrest under sustained shortages", () => {
    const system = createSystem();
    const station = system.stations.find((entry) => entry.id === "station-meridian-ring");
    const colony = system.colonies.find(
      (entry) => entry.locationEntityId === "station-meridian-ring",
    );

    if (!station || !colony) {
      throw new Error("Expected Meridian Ring to exist in the seeded system.");
    }

    station.stores.food = 0;
    station.stores.energy = 0;
    colony.prosperity = 0.35;
    const unrestBefore = colony.unrest;
    const supplyHealthBefore = colony.supplyHealth;

    const nextState = stepStarSystem(system, 48);
    const nextColony = nextState.colonies.find((entry) => entry.id === colony.id);

    expect(nextColony?.unrest).toBeGreaterThan(unrestBefore);
    expect(nextColony?.supplyHealth).toBeLessThan(supplyHealthBefore);
  });

  it("drifts ideology on research-heavy worlds", () => {
    const system = createSystem();
    const station = system.stations.find((entry) => entry.id === "station-archivum-9");
    const colony = system.colonies.find(
      (entry) => entry.locationEntityId === "station-archivum-9",
    );

    if (!station || !colony) {
      throw new Error("Expected Archivum 9 to exist in the seeded system.");
    }

    station.stores.food = station.capacities.food;
    station.stores.energy = station.capacities.energy;
    colony.prosperity = 0.72;
    colony.stability = 0.7;
    colony.unrest = 0.12;
    const materialismBefore = colony.ideologyProfile.materialism;

    const nextState = stepStarSystem(system, 72);
    const nextColony = nextState.colonies.find((entry) => entry.id === colony.id);

    expect(nextColony?.ideologyProfile.materialism).toBeGreaterThan(materialismBefore);
    expect(nextColony?.driftSummary.join(" ")).toContain("technocracy");
  });
});
