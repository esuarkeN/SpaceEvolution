import { describe, expect, it } from "vitest";
import { generateSectorUniverse } from "../core/gen/sectorGenerator";
import { renderHistoryBrowser } from "../ui/panels/historyBrowserPanel";
import {
  getHistoryChainsForSystem,
  processUniverseHistory,
  scoreHistoryEvent,
} from "../core/history/historyArchive";
import type { HistoryEvent } from "../core/history/historyTypes";

function buildEvent(
  overrides: Partial<HistoryEvent> = {},
): HistoryEvent {
  return {
    id: overrides.id ?? "synthetic-event",
    timeHours: overrides.timeHours ?? 12,
    title: overrides.title ?? "Synthetic Event",
    detail: overrides.detail ?? "Synthetic detail",
    severity: overrides.severity ?? "warning",
    tags: overrides.tags ?? ["event"],
    locationEntityId: overrides.locationEntityId,
    locationName: overrides.locationName,
    involvedFactionIds: overrides.involvedFactionIds ?? [],
    cause: overrides.cause,
    consequences: overrides.consequences,
    sourceType: overrides.sourceType,
    sourceId: overrides.sourceId,
  };
}

describe("history archive", () => {
  it("scores large war events above local noise", () => {
    const battleScore = scoreHistoryEvent(
      buildEvent({
        severity: "major",
        tags: ["battle", "victory", "war"],
        involvedFactionIds: ["faction-a", "faction-b"],
        sourceType: "simulation",
      }),
    );
    const infoScore = scoreHistoryEvent(
      buildEvent({
        severity: "info",
        tags: ["trade"],
      }),
    );

    expect(battleScore).toBeGreaterThan(infoScore);
    expect(battleScore).toBeGreaterThan(7);
  });

  it("groups related battle events into a chain and promotes a legend", () => {
    const universe = generateSectorUniverse({
      universeSeed: "worldbox-in-space",
      systemSeed: "aurelion-reach",
      systemName: "Aurelion Reach",
    });
    const activeSystem = universe.activeSystemState;

    if (!activeSystem) {
      throw new Error("Expected active detailed system.");
    }

    const station = activeSystem.stations[0];
    if (!station) {
      throw new Error("Expected seeded station.");
    }

    const first = buildEvent({
      id: "history-battle-1",
      timeHours: 48,
      title: `First Clash at ${station.name}`,
      detail: "A brutal fleet exchange opened over the station approaches.",
      severity: "major",
      tags: ["battle", "exchange", "fleets"],
      locationEntityId: station.id,
      locationName: station.name,
      involvedFactionIds: activeSystem.factions.map((faction) => faction.id),
    });
    const second = buildEvent({
      id: "history-battle-2",
      timeHours: 60,
      title: `Victory at ${station.name}`,
      detail: "The losing line broke and the battlefield was left to drift.",
      severity: "major",
      tags: ["battle", "victory", "fleets"],
      locationEntityId: station.id,
      locationName: station.name,
      involvedFactionIds: activeSystem.factions.map((faction) => faction.id),
    });

    activeSystem.history.unshift(first, second);
    universe.history.unshift(first, second);
    universe.systems[0]?.recentHeadlines.unshift(first, second);

    processUniverseHistory(universe);

    const chain = universe.historyChains.find((entry) => entry.relatedEntryIds.length >= 2);

    expect(chain).toBeDefined();
    expect(chain?.shortSummary.length).toBeGreaterThan(0);
    expect(chain?.currentStatus).toBeDefined();
    expect(universe.legends.some((legend) => legend.generatedName.includes(station.name))).toBe(true);
  });

  it("creates aftermath markers from major orbital or battle trauma", () => {
    const universe = generateSectorUniverse({
      universeSeed: "worldbox-in-space",
      systemSeed: "aurelion-reach",
      systemName: "Aurelion Reach",
    });
    const activeSystem = universe.activeSystemState;

    if (!activeSystem) {
      throw new Error("Expected active detailed system.");
    }

    const body = activeSystem.bodies.find((entry) => entry.kind === "planet" && entry.orbit);

    if (!body) {
      throw new Error("Expected seeded orbital body.");
    }

    const orbitEvent = buildEvent({
      id: "history-orbit-1",
      timeHours: 72,
      title: `${body.name} Orbit Altered`,
      detail: "A violent orbital intervention changed the world's path permanently.",
      severity: "major",
      tags: ["power", "orbit"],
      locationEntityId: body.id,
      locationName: body.name,
      sourceType: "power",
      sourceId: "alterOrbit",
    });

    activeSystem.history.unshift(orbitEvent);
    universe.history.unshift(orbitEvent);

    processUniverseHistory(universe);

    const marker = universe.aftermathMarkers.find((entry) => entry.type === "shatteredOrbit");

    expect(marker).toBeDefined();
    expect(marker?.aftermathClass).toBe("scar");
    expect(marker?.causeHistoryEntryId).toBeTruthy();
    expect(marker?.gameplayEffects.danger).toBeGreaterThan(0);
  });

  it("keeps archive identity stable even when different systems emit the same source event id", () => {
    const universe = generateSectorUniverse({
      universeSeed: "worldbox-in-space",
      systemSeed: "aurelion-reach",
      systemName: "Aurelion Reach",
    });
    const activeSystem = universe.activeSystemState;
    const secondSystem = universe.systems.find((summary) => summary.id !== universe.activeSystemId);

    if (!activeSystem || !secondSystem) {
      throw new Error("Expected active and secondary systems.");
    }

    const activeEvent = buildEvent({
      id: "duplicate-history-id",
      timeHours: 96,
      title: "Shared Identifier Crisis",
      detail: "Aurelion Reach recorded a crisis under a duplicated source id.",
      severity: "major",
      tags: ["conflict", "battle"],
      locationEntityId: activeSystem.stations[0]?.id,
      locationName: activeSystem.stations[0]?.name,
      involvedFactionIds: activeSystem.factions.map((faction) => faction.id),
    });
    const remoteEvent = buildEvent({
      id: "duplicate-history-id",
      timeHours: 108,
      title: "Shared Identifier Crisis",
      detail: `${secondSystem.name} recorded a different crisis under the same source id.`,
      severity: "major",
      tags: ["conflict", "battle"],
      locationEntityId: secondSystem.id,
      locationName: secondSystem.name,
      involvedFactionIds: universe.factions.map((faction) => faction.id),
    });

    activeSystem.history.unshift(activeEvent);
    universe.history.unshift(activeEvent, remoteEvent);
    secondSystem.recentHeadlines.unshift(remoteEvent);

    processUniverseHistory(universe);

    const archiveEntries = universe.historyArchive.filter(
      (entry) => entry.sourceEventId === "duplicate-history-id",
    );

    expect(archiveEntries).toHaveLength(2);
    expect(new Set(archiveEntries.map((entry) => entry.historyEntryId)).size).toBe(2);
    expect(new Set(archiveEntries.map((entry) => entry.sourceEventKey)).size).toBe(2);
  });

  it("keeps important history durable while pruning low-value archive noise", () => {
    const universe = generateSectorUniverse({
      universeSeed: "worldbox-in-space",
      systemSeed: "aurelion-reach",
      systemName: "Aurelion Reach",
    });
    const activeSystem = universe.activeSystemState;

    if (!activeSystem) {
      throw new Error("Expected active detailed system.");
    }

    const station = activeSystem.stations[0];
    if (!station) {
      throw new Error("Expected seeded station.");
    }

    const landmarkEvent = buildEvent({
      id: "history-retention-legend",
      timeHours: 48,
      title: `Decisive Battle at ${station.name}`,
      detail: "A major fleet clash left a scar that shaped the system for generations.",
      severity: "major",
      tags: ["battle", "victory", "war", "blockade"],
      locationEntityId: station.id,
      locationName: station.name,
      involvedFactionIds: activeSystem.factions.map((faction) => faction.id),
    });

    activeSystem.history.unshift(landmarkEvent);
    universe.history.unshift(landmarkEvent);

    for (let index = 0; index < 340; index += 1) {
      const event = buildEvent({
        id: `history-noise-${index}`,
        timeHours: 72 + index,
        title: `Minor Trade Note ${index}`,
        detail: "A routine administrative bulletin.",
        severity: "info",
        tags: ["trade"],
        locationEntityId: station.id,
        locationName: station.name,
      });

      activeSystem.history.unshift(event);
      universe.history.unshift(event);
    }

    processUniverseHistory(universe);

    expect(universe.historyArchive.length).toBeLessThanOrEqual(320);
    expect(universe.historyArchive.some((entry) => entry.sourceEventId === landmarkEvent.id)).toBe(true);
    expect(universe.legends.some((legend) => legend.scopeLabel.includes(station.name))).toBe(true);
    expect(universe.aftermathMarkers.length).toBeGreaterThan(0);

    const browserMarkup = renderHistoryBrowser(universe, {
      scope: "all",
      importance: "all",
    });

    expect(browserMarkup).toContain("legend-card");
    expect(browserMarkup).toContain("chain-card");
    expect(browserMarkup).toContain(station.name);
  });

  it("derives system history summaries from legends and scars", () => {
    const universe = generateSectorUniverse({
      universeSeed: "worldbox-in-space",
      systemSeed: "aurelion-reach",
      systemName: "Aurelion Reach",
    });

    processUniverseHistory(universe);

    const summary = universe.systems[0];

    expect(summary?.historicalSummary).toBeTruthy();
    expect(summary?.knownForTags.length).toBeGreaterThanOrEqual(0);
    expect(summary?.chainIds.length).toBeGreaterThanOrEqual(0);
    expect(summary?.ruinMarkerIds.length).toBeGreaterThanOrEqual(0);
    expect(summary?.historicalHotspotScore).toBeGreaterThanOrEqual(0);
    expect(summary?.salvageInterest).toBeGreaterThanOrEqual(0);
    expect(summary?.historicalHooks.length).toBeGreaterThanOrEqual(0);
    expect(universe.sectorChronicle.summary.length).toBeGreaterThan(0);
    expect(universe.sectorChronicle.identitySummary.length).toBeGreaterThan(0);
    expect(universe.sectorChronicle.pointsOfInterest.length).toBeGreaterThanOrEqual(0);
  });

  it("derives system chain views from historical data", () => {
    const universe = generateSectorUniverse({
      universeSeed: "worldbox-in-space",
      systemSeed: "aurelion-reach",
      systemName: "Aurelion Reach",
    });

    processUniverseHistory(universe);

    const chains = getHistoryChainsForSystem(universe, universe.activeSystemId ?? universe.systems[0]!.id);

    expect(chains.length).toBeGreaterThan(0);
    expect(chains[0]?.shortSummary.length).toBeGreaterThan(0);
  });

  it("turns scars and legends into persistent gameplay hooks and hotspot signals", () => {
    const universe = generateSectorUniverse({
      universeSeed: "worldbox-in-space",
      systemSeed: "aurelion-reach",
      systemName: "Aurelion Reach",
    });
    const activeSystem = universe.activeSystemState;

    if (!activeSystem) {
      throw new Error("Expected active detailed system.");
    }

    const station = activeSystem.stations[0];
    const body = activeSystem.bodies.find((entry) => entry.kind === "planet" && entry.orbit);

    if (!station || !body) {
      throw new Error("Expected seeded station and planet.");
    }

    const battleEvent = buildEvent({
      id: "hook-battle-1",
      timeHours: 120,
      title: `Pyrrhic Battle at ${station.name}`,
      detail: "A devastating fleet clash left the approaches littered with drifting hulks.",
      severity: "major",
      tags: ["battle", "pyrrhic", "victory", "war"],
      locationEntityId: station.id,
      locationName: station.name,
      involvedFactionIds: activeSystem.factions.map((faction) => faction.id),
    });
    const orbitEvent = buildEvent({
      id: "hook-orbit-1",
      timeHours: 132,
      title: `${body.name} Orbit Altered`,
      detail: "A divine orbital manipulation scarred the world for generations.",
      severity: "major",
      tags: ["power", "orbit"],
      locationEntityId: body.id,
      locationName: body.name,
      sourceType: "power",
      sourceId: "alterOrbit",
    });

    activeSystem.history.unshift(battleEvent, orbitEvent);
    universe.history.unshift(battleEvent, orbitEvent);
    universe.systems[0]?.recentHeadlines.unshift(battleEvent, orbitEvent);

    processUniverseHistory(universe);

    const summary = universe.systems.find((entry) => entry.id === universe.activeSystemId);

    expect(summary).toBeDefined();
    expect(summary?.worthAttention).toBe(true);
    expect(summary?.historicalHotspotScore).toBeGreaterThan(0.2);
    expect(summary?.salvageInterest).toBeGreaterThan(0);
    expect(summary?.dangerScore).toBeGreaterThan(0);
    expect(summary?.historicalHooks.some((hook) => hook.effects.salvageInterest > 0)).toBe(true);
    expect(summary?.knownForTags.some((tag) => /salvage|hazard|revolt|research/i.test(tag))).toBe(
      true,
    );
    expect(universe.sectorChronicle.pointsOfInterest.some((point) => point.systemId === summary?.id)).toBe(
      true,
    );
  });
});
