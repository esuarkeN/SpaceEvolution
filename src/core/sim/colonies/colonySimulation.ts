import {
  averageIdeologyDistance,
  clampIdeologyProfile,
  type IdeologyProfile,
} from "../../shared/ideology";
import { clamp, length } from "../../shared/math";
import type {
  ColonyModifierEffects,
  ColonyRecord,
  FactionSummary,
  PopClass,
  StarSystemState,
  StationRecord,
  SystemModifierEffects,
} from "../../gen/systemTypes";
import { resolveWorldPosition, type OrbitableRecord } from "../orbits/orbitMath";
import {
  aggregateColonyModifiers,
  tickModifiers,
} from "../powers/modifierSystem";
import { updatePopGroups } from "../population/populationSimulation";

export interface ColonySimulationContext {
  colony: ColonyRecord;
  faction: FactionSummary;
  starLuminosity: number;
  simulationDays: number;
  locationLookup: Map<string, OrbitableRecord>;
  stationLookup: Map<string, StationRecord>;
  factionTradeSupport: number;
  diplomacyTension: number;
  systemModifierEffects: SystemModifierEffects;
}

export function stepColonyState(context: ColonySimulationContext): void {
  const {
    colony,
    faction,
    starLuminosity,
    simulationDays,
    locationLookup,
    stationLookup,
    factionTradeSupport,
    diplomacyTension,
    systemModifierEffects,
  } = context;
  const station = stationLookup.get(colony.locationEntityId);
  const modifierEffects = ageAndCollectModifierEffects(colony);
  const position = resolveWorldPosition(
    colony.locationEntityId,
    locationLookup,
    simulationDays,
  );
  const distanceToStar = Math.max(length(position), 0.24);
  const solarFlux = starLuminosity / (distanceToStar * distanceToStar);
  const populationUnits = Math.max(colony.totalPopulation, 1) / 100_000;
  const laborShare = getGroupShare(colony, "laborers");
  const engineerShare = getGroupShare(colony, "engineers");
  const scientistShare = getGroupShare(colony, "scientists");
  const merchantShare = getGroupShare(colony, "merchants");
  const securityShare = getGroupShare(colony, "security");
  const underclassShare = getGroupShare(colony, "underclass");
  const securityPresence = clamp(
    colony.infrastructure.security / 6 + securityShare * 0.55,
    0,
    1,
  );

  const foodDemand = 1.5 + populationUnits * (1.05 + underclassShare * 0.35);
  let foodSupply =
    colony.infrastructure.agriculture *
    (0.82 + laborShare * 1.22 + engineerShare * 0.18);
  if (station) {
    foodSupply +=
      (station.stores.food / Math.max(station.capacities.food, 1)) * 2.6 +
      (station.stores.components / Math.max(station.capacities.components, 1)) * 0.3;
  }
  foodSupply +=
    factionTradeSupport * (1.1 - colony.blockadePressure * 0.6) +
    modifierEffects.supply * 0.45 +
    modifierEffects.foodSupply +
    systemModifierEffects.colonySupply * 0.45;
  const foodBalance = foodSupply - foodDemand;
  const foodStress = clamp(-foodBalance / Math.max(foodDemand, 1), 0, 1);

  const energyDemand =
    2.1 +
    populationUnits * 1.15 +
    colony.infrastructure.industry * 0.72 +
    colony.infrastructure.research * 0.64;
  let energySupply =
    colony.infrastructure.energy * (station ? 1.2 + solarFlux * 0.55 : 0.9 + solarFlux * 1.6);
  if (station) {
    energySupply +=
      Math.max(station.energyProduction, 0) * 0.18 +
      (station.stores.energy / Math.max(station.capacities.energy, 1)) * 2.4;
  } else {
    energySupply += factionTradeSupport * (0.8 - colony.blockadePressure * 0.34);
  }
  energySupply += modifierEffects.energySupply;
  const energyBalance = energySupply - energyDemand;
  const energyStress = clamp(-energyBalance / Math.max(energyDemand, 1), 0, 1);

  const reserveSupport = station
    ? (station.stores.food / Math.max(station.capacities.food, 1) +
        station.stores.energy / Math.max(station.capacities.energy, 1) +
        station.stores.components / Math.max(station.capacities.components, 1)) /
      3
    : clamp((colony.infrastructure.logistics + factionTradeSupport * 1.8) / 6, 0, 1);
  const supplyHealthTarget = clamp(
    0.42 +
      reserveSupport * 0.36 +
      factionTradeSupport * 0.08 -
      foodStress * 0.26 -
      energyStress * 0.22 +
      colony.blockadePressure * -0.24 +
      modifierEffects.supply +
      systemModifierEffects.colonySupply,
    0.04,
    0.98,
  );
  colony.supplyHealth += (supplyHealthTarget - colony.supplyHealth) * 0.14;

  const industrialBase =
    colony.infrastructure.industry *
    (laborShare * 1.35 + engineerShare * 1.55 + colony.supplyHealth * 0.65) *
    (1 - foodStress * 0.18 - energyStress * 0.28);
  const researchBase =
    colony.infrastructure.research *
    (scientistShare * 2.1 + engineerShare * 0.65 + colony.supplyHealth * 0.45) *
    (1 - energyStress * 0.18);

  colony.industrialOutput = clamp(industrialBase + modifierEffects.industry * 6, 0, 48);
  colony.researchOutput = clamp(
    researchBase + modifierEffects.research * 6 + merchantShare * 1.2,
    0,
    42,
  );

  const prosperityTarget = clamp(
    0.34 +
      colony.industrialOutput * 0.013 +
      colony.researchOutput * 0.011 +
      colony.supplyHealth * 0.18 +
      factionTradeSupport * 0.09 -
      foodStress * 0.26 -
      energyStress * 0.2 +
      colony.blockadePressure * -0.18 +
      modifierEffects.prosperity,
    0.05,
    0.98,
  );
  colony.prosperity += (prosperityTarget - colony.prosperity) * 0.08;

  const initialIdeologyMismatch = averageIdeologyDistance(
    colony.ideologyProfile,
    faction.ideologyProfile,
  );
  const popAverages = updatePopGroups(colony.popGroups, faction, {
    foodStress,
    energyStress,
    prosperity: colony.prosperity,
    supplyHealth: colony.supplyHealth,
    unrest: colony.unrest,
    migrationPressure: colony.migrationPressure,
    ideologyMismatch: initialIdeologyMismatch,
    securityPresence,
    diplomacyTension,
    loyaltyModifier: modifierEffects.loyalty,
  });
  colony.averageHappiness = popAverages.averageHappiness;
  colony.averageLoyalty = clamp(popAverages.averageLoyalty + modifierEffects.loyalty, 0, 1);
  colony.averageProductivity = popAverages.averageProductivity;

  const drift = computeIdeologyDrift({
    colony,
    foodStress,
    energyStress,
    securityPresence,
    blockadePressure: colony.blockadePressure,
    factionTradeSupport,
    diplomacyTension,
    modifierEffects,
  });
  colony.ideologyProfile = drift.profile;
  colony.driftSummary = drift.summary;

  const ideologyMismatch = averageIdeologyDistance(
    colony.ideologyProfile,
    faction.ideologyProfile,
  );
  const unrestTarget = clamp(
    foodStress * 0.4 +
      energyStress * 0.28 +
      (1 - colony.prosperity) * 0.22 +
      (1 - colony.averageHappiness) * 0.18 +
      ideologyMismatch * 0.22 +
      colony.blockadePressure * 0.24 +
      popAverages.averageMigrationDesire * 0.16 +
      (1 - colony.averageLoyalty) * 0.18 +
      modifierEffects.unrest +
      systemModifierEffects.colonyUnrest -
      securityPresence * 0.08 -
      colony.supplyHealth * 0.06,
    0.02,
    0.98,
  );
  colony.unrest += (unrestTarget - colony.unrest) * 0.12;

  const stabilityTarget = clamp(
    0.28 +
      colony.supplyHealth * 0.22 +
      colony.prosperity * 0.18 +
      colony.averageLoyalty * 0.18 +
      securityPresence * 0.18 -
      colony.blockadePressure * 0.18 -
      colony.unrest * 0.32 +
      modifierEffects.stability,
    0.02,
    0.98,
  );
  colony.stability += (stabilityTarget - colony.stability) * 0.12;

  const migrationTarget = clamp(
    foodStress * 0.28 +
      energyStress * 0.14 +
      colony.unrest * 0.32 +
      colony.blockadePressure * 0.18 +
      (1 - colony.prosperity) * 0.16 +
      popAverages.averageMigrationDesire * 0.2 +
      modifierEffects.migration -
      colony.stability * 0.1,
    0,
    0.98,
  );
  colony.migrationPressure += (migrationTarget - colony.migrationPressure) * 0.1;

  colony.foodBalance = foodBalance;
  colony.energyBalance = energyBalance;
  colony.biosupportPressure = clamp(
    foodStress * 0.7 + (1 - colony.supplyHealth) * 0.2 + colony.blockadePressure * 0.18,
    0,
    1,
  );
  colony.pressureSummary = summarizePressures({
    foodStress,
    energyStress,
    ideologyMismatch,
    diplomacyTension,
    colony,
  });

  applyPopulationChange(colony);
}

