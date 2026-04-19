import type {
  AftermathMarkerRecord,
  HistoryArchiveEntry,
  HistoryChainRecord,
  HistoryEvent,
  LegendRecord,
  SectorChronicleRecord,
} from "../../history/historyTypes";
import type {
  BattleRecord,
  ColonyRecord,
  DiplomacyRelationRecord,
  FactionSummary,
  FleetRecord,
  FleetStatusModifier,
  OrbitalBodyRecord,
  StarSystemState,
  StationRecord,
  SystemStatusModifier,
  TradeRouteRecord,
} from "../../gen/systemTypes";
import type {
  PlayerState,
  SectorSystemSummaryRecord,
  SectorTransitRecord,
  SectorUniverseState,
} from "../../gen/sectorTypes";
import type { CommandBudgetState } from "../commands/commandTypes";

export type UniverseUpdateReason =
  | "createUniverse"
  | "stepTicks"
  | "getSnapshot"
  | "loadState"
  | "enterSystem"
  | "applySectorAction"
  | "applyGodPower";

export type UniversePatchDomain =
  | "fullSync"
  | "sectorMeta"
  | "sectorSystems"
  | "sectorTransits"
  | "sectorFactions"
  | "sectorDiplomacy"
  | "sectorHistory"
  | "sectorArchive"
  | "activeSystemMeta"
  | "activeSystemStatic"
  | "activeSystemColonies"
  | "activeSystemTrade"
  | "activeSystemFactions"
  | "activeSystemDiplomacy"
  | "activeSystemFleets"
  | "activeSystemBattles"
  | "activeSystemHistory"
  | "activeSystemModifiers";

export interface UniverseSnapshot {
  state: SectorUniverseState;
  capturedAt: number;
}

export interface HistoryFeedPatch {
  mode: "append" | "replace";
  entries: HistoryEvent[];
}

export interface ActiveSystemStatePatch {
  mode: "merge" | "replace" | "clear";
  systemId: string | null;
  state?: StarSystemState | null;
  simulationTimeHours?: number;
  nextEventSequence?: number;
  eventCooldowns?: Record<string, number>;
  powerCooldowns?: Partial<StarSystemState["powerCooldowns"]>;
  bodies?: OrbitalBodyRecord[];
  stations?: StationRecord[];
  colonies?: ColonyRecord[];
  tradeRoutes?: TradeRouteRecord[];
  factions?: FactionSummary[];
  diplomacy?: DiplomacyRelationRecord[];
  fleets?: FleetRecord[];
  battles?: BattleRecord[];
  fleetModifiers?: FleetStatusModifier[];
  systemModifiers?: SystemStatusModifier[];
  history?: HistoryFeedPatch;
}

export interface UniverseStatePatch {
  simulationTimeHours: number;
  activeSystemId: string | null;
  changedDomains: UniversePatchDomain[];
  nextEventSequence?: number;
  eventCooldowns?: Record<string, number>;
  commandBudget?: CommandBudgetState;
  player?: PlayerState;
  visitedSystemIds?: string[];
  systems?: SectorSystemSummaryRecord[];
  transits?: SectorTransitRecord[];
  factions?: FactionSummary[];
  diplomacy?: DiplomacyRelationRecord[];
  history?: HistoryFeedPatch;
  historyArchive?: HistoryArchiveEntry[];
  historyChains?: HistoryChainRecord[];
  legends?: LegendRecord[];
  aftermathMarkers?: AftermathMarkerRecord[];
  sectorChronicle?: SectorChronicleRecord;
  activeSystem?: ActiveSystemStatePatch;
}

export interface UniverseTransportDiagnostics {
  reason: UniverseUpdateReason;
  changedDomains: UniversePatchDomain[];
  tickDurationMs: number;
  updateBuildDurationMs: number;
  payloadBytes: number;
  fullSnapshotBytes: number;
  usedFallbackFullSync: boolean;
  messageCount: number;
  patchCount: number;
  fullSyncCount: number;
}

export interface UniverseStateUpdate {
  kind: "full" | "patch";
  capturedAt: number;
  diagnostics: UniverseTransportDiagnostics;
  snapshot?: SectorUniverseState;
  patch?: UniverseStatePatch;
}

