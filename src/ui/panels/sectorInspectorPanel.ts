import type { SectorUniverseState } from "../../core/gen/sectorTypes";

function formatPopulation(population: number): string {
  return population.toLocaleString();
}

function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

export function renderSectorInspectorPanel(
  selectedSystemId: string | null,
  state: SectorUniverseState,
): string {
  if (!selectedSystemId) {
    return `
      <p class="inspector-empty">
        Select a star system on the sector map to inspect its strategic pressures, dominant factions, and recent headlines.
      </p>
    `;
  }

  const summary = state.systems.find((entry) => entry.id === selectedSystemId);

  if (!summary) {
    return `<p class="inspector-empty">That system summary is no longer available.</p>`;
  }

  const dominantFaction = summary.factionPresence[0]
    ? state.factions.find((faction) => faction.id === summary.factionPresence[0]!.factionId)
    : null;
  const recentEvents = summary.recentHeadlines.slice(0, 4);
  const legends = summary.legendIds
    .map((legendId) => state.legends.find((legend) => legend.legendId === legendId))
    .filter((legend): legend is NonNullable<typeof legend> => Boolean(legend))
    .slice(0, 3);
  const chains = summary.chainIds
    .map((chainId) => state.historyChains.find((chain) => chain.chainId === chainId))
    .filter((chain): chain is NonNullable<typeof chain> => Boolean(chain))
    .slice(0, 3);
  const markers = summary.aftermathMarkerIds
    .map((markerId) => state.aftermathMarkers.find((marker) => marker.markerId === markerId))
    .filter((marker): marker is NonNullable<typeof marker> => Boolean(marker))
    .slice(0, 3);
  const ruins = summary.ruinMarkerIds
    .map((markerId) => state.aftermathMarkers.find((marker) => marker.markerId === markerId))
    .filter((marker): marker is NonNullable<typeof marker> => Boolean(marker))
    .slice(0, 3);
  const risingFactions = state.sectorChronicle.risingFactionIds
    .map((factionId) => state.factions.find((faction) => faction.id === factionId))
    .filter((faction): faction is NonNullable<typeof faction> => Boolean(faction));
  const decliningFactions = state.sectorChronicle.decliningFactionIds
    .map((factionId) => state.factions.find((faction) => faction.id === factionId))
    .filter((faction): faction is NonNullable<typeof faction> => Boolean(faction));
  const placesOfInterest = state.sectorChronicle.pointsOfInterest.slice(0, 5);

  return `
    <article>
      <h3 class="inspector-title">${summary.name}</h3>
      <p class="inspector-category">${summary.systemType}</p>
      <p>
        ${summary.name} is currently ${summary.detailCacheState === "active" ? "running in full detail" : summary.detailCacheState === "cached" ? "held in recent cache" : "running in summarized background simulation"}.
      </p>

      <section class="inspector-section">
        <h4>Strategic State</h4>
        <dl class="inspector-grid">
          <div>
            <dt>Population</dt>
            <dd>${formatPopulation(summary.totalPopulation)}</dd>
          </div>
          <div>
            <dt>Colonies</dt>
            <dd>${summary.colonyCount}</dd>
          </div>
          <div>
            <dt>Stations</dt>
            <dd>${summary.stationCount}</dd>
          </div>
          <div>
            <dt>Dominant Faction</dt>
            <dd>${dominantFaction ? `<span style="color:${dominantFaction.color}">${dominantFaction.name}</span>` : "unclaimed"}</dd>
          </div>
          <div>
            <dt>Prosperity</dt>
            <dd>${formatPercent(summary.prosperity)}</dd>
          </div>
          <div>
            <dt>Instability</dt>
            <dd>${formatPercent(summary.instability)}</dd>
          </div>
          <div>
            <dt>Conflict</dt>
            <dd>${summary.conflictState}</dd>
          </div>
          <div>
            <dt>Trade Weight</dt>
            <dd>${formatPercent(summary.tradeImportance)}</dd>
          </div>
          <div>
            <dt>Resource Richness</dt>
            <dd>${formatPercent(summary.resourceRichness)}</dd>
          </div>
          <div>
            <dt>Habitability</dt>
            <dd>${formatPercent(summary.habitability)}</dd>
          </div>
        </dl>
      </section>

      <section class="inspector-section">
        <h4>Faction Presence</h4>
        <div class="pop-group-list">
          ${summary.factionPresence
            .slice(0, 3)
            .map((presence) => {
              const faction = state.factions.find((entry) => entry.id === presence.factionId);
              return `
                <div class="pop-group-card">
                  <strong style="color:${faction?.color ?? "#ffffff"}">${faction?.name ?? presence.factionId}</strong>
                  <span>influence ${presence.influence.toFixed(2)}</span>
                  <span>${presence.colonyCount} colonies</span>
                  <span>${presence.fleetCount} fleet groups</span>
                </div>
              `;
            })
            .join("")}
        </div>
      </section>

      <section class="inspector-section">
        <h4>Places Of Interest</h4>
        ${
          placesOfInterest.length > 0
            ? `
              <div class="poi-grid">
                ${placesOfInterest
                  .map(
                    (entry) => `
                      <div class="poi-card">
                        <div class="poi-card-header">
                          <div>
                            <p class="event-title">${entry.systemName}</p>
                            <p class="panel-subtitle" style="margin:0.2rem 0 0">${entry.category.replace(/([A-Z])/g, " $1").trim()}</p>
                          </div>
                          <span class="poi-score">${entry.score.toFixed(1)}</span>
                        </div>
                        <p class="event-detail">${entry.summary}</p>
                        <div class="inspector-tag-row">
                          ${entry.tags.map((tag) => `<span class="inspector-tag">${tag}</span>`).join("")}
                        </div>
                        <div class="history-entry-footer">
                          <span class="event-time">${entry.label}</span>
                          <button
                            class="control-button history-jump-button poi-jump"
                            type="button"
                            data-history-system-id="${entry.systemId}"
                          >
                            View
                          </button>
                        </div>
                      </div>
                    `,
                  )
                  .join("")}
              </div>
            `
            : `<p class="inspector-empty">No standout historical hotspots have formed in this sector yet.</p>`
        }
      </section>

      <section class="inspector-section">
        <h4>Strategic Tags</h4>
        <div class="inspector-tag-row">
          ${summary.strategicImportanceTags.map((tag) => `<span class="inspector-tag">${tag}</span>`).join("")}
          ${summary.classTags.map((tag) => `<span class="inspector-tag">${tag}</span>`).join("")}
          ${summary.anomalyFlags.map((tag) => `<span class="inspector-tag">${tag}</span>`).join("")}
        </div>
      </section>

      <section class="inspector-section">
        <h4>Known For</h4>
        <p class="event-detail">${summary.historicalSummary}</p>
        <p class="panel-subtitle" style="margin:0.35rem 0 0">
          ${summary.legendIds.length} legends / ${summary.chainIds.length} arcs / ${summary.ruinMarkerIds.length} ruin markers
        </p>
        <div class="inspector-tag-row">
          ${summary.knownForTags.map((tag) => `<span class="inspector-tag">${tag}</span>`).join("")}
        </div>
      </section>

      <section class="inspector-section">
        <h4>Historical Gameplay Hooks</h4>
        <dl class="inspector-grid">
          <div>
            <dt>Salvage Interest</dt>
            <dd>${summary.salvageInterest.toFixed(2)}</dd>
          </div>
          <div>
            <dt>Relic Interest</dt>
            <dd>${summary.relicInterest.toFixed(2)}</dd>
          </div>
          <div>
            <dt>Historic Danger</dt>
            <dd>${summary.dangerScore.toFixed(2)}</dd>
          </div>
          <div>
            <dt>Hotspot Score</dt>
            <dd>${summary.historicalHotspotScore.toFixed(2)}</dd>
          </div>
        </dl>
        ${
          summary.historicalHooks.length > 0
            ? summary.historicalHooks
                .slice(0, 4)
                .map(
                  (hook) => `
                    <div class="event-card ${hook.sourceKind === "legend" ? "legend-card" : "chain-card"}" data-severity="${hook.sourceKind === "legend" ? "major" : "warning"}">
                      <p class="event-title">${hook.label}</p>
                      <p class="event-detail">${hook.summary}</p>
                      <p class="panel-subtitle" style="margin:0.3rem 0 0">
                        salvage ${hook.effects.salvageInterest.toFixed(2)} / relic ${hook.effects.relicInterest.toFixed(2)} / danger ${hook.effects.danger.toFixed(2)}
                      </p>
                    </div>
                  `,
                )
                .join("")
            : `<p class="inspector-empty">No historical gameplay hooks are currently active here.</p>`
        }
      </section>

      <section class="inspector-section">
        <h4>Historical Arcs</h4>
        ${
          chains.length > 0
            ? chains
                .map(
                  (chain) => `
                    <div class="event-card ${chain.legendId ? "legend-card" : "chain-card"}" data-severity="${chain.currentStatus === "ongoing" ? "warning" : chain.currentStatus === "resolved" ? "major" : "info"}">
                      <p class="event-title">${chain.title}</p>
                      <p class="panel-subtitle" style="margin:0.3rem 0 0">
                        ${chain.chainType} / ${chain.currentStatus} / importance ${chain.importance.toFixed(1)}
                      </p>
                      <p class="event-detail">${chain.shortSummary}</p>
                    </div>
                  `,
                )
                .join("")
            : `<p class="inspector-empty">No durable arc has yet crystallized around this system.</p>`
        }
      </section>

      <section class="inspector-section">
        <h4>Legends</h4>
        ${
          legends.length > 0
            ? legends
                .map(
                  (legend) => `
                    <div class="event-card" data-severity="major">
                      <p class="event-title">${legend.generatedName}</p>
                      <p class="event-detail">${legend.shortSummary}</p>
                    </div>
                  `,
                )
                .join("")
            : `<p class="inspector-empty">No sector-defining legend has been attached here yet.</p>`
        }
      </section>

      <section class="inspector-section">
        <h4>Sector Chronicle</h4>
        <p class="event-detail">${state.sectorChronicle.summary}</p>
        <div class="inspector-tag-row">
          ${state.sectorChronicle.knownForTags.map((tag) => `<span class="inspector-tag">${tag}</span>`).join("")}
        </div>
        <p class="panel-subtitle" style="margin:0.5rem 0 0">
          ${state.sectorChronicle.legendIds.length} legends / ${state.sectorChronicle.markerIds.length} scars / ${state.sectorChronicle.unstableSystemIds.length} unstable systems
        </p>
      </section>

      <section class="inspector-section">
        <h4>Resource Signals</h4>
        <div class="inspector-tag-row">
          <span class="inspector-tag">food ${formatPercent(summary.strategicResourceSummary.food)}</span>
          <span class="inspector-tag">metals ${formatPercent(summary.strategicResourceSummary.metals)}</span>
          <span class="inspector-tag">rare ${formatPercent(summary.strategicResourceSummary.rareMaterials)}</span>
          <span class="inspector-tag">energy ${formatPercent(summary.strategicResourceSummary.energy)}</span>
          <span class="inspector-tag">research ${formatPercent(summary.strategicResourceSummary.research)}</span>
        </div>
      </section>

      <section class="inspector-section">
        <h4>Active Modifiers</h4>
        ${
          summary.activeModifiers.length > 0
            ? summary.activeModifiers
                .map(
                  (modifier) => `
                    <div class="event-card" data-severity="${modifier.sourceType === "power" ? "major" : "info"}">
                      <p class="event-title">${modifier.label}</p>
                      <p class="event-detail">${modifier.reason}</p>
                      <p class="event-detail"><strong>Remaining:</strong> ${modifier.remainingHours.toFixed(0)} h</p>
                    </div>
                  `,
                )
                .join("")
            : `<p class="inspector-empty">No active sector-level modifiers are shaping this system right now.</p>`
        }
      </section>

      <section class="inspector-section">
        <h4>Recent Headlines</h4>
        ${
          recentEvents.length > 0
            ? recentEvents
                .map(
                  (event) => `
                    <div class="event-card" data-severity="${event.severity}">
                      <p class="event-title">${event.title}</p>
                      <p class="event-detail">${event.detail}</p>
                    </div>
                  `,
                )
                .join("")
            : `<p class="inspector-empty">No recent headlines are recorded for this system yet.</p>`
        }
      </section>

      <section class="inspector-section">
        <h4>Scars And Ruins</h4>
        ${
          markers.length > 0
            ? markers
                .map(
                  (marker) => `
                    <div class="event-card" data-severity="warning">
                      <p class="event-title">${marker.type.replace(/([A-Z])/g, " $1").trim()}</p>
                      <p class="event-detail">${marker.description}</p>
                    </div>
                  `,
                )
                .join("")
            : `<p class="inspector-empty">No persistent scars or ruins are attached to this system yet.</p>`
        }
        ${
          ruins.length > 0
            ? `
              <p class="panel-subtitle" style="margin:0.6rem 0 0.35rem">Ruins</p>
              ${ruins
                .map(
                  (marker) => `
                    <div class="event-card chain-card" data-severity="warning">
                      <p class="event-title">${marker.ruinCategory?.replace(/([A-Z])/g, " $1").trim() ?? "Ruin"}</p>
                      <p class="event-detail">${marker.description}</p>
                    </div>
                  `,
                )
                .join("")}
            `
            : ""
        }
      </section>

      <section class="inspector-section">
        <h4>Sector Momentum</h4>
        <div class="inspector-tag-row">
          ${
            risingFactions.length > 0
              ? risingFactions.map((faction) => `<span class="inspector-tag" style="border-color:${faction.color}">${faction.name} rising</span>`).join("")
              : `<span class="inspector-tag">No rising bloc</span>`
          }
          ${
            decliningFactions.length > 0
              ? decliningFactions.map((faction) => `<span class="inspector-tag" style="border-color:${faction.color}">${faction.name} declining</span>`).join("")
              : ""
          }
        </div>
      </section>
    </article>
  `;
}
