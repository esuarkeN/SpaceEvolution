import { clamp, length, type Vector3Like } from "../../shared/math";
import type {
  ColonyRecord,
  ConflictState,
  DiplomacyRelationRecord,
  FleetModifierEffects,
  FleetMissionType,
  FleetMode,
  FleetRecord,
  StarSystemState,
  StationRecord,
  SystemModifierEffects,
  TradeRouteRecord,
} from "../../gen/systemTypes";
import { recordMacroBattle } from "../battles/battleSimulation";
import { getRelationForFaction } from "../civs/diplomacySimulation";
import { resolveFleetWorldPosition } from "./fleetPosition";
import { resolveWorldPosition, type OrbitableRecord } from "../orbits/orbitMath";
import { createFleetModifierEffects } from "../powers/modifierSystem";

export interface FleetSimulationContext {
  simulationDays: number;
  locationLookup: Map<string, OrbitableRecord>;
  stationLookup: Map<string, StationRecord>;
  systemModifierEffects: SystemModifierEffects;
  fleetModifierLookup: Map<string, FleetModifierEffects>;
}

interface StrategicNode {
  entityId: string;
  name: string;
  ownerFactionId: string;
  colony: ColonyRecord;
  station?: StationRecord;
  routeExposure: number;
  strategicValue: number;
  vulnerability: number;
}

interface FleetDirective {
  missionType: FleetMissionType;
  destinationEntityId: string;
  arrivalMode: FleetMode;
  transitLabel: string;
  arrivalLabel: string;
  arrivalAction: string;
}

export function stepFleetOperations(
  state: StarSystemState,
  context: FleetSimulationContext,
): void {
  const nodes = buildStrategicNodes(state);
  const nodeLookup = new Map(nodes.map((node) => [node.entityId, node]));

  for (const fleet of [...state.fleets].sort((left, right) => left.id.localeCompare(right.id))) {
    updateFleetSupport(fleet, nodeLookup, context.stationLookup, context);
  }

  for (const fleet of [...state.fleets].sort((left, right) => left.id.localeCompare(right.id))) {
    const directive = chooseFleetDirective(fleet, state, nodes);
    applyFleetDirective(fleet, directive, context, nodeLookup);
    advanceFleetTransit(fleet, state, context);
  }

  applyBlockadePressure(state, nodes, context);
}

export function resolveMacroBattles(
  state: StarSystemState,
  context: FleetSimulationContext,
): void {
  const nodes = buildStrategicNodes(state);
  const nodeLookup = new Map(nodes.map((node) => [node.entityId, node]));
  const fleetsByEntity = new Map<string, FleetRecord[]>();

  for (const fleet of state.fleets) {
    if (fleet.mode === "transit" || fleet.strength < 8) {
      continue;
    }

    const fleetsAtNode = fleetsByEntity.get(fleet.currentEntityId) ?? [];
    fleetsAtNode.push(fleet);
    fleetsByEntity.set(fleet.currentEntityId, fleetsAtNode);
  }

  for (const [entityId, fleetsAtNode] of fleetsByEntity) {
    const activeOwners = [...new Set(fleetsAtNode.map((fleet) => fleet.ownerFactionId))];

    if (activeOwners.length < 2) {
      continue;
    }

    const [ownerA, ownerB] = activeOwners.sort();
    const relation = state.diplomacy.find(
      (entry) =>
        (entry.factionAId === ownerA && entry.factionBId === ownerB) ||
        (entry.factionAId === ownerB && entry.factionBId === ownerA),
    );

    if (!relation || !canResolveBattle(relation, fleetsAtNode)) {
      continue;
    }

    const fleetsA = fleetsAtNode
      .filter((fleet) => fleet.ownerFactionId === ownerA)
      .sort((left, right) => left.id.localeCompare(right.id));
    const fleetsB = fleetsAtNode
      .filter((fleet) => fleet.ownerFactionId === ownerB)
      .sort((left, right) => left.id.localeCompare(right.id));

    if (fleetsA.length === 0 || fleetsB.length === 0) {
      continue;
    }

    resolveBattleAtNode(state, relation, entityId, fleetsA, fleetsB, nodeLookup, context);
  }
}

