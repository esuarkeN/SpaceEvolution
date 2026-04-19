import type { BattleExpansionPayload } from "../../core/sim/battles/battleSimulation";
import { getTimeScale, TIME_SCALES, type TimeScaleKey } from "../../core/config/timeScales";
import type {
  BattleRecord,
  GodPowerTargetKind,
  StarSystemState,
} from "../../core/gen/systemTypes";
import type { SectorUniverseState } from "../../core/gen/sectorTypes";
import { loadSnapshot, listSaves, saveSnapshot } from "../../core/persistence/saveStore";
import type { SeedConfig } from "../../core/shared/prng";
import {
  COMMAND_RESOURCE_ORDER,
  type CommandBudgetState,
  type CommandCost,
  type CommandEffectPreview,
} from "../../core/sim/commands/commandTypes";
import {
  applyUniverseStateUpdate,
  type UniversePatchDomain,
  type UniverseSnapshot,
  type UniverseStateUpdate,
  type UniverseTransportDiagnostics,
} from "../../core/sim/sector/stateUpdate";
import type {
  SectorActionInput,
  SectorActionPreviewResult,
  SectorActionReceipt,
} from "../../core/sim/sector/sectorSimulation";
import type { BattleScene } from "../../render/scenes/BattleScene";
import type { SectorScene } from "../../render/scenes/SectorScene";
import type { SystemScene } from "../../render/scenes/SystemScene";
import type {
  GodPowerDefinition,
  GodPowerPreviewResult,
  GodPowerReceipt,
} from "../../core/sim/powers/powerTypes";
import { renderEventFeed } from "../../ui/panels/eventFeed";
import { renderFactionSummaryPanel } from "../../ui/panels/factionSummaryPanel";
import {
  renderHistoryBrowser,
  type HistoryBrowserFilters,
} from "../../ui/panels/historyBrowserPanel";
import { renderInspectorPanel } from "../../ui/panels/inspectorPanel";
import { renderSectorFactionSummaryPanel } from "../../ui/panels/sectorFactionSummaryPanel";
import { renderSectorInspectorPanel } from "../../ui/panels/sectorInspectorPanel";
import { createAppShell, type DrawerPanelId } from "../../ui/widgets/appShell";
import { createSimClient } from "../../workers/sim/createSimClient";

const MANUAL_SAVE_ID = "manual-slot-1";
const AUTOSAVE_ID = "autosave-slot";
const SYSTEM_RENDER_DOMAINS: UniversePatchDomain[] = [
  "fullSync",
  "activeSystemMeta",
  "activeSystemStatic",
  "activeSystemColonies",
  "activeSystemTrade",
  "activeSystemFactions",
  "activeSystemDiplomacy",
  "activeSystemFleets",
  "activeSystemBattles",
  "activeSystemHistory",
  "activeSystemModifiers",
  "sectorArchive",
];
const SECTOR_RENDER_DOMAINS: UniversePatchDomain[] = [
  "fullSync",
  "sectorMeta",
  "sectorSystems",
  "sectorTransits",
  "sectorFactions",
  "sectorDiplomacy",
  "sectorArchive",
];
const HISTORY_RENDER_DOMAINS: UniversePatchDomain[] = [
  "fullSync",
  "sectorHistory",
  "activeSystemHistory",
  "sectorArchive",
  "activeSystemBattles",
];

interface DiagnosticsBridgeState {
  worker: UniverseTransportDiagnostics | null;
  battle: ReturnType<BattleScene["getDiagnostics"]> | null;
}

type ViewMode = "sector" | "system" | "battle";

const DRAWER_COPY: Record<DrawerPanelId, { title: string; subtitle: string }> = {
  inspector: {
    title: "Selected Object",
    subtitle: "Local context",
  },
  factions: {
    title: "Faction Pulse",
    subtitle: "Political state",
  },
  history: {
    title: "History Feed",
    subtitle: "Recent events and archive",
  },
  powers: {
    title: "Actions",
    subtitle: "Commands and powers",
  },
};

function applyTransportUpdate(
  currentSnapshot: UniverseSnapshot | null,
  update: UniverseStateUpdate,
): {
  snapshot: UniverseSnapshot;
  changedDomains: UniversePatchDomain[];
  fullSync: boolean;
  diagnostics: UniverseTransportDiagnostics;
} {
  const applied = applyUniverseStateUpdate(currentSnapshot?.state ?? null, update);

  return {
    snapshot: {
      state: applied.state,
      capturedAt: update.capturedAt,
    },
    changedDomains: applied.changedDomains,
    fullSync: applied.fullSync,
    diagnostics: applied.diagnostics,
  };
}

function hasChangedDomain(
  changedDomains: readonly UniversePatchDomain[],
  relevantDomains: readonly UniversePatchDomain[],
): boolean {
  return relevantDomains.some((domain) => changedDomains.includes(domain));
}

function getActiveSystem(state: SectorUniverseState): StarSystemState | null {
  return state.activeSystemState ?? null;
}

function normalizeSelectedSystemId(
  current: string | null,
  state: SectorUniverseState,
): string | null {
  if (current && state.systems.some((summary) => summary.id === current)) {
    return current;
  }

  return state.activeSystemId ?? state.systems[0]?.id ?? null;
}

function normalizeSelectedEntityId(
  current: string | null,
  state: StarSystemState | null,
): string | null {
  if (!state) {
    return null;
  }

  if (
    current &&
    (state.bodies.some((entry) => entry.id === current) ||
      state.stations.some((entry) => entry.id === current) ||
      state.fleets.some((entry) => entry.id === current) ||
      state.battles.some((entry) => entry.id === current))
  ) {
    return current;
  }

  return state.stations[0]?.id ?? state.bodies[0]?.id ?? null;
}

function formatSimulationClock(simulationTimeHours: number): string {
  return `Day ${(simulationTimeHours / 24).toFixed(1)}`;
}

function formatCompactNumber(value: number): string {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}m`;
  }

  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(0)}k`;
  }

  return value.toLocaleString();
}

function getViewModeLabel(viewMode: ViewMode): string {
  switch (viewMode) {
    case "battle":
      return "Battle View";
    case "system":
      return "System View";
    default:
      return "Sector Map";
  }
}

function renderSystemStrip(
  state: SectorUniverseState,
  selectedSystemId: string | null,
  viewMode: ViewMode,
): string {
  return state.systems
    .map((summary) => {
      const dominantFaction = summary.factionPresence[0]
        ? state.factions.find((faction) => faction.id === summary.factionPresence[0]!.factionId)
        : null;
      const selected = summary.id === selectedSystemId;
      const active = summary.id === state.activeSystemId && viewMode !== "sector";
      const hot =
        summary.conflictState === "openConflict" || summary.conflictState === "skirmish";
      const routeStatus = summary.detailCacheState === "active"
        ? "live"
        : summary.visited
          ? "visited"
          : "unvisited";

      return `
        <article class="system-card" data-selected="${selected}" data-active="${active}" data-conflict="${summary.conflictState}">
          <button
            class="system-card-main"
            type="button"
            data-system-id="${summary.id}"
            title="${summary.name}"
          >
            <span class="system-card-dot" style="background:${dominantFaction?.color ?? "#f5d778"}"></span>
            <span class="system-card-copy">
              <span class="system-card-name">${summary.name}</span>
              <span class="system-card-meta">${summary.conflictState} / ${formatCompactNumber(summary.totalPopulation)}</span>
            </span>
            ${hot ? `<span class="system-card-alert">!</span>` : ""}
          </button>
          <button
            class="system-card-enter"
            type="button"
            data-enter-system-id="${summary.id}"
            aria-label="Enter ${summary.name}"
            title="Enter ${summary.name}"
          >
            &gt;
          </button>
          <span class="system-card-state">${routeStatus}</span>
        </article>
      `;
    })
    .join("");
}

