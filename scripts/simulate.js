// Headless AI-vs-AI battles for the balance pass. Plays seeded games across maps and modes through AI.step
// (the same orders and Cleanup the page runs) and reports win rates, pace, tickets, captures, suppression and kills.
//   node scripts/simulate.js [--games 40] [--rounds 30] [--map gorodok,narva] [--mode RAAS,AAS] [--seed 1]
//     [--tickets table|layer|N] [--squads 2] [--factions mirror|layer] [--fog] [--no-front] [--decay N] [--flag-tickets N] [--set "NAME=VALUE;NAME=VALUE"] [--json out.json] [--quiet] [--trace]
// --set rewrites an engine const before loading (e.g. --set "CAP_STEP=20;FRONT_GAP=[120,120]") so tuning values can be tried without edits.
const fs = require("fs"), path = require("path");
const loadEngine = require("./engine");

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf("--" + k); return i >= 0 && argv[i + 1] != null && !argv[i + 1].startsWith("--") ? argv[i + 1] : d; };
const flag = k => argv.includes("--" + k);
const LAYER_DIR = path.join(__dirname, "..", "public", "data", "layers");
const ALL_MODES = ["RAAS", "AAS", "Invasion", "TC", "Destruction"];
const DEF_MAPS = ["gorodok", "narva", "foolsroad", "yehorivka", "fallujah", "kohat"];
const listMaps = () => fs.readdirSync(LAYER_DIR).filter(f => f.endsWith(".json") && f !== "index.json").map(f => f.slice(0, -5));
const modesOn = m => { try { return new Set(JSON.parse(fs.readFileSync(path.join(LAYER_DIR, m + ".json"), "utf8")).map(l => l.mode)); } catch { return new Set(); } };

const OPT = {
  games: +arg("games", 40), rounds: +arg("rounds", 30), seed: +arg("seed", 1), squads: +arg("squads", 2),
  tickets: arg("tickets", "table"), factions: arg("factions", "mirror"), fog: flag("fog"), front: !flag("no-front"),
  maps: arg("map", null) ? (arg("map") === "all" ? listMaps() : arg("map").split(",")) : DEF_MAPS,
  modes: arg("mode", null) ? arg("mode").split(",") : ALL_MODES,
  set: arg("set", "") ? Object.fromEntries(arg("set").split(";").map(s => s.split("="))) : {},
  stall: +arg("stall", 6), trace: flag("trace"), decay: arg("decay", null) == null ? null : +arg("decay"), flagTickets: arg("flag-tickets", null) == null ? null : +arg("flag-tickets"),
};
// Finds `NAME = value` in a const declaration (top level or inside a module closure) and swaps the value.
const patchSrc = code => { for (const [k, v] of Object.entries(OPT.set)) {
  const m = new RegExp(`^[ \\t]*const\\b[^\\n]*?\\b${k}\\s*=\\s*`, "m").exec(code); if (!m) throw new Error(`--set: no const ${k}`);
  let i = m.index + m[0].length, d = 0; const a = i;
  for (; i < code.length; i++) { const c = code[i]; if ("([{".includes(c)) d++; else if (")]}".includes(c)) d--; else if (!d && (c === "," || c === ";" || c === "\n")) break; }
  code = code.slice(0, a) + v + code.slice(i); } return code; };

