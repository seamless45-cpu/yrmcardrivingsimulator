// Fake <canvas> + 2D context used by both the bundled three stub and the
// plain-Node DOM stubs (kept free of any `three` imports so Node can load it).
const listeners = (el) => {
  el.__listeners = el.__listeners ?? {};
  return el.__listeners;
};

function fakeGL() {
  return new Proxy(
    {},
    {
      get: (t, p) => {
        if (p === "canvas") return { width: 8, height: 8 };
        if (p === "getParameter" || p === "getExtension") return () => null;
        if (p === "getShaderPrecisionFormat") return () => ({ precision: 23, rangeMin: 127, rangeMax: 127 });
        if (p === "getUniformLocation" || p === "getAttribLocation") return () => ({});
        if (typeof p === "string") return t[p] ?? (() => undefined);
        return undefined;
      },
      set: (t, p, v) => {
        t[p] = v;
        return true;
      },
    },
  );
}

export function makeFakeCanvas(w = 1280, h = 720) {
  const state = {};
  const grad = { addColorStop() {} };
  const ctx = new Proxy(
    {},
    {
      get(_, prop) {
        if (prop === "canvas") return canvas;
        if (prop === "createImageData") return (a, b) => {
          const width = typeof a === "number" ? a : a.width;
          const height = typeof a === "number" ? b : a.height;
          return { data: new Uint8ClampedArray(width * height * 4), width, height };
        };
        if (prop === "getImageData")
          return (x, y, width, height) => ({ data: new Uint8ClampedArray(width * height * 4), width, height });
        if (prop === "createLinearGradient" || prop === "createRadialGradient" || prop === "createConicGradient")
          return () => grad;
        if (prop === "measureText") return () => ({ width: 12 });
        if (prop in state) return state[prop];
        return () => undefined;
      },
      set(_, prop, v) {
        state[prop] = v;
        return true;
      },
    },
  );
  const canvas = {
    width: w,
    height: h,
    style: {},
    clientWidth: w,
    clientHeight: h,
    getContext: (type) => (type === "2d" ? ctx : fakeGL()),
    addEventListener: (t, fn) => (listeners(canvas)[t] ??= []).push(fn),
    removeEventListener: (t, fn) => {
      const arr = listeners(canvas)[t];
      if (arr) {
        const i = arr.indexOf(fn);
        if (i >= 0) arr.splice(i, 1);
      }
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: w, height: h, right: w, bottom: h, x: 0, y: 0 }),
    remove() {},
    toDataURL: () => "data:image/png;base64,",
  };
  return canvas;
}

export { fakeGL };
