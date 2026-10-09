// Builds dist/: concatenates src/js/*.js into the page, inlines Leaflet's CSS, stamps the git commit, copies public/ (terrain .bin → base64 .txt).
// dist/index.html is a full document for local play; dist/artifact.html is the body that gets published.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { execSync } = require("child_process");

const root = path.join(__dirname, "..");
const dist = path.join(root, "dist");
const jsDir = path.join(root, "src", "js");
const die = msg => { console.error("build: " + msg); process.exit(1); };
const git = cmd => { try { return execSync("git " + cmd, { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return null; } };

const files = fs.readdirSync(jsDir).filter(f => /^\d\d-[\w-]+\.js$/.test(f)).sort();
if (!files.length) die("no src/js/NN-name.js files");

// Every file shares one script scope, so a repeated top-level name would kill the page.
const NAME_RE = /^(?:const|let|var|(?:async\s+)?function\*?|class)\s+([A-Za-z_$][\w$]*)/gm;
const owner = {};
const sources = files.map(f => {
  const src = fs.readFileSync(path.join(jsDir, f), "utf8").replace(/^﻿/, "");
  for (const [, n] of src.matchAll(NAME_RE)) {
    if (owner[n] && owner[n] !== f) die(`top-level name "${n}" is declared in both ${owner[n]} and ${f}`);
    owner[n] = f;
  }
  return { f, src };
});
if (owner.BUILD_INFO) die(`BUILD_INFO is injected by the build; ${owner.BUILD_INFO} must not declare it`);

const info = { commit: git("rev-parse --short HEAD") || "dev", dirty: !!git("status --porcelain"), date: new Date().toISOString() };
let js = `"use strict";\nconst BUILD_INFO=${JSON.stringify(info)};\n` + sources.map(({ f, src }) => `/* ---- ${f} ---- */\n${src.trimEnd()}\n`).join("\n");

try { new vm.Script(js, { filename: "v3.js" }); }
catch (e) {
  const m = /v3\.js:(\d+)/.exec(e.stack || ""), line = m ? +m[1] : 0;
  let at = "";
  if (line) { const lines = js.split("\n").slice(0, line); const i = lines.map(l => /^\/\* ---- (.+) ---- \*\/$/.exec(l)).reduce((a, x, k) => x ? k : a, -1);
    if (i >= 0) at = ` ${/^\/\* ---- (.+) ---- \*\/$/.exec(lines[i])[1]}:${line - i - 1}`; }
  die(`syntax error${at ? " near" + at : ""}: ${e.message}`);
}
js = js.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");

const css = fs.readFileSync(path.join(root, "vendor", "leaflet-1.9.4.min.css"), "utf8");
let page = fs.readFileSync(path.join(root, "src", "index.src.html"), "utf8");
for (const [ph, val] of [["/*LEAFLET_CSS*/", css], ["/*V3_JS*/", js]]) {
  const n = page.split(ph).length - 1;
  if (n !== 1) die(`src/index.src.html must contain ${ph} exactly once (found ${n})`);
  page = page.replace(ph, () => val);
}

// The published artifact wraps the page in its own document skeleton; a local build needs one too.
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="build" content="${info.commit}${info.dirty ? "+" : ""}"><link rel="icon" href="data:,"></head><body style="margin:0">${page}</body></html>`;

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });
fs.cpSync(path.join(root, "public"), dist, { recursive: true });
// Artifacts don't serve raw binary files, so terrain grids ship as base64 text (terrain/<map>.txt).
const terrainDir = path.join(dist, "terrain");
for (const f of fs.readdirSync(terrainDir).filter(f => f.endsWith(".bin"))) {
  const bin = path.join(terrainDir, f);
  fs.writeFileSync(bin.replace(/\.bin$/, ".txt"), fs.readFileSync(bin).toString("base64"));
  fs.rmSync(bin);
}
fs.writeFileSync(path.join(dist, "index.html"), html);
fs.writeFileSync(path.join(dist, "artifact.html"), page);

const kb = s => (Buffer.byteLength(s) / 1024).toFixed(0);
console.log(`Built dist/ @ ${info.commit}${info.dirty ? " (dirty)" : ""}: ${files.length} modules, JS ${kb(js)} KB, artifact.html ${kb(page)} KB, index.html ${kb(html)} KB`);
