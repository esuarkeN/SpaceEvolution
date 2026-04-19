export type HistorySeverity = "info" | "warning" | "major";
export type HistoryImportanceBand = "background" | "notable" | "legendary";
export type HistoryArchiveTier = "archive" | "chain" | "legend";
export type HistoryScope =
  | "colony"
  | "station"
  | "battle"
  | "system"
  | "sector"
  | "faction"
  | "save-global"
  | "global";
export type HistoryChainType =
  | "battle"
  | "war"
  | "revolt"
  | "scarcity"
  | "resourceRush"
  | "research"
  | "orbit"
  | "flare"
  | "diplomacy"
  | "migration";
export type HistoryChainStatus = "ongoing" | "resolved" | "legacy";
export type AftermathMarkerClass = "scar" | "ruin" | "memorial" | "reputation";
export type RuinCategory =
  | "battlefieldRemnant"
  | "stationRemnant"
  | "collapsedColony"
  | "abandonedBoom"
  | "burnedHabitat";
export type AftermathMarkerType =
  | "wreckField"
  | "ruinSite"
  | "scarredColony"
  | "memorial"
  | "shatteredOrbit"
  | "unstableSystem"
  | "blackMarketStronghold"
  | "historicBlockade"
  | "goldenAgeSite";

export interface HistoryConsequence {
  key: string;
  amount: number;
}

export interface HistoricalGameplayEffects {
  prosperity: number;
  instability: number;
  trade: number;
  growth: number;
  researchAttraction: number;
  extractionPressure: number;
  militarization: number;
  migrationAppeal: number;
  unrestSensitivity: number;
  piracyPressure: number;
  salvageInterest: number;
  relicInterest: number;
  danger: number;
  memorialValue: number;
}

export interface HistoricalGameplayHookRecord {
  hookId: string;
  label: string;
  summary: string;
  sourceKind: "legend" | "marker";
  sourceId: string;
  sourceLabel: string;
  effects: HistoricalGameplayEffects;
  tags: string[];
}

export interface HistoricalPointOfInterestRecord {
  pointId: string;
  systemId: string;
  systemName: string;
  category:
    | "legendarySystem"
    | "scarredSystem"
    | "salvageProspect"
    | "relicSite"
    | "historicBattlefield"
    | "miracleSite"
    | "volatileHeritage";
  label: string;
  summary: string;
  score: number;
  tags: string[];
}

export interface HistoryEvent {
  id: string;
  timeHours: number;
  title: string;
  detail: string;
  severity: HistorySeverity;
  tags: string[];
  locationEntityId?: string;
  locationName?: string;
  involvedFactionIds?: string[];
  cause?: string;
  consequences?: HistoryConsequence[];
  sourceType?: "simulation" | "power";
  sourceId?: string;
}

export interface HistoryArchiveEntry {
  historyEntryId: string;
  sourceEventId: string;
  sourceEventKey: string;
  sourceEventType: string;
  timestampHours: number;
  scope: HistoryScope;
  scopeId: string;
  scopeLabel: string;
  systemId?: string;
  title: string;
  explanation: string;
  involvedEntityIds: string[];
  involvedFactionIds: string[];
  tags: string[];
  severity: HistorySeverity;
  importance: number;
  importanceScore: number;
  archiveTier: HistoryArchiveTier;
  eligibleForLegend: boolean;
  legendEligible: boolean;
  causedPersistentMarker: boolean;
  aftermathEligible: boolean;
  chainId?: string;
  relatedChainId?: string;
  status: HistoryChainStatus;
  cause?: string;
  consequences?: HistoryConsequence[];
  sourceType?: "simulation" | "power";
  sourceId?: string;
}

export interface HistoryChainRecord {
  chainId: string;
  chainType: HistoryChainType;
  title: string;
  shortSummary: string;
  startTimeHours: number;
  latestUpdateHours: number;
  relatedEntryIds: string[];
  mainScope: HistoryScope;
  mainScopeId: string;
  mainScopeLabel: string;
  primaryLocationId: string;
  systemId?: string;
  sectorId?: string;
  involvedFactionIds: string[];
  status: HistoryChainStatus;
  currentStatus: HistoryChainStatus;
  importance: number;
  importanceScore: number;
  archiveTier: Extract<HistoryArchiveTier, "chain" | "legend">;
  legendId?: string;
}

export interface LegendRecord {
  legendId: string;
  generatedName: string;
  shortSummary: string;
  chainSummary: string;
  originChainId: string;
  involvedFactionIds: string[];
  involvedEntityIds: string[];
  startTimeHours: number;
  endTimeHours: number;
  importance: number;
  importanceScore: number;
  scope: HistoryScope;
  scopeId: string;
  scopeLabel: string;
  locationScope: HistoryScope;
  locationId: string;
  locationLabel: string;
  systemId?: string;
  tags: string[];
  resultingMarkerIds: string[];
  producedVisibleScarOrRuin: boolean;
  legacyEffects: HistoricalGameplayEffects;
}

export interface AftermathMarkerRecord {
  markerId: string;
  type: AftermathMarkerType;
  aftermathClass: AftermathMarkerClass;
  ruinCategory?: RuinCategory;
  creationCause: string;
  createdAtHours: number;
  locationScope: HistoryScope;
  locationId: string;
  locationLabel: string;
  systemId?: string;
  description: string;
  gameplayRelevance?: string;
  visualized: boolean;
  visualizedDirectly: boolean;
  inspectorOnly: boolean;
  relatedLegendId?: string;
  relatedChainId?: string;
  causeHistoryEntryId?: string;
  causeChainId?: string;
  tags: string[];
  gameplayEffects: HistoricalGameplayEffects;
}

export interface HistoricalSummaryRecord {
  summary: string;
  identitySummary: string;
  knownForTags: string[];
  legendIds: string[];
  markerIds: string[];
  chainIds: string[];
  ruinMarkerIds: string[];
  salvageInterest: number;
  relicInterest: number;
  dangerScore: number;
  hotspotScore: number;
  historicalHooks: HistoricalGameplayHookRecord[];
}

export interface HistoricalContextSummary extends HistoricalSummaryRecord {
  importanceBand: HistoryImportanceBand;
  recentEntryTitles: string[];
  markerLabels: string[];
  ruinLabels: string[];
  legendNames: string[];
  chainTitles: string[];
  focusLabel: string;
}

export interface SectorChronicleRecord extends HistoricalSummaryRecord {
  unstableSystemIds: string[];
  risingFactionIds: string[];
  decliningFactionIds: string[];
  pointsOfInterest: HistoricalPointOfInterestRecord[];
}
