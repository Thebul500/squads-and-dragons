// Capture logic and win checks for every mode (40-objectives), on the real Gorodok layers.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { table } = require("./_load");

const gorodok = (seed = 1) => table({ seed, map: "gorodok" });
const layer = (t, mode) => t.LAYERS.gorodok.find(l => l.mode === mode);
const startLayer = (t, mode, extra = {}) => { const L = layer(t, mode); const r = t.order("gm.layer", null, { layer: L.id, ...extra }); assert.ok(r.ok, r.msg); return L; };
const squadAt = (t, team, z, n) => Array.from({ length: n }, (_, i) => t.npc(team, "rifle", z.x + i, z.y));

test("stepFlag: 25 per net soldier (max 3), contested holds, neutralize before capture, locked flags", () => {
  const t = table(); const { stepFlag, CAP_STEP } = t; assert.equal(CAP_STEP, 25);
  const z = { n: "F", x: 500, y: 500, r: 50, own: 0, v: 0 }; const lines = [];
  assert.equal(stepFlag({ ...z }, lines), 0); assert.equal(lines.length, 0); // nobody there
  const a = squadAt(t, 1, z, 2);
  stepFlag(z, lines); assert.equal(z.v, 50); assert.equal(z.own, 0);
  stepFlag(z, lines); assert.equal(z.v, 100); assert.equal(z.own, 1); assert.match(lines.at(-1), /captured F/);
  const b = squadAt(t, 2, z, 2); const before = z.v; stepFlag(z, lines); assert.equal(z.v, before); assert.equal(lines.at(-1), "F: contested"); // no head count: it would give away fogged enemies
  a.forEach(u => t.W.patch(u, { status: "downed" })); squadAt(t, 2, z, 3); // 5 v 0 counts as 3
  assert.equal(stepFlag(z, lines), 0); assert.equal(z.v, 25);
  assert.equal(stepFlag(z, lines), 1); assert.equal(z.own, 0); assert.equal(z.v, 0); assert.match(lines.at(-1), /neutralized F/);
  stepFlag(z, lines); stepFlag(z, lines); assert.equal(z.own, 2); assert.equal(z.v, -100);
  const lk = { ...z, own: 1, v: 100 }; assert.equal(stepFlag(lk, lines, { locked: true }), 0); assert.equal(lk.v, 100);
  // soldiers outside the radius, aboard vehicles or on another map don't count
  const t2 = table(); const z2 = { n: "G", x: 500, y: 500, r: 50, own: 0, v: 0 };
  t2.npc(1, "rifle", 560, 500); const v = t2.veh(1, "apc", 500, 500); const p = t2.npc(1, "rifle", 500, 500); t2.W.patch(p, { in: v.id });
  t2.npc(1, "rifle", 500, 500, { patch: { map: "narva" } });
  assert.equal(t2.inZone(z2, 1), 0);
});

test("activeFlags: each side attacks its next flag in order; Invasion only the attacker", () => {
  const t = gorodok(); startLayer(t, "RAAS"); const O = t.S.obj; const n = O.chain.length;
  assert.equal(O.own[0], 1); assert.equal(O.own[n - 1], 2); assert.ok(O.own.slice(1, -1).every(o => o === 0));
  assert.deepEqual(O.v, O.own.map(o => o === 1 ? 100 : o === 2 ? -100 : 0));
  assert.deepEqual(t.activeFlags(), { 1: [1], [n - 2]: [2] });
  t.W.set("obj", { own: O.own.map((_, i) => i < n - 1 ? 1 : 2) }); assert.deepEqual(t.activeFlags(), { [n - 2]: [2], [n - 1]: [1] });
  const m = Math.floor(n / 2); t.W.set("obj", { own: O.chain.map((_, i) => i < m ? 1 : i > m ? 2 : 0) }); assert.deepEqual(t.activeFlags(), { [m]: [1, 2] });
  const t2 = gorodok(); startLayer(t2, "Invasion"); assert.ok(t2.S.obj.own.every(o => o === 2)); assert.equal(t2.S.obj.attacker, 1);
  assert.deepEqual(t2.activeFlags(), { 0: [1] });
  t2.S.game.map = "narva"; assert.deepEqual(t2.activeFlags(), {}); // objectives only run on their own map
});

