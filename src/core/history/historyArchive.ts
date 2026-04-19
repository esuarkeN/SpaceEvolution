import type { SectorUniverseState } from "../gen/sectorTypes";
import type { StarSystemState } from "../gen/systemTypes";
import type {
  AftermathMarkerClass,
  AftermathMarkerRecord,
  HistoricalContextSummary,
  HistoricalGameplayEffects,
  HistoricalGameplayHookRecord,
  HistoricalPointOfInterestRecord,
  HistoricalSummaryRecord,
  HistoryArchiveEntry,
  HistoryArchiveTier,
  HistoryChainRecord,
  HistoryChainStatus,
  HistoryChainType,
  HistoryEvent,
  HistoryImportanceBand,
  HistoryScope,
  LegendRecord,
  RuinCategory,
  SectorChronicleRecord,
} from "./historyTypes";
import {
  addHistoricalGameplayEffects,
  computeHistoricalHotspotScore,
  createHistoricalGameplayEffects,
  isHistoricallyWorthAttention,
  summarizeHistoricalEffectLabels,
  sumHistoricalGameplayEffects,
} from "./historyGameplay";

const ARCHIVE_IMPORTANCE_THRESHOLD = 2.25;
const LEGEND_IMPORTANCE_THRESHOLD = 7.5;
const ARCHIVE_LIMIT = 320;
const RECENT_ARCHIVE_RETENTION = 90;

interface EventCandidate {
  event: HistoryEvent;
  systemId?: string;
}

interface ResolvedScope {
  scope: HistoryScope;
  scopeId: string;
  scopeLabel: string;
  systemId?: string;
  involvedEntityIds: string[];
}

export function hydrateHistoryArchiveEntry(
  entry: HistoryArchiveEntry,
): HistoryArchiveEntry {
  const importanceScore = entry.importanceScore ?? entry.importance ?? 0;
  const chainId = entry.relatedChainId ?? entry.chainId;
  const legendEligible = entry.legendEligible ?? entry.eligibleForLegend ?? false;
  const aftermathEligible = entry.aftermathEligible ?? entry.causedPersistentMarker ?? false;

  return {
    ...entry,
    sourceEventKey:
      entry.sourceEventKey ??
      `${entry.sourceEventId}::${entry.timestampHours}::${entry.scopeId}`,
    involvedEntityIds: [...(entry.involvedEntityIds ?? [])],
    involvedFactionIds: [...(entry.involvedFactionIds ?? [])],
    tags: [...(entry.tags ?? [])],
    consequences: entry.consequences?.map((consequence) => ({ ...consequence })),
    importance: importanceScore,
    importanceScore,
    archiveTier:
      entry.archiveTier ??
      deriveArchiveTier(importanceScore, {
        eligibleForLegend: legendEligible,
        causedPersistentMarker: aftermathEligible,
      }),
    eligibleForLegend: legendEligible,
    legendEligible,
    causedPersistentMarker: aftermathEligible,
    aftermathEligible,
    chainId,
    relatedChainId: chainId,
  };
}

export function hydrateHistoryChainRecord(
  chain: HistoryChainRecord,
): HistoryChainRecord {
  const importanceScore = chain.importanceScore ?? chain.importance ?? 0;
  const currentStatus = chain.currentStatus ?? chain.status ?? "ongoing";

  return {
    ...chain,
    relatedEntryIds: [...(chain.relatedEntryIds ?? [])],
    involvedFactionIds: [...(chain.involvedFactionIds ?? [])],
    shortSummary: chain.shortSummary ?? chain.title,
    primaryLocationId: chain.primaryLocationId ?? chain.mainScopeId,
    sectorId: chain.sectorId,
    status: currentStatus,
    currentStatus,
    importance: importanceScore,
    importanceScore,
    archiveTier: chain.archiveTier ?? (chain.legendId ? "legend" : "chain"),
  };
}

export function hydrateLegendRecord(legend: LegendRecord): LegendRecord {
  const importanceScore = legend.importanceScore ?? legend.importance ?? 0;

  return {
    ...legend,
    involvedFactionIds: [...(legend.involvedFactionIds ?? [])],
    involvedEntityIds: [...(legend.involvedEntityIds ?? [])],
    tags: [...(legend.tags ?? [])],
    resultingMarkerIds: [...(legend.resultingMarkerIds ?? [])],
    chainSummary: legend.chainSummary ?? legend.shortSummary,
    importance: importanceScore,
    importanceScore,
    locationScope: legend.locationScope ?? legend.scope,
    locationId: legend.locationId ?? legend.scopeId,
    locationLabel: legend.locationLabel ?? legend.scopeLabel,
    producedVisibleScarOrRuin:
      legend.producedVisibleScarOrRuin ?? (legend.resultingMarkerIds?.length ?? 0) > 0,
    legacyEffects: createHistoricalGameplayEffects(legend.legacyEffects ?? {}),
  };
}

export function hydrateAftermathMarkerRecord(
  marker: AftermathMarkerRecord,
): AftermathMarkerRecord {
  return {
    ...marker,
    tags: [...(marker.tags ?? [])],
    aftermathClass: marker.aftermathClass ?? deriveAftermathClass(marker.type),
    ruinCategory: marker.ruinCategory,
    visualizedDirectly: marker.visualizedDirectly ?? marker.visualized ?? true,
    inspectorOnly: marker.inspectorOnly ?? !marker.visualized,
    causeChainId: marker.causeChainId ?? marker.relatedChainId,
    gameplayEffects: createHistoricalGameplayEffects(marker.gameplayEffects ?? {}),
  };
}

export function scoreHistoryEvent(event: HistoryEvent): number {
  const severityScore =
    event.severity === "major" ? 5 : event.severity === "warning" ? 3 : 1;
  const tagSet = new Set(event.tags);
  let score = severityScore;

  if (tagSet.has("battle")) {
    score += 2.8;
  }
  if (tagSet.has("war") || tagSet.has("conflict")) {
    score += 2.4;
  }
  if (tagSet.has("revolt") || tagSet.has("separatism") || tagSet.has("unrest")) {
    score += 1.8;
  }
  if (tagSet.has("orbit") || tagSet.has("solarFlare") || tagSet.has("power")) {
    score += 2.1;
  }
  if (tagSet.has("blockade") || tagSet.has("scarcity") || tagSet.has("shortage")) {
    score += 1.4;
  }
  if (tagSet.has("renaissance") || tagSet.has("research")) {
    score += 1.2;
  }
  if (tagSet.has("victory") || tagSet.has("pyrrhic") || tagSet.has("collapse")) {
    score += 2.1;
  }

  score += Math.min((event.involvedFactionIds?.length ?? 0) * 0.55, 1.65);
  score += Math.min((event.consequences?.length ?? 0) * 0.32, 1.6);

  if (event.sourceType === "power") {
    score += 1.35;
  }
  if (event.locationName) {
    score += 0.2;
  }
  if (event.cause) {
    score += 0.15;
  }

  return Number(score.toFixed(2));
}

export function getHistoryImportanceBand(importance: number): HistoryImportanceBand {
  if (importance >= LEGEND_IMPORTANCE_THRESHOLD) {
    return "legendary";
  }

  if (importance >= ARCHIVE_IMPORTANCE_THRESHOLD) {
    return "notable";
  }

  return "background";
}

function deriveArchiveTier(
  importance: number,
  hints?: {
    eligibleForLegend?: boolean;
    causedPersistentMarker?: boolean;
  },
): HistoryArchiveTier {
  if (
    importance >= LEGEND_IMPORTANCE_THRESHOLD ||
    hints?.eligibleForLegend ||
    hints?.causedPersistentMarker
  ) {
    return importance >= LEGEND_IMPORTANCE_THRESHOLD ? "legend" : "chain";
  }

  return importance >= ARCHIVE_IMPORTANCE_THRESHOLD + 1.8 ? "chain" : "archive";
}

export function formatHistoryImportanceLabel(importance: number): string {
  switch (getHistoryImportanceBand(importance)) {
    case "legendary":
      return "Legendary";
    case "notable":
      return "Notable";
    default:
      return "Background";
  }
}

