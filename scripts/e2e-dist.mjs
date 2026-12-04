// End-to-end check of the exact shipped artifact (dist/index.html):
// executes the real production bundle inside jsdom and asserts the page is
// NEVER blank — it must show either the app or a visible diagnostic panel.
// Usage: node scripts/e2e-dist.mjs
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const distFile = path.join(root, "dist", "index.html");

if (!existsSync(distFile)) {
  console.error("dist/index.html missing — run `npm run build` first");
  process.exit(1);
}

const html = readFileSync(distFile, "utf8");

// Extract the single inlined production bundle from the module script.
const match = html.match(/<script type="module"[^>]*>([\s\S]*?)<\/script>/);
if (!match) {
  console.error("FAIL no inlined <script type=\"module\"> found in dist/index.html");
  process.exit(1);
}
const bundle = match[1];

const dom = new JSDOM(html.replace(/<script type="module"[^>]*>[\s\S]*?<\/script>/, ""), {
  url: "https://localhost/",
  runScripts: "dangerously",
  pretendToBeVisual: true,
});
const { window } = dom;
Object.defineProperty(window, "innerWidth", { value: 1280, writable: true, configurable: true });
Object.defineProperty(window, "innerHeight", { value: 800, writable: true, configurable: true });

let failures = 0;
const ok = (name, cond) => {
  console.log(`  ${cond ? "ok  " : "FAIL"} ${name}`);
  if (!cond) failures++;
};

// Execute the real bundle in the page context. Real three.js runs here; its
// WebGLRenderer will fail on jsdom's canvas and must surface the FatalError
// panel (not a blank page) thanks to the app's error handling.
try {
  window.eval(bundle);
} catch (err) {
  // A top-level crash must still be caught by the index.html watchdog below.
  window.__luminaBoot?.errors?.push?.(String(err));
}

// Wait past the watchdog timeout (7 s) so both the app path and the watchdog
// path have had their chance to paint.
await new Promise((r) => setTimeout(r, 9000));

const text = window.document.body.textContent ?? "";
const visible = text.trim().length > 40;
ok("page shows visible content (never blank)", visible);
ok(
  "content is the app or a diagnostic panel",
  /Lumina Drive|LUMINA DRIVE|Initializing|failed to load/i.test(text),
);
ok(
  "diagnostic panel or app boot reached DOM",
  (window.document.getElementById("root")?.childElementCount ?? 0) > 0 ||
    window.document.getElementById("lumina-load-watchdog") !== null,
);
console.log(`  (boot stage: ${window.__luminaBoot?.stage ?? "n/a"}, errors captured: ${window.__luminaBoot?.errors?.length ?? 0})`);

console.log(failures === 0 ? "\nE2E DIST PASS" : `\nE2E DIST FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
