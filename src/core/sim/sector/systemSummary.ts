import { clamp } from "../../shared/math";
import type { HistoryEvent } from "../../history/historyTypes";
import { createHistoricalGameplayEffects } from "../../history/historyGameplay";
import type {
  ColonyRecord,
  ConflictState,
  FleetRecord,
  StarSystemState,
} from "../../gen/systemTypes";
import type {
  SectorSystemModifierEffects,
  SectorSystemModifierRecord,
  SectorSystemSummaryRecord,
  SectorSystemFactionPresence,
  SectorSystemFleetSummary,
  SectorSystemResourceSummary,
  SectorVector2,
} from "../../gen/sectorTypes";

export function createSectorSystemModifierEffects(
  overrides: Partial<SectorSystemModifierEffects> = {},
): SectorSystemModifierEffects {
  return {
    prosperity: overrides.prosperity ?? 0,
    instability: overrides.instability ?? 0,
    trade: overrides.trade ?? 0,
    fleetPresence: overrides.fleetPresence ?? 0,
    growth: overrides.growth ?? 0,
    influence: overrides.influence ?? 0,
  };
}

export function buildInitialSectorSystemSummary(
  detail: StarSystemState,
  meta: {
    position: SectorVector2;
    visited?: boolean;
    detailCacheState?: SectorSystemSummaryRecord["detailCacheState"];
    lastDetailedSyncHours?: number;
    anomalyFlags?: string[];
  },
): SectorSystemSummaryRecord {
  const star = detail.bodies.find((body) => body.id === detail.starId);
  const resourceSummary = extractStrategicResourceSummary(detail);
  const factionPresence = extractFactionPresence(detail);
  const fleetPresence = extractFleetPresence(detail);
  const prosperity = average(detail.colonies.map((colony) => colony.prosperity));
  const instability = average(
    detail.colonies.map((colony) => clamp((colony.unrest + (1 - colony.stability)) / 2, 0, 1)),
  );
  const systemType = classifySystemType(resourceSummary, prosperity, instability);

  return {
    id: detail.id,
    seed: detail.seed,
    name: detail.name,
    position: { ...meta.position },
    starClass: star?.name.split(" ").at(-1) ?? "G",
    systemType,
    classTags: buildClassTags(detail, resourceSummary, prosperity, instability),
    resourceRichness: clamp(
      (resourceSummary.metals +
        resourceSummary.rareMaterials +
        resourceSummary.energy +
        resourceSummary.research) /
        4,
      0,
      1,
    ),
    habitability: clamp(
      average(
        detail.colonies
          .filter((colony) => colony.locationKind !== "station")
          .map((colony) => 0.45 + colony.prosperity * 0.3 + colony.stability * 0.25),
      ),
      0,
      1,
    ),
    colonized: detail.colonies.length > 0,
    totalPopulation: detail.colonies.reduce((total, colony) => total + colony.totalPopulation, 0),
    colonyCount: detail.colonies.length,
    stationCount: detail.stations.length,
    factionPresence,
    fleetPresence,
    strategicResourceSummary: resourceSummary,
    prosperity,
    instability,
    conflictState: deriveConflictState(detail),
    strategicImportanceTags: buildStrategicImportanceTags(detail, resourceSummary),
    anomalyFlags: [...(meta.anomalyFlags ?? []), ...(detail.systemModifiers.length > 0 ? ["volatile"] : [])],
    activeModifiers: extractSummaryModifiersFromDetail(detail),
    recentHeadlines: extractRecentHeadlines(detail.history, detail.name),
    tradeImportance: clamp(
      detail.tradeRoutes.reduce((total, route) => total + route.throughput, 0) / 40,
      0,
      1,
    ),
    detailCacheState: meta.detailCacheState ?? "none",
    lastDetailedSyncHours: meta.lastDetailedSyncHours ?? detail.simulationTimeHours,
    visited: meta.visited ?? false,
    historicalSummary: `${detail.name} has not yet accumulated a defining legend.`,
    knownForTags: [],
    legendIds: [],
    aftermathMarkerIds: [],
    chainIds: [],
    ruinMarkerIds: [],
    historicalEffects: createHistoricalGameplayEffects(),
    historicalHooks: [],
    salvageInterest: 0,
    relicInterest: 0,
    dangerScore: 0,
    historicalHotspotScore: 0,
    worthAttention: false,
    placesOfInterest: [],
  };
}

