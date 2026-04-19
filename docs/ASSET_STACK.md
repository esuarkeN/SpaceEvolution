# Asset Stack

Last updated: 2026-04-19

## Purpose

This file is the shared intake stack for visual assets needed by gameplay, UI, simulation, and render work.

When a feature adds a mechanic that needs a new icon, sprite, marker, texture, model, sound, or visual state, add it here before or alongside the implementation. The graphics owner can then batch assets by priority instead of discovering missing art after the feature ships.

## Repository Layout

Use `src/assets/` for imported authored art. Keep dynamic geometry, halos, rings, orbit lines, starfields, battle projectiles, and procedural textures in `src/render/`.

Recommended folders:

- `src/assets/ui/icons/`
- `src/assets/ui/states/`
- `src/assets/map/sector/`
- `src/assets/map/system/`
- `src/assets/domain/fleet/`
- `src/assets/domain/station/`
- `src/assets/domain/population/`
- `src/assets/domain/building/`
- `src/assets/domain/battle/`
- `src/assets/factions/`
- `src/assets/history/`
- `src/assets/powers/`
- `src/assets/textures/`
- `src/assets/generated/`

## Naming Convention

Use lowercase kebab-case with a domain prefix:

```txt
<domain>-<subject>-<state>-<variant>.<ext>
```

Examples:

- `ui-mode-sector.svg`
- `ui-command-preview-valid.svg`
- `map-system-open-conflict.svg`
- `fleet-doctrine-carrier.svg`
- `station-role-shipyard.svg`
- `building-foundry-district.svg`
- `pop-class-engineers.svg`
- `history-marker-ruin-site.svg`

## Code-Native Vs Authored Art

Keep code-native:

- Halos
- Rings
- Orbit lines
- Route lines
- Starfields
- Selection pulses
- Battle projectile trails
- Procedural glow textures

Use authored SVG or bitmap assets:

- UI command icons
- Mode icons
- Faction crests
- Fleet doctrine icons
- Building category icons
- Population class icons
- History sigils
- Station role icons
- Objective/watchlist icons

Prefer SVG for UI and domain iconography. Use PNG/WebP only for texture atlases, painted sprites, or raster-only visuals.

## Intake Protocol

Feature work should add a row to the backlog table below with:

- Priority: `P0` blocks a current UI/gameplay flow, `P1` is needed soon, `P2` is quality/depth, `P3` is polish.
- Requester: feature slice or person/agent.
- Category and asset ids.
- Target path.
- Acceptance criteria.
- Status: `requested`, `designed`, `implemented`, `verified`.

## Backlog

