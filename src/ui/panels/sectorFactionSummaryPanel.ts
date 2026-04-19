import { summarizeIdeologyProfile } from "../../core/shared/ideology";
import type { SectorUniverseState } from "../../core/gen/sectorTypes";

function formatPopulation(population: number): string {
  return population.toLocaleString();
}

function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

export function renderSectorFactionSummaryPanel(state: SectorUniverseState): string {
  if (state.factions.length === 0) {
    return `<p class="inspector-empty">No sector factions are active yet.</p>`;
  }

  return `
    <div class="faction-list">
      ${state.factions
        .map((faction) => {
          const relation = state.diplomacy.find(
            (entry) =>
              entry.factionAId === faction.id || entry.factionBId === faction.id,
          );
          const ideologySummary = summarizeIdeologyProfile(faction.ideologyProfile);

          return `
            <article class="faction-card">
              <div class="faction-header">
                <div>
                  <h3 style="margin:0;color:${faction.color}">${faction.name}</h3>
                  <p class="panel-subtitle" style="margin:0.2rem 0 0">${faction.doctrine}</p>
                </div>
                <span class="inspector-tag">${relation?.conflictState ?? "peace"}</span>
              </div>
              <dl class="inspector-grid" style="margin-top:0.9rem">
                <div>
                  <dt>Population</dt>
                  <dd>${formatPopulation(faction.totalPopulation)}</dd>
                </div>
                <div>
                  <dt>Systems</dt>
                  <dd>${faction.colonyIds.length}</dd>
                </div>
                <div>
                  <dt>Stability</dt>
                  <dd>${formatPercent(faction.averageStability)}</dd>
                </div>
                <div>
                  <dt>Prosperity</dt>
                  <dd>${formatPercent(faction.averageProsperity)}</dd>
                </div>
                <div>
                  <dt>Naval Readiness</dt>
                  <dd>${formatPercent(faction.navalReadiness)}</dd>
                </div>
                <div>
                  <dt>Relation</dt>
                  <dd>${relation?.relationScore ?? 0}</dd>
                </div>
              </dl>
              <section class="inspector-section">
                <h4>Ideology</h4>
                <div class="inspector-tag-row">
                  ${ideologySummary.map((label) => `<span class="inspector-tag">${label}</span>`).join("")}
                </div>
              </section>
              <section class="inspector-section">
                <h4>Sector Pressures</h4>
                <div class="inspector-tag-row">
                  ${(faction.pressureSummary.length > 0 ? faction.pressureSummary : ["steady frontier"]).map(
                    (label) => `<span class="inspector-tag">${label}</span>`,
                  ).join("")}
                </div>
              </section>
              ${
                relation && relation.activeFronts.length > 0
                  ? `
                    <section class="inspector-section">
                      <h4>Fronts</h4>
                      <div class="inspector-tag-row">
                        ${relation.activeFronts.map((front) => `<span class="inspector-tag">${front}</span>`).join("")}
                      </div>
                    </section>
                  `
                  : ""
              }
            </article>
          `;
        })
        .join("")}
    </div>
  `;
}
