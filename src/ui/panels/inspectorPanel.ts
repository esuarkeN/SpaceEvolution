import { summarizeIdeologyProfile } from "../../core/shared/ideology";
import { formatSigned } from "../../core/shared/math";
import type { SectorUniverseState } from "../../core/gen/sectorTypes";
import type {
  BattleRecord,
  ColonyRecord,
  FleetRecord,
  FactionSummary,
  OrbitalBodyRecord,
  StarSystemState,
  StationRecord,
} from "../../core/gen/systemTypes";
import {
  getArchiveEntriesForLocation,
  getHistoricalContextForLocation,
  getHistoryChainsForLocation,
  getLegendsForLocation,
  getMarkersForLocation,
} from "../../core/history/historyArchive";

function formatDays(hours: number): string {
  const totalDays = hours / 24;
  return `${totalDays.toFixed(1)} days`;
}

function formatHours(hours: number): string {
  if (hours >= 24) {
    return formatDays(hours);
  }

  return `${hours.toFixed(0)} hrs`;
}

function formatModifierHours(hours: number): string {
  return hours >= 24 ? `${(hours / 24).toFixed(1)} d` : `${hours.toFixed(0)} h`;
}

function formatPercent(ratio: number): string {
  return `${(ratio * 100).toFixed(0)}%`;
}

function formatResource(current: number, capacity: number): string {
  return `${current.toFixed(1)} / ${capacity.toFixed(0)}`;
}

function formatPopulation(population: number): string {
  return population.toLocaleString();
}

function renderOwnership(owner: FactionSummary | undefined): string {
  if (!owner) {
    return "<span>Unclaimed</span>";
  }

  return `<span style="color:${owner.color}">${owner.name}</span>`;
}

function renderModifierCards(
  modifiers: Array<{
    id: string;
    label: string;
    remainingHours: number;
    reason: string;
    sourceType: string;
  }>,
): string {
  if (modifiers.length === 0) {
    return `<p class="inspector-empty">No active modifiers are shaping this target right now.</p>`;
  }

  return modifiers
    .map(
      (modifier) => `
        <div class="event-card" data-severity="${modifier.sourceType === "power" ? "major" : "info"}">
          <p class="event-title">${modifier.label}</p>
          <p class="event-detail">${modifier.reason}</p>
          <p class="event-detail"><strong>Remaining:</strong> ${formatModifierHours(modifier.remainingHours)}</p>
        </div>
      `,
    )
    .join("");
}

