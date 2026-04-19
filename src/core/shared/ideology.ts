export interface IdeologyProfile {
  order: number;
  expansion: number;
  materialism: number;
  militarism: number;
}

const IDEOLOGY_AXES = [
  "order",
  "expansion",
  "materialism",
  "militarism",
] as const;

export function clampIdeologyValue(value: number): number {
  return Math.max(-1, Math.min(1, value));
}

export function clampIdeologyProfile(profile: IdeologyProfile): IdeologyProfile {
  return {
    order: clampIdeologyValue(profile.order),
    expansion: clampIdeologyValue(profile.expansion),
    materialism: clampIdeologyValue(profile.materialism),
    militarism: clampIdeologyValue(profile.militarism),
  };
}

export function averageIdeologyDistance(
  left: IdeologyProfile,
  right: IdeologyProfile,
): number {
  let total = 0;

  for (const axis of IDEOLOGY_AXES) {
    total += Math.abs(left[axis] - right[axis]);
  }

  return total / IDEOLOGY_AXES.length;
}

export function driftIdeologyProfile(
  profile: IdeologyProfile,
  deltas: Partial<IdeologyProfile>,
): IdeologyProfile {
  return clampIdeologyProfile({
    order: profile.order + (deltas.order ?? 0),
    expansion: profile.expansion + (deltas.expansion ?? 0),
    materialism: profile.materialism + (deltas.materialism ?? 0),
    militarism: profile.militarism + (deltas.militarism ?? 0),
  });
}

export function blendIdeologyProfile(
  base: IdeologyProfile,
  target: IdeologyProfile,
  weight: number,
): IdeologyProfile {
  const clampedWeight = Math.max(0, Math.min(1, weight));

  return clampIdeologyProfile({
    order: base.order + (target.order - base.order) * clampedWeight,
    expansion: base.expansion + (target.expansion - base.expansion) * clampedWeight,
    materialism:
      base.materialism + (target.materialism - base.materialism) * clampedWeight,
    militarism: base.militarism + (target.militarism - base.militarism) * clampedWeight,
  });
}

function summarizeAxis(
  positiveLabel: string,
  negativeLabel: string,
  value: number,
): string {
  if (value >= 0.5) {
    return `${positiveLabel} hardline`;
  }

  if (value >= 0.18) {
    return `${positiveLabel}-leaning`;
  }

  if (value <= -0.5) {
    return `${negativeLabel} hardline`;
  }

  if (value <= -0.18) {
    return `${negativeLabel}-leaning`;
  }

  return `balanced ${positiveLabel}/${negativeLabel}`;
}

export function summarizeIdeologyProfile(profile: IdeologyProfile): string[] {
  return [
    summarizeAxis("order", "liberty", profile.order),
    summarizeAxis("expansion", "stability", profile.expansion),
    summarizeAxis("materialist", "spiritual", profile.materialism),
    summarizeAxis("militarist", "cooperative", profile.militarism),
  ];
}

export function formatIdeologyPercent(value: number): string {
  return `${Math.round(Math.abs(value) * 100)}%`;
}
