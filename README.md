# Squads & Dragons

A turn-based tabletop RPG for [Squad](https://store.steampowered.com/app/393380/Squad/), played live in the browser on real Squad maps and layers from [squadcalc.app](https://squadcalc.app).

The rules come from the **"squad calc TTRPG" FIREFIGHT sheet** (d20 + stat vs Defense, six stats, role kits, vehicle stats and rules, squad roster, GM toolkit), with Squad-accurate mechanics from the [Squad Wiki](https://squad.fandom.com/wiki/Squad_Wiki) on top.

**Play it:** https://claude.ai/artifact/NM7mitapWYPHdS8BVZuS51 (the live multiplayer table; every viewer syncs through the artifact's shared store).

## Features

- **Five game types on real layers.** 149 layers on 25 maps: 39 RAAS, 44 AAS, 44 Invasion, 18 Territory Control and 4 Destruction, with real mains, flag chains and capture radii, TC hexes, and Destruction phases with hidden caches. Flags and hexes capture at Cleanup, 25% per soldier of advantage in the zone (max 3), neutralizing before capturing. Losing a flag costs tickets; a team at 0 tickets loses.
- **Three ways to play.** *Squad vs Game Master* (the GM commands Team 2), *Squad vs AI* (the bot plays Team 2) or *Player vs Player* (1v1 works). Opened outside claude.ai, it's a **solo game** against the AI that saves in your browser.
- **Real factions and units.** 17 factions and 216 units with their vehicle pools, seats, respawn timers, ticket values and commander assets. Teams cap at 50.
- **Squads by the sheet.** Squad Leader, Bravo (anti-tank) and Charlie (support) fireteams, plus attached crew. 12 roles (SL, medic, LAT, HAT, rifleman, grenadier, AR, MG, marksman, engineer, crewman, pilot) with per-squad kit limits, sheet loadouts and ammo.
- **Combat.** d20 + MRK vs Defense, ranges in 10 m zones, cover, flanking and call-outs for advantage, line of sight over real terrain, smoke that blocks sight, frag scatter, HAT backblast and reload, MG setup and bound fire, AR suppressive fire, overwatch shots during the enemy's movement.
- **Suppression, health and medics.** Squad's suppression classes (rifle, LMG/DMR, GPMG, HMG, explosive) with per-class caps; bleeding, downed and dead states; bandage, revive and medkit; a bleed-out clock that doesn't reset; deaths cost tickets; respawns at a rally, a HAB or the main.
- **Vehicles.** 10 classes (truck, light utility, technical, wheeled APC, IFV, MBT, transport and attack helicopters, tank destroyer, artillery/AA) with crew seats, passengers, damage states, vehicle smoke, commander calls, IFV dual weapons, repair, and wrecks that return to the pool after their respawn time.
- **Logistics and building.** Supply trucks, FOBs, HABs, ammo crates, sandbags, AT mines and C4; SL rally points, the SL aura and commander-asset strikes and recon drones.
- **Fog of war.** Each player sees only what their team has spotted (spot range from Awareness, cover and target size). The host sends every player a fog-filtered view; enemy details are hidden.
- **AI opponent.** Squads keep together around their SL, split into attack and defend roles, flank, pick low-exposure positions on the terrain, hunt vehicles with AT, revive first, set up MGs, suppress clusters, build and mine, and use only what their team has spotted. *Auto-play NPCs* lets the AI move your own team's NPCs for a phase (never your soldier).
- **Turn order.** Orders → Movement → Action for the side with initiative, then Movement → Action for the other side → Cleanup. Initiative alternates: Team 1 goes first in odd rounds, Team 2 in even rounds. Soldiers move 6 zones (60 m) per Movement phase, one action per Action phase. Optional turn timer and free-movement mode.
- **New game wizard.** Pick the mode, map, game type, layer and lane, factions, starting forces (Squad vs AI: Easy, Normal or Hard, matched to your squads), fog, NPC respawn, free movement, turn timer and ticket scale. *Start at the front line* (on by default) gives each side the flags up to the middle one, with a FOB and HAB, and forms both armies up near it, so contact comes in round 1. Invasion and Destruction start at the first flag or caches; Territory Control forms each side up on its border hex nearest the open ground.
- **Table tools.** Squad's 300 m grid with keypads, grid-reference and elevation readout, ruler with weapon range bands, line-of-sight tool, tap-to-move with a Move/Cancel bar (drag on desktop), pings and live cursors, shared combat log, dice tray, GM undo, scenes and random events, and an optional narrator that turns the log into radio chatter.
- **Codex and Rules tabs** built from the sheet: roles and loadouts, weapons, vehicles, factions, tiers and buildables.
- **Phones.** The panel folds into a bottom sheet; tokens and buttons grow for touch.

## How multiplayer works

Every action is an **order**. Players write their orders to their own slot in the artifact's shared store; one GM screen holds a host lease, checks each order against the rules (ownership, phase, one action per phase, ammo, range), applies it and publishes the result: the full state for admins, a public view, and one fog-filtered view per player with feedback on their orders. If the host closes, another admin's screen takes over. Owners and Editors can host and run the GM tab; Contributors play; viewers watch.

## Repository layout

| Path | What it is |
|---|---|
| `src/index.src.html` | HTML shell and CSS on [Leaflet 1.9.4](https://leafletjs.com/). |
| `src/js/00-45` | Rules engine: sheet data, utilities, terrain and line of sight, state and undo, combat, field rules, objectives, vision. Runs in Node too. |
| `src/js/50-ai.js`, `55-orders.js` | AI bot, and the order system and Cleanup step. |
| `src/js/60-host.js` | Host/referee, network sync, access rules, solo save. |
| `src/js/70-map.js`, `80-ui.js`, `90-boot.js` | Map rendering, panels and wizard, data loading and boot. |
| `public/maps/*.webp` | The 25 Squad basemaps, re-encoded from squadcalc.app. |
| `public/data/layers/<map>.json` | Every layer: mains, flags, lanes, hexes, phases, tickets, default factions. Meters from the map's top-left corner. |
| `public/data/units.json` | Faction units with vehicles, seats, respawn times and commander assets. |
| `public/terrain/<map>.bin` | 256x256 height grids for line of sight. |
| `scripts/build.js` | Builds `dist/`: concatenates `src/js`, inlines Leaflet's CSS, stamps the git commit, copies `public/`. |
| `scripts/smoke.js`, `simulate.js`, `engine.js` | Headless AI-vs-AI games for tests and balance; `engine.js` loads the engine into Node. |
| `scripts/extract-layers.js`, `fetch-maps.py`, `fetch-terrain.py` | Regenerate layers and units, basemaps and terrain from squadcalc.app. |
| `docs/v3-contract.md` | The interface contract: orders, store paths, projections and module APIs. |

## Running locally

```sh
npm run serve        # builds dist/ and serves it at http://127.0.0.1:8765
```

Outside claude.ai there's no shared store, so the page runs a solo game on Gorodok RAAS: you are Team 1's squad leader (and the GM) against an AI squad, starting at the front line with fog of war on. The GM tab's *New game…* sets up any map and layer. Multiplayer, player identities, live cursors and the narrator need the claude.ai artifact runtime. A new live table (or one still holding an old v2 board without flags) opens on the same Gorodok RAAS game, with the owner as host, GM and Team 1's squad leader; players join from the lobby.

## Tests and simulation

```sh
npm test                                         # unit tests and the headless smoke game (Node 21+; on Node 20: node --test test/*.test.js)
npm run smoke -- --all                           # AI vs AI on every map and mode
node scripts/simulate.js --games 40 --rounds 30  # balance report: win rates, pace, tickets, captures, kills
```

CI (`.github/workflows/ci.yml`) runs the syntax check, tests, build, a short simulation and the all-maps smoke game on every push and pull request.

## Refreshing game data

After a Squad update changes layers or factions:

```sh
npm run extract                  # layers and units from squadcalc.app/api
npm run maps                     # basemaps (needs: pip install pillow)
python scripts/fetch-terrain.py  # terrain height grids (needs Pillow)
```

## Credits

- Map images, layer, unit and heightmap data: [squadcalc.app](https://squadcalc.app) by sh4rkman ([source](https://github.com/sh4rkman/SquadCalc)), derived from Squad by Offworld Industries.
- Squad mechanics: [Squad Wiki](https://squad.fandom.com/wiki/Squad_Wiki) pages on Suppression, Health Management, Kit Role Selection and Air Assault.
- Core rules: the "squad calc TTRPG" FIREFIGHT rule sheet.

Squad is a trademark of Offworld Industries. This is an unofficial fan project and is not affiliated with Offworld Industries or squadcalc.app. The map images and game data belong to their respective owners.
