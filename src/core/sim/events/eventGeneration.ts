import { averageIdeologyDistance } from "../../shared/ideology";
import type { HistoryEvent, HistorySeverity } from "../../history/historyTypes";
import type {
  ColonyModifierEffects,
  ColonyRecord,
  DiplomacyRelationRecord,
  StarSystemState,
} from "../../gen/systemTypes";
import { describePowerRelevantCause } from "../powers/godPowerSystem";
import { createColonyModifierEffects } from "../powers/modifierSystem";

interface EventInput {
  cooldownKey: string;
  cooldownHours: number;
  title: string;
  detail: string;
  severity: HistorySeverity;
  tags: string[];
  locationEntityId?: string;
  locationName?: string;
  involvedFactionIds?: string[];
  cause?: string;
  consequences?: HistoryEvent["consequences"];
}

export function generateSimulationEvents(state: StarSystemState): void {
  for (const colony of state.colonies) {
    maybeGenerateColonyEvents(state, colony);
  }

  for (const relation of state.diplomacy) {
    maybeGenerateDiplomacyEvents(state, relation);
  }

  state.history.sort((left, right) => right.timeHours - left.timeHours);
  state.history = state.history.slice(0, 160);
}

function maybeGenerateColonyEvents(state: StarSystemState, colony: ColonyRecord): void {
  const ownerFactionIds = [colony.ownerFactionId];
  const powerCause = describePowerRelevantCause(colony);
  const ideologyMismatch = averageIdeologyDistance(
    colony.ideologyProfile,
    state.factions.find((faction) => faction.id === colony.ownerFactionId)?.ideologyProfile ??
      colony.ideologyProfile,
  );

  if (colony.biosupportPressure > 0.28) {
    emitEvent(state, {
      cooldownKey: `food-shortage::${colony.id}`,
      cooldownHours: 72,
      title: `${colony.name} Food Shortage`,
      detail: `${colony.name} is slipping into biosupport strain as demand outpaces local buffers.`,
      severity: colony.biosupportPressure > 0.5 ? "major" : "warning",
      tags: ["food", "shortage", "colony"],
      locationEntityId: colony.locationEntityId,
      locationName: colony.name,
      involvedFactionIds: ownerFactionIds,
      cause: appendPowerCause("Food balance fell below sustainable colony demand.", powerCause),
      consequences: [{ key: "biosupportPressure", amount: colony.biosupportPressure }],
    });
  }

  if (colony.energyBalance < -1.15) {
    emitEvent(state, {
      cooldownKey: `power-shortage::${colony.id}`,
      cooldownHours: 72,
      title: `${colony.name} Power Shortage`,
      detail: `${colony.name} is cycling emergency loads after energy demand outran local generation.`,
      severity: colony.energyBalance < -2 ? "major" : "warning",
      tags: ["energy", "shortage", "colony"],
      locationEntityId: colony.locationEntityId,
      locationName: colony.name,
      involvedFactionIds: ownerFactionIds,
      cause: appendPowerCause("Energy balance went negative for too long.", powerCause),
      consequences: [{ key: "energyBalance", amount: colony.energyBalance }],
    });
  }

  if (colony.blockadePressure > 0.22) {
    emitEvent(state, {
      cooldownKey: `blockade-pressure::${colony.id}`,
      cooldownHours: 72,
      title: `${colony.name} Blockade Squeeze`,
      detail: `${colony.name} is feeling convoy interdiction as ships queue, reroute, or simply never arrive.`,
      severity: colony.blockadePressure > 0.42 ? "major" : "warning",
      tags: ["blockade", "trade", "colony"],
      locationEntityId: colony.locationEntityId,
      locationName: colony.name,
      involvedFactionIds: ownerFactionIds,
      cause: appendPowerCause(
        "Hostile fleets are suppressing throughput into local docks and orbital approaches.",
        powerCause,
      ),
      consequences: [{ key: "blockadePressure", amount: colony.blockadePressure }],
    });
  }

  if (
    colony.researchOutput > 9 &&
    colony.prosperity > 0.56 &&
    colony.unrest < 0.36 &&
    colony.specialization !== "industrial"
  ) {
    if (
      emitEvent(state, {
        cooldownKey: `research-boom::${colony.id}`,
        cooldownHours: 144,
        title: `${colony.name} Research Boom`,
        detail: `${colony.name} is converting calm conditions and strong labs into a surge of discovery.`,
        severity: "info",
        tags: ["research", "boom", "colony"],
        locationEntityId: colony.locationEntityId,
        locationName: colony.name,
        involvedFactionIds: ownerFactionIds,
        cause: "High research throughput met stable supply and low unrest.",
        consequences: [{ key: "researchOutput", amount: colony.researchOutput }],
      })
    ) {
      upsertModifier(colony, {
        id: "research-boom",
        label: "Research Boom",
        reason: "Local labs are feeding a temporary cycle of breakthrough optimism.",
        remainingHours: 72,
        effects: createColonyModifierEffects({
          stability: 0.03,
          unrest: -0.02,
          prosperity: 0.03,
          migration: -0.01,
          industry: 0,
          research: 0.45,
          supply: 0.02,
          loyalty: 0.04,
        }),
      });
    }
  }

  if (colony.unrest > 0.48 && getLowestClassHappiness(colony, ["laborers", "underclass"]) < 0.44) {
    if (
      emitEvent(state, {
        cooldownKey: `labor-strike::${colony.id}`,
        cooldownHours: 96,
        title: `${colony.name} Labor Strike`,
        detail: `${colony.name} is seeing coordinated work stoppages after prolonged civic strain.`,
        severity: "warning",
        tags: ["labor", "unrest", "colony"],
        locationEntityId: colony.locationEntityId,
        locationName: colony.name,
        involvedFactionIds: ownerFactionIds,
        cause: "Low labor happiness collided with rising unrest.",
        consequences: [{ key: "unrest", amount: colony.unrest }],
      })
    ) {
      upsertModifier(colony, {
        id: "labor-strike",
        label: "Labor Strike",
        reason: "Dock crews and maintenance workers are slowing production.",
        remainingHours: 48,
        effects: createColonyModifierEffects({
          stability: -0.05,
          unrest: 0.08,
          prosperity: -0.03,
          migration: 0.04,
          industry: -0.5,
          research: 0,
          supply: -0.04,
          loyalty: -0.04,
        }),
      });
    }
  }

  if (colony.unrest > 0.62) {
    emitEvent(state, {
      cooldownKey: `unrest-surge::${colony.id}`,
      cooldownHours: 72,
      title: `${colony.name} Unrest Surge`,
      detail: `${colony.name} is tipping into open unrest as daily pressures overwhelm confidence.`,
      severity: colony.unrest > 0.78 ? "major" : "warning",
      tags: ["unrest", "instability", "colony"],
      locationEntityId: colony.locationEntityId,
      locationName: colony.name,
      involvedFactionIds: ownerFactionIds,
      cause: "Shortages, mistrust, and migration pressure converged.",
      consequences: [{ key: "stability", amount: colony.stability }],
    });
  }

  if (colony.migrationPressure > 0.58) {
    if (
      emitEvent(state, {
        cooldownKey: `migration-wave::${colony.id}`,
        cooldownHours: 120,
        title: `${colony.name} Migration Wave`,
        detail: `${colony.name} is shedding residents toward calmer or better-supplied habitats.`,
        severity: colony.migrationPressure > 0.72 ? "major" : "warning",
        tags: ["migration", "population", "colony"],
        locationEntityId: colony.locationEntityId,
        locationName: colony.name,
        involvedFactionIds: ownerFactionIds,
        cause: "Migration pressure crossed the local tolerance threshold.",
        consequences: [{ key: "migrationPressure", amount: colony.migrationPressure }],
      })
    ) {
      upsertModifier(colony, {
        id: "migration-wave",
        label: "Migration Wave",
        reason: "Outbound traffic is reshaping the local workforce mix.",
        remainingHours: 72,
        effects: createColonyModifierEffects({
          stability: -0.03,
          unrest: 0.02,
          prosperity: -0.02,
          migration: 0.12,
          industry: -0.08,
          research: -0.04,
          supply: -0.02,
          loyalty: -0.03,
        }),
      });
    }
  }

  if (colony.averageLoyalty < 0.46) {
    emitEvent(state, {
      cooldownKey: `loyalty-crisis::${colony.id}`,
      cooldownHours: 120,
      title: `${colony.name} Loyalty Crisis`,
      detail: `${colony.name} is no longer trusting its distant leadership to solve local problems.`,
      severity: colony.averageLoyalty < 0.36 ? "major" : "warning",
      tags: ["loyalty", "politics", "colony"],
      locationEntityId: colony.locationEntityId,
      locationName: colony.name,
      involvedFactionIds: ownerFactionIds,
      cause: "Loyalty dropped under local hardship and ideological drift.",
      consequences: [{ key: "averageLoyalty", amount: colony.averageLoyalty }],
    });
  }

  if (colony.specialization === "trade" && colony.prosperity > 0.68 && colony.supplyHealth > 0.66) {
    if (
      emitEvent(state, {
        cooldownKey: `trade-windfall::${colony.id}`,
        cooldownHours: 144,
        title: `${colony.name} Trade Windfall`,
        detail: `${colony.name} is riding a burst of cargo efficiency and merchant confidence.`,
        severity: "info",
        tags: ["trade", "prosperity", "colony"],
        locationEntityId: colony.locationEntityId,
        locationName: colony.name,
        involvedFactionIds: ownerFactionIds,
        cause: "Trade throughput and local confidence rose together.",
        consequences: [{ key: "prosperity", amount: colony.prosperity }],
      })
    ) {
      upsertModifier(colony, {
        id: "trade-windfall",
        label: "Trade Windfall",
        reason: "Profitable commerce is easing shortages and raising confidence.",
        remainingHours: 96,
        effects: createColonyModifierEffects({
          stability: 0.04,
          unrest: -0.03,
          prosperity: 0.05,
          migration: -0.03,
          industry: 0.12,
          research: 0.08,
          supply: 0.05,
          loyalty: 0.03,
        }),
      });
    }
  }

  if ((colony.biosupportPressure > 0.22 || colony.unrest > 0.46) && getClassShare(colony, "underclass") > 0.12) {
    if (
      emitEvent(state, {
        cooldownKey: `black-market::${colony.id}`,
        cooldownHours: 168,
        title: `${colony.name} Black Market Growth`,
        detail: `${colony.name} is seeing informal supply chains outcompete official distribution.`,
        severity: "warning",
        tags: ["black-market", "shortage", "colony"],
        locationEntityId: colony.locationEntityId,
        locationName: colony.name,
        involvedFactionIds: ownerFactionIds,
        cause: "Residents are routing around official shortages and rigid controls.",
        consequences: [{ key: "supplyHealth", amount: colony.supplyHealth }],
      })
    ) {
      upsertModifier(colony, {
        id: "black-market",
        label: "Black Market Growth",
        reason: "Unofficial brokers are stabilizing supplies while corroding civic trust.",
        remainingHours: 120,
        effects: createColonyModifierEffects({
          stability: -0.04,
          unrest: 0.04,
          prosperity: 0.02,
          migration: 0,
          industry: 0.06,
          research: 0,
          supply: 0.04,
          loyalty: -0.05,
        }),
      });
    }
  }

  if (ideologyMismatch > 0.36 && colony.averageLoyalty < 0.5 && colony.unrest > 0.42) {
    emitEvent(state, {
      cooldownKey: `separatist-whispers::${colony.id}`,
      cooldownHours: 168,
      title: `${colony.name} Separatist Whisper Campaign`,
      detail: `${colony.name} is circulating quiet arguments for greater autonomy from its parent faction.`,
      severity: "warning",
      tags: ["separatism", "ideology", "colony"],
      locationEntityId: colony.locationEntityId,
      locationName: colony.name,
      involvedFactionIds: ownerFactionIds,
      cause: "Local ideology and faction doctrine are drifting apart under pressure.",
      consequences: [{ key: "ideologyMismatch", amount: ideologyMismatch }],
    });
  }

  if (colony.specialization === "research" && colony.researchOutput > 12 && colony.prosperity > 0.62) {
    if (
      emitEvent(state, {
        cooldownKey: `scientific-renaissance::${colony.id}`,
        cooldownHours: 192,
        title: `${colony.name} Scientific Renaissance`,
        detail: `${colony.name} has become the system's brightest laboratory for a brief but vivid stretch.`,
        severity: "major",
        tags: ["science", "renaissance", "colony"],
        locationEntityId: colony.locationEntityId,
        locationName: colony.name,
        involvedFactionIds: ownerFactionIds,
        cause: "Research specialization, supply health, and civic calm aligned unusually well.",
        consequences: [{ key: "researchOutput", amount: colony.researchOutput }],
      })
    ) {
      upsertModifier(colony, {
        id: "scientific-renaissance",
        label: "Scientific Renaissance",
        reason: "Researchers are attracting talent and political favor from across the system.",
        remainingHours: 144,
        effects: createColonyModifierEffects({
          stability: 0.05,
          unrest: -0.02,
          prosperity: 0.04,
          migration: -0.03,
          industry: 0.04,
          research: 0.6,
          supply: 0.03,
          loyalty: 0.05,
        }),
      });
    }
  }
}