test("RAAS / AAS at Cleanup: capture the next flag, neutralizing costs the loser flagTickets, holding them all wins", () => {
  for (const mode of ["RAAS", "AAS"]) {
    const t = gorodok(); startLayer(t, mode); const O = t.S.obj, n = O.chain.length; t.S.game.flagTickets = 20;
    assert.equal(O.chain.length >= 3, true); assert.ok(O.chain.every(f => f.r >= 25 && f.r <= 180));
    const f1 = O.chain[1]; squadAt(t, 1, f1, 3);
    t.ORD.cleanup(); assert.equal(t.S.obj.v[1], 75); t.ORD.cleanup(); assert.equal(t.S.obj.own[1], 1);
    // team 1 takes the enemy's last flag: neutralize it (-flagTickets for team 2), then capture it
    t.W.set("obj", { own: t.S.obj.own.map((_, i) => i < n - 1 ? 1 : 2), v: t.S.obj.own.map((_, i) => i < n - 1 ? 100 : -100) });
    const last = t.S.obj.chain[n - 1]; for (const u of [...t.S.units.values()]) t.W.patch(u, { x: last.x, y: last.y });
    const t2 = t.res(2, "tickets"); let steps = 0;
    while (t.S.obj.own[n - 1] !== 0 && steps++ < 5) t.ORD.cleanup();
    assert.equal(t.res(2, "tickets"), t2 - 20); assert.equal(t.winner(), null);
    while (t.S.obj.own[n - 1] !== 1 && steps++ < 10) t.ORD.cleanup();
    assert.deepEqual(t.winner(), { team: 1, why: `${t.teamTag(1)} holds every flag.` });
  }
});

test("Invasion: defenders can't recapture; the attacker wins by taking every flag", () => {
  const t = gorodok(); startLayer(t, "Invasion"); const O = t.S.obj, n = O.chain.length;
  squadAt(t, 1, O.chain[0], 3); let k = 0; while (t.S.obj.own[0] !== 1 && k++ < 8) t.ORD.cleanup();
  assert.equal(t.S.obj.own[0], 1);
  for (const u of [...t.S.units.values()]) t.W.del(u); squadAt(t, 2, O.chain[0], 3); t.ORD.cleanup();
  assert.equal(t.S.obj.own[0], 1); assert.equal(t.S.obj.v[0], 100);
  t.W.set("obj", { own: O.own.map(() => 2) }); assert.equal(t.winner(), null); // defenders holding everything isn't a win
  t.W.set("obj", { own: O.own.map(() => 1) }); assert.equal(t.winner().team, 1);
  assert.ok(n >= 2);
});

test("Territory Control: only hexes bordering your territory can be taken; the smaller side bleeds", () => {
  const t = gorodok(); startLayer(t, "TC"); const O = t.S.obj;
  assert.ok(O.hexes.length > 10 && O.adj > 0);
  const i = O.hexes.findIndex((h, k) => h.own !== 1 && t.hexCapturable(k, 1)); assert.ok(i >= 0);
  const j = O.hexes.findIndex((h, k) => h.own !== 1 && !O.hexes.some(o => o.own === 1 && t.dist(o, h) <= O.adj)); assert.ok(j >= 0);
  assert.equal(t.hexCapturable(j, 1), false);
  assert.equal(t.hexCapturable(O.hexes.findIndex(h => h.own === 1), 1), false); // already yours
  const h = O.hexes[i], hj = O.hexes[j]; squadAt(t, 1, h, 3); squadAt(t, 1, hj, 3);
  const c = s => s.obj.hexes.filter(x => x.own === 1).length - s.obj.hexes.filter(x => x.own === 2).length;
  const t1 = t.res(1, "tickets"), t2 = t.res(2, "tickets"), diff = c(t.S);
  t.ORD.cleanup();
  if (diff) { const loser = diff < 0 ? 1 : 2; assert.equal(t.res(loser, "tickets"), (loser === 1 ? t1 : t2) - Math.ceil(Math.abs(diff) / 8)); }
  let k = 0; while (t.S.obj.hexes[i].own !== 1 && k++ < 8) t.ORD.cleanup();
  assert.equal(t.S.obj.hexes[i].own, 1); assert.equal(t.S.obj.hexes[j].own, hj.own); assert.equal(t.S.obj.hexes[j].v, hj.v);
});

test("Destruction: caches spawn per phase, explosives clear a phase, the last one wins for the attacker", () => {
  const t = gorodok(); const L = startLayer(t, "Destruction"); const O = t.S.obj;
  assert.equal(O.attacker, L.att || 1); assert.equal(O.defender, 3 - O.attacker); assert.equal(O.phase, 0); assert.equal(O.phases.length, L.phases.length);
  for (let ph = 0; ph < O.phases.length; ph++) {
    const caches = [...t.S.units.values()].filter(u => u.kind === "cache" && u.status !== "dead");
    assert.equal(caches.length, O.phases[ph].length, `phase ${ph} caches`); assert.ok(caches.every(c => c.team === O.defender && c.phase === ph && c.hp === 20));
    caches.forEach((c, k) => { const poly = O.phases[ph][k].poly; assert.ok(poly.length >= 3); });
    for (const c of caches) { t.applyDamage(null, c, "1d1+5", { w: { cls: "explosive" } }); assert.equal(c.status, "active"); t.applyDamage(null, c, "1d1+19", { w: { cls: "explosive" } }); assert.equal(c.status, "dead"); }
    if (ph < O.phases.length - 1) { assert.equal(t.S.obj.phase, ph + 1); assert.equal(t.winner(), null); }
  }
  assert.equal(t.S.obj.done, O.attacker); assert.deepEqual(t.winner(), { team: O.attacker, why: "Objective complete." });
  // re-selecting the layer clears the old caches
  startLayer(t, "Destruction"); assert.equal([...t.S.units.values()].filter(u => u.kind === "cache").length, t.S.obj.phases[0].length);
});

