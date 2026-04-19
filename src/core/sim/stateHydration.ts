import type { HistoryEvent } from "../history/historyTypes";
import {
  averageIdeologyDistance,
  blendIdeologyProfile,
  clampIdeologyProfile,
  type IdeologyProfile,
} from "../shared/ideology";
import { createPrng } from "../shared/prng";
import type {
  BattleRecord,
  ColonyInfrastructure,
  ColonyStatusModifier,
  ColonyRecord,
  ColonySpecialization,
  DiplomacyRelationRecord,
  FactionSummary,
  FleetStatusModifier,
  FleetDoctrine,
  FleetRecord,
  PopClass,
  PopGroupRecord,
  StarSystemState,
  StationRecord,
  SystemStatusModifier,
} from "../gen/systemTypes";
import {
  createColonyModifierEffects,
  createFleetModifierEffects,
  createSystemModifierEffects,
} from "./powers/modifierSystem";

interface HydrationOptions {
  includePlanetaryColonies?: boolean;
}

interface ColonySeedTemplate {
  locationEntityId: string;
  name: string;
  ownerFactionId: string;
  specialization: ColonySpecialization;
  totalPopulation: number;
  ideologyProfile: IdeologyProfile;
  infrastructure: ColonyInfrastructure;
  popDistribution: Record<PopClass, number>;
}

const FACTION_RUNTIME_DEFAULTS: Record<
  string,
  {
    ideologyProfile: IdeologyProfile;
    resilience: number;
  }
> = {
  "faction-meridian-league": {
    ideologyProfile: {
      order: -0.22,
      expansion: 0.24,
      materialism: 0.16,
      militarism: -0.3,
    },
    resilience: 0.62,
  },
  "faction-helion-combine": {
    ideologyProfile: {
      order: 0.42,
      expansion: 0.18,
      materialism: 0.48,
      militarism: 0.34,
    },
    resilience: 0.74,
  },
};

const PLANETARY_SEED_TEMPLATES: readonly ColonySeedTemplate[] = [
  {
    locationEntityId: "body-planet-2",
    name: "Verdant Reach",
    ownerFactionId: "faction-meridian-league",
    specialization: "agrarian",
    totalPopulation: 420_000,
    ideologyProfile: {
      order: -0.18,
      expansion: 0.22,
      materialism: 0.1,
      militarism: -0.32,
    },
    infrastructure: {
      agriculture: 4.6,
      industry: 2.2,
      research: 1.8,
      security: 2.1,
      logistics: 3.4,
      energy: 2.8,
    },
    popDistribution: {
      laborers: 0.34,
      engineers: 0.18,
      scientists: 0.09,
      merchants: 0.16,
      security: 0.08,
      underclass: 0.15,
    },
  },
  {
    locationEntityId: "body-planet-3",
    name: "Cinder Crown",
    ownerFactionId: "faction-helion-combine",
    specialization: "industrial",
    totalPopulation: 315_000,
    ideologyProfile: {
      order: 0.26,
      expansion: 0.18,
      materialism: 0.34,
      militarism: 0.16,
    },
    infrastructure: {
      agriculture: 1.6,
      industry: 4.5,
      research: 1.5,
      security: 2.7,
      logistics: 3.1,
      energy: 3.4,
    },
    popDistribution: {
      laborers: 0.38,
      engineers: 0.21,
      scientists: 0.07,
      merchants: 0.11,
      security: 0.11,
      underclass: 0.12,
    },
  },
] as const;

const STATION_SPECIALIZATIONS: Record<StationRecord["role"], ColonySpecialization> = {
  tradeHub: "trade",
  shipyard: "industrial",
  solarCollector: "energy",
  sciencePlatform: "research",
};

