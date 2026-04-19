# Player Mode And Civilization Depth Plan

Last updated: 2026-04-19

## Goal

Turn Space Evolution from a mostly observational god/sim sandbox into a playable grand-strategy layer where the player can choose a faction, build capacity, direct fleets, develop colonies, and still use rare high-impact interventions when appropriate.

The important shift is not to remove the living simulation. The goal is to let the player inhabit one side of it.

## Design Pillars

- The player controls a faction, not every atom of the universe.
- Every player action follows the same loop: select target, preview cost/effect/risk, commit, receive a causal receipt, and see the map react.
- Civilizations are made from colonies, populations, buildings, fleets, policies, and history pressure.
- AI factions keep acting through the existing autonomous simulation, but player-owned assets can receive explicit priorities and orders.
- God powers become rare strategic interventions layered on top of faction play, not the main mode of play.

## First Playable Slice

The first playable version should be deliberately small:

1. Choose a patron faction at game start or from the HUD.
2. Persist that faction in sector state and save summaries.
3. Show owned systems, colonies, fleets, command reserves, and active fronts.
4. Let the player issue faction operations using the existing command preview/apply/receipt pattern.
5. Add one fleet stance command that overrides AI intent for a limited time.
6. Add one colony development policy that changes production and unrest pressure for a limited time.
7. Add a compact objective/watchlist panel driven by unstable owned systems, enemy blockades, and historical hooks.

This creates a real game loop without needing a full economy rewrite first.

## Player State

Add a sector-level player state:

```ts
interface PlayerState {
  mode: "observer" | "faction";
  controlledFactionId: string | null;
  strategicFocus: "balanced" | "defense" | "expansion" | "industry" | "research";
  pinnedTargetIds: string[];
  activeObjectiveIds: string[];
  autoPauseOnMajorEvent: boolean;
  preferredMapLens: string | null;
}
```

Likely file:

- `src/core/gen/sectorTypes.ts`

Hydration/defaults:

- `src/core/sim/sector/sectorSimulation.ts`
- `src/core/gen/sectorGenerator.ts`

Save and transport:

- `src/core/persistence/saveStore.ts`
- `src/core/sim/sector/stateUpdate.ts`

Status:

- Persistent sector-level player state exists.
- Default mode is faction play, currently controlling the first seeded faction.
- Save summaries carry play mode and player faction name.
- The sector HUD can display the active player faction.

Next player-state step:

- Add a faction picker or "switch side" command through the worker contract.

## Command Families

The current command budget and receipt model should become the base for all player action families.

Recommended new module:

- `src/core/sim/factions/factionCommandSystem.ts`

This module should hold faction-owned commands, including ownership checks, preview validity, costs, cooldowns, receipts, and map feedback ids.

### Sector Operations

Already present:

- Relief Convoy
- Stabilize Frontier
- Signal Survey
- Military Advisors

Next additions:

- Fortify System: raises defense/fleet readiness, costs Influence and Logistics.
- Sponsor Trade League: increases trade and prosperity, risks faction rivalry.
- Intelligence Sweep: reveals hidden hooks, lowers surprise risk, costs Insight.

### Fleet Stances

Fleet stances should modify autonomous fleet behavior instead of replacing the fleet sim.

Candidate stances:

- Guard: stay near selected colony/station, improve defense and escort weight.
- Escort: favor friendly trade routes and convoy protection.
- Raid: seek hostile logistics targets, increase danger and diplomatic tension.
- Intercept: prioritize enemy blockade fleets and contested nodes.
- Refit: return to friendly dock, restore readiness/supply faster, reduce local pressure.

Likely implementation:

```ts
interface FleetOrderRecord {
  id: string;
  fleetId: string;
  ownerFactionId: string;
  stance: "guard" | "escort" | "raid" | "intercept" | "refit";
  targetEntityId: string | null;
  issuedAtHours: number;
  remainingHours: number;
}
```

Likely files:

- `src/core/gen/systemTypes.ts`
- `src/core/sim/fleets/fleetSimulation.ts`
- `src/core/sim/commands/`
- `src/workers/contracts/simContract.ts`
- `src/workers/sim/simWorker.ts`
- `src/app/bootstrap/startApplication.ts`

### Colony Policies

Policies should be limited, previewable, and costed.

Candidate policies:

- Industrial Push: more industry, worse unrest/supply strain.
- Research Grants: more research, moderate Insight cost.
- Security Crackdown: lower unrest short term, lower loyalty/happiness.
- Civic Relief: lower unrest and migration pressure, costs Logistics.
- Shipyard Priority: redirects industry into fleet readiness/recruitment.

Likely implementation:

```ts
interface ColonyPolicyRecord {
  id: string;
  colonyId: string;
  ownerFactionId: string;
  policyId: string;
  issuedAtHours: number;
  remainingHours: number;
}
```

Reuse colony modifiers where possible before adding permanent systems.

### Faction Focus

A faction focus is the smallest macro command that makes the chosen side feel playable.

Candidate focuses:

- Consolidation: lower unrest and improve defense, slower expansion.
- Expansion: more migration/growth pressure, more rivalry.
- Industrialization: more industry/shipbuilding, more labor strain.
- Research Compact: more insight/research, higher elite tension.
- War Footing: more readiness and recruitment, worse prosperity.

This can initially be a timed faction or sector modifier before it becomes a full policy system.

Likely files:

- `src/core/gen/systemTypes.ts`
- `src/core/sim/colonies/` or existing colony simulation module
- `src/core/sim/powers/modifierSystem.ts`
- `src/ui/panels/inspectorPanel.ts`

## Civilization Depth

The code already has:

- Pop groups with class, happiness, loyalty, productivity, ideology, migration desire.
- Colony infrastructure with agriculture, industry, research, security, logistics, energy.
- Faction summaries with population, stability, prosperity, fleets, and ideology.

The next layer should turn infrastructure into explicit buildings.

The civilization layer should stay district-scale, not citizen-by-citizen. It should make existing colony numbers come from explicit structures and policies instead of replacing the current simulation cadence.

### Building Model

Start with a lightweight building slot model:

```ts
interface ColonyBuildingRecord {
  id: string;
  buildingType: BuildingType;
  level: number;
  condition: number;
  workersAssigned: Partial<Record<PopClass, number>>;
}
```

Initial building types:

- Habitat Blocks
- Hydroponic Terraces
- Foundry District
- Research Campus
- Security Command
- Logistics Port
- Reactor Field
- Shipyard Berth

Migration path:

1. Generate buildings from existing `ColonyInfrastructure`.
2. Keep old infrastructure fields as derived totals for compatibility.
3. Later, derive infrastructure from building levels and staffing.

Policy tags from buildings and civic choices should later feed diplomacy:

- Shared civic posture can improve trust.
- Labor exploitation and militarization can raise tension.
- Research concentration and resource extraction can raise rivalry.
- Strong institutions can lower incident volatility.

## Military And Navy Depth

Current fleets already model doctrine, strength, supply, morale, readiness, sensors, blockade, escort, and combat.

First depth pass should add force composition without exploding complexity:

```ts
interface FleetElementRecord {
  id: string;
  classId: string;
  count: number;
  crew: number;
  hull: number;
  readiness: number;
}
```

Candidate classes:

- Patrol Cutter
- Escort Frigate
- Line Cruiser
- Carrier Tender
- Siege Monitor
- Logistics Barge

Recruitment should draw from:

- Population availability
- Industry output
- Logistics reserve
- Shipyard or station role
- Faction doctrine

Ground armies can start as colony defense/security forces before becoming separate moving units.

Recommended army model:

```ts
interface ArmyRecord {
  id: string;
  ownerFactionId: string;
  locationEntityId: string;
  strength: number;
  readiness: number;
  morale: number;
  supply: number;
  mode: "garrison" | "embarked" | "landing" | "occupation" | "recovering";
  assignedFleetId: string | null;
}
```

Armies should plug into colonies first:

- Security pop groups and infrastructure create garrison strength.
- Industry and logistics create recruitment capacity.
- Fleet lift capacity controls embarked movement.
- Orbital/naval battle resolves first, then landing or boarding pressure if armies are present.

## UI Direction

Add a `Player` drawer or mode panel with:

- Controlled faction
- Command reserves
- Owned systems
- Owned fleets
- Owned colonies
- Active orders
- Objectives/watchlist

Selection should remain primary. If the selected object is owned by the player faction, show actionable commands first. If it is not owned, show diplomacy/intelligence options.

## Asset Stack Hooks

Any new feature slice must add asset needs to `docs/ASSET_STACK.md`.

Expected early asset requests:

- Faction control badges
- Owned/unowned target rings
- Fleet stance icons
- Building category icons
- Pop class icons
- Army/navy strength markers
- Objective/watchlist icons
- Command cost icons for Logistics, Influence, and Insight
- Army/garrison/landing icons
- Embark/disembark and transport capacity markers

## First Implementation Order

1. Add `PlayerState` with observer/faction mode and controlled faction id.
2. Add player-owned filters and HUD metrics.
3. Add a faction picker or simple "Play Meridian / Play Helion" command.
4. Add faction-order command previews in `factionCommandSystem.ts`.
5. Add fleet stance command preview/apply/receipt for one stance, likely Guard.
6. Add colony policy command preview/apply/receipt for one policy, likely Industrial Push or Civic Relief.
7. Add objective/watchlist view model from owned-system pressure.
8. Start building records by deriving them from current infrastructure.

## Risks

- Too much direct control can erase the living AI simulation. Use priorities, stances, and policies instead of hard micromanagement first.
- Buildings can become a spreadsheet. Keep them visible through colony summaries and meaningful policies.
- Fleet composition can become too detailed before battles need it. Start with fleet elements only when battle/readiness output uses them.
- UI can become convoluted again. Player actions must be selection-bound and drawer-based, not a new always-visible wall of controls.
