import type { SectorUniverseState } from "../../core/gen/sectorTypes";
import type {
  HistoryArchiveEntry,
  HistoryChainRecord,
  HistoryScope,
  LegendRecord,
} from "../../core/history/historyTypes";
import {
  formatHistoryImportanceLabel,
  formatHistoryScopeLabel,
  formatHistoryStatusLabel,
  getHistoryImportanceBand,
} from "../../core/history/historyArchive";

export type HistoryBrowserScopeFilter =
  | "all"
  | "legend"
  | "chain"
  | "power"
  | "conflict"
  | "economy"
  | "unrest"
  | "ruin"
  | HistoryScope;
export type HistoryBrowserImportanceFilter = "all" | "notable" | "legendary";

export interface HistoryBrowserFilters {
  scope: HistoryBrowserScopeFilter;
  importance: HistoryBrowserImportanceFilter;
}

interface TimelineCard {
  kind: "legend" | "chain" | "entry";
  timeHours: number;
  importance: number;
  scopeLabel: string;
  summaryLabel: string;
  statusLabel: string;
  systemId?: string;
  entityId?: string;
  title: string;
  detail: string;
  tags: string[];
  markers: string[];
}

function formatTimeline(hours: number): string {
  const days = hours / 24;
  if (days < 1) {
    return `Hour ${hours.toFixed(0)}`;
  }

  return `Day ${days.toFixed(1)}`;
}

function isLegend(entry: LegendRecord | HistoryChainRecord | HistoryArchiveEntry): entry is LegendRecord {
  return "legendId" in entry;
}

function isChain(entry: LegendRecord | HistoryChainRecord | HistoryArchiveEntry): entry is HistoryChainRecord {
  return "chainId" in entry && !("historyEntryId" in entry) && !("legendId" in entry);
}

function tagMatchesCategory(tags: readonly string[], category: Exclude<HistoryBrowserScopeFilter, HistoryScope | "all" | "legend" | "chain">): boolean {
  const tagSet = new Set(tags);

  switch (category) {
    case "power":
      return tagSet.has("power");
    case "conflict":
      return ["battle", "war", "conflict", "blockade", "skirmish", "victory", "pyrrhic"].some((tag) =>
        tagSet.has(tag),
      );
    case "economy":
      return [
        "trade",
        "resource",
        "oreBloom",
        "scarcity",
        "shortage",
        "food",
        "energy",
        "prosperity",
        "black-market",
        "research",
      ].some((tag) => tagSet.has(tag));
    case "unrest":
      return [
        "unrest",
        "revolt",
        "separatism",
        "loyalty",
        "migration",
        "labor",
      ].some((tag) => tagSet.has(tag));
    case "ruin":
      return ["ruinSite", "wreckField", "collapse", "pyrrhic", "orbit", "solarFlare"].some((tag) =>
        tagSet.has(tag),
      );
    default:
      return false;
  }
}

function getChainEntries(
  state: SectorUniverseState,
  chain: HistoryChainRecord,
): HistoryArchiveEntry[] {
  return chain.relatedEntryIds
    .map((entryId) => state.historyArchive.find((entry) => entry.historyEntryId === entryId))
    .filter((entry): entry is HistoryArchiveEntry => Boolean(entry));
}

function collectChainTags(state: SectorUniverseState, chain: HistoryChainRecord): string[] {
  return [...new Set(getChainEntries(state, chain).flatMap((entry) => entry.tags))];
}

