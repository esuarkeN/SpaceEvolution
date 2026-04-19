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

function forceConflict(system: ReturnType<typeof createSystem>) {
  const relation = system.diplomacy[0]!;
  relation.relationScore = -48;
  relation.tension = 0.84;
  relation.trust = 0.16;
  relation.rivalry = 0.8;
  relation.incidentLevel = 0.74;
  relation.blockadePressure = 0.24;
  relation.conflictState = "skirmish";
}

describe("fleet simulation", () => {
  it("moves fleets toward contested objectives under conflict pressure", () => {
    const system = createSystem();
    forceConflict(system);

    const nextState = stepStarSystem(system, 12);

    expect(
      nextState.fleets.some(
        (fleet) => fleet.mode === "transit" && fleet.destinationEntityId !== null,
      ),
    ).toBe(true);
  });

  it("reduces trade throughput under active blockade pressure", () => {
    const system = createSystem();
    forceConflict(system);

    const helionSpear = system.fleets.find((fleet) => fleet.id === "fleet-helion-spear");
    const meridianShield = system.fleets.find((fleet) => fleet.id === "fleet-meridian-shield");
    const courierWing = system.fleets.find((fleet) => fleet.id === "fleet-vigilant-courier");

    if (!helionSpear || !meridianShield || !courierWing) {
      throw new Error("Expected seeded fleets to exist.");
    }

    helionSpear.currentEntityId = "station-meridian-ring";
    helionSpear.originEntityId = "station-meridian-ring";
    helionSpear.destinationEntityId = null;
    helionSpear.mode = "blockading";
    helionSpear.missionType = "blockade";
    helionSpear.routeEntityIds = ["station-meridian-ring"];
    meridianShield.currentEntityId = "station-archivum-9";
    meridianShield.originEntityId = "station-archivum-9";
    meridianShield.destinationEntityId = null;
    meridianShield.mode = "orbiting";
    meridianShield.missionType = "hold";
    meridianShield.routeEntityIds = ["station-archivum-9"];
    courierWing.currentEntityId = "station-archivum-9";
    courierWing.originEntityId = "station-archivum-9";
    courierWing.destinationEntityId = null;
    courierWing.mode = "orbiting";
    courierWing.missionType = "patrol";
    courierWing.routeEntityIds = ["station-archivum-9"];

    const nextState = stepStarSystem(system, 6);
    const powerSpine = nextState.tradeRoutes.find((route) => route.id === "route-power-spine");
    const meridianColony = nextState.colonies.find(
      (colony) => colony.locationEntityId === "station-meridian-ring",
    );

    expect(powerSpine?.effectiveThroughput).toBeLessThan(powerSpine?.throughput ?? Infinity);
    expect(meridianColony?.blockadePressure).toBeGreaterThan(0.1);
  });

  it("resolves macro battles and records them in history", () => {
    const system = createSystem();
    forceConflict(system);

    const helionSpear = system.fleets.find((fleet) => fleet.id === "fleet-helion-spear");
    const meridianShield = system.fleets.find((fleet) => fleet.id === "fleet-meridian-shield");

    if (!helionSpear || !meridianShield) {
      throw new Error("Expected seeded fleets to exist.");
    }

    helionSpear.currentEntityId = "station-meridian-ring";
    helionSpear.originEntityId = "station-meridian-ring";
    helionSpear.destinationEntityId = null;
    helionSpear.mode = "blockading";
    helionSpear.missionType = "blockade";
    helionSpear.routeEntityIds = ["station-meridian-ring"];
    meridianShield.currentEntityId = "station-meridian-ring";
    meridianShield.originEntityId = "station-meridian-ring";
    meridianShield.destinationEntityId = null;
    meridianShield.mode = "orbiting";
    meridianShield.missionType = "intercept";
    meridianShield.routeEntityIds = ["station-meridian-ring"];

    const totalStrengthBefore = helionSpear.strength + meridianShield.strength;
    const nextState = stepStarSystem(system, 1);
    const totalStrengthAfter = nextState.fleets
      .filter(
        (fleet) =>
          fleet.id === "fleet-helion-spear" || fleet.id === "fleet-meridian-shield",
      )
      .reduce((total, fleet) => total + fleet.strength, 0);

    expect(totalStrengthAfter).toBeLessThan(totalStrengthBefore);
    expect(nextState.battles.length).toBeGreaterThan(0);
    expect(nextState.battles[0]?.participatingFleetIds).toContain("fleet-helion-spear");
    expect(nextState.history.some((event) => event.tags.includes("battle"))).toBe(true);
  });
});
