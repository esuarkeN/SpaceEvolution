import { TIME_SCALES, type TimeScaleKey } from "../../core/config/timeScales";

export type DrawerPanelId = "inspector" | "factions" | "history" | "powers";

export interface AppShell {
  root: HTMLElement;
  viewport: HTMLDivElement;
  sectorViewport: HTMLDivElement;
  systemViewport: HTMLDivElement;
  battleViewport: HTMLDivElement;
  battleOverlay: HTMLDivElement;
  battleTitle: HTMLHeadingElement;
  battleSummary: HTMLParagraphElement;
  battleBody: HTMLDivElement;
  viewModeLabel: HTMLSpanElement;
  statusTitle: HTMLHeadingElement;
  statusSummary: HTMLParagraphElement;
  statusMetrics: HTMLDivElement;
  systemStrip: HTMLDivElement;
  drawer: HTMLElement;
  drawerBackdrop: HTMLDivElement;
  drawerTitle: HTMLHeadingElement;
  drawerSubtitle: HTMLParagraphElement;
  drawerCloseButton: HTMLButtonElement;
  drawerButtons: Map<DrawerPanelId, HTMLButtonElement>;
  drawerPanels: Map<DrawerPanelId, HTMLElement>;
  factionBody: HTMLDivElement;
  inspectorBody: HTMLDivElement;
  eventsList: HTMLUListElement;
  historyFeedTab: HTMLButtonElement;
  historyArchiveTab: HTMLButtonElement;
  historyScopeFilter: HTMLSelectElement;
  historyImportanceFilter: HTMLSelectElement;
  timeScaleButtons: Map<TimeScaleKey, HTMLButtonElement>;
  lowResToggle: HTMLButtonElement;
  tradeOverlayToggle: HTMLButtonElement;
  sectorToggle: HTMLButtonElement;
  systemToggle: HTMLButtonElement;
  battleToggle: HTMLButtonElement;
  saveButton: HTMLButtonElement;
  loadButton: HTMLButtonElement;
  saveStatus: HTMLSpanElement;
  powerPalette: HTMLDivElement;
  powerPreviewTitle: HTMLHeadingElement;
  powerPreviewSummary: HTMLParagraphElement;
  powerPreviewDetails: HTMLDivElement;
  powerApplyButton: HTMLButtonElement;
  powerCancelButton: HTMLButtonElement;
  powerStatus: HTMLDivElement;
  sectorActionPalette: HTMLDivElement;
  sectorActionPreviewTitle: HTMLHeadingElement;
  sectorActionPreviewSummary: HTMLParagraphElement;
  sectorActionPreviewDetails: HTMLDivElement;
  sectorActionApplyButton: HTMLButtonElement;
  sectorActionCancelButton: HTMLButtonElement;
  sectorActionStatus: HTMLDivElement;
}

