import type {
  BattleHighlightRecord,
  BattlePhase,
  BattlePhaseBeatRecord,
  BattleRecord,
  BattleSideRecord,
  FleetDoctrine,
  FleetRecord,
  StarSystemState,
} from "../../gen/systemTypes";
import { clamp, type Vector3Like } from "../../shared/math";
import { composeSeed, createPrng } from "../../shared/prng";
import { resolveWorldPosition, type OrbitableRecord } from "../orbits/orbitMath";

export interface BattleSceneSidePayload {
  factionId: string;
  factionName: string;
  color: string;
  doctrineSummary: FleetDoctrine[];
  initialStrength: number;
  remainingStrength: number;
  casualties: number;
  retreatingFleetIds: string[];
}

export interface BattleShipGroupPayload {
  id: string;
  fleetId: string;
  factionId: string;
  sideIndex: number;
  label: string;
  doctrine: FleetDoctrine;
  shipCount: number;
  shipStyle: "line" | "spike" | "carrier" | "dart" | "bulwark";
  formation: "line" | "wedge" | "screen" | "swarm";
  weaponStyle: "pulse" | "slug" | "beam";
  color: string;
  startPosition: Vector3Like;
  engagePosition: Vector3Like;
  retreatVector: Vector3Like;
  targetGroupId?: string;
  fireRate: number;
  aggression: number;
  strengthRatio: number;
  destroyedFraction: number;
  shieldBias: number;
}

export interface BattleExpansionPayload {
  battleId: string;
  battleSeed: string;
  locationEntityId: string;
  locationName: string;
  battleState: BattleRecord["battleState"];
  currentPhase: BattleRecord["currentPhase"];
  authoritativeElapsedHours: number;
  playbackDurationHours: number;
  locationAnchor: Vector3Like;
  arenaRadius: number;
  sides: BattleSceneSidePayload[];
  shipGroups: BattleShipGroupPayload[];
  phaseTimeline: BattlePhaseBeatRecord[];
  highlights: BattleHighlightRecord[];
  outcome: BattleRecord["outcome"];
}

interface RecordBattleInput {
  locationEntityId: string;
  locationName: string;
  fleetsA: FleetRecord[];
  fleetsB: FleetRecord[];
  initialStrengthA: number;
  initialStrengthB: number;
  winnerFactionId: string;
  relationId: string;
  blockadeWasBroken: boolean;
  losingRetreatNodeName?: string;
}

export function stepBattleRecords(state: StarSystemState): void {
  for (const battle of state.battles) {
    battle.currentPhase = resolveCurrentPhase(battle, state.simulationTimeHours);
    battle.battleState = resolveBattleState(battle, state.simulationTimeHours);

    for (const highlight of battle.highlights) {
      if (
        state.simulationTimeHours >= battle.startTimeHours + highlight.timeOffsetHours &&
        !hasBattleMilestoneBeenEmitted(state, battle.id, highlight.id)
      ) {
        emitBattleHistoryEvent(state, battle, highlight);
      }
    }
  }

  state.battles = state.battles
    .filter(
      (battle) =>
        battle.battleState !== "archived" ||
        state.simulationTimeHours - battle.archiveTimeHours < 72,
    )
    .sort((left, right) => {
      const stateDelta =
        getBattleRecencyRank(right.battleState) - getBattleRecencyRank(left.battleState);
      return stateDelta || right.startTimeHours - left.startTimeHours;
    })
    .slice(0, 14);
}

