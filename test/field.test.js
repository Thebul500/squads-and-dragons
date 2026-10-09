// Vehicles, seats, logistics, building, demolition and the vehicle pool (35-field) through orders.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { table } = require("./_load");

const yes = r => { assert.equal(r.ok, true, r.msg); return r; };
const no = (r, re) => { assert.equal(r.ok, false, `expected a refusal (${r.msg})`); assert.match(r.msg, re); };

test("seats: crew-only armor, pilots fly, capacity, boarding budget, disembark", () => {
  const t = table(); t.phase(1); const O = (ty, u, p) => t.order(ty, u, p);
  const ifv = t.veh(1, "ifv", 1000, 1000), heli = t.veh(1, "heli", 1000, 1000), truck = t.veh(1, "truck", 1000, 1000);
  const rif = t.npc(1, "rifle", 1005, 1000), crew = t.npc(1, "crew", 1005, 1000), plt = t.npc(1, "pilot", 1005, 1000);
  no(O("embark", rif, { vehicle: ifv.id, seat: "driver" }), /Only a Crewman can drive/);
  no(O("embark", rif, { vehicle: heli.id, seat: "driver" }), /Only a Pilot can fly/);
  no(O("embark", rif, { vehicle: truck.id, seat: "gunner" }), /has no gunner seat/);
  yes(O("embark", crew, { vehicle: ifv.id, seat: "driver" })); assert.equal(crew.in, ifv.id); assert.equal(ifv.seats.driver, crew.id);
  no(O("embark", t.npc(1, "crew", 1005, 1000), { vehicle: ifv.id, seat: "driver" }), /seat is taken/);
  yes(O("embark", plt, { vehicle: heli.id, seat: "driver" }));
  for (let i = 0; i < 6; i++) yes(O("embark", t.npc(1, "rifle", 1000, 1000), { vehicle: ifv.id, seat: "pax" }));
  no(O("embark", rif, { vehicle: ifv.id, seat: "pax" }), /IFV is full/);
  const far = t.npc(1, "rifle", 1100, 1000); no(O("embark", far, { vehicle: truck.id, seat: "pax" }), /within 1 zone/);
  const tired = t.npc(1, "rifle", 1040, 1000); yes(O("move", tired, { x: 1005, y: 1000 })); no(O("embark", tired, { vehicle: truck.id, seat: "pax" }), /half your movement/);
  no(t.embark(t.npc(2, "rifle", 1000, 1000), truck, "pax"), /not your team's/);
  // the vehicle carries its passengers
  yes(O("move", ifv, { x: 1050, y: 1000 })); assert.equal(crew.x, 1050); assert.equal(ifv.heading, 90);
  yes(O("disembark", crew, {})); assert.equal(crew.in, null); assert.equal(ifv.seats.driver, null); assert.ok(t.dist(crew, ifv) <= 11);
  no(O("move", ifv, { x: 1060, y: 1000 }), /needs a driver/);
  yes(O("seat", plt, { seat: "gunner" })); assert.equal(heli.seats.gunner, plt.id); assert.equal(heli.seats.driver, null);
  t.phase(3); no(O("disembark", plt, {}), /Movement/);
});

test("vehicle speed and evasive driving", () => {
  const t = table(); t.phase(1);
  const lt = t.veh(1, "light", 1000, 1000, { autoCrew: true }); const r = yes(t.order("move", lt, { x: 1200, y: 1000 }));
  assert.equal(lt.x, 1090); assert.match(r.msg, /90 m limit/); assert.equal(lt.evasiveRound, t.S.turn.round);
  const foe = t.npc(2, "rifle", 1150, 1000); t.phase(4); t.attack(foe, lt); assert.match(t.S.log[0].notes, /evasive driving: disadvantage/);
});

test("IFV fires both weapons at two targets; Bound Fire gives a set-up MG two attacks", () => {
  const t = table({ seed: 5 }); t.phase(2);
  const ifv = t.veh(1, "ifv", 1000, 1000, { autoCrew: true }); const a = t.npc(2, "rifle", 1100, 1000, { tier: "elite" }), b = t.npc(2, "rifle", 1100, 1050, { tier: "elite" });
  const n = t.S.log.length; yes(t.order("attack", ifv, { target: a.id, weapon: 0, target2: b.id, weapon2: 1 }));
  const shots = t.S.log.slice(0, t.S.log.length - n).filter(e => e.kind === "attack"); assert.equal(shots.length, 2);
  assert.equal(ifv.vammo[0], 9); assert.equal(ifv.vammo[1], 11);
  const apc = t.veh(1, "apc", 1000, 1000, { autoCrew: true }); no(t.order("attack", apc, { target: a.id, target2: b.id }), /Only an IFV gunner/);
  const ifv2 = t.veh(1, "ifv", 1000, 1000, { autoCrew: true }); no(t.order("attack", ifv2, { target: a.id, target2: a.id }), /different target/);
  no(t.order("attack", t.veh(1, "ifv", 1000, 1000), { target: a.id }), /needs a gunner/);
  const mg = t.npc(1, "mg", 1000, 1000); t.W.patch(mg, { setup: true }); const m = t.S.log.length;
  yes(t.order("attack", mg, { target: a.id })); assert.equal(mg.ammo.gpmg, 2); assert.equal(t.S.log.slice(0, t.S.log.length - m).filter(e => e.kind === "attack").length, 2);
  for (const e of t.S.log.slice(0, t.S.log.length - m).filter(e => e.kind === "attack")) { assert.doesNotMatch(e.notes, /bipod|advantage/); assert.doesNotMatch(e.detail, /\(adv\)/); } // Bound Fire is the second attack, not advantage
  no(t.order("attack", t.npc(1, "rifle", 1000, 1000), { target: a.id, weapon: "hat" }), /doesn't carry a HAT Launcher/);
  no(t.order("attack", t.npc(1, "rifle", 1000, 1000), { target: a.id, weapon: "frag" }), /Pick a firearm or launcher/);
  no(t.order("attack", t.npc(1, "rifle", 1000, 1000), { target: t.npc(1, "rifle", 1100, 1000).id }), /on your team/);
});

test("fog: you can't shoot or C4 what your team hasn't spotted (unless you're the GM)", () => {
  const t = table(); t.phase(2); t.S.game.fog = true; const P = { uid: "p1", team: 1 };
  const me = t.npc(1, "rifle", 1000, 1000), eng = t.npc(1, "eng", 1000, 1000), hid = t.npc(2, "rifle", 1170, 1000, { patch: { cover: "hard" } }); // 175*.6 = 105 m spot range
  no(t.order("attack", me, { target: hid.id }, P), /can't see/);
  yes(t.order("attack", me, { target: hid.id })); // the GM can
  const v = t.veh(2, "truck", 3000, 3000); no(t.order("c4", eng, { target: v.id }, P), /can't see/);
});

test("logistics: load supply at main, resupply, rearm, build FOB / HAB / sandbags, fortify, mines, C4", () => {
  const t = table({ seed: 7, map: "gorodok" }); const { S, res } = t;
  const L = t.LAYERS.gorodok.find(l => l.mode === "RAAS"); yes(t.order("gm.layer", null, { layer: L.id })); const m = t.mainOf(1);
  t.phase(2);
  const truck = t.veh(1, "truck", m.x, m.y, { autoCrew: true }); const s0 = res(1, "supply"); yes(t.order("loadSupply", truck, {}));
  assert.equal(truck.cargo, Math.min(10, s0)); assert.equal(res(1, "supply"), s0 - truck.cargo);
  no(t.order("loadSupply", truck, {}), /no Supply Points left|already full/);
  const far = { x: m.x + (2000 - m.x) * 0.8, y: m.y + (2000 - m.y) * 0.8 }; t.W.patch(truck, { x: far.x, y: far.y }); no(t.order("loadSupply", truck, {}), /at your main base/);
  const eng = t.npc(1, "eng", far.x + 5, far.y), rif = t.npc(1, "rifle", far.x + 5, far.y + 5);
  no(t.order("build", rif, { kind: "fob", x: far.x, y: far.y }), /Combat Engineers build/);
  const cargo = truck.cargo; yes(t.order("build", eng, { kind: "fob", x: far.x + 10, y: far.y })); const fob = [...S.units.values()].find(u => u.mtype === "fob");
  assert.equal(fob.supply, cargo - 3); assert.equal(truck.cargo, 0);
  t.phase(4, 2); no(t.order("build", eng, { kind: "fob", x: far.x + 15, y: far.y }), /logistics truck|Too close to another FOB/);
  yes(t.order("build", eng, { kind: "hab", x: far.x + 15, y: far.y })); assert.equal(fob.supply, cargo - 5);
  t.phase(2, 3); yes(t.order("build", eng, { kind: "sandbags", x: rif.x, y: rif.y })); assert.equal(rif.cover, "hard");
  t.phase(4, 4); yes(t.order("build", rif, { kind: "crate", x: rif.x, y: rif.y })); // anyone can drop a crate
  t.W.patch(rif, { ammo: { rifle: 0 } }); t.phase(2, 5); yes(t.order("rearm", rif, {})); assert.equal(rif.ammo.rifle, 6);
  const hab = [...S.units.values()].find(u => u.mtype === "hab"); assert.ok(t.spawnPoints(1).some(p => p.id === hab.id));
  t.W.patch(rif, { ammo: { ...rif.ammo, frag: 0 } }); const r2 = t.npc(1, "rifle", rif.x, rif.y); t.phase(4, 6); yes(t.order("resupply", r2, { target: rif.id })); assert.equal(rif.ammo.frag, 2); assert.equal(r2.ammo.ammobag, 0);
  t.phase(2, 7); no(t.order("resupply", r2, { target: rif.id }), /ammo bag is used up/);
  const mate = t.npc(1, "rifle", eng.x + 3, eng.y); t.phase(4, 8); yes(t.order("fortify", eng, { target: mate.id }));
  t.phase(2, 9); yes(t.order("mine", eng, { x: eng.x + 5, y: eng.y })); assert.equal(eng.ammo.atmine, 1);
  const foeV = t.veh(2, "apc", eng.x + 5, eng.y + 5); const hp = foeV.hp; t.phase(4, 10); yes(t.order("c4", eng, { target: foeV.id }));
  assert.ok(foeV.hp < hp && foeV.hp >= hp - 30); assert.equal(eng.ammo.c4, 1);
  const foeHab = t.marker("hab", 2, eng.x + 5, eng.y); t.phase(2, 11); yes(t.order("c4", eng, { target: foeHab.id })); assert.ok(!S.units.has(foeHab.id));
  t.phase(4, 12); no(t.order("c4", eng, { target: rif.id }), /No C4 left|goes on a vehicle/);
});

test("vehicle pool: deploy, limits, delays, wrecks come back", () => {
  const t = table({ map: "gorodok" }); const { S } = t;
  S.unitsData = { U1: { f: "USA", c: [], v: [["M1126", 1, "APC", 3, 0, 4], ["Abrams", 1, "MBT", 5, 10, 8]] } }; S.teams[1].u = "U1";
  const P = { uid: "p1", team: 1 };
  const r = yes(t.order("deploy", null, { team: 1, name: "M1126" }, P)); const v = S.units.get(r.id);
  assert.equal(v.vtype, "apc"); assert.equal(v.tvalue, 3); assert.equal(v.pool, "M1126"); assert.equal(v.autoCrew, undefined, "player teams crew their own");
  no(t.order("deploy", null, { team: 1, name: "M1126" }, P), /No M1126 left/);
  no(t.order("deploy", null, { team: 1, name: "Abrams" }, P), /delayed until round 6/);
  no(t.order("deploy", null, { team: 2, name: "M1126" }, P), /your own team's/);
  no(t.order("deploy", null, { team: 1, name: "Tiger" }, P), /isn't in this unit's pool/);
  t.destroyVehicle(v); assert.deepEqual(S.teams[1].wrecks, [{ name: "M1126", at: 3, id: v.id }]);
  S.turn.round = 3; t.ORD.cleanup(); yes(t.order("deploy", null, { team: 1, name: "M1126" }, P));
});

test("gm.front puts both sides at the middle flag with a FOB and HAB behind them", () => {
  const t = table({ map: "gorodok", seed: 3 }); const L = t.LAYERS.gorodok.find(l => l.mode === "RAAS"); yes(t.order("gm.layer", null, { layer: L.id }));
  for (const n of [1, 2]) yes(t.order("gm.spawn", null, { what: "squad", team: n, x: 100, y: 100 }));
  yes(t.order("gm.front")); const O = t.S.obj, mid = Math.floor(O.chain.length / 2);
  assert.deepEqual(O.own, O.chain.map((_, i) => i < mid ? 1 : i > mid ? 2 : 0));
  for (const n of [1, 2]) { const fobs = [...t.S.units.values()].filter(u => u.mtype === "fob" && u.team === n); assert.equal(fobs.length, 1); assert.equal(fobs[0].supply, 10);
    assert.ok(t.teamSoldiers(n).every(u => t.dist(u, O.chain[mid]) < 600)); }
  yes(t.order("gm.front")); assert.equal([...t.S.units.values()].filter(u => u.mtype === "fob").length, 2, "running it again replaces the forward FOBs");
  yes(t.order("gm.layer", null, {})); no(t.order("gm.front"), /needs a layer/);
});

test("gm.front in Territory Control forms each side up on its border hex with a FOB and HAB", () => {
  const t = table({ map: "gorodok", seed: 4 }); const L = t.LAYERS.gorodok.find(l => l.mode === "TC"); yes(t.order("gm.layer", null, { layer: L.id }));
  for (const n of [1, 2]) yes(t.order("gm.spawn", null, { what: "squad", team: n, x: 100, y: 100 }));
  yes(t.order("gm.front")); const H = t.S.obj.hexes, adj = t.S.obj.adj;
  for (const n of [1, 2]) { const sq = t.teamSoldiers(n); assert.ok(sq.length);
    const h = H.filter(x => x.own === n).sort((a, b) => t.dist(a, sq[0]) - t.dist(b, sq[0]))[0];
    assert.ok(t.dist(h, sq[0]) < 60, "forms up on one of its own hexes"); assert.ok(H.some(o => o.own !== n && t.dist(o, h) <= adj), "that hex is on the border");
    assert.equal([...t.S.units.values()].filter(u => u.mtype === "fob" && u.team === n && u.front).length, 1); }
});
