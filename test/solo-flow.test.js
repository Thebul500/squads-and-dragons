// Solo / GM flow: empty Orders and Cleanup phases advance on their own; leaving the page doesn't undo a cleared solo save.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./_load");

function solo(seed = 5) {
  const E = load({ seed }); const store = {};
  globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
  E.LAYERS.gorodok = require("../public/data/layers/gorodok.json"); E.S.unitsData = require("../public/data/units.json");
  E.NET.startLocal(); clearInterval(E.HOST._tickT); E.HOST._tickT = null;
  const done = () => { delete globalThis.localStorage; clearTimeout(E.HOST._schedT); clearTimeout(E.HOST._laterT); E.HOST._laterT = null; };
  const later = () => { E.HOST._rpAt = Date.now() - E.HOST.AUTO_DELAY - 1; clearTimeout(E.HOST._laterT); E.HOST._laterT = null; E.HOST.tick(); };
  return { E, S: E.S, store, done, later };
}

test("solo vs AI: Orders and Cleanup advance by themselves after a short pause; player phases wait", () => {
  const { E, S, done, later } = solo();
  try {
    assert.equal(S.teams[2].ctl, "ai"); assert.deepEqual([S.turn.round, S.turn.phase], [1, 0]);
    E.HOST._rpAt = Date.now(); E.HOST.tick(); assert.equal(S.turn.phase, 0, "the Orders phase shows for AUTO_DELAY first");
    later(); assert.equal(S.turn.phase, 1, "Orders → Team 1 Movement");
    later(); assert.equal(S.turn.phase, 1, "the player's own phase never advances by itself");
    S.turn.phase = 5; E.HOST._rp = E.roundPhase(); later(); assert.deepEqual([S.turn.round, S.turn.phase], [2, 0], "Cleanup ran");
    assert.ok(S.log.some(e => e.actor === "Cleanup" && /Round 2 begins/.test(e.text)));
    later(); assert.deepEqual([S.turn.round, S.turn.phase], [2, 1], "round 2: Team 2 (the AI) moves first");
  } finally { done(); }
});

test("auto-advance: the GM dial, a GM hold, free movement and PvP keep the phase manual", () => {
  const { E, S, done, later } = solo(6);
  const gm = (patch) => E.ORD.apply({ type: "gm.game", params: { patch } }, E.HOST.ctx());
  try {
    assert.equal(S.game.autoPhase, true);
    assert.equal(gm({ autoPhase: false }).ok, true); later(); assert.equal(S.turn.phase, 0);
    assert.equal(gm({ autoPhase: true }).ok, true);
    S.turn.hold = E.roundPhase(); later(); assert.equal(S.turn.phase, 0, "held after a GM undo"); delete S.turn.hold;
    S.game.freeMove = true; later(); assert.equal(S.turn.phase, 0); S.game.freeMove = false;
    S.teams[2].ctl = "players"; later(); assert.equal(S.turn.phase, 0, "PvP: squad leaders talk in Orders");
    S.teams[2].ctl = "gm"; later(); assert.equal(S.turn.phase, 1, "Squad vs GM advances unless the GM turns it off");
  } finally { done(); }
});

test("leaving the page doesn't write back a solo save the player cleared", () => {
  const { E, store, done } = solo(7);
  try {
    assert.ok(store["sd3:solo"]); delete store["sd3:solo"];
    E.HOST.unload(); assert.equal(store["sd3:solo"], undefined, "nothing was waiting: the cleared save stays cleared");
    E.HOST.mark("units"); assert.ok(E.HOST._schedT); E.HOST.unload(); assert.ok(store["sd3:solo"], "a change still waiting is saved");
    const F = load(); assert.equal(F.HOST.loadLocal(), true);
    delete store["sd3:solo"]; const G = load(); assert.equal(G.HOST.loadLocal(), false, "a reload after clearing starts fresh");
  } finally { done(); }
});
