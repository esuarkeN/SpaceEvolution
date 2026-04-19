import {
  averageIdeologyDistance,
  driftIdeologyProfile,
} from "../../shared/ideology";
import { clamp, radians } from "../../shared/math";
import type {
  ColonyRecord,
  FleetRecord,
  GodPowerId,
  GodPowerTargetKind,
  StarSystemState,
} from "../../gen/systemTypes";
import { recalculateFactionSummaries } from "../stateHydration";
import { getGodPowerDefinition, listGodPowerDefinitions } from "./powerCatalog";
import {
  createColonyModifierEffects,
  createFleetModifierEffects,
  createSystemModifierEffects,
  upsertModifier,
} from "./modifierSystem";
import type {
  GodPowerApplicationInput,
  GodPowerApplicationResult,
  GodPowerPreviewResult,
} from "./powerTypes";
import type { CommandEffectPreview } from "../commands/commandTypes";

interface ResolvedTarget {
  targetId: string;
  targetKind: GodPowerTargetKind;
  label: string;
  body?: StarSystemState["bodies"][number];
  station?: StarSystemState["stations"][number];
  colony?: ColonyRecord;
  fleet?: FleetRecord;
  battle?: StarSystemState["battles"][number];
}

interface PowerApplicationContext {
  state: StarSystemState;
  target: ResolvedTarget;
}

interface PowerApplicationState {
  summary: string;
  detail: string;
  warnings: string[];
  modifierIds: string[];
  eventIds: string[];
  highlightEntityIds: string[];
  emphasis: GodPowerPreviewResult["emphasis"];
}

interface PowerTargetValidation {
  valid: boolean;
  summary: string;
  warnings: string[];
  expectedConsequences: string[];
  highlightEntityIds: string[];
  emphasis: GodPowerPreviewResult["emphasis"];
}

export function getGodPowerDefinitions() {
  return listGodPowerDefinitions();
}

export function previewGodPower(
  state: StarSystemState,
  input: GodPowerApplicationInput,
): GodPowerPreviewResult {
  const definition = getGodPowerDefinition(input.powerId);
  const target = resolveTarget(state, input.targetId, input.targetKind);
  const cooldownRemainingHours = getCooldownRemainingHours(state, input.powerId) ?? 0;
  const durationHours = getGodPowerDurationHours(input.powerId);

  if (!target) {
    return {
      powerId: input.powerId,
      powerName: definition.displayName,
      valid: false,
      targetId: input.targetId,
      targetKind: input.targetKind,
      summary: "That target does not exist in the current simulation snapshot.",
      detail: definition.description,
      warnings: ["Select a visible world, station, fleet, or star before applying a power."],
      expectedConsequences: [],
      expectedEffects: [],
      durationHours,
      cooldownRemainingHours,
      disabledReason: "Select a visible target.",
      highlightEntityIds: [],
      emphasis: inferPowerEmphasis(input.powerId),
    };
  }

  if (!definition.validTargetKinds.includes(input.targetKind)) {
    return {
      powerId: input.powerId,
      powerName: definition.displayName,
      valid: false,
      targetId: target.targetId,
      targetKind: target.targetKind,
      targetLabel: target.label,
      summary: `${definition.displayName} cannot be used on ${describeTargetKind(target.targetKind)} targets.`,
      detail: definition.description,
      warnings: [`Valid targets: ${definition.validTargetKinds.join(", ")}.`],
      expectedConsequences: [],
      expectedEffects: [],
      durationHours,
      cooldownRemainingHours,
      disabledReason: "The selected target type is incompatible.",
      highlightEntityIds: [target.targetId],
      emphasis: inferPowerEmphasis(input.powerId),
    };
  }

  const validation = validatePowerTarget(input.powerId, target);
  const disabledReason = !validation.valid
    ? validation.summary
    : cooldownRemainingHours > 0
      ? `Cooldown active for ${formatHours(cooldownRemainingHours)}.`
      : null;

  return {
    powerId: input.powerId,
    powerName: definition.displayName,
    valid: validation.valid && cooldownRemainingHours <= 0,
    targetId: target.targetId,
    targetKind: target.targetKind,
    targetLabel: target.label,
    summary: validation.summary,
    detail: validation.expectedConsequences.join(" "),
    warnings: [
      ...validation.warnings,
      ...(cooldownRemainingHours > 0
        ? [`Cooldown active for ${formatHours(cooldownRemainingHours)}.`]
        : []),
    ],
    expectedConsequences: validation.expectedConsequences,
    expectedEffects: validation.valid ? buildGodPowerExpectedEffects(input.powerId, target) : [],
    durationHours,
    cooldownRemainingHours,
    disabledReason,
    highlightEntityIds: validation.highlightEntityIds,
    emphasis: validation.emphasis,
  };
}

