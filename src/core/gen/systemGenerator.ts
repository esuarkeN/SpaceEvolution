import { radians } from "../shared/math";
import { composeSeed, createPrng, deriveSeed, type SeedConfig } from "../shared/prng";
import { hydrateStarSystemState } from "../sim/stateHydration";
import type {
  FactionSummary,
  OrbitalBodyRecord,
  ResourceCapacities,
  ResourceStore,
  StarSystemState,
  StationRecord,
  TradeRouteRecord,
} from "./systemTypes";

const STAR_ARCHETYPES = [
  {
    spectralClass: "G",
    color: "#ffd37b",
    mass: 1,
    luminosity: 1,
    radius: 0.2,
    description: "A patient yellow star feeding long-lived orbital economies.",
  },
  {
    spectralClass: "K",
    color: "#ffb36a",
    mass: 0.82,
    luminosity: 0.62,
    radius: 0.18,
    description: "A warm orange star with reliable solar belts and steady seasons.",
  },
  {
    spectralClass: "F",
    color: "#fff3c4",
    mass: 1.18,
    luminosity: 1.55,
    radius: 0.23,
    description: "A brighter white star whose prosperity comes with harsher flare cycles.",
  },
] as const;

const PLANET_ARCHETYPES = [
  {
    title: "temperate world",
    colors: ["#71b4ff", "#4ac0ae", "#c4f1ff"],
    description: "A broad world of ocean shelves, cloud belts, and colony ambition.",
  },
  {
    title: "ash giant",
    colors: ["#d38e61", "#af6d4f", "#f6c594"],
    description: "A rusted planet rich in metals and industrial opportunity.",
  },
  {
    title: "storm gas dwarf",
    colors: ["#88a8ff", "#7585d6", "#d9e1ff"],
    description: "A compact gas world ringed by volatile harvest platforms.",
  },
  {
    title: "ice frontier",
    colors: ["#9fe6ff", "#c5f5ff", "#8bc0ff"],
    description: "A cold outer world where endurance matters more than comfort.",
  },
] as const;

const FACTIONS: readonly FactionSummary[] = [
  {
    id: "faction-meridian-league",
    name: "Meridian League",
    color: "#78d4ff",
    ideology: "Mutualist frontier charter",
    doctrine: "Distributed trade defense",
    flavorTags: ["station-born", "mercantile", "pragmatic"],
    ideologyProfile: {
      order: -0.22,
      expansion: 0.24,
      materialism: 0.16,
      militarism: -0.3,
    },
    baselineIdeology: {
      order: -0.22,
      expansion: 0.24,
      materialism: 0.16,
      militarism: -0.3,
    },
    colonyIds: [],
    totalPopulation: 0,
    averageStability: 0.5,
    averageProsperity: 0.5,
    pressureSummary: [],
    resilience: 0.62,
    fleetIds: [],
    navalReadiness: 0.5,
    conflictStance: "peace",
  },
  {
    id: "faction-helion-combine",
    name: "Helion Combine",
    color: "#ffb35f",
    ideology: "Solar prestige technocracy",
    doctrine: "Energy-denial sieges",
    flavorTags: ["industrial", "solar cult", "expansionist"],
    ideologyProfile: {
      order: 0.42,
      expansion: 0.18,
      materialism: 0.48,
      militarism: 0.34,
    },
    baselineIdeology: {
      order: 0.42,
      expansion: 0.18,
      materialism: 0.48,
      militarism: 0.34,
    },
    colonyIds: [],
    totalPopulation: 0,
    averageStability: 0.5,
    averageProsperity: 0.5,
    pressureSummary: [],
    resilience: 0.74,
    fleetIds: [],
    navalReadiness: 0.5,
    conflictStance: "peace",
  },
] as const;

function createCapacities(overrides: Partial<ResourceCapacities>): ResourceCapacities {
  return {
    food: overrides.food ?? 100,
    metals: overrides.metals ?? 100,
    rareMaterials: overrides.rareMaterials ?? 80,
    fuel: overrides.fuel ?? 100,
    energy: overrides.energy ?? 160,
    components: overrides.components ?? 100,
  };
}

function createStores(
  capacities: ResourceCapacities,
  fillRatio: number,
  overrides: Partial<ResourceStore>,
): ResourceStore {
  return {
    food: overrides.food ?? capacities.food * fillRatio,
    metals: overrides.metals ?? capacities.metals * fillRatio,
    rareMaterials: overrides.rareMaterials ?? capacities.rareMaterials * fillRatio,
    fuel: overrides.fuel ?? capacities.fuel * fillRatio,
    energy: overrides.energy ?? capacities.energy * fillRatio,
    components: overrides.components ?? capacities.components * fillRatio,
  };
}

