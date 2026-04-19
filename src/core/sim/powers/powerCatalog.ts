import type { GodPowerDefinition } from "./powerTypes";

export const GOD_POWER_DEFINITIONS: readonly GodPowerDefinition[] = [
  {
    id: "alterOrbit",
    displayName: "Alter Orbit",
    category: "cosmic",
    description:
      "Nudge a world or moon onto a slightly harsher path and let orbital consequences echo forward.",
    validTargetKinds: ["planet", "moon"],
    cooldownHours: 96,
    requiredPayloadFields: ["targetId", "targetKind"],
  },
  {
    id: "solarFlare",
    displayName: "Solar Flare",
    category: "cosmic",
    description:
      "Drive a violent flare cycle through the local star and punish solar-dependent infrastructure.",
    validTargetKinds: ["star"],
    cooldownHours: 72,
    requiredPayloadFields: ["targetId", "targetKind"],
  },
  {
    id: "oreBloom",
    displayName: "Ore Bloom",
    category: "economic",
    description:
      "Awaken a temporary mineral windfall that boosts extraction and attracts hungry attention.",
    validTargetKinds: ["planet", "moon", "station"],
    cooldownHours: 120,
    requiredPayloadFields: ["targetId", "targetKind"],
  },
  {
    id: "inciteRevolt",
    displayName: "Incite Revolt",
    category: "social",
    description:
      "Agitate a colony until civic frustration hardens into unrest, strikes, and separatist talk.",
    validTargetKinds: ["planet", "moon", "station"],
    cooldownHours: 60,
    requiredPayloadFields: ["targetId", "targetKind"],
  },
  {
    id: "inspireResearch",
    displayName: "Inspire Research",
    category: "social",
    description:
      "Bless a colony with a focused burst of scientific ambition and technological optimism.",
    validTargetKinds: ["planet", "moon", "station"],
    cooldownHours: 60,
    requiredPayloadFields: ["targetId", "targetKind"],
  },
  {
    id: "sensorBlessing",
    displayName: "Sensor Blessing",
    category: "military",
    description:
      "Sharpen a fleet's tactical picture and coordination so its escorts and strike doctrine become harder to evade.",
    validTargetKinds: ["fleet"],
    cooldownHours: 48,
    requiredPayloadFields: ["targetId", "targetKind"],
  },
] as const;

export function listGodPowerDefinitions(): GodPowerDefinition[] {
  return GOD_POWER_DEFINITIONS.map((definition) => ({
    ...definition,
    validTargetKinds: [...definition.validTargetKinds],
    requiredPayloadFields: [...definition.requiredPayloadFields],
    parameters: definition.parameters?.map((parameter) => ({ ...parameter })),
  }));
}

export function getGodPowerDefinition(id: GodPowerDefinition["id"]): GodPowerDefinition {
  const definition = GOD_POWER_DEFINITIONS.find((entry) => entry.id === id);

  if (!definition) {
    throw new Error(`Unknown god power: ${id}`);
  }

  return {
    ...definition,
    validTargetKinds: [...definition.validTargetKinds],
    requiredPayloadFields: [...definition.requiredPayloadFields],
    parameters: definition.parameters?.map((parameter) => ({ ...parameter })),
  };
}