function renderHistoricalEchoSection(
  universeState: SectorUniverseState,
  locationIds: string[],
  systemId: string,
): string {
  const primaryLocationId = locationIds[0] ?? systemId;
  const context = getHistoricalContextForLocation(
    universeState,
    primaryLocationId,
    systemId,
  );
  const archiveEntries = uniqueById(
    locationIds.flatMap((locationId) =>
      getArchiveEntriesForLocation(universeState, locationId, 3, systemId),
    ),
    "historyEntryId",
  ).slice(0, 4);
  const chains = uniqueById(
    locationIds.flatMap((locationId) =>
      getHistoryChainsForLocation(universeState, locationId, systemId, 3),
    ),
    "chainId",
  ).slice(0, 3);
  const legends = uniqueById(
    locationIds.flatMap((locationId) =>
      getLegendsForLocation(universeState, locationId, systemId, 3),
    ),
    "legendId",
  ).slice(0, 3);
  const markers = uniqueById(
    locationIds.flatMap((locationId) =>
      getMarkersForLocation(universeState, locationId, systemId, 3),
    ),
    "markerId",
  ).slice(0, 4);
  const ruins = markers.filter((marker) => marker.aftermathClass === "ruin");
  const signals = deriveHistoricalSignals(context);

  return `
    <section class="inspector-section">
      <h4>Historical Weight</h4>
      <p class="event-detail">${context.summary}</p>
      <p class="panel-subtitle" style="margin:0.35rem 0 0">${context.identitySummary}</p>
      <div class="inspector-tag-row">
        ${context.knownForTags.map((tag) => `<span class="inspector-tag">${tag}</span>`).join("")}
      </div>
      <p class="panel-subtitle" style="margin:0.35rem 0 0">
        Chronicle tier: ${context.importanceBand}
      </p>
      <div class="historical-signal-grid">
        <div class="signal-card">
          <span class="metric-label">Salvage Interest</span>
          <span class="metric-value">${signals.salvageLabel}</span>
          <p class="panel-subtitle">${signals.salvageText}</p>
        </div>
        <div class="signal-card">
          <span class="metric-label">Relic Interest</span>
          <span class="metric-value">${signals.relicLabel}</span>
          <p class="panel-subtitle">${signals.relicText}</p>
        </div>
        <div class="signal-card">
          <span class="metric-label">Danger</span>
          <span class="metric-value">${signals.dangerLabel}</span>
          <p class="panel-subtitle">${signals.dangerText}</p>
        </div>
        <div class="signal-card">
          <span class="metric-label">Attention</span>
          <span class="metric-value">${signals.attentionLabel}</span>
          <p class="panel-subtitle">${signals.attentionText}</p>
        </div>
      </div>
      ${
        context.historicalHooks.length > 0
          ? `
            <div class="historical-hook-list">
              ${context.historicalHooks
                .slice(0, 4)
                .map(
                  (hook) => `
                    <div class="event-card ${hook.sourceKind === "legend" ? "legend-card" : "chain-card"}" data-severity="${hook.sourceKind === "legend" ? "major" : "warning"}">
                      <p class="event-title">${hook.label}</p>
                      <p class="event-detail">${hook.summary}</p>
                      <p class="panel-subtitle" style="margin:0.3rem 0 0">
                        salvage +${hook.effects.salvageInterest.toFixed(2)} / relic +${hook.effects.relicInterest.toFixed(2)} / danger +${hook.effects.danger.toFixed(2)}
                      </p>
                    </div>
                  `,
                )
                .join("")}
            </div>
          `
          : ""
      }
      ${
        context.legendNames.length > 0
          ? `
            <p class="panel-subtitle" style="margin:0.5rem 0 0">
              Legends: ${context.legendNames.join(" / ")}
            </p>
          `
          : ""
      }
      ${
        context.chainTitles.length > 0
          ? `
            <p class="panel-subtitle" style="margin:0.25rem 0 0">
              Arcs: ${context.chainTitles.join(" / ")}
            </p>
          `
          : ""
      }
      ${
        context.markerLabels.length > 0
          ? `
            <p class="panel-subtitle" style="margin:0.25rem 0 0">
              Scars: ${context.markerLabels.slice(0, 2).join(" / ")}
            </p>
          `
          : ""
      }
      ${
        chains.length > 0
          ? chains
              .map(
                (chain) => `
                  <div class="event-card chain-card" data-severity="${chain.currentStatus === "ongoing" ? "warning" : chain.currentStatus === "resolved" ? "major" : "info"}">
                    <p class="event-title">${chain.title}</p>
                    <p class="panel-subtitle" style="margin:0.3rem 0 0">
                      ${chain.chainType} / ${chain.currentStatus} / importance ${chain.importance.toFixed(1)}
                    </p>
                    <p class="event-detail">${chain.shortSummary}</p>
                  </div>
                `,
              )
              .join("")
          : ""
      }
      ${
        legends.length > 0
          ? legends
              .map(
                  (legend) => `
                    <div class="event-card" data-severity="major">
                      <p class="event-title">${legend.generatedName}</p>
                      <p class="panel-subtitle" style="margin:0.3rem 0 0">
                        ${legend.scopeLabel} / importance ${legend.importance.toFixed(1)}
                      </p>
                      <p class="event-detail">${legend.shortSummary}</p>
                    </div>
                  `,
              )
              .join("")
          : `<p class="inspector-empty">No legend has crystallized around this site yet.</p>`
      }
      ${
        markers.length > 0
          ? markers
              .map(
                (marker) => `
                  <div class="event-card ${marker.aftermathClass === "ruin" ? "chain-card" : ""}" data-severity="warning">
                    <p class="event-title">${marker.type.replace(/([A-Z])/g, " $1").trim()}</p>
                    <p class="panel-subtitle" style="margin:0.3rem 0 0">
                      ${marker.locationLabel}${marker.ruinCategory ? ` / ${marker.ruinCategory.replace(/([A-Z])/g, " $1").trim()}` : ""}
                    </p>
                    <p class="event-detail">${marker.description}</p>
                  </div>
                `,
              )
              .join("")
          : ""
      }
      ${
        ruins.length > 0
          ? `
            <p class="panel-subtitle" style="margin:0.35rem 0 0">
              Ruins: ${ruins.map((marker) => marker.description).join(" / ")}
            </p>
          `
          : ""
      }
      ${
        archiveEntries.length > 0
          ? archiveEntries
              .map(
                (entry) => `
                  <div class="event-card" data-severity="${entry.severity}">
                    <p class="event-title">${entry.title}</p>
                    <p class="panel-subtitle" style="margin:0.3rem 0 0">
                      ${entry.scopeLabel} / ${entry.status} / ${entry.archiveTier} / importance ${entry.importance.toFixed(1)}
                    </p>
                    <p class="event-detail">${entry.explanation}</p>
                  </div>
                `,
              )
              .join("")
          : ""
      }
    </section>
  `;
}

