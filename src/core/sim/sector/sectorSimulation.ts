import type { HistoryEvent } from "../../history/historyTypes";
import {
  getSectorChronicle,
  hydrateAftermathMarkerRecord,
  hydrateHistoryArchiveEntry,
  hydrateHistoryChainRecord,
  hydrateLegendRecord,
  processUniverseHistory,
} from "../../history/historyArchive";
import { createHistoricalGameplayEffects } from "../../history/historyGameplay";
import { clamp } from "../../shared/math";
import { composeSeed, createPrng } from "../../shared/prng";
import { generateStarSystem } from "../../gen/systemGenerator";
import type {
  ConflictState,
  DiplomacyRelationRecord,
  FactionSummary,
  StarSystemState,
  TimedModifierRecord,
} from "../../gen/systemTypes";
import type {
  CachedDetailedSystemRecord,
  PlayerState,
  SectorConnectionRecord,
  SectorSystemModifierRecord,
  SectorSystemSummaryRecord,
  SectorTransitRecord,
  SectorUniverseState,
} from "../../gen/sectorTypes";
import { stepBattleRecords } from "../battles/battleSimulation";
import {
  canAffordCommandCost,
  cloneCommandBudget,
  createDefaultCommandBudget,
  getMissingCommandCost,
  hydrateCommandBudget,
  regenerateCommandBudget,
  spendCommandCost,
  type CommandBudgetState,
  type CommandCost,
  type CommandDefinitionBase,
  type CommandEffectPreview,
} from "../commands/commandTypes";
import { hydrateStarSystemState, recalculateFactionSummaries } from "../stateHydration";
import { stepStarSystem } from "../starSystemSimulation";
import {
  ageSummaryModifiers,
  aggregateSummaryModifierEffects,
  applySectorSummaryToDetailedState,
  buildInitialSectorSystemSummary,
  createSectorSystemModifierEffects,
  syncSectorSystemSummaryFromDetailed,
  upsertSummaryModifier,
} from "./systemSummary";

const MAX_CACHED_DETAILED_SYSTEMS = 2;
const SECTOR_HISTORY_LIMIT = 240;
const SYSTEM_HEADLINE_LIMIT = 4;

export type SectorActionId =
  | "reliefConvoy"
  | "stabilizeFrontier"
  | "signalSurvey"
  | "militaryAdvisors";

export interface SectorActionDefinition extends CommandDefinitionBase<SectorActionId> {}

export interface SectorActionInput {
  actionId: SectorActionId;
  systemId: string;
}

export type SectorActionPreviewEffect = CommandEffectPreview;

export interface SectorActionPreviewResult {
  actionId: SectorActionId;
  actionName: string;
  systemId: string;
  targetName: string;
  valid: boolean;
  summary: string;
  detail: string;
  durationHours: number;
  cooldownRemainingHours: number;
  cost: CommandCost[];
  budget: CommandBudgetState;
  affordable: boolean;
  disabledReason: string | null;
  expectedEffects: SectorActionPreviewEffect[];
  warnings: string[];
}

export interface SectorActionReceipt {
  ok: boolean;
  actionId: SectorActionId;
  actionName: string;
  systemId: string;
  targetName: string;
  summary: string;
  detail: string;
  durationHours: number;
  cooldownRemainingHours: number;
  cost: CommandCost[];
  budget: CommandBudgetState;
  appliedEffects: SectorActionPreviewEffect[];
  warnings: string[];
  eventIds: string[];
  modifierIds: string[];
}

export interface SectorActionApplication {
  state: SectorUniverseState;
  receipt: SectorActionReceipt;
}

const SECTOR_ACTION_DEFINITIONS: readonly SectorActionDefinition[] = [
  {
    id: "reliefConvoy",
    displayName: "Relief Convoy",
    description: "Push supplies and migration support into the selected system.",
    durationHours: 96,
    cooldownHours: 96,
    cost: [{ resource: "logistics", amount: 2 }],
  },
  {
    id: "stabilizeFrontier",
    displayName: "Stabilize Frontier",
    description: "Fund local peacekeepers and logistics coordination.",
    durationHours: 120,
    cooldownHours: 120,
    cost: [
      { resource: "logistics", amount: 1 },
      { resource: "influence", amount: 1 },
    ],
  },
  {
    id: "signalSurvey",
    displayName: "Signal Survey",
    description: "Dispatch survey crews toward relic, salvage, and anomaly leads.",
    durationHours: 144,
    cooldownHours: 144,
    cost: [
      { resource: "logistics", amount: 1 },
      { resource: "insight", amount: 2 },
    ],
  },
  {
    id: "militaryAdvisors",
    displayName: "Military Advisors",
    description: "Increase fleet readiness while raising local political pressure.",
    durationHours: 96,
    cooldownHours: 96,
    cost: [
      { resource: "logistics", amount: 1 },
      { resource: "influence", amount: 2 },
    ],
  },
] as const;

export function hydrateSectorUniverseState(rawState: SectorUniverseState): SectorUniverseState {
  const state = structuredClone(rawState) as SectorUniverseState;
  state.simulationTimeHours = rawState.simulationTimeHours ?? 0;
  state.nextEventSequence = rawState.nextEventSequence ?? 1;
  state.eventCooldowns = { ...(rawState.eventCooldowns ?? {}) };
  state.commandBudget = hydrateCommandBudget(rawState.commandBudget);
  state.history = hydrateHistoryEvents(rawState.history ?? []);
  state.historyArchive = (rawState.historyArchive ?? []).map(hydrateHistoryArchiveEntry);
  state.historyChains = (rawState.historyChains ?? []).map(hydrateHistoryChainRecord);
  state.legends = (rawState.legends ?? []).map(hydrateLegendRecord);
  state.aftermathMarkers = (rawState.aftermathMarkers ?? []).map(hydrateAftermathMarkerRecord);
  state.visitedSystemIds = [...new Set(rawState.visitedSystemIds ?? [])];
  state.systems = (rawState.systems ?? []).map((summary) => hydrateSystemSummary(summary));
  state.connections = (rawState.connections ?? []).map((connection) => ({ ...connection }));
  state.transits = (rawState.transits ?? []).map((transit) => ({ ...transit }));
  state.factions = (rawState.factions ?? []).map((faction) => hydrateFactionSummary(faction));
  state.player = hydratePlayerState(rawState.player, state.factions);
  state.diplomacy = (rawState.diplomacy ?? []).map((relation) => hydrateDiplomacy(relation));
  state.activeSystemId = rawState.activeSystemId ?? state.systems[0]?.id ?? null;
  state.activeSystemState = rawState.activeSystemState
    ? hydrateStarSystemState(rawState.activeSystemState, { includePlanetaryColonies: false })
    : null;
  state.cachedDetailedSystems = (rawState.cachedDetailedSystems ?? []).map((cache) => ({
    systemId: cache.systemId,
    lastDetailedAtHours: cache.lastDetailedAtHours ?? state.simulationTimeHours,
    state: hydrateStarSystemState(cache.state, { includePlanetaryColonies: false }),
  }));
  state.sectorChronicle = hydrateSectorChronicle(rawState.sectorChronicle, state);
  refreshSummaryCacheFlags(state);
  synchronizeActiveSystemSummary(state);
  recalculateSectorAggregates(state);
  trimSectorHistory(state);
  processUniverseHistory(state);
  return state;
}

