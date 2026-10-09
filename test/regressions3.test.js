// Confirmed defects, third batch: wreck riders, first strike, Versatile on engine checks, host start and failed saves, fog log leaks,
// crew double actions, kept soldiers on a new map, the AI in free play and beside a player, rally and pool resets, wreck timing.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { table } = require("./_load");

const P = (uid, team, admin = false) => ({ uid, admin, ai: false, host: false, team });
const no = (r, re) => { assert.equal(r.ok, false, `expected a refusal, got ok (${r.msg})`); assert.match(r.msg, re); };
const yes = r => { assert.equal(r.ok, true, r.msg); return r; };
const board = (t, v, u, seat = "pax") => { t.W.patch(u, { in: v.id, seat }); if (seat === "pax") t.W.patch(v, { pax: [...(v.pax || []), u.id] }); else t.W.patch(v, { seats: { ...(v.seats || {}), [seat]: u.id } }); };

test("a destroyed vehicle hurts its riders only when the sheet says so (truck explosion, helicopter crash)", () => {
  const t = table({ seed: 2 });
  const apc = t.veh(1, "apc", 1000, 1000); const pax = [1, 2, 3].map(i => t.npc(1, "rifle", 1000, 1000, { name: "P" + i })); pax.forEach(u => board(t, apc, u));
  const out = t.destroyVehicle(apc); assert.ok(pax.every(u => u.hp === u.maxHp && u.status === "active" && u.in === null), out); assert.match(out, /P1 gets out/);
  const heli = t.veh(1, "heli", 3000, 3000); const h = t.npc(1, "rifle", 3000, 3000, { tier: "elite" }); board(t, heli, h); t.destroyVehicle(heli); assert.ok(h.hp < h.maxHp, "a crash still hurts");
});

test("insurgent first strike: player characters get it, and respawn or a new battle gives it back", () => {
  const t = table({ seed: 5 }); t.W.set("teams", { 1: { ...t.S.teams[1], f: "MEI" } }); t.phase(2);
  const pc = t.pc(1, "rifle", 1000, 1000, { owner: "p1" }), foe = t.npc(2, "rifle", 1100, 1000);
  t.attack(pc, foe); assert.match(t.S.log[0].notes, /ambush: advantage on first strike/); assert.equal(pc.struck, true);
  t.W.patch(pc, { acted: null }); t.attack(pc, foe); assert.doesNotMatch(t.S.log[0].notes, /ambush/);
  assert.equal(t.freshSoldier(pc).struck, false, "a respawned soldier strikes first again");
  const npc = t.npc(1, "rifle", 1000, 1010, { patch: { struck: true } }); yes(t.order("gm.layer", null, {})); assert.equal(npc.struck, null, "a new battle resets it");
});

test("Versatile rerolls an engine-rolled failed check with its modifiers and replays the effect", () => {
  let found = null;
  for (let seed = 1; seed < 80 && !found; seed++) {
    const t = table({ seed }); t.phase(2);
    const me = t.pc(1, "rifle", 1000, 1000, { owner: "p1", stats: { MRK: 14, MOB: 13, AWR: 12, COM: 10, GRT: 9, CRF: 8 } }), mate = t.npc(1, "rifle", 1005, 1000, { patch: { hp: 2, bleeding: true } });
    yes(t.order("bandage", me, { target: mate.id }, P("p1", 1)));
    if (me.lastFail) found = { t, me, mate };
  }
  assert.ok(found, "a DC 15 bandage at CRF 8 fails within 80 seeds"); const { t, me, mate } = found;
  assert.equal(me.lastFail.redo.k, "bandage"); assert.equal(me.lastFail.dc, 15);
  for (let i = 0; i < 60 && mate.bleeding; i++) { t.W.patch(me, { used: {} }); if (!me.lastFail) t.W.patch(me, { lastFail: { stat: "CRF", dc: 15, scope: "medical", adv: false, dis: false, extra: 0, round: t.S.turn.round, redo: { k: "bandage", t: mate.id, n: "Bandage" } } });
    yes(t.order("reroll", me, {}, P("p1", 1))); }
  assert.equal(mate.bleeding, false, "a successful reroll applies the bandage"); assert.match(t.S.log.find(e => /Versatile reroll/.test(e.text)).text, /Bandage/);
  no(t.order("reroll", me, {}, P("p1", 1)), /spent for this scene/);
  // disadvantage is kept
  const t2 = table({ seed: 9 }); const pc = t2.pc(1, "rifle", 1000, 1000, { owner: "p1" });
  t2.W.patch(pc, { lastFail: { stat: "AWR", dc: 40, adv: false, dis: true, extra: 0, round: t2.S.turn.round, redo: null } }); yes(t2.order("reroll", pc, {}, P("p1", 1)));
  assert.match(t2.S.log[0].detail, /\(dis\)/);
});

