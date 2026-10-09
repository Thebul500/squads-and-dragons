// Runs the headless AI-vs-AI smoke game (scripts/smoke.js) on Gorodok in every mode it has.
const { test } = require("node:test");
const assert = require("node:assert");
const { execFileSync } = require("node:child_process");
const path = require("node:path");

test("AI vs AI plays every Gorodok mode through orders and Cleanup", () => {
  const out = execFileSync(process.execPath, [path.join(__dirname, "..", "scripts", "smoke.js"), "--quiet", "--rounds", "12"], { encoding: "utf8" });
  assert.match(out, /smoke: 5 games OK/);
});
