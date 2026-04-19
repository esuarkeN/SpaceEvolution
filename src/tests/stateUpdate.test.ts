import "fake-indexeddb/auto";

import { describe, expect, it } from "vitest";
import { generateSectorUniverse } from "../core/gen/sectorGenerator";
import { loadSnapshot, saveSnapshot } from "../core/persistence/saveStore";
import { recordMacroBattle } from "../core/sim/battles/battleSimulation";
import { applyGodPower } from "../core/sim/powers/godPowerSystem";
import {
  applyUniverseStateUpdate,
  buildUniverseStateUpdate,
} from "../core/sim/sector/stateUpdate";
import {
  enterSectorSystem,
  reconcileSectorUniverseAfterDetailMutation,
  stepSectorUniverse,
} from "../core/sim/sector/sectorSimulation";

function createSector() {
  return generateSectorUniverse({
    universeSeed: "worldbox-in-space",
    systemSeed: "aurelion-reach",
    systemName: "Aurelion Reach",
  });
}

describe("universe state update transport", () => {
  it("emits a patch for normal step ticks and applies it back to the authoritative next state", () => {
    const previous = createSector();
    const next = stepSectorUniverse(previous, 8);
    const update = buildUniverseStateUpdate(previous, next, {
      reason: "stepTicks",
      tickDurationMs: 2.4,
    });

    expect(update.kind).toBe("patch");

    const applied = applyUniverseStateUpdate(structuredClone(previous), update);
    expect(applied.fullSync).toBe(false);
    expect(applied.state).toEqual(next);
  });

  it("falls back to a full sync for system-entry transitions", () => {
    const previous = createSector();
    const target = previous.systems.find((summary) => summary.id !== previous.activeSystemId);

    if (!target) {
      throw new Error("Expected a second system to enter.");
    }

    const next = enterSectorSystem(previous, target.id);
    const update = buildUniverseStateUpdate(previous, next, {
      reason: "enterSystem",
    });

    expect(update.kind).toBe("full");
    expect(update.snapshot?.activeSystemId).toBe(target.id);
  });

  it("keeps detail-summary reconciliation correct under patch flow after a god-power mutation", () => {
    const previous = createSector();
    const activeSystem = previous.activeSystemState;

    if (!activeSystem) {
      throw new Error("Expected an active detailed system.");
    }

    applyGodPower(activeSystem, {
      powerId: "alterOrbit",
      targetId: "body-planet-2",
      targetKind: "planet",
    });
    const reconciled = reconcileSectorUniverseAfterDetailMutation(previous);
    const next = stepSectorUniverse(reconciled, 1);
    const update = buildUniverseStateUpdate(reconciled, next, {
      reason: "stepTicks",
      tickDurationMs: 1.1,
    });

    expect(update.kind).toBe("patch");
    expect(update.patch?.changedDomains).toContain("sectorSystems");

    const applied = applyUniverseStateUpdate(structuredClone(reconciled), update);
    expect(applied.state).toEqual(next);
  });

  it("carries battle lifecycle changes through patch updates", () => {
    const previous = createSector();
    const activeSystem = previous.activeSystemState;
    const meridianShield = activeSystem?.fleets.find((fleet) => fleet.id === "fleet-meridian-shield");
    const helionSpear = activeSystem?.fleets.find((fleet) => fleet.id === "fleet-helion-spear");

    if (!activeSystem || !meridianShield || !helionSpear) {
      throw new Error("Expected seeded battle fleets.");
    }

    meridianShield.strength -= 9;
    helionSpear.strength -= 11;
    recordMacroBattle(activeSystem, {
      locationEntityId: "station-meridian-ring",
      locationName: "Meridian Ring",
      fleetsA: [meridianShield],
      fleetsB: [helionSpear],
      initialStrengthA: meridianShield.strength + 9,
      initialStrengthB: helionSpear.strength + 11,
      winnerFactionId: meridianShield.ownerFactionId,
      relationId: activeSystem.diplomacy[0]!.id,
      blockadeWasBroken: true,
      losingRetreatNodeName: "Dawn Array",
    });
    reconcileSectorUniverseAfterDetailMutation(previous);

    const next = stepSectorUniverse(previous, 4);
    const update = buildUniverseStateUpdate(previous, next, {
      reason: "stepTicks",
      tickDurationMs: 1.7,
    });

    expect(update.kind).toBe("patch");
    expect(
      update.patch?.changedDomains.some(
        (domain) => domain === "activeSystemBattles" || domain === "activeSystemHistory",
      ),
    ).toBe(true);

    const applied = applyUniverseStateUpdate(structuredClone(previous), update);
    expect(applied.state).toEqual(next);
  });

  it("preserves save/load stability after a patch-applied update", async () => {
    const previous = createSector();
    const next = stepSectorUniverse(previous, 12);
    const update = buildUniverseStateUpdate(previous, next, {
      reason: "stepTicks",
      tickDurationMs: 2.8,
    });

    const applied = applyUniverseStateUpdate(structuredClone(previous), update);
    await saveSnapshot("patch-transport-round-trip", "Patch Transport Round Trip", applied.state);
    const loaded = await loadSnapshot("patch-transport-round-trip");

    expect(loaded?.snapshot.systems).toEqual(applied.state.systems);
    expect(loaded?.snapshot.sectorChronicle).toEqual(applied.state.sectorChronicle);
    expect(loaded?.snapshot.activeSystemState?.battles).toEqual(applied.state.activeSystemState?.battles);
  });
});