| Priority | Requester | Category | Asset IDs | Type | Target path | Acceptance criteria | Status |
|---|---|---|---|---|---|---|---|
| P0 | Graphics | UI chrome | `ui-mode-sector`, `ui-mode-system`, `ui-mode-battle`, `ui-save`, `ui-load`, `ui-drawer-inspector`, `ui-drawer-factions`, `ui-drawer-history`, `ui-drawer-actions` | SVG | `src/assets/ui/icons/` | Reads at 16-20px on dark HUD, has clear active/disabled states through CSS tinting, accessible name remains in button aria-label | requested |
| P0 | Commands | Command resources | `ui-resource-logistics`, `ui-resource-influence`, `ui-resource-insight` | SVG | `src/assets/ui/icons/` | Works inside cost chips and HUD metric cards at 14-18px, distinguishable by silhouette before color | requested |
| P0 | Commands | Command states | `ui-command-preview-valid`, `ui-command-preview-invalid`, `ui-command-armed`, `ui-command-cooldown`, `ui-command-success`, `ui-command-warning` | SVG | `src/assets/ui/states/` | Shared by sector commands, god powers, future fleet stances, and colony policies; legible on dark backgrounds | requested |
| P1 | Player mode | Faction control | `ui-player-controlled`, `ui-player-owned`, `ui-player-hostile`, `ui-player-neutral` | SVG | `src/assets/ui/states/` | Supports target rings, owned/unowned badges, and player-mode panel indicators | requested |
| P1 | Sector map | System markers | `map-system-quiet`, `map-system-trade-hub`, `map-system-contested`, `map-system-open-conflict`, `map-system-legend`, `map-system-ruin`, `map-system-salvage`, `map-system-active` | SVG or PNG sprite | `src/assets/map/sector/` | Distinguishable at map zoom, silhouette works without color, can sit beside current procedural system nodes | requested |
| P1 | System map | Local markers | `map-system-fleet`, `map-system-battle`, `map-system-aftereffect`, `map-system-station`, `map-system-colony` | SVG or PNG sprite | `src/assets/map/system/` | Tints by faction/state and scales with existing selection halos | requested |
| P1 | Civilization depth | Building categories | `building-habitat-blocks`, `building-hydroponic-terraces`, `building-foundry-district`, `building-research-campus`, `building-security-command`, `building-logistics-port`, `building-reactor-field`, `building-shipyard-berth` | SVG | `src/assets/domain/building/` | Works in colony panels and construction/policy previews at 24-48px | requested |
| P1 | Civilization depth | Population classes | `pop-class-laborers`, `pop-class-engineers`, `pop-class-scientists`, `pop-class-merchants`, `pop-class-security`, `pop-class-underclass` | SVG | `src/assets/domain/population/` | Compact, one-color capable, readable in colony summaries | requested |
| P1 | Military/navy | Fleet stances | `fleet-stance-guard`, `fleet-stance-escort`, `fleet-stance-raid`, `fleet-stance-intercept`, `fleet-stance-refit` | SVG | `src/assets/domain/fleet/` | Usable in command palette, fleet inspector, battle recaps, and map pucks | requested |
| P1 | Military/navy | Army states | `army-mode-garrison`, `army-mode-embarked`, `army-mode-landing`, `army-mode-occupation`, `army-mode-recovering` | SVG | `src/assets/domain/battle/` | Reads in colony defense summaries, landing previews, and battle phase overlays | requested |
| P1 | Military/navy | Transport actions | `fleet-action-embark`, `fleet-action-disembark`, `fleet-action-redeploy`, `fleet-action-reinforce`, `fleet-action-blockade` | SVG | `src/assets/domain/fleet/` | Works as command icons and map pucks for army/navy movement orders | requested |
| P2 | Military/navy | Fleet doctrines | `fleet-doctrine-line`, `fleet-doctrine-raider`, `fleet-doctrine-carrier`, `fleet-doctrine-interceptor`, `fleet-doctrine-siege` | SVG or badge PNG | `src/assets/domain/fleet/` | Matches existing doctrine terms and remains legible at 24px | requested |
| P2 | Military/navy | Fleet hull classes | `fleet-hull-patrol-cutter`, `fleet-hull-escort-frigate`, `fleet-hull-line-cruiser`, `fleet-hull-carrier-tender`, `fleet-hull-siege-monitor`, `fleet-hull-logistics-barge` | SVG or badge PNG | `src/assets/domain/fleet/` | Supports future fleet composition summaries and battle recaps at 24-48px | requested |
| P2 | Stations | Station roles | `station-role-trade-hub`, `station-role-shipyard`, `station-role-solar-collector`, `station-role-science-platform` | SVG | `src/assets/domain/station/` | Works in inspector cards and map callouts with monochrome fallback | requested |
| P2 | Objectives | Watchlist states | `ui-objective-track`, `ui-objective-complete`, `ui-objective-expiring`, `ui-objective-danger`, `ui-objective-reward` | SVG | `src/assets/ui/states/` | Can annotate objective cards and ping targets on the map | requested |
| P3 | Factions | Faction crests | `faction-meridian-league`, `faction-helion-combine`, `faction-neutral` | SVG | `src/assets/factions/` | Reusable in faction summary, sector/system badges, history references, and save UI | requested |
| P3 | History | History sigils | `history-marker-wreck-field`, `history-marker-ruin-site`, `history-marker-shattered-orbit`, `history-marker-golden-age`, `history-marker-blockade`, `history-marker-relic`, `history-marker-anomaly` | SVG or PNG sprite | `src/assets/history/` | Maps clearly to aftermath/history categories without relying only on color | requested |
| P3 | Powers | God power sigils | `power-alter-orbit`, `power-solar-flare`, `power-ore-bloom`, `power-incite-revolt`, `power-inspire-research`, `power-sensor-blessing` | SVG | `src/assets/powers/` | Shared by power palette, previews, receipts, and history entries | requested |

## Acceptance Checklist

Before an asset stack item is marked `verified`:

- It has a committed source asset in the target path.
- It renders nonblank in the app or a small visual harness.
- It is readable at the smallest intended UI size.
- It works on the current dark HUD background.
- It supports CSS tinting or includes documented color variants.
- It has an accessible text label wherever used interactively.