function play({ map, mode, seed }) {
  const E = loadEngine({ upTo: "55", seed, patch: Object.keys(OPT.set).length ? patchSrc : null });
  loadEngine.loadMap(E, map);
  const { S, ORD, AI, LAYERS, W, VEH, WEAPONS } = E;
  const layers = LAYERS[map].filter(l => l.mode === mode); if (!layers.length) return null;
  const L = layers[(seed >>> 0) % layers.length];
  const gm = { uid: "gm", admin: true, host: true, team: 0 };
  const must = o => { const r = ORD.apply(o, gm); if (!r.ok) throw new Error(`${o.type} refused: ${r.msg}`); return r; };
  must({ type: "gm.game", params: { patch: { map, mode: "ai", fog: OPT.fog, npcRespawn: true, ...(OPT.decay != null ? { suppDecay: OPT.decay } : {}), ...(OPT.flagTickets != null ? { flagTickets: OPT.flagTickets } : {}) } } });
  for (const n of [1, 2]) must({ type: "gm.team", params: { team: n, patch: { ctl: "ai" } } });
  must({ type: "gm.layer", params: { layer: L.id, factions: true } });
  if (OPT.factions === "mirror") { const T1 = S.teams[1]; must({ type: "gm.team", params: { team: 2, patch: { f: T1.f, u: T1.u } } }); }
  if (!/^(layer|table)$/.test(OPT.tickets)) for (const n of [1, 2]) { // a number scales the layer's tickets so attacker/defender ratios survive
    const base = Math.max(L.t?.[0] || 250, L.t?.[1] || 250), want = Math.round(+OPT.tickets * (L.t?.[n - 1] || base) / Math.min(L.t?.[0] || base, L.t?.[1] || base));
    const d = want - E.res(n, "tickets"); if (d) must({ type: "gm.res", params: { team: n, res: "tickets", delta: d } }); }
  const O = S.obj, cache0 = () => [...S.units.values()].find(u => u.kind === "cache");
  const anchor = n => {
    if (O.hexes) { const hs = O.hexes.filter(h => h.own === n); const h = hs[Math.floor(hs.length / 2)] || O.hexes[0]; return { x: h.x, y: h.y }; }
    if (O.phases) { const c = cache0(); return n === O.defender ? { x: c.x, y: c.y } : { x: c.x + 350, y: c.y + 350 }; }
    return E.mainOf(n) || { x: n === 1 ? 1000 : 3000, y: 2000 };
  };
  for (const n of [1, 2]) { const a = anchor(n);
    for (let s = 0; s < OPT.squads; s++) must({ type: "gm.spawn", params: { what: "squad", team: n, tier: "vet", x: a.x + s * 40, y: a.y + s * 40 } });
    must({ type: "gm.spawn", params: { what: "npc", team: n, role: "eng", tier: "vet", x: a.x + 20, y: a.y } });
    must({ type: "gm.spawn", params: { what: "npc", team: n, role: "mg", tier: "vet", x: a.x, y: a.y + 20 } });
    must({ type: "gm.spawn", params: { what: "vehicle", team: n, vtype: "ifv", x: a.x - 30, y: a.y - 30 } });
    must({ type: "gm.spawn", params: { what: "vehicle", team: n, vtype: "truck", x: a.x - 30, y: a.y + 30 } }); }
  if ((O.chain || O.phases || O.hexes) && OPT.front) must({ type: "gm.front", params: {} });
  if (OPT.tickets === "table") must({ type: "gm.tickets", params: { scale: "table" } });

  // Kills by weapon: the order being applied names the weapon; a soldier downed by it and later bleeding out still counts for it.
  let cur = "other"; const lastHit = {}, kills = {}, shots = {};
  const wname = (o, u) => { const p = o.params || {};
    if (o.type === "attack") { if (u?.kind === "vehicle") { const V = VEH[u.vtype]; return (V.w[p.weapon]?.n || "vehicle") + (p.weapon2 != null ? "+" + V.w[p.weapon2]?.n : ""); } return WEAPONS[p.weapon]?.n || p.weapon; }
    if (o.type === "throw") return WEAPONS[p.item]?.n || p.item; if (o.type === "suppress") return WEAPONS.autorifle.n;
    if (o.type === "c4") return "C4"; if (o.type === "support") return "Support strike"; if (o.type === "move") return "Overwatch / mines";
    return o.type; };
  const apply0 = ORD.apply; let orders = 0, refused = 0, crashes = 0;
  ORD.apply = (o, ctx) => { cur = o.type === "phase" ? "Cleanup (bleeding, fire)" : wname(o, S.units.get(o.actor));
    const r = apply0(o, ctx); orders++; if (!r.ok) { refused++; if (/^That order failed/.test(r.msg)) crashes++; }
    else if (/^(attack|throw|suppress|support)$/.test(o.type)) shots[cur] = (shots[cur] || 0) + 1;
    cur = "other"; return r; };
  const patch0 = W.patch.bind(W);
  W.patch = (u, p) => { if (u && p && E.isSoldier(u)) {
      if (p.hp != null && p.hp < (u.hp ?? 0) && cur !== "Cleanup (bleeding, fire)") lastHit[u.id] = cur;
      if (p.status === "dead" && u.status !== "dead") { const k = cur === "Cleanup (bleeding, fire)" && lastHit[u.id] ? lastHit[u.id] : cur; kills[k] = (kills[k] || 0) + 1; kills._team = kills._team || { 1: 0, 2: 0 }; kills._team[u.team]++; delete lastHit[u.id]; } }
    return patch0(u, p); };

  const ownStr = () => O.chain ? S.obj.own.join("") : O.hexes ? S.obj.hexes.map(h => h.own).join("") : O.phases ? "p" + S.obj.phase : "";
  const tick = () => [E.res(1, "tickets"), E.res(2, "tickets")];
  const curve = [tick()], caps = { 1: 0, 2: 0 }, neut = { 1: 0, 2: 0 }, supp = []; let prevOwn = S.obj.chain ? S.obj.own.slice() : S.obj.hexes ? S.obj.hexes.map(h => h.own) : null;
  let quiet = 0, maxQuiet = 0, stalledAt = null, stuck = 0;
  while (!S.game.over && S.turn.round <= OPT.rounds) {
    if (S.turn.phase === 5) { // Cleanup next: sample suppression after both Action phases, before it decays
      const sol = [...S.units.values()].filter(u => E.isSoldier(u) && E.alive(u) && u.map === S.game.map);
      if (sol.length) supp.push({ avg: sol.reduce((a, u) => a + (u.supp || 0), 0) / sol.length, sup: sol.filter(E.isSuppressed).length / sol.length, max: Math.max(...sol.map(u => u.supp || 0)) }); }
    const ph = S.turn.phase, k0 = (kills._team ? kills._team[1] + kills._team[2] : 0);
    if (!AI.step()) { if (++stuck > 4) throw new Error(`AI stuck at ${E.roundPhase()}`); } else stuck = 0;
    if (ph === 5 || S.game.over) {
      const now = S.obj.chain ? S.obj.own : S.obj.hexes ? S.obj.hexes.map(h => h.own) : null; let moved = false;
      if (now && prevOwn) now.forEach((o, i) => { if (o === prevOwn[i]) return; moved = true; if (o) caps[o]++; else neut[prevOwn[i]]++; });
      if (now) prevOwn = now.slice();
      const t = tick(), last = curve[curve.length - 1]; curve.push(t);
      if (moved || t[0] !== last[0] || t[1] !== last[1]) quiet = 0; else quiet++;
      maxQuiet = Math.max(maxQuiet, quiet); if (quiet >= OPT.stall && stalledAt == null) stalledAt = S.turn.round;
      if (OPT.trace) trace(E, t);
    }
  }
  ORD.apply = apply0; W.patch = patch0;
  const kt = kills._team || { 1: 0, 2: 0 }; delete kills._team;
  const over = S.game.over;
  return { map, layer: L.id, mode, seed, over: over ? { team: over.team, why: over.why, round: over.round } : null, rounds: Math.min(S.turn.round, OPT.rounds),
    tickets: tick(), curve, caps, neut, supp, kills, shots, deaths: kt, maxQuiet, stalledAt, orders, refused, crashes, own: ownStr(),
    attacker: O.attacker || 0, factions: [S.teams[1].f, S.teams[2].f] };
}

