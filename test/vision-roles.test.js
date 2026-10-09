// Fog of war (45-vision) and squad role limits (roleBlock in 55-orders).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { table } = require("./_load");

const ids = list => new Set(list.map(u => u.id));

test("spotRange: AWR, cover, downed, vehicles, air, caches", () => {
  const t = table(); const { spotRange, statBonus } = t;
  const v = t.npc(1, "rifle"); const base = 150 + 25 * statBonus(v, "AWR"); const e = t.npc(2, "rifle");
  assert.equal(spotRange(v, e), base);
  t.W.patch(e, { cover: "light" }); assert.equal(spotRange(v, e), base * 0.8);
  t.W.patch(e, { cover: "hard" }); assert.equal(spotRange(v, e), base * 0.6);
  t.W.patch(e, { cover: "none", status: "downed" }); assert.equal(spotRange(v, e), base * 0.5);
  assert.equal(spotRange(v, t.veh(2, "apc")), base * 2); assert.equal(spotRange(v, t.veh(2, "heli")), base * 3);
  assert.equal(spotRange(v, { kind: "cache" }), 60);
  assert.equal(spotRange(t.veh(1, "heli"), e), 400 * 0.5); assert.equal(spotRange(t.veh(1, "mbt"), t.npc(2)), 175 * 1.2); assert.equal(spotRange(t.veh(1, "apc"), t.npc(2)), 175 * 0.8);
});

test("spottedBy: range and line of sight, fire reveals, loud fire reveals further, recon, passengers via their vehicle", () => {
  const t = table(); const { spottedBy, S } = t; S.game.fog = true;
  const me = t.npc(1, "rifle", 1000, 1000); const near = t.npc(2, "rifle", 1100, 1000), far = t.npc(2, "rifle", 1600, 1000), dead = t.npc(2, "rifle", 1050, 1000, { patch: { status: "dead" } });
  let s = spottedBy(1); assert.ok(s.has(near.id)); assert.ok(!s.has(far.id)); assert.ok(!s.has(dead.id)); assert.ok(!s.has(me.id));
  t.addSmoke({ x: 1050, y: 1000 }, 15, 3, 0); assert.ok(!spottedBy(1).has(near.id), "smoke hides");
  t.W.patch(near, { firedRound: S.turn.round }); assert.ok(spottedBy(1).has(near.id), "firing within 300 m reveals through smoke");
  t.W.patch(far, { firedRound: S.turn.round }); assert.ok(!spottedBy(1).has(far.id));
  t.W.patch(far, { loudRound: S.turn.round }); assert.ok(spottedBy(1).has(far.id), "loud weapons reveal to 800 m");
  t.W.patch(far, { firedRound: 0, loudRound: 0 }); S.teams[1].recon = [{ x: 1600, y: 1000, r: 300, until: S.turn.round }]; assert.ok(spottedBy(1).has(far.id));
  S.teams[1].recon[0].until = S.turn.round - 1; assert.ok(!spottedBy(1).has(far.id), "expired recon");
  // a downed viewer and an empty vehicle see nothing
  t.W.patch(me, { status: "downed" }); const empty = t.veh(1, "apc", 1500, 1000); assert.equal(spottedBy(1).has(far.id), false);
  t.W.patch(empty, { autoCrew: true }); assert.ok(spottedBy(1).has(far.id), "crewed vehicles spot");
  // enemy mines show only once spotted
  const mine = t.marker("mine", 2, 1010, 1000, { spotted: {} }); assert.ok(!spottedBy(1).has(mine.id)); t.W.patch(mine, { spotted: { 1: true } }); assert.ok(spottedBy(1).has(mine.id));
});