export function createAppShell(root: HTMLElement): AppShell {
  root.innerHTML = `
    <div class="app-shell">
      <div class="world-panel">
        <div class="viewport-stack" data-role="viewport">
          <div class="viewport-layer" data-role="sector-viewport"></div>
          <div class="viewport-layer" data-role="system-viewport"></div>
          <div class="viewport-layer" data-role="battle-viewport" hidden></div>
          <section class="battle-overlay" data-role="battle-overlay" hidden>
            <div class="battle-overlay-header">
              <div>
                <h3 data-role="battle-title">No active battle</h3>
                <p class="panel-subtitle" data-role="battle-summary">Select an active or recent battle to enter the local scene.</p>
              </div>
            </div>
            <div class="battle-overlay-body" data-role="battle-body"></div>
          </section>
        </div>
      </div>
      <div class="game-hud">
        <section class="hud-topbar">
          <div class="hud-title-block">
            <span class="hud-kicker" data-role="view-mode-label">Sector Map</span>
            <h1 class="status-title" data-role="status-title"></h1>
            <p class="status-summary" data-role="status-summary"></p>
          </div>
          <div class="status-metrics hud-metrics" data-role="status-metrics"></div>
          <div class="view-nav" aria-label="View navigation">
            <button class="control-button" type="button" data-role="sector-toggle">Map</button>
            <button class="control-button primary-command" type="button" data-role="system-toggle">Enter</button>
            <button class="control-button" type="button" data-role="battle-toggle" disabled>Battle</button>
          </div>
        </section>

        <nav class="hud-dock" aria-label="Simulation panels">
          <button class="dock-button" type="button" data-drawer-target="inspector" title="Selected object" aria-label="Selected object">I</button>
          <button class="dock-button" type="button" data-drawer-target="factions" title="Faction pulse" aria-label="Faction pulse">F</button>
          <button class="dock-button" type="button" data-drawer-target="history" title="History feed" aria-label="History feed">H</button>
          <button class="dock-button" type="button" data-drawer-target="powers" title="Actions" aria-label="Actions">A</button>
        </nav>

        <section class="system-strip" data-role="system-strip" aria-label="Star systems"></section>

        <section class="panel action-panel">
          <div class="time-scale-row" data-role="time-controls"></div>
          <div class="action-row utility-row">
            <button class="control-button" type="button" data-role="low-res-toggle">Low-res on</button>
            <button class="control-button" type="button" data-role="trade-toggle">Trade on</button>
            <button class="control-button icon-command" type="button" data-role="save-button" title="Save slot" aria-label="Save slot">S</button>
            <button class="control-button icon-command" type="button" data-role="load-button" title="Load slot" aria-label="Load slot">L</button>
            <span class="save-status" data-role="save-status">No saves written yet.</span>
          </div>
        </section>
      </div>

      <div class="drawer-backdrop" data-role="drawer-backdrop" hidden></div>
      <aside class="panel info-drawer" data-role="drawer" hidden>
        <div class="drawer-header">
          <div>
            <h2 data-role="drawer-title">Selected Object</h2>
            <p class="panel-subtitle" data-role="drawer-subtitle">Local context</p>
          </div>
          <button class="drawer-close" type="button" data-role="drawer-close" aria-label="Close panel" title="Close">x</button>
        </div>

        <section class="drawer-panel" data-drawer-panel="inspector">
          <div class="panel-header drawer-panel-title">
            <h3>Selected Object</h3>
          </div>
          <div class="inspector-content" data-role="inspector-body"></div>
        </section>

        <section class="drawer-panel" data-drawer-panel="factions" hidden>
          <div class="panel-header drawer-panel-title">
            <h3>Faction Pulse</h3>
          </div>
          <div class="inspector-content" data-role="faction-body"></div>
        </section>

        <section class="drawer-panel" data-drawer-panel="history" hidden>
          <div class="panel-header drawer-panel-title">
            <h3>History Feed</h3>
          </div>
          <div class="events-content">
            <div class="history-toolbar">
              <div class="action-row compact-row">
                <button class="control-button" type="button" data-role="history-feed-tab">Feed</button>
                <button class="control-button" type="button" data-role="history-archive-tab">Archive</button>
              </div>
              <div class="history-filter-row">
                <label>
                  Scope
                  <select data-role="history-scope-filter">
                    <option value="all">All</option>
                    <option value="legend">Legends</option>
                    <option value="chain">Event Chains</option>
                    <option value="system">Systems</option>
                    <option value="colony">Colonies</option>
                    <option value="station">Stations</option>
                    <option value="battle">Battles</option>
                    <option value="faction">Factions</option>
                    <option value="sector">Sector</option>
                    <option value="power">God Powers</option>
                    <option value="conflict">Conflict</option>
                    <option value="economy">Economy</option>
                    <option value="unrest">Unrest</option>
                    <option value="ruin">Scars / Ruins</option>
                  </select>
                </label>
                <label>
                  Importance
                  <select data-role="history-importance-filter">
                    <option value="all">All</option>
                    <option value="notable">Notable</option>
                    <option value="legendary">Legendary</option>
                  </select>
                </label>
              </div>
            </div>
            <ul class="events-list" data-role="events-list"></ul>
          </div>
        </section>

        <section class="drawer-panel" data-drawer-panel="powers" hidden>
          <div class="panel-header drawer-panel-title">
            <h3>Actions</h3>
          </div>
          <div class="power-shell">
            <div class="sector-action-shell">
              <h4>Sector Commands</h4>
              <div class="power-palette" data-role="sector-action-palette"></div>
              <div class="power-preview">
                <h4 data-role="sector-action-preview-title">No command selected</h4>
                <p class="panel-subtitle" data-role="sector-action-preview-summary">Select a command to preview its target and consequences.</p>
                <div class="power-preview-details" data-role="sector-action-preview-details"></div>
                <div class="action-row">
                  <button class="control-button primary-command" type="button" data-role="sector-action-apply" disabled>Issue Command</button>
                  <button class="control-button" type="button" data-role="sector-action-cancel" disabled>Cancel</button>
                </div>
              </div>
              <div class="sector-action-status" data-role="sector-action-status">No sector command issued.</div>
            </div>
            <div class="sector-action-shell">
              <h4>God Powers</h4>
            </div>
            <div class="power-palette" data-role="power-palette"></div>
            <div class="power-preview">
              <h4 data-role="power-preview-title">No power armed</h4>
              <p class="panel-subtitle" data-role="power-preview-summary">No target locked.</p>
              <div class="power-preview-details" data-role="power-preview-details"></div>
              <div class="action-row">
                <button class="control-button primary-command" type="button" data-role="power-apply" disabled>Apply</button>
                <button class="control-button" type="button" data-role="power-cancel" disabled>Cancel</button>
              </div>
            </div>
            <div class="sector-action-status" data-role="power-status">No god power applied.</div>
          </div>
        </section>
      </div>
    </div>
  `;

  const viewport = query<HTMLDivElement>(root, '[data-role="viewport"]');
  const sectorViewport = query<HTMLDivElement>(root, '[data-role="sector-viewport"]');
  const systemViewport = query<HTMLDivElement>(root, '[data-role="system-viewport"]');
  const battleViewport = query<HTMLDivElement>(root, '[data-role="battle-viewport"]');
  const battleOverlay = query<HTMLDivElement>(root, '[data-role="battle-overlay"]');
  const battleTitle = query<HTMLHeadingElement>(root, '[data-role="battle-title"]');
  const battleSummary = query<HTMLParagraphElement>(root, '[data-role="battle-summary"]');
  const battleBody = query<HTMLDivElement>(root, '[data-role="battle-body"]');
  const viewModeLabel = query<HTMLSpanElement>(root, '[data-role="view-mode-label"]');
  const statusTitle = query<HTMLHeadingElement>(root, '[data-role="status-title"]');
  const statusSummary = query<HTMLParagraphElement>(root, '[data-role="status-summary"]');
  const statusMetrics = query<HTMLDivElement>(root, '[data-role="status-metrics"]');
  const systemStrip = query<HTMLDivElement>(root, '[data-role="system-strip"]');
  const drawer = query<HTMLElement>(root, '[data-role="drawer"]');
  const drawerBackdrop = query<HTMLDivElement>(root, '[data-role="drawer-backdrop"]');
  const drawerTitle = query<HTMLHeadingElement>(root, '[data-role="drawer-title"]');
  const drawerSubtitle = query<HTMLParagraphElement>(root, '[data-role="drawer-subtitle"]');
  const drawerCloseButton = query<HTMLButtonElement>(root, '[data-role="drawer-close"]');
  const factionBody = query<HTMLDivElement>(root, '[data-role="faction-body"]');
  const inspectorBody = query<HTMLDivElement>(root, '[data-role="inspector-body"]');
  const eventsList = query<HTMLUListElement>(root, '[data-role="events-list"]');
  const historyFeedTab = query<HTMLButtonElement>(root, '[data-role="history-feed-tab"]');
  const historyArchiveTab = query<HTMLButtonElement>(root, '[data-role="history-archive-tab"]');
  const historyScopeFilter = query<HTMLSelectElement>(root, '[data-role="history-scope-filter"]');
  const historyImportanceFilter = query<HTMLSelectElement>(
    root,
    '[data-role="history-importance-filter"]',
  );
  const lowResToggle = query<HTMLButtonElement>(root, '[data-role="low-res-toggle"]');
  const tradeOverlayToggle = query<HTMLButtonElement>(root, '[data-role="trade-toggle"]');
  const sectorToggle = query<HTMLButtonElement>(root, '[data-role="sector-toggle"]');
  const systemToggle = query<HTMLButtonElement>(root, '[data-role="system-toggle"]');
  const battleToggle = query<HTMLButtonElement>(root, '[data-role="battle-toggle"]');
  const saveButton = query<HTMLButtonElement>(root, '[data-role="save-button"]');
  const loadButton = query<HTMLButtonElement>(root, '[data-role="load-button"]');
  const saveStatus = query<HTMLSpanElement>(root, '[data-role="save-status"]');
  const powerPalette = query<HTMLDivElement>(root, '[data-role="power-palette"]');
  const powerPreviewTitle = query<HTMLHeadingElement>(root, '[data-role="power-preview-title"]');
  const powerPreviewSummary = query<HTMLParagraphElement>(root, '[data-role="power-preview-summary"]');
  const powerPreviewDetails = query<HTMLDivElement>(root, '[data-role="power-preview-details"]');
  const powerApplyButton = query<HTMLButtonElement>(root, '[data-role="power-apply"]');
  const powerCancelButton = query<HTMLButtonElement>(root, '[data-role="power-cancel"]');
  const powerStatus = query<HTMLDivElement>(root, '[data-role="power-status"]');
  const sectorActionPalette = query<HTMLDivElement>(root, '[data-role="sector-action-palette"]');
  const sectorActionPreviewTitle = query<HTMLHeadingElement>(
    root,
    '[data-role="sector-action-preview-title"]',
  );
  const sectorActionPreviewSummary = query<HTMLParagraphElement>(
    root,
    '[data-role="sector-action-preview-summary"]',
  );
  const sectorActionPreviewDetails = query<HTMLDivElement>(
    root,
    '[data-role="sector-action-preview-details"]',
  );
  const sectorActionApplyButton = query<HTMLButtonElement>(
    root,
    '[data-role="sector-action-apply"]',
  );
  const sectorActionCancelButton = query<HTMLButtonElement>(
    root,
    '[data-role="sector-action-cancel"]',
  );
  const sectorActionStatus = query<HTMLDivElement>(root, '[data-role="sector-action-status"]');
  const timeControls = query<HTMLDivElement>(root, '[data-role="time-controls"]');
  const timeScaleButtons = new Map<TimeScaleKey, HTMLButtonElement>();
  const drawerButtons = new Map<DrawerPanelId, HTMLButtonElement>();
  const drawerPanels = new Map<DrawerPanelId, HTMLElement>();

  for (const timeScale of TIME_SCALES) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "control-button";
    button.textContent = timeScale.label;
    button.dataset.scale = timeScale.key;
    timeControls.append(button);
    timeScaleButtons.set(timeScale.key, button);
  }

  for (const button of root.querySelectorAll<HTMLButtonElement>("[data-drawer-target]")) {
    drawerButtons.set(button.dataset.drawerTarget as DrawerPanelId, button);
  }

  for (const panel of root.querySelectorAll<HTMLElement>("[data-drawer-panel]")) {
    drawerPanels.set(panel.dataset.drawerPanel as DrawerPanelId, panel);
  }

  return {
    root,
    viewport,
    sectorViewport,
    systemViewport,
    battleViewport,
    battleOverlay,
    battleTitle,
    battleSummary,
    battleBody,
    viewModeLabel,
    statusTitle,
    statusSummary,
    statusMetrics,
    systemStrip,
    drawer,
    drawerBackdrop,
    drawerTitle,
    drawerSubtitle,
    drawerCloseButton,
    drawerButtons,
    drawerPanels,
    factionBody,
    inspectorBody,
    eventsList,
    historyFeedTab,
    historyArchiveTab,
    historyScopeFilter,
    historyImportanceFilter,
    timeScaleButtons,
    lowResToggle,
    tradeOverlayToggle,
    sectorToggle,
    systemToggle,
    battleToggle,
    saveButton,
    loadButton,
    saveStatus,
    powerPalette,
    powerPreviewTitle,
    powerPreviewSummary,
    powerPreviewDetails,
    powerApplyButton,
    powerCancelButton,
    powerStatus,
    sectorActionPalette,
    sectorActionPreviewTitle,
    sectorActionPreviewSummary,
    sectorActionPreviewDetails,
    sectorActionApplyButton,
    sectorActionCancelButton,
    sectorActionStatus,
  };
}

function query<T extends Element>(root: HTMLElement, selector: string): T {
  const element = root.querySelector<T>(selector);

  if (!element) {
    throw new Error(`Unable to find required element: ${selector}`);
  }

  return element;
}