function uniqueById<TRecord extends Record<TKey, string>, TKey extends keyof TRecord>(
  records: TRecord[],
  key: TKey,
): TRecord[] {
  const byId = new Map<string, TRecord>();

  for (const record of records) {
    byId.set(record[key], record);
  }

  return [...byId.values()];
}

function deriveHistoricalSignals(context: ReturnType<typeof getHistoricalContextForLocation>): {
  salvageLabel: string;
  salvageText: string;
  relicLabel: string;
  relicText: string;
  dangerLabel: string;
  dangerText: string;
  attentionLabel: string;
  attentionText: string;
} {
  const salvageScore = context.salvageInterest;
  const relicScore = context.relicInterest;
  const dangerScore = context.dangerScore;
  const attentionScore = context.hotspotScore;

  return {
    salvageLabel: describeHistoricalSignal(salvageScore),
    salvageText: salvageScore >= 0.2
      ? `Historical damage and debris are creating salvage pull at ${salvageScore.toFixed(2)}.`
      : "The site has only light salvage pull right now.",
    relicLabel: describeHistoricalSignal(relicScore),
    relicText: relicScore >= 0.14
      ? `Legends and mythic residue are pushing relic interest to ${relicScore.toFixed(2)}.`
      : "There is some memory here, but nothing that dominates the archive yet.",
    dangerLabel: describeHistoricalSignal(dangerScore),
    dangerText: dangerScore >= 0.16
      ? `Historical trauma is still producing a danger weight of ${dangerScore.toFixed(2)}.`
      : "Historical risk is currently low, though the archive still remembers it.",
    attentionLabel: describeHistoricalSignal(attentionScore),
    attentionText: attentionScore >= 0.42
      ? `The combined hotspot score of ${attentionScore.toFixed(2)} marks this as worth watching.`
      : "Interesting, but not yet a dominant sector focus.",
  };
}

function describeHistoricalSignal(score: number): string {
  if (score >= 0.6) {
    return "High";
  }

  if (score >= 0.25) {
    return "Moderate";
  }

  return "Low";
}

function describeRelation(score: number): string {
  if (score >= 35) {
    return "cooperative";
  }

  if (score >= 10) {
    return "cautiously warm";
  }

  if (score > -10) {
    return "strained";
  }

  if (score > -35) {
    return "cold";
  }

  return "hostile";
}

function describeConflictState(conflictState: StarSystemState["diplomacy"][number]["conflictState"]): string {
  switch (conflictState) {
    case "openConflict":
      return "open conflict";
    case "skirmish":
      return "active skirmish";
    case "standoff":
      return "military standoff";
    default:
      return "nominal peace";
  }
}

export function renderInspectorPanel(
  selectedEntityId: string | null,
  state: StarSystemState,
  universeState: SectorUniverseState,
): string {
  if (!selectedEntityId) {
    return `
      <p class="inspector-empty">
        Select a planet, moon, star, station, fleet, or battle marker to inspect its orbit, current pressures, and historical context.
      </p>
    `;
  }

  const body = state.bodies.find((entry) => entry.id === selectedEntityId);
  const station = state.stations.find((entry) => entry.id === selectedEntityId);
  const fleet = state.fleets.find((entry) => entry.id === selectedEntityId);
  const battle = state.battles.find((entry) => entry.id === selectedEntityId);

  if (body) {
    return renderBodyInspector(body, state, universeState);
  }

  if (station) {
    return renderStationInspector(station, state, universeState);
  }

  if (fleet) {
    return renderFleetInspector(fleet, state, universeState);
  }

  if (battle) {
    return renderBattleInspector(battle, state, universeState);
  }

  return `<p class="inspector-empty">The selected entity is outside the current inspection layer.</p>`;
}

