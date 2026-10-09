// Balance pass: alternating initiative, Invasion and Destruction regroups, defender table tickets, AI spacing, front-HAB deploys, marked caches.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { table } = require("./_load");

const P = (uid, team) => ({ uid, admin: false, ai: false, host: false, team });
const no = (r, re) => { assert.equal(r.ok, false, `expected a refusal, got ok (${r.msg})`); assert.match(r.msg, re); };
const yes = r => { assert.equal(r.ok, true, r.msg); return r; };
const layer = (t, mode) => { const L = t.LAYERS.gorodok.find(l => l.mode === mode); yes(t.order("gm.layer", null, { layer: L.id })); return L; };

test("initiative alternates: Team 1 moves first in odd rounds, Team 2 in even rounds", () => {
  const t = table(); const a = t.npc(1, "rifle", 1000, 1000), b = t.npc(2, "rifle", 2000, 1000);
  assert.deepEqual([1, 2, 3, 4].map(p => t.phaseTeamAt(p, 1)), [1, 1, 2, 2]); assert.deepEqual([1, 2, 3, 4].map(p => t.phaseTeamAt(p, 2)), [2, 2, 1, 1]);
  t.phase(1, 2); no(t.order("move", a, { x: 1030, y: 1000 }), /Movement/); yes(t.order("move", b, { x: 1970, y: 1000 }));
  t.phase(3, 2); yes(t.order("move", a, { x: 1030, y: 1000 }));
  t.phase(4, 2); yes(t.order("phase", null, { from: t.roundPhase() })); assert.equal(t.S.turn.phase, 5); assert.match(t.S.log[0].text, /Cleanup/);
  t.phase(0, 2); yes(t.order("phase", null, { from: t.roundPhase() })); assert.match(t.S.log[0].text, /Team 2 .*Movement/);
});

test("table tickets cut Invasion and Destruction defenders to TABLE_DEF of their layer share", () => {
  for (const mode of ["Invasion", "Destruction"]) {
    const t = table({ map: "gorodok" }); const L = layer(t, mode); const def = mode === "Invasion" ? 2 : t.S.obj.defender, att = 3 - def;
    for (const n of [1, 2]) yes(t.order("gm.spawn", null, { what: "squad", team: n, x: 500, y: 500 }));
    yes(t.order("gm.tickets", null, { scale: "table" })); const k = 9 / t.TABLE_SIDE;
    assert.equal(t.res(att, "tickets"), Math.max(10, Math.round(L.t[att - 1] * k))); assert.equal(t.res(def, "tickets"), Math.max(10, Math.round(L.t[def - 1] * k * t.TABLE_DEF)));
  }
});

test("a fallen Invasion flag moves the bases up and regroups the stragglers short of the next flag", () => {
  const t = table({ map: "gorodok", seed: 2 }); layer(t, "Invasion"); const { S } = t;
  for (const n of [1, 2]) yes(t.order("gm.spawn", null, { what: "squad", team: n, x: 500, y: 500 }));
  yes(t.order("gm.front")); const O = S.obj, f0 = O.chain[0], f1 = O.chain[1];
  const att = t.teamSoldiers(1); att.forEach((u, i) => t.W.patch(u, { x: f0.x + (i % 3) * 5, y: f0.y + Math.floor(i / 3) * 5 }));
  for (const u of t.teamSoldiers(2)) t.W.patch(u, { x: f1.x + 5, y: f1.y });
  t.W.set("obj", { own: O.own.map((o, i) => i ? o : 0), v: O.v.map((v, i) => i ? v : 90) });
  const lines = t.ORD.cleanup(); assert.equal(S.obj.own[0], 1, lines.join(" | "));
  assert.ok(lines.some(l => /regroup/.test(l)), lines.join(" | "));
  const spot = t.invasionSpots(0)[1][0]; assert.ok(t.teamSoldiers(1).every(u => t.dist(u, spot) <= 120), "the attackers form up short of the next flag");
  assert.ok(t.teamSoldiers(1).every(u => t.dist(u, f1) > f1.r), "outside it");
  const fob = [...S.units.values()].find(u => u.mtype === "fob" && u.team === 1 && u.front); assert.ok(t.dist(fob, f1) <= f1.r + t.INV_ATK + 1, "the attacker FOB moves up too");
});