function maybeGenerateDiplomacyEvents(
  state: StarSystemState,
  relation: DiplomacyRelationRecord,
): void {
  if (relation.conflictState === "standoff") {
    emitEvent(state, {
      cooldownKey: `standoff::${relation.id}`,
      cooldownHours: 168,
      title: "Standoff Hardens Across the System",
      detail: "Fleet postures and convoy inspections are replacing routine diplomacy in the inner lanes.",
      severity: "warning",
      tags: ["diplomacy", "standoff", "fleets"],
      involvedFactionIds: [relation.factionAId, relation.factionBId],
      cause: "Incident pressure and distrust crossed the threshold for a live military standoff.",
      consequences: [{ key: "tension", amount: relation.tension }],
    });
  }

  if (relation.tension > 0.62 && relation.relationScore < -18) {
    emitEvent(state, {
      cooldownKey: `diplomatic-incident::${relation.id}`,
      cooldownHours: 144,
      title: "Diplomatic Incident in the Inner Lanes",
      detail: "Routine coordination between the two factions has broken down into accusation and posturing.",
      severity: relation.tension > 0.78 ? "major" : "warning",
      tags: ["diplomacy", "incident", "factions"],
      involvedFactionIds: [relation.factionAId, relation.factionBId],
      cause: "High tension and poor relations turned a local dispute into a system-level incident.",
      consequences: [{ key: "relationScore", amount: relation.relationScore }],
    });
  }

  if (relation.blockadePressure > 0.22) {
    emitEvent(state, {
      cooldownKey: `blockade-lanes::${relation.id}`,
      cooldownHours: 120,
      title: "Blockade Pressure Hits the Trade Lanes",
      detail: "Civilian traffic is slowing as escort doctrines harden and hostile search patterns spread.",
      severity: relation.blockadePressure > 0.42 ? "major" : "warning",
      tags: ["blockade", "trade", "fleets"],
      involvedFactionIds: [relation.factionAId, relation.factionBId],
      cause: "Fleet interdiction is converting diplomatic tension into material convoy risk.",
      consequences: [{ key: "blockadePressure", amount: relation.blockadePressure }],
    });
  }

  if (relation.conflictState === "skirmish") {
    emitEvent(state, {
      cooldownKey: `skirmish-state::${relation.id}`,
      cooldownHours: 144,
      title: "Skirmishes Break the Political Ceiling",
      detail: `${
        relation.activeFronts.length > 0
          ? `${relation.activeFronts.join(", ")} have become hot enough for live exchanges of fire.`
          : "Local fleet commanders are now willing to settle disputes with force."
      }`,
      severity: "major",
      tags: ["conflict", "skirmish", "fleets"],
      involvedFactionIds: [relation.factionAId, relation.factionBId],
      cause: "Blockade pressure, incident escalation, and collapsing trust pushed both factions past restraint.",
      consequences: [{ key: "incidentLevel", amount: relation.incidentLevel }],
    });
  }

  if (relation.conflictState === "openConflict") {
    emitEvent(state, {
      cooldownKey: `open-conflict::${relation.id}`,
      cooldownHours: 240,
      title: "Open Conflict in Aurelion Reach",
      detail: "The system has crossed from coercive pressure into declared armed confrontation.",
      severity: "major",
      tags: ["war", "fleets", "factions"],
      involvedFactionIds: [relation.factionAId, relation.factionBId],
      cause: "Recent battles and sustained interdiction convinced both factions that peace had already failed.",
      consequences: [{ key: "relationScore", amount: relation.relationScore }],
    });
  }
}

