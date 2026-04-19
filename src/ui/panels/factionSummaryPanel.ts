import { summarizeIdeologyProfile } from "../../core/shared/ideology";
import type { StarSystemState } from "../../core/gen/systemTypes";

function formatPopulation(population: number): string {
  return population.toLocaleString();
}

function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function describeConflictState(conflictState: StarSystemState["diplomacy"][number]["conflictState"]): string {
  switch (conflictState) {
    case "openConflict":
      return "open conflict";
    case "skirmish":
      return "skirmish";
    case "standoff":
      return "standoff";
    default:
      return "peace";
  }
}

function describeRelation(score: number): string {
  if (score >= 35) {
    return "cooperative";
  }

  if (score >= 10) {
    return "cautiously warm";
  }

  if (score > -10) {
    return "strained but functional";
  }

  if (score > -35) {
    return "cold";
  }

  return "hostile";
}

export function renderFactionSummaryPanel(state: StarSystemState): string {
  if (state.factions.length === 0) {
    return `<p class="inspector-empty">No factions are active in this system yet.</p>`;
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
                <span class="inspector-tag">${describeRelation(relation?.relationScore ?? 0)}</span>
              </div>
              <dl class="inspector-grid" style="margin-top:0.9rem">
                <div>
                  <dt>Population</dt>
                  <dd>${formatPopulation(faction.totalPopulation)}</dd>
                </div>
                <div>
                  <dt>Fleets</dt>
                  <dd>${faction.fleetIds.length}</dd>
                </div>
                <div>
                  <dt>Colonies</dt>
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
                  <dt>Relation</dt>
                  <dd>${relation?.relationScore ?? 0}</dd>
                </div>
                <div>
                  <dt>Tension</dt>
                  <dd>${formatPercent(relation?.tension ?? 0)}</dd>
                </div>
                <div>
                  <dt>Naval Readiness</dt>
                  <dd>${formatPercent(faction.navalReadiness)}</dd>
                </div>
                <div>
                  <dt>Conflict Stance</dt>
                  <dd>${describeConflictState(relation?.conflictState ?? "peace")}</dd>
                </div>
              </dl>
              <section class="inspector-section">
                <h4>Ideology</h4>
                <div class="inspector-tag-row">
                  ${ideologySummary
                    .map((label) => `<span class="inspector-tag">${label}</span>`)
                    .join("")}
                </div>
              </section>
              <section class="inspector-section">
                <h4>Current Pressures</h4>
                <div class="inspector-tag-row">
                  ${(faction.pressureSummary.length > 0
                    ? faction.pressureSummary
                    : ["stable civic baseline"])
                    .map((label) => `<span class="inspector-tag">${label}</span>`)
                    .join("")}
                </div>
              </section>
              ${
                relation && relation.activeFronts.length > 0
                  ? `
                    <section class="inspector-section">
                      <h4>Active Fronts</h4>
                      <div class="inspector-tag-row">
                        ${relation.activeFronts
                          .map((front) => `<span class="inspector-tag">${front}</span>`)
                          .join("")}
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