export function syncSectorSystemSummaryFromDetailed(
  previous: SectorSystemSummaryRecord,
  detail: StarSystemState,
): SectorSystemSummaryRecord {
  const next = buildInitialSectorSystemSummary(detail, {
    position: previous.position,
    visited: true,
    detailCacheState: previous.detailCacheState,
    lastDetailedSyncHours: detail.simulationTimeHours,
    anomalyFlags: previous.anomalyFlags,
  });
  const elapsedHours = Math.max(
    Math.floor(detail.simulationTimeHours - previous.lastDetailedSyncHours),
    0,
  );
  const activeModifiers = [...next.activeModifiers];

  for (const modifier of previous.activeModifiers) {
    if (!modifier.sourceId.startsWith("sector-action:")) {
      continue;
    }

    const remainingHours = modifier.remainingHours - elapsedHours;
    if (remainingHours <= 0) {
      continue;
    }

    upsertSummaryModifier(activeModifiers, {
      ...modifier,
      remainingHours,
      tags: [...modifier.tags],
      effects: createSectorSystemModifierEffects(modifier.effects),
    });
  }

  return {
    ...previous,
    ...next,
    id: previous.id,
    seed: previous.seed,
    name: previous.name,
    position: { ...previous.position },
    systemType: next.systemType,
    classTags: next.classTags,
    strategicImportanceTags: previous.strategicImportanceTags.length > 0
      ? [...previous.strategicImportanceTags]
      : next.strategicImportanceTags,
    activeModifiers: activeModifiers.slice(0, 6),
  };
}

export function applySectorSummaryToDetailedState(
  summary: SectorSystemSummaryRecord,
  detail: StarSystemState,
  currentTimeHours: number,
): StarSystemState {
  const next = structuredClone(detail) as StarSystemState;
  next.id = summary.id;
  next.name = summary.name;
  next.seed = summary.seed;
  next.simulationTimeHours = currentTimeHours;

  const totalPopulation = next.colonies.reduce((total, colony) => total + colony.totalPopulation, 0);
  const populationRatio = summary.totalPopulation / Math.max(totalPopulation, 1);
  const prosperityBias = summary.prosperity - average(next.colonies.map((colony) => colony.prosperity));
  const instabilityBias =
    summary.instability -
    average(next.colonies.map((colony) => clamp((colony.unrest + (1 - colony.stability)) / 2, 0, 1)));
  const historicalEffects = summary.historicalEffects;
  const targetFactionPopulationShares = buildFactionPopulationShares(summary);
  const detailFactionPopulationTotals = groupColonyPopulationTotals(next.colonies);

  for (const colony of next.colonies) {
    const previousColonyPopulation = Math.max(colony.totalPopulation, 1);
    const targetFactionShare = targetFactionPopulationShares.get(colony.ownerFactionId);
    const currentFactionTotal = detailFactionPopulationTotals.get(colony.ownerFactionId) ?? totalPopulation;
    const factionRatio =
      typeof targetFactionShare === "number"
        ? (summary.totalPopulation * targetFactionShare) / Math.max(currentFactionTotal, 1)
        : populationRatio;
    const nextPopulation = colony.totalPopulation * populationRatio * 0.45 + colony.totalPopulation * factionRatio * 0.55;
    colony.totalPopulation = Math.max(1_200, Math.round(nextPopulation));
    for (const group of colony.popGroups) {
      group.size = Math.max(
        50,
        Math.round(group.size * (colony.totalPopulation / previousColonyPopulation)),
      );
    }
    colony.prosperity = clamp(colony.prosperity + prosperityBias * 0.8, 0.02, 0.98);
    colony.unrest = clamp(colony.unrest + instabilityBias * 0.75, 0.02, 0.98);
    colony.stability = clamp(colony.stability - instabilityBias * 0.7, 0.02, 0.98);
    colony.prosperity = clamp(
      colony.prosperity +
        historicalEffects.prosperity * 0.08 +
        historicalEffects.researchAttraction * 0.04 +
        historicalEffects.extractionPressure * 0.03 -
        historicalEffects.danger * 0.04,
      0.02,
      0.98,
    );
    colony.unrest = clamp(
      colony.unrest +
        historicalEffects.instability * 0.08 +
        historicalEffects.unrestSensitivity * 0.08 +
        historicalEffects.piracyPressure * 0.04,
      0.02,
      0.98,
    );
    colony.stability = clamp(
      colony.stability -
        historicalEffects.instability * 0.07 -
        historicalEffects.danger * 0.04 +
        historicalEffects.memorialValue * 0.03,
      0.02,
      0.98,
    );
    colony.migrationPressure = clamp(
      colony.migrationPressure -
        historicalEffects.migrationAppeal * 0.05 +
        historicalEffects.danger * 0.03,
      0.01,
      0.98,
    );
  }

  const fleetPresenceByFaction = new Map(summary.fleetPresence.map((entry) => [entry.factionId, entry]));
  const detailFleetTotals = groupFleetTotals(next.fleets);

  for (const fleet of next.fleets) {
    const targetPresence = fleetPresenceByFaction.get(fleet.ownerFactionId);
    const currentTotal = detailFleetTotals.get(fleet.ownerFactionId) ?? 1;
    const ratio = targetPresence ? targetPresence.strength / Math.max(currentTotal, 1) : 1;
    fleet.strength = Math.max(8, Math.round(fleet.strength * ratio));
  }

  const dominantFactionId = summary.factionPresence[0]?.factionId;
  if (dominantFactionId) {
    for (const relation of next.diplomacy) {
      relation.conflictState = summary.conflictState;
      relation.tension = clamp(relation.tension + summary.instability * 0.12, 0, 1);
      relation.blockadePressure = clamp(relation.blockadePressure + Math.max(summary.tradeImportance - 0.45, 0) * 0.08, 0, 1);
    }
  }

  next.history = mergeHeadlineHistory(next.history, summary.recentHeadlines);
  return next;
}

