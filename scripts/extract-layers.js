// Pulls every playable layer (RAAS, AAS, Invasion, TC, Destruction) and every faction unit from the
// squadcalc.app API into public/data/. Coordinates are converted to meters from the map's top-left corner.
// Usage: node scripts/extract-layers.js
const fs = require("fs");
const path = require("path");

// Invasion pointsOrder runs Team1 Main -> lane flags -> Team2 Main, then lists the other lanes' clusters ("B1-", "C1-"...).
// Only the first run is a lane; letter-prefixed leftovers become extra lanes, anything else is dropped.
function invasionLanes(order, clusters) {
  const cut = order.findIndex((k, i) => i > 0 && !clusters[k] && /main/i.test(k));
  if (cut < 0) return [{ n: "Invasion", o: order }];
  const ends = [order[0], order[cut]], first = order.slice(1, cut), rest = order.slice(cut + 1).filter((k) => clusters[k]);
  const letter = (k) => (k.match(/^([A-Z])\d+-/) || [])[1];
  const groups = {};
  for (const k of rest) (groups[letter(k) || "?"] ||= []).push(k);
  const extra = rest.length && !groups["?"] && letter(first[0]) && Object.values(groups).every((g) => g.length >= 3) ? groups : {};
  if (!Object.keys(extra).length) return [{ n: "Invasion", o: [ends[0], ...first, ends[1]] }];
  return [[letter(first[0]), first], ...Object.entries(extra)].map(([n, g]) => ({ n, o: [ends[0], ...g, ends[1]] }));
}

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "public", "data");
const API = "https://squadcalc.app/api";

const src = fs.readFileSync(path.join(__dirname, "squadcalc-maps.js"), "utf8")
  .replace(/export const/g, "const").replace(/export function[\s\S]*$/, "");
const MAPS = eval(src + ";MAPS");

const IDS = { AlBasrah: "albasrah", Anvil: "anvil", BlackCoast: "blackcoast", Chora: "chora", Fallujah: "fallujah", FoolsRoad: "foolsroad", GooseBay: "goosebay", Gorodok: "gorodok", Harju: "harju", Jensen: "jensen", Kamdesh: "kamdesh", Kohat: "kohat", Kokan: "kokan", Lashkar: "lashkar", Logar: "logar", Manicouagan: "manicouagan", Mestia: "mestia", Mutaha: "mutaha", Narva: "narva", Pacific: "pacific", Sanxian: "sanxian", Skorpo: "skorpo", Sumari: "sumari", Tallil: "tallil", Yehorivka: "yehorivka" };
const MODES = { RAAS: /_RAAS_/i, AAS: /_AAS_/i, Invasion: /_Invasion_/i, TC: /_TC_/i, Destruction: /_Destruction_/i };

const r1 = (v) => Math.round(v * 10) / 10;
const getJSON = async (url) => {
  let last = "";
  for (let i = 0; i < 8; i++) {
    try {
      const r = await fetch(url, { headers: { connection: "close" } });
      if (r.ok) { const j = await r.json(); await new Promise((s) => setTimeout(s, 200)); return j; }
      last = "HTTP " + r.status;
    } catch (e) { last = String(e.cause || e); }
    await new Promise((s) => setTimeout(s, 2000 * (i + 1)));
  }
  throw new Error(`fetch failed (${last}): ${url}`);
};
// Re-running resumes: maps already extracted are skipped unless FORCE=1.
const FORCE = process.env.FORCE === "1";

function zoneRadius(objects, fallback = 5000) {
  const sph = (objects || []).find((x) => x.isSphere);
  if (sph) return +sph.sphereRadius / 100;
  const box = (objects || []).find((x) => x.isBox);
  if (box) return Math.max(box.boxExtent.extent_x, box.boxExtent.extent_y) / 100;
  return fallback / 100;
}