export function createSectorUniverseFromLegacySystem(detailState: StarSystemState): SectorUniverseState {
  const detail = hydrateStarSystemState(detailState, { includePlanetaryColonies: true });
  const summary = buildInitialSectorSystemSummary(detail, {
    position: { x: 0, y: 0 },
    visited: true,
    detailCacheState: "active",
    lastDetailedSyncHours: detail.simulationTimeHours,
  });

  const state: SectorUniverseState = {
    sectorId: `sector-${detail.id}`,
    seed: composeSeed(detail.seed, "legacy-sector"),
    name: `${detail.name} Sector`,
    simulationTimeHours: detail.simulationTimeHours,
    nextEventSequence: Math.max(detail.nextEventSequence ?? 1, detail.history.length + 1),
    eventCooldowns: { ...(detail.eventCooldowns ?? {}) },
    commandBudget: createDefaultCommandBudget(),
    player: createDefaultPlayerState(detail.factions[0]?.id ?? null),
    systems: [summary],
    connections: [],
    transits: [],
    factions: detail.factions.map((faction) => hydrateFactionSummary(faction)),
    diplomacy: detail.diplomacy.map((relation) => hydrateDiplomacy(relation)),
    history: hydrateHistoryEvents(detail.history),
    historyArchive: [],
    historyChains: [],
    legends: [],
    aftermathMarkers: [],
    sectorChronicle: {
      summary: `${detail.name} Sector is still writing its first major myths.`,
      identitySummary: `${detail.name} Sector is still writing its first major myths.`,
      knownForTags: [],
      legendIds: [],
      markerIds: [],
      chainIds: [],
      ruinMarkerIds: [],
      salvageInterest: 0,
      relicInterest: 0,
      dangerScore: 0,
      hotspotScore: 0,
      historicalHooks: [],
      unstableSystemIds: [],
      risingFactionIds: [],
      decliningFactionIds: [],
      pointsOfInterest: [],
    },
    activeSystemId: detail.id,
    activeSystemState: detail,
    cachedDetailedSystems: [],
    visitedSystemIds: [detail.id],
  };

  recalculateSectorAggregates(state);
  processUniverseHistory(state);
  return state;
}

function createDefaultPlayerState(controlledFactionId: string | null): PlayerState {
  return {
    mode: "faction",
    controlledFactionId,
    strategicFocus: "balanced",
    pinnedTargetIds: [],
    activeObjectiveIds: [],
    autoPauseOnMajorEvent: true,
    preferredMapLens: null,
  };
}

function hydratePlayerState(
  rawPlayer: Partial<PlayerState> | undefined,
  factions: readonly FactionSummary[],
): PlayerState {
  const controlledFactionId =
    rawPlayer?.controlledFactionId && factions.some((faction) => faction.id === rawPlayer.controlledFactionId)
      ? rawPlayer.controlledFactionId
      : factions[0]?.id ?? null;

  return {
    mode: rawPlayer?.mode === "observer" ? "observer" : "faction",
    controlledFactionId,
    strategicFocus: rawPlayer?.strategicFocus ?? "balanced",
    pinnedTargetIds: [...(rawPlayer?.pinnedTargetIds ?? [])],
    activeObjectiveIds: [...(rawPlayer?.activeObjectiveIds ?? [])],
    autoPauseOnMajorEvent: rawPlayer?.autoPauseOnMajorEvent ?? true,
    preferredMapLens: rawPlayer?.preferredMapLens ?? null,
  };
}

export function getSectorActionDefinitions(): SectorActionDefinition[] {
  return SECTOR_ACTION_DEFINITIONS.map((definition) => ({
    ...definition,
    cost: definition.cost.map((entry) => ({ ...entry })),
  }));
}

export function previewSectorAction(
  state: SectorUniverseState,
  input: SectorActionInput,
): SectorActionPreviewResult {
  const next = hydrateSectorUniverseState(state);
  const summary = next.systems.find((entry) => entry.id === input.systemId);
  const definition = SECTOR_ACTION_DEFINITIONS.find((entry) => entry.id === input.actionId);

  if (!definition) {
    return buildMissingSectorActionPreview(input);
  }

  if (!summary) {
    return {
      actionId: definition.id,
      actionName: definition.displayName,
      systemId: input.systemId,
      targetName: "Unknown system",
      valid: false,
      summary: `${definition.displayName} cannot be issued.`,
      detail: "The selected system is no longer available.",
      durationHours: definition.durationHours,
      cooldownRemainingHours: 0,
      cost: definition.cost.map((entry) => ({ ...entry })),
      budget: cloneCommandBudget(next.commandBudget),
      affordable: false,
      disabledReason: "Select a valid system.",
      expectedEffects: [],
      warnings: [],
    };
  }

  return buildSectorActionPreview(summary, definition, next.commandBudget);
}

export function applySectorAction(
  state: SectorUniverseState,
  input: SectorActionInput,
): SectorActionApplication {
  const next = hydrateSectorUniverseState(state);
  const summary = next.systems.find((entry) => entry.id === input.systemId);
  const definition = SECTOR_ACTION_DEFINITIONS.find((entry) => entry.id === input.actionId);

  if (!summary || !definition) {
    const preview = previewSectorAction(next, input);
    return {
      state: next,
      receipt: buildSectorActionReceiptFromPreview(preview, false, [], []),
    };
  }

  const preview = buildSectorActionPreview(summary, definition, next.commandBudget);

  if (!preview.valid) {
    return {
      state: next,
      receipt: buildSectorActionReceiptFromPreview(preview, false, [], []),
    };
  }

  spendCommandCost(next.commandBudget, definition.cost);
  const modifier = buildSectorActionModifier(summary, definition, next.simulationTimeHours);
  upsertSummaryModifier(summary.activeModifiers, modifier);
  applyImmediateSectorActionEffects(summary, input.actionId);
  const event = pushSectorEvent(next, summary, buildSectorActionEventInput(summary, definition));

  if (next.activeSystemState?.id === summary.id) {
    next.activeSystemState = applySectorSummaryToDetailedState(
      summary,
      next.activeSystemState,
      next.simulationTimeHours,
    );
    recalculateFactionSummaries(next.activeSystemState);
  }

  recalculateSectorAggregates(next);
  processUniverseHistory(next);
  return {
    state: next,
    receipt: buildSectorActionReceiptFromPreview(
      preview,
      true,
      [event.id],
      [modifier.id],
      next.commandBudget,
    ),
  };
}

export function enterSectorSystem(
  state: SectorUniverseState,
  systemId: string,
): SectorUniverseState {
  const next = hydrateSectorUniverseState(state);
  const targetSummary = next.systems.find((summary) => summary.id === systemId);

  if (!targetSummary) {
    return next;
  }

  if (next.activeSystemId === systemId && next.activeSystemState) {
    targetSummary.visited = true;
    targetSummary.detailCacheState = "active";
    synchronizeActiveSystemSummary(next);
    recalculateSectorAggregates(next);
    return next;
  }

  downgradeActiveSystem(next);

  const cachedIndex = next.cachedDetailedSystems.findIndex((cache) => cache.systemId === systemId);
  const cached = cachedIndex >= 0 ? next.cachedDetailedSystems.splice(cachedIndex, 1)[0] : null;
  const baseDetail = cached
    ? cached.state
    : generateStarSystem({
        universeSeed: next.seed,
        systemSeed: targetSummary.seed,
        systemName: targetSummary.name,
      });

  const hydratedBase = hydrateStarSystemState(baseDetail, {
    includePlanetaryColonies: true,
  });
  const alignedDetail = alignDetailedSystemToSummaryTime(
    hydratedBase,
    next.simulationTimeHours,
  );
  next.activeSystemId = systemId;
  next.activeSystemState = applySectorSummaryToDetailedState(
    targetSummary,
    alignedDetail,
    next.simulationTimeHours,
  );
  recalculateFactionSummaries(next.activeSystemState);
  targetSummary.visited = true;
  targetSummary.detailCacheState = "active";
  next.visitedSystemIds = [...new Set([...next.visitedSystemIds, systemId])];
  synchronizeActiveSystemSummary(next);
  recalculateSectorAggregates(next);
  processUniverseHistory(next);
  return next;
}

export function stepSectorUniverse(
  state: SectorUniverseState,
  tickCount: number,
): SectorUniverseState {
  if (tickCount <= 0) {
    return state;
  }

  const next = hydrateSectorUniverseState(state);

  for (let tickIndex = 0; tickIndex < tickCount; tickIndex += 1) {
    next.simulationTimeHours += 1;
    regenerateCommandBudget(next.commandBudget, 1);

    if (next.activeSystemState) {
      next.activeSystemState = stepStarSystem(next.activeSystemState, 1);
      next.activeSystemId = next.activeSystemState.id;
      synchronizeActiveSystemSummary(next);
    }

    stepSectorTransits(next);
    stepSummarySystems(next);

    if (next.simulationTimeHours % 36 === 0) {
      spawnStrategicTransit(next);
    }

    recalculateSectorAggregates(next);
    trimSectorHistory(next);
    processUniverseHistory(next);
  }

  return next;
}

