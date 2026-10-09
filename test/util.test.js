// Dice, grid references and geometry helpers (10-util).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./_load");

test("die() stays in 1..n and hits every face", () => {
  const E = load({ upTo: "10", seed: 3 }); const seen = new Set();
  for (let i = 0; i < 3000; i++) { const v = E.die(6); assert.ok(Number.isInteger(v) && v >= 1 && v <= 6); seen.add(v); }
  assert.equal(seen.size, 6);
});

test("seedRng makes rolls repeatable", () => {
  const a = load({ upTo: "10", seed: 42 }), b = load({ upTo: "10", seed: 42 }), c = load({ upTo: "10", seed: 43 });
  const roll = E => Array.from({ length: 20 }, () => E.die(20)).join();
  const ra = roll(a); assert.equal(ra, roll(b)); assert.notEqual(ra, roll(c));
});

test("rollExpr: count, faces, bonus, crit doubling, penalty and the floor of 1", () => {
  const E = load({ upTo: "10", seed: 5 });
  for (let i = 0; i < 200; i++) {
    const r = E.rollExpr("2d6+3"); assert.equal(r.faces.length, 2); assert.equal(r.total, r.faces[0] + r.faces[1] + 3);
    assert.ok(r.faces.every(f => f >= 1 && f <= 6)); assert.match(r.text, /^2d6\+3 \[\d,\d\]$/);
  }
  const c = E.rollExpr("1d8", true); assert.equal(c.faces.length, 2); assert.match(c.text, /^2d8 /);
  const d = E.rollExpr("d4"); assert.equal(d.faces.length, 1);
  for (let i = 0; i < 100; i++) { const p = E.rollExpr("1d4", false, 10); assert.equal(p.total, 1); } // never below 1
  const m = E.rollExpr("1d10-1"); assert.equal(m.total, Math.max(1, m.faces[0] - 1));
  assert.deepEqual(E.rollExpr("banana"), { total: 0, faces: [], text: "banana" });
  assert.equal(E.rollExpr(" 3 d 6 ").faces.length, 3);
});

test("avgDice", () => {
  const E = load({ upTo: "10" });
  assert.equal(E.avgDice("1d8"), 4.5); assert.equal(E.avgDice("2d6+1"), 8); assert.equal(E.avgDice("d20"), 10.5); assert.equal(E.avgDice(null), 0);
});

test("d20 with advantage takes the higher face, disadvantage the lower, both cancel", () => {
  const E = load({ upTo: "10", seed: 9 });
  for (let i = 0; i < 300; i++) {
    const a = E.d20(true, false); assert.equal(a.mode, "adv"); assert.equal(a.faces.length, 2); assert.equal(a.value, Math.max(...a.faces));
    const d = E.d20(false, true); assert.equal(d.mode, "dis"); assert.equal(d.value, Math.min(...d.faces));
    const n = E.d20(true, true); assert.equal(n.mode, ""); assert.equal(n.faces.length, 1); assert.equal(n.value, n.faces[0]);
  }
  // advantage really shifts the mean
  let sa = 0, sd = 0; for (let i = 0; i < 4000; i++) { sa += E.d20(true).value; sd += E.d20(false, true).value; }
  assert.ok(sa / 4000 > 13 && sa / 4000 < 14.4, `adv mean ${sa / 4000}`); assert.ok(sd / 4000 > 6.6 && sd / 4000 < 8, `dis mean ${sd / 4000}`);
});

test("stat modifier", () => {
  const E = load({ upTo: "10" });
  assert.deepEqual([8, 9, 10, 11, 12, 13, 14].map(E.mod), [-1, -1, 0, 0, 1, 1, 2]);
  assert.equal(E.mod(undefined), 0); assert.equal(E.sgn(2), "+2"); assert.equal(E.sgn(-1), "-1"); assert.equal(E.sgn(0), "+0");
});

test("gridRef: Squad 300 m squares with a numpad keypad (7 top-left, 3 bottom-right)", () => {
  const E = load({ upTo: "10" });
  assert.equal(E.gridRef(0, 0), "A1-7");
  assert.equal(E.gridRef(150, 150), "A1-5");
  assert.equal(E.gridRef(299, 299), "A1-3");
  assert.equal(E.gridRef(0, 299), "A1-1");
  assert.equal(E.gridRef(299, 0), "A1-9");
  assert.equal(E.gridRef(300, 0), "B1-7");
  assert.equal(E.gridRef(0, 300), "A2-7");
  assert.equal(E.gridRef(2550, 1250), "I5-8");
  assert.equal(E.gridRef(-1, 5), "—"); assert.equal(E.gridRef(NaN, 5), "—");
});

test("bearing (0 = north = map up), angDiff and dist", () => {
  const E = load({ upTo: "10" }); const o = { x: 100, y: 100 };
  assert.equal(E.bearing(o, { x: 100, y: 0 }), 0); assert.equal(E.bearing(o, { x: 200, y: 100 }), 90);
  assert.equal(E.bearing(o, { x: 100, y: 200 }), 180); assert.equal(E.bearing(o, { x: 0, y: 100 }), 270);
  assert.equal(E.angDiff(350, 10), 20); assert.equal(E.angDiff(0, 180), 180); assert.equal(E.angDiff(90, 450), 0);
  assert.equal(E.dist({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
});

test("pointInPoly", () => {
  const E = load({ upTo: "10" }); const sq = [[0, 0], [10, 0], [10, 10], [0, 10]];
  assert.ok(E.pointInPoly({ x: 5, y: 5 }, sq)); assert.ok(!E.pointInPoly({ x: 15, y: 5 }, sq)); assert.ok(!E.pointInPoly({ x: -1, y: -1 }, sq));
  const L = [[0, 0], [10, 0], [10, 4], [4, 4], [4, 10], [0, 10]];
  assert.ok(E.pointInPoly({ x: 2, y: 8 }, L)); assert.ok(!E.pointInPoly({ x: 8, y: 8 }, L));
});

test("factions fall back through legacy keys", () => {
  const E = load({ upTo: "10" });
  assert.equal(E.fac("RGF"), "RGF"); assert.equal(E.fac("ru"), "RGF"); assert.equal(E.fac("nope"), "USA");
  assert.equal(E.arch("MEI"), "ins"); assert.equal(E.arch("IMF"), "mil"); assert.equal(E.curMapMeta("narva").w, 2800);
});
