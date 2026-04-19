import Dexie, { type Table } from "dexie";
import type { SectorUniverseState } from "../gen/sectorTypes";
import type { StarSystemState } from "../gen/systemTypes";
import {
  createSectorUniverseFromLegacySystem,
  hydrateSectorUniverseState,
} from "../sim/sector/sectorSimulation";

export const CURRENT_SAVE_SCHEMA_VERSION = 11;

type PersistedSnapshot = SectorUniverseState | StarSystemState;

export interface SaveWorldSummary {
  sectorName: string;
  elapsedDays: number;
  activeSystemName: string | null;
  playMode: SectorUniverseState["player"]["mode"];
  playerFactionName: string | null;
  dominantFactions: string[];
  legendCount: number;
  historyChainCount: number;
  activeConflictCount: number;
  scarredSiteCount: number;
  ruinedSiteCount: number;
  recentLegendName: string | null;
  chronicleSummary: string;
  worldIdentity: string;
  historyAgeDays: number;
  topLegendNames: string[];
  topScarNames: string[];
  recentIncidentTitles: string[];
  unstableSystemNames: string[];
  historicalHotspotCount: number;
  topHotspotLabels: string[];
}

export interface SaveRecord {
  id: string;
  label: string;
  schemaVersion: number;
  systemName: string;
  seed: string;
  createdAt: number;
  updatedAt: number;
  worldSummary: SaveWorldSummary;
  snapshot: PersistedSnapshot;
}

export interface LoadedSaveRecord extends Omit<SaveRecord, "snapshot"> {
  snapshot: SectorUniverseState;
}

class SpaceEvolutionDatabase extends Dexie {
  public saves!: Table<SaveRecord, string>;

  public constructor() {
    super("space-evolution-db");

    this.version(1).stores({
      saves: "id, seed, updatedAt",
    });
  }
}

const database = new SpaceEvolutionDatabase();

export async function listSaves(): Promise<SaveRecord[]> {
  return database.saves.orderBy("updatedAt").reverse().toArray();
}

export async function saveSnapshot(
  id: string,
  label: string,
  snapshot: SectorUniverseState,
): Promise<SaveRecord> {
  const existing = await database.saves.get(id);
  const now = Date.now();

  const record: SaveRecord = {
    id,
    label,
    schemaVersion: CURRENT_SAVE_SCHEMA_VERSION,
    systemName: snapshot.name,
    seed: snapshot.seed,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    worldSummary: deriveWorldSummary(snapshot),
    snapshot,
  };

  await database.saves.put(record);
  return record;
}

export async function loadSnapshot(id: string): Promise<LoadedSaveRecord | undefined> {
  const record = await database.saves.get(id);

  if (!record) {
    return undefined;
  }

  return migrateSaveRecord(record);
}

function migrateSaveRecord(record: SaveRecord): LoadedSaveRecord {
  const snapshot = isSectorUniverseState(record.snapshot)
    ? hydrateSectorUniverseState(record.snapshot)
    : createSectorUniverseFromLegacySystem(record.snapshot);
  const derivedSummary = deriveWorldSummary(snapshot);

  return {
    ...record,
    schemaVersion: CURRENT_SAVE_SCHEMA_VERSION,
    worldSummary: {
      ...(record.worldSummary ?? {}),
      ...derivedSummary,
    },
    snapshot,
  };
}

function isSectorUniverseState(snapshot: PersistedSnapshot): snapshot is SectorUniverseState {
  return Array.isArray((snapshot as SectorUniverseState).systems);
}

function deriveWorldSummary(snapshot: SectorUniverseState): SaveWorldSummary {
  const dominantFactions = [...snapshot.factions]
    .sort((left, right) => right.totalPopulation - left.totalPopulation)
    .slice(0, 2)
    .map((faction) => faction.name);
  const playerFactionName =
    snapshot.factions.find((faction) => faction.id === snapshot.player.controlledFactionId)?.name ?? null;
  const topLegends = [...snapshot.legends]
    .sort((left, right) => right.importance - left.importance)
    .slice(0, 3);
  const topScars = [...snapshot.aftermathMarkers]
    .sort((left, right) => right.createdAtHours - left.createdAtHours)
    .slice(0, 3);
  const topIncidents = [...snapshot.historyArchive]
    .sort((left, right) => right.importance - left.importance || right.timestampHours - left.timestampHours)
    .slice(0, 3);
  const unstableSystems = [...snapshot.systems]
    .sort((left, right) => right.instability - left.instability)
    .slice(0, 3)
    .map((system) => system.name);
  const ruinedSiteCount = snapshot.aftermathMarkers.filter(
    (marker) => marker.aftermathClass === "ruin",
  ).length;
  const historyAgeDays = Number((snapshot.simulationTimeHours / 24).toFixed(1));
  const topHotspots = [...snapshot.systems]
    .filter((system) => system.worthAttention || system.historicalHotspotScore > 0.3)
    .sort(
      (left, right) =>
        right.historicalHotspotScore - left.historicalHotspotScore ||
        right.salvageInterest - left.salvageInterest,
    )
    .slice(0, 3);
  const worldIdentity = topLegends[0]
    ? `${snapshot.name} is defined by ${topLegends[0]!.generatedName}.`
    : topScars[0]
      ? `${snapshot.name} is remembered for ${topScars[0]!.description}.`
      : `${snapshot.name} is still an emerging sector.`;
  const chronicleSummary = [
    worldIdentity,
    dominantFactions.length > 0 ? `Dominant factions: ${dominantFactions.join(" and ")}.` : "",
    snapshot.sectorChronicle.identitySummary,
    topLegends.length > 0 ? `Legends: ${topLegends.map((legend) => legend.generatedName).join(" / ")}.` : "",
    topScars.length > 0 ? `Scars: ${topScars.map((scar) => scar.description).join(" / ")}.` : "",
    topIncidents.length > 0 ? `Recent incidents: ${topIncidents.map((entry) => entry.title).join(" / ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");

  return {
    sectorName: snapshot.name,
    elapsedDays: historyAgeDays,
    activeSystemName: snapshot.activeSystemState?.name ?? snapshot.activeSystemId,
    playMode: snapshot.player.mode,
    playerFactionName,
    dominantFactions,
    legendCount: snapshot.legends.length,
    historyChainCount: snapshot.historyChains.length,
    activeConflictCount: snapshot.systems.filter(
      (system) =>
        system.conflictState === "skirmish" || system.conflictState === "openConflict",
    ).length,
    scarredSiteCount: snapshot.aftermathMarkers.length,
    ruinedSiteCount,
    recentLegendName: topLegends[0]?.generatedName ?? null,
    chronicleSummary,
    worldIdentity,
    historyAgeDays,
    topLegendNames: topLegends.map((legend) => legend.generatedName),
    topScarNames: topScars.map((scar) => scar.description),
    recentIncidentTitles: topIncidents.map((entry) => entry.title),
    unstableSystemNames: unstableSystems,
    historicalHotspotCount: snapshot.systems.filter((system) => system.worthAttention).length,
    topHotspotLabels: topHotspots.map((system) => system.name),
  };
}
