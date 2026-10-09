// Headless smoke test: loads the engine (00-55) in a sandbox, sets up an AI-vs-AI game on a real layer, plays it
// through AI.step (orders + Cleanup) and checks that nothing throws, units move, tickets drop and the game can end.
//   node scripts/smoke.js [--map gorodok] [--layer Gorodok_RAAS_v1] [--rounds 30] [--seed 7] [--tickets 60] [--squads 2] [--quiet]
const assert = require("assert");
const loadEngine = require("./engine");

const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const MAP = arg("map", "gorodok"), ROUNDS = +arg("rounds", 30), SEED = +arg("seed", 7), TICKETS = +arg("tickets", 60), SQUADS = +arg("squads", 2);
const quiet = process.argv.includes("--quiet");

function run({ map = MAP, layer = arg("layer", null), mode = "RAAS", rounds = ROUNDS, seed = SEED, fog = false } = {}) {
  const E = loadEngine({ upTo: "55", seed });
  loadEngine.loadMap(E, map);
  const { S, ORD, AI, LAYERS, W } = E;
  const L = layer ? LAYERS[map].find(l => l.id === layer) : LAYERS[map].find(l => l.mode === mode);
  assert(L, `no ${layer || mode} layer on ${map}`);
  const gm = { uid: "gm", admin: true, host: true, team: 0 };
  const must = (o, ctx = gm) => { const r = ORD.apply(o, ctx); assert(r.ok, `${o.type} refused: ${r.msg}`); return r; };
  must({ type: "gm.game", params: { patch: { map, mode: "ai", fog, npcRespawn: true } } });
  must({ type: "gm.team", params: { team: 1, patch: { ctl: "ai" } } });
  must({ type: "gm.team", params: { team: 2, patch: { ctl: "ai" } } });
  must({ type: "gm.layer", params: { layer: L.id, factions: true } });
  for (const n of [1, 2]) { const d = TICKETS - E.res(n, "tickets"); if (TICKETS && d) must({ type: "gm.res", params: { team: n, res: "tickets", delta: d } }); }
  // Forces spawn at their mains (or by the objective); flag layers then skip the long approach with gm.front.
  const O = S.obj;
  const anchor = n => {
    if (O.hexes) { const hs = O.hexes.filter(h => h.own === n); const h = hs[Math.floor(hs.length / 2)] || O.hexes[0]; return { x: h.x, y: h.y }; }
    if (O.phases && n === O.defender) { const c = [...S.units.values()].find(u => u.kind === "cache"); return { x: c.x, y: c.y }; }
    if (O.phases) { const c = [...S.units.values()].find(u => u.kind === "cache"); return { x: c.x + 350, y: c.y + 350 }; }
    return E.mainOf(n) || { x: n === 1 ? 1000 : 3000, y: 2000 };
  };
  for (const n of [1, 2]) for (let s = 0; s < SQUADS; s++) { const a = anchor(n); must({ type: "gm.spawn", params: { what: "squad", team: n, tier: "vet", x: a.x + s * 40, y: a.y + s * 40 } }); }
  // An engineer and an MG per team, plus a truck and an IFV, so every AI branch gets exercised.
  for (const n of [1, 2]) { const a = anchor(n);
    must({ type: "gm.spawn", params: { what: "npc", team: n, role: "eng", tier: "vet", x: a.x + 20, y: a.y } });
    must({ type: "gm.spawn", params: { what: "npc", team: n, role: "mg", tier: "vet", x: a.x, y: a.y + 20 } });
    must({ type: "gm.spawn", params: { what: "vehicle", team: n, vtype: "ifv", x: a.x - 30, y: a.y - 30 } });
    must({ type: "gm.spawn", params: { what: "vehicle", team: n, vtype: "truck", x: a.x - 30, y: a.y + 30 } }); }
  if (O.chain) must({ type: "gm.front", params: {} });
  E.HOOK.unit = () => {}; // engine must not depend on hooks
  // Every order goes through ORD.apply; a handler that throws is caught there and reported as "That order failed".
  const apply0 = ORD.apply, crashes = [], refused = {}; let orders = 0;
  ORD.apply = (o, ctx) => { const r = apply0(o, ctx); orders++;
    if (!r.ok) { if (/^That order failed/.test(r.msg)) crashes.push(`${o.type}: ${r.msg}`); const k = `${o.type}: ${r.msg.replace(/\d+/g, "#")}`; refused[k] = (refused[k] || 0) + 1; }
    return r; };

  const start = new Map([...S.units.values()].filter(u => E.isSoldier(u) || u.kind === "vehicle").map(u => [u.id, { x: u.x, y: u.y }]));
  const t0 = { 1: E.res(1, "tickets"), 2: E.res(2, "tickets") };
  let steps = 0, stuck = 0, attacks = 0; const t = Date.now();
  while (!S.game.over && S.turn.round <= rounds) {
    const before = E.roundPhase(); const adv = AI.step(); steps++;
    if (!adv) { stuck++; assert(stuck < 5, `AI.step didn't advance from ${before}: ${JSON.stringify(ORD.can("phase", null, { uid: null, ai: true, host: true, admin: true }))}`); }
    else stuck = 0;
    assert(W.group === null, "a W group was left open");
    for (const u of S.units.values()) {
      if (E.isSoldier(u)) { assert(Number.isFinite(u.hp), `${u.id} hp ${u.hp}`); assert(Number.isFinite(u.x) && Number.isFinite(u.y), `${u.id} position`); if (u.in) assert(S.units.get(u.in), `${u.id} aboard a missing vehicle`); }
    }
  }
  ORD.apply = apply0;
  assert(!crashes.length, "orders threw:\n" + crashes.slice(0, 10).join("\n"));
  attacks = S.log.filter(e => e.kind === "attack").length;
  const moved = [...start].filter(([id, p]) => { const u = S.units.get(id); return u && (u.x !== p.x || u.y !== p.y); }).length;
  const t1 = { 1: E.res(1, "tickets"), 2: E.res(2, "tickets") };
  const out = { map, layer: L.id, mode: L.mode, fog, seed, rounds: S.turn.round, steps, ms: Date.now() - t, moved: `${moved}/${start.size}`, tickets: `${t0[1]}→${t1[1]} / ${t0[2]}→${t1[2]}`, attacks, orders, refused: Object.values(refused).reduce((a, b) => a + b, 0), obj: O.own ? O.own.join("") : O.hexes ? O.hexes.map(h => h.own).join("") : O.phases ? `phase ${S.obj.phase}` : "", over: S.game.over };
  if (!quiet) console.log(JSON.stringify(out));
  if (process.argv.includes("--refusals")) console.log(Object.entries(refused).sort((a, b) => b[1] - a[1]).slice(0, 25));
  assert(moved > start.size / 2, `only ${moved} of ${start.size} units moved`);
  assert(t1[1] < t0[1] || t1[2] < t0[2] || S.game.over, "no tickets were lost");
  return out;
}

const fs = require("fs"), path = require("path");
const modesOn = m => { try { return new Set(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "public", "data", "layers", m + ".json"), "utf8")).map(l => l.mode)); } catch { return new Set(); } };
const maps = process.argv.includes("--all") ? fs.readdirSync(path.join(__dirname, "..", "public", "data", "layers")).filter(f => f.endsWith(".json") && f !== "index.json").map(f => f.slice(0, -5)) : [MAP];
const res = [];
for (const map of maps) {
  const on = modesOn(map);
  if (arg("layer", null)) { res.push(run({ map })); continue; }
  for (const [mode, fog, n] of [["RAAS", false, ROUNDS], ["AAS", true, 20], ["Invasion", false, 20], ["TC", true, 20], ["Destruction", false, 20]])
    if (on.has(mode)) res.push(run({ map, mode, fog, rounds: Math.min(ROUNDS, n) }));
}
console.log(`smoke: ${res.length} games OK, ${res.filter(r => r.over).length} finished (${res.filter(r => r.over).map(r => `${r.map} ${r.mode}: ${r.over.why}`).join("; ")})`);
