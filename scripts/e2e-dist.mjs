// End-to-end check of the exact shipped artifact (dist/index.html):
//  1. The app bundle must ship as a CLASSIC inline script (no <script
//     type="module">) — the "boot stage: html" white screen was caused by
//     inline module scripts never executing in the user's browser.
//  2. With the app running, the page shows visible content (never blank).
//  3. If the app script never runs, the index.html watchdog paints a
//     diagnostic panel (never blank).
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

let failures = 0;
const ok = (name, cond) => {
  console.log(`  ${cond ? "ok  " : "FAIL"} ${name}`);
  if (!cond) failures++;
};

// ---- artifact shape ----
ok("no <script type=\"module\"> in shipped artifact", !/<script\s+type="module"/.test(html));
ok("boot watchdog present in index.html", html.includes("__luminaBoot") && html.includes("lumina-load-watchdog"));

// Extract inline scripts; the app bundle is the largest one, the watchdog is small.
const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => ({
  full: m[0],
  code: m[1],
}));
const appScript = scripts.sort((a, b) => b.code.length - a.code.length)[0];
if (!appScript || appScript.code.length < 50000) {
  console.error("FAIL could not locate the inlined app bundle");
  process.exit(1);
}

const shell = html.replace(appScript.full, "");

function makeDom(markup) {
  const dom = new JSDOM(markup, { url: "https://localhost/", runScripts: "dangerously", pretendToBeVisual: true });
  Object.defineProperty(dom.window, "innerWidth", { value: 1280, writable: true, configurable: true });
  Object.defineProperty(dom.window, "innerHeight", { value: 800, writable: true, configurable: true });
  return dom;
}

// ---- scenario A: app runs (WebGL fails in jsdom -> visible error panel) ----
{
  const dom = makeDom(shell);
  try {
    dom.window.eval(appScript.code);
  } catch (err) {
    dom.window.__luminaBoot?.errors?.push?.(String(err));
  }
  await new Promise((r) => setTimeout(r, 2500));
  const text = dom.window.document.body.textContent ?? "";
  ok("A: page shows visible content (never blank)", text.trim().length > 40);
  ok("A: app or error panel is visible", /Lumina Drive|LUMINA DRIVE|Initializing|failed to load/i.test(text));
  ok(
    "A: boot advanced past 'html' (script executed)",
    dom.window.__luminaBoot?.stage !== "html",
  );
  dom.window.close();
}

// ---- scenario B: app script never executes -> watchdog panel appears ----
{
  const dom = makeDom(shell);
  await new Promise((r) => setTimeout(r, 8500));
  const text = dom.window.document.body.textContent ?? "";
  ok("B: watchdog panel appears when app never runs", /Lumina Drive failed to load/.test(text));
  ok(
    "B: watchdog names the 'html' boot stage",
    /Boot stage:\s*html/.test(text),
  );
  dom.window.close();
}

console.log(failures === 0 ? "\nE2E DIST PASS" : `\nE2E DIST FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