function buildStrategicNodes(state: StarSystemState): StrategicNode[] {
  const stationLookup = new Map(state.stations.map((station) => [station.id, station]));
  const routeExposure = new Map<string, number>();

  for (const route of state.tradeRoutes) {
    const weight = route.effectiveThroughput / Math.max(route.travelDays, 1);
    routeExposure.set(
      route.fromStationId,
      (routeExposure.get(route.fromStationId) ?? 0) + weight,
    );
    routeExposure.set(
      route.toStationId,
      (routeExposure.get(route.toStationId) ?? 0) + weight,
    );
  }

  return state.colonies.map((colony) => {
    const station = stationLookup.get(colony.locationEntityId);
    const exposure = routeExposure.get(colony.locationEntityId) ?? 0;
    const strategicValue =
      1.2 +
      colony.totalPopulation / 160_000 +
      colony.infrastructure.logistics * 0.28 +
      colony.infrastructure.security * 0.12 +
      colony.industrialOutput * 0.06 +
      colony.researchOutput * 0.05 +
      exposure * 0.5 +
      (colony.specialization === "trade"
        ? 1.15
        : colony.specialization === "industrial"
          ? 0.95
          : colony.specialization === "energy"
            ? 0.8
            : colony.specialization === "research"
              ? 0.74
              : 0.5) +
      (station?.role === "tradeHub"
        ? 0.9
        : station?.role === "solarCollector"
          ? 0.7
          : station?.role === "shipyard"
            ? 0.8
            : station?.role === "sciencePlatform"
              ? 0.6
              : 0);
    const vulnerability = clamp(
      0.24 +
        (1 - colony.supplyHealth) * 0.28 +
        colony.unrest * 0.22 +
        colony.blockadePressure * 0.18 -
        colony.infrastructure.security * 0.04,
      0.04,
      0.96,
    );

    return {
      entityId: colony.locationEntityId,
      name: colony.name,
      ownerFactionId: colony.ownerFactionId,
      colony,
      station,
      routeExposure: exposure,
      strategicValue,
      vulnerability,
    };
  });
}

function updateFleetSupport(
  fleet: FleetRecord,
  nodeLookup: Map<string, StrategicNode>,
  stationLookup: Map<string, StationRecord>,
  context: FleetSimulationContext,
): void {
  const modifierEffects = getEffectiveFleetModifierEffects(fleet, context);
  const locationNode = nodeLookup.get(fleet.currentEntityId);
  const isFriendlyDock =
    locationNode?.ownerFactionId === fleet.ownerFactionId && fleet.mode !== "transit";
  const upkeep =
    fleet.mode === "transit"
      ? 0.0048
      : fleet.mode === "blockading"
        ? 0.0042
        : fleet.mode === "engaged"
          ? 0.0072
          : fleet.mode === "recovering"
            ? 0.0016
            : 0.0026;

  fleet.supply = clamp(fleet.supply - upkeep, 0, 1);
  fleet.readiness = clamp(fleet.readiness - upkeep * 0.65, 0, 1);
  fleet.morale = clamp(fleet.morale - upkeep * 0.38, 0, 1);
  fleet.supply = clamp(fleet.supply + modifierEffects.supply * 0.012, 0, 1);
  fleet.readiness = clamp(fleet.readiness + modifierEffects.readiness * 0.012, 0, 1);
  fleet.morale = clamp(fleet.morale + modifierEffects.morale * 0.01, 0, 1);

  if (isFriendlyDock) {
    const station = stationLookup.get(fleet.currentEntityId);
    const supportLevel = clamp(
      locationNode.colony.supplyHealth * 0.56 +
        locationNode.colony.prosperity * 0.14 +
        (station
          ? station.stores.fuel / Math.max(station.capacities.fuel, 1) * 0.18 +
            station.stores.energy / Math.max(station.capacities.energy, 1) * 0.12
          : 0.1),
      0.08,
      0.96,
    );

    fleet.supply = clamp(fleet.supply + supportLevel * 0.02, 0, 1);
    fleet.readiness = clamp(fleet.readiness + supportLevel * 0.016, 0, 1);
    fleet.morale = clamp(
      fleet.morale + supportLevel * 0.01 - locationNode.colony.unrest * 0.004,
      0,
      1,
    );

    if (station) {
      const resupplyDraw = clamp(1 - fleet.supply, 0, 1);
      station.stores.fuel = Math.max(0, station.stores.fuel - resupplyDraw * 0.34);
      station.stores.energy = Math.max(0, station.stores.energy - resupplyDraw * 0.28);
      station.stores.food = Math.max(0, station.stores.food - resupplyDraw * 0.18);
      station.stores.components = Math.max(
        0,
        station.stores.components - resupplyDraw * 0.14,
      );
    }
  }

  if (fleet.supply < 0.24) {
    fleet.readiness = clamp(fleet.readiness - 0.008, 0, 1);
    fleet.morale = clamp(fleet.morale - 0.005, 0, 1);
    fleet.recentAction = "Supply reserves are running thin";
  }
}