export function applyGodPower(
  state: StarSystemState,
  input: GodPowerApplicationInput,
): GodPowerApplicationResult {
  const preview = previewGodPower(state, input);

  if (!preview.valid) {
    return {
      ok: false,
      powerId: input.powerId,
      powerName: preview.powerName,
      targetId: input.targetId,
      targetKind: input.targetKind,
      targetLabel: preview.targetLabel,
      summary: preview.summary,
      detail: preview.expectedConsequences.join(" "),
      durationHours: preview.durationHours,
      warnings: preview.warnings,
      cooldownRemainingHours: preview.cooldownRemainingHours,
      appliedEffects: preview.expectedEffects,
      highlightEntityIds: preview.highlightEntityIds,
      modifierIds: [],
      eventIds: [],
      emphasis: preview.emphasis,
    };
  }

  const target = resolveTarget(state, input.targetId, input.targetKind);

  if (!target) {
    throw new Error("Validated power target disappeared before application.");
  }

  const definition = getGodPowerDefinition(input.powerId);
  const context: PowerApplicationContext = {
    state,
    target,
  };

  let application: PowerApplicationState;

  switch (input.powerId) {
    case "alterOrbit":
      application = applyAlterOrbit(context);
      break;
    case "solarFlare":
      application = applySolarFlare(context);
      break;
    case "oreBloom":
      application = applyOreBloom(context);
      break;
    case "inciteRevolt":
      application = applyInciteRevolt(context);
      break;
    case "inspireResearch":
      application = applyInspireResearch(context);
      break;
    case "sensorBlessing":
      application = applySensorBlessing(context);
      break;
    default:
      throw new Error(`Unsupported god power: ${input.powerId}`);
  }

  state.powerCooldowns[input.powerId] = state.simulationTimeHours;
  recalculateFactionSummaries(state);

  return {
    ok: true,
    powerId: input.powerId,
    powerName: definition.displayName,
    targetId: target.targetId,
    targetKind: target.targetKind,
    targetLabel: target.label,
    summary: application.summary,
    detail: application.detail,
    durationHours: preview.durationHours,
    cooldownRemainingHours: definition.cooldownHours,
    appliedEffects: buildGodPowerExpectedEffects(input.powerId, target),
    warnings: application.warnings,
    highlightEntityIds: application.highlightEntityIds,
    modifierIds: application.modifierIds,
    eventIds: application.eventIds,
    emphasis: application.emphasis,
  };
}

function getGodPowerDurationHours(powerId: GodPowerId): number {
  switch (powerId) {
    case "alterOrbit":
      return 96;
    case "solarFlare":
      return 72;
    case "oreBloom":
      return 144;
    case "inciteRevolt":
      return 96;
    case "inspireResearch":
      return 120;
    case "sensorBlessing":
      return 72;
  }
}

function buildGodPowerExpectedEffects(
  powerId: GodPowerId,
  target: ResolvedTarget,
): CommandEffectPreview[] {
  switch (powerId) {
    case "alterOrbit":
      return [
        { label: "Orbital distance", value: "+3.5%", tone: "mixed" },
        { label: "Eccentricity", value: "+3.5 pts", tone: "mixed" },
        ...(target.colony
          ? [
              { label: "Stability", value: "-4%", tone: "negative" } satisfies CommandEffectPreview,
              { label: "Unrest", value: "+6%", tone: "negative" } satisfies CommandEffectPreview,
            ]
          : []),
      ];
    case "solarFlare":
      return [
        { label: "Solar disruption", value: "+42%", tone: "negative" },
        { label: "Trade throughput", value: "-12%", tone: "negative" },
        { label: "Fleet readiness", value: "-5%", tone: "negative" },
      ];
    case "oreBloom":
      return [
        { label: "Industry", value: "+72%", tone: "positive" },
        { label: "Prosperity now", value: "+5%", tone: "positive" },
        { label: "Rivalry pressure", value: "+4%", tone: "mixed" },
      ];
    case "inciteRevolt":
      return [
        { label: "Unrest now", value: "+14%+", tone: "negative" },
        { label: "Loyalty", value: "-12%+", tone: "negative" },
        { label: "Stability", value: "-10%+", tone: "negative" },
      ];
    case "inspireResearch":
      return [
        { label: "Research", value: "+82%", tone: "positive" },
        { label: "Stability now", value: "+4%", tone: "positive" },
        { label: "Unrest now", value: "-3%", tone: "positive" },
      ];
    case "sensorBlessing":
      return [
        { label: "Sensor strength", value: "+28%", tone: "positive" },
        { label: "Combat", value: "+8%", tone: "positive" },
        { label: "Readiness", value: "+8%", tone: "positive" },
      ];
  }
}