// --trace: one line per round with flag meters, live soldiers and where each AI squad is headed.
function trace(E, t) {
  const { S, AI } = E, O = S.obj, live = n => [...S.units.values()].filter(u => E.isSoldier(u) && u.team === n && E.alive(u)).length;
  const goalPos = (key) => { if (!key) return null; const i = +key.slice(1); return key[0] === "f" ? O.chain[i] : key[0] === "h" ? O.hexes[i] : null; };
  const flags = O.chain ? O.chain.map((z, i) => `${O.own[i]}${O.v[i] ? "(" + O.v[i] + ")" : ""}`).join(" ") : O.hexes ? `hex ${[0, 1, 2].map(k => O.hexes.filter(h => h.own === k).length).join("/")}` : `phase ${O.phase}`;
  const sq = [1, 2].map(n => { const M = AI.mem[n] || {}; return Object.entries(M.roles || {}).map(([k, r]) => { const lead = [...S.units.values()].find(u => u.team === n && u.sq == k && u.role === "sl" && E.alive(u)); const g = goalPos(M.goals?.[k]);
    return `${k}:${r[0]}${M.goals?.[k] || ""}${lead && g ? "@" + Math.round(E.dist(E.posOf(lead), g)) : ""}`; }).join(","); });
  console.error(`  r${S.turn.round - 1} T ${t.join("/")} live ${live(1)}/${live(2)} | ${flags} | T1 ${sq[0]} | T2 ${sq[1]}`);
}