test("visibleUnits: fog off, fog on, team 0 (public), admin, secret units and passengers", () => {
  const t = table(); const { visibleUnits, S } = t;
  const mine = t.npc(1, "rifle", 1000, 1000), near = t.npc(2, "rifle", 1100, 1000), far = t.npc(2, "rifle", 3000, 3000);
  const secret = t.npc(2, "rifle", 1050, 1000, { patch: { secret: true } }), obj = t.marker("obj", 0, 2000, 2000), smoke = t.marker("smoke", 0, 3500, 3500, { r: 15, until: 9 });
  const myMine = t.marker("mine", 1, 900, 900, { spotted: {} }), theirMine = t.marker("mine", 2, 1200, 1000, { spotted: {} });
  const apc = t.veh(2, "tech", 1150, 1000, { autoCrew: true }); const pax = t.npc(2, "rifle", 1150, 1000); t.W.patch(pax, { in: apc.id }); t.W.patch(apc, { pax: [pax.id] });
  const btr = t.veh(2, "apc", 1160, 1000, { autoCrew: true }); const inside = t.npc(2, "hat", 1160, 1000); t.W.patch(inside, { in: btr.id }); t.W.patch(btr, { pax: [inside.id] });
  const all = [...S.units.values()];
  assert.equal(visibleUnits(1, { admin: true }).length, all.length);
  // fog off: everything but secret units and enemy mines
  let v = ids(visibleUnits(1)); assert.ok(v.has(far.id) && v.has(near.id) && v.has(myMine.id) && v.has(obj.id)); assert.ok(!v.has(secret.id) && !v.has(theirMine.id));
  v = ids(visibleUnits(0)); assert.ok(v.has(far.id)); assert.ok(!v.has(myMine.id) && !v.has(theirMine.id));
  t.W.patch(theirMine, { spotted: { 1: true } }); assert.ok(ids(visibleUnits(1)).has(theirMine.id)); t.W.patch(theirMine, { spotted: {} });
  // fog on
  S.game.fog = true; v = ids(visibleUnits(1));
  assert.ok(v.has(mine.id) && v.has(myMine.id) && v.has(obj.id) && v.has(smoke.id)); assert.ok(v.has(near.id) && v.has(apc.id) && v.has(pax.id), "riders of a spotted open vehicle");
  assert.ok(v.has(btr.id) && !v.has(inside.id), "no one sees into a closed hull");
  assert.ok(!v.has(far.id) && !v.has(secret.id) && !v.has(theirMine.id));
  v = ids(visibleUnits(0)); assert.deepEqual([...v].sort(), [obj.id, smoke.id].sort(), "public view under fog: neutral units and smoke only");
  t.W.patch(mine, { status: "dead" }); assert.ok(!ids(visibleUnits(1)).has(near.id), "dead units don't spot");
});

test("roleBlock: fireteam size and kits, per-squad limits, HAT+, fire support cap, squad and team caps, PLA", () => {
  const t = table({ map: "gorodok" }); const { roleBlock, S } = t;
  const add = (role, ft, sq = 1, team = 1) => t.npc(team, role, 0, 0, { sq, ft });
  assert.equal(roleBlock(1, 1, "Z", "rifle"), "Pick a fireteam"); assert.equal(roleBlock(1, 1, "B", "chef"), "Pick a kit");
  assert.equal(roleBlock(1, 1, "SL", "sl"), null); assert.equal(roleBlock(1, 1, "SL", "rifle"), "Not a Squad Leader kit");
  add("sl", "SL"); assert.equal(roleBlock(1, 1, "SL", "sl"), "Squad Leader is full");
  assert.equal(roleBlock(1, 1, "B", "medic"), "Not a Bravo · Anti-Tank kit");
  add("medic", "C"); add("medic", "C"); assert.equal(roleBlock(1, 1, "C", "medic"), "Limit 2 per squad");
  assert.equal(roleBlock(1, 2, "C", "medic"), null, "limits are per squad");
  S.unitsData = { X: { f: "USA", c: [], v: [] }, Y: { f: "USA", c: ["HAT+"], v: [] } }; S.teams[1].u = "X";
  add("hat", "B"); assert.equal(roleBlock(1, 1, "B", "hat"), "Limit 1 per squad");
  S.teams[1].u = "Y"; assert.equal(roleBlock(1, 1, "B", "hat"), null, "HAT+ allows a second HAT");
  add("lat", "B"); add("gren", "B"); add("marks", "C"); assert.equal(roleBlock(1, 1, "C", "gren"), "Fire Support limit (3) reached");
  add("rifle", "B"); assert.equal(roleBlock(1, 1, "B", "rifle"), "Bravo · Anti-Tank is full");
  add("rifle", "C"); assert.equal(roleBlock(1, 1, "X", "crew"), "Squad is full (9)");
  assert.equal(roleBlock(1, 1, "X", "crew", [...S.units.values()][0].id), null, "exceptId frees its own slot");
  // PLA squads may put any non-SL, non-crew kit in Bravo or Charlie
  const p = table(); p.S.teams[1].f = "PLA"; assert.equal(p.roleBlock(1, 1, "B", "medic"), null); assert.equal(p.roleBlock(1, 1, "B", "pilot"), "Not a Bravo · Anti-Tank kit");
  // team cap 50
  const big = table(); for (let sq = 1; sq <= 6; sq++) for (const [ft, r] of [["SL", "sl"], ["B", "rifle"], ["B", "rifle"], ["B", "rifle"], ["B", "rifle"], ["C", "rifle"], ["C", "rifle"], ["C", "rifle"], ["C", "rifle"]]) if (big.teamSoldiers(1).length < 50) big.npc(1, r, 0, 0, { sq, ft });
  assert.equal(big.teamSoldiers(1).length, 50); assert.equal(big.roleBlock(1, 7, "SL", "sl"), "Team is at 50");
  assert.equal(big.spawnSquad(1, "rnf", { x: 0, y: 0 }).ok, false);
});