function matchesScope(
  state: SectorUniverseState,
  scope: HistoryBrowserScopeFilter,
  entry: LegendRecord | HistoryChainRecord | HistoryArchiveEntry,
): boolean {
  if (scope === "all") {
    return true;
  }

  if (scope === "legend") {
    return isLegend(entry);
  }

  if (scope === "chain") {
    return isChain(entry);
  }

  if (scope === "power" || scope === "conflict" || scope === "economy" || scope === "unrest" || scope === "ruin") {
    if (isLegend(entry)) {
      return tagMatchesCategory(entry.tags, scope) || (scope === "ruin" && entry.producedVisibleScarOrRuin);
    }

    if (isChain(entry)) {
      const chainTags = collectChainTags(state, entry);
      return tagMatchesCategory(chainTags, scope);
    }

    return tagMatchesCategory(entry.tags, scope) || (scope === "ruin" && entry.aftermathEligible);
  }

  if (isLegend(entry)) {
    return entry.scope === scope || entry.locationScope === scope;
  }

  if (isChain(entry)) {
    return entry.mainScope === scope;
  }

  return entry.scope === scope;
}

function matchesImportance(
  importance: HistoryBrowserImportanceFilter,
  entry: LegendRecord | HistoryChainRecord | HistoryArchiveEntry,
): boolean {
  if (importance === "all") {
    return true;
  }

  if (importance === "legendary") {
    return entry.importance >= 7.5;
  }

  return entry.importance >= 4;
}

function renderJumpButton(
  systemId: string | undefined,
  entityId: string | undefined,
): string {
  if (!systemId && !entityId) {
    return "";
  }

  return `
    <button
      class="control-button history-jump-button"
      type="button"
      data-history-system-id="${systemId ?? ""}"
      data-history-entity-id="${entityId ?? ""}"
    >
      Jump
    </button>
  `;
}

function renderChronicleSummary(state: SectorUniverseState): string {
  const chronicle = state.sectorChronicle;
  const topLegends = state.legends
    .slice()
    .sort((left, right) => right.importance - left.importance)
    .slice(0, 3);
  const topChains = state.historyChains
    .slice()
    .sort((left, right) => right.importance - left.importance)
    .slice(0, 3);
  const topMarkers = state.aftermathMarkers
    .slice()
    .sort((left, right) => right.createdAtHours - left.createdAtHours)
    .slice(0, 3);

  return `
    <li class="event-card legend-card" data-severity="major">
      <p class="event-title">Sector Chronicle</p>
      <p class="event-detail">${chronicle.summary}</p>
      <p class="panel-subtitle" style="margin:0.35rem 0 0">${chronicle.identitySummary}</p>
      <div class="inspector-tag-row">
        ${chronicle.knownForTags.slice(0, 5).map((tag) => `<span class="inspector-tag">${tag}</span>`).join("")}
      </div>
      <p class="panel-subtitle" style="margin:0.5rem 0 0">
        ${state.legends.length} legends / ${state.historyChains.length} chains / ${state.aftermathMarkers.length} scars / ${state.historyArchive.length} archived entries
      </p>
      ${
        topLegends.length > 0
          ? `<p class="event-detail" style="margin-top:0.5rem">Defining legend: <strong>${topLegends[0]!.generatedName}</strong></p>`
          : ""
      }
      ${
        topChains.length > 0
          ? `<p class="event-detail">Dominant arc: <strong>${topChains[0]!.title}</strong></p>`
          : ""
      }
      ${
        topMarkers.length > 0
          ? `<p class="event-detail">Most visible scar: <strong>${topMarkers[0]!.description}</strong></p>`
          : ""
      }
    </li>
  `;
}

export function renderHistoryBrowser(
  state: SectorUniverseState,
  filters: HistoryBrowserFilters,
): string {
  const timeline = buildTimeline(state, filters);
  const placesOfInterest = rankPlacesOfInterest(state).slice(0, 4);

  if (timeline.length === 0) {
    return `
      ${renderChronicleSummary(state)}
      ${renderPlacesOfInterest(placesOfInterest)}
      <li class="event-card" data-severity="info">
        <p class="event-title">No matching archive entries</p>
        <p class="event-detail">Let the simulation run longer or widen the filters to build a stronger chronicle.</p>
      </li>
    `;
  }

  return [renderChronicleSummary(state), renderPlacesOfInterest(placesOfInterest), ...timeline.map(renderTimelineCard)].join("");
}