export function reconcileSectorUniverseAfterDetailMutation(
  state: SectorUniverseState,
): SectorUniverseState {
  const next = state;

  if (!next.activeSystemState) {
    refreshSummaryCacheFlags(next);
    recalculateSectorAggregates(next);
    trimSectorHistory(next);
    processUniverseHistory(next);
    return next;
  }

  next.activeSystemId = next.activeSystemState.id;
  recalculateFactionSummaries(next.activeSystemState);
  synchronizeActiveSystemSummary(next);
  recalculateSectorAggregates(next);
  trimSectorHistory(next);
  processUniverseHistory(next);
  return next;
}

export function recalculateSectorAggregates(state: SectorUniverseState): void {
  const factionTemplates = buildFactionTemplateMap(state);
  state.factions = [...factionTemplates.values()].map((template) =>
    buildAggregatedFactionSummary(template, state.systems),
  );
  state.diplomacy = buildSectorDiplomacy(state);

  for (const faction of state.factions) {
    faction.conflictStance =
      state.diplomacy.find(
        (relation) =>
          relation.factionAId === faction.id || relation.factionBId === faction.id,
      )?.conflictState ?? "peace";
  }
}

function buildMissingSectorActionPreview(input: SectorActionInput): SectorActionPreviewResult {
  const budget = createDefaultCommandBudget();

  return {
    actionId: input.actionId,
    actionName: input.actionId,
    systemId: input.systemId,
    targetName: "Unknown system",
    valid: false,
    summary: "Unknown command.",
    detail: "That sector command is not registered.",
    durationHours: 0,
    cooldownRemainingHours: 0,
    cost: [],
    budget,
    affordable: false,
    disabledReason: "Unknown command.",
    expectedEffects: [],
    warnings: [],
  };
}

function buildSectorActionPreview(
  summary: SectorSystemSummaryRecord,
  definition: SectorActionDefinition,
  budget: CommandBudgetState,
): SectorActionPreviewResult {
  const cooldownRemainingHours = getSectorActionCooldownRemaining(summary, definition);
  const affordable = canAffordCommandCost(budget, definition.cost);
  const valid = cooldownRemainingHours <= 0 && affordable;
  const expectedEffects = buildSectorActionExpectedEffects(definition.id);
  const warnings = buildSectorActionWarnings(summary, definition.id);
  const missingCost = getMissingCommandCost(budget, definition.cost);
  const disabledReason =
    cooldownRemainingHours > 0
      ? "This command is already active on the selected system."
      : missingCost.length > 0
        ? `Need ${missingCost.map((entry) => `${entry.amount.toFixed(1)} more ${budget[entry.resource].label}`).join(", ")}.`
        : null;

  return {
    actionId: definition.id,
    actionName: definition.displayName,
    systemId: summary.id,
    targetName: summary.name,
    valid,
    summary: valid
      ? `${definition.displayName} can be issued at ${summary.name}.`
      : `${definition.displayName} is already active at ${summary.name}.`,
    detail: valid
      ? `${definition.description} Effects persist for ${(definition.durationHours / 24).toFixed(1)} days.`
      : cooldownRemainingHours > 0
        ? `The current order has ${(cooldownRemainingHours / 24).toFixed(1)} days remaining before it can be refreshed cleanly.`
        : "The sector command reserve is too low to issue this order right now.",
    durationHours: definition.durationHours,
    cooldownRemainingHours,
    cost: definition.cost.map((entry) => ({ ...entry })),
    budget: cloneCommandBudget(budget),
    affordable,
    disabledReason,
    expectedEffects,
    warnings,
  };
}

function getSectorActionCooldownRemaining(
  summary: SectorSystemSummaryRecord,
  definition: SectorActionDefinition,
): number {
  const activeModifier = summary.activeModifiers.find(
    (modifier) => modifier.id === getSectorActionModifierId(summary.id, definition.id),
  );

  return Math.max(activeModifier?.remainingHours ?? 0, 0);
}

function getSectorActionModifierId(systemId: string, actionId: SectorActionId): string {
  return `sector-action-${actionId}-${systemId}`;
}

function buildSectorActionExpectedEffects(
  actionId: SectorActionId,
): SectorActionPreviewEffect[] {
  switch (actionId) {
    case "reliefConvoy":
      return [
        { label: "Prosperity pressure", value: "+10%", tone: "positive" },
        { label: "Trade flow", value: "+12%", tone: "positive" },
        { label: "Instability pressure", value: "-8%", tone: "positive" },
        { label: "Population momentum", value: "+0.2% now", tone: "positive" },
      ];
    case "stabilizeFrontier":
      return [
        { label: "Instability pressure", value: "-18%", tone: "positive" },
        { label: "Local stability now", value: "+4.5%", tone: "positive" },
        { label: "Security presence", value: "+4%", tone: "positive" },
      ];
    case "signalSurvey":
      return [
        { label: "Relic interest", value: "+6% now", tone: "positive" },
        { label: "Salvage interest", value: "+5% now", tone: "positive" },
        { label: "Hotspot attention", value: "+5% now", tone: "positive" },
        { label: "Trade/research pull", value: "+6%", tone: "positive" },
      ];
    case "militaryAdvisors":
      return [
        { label: "Fleet presence", value: "+18%", tone: "positive" },
        { label: "Dominant fleet strength", value: "+12 now", tone: "positive" },
        { label: "Instability pressure", value: "+5%", tone: "negative" },
      ];
  }
}

function buildSectorActionWarnings(
  summary: SectorSystemSummaryRecord,
  actionId: SectorActionId,
): string[] {
  const warnings: string[] = [];

  if (actionId === "militaryAdvisors") {
    warnings.push("Militarizing a system can raise political strain.");
  }

  if (actionId === "reliefConvoy" && summary.conflictState === "openConflict") {
    warnings.push("Open conflict can make relief logistics fragile.");
  }

  if (actionId === "signalSurvey" && summary.dangerScore >= 0.25) {
    warnings.push("Historical danger makes survey crews more exposed.");
  }

  return warnings;
}

function buildSectorActionReceiptFromPreview(
  preview: SectorActionPreviewResult,
  ok: boolean,
  eventIds: string[],
  modifierIds: string[],
  budget: CommandBudgetState = preview.budget,
): SectorActionReceipt {
  return {
    ok,
    actionId: preview.actionId,
    actionName: preview.actionName,
    systemId: preview.systemId,
    targetName: preview.targetName,
    summary: ok
      ? `${preview.actionName} active at ${preview.targetName}.`
      : `${preview.actionName} was not issued.`,
    detail: ok
      ? `${preview.expectedEffects.map((effect) => `${effect.label} ${effect.value}`).join(", ")}.`
      : preview.disabledReason ?? preview.detail,
    durationHours: preview.durationHours,
    cooldownRemainingHours: ok ? preview.durationHours : preview.cooldownRemainingHours,
    cost: preview.cost.map((entry) => ({ ...entry })),
    budget: cloneCommandBudget(budget),
    appliedEffects: preview.expectedEffects,
    warnings: preview.warnings,
    eventIds,
    modifierIds,
  };
}

function buildSectorActionModifier(
  summary: SectorSystemSummaryRecord,
  definition: SectorActionDefinition,
  currentTimeHours: number,
): SectorSystemModifierRecord {
  return {
    id: getSectorActionModifierId(summary.id, definition.id),
    label: definition.displayName,
    reason: `${definition.displayName} was ordered on day ${(currentTimeHours / 24).toFixed(1)}.`,
    sourceType: "event",
    sourceId: `sector-action:${definition.id}`,
    remainingHours: definition.durationHours,
    targetKind: "sectorSystem",
    targetId: summary.id,
    stackMode: "refresh",
    tags: ["sector", "command", definition.id],
    effects: createSectorSystemModifierEffects(getSectorActionEffects(definition.id)),
  };
}