function validatePowerTarget(
  powerId: GodPowerId,
  target: ResolvedTarget,
): PowerTargetValidation {
  switch (powerId) {
    case "alterOrbit":
      return {
        valid: Boolean(target.body?.orbit),
        summary: target.body?.orbit
          ? `${target.body.name} will shift onto a slightly harsher orbit, changing solar exposure and transfer timing.`
          : "This target does not have an adjustable orbit in the current model.",
        warnings:
          target.colony
            ? ["Any residents here will feel the political shock of sudden orbital change."]
            : [],
        expectedConsequences: [
          "Solar flux and orbital travel geometry will change immediately.",
          ...(target.colony
            ? ["Nearby civic pressure will rise while the colony adapts to the new path."]
            : []),
        ],
        highlightEntityIds: [target.targetId],
        emphasis: "orbit",
      };
    case "solarFlare":
      return {
        valid: target.body?.kind === "star",
        summary:
          target.body?.kind === "star"
            ? `${target.body.name} will erupt into a flare cycle that punishes solar infrastructure and unsettles fleets.`
            : "Solar Flare must target the local star.",
        warnings:
          target.body?.kind === "star"
            ? ["Solar collectors and exposed stations will suffer the sharpest disruption."]
            : [],
        expectedConsequences: [
          "Energy production will dip across the system for a time.",
          "Trade stability and fleet readiness will briefly worsen.",
        ],
        highlightEntityIds: [target.targetId],
        emphasis: "star",
      };
    case "oreBloom": {
      const colony = resolveEconomicColony(target);
      return {
        valid: Boolean(colony),
        summary: colony
          ? `${colony.name} will enjoy a temporary extraction windfall that boosts industry and prosperity.`
          : "Ore Bloom needs an inhabited mining-relevant world or station colony.",
        warnings:
          colony
            ? ["Resource surges often attract political envy and harder bargaining."]
            : [],
        expectedConsequences: [
          "Industrial output and local confidence will rise.",
          "The windfall may sharpen rivalry if one faction pulls too far ahead.",
        ],
        highlightEntityIds: [target.targetId],
        emphasis: "resource",
      };
    }
    case "inciteRevolt": {
      const colony = resolveColonyTarget(target);
      return {
        valid: Boolean(colony),
        summary: colony
          ? `${colony.name} will slide toward unrest, lower loyalty, and sharper separatist pressure.`
          : "Incite Revolt requires a colony-bearing world or station.",
        warnings:
          colony && colony.unrest > 0.48
            ? ["This colony is already unstable. Agitation here could cascade quickly."]
            : [],
        expectedConsequences: [
          "Unrest and migration pressure will rise.",
          "Loyalty and stability will suffer, especially on already strained worlds.",
        ],
        highlightEntityIds: [target.targetId],
        emphasis: "warning",
      };
    }
    case "inspireResearch": {
      const colony = resolveColonyTarget(target);
      return {
        valid: Boolean(colony),
        summary: colony
          ? `${colony.name} will gain a temporary research surge and drift slightly toward technocratic thinking.`
          : "Inspire Research requires a colony-bearing world or station.",
        warnings:
          colony && colony.specialization !== "research"
            ? ["The blessing will still work, but research-specialized colonies make the best use of it."]
            : [],
        expectedConsequences: [
          "Research output and prosperity will improve.",
          "A calmer scientific mood can spill into future renaissance events.",
        ],
        highlightEntityIds: [target.targetId],
        emphasis: "research",
      };
    }
    case "sensorBlessing":
      return {
        valid: Boolean(target.fleet),
        summary: target.fleet
          ? `${target.fleet.name} will gain sharper sensors, tighter escorts, and clearer tactical coordination.`
          : "Sensor Blessing requires a fleet target.",
        warnings:
          target.fleet?.mode === "transit"
            ? ["Transit fleets still benefit, but the effect matters most during blockades and engagements."]
            : [],
        expectedConsequences: [
          "Fleet sensing, coordination, and combat performance will temporarily improve.",
          "Blockades become easier to spot or harder to sustain against that fleet.",
        ],
        highlightEntityIds: [target.targetId],
        emphasis: "sensor",
      };
    default:
      throw new Error(`Unhandled power preview: ${powerId}`);
  }
}