test("crew can't act twice in one Action phase, through the vehicle and on their own", () => {
  const t = table({ seed: 4 }); t.phase(2);
  const tech = t.veh(1, "tech", 1000, 1000), g = t.pc(1, "rifle", 1000, 1000, { owner: "p1" }); board(t, tech, g, "gunner");
  const foe = t.npc(2, "rifle", 1100, 1000, { tier: "elite" });
  yes(t.order("attack", tech, { target: foe.id }, P("p1", 1))); no(t.order("attack", g, { target: foe.id }, P("p1", 1)), /already acted/);
  t.phase(4); t.phase(2, 2); yes(t.order("callout", g, { target: foe.id }, P("p1", 1))); no(t.order("attack", tech, { target: foe.id }, P("p1", 1)), /already acted/);
});

test("game over doesn't lift the soldier lock on joining the other side", () => {
  const t = table(); const pc = t.pc(1, "rifle", 1000, 1000, { owner: "p1" }); t.S.roster.p1 = { team: 1, pc: pc.id };
  t.W.set("teams", { 2: { ...t.S.teams[2], ctl: "players" } }); t.W.set("game", { over: { team: 1, why: "x", round: 3 } });
  no(t.order("join", null, { team: 2 }, P("p1", 1)), /Your soldier/); assert.equal(t.S.roster.p1.team, 1);
});

test("target teams get the outcome of an attack or call-out, not the range or rolls", () => {
  const t = table({ seed: 6 }); t.W.set("game", { fog: true }); t.phase(2);
  const m = t.npc(1, "marks", 1000, 1000), x = t.npc(2, "rifle", 1500, 1000, { name: "Pvt X" });
  yes(t.order("attack", m, { target: x.id })); const e1 = t.HOST.project(2, "p2").log.find(e => e.text.includes("Pvt X"));
  assert.ok(e1, "the target's side hears about it"); assert.equal(e1.notes, ""); assert.doesNotMatch(e1.detail, /\d+ m\b|d20|Defense/);
  assert.match(t.HOST.project(1, "p1").log.find(e => e.text.includes("Pvt X")).notes, /500 m/, "the shooter's side keeps the detail");
  t.W.patch(m, { acted: null }); const s = t.npc(1, "rifle", 1450, 1000); yes(t.order("callout", s, { target: x.id }));
  const e2 = t.HOST.project(2, "p2").log.find(e => /calls out/.test(e.text)); assert.equal(e2.detail, "");
});

test("without fog, a hidden unit's actions and a new AT mine stay off the other side's log", () => {
  const t = table(); t.phase(3);
  const sl = t.npc(2, "sl", 3000, 3000, { patch: { secret: true } }); yes(t.order("rally", sl, {})); const e = t.S.log.find(l => /Rally Point/.test(l.text));
  assert.equal(e.secret, true); for (const team of [0, 1, 2]) assert.ok(!t.HOST._teamView(team).log.some(l => /Rally Point/.test(l.text)));
  t.phase(2); const eng = t.npc(1, "eng", 1000, 1000); yes(t.order("mine", eng, { x: 1005, y: 1000 }));
  assert.ok(t.HOST._teamView(1).log.some(l => /AT mine/.test(l.text))); assert.ok(!t.HOST._teamView(2).log.some(l => /AT mine/.test(l.text))); assert.ok(!t.HOST._teamView(0).log.some(l => /AT mine/.test(l.text)));
});

test("a new game on another map with kept soldiers brings them to that map", () => {
  const t = table({ map: "gorodok" }); const pc = t.pc(1, "rifle", 1000, 1000, { owner: "p1" }), dead = t.pc(2, "rifle", 1000, 1000, { owner: "p2", patch: {} }); t.W.patch(dead, { status: "dead", hp: 0, deadRound: 1 });
  t.npc(2, "rifle", 2000, 2000); yes(t.order("gm.clearBoard", null, { keepPCs: true })); yes(t.order("gm.game", null, { patch: { map: "narva" } }));
  yes(t.order("gm.toMain")); assert.equal(pc.map, "narva"); yes(t.order("gm.restore", dead)); assert.equal(dead.map, "narva"); assert.equal(dead.status, "active");
  t.phase(1); yes(t.order("cover", pc, { level: "light" }, P("p1", 1)));
});

test("free play under fog: the AI goes looking for the enemy instead of standing at its deployment zone", () => {
  const t = table({ map: "gorodok", seed: 3 }); const { S } = t; yes(t.order("gm.game", null, { patch: { mode: "ai", fog: true } })); yes(t.order("gm.layer", null, {}));
  const b1 = t.baseOf(1), b2 = t.baseOf(2); yes(t.order("gm.spawn", null, { what: "squad", team: 1, x: b1.x, y: b1.y })); yes(t.order("gm.spawn", null, { what: "squad", team: 2, x: b2.x, y: b2.y }));
  const ax = () => { const s = [...S.units.values()].filter(u => t.isSoldier(u) && u.team === 2); return s.reduce((a, u) => a + u.x, 0) / s.length; }; const x0 = ax();
  for (let i = 0; i < 18; i++) { if (t.phaseTeam() === 2) t.AI.step(); else yes(t.order("phase", null, { from: t.roundPhase() })); }
  assert.ok(x0 - ax() > 150, `team 2 advanced ${Math.round(x0 - ax())} m`);
});