export function hydrateStarSystemState(
  rawState: StarSystemState,
  options: HydrationOptions = {},
): StarSystemState {
  const state = structuredClone(rawState) as StarSystemState;
  const source = rawState as StarSystemState & {
    colonies?: ColonyRecord[];
    diplomacy?: DiplomacyRelationRecord[];
    fleets?: FleetRecord[];
    battles?: BattleRecord[];
  };
  const includePlanetaryColonies = options.includePlanetaryColonies ?? false;

  state.history = state.history.map(hydrateHistoryEvent);
  state.nextEventSequence =
    typeof (rawState as StarSystemState & { nextEventSequence?: number }).nextEventSequence ===
    "number"
      ? (rawState as StarSystemState & { nextEventSequence?: number }).nextEventSequence!
      : state.history.length + 1;
  state.eventCooldowns = {
    ...((rawState as StarSystemState & { eventCooldowns?: Record<string, number> })
      .eventCooldowns ?? {}),
  };
  state.powerCooldowns = {
    ...((rawState as StarSystemState & {
      powerCooldowns?: Partial<Record<keyof StarSystemState["powerCooldowns"], number>>;
    }).powerCooldowns ?? {}),
  };
  state.factions = hydrateFactions(state.factions);
  state.tradeRoutes = state.tradeRoutes.map((route) => ({
    ...route,
    effectiveThroughput: route.effectiveThroughput ?? route.throughput,
    blockadePressure: route.blockadePressure ?? 0,
  }));
  state.colonies =
    Array.isArray(source.colonies) && source.colonies.length > 0
      ? source.colonies.map((colony) => hydrateExistingColony(colony, state))
      : createSeededColonies(state, includePlanetaryColonies);
  state.diplomacy =
    Array.isArray(source.diplomacy) && source.diplomacy.length > 0
      ? source.diplomacy.map(hydrateDiplomacyRecord)
      : createSeededDiplomacy(state);
  state.fleets =
    Array.isArray(source.fleets) && source.fleets.length > 0
      ? source.fleets.map(hydrateFleetRecord)
      : createSeededFleets(state);
  state.fleetModifiers = Array.isArray((source as StarSystemState & {
    fleetModifiers?: FleetStatusModifier[];
  }).fleetModifiers)
    ? ((source as StarSystemState & {
        fleetModifiers?: FleetStatusModifier[];
      }).fleetModifiers ?? []).map(hydrateFleetModifier)
    : [];
  state.battles =
    Array.isArray(source.battles) && source.battles.length > 0
      ? source.battles.map(hydrateBattleRecord)
      : createSeededRecentBattles(state);
  state.systemModifiers = Array.isArray((source as StarSystemState & {
    systemModifiers?: SystemStatusModifier[];
  }).systemModifiers)
    ? ((source as StarSystemState & {
        systemModifiers?: SystemStatusModifier[];
      }).systemModifiers ?? []).map(hydrateSystemModifier)
    : [];
  seedHistoricalBattleCooldowns(state);

  syncStationPopulationFromColonies(state);
  recalculateFactionSummaries(state);
  return state;
}

export function recalculateFactionSummaries(state: StarSystemState): void {
  for (const faction of state.factions) {
    const ownedColonies = state.colonies.filter(
      (colony) => colony.ownerFactionId === faction.id,
    );
    const ownedFleets = state.fleets.filter((fleet) => fleet.ownerFactionId === faction.id);
    const totalPopulation = ownedColonies.reduce(
      (total, colony) => total + colony.totalPopulation,
      0,
    );
    const averageStability =
      ownedColonies.reduce((total, colony) => total + colony.stability, 0) /
      Math.max(ownedColonies.length, 1);
    const averageProsperity =
      ownedColonies.reduce((total, colony) => total + colony.prosperity, 0) /
      Math.max(ownedColonies.length, 1);

    const weightedIdeology = ownedColonies.reduce<IdeologyProfile>(
      (profile, colony) => {
        const weight = colony.totalPopulation / Math.max(totalPopulation, 1);
        return {
          order: profile.order + colony.ideologyProfile.order * weight,
          expansion: profile.expansion + colony.ideologyProfile.expansion * weight,
          materialism:
            profile.materialism + colony.ideologyProfile.materialism * weight,
          militarism:
            profile.militarism + colony.ideologyProfile.militarism * weight,
        };
      },
      {
        order: 0,
        expansion: 0,
        materialism: 0,
        militarism: 0,
      },
    );

    faction.colonyIds = ownedColonies.map((colony) => colony.id);
    faction.totalPopulation = totalPopulation;
    faction.averageStability = averageStability;
    faction.averageProsperity = averageProsperity;
    faction.fleetIds = ownedFleets.map((fleet) => fleet.id);
    faction.navalReadiness =
      ownedFleets.reduce(
        (total, fleet) => total + (fleet.readiness + fleet.supply + fleet.morale) / 3,
        0,
      ) / Math.max(ownedFleets.length, 1);
    faction.ideologyProfile =
      ownedColonies.length > 0
        ? blendIdeologyProfile(
            faction.baselineIdeology,
            weightedIdeology,
            0.22 * (1 - faction.resilience * 0.4),
          )
        : faction.baselineIdeology;
    faction.pressureSummary = summarizeFactionPressures(ownedColonies, faction);
    faction.conflictStance =
      state.diplomacy.find(
        (relation) =>
          relation.factionAId === faction.id || relation.factionBId === faction.id,
      )?.conflictState ?? "peace";
  }
}

