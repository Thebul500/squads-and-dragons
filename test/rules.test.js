// Defense, attack resolution and odds, suppression caps, vehicle damage states (20-state, 30-rules).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { table } = require("./_load");

const parseRoll = d => { const m = d.match(/^d20(?: \((adv|dis)\))? \[([\d,]+)\] ([+-]\d+) MRK(?: \+1 aura)? = (-?\d+) vs Defense (\d+)/); assert.ok(m, `unparsed detail: ${d}`);
  return { mode: m[1] || "", faces: m[2].split(",").map(Number), bonus: +m[3], total: +m[4], dc: +m[5] }; };
const heal = (t, u) => t.W.patch(u, { hp: u.maxHp, status: "active", bleeding: false, supp: 0, bleed: null });

test("Defense = 10 + MOB mod + 1 armor + cover; armored vehicles give hard cover; vehicles and caches use their own", () => {
  const t = table(); const { defense, REC, mod, VEH } = t;
  const r = t.npc(1, "rifle"); const base = 10 + mod(REC.rifle.MOB) + 1; assert.equal(base, 12);
  assert.equal(defense(r), base);
  t.W.patch(r, { cover: "light" }); assert.equal(defense(r), base + 2);
  t.W.patch(r, { cover: "hard" }); assert.equal(defense(r), base + 4); assert.equal(defense(r, { ignoreCover: true }), base);
  const p = t.pc(1, "medic", 1000, 1000, { stats: { MRK: 8, MOB: 14, AWR: 12, COM: 10, GRT: 9, CRF: 13 } }); assert.equal(defense(p), 10 + 2 + 1);
  const apc = t.veh(1, "apc"), truck = t.veh(1, "truck");
  t.W.patch(p, { in: apc.id }); assert.equal(defense(p), 13 + 4);
  t.W.patch(p, { in: truck.id, cover: "hard" }); assert.equal(defense(p), 13 + 4); // open truck: their own cover, not the vehicle's
  t.W.patch(p, { cover: "none" }); assert.equal(defense(p), 13);
  for (const k of Object.keys(VEH)) assert.equal(defense({ kind: "vehicle", vtype: k }), VEH[k].def);
  assert.equal(defense({ kind: "cache" }), 8); assert.equal(defense({ kind: "marker" }), 10);
});

test("stat bonus: ability mod + role bonus in scope + NPC tier level; max HP per kind", () => {
  const t = table(); const { statBonus, maxHpFor } = t;
  const lat = t.npc(1, "lat", 0, 0, { tier: "vet" }); // MRK 14 (+2), launcher bonus +1, veteran +1
  assert.equal(statBonus(lat, "MRK", "attack"), 3); assert.equal(statBonus(lat, "MRK", "launcher"), 4);
  const sl = t.npc(1, "sl", 0, 0, { tier: "elite" }); assert.equal(statBonus(sl, "COM", "x"), 2 + 1 + 2); // COM rb is scope "all"
  assert.equal(statBonus({ kind: "vehicle" }, "MRK"), 2); assert.equal(statBonus({ kind: "marker" }, "MRK"), 0);
  assert.equal(maxHpFor({ kind: "npc", tier: "rnf" }), 6); assert.equal(maxHpFor({ kind: "npc", tier: "elite" }), 18);
  assert.equal(maxHpFor({ kind: "pc", stats: { GRT: 9 } }), 9); assert.equal(maxHpFor({ kind: "pc", stats: { GRT: 14 } }), 14); assert.equal(maxHpFor({ kind: "pc", stats: { GRT: 4 } }), 8);
});