function chooseFleetDirective(
  fleet: FleetRecord,
  state: StarSystemState,
  nodes: StrategicNode[],
): FleetDirective {
  const relation = getRelationForFaction(state.diplomacy, fleet.ownerFactionId);
  const conflictState = relation?.conflictState ?? "peace";
  const friendlyNodes = nodes
    .filter((node) => node.ownerFactionId === fleet.ownerFactionId)
    .sort(compareStrategicNodes);
  const enemyNodes = nodes
    .filter((node) => node.ownerFactionId !== fleet.ownerFactionId)
    .sort(compareStrategicNodes);
  const threatenedFriendlyNodes = friendlyNodes.filter((node) =>
    isNodeThreatened(node, state.tradeRoutes),
  );
  const resupplyNode = chooseResupplyNode(fleet, friendlyNodes);

  if (fleet.supply < 0.28 || fleet.strength < 28 || fleet.readiness < 0.34) {
    return {
      missionType: "resupply",
      destinationEntityId: resupplyNode.entityId,
      arrivalMode: "recovering",
      transitLabel: `Falling back to ${resupplyNode.name} for resupply`,
      arrivalLabel: `Recovering at ${resupplyNode.name}`,
      arrivalAction: "Refitting and replenishing stores",
    };
  }

  if (conflictState === "skirmish" || conflictState === "openConflict") {
    if (fleet.doctrine === "siege" || fleet.doctrine === "raider") {
      const target = chooseHostileTarget(fleet, enemyNodes);

      return {
        missionType: "blockade",
        destinationEntityId: target.entityId,
        arrivalMode: "blockading",
        transitLabel: `Moving to blockade ${target.name}`,
        arrivalLabel: `Blockading ${target.name}`,
        arrivalAction: "Imposing blockade pressure on local logistics",
      };
    }

    const responseNode = threatenedFriendlyNodes[0] ?? chooseFrontlineNode(friendlyNodes);

    return {
      missionType: responseNode.colony.blockadePressure > 0.16 ? "intercept" : "escort",
      destinationEntityId: responseNode.entityId,
      arrivalMode: "orbiting",
      transitLabel: `Redeploying to ${responseNode.name}`,
      arrivalLabel: `Guarding ${responseNode.name}`,
      arrivalAction:
        responseNode.colony.blockadePressure > 0.16
          ? "Hunting hostile raiders"
          : "Escorting civilian traffic",
    };
  }

  if (conflictState === "standoff") {
    if (fleet.doctrine === "siege") {
      const frontline = chooseFrontlineNode(friendlyNodes);

      return {
        missionType: "hold",
        destinationEntityId: frontline.entityId,
        arrivalMode: "orbiting",
        transitLabel: `Staging at ${frontline.name}`,
        arrivalLabel: `Holding a hard military posture at ${frontline.name}`,
        arrivalAction: "Projecting force near the inner lanes",
      };
    }

    if (fleet.doctrine === "raider") {
      const patrolNode = choosePatrolNode(fleet, enemyNodes, state.simulationTimeHours, 96);

      return {
        missionType: "intercept",
        destinationEntityId: patrolNode.entityId,
        arrivalMode: "orbiting",
        transitLabel: `Shadowing traffic toward ${patrolNode.name}`,
        arrivalLabel: `Threatening the approaches to ${patrolNode.name}`,
        arrivalAction: "Lurking in the traffic shadows",
      };
    }
  }

  const patrolNode = choosePatrolNode(
    fleet,
    friendlyNodes,
    state.simulationTimeHours,
    conflictState === "peace" ? 144 : 96,
  );

  return {
    missionType: fleet.doctrine === "line" ? "hold" : "patrol",
    destinationEntityId: patrolNode.entityId,
    arrivalMode: "orbiting",
    transitLabel: `Cycling patrols toward ${patrolNode.name}`,
    arrivalLabel: `Patrolling ${patrolNode.name}`,
    arrivalAction:
      fleet.doctrine === "line"
        ? "Anchoring local order"
        : "Running a visible patrol pattern",
  };
}

