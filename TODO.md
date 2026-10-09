# v3 overhaul: TODO

Work happens on the `v3-overhaul` branch. `main` and the live artifact still run v2 until this ships.

## Done
- [x] Read the full FIREFIGHT sheet (Weapons, Vehicle Stats, Vehicle Rules, Squad Roster, GM Toolkit). The sheet is the source of truth; board numbers that conflict with it were replaced.
- [x] Layer data for every mode on every map: 39 RAAS, 44 AAS, 44 Invasion, 18 Territory Control, 4 Destruction (`public/data/layers/<map>.json`), plus 216 faction units with vehicle seats and respawn times.
- [x] Terrain height grids (256x256) for line of sight, built from squadcalc heightmaps (`public/terrain/<map>.bin`).
- [x] `src/js/00-data.js`: sheet-aligned weapons, roles and loadouts, vehicles, buildables, events 4–6 (Weather change, Radio jam, Civilian presence).
- [x] `src/js/10-util.js`, `15-terrain.js` (elevation, line of sight, smoke blocking).
- [x] `src/js/20-state.js`: single writer `W` with undo stack, race-free ticket/supply ledger.
- [x] `src/js/30-rules.js`: d20 + MRK vs Defense, ranges in zones, line of sight, cover, advantage sources, Squad suppression classes, bandage/revive/medkit, HAT backblast and reload, frag scatter, smoke.
- [x] `src/js/35-field.js`: movement budgets and turn checks, undo move, boarding and crew seats, mines, overwatch reactions, repair, supply trucks, FOB/HAB/crate/sandbags, AT mines, C4, respawn points, vehicle pool with respawn timers.
- [x] `src/js/40-objectives.js`: RAAS, AAS, Invasion, Territory Control, Destruction setup, capture and win checks.
- [x] `src/js/45-vision.js`: fog of war spotting.

## To do
1. [x] `50-ai.js`: smarter AI. Squad cohesion around the SL, attack/defend split, flanking approach angles, terrain-aware positions (least exposure), AT hunting vehicles, medics revive first, MG setup, AR suppressive fire, SL aura/rally/strikes, engineers fortify and mine, respawn at rally/HAB. AI only sees what its team has spotted.
2. [x] `55-orders.js`: every player action as a validated order (ownership, turn phase, one action per Action phase, budgets, ammo). Cleanup step (bleed-out, bleeding, vehicle fire, smoke expiry, suppression decay, objectives, rally/HAB overrun, wreck returns, NPC respawn).
3. [x] `60-host.js`: host/referee. Lease election (`locks/host`); players write orders to `orders/<uid>`, admins to `dm/orders/<uid>`; host applies them. Coalesced, rate-limited writes. Per-player fog projections (`vis/<uid>`) and public view (`pub/view`). Order feedback. Turn timer. Log pruning. GM undo. Migration of v2 data (`tokens`, old `game/state`).
4. [x] New access rules: root write admin; `dm` admin; `vis` + `vis/{self}`; `orders` + `orders/{self}`.
5. [x] `70-map.js`: map rendering for all modes (flag chains, TC hexes, Destruction zones and caches), FOB/HAB/rally/mine/smoke markers, vehicles with passengers, line-of-sight ruler, elevation readout, tap-to-move with confirm.
6. [x] `80-ui.js`: Sheet (soldier and vehicle seats/weapons), Teams, Log, GM (game type and layer, fog, timer, ticket scale, minutes per round, NPC respawn, pools, undo), Codex (sheet loadouts and vehicle stats), Rules. Phone layout: bigger tokens, collapsible panel.
7. [x] `90-boot.js`, then update `scripts/build.js` to concatenate `src/js/*.js` and stamp the git commit into the page.
8. [x] Tests (`node --test`, helpers in `test/_load.js`): dice, grid refs, line of sight and smoke, Defense, attack odds, range/cover/flank advantage, suppression caps, damage and medical, vehicle damage states and armor, capture logic for every mode, role limits, fog filter, order validation (every refusal reason, rollback, log stamping, win check), Cleanup steps, field orders (seats, logistics, building, C4, pool), and the host against an in-memory db (order intake, feedback/acks, rate limit, projections, solo save). `test/smoke.test.js` runs `scripts/smoke.js`; `npm run smoke -- --all` covers every map.
9. [x] `scripts/simulate.js`: headless AI-vs-AI battles for the balance pass (`npm run sim -- --games 40`; `--set NAME=VALUE` tries a tuning value, `--trace` prints each round). Balance pass: table-scale tickets (`gm.tickets`, wizard default), symmetric front start, front bases for Invasion and Destruction that move up with the objective, Invasion attackers gain tickets per flag (Squad Wiki), shots stay visible through the other team's turn, US air support no longer free. Capture rate, suppression decay and spot ranges were swept and kept (little effect on pace or balance). Open: Invasion attackers rarely take flags against equal defenders; TC runs long.
10. [x] CI (`.github/workflows/ci.yml`): tests, build, short simulation.
11. [x] `CLAUDE.md` with publish steps (artifact URL, files, capabilities) so the repo and the live game don't drift.
12. [ ] Test in the browser, publish to the artifact, update README, merge this PR. Browser playtest done: solo games in all five modes on Gorodok, Narva, Fallujah, Yehorivka and Fool's Road, a phone layout pass, and a two-screen host/player run against an emulated db. Fixed: picking stacked tokens, taps on markers, Invasion lanes that ran past the enemy main (22 layers), TC and Destruction front starts, stale briefing and phantom win on a new map, AI turns skippable by a double click, Auto-play hidden once every NPC was dead, phone header and move confirm. Still to do: publish and merge.
