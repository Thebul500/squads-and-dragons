// Host / referee (60-host) against an in-memory db: order intake, feedback and acks, rate limits, projections, fog.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./_load");

// Minimal stand-in for window.claude db: docs by path, onSnapshot on docs and collections, lease always granted.
function fakeDb() {
  const docs = new Map(), subs = [], writes = [];
  const j = d => JSON.parse(JSON.stringify(d));
  const depth = p => p.split("/").length;
  const snap = p => ({ id: p.split("/").pop(), exists: docs.has(p), data: () => docs.has(p) ? j(docs.get(p)) : undefined });
  const kids = p => [...docs.keys()].filter(k => k.startsWith(p + "/") && depth(k) === depth(p) + 1);
  const csnap = p => { const d = kids(p).map(snap); return { docs: d, empty: !d.length }; };
  const fire = p => { for (const s of subs) if (s.p === p) queueMicrotask(() => s.cb(snap(p))); else if (s.coll && p.startsWith(s.p + "/") && depth(p) === depth(s.p) + 1) queueMicrotask(() => s.cb(csnap(s.p))); };
  const sub = (p, coll, cb) => { const s = { p, coll, cb }; subs.push(s); return () => { const i = subs.indexOf(s); if (i >= 0) subs.splice(i, 1); }; };
  const db = {
    docs, writes, subs,
    put(p, d) { docs.set(p, j(d)); fire(p); },
    doc: p => ({
      get: async () => snap(p),
      set: async d => { writes.push(p); db.put(p, d); },
      delete: async () => { docs.delete(p); },
      acquire: async () => ({ acquired: true }),
      onSnapshot: (cb) => { const un = sub(p, false, cb); if (docs.has(p)) queueMicrotask(() => cb(snap(p))); return un; },
    }),
    collection: p => { const c = {
      get: async () => csnap(p), limit: () => c, orderBy: () => c, doc: id => db.doc(p + "/" + id),
      onSnapshot: cb => { const un = sub(p, true, cb); queueMicrotask(() => cb(csnap(p))); return un; } }; return c; },
  };
  return db;
}
const tick = () => new Promise(r => setTimeout(r, 0));
async function flushNow(E) { while (E.HOST._flushP) await E.HOST._flushP; clearTimeout(E.HOST._schedT); E.HOST._schedT = null; E.HOST._lastW = 0; await E.HOST.flush(); }
async function host(db, uid = "gm", map = null) {
  const E = load({ seed: 3, map }); E.S.me = { id: uid, isDM: true }; E.NET.db = db; await E.HOST.start(); assert.equal(E.S.isHost, true); return E;
}
const playerOrders = (db, uid, q, seq = Math.max(...q.map(o => o.seq))) => db.put("orders/" + uid, { v: 3, seq, q, ts: Date.now() });
const o = (seq, type, params = {}, actor = null, ts = Date.now()) => ({ oid: "o" + seq, seq, type, actor, params, ts });

test("host start: fresh table, sink wired, documents written in order", async t => {
  const db = fakeDb(); const E = await host(db); t.after(() => E.HOST.stop());
  assert.equal(E.W.sink, E.HOST.sink); assert.equal(E.NET.status.isHost, true); assert.equal(E.S.game.map, "gorodok");
  await flushNow(E);
  for (const p of ["dm/units", "dm/log", "dm/state", "pub/view"]) assert.ok(db.docs.has(p), p);
  assert.ok(db.writes.indexOf("dm/state") < db.writes.indexOf("pub/view"), "dm/* before the public view");
  const pub = db.docs.get("pub/view"); assert.equal(pub.v, 3); assert.equal(pub.host, "gm"); assert.ok(pub.rev > 0); assert.equal(typeof pub.hs, "string");
  const n = db.writes.length; await flushNow(E); assert.equal(db.writes.length, n, "nothing changed, nothing written");
  E.HOST.stop(); assert.equal(E.S.isHost, false); assert.equal(E.W.sink, null); assert.equal(E.HOST._tickT, null);
});

