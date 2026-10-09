// Loads the engine modules (src/js/00..upTo) into a sandbox for tests and simulations, the same way the page concatenates them.
//   const E = require("./engine")({upTo:"55", seed:1});   E.S, E.W, E.ORD, E.AI ...
//   require("./engine").loadMap(E, "gorodok");             fills LAYERS, S.layerIndex, S.unitsData and the terrain
// The sandbox has its own built-ins (arrays and objects from it fail assert.deepStrictEqual against local literals;
// compare with assert.deepEqual or JSON). Pass {isolate:false} to run in this realm, in a fresh function scope.
// {patch: code => code} rewrites the concatenated source first (simulate.js uses it to try tuning values).
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const jsDir = path.join(root, "src", "js");
const NAME_RE = /^(?:const|let|var|(?:async\s+)?function\*?|class)\s+([A-Za-z_$][\w$]*)/gm;

function loadEngine({ upTo = "55", seed, isolate = true, patch = null } = {}) {
  const files = fs.readdirSync(jsDir).filter(f => /^\d\d-[\w-]+\.js$/.test(f) && f.slice(0, 2) <= String(upTo).padStart(2, "0")).sort();
  let code = files.map(f => `/* ---- ${f} ---- */\n` + fs.readFileSync(path.join(jsDir, f), "utf8").replace(/^﻿/, "")).join("\n");
  if (patch) code = patch(code);
  const names = [...new Set([...code.matchAll(NAME_RE)].map(m => m[1]))];
  const body = `"use strict";\n${code}\n;({${names.join(",")}})`;
  const E = isolate
    ? vm.runInContext(body, vm.createContext({ console, setTimeout, clearTimeout, Date, Math, JSON }), { filename: "engine.js" })
    : vm.runInThisContext(`(function(){${body.replace(/;\(\{([^}]*)\}\)$/, "return {$1};")}\n})`, { filename: "engine.js" })();
  if (seed != null && E.seedRng) E.seedRng(seed);
  return E;
}

const readJson = p => JSON.parse(fs.readFileSync(path.join(root, "public", p), "utf8"));
loadEngine.loadMap = function (E, mapId = "gorodok") {
  if (!E.S.layerIndex) E.S.layerIndex = readJson("data/layers/index.json");
  if (!E.S.unitsData) E.S.unitsData = readJson("data/units.json");
  const lp = path.join(root, "public", "data", "layers", mapId + ".json"), tp = path.join(root, "public", "terrain", mapId + ".bin");
  if (E.LAYERS) E.LAYERS[mapId] = fs.existsSync(lp) ? JSON.parse(fs.readFileSync(lp, "utf8")) : [];
  if (E.setTerrain) E.setTerrain(mapId, fs.existsSync(tp) ? fs.readFileSync(tp) : null);
  if (E.S.game) E.S.game.map = mapId;
  if (E.syncLayer) E.syncLayer();
  return E;
};

module.exports = loadEngine;