export function buildFactionTradeSupport(
  state: StarSystemState,
  throughputScalar = 1,
): Map<string, number> {
  const support = new Map<string, number>();
  const stationLookup = new Map(state.stations.map((station) => [station.id, station]));

  for (const faction of state.factions) {
    const ownedStations = state.stations.filter(
      (station) => station.ownerFactionId === faction.id,
    );
    const reserveSignal =
      ownedStations.reduce(
        (total, station) =>
          total +
          station.stores.energy / Math.max(station.capacities.energy, 1) +
          station.stores.food / Math.max(station.capacities.food, 1),
        0,
      ) / Math.max(ownedStations.length * 2, 1);
    let routeSignal = 0;

    for (const route of state.tradeRoutes) {
      const from = stationLookup.get(route.fromStationId);
      const to = stationLookup.get(route.toStationId);

      if (from?.ownerFactionId === faction.id || to?.ownerFactionId === faction.id) {
        routeSignal +=
          ((route.effectiveThroughput * throughputScalar) / Math.max(route.travelDays, 1)) *
          (1 - route.blockadePressure * 0.4);
      }
    }

    support.set(
      faction.id,
      clamp(0.14 + reserveSignal * 0.38 + routeSignal * 0.02, 0, 1),
    );
  }

  return support;
}