function renderBodyInspector(
  body: OrbitalBodyRecord,
  state: StarSystemState,
  universeState: SectorUniverseState,
): string {
  const colony = state.colonies.find((entry) => entry.locationEntityId === body.id);
  const battle = state.battles.find((entry) => entry.locationEntityId === body.id);
  const systemModifiers =
    body.kind === "star"
      ? state.systemModifiers
      : [];
  const recentPowerEvents = state.history
    .filter(
      (event) =>
        event.locationEntityId === body.id &&
        (event.sourceType === "power" || event.tags.includes("power")),
    )
    .slice(0, 3);

  return `
    <article>
      <h3 class="inspector-title">${body.name}</h3>
      <p class="inspector-category">${body.kind}</p>
      <p>${body.description}</p>
      <section class="inspector-section">
        <h4>Orbital State</h4>
        <dl class="inspector-grid">
          <div>
            <dt>Parent</dt>
            <dd>${body.parentId ?? "System barycenter"}</dd>
          </div>
          <div>
            <dt>Radius</dt>
            <dd>${body.radius.toFixed(3)} AU visual units</dd>
          </div>
          <div>
            <dt>Mass</dt>
            <dd>${body.mass.toFixed(2)} solar-relative units</dd>
          </div>
          <div>
            <dt>Luminosity</dt>
            <dd>${body.luminosity ? `${body.luminosity.toFixed(2)} sol` : "N/A"}</dd>
          </div>
          ${
            body.orbit
              ? `
          <div>
            <dt>Semi-major axis</dt>
            <dd>${body.orbit.semiMajorAxis.toFixed(2)} AU</dd>
          </div>
          <div>
            <dt>Eccentricity</dt>
            <dd>${body.orbit.eccentricity.toFixed(3)}</dd>
          </div>
          <div>
            <dt>Inclination</dt>
            <dd>${formatSigned((body.orbit.inclination * 180) / Math.PI, 2)} deg</dd>
          </div>
          <div>
            <dt>Period</dt>
            <dd>${body.orbit.orbitalPeriodDays.toFixed(1)} days</dd>
          </div>
          `
              : ""
          }
        </dl>
      </section>
      ${
        systemModifiers.length > 0
          ? `
            <section class="inspector-section">
              <h4>Active System Effects</h4>
              ${renderModifierCards(systemModifiers)}
            </section>
          `
          : ""
      }
      ${
        recentPowerEvents.length > 0
          ? `
            <section class="inspector-section">
              <h4>Recent Divine Interventions</h4>
              ${recentPowerEvents
                .map(
                  (event) => `
                    <div class="event-card" data-severity="${event.severity}">
                      <p class="event-title">${event.title}</p>
                      <p class="event-detail">${event.detail}</p>
                    </div>
                  `,
                )
                .join("")}
            </section>
          `
          : ""
      }
      ${renderHistoricalEchoSection(
        universeState,
        [body.id, colony?.id ?? ""].filter(Boolean),
        state.id,
      )}
      ${battle ? renderBattleSummarySection(battle, state) : ""}
      ${colony ? renderColonySections(colony, state) : ""}
    </article>
  `;
}

