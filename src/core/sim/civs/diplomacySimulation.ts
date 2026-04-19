import { averageIdeologyDistance } from "../../shared/ideology";
import { clamp } from "../../shared/math";
import type {
  ColonyRecord,
  ConflictState,
  DiplomacyRelationRecord,
  FactionSummary,
  FleetRecord,
  StarSystemState,
} from "../../gen/systemTypes";

export function stepDiplomacyState(state: StarSystemState): void {
  for (const relation of state.diplomacy) {
    const factionA = state.factions.find((faction) => faction.id === relation.factionAId);
    const factionB = state.factions.find((faction) => faction.id === relation.factionBId);

    if (!factionA || !factionB) {
      continue;
    }

    const coloniesA = state.colonies.filter(
      (colony) => colony.ownerFactionId === factionA.id,
    );
    const coloniesB = state.colonies.filter(
      (colony) => colony.ownerFactionId === factionB.id,
    );
    const fleetsA = state.fleets.filter((fleet) => fleet.ownerFactionId === factionA.id);
    const fleetsB = state.fleets.filter((fleet) => fleet.ownerFactionId === factionB.id);
    const ideologyGap = averageIdeologyDistance(
      factionA.ideologyProfile,
      factionB.ideologyProfile,
    );
    const tradeDependency = computeTradeDependency(state, factionA, factionB);
    const unrestSpillover =
      averageMetric(coloniesA, "unrest") * 0.5 + averageMetric(coloniesB, "unrest") * 0.5;
    const resourceImbalance = Math.abs(
      averageMetric(coloniesA, "prosperity") - averageMetric(coloniesB, "prosperity"),
    );
    const strategicPressure = Math.abs(
      averageMetric(coloniesA, "industrialOutput") -
        averageMetric(coloniesB, "industrialOutput"),
    );
    const blockadePressure = computeBlockadePressure(state, factionA.id, factionB.id);
    const navalPressure = computeNavalPressure(fleetsA, fleetsB);
    const incidentTarget = clamp(
      0.08 +
        ideologyGap * 0.16 +
        relation.tension * 0.14 +
        blockadePressure * 0.28 +
        navalPressure * 0.14 -
        tradeDependency * 0.08,
      0,
      1,
    );
    const tensionTarget = clamp(
      0.24 +
        ideologyGap * 0.24 +
        unrestSpillover * 0.18 +
        strategicPressure * 0.008 +
        blockadePressure * 0.22 +
        navalPressure * 0.14 +
        relation.incidentLevel * 0.14 -
        tradeDependency * 0.14,
      0,
      1,
    );
    const trustTarget = clamp(
      0.42 +
        tradeDependency * 0.24 -
        ideologyGap * 0.16 -
        unrestSpillover * 0.08 -
        blockadePressure * 0.14 -
        navalPressure * 0.06 -
        relation.incidentLevel * 0.12 -
        resourceImbalance * 0.08,
      0,
      1,
    );
    const rivalryTarget = clamp(
      0.2 +
        ideologyGap * 0.22 +
        strategicPressure * 0.01 +
        tensionTarget * 0.18 +
        blockadePressure * 0.18 +
        navalPressure * 0.14 -
        tradeDependency * 0.06,
      0,
      1,
    );

    relation.tradeDependency = tradeDependency;
    relation.blockadePressure += (blockadePressure - relation.blockadePressure) * 0.1;
    relation.incidentLevel += (incidentTarget - relation.incidentLevel) * 0.1;
    relation.tension += (tensionTarget - relation.tension) * 0.08;
    relation.trust += (trustTarget - relation.trust) * 0.08;
    relation.rivalry += (rivalryTarget - relation.rivalry) * 0.08;

    const relationDelta =
      tradeDependency * 1.2 -
      ideologyGap * 1.7 -
      unrestSpillover * 1.15 -
      resourceImbalance * 1 -
      strategicPressure * 0.015 -
      blockadePressure * 1.6 -
      relation.incidentLevel * 1.25 -
      navalPressure * 0.75;
    relation.relationScore = clamp(
      relation.relationScore + relationDelta * 0.32,
      -100,
      100,
    );
    relation.activeFronts = computeActiveFronts(state, factionA.id, factionB.id);
    relation.conflictState = deriveConflictState(relation, state.simulationTimeHours);
    relation.pressureBreakdown = [
      {
        label: "Blockade pressure",
        value: relation.blockadePressure,
        detail: "Interdiction and convoy fear are turning logistics into political leverage.",
      },
      {
        label: "Incident pressure",
        value: relation.incidentLevel,
        detail: "Close passes, sensor jamming, and public accusations are becoming routine.",
      },
      {
        label: "Trade dependency",
        value: tradeDependency,
        detail: "Shared logistics still reward cooperation in the inner lanes.",
      },
      {
        label: "Ideology mismatch",
        value: ideologyGap,
        detail: "Each faction interprets scarcity, authority, and autonomy differently.",
      },
      {
        label: "Naval rivalry",
        value: navalPressure,
        detail: "Fleet posture is making every diplomatic signal feel sharper.",
      },
      {
        label: "Unrest spillover",
        value: unrestSpillover,
        detail: "Domestic instability is bleeding into diplomatic caution.",
      },
    ].sort((left, right) => right.value - left.value);
  }
}

