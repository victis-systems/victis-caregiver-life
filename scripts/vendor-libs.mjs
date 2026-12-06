#!/usr/bin/env node
/*
 * Copies the two QR libraries from npm into lib/, so the app loads nothing from the internet and needs no build step.
 *   qrcode-generator (MIT, Kazuhiko Arase)   draws QR codes      -> lib/qrcode.js
 *   jsqr (Apache-2.0, Cosmo Wolfe)           reads QR codes      -> lib/jsQR.js
 * Both are plain, readable JavaScript (not minified). Neither has anything from Google.
 *
 *   node scripts/vendor-libs.mjs          copy them (after npm install)
 *   node scripts/vendor-libs.mjs --check  fail if lib/ doesn't match the pinned npm versions (used in CI)
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const LIBS = [
  { name: "qrcode-generator", file: "dist/qrcode.js", out: "lib/qrcode.js", license: "MIT", url: "https://github.com/kazuhikoarase/qrcode-generator" },
  { name: "jsqr", file: "dist/jsQR.js", out: "lib/jsQR.js", license: "Apache-2.0", url: "https://github.com/cozmo/jsQR" },
];
const check = process.argv.includes("--check");
let bad = 0;

function header(lib, version) {
  return `/* ${lib.name} ${version} (${lib.license}), ${lib.url}\n * Copied unchanged from npm by scripts/vendor-libs.mjs. Its license is in lib/THIRD-PARTY.md. */\n`;
}

const notes = ["# Third-party code in lib/", "", "Copied unchanged from npm by `scripts/vendor-libs.mjs`. Nothing else in the app comes from outside.", ""];
for (const lib of LIBS) {
  const dir = join(root, "node_modules", lib.name);
  if (!existsSync(dir)) { console.error(`Run npm install first: ${lib.name} is missing.`); process.exit(1); }
  const meta = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const want = pkg.devDependencies[lib.name];
  if (meta.version !== want) { console.error(`${lib.name} is ${meta.version} but package.json pins ${want}. Run npm install.`); bad++; continue; }
  if (meta.license !== lib.license) { console.error(`${lib.name} license changed to ${meta.license}.`); bad++; continue; }
  const text = header(lib, meta.version) + readFileSync(join(dir, lib.file), "utf8");
  const out = join(root, lib.out);
  if (check) {
    if (!existsSync(out) || readFileSync(out, "utf8") !== text) { console.error(`${lib.out} doesn't match ${lib.name} ${meta.version}. Run npm run vendor.`); bad++; }
  } else {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, text);
    console.log(`${lib.out} <- ${lib.name} ${meta.version}`);
  }
  const licFile = ["LICENSE", "LICENSE.md", "LICENSE.txt"].map((f) => join(dir, f)).find((f) => existsSync(f));
  notes.push(`## ${lib.name} ${meta.version} (${lib.license})`, "", lib.url, "", "```", licFile ? readFileSync(licFile, "utf8").trim() : licenseFromSource(readFileSync(join(dir, lib.file), "utf8")), "```", "");
}
function licenseFromSource(src) {
  const m = /\/\/-{10,}[\s\S]*?\/\/-{10,}/.exec(src);
  return m ? m[0].split("\n").map((l) => l.replace(/^\/\/ ?/, "")).join("\n").trim() : "See the project page.";
}
const notesText = notes.join("\n");
const notesPath = join(root, "lib/THIRD-PARTY.md");
if (check) {
  if (!existsSync(notesPath) || readFileSync(notesPath, "utf8") !== notesText) { console.error("lib/THIRD-PARTY.md is out of date. Run npm run vendor."); bad++; }
} else writeFileSync(notesPath, notesText);
if (bad) process.exit(1);
console.log(check ? "lib/ matches the pinned libraries." : "Done.");
