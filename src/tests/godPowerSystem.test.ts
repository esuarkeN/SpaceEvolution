import "fake-indexeddb/auto";

import { describe, expect, it } from "vitest";
import { generateStarSystem } from "../core/gen/systemGenerator";
import {
  CURRENT_SAVE_SCHEMA_VERSION,
  loadSnapshot,
  saveSnapshot,
} from "../core/persistence/saveStore";
import { applyGodPower, previewGodPower } from "../core/sim/powers/godPowerSystem";
import { createSectorUniverseFromLegacySystem } from "../core/sim/sector/sectorSimulation";
import { stepStarSystem } from "../core/sim/starSystemSimulation";

function createSystem() {
  return generateStarSystem({
    universeSeed: "worldbox-in-space",
    systemSeed: "aurelion-reach",
    systemName: "Aurelion Reach",
  });
}

describe("god power system", () => {
  it("rejects invalid targets cleanly", () => {
    const system = createSystem();
    const preview = previewGodPower(system, {
      powerId: "sensorBlessing",
      targetId: "body-planet-2",
      targetKind: "planet",
    });

    expect(preview.valid).toBe(false);
    expect(preview.summary).toContain("cannot be used");
  });

  it("persists alter orbit changes in state", () => {
    const system = createSystem();
    const body = system.bodies.find((entry) => entry.id === "body-planet-2");

    if (!body?.orbit) {
      throw new Error("Expected body-planet-2 to have an orbit.");
    }

    const semiMajorBefore = body.orbit.semiMajorAxis;
    const eccentricityBefore = body.orbit.eccentricity;
    const result = applyGodPower(system, {
      powerId: "alterOrbit",
      targetId: "body-planet-2",
      targetKind: "planet",
    });

    expect(result.ok).toBe(true);
    expect(body.orbit.semiMajorAxis).toBeGreaterThan(semiMajorBefore);
    expect(body.orbit.eccentricity).toBeGreaterThan(eccentricityBefore);
  });

  it("creates temporary solar flare disruption modifiers", () => {
    const system = createSystem();
    const result = applyGodPower(system, {
      powerId: "solarFlare",
      targetId: system.starId,
      targetKind: "star",
    });

    expect(result.ok).toBe(true);
    expect(system.systemModifiers.some((modifier) => modifier.sourceId === "solarFlare")).toBe(true);
  });

  it("previews and receipts god powers with effect details and cooldown blocking", () => {
    const system = createSystem();
    const preview = previewGodPower(system, {
      powerId: "solarFlare",
      targetId: system.starId,
      targetKind: "star",
    });

    expect(preview.valid).toBe(true);
    expect(preview.powerName).toBe("Solar Flare");
    expect(preview.expectedEffects.some((effect) => effect.label === "Solar disruption")).toBe(true);
    expect(preview.durationHours).toBe(72);

    const result = applyGodPower(system, {
      powerId: "solarFlare",
      targetId: system.starId,
      targetKind: "star",
    });
    const historyCount = system.history.length;

    expect(result.ok).toBe(true);
    expect(result.powerName).toBe("Solar Flare");
    expect(result.appliedEffects.some((effect) => effect.label === "Trade throughput")).toBe(true);
    expect(result.cooldownRemainingHours).toBe(72);
    expect(result.eventIds.length).toBe(1);

    const blockedPreview = previewGodPower(system, {
      powerId: "solarFlare",
      targetId: system.starId,
      targetKind: "star",
    });
    const blockedResult = applyGodPower(system, {
      powerId: "solarFlare",
      targetId: system.starId,
      targetKind: "star",
    });

    expect(blockedPreview.valid).toBe(false);
    expect(blockedPreview.cooldownRemainingHours).toBeGreaterThan(0);
    expect(blockedResult.ok).toBe(false);
    expect(system.history.length).toBe(historyCount);
  });

  it("improves industrial conditions under ore bloom", () => {
    const system = createSystem();
    const colony = system.colonies.find((entry) => entry.locationEntityId === "body-planet-3");

    if (!colony) {
      throw new Error("Expected Cinder Crown colony to exist.");
    }

    const outputBefore = colony.industrialOutput;
    applyGodPower(system, {
      powerId: "oreBloom",
      targetId: "body-planet-3",
      targetKind: "planet",
    });
    const nextState = stepStarSystem(system, 12);
    const nextColony = nextState.colonies.find((entry) => entry.id === colony.id);

    expect(nextColony?.industrialOutput).toBeGreaterThan(outputBefore);
  });

  it("increases unrest and lowers loyalty when revolt is incited", () => {
    const system = createSystem();
    const colony = system.colonies.find((entry) => entry.locationEntityId === "station-meridian-ring");

    if (!colony) {
      throw new Error("Expected Meridian Ring colony to exist.");
    }

    const unrestBefore = colony.unrest;
    const loyaltyBefore = colony.averageLoyalty;
    applyGodPower(system, {
      powerId: "inciteRevolt",
      targetId: "station-meridian-ring",
      targetKind: "station",
    });

    expect(colony.unrest).toBeGreaterThan(unrestBefore);
    expect(colony.averageLoyalty).toBeLessThan(loyaltyBefore);
  });

  it("improves research output when inspired", () => {
    const system = createSystem();
    const colony = system.colonies.find((entry) => entry.locationEntityId === "station-archivum-9");

    if (!colony) {
      throw new Error("Expected Archivum 9 colony to exist.");
    }

    const researchBefore = colony.researchOutput;
    applyGodPower(system, {
      powerId: "inspireResearch",
      targetId: "station-archivum-9",
      targetKind: "station",
    });
    const nextState = stepStarSystem(system, 12);
    const nextColony = nextState.colonies.find((entry) => entry.id === colony.id);

    expect(nextColony?.researchOutput).toBeGreaterThan(researchBefore);
  });

  it("expires power modifiers over time", () => {
    const system = createSystem();
    applyGodPower(system, {
      powerId: "sensorBlessing",
      targetId: "fleet-meridian-shield",
      targetKind: "fleet",
    });

    const nextState = stepStarSystem(system, 80);
    expect(nextState.fleetModifiers.some((modifier) => modifier.sourceId === "sensorBlessing")).toBe(false);
  });

  it("round-trips active power state through save/load", async () => {
    const system = createSystem();
    applyGodPower(system, {
      powerId: "solarFlare",
      targetId: system.starId,
      targetKind: "star",
    });
    applyGodPower(system, {
      powerId: "alterOrbit",
      targetId: "body-planet-2",
      targetKind: "planet",
    });
    const sector = createSectorUniverseFromLegacySystem(system);
    await saveSnapshot("power-round-trip", "Power Round Trip", sector);
    const loaded = await loadSnapshot("power-round-trip");
    const loadedSystem = loaded?.snapshot.activeSystemState;
    const loadedBody = loadedSystem?.bodies.find((entry) => entry.id === "body-planet-2");

    expect(loaded?.schemaVersion).toBe(CURRENT_SAVE_SCHEMA_VERSION);
    expect(loaded?.worldSummary.chronicleSummary.length).toBeGreaterThan(0);
    expect(loaded?.worldSummary.historyChainCount).toBeGreaterThanOrEqual(0);
    expect(loadedSystem?.systemModifiers.some((modifier) => modifier.sourceId === "solarFlare")).toBe(true);
    expect(loadedSystem?.powerCooldowns.alterOrbit).toBeDefined();
    expect(loadedBody?.orbit?.eccentricity).toBeGreaterThan(0.05);
  });
});
