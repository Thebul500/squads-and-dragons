# Squads & Dragons

Live multiplayer, turn-based tabletop RPG for the game Squad, played in the browser on squadcalc.app maps and real Squad layers. One page (vanilla JS + Leaflet 1.9.4) that runs inside the claude.ai artifact runtime (`window.claude`: `db`, `user`, `room`, `sample`), or as a solo table against the AI when opened anywhere else.

- Live game: https://claude.ai/artifact/NM7mitapWYPHdS8BVZuS51
- Rules source of truth: the user's "squad calc TTRPG" FIREFIGHT sheet, encoded in `src/js/00-data.js`. Never invent a number that conflicts with it; a number the sheet doesn't give is a named constant with an `// add:` comment.
- Interface contract between modules: `docs/v3-contract.md` (orders, db paths, projections, per-file APIs). Roadmap: `TODO.md`.

## Layout

| Path | What |
|---|---|
| `src/index.src.html` | HTML shell + CSS. Placeholders `/*LEAFLET_CSS*/` and `/*V3_JS*/` are filled by the build. Only external script: Leaflet from cdnjs. |
| `src/js/NN-name.js` | Plain global-scope scripts (no ES modules), concatenated in filename order into one `<script>`. |
| `public/data/layers/<map>.json`, `index.json` | Every RAAS/AAS/Invasion/TC/Destruction layer, meters from the map's top-left corner. |
| `public/data/units.json` | 216 faction units: vehicles, seats, respawn times, commander assets. |
| `public/terrain/<map>.bin` | 256x256 uint16 height grids (decimeters) for line of sight. |
| `public/maps/<id>.webp` | 25 basemaps. |
| `scripts/build.js` | Builds `dist/`. Fails on a duplicate top-level name across modules or a syntax error. |
| `scripts/engine.js` | Loads modules 00..N into a Node `vm` sandbox for tests and simulations. |
| `scripts/smoke.js` | Headless AI-vs-AI game through orders and Cleanup; `--all` runs every map and mode. |
| `scripts/simulate.js` | Seeded AI-vs-AI battles for balance (win rates, pace, tickets, captures, kills). `--set NAME=VALUE` overrides an engine const. |
| `scripts/extract-layers.js`, `fetch-maps.py`, `fetch-terrain.py` | Regenerate data, basemaps and terrain from squadcalc.app. |
| `test/*.test.js` | `node --test` suites (smoke game included). |
| `.github/workflows/ci.yml` | Node 20 + 22: syntax check, tests, build, short simulation, all-maps smoke. |

## Commands

```sh
npm test                                        # node --test "test/**/*.test.js" (glob needs Node 21+; on Node 20: node --test test/*.test.js)
npm run smoke                                   # AI vs AI on Gorodok, every mode;  npm run smoke -- --all  for every map
node scripts/simulate.js --games 4 --rounds 15  # short balance run (CI); default is 40 games x 30 rounds
npm run build                                   # dist/index.html (local), dist/artifact.html (published), dist/maps, dist/data, dist/terrain
npm run serve                                   # build + http://127.0.0.1:8765 (solo table)
node --check src/js/<file>.js                   # syntax only
```

Several people may work in this directory at once: don't run `build`/`serve` unless you own the release, and don't commit or push unless asked.

## Architecture

Load order: `00-data, 10-util, 15-terrain, 20-state, 30-rules, 35-field, 40-objectives, 45-vision, 50-ai, 55-orders, 60-host, 70-map, 80-ui, 90-boot`. All files share one scope, so a repeated top-level name kills the page; §2 of the contract lists what each file may declare. Nothing runs at load time except the final `BOOT.start()` in `90-boot.js`.

