export type TimeScaleKey =
  | "paused"
  | "0.25x"
  | "1x"
  | "4x"
  | "16x"
  | "64x"
  | "observer";

export interface TimeScaleDefinition {
  key: TimeScaleKey;
  label: string;
  multiplier: number;
  ticksPerSecond: number;
}

const BASE_TICKS_PER_SECOND = 4;

export const TIME_SCALES: readonly TimeScaleDefinition[] = [
  { key: "paused", label: "Paused", multiplier: 0, ticksPerSecond: 0 },
  { key: "0.25x", label: "0.25x", multiplier: 0.25, ticksPerSecond: BASE_TICKS_PER_SECOND * 0.25 },
  { key: "1x", label: "1x", multiplier: 1, ticksPerSecond: BASE_TICKS_PER_SECOND },
  { key: "4x", label: "4x", multiplier: 4, ticksPerSecond: BASE_TICKS_PER_SECOND * 4 },
  { key: "16x", label: "16x", multiplier: 16, ticksPerSecond: BASE_TICKS_PER_SECOND * 16 },
  { key: "64x", label: "64x", multiplier: 64, ticksPerSecond: BASE_TICKS_PER_SECOND * 64 },
  { key: "observer", label: "Observer", multiplier: 256, ticksPerSecond: BASE_TICKS_PER_SECOND * 256 },
] as const;

export function getTimeScale(key: TimeScaleKey): TimeScaleDefinition {
  const match = TIME_SCALES.find((timeScale) => timeScale.key === key);

  if (!match) {
    throw new Error(`Unknown time scale: ${key}`);
  }

  return match;
}
