// Procedural optical projection textures, asphalt micro-grain maps,
// photometric aiming-wall grid, luminaire ground pools and instrument clusters.
// All optical textures encode genuine linear intensity / chromatic dispersion
// derived from the assembly specification.
import * as THREE from "three";
import type { BeamAssembly, OpticType, VehicleSpec } from "./vehicles";

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  return [c, ctx];
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * RGB spotlight projection map for a headlamp assembly.
 * Linear space (`NoColorSpace`) so mid-tones and falloff are physically accurate.
 * Supports:
 *  - ECE Z-step & 15° asymmetric cutoff (positive asymmetry = RHT right kick, negative = LHT left kick)
 *  - Projector chromatic aberration fringe (blue-violet top edge, faint amber under-edge)
 *  - Fluted-glass classic lens vertical striations & soft scatter
 *  - Free-form reflector overhead sign-illuminator ("squirrel finder") scatter
 *  - Multi-reflector LED crisp wide flat shelf
 *  - Laser-phosphor ultra-tight collimated central spot
 *  - Wide flat low-lying fog beam (supports selective yellow tint on yellow-lens fogs)
 */
export function beamPatternTexture(
  beam: BeamAssembly,
  kind: "low" | "high" | "fog",
  options?: { yellowFog?: boolean },
): THREE.CanvasTexture {
  const W = 512;
  const H = 256;
  const [canvas, ctx] = makeCanvas(W, H);
  const img = ctx.createImageData(W, H);
  const spread = Math.max(0.45, beam.coneDegrees / 50);
  const sign = beam.asymmetry >= 0 ? 1 : -1;
  const asym = Math.abs(beam.asymmetry);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = (x / (W - 1)) * 2 - 1; // -1 left .. +1 right
      const v = (y / (H - 1)) * 2 - 1;
      const vy = -v; // +1 up .. -1 down
      // Edge vignette keeps spotlight frustum square corners cleanly invisible
      const radial = Math.hypot(u * 0.96, vy * 0.98);
      const circleMask = 1 - smoothstep(0.84, 1.0, radial);

      let r = 0;
      let g = 0;
      let b = 0;

      if (kind === "low") {
        // Note: SpotLight map flips horizontal orientation when projected forward,
        // so mirror u by `us` to place the raised kick on the kerbside!
        const us = u * sign;
        let cutoffLine = -0.04;
        if (beam.optic === "projector" || beam.optic === "laser-projector") {
          // Authentic ECE/DOT Z-step cutoff: flat oncoming shelf, crisp central step up, flat kerb shelf
          const step = smoothstep(-0.04, 0.14, us);
          cutoffLine = -0.05 + asym * 0.42 * step + Math.max(0, us - 0.14) * asym * 0.14;
        } else if (beam.optic === "multi-reflector") {
          // Sharp stepped modern LED matrix pattern with wide flat terrace
          const step = smoothstep(-0.02, 0.1, us);
          cutoffLine = -0.04 + asym * 0.36 * step;
        } else {
          // Classic reflector 15° diagonal upward ramp toward kerbside
          const kick = asym * Math.max(0, us) * 0.62;
          cutoffLine = -0.05 + kick;
        }

        const dist = cutoffLine - vy;
        const edge =
          beam.optic === "projector" || beam.optic === "laser-projector"
            ? 0.011
            : beam.optic === "multi-reflector"
              ? 0.014
              : beam.optic === "fluted-reflector"
                ? 0.095
                : 0.068;

        const below = 1 / (1 + Math.exp(-dist / edge));
        const horiz = Math.exp(-Math.pow(u / (0.94 * spread), 2) * 1.12);
        // Primary intense hotspot nestled right below the cutoff elbow
        const hotspot =
          1.15 *
          Math.exp(-Math.pow((us - 0.11) / (beam.cutoff === "sharp" ? 0.25 : 0.34), 2) - Math.pow((vy + 0.12) / 0.12, 2));
        // Secondary mid-width terrace
        const midBand = 0.56 * Math.exp(-Math.pow(u / (0.86 * spread), 2) - Math.pow((vy + 0.19) / 0.22, 2));
        // Smooth near-field foreground fill directly ahead of bumper
        const foreground = 0.38 * Math.exp(-Math.pow((vy + 0.62) / 0.36, 2)) * Math.exp(-Math.pow(u / 1.05, 2));
        // Wide peripheral shoulder illumination
        const peripheral =
          (beam.optic === "multi-reflector" ? 0.44 : 0.28) *
          Math.exp(-Math.pow(u / 1.12, 2) - Math.pow((vy + 0.22) / 0.4, 2));

        let base = below * (horiz * 0.32 + hotspot + midBand + peripheral + foreground);

        // Subtle overhead sign-readability scatter ("squirrel finder") on reflector optics
        if (beam.optic === "reflector" || beam.optic === "fluted-reflector") {
          const overhead = 0.045 * Math.exp(-Math.pow(u / 0.65, 2) - Math.pow((vy - 0.18) / 0.22, 2));
          base += overhead;
        }

        // Authentic fluted-glass vertical lens rib striations on vintage 1986 halogen!
        if (beam.optic === "fluted-reflector") {
          const ribs = 1 + 0.09 * Math.sin(u * 42) * Math.exp(-Math.pow(u * 0.8, 2));
          base *= ribs;
        }

        // Slight dual-lobe matrix signature on multi-reflector LED
        if (beam.optic === "multi-reflector") {
          const lobe = 1 + 0.08 * Math.cos(u * 14) * smoothstep(-0.35, -0.05, vy);
          base *= lobe;
        }

        r = base;
        g = base;
        b = base;

        // Genuine projector lens chromatic aberration at the horizontal cutoff!
        if (beam.chromaticFringe) {
          const blueBand = Math.exp(-Math.pow((dist + 0.012) / 0.015, 2)) * horiz * 0.48;
          const violetBand = Math.exp(-Math.pow((dist + 0.025) / 0.012, 2)) * horiz * 0.22;
          const warmUnder = Math.exp(-Math.pow((dist - 0.024) / 0.018, 2)) * horiz * 0.12;
          r += violetBand * 0.65 + warmUnder;
          g += blueBand * 0.38 + warmUnder * 0.65;
          b += blueBand * 1.15 + violetBand * 0.95;
        }
      } else if (kind === "high") {
        const isLaser = beam.optic === "laser-projector";
        const isProj = beam.optic === "projector";
        const conc = isLaser ? 0.24 : isProj ? 0.38 : beam.optic === "fluted-reflector" ? 0.66 : 0.52;
        const core = Math.exp(
          -Math.pow(u / (conc * spread), 2) - Math.pow((vy + 0.02) / (conc * (isLaser ? 0.85 : 0.72)), 2),
        );
        const mid =
          (isLaser ? 0.22 : 0.42) *
          Math.exp(-Math.pow(u / (0.68 * spread), 2) - Math.pow((vy + 0.03) / 0.42, 2));
        const halo =
          (isLaser ? 0.09 : 0.22) *
          Math.exp(-Math.pow(u / (0.98 * spread), 2) - Math.pow(vy / 0.68, 2));
        let base = core * (isLaser ? 1.55 : 1.25) + mid + halo;
        if (beam.optic === "fluted-reflector") {
          base *= 1 + 0.07 * Math.sin(u * 38);
        }
        r = base;
        g = base;
        b = base;
        if (isLaser) {
          // Faint optical blue-ring rim at laser collimator boundary
          const ring = Math.exp(-Math.pow((Math.hypot(u, vy) - 0.36) / 0.05, 2)) * 0.14;
          b += ring;
          g += ring * 0.5;
        }
      } else {
        // Front fog beam: ultra-wide razor-flat ribbon hugging the asphalt to avoid fog glare
        const upperCut = 1 / (1 + Math.exp((vy + 0.06) / 0.022));
        const horiz = Math.exp(-Math.pow(u / 1.18, 2) * 0.48);
        const vert = Math.exp(-Math.pow((vy + 0.34) / 0.3, 2));
        const base = upperCut * horiz * vert * 0.96;
        if (options?.yellowFog) {
          // Authentic ECE selective yellow (~2700 K deep golden fog filter)
          r = base * 1.0;
          g = base * 0.78;
          b = base * 0.14;
        } else {
          r = base;
          g = base;
          b = base;
        }
      }

      const i = (y * W + x) * 4;
      img.data[i] = Math.round(clamp01(r * circleMask) * 255);
      img.data[i + 1] = Math.round(clamp01(g * circleMask) * 255);
      img.data[i + 2] = Math.round(clamp01(b * circleMask) * 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

/** Soft Type-II/III elongated roadway luminaire ground-pool texture (for distant lamps). */
export function streetPoolTexture(): THREE.CanvasTexture {
  const S = 128;
  const [canvas, ctx] = makeCanvas(S, S);
  const img = ctx.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = (x / (S - 1)) * 2 - 1; // across road
      const v = (y / (S - 1)) * 2 - 1; // along road
      const r = Math.hypot(u * 1.15, v * 0.82);
      const pool = Math.exp(-r * r * 3.1) * (1 - smoothstep(0.62, 1.0, r));
      const hot = 0.35 * Math.exp(-((u - 0.12) ** 2 * 7 + v * v * 4.5));
      const val = Math.round(clamp01(pool * 0.78 + hot) * 255);
      const i = (y * S + x) * 4;
      img.data[i] = val;
      img.data[i + 1] = val;
      img.data[i + 2] = val;
      img.data[i + 3] = val;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

/**
 * Wet-asphalt light reflection streak. Bright, narrow core at the light's
 * ground contact point fading toward the camera, widening with distance —
 * the classic vertical smear a lamp paints on a rain-slick road.
 * Linear space (`NoColorSpace`) like the beam maps.
 */
export function reflectionStreakTexture(): THREE.CanvasTexture {
  const W = 64;
  const H = 256;
  const [canvas, ctx] = makeCanvas(W, H);
  const img = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    // v = 1 at the light source end (bright), v = 0 toward the camera (faded)
    const v = 1 - y / (H - 1);
    // Streak flares slightly wider the further it runs from the source
    const flare = 0.5 + 0.62 * (1 - v);
    for (let x = 0; x < W; x++) {
      const u = ((x / (W - 1)) * 2 - 1) / flare;
      const core = Math.exp(-Math.pow(u / 0.22, 2));
      const halo = 0.3 * Math.exp(-Math.pow(u / 0.62, 2));
      const along = Math.pow(v, 1.7);
      const fade = 1 - smoothstep(0.96, 1.0, v);
      const val = Math.round(clamp01((core + halo) * along * fade) * 255);
      const i = (y * W + x) * 4;
      img.data[i] = val;
      img.data[i + 1] = val;
      img.data[i + 2] = val;
      img.data[i + 3] = val;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

/** Realistic radial lens-glare sprite with subtle 6-point aperture diffraction rays. */
export function glareTexture(): THREE.CanvasTexture {
  const S = 128;
  const [canvas, ctx] = makeCanvas(S, S);
  const img = ctx.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = (x / (S - 1)) * 2 - 1;
      const v = (y / (S - 1)) * 2 - 1;
      const r = Math.hypot(u, v);
      const ang = Math.atan2(v, u);
      const core = Math.exp(-r * r * 24);
      const halo = 0.42 * Math.exp(-r * 3.6);
      const streakH = 0.18 * Math.exp(-Math.abs(v) * 20) * Math.exp(-Math.abs(u) * 2.1);
      const rays = 0.08 * Math.pow(Math.max(0, Math.cos(ang * 3)), 10) * Math.exp(-r * 3.2);
      const edge = 1 - smoothstep(0.75, 1.0, r);
      const val = Math.round(clamp01((core + halo + streakH + rays) * edge) * 255);
      const i = (y * S + x) * 4;
      img.data[i] = val;
      img.data[i + 1] = val;
      img.data[i + 2] = val;
      img.data[i + 3] = val;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Seamless procedural asphalt aggregate albedo + roughness map (worn tyre tracks!). */
export function asphaltTextures(): { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  const S = 256;
  const [ac, actx] = makeCanvas(S, S);
  const [rc, rctx] = makeCanvas(S, S);
  const aImg = actx.createImageData(S, S);
  const rImg = rctx.createImageData(S, S);
  let seed = 0x51a7b01d;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S; // across road width 0..1
      // Two worn lane tyre-track pairs slightly darker & smoother (especially dramatic when wet!)
      const track =
        Math.exp(-((u - 0.22) ** 2) / 0.0022) +
        Math.exp(-((u - 0.36) ** 2) / 0.0022) +
        Math.exp(-((u - 0.64) ** 2) / 0.0022) +
        Math.exp(-((u - 0.78) ** 2) / 0.0022);
      const grain = (rnd() - 0.5) * 28;
      const speckle = rnd() > 0.965 ? 26 : 0; // tiny bright quartz aggregate flecks
      const base = Math.max(26, Math.min(92, 54 + grain + speckle - track * 9));
      const rough = Math.max(95, Math.min(252, 226 + (rnd() - 0.5) * 34 - track * 56));
      const i = (y * S + x) * 4;
      aImg.data[i] = base;
      aImg.data[i + 1] = base + 1;
      aImg.data[i + 2] = base + 4;
      aImg.data[i + 3] = 255;
      rImg.data[i] = rough;
      rImg.data[i + 1] = rough;
      rImg.data[i + 2] = rough;
      rImg.data[i + 3] = 255;
    }
  }
  actx.putImageData(aImg, 0, 0);
  rctx.putImageData(rImg, 0, 0);
  const map = new THREE.CanvasTexture(ac);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const roughnessMap = new THREE.CanvasTexture(rc);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = 4;
  return { map, roughnessMap };
}

/** Calibrated SAE/ECE 25-meter Photometric Aiming Wall texture. */
export function aimingWallTexture(): THREE.CanvasTexture {
  const W = 1024;
  const H = 320;
  const [canvas, ctx] = makeCanvas(W, H);
  // Neutral matte reference surface (18%-ish grey-white so beam cutoffs pop with zero glare)
  ctx.fillStyle = "#c8ccd0";
  ctx.fillRect(0, 0, W, H);
  // Subtle grid: wall is 24 m wide (-12m..+12m) by 4.5 m tall (0..4.5m)
  const pxX = (m: number) => ((m + 12) / 24) * W;
  const pxY = (m: number) => H - (m / 4.5) * H;

  ctx.strokeStyle = "#9aa2aa";
  ctx.lineWidth = 1;
  for (let mx = -12; mx <= 12; mx += 1) {
    ctx.beginPath();
    ctx.moveTo(pxX(mx), 0);
    ctx.lineTo(pxX(mx), H);
    ctx.stroke();
  }
  for (let my = 0; my <= 4.5; my += 0.25) {
    ctx.beginPath();
    ctx.moveTo(0, pxY(my));
    ctx.lineTo(W, pxY(my));
    ctx.stroke();
  }

  // Reference height lines (0.5 m, 0.75 m, 1.0 m, 1.5 m, 2.0 m)
  ctx.strokeStyle = "#2b3642";
  ctx.lineWidth = 2;
  for (const h of [0.5, 0.75, 1.0, 1.5, 2.0, 3.0]) {
    ctx.beginPath();
    ctx.moveTo(0, pxY(h));
    ctx.lineTo(W, pxY(h));
    ctx.stroke();
    ctx.fillStyle = "#1f2933";
    ctx.font = "bold 12px monospace";
    ctx.textAlign = "left";
    ctx.fillText(`${h.toFixed(2)}m`, 8, pxY(h) - 4);
    ctx.textAlign = "right";
    ctx.fillText(`${h.toFixed(2)}m`, W - 8, pxY(h) - 4);
  }

  // Vehicle centerline & headlamp centerlines (±0.65m)
  ctx.strokeStyle = "#b91c1c";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(pxX(0), 0);
  ctx.lineTo(pxX(0), H);
  ctx.stroke();

  ctx.setLineDash([8, 6]);
  ctx.strokeStyle = "#1d4ed8";
  ctx.lineWidth = 1.8;
  for (const s of [-0.65, 0.65]) {
    ctx.beginPath();
    ctx.moveTo(pxX(s), 0);
    ctx.lineTo(pxX(s), H);
    ctx.stroke();
  }
  // 15° ECE cutoff reference angle lines from center @ 0.55m
  ctx.strokeStyle = "#d97706";
  ctx.beginPath();
  ctx.moveTo(pxX(0), pxY(0.55));
  ctx.lineTo(pxX(6.5), pxY(0.55 + 6.5 * Math.tan((15 * Math.PI) / 180)));
  ctx.moveTo(pxX(0), pxY(0.55));
  ctx.lineTo(pxX(-6.5), pxY(0.55 + 6.5 * Math.tan((15 * Math.PI) / 180)));
  ctx.stroke();
  ctx.setLineDash([]);

  // Horizontal banner text at top
  ctx.fillStyle = "#111827";
  ctx.fillRect(0, 0, W, 34);
  ctx.fillStyle = "#fbbf24";
  ctx.font = "bold 16px monospace";
  ctx.textAlign = "center";
  ctx.fillText("ECE R112 / SAE J583  ·  PHOTOMETRIC HEADLAMP AIMING WALL  (15 m BAY)", W / 2, 22);

  // Degree markers across bottom
  ctx.fillStyle = "#1f2933";
  ctx.font = "bold 11px monospace";
  for (const deg of [-30, -20, -10, 0, 10, 20, 30]) {
    const mx = 15 * Math.tan((deg * Math.PI) / 180);
    if (Math.abs(mx) > 11.4) continue;
    ctx.fillText(`${deg > 0 ? "+" : ""}${deg}°`, pxX(mx), H - 8);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Building facade: a tintable albedo map plus a windows-only emissive map. */
export function windowTexture(seed: number, litFraction: number): { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture } {
  const [albedoCanvas, actx] = makeCanvas(128, 256);
  const [emissiveCanvas, ectx] = makeCanvas(128, 256);
  let s = seed >>> 0;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  actx.fillStyle = "#d6d6d6";
  actx.fillRect(0, 0, 128, 256);
  ectx.fillStyle = "#000000";
  ectx.fillRect(0, 0, 128, 256);
  for (let y = 8; y < 248; y += 20) {
    for (let x = 8; x < 120; x += 20) {
      const lit = rnd() < litFraction;
      const warm = 195 + Math.floor(rnd() * 60);
      const cool = rnd() < 0.2;
      actx.fillStyle = "#27313b";
      actx.fillRect(x, y, 11, 12);
      if (lit) {
        ectx.fillStyle = cool
          ? `rgb(${Math.floor(warm * 0.85)},${Math.floor(warm * 0.94)},${warm})`
          : `rgb(${warm},${Math.floor(warm * 0.8)},${Math.floor(warm * 0.52)})`;
        ectx.fillRect(x, y, 11, 12);
      }
    }
  }
  const map = new THREE.CanvasTexture(albedoCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.magFilter = THREE.NearestFilter;
  const emissive = new THREE.CanvasTexture(emissiveCanvas);
  emissive.colorSpace = THREE.SRGBColorSpace;
  emissive.magFilter = THREE.NearestFilter;
  return { map, emissive };
}

export interface InstrumentState {
  speedKmh: number;
  rpm: number;
  gear: string;
  volts: number;
  engineRunning: boolean;
  backlit: boolean;
  lamps: { label: string; on: boolean; color?: string }[];
}

/** Era-themed dashboard instrument cluster redrawn live with speed, tach, gear & telltales. */
export function createInstrumentTexture(theme: VehicleSpec["dashTheme"] = "ice"): {
  texture: THREE.CanvasTexture;
  draw: (state: InstrumentState) => void;
} {
  const [canvas, ctx] = makeCanvas(512, 256);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const palette =
    theme === "amber"
      ? { fg: "#ffae42", sub: "#9e6926", border: "#4d3214", barA: "#ffb347", barB: "#ff7043", bg: "#090603" }
      : theme === "green"
        ? { fg: "#72f59a", sub: "#3c8a56", border: "#1d422a", barA: "#4ade80", barB: "#facc15", bg: "#040805" }
        : theme === "oled"
          ? { fg: "#e2f1ff", sub: "#6f8fa8", border: "#243547", barA: "#38bdf8", barB: "#a78bfa", bg: "#04060b" }
          : theme === "retro"
            ? { fg: "#ffd88a", sub: "#8a6a33", border: "#4a3a1c", barA: "#ffcf7a", barB: "#e0873a", bg: "#0a0703" }
            : theme === "sport"
              ? { fg: "#ff5252", sub: "#8a3232", border: "#4a1414", barA: "#ff4d4d", barB: "#ffb03a", bg: "#0a0303" }
              : { fg: "#9fe8ff", sub: "#66859e", border: "#22303d", barA: "#35d0ba", barB: "#ffd166", bg: "#05070a" };

  const draw = (st: InstrumentState) => {
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, 512, 256);
    ctx.strokeStyle = st.backlit ? palette.border : "#14181e";
    ctx.lineWidth = 3;
    ctx.strokeRect(8, 8, 496, 240);

    const alpha = st.engineRunning ? 1 : st.backlit ? 0.72 : 0.4;
    ctx.globalAlpha = alpha;

    // Speedometer readout
    ctx.fillStyle = palette.fg;
    ctx.font = "bold 92px monospace";
    ctx.textAlign = "center";
    ctx.fillText(Math.round(Math.abs(st.speedKmh)).toString().padStart(3, "0"), 155, 118);
    ctx.font = "18px monospace";
    ctx.fillStyle = palette.sub;
    ctx.fillText("KM/H", 155, 146);

    // Gear ladder (P R N D)
    const gears = ["P", "R", "N", "D"];
    gears.forEach((g, idx) => {
      const gx = 322 + idx * 42;
      const active = st.gear === g;
      if (active) {
        ctx.fillStyle = palette.fg;
        ctx.fillRect(gx - 15, 58, 30, 38);
      }
      ctx.fillStyle = active ? palette.bg : palette.sub;
      ctx.font = active ? "bold 28px monospace" : "bold 22px monospace";
      ctx.textAlign = "center";
      ctx.fillText(g, gx, 86);
    });

    // Voltage & ignition telemetry
    ctx.font = "bold 17px monospace";
    ctx.fillStyle = st.engineRunning ? "#6ee7b7" : "#fbbf24";
    ctx.textAlign = "center";
    ctx.fillText(`${st.volts.toFixed(1)}V · ${st.engineRunning ? "RUN" : "ACC"}`, 385, 128);
    ctx.font = "14px monospace";
    ctx.fillStyle = palette.sub;
    ctx.fillText(`${Math.round(st.rpm)} RPM`, 385, 150);

    // Tachometer bar with tick marks
    ctx.fillStyle = "#121a22";
    ctx.fillRect(32, 168, 448, 22);
    const rpmFrac = clamp01(st.rpm / 7200);
    const grad = ctx.createLinearGradient(32, 0, 480, 0);
    grad.addColorStop(0, palette.barA);
    grad.addColorStop(0.72, palette.barB);
    grad.addColorStop(1, "#ef4444");
    ctx.fillStyle = grad;
    ctx.fillRect(32, 168, 448 * rpmFrac, 22);
    ctx.strokeStyle = palette.bg;
    ctx.lineWidth = 2;
    for (let k = 1; k < 8; k++) {
      const tx = 32 + (448 * k) / 8;
      ctx.beginPath();
      ctx.moveTo(tx, 168);
      ctx.lineTo(tx, 190);
      ctx.stroke();
    }

    ctx.globalAlpha = 1;

    // Telltale warning & lighting lamps
    const count = Math.max(1, st.lamps.length);
    const step = 468 / count;
    st.lamps.forEach((lamp, idx) => {
      const cx = 26 + idx * step;
      const c = lamp.color ?? "#4ade80";
      ctx.fillStyle = lamp.on ? c : "#182026";
      ctx.beginPath();
      ctx.arc(cx + 8, 222, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = lamp.on ? c : "#3d4a54";
      ctx.font = "bold 12px monospace";
      ctx.textAlign = "left";
      ctx.fillText(lamp.label, cx + 19, 227);
    });
    texture.needsUpdate = true;
  };

  draw({ speedKmh: 0, rpm: 0, gear: "P", volts: 12.4, engineRunning: false, backlit: false, lamps: [] });
  return { texture, draw };
}

export function opticForKind(optic: OpticType): "sharp" | "soft" {
  return optic === "reflector" || optic === "fluted-reflector" ? "soft" : "sharp";
}

export function disposeTexture(t: THREE.Texture | null | undefined): void {
  if (t) t.dispose();
}
