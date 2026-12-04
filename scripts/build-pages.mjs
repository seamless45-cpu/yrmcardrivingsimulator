// Generates the GitHub Pages deployment folder (docs/) from the build:
//   docs/lumina-app.js  — the classic app bundle (zero fetches, runs everywhere)
//   docs/index.html     — page shell (watchdog + <script src="./lumina-app.js">)
//   docs/.nojekyll      — disable Jekyll processing on Pages
// The shell is derived from the root index.html so the watchdog logic stays
// in one place. Run automatically as part of `npm run build`.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const write = (p, data) => writeFileSync(new URL(`../${p}`, import.meta.url), data);

const distHtml = read("dist/index.html");
const scripts = [...distHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const bundle = scripts.sort((a, b) => b.length - a.length)[0];
if (!bundle || bundle.length < 50000) {
  console.error("build-pages: could not locate the inlined app bundle in dist/index.html");
  process.exit(1);
}
mkdirSync(new URL("../docs/", import.meta.url), { recursive: true });
write("docs/lumina-app.js", bundle);

// Shell: root index.html with the dev module script swapped for the prebuilt
// classic bundle, and the watchdog fallback path made local to docs/.
let shell = read("index.html");
shell = shell
  .replace('<script type="module" src="./src/main.tsx"></script>', '<script src="./lumina-app.js"></script>')
  .replaceAll('s.src = "docs/lumina-app.js";', 's.src = "./lumina-app.js";');
if (!shell.includes('src="./lumina-app.js"')) {
  console.error("build-pages: failed to wire ./lumina-app.js into docs/index.html");
  process.exit(1);
}
write("docs/index.html", shell);
write("docs/.nojekyll", "");
console.log("build-pages: docs/ deployment folder generated (index.html + lumina-app.js + .nojekyll)");
