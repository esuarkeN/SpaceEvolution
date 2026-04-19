export interface SeedConfig {
  universeSeed: string;
  systemSeed?: string;
  systemName?: string;
}

export function hashString(source: string): number {
  let hash = 2166136261;

  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return hash >>> 0;
}

export function composeSeed(...parts: Array<string | number | undefined>): string {
  return parts.filter((part) => part !== undefined).join("::");
}

export function deriveSeed(parentSeed: string, scope: string): string {
  return composeSeed(parentSeed, scope, hashString(composeSeed(parentSeed, scope)));
}

export function createPrng(seed: string | number) {
  let state = typeof seed === "number" ? seed >>> 0 : hashString(seed);

  return {
    next(): number {
      state += 0x6d2b79f5;
      let result = Math.imul(state ^ (state >>> 15), 1 | state);
      result ^= result + Math.imul(result ^ (result >>> 7), 61 | result);
      return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
    },
    float(min: number, max: number): number {
      return min + (max - min) * this.next();
    },
    int(min: number, max: number): number {
      return Math.floor(this.float(min, max + 1));
    },
    pick<T>(items: readonly T[]): T {
      if (items.length === 0) {
        throw new Error("Cannot pick from an empty list.");
      }

      return items[Math.floor(this.next() * items.length)]!;
    },
  };
}
