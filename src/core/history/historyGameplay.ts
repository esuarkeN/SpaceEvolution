import { clamp } from "../shared/math";
import type {
  HistoricalGameplayEffects,
  HistoricalGameplayHookRecord,
} from "./historyTypes";

export function createHistoricalGameplayEffects(
  overrides: Partial<HistoricalGameplayEffects> = {},
): HistoricalGameplayEffects {
  return {
    prosperity: overrides.prosperity ?? 0,
    instability: overrides.instability ?? 0,
    trade: overrides.trade ?? 0,
    growth: overrides.growth ?? 0,
    researchAttraction: overrides.researchAttraction ?? 0,
    extractionPressure: overrides.extractionPressure ?? 0,
    militarization: overrides.militarization ?? 0,
    migrationAppeal: overrides.migrationAppeal ?? 0,
    unrestSensitivity: overrides.unrestSensitivity ?? 0,
    piracyPressure: overrides.piracyPressure ?? 0,
    salvageInterest: overrides.salvageInterest ?? 0,
    relicInterest: overrides.relicInterest ?? 0,
    danger: overrides.danger ?? 0,
    memorialValue: overrides.memorialValue ?? 0,
  };
}

export function addHistoricalGameplayEffects(
  base: HistoricalGameplayEffects,
  delta: Partial<HistoricalGameplayEffects>,
): HistoricalGameplayEffects {
  return {
    prosperity: base.prosperity + (delta.prosperity ?? 0),
    instability: base.instability + (delta.instability ?? 0),
    trade: base.trade + (delta.trade ?? 0),
    growth: base.growth + (delta.growth ?? 0),
    researchAttraction: base.researchAttraction + (delta.researchAttraction ?? 0),
    extractionPressure: base.extractionPressure + (delta.extractionPressure ?? 0),
    militarization: base.militarization + (delta.militarization ?? 0),
    migrationAppeal: base.migrationAppeal + (delta.migrationAppeal ?? 0),
    unrestSensitivity: base.unrestSensitivity + (delta.unrestSensitivity ?? 0),
    piracyPressure: base.piracyPressure + (delta.piracyPressure ?? 0),
    salvageInterest: base.salvageInterest + (delta.salvageInterest ?? 0),
    relicInterest: base.relicInterest + (delta.relicInterest ?? 0),
    danger: base.danger + (delta.danger ?? 0),
    memorialValue: base.memorialValue + (delta.memorialValue ?? 0),
  };
}

export function scaleHistoricalGameplayEffects(
  effects: HistoricalGameplayEffects,
  scalar: number,
): HistoricalGameplayEffects {
  return {
    prosperity: effects.prosperity * scalar,
    instability: effects.instability * scalar,
    trade: effects.trade * scalar,
    growth: effects.growth * scalar,
    researchAttraction: effects.researchAttraction * scalar,
    extractionPressure: effects.extractionPressure * scalar,
    militarization: effects.militarization * scalar,
    migrationAppeal: effects.migrationAppeal * scalar,
    unrestSensitivity: effects.unrestSensitivity * scalar,
    piracyPressure: effects.piracyPressure * scalar,
    salvageInterest: effects.salvageInterest * scalar,
    relicInterest: effects.relicInterest * scalar,
    danger: effects.danger * scalar,
    memorialValue: effects.memorialValue * scalar,
  };
}

export function sumHistoricalGameplayEffects(
  hooks: readonly HistoricalGameplayHookRecord[],
): HistoricalGameplayEffects {
  return hooks.reduce(
    (total, hook) => addHistoricalGameplayEffects(total, hook.effects),
    createHistoricalGameplayEffects(),
  );
}

export function computeHistoricalHotspotScore(
  effects: HistoricalGameplayEffects,
  hookCount: number,
): number {
  return clamp(
    effects.salvageInterest * 0.22 +
      effects.relicInterest * 0.2 +
      effects.danger * 0.18 +
      effects.researchAttraction * 0.14 +
      effects.extractionPressure * 0.12 +
      effects.militarization * 0.08 +
      effects.memorialValue * 0.06 +
      hookCount * 0.035,
    0,
    1.5,
  );
}

export function isHistoricallyWorthAttention(
  effects: HistoricalGameplayEffects,
  hotspotScore: number,
): boolean {
  return (
    hotspotScore >= 0.42 ||
    effects.salvageInterest >= 0.2 ||
    effects.relicInterest >= 0.12 ||
    effects.danger >= 0.18
  );
}

export function summarizeHistoricalEffectLabels(
  effects: HistoricalGameplayEffects,
): string[] {
  const labels: string[] = [];

  if (effects.salvageInterest >= 0.18) {
    labels.push("salvage-rich");
  }
  if (effects.relicInterest >= 0.14) {
    labels.push("relic-lure");
  }
  if (effects.danger >= 0.16) {
    labels.push("historic hazard");
  }
  if (effects.researchAttraction >= 0.14) {
    labels.push("research legacy");
  }
  if (effects.extractionPressure >= 0.14) {
    labels.push("extraction rush");
  }
  if (effects.militarization >= 0.12) {
    labels.push("memorial garrison");
  }
  if (effects.unrestSensitivity >= 0.12) {
    labels.push("revolt memory");
  }

  return labels.slice(0, 4);
}