function renderStationInspector(
  station: StationRecord,
  state: StarSystemState,
  universeState: SectorUniverseState,
): string {
  const owner = state.factions.find((faction) => faction.id === station.ownerFactionId);
  const colony = state.colonies.find((entry) => entry.locationEntityId === station.id);
  const localFleets = state.fleets.filter((fleet) => fleet.currentEntityId === station.id);
  const battle = state.battles.find((entry) => entry.locationEntityId === station.id);

  return `
    <article>
      <h3 class="inspector-title">${station.name}</h3>
      <p class="inspector-category">${station.role}</p>
      <p>${station.description}</p>

      <section class="inspector-section">
        <h4>Governance</h4>
        <dl class="inspector-grid">
          <div>
            <dt>Owner</dt>
            <dd>${renderOwnership(owner)}</dd>
          </div>
          <div>
            <dt>Population</dt>
            <dd>${station.population.toLocaleString()}</dd>
          </div>
          <div>
            <dt>Orbit</dt>
            <dd>${station.orbit.semiMajorAxis.toFixed(2)} AU local</dd>
          </div>
          <div>
            <dt>Cycle</dt>
            <dd>${formatDays(station.orbit.orbitalPeriodDays * 24)}</dd>
          </div>
        </dl>
      </section>

      <section class="inspector-section">
        <h4>Solar Economy</h4>
        <dl class="inspector-grid">
          <div>
            <dt>Solar Flux</dt>
            <dd>${station.solarFlux.toFixed(2)}x</dd>
          </div>
          <div>
            <dt>Energy Balance</dt>
            <dd>${formatSigned(station.energyProduction - station.energyDemand, 2)}</dd>
          </div>
          <div>
            <dt>Generation</dt>
            <dd>${station.energyProduction.toFixed(2)} / hr</dd>
          </div>
          <div>
            <dt>Demand</dt>
            <dd>${station.energyDemand.toFixed(2)} / hr</dd>
          </div>
          <div>
            <dt>Energy Stores</dt>
            <dd>${formatResource(station.stores.energy, station.capacities.energy)}</dd>
          </div>
          <div>
            <dt>Reserve Health</dt>
            <dd>${formatPercent(station.stores.energy / station.capacities.energy)}</dd>
          </div>
        </dl>
      </section>

      <section class="inspector-section">
        <h4>Resources</h4>
        <dl class="inspector-grid">
          <div>
            <dt>Food</dt>
            <dd>${formatResource(station.stores.food, station.capacities.food)}</dd>
          </div>
          <div>
            <dt>Components</dt>
            <dd>${formatResource(station.stores.components, station.capacities.components)}</dd>
          </div>
          <div>
            <dt>Fuel</dt>
            <dd>${formatResource(station.stores.fuel, station.capacities.fuel)}</dd>
          </div>
          <div>
            <dt>Metals</dt>
            <dd>${formatResource(station.stores.metals, station.capacities.metals)}</dd>
          </div>
        </dl>
      </section>

      ${
        localFleets.length > 0
          ? `
            <section class="inspector-section">
              <h4>Local Fleet Presence</h4>
              <div class="inspector-tag-row">
                ${localFleets.map((fleet) => `<span class="inspector-tag">${fleet.name}</span>`).join("")}
              </div>
            </section>
          `
          : ""
      }

      ${battle ? renderBattleSummarySection(battle, state) : ""}
      ${colony ? renderColonySections(colony, state) : ""}
      ${renderHistoricalEchoSection(
        universeState,
        [station.id, colony?.id ?? ""].filter(Boolean),
        state.id,
      )}

      <section class="inspector-section">
        <h4>Modules</h4>
        <div class="inspector-tag-row">
          ${station.modules.map((module) => `<span class="inspector-tag">${module.type} ${module.rating}</span>`).join("")}
        </div>
      </section>
    </article>
  `;
}