export function ageSummaryModifiers(
  modifiers: SectorSystemModifierRecord[],
): SectorSystemModifierRecord[] {
  return modifiers
    .map((modifier) => ({
      ...modifier,
      remainingHours: modifier.remainingHours - 1,
      effects: createSectorSystemModifierEffects(modifier.effects),
    }))
    .filter((modifier) => modifier.remainingHours > 0);
}

export function aggregateSummaryModifierEffects(
  modifiers: readonly SectorSystemModifierRecord[],
): SectorSystemModifierEffects {
  const totals = createSectorSystemModifierEffects();

  for (const modifier of modifiers) {
    totals.prosperity += modifier.effects.prosperity;
    totals.instability += modifier.effects.instability;
    totals.trade += modifier.effects.trade;
    totals.fleetPresence += modifier.effects.fleetPresence;
    totals.growth += modifier.effects.growth;
    totals.influence += modifier.effects.influence;
  }

  return totals;
}

export function upsertSummaryModifier(
  modifiers: SectorSystemModifierRecord[],
  modifier: SectorSystemModifierRecord,
): void {
  const existing = modifiers.find((entry) => entry.id === modifier.id);

  if (!existing) {
    modifiers.push(structuredClone(modifier));
    return;
  }

  existing.remainingHours = Math.max(existing.remainingHours, modifier.remainingHours);
  existing.reason = modifier.reason;
  existing.tags = [...modifier.tags];
  existing.effects = createSectorSystemModifierEffects(modifier.effects);
}

function extractStrategicResourceSummary(detail: StarSystemState): SectorSystemResourceSummary {
  const colonyCount = Math.max(detail.colonies.length, 1);
  const industrialSignal =
    detail.colonies.reduce((total, colony) => total + colony.industrialOutput, 0) /
    colonyCount;
  const researchSignal =
    detail.colonies.reduce((total, colony) => total + colony.researchOutput, 0) /
    colonyCount;
  const foodSignal =
    detail.colonies.reduce((total, colony) => total + Math.max(colony.foodBalance, 0), 0) /
    colonyCount;
  const energySignal =
    detail.stations.reduce(
      (total, station) => total + Math.max(station.energyProduction - station.energyDemand, 0),
      0,
    ) / Math.max(detail.stations.length, 1);

  return {
    food: clamp(foodSignal / 3, 0, 1),
    metals: clamp(industrialSignal / 12, 0, 1),
    rareMaterials: clamp((industrialSignal * 0.5 + researchSignal * 0.3) / 12, 0, 1),
    energy: clamp(energySignal / 12, 0, 1),
    research: clamp(researchSignal / 10, 0, 1),
  };
}