test("the AI gives a phase to a player's soldier on its side instead of skipping it", () => {
  const t = table(); yes(t.order("gm.game", null, { patch: { mode: "ai" } })); const pc = t.pc(2, "rifle", 3000, 3000, { owner: "p2" }); t.S.roster.p2 = { team: 2, pc: pc.id };
  t.npc(2, "rifle", 3010, 3000); t.phase(3); assert.equal(t.AI.step(), false); assert.equal(t.S.turn.phase, 3, "the phase waits");
  yes(t.order("move", pc, { x: 3030, y: 3000 }, P("p2", 2))); yes(t.order("phase", null, { from: t.roundPhase() }, P("p2", 2))); assert.equal(t.S.turn.phase, 4);
  no(t.order("phase", null, { from: t.roundPhase() }, P("p1", 1)), /AI is playing/);
});

test("a new battle gives every soldier their Rally Point and once-per-scene kit back", () => {
  const t = table(); t.phase(1); const sl = t.npc(1, "sl", 1000, 1000); yes(t.order("rally", sl, {})); assert.equal(sl.used.rally, true);
  yes(t.order("gm.layer", null, {})); assert.deepEqual(sl.used, {}); t.phase(1); yes(t.order("rally", sl, {}));
});

test("pool vehicles deploy at the front FOB in a front-start game, and respawn in the round the log names", () => {
  const t = table({ map: "gorodok" }); const { S } = t; S.unitsData = { U1: { f: "USA", c: [], v: [["LPPV", 1, "MRAP", 1, 0, 6]] } }; S.teams[1].u = "U1"; S.game.minutesPerRound = 2;
  const fob = t.marker("fob", 1, 2000, 1500, { front: true, supply: 10, name: "FOB fwd" });
  const r = yes(t.order("deploy", null, { team: 1, name: "LPPV" }, P("p1", 1))); const v = S.units.get(r.id); assert.ok(t.dist(v, fob) <= 30, "at the forward FOB"); assert.match(S.log[0].detail, /FOB fwd/);
  S.turn.round = 3; const out = t.destroyVehicle(v); assert.match(out, /respawns round 6/);
  S.turn.round = 5; no(t.order("deploy", null, { team: 1, name: "LPPV" }, P("p1", 1)), /1 respawning/); t.ORD.cleanup(); S.turn.round = 6;
  yes(t.order("deploy", null, { team: 1, name: "LPPV" }, P("p1", 1)));
});

test("an AI side that is wiped out spends its last tickets on respawns, so the battle can end", () => {
  const t = table(); const { S } = t; yes(t.order("gm.game", null, { patch: { mode: "ai", npcRespawn: false } }));
  const d = [1, 2].map(i => t.npc(2, "rifle", 3000, 3000 + i, { patch: { status: "dead", hp: 0, deadRound: 1 } })); S.turn.round = 4;
  t.W.ledger(2, "tickets", 2 - t.res(2, "tickets"), "test"); t.phase(3, 4); t.AI.step();
  assert.equal(d.filter(u => u.status === "active").length, 1, "one comes back"); assert.equal(t.res(2, "tickets"), 1);
});

test("a failed dm write publishes no acks or results; fog projections wait for this map's terrain", async () => {
  const t = table(); const { HOST, S } = t; const writes = []; let fail = true;
  const db = { doc: p => ({ set: async d => { if (fail && p.startsWith("dm/units")) throw { code: "invalid_argument" }; writes.push(p); } }) };
  t.NET.db = db; S.isHost = true; S.local = false; S.roster.p1 = { team: 1, pc: null }; HOST.hs = "x"; HOST._electT = null;
  try {
    HOST._dirty = { units: true, state: true, view: true }; await HOST._write();
    assert.ok(!writes.some(p => p === "pub/view" || p.startsWith("vis/")), writes.join()); assert.equal(HOST._dirty.view, true);
    fail = false; HOST._dirty = { units: true, state: true, view: true }; writes.length = 0; await HOST._write(); assert.ok(writes.includes("vis/p1"));
    globalThis.DATA = { ensureMap: async () => true }; S.game.fog = true; t.TERRAIN.mapId = "narva";
    HOST._dirty = { view: true }; writes.length = 0; HOST._last = {}; await HOST._write(); assert.ok(writes.includes("pub/view") && !writes.includes("vis/p1"), "no fog projection on the wrong terrain");
  } finally { delete globalThis.DATA; clearTimeout(HOST._schedT); HOST._schedT = null; S.isHost = false; }
});

test("gm.layer says the layers aren't loaded when a failed fetch left an empty list", () => {
  const t = table(); t.S.layerIndex = { gorodok: [["Gorodok_RAAS_v1", "x", "RAAS"]] }; t.LAYERS.gorodok = [];
  no(t.order("gm.layer", null, { layer: "Gorodok_RAAS_v1" }), /isn't loaded yet/);
});