/* ---------- report ---------- */
const pct = (a, b) => b ? Math.round(100 * a / b) + "%" : "–";
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
const f1 = n => Number.isFinite(n) ? n.toFixed(1) : "–";
function report(R) {
  const out = []; const by = {};
  for (const r of R) (by[r.mode] = by[r.mode] || []).push(r);
  out.push(`Squads & Dragons simulation: ${R.length} games, ${OPT.rounds} rounds max, ${OPT.squads} squads + ENG/MG/IFV/truck per side, tickets ${OPT.tickets}, factions ${OPT.factions}, fog ${OPT.fog ? "on" : "off"}${OPT.front ? ", front-line start" : ""}${OPT.decay != null ? ", suppression decay " + OPT.decay : ""}${OPT.flagTickets != null ? ", flag tickets " + OPT.flagTickets : ""}${Object.keys(OPT.set).length ? ", set " + JSON.stringify(OPT.set) : ""}`);
  out.push("");
  out.push("mode         games  T1 win  T2 win  draw/none  atk win  avg win rd  win rd range  stalled  caps/game  neut/game  deaths/rd  supp avg  suppressed  why");
  const row = (name, rs) => {
    const won = rs.filter(r => r.over), w1 = won.filter(r => r.over.team === 1).length, w2 = won.filter(r => r.over.team === 2).length;
    const atk = rs.filter(r => r.attacker), aw = atk.filter(r => r.over && r.over.team === r.attacker).length;
    const wr = won.map(r => r.over.round), st = rs.filter(r => r.stalledAt != null).length;
    const caps = avg(rs.map(r => r.caps[1] + r.caps[2])), neut = avg(rs.map(r => r.neut[1] + r.neut[2]));
    const dpr = avg(rs.map(r => (r.deaths[1] + r.deaths[2]) / Math.max(1, r.rounds)));
    const sp = rs.flatMap(r => r.supp), whys = {};
    for (const r of won) { const k = /tickets/.test(r.over.why) ? "tickets" : /every flag/.test(r.over.why) ? "flags" : /Objective/.test(r.over.why) ? "objective" : r.over.why; whys[k] = (whys[k] || 0) + 1; }
    out.push([name.padEnd(12), String(rs.length).padStart(5), pct(w1, rs.length).padStart(7), pct(w2, rs.length).padStart(7), pct(rs.length - w1 - w2, rs.length).padStart(10),
      (atk.length ? pct(aw, atk.length) : "–").padStart(8), f1(avg(wr)).padStart(11), (wr.length ? `${Math.min(...wr)}–${Math.max(...wr)}` : "–").padStart(13), pct(st, rs.length).padStart(8),
      f1(caps).padStart(10), f1(neut).padStart(10), f1(dpr).padStart(10), f1(avg(sp.map(s => s.avg))).padStart(9), pct(avg(sp.map(s => s.sup)) * 100, 100).padStart(11),
      "  " + Object.entries(whys).map(([k, v]) => `${k} ${v}`).join(", ")].join(" "));
  };
  for (const m of ALL_MODES) if (by[m]) row(m, by[m]);
  row("all", R);
  out.push("");
  out.push("Tickets left (mean T1 / T2) at round:");
  const marks = [1, 5, 10, 15, 20, 25, 30].filter(x => x <= OPT.rounds);
  for (const m of ALL_MODES) if (by[m]) out.push(`  ${m.padEnd(12)}` + marks.map(x => { const v = by[m].map(r => r.curve[Math.min(x, r.curve.length - 1)]);
    return `r${x} ${Math.round(avg(v.map(t => t[0])))}/${Math.round(avg(v.map(t => t[1])))}`; }).join("  "));
  out.push("");
  const K = {}, SH = {}; for (const r of R) { for (const k in r.kills) K[k] = (K[k] || 0) + r.kills[k]; for (const k in r.shots) SH[k] = (SH[k] || 0) + r.shots[k]; }
  const tk = Object.values(K).reduce((a, b) => a + b, 0);
  out.push(`Kills by weapon (${tk} total, ${f1(tk / R.length)} per game; shots = attack/throw/suppress/support orders):`);
  for (const [k, v] of Object.entries(K).sort((a, b) => b[1] - a[1])) out.push(`  ${k.padEnd(28)} ${String(v).padStart(5)}  ${pct(v, tk).padStart(4)}  shots ${SH[k] || 0}`);
  const sp = R.flatMap(r => r.supp);
  out.push(""); out.push(`Suppression at end of round: mean ${f1(avg(sp.map(s => s.avg)))} pts, ${pct(avg(sp.map(s => s.sup)) * 100, 100)} of soldiers suppressed, peak ${Math.max(0, ...sp.map(s => s.max))}`);
  const crashes = R.reduce((a, r) => a + r.crashes, 0); if (crashes) out.push(`!! ${crashes} orders threw`);
  out.push(`Stalemates (no capture or ticket change for ${OPT.stall}+ rounds): ${R.filter(r => r.stalledAt != null).map(r => `${r.map} ${r.mode} s${r.seed} @r${r.stalledAt}`).join("; ") || "none"}`);
  out.push(`Unfinished after ${OPT.rounds} rounds: ${R.filter(r => !r.over).map(r => `${r.map} ${r.mode} s${r.seed} (${r.tickets.join("/")}, ${r.own})`).join("; ") || "none"}`);
  return out.join("\n");
}

