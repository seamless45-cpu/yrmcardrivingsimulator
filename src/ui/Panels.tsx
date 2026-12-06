import { useEffect, useMemo, useRef, useState } from "react";
import {
  Car,
  Sun,
  Globe,
  Lightbulb,
  Wrench,
  RotateCcw,
  RotateCw,
  Copy,
  Trash2,
  Move,
  Eye,
  Crosshair,
  Power,
  Zap,
  Download,
  Upload,
  Save,
  FolderOpen,
  Shuffle,
  Navigation,
  Sparkles,
  RefreshCw,
  Volume2,
} from "lucide-react";
import type { Simulation, Snapshot, MaintenanceRow, Weather, RenderMode } from "../sim/Simulation";
import {
  VEHICLES,
  VEHICLE_LAMP_LABELS,
  getVehicle,
  type CabinLightTech,
  type CameraView,
  type DashDesign,
  type DashPlacement,
  type HeadlightMode,
  type VehicleLampState,
} from "../sim/vehicles";
import {
  createLampUnit,
  failureThresholdHours,
  getStreetLampSpec,
  getUnitSpec,
  isEmitterAlive,
  lampColorCss,
  lampCurrentAmps,
  lampPhaseLabel,
  lumenMaintenance,
  stepLamp,
  STREET_LAMP_SPECS,
  VEHICLE_LAMP_SPECS,
  type LampTech,
  type LampUnit,
  type StreetLampTech,
} from "../sim/lamps";
import { ROAD_PRESETS, type FixtureConfig, type RoadPreset } from "../sim/roadgen";
import type { LampSchedule } from "../sim/world";
import { mulberry32 } from "../sim/rng";
import { BulbViewer } from "./BulbViewer";
import {
  Badge,
  Button,
  Field,
  ProgressBar,
  Section,
  SegmentedTabs,
  Select,
  Stat,
  Swatch,
  TextInput,
  Slider,
  formatHours,
  lampTone,
  phaseTone,
} from "./kit";

export type TabId = "vehicle" | "lights" | "cabin" | "world" | "bulbs" | "service";

export interface BulbInspectTarget {
  source: "vehicle" | "street" | "bench";
  vehicleKey?: keyof VehicleLampState;
  streetLampId?: string;
  streetHeadIndex?: number;
  benchId?: string;
}

export const TABS: { id: TabId; label: string; Icon: typeof Car }[] = [
  { id: "vehicle", label: "Vehicle", Icon: Car },
  { id: "lights", label: "Lighting", Icon: Sun },
  { id: "cabin", label: "Cabin", Icon: Volume2 },
  { id: "world", label: "World", Icon: Globe },
  { id: "bulbs", label: "Bulbs", Icon: Lightbulb },
  { id: "service", label: "Service", Icon: Wrench },
];

export function Panels({
  tab,
  sim,
  snap,
  inspectTarget,
  onInspectBulb,
}: {
  tab: TabId;
  sim: Simulation;
  snap: Snapshot;
  inspectTarget: BulbInspectTarget;
  onInspectBulb: (target: BulbInspectTarget) => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {tab === "vehicle" && <VehicleWorkspace sim={sim} snap={snap} onInspectBulb={onInspectBulb} />}
      {tab === "lights" && <LightsWorkspace sim={sim} snap={snap} onInspectBulb={onInspectBulb} />}
      {tab === "cabin" && <CabinWorkspace sim={sim} snap={snap} onInspectBulb={onInspectBulb} />}
      {tab === "world" && <WorldWorkspace sim={sim} snap={snap} onInspectBulb={onInspectBulb} />}
      {tab === "bulbs" && <BulbsWorkspace sim={sim} snap={snap} target={inspectTarget} onChangeTarget={onInspectBulb} />}
      {tab === "service" && <ServiceWorkspace sim={sim} snap={snap} onInspectBulb={onInspectBulb} />}
    </div>
  );
}

interface WorkspaceProps {
  sim: Simulation;
  snap: Snapshot;
  onInspectBulb: (target: BulbInspectTarget) => void;
}

// ============================================================================
// 1. VEHICLE WORKSPACE (Garage + Driving Controls)
// ============================================================================

function VehicleWorkspace({ sim, snap, onInspectBulb }: WorkspaceProps) {
  const [sub, setSub] = useState<"garage" | "drive">("garage");
  return (
    <>
      <SegmentedTabs
        value={sub}
        onChange={setSub}
        items={[
          { id: "garage", label: `Garage (${VEHICLES.length})` },
          { id: "drive", label: "Driving & Controls" },
        ]}
      />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {sub === "garage" ? <GarageSub sim={sim} snap={snap} onInspectBulb={onInspectBulb} /> : <DriveSub sim={sim} snap={snap} />}
      </div>
    </>
  );
}