export interface BuildUniverseStateUpdateOptions {
  reason: UniverseUpdateReason;
  capturedAt?: number;
  tickDurationMs?: number;
  forceFullSync?: boolean;
}

export interface UniverseUpdateCounters {
  messageCount: number;
  patchCount: number;
  fullSyncCount: number;
}

export interface ApplyUniverseStateUpdateResult {
  state: SectorUniverseState;
  fullSync: boolean;
  changedDomains: UniversePatchDomain[];
  diagnostics: UniverseTransportDiagnostics;
}

const FULL_SYNC_REASONS = new Set<UniverseUpdateReason>([
  "createUniverse",
  "getSnapshot",
  "loadState",
  "enterSystem",
  "applyGodPower",
]);

export function buildUniverseStateUpdate(
  previousState: SectorUniverseState | null,
  nextState: SectorUniverseState,
  options: BuildUniverseStateUpdateOptions,
  counters?: UniverseUpdateCounters,
): UniverseStateUpdate {
  const buildStart = performance.now();
  const capturedAt = options.capturedAt ?? Date.now();

  if (
    previousState == null ||
    options.forceFullSync ||
    FULL_SYNC_REASONS.has(options.reason) ||
    previousState.activeSystemId !== nextState.activeSystemId
  ) {
    return createFullUniverseStateUpdate(
      nextState,
      options,
      counters,
      performance.now() - buildStart,
      true,
    );
  }

  const patch = buildUniverseStatePatch(previousState, nextState);
  const patchBytes = estimateJsonBytes(patch);
  const fullBytes = estimateJsonBytes(nextState);
  const patchWorthSending = patch.changedDomains.length > 0 && patchBytes <= fullBytes * 1.1;

  if (!patchWorthSending) {
    return createFullUniverseStateUpdate(
      nextState,
      options,
      counters,
      performance.now() - buildStart,
      patch.changedDomains.length > 0,
    );
  }

  const diagnostics = createDiagnostics(
    options,
    patch.changedDomains,
    patchBytes,
    fullBytes,
    false,
    counters,
    performance.now() - buildStart,
  );

  return {
    kind: "patch",
    capturedAt,
    diagnostics,
    patch,
  };
}

export function applyUniverseStateUpdate(
  currentState: SectorUniverseState | null,
  update: UniverseStateUpdate,
): ApplyUniverseStateUpdateResult {
  if (update.kind === "full" || !currentState) {
    if (!update.snapshot) {
      throw new Error("Full universe update is missing its snapshot payload.");
    }

    return {
      state: update.snapshot,
      fullSync: true,
      changedDomains: update.diagnostics.changedDomains,
      diagnostics: update.diagnostics,
    };
  }

  if (!update.patch) {
    throw new Error("Patch universe update is missing its patch payload.");
  }

  applyPatchToUniverseState(currentState, update.patch);

  return {
    state: currentState,
    fullSync: false,
    changedDomains: update.patch.changedDomains,
    diagnostics: update.diagnostics,
  };
}

function createFullUniverseStateUpdate(
  state: SectorUniverseState,
  options: BuildUniverseStateUpdateOptions,
  counters: UniverseUpdateCounters | undefined,
  buildDurationMs: number,
  usedFallbackFullSync: boolean,
): UniverseStateUpdate {
  const fullBytes = estimateJsonBytes(state);
  const changedDomains: UniversePatchDomain[] = ["fullSync"];

  return {
    kind: "full",
    capturedAt: options.capturedAt ?? Date.now(),
    diagnostics: createDiagnostics(
      options,
      changedDomains,
      fullBytes,
      fullBytes,
      usedFallbackFullSync,
      counters,
      buildDurationMs,
    ),
    snapshot: state,
  };
}

