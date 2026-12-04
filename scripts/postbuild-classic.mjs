// Post-build: inline the app bundle as a CLASSIC script instead of
// <script type="module">. The single-file build has no imports/exports, so it
// runs identically as a classic script — but executes in far more engines
// (including ones with ES-module scripts disabled) and can never fail on
// module loading. This is the fix for the "boot stage: html, no errors"
// white screen where inline module scripts never executed.
import { readFileSync, writeFileSync } from "node:fs";

const file = new URL("../dist/index.html", import.meta.url);
let html = readFileSync(file, "utf8");

const match = html.match(/<script type="module"[^>]*>([\s\S]*?)<\/script>/);
if (!match) {
  console.error("postbuild: no inline <script type=\"module\"> found in dist/index.html");
  process.exit(1);
}
const code = match[1];

// Safety: only convert when the bundle contains no module-only syntax.
const hasModuleSyntax =
  /(^|[^\w$.)])import\s*[({\[.]/m.test(code) || /(^|[^\w$.])export\s*[{\*]/m.test(code) || /import\.meta/.test(code);
if (hasModuleSyntax) {
  console.warn("postbuild: bundle contains module-only syntax — keeping <script type=\"module\">");
  process.exit(0);
}

html = html.replace(match[0], () => `<script>"use strict";${code}</script>`);
writeFileSync(file, html);
console.log("postbuild: app bundle inlined as classic script (runs everywhere, zero fetches)");