function getSectorActionEffects(
  actionId: SectorActionId,
): Partial<SectorSystemModifierRecord["effects"]> {
  switch (actionId) {
    case "reliefConvoy":
      return {
        prosperity: 0.1,
        instability: -0.08,
        trade: 0.12,
        growth: 0.08,
        influence: 0.02,
      };
    case "stabilizeFrontier":
      return {
        instability: -0.18,
        fleetPresence: 0.04,
        influence: 0.06,
      };
    case "signalSurvey":
      return {
        prosperity: 0.04,
        trade: 0.06,
        growth: 0.02,
      };
    case "militaryAdvisors":
      return {
        fleetPresence: 0.18,
        instability: 0.05,
        influence: 0.08,
      };
  }
}

function applyImmediateSectorActionEffects(
  summary: SectorSystemSummaryRecord,
  actionId: SectorActionId,
): void {
  switch (actionId) {
    case "reliefConvoy":
      summary.prosperity = clamp(summary.prosperity + 0.025, 0.04, 0.98);
      summary.instability = clamp(summary.instability - 0.02, 0.02, 0.98);
      summary.tradeImportance = clamp(summary.tradeImportance + 0.025, 0.05, 1);
      summary.totalPopulation = Math.round(summary.totalPopulation * 1.002);
      break;
    case "stabilizeFrontier":
      summary.instability = clamp(summary.instability - 0.045, 0.02, 0.98);
      summary.strategicImportanceTags = [
        ...new Set([...summary.strategicImportanceTags, "stabilized corridor"]),
      ].slice(0, 4);
      break;
    case "signalSurvey":
      summary.relicInterest = clamp(summary.relicInterest + 0.06, 0, 1);
      summary.salvageInterest = clamp(summary.salvageInterest + 0.05, 0, 1);
      summary.historicalHotspotScore = clamp(summary.historicalHotspotScore + 0.05, 0, 1);
      summary.worthAttention = true;
      summary.knownForTags = [...new Set([...summary.knownForTags, "survey target"])].slice(0, 4);
      summary.strategicImportanceTags = [
        ...new Set([...summary.strategicImportanceTags, "survey focus"]),
      ].slice(0, 4);
      break;
    case "militaryAdvisors": {
      const dominantFactionId = summary.factionPresence[0]?.factionId;
      const existingFleet = dominantFactionId
        ? summary.fleetPresence.find((presence) => presence.factionId === dominantFactionId)
        : summary.fleetPresence[0];
      if (existingFleet) {
        existingFleet.strength += 12;
        existingFleet.count = Math.max(existingFleet.count, 1);
      } else if (dominantFactionId) {
        summary.fleetPresence.push({
          factionId: dominantFactionId,
          strength: 12,
          count: 1,
        });
      }
      summary.instability = clamp(summary.instability + 0.015, 0.02, 0.98);
      summary.fleetPresence.sort((left, right) => right.strength - left.strength);
      break;
    }
  }
}

function buildSectorActionEventInput(
  summary: SectorSystemSummaryRecord,
  definition: SectorActionDefinition,
): {
  title: string;
  detail: string;
  severity: HistoryEvent["severity"];
  tags: string[];
  involvedFactionIds: string[];
  cause: string;
} {
  const dominantFactionId = summary.factionPresence[0]?.factionId;
  const severity: HistoryEvent["severity"] =
    definition.id === "militaryAdvisors" ? "warning" : "info";

  return {
    title: `${definition.displayName} Ordered at ${summary.name}`,
    detail: definition.description,
    severity,
    tags: ["sector", "command", definition.id],
    involvedFactionIds: dominantFactionId ? [dominantFactionId] : [],
    cause: "A player-issued sector command applied a temporary strategic modifier.",
  };
}

function downgradeActiveSystem(state: SectorUniverseState): void {
  if (!state.activeSystemState || !state.activeSystemId) {
    return;
  }

  synchronizeActiveSystemSummary(state);
  upsertDetailedCache(state, {
    systemId: state.activeSystemId,
    lastDetailedAtHours: state.simulationTimeHours,
    state: structuredClone(state.activeSystemState),
  });
  state.activeSystemState = null;
  state.activeSystemId = null;
  refreshSummaryCacheFlags(state);
}

function synchronizeActiveSystemSummary(state: SectorUniverseState): void {
  if (!state.activeSystemState) {
    refreshSummaryCacheFlags(state);
    return;
  }

  const index = state.systems.findIndex((summary) => summary.id === state.activeSystemState?.id);

  if (index < 0) {
    return;
  }

  state.activeSystemId = state.activeSystemState.id;
  const previous = state.systems[index]!;
  const summary = syncSectorSystemSummaryFromDetailed(previous, state.activeSystemState);
  summary.detailCacheState = "active";
  summary.lastDetailedSyncHours = state.simulationTimeHours;
  summary.visited = true;
  state.systems[index] = summary;
  state.visitedSystemIds = [...new Set([...state.visitedSystemIds, summary.id])];
  mergeSystemHeadlinesIntoSectorHistory(state, summary.recentHeadlines);
  refreshSummaryCacheFlags(state);
}

function refreshSummaryCacheFlags(state: SectorUniverseState): void {
  const cachedIds = new Set(state.cachedDetailedSystems.map((cache) => cache.systemId));

  for (const summary of state.systems) {
    if (summary.id === state.activeSystemId && state.activeSystemState) {
      summary.detailCacheState = "active";
      summary.visited = true;
      continue;
    }

    summary.detailCacheState = cachedIds.has(summary.id) ? "cached" : "none";
    if (state.visitedSystemIds.includes(summary.id)) {
      summary.visited = true;
    }
  }
}

function stepSummarySystems(state: SectorUniverseState): void {
  const relation = state.diplomacy[0];

  for (const summary of state.systems) {
    if (summary.id === state.activeSystemId && state.activeSystemState) {
      continue;
    }

    const previousProsperity = summary.prosperity;
    const previousInstability = summary.instability;
    const previousConflict = summary.conflictState;
    const previousDominant = summary.factionPresence[0]?.factionId ?? null;
    const connections = getConnectionsForSystem(state.connections, summary.id);
    const tradeSupport = average(
      connections.map((connection) => connection.tradeWeight * (1 - connection.danger * 0.45)),
    );
    const resourceSupport = average(Object.values(summary.strategicResourceSummary));
    const contestedness = getSystemContestedness(summary);
    const modifierEffects = aggregateSummaryModifierEffects(summary.activeModifiers);
    const historicalEffects = summary.historicalEffects;

    summary.activeModifiers = ageSummaryModifiers(summary.activeModifiers);
    applyNeighborInfluence(state, summary, modifierEffects.influence);

    const growthRate =
      0.00003 +
      (summary.prosperity - summary.instability) * 0.00008 +
      resourceSupport * 0.00005 +
      tradeSupport * 0.00004 +
      historicalEffects.growth * 0.00006 +
      historicalEffects.migrationAppeal * 0.00004 -
      historicalEffects.danger * 0.00003 +
      modifierEffects.growth * 0.00006 -
      contestedness * 0.00005;
    summary.totalPopulation = Math.max(
      18_000,
      Math.round(summary.totalPopulation * (1 + clamp(growthRate, -0.00018, 0.00022))),
    );

    summary.prosperity = clamp(
      summary.prosperity +
        (resourceSupport - 0.45) * 0.0018 +
        tradeSupport * 0.0014 +
        historicalEffects.prosperity * 0.0022 +
        historicalEffects.researchAttraction * 0.0012 +
        historicalEffects.extractionPressure * 0.0008 -
        historicalEffects.danger * 0.001 -
        historicalEffects.piracyPressure * 0.001 +
        modifierEffects.prosperity * 0.0026 -
        summary.instability * 0.0013 -
        (relation?.tension ?? 0.35) * 0.0007,
      0.04,
      0.98,
    );
    summary.instability = clamp(
      summary.instability +
        Math.max(0, 0.38 - resourceSupport) * 0.0019 +
        Math.max(0, 0.34 - tradeSupport) * 0.0015 +
        contestedness * 0.0018 +
        historicalEffects.instability * 0.0028 +
        historicalEffects.unrestSensitivity * 0.0018 +
        historicalEffects.piracyPressure * 0.0015 +
        historicalEffects.danger * 0.0012 -
        historicalEffects.memorialValue * 0.0005 +
        modifierEffects.instability * 0.0028 -
        summary.prosperity * 0.0014,
      0.02,
      0.98,
    );
    summary.tradeImportance = clamp(
      summary.tradeImportance +
        (tradeSupport - 0.28) * 0.0016 +
        historicalEffects.trade * 0.0022 +
        historicalEffects.salvageInterest * 0.0008 +
        historicalEffects.relicInterest * 0.001 +
        historicalEffects.migrationAppeal * 0.0006 -
        historicalEffects.danger * 0.0014 -
        historicalEffects.piracyPressure * 0.001 +
        modifierEffects.trade * 0.0024 -
        summary.instability * 0.0012,
      0.05,
      1,
    );

    updateFleetPresence(
      summary,
      contestedness,
      modifierEffects.fleetPresence,
      historicalEffects.militarization + historicalEffects.danger * 0.4,
      relation,
    );
    summary.conflictState = deriveSectorSystemConflictState(summary, relation);
    summary.colonized = summary.totalPopulation > 0;
    summary.classTags = buildDynamicClassTags(summary);
    summary.anomalyFlags = buildDynamicAnomalyFlags(summary);

    emitSummaryEvents(state, {
      summary,
      previousProsperity,
      previousInstability,
      previousConflict,
      previousDominant,
      tradeSupport,
      modifierEffects,
    });
  }
}