function applyAlterOrbit(context: PowerApplicationContext): PowerApplicationState {
  const { state, target } = context;
  const body = target.body;

  if (!body?.orbit) {
    throw new Error("Alter Orbit requires an orbit-bearing celestial body.");
  }

  const priorSemiMajor = body.orbit.semiMajorAxis;
  const priorEccentricity = body.orbit.eccentricity;
  const nextSemiMajor = clamp(priorSemiMajor * 1.035, priorSemiMajor + 0.01, priorSemiMajor * 1.09);
  const nextEccentricity = clamp(priorEccentricity + 0.035, 0.01, 0.28);

  body.orbit = {
    ...body.orbit,
    semiMajorAxis: nextSemiMajor,
    eccentricity: nextEccentricity,
    inclination: clamp(body.orbit.inclination + radians(1.35), -Math.PI / 2, Math.PI / 2),
    orbitalPeriodDays:
      body.orbit.orbitalPeriodDays * Math.pow(nextSemiMajor / Math.max(priorSemiMajor, 0.01), 1.5),
  };

  const modifierIds: string[] = [];

  if (target.colony) {
    const modifierId = `power:alter-orbit:${target.colony.id}`;
    modifierIds.push(modifierId);
    upsertModifier(target.colony.eventModifiers, {
      id: modifierId,
      label: "Orbital Adjustment Shock",
      reason: "Residents are adapting to a sudden shift in seasons, convoy timing, and sky culture.",
      sourceType: "power",
      sourceId: "alterOrbit",
      remainingHours: 96,
      targetKind: "colony",
      targetId: target.colony.id,
      stackMode: "refresh",
      tags: ["power", "orbit", "shock"],
      effects: createColonyModifierEffects({
        stability: -0.04,
        unrest: 0.06,
        migration: 0.05,
        supply: -0.03,
      }),
    });
    target.colony.unrest = clamp(target.colony.unrest + 0.06, 0, 1);
    target.colony.stability = clamp(target.colony.stability - 0.04, 0, 1);
  }

  const eventId = emitPowerEvent(state, {
    powerId: "alterOrbit",
    title: `${body.name} Orbit Altered`,
    detail: `${body.name} has been nudged into a harsher orbital path, promising slower logistics and a different solar rhythm.`,
    locationEntityId: body.id,
    locationName: body.name,
    involvedFactionIds: target.colony ? [target.colony.ownerFactionId] : [],
    cause: `Semi-major axis shifted from ${priorSemiMajor.toFixed(2)} AU to ${nextSemiMajor.toFixed(2)} AU while eccentricity rose to ${nextEccentricity.toFixed(3)}.`,
    consequences: [
      { key: "semiMajorAxis", amount: nextSemiMajor - priorSemiMajor },
      { key: "eccentricity", amount: nextEccentricity - priorEccentricity },
    ],
  });

  return {
    summary: `${body.name} now follows a sharper orbit.`,
    detail:
      target.colony
        ? `${target.colony.name} will feel the orbital shock through solar exposure, timing, and civic anxiety.`
        : "Transfer timing and solar exposure will shift on subsequent ticks.",
    warnings: [],
    modifierIds,
    eventIds: [eventId],
    highlightEntityIds: [body.id],
    emphasis: "orbit",
  };
}

function applySolarFlare(context: PowerApplicationContext): PowerApplicationState {
  const { state, target } = context;
  const star = target.body;

  if (!star || star.kind !== "star") {
    throw new Error("Solar Flare requires the system star.");
  }

  const modifierId = `power:solar-flare:${state.id}`;
  upsertModifier(state.systemModifiers, {
    id: modifierId,
    label: "Solar Flare",
    reason: "A violent flare cycle is forcing exposed infrastructure into survival mode.",
    sourceType: "power",
    sourceId: "solarFlare",
    remainingHours: 72,
    targetKind: "system",
    targetId: state.id,
    stackMode: "refresh",
    tags: ["power", "star", "flare"],
    effects: createSystemModifierEffects({
      solarDisruption: 0.42,
      tradeThroughput: -0.12,
      fleetReadiness: -0.05,
      fleetSensor: -0.08,
      battlePower: -0.06,
      colonyUnrest: 0.05,
      colonySupply: -0.04,
    }),
  });

  for (const station of state.stations) {
    const exposure = estimateExposureToStar(state, station.id);
    const solarBias = 1 + station.modules.filter((module) => module.type === "solarArray").length * 0.16;
    const disruption = clamp(0.06 + exposure * 0.18 * solarBias, 0.04, 0.24);
    station.stores.energy = Math.max(0, station.stores.energy * (1 - disruption));
  }

  const eventId = emitPowerEvent(state, {
    powerId: "solarFlare",
    title: `Solar Flare Scorches ${star.name}`,
    detail: `${star.name} has erupted into a flare cycle that is battering collectors, routing fleets around glare, and destabilizing local confidence.`,
    locationEntityId: star.id,
    locationName: star.name,
    involvedFactionIds: state.factions.map((faction) => faction.id),
    cause: "A godlike intervention forced the star into a temporary high-radiation cycle.",
    consequences: [
      { key: "solarDisruption", amount: 0.42 },
      { key: "tradeThroughput", amount: -0.12 },
    ],
  });

  return {
    summary: `${star.name} is now flaring violently.`,
    detail: "Solar-heavy infrastructure will struggle until the flare cycle decays.",
    warnings: ["Close-star stations are likely to show the pain first."],
    modifierIds: [modifierId],
    eventIds: [eventId],
    highlightEntityIds: [star.id, ...state.stations.map((station) => station.id)],
    emphasis: "star",
  };
}