const combos = []; for (const map of OPT.maps) { const on = modesOn(map); for (const mode of OPT.modes) if (on.has(mode)) combos.push({ map, mode }); }
if (!combos.length) { console.error("No layers for those maps and modes."); process.exit(1); }
// Spread games so every mode gets an even share, then rotate maps inside each mode.
const byMode = {}; for (const c of combos) (byMode[c.mode] = byMode[c.mode] || []).push(c);
const modeList = Object.keys(byMode), R = [], t0 = Date.now();
for (let i = 0; i < OPT.games; i++) {
  const mode = modeList[i % modeList.length], list = byMode[mode], c = list[Math.floor(i / modeList.length) % list.length], seed = OPT.seed + i;
  let r; try { r = play({ ...c, seed }); } catch (e) { console.error(`#${i + 1} ${c.map} ${c.mode} s${seed}: FAILED ${e.stack || e}`); process.exitCode = 1; continue; }
  if (!r) continue; R.push(r);
  if (!flag("quiet")) console.error(`#${i + 1} ${c.map} ${c.mode} s${seed}: ${r.over ? `T${r.over.team} r${r.over.round} (${r.over.why})` : `no result after ${r.rounds} (${r.tickets.join("/")}, ${r.own})`}`);
}
console.log(report(R));
console.log(`\n${R.length} games in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
if (arg("json", null)) fs.writeFileSync(arg("json"), JSON.stringify({ opt: OPT, games: R }, null, 1));
if (R.some(r => r.crashes)) process.exitCode = 1; // an order that throws is an engine bug: fail CI