export function generateStarSystem(seedConfig: SeedConfig): StarSystemState {
  const universeSeed = seedConfig.universeSeed.trim() || "archive-alpha";
  const systemSeed = seedConfig.systemSeed ?? deriveSeed(universeSeed, "system");
  const random = createPrng(composeSeed(universeSeed, systemSeed));
  const starProfile = random.pick(STAR_ARCHETYPES);
  const systemName = seedConfig.systemName ?? createSystemName(random);

  const starId = "body-star";
  const bodies: OrbitalBodyRecord[] = [
    {
      id: starId,
      name: `${systemName} ${starProfile.spectralClass}`,
      kind: "star",
      description: starProfile.description,
      color: starProfile.color,
      radius: starProfile.radius,
      mass: starProfile.mass,
      luminosity: starProfile.luminosity,
      parentId: null,
    },
  ];

  const planetDistances = [0.46, 0.91, 1.55, 2.7];
  const moonTargets = [1, 2];

  for (let index = 0; index < planetDistances.length; index += 1) {
    const archetype = PLANET_ARCHETYPES[index % PLANET_ARCHETYPES.length];
    const bodyId = `body-planet-${index + 1}`;
    const distance = planetDistances[index] + random.float(-0.05, 0.08);
    const planetName = `${systemName} ${roman(index + 1)}`;
    const mass = 0.4 + random.float(0.1, 2.4);
    const radius = 0.045 + index * 0.015 + random.float(-0.005, 0.008);
    const color = random.pick(archetype.colors);

    bodies.push({
      id: bodyId,
      name: planetName,
      kind: "planet",
      description: `A ${archetype.title} at ${distance.toFixed(2)} AU. ${archetype.description}`,
      color,
      radius,
      mass,
      parentId: starId,
      orbit: {
        parentId: starId,
        semiMajorAxis: distance,
        eccentricity: random.float(0.01, 0.14),
        inclination: radians(random.float(-5, 5)),
        longitudeOfAscendingNode: radians(random.float(0, 360)),
        argumentOfPeriapsis: radians(random.float(0, 360)),
        meanAnomalyAtEpoch: radians(random.float(0, 360)),
        orbitalPeriodDays: Math.sqrt((distance ** 3) / starProfile.mass) * 365.25,
        epochDays: 0,
      },
    });

    if (moonTargets.includes(index)) {
      const moonIndex = moonTargets.indexOf(index) + 1;
      const moonDistance = 0.11 + moonIndex * 0.035 + random.float(0.015, 0.04);
      bodies.push({
        id: `body-moon-${moonIndex}`,
        name: `${planetName}-${String.fromCharCode(96 + moonIndex + 1)}`,
        kind: "moon",
        description: "A mineral-rich moon whose orbit makes it a natural logistics waypoint.",
        color: random.pick(["#dce8ff", "#c8d1e0", "#ffe0b8"]),
        radius: 0.02 + random.float(-0.003, 0.003),
        mass: 0.08 + random.float(0.02, 0.12),
        parentId: bodyId,
        orbit: {
          parentId: bodyId,
          semiMajorAxis: moonDistance,
          eccentricity: random.float(0.01, 0.06),
          inclination: radians(random.float(-6, 6)),
          longitudeOfAscendingNode: radians(random.float(0, 360)),
          argumentOfPeriapsis: radians(random.float(0, 360)),
          meanAnomalyAtEpoch: radians(random.float(0, 360)),
          orbitalPeriodDays: 22 + random.float(3, 14),
          epochDays: 0,
        },
      });
    }
  }

  const stations = createStations(systemName);
  const tradeRoutes = createTradeRoutes(stations);

  return hydrateStarSystemState({
    id: `system-${hashShort(systemSeed)}`,
    seed: systemSeed,
    name: systemName,
    simulationTimeHours: 0,
    nextEventSequence: 3,
    eventCooldowns: {},
    powerCooldowns: {},
    starId,
    bodies,
    stations,
    factions: [...FACTIONS],
    colonies: [],
    diplomacy: [],
    fleets: [],
    fleetModifiers: [],
    battles: [],
    systemModifiers: [],
    tradeRoutes,
    history: [
      {
        id: `event-${hashShort(systemSeed)}-founding-ring`,
        timeHours: 0,
        title: "Meridian Ring Opens",
        detail:
          "Meridian Ring began life as a neutral dock chain and quickly became the system's busiest trade anchor.",
        severity: "info",
        tags: ["station", "trade"],
        locationEntityId: "station-meridian-ring",
        locationName: "Meridian Ring",
        involvedFactionIds: ["faction-meridian-league"],
        cause: "Founding charter ratified",
      },
      {
        id: `event-${hashShort(systemSeed)}-helion-arrival`,
        timeHours: 0,
        title: "Helion Combine Claims the Inner Lanes",
        detail:
          "The Helion Combine established solar collectors close to the star, promising abundance while tightening strategic control.",
        severity: "major",
        tags: ["faction", "energy"],
        locationEntityId: "station-dawn-array",
        locationName: "Dawn Array",
        involvedFactionIds: ["faction-helion-combine"],
        cause: "Inner-lane energy strategy",
      },
    ],
  }, { includePlanetaryColonies: true });
}

