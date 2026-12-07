// Copies the web app into www/ for the Android build.
//
// The repo's index.html is the source of truth and is never edited here. The
// copy in www/ gets one extra <script> tag (victis-android.js) right after the
// viewport tag, and the cdnjs libraries the page loads are copied in from
// node_modules so the app needs no internet access.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, "..");
const repoDir = resolve(appDir, "..");
const www = join(appDir, "www");

// Files the page uses. sw.js is left out on purpose: inside the app the page is
// already local, and a service worker cache could keep serving an old version
// after an update.
const files = ["index.html", "manifest.json", "icon-192.png", "icon-512.png", "icon-maskable-512.png"];
const optional = ["fonts"]; // fonts/: the bundled Inter (no Google fonts, Derek 2026-12-07)

// Every cdnjs library the page can load, and where its copy comes from.
// Caregiver Life's page loads none (its QR libraries live in lib/), so
// this is empty; the check below still stops the build if one appears.
const vendored = {};

function fail(msg) {
  console.error("copy-web: " + msg);
  process.exit(1);
}

rmSync(www, { recursive: true, force: true });
mkdirSync(www, { recursive: true });

for (const f of files) {
  const src = join(repoDir, f);
  if (!existsSync(src)) fail(`missing ${f} in the repo root`);
  cpSync(src, join(www, f));
}
for (const f of optional) {
  const src = join(repoDir, f);
  if (existsSync(src)) cpSync(src, join(www, f), { recursive: true });
}
// Any other script, stylesheet or data file the page keeps next to
// index.html (for example a local jszip.min.js) comes along too.
const skip = new Set(["sw.js", "package.json", "package-lock.json", "playwright.config.js"]);
for (const f of readdirSync(repoDir)) {
  if (skip.has(f) || existsSync(join(www, f))) continue;
  if (!/\.(js|mjs|css|json)$/i.test(f)) continue;
  if (!statSync(join(repoDir, f)).isFile()) continue;
  cpSync(join(repoDir, f), join(www, f));
  console.log("copy-web: also copied " + f);
}

// Inject the Android glue script right after the viewport meta tag, before any
// of the page's own scripts run.
// The app's own modules (js/core/*.js, js/app.js).
if (existsSync(join(repoDir, "js"))) cpSync(join(repoDir, "js"), join(www, "js"), { recursive: true });
// The vendored QR code libraries (lib/qrcode.js, lib/jsQR.js) and their licenses.
if (!existsSync(join(repoDir, "lib", "qrcode.js")) || !existsSync(join(repoDir, "lib", "jsQR.js"))) fail("missing lib/qrcode.js or lib/jsQR.js (run npm run vendor in the repo root)");
cpSync(join(repoDir, "lib"), join(www, "lib"), { recursive: true });

const indexPath = join(www, "index.html");
let html = readFileSync(indexPath, "utf8");
const vp = html.match(/<meta\s+name=["']viewport["'][^>]*>/i);
if (!vp) fail("no <meta name=\"viewport\"> tag found in index.html");
const at = vp.index + vp[0].length;
html = html.slice(0, at) + '\n  <script src="/victis-android.js"></script>' + html.slice(at);
writeFileSync(indexPath, html);
cpSync(join(appDir, "web-extra", "victis-android.js"), join(www, "victis-android.js"));

// Copy the cdnjs libraries, and stop the build if the page asks for one that
// has no local copy (it would not load in the app).
const wanted = new Set();
for (const m of html.matchAll(/https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/([A-Za-z0-9._\/-]+)/g)) {
  wanted.add(m[1]);
}
for (const lib of wanted) {
  const from = vendored[lib];
  if (!from) fail(`index.html loads https://cdnjs.cloudflare.com/ajax/libs/${lib}, which has no local copy. Add it to package.json and to "vendored" in scripts/copy-web.mjs.`);
  const src = join(appDir, from);
  if (!existsSync(src)) fail(`${from} not found. Run "npm ci" first.`);
  const dest = join(www, "vendor", "cdnjs", lib);
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(src, dest);
}

console.log(`copy-web: copied the web app into www/ (${wanted.size} local libraries)`);
