// Confirmed defects, fourth batch: fog and hidden-unit leaks (flag counts, area effects, overwatch, cursors), the ammo bag,
// medkits across battles, mode switches and the roster, stale vis docs, v2 pool vehicles, flat terrain under fog.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { table } = require("./_load");

const P = (uid, team, admin = false) => ({ uid, admin, ai: false, host: false, team });
const yes = r => { assert.equal(r.ok, true, r.msg); return r; };
const text = log => log.map(e => [e.text, e.detail, e.notes].join(" ")).join("\n");

test("flag capture: hidden units don't count, and a contested flag gives no head count", () => {
  const t = table(); const z = { n: "F", x: 500, y: 500, r: 50, own: 0, v: 0 }, lines = [];
  t.npc(2, "rifle", 500, 500, { patch: { secret: true } }); assert.equal(t.stepFlag(z, lines), 0); assert.equal(z.v, 0); assert.equal(lines.length, 0);
  t.npc(1, "rifle", 505, 500); t.npc(2, "rifle", 495, 500); t.stepFlag(z, lines); assert.deepEqual(lines, ["F: contested"]);
});

test("an ammo bag restocks ammo, grenades and bandages, not another bag, medkits, mines or C4", () => {
  const t = table(); t.S.game.freeMove = true;
  const a = t.npc(1, "rifle", 1000, 1000), b = t.npc(1, "rifle", 1003, 1000), med = t.npc(1, "medic", 1000, 1003), eng = t.npc(1, "eng", 1003, 1003), hat = t.npc(1, "hat", 1005, 1000);
  t.W.patch(hat, { ammo: { ...hat.ammo, hat: 0 } }); yes(t.order("resupply", a, { target: hat.id })); assert.equal(hat.ammo.hat, 3); assert.equal(a.ammo.ammobag, 0);
  t.W.patch(a, { ammo: { ...a.ammo, frag: 0 } }); yes(t.order("resupply", b, { target: a.id })); assert.equal(a.ammo.frag, 2); assert.equal(a.ammo.ammobag, 0, "a bag doesn't refill a bag");
  for (const [u, p] of [[med, { medkit: 1, bandage: 0 }], [eng, { atmine: 0, c4: 1, frag: 0 }]]) t.W.patch(u, { ammo: { ...u.ammo, ...p } });
  t.restock(med, { bag: true }); t.restock(eng, { bag: true });
  assert.equal(med.ammo.medkit, 1); assert.equal(med.ammo.bandage, 5); assert.equal(eng.ammo.atmine, 0); assert.equal(eng.ammo.c4, 1); assert.equal(eng.ammo.frag, 1);
});

test("a new battle gives back the medkit on soldiers treated in the last one", () => {
  const t = table(); t.S.game.freeMove = true; const med = t.npc(1, "medic", 1000, 1000), x = t.npc(1, "rifle", 1003, 1000);
  t.W.patch(x, { hp: 1 }); yes(t.order("medkit", med, { target: x.id }));
  yes(t.order("gm.layer", null, { layer: null })); t.S.game.freeMove = true; t.W.patch(x, { hp: 1 });
  yes(t.order("medkit", med, { target: x.id }));
});

test("area effects don't name victims the attacker's side can't see; their own side (or the GM) gets the line", () => {
  const t = table({ seed: 3 }); t.S.game.freeMove = true; t.S.game.fog = true;
  const ar = t.npc(1, "ar", 1000, 1000), foe = t.npc(2, "rifle", 1190, 1000, { name: "Unspotted", patch: { cover: "hard" } });
  assert.ok(!t.visibleUnits(1).some(u => u.id === foe.id), "out of spotting range");
  yes(t.order("suppress", ar, { x: 1190, y: 1000 }, P("p1", 1))); assert.ok(foe.supp > 0);
  assert.doesNotMatch(text(t.HOST._teamView(1).log), /Unspotted/); assert.match(text(t.HOST._teamView(1).log), /no enemies seen in that zone/);
  assert.match(text(t.HOST._teamView(2).log), /Under suppressive fire[^\n]*Unspotted/);
  const t2 = table({ seed: 3 }); t2.S.game.freeMove = true; const gr = t2.npc(1, "rifle", 1000, 1000), hid = t2.npc(2, "rifle", 1060, 1000, { name: "Ambusher", patch: { secret: true } });
  yes(t2.order("throw", gr, { x: 1060, y: 1000, item: "frag" }, P("p1", 1)));
  for (const n of [0, 1, 2]) assert.doesNotMatch(text(t2.HOST._teamView(n).log), /Ambusher/);
  assert.ok(t2.S.log.some(e => e.secret && /Ambusher/.test(e.detail)), "the GM still reads it");
});

