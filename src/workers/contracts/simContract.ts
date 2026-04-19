import type { SeedConfig } from "../../core/shared/prng";
import type { BattleExpansionPayload } from "../../core/sim/battles/battleSimulation";
import type {
  UniverseSnapshot,
  UniverseStateUpdate,
} from "../../core/sim/sector/stateUpdate";
import type {
  SectorActionDefinition,
  SectorActionInput,
  SectorActionPreviewResult,
  SectorActionReceipt,
} from "../../core/sim/sector/sectorSimulation";
import type {
  GodPowerApplicationInput,
  GodPowerPreviewResult,
  GodPowerDefinition,
  GodPowerReceipt,
} from "../../core/sim/powers/powerTypes";

export interface SectorActionApplicationResponse {
  update: UniverseStateUpdate;
  receipt: SectorActionReceipt;
}

export interface GodPowerApplicationResponse {
  update: UniverseStateUpdate;
  receipt: GodPowerReceipt;
}

export interface SimWorkerApi {
  createUniverse(config: SeedConfig): Promise<UniverseStateUpdate>;
  stepTicks(count: number): Promise<UniverseStateUpdate>;
  getSnapshot(): Promise<UniverseStateUpdate>;
  loadState(state: UniverseSnapshot["state"]): Promise<UniverseStateUpdate>;
  enterSystem(systemId: string): Promise<UniverseStateUpdate>;
  requestBattleExpansion(battleId: string): Promise<BattleExpansionPayload | null>;
  listSectorActions(): Promise<SectorActionDefinition[]>;
  previewSectorAction(input: SectorActionInput): Promise<SectorActionPreviewResult>;
  applySectorAction(input: SectorActionInput): Promise<SectorActionApplicationResponse>;
  listGodPowers(): Promise<GodPowerDefinition[]>;
  previewGodPower(input: GodPowerApplicationInput): Promise<GodPowerPreviewResult>;
  applyGodPower(input: GodPowerApplicationInput): Promise<GodPowerApplicationResponse>;
}
