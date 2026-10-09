// Confirmed defects, second batch: repair under fire, open-topped riders, undo scouting, Cleanup log leaks, enemy probes,
// GM team moves, free-play bases, overwatch from empty or at dead vehicles, evasive undo, pool slots after GM edits.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { table } = require("./_load");

const P = (uid, team, admin = false) => ({ uid, admin, ai: false, host: false, team });
const no = (r, re) => { assert.equal(r.ok, false, `expected a refusal, got ok (${r.msg})`); assert.match(r.msg, re); };
const yes = r => { assert.equal(r.ok, true, r.msg); return r; };
const repairLine = t => t.S.log.find(e => /repairs|under fire/.test(e.text));

test("repair under fire: Team 2's fire last round counts for Team 1, enemy vehicles count, shots at the vehicle count", () => {
  const t = table({ seed: 4 }); t.phase(2, 5);
  const v = t.veh(1, "apc", 1000, 1000, { autoCrew: true }); t.W.patch(v, { hp: v.maxHp - 6 });
  const crew = t.npc(1, "crew", 1000, 1000, { patch: { in: v.id, seat: "pax" } }), ifv = t.veh(2, "ifv", 1100, 1000, { autoCrew: true });
  t.W.patch(ifv, { firedRound: 4 }); yes(t.order("repair", crew, { vehicle: v.id })); assert.match(repairLine(t).detail, /DC 17 \(under fire\)/, "enemy IFV fired in phase 4 of the last round");
  t.W.patch(ifv, { firedRound: 1 }); t.W.patch(crew, { acted: null }); yes(t.order("repair", crew, { vehicle: v.id })); assert.equal(repairLine(t).detail, "", "old fire doesn't count");
  const mbt = t.veh(2, "mbt", 1000, 1500, { autoCrew: true }); t.phase(4, 5); assert.ok(t.attack(mbt, v, { weapon: 0 }).ok); assert.equal(v.firedOnRound, 5);
  t.phase(4, 6); t.W.patch(v, { hp: Math.max(1, v.maxHp - 6) }); t.W.patch(crew, { acted: null }); yes(t.order("repair", crew, { vehicle: v.id }));
  assert.match(repairLine(t).detail, /under fire/, "shelled from 500 m last round");
  const t2 = table({ seed: 4 }); t2.phase(4, 5); const v2 = t2.veh(2, "apc", 1000, 1000, { autoCrew: true }); t2.W.patch(v2, { hp: v2.maxHp - 6 });
  const c2 = t2.npc(2, "crew", 1005, 1000), foe = t2.npc(1, "rifle", 1100, 1000); t2.W.patch(foe, { firedRound: 4 });
  yes(t2.order("repair", c2, { vehicle: v2.id })); assert.match(repairLine(t2).detail, /under fire/, "Team 1 fired last in round 4, so it counts through Team 2's next Action");
  t2.W.patch(foe, { firedRound: 3 }); t2.W.patch(c2, { acted: null }); yes(t2.order("repair", c2, { vehicle: v2.id })); assert.equal(repairLine(t2).detail, "", "older fire doesn't");
});

test("riders of open-topped vehicles take blasts and suppression and can be picked as targets; closed vehicles protect", () => {
  const t = table({ seed: 3 });
  const tech = t.veh(2, "tech", 1000, 1000, { autoCrew: true }), apc = t.veh(2, "apc", 1010, 1000, { autoCrew: true });
  const rider = t.npc(2, "rifle", 1000, 1000, { name: "Rider", tier: "elite" }); t.W.patch(rider, { in: tech.id, seat: "pax" }); t.W.patch(tech, { pax: [rider.id] });
  const inside = t.npc(2, "rifle", 1010, 1000, { name: "Inside", tier: "elite" }); t.W.patch(inside, { in: apc.id, seat: "pax" }); t.W.patch(apc, { pax: [inside.id] });
  const g = t.npc(1, "gren", 1100, 1000); const hp = rider.hp;
  const out = t.blast(g, { x: 1005, y: 1000 }, "2d6", 20, { w: { cls: "explosive" } });
  assert.match(out, /Rider:/); assert.doesNotMatch(out, /Inside:/); assert.ok(rider.hp < hp || rider.status !== "active");
  const s = t.npc(2, "rifle", 2000, 2000); const ld = t.veh(2, "light", 2000, 2000, { autoCrew: true }); t.W.patch(s, { in: ld.id, seat: "gunner" }); t.W.patch(ld, { seats: { gunner: s.id } });
  t.applySupp(g, { x: 2000, y: 2000, id: "blast" }, "explosive", false); assert.ok(s.supp > 0, "an exposed LUV gunner is suppressed");
  t.phase(2); const a = t.ORD.actionsFor(g, t.GM).find(x => x.type === "attack");
  assert.equal(a.filter(s), true); assert.equal(a.filter(inside), false);
});