export function recordMacroBattle(
  state: StarSystemState,
  input: RecordBattleInput,
): BattleRecord {
  const battleId = `battle-${state.id}-${state.simulationTimeHours}-${state.nextEventSequence}`;
  const battleSeed = composeSeed(
    state.seed,
    input.locationEntityId,
    battleId,
    input.fleetsA.map((fleet) => fleet.id).join(","),
    input.fleetsB.map((fleet) => fleet.id).join(","),
  );
  const totalInitial = Math.max(input.initialStrengthA + input.initialStrengthB, 1);
  const casualtyA = Math.max(
    0,
    Math.round(
      input.initialStrengthA -
        input.fleetsA.reduce((total, fleet) => total + fleet.strength, 0),
    ),
  );
  const casualtyB = Math.max(
    0,
    Math.round(
      input.initialStrengthB -
        input.fleetsB.reduce((total, fleet) => total + fleet.strength, 0),
    ),
  );
  const sideA = buildSideSummary(input.fleetsA, input.initialStrengthA, casualtyA);
  const sideB = buildSideSummary(input.fleetsB, input.initialStrengthB, casualtyB);
  const winnerSide = sideA.factionId === input.winnerFactionId ? sideA : sideB;
  const loserSide = winnerSide === sideA ? sideB : sideA;
  const casualtyRatio = (casualtyA + casualtyB) / totalInitial;
  const isPyrrhic =
    winnerSide.casualties / Math.max(winnerSide.initialStrength, 1) > 0.28 ||
    casualtyRatio > 0.42;
  const timeline = buildPhaseTimeline(totalInitial, casualtyRatio, input.winnerFactionId);
  const aftermathBeat = timeline.find((beat) => beat.phase === "aftermath")!;
  const resolvedTimeHours = state.simulationTimeHours + aftermathBeat.startOffsetHours;
  const archiveTimeHours = resolvedTimeHours + aftermathBeat.durationHours;
  const highlights = buildBattleHighlights({
    battleId,
    locationName: input.locationName,
    loserSide,
    winnerName: getFactionName(state, winnerSide.factionId),
    loserName: getFactionName(state, loserSide.factionId),
    timeline,
    isPyrrhic,
    blockadeWasBroken: input.blockadeWasBroken,
    losingRetreatNodeName: input.losingRetreatNodeName,
  });

  const battle: BattleRecord = {
    id: battleId,
    locationEntityId: input.locationEntityId,
    locationName: input.locationName,
    participatingFleetIds: [...input.fleetsA, ...input.fleetsB].map((fleet) => fleet.id),
    participatingFactionIds: [sideA.factionId, sideB.factionId],
    battleState: "forming",
    startTimeHours: state.simulationTimeHours,
    resolvedTimeHours,
    archiveTimeHours,
    battleSeed,
    sideSummaries: [sideA, sideB],
    outcome: {
      winnerFactionId: input.winnerFactionId,
      resultLabel: isPyrrhic ? "Pyrrhic victory" : "Decisive victory",
      detail: `${getFactionName(state, input.winnerFactionId)} seized the immediate advantage at ${input.locationName}.`,
      isPyrrhic,
    },
    casualtySummary: [
      { factionId: sideA.factionId, casualties: sideA.casualties },
      { factionId: sideB.factionId, casualties: sideB.casualties },
    ],
    retreatSummary: [
      { factionId: sideA.factionId, retreatingFleetIds: [...sideA.retreatingFleetIds] },
      { factionId: sideB.factionId, retreatingFleetIds: [...sideB.retreatingFleetIds] },
    ],
    highlights,
    phaseTimeline: timeline,
    currentPhase: "forming",
  };

  state.battles.unshift(battle);
  emitBattleHistoryEvent(state, battle, highlights[0]!);
  return battle;
}

export function buildBattleExpansionPayload(
  state: StarSystemState,
  battleId: string,
): BattleExpansionPayload | null {
  const battle = state.battles.find((entry) => entry.id === battleId);

  if (!battle) {
    return null;
  }

  const lookup = createEntityLookup(state);
  const locationAnchor = resolveWorldPosition(
    battle.locationEntityId,
    lookup,
    state.simulationTimeHours / 24,
  );
  const arenaRadius =
    1.6 +
    battle.sideSummaries.reduce(
      (total, side) => total + side.initialStrength / 140,
      0,
    );
  const sides = battle.sideSummaries.map((side) => ({
    factionId: side.factionId,
    factionName: getFactionName(state, side.factionId),
    color: getFactionColor(state, side.factionId),
    doctrineSummary: [...side.doctrineSummary],
    initialStrength: side.initialStrength,
    remainingStrength: side.remainingStrength,
    casualties: side.casualties,
    retreatingFleetIds: [...side.retreatingFleetIds],
  }));
  const shipGroups = buildShipGroups(state, battle, arenaRadius);

  return {
    battleId: battle.id,
    battleSeed: battle.battleSeed,
    locationEntityId: battle.locationEntityId,
    locationName: battle.locationName,
    battleState: battle.battleState,
    currentPhase: battle.currentPhase,
    authoritativeElapsedHours: clamp(
      state.simulationTimeHours - battle.startTimeHours,
      0,
      battle.archiveTimeHours - battle.startTimeHours,
    ),
    playbackDurationHours:
      battle.archiveTimeHours - battle.startTimeHours,
    locationAnchor,
    arenaRadius,
    sides,
    shipGroups,
    phaseTimeline: battle.phaseTimeline.map((beat) => ({ ...beat })),
    highlights: battle.highlights.map((highlight) => ({
      ...highlight,
      tags: [...highlight.tags],
    })),
    outcome: { ...battle.outcome },
  };
}