test("player orders: applied once in seq order, feedback and ack in vis/<uid>", async t => {
  const db = fakeDb(); const E = await host(db); t.after(() => E.HOST.stop());
  playerOrders(db, "p1", [o(6, "roll", { expr: "d6" }), o(5, "join", { team: 1 })]); await tick();
  assert.equal(E.S.roster.p1.team, 1); assert.equal(E.HOST.cursors["p:p1"], 6);
  assert.deepEqual(E.HOST.fb.p1.map(f => [f.oid, f.ok]), [["o6", true], ["o5", true]]);
  assert.equal(E.S.log[0].by, "p1"); assert.equal(E.S.log[0].oid, "o6");
  const logN = E.S.log.length; playerOrders(db, "p1", [o(5, "join", { team: 1 }), o(6, "roll", { expr: "d6" })]); await tick();
  assert.equal(E.S.log.length, logN, "already-acked orders aren't replayed");
  playerOrders(db, "p1", [o(7, "gm.narrate", { text: "I am the GM now" }), o(8, "cover", { level: "hard" }, "ghost"), o(9, "roll", { expr: "d6" }, null, Date.now() - 200000)]); await tick();
  const fb = Object.fromEntries(E.HOST.fb.p1.map(f => [f.oid, f]));
  assert.deepEqual([fb.o7.ok, fb.o7.msg], [false, "Only the GM can do that."]);
  assert.match(fb.o8.msg, /isn't there any more/); assert.match(fb.o9.msg, /expired/);
  await flushNow(E);
  const vis = db.docs.get("vis/p1"); assert.equal(vis.team, 1); assert.equal(vis.ack.p, 9); assert.equal(vis.fb[0].oid, "o9"); assert.ok(vis.fb.length <= 10);
  assert.ok(db.docs.get("dm/state").cursors["p:p1"] === 9);
});

test("rate limit: 30 orders per uid per 10 s, then 'Slow down'", async t => {
  const db = fakeDb(); const E = await host(db); t.after(() => E.HOST.stop());
  let seq = 100; const batch = n => Array.from({ length: n }, () => o(++seq, "roll", { expr: "d4" }));
  for (const n of [20, 15]) { playerOrders(db, "p2", batch(n)); await tick(); }
  const slow = E.HOST.fb.p2.filter(f => /Slow down/.test(f.msg)).length; assert.equal(slow, 5);
  assert.equal(E.HOST.cursors["p:p2"], 135, "refused orders are still acknowledged");
  assert.equal(E.HOST.allow("p3"), true);
});

test("admin orders come in through dm/gm/orders with an admin ctx; admins get no projection", async t => {
  const db = fakeDb(); const E = await host(db); t.after(() => E.HOST.stop());
  db.put("dm/gm/orders/gm2", { v: 3, seq: 3, q: [o(3, "gm.narrate", { text: "Dawn breaks" })] }); await tick();
  assert.equal(E.S.log[0].text, "Dawn breaks"); assert.equal(E.HOST.cursors["g:gm2"], 3); assert.ok(E.HOST.adminUids.has("gm2"));
  await flushNow(E); const vis = db.docs.get("vis/gm2"); assert.deepEqual(vis.units, []); assert.equal(vis.ack.g, 3); assert.equal(vis.fb[0].ok, true);
});

test("projections: own team whole, spotted enemies redacted, unspotted hidden, public view and log under fog", () => {
  const E = load({ seed: 2 }); const { S, W, HOST, npcSoldier, makeVehicle } = E;
  S.roster = { p1: { team: 1 }, p2: { team: 2 } };
  const me = W.add(npcSoldier(1, "rifle", "rnf", 1, "B", 1000, 1000)), seen = W.add(npcSoldier(2, "rifle", "rnf", 1, "B", 1100, 1000)), hid = W.add(npcSoldier(2, "rifle", "rnf", 1, "B", 3000, 3000));
  const sec = W.add({ ...npcSoldier(1, "rifle", "rnf", 1, "B", 1000, 1000), secret: true }); const obj = W.add({ id: "obj1", kind: "marker", mtype: "obj", team: 0, map: S.game.map, x: 5, y: 5 });
  W.log({ kind: "attack", team: 2, text: "team 2 business" }); W.log({ kind: "attack", team: 2, tt: 1, text: "team 2 shoots at team 1" }); W.log({ kind: "system", text: "everyone" });
  W.ledger(1, "tickets", -7, "x");
  const ids = d => d.units.map(u => u.id).sort();
  // fog off: everyone sees everything that isn't secret; enemies redacted
  let v = HOST.project(1, "p1"); assert.deepEqual(ids(v), [me.id, seen.id, hid.id, obj.id].sort());
  const red = v.units.find(u => u.id === seen.id); assert.equal(red.hp, undefined); assert.equal(red.ammo, undefined); assert.equal(red.role, "rifle");
  assert.ok(Object.keys(red).every(k => HOST.KEEP.includes(k))); assert.equal(v.units.find(u => u.id === me.id).hp, me.hp);
  assert.equal(v.log.length, 3);
  S.game.fog = true; HOST._pc = null;
  v = HOST.project(1, "p1"); assert.deepEqual(ids(v), [me.id, seen.id, obj.id].sort()); assert.deepEqual(v.log.map(e => e.text), ["everyone", "team 2 shoots at team 1"]);
  const v2 = HOST.project(2, "p2"); assert.ok(ids(v2).includes(me.id) && ids(v2).includes(hid.id)); assert.equal(v2.log.length, 3);
  const pub = HOST.projectPublic(); assert.deepEqual(pub.units.map(u => u.id), [obj.id]); assert.deepEqual(pub.log.map(e => e.text), ["everyone"]);
  assert.equal(pub.teams[1].start.tickets, E.res(1, "tickets")); assert.equal(pub.teams[1].base.tickets, 250);
  assert.ok(!ids(HOST.project(0, "watcher")).includes(sec.id));
  // Destruction cache spots stay secret under fog
  S.obj = { type: "Destruction", phases: [[{ x: 1, y: 2, poly: [[0, 0]] }]] }; assert.deepEqual(HOST.projectPublic().obj.phases, [[{ poly: [[0, 0]] }]]);
  S.game.fog = false; assert.equal(HOST.projectPublic().obj.phases[0][0].x, 1);
});

test("ledger fold keeps every team's resources; prune drops old wrecks", () => {
  const E = load(); const { S, W, HOST, res, makeVehicle } = E;
  for (let i = 0; i < 900; i++) W.ledger(1 + (i % 2), i % 3 ? "tickets" : "supply", -1, "x");
  const before = [1, 2].map(n => [res(n, "tickets"), res(n, "supply"), res(n, "cp")]);
  HOST.fold(); assert.ok(S.ledger.length < 600); assert.deepEqual([1, 2].map(n => [res(n, "tickets"), res(n, "supply"), res(n, "cp")]), before);
  assert.ok(S.ledger.some(e => /^fold-/.test(e.id)));
  S.turn.round = 10; const w = W.add({ ...makeVehicle(1, "apc", { x: 0, y: 0 }), status: "dead" }); HOST._wreckSeen[w.id] = 2;
  const fresh = W.add({ ...makeVehicle(1, "apc", { x: 0, y: 0 }), status: "dead" }); HOST._wreckSeen[fresh.id] = 9;
  assert.equal(HOST.prune(), 1); assert.ok(!S.units.has(w.id)); assert.ok(S.units.has(fresh.id));
});

test("end to end: a player's NET.submit reaches the host and resolves from its vis feedback", async t => {
  const db = fakeDb(); const H = await host(db); t.after(() => H.HOST.stop());
  const P = load({ seed: 9 }); P.S.me = { id: "p1", isDM: false }; P.NET.db = db; P.NET.status.online = true; P.NET._subscribe();
  t.after(() => { P.NET._unsub.forEach(f => f()); for (const w of P.NET._wait.values()) clearTimeout(w.t); clearTimeout(P.NET._viewT); });
  const r = await P.NET.submit({ type: "join", params: { team: 1 } });
  assert.equal(r.ok, true, r.msg); assert.match(r.msg, /You're on Team 1/); assert.equal(H.S.roster.p1.team, 1);
  const bad = await P.NET.submit({ type: "gm.narrate", params: { text: "x" } }); assert.deepEqual([bad.ok, bad.msg], [false, "Only the GM can do that."]);
  await new Promise(res => setTimeout(res, 80));
  assert.equal(P.S.roster.p1.team, 1, "the client rebuilt S from pub/view"); assert.equal(P.NET.myTeam(), 1);
  assert.ok(P.NET._ack >= 2); assert.equal(P.NET._q.length, 0);
  assert.equal(db.docs.get("orders/p1").q.length >= 1, true);
});

test("host's own orders apply at once; a solo table saves and restores", async () => {
  const E = load({ seed: 4 }); const store = {};
  globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
  try {
    E.LAYERS.gorodok = require("../public/data/layers/gorodok.json"); E.S.unitsData = require("../public/data/units.json");
    E.NET.startLocal(); E.HOST.stop(); clearInterval(E.HOST._tickT); E.HOST._tickT = null;
    assert.equal(E.S.local, true); assert.equal(E.S.obj.type, "RAAS"); assert.equal(E.S.game.fog, true);
    const pc = [...E.S.units.values()].find(u => u.kind === "pc"); assert.equal(pc.owner, "local"); assert.equal(E.S.roster.local.pc, pc.id);
    const r = await E.NET.submit({ type: "roll", params: { expr: "2d6" } }); assert.equal(r.ok, true); assert.match(r.msg, /^2d6: \d+$/);
    assert.ok(store["sd3:solo"]); const n = E.S.units.size;
    const F = load(); assert.equal(F.HOST.loadLocal(), true); assert.equal(F.S.units.size, n); assert.equal(F.S.obj.type, "RAAS");
  } finally { delete globalThis.localStorage; clearTimeout(E.HOST._schedT); clearTimeout(E.HOST._laterT); }
});

test("a host whose lease may have lapsed applies no orders and writes nothing until it renews", async t => {
  const db = fakeDb(); const E = await host(db); E.HOST._electT = setInterval(() => {}, 1e6);
  t.after(() => { E.HOST.stop(); clearInterval(E.HOST._electT); E.HOST._electT = null; });
  await flushNow(E); E.HOST._granted = Date.now() - 26000; // renewed 26 s ago: the 30 s lease may lapse before the next write lands
  playerOrders(db, "p1", [o(5, "roll", { expr: "d6" })]); await tick();
  assert.equal(E.HOST.cursors["p:p1"], undefined); const n = db.writes.length;
  E.HOST.markAll(); await E.HOST.flush(); assert.equal(await E.HOST._put("pub/view", { x: 1 }), false); assert.equal(db.writes.length, n);
  assert.equal((await E.NET.submit({ type: "roll", params: { expr: "d4" } })).ok, false);
  E.HOST._granted = Date.now(); E.HOST._resume(); assert.equal(E.HOST.cursors["p:p1"], 5, "caught up after renewing");
  await flushNow(E); assert.ok(db.writes.length > n);
});

test("units and state commit as a pair: after a failed state write the next host re-applies the order once", async t => {
  const db = fakeDb(); const E = await host(db); t.after(() => E.HOST.stop()); await flushNow(E);
  const doc0 = db.doc; db.doc = p => { const d = doc0(p); return p === "dm/state" ? { ...d, set: async () => { throw { code: "unavailable" }; } } : d; };
  const spawn = [o(3, "gm.spawn", { what: "npc", team: 1, x: 500, y: 500, name: "Once" })];
  db.put("dm/gm/orders/gm2", { v: 3, seq: 3, q: spawn }); await tick();
  await flushNow(E); assert.equal(db.docs.get("dm/state").uslot, 0, "dm/state still names the old slot");
  assert.ok(Object.values(db.docs.get("dm/units2").units).some(u => u.name === "Once"), "the new units went to the spare slot");
  E.HOST.stop(); db.doc = doc0;
  const F = await host(db, "gm3"); t.after(() => F.HOST.stop()); await tick();
  assert.equal([...F.S.units.values()].filter(u => u.name === "Once").length, 1, "re-applied from the consistent pair, not doubled");
  await flushNow(F); const st = db.docs.get("dm/state"), named = db.docs.get(st.uslot ? "dm/units2" : "dm/units");
  assert.equal(st.wid, named.wid, "dm/state names the slot written with it"); assert.equal(Object.values(named.units).filter(u => u.name === "Once").length, 1);
});

test("two screens of one player keep each other's pending orders; an order the host never saw isn't reported applied", async t => {
  const db = fakeDb();
  const mk = () => { const P = load({ seed: 9 }); P.S.me = { id: "p1", isDM: false }; P.NET.db = db; P.NET.status.online = true; P.NET._subscribe(); return P; };
  const A = mk(), B = mk(); t.after(() => { for (const P of [A, B]) { P.NET._unsub.forEach(f => f()); for (const w of P.NET._wait.values()) clearTimeout(w.t); clearTimeout(P.NET._viewT); } });
  await tick();
  const pa = A.NET.submit({ type: "roll", params: { expr: "d4" } }); await tick(); await tick();
  const pb = B.NET.submit({ type: "roll", params: { expr: "d6" } }); await tick(); await tick();
  const q = db.docs.get("orders/p1").q; assert.equal(q.length, 2, "B's write kept A's order"); assert.ok(q[0].seq < q[1].seq);
  const vis = { ack: { p: q[1].seq }, fb: [], done: [[q[1].oid, 1]] }; // the host only ever saw B's order
  A.NET._takeFb(vis); const ra = await pa; assert.equal(ra.ok, false); assert.match(ra.msg, /never reached the host/);
  B.NET._takeFb(vis); assert.equal((await pb).ok, true);
});

test("cursors and pings carry the sender's side; under fog only your own side's show, never the GM's", () => {
  const E = load(); const { S, NET } = E; const sent = [];
  NET.room = { presence: async p => { sent.push(p); }, emit: async (k, p) => { sent.push(p); } };
  S.me = { id: "p1", isDM: false }; S.roster = { p1: { team: 1 } };
  NET.presence({ cur: [1, 2], map: S.game.map }); NET.ping({ x: 5, y: 6 }); clearTimeout(NET._presT);
  assert.deepEqual(sent.map(p => [p.team, p.gm]), [[1, false], [1, false]]);
  assert.equal(NET.hidePeer({ team: 2 }), false, "no fog, nothing hidden"); S.game.fog = true;
  assert.equal(NET.hidePeer({ team: 2 }), true); assert.equal(NET.hidePeer({ team: 1 }), false); assert.equal(NET.hidePeer({ team: 1, gm: true }), true);
  S.me = { id: "gm", isDM: true }; assert.equal(NET.hidePeer({ team: 2 }), false, "the GM sees everyone");
});

test("order age is measured on the host's clock: a player whose clock is minutes slow can still play", async t => {
  const db = fakeDb(); const E = await host(db); t.after(() => E.HOST.stop());
  const slow = Date.now() - 180000; db.put("orders/p9", { v: 3, seq: 4, q: [o(4, "join", { team: 1 }, null, slow)], ts: slow }); await tick();
  assert.equal(E.HOST.fb.p9[0].ok, true, E.HOST.fb.p9[0].msg); assert.equal(E.S.roster.p9.team, 1);
  const later = Date.now() - 180000; db.put("orders/p9", { v: 3, seq: 5, q: [o(5, "roll", { expr: "d6" }, null, later - 30000)], ts: later }); await tick();
  assert.match(E.HOST.fb.p9[0].msg, /expired/, "30 s old on the player's own clock");
});

test("an order the host held past the client's timeout is refused, not applied late; a timeout reads as unknown", async t => {
  const db = fakeDb(); const E = await host(db); E.HOST._electT = setInterval(() => {}, 1e6);
  t.after(() => { E.HOST.stop(); clearInterval(E.HOST._electT); E.HOST._electT = null; });
  E.HOST._granted = Date.now() - 26000; playerOrders(db, "p1", [o(5, "join", { team: 1 })]); await tick();
  assert.equal(E.HOST.cursors["p:p1"], undefined, "held while the lease may have lapsed");
  E.HOST._skew["p:p1"] -= 9000; // nine seconds pass before the lease is renewed
  E.HOST._granted = Date.now(); E.HOST._resume(); assert.equal(E.HOST.cursors["p:p1"], 5); assert.equal(E.S.roster.p1, undefined);
  assert.match(E.HOST.fb.p1[0].msg, /expired/);
  const P = load(); P.S.me = { id: "p1", isDM: false }; P.NET.db = { doc: () => ({ set: async () => {} }) }; P.NET.TIMEOUT = 5;
  const r = await P.NET.submit({ type: "roll", params: { expr: "d4" } }); assert.equal(r.unknown, true); assert.match(r.msg, /may still go through/);
});

test("a hidden host tab renews its lease from orders snapshots, not only from its throttled timer", async t => {
  const db = fakeDb(); const E = await host(db); let renewed = 0; E.HOST._renew = () => { renewed++; };
  t.after(() => { E.HOST.stop(); E.HOST._renew = null; });
  E.HOST._granted = Date.now(); playerOrders(db, "p1", [o(5, "roll", { expr: "d6" })]); await tick(); assert.equal(renewed, 0, "fresh lease: nothing to do");
  E.HOST._granted = Date.now() - 20000; playerOrders(db, "p1", [o(6, "roll", { expr: "d6" })]); await tick(); assert.ok(renewed >= 1);
});

test("a new live table opens on a RAAS game; an old v2 board without flags is replaced by one; a v3 table is left alone", async t => {
  const check = E => { assert.equal(E.S.obj.type, "RAAS"); assert.ok(E.S.obj.chain.length >= 3); assert.equal(E.S.game.map, "gorodok"); assert.equal(E.S.game.mode, "ai");
    for (const n of [1, 2]) assert.ok([...E.S.units.values()].some(u => u.team === n && u.kind !== "marker"), "team " + n + " has a squad");
    assert.ok(E.S.roster.gm?.pc, "the owner leads Team 1's squad"); assert.equal(E.S.teams[2].ctl, "ai"); };
  const a = fakeDb(); const A = await host(a, "gm", "gorodok"); t.after(() => A.HOST.stop()); check(A);
  await flushNow(A); assert.equal(a.docs.get("dm/state").obj.type, "RAAS");
  const b = fakeDb(); b.put("game/state", { map: "goosebay", mission: "Advance and Secure", round: 2, tickets: 30, briefing: "HOLD THE RIDGE" });
  const B = await host(b, "gm", "gorodok"); t.after(() => B.HOST.stop()); check(B); assert.ok(!/RIDGE/.test(B.S.game.briefing), "the old v2 briefing is gone");
  A.HOST.stop(); const C = await host(a, "gm", "gorodok"); t.after(() => C.HOST.stop());
  assert.equal(C.S.obj.layer, A.S.obj.layer); assert.equal(C.S.units.size, A.S.units.size, "a restart keeps the running game");
});
