import { describe, expect, it } from "vitest";
import { composeSeed, createPrng, deriveSeed, hashString } from "../core/shared/prng";

describe("seed utilities", () => {
  it("hashes the same input consistently", () => {
    expect(hashString("aurelion-reach")).toBe(hashString("aurelion-reach"));
    expect(hashString("aurelion-reach")).not.toBe(hashString("meridian-ring"));
  });

  it("derives stable hierarchical seed scopes", () => {
    const base = composeSeed("worldbox-in-space", "system-alpha");
    expect(deriveSeed(base, "planet-2")).toBe(deriveSeed(base, "planet-2"));
    expect(deriveSeed(base, "planet-2")).not.toBe(deriveSeed(base, "planet-3"));
  });

  it("produces deterministic pseudo-random sequences", () => {
    const rngA = createPrng("observer-seed");
    const rngB = createPrng("observer-seed");

    expect([rngA.next(), rngA.next(), rngA.next()]).toEqual([
      rngB.next(),
      rngB.next(),
      rngB.next(),
    ]);
  });
});