export function syncStationPopulationFromColonies(state: StarSystemState): void {
  for (const station of state.stations) {
    const colony = state.colonies.find(
      (entry) => entry.locationEntityId === station.id,
    );

    if (colony) {
      station.population = Math.round(colony.totalPopulation);
      station.ownerFactionId = colony.ownerFactionId;
    }
  }
}

function hydrateFactions(factions: FactionSummary[]): FactionSummary[] {
  return factions.map((faction) => {
    const defaults = FACTION_RUNTIME_DEFAULTS[faction.id] ?? {
      ideologyProfile: {
        order: 0,
        expansion: 0,
        materialism: 0,
        militarism: 0,
      },
      resilience: 0.6,
    };

    return {
      ...faction,
      ideologyProfile: clampIdeologyProfile(
        faction.ideologyProfile ?? defaults.ideologyProfile,
      ),
      baselineIdeology: clampIdeologyProfile(
        faction.baselineIdeology ?? defaults.ideologyProfile,
      ),
      colonyIds: [...(faction.colonyIds ?? [])],
      totalPopulation: faction.totalPopulation ?? 0,
      averageStability: faction.averageStability ?? 0.5,
      averageProsperity: faction.averageProsperity ?? 0.5,
      pressureSummary: [...(faction.pressureSummary ?? [])],
      resilience: faction.resilience ?? defaults.resilience,
      fleetIds: [...(faction.fleetIds ?? [])],
      navalReadiness: faction.navalReadiness ?? 0.5,
      conflictStance: faction.conflictStance ?? "peace",
    };
  });
}

function createSeededColonies(
  state: StarSystemState,
  includePlanetaryColonies: boolean,
): ColonyRecord[] {
  const random = createPrng(`${state.seed}::colonies`);
  const colonies: ColonyRecord[] = [];

  if (includePlanetaryColonies) {
    for (const template of PLANETARY_SEED_TEMPLATES) {
      colonies.push(
        createSeededColony(
          state,
          template,
          random.float(-0.05, 0.05),
        ),
      );
    }
  }

  for (const station of state.stations) {
    const template = createStationTemplate(station);
    colonies.push(
      createSeededColony(
        state,
        template,
        random.float(-0.04, 0.04),
      ),
    );
  }

  return colonies;
}