function applyFleetDirective(
  fleet: FleetRecord,
  directive: FleetDirective,
  context: FleetSimulationContext,
  nodeLookup: Map<string, StrategicNode>,
): void {
  if (fleet.mode === "transit") {
    if (fleet.destinationEntityId === directive.destinationEntityId) {
      fleet.intentLabel = `Transit: ${directive.transitLabel}`;
    }
    return;
  }

  if (fleet.currentEntityId !== directive.destinationEntityId) {
    const destinationNode = nodeLookup.get(directive.destinationEntityId);

    if (!destinationNode) {
      return;
    }

    const travelHours = estimateTravelHours(
      fleet.currentEntityId,
      directive.destinationEntityId,
      fleet,
      context.locationLookup,
      context.simulationDays,
    );

    fleet.originEntityId = fleet.currentEntityId;
    fleet.destinationEntityId = directive.destinationEntityId;
    fleet.routeEntityIds = [fleet.originEntityId, directive.destinationEntityId];
    fleet.mode = "transit";
    fleet.missionType = directive.missionType;
    fleet.transitProgress = 0;
    fleet.etaHours = travelHours;
    fleet.transitTotalHours = travelHours;
    fleet.intentLabel = `Transit: ${directive.transitLabel}`;
    fleet.recentAction = `Departed for ${destinationNode.name}`;
    return;
  }

  fleet.destinationEntityId = null;
  fleet.routeEntityIds = [fleet.currentEntityId];
  fleet.missionType = directive.missionType;
  fleet.mode = directive.arrivalMode;
  fleet.intentLabel = directive.arrivalLabel;
  fleet.recentAction = directive.arrivalAction;
}

function advanceFleetTransit(
  fleet: FleetRecord,
  state: StarSystemState,
  context: FleetSimulationContext,
): void {
  if (fleet.mode !== "transit" || !fleet.destinationEntityId) {
    return;
  }

  const doctrineSpeed =
    fleet.doctrine === "interceptor"
      ? 0.2
      : fleet.doctrine === "raider"
        ? 0.14
        : fleet.doctrine === "siege"
          ? -0.06
          : 0.06;
  const hourlyProgress = clamp(
    0.62 + fleet.readiness * 0.22 + fleet.supply * 0.16 + doctrineSpeed,
    0.32,
    1.18,
  );

  fleet.etaHours = Math.max(0, fleet.etaHours - hourlyProgress);
  fleet.transitProgress =
    fleet.transitTotalHours > 0
      ? clamp(1 - fleet.etaHours / fleet.transitTotalHours, 0, 1)
      : 1;

  if (fleet.etaHours > 0) {
    return;
  }

  const destinationId = fleet.destinationEntityId;
  const arrivalNode = state.colonies.find(
    (colony) => colony.locationEntityId === destinationId,
  );
  fleet.currentEntityId = destinationId;
  fleet.originEntityId = destinationId;
  fleet.destinationEntityId = null;
  fleet.routeEntityIds = [destinationId];
  fleet.transitProgress = 0;
  fleet.etaHours = 0;
  fleet.transitTotalHours = 0;
  fleet.mode = missionArrivalMode(fleet.missionType);
  fleet.intentLabel =
    fleet.missionType === "blockade" && arrivalNode
      ? `Blockading ${arrivalNode.name}`
      : fleet.missionType === "resupply" && arrivalNode
        ? `Recovering at ${arrivalNode.name}`
        : arrivalNode
          ? `Orbiting ${arrivalNode.name}`
          : "Holding orbit";
  fleet.recentAction =
    fleet.missionType === "blockade"
      ? "Commencing interdiction pattern"
      : fleet.missionType === "resupply"
        ? "Docked for replenishment"
        : "Arrived on station";

  if (fleet.missionType === "resupply") {
    fleet.mode = "recovering";
  }

  updateFleetSupport(
    fleet,
    new Map(buildStrategicNodes(state).map((node) => [node.entityId, node])),
    context.stationLookup,
    context,
  );
}

