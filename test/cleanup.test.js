// ORD.cleanup() steps (contract §8.2), in order, and the phase order that runs it.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { table } = require("./_load");

test("1-2 bleeding and bleed-out: lose 1 HP a round, go down at 0, die when the clock runs out", () => {
  const t = table(); const { S, res } = t; S.turn.round = 4;
  const a = t.npc(1, "rifle", 0, 0, { patch: { hp: 3, bleeding: true } }), b = t.npc(1, "rifle", 0, 0, { patch: { hp: 1, bleeding: true } });
  const c = t.npc(1, "rifle", 0, 0, { patch: { hp: 0, status: "downed", bleed: 2, bleedLeft: 2 } }), d = t.npc(1, "rifle", 0, 0, { patch: { hp: 0, status: "downed", bleed: 1, bleedLeft: 1 } });
  const e = t.npc(1, "rifle", 0, 0, { patch: { hp: 0, status: "downed", bleed: 1, bleedLeft: 1, stabilized: true } });
  const away = t.npc(1, "rifle", 0, 0, { patch: { hp: 3, bleeding: true, map: "narva" } });
  const t0 = res(1, "tickets"); const lines = t.ORD.cleanup();
  assert.equal(a.hp, 2); assert.equal(a.status, "active");
  assert.equal(b.status, "downed"); assert.equal(b.bleed, 3); assert.equal(b.bleeding, false, "the clock doesn't tick the round you go down");
  assert.equal(c.bleed, 1); assert.equal(c.bleedLeft, 1); assert.equal(c.status, "downed");
  assert.equal(d.status, "dead"); assert.equal(d.deadRound, 4); assert.equal(e.status, "downed"); assert.equal(e.bleed, 1);
  assert.equal(away.hp, 3, "other maps are left alone"); assert.equal(res(1, "tickets"), t0 - 1);
  assert.ok(lines.some(l => /bleeds out and goes down/.test(l)) && lines.some(l => /bled out$/.test(l)));
  t.ORD.cleanup(); assert.equal(c.status, "dead"); assert.equal(b.bleed, 2);
});

test("3 vehicle fire burns everyone aboard a CRITICAL vehicle; the dead are unseated", () => {
  const t = table({ seed: 4 });
  const v = t.veh(1, "apc", 500, 500); t.W.patch(v, { hp: 5 }); assert.equal(t.vstate(v), "CRITICAL");
  const crew = t.npc(1, "crew", 500, 500, { tier: "elite" }), gone = t.npc(1, "rifle", 500, 500, { patch: { status: "dead" } });
  t.W.patch(crew, { in: v.id, seat: "driver" }); t.W.patch(gone, { in: v.id, seat: "gunner" }); t.W.patch(v, { seats: { driver: crew.id, gunner: gone.id }, pax: ["missing"] });
  const lines = t.ORD.cleanup();
  assert.ok(crew.hp < 18 && crew.hp >= 14); assert.ok(lines.some(l => /is burning/.test(l)));
  assert.equal(gone.in, null); assert.deepEqual(v.seats, { driver: crew.id, gunner: null }); assert.deepEqual(v.pax, []);
  const ok = t.veh(1, "apc", 600, 600); const c2 = t.npc(1, "crew", 600, 600); t.W.patch(c2, { in: ok.id }); t.ORD.cleanup(); assert.equal(c2.hp, c2.maxHp);
});

test("4 suppression decays by suppDecay and Command Aura uses reset", () => {
  const t = table(); t.S.game.suppDecay = 2;
  const a = t.npc(1, "rifle", 0, 0, { patch: { supp: 5 } }), b = t.npc(2, "rifle", 0, 0, { patch: { supp: 1 } }), sl = t.npc(1, "sl", 0, 0, { patch: { auraUsed: ["x"] } });
  t.ORD.cleanup(); assert.equal(a.supp, 3); assert.equal(b.supp, 0); assert.deepEqual(sl.auraUsed, []);
  t.S.game.suppDecay = 0; t.ORD.cleanup(); assert.equal(a.supp, 3);
});

test("5 smoke and recon expire", () => {
  const t = table(); const { S } = t; S.turn.round = 5;
  t.addSmoke({ x: 100, y: 100 }, 15, 1, 0); t.addSmoke({ x: 300, y: 300 }, 15, 3, 0); // until 6 and 8
  S.teams[1].recon = [{ x: 0, y: 0, r: 300, until: 5 }, { x: 0, y: 0, r: 300, until: 6 }];
  const lines = t.ORD.cleanup();
  const smokes = [...S.units.values()].filter(u => u.mtype === "smoke"); assert.equal(smokes.length, 1); assert.equal(smokes[0].until, 8);
  assert.ok(lines.includes("1 smoke cloud clears")); assert.deepEqual(S.teams[1].recon.map(r => r.until), [6]);
  assert.equal(t.lineOfSight({ x: 50, y: 100 }, { x: 150, y: 100 }).clear, true);
  assert.equal(t.lineOfSight({ x: 250, y: 300 }, { x: 350, y: 300 }).clear, false);
});