export function getFactionDiplomacyTension(
  state: StarSystemState,
  factionId: string,
): number {
  const relation = state.diplomacy.find(
    (entry) => entry.factionAId === factionId || entry.factionBId === factionId,
  );

  return relation ? Math.max(relation.tension, relation.blockadePressure * 0.85) : 0;
}

export function getRelationForFaction(
  relations: DiplomacyRelationRecord[],
  factionId: string,
): DiplomacyRelationRecord | undefined {
  return relations.find(
    (entry) => entry.factionAId === factionId || entry.factionBId === factionId,
  );
}

function computeTradeDependency(
  state: StarSystemState,
  factionA: FactionSummary,
  factionB: FactionSummary,
): number {
  const stationLookup = new Map(state.stations.map((station) => [station.id, station]));
  let crossFactionThroughput = 0;

  for (const route of state.tradeRoutes) {
    const from = stationLookup.get(route.fromStationId);
    const to = stationLookup.get(route.toStationId);

    if (!from || !to) {
      continue;
    }

    const isCrossFaction =
      (from.ownerFactionId === factionA.id && to.ownerFactionId === factionB.id) ||
      (from.ownerFactionId === factionB.id && to.ownerFactionId === factionA.id);

    if (isCrossFaction) {
      crossFactionThroughput += route.effectiveThroughput / Math.max(route.travelDays, 1);
    }
  }

  return clamp(crossFactionThroughput * 0.16, 0, 1);
}

function computeBlockadePressure(
  state: StarSystemState,
  factionAId: string,
  factionBId: string,
): number {
  const colonyPressure =
    state.colonies
      .filter(
        (colony) =>
          colony.ownerFactionId === factionAId || colony.ownerFactionId === factionBId,
      )
      .reduce((total, colony) => total + colony.blockadePressure, 0) /
    Math.max(
      state.colonies.filter(
        (colony) =>
          colony.ownerFactionId === factionAId || colony.ownerFactionId === factionBId,
      ).length,
      1,
    );
  const routePressure =
    state.tradeRoutes.reduce((total, route) => total + route.blockadePressure, 0) /
    Math.max(state.tradeRoutes.length, 1);

  return clamp(colonyPressure * 0.62 + routePressure * 0.38, 0, 1);
}

function computeNavalPressure(fleetsA: FleetRecord[], fleetsB: FleetRecord[]): number {
  const powerA = fleetsA.reduce((total, fleet) => total + getFleetPresenceScore(fleet), 0);
  const powerB = fleetsB.reduce((total, fleet) => total + getFleetPresenceScore(fleet), 0);

  return clamp(Math.abs(powerA - powerB) / Math.max(powerA + powerB, 1), 0, 1);
}

function computeActiveFronts(
  state: StarSystemState,
  factionAId: string,
  factionBId: string,
): string[] {
  return state.colonies
    .filter(
      (colony) =>
        (colony.ownerFactionId === factionAId || colony.ownerFactionId === factionBId) &&
        colony.blockadePressure > 0.16,
    )
    .sort((left, right) => right.blockadePressure - left.blockadePressure)
    .slice(0, 3)
    .map((colony) => colony.name);
}

function deriveConflictState(
  relation: DiplomacyRelationRecord,
  simulationTimeHours: number,
): ConflictState {
  const hadRecentBattle =
    typeof relation.recentBattleAtHours === "number" &&
    simulationTimeHours - relation.recentBattleAtHours < 240;
  const escalationSignal =
    relation.tension * 0.34 +
    relation.rivalry * 0.18 +
    relation.incidentLevel * 0.2 +
    relation.blockadePressure * 0.22 -
    relation.trust * 0.14 -
    relation.tradeDependency * 0.08 +
    (hadRecentBattle ? 0.12 : 0);

  if (
    (hadRecentBattle || relation.blockadePressure > 0.34) &&
    escalationSignal > 0.66 &&
    relation.relationScore < -40
  ) {
    return "openConflict";
  }

  if (
    (relation.blockadePressure > 0.16 || relation.incidentLevel > 0.34) &&
    escalationSignal > 0.5 &&
    relation.relationScore < -20
  ) {
    return "skirmish";
  }

  if (
    relation.blockadePressure > 0.12 ||
    escalationSignal > 0.3 ||
    relation.relationScore < -8 ||
    relation.incidentLevel > 0.18
  ) {
    return "standoff";
  }

  return "peace";
}

function getFleetPresenceScore(fleet: FleetRecord): number {
  return (
    fleet.strength *
    (0.36 + fleet.readiness * 0.24 + fleet.supply * 0.18 + fleet.morale * 0.22)
  );
}

function averageMetric(
  colonies: ColonyRecord[],
  key: keyof Pick<
    ColonyRecord,
    "unrest" | "prosperity" | "industrialOutput" | "researchOutput"
  >,
): number {
  if (colonies.length === 0) {
    return 0;
  }

  return colonies.reduce((total, colony) => total + colony[key], 0) / colonies.length;
}
