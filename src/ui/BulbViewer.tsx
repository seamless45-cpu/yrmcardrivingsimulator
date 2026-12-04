import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { createBulbModel, type BulbRig } from "../sim/bulbModels";
import type { LampTech, LampUnit } from "../sim/lamps";

interface BulbViewerProps {
  tech: LampTech;
  domain: "vehicle" | "street";
  /** Callback polled at ~30 Hz for smooth warm-up, preheat blinks & afterglow. */
  getUnit: () => LampUnit | null;
  getSecondaryUnit?: () => LampUnit | null;
  cutaway: boolean;
  autoRotate: boolean;
  label?: string;
}

export function BulbViewer({
  tech,
  domain,
  getUnit,
  getSecondaryUnit,
  cutaway,
  autoRotate,
  label,
}: BulbViewerProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const getUnitRef = useRef(getUnit);
  const getSecRef = useRef(getSecondaryUnit);
  const cutawayRef = useRef(cutaway);
  const autoRef = useRef(autoRotate);
  const rigRef = useRef<BulbRig | null>(null);
  const [fallback, setFallback] = useState(false);

  getUnitRef.current = getUnit;
  getSecRef.current = getSecondaryUnit;
  cutawayRef.current = cutaway;
  autoRef.current = autoRotate;

  useEffect(() => {
    rigRef.current?.setCutaway(cutaway);
  }, [cutaway]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "low-power" });
    } catch {
      setFallback(true);
      return;
    }
    setFallback(false);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.setSize(host.clientWidth || 320, host.clientHeight || 200);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.touchAction = "none";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070a10);

    const camera = new THREE.PerspectiveCamera(38, (host.clientWidth || 320) / (host.clientHeight || 200), 0.1, 30);
    const keyLight = new THREE.DirectionalLight(0xcfe0f5, 1.15);
    keyLight.position.set(2.5, 3.8, 3.2);
    const rimLight = new THREE.DirectionalLight(0x88b4e8, 0.7);
    rimLight.position.set(-3, 1.6, -2.5);
    const hemi = new THREE.HemisphereLight(0x88a4c4, 0x161922, 0.55);
    const bulbLight = new THREE.PointLight(0xffffff, 0, 8, 2);
    bulbLight.position.set(0, 0.25, 0);
    scene.add(keyLight, rimLight, hemi, bulbLight);

    // Machined dark lab turntable pedestal
    const pedGeo = new THREE.CylinderGeometry(1.15, 1.28, 0.14, 36);
    const pedMat = new THREE.MeshStandardMaterial({ color: 0x12161e, metalness: 0.7, roughness: 0.35 });
    const ped = new THREE.Mesh(pedGeo, pedMat);
    ped.position.y = -1.06;
    scene.add(ped);

    const ringGeo = new THREE.RingGeometry(0.95, 0.99, 36);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x2b3648, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -0.985;
    scene.add(ring);

    // Subtle radial halo sprite behind the active bulb emitter
    const glowCanvas = document.createElement("canvas");
    glowCanvas.width = 64;
    glowCanvas.height = 64;
    const gctx = glowCanvas.getContext("2d")!;
    const grad = gctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(255,255,255,0.9)");
    grad.addColorStop(0.32, "rgba(255,255,255,0.28)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    gctx.fillStyle = grad;
    gctx.fillRect(0, 0, 64, 64);
    const glowTex = new THREE.CanvasTexture(glowCanvas);
    const glowMat = new THREE.SpriteMaterial({
      map: glowTex,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const glowSprite = new THREE.Sprite(glowMat);
    glowSprite.position.set(0, tech === "fluorescent" ? 0 : 0.26, 0);
    scene.add(glowSprite);

    const rig = createBulbModel(tech, { domain, detail: "high" });
    rig.setCutaway(cutawayRef.current);
    // Center nicely on the optical axis
    if (tech === "fluorescent") {
      rig.group.scale.setScalar(1.1);
      rig.group.position.y = 0.05;
    } else if (tech === "laser") {
      rig.group.scale.setScalar(1.25);
      rig.group.position.y = -0.05;
    } else if (tech === "led" && domain === "street") {
      rig.group.scale.setScalar(1.18);
      rig.group.position.y = 0.0;
    } else {
      rig.group.position.y = -0.04;
    }
    scene.add(rig.group);
    rigRef.current = rig;

    let yaw = 0.55;
    let pitch = 0.24;
    let radius = tech === "fluorescent" ? 3.55 : 3.05;
    let dragging = false;
    let pid: number | null = null;
    let lx = 0;
    let ly = 0;

    const el = renderer.domElement;
    const onDown = (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragging = true;
      pid = e.pointerId;
      lx = e.clientX;
      ly = e.clientY;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging || e.pointerId !== pid) return;
      yaw -= (e.clientX - lx) * 0.009;
      pitch = THREE.MathUtils.clamp(pitch + (e.clientY - ly) * 0.008, -0.75, 1.15);
      lx = e.clientX;
      ly = e.clientY;
    };
    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== pid) return;
      dragging = false;
      pid = null;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      radius = THREE.MathUtils.clamp(radius * (e.deltaY > 0 ? 1.08 : 0.92), 1.8, 5.2);
    };

    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    el.addEventListener("wheel", onWheel, { passive: false });

    const ro = new ResizeObserver(() => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w > 0 && h > 0) {
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    ro.observe(host);

    let rafId = 0;
    let lastDraw = 0;
    const loop = (now: number) => {
      rafId = requestAnimationFrame(loop);
      if (now - lastDraw < 32) return; // capped ~30 fps for zero driving lag
      const dt = Math.min(0.1, (now - lastDraw) / 1000 || 0.033);
      lastDraw = now;
      if (!dragging && autoRef.current) yaw += dt * 0.52;

      const u = getUnitRef.current();
      const sec = getSecRef.current?.() ?? undefined;
      if (u) {
        rig.update(u, 1, sec);
        const eff = Math.max(u.output, sec?.output ?? 0);
        const src = sec && sec.output > u.output ? sec : u;
        bulbLight.color.setRGB(src.rgbR, src.rgbG, src.rgbB);
        bulbLight.intensity = eff * 4.2;
        glowMat.color.setRGB(src.rgbR, src.rgbG, src.rgbB);
        glowMat.opacity = Math.min(0.68, eff * 0.52);
        const gs = (tech === "fluorescent" ? 2.4 : 1.7) * (0.55 + Math.min(1.2, eff) * 0.7);
        glowSprite.scale.set(gs, tech === "fluorescent" ? gs * 0.45 : gs, 1);
        ringMat.color.setRGB(0.16 + src.rgbR * eff * 0.45, 0.2 + src.rgbG * eff * 0.45, 0.27 + src.rgbB * eff * 0.45);
      } else {
        bulbLight.intensity = 0;
        glowMat.opacity = 0;
      }

      camera.position.set(
        Math.sin(yaw) * Math.cos(pitch) * radius,
        Math.sin(pitch) * radius + 0.08,
        Math.cos(yaw) * Math.cos(pitch) * radius,
      );
      camera.lookAt(0, 0.04, 0);
      renderer.render(scene, camera);
    };
    rafId = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      el.removeEventListener("wheel", onWheel);
      rig.dispose();
      rigRef.current = null;
      pedGeo.dispose();
      pedMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      glowTex.dispose();
      glowMat.dispose();
      renderer.dispose();
      el.remove();
    };
  }, [tech, domain]);

  return (
    <div className="relative h-52 w-full overflow-hidden rounded-lg border border-white/10 bg-[#070a10]">
      <div ref={hostRef} className="h-full w-full cursor-grab active:cursor-grabbing" />
      {fallback && (
        <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-xs text-slate-400">
          3D bulb preview unavailable (WebGL context limit). Inspect live bulbs inside the vehicle headlamp camera instead.
        </div>
      )}
      {label && (
        <div className="pointer-events-none absolute left-2 top-2 rounded bg-black/65 px-2 py-0.5 font-mono text-[10px] text-slate-200 backdrop-blur">
          {label}
        </div>
      )}
      <div className="pointer-events-none absolute bottom-1.5 right-2 rounded bg-black/55 px-1.5 py-0.5 text-[9px] text-slate-400">
        Drag to orbit · Scroll zoom
      </div>
    </div>
  );
}