function describeConflictClimate(
  relation: StarSystemState["diplomacy"][number] | undefined,
): string {
  if (!relation) {
    return "quiet political climate";
  }

  const tone = relation.relationScore > 0 ? "fragile" : "tense";

  switch (relation.conflictState) {
    case "openConflict":
      return `${tone} open conflict`;
    case "skirmish":
      return `${tone} skirmish posture`;
    case "standoff":
      return `${tone} military standoff`;
    default:
      return `${tone} diplomatic climate`;
  }
}

function describeSectorClimate(
  relation: SectorUniverseState["diplomacy"][number] | undefined,
): string {
  if (!relation) {
    return "quiet frontier climate";
  }

  switch (relation.conflictState) {
    case "openConflict":
      return "sector-wide open conflict";
    case "skirmish":
      return "distributed border skirmishes";
    case "standoff":
      return "uneasy inter-system standoff";
    default:
      return "fragile sector peace";
  }
}

function describeSelection(selectedEntityId: string | null, state: StarSystemState): string {
  if (!selectedEntityId) {
    return "No object selected";
  }

  const body = state.bodies.find((entry) => entry.id === selectedEntityId);
  const station = state.stations.find((entry) => entry.id === selectedEntityId);
  const fleet = state.fleets.find((entry) => entry.id === selectedEntityId);
  const battle = state.battles.find((entry) => entry.id === selectedEntityId);
  return body?.name ?? station?.name ?? fleet?.name ?? battle?.locationName ?? "Unknown object";
}

function getSelectedTargetKind(
  selectedEntityId: string | null,
  state: StarSystemState,
): GodPowerTargetKind | null {
  if (!selectedEntityId) {
    return null;
  }

  const body = state.bodies.find((entry) => entry.id === selectedEntityId);

  if (body) {
    return body.kind === "star" ? "star" : body.kind;
  }

  if (state.stations.some((entry) => entry.id === selectedEntityId)) {
    return "station";
  }

  if (state.fleets.some((entry) => entry.id === selectedEntityId)) {
    return "fleet";
  }

  if (state.battles.some((entry) => entry.id === selectedEntityId)) {
    return "battle";
  }

  return null;
}

function renderCommandEffectTags(effects: readonly CommandEffectPreview[]): string {
  return effects
    .map(
      (effect) => `
        <span class="inspector-tag command-effect" data-tone="${effect.tone}">
          ${effect.label} ${effect.value}
        </span>
      `,
    )
    .join("");
}

function renderWarningTags(warnings: readonly string[]): string {
  return warnings
    .map((warning) => `<span class="inspector-tag warning-tag">${warning}</span>`)
    .join("");
}

function formatCommandAmount(value: number): string {
  return Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1);
}

function renderCommandCostTags(
  cost: readonly CommandCost[],
  budget: CommandBudgetState,
): string {
  if (cost.length === 0) {
    return `<span class="inspector-tag command-effect" data-tone="neutral">Cost none</span>`;
  }

  return cost
    .map((entry) => {
      const pool = budget[entry.resource];
      const affordable = pool.current + 0.0001 >= entry.amount;
      return `
        <span class="inspector-tag command-effect" data-tone="${affordable ? "neutral" : "negative"}">
          Cost ${pool.label} ${formatCommandAmount(entry.amount)}
        </span>
      `;
    })
    .join("");
}

function renderCommandBudgetTags(budget: CommandBudgetState): string {
  return COMMAND_RESOURCE_ORDER
    .map((resource) => {
      const pool = budget[resource];
      return `
        <span class="inspector-tag command-effect" data-tone="neutral">
          ${pool.label} ${pool.current.toFixed(1)}/${pool.max.toFixed(0)}
        </span>
      `;
    })
    .join("");
}

function renderCommandBudgetMetric(budget: CommandBudgetState): string {
  return COMMAND_RESOURCE_ORDER
    .map((resource) => {
      const pool = budget[resource];
      return `${pool.label.slice(0, 3)} ${pool.current.toFixed(1)}`;
    })
    .join(" / ");
}

function renderPowerPreviewDetails(
  activePower: GodPowerDefinition | null,
  preview: GodPowerPreviewResult | null,
  requiresDetailedView: boolean,
): { title: string; summary: string; details: string } {
  if (!activePower) {
    return {
      title: "No power armed",
      summary: "No target locked.",
      details: `<p class="inspector-empty">Select a local target, then arm a power to preview the intervention.</p>`,
    };
  }

  if (requiresDetailedView) {
    return {
      title: activePower.displayName,
      summary: "Detail target unavailable.",
      details: `
        <p class="event-detail">${activePower.description}</p>
        <p class="inspector-empty">God powers currently bind to local entities.</p>
      `,
    };
  }

  const warningMarkup = renderWarningTags(preview?.warnings ?? []);
  const effectMarkup = renderCommandEffectTags(preview?.expectedEffects ?? []);
  const consequenceMarkup = (preview?.expectedConsequences ?? [])
    .map((entry) => `<li>${entry}</li>`)
    .join("");
  const targetMarkup = preview
    ? `
      <div class="inspector-tag-row">
        <span class="inspector-tag">Target ${preview.targetLabel ?? preview.targetId}</span>
        <span class="inspector-tag">Duration ${formatDuration(preview.durationHours)}</span>
        ${
          preview.cooldownRemainingHours > 0
            ? `<span class="inspector-tag warning-tag">Cooldown ${formatDuration(preview.cooldownRemainingHours)}</span>`
            : ""
        }
      </div>
    `
    : "";

  return {
    title: activePower.displayName,
    summary: preview?.summary ?? activePower.description,
    details: `
      <p class="event-detail">${activePower.description}</p>
      ${targetMarkup}
      ${
        warningMarkup
          ? `<div class="inspector-tag-row">${warningMarkup}</div>`
          : ""
      }
      ${effectMarkup ? `<div class="inspector-tag-row">${effectMarkup}</div>` : ""}
      ${
        consequenceMarkup
          ? `<ul class="power-consequence-list">${consequenceMarkup}</ul>`
          : `<p class="inspector-empty">Select a valid target to preview consequences.</p>`
      }
      ${
        preview?.disabledReason
          ? `<p class="event-detail warning-text">${preview.disabledReason}</p>`
          : ""
      }
    `,
  };
}

function formatDuration(hours: number): string {
  if (hours >= 24) {
    return `${(hours / 24).toFixed(1)}d`;
  }

  return `${hours.toFixed(0)}h`;
}

function renderSectorActionPreview(
  preview: SectorActionPreviewResult | null,
): { title: string; summary: string; details: string } {
  if (!preview) {
    return {
      title: "No command selected",
      summary: "Select a command to preview its target and consequences.",
      details: `<p class="inspector-empty">Sector commands apply to the currently selected system.</p>`,
    };
  }

  const effectMarkup = renderCommandEffectTags(preview.expectedEffects);
  const warningMarkup = renderWarningTags(preview.warnings);
  const costMarkup = renderCommandCostTags(preview.cost, preview.budget);
  const budgetMarkup = renderCommandBudgetTags(preview.budget);

  return {
    title: preview.actionName,
    summary: preview.summary,
    details: `
      <p class="event-detail">${preview.detail}</p>
      <div class="inspector-tag-row">
        <span class="inspector-tag">Target ${preview.targetName}</span>
        <span class="inspector-tag">Duration ${formatDuration(preview.durationHours)}</span>
        ${
          preview.cooldownRemainingHours > 0
            ? `<span class="inspector-tag warning-tag">Active ${formatDuration(preview.cooldownRemainingHours)}</span>`
            : ""
        }
      </div>
      <div class="inspector-tag-row">${costMarkup}</div>
      <div class="inspector-tag-row">${budgetMarkup}</div>
      <div class="inspector-tag-row">${effectMarkup}</div>
      ${warningMarkup ? `<div class="inspector-tag-row">${warningMarkup}</div>` : ""}
      ${
        preview.disabledReason
          ? `<p class="event-detail warning-text">${preview.disabledReason}</p>`
          : ""
      }
    `,
  };
}