function buildUniverseStatePatch(
  previousState: SectorUniverseState,
  nextState: SectorUniverseState,
): UniverseStatePatch {
  const changedDomains = new Set<UniversePatchDomain>();
  const patch: UniverseStatePatch = {
    simulationTimeHours: nextState.simulationTimeHours,
    activeSystemId: nextState.activeSystemId,
    changedDomains: [],
  };

  if (
    previousState.simulationTimeHours !== nextState.simulationTimeHours ||
    previousState.nextEventSequence !== nextState.nextEventSequence ||
    !isJsonEqual(previousState.eventCooldowns, nextState.eventCooldowns) ||
    !isJsonEqual(previousState.commandBudget, nextState.commandBudget) ||
    !isJsonEqual(previousState.player, nextState.player) ||
    !isJsonEqual(previousState.visitedSystemIds, nextState.visitedSystemIds)
  ) {
    patch.nextEventSequence = nextState.nextEventSequence;
    patch.eventCooldowns = nextState.eventCooldowns;
    patch.commandBudget = nextState.commandBudget;
    patch.player = nextState.player;
    patch.visitedSystemIds = nextState.visitedSystemIds;
    changedDomains.add("sectorMeta");
  }

  const changedSystems = diffSectorSystemSummaries(previousState.systems, nextState.systems);
  if (changedSystems.length > 0) {
    patch.systems = changedSystems;
    changedDomains.add("sectorSystems");
  }

  if (!isJsonEqual(previousState.transits, nextState.transits)) {
    patch.transits = nextState.transits;
    changedDomains.add("sectorTransits");
  }

  if (!isJsonEqual(previousState.factions, nextState.factions)) {
    patch.factions = nextState.factions;
    changedDomains.add("sectorFactions");
  }

  if (!isJsonEqual(previousState.diplomacy, nextState.diplomacy)) {
    patch.diplomacy = nextState.diplomacy;
    changedDomains.add("sectorDiplomacy");
  }

  const sectorHistoryPatch = diffHistoryFeed(previousState.history, nextState.history);
  if (sectorHistoryPatch) {
    patch.history = sectorHistoryPatch;
    changedDomains.add("sectorHistory");
  }

  if (
    !isJsonEqual(previousState.historyArchive, nextState.historyArchive) ||
    !isJsonEqual(previousState.historyChains, nextState.historyChains) ||
    !isJsonEqual(previousState.legends, nextState.legends) ||
    !isJsonEqual(previousState.aftermathMarkers, nextState.aftermathMarkers) ||
    !isJsonEqual(previousState.sectorChronicle, nextState.sectorChronicle)
  ) {
    patch.historyArchive = nextState.historyArchive;
    patch.historyChains = nextState.historyChains;
    patch.legends = nextState.legends;
    patch.aftermathMarkers = nextState.aftermathMarkers;
    patch.sectorChronicle = nextState.sectorChronicle;
    changedDomains.add("sectorArchive");
  }

  const activeSystemPatch = buildActiveSystemPatch(
    previousState.activeSystemState,
    nextState.activeSystemState,
  );

  if (activeSystemPatch) {
    patch.activeSystem = activeSystemPatch.patch;
    for (const domain of activeSystemPatch.changedDomains) {
      changedDomains.add(domain);
    }
  }

  patch.changedDomains = [...changedDomains];
  return patch;
}

