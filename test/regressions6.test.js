// Confirmed defects, sixth batch: mines and overwatch along a move's path, indirect blasts and hard cover, the Versatile reroll's
// gates, hidden units leaking through Undo Move, Rally refusals and HABs, wreck and mine/cache secrets under fog, the turn timer
// on a replayed phase, the ledger fold across battles, and a GM roster removal.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { table } = require("./_load");

const P = (uid, team, admin = false) => ({ uid, admin, ai: false, host: false, team });
const yes = r => { assert.equal(r.ok, true, r.msg); return r; };
const no = (r, re) => { assert.equal(r.ok, false); if (re) assert.match(r.msg, re); return r; };
const text = log => log.map(e => [e.text, e.detail, e.notes].join(" ")).join("\n");
const phaseOf = (t, kind, team) => { for (let n = 0; n <= 5; n++) { t.phase(n); if (t.phaseKind() === kind && t.phaseTeam() === team) return n; } throw new Error("no phase"); };

test("a vehicle driving over an AT mine sets it off and stops there", () => {
  const t = table(); t.S.game.freeMove = true;
  const apc = t.veh(1, "apc", 1000, 1000, { autoCrew: true }), mine = t.marker("mine", 2, 1040, 1000, { spotted: {} }), hp = apc.hp;
  const r = yes(t.order("move", apc, { x: 1075, y: 1000 }));
  assert.ok(r.extra.includes("mine")); assert.ok(!t.S.units.has(mine.id)); assert.ok(apc.hp < hp); assert.ok(Math.abs(apc.x - 1040) <= 1, `stopped at ${apc.x}`);
  const far = t.veh(1, "apc", 1000, 1200, { autoCrew: true }); t.marker("mine", 2, 1040, 1230, { spotted: {} });
  assert.deepEqual(yes(t.order("move", far, { x: 1075, y: 1200 })).extra, [], "a mine 30 m off the line stays put");
});

test("overwatch fires at an enemy that crosses its sector and stops outside it", () => {
  const t = table({ seed: 4 }); t.S.game.freeMove = true; const R = t.WEAPONS.rifle.rng * t.ZONE;
  const ow = t.npc(1, "rifle", 1000, 1000, { name: "Watcher", patch: { overwatch: true } });
  const mover = t.veh(2, "apc", 1000 - R - 60, 1100, { autoCrew: true, name: "Crosser" });
  const r = yes(t.order("move", mover, { x: 1000 + R + 60, y: 1100 }));
  assert.ok(t.dist(ow, mover) > R); assert.ok(r.extra.includes("overwatch")); assert.equal(ow.overwatch, false);
  assert.ok(t.S.log.some(e => e.kind === "attack" && e.actor === "Watcher"), "the shot was taken, not refused for range");
});

test("Grenade Launcher HE arcs over hard cover: full damage; a frag is still halved", () => {
  const t = table({ seed: 5 }); let hits = 0;
  for (let i = 0; i < 60; i++) {
    const g = t.npc(1, "gren", 1000, 1000), v = t.npc(2, "rifle", 1100, 1000, { patch: { cover: "hard", hp: 99, maxHp: 99 } });
    t.attack(g, v, { weapon: "glhe" }); const e = t.S.log[0]; if (e.result === "hit" || e.result === "crit") { hits++; assert.doesNotMatch(e.detail, /halved by hard cover/); }
    t.W.del(g); t.W.del(v);
  }
  assert.ok(hits > 0);
  const v = t.npc(2, "rifle", 1100, 1000, { patch: { cover: "hard" } });
  assert.match(t.blast(null, v, "2d6", 10, { w: { cls: "explosive" } }), /halved by hard cover/);
});

test("a Versatile reroll of an attack needs a live shooter, its own Action phase and a target it could still hit", () => {
  const t = table({ seed: 6 }); const { S } = t; const ctx = P("p1", 1);
  const pc = t.pc(1, "rifle", 1000, 1000), e = t.npc(2, "rifle", 1100, 1000, { patch: { hp: 99, maxHp: 99 } });
  const fail = () => pc.lastFail = { stat: "MRK", dc: 30, round: S.turn.round, redo: { k: "attack", a: pc.id, t: e.id, w: "rifle", n: `Attack on ${t.label(e)}` } };
  const act = phaseOf(t, "act", 1);
  fail(); t.phase(5); no(t.order("reroll", pc, {}, ctx), /Action phase/);
  t.phase(act); e.x = 3000; e.y = 3000; no(t.order("reroll", pc, {}, ctx), /out of range/);
  e.x = 1100; e.y = 1000; const apc = t.veh(2, "apc", 1100, 1000, { autoCrew: true }); e.in = apc.id; no(t.order("reroll", pc, {}, ctx), /Target the vehicle/); e.in = null;
  pc.status = "dead"; no(t.order("reroll", pc, {}, ctx), /dead/); pc.status = "active";
  yes(t.order("reroll", pc, {}, ctx)); assert.equal(pc.used.versatile, true);
});

