import type {
  AftermathMarkerRecord,
  HistoryArchiveEntry,
  HistoryChainRecord,
  HistoryEvent,
  HistoricalGameplayEffects,
  HistoricalGameplayHookRecord,
  LegendRecord,
  HistoricalPointOfInterestRecord,
  SectorChronicleRecord,
} from "../history/historyTypes";
import type {
  ConflictState,
  DiplomacyRelationRecord,
  FactionSummary,
  ModifierSourceType,
  ModifierStackMode,
  StarSystemState,
} from "./systemTypes";
import type { CommandBudgetState } from "../sim/commands/commandTypes";

export interface SectorVector2 {
  x: number;
  y: number;
}

export interface SectorSystemFactionPresence {
  factionId: string;
  influence: number;
  colonyCount: number;
  fleetStrength: number;
  fleetCount: number;
}

export interface SectorSystemFleetSummary {
  factionId: string;
  strength: number;
  count: number;
}

export interface SectorSystemResourceSummary {
  food: number;
  metals: number;
  rareMaterials: number;
  energy: number;
  research: number;
}

export interface SectorSystemModifierEffects {
  prosperity: number;
  instability: number;
  trade: number;
  fleetPresence: number;
  growth: number;
  influence: number;
}

export interface SectorSystemModifierRecord {
  id: string;
  label: string;
  reason: string;
  sourceType: ModifierSourceType;
  sourceId: string;
  remainingHours: number;
  targetKind: "sectorSystem";
  targetId: string;
  stackMode: ModifierStackMode;
  tags: string[];
  effects: SectorSystemModifierEffects;
}

export interface SectorSystemSummaryRecord {
  id: string;
  seed: string;
  name: string;
  position: SectorVector2;
  starClass: string;
  systemType: string;
  classTags: string[];
  resourceRichness: number;
  habitability: number;
  colonized: boolean;
  totalPopulation: number;
  colonyCount: number;
  stationCount: number;
  factionPresence: SectorSystemFactionPresence[];
  fleetPresence: SectorSystemFleetSummary[];
  strategicResourceSummary: SectorSystemResourceSummary;
  prosperity: number;
  instability: number;
  conflictState: ConflictState;
  strategicImportanceTags: string[];
  anomalyFlags: string[];
  activeModifiers: SectorSystemModifierRecord[];
  recentHeadlines: HistoryEvent[];
  tradeImportance: number;
  detailCacheState: "none" | "cached" | "active";
  lastDetailedSyncHours: number;
  visited: boolean;
  historicalSummary: string;
  knownForTags: string[];
  legendIds: string[];
  aftermathMarkerIds: string[];
  chainIds: string[];
  ruinMarkerIds: string[];
  historicalEffects: HistoricalGameplayEffects;
  historicalHooks: HistoricalGameplayHookRecord[];
  salvageInterest: number;
  relicInterest: number;
  dangerScore: number;
  historicalHotspotScore: number;
  worthAttention: boolean;
  placesOfInterest: HistoricalPointOfInterestRecord[];
}

export interface SectorConnectionRecord {
  id: string;
  fromSystemId: string;
  toSystemId: string;
  distance: number;
  tradeWeight: number;
  danger: number;
}

export interface SectorTransitRecord {
  id: string;
  fromSystemId: string;
  toSystemId: string;
  factionId: string;
  strength: number;
  count: number;
  remainingHours: number;
  totalHours: number;
  purpose: "reinforcement" | "convoy" | "migration";
  label: string;
}

export interface CachedDetailedSystemRecord {
  systemId: string;
  state: StarSystemState;
  lastDetailedAtHours: number;
}

export type PlayMode = "observer" | "faction";
export type PlayerStrategicFocus =
  | "balanced"
  | "defense"
  | "expansion"
  | "industry"
  | "research";

export interface PlayerState {
  mode: PlayMode;
  controlledFactionId: string | null;
  strategicFocus: PlayerStrategicFocus;
  pinnedTargetIds: string[];
  activeObjectiveIds: string[];
  autoPauseOnMajorEvent: boolean;
  preferredMapLens: string | null;
}

export interface SectorUniverseState {
  sectorId: string;
  seed: string;
  name: string;
  simulationTimeHours: number;
  nextEventSequence: number;
  eventCooldowns: Record<string, number>;
  commandBudget: CommandBudgetState;
  player: PlayerState;
  systems: SectorSystemSummaryRecord[];
  connections: SectorConnectionRecord[];
  transits: SectorTransitRecord[];
  factions: FactionSummary[];
  diplomacy: DiplomacyRelationRecord[];
  history: HistoryEvent[];
  historyArchive: HistoryArchiveEntry[];
  historyChains: HistoryChainRecord[];
  legends: LegendRecord[];
  aftermathMarkers: AftermathMarkerRecord[];
  sectorChronicle: SectorChronicleRecord;
  activeSystemId: string | null;
  activeSystemState: StarSystemState | null;
  cachedDetailedSystems: CachedDetailedSystemRecord[];
  visitedSystemIds: string[];
}