function stepSectorTransits(state: SectorUniverseState): void {
  const remaining: SectorTransitRecord[] = [];

  for (const transit of state.transits) {
    const nextTransit = {
      ...transit,
      remainingHours: transit.remainingHours - 1,
    };

    if (nextTransit.remainingHours > 0) {
      remaining.push(nextTransit);
      continue;
    }

    const destination = state.systems.find((summary) => summary.id === transit.toSystemId);
    if (!destination) {
      continue;
    }

    applyTransitArrival(destination, transit);

    if (shouldEmitSectorEvent(state, `transit-arrival::${destination.id}::${transit.factionId}`, 18)) {
      pushSectorEvent(state, destination, {
        title:
          transit.purpose === "reinforcement"
            ? `${transit.label} Reaches ${destination.name}`
            : `${transit.label} Docks in ${destination.name}`,
        detail:
          transit.purpose === "reinforcement"
            ? `${transit.label} arrived from ${resolveSystemName(state, transit.fromSystemId)} and thickened the local posture.`
            : `${transit.label} completed its run into ${destination.name}, slightly easing local strain.`,
        severity: transit.purpose === "reinforcement" ? "warning" : "info",
        tags: ["sector", "transit", transit.purpose],
        involvedFactionIds: [transit.factionId],
        cause: "Inter-system movement resolved at sector scale.",
      });
    }
  }

  state.transits = remaining;
}

function spawnStrategicTransit(state: SectorUniverseState): void {
  if (state.connections.length === 0 || state.transits.length >= 4) {
    return;
  }

  const random = createPrng(composeSeed(state.seed, "sector-transit", state.simulationTimeHours));
  const destination = [...state.systems]
    .filter((summary) => summary.id !== state.activeSystemId)
    .sort((left, right) => systemPressureScore(right) - systemPressureScore(left))[0];

  if (!destination) {
    return;
  }

  const dominantFactionId = destination.factionPresence[0]?.factionId;
  const sourceCandidate = getConnectionsForSystem(state.connections, destination.id)
    .map((connection) => ({
      connection,
      summary: findOtherSystem(state.systems, connection, destination.id),
    }))
    .filter(
      (
        entry,
      ): entry is { connection: SectorConnectionRecord; summary: SectorSystemSummaryRecord } =>
        Boolean(entry.summary),
    )
    .sort((left, right) => right.connection.tradeWeight - left.connection.tradeWeight)[0];

  if (!sourceCandidate || !dominantFactionId) {
    return;
  }

  const isReinforcement =
    destination.conflictState === "skirmish" || destination.conflictState === "openConflict";
  const totalHours = Math.max(18, Math.round(sourceCandidate.connection.distance * 26));
  const strength = Math.round(
    (isReinforcement ? 20 : 12) +
      destination.tradeImportance * 16 +
      getSystemContestedness(destination) * 20 +
      random.float(0, 6),
  );
  const count = isReinforcement ? 2 : 1;

  state.transits.push({
    id: `transit-${state.simulationTimeHours}-${state.nextEventSequence}`,
    fromSystemId: sourceCandidate.summary.id,
    toSystemId: destination.id,
    factionId: dominantFactionId,
    strength,
    count,
    remainingHours: totalHours,
    totalHours,
    purpose: isReinforcement ? "reinforcement" : "convoy",
    label: isReinforcement ? "Border Reinforcement" : "Long-haul Convoy",
  });
}

function emitSummaryEvents(
  state: SectorUniverseState,
  context: {
    summary: SectorSystemSummaryRecord;
    previousProsperity: number;
    previousInstability: number;
    previousConflict: ConflictState;
    previousDominant: string | null;
    tradeSupport: number;
    modifierEffects: ReturnType<typeof aggregateSummaryModifierEffects>;
  },
): void {
  const {
    summary,
    previousProsperity,
    previousInstability,
    previousConflict,
    previousDominant,
    tradeSupport,
    modifierEffects,
  } = context;
  const dominantFactionId = summary.factionPresence[0]?.factionId;

  if (
    summary.instability >= 0.62 &&
    previousInstability < 0.62 &&
    shouldEmitSectorEvent(state, `instability::${summary.id}`, 48)
  ) {
    pushSectorEvent(state, summary, {
      title: `${summary.name} Falls into Scarcity Crisis`,
      detail: `${summary.name} tipped into open strategic strain as shortages, weak trade support, and political friction compounded.`,
      severity: "major",
      tags: ["sector", "scarcity", "instability"],
      involvedFactionIds: dominantFactionId ? [dominantFactionId] : [],
      cause: `Instability rose past the crisis threshold while trade support sat at ${tradeSupport.toFixed(2)}.`,
    });
  }

  if (
    summary.prosperity >= 0.72 &&
    previousProsperity < 0.72 &&
    shouldEmitSectorEvent(state, `prosperity::${summary.id}`, 72)
  ) {
    pushSectorEvent(state, summary, {
      title: `${summary.name} Enters a Prosperity Run`,
      detail: `${summary.name} has become one of the sector's more desirable nodes, drawing traffic, investment, and new civic confidence.`,
      severity: "info",
      tags: ["sector", "prosperity", "trade"],
      involvedFactionIds: dominantFactionId ? [dominantFactionId] : [],
      cause: "Trade support and local output stayed positive long enough for prosperity to compound.",
    });
  }

  if (
    summary.conflictState !== previousConflict &&
    shouldEmitSectorEvent(state, `conflict::${summary.id}`, 24)
  ) {
    pushSectorEvent(state, summary, {
      title:
        summary.conflictState === "openConflict"
          ? `Major Battle Reported in ${summary.name}`
          : summary.conflictState === "skirmish"
            ? `Skirmish Reports Spread from ${summary.name}`
            : summary.conflictState === "standoff"
              ? `Border Incident at ${summary.name}`
              : `${summary.name} Briefly Cools`,
      detail:
        summary.conflictState === "peace"
          ? `${summary.name} has eased back from the brink for now, though the route remains tense.`
          : `${summary.name} has become a fresh flashpoint where fleet posture and faction pressure are hardening.`,
      severity:
        summary.conflictState === "openConflict" || summary.conflictState === "skirmish"
          ? "major"
          : "warning",
      tags: ["sector", "conflict", summary.conflictState],
      involvedFactionIds: summary.factionPresence.slice(0, 2).map((entry) => entry.factionId),
      cause: `The local conflict posture changed from ${previousConflict} to ${summary.conflictState}.`,
    });
  }

  if (
    dominantFactionId &&
    previousDominant &&
    dominantFactionId !== previousDominant &&
    shouldEmitSectorEvent(state, `dominance-shift::${summary.id}`, 96)
  ) {
    pushSectorEvent(state, summary, {
      title: `Influence Shifts Across ${summary.name}`,
      detail: `${summary.name} has slipped into a different sphere of influence as population, trade, and fleet posture drifted.`,
      severity: "warning",
      tags: ["sector", "influence", "frontier"],
      involvedFactionIds: [previousDominant, dominantFactionId],
      cause: "A new dominant faction pushed past its rival in local influence.",
    });
  }

  if (
    modifierEffects.trade > 0.18 &&
    shouldEmitSectorEvent(state, `modifier-trade::${summary.id}`, 72)
  ) {
    pushSectorEvent(state, summary, {
      title: `${summary.name} Draws a Strategic Rush`,
      detail: `A temporary windfall or intervention has made ${summary.name} unusually attractive to merchants and power brokers.`,
      severity: "info",
      tags: ["sector", "modifier", "resource"],
      involvedFactionIds: summary.factionPresence.slice(0, 2).map((entry) => entry.factionId),
      cause: "Active sector modifiers strongly favored trade and prosperity.",
    });
  }
}