export function formatHistoryScopeLabel(scope: HistoryScope): string {
  switch (scope) {
    case "colony":
      return "Colony";
    case "station":
      return "Station";
    case "battle":
      return "Battle";
    case "system":
      return "System";
    case "sector":
      return "Sector";
    case "faction":
      return "Faction";
    case "save-global":
      return "Save Chronicle";
    default:
      return "Global";
  }
}

export function formatHistoryStatusLabel(status: HistoryChainStatus): string {
  switch (status) {
    case "ongoing":
      return "Ongoing";
    case "resolved":
      return "Resolved";
    default:
      return "Legacy";
  }
}

function deriveLegendGameplayEffects(
  chain: HistoryChainRecord,
  entries: HistoryArchiveEntry[],
): HistoricalGameplayEffects {
  const tagSet = new Set(entries.flatMap((entry) => entry.tags));
  let effects = createHistoricalGameplayEffects({
    memorialValue: 0.03,
  });

  switch (chain.chainType) {
    case "battle":
      effects = addHistoricalGameplayEffects(effects, {
        militarization: 0.14,
        salvageInterest: 0.12,
        danger: 0.08,
        memorialValue: 0.05,
      });
      break;
    case "war":
      effects = addHistoricalGameplayEffects(effects, {
        militarization: 0.1,
        trade: -0.04,
        danger: 0.08,
      });
      break;
    case "revolt":
      effects = addHistoricalGameplayEffects(effects, {
        instability: 0.05,
        unrestSensitivity: 0.12,
        migrationAppeal: -0.04,
      });
      break;
    case "scarcity":
      effects = addHistoricalGameplayEffects(effects, {
        growth: -0.06,
        instability: 0.08,
        migrationAppeal: -0.04,
      });
      break;
    case "resourceRush":
      effects = addHistoricalGameplayEffects(effects, {
        extractionPressure: 0.14,
        prosperity: 0.04,
        salvageInterest: 0.05,
      });
      break;
    case "research":
      effects = addHistoricalGameplayEffects(effects, {
        researchAttraction: 0.18,
        prosperity: 0.05,
        relicInterest: 0.08,
      });
      break;
    case "orbit":
      effects = addHistoricalGameplayEffects(effects, {
        danger: 0.16,
        trade: -0.06,
        migrationAppeal: -0.06,
      });
      break;
    case "flare":
      effects = addHistoricalGameplayEffects(effects, {
        instability: 0.06,
        trade: -0.04,
        memorialValue: 0.04,
      });
      break;
    case "migration":
      effects = addHistoricalGameplayEffects(effects, {
        migrationAppeal: 0.12,
        trade: 0.04,
        growth: 0.04,
      });
      break;
    default:
      effects = addHistoricalGameplayEffects(effects, {
        trade: 0.02,
      });
      break;
  }

  if (tagSet.has("power")) {
    effects = addHistoricalGameplayEffects(effects, {
      relicInterest: 0.04,
      memorialValue: 0.04,
    });
  }
  if (tagSet.has("pyrrhic")) {
    effects = addHistoricalGameplayEffects(effects, {
      salvageInterest: 0.08,
      danger: 0.06,
    });
  }
  if (tagSet.has("black-market")) {
    effects = addHistoricalGameplayEffects(effects, {
      piracyPressure: 0.08,
      trade: 0.02,
    });
  }

  return effects;
}

function deriveMarkerGameplayEffects(
  type: AftermathMarkerRecord["type"],
): HistoricalGameplayEffects {
  switch (type) {
    case "wreckField":
      return createHistoricalGameplayEffects({
        salvageInterest: 0.34,
        danger: 0.18,
        piracyPressure: 0.12,
        militarization: 0.08,
        memorialValue: 0.06,
      });
    case "ruinSite":
      return createHistoricalGameplayEffects({
        salvageInterest: 0.28,
        relicInterest: 0.12,
        instability: 0.06,
        growth: -0.04,
        extractionPressure: 0.08,
      });
    case "scarredColony":
      return createHistoricalGameplayEffects({
        instability: 0.08,
        unrestSensitivity: 0.12,
        migrationAppeal: -0.05,
        memorialValue: 0.04,
      });
    case "memorial":
      return createHistoricalGameplayEffects({
        memorialValue: 0.14,
        prosperity: 0.02,
        migrationAppeal: 0.02,
      });
    case "shatteredOrbit":
      return createHistoricalGameplayEffects({
        danger: 0.24,
        trade: -0.08,
        growth: -0.06,
        instability: 0.05,
      });
    case "unstableSystem":
      return createHistoricalGameplayEffects({
        danger: 0.16,
        instability: 0.08,
        trade: -0.04,
        memorialValue: 0.06,
      });
    case "blackMarketStronghold":
      return createHistoricalGameplayEffects({
        prosperity: 0.05,
        instability: 0.08,
        trade: 0.04,
        piracyPressure: 0.16,
        salvageInterest: 0.06,
      });
    case "historicBlockade":
      return createHistoricalGameplayEffects({
        trade: -0.1,
        danger: 0.12,
        militarization: 0.08,
        instability: 0.04,
      });
    case "goldenAgeSite":
      return createHistoricalGameplayEffects({
        prosperity: 0.06,
        researchAttraction: 0.16,
        relicInterest: 0.05,
        migrationAppeal: 0.04,
      });
    default:
      return createHistoricalGameplayEffects();
  }
}

function buildHistoricalHookRecord(
  source:
    | { sourceKind: "legend"; sourceId: string; sourceLabel: string; tags: string[]; effects: HistoricalGameplayEffects; summary: string }
    | { sourceKind: "marker"; sourceId: string; sourceLabel: string; tags: string[]; effects: HistoricalGameplayEffects; summary: string },
): HistoricalGameplayHookRecord {
  return {
    hookId: `hook-${source.sourceKind}-${source.sourceId}`,
    label: source.sourceLabel,
    summary: source.summary,
    sourceKind: source.sourceKind,
    sourceId: source.sourceId,
    sourceLabel: source.sourceLabel,
    effects: createHistoricalGameplayEffects(source.effects),
    tags: [...source.tags],
  };
}

function buildHistoricalHooks(
  legends: LegendRecord[],
  markers: AftermathMarkerRecord[],
): HistoricalGameplayHookRecord[] {
  const hooks = [
    ...legends.map((legend) =>
      buildHistoricalHookRecord({
        sourceKind: "legend",
        sourceId: legend.legendId,
        sourceLabel: legend.generatedName,
        tags: legend.tags,
        effects: legend.legacyEffects,
        summary: legend.shortSummary,
      }),
    ),
    ...markers.map((marker) =>
      buildHistoricalHookRecord({
        sourceKind: "marker",
        sourceId: marker.markerId,
        sourceLabel: marker.type.replace(/([A-Z])/g, " $1").trim(),
        tags: marker.tags,
        effects: marker.gameplayEffects,
        summary: marker.gameplayRelevance ?? marker.description,
      }),
    ),
  ];

  return hooks
    .sort(
      (left, right) =>
        computeHistoricalHotspotScore(right.effects, 1) -
          computeHistoricalHotspotScore(left.effects, 1) ||
        left.label.localeCompare(right.label),
    )
    .slice(0, 6);
}

function buildHistoricalPointsOfInterest(state: SectorUniverseState): HistoricalPointOfInterestRecord[] {
  const points: HistoricalPointOfInterestRecord[] = [];

  for (const summary of state.systems) {
    if (!summary.worthAttention && summary.legendIds.length === 0 && summary.ruinMarkerIds.length === 0) {
      continue;
    }

    const tags = uniqueIds([
      ...summary.knownForTags,
      ...summarizeHistoricalEffectLabels(summary.historicalEffects),
    ]).slice(0, 5);
    const category: HistoricalPointOfInterestRecord["category"] =
      summary.salvageInterest >= 0.24
        ? "salvageProspect"
        : summary.relicInterest >= 0.16
          ? "relicSite"
          : summary.legendIds.length > 0 && summary.knownForTags.includes("battle")
            ? "historicBattlefield"
            : summary.legendIds.length > 0
              ? "legendarySystem"
              : summary.ruinMarkerIds.length > 0
                ? "scarredSystem"
                : summary.dangerScore >= 0.18
                  ? "volatileHeritage"
                  : "miracleSite";
    const label =
      summary.legendIds.length > 0
        ? `${summary.name} legend zone`
        : summary.ruinMarkerIds.length > 0
          ? `${summary.name} scar field`
          : `${summary.name} historic site`;
    const summaryText =
      summary.salvageInterest >= 0.24
        ? `${summary.name} is one of the sector's richest historical salvage prospects.`
        : summary.relicInterest >= 0.16
          ? `${summary.name} carries enough mythic residue to attract relic hunters and observers.`
          : `${summary.name} stands out as a historically weighty system worth attention.`;

    points.push({
      pointId: `poi-${summary.id}-${category}`,
      systemId: summary.id,
      systemName: summary.name,
      category,
      label,
      summary: summaryText,
      score: Number(summary.historicalHotspotScore.toFixed(2)),
      tags,
    });
  }

  return points
    .sort((left, right) => right.score - left.score || left.systemName.localeCompare(right.systemName))
    .slice(0, 8);
}