function extractFactionPresence(detail: StarSystemState): SectorSystemFactionPresence[] {
  return [...detail.factions]
    .map((faction) => {
      const colonies = detail.colonies.filter((colony) => colony.ownerFactionId === faction.id);
      const fleets = detail.fleets.filter((fleet) => fleet.ownerFactionId === faction.id);
      const influence = clamp(
        colonies.reduce((total, colony) => total + colony.totalPopulation / 400_000, 0) * 0.5 +
          fleets.reduce((total, fleet) => total + fleet.strength / 120, 0) * 0.24 +
          colonies.reduce((total, colony) => total + colony.prosperity, 0) / Math.max(colonies.length, 1) * 0.2,
        0,
        1.6,
      );

      return {
        factionId: faction.id,
        influence,
        colonyCount: colonies.length,
        fleetStrength: fleets.reduce((total, fleet) => total + fleet.strength, 0),
        fleetCount: fleets.length,
      };
    })
    .sort((left, right) => right.influence - left.influence);
}

function extractFleetPresence(detail: StarSystemState): SectorSystemFleetSummary[] {
  const presence = new Map<string, SectorSystemFleetSummary>();

  for (const fleet of detail.fleets) {
    const entry = presence.get(fleet.ownerFactionId) ?? {
      factionId: fleet.ownerFactionId,
      strength: 0,
      count: 0,
    };
    entry.strength += fleet.strength;
    entry.count += 1;
    presence.set(fleet.ownerFactionId, entry);
  }

  return [...presence.values()].sort((left, right) => right.strength - left.strength);
}

function deriveConflictState(detail: StarSystemState): ConflictState {
  const strongest = detail.diplomacy.reduce<ConflictState>((current, relation) => {
    if (relation.conflictState === "openConflict") {
      return "openConflict";
    }
    if (relation.conflictState === "skirmish" && current !== "openConflict") {
      return "skirmish";
    }
    if (relation.conflictState === "standoff" && current === "peace") {
      return "standoff";
    }
    return current;
  }, "peace");

  return strongest;
}

function buildClassTags(
  detail: StarSystemState,
  resources: SectorSystemResourceSummary,
  prosperity: number,
  instability: number,
): string[] {
  const tags: string[] = [];

  if (resources.energy > 0.62) {
    tags.push("energy-rich");
  }
  if (resources.research > 0.55) {
    tags.push("research-active");
  }
  if (resources.metals > 0.55) {
    tags.push("industrial");
  }
  if (prosperity > 0.62) {
    tags.push("prosperous");
  }
  if (instability > 0.48) {
    tags.push("volatile");
  }
  if (detail.tradeRoutes.length > 1) {
    tags.push("connected");
  }

  return tags.slice(0, 4);
}

function buildStrategicImportanceTags(
  detail: StarSystemState,
  resources: SectorSystemResourceSummary,
): string[] {
  const tags: string[] = [];

  if (detail.tradeRoutes.reduce((total, route) => total + route.throughput, 0) > 18) {
    tags.push("trade spine");
  }
  if (resources.energy > 0.6) {
    tags.push("energy anchor");
  }
  if (resources.research > 0.5) {
    tags.push("research corridor");
  }
  if (detail.fleets.length >= 4) {
    tags.push("fleet focal point");
  }
  if (tags.length === 0) {
    tags.push("frontier junction");
  }

  return tags.slice(0, 3);
}

function classifySystemType(
  resources: SectorSystemResourceSummary,
  prosperity: number,
  instability: number,
): string {
  if (resources.research > 0.56) {
    return "research lattice";
  }
  if (resources.energy > 0.62) {
    return "solar bastion";
  }
  if (resources.metals > 0.6) {
    return "industrial belt";
  }
  if (instability > 0.52) {
    return "strained frontier";
  }
  if (prosperity > 0.62) {
    return "trade crescent";
  }

  return "frontier mix";
}