function applyNeighborInfluence(
  state: SectorUniverseState,
  summary: SectorSystemSummaryRecord,
  modifierInfluence: number,
): void {
  const pressureByFaction = new Map<string, number>();

  for (const connection of getConnectionsForSystem(state.connections, summary.id)) {
    const neighbor = findOtherSystem(state.systems, connection, summary.id);

    if (!neighbor) {
      continue;
    }

    for (const presence of neighbor.factionPresence) {
      const support =
        presence.influence * connection.tradeWeight * (1 - connection.danger * 0.35) * 0.01;
      pressureByFaction.set(
        presence.factionId,
        (pressureByFaction.get(presence.factionId) ?? 0) + support,
      );
    }
  }

  for (const [factionId, pressure] of pressureByFaction) {
    const existing = summary.factionPresence.find((presence) => presence.factionId === factionId);

    if (existing) {
      existing.influence = clamp(
        existing.influence +
          pressure +
          modifierInfluence * 0.0008 -
          summary.instability * 0.0008 +
          summary.prosperity * 0.0005,
        0.02,
        1.8,
      );
      continue;
    }

    if (pressure > 0.018) {
      summary.factionPresence.push({
        factionId,
        influence: clamp(pressure, 0.02, 0.16),
        colonyCount: 0,
        fleetStrength: 0,
        fleetCount: 0,
      });
    }
  }

  summary.factionPresence.sort((left, right) => right.influence - left.influence);
}

function updateFleetPresence(
  summary: SectorSystemSummaryRecord,
  contestedness: number,
  modifierFleetPresence: number,
  historicalFleetBias: number,
  relation: DiplomacyRelationRecord | undefined,
): void {
  const conflictBias =
    summary.conflictState === "openConflict"
      ? 1
      : summary.conflictState === "skirmish"
        ? 0.72
        : summary.conflictState === "standoff"
          ? 0.36
          : 0.12;
  const sectorPressure = relation?.tension ?? 0.35;

  for (const presence of summary.fleetPresence) {
    const growth =
      conflictBias * 0.45 +
      contestedness * 0.32 +
      modifierFleetPresence * 0.4 +
      historicalFleetBias * 0.28 +
      sectorPressure * 0.18;
    const decay = summary.instability * 0.16 + Math.max(0, 0.26 - summary.tradeImportance) * 0.08;
    presence.strength = Math.max(
      4,
      Math.round(presence.strength * (1 + clamp((growth - decay) * 0.0018, -0.003, 0.004))),
    );
    presence.count = Math.max(
      1,
      Math.round(presence.count + clamp((growth - decay) * 0.08, -0.12, 0.15)),
    );
  }

  summary.fleetPresence.sort((left, right) => right.strength - left.strength);
}

function deriveSectorSystemConflictState(
  summary: SectorSystemSummaryRecord,
  relation: DiplomacyRelationRecord | undefined,
): ConflictState {
  const contestedness = getSystemContestedness(summary);
  const topFleet = summary.fleetPresence[0]?.strength ?? 0;
  const rivalFleet = summary.fleetPresence[1]?.strength ?? 0;
  const fleetParity = clamp(
    1 - Math.abs(topFleet - rivalFleet) / Math.max(topFleet + rivalFleet, 1),
    0,
    1,
  );
  const tension = relation?.tension ?? 0.35;
  const score =
    contestedness * 0.4 +
    summary.instability * 0.22 +
    fleetParity * 0.18 +
    tension * 0.22 +
    (summary.tradeImportance > 0.55 ? 0.05 : 0);

  if (score >= 0.82) {
    return "openConflict";
  }
  if (score >= 0.58) {
    return "skirmish";
  }
  if (score >= 0.36) {
    return "standoff";
  }
  return "peace";
}

function buildSectorDiplomacy(state: SectorUniverseState): DiplomacyRelationRecord[] {
  if (state.factions.length < 2) {
    return [];
  }

  const [left, right] = state.factions;
  const contestedSystems = state.systems.filter((summary) => getSystemContestedness(summary) >= 0.42);
  const activeFronts = state.systems
    .filter(
      (summary) =>
        summary.conflictState === "openConflict" || summary.conflictState === "skirmish",
    )
    .map((summary) => summary.name)
    .slice(0, 6);
  const tradeDependency = clamp(
    average(
      state.connections.map((connection) => connection.tradeWeight * (1 - connection.danger * 0.35)),
    ),
    0,
    1,
  );
  const instability = average(state.systems.map((summary) => summary.instability));
  const battleHeadlinePressure =
    state.history
      .slice(0, 16)
      .filter((event) => event.tags.includes("battle") || event.tags.includes("conflict")).length /
    16;
  const blockadePressure = clamp(
    average(
      state.systems.map((summary) =>
        summary.conflictState === "peace" ? 0 : summary.tradeImportance * 0.65,
      ),
    ),
    0,
    1,
  );
  const tension = clamp(
    0.18 +
      contestedSystems.length * 0.075 +
      activeFronts.length * 0.09 +
      instability * 0.24 +
      blockadePressure * 0.18 +
      battleHeadlinePressure * 0.14,
    0,
    1,
  );
  const rivalry = clamp(
    0.22 +
      contestedSystems.length * 0.06 +
      activeFronts.length * 0.08 +
      battleHeadlinePressure * 0.12,
    0,
    1,
  );
  const trust = clamp(0.52 + tradeDependency * 0.18 - tension * 0.42 - rivalry * 0.22, 0, 1);
  const relationScore = Math.round((trust - tension - rivalry * 0.4 + tradeDependency * 0.16) * 100);
  const incidentLevel = clamp(
    contestedSystems.length * 0.07 + battleHeadlinePressure * 0.1 + instability * 0.18,
    0,
    1,
  );
  const conflictState =
    tension >= 0.8
      ? "openConflict"
      : tension >= 0.58
        ? "skirmish"
        : tension >= 0.36
          ? "standoff"
          : "peace";

  return [
    {
      id: `${left!.id}::${right!.id}`,
      factionAId: left!.id,
      factionBId: right!.id,
      relationScore,
      tension,
      trust,
      rivalry,
      tradeDependency,
      conflictState,
      blockadePressure,
      incidentLevel,
      activeFronts,
      pressureBreakdown: [
        {
          label: "Contested systems",
          value: clamp(contestedSystems.length / Math.max(state.systems.length, 1), 0, 1),
          detail: `${contestedSystems.length} systems currently sit under meaningfully split influence.`,
        },
        {
          label: "Trade entanglement",
          value: tradeDependency,
          detail: "Shared routes still tie the rivals together even while hostility grows.",
        },
        {
          label: "Instability spillover",
          value: instability,
          detail: "Sector-wide scarcity and unrest keep feeding fresh diplomatic pressure.",
        },
      ],
    },
  ];
}

function alignDetailedSystemToSummaryTime(
  detail: StarSystemState,
  currentTimeHours: number,
): StarSystemState {
  const next = structuredClone(detail) as StarSystemState;
  const elapsedHours = Math.max(Math.floor(currentTimeHours - next.simulationTimeHours), 0);

  next.simulationTimeHours = currentTimeHours;
  next.systemModifiers = ageDetailedModifiers(next.systemModifiers, elapsedHours);
  next.fleetModifiers = ageDetailedModifiers(next.fleetModifiers, elapsedHours);

  for (const colony of next.colonies) {
    colony.eventModifiers = ageDetailedModifiers(colony.eventModifiers, elapsedHours);
  }

  stepBattleRecords(next);
  recalculateFactionSummaries(next);
  next.history.sort((left, right) => right.timeHours - left.timeHours);
  return next;
}

