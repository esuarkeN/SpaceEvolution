import type { HistoryEvent } from "../history/historyTypes";
import type { IdeologyProfile } from "../shared/ideology";
import type { OrbitalElements } from "../sim/orbits/orbitTypes";

export type ResourceKey =
  | "food"
  | "metals"
  | "rareMaterials"
  | "fuel"
  | "energy"
  | "components";

export type BodyKind = "star" | "planet" | "moon";
export type ColonyLocationKind = "planet" | "moon" | "station";
export type ColonySpecialization =
  | "agrarian"
  | "industrial"
  | "research"
  | "trade"
  | "energy";
export type StationRole =
  | "tradeHub"
  | "shipyard"
  | "solarCollector"
  | "sciencePlatform";
export type PopClass =
  | "laborers"
  | "engineers"
  | "scientists"
  | "merchants"
  | "security"
  | "underclass";
export type FleetDoctrine =
  | "line"
  | "raider"
  | "carrier"
  | "interceptor"
  | "siege";
export type GodPowerCategory = "cosmic" | "economic" | "social" | "military";
export type GodPowerId =
  | "alterOrbit"
  | "solarFlare"
  | "oreBloom"
  | "inciteRevolt"
  | "inspireResearch"
  | "sensorBlessing";
export type GodPowerTargetKind =
  | "system"
  | "star"
  | "planet"
  | "moon"
  | "station"
  | "fleet"
  | "battle";
export type FleetMissionType =
  | "hold"
  | "patrol"
  | "escort"
  | "resupply"
  | "blockade"
  | "intercept";
export type FleetMode =
  | "orbiting"
  | "transit"
  | "blockading"
  | "engaged"
  | "recovering";
export type ConflictState = "peace" | "standoff" | "skirmish" | "openConflict";
export type BattleState =
  | "forming"
  | "active"
  | "retreating"
  | "resolved"
  | "archived";
export type BattlePhase = "forming" | "exchange" | "collapse" | "retreat" | "aftermath";
export type ModifierSourceType = "event" | "power";
export type ModifierStackMode = "refresh" | "stack";

export interface ResourceStore {
  food: number;
  metals: number;
  rareMaterials: number;
  fuel: number;
  energy: number;
  components: number;
}

export interface ResourceCapacities extends ResourceStore {}

export interface FactionSummary {
  id: string;
  name: string;
  color: string;
  ideology: string;
  doctrine: string;
  flavorTags: string[];
  ideologyProfile: IdeologyProfile;
  baselineIdeology: IdeologyProfile;
  colonyIds: string[];
  totalPopulation: number;
  averageStability: number;
  averageProsperity: number;
  pressureSummary: string[];
  resilience: number;
  fleetIds: string[];
  navalReadiness: number;
  conflictStance: ConflictState;
}

export interface OrbitalBodyRecord {
  id: string;
  name: string;
  kind: BodyKind;
  description: string;
  color: string;
  radius: number;
  mass: number;
  luminosity?: number;
  orbit?: OrbitalElements;
  parentId: string | null;
}

export interface StationModule {
  type: "docks" | "habitation" | "hydroponics" | "solarArray" | "labs";
  rating: number;
}

export interface StationRecord {
  id: string;
  name: string;
  role: StationRole;
  description: string;
  color: string;
  parentId: string;
  ownerFactionId: string;
  orbit: OrbitalElements;
  population: number;
  modules: StationModule[];
  stores: ResourceStore;
  capacities: ResourceCapacities;
  solarFlux: number;
  energyProduction: number;
  energyDemand: number;
}

export interface TradeRouteRecord {
  id: string;
  fromStationId: string;
  toStationId: string;
  resource: ResourceKey;
  throughput: number;
  effectiveThroughput: number;
  travelDays: number;
  danger: number;
  blockadePressure: number;
}

export interface PopGroupRecord {
  id: string;
  classType: PopClass;
  size: number;
  happiness: number;
  loyalty: number;
  productivity: number;
  ideologyAlignment: number;
  migrationDesire: number;
}

export interface ColonyInfrastructure {
  agriculture: number;
  industry: number;
  research: number;
  security: number;
  logistics: number;
  energy: number;
}

export interface ColonyModifierEffects {
  stability: number;
  unrest: number;
  prosperity: number;
  migration: number;
  industry: number;
  research: number;
  supply: number;
  loyalty: number;
  foodSupply: number;
  energySupply: number;
  ideologyOrder: number;
  ideologyExpansion: number;
  ideologyMaterialism: number;
  ideologyMilitarism: number;
}

export interface TimedModifierRecord {
  id: string;
  label: string;
  reason: string;
  sourceType: ModifierSourceType;
  sourceId: string;
  remainingHours: number;
  targetKind: string;
  targetId: string;
  stackMode: ModifierStackMode;
  tags: string[];
}

export interface ColonyStatusModifier extends TimedModifierRecord {
  targetKind: "colony";
  effects: ColonyModifierEffects;
}