function applyOreBloom(context: PowerApplicationContext): PowerApplicationState {
  const { state, target } = context;
  const colony = resolveEconomicColony(target);

  if (!colony) {
    throw new Error("Ore Bloom requires a colony-bearing extraction target.");
  }

  const modifierId = `power:ore-bloom:${colony.id}`;
  upsertModifier(colony.eventModifiers, {
    id: modifierId,
    label: "Ore Bloom",
    reason: "Fresh seams and rich fracture lines are feeding a brief extraction frenzy.",
    sourceType: "power",
    sourceId: "oreBloom",
    remainingHours: 144,
    targetKind: "colony",
    targetId: colony.id,
    stackMode: "refresh",
    tags: ["power", "resource", "ore"],
    effects: createColonyModifierEffects({
      prosperity: 0.06,
      industry: 0.72,
      supply: 0.05,
      research: 0.08,
      unrest: 0.02,
    }),
  });
  colony.prosperity = clamp(colony.prosperity + 0.05, 0, 1);

  if (target.station) {
    target.station.stores.metals = clamp(
      target.station.stores.metals + 24,
      0,
      target.station.capacities.metals,
    );
    target.station.stores.rareMaterials = clamp(
      target.station.stores.rareMaterials + 16,
      0,
      target.station.capacities.rareMaterials,
    );
    target.station.stores.components = clamp(
      target.station.stores.components + 10,
      0,
      target.station.capacities.components,
    );
  }

  for (const relation of state.diplomacy) {
    if (
      relation.factionAId === colony.ownerFactionId ||
      relation.factionBId === colony.ownerFactionId
    ) {
      relation.tension = clamp(relation.tension + 0.03, 0, 1);
      relation.rivalry = clamp(relation.rivalry + 0.04, 0, 1);
      relation.relationScore = clamp(relation.relationScore - 3, -100, 100);
    }
  }

  const locationName = target.station?.name ?? target.body?.name ?? colony.name;
  const eventId = emitPowerEvent(state, {
    powerId: "oreBloom",
    title: `Ore Bloom Discovered at ${locationName}`,
    detail: `${locationName} is suddenly awash in exploitable mineral wealth, raising output and attracting hungry strategic interest.`,
    locationEntityId: target.targetId,
    locationName,
    involvedFactionIds: [colony.ownerFactionId],
    cause: "Deep seams cracked open under direct intervention and made extraction immediately profitable.",
    consequences: [
      { key: "prosperity", amount: colony.prosperity },
      { key: "industry", amount: 0.72 },
    ],
  });

  return {
    summary: `${locationName} is in the grip of a resource windfall.`,
    detail: `${colony.name} will surge industrially for a while, but rivals are likely to notice.`,
    warnings: ["Windfalls often sharpen diplomatic rivalry rather than calming it."],
    modifierIds: [modifierId],
    eventIds: [eventId],
    highlightEntityIds: [target.targetId],
    emphasis: "resource",
  };
}

