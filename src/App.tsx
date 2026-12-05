import { Component, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { flushSync } from "react-dom";
import {
  Play,
  Pause,
  PanelRightClose,
  PanelRightOpen,
  Camera,
  Crosshair,
  Sun,
  Moon,
  StepForward,
  Sparkles,
  Power,
  AlertTriangle,
  X,
} from "lucide-react";
import { Simulation, TIME_SCALES } from "./sim/Simulation";
import { Panels, TABS, type BulbInspectTarget, type TabId } from "./ui/Panels";
import { Badge, Button } from "./ui/kit";
import { getVehicle } from "./sim/vehicles";

export default function App() {
  const mountRef = useRef<HTMLDivElement>(null);
  const [sim, setSim] = useState<Simulation | null>(null);
  const [initError, setInitError] = useState<string | null>(null);
  const [bootPhase, setBootPhase] = useState("Creating 3D renderer…");
  useEffect(() => {
    if (!mountRef.current) return;
    let instance: Simulation | null = null;
    let cancelled = false;
    // Yield a macrotask between boot phases so slow devices paint live
    // progress instead of a frozen splash — and so a stall is diagnosable.
    // (setTimeout, not rAF: headless test harnesses never pump rAF.)
    const nextPaint = () => new Promise<void>((resolve) => setTimeout(resolve, 24));

    const boot = async () => {
      try {
        // flushSync: every boot phase after a yield must commit + paint
        // immediately — a frozen splash on slow phones is the exact bug we
        // are fixing. (The first update runs inside the effect, where plain
        // setState already commits with the effect flush.)
        setBootPhase("Creating 3D renderer…");
        await nextPaint();
        if (cancelled) return;
        instance = new Simulation(mountRef.current!);
        flushSync(() => setBootPhase("Generating roads, streetlights & vehicle…"));
        await nextPaint();
        if (cancelled) {
          instance.dispose();
          return;
        }
        instance.start();
        flushSync(() => setBootPhase("Starting render loop…"));
        await nextPaint();
        if (cancelled) {
          instance.dispose();
          return;
        }
        flushSync(() => {
          setSim(instance);
          setInitError(null);
        });
        // Boot succeeded — retire the blank-page watchdog.
        const w = window as unknown as { __luminaBoot?: { stage: string }; __luminaWatchdog?: number };
        if (w.__luminaBoot) w.__luminaBoot.stage = "running";
        if (w.__luminaWatchdog) window.clearTimeout(w.__luminaWatchdog);
        document.getElementById("lumina-load-watchdog")?.remove();
      } catch (err) {
        // Never leave the user on a blank white screen — surface the failure.
        instance?.dispose();
        if (cancelled) return;
        flushSync(() => {
          setSim(null);
          setInitError((err as Error)?.message ?? String(err));
        });
        const w = window as unknown as { __luminaBoot?: { stage: string } };
        if (w.__luminaBoot) w.__luminaBoot.stage = "sim-init-failed";
      }
    };
    void boot();
    return () => {
      cancelled = true;
      instance?.dispose();
      setSim(null);
    };
  }, []);
  return (
    <div className="app-shell relative w-screen select-none overflow-hidden bg-slate-950 text-slate-100">
      <div ref={mountRef} className="absolute inset-0" />
      {initError ? <FatalError message={initError} /> : sim ? <SimulatorUI sim={sim} /> : <Loading phase={bootPhase} />}
    </div>
  );
}

function FatalError({ message }: { message: string }) {
  const webgl = /webgl|context/i.test(message);
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950 p-6">
      <div className="max-w-md space-y-3 rounded-xl border border-red-400/40 bg-red-950/60 p-5 text-center shadow-2xl">
        <div className="text-sm font-semibold text-red-100">
          {webgl ? "Lumina Drive — WebGL could not be initialized" : "Lumina Drive failed to start"}
        </div>
        <p className="text-xs leading-relaxed text-red-200/85">
          {webgl
            ? "This device or browser blocked WebGL hardware acceleration, which the simulator needs for its 3D lighting. Try enabling hardware acceleration, updating your browser, or opening the page in a different browser."
            : "An unexpected error occurred while building the simulation environment."}
        </p>
        <code className="block max-h-24 overflow-auto rounded bg-black/50 px-2.5 py-1.5 text-left font-mono text-[10px] text-red-200/90">
          {message}
        </code>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="cursor-pointer rounded-lg border border-red-300/50 bg-red-500/25 px-4 py-1.5 text-xs font-semibold text-red-50 transition hover:bg-red-500/40"
        >
          Reload simulator
        </button>
      </div>
    </div>
  );
}

