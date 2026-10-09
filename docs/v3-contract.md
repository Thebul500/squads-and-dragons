# v3 interface contract

This is the only coordination document between the people building `50-ai`, `55-orders`, `60-host`, `70-map`, `80-ui` (+ `index.src.html`) and `90-boot` (+ `scripts/build.js`). If something here is ambiguous, pick the reading that keeps your file inside its own lane, and note the question in your PR.

Contents: 1. Ground rules · 2. Load order and the global namespace · 3. Existing engine globals you may use · 4. State, units and HOOK · 5. Orders (schema for every action) · 6. Database paths, documents and access rules · 7. Projections · 8. Per-file contracts · 9. Boot sequence · 10. Solo/offline mode · 11. v2 migration · 12. Tests and simulation hooks · 13. v2 code: reused or replaced

---

## 1. Ground rules

- Every `src/js/NN-name.js` file is a plain global-scope script. No ES modules, `import`, `export` or `require`. `scripts/build.js` concatenates them in filename order into **one** `<script>`, so every top-level `const`/`let`/`function`/`class` name in every file shares one global scope. **A duplicate top-level name anywhere is a SyntaxError that kills the whole page.** See §2 for the names each file may declare.
- `"use strict"` applies to everything (00-data.js begins with it, and build.js puts it first in the concatenation).
- **No side effects at load time in any file except `90-boot.js`.** Files 00–80 only declare things. Nothing touches `document`, `window`, `window.claude`, `L` (Leaflet), `fetch` or `localStorage` until a function runs. `90-boot.js` ends with the single call that starts the app.
- **Engine files (00–55) never touch the DOM, `window`, `window.claude`, `fetch`, `L` or timers**, even inside functions. They must load and run in Node through `vm` (see §12). `50-ai.js` and `55-orders.js` are engine files.
- **Only the host mutates game state, and only through `W`** (`W.patch`, `W.add`, `W.del`, `W.set`, `W.ledger`, `W.log`), always inside `ORD.apply` (which wraps each order in `W.begin`/`W.end`). Screens that aren't the host hold a read-only projection in `S`. They never call `W.*` or any rules function that writes (`attack`, `moveUnit`, `bandage`...). They may call pure queries (`label`, `defense`, `weaponOf`, `lineOfSight`, `moveBudgetLeft`, `spotRange`, `poolAvailable`, `ORD.can`, `ORD.actionsFor`...).
- Rules numbers come from `00-data.js` (the FIREFIGHT sheet). Don't invent a number that conflicts with it. A number the sheet doesn't give must be a named constant in your file with a short `// add:` comment (table addition), like `00-data.js` does with `add:true`.
- Style: compact, terse, few comments, like the existing modules. Never mention Claude or AI assistants in code, comments, commits or docs. ("AI" as the in-game bot is fine.)
- Don't commit, push, publish, or run `npm run build`/`npm run serve` (other people share the working directory). Check syntax with `node --check <file>`.
- Only edit your own files. `00-45` belong to the `55-orders` owner: they may make small bug fixes there when an order needs one, and must list each one in their PR. Everyone else reports engine problems instead of editing.

| File | Owner | Also owns |
|---|---|---|
| `src/js/50-ai.js` | AI | |
| `src/js/55-orders.js` | Orders | small fixes in `00-45` |
| `src/js/60-host.js` | Host | the access rules and capabilities constants, v2 migration, solo seed |
| `src/js/70-map.js` | Map | map-only CSS (injected at runtime, §8.4) |
| `src/js/80-ui.js` | UI | `src/index.src.html` (CSS + HTML shell) |
| `src/js/90-boot.js` | Boot | `scripts/build.js`, `scripts/engine.js`, `package.json` scripts |

---

## 2. Load order and the global namespace

Concatenation order (filename sort): `00-data, 10-util, 15-terrain, 20-state, 30-rules, 35-field, 40-objectives, 45-vision, 50-ai, 55-orders, 60-host, 70-map, 80-ui, 90-boot`. A file may *call* things from later files inside functions (resolved at call time), never at load time.

**Each new file declares only these top-level names.** Everything else goes inside the namespace object, or inside an IIFE whose result is assigned to the namespace.

| File | Top-level names it may declare |
|---|---|
| `50-ai.js` | `AI` |
| `55-orders.js` | `ORD`, `LAYERS`, `syncLayer`, `roleBlock`, `canCommand`, `canActNow` |
| `60-host.js` | `NET`, `HOST`, `PATHS`, `DB_RULES`, `CAPABILITIES` |
| `70-map.js` | `MAP` |
| `80-ui.js` | `UI` |
| `90-boot.js` | `DATA`, `BOOT` (and the final `BOOT.start()` call) |
| build.js injects | `BUILD_INFO` (`{commit, dirty, date}`). Read it with `typeof BUILD_INFO!=="undefined"`, because Node tests don't have it. (`BUILD` is already taken: it's the buildables table in 00-data.) |

v2 helpers such as `$`, `toast`, `ll`, `xy`, `markers`, `findTok`, `T` must **not** come back as globals. Put them inside your namespace (`UI.$`, `MAP.ll`).

---

## 3. Existing engine globals (verified in 00-45)

Any file may use these. **None of them may be redeclared.** Watch out for common words: `build`, `c4`, `repair`, `revive`, `bandage`, `medkit`, `attack`, `label`, `abbr`, `other`, `alive`, `res`, `die`, `pick`, `mod`, `esc`, `dist`, `clamp`, `sleep`, `S`, `W`.

**00-data** `MAPS` (`{id,name,w,h,excl}`), `STATS`, `ARRAY`, `DCS`, `ZONE`(10), `MOVE_ZONES`(6), `EARSHOT`(30), `GRID`(300), `INF_ARMOR`, `WEAPONS`, `SUPP`, `KIT`, `ROLES`, `FIRETEAMS`, `SQUAD_MAX`, `TEAM_MAX`, `PER_SQUAD`, `ARCH`, `FACTIONS`, `LEGACY_F`, `TIERS`, `VEH`, `VTYPE`, `VSTATES`, `BUILD` (buildables `{fob,hab,crate,sandbags}`, not the build stamp), `MARKERS`, `PHASES`, `MODES`, `GAMETYPES`, `MISSIONS`, `EVENTS`, `CAP_STEP`, `TABLE_SIDE`(70), `TABLE_TC`(.625), `TABLE_DEF`(.62), `team0`, `DEFAULTS`, `REC_ORDER`, `REC`.

**10-util** `RNG`, `seedRng(seed)`, `esc`, `mod`, `sgn`, `rid`, `clone`, `die`, `pick`, `clamp`, `sleep`, `rollExpr(expr,crit,penalty)`, `avgDice`, `d20(adv,dis)`, `dist`, `bearing`, `angDiff`, `gridRef(x,y)`, `pointInPoly(p,poly)`, `fac`, `facName`, `arch`, `curMapMeta(id)`.

**15-terrain** `TERRAIN`, `setTerrain(mapId,buffer|null)`, `elevation(x,y)`, `SMOKES`, `eyeHeight(u)`, `lineOfSight(a,b,{eyeA,eyeB,ignoreSmoke})` → `{clear,by:'terrain'|'smoke'|null,at}`.

**20-state** `S`, `HOOK`, `W`, `res(team,k)`, `teamTag`, `other`, `isSoldier`, `alive`, `aboard`, `vehOf`, `onMap`, `posOf`, `label`, `abbr`, `statScore`, `roleBonus`, `statBonus`, `gritMod`, `isSuppressed`, `maxHpFor`, `coverBonus`, `defense`, `vstate`, `moveLimit`, `phaseTeamAt(phase,round)` (initiative alternates: Team 1 has phases 1–2 in odd rounds, Team 2 in even rounds), `phaseTeam`, `phaseKind`, `roundPhase`, `teamSoldiers`, `unitData`, `hasChar`, `mainOf`, `newLoadout`.

**30-rules** `auraFor`, `rollCheck`, `skillCheck(actor,stat,dc,opts)`, `weaponOf(u,choice)`, `shooterFor`, `flankedBy`, `heliEyes`, `vehArmorVs`, `attack(att,tgt,{weapon,overwatchShot,keepOverwatch,at})` (`at`: where the target was for range, sight and flanking: an overwatch crossing), `spend`, `afterFire`, `backblast`, `blast(src,center,dice,radius,{w,crit,halveHard,seer})` (hard cover halves it unless `w.indirect`), `areaSplit(team,victims)` → `{seen,unseen}` and `unseenLog(text,parts)` (area effects name only victims `visibleUnits(team)` holds; the others go to a `priv` line for their own team, or a `secret` one for hidden units), `applyDamage`, `destroyVehicle`, `applySupp(att,tgt,cls,hit,mult,radius)`, `suppressiveFire(att,pt)`, `throwGrenade(att,pt,key)`, `addSmoke(pt,r,rounds,team)`, `refreshSmokes()`, `bandage(a,t)`, `revive(a,t)`, `medkit(a,t)`, `benchCrew(u)` (a downed or dead crewman drops to a passenger seat), `crewIn(v,seat)` (the active soldier in a crew seat, or null), `evading(v)`, `killSoldier(u,why)`.