function renderSectorActionReceipt(receipt: SectorActionReceipt | null): string {
  if (!receipt) {
    return `<p class="panel-subtitle">No sector command issued.</p>`;
  }

  const effectMarkup = renderCommandEffectTags(receipt.appliedEffects);
  const costMarkup = renderCommandCostTags(receipt.cost, receipt.budget);
  const budgetMarkup = renderCommandBudgetTags(receipt.budget);
  const eventMarkup =
    receipt.eventIds.length > 0
      ? `<p class="panel-subtitle">History event ${receipt.eventIds.join(", ")}</p>`
      : "";

  return `
    <div class="event-card" data-severity="${receipt.ok ? "info" : "warning"}">
      <p class="event-title">${receipt.summary}</p>
      <p class="event-detail">${receipt.detail}</p>
      <div class="inspector-tag-row">${costMarkup}</div>
      <div class="inspector-tag-row">${budgetMarkup}</div>
      <div class="inspector-tag-row">${effectMarkup}</div>
      ${eventMarkup}
    </div>
  `;
}

function renderGodPowerReceipt(receipt: GodPowerReceipt | null): string {
  if (!receipt) {
    return `<p class="panel-subtitle">No god power applied.</p>`;
  }

  const effectMarkup = renderCommandEffectTags(receipt.appliedEffects);
  const eventMarkup =
    receipt.eventIds.length > 0
      ? `<p class="panel-subtitle">History event ${receipt.eventIds.join(", ")}</p>`
      : "";
  const warningMarkup = renderWarningTags(receipt.warnings);

  return `
    <div class="event-card" data-severity="${receipt.ok ? "major" : "warning"}">
      <p class="event-title">${receipt.summary}</p>
      <p class="event-detail">${receipt.detail}</p>
      ${effectMarkup ? `<div class="inspector-tag-row">${effectMarkup}</div>` : ""}
      ${warningMarkup ? `<div class="inspector-tag-row">${warningMarkup}</div>` : ""}
      ${eventMarkup}
    </div>
  `;
}

function getPowerCooldownRemainingHours(
  state: StarSystemState,
  power: GodPowerDefinition,
): number {
  const lastUsed = state.powerCooldowns[power.id];

  if (typeof lastUsed !== "number") {
    return 0;
  }

  return Math.max(power.cooldownHours - (state.simulationTimeHours - lastUsed), 0);
}

function renderSystemStatusMetrics(
  state: StarSystemState,
  selectedEntityId: string | null,
  scaleKey: TimeScaleKey,
  activePowerName: string | null,
): string {
  const selected = describeSelection(selectedEntityId, state);
  const activeFronts = state.diplomacy[0]?.activeFronts.length ?? 0;
  const activeBattles = state.battles.filter(
    (battle) => battle.battleState !== "resolved" && battle.battleState !== "archived",
  ).length;

  return `
    <div class="metric-card">
      <span class="metric-label">Clock</span>
      <span class="metric-value">${formatSimulationClock(state.simulationTimeHours)}</span>
    </div>
    <div class="metric-card">
      <span class="metric-label">Speed</span>
      <span class="metric-value">${scaleKey}</span>
    </div>
    <div class="metric-card">
      <span class="metric-label">Selected</span>
      <span class="metric-value">${selected}</span>
    </div>
    <div class="metric-card">
      <span class="metric-label">Fleet Posture</span>
      <span class="metric-value">${state.fleets.length} active</span>
    </div>
    <div class="metric-card">
      <span class="metric-label">Fronts</span>
      <span class="metric-value">${activeFronts}</span>
    </div>
    <div class="metric-card">
      <span class="metric-label">Battles</span>
      <span class="metric-value">${activeBattles}</span>
    </div>
    ${
      activePowerName
        ? `<div class="metric-card">
            <span class="metric-label">Power</span>
            <span class="metric-value">${activePowerName}</span>
          </div>`
        : ""
    }
  `;
}

function renderSectorStatusMetrics(
  state: SectorUniverseState,
  selectedSystemId: string | null,
  scaleKey: TimeScaleKey,
  activePowerName: string | null,
): string {
  const selected =
    state.systems.find((summary) => summary.id === selectedSystemId)?.name ?? "No system selected";
  const activeFronts = state.diplomacy[0]?.activeFronts.length ?? 0;
  const hotSystems = state.systems.filter(
    (summary) => summary.conflictState === "skirmish" || summary.conflictState === "openConflict",
  ).length;
  const playerFactionName =
    state.factions.find((faction) => faction.id === state.player.controlledFactionId)?.name ??
    "Observer";

  return `
    <div class="metric-card">
      <span class="metric-label">Clock</span>
      <span class="metric-value">${formatSimulationClock(state.simulationTimeHours)}</span>
    </div>
    <div class="metric-card">
      <span class="metric-label">Speed</span>
      <span class="metric-value">${scaleKey}</span>
    </div>
    <div class="metric-card">
      <span class="metric-label">Selected</span>
      <span class="metric-value">${selected}</span>
    </div>
    <div class="metric-card">
      <span class="metric-label">Systems</span>
      <span class="metric-value">${state.systems.length}</span>
    </div>
    <div class="metric-card">
      <span class="metric-label">Hotspots</span>
      <span class="metric-value">${hotSystems}</span>
    </div>
    <div class="metric-card">
      <span class="metric-label">Transits</span>
      <span class="metric-value">${state.transits.length}</span>
    </div>
    <div class="metric-card">
      <span class="metric-label">Command</span>
      <span class="metric-value">${renderCommandBudgetMetric(state.commandBudget)}</span>
    </div>
    <div class="metric-card">
      <span class="metric-label">Player</span>
      <span class="metric-value">${playerFactionName}</span>
    </div>
    ${
      activeFronts > 0
        ? `<div class="metric-card">
            <span class="metric-label">Fronts</span>
            <span class="metric-value">${activeFronts}</span>
          </div>`
        : ""
    }
    ${
      activePowerName
        ? `<div class="metric-card">
            <span class="metric-label">Power</span>
            <span class="metric-value">${activePowerName}</span>
          </div>`
        : ""
    }
  `;
}

function getBattleRecencyRank(battle: BattleRecord): number {
  switch (battle.battleState) {
    case "forming":
      return 5;
    case "active":
      return 4;
    case "retreating":
      return 3;
    case "resolved":
      return 2;
    default:
      return 1;
  }
}

function getRelevantBattle(
  selectedEntityId: string | null,
  state: StarSystemState,
): BattleRecord | null {
  const battles = [...state.battles].sort((left, right) => {
    const stateDelta = getBattleRecencyRank(right) - getBattleRecencyRank(left);
    return stateDelta || right.startTimeHours - left.startTimeHours;
  });

  if (selectedEntityId) {
    const directBattle = battles.find((battle) => battle.id === selectedEntityId);
    if (directBattle) {
      return directBattle;
    }

    const fleetBattle = battles.find((battle) =>
      battle.participatingFleetIds.includes(selectedEntityId),
    );
    if (fleetBattle) {
      return fleetBattle;
    }

    const locationBattle = battles.find(
      (battle) => battle.locationEntityId === selectedEntityId,
    );
    if (locationBattle) {
      return locationBattle;
    }
  }

  return battles[0] ?? null;
}