(async () => {
  fs.mkdirSync(path.join(OUT, "layers"), { recursive: true });
  const unitsFile = path.join(OUT, "units.json");
  const units = !FORCE && fs.existsSync(unitsFile) ? JSON.parse(fs.readFileSync(unitsFile, "utf8")) : {};
  for (const [name, id] of Object.entries(IDS)) {
    if (!FORCE && fs.existsSync(path.join(OUT, "layers", `${id}.json`))) continue;
    const m = MAPS.find((x) => x.name === name);
    const [ox, oy] = m.SDK_data.minimap.corner0.map((v) => v * 100);
    const P = (o) => ({ x: r1((o.location_x - ox) / 100), y: r1((o.location_y - oy) / 100) });
    const list = await getJSON(`${API}/get/layers?map=${name}`);
    const out = [];
    for (const l of list) {
      const mode = Object.keys(MODES).find((k) => MODES[k].test(l.rawName));
      if (!mode) continue;
      const j = await getJSON(`${API}/get/layer?name=${encodeURIComponent(l.rawName)}`);
      const cp = j.capturePoints || {};
      const tc = j.teamConfigs || {};
      const L = { id: l.rawName, n: l.shortName, mode, t: [tc.team1?.tickets || 250, tc.team2?.tickets || 250], df: [tc.team1?.defaultFactionUnit || "", tc.team2?.defaultFactionUnit || ""], mains: {} };
      const objectives = j.objectives || {};
      const mainList = [...Object.entries(objectives).filter(([, c]) => !c.points && /main/i.test(c.objectName || c.name || "")), ...((cp.points?.objectives || []).filter((o) => /main/i.test(o.objectName || "")).map((o) => [o.objectName, o]))];
      for (const [k, c] of mainList) L.mains[k] = { ...P(c), r: r1(zoneRadius(c.objects, 5000)), team: /team1/i.test(k) ? 1 : 2 };

      if (mode === "RAAS" || mode === "Invasion") {
        const clusters = {};
        for (const [k, c] of Object.entries(objectives)) {
          if (!c.points) continue;
          clusters[k] = c.points.map((p) => ({ n: (p.name || p.objectDisplayName || "").trim(), ...P(p), r: r1(zoneRadius(p.objects)) }));
        }
        const lanes = mode === "RAAS"
          ? Object.values(cp.lanes?.laneObjects || {}).map((x) => ({ n: x.name, o: x.pointsOrder }))
          : invasionLanes(cp.clusters?.pointsOrder || [], clusters);
        if (!lanes.length || !Object.keys(clusters).length) continue;
        Object.assign(L, { clusters, lanes });
      } else if (mode === "AAS") {
        const order = cp.points?.pointsOrder || [];
        const byName = {};
        for (const c of Object.values(objectives)) byName[(c.objectDisplayName || c.name || "").replace(/\s+/g, "")] = c;
        const chain = order.filter((n) => !/main/i.test(n)).map((n) => {
          const c = byName[n.replace(/\s+/g, "")] || Object.values(objectives).find((o) => (o.objectDisplayName || "").endsWith(n.replace(/^\d+-/, "")));
          return c && { n: n.replace(/^\d+-/, ""), ...P(c), r: r1(zoneRadius(c.objects)) };
        }).filter(Boolean);
        if (chain.length < 2) continue;
        L.chain = chain;
      } else if (mode === "TC") {
        const h = cp.hexs || {};
        L.hexes = (h.hexs || []).map((x) => ({ n: x.flagName, num: x.hexNum, ...P(x), rx: r1(x.boxExtent.location_x / 100), ry: r1(x.boxExtent.location_y / 100), team: +x.initialTeam || 0 }));
        if (!L.hexes.length) continue;
      } else if (mode === "Destruction") {
        const d = cp.destructionObject || {};
        L.att = /two/i.test(d.attackingTeam || "") ? 2 : 1;
        L.spawns = (cp.objectiveSpawnLocations || []).map((s) => { const p = P(s); return [p.x, p.y]; });
        L.phases = (d.phases || []).map((ph) => ph.phaseObjectives.map((o) => ({ spots: o.numberOfSpots, caches: o.numberOfCaches, minDist: o.minDistanceBetweenSpots / 100, poly: o.splinePoints.map((s) => { const p = P(s); return [p.x, p.y]; }) })));
        if (!L.phases.length) continue;
      }
      out.push(L);
      for (const u of [...(j.units?.team1Units || []), ...(j.units?.team2Units || [])]) {
        if (units[u.unitObjectName]) continue;
        units[u.unitObjectName] = {
          f: u.factionID, fn: u.factionName, n: u.displayName, t: u.type,
          c: (u.characteristics || []).filter((x) => x !== "NoSpecial"),
          // [name, count, vehType, ticketValue, delayMin, respawnMin, passengerSeats, driverSeats]
          v: (u.vehicles || []).map((v) => [v.type, v.count, v.vehType, v.ticketValue, v.delay, v.respawnTime, v.passengerSeats, v.driverSeats]),
          ca: (u.commanderAssets || []).map((a) => a.displayName),
        };
      }
    }
    fs.writeFileSync(path.join(OUT, "layers", `${id}.json`), JSON.stringify(out));
    fs.writeFileSync(unitsFile, JSON.stringify(units));
    console.log(id, out.map((l) => l.mode + " " + l.n).join(", ") || "(no layers)");
  }
  const index = {};
  for (const id of Object.values(IDS)) {
    const p = path.join(OUT, "layers", `${id}.json`);
    if (fs.existsSync(p)) index[id] = JSON.parse(fs.readFileSync(p, "utf8")).map((l) => [l.id, l.n, l.mode]);
  }
  fs.writeFileSync(path.join(OUT, "layers", "index.json"), JSON.stringify(index));
  const old = path.join(OUT, "raas.json");
  if (fs.existsSync(old)) fs.unlinkSync(old);
  console.log("units", Object.keys(units).length);
})();