function buildFactionTemplateMap(state: SectorUniverseState): Map<string, FactionSummary> {
  const templates = new Map<string, FactionSummary>();
  const candidates = [
    ...(state.activeSystemState?.factions ?? []),
    ...state.factions,
    ...state.cachedDetailedSystems.flatMap((cache) => cache.state.factions),
  ];

  for (const faction of candidates) {
    if (!templates.has(faction.id)) {
      templates.set(faction.id, hydrateFactionSummary(faction));
    }
  }

  return templates;
}

function buildAggregatedFactionSummary(
  template: FactionSummary,
  systems: SectorSystemSummaryRecord[],
): FactionSummary {
  const relevantSystems = systems.filter((summary) =>
    summary.factionPresence.some((presence) => presence.factionId === template.id),
  );
  const totalPopulation = relevantSystems.reduce((total, summary) => {
    return total + summary.totalPopulation * getFactionPopulationShare(summary, template.id);
  }, 0);
  const averageProsperity =
    relevantSystems.reduce((total, summary) => total + summary.prosperity, 0) /
    Math.max(relevantSystems.length, 1);
  const averageStability =
    relevantSystems.reduce((total, summary) => total + (1 - summary.instability), 0) /
    Math.max(relevantSystems.length, 1);
  const navalReadiness =
    relevantSystems.reduce((total, summary) => {
      const fleetPresence = summary.fleetPresence.find((entry) => entry.factionId === template.id);
      return total + clamp((fleetPresence?.strength ?? 0) / 120, 0, 1);
    }, 0) / Math.max(relevantSystems.length, 1);

  return {
    ...template,
    colonyIds: relevantSystems.map((summary) => summary.id),
    totalPopulation: Math.round(totalPopulation),
    averageProsperity: clamp(averageProsperity, 0, 1),
    averageStability: clamp(averageStability, 0, 1),
    pressureSummary: buildSectorFactionPressures(relevantSystems),
    fleetIds: relevantSystems
      .filter((summary) => summary.fleetPresence.some((entry) => entry.factionId === template.id))
      .map((summary) => `${summary.id}::fleet-presence`),
    navalReadiness: clamp(navalReadiness, 0, 1),
    conflictStance: "peace",
  };
}

function hydrateSystemSummary(summary: SectorSystemSummaryRecord): SectorSystemSummaryRecord {
  return {
    ...summary,
    position: { ...summary.position },
    classTags: [...summary.classTags],
    factionPresence: summary.factionPresence.map((presence) => ({ ...presence })),
    fleetPresence: summary.fleetPresence.map((presence) => ({ ...presence })),
    strategicResourceSummary: { ...summary.strategicResourceSummary },
    strategicImportanceTags: [...summary.strategicImportanceTags],
    anomalyFlags: [...summary.anomalyFlags],
    activeModifiers: summary.activeModifiers.map((modifier) => ({
      ...modifier,
      tags: [...modifier.tags],
      effects: { ...modifier.effects },
    })),
    recentHeadlines: hydrateHistoryEvents(summary.recentHeadlines ?? []),
    detailCacheState: summary.detailCacheState ?? "none",
    lastDetailedSyncHours: summary.lastDetailedSyncHours ?? 0,
    visited: summary.visited ?? false,
    historicalSummary:
      summary.historicalSummary ?? `${summary.name} has not yet accumulated a defining legend.`,
    knownForTags: [...(summary.knownForTags ?? [])],
    legendIds: [...(summary.legendIds ?? [])],
    aftermathMarkerIds: [...(summary.aftermathMarkerIds ?? [])],
    chainIds: [...(summary.chainIds ?? [])],
    ruinMarkerIds: [...(summary.ruinMarkerIds ?? [])],
    historicalEffects: createHistoricalGameplayEffects(summary.historicalEffects ?? {}),
    historicalHooks: (summary.historicalHooks ?? []).map((hook) => ({
      ...hook,
      tags: [...hook.tags],
      effects: createHistoricalGameplayEffects(hook.effects),
    })),
    salvageInterest: summary.salvageInterest ?? 0,
    relicInterest: summary.relicInterest ?? 0,
    dangerScore: summary.dangerScore ?? 0,
    historicalHotspotScore: summary.historicalHotspotScore ?? 0,
    worthAttention: summary.worthAttention ?? false,
    placesOfInterest: (summary.placesOfInterest ?? []).map((point) => ({
      ...point,
      tags: [...point.tags],
    })),
  };
}

function hydrateFactionSummary(faction: FactionSummary): FactionSummary {
  return {
    ...faction,
    colonyIds: [...(faction.colonyIds ?? [])],
    pressureSummary: [...(faction.pressureSummary ?? [])],
    fleetIds: [...(faction.fleetIds ?? [])],
    ideologyProfile: { ...faction.ideologyProfile },
    baselineIdeology: { ...faction.baselineIdeology },
  };
}

function hydrateDiplomacy(relation: DiplomacyRelationRecord): DiplomacyRelationRecord {
  return {
    ...relation,
    activeFronts: [...(relation.activeFronts ?? [])],
    pressureBreakdown: relation.pressureBreakdown.map((pressure) => ({ ...pressure })),
  };
}

function hydrateSectorChronicle(
  chronicle: SectorUniverseState["sectorChronicle"] | undefined,
  state: SectorUniverseState,
): SectorUniverseState["sectorChronicle"] {
  const fallback = getSectorChronicle(state);

  if (!chronicle) {
    return fallback;
  }

  return {
    ...fallback,
    ...chronicle,
    knownForTags: [...(chronicle.knownForTags ?? fallback.knownForTags)],
    legendIds: [...(chronicle.legendIds ?? fallback.legendIds)],
    markerIds: [...(chronicle.markerIds ?? fallback.markerIds)],
    chainIds: [...(chronicle.chainIds ?? fallback.chainIds)],
    ruinMarkerIds: [...(chronicle.ruinMarkerIds ?? fallback.ruinMarkerIds)],
    salvageInterest: chronicle.salvageInterest ?? fallback.salvageInterest,
    relicInterest: chronicle.relicInterest ?? fallback.relicInterest,
    dangerScore: chronicle.dangerScore ?? fallback.dangerScore,
    hotspotScore: chronicle.hotspotScore ?? fallback.hotspotScore,
    historicalHooks: (chronicle.historicalHooks ?? fallback.historicalHooks).map((hook) => ({
      ...hook,
      tags: [...hook.tags],
      effects: createHistoricalGameplayEffects(hook.effects),
    })),
    unstableSystemIds: [...(chronicle.unstableSystemIds ?? fallback.unstableSystemIds)],
    risingFactionIds: [...(chronicle.risingFactionIds ?? fallback.risingFactionIds)],
    decliningFactionIds: [...(chronicle.decliningFactionIds ?? fallback.decliningFactionIds)],
    pointsOfInterest: (chronicle.pointsOfInterest ?? fallback.pointsOfInterest).map((point) => ({
      ...point,
      tags: [...point.tags],
    })),
    identitySummary: chronicle.identitySummary ?? fallback.identitySummary,
  };
}

function hydrateHistoryEvents(events: HistoryEvent[]): HistoryEvent[] {
  return events.map((event) => ({
    ...event,
    tags: [...event.tags],
    involvedFactionIds: [...(event.involvedFactionIds ?? [])],
    consequences: event.consequences?.map((entry) => ({ ...entry })),
  }));
}

function ageDetailedModifiers<TModifier extends TimedModifierRecord>(
  modifiers: TModifier[],
  elapsedHours: number,
): TModifier[] {
  if (elapsedHours <= 0) {
    return modifiers.map((modifier) => ({ ...modifier }));
  }

  return modifiers
    .map((modifier) => ({
      ...modifier,
      remainingHours: modifier.remainingHours - elapsedHours,
    }))
    .filter((modifier) => modifier.remainingHours > 0);
}