function applyInciteRevolt(context: PowerApplicationContext): PowerApplicationState {
  const { state, target } = context;
  const colony = resolveColonyTarget(target);

  if (!colony) {
    throw new Error("Incite Revolt requires a colony target.");
  }

  const instabilityFactor = 1 + colony.unrest * 0.45 + (1 - colony.averageLoyalty) * 0.35;
  const modifierId = `power:incite-revolt:${colony.id}`;
  upsertModifier(colony.eventModifiers, {
    id: modifierId,
    label: "Revolt Agitation",
    reason: "Rumor, sabotage, and whispered propaganda are making order feel brittle.",
    sourceType: "power",
    sourceId: "inciteRevolt",
    remainingHours: 96,
    targetKind: "colony",
    targetId: colony.id,
    stackMode: "refresh",
    tags: ["power", "revolt", "unrest"],
    effects: createColonyModifierEffects({
      stability: -0.08 * instabilityFactor,
      unrest: 0.16 * instabilityFactor,
      migration: 0.09 * instabilityFactor,
      industry: -0.16,
      supply: -0.05,
      loyalty: -0.12 * instabilityFactor,
      ideologyOrder: 0.0008,
      ideologyMilitarism: 0.001,
    }),
  });
  colony.unrest = clamp(colony.unrest + 0.14 * instabilityFactor, 0, 1);
  colony.stability = clamp(colony.stability - 0.1 * instabilityFactor, 0, 1);
  colony.averageLoyalty = clamp(colony.averageLoyalty - 0.12 * instabilityFactor, 0, 1);
  colony.migrationPressure = clamp(colony.migrationPressure + 0.08 * instabilityFactor, 0, 1);

  for (const popGroup of colony.popGroups) {
    popGroup.loyalty = clamp(popGroup.loyalty - 0.06 * instabilityFactor, 0, 1);
    popGroup.happiness = clamp(popGroup.happiness - 0.04 * instabilityFactor, 0, 1);
  }

  for (const relation of state.diplomacy) {
    if (
      relation.factionAId === colony.ownerFactionId ||
      relation.factionBId === colony.ownerFactionId
    ) {
      relation.incidentLevel = clamp(relation.incidentLevel + 0.07, 0, 1);
      relation.tension = clamp(relation.tension + 0.04, 0, 1);
    }
  }

  const eventId = emitPowerEvent(state, {
    powerId: "inciteRevolt",
    title: `Revolt Agitation Spreads Through ${colony.name}`,
    detail: `${colony.name} is filling with sabotage rumors, strikes, and dangerous new talk of autonomy.`,
    locationEntityId: colony.locationEntityId,
    locationName: colony.name,
    involvedFactionIds: [colony.ownerFactionId],
    cause: "A direct intervention amplified distrust inside an already living society.",
    consequences: [
      { key: "unrest", amount: colony.unrest },
      { key: "averageLoyalty", amount: colony.averageLoyalty },
    ],
  });

  return {
    summary: `${colony.name} is spiraling toward revolt.`,
    detail: "The colony's future events will now lean much harder toward strikes, loyalty crises, and separatist pressure.",
    warnings:
      colony.unrest > 0.65
        ? ["This colony is close to open breakdown already."]
        : [],
    modifierIds: [modifierId],
    eventIds: [eventId],
    highlightEntityIds: [colony.locationEntityId],
    emphasis: "warning",
  };
}

function applyInspireResearch(context: PowerApplicationContext): PowerApplicationState {
  const { state, target } = context;
  const colony = resolveColonyTarget(target);

  if (!colony) {
    throw new Error("Inspire Research requires a colony target.");
  }

  const modifierId = `power:inspire-research:${colony.id}`;
  upsertModifier(colony.eventModifiers, {
    id: modifierId,
    label: "Inspired Research",
    reason: "A brilliant cycle of curiosity and confidence is running through the labs.",
    sourceType: "power",
    sourceId: "inspireResearch",
    remainingHours: 120,
    targetKind: "colony",
    targetId: colony.id,
    stackMode: "refresh",
    tags: ["power", "research", "science"],
    effects: createColonyModifierEffects({
      stability: 0.05,
      unrest: -0.04,
      prosperity: 0.05,
      research: 0.82,
      supply: 0.04,
      loyalty: 0.05,
      ideologyMaterialism: 0.0016,
      ideologyExpansion: 0.0005,
    }),
  });
  colony.prosperity = clamp(colony.prosperity + 0.04, 0, 1);
  colony.stability = clamp(colony.stability + 0.04, 0, 1);
  colony.unrest = clamp(colony.unrest - 0.03, 0, 1);
  colony.ideologyProfile = driftIdeologyProfile(colony.ideologyProfile, {
    materialism: 0.04,
    order: -0.01,
  });

  const eventId = emitPowerEvent(state, {
    powerId: "inspireResearch",
    title: `Scientific Renaissance Begins on ${colony.name}`,
    detail: `${colony.name} has been flooded with focus, ambition, and a sudden appetite for discovery.`,
    locationEntityId: colony.locationEntityId,
    locationName: colony.name,
    involvedFactionIds: [colony.ownerFactionId],
    cause: "An intervention blessed local researchers with momentum and confidence.",
    consequences: [
      { key: "research", amount: 0.82 },
      { key: "prosperity", amount: colony.prosperity },
    ],
  });

  return {
    summary: `${colony.name} is entering a research surge.`,
    detail: "Expect stronger research output, calmer civic mood, and a modest tilt toward technocratic ideology.",
    warnings: [],
    modifierIds: [modifierId],
    eventIds: [eventId],
    highlightEntityIds: [colony.locationEntityId],
    emphasis: "research",
  };
}