function renderBattleOverlay(
  battle: BattleRecord | null,
  payload: BattleExpansionPayload | null,
  state: StarSystemState,
): { title: string; summary: string; body: string } {
  if (!battle) {
    return {
      title: "No active battle",
      summary: "Select an active or recent battle to enter the local scene.",
      body: `<p class="inspector-empty">No battle context is currently selected.</p>`,
    };
  }

  const sides = battle.sideSummaries
    .map((side) => {
      const faction = state.factions.find((entry) => entry.id === side.factionId);
      return `
        <div class="metric-card">
          <span class="metric-label">${faction?.name ?? side.factionId}</span>
          <span class="metric-value">${side.remainingStrength}/${side.initialStrength}</span>
        </div>
      `;
    })
    .join("");
  const highlights = battle.highlights
    .slice(0, 3)
    .map((highlight) => `<span class="inspector-tag">${highlight.headline}</span>`)
    .join("");
  const summary =
    payload && battle.battleState !== "resolved" && battle.battleState !== "archived"
      ? `${battle.locationName} is in ${payload.currentPhase} with ${battle.outcome.winnerFactionId ? "an emerging victor" : "an unresolved balance"}.`
      : `${battle.locationName} remains available as a recent battle replay.`;

  return {
    title: battle.locationName,
    summary,
    body: `
      <div class="status-metrics battle-metrics">${sides}</div>
      <p class="event-detail">
        Phase: <strong>${battle.currentPhase}</strong> |
        State: <strong>${battle.battleState}</strong> |
        Outcome: <strong>${battle.outcome.resultLabel}</strong>
      </p>
      <div class="inspector-tag-row">${highlights}</div>
    `,
  };
}

function setHtmlIfChanged(element: Element, html: string): void {
  if (element.innerHTML !== html) {
    element.innerHTML = html;
  }
}

function setTextIfChanged(element: HTMLElement, text: string): void {
  if (element.textContent !== text) {
    element.textContent = text;
  }
}