function buildSideSummary(
  fleets: FleetRecord[],
  initialStrength: number,
  casualties: number,
): BattleSideRecord {
  const factionId = fleets[0]?.ownerFactionId ?? "unknown";
  const remainingStrength = Math.round(
    fleets.reduce((total, fleet) => total + fleet.strength, 0),
  );
  const moraleAfter =
    fleets.reduce((total, fleet) => total + fleet.morale, 0) /
    Math.max(fleets.length, 1);
  const moraleShock = clamp(1 - moraleAfter, 0, 1);

  return {
    factionId,
    fleetIds: fleets.map((fleet) => fleet.id),
    doctrineSummary: [...new Set(fleets.map((fleet) => fleet.doctrine))],
    initialStrength: Math.round(initialStrength),
    remainingStrength,
    casualties,
    moraleShock,
    retreatingFleetIds: fleets
      .filter((fleet) => fleet.missionType === "resupply" || fleet.mode === "recovering")
      .map((fleet) => fleet.id),
  };
}

function buildPhaseTimeline(
  totalInitial: number,
  casualtyRatio: number,
  winnerFactionId: string,
): BattlePhaseBeatRecord[] {
  const intensity = clamp(totalInitial / 220, 0.4, 1.6);
  const formingDuration = clamp(1.5 + intensity * 0.8, 1, 3);
  const exchangeDuration = clamp(3 + intensity * 1.2, 2, 6);
  const collapseDuration = clamp(1.8 + casualtyRatio * 3.2, 1, 4);
  const retreatDuration = clamp(2.4 + intensity * 0.8, 1.5, 5);
  const aftermathDuration = 72;

  return [
    {
      phase: "forming",
      label: "Forming lines",
      startOffsetHours: 0,
      durationHours: formingDuration,
      intensity: 0.25,
    },
    {
      phase: "exchange",
      label: "Opening exchange",
      startOffsetHours: formingDuration,
      durationHours: exchangeDuration,
      intensity: 0.92,
    },
    {
      phase: "collapse",
      label: "Line collapse",
      startOffsetHours: formingDuration + exchangeDuration,
      durationHours: collapseDuration,
      intensity: 1,
      favoredFactionId: winnerFactionId,
    },
    {
      phase: "retreat",
      label: "Retreat vector",
      startOffsetHours: formingDuration + exchangeDuration + collapseDuration,
      durationHours: retreatDuration,
      intensity: 0.6,
      favoredFactionId: winnerFactionId,
    },
    {
      phase: "aftermath",
      label: "Aftermath",
      startOffsetHours:
        formingDuration + exchangeDuration + collapseDuration + retreatDuration,
      durationHours: aftermathDuration,
      intensity: 0.18,
      favoredFactionId: winnerFactionId,
    },
  ];
}

