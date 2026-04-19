import { describe, expect, it } from "vitest";
import { generateSectorUniverse } from "../core/gen/sectorGenerator";
import { processUniverseHistory } from "../core/history/historyArchive";
import { applyGodPower } from "../core/sim/powers/godPowerSystem";
import {
  applySectorAction,
  enterSectorSystem,
  previewSectorAction,
  reconcileSectorUniverseAfterDetailMutation,
  stepSectorUniverse,
} from "../core/sim/sector/sectorSimulation";

function createSector() {
  return generateSectorUniverse({
    universeSeed: "worldbox-in-space",
    systemSeed: "aurelion-reach",
    systemName: "Aurelion Reach",
  });
}

describe("sector simulation", () => {
  it("evolves summarized systems while a detailed system stays active", () => {
    const sector = createSector();
    const summaryBefore = sector.systems.find((summary) => summary.name === "Talon Expanse");

    if (!summaryBefore) {
      throw new Error("Expected Talon Expanse summary to exist.");
    }

    const stepped = stepSectorUniverse(sector, 96);
    const summaryAfter = stepped.systems.find((summary) => summary.id === summaryBefore.id);

    expect(summaryAfter).toBeDefined();
    expect(summaryAfter?.totalPopulation).not.toBe(summaryBefore.totalPopulation);
    expect(summaryAfter?.prosperity).not.toBe(summaryBefore.prosperity);
  });

  it("preserves cached detailed deltas when leaving and re-entering a system", () => {
    const sector = createSector();
    const originalSystemId = sector.activeSystemId;
    const originalPlanet = sector.activeSystemState?.bodies.find((body) => body.id === "body-planet-2");
    const targetSystem = sector.systems.find((summary) => summary.id !== originalSystemId);

    if (!originalSystemId || !sector.activeSystemState || !originalPlanet?.orbit || !targetSystem) {
      throw new Error("Expected an active detailed system and a second system to enter.");
    }

    originalPlanet.orbit.eccentricity += 0.08;
    originalPlanet.orbit.semiMajorAxis += 0.06;

    const switched = enterSectorSystem(sector, targetSystem.id);
    const returned = enterSectorSystem(switched, originalSystemId);
    const returnedPlanet = returned.activeSystemState?.bodies.find((body) => body.id === "body-planet-2");

    expect(returned.activeSystemId).toBe(originalSystemId);
    expect(returnedPlanet?.orbit?.eccentricity).toBeGreaterThan(0.08);
    expect(returnedPlanet?.orbit?.semiMajorAxis).toBeGreaterThan(0.5);
  });

  it("preserves historical scars and legends across system unload and re-entry", () => {
    const sector = createSector();
    const originalSystemId = sector.activeSystemId;
    const activeSystem = sector.activeSystemState;
    const targetSystem = sector.systems.find((summary) => summary.id !== originalSystemId);

    if (!originalSystemId || !activeSystem || !targetSystem) {
      throw new Error("Expected an active detailed system and a second system to enter.");
    }

    const targetBody = activeSystem.bodies.find(
      (body) => body.kind === "planet" && body.orbit,
    );

    if (!targetBody) {
      throw new Error("Expected an orbital planet to attach the historical event to.");
    }

    const legendEvent = {
      id: "sector-continuity-legend",
      timeHours: sector.simulationTimeHours + 24,
      title: `The Orbit of ${targetBody.name} Is Broken`,
      detail: "A divine intervention left the colony with a permanent historical scar.",
      severity: "major" as const,
      tags: ["power", "orbit", "battle", "victory"],
      locationEntityId: targetBody.id,
      locationName: targetBody.name,
      involvedFactionIds: activeSystem.factions.map((faction) => faction.id),
      cause: "A targeted intervention altered a major orbital body.",
      sourceType: "power" as const,
      sourceId: "alterOrbit",
    };

    activeSystem.history.unshift(legendEvent);
    sector.history.unshift(legendEvent);
    processUniverseHistory(sector);

    const beforeHopSummary = sector.systems.find((summary) => summary.id === originalSystemId);

    expect(beforeHopSummary?.legendIds.length).toBeGreaterThan(0);
    expect(beforeHopSummary?.aftermathMarkerIds.length).toBeGreaterThan(0);

    const switched = enterSectorSystem(sector, targetSystem.id);
    const returned = enterSectorSystem(switched, originalSystemId);
    const returnedSummary = returned.systems.find((summary) => summary.id === originalSystemId);
    const returnedPlanet = returned.activeSystemState?.bodies.find((body) => body.id === targetBody.id);

    expect(returned.activeSystemId).toBe(originalSystemId);
    expect(returnedSummary?.legendIds.length).toBeGreaterThan(0);
    expect(returnedSummary?.aftermathMarkerIds.length).toBeGreaterThan(0);
    expect(returnedSummary?.historicalSummary.length).toBeGreaterThan(0);
    expect(returnedPlanet?.name).toBe(targetBody.name);
    expect(returned.activeSystemState?.history.some((event) => event.id === legendEvent.id)).toBe(true);
  });

  it("reconciles sector summaries and archive state after detailed-system power mutations", () => {
    const sector = createSector();
    const activeSystem = sector.activeSystemState;
    const targetBody = activeSystem?.bodies.find(
      (body) => body.id === "body-planet-2" && body.kind === "planet",
    );

    if (!activeSystem || !targetBody) {
      throw new Error("Expected an active detailed system with a valid planet target.");
    }

    const result = applyGodPower(activeSystem, {
      powerId: "alterOrbit",
      targetId: targetBody.id,
      targetKind: "planet",
    });
    const reconciled = reconcileSectorUniverseAfterDetailMutation(sector);
    const summary = reconciled.systems.find((entry) => entry.id === activeSystem.id);

    expect(result.ok).toBe(true);
    expect(summary?.recentHeadlines.some((event) => event.sourceId === "alterOrbit")).toBe(true);
    expect(reconciled.history.some((event) => event.sourceId === "alterOrbit")).toBe(true);
    expect(
      reconciled.historyArchive.some((entry) => entry.tags.includes("orbit") || entry.sourceType === "power"),
    ).toBe(true);
    expect(reconciled.aftermathMarkers.some((marker) => marker.systemId === activeSystem.id)).toBe(
      true,
    );
  });

  it("feeds historical scars and legends back into summary-level gameplay hooks", () => {
    const sector = createSector();
    const activeSystem = sector.activeSystemState;

    if (!activeSystem || !sector.activeSystemId) {
      throw new Error("Expected an active detailed system.");
    }

    const station = activeSystem.stations[0];
    if (!station) {
      throw new Error("Expected a seeded station.");
    }

    const battleEvent = {
      id: "sector-history-hook-battle",
      timeHours: sector.simulationTimeHours + 18,
      title: `Pyrrhic Clash at ${station.name}`,
      detail: "The approaches filled with wreckage and long-term salvage rumors.",
      severity: "major" as const,
      tags: ["battle", "pyrrhic", "victory", "war"],
      locationEntityId: station.id,
      locationName: station.name,
      involvedFactionIds: activeSystem.factions.map((faction) => faction.id),
      cause: "A decisive battle burned itself out over a strategic dock.",
      sourceType: "simulation" as const,
      sourceId: "macro-battle",
    };

    activeSystem.history.unshift(battleEvent);
    sector.history.unshift(battleEvent);
    processUniverseHistory(sector);

    const summaryBefore = sector.systems.find((entry) => entry.id === sector.activeSystemId);

    expect(summaryBefore?.salvageInterest).toBeGreaterThan(0);
    expect(summaryBefore?.historicalHooks.length).toBeGreaterThan(0);
    expect(summaryBefore?.worthAttention).toBe(true);

    const stepped = stepSectorUniverse(sector, 24);
    const summaryAfter = stepped.systems.find((entry) => entry.id === sector.activeSystemId);

    expect(summaryAfter?.historicalHotspotScore).toBeGreaterThan(0);
    expect(summaryAfter?.tradeImportance).toBeGreaterThanOrEqual(0.05);
    expect(stepped.sectorChronicle.pointsOfInterest.some((point) => point.systemId === sector.activeSystemId)).toBe(
      true,
    );
  });

  it("previews and receipts sector commands with effect details and active-command blocking", () => {
    const sector = createSector();
    const target = sector.systems[0];

    if (!target) {
      throw new Error("Expected a seeded sector system.");
    }

    const preview = previewSectorAction(sector, {
      actionId: "reliefConvoy",
      systemId: target.id,
    });

    expect(preview.valid).toBe(true);
    expect(preview.targetName).toBe(target.name);
    expect(preview.cost.some((cost) => cost.resource === "logistics" && cost.amount === 2)).toBe(true);
    expect(preview.expectedEffects.some((effect) => effect.label === "Trade flow")).toBe(true);

    const applied = applySectorAction(sector, {
      actionId: "reliefConvoy",
      systemId: target.id,
    });
    const appliedSummary = applied.state.systems.find((summary) => summary.id === target.id);

    expect(applied.receipt.ok).toBe(true);
    expect(applied.receipt.budget.logistics.current).toBeCloseTo(4);
    expect(applied.receipt.eventIds.length).toBe(1);
    expect(applied.receipt.modifierIds.length).toBe(1);
    expect(appliedSummary?.activeModifiers.some((modifier) => modifier.sourceId === "sector-action:reliefConvoy")).toBe(
      true,
    );

    const blockedPreview = previewSectorAction(applied.state, {
      actionId: "reliefConvoy",
      systemId: target.id,
    });
    const blockedApply = applySectorAction(applied.state, {
      actionId: "reliefConvoy",
      systemId: target.id,
    });

    expect(blockedPreview.valid).toBe(false);
    expect(blockedPreview.cooldownRemainingHours).toBeGreaterThan(0);
    expect(blockedApply.receipt.ok).toBe(false);
    expect(blockedApply.state.history.length).toBe(applied.state.history.length);
  });

  it("blocks sector commands when strategic command budget is too low", () => {
    const sector = createSector();
    const target = sector.systems[0];

    if (!target) {
      throw new Error("Expected a seeded sector system.");
    }

    sector.commandBudget.logistics.current = 0.5;
    const preview = previewSectorAction(sector, {
      actionId: "reliefConvoy",
      systemId: target.id,
    });
    const blocked = applySectorAction(sector, {
      actionId: "reliefConvoy",
      systemId: target.id,
    });

    expect(preview.valid).toBe(false);
    expect(preview.affordable).toBe(false);
    expect(preview.disabledReason).toContain("Logistics");
    expect(blocked.receipt.ok).toBe(false);
    expect(blocked.state.commandBudget.logistics.current).toBeCloseTo(0.5);

    const regenerated = stepSectorUniverse(blocked.state, 48);
    const refreshed = previewSectorAction(regenerated, {
      actionId: "reliefConvoy",
      systemId: target.id,
    });

    expect(regenerated.commandBudget.logistics.current).toBeGreaterThan(2);
    expect(refreshed.valid).toBe(true);
  });
});
