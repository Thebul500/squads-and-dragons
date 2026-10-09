// Confirmed defects, fifth batch: overwatch at hidden movers, FOB ranges to unseen FOBs, team secrets in pub/view,
// GM-ruled cache kills in Destruction, the new-game wizard's layer load.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { table } = require("./_load");

const P = (uid, team, admin = false) => ({ uid, admin, ai: false, host: false, team });
const yes = r => { assert.equal(r.ok, true, r.msg); return r; };
const no = (r, re) => { assert.equal(r.ok, false); if (re) assert.match(r.msg, re); return r; };
const text = log => log.map(e => [e.text, e.detail, e.notes].join(" ")).join("\n");

test("a player's overwatch doesn't fire at (or name) a GM-hidden mover", () => {
  const t = table({ seed: 2 }); t.S.game.freeMove = true;
  const ow = t.npc(1, "rifle", 1050, 1000, { name: "Watcher", patch: { overwatch: true } }), hid = t.npc(2, "rifle", 1000, 1050, { name: "MEI 1-SL", patch: { secret: true } });
  const r = yes(t.order("move", hid, { x: 1000, y: 1040 })); assert.ok(!(r.extra || []).includes("overwatch")); assert.equal(ow.overwatch, true);
  for (const n of [0, 1, 2]) assert.doesNotMatch(text(t.HOST._teamView(n).log), /MEI 1-SL/);
  const me = t.npc(2, "rifle", 1000, 1050, { name: "Seen" }); yes(t.order("move", me, { x: 1000, y: 1040 })); assert.equal(ow.overwatch, false, "a visible mover still draws fire");
});

test("a FOB refusal never ranges a FOB the builder's side can't see", () => {
  const t = table({ seed: 7, map: "gorodok" }); const { S } = t;
  const L = t.LAYERS.gorodok.find(l => l.mode === "RAAS"); yes(t.order("gm.layer", null, { layer: L.id })); const m = t.mainOf(1), ex = t.curMapMeta(S.game.map).excl;
  t.phase(2); S.game.fog = true;
  const far = { x: m.x + (2000 - m.x) * 0.8, y: m.y + (2000 - m.y) * 0.8 }, truck = t.veh(1, "truck", far.x, far.y, { autoCrew: true, cargo: 10 });
  const eng = t.npc(1, "eng", far.x + 5, far.y), enemy = t.marker("fob", 2, far.x, far.y + ex - 20, { supply: 5 }), gm = t.marker("fob", 1, far.x, far.y - ex + 20, { secret: true });
  assert.ok(!t.visibleUnits(1).some(u => u.id === enemy.id || u.id === gm.id));
  yes(t.order("build", eng, { kind: "fob", x: far.x + 10, y: far.y }, P("p1", 1)));
  const t2 = table({ seed: 7, map: "gorodok" }); yes(t2.order("gm.layer", null, { layer: L.id })); t2.phase(2);
  t2.veh(1, "truck", far.x, far.y, { autoCrew: true, cargo: 10 }); const e2 = t2.npc(1, "eng", far.x + 5, far.y); t2.marker("fob", 2, far.x, far.y + ex - 20, { supply: 5 });
  no(t2.order("build", e2, { kind: "fob", x: far.x + 10, y: far.y }, P("p1", 1)), /Too close to another FOB/); // without fog it's in plain sight
});

test("under fog pub/view drops each side's recon, pool and wrecks; the own vis doc carries them back", () => {
  const t = table(); const { S, HOST, NET } = t; HOST.adminUids = new Set();
  S.teams[2] = { ...S.teams[2], recon: [{ x: 1, y: 2, r: 300, until: 9 }], used: { MBT: 1 }, wrecks: [{ name: "MBT", at: 5, id: "w" }] };
  assert.deepEqual(HOST.projectPublic().teams[2].recon, S.teams[2].recon, "no fog: nothing to hide");
  S.game.fog = true; const pub = HOST.projectPublic();
  for (const n of [1, 2]) for (const k of ["recon", "used", "wrecks"]) assert.ok(!(k in pub.teams[n]), `${k} of team ${n}`);
  const v1 = HOST.project(1, "p1"), v2 = HOST.project(2, "p2"); assert.deepEqual(v2.own.recon, S.teams[2].recon); assert.ok(!JSON.stringify(v1).includes("\"until\":9"));
  NET._pub = { ...JSON.parse(JSON.stringify(pub)), hs: "h" }; NET._vis = { ...JSON.parse(JSON.stringify(v2)), hs: "h" }; NET._applyView();
  assert.deepEqual(S.teams[2].used, { MBT: 1 }); assert.equal(S.teams[1].recon, undefined);
});

test("Destruction: a cache the GM marks destroyed or removes still clears its phase", () => {
  const t = table({ map: "gorodok" }); const L = t.LAYERS.gorodok.find(l => l.mode === "Destruction"); yes(t.order("gm.layer", null, { layer: L.id })); const O = () => t.S.obj;
  const live = ph => [...t.S.units.values()].filter(u => u.kind === "cache" && u.phase === ph && u.status !== "dead");
  for (const c of live(0)) yes(t.order("gm.patch", c, { patch: { status: "dead" } })); assert.equal(O().phase, 1); assert.ok(live(1).length);
  if (O().phases.length > 2) { for (const c of live(1)) yes(t.order("gm.remove", c)); assert.equal(O().phase, 2); }
  let n = 0; while (!O().done && n++ < 10) for (const c of live(O().phase)) yes(t.order("gm.remove", c));
  assert.equal(O().done, O().attacker);
});

test("the new-game wizard loads the layer before reading it (a trailing comment can't swallow it)", () => {
  const src = fs.readFileSync(path.join(__dirname, "../src/js/80-ui.js"), "utf8"); const line = src.split("\n").find(l => /async drawWiz\(\)/.test(l));
  assert.match(line.split("//")[0], /const L=await this\.layerData\(w\.map\); if\(this\.wiz!==w\) return;/);
});