function buildBattleHighlights(input: {
  battleId: string;
  locationName: string;
  loserSide: BattleSideRecord;
  winnerName: string;
  loserName: string;
  timeline: BattlePhaseBeatRecord[];
  isPyrrhic: boolean;
  blockadeWasBroken: boolean;
  losingRetreatNodeName?: string;
}): BattleHighlightRecord[] {
  const {
    battleId,
    locationName,
    loserSide,
    winnerName,
    loserName,
    timeline,
    isPyrrhic,
    blockadeWasBroken,
    losingRetreatNodeName,
  } =
    input;
  const exchangeBeat = timeline.find((beat) => beat.phase === "exchange")!;
  const collapseBeat = timeline.find((beat) => beat.phase === "collapse")!;
  const retreatBeat = timeline.find((beat) => beat.phase === "retreat")!;
  const aftermathBeat = timeline.find((beat) => beat.phase === "aftermath")!;
  const highlights: BattleHighlightRecord[] = [
    {
      id: `${battleId}-formed`,
      phase: "forming",
      timeOffsetHours: 0,
      headline: `Battle Forming at ${locationName}`,
      detail: `${winnerName} and ${loserName} are committing fleet strength around ${locationName}.`,
      severity: "warning",
      tags: ["battle", "forming", "fleets"],
    },
    {
      id: `${battleId}-exchange`,
      phase: "exchange",
      timeOffsetHours: exchangeBeat.startOffsetHours,
      headline: `First Major Exchange at ${locationName}`,
      detail: `Opening volleys are breaking shields and forcing both sides to show doctrine in full view.`,
      severity: "major",
      tags: ["battle", "exchange", "fleets"],
    },
    {
      id: `${battleId}-collapse`,
      phase: "collapse",
      timeOffsetHours: collapseBeat.startOffsetHours,
      headline: `${loserName} Line Buckles`,
      detail: `${loserName} is losing cohesion as concentrated fire breaks its formation.`,
      severity: "major",
      tags: ["battle", "collapse", "morale"],
    },
    {
      id: `${battleId}-retreat`,
      phase: "retreat",
      timeOffsetHours: retreatBeat.startOffsetHours,
      headline: `${loserName} Orders Retreat`,
      detail: losingRetreatNodeName
        ? `${loserName} is pulling surviving fleets back toward ${losingRetreatNodeName}.`
        : `${loserName} is breaking contact and trying to preserve what remains.`,
      severity: "warning",
      tags: ["battle", "retreat", "fleets"],
    },
    {
      id: `${battleId}-${isPyrrhic ? "pyrrhic" : "victory"}`,
      phase: "aftermath",
      timeOffsetHours: aftermathBeat.startOffsetHours,
      headline: `${isPyrrhic ? "Pyrrhic" : "Decisive"} Victory at ${locationName}`,
      detail: `${winnerName} holds the field${blockadeWasBroken ? " and the blockade line has broken" : ""}.`,
      severity: "major",
      tags: ["battle", isPyrrhic ? "pyrrhic" : "victory", "fleets"],
    },
  ];

  if (blockadeWasBroken) {
    highlights.push({
      id: `${battleId}-blockade-broken`,
      phase: "aftermath",
      timeOffsetHours: aftermathBeat.startOffsetHours,
      headline: `Blockade Broken at ${locationName}`,
      detail: `The battle shattered the local blockade posture and reopened the approach lanes.`,
      severity: "major",
      tags: ["battle", "blockade", "trade"],
    });
  }

  if (loserSide.casualties / Math.max(loserSide.initialStrength, 1) > 0.34) {
    highlights.push({
      id: `${battleId}-flagship-lost`,
      phase: "collapse",
      timeOffsetHours: collapseBeat.startOffsetHours + collapseBeat.durationHours * 0.4,
      headline: `Major Flagship Lost`,
      detail: `One side lost a central command vessel during the worst of the exchange.`,
      severity: "major",
      tags: ["battle", "flagship", "loss"],
    });
  }

  return highlights;
}

