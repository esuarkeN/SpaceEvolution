import { clamp } from "../../shared/math";
import type { FactionSummary, PopClass, PopGroupRecord } from "../../gen/systemTypes";

export interface PopUpdateContext {
  foodStress: number;
  energyStress: number;
  prosperity: number;
  supplyHealth: number;
  unrest: number;
  migrationPressure: number;
  ideologyMismatch: number;
  securityPresence: number;
  diplomacyTension: number;
  loyaltyModifier: number;
}

export interface PopAverages {
  averageHappiness: number;
  averageLoyalty: number;
  averageProductivity: number;
  averageMigrationDesire: number;
}

const CLASS_FACTORS: Record<
  PopClass,
  {
    prosperityWeight: number;
    shortageWeight: number;
    alignmentWeight: number;
    securityWeight: number;
    diplomacyWeight: number;
  }
> = {
  laborers: {
    prosperityWeight: 1.05,
    shortageWeight: 1.15,
    alignmentWeight: 0.85,
    securityWeight: 0.45,
    diplomacyWeight: 0.2,
  },
  engineers: {
    prosperityWeight: 0.9,
    shortageWeight: 1,
    alignmentWeight: 0.92,
    securityWeight: 0.38,
    diplomacyWeight: 0.28,
  },
  scientists: {
    prosperityWeight: 0.86,
    shortageWeight: 0.85,
    alignmentWeight: 1.05,
    securityWeight: 0.18,
    diplomacyWeight: 0.3,
  },
  merchants: {
    prosperityWeight: 1.2,
    shortageWeight: 0.92,
    alignmentWeight: 0.8,
    securityWeight: 0.3,
    diplomacyWeight: 0.22,
  },
  security: {
    prosperityWeight: 0.78,
    shortageWeight: 0.78,
    alignmentWeight: 1.15,
    securityWeight: 1.1,
    diplomacyWeight: 0.44,
  },
  underclass: {
    prosperityWeight: 1.22,
    shortageWeight: 1.32,
    alignmentWeight: 0.68,
    securityWeight: 0.18,
    diplomacyWeight: 0.18,
  },
};

export function updatePopGroups(
  groups: PopGroupRecord[],
  faction: FactionSummary,
  context: PopUpdateContext,
): PopAverages {
  let totalPopulation = 0;
  let happinessTotal = 0;
  let loyaltyTotal = 0;
  let productivityTotal = 0;
  let migrationTotal = 0;

  for (const group of groups) {
    const factors = CLASS_FACTORS[group.classType];
    const alignmentBias =
      group.classType === "security"
        ? faction.ideologyProfile.order * 0.05 + faction.ideologyProfile.militarism * 0.04
        : group.classType === "scientists"
          ? faction.ideologyProfile.materialism * 0.06
          : group.classType === "merchants"
            ? -faction.ideologyProfile.order * 0.04
            : 0;
    const shortageStress =
      context.foodStress * factors.shortageWeight +
      context.energyStress * (factors.shortageWeight * 0.8);
    const happinessTarget = clamp(
      0.5 +
        context.prosperity * (0.22 * factors.prosperityWeight) +
        context.supplyHealth * 0.12 -
        shortageStress * 0.28 -
        context.unrest * 0.16 +
        context.securityPresence * (0.05 * factors.securityWeight),
      0.05,
      0.95,
    );
    const loyaltyTarget = clamp(
      0.48 +
        group.ideologyAlignment * (0.24 * factors.alignmentWeight) +
        faction.resilience * 0.12 +
        context.securityPresence * (0.06 * factors.securityWeight) -
        context.ideologyMismatch * 0.28 -
        context.migrationPressure * 0.12 +
        context.loyaltyModifier,
      0.05,
      0.98,
    );
    const alignmentTarget = clamp(
      0.52 +
        context.prosperity * 0.1 -
        context.ideologyMismatch * 0.34 +
        alignmentBias -
        shortageStress * 0.08 -
        context.diplomacyTension * (0.06 * factors.diplomacyWeight),
      0.05,
      0.98,
    );

    group.happiness += (happinessTarget - group.happiness) * 0.14;
    group.loyalty += (loyaltyTarget - group.loyalty) * 0.1;
    group.ideologyAlignment += (alignmentTarget - group.ideologyAlignment) * 0.08;
    group.productivity = clamp(
      0.35 +
        group.happiness * 0.28 +
        group.loyalty * 0.18 -
        shortageStress * 0.2 +
        context.supplyHealth * 0.14,
      0.15,
      0.98,
    );
    group.migrationDesire +=
      (clamp(
        0.08 +
          shortageStress * 0.24 +
          context.unrest * 0.24 +
          context.migrationPressure * 0.12 -
          group.loyalty * 0.08 -
          context.securityPresence * 0.06,
        0,
        0.98,
      ) -
        group.migrationDesire) *
      0.12;

    totalPopulation += group.size;
    happinessTotal += group.happiness * group.size;
    loyaltyTotal += group.loyalty * group.size;
    productivityTotal += group.productivity * group.size;
    migrationTotal += group.migrationDesire * group.size;
  }

  const divisor = Math.max(totalPopulation, 1);

  return {
    averageHappiness: happinessTotal / divisor,
    averageLoyalty: loyaltyTotal / divisor,
    averageProductivity: productivityTotal / divisor,
    averageMigrationDesire: migrationTotal / divisor,
  };
}