- **Engine (00–55)** never touches the DOM, `window`, `fetch`, Leaflet or timers, so it runs in Node. `S` is the state; `W` is the single writer (`patch/add/del/set/ledger/log`) with an undo stack and a ticket/supply ledger. `30-rules` (d20 + stat vs Defense, ranges in 10 m zones, cover, suppression classes, medical), `35-field` (movement budgets, seats, building, mines, C4, respawn, vehicle pools), `40-objectives` (all five modes: setup, capture, win), `45-vision` (fog-of-war spotting), `15-terrain` (elevation, line of sight, smoke).
- **Orders (`55-orders`)**: every player, GM and AI action is an order `{oid,seq,type,actor,params,ts}`. `ORD.apply(order,ctx)` validates (schema, game over, admin, ownership, map, phase, one action per Action phase), runs it inside one `W` group, stamps the log and checks for a winner. `ORD.cleanup()` is the Cleanup phase. `ORD.actionsFor(u,ctx)` drives the sheet's buttons.
- **AI (`50-ai`)** only produces orders, through the same validation, and only sees what its team has spotted. `AI.step()` plays one phase for AI-controlled teams; the `auto` order lets it play a player team's NPCs for one phase.
- **Host (`60-host`)**: one admin screen holds the `locks/host` lease and referees. Players write orders to `orders/<uid>`, admins to `dm/gm/orders/<uid>`; the host applies them and writes the truth (`dm/state`, `dm/units`, `dm/log`, admins only), a public view (`pub/view`) and one fog-filtered projection per player (`vis/<uid>`, with order feedback and acks). Writes are coalesced and rate-limited. Without `window.claude` (or `db`) the same code runs a solo table saved to `localStorage["sd3:solo"]`. The access rules (`DB_RULES`) and `CAPABILITIES` live here.
- **Vis / map / UI**: `70-map` (Leaflet rendering of `NET.units()`, objectives, markers, tap-to-move, ruler, LOS, pings), `80-ui` (header, turn box, Sheet/Teams/Log/GM/Codex/Rules tabs, new-game wizard, phone layout), `90-boot` (`DATA.loadCore/ensureMap`, HOOK wiring). Non-host screens never write state; they render the projection and submit orders.

## Publishing the live artifact

The repo and the live game must not drift. Publish only from a committed, clean tree, after `npm test` and `npm run build` pass (the build stamps the commit into `<meta name="build">`; a `+` means dirty).

1. **Read the live artifact first**: Artifact `action:"read"`, `url:"https://claude.ai/artifact/NM7mitapWYPHdS8BVZuS51"`. A publish to a URL this session hasn't read is refused. If the live version has changes that aren't in the repo, merge them into `src/` before publishing.
2. **Publish** with `url` set to the live artifact (never create a new one), `file_path:"dist/artifact.html"` (the page body; the runtime adds the document skeleton. `dist/index.html` is the same page wrapped for local play), and the supporting files mapped from `dist/` at their published paths, which the page fetches relative to itself:
   - `maps/<id>.webp` → `dist/maps/<id>.webp` (25)
   - `data/units.json`, `data/layers/index.json`, `data/layers/<map>.json` → `dist/data/...`
   - `terrain/<map>.bin` → `dist/terrain/<map>.txt` (base64; artifacts don't serve raw binary)

   That's about 78 files and 52 MB, inside one publish's limits (255 files, 64 MB). Passing `root:"dist"` with a `files` list of `maps/...`, `data/...` and `terrain/...` keeps the published paths equal to the dist paths. Don't pass `icon` on a redeploy.
3. **Capabilities** must be exactly `CAPABILITIES` from `src/js/60-host.js` (db with the `DB_RULES` access rules, user, room, sample). Print it with `node -e 'console.log(JSON.stringify(require("./scripts/engine")({upTo:"60"}).CAPABILITIES))'`. Current value:

   ```json
   {"db":{"rules":[
     {"path":"","read":"view","write":"admin"},
     {"path":"dm","read":"admin","write":"admin"},
     {"path":"vis","read":"admin","write":"admin"},
     {"path":"vis/{self}","read":"view","write":"admin"},
     {"path":"orders","read":"admin","write":"admin"},
     {"path":"orders/{self}","read":"interact","write":"interact"}]},
    "user":{"scopes":["profile"]},
    "room":{"topics":{"ping":"interact"}},
    "sample":{}}
   ```
   If `DB_RULES` changes, update this block in the same commit.
4. **Check it live**: open the artifact as the owner (it becomes host), confirm the build stamp matches the commit, start a game, and join from a second account with Contributor access (orders, fog, feedback).
5. Never mention AI tools in commits, PR descriptions, code comments or docs. "AI" as the in-game bot is fine.

## Conventions

- Compact, terse style with few comments, matching the existing modules.
- Only the host mutates state, only through `W`, only inside `ORD.apply`. Other screens call pure queries only.
- Code that renders an enemy unit must handle redacted fields (`hp`, `maxHp`, `ammo`, `supp`, `stats`, `vammo` may be missing).
- Browser storage is a per-viewer convenience (solo save, UI prefs); shared state lives in the db.
