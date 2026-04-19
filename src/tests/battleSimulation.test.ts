import { describe, expect, it } from "vitest";
import { generateStarSystem } from "../core/gen/systemGenerator";
import {
  buildBattleExpansionPayload,
  recordMacroBattle,
  stepBattleRecords,
} from "../core/sim/battles/battleSimulation";

function createSystem() {
  return generateStarSystem({
    universeSeed: "worldbox-in-space",
    systemSeed: "aurelion-reach",
    systemName: "Aurelion Reach",
  });
}

describe("battle simulation", () => {
  it("creates a worker-owned battle record with deterministic expansion payload", () => {
    const system = createSystem();
    const meridianShield = system.fleets.find((fleet) => fleet.id === "fleet-meridian-shield");
    const helionSpear = system.fleets.find((fleet) => fleet.id === "fleet-helion-spear");

    if (!meridianShield || !helionSpear) {
      throw new Error("Expected seeded fleets to exist.");
    }

    const initialMeridian = meridianShield.strength;
    const initialHelion = helionSpear.strength;
    meridianShield.strength -= 12;
    helionSpear.strength -= 18;
    helionSpear.mode = "recovering";
    helionSpear.missionType = "resupply";

    const battle = recordMacroBattle(system, {
      locationEntityId: "station-meridian-ring",
      locationName: "Meridian Ring",
      fleetsA: [meridianShield],
      fleetsB: [helionSpear],
      initialStrengthA: initialMeridian,
      initialStrengthB: initialHelion,
      winnerFactionId: meridianShield.ownerFactionId,
      relationId: system.diplomacy[0]!.id,
      blockadeWasBroken: true,
      losingRetreatNodeName: "Dawn Array",
    });

    const payloadA = buildBattleExpansionPayload(system, battle.id);
    const payloadB = buildBattleExpansionPayload(system, battle.id);

    expect(system.battles.some((entry) => entry.id === battle.id)).toBe(true);
    expect(payloadA).toEqual(payloadB);
    expect(payloadA?.shipGroups.length).toBeGreaterThan(0);
    expect(payloadA?.highlights.some((highlight) => highlight.tags.includes("battle"))).toBe(true);
  });

  it("emits lifecycle history events as battle phases advance", () => {
    const system = createSystem();
    const meridianShield = system.fleets.find((fleet) => fleet.id === "fleet-meridian-shield");
    const helionSpear = system.fleets.find((fleet) => fleet.id === "fleet-helion-spear");

    if (!meridianShield || !helionSpear) {
      throw new Error("Expected seeded fleets to exist.");
    }

    const battle = recordMacroBattle(system, {
      locationEntityId: "station-meridian-ring",
      locationName: "Meridian Ring",
      fleetsA: [meridianShield],
      fleetsB: [helionSpear],
      initialStrengthA: meridianShield.strength,
      initialStrengthB: helionSpear.strength,
      winnerFactionId: meridianShield.ownerFactionId,
      relationId: system.diplomacy[0]!.id,
      blockadeWasBroken: false,
      losingRetreatNodeName: "Dawn Array",
    });

    system.simulationTimeHours =
      battle.startTimeHours + battle.phaseTimeline[1]!.startOffsetHours + 1;
    stepBattleRecords(system);

    expect(system.history.some((event) => event.title.includes("First Major Exchange"))).toBe(true);
  });
});
