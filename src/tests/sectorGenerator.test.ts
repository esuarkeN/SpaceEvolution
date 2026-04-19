import { describe, expect, it } from "vitest";
import { generateSectorUniverse } from "../core/gen/sectorGenerator";

describe("sector generator", () => {
  it("builds a deterministic multi-system sector", () => {
    const first = generateSectorUniverse({
      universeSeed: "worldbox-in-space",
      systemSeed: "aurelion-reach",
      systemName: "Aurelion Reach",
    });
    const second = generateSectorUniverse({
      universeSeed: "worldbox-in-space",
      systemSeed: "aurelion-reach",
      systemName: "Aurelion Reach",
    });

    expect(first.sectorId).toBe(second.sectorId);
    expect(first.name).toBe(second.name);
    expect(first.systems).toHaveLength(7);
    expect(first.systems.map((system) => system.name)).toEqual(
      second.systems.map((system) => system.name),
    );
    expect(first.systems.map((system) => system.position)).toEqual(
      second.systems.map((system) => system.position),
    );
    expect(first.activeSystemState?.name).toBe("Aurelion Reach");
    expect(first.systems[0]?.detailCacheState).toBe("active");
  });
});
