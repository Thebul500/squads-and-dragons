// Confirmed defects, one test each: suppression, repair DC, truck explosion, evasive driving, side switching, fog leaks,
// GM undo, new battles (ledger, pools, round stamps), free-play spawns and incapacitated crew.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { table } = require("./_load");

const P = (uid, team, admin = false) => ({ uid, admin, ai: false, host: false, team });
const no = (r, re) => { assert.equal(r.ok, false, `expected a refusal, got ok (${r.msg})`); assert.match(r.msg, re); };
const yes = r => { assert.equal(r.ok, true, r.msg); return r; };

test("a negative Grit modifier doesn't suppress a soldier with no Suppression", () => {
  const t = table(); const { isSuppressed, gritMod } = t;
  for (const role of ["gren", "crew", "pilot"]) {
    const u = t.npc(1, role); assert.equal(gritMod(u), -1, role);
    assert.equal(isSuppressed(u), false, `${role} with 0 points`); t.W.patch(u, { supp: 1 }); assert.equal(isSuppressed(u), true, `${role} with 1 point`);
  }
  const pc = t.pc(1, "rifle", 1000, 1000, { stats: { MRK: 14, MOB: 13, AWR: 12, COM: 10, GRT: 8, CRF: 9 } }); assert.equal(isSuppressed(pc), false);
  t.phase(2); const g = t.npc(1, "gren", 1000, 1000, { patch: { cover: "light" } }); no(t.order("recover", g), /isn't suppressed/);
  const foe = t.npc(2, "rifle", 1100, 1000); t.restock(g); t.attack(g, foe); assert.doesNotMatch(t.S.log[0].notes, /suppressed/);
});

test("repair under fire is DC 17 (the sheet's Hard), not 14", () => {
  const t = table({ seed: 4 }); t.phase(2);
  const v = t.veh(1, "apc", 1000, 1000, { autoCrew: true }); t.W.patch(v, { hp: v.maxHp - 5 });
  const eng = t.npc(1, "eng", 1005, 1000), foe = t.npc(2, "rifle", 1100, 1000); t.W.patch(foe, { firedRound: t.S.turn.round });
  yes(t.order("repair", eng, { vehicle: v.id })); assert.match(t.S.log[0].detail, /vs DC 17 \(under fire\)/);
});

test("people aboard a destroyed truck take its explosion once; bystanders take the blast", () => {
  const t = table({ seed: 2 });
  const truck = t.veh(1, "truck", 1000, 1000); const crew = [1, 2, 3].map(i => t.npc(1, "rifle", 1000, 1000, { name: `Rider${i}`, tier: "elite" }));
  crew.forEach((u, i) => { t.W.patch(u, { in: truck.id, seat: i ? "pax" : "driver" }); });
  t.W.patch(truck, { seats: { driver: crew[0].id }, pax: [crew[1].id, crew[2].id] });
  const by = t.npc(2, "rifle", 1012, 1000, { name: "Bystander", tier: "elite" });
  const out = t.destroyVehicle(truck);
  for (const u of crew) { assert.equal(out.split(`${u.name}:`).length - 1, 1, `${u.name} hit once: ${out}`); assert.equal(u.in, null); }
  assert.match(out, /explodes: Bystander: 2d6/);
});

test("evasive driving protects a vehicle through the other team's next Action phase, whichever team has initiative", () => {
  const t = table();
  const lt = t.veh(2, "light", 1000, 1000, { autoCrew: true }); t.phase(3, 5); yes(t.order("move", lt, { x: 1200, y: 1000 }));
  const foe = t.npc(1, "rifle", lt.x + 100, 1000);
  t.phase(4, 6); t.restock(foe); t.attack(foe, lt); assert.match(t.S.log[0].notes, /evasive driving: disadvantage/, "Team 1's attack the next round (Team 2 has initiative)");
  t.phase(2, 7); const foe2 = t.veh(1, "apc", lt.x + 100, 1000, { autoCrew: true }); t.attack(foe2, lt); assert.doesNotMatch(t.S.log[0].notes, /evasive/, "gone after that phase");
  const l1 = t.veh(1, "light", 3000, 1000, { autoCrew: true }); t.phase(1, 7); yes(t.order("move", l1, { x: 3200, y: 1000 }));
  const e2 = t.npc(2, "rifle", l1.x + 100, 1000); t.phase(4, 7); t.attack(e2, l1); assert.match(t.S.log[0].notes, /evasive/);
  t.phase(2, 8); t.restock(e2); t.attack(e2, l1); assert.doesNotMatch(t.S.log[0].notes, /evasive/);
});

test("sides lock once the battle starts, and while you have a soldier on the other side", () => {
  const t = table(); t.W.set("teams", { 2: { ...t.S.teams[2], ctl: "players" } });
  yes(t.order("join", null, { team: 1 }, P("a", 0))); yes(t.order("join", null, { team: 2 }, P("a", 1)), "free to change sides before the battle");
  t.pc(1, "rifle", 1000, 1000, { owner: "b" }); t.S.roster.b = { team: 1, pc: null };
  no(t.order("join", null, { team: 2 }, P("b", 1)), /Your soldier .* is on Team 1/);
  t.phase(1); no(t.order("join", null, { team: 1 }, P("a", 2)), /Sides lock once the battle starts/);
  no(t.order("enlist", null, { name: "Spy", team: 1, sq: 1, ft: "B", role: "rifle", stats: { MRK: 14, MOB: 13, AWR: 12, COM: 10, GRT: 9, CRF: 8 } }, P("a", 2)), /Sides lock/);
  yes(t.order("join", null, { team: 2 }, P("a", 2)), "rejoining your own side is fine");
  yes(t.order("join", null, { team: 1 }, P("a", 2, true)), "the GM can move anyone");
  t.W.set("game", { over: { team: 1, why: "x" } }); yes(t.order("join", null, { team: 2 }, P("c", 1)));
});

test("callout and attack refuse unseen targets without saying where they are", () => {
  const t = table(); t.W.set("game", { fog: true }); t.phase(2);
  const me = t.npc(1, "rifle", 1000, 1000), far = t.npc(2, "rifle", 3000, 3000);
  const r = t.order("callout", me, { target: far.id }, P("p", 1)); no(r, /^Your team can't see that target\.$/); assert.doesNotMatch(r.msg, /\d+ m/);
  const apc = t.veh(2, "apc", 3500, 3500, { autoCrew: true }); const rider = t.npc(2, "rifle", 3500, 3500); t.W.patch(rider, { in: apc.id, seat: "pax" });
  no(t.order("attack", me, { target: rider.id }, P("p", 1)), /^Your team can't see that target\.$/);
  t.W.patch(far, { status: "dead" }); no(t.order("attack", me, { target: far.id }, P("p", 1)), /^Your team can't see that target\.$/);
  const near = t.npc(2, "rifle", 1100, 1000); yes(t.order("callout", me, { target: near.id }, P("p", 1)));
});

test("GM undo names the group it means, and an undone phase advance stays undone", () => {
  const t = table(); const top = () => t.W.stack.at(-1);
  t.W.set("game", { turnSeconds: 30 }); t.W.set("teams", { 2: { ...t.S.teams[2], ctl: "ai" } });
  const me = t.npc(1, "rifle", 1000, 1000); t.phase(1); yes(t.order("move", me, { x: 1030, y: 1000 })); const seen = top().id;
  const other = t.npc(1, "rifle", 1200, 1000); yes(t.order("move", other, { x: 1230, y: 1000 }));
  no(t.order("gm.undo", null, { id: seen }), /Something else happened first \(Move\)/); assert.equal(other.x, 1230);
  yes(t.order("gm.undo", null, { id: top().id })); assert.equal(other.x, 1200);
  t.phase(2); yes(t.order("phase", null, { from: t.roundPhase() })); assert.equal(t.S.turn.phase, 3);
  yes(t.order("gm.undo", null, { id: top().id })); assert.equal(t.S.turn.phase, 2); assert.ok(Date.now() - t.S.turn.phaseStart < 1000, "the timer restarts");
  assert.equal(t.ORD.held(), true); assert.equal(t.ORD.timerLeft(), null); t.S.teams[1].ctl = "ai"; assert.equal(t.HOST.aiTurn(), false, "the AI waits"); t.S.teams[1].ctl = "players";
  yes(t.order("gm.resume")); assert.equal(t.ORD.held(), false); assert.ok(t.ORD.timerLeft() > 0);
});

test("a new free-play battle starts on fresh tickets and round 1, not the last game's ledger", () => {
  const t = table();
  t.W.set("turn", { round: 9 }); t.W.ledger(2, "tickets", -t.res(2, "tickets"), "x"); t.W.ledger(1, "tickets", -70, "x");
  t.order("phase", null, { from: t.roundPhase() }); assert.ok(t.S.game.over, "the old game ended");
  yes(t.order("gm.layer", null, { layer: null })); assert.equal(t.S.game.over, null);
  assert.deepEqual([t.res(1, "tickets"), t.res(2, "tickets")], [t.S.teams[1].start.tickets, t.S.teams[2].start.tickets]); assert.equal(t.S.turn.round, 1);
});

test("free play: dead NPCs respawn at their side's deployment zone at Cleanup", () => {
  const t = table(); const m = t.curMapMeta(t.S.game.map);
  const u = t.npc(2, "rifle", 1000, 1000); t.killSoldier(u, "x"); t.W.set("turn", { round: 3, phase: 5 });
  t.ORD.cleanup(); assert.equal(u.status, "active"); assert.ok(Math.abs(u.x - m.w * .7) < 20 && Math.abs(u.y - m.h * .5) < 20, `${u.x},${u.y}`);
});

test("pool vehicles come back when removed, and a new battle recounts the pools", () => {
  const t = table({ map: "gorodok" }); const L = "Gorodok_RAAS_v1";
  yes(t.order("gm.layer", null, { layer: L, factions: true })); const name = t.poolAvailable(1).find(p => p.ready && p.count > 0)?.name, pool = () => t.poolAvailable(1).find(p => p.name === name);
  const p0 = pool(); assert.ok(p0, "the layer's unit has a vehicle ready in round 1"); const r = yes(t.order("deploy", null, { team: 1, name: p0.name }));
  assert.equal(pool().left, p0.left - 1); yes(t.order("gm.remove", r.id)); assert.equal(pool().left, p0.left, "gm.remove releases it");
  yes(t.order("deploy", null, { team: 1, name: p0.name })); yes(t.order("gm.clearBoard")); assert.equal(pool().left, p0.left, "clearing the board releases it");
  const v = t.S.units.get(yes(t.order("deploy", null, { team: 1, name: p0.name })).id); t.destroyVehicle(v); assert.equal(pool().left, p0.left - 1); assert.equal(pool().waiting, 1);
  yes(t.order("gm.clearDead")); assert.equal(pool().left, p0.left - 1, "a wreck still respawns on its timer");
  yes(t.order("gm.layer", null, { layer: L, factions: true })); assert.equal(pool().left, p0.left); assert.equal(pool().waiting, 0);
  const keep = t.S.units.get(yes(t.order("deploy", null, { team: 1, name: p0.name })).id);
  yes(t.order("gm.layer", null, { layer: L, factions: true })); assert.equal(pool().left, p0.left - 1, "a vehicle kept on the board stays counted"); assert.ok(t.S.units.has(keep.id));
});

test("a new battle rebases round stamps: the dead can respawn and old smoke clears", () => {
  const t = table({ map: "gorodok" }); t.S.roster.p1 = { team: 1, pc: null };
  const me = t.pc(1, "rifle", 1000, 1000, { owner: "p1" }); t.W.set("turn", { round: 9 }); t.killSoldier(me, "x");
  t.addSmoke({ x: 500, y: 500 }, 15, 3, 0); t.W.patch(me, { acted: t.roundPhase() });
  yes(t.order("gm.layer", null, { layer: "Gorodok_RAAS_v1" })); assert.equal(t.S.turn.round, 1);
  assert.equal(me.deadRound, 1); assert.equal(me.acted, null); const smoke = [...t.S.units.values()].find(u => u.mtype === "smoke"); assert.equal(smoke.until, 4);
  no(t.order("respawn", me, {}, P("p1", 1)), /Respawn opens in round 3/); t.W.set("turn", { round: 3 }); yes(t.order("respawn", me, {}, P("p1", 1)));
});

test("downed crew leave their seat: the vehicle can't move or fire on them", () => {
  const t = table(); t.phase(1);
  const v = t.veh(1, "light", 1000, 1000); const d = t.npc(1, "rifle", 1000, 1000), g = t.npc(1, "rifle", 1000, 1000);
  t.W.patch(d, { in: v.id, seat: "driver" }); t.W.patch(g, { in: v.id, seat: "gunner" }); t.W.patch(v, { seats: { driver: d.id, gunner: g.id } });
  t.applyDamage(null, d, "20d6"); assert.ok(d.status !== "active"); assert.equal(v.seats.driver, null); assert.ok(d.status === "dead" || v.pax.includes(d.id));
  no(t.order("move", v, { x: 1040, y: 1000 }), /needs a driver/);
  t.W.patch(g, { hp: 1, bleeding: true }); t.W.set("turn", { phase: 5 }); t.ORD.cleanup(); assert.equal(g.status, "downed"); assert.equal(v.seats.gunner, null);
  t.phase(2); const foe = t.npc(2, "rifle", 1100, 1000); no(t.order("attack", v, { target: foe.id }), /needs a gunner/);
});