function renderPlacesOfInterest(places: RankedPlaceOfInterest[]): string {
  return `
    <li class="event-card legend-card" data-severity="major">
      <p class="event-title">Places Of Interest</p>
      <p class="event-detail">Legendary, scarred, ruined, and salvage-worthy systems that deserve a closer look.</p>
      ${
        places.length > 0
          ? `<div class="poi-grid poi-grid-compact">
              ${places
                .map(
                  (place) => `
                    <div class="poi-card">
                      <div class="poi-card-header">
                        <div>
                          <p class="event-title">${place.title}</p>
                          <p class="panel-subtitle" style="margin:0.2rem 0 0">${place.kindLabel}</p>
                        </div>
                        <span class="poi-score">${place.score.toFixed(1)}</span>
                      </div>
                      <p class="event-detail">${place.summary}</p>
                      <div class="inspector-tag-row">
                        ${place.tags.slice(0, 3).map((tag) => `<span class="inspector-tag">${tag}</span>`).join("")}
                      </div>
                      <div class="history-entry-footer">
                        <span class="event-time">${place.relevanceLabel}</span>
                        ${renderJumpButton(place.systemId, undefined)}
                      </div>
                    </div>
                  `,
                )
                .join("")}
            </div>`
          : `<p class="inspector-empty">No standout historical hotspots have formed in this chronicle yet.</p>`
      }
    </li>
  `;
}

interface RankedPlaceOfInterest {
  systemId: string;
  title: string;
  summary: string;
  kindLabel: string;
  relevanceLabel: string;
  score: number;
  tags: string[];
}

function rankPlacesOfInterest(state: SectorUniverseState): RankedPlaceOfInterest[] {
  return state.sectorChronicle.pointsOfInterest
    .map((point) => ({
      systemId: point.systemId,
      title: point.systemName,
      summary: point.summary,
      kindLabel: formatPointCategoryLabel(point.category),
      relevanceLabel: formatPointRelevanceLabel(point.category),
      score: point.score,
      tags: point.tags.slice(0, 4),
    }))
    .sort((left, right) => right.score - left.score || left.title.localeCompare(right.title));
}

function formatPointCategoryLabel(
  category: SectorUniverseState["sectorChronicle"]["pointsOfInterest"][number]["category"],
): string {
  switch (category) {
    case "legendarySystem":
      return "Legendary hotspot";
    case "scarredSystem":
      return "Scarred system";
    case "salvageProspect":
      return "Salvage prospect";
    case "relicSite":
      return "Relic site";
    case "historicBattlefield":
      return "Historic battlefield";
    case "miracleSite":
      return "Miracle or curse site";
    default:
      return "Volatile heritage";
  }
}

function formatPointRelevanceLabel(
  category: SectorUniverseState["sectorChronicle"]["pointsOfInterest"][number]["category"],
): string {
  switch (category) {
    case "legendarySystem":
      return "legendary";
    case "scarredSystem":
      return "scarred";
    case "salvageProspect":
      return "salvage-rich";
    case "relicSite":
      return "relic-rich";
    case "historicBattlefield":
      return "battle legacy";
    case "miracleSite":
      return "power echo";
    default:
      return "historic hazard";
  }
}