function GarageSub({ sim, snap, onInspectBulb }: WorkspaceProps) {
  const [techFilter, setTechFilter] = useState<"all" | "halogen" | "xenon" | "led" | "laser" | "matrix-led">("all");
  const selected = getVehicle(snap.vehicleId);
  const list = VEHICLES.filter((v) => techFilter === "all" || v.low.tech === techFilter || v.high.tech === techFilter);

  const techBadgeTone = (t: string): "default" | "warn" | "info" | "good" => {
    if (t === "laser") return "info";
    if (t === "led" || t === "matrix-led") return "good";
    if (t === "xenon") return "info";
    return "warn";
  };

  return (
    <>
      <Section
        title="Filter by headlamp tech"
        compact
        right={<span className="text-[10px] text-slate-500">{list.length} shown</span>}
      >
        <div className="grid grid-cols-6 gap-1">
          {(["all", "halogen", "xenon", "led", "laser", "matrix-led"] as const).map((f) => (
            <Button key={f} size="sm" active={techFilter === f} onClick={() => setTechFilter(f)}>
              {f === "all" ? "All" : f === "xenon" ? "HID" : f === "halogen" ? "Hal" : f === "matrix-led" ? "Matrix" : f.toUpperCase()}
            </Button>
          ))}
        </div>
      </Section>

      <Section title="Factory fleet" compact>
        <div className="space-y-1.5">
          {list.map((v) => {
            const isSel = v.id === snap.vehicleId;
            const paintHex = `#${v.paint.toString(16).padStart(6, "0")}`;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => sim.setVehicle(v.id)}
                className={`w-full cursor-pointer rounded-lg border p-2.5 text-left transition ${
                  isSel
                    ? "border-amber-400/65 bg-amber-400/12 shadow-sm"
                    : "border-white/10 bg-white/[0.025] hover:border-white/20 hover:bg-white/[0.06]"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/30 shadow-inner"
                      style={{ backgroundColor: paintHex }}
                      title={v.paintName}
                    />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-slate-100">{v.name}</div>
                      <div className="text-[10px] text-slate-400">
                        {v.category} · {v.year} · {v.drive.toUpperCase()} · {v.maxPowerKw} kW
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <Badge tone={techBadgeTone(v.high.tech === "laser" ? "laser" : v.low.tech)}>
                      {v.low.tech === v.high.tech ? v.low.tech.toUpperCase() : `${v.low.tech.toUpperCase()}+${v.high.tech.toUpperCase()}`}
                    </Badge>
                  </div>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1 text-[9px] text-slate-400">
                  <span className="rounded bg-black/35 px-1.5 py-0.5">{v.low.optic}</span>
                  <span className="rounded bg-black/35 px-1.5 py-0.5">{v.simultaneousLowHigh ? "Low+High OK" : "H4 Interlock"}</span>
                  {v.fog && (
                    <span className="rounded bg-black/35 px-1.5 py-0.5">
                      {v.fogColor === "yellow" ? "Yellow Fog" : "Fog"}
                    </span>
                  )}
                  {v.drl && <span className="rounded bg-black/35 px-1.5 py-0.5">DRL</span>}
                  {v.tail.sequential && <span className="rounded bg-black/35 px-1.5 py-0.5">Seq LED</span>}
                </div>
              </button>
            );
          })}
        </div>
      </Section>

      <Section
        title="Factory specification"
        right={
          <Button
            size="sm"
            variant="info"
            onClick={() => onInspectBulb({ source: "vehicle", vehicleKey: "lowLeft" })}
          >
            <Lightbulb className="h-3 w-3" /> 3D Bulb
          </Button>
        }
      >
        <div className="space-y-2 text-[11px]">
          <div className="rounded-md border border-white/8 bg-black/30 p-2">
            <div className="flex items-center justify-between font-medium text-amber-200">
              <span>Low · {selected.low.bulbCode}</span>
              <span className="font-mono text-[10px] text-slate-400">{selected.low.cct} K</span>
            </div>
            <p className="mt-0.5 leading-relaxed text-slate-400">{selected.low.description}</p>
          </div>
          <div className="rounded-md border border-white/8 bg-black/30 p-2">
            <div className="flex items-center justify-between font-medium text-sky-200">
              <span>High · {selected.high.bulbCode}</span>
              <span className="font-mono text-[10px] text-slate-400">{selected.high.reachMeters} m</span>
            </div>
            <p className="mt-0.5 leading-relaxed text-slate-400">{selected.high.description}</p>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <Stat label="Low / High Flux" value={`${selected.low.lumens} / ${selected.high.lumens} lm`} />
            <Stat label="Lamp Height" value={`${selected.headlampY.toFixed(2)} m`} />
            <Stat label="Factory Aim" value={`${selected.factoryAimDownPercent}% down`} />
            <Stat label="ACC / RUN Volts" value={`${selected.batteryVolts} / ${selected.electricalVolts} V`} />
            <Stat label="Low+High Circuit" value={selected.simultaneousLowHigh ? "Dual OK" : "High only"} tone={selected.simultaneousLowHigh ? "good" : "warn"} />
            <Stat label="Rear Assembly" value={`${selected.tail.tech.toUpperCase()} ${selected.tail.design}`} />
            <Stat label="Mass / Power" value={`${selected.massKg} kg · ${selected.maxPowerKw} kW`} />
            <Stat label="Paint Finish" value={selected.paintName} />
          </div>
          <p className="text-[10px] leading-relaxed text-slate-500">
            <strong className="text-slate-400">Circuit:</strong> {selected.circuitNote} {selected.tail.description}
          </p>
        </div>
      </Section>
    </>
  );
}

function DriveSub({ sim, snap }: { sim: Simulation; snap: Snapshot }) {
  const views: { id: CameraView; label: string }[] = [
    { id: "driver", label: "Driver Seat" },
    { id: "bonnet", label: "Bonnet" },
    { id: "exterior", label: "Chase Cam" },
    { id: "orbit", label: "360° Orbit" },
    { id: "lamps", label: "Headlamp Close-Up" },
    { id: "rear", label: "Rear / Tail" },
  ];
  return (
    <>
      <Section
        title="Camera & test bay"
        right={
          <Button size="sm" variant="ghost" onClick={() => sim.resetLook()} title="Reset look & zoom (Z)">
            <RefreshCw className="h-3 w-3" /> Reset
          </Button>
        }
      >
        <div className="grid grid-cols-2 gap-1.5">
          {views.map((v) => (
            <Button key={v.id} size="sm" active={snap.cameraView === v.id} onClick={() => sim.setCameraView(v.id)}>
              {v.label}
            </Button>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-2 gap-1.5">
          <Button size="sm" variant={snap.atAimWall ? "primary" : "info"} onClick={() => sim.toggleAimingWall()}>
            <Crosshair className="h-3.5 w-3.5" />
            {snap.atAimWall ? "Exit Aim Wall" : "15m Aim Wall"}
          </Button>
          <Button size="sm" onClick={() => sim.respawnOnRoad()}>
            <Navigation className="h-3.5 w-3.5" />
            Nearest Road
          </Button>
        </div>
        <p className="mt-1.5 text-[10px] leading-relaxed text-slate-500">
          Drag view to look/orbit · Scroll wheel to zoom exterior/lamp views · Double-click or press Z to recenter.
        </p>
      </Section>

      <Section title="Ignition & electrical bus">
        <div className="grid grid-cols-2 gap-1.5">
          <Button active={!snap.engineRunning} onClick={() => sim.setEngineRunning(false)}>
            <Power className="h-3.5 w-3.5" /> ACC Battery
          </Button>
          <Button active={snap.engineRunning} onClick={() => sim.setEngineRunning(true)}>
            <Zap className="h-3.5 w-3.5" /> Engine RUN
          </Button>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-1.5">
          <Stat label="Bus Voltage" value={`${snap.systemVolts.toFixed(2)} V`} tone={snap.engineRunning ? "good" : "warn"} />
          <Stat label="Lighting Load" value={`${Math.round(snap.vehicleDrawWatts)} W`} />
        </div>
        <p className="mt-1.5 text-[10px] leading-relaxed text-slate-500">
          Switch between ACC battery and running alternator to observe tungsten halogen voltage response (flux ∝ V<sup>3.2</sup>) vs regulated Xenon HID and LED ballasts.
        </p>
      </Section>

      <Section title="Transmission & brakes">
        <div className="grid grid-cols-4 gap-1.5">
          {(["P", "R", "N", "D"] as const).map((g) => (
            <Button key={g} active={snap.gear === g} onClick={() => sim.trySetGear(g)}>
              {g}
            </Button>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-2 gap-1.5">
          <Button
            size="sm"
            variant={snap.handbrake ? "danger" : "default"}
            active={snap.handbrake}
            onClick={() => sim.setHandbrake(!snap.handbrake)}
          >
            Handbrake: {snap.handbrake ? "ON" : "OFF"}
          </Button>
          <Button size="sm" active={snap.autoReverse} onClick={() => sim.setAutoReverse(!snap.autoReverse)}>
            Auto-Rev: {snap.autoReverse ? "ON" : "OFF"}
          </Button>
        </div>
        <p className="mt-1.5 text-[10px] leading-relaxed text-slate-500">
          Gear shifts to R/P are speed-guarded. With Auto-Rev on, holding brake at a standstill in D selects R.
        </p>
      </Section>

      <Section title="Windshield wipers" right={<Badge tone={snap.wiperMode === "off" ? "default" : "info"}>{snap.wiperMode}</Badge>}>
        <div className="grid grid-cols-4 gap-1.5">
          {(["off", "intermittent", "slow", "fast"] as const).map((m) => (
            <Button key={m} size="sm" active={snap.wiperMode === m} onClick={() => sim.setWiperMode(m)}>
              {m === "intermittent" ? "Interm." : m[0].toUpperCase() + m.slice(1)}
            </Button>
          ))}
        </div>
        <p className="mt-1.5 text-[10px] leading-relaxed text-slate-500">
          Twin blades sweep the windshield. Rain switches them to intermittent automatically.
        </p>
      </Section>

      <Section title="Live chassis telemetry">
        <div className="grid grid-cols-3 gap-1.5">
          <Stat label="Lateral" value={`${snap.lateralG.toFixed(2)} g`} tone={Math.abs(snap.lateralG) > 0.65 ? "warn" : "default"} />
          <Stat label="Longit." value={`${snap.longitudinalG.toFixed(2)} g`} />
          <Stat label="Engine" value={`${Math.round(snap.rpm)} rpm`} />
          <Stat label="Front Slip" value={`${snap.slipFrontDeg.toFixed(1)}°`} />
          <Stat label="Rear Slip" value={`${snap.slipRearDeg.toFixed(1)}°`} />
          <Stat label="Grip μ" value={snap.surfaceMu.toFixed(2)} />
          <Stat label="Surface" value={snap.surface || "—"} />
          <Stat label="Odometer" value={`${((sim.vehicle?.odometer ?? 0) / 1000).toFixed(2)} km`} />
          <Stat label="Frame Rate" value={`${snap.fps} fps`} />
          <Stat label="Pitch" value={`${snap.suspPitchDeg >= 0 ? "+" : ""}${snap.suspPitchDeg.toFixed(2)}°`} />
          <Stat label="Roll" value={`${snap.suspRollDeg >= 0 ? "+" : ""}${snap.suspRollDeg.toFixed(2)}°`} />
          <Stat label="ABS" value={snap.absActive ? "ACTIVE" : "armed"} tone={snap.absActive ? "warn" : "good"} />
        </div>
      </Section>

      <Section title="Keyboard controls">
        <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-[10px]">
          <span className="text-amber-200">W / ↑</span><span className="font-sans text-slate-300">Accelerate</span>
          <span className="text-amber-200">S / ↓ / Space</span><span className="font-sans text-slate-300">Service brake</span>
          <span className="text-amber-200">A D / ← →</span><span className="font-sans text-slate-300">Steer left / right</span>
          <span className="text-amber-200">R / N / P / B</span><span className="font-sans text-slate-300">Guarded gears / D↔R toggle</span>
          <span className="text-amber-200">X</span><span className="font-sans text-slate-300">Parking handbrake</span>
          <span className="text-amber-200">I</span><span className="font-sans text-slate-300">Ignition ACC / Engine RUN</span>
          <span className="text-amber-200">L / G</span><span className="font-sans text-slate-300">Headlight mode / Hold flash-to-pass</span>
          <span className="text-amber-200">F</span><span className="font-sans text-slate-300">Front fog lamps</span>
          <span className="text-amber-200">Q / E / H</span><span className="font-sans text-slate-300">Left / Right signal / Hazard</span>
          <span className="text-amber-200">C / V / Z</span><span className="font-sans text-slate-300">Camera / Bulb close-up / Reset look</span>
          <span className="text-amber-200">T / Backspace</span><span className="font-sans text-slate-300">15m Aim Wall / Nearest road</span>
          <span className="text-amber-200">K / [ ]</span><span className="font-sans text-slate-300">Pause / Step time speed</span>
        </div>
      </Section>
    </>
  );
}

// ============================================================================
// 2. LIGHTING WORKSPACE (Vehicle Lighting & Live Independent L/R Circuits)
// ============================================================================

const LIGHT_MODES: { id: HeadlightMode; label: string; sub: string }[] = [
  { id: "off", label: "OFF", sub: "Main off" },
  { id: "parking", label: "PARKING", sub: "Position" },
  { id: "low", label: "LOW BEAM", sub: "Dipped" },
  { id: "high", label: "HIGH BEAM", sub: "Main" },
  { id: "low_high", label: "LOW + HIGH BEAM", sub: "Simultaneous dual-circuit" },
  { id: "auto", label: "AUTO", sub: "Ambient sensor" },
];

function LightsWorkspace({ sim, snap, onInspectBulb }: WorkspaceProps) {
  const spec = getVehicle(snap.vehicleId);
  const lamps = sim.vehicle?.lamps;

  const circuitRows: { key: keyof VehicleLampState; label: string; ratedLm: number }[] = [
    { key: "lowLeft", label: "Low Beam · L", ratedLm: spec.low.lumens },
    { key: "lowRight", label: "Low Beam · R", ratedLm: spec.low.lumens },
    { key: "highLeft", label: "High Beam · L", ratedLm: spec.high.lumens },
    { key: "highRight", label: "High Beam · R", ratedLm: spec.high.lumens },
    ...(spec.fog
      ? ([
          { key: "fogLeft", label: "Front Fog · L", ratedLm: spec.fogTech === "led" ? 950 : 750 },
          { key: "fogRight", label: "Front Fog · R", ratedLm: spec.fogTech === "led" ? 950 : 750 },
        ] as { key: keyof VehicleLampState; label: string; ratedLm: number }[])
      : []),
  ];

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <Section
        title="Matrix LED · Glare relief"
        right={
          <Badge tone={snap.matrixReliefOn ? "good" : "warn"}>
            {snap.matrixReliefOn ? "Auto relief ON" : "Relief OFF"}
          </Badge>
        }
      >
        <div className="grid grid-cols-2 gap-1.5">
          <Button size="sm" active={snap.matrixReliefOn} onClick={() => sim.setMatrixRelief(true)}>
            <Power className="h-3 w-3" /> Auto Relief
          </Button>
          <Button size="sm" active={!snap.matrixReliefOn} onClick={() => sim.setMatrixRelief(false)}>
            Full Beam
          </Button>
        </div>
        <div className="mt-1.5 text-[10px] text-zinc-400">
          {snap.matrixLed
            ? "84-pixel matrix: segments facing lit streetlight fixtures dim within 5 ms while the rest of the high beam stays at full output."
            : "Fitted to matrix-LED models (e.g. Veloce SF-23). Select one in the garage to see the segment controller live."}
        </div>
      </Section>
      <Section
        title="Master rotary switch"
        right={
          <Badge tone={snap.lowHighSupported ? "good" : "warn"}>
            {snap.lowHighSupported ? "Dual Circuit" : "H4 Interlock"}
          </Badge>
        }
      >
        <div className="grid grid-cols-2 gap-1.5">
          {LIGHT_MODES.map((m) => {
            const disabled = m.id === "auto" && !spec.autoHeadlights;
            return (
              <button
                key={m.id}
                type="button"
                disabled={disabled}
                onClick={() => sim.setHeadlightMode(m.id)}
                className={`cursor-pointer rounded-lg border px-2.5 py-2 text-left transition disabled:cursor-not-allowed disabled:opacity-35 ${
                  m.id === "low_high" ? "col-span-2" : ""
                } ${
                  snap.headlightMode === m.id
                    ? m.id === "high" || m.id === "low_high"
                      ? "border-sky-400/75 bg-sky-500/20 text-sky-100"
                      : "border-amber-400/75 bg-amber-400/18 text-amber-100"
                    : "border-white/10 bg-white/[0.03] text-slate-200 hover:bg-white/[0.08]"
                }`}
              >
                <div className="text-[11px] font-semibold tracking-wide">{m.label}</div>
                <div className="text-[9px] text-slate-400">
                  {m.id === "auto" && !spec.autoHeadlights
                    ? "Not factory equipped"
                    : m.id === "low_high" && !spec.simultaneousLowHigh
                      ? "Factory interlock: cuts low when high active"
                      : m.sub}
                </div>
              </button>
            );
          })}
        </div>

        {/* Momentary Flash-to-Pass stalk control */}
        <button
          type="button"
          className={`mt-2 flex w-full cursor-pointer select-none items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition touch-none ${
            snap.flashToPass
              ? "border-sky-300 bg-sky-400/35 text-white"
              : "border-sky-400/30 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20"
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
          <Sparkles className="h-3.5 w-3.5" />
          Hold: Flash-to-Pass (G)
        </button>

        <div className="mt-2 flex flex-wrap gap-1">
          <Badge tone={snap.lowBeamOn ? "good" : "default"}>LOW: {snap.lowBeamOn ? "ENERGIZED" : "OFF"}</Badge>
          <Badge tone={snap.highBeamOn ? "info" : "default"}>HIGH: {snap.highBeamOn ? "ENERGIZED" : "OFF"}</Badge>
          {spec.drl && <Badge tone={snap.drlOn ? "good" : "default"}>DRL: {snap.drlOn ? (snap.lowBeamOn ? "DIM" : "ON") : "OFF"}</Badge>}
        </div>
      </Section>

      <Section title="Fog, signals & test shortcuts" compact>
        <div className="grid grid-cols-2 gap-1.5">
          <Button
            active={snap.fogOn}
            disabled={!spec.fog}
            onClick={() => sim.setFog(!snap.fogOn)}
          >
            {spec.fog ? (spec.fogColor === "yellow" ? "Yellow Fog Lamps" : "Front Fog Lamps") : "No Fog Fitted"}
          </Button>
          <Button active={snap.hazard} variant={snap.hazard ? "danger" : "default"} onClick={() => sim.setHazard(!snap.hazard)}>
            Hazard Warning
          </Button>
          <Button active={snap.leftSignal} onClick={() => sim.setTurn("left")}>◀ Left Signal</Button>
          <Button active={snap.rightSignal} onClick={() => sim.setTurn("right")}>Right Signal ▶</Button>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-1.5">
          <Button size="sm" variant={snap.atAimWall ? "primary" : "info"} onClick={() => sim.toggleAimingWall()}>
            <Crosshair className="h-3 w-3" /> {snap.atAimWall ? "Leave Aim Wall" : "Test on 15m Wall"}
          </Button>
          <Button size="sm" active={snap.cameraView === "lamps"} onClick={() => sim.toggleLampInspectionCamera()}>
            <Eye className="h-3 w-3" /> {snap.cameraView === "lamps" ? "Exit Close-Up" : "Inspect Lamps"}
          </Button>
        </div>
      </Section>

      <Section
        title="Live independent circuits (L / R)"
        right={<span className="font-mono text-[10px] text-slate-400">{snap.systemVolts.toFixed(1)}V · {Math.round(snap.vehicleDrawWatts)}W</span>}
      >
        <div className="space-y-1.5">
          {lamps &&
            circuitRows.map(({ key, label, ratedLm }) => {
              const u = lamps[key];
              if (!u) return null;
              const liveLm = Math.round(ratedLm * u.output);
              const amps = lampCurrentAmps(u);
              const color = lampColorCss(u);
              return (
                <div key={key} className="rounded-md border border-white/8 bg-black/30 p-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Swatch color={u.output > 0.02 ? color : "#1e242c"} glow={u.output > 0.08} />
                      <span className="truncate text-[11px] font-medium text-slate-100">{label}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <Badge tone={phaseTone(u.phase)}>{lampPhaseLabel(u)}</Badge>
                      <button
                        type="button"
                        title="Inspect this live bulb in 3D"
                        onClick={() => onInspectBulb({ source: "vehicle", vehicleKey: key })}
                        className="cursor-pointer rounded border border-white/10 bg-white/5 p-1 text-slate-300 hover:border-amber-400/50 hover:text-amber-200"
                      >
                        <Lightbulb className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-1.5 grid grid-cols-4 gap-1 font-mono text-[9.5px] text-slate-400">
                    <span>{liveLm} lm</span>
                    <span>{u.output > 0.01 ? `${u.effectiveCct} K` : "—"}</span>
                    <span>{amps.toFixed(1)} A</span>
                    <span>{Math.round(u.tempC)}°C</span>
                  </div>
                  {u.totalEmitters > 1 && (
                    <div className="mt-1 flex items-center gap-1 text-[9px] text-slate-500">
                      <span>Dies:</span>
                      {Array.from({ length: u.totalEmitters }).map((_, idx) => {
                        const alive = isEmitterAlive(u, idx);
                        return (
                          <span
                            key={idx}
                            className={`h-1.5 w-2 rounded-xs ${
                              !alive ? "bg-red-900/70" : u.output > 0.05 ? "bg-sky-300" : "bg-amber-400/50"
                            }`}
                          />
                        );
                      })}
                      <span className="ml-auto font-mono">{u.activeEmitters}/{u.totalEmitters}</span>
                    </div>
                  )}
                </div>
              );
            })}
        </div>
        <p className="mt-2 text-[10px] leading-relaxed text-slate-500">
          Every left &amp; right bulb tracks hours, color shift, thermal ramp, and failures independently. Equipment controls only — zero arbitrary brightness or beam overrides.
        </p>
      </Section>
    </div>
  );
}

// ============================================================================
// 3. WORLD WORKSPACE (Streetlights | Schedule | Map | Environment)
// ============================================================================

const TECHS: StreetLampTech[] = ["led", "hps", "lps", "hpmv", "fluorescent", "incandescent"];
const TECH_SWATCH: Record<StreetLampTech, string> = {
  led: "#eef6ff",
  hps: "#ff9b3a",
  lps: "#ffa60c",
  hpmv: "#bff8e6",
  fluorescent: "#e0f7f0",
  incandescent: "#ffbe76",
};
const FIXTURES: { id: FixtureConfig; label: string }[] = [
  { id: "single-long", label: "Single head · long arm (10 m)" },
  { id: "single-short", label: "Single head · short arm (8 m)" },
  { id: "twin-long", label: "Twin head · long arms (10 m)" },
  { id: "twin-short", label: "Twin head · short arms (8 m)" },
];

function WorldWorkspace({ sim, snap, onInspectBulb }: WorkspaceProps) {
  const [sub, setSub] = useState<"lamps" | "schedule" | "map" | "env">("lamps");
  return (
    <>
      <SegmentedTabs
        value={sub}
        onChange={setSub}
        items={[
          { id: "lamps", label: "Lamps" },
          { id: "schedule", label: "Schedule" },
          { id: "map", label: "Map" },
          { id: "env", label: "Sky" },
        ]}
      />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {sub === "lamps" && <StreetlightSub sim={sim} snap={snap} onInspectBulb={onInspectBulb} />}
        {sub === "schedule" && <ScheduleSub sim={sim} snap={snap} />}
        {sub === "map" && <MapSub sim={sim} snap={snap} />}
        {sub === "env" && <EnvironmentSub sim={sim} snap={snap} />}
      </div>
    </>
  );
}

function StreetlightSub({ sim, snap, onInspectBulb }: WorkspaceProps) {
  const [tech, setTech] = useState<StreetLampTech>("hps");
  const [fixture, setFixture] = useState<FixtureConfig>("single-long");
  const selected = sim.getSelectedLamp();
  const spec = getStreetLampSpec(tech);

  return (
    <>
      <Section title="Install luminaire">
        <div className="space-y-2">
          <div className="grid grid-cols-3 gap-1">
            {TECHS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  setTech(t);
                  if (snap.placement) sim.setPlacementMode(t, fixture);
                }}
                className={`flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1.5 text-[11px] font-medium transition ${
                  tech === t
                    ? "border-amber-400/70 bg-amber-400/15 text-amber-100"
                    : "border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.08]"
                }`}
              >
                <Swatch color={TECH_SWATCH[t]} glow={tech === t} />
                <span>{getStreetLampSpec(t).shortLabel}</span>
              </button>
            ))}
          </div>
          <Field label="Fixture configuration">
            <Select
              value={fixture}
              onChange={(e) => {
                const next = e.target.value as FixtureConfig;
                setFixture(next);
                if (snap.placement) sim.setPlacementMode(tech, next);
              }}
            >
              {FIXTURES.map((f) => (
                <option key={f.id} value={f.id}>{f.label}</option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-1.5">
            <Stat label="Flux / head" value={`${spec.lumens.toLocaleString()} lm`} />
            <Stat label="Power / Eff." value={`${spec.watts} W · ${spec.efficacy} lm/W`} />
            <Stat label="Warm-Up" value={spec.warmupSeconds === 0 ? "Instant" : `${spec.warmupSeconds} s`} />
            <Stat label="Restrike" value={spec.restrikeSeconds === 0 ? "Instant" : `${spec.restrikeSeconds} s`} />
          </div>
          <p className="text-[10px] leading-relaxed text-slate-400">{spec.description}</p>
          <Button
            variant={snap.placement ? "primary" : "info"}
            className="w-full"
            onClick={() => sim.setPlacementMode(snap.placement ? null : tech, fixture)}
          >
            {snap.placement ? "Placing — click ground in 3D (Esc to stop)" : `Place ${spec.shortLabel} Fixture`}
          </Button>
        </div>
      </Section>

      <Section title="Selected fixture">
        {selected ? (
          <div className="space-y-2">
            <div className="flex items-start justify-between gap-2 text-[11px]">
              <div className="min-w-0">
                <div className="truncate font-mono text-slate-100">{selected.id}</div>
                <div className="text-slate-400">
                  {getStreetLampSpec(selected.tech).label} · {selected.fixture}
                </div>
                <div className="text-[10px] text-slate-500">Group: {selected.group} · Sched: {selected.schedule.mode}</div>
              </div>
              <Button size="sm" variant="ghost" onClick={() => sim.driveToSelectedLamp()} title="Park next to this pole">
                <Navigation className="h-3.5 w-3.5" />
              </Button>
            </div>
            <div className="grid grid-cols-4 gap-1">
              <Button size="sm" onClick={() => sim.rotateSelected(-Math.PI / 12)} title="Rotate -15°"><RotateCcw className="h-3 w-3" /> 15°</Button>
              <Button size="sm" onClick={() => sim.rotateSelected(Math.PI / 12)} title="Rotate +15°">15° <RotateCw className="h-3 w-3" /></Button>
              <Button size="sm" onClick={() => sim.rotateSelected(Math.PI / 2)} title="Rotate +90°">90°</Button>
              <Button size="sm" onClick={() => sim.duplicateSelected()} title="Duplicate fixture"><Copy className="h-3 w-3" /></Button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <Button size="sm" active={snap.repositioning} onClick={() => sim.startMoveSelected()}>
                <Move className="h-3 w-3" /> {snap.repositioning ? "Click ground…" : "Reposition"}
              </Button>
              <Button size="sm" variant="danger" onClick={() => sim.removeSelected()}>
                <Trash2 className="h-3 w-3" /> Remove
              </Button>
            </div>
            <div className="space-y-1.5">
              {selected.heads.map((h, i) => (
                <div key={h.id} className="rounded-md border border-white/8 bg-black/30 p-2 text-[11px]">
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5">
                      <Swatch color={h.output > 0.02 ? lampColorCss(h) : "#1e242c"} glow={h.output > 0.08} />
                      <span className="font-medium text-slate-200">Head {i + 1}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <Badge tone={phaseTone(h.phase)}>{lampPhaseLabel(h)}</Badge>
                      <button
                        type="button"
                        title="Inspect this bulb in 3D"
                        onClick={() => onInspectBulb({ source: "street", streetLampId: selected.id, streetHeadIndex: i })}
                        className="cursor-pointer rounded border border-white/10 bg-white/5 p-1 text-slate-300 hover:border-amber-400/50 hover:text-amber-200"
                      >
                        <Lightbulb className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-400">
                    <span>{formatHours(h.hours)}</span>
                    <span>{Math.round(h.output * 100)}% flux</span>
                    <span>{h.energyKwh.toFixed(1)} kWh</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-[11px] leading-relaxed text-slate-500">
            Click any streetlight pole in the 3D scene to highlight &amp; inspect it. Nearby &amp; selected fixtures render detailed 3D internal bulbs under their refractor bowls.
          </p>
        )}
      </Section>
    </>
  );
}

function ScheduleSub({ sim, snap }: { sim: Simulation; snap: Snapshot }) {
  const [group, setGroup] = useState("*");
  const [mode, setMode] = useState<LampSchedule["mode"]>("dusk_dawn");
  const [onTime, setOnTime] = useState("18:00");
  const [offTime, setOffTime] = useState("06:00");
  const [manualOn, setManualOn] = useState(true);
  const selected = sim.getSelectedLamp();
  const schedule: LampSchedule = { mode, onTime, offTime, manualOn };
  const groups = ["*", ...sim.getLampGroups()];
  void snap;

  return (
    <>
      <Section title="Streetlight schedules">
        <div className="space-y-2.5">
          <Field label="Target group">
            <Select value={group} onChange={(e) => setGroup(e.target.value)}>
              {groups.map((g) => (
                <option key={g} value={g}>{g === "*" ? "All streetlights (entire map)" : g}</option>
              ))}
            </Select>
          </Field>
          <Field label="Operating rule">
            <Select value={mode} onChange={(e) => setMode(e.target.value as LampSchedule["mode"])}>
              <option value="dusk_dawn">Automatic dusk-to-dawn (photocell)</option>
              <option value="schedule">Scheduled ON / OFF (clock)</option>
              <option value="manual">Manual override ON / OFF</option>
              <option value="always">Permanently ON (24 h test)</option>
            </Select>
          </Field>
          {mode === "schedule" && (
            <div className="grid grid-cols-2 gap-1.5">
              <Field label="Activate at">
                <TextInput type="time" value={onTime} onChange={(e) => setOnTime(e.target.value)} />
              </Field>
              <Field label="Deactivate at">
                <TextInput type="time" value={offTime} onChange={(e) => setOffTime(e.target.value)} />
              </Field>
            </div>
          )}
          {mode === "manual" && (
            <div className="grid grid-cols-2 gap-1.5">
              <Button active={manualOn} onClick={() => setManualOn(true)}>Force ON</Button>
              <Button active={!manualOn} onClick={() => setManualOn(false)}>Force OFF</Button>
            </div>
          )}
          <div className="grid grid-cols-2 gap-1.5 pt-1">
            <Button variant="primary" onClick={() => sim.setGroupSchedule(group, schedule)}>Apply to Group</Button>
            <Button disabled={!selected} onClick={() => selected && sim.setLampSchedule(selected.id, schedule)}>
              Apply to Selected
            </Button>
          </div>
          {selected && (
            <div className="rounded bg-black/30 px-2 py-1 font-mono text-[10px] text-slate-400">
              Selected: {selected.id} (currently {selected.schedule.mode})
            </div>
          )}
        </div>
      </Section>

      <Section title="Quick photocell & warmup test">
        <div className="grid grid-cols-2 gap-1.5">
          <Button
            size="sm"
            onClick={() => {
              sim.setGroupSchedule("*", { mode: "manual", onTime: "18:00", offTime: "06:00", manualOn: false });
              sim.notify("All streetlights turned OFF. Toggle back ON to watch cold/hot discharge restrike!", "info");
            }}
          >
            All Lamps OFF
          </Button>
          <Button
            size="sm"
            variant="info"
            onClick={() => {
              sim.setGroupSchedule("*", { mode: "manual", onTime: "18:00", offTime: "06:00", manualOn: true });
              sim.notify("All streetlights energized — set speed to 10× to watch LPS crimson & HPS amber warm-up!", "info");
            }}
          >
            All Lamps ON
          </Button>
          <Button
            size="sm"
            className="col-span-2"
            onClick={() => sim.setGroupSchedule("*", { mode: "dusk_dawn", onTime: "18:00", offTime: "06:00", manualOn: false })}
          >
            Restore Automatic Dusk-to-Dawn
          </Button>
        </div>
      </Section>
    </>
  );
}

function MapSub({ sim, snap }: { sim: Simulation; snap: Snapshot }) {
  const [seed, setSeed] = useState(snap.seed);
  const [preset, setPreset] = useState<RoadPreset>(snap.preset);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => setSeed(snap.seed), [snap.seed]);
  useEffect(() => setPreset(snap.preset), [snap.preset]);

  const download = () => {
    const json = sim.save();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `lumina-drive-${snap.seed}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const importFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => sim.load(String(reader.result));
    reader.readAsText(file);
  };

  return (
    <>
      <Section title="Deterministic road generator">
        <div className="space-y-2">
          <Field label="World seed (identical seeds match identically)">
            <div className="flex gap-1.5">
              <TextInput value={seed} onChange={(e) => setSeed(e.target.value)} spellCheck={false} />
              <Button onClick={() => sim.randomizeSeed()} title="Randomize & generate">
                <Shuffle className="h-3.5 w-3.5" />
              </Button>
            </div>
          </Field>
          <Field label="Road preset">
            <Select value={preset} onChange={(e) => setPreset(e.target.value as RoadPreset)}>
              {Object.entries(ROAD_PRESETS).map(([id, p]) => (
                <option key={id} value={id}>{p.label}</option>
              ))}
            </Select>
          </Field>
          <p className="text-[10px] leading-relaxed text-slate-400">{ROAD_PRESETS[preset].description}</p>
          <Field label="Environment density">
            <Select value={snap.environmentDensity} onChange={(e) => sim.setEnvironmentDensity(Number(e.target.value))}>
              <option value={0.5}>Low — sparse buildings &amp; foliage</option>
              <option value={1}>Normal — preset default</option>
              <option value={1.5}>High — dense development</option>
            </Select>
          </Field>
          <Button variant="primary" className="w-full" onClick={() => sim.generate(seed, preset)}>
            Generate / Regenerate Network
          </Button>
        </div>
      </Section>

      <Section title="Network summary" compact>
        <div className="grid grid-cols-3 gap-1.5">
          <Stat label="Roads" value={sim.network?.edges.length ?? 0} />
          <Stat label="Junctions" value={sim.network?.nodes.length ?? 0} />
          <Stat label="Buildings" value={sim.network?.buildings.length ?? 0} />
          <Stat label="Props/Trees" value={sim.network?.props.length ?? 0} />
          <Stat label="Poles" value={sim.world?.streetlights.length ?? 0} />
          <Stat label="Lamp Heads" value={snap.lampTotal} />
        </div>
      </Section>

      <Section title="Session persistence">
        <div className="grid grid-cols-2 gap-1.5">
          <Button size="sm" onClick={() => sim.save()}><Save className="h-3 w-3" /> Save Local</Button>
          <Button size="sm" onClick={() => sim.load()}><FolderOpen className="h-3 w-3" /> Load Local</Button>
          <Button size="sm" onClick={download}><Download className="h-3 w-3" /> Export JSON</Button>
          <Button size="sm" onClick={() => fileRef.current?.click()}><Upload className="h-3 w-3" /> Import JSON</Button>
        </div>
        <input ref={fileRef} type="file" accept="application/json" className="hidden" onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
        <p className="mt-1.5 text-[10px] text-slate-500">
          Persists seed, placed streetlights, schedules, independent L/R bulb aging, energy totals, failures, and vehicle selection.
        </p>
      </Section>
    </>
  );
}

function EnvironmentSub({ sim, snap }: { sim: Simulation; snap: Snapshot }) {
  const [clock, setClock] = useState(snap.timeLabel);
  useEffect(() => setClock(snap.timeLabel), [snap.timeLabel]);
  const presets: { label: string; h: number; m: number }[] = [
    { label: "Dawn 05:45", h: 5, m: 45 },
    { label: "Noon 12:00", h: 12, m: 0 },
    { label: "Golden 17:20", h: 17, m: 20 },
    { label: "Dusk 18:15", h: 18, m: 15 },
    { label: "Night 21:30", h: 21, m: 30 },
    { label: "Midn. 00:00", h: 0, m: 0 },
  ];
  return (
    <>
      <Section title="Clock & solar presets">
        <div className="flex items-end gap-1.5">
          <Field label={`Day ${snap.day} · HH:MM`}>
            <TextInput type="time" value={clock} onChange={(e) => setClock(e.target.value)} />
          </Field>
          <Button
            onClick={() => {
              const [h, m] = clock.split(":").map(Number);
              if (Number.isFinite(h) && Number.isFinite(m)) sim.setTimeOfDay(h, m);
            }}
          >
            Set
          </Button>
        </div>
        <div className="mt-2 grid grid-cols-3 gap-1">
          {presets.map((p) => (
            <Button key={p.label} size="sm" onClick={() => sim.setTimeOfDay(p.h, p.m)}>{p.label}</Button>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-3 gap-1">
          <Button size="sm" variant="ghost" onClick={() => sim.stepMinutes(1)}>+1 min</Button>
          <Button size="sm" variant="ghost" onClick={() => sim.stepMinutes(15)}>+15 min</Button>
          <Button size="sm" variant="ghost" onClick={() => sim.stepMinutes(60)}>+1 hr</Button>
        </div>
      </Section>

      <Section title="Weather conditions">
        <div className="grid grid-cols-4 gap-1">
          {(["clear", "cloudy", "rain", "fog"] as Weather[]).map((w) => (
            <Button key={w} size="sm" active={snap.weather === w} onClick={() => sim.setWeather(w)}>
              {w[0].toUpperCase() + w.slice(1)}
            </Button>
          ))}
        </div>
        <p className="mt-1.5 text-[10px] leading-relaxed text-slate-500">
          Rain lowers tyre grip (μ 1.06 → 0.72) and creates glossy wet tyre-track reflections. Fog increases atmospheric Tyndall beam scatter, revealing high-beam backscatter vs low-lying fog lamps.
        </p>
      </Section>

      <Section title="Traffic rules">
        <div className="grid grid-cols-2 gap-1.5">
          <Button size="sm" active={snap.trafficSide === "right"} onClick={() => sim.setTrafficSide("right")}>
            Right-Hand (RHT)
          </Button>
          <Button size="sm" active={snap.trafficSide === "left"} onClick={() => sim.setTrafficSide("left")}>
            Left-Hand (LHT)
          </Button>
        </div>
        <p className="mt-1.5 text-[10px] text-slate-500">
          Flips the factory asymmetric low-beam kerb kick (`__/` vs `\__`).
        </p>
      </Section>

      <Section title="Render resolution">
        <div className="grid grid-cols-3 gap-1">
          {(["auto", "performance", "quality"] as RenderMode[]).map((m) => (
            <Button key={m} size="sm" active={snap.renderMode === m} onClick={() => sim.setRenderMode(m)}>
              {m[0].toUpperCase() + m.slice(1)}
            </Button>
          ))}
        </div>
        <p className="mt-1.5 text-[10px] text-slate-500">
          Active render scale: <span className="font-mono text-slate-300">{Math.round(snap.renderScale * 100)}%</span>. Resolution only — photometry and lamp physics are unchanged.
        </p>
      </Section>

      <Section title="Photometric environment" compact>
        <div className="grid grid-cols-2 gap-1.5">
          <Stat label="Ambient" value={`${(snap.ambient * 100).toFixed(1)}%`} />
          <Stat label="Sun Elev." value={`${(Math.sin(((sim.timeMinutes - 360) / 720) * Math.PI) * 90).toFixed(0)}°`} />
          <Stat label="Night Factor" value={`${(sim.nightFactor * 100).toFixed(0)}%`} />
          <Stat label="Exposure" value={`${sim.exposure >= 10 ? sim.exposure.toFixed(0) : sim.exposure.toFixed(2)}×`} />
        </div>
      </Section>
    </>
  );
}

// ============================================================================
// 4. BULBS WORKSPACE — Interactive 3D Light Bulb Laboratory!
// ============================================================================

const BENCH_CATALOG: { id: string; tech: LampTech; domain: "vehicle" | "street"; label: string }[] = [
  { id: "v-halogen", tech: "halogen", domain: "vehicle", label: "H4 Halogen (55/60W)" },
  { id: "v-xenon", tech: "xenon", domain: "vehicle", label: "D2S Xenon HID (35W)" },
  { id: "v-led", tech: "led", domain: "vehicle", label: "Auto Matrix LED (6-Die)" },
  { id: "v-laser", tech: "laser", domain: "vehicle", label: "Laser-Phosphor (450nm)" },
  { id: "s-led", tech: "led", domain: "street", label: "Roadway LED (12-Die)" },
  { id: "s-hps", tech: "hps", domain: "street", label: "SON-T HPS Sodium (150W)" },
  { id: "s-lps", tech: "lps", domain: "street", label: "SOX LPS U-Tube (90W)" },
  { id: "s-hpmv", tech: "hpmv", domain: "street", label: "HQL Mercury Vapor (125W)" },
  { id: "s-fluor", tech: "fluorescent", domain: "street", label: "T8 Fluorescent (58W)" },
  { id: "s-inc", tech: "incandescent", domain: "street", label: "GLS Incandescent (150W)" },
];

function BulbsWorkspace({
  sim,
  snap,
  target,
  onChangeTarget,
}: {
  sim: Simulation;
  snap: Snapshot;
  target: BulbInspectTarget;
  onChangeTarget: (t: BulbInspectTarget) => void;
}) {
  const [cutaway, setCutaway] = useState(false);
  const [autoRotate, setAutoRotate] = useState(true);
  const [benchPower, setBenchPower] = useState(true);
  const [benchSpeed, setBenchSpeed] = useState<1 | 10 | 60>(10);
  const [benchAge, setBenchAge] = useState<"new" | "mid" | "eol" | "failed">("new");
  const [, forceTick] = useState(0);

  const benchId = target.benchId ?? "v-xenon";
  const benchMeta = BENCH_CATALOG.find((b) => b.id === benchId) ?? BENCH_CATALOG[0];
  const benchUnitRef = useRef<LampUnit | null>(null);
  const benchRngRef = useRef(mulberry32(9001));

  // Build isolated reference bench lamp (never modifies persisted map/vehicle lamps!)
  useEffect(() => {
    const unit = createLampUnit(`bench-${benchMeta.id}`, benchMeta.tech, 777 + benchMeta.id.length * 31, benchMeta.domain);
    const thr = failureThresholdHours(unit);
    if (benchAge === "mid") {
      unit.electronicsAt = thr * 4;
      unit.hours = thr * 0.55;
    } else if (benchAge === "eol") {
      unit.electronicsAt = thr * 4;
      unit.hours = thr * 0.91;
    } else if (benchAge === "failed") {
      unit.hours = thr * 1.02;
      unit.failed =
        benchMeta.tech === "halogen" || benchMeta.tech === "incandescent"
          ? "filament"
          : benchMeta.tech === "led"
            ? "led_emitter"
            : benchMeta.tech === "laser"
              ? "phosphor"
              : "lamp";
    }
    benchUnitRef.current = unit;
    forceTick((n) => n + 1);
  }, [benchMeta.id, benchMeta.tech, benchMeta.domain, benchAge]);

  // Step the reference bench bulb live at ~30 Hz when on the bench sub-tab!
  useEffect(() => {
    if (target.source !== "bench") return;
    let last = performance.now();
    let uiAcc = 0;
    const id = setInterval(() => {
      const now = performance.now();
      const dt = Math.min(0.08, (now - last) / 1000);
      last = now;
      const u = benchUnitRef.current;
      if (!u) return;
      // Only accelerate discharge warmup meaningfully; keep incandescent/fluorescent observable!
      const isSlow = u.tech === "hps" || u.tech === "lps" || u.tech === "hpmv";
      const mult = isSlow ? benchSpeed : benchSpeed === 60 ? 4 : 1;
      stepLamp(u, dt * mult, benchPower, benchRngRef.current, { ambientTempC: 12 });
      uiAcc += dt;
      if (uiAcc > 0.14) {
        uiAcc = 0;
        forceTick((n) => n + 1);
      }
    }, 33);
    return () => clearInterval(id);
  }, [target.source, benchPower, benchSpeed]);

  const vehKeys = useMemo(() => {
    if (!sim.vehicle) return [] as (keyof VehicleLampState)[];
    return (Object.keys(sim.vehicle.lamps) as (keyof VehicleLampState)[]).filter((k) => sim.vehicle!.lamps[k] !== null);
  }, [sim.vehicle, snap.vehicleId]);

  const activeVehKey: keyof VehicleLampState =
    target.vehicleKey && sim.vehicle?.lamps[target.vehicleKey] ? target.vehicleKey : "lowLeft";
  const selectedStreet = sim.world?.getLamp(target.streetLampId ?? snap.selectedLampId ?? "") ?? sim.world?.streetlights[0] ?? null;
  const activeStreetHead = Math.min(target.streetHeadIndex ?? 0, Math.max(0, (selectedStreet?.heads.length ?? 1) - 1));

  const resolveUnit = (): LampUnit | null => {
    if (target.source === "bench") return benchUnitRef.current;
    if (target.source === "vehicle") return sim.vehicle?.lamps[activeVehKey] ?? null;
    return selectedStreet?.heads[activeStreetHead] ?? null;
  };

  const resolveSecondary = (): LampUnit | null => {
    if (target.source === "vehicle" && sim.vehicle && !sim.vehicle.spec.quadLamp) {
      if (activeVehKey === "lowLeft") return sim.vehicle.lamps.highLeft;
      if (activeVehKey === "lowRight") return sim.vehicle.lamps.highRight;
    }
    return null;
  };

  const unit = resolveUnit();
  const domain: "vehicle" | "street" =
    target.source === "bench" ? benchMeta.domain : target.source === "vehicle" ? "vehicle" : "street";
  const tech: LampTech = unit?.tech ?? benchMeta.tech;
  const spec =
    domain === "street" && tech in STREET_LAMP_SPECS
      ? STREET_LAMP_SPECS[tech as StreetLampTech]
      : domain === "vehicle" && tech in VEHICLE_LAMP_SPECS
        ? VEHICLE_LAMP_SPECS[tech as keyof typeof VEHICLE_LAMP_SPECS]
        : getUnitSpec(unit ?? createLampUnit("x", tech, 1, domain));

  return (
    <>
      <SegmentedTabs
        value={target.source}
        onChange={(src) =>
          onChangeTarget({
            ...target,
            source: src,
            vehicleKey: activeVehKey,
            streetLampId: selectedStreet?.id,
            streetHeadIndex: activeStreetHead,
            benchId,
          })
        }
        items={[
          { id: "bench", label: "Bench (10)" },
          { id: "vehicle", label: "My Car" },
          { id: "street", label: "Streetlight" },
        ]}
      />

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="p-3 pb-2">
          <BulbViewer
            tech={tech}
            domain={domain}
            getUnit={resolveUnit}
            getSecondaryUnit={resolveSecondary}
            cutaway={cutaway}
            autoRotate={autoRotate}
            label={`${spec.designation} · ${spec.baseType}`}
          />
          <div className="mt-2 flex items-center justify-between gap-1.5">
            <div className="flex gap-1">
              <Button size="sm" active={cutaway} onClick={() => setCutaway((v) => !v)}>
                Cutaway Glass
              </Button>
              <Button size="sm" active={autoRotate} onClick={() => setAutoRotate((v) => !v)}>
                Spin
              </Button>
            </div>
            {unit && (
              <div className="flex items-center gap-1.5">
                <Swatch color={unit.output > 0.02 ? lampColorCss(unit) : "#1e242c"} glow={unit.output > 0.08} />
                <Badge tone={phaseTone(unit.phase)}>{lampPhaseLabel(unit)}</Badge>
              </div>
            )}
          </div>
        </div>

        {target.source === "bench" && (
          <Section title="Reference test bench (isolated)" compact>
            <div className="space-y-2">
              <Field label="Bulb model">
                <Select
                  value={benchId}
                  onChange={(e) => {
                    onChangeTarget({ ...target, source: "bench", benchId: e.target.value });
                    setBenchPower(true);
                  }}
                >
                  <optgroup label="Automotive Headlamp Bulbs">
                    {BENCH_CATALOG.filter((b) => b.domain === "vehicle").map((b) => (
                      <option key={b.id} value={b.id}>{b.label}</option>
                    ))}
                  </optgroup>
                  <optgroup label="Streetlight Luminaire Lamps">
                    {BENCH_CATALOG.filter((b) => b.domain === "street").map((b) => (
                      <option key={b.id} value={b.id}>{b.label}</option>
                    ))}
                  </optgroup>
                </Select>
              </Field>
              <div className="grid grid-cols-3 gap-1.5">
                <Button
                  size="sm"
                  variant={benchPower ? "primary" : "default"}
                  onClick={() => setBenchPower((p) => !p)}
                >
                  <Power className="h-3 w-3" /> {benchPower ? "ON" : "OFF"}
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    const u = benchUnitRef.current;
                    if (u) {
                      u.warm = 0;
                      u.restrike = 0;
                      u.onSeconds = 0;
                      u.energized = false;
                      u.afterglow = 0;
                      setBenchPower(true);
                    }
                  }}
                >
                  Cold Strike
                </Button>
                <Select
                  value={benchSpeed}
                  onChange={(e) => setBenchSpeed(Number(e.target.value) as 1 | 10 | 60)}
                  title="Warm-up playback speed for slow discharge lamps"
                >
                  <option value={1}>1× speed</option>
                  <option value={10}>10× warm</option>
                  <option value={60}>60× warm</option>
                </Select>
              </div>
              <Field label="Reference specimen age">
                <div className="grid grid-cols-4 gap-1">
                  {(["new", "mid", "eol", "failed"] as const).map((st) => (
                    <Button key={st} size="sm" active={benchAge === st} onClick={() => setBenchAge(st)}>
                      {st === "new" ? "New" : st === "mid" ? "Mid" : st === "eol" ? "EOL" : "Failed"}
                    </Button>
                  ))}
                </div>
              </Field>
              <p className="text-[10px] leading-relaxed text-slate-500">
                Try <strong>Cold Strike</strong> on <strong>LPS</strong> (crimson neon → 589 nm amber), <strong>HPS</strong> (violet → peach → gold), <strong>Xenon HID</strong> (ice-blue flash; try EOL for pink!), <strong>T8 Fluorescent</strong> (cathode double-blink), or <strong>Cutaway Glass</strong> on <strong>HPMV</strong>.
              </p>
            </div>
          </Section>
        )}

        {target.source === "vehicle" && (
          <Section title={`Live bulb · ${snap.vehicleName}`} compact>
            <Field label="Select circuit">
              <Select
                value={activeVehKey}
                onChange={(e) =>
                  onChangeTarget({ ...target, source: "vehicle", vehicleKey: e.target.value as keyof VehicleLampState })
                }
              >
                {vehKeys.map((k) => {
                  const u = sim.vehicle!.lamps[k]!;
                  return (
                    <option key={k} value={k}>
                      {VEHICLE_LAMP_LABELS[k]} — {u.failed ? "FAILED" : lampPhaseLabel(u)}
                    </option>
                  );
                })}
              </Select>
            </Field>
            <p className="mt-1.5 text-[10px] text-slate-500">
              This is the real installed bulb in your car — switch lights on/off or toggle ignition ACC/RUN to inspect its live filament or arc response.
            </p>
          </Section>
        )}

        {target.source === "street" && (
          <Section title="Live streetlight bulb" compact>
            {selectedStreet ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="truncate font-mono text-slate-200">{selectedStreet.id}</span>
                  <span className="text-slate-400">{selectedStreet.group}</span>
                </div>
                {selectedStreet.heads.length > 1 && (
                  <div className="grid grid-cols-2 gap-1.5">
                    {selectedStreet.heads.map((_, idx) => (
                      <Button
                        key={idx}
                        size="sm"
                        active={activeStreetHead === idx}
                        onClick={() => onChangeTarget({ ...target, source: "street", streetLampId: selectedStreet.id, streetHeadIndex: idx })}
                      >
                        Head {idx + 1}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">Click any streetlight in the 3D scene to inspect its live lamp.</p>
            )}
          </Section>
        )}

        {unit && (
          <Section title="Live lamp telemetry" compact>
            <div className="grid grid-cols-3 gap-1.5">
              <Stat label="Output" value={`${Math.round(unit.output * 100)}%`} />
              <Stat label="Flux" value={`${Math.round(spec.lumens * unit.output)} lm`} />
              <Stat label="Temp." value={`${Math.round(unit.tempC)}°C`} />
              <Stat label="Spec CCT" value={`${spec.cct} K`} />
              <Stat label="Live CCT" value={unit.output > 0.01 ? `${unit.effectiveCct} K` : "—"} />
              <Stat label="CRI (Ra)" value={spec.cri} />
              <Stat label="Power" value={`${spec.watts} W`} />
              <Stat label="Current" value={`${lampCurrentAmps(unit).toFixed(2)} A`} />
              <Stat label="Efficacy" value={`${spec.efficacy} lm/W`} />
            </div>
            <div className="mt-2 space-y-1">
              <div className="flex justify-between text-[10px] text-slate-400">
                <span>Lumen maintenance ({formatHours(unit.hours)} / {formatHours(spec.ratedLifeHours)} rated)</span>
                <span className="font-mono text-slate-200">{(lumenMaintenance(unit) * 100).toFixed(0)}%</span>
              </div>
              <ProgressBar value={lumenMaintenance(unit)} color={unit.failed ? "#ef4444" : lampColorCss(unit)} />
            </div>
          </Section>
        )}

        <Section title="Physical anatomy & gear" compact>
          <div className="mb-1.5 text-[10px] text-slate-400">
            <strong className="text-slate-300">Control gear:</strong> {spec.controlGear}
          </div>
          <ul className="space-y-1 text-[10.5px] leading-snug text-slate-400">
            {spec.anatomy.map((line, i) => (
              <li key={i} className="flex gap-1.5">
                <span className="text-amber-400/70">•</span>
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </>
  );
}

// ============================================================================
// 5. SERVICE WORKSPACE — Maintenance, Lifespan Testing & Fleet Replacement
// ============================================================================

function ServiceWorkspace({ sim, snap, onInspectBulb }: WorkspaceProps) {
  const [filter, setFilter] = useState<"attention" | "failed" | "vehicle" | "street" | "all">("vehicle");
  const [query, setQuery] = useState("");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 900);
    return () => clearInterval(id);
  }, []);

  const rows = useMemo(() => {
    const base = filter === "attention" ? sim.maintenanceRows("degraded") : sim.maintenanceRows(filter);
    const q = query.trim().toLowerCase();
    return q ? base.filter((r) => r.location.toLowerCase().includes(q) || r.tech.toLowerCase().includes(q)) : base;
  }, [sim, tick, snap.vehicleId, snap.lampFailed, snap.vehicleLampFailed, filter, query]);

  const shown = rows.slice(0, 120);
  const totalFailed = snap.lampFailed + snap.vehicleLampFailed;

  const jumps: { label: string; run: () => void }[] = [
    { label: "+1h", run: () => sim.advanceHours(1) },
    { label: "+12h", run: () => sim.advanceHours(12) },
    { label: "+1d", run: () => sim.advanceDays(1) },
    { label: "+7d", run: () => sim.advanceDays(7) },
    { label: "+30d", run: () => sim.advanceDays(30) },
    { label: "+180d", run: () => sim.advanceDays(180) },
    { label: "+1yr", run: () => sim.advanceDays(365) },
  ];

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <Section
        title="Fleet health overview"
        compact
        right={
          totalFailed > 0 ? (
            <Button size="sm" variant="primary" onClick={() => sim.replaceAllFailed()}>
              Replace {totalFailed} Failed
            </Button>
          ) : (
            <Badge tone="good">All Operational</Badge>
          )
        }
      >
        <div className="grid grid-cols-3 gap-1.5">
          <Stat label="Street Heads" value={snap.lampTotal} />
          <Stat label="Failed" value={totalFailed} tone={totalFailed > 0 ? "bad" : "good"} />
          <Stat label="Aged / Deg." value={snap.lampDegraded} tone={snap.lampDegraded > 0 ? "warn" : "default"} />
          <Stat label="Vehicle Faults" value={snap.vehicleLampFailed} tone={snap.vehicleLampFailed > 0 ? "bad" : "default"} />
          <Stat label="Total Hours" value={formatHours(snap.lampHours)} />
          <Stat label="Street Energy" value={`${snap.totalStreetKwh >= 1000 ? `${(snap.totalStreetKwh / 1000).toFixed(1)} MWh` : `${snap.totalStreetKwh.toFixed(0)} kWh`}`} />
        </div>
      </Section>

      <Section
        title="Horn service"
        right={<Badge tone={snap.hornWear > 0.5 ? "bad" : snap.hornWear > 0.2 ? "warn" : "good"}>{snap.hornLabel}</Badge>}
      >
        <div className="flex items-center gap-2">
          <div className="flex-1">
            <ProgressBar value={snap.hornWear} color={snap.hornWear > 0.5 ? "#f87171" : "#fbbf24"} />
            <div className="mt-1 text-[10px] text-zinc-400">
              Wear {(snap.hornWear * 100).toFixed(0)}% — honk time ages the reed (detune, buzz, output loss).
            </div>
          </div>
          <Button size="sm" variant="primary" onClick={() => sim.serviceHorn()}>
            <Wrench className="h-3 w-3" /> Service Horn
          </Button>
        </div>
      </Section>

      <Section title="Discrete lifespan fast-forward" compact>
        <div className="grid grid-cols-7 gap-1">
          {jumps.map((j) => (
            <Button key={j.label} size="sm" className="px-1 text-[10px]" onClick={j.run}>
              {j.label}
            </Button>
          ))}
        </div>
        <p className="mt-1.5 text-[10px] leading-relaxed text-slate-500">
          Advances real operating hours strictly according to each lamp&apos;s active schedule and Weibull failure distribution (no arbitrary wear sliders).
        </p>
      </Section>

      <Section title={`Lamp inventory (${rows.length})`}>
        <div className="mb-2 grid grid-cols-2 gap-1.5">
          <Select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
            <option value="vehicle">Vehicle bulbs (L/R)</option>
            <option value="attention">Needs attention</option>
            <option value="failed">Failed only ({totalFailed})</option>
            <option value="street">All streetlights</option>
            <option value="all">All lamps</option>
          </Select>
          <TextInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search bulb / tech…" />
        </div>
        <div className="space-y-1.5">
          {shown.map((r) => (
            <MaintenanceRowView
              key={`${r.kind}-${r.id}-${r.headIndex}`}
              row={r}
              sim={sim}
              onInspect={() =>
                r.kind === "vehicle"
                  ? onInspectBulb({ source: "vehicle", vehicleKey: r.id as keyof VehicleLampState })
                  : onInspectBulb({ source: "street", streetLampId: r.id, streetHeadIndex: r.headIndex })
              }
            />
          ))}
          {rows.length === 0 && (
            <p className="rounded-md border border-white/5 bg-black/20 p-3 text-center text-[11px] text-slate-500">
              No lamps match this filter. Try advancing +30d or +1yr above to observe Weibull aging &amp; burnouts.
            </p>
          )}
          {rows.length > shown.length && (
            <p className="text-center text-[10px] text-slate-500">Showing first {shown.length} of {rows.length} — use search to filter.</p>
          )}
        </div>
      </Section>
    </div>
  );
}

function MaintenanceRowView({
  row,
  sim,
  onInspect,
}: {
  row: MaintenanceRow;
  sim: Simulation;
  onInspect: () => void;
}) {
  return (
    <div className="rounded-md border border-white/8 bg-black/30 p-2">
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <Swatch color={row.unit.output > 0.02 ? lampColorCss(row.unit) : "#1f242c"} glow={row.unit.output > 0.08} />
          <div className="min-w-0">
            <div className="truncate text-[11px] font-medium text-slate-100">{row.location}</div>
            <div className="text-[9.5px] text-slate-500">
              {row.tech} · {row.cycles} cycles · {row.phase}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Badge tone={lampTone(row.condition)}>{row.condition}</Badge>
          <button
            type="button"
            title="Inspect bulb in 3D"
            onClick={onInspect}
            className="cursor-pointer rounded border border-white/10 bg-white/5 p-1 text-slate-300 hover:border-amber-400/50 hover:text-amber-200"
          >
            <Lightbulb className="h-3 w-3" />
          </button>
        </div>
      </div>
      <div className="mt-1.5 grid grid-cols-4 gap-1 font-mono text-[9.5px] text-slate-400">
        <span><span className="text-slate-500">H:</span> {formatHours(row.hours)}</span>
        <span><span className="text-slate-500">Rem:</span> {row.failed ? "0" : formatHours(row.remaining)}</span>
        <span><span className="text-slate-500">Lm:</span> {row.lumens.toFixed(0)}%</span>
        <span><span className="text-slate-500">E:</span> {row.energyKwh.toFixed(1)}</span>
      </div>
      <div className="mt-1.5 grid grid-cols-3 gap-1">
        <Button size="sm" onClick={() => sim.replaceLamp(row, "lamp")}>
          {row.kind === "vehicle" ? "Bulb" : "Relamp"}
        </Button>
        <Button size="sm" onClick={() => sim.replaceLamp(row, "electronics")}>
          Gear/Driver
        </Button>
        <Button size="sm" onClick={() => sim.replaceLamp(row, "assembly")}>
          Assembly
        </Button>
      </div>
    </div>
  );
}

function CabinWorkspace({ sim, snap }: WorkspaceProps) {
  const [sub, setSub] = useState<"lights" | "dash" | "audio">("lights");
  return (
    <>
      <SegmentedTabs
        value={sub}
        onChange={setSub}
        items={[
          { id: "lights", label: "Cabin Lights" },
          { id: "dash", label: "Dashboard" },
          { id: "audio", label: "Speakers" },
        ]}
      />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {sub === "lights" ? <CabinLightsSub sim={sim} snap={snap} /> : sub === "dash" ? <CabinDashSub sim={sim} snap={snap} /> : <CabinAudioSub sim={sim} snap={snap} />}
      </div>
    </>
  );
}

const CABIN_TECHS: { id: CabinLightTech; label: string; note: string }[] = [
  { id: "incandescent", label: "Incand.", note: "2700 K tungsten filament — warm amber glow, slow fade" },
  { id: "halogen", label: "Halogen", note: "3000 K halogen capsule — brighter warm white" },
  { id: "led", label: "LED", note: "4600 K LED module — crisp cool light, instant" },
];

function CabinLightsSub({ sim, snap }: { sim: Simulation; snap: Snapshot }) {
  return (
    <>
      {[0, 1].map((i) => {
        const light = snap.cabinLights[i] ?? { on: false, tech: "incandescent" };
        return (
          <Section
            key={i}
            title={i === 0 ? "Dome light · switch 1" : "Map light · switch 2"}
            right={<Badge tone={light.on ? "good" : "default"}>{light.on ? "ON" : "OFF"}</Badge>}
          >
            <div className="grid grid-cols-2 gap-1.5">
              <Button size="sm" active={light.on} onClick={() => sim.setCabinLight(i, true)}>
                <Power className="h-3 w-3" /> On
              </Button>
              <Button size="sm" active={!light.on} onClick={() => sim.setCabinLight(i, false)}>
                Off
              </Button>
            </div>
            <div className="mt-2 text-[10px] text-zinc-400">Bulb technology</div>
            <div className="mt-1 grid grid-cols-3 gap-1">
              {CABIN_TECHS.map((t) => (
                <Button key={t.id} size="sm" active={light.tech === t.id} onClick={() => sim.setCabinLightTech(i, t.id)}>
                  {t.label}
                </Button>
              ))}
            </div>
            <div className="mt-1.5 text-[10px] text-zinc-500">
              {(CABIN_TECHS.find((t) => t.id === light.tech) ?? CABIN_TECHS[0]).note}
            </div>
          </Section>
        );
      })}
      <Section title="How it works" compact>
        <div className="text-[10px] text-zinc-400">
          Each lamp is on its own switch — the classic two-circuit dome/map arrangement. Swap bulbs per lamp: tungsten
          incandescent (slow warm-up, amber), halogen (brighter warm), or LED (instant cool white).
        </div>
      </Section>
    </>
  );
}

const DASH_PLACEMENTS: { id: DashPlacement; label: string; note: string }[] = [
  { id: "cluster", label: "Cluster", note: "Classic binnacle behind the wheel" },
  { id: "center-stack", label: "Center Stack", note: "Infotainment-style center placement" },
  { id: "dual-pods", label: "Dual Pods", note: "Twin gauge pods, sport layout" },
  { id: "pillar", label: "Pillar", note: "A-pillar mounted gauge cluster" },
];

const DASH_DESIGNS: { id: DashDesign; label: string }[] = [
  { id: "amber", label: "Amber" },
  { id: "green", label: "Green" },
  { id: "ice", label: "Ice" },
  { id: "oled", label: "OLED" },
  { id: "retro", label: "Retro" },
  { id: "sport", label: "Sport" },
];

function CabinDashSub({ sim, snap }: { sim: Simulation; snap: Snapshot }) {
  return (
    <>
      <Section title="Instrument placement" right={<Badge tone="info">{snap.dashPlacement}</Badge>}>
        <div className="grid grid-cols-2 gap-1">
          {DASH_PLACEMENTS.map((p) => (
            <Button key={p.id} size="sm" active={snap.dashPlacement === p.id} onClick={() => sim.setDashPlacement(p.id)}>
              {p.label}
            </Button>
          ))}
        </div>
        <div className="mt-1.5 text-[10px] text-zinc-500">
          {(DASH_PLACEMENTS.find((p) => p.id === snap.dashPlacement) ?? DASH_PLACEMENTS[0]).note}
        </div>
      </Section>
      <Section title="Cluster design" right={<Badge tone="info">{snap.dashDesign}</Badge>}>
        <div className="grid grid-cols-3 gap-1">
          {DASH_DESIGNS.map((d) => (
            <Button key={d.id} size="sm" active={snap.dashDesign === d.id} onClick={() => sim.setDashDesign(d.id)}>
              {d.label}
            </Button>
          ))}
        </div>
        <div className="mt-1.5 text-[10px] text-zinc-500">
          Retro = warm cream-on-charcoal analog look, Sport = red/white performance theme, plus the four digital eras.
        </div>
      </Section>
    </>
  );
}

function CabinAudioSub({ sim, snap }: { sim: Simulation; snap: Snapshot }) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const media = sim.cabinMediaState();
  const [volume, setVolume] = useState(70);
  const [bass, setBass] = useState(Math.round(media.bassBoostDb));
  const [subGain, setSubGain] = useState(0);
  const [wooferGain, setWooferGain] = useState(0);
  const [tweeterGain, setTweeterGain] = useState(0);
  const [xoverLo, setXoverLo] = useState(90);
  const [xoverHi, setXoverHi] = useState(2600);
  const levels = snap.audioLevels;
  return (
    <>
      <Section
        title="Cabin media"
        right={<Badge tone={media.playing ? "good" : "default"}>{media.playing ? "Playing" : "Stopped"}</Badge>}
      >
        <input
          ref={fileRef}
          type="file"
          accept="audio/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) sim.loadCabinMedia(f);
          }}
        />
        <div className="grid grid-cols-2 gap-1.5">
          <Button size="sm" variant="primary" onClick={() => fileRef.current?.click()}>
            <Upload className="h-3 w-3" /> Upload Media
          </Button>
          <Button size="sm" active={media.playing} onClick={() => sim.setCabinMediaPlaying(!media.playing)}>
            {media.playing ? "Pause" : "Play"}
          </Button>
        </div>
        <div className="mt-1.5 truncate text-[10px] text-zinc-400">
          {media.track ? `Track: ${media.track}` : "Upload a music file — playback routes through the 3-way cabin speakers."}
        </div>
      </Section>
      <Section title="Crossover & EQ">
        <div className="space-y-2">
          <Slider label="Volume" value={volume} min={0} max={100} suffix="%" onChange={(v) => { setVolume(v); sim.setCabinMediaVolume(v / 100); }} />
          <Slider label="Bass boost" value={bass} min={0} max={18} suffix=" dB" onChange={(v) => { setBass(v); sim.setCabinBassBoost(v); }} />
          <Slider label="Sub gain" value={subGain} min={-12} max={12} suffix=" dB" onChange={(v) => { setSubGain(v); sim.setCabinBandGain("sub", v); }} />
          <Slider label="Woofer gain" value={wooferGain} min={-12} max={12} suffix=" dB" onChange={(v) => { setWooferGain(v); sim.setCabinBandGain("woofer", v); }} />
          <Slider label="Tweeter gain" value={tweeterGain} min={-12} max={12} suffix=" dB" onChange={(v) => { setTweeterGain(v); sim.setCabinBandGain("tweeter", v); }} />
          <Slider label="Xover low" value={xoverLo} min={40} max={400} step={5} suffix=" Hz" onChange={(v) => { setXoverLo(v); sim.setCabinCrossover(v, xoverHi); }} />
          <Slider label="Xover high" value={xoverHi} min={800} max={12000} step={100} suffix=" Hz" onChange={(v) => { setXoverHi(v); sim.setCabinCrossover(xoverLo, v); }} />
        </div>
      </Section>
      <Section title="Cone excursion (sound physics)" compact>
        <div className="space-y-1.5">
          <div>
            <div className="flex justify-between text-[10px] text-zinc-400">
              <span>Subwoofer</span>
              <span className="font-mono">{levels.sub.toFixed(2)}</span>
            </div>
            <ProgressBar value={levels.sub} color="#a78bfa" />
          </div>
          <div>
            <div className="flex justify-between text-[10px] text-zinc-400">
              <span>Woofer</span>
              <span className="font-mono">{levels.woofer.toFixed(2)}</span>
            </div>
            <ProgressBar value={levels.woofer} color="#35d0ba" />
          </div>
          <div>
            <div className="flex justify-between text-[10px] text-zinc-400">
              <span>Tweeter</span>
              <span className="font-mono">{levels.tweeter.toFixed(2)}</span>
            </div>
            <ProgressBar value={levels.tweeter} color="#ffd166" />
          </div>
        </div>
        <div className="mt-1.5 text-[10px] text-zinc-500">
          Bass visibly flexes the dash pad and pushes the woofer cones; highs shimmer on the tweeters — the same bands
          drive the 3-way crossover (LP sub · BP woofer · HP tweeter).
        </div>
      </Section>
    </>
  );
}