function createStations(systemName: string): StationRecord[] {
  const meridianCapacities = createCapacities({
    food: 180,
    metals: 140,
    fuel: 120,
    energy: 240,
    components: 170,
  });
  const dawnCapacities = createCapacities({
    food: 80,
    metals: 100,
    fuel: 90,
    energy: 260,
    components: 110,
  });
  const archivumCapacities = createCapacities({
    food: 110,
    metals: 90,
    fuel: 80,
    energy: 180,
    components: 130,
  });

  return [
    {
      id: "station-meridian-ring",
      name: "Meridian Ring",
      role: "tradeHub",
      description: `A crowded orbital market wrapped around ${systemName} II.`,
      color: "#84d9ff",
      parentId: "body-planet-2",
      ownerFactionId: "faction-meridian-league",
      orbit: {
        parentId: "body-planet-2",
        semiMajorAxis: 0.12,
        eccentricity: 0.02,
        inclination: radians(3),
        longitudeOfAscendingNode: radians(15),
        argumentOfPeriapsis: radians(210),
        meanAnomalyAtEpoch: radians(40),
        orbitalPeriodDays: 18,
        epochDays: 0,
      },
      population: 92000,
      modules: [
        { type: "docks", rating: 3 },
        { type: "habitation", rating: 3 },
        { type: "hydroponics", rating: 2 },
        { type: "solarArray", rating: 2 },
      ],
      capacities: meridianCapacities,
      stores: createStores(meridianCapacities, 0.55, {
        food: 120,
        energy: 150,
      }),
      solarFlux: 0,
      energyProduction: 0,
      energyDemand: 0,
    },
    {
      id: "station-dawn-array",
      name: "Dawn Array",
      role: "solarCollector",
      description: "A close-star collector chain that exports power and heat-resistant components.",
      color: "#ffbd74",
      parentId: "body-planet-1",
      ownerFactionId: "faction-helion-combine",
      orbit: {
        parentId: "body-planet-1",
        semiMajorAxis: 0.09,
        eccentricity: 0.01,
        inclination: radians(-2),
        longitudeOfAscendingNode: radians(120),
        argumentOfPeriapsis: radians(75),
        meanAnomalyAtEpoch: radians(300),
        orbitalPeriodDays: 12,
        epochDays: 0,
      },
      population: 28000,
      modules: [
        { type: "solarArray", rating: 4 },
        { type: "habitation", rating: 1 },
        { type: "docks", rating: 1 },
      ],
      capacities: dawnCapacities,
      stores: createStores(dawnCapacities, 0.6, {
        energy: 210,
      }),
      solarFlux: 0,
      energyProduction: 0,
      energyDemand: 0,
    },
    {
      id: "station-archivum-9",
      name: "Archivum 9",
      role: "sciencePlatform",
      description: "A quiet research outpost studying deep-orbit anomalies and long-cycle weather.",
      color: "#d6c0ff",
      parentId: "body-planet-4",
      ownerFactionId: "faction-meridian-league",
      orbit: {
        parentId: "body-planet-4",
        semiMajorAxis: 0.14,
        eccentricity: 0.04,
        inclination: radians(6),
        longitudeOfAscendingNode: radians(48),
        argumentOfPeriapsis: radians(154),
        meanAnomalyAtEpoch: radians(18),
        orbitalPeriodDays: 26,
        epochDays: 0,
      },
      population: 14000,
      modules: [
        { type: "solarArray", rating: 1 },
        { type: "labs", rating: 3 },
        { type: "hydroponics", rating: 1 },
      ],
      capacities: archivumCapacities,
      stores: createStores(archivumCapacities, 0.45, {}),
      solarFlux: 0,
      energyProduction: 0,
      energyDemand: 0,
    },
  ];
}

function createTradeRoutes(stations: StationRecord[]): TradeRouteRecord[] {
  return [
    {
      id: "route-power-spine",
      fromStationId: stations[1]!.id,
      toStationId: stations[0]!.id,
      resource: "energy",
      throughput: 16,
      effectiveThroughput: 16,
      travelDays: 3.5,
      danger: 0.14,
      blockadePressure: 0,
    },
    {
      id: "route-research-chain",
      fromStationId: stations[0]!.id,
      toStationId: stations[2]!.id,
      resource: "food",
      throughput: 8,
      effectiveThroughput: 8,
      travelDays: 6.2,
      danger: 0.09,
      blockadePressure: 0,
    },
  ];
}

function createSystemName(random: ReturnType<typeof createPrng>): string {
  const prefixes = ["Aure", "Helio", "Meri", "Cyra", "Vesper", "Solen"];
  const suffixes = ["lion", "dara", "thra", "rion", "mere", "vale"];
  return `${random.pick(prefixes)}${random.pick(suffixes)}`;
}

function hashShort(source: string): string {
  return composeSeed(source).slice(0, 12).replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
}

function roman(value: number): string {
  const numerals = ["I", "II", "III", "IV", "V"];
  return numerals[value - 1] ?? String(value);
}