test("moving into sight of a GM-hidden unit keeps Undo Move; a visible one still locks it", () => {
  const t = table({ seed: 8 }); const { S } = t; S.game.fog = true; const ctx = P("p1", 1); t.phase(phaseOf(t, "move", 1));
  const pc = t.pc(1, "rifle", 1000, 1000); t.npc(2, "rifle", 1000, 1200, { patch: { secret: true } });
  const r = yes(t.order("move", pc, { x: 1000, y: 1050 }, ctx)); assert.ok(!r.extra.includes("spotted")); assert.ok(pc.mv.from);
  yes(t.order("undoMove", pc, {}, ctx));
  t.npc(2, "rifle", 1040, 1200);
  const r2 = yes(t.order("move", pc, { x: 1000, y: 1050 }, ctx)); assert.ok(r2.extra.includes("spotted")); assert.equal(pc.mv.from, null);
});

test("a Rally Point refusal and a blocked HAB never give away a hidden enemy", () => {
  const t = table({ seed: 9 }); const { S } = t; S.game.fog = true; const ctx = P("p1", 1); t.phase(phaseOf(t, "move", 1));
  const sl = t.pc(1, "sl", 1000, 1000), hid = t.npc(2, "rifle", 1000, 1060, { patch: { secret: true } });
  yes(t.order("rally", sl, { x: 1000, y: 1015 }, ctx));
  const hab = t.marker("hab", 1, 1000, 1080); assert.equal(t.habBlocked(hab), false); hid.secret = false; assert.equal(t.habBlocked(hab), true);
  const sl2 = t.pc(1, "sl", 1000, 1000, { owner: "p2", sq: 2 });
  no(t.order("rally", sl2, { x: 1000, y: 1015 }, P("p2", 1)), /Enemies within/);
});

test("under fog only the owning side hears its wreck return to the pool", () => {
  const t = table(); const { S, HOST } = t; S.game.fog = true; HOST._pc = null;
  S.teams[2] = { ...S.teams[2], used: { "BTR-82A": 1 }, wrecks: [{ name: "BTR-82A", at: S.turn.round + 1, id: "w" }] };
  t.phase(5); yes(t.order("phase", null, { from: t.roundPhase() }));
  assert.deepEqual(S.teams[2].wrecks, []);
  assert.doesNotMatch(text(HOST._teamView(1).log), /BTR-82A/); assert.doesNotMatch(text(HOST._teamView(0).log), /BTR-82A/);
  assert.match(text(HOST._teamView(2).log), /BTR-82A is back in the pool/);
});

test("a team's own mines and caches reach it without the enemy's spotted stamp", () => {
  const t = table(); const { S, HOST } = t; S.game.fog = true; HOST._pc = null;
  const mine = t.marker("mine", 1, 1000, 1000, { spotted: { 2: true } });
  const mine2 = HOST._teamView(1).units.find(u => u.id === mine.id); assert.deepEqual(mine2.spotted, {});
  assert.deepEqual(mine.spotted, { 2: true }, "the truth keeps it");
  assert.ok(HOST._teamView(2).units.some(u => u.id === mine.id), "the side that spotted it still sees it");
});

test("the turn timer ends a phase again after it is replayed", () => {
  const t = table(); const { S, HOST, W } = t; S.isHost = true; S.local = true; HOST.saveLocal = () => {};
  S.teams[1] = { ...S.teams[1], ctl: "players" }; S.teams[2] = { ...S.teams[2], ctl: "players" }; S.game.turnSeconds = 30; S.game.autoPhase = false;
  t.phase(1); const rp = t.roundPhase(); S.turn.phaseStart = Date.now() - 60000;
  HOST.tick(); assert.notEqual(t.roundPhase(), rp, "first time out");
  W.set("turn", { phase: 1, phaseStart: Date.now() - 50000 }); assert.equal(t.roundPhase(), rp);
  HOST.tick(); assert.notEqual(t.roundPhase(), rp, "the replayed phase times out too");
});

test("the ledger fold keeps an earlier battle's totals, so undoing a new layer restores them", () => {
  const t = table(); const { S, HOST, W } = t;
  for (let i = 0; i < 850; i++) W.ledger(i % 2 ? 1 : 2, "supply", i % 3 ? -1 : 2, "x");
  const before = [t.res(1, "supply"), t.res(2, "supply")];
  for (const n of [1, 2]) S.teams[n] = { ...S.teams[n], epoch: (S.teams[n].epoch || 1) + 1 };
  HOST.fold(); assert.ok(S.ledger.length < 850);
  for (const n of [1, 2]) S.teams[n] = { ...S.teams[n], epoch: S.teams[n].epoch - 1 };
  assert.deepEqual([t.res(1, "supply"), t.res(2, "supply")], before);
});

test("a GM roster removal frees the player's soldier and lets the player join again", () => {
  const t = table(); const { S, NET } = t; S.teams[1] = { ...S.teams[1], ctl: "players" };
  const pc = t.pc(1, "rifle", 1000, 1000); S.roster.p1 = { team: 1, pc: pc.id, ts: 1 };
  yes(t.order("gm.roster", null, { uid: "p1", team: 0 }));
  assert.equal(S.roster.p1, null); assert.equal(pc.owner, null); assert.equal(pc.team, 1);
  S.me = { id: "p1" }; assert.equal(NET.myTeam(), 0);
  assert.ok(t.canCommand(P("p2", 1), pc), "a teammate can pick it up");
  yes(t.order("join", null, { team: 1 }, P("p1", 0)));
});