function applySensorBlessing(context: PowerApplicationContext): PowerApplicationState {
  const { state, target } = context;
  const fleet = target.fleet;

  if (!fleet) {
    throw new Error("Sensor Blessing requires a fleet target.");
  }

  const modifierId = `power:sensor-blessing:${fleet.id}`;
  upsertModifier(state.fleetModifiers, {
    id: modifierId,
    label: "Sensor Blessing",
    reason: "A tight lattice of predictive telemetry is clarifying every nearby maneuver.",
    sourceType: "power",
    sourceId: "sensorBlessing",
    remainingHours: 72,
    targetKind: "fleet",
    targetId: fleet.id,
    stackMode: "refresh",
    tags: ["power", "sensor", "fleet"],
    effects: createFleetModifierEffects({
      readiness: 0.08,
      morale: 0.04,
      sensorStrength: 0.28,
      blockadeStrength: 0.06,
      escortWeight: 0.08,
      combat: 0.08,
    }),
  });
  fleet.recentAction = "Operating under a blessed sensor lattice";

  const locationName = resolveFleetLocationName(state, fleet);
  const eventId = emitPowerEvent(state, {
    powerId: "sensorBlessing",
    title: `Fleet Movements Laid Bare near ${locationName}`,
    detail: `${fleet.name} is moving with preternatural clarity, making hostile feints and convoy routes far easier to read.`,
    locationEntityId: fleet.currentEntityId,
    locationName,
    involvedFactionIds: [fleet.ownerFactionId],
    cause: "A sensor blessing sharpened the fleet's awareness and coordination.",
    consequences: [
      { key: "sensorStrength", amount: 0.28 },
      { key: "readiness", amount: 0.08 },
    ],
  });

  return {
    summary: `${fleet.name} is operating under heightened sensor clarity.`,
    detail: "Its escorts, interceptions, and battle coordination will all become more reliable for a while.",
    warnings: [],
    modifierIds: [modifierId],
    eventIds: [eventId],
    highlightEntityIds: [fleet.id, fleet.currentEntityId],
    emphasis: "sensor",
  };
}

function emitPowerEvent(
  state: StarSystemState,
  input: {
    powerId: GodPowerId;
    title: string;
    detail: string;
    locationEntityId?: string;
    locationName?: string;
    involvedFactionIds?: string[];
    cause: string;
    consequences?: StarSystemState["history"][number]["consequences"];
  },
): string {
  const id = `event-${state.id}-${state.nextEventSequence}`;
  state.nextEventSequence += 1;
  state.history.unshift({
    id,
    timeHours: state.simulationTimeHours,
    title: input.title,
    detail: input.detail,
    severity: "major",
    tags: ["power", input.powerId],
    locationEntityId: input.locationEntityId,
    locationName: input.locationName,
    involvedFactionIds: input.involvedFactionIds ?? [],
    cause: input.cause,
    consequences: input.consequences,
    sourceType: "power",
    sourceId: input.powerId,
  });

  return id;
}

function resolveTarget(
  state: StarSystemState,
  targetId: string,
  targetKind: GodPowerTargetKind,
): ResolvedTarget | null {
  switch (targetKind) {
    case "planet":
    case "moon":
    case "star": {
      const body = state.bodies.find((entry) => entry.id === targetId);
      if (!body) {
        return null;
      }

      return {
        targetId,
        targetKind,
        label: body.name,
        body,
        colony: state.colonies.find((colony) => colony.locationEntityId === body.id),
      };
    }
    case "station": {
      const station = state.stations.find((entry) => entry.id === targetId);
      if (!station) {
        return null;
      }

      return {
        targetId,
        targetKind,
        label: station.name,
        station,
        colony: state.colonies.find((colony) => colony.locationEntityId === station.id),
      };
    }
    case "fleet": {
      const fleet = state.fleets.find((entry) => entry.id === targetId);
      if (!fleet) {
        return null;
      }

      return {
        targetId,
        targetKind,
        label: fleet.name,
        fleet,
      };
    }
    case "battle": {
      const battle = state.battles.find((entry) => entry.id === targetId);
      if (!battle) {
        return null;
      }

      return {
        targetId,
        targetKind,
        label: battle.locationName,
        battle,
      };
    }
    case "system":
      return {
        targetId,
        targetKind,
        label: state.name,
      };
    default:
      return null;
  }
}