test("attack odds: hit iff natural 20, or not natural 1 and d20 + MRK >= Defense", () => {
  const t = table({ seed: 11 });
  const a = t.npc(1, "rifle", 1000, 1000), b = t.npc(2, "rifle", 1100, 1000);
  const tally = { hit: 0, crit: 0, miss: 0, fumble: 0 }; const N = 2000;
  for (let i = 0; i < N; i++) {
    heal(t, b); t.restock(a);
    const r = t.attack(a, b); assert.ok(r.ok); tally[r.result]++;
    const e = t.S.log[0]; const d = parseRoll(e.detail); const nat = d.faces[0];
    assert.equal(d.mode, ""); assert.equal(d.bonus, 2); assert.equal(d.dc, 12); assert.equal(d.total, nat + 2);
    assert.equal(r.result, nat === 1 ? "fumble" : nat === 20 ? "crit" : nat + 2 >= 12 ? "hit" : "miss");
  }
  // P(hit or crit) = P(nat >= 10) = 11/20
  const p = (tally.hit + tally.crit) / N; assert.ok(Math.abs(p - 0.55) < 0.04, `hit rate ${p}`);
  assert.ok(Math.abs(tally.crit / N - 0.05) < 0.02 && Math.abs(tally.fumble / N - 0.05) < 0.02, JSON.stringify(tally));
});

test("attack: range bands, hard cover and flanking set disadvantage / advantage", () => {
  const t = table({ seed: 4 });
  const a = t.npc(1, "rifle", 1000, 1000), b = t.npc(2, "rifle", 1150, 1000);
  assert.equal(t.attack(a, b).ok, true); assert.equal(parseRoll(t.S.log[0].detail).mode, "", "150 m is in range (200)");
  t.W.patch(b, { x: 1300 }); heal(t, b); t.restock(a); t.attack(a, b);
  let e = t.S.log[0]; assert.equal(parseRoll(e.detail).mode, "dis"); assert.match(e.notes, /beyond listed range/);
  t.W.patch(b, { x: 1401 }); const far = t.attack(a, b); assert.equal(far.ok, false); assert.match(far.msg, /reaches 200 m \(400 m at Disadvantage\)/);
  t.W.patch(b, { x: 1100, cover: "hard" }); heal(t, b); t.W.patch(b, { cover: "hard" }); t.restock(a); t.attack(a, b);
  e = t.S.log[0]; const d = parseRoll(e.detail); assert.equal(d.mode, "dis"); assert.equal(d.dc, 16); assert.equal(d.faces.length, 2);
  assert.equal(d.total, Math.min(...d.faces) + 2); assert.match(e.notes, /hard cover: disadvantage/);
  // a friendly at 90° to the attacker's bearing with sight of the target flanks it; with cover that cancels to a straight roll
  t.npc(1, "rifle", 1100, 900); heal(t, b); t.W.patch(b, { cover: "hard" }); t.restock(a); t.attack(a, b);
  e = t.S.log[0]; assert.equal(parseRoll(e.detail).mode, ""); assert.match(e.notes, /flanking: advantage/);
  t.W.patch(b, { cover: "none" }); heal(t, b); t.restock(a); t.attack(a, b); assert.equal(parseRoll(t.S.log[0].detail).mode, "adv");
});