function createSeededColony(
  state: StarSystemState,
  template: ColonySeedTemplate,
  ideologyOffset: number,
): ColonyRecord {
  const location = state.bodies.find((body) => body.id === template.locationEntityId);
  const station = state.stations.find((entry) => entry.id === template.locationEntityId);
  const locationKind = station
    ? "station"
    : location?.kind === "moon"
      ? "moon"
      : "planet";
  const ideologyProfile = clampIdeologyProfile({
    order: template.ideologyProfile.order + ideologyOffset,
    expansion: template.ideologyProfile.expansion,
    materialism: template.ideologyProfile.materialism + ideologyOffset * 0.5,
    militarism: template.ideologyProfile.militarism - ideologyOffset * 0.5,
  });

  return {
    id: `colony-${template.locationEntityId}`,
    name: template.name,
    ownerFactionId: template.ownerFactionId,
    locationEntityId: template.locationEntityId,
    locationKind,
    specialization: template.specialization,
    totalPopulation: template.totalPopulation,
    popGroups: buildPopGroups(
      template.locationEntityId,
      template.totalPopulation,
      template.popDistribution,
      ideologyProfile,
    ),
    averageHappiness: 0.56,
    averageLoyalty: 0.58,
    averageProductivity: 0.6,
    infrastructure: template.infrastructure,
    foodBalance: 0.5,
    biosupportPressure: 0.1,
    energyBalance: 0.4,
    industrialOutput: 0,
    researchOutput: 0,
    stability: 0.66,
    unrest: 0.18,
    prosperity: 0.58,
    ideologyProfile,
    migrationPressure: 0.14,
    supplyHealth: 0.64,
    blockadePressure: 0,
    eventModifiers: [],
    pressureSummary: ["stable supply lattice"],
    driftSummary: ["founding charter still dominant"],
  };
}

function createStationTemplate(station: StationRecord): ColonySeedTemplate {
  return {
    locationEntityId: station.id,
    name: station.name,
    ownerFactionId: station.ownerFactionId,
    specialization: STATION_SPECIALIZATIONS[station.role],
    totalPopulation: station.population,
    ideologyProfile:
      FACTION_RUNTIME_DEFAULTS[station.ownerFactionId]?.ideologyProfile ?? {
        order: 0,
        expansion: 0,
        materialism: 0,
        militarism: 0,
      },
    infrastructure: inferStationInfrastructure(station),
    popDistribution:
      station.role === "tradeHub"
        ? {
            laborers: 0.28,
            engineers: 0.16,
            scientists: 0.07,
            merchants: 0.24,
            security: 0.11,
            underclass: 0.14,
          }
        : station.role === "solarCollector"
          ? {
              laborers: 0.25,
              engineers: 0.28,
              scientists: 0.08,
              merchants: 0.07,
              security: 0.12,
              underclass: 0.2,
            }
          : {
              laborers: 0.18,
              engineers: 0.22,
              scientists: 0.28,
              merchants: 0.08,
              security: 0.1,
              underclass: 0.14,
            },
  };
}

function inferStationInfrastructure(station: StationRecord): ColonyInfrastructure {
  const ratings = station.modules.reduce<Record<string, number>>((totals, module) => {
    totals[module.type] = (totals[module.type] ?? 0) + module.rating;
    return totals;
  }, {});

  return {
    agriculture: ratings.hydroponics ?? 0.8,
    industry: (ratings.docks ?? 1) + (station.role === "tradeHub" ? 1.2 : 0.5),
    research: (ratings.labs ?? 0) + (station.role === "sciencePlatform" ? 1.8 : 0.3),
    security: 1.2 + (station.role === "solarCollector" ? 0.4 : 0.2),
    logistics: 1.4 + (ratings.docks ?? 0) * 0.85,
    energy: 1 + (ratings.solarArray ?? 0) * 1.1,
  };
}

function buildPopGroups(
  scopeId: string,
  totalPopulation: number,
  distribution: Record<PopClass, number>,
  ideologyProfile: IdeologyProfile,
): PopGroupRecord[] {
  const groups = Object.entries(distribution) as Array<[PopClass, number]>;

  return groups.map(([classType, ratio]) => ({
    id: `pop-${scopeId}-${classType}`,
    classType,
    size: Math.round(totalPopulation * ratio),
    happiness: classType === "underclass" ? 0.42 : 0.58,
    loyalty: classType === "security" ? 0.72 : 0.56,
    productivity:
      classType === "engineers" || classType === "scientists" ? 0.66 : 0.58,
    ideologyAlignment:
      1 - averageIdeologyDistance(ideologyProfile, ideologyProfile) * 0.25,
    migrationDesire: classType === "underclass" ? 0.26 : 0.14,
  }));
}