test("a cleared Destruction phase regroups both sides at the next caches at Cleanup", () => {
  const t = table({ map: "gorodok", seed: 5 }); layer(t, "Destruction"); const { S } = t;
  for (const n of [1, 2]) yes(t.order("gm.spawn", null, { what: "squad", team: n, x: 500, y: 500 }));
  yes(t.order("gm.front")); const O = S.obj;
  for (const c of [...S.units.values()].filter(u => u.kind === "cache" && u.phase === 0)) t.applyDamage(null, c, "10d10", { w: { cls: "explosive" } });
  assert.equal(S.obj.phase, 1); assert.equal(S.obj.regroup, true);
  const lines = t.ORD.cleanup(); assert.ok(lines.some(l => /regroup/.test(l)), lines.join(" | ")); assert.equal(S.obj.regroup, false);
  const sp = t.destructionSpots(1); for (const n of [1, 2]) assert.ok(t.teamSoldiers(n).every(u => sp[n].some(s => t.dist(u, s) <= t.REGROUP)), `team ${n} near its spot`);
  assert.equal(O.attacker, S.obj.attacker);
});

test("pool vehicles deploy at the front HAB when the front FOB is gone", () => {
  const t = table({ map: "gorodok" }); const { S } = t; S.unitsData = { U1: { f: "USA", c: [], v: [["LPPV", 2, "MRAP", 1, 0, 6]] } }; S.teams[1].u = "U1";
  const hab = t.marker("hab", 1, 2500, 1500, { front: true, name: "HAB fwd" });
  const r = yes(t.order("deploy", null, { team: 1, name: "LPPV" }, P("p1", 1))); assert.ok(t.dist(S.units.get(r.id), hab) <= 30); assert.match(S.log[0].detail, /HAB fwd/);
  t.marker("fob", 1, 2000, 1000, { front: true, supply: 10, name: "FOB fwd" });
  const r2 = yes(t.order("deploy", null, { team: 1, name: "LPPV" }, P("p1", 1))); assert.match(S.log[0].detail, /FOB fwd/, "the FOB first when there is one"); assert.ok(r2.ok);
});

test("under fog a spotted cache stays marked for the attackers", () => {
  const t = table({ map: "gorodok" }); const { S } = t; t.W.set("game", { fog: true });
  const c = t.W.add({ id: "c1", kind: "cache", team: 2, map: S.game.map, x: 2000, y: 2000, hp: 20, maxHp: 20, status: "active", name: "Cache" });
  const s = t.npc(1, "rifle", 2100, 2000); t.phase(1); assert.ok(!t.spottedBy(1).has(c.id), "100 m off: hidden");
  yes(t.order("move", s, { x: 2040, y: 2000 })); assert.ok(t.spottedBy(1).has(c.id)); assert.ok(c.spotted[1]);
  t.W.patch(s, { x: 3000, y: 3000 }); assert.ok(t.spottedBy(1).has(c.id), "still marked after walking away");
});

test("AI squads spread out: no soldier ends a move stacked on a squadmate", () => {
  const t = table({ map: "gorodok", seed: 9 }); const { S } = t; yes(t.order("gm.game", null, { patch: { mode: "ai" } })); t.W.set("teams", { 1: { ...S.teams[1], ctl: "ai" } });
  yes(t.order("gm.spawn", null, { what: "squad", team: 1, x: 1500, y: 1500 })); yes(t.order("gm.spawn", null, { what: "marker", mtype: "obj", team: 0, x: 1500, y: 1000 }));
  t.phase(1); t.AI.run(1); const sq = t.teamSoldiers(1);
  const crowd = sq.map(u => sq.filter(o => o !== u && t.dist(o, u) <= 20).length); assert.ok(Math.max(...crowd) <= 4, `most mates within 20 m: ${Math.max(...crowd)}`);
});
