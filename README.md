# Squads & Dragons

A turn-based tabletop RPG for [Squad](https://store.steampowered.com/app/393380/Squad/), played live in the browser on real Squad maps and RAAS layers from [squadcalc.app](https://squadcalc.app).

The rules engine is built on the **"squad calc TTRPG"** rule sheet (d20 + stat + role bonus vs. DC, six stats, role kits, suppression, bleed-out, tickets), with Squad-accurate mechanics from the [Squad Wiki](https://squad.fandom.com/wiki/Squad_Wiki) layered on top.

**Play it:** https://claude.ai/artifact/NM7mitapWYPHdS8BVZuS51 (the live, multiplayer version; it syncs every viewer through the artifact's shared store).

## Features

- **Three game modes**
  - *Squad vs Game Master*: players are Team 1, the GM commands Team 2.
  - *Squad vs AI*: an AI bot plays Team 2's turns (advances on flags, takes cover, revives, sets up MGs, rockets vehicles).
  - *Player vs Player*: each team is commanded by its own players. 1v1 works.
- **Real RAAS layers** for 23 maps: the GM rolls a lane and one flag per cluster, exactly as the game does. Each team owns its first flag, only frontline flags are capturable, and capture moves 25% per soldier of advantage inside the real capture radius each Cleanup.
- **Real factions and units**: 17 factions and 119 units (Air Assault, Combined Arms, Mechanized…) with their real vehicle pools, ticket values and commander assets. Teams cap at 50, like a full server.
- **Aircav squads**: 1 Squad Leader, Bravo fireteam (4, anti-tank) and Charlie fireteam (4, support), with Squad's per-squad kit limits (2 medics, 1 MG, 1 HAT, 3 fire-support kits).
- **Squad-accurate mechanics**: suppression by weapon class (rifle, LMG/DMR, GPMG, HMG, explosive) with Squad's per-class caps and spread; bleeding, wounded and downed states; medics revive and heal; the bleed-out clock doesn't reset; deaths cost tickets.
- **Turn order**: Orders → Team 1 Movement → Team 1 Action → Team 2 Movement → Team 2 Action → Cleanup. Soldiers move 60 m per Movement phase; vehicles move by speed class; overwatch fires during the enemy's movement.
- **Codex**: stat sheets for every class, faction, enemy tier and vehicle class.
- **Tabletop tools**: Squad's 300 m grid with keypads, grid-reference readout, ruler with range bands, live cursors and pings, shared combat log, dice tray, GM vault for hidden enemies, and an optional AI narrator.

## Repository layout

| Path | What it is |
|---|---|
| `src/index.src.html` | The whole app: one page of HTML, CSS and vanilla JS on [Leaflet 1.9.4](https://leafletjs.com/). |
| `vendor/leaflet-1.9.4.min.css` | Leaflet's stylesheet, inlined at build time. |
| `public/maps/*.webp` | The 25 Squad basemaps (4096 px), re-encoded from squadcalc.app. |
| `public/data/raas.json` | Every RAAS layer: mains, flag clusters with capture radii, lanes, tickets. Coordinates are meters from the map's top-left corner. |
| `public/data/units.json` | Faction units with vehicles, ticket values and commander assets. |
| `scripts/build.js` | Builds `dist/` (page with inlined CSS, plus maps and data). |
| `scripts/extract-layers.js` | Regenerates `public/data/` from the squadcalc.app API. |
| `scripts/fetch-maps.py` | Re-downloads and re-encodes the basemaps. |

## Running locally

```sh
npm run serve        # builds dist/ and serves it at http://127.0.0.1:8765
```

Opened outside claude.ai, the page has no shared store, so it runs as a **solo table**: you are the GM against the AI, with example units to try things out. Multiplayer sync, player identities, live cursors and the AI narrator need the claude.ai artifact runtime.

## Refreshing game data

After a Squad update changes layers or factions:

```sh
npm run extract      # pulls RAAS layers and units from squadcalc.app/api
npm run maps         # re-downloads basemaps (needs: pip install pillow)
```

## Credits

- Map images, layer and unit data: [squadcalc.app](https://squadcalc.app) by sh4rkman ([source](https://github.com/sh4rkman/SquadCalc)), derived from Squad by Offworld Industries.
- Squad mechanics: [Squad Wiki](https://squad.fandom.com/wiki/Squad_Wiki) pages on Suppression, Health Management, Kit Role Selection and Air Assault.
- Core rules: the "squad calc TTRPG" rule sheet.

Squad is a trademark of Offworld Industries. This is an unofficial fan project and is not affiliated with Offworld Industries or squadcalc.app. The map images and game data belong to their respective owners.