export function getHistoricalContextForLocation(
  state: SectorUniverseState,
  locationId: string,
  systemId?: string,
): HistoricalContextSummary {
  const treatAsSystemScope = systemId != null && locationId === systemId;
  const legends = uniqueById(
    getLegendsForLocation(state, locationId, systemId, 4),
    "legendId",
  );
  const markers = uniqueById(
    getMarkersForLocation(state, locationId, systemId, 5),
    "markerId",
  );
  const chains = uniqueById(
    treatAsSystemScope
      ? getHistoryChainsForSystem(state, systemId, 4)
      : getHistoryChainsForLocation(state, locationId, systemId, 4),
    "chainId",
  );
  const entries = uniqueById(
    treatAsSystemScope
      ? getArchiveEntriesForSystem(state, systemId, 5)
      : getArchiveEntriesForLocation(state, locationId, 5, systemId),
    "historyEntryId",
  );
  const focusLabel = deriveHistoryFocusLabel(state, locationId, systemId, legends, markers, entries);
  const knownForTags = buildKnownForTags(
    legends.flatMap((legend) => legend.tags),
    chains.flatMap((chain) =>
      chain.title
        .toLowerCase()
        .split(/\s+/)
        .filter((value) => value.length > 3),
    ),
    markers.flatMap((marker) => marker.tags),
    entries.flatMap((entry) => entry.tags),
  );
  const importanceBand = getHistoryImportanceBand(
    Math.max(
      legends[0]?.importance ?? 0,
      chains[0]?.importance ?? 0,
      markers.length > 0 ? ARCHIVE_IMPORTANCE_THRESHOLD : 0,
      entries[0]?.importance ?? 0,
    ),
  );
  const ruinLabels = markers
    .filter((marker) => marker.aftermathClass === "ruin")
    .slice(0, 3)
    .map((marker) => marker.description);
  const historicalHooks = buildHistoricalHooks(legends, markers);
  const historicalEffects = sumHistoricalGameplayEffects(historicalHooks);
  const salvageInterest = Number(historicalEffects.salvageInterest.toFixed(2));
  const relicInterest = Number(historicalEffects.relicInterest.toFixed(2));
  const dangerScore = Number(historicalEffects.danger.toFixed(2));
  const hotspotScore = Number(
    computeHistoricalHotspotScore(historicalEffects, historicalHooks.length).toFixed(2),
  );

  return {
    summary: buildHistoricalContextSummary(
      focusLabel,
      legends,
      chains,
      markers,
      entries,
      knownForTags,
    ),
    identitySummary: buildHistoricalIdentitySummary(focusLabel, legends, chains, markers, ruinLabels),
    importanceBand,
    knownForTags: uniqueIds([
      ...knownForTags,
      ...summarizeHistoricalEffectLabels(historicalEffects),
    ]),
    legendIds: legends.map((legend) => legend.legendId),
    markerIds: markers.map((marker) => marker.markerId),
    chainIds: chains.map((chain) => chain.chainId),
    ruinMarkerIds: markers
      .filter((marker) => marker.aftermathClass === "ruin")
      .map((marker) => marker.markerId),
    salvageInterest,
    relicInterest,
    dangerScore,
    hotspotScore,
    historicalHooks,
    recentEntryTitles: entries.slice(0, 3).map((entry) => entry.title),
    markerLabels: markers.slice(0, 3).map((marker) => marker.description),
    ruinLabels,
    legendNames: legends.slice(0, 3).map((legend) => legend.generatedName),
    chainTitles: chains.slice(0, 3).map((chain) => chain.title),
    focusLabel,
  };
}

export function processUniverseHistory(state: SectorUniverseState): void {
  state.historyArchive = (state.historyArchive ?? []).map(hydrateHistoryArchiveEntry);
  state.historyChains = (state.historyChains ?? []).map(hydrateHistoryChainRecord);
  state.legends = (state.legends ?? []).map(hydrateLegendRecord);
  state.aftermathMarkers = (state.aftermathMarkers ?? []).map(hydrateAftermathMarkerRecord);

  const archivedEventIds = new Set(
    state.historyArchive.map((entry) => entry.sourceEventKey ?? entry.sourceEventId),
  );
  const candidates = collectHistoryCandidates(state).sort(
    (left, right) =>
      left.event.timeHours - right.event.timeHours ||
      buildHistoryEventSourceKey(left.event, left.systemId).localeCompare(
        buildHistoryEventSourceKey(right.event, right.systemId),
      ),
  );

  for (const candidate of candidates) {
    const sourceEventKey = buildHistoryEventSourceKey(candidate.event, candidate.systemId);

    if (archivedEventIds.has(sourceEventKey)) {
      continue;
    }

    const importance = scoreHistoryEvent(candidate.event);
    if (!shouldArchiveEvent(candidate.event, importance)) {
      continue;
    }

    const scope = resolveEventScope(state, candidate);
    const chain = upsertHistoryChain(state, candidate.event, scope, importance);
    const entry = createArchiveEntry(
      candidate.event,
      scope,
      importance,
      chain.chainId,
      sourceEventKey,
    );
    state.historyArchive.unshift(entry);
    chain.relatedEntryIds = uniqueIds([...chain.relatedEntryIds, entry.historyEntryId]);
    chain.latestUpdateHours = Math.max(chain.latestUpdateHours, entry.timestampHours);
    chain.importance = Number((chain.importance + importance).toFixed(2));
    chain.importanceScore = chain.importance;
    chain.status = deriveChainStatus(state, chain, entry.status);
    chain.currentStatus = chain.status;
    chain.shortSummary = summarizeChain(chain, state.historyArchive);
    chain.archiveTier =
      chain.status === "legacy" || chain.importance >= LEGEND_IMPORTANCE_THRESHOLD
        ? "legend"
        : "chain";
    archivedEventIds.add(sourceEventKey);

    const legend = maybePromoteLegend(state, chain);
    if (shouldCreateAftermath(entry, legend)) {
      const marker = upsertAftermathMarker(state, chain, entry, legend);
      if (marker && legend && !legend.resultingMarkerIds.includes(marker.markerId)) {
        legend.resultingMarkerIds.push(marker.markerId);
        legend.producedVisibleScarOrRuin = true;
      }
    }
  }

  updateExistingChainStatuses(state);
  pruneHistoryArchive(state);
  refreshHistoricalSummaries(state);
}

export function getSystemHistorySummary(
  state: SectorUniverseState,
  systemId: string,
): HistoricalSummaryRecord {
  const summary = state.systems.find((entry) => entry.id === systemId);
  const context = getHistoricalContextForLocation(state, systemId, systemId);
  const recentEntryTitle = context.recentEntryTitles[0];
  const primaryLegend = context.legendNames[0];
  const primaryMarker = context.markerLabels[0];
  const primaryChain = context.chainTitles[0];
  const summaryText = primaryLegend
    ? `${summary?.name ?? "This system"} is remembered for ${primaryLegend.toLowerCase()}${primaryMarker ? `, while ${primaryMarker.toLowerCase()}` : ""}.`
    : primaryMarker
      ? `${summary?.name ?? "This system"} still carries the weight of ${primaryMarker.toLowerCase()}.`
      : primaryChain
        ? `${summary?.name ?? "This system"} is currently best understood through the arc known as ${primaryChain.toLowerCase()}.`
      : recentEntryTitle
        ? `${summary?.name ?? "This system"} recently saw ${recentEntryTitle.toLowerCase()} and is still building its history.`
        : `${summary?.name ?? "This system"} has not yet accumulated a defining legend.`;

  return {
    summary: summaryText,
    identitySummary: context.identitySummary,
    knownForTags: context.knownForTags,
    legendIds: context.legendIds,
    markerIds: context.markerIds,
    chainIds: context.chainIds,
    ruinMarkerIds: context.ruinMarkerIds,
    salvageInterest: context.salvageInterest,
    relicInterest: context.relicInterest,
    dangerScore: context.dangerScore,
    hotspotScore: context.hotspotScore,
    historicalHooks: context.historicalHooks,
  };
}