export interface FleetModifierEffects {
  supply: number;
  readiness: number;
  morale: number;
  sensorStrength: number;
  blockadeStrength: number;
  escortWeight: number;
  combat: number;
}

export interface FleetStatusModifier extends TimedModifierRecord {
  targetKind: "fleet";
  effects: FleetModifierEffects;
}

export interface SystemModifierEffects {
  solarDisruption: number;
  tradeThroughput: number;
  fleetReadiness: number;
  fleetSensor: number;
  battlePower: number;
  colonyUnrest: number;
  colonySupply: number;
}

export interface SystemStatusModifier extends TimedModifierRecord {
  targetKind: "system";
  effects: SystemModifierEffects;
}

export interface ColonyRecord {
  id: string;
  name: string;
  ownerFactionId: string;
  locationEntityId: string;
  locationKind: ColonyLocationKind;
  specialization: ColonySpecialization;
  totalPopulation: number;
  popGroups: PopGroupRecord[];
  averageHappiness: number;
  averageLoyalty: number;
  averageProductivity: number;
  infrastructure: ColonyInfrastructure;
  foodBalance: number;
  biosupportPressure: number;
  energyBalance: number;
  industrialOutput: number;
  researchOutput: number;
  stability: number;
  unrest: number;
  prosperity: number;
  ideologyProfile: IdeologyProfile;
  migrationPressure: number;
  supplyHealth: number;
  blockadePressure: number;
  eventModifiers: ColonyStatusModifier[];
  pressureSummary: string[];
  driftSummary: string[];
}

export interface DiplomacyPressure {
  label: string;
  value: number;
  detail: string;
}

export interface DiplomacyRelationRecord {
  id: string;
  factionAId: string;
  factionBId: string;
  relationScore: number;
  tension: number;
  trust: number;
  rivalry: number;
  tradeDependency: number;
  conflictState: ConflictState;
  blockadePressure: number;
  incidentLevel: number;
  activeFronts: string[];
  recentBattleAtHours?: number;
  pressureBreakdown: DiplomacyPressure[];
}

export interface FleetRecord {
  id: string;
  name: string;
  ownerFactionId: string;
  color: string;
  doctrine: FleetDoctrine;
  homeEntityId: string;
  currentEntityId: string;
  originEntityId: string;
  destinationEntityId: string | null;
  missionType: FleetMissionType;
  mode: FleetMode;
  strength: number;
  supply: number;
  morale: number;
  readiness: number;
  sensorStrength: number;
  bombardmentStrength: number;
  blockadeStrength: number;
  escortWeight: number;
  transitProgress: number;
  etaHours: number;
  transitTotalHours: number;
  routeEntityIds: string[];
  intentLabel: string;
  recentAction: string;
}

export interface BattleSideRecord {
  factionId: string;
  fleetIds: string[];
  doctrineSummary: FleetDoctrine[];
  initialStrength: number;
  remainingStrength: number;
  casualties: number;
  moraleShock: number;
  retreatingFleetIds: string[];
}

export interface BattleOutcomeRecord {
  winnerFactionId: string | null;
  resultLabel: string;
  detail: string;
  isPyrrhic: boolean;
}

export interface BattleHighlightRecord {
  id: string;
  phase: BattlePhase;
  timeOffsetHours: number;
  headline: string;
  detail: string;
  severity: "info" | "warning" | "major";
  tags: string[];
}

export interface BattlePhaseBeatRecord {
  phase: BattlePhase;
  label: string;
  startOffsetHours: number;
  durationHours: number;
  intensity: number;
  favoredFactionId?: string;
}

export interface BattleRecord {
  id: string;
  locationEntityId: string;
  locationName: string;
  participatingFleetIds: string[];
  participatingFactionIds: string[];
  battleState: BattleState;
  startTimeHours: number;
  resolvedTimeHours?: number;
  archiveTimeHours: number;
  battleSeed: string;
  sideSummaries: BattleSideRecord[];
  outcome: BattleOutcomeRecord;
  casualtySummary: Array<{ factionId: string; casualties: number }>;
  retreatSummary: Array<{ factionId: string; retreatingFleetIds: string[] }>;
  highlights: BattleHighlightRecord[];
  phaseTimeline: BattlePhaseBeatRecord[];
  currentPhase: BattlePhase;
}

export interface StarSystemState {
  id: string;
  seed: string;
  name: string;
  simulationTimeHours: number;
  nextEventSequence: number;
  eventCooldowns: Record<string, number>;
  powerCooldowns: Partial<Record<GodPowerId, number>>;
  starId: string;
  bodies: OrbitalBodyRecord[];
  stations: StationRecord[];
  factions: FactionSummary[];
  colonies: ColonyRecord[];
  diplomacy: DiplomacyRelationRecord[];
  fleets: FleetRecord[];
  fleetModifiers: FleetStatusModifier[];
  battles: BattleRecord[];
  systemModifiers: SystemStatusModifier[];
  tradeRoutes: TradeRouteRecord[];
  history: HistoryEvent[];
}