function buildShipGroups(
  state: StarSystemState,
  battle: BattleRecord,
  arenaRadius: number,
): BattleShipGroupPayload[] {
  const random = createPrng(battle.battleSeed);
  const groups: BattleShipGroupPayload[] = [];

  battle.sideSummaries.forEach((side, sideIndex) => {
    const fleets = side.fleetIds
      .map((fleetId) => state.fleets.find((fleet) => fleet.id === fleetId))
      .filter((fleet): fleet is FleetRecord => Boolean(fleet));
    const fleetDirection = sideIndex === 0 ? 1 : -1;
    let groupSequence = 0;

    for (const fleet of fleets) {
      const groupCount = Math.max(
        2,
        Math.min(
          fleet.doctrine === "carrier" ? 6 : 5,
          Math.round(fleet.strength / 20),
        ),
      );
      const strengthRatio = side.initialStrength > 0 ? fleet.strength / side.initialStrength : 0;

      for (let groupIndex = 0; groupIndex < groupCount; groupIndex += 1) {
        const localIndex = groupSequence + groupIndex;
        const row = Math.floor(localIndex / 2);
        const column = localIndex % 2 === 0 ? -1 : 1;
        const startX = sideIndex === 0 ? -arenaRadius * 0.9 : arenaRadius * 0.9;
        const startY =
          row * 0.22 + column * 0.14 + random.float(-0.03, 0.03);
        const startZ =
          column * arenaRadius * 0.22 + random.float(-0.08, 0.08);
        const engageX =
          sideIndex === 0
            ? -arenaRadius * getDoctrineStandoff(fleet.doctrine)
            : arenaRadius * getDoctrineStandoff(fleet.doctrine);
        const engageZ =
          startZ * getDoctrineLaneBias(fleet.doctrine) + random.float(-0.05, 0.05);
        const groupStrengthPortion =
          Math.max(0.18, strengthRatio / Math.max(groupCount * 0.42, 1));
        const destroyedFraction = clamp(1 - fleet.strength / Math.max(fleet.strength + side.casualties, 1), 0, 0.86);
        const group: BattleShipGroupPayload = {
          id: `${battle.id}-${fleet.id}-group-${groupIndex}`,
          fleetId: fleet.id,
          factionId: fleet.ownerFactionId,
          sideIndex,
          label: `${fleet.name} group ${groupIndex + 1}`,
          doctrine: fleet.doctrine,
          shipCount: getDoctrineShipCount(fleet.doctrine, fleet.strength, groupCount),
          shipStyle: getDoctrineShipStyle(fleet.doctrine),
          formation: getDoctrineFormation(fleet.doctrine),
          weaponStyle: getDoctrineWeaponStyle(fleet.doctrine),
          color: getFactionColor(state, fleet.ownerFactionId),
          startPosition: { x: startX, y: startY, z: startZ },
          engagePosition: { x: engageX, y: startY * 0.45, z: engageZ },
          retreatVector: {
            x: fleetDirection * arenaRadius * 0.8,
            y: 0,
            z: startZ * 0.7,
          },
          fireRate: getDoctrineFireRate(fleet.doctrine),
          aggression: getDoctrineAggression(fleet.doctrine),
          strengthRatio: groupStrengthPortion,
          destroyedFraction,
          shieldBias: clamp(0.22 + fleet.readiness * 0.28 + fleet.supply * 0.2, 0.2, 0.9),
        };

        groups.push(group);
      }

      groupSequence += groupCount;
    }
  });

  const sideA = groups.filter((group) => group.sideIndex === 0);
  const sideB = groups.filter((group) => group.sideIndex === 1);

  for (const group of sideA) {
    const target = sideB[hashToIndex(group.id, sideB.length)];
    if (target) {
      group.targetGroupId = target.id;
    }
  }

  for (const group of sideB) {
    const target = sideA[hashToIndex(group.id, sideA.length)];
    if (target) {
      group.targetGroupId = target.id;
    }
  }

  return groups;
}

function resolveCurrentPhase(
  battle: BattleRecord,
  simulationTimeHours: number,
): BattlePhase {
  const elapsed = simulationTimeHours - battle.startTimeHours;

  if (elapsed <= 0) {
    return "forming";
  }

  for (let index = battle.phaseTimeline.length - 1; index >= 0; index -= 1) {
    const beat = battle.phaseTimeline[index]!;

    if (elapsed >= beat.startOffsetHours) {
      return beat.phase;
    }
  }

  return "forming";
}

function resolveBattleState(
  battle: BattleRecord,
  simulationTimeHours: number,
): BattleRecord["battleState"] {
  if (simulationTimeHours >= battle.archiveTimeHours) {
    return "archived";
  }

  if (typeof battle.resolvedTimeHours === "number" && simulationTimeHours >= battle.resolvedTimeHours) {
    return "resolved";
  }

  const phase = resolveCurrentPhase(battle, simulationTimeHours);

  if (phase === "forming") {
    return "forming";
  }

  if (phase === "retreat" || phase === "aftermath") {
    return "retreating";
  }

  return "active";
}

function emitBattleHistoryEvent(
  state: StarSystemState,
  battle: BattleRecord,
  highlight: BattleHighlightRecord,
): void {
  const cooldownKey = `battle-highlight::${battle.id}::${highlight.id}`;

  if (typeof state.eventCooldowns[cooldownKey] === "number") {
    return;
  }

  state.history.unshift({
    id: `event-${state.id}-${state.nextEventSequence}`,
    timeHours: battle.startTimeHours + highlight.timeOffsetHours,
    title: highlight.headline,
    detail: highlight.detail,
    severity: highlight.severity,
    tags: [...highlight.tags],
    locationEntityId: battle.locationEntityId,
    locationName: battle.locationName,
    involvedFactionIds: [...battle.participatingFactionIds],
    cause: battle.outcome.detail,
    consequences: battle.casualtySummary.map((entry) => ({
      key: `casualties:${entry.factionId}`,
      amount: entry.casualties,
    })),
  });
  state.nextEventSequence += 1;
  state.eventCooldowns[cooldownKey] = battle.startTimeHours + highlight.timeOffsetHours;
}