export function getSectorChronicle(state: SectorUniverseState): SectorChronicleRecord {
  const risingFactionIds = [...state.factions]
    .sort((left, right) => right.averageProsperity - left.averageProsperity)
    .slice(0, 2)
    .map((faction) => faction.id);
  const decliningFactionIds = [...state.factions]
    .sort((left, right) => left.averageStability - right.averageStability)
    .slice(0, 2)
    .map((faction) => faction.id);
  const unstableSystemIds = [...state.systems]
    .sort((left, right) => right.instability - left.instability)
    .slice(0, 3)
    .map((summary) => summary.id);
  const topLegends = [...state.legends]
    .sort((left, right) => right.importance - left.importance)
    .slice(0, 3);
  const topChains = [...state.historyChains]
    .sort((left, right) => right.importance - left.importance)
    .slice(0, 4);
  const topMarkers = [...state.aftermathMarkers]
    .sort((left, right) => right.createdAtHours - left.createdAtHours)
    .slice(0, 4);
  const ruinMarkerIds = topMarkers
    .filter((marker) => marker.aftermathClass === "ruin")
    .map((marker) => marker.markerId);
  const historicalHooks = buildHistoricalHooks(topLegends, topMarkers);
  const historicalEffects = sumHistoricalGameplayEffects(historicalHooks);
  const pointsOfInterest = buildHistoricalPointsOfInterest(state);
  const knownForTags = buildKnownForTags(
    topLegends.flatMap((legend) => legend.tags),
    topChains.flatMap((chain) =>
      chain.title
        .toLowerCase()
        .split(/\s+/)
        .filter((value) => value.length > 3),
    ),
    topMarkers.flatMap((marker) => marker.tags),
    state.historyArchive.slice(0, 24).flatMap((entry) => entry.tags),
  );

  const primaryLegend = topLegends[0];
  const primaryMarker = topMarkers[0];

  return {
    summary: primaryLegend
      ? `${state.name} is currently defined by ${primaryLegend.generatedName.toLowerCase()}${primaryMarker ? `, while ${primaryMarker.description.toLowerCase()}` : ""}.`
      : primaryMarker
        ? `${state.name} still carries ${primaryMarker.description.toLowerCase()} across its frontier systems.`
        : topChains[0]
          ? `${state.name} is presently being shaped by ${topChains[0]!.title.toLowerCase()} across multiple systems.`
        : `${state.name} is still writing its first major myths.`,
    identitySummary: primaryLegend
      ? `${state.name} is remembered foremost for ${primaryLegend.generatedName}.`
      : topChains[0]
        ? `${state.name} is currently shaped most by ${topChains[0]!.shortSummary.toLowerCase()}`
        : `${state.name} is still searching for a defining chronicle.`,
    knownForTags: uniqueIds([
      ...knownForTags,
      ...summarizeHistoricalEffectLabels(historicalEffects),
    ]),
    legendIds: topLegends.map((legend) => legend.legendId),
    markerIds: topMarkers.map((marker) => marker.markerId),
    chainIds: topChains.map((chain) => chain.chainId),
    ruinMarkerIds,
    salvageInterest: Number(historicalEffects.salvageInterest.toFixed(2)),
    relicInterest: Number(historicalEffects.relicInterest.toFixed(2)),
    dangerScore: Number(historicalEffects.danger.toFixed(2)),
    hotspotScore: Number(
      computeHistoricalHotspotScore(historicalEffects, historicalHooks.length).toFixed(2),
    ),
    historicalHooks,
    unstableSystemIds,
    risingFactionIds,
    decliningFactionIds,
    pointsOfInterest,
  };
}

export function getArchiveEntriesForSystem(
  state: SectorUniverseState,
  systemId: string,
  limit = 8,
): HistoryArchiveEntry[] {
  return state.historyArchive
    .filter((entry) => entry.systemId === systemId || entry.scopeId === systemId)
    .sort((left, right) => right.timestampHours - left.timestampHours)
    .slice(0, limit);
}

export function getHistoryChainsForSystem(
  state: SectorUniverseState,
  systemId: string,
  limit = 6,
): HistoryChainRecord[] {
  return state.historyChains
    .filter((chain) => chain.systemId === systemId)
    .sort(
      (left, right) =>
        right.importance - left.importance ||
        right.latestUpdateHours - left.latestUpdateHours,
    )
    .slice(0, limit);
}

export function getArchiveEntriesForLocation(
  state: SectorUniverseState,
  locationId: string,
  limit = 6,
  systemId?: string,
): HistoryArchiveEntry[] {
  return state.historyArchive
    .filter(
      (entry) =>
        (entry.scopeId === locationId || entry.involvedEntityIds.includes(locationId)) &&
        (systemId == null || entry.systemId == null || entry.systemId === systemId),
    )
    .sort((left, right) => right.timestampHours - left.timestampHours)
    .slice(0, limit);
}

export function getHistoryChainsForLocation(
  state: SectorUniverseState,
  locationId: string,
  systemId?: string,
  limit = 4,
): HistoryChainRecord[] {
  return state.historyChains
    .filter(
      (chain) =>
        (chain.mainScopeId === locationId || chain.primaryLocationId === locationId) &&
        (systemId == null || chain.systemId == null || chain.systemId === systemId),
    )
    .sort(
      (left, right) =>
        right.importance - left.importance ||
        right.latestUpdateHours - left.latestUpdateHours,
    )
    .slice(0, limit);
}

export function getLegendsForLocation(
  state: SectorUniverseState,
  locationId: string,
  systemId?: string,
  limit = 4,
): LegendRecord[] {
  const treatAsSystemScope = systemId != null && locationId === systemId;

  return state.legends
    .filter(
      (legend) =>
        legend.scopeId === locationId ||
        legend.locationId === locationId ||
        legend.involvedEntityIds.includes(locationId) ||
        (treatAsSystemScope && legend.systemId === systemId),
    )
    .sort((left, right) => right.importance - left.importance)
    .slice(0, limit);
}

export function getMarkersForLocation(
  state: SectorUniverseState,
  locationId: string,
  systemId?: string,
  limit = 6,
): AftermathMarkerRecord[] {
  const treatAsSystemScope = systemId != null && locationId === systemId;

  return state.aftermathMarkers
    .filter(
      (marker) =>
        marker.locationId === locationId || (treatAsSystemScope && marker.systemId === systemId),
    )
    .sort((left, right) => right.createdAtHours - left.createdAtHours)
    .slice(0, limit);
}

