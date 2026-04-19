import { clamp } from "../shared/math";
import { createPrng, deriveSeed, type SeedConfig } from "../shared/prng";
import type { HistoryEvent } from "../history/historyTypes";
import type {
  ConflictState,
  StarSystemState,
} from "./systemTypes";
import type {
  SectorConnectionRecord,
  PlayerState,
  SectorSystemSummaryRecord,
  SectorTransitRecord,
  SectorUniverseState,
} from "./sectorTypes";
import { generateStarSystem } from "./systemGenerator";
import { buildInitialSectorSystemSummary } from "../sim/sector/systemSummary";
import { recalculateSectorAggregates } from "../sim/sector/sectorSimulation";
import { processUniverseHistory } from "../history/historyArchive";
import { createDefaultCommandBudget } from "../sim/commands/commandTypes";

interface SectorProfile {
  name: string;
  meridianBias: number;
  helionBias: number;
  prosperityBias: number;
  instabilityBias: number;
  tradeBias: number;
  researchBias: number;
  industrialBias: number;
  conflictState: ConflictState;
  strategicTags: string[];
  anomalyFlags: string[];
  bootstrapTitle: string;
  bootstrapDetail: string;
}

const SYSTEM_PROFILES: readonly SectorProfile[] = [
  {
    name: "Aurelion Reach",
    meridianBias: 0.08,
    helionBias: 0.04,
    prosperityBias: 0.04,
    instabilityBias: 0.02,
    tradeBias: 0.18,
    researchBias: 0.04,
    industrialBias: 0.06,
    conflictState: "skirmish",
    strategicTags: ["sector anchor", "trade spine"],
    anomalyFlags: [],
    bootstrapTitle: "Sector Charter Ratified at Aurelion Reach",
    bootstrapDetail:
      "Aurelion Reach remains the sector's central exchange, where both factions still test how much tension the shared lanes can bear.",
  },
  {
    name: "Cinder Gate",
    meridianBias: -0.08,
    helionBias: 0.2,
    prosperityBias: 0.02,
    instabilityBias: 0.08,
    tradeBias: 0.06,
    researchBias: -0.03,
    industrialBias: 0.18,
    conflictState: "standoff",
    strategicTags: ["forge belt", "industrial gate"],
    anomalyFlags: [],
    bootstrapTitle: "Cinder Gate Expands Its Forge Belt",
    bootstrapDetail:
      "Helion-backed refiners turned Cinder Gate into a harder industrial hinge, but labor strain followed close behind.",
  },
  {
    name: "Myria Vale",
    meridianBias: 0.18,
    helionBias: -0.05,
    prosperityBias: 0.12,
    instabilityBias: -0.04,
    tradeBias: 0.08,
    researchBias: 0.02,
    industrialBias: 0,
    conflictState: "peace",
    strategicTags: ["agrarian reserve", "refuge path"],
    anomalyFlags: [],
    bootstrapTitle: "Myria Vale Opens Refuge Terraces",
    bootstrapDetail:
      "Myria Vale grew around generous food belts and a civic promise to absorb people displaced from harsher lanes.",
  },
  {
    name: "Khepri Verge",
    meridianBias: -0.04,
    helionBias: 0.16,
    prosperityBias: 0.06,
    instabilityBias: 0.02,
    tradeBias: 0.04,
    researchBias: 0.05,
    industrialBias: 0.1,
    conflictState: "standoff",
    strategicTags: ["solar bastion", "relay choke"],
    anomalyFlags: ["flare-prone"],
    bootstrapTitle: "Khepri Verge Fortifies the Inner Relay",
    bootstrapDetail:
      "Khepri Verge became a radiant Helion strongpoint, rich in energy and deeply nervous about losing the relay corridor.",
  },
  {
    name: "Nacre Drift",
    meridianBias: 0.1,
    helionBias: 0.02,
    prosperityBias: 0.08,
    instabilityBias: 0,
    tradeBias: -0.02,
    researchBias: 0.18,
    industrialBias: -0.04,
    conflictState: "peace",
    strategicTags: ["research corridor", "deep archive"],
    anomalyFlags: ["precursor-noise"],
    bootstrapTitle: "Nacre Drift Registers Strange Deep Signals",
    bootstrapDetail:
      "Outer-orbit observatories at Nacre Drift made it the sector's quiet research nerve, with rumors of stranger things underneath.",
  },
  {
    name: "Talon Expanse",
    meridianBias: 0.02,
    helionBias: 0.06,
    prosperityBias: -0.08,
    instabilityBias: 0.16,
    tradeBias: -0.06,
    researchBias: -0.02,
    industrialBias: 0.12,
    conflictState: "skirmish",
    strategicTags: ["strained frontier", "convoy graveyard"],
    anomalyFlags: [],
    bootstrapTitle: "Talon Expanse Slips Toward Frontier Violence",
    bootstrapDetail:
      "Sparse routes, hard extraction, and too many armed escorts made Talon Expanse one of the sector's least forgiving frontiers.",
  },
  {
    name: "Lumen Narrows",
    meridianBias: 0.06,
    helionBias: 0.08,
    prosperityBias: 0.03,
    instabilityBias: 0.07,
    tradeBias: 0.14,
    researchBias: 0,
    industrialBias: 0.04,
    conflictState: "skirmish",
    strategicTags: ["border market", "contested narrows"],
    anomalyFlags: [],
    bootstrapTitle: "Lumen Narrows Becomes a Border Market",
    bootstrapDetail:
      "Lumen Narrows lives off traffic and brinkmanship, with both factions convinced the other is inches from overreach.",
  },
] as const;

