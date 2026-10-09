// Builds dist/: inlines Leaflet's CSS into the page and copies maps and layer data next to it.
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const dist = path.join(root, "dist");

const page = fs.readFileSync(path.join(root, "src", "index.src.html"), "utf8");
const css = fs.readFileSync(path.join(root, "vendor", "leaflet-1.9.4.min.css"), "utf8");

// The published artifact wraps the page in its own document skeleton; a local build needs one too.
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body style="margin:0">${page.replace("/*LEAFLET_CSS*/", () => css)}</body></html>`;

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });
fs.writeFileSync(path.join(dist, "index.html"), html);
fs.cpSync(path.join(root, "public"), dist, { recursive: true });

console.log(`Built dist/index.html (${(html.length / 1024).toFixed(0)} KB) with maps and data`);
