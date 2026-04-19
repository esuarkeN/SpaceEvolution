import * as Comlink from "comlink";
import { generateSectorUniverse } from "../../core/gen/sectorGenerator";
import { buildBattleExpansionPayload } from "../../core/sim/battles/battleSimulation";
import {
  applyGodPower,
  getGodPowerDefinitions,
  previewGodPower,
} from "../../core/sim/powers/godPowerSystem";
import {
  enterSectorSystem,
  applySectorAction,
  getSectorActionDefinitions,
  hydrateSectorUniverseState,
  previewSectorAction,
  reconcileSectorUniverseAfterDetailMutation,
  stepSectorUniverse,
} from "../../core/sim/sector/sectorSimulation";
import type { SectorUniverseState } from "../../core/gen/sectorTypes";
import type { SimWorkerApi } from "../contracts/simContract";
import {
  buildUniverseStateUpdate,
  type UniverseStateUpdate,
  type UniverseUpdateCounters,
} from "../../core/sim/sector/stateUpdate";

let currentState: SectorUniverseState | null = null;
const updateCounters: UniverseUpdateCounters = {
  messageCount: 0,
  patchCount: 0,
  fullSyncCount: 0,
};

function buildUpdate(
  previousState: SectorUniverseState | null,
  nextState: SectorUniverseState,
  options: Parameters<typeof buildUniverseStateUpdate>[2],
): UniverseStateUpdate {
  const update = buildUniverseStateUpdate(previousState, nextState, options, updateCounters);
  updateCounters.messageCount += 1;

  if (update.kind === "patch") {
    updateCounters.patchCount += 1;
  } else {
    updateCounters.fullSyncCount += 1;
  }

  update.diagnostics.messageCount = updateCounters.messageCount;
  update.diagnostics.patchCount = updateCounters.patchCount;
  update.diagnostics.fullSyncCount = updateCounters.fullSyncCount;
  return update;
}

const api: SimWorkerApi = {
  async createUniverse(config) {
    currentState = generateSectorUniverse(config);
    return buildUpdate(null, currentState, {
      reason: "createUniverse",
    });
  },
  async stepTicks(count) {
    if (!currentState) {
      throw new Error("Universe has not been initialized.");
    }

    const previousState = currentState;
    const tickStart = performance.now();
    currentState = stepSectorUniverse(currentState, count);
    return buildUpdate(previousState, currentState, {
      reason: "stepTicks",
      tickDurationMs: performance.now() - tickStart,
    });
  },
  async getSnapshot() {
    if (!currentState) {
      throw new Error("Universe has not been initialized.");
    }

    return buildUpdate(currentState, currentState, {
      reason: "getSnapshot",
      forceFullSync: true,
    });
  },
  async loadState(state) {
    currentState = hydrateSectorUniverseState(state);
    return buildUpdate(null, currentState, {
      reason: "loadState",
    });
  },
  async enterSystem(systemId) {
    if (!currentState) {
      throw new Error("Universe has not been initialized.");
    }

    currentState = enterSectorSystem(currentState, systemId);
    return buildUpdate(null, currentState, {
      reason: "enterSystem",
    });
  },
  async requestBattleExpansion(battleId) {
    if (!currentState?.activeSystemState) {
      throw new Error("Universe has not been initialized.");
    }

    return buildBattleExpansionPayload(currentState.activeSystemState, battleId);
  },
  async listSectorActions() {
    return getSectorActionDefinitions();
  },
  async previewSectorAction(input) {
    if (!currentState) {
      throw new Error("Universe has not been initialized.");
    }

    return previewSectorAction(currentState, input);
  },
  async applySectorAction(input) {
    if (!currentState) {
      throw new Error("Universe has not been initialized.");
    }

    const previousState = currentState;
    const result = applySectorAction(currentState, input);
    currentState = result.state;
    return {
      update: buildUpdate(previousState, currentState, {
        reason: "applySectorAction",
        forceFullSync: true,
      }),
      receipt: result.receipt,
    };
  },
  async listGodPowers() {
    return getGodPowerDefinitions();
  },
  async previewGodPower(input) {
    if (!currentState?.activeSystemState) {
      throw new Error("Universe has not been initialized.");
    }

    return previewGodPower(currentState.activeSystemState, input);
  },
  async applyGodPower(input) {
    if (!currentState?.activeSystemState) {
      throw new Error("Universe has not been initialized.");
    }

    const previousState = structuredClone(currentState);
    const receipt = applyGodPower(currentState.activeSystemState, input);
    currentState = reconcileSectorUniverseAfterDetailMutation(currentState);

    return {
      update: buildUpdate(previousState, currentState, {
        reason: "applyGodPower",
        forceFullSync: true,
      }),
      receipt,
    };
  },
};

Comlink.expose(api);