function createSeededDiplomacy(state: StarSystemState): DiplomacyRelationRecord[] {
  if (state.factions.length < 2) {
    return [];
  }

  const [left, right] = state.factions;
  const ideologyGap = averageIdeologyDistance(
    left!.ideologyProfile,
    right!.ideologyProfile,
  );

  return [
    {
      id: `${left!.id}::${right!.id}`,
      factionAId: left!.id,
      factionBId: right!.id,
      relationScore: Math.round(-18 - ideologyGap * 22),
      tension: 0.58 + ideologyGap * 0.18,
      trust: 0.3 - ideologyGap * 0.08,
      rivalry: 0.42 + ideologyGap * 0.16,
      tradeDependency: 0.34,
      conflictState: "skirmish",
      blockadePressure: 0.08,
      incidentLevel: 0.32 + ideologyGap * 0.08,
      activeFronts: [],
      pressureBreakdown: [
        {
          label: "Shared trade lanes",
          value: 0.34,
          detail: "Both factions still depend on the inner-lane exchange spine.",
        },
        {
          label: "Ideology friction",
          value: ideologyGap,
          detail: "Their governing doctrines read the same scarcity very differently.",
        },
      ],
    },
  ];
}

function hydrateExistingColony(
  colony: ColonyRecord,
  state: StarSystemState,
): ColonyRecord {
  return {
    ...colony,
    popGroups: colony.popGroups.map((group) => ({ ...group })),
    averageHappiness: colony.averageHappiness ?? 0.55,
    averageLoyalty: colony.averageLoyalty ?? 0.56,
    averageProductivity: colony.averageProductivity ?? 0.58,
    infrastructure: { ...colony.infrastructure },
    ideologyProfile: clampIdeologyProfile(colony.ideologyProfile),
    blockadePressure: colony.blockadePressure ?? 0,
    eventModifiers: colony.eventModifiers.map((modifier) =>
      hydrateColonyModifier(modifier, colony.id),
    ),
    pressureSummary: [...colony.pressureSummary],
    driftSummary: [...colony.driftSummary],
    locationKind:
      colony.locationKind ??
      (state.stations.some((station) => station.id === colony.locationEntityId)
        ? "station"
        : "planet"),
  };
}

function hydrateDiplomacyRecord(
  record: DiplomacyRelationRecord,
): DiplomacyRelationRecord {
  return {
    ...record,
    conflictState: record.conflictState ?? "peace",
    blockadePressure: record.blockadePressure ?? 0,
    incidentLevel: record.incidentLevel ?? 0,
    activeFronts: [...(record.activeFronts ?? [])],
    pressureBreakdown: record.pressureBreakdown.map((pressure) => ({ ...pressure })),
  };
}

function hydrateFleetRecord(record: FleetRecord): FleetRecord {
  return {
    ...record,
    destinationEntityId: record.destinationEntityId ?? null,
    routeEntityIds: [...record.routeEntityIds],
    missionType: record.missionType ?? "hold",
    mode: record.mode ?? "orbiting",
    transitProgress: record.transitProgress ?? 0,
    etaHours: record.etaHours ?? 0,
    transitTotalHours: record.transitTotalHours ?? record.etaHours ?? 0,
    intentLabel: record.intentLabel ?? "Holding orbit",
    recentAction: record.recentAction ?? "Standing watch",
  };
}

function hydrateHistoryEvent(event: HistoryEvent): HistoryEvent {
  return {
    ...event,
    tags: [...event.tags],
    involvedFactionIds: [...(event.involvedFactionIds ?? [])],
    consequences: event.consequences?.map((entry) => ({ ...entry })),
    sourceType: event.sourceType ?? "simulation",
    sourceId: event.sourceId,
  };
}