function applyBlockadePressure(
  state: StarSystemState,
  nodes: StrategicNode[],
  context: FleetSimulationContext,
): void {
  const nodeLookup = new Map(nodes.map((node) => [node.entityId, node]));
  const defensePower = new Map<string, number>();
  const blockadePower = new Map<string, Array<{ factionId: string; value: number }>>();

  for (const colony of state.colonies) {
    colony.blockadePressure = 0;
  }

  for (const route of state.tradeRoutes) {
    route.blockadePressure = 0;
    route.effectiveThroughput = route.throughput;
  }

  for (const fleet of state.fleets) {
    if (fleet.mode === "transit" || fleet.strength < 8) {
      continue;
    }

    const node = nodeLookup.get(fleet.currentEntityId);
    if (!node) {
      continue;
    }

    const modifierEffects = getEffectiveFleetModifierEffects(fleet, context);
    const readiness = clamp(fleet.readiness + modifierEffects.readiness, 0, 1);
    const supply = clamp(fleet.supply + modifierEffects.supply, 0, 1);
    const morale = clamp(fleet.morale + modifierEffects.morale, 0, 1);
    const escortWeight = clamp(fleet.escortWeight + modifierEffects.escortWeight, 0, 1.4);
    const blockadeStrength = clamp(
      fleet.blockadeStrength + modifierEffects.blockadeStrength,
      0,
      1.4,
    );
    const sensorStrength = clamp(
      fleet.sensorStrength + modifierEffects.sensorStrength,
      0,
      1.5,
    );
    const presence =
      (fleet.strength / 100) *
      (0.38 + readiness * 0.24 + supply * 0.18 + morale * 0.2);

    if (node.ownerFactionId === fleet.ownerFactionId) {
      defensePower.set(
        fleet.currentEntityId,
        (defensePower.get(fleet.currentEntityId) ?? 0) +
          presence * (0.72 + escortWeight * 0.34),
      );
      continue;
    }

    if (fleet.mode === "blockading" || fleet.missionType === "blockade") {
      const hostilePressure =
        presence * (0.34 + blockadeStrength * 0.66 + sensorStrength * 0.12);
      const pressuresAtNode = blockadePower.get(fleet.currentEntityId) ?? [];
      pressuresAtNode.push({
        factionId: fleet.ownerFactionId,
        value: hostilePressure,
      });
      blockadePower.set(fleet.currentEntityId, pressuresAtNode);
    }
  }

  for (const colony of state.colonies) {
    const attackEntries = blockadePower.get(colony.locationEntityId) ?? [];

    if (attackEntries.length === 0) {
      continue;
    }

    const strongestAttack = attackEntries
      .sort((left, right) => right.value - left.value)[0]!;
    const defense = defensePower.get(colony.locationEntityId) ?? 0;
    colony.blockadePressure = clamp(
      strongestAttack.value - defense * 0.46,
      0,
      0.92,
    );
  }

  for (const route of state.tradeRoutes) {
    const fromPressure =
      state.colonies.find((colony) => colony.locationEntityId === route.fromStationId)
        ?.blockadePressure ?? 0;
    const toPressure =
      state.colonies.find((colony) => colony.locationEntityId === route.toStationId)
        ?.blockadePressure ?? 0;
    route.blockadePressure = clamp(Math.max(fromPressure, toPressure), 0, 0.94);
    route.effectiveThroughput = clamp(
      route.throughput * (1 - route.blockadePressure * 0.88),
      0,
      route.throughput,
    );
  }
}