function buildTimeline(
  state: SectorUniverseState,
  filters: HistoryBrowserFilters,
): TimelineCard[] {
  const legendCards = state.legends
    .filter(
      (legend) =>
        matchesScope(state, filters.scope, legend) && matchesImportance(filters.importance, legend),
    )
    .map((legend) => {
      const markers = state.aftermathMarkers.filter((marker) =>
        legend.resultingMarkerIds.includes(marker.markerId),
      );

      return {
        kind: "legend" as const,
        timeHours: legend.endTimeHours,
        importance: legend.importance,
        scopeLabel: legend.scopeLabel,
        summaryLabel: `Legend / ${formatHistoryScopeLabel(legend.scope)}`,
        statusLabel: "Legendary",
        systemId: legend.systemId,
        entityId: legend.locationId,
        title: legend.generatedName,
        detail: legend.shortSummary,
        tags: legend.tags,
        markers: markers.map((marker) => marker.description),
      };
    });

  const chainCards = filters.scope === "legend"
    ? []
    : state.historyChains
        .filter(
          (chain) =>
            matchesScope(state, filters.scope, chain) &&
            matchesImportance(filters.importance, chain),
        )
        .map((chain) => {
          const relatedLegend = state.legends.find((legend) => legend.originChainId === chain.chainId);
          const markers = state.aftermathMarkers.filter((marker) => marker.relatedChainId === chain.chainId);

          return {
            kind: "chain" as const,
            timeHours: chain.latestUpdateHours,
            importance: chain.importance,
            scopeLabel: chain.mainScopeLabel,
            summaryLabel: `${formatHistoryScopeLabel(chain.mainScope)} arc`,
            statusLabel: formatHistoryStatusLabel(chain.currentStatus),
            systemId: chain.systemId,
            entityId: chain.primaryLocationId,
            title: chain.title,
            detail: chain.shortSummary,
            tags: collectChainTags(state, chain),
            markers: [
              ...(relatedLegend ? [relatedLegend.generatedName] : []),
              ...markers.map((marker) => marker.description),
            ],
          };
        });

  const entryCards = filters.scope === "legend" || filters.scope === "chain"
    ? []
    : state.historyArchive
        .filter(
          (entry) =>
            matchesScope(state, filters.scope, entry) &&
            matchesImportance(filters.importance, entry),
        )
        .map((entry) => ({
          kind: "entry" as const,
          timeHours: entry.timestampHours,
          importance: entry.importance,
          scopeLabel: entry.scopeLabel,
          summaryLabel: `${formatHistoryScopeLabel(entry.scope)} / ${formatHistoryStatusLabel(entry.status)}`,
          statusLabel: `${formatHistoryImportanceLabel(entry.importance)} / ${entry.archiveTier}`,
          systemId: entry.systemId,
          entityId: entry.involvedEntityIds[0],
          title: entry.title,
          detail: entry.explanation,
          tags: entry.tags,
          markers: entry.aftermathEligible ? ["leaves a scar"] : [],
        }));

  return [...legendCards, ...chainCards, ...entryCards]
    .sort(
      (left, right) =>
        right.timeHours - left.timeHours ||
        right.importance - left.importance ||
        left.title.localeCompare(right.title),
    )
    .slice(0, 24);
}

function renderTimelineCard(card: TimelineCard): string {
  const importanceBand = getHistoryImportanceBand(card.importance);
  const badgeClass =
    card.kind === "legend" || importanceBand === "legendary"
      ? "major"
      : importanceBand === "notable"
        ? "warning"
        : "info";
  const cardClass =
    card.kind === "legend"
      ? "event-card legend-card"
      : card.kind === "chain"
        ? "event-card chain-card"
        : "event-card";
  const tagMarkup = card.tags
    .slice(0, 4)
    .map((tag) => `<span class="inspector-tag">${tag.replace(/-/g, " ")}</span>`)
    .join("");
  const markerMarkup = card.markers
    .slice(0, 2)
    .map((marker) => `<span class="inspector-tag">${marker}</span>`)
    .join("");

  return `
    <li class="${cardClass}" data-severity="${badgeClass}">
      <p class="event-title">${card.title}</p>
      <p class="panel-subtitle" style="margin:0.3rem 0 0">
        ${card.summaryLabel} / ${card.scopeLabel} / ${card.statusLabel}
      </p>
      <p class="event-detail">${card.detail}</p>
      <div class="inspector-tag-row">
        ${tagMarkup}
        ${markerMarkup}
      </div>
      <div class="history-entry-footer">
        <span class="event-time">${formatTimeline(card.timeHours)}</span>
        ${renderJumpButton(card.systemId, card.entityId)}
      </div>
    </li>
  `;
}