function hydrateBattleRecord(record: BattleRecord): BattleRecord {
  return {
    ...record,
    participatingFleetIds: [...record.participatingFleetIds],
    participatingFactionIds: [...record.participatingFactionIds],
    sideSummaries: record.sideSummaries.map((side) => ({
      ...side,
      fleetIds: [...side.fleetIds],
      doctrineSummary: [...side.doctrineSummary],
      retreatingFleetIds: [...side.retreatingFleetIds],
    })),
    casualtySummary: record.casualtySummary.map((entry) => ({ ...entry })),
    retreatSummary: record.retreatSummary.map((entry) => ({
      ...entry,
      retreatingFleetIds: [...entry.retreatingFleetIds],
    })),
    highlights: record.highlights.map((highlight) => ({ ...highlight, tags: [...highlight.tags] })),
    phaseTimeline: record.phaseTimeline.map((beat) => ({ ...beat })),
    currentPhase: record.currentPhase ?? "forming",
    battleState: record.battleState ?? "forming",
    locationName: record.locationName ?? record.locationEntityId,
    archiveTimeHours: record.archiveTimeHours ?? ((record.resolvedTimeHours ?? record.startTimeHours) + 96),
    outcome: { ...record.outcome },
  };
}

function hydrateColonyModifier(
  modifier: ColonyStatusModifier,
  colonyId: string,
): ColonyStatusModifier {
  return {
    ...modifier,
    sourceType: modifier.sourceType ?? "event",
    sourceId: modifier.sourceId ?? modifier.id,
    targetKind: "colony",
    targetId: modifier.targetId ?? colonyId,
    stackMode: modifier.stackMode ?? "refresh",
    tags: [...(modifier.tags ?? [])],
    effects: createColonyModifierEffects(modifier.effects),
  };
}

function hydrateFleetModifier(modifier: FleetStatusModifier): FleetStatusModifier {
  return {
    ...modifier,
    sourceType: modifier.sourceType ?? "power",
    sourceId: modifier.sourceId ?? modifier.id,
    targetKind: "fleet",
    targetId: modifier.targetId,
    stackMode: modifier.stackMode ?? "refresh",
    tags: [...(modifier.tags ?? [])],
    effects: createFleetModifierEffects(modifier.effects),
  };
}

function hydrateSystemModifier(modifier: SystemStatusModifier): SystemStatusModifier {
  return {
    ...modifier,
    sourceType: modifier.sourceType ?? "power",
    sourceId: modifier.sourceId ?? modifier.id,
    targetKind: "system",
    targetId: modifier.targetId,
    stackMode: modifier.stackMode ?? "refresh",
    tags: [...(modifier.tags ?? [])],
    effects: createSystemModifierEffects(modifier.effects),
  };
}

function summarizeFactionPressures(
  colonies: ColonyRecord[],
  faction: FactionSummary,
): string[] {
  const pressureCounts = new Map<string, number>();

  for (const colony of colonies) {
    for (const label of colony.pressureSummary) {
      pressureCounts.set(label, (pressureCounts.get(label) ?? 0) + 1);
    }
  }

  const sorted = [...pressureCounts.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 3)
    .map(([label]) => label);

  if (sorted.length === 0) {
    return [faction.averageStability >= 0.55 ? "stable civic baseline" : "quiet strain"];
  }

  return sorted;
}