function resolveBattleAtNode(
  state: StarSystemState,
  relation: DiplomacyRelationRecord,
  entityId: string,
  fleetsA: FleetRecord[],
  fleetsB: FleetRecord[],
  nodeLookup: Map<string, StrategicNode>,
  context: FleetSimulationContext,
): void {
  const node = nodeLookup.get(entityId);
  const initialStrengthA = fleetsA.reduce((total, fleet) => total + fleet.strength, 0);
  const initialStrengthB = fleetsB.reduce((total, fleet) => total + fleet.strength, 0);
  const scoreA = fleetsA.reduce(
    (total, fleet) => total + getCombatRating(fleet, context),
    0,
  );
  const scoreB = fleetsB.reduce(
    (total, fleet) => total + getCombatRating(fleet, context),
    0,
  );
  const totalScore = Math.max(scoreA + scoreB, 1);
  const intensity = clamp(totalScore / 160, 0.28, 1);
  const lossRatioA = clamp((scoreB / totalScore) * (0.16 + intensity * 0.18), 0.05, 0.34);
  const lossRatioB = clamp((scoreA / totalScore) * (0.16 + intensity * 0.18), 0.05, 0.34);
  const sideAWon = scoreA >= scoreB;
  const winnerId = sideAWon ? fleetsA[0]!.ownerFactionId : fleetsB[0]!.ownerFactionId;
  const losingFleets = sideAWon ? fleetsB : fleetsA;
  const winningFleets = sideAWon ? fleetsA : fleetsB;
  const losingNode = chooseResupplyNode(
    losingFleets[0]!,
    buildStrategicNodes(state)
      .filter((entry) => entry.ownerFactionId === losingFleets[0]!.ownerFactionId)
      .sort(compareStrategicNodes),
  );

  inflictBattleLosses(fleetsA, lossRatioA, sideAWon);
  inflictBattleLosses(fleetsB, lossRatioB, !sideAWon);

  for (const fleet of losingFleets) {
    if (fleet.currentEntityId !== losingNode.entityId) {
      const retreatHours = estimateTravelHours(
        fleet.currentEntityId,
        losingNode.entityId,
        fleet,
        context.locationLookup,
        context.simulationDays,
      );
      fleet.originEntityId = fleet.currentEntityId;
      fleet.destinationEntityId = losingNode.entityId;
      fleet.routeEntityIds = [fleet.currentEntityId, losingNode.entityId];
      fleet.mode = "transit";
      fleet.missionType = "resupply";
      fleet.transitProgress = 0;
      fleet.etaHours = retreatHours;
      fleet.transitTotalHours = retreatHours;
      fleet.intentLabel = `Retreating to ${losingNode.name}`;
      fleet.recentAction = `Broken off and retreating to ${losingNode.name}`;
    } else {
      fleet.mode = "recovering";
      fleet.missionType = "resupply";
      fleet.intentLabel = `Recovering at ${losingNode.name}`;
      fleet.recentAction = "Licking battle damage";
    }
  }

  for (const fleet of winningFleets) {
    fleet.mode = fleet.missionType === "blockade" ? "blockading" : "orbiting";
    fleet.intentLabel =
      fleet.missionType === "blockade" && node
        ? `Blockading ${node.name}`
        : node
          ? `Holding ${node.name}`
          : "Holding the field";
    fleet.recentAction =
      fleet.missionType === "blockade"
        ? "Holding the blockade line after a skirmish"
        : "Holding local orbital control";
  }

  relation.recentBattleAtHours = state.simulationTimeHours;
  relation.tension = clamp(relation.tension + 0.08, 0, 1);
  relation.trust = clamp(relation.trust - 0.06, 0, 1);
  relation.rivalry = clamp(relation.rivalry + 0.07, 0, 1);
  relation.incidentLevel = clamp(relation.incidentLevel + 0.18, 0, 1);
  relation.blockadePressure = clamp(relation.blockadePressure + 0.08, 0, 1);
  relation.relationScore = clamp(relation.relationScore - 12, -100, 100);
  relation.conflictState =
    relation.conflictState === "openConflict" ? "openConflict" : "skirmish";

  recordMacroBattle(state, {
    locationEntityId: entityId,
    locationName: node?.name ?? entityId,
    fleetsA,
    fleetsB,
    initialStrengthA,
    initialStrengthB,
    winnerFactionId: winnerId,
    relationId: relation.id,
    blockadeWasBroken:
      winningFleets.some((fleet) => fleet.missionType === "intercept") &&
      losingFleets.some((fleet) => fleet.missionType === "blockade"),
    losingRetreatNodeName: losingNode.name,
  });

  if (node) {
    node.colony.unrest = clamp(node.colony.unrest + 0.06, 0, 1);
    node.colony.stability = clamp(node.colony.stability - 0.05, 0, 1);
    node.colony.blockadePressure = clamp(node.colony.blockadePressure + 0.16, 0, 1);
  }
}

function canResolveBattle(
  relation: DiplomacyRelationRecord,
  fleetsAtNode: FleetRecord[],
): boolean {
  if (relation.conflictState !== "skirmish" && relation.conflictState !== "openConflict") {
    return false;
  }

  return fleetsAtNode.some(
    (fleet) => fleet.missionType === "blockade" || fleet.missionType === "intercept",
  );
}