function ageAndCollectModifierEffects(colony: ColonyRecord): ColonyModifierEffects {
  colony.eventModifiers = tickModifiers(colony.eventModifiers);
  return aggregateColonyModifiers(colony.eventModifiers);
}

function getGroupShare(colony: ColonyRecord, classType: PopClass): number {
  const totalPopulation = Math.max(colony.totalPopulation, 1);
  const size = colony.popGroups
    .filter((group) => group.classType === classType)
    .reduce((total, group) => total + group.size, 0);
  return size / totalPopulation;
}

function computeIdeologyDrift(input: {
  colony: ColonyRecord;
  foodStress: number;
  energyStress: number;
  securityPresence: number;
  blockadePressure: number;
  factionTradeSupport: number;
  diplomacyTension: number;
  modifierEffects: ColonyModifierEffects;
}): { profile: IdeologyProfile; summary: string[] } {
  const {
    colony,
    foodStress,
    energyStress,
    securityPresence,
    blockadePressure,
    factionTradeSupport,
    diplomacyTension,
    modifierEffects,
  } = input;
  const shortageStress = foodStress + energyStress;
  const researchBias = colony.researchOutput / Math.max(colony.industrialOutput + colony.researchOutput, 1);
  const pressureToOrder =
    shortageStress * 0.004 +
    colony.unrest * 0.0022 +
    securityPresence * 0.0014 +
    blockadePressure * 0.0024;
  const pressureToExpansion =
    colony.prosperity * 0.0018 + factionTradeSupport * 0.0016 - colony.unrest * 0.0014;
  const pressureToMaterialism = researchBias * 0.004 + colony.prosperity * 0.0012;
  const pressureToMilitarism =
    diplomacyTension * 0.0024 +
    securityPresence * 0.0015 +
    colony.unrest * 0.0012 +
    blockadePressure * 0.003 +
    -factionTradeSupport * 0.001;

  const nextProfile = clampIdeologyProfile({
    order:
      colony.ideologyProfile.order +
      pressureToOrder -
      colony.prosperity * 0.0014 +
      modifierEffects.ideologyOrder,
    expansion:
      colony.ideologyProfile.expansion +
      pressureToExpansion -
      shortageStress * 0.0015 +
      modifierEffects.ideologyExpansion,
    materialism:
      colony.ideologyProfile.materialism +
      pressureToMaterialism -
      shortageStress * 0.0009 +
      modifierEffects.ideologyMaterialism,
    militarism:
      colony.ideologyProfile.militarism +
      pressureToMilitarism -
      colony.prosperity * 0.001 +
      modifierEffects.ideologyMilitarism,
  });

  const summary: string[] = [];

  if (shortageStress > 0.35) {
    summary.push("shortages are hardening civic attitudes");
  }
  if (researchBias > 0.55) {
    summary.push("research output is nudging the colony toward technocracy");
  }
  if (diplomacyTension > 0.55) {
    summary.push("regional tension is normalizing a stronger security posture");
  }
  if (blockadePressure > 0.2) {
    summary.push("interdiction pressure is hardening attitudes around convoy security");
  }
  if (factionTradeSupport > 0.55 && colony.prosperity > 0.6) {
    summary.push("steady trade is rewarding outward-looking politics");
  }

  if (summary.length === 0) {
    summary.push("the colony is drifting only gradually from its founding ideals");
  }

  return {
    profile: nextProfile,
    summary: summary.slice(0, 3),
  };
}