export async function startApplication(root: HTMLElement): Promise<void> {
  const shell = createAppShell(root);
  const [{ SectorScene: SectorSceneCtor }, { SystemScene: SystemSceneCtor }] =
    await Promise.all([
      import("../../render/scenes/SectorScene"),
      import("../../render/scenes/SystemScene"),
    ]);
  const sectorRenderer: SectorScene = new SectorSceneCtor(shell.sectorViewport);
  const systemRenderer: SystemScene = new SystemSceneCtor(shell.systemViewport);
  let battleRenderer: BattleScene | null = null;
  const simClient = createSimClient();

  const initialSeed: SeedConfig = {
    universeSeed: "worldbox-in-space",
    systemSeed: "aurelion-reach",
    systemName: "Aurelion Reach",
  };

  let currentScale: TimeScaleKey = "paused";
  const initialUpdate = await simClient.api.createUniverse(initialSeed);
  let currentSnapshot = applyTransportUpdate(null, initialUpdate).snapshot;
  const sectorActions = await simClient.api.listSectorActions();
  const godPowers = await simClient.api.listGodPowers();
  let selectedSystemId: string | null = normalizeSelectedSystemId(null, currentSnapshot.state);
  let selectedEntityId: string | null = normalizeSelectedEntityId(
    null,
    getActiveSystem(currentSnapshot.state),
  );
  let lowResolutionMode = true;
  let tradeOverlayVisible = true;
  let autosaveToken: number | null = null;
  let accumulator = 0;
  let lastFrameTime = performance.now();
  let renderAnimationTime = 0;
  let timeFlowGeneration = 0;
  let steppingPromise: Promise<void> | null = null;
  let viewMode: ViewMode = "sector";
  let currentBattleId: string | null = null;
  let currentBattlePayload: BattleExpansionPayload | null = null;
  let activePowerId: GodPowerDefinition["id"] | null = null;
  let currentPowerPreview: GodPowerPreviewResult | null = null;
  let lastPowerReceipt: GodPowerReceipt | null = null;
  let activeSectorActionId: SectorActionInput["actionId"] | null = null;
  let currentSectorActionPreview: SectorActionPreviewResult | null = null;
  let lastSectorActionReceipt: SectorActionReceipt | null = null;
  let activeDrawer: DrawerPanelId | null = null;
  let historyMode: "feed" | "archive" = "feed";
  let historyFilters: HistoryBrowserFilters = {
    scope: "all",
    importance: "all",
  };
  const sectorActionButtons = new Map<string, HTMLButtonElement>();
  const powerButtons = new Map<GodPowerDefinition["id"], HTMLButtonElement>();
  let latestSaveStatusText = "No saves written yet.";
  let sectorRendererDirty = true;
  let systemRendererDirty = true;
  let battlePayloadDirty = true;
  let latestWorkerDiagnostics: UniverseTransportDiagnostics | null = initialUpdate.diagnostics;
  const diagnosticsBridge: DiagnosticsBridgeState = {
    worker: initialUpdate.diagnostics,
    battle: null,
  };

  sectorRenderer.setLowResolutionMode(lowResolutionMode);
  systemRenderer.setLowResolutionMode(lowResolutionMode);
  systemRenderer.setTradeOverlayVisible(tradeOverlayVisible);
  sectorRenderer.setSector(currentSnapshot.state);
  sectorRenderer.setSelectedSystem(selectedSystemId);
  sectorRenderer.setVisible(true);
  systemRenderer.setVisible(false);
  const initialDetailedState = getActiveSystem(currentSnapshot.state);
  if (initialDetailedState) {
    systemRenderer.setSystem(initialDetailedState);
    systemRenderer.setSelectedEntity(selectedEntityId);
  }

  async function ensureBattleRenderer(): Promise<BattleScene> {
    if (!battleRenderer) {
      const { BattleScene: BattleSceneCtor } = await import("../../render/scenes/BattleScene");
      battleRenderer = new BattleSceneCtor(shell.battleViewport);
      battleRenderer.setVisible(false);
    }

    return battleRenderer;
  }

  function publishDiagnostics(): void {
    diagnosticsBridge.worker = latestWorkerDiagnostics;
    diagnosticsBridge.battle = battleRenderer?.getDiagnostics() ?? diagnosticsBridge.battle;
    (
      window as Window & {
        __SPACE_EVOLUTION_DIAGNOSTICS__?: DiagnosticsBridgeState;
      }
    ).__SPACE_EVOLUTION_DIAGNOSTICS__ = diagnosticsBridge;
  }

  function setActiveDrawer(panelId: DrawerPanelId | null): void {
    activeDrawer = panelId;
    const open = panelId !== null;
    shell.drawer.hidden = !open;
    shell.drawerBackdrop.hidden = !open;
    shell.root.dataset.drawerOpen = String(open);

    for (const [id, button] of shell.drawerButtons) {
      button.dataset.active = String(id === panelId);
    }

    for (const [id, panel] of shell.drawerPanels) {
      panel.hidden = id !== panelId;
    }

    if (!panelId) {
      return;
    }

    const copy = DRAWER_COPY[panelId];
    setTextIfChanged(shell.drawerTitle, copy.title);
    setTextIfChanged(shell.drawerSubtitle, copy.subtitle);
  }

  const handleGlobalKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && activeDrawer) {
      setActiveDrawer(null);
    }
  };

  function markRenderersDirty(
    changedDomains: readonly UniversePatchDomain[],
    fullSync: boolean,
  ): void {
    if (fullSync || hasChangedDomain(changedDomains, SECTOR_RENDER_DOMAINS)) {
      sectorRendererDirty = true;
    }

    if (fullSync || hasChangedDomain(changedDomains, SYSTEM_RENDER_DOMAINS)) {
      systemRendererDirty = true;
    }

    if (fullSync || changedDomains.includes("activeSystemBattles")) {
      battlePayloadDirty = true;
    }
  }

  function shouldRefreshPowerPreview(
    changedDomains: readonly UniversePatchDomain[],
    fullSync: boolean,
  ): boolean {
    return (
      viewMode !== "sector" &&
      activePowerId !== null &&
      selectedEntityId !== null &&
      (fullSync ||
        hasChangedDomain(changedDomains, [
          "activeSystemMeta",
          "activeSystemStatic",
          "activeSystemFleets",
          "activeSystemBattles",
          "activeSystemModifiers",
        ]))
    );
  }

  function shouldRefreshSectorActionPreview(
    changedDomains: readonly UniversePatchDomain[],
    fullSync: boolean,
  ): boolean {
    return (
      activeSectorActionId !== null &&
      selectedSystemId !== null &&
      (fullSync ||
        hasChangedDomain(changedDomains, [
          "sectorMeta",
          "sectorSystems",
          "sectorFactions",
          "sectorDiplomacy",
          "sectorArchive",
        ]))
    );
  }

  function setTimeScale(nextScale: TimeScaleKey): void {
    currentScale = nextScale;
    accumulator = 0;

    if (nextScale === "paused") {
      timeFlowGeneration += 1;
    }

    void refreshUi();
  }

  async function refreshBattlePayloadIfNeeded(
    changedDomains: readonly UniversePatchDomain[],
    fullSync: boolean,
  ): Promise<void> {
    if (viewMode !== "battle" || !currentBattleId) {
      return;
    }

    const detailedState = getActiveSystem(currentSnapshot.state);
    const activeBattle = detailedState?.battles.find((battle) => battle.id === currentBattleId);

    if (!activeBattle) {
      exitBattleMode();
      return;
    }

    const shouldRefresh =
      currentBattlePayload == null ||
      battlePayloadDirty ||
      fullSync ||
      changedDomains.includes("activeSystemBattles");

    if (!shouldRefresh) {
      return;
    }

    currentBattlePayload = await simClient.api.requestBattleExpansion(currentBattleId);

    if (!currentBattlePayload) {
      exitBattleMode();
      return;
    }

    const renderer = await ensureBattleRenderer();
    renderer.setBattle(
      currentBattlePayload,
      activeBattle.battleState === "resolved" || activeBattle.battleState === "archived"
        ? "replay"
        : "live",
    );
    battlePayloadDirty = false;
    publishDiagnostics();
  }

  for (const action of sectorActions) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "control-button power-button";
    button.textContent = action.displayName;
    button.title = action.description;
    button.addEventListener("click", () => {
      activeSectorActionId = activeSectorActionId === action.id ? null : action.id;
      if (!activeSectorActionId) {
        currentSectorActionPreview = null;
      }
      void updateSectorActionPreview().then(() => refreshUi());
    });
    shell.sectorActionPalette.append(button);
    sectorActionButtons.set(action.id, button);
  }

  for (const power of godPowers) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "control-button power-button";
    button.textContent = power.displayName;
    button.title = power.description;
    button.addEventListener("click", () => {
      activePowerId = activePowerId === power.id ? null : power.id;
      if (!activePowerId) {
        currentPowerPreview = null;
      }
      void updateActionPreviews().then(() => refreshUi());
    });
    shell.powerPalette.append(button);
    powerButtons.set(power.id, button);
  }
  await refreshUi();
  await refreshSaveStatus();
  publishDiagnostics();

  for (const timeScale of TIME_SCALES) {
    shell.timeScaleButtons.get(timeScale.key)?.addEventListener("click", () => {
      setTimeScale(timeScale.key);
    });
  }

  for (const [panelId, button] of shell.drawerButtons) {
    button.addEventListener("click", () => {
      setActiveDrawer(activeDrawer === panelId ? null : panelId);
    });
  }

  shell.drawerCloseButton.addEventListener("click", () => {
    setActiveDrawer(null);
  });

  shell.drawerBackdrop.addEventListener("click", () => {
    setActiveDrawer(null);
  });

  window.addEventListener("keydown", handleGlobalKeyDown);

  shell.lowResToggle.addEventListener("click", () => {
    lowResolutionMode = !lowResolutionMode;
    sectorRenderer.setLowResolutionMode(lowResolutionMode);
    systemRenderer.setLowResolutionMode(lowResolutionMode);
    shell.lowResToggle.textContent = `Low-res ${lowResolutionMode ? "on" : "off"}`;
    shell.lowResToggle.dataset.active = String(lowResolutionMode);
  });

  shell.tradeOverlayToggle.addEventListener("click", () => {
    tradeOverlayVisible = !tradeOverlayVisible;
    systemRenderer.setTradeOverlayVisible(tradeOverlayVisible);
    shell.tradeOverlayToggle.textContent = `Trade ${tradeOverlayVisible ? "on" : "off"}`;
    shell.tradeOverlayToggle.dataset.active = String(tradeOverlayVisible);
  });

  shell.systemStrip.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }

    const enterButton = target.closest<HTMLElement>("[data-enter-system-id]");
    if (enterButton) {
      const systemId = enterButton.dataset.enterSystemId;
      if (systemId) {
        selectedSystemId = systemId;
        sectorRenderer.setSelectedSystem(selectedSystemId);
        void enterSystemView(systemId);
      }
      return;
    }

    const systemButton = target.closest<HTMLElement>("[data-system-id]");
    const systemId = systemButton?.dataset.systemId;
    if (!systemId) {
      return;
    }

    selectedSystemId = systemId;
    sectorRenderer.setSelectedSystem(selectedSystemId);
    if (viewMode !== "sector") {
      if (viewMode === "battle") {
        exitBattleMode();
      }
      viewMode = "sector";
      syncRenderers(true);
    }
    void updateActionPreviews().then(() => refreshUi());
  });

  shell.sectorToggle.addEventListener("click", () => {
    if (viewMode === "battle") {
      exitBattleMode();
    }
    viewMode = "sector";
    void refreshUi();
  });

  shell.systemToggle.addEventListener("click", () => {
    if (!selectedSystemId) {
      return;
    }

    void enterSystemView(selectedSystemId);
  });

  shell.battleToggle.addEventListener("click", () => {
    const detailedState = getActiveSystem(currentSnapshot.state);
    if (viewMode === "battle") {
      exitBattleMode();
      return;
    }

    if (!detailedState) {
      return;
    }

    const battle = getRelevantBattle(selectedEntityId, detailedState);
    if (!battle) {
      return;
    }

    void enterBattleMode(battle.id);
  });

  shell.saveButton.addEventListener("click", () => {
    void writeSave(MANUAL_SAVE_ID, "Manual Slot");
  });

  shell.loadButton.addEventListener("click", () => {
    void loadSave(MANUAL_SAVE_ID);
  });

  shell.sectorActionApplyButton.addEventListener("click", () => {
    void applySectorCommand();
  });

  shell.sectorActionCancelButton.addEventListener("click", () => {
    activeSectorActionId = null;
    currentSectorActionPreview = null;
    void refreshUi();
  });

  shell.powerApplyButton.addEventListener("click", () => {
    void applyActivePower();
  });

  shell.powerCancelButton.addEventListener("click", () => {
    activePowerId = null;
    currentPowerPreview = null;
    void refreshUi();
  });

  shell.historyFeedTab.addEventListener("click", () => {
    historyMode = "feed";
    void refreshUi();
  });

  shell.historyArchiveTab.addEventListener("click", () => {
    historyMode = "archive";
    void refreshUi();
  });

  shell.historyScopeFilter.addEventListener("change", () => {
    historyFilters = {
      ...historyFilters,
      scope: shell.historyScopeFilter.value as HistoryBrowserFilters["scope"],
    };
    void refreshUi();
  });

  shell.historyImportanceFilter.addEventListener("change", () => {
    historyFilters = {
      ...historyFilters,
      importance: shell.historyImportanceFilter.value as HistoryBrowserFilters["importance"],
    };
    void refreshUi();
  });

  shell.sectorViewport.addEventListener("click", (event) => {
    if (viewMode !== "sector") {
      return;
    }

    const systemId = sectorRenderer.pick(event.clientX, event.clientY);

    if (!systemId) {
      return;
    }

    selectedSystemId = systemId;
    sectorRenderer.setSelectedSystem(selectedSystemId);
    void updateActionPreviews().then(() => refreshUi());
  });

  shell.systemViewport.addEventListener("click", (event) => {
    if (viewMode !== "system") {
      return;
    }

    const entityId = systemRenderer.pick(event.clientX, event.clientY);

    if (!entityId) {
      return;
    }

    selectedEntityId = entityId;
    systemRenderer.setSelectedEntity(selectedEntityId);
    void updateActionPreviews().then(() => refreshUi());
  });

  shell.eventsList.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }

    const jumpButton = target.closest<HTMLElement>("[data-history-system-id]");
    if (!jumpButton) {
      return;
    }

    const systemId = jumpButton.dataset.historySystemId || null;
    const entityId = jumpButton.dataset.historyEntityId || null;

    if (!systemId) {
      if (entityId) {
        selectedEntityId = entityId;
        void updateActionPreviews().then(() => refreshUi());
      }
      return;
    }

    if (viewMode === "sector") {
      selectedSystemId = systemId;
      sectorRenderer.setSelectedSystem(selectedSystemId);
      void updateActionPreviews().then(() => refreshUi());
      return;
    }

    void enterSystemView(systemId).then(() => {
      if (entityId) {
        selectedEntityId = entityId;
        systemRenderer.setSelectedEntity(selectedEntityId);
      }
      void refreshUi();
    });
  });

  autosaveToken = window.setInterval(() => {
    void writeSave(AUTOSAVE_ID, "Autosave");
  }, 60_000);

  const frame = (time: number) => {
    const deltaMs = Math.min(time - lastFrameTime, 250);
    lastFrameTime = time;
    const scale = getTimeScale(currentScale);
    const isPaused = scale.ticksPerSecond <= 0;

    if (isPaused) {
      accumulator = 0;
    } else {
      renderAnimationTime += deltaMs;
      accumulator += (deltaMs * scale.ticksPerSecond) / 1000;
    }

    if (!isPaused && !steppingPromise && accumulator >= 1) {
      const ticks = Math.min(Math.floor(accumulator), 96);
      const generationAtDispatch = timeFlowGeneration;
      accumulator -= ticks;
      steppingPromise = simClient.api
        .stepTicks(ticks)
        .then(async (update) => {
          if (generationAtDispatch !== timeFlowGeneration || currentScale === "paused") {
            await simClient.api.loadState(currentSnapshot.state);
            return;
          }

          const applied = applyTransportUpdate(currentSnapshot, update);
          currentSnapshot = applied.snapshot;
          latestWorkerDiagnostics = applied.diagnostics;
          markRenderersDirty(applied.changedDomains, applied.fullSync);
          selectedSystemId = normalizeSelectedSystemId(selectedSystemId, currentSnapshot.state);
          selectedEntityId = normalizeSelectedEntityId(
            selectedEntityId,
            getActiveSystem(currentSnapshot.state),
          );
          syncRenderers();
          await refreshBattlePayloadIfNeeded(applied.changedDomains, applied.fullSync);

          if (shouldRefreshSectorActionPreview(applied.changedDomains, applied.fullSync)) {
            await updateSectorActionPreview();
          }

          if (shouldRefreshPowerPreview(applied.changedDomains, applied.fullSync)) {
            await updatePowerPreview();
          }

          publishDiagnostics();
          await refreshUi(applied.changedDomains, applied.fullSync);
        })
        .finally(() => {
          steppingPromise = null;
        });
    }

    if (viewMode === "battle") {
      battleRenderer?.render(renderAnimationTime);
    } else if (viewMode === "system") {
      systemRenderer.render(renderAnimationTime);
    } else {
      sectorRenderer.render(renderAnimationTime);
    }

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);

  window.addEventListener("beforeunload", () => {
    if (autosaveToken !== null) {
      window.clearInterval(autosaveToken);
    }

    window.removeEventListener("keydown", handleGlobalKeyDown);
    sectorRenderer.dispose();
    systemRenderer.dispose();
    battleRenderer?.dispose();
    simClient.dispose();
  });

  async function writeSave(id: string, label: string): Promise<void> {
    await saveSnapshot(id, label, currentSnapshot.state);
    await refreshSaveStatus();
    latestSaveStatusText = `${label} written at ${new Date().toLocaleTimeString()}`;
    setTextIfChanged(shell.saveStatus, latestSaveStatusText);
  }

  async function loadSave(id: string): Promise<void> {
    const record = await loadSnapshot(id);

    if (!record) {
      latestSaveStatusText = "That slot is empty.";
      setTextIfChanged(shell.saveStatus, latestSaveStatusText);
      return;
    }

    const update = await simClient.api.loadState(record.snapshot);
    const applied = applyTransportUpdate(currentSnapshot, update);
    currentSnapshot = applied.snapshot;
    latestWorkerDiagnostics = applied.diagnostics;
    markRenderersDirty(applied.changedDomains, applied.fullSync);
    selectedSystemId = normalizeSelectedSystemId(selectedSystemId, currentSnapshot.state);
    selectedEntityId = normalizeSelectedEntityId(
      selectedEntityId,
      getActiveSystem(currentSnapshot.state),
    );
    syncRenderers();
    latestSaveStatusText = `Loaded ${record.label} from ${new Date(record.updatedAt).toLocaleTimeString()}`;
    setTextIfChanged(shell.saveStatus, latestSaveStatusText);

    if (viewMode === "battle" && currentBattleId) {
      currentBattlePayload = await simClient.api.requestBattleExpansion(currentBattleId);
      if (!currentBattlePayload) {
        exitBattleMode();
      }
    }

    await updateActionPreviews();
    publishDiagnostics();
    await refreshUi(applied.changedDomains, applied.fullSync);
  }

  async function refreshSaveStatus(): Promise<void> {
    const saves = await listSaves();

    if (saves.length === 0) {
      latestSaveStatusText = "No saves written yet.";
      setTextIfChanged(shell.saveStatus, latestSaveStatusText);
      return;
    }

    const latest = saves[0]!;
    latestSaveStatusText = `Latest save: ${latest.label} / Day ${latest.worldSummary.elapsedDays.toFixed(1)} / ${latest.worldSummary.legendCount} legends / ${latest.worldSummary.activeConflictCount} fronts`;
    setTextIfChanged(shell.saveStatus, latestSaveStatusText);
  }

  async function updatePowerPreview(): Promise<void> {
    const detailedState = getActiveSystem(currentSnapshot.state);

    if (viewMode === "sector" || !activePowerId || !selectedEntityId || !detailedState) {
      currentPowerPreview = null;
      return;
    }

    const targetKind = getSelectedTargetKind(selectedEntityId, detailedState);

    if (!targetKind) {
      currentPowerPreview = null;
      return;
    }

    currentPowerPreview = await simClient.api.previewGodPower({
      powerId: activePowerId,
      targetId: selectedEntityId,
      targetKind,
    });
  }

  async function updateSectorActionPreview(): Promise<void> {
    if (!activeSectorActionId || !selectedSystemId) {
      currentSectorActionPreview = null;
      return;
    }

    currentSectorActionPreview = await simClient.api.previewSectorAction({
      actionId: activeSectorActionId,
      systemId: selectedSystemId,
    });
  }

  async function updateActionPreviews(): Promise<void> {
    await Promise.all([updateSectorActionPreview(), updatePowerPreview()]);
  }

  async function applySectorCommand(): Promise<void> {
    if (!activeSectorActionId || !selectedSystemId || !currentSectorActionPreview?.valid) {
      return;
    }

    const response = await simClient.api.applySectorAction({
      actionId: activeSectorActionId,
      systemId: selectedSystemId,
    });
    const applied = applyTransportUpdate(currentSnapshot, response.update);
    currentSnapshot = applied.snapshot;
    lastSectorActionReceipt = response.receipt;
    latestWorkerDiagnostics = applied.diagnostics;
    markRenderersDirty(applied.changedDomains, applied.fullSync);
    selectedSystemId = normalizeSelectedSystemId(selectedSystemId, currentSnapshot.state);
    selectedEntityId = normalizeSelectedEntityId(
      selectedEntityId,
      getActiveSystem(currentSnapshot.state),
    );
    syncRenderers(true);
    sectorRenderer.triggerCommandFeedback(response.receipt);
    await updateActionPreviews();
    publishDiagnostics();
    await refreshUi(applied.changedDomains, applied.fullSync);
  }

  async function applyActivePower(): Promise<void> {
    const detailedState = getActiveSystem(currentSnapshot.state);

    if (
      viewMode === "sector" ||
      !activePowerId ||
      !selectedEntityId ||
      !detailedState ||
      !currentPowerPreview?.valid
    ) {
      return;
    }

    const targetKind = getSelectedTargetKind(selectedEntityId, detailedState);

    if (!targetKind) {
      return;
    }

    const response = await simClient.api.applyGodPower({
      powerId: activePowerId,
      targetId: selectedEntityId,
      targetKind,
    });

    const applied = applyTransportUpdate(currentSnapshot, response.update);
    currentSnapshot = applied.snapshot;
    lastPowerReceipt = response.receipt;
    latestWorkerDiagnostics = applied.diagnostics;
    markRenderersDirty(applied.changedDomains, applied.fullSync);
    selectedSystemId = normalizeSelectedSystemId(selectedSystemId, currentSnapshot.state);
    selectedEntityId = normalizeSelectedEntityId(
      selectedEntityId,
      getActiveSystem(currentSnapshot.state),
    );
    syncRenderers(true);
    systemRenderer.triggerPowerFeedback(response.receipt);

    if (viewMode === "battle" && currentBattleId) {
      currentBattlePayload = await simClient.api.requestBattleExpansion(currentBattleId);

      if (!currentBattlePayload) {
        exitBattleMode();
      }
    }

    await updateActionPreviews();
    publishDiagnostics();
    await refreshUi(applied.changedDomains, applied.fullSync);
  }

  async function enterSystemView(systemId: string): Promise<void> {
    const update = await simClient.api.enterSystem(systemId);
    const applied = applyTransportUpdate(currentSnapshot, update);
    currentSnapshot = applied.snapshot;
    latestWorkerDiagnostics = applied.diagnostics;
    markRenderersDirty(applied.changedDomains, applied.fullSync);
    selectedSystemId = normalizeSelectedSystemId(systemId, currentSnapshot.state);
    selectedEntityId = normalizeSelectedEntityId(
      selectedEntityId,
      getActiveSystem(currentSnapshot.state),
    );
    currentBattleId = null;
    currentBattlePayload = null;
    viewMode = "system";
    syncRenderers(true);
    await updateActionPreviews();
    publishDiagnostics();
    await refreshUi(applied.changedDomains, applied.fullSync);
  }

  async function enterBattleMode(battleId: string): Promise<void> {
    const payload = await simClient.api.requestBattleExpansion(battleId);
    const detailedState = getActiveSystem(currentSnapshot.state);
    const battle = detailedState?.battles.find((entry) => entry.id === battleId);

    if (!payload || !battle) {
      return;
    }

    currentBattleId = battleId;
    currentBattlePayload = payload;
    viewMode = "battle";
    const renderer = await ensureBattleRenderer();
    renderer.setBattle(
      payload,
      battle.battleState === "resolved" || battle.battleState === "archived"
        ? "replay"
        : "live",
    );
    syncRenderers();
    publishDiagnostics();
    await refreshUi(["activeSystemBattles"], true);
  }

  function exitBattleMode(): void {
    viewMode = "system";
    currentBattleId = null;
    currentBattlePayload = null;
    battlePayloadDirty = true;
    syncRenderers(true);
    void refreshUi(["activeSystemBattles"], true);
  }

  function syncRenderers(force = false): void {
    if ((force || sectorRendererDirty) && (force || viewMode === "sector")) {
      sectorRenderer.setSector(currentSnapshot.state);
      sectorRenderer.setSelectedSystem(selectedSystemId);
      sectorRendererDirty = false;
    }

    const detailedState = getActiveSystem(currentSnapshot.state);

    if (detailedState && (force || systemRendererDirty) && (force || viewMode === "system")) {
      systemRenderer.setSystem(detailedState);
      systemRenderer.setHistoricalMarkers(
        currentSnapshot.state.aftermathMarkers.filter(
          (marker) => marker.systemId === detailedState.id,
        ),
      );
      systemRenderer.setSelectedEntity(selectedEntityId);
      systemRendererDirty = false;
    } else if (!detailedState) {
      systemRenderer.setHistoricalMarkers([]);
      systemRendererDirty = false;
    }

    sectorRenderer.setVisible(viewMode === "sector");
    systemRenderer.setVisible(viewMode === "system");
    battleRenderer?.setVisible(viewMode === "battle");
  }

  async function refreshUi(
    changedDomains: readonly UniversePatchDomain[] = ["fullSync"],
    forceAll = false,
  ): Promise<void> {
    selectedSystemId = normalizeSelectedSystemId(selectedSystemId, currentSnapshot.state);
    const detailedState = getActiveSystem(currentSnapshot.state);
    selectedEntityId = normalizeSelectedEntityId(selectedEntityId, detailedState);
    syncRenderers();
    shell.root.dataset.viewMode = viewMode;
    setTextIfChanged(shell.viewModeLabel, getViewModeLabel(viewMode));
    setHtmlIfChanged(
      shell.systemStrip,
      renderSystemStrip(currentSnapshot.state, selectedSystemId, viewMode),
    );
    const workerHistoryDirty = hasChangedDomain(changedDomains, HISTORY_RENDER_DOMAINS);
    const sectorPanelDirty =
      forceAll ||
      hasChangedDomain(changedDomains, [
        "fullSync",
        "sectorSystems",
        "sectorFactions",
        "sectorDiplomacy",
        "sectorArchive",
      ]);
    const systemPanelDirty =
      forceAll ||
      hasChangedDomain(changedDomains, [
        "fullSync",
        "activeSystemStatic",
        "activeSystemColonies",
        "activeSystemTrade",
        "activeSystemFactions",
        "activeSystemDiplomacy",
        "activeSystemFleets",
        "activeSystemBattles",
        "activeSystemModifiers",
        "sectorArchive",
      ]);

    const energyStable = detailedState
      ? detailedState.stations.filter((station) => station.energyProduction >= station.energyDemand)
          .length
      : 0;
    const shortageCount =
      viewMode === "sector"
        ? currentSnapshot.state.history.filter((event) => event.severity !== "info").length
        : detailedState?.history.filter((event) => event.severity !== "info").length ?? 0;
    const fleetCount = detailedState?.fleets.length ?? currentSnapshot.state.transits.length;
    const climate =
      viewMode === "sector"
        ? describeSectorClimate(currentSnapshot.state.diplomacy[0])
        : describeConflictClimate(detailedState?.diplomacy[0]);
    const currentBattle =
      detailedState && viewMode !== "sector"
        ? getRelevantBattle(selectedEntityId, detailedState)
        : null;
    const overlay = detailedState
      ? renderBattleOverlay(currentBattle, currentBattlePayload, detailedState)
      : {
          title: "No active battle",
          summary: "Enter a system to inspect local battle records.",
          body: `<p class="inspector-empty">Sector view tracks conflicts at headline scale only.</p>`,
        };
    const activePower = activePowerId
      ? godPowers.find((power) => power.id === activePowerId) ?? null
      : null;
    const powerPreview = renderPowerPreviewDetails(
      activePower,
      currentPowerPreview,
      viewMode === "sector" || !detailedState,
    );
    const sectorActionPreview = renderSectorActionPreview(currentSectorActionPreview);

    if (viewMode === "sector") {
      setTextIfChanged(shell.statusTitle, currentSnapshot.state.name);
      setTextIfChanged(
        shell.statusSummary,
        `${currentSnapshot.state.systems.length} systems / ${currentSnapshot.state.transits.length} transits / ${shortageCount} alerts / ${currentSnapshot.state.legends.length} legends. ${climate}.`,
      );
      setHtmlIfChanged(
        shell.statusMetrics,
        renderSectorStatusMetrics(
          currentSnapshot.state,
          selectedSystemId,
          currentScale,
          activePower?.displayName ?? null,
        ),
      );
      if (sectorPanelDirty) {
        setHtmlIfChanged(
          shell.factionBody,
          renderSectorFactionSummaryPanel(currentSnapshot.state),
        );
        setHtmlIfChanged(
          shell.inspectorBody,
          renderSectorInspectorPanel(selectedSystemId, currentSnapshot.state),
        );
      }
      if (forceAll || workerHistoryDirty) {
        setHtmlIfChanged(
          shell.eventsList,
          historyMode === "feed"
            ? renderEventFeed(currentSnapshot.state.history, currentSnapshot.state.factions)
            : renderHistoryBrowser(currentSnapshot.state, historyFilters),
        );
      }
    } else if (detailedState) {
      setTextIfChanged(shell.statusTitle, detailedState.name);
      setTextIfChanged(
        shell.statusSummary,
        `${detailedState.colonies.length} colonies / ${fleetCount} fleets / ${energyStable} stable hubs / ${shortageCount} warnings. ${climate}.`,
      );
      setHtmlIfChanged(
        shell.statusMetrics,
        renderSystemStatusMetrics(
          detailedState,
          selectedEntityId,
          currentScale,
          activePower?.displayName ?? null,
        ),
      );
      if (systemPanelDirty) {
        setHtmlIfChanged(shell.factionBody, renderFactionSummaryPanel(detailedState));
        setHtmlIfChanged(
          shell.inspectorBody,
          renderInspectorPanel(selectedEntityId, detailedState, currentSnapshot.state),
        );
      }
      if (forceAll || workerHistoryDirty) {
        setHtmlIfChanged(
          shell.eventsList,
          historyMode === "feed"
            ? renderEventFeed(detailedState.history, detailedState.factions)
            : renderHistoryBrowser(currentSnapshot.state, historyFilters),
        );
      }
    }
    setTextIfChanged(shell.battleTitle, overlay.title);
    setTextIfChanged(shell.battleSummary, overlay.summary);
    setHtmlIfChanged(shell.battleBody, overlay.body);
    setTextIfChanged(shell.powerPreviewTitle, powerPreview.title);
    setTextIfChanged(shell.powerPreviewSummary, powerPreview.summary);
    setHtmlIfChanged(shell.powerPreviewDetails, powerPreview.details);
    setHtmlIfChanged(shell.powerStatus, renderGodPowerReceipt(lastPowerReceipt));
    setTextIfChanged(shell.sectorActionPreviewTitle, sectorActionPreview.title);
    setTextIfChanged(shell.sectorActionPreviewSummary, sectorActionPreview.summary);
    setHtmlIfChanged(shell.sectorActionPreviewDetails, sectorActionPreview.details);
    sectorRenderer.setCommandPreview(currentSectorActionPreview);
    shell.lowResToggle.textContent = `Low-res ${lowResolutionMode ? "on" : "off"}`;
    shell.lowResToggle.dataset.active = String(lowResolutionMode);
    shell.tradeOverlayToggle.textContent = `Trade ${tradeOverlayVisible ? "on" : "off"}`;
    shell.tradeOverlayToggle.dataset.active = String(tradeOverlayVisible);
    shell.tradeOverlayToggle.disabled = viewMode === "sector";
    shell.sectorToggle.disabled = viewMode === "sector";
    shell.sectorToggle.textContent = viewMode === "sector" ? "Map" : "Map";
    shell.systemToggle.disabled = viewMode !== "sector" || !selectedSystemId;
    shell.systemToggle.textContent =
      viewMode === "sector"
        ? `Enter ${currentSnapshot.state.systems.find((summary) => summary.id === selectedSystemId)?.name ?? "System"}`
        : detailedState?.name ?? "System";
    shell.battleOverlay.hidden = viewMode === "sector" || (viewMode !== "battle" && !currentBattle);
    shell.battleToggle.disabled =
      viewMode === "sector" || (!currentBattle && viewMode !== "battle");
    shell.battleToggle.textContent =
      viewMode === "battle"
        ? "Exit Battle"
        : currentBattle
          ? "Battle"
          : "Battle";
    shell.sectorViewport.hidden = viewMode !== "sector";
    shell.battleViewport.hidden = viewMode !== "battle";
    shell.systemViewport.hidden = viewMode !== "system";
    shell.powerApplyButton.disabled = viewMode === "sector" || !currentPowerPreview?.valid;
    shell.powerApplyButton.textContent = activePower
      ? `Apply ${activePower.displayName}`
      : "Apply Power";
    shell.powerCancelButton.disabled = !activePowerId;
    shell.sectorActionApplyButton.disabled = !currentSectorActionPreview?.valid;
    shell.sectorActionApplyButton.textContent = currentSectorActionPreview
      ? `Issue ${currentSectorActionPreview.actionName}`
      : "Issue Command";
    shell.sectorActionCancelButton.disabled = !activeSectorActionId;
    setHtmlIfChanged(shell.sectorActionStatus, renderSectorActionReceipt(lastSectorActionReceipt));
    for (const [actionId, button] of sectorActionButtons) {
      button.disabled = !selectedSystemId;
      button.dataset.active = String(actionId === activeSectorActionId);
    }
    systemRenderer.setPowerPreview(viewMode === "sector" ? null : currentPowerPreview);
    shell.historyFeedTab.dataset.active = String(historyMode === "feed");
    shell.historyArchiveTab.dataset.active = String(historyMode === "archive");
    shell.historyScopeFilter.disabled = historyMode !== "archive";
    shell.historyImportanceFilter.disabled = historyMode !== "archive";
    shell.historyScopeFilter.value = historyFilters.scope;
    shell.historyImportanceFilter.value = historyFilters.importance;

    for (const [key, button] of shell.timeScaleButtons) {
      button.dataset.active = String(key === currentScale);
    }

    for (const [powerId, button] of powerButtons) {
      button.dataset.active = String(powerId === activePowerId);
      const power = godPowers.find((entry) => entry.id === powerId);
      const cooldownRemaining = power && detailedState
        ? getPowerCooldownRemainingHours(detailedState, power)
        : 0;
      button.disabled = false;
      button.textContent =
        cooldownRemaining > 0
          ? `${power?.displayName ?? powerId} (${(cooldownRemaining / 24).toFixed(1)}d)`
          : power?.displayName ?? powerId;
    }
  }
}
