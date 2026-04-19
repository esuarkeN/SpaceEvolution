import { clamp, length } from "../shared/math";
import { stepColonyState, buildFactionTradeSupport } from "./colonies/colonySimulation";
import { stepBattleRecords } from "./battles/battleSimulation";
import {
  getFactionDiplomacyTension,
  stepDiplomacyState,
} from "./civs/diplomacySimulation";
import { generateSimulationEvents } from "./events/eventGeneration";
import {
  resolveMacroBattles,
  stepFleetOperations,
} from "./fleets/fleetSimulation";
import { resolveWorldPosition, type OrbitableRecord } from "./orbits/orbitMath";
import type { StarSystemState, StationRecord } from "../gen/systemTypes";
import {
  recalculateFactionSummaries,
  syncStationPopulationFromColonies,
} from "./stateHydration";
import {
  aggregateFleetModifiersByTarget,
  aggregateSystemModifiers,
  tickModifiers,
} from "./powers/modifierSystem";

function createEntityLookup(state: StarSystemState): Map<string, OrbitableRecord> {
  const lookup = new Map<string, OrbitableRecord>();

  for (const body of state.bodies) {
    lookup.set(body.id, {
      id: body.id,
      orbit: body.orbit,
    });
  }

  for (const station of state.stations) {
    lookup.set(station.id, {
      id: station.id,
      orbit: station.orbit,
    });
  }

  return lookup;
}

function getModuleRating(station: StationRecord, type: StationRecord["modules"][number]["type"]): number {
  return station.modules
    .filter((module) => module.type === type)
    .reduce((total, module) => total + module.rating, 0);
}

export function stepStarSystem(state: StarSystemState, tickCount: number): StarSystemState {
  if (tickCount <= 0) {
    return state;
  }

  const nextState = structuredClone(state) as StarSystemState;
  const star = nextState.bodies.find((body) => body.id === nextState.starId);

  if (!star || typeof star.luminosity !== "number") {
    throw new Error("A star with luminosity is required to step the system.");
  }

  const lookup = createEntityLookup(nextState);
  const stationLookup = new Map(nextState.stations.map((station) => [station.id, station]));

  for (let tickIndex = 0; tickIndex < tickCount; tickIndex += 1) {
    nextState.simulationTimeHours += 1;
    const simulationDays = nextState.simulationTimeHours / 24;
    nextState.systemModifiers = tickModifiers(nextState.systemModifiers);
    nextState.fleetModifiers = tickModifiers(nextState.fleetModifiers);
    const systemModifierEffects = aggregateSystemModifiers(nextState.systemModifiers);
    const fleetModifierLookup = aggregateFleetModifiersByTarget(nextState.fleetModifiers);
    syncStationPopulationFromColonies(nextState);

    for (const station of nextState.stations) {
      const position = resolveWorldPosition(station.id, lookup, simulationDays);
      const distanceToStar = Math.max(length(position), 0.22);
      const solarFlux = star.luminosity / (distanceToStar * distanceToStar);
      const solarRating = getModuleRating(station, "solarArray");
      const dockRating = getModuleRating(station, "docks");
      const habitationRating = getModuleRating(station, "habitation");
      const labRating = getModuleRating(station, "labs");
      const hydroponicsRating = getModuleRating(station, "hydroponics");

      let energyProduction = solarFlux * (4 + solarRating * 3.2);
      const energyDemand =
        4.5 +
        dockRating * 1.3 +
        habitationRating * 1.1 +
        labRating * 1.7 +
        station.population / 25000;
      const solarDisruption = clamp(systemModifierEffects.solarDisruption, 0, 0.86);
      const exposedSolarBias =
        clamp(1 / distanceToStar, 0.18, 1.5) *
        (1 + solarRating * 0.08 + (station.role === "solarCollector" ? 0.18 : 0));
      energyProduction *= clamp(1 - solarDisruption * exposedSolarBias, 0.12, 1);
      const energyDelta = energyProduction - energyDemand;

      station.solarFlux = solarFlux;
      station.energyProduction = energyProduction;
      station.energyDemand = energyDemand;
      station.stores.energy = clamp(
        station.stores.energy + energyDelta,
        0,
        station.capacities.energy,
      );

      const foodProduction =
        hydroponicsRating *
        (station.stores.energy > station.capacities.energy * 0.15 ? 1.4 : 0.5);
      const foodDemand = 1.2 + station.population / 42000;

      station.stores.food = clamp(
        station.stores.food + foodProduction - foodDemand,
        0,
        station.capacities.food,
      );

      if (station.role === "solarCollector") {
        station.stores.components = clamp(
          station.stores.components + 0.45,
          0,
          station.capacities.components,
        );
      }
    }

    stepFleetOperations(nextState, {
      simulationDays,
      locationLookup: lookup,
      stationLookup,
      systemModifierEffects,
      fleetModifierLookup,
    });
    const tradeThroughputScalar = clamp(1 + systemModifierEffects.tradeThroughput, 0.3, 1.2);
    resolveTradeFlows(
      nextState.stations,
      nextState.tradeRoutes,
      tradeThroughputScalar,
    );
    const factionTradeSupport = buildFactionTradeSupport(nextState, tradeThroughputScalar);

    for (const colony of nextState.colonies) {
      const faction = nextState.factions.find(
        (entry) => entry.id === colony.ownerFactionId,
      );

      if (!faction) {
        continue;
      }

      stepColonyState({
        colony,
        faction,
        starLuminosity: star.luminosity,
        simulationDays,
        locationLookup: lookup,
        stationLookup,
        factionTradeSupport: factionTradeSupport.get(faction.id) ?? 0,
        diplomacyTension: getFactionDiplomacyTension(nextState, faction.id),
        systemModifierEffects,
      });
    }

    syncStationPopulationFromColonies(nextState);
    recalculateFactionSummaries(nextState);
    stepDiplomacyState(nextState);
    resolveMacroBattles(nextState, {
      simulationDays,
      locationLookup: lookup,
      stationLookup,
      systemModifierEffects,
      fleetModifierLookup,
    });
    stepBattleRecords(nextState);
    recalculateFactionSummaries(nextState);
    generateSimulationEvents(nextState);
  }

  nextState.history.sort((a, b) => b.timeHours - a.timeHours);
  return nextState;
}

function resolveTradeFlows(
  stations: StarSystemState["stations"],
  routes: StarSystemState["tradeRoutes"],
  throughputScalar: number,
): void {
  const lookup = new Map(stations.map((station) => [station.id, station]));

  for (const route of routes) {
    const source = lookup.get(route.fromStationId);
    const destination = lookup.get(route.toStationId);

    if (!source || !destination) {
      continue;
    }

    const resource = route.resource;
    const sourceExcess = source.stores[resource] - source.capacities[resource] * 0.45;
    const destinationNeed = destination.capacities[resource] * 0.75 - destination.stores[resource];

    if (sourceExcess <= 0 || destinationNeed <= 0) {
      continue;
    }

    const transferAmount = Math.min(
      (route.effectiveThroughput * throughputScalar) / 12,
      sourceExcess,
      destinationNeed,
    );
    source.stores[resource] = clamp(
      source.stores[resource] - transferAmount,
      0,
      source.capacities[resource],
    );
    destination.stores[resource] = clamp(
      destination.stores[resource] + transferAmount,
      0,
      destination.capacities[resource],
    );
  }
}