export function generateSectorUniverse(seedConfig: SeedConfig): SectorUniverseState {
  const universeSeed = seedConfig.universeSeed.trim() || "worldbox-in-space";
  const sectorSeed = deriveSeed(universeSeed, "sector");
  const sectorRandom = createPrng(sectorSeed);
  const activeProfile = SYSTEM_PROFILES[0]!;
  const activeDetail = buildDetailedSystem(universeSeed, seedConfig.systemSeed ?? "aurelion-reach", {
    ...activeProfile,
    name: seedConfig.systemName ?? activeProfile.name,
  });
  const systems: SectorSystemSummaryRecord[] = [];

  systems.push(
    buildInitialSectorSystemSummary(activeDetail, {
      position: buildSectorPosition(0, sectorRandom),
      visited: true,
      detailCacheState: "active",
      lastDetailedSyncHours: 0,
      anomalyFlags: [...activeProfile.anomalyFlags],
    }),
  );
  systems[0]!.strategicImportanceTags = uniqueTags([
    ...systems[0]!.strategicImportanceTags,
    ...activeProfile.strategicTags,
  ]);
  systems[0]!.conflictState = activeProfile.conflictState;

  for (let index = 1; index < SYSTEM_PROFILES.length; index += 1) {
    const profile = SYSTEM_PROFILES[index]!;
    const systemSeed = deriveSeed(sectorSeed, `system-${index}`);
    const detail = buildDetailedSystem(universeSeed, systemSeed, profile);
    const summary = buildInitialSectorSystemSummary(detail, {
      position: buildSectorPosition(index, sectorRandom),
      visited: false,
      detailCacheState: "none",
      lastDetailedSyncHours: 0,
      anomalyFlags: [...profile.anomalyFlags],
    });
    summary.strategicImportanceTags = uniqueTags([
      ...summary.strategicImportanceTags,
      ...profile.strategicTags,
    ]);
    summary.conflictState = profile.conflictState;
    systems.push(summary);
  }

  const sectorId = `sector-${sectorRandom.int(1000, 9999)}`;
  const connections = buildSectorConnections(systems);
  const transits = buildInitialTransits(systems, connections);
  const history = systems
    .flatMap((summary) => summary.recentHeadlines)
    .sort((left, right) => right.timeHours - left.timeHours)
    .slice(0, 48);

  const state: SectorUniverseState = {
    sectorId,
    seed: sectorSeed,
    name: "Helios Verge Sector",
    simulationTimeHours: 0,
    nextEventSequence: 1,
    eventCooldowns: {},
    commandBudget: createDefaultCommandBudget(),
    player: createDefaultPlayerState(activeDetail.factions[0]?.id ?? null),
    systems,
    connections,
    transits,
    factions: activeDetail.factions.map((faction) => ({
      ...faction,
      colonyIds: [],
      fleetIds: [],
      pressureSummary: [],
      totalPopulation: 0,
      averageStability: 0.5,
      averageProsperity: 0.5,
      navalReadiness: 0.5,
      conflictStance: "peace",
    })),
    diplomacy: [],
    history,
    historyArchive: [],
    historyChains: [],
    legends: [],
    aftermathMarkers: [],
    sectorChronicle: {
      summary: "Helios Verge Sector is still writing its first major myths.",
      identitySummary: "Helios Verge Sector is still writing its first major myths.",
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
    activeSystemId: activeDetail.id,
    activeSystemState: activeDetail,
    cachedDetailedSystems: [],
    visitedSystemIds: [activeDetail.id],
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

function buildDetailedSystem(
  universeSeed: string,
  systemSeed: string,
  profile: SectorProfile,
): StarSystemState {
  const detail = generateStarSystem({
    universeSeed,
    systemSeed,
    systemName: profile.name,
  });

  tuneDetailedSystem(detail, profile);
  return detail;
}

function tuneDetailedSystem(detail: StarSystemState, profile: SectorProfile): void {
  const factionScale = new Map<string, number>([
    ["faction-meridian-league", 1 + profile.meridianBias],
    ["faction-helion-combine", 1 + profile.helionBias],
  ]);

  for (const colony of detail.colonies) {
    const ownerScale = factionScale.get(colony.ownerFactionId) ?? 1;
    colony.totalPopulation = Math.max(6_000, Math.round(colony.totalPopulation * ownerScale));
    colony.prosperity = clamp(colony.prosperity + profile.prosperityBias, 0.04, 0.96);
    colony.unrest = clamp(colony.unrest + profile.instabilityBias, 0.02, 0.96);
    colony.stability = clamp(colony.stability - profile.instabilityBias * 0.8, 0.04, 0.96);
    colony.industrialOutput = clamp(colony.industrialOutput + profile.industrialBias, 0, 12);
    colony.researchOutput = clamp(colony.researchOutput + profile.researchBias, 0, 12);

    for (const group of colony.popGroups) {
      group.size = Math.max(100, Math.round(group.size * ownerScale));
      group.happiness = clamp(group.happiness + profile.prosperityBias * 0.4, 0.05, 0.95);
      group.loyalty = clamp(group.loyalty - profile.instabilityBias * 0.35, 0.05, 0.95);
    }
  }

  for (const route of detail.tradeRoutes) {
    route.throughput = clamp(route.throughput * (1 + profile.tradeBias), 2, 36);
    route.effectiveThroughput = route.throughput;
    route.danger = clamp(route.danger + Math.max(profile.instabilityBias, 0) * 0.35, 0.04, 0.86);
  }

  for (const fleet of detail.fleets) {
    const ownerScale = factionScale.get(fleet.ownerFactionId) ?? 1;
    fleet.strength = Math.max(12, Math.round(fleet.strength * ownerScale));
    fleet.morale = clamp(fleet.morale - profile.instabilityBias * 0.1, 0.2, 0.95);
    fleet.readiness = clamp(fleet.readiness + profile.tradeBias * 0.08, 0.2, 0.95);
  }

  for (const relation of detail.diplomacy) {
    relation.conflictState = profile.conflictState;
    relation.tension = clamp(relation.tension + profile.instabilityBias * 0.6, 0, 1);
    relation.tradeDependency = clamp(relation.tradeDependency + profile.tradeBias * 0.2, 0, 1);
  }

  prependBootstrapHistory(detail, profile);
}

function prependBootstrapHistory(detail: StarSystemState, profile: SectorProfile): void {
  const event: HistoryEvent = {
    id: `sector-bootstrap-${detail.id}`,
    timeHours: 0,
    title: profile.bootstrapTitle,
    detail: profile.bootstrapDetail,
    severity: profile.conflictState === "peace" ? "info" : "warning",
    tags: ["sector", "bootstrap", ...profile.strategicTags.map((tag) => tag.replace(/\s+/g, "-"))],
    locationEntityId: detail.id,
    locationName: detail.name,
    involvedFactionIds: detail.factions.map((faction) => faction.id),
    cause: "Sector-scale seeded initialization",
  };

  detail.history = [event, ...detail.history]
    .sort((left, right) => right.timeHours - left.timeHours)
    .slice(0, 24);
}

function buildSectorPosition(index: number, random: ReturnType<typeof createPrng>): { x: number; y: number } {
  const radius = 24 + index * 9 + random.float(-1.2, 1.2);
  const angle = (Math.PI * 2 * index) / SYSTEM_PROFILES.length + random.float(-0.22, 0.22);
  return {
    x: Math.cos(angle) * radius,
    y: Math.sin(angle) * radius * (0.78 + random.float(-0.08, 0.08)),
  };
}

function buildSectorConnections(
  systems: SectorSystemSummaryRecord[],
): SectorConnectionRecord[] {
  const connections: SectorConnectionRecord[] = [];

  for (let index = 0; index < systems.length; index += 1) {
    const current = systems[index]!;
    const next = systems[(index + 1) % systems.length]!;
    connections.push(createConnection(current, next, "spine"));

    if (index < systems.length - 2) {
      const skip = systems[index + 2]!;
      connections.push(createConnection(current, skip, "cross"));
    }
  }

  return dedupeConnections(connections);
}

function createConnection(
  left: SectorSystemSummaryRecord,
  right: SectorSystemSummaryRecord,
  type: "spine" | "cross",
): SectorConnectionRecord {
  const distance = Math.hypot(left.position.x - right.position.x, left.position.y - right.position.y) / 32;
  const tradeWeight = clamp(
    ((left.tradeImportance + right.tradeImportance) / 2) * (type === "spine" ? 1.05 : 0.82),
    0.08,
    0.95,
  );
  const danger = clamp(
    (left.instability + right.instability) / 2 * (type === "cross" ? 1.08 : 0.9),
    0.04,
    0.78,
  );

  return {
    id: `sector-link-${[left.id, right.id].sort().join("-")}`,
    fromSystemId: left.id,
    toSystemId: right.id,
    distance,
    tradeWeight,
    danger,
  };
}

function dedupeConnections(
  connections: SectorConnectionRecord[],
): SectorConnectionRecord[] {
  const byId = new Map<string, SectorConnectionRecord>();

  for (const connection of connections) {
    if (!byId.has(connection.id)) {
      byId.set(connection.id, connection);
    }
  }

  return [...byId.values()];
}

function buildInitialTransits(
  systems: SectorSystemSummaryRecord[],
  connections: SectorConnectionRecord[],
): SectorTransitRecord[] {
  const aurelion = systems[0];
  const myria = systems.find((summary) => summary.name === "Myria Vale");
  const talon = systems.find((summary) => summary.name === "Talon Expanse");
  const cinder = systems.find((summary) => summary.name === "Cinder Gate");

  if (!aurelion || !myria || !talon || !cinder) {
    return [];
  }

  const convoyLink = connections.find(
    (connection) =>
      connection.fromSystemId === myria.id && connection.toSystemId === aurelion.id ||
      connection.fromSystemId === aurelion.id && connection.toSystemId === myria.id,
  );
  const reinforcementLink = connections.find(
    (connection) =>
      connection.fromSystemId === cinder.id && connection.toSystemId === talon.id ||
      connection.fromSystemId === talon.id && connection.toSystemId === cinder.id,
  );

  return [
    convoyLink && {
      id: "sector-transit-convoy-1",
      fromSystemId: myria.id,
      toSystemId: aurelion.id,
      factionId: "faction-meridian-league",
      strength: 12,
      count: 1,
      remainingHours: Math.max(18, Math.round(convoyLink.distance * 22)),
      totalHours: Math.max(18, Math.round(convoyLink.distance * 22)),
      purpose: "convoy",
      label: "Refuge Grain Convoy",
    },
    reinforcementLink && {
      id: "sector-transit-reinforcement-1",
      fromSystemId: cinder.id,
      toSystemId: talon.id,
      factionId: "faction-helion-combine",
      strength: 18,
      count: 2,
      remainingHours: Math.max(18, Math.round(reinforcementLink.distance * 24)),
      totalHours: Math.max(18, Math.round(reinforcementLink.distance * 24)),
      purpose: "reinforcement",
      label: "Helion Border Reinforcement",
    },
  ].filter((entry): entry is SectorTransitRecord => Boolean(entry));
}

function uniqueTags(tags: string[]): string[] {
  return [...new Set(tags)].slice(0, 4);
}
