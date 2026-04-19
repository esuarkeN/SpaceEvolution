# Space Evolution Roadmap

Last updated: 2026-04-19

## Current Direction

Make the game read as a living sector first and a data dashboard second. The main screen should show the simulation moving through space, while details, history, diplomacy, and interventions live in panels that the player opens when they need them.

## Completed Slices

- Repo hygiene: remote set to `https://github.com/esuarkeN/SpaceEvolution.git` and a project `.gitignore` added.
- Map-first shell: the first viewport is now the sector/system scene, with HUD controls and drawers replacing the earlier wall of panels.
- Pause correctness: the simulation clock and visual animation now stop when paused, and in-flight worker ticks are discarded if pause wins the race.
- Multi-system loop: the player can pick systems, enter detailed system view, return to the sector, and keep summaries synchronized.
- Sector command contract: sector commands now support list, preview, validate, apply, cooldown, effect chips, and receipts.
- God power contract: god powers now share the same preview/apply/receipt language as sector commands.
- Strategic command budget: sector commands now consume regenerating Logistics, Influence, and Insight reserves.
- Player-mode foundation: sector state now carries persistent faction play identity, including controlled faction and player preferences.
- Asset stack: gameplay and render feature work now has a shared backlog for icons, markers, faction crests, building symbols, and military visuals.
- Basic visual assets: sector labels, glows, transit markers, system silhouettes, rings, and power feedback visuals now exist in code.
- Command feedback: sector commands now produce an on-map halo/ring response when previewed or issued.

## Immediate Next

- Add a faction command board and worker command to switch controlled faction.
- Expand the shared command framing into fleet stances and colony/system policies so more actions render through one UI path.
- Add player-owned filters and owned-target command availability to the selection drawer.
- Tune command budget income and caps against actual simulation pressure once more command families exist.
- Add map lenses for conflict, trade, history, faction influence, and command availability.
- Add selection-bound commands for fleets and colonies, starting with fleet stance changes and local policy toggles.
- Add a compact objective/watchlist panel driven by history hooks, unstable systems, active fronts, and legends.
- Extract the largest pieces of `startApplication.ts` into focused controller modules before the action system grows further.

## Later

- Build a deeper economy layer with visible shortages, route pressure, extraction value, and supply consequences.
- Expand diplomacy into readable faction agendas, treaties, demands, crises, and war aims.
- Add authored or generated bitmap/icon assets for command categories, factions, stations, fleet roles, and map lenses.
- Add runtime save migrations and validation before more stateful command systems land.
- Add visual regression checks for desktop and mobile HUD layout, canvas nonblank state, and command feedback readability.
- Add a replay/debug timeline that records command receipts, major events, and simulation branch points.

## Implementation Rule Of Thumb

Every new player action should have four parts before it is considered complete:

1. A clear target in the world.
2. A preview of likely consequences.
3. A receipt after application.
4. A visible simulation response on the map or system scene.