/** Converts unexpected React render crashes into a visible panel instead of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) return <FatalError message={this.state.error.message ?? String(this.state.error)} />;
    return this.props.children;
  }
}

function Loading({ phase }: { phase: string }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-slate-950">
      <div className="space-y-3 text-center">
        <div className="mx-auto h-10 w-10 animate-spin rounded-full border-2 border-amber-400/25 border-t-amber-300" />
        <div className="text-sm font-medium tracking-wide text-slate-200">Initializing Lumina Drive…</div>
        <div className="text-xs text-slate-500">{phase}</div>
      </div>
    </div>
  );
}

function SimulatorUI({ sim }: { sim: Simulation }) {
  const snap = useSyncExternalStore(sim.subscribe, sim.getSnapshot);
  const [tab, setTab] = useState<TabId>("vehicle");
  // Lab drawer starts closed on phones so the controls panel never buries the
  // scene (and the close button) on first load.
  const [panelOpen, setPanelOpen] = useState(() => typeof window === "undefined" || window.innerWidth >= 768);
  const [panelClosing, setPanelClosing] = useState(false);
  const panelRef = useRef<HTMLElement | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Spring-motion drawer: open = slide/scale in, close = transition out and
  // unmount after it lands (transform-based, no keyframes).
  const openPanel = () => {
    if (closeTimer.current !== null) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    setPanelClosing(false);
    setPanelOpen(true);
  };
  const closePanel = () => {
    if (!panelOpen || panelClosing) return;
    setPanelClosing(true);
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null;
      setPanelOpen(false);
      setPanelClosing(false);
    }, 210);
  };
  useEffect(() => {
    if (!panelOpen) return;
    const el = panelRef.current;
    if (!el) return;
    // Release the entry transform one frame after mount so the transition runs.
    const t = setTimeout(() => el.classList.remove("lab-panel-enter"), 40);
    return () => clearTimeout(t);
  }, [panelOpen]);
  useEffect(
    () => () => {
      if (closeTimer.current !== null) clearTimeout(closeTimer.current);
    },
    [],
  );
  const [inspectTarget, setInspectTarget] = useState<BulbInspectTarget>({
    source: "bench",
    benchId: "v-xenon",
  });

  // The top bar wraps to multiple rows on narrow screens, so the drawer /
  // toasts measure its live height instead of using a fixed offset.
  const headerRef = useRef<HTMLElement>(null);
  const [headerH, setHeaderH] = useState(60);
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const update = () => {
      const h = el.getBoundingClientRect().height;
      if (h > 0) setHeaderH(Math.ceil(h));
    };
    update();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  const vehicle = getVehicle(snap.vehicleId);
  const totalFailed = snap.lampFailed + snap.vehicleLampFailed;
  const isNight = snap.ambient < 0.25;

  const openBulbInspector = (target: BulbInspectTarget) => {
    setInspectTarget(target);
    setTab("bulbs");
    openPanel();
  };

  const quickSpeeds = TIME_SCALES.filter((t) => [1, 10, 60, 600, 3600, 86400, 604800].includes(t.value));

  return (
    <>
      {/* Persistent Top Simulation Control Bar */}
      <header
        ref={headerRef}
        className="sim-topbar pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-wrap items-start justify-between gap-2 bg-gradient-to-b from-black/75 via-black/35 to-transparent p-2.5 pb-7"
      >
        {/* Left: Brand + active vehicle quick chip */}
        <div className="flex items-center gap-2">
          <div className="rounded-lg border border-amber-400/35 bg-slate-950/80 px-3 py-1.5 backdrop-blur-md">
            <div className="flex items-center gap-1.5 text-xs font-bold tracking-[0.14em] text-amber-300">
              <span className="h-2 w-2 rounded-full bg-amber-400 shadow-[0_0_8px_#fbbf24]" />
              LUMINA DRIVE
            </div>
            <div className="text-[8.5px] uppercase tracking-[0.2em] text-slate-400">Photometric Lab</div>
          </div>

          <button
            type="button"
            onClick={() => {
              setTab("vehicle");
              setPanelOpen(true);
            }}
            className="pointer-events-auto hidden cursor-pointer rounded-lg border border-white/10 bg-slate-950/75 px-3 py-1.5 text-left backdrop-blur-md transition hover:border-amber-400/40 md:block"
            title="Open Garage"
          >
            <div className="text-[11px] font-semibold text-slate-100">{snap.vehicleName}</div>
            <div className="text-[9.5px] text-slate-400">
              {snap.vehicleCategory} · {snap.lampTech}
            </div>
          </button>
        </div>

        {/* Center/Right: Live Time & Simulation Playback Deck */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-slate-950/80 px-2 py-1 backdrop-blur-md">
            <button
              type="button"
              onClick={() => sim.setPaused(!snap.paused)}
              className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border transition ${
                snap.paused
                  ? "border-amber-400/70 bg-amber-400/20 text-amber-200"
                  : "border-white/10 bg-white/5 text-slate-200 hover:bg-white/15"
              }`}
              title={snap.paused ? "Resume simulation (K)" : "Pause simulation (K)"}
            >
              {snap.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            </button>

            {snap.paused && (
              <button
                type="button"
                onClick={() => sim.stepMinutes(15)}
                className="flex h-7 cursor-pointer items-center gap-0.5 rounded-md border border-white/10 bg-white/5 px-1.5 font-mono text-[10px] text-slate-200 hover:bg-white/15"
                title="Single-step +15 minutes while paused"
              >
                <StepForward className="h-3 w-3" /> 15m
              </button>
            )}

            <div className="px-1.5 text-right leading-tight">
              <div className="font-mono text-xs font-semibold text-amber-200">
                D{snap.day} · {snap.timeLabel}
              </div>
              <div className="text-[9px] text-slate-400">
                {snap.weather} · {snap.fps} fps
              </div>
            </div>

            <div className="mx-0.5 hidden h-6 w-px bg-white/10 lg:block" />

            <div className="hidden items-center gap-0.5 lg:flex">
              {quickSpeeds.map((s) => (
                <button
                  key={s.value}
                  type="button"
                  onClick={() => sim.setTimeScale(s.value)}
                  title={s.hint}
                  className={`cursor-pointer rounded px-1.5 py-1 font-mono text-[10px] font-medium transition ${
                    snap.timeScale === s.value && !snap.paused
                      ? "bg-amber-400/25 text-amber-100 ring-1 ring-amber-400/50"
                      : "text-slate-400 hover:bg-white/10 hover:text-slate-100"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => sim.setTimeOfDay(isNight ? 12 : 21, isNight ? 0 : 30)}
              className="ml-0.5 flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-white/10 bg-white/5 text-slate-200 hover:bg-white/15"
              title={isNight ? "Jump to Noon (12:00)" : "Jump to Night (21:30)"}
            >
              {isNight ? <Sun className="h-3.5 w-3.5 text-amber-300" /> : <Moon className="h-3.5 w-3.5 text-sky-300" />}
            </button>
          </div>

          <button
            type="button"
            className="flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-white/12 bg-slate-950/80 px-2.5 text-xs font-medium text-slate-100 backdrop-blur-md transition hover:border-amber-400/40 hover:bg-slate-900/90"
            onClick={() => (panelOpen ? closePanel() : openPanel())}
          >
            {panelOpen ? <PanelRightClose className="h-4 w-4 text-slate-300" /> : <PanelRightOpen className="h-4 w-4 text-amber-300" />}
            <span className="hidden sm:inline">{panelOpen ? "Hide Lab" : "Open Lab"}</span>
            {!panelOpen && totalFailed > 0 && (
              <span className="rounded-full bg-red-500 px-1.5 text-[9px] font-bold text-white">{totalFailed}</span>
            )}
          </button>
        </div>
      </header>

      {/* Non-overlapping Top-Left Toast Notifications */}
      {snap.notifications.length > 0 && (
        <div
          className="pointer-events-auto absolute left-2.5 z-30 w-72 max-w-[calc(100vw-1.25rem)] space-y-1"
          style={{ top: headerH + 6 }}
        >
          {snap.notifications.slice(0, 3).map((n) => (
            <ToastCard key={n.id} n={n} />
          ))}
          <button
            type="button"
            onClick={() => sim.clearNotifications()}
            className="inline-flex cursor-pointer items-center gap-1 rounded bg-black/55 px-2 py-0.5 text-[9.5px] text-slate-400 hover:text-slate-100"
          >
            <X className="h-2.5 w-2.5" /> Dismiss ({snap.notifications.length})
          </button>
        </div>
      )}

      {/* Placement / Repositioning Banner */}
      {(snap.placement || snap.repositioning) && (
        <div
          className="pointer-events-none absolute left-1/2 z-30 -translate-x-1/2 rounded-full border border-amber-400/60 bg-amber-950/90 px-4 py-1.5 text-xs font-medium text-amber-100 shadow-xl backdrop-blur-md"
          style={{ top: headerH + 8 }}
        >
          {snap.repositioning
            ? "Repositioning fixture: click ground to drop"
            : `Installing ${snap.placement!.tech.toUpperCase()} (${snap.placement!.fixture}): click ground`}
          {" · "}Esc to cancel
        </div>
      )}

      {/* Right 5-Workspace Inspector Drawer (mobile: full-width sheet that
          never covers the top bar or the touch driving cluster) */}
      {panelOpen && (
        <aside
          ref={panelRef}
          className={`lab-panel lab-panel-enter absolute right-2.5 z-20 flex flex-col overflow-hidden rounded-xl border border-white/12 bg-slate-950/88 shadow-2xl shadow-black/60 backdrop-blur-xl ${panelClosing ? "lab-panel-exit" : ""}`}
          style={{ "--panel-top": `${headerH + 8}px` } as React.CSSProperties}
        >
          <div className="flex items-center justify-between border-b border-white/10 bg-black/40 px-3 py-1.5">
            <span className="text-[9.5px] font-semibold uppercase tracking-[0.18em] text-slate-400">Control Lab</span>
            <button
              type="button"
              onClick={closePanel}
              aria-label="Close lab panel"
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-white/10 bg-white/[0.05] text-slate-300 transition hover:border-amber-400/50 hover:text-amber-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <nav className="grid grid-cols-6 border-b border-white/10 bg-black/40 p-1">
            {TABS.map(({ id, label, Icon }) => {
              const active = tab === id;
              const showBadge = id === "service" && totalFailed > 0;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`relative flex cursor-pointer flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] font-medium transition ${
                    active
                      ? "bg-amber-400/18 text-amber-200 ring-1 ring-amber-400/40"
                      : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                  {showBadge && (
                    <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-red-500 shadow-[0_0_6px_#ef4444]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Tab workspace: keyed so each tab swaps in via a clip-path reveal. */}
          <div
            key={tab}
            ref={(el) => {
              if (!el) return;
              const show = () => el.classList.add("shown");
              const t = setTimeout(show, 90);
              if (typeof requestAnimationFrame === "function") {
                requestAnimationFrame(() => requestAnimationFrame(() => {
                  clearTimeout(t);
                  show();
                }));
              }
            }}
            className="tab-swap flex min-h-0 flex-1 flex-col"
          >
            <Panels
              tab={tab}
              sim={sim}
              snap={snap}
              inspectTarget={inspectTarget}
              onInspectBulb={openBulbInspector}
            />
          </div>

          <footer className="flex items-center justify-between gap-2 border-t border-white/10 bg-black/45 px-3 py-1.5 text-[10px] text-slate-400">
            <span className="truncate">{snap.statusMessage}</span>
            <span className="shrink-0 font-mono text-slate-500">{snap.cameraView}</span>
          </footer>
        </aside>
      )}

      {/* Bottom-Left Telemetry & Speedometer HUD (hidden whenever the touch
          driving cluster is shown — it would overlap the steer buttons) */}
      <div className="hide-on-touch pointer-events-none absolute bottom-3 left-3 z-20 hidden items-end gap-2.5 sm:flex">
        <div className="rounded-xl border border-white/12 bg-slate-950/82 px-3.5 py-2.5 shadow-xl backdrop-blur-md">
          <div className="flex items-baseline gap-2">
            <span className="font-mono text-4xl font-semibold leading-none tracking-tight text-slate-50">
              {Math.round(Math.abs(snap.speedKmh)).toString().padStart(2, "0")}
            </span>
            <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">km/h</span>
            <span className="ml-auto rounded border border-amber-400/45 bg-amber-400/15 px-2 py-0.5 font-mono text-base font-bold text-amber-200">
              {snap.gear}
            </span>
          </div>

          <div className="mt-1.5 flex items-center gap-2 font-mono text-[10px]">
            <span className={snap.leftSignal || snap.hazard ? "signal-on text-emerald-300" : "text-slate-700"}>◀</span>
            <span className={snap.highBeamOn ? "text-sky-300" : snap.lowBeamOn ? "text-emerald-300" : snap.headlightMode === "parking" ? "text-amber-300" : "text-slate-600"}>
              {snap.flashToPass
                ? "FLASH"
                : snap.headlightMode === "low_high"
                  ? "L+H"
                  : snap.highBeamOn
                    ? "HIGH"
                    : snap.lowBeamOn
                      ? "LOW"
                      : snap.headlightMode === "parking"
                        ? "PRK"
                        : "OFF"}
            </span>
            {snap.fogOn && <span className="text-amber-300">FOG</span>}
            {snap.handbrake && <span className="text-red-400">HB</span>}
            {snap.vehicleLampFailed > 0 && <span className="text-orange-400">⚠BULB</span>}
            <span className={snap.rightSignal || snap.hazard ? "signal-on ml-auto text-emerald-300" : "ml-auto text-slate-700"}>▶</span>
          </div>

          <div className="mt-2 w-44">
            <PedalBar label="THR" value={snap.inputThrottle} tone="emerald" />
            <PedalBar label="BRK" value={snap.inputBrake} tone="red" />
            <SteerBar value={snap.inputSteer} />
          </div>

          <div className="mt-1.5 flex items-center justify-between border-t border-white/8 pt-1 font-mono text-[9.5px] text-slate-400">
            <span>{Math.round(snap.rpm)} rpm</span>
            <span className={snap.engineRunning ? "text-emerald-300" : "text-amber-300"}>
              {snap.systemVolts.toFixed(1)}V · {snap.engineRunning ? "RUN" : "ACC"}
            </span>
          </div>
        </div>
      </div>

      {/* Bottom-Center Desktop Quick-Stalk Lighting & Camera Dock (always accessible even when Lab drawer is hidden!) */}
      <div className="pointer-events-auto absolute bottom-3 left-1/2 z-20 hidden -translate-x-1/2 items-center gap-1 rounded-full border border-white/12 bg-slate-950/82 px-2 py-1.5 shadow-xl backdrop-blur-md lg:flex">
        <DockPill
          active={snap.engineRunning}
          onClick={() => sim.setEngineRunning(!snap.engineRunning)}
          title="Toggle Ignition ACC / Engine RUN (I)"
        >
          <Power className="h-3 w-3" /> {snap.engineRunning ? "RUN" : "ACC"}
        </DockPill>
        <div className="mx-0.5 h-4 w-px bg-white/10" />
        <DockPill onClick={() => sim.setTurn("left")} active={snap.leftSignal} title="Left signal (Q)">◀</DockPill>
        <DockPill onClick={() => sim.cycleHeadlightMode()} active={snap.lowBeamOn || snap.highBeamOn} tone={snap.highBeamOn ? "info" : "amber"} title="Cycle headlight mode (L)">
          {snap.headlightMode.replace("_", "+").toUpperCase()}
        </DockPill>
        <button
          type="button"
          title="Hold to flash high beam (G)"
          className={`flex cursor-pointer select-none items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-semibold transition touch-none ${
            snap.flashToPass
              ? "border-sky-300 bg-sky-400/35 text-white"
              : "border-white/10 bg-white/[0.04] text-sky-200 hover:bg-sky-500/20"
          }`}
          onPointerDown={(e) => {
            e.preventDefault();
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // ignore
            }
            sim.setFlashToPass(true);
          }}
          onPointerUp={() => sim.setFlashToPass(false)}
          onPointerCancel={() => sim.setFlashToPass(false)}
          onLostPointerCapture={() => sim.setFlashToPass(false)}
        >
          <Sparkles className="h-3 w-3" /> FLASH
        </button>
        {vehicle.fog && (
          <DockPill onClick={() => sim.setFog(!snap.fogOn)} active={snap.fogOn} title="Front fog lamps (F)">
            FOG
          </DockPill>
        )}
        <DockPill onClick={() => sim.setHazard(!snap.hazard)} active={snap.hazard} tone="danger" title="Hazard lights (H)">
          HAZ
        </DockPill>
        <DockPill onClick={() => sim.setTurn("right")} active={snap.rightSignal} title="Right signal (E)">▶</DockPill>
        <div className="mx-0.5 h-4 w-px bg-white/10" />
        <DockPill onClick={() => sim.cycleCamera()} title="Cycle camera view (C)">
          <Camera className="h-3 w-3" /> {snap.cameraView.toUpperCase()}
        </DockPill>
        <DockPill
          onClick={() => sim.toggleAimingWall()}
          active={snap.atAimWall}
          tone="info"
          title="Teleport to 15m ECE/SAE Aiming Wall (T)"
        >
          <Crosshair className="h-3 w-3" /> {snap.atAimWall ? "ROAD" : "WALL"}
        </DockPill>
      </div>

      {/* Hold-Robust Mobile Touch Driving Cluster (sized to fit 320px+ screens
          without spilling off the edges) */}
      <div className="touch-only absolute inset-x-0 bottom-3 z-30 items-end justify-between gap-1.5 px-2">
        <div className="flex gap-1.5 sm:gap-2">
          <TouchButton label="◀" onDown={() => sim.setTouchControl("steerLeft", 1)} onUp={() => sim.setTouchControl("steerLeft", 0)} />
          <TouchButton label="▶" onDown={() => sim.setTouchControl("steerRight", 1)} onUp={() => sim.setTouchControl("steerRight", 0)} />
        </div>
        <div className="flex min-w-0 flex-col items-center gap-1 lg:hidden">
          <div className="flex flex-wrap justify-center gap-1">
            <MiniTouchChip label="R" active={snap.gear === "R"} onClick={() => sim.trySetGear("R")} />
            <MiniTouchChip label="P" active={snap.gear === "P"} onClick={() => sim.trySetGear("P")} />
            <MiniTouchChip label="LGT" active={snap.lowBeamOn || snap.highBeamOn} onClick={() => sim.cycleHeadlightMode()} />
            <MiniTouchChip label="CAM" active={false} onClick={() => sim.cycleCamera()} />
            <HoldChip label="HORN" active={snap.hornOn} onDown={() => sim.setHorn(true)} onUp={() => sim.setHorn(false)} />
          </div>
          <span className="max-w-[34vw] truncate rounded bg-black/65 px-2 py-0.5 font-mono text-[9px] text-amber-200 backdrop-blur sm:text-[10px]">
            {Math.round(Math.abs(snap.speedKmh))} km/h · {snap.gear}
          </span>
        </div>
        <div className="flex gap-1.5 sm:gap-2">
          <TouchButton label="BRAKE" onDown={() => sim.setTouchControl("brake", 1)} onUp={() => sim.setTouchControl("brake", 0)} />
          <TouchButton label="GAS" accent onDown={() => sim.setTouchControl("throttle", 1)} onUp={() => sim.setTouchControl("throttle", 0)} />
        </div>
      </div>

      <style>{`
        @keyframes signalBlink { 0%, 49% { opacity: 1; } 50%, 100% { opacity: 0.22; } }
        .signal-on { animation: signalBlink 0.72s steps(1) infinite; }
        .touch-only { display: none; }
        @media (pointer: coarse), (max-width: 767px) {
          .touch-only { display: flex; }
        }
        /* Lab drawer: anchored below the measured top bar height, never
           overlapping the header controls. Leaves clear space above the
           mobile touch driving cluster (and the desktop dock). */
        .lab-panel {
          top: var(--panel-top, 68px);
          max-height: calc(100vh - var(--panel-top, 68px) - 2.25rem);
          max-height: calc(100dvh - var(--panel-top, 68px) - 2.25rem);
          width: min(372px, calc(100vw - 1.25rem));
        }
        @media (pointer: coarse), (max-width: 767px) {
          .lab-panel {
            left: 0.625rem;
            right: 0.625rem;
            width: auto;
            max-height: calc(100vh - var(--panel-top, 68px) - 4.75rem);
            max-height: calc(100dvh - var(--panel-top, 68px) - 4.75rem);
          }
          /* The bottom-left telemetry card would sit on top of the touch
             steer buttons whenever both are shown. */
          .hide-on-touch {
            display: none;
          }
          /* Touch layout: the drawer is a sheet — it springs up, not in. */
          .lab-panel-enter,
          .lab-panel-exit {
            transform: translateY(26px) scale(0.985);
          }
        }
        /* Motion: spring-damped transform/clip transitions (no keyframes,
           no fades — movement does the talking). */
        .lab-panel {
          transition: transform 0.34s cubic-bezier(0.2, 1.18, 0.32, 1);
        }
        .lab-panel-enter {
          transform: translateX(26px) scale(0.975);
        }
        .lab-panel-exit {
          transform: translateX(26px) scale(0.975);
          transition-duration: 0.19s;
          transition-timing-function: cubic-bezier(0.42, 0, 0.9, 0.35);
        }
        .tab-swap {
          transform: translateY(10px);
          clip-path: inset(0 0 100% 0);
          transition: transform 0.32s cubic-bezier(0.2, 1.15, 0.35, 1), clip-path 0.32s cubic-bezier(0.2, 1.15, 0.35, 1);
        }
        .tab-swap.shown {
          transform: translateY(0);
          clip-path: inset(0 0 0 0);
        }
        .toast-card {
          transform: translateX(-118%);
        }
        .toast-card.toast-in {
          transform: translateX(0);
          transition: transform 0.38s cubic-bezier(0.2, 1.15, 0.35, 1);
        }
        /* Phone landscape (short viewports): a full-width drawer becomes a
           squashed strip — dock it as a side sheet and reserve only the real
           height of the touch cluster so it keeps usable height. */
        @media (pointer: coarse) and (max-height: 520px) {
          .lab-panel {
            left: auto;
            right: 0.625rem;
            width: min(340px, 58vw);
            max-height: calc(100vh - var(--panel-top, 68px) - 4.25rem);
            max-height: calc(100dvh - var(--panel-top, 68px) - 4.25rem);
          }
          .sim-topbar {
            padding-bottom: 0.5rem;
          }
        }
      `}</style>
    </>
  );
}

function DockPill({
  children,
  onClick,
  active,
  tone = "amber",
  title,
}: {
  children: React.ReactNode;
  onClick: () => void;
  active?: boolean;
  tone?: "amber" | "info" | "danger";
  title?: string;
}) {
  const activeStyle =
    tone === "info"
      ? "border-sky-400/70 bg-sky-400/20 text-sky-100"
      : tone === "danger"
        ? "border-red-400/70 bg-red-500/25 text-red-100"
        : "border-amber-400/70 bg-amber-400/20 text-amber-100";
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={`flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-semibold tracking-wide transition ${
        active ? activeStyle : "border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/12 hover:text-white"
      }`}
    >
      {children}
    </button>
  );
}

/** Slide-in toast card: enters from the left on a springy transform. */
function ToastCard({ n }: { n: { id: number; text: string; kind: "failure" | "info" | "warning" } }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const t = setTimeout(() => ref.current?.classList.add("toast-in"), 16);
    return () => clearTimeout(t);
  }, []);
  return (
    <div
      ref={ref}
      className={`toast-card flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-[10.5px] leading-snug shadow-lg backdrop-blur-md ${
        n.kind === "failure"
          ? "border-red-400/45 bg-red-950/85 text-red-100"
          : n.kind === "warning"
            ? "border-amber-400/45 bg-amber-950/80 text-amber-100"
            : "border-white/10 bg-slate-950/80 text-slate-200"
      }`}
    >
      {n.kind === "failure" && <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-300" />}
      <span className="flex-1">{n.text}</span>
    </div>
  );
}

/** Momentary hold chip (horn): sounds while pressed. */
function HoldChip({ label, active, onDown, onUp }: { label: string; active: boolean; onDown: () => void; onUp: () => void }) {
  const activePointer = useRef<number | null>(null);
  const release = (pointerId: number) => {
    if (activePointer.current !== pointerId) return;
    activePointer.current = null;
    onUp();
  };
  return (
    <button
      type="button"
      className={`h-7 min-w-7 touch-none select-none rounded-lg border px-1.5 text-[9px] font-bold shadow-lg backdrop-blur transition active:scale-95 sm:h-8 sm:min-w-8 sm:px-2 sm:text-[10px] ${
        active ? "border-amber-400/75 bg-amber-500/55 text-amber-50" : "border-white/20 bg-slate-900/80 text-slate-200"
      }`}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (activePointer.current !== null) return;
        activePointer.current = e.pointerId;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // synthetic pointer
        }
        onDown();
      }}
      onPointerUp={(e) => {
        e.preventDefault();
        release(e.pointerId);
      }}
      onPointerCancel={(e) => release(e.pointerId)}
      onLostPointerCapture={(e) => release(e.pointerId)}
    >
      {label}
    </button>
  );
}

function MiniTouchChip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className={`h-7 min-w-7 touch-none select-none rounded-lg border px-1.5 text-[9px] font-bold shadow-lg backdrop-blur transition active:scale-95 sm:h-8 sm:min-w-8 sm:px-2 sm:text-[10px] ${
        active ? "border-amber-400/75 bg-amber-500/55 text-amber-50" : "border-white/20 bg-slate-900/80 text-slate-200"
      }`}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        e.preventDefault();
        onClick();
      }}
    >
      {label}
    </button>
  );
}

function PedalBar({ label, value, tone }: { label: string; value: number; tone: "emerald" | "red" }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  const bar = tone === "emerald" ? "bg-emerald-400" : "bg-red-400";
  return (
    <div className="mb-1 flex items-center gap-1.5">
      <span className="w-7 font-mono text-[9px] font-semibold tracking-wider text-slate-500">{label}</span>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
        <div className={`h-full ${bar} transition-[width] duration-75`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function SteerBar({ value }: { value: number }) {
  const pct = Math.max(-1, Math.min(1, value)) * 50;
  return (
    <div className="flex items-center gap-1.5">
      <span className="w-7 font-mono text-[9px] font-semibold tracking-wider text-slate-500">STR</span>
      <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
        <div className="absolute left-1/2 top-0 h-full w-px bg-white/25" />
        <div
          className="absolute top-0 h-full rounded-full bg-sky-400 transition-all duration-75"
          style={pct >= 0 ? { left: "50%", width: `${pct}%` } : { left: `${50 + pct}%`, width: `${-pct}%` }}
        />
      </div>
    </div>
  );
}

function TouchButton({ label, onDown, onUp, accent }: { label: string; onDown: () => void; onUp: () => void; accent?: boolean }) {
  const activePointer = useRef<number | null>(null);
  const release = (pointerId: number) => {
    if (activePointer.current !== pointerId) return;
    activePointer.current = null;
    onUp();
  };
  return (
    <button
      type="button"
      className={`h-14 min-w-11 touch-none select-none rounded-2xl border px-2 text-xs font-bold shadow-lg backdrop-blur active:scale-95 sm:h-16 sm:min-w-16 sm:px-4 sm:text-sm ${
        accent ? "border-amber-400/65 bg-amber-500/55 text-amber-50" : "border-white/20 bg-slate-900/75 text-slate-100"
      }`}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (activePointer.current !== null) return;
        activePointer.current = e.pointerId;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // synthetic pointer
        }
        onDown();
      }}
      onPointerUp={(e) => {
        e.preventDefault();
        release(e.pointerId);
      }}
      onPointerCancel={(e) => release(e.pointerId)}
      onLostPointerCapture={(e) => release(e.pointerId)}
    >
      {label}
    </button>
  );
}

export { Badge, Button };