test("a move that spots a new enemy under fog can't be undone; a mine gets one AWR roll per phase", () => {
  const t = table({ seed: 5 }); t.W.set("game", { fog: true }); t.phase(1);
  const me = t.npc(1, "rifle", 1000, 1000), foe = t.npc(2, "rifle", 1200, 1000); assert.ok(!t.spottedBy(1).has(foe.id));
  const r = yes(t.order("move", me, { x: 1060, y: 1000 }, P("p", 1))); assert.ok(r.extra.includes("spotted")); no(t.order("undoMove", me, {}, P("p", 1)), /Nothing to undo/);
  const quiet = t.npc(1, "rifle", 3000, 3000); yes(t.order("move", quiet, { x: 3030, y: 3000 }, P("p", 1))); yes(t.order("undoMove", quiet, {}, P("p", 1)));
  const eng = t.npc(1, "rifle", 5000, 5000), mine = t.marker("mine", 2, 5040, 5000, { spotted: {} });
  const m1 = yes(t.order("move", eng, { x: 5010, y: 5000 }, P("p", 1)));
  if (mine.spotted[1]) { assert.ok(m1.extra.includes("spotted")); no(t.order("undoMove", eng, {}, P("p", 1)), /Nothing to undo/); }
  else { for (let i = 0; i < 20; i++) { yes(t.order("undoMove", eng, {}, P("p", 1))); yes(t.order("move", eng, { x: 5010, y: 5000 }, P("p", 1))); }
    assert.ok(!mine.spotted[1], "undo and move again doesn't re-roll"); }
});

test("Cleanup tells each side about its own units only; hidden units are GM-only", () => {
  const t = table(); t.W.set("game", { fog: true });
  const sec = t.npc(2, "rifle", 3000, 3000, { name: "INS 2-AR3", patch: { hp: 1, bleeding: true, secret: true } });
  const seen = t.npc(2, "rifle", 3500, 3500, { name: "Bleeder", patch: { hp: 1, bleeding: true } });
  const mine = t.npc(1, "rifle", 1000, 1000, { name: "Ours", patch: { hp: 1, bleeding: true } });
  t.W.set("turn", { phase: 5 }); yes(t.order("phase", null, { from: t.roundPhase() }));
  const text = l => l.map(e => `${e.text} ${e.detail}`).join(" | ");
  const v1 = text(t.HOST.project(1, "p1").log), v2 = text(t.HOST.project(2, "p2").log), pub = text(t.HOST.projectPublic().log);
  assert.match(v1, /Ours bleeds out/); assert.doesNotMatch(v1, /Bleeder|INS 2-AR3/);
  assert.match(v2, /Bleeder bleeds out/); assert.doesNotMatch(v2, /INS 2-AR3|Ours/); assert.doesNotMatch(pub, /bleeds out/);
  assert.ok(t.S.log.some(e => e.secret && /INS 2-AR3 bleeds out/.test(e.detail)), "the GM still reads it");
  assert.equal(t.S.log[0].text, "Round 2 begins");
});