test("6 rally points with an enemy within 50 m are overrun; HABs only report contested", () => {
  const t = table();
  const r1 = t.marker("rally", 1, 1000, 1000, { sq: 1 }), r2 = t.marker("rally", 1, 2000, 2000, { sq: 2 }), hab = t.marker("hab", 1, 1010, 1000);
  t.npc(2, "rifle", 1040, 1000); t.npc(2, "rifle", 2030, 2000, { patch: { status: "downed" } });
  const lines = t.ORD.cleanup();
  assert.ok(!t.S.units.has(r1.id)); assert.ok(t.S.units.has(r2.id), "a downed enemy doesn't overrun"); assert.ok(t.S.units.has(hab.id));
  assert.ok(lines.some(l => /is overrun/.test(l)) && lines.some(l => /contested: no spawns there/.test(l)));
});

test("7 wrecks return to the vehicle pool when their timer is up", () => {
  const t = table(); const { S } = t; S.turn.round = 6;
  S.teams[1].used = { BTR: 2 }; S.teams[1].wrecks = [{ name: "BTR", at: 6 }, { name: "BTR", at: 9 }];
  const lines = t.ORD.cleanup();
  assert.deepEqual(S.teams[1].used, { BTR: 1 }); assert.deepEqual(S.teams[1].wrecks, [{ name: "BTR", at: 9 }]); assert.ok(lines.some(l => /BTR is back in the pool/.test(l)));
});

test("8 dead NPCs of AI/GM teams respawn two rounds later at a rally, HAB or main, for a ticket", () => {
  const t = table(); const { S, res } = t; S.turn.round = 5; S.game.npcRespawn = true;
  const hab = t.marker("hab", 2, 3000, 3000), rally = t.marker("rally", 2, 2500, 2500, { sq: 1 });
  const ready = t.npc(2, "rifle", 0, 0, { sq: 1, patch: { status: "dead", deadRound: 3, hp: 0 } }), early = t.npc(2, "rifle", 0, 0, { patch: { status: "dead", deadRound: 4 } });
  const mine = t.npc(1, "rifle", 0, 0, { patch: { status: "dead", deadRound: 1 } }); const pc = t.pc(2, "rifle", 0, 0); t.killSoldier(pc); pc.deadRound = 1;
  const t2 = res(2, "tickets"); t.ORD.cleanup();
  assert.equal(ready.status, "active"); assert.equal(ready.hp, ready.maxHp); assert.ok(t.dist(ready, rally) < 12, "the squad's rally first");
  assert.equal(early.status, "dead"); assert.equal(mine.status, "dead", "player teams respawn their NPCs themselves"); assert.equal(pc.status, "dead", "PCs respawn by order");
  assert.equal(res(2, "tickets"), t2 - 1); // only ready respawned
  S.turn.round = 6; t.W.del(rally); t.ORD.cleanup(); assert.equal(early.status, "active"); assert.ok(t.dist(early, hab) < 12);
  S.game.npcRespawn = false; t.killSoldier(early); S.turn.round = 20; t.ORD.cleanup(); assert.equal(early.status, "dead");
  S.game.npcRespawn = true; t.W.ledger(2, "tickets", -res(2, "tickets"), "x"); t.ORD.cleanup(); assert.equal(early.status, "dead", "no tickets, no respawn");
});

test("9-10 objectives step, then the phase order starts the next round", () => {
  const t = table({ map: "gorodok" }); const L = t.LAYERS.gorodok.find(l => l.mode === "AAS");
  assert.ok(t.order("gm.layer", null, { layer: L.id }).ok); const f = t.S.obj.chain[1];
  for (let i = 0; i < 2; i++) t.npc(1, "rifle", f.x, f.y);
  t.W.set("turn", { phase: 5 }); const r = t.order("phase", null, { from: t.roundPhase() });
  assert.ok(r.ok, r.msg); assert.deepEqual([t.S.turn.round, t.S.turn.phase], [2, 0]); assert.equal(t.S.obj.v[1], 50);
  const e = t.S.log[0]; assert.equal(e.text, "Round 2 begins"); assert.match(e.detail, /capping 50%/);
  assert.equal(t.W.stack.at(-1).label, "Next phase"); t.order("gm.undo"); assert.deepEqual([t.S.turn.round, t.S.turn.phase, t.S.obj.v[1]], [1, 5, 0], "cleanup undoes as one group");
});
