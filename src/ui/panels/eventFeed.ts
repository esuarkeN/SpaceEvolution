import type { FactionSummary } from "../../core/gen/systemTypes";
import type { HistoryEvent } from "../../core/history/historyTypes";

function formatTimeline(hours: number): string {
  const days = hours / 24;
  if (days < 1) {
    return `Hour ${hours.toFixed(0)}`;
  }

  return `Day ${days.toFixed(1)}`;
}

export function renderEventFeed(
  events: readonly HistoryEvent[],
  factions: readonly FactionSummary[],
): string {
  if (events.length === 0) {
    return `
      <li class="event-card" data-severity="info">
        <p class="event-title">No major events yet</p>
        <p class="event-detail">Let the simulation run or intervene with a god power once those systems are online.</p>
      </li>
    `;
  }

  return events
    .slice(0, 8)
    .map(
      (event) => `
        <li class="event-card" data-severity="${event.severity}">
          <p class="event-title">${event.title}</p>
          <p class="panel-subtitle" style="margin:0.3rem 0 0">
            ${renderEventMeta(event, factions)}
          </p>
          ${
            event.locationName || (event.involvedFactionIds?.length ?? 0) > 0
              ? `<p class="panel-subtitle" style="margin:0.3rem 0 0">
                  ${
                    [event.locationName, renderFactionLabels(event.involvedFactionIds ?? [], factions)]
                      .filter(Boolean)
                      .join(" / ")
                  }
                </p>`
              : ""
          }
          <p class="event-detail">${event.detail}</p>
          ${
            event.cause
              ? `<p class="event-detail event-cause"><strong>Cause chain:</strong> ${event.cause}</p>`
              : ""
          }
          ${renderTagRow(event.tags)}
          <div class="event-time">${formatTimeline(event.timeHours)}</div>
        </li>
      `,
    )
    .join("");
}

function renderEventMeta(
  event: HistoryEvent,
  factions: readonly FactionSummary[],
): string {
  const parts: string[] = [];
  parts.push(event.sourceType === "power" ? "God power" : "Simulation");

  if ((event.involvedFactionIds?.length ?? 0) > 0) {
    parts.push(renderFactionLabels(event.involvedFactionIds ?? [], factions));
  }

  return parts.filter(Boolean).join(" / ");
}

function renderTagRow(tags: readonly string[]): string {
  if (tags.length === 0) {
    return "";
  }

  return `
    <div class="inspector-tag-row">
      ${tags.slice(0, 4).map((tag) => `<span class="inspector-tag">${tag.replace(/-/g, " ")}</span>`).join("")}
    </div>
  `;
}

function renderFactionLabels(
  factionIds: readonly string[],
  factions: readonly FactionSummary[],
): string {
  const labels = factionIds
    .map((factionId) => factions.find((faction) => faction.id === factionId)?.name)
    .filter((value): value is string => Boolean(value));

  return labels.join(" vs ");
}