function createSeededFleets(state: StarSystemState): FleetRecord[] {
  const factionById = new Map(state.factions.map((faction) => [faction.id, faction]));
  const templates: Array<{
    id: string;
    name: string;
    ownerFactionId: string;
    homeEntityId: string;
    doctrine: FleetDoctrine;
    strength: number;
    supply: number;
    morale: number;
    readiness: number;
    sensorStrength: number;
    bombardmentStrength: number;
    blockadeStrength: number;
    escortWeight: number;
    missionType: FleetRecord["missionType"];
    intentLabel: string;
    recentAction: string;
  }> = [
    {
      id: "fleet-meridian-shield",
      name: "Meridian Shield",
      ownerFactionId: "faction-meridian-league",
      homeEntityId: "station-meridian-ring",
      doctrine: "line",
      strength: 84,
      supply: 0.76,
      morale: 0.68,
      readiness: 0.64,
      sensorStrength: 0.62,
      bombardmentStrength: 0.44,
      blockadeStrength: 0.4,
      escortWeight: 0.72,
      missionType: "hold",
      intentLabel: "Holding the Meridian markets together",
      recentAction: "Guarding Meridian Ring",
    },
    {
      id: "fleet-vigilant-courier",
      name: "Vigilant Courier Wing",
      ownerFactionId: "faction-meridian-league",
      homeEntityId: "station-archivum-9",
      doctrine: "interceptor",
      strength: 58,
      supply: 0.72,
      morale: 0.71,
      readiness: 0.69,
      sensorStrength: 0.78,
      bombardmentStrength: 0.26,
      blockadeStrength: 0.22,
      escortWeight: 0.58,
      missionType: "patrol",
      intentLabel: "Patrolling the research corridor",
      recentAction: "Cycling outer-lane patrols",
    },
    {
      id: "fleet-helion-spear",
      name: "Helion Spear",
      ownerFactionId: "faction-helion-combine",
      homeEntityId: "station-dawn-array",
      doctrine: "siege",
      strength: 92,
      supply: 0.81,
      morale: 0.66,
      readiness: 0.7,
      sensorStrength: 0.58,
      bombardmentStrength: 0.71,
      blockadeStrength: 0.82,
      escortWeight: 0.36,
      missionType: "blockade",
      intentLabel: "Driving toward Meridian Ring",
      recentAction: "Committing to an inner-lane blockade run",
    },
    {
      id: "fleet-solar-talon",
      name: "Solar Talon",
      ownerFactionId: "faction-helion-combine",
      homeEntityId: "body-planet-3",
      doctrine: "raider",
      strength: 64,
      supply: 0.69,
      morale: 0.63,
      readiness: 0.67,
      sensorStrength: 0.74,
      bombardmentStrength: 0.34,
      blockadeStrength: 0.58,
      escortWeight: 0.28,
      missionType: "patrol",
      intentLabel: "Harassing outer-lane traffic",
      recentAction: "Shadowing the ash-belt corridor",
    },
  ];

  return templates.map((template) => ({
    ...template,
    color: factionById.get(template.ownerFactionId)?.color ?? "#ffffff",
    currentEntityId: template.id === "fleet-helion-spear" ? "station-dawn-array" : template.homeEntityId,
    originEntityId: template.homeEntityId,
    destinationEntityId: template.id === "fleet-helion-spear" ? "station-meridian-ring" : null,
    mode: template.id === "fleet-helion-spear" ? "transit" : "orbiting",
    transitProgress: 0,
    etaHours: template.id === "fleet-helion-spear" ? 10 : 0,
    transitTotalHours: template.id === "fleet-helion-spear" ? 10 : 0,
    routeEntityIds:
      template.id === "fleet-helion-spear"
        ? [template.homeEntityId, "station-meridian-ring"]
        : [template.homeEntityId],
  }));
}