function extractSummaryModifiersFromDetail(
  detail: StarSystemState,
): SectorSystemModifierRecord[] {
  const modifiers: SectorSystemModifierRecord[] = [];

  for (const modifier of detail.systemModifiers) {
    modifiers.push({
      id: `summary-${modifier.id}`,
      label: modifier.label,
      reason: modifier.reason,
      sourceType: modifier.sourceType,
      sourceId: modifier.sourceId,
      remainingHours: modifier.remainingHours,
      targetKind: "sectorSystem",
      targetId: detail.id,
      stackMode: modifier.stackMode,
      tags: [...modifier.tags],
      effects: createSectorSystemModifierEffects({
        prosperity: modifier.effects.tradeThroughput * 0.3,
        instability: modifier.effects.colonyUnrest + modifier.effects.solarDisruption * 0.2,
        trade: modifier.effects.tradeThroughput,
        fleetPresence: modifier.effects.fleetReadiness + modifier.effects.battlePower,
        influence: -modifier.effects.colonyUnrest * 0.2,
      }),
    });
  }

  for (const colony of detail.colonies) {
    for (const modifier of colony.eventModifiers) {
      if (modifier.sourceType !== "power") {
        continue;
      }

      modifiers.push({
        id: `summary-${detail.id}-${modifier.id}`,
        label: modifier.label,
        reason: `${colony.name}: ${modifier.reason}`,
        sourceType: modifier.sourceType,
        sourceId: modifier.sourceId,
        remainingHours: modifier.remainingHours,
        targetKind: "sectorSystem",
        targetId: detail.id,
        stackMode: modifier.stackMode,
        tags: [...modifier.tags],
        effects: createSectorSystemModifierEffects({
          prosperity: modifier.effects.prosperity,
          instability: modifier.effects.unrest + Math.max(-modifier.effects.stability, 0),
          growth: -modifier.effects.migration * 0.12,
          influence: modifier.effects.loyalty * 0.2,
        }),
      });
    }
  }

  return modifiers.slice(0, 6);
}

function extractRecentHeadlines(history: HistoryEvent[], locationName: string): HistoryEvent[] {
  return history
    .filter((event) => event.locationName === locationName || event.locationName != null || event.locationEntityId != null)
    .sort((left, right) => right.timeHours - left.timeHours)
    .slice(0, 4)
    .map((event) => ({
      ...event,
      tags: [...event.tags],
      involvedFactionIds: [...(event.involvedFactionIds ?? [])],
      consequences: event.consequences?.map((entry) => ({ ...entry })),
    }));
}

function mergeHeadlineHistory(
  history: HistoryEvent[],
  recentHeadlines: HistoryEvent[],
): HistoryEvent[] {
  const byId = new Map(history.map((event) => [event.id, event]));

  for (const event of recentHeadlines) {
    if (!byId.has(event.id)) {
      byId.set(event.id, structuredClone(event));
    }
  }

  return [...byId.values()].sort((left, right) => right.timeHours - left.timeHours).slice(0, 180);
}

function groupFleetTotals(fleets: FleetRecord[]): Map<string, number> {
  const totals = new Map<string, number>();

  for (const fleet of fleets) {
    totals.set(fleet.ownerFactionId, (totals.get(fleet.ownerFactionId) ?? 0) + fleet.strength);
  }

  return totals;
}

function groupColonyPopulationTotals(colonies: ColonyRecord[]): Map<string, number> {
  const totals = new Map<string, number>();

  for (const colony of colonies) {
    totals.set(
      colony.ownerFactionId,
      (totals.get(colony.ownerFactionId) ?? 0) + colony.totalPopulation,
    );
  }

  return totals;
}

function buildFactionPopulationShares(
  summary: SectorSystemSummaryRecord,
): Map<string, number> {
  const shares = new Map<string, number>();
  const totalInfluence = summary.factionPresence.reduce(
    (total, presence) => total + Math.max(presence.influence, 0.01),
    0,
  );

  if (totalInfluence <= 0) {
    return shares;
  }

  for (const presence of summary.factionPresence) {
    shares.set(presence.factionId, Math.max(presence.influence, 0.01) / totalInfluence);
  }

  return shares;
}

function average(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }

  return values.reduce((total, value) => total + value, 0) / values.length;
}
