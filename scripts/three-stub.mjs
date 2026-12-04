// Re-exports the real `three` module but replaces GPU-bound classes with
// headless fakes so the simulation can be smoke-tested in plain Node.
// (smoke.mjs maps the "three-real" specifier onto the actual three build.)
export * from "three-real";
import { makeFakeCanvas } from "./fake-canvas.mjs";

export class WebGLRenderer {
  constructor(params = {}) {
    // Prefer a real DOM canvas (jsdom/browser) so appendChild works; fall
    // back to the pure-Node fake.
    const hasDom = typeof document !== "undefined" && typeof document.createElement === "function";
    this.domElement = hasDom ? document.createElement("canvas") : makeFakeCanvas();
    // Test hook: allow headless harnesses to find the renderer + animation loop.
    this.domElement.__renderer = this;
    this.shadowMap = { enabled: false, type: 0, autoUpdate: true, needsUpdate: false };
    this.toneMapping = 0;
    this.toneMappingExposure = 1;
    this.outputColorSpace = "";
    this.params = params;
    this.__loop = null;
    this.__renderCount = 0;
  }
  setPixelRatio() {}
  getPixelRatio() {
    return 1;
  }
  setSize() {}
  getSize(target) {
    return target.set(1280, 720);
  }
  setAnimationLoop(fn) {
    this.__loop = fn;
  }
  compile() {}
  render() {
    this.__renderCount++;
  }
  getRenderTarget() {
    return null;
  }
  setRenderTarget() {}
  dispose() {}
}

export class PMREMGenerator {
  constructor() {}
  fromScene() {
    return { texture: { dispose() {}, isTexture: true }, dispose() {} };
  }
  dispose() {}
}