test("overwatch fire from a hidden unit stays GM-only", () => {
  const t = table({ seed: 2 }); t.S.game.freeMove = true;
  const amb = t.npc(2, "rifle", 1050, 1000, { name: "Hidden ambusher", patch: { secret: true, overwatch: true } }), me = t.pc(1, "rifle", 1000, 1050, { name: "Mover" });
  const r = yes(t.order("move", me, { x: 1000, y: 1040 }, P("p1", 1))); assert.ok(r.extra.includes("overwatch"));
  assert.ok(t.S.log.filter(e => /Hidden ambusher/.test(e.text)).every(e => e.secret));
  for (const n of [0, 1, 2]) assert.doesNotMatch(text(t.HOST._teamView(n).log), /Hidden ambusher/); assert.equal(amb.overwatch, false);
});

test("a mode switch lets go of players on the side the AI takes over", () => {
  const t = table(); yes(t.order("gm.game", null, { patch: { mode: "pvp" } })); yes(t.order("join", null, { team: 2 }, P("p2", 0)));
  yes(t.order("gm.game", null, { patch: { mode: "ai" } })); assert.equal(t.S.roster.p2, null);
  t.phase(1); yes(t.order("join", null, { team: 1 }, P("p2", 0)));
  const t2 = table(); yes(t2.order("gm.game", null, { patch: { mode: "pvp" } })); t2.pc(2, "rifle", 1000, 1000, { owner: "p3" }); yes(t2.order("join", null, { team: 2 }, P("p3", 0)));
  yes(t2.order("gm.game", null, { patch: { mode: "ai" } })); assert.equal(t2.S.roster.p3.team, 2, "a player with a soldier on the AI's side keeps it");
});

test("vis docs: a removed player keeps getting a (team 0) view, and a vis doc from an earlier host session yields to pub", () => {
  const t = table(); const { HOST, NET, S } = t; HOST.seenUids = new Set(); S.roster.p1 = { team: 1, pc: null };
  assert.ok(HOST._visUids().includes("p1")); yes(t.order("gm.roster", null, { uid: "p1", team: 0 })); assert.ok(HOST._visUids().includes("p1"));
  const pu = { id: "pubU", kind: "marker", mtype: "obj", team: 0, map: S.game.map, x: 1, y: 1 }, vu = { ...pu, id: "visU" };
  NET._pub = { hs: "new", game: {}, turn: {}, units: [pu], log: [] }; NET._vis = { hs: "old", team: 1, units: [vu], log: [] };
  NET._applyView(); assert.deepEqual([...S.units.keys()], ["pubU"]);
  NET._vis.hs = "new"; NET._applyView(); assert.deepEqual([...S.units.keys()], ["visU"]);
});

test("under fog no screen sends cursors or pings to the room", () => {
  const t = table(); const { NET, S } = t; let emitted = 0, sent = null;
  NET.room = { emit: async () => { emitted++; }, presence: async p => { sent = p; } };
  try {
    S.game.fog = true; NET._pingAt = 0; assert.equal(NET.ping({ x: 1, y: 2 }), false); assert.equal(emitted, 0);
    NET._presAt = 0; NET._presT = null; NET.presence({ cur: [1, 2], map: S.game.map }); assert.equal(sent.cur, null);
    S.game.fog = false; NET._pingAt = 0; NET.ping({ x: 1, y: 2 }); assert.equal(emitted, 1);
    NET._presAt = 0; NET.presence({ cur: [3, 4], map: S.game.map }); assert.deepEqual(sent.cur, [3, 4]);
  } finally { NET.room = null; clearTimeout(NET._presT); NET._presT = null; }
});

test("v2 migration tags pool vehicles, so a recount keeps their slot", () => {
  const t = table(); const { S, HOST } = t; S.unitsData = require("../public/data/units.json");
  const name = t.unitData(1).v[0][0];
  HOST.fromV2({ map: S.game.map, teams: { 1: { used: { [name]: 1 } } } }, [{ id: "veh1", kind: "vehicle", vtype: "apc", team: 1, name, x: 1000, y: 1000, map: S.game.map, hp: 10, maxHp: 10 }]);
  const v = S.units.get("veh1"); assert.equal(v.pool, name); t.syncPool(1); assert.equal(S.teams[1].used[name], 1);
});

test("fog projections wait for real terrain heights, not just the map id a failed fetch leaves", () => {
  const t = table(); globalThis.DATA = { ensureMap: async () => true };
  try { t.TERRAIN.mapId = t.S.game.map; t.TERRAIN.h = null; assert.equal(t.HOST.terrainReady(), false); } finally { delete globalThis.DATA; }
});
