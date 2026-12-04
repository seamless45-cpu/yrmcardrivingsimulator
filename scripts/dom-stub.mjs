// Minimal DOM/browser globals so the simulation core runs in plain Node.
import { makeFakeCanvas } from "./fake-canvas.mjs";

export function installDomStubs() {
  const g = globalThis;
  const storage = new Map();
  g.performance = g.performance ?? { now: () => Date.now() };
  g.requestAnimationFrame = g.requestAnimationFrame ?? ((fn) => setTimeout(() => fn(performance.now()), 16));
  g.cancelAnimationFrame = g.cancelAnimationFrame ?? ((id) => clearTimeout(id));
  g.window = g.window ?? {
    addEventListener() {},
    removeEventListener() {},
    devicePixelRatio: 1,
    innerWidth: 1280,
    innerHeight: 720,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  };
  g.document = g.document ?? {
    addEventListener() {},
    removeEventListener() {},
    hidden: false,
    createElement: (tag) => (tag === "canvas" ? makeFakeCanvas() : { style: {}, appendChild() {}, setAttribute() {} }),
    getElementById: () => null,
    body: { appendChild() {}, style: {} },
    documentElement: { style: {} },
  };
  g.localStorage = g.localStorage ?? {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
    clear: () => storage.clear(),
  };
  g.self = g;
}
