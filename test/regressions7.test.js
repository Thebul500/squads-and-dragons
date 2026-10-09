// Confirmed defects, seventh batch: an AT mine beside a parked vehicle, a GM un-kill's bleed-out clock, a failed v2 read during
// migration, hidden units leaking through Cleanup (rally overrun, NPC respawn, regroup and front counts), the AI sweeping
// destroyed Destruction polygons, and a solo table ticking before its map has loaded.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { table } = require("./_load");

const yes = r => { assert.equal(r.ok, true, r.msg); return r; };
const no = (r, re) => { assert.equal(r.ok, false); if (re) assert.match(r.msg, re); return r; };

test("a vehicle parked beside an AT mine drives away from it: no blast, no pin", () => {
  const t = table(); t.S.game.freeMove = true;
  const mbt = t.veh(1, "mbt", 1000, 1000, { autoCrew: true }), mine = t.marker("mine", 2, 1005, 1000, { spotted: {} }), hp = mbt.hp;
  const r = yes(t.order("move", mbt, { x: 800, y: 1000 }));
  assert.ok(!r.extra.includes("mine")); assert.equal(mbt.x, 800); assert.equal(mbt.hp, hp); assert.ok(t.S.units.has(mine.id));
  const eng = t.npc(2, "eng", 790, 1000);
  no(t.placeMine(eng, { x: 795, y: 1000 }), /C4/);
});

test("GM Edit bringing a dead soldier back gives a fresh 3-round bleed-out clock", () => {
  const t = table(); const s = t.npc(1, "rifle", 1000, 1000);
  yes(t.order("gm.patch", s, { patch: { status: "dead" } })); assert.equal(s.bleedLeft, 0);
  yes(t.order("gm.patch", s, { patch: { status: "active" } })); assert.equal(s.bleedLeft, 3);
  t.applyDamage(null, s, `${s.hp}d1`); assert.equal(s.status, "downed"); assert.equal(s.bleed, 3);
  const d = t.npc(1, "rifle", 1000, 1000); yes(t.order("gm.patch", d, { patch: { status: "dead" } }));
  yes(t.order("gm.patch", d, { patch: { status: "downed" } })); assert.equal(d.bleed, 3);
});

test("a failed v2 collection read aborts the migration instead of saving an empty board", async () => {
  const t = table(); const { HOST, NET, S } = t;
  const col = (p, fail) => ({ get: async () => { if (fail) throw { code: "resource_exhausted" }; return { docs: [] }; }, orderBy: () => ({ limit: () => col(p, fail) }) });
  NET.db = { doc: p => ({ get: async () => ({ exists: true, data: () => ({ map: S.game.map }) }) }), collection: p => col(p, p === t.PATHS.v2.tokens) };
  try {
    const before = S.units.size; await assert.rejects(HOST.migrateV2()); assert.ok(!S.obj.migrated && !S.migrated); assert.equal(S.units.size, before);
    NET.db.collection = p => col(p, p === t.PATHS.v2.rolls); assert.equal(await HOST.migrateV2(), true, "old rolls are only history");
  } finally { NET.db = null; }
});

test("Cleanup: a GM-hidden squad doesn't overrun the players' rally", () => {
  const t = table(); const r = t.marker("rally", 1, 1000, 1000, { sq: 1, name: "Rally 1" });
  t.npc(2, "rifle", 1020, 1000, { patch: { secret: true } });
  const lines = t.ORD.cleanup(); assert.ok(t.S.units.has(r.id)); assert.ok(!lines.some(l => /overrun/.test(l)));
});

test("Cleanup: a hidden NPC's respawn is GM-only", () => {
  const t = table(); const { S } = t; S.game.npcRespawn = true; S.teams[2].ctl = "gm"; t.marker("rally", 2, 2000, 1000, { sq: 1, name: "Rally 2" });
  const u = t.npc(2, "rifle", 1500, 1000, { patch: { secret: true, status: "dead", hp: 0, deadRound: 1 } }); S.turn.round = 3;
  const top = S.log[0]?.id; const lines = t.ORD.cleanup(); assert.equal(u.status, "active");
  const fresh = []; for (const e of S.log) { if (e.id === top) break; fresh.push(e); }
  const rs = fresh.find(e => /respawns at/.test(e.text)); assert.ok(rs && rs.secret, "the respawn line is secret");
  assert.ok(lines.priv.filter(x => /respawn/.test(x.text)).every(x => x.secret));
});

test("regroup and front lines carry no unit counts", () => {
  const t = table({ map: "gorodok", seed: 5 }); const { S } = t; const L = t.LAYERS.gorodok.find(l => l.mode === "Destruction"); yes(t.order("gm.layer", null, { layer: L.id }));
  for (const n of [1, 2]) yes(t.order("gm.spawn", null, { what: "squad", team: n, x: 500, y: 500 }));
  yes(t.order("gm.front")); assert.doesNotMatch(S.log[0].notes, /\d/);
  for (const c of [...S.units.values()].filter(u => u.kind === "cache" && u.phase === 0)) t.applyDamage(null, c, "10d10", { w: { cls: "explosive" } });
  const rg = t.ORD.cleanup().pub.find(l => /regroup/.test(l)); assert.ok(rg); assert.doesNotMatch(rg, /\d+ \/ \d+|units/);
});

test("Destruction search: the AI attacker skips a polygon whose caches are all destroyed", () => {
  const t = table({ map: "gorodok", seed: 3 }); const { S } = t; const L = t.LAYERS.gorodok.find(l => l.mode === "Destruction"); yes(t.order("gm.layer", null, { layer: L.id }));
  S.game.fog = true; const O = S.obj, ph = O.phases[0], k0 = JSON.stringify(ph[0].poly);
  assert.ok(ph.some(c => JSON.stringify(c.poly) !== k0), "two polygons in phase 1");
  for (const c of [...S.units.values()].filter(u => u.kind === "cache" && u.phase === 0)) if (ph.some(p => JSON.stringify(p.poly) === k0 && t.dist(p, c) <= 2)) t.W.patch(c, { status: "dead", hp: 0 });
  const p0 = ph.find(c => JSON.stringify(c.poly) === k0); yes(t.order("gm.spawn", null, { what: "squad", team: O.attacker, x: p0.x, y: p0.y }));
  S.teams[O.attacker].ctl = "ai"; for (let n = 0; n <= 5; n++) { t.phase(n); if (t.phaseKind() === "move" && t.phaseTeam() === O.attacker) break; }
  t.AI.run(O.attacker); const g = Object.values(t.AI.mem[O.attacker].goals);
  assert.ok(g.length && g.every(k => !k.startsWith("p0-0")), g.join());
});

test("a solo table doesn't run the AI or auto-advance until its map has loaded", () => {
  const t = table(); const { S, HOST } = t; S.teams[1].ctl = S.teams[2].ctl = "ai"; S.isHost = true; S.local = true; HOST._rpAt = 0; HOST._aiErrAt = 0;
  globalThis.DATA = { ensureMap: async () => true }; const rp = t.roundPhase(); HOST._rp = rp;
  try {
    t.TERRAIN.mapId = "elsewhere"; HOST.tick(); assert.equal(t.roundPhase(), rp);
    t.TERRAIN.mapId = S.game.map; t.LAYERS[S.game.map] = []; HOST._rpAt = 0; HOST.tick(); assert.notEqual(t.roundPhase(), rp);
  } finally { delete globalThis.DATA; clearTimeout(HOST._laterT); HOST._laterT = null; clearTimeout(HOST._schedT); HOST._schedT = null; S.isHost = false; S.local = false; }
});