function emitEvent(state: StarSystemState, input: EventInput): boolean {
  const lastTriggeredAt = state.eventCooldowns[input.cooldownKey];

  if (
    typeof lastTriggeredAt === "number" &&
    state.simulationTimeHours - lastTriggeredAt < input.cooldownHours
  ) {
    return false;
  }

  const event: HistoryEvent = {
    id: `event-${state.id}-${state.nextEventSequence}`,
    timeHours: state.simulationTimeHours,
    title: input.title,
    detail: input.detail,
    severity: input.severity,
    tags: input.tags,
    locationEntityId: input.locationEntityId,
    locationName: input.locationName,
    involvedFactionIds: input.involvedFactionIds ?? [],
    cause: input.cause,
    consequences: input.consequences,
    sourceType: "simulation",
  };

  state.nextEventSequence += 1;
  state.eventCooldowns[input.cooldownKey] = state.simulationTimeHours;
  state.history.unshift(event);
  return true;
}

function upsertModifier(
  colony: ColonyRecord,
  modifier: {
    id: string;
    label: string;
    reason: string;
    remainingHours: number;
    effects: ColonyModifierEffects;
  },
): void {
  const existing = colony.eventModifiers.find((entry) => entry.id === modifier.id);

  if (existing) {
    existing.remainingHours = Math.max(existing.remainingHours, modifier.remainingHours);
    existing.reason = modifier.reason;
    existing.effects = createColonyModifierEffects(modifier.effects);
    return;
  }

  colony.eventModifiers.push({
    ...modifier,
    sourceType: "event",
    sourceId: modifier.id,
    targetKind: "colony",
    targetId: colony.id,
    stackMode: "refresh",
    tags: ["event"],
    effects: createColonyModifierEffects(modifier.effects),
  });
}

function getLowestClassHappiness(
  colony: ColonyRecord,
  classTypes: Array<"laborers" | "underclass">,
): number {
  let lowest = 1;

  for (const classType of classTypes) {
    for (const group of colony.popGroups) {
      if (group.classType === classType) {
        lowest = Math.min(lowest, group.happiness);
      }
    }
  }

  return lowest;
}

function getClassShare(colony: ColonyRecord, classType: ColonyRecord["popGroups"][number]["classType"]): number {
  const totalPopulation = Math.max(colony.totalPopulation, 1);
  const classPopulation = colony.popGroups
    .filter((group) => group.classType === classType)
    .reduce((total, group) => total + group.size, 0);

  return classPopulation / totalPopulation;
}

function appendPowerCause(baseCause: string, powerCause: string | undefined): string {
  return powerCause ? `${baseCause} ${powerCause} is amplifying the crisis.` : baseCause;
}