function hasBattleMilestoneBeenEmitted(
  state: StarSystemState,
  battleId: string,
  highlightId: string,
): boolean {
  return typeof state.eventCooldowns[`battle-highlight::${battleId}::${highlightId}`] === "number";
}

function createEntityLookup(state: StarSystemState): Map<string, OrbitableRecord> {
  const lookup = new Map<string, OrbitableRecord>();

  for (const body of state.bodies) {
    lookup.set(body.id, { id: body.id, orbit: body.orbit });
  }

  for (const station of state.stations) {
    lookup.set(station.id, { id: station.id, orbit: station.orbit });
  }

  return lookup;
}

function getFactionName(state: StarSystemState, factionId: string): string {
  return state.factions.find((faction) => faction.id === factionId)?.name ?? factionId;
}

function getFactionColor(state: StarSystemState, factionId: string): string {
  return state.factions.find((faction) => faction.id === factionId)?.color ?? "#ffffff";
}

function getBattleRecencyRank(state: BattleRecord["battleState"]): number {
  switch (state) {
    case "forming":
      return 5;
    case "active":
      return 4;
    case "retreating":
      return 3;
    case "resolved":
      return 2;
    default:
      return 1;
  }
}

function getDoctrineStandoff(doctrine: FleetDoctrine): number {
  switch (doctrine) {
    case "siege":
      return 0.28;
    case "carrier":
      return 0.34;
    case "interceptor":
      return 0.12;
    case "raider":
      return 0.16;
    default:
      return 0.2;
  }
}

function getDoctrineLaneBias(doctrine: FleetDoctrine): number {
  switch (doctrine) {
    case "raider":
      return 1.35;
    case "interceptor":
      return 1.1;
    case "siege":
      return 0.65;
    default:
      return 0.9;
  }
}

function getDoctrineShipCount(
  doctrine: FleetDoctrine,
  strength: number,
  groupCount: number,
): number {
  const base = Math.max(4, Math.round(strength / Math.max(groupCount * 4, 1)));

  switch (doctrine) {
    case "interceptor":
      return base + 4;
    case "raider":
      return base + 2;
    case "carrier":
      return Math.max(5, base - 1);
    case "siege":
      return Math.max(4, base - 2);
    default:
      return base;
  }
}

function getDoctrineShipStyle(
  doctrine: FleetDoctrine,
): BattleShipGroupPayload["shipStyle"] {
  switch (doctrine) {
    case "interceptor":
      return "dart";
    case "raider":
      return "spike";
    case "carrier":
      return "carrier";
    case "siege":
      return "bulwark";
    default:
      return "line";
  }
}

function getDoctrineFormation(
  doctrine: FleetDoctrine,
): BattleShipGroupPayload["formation"] {
  switch (doctrine) {
    case "raider":
      return "swarm";
    case "interceptor":
      return "wedge";
    case "carrier":
      return "screen";
    default:
      return "line";
  }
}

function getDoctrineWeaponStyle(
  doctrine: FleetDoctrine,
): BattleShipGroupPayload["weaponStyle"] {
  switch (doctrine) {
    case "siege":
      return "beam";
    case "interceptor":
      return "pulse";
    case "raider":
      return "slug";
    case "carrier":
      return "pulse";
    default:
      return "slug";
  }
}

function getDoctrineFireRate(doctrine: FleetDoctrine): number {
  switch (doctrine) {
    case "interceptor":
      return 1.4;
    case "raider":
      return 1.25;
    case "carrier":
      return 0.95;
    case "siege":
      return 0.72;
    default:
      return 1;
  }
}

function getDoctrineAggression(doctrine: FleetDoctrine): number {
  switch (doctrine) {
    case "interceptor":
      return 0.74;
    case "raider":
      return 0.78;
    case "carrier":
      return 0.34;
    case "siege":
      return 0.42;
    default:
      return 0.56;
  }
}

function hashToIndex(id: string, length: number): number {
  if (length === 0) {
    return 0;
  }

  let hash = 0;

  for (let index = 0; index < id.length; index += 1) {
    hash = (hash * 33 + id.charCodeAt(index)) >>> 0;
  }

  return hash % length;
}