function renderColonySections(colony: ColonyRecord, state: StarSystemState): string {
  const owner = state.factions.find((faction) => faction.id === colony.ownerFactionId);
  const relation = state.diplomacy.find(
    (entry) =>
      entry.factionAId === colony.ownerFactionId || entry.factionBId === colony.ownerFactionId,
  );
  const recentEvents = state.history
    .filter((event) => event.locationEntityId === colony.locationEntityId)
    .slice(0, 3);
  const ideologySummary = summarizeIdeologyProfile(colony.ideologyProfile);
  const recentPowerEvents = recentEvents.filter(
    (event) => event.sourceType === "power" || event.tags.includes("power"),
  );

  return `
      <section class="inspector-section">
        <h4>Colony Pulse</h4>
        <dl class="inspector-grid">
          <div>
            <dt>Colony</dt>
            <dd>${colony.name}</dd>
          </div>
          <div>
            <dt>Owner</dt>
            <dd>${renderOwnership(owner)}</dd>
          </div>
          <div>
            <dt>Population</dt>
            <dd>${formatPopulation(colony.totalPopulation)}</dd>
          </div>
          <div>
            <dt>Specialization</dt>
            <dd>${colony.specialization}</dd>
          </div>
          <div>
            <dt>Stability</dt>
            <dd>${formatPercent(colony.stability)}</dd>
          </div>
          <div>
            <dt>Unrest</dt>
            <dd>${formatPercent(colony.unrest)}</dd>
          </div>
          <div>
            <dt>Prosperity</dt>
            <dd>${formatPercent(colony.prosperity)}</dd>
          </div>
          <div>
            <dt>Supply Health</dt>
            <dd>${formatPercent(colony.supplyHealth)}</dd>
          </div>
          <div>
            <dt>Food Balance</dt>
            <dd>${formatSigned(colony.foodBalance, 2)}</dd>
          </div>
          <div>
            <dt>Energy Balance</dt>
            <dd>${formatSigned(colony.energyBalance, 2)}</dd>
          </div>
          <div>
            <dt>Migration Pressure</dt>
            <dd>${formatPercent(colony.migrationPressure)}</dd>
          </div>
          <div>
            <dt>Biosupport Pressure</dt>
            <dd>${formatPercent(colony.biosupportPressure)}</dd>
          </div>
          <div>
            <dt>Blockade Pressure</dt>
            <dd>${formatPercent(colony.blockadePressure)}</dd>
          </div>
          <div>
            <dt>Avg Loyalty</dt>
            <dd>${formatPercent(colony.averageLoyalty)}</dd>
          </div>
        </dl>
      </section>

      <section class="inspector-section">
        <h4>Population Groups</h4>
        <div class="pop-group-list">
          ${colony.popGroups
            .map(
              (group) => `
                <div class="pop-group-card">
                  <strong>${group.classType}</strong>
                  <span>${formatPopulation(group.size)}</span>
                  <span>happy ${formatPercent(group.happiness)}</span>
                  <span>loyal ${formatPercent(group.loyalty)}</span>
                </div>
              `,
            )
            .join("")}
        </div>
      </section>

      <section class="inspector-section">
        <h4>Ideology Drift</h4>
        <div class="inspector-tag-row">
          ${ideologySummary.map((label) => `<span class="inspector-tag">${label}</span>`).join("")}
        </div>
        <p class="event-detail">${colony.driftSummary.join(". ")}.</p>
      </section>

      <section class="inspector-section">
        <h4>Pressures</h4>
        <div class="inspector-tag-row">
          ${(colony.pressureSummary.length > 0 ? colony.pressureSummary : ["quiet cycle"])
            .map((label) => `<span class="inspector-tag">${label}</span>`)
            .join("")}
        </div>
        ${
          relation
            ? `<p class="event-detail">
                ${owner?.name ?? "Faction"} currently reads the other bloc as
                <strong>${describeRelation(relation.relationScore)}</strong>
                with ${formatPercent(relation.tension)} tension in a
                <strong>${describeConflictState(relation.conflictState)}</strong>.
              </p>`
            : ""
        }
      </section>

      <section class="inspector-section">
        <h4>Recent Local Events</h4>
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
            : `<p class="inspector-empty">No recent local events are recorded for this colony.</p>`
        }
      </section>

      <section class="inspector-section">
        <h4>Active Modifiers</h4>
        ${renderModifierCards(colony.eventModifiers)}
      </section>

      ${
        recentPowerEvents.length > 0
          ? `
            <section class="inspector-section">
              <h4>Recent Power Echoes</h4>
              ${recentPowerEvents
                .map(
                  (event) => `
                    <div class="event-card" data-severity="${event.severity}">
                      <p class="event-title">${event.title}</p>
                      <p class="event-detail">${event.detail}</p>
                    </div>
                  `,
                )
                .join("")}
            </section>
          `
          : ""
      }
  `;
}