**35-field** `phaseOrigin`, `moveBudgetLeft`, `seatsOf`, `canSit`, `moveUnit(u,to,{gm,ai})` → `{ok,msg,extra}`, `undoMove`, `afterMove(u,extra,from)` (overwatch looks along the path from `from`; a ground vehicle's move stops at the first enemy mine on its path; one it starts within 10 m of doesn't stop it), `alongPath(a,b,p)`, `minesFor(u)`, `sightOnPath(ow,from,u,rng)`, `embark(u,v,seat)`, `seatUnit`, `unseat`, `changeSeat`, `disembark(u,to,{bail})`, `bailOut(v,by)`, `repair(u,v)`, `BAG_SKIPS`, `restock(u,{bag})` (an ammo bag keeps `ammobag`, `medkit`, `atmine`, `c4` as they are), `resupplyFrom(src,tgt)`, `supplySources`, `spendSupply`, `loadSupply(v)`, `build(u,kind,pt)`, `fortify(u,tgt)`, `placeMine(u,pt)` (not within 10 m of a visible enemy ground vehicle), `c4(u,tgt)`, `evasiveUntil(team)`, `FREE_BASE`, `baseOf(team)` (the main, or without a layer a deployment zone on the team's flank), `spawnPoints(team,sq)` → `[{id,n,x,y}]`, `habBlocked`, `freshSoldier`, `respawn(u,pointId)`, `npcSoldier(team,role,tier,sq,ft,x,y,name)`, `spawnSquad(team,tier,at,{secret})` → `{ok,sq}`, `poolAvailable(team)`, `deployVehicle(team,name,at)` → `{ok,v}`, `makeVehicle(team,vtype,at,extra)`, `syncPool(team,{fresh})`, `returnWrecks(say)` (`say(team,text)`: each side hears only its own wrecks).

**40-objectives** `CHAIN_TYPES`, `setupObjective(L,{lane})` (pure), `startDestructionPhase(i)`, `cacheDestroyed`, `objOn`, `activeFlags()` → `{index:[teams]}`, `hexCapturable(i,team)`, `inZone`, `stepFlag`, `objectiveStep(lines)`, `winner()` → `{team,why}|null`; front bases `FRONT_SUPPLY`, `FRONT_FOB`, `INV_FOB`, `DES_FRONT`, `DES_DEF`, `alongLine(a,b,d)`, `placeFront(t,p,name)`, `INV_ATK`, `INV_FORM`, `invasionFront(i)`, `invasionSpots(i)`, `phaseCentre(i)`, `destructionFront(i)`, `destructionSpots(i)` (form-up spots per team), `formUp(t,spots,far)`, `REGROUP`, `regroup(spots,where)` → log line; `spotCaches()` (marks an enemy cache `spotted[team]` once a unit sees it within `SPOT_CACHE` or recon covers it; called after every move, by recon and at Cleanup); TC `HEX_TICKETS`, `TC_BLEED`. A lost flag costs `game.flagTickets`, except in Invasion, where (Squad Wiki) the defenders lose nothing and the attackers gain `flagTickets`.

**45-vision** `SPOT_BASE`, `SPOT_AWR`, `SPOT_CACHE`, `spotRange(viewer,target)`, `recentFire(round)` (a shot stays visible through the other team's next turn: the rest of its round and the next one up to phase 4), a cache in `spotted[team]` stays in `spottedBy(team)`, `viewersOf(team)`, `spottedBy(team)` → `Set<id>`, `visibleUnits(team,{admin})`.

The engine's rule functions all return `{ok:false,msg}` when they refuse, and otherwise `{ok:true,...}` after writing through `W` and logging with `W.log`.

### Known engine gaps that 55-orders fills
- There is no cleanup routine (bleed-out and so on). `ORD.cleanup()` does that (§8.2).
- Nothing sets `acted`, `auraRound`, `calledBy`, `callRound`, `recon`, `used.rally`, `used.versatile`, `used.ammobag`, `setup`, `overwatch` or `needReload:false`. The orders do.
- Evasive Driving: `moveUnit` stamps `evasiveUntil=round*10+phase` of the other team's next Action phase (from `phaseTeamAt`, so it follows the alternating initiative), and `attack` gives disadvantage while `round*10+phase<=evasiveUntil` ("until next round" for either team).
- Flares (`VEH.*.flares`) have no rule. Leave them unimplemented.

---

## 4. State, units and HOOK

### `S` (20-state)
`S.units: Map<id,Unit>`, `S.game`, `S.turn {round,phase,phaseStart,hold?}`, `S.teams {1,2}`, `S.obj`, `S.roster`, `S.ledger[]`, `S.log[]` (newest first, at most 300), `S.layer` (the current layer JSON or null), `S.me {id,isDM}`, `S.isHost`, `S.local`, `S.layerIndex` (index.json), `S.unitsData` (units.json).

New fields this contract adds (written only through `W.set`):
- `S.game.over`: `null | {team:0|1|2, why, round}`. It's set when `winner()` first returns non-null. Orders other than `gm.*` are refused while it's set.
- `S.game.turnSeconds`, `S.game.fog`, `S.game.ticketScale` (`"layer"|"sheet"`), `S.game.minutesPerRound` and `S.game.npcRespawn` already exist in `DEFAULTS.game`. `S.game.autoPhase` (default `true`, a `gm.game` boolean) lets empty Orders and Cleanup phases advance on their own (`HOST.autoPhase()`).
- `S.teams[n].recon`: `[{x,y,r,until}]`, which 45-vision already reads. `S.teams[n].start`, `.epoch`, `.used`, `.wrecks`, `.ctl` (`"players"|"gm"|"ai"`), `.f`, `.u` already exist.
- `S.roster`: `{[uid]: {team:0|1|2, pc:unitId|null, ts} | null}`. It's keyed by `user.id()`, and a `null` value means removed. Store ids only, never names.

### Unit fields (for map and UI rendering)
Common: `id, kind ("pc"|"npc"|"vehicle"|"marker"|"cache"), team (0|1|2), map, x, y` (meters from the map's top-left corner, y down), `name, secret`.
Soldiers: `owner` (uid, pc only), `role, tier` (npc), `sq, ft, faction, stats` (pc), `hp, maxHp, status ("active"|"downed"|"dead"), supp, cover ("none"|"light"|"hard"), bleed, bleedLeft, bleeding, stabilized, ammo {key:n}, needReload, setup, overwatch, in` (vehicle id), `seat ("driver"|"gunner"|"commander"|"pax"), used {rally,versatile,ammobag}, mv {r,p,o,used,from}, acted ("round:phase"), auraRound, auraUsed[], deadRound, lastFail, medkitScene, struck, firedRound, loudRound, calledBy {team:round}`.
Vehicles: `vtype, hp, maxHp, status, seats {driver,gunner,commander}, pax [ids], vammo {i:n}, cargo, smoke, flares, heading, tvalue, pool, respawnMin, mainShot, weaponRound, evasiveRound, callRound, autoCrew, acted`.
Markers: `mtype` (`MARKERS` keys), `r, until` (smoke), `supply` (fob), `spotted {team:true}` (mine), `sq` (rally).
Caches: `phase, hp, maxHp, status`.
On non-admin screens, **enemy units may be redacted** (§7). Code that renders an enemy must handle a missing `hp`, `maxHp`, `ammo`, `supp`, `stats` or `vammo`.

### HOOK (20-state)
`HOOK = {unit(u), gone(u), doc(key), log(entry)}`. **Only `90-boot.js` assigns these slots** (§9). The keys passed to `HOOK.doc`:
- `"game"`, `"turn"`, `"teams"`, `"obj"`, `"roster"`: from `W.set(key,...)`, on the host
- `"ledger"`: from `W.ledger` or an undo, on the host
- `"view"`: `NET` applied a new projection (non-host screens). The whole of `S` may have changed.
- `"net"`: connection, host or read-only status changed
- `"fb"`: new order feedback arrived

On the host, `HOOK.unit` fires synchronously inside rules code, once per `W.patch`. **Handlers must only mark things dirty and render on `requestAnimationFrame`.**

---

## 5. Orders

Every player, GM and AI action is an **order**. The UI builds orders, `NET.submit` delivers them to the host, and the host runs `ORD.apply`. The AI produces the same orders, so it's held to the same rules.

### 5.1 Envelope
```js
{ oid:"k3j2...",        // rid(), set by NET.submit if missing
  seq: 1739999999123,   // per-uid monotonic: Math.max(lastSeq+1, Date.now()), set by NET.submit
  type:"attack",        // see 5.4
  actor:"unitId"|null,  // the unit doing it (null for team or GM orders)
  params:{...},         // per type, see 5.4; plain JSON only
  ts: Date.now() }
```

### 5.2 Context (who is asking). The host builds it and never trusts the client for it.
```js
ctx = { uid:string|null, admin:boolean, ai:boolean, host:boolean, team:0|1|2 }
```
- From `orders/<uid>`: `{uid, admin:false, team:S.roster[uid]?.team||0}`
- From `dm/gm/orders/<uid>` (only admins can write there): `{uid, admin:true, team:S.roster[uid]?.team||0}`
- The host's own screen: `{uid:S.me.id, admin:true, host:true, team}`
- AI: `{uid:null, ai:true, team}`. Host timers: `{uid:null, host:true, admin:true}`.

### 5.3 Validation pipeline (inside `ORD.apply`, in this order)
1. **Schema.** The type is known; `params` has its required keys; numbers are finite; points are clamped to the map (`curMapMeta(S.game.map)`); strings are trimmed and length-capped (names ≤ 32, labels ≤ 80, briefing ≤ 2000, narration ≤ 1500); referenced ids exist in `S.units`.
2. **Game over.** If `S.game.over` is set, only `gm.*`, `join`, `roll` and `check` pass.
3. **Admin-only.** `gm.*` types need `ctx.admin`.
4. **Ownership.** `canCommand(ctx,u)`:
   - admin → true
   - ai → `u.team===ctx.team && !u.owner && S.teams[u.team].ctl==="ai"`
   - player → `u.team===ctx.team` and either `u.kind==="pc" && u.owner===ctx.uid`, or (`!u.owner && S.teams[u.team].ctl==="players"`). For a vehicle, if any PC owned by someone else sits in its driver, gunner or commander seat, only that PC's owner or an admin commands it.
5. **Map.** `u.map===S.game.map` (markers and caches included).
6. **Phase**, using the phase column in 5.4:
   - `move`: `S.game.freeMove || (phaseKind()==="move" && phaseTeam()===u.team)`. The engine also checks this in `moveUnit`, `embark` and `disembark`.
   - `act`: `canActNow(u)` = `S.game.freeMove || (phaseKind()==="act" && phaseTeam()===u.team)`
   - `own`: `S.game.freeMove || phaseTeam()===u.team`
   - `any`: any phase
7. **One action per Action phase.** For types whose cost column says *action*: refuse if `u.acted===roundPhase()` (`"That unit already acted this phase."`). On success the order sets `W.patch(u,{acted:roundPhase()})`. Ammo, budgets, ranges and roles are left to the engine call, which returns `{ok:false,msg}`.
8. **Run.** `W.begin(label)`, run the handler, `W.end()`. If the handler refuses after writing something (most engine calls check before they write), call `W.undo()` so the group is rolled back. `gm.undo` itself never opens a group.
9. **Stamp the log.** Every `S.log` entry created during the order gets `by:ctx.uid`, `oid` and `tt` (the target unit's team, when the order has one). Projections use `tt` (§7).
10. **Win check.** `const w=winner(); if(w&&!S.game.over) W.set("game",{over:{...w,round:S.turn.round}})`, plus a log entry.
11. **Return** `{ok, msg, oid}`. `msg` is the engine's text on refusal, and `""` or a short note on success (for example `moveUnit`'s "stopped at the limit" note).

### 5.4 Order types
"Cost": **action** uses up the unit's one action this Action phase (step 7). **free** doesn't. In the Engine column, `u` is the actor, `t` is `S.units.get(params.target)` and `p` is `{x,y}`.

**Turn and roster**

| type | actor | params | phase | cost | engine / effect |
|---|---|---|---|---|---|
| `phase` | – | `{from:"r:p"}` | any | – | Advances one phase if `from===roundPhase()`; otherwise refuses with "Already advanced" (this blocks double clicks). From phase 5 it runs `ORD.cleanup()` first. Allowed for admin and host; for phases 0 and 5, any rostered player on a team with `ctl==="players"`; for phases 1–4, players on `phaseTeam()` when that team has `ctl==="players"`; for `ctl==="ai"`, only ai or host. Sets `turn.phaseStart=Date.now()` and logs "Team N Movement" and so on. |
| `join` | – | `{team:1\|2}` | any | – | `W.set("roster",{[uid]:{team,pc:existing||null,ts}})`. Refused if that team's `ctl!=="players"` and the sender isn't an admin. Sides lock (`sideWhy`) for non-admins: refused while the uid owns a PC on the other team, and, after round 1's Orders phase, for anyone already on the other team. Open again once the game is over or a new battle resets the round. |
| `enlist` | – | `{name,team,sq,ft,role,stats:{MRK..CRF}}` | any | – | Needs `stats` to be a permutation of `ARRAY`, `roleBlock(team,sq,ft,role,null)===null`, and no existing PC for this uid. Creates a `freshSoldier({id:rid(),kind:"pc",owner:uid,...})` at a squad rally or HAB, else `baseOf(team)` (±15 m jitter). It joins the roster as well, under the same side lock as `join`. |
| `editpc` | pc | `{name?,role?,sq?,ft?,stats?}` | any | – | `name` can change any time. `role`, `sq`, `ft` and `stats` can change only while the PC is dead, inside its main (`mainOf`), or in round 1; a role change runs `restock`. Uses `roleBlock` with `except=u.id`. |
| `roll` | any or null | `{expr,label?}` | any | free | Dice tray. `rollExpr(expr)` with `expr` matching `/^\d{0,2}d\d{1,3}([+-]\d{1,3})?$/`. Logs `kind:"roll"`. |
| `check` | soldier | `{stat,dc,adv?,dis?,label?}` | any | free | `skillCheck(u,stat,dc,{adv,dis,label})` |
| `reroll` | pc, role `rifle` | – | any | free | Versatile: once per scene (`used.versatile`). Needs an active soldier and `u.lastFail` from this scene's round; a rerolled attack also needs the shooter's Action phase and a target the attack could still take (`tgtWhy`, twice the weapon's range). `skillCheck(u,lastFail.stat,lastFail.dc,{label:"Versatile reroll"})` |
| `deploy` | – | `{team,name,x?,y?}` | any (players: phase 0 or own team's phases) | – | `deployVehicle(team,name,at)`. Players may only deploy for their own team; `at` is the team's `front` FOB after a front start (its front HAB if the FOB is gone), else `baseOf(team)` (the main, or the deployment zone in free play), with 20 m jitter. Admins may pass `x,y`. Sets `autoCrew:true` when `S.teams[team].ctl!=="players"` (the AI and GM crews). |
| `auto` | – | – | own team's move/act | – | Plays the sender's team NPCs (never a PC) for the current phase with `AI.run(ctx.team, o=>apply(o,ctx))`; every NPC order is validated with the player's own ctx. Only for teams with `ctl==="players"`. Nested orders share the `auto` order's undo group. |

**Movement and posture**

| type | actor | params | phase | cost | engine / effect |
|---|---|---|---|---|---|
| `move` | soldier or vehicle | `{x,y}` | move | free | `moveUnit(u,p,{ai:ctx.ai})`. Returns `extra` (`"mine"`, `"overwatch"`) in `msg`. |
| `undoMove` | soldier or vehicle | – | move | free | `undoMove(u)` |
| `cover` | soldier | `{level:"none"\|"light"\|"hard"}` | own | free | `W.patch(u,{cover})`. Honor system as in v2; the GM can override with `gm.patch`. |
| `embark` | soldier | `{vehicle,seat}` | move | free | `embark(u,v,seat)` (also changes seat if already aboard) |
| `seat` | soldier aboard | `{seat}` | own | free | `changeSeat(u,vehOf(u),seat)` |
| `disembark` | soldier aboard | `{x?,y?}` | move | free | `disembark(u,p\|null)`. A helicopter drop counts as Rapid Insertion. |
| `bail` | vehicle | – | any | free | `bailOut(v,commanderOrNull)`. Allowed when `vstate(v)==="CRITICAL"`, or for an admin. |
| `drag` | soldier | `{target}` | act | action | `t` must be a downed teammate within `ZONE` of `posOf(u)`. Moves `t` to the actor's position +3 m and logs it. |

**Combat**

| type | actor | params | phase | cost | engine / effect |
|---|---|---|---|---|---|
| `attack` | soldier or vehicle | `{target, weapon?, target2?, weapon2?}` | act | action | `attack(u,t,{weapon})`. Soldiers: `weapon` is a `WEAPONS` key with `dmg` (`rifle,sidearm,autorifle,gpmg,dmr,glhe,lat,hat`); if omitted, the role's primary. Vehicles: `weapon` is an index into `VEH[vtype].w`. A vehicle without `seats.gunner` or `autoCrew` is refused ("needs a gunner"). **Bound Fire:** role `mg` with `u.setup` fires a second `attack` at the same target if it's still not dead. **IFV dual** (`VEH.dual`): a second weapon at `target2` with `weapon2` (a different index) in the same order. |
| `suppress` | soldier, role `ar` | `{x,y}` | act | action | `suppressiveFire(u,p)` |
| `throw` | soldier | `{x,y,item:"frag"\|"smoke"\|"glsmoke"}` | act | action | `throwGrenade(u,p,item)` |
| `reload` | soldier, role `hat` | – | act | action | Needs `u.needReload`. Sets `needReload:false` and logs it. |
| `setup` | soldier, role `mg` | `{on:bool}` | act | action to set up, free to pack | `W.patch(u,{setup:on})` and logs it ("Setup takes a turn") |
| `overwatch` | soldier or vehicle | `{on:bool}` | act | action to go on, free to cancel | `W.patch(u,{overwatch:on})`. The engine resolves reactions in `afterMove`. |
| `recover` | soldier | – | act | action | Needs `cover!=="none"` and `supp>0`. Sets `supp:0` and logs it (v2 rule). |
| `callout` | soldier | `{target}` | act | action | Spotter call-out. `t` must be an enemy the team can see (checked first, so an unseen target gets only "Your team can't see that target."; `tgtWhy` and `c4` do the same), with `lineOfSight(posOf(u),t).clear` and `dist<=spotRange(u,t)`. Sets `W.patch(t,{calledBy:{...t.calledBy,[u.team]:S.turn.round}})`. This gives advantage on attacks against `t` this round, and lets an MBT shoot infantry without disadvantage. |
| `vsmoke` | vehicle | – | own | free | Needs `u.smoke>0`. `addSmoke(u,15,3,u.team)` (zone + adjacent = 15 m, as for frag and smoke in `WEAPONS`), `smoke-1` |
| `command` | vehicle | – | own | free | Commander call: needs `seats.commander` or `autoCrew`, once per round. Sets `callRound:S.turn.round`. |

**Medical and logistics**

| type | actor | params | phase | cost | engine / effect |
|---|---|---|---|---|---|
| `bandage` | soldier | `{target}` | act | action | `bandage(u,t)` (self allowed) |
| `revive` | soldier, role `medic` | `{target}` | act | action | `revive(u,t)` |
| `medkit` | soldier, role `medic` | `{target}` | act | action | `medkit(u,t)` |
| `giveup` | soldier, downed | – | any | – | `killSoldier(u,"gave up")` and logs it |
| `respawn` | dead soldier | `{point?}` | any | – | `respawn(u,point)`. `point` is an id from `spawnPoints(u.team,u.sq)`. |
| `resupply` | soldier, role `rifle` / truck | `{target?}` | act | action | Rifleman: needs `ammo.ammobag>0`, does `resupplyFrom(u,t)` and decrements `ammobag`. Truck (`vtype==="truck"`): `restock` every active teammate soldier within 20 m (the `supplySources` truck radius), without a target. |
| `rearm` | soldier | – | act | action | `restock(u)` when within `ZONE` of a friendly `crate` marker or within 20 m of a friendly truck with `cargo>0`. |
| `loadSupply` | truck | – | own | free | `loadSupply(v)` |
| `repair` | soldier, role `eng`/`crew` | `{vehicle}` | act | action | `repair(u,v)` |

**Building and demolition**

| type | actor | params | phase | cost | engine / effect |
|---|---|---|---|---|---|
| `build` | soldier | `{kind:"fob"\|"hab"\|"crate"\|"sandbags",x,y}` | act | action | `build(u,kind,p)` |
| `fortify` | soldier, role `eng` | `{target}` | act | action | `fortify(u,t)` |
| `mine` | soldier, role `eng` | `{x,y}` | act | action | `placeMine(u,p)` |
| `c4` | soldier, role `eng` | `{target}` | act | action | `c4(u,t)` |

**Squad Leader**

| type | actor | params | phase | cost | engine / effect |
|---|---|---|---|---|---|
| `aura` | soldier, role `sl` | – | own | free | Once per round: `W.patch(u,{auraRound:S.turn.round,auraUsed:[]})` and logs it. `rollCheck` applies it. |
| `rally` | soldier, role `sl` | `{x?,y?}` | own | free | Once per mission (`used.rally`). Within 20 m of the SL; defaults to SL +12 m. `W.add({kind:"marker",mtype:"rally",team,sq:u.sq,map,x,y,name:"Rally "+u.sq})` |
| `support` | soldier, role `sl` | `{asset:index,x,y}` | act | action | A commander asset from `unitData(team).ca`, or the default `["Artillery barrage","Recon drone"]`. Cost is 1 CP (`res(team,"cp")`); air assets (v2's regex) cost `AIR_CP` = 2, 1 when `arch==="us"` (the perk is "1 less"; at a base of 1 it made US air free and unlimited). Exposed as `ORD.assetCost(asset,team)`. If the name matches `/recon\|uav\|drone/i`, push `{x,y,r:300,until:round+1}` to `teams[n].recon`. Otherwise `blast(u,p,"3d6",20,{w:{cls:"explosive"}})` + `applySupp(u,{...p,id:"strike"},"explosive",false,1,40)`, log `kind:"attack"`, `W.ledger(team,"cp",-cost,asset)`. Table additions (the sheet gives no support numbers): v2's 3d6, with the radius cut from 25 m to the Artillery vehicle's 20 m. |

**GM** (`ctx.admin` required)

| type | params | effect |
|---|---|---|
| `gm.game` | `{patch}` | `W.set("game",patch)` using only these keys: `map, mode, type, mission, briefing, events, suppDecay, flagTickets, freeMove, fog, ticketScale, turnSeconds, npcRespawn, minutesPerRound, hostNote`. A `mode` change also sets `teams[1].ctl="players"` and `teams[2].ctl` to `gm`, `ai` or `players`, and (like a `gm.team` ctl change) drops roster entries on a side players no longer control, unless that uid's PC is on it. A `map` change also does `W.set("obj",{type:"free"})` and calls `syncLayer()`. |
| `gm.team` | `{team,patch:{f?,u?,ctl?}}` | A faction change (`f`) without `u` defaults `u` to that faction's Air Assault unit (or the first one) in `S.unitsData`. A change to `f` or `u` resets `used:{}` and `wrecks:[]`. |
| `gm.layer` | `{layer:id\|null,lane?,factions?:bool}` | `null` → `W.set("obj",{type:"free"})`. Otherwise `L=LAYERS[S.game.map].find(l=>l.id===layer)`. It sets `W.set("obj",setupObjective(L,{lane}))`, `S.layer=L` (through `syncLayer()`) and `game.type=L.mode`. Tickets: with `ticketScale==="layer"`, `start.tickets=L.t[n-1]` (×1.1 when `arch==="mil"`), and each team's `epoch+1` (which resets the ledger). With `factions:true`, `teams[n].u=L.df[n-1]` and `.f` comes from that unit. For Destruction, `startDestructionPhase(0)`. Both branches start a new battle (`newBattle`): each team's `epoch+1`, `turn` round 1 phase 0, per-round unit stamps (`mv`, `acted`, `firedRound`, `calledBy`...) cleared, `deadRound` and smoke `until` rebased to the new round, wrecks dropped and `used` recounted from the pool vehicles left on the board (`syncPool(n,{fresh:true})`). Logs the lane and flag chain. |
| `gm.res` | `{team,res:"tickets"\|"supply"\|"cp",delta}` | `W.ledger(team,res,delta,"GM")` |
| `gm.spawn` | `{what:"npc"\|"squad"\|"marker"\|"vehicle"\|"cache",team,x,y,role?,tier?,mtype?,vtype?,count?(1-12),secret?,name?}` | `npcSoldier`, `spawnSquad(team,tier,p,{secret})`, a marker (`MARKERS` key; `fob` gets `supply:0`, `mine` gets `spotted:{}`, `smoke` goes through `addSmoke`), `makeVehicle(team,vtype,p,{autoCrew:true})`, or a cache (`hp:20,maxHp:20`). Same ring layout as v2. Insurgent (`arch==="ins"`) NPCs spawn `secret` in `gm` mode. |
| `gm.patch` | actor + `{patch}` | Only these keys: `hp, supp, status, name, secret, cover, team, tier, bleeding, stabilized, overwatch, setup, cargo, supply`. A `status` change to downed or dead fills `bleed` and `deadRound` the way `applyDamage` and `killSoldier` do. |
| `gm.place` | actor + `{x,y}` | Teleports, ignoring phase and budget: `W.patch(u,{x,y,mv:null})`, and moves passengers along. For markers and caches, `moveUnit(u,p,{gm:true})`. |
| `gm.restore` | actor | `freshSoldier` stats in place (soldiers), or full `hp` and `status:"active"` (vehicles and caches) |
| `gm.remove` | actor | `W.del(u)`. Unseats passengers first. If it's a PC, clears `roster[owner].pc`. A pool vehicle goes back to its pool (`syncPool`). |
| `gm.scene` | – | `scene+1`. Clears `used.versatile` and `used.ammobag` on every unit. (Medkit-per-scene keys off `scene` already; a new battle clears `medkitScene` with the other round stamps.) |
| `gm.turn` | `{round?,phase?}` | `W.set("turn",{...,phaseStart:Date.now()})` |
| `gm.clearDead` | – | `W.del` every non-PC dead soldier and destroyed vehicle |
| `gm.clearLog` | – | `S.log.length=0`, then `HOOK.log(null)`. The host rewrites `dm/log`. |
| `gm.undo` | `{id?}` | `W.undo()`, then `refreshSmokes()`. Logs "GM undid: <label>". `id` is the `W` group the GM saw on top (`dm/state.undo`); if something else landed first, it refuses. If the undo changed the round or phase, it restarts `turn.phaseStart` and sets `turn.hold=roundPhase()`: the AI and the turn timer leave that phase alone (`ORD.held()`) until it's advanced or `gm.resume`d. |
| `gm.resume` | – | Clears `turn.hold`. |
| `gm.event` | – | `die(6)` on `S.game.events`, logged with `kind:"roll"`. The effects are narrative (the GM adjudicates). |
| `gm.toMain` | – | Puts every active soldier and vehicle on the map at `mainOf(team)` with jitter |
| `gm.roster` | `{uid,team}` | Sets or clears (`team:0` → `null`) a roster entry. Clearing it also frees the player's soldier (`owner:null`), so the player can join again |
| `gm.narrate` | `{text}` | `W.log({kind:"system",actor:"Narrator",result:"narration",text})` |
| `gm.purgeV2` | – | Host-only side effect (not `W`). `HOST.purgeV2()` deletes the v2 docs (§11). |
| `gm.front` | – | Flag, hex and cache layers. Skips the approach march and sets `obj.front=true`. RAAS/AAS: each side holds the flags up to the middle one and forms up `FRONT_GAP` (135 m) past its edge, using the shorter side's room for both; each gets a front FOB (10 supply) + HAB at most `FRONT_FOB` (200 m) behind the middle flag's edge. Invasion: attackers form up 200 m short of the first flag, defenders on it; `invasionFront(-1)` gives each a FOB + HAB. Destruction: attackers form up 120 m from the phase's caches toward their main; defenders split by squad onto the caches, 20 m behind them; `destructionFront(phase)`. Territory Control: each side forms up on its border hex nearest the neutral hexes (or the map centre), with a FOB + HAB just behind it. With `obj.front`, Cleanup moves the Invasion bases up when a flag falls (the attacker FOB `INV_ATK` 240 m short of the next flag) and `cacheDestroyed` moves the Destruction bases to the next phase (`placeFront(t,p,name)` in 40-objectives replaces a team's `front` FOB/HAB, keeping its supply); then, at that Cleanup, every active soldier and vehicle more than `REGROUP` (250 m) from its side's form-up spot (`invasionSpots`/`destructionSpots`) rejoins it, as at the start (`formUp`), so the walk between objectives is skipped. Downed soldiers stay put. Used by the solo seed and the wizard's "Start at the front line". |
| `gm.tickets` | `{scale:"table"\|"layer"}` | Sets both teams' `start.tickets` so `res()` equals the layer's tickets (×1.1 for militia), times `clamp(n/TABLE_SIDE,.1,1)` for `"table"`, where n is the larger side's live soldiers (TC layers also ×`TABLE_TC`; Invasion and Destruction defenders also ×`TABLE_DEF`, since their layer tickets are 3–5× the attackers'). Minimum 10. The wizard ("Starting tickets", default table) and the solo seed send it after spawning. |
| `gm.clearBoard` | `{keepPCs?}` | Removes every unit (or every unit but the PCs) in one order, unseating passengers and clearing `roster[uid].pc` for removed PCs. The wizard uses it instead of one `gm.remove` per unit. Removed pool vehicles go back to their pools. |

### 5.5 Feedback
`ORD.apply` returns `{ok,msg,oid}`. On a non-host screen, `NET.submit(order)` resolves with that same object once it shows up in `vis/<uid>.fb`. Once `ack` passes an order whose feedback scrolled out, `vis/<uid>.done` (the last 60 `[oid,ok]`) settles it; an order in neither never reached the host (another screen of the same uid overwrote it) and resolves `ok:false`. If nothing arrives within 10 s it resolves `{ok:false,msg:"The host didn't answer. Is the GM's table open?",oid,timeout:true}`. The UI shows `msg` as a toast whenever `!ok` (and when `msg` is non-empty on success).

---

## 6. Database: paths, documents and access rules

**Path parity (count the segments):** even = document, odd = collection. TODO's `dm/orders/<uid>` has three segments, which is a collection path, so admin orders live at **`dm/gm/orders/<uid>`** (four segments).

`60-host.js` exports these exactly:
```js
const PATHS = {
  lock:"locks/host",                         // doc, lease (admins acquire)
  state:"dm/state", units:"dm/units", log:"dm/log",   // docs, admin read/write (authoritative)
  gmOrders:"dm/gm/orders",                    // collection; doc per admin uid
  orders:"orders",                            // collection; doc per player uid
  pub:"pub/view",                             // doc, everyone reads
  vis:"vis",                                  // collection; doc per uid (vis/<uid>)
  v2:{game:"game/state",tokens:"tokens",hidden:"dm/vault/hidden",players:"players",rolls:"rolls"},
};
const DB_RULES = [
  {path:"",              read:"view",     write:"admin"},
  {path:"dm",            read:"admin",    write:"admin"},
  {path:"vis",           read:"admin",    write:"admin"},
  {path:"vis/{self}",    read:"view",     write:"admin"},
  {path:"orders",        read:"admin",    write:"admin"},
  {path:"orders/{self}", read:"interact", write:"interact"},
];
const CAPABILITIES = {db:{rules:DB_RULES}, user:{scopes:["profile"]}, room:{topics:{ping:"interact"}}, sample:{}};
```
What this means:
- Only admins (Editors and the owner) write shared state, so **only an admin's screen can host**. With no admin online, players see "Waiting for the GM to open the table".
- Contributors write only `orders/<their id>`.
- Everyone signed in reads `pub/view`, and their own `vis/<id>`.
- `user.can("data.write")` reports on the **root** rule, so it's `false` for Contributors even though they can write their orders. **Don't use it to decide read-only.** A player is read-only only when `user.id()` is null, or when their first write to `orders/<uid>` rejects with `invalid_argument`. Then set `NET.status.readOnly=true` and fire `HOOK.doc("net")`.

### Document shapes
```js
// locks/host: lease only. acquire({holder:uid+"#"+tabId, ttlMs:30000, data:{uid}}); renew every 10 s and when the tab becomes visible.
// A host that hasn't renewed for 25 s (HOST._leaseOk) applies no orders, runs no clock and writes nothing until it renews.

// dm/state
{ v:3, rev:int, ts, game, turn, teams, obj, roster, ledger:[...], cursors:{"p:<uid>":seq, "g:<uid>":seq},
  undo:{id,label}|null, wid:int, uslot:0|1, migrated:{from:"v2",ts}|null, build:BUILD_INFO|null }
// dm/units (slot 0) and dm/units2 (slot 1)
{ v:3, rev, wid, units:{[id]:Unit} }
// The two unit slots alternate so units and state commit as a pair: units go to the spare slot with a new wid, then
// dm/state (same wid) names it in uslot. A failed write leaves dm/state naming the old slot, which still matches it.
// dm/log
{ v:3, rev, entries:[LogEntry...] }      // newest first, ≤300

// orders/<uid>  and  dm/gm/orders/<uid>   (only that client writes it, one write at a time)
{ v:3, seq:lastSeq, q:[Order...], ts }    // q holds only orders with seq > the ack the client last saw; at most 20
// Every screen of a uid shares the doc: each order carries `tab`, and a write keeps the other tabs' pending orders it has seen.

// pub/view   (everyone)
{ v:3, rev, ts, host:uid|null, build, game, turn, teams, obj, roster, units:[Unit...], log:[LogEntry...≤60] }
// vis/<uid>  (that player, plus admins)
{ v:3, rev, team:0|1|2, units:[Unit...], log:[LogEntry...≤60], own?:{recon,used,wrecks}, fb:[{oid,ok,msg,ts}...≤10], done:[[oid,0|1]...≤60], ack:{p:seq,g:seq} }

// LogEntry (engine W.log + order stamping)
{ id, ts, round, kind:"check"|"attack"|"system"|"roll", actor, team, result, text, detail, notes, by?, oid?, tt? }
```
**Teams in projections.** Clients have no ledger, so in `pub/view` and `vis/*` each team is written as `{...S.teams[n], start:{tickets:res(n,"tickets"),supply:res(n,"supply"),cp:res(n,"cp")}, base:S.teams[n].start}`. Clients set `S.ledger=[]`, so `res()` returns the current values unchanged, and the UI shows "current / base" for tickets. Under fog, `pub/view` drops each team's `recon`, `used` and `wrecks`; a player's `vis/<uid>.own` carries their own team's, which `_applyView` merges back into `S.teams[team]`.

**Size caps.** A document holds at most 256 KiB. If a serialized `dm/units` passes 200 KB, the host prunes dead NPC soldiers whose `deadRound<round-5` (when `npcRespawn` is off) and destroyed vehicles older than 3 rounds. If `pub/view` or `vis/*` passes 200 KB, it drops the log to 20 entries. When `S.ledger.length>800`, the host folds the oldest 400 entries that aren't referenced by `W.stack` into one entry per `(team,res,epoch)` (`id:"fold-"+rid()`, `why:"earlier rounds"`), so `res()` doesn't change.

---

## 7. Projections

`HOST.project(team, uid)` (pure apart from reads) builds `vis/<uid>`. `HOST.projectPublic()` builds `pub/view`.
- **Units.** For `vis`, `visibleUnits(team)` (secret units excluded; fog applied when `S.game.fog`). For `pub`, `visibleUnits(0)`: with fog off that's every non-secret unit apart from mines; with fog on, only neutral units and smoke.
- **Redaction.** Units of another team in `vis`/`pub` keep only `id, kind, team, map, x, y, in, role, tier, vtype, mtype, status, cover, name, sq, ft, heading, r, until, faction`. Your own team's units are sent whole.
- **Log.** An entry is visible to team T when `!S.game.fog || !e.team || e.team===T || e.tt===T`. `pub` only gets entries with `!S.game.fog || !e.team`. Each takes the newest 60.
- `vis/<uid>` is written for every uid in `S.roster`, and for every uid that has sent an order (for `fb`/`ack`), admins included. A uid stays on that list for the host session once rostered, so a removed player gets a team 0 view. Under fog, projections wait until `HOST.terrainReady()` (this map's terrain with heights). The timer, auto-advance and the AI wait for `HOST.mapReady()` (this map's terrain and layer list fetched, or failed), local tables included.
- **Admins who aren't the host** don't use projections. They subscribe to `dm/state`, both unit slots (taking the higher `wid`) and `dm/log`, and fill `S` with the full truth, ledger included. That also makes them a ready standby if the host's lease lapses.
- **Applying on clients (`NET`).** `S.game/turn/teams/obj/roster` come from `pub`. `S.units` is a new `Map` built from `vis.units` when a `vis` doc with `team` exists and carries the same host session (`hs`) as `pub`, otherwise from `pub.units`. `S.log` comes from `vis.log` or `pub.log`. Set `S.ledger=[]`, call `syncLayer()` and `refreshSmokes()`. If `S.game.map` changed, call `DATA.ensureMap`. Then fire `HOOK.doc("view")`. Ignore a document whose `rev` is lower than the last one applied from that same path.

---

## 8. Per-file contracts

### 8.1 `50-ai.js` (TODO 1)
Engine file. No DOM, no `window`, no timers. It **only produces orders**; it never calls `W` or a writing rules function directly.
```js
const AI = {
  run(team, apply=(o)=>ORD.apply(o,{uid:null,ai:true,team})) -> {issued:int, ok:int, failed:int},
      // Plays the current phase for `team` (phaseKind() "move" or "act") unit by unit.
      // It re-reads S after every apply (earlier moves change later choices).
      // At most one move order per unit per Movement phase and one action per Action phase,
      // plus free orders (cover, aura, rally, vsmoke, command).
  planUnit(u, team) -> Order[],   // pure: the orders this unit would issue right now (for tests and debugging)
  step(ctx={uid:null,host:true,admin:true,ai:true}) -> boolean,
      // Plays one phase of the turn engine for AI-controlled phases. If phaseTeam() has ctl "ai" and the phase is move or act,
      // it runs run(team) and then ORD.apply({type:"phase",params:{from:roundPhase()}},ctx).
      // If both teams are "ai" and the phase is 0 or 5, it just advances. Returns whether it advanced.
      // HOST and scripts/simulate.js both use this.
  known(team) -> Unit[],          // enemies the AI may use: spottedBy(team) plus memory of last-seen positions (≤2 rounds old)
  reset(),                        // clears memory (new game or layer)
  mem:{}                          // per-team memory: {lastSeen:{id:{x,y,round}}, roles:{sq:"attack"|"defend"}, ...}
};
```
- **The AI controls** units where `u.team===team && !u.owner` and `S.teams[team].ctl==="ai"`. It must not use enemy positions outside `AI.known(team)`, which means no reading of `S.units` for enemies directly.
- **Behaviors (TODO 1).** Its tuning numbers are `// add:` constants at the top of the file.
  - *Cohesion:* squad members end their moves within `COHESION` (55 m) of their SL, on a `FORM_R` (26 m) ring, and points with squadmates within `SPREAD` (12 m) score worse, so one 20 m strike can't take a whole squad.
  - *Attack/defend split:* squads get `attack` or `defend` from `activeFlags()` / `S.obj` (TC: border hexes from `hexCapturable`; Destruction: the defender guards caches, the attacker searches the polygons of `O.phases[O.phase]`).
  - *Flanking:* attack squads approach from a bearing at least 60° away from the bearing of the main friendly contact, so `flankedBy` gives them advantage.
  - *Least exposure:* score about 8 candidate points within `moveBudgetLeft(u)` by counting known enemies with `lineOfSight` to them (lower is better) and by elevation, then `cover:"light"`, or `"hard"` within 8 m of sandbags.
  - *AT* (`lat`/`hat`) target vehicles first; `hat` reloads when `needReload`.
  - *Medics* revive or bandage before they shoot.
  - *MG* sets up when an enemy is known within `gpmg` range, and stays set up.
  - *AR* uses `suppress` on clustered enemies (2+ within 15 m).
  - *SL:* `aura` every round when 2+ squadmates are within `EARSHOT`; `rally` once, 50–150 m behind the squad; `support` when `res(team,"cp")>0` and 3+ known enemies cluster within 20 m (the strike radius).
  - *Engineers* `build` a `fob` near a truck with cargo, `sandbags` on defended flags, and lay mines on roads near defended flags (use the mains-to-flag line).
  - *Commitment:* attack squads within `ASSAULT_R` (250 m) of their goal weigh exposure at `EXPO_ASSAULT`; one that hasn't gained 20 m in `STALL_ROUNDS` (2) goes in ignoring exposure (no standoffs out of sight).
  - *Destruction hunt:* without a known cache, attackers search where they see defenders (inside a cache zone or within `HUNT_R` of it) before sweeping the polygons, and the SL flies a recon drone over the goal (1 CP).
  - *Dead AI soldiers* `respawn` at their squad's rally or a HAB, whichever is nearest the squad's goal, then the main.
  - *Vehicles* with `autoCrew` move toward the active flags while staying out of known AT range when they can, and fire `attack` with their best weapon index for the target type.

### 8.2 `55-orders.js` (TODO 2)
Engine file. No DOM.
```js
const LAYERS = {};      // mapId -> layer array (the public/data/layers/<map>.json content); filled by DATA (browser) or tests
function syncLayer(){ S.layer=(LAYERS[S.game.map]||[]).find(l=>l.id===S.obj?.layer)||null; return S.layer; }
function roleBlock(team,sq,ft,role,exceptId) -> string|null   // ported from v2 (squad 9, fireteam size, kit lists, PER_SQUAD + HAT+, FS ≤3, PLA flexible, TEAM_MAX)
function canCommand(ctx,u) -> boolean                      // §5.3 step 4
function canActNow(u) -> boolean                           // §5.3 step 6 "act"
const ORD = {
  TYPES:{ [type]:{actor:"soldier"|"vehicle"|"unit"|"pc"|null, phase:"move"|"act"|"own"|"any", cost:"action"|"free"|null, admin:bool, label:"Attack", run(u,params,ctx)->{ok,msg}} },
  apply(order, ctx) -> {ok,msg,oid},                       // §5.3, authoritative, writes through W
  can(type, u, ctx, params?) -> string|null,              // cheap precheck without W: steps 2-7 only (reason, or null)
  actionsFor(u, ctx) -> [{type,label,target:"unit"|"point"|"seat"|"none"|"form", free:bool, why:string|null}],
      // every order type usable by this unit right now, for the UI's buttons (`why` is the disabled reason)
  ctx(uid, admin) -> ctx,                                   // builds a client-side ctx from S.roster for prechecks
  cleanup() -> lines[],                                     // the Cleanup step (below); called by the "phase" order from phase 5
  advance(ctx) -> {ok,msg},                                 // = apply({type:"phase",params:{from:roundPhase()}},ctx)
  canAdvance(ctx) -> boolean,
  timerLeft(now=Date.now()) -> seconds|null,              // S.game.turnSeconds - elapsed since S.turn.phaseStart
};
```
**`ORD.cleanup()`** runs inside the `phase` order's `W` group, in this order. It writes everything with `W` and returns log lines.
1. **Bleeding:** an active soldier with `bleeding` loses 1 HP. At 0 it goes `downed` (`bleed=bleedLeft??3`, `stabilized:false`, `bleeding:false`).
2. **Bleed-out:** a downed, unstabilized soldier gets `bleed-1` and `bleedLeft=bleed`. At 0, `killSoldier(u,"bled out")`.
3. **Vehicle fire:** every soldier aboard a `CRITICAL` vehicle takes `applyDamage(null,s,"1d4",{w:{cls:"explosive"}})`.
4. **Suppression decay:** `supp=max(0,supp-S.game.suppDecay)`. Clears `auraUsed`.
5. **Smoke expiry:** delete smoke markers with `until<=S.turn.round+1`, then `refreshSmokes()`. Recon expiry: `teams[n].recon` keeps `until>=round+1`.
6. **Overruns:** a rally with an active enemy soldier within 50 m (`// add:`, same radius as `habBlocked`) is deleted and logged. A HAB isn't deleted; `habBlocked` already stops spawns there.
7. **Wrecks:** `returnWrecks(say)`, to each team's own Cleanup line.
8. **NPC respawn:** if `S.game.npcRespawn`, every dead `npc` whose team isn't `ctl:"players"`, with `round>=deadRound+2` and `res(team,"tickets")>0`, does `respawn(u)`.
9. **Objectives:** `objectiveStep(lines)`.
10. Then the `phase` order sets `turn={round:round+1,phase:0,phaseStart:Date.now()}` and logs `"Round N begins"` with the lines as `detail`.

### 8.3 `60-host.js` (TODO 3 + 4)
Browser file, but no side effects at load. It may use `window.claude`, timers and `localStorage` inside functions.
```js
const NET = {
  status:{online:false, connecting:true, isHost:false, hostId:null, readOnly:false, lastView:0, error:null},
  db:null, user:null, room:null, sample:null, tabId:rid(),
  async connect() -> {online},   // claude.use db,user,room,sample (each .catch→null). db null → offline.
                                  // Sets S.me={id:await user.id(), isDM:await user.canEdit()}. Admins get HOST.elect().
                                  // Subscribes: admins → dm/state, dm/units, dm/log, own vis; players → pub/view, vis/<me>, own orders doc (for seq).
                                  // Room: on("ping") → MAP.showPing; onPeers → MAP.cursors + UI.peers.
  startLocal() -> void,           // solo (§10): S.local=true, S.isHost=true, S.me={id:"local",isDM:true}; restore or seed
  submit(order) -> Promise<{ok,msg,oid}>,
      // Fills oid, seq and ts. Host (or local): ORD.apply right away with the host ctx. Otherwise appends it to the
      // pending queue and writes orders/<uid> (players) or dm/gm/orders/<uid> (admins): one write in flight, batching
      // whatever piled up. Resolves from vis/<uid>.fb, or times out after 10 s (§5.5).
  myTeam() -> 0|1|2,              // S.roster[S.me.id]?.team, else the team of my PC, else 0
  units() -> Unit[],              // what this screen draws: host/admin → all of S.units (or visibleUnits(team) when UI.playerView);
                                  // others → [...S.units.values()] (already the projection)
  ping(p), presence(patch),       // room emit("ping",{x,y,map,team,gm}) and presence({cur:[x,y],map,team,gm}), throttled to 60 ms; no-ops offline
  hidePeer(v) -> bool,            // under fog, a player's screen drops cursors and pings from the other side and from the GM
                                  // under fog no screen sends them at all (presence goes with cur:null, ping returns false): the room reaches everyone
  async narrate(prompt) -> string // sample(prompt,{modelTier:"quick",cache:false}).text; throws {code} on failure
};
const HOST = {
  elect(),                // every 10 s: acquire locks/host ({holder:S.me.id+"#"+NET.tabId, ttlMs:30000}); on gain → start(); on loss → stop()
  async start(),          // S.isHost=true; load dm/*, or migrate v2 (§11), or init DEFAULTS; W.sink=HOST.sink;
                          // subscribe to the orders and dm/gm/orders collections; tick(); fires HOOK.doc("net")
  stop(),                 // S.isHost=false; W.sink=null; unsubscribe from the order collections; fires HOOK.doc("net")
  sink:{unit(id,u,applied), doc(key,tgt,patch), ledger(e,added), log(e)},   // marks the dm/pub/vis docs dirty and schedules a flush
  flush() -> Promise,     // coalesced: at most once every 400 ms (backs off to 5 s on resource_exhausted). Writes only
                          // the docs whose JSON changed, in the order dm/units|dm/units2, dm/log, dm/state, pub/view, vis/*; one write in flight per doc
  project(team,uid) -> visDoc, projectPublic() -> pubDoc,   // §7
  onOrders(snap, admin),  // for each doc (id=uid): apply q items with seq > cursors[(admin?"g:":"p:")+uid], ascending,
                          // at most 30 per uid per 10 s (extra ones get fb "Slow down"); records fb and ack
  tick(),                 // after every apply and on a 1 s timer while hosting: AI turns (AI.step after 600 ms, one phase per tick),
                          // turn timer (when ORD.timerLeft()<=0 → ORD.advance(host ctx)), and the ledger fold
  autoPhase() -> boolean, // Orders/Cleanup advance by themselves after AUTO_DELAY (900 ms) when game.autoPhase, no freeMove, no GM hold,
                          // not PvP (both ctl "players"), not AI vs AI (AI.step plays those) and not while UI.busy (the wizard)
  async migrateV2() -> boolean,   // §11
  async purgeV2(),
  seedDemo(),             // the solo/demo setup (§10)
  saveLocal(), loadLocal(), // solo persistence to localStorage "sd3:solo" (try/catch; per-viewer convenience only)
  unload()                // pagehide: flushes only what is still waiting (a solo table saves on every change, so a cleared save stays cleared)
};
```
- **The host's own orders** call `ORD.apply` directly (no db round trip) and then `HOST.flush()`.
- **Host's screen:** `S` is the truth, and `HOOK.unit` fires on every patch. Boot's `HOOK` wiring renders it.
- **Takeover:** the new host reads `dm/*` (which it's already subscribed to as an admin) and carries on. The undo stack doesn't survive a takeover.
- **Never write on a timer when nothing changed.** Lease renewal goes through `acquire`. The turn timer is computed on each screen from `S.turn.phaseStart` and `S.game.turnSeconds`, never written as a countdown.

### 8.4 `70-map.js` (TODO 5)
Browser file. It reads `S`, `NET.units()` and the pure engine queries. It never writes state; anything the user does goes out through callbacks.
```js
const MAP = {
  init(elId="map"),   // creates the Leaflet map (CRS.Simple, as in v2), its layers and MAP_CSS; binds .tools [data-tool] buttons; readout
  setMap(id),         // image overlay maps/<id>.webp, 300 m grid with keypad labels (v2 drawGrid), fit bounds; idempotent
  sync(),             // full diff of NET.units() against the markers, plus objectives() and smokes; rAF-coalesced
  unit(u), gone(u),   // incremental (host); rAF-coalesced
  objectives(),       // flag chains (O.chain/own/v, active = activeFlags()), TC hexes (O.hexes; rx/ry from S.layer.hexes[i]),
                      // Destruction zone polygons for O.phases[O.phase], mains (mainOf), FOB radius (BUILD.fob.r)
  select(id|null),    // highlight; rings: budget (phaseOrigin(u).o, moveLimit(u)), weapon range (weaponOf(u).rng*ZONE and x2), EARSHOT for SL
  pick({kind:"unit"|"point", prompt, filter?:(u)=>bool, from?:Unit, range?:m}) -> Promise<{unit}|{point}|null>,
                      // Esc or right-click → null. Shows its prompt through MAP.onPrompt(text|null).
  flyTo(idOrPoint), showPing(p), cursors(peers), center()->{x,y},
  ll(x,y), xy(latlng),
  tool:"select",      // "select"|"ruler"|"los"|"ping"
  // callbacks the UI assigns in UI.init():
  onSelect:null,      // (id|null)
  onMove:null,        // (u, {x,y}) after the user confirms a tap-to-move or a drag
  canMove:null,       // (u) -> bool   (UI returns !ORD.can("move",u,ORD.ctx(S.me.id,S.me.isDM)))
  onPrompt:null,      // (text|null)
  onPingSend:null,    // ({x,y})  → NET.ping
};
```
- **Tokens:** v2 look and CSS classes (`.tok`, `.tok.vehicle`, `.tok.marker`, `.sel`, `.downed`, `.dead`, `.hidden` for `secret`). Team colour is relative to the viewer: `blue` = `NET.myTeam()` (team 1 when that's 0), `red` = the other team, `neutral` = 0. Vehicles carry a passenger count badge, a heading tick and a damage state colour (`vstate`). Units aboard a vehicle (`in`) aren't drawn on their own. On `(pointer:coarse)`, tokens are 1.3× bigger. Tokens (not markers or caches) closer on screen than a token's width fan out on a sunflower spiral around their centre, with a thin leader line to the true spot; this is display only and redone each frame and on zoom, and `nearPick` uses the drawn spot.
- **Markers:** FOB (with a radius circle), HAB, rally, crate, sandbags, mine (only when it's in `NET.units()`), smoke (a `r` circle), cache, obj.
- **Tap-to-move:** with the select tool and a selected unit where `MAP.canMove(u)`, a tap on the map draws a ghost path from the unit to the tap point, clamped to `moveBudgetLeft(u)`, with a label showing distance, zones and `elevation` Δ. A confirm bar (**Move** / **Cancel**) appears inside the map container, and **Move** calls `MAP.onMove(u,p)`. On desktop, dragging a token gives the same preview, and dropping it confirms right away.
- **Ruler:** two clicks. The label shows distance, zones and the selected unit's weapon bands.
- **LOS tool:** two clicks. `lineOfSight(a,b)` with 1.7 m eyes; the line is green when clear and red past the blocking point (`by`). Shows both elevations.
- **Readout (`#readout`):** on hover, `gridRef` · `E/S` meters · `elevation(x,y)` m.
- **Map-only CSS** (ghost path, confirm bar, LOS line, hexes, badges) goes in a `MAP_CSS` string inside `MAP` that `init()` injects as a `<style>`. The v2 token and flag CSS stays in `index.src.html`.

### 8.5 `80-ui.js` + `src/index.src.html` (TODO 6)
**`index.src.html` becomes:** `<title>`, the Google Fonts links, `<style>/*LEAFLET_CSS*/` followed by the v2 CSS (kept, then extended), the HTML shell below, `<script src=".../leaflet/1.9.4/leaflet.min.js"></script>`, then `<script>\n/*V3_JS*/\n</script>`. No other inline JS.

**Shell ids** (the v2 ones are kept; **new** ones are marked):
`#app` › `header.bar` (`.brand`, `#mapName`, `#modeChip`, `#res`, **`#timer`**, `.spacer`, `#peers`, **`#hostChip`**, `#roleChip`, `#enlistBtn`) · `main.stage` (`#map`, `#banner`, `.hud` › `#phase`, `#readout`, `.tools` with `button[data-tool=select|ruler|los|ping]`; `#turnbox`) · `aside.panel` (**`#panelToggle`**, `nav.tabs` with `button[data-tab=sheet|teams|log|gm|codex|rules]`, `#gmTab` on the GM button, `#pane`) · `#modal` › `#modalBox` · **`#toasts`**.
MAP owns `#map`, `.tools` and `#readout`. UI owns everything else.

```js
const UI = {
  sel:null, tab:"sheet", playerView:false,
  init(),             // binds tabs, panel toggle and buttons; assigns MAP.onSelect/onMove/canMove/onPrompt/onPingSend
  render(),           // header, phase strip, turnbox, timer, panel (v2's focus-preserving renderPanel logic)
  dirty(part?),       // rAF-coalesced render ("log" re-renders the panel only when the Log tab is open)
  select(id|null),    // sets UI.sel, MAP.select, switches to the Sheet tab
  order(type, actor, params) -> Promise<{ok,msg}>,   // NET.submit + toast on !ok
  toast(msg, kind?),  // kind: "fail"|"win"|undefined
  peers(list),        // avatars from room peers (user.profiles)
  openEnlist(existing?)
};
```
- **Sheet tab:** soldier (stats, HP, suppression vs grit, ammo per `WEAPONS` key, status pills, cover) or vehicle (seats via `seatsOf`, passengers, each weapon with its `vammo`, cargo, smoke, `vstate` + `VSTATES` text). **Action buttons come from `ORD.actionsFor(u,ctx)`**: `target:"unit"` → `MAP.pick({kind:"unit"})`; `"point"` → `MAP.pick({kind:"point"})`; `"seat"` → a modal listing the seats with `canSit` reasons; `"form"` → inline inputs (skill check, enlist). Disabled buttons show `why` as their title. GM controls (patch, place, restore, remove, reveal/hide via `secret`) appear when `S.me.isDM`.
- **Teams tab:** the objective chain, hexes and phase status; tickets, supply and CP via `res()` (current/`base`); squads (port v2's `squadRoster`); join buttons (`join` order); player names via `user.profiles` (store ids only; set names with `textContent`).
- **Log tab:** `S.log`, the dice tray (`roll` order), names via `by`.
- **GM tab** (`S.me.isDM`): game type and layer (from `S.layerIndex[S.game.map]`; lane picker; "use layer factions"), fog, turn timer (`turnSeconds`), ticket scale, minutes per round, NPC respawn, suppression decay, flag tickets, free move, mode, teams (faction, unit, ctl), resources ±, spawn (npc, squad, marker, vehicle, cache at `MAP.center()` or a picked point), vehicle pools (`poolAvailable`), mission and briefing, events, narrator (`NET.narrate` then `gm.narrate`), housekeeping (scene, turn reset, clear dead, clear log, **undo**, purge v2), a "player view" toggle (`UI.playerView`), "Auto-advance empty phases" (`autoPhase`), and host status.
- **New game wizard:** in Squad vs AI the Forces step offers Easy / Normal / Hard (table addition): the AI fields as many squads as Team 1, one tier lower / the same tier / one tier higher (past either end of `TIERS` it's one squad fewer / more). Editing Team 2's squads or tier by hand makes it Custom. Options include "Auto-advance empty phases" (not in PvP).
- **Codex tab:** roles (`ROLES` + loadout `items` + `WEAPONS` stats + `REC`), weapons table, vehicles (`VEH`: hp, armor, def, spd, crew, pax, weapons, special, weak, tickets), factions (`FACTIONS`, `ARCH`, units from `S.unitsData`), tiers, buildables (`BUILD`).
- **Rules tab:** built from the v3 data (d20+stat vs Defense, ranges in zones, `SUPP`, `PHASES`, health, `VSTATES`, game types). **No v2 `BANDS`.** Mark table additions (`add:true`).
- **Turnbox:** the current phase, whose turn it is, "AI is playing…" when `ctl==="ai"`, and the advance button (`ORD.canAdvance` → `ORD.advance` through `UI.order("phase",null,{from:roundPhase()})`). While `HOST.autoPhase()` holds it says the phase moves on by itself (the button still works). **`#timer`:** `ORD.timerLeft()` re-rendered every second (display only).
- **Banner:** `S.game.over` → a win or loss banner relative to `NET.myTeam()`. `MAP.onPrompt` text goes in the banner too.
- **Phone (≤900px or `pointer:coarse`):** the panel is a bottom drawer, `UI.drawer` = `"closed"|"peek"|"full"` (`UI.setDrawer`; `UI.open` is `drawer!=="closed"`). Tap `#panelToggle` for peek ↔ full, swipe it up or down a step, `#panelClose` closes. `#app.sheet-peek`/`.sheet-full` set `--over` (how far the drawer covers the map: `min(34dvh,300px)` / `min(74dvh,640px)`), and the HUD, banner, toasts and the move confirm bar sit that far up. Picking a unit opens the peek, so the map above it still takes tap-to-move; map picks for an action close it and restore it after. Tap targets are at least 40 px.
- **Read-only** (`NET.status.readOnly`, or no roster team): hide the order buttons and show "Spectating".

### 8.6 `90-boot.js` + `scripts/build.js` (TODO 7)
```js
const DATA = {
  async loadCore(),          // fetch data/layers/index.json → S.layerIndex; data/units.json → S.unitsData (toast on failure)
  async ensureMap(mapId),    // once per map: LAYERS[mapId] (data/layers/<map>.json), terrain/<map>.txt (base64 of public/terrain/<map>.bin) → setTerrain(mapId,buf|null);
                             // then syncLayer(), refreshSmokes(), MAP.setMap(mapId), MAP.sync(). Concurrent calls share one promise.
};
const BOOT = { async start(), wire() };   // the file ends with: BOOT.start();
```
**`scripts/build.js`:**
- Reads `src/index.src.html`.
- Builds the JS from `src/js/*.js` matching `/^\d\d-[\w-]+\.js$/`, sorted. It's `"use strict";\nconst BUILD_INFO={commit,dirty,date};\n`, then each file prefixed with `/* ---- <name> ---- */`. `commit` comes from `git rev-parse --short HEAD`, falling back to `"dev"`; `dirty` from `git status --porcelain`.
- Escapes `</script` as `<\/script`.
- Replaces `/*V3_JS*/` and `/*LEAFLET_CSS*/` using a replacer **function** (so `$&` stays literal).
- Writes `dist/index.html` (with the document skeleton, as now) and `dist/artifact.html` (the page body without the skeleton, which is what gets published), then copies `public/`.
- Fails if a placeholder is missing.

**`package.json` scripts:** add `"test":"node --test test/"` and `"sim":"node scripts/simulate.js"`. Keep `build`, `serve`, `extract` and `maps`.

---

## 9. Boot sequence (`BOOT.start`)
1. `BOOT.wire()` assigns the HOOKs:
   - `HOOK.unit=u=>{MAP.unit(u);UI.dirty()}` and `HOOK.gone=u=>{MAP.gone(u);UI.dirty()}`
   - `HOOK.doc=k=>{` for `"game"` or `"view"`, if `S.game.map!==TERRAIN.mapId`, `DATA.ensureMap(S.game.map)`; for `"obj"`, `"view"` or `"game"`, `syncLayer();MAP.objectives()`; for `"view"`, `MAP.sync()`; then `UI.dirty(k)` `}`
   - `HOOK.log=e=>UI.dirty("log")`
2. `UI.init(); MAP.init("map"); UI.render()` shows a "Connecting…" state.
3. `await Promise.all([DATA.loadCore(), NET.connect()])`.
4. If online: `NET.connect` has already subscribed. Admins start `HOST.elect()`. The first projection or `dm/*` snapshot fires `HOOK.doc("view")`. If there's no `pub/view` yet and the viewer isn't an admin, show "Waiting for the GM to open the table".
5. If offline (no `window.claude`, or `use("db")` resolved null): `await DATA.ensureMap("gorodok")`, then `NET.startLocal()`.
6. `await DATA.ensureMap(S.game.map); MAP.sync(); UI.render()`.
7. `window.addEventListener("pagehide",()=>HOST.unload())`. `window.onerror` and `unhandledrejection` → `UI.toast`.

---

## 10. Solo / offline mode
This happens when `window.claude` is missing, or `claude.use("db")` resolves `null` (signed out, not granted, or top-level). It works like v2's solo table, with the same code paths:
- `NET.startLocal()`: `S.local=true`, `S.isHost=true`, `S.me={id:"local",isDM:true}`, `W.sink=HOST.sink` (flush → `HOST.saveLocal()` instead of the db; no projections are written). Order feedback comes back right away. The `room` and `sample` features hide themselves when null.
- `HOST.loadLocal()` restores `{state,units,log}` from `localStorage["sd3:solo"]`. If there's nothing there (or it throws), `HOST.seedDemo()` sets up:
  - mode `ai`, `teams[2].ctl="ai"`
  - `gm.layer` with `Gorodok_RAAS_v1`
  - roster `{local:{team:1}}`
  - team 1: a player squad `spawnSquad(1,"vet",main1)`, whose SL becomes a PC owned by `"local"` (`kind:"pc",owner:"local",stats:REC.sl`)
  - team 2: one AI squad at its main
  - briefing "Solo game against the AI. Share the artifact with your squad to play live."
- The GM tab offers **New solo game** (clears the local save, then `seedDemo`). The AI runs through `HOST.tick` → `AI.step`, exactly as it does online.

---

## 11. v2 migration (`HOST.migrateV2`, run by the first host when `dm/state` doesn't exist)
Read `game/state`, `tokens/*`, `dm/vault/hidden/*`, `players/*` and `rolls/*` (newest 60). If `game/state` doesn't exist, initialize from `DEFAULTS` instead and return false. Never delete the v2 docs here; `gm.purgeV2` does that later on request.

- **game:** `{...DEFAULTS.game, map, mode, suppDecay, flagTickets, briefing, events, freeMove}`. `mission`: v2 `"RAAS"` becomes `"Advance and Secure"`; other values are kept if they're in `MISSIONS`, otherwise `"Skirmish"`. `type` is `"RAAS"` when `raas` is set, else `"free"`.
- **turn:** `{round, phase:(phase>5?0:phase), phaseStart:Date.now()}`.
- **teams[n]:** `{...team0(), f:fac(f), u, ctl, used:used||{}, start:{tickets, supply:supply??10, cp:cp??2}, epoch:1, wrecks:[]}`. v2 game states without `teams` (the older flat `tickets/supply/command`) map onto team 1, as v2's `mergeGame` did.
- **obj:** from `raas`: `{type:"RAAS", layer, layerName, map, lane, chain, own, v, attacker:0, done:null}`. Layer ids carry over (`Gorodok_RAAS_v1` style); if the id isn't in `LAYERS[map]`, keep the obj anyway (`mainOf` returns null).
- **Soldiers** (`pc`/`npc`): `team` `"blue"`→1, `"red"`→2, `"neutral"`/null→0; `role` `"at"`→`"lat"`. `maxHp=maxHpFor(u)`, `hp=round(hp/oldMax*maxHp)` (clamped, and 0 if dead). `ammo=newLoadout(role)`. Drop `dress`, `rb` and `mv`. Keep `stats, owner, sq, ft, tier, status, supp, cover, bleed, bleedLeft, bleeding, stabilized, setup, overwatch, used, deadRound, name`. `map=map||game.map`.
- **Vehicles:** `vtype` mapping is `{truck:"truck",light:"light",boat:"tech",td:"td",apc:"apc",ifv:"ifv",tank:"mbt",heli:"heli",aheli:"aheli",spa:"spa"}`. Build them with `makeVehicle(team,vtype,{x,y},{id,name,tvalue:tickets})` (plus `pool`, `tvalue`, `respawnMin` from the unit pool when `name` is one of its vehicles), then `hp` from the HP ratio and `status`.
- **Markers:** keep `mtype` (`obj,rally,fob,cache,mine`). `fob` gets `supply:0`, `mine` gets `spotted:{}`. Hidden-vault docs get `secret:true`.
- **Roster:** `players/<uid>` `{team}` becomes `{team, pc:<id of the pc with owner===uid>||null, ts}`.
- **Log:** v2 rolls become entries `{id:docId, ts, round:null, kind, actor, team:null, result, text, detail, notes, by}`.
- Write `dm/units`, `dm/log` and `dm/state` with `migrated:{from:"v2",ts}`, then publish `pub/view`.
- `HOST.purgeV2()` deletes every doc in `tokens`, `dm/vault/hidden`, `players` and `rolls`, plus `game/state` and `locks/ai`.

---

## 12. Tests and simulation hooks
- **`scripts/engine.js`** (Boot owner): `module.exports=function loadEngine({upTo="55",seed}={})`.
  - It concatenates `src/js/*.js` whose two-digit prefix is ≤ `upTo`, and finds every top-level name with `/^(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/gm`.
  - It appends `;({${names.join(",")}})` (shorthand object) and runs the result once with `vm.runInContext` in a context holding `console`, `setTimeout`, `clearTimeout`, `Date`, `Math`, `JSON`.
  - It returns that object (which includes `S`, `W`, `HOOK`, `ORD`, `AI`, `LAYERS`, `setTerrain` and the rest), after calling `seedRng(seed)` when given.
- So files 00–55 must not touch anything outside those context globals, **at load or at run time**. Tests fill `LAYERS[map]` from `public/data/layers/<map>.json`, `S.unitsData` from `units.json`, and call `setTerrain(map, fs.readFileSync("public/terrain/<map>.bin"))`.
- `scripts/simulate.js` (TODO 9): set `teams[1].ctl=teams[2].ctl="ai"`, then loop `AI.step()` until `S.game.over` or a round cap.
- Every engine function an order uses must work with `S.isHost` false and `W.sink` null (true in Node).

---

## 13. v2 code in `index.src.html`: reused or replaced

| v2 section | v3 |
|---|---|
| CSS (lines 7–152) | **Kept** in `index.src.html`, extended by UI (timer, toasts, phone bottom sheet) and by `MAP_CSS` |
| HTML shell (155–192) | **Kept and extended** with the new ids (§8.5) |
| DATA, HELPERS, `VCLASS`, `BANDS` | **Replaced** by `00-data`/`10-util`. `VCLASS` and `BANDS` are gone. |
| `FakeDB`, `queued`, `patchTok`, `saveGame`, `addLog` | **Replaced** by `W` + the host sink + `NET` |
| MAP (`initMap`, `applyMap`, `drawGrid`, `updateGridDetail`, ruler, ping, `tokHtml`, `renderToken`, `drawRings`, `renderRaas`) | **Ported** into `MAP`. Grid, keypads, ruler, ping and token markup are kept; flags are generalised to every mode. |
| RAAS (`rollRaas`, `activeFlags`, `captureStep`) | **Replaced** by `40-objectives` + `gm.layer` |
| RULES ENGINE (`rollCheck`, `attack`, `applyDamage`, `treat`, `heal`, `cleanupPhase`, `nextPhase`) | **Replaced** by `30/35` + `ORD` |
| AI BOT (`runAI`) | **Replaced** by `50-ai` |
| Panels (`sheetHtml`, `squadRoster`, `teamsHtml`, `logHtml`, `gmHtml`, `vehiclePool`, `codexHtml`, `rulesHtml`, `renderPanel`, `resolveNames`) | **Ported** into `UI`. The markup and look are kept; every mutation becomes `UI.order(...)`. Codex and Rules are rebuilt from v3 data. |
| ENLIST (`roleBlock`, `openEnlist`) | `roleBlock` → **`55-orders`**. `openEnlist` → `UI.openEnlist` (submits `enlist`/`editpc`; the role bonus inputs are gone). |
| ACTIONS map | **Replaced** by `ORD.actionsFor` + `UI.order` |
| BOOT (`mergeGame`, `subscribe`, `seedLocal`, `boot`) | **Replaced** by `NET`, `HOST` (`migrateV2`, `seedDemo`) and `BOOT` |

---

## Key globals (quick reference)
`AI {run, planUnit, step, known, reset, mem}` · `ORD {TYPES, apply, can, actionsFor, ctx, cleanup, advance, canAdvance, timerLeft}` · `LAYERS` · `syncLayer()` · `roleBlock()` · `canCommand()` · `canActNow()` · `NET {status, connect, startLocal, submit, myTeam, units, ping, presence, narrate}` · `HOST {elect, start, stop, sink, flush, project, projectPublic, onOrders, tick, migrateV2, purgeV2, seedDemo, saveLocal, loadLocal}` · `PATHS` · `DB_RULES` · `CAPABILITIES` · `MAP {init, setMap, sync, unit, gone, objectives, select, pick, flyTo, showPing, cursors, center, ll, xy, tool, onSelect, onMove, canMove, onPrompt, onPingSend}` · `UI {init, render, dirty, select, order, toast, peers, openEnlist, sel, tab, playerView}` · `DATA {loadCore, ensureMap}` · `BOOT {start, wire}` · `BUILD_INFO` (injected by build.js).
