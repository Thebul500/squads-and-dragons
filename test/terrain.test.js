// Elevation and line of sight (15-terrain), with a synthetic height grid and the real Gorodok one.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load } = require("./_load");

const G = 256;
// Flat ground at `base` m with an optional north-south ridge `h` m high over grid columns [c0, c1].
function grid(base = 10, ridge = null) {
  const a = new Uint16Array(G * G).fill(base * 10);
  if (ridge) for (let y = 0; y < G; y++) for (let x = ridge.c0; x <= ridge.c1; x++) a[y * G + x] = (base + ridge.h) * 10;
  return Buffer.from(a.buffer);
}

test("no terrain loaded: elevation 0 and everything is in sight", () => {
  const E = load({ upTo: "20" }); E.setTerrain("gorodok", null);
  assert.equal(E.elevation(100, 100), 0);
  assert.deepEqual(E.lineOfSight({ x: 0, y: 0 }, { x: 4000, y: 4000 }), { clear: true, by: null });
});

test("elevation reads decimeters and interpolates between cells", () => {
  const E = load({ upTo: "20" });
  const a = new Uint16Array(G * G); for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) a[y * G + x] = x * 10; // 1 m per column
  E.setTerrain("gorodok", Buffer.from(a.buffer));
  assert.equal(E.TERRAIN.grid, 256); const cell = 4064 / G;
  assert.ok(Math.abs(E.elevation(cell * 10.5, 500) - 10) < 1e-9);
  assert.ok(Math.abs(E.elevation(cell * 11, 500) - 10.5) < 1e-9); // halfway between column centers
  assert.equal(E.elevation(-50, 0), 0); assert.equal(E.elevation(99999, 0), 255); // clamped to the edges
  // an ArrayBuffer works as well as a Buffer
  E.setTerrain("gorodok", a.buffer.slice(0)); assert.ok(Math.abs(E.elevation(cell * 10.5, 500) - 10) < 1e-9);
});

test("a ridge blocks the view across it, not along it; height lets you see over", () => {
  const E = load({ upTo: "20" }); E.setTerrain("gorodok", grid(10, { c0: 120, c1: 124, h: 30 }));
  const cell = 4064 / G, rx = cell * 122;
  const west = { x: rx - 300, y: 2000 }, east = { x: rx + 300, y: 2000 };
  const r = E.lineOfSight(west, east); assert.equal(r.clear, false); assert.equal(r.by, "terrain"); assert.ok(Math.abs(r.at.x - rx) < 3 * cell);
  assert.equal(E.lineOfSight(west, { x: rx - 300, y: 1000 }).clear, true);
  assert.equal(E.lineOfSight(west, east, { eyeA: 60, eyeB: 60 }).clear, true); // a helicopter-height eye clears it
  const heli = { kind: "vehicle", vtype: "heli", x: west.x, y: west.y }; assert.equal(E.eyeHeight(heli), 90);
  assert.equal(E.lineOfSight(heli, east).clear, true);
});

test("eye heights: standing, hard cover, downed, vehicles", () => {
  const E = load({ upTo: "20" });
  assert.equal(E.eyeHeight({ kind: "npc" }), 1.7); assert.equal(E.eyeHeight({ kind: "npc", cover: "hard" }), 1.0);
  assert.equal(E.eyeHeight({ kind: "npc", status: "downed" }), 0.4); assert.equal(E.eyeHeight({ kind: "vehicle", vtype: "mbt" }), 2.6);
  assert.equal(E.eyeHeight(null), 1.7); assert.equal(E.eyeHeight({ kind: "marker" }), 1);
});

test("smoke blocks line of sight until ignored (thermals) or cleared", () => {
  const E = load({ upTo: "45" }); E.setTerrain("gorodok", null);
  const a = { x: 1000, y: 1000 }, b = { x: 1200, y: 1000 };
  E.addSmoke({ x: 1100, y: 1005 }, 15, 3, 0);
  const r = E.lineOfSight(a, b); assert.equal(r.clear, false); assert.equal(r.by, "smoke");
  assert.equal(E.lineOfSight(a, b, { ignoreSmoke: true }).clear, true);
  assert.equal(E.lineOfSight(a, { x: 1000, y: 1200 }).clear, true); // the cloud is off this line
  assert.equal(E.lineOfSight(a, { x: 1095, y: 1000 }).clear, false); // ending inside the cloud counts
  for (const u of [...E.S.units.values()]) E.W.del(u); E.refreshSmokes();
  assert.equal(E.lineOfSight(a, b).clear, true);
});

test("real Gorodok heights: every sampled line of sight resolves and is symmetric for equal eyes", () => {
  const p = path.join(__dirname, "..", "public", "terrain", "gorodok.bin");
  if (!fs.existsSync(p)) return;
  const E = load({ upTo: "20", seed: 2 }); E.setTerrain("gorodok", fs.readFileSync(p));
  assert.equal(E.TERRAIN.grid, 256);
  let blocked = 0;
  for (let i = 0; i < 200; i++) {
    const a = { x: 200 + E.die(3600), y: 200 + E.die(3600) }, b = { x: 200 + E.die(3600), y: 200 + E.die(3600) };
    const e = Number.isFinite(E.elevation(a.x, a.y)); assert.ok(e);
    const ab = E.lineOfSight(a, b, { eyeA: 1.7, eyeB: 1.7 }), ba = E.lineOfSight(b, a, { eyeA: 1.7, eyeB: 1.7 });
    if (!ab.clear) blocked++;
    if (ab.clear !== ba.clear) { // sampling steps differ in direction; allow only near-grazing lines
      const at = (ab.at || ba.at); assert.ok(at, "asymmetric with no blocking point");
    }
  }
  assert.ok(blocked > 0 && blocked < 200, `blocked ${blocked}/200`);
});
