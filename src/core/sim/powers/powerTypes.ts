import type {
  GodPowerCategory,
  GodPowerId,
  GodPowerTargetKind,
} from "../../gen/systemTypes";
import type { CommandEffectPreview } from "../commands/commandTypes";

export interface GodPowerParameterDefinition {
  key: string;
  label: string;
  description: string;
  type: "number" | "boolean" | "string";
  defaultValue?: number | boolean | string;
  min?: number;
  max?: number;
  step?: number;
}

export interface GodPowerDefinition {
  id: GodPowerId;
  displayName: string;
  category: GodPowerCategory;
  description: string;
  validTargetKinds: GodPowerTargetKind[];
  cooldownHours: number;
  requiredPayloadFields: string[];
  parameters?: GodPowerParameterDefinition[];
}

export interface GodPowerApplicationInput {
  powerId: GodPowerId;
  targetId: string;
  targetKind: GodPowerTargetKind;
  parameters?: Record<string, number | boolean | string>;
}

export interface GodPowerPreviewResult {
  powerId: GodPowerId;
  powerName: string;
  valid: boolean;
  targetId: string;
  targetKind: GodPowerTargetKind;
  targetLabel?: string;
  summary: string;
  detail: string;
  warnings: string[];
  expectedConsequences: string[];
  expectedEffects: CommandEffectPreview[];
  durationHours: number;
  cooldownRemainingHours: number;
  disabledReason: string | null;
  highlightEntityIds: string[];
  emphasis: "orbit" | "star" | "resource" | "warning" | "research" | "sensor";
}

export interface GodPowerReceipt {
  ok: boolean;
  powerId: GodPowerId;
  powerName: string;
  targetId: string;
  targetKind: GodPowerTargetKind;
  targetLabel?: string;
  summary: string;
  detail: string;
  durationHours: number;
  cooldownRemainingHours: number;
  appliedEffects: CommandEffectPreview[];
  warnings: string[];
  highlightEntityIds: string[];
  modifierIds: string[];
  eventIds: string[];
  emphasis: GodPowerPreviewResult["emphasis"];
}

export type GodPowerApplicationResult = GodPowerReceipt;