function resolveColonyTarget(target: ResolvedTarget): ColonyRecord | undefined {
  return target.colony;
}

function resolveEconomicColony(target: ResolvedTarget): ColonyRecord | undefined {
  return target.colony;
}

function getCooldownRemainingHours(
  state: StarSystemState,
  powerId: GodPowerId,
): number | undefined {
  const definition = getGodPowerDefinition(powerId);
  const lastUsed = state.powerCooldowns[powerId];

  if (typeof lastUsed !== "number") {
    return undefined;
  }

  const remaining = definition.cooldownHours - (state.simulationTimeHours - lastUsed);
  return remaining > 0 ? remaining : undefined;
}

function inferPowerEmphasis(powerId: GodPowerId): GodPowerPreviewResult["emphasis"] {
  switch (powerId) {
    case "alterOrbit":
      return "orbit";
    case "solarFlare":
      return "star";
    case "oreBloom":
      return "resource";
    case "inciteRevolt":
      return "warning";
    case "inspireResearch":
      return "research";
    case "sensorBlessing":
      return "sensor";
    default:
      return "warning";
  }
}

function describeTargetKind(targetKind: GodPowerTargetKind): string {
  return targetKind === "star" ? "star" : targetKind;
}

function formatHours(hours: number): string {
  if (hours >= 24) {
    return `${(hours / 24).toFixed(1)} days`;
  }

  return `${hours.toFixed(0)} hours`;
}

function estimateExposureToStar(state: StarSystemState, entityId: string): number {
  const body = state.bodies.find((entry) => entry.id === entityId);

  if (body?.kind === "star") {
    return 1;
  }

  const orbit = body?.orbit ??
    state.stations.find((entry) => entry.id === entityId)?.orbit;

  if (!orbit) {
    return 0.5;
  }

  const parentOrbit = orbit.parentId
    ? state.bodies.find((entry) => entry.id === orbit.parentId)?.orbit
    : undefined;
  const effectiveDistance = orbit.parentId === state.starId
    ? orbit.semiMajorAxis
    : parentOrbit?.semiMajorAxis ?? orbit.semiMajorAxis;

  return clamp(1 / Math.max(effectiveDistance, 0.2), 0.18, 1);
}

function resolveFleetLocationName(state: StarSystemState, fleet: FleetRecord): string {
  return (
    state.colonies.find((colony) => colony.locationEntityId === fleet.currentEntityId)?.name ??
    state.stations.find((station) => station.id === fleet.currentEntityId)?.name ??
    state.bodies.find((body) => body.id === fleet.currentEntityId)?.name ??
    fleet.currentEntityId
  );
}

export function describePowerRelevantCause(
  colony: ColonyRecord,
): string | undefined {
  const powerModifiers = colony.eventModifiers.filter(
    (modifier) => modifier.sourceType === "power",
  );

  if (powerModifiers.length === 0) {
    return undefined;
  }

  return powerModifiers
    .slice(0, 2)
    .map((modifier) => modifier.label)
    .join(" and ");
}

export function getFleetPowerModifierLabel(
  state: StarSystemState,
  fleetId: string,
): string | undefined {
  return state.fleetModifiers.find(
    (modifier) => modifier.targetId === fleetId && modifier.sourceType === "power",
  )?.label;
}

export function getSystemPowerModifierLabel(state: StarSystemState): string | undefined {
  return state.systemModifiers.find((modifier) => modifier.sourceType === "power")?.label;
}

export function getCurrentSystemSolarFlareIntensity(state: StarSystemState): number {
  return state.systemModifiers
    .filter((modifier) => modifier.sourceId === "solarFlare")
    .reduce((total, modifier) => total + modifier.effects.solarDisruption, 0);
}

export function getColonyPowerStrain(colony: ColonyRecord): number {
  const mismatch = colony.eventModifiers
    .filter((modifier) => modifier.sourceType === "power")
    .reduce((total, modifier) => total + Math.max(modifier.effects.unrest, 0), 0);

  return clamp(mismatch, 0, 1);
}

export function getColonyPowerIdeologyGap(
  colony: ColonyRecord,
  state: StarSystemState,
): number {
  const owner = state.factions.find((faction) => faction.id === colony.ownerFactionId);

  if (!owner) {
    return 0;
  }

  return averageIdeologyDistance(colony.ideologyProfile, owner.ideologyProfile);
}