function renderFleetInspector(
  fleet: FleetRecord,
  state: StarSystemState,
  universeState: SectorUniverseState,
): string {
  const owner = state.factions.find((faction) => faction.id === fleet.ownerFactionId);
  const relation = state.diplomacy.find(
    (entry) =>
      entry.factionAId === fleet.ownerFactionId || entry.factionBId === fleet.ownerFactionId,
  );
  const currentLocation =
    state.colonies.find((colony) => colony.locationEntityId === fleet.currentEntityId)?.name ??
    state.stations.find((station) => station.id === fleet.currentEntityId)?.name ??
    state.bodies.find((body) => body.id === fleet.currentEntityId)?.name ??
    fleet.currentEntityId;
  const destination =
    (fleet.destinationEntityId &&
      (state.colonies.find((colony) => colony.locationEntityId === fleet.destinationEntityId)?.name ??
        state.stations.find((station) => station.id === fleet.destinationEntityId)?.name ??
        state.bodies.find((body) => body.id === fleet.destinationEntityId)?.name)) ||
    null;
  const relevantBattle = state.battles.find((battle) =>
    battle.participatingFleetIds.includes(fleet.id),
  );
  const relevantEvents = state.history
    .filter(
      (event) =>
        event.locationEntityId === fleet.currentEntityId ||
        event.locationEntityId === fleet.destinationEntityId ||
        event.involvedFactionIds?.includes(fleet.ownerFactionId),
    )
    .slice(0, 3);
  const fleetModifiers = state.fleetModifiers.filter((modifier) => modifier.targetId === fleet.id);

  return `
    <article>
      <h3 class="inspector-title">${fleet.name}</h3>
      <p class="inspector-category">${fleet.doctrine} doctrine fleet</p>
      <p>${fleet.intentLabel}</p>

      <section class="inspector-section">
        <h4>Fleet State</h4>
        <dl class="inspector-grid">
          <div>
            <dt>Owner</dt>
            <dd>${renderOwnership(owner)}</dd>
          </div>
          <div>
            <dt>Mode</dt>
            <dd>${fleet.mode}</dd>
          </div>
          <div>
            <dt>Mission</dt>
            <dd>${fleet.missionType}</dd>
          </div>
          <div>
            <dt>Strength</dt>
            <dd>${fleet.strength.toFixed(0)}</dd>
          </div>
          <div>
            <dt>Supply</dt>
            <dd>${formatPercent(fleet.supply)}</dd>
          </div>
          <div>
            <dt>Morale</dt>
            <dd>${formatPercent(fleet.morale)}</dd>
          </div>
          <div>
            <dt>Readiness</dt>
            <dd>${formatPercent(fleet.readiness)}</dd>
          </div>
          <div>
            <dt>Current Orbit</dt>
            <dd>${currentLocation}</dd>
          </div>
          <div>
            <dt>Destination</dt>
            <dd>${destination ?? "holding station"}</dd>
          </div>
          <div>
            <dt>ETA</dt>
            <dd>${fleet.destinationEntityId ? formatHours(fleet.etaHours) : "on station"}</dd>
          </div>
          <div>
            <dt>Blockade Weight</dt>
            <dd>${formatPercent(fleet.blockadeStrength)}</dd>
          </div>
          <div>
            <dt>Escort Weight</dt>
            <dd>${formatPercent(fleet.escortWeight)}</dd>
          </div>
        </dl>
      </section>

      ${
        relevantBattle
          ? renderBattleSummarySection(relevantBattle, state)
          : ""
      }

      <section class="inspector-section">
        <h4>Operational Context</h4>
        <div class="inspector-tag-row">
          <span class="inspector-tag">${fleet.recentAction}</span>
          ${
            relation
              ? `<span class="inspector-tag">${describeConflictState(relation.conflictState)}</span>`
              : ""
          }
          ${
            relation && relation.activeFronts.length > 0
              ? relation.activeFronts.map((front) => `<span class="inspector-tag">${front}</span>`).join("")
              : ""
          }
        </div>
        ${
          relation
            ? `<p class="event-detail">
                ${owner?.name ?? "This faction"} currently faces a
                <strong>${describeRelation(relation.relationScore)}</strong>
                relationship with ${formatPercent(relation.tension)} tension and
                ${formatPercent(relation.blockadePressure)} blockade pressure.
              </p>`
            : ""
        }
      </section>

      <section class="inspector-section">
        <h4>Recent Relevant Events</h4>
        ${
          relevantEvents.length > 0
            ? relevantEvents
                .map(
                  (event) => `
                    <div class="event-card" data-severity="${event.severity}">
                      <p class="event-title">${event.title}</p>
                      <p class="event-detail">${event.detail}</p>
                    </div>
                  `,
                )
                .join("")
            : `<p class="inspector-empty">No recent fleet-relevant events are recorded.</p>`
        }
      </section>

      <section class="inspector-section">
        <h4>Fleet Modifiers</h4>
        ${renderModifierCards(fleetModifiers)}
      </section>

      ${renderHistoricalEchoSection(universeState, [fleet.id, fleet.currentEntityId], state.id)}
    </article>
  `;
}

