// Shared test helpers: a fresh engine (00..60) per call, run in this realm so deepStrictEqual and timers work.
const loadEngine = require("../scripts/engine");

function load({ upTo = "60", seed = 1, map = null } = {}) {
  const E = loadEngine({ upTo, seed, isolate: false });
  if (map) loadEngine.loadMap(E, map);
  if (E.HOOK) E.HOOK.unit = E.HOOK.gone = E.HOOK.doc = E.HOOK.log = () => {};
  return E;
}

// A small free-play table: no layer, free map, helpers to drop units at points.
function table(opts = {}) {
  const E = load(opts);
  const { S, W, npcSoldier, makeVehicle, freshSoldier, rid } = E;
  const add = u => W.add(u);
  const npc = (team, role = "rifle", x = 1000, y = 1000, o = {}) => { const u = npcSoldier(team, role, o.tier || "rnf", o.sq ?? 1, o.ft || "B", x, y, o.name); Object.assign(u, o.patch || {}); return add(u); };
  const pc = (team, role = "rifle", x = 1000, y = 1000, o = {}) => add(freshSoldier({ id: rid(), kind: "pc", owner: o.owner || "p1", name: o.name || "PC", role, team, sq: o.sq ?? 1, ft: o.ft || "B", faction: E.fac(S.teams[team].f), stats: o.stats || { MRK: 14, MOB: 13, AWR: 12, COM: 10, GRT: 9, CRF: 8 }, map: S.game.map, x, y, used: {} }));
  const veh = (team, vtype = "apc", x = 1000, y = 1000, extra = {}) => add(makeVehicle(team, vtype, { x, y }, extra));
  const marker = (mtype, team, x, y, extra = {}) => add({ id: rid(), kind: "marker", mtype, team, map: S.game.map, x, y, ...extra });
  const phase = (n, round) => { S.turn.phase = n; if (round != null) S.turn.round = round; };
  const GM = { uid: "gm", admin: true, host: true, ai: false, team: 0 };
  const order = (type, actor, params = {}, ctx = GM) => E.ORD.apply({ type, actor: actor && actor.id || actor || null, params }, ctx);
  return { E, ...E, npc, pc, veh, marker, phase, order, GM };
}

module.exports = { load, table };
