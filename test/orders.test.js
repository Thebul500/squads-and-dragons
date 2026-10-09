// ORD.apply validation pipeline (contract §5.3): every refusal reason, acceptance, logging, rollback, turn flow.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { table } = require("./_load");

const P1 = { uid: "p1", admin: false, ai: false, host: false, team: 1 };
const STATS = { MRK: 14, MOB: 13, AWR: 12, COM: 10, GRT: 9, CRF: 8 };
function board(seed = 1) {
  const t = table({ seed });
  t.S.roster.p1 = { team: 1, pc: null }; t.S.roster.p2 = { team: 2, pc: null };
  const me = t.pc(1, "rifle", 1000, 1000, { owner: "p1" }); t.S.roster.p1.pc = me.id;
  const npc = t.npc(1, "medic", 1010, 1000), foe = t.npc(2, "rifle", 1100, 1000);
  return { t, me, npc, foe, A: (type, actor, params, ctx = P1) => t.order(type, actor, params, ctx) };
}
const no = (r, re) => { assert.equal(r.ok, false, `expected a refusal, got ok (${r.msg})`); assert.match(r.msg, re); };
const yes = r => { assert.equal(r.ok, true, r.msg); return r; };

test("schema: unknown type, missing actor, bad params of every kind", () => {
  const { t, me, A } = board(); t.phase(1);
  no(A("fly", me, {}), /^Unknown order\.$/);
  no(A("move", "nobody", { x: 1, y: 1 }), /isn't there any more/);
  no(A("move", me, { x: 1 }), /^Missing y\.$/);
  no(A("move", me, { x: "far", y: 1 }), /^x must be a number\.$/);
  no(A("move", me, { x: true, y: 1 }), /^x must be a number\.$/);
  no(A("cover", me, { level: "deep" }), /^Unknown level: deep\.$/);
  no(A("embark", me, { vehicle: "ghost", seat: "pax" }), /isn't there any more/);
  no(A("join", null, { team: 3 }), /^Pick team 1 or 2\.$/);
  no(A("attack", me, { target: t.S.units.values().next().value.id, weapon: { x: 1 } }), /^Pick a weapon\.$/);
  no(t.order("gm.game", null, { patch: [1] }), /^patch must be an object\.$/);
  no(A("roll", null, { expr: { a: 1 } }), /^expr must be text\.$/);
  no(A("roll", null, { expr: "   " }), /^Missing expr\.$/);
  // points are clamped to the map
  t.S.game.freeMove = true; yes(A("move", me, { x: -500, y: 1000 })); assert.equal(me.x, 0);
});

test("pipeline order: game over, admin-only, actor needed, kind, command, map, phase, one action, role, vehicle type, pre", () => {
  const { t, me, npc, foe, A } = board();
  no(A("gm.narrate", null, { text: "hi" }), /^Only the GM can do that\.$/);
  no(A("move", null, { x: 1, y: 1 }), /^Pick a unit first\.$/);
  const v = t.veh(1, "apc", 1000, 1000);
  no(A("cover", v, { level: "hard" }), /^Only soldiers can do that\.$/);
  no(A("bail", me, {}), /^Only vehicles can do that\.$/);
  no(A("editpc", npc, { name: "x" }), /^Only player characters can do that\.$/);
  no(A("cover", foe, { level: "hard" }), /^You don't command Rifleman\.$/);
  t.phase(1); const away = t.npc(1, "rifle", 0, 0, { patch: { map: "narva" } }); no(A("move", away, { x: 5, y: 5 }), /isn't on this map/);
  t.phase(3); no(A("move", me, { x: 1010, y: 1000 }), /can only do that during Team 1 \(USA\) Movement/);
  t.phase(4); no(A("attack", me, { target: foe.id }), /can only do that during Team 1 \(USA\) Action/);
  no(A("cover", me, { level: "hard" }), /^Wait for a Team 1 \(USA\) phase\.$/);
  t.phase(2); yes(A("attack", me, { target: foe.id })); assert.equal(me.acted, t.roundPhase());
  no(A("attack", me, { target: foe.id }), /^That unit already acted this phase\.$/);
  yes(A("cover", me, { level: "light" })); // free actions still go
  no(A("revive", t.npc(1, "rifle", 1000, 1000), { target: npc.id }), /^Only a Medic can do that\.$/);
  const ar = t.npc(1, "ar", 1000, 1000); no(A("reload", ar, {}), /^Only a Heavy Anti-Tank can do that\.$/);
  no(A("loadSupply", v, {}), /^Only a Logistics Truck can do that\.$/);
  no(A("recover", npc, {}), /Get into cover first/); // pre
  // game over: only gm.*, join, roll and check get through
  t.W.set("game", { over: { team: 2, why: "x", round: 1 } });
  no(A("cover", me, { level: "hard" }), /^The game is over\.$/); no(A("phase", null, { from: t.roundPhase() }), /^The game is over\.$/);
  yes(A("roll", null, { expr: "d20" })); yes(A("join", null, { team: 1 })); yes(A("check", me, { stat: "MRK", dc: 10 }));
  yes(t.order("gm.narrate", null, { text: "after the war" }));
});

test("ownership: players, AI, GM, vehicles crewed by another player's PC, secret units", () => {
  const { t, me, npc, foe } = board(); const { canCommand, S } = t;
  const P2 = { uid: "p2", team: 1 }, AIc = { uid: null, ai: true, team: 2 };
  assert.ok(canCommand(P1, me)); assert.ok(!canCommand(P2, me)); assert.ok(canCommand(P2, npc), "players command their team's NPCs");
  S.teams[1].ctl = "gm"; assert.ok(!canCommand(P2, npc)); S.teams[1].ctl = "players";
  assert.ok(!canCommand(P1, foe)); assert.ok(!canCommand(AIc, foe), "team 2 is GM-run"); S.teams[2].ctl = "ai"; assert.ok(canCommand(AIc, foe)); assert.ok(!canCommand(AIc, me));
  assert.ok(canCommand({ admin: true }, foe)); assert.ok(!canCommand(null, me)); assert.ok(!canCommand({ uid: null, team: 1 }, npc));
  const v = t.veh(1, "light", 1000, 1000); assert.ok(canCommand(P2, v));
  t.W.patch(me, { in: v.id, seat: "driver" }); t.W.patch(v, { seats: { driver: me.id } });
  assert.ok(canCommand(P1, v)); assert.ok(!canCommand(P2, v), "only the driving PC's owner");
  const hidden = t.npc(2, "rifle", 1200, 1000, { patch: { secret: true } }); t.phase(4);
  no(t.order("cover", hidden, { level: "hard" }, P1), /isn't there any more/);
  no(t.order("attack", me, { target: hidden.id }, P1), /isn't there any more/);
});

test("phase advance permissions (advWhy)", () => {
  const { t, A } = board(); const { S } = t;
  const adv = (ctx = P1) => A("phase", null, { from: t.roundPhase() }, ctx);
  no(A("phase", null, {}), /^Missing from\.$/);
  no(adv({ uid: "p9", team: 0 }), /Join a team to advance the turn/);
  yes(adv()); assert.equal(S.turn.phase, 1); // Orders phase: any player on a player team
  no(A("phase", null, { from: "1:0" }), /^Already advanced\.$/);
  no(adv({ uid: "p2", team: 2 }), /Only Team 1 \(USA\) can end this phase/);
  yes(adv()); yes(adv()); assert.equal(S.turn.phase, 3);
  no(adv(), /The GM is playing this phase/);
  S.teams[2].ctl = "ai"; no(adv(), /The AI is playing this phase/);
  yes(adv({ uid: null, ai: true, team: 2 })); assert.equal(S.turn.phase, 4);
  yes(t.ORD.advance({ uid: null, ai: true, team: 2 })); assert.equal(S.turn.phase, 5);
  no(t.ORD.advance({ uid: null, ai: true, team: 2 }), /^The players advance this phase\.$/);
  yes(adv()); assert.equal(S.turn.phase, 0); assert.equal(S.turn.round, 2);
  assert.equal(S.log[0].text, "Round 2 begins");
  assert.equal(t.ORD.canAdvance({ admin: true }), true);
});

test("an accepted order is one undo group, stamped in the log; a refusal leaves no trace", () => {
  const { t, me, foe, A } = board(3); t.phase(2);
  const n0 = t.W.stack.length, log0 = t.S.log.length;
  const r = yes(t.E.ORD.apply({ oid: "abc", type: "attack", actor: me.id, params: { target: foe.id } }, P1)); assert.equal(r.oid, "abc");
  assert.equal(t.W.stack.length, n0 + 1); assert.equal(t.W.stack.at(-1).label, "Attack");
  const e = t.S.log[0]; assert.equal(e.kind, "attack"); assert.equal(e.by, "p1"); assert.equal(e.oid, "abc"); assert.equal(e.tt, 2);
  assert.equal(t.W.group, null);
  const log1 = t.S.log.length; assert.ok(log1 > log0);
  no(A("attack", t.npc(1, "rifle", 1000, 1000), { target: t.npc(2, "rifle", 3000, 3000).id }), /reaches/);
  assert.equal(t.S.log.length, log1); assert.equal(t.W.stack.length, n0 + 1);
  // a handler that writes and then refuses, or throws, is rolled back
  const T = t.ORD.TYPES; const hp = foe.hp;
  T["t.refuse"] = { type: "t.refuse", actor: null, phase: "any", admin: false, ps: {}, label: "x", run: () => { t.W.patch(foe, { hp: 1 }); t.W.log({ kind: "system", text: "noise" }); return { ok: false, msg: "nope" }; } };
  T["t.throw"] = { type: "t.throw", actor: null, phase: "any", admin: false, ps: {}, label: "y", run: () => { t.W.patch(foe, { hp: 2 }); throw new Error("boom"); } };
  no(A("t.refuse", null, {}), /^nope$/); assert.equal(foe.hp, hp); assert.equal(t.S.log.length, log1);
  no(A("t.throw", null, {}), /^That order failed: boom$/); assert.equal(foe.hp, hp); assert.equal(t.W.group, null);
  assert.equal(t.W.stack.length, n0 + 1);
  // GM undo reverts the last group
  const before = { x: me.x, ammo: me.ammo.rifle }; t.phase(1); yes(A("move", me, { x: 1030, y: 1000 })); assert.equal(me.x, 1030);
  yes(t.order("gm.undo")); assert.equal(me.x, before.x); no(A("gm.undo"), /Only the GM/);
});

test("the win check runs after every order", () => {
  const { t } = board(); t.W.ledger(2, "tickets", -t.res(2, "tickets") + 1, "x");
  yes(t.order("gm.res", null, { team: 2, res: "tickets", delta: -1 }));
  assert.equal(t.S.game.over.team, 1); assert.equal(t.S.log[0].actor, "Game over");
  yes(t.order("gm.res", null, { team: 2, res: "tickets", delta: 10 })); assert.equal(t.S.game.over, null, "a GM fix resumes the battle");
});

test("movement orders: budget, stop at the limit, undo, mines and overwatch", () => {
  const { t, me, foe, A } = board(5); t.phase(1);
  yes(A("move", me, { x: 1040, y: 1000 })); assert.equal(t.moveBudgetLeft(me), 20);
  const r = yes(A("move", me, { x: 1200, y: 1000 })); assert.match(r.msg, /stopped at the 60 m limit/); assert.equal(me.x, 1060);
  no(A("move", me, { x: 1100, y: 1000 }), /no movement left/);
  yes(A("undoMove", me)); assert.equal(me.x, 1040); no(A("undoMove", me), /Nothing to undo/);
  const down = t.npc(1, "rifle", 1000, 1000); t.W.patch(down, { status: "downed" }); no(A("move", down, { x: 1010, y: 1000 }), /is downed/);
  const v = t.veh(1, "apc", 1000, 1100); no(A("move", v, { x: 1000, y: 1150 }), /needs a driver/);
  t.W.patch(v, { autoCrew: true }); const mine = t.marker("mine", 2, 1000, 1150, { spotted: {} }); const hp = v.hp;
  const m = yes(A("move", v, { x: 1000, y: 1150 })); assert.ok(m.extra.includes("mine")); assert.ok(v.hp < hp); assert.ok(!t.S.units.has(mine.id));
  no(A("undoMove", v), /Nothing to undo/, "hitting a mine can't be undone");
  t.W.patch(foe, { overwatch: true }); const run = t.npc(1, "rifle", 1060, 1050);
  const o = yes(A("move", run, { x: 1070, y: 1050 })); assert.ok(o.extra.includes("overwatch")); assert.equal(foe.overwatch, false);
});

test("action orders: cover, bipod, overwatch toggle, callout, support, rally", () => {
  const { t, me, foe, A } = board(2); t.phase(2);
  yes(A("cover", me, { level: "hard" })); no(A("cover", me, { level: "hard" }), /already in hard cover/);
  const mg = t.npc(1, "mg", 1000, 1000); yes(A("setup", mg, {})); assert.equal(mg.setup, true); assert.equal(mg.acted, t.roundPhase(), "deploying the bipod costs the action");
  const ow = t.npc(1, "rifle", 1000, 1000); yes(A("overwatch", ow, { on: true }));
  assert.equal(ow.acted, t.roundPhase(), "going on overwatch costs the action"); yes(A("overwatch", ow, { on: false })); // standing down is free
  yes(A("setup", mg, {})); assert.equal(mg.setup, false, "packing up is free");
  yes(A("callout", t.npc(1, "rifle", 1000, 1000), { target: foe.id })); assert.equal(foe.calledBy[1], t.S.turn.round);
  no(A("callout", t.npc(1, "rifle", 1000, 1000), { target: t.npc(2, "rifle", 3000, 3000).id }), /spots out to/);
  const sl = t.npc(1, "sl", 1000, 1000); no(A("support", sl, { asset: 9, x: 1100, y: 1000 }), /Pick a support asset/);
  t.W.ledger(1, "cp", -t.res(1, "cp"), "x"); no(A("support", sl, { asset: 0, x: 1100, y: 1000 }), /Not enough Command Points/);
  t.W.ledger(1, "cp", 2, "x"); yes(A("support", sl, { asset: 1, x: 1600, y: 1000 })); assert.equal(t.S.teams[1].recon.length, 1);
  const sl2 = t.npc(1, "sl", 1000, 1000, { sq: 2 }); no(A("rally", sl2, { x: 1100, y: 1000 }), /within 20 m/);
  t.W.patch(foe, { x: 1040 }); no(A("rally", sl2, {}), /Enemies within 50 m/);
  t.W.patch(foe, { x: 3000 }); yes(A("rally", sl2, {})); assert.equal(sl2.used.rally, true); no(A("rally", sl2, {}), /spent/);
});

test("enlist and editpc", () => {
  const { t, A } = board(); const P3 = { uid: "p3", team: 0 };
  no(A("enlist", null, { name: "Kim", team: 1, sq: 1, ft: "B", role: "lat", stats: STATS }), /already have a soldier/);
  no(A("enlist", null, { name: "Kim", team: 1, sq: 1, ft: "B", role: "lat", stats: { ...STATS, MRK: 13 } }, P3), /Use each value from the array once/);
  no(A("enlist", null, { name: "Kim", team: 1, sq: 5, ft: "B", role: "lat", stats: STATS }, P3), /Squad 5 doesn't exist yet/);
  no(A("enlist", null, { name: "Kim", team: 1, sq: 1, ft: "C", role: "lat", stats: STATS }, P3), /Not a Charlie · Support kit/);
  no(A("enlist", null, { name: "Kim", team: 2, sq: 1, ft: "B", role: "lat", stats: STATS }, P3), /isn't open to players/);
  no(A("enlist", null, { name: "Kim", team: 1, sq: 1, ft: "B", role: "lat", stats: STATS }, { uid: null }), /Sign in/);
  const r = yes(A("enlist", null, { name: "Kim", team: 1, sq: 1, ft: "B", role: "lat", stats: STATS }, P3));
  const k = t.S.units.get(r.id); assert.equal(k.owner, "p3"); assert.equal(k.maxHp, 9); assert.equal(t.S.roster.p3.pc, k.id);
  const P3b = { uid: "p3", team: 1 }; t.W.set("turn", { round: 3 });
  yes(A("editpc", k, { name: "Kimmy" }, P3b)); assert.equal(k.name, "Kimmy");
  t.W.patch(k, { x: k.x + 400 }); no(A("editpc", k, { role: "hat" }, P3b), /only while dead, inside your main base, or in round 1/);
  t.W.patch(k, { status: "dead" }); yes(A("editpc", k, { role: "hat" }, P3b)); assert.equal(k.role, "hat"); assert.equal(k.ammo.hat, 3);
  no(A("editpc", k, { name: "Kimmy" }, P3b), /Nothing to change/);
});

test("respawn order: timing, tickets, spawn points", () => {
  const { t, me, A } = board(); const { S } = t;
  t.killSoldier(me, "x"); no(A("respawn", me, {}), /Respawn opens in round 3/);
  t.W.set("turn", { round: 3 });
  const dz = t.spawnPoints(1); assert.deepEqual(dz.map(p => [p.id, p.n]), [["main", "Deployment zone"]], "free play still has a spawn point");
  assert.ok(dz[0].x < t.curMapMeta(S.game.map).w / 2 && t.spawnPoints(2)[0].x > t.curMapMeta(S.game.map).w / 2, "each side on its own flank");
  const hab = t.marker("hab", 1, 2000, 2000); no(A("respawn", me, { point: "nope" }), /isn't available/);
  const tk = t.res(1, "tickets"); yes(A("respawn", me, { point: hab.id })); assert.equal(me.status, "active"); assert.equal(t.res(1, "tickets"), tk - 1); assert.ok(t.dist(me, hab) < 12);
  t.npc(2, "rifle", 2010, 2000); assert.equal(t.habBlocked(hab), true);
  t.killSoldier(me, "x"); S.turn.round = 9; no(A("respawn", me, { point: hab.id }), /isn't available/);
  yes(A("respawn", me, {})); assert.ok(t.dist(me, dz[0]) < 12, "a blocked HAB falls back to the deployment zone"); t.killSoldier(me, "x"); S.turn.round = 12;
  t.W.ledger(1, "tickets", -t.res(1, "tickets"), "x"); no(A("respawn", me, {}), /has no tickets left/);
});

test("actionsFor lists usable orders with the reason the rest are disabled", () => {
  const { t, me, foe } = board(); t.phase(2);
  const acts = t.ORD.actionsFor(me, P1); const by = k => acts.find(a => a.type === k);
  assert.equal(by("attack").why, null); assert.equal(by("attack").target, "unit"); assert.equal(by("cover").free, true);
  assert.ok(by("move").why); assert.ok(!acts.some(a => a.type === "revive"));
  t.phase(1); assert.equal(t.ORD.actionsFor(me, P1).find(a => a.type === "move").why, null);
  assert.ok(t.ORD.actionsFor(foe, P1).every(a => a.why), "nothing usable on an enemy");
});