test("gm.layer: layer tickets, faction defaults, ledger epoch reset, round 1", () => {
  const t = gorodok(); t.order("gm.res", null, { team: 1, res: "tickets", delta: -30 }); t.W.set("turn", { round: 7, phase: 3 });
  const L = startLayer(t, "RAAS", { factions: true });
  assert.equal(t.res(1, "tickets"), L.t[0]); assert.equal(t.res(2, "tickets"), L.t[1]);
  assert.equal(t.S.teams[1].u, L.df[0]); assert.equal(t.S.teams[1].f, t.fac(t.S.unitsData[L.df[0]].f));
  assert.deepEqual([t.S.turn.round, t.S.turn.phase], [1, 0]); assert.equal(t.S.game.type, "RAAS"); assert.equal(t.S.layer.id, L.id);
  const lane = L.lanes[0].n; startLayer(t, "RAAS", { lane }); assert.equal(t.S.obj.lane, lane);
  assert.match(t.order("gm.layer", null, { layer: L.id, lane: "nope" }).msg, /lane isn't on this layer/);
  assert.match(t.order("gm.layer", null, { layer: "Nope_v1" }).msg, /isn't on this map/);
  // militia get 10% more tickets
  const t2 = gorodok(); const inv = t2.LAYERS.gorodok.find(l => l.id === "Gorodok_Invasion_v2"); t2.order("gm.layer", null, { layer: inv.id, factions: true });
  assert.equal(t2.res(2, "tickets"), Math.round(inv.t[1] * 1.1));
  assert.equal(t.order("gm.layer", null, {}).ok, true); assert.equal(t.S.obj.type, "free"); assert.equal(t.winner(), null);
});

test("winner: tickets first, then objectives", () => {
  const t = table();
  assert.equal(t.winner(), null);
  t.W.ledger(2, "tickets", -t.res(2, "tickets"), "x"); assert.equal(t.winner().team, 1);
  t.W.ledger(1, "tickets", -t.res(1, "tickets") - 5, "x"); assert.deepEqual(t.winner(), { team: 0, why: "Both teams are out of tickets." });
});

test("setupObjective is pure: it builds without writing", () => {
  const t = gorodok(); const n = t.S.units.size, top = t.S.log.length;
  for (const L of t.LAYERS.gorodok) { const O = t.setupObjective(L); assert.equal(O.type, L.mode); assert.equal(O.layer, L.id); }
  assert.equal(t.S.units.size, n); assert.equal(t.S.log.length, top); assert.equal(t.S.obj.type, "free");
});

test("only a team whose turn it is captures a neutral flag; the other side can only drain it", () => {
  const t = gorodok(); startLayer(t, "RAAS"); const f = t.S.obj.chain[1]; // team 1's next flag, not team 2's
  const reds = squadAt(t, 2, f, 3); t.ORD.cleanup(); t.ORD.cleanup();
  assert.equal(t.S.obj.own[1], 0); assert.equal(t.S.obj.v[1], 0); assert.match(t.ORD.cleanup().join(), /holds off the capture/);
  reds.forEach(u => t.W.del(u)); squadAt(t, 1, f, 2); t.ORD.cleanup(); assert.equal(t.S.obj.v[1], 50);
  squadAt(t, 2, f, 3); t.ORD.cleanup(); assert.equal(t.S.obj.v[1], 25, "3 v 2 drains team 1's progress"); t.ORD.cleanup(); assert.equal(t.S.obj.v[1], 0); t.ORD.cleanup();
  assert.equal(t.S.obj.v[1], 0); assert.equal(t.S.obj.own[1], 0, "and never flips it to team 2");
  const z = { n: "Z", x: 9, y: 9, r: 30, own: 0, v: 0 }; squadAt(t, 2, z, 1); t.stepFlag(z, [], { may: [1, 2] }); assert.equal(z.v, -25);
});

test("Territory Control: a neutral hex isn't taken by a team that doesn't border it", () => {
  const t = gorodok(); startLayer(t, "TC"); const O = t.S.obj;
  const k = O.hexes.findIndex((h, i) => h.own !== 1 && !t.hexCapturable(i, 1) && t.hexCapturable(i, 2)); if (k < 0) return;
  t.W.set("obj", { hexes: O.hexes.map((h, i) => i === k ? { ...h, own: 0, v: 0 } : h) });
  squadAt(t, 1, t.S.obj.hexes[k], 3); for (let i = 0; i < 4; i++) t.ORD.cleanup();
  assert.equal(t.S.obj.hexes[k].own, 0); assert.equal(t.S.obj.hexes[k].v, 0);
});