function inflictBattleLosses(
  fleets: FleetRecord[],
  lossRatio: number,
  wonBattle: boolean,
): void {
  for (const fleet of fleets) {
    const doctrinePenalty =
      fleet.doctrine === "raider" ? 1.06 : fleet.doctrine === "siege" ? 1.04 : 0.98;
    const losses = Math.max(4, fleet.strength * lossRatio * doctrinePenalty);

    fleet.strength = Math.max(8, Math.round(fleet.strength - losses));
    fleet.supply = clamp(fleet.supply - lossRatio * 0.16, 0, 1);
    fleet.readiness = clamp(fleet.readiness - lossRatio * 0.18, 0, 1);
    fleet.morale = clamp(
      fleet.morale - lossRatio * (wonBattle ? 0.08 : 0.18),
      0,
      1,
    );
  }
}

function chooseResupplyNode(fleet: FleetRecord, friendlyNodes: StrategicNode[]): StrategicNode {
  const ordered = [...friendlyNodes].sort((left, right) => {
    const leftScore =
      left.colony.supplyHealth * 1.4 +
      left.colony.prosperity * 0.55 +
      left.routeExposure * 0.18 +
      (left.station ? 0.35 : 0);
    const rightScore =
      right.colony.supplyHealth * 1.4 +
      right.colony.prosperity * 0.55 +
      right.routeExposure * 0.18 +
      (right.station ? 0.35 : 0);
    return rightScore - leftScore || left.entityId.localeCompare(right.entityId);
  });

  return ordered.find((node) => node.entityId === fleet.homeEntityId) ?? ordered[0]!;
}

function chooseHostileTarget(fleet: FleetRecord, enemyNodes: StrategicNode[]): StrategicNode {
  const ordered = [...enemyNodes].sort((left, right) => {
    const leftStationPriority =
      left.station?.role === "tradeHub"
        ? 1.5
        : left.station?.role === "solarCollector"
          ? 1.2
          : left.station?.role === "shipyard"
            ? 1.05
            : left.station?.role === "sciencePlatform"
              ? 0.75
              : 0.25;
    const rightStationPriority =
      right.station?.role === "tradeHub"
        ? 1.5
        : right.station?.role === "solarCollector"
          ? 1.2
          : right.station?.role === "shipyard"
            ? 1.05
            : right.station?.role === "sciencePlatform"
              ? 0.75
              : 0.25;
    const leftScore =
      left.strategicValue +
      left.routeExposure * (fleet.doctrine === "siege" ? 1.35 : 0.45) +
      leftStationPriority * (fleet.doctrine === "siege" ? 1.2 : 0.65) +
      left.vulnerability * (fleet.doctrine === "raider" ? 1.2 : 0.5);
    const rightScore =
      right.strategicValue +
      right.routeExposure * (fleet.doctrine === "siege" ? 1.35 : 0.45) +
      rightStationPriority * (fleet.doctrine === "siege" ? 1.2 : 0.65) +
      right.vulnerability * (fleet.doctrine === "raider" ? 1.2 : 0.5);
    return rightScore - leftScore || left.entityId.localeCompare(right.entityId);
  });

  return ordered[0]!;
}

function chooseFrontlineNode(friendlyNodes: StrategicNode[]): StrategicNode {
  return [...friendlyNodes]
    .sort((left, right) => {
      const leftScore = left.routeExposure * 1.2 + left.strategicValue;
      const rightScore = right.routeExposure * 1.2 + right.strategicValue;
      return rightScore - leftScore || left.entityId.localeCompare(right.entityId);
    })[0]!;
}

function choosePatrolNode(
  fleet: FleetRecord,
  nodes: StrategicNode[],
  simulationTimeHours: number,
  cycleHours: number,
): StrategicNode {
  const ordered = [...nodes].sort(compareStrategicNodes);
  const cycleIndex =
    (Math.floor(simulationTimeHours / cycleHours) + hashString(fleet.id)) %
    Math.max(ordered.length, 1);
  return ordered[cycleIndex] ?? ordered[0]!;
}

function estimateTravelHours(
  fromEntityId: string,
  toEntityId: string,
  fleet: FleetRecord,
  lookup: Map<string, OrbitableRecord>,
  simulationDays: number,
): number {
  const from = resolveWorldPosition(fromEntityId, lookup, simulationDays);
  const to = resolveWorldPosition(toEntityId, lookup, simulationDays);
  const distance = length({
    x: to.x - from.x,
    y: to.y - from.y,
    z: to.z - from.z,
  });
  const doctrineSpeedFactor =
    fleet.doctrine === "interceptor"
      ? 1.18
      : fleet.doctrine === "raider"
        ? 1.1
        : fleet.doctrine === "siege"
          ? 0.88
          : 1;

  return clamp((12 + distance * 44) / doctrineSpeedFactor, 10, 180);
}