function buildActiveSystemPatch(
  previousState: StarSystemState | null,
  nextState: StarSystemState | null,
): { patch: ActiveSystemStatePatch; changedDomains: UniversePatchDomain[] } | null {
  if (!previousState && !nextState) {
    return null;
  }

  if (!previousState || !nextState || previousState.id !== nextState.id) {
    return {
      patch: {
        mode: nextState ? "replace" : "clear",
        systemId: nextState?.id ?? null,
        state: nextState,
      },
      changedDomains: ["activeSystemMeta"],
    };
  }

  const changedDomains = new Set<UniversePatchDomain>();
  const patch: ActiveSystemStatePatch = {
    mode: "merge",
    systemId: nextState.id,
  };

  if (
    previousState.simulationTimeHours !== nextState.simulationTimeHours ||
    previousState.nextEventSequence !== nextState.nextEventSequence ||
    !isJsonEqual(previousState.eventCooldowns, nextState.eventCooldowns) ||
    !isJsonEqual(previousState.powerCooldowns, nextState.powerCooldowns)
  ) {
    patch.simulationTimeHours = nextState.simulationTimeHours;
    patch.nextEventSequence = nextState.nextEventSequence;
    patch.eventCooldowns = nextState.eventCooldowns;
    patch.powerCooldowns = nextState.powerCooldowns;
    changedDomains.add("activeSystemMeta");
  }

  if (!isJsonEqual(previousState.bodies, nextState.bodies) || !isJsonEqual(previousState.stations, nextState.stations)) {
    patch.bodies = nextState.bodies;
    patch.stations = nextState.stations;
    changedDomains.add("activeSystemStatic");
  }

  if (!isJsonEqual(previousState.colonies, nextState.colonies)) {
    patch.colonies = nextState.colonies;
    changedDomains.add("activeSystemColonies");
  }

  if (!isJsonEqual(previousState.tradeRoutes, nextState.tradeRoutes)) {
    patch.tradeRoutes = nextState.tradeRoutes;
    changedDomains.add("activeSystemTrade");
  }

  if (!isJsonEqual(previousState.factions, nextState.factions)) {
    patch.factions = nextState.factions;
    changedDomains.add("activeSystemFactions");
  }

  if (!isJsonEqual(previousState.diplomacy, nextState.diplomacy)) {
    patch.diplomacy = nextState.diplomacy;
    changedDomains.add("activeSystemDiplomacy");
  }

  if (!isJsonEqual(previousState.fleets, nextState.fleets)) {
    patch.fleets = nextState.fleets;
    changedDomains.add("activeSystemFleets");
  }

  if (!isJsonEqual(previousState.battles, nextState.battles)) {
    patch.battles = nextState.battles;
    changedDomains.add("activeSystemBattles");
  }

  if (
    !isJsonEqual(previousState.fleetModifiers, nextState.fleetModifiers) ||
    !isJsonEqual(previousState.systemModifiers, nextState.systemModifiers)
  ) {
    patch.fleetModifiers = nextState.fleetModifiers;
    patch.systemModifiers = nextState.systemModifiers;
    changedDomains.add("activeSystemModifiers");
  }

  const historyPatch = diffHistoryFeed(previousState.history, nextState.history);
  if (historyPatch) {
    patch.history = historyPatch;
    changedDomains.add("activeSystemHistory");
  }

  if (changedDomains.size === 0) {
    return null;
  }

  return {
    patch,
    changedDomains: [...changedDomains],
  };
}

function applyPatchToUniverseState(
  state: SectorUniverseState,
  patch: UniverseStatePatch,
): void {
  state.simulationTimeHours = patch.simulationTimeHours;
  state.activeSystemId = patch.activeSystemId;

  if (typeof patch.nextEventSequence === "number") {
    state.nextEventSequence = patch.nextEventSequence;
  }

  if (patch.eventCooldowns) {
    state.eventCooldowns = patch.eventCooldowns;
  }

  if (patch.commandBudget) {
    state.commandBudget = patch.commandBudget;
  }

  if (patch.player) {
    state.player = patch.player;
  }

  if (patch.visitedSystemIds) {
    state.visitedSystemIds = patch.visitedSystemIds;
  }

  if (patch.systems) {
    state.systems = patch.systems;
  }

  if (patch.transits) {
    state.transits = patch.transits;
  }

  if (patch.factions) {
    state.factions = patch.factions;
  }

  if (patch.diplomacy) {
    state.diplomacy = patch.diplomacy;
  }

  if (patch.history) {
    state.history = applyHistoryFeedPatch(state.history, patch.history);
  }

  if (patch.historyArchive) {
    state.historyArchive = patch.historyArchive;
  }

  if (patch.historyChains) {
    state.historyChains = patch.historyChains;
  }

  if (patch.legends) {
    state.legends = patch.legends;
  }

  if (patch.aftermathMarkers) {
    state.aftermathMarkers = patch.aftermathMarkers;
  }

  if (patch.sectorChronicle) {
    state.sectorChronicle = patch.sectorChronicle;
  }

  if (patch.activeSystem) {
    applyActiveSystemPatch(state, patch.activeSystem);
  }
}

