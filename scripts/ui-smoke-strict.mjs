// StrictMode boot repro: <StrictMode> double-mounts the Simulation effect.
// Usage: node scripts/ui-smoke-strict.mjs
import * as esbuild from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { makeFakeCanvas } from "./fake-canvas.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const result = await esbuild.build({
  entryPoints: [path.join(root, "scripts/strict-entry.tsx")],
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
  target: "es2022",
  jsx: "automatic",
  logLevel: "silent",
  define: { "process.env.NODE_ENV": '"development"' },
  plugins: [
    {
      name: "three-headless",
      setup(build) {
        build.onResolve({ filter: /^three$/ }, () => ({ path: path.join(root, "scripts/three-stub.mjs") }));
        build.onResolve({ filter: /^three-real$/ }, () => ({
          path: path.join(root, "node_modules/three/build/three.module.js"),
        }));
      },
    },
  ],
});
if (result.errors.length) {
  console.error("BUNDLE FAILED", result.errors);
  process.exit(1);
}

const dom = new JSDOM(`<!doctype html><html><body><div id="root"></div></body></html>`, {
  url: "https://localhost/",
  pretendToBeVisual: true,
});
const { window } = dom;
Object.defineProperty(window, "innerWidth", { value: 1280, writable: true, configurable: true });
Object.defineProperty(window, "innerHeight", { value: 800, writable: true, configurable: true });
const proto = window.HTMLCanvasElement.prototype;
proto.getContext = function (type) {
  const fake = makeFakeCanvas(this.width || 300, this.height || 150);
  return fake.getContext(type === "2d" ? "2d" : "webgl");
};
// Only fill globals that are MISSING — clobbering Node natives (Event,
// MessageEvent, ...) breaks Node's internal MessagePort dispatch.
for (const key of [
  "window", "document", "navigator", "HTMLElement", "HTMLCanvasElement", "Element", "Node",
  "Event", "MouseEvent", "PointerEvent", "KeyboardEvent", "CustomEvent",
  "requestAnimationFrame", "cancelAnimationFrame", "getComputedStyle", "devicePixelRatio",
]) {
  if (key in globalThis && key !== "window" && key !== "document" && key !== "navigator") continue;
  const raw = key === "devicePixelRatio" ? 1 : window[key];
  const value = typeof raw === "function" ? raw.bind(window) : raw;
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const errors = [];
for (const evt of ["error", "unhandledrejection"]) {
  globalThis.addEventListener?.(evt, (e) => errors.push(String(e.reason ?? e.message ?? e)));
  window.addEventListener(evt, (e) => errors.push(String(e.reason ?? e.message ?? e)));
}

const code = result.outputFiles[0].text;
const mod = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
const log = await mod.runStrictSmoke();

console.log("mounted:", log.mounted);
console.log("brand:", log.hasBrand);
console.log("frames pumped:", log.framesPumped);
console.log("dispose/reinit cycles OK:", log.reinitOk);
if (errors.length || log.error) {
  console.log("\nERRORS:");
  for (const e of [...errors, log.error].filter(Boolean)) console.log(" -", e);
  console.log("\nSTRICT SMOKE FAIL");
  process.exit(1);
}
console.log("\nSTRICT SMOKE PASS");
process.exit(0);
