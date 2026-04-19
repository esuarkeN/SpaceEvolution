import "fake-indexeddb/auto";

import Dexie from "dexie";
import { describe, expect, it } from "vitest";
import { generateStarSystem } from "../core/gen/systemGenerator";
import {
  CURRENT_SAVE_SCHEMA_VERSION,
  loadSnapshot,
  saveSnapshot,
} from "../core/persistence/saveStore";
import { recordMacroBattle } from "../core/sim/battles/battleSimulation";
import { applyGodPower } from "../core/sim/powers/godPowerSystem";
import { createSectorUniverseFromLegacySystem } from "../core/sim/sector/sectorSimulation";
import { stepStarSystem } from "../core/sim/starSystemSimulation";

describe("save store", () => {
  it("round-trips the richer simulation snapshot", async () => {
    const seedSystem = generateStarSystem({
      universeSeed: "worldbox-in-space",
      systemSeed: "aurelion-reach",
      systemName: "Aurelion Reach",
    });
    const meridianShield = seedSystem.fleets.find((fleet) => fleet.id === "fleet-meridian-shield");
    const helionSpear = seedSystem.fleets.find((fleet) => fleet.id === "fleet-helion-spear");

    if (!meridianShield || !helionSpear) {
      throw new Error("Expected seeded fleets to exist.");
    }

    meridianShield.strength -= 10;
    helionSpear.strength -= 16;
    recordMacroBattle(seedSystem, {
      locationEntityId: "station-meridian-ring",
      locationName: "Meridian Ring",
      fleetsA: [meridianShield],
      fleetsB: [helionSpear],
      initialStrengthA: meridianShield.strength + 10,
      initialStrengthB: helionSpear.strength + 16,
      winnerFactionId: meridianShield.ownerFactionId,
      relationId: seedSystem.diplomacy[0]!.id,
      blockadeWasBroken: true,
      losingRetreatNodeName: "Dawn Array",
    });
    applyGodPower(seedSystem, {
      powerId: "solarFlare",
      targetId: seedSystem.starId,
      targetKind: "star",
    });

    const steppedSystem = stepStarSystem(seedSystem, 24);

    const sector = createSectorUniverseFromLegacySystem(steppedSystem);
    await saveSnapshot("test-round-trip", "Test Round Trip", sector);
    const loaded = await loadSnapshot("test-round-trip");
    const loadedSystem = loaded?.snapshot.activeSystemState;

    expect(loaded).toBeDefined();
    expect(loaded?.schemaVersion).toBe(CURRENT_SAVE_SCHEMA_VERSION);
    expect(loaded?.worldSummary.sectorName).toBe("Aurelion Reach Sector");
    expect(loaded?.worldSummary.activeSystemName).toBe(loadedSystem?.name ?? null);
    expect(loaded?.worldSummary.legendCount).toBeGreaterThanOrEqual(1);
    expect(loaded?.worldSummary.historyChainCount).toBeGreaterThanOrEqual(1);
    expect(loaded?.worldSummary.scarredSiteCount).toBeGreaterThanOrEqual(1);
    expect(loaded?.worldSummary.ruinedSiteCount).toBeGreaterThanOrEqual(0);
    expect(loaded?.worldSummary.chronicleSummary.length).toBeGreaterThan(0);
    expect(loaded?.worldSummary.recentIncidentTitles.length).toBeGreaterThan(0);
    expect(loaded?.worldSummary.historicalHotspotCount).toBeGreaterThanOrEqual(0);
    expect(loaded?.worldSummary.topHotspotLabels.length).toBeGreaterThanOrEqual(0);
    expect(loaded?.snapshot.systems.length).toBeGreaterThan(0);
    expect(loaded?.snapshot.historyArchive.length).toBeGreaterThan(0);
    expect(loaded?.snapshot.legends.length).toBeGreaterThan(0);
    expect(loaded?.snapshot.aftermathMarkers.length).toBeGreaterThan(0);
    expect(loaded?.snapshot.sectorChronicle.pointsOfInterest.length).toBeGreaterThanOrEqual(0);
    expect(loaded?.snapshot.systems[0]?.historicalHooks.length).toBeGreaterThanOrEqual(0);
    expect(loadedSystem?.colonies.length).toBeGreaterThan(0);
    expect(loadedSystem?.diplomacy).toHaveLength(1);
    expect(loadedSystem?.colonies[0]?.popGroups.length).toBeGreaterThan(0);
    expect(loadedSystem?.fleets.length).toBeGreaterThan(0);
    expect(loadedSystem?.systemModifiers.length).toBeGreaterThan(0);
    expect(loadedSystem?.battles.length).toBeGreaterThan(0);
    expect(loadedSystem?.tradeRoutes[0]?.effectiveThroughput).toBeGreaterThanOrEqual(0);
  });

  it("migrates a legacy single-system save into the current sector snapshot shape", async () => {
    const db = new Dexie("space-evolution-db");
    db.version(1).stores({
      saves: "id, seed, updatedAt",
    });
    await db.open();

    const legacySystem = generateStarSystem({
      universeSeed: "worldbox-in-space",
      systemSeed: "aurelion-reach",
      systemName: "Aurelion Reach",
    });

    await db.table("saves").put({
      id: "legacy-migration-save",
      label: "Legacy Migration Save",
      schemaVersion: 6,
      systemName: legacySystem.name,
      seed: legacySystem.seed,
      createdAt: 1,
      updatedAt: 2,
      worldSummary: {
        sectorName: legacySystem.name,
        elapsedDays: 0,
        activeSystemName: legacySystem.name,
        dominantFactions: [],
        legendCount: 0,
        historyChainCount: 0,
        activeConflictCount: 0,
        scarredSiteCount: 0,
        ruinedSiteCount: 0,
        recentLegendName: null,
        chronicleSummary: "legacy save",
        worldIdentity: "legacy save",
        historyAgeDays: 0,
        topLegendNames: [],
        topScarNames: [],
        recentIncidentTitles: [],
        unstableSystemNames: [],
        historicalHotspotCount: 0,
        topHotspotLabels: [],
      },
      snapshot: legacySystem,
    });

    const loaded = await loadSnapshot("legacy-migration-save");

    expect(loaded).toBeDefined();
    expect(loaded?.schemaVersion).toBe(CURRENT_SAVE_SCHEMA_VERSION);
    expect(loaded?.snapshot.systems.length).toBeGreaterThan(0);
    expect(loaded?.snapshot.activeSystemState?.name).toBe("Aurelion Reach");
    expect(loaded?.worldSummary.activeSystemName).toBe("Aurelion Reach");
    expect(loaded?.worldSummary.legendCount).toBeGreaterThanOrEqual(0);
    expect(loaded?.worldSummary.historyChainCount).toBeGreaterThanOrEqual(0);
    expect(loaded?.worldSummary.chronicleSummary.length).toBeGreaterThan(0);
    expect(loaded?.worldSummary.historicalHotspotCount).toBeGreaterThanOrEqual(0);

    await db.delete();
  });
});