function renderBattleInspector(
  battle: BattleRecord,
  state: StarSystemState,
  universeState: SectorUniverseState,
): string {
  const recentEvents = state.history
    .filter((event) => event.locationEntityId === battle.locationEntityId)
    .slice(0, 4);
  const involvedFleetLabels = battle.participatingFleetIds
    .map((fleetId) => state.fleets.find((fleet) => fleet.id === fleetId)?.name ?? fleetId)
    .map((name) => `<span class="inspector-tag">${name}</span>`)
    .join("");

  return `
    <article>
      <h3 class="inspector-title">${battle.locationName}</h3>
      <p class="inspector-category">battle record</p>
      <p>${battle.outcome.detail}</p>

      <section class="inspector-section">
        <h4>Battle State</h4>
        <dl class="inspector-grid">
          <div>
            <dt>State</dt>
            <dd>${battle.battleState}</dd>
          </div>
          <div>
            <dt>Phase</dt>
            <dd>${battle.currentPhase}</dd>
          </div>
          <div>
            <dt>Started</dt>
            <dd>${formatHours(battle.startTimeHours)}</dd>
          </div>
          <div>
            <dt>Resolution</dt>
            <dd>${battle.resolvedTimeHours ? formatHours(battle.resolvedTimeHours) : "pending"}</dd>
          </div>
          <div>
            <dt>Outcome</dt>
            <dd>${battle.outcome.resultLabel}</dd>
          </div>
          <div>
            <dt>Winner</dt>
            <dd>${
              battle.outcome.winnerFactionId
                ? renderOwnership(
                    state.factions.find((faction) => faction.id === battle.outcome.winnerFactionId),
                  )
                : "undecided"
            }</dd>
          </div>
        </dl>
      </section>

      <section class="inspector-section">
        <h4>Side Strengths</h4>
        <div class="pop-group-list">
          ${battle.sideSummaries
            .map((side) => {
              const faction = state.factions.find((entry) => entry.id === side.factionId);
              return `
                <div class="pop-group-card">
                  <strong style="color:${faction?.color ?? "#ffffff"}">${faction?.name ?? side.factionId}</strong>
                  <span>${side.remainingStrength}/${side.initialStrength} strength</span>
                  <span>${side.casualties} casualties</span>
                  <span>${side.retreatingFleetIds.length} retreating fleets</span>
                </div>
              `;
            })
            .join("")}
        </div>
      </section>

      <section class="inspector-section">
        <h4>Involved Fleets</h4>
        <div class="inspector-tag-row">${involvedFleetLabels}</div>
      </section>

      <section class="inspector-section">
        <h4>Highlights</h4>
        <div class="inspector-tag-row">
          ${battle.highlights.slice(0, 5).map((highlight) => `<span class="inspector-tag">${highlight.headline}</span>`).join("")}
        </div>
      </section>

      <section class="inspector-section">
        <h4>Recent Battle Events</h4>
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
            : `<p class="inspector-empty">No recorded battle events are attached yet.</p>`
        }
      </section>

      ${renderHistoricalEchoSection(
        universeState,
        [battle.id, battle.locationEntityId],
        state.id,
      )}
    </article>
  `;
}

function renderBattleSummarySection(battle: BattleRecord, state: StarSystemState): string {
  return `
    <section class="inspector-section">
      <h4>Battle Summary</h4>
      <dl class="inspector-grid">
        <div>
          <dt>State</dt>
          <dd>${battle.battleState}</dd>
        </div>
        <div>
          <dt>Phase</dt>
          <dd>${battle.currentPhase}</dd>
        </div>
        <div>
          <dt>Outcome</dt>
          <dd>${battle.outcome.resultLabel}</dd>
        </div>
        <div>
          <dt>Winner</dt>
          <dd>${
            battle.outcome.winnerFactionId
              ? renderOwnership(
                  state.factions.find((faction) => faction.id === battle.outcome.winnerFactionId),
                )
              : "undecided"
          }</dd>
        </div>
      </dl>
      <div class="inspector-tag-row">
        ${battle.highlights.slice(0, 3).map((highlight) => `<span class="inspector-tag">${highlight.headline}</span>`).join("")}
      </div>
    </section>
  `;
}
