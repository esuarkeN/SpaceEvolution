export type CommandEffectTone = "positive" | "negative" | "mixed" | "neutral";
export type CommandResourceKey = "logistics" | "influence" | "insight";

export interface CommandEffectPreview {
  label: string;
  value: string;
  tone: CommandEffectTone;
}

export interface CommandCost {
  resource: CommandResourceKey;
  amount: number;
}

export interface CommandBudgetPool {
  label: string;
  current: number;
  max: number;
  regenPerDay: number;
}

export type CommandBudgetState = Record<CommandResourceKey, CommandBudgetPool>;

export interface CommandDefinitionBase<TId extends string> {
  id: TId;
  displayName: string;
  description: string;
  durationHours: number;
  cooldownHours: number;
  cost: CommandCost[];
}

export const COMMAND_RESOURCE_ORDER: readonly CommandResourceKey[] = [
  "logistics",
  "influence",
  "insight",
] as const;

const DEFAULT_COMMAND_BUDGET: CommandBudgetState = {
  logistics: {
    label: "Logistics",
    current: 6,
    max: 6,
    regenPerDay: 0.9,
  },
  influence: {
    label: "Influence",
    current: 4,
    max: 4,
    regenPerDay: 0.55,
  },
  insight: {
    label: "Insight",
    current: 3,
    max: 3,
    regenPerDay: 0.4,
  },
};

export function createDefaultCommandBudget(): CommandBudgetState {
  return cloneCommandBudget(DEFAULT_COMMAND_BUDGET);
}

export function hydrateCommandBudget(
  rawBudget: Partial<Record<CommandResourceKey, Partial<CommandBudgetPool>>> | undefined,
): CommandBudgetState {
  const budget = createDefaultCommandBudget();

  if (!rawBudget) {
    return budget;
  }

  for (const resource of COMMAND_RESOURCE_ORDER) {
    const rawPool = rawBudget[resource];

    if (!rawPool) {
      continue;
    }

    const max = clampNumber(rawPool.max ?? budget[resource].max, 1, 99);
    budget[resource] = {
      label: rawPool.label ?? budget[resource].label,
      max,
      current: clampNumber(rawPool.current ?? budget[resource].current, 0, max),
      regenPerDay: clampNumber(rawPool.regenPerDay ?? budget[resource].regenPerDay, 0, 24),
    };
  }

  return budget;
}

export function cloneCommandBudget(budget: CommandBudgetState): CommandBudgetState {
  return {
    logistics: { ...budget.logistics },
    influence: { ...budget.influence },
    insight: { ...budget.insight },
  };
}

export function regenerateCommandBudget(
  budget: CommandBudgetState,
  elapsedHours: number,
): void {
  if (elapsedHours <= 0) {
    return;
  }

  for (const resource of COMMAND_RESOURCE_ORDER) {
    const pool = budget[resource];
    pool.current = clampNumber(
      pool.current + (pool.regenPerDay * elapsedHours) / 24,
      0,
      pool.max,
    );
  }
}

export function canAffordCommandCost(
  budget: CommandBudgetState,
  cost: readonly CommandCost[],
): boolean {
  return cost.every((entry) => budget[entry.resource].current + 0.0001 >= entry.amount);
}

export function spendCommandCost(
  budget: CommandBudgetState,
  cost: readonly CommandCost[],
): boolean {
  if (!canAffordCommandCost(budget, cost)) {
    return false;
  }

  for (const entry of cost) {
    const pool = budget[entry.resource];
    pool.current = clampNumber(pool.current - entry.amount, 0, pool.max);
  }

  return true;
}

export function getMissingCommandCost(
  budget: CommandBudgetState,
  cost: readonly CommandCost[],
): CommandCost[] {
  return cost
    .map((entry) => ({
      resource: entry.resource,
      amount: Math.max(entry.amount - budget[entry.resource].current, 0),
    }))
    .filter((entry) => entry.amount > 0.0001);
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
