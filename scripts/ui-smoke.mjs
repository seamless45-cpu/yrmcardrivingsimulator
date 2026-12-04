// Mounts the real <App/> in jsdom (with headless three/canvas stubs) and
// exercises the lab drawer open/close + tab navigation.
// Usage: node scripts/ui-smoke.mjs
import * as esbuild from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { makeFakeCanvas } from "./fake-canvas.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const result = await esbuild.build({
  entryPoints: [path.join(root, "scripts/ui-smoke-entry.tsx")],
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

function setupDom(width, height) {
  const dom = new JSDOM(`<!doctype html><html><body><div id="root"></div></body></html>`, {
    url: "https://localhost/",
    pretendToBeVisual: true,
  });
  const { window } = dom;
  Object.defineProperty(window, "innerWidth", { value: width, writable: true });
  Object.defineProperty(window, "innerHeight", { value: height, writable: true });
  // Canvas: replace with fakes (jsdom has no 2D/WebGL implementation).
  const proto = window.HTMLCanvasElement.prototype;
  proto.getContext = function (type) {
    if (type === "2d") return makeFakeCanvas(this.width || 300, this.height || 150).getContext("2d");
    return makeFakeCanvas(this.width || 300, this.height || 150).getContext("webgl");
  };
  for (const key of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLCanvasElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "PointerEvent",
    "KeyboardEvent",
    "CustomEvent",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "getComputedStyle",
    "devicePixelRatio",
  ]) {
    if (!(key in globalThis) || key === "window" || key === "document" || key === "navigator") {
      const raw = key === "devicePixelRatio" ? 1 : window[key];
      const value = typeof raw === "function" ? raw.bind(window) : raw;
      try {
        Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
      } catch {
        globalThis[key] = value;
      }
    }
  }
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  return dom;
}

const code = result.outputFiles[0].text;
const mod = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));

let failures = 0;
const ok = (name, cond) => {
  console.log(`  ${cond ? "ok  " : "FAIL"} ${name}`);
  if (!cond) failures++;
};

// ---------- desktop ----------
const dom = setupDom(1280, 800);
const runSmoke = mod.runUiSmoke;
const log = await runSmoke({ width: 1280 });
ok("app mounts on desktop", log.mounted);
ok("brand renders", log.hasBrand);
ok("lab drawer open on desktop", log.panelOpenInitially);
ok("hide lab button closes drawer", log.closedViaButton);
ok("open lab button reopens drawer", log.reopenedViaButton);
ok("in-drawer close button closes drawer", log.closedViaX);
ok("all 5 tabs render without crash", log.tabsClicked === 5);
ok("bulbs workspace renders 3D viewer stub", log.bulbsRendered);
ok("panel style uses measured header var", log.panelTopVar !== false);

// ---------- mobile ----------
const mobileLog = await mod.runMobileSmoke({ width: 390, height: 720 });
ok("app mounts on mobile", mobileLog.mounted);
ok("lab drawer starts closed on mobile", !mobileLog.panelOpenInitially);
ok("mobile open + close round trip", mobileLog.openCloseRoundTrip);

console.log(failures === 0 ? "\nUI SMOKE PASS" : `\nUI SMOKE FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
