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

// ---- GitHub Pages deployment (docs/) ----
const docsIndex = path.join(root, "docs", "index.html");
const docsBundle = path.join(root, "docs", "lumina-app.js");
const docsCss = path.join(root, "docs", "lumina.css");
ok("docs/index.html exists (Pages shell)", existsSync(docsIndex));
ok("docs/lumina-app.js exists (Pages bundle)", existsSync(docsBundle));
ok("docs/lumina.css exists (compiled styles)", existsSync(docsCss));
if (existsSync(docsIndex) && existsSync(docsBundle) && existsSync(docsCss)) {
  const dHtml = readFileSync(docsIndex, "utf8");
  const dJs = readFileSync(docsBundle, "utf8");
  const dCss = readFileSync(docsCss, "utf8");
  ok("docs/index.html loads ./lumina-app.js as classic script", /<script src="\.\/lumina-app\.js">/.test(dHtml));
  ok("docs/index.html has no module scripts", !/<script\s+type="module"/.test(dHtml));
  ok("docs bundle is the classic app bundle", dJs.length > 50000 && /createRoot|lumina|Lumina/.test(dJs));
  ok("docs/lumina.css holds the compiled Tailwind theme", dCss.length > 10000 && /color-amber|bg-slate-950/.test(dCss));
  ok("docs/index.html links the stylesheet", /href="\.\/lumina\.css"/.test(dHtml));
  ok(
    "docs CSS has no leaked noscript/error-page body styles (would inset the shell)",
    !/#0b1020/.test(dCss) && !/body\s*\{[^}]*padding/.test(dCss) && !dCss.includes("-->"),
  );
  ok("shell CSS pins the app to the full viewport", /\.app-shell\{[^}]*height:\s*100dvh/.test(dCss.replace(/\s+/g, "")));
}
const rootHtml = readFileSync(path.join(root, "index.html"), "utf8");
ok(
  "root index.html self-heals via docs/lumina-app.js fallback",
  rootHtml.includes("__luminaLoadFallback") && rootHtml.includes("docs/lumina-app.js") && rootHtml.includes("docs/lumina.css"),
);
ok(
  "noscript notice uses element styles only (a <style> tag gets hoisted to live CSS)",
  !/<noscript>[\s\S]*?<style/.test(rootHtml),
);

// ---- PWA artifacts (manifest + service worker + icon) ----
const pwaFiles = ["manifest.webmanifest", "sw.js", "icons/icon-512.png"];
for (const f of pwaFiles) {
  ok(`docs/${f} exists (PWA)`, existsSync(path.join(root, "docs", f)));
  ok(`root ${f} exists (PWA root-page context)`, existsSync(path.join(root, f)));
}
ok(
  "root index.html links the web manifest + theme color",
  /rel="manifest"/.test(rootHtml) && rootHtml.includes("manifest.webmanifest") && rootHtml.includes("theme-color"),
);
const swJs = readFileSync(path.join(root, "public", "sw.js"), "utf8");
ok(
  "service worker caches the shell via sub-path-safe relative URLs",
  swJs.includes('"./lumina-app.js"') && swJs.includes('"./index.html"') && !swJs.includes("https://") && !swJs.includes("http://"),
);
const manifest = JSON.parse(readFileSync(path.join(root, "public", "manifest.webmanifest"), "utf8"));
ok(
  "manifest declares standalone display + 512px icon",
  manifest.display === "standalone" &&
    Array.isArray(manifest.icons) &&
    manifest.icons.some((i) => String(i.sizes).includes("512x512")),
);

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
  await new Promise((r) => setTimeout(r, 4000));
  const text = dom.window.document.body.textContent ?? "";
  ok("A: page shows visible content (never blank)", text.trim().length > 40);
  ok("A: app or error panel is visible", /Lumina Drive|LUMINA DRIVE|Initializing|failed to load/i.test(text));
  ok(
    "A: boot advanced past 'html' (script executed)",
    dom.window.__luminaBoot?.stage !== "html",
  );
  ok(
    "A: async boot completed (running or surfaced init error)",
    ["running", "sim-init-failed"].includes(dom.window.__luminaBoot?.stage),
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
    "B: watchdog names the boot stage",
    /Boot stage:\s*(html|fallback-loading|fallback-running)/.test(text),
  );
  dom.window.close();
}

// ---- scenario C: GitHub Pages shell (dev module never runs) -> fallback loads ----
{
  const rootShell = rootHtml.replace(/<script type="module"[^>]*><\/script>/, "");
  const dom = makeDom(rootShell);
  await new Promise((r) => setTimeout(r, 3500));
  const fallback = dom.window.document.getElementById("lumina-fallback-bundle");
  ok("C: prebuilt fallback bundle is injected when the app never boots", fallback !== null);
  ok(
    "C: fallback points at docs/lumina-app.js",
    (fallback && String(fallback.src).endsWith("docs/lumina-app.js")) || false,
  );
  dom.window.close();
}

console.log(failures === 0 ? "\nE2E DIST PASS" : `\nE2E DIST FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