test("bandage, resupply, embark and repair refuse enemies before describing them", () => {
  const t = table(); t.phase(2);
  const me = t.npc(1, "rifle", 1000, 1000), foe = t.npc(2, "rifle", 1005, 1000, { patch: { status: "downed", hp: 0 } });
  no(t.order("bandage", me, { target: foe.id }, P("p", 1)), /^Pick a living teammate\.$/); assert.equal(foe.stabilized, false);
  t.W.patch(foe, { status: "dead" }); no(t.order("resupply", me, { target: foe.id }, P("p", 1)), /^Pick a teammate to resupply\.$/);
  const wreck = t.veh(2, "apc", 1000, 1000, { status: "dead" }); t.phase(1);
  no(t.order("embark", me, { vehicle: wreck.id, seat: "pax" }, P("p", 1)), /^Pick one of your team's vehicles\.$/);
  const eng = t.npc(1, "eng", 1000, 1000); t.phase(2); no(t.order("repair", eng, { vehicle: wreck.id }, P("p", 1)), /^Repair your own team's vehicles\.$/);
  const mate = t.npc(1, "rifle", 1005, 1000, { patch: { hp: 3 } }); yes(t.order("bandage", me, { target: mate.id }, P("p", 1)));
});

test("GM team moves keep the roster and the soldier together, both ways", () => {
  const t = table(); const pc = t.pc(1, "rifle", 1000, 1000, { owner: "alice" }); t.S.roster.alice = { team: 1, pc: pc.id };
  yes(t.order("gm.patch", pc, { patch: { team: 2 } })); assert.equal(pc.team, 2); assert.deepEqual([t.S.roster.alice.team, t.S.roster.alice.pc], [2, pc.id]);
  assert.equal(pc.faction, t.fac(t.S.teams[2].f));
  yes(t.order("gm.roster", null, { uid: "alice", team: 1 })); assert.equal(pc.team, 1); assert.equal(t.S.roster.alice.pc, pc.id);
  assert.equal(t.canCommand({ uid: "alice", team: 1 }, pc), true);
});

test("free play: vehicles deploy and trucks load at the deployment zone, kit changes there, everyone-to-main works", () => {
  const t = table({ map: "gorodok" }); const { S } = t; yes(t.order("gm.layer", null, {}));
  S.unitsData = { U1: { f: "USA", c: [], v: [["M939", 2, "LOGI", 2, 0, 4]] } }; S.teams[1].u = "U1";
  const base = t.baseOf(1); assert.ok(base.free);
  const r = yes(t.order("deploy", null, { team: 1, name: "M939" }, P("p1", 1))); const v = S.units.get(r.id);
  assert.ok(t.dist(v, base) <= 40, "deployed at the team's deployment zone, not the map centre"); assert.match(S.log[0].detail, /deployment zone/);
  S.turn.phase = 1; yes(t.order("loadSupply", v, {}, P("p1", 1))); assert.ok(v.cargo > 0);
  const far = t.npc(1, "rifle", 100, 100); yes(t.order("gm.toMain")); assert.ok(t.dist(far, base) <= 60);
  S.turn.round = 3; const pc = t.pc(1, "rifle", base.x, base.y, { owner: "p1" }); yes(t.order("editpc", pc, { stats: { MRK: 13, MOB: 14, AWR: 12, COM: 10, GRT: 9, CRF: 8 } }, P("p1", 1)));
});

test("an empty vehicle stops its overwatch, and overwatchers don't fire at a wreck", () => {
  const t = table({ seed: 2 }); t.phase(1);
  const luv = t.veh(2, "light", 1000, 1000), g = t.npc(2, "rifle", 1000, 1000); t.W.patch(g, { in: luv.id, seat: "gunner" }); t.W.patch(luv, { seats: { gunner: g.id }, overwatch: true });
  t.phase(3); yes(t.order("disembark", g, {})); assert.equal(luv.overwatch, false, "the gunner left");
  t.W.patch(luv, { overwatch: true }); t.phase(1); const run = t.npc(1, "rifle", 1100, 1000); const n = t.S.log.length;
  yes(t.order("move", run, { x: 1110, y: 1000 })); assert.ok(!t.S.log.slice(0, t.S.log.length - n).some(e => /fires from overwatch/.test(e.text)), "no crew, no shot");
  const truck = t.veh(1, "truck", 3000, 3000, { autoCrew: true }); t.W.patch(truck, { hp: 1 });
  const w = [0, 1, 2].map(i => t.npc(2, "rifle", 3100, 2990 + i * 10, { patch: { overwatch: true } }));
  const k = t.S.log.length; yes(t.order("move", truck, { x: 3020, y: 3000 }));
  const shots = t.S.log.slice(0, t.S.log.length - k).filter(e => /fires from overwatch/.test(e.text)).length;
  assert.equal(truck.status, "dead"); const kill = t.S.log.findIndex(e => /DESTROYED/.test(e.detail));
  assert.ok(!t.S.log.slice(0, kill).some(e => /fires from overwatch/.test(e.text)), "nobody fires at the wreck"); assert.equal(w.filter(x => !x.overwatch).length, shots);
});

test("undoing a move takes back the Evasive Driving it earned", () => {
  const t = table(); t.phase(1);
  const lt = t.veh(1, "light", 1000, 1000, { autoCrew: true }); yes(t.order("move", lt, { x: 1070, y: 1000 })); assert.equal(t.evading(lt), true);
  yes(t.order("undoMove", lt)); assert.equal(lt.x, 1000); assert.equal(t.evading(lt), false); assert.equal(lt.evasiveUntil, null); assert.equal(lt.heading, 0);
});

test("GM restore and GM kills keep the vehicle pool count right", () => {
  const t = table(); const { S } = t; S.turn.round = 2; S.teams[1].used = { M939: 2 }; S.teams[1].wrecks = [];
  const a = t.veh(1, "truck", 1000, 1000, { pool: "M939" }), b = t.veh(1, "truck", 1100, 1000, { pool: "M939" });
  t.destroyVehicle(a); assert.equal(S.teams[1].wrecks.length, 1);
  yes(t.order("gm.restore", a)); assert.deepEqual(S.teams[1].wrecks, []); assert.deepEqual(S.teams[1].used, { M939: 2 });
  S.turn.round = 99; t.returnWrecks(); assert.deepEqual(S.teams[1].used, { M939: 2 }, "no wreck left to free a slot");
  S.turn.round = 2; yes(t.order("gm.patch", b, { patch: { hp: 0 } })); assert.equal(b.status, "dead"); assert.equal(S.teams[1].wrecks.length, 1);
  yes(t.order("gm.clearDead")); assert.ok(!S.units.has(b.id)); assert.deepEqual(S.teams[1].used, { M939: 2 });
  S.turn.round = 99; t.returnWrecks(); assert.deepEqual(S.teams[1].used, { M939: 1 }, "the slot comes back after the timer");
});