function upsertDetailedCache(state: SectorUniverseState, cacheRecord: CachedDetailedSystemRecord): void {
  const existingIndex = state.cachedDetailedSystems.findIndex(
    (entry) => entry.systemId === cacheRecord.systemId,
  );

  if (existingIndex >= 0) {
    state.cachedDetailedSystems[existingIndex] = {
      systemId: cacheRecord.systemId,
      lastDetailedAtHours: cacheRecord.lastDetailedAtHours,
      state: structuredClone(cacheRecord.state),
    };
  } else {
    state.cachedDetailedSystems.unshift({
      systemId: cacheRecord.systemId,
      lastDetailedAtHours: cacheRecord.lastDetailedAtHours,
      state: structuredClone(cacheRecord.state),
    });
  }

  state.cachedDetailedSystems.sort((left, right) => right.lastDetailedAtHours - left.lastDetailedAtHours);
  state.cachedDetailedSystems = state.cachedDetailedSystems.slice(0, MAX_CACHED_DETAILED_SYSTEMS);
}

function mergeSystemHeadlinesIntoSectorHistory(state: SectorUniverseState, headlines: HistoryEvent[]): void {
  const byId = new Map(state.history.map((event) => [event.id, event]));

  for (const event of headlines) {
    if (!byId.has(event.id)) {
      byId.set(event.id, structuredClone(event));
    }
  }

  state.history = [...byId.values()].sort((left, right) => right.timeHours - left.timeHours);
  trimSectorHistory(state);
}

function pushSectorEvent(
  state: SectorUniverseState,
  summary: SectorSystemSummaryRecord,
  input: {
    title: string;
    detail: string;
    severity: HistoryEvent["severity"];
    tags: string[];
    involvedFactionIds: string[];
    cause: string;
  },
): HistoryEvent {
  const event: HistoryEvent = {
    id: `sector-event-${state.nextEventSequence}`,
    timeHours: state.simulationTimeHours,
    title: input.title,
    detail: input.detail,
    severity: input.severity,
    tags: [...input.tags],
    locationEntityId: summary.id,
    locationName: summary.name,
    involvedFactionIds: [...input.involvedFactionIds],
    cause: input.cause,
    sourceType: "simulation",
    sourceId: "sector-summary",
  };
  state.nextEventSequence += 1;
  summary.recentHeadlines = [event, ...summary.recentHeadlines]
    .sort((left, right) => right.timeHours - left.timeHours)
    .slice(0, SYSTEM_HEADLINE_LIMIT);
  state.history.unshift(event);
  trimSectorHistory(state);
  return event;
}

function shouldEmitSectorEvent(state: SectorUniverseState, key: string, cooldownHours: number): boolean {
  const lastAt = state.eventCooldowns[key];

  if (typeof lastAt === "number" && state.simulationTimeHours - lastAt < cooldownHours) {
    return false;
  }

  state.eventCooldowns[key] = state.simulationTimeHours;
  return true;
}

function trimSectorHistory(state: SectorUniverseState): void {
  state.history = state.history
    .sort((left, right) => right.timeHours - left.timeHours)
    .slice(0, SECTOR_HISTORY_LIMIT);
}

function getConnectionsForSystem(connections: SectorConnectionRecord[], systemId: string): SectorConnectionRecord[] {
  return connections.filter(
    (connection) => connection.fromSystemId === systemId || connection.toSystemId === systemId,
  );
}

function findOtherSystem(
  systems: SectorSystemSummaryRecord[],
  connection: SectorConnectionRecord,
  systemId: string,
): SectorSystemSummaryRecord | undefined {
  const otherId =
    connection.fromSystemId === systemId ? connection.toSystemId : connection.fromSystemId;
  return systems.find((summary) => summary.id === otherId);
}

function resolveSystemName(state: SectorUniverseState, systemId: string): string {
  return state.systems.find((summary) => summary.id === systemId)?.name ?? systemId;
}

function applyTransitArrival(summary: SectorSystemSummaryRecord, transit: SectorTransitRecord): void {
  const fleetPresence = summary.fleetPresence.find((entry) => entry.factionId === transit.factionId);
  if (fleetPresence) {
    fleetPresence.strength += transit.strength;
    fleetPresence.count += transit.count;
  } else {
    summary.fleetPresence.push({
      factionId: transit.factionId,
      strength: transit.strength,
      count: transit.count,
    });
  }

  const influencePresence = summary.factionPresence.find((entry) => entry.factionId === transit.factionId);
  if (influencePresence) {
    influencePresence.influence = clamp(influencePresence.influence + transit.strength / 520, 0.05, 1.8);
  } else {
    summary.factionPresence.push({
      factionId: transit.factionId,
      influence: clamp(transit.strength / 520, 0.05, 0.22),
      colonyCount: 0,
      fleetStrength: transit.strength,
      fleetCount: transit.count,
    });
  }

  summary.fleetPresence.sort((left, right) => right.strength - left.strength);
  summary.factionPresence.sort((left, right) => right.influence - left.influence);
}

function getFactionPopulationShare(summary: SectorSystemSummaryRecord, factionId: string): number {
  const totalInfluence = summary.factionPresence.reduce(
    (total, presence) => total + Math.max(presence.influence, 0.01),
    0,
  );
  const presence = summary.factionPresence.find((entry) => entry.factionId === factionId);
  if (!presence || totalInfluence <= 0) {
    return 0;
  }
  return Math.max(presence.influence, 0.01) / totalInfluence;
}

function buildSectorFactionPressures(summaries: SectorSystemSummaryRecord[]): string[] {
  const counts = new Map<string, number>();

  for (const summary of summaries) {
    const labels = [
      summary.conflictState === "peace" ? "quiet frontier pressure" : `${summary.conflictState} frontier`,
      ...summary.strategicImportanceTags,
      ...(summary.instability >= 0.58 ? ["scarcity pressure"] : []),
    ];

    for (const label of labels) {
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 3)
    .map(([label]) => label);
}

function buildDynamicClassTags(summary: SectorSystemSummaryRecord): string[] {
  const tags = new Set(
    summary.classTags.filter(
      (tag) =>
        !["volatile", "embattled", "storied", "salvage-rich", "relic-drawn"].includes(tag),
    ),
  );

  if (summary.instability >= 0.52) {
    tags.add("volatile");
  }
  if (summary.tradeImportance >= 0.58) {
    tags.add("connected");
  }
  if (summary.conflictState === "skirmish" || summary.conflictState === "openConflict") {
    tags.add("embattled");
  }
  if (summary.historicalHotspotScore >= 0.46) {
    tags.add("storied");
  }
  if (summary.salvageInterest >= 0.22) {
    tags.add("salvage-rich");
  }
  if (summary.relicInterest >= 0.14) {
    tags.add("relic-drawn");
  }

  return [...tags].slice(0, 4);
}

function buildDynamicAnomalyFlags(summary: SectorSystemSummaryRecord): string[] {
  const flags = new Set(summary.anomalyFlags);

  if (summary.activeModifiers.some((modifier) => modifier.tags.includes("power"))) {
    flags.add("intervention-scar");
  }
  if (summary.instability >= 0.66) {
    flags.add("crisis");
  }
  if (summary.dangerScore >= 0.18) {
    flags.add("historic-hazard");
  }

  return [...flags].slice(0, 4);
}

function getSystemContestedness(summary: SectorSystemSummaryRecord): number {
  const first = summary.factionPresence[0]?.influence ?? 0;
  const second = summary.factionPresence[1]?.influence ?? 0;
  const total = Math.max(first + second, 0.01);
  return clamp(1 - Math.abs(first - second) / total, 0, 1);
}

function systemPressureScore(summary: SectorSystemSummaryRecord): number {
  return (
    getSystemContestedness(summary) * 1.8 +
    (summary.conflictState === "openConflict" ? 1.5 : summary.conflictState === "skirmish" ? 1 : 0) +
    summary.tradeImportance * 0.45 +
    summary.instability * 0.35 +
    summary.salvageInterest * 0.32 +
    summary.relicInterest * 0.28 +
    summary.historicalHotspotScore * 0.4 +
    summary.dangerScore * 0.18
  );
}

function average(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }

  return values.reduce((total, value) => total + value, 0) / values.length;
}