function createSeededRecentBattles(state: StarSystemState): BattleRecord[] {
  const meridianFaction = state.factions.find(
    (faction) => faction.id === "faction-meridian-league",
  );
  const helionFaction = state.factions.find(
    (faction) => faction.id === "faction-helion-combine",
  );

  if (!meridianFaction || !helionFaction) {
    return [];
  }

  return [
    {
      id: `battle-${state.id}-meridian-embers`,
      locationEntityId: "station-meridian-ring",
      locationName: "Meridian Ring",
      participatingFleetIds: ["fleet-meridian-shield", "fleet-solar-talon"],
      participatingFactionIds: [meridianFaction.id, helionFaction.id],
      battleState: "resolved",
      startTimeHours: -14,
      resolvedTimeHours: -7,
      archiveTimeHours: 72,
      battleSeed: `${state.seed}::battle-meridian-embers`,
      sideSummaries: [
        {
          factionId: meridianFaction.id,
          fleetIds: ["fleet-meridian-shield"],
          doctrineSummary: ["line"],
          initialStrength: 96,
          remainingStrength: 84,
          casualties: 12,
          moraleShock: 0.18,
          retreatingFleetIds: [],
        },
        {
          factionId: helionFaction.id,
          fleetIds: ["fleet-solar-talon"],
          doctrineSummary: ["raider"],
          initialStrength: 82,
          remainingStrength: 64,
          casualties: 18,
          moraleShock: 0.26,
          retreatingFleetIds: ["fleet-solar-talon"],
        },
      ],
      outcome: {
        winnerFactionId: meridianFaction.id,
        resultLabel: "Recent victory",
        detail: "Meridian League recently broke a raider strike at Meridian Ring and kept the trade hub open.",
        isPyrrhic: false,
      },
      casualtySummary: [
        { factionId: meridianFaction.id, casualties: 12 },
        { factionId: helionFaction.id, casualties: 18 },
      ],
      retreatSummary: [
        { factionId: meridianFaction.id, retreatingFleetIds: [] },
        { factionId: helionFaction.id, retreatingFleetIds: ["fleet-solar-talon"] },
      ],
      highlights: [
        {
          id: "battle-meridian-embers-formed",
          phase: "forming",
          timeOffsetHours: 0,
          headline: "Battle Forming at Meridian Ring",
          detail: "A Helion raider strike tried to catch Meridian Ring during a vulnerable convoy cycle.",
          severity: "warning",
          tags: ["battle", "forming", "fleets"],
        },
        {
          id: "battle-meridian-embers-exchange",
          phase: "exchange",
          timeOffsetHours: 2,
          headline: "First Major Exchange at Meridian Ring",
          detail: "Meridian Shield met Solar Talon head-on in the approach lanes.",
          severity: "major",
          tags: ["battle", "exchange", "fleets"],
        },
        {
          id: "battle-meridian-embers-retreat",
          phase: "retreat",
          timeOffsetHours: 6,
          headline: "Solar Talon Breaks Off",
          detail: "The Helion raider wing withdrew once local escorts stabilized the lane.",
          severity: "warning",
          tags: ["battle", "retreat", "fleets"],
        },
        {
          id: "battle-meridian-embers-victory",
          phase: "aftermath",
          timeOffsetHours: 7,
          headline: "Meridian Ring Holds",
          detail: "The trade hub survived the strike and turned the clash into a local legend overnight.",
          severity: "major",
          tags: ["battle", "victory", "trade"],
        },
      ],
      phaseTimeline: [
        {
          phase: "forming",
          label: "Forming lines",
          startOffsetHours: 0,
          durationHours: 1,
          intensity: 0.24,
        },
        {
          phase: "exchange",
          label: "Opening exchange",
          startOffsetHours: 1,
          durationHours: 3,
          intensity: 0.88,
          favoredFactionId: meridianFaction.id,
        },
        {
          phase: "collapse",
          label: "Raider collapse",
          startOffsetHours: 4,
          durationHours: 2,
          intensity: 0.92,
          favoredFactionId: meridianFaction.id,
        },
        {
          phase: "retreat",
          label: "Retreat vector",
          startOffsetHours: 6,
          durationHours: 1,
          intensity: 0.5,
          favoredFactionId: meridianFaction.id,
        },
        {
          phase: "aftermath",
          label: "Aftermath",
          startOffsetHours: 7,
          durationHours: 65,
          intensity: 0.16,
          favoredFactionId: meridianFaction.id,
        },
      ],
      currentPhase: "aftermath",
    },
  ];
}

function seedHistoricalBattleCooldowns(state: StarSystemState): void {
  for (const battle of state.battles) {
    if (battle.startTimeHours >= 0) {
      continue;
    }

    for (const highlight of battle.highlights) {
      state.eventCooldowns[`battle-highlight::${battle.id}::${highlight.id}`] =
        battle.startTimeHours + highlight.timeOffsetHours;
    }
  }
}