function missionArrivalMode(missionType: FleetMissionType): FleetMode {
  if (missionType === "blockade") {
    return "blockading";
  }

  if (missionType === "resupply") {
    return "recovering";
  }

  return "orbiting";
}

function compareStrategicNodes(left: StrategicNode, right: StrategicNode): number {
  return right.strategicValue - left.strategicValue || left.entityId.localeCompare(right.entityId);
}

function isNodeThreatened(node: StrategicNode, routes: readonly TradeRouteRecord[]): boolean {
  return (
    node.colony.blockadePressure > 0.16 ||
    routes.some(
      (route) =>
        (route.fromStationId === node.entityId || route.toStationId === node.entityId) &&
        route.blockadePressure > 0.16,
    )
  );
}

function getCombatRating(
  fleet: FleetRecord,
  context: FleetSimulationContext,
): number {
  const modifierEffects = getEffectiveFleetModifierEffects(fleet, context);
  const readiness = clamp(fleet.readiness + modifierEffects.readiness, 0, 1);
  const morale = clamp(fleet.morale + modifierEffects.morale, 0, 1);
  const supply = clamp(fleet.supply + modifierEffects.supply, 0, 1);
  const doctrineFactor =
    fleet.doctrine === "line"
      ? 1.08
      : fleet.doctrine === "interceptor"
        ? 1.04
        : fleet.doctrine === "raider"
          ? 0.94
          : fleet.doctrine === "siege"
            ? 0.98
            : 1.02;

  return (
    fleet.strength *
    doctrineFactor *
    (1 + modifierEffects.combat) *
    (0.4 + readiness * 0.24 + morale * 0.18 + supply * 0.18)
  );
}

function getEffectiveFleetModifierEffects(
  fleet: FleetRecord,
  context: FleetSimulationContext,
): FleetModifierEffects {
  const direct = context.fleetModifierLookup.get(fleet.id) ?? createFleetModifierEffects();

  return createFleetModifierEffects({
    supply: direct.supply,
    readiness: direct.readiness + context.systemModifierEffects.fleetReadiness,
    morale: direct.morale,
    sensorStrength: direct.sensorStrength + context.systemModifierEffects.fleetSensor,
    blockadeStrength: direct.blockadeStrength,
    escortWeight: direct.escortWeight,
    combat: direct.combat + context.systemModifierEffects.battlePower,
  });
}

function hashString(input: string): number {
  let hash = 0;

  for (let index = 0; index < input.length; index += 1) {
    hash = (hash * 31 + input.charCodeAt(index)) >>> 0;
  }

  return hash;
}

export function getFleetIntentTargetName(
  fleet: FleetRecord,
  state: StarSystemState,
): string | null {
  if (!fleet.destinationEntityId) {
    return null;
  }

  return (
    state.colonies.find((colony) => colony.locationEntityId === fleet.destinationEntityId)?.name ??
    state.stations.find((station) => station.id === fleet.destinationEntityId)?.name ??
    state.bodies.find((body) => body.id === fleet.destinationEntityId)?.name ??
    null
  );
}

export function getFleetLocationName(
  fleet: FleetRecord,
  state: StarSystemState,
): string {
  return (
    state.colonies.find((colony) => colony.locationEntityId === fleet.currentEntityId)?.name ??
    state.stations.find((station) => station.id === fleet.currentEntityId)?.name ??
    state.bodies.find((body) => body.id === fleet.currentEntityId)?.name ??
    fleet.currentEntityId
  );
}

export function getFleetProjectedPosition(
  fleet: FleetRecord,
  lookup: Map<string, OrbitableRecord>,
  simulationDays: number,
): Vector3Like {
  return resolveFleetWorldPosition(fleet, lookup, simulationDays);
}

export function getConflictPriority(conflictState: ConflictState): number {
  switch (conflictState) {
    case "openConflict":
      return 3;
    case "skirmish":
      return 2;
    case "standoff":
      return 1;
    default:
      return 0;
  }
}