function summarizePressures(input: {
  foodStress: number;
  energyStress: number;
  ideologyMismatch: number;
  diplomacyTension: number;
  colony: ColonyRecord;
}): string[] {
  const { foodStress, energyStress, ideologyMismatch, diplomacyTension, colony } = input;
  const pressures: Array<{ label: string; value: number }> = [
    { label: "biosupport strain", value: foodStress },
    { label: "power strain", value: energyStress },
    { label: "ideology mismatch", value: ideologyMismatch },
    { label: "low prosperity", value: 1 - colony.prosperity },
    { label: "migration pressure", value: colony.migrationPressure },
    { label: "blockade pressure", value: colony.blockadePressure },
    { label: "regional tension", value: diplomacyTension },
  ];

  return pressures
    .filter((pressure) => pressure.value > 0.14)
    .sort((left, right) => right.value - left.value)
    .slice(0, 3)
    .map((pressure) => pressure.label);
}

function applyPopulationChange(colony: ColonyRecord): void {
  const growthRatePerHour =
    (colony.prosperity - 0.45) * 0.000012 -
    colony.biosupportPressure * 0.00002 -
    colony.migrationPressure * 0.000015 -
    colony.unrest * 0.00001;
  const delta = Math.round(colony.totalPopulation * growthRatePerHour);

  if (delta === 0) {
    return;
  }

  const weights = buildPopulationWeights(colony, delta > 0);
  let remaining = delta;

  for (const group of colony.popGroups) {
    const weight = weights.get(group.classType) ?? 1;
    const share = weight / sumWeights(weights);
    const groupDelta = Math.round(delta * share);
    group.size = Math.max(50, group.size + groupDelta);
    remaining -= groupDelta;
  }

  if (remaining !== 0) {
    colony.popGroups[0]!.size = Math.max(50, colony.popGroups[0]!.size + remaining);
  }

  colony.totalPopulation = colony.popGroups.reduce(
    (total, group) => total + group.size,
    0,
  );
}

function buildPopulationWeights(
  colony: ColonyRecord,
  isGrowth: boolean,
): Map<PopClass, number> {
  const weights = new Map<PopClass, number>([
    ["laborers", isGrowth ? 1.1 : 1.3],
    ["engineers", isGrowth ? 1.05 + colony.industrialOutput * 0.015 : 0.9],
    ["scientists", isGrowth ? 0.85 + colony.researchOutput * 0.02 : 0.6],
    ["merchants", isGrowth ? 0.8 + (colony.specialization === "trade" ? 0.4 : 0) : 0.8],
    ["security", isGrowth ? 0.75 + colony.unrest * 0.3 : 0.5],
    ["underclass", isGrowth ? 0.55 + (1 - colony.prosperity) * 0.2 : 1.5],
  ]);

  return weights;
}

function sumWeights(weights: Map<PopClass, number>): number {
  let total = 0;

  for (const value of weights.values()) {
    total += value;
  }

  return Math.max(total, 1);
}
