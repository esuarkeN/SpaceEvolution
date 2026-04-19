import type {
  ColonyModifierEffects,
  ColonyStatusModifier,
  FleetModifierEffects,
  FleetStatusModifier,
  SystemModifierEffects,
  SystemStatusModifier,
  TimedModifierRecord,
} from "../../gen/systemTypes";

export function createColonyModifierEffects(
  overrides: Partial<ColonyModifierEffects> = {},
): ColonyModifierEffects {
  return {
    stability: overrides.stability ?? 0,
    unrest: overrides.unrest ?? 0,
    prosperity: overrides.prosperity ?? 0,
    migration: overrides.migration ?? 0,
    industry: overrides.industry ?? 0,
    research: overrides.research ?? 0,
    supply: overrides.supply ?? 0,
    loyalty: overrides.loyalty ?? 0,
    foodSupply: overrides.foodSupply ?? 0,
    energySupply: overrides.energySupply ?? 0,
    ideologyOrder: overrides.ideologyOrder ?? 0,
    ideologyExpansion: overrides.ideologyExpansion ?? 0,
    ideologyMaterialism: overrides.ideologyMaterialism ?? 0,
    ideologyMilitarism: overrides.ideologyMilitarism ?? 0,
  };
}

export function createFleetModifierEffects(
  overrides: Partial<FleetModifierEffects> = {},
): FleetModifierEffects {
  return {
    supply: overrides.supply ?? 0,
    readiness: overrides.readiness ?? 0,
    morale: overrides.morale ?? 0,
    sensorStrength: overrides.sensorStrength ?? 0,
    blockadeStrength: overrides.blockadeStrength ?? 0,
    escortWeight: overrides.escortWeight ?? 0,
    combat: overrides.combat ?? 0,
  };
}

export function createSystemModifierEffects(
  overrides: Partial<SystemModifierEffects> = {},
): SystemModifierEffects {
  return {
    solarDisruption: overrides.solarDisruption ?? 0,
    tradeThroughput: overrides.tradeThroughput ?? 0,
    fleetReadiness: overrides.fleetReadiness ?? 0,
    fleetSensor: overrides.fleetSensor ?? 0,
    battlePower: overrides.battlePower ?? 0,
    colonyUnrest: overrides.colonyUnrest ?? 0,
    colonySupply: overrides.colonySupply ?? 0,
  };
}

export function tickModifiers<TModifier extends TimedModifierRecord>(
  modifiers: TModifier[],
): TModifier[] {
  return modifiers
    .map((modifier) => ({
      ...modifier,
      remainingHours: modifier.remainingHours - 1,
    }))
    .filter((modifier) => modifier.remainingHours > 0);
}

export function upsertModifier<TModifier extends TimedModifierRecord>(
  modifiers: TModifier[],
  modifier: TModifier,
): void {
  const existing = modifiers.find((entry) => entry.id === modifier.id);

  if (!existing) {
    modifiers.push(structuredClone(modifier));
    return;
  }

  if (modifier.stackMode === "stack") {
    existing.remainingHours = Math.max(existing.remainingHours, modifier.remainingHours);
    return;
  }

  Object.assign(existing, structuredClone(modifier));
}

export function aggregateColonyModifiers(
  modifiers: readonly ColonyStatusModifier[],
): ColonyModifierEffects {
  const totals = createColonyModifierEffects();

  for (const modifier of modifiers) {
    totals.stability += modifier.effects.stability;
    totals.unrest += modifier.effects.unrest;
    totals.prosperity += modifier.effects.prosperity;
    totals.migration += modifier.effects.migration;
    totals.industry += modifier.effects.industry;
    totals.research += modifier.effects.research;
    totals.supply += modifier.effects.supply;
    totals.loyalty += modifier.effects.loyalty;
    totals.foodSupply += modifier.effects.foodSupply;
    totals.energySupply += modifier.effects.energySupply;
    totals.ideologyOrder += modifier.effects.ideologyOrder;
    totals.ideologyExpansion += modifier.effects.ideologyExpansion;
    totals.ideologyMaterialism += modifier.effects.ideologyMaterialism;
    totals.ideologyMilitarism += modifier.effects.ideologyMilitarism;
  }

  return totals;
}

export function aggregateFleetModifiers(
  modifiers: readonly FleetStatusModifier[],
): FleetModifierEffects {
  const totals = createFleetModifierEffects();

  for (const modifier of modifiers) {
    totals.supply += modifier.effects.supply;
    totals.readiness += modifier.effects.readiness;
    totals.morale += modifier.effects.morale;
    totals.sensorStrength += modifier.effects.sensorStrength;
    totals.blockadeStrength += modifier.effects.blockadeStrength;
    totals.escortWeight += modifier.effects.escortWeight;
    totals.combat += modifier.effects.combat;
  }

  return totals;
}

export function aggregateFleetModifiersByTarget(
  modifiers: readonly FleetStatusModifier[],
): Map<string, FleetModifierEffects> {
  const totals = new Map<string, FleetModifierEffects>();

  for (const modifier of modifiers) {
    const current = totals.get(modifier.targetId) ?? createFleetModifierEffects();
    current.supply += modifier.effects.supply;
    current.readiness += modifier.effects.readiness;
    current.morale += modifier.effects.morale;
    current.sensorStrength += modifier.effects.sensorStrength;
    current.blockadeStrength += modifier.effects.blockadeStrength;
    current.escortWeight += modifier.effects.escortWeight;
    current.combat += modifier.effects.combat;
    totals.set(modifier.targetId, current);
  }

  return totals;
}

export function aggregateSystemModifiers(
  modifiers: readonly SystemStatusModifier[],
): SystemModifierEffects {
  const totals = createSystemModifierEffects();

  for (const modifier of modifiers) {
    totals.solarDisruption += modifier.effects.solarDisruption;
    totals.tradeThroughput += modifier.effects.tradeThroughput;
    totals.fleetReadiness += modifier.effects.fleetReadiness;
    totals.fleetSensor += modifier.effects.fleetSensor;
    totals.battlePower += modifier.effects.battlePower;
    totals.colonyUnrest += modifier.effects.colonyUnrest;
    totals.colonySupply += modifier.effects.colonySupply;
  }

  return totals;
}