function uniqueIds(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function slugHistoryToken(value: string | undefined): string {
  const normalized = (value ?? "unknown")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return normalized || "unknown";
}

function buildHistoryEventSourceKey(
  event: HistoryEvent,
  systemId?: string,
): string {
  return [
    event.sourceType ?? "simulation",
    event.sourceId ?? "no-source",
    event.id,
    event.timeHours.toFixed(2),
    event.locationEntityId ?? slugHistoryToken(event.locationName),
    systemId ?? "no-system",
    slugHistoryToken(event.title),
  ].join("::");
}

function collectHistoryCandidates(state: SectorUniverseState): EventCandidate[] {
  const byId = new Map<string, EventCandidate>();
  const push = (event: HistoryEvent, systemId?: string) => {
    const resolvedSystemId = systemId ?? resolveSystemIdFromEvent(state, event);
    const identityKey = buildHistoryEventSourceKey(event, resolvedSystemId);
    const existing = byId.get(identityKey);
    if (!existing || (!existing.systemId && resolvedSystemId)) {
      byId.set(identityKey, {
        event: hydrateEvent(event),
        systemId: resolvedSystemId,
      });
    }
  };

  for (const event of state.history) {
    const matchingSummary = state.systems.find(
      (summary) => summary.id === event.locationEntityId || summary.name === event.locationName,
    );
    push(event, matchingSummary?.id);
  }

  for (const summary of state.systems) {
    for (const event of summary.recentHeadlines) {
      push(event, summary.id);
    }
  }

  if (state.activeSystemState) {
    for (const event of state.activeSystemState.history) {
      push(event, state.activeSystemState.id);
    }
  }

  for (const cached of state.cachedDetailedSystems) {
    for (const event of cached.state.history) {
      push(event, cached.systemId);
    }
  }

  return [...byId.values()];
}

function hydrateEvent(event: HistoryEvent): HistoryEvent {
  return {
    ...event,
    tags: [...event.tags],
    involvedFactionIds: [...(event.involvedFactionIds ?? [])],
    consequences: event.consequences?.map((consequence) => ({ ...consequence })),
  };
}

function shouldArchiveEvent(event: HistoryEvent, importance: number): boolean {
  if (importance >= ARCHIVE_IMPORTANCE_THRESHOLD) {
    return true;
  }

  return (
    event.severity === "major" ||
    event.sourceType === "power" ||
    event.tags.some((tag) =>
      [
        "battle",
        "war",
        "conflict",
        "orbit",
        "solarFlare",
        "blockade",
        "revolt",
        "renaissance",
      ].includes(tag),
    )
  );
}

function resolveEventScope(
  state: SectorUniverseState,
  candidate: EventCandidate,
): ResolvedScope {
  const systemId = candidate.systemId ?? resolveSystemIdFromEvent(state, candidate.event);
  const locationEntityId = candidate.event.locationEntityId;
  const detail = systemId ? getDetailedSystemById(state, systemId) : undefined;

  if (detail && locationEntityId) {
    const colony = detail.colonies.find(
      (entry) => entry.locationEntityId === locationEntityId,
    );
    if (colony) {
      return {
        scope: "colony",
        scopeId: colony.id,
        scopeLabel: colony.name,
        systemId,
        involvedEntityIds: [locationEntityId],
      };
    }

    const station = detail.stations.find((entry) => entry.id === locationEntityId);
    if (station) {
      return {
        scope: "station",
        scopeId: station.id,
        scopeLabel: station.name,
        systemId,
        involvedEntityIds: [station.id],
      };
    }

    const battle = detail.battles.find(
      (entry) =>
        entry.locationEntityId === locationEntityId ||
        entry.id === locationEntityId ||
        entry.locationName === candidate.event.locationName,
    );
    if (battle) {
      return {
        scope: "battle",
        scopeId: battle.id,
        scopeLabel: battle.locationName,
        systemId,
        involvedEntityIds: [battle.id, battle.locationEntityId],
      };
    }
  }

  if (systemId) {
    const summary = state.systems.find((entry) => entry.id === systemId);
    return {
      scope: "system",
      scopeId: systemId,
      scopeLabel: summary?.name ?? candidate.event.locationName ?? systemId,
      systemId,
      involvedEntityIds: locationEntityId ? [locationEntityId] : [],
    };
  }

  if ((candidate.event.involvedFactionIds?.length ?? 0) === 1) {
    const factionId = candidate.event.involvedFactionIds![0]!;
    const faction = state.factions.find((entry) => entry.id === factionId);
    return {
      scope: "faction",
      scopeId: factionId,
      scopeLabel: faction?.name ?? factionId,
      involvedEntityIds: locationEntityId ? [locationEntityId] : [],
    };
  }

  return {
    scope: "save-global",
    scopeId: state.sectorId,
    scopeLabel: state.name,
    involvedEntityIds: locationEntityId ? [locationEntityId] : [],
  };
}

function resolveSystemIdFromEvent(
  state: SectorUniverseState,
  event: HistoryEvent,
): string | undefined {
  if (!event.locationEntityId && !event.locationName) {
    return undefined;
  }

  for (const summary of state.systems) {
    if (summary.id === event.locationEntityId || summary.name === event.locationName) {
      return summary.id;
    }
  }

  const detailedSystems = [
    ...(state.activeSystemState ? [state.activeSystemState] : []),
    ...state.cachedDetailedSystems.map((cache) => cache.state),
  ];

  for (const detail of detailedSystems) {
    if (
      detail.bodies.some((entry) => entry.id === event.locationEntityId) ||
      detail.stations.some((entry) => entry.id === event.locationEntityId) ||
      detail.battles.some(
        (entry) =>
          entry.id === event.locationEntityId ||
          entry.locationEntityId === event.locationEntityId ||
          entry.locationName === event.locationName,
      ) ||
      detail.colonies.some(
        (entry) =>
          entry.locationEntityId === event.locationEntityId || entry.name === event.locationName,
      )
    ) {
      return detail.id;
    }
  }

  return undefined;
}

function getDetailedSystemById(
  state: SectorUniverseState,
  systemId: string,
): StarSystemState | undefined {
  if (state.activeSystemState?.id === systemId) {
    return state.activeSystemState;
  }

  return state.cachedDetailedSystems.find((cache) => cache.systemId === systemId)?.state;
}

function upsertHistoryChain(
  state: SectorUniverseState,
  event: HistoryEvent,
  scope: ResolvedScope,
  importance: number,
): HistoryChainRecord {
  const chainType = deriveChainType(event);
  const matchingChain = state.historyChains
    .filter(
      (chain) =>
        chain.chainType === chainType &&
        chain.mainScopeId === scope.scopeId &&
        chain.mainScope === scope.scope &&
        chain.systemId === scope.systemId &&
        event.timeHours - chain.latestUpdateHours <= 192,
    )
    .sort((left, right) => right.latestUpdateHours - left.latestUpdateHours)[0];

  if (matchingChain) {
    matchingChain.involvedFactionIds = uniqueIds([
      ...matchingChain.involvedFactionIds,
      ...(event.involvedFactionIds ?? []),
    ]);
    matchingChain.importance = Number((matchingChain.importance + importance * 0.35).toFixed(2));
    matchingChain.importanceScore = matchingChain.importance;
    matchingChain.currentStatus = matchingChain.status;
    matchingChain.shortSummary = matchingChain.shortSummary || matchingChain.title;
    return matchingChain;
  }

  const sourceKey = buildHistoryEventSourceKey(event, scope.systemId);
  const chain: HistoryChainRecord = {
    chainId: `chain-${slugHistoryToken(scope.scope)}-${slugHistoryToken(scope.scopeId)}-${slugHistoryToken(chainType)}-${slugHistoryToken(sourceKey)}`,
    chainType,
    title: buildChainTitle(chainType, scope.scopeLabel),
    shortSummary: `${scope.scopeLabel} is entering a new ${chainType} arc.`,
    startTimeHours: event.timeHours,
    latestUpdateHours: event.timeHours,
    relatedEntryIds: [],
    mainScope: scope.scope,
    mainScopeId: scope.scopeId,
    mainScopeLabel: scope.scopeLabel,
    primaryLocationId: event.locationEntityId ?? scope.scopeId,
    systemId: scope.systemId,
    sectorId: state.sectorId,
    involvedFactionIds: [...(event.involvedFactionIds ?? [])],
    status: deriveEntryStatus(event, chainType),
    currentStatus: deriveEntryStatus(event, chainType),
    importance,
    importanceScore: importance,
    archiveTier: "chain",
  };
  state.historyChains.push(chain);
  return chain;
}

function createArchiveEntry(
  event: HistoryEvent,
  scope: ResolvedScope,
  importance: number,
  chainId: string,
  sourceEventKey: string,
): HistoryArchiveEntry {
  const archiveTier = deriveArchiveTier(importance, {
    eligibleForLegend: importance >= LEGEND_IMPORTANCE_THRESHOLD - 1.2,
    causedPersistentMarker: shouldLeaveScar(event, importance),
  });

  return {
    historyEntryId: `archive-${slugHistoryToken(sourceEventKey)}`,
    sourceEventId: event.id,
    sourceEventKey,
    sourceEventType: deriveChainType(event),
    timestampHours: event.timeHours,
    scope: scope.scope,
    scopeId: scope.scopeId,
    scopeLabel: scope.scopeLabel,
    systemId: scope.systemId,
    title: event.title,
    explanation: event.detail,
    involvedEntityIds: uniqueIds([
      ...scope.involvedEntityIds,
      ...(event.locationEntityId ? [event.locationEntityId] : []),
    ]),
    involvedFactionIds: [...(event.involvedFactionIds ?? [])],
    tags: [...event.tags],
    severity: event.severity,
    importance,
    importanceScore: importance,
    archiveTier,
    eligibleForLegend: importance >= LEGEND_IMPORTANCE_THRESHOLD - 1.2,
    legendEligible: importance >= LEGEND_IMPORTANCE_THRESHOLD - 1.2,
    causedPersistentMarker: shouldLeaveScar(event, importance),
    aftermathEligible: shouldLeaveScar(event, importance),
    chainId,
    relatedChainId: chainId,
    status: deriveEntryStatus(event, deriveChainType(event)),
    cause: event.cause,
    consequences: event.consequences?.map((consequence) => ({ ...consequence })),
    sourceType: event.sourceType,
    sourceId: event.sourceId,
  };
}

function deriveChainType(event: HistoryEvent): HistoryChainType {
  const tags = new Set(event.tags);
  if (tags.has("battle")) {
    return "battle";
  }
  if (tags.has("war") || tags.has("conflict") || tags.has("blockade")) {
    return "war";
  }
  if (tags.has("revolt") || tags.has("separatism") || tags.has("unrest") || tags.has("labor")) {
    return "revolt";
  }
  if (tags.has("shortage") || tags.has("scarcity") || tags.has("food") || tags.has("energy")) {
    return "scarcity";
  }
  if (tags.has("oreBloom") || tags.has("resource") || tags.has("trade") || tags.has("prosperity")) {
    return "resourceRush";
  }
  if (tags.has("science") || tags.has("research") || tags.has("renaissance")) {
    return "research";
  }
  if (tags.has("orbit") || event.sourceId === "alterOrbit") {
    return "orbit";
  }
  if (tags.has("solarFlare") || tags.has("star") || event.sourceId === "solarFlare") {
    return "flare";
  }
  if (tags.has("migration")) {
    return "migration";
  }
  return "diplomacy";
}

function deriveEntryStatus(
  event: HistoryEvent,
  chainType: HistoryChainType,
): HistoryChainStatus {
  const tags = new Set(event.tags);
  if (
    tags.has("victory") ||
    tags.has("pyrrhic") ||
    tags.has("retreat") ||
    tags.has("collapse") ||
    tags.has("flagship")
  ) {
    return "resolved";
  }
  if (chainType === "research" && (tags.has("boom") || tags.has("renaissance"))) {
    return "resolved";
  }
  if (chainType === "resourceRush" && tags.has("prosperity")) {
    return "resolved";
  }
  return "ongoing";
}

function deriveChainStatus(
  state: SectorUniverseState,
  chain: HistoryChainRecord,
  latestEntryStatus: HistoryChainStatus,
): HistoryChainStatus {
  if (latestEntryStatus === "resolved") {
    return state.simulationTimeHours - chain.latestUpdateHours > 144 ? "legacy" : "resolved";
  }

  if (state.simulationTimeHours - chain.latestUpdateHours > 288) {
    return "legacy";
  }

  return "ongoing";
}

function buildChainTitle(
  chainType: HistoryChainType,
  scopeLabel: string,
): string {
  switch (chainType) {
    case "battle":
      return `Battle Legacy at ${scopeLabel}`;
    case "war":
      return `${scopeLabel} Conflict Arc`;
    case "revolt":
      return `${scopeLabel} Unrest Cycle`;
    case "scarcity":
      return `${scopeLabel} Scarcity Crisis`;
    case "resourceRush":
      return `${scopeLabel} Resource Rush`;
    case "research":
      return `${scopeLabel} Research Surge`;
    case "orbit":
      return `${scopeLabel} Orbital Shock`;
    case "flare":
      return `${scopeLabel} Flare Crisis`;
    case "migration":
      return `${scopeLabel} Migration Wave`;
    default:
      return `${scopeLabel} Diplomatic Incident`;
  }
}

function maybePromoteLegend(
  state: SectorUniverseState,
  chain: HistoryChainRecord,
): LegendRecord | undefined {
  if (chain.legendId) {
    const existing = state.legends.find((entry) => entry.legendId === chain.legendId);
    if (existing) {
      refreshLegend(existing, chain, state.historyArchive);
    }
    return existing;
  }

  if (
    chain.importance < LEGEND_IMPORTANCE_THRESHOLD &&
    !(chain.relatedEntryIds.length >= 3 && chain.importance >= LEGEND_IMPORTANCE_THRESHOLD - 1.5)
  ) {
    return undefined;
  }

  const entries = chain.relatedEntryIds
    .map((entryId) => state.historyArchive.find((entry) => entry.historyEntryId === entryId))
    .filter((entry): entry is HistoryArchiveEntry => Boolean(entry));
  const legend: LegendRecord = {
    legendId: `legend-${chain.chainId}`,
    generatedName: synthesizeLegendName(chain, entries),
    shortSummary: summarizeLegend(chain, entries),
    chainSummary: chain.shortSummary,
    originChainId: chain.chainId,
    involvedFactionIds: uniqueIds(entries.flatMap((entry) => entry.involvedFactionIds)),
    involvedEntityIds: uniqueIds(entries.flatMap((entry) => entry.involvedEntityIds)),
    startTimeHours: chain.startTimeHours,
    endTimeHours: chain.latestUpdateHours,
    importance: Number(chain.importance.toFixed(2)),
    importanceScore: Number(chain.importance.toFixed(2)),
    scope: chain.mainScope,
    scopeId: chain.mainScopeId,
    scopeLabel: chain.mainScopeLabel,
    locationScope: chain.mainScope,
    locationId: chain.mainScopeId,
    locationLabel: chain.mainScopeLabel,
    systemId: chain.systemId,
    tags: uniqueIds(entries.flatMap((entry) => entry.tags)).slice(0, 8),
    resultingMarkerIds: [],
    producedVisibleScarOrRuin: false,
    legacyEffects: deriveLegendGameplayEffects(chain, entries),
  };
  chain.legendId = legend.legendId;
  chain.archiveTier = "legend";
  state.legends.push(legend);
  return legend;
}

function refreshLegend(
  legend: LegendRecord,
  chain: HistoryChainRecord,
  archive: HistoryArchiveEntry[],
): void {
  const entries = chain.relatedEntryIds
    .map((entryId) => archive.find((entry) => entry.historyEntryId === entryId))
    .filter((entry): entry is HistoryArchiveEntry => Boolean(entry));

  legend.generatedName = synthesizeLegendName(chain, entries);
  legend.shortSummary = summarizeLegend(chain, entries);
  legend.chainSummary = chain.shortSummary;
  legend.involvedFactionIds = uniqueIds(entries.flatMap((entry) => entry.involvedFactionIds));
  legend.involvedEntityIds = uniqueIds(entries.flatMap((entry) => entry.involvedEntityIds));
  legend.endTimeHours = chain.latestUpdateHours;
  legend.importance = Number(chain.importance.toFixed(2));
  legend.importanceScore = legend.importance;
  legend.tags = uniqueIds(entries.flatMap((entry) => entry.tags)).slice(0, 8);
  legend.locationScope = chain.mainScope;
  legend.locationId = chain.mainScopeId;
  legend.locationLabel = chain.mainScopeLabel;
  legend.producedVisibleScarOrRuin = legend.resultingMarkerIds.length > 0;
  legend.legacyEffects = deriveLegendGameplayEffects(chain, entries);
}

function synthesizeLegendName(
  chain: HistoryChainRecord,
  entries: HistoryArchiveEntry[],
): string {
  const label = chain.mainScopeLabel;
  const tagSet = new Set(entries.flatMap((entry) => entry.tags));

  switch (chain.chainType) {
    case "battle":
      if (tagSet.has("pyrrhic")) {
        return `The Pyrrhic Battle of ${label}`;
      }
      if (tagSet.has("blockade")) {
        return `The Breaking of ${label}`;
      }
      return `The Battle of ${label}`;
    case "war":
      if (tagSet.has("blockade")) {
        return `The ${label} Blockade Crisis`;
      }
      return `The ${label} War Scare`;
    case "revolt":
      return `The Revolt of ${label}`;
    case "scarcity":
      if (tagSet.has("food")) {
        return `The Hunger Years of ${label}`;
      }
      return `The Scarcity Crisis of ${label}`;
    case "resourceRush":
      return `The Rush of ${label}`;
    case "research":
      return `The Golden Age of ${label}`;
    case "orbit":
      return `The Shattering of ${label}`;
    case "flare":
      return `The Flare Years of ${label}`;
    case "migration":
      return `The Exodus Toward ${label}`;
    default:
      return `The Incident at ${label}`;
  }
}

function summarizeLegend(
  chain: HistoryChainRecord,
  entries: HistoryArchiveEntry[],
): string {
  const highest = [...entries].sort(
    (left, right) =>
      right.importance - left.importance || right.timestampHours - left.timestampHours,
  )[0];
  if (!highest) {
    return `${chain.mainScopeLabel} became a lasting legend.`;
  }

  return `${highest.title} marked the defining turn in a ${chain.chainType} arc centered on ${chain.mainScopeLabel}.`;
}

function summarizeChain(
  chain: HistoryChainRecord,
  archive: HistoryArchiveEntry[],
): string {
  const entries = chain.relatedEntryIds
    .map((entryId) => archive.find((entry) => entry.historyEntryId === entryId))
    .filter((entry): entry is HistoryArchiveEntry => Boolean(entry))
    .sort(
      (left, right) =>
        right.importance - left.importance || right.timestampHours - left.timestampHours,
    );
  const topEntry = entries[0];
  const tagSet = new Set(entries.flatMap((entry) => entry.tags));

  if (!topEntry) {
    return `${chain.mainScopeLabel} is carrying a ${chain.chainType} arc without a defining turn yet.`;
  }

  const tail =
    chain.currentStatus === "ongoing"
      ? "The arc is still unfolding."
      : chain.currentStatus === "resolved"
        ? "Its decisive phase has passed."
        : "It now survives mostly as memory.";
  const qualifier =
    tagSet.has("power")
      ? "divine intervention"
      : tagSet.has("battle")
        ? "armed confrontation"
        : tagSet.has("revolt")
          ? "civic fracture"
          : tagSet.has("trade") || tagSet.has("resource")
            ? "economic pressure"
            : "historical pressure";

  return `${topEntry.title} became the defining ${qualifier} in ${chain.mainScopeLabel}'s ${chain.chainType} arc. ${tail}`;
}

function shouldCreateAftermath(
  entry: HistoryArchiveEntry,
  legend: LegendRecord | undefined,
): boolean {
  return entry.aftermathEligible || legend != null;
}

function shouldLeaveScar(event: HistoryEvent, importance: number): boolean {
  return (
    importance >= LEGEND_IMPORTANCE_THRESHOLD - 0.5 ||
    event.tags.some((tag) =>
      [
        "battle",
        "pyrrhic",
        "victory",
        "revolt",
        "blockade",
        "orbit",
        "solarFlare",
      ].includes(tag),
    )
  );
}

function upsertAftermathMarker(
  state: SectorUniverseState,
  chain: HistoryChainRecord,
  entry: HistoryArchiveEntry,
  legend: LegendRecord | undefined,
): AftermathMarkerRecord | undefined {
  const type = deriveAftermathMarkerType(chain, entry, legend);
  if (!type) {
    return undefined;
  }

  const markerId = `marker-${chain.chainId}-${type}`;
  const existing = state.aftermathMarkers.find((marker) => marker.markerId === markerId);
  if (existing) {
    return existing;
  }

  const marker: AftermathMarkerRecord = {
    markerId,
    type,
    aftermathClass: deriveAftermathClass(type),
    ruinCategory: deriveRuinCategory(type, chain, entry),
    creationCause: entry.title,
    createdAtHours: entry.timestampHours,
    locationScope: chain.mainScope,
    locationId: chain.mainScopeId,
    locationLabel: chain.mainScopeLabel,
    systemId: chain.systemId,
    description: describeAftermathMarker(type, chain, legend),
    gameplayRelevance: describeAftermathRelevance(type),
    visualized: true,
    visualizedDirectly: type !== "memorial",
    inspectorOnly: type === "memorial",
    relatedLegendId: legend?.legendId,
    relatedChainId: chain.chainId,
    causeHistoryEntryId: entry.historyEntryId,
    causeChainId: chain.chainId,
    tags: buildMarkerTags(type, chain),
    gameplayEffects: deriveMarkerGameplayEffects(type),
  };

  state.aftermathMarkers.push(marker);
  return marker;
}

function deriveAftermathClass(
  type: AftermathMarkerRecord["type"],
): AftermathMarkerClass {
  switch (type) {
    case "ruinSite":
      return "ruin";
    case "memorial":
      return "memorial";
    case "blackMarketStronghold":
      return "reputation";
    default:
      return "scar";
  }
}

function deriveRuinCategory(
  type: AftermathMarkerRecord["type"],
  chain: HistoryChainRecord,
  entry: HistoryArchiveEntry,
): RuinCategory | undefined {
  if (type !== "ruinSite") {
    return undefined;
  }

  switch (chain.chainType) {
    case "battle":
      return "battlefieldRemnant";
    case "revolt":
      return "burnedHabitat";
    case "scarcity":
      return "collapsedColony";
    case "resourceRush":
      return "abandonedBoom";
    default:
      return entry.scope === "station" ? "stationRemnant" : "collapsedColony";
  }
}

function deriveAftermathMarkerType(
  chain: HistoryChainRecord,
  entry: HistoryArchiveEntry,
  legend: LegendRecord | undefined,
): AftermathMarkerRecord["type"] | undefined {
  switch (chain.chainType) {
    case "battle":
      return legend?.tags.includes("pyrrhic") || entry.tags.includes("pyrrhic")
        ? "ruinSite"
        : "wreckField";
    case "war":
      return entry.tags.includes("blockade") ? "historicBlockade" : "memorial";
    case "revolt":
      return entry.tags.includes("black-market") ? "blackMarketStronghold" : "scarredColony";
    case "orbit":
      return "shatteredOrbit";
    case "flare":
      return "unstableSystem";
    case "scarcity":
      return "ruinSite";
    case "resourceRush":
      return "ruinSite";
    case "research":
      return "goldenAgeSite";
    default:
      return legend ? "memorial" : undefined;
  }
}

function describeAftermathMarker(
  type: AftermathMarkerRecord["type"],
  chain: HistoryChainRecord,
  legend: LegendRecord | undefined,
): string {
  switch (type) {
    case "wreckField":
      return `${chain.mainScopeLabel} still drifts with battle wreckage from ${legend?.generatedName ?? "a decisive clash"}.`;
    case "ruinSite":
      return `${chain.mainScopeLabel} carries abandoned infrastructure and ruin memory from a hard historical break.`;
    case "scarredColony":
      return `${chain.mainScopeLabel} is still known for civic scars left by revolt and repression.`;
    case "memorial":
      return `${chain.mainScopeLabel} commemorates a defining historical loss or victory.`;
    case "shatteredOrbit":
      return `${chain.mainScopeLabel} remains infamous for a forced orbital trauma.`;
    case "unstableSystem":
      return `${chain.mainScopeLabel} is remembered as a system that never fully forgot a flare era.`;
    case "blackMarketStronghold":
      return `${chain.mainScopeLabel} built a durable shadow economy out of chaos and shortage.`;
    case "historicBlockade":
      return `${chain.mainScopeLabel} is notorious for a blockade route that still shapes local fear.`;
    case "goldenAgeSite":
      return `${chain.mainScopeLabel} remembers a brief golden age of research and confidence.`;
    default:
      return `${chain.mainScopeLabel} carries a persistent historical mark.`;
  }
}

function describeAftermathRelevance(type: AftermathMarkerRecord["type"]): string {
  switch (type) {
    case "wreckField":
      return "Signals a legendary battleground and likely future salvage interest.";
    case "ruinSite":
      return "Marks collapse, neglect, or unsustained boom conditions.";
    case "scarredColony":
      return "Hints that local unrest and ideology remain easier to ignite.";
    case "memorial":
      return "Raises the site's historical importance in inspectors and chronicles.";
    case "shatteredOrbit":
      return "Warns that orbital manipulation permanently changed the world's identity.";
    case "unstableSystem":
      return "Flags a system as historically vulnerable to energy shocks.";
    case "blackMarketStronghold":
      return "Signals persistent shortage culture and illicit logistics memory.";
    case "historicBlockade":
      return "Marks a route remembered for strategic strangulation.";
    case "goldenAgeSite":
      return "Highlights a world known for remembered innovation.";
    default:
      return "This site remains historically notable.";
  }
}

function buildMarkerTags(
  type: AftermathMarkerRecord["type"],
  chain: HistoryChainRecord,
): string[] {
  return uniqueIds([
    chain.chainType,
    type,
    ...chain.title
      .toLowerCase()
      .split(/\s+/)
      .filter((value) => value.length > 3)
      .slice(0, 2),
  ]);
}

function updateExistingChainStatuses(state: SectorUniverseState): void {
  for (const chain of state.historyChains) {
    const age = state.simulationTimeHours - chain.latestUpdateHours;
    if (age > 288) {
      chain.status = "legacy";
    } else if (chain.status !== "ongoing" && age <= 288) {
      chain.status = "resolved";
    }
    chain.currentStatus = chain.status;
    chain.archiveTier = chain.legendId ? "legend" : "chain";
    chain.shortSummary = summarizeChain(chain, state.historyArchive);
  }
}

function pruneHistoryArchive(state: SectorUniverseState): void {
  const retainedLegendEntryIds = new Set(
    state.legends.flatMap((legend) => {
      const chain = state.historyChains.find((entry) => entry.chainId === legend.originChainId);
      return chain?.relatedEntryIds ?? [];
    }),
  );
  const retainedScarEntryIds = new Set(
    state.historyArchive
      .filter((entry) => entry.aftermathEligible)
      .map((entry) => entry.historyEntryId),
  );

  const durableEntries = state.historyArchive.filter(
    (entry) =>
      entry.archiveTier === "legend" ||
      entry.archiveTier === "chain" ||
      entry.importance >= LEGEND_IMPORTANCE_THRESHOLD - 1 ||
      retainedLegendEntryIds.has(entry.historyEntryId) ||
      retainedScarEntryIds.has(entry.historyEntryId),
  );
  const recentEntries = state.historyArchive
    .filter(
      (entry) =>
        !durableEntries.some((durable) => durable.historyEntryId === entry.historyEntryId),
    )
    .sort((left, right) => right.timestampHours - left.timestampHours)
    .slice(0, RECENT_ARCHIVE_RETENTION);

  state.historyArchive = [...durableEntries, ...recentEntries]
    .sort(
      (left, right) =>
        right.importance - left.importance ||
        right.timestampHours - left.timestampHours,
    )
    .slice(0, ARCHIVE_LIMIT);

  const retainedEntryIds = new Set(state.historyArchive.map((entry) => entry.historyEntryId));
  state.historyChains = state.historyChains.filter((chain) => {
    chain.relatedEntryIds = chain.relatedEntryIds.filter((entryId) => retainedEntryIds.has(entryId));
    return chain.relatedEntryIds.length > 0 || Boolean(chain.legendId);
  });
}

function refreshHistoricalSummaries(state: SectorUniverseState): void {
  for (const summary of state.systems) {
    const historical = getSystemHistorySummary(state, summary.id);
    summary.historicalSummary = historical.summary;
    summary.knownForTags = uniqueIds([
      ...historical.knownForTags,
      ...summarizeHistoricalEffectLabels(summary.historicalEffects),
    ]);
    summary.legendIds = historical.legendIds;
    summary.aftermathMarkerIds = historical.markerIds;
    summary.chainIds = historical.chainIds;
    summary.ruinMarkerIds = historical.ruinMarkerIds;
    summary.historicalEffects = createHistoricalGameplayEffects(
      sumHistoricalGameplayEffects(historical.historicalHooks),
    );
    summary.historicalHooks = historical.historicalHooks.map((hook) => ({
      ...hook,
      tags: [...hook.tags],
      effects: createHistoricalGameplayEffects(hook.effects),
    }));
    summary.salvageInterest = historical.salvageInterest;
    summary.relicInterest = historical.relicInterest;
    summary.dangerScore = historical.dangerScore;
    summary.historicalHotspotScore = historical.hotspotScore;
    summary.worthAttention = isHistoricallyWorthAttention(
      summary.historicalEffects,
      historical.hotspotScore,
    );
    summary.placesOfInterest = [];
  }

  const pointsOfInterest = buildHistoricalPointsOfInterest(state);
  for (const summary of state.systems) {
    summary.placesOfInterest = pointsOfInterest.filter((point) => point.systemId === summary.id);
  }

  state.sectorChronicle = getSectorChronicle(state);
}

function buildHistoricalIdentitySummary(
  focusLabel: string,
  legends: LegendRecord[],
  chains: HistoryChainRecord[],
  markers: AftermathMarkerRecord[],
  ruinLabels: string[],
): string {
  const topLegend = legends[0];
  const topChain = chains[0];
  const topMarker = markers[0];

  if (topLegend && ruinLabels[0]) {
    return `${focusLabel} is mythic for ${topLegend.generatedName} and still visibly carries ${ruinLabels[0].toLowerCase()}.`;
  }

  if (topLegend && topChain) {
    return `${focusLabel} is defined by ${topLegend.generatedName} and the ${topChain.chainType} arc it left behind.`;
  }

  if (topMarker) {
    return `${focusLabel} is still identified with ${topMarker.description.toLowerCase()}.`;
  }

  if (topChain) {
    return `${focusLabel} is mainly remembered for ${topChain.shortSummary.toLowerCase()}`;
  }

  return `${focusLabel} has not yet fixed a lasting identity in the archive.`;
}

function buildKnownForTags(...tagCollections: string[][]): string[] {
  const counts = new Map<string, number>();
  for (const collection of tagCollections) {
    for (const tag of collection) {
      if (!tag || tag.length < 3) {
        continue;
      }
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, 5)
    .map(([tag]) => tag.replace(/-/g, " "));
}

function uniqueById<TRecord extends Record<TKey, string>, TKey extends keyof TRecord>(
  records: TRecord[],
  key: TKey,
): TRecord[] {
  const byId = new Map<string, TRecord>();

  for (const record of records) {
    byId.set(record[key], record);
  }

  return [...byId.values()];
}

function deriveHistoryFocusLabel(
  state: SectorUniverseState,
  locationId: string,
  systemId: string | undefined,
  legends: LegendRecord[],
  markers: AftermathMarkerRecord[],
  entries: HistoryArchiveEntry[],
): string {
  const summary = state.systems.find((entry) => entry.id === (systemId ?? locationId));
  if (summary) {
    return summary.name;
  }

  if (legends[0]) {
    return legends[0]!.scopeLabel;
  }

  if (markers[0]) {
    return markers[0]!.locationLabel;
  }

  if (entries[0]) {
    return entries[0]!.scopeLabel;
  }

  return locationId;
}

function buildHistoricalContextSummary(
  focusLabel: string,
  legends: LegendRecord[],
  chains: HistoryChainRecord[],
  markers: AftermathMarkerRecord[],
  entries: HistoryArchiveEntry[],
  knownForTags: string[],
): string {
  const topLegend = legends[0];
  const topChain = chains[0];
  const topMarker = markers[0];
  const topEntry = entries[0];
  const tagClause =
    knownForTags.length > 0 ? ` and the tags ${knownForTags.slice(0, 2).join(", ")}` : "";

  if (topLegend && topMarker) {
    return `${focusLabel} is remembered for ${topLegend.generatedName.toLowerCase()} and still carries ${topMarker.description.toLowerCase()}.`;
  }

  if (topLegend && topChain) {
    return `${focusLabel} is remembered for ${topLegend.generatedName.toLowerCase()} while ${topChain.shortSummary.toLowerCase()}`;
  }

  if (topLegend) {
    return `${focusLabel} is remembered for ${topLegend.generatedName.toLowerCase()}${tagClause}.`;
  }

  if (topChain) {
    return `${focusLabel} is best understood through ${topChain.shortSummary.toLowerCase()}`;
  }

  if (topMarker) {
    return `${focusLabel} still carries ${topMarker.description.toLowerCase()}.`;
  }

  if (topEntry) {
    return `${focusLabel} most recently recorded ${topEntry.title.toLowerCase()}.`;
  }

  return `${focusLabel} has not yet accumulated a defining legend.`;
}