test("attack refusals: self, out of ammo, HAT reload, passengers of closed vehicles, main gun once per round", () => {
  const t = table({ seed: 4 });
  const a = t.npc(1, "rifle", 1000, 1000), b = t.npc(2, "rifle", 1050, 1000);
  assert.equal(t.attack(a, a).ok, false);
  t.W.patch(a, { ammo: { ...a.ammo, rifle: 0 } }); assert.match(t.attack(a, b).msg, /out of Service Rifle ammo/);
  const hat = t.npc(1, "hat", 1000, 1000); t.W.patch(hat, { needReload: true }); assert.match(t.attack(hat, b, { weapon: "hat" }).msg, /must reload/);
  t.W.patch(hat, { needReload: false }); heal(t, b); assert.equal(t.attack(hat, b, { weapon: "hat" }).ok, true); assert.equal(hat.needReload, true); assert.equal(hat.ammo.hat, 2);
  const apc = t.veh(1, "apc", 1000, 1000); const r = t.npc(1, "rifle", 1000, 1000); t.W.patch(r, { in: apc.id });
  assert.match(t.attack(r, b).msg, /Passengers can't fire/);
  const mbt = t.veh(1, "mbt", 1000, 1000, { autoCrew: true }); heal(t, b);
  assert.equal(t.attack(mbt, b, { weapon: 0 }).ok, true); assert.match(t.attack(mbt, b, { weapon: 0 }).msg, /once per round/);
  assert.equal(mbt.vammo[0], 9);
  const down = t.npc(1, "rifle", 1000, 1000); t.W.patch(down, { status: "downed" }); assert.match(t.attack(down, b).msg, /downed/);
});

test("damage: downed at 0, killed at -half max HP, bleeding after a heavy hit", () => {
  const t = table({ seed: 8 }); const { applyDamage, res } = t;
  const v = t.npc(2, "rifle", 0, 0, { tier: "vet" }); // 10 HP
  for (let i = 0; i < 50; i++) { heal(t, v); const s = applyDamage(null, v, "1d4"); if (v.hp < 10 && v.hp > 7) { assert.ok(v.bleeding === false || /bleeding/.test(s)); } }
  heal(t, v); t.W.patch(v, { hp: 1 }); applyDamage(null, v, "1d1+1"); assert.equal(v.status, "downed"); assert.equal(v.bleed, 3); assert.equal(v.hp, 0);
  const t0 = res(2, "tickets"); heal(t, v); t.W.patch(v, { hp: 2 }); applyDamage(null, v, "1d1+6"); // 2-7 = -5 <= -5
  assert.equal(v.status, "dead"); assert.equal(res(2, "tickets"), t0 - 1);
  heal(t, v); applyDamage(null, v, "1d1+2"); assert.equal(v.hp, 7); assert.equal(v.bleeding, true); // 7 < 7.5 and 3 > 1
  heal(t, v); applyDamage(null, v, "1d1"); assert.equal(v.bleeding, false); // 1 is not > 10% of max
  const m = t.npc(1, "rifle", 0, 0, { tier: "vet", patch: { faction: "IMF" } }); heal(t, v); applyDamage(m, v, "1d1+4"); assert.equal(v.hp, 6); // weaker gear -1
});

test("suppression: each archetype adds its points up to its cap; hits by point weapons don't suppress the target", () => {
  const t = table(); const { applySupp, SUPP, isSuppressed, gritMod } = t;
  const a = t.npc(1, "rifle", 1000, 1000);
  for (const [k, c] of Object.entries(SUPP)) {
    const b = t.npc(2, "rifle", 1100, 1000);
    for (let i = 0; i < 10; i++) applySupp(a, b, k, false);
    assert.equal(b.supp, c.cap, `${k} cap`);
    const near = t.npc(2, "rifle", 1100 + Math.max(0, c.r - 1), 1000), far = t.npc(2, "rifle", 1100 + c.r + 5, 1000);
    applySupp(a, b, k, false); assert.equal(near.supp || 0, c.r > 0 ? c.pts : 0, `${k} splash`); assert.equal(far.supp || 0, 0);
    for (const u of [b, near, far]) t.W.del(u);
  }
  const b = t.npc(2, "rifle", 1100, 1000); applySupp(a, b, "rifle", true); assert.equal(b.supp || 0, 0);
  applySupp(a, b, "lmg", true); assert.equal(b.supp, 2); // area weapons suppress on a hit too
  const mate = t.npc(1, "rifle", 1105, 1000); applySupp(a, b, "lmg", false); assert.equal(mate.supp || 0, 0); // never your own team
  applySupp(a, b, "explosive", false); assert.equal(mate.supp, 3); // explosives suppress both teams
  // Suppressed when Suppression > Grit modifier
  const g = gritMod(b); assert.equal(g, 1); t.W.patch(b, { supp: g }); assert.equal(isSuppressed(b), false); t.W.patch(b, { supp: g + 1 }); assert.equal(isSuppressed(b), true);
  const c = t.rollCheck(b, { stat: "MRK", dc: 10 }); assert.equal(c.r.mode, "dis"); assert.ok(c.notes.includes("suppressed: disadvantage"));
});

test("AR suppressive fire: +1 or +2 to enemies within 15 m, no roll, range-limited, spends ammo", () => {
  const t = table({ seed: 6 });
  const ar = t.npc(1, "ar", 1000, 1000); const e1 = t.npc(2, "rifle", 1150, 1000), e2 = t.npc(2, "rifle", 1160, 1005), out = t.npc(2, "rifle", 1180, 1000), mate = t.npc(1, "rifle", 1150, 1002);
  assert.equal(t.suppressiveFire(ar, { x: 1150, y: 1000 }).ok, true);
  assert.ok([1, 2].includes(e1.supp) && [1, 2].includes(e2.supp)); assert.equal(out.supp, 0); assert.equal(mate.supp, 0); assert.equal(ar.ammo.autorifle, 4);
  assert.match(t.suppressiveFire(ar, { x: 1201, y: 1000 }).msg, /beyond/);
  t.W.patch(ar, { ammo: { autorifle: 0 } }); assert.equal(t.suppressiveFire(ar, { x: 1150, y: 1000 }).ok, false);
});

test("vehicle damage states and their effects", () => {
  const t = table(); const { vstate, moveLimit, VEH, ZONE, VSTATES } = t;
  const v = t.veh(1, "ifv", 1000, 1000); const max = v.maxHp; assert.equal(max, VEH.ifv.hp);
  const at = f => { t.W.patch(v, { hp: Math.floor(max * f) }); return vstate(v); };
  assert.equal(at(1), "OPERATIONAL"); assert.equal(at(0.6), "OPERATIONAL"); assert.equal(at(0.5), "DAMAGED"); assert.equal(at(0.3), "DAMAGED"); assert.equal(at(0.25), "CRITICAL"); assert.equal(at(0.05), "CRITICAL");
  t.W.patch(v, { status: "dead" }); assert.equal(vstate(v), "DESTROYED"); t.W.patch(v, { status: "active", hp: max });
  assert.deepEqual(VSTATES.map(s => s[0]), ["OPERATIONAL", "DAMAGED", "CRITICAL"]);
  assert.equal(moveLimit(v), VEH.ifv.spd * ZONE); t.W.patch(v, { hp: Math.floor(max / 2) }); assert.equal(moveLimit(v), VEH.ifv.spd * ZONE / 2);
  assert.equal(vstate({ kind: "npc" }), "OPERATIONAL");
  // crew checks take -2 in a damaged vehicle
  const c = t.npc(1, "crew", 1000, 1000); t.W.patch(c, { in: v.id }); const r = t.rollCheck(c, { stat: "CRF", dc: 10 }); assert.ok(r.notes.some(n => /−2 crew checks/.test(n)));
  // Russian vehicles +2 HP
  t.S.teams[2].f = "RGF"; assert.equal(t.makeVehicle(2, "mbt", { x: 0, y: 0 }).maxHp, VEH.mbt.hp + 2);
});

test("armor: front, flank and rear shots, Armor Breaker, mines ignore armor", () => {
  const t = table(); const { vehArmorVs, VEH } = t;
  const tank = t.veh(2, "mbt", 1000, 1000, { heading: 0 }); const A = VEH.mbt.armor;
  const from = (x, y) => ({ kind: "npc", x, y });
  assert.equal(vehArmorVs(tank, from(1000, 800), {}).armor, A);
  assert.equal(vehArmorVs(tank, from(1200, 1000), {}).armor, A - 2);
  const rear = vehArmorVs(tank, from(1000, 1200), {}); assert.equal(rear.armor, A - 2); assert.match(rear.notes.join(), /rear shot/);
  assert.equal(vehArmorVs(tank, from(1000, 800), { ap: 2 }).armor, A - 2);
  assert.equal(vehArmorVs(tank, from(1000, 1200), { ap: 2 }).armor, A - 4);
  assert.equal(vehArmorVs(tank, from(1000, 800), { ignoreArmor: true }).armor, 0);
  assert.equal(vehArmorVs(t.veh(2, "truck"), from(0, 0), { ap: 2 }).armor, 0); // never below 0
  assert.equal(vehArmorVs({ kind: "npc" }, from(0, 0), {}).armor, 0);
});

test("destroying a vehicle: tickets, crash deaths, ejected passengers, pool respawn timer", () => {
  const t = table({ seed: 3 }); const { destroyVehicle, res, VEH } = t;
  const ah = t.veh(1, "aheli", 1000, 1000, { pool: "Apache", respawnMin: 6 }); const p = t.npc(1, "pilot", 1000, 1000); t.W.patch(p, { in: ah.id, seat: "driver" }); t.W.patch(ah, { seats: { driver: p.id } });
  t.S.game.ticketScale = "sheet"; t.S.game.minutesPerRound = 2; const t0 = res(1, "tickets");
  destroyVehicle(ah);
  assert.equal(ah.status, "dead"); assert.equal(p.status, "dead"); assert.equal(p.in, null); assert.equal(res(1, "tickets"), t0 - VEH.aheli.tickets - 1);
  assert.deepEqual(t.S.teams[1].wrecks, [{ name: "Apache", at: t.S.turn.round + 3, id: ah.id }]); assert.deepEqual(ah.seats, {});
  const tr = t.veh(2, "truck", 2000, 2000, { tvalue: 7 }); const pax = t.npc(2, "rifle", 2000, 2000); t.W.patch(pax, { in: tr.id }); t.W.patch(tr, { pax: [pax.id] });
  t.S.game.ticketScale = "layer"; const t2 = res(2, "tickets"); destroyVehicle(tr);
  assert.ok(res(2, "tickets") <= t2 - 7); assert.equal(pax.in, null); assert.ok(pax.hp < pax.maxHp); assert.ok(t.dist(pax, tr) < 12);
  // damage through applyDamage reports the state change
  const apc = t.veh(2, "apc"); const s = t.applyDamage(null, apc, "1d1+17", { w: { ignoreArmor: true } }); assert.equal(apc.hp, apc.maxHp - 18); assert.match(s, /now DAMAGED/);
});

test("caches take only explosive damage", () => {
  const t = table(); const c = t.E.W.add({ id: "c1", kind: "cache", team: 2, map: t.S.game.map, x: 0, y: 0, hp: 20, maxHp: 20, status: "active" });
  assert.match(t.applyDamage(null, c, "3d6", { w: { cls: "rifle" } }), /only explosives/); assert.equal(c.hp, 20);
  t.applyDamage(null, c, "1d1+4", { w: { cls: "explosive" } }); assert.equal(c.hp, 15);
});

test("medical: bandage, revive, medkit", () => {
  const t = table({ seed: 2 }); const { bandage, revive, medkit } = t;
  const med = t.npc(1, "medic", 1000, 1000), w = t.npc(1, "rifle", 1005, 1000, { tier: "vet" });
  assert.match(bandage(med, w).msg, /doesn't need/);
  t.W.patch(w, { hp: 0, status: "downed", bleed: 2, bleedLeft: 2 }); assert.match(medkit(med, w).msg, /revived first/);
  assert.equal(bandage(med, w).ok, true); assert.equal(w.stabilized, true); assert.equal(med.ammo.bandage, 4);
  assert.equal(revive(med, w).ok, true); assert.equal(w.status, "active"); assert.equal(w.hp, 1);
  assert.match(revive(med, w).msg, /isn't downed/);
  t.W.patch(w, { bleeding: true }); assert.match(medkit(med, w).msg, /Bandage/); t.W.patch(w, { bleeding: false });
  assert.equal(medkit(med, w).ok, true); assert.ok(w.hp >= 3); assert.match(medkit(med, w).msg, /already had a medkit this scene/);
  const rif = t.npc(1, "rifle", 1000, 1000); assert.match(revive(rif, w).msg, /Medic ability/);
  t.W.patch(w, { x: 1100 }); assert.match(bandage(med, w).msg, /within 1 zone/);
});