function applyActiveSystemPatch(
  state: SectorUniverseState,
  patch: ActiveSystemStatePatch,
): void {
  if (patch.mode === "clear") {
    state.activeSystemState = null;
    return;
  }

  if (patch.mode === "replace" || !state.activeSystemState || state.activeSystemState.id !== patch.systemId) {
    state.activeSystemState = patch.state ?? null;
    return;
  }

  const active = state.activeSystemState;
  if (!active) {
    return;
  }

  if (typeof patch.simulationTimeHours === "number") {
    active.simulationTimeHours = patch.simulationTimeHours;
  }
  if (typeof patch.nextEventSequence === "number") {
    active.nextEventSequence = patch.nextEventSequence;
  }
  if (patch.eventCooldowns) {
    active.eventCooldowns = patch.eventCooldowns;
  }
  if (patch.powerCooldowns) {
    active.powerCooldowns = patch.powerCooldowns;
  }
  if (patch.bodies) {
    active.bodies = patch.bodies;
  }
  if (patch.stations) {
    active.stations = patch.stations;
  }
  if (patch.colonies) {
    active.colonies = patch.colonies;
  }
  if (patch.tradeRoutes) {
    active.tradeRoutes = patch.tradeRoutes;
  }
  if (patch.factions) {
    active.factions = patch.factions;
  }
  if (patch.diplomacy) {
    active.diplomacy = patch.diplomacy;
  }
  if (patch.fleets) {
    active.fleets = patch.fleets;
  }
  if (patch.battles) {
    active.battles = patch.battles;
  }
  if (patch.fleetModifiers) {
    active.fleetModifiers = patch.fleetModifiers;
  }
  if (patch.systemModifiers) {
    active.systemModifiers = patch.systemModifiers;
  }
  if (patch.history) {
    active.history = applyHistoryFeedPatch(active.history, patch.history);
  }
}

function diffSectorSystemSummaries(
  previousSystems: readonly SectorSystemSummaryRecord[],
  nextSystems: readonly SectorSystemSummaryRecord[],
): SectorSystemSummaryRecord[] {
  return isJsonEqual(previousSystems, nextSystems) ? [] : [...nextSystems];
}

function diffHistoryFeed(
  previousHistory: readonly HistoryEvent[],
  nextHistory: readonly HistoryEvent[],
): HistoryFeedPatch | null {
  if (isJsonEqual(previousHistory, nextHistory)) {
    return null;
  }

  return {
    mode: "replace",
    entries: [...nextHistory],
  };
}

function applyHistoryFeedPatch(
  currentHistory: readonly HistoryEvent[],
  patch: HistoryFeedPatch,
): HistoryEvent[] {
  if (patch.mode === "replace") {
    return [...patch.entries];
  }

  const seen = new Set(patch.entries.map(getHistoryEventKey));
  const retained = currentHistory.filter((event) => !seen.has(getHistoryEventKey(event)));
  return [...patch.entries, ...retained];
}

function getHistoryEventKey(event: HistoryEvent | undefined): string {
  if (!event) {
    return "missing-event";
  }

  return [
    event.id,
    event.timeHours,
    event.title,
    event.locationEntityId ?? "no-location",
    event.locationName ?? "no-label",
  ].join("::");
}

function createDiagnostics(
  options: BuildUniverseStateUpdateOptions,
  changedDomains: UniversePatchDomain[],
  payloadBytes: number,
  fullSnapshotBytes: number,
  usedFallbackFullSync: boolean,
  counters: UniverseUpdateCounters | undefined,
  updateBuildDurationMs: number,
): UniverseTransportDiagnostics {
  return {
    reason: options.reason,
    changedDomains,
    tickDurationMs: Number((options.tickDurationMs ?? 0).toFixed(3)),
    updateBuildDurationMs: Number(updateBuildDurationMs.toFixed(3)),
    payloadBytes,
    fullSnapshotBytes,
    usedFallbackFullSync,
    messageCount: counters?.messageCount ?? 0,
    patchCount: counters?.patchCount ?? 0,
    fullSyncCount: counters?.fullSyncCount ?? 0,
  };
}

function estimateJsonBytes(value: unknown): number {
  return JSON.stringify(value)?.length ?? 0;
}

function isJsonEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
