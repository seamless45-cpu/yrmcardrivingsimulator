// Central simulation controller: renderer, environment cycle, input,
// vehicle/world lifecycle, scheduling, persistence and UI store.
import * as THREE from "three";
import { BloomComposer } from "./Bloom";
import { Horn } from "../audio/horn";
import { CabinAudio, type BandLevels } from "../audio/media";
import { collideCarOBB, type CollisionTarget } from "./collision";
import {
  generateNetwork,
  RoadIndex,
  sampleEdge,
  type FixtureConfig,
  type RoadNetwork,
  type RoadPreset,
} from "./roadgen";
import { World, type LampSchedule, type SerializedStreetlight } from "./world";
import { Vehicle, type DriveInput, type LightPower } from "./vehicle";
import {
  createVehicleLampState,
  getVehicle,
  normalizeVehicleLampState,
  VEHICLE_LAMP_LABELS,
  type CabinLightTech,
  type CameraView,
  type HeadlightMode,
  type VehicleLampState,
  type VehicleSpec,
} from "./vehicles";
import {
  conditionLabel,
  estimatedRemainingHours,
  getLampSpec,
  getStreetLampSpec,
  getUnitSpec,
  lampCurrentAmps,
  lampPhaseLabel,
  lumenMaintenance,
  type LampUnit,
  type StreetLampTech,
} from "./lamps";
import { mulberry32, type Rng } from "./rng";
import { DAY_SKY_LUX, exposureFor, LUX, NIGHT_SKY_LUX, SUN_LUX } from "./photometry";
import { SkyEnvironment } from "./sky";
import type { Gear } from "./carPhysics";

export type Weather = "clear" | "cloudy" | "rain" | "fog";
export type RenderMode = "auto" | "performance" | "quality";

export const TIME_SCALES = [
  { value: 1, label: "1×", hint: "Real time" },
  { value: 10, label: "10×", hint: "Warm-up inspection (10s/s)" },
  { value: 60, label: "1m/s", hint: "60× — 1 minute per second" },
  { value: 600, label: "10m/s", hint: "600× — day/night cycle" },
  { value: 3600, label: "1h/s", hint: "3,600× — rapid cycling" },
  { value: 86400, label: "1d/s", hint: "86,400× — lifespan testing" },
  { value: 604800, label: "1w/s", hint: "604,800× — extreme aging" },
] as const;

export interface Notification {
  id: number;
  text: string;
  kind: "failure" | "info" | "warning";
  at: number;
}

export interface Snapshot {
  version: number;
  speedKmh: number;
  gear: Gear;
  /** Active gearbox ratio in D (1..6), 0 in N/P, -1 in R. */
  gearIndex: number;
  hornOn: boolean;
  /** Horn wear 0..1 — detune, damping, crackle and output loss. */
  hornWear: number;
  hornLabel: string;
  /** Last collision severity in g (decays). */
  impactG: number;
  cabinLights: { on: boolean; tech: string }[];
  /** Live per-band speaker excursion 0..1 (media playback). */
  audioLevels: { sub: number; woofer: number; tweeter: number };
  dashPlacement: string;
  dashDesign: string;
  matrixLed: boolean;
  matrixReliefOn: boolean;
  wiperMode: string;
  /** Anti-lock braking currently modulating. */
  absActive: boolean;
  /** Suspension attitude in degrees (+ = nose up / right side up). */
  suspPitchDeg: number;
  suspRollDeg: number;
  bloomOn: boolean;
  engineRunning: boolean;
  systemVolts: number;
  handbrake: boolean;
  autoReverse: boolean;
  flashToPass: boolean;
  atAimWall: boolean;
  timeLabel: string;
  day: number;
  timeScale: number;
  paused: boolean;
  weather: Weather;
  vehicleId: string;
  vehicleName: string;
  vehicleCategory: string;
  headlightMode: HeadlightMode;
  fogOn: boolean;
  fogEquipped: boolean;
  autoEquipped: boolean;
  leftSignal: boolean;
  rightSignal: boolean;
  hazard: boolean;
  cameraView: CameraView;
  seed: string;
  preset: RoadPreset;
  ambient: number;
  lampTotal: number;
  lampFailed: number;
  lampDegraded: number;
  vehicleLampFailed: number;
  totalStreetKwh: number;
  vehicleDrawWatts: number;
  notifications: Notification[];
  selectedLampId: string | null;
  placement: { tech: StreetLampTech; fixture: FixtureConfig } | null;
  lowBeamOn: boolean;
  highBeamOn: boolean;
  drlOn: boolean;
  lowHighSupported: boolean;
  lampTech: string;
  fps: number;
  lampHours: number;
  statusMessage: string;
  trafficSide: "left" | "right";
  environmentDensity: number;
  repositioning: boolean;
  renderMode: RenderMode;
  renderScale: number;
  lateralG: number;
  longitudinalG: number;
  slipFrontDeg: number;
  slipRearDeg: number;
  rpm: number;
  surface: string;
  surfaceMu: number;
  inputThrottle: number;
  inputBrake: number;
  inputSteer: number;
}

export interface MaintenanceRow {
  id: string;
  kind: "streetlight" | "vehicle";
  headIndex: number;
  tech: string;
  location: string;
  hours: number;
  cycles: number;
  remaining: number;
  lumens: number;
  condition: string;
  phase: string;
  failed: string | null;
  energyKwh: number;
  unit: LampUnit;
}

const SAVE_KEY = "lumina-drive-save-v1";
const LIGHT_MODES: HeadlightMode[] = ["off", "parking", "low", "high", "low_high", "auto"];
const CAMERA_VIEWS: CameraView[] = ["driver", "bonnet", "exterior", "orbit", "lamps", "rear"];

export class Simulation {
  container: HTMLElement;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  world: World | null = null;
  vehicle: Vehicle | null = null;
  network: RoadNetwork | null = null;
  seed = "nightfall-2049";
  preset: RoadPreset = "mixed";
  vehicleId = "ev-2020";
  lampStates = new Map<string, VehicleLampState>();
  timeMinutes = 20 * 60 + 15;
  day = 1;
  timeScale = 1;
  paused = false;
  weather: Weather = "clear";
  trafficSide: "left" | "right" = "right";
  environmentDensity = 1;
  ambient = 0.04;
  nightFactor = 1;
  headlightMode: HeadlightMode = "low";
  fogOn = false;
  flashToPass = false;
  leftSignal = false;
  rightSignal = false;
  hazard = false;
  engineRunning = true;
  handbrake = false;
  autoReverse = true;
  cameraView: CameraView = "driver";
  input: DriveInput = { throttle: 0, brake: 0, steer: 0 };
  private touchInput: DriveInput = { throttle: 0, brake: 0, steer: 0 };
  private touchControls = { throttle: 0, brake: 0, steerLeft: 0, steerRight: 0 };
  keys = new Set<string>();
  lookYaw = 0;
  lookPitch = -0.03;
  notifications: Notification[] = [];
  selectedLampId: string | null = null;
  placement: { tech: StreetLampTech; fixture: FixtureConfig } | null = null;
  renderMode: RenderMode = "auto";
  exposure = 1;

  private savedRoadPose: { x: number; z: number; heading: number } | null = null;
  private lampRng: Rng = mulberry32(12345);
  private sun: THREE.DirectionalLight;
  private moon: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;
  private skyEnv: SkyEnvironment;
  private stars: THREE.Points;
  private rain: THREE.Points;
  private rainPositions: Float32Array;
  private snapshot: Snapshot;
  private listeners = new Set<() => void>();
  private lastEmit = 0;
  private lastFrame = performance.now();
  private fpsSmooth = 60;
  private noteId = 1;
  private dragging = false;
  private lookPointerId: number | null = null;
  private dragMoved = 0;
  private lastPointer = { x: 0, y: 0 };
  private timeAccumulator = 0;
  private frameCount = 0;
  private pixelRatio = 1;
  private maxPixelRatio = 1;
  private qualityTimer = 0;
  private qualityFrames = 0;
  private qualityHoldoff = 1.5;
  private upCooldown = 0;
  private movingLampId: string | null = null;
  private version = 1;
  private worldIndex: RoadIndex | null = null;
  private brakeHoldTime = 0;
  private throttleHoldTime = 0;
  private flashKeyHeld = false;
  private flashButtonHeld = false;
  private prevCameraBeforeLamps: CameraView = "driver";
  private horn = new Horn();
  private hornOn = false;
  private hornWear = 0;
  private weatherSmooth = 1;
  private fogSmooth = 0.0012;
  private reliefTargets: { x: number; z: number }[] = [];
  private reliefTimer = 0;
  private matrixReliefOn = true;
  private impactG = 0;
  private cabinAudio: CabinAudio | null = null;
  private bloom!: BloomComposer;
  private bloomUserDisabled = false;

  private indicators = [
    { label: "PRK", on: false, color: "#4ade80" },
    { label: "LOW", on: false, color: "#4ade80" },
    { label: "HIGH", on: false, color: "#60a5fa" },
    { label: "FOG", on: false, color: "#fbbf24" },
    { label: "◀", on: false, color: "#4ade80" },
    { label: "▶", on: false, color: "#4ade80" },
    { label: "HB", on: false, color: "#f87171" },
    { label: "BULB", on: false, color: "#fb923c" },
    { label: "ABS", on: false, color: "#fbbf24" },
  ];

  private powerState: LightPower = {
    low: false,
    high: false,
    fog: false,
    parking: false,
    drl: false,
    tail: false,
    brake: false,
    left: false,
    right: false,
    reverse: false,
    hazard: false,
  };

  constructor(container: HTMLElement) {
    this.container = container;
    this.renderer = createRenderer();
    this.maxPixelRatio = Math.min(window.devicePixelRatio, 1.5);
    this.pixelRatio = Math.min(0.85, this.maxPixelRatio);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.85;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    container.appendChild(this.renderer.domElement);
    this.bloom = new BloomComposer(this.renderer);
    this.bloom.setSize(container.clientWidth, container.clientHeight);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x05070d);
    this.scene.fog = new THREE.FogExp2(0x05070d, 0.0014);
    this.camera = new THREE.PerspectiveCamera(68, container.clientWidth / container.clientHeight, 0.05, 4200);
    this.renderer.domElement.style.touchAction = "none";
    this.skyEnv = new SkyEnvironment(this.scene, this.renderer);

    this.hemi = new THREE.HemisphereLight(0x8fb7d9, 0x2b3025, 0.3);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.near = 10;
    this.sun.shadow.camera.far = 700;
    this.sun.shadow.camera.left = -90;
    this.sun.shadow.camera.right = 90;
    this.sun.shadow.camera.top = 90;
    this.sun.shadow.camera.bottom = -90;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.035;
    this.scene.add(this.sun, this.sun.target);
    this.moon = new THREE.DirectionalLight(0x9db8dd, 0.12);
    this.scene.add(this.moon, this.moon.target);

    // Stars
    const starPos: number[] = [];
    const starRng = mulberry32(4242);
    for (let i = 0; i < 1800; i++) {
      const theta = starRng() * Math.PI * 2;
      const phi = Math.acos(starRng() * 0.95);
      const r = 1700;
      starPos.push(r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta));
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.Float32BufferAttribute(starPos, 3));
    this.stars = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({ color: 0xcdd8ee, size: 1.5, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, toneMapped: false }),
    );
    this.scene.add(this.stars);

    // Rain volume follows camera
    this.rainPositions = new Float32Array(2200 * 3);
    for (let i = 0; i < 2200; i++) {
      this.rainPositions[i * 3] = (Math.random() - 0.5) * 65;
      this.rainPositions[i * 3 + 1] = Math.random() * 26;
      this.rainPositions[i * 3 + 2] = (Math.random() - 0.5) * 65;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute("position", new THREE.BufferAttribute(this.rainPositions, 3));
    this.rain = new THREE.Points(
      rainGeo,
      new THREE.PointsMaterial({ color: 0xa9c4dc, size: 0.055, transparent: true, opacity: 0.5, toneMapped: false }),
    );
    this.rain.visible = false;
    this.scene.add(this.rain);

    this.snapshot = this.buildSnapshot(0);
    this.bindEvents();
  }

  private bindEvents(): void {
    window.addEventListener("resize", this.onResize);
    // Mobile viewports can change without a window resize event (URL bar
    // state, rotation settle, dynamic viewport). Track the container itself
    // so the render viewport always seals edge-to-edge with no exposed seam.
    if (typeof ResizeObserver !== "undefined") {
      this.containerRO = new ResizeObserver(() => this.onResize());
      this.containerRO.observe(this.container);
    }
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.clearHeldInputs);
    document.addEventListener("visibilitychange", this.onVisibility);
    const el = this.renderer.domElement;
    el.addEventListener("pointerdown", this.onPointerDown);
    el.addEventListener("dblclick", this.onDoubleClick);
    el.addEventListener("wheel", this.onWheel, { passive: false });
    window.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("pointercancel", this.onPointerUp);
    el.addEventListener("contextmenu", this.onContextMenu);
  }

  private onContextMenu = (e: MouseEvent) => e.preventDefault();

  private onVisibility = () => {
    if (document.hidden) this.clearHeldInputs();
  };

  private clearHeldInputs = () => {
    this.keys.clear();
    this.flashKeyHeld = false;
    this.flashButtonHeld = false;
    this.flashToPass = false;
    this.setHorn(false);
    this.touchControls = { throttle: 0, brake: 0, steerLeft: 0, steerRight: 0 };
    this.touchInput = { throttle: 0, brake: 0, steer: 0 };
    this.input = { throttle: 0, brake: 0, steer: 0 };
    this.dragging = false;
    this.lookPointerId = null;
  };

  private onResize = () => {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w <= 0 || h <= 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.bloom?.setSize(w, h);
  };

  private containerRO: ResizeObserver | null = null;

  private onDoubleClick = () => {
    this.resetLook();
  };

  private onWheel = (e: WheelEvent) => {
    if (!this.vehicle || this.cameraView === "driver" || this.cameraView === "bonnet") return;
    e.preventDefault();
    const factor = e.deltaY > 0 ? 1.09 : 0.92;
    this.vehicle.camZoom = THREE.MathUtils.clamp(this.vehicle.camZoom * factor, 0.5, 2.2);
  };

  private onKeyDown = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) e.preventDefault();
    if (!this.keys.has(e.code)) this.handleKeyPress(e.code);
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
    if (e.code === "KeyG") {
      this.flashKeyHeld = false;
      this.flashToPass = this.flashButtonHeld;
      this.emit();
    } else if (e.code === "KeyJ") {
      this.setHorn(false);
    }
  };

  private handleKeyPress(code: string): void {
    if (code === "KeyL") this.cycleHeadlightMode();
    else if (code === "KeyG") {
      this.flashKeyHeld = true;
      this.flashToPass = true;
      this.emit();
    } else if (code === "KeyF") this.setFog(!this.fogOn);
    else if (code === "KeyQ") this.setTurn("left");
    else if (code === "KeyE") this.setTurn("right");
    else if (code === "KeyH") this.setHazard(!this.hazard);
    else if (code === "KeyC") this.cycleCamera();
    else if (code === "KeyV") this.toggleLampInspectionCamera();
    else if (code === "KeyZ") this.resetLook();
    else if (code === "KeyK") this.setPaused(!this.paused);
    else if (code === "KeyI") this.setEngineRunning(!this.engineRunning);
    else if (code === "KeyX") this.setHandbrake(!this.handbrake);
    else if (code === "KeyJ") this.setHorn(true);
    else if (code === "KeyT") this.toggleAimingWall();
    else if (code === "Backspace") this.respawnOnRoad();
    else if (code === "BracketLeft") this.stepTimeScale(-1);
    else if (code === "BracketRight") this.stepTimeScale(1);
    // D is strictly steering right (WASD); gear changes use guarded non-conflicting keys.
    else if (code === "KeyR") this.trySetGear("R");
    else if (code === "KeyN") this.trySetGear("N");
    else if (code === "KeyP") this.trySetGear("P");
    else if (code === "KeyB") this.trySetGear(this.vehicle?.gear === "R" ? "D" : "R");
    else if (code === "Escape") {
      this.placement = null;
      this.movingLampId = null;
      this.selectLamp(null);
      this.emit();
    }
  }

  private onPointerDown = (e: PointerEvent) => {
    if (this.lookPointerId !== null) return;
    this.lookPointerId = e.pointerId;
    this.dragging = true;
    this.dragMoved = 0;
    this.lastPointer = { x: e.clientX, y: e.clientY };
    try {
      this.renderer.domElement.setPointerCapture(e.pointerId);
    } catch {
      // synthetic pointer
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    if (!this.dragging || e.pointerId !== this.lookPointerId) return;
    const dx = e.clientX - this.lastPointer.x;
    const dy = e.clientY - this.lastPointer.y;
    this.dragMoved += Math.abs(dx) + Math.abs(dy);
    this.lastPointer = { x: e.clientX, y: e.clientY };
    if (this.dragMoved > 4) {
      this.lookYaw -= dx * 0.0036;
      this.lookPitch = THREE.MathUtils.clamp(this.lookPitch - dy * 0.0026, -0.9, 0.78);
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    if (e.pointerId !== this.lookPointerId) return;
    this.dragging = false;
    this.lookPointerId = null;
    if (this.dragMoved > 6 || !this.world) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    if (this.movingLampId) {
      const lamp = this.world.getLamp(this.movingLampId);
      const p = lamp ? this.world.pickGround(this.camera, ndc) : null;
      if (lamp && p) {
        this.world.setLampTransform(lamp.id, p.x, p.z, lamp.rotation);
        this.world.setSelectedLamp(lamp.id);
        this.notify(`Moved ${lamp.id}.`, "info");
      }
      this.movingLampId = null;
      this.emit();
    } else if (this.placement) {
      const p = this.world.pickGround(this.camera, ndc);
      if (p) this.placeStreetlight(p.x, p.z);
    } else {
      const lamp = this.world.pickLamp(this.camera, ndc);
      this.selectLamp(lamp ? lamp.id : null);
    }
  };

  start(): void {
    this.generate(this.seed, this.preset, false);
    this.renderer.setAnimationLoop(this.frame);
  }

  private precompileShadowVariants(): void {
    const current = this.sun.castShadow;
    this.renderer.compile(this.scene, this.camera);
    this.sun.castShadow = !current;
    this.renderer.compile(this.scene, this.camera);
    this.sun.castShadow = current;
  }

  /**
   * Warm shader compilation off the boot path. Compiling every material for
   * both shadow variants synchronously can stall low-end GPUs for minutes and
   * freeze the "Initializing" screen — defer it to idle time instead.
   */
  private shadowPrecompileTimer: ReturnType<typeof setTimeout> | null = null;
  private scheduleShadowPrecompile(): void {
    if (this.shadowPrecompileTimer !== null) {
      clearTimeout(this.shadowPrecompileTimer);
      this.shadowPrecompileTimer = null;
    }
    this.shadowPrecompileTimer = setTimeout(() => {
      this.shadowPrecompileTimer = null;
      try {
        this.precompileShadowVariants();
      } catch {
        // Shader warmup is an optimization only — never fatal.
      }
    }, 2500);
  }

  private frame = (now: number) => {
    const rawDt = Math.min(0.08, Math.max(0.001, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.fpsSmooth = THREE.MathUtils.lerp(this.fpsSmooth, 1 / Math.max(0.001, rawDt), 0.06);
    const effectiveScale = this.paused ? 0 : this.timeScale;
    const simDt = rawDt * effectiveScale;
    this.timeAccumulator += simDt;
    if (this.timeAccumulator >= 60) {
      const mins = Math.floor(this.timeAccumulator / 60);
      this.timeAccumulator -= mins * 60;
      this.timeMinutes += mins;
      while (this.timeMinutes >= 1440) {
        this.timeMinutes -= 1440;
        this.day++;
      }
    }
    this.updateEnvironment(rawDt);
    this.updateInput(rawDt);
    if (this.vehicle && this.world) {
      const driveDt = this.paused ? 0 : rawDt;
      this.vehicle.engineRunning = this.engineRunning;
      this.vehicle.handbrake = this.handbrake;
      this.vehicle.leftSignal = this.leftSignal;
      this.vehicle.rightSignal = this.rightSignal;
      this.vehicle.hazard = this.hazard;
      this.vehicle.update(
        driveDt,
        this.input,
        this.worldIndex!,
        (x, z) => this.world!.heightAt(x, z),
        (x, z) => this.world!.isOnApron(x, z),
      );
      const power = this.resolveLightPower();
      // Horn wear accumulates with honk time (disc units age faster).
      if (this.hornOn) {
        const units = this.vehicle.spec.horn?.units ?? [];
        const rate = units.length === 0 ? 0.002 : units.some((u) => u.kind === "disc") ? 0.0028 : 0.0015;
        this.hornWear = Math.min(1, this.hornWear + simDt * rate);
        this.horn.setWear(this.hornWear);
      }
      // Matrix glare-relief targets: lit streetlight fixtures near the car.
      this.reliefTimer -= simDt;
      if (this.reliefTimer <= 0 && this.matrixReliefOn) {
        this.reliefTimer = 0.25;
        const cx0 = this.vehicle.position.x;
        const cz0 = this.vehicle.position.z;
        const t: { x: number; z: number }[] = [];
        for (const l of this.world?.streetlights ?? []) {
          const dx = l.x - cx0;
          const dz = l.z - cz0;
          if (dx * dx + dz * dz < 180 * 180 && l.heads.some((h) => h.output > 0.15)) {
            t.push({ x: l.x, z: l.z });
          }
        }
        this.reliefTargets = t;
      }
      // Collision detection vs world obstacles (lamp poles).
      {
        const v = this.vehicle;
        const ph = v.physics;
        const yaw = v.heading;
        const cos = Math.cos(yaw);
        const sin = Math.sin(yaw);
        const hx = v.position.x;
        const hz = v.position.z;
        // Body velocities → world (forward = (sin, cos), right = (cos, −sin)).
        const wvx = ph.vx * sin + ph.vy * cos;
        const wvz = ph.vx * cos - ph.vy * sin;
        const targets: CollisionTarget[] = [];
        for (const l of this.world?.streetlights ?? []) {
          const dx = l.x - hx;
          const dz = l.z - hz;
          if (dx * dx + dz * dz < 64) targets.push({ x: l.x, z: l.z, radius: 0.36, id: l.id });
        }
        const contact = collideCarOBB(
          hx,
          hz,
          yaw,
          v.spec.length / 2,
          v.spec.width / 2,
          targets,
          wvx,
          wvz,
        );
        if (contact) {
          // Push the car out of the obstacle.
          v.position.x += contact.nx * contact.penetration;
          v.position.z += contact.nz * contact.penetration;
          const vn = wvx * contact.nx + wvz * contact.nz;
          if (vn > 0) {
            const restitution = 0.22;
            const nwvx = wvx - contact.nx * vn * (1 + restitution);
            const nwvz = wvz - contact.nz * vn * (1 + restitution);
            // World impulse → body frame.
            ph.vx = nwvx * sin + nwvz * cos;
            ph.vy = nwvx * cos - nwvz * sin;
            ph.yawRate *= 0.35;
            this.impactG = Math.min(14, Math.abs(vn) / 9.81);
            if (this.impactG > 0.4 && !this.paused) {
              this.notify(`Impact ${this.impactG.toFixed(1)} g — ${contact.targetId ?? "obstacle"}`, "warning");
            }
          }
        } else {
          this.impactG = Math.max(0, this.impactG - simDt * 2);
        }
      }
      // Media playback: sound waves visibly flex cabin surfaces.
      if (this.cabinAudio?.playing) {
        const lv: BandLevels = this.cabinAudio.levels();
        this.vehicle.applySoundExcursion(lv.sub, lv.woofer, lv.tweeter);
      }
      // When simulation runs fast, keep lamp stepping in simDt so hours are consistent.
      this.vehicle.stepLamps(simDt, power, this.lampRng, this.ambient, this.weather, this.camera.position, this.reliefTargets);
      this.vehicle.updateCamera(this.camera, this.lookYaw, this.lookPitch, rawDt);

      const ind = this.indicators;
      ind[0].on = power.parking;
      ind[1].on = power.low;
      ind[2].on = power.high;
      ind[3].on = power.fog;
      ind[4].on = this.leftSignal || this.hazard;
      ind[5].on = this.rightSignal || this.hazard;
      ind[6].on = this.handbrake;
      ind[7].on = this.vehicle.hasAnyFailedLamp();
      ind[8].on = this.vehicle.physics.absActive;
      this.vehicle.updateInstruments(now / 1000, { backlit: power.parking, lamps: ind });

      const ambientTempC = this.weather === "rain" ? 9 : this.weather === "fog" ? 7 : 15;
      this.world.updateLamps(rawDt, this.ambient, this.timeMinutes, effectiveScale, ambientTempC, true);
      this.world.updateLightPool(this.camera.position, now / 1000);
      this.world.updateEnvironmentLighting(this.nightFactor);

      if (this.cameraView === "driver" && this.frameCount % 6 === 0) {
        this.vehicle.updateMirror(this.renderer, this.scene, 1 / this.exposure);
      }
      for (const f of this.vehicle.failureQueue.splice(0)) {
        this.pushNote(`Vehicle bulb failed: ${f.id} (${f.component.replace("_", " ")})`, "failure");
      }
      for (const f of this.world.takeFailures()) {
        const lamp = this.world.getLamp(f.id);
        this.pushNote(
          `Streetlight ${f.id} ${lamp ? `(${getStreetLampSpec(lamp.tech).shortLabel}) ` : ""}failure: ${f.component.replace("_", " ")}`,
          "failure",
        );
      }
    }
    this.frameCount++;
    const sunI = this.sun.intensity;
    if (this.sun.castShadow && sunI < 0.006) this.sun.castShadow = false;
    else if (!this.sun.castShadow && sunI > 0.014) this.sun.castShadow = true;
    this.renderer.shadowMap.needsUpdate = this.sun.castShadow && this.frameCount % 2 === 0;
    this.bloom.render(this.scene, this.camera);
    this.governQuality(rawDt);
    if (now - this.lastEmit > 160) {
      this.lastEmit = now;
      this.emit();
    }
  };

  private governQuality(dt: number): void {
    if (this.renderMode === "performance") {
      this.applyPixelRatio(0.55);
      return;
    }
    if (this.renderMode === "quality") {
      this.applyPixelRatio(this.maxPixelRatio);
      return;
    }
    if (this.qualityHoldoff > 0) {
      this.qualityHoldoff -= dt;
      this.qualityTimer = 0;
      this.qualityFrames = 0;
      return;
    }
    if (this.upCooldown > 0) this.upCooldown -= dt;
    this.qualityTimer += dt;
    this.qualityFrames++;
    if (this.qualityTimer < 0.6) return;
    const avg = this.qualityTimer / Math.max(1, this.qualityFrames);
    this.qualityTimer = 0;
    this.qualityFrames = 0;
    let next = this.pixelRatio;
    if (avg > 0.024 && this.pixelRatio > 0.5) {
      next = Math.max(0.5, this.pixelRatio * 0.72);
      this.upCooldown = 4;
    } else if (avg < 0.0115 && this.upCooldown <= 0 && this.pixelRatio < this.maxPixelRatio) {
      next = Math.min(this.maxPixelRatio, this.pixelRatio * 1.08 + 0.02);
    }
    this.applyPixelRatio(next);
    // Bloom governor: shed post-processing first on slow frames, restore it
    // once headroom returns (never override an explicit disable).
    if (!this.bloomUserDisabled && this.bloom) {
      if (avg > 0.034 && this.bloom.enabled) this.bloom.enabled = false;
      else if (avg < 0.017 && !this.bloom.enabled) this.bloom.enabled = true;
    }
  }

  private applyPixelRatio(next: number): void {
    if (Math.abs(next - this.pixelRatio) > 0.02) {
      this.pixelRatio = next;
      this.renderer.setPixelRatio(next);
      this.onResize();
    }
  }

  /**
   * Independent keyboard + touch input merge. Touch steering is never
   * auto-recentered while held.
   */
  private updateInput(dt: number): void {
    const k = this.keys;
    const t = this.touchInput;
    const keyThrottle = k.has("KeyW") || k.has("ArrowUp") ? 1 : 0;
    const keyBrake = k.has("KeyS") || k.has("ArrowDown") || k.has("Space") ? 1 : 0;
    const keySteer = (k.has("KeyA") || k.has("ArrowLeft") ? -1 : 0) + (k.has("KeyD") || k.has("ArrowRight") ? 1 : 0);
    this.input.throttle = Math.max(t.throttle, keyThrottle);
    this.input.brake = Math.max(t.brake, keyBrake);
    this.input.steer = THREE.MathUtils.clamp(t.steer + keySteer, -1, 1);
    this.driveGearbox(dt);
  }

  private driveGearbox(dt: number): void {
    const v = this.vehicle;
    if (!v || !this.engineRunning) return;
    const stopped = Math.abs(v.physics.vx) < 0.5;
    if (this.autoReverse && !this.handbrake) {
      if (stopped && v.gear === "D" && this.input.brake > 0.5) {
        this.brakeHoldTime += dt;
        if (this.brakeHoldTime > 0.55) {
          v.gear = "R";
          this.brakeHoldTime = 0;
        }
      } else {
        this.brakeHoldTime = Math.max(0, this.brakeHoldTime - dt * 3);
      }
      if (stopped && v.gear === "R" && this.input.throttle > 0.5) {
        this.throttleHoldTime += dt;
        if (this.throttleHoldTime > 0.55) {
          v.gear = "D";
          this.throttleHoldTime = 0;
        }
      } else {
        this.throttleHoldTime = Math.max(0, this.throttleHoldTime - dt * 3);
      }
    }
    if (v.gear === "P" && this.input.throttle > 0 && !this.handbrake) v.gear = "D";
  }

  trySetGear(g: Gear): void {
    const v = this.vehicle;
    if (!v) return;
    const speed = v.physics.vx;
    if (g === "P" && Math.abs(speed) > 0.5) {
      this.notify("Come to a complete stop before selecting Park.", "warning");
      return;
    }
    if (g === "R" && speed > 1) {
      this.notify("Bring the vehicle to a stop before engaging Reverse.", "warning");
      return;
    }
    if (g === "D" && speed < -1) {
      this.notify("Bring the vehicle to a stop before engaging Drive.", "warning");
      return;
    }
    v.gear = g;
    this.emit();
  }

  private updateEnvironment(dt: number): void {
    const dayFrac = this.timeMinutes / 1440;
    const sunAngle = ((this.timeMinutes - 360) / 720) * Math.PI;
    const elevation = Math.sin(sunAngle);
    const daylight = THREE.MathUtils.clamp(elevation * 1.8 + 0.12, 0, 1);
    const weatherTarget = this.weather === "clear" ? 1 : this.weather === "cloudy" ? 0.62 : this.weather === "rain" ? 0.42 : 0.48;
    // Weather transitions ease in over ~2 s instead of snapping.
    this.weatherSmooth += (weatherTarget - this.weatherSmooth) * Math.min(1, dt * 0.9);
    const weatherFactor = this.weatherSmooth;
    this.ambient = Math.max(0.015, daylight * weatherFactor);
    this.nightFactor = 1 - THREE.MathUtils.smoothstep(this.ambient, 0.06, 0.42);
    const night = this.nightFactor;
    const skyDay = ENV_SKY_DAY.setHex(0x8fb8d8).multiplyScalar(weatherFactor);
    const duskAmount = Math.max(0, 1 - Math.abs(elevation) * 4) * (elevation > -0.18 ? 1 : 0) * weatherFactor;
    const sky = ENV_SKY.setHex(0x04060c).lerp(skyDay, 1 - night).lerp(ENV_DUSK.setHex(0xc47b57), duskAmount * 0.55);
    (this.scene.background as THREE.Color).copy(sky);
    (this.scene.fog as THREE.FogExp2).color.copy(sky).lerp(ENV_FOG_NIGHT.setHex(0x0a0c12), night * 0.42);
    let fogDensity = this.weather === "fog" ? 0.019 : this.weather === "rain" ? 0.0046 : this.weather === "cloudy" ? 0.0024 : 0.0012;
    if (night > 0.5) fogDensity *= 0.9;
    this.fogSmooth += (fogDensity - this.fogSmooth) * Math.min(1, dt * 1.1);
    (this.scene.fog as THREE.FogExp2).density = this.fogSmooth;

    const target = this.vehicle ? this.vehicle.position : ENV_ORIGIN;
    const sunDir = ENV_SUN_DIR.set(Math.cos(sunAngle), Math.max(-0.25, elevation), Math.sin(sunAngle * 0.7) * 0.35).normalize();
    this.sun.position.copy(target).addScaledVector(sunDir, 320);
    this.sun.target.position.copy(target);
    this.sun.target.updateMatrixWorld();
    this.sun.intensity = Math.max(0, elevation) * SUN_LUX * LUX * weatherFactor;
    // Sun colour: deep amber at the horizon, gold through the low sun,
    // warm-neutral white at noon — a smooth three-stop ramp.
    {
      const t = THREE.MathUtils.clamp(elevation * 2.1, 0, 1);
      const c = ENV_SUN_RAMP.setHex(0xff8a3c).lerp(ENV_HEMI_NIGHT.setHex(0xffc98a), Math.min(1, t * 2));
      if (t > 0.5) c.lerp(ENV_SKY.setHex(0xfff2dc), (t - 0.5) * 2);
      this.sun.color.copy(c);
    }
    this.moon.position.copy(target).addScaledVector(sunDir, -250);
    this.moon.target.position.copy(target);
    this.moon.target.updateMatrixWorld();
    this.moon.intensity = night * 25 * LUX * (this.weather === "clear" ? 1 : 0.3);

    const skyLux = NIGHT_SKY_LUX + DAY_SKY_LUX * daylight * weatherFactor;
    this.hemi.intensity = skyLux * LUX;
    this.hemi.color.copy(skyDay).lerp(ENV_HEMI_NIGHT.setHex(0x27334a), night);
    this.exposure = exposureFor(daylight * weatherFactor);
    this.renderer.toneMappingExposure = this.exposure;
    this.world?.setExposure(this.exposure);
    this.vehicle?.setExposure(this.exposure);

    (this.scene.fog as THREE.FogExp2).color.multiplyScalar(1 / this.exposure);
    (this.stars.material as THREE.PointsMaterial).opacity = Math.max(0, night - 0.22) * (this.weather === "clear" ? 0.92 : 0.12);
    this.stars.rotation.y = dayFrac * Math.PI * 2;
    this.skyEnv.update(this.scene, sunDir, daylight, this.weather, this.exposure);
    this.world?.setWet(this.weather === "rain");
    if (this.vehicle) this.vehicle.wet = this.weather === "rain";
    this.rain.visible = this.weather === "rain";
    if (this.rain.visible) {
      this.rain.position.copy(this.camera.position);
      const pos = this.rainPositions;
      for (let i = 0; i < pos.length; i += 3) {
        pos[i + 1] -= dt * 26;
        pos[i] += dt * 2.5;
        if (pos[i + 1] < 0) {
          pos[i + 1] = 26;
          pos[i] = (Math.random() - 0.5) * 65;
          pos[i + 2] = (Math.random() - 0.5) * 65;
        }
      }
      this.rain.geometry.attributes.position.needsUpdate = true;
    }
  }

  private resolveLightPower(): LightPower {
    const vehicle = this.vehicle!;
    const spec = vehicle.spec;
    const out = this.powerState;
    let low = false;
    let high = false;
    let parking = false;
    let tail = false;
    switch (this.headlightMode) {
      case "parking":
        parking = true;
        tail = true;
        break;
      case "low":
        low = true;
        parking = true;
        tail = true;
        break;
      case "high":
        high = true;
        parking = true;
        tail = true;
        break;
      case "low_high":
        if (spec.simultaneousLowHigh) low = true;
        high = true;
        parking = true;
        tail = true;
        break;
      case "auto":
        if (this.ambient < 0.36) {
          low = true;
          parking = true;
          tail = true;
        }
        break;
    }
    // Momentary Flash-to-Pass energizes high beam briefly regardless of rotary switch
    // (on real H4 cars too, pulling the stalk briefly allows both filaments!).
    if (this.flashToPass) {
      high = true;
    }
    out.low = low;
    out.high = high;
    out.fog = this.fogOn && spec.fog && (parking || low || high);
    out.parking = parking;
    out.drl = spec.drl && this.engineRunning;
    out.tail = tail;
    out.brake = this.input.brake > 0.05 || this.keys.has("Space");
    out.left = this.leftSignal;
    out.right = this.rightSignal;
    out.reverse = vehicle.gear === "R";
    out.hazard = this.hazard;
    return out;
  }

  // ------------------------- Public controls -------------------------

  setHeadlightMode(mode: HeadlightMode): void {
    if (mode === "auto" && !this.vehicle?.spec.autoHeadlights) {
      this.notify(`${this.vehicle?.spec.name ?? "This vehicle"} is not equipped with automatic headlights.`, "warning");
      return;
    }
    if (mode === "low_high" && this.vehicle && !this.vehicle.spec.simultaneousLowHigh) {
      this.notify(`${this.vehicle.spec.name}: factory H4 interlock drops low filament during high beam.`, "warning");
    }
    this.headlightMode = mode;
    this.emit();
  }

  cycleHeadlightMode(): void {
    let idx = LIGHT_MODES.indexOf(this.headlightMode);
    for (let i = 0; i < LIGHT_MODES.length; i++) {
      idx = (idx + 1) % LIGHT_MODES.length;
      const next = LIGHT_MODES[idx];
      if (next === "auto" && !this.vehicle?.spec.autoHeadlights) continue;
      this.setHeadlightMode(next);
      return;
    }
  }

  setFlashToPass(on: boolean): void {
    this.flashButtonHeld = on;
    this.flashToPass = on || this.flashKeyHeld;
    this.emit();
  }

  setFog(on: boolean): void {
    if (on && !this.vehicle?.spec.fog) {
      this.notify(`${this.vehicle?.spec.name ?? "This vehicle"} is not equipped with front fog lights.`, "warning");
      return;
    }
    this.fogOn = on;
    this.emit();
  }

  setTurn(side: "left" | "right"): void {
    if (side === "left") {
      this.leftSignal = !this.leftSignal;
      this.rightSignal = false;
    } else {
      this.rightSignal = !this.rightSignal;
      this.leftSignal = false;
    }
    this.hazard = false;
    this.emit();
  }

  setHazard(on: boolean): void {
    this.hazard = on;
    if (on) {
      this.leftSignal = false;
      this.rightSignal = false;
    }
    this.emit();
  }

  setEngineRunning(on: boolean): void {
    this.engineRunning = on;
    if (this.vehicle) this.vehicle.engineRunning = on;
    const spec = this.vehicle?.spec;
    if (spec) {
      this.notify(
        on
          ? `Engine RUN — alternator charging at ${spec.electricalVolts.toFixed(1)} V.`
          : `Ignition ACC — battery power only (${spec.batteryVolts.toFixed(1)} V; watch unregulated filaments!).`,
        "info",
      );
    }
    this.emit();
  }

  setHandbrake(on: boolean): void {
    this.handbrake = on;
    if (this.vehicle) this.vehicle.handbrake = on;
    this.emit();
  }

  setAutoReverse(on: boolean): void {
    this.autoReverse = on;
    this.emit();
  }

  setGear(g: Gear): void {
    if (!this.vehicle) return;
    this.vehicle.gear = g;
    this.emit();
  }

  setCameraView(v: CameraView): void {
    this.cameraView = v;
    if (this.vehicle) {
      this.vehicle.setCameraViewMode(v);
      this.vehicle.camZoom = 1;
    }
    this.lookYaw = 0;
    this.lookPitch = v === "driver" ? -0.03 : 0;
    this.emit();
  }

  cycleCamera(): void {
    this.setCameraView(CAMERA_VIEWS[(CAMERA_VIEWS.indexOf(this.cameraView) + 1) % CAMERA_VIEWS.length]);
  }

  toggleLampInspectionCamera(): void {
    if (this.cameraView === "lamps") {
      this.setCameraView(this.prevCameraBeforeLamps);
    } else {
      this.prevCameraBeforeLamps = this.cameraView;
      this.setCameraView("lamps");
    }
  }

  resetLook(): void {
    this.lookYaw = 0;
    this.lookPitch = this.cameraView === "driver" ? -0.03 : 0;
    if (this.vehicle) this.vehicle.camZoom = 1;
    this.emit();
  }

  /** Teleport straight to the 15 m ECE/SAE Photometric Aiming Wall (or back to road). */
  toggleAimingWall(): void {
    if (!this.vehicle || !this.world) return;
    if (this.world.isOnApron(this.vehicle.position.x, this.vehicle.position.z)) {
      const back = this.savedRoadPose ?? this.network?.spawn;
      if (back) {
        this.vehicle.setSpawn(back.x, back.z, back.heading, this.world.heightAt(back.x, back.z));
        this.vehicle.physics.reset(0);
        this.vehicle.speed = 0;
        this.vehicle.gear = "D";
        this.handbrake = false;
        this.notify("Returned to road network.", "info");
      }
    } else {
      this.savedRoadPose = {
        x: this.vehicle.position.x,
        z: this.vehicle.position.z,
        heading: this.vehicle.heading,
      };
      const bay = this.world.aimWallPose;
      this.vehicle.setSpawn(bay.x, bay.z, bay.heading, 0.055);
      this.vehicle.physics.reset(0);
      this.vehicle.speed = 0;
      this.vehicle.gear = "P";
      this.lookYaw = 0;
      this.lookPitch = 0;
      this.notify("Parked 15 m before ECE/SAE Photometric Aiming Wall (dark bay). Press T again to return.", "info");
    }
    this.emit();
  }

  /** Park cleanly on the nearest road edge heading along the lane. */
  respawnOnRoad(): void {
    if (!this.vehicle || !this.world || !this.network) return;
    let bestD = Infinity;
    let bestPose = this.network.spawn;
    const vx = this.vehicle.position.x;
    const vz = this.vehicle.position.z;
    for (const edge of this.network.edges) {
      const samples = 12;
      for (let i = 1; i < samples; i++) {
        const s = sampleEdge(edge, i / samples);
        const d = Math.hypot(s.p.x - vx, s.p.z - vz);
        if (d < bestD) {
          bestD = d;
          bestPose = { x: s.p.x, z: s.p.z, heading: Math.atan2(s.tangent.x, s.tangent.z) };
        }
      }
    }
    this.vehicle.setSpawn(bestPose.x, bestPose.z, bestPose.heading, this.world.heightAt(bestPose.x, bestPose.z));
    this.vehicle.physics.reset(0);
    this.vehicle.speed = 0;
    this.vehicle.gear = "D";
    this.handbrake = false;
    this.resetLook();
    this.notify("Respawned on nearest road.", "info");
    this.emit();
  }

  /** Momentary horn: press sounds the dual-tone horn until release. */
  setHorn(on: boolean): void {
    if (on === this.hornOn) return;
    this.hornOn = on;
    if (on) this.horn.press();
    else this.horn.release();
    this.emit();
  }

  /** Rebuild the horn from a factory unit set (keeps accumulated wear). */
  private rebuildHorn(spec: { horn?: { units: import("../audio/horn").HornUnitSpec[] } }): void {
    this.horn.dispose();
    this.horn = new Horn(spec.horn?.units ?? []);
    this.horn.setWear(this.hornWear);
    this.hornOn = false;
  }

  /** Garage service: restores the horn to factory-fresh acoustics. */
  serviceHorn(): void {
    this.hornWear = 0;
    this.horn.setWear(0);
    this.notify("Horn serviced — reed and diaphragm replaced, factory tone restored.", "info");
    this.emit();
  }

  /** Matrix LED glare-relief controller (camera-style segment dimming). */
  setMatrixRelief(on: boolean): void {
    this.matrixReliefOn = on;
    if (!on) this.reliefTargets = [];
    this.emit();
  }

  /** Windshield wipers: off / intermittent / slow / fast. */
  setWiperMode(mode: string): void {
    const m = mode === "intermittent" || mode === "slow" || mode === "fast" ? mode : "off";
    if (this.vehicle) this.vehicle.wiperMode = m;
    this.emit();
  }

  // ---- Cabin systems ---------------------------------------------------

  private cabinState: { index: number; on: boolean; tech: CabinLightTech }[] = [
    { index: 0, on: false, tech: "incandescent" },
    { index: 1, on: false, tech: "incandescent" },
  ];

  /** Independent switch per cabin light (max 2). */
  setCabinLight(index: number, on: boolean): void {
    const i = index === 1 ? 1 : 0;
    this.cabinState[i].on = on;
    this.vehicle?.setCabinLight(i, on);
    this.emit();
  }

  /** Bulb technology per cabin light: incandescent / halogen / LED. */
  setCabinLightTech(index: number, tech: CabinLightTech): void {
    const i = index === 1 ? 1 : 0;
    this.cabinState[i].tech = tech;
    this.vehicle?.setCabinLightTech(i, tech);
    this.emit();
  }

  /** Load a user media file into the cabin speaker system. */
  loadCabinMedia(file: File): void {
    if (!this.cabinAudio) this.cabinAudio = new CabinAudio();
    this.cabinAudio.loadFile(file);
    this.cabinAudio.setPlaying(true);
    this.notify(`Cabin media loaded — "${file.name}" playing through 3-way speakers.`, "info");
    this.emit();
  }

  setCabinMediaPlaying(on: boolean): void {
    this.cabinAudio?.setPlaying(on);
    if (!on) this.vehicle?.applySoundExcursion(0, 0, 0);
    this.emit();
  }

  setCabinMediaVolume(v: number): void {
    this.cabinAudio?.setVolume(v);
  }

  setCabinBassBoost(db: number): void {
    this.cabinAudio?.setBassBoost(db);
    this.emit();
  }

  setCabinBandGain(band: "sub" | "woofer" | "tweeter", db: number): void {
    this.cabinAudio?.setBandGain(band, db);
    this.emit();
  }

  setCabinCrossover(loHz: number, hiHz: number): void {
    this.cabinAudio?.setCrossover(loHz, hiHz);
    this.emit();
  }

  /** Reworked dashboard: placement + design at runtime. */
  setDashPlacement(placement: string): void {
    this.vehicle?.setDashPlacement(placement as Parameters<NonNullable<Simulation["vehicle"]>["setDashPlacement"]>[0]);
    this.emit();
  }

  setDashDesign(design: string): void {
    this.vehicle?.setDashDesign(design as Parameters<NonNullable<Simulation["vehicle"]>["setDashDesign"]>[0]);
    this.emit();
  }

  cabinMediaState(): { loaded: boolean; playing: boolean; track: string; bassBoostDb: number } {
    return {
      loaded: !!this.cabinAudio,
      playing: this.cabinAudio?.playing ?? false,
      track: this.cabinAudio?.trackName ?? "",
      bassBoostDb: this.cabinAudio?.bassBoostDb ?? 6,
    };
  }

  /** Toggle the bloom post-pass (the frame governor can still shed it). */
  setBloom(on: boolean): void {
    this.bloomUserDisabled = !on;
    this.bloom.enabled = on;
    this.emit();
  }

  setTouchControl(control: "throttle" | "brake" | "steerLeft" | "steerRight", value: number): void {
    this.touchControls[control] = value;
    const t = this.touchInput;
    t.throttle = this.touchControls.throttle;
    t.brake = this.touchControls.brake;
    t.steer = THREE.MathUtils.clamp(this.touchControls.steerRight - this.touchControls.steerLeft, -1, 1);
    const keyThrottle = this.keys.has("KeyW") || this.keys.has("ArrowUp") ? 1 : 0;
    const keyBrake = this.keys.has("KeyS") || this.keys.has("ArrowDown") || this.keys.has("Space") ? 1 : 0;
    const keySteer = (this.keys.has("KeyA") || this.keys.has("ArrowLeft") ? -1 : 0) + (this.keys.has("KeyD") || this.keys.has("ArrowRight") ? 1 : 0);
    this.input.throttle = Math.max(t.throttle, keyThrottle);
    this.input.brake = Math.max(t.brake, keyBrake);
    this.input.steer = THREE.MathUtils.clamp(t.steer + keySteer, -1, 1);
  }

  setTouchInput(partial: Partial<DriveInput>): void {
    Object.assign(this.touchInput, partial);
  }

  setVehicle(id: string): void {
    if (!this.world || !this.vehicle) return;
    this.lampStates.set(this.vehicleId, this.vehicle.lamps);
    const oldPos = this.vehicle.position.clone();
    const oldHeading = this.vehicle.heading;
    const oldSpeed = this.vehicle.physics.vx;
    const oldGear = this.vehicle.gear;
    const oldWiper = this.vehicle.wiperMode;
    this.vehicle.dispose(this.scene);
    this.vehicleId = id;
    const spec = getVehicle(id);
    const lamps = this.lampStates.get(id) ?? createVehicleLampState(spec, hash(id + this.seed));
    this.lampStates.set(id, lamps);
    this.vehicle = new Vehicle(this.scene, spec, lamps);
    this.rebuildHorn(spec);
    for (const c of this.cabinState) {
      this.vehicle.setCabinLightTech(c.index, c.tech);
      this.vehicle.setCabinLight(c.index, c.on);
    }
    this.vehicle.setSpawn(oldPos.x, oldPos.z, oldHeading, this.world.heightAt(oldPos.x, oldPos.z));
    this.vehicle.speed = oldSpeed;
    // The cached `speed` field is refreshed from physics each update — the
    // real state restore has to hit the physics integrator directly.
    this.vehicle.physics.vx = oldSpeed;
    this.vehicle.gear = oldGear;
    this.vehicle.wiperMode = oldWiper;
    this.vehicle.engineRunning = this.engineRunning;
    this.vehicle.handbrake = this.handbrake;
    this.vehicle.setCameraViewMode(this.cameraView);
    this.vehicle.setTrafficSide(this.trafficSide);
    if (!spec.fog) this.fogOn = false;
    if (!spec.autoHeadlights && this.headlightMode === "auto") this.headlightMode = "low";
    this.scheduleShadowPrecompile();
    this.qualityHoldoff = 1.5;
    this.notify(`Now driving ${spec.name} (${spec.low.bulbCode} / ${spec.high.bulbCode}).`, "info");
    this.emit();
  }

  generate(seed: string, preset: RoadPreset, notify = true): void {
    this.seed = seed.trim() || "nightfall-2049";
    this.preset = preset;
    this.savedRoadPose = null;
    if (this.vehicle) this.vehicle.dispose(this.scene);
    if (this.world) this.world.dispose();
    const keep = new Set<THREE.Object3D>([
      this.sun,
      this.moon,
      this.sun.target,
      this.moon.target,
      this.hemi,
      this.stars,
      this.rain,
      this.skyEnv.sky,
    ]);
    const remove: THREE.Object3D[] = [];
    this.scene.children.forEach((c) => {
      if (!keep.has(c)) remove.push(c);
    });
    remove.forEach((c) => this.scene.remove(c));
    this.network = generateNetwork(this.seed, preset, this.environmentDensity);
    this.world = new World(this.scene, this.network);
    this.worldIndex = new RoadIndex(this.network);
    const spec = getVehicle(this.vehicleId);
    const lamps = this.lampStates.get(this.vehicleId) ?? createVehicleLampState(spec, hash(this.vehicleId + this.seed));
    this.lampStates.set(this.vehicleId, lamps);
    this.vehicle = new Vehicle(this.scene, spec, lamps);
    this.rebuildHorn(spec);
    for (const c of this.cabinState) {
      this.vehicle.setCabinLightTech(c.index, c.tech);
      this.vehicle.setCabinLight(c.index, c.on);
    }
    this.vehicle.setSpawn(
      this.network.spawn.x,
      this.network.spawn.z,
      this.network.spawn.heading,
      this.world.heightAt(this.network.spawn.x, this.network.spawn.z),
    );
    this.vehicle.setCameraViewMode(this.cameraView);
    this.vehicle.setTrafficSide(this.trafficSide);
    this.vehicle.engineRunning = this.engineRunning;
    this.vehicle.handbrake = this.handbrake;
    this.vehicle.gear = "D";
    this.lookYaw = 0;
    this.lookPitch = -0.03;
    this.selectedLampId = null;
    this.scheduleShadowPrecompile();
    this.qualityHoldoff = 1.5;
    if (notify) {
      this.notify(
        `Generated "${this.seed}" (${preset}) — ${this.network.edges.length} roads, ${this.world.streetlights.length} streetlights.`,
        "info",
      );
    }
    this.emit();
  }

  randomizeSeed(): void {
    const words = ["amber", "nocturne", "meridian", "sodium", "vector", "harbor", "cobalt", "willow", "photon", "atlas", "xenon", "kelvin"];
    const s = `${words[Math.floor(Math.random() * words.length)]}-${Math.floor(Math.random() * 9000 + 1000)}`;
    this.generate(s, this.preset);
  }

  // ------------------------- Streetlight editor -------------------------

  selectLamp(id: string | null): void {
    this.selectedLampId = id;
    this.world?.setSelectedLamp(id);
    this.emit();
  }

  setPlacementMode(tech: StreetLampTech | null, fixture: FixtureConfig = "single-long"): void {
    this.placement = tech ? { tech, fixture } : null;
    this.movingLampId = null;
    this.emit();
  }

  placeStreetlight(x: number, z: number): void {
    if (!this.world || !this.placement) return;
    const id = `lamp-custom-${Date.now()}-${Math.floor(Math.random() * 1e5)}`;
    this.world.createStreetlight({
      id,
      x,
      z,
      rotation: this.vehicle?.heading ?? 0,
      tech: this.placement.tech,
      fixture: this.placement.fixture,
      side: 1,
      group: "custom",
    });
    this.selectedLampId = id;
    this.world.rebuildLampVisuals();
    this.world.setSelectedLamp(id);
    this.notify(`Installed ${getStreetLampSpec(this.placement.tech).label} (${this.placement.fixture}).`, "info");
    this.emit();
  }

  rotateSelected(delta: number): void {
    const lamp = this.world?.getLamp(this.selectedLampId ?? "");
    if (!lamp) return;
    this.world!.setLampTransform(lamp.id, lamp.x, lamp.z, lamp.rotation + delta);
    this.emit();
  }

  startMoveSelected(): void {
    if (!this.selectedLampId) return;
    this.movingLampId = this.movingLampId ? null : this.selectedLampId;
    this.placement = null;
    this.emit();
  }

  duplicateSelected(): void {
    if (!this.world) return;
    const copy = this.world.duplicateStreetlight(this.selectedLampId ?? "");
    if (copy) {
      this.selectLamp(copy.id);
    }
  }

  removeSelected(): void {
    if (!this.world || !this.selectedLampId) return;
    this.world.removeStreetlight(this.selectedLampId);
    this.selectLamp(null);
  }

  /** Teleport parked near the selected streetlight to inspect its real 3D bulb & beam! */
  driveToSelectedLamp(): void {
    const lamp = this.getSelectedLamp();
    if (!lamp || !this.vehicle || !this.world) return;
    const px = lamp.x - Math.cos(lamp.rotation) * 10;
    const pz = lamp.z - Math.sin(lamp.rotation) * 10;
    const h = Math.atan2(lamp.x - px, lamp.z - pz);
    this.vehicle.setSpawn(px, pz, h, this.world.heightAt(px, pz));
    this.vehicle.physics.reset(0);
    this.vehicle.speed = 0;
    this.vehicle.gear = "P";
    this.setCameraView("exterior");
    this.emit();
  }

  setLampSchedule(id: string, schedule: LampSchedule): void {
    const lamp = this.world?.getLamp(id);
    if (lamp) {
      lamp.schedule = { ...schedule };
      this.emit();
    }
  }

  setGroupSchedule(group: string, schedule: LampSchedule): void {
    this.world?.setGroupSchedule(group, schedule);
    this.notify(`Schedule applied to ${group === "*" ? "all streetlights" : group}.`, "info");
    this.emit();
  }

  getLampGroups(): string[] {
    return this.world?.groups() ?? [];
  }

  getSelectedLamp(): import("./world").Streetlight | null {
    return this.world?.getLamp(this.selectedLampId ?? "") ?? null;
  }

  // ------------------------- Maintenance -------------------------

  maintenanceRows(filter: "all" | "failed" | "degraded" | "vehicle" | "street" = "all"): MaintenanceRow[] {
    const rows: MaintenanceRow[] = [];
    if (filter !== "street" && this.vehicle) {
      const entries = Object.entries(this.vehicle.lamps) as [keyof VehicleLampState, LampUnit | null][];
      for (const [key, unit] of entries) {
        if (!unit) continue;
        const cond = conditionLabel(unit);
        if (filter === "failed" && !unit.failed) continue;
        if (filter === "degraded" && cond === "Good" && !unit.failed) continue;
        rows.push({
          id: key,
          kind: "vehicle",
          headIndex: 0,
          tech: getUnitSpec(unit).shortLabel,
          location: VEHICLE_LAMP_LABELS[key] ?? `Vehicle ${key}`,
          hours: unit.hours,
          cycles: unit.cycles,
          remaining: estimatedRemainingHours(unit),
          lumens: lumenMaintenance(unit) * 100,
          condition: cond,
          phase: lampPhaseLabel(unit),
          failed: unit.failed,
          energyKwh: unit.energyKwh ?? 0,
          unit,
        });
      }
    }
    if (filter !== "vehicle" && this.world) {
      for (const lamp of this.world.streetlights) {
        for (let h = 0; h < lamp.heads.length; h++) {
          const unit = lamp.heads[h];
          const cond = conditionLabel(unit);
          if (filter === "failed" && !unit.failed) continue;
          if (filter === "degraded" && cond === "Good" && !unit.failed) continue;
          rows.push({
            id: lamp.id,
            kind: "streetlight",
            headIndex: h,
            tech: getStreetLampSpec(lamp.tech).shortLabel,
            location: `${lamp.id.slice(0, 18)} · H${h + 1} · ${lamp.group}`,
            hours: unit.hours,
            cycles: unit.cycles,
            remaining: estimatedRemainingHours(unit),
            lumens: lumenMaintenance(unit) * 100,
            condition: cond,
            phase: lampPhaseLabel(unit),
            failed: unit.failed,
            energyKwh: unit.energyKwh ?? 0,
            unit,
          });
        }
      }
    }
    return rows;
  }

  replaceLamp(row: MaintenanceRow, action: "lamp" | "electronics" | "assembly"): void {
    if (row.kind === "streetlight") {
      this.world?.maintainLamp(row.id, row.headIndex, action);
    } else if (this.vehicle) {
      const key = row.id as keyof VehicleLampState;
      const unit = this.vehicle.lamps[key];
      if (unit) {
        if (action === "electronics") {
          unit.failed = null;
          unit.electronicsAt = 0;
          unit.activeEmitters = unit.totalEmitters;
          unit.seed = (unit.seed + 0x27d4eb2f) | 0;
        } else if (action === "assembly") {
          const fresh = createVehicleLampState(this.vehicle.spec, (unit.seed + 0x68bc21eb) | 0);
          for (const k of Object.keys(this.vehicle.lamps) as (keyof VehicleLampState)[]) {
            const oldUnit = this.vehicle.lamps[k];
            const next = fresh[k];
            if (next && oldUnit) next.installCount = oldUnit.installCount + 1;
            if (next || this.vehicle.lamps[k] === null) {
              (this.vehicle.lamps as unknown as Record<string, LampUnit | null>)[k as string] = next;
            }
          }
        } else {
          const fresh = createVehicleLampState(this.vehicle.spec, (unit.seed + 0x68bc21eb) | 0);
          const replacement = fresh[key];
          if (replacement) {
            replacement.installCount = unit.installCount + 1;
            (this.vehicle.lamps as unknown as Record<string, LampUnit | null>)[key as string] = replacement;
          }
        }
      }
    }
    this.notify(`Serviced: ${row.location} (${action}).`, "info");
    this.emit();
  }

  replaceAllFailed(): void {
    let count = 0;
    if (this.vehicle) {
      const fresh = createVehicleLampState(this.vehicle.spec, (Date.now() & 0xfffffff) ^ 0x51a7);
      const rec = this.vehicle.lamps as unknown as Record<string, LampUnit | null>;
      const fRec = fresh as unknown as Record<string, LampUnit | null>;
      for (const k of Object.keys(rec)) {
        const u = rec[k];
        if (u?.failed && fRec[k]) {
          fRec[k]!.installCount = u.installCount + 1;
          rec[k] = fRec[k];
          count++;
        }
      }
    }
    if (this.world) {
      for (const lamp of this.world.streetlights) {
        for (let h = 0; h < lamp.heads.length; h++) {
          if (lamp.heads[h].failed) {
            this.world.maintainLamp(lamp.id, h, "lamp");
            count++;
          }
        }
      }
    }
    this.notify(count > 0 ? `Fleet service complete: replaced ${count} failed lamp(s).` : "No failed lamps to replace.", "info");
    this.emit();
  }

  lampCounts(): { total: number; failed: number; degraded: number; hours: number; kwh: number; vehFailed: number; vehWatts: number } {
    let total = 0;
    let failed = 0;
    let degraded = 0;
    let hours = 0;
    let kwh = 0;
    if (this.world) {
      for (const lamp of this.world.streetlights) {
        for (const unit of lamp.heads) {
          total++;
          hours += unit.hours;
          kwh += unit.energyKwh ?? 0;
          if (unit.failed) failed++;
          else if (conditionLabel(unit) !== "Good") degraded++;
        }
      }
    }
    let vehFailed = 0;
    let vehWatts = 0;
    if (this.vehicle) {
      for (const u of Object.values(this.vehicle.lamps) as (LampUnit | null)[]) {
        if (!u) continue;
        if (u.failed) vehFailed++;
        vehWatts += lampCurrentAmps(u) * u.volts;
      }
    }
    return { total, failed, degraded, hours, kwh, vehFailed, vehWatts };
  }

  // ------------------------- Persistence -------------------------

  save(): string {
    const data = {
      version: 2,
      seed: this.seed,
      preset: this.preset,
      vehicleId: this.vehicleId,
      timeMinutes: this.timeMinutes,
      day: this.day,
      weather: this.weather,
      trafficSide: this.trafficSide,
      environmentDensity: this.environmentDensity,
      headlightMode: this.headlightMode,
      fogOn: this.fogOn,
      engineRunning: this.engineRunning,
      autoReverse: this.autoReverse,
      lampStates: Array.from(this.lampStates.entries()),
      currentLamps: this.vehicle?.lamps,
      hornWear: this.hornWear,
      cabinLights: this.cabinState,
      wiperMode: this.vehicle?.wiperMode ?? "off",
      streetlights: this.world?.exportStreetlights() ?? [],
      notifications: this.notifications.slice(0, 20),
    };
    const json = JSON.stringify(data);
    try {
      localStorage.setItem(SAVE_KEY, json);
    } catch {
      this.notify("Save exceeded browser storage; use Export file instead.", "warning");
    }
    this.notify("Session saved (map, lamps, schedules, bulb aging & settings).", "info");
    return json;
  }

  load(json?: string): boolean {
    try {
      const raw = json ?? localStorage.getItem(SAVE_KEY);
      if (!raw) {
        this.notify("No saved session found.", "warning");
        return false;
      }
      const data = JSON.parse(raw) as {
        seed: string;
        preset: RoadPreset;
        vehicleId: string;
        timeMinutes: number;
        day: number;
        weather: Weather;
        trafficSide?: "left" | "right";
        environmentDensity?: number;
        headlightMode: HeadlightMode;
        fogOn: boolean;
        engineRunning?: boolean;
        autoReverse?: boolean;
        lampStates?: [string, Record<string, Partial<LampUnit> | null>][];
        currentLamps?: Record<string, Partial<LampUnit> | null>;
        streetlights?: SerializedStreetlight[];
        notifications?: Notification[];
        hornWear?: number;
        cabinLights?: { index: number; on: boolean; tech: string }[];
        wiperMode?: string;
      };
      this.lampStates = new Map();
      if (data.lampStates) {
        for (const [vid, rawState] of data.lampStates) {
          const sp = getVehicle(vid);
          this.lampStates.set(vid, normalizeVehicleLampState(sp, rawState, hash(vid + data.seed)));
        }
      }
      this.vehicleId = getVehicle(data.vehicleId).id;
      this.timeMinutes = data.timeMinutes ?? 1200;
      this.day = data.day ?? 1;
      this.weather = data.weather ?? "clear";
      this.trafficSide = data.trafficSide ?? "right";
      this.environmentDensity = data.environmentDensity ?? 1;
      this.headlightMode = data.headlightMode ?? "low";
      this.fogOn = Boolean(data.fogOn);
      this.engineRunning = data.engineRunning ?? true;
      this.autoReverse = data.autoReverse ?? true;
      this.notifications = data.notifications ?? [];
      this.generate(data.seed, data.preset, false);
      if (data.currentLamps && this.vehicle) {
        const migrated = normalizeVehicleLampState(this.vehicle.spec, data.currentLamps, hash(this.vehicleId + this.seed));
        this.vehicle.lamps = migrated;
        this.lampStates.set(this.vehicleId, migrated);
      }
      if (data.streetlights?.length) this.world?.importStreetlights(data.streetlights);
      if (typeof data.hornWear === "number") {
        this.hornWear = Math.min(1, Math.max(0, data.hornWear));
        this.horn.setWear(this.hornWear);
      }
      if (Array.isArray(data.cabinLights)) {
        for (const c of data.cabinLights) {
          if (c && typeof c.index === "number") {
            this.setCabinLightTech(c.index, (c.tech as CabinLightTech) ?? "incandescent");
            this.setCabinLight(c.index, Boolean(c.on));
          }
        }
      }
      if (typeof data.wiperMode === "string") this.setWiperMode(data.wiperMode);
      this.world?.setWet(this.weather === "rain");
      if (this.vehicle) this.vehicle.wet = this.weather === "rain";
      this.notify("Session loaded: map, bulb aging, schedules and maintenance restored.", "info");
      this.emit();
      return true;
    } catch (err) {
      this.notify(`Load failed: ${(err as Error).message}`, "warning");
      return false;
    }
  }

  hasSave(): boolean {
    return localStorage.getItem(SAVE_KEY) !== null;
  }

  setTrafficSide(side: "left" | "right"): void {
    this.trafficSide = side;
    this.vehicle?.setTrafficSide(side);
    this.notify(`Traffic side: ${side === "right" ? "right-hand" : "left-hand"} — asymmetric low-beam kick updated.`, "info");
    this.emit();
  }

  setEnvironmentDensity(density: number): void {
    this.environmentDensity = density;
    this.emit();
  }

  setRenderMode(mode: RenderMode): void {
    this.renderMode = mode;
    this.qualityTimer = 0;
    this.qualityFrames = 0;
    this.upCooldown = 0;
    this.emit();
  }

  setTimeScale(scale: number): void {
    this.timeScale = scale;
    if (this.paused) this.paused = false;
    this.emit();
  }

  stepTimeScale(dir: -1 | 1): void {
    const idx = TIME_SCALES.findIndex((t) => t.value === this.timeScale);
    const base = idx < 0 ? 0 : idx;
    const next = Math.max(0, Math.min(TIME_SCALES.length - 1, base + dir));
    this.timeScale = TIME_SCALES[next].value;
    this.emit();
  }

  setPaused(p: boolean): void {
    this.paused = p;
    this.emit();
  }

  setWeather(w: Weather): void {
    this.weather = w;
    this.world?.setWet(w === "rain");
    if (this.vehicle) this.vehicle.wet = w === "rain";
    // Rain turns the wipers on automatically (intermittent), like a real car.
    if (w === "rain" && this.vehicle && this.vehicle.wiperMode === "off") {
      this.vehicle.wiperMode = "intermittent";
      this.notify("Rain detected — wipers set to intermittent.", "info");
    }
    this.emit();
  }

  setTimeOfDay(hours: number, minutes: number): void {
    this.timeMinutes = ((hours * 60 + minutes) % 1440 + 1440) % 1440;
    this.emit();
  }

  /** Step the clock and lamps by a small discrete interval (great while paused!). */
  stepMinutes(minutes: number): void {
    const sec = minutes * 60;
    this.world?.updateLamps(sec, this.ambient, this.timeMinutes, 1, this.weather === "rain" ? 9 : 14);
    if (this.vehicle) {
      this.vehicle.stepLamps(sec, this.resolveLightPower(), this.lampRng, this.ambient, this.weather, this.camera.position);
    }
    this.timeMinutes += minutes;
    while (this.timeMinutes >= 1440) {
      this.timeMinutes -= 1440;
      this.day++;
    }
    this.emit();
  }

  advanceHours(hours: number): void {
    if (hours >= 24) {
      this.advanceDays(hours / 24);
      return;
    }
    const sec = hours * 3600;
    const step = 600;
    let rem = sec;
    while (rem > 0) {
      const dt = Math.min(step, rem);
      this.world?.updateLamps(dt, this.ambient, this.timeMinutes, 1);
      if (this.vehicle) {
        this.vehicle.stepLamps(dt, this.resolveLightPower(), this.lampRng, this.ambient, this.weather);
      }
      this.timeMinutes += dt / 60;
      while (this.timeMinutes >= 1440) {
        this.timeMinutes -= 1440;
        this.day++;
      }
      rem -= dt;
    }
    this.notify(`Fast-forwarded ${hours} hour(s). Lamp hours and warm-up updated.`, "info");
    this.emit();
  }

  advanceDays(days: number): void {
    const seconds = days * 86400;
    this.world?.fastForwardLamps(seconds);
    this.timeMinutes += seconds / 60;
    while (this.timeMinutes >= 1440) {
      this.timeMinutes -= 1440;
      this.day++;
    }
    if (this.vehicle) {
      const power = this.resolveLightPower();
      // Step vehicle bulbs in daily chunks so large jumps (e.g. 365 days) stay instant!
      const chunkSec = days > 30 ? 21600 : 3600;
      let rem = seconds;
      while (rem > 0) {
        const dt = Math.min(chunkSec, rem);
        this.vehicle.stepLamps(dt, power, this.lampRng, this.ambient, this.weather);
        rem -= dt;
      }
    }
    const label = days >= 365 ? `${(days / 365).toFixed(days % 365 === 0 ? 0 : 1)} year(s)` : `${days} day(s)`;
    this.notify(`Fast-forwarded ${label}. All bulb operating hours and Weibull failures updated.`, "info");
    this.emit();
  }

  private pushNote(text: string, kind: Notification["kind"]): void {
    this.notifications.unshift({ id: this.noteId++, text, kind, at: Date.now() });
    if (this.notifications.length > 60) this.notifications.length = 60;
  }

  notify(text: string, kind: Notification["kind"] = "info"): void {
    this.pushNote(text, kind);
    this.emit();
  }

  clearNotifications(): void {
    this.notifications = [];
    this.emit();
  }

  private emit(): void {
    this.version++;
    this.snapshot = this.buildSnapshot(this.version);
    this.listeners.forEach((l) => l());
  }

  private buildSnapshot(version: number): Snapshot {
    const counts = this.lampCounts();
    const power = this.vehicle ? this.resolveLightPower() : null;
    const hh = Math.floor(this.timeMinutes / 60) % 24;
    const mm = Math.floor(this.timeMinutes % 60);
    const v = this.vehicle;
    return {
      version,
      speedKmh: v?.speedKmh ?? 0,
      gear: v?.gear ?? "P",
      engineRunning: this.engineRunning,
      systemVolts: v?.systemVolts ?? 12.4,
      handbrake: this.handbrake,
      autoReverse: this.autoReverse,
      flashToPass: this.flashToPass,
      atAimWall: Boolean(v && this.world?.isOnApron(v.position.x, v.position.z)),
      timeLabel: `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`,
      day: this.day,
      timeScale: this.timeScale,
      paused: this.paused,
      weather: this.weather,
      vehicleId: this.vehicleId,
      vehicleName: v?.spec.name ?? "",
      vehicleCategory: v?.spec.category ?? "",
      headlightMode: this.headlightMode,
      fogOn: this.fogOn,
      fogEquipped: Boolean(v?.spec.fog),
      autoEquipped: Boolean(v?.spec.autoHeadlights),
      leftSignal: this.leftSignal,
      rightSignal: this.rightSignal,
      hazard: this.hazard,
      cameraView: this.cameraView,
      seed: this.seed,
      preset: this.preset,
      ambient: this.ambient,
      lampTotal: counts.total,
      lampFailed: counts.failed,
      lampDegraded: counts.degraded,
      vehicleLampFailed: counts.vehFailed,
      totalStreetKwh: counts.kwh,
      vehicleDrawWatts: counts.vehWatts,
      notifications: this.notifications,
      selectedLampId: this.selectedLampId,
      placement: this.placement,
      lowBeamOn: power?.low ?? false,
      highBeamOn: power?.high ?? false,
      drlOn: power?.drl ?? false,
      lowHighSupported: v?.spec.simultaneousLowHigh ?? false,
      lampTech: v ? `${getLampSpec(v.spec.low.tech).shortLabel} / ${getLampSpec(v.spec.high.tech).shortLabel}` : "",
      fps: Math.round(this.fpsSmooth),
      lampHours: counts.hours,
      statusMessage: this.statusMessage(),
      trafficSide: this.trafficSide,
      environmentDensity: this.environmentDensity,
      repositioning: this.movingLampId !== null,
      renderMode: this.renderMode,
      renderScale: this.pixelRatio,
      gearIndex: v?.physics.gearIndex ?? 0,
      hornOn: this.hornOn,
      hornWear: this.hornWear,
      hornLabel: hornUnitLabel(this.vehicle?.spec.horn?.units ?? []),
      impactG: this.impactG,
      cabinLights: (this.vehicle?.cabinLightState() ?? []).map((c) => ({ on: c.on, tech: c.tech })),
      audioLevels: this.cabinAudio?.playing
        ? this.cabinAudio.levels()
        : { sub: 0, woofer: 0, tweeter: 0 },
      dashPlacement: v?.spec.dash?.placement ?? "cluster",
      dashDesign: v?.spec.dash?.design ?? v?.spec.dashTheme ?? "ice",
      matrixLed: v ? v.spec.low.tech === "matrix-led" || v.spec.high.tech === "matrix-led" : false,
      matrixReliefOn: this.matrixReliefOn,
      wiperMode: v?.wiperMode ?? "off",
      absActive: v?.physics.absActive ?? false,
      suspPitchDeg: (v?.physics.suspPitch ?? 0) * (180 / Math.PI),
      suspRollDeg: (v?.physics.suspRoll ?? 0) * (180 / Math.PI),
      bloomOn: this.bloom ? this.bloom.enabled : true,
      lateralG: v?.physics.lateralG ?? 0,
      longitudinalG: v?.physics.longitudinalG ?? 0,
      slipFrontDeg: (v?.physics.slipFront ?? 0) * (180 / Math.PI),
      slipRearDeg: (v?.physics.slipRear ?? 0) * (180 / Math.PI),
      rpm: v?.physics.rpm ?? 0,
      surface: v?.surfaceName ?? "",
      surfaceMu: v?.physics.surface.mu ?? 1.06,
      inputThrottle: this.input.throttle,
      inputBrake: this.input.brake,
      inputSteer: this.input.steer,
    };
  }

  private statusMessage(): string {
    const v = this.vehicle;
    if (!v) return "";
    const parts = [`${v.spec.name} · ${v.systemVolts.toFixed(1)}V`];
    if (this.headlightMode === "low_high") {
      parts.push(v.spec.simultaneousLowHigh ? "low + high dual circuit" : "H4 high-only interlock");
    } else if (this.flashToPass) {
      parts.push("flash-to-pass");
    }
    return parts.join(" · ");
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): Snapshot => this.snapshot;

  dispose(): void {
    if (this.shadowPrecompileTimer !== null) {
      clearTimeout(this.shadowPrecompileTimer);
      this.shadowPrecompileTimer = null;
    }
    this.horn.dispose();
    this.cabinAudio?.dispose();
    this.cabinAudio = null;
    this.bloom?.dispose();
    this.renderer.setAnimationLoop(null);
    this.containerRO?.disconnect();
    this.containerRO = null;
    window.removeEventListener("resize", this.onResize);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.clearHeldInputs);
    document.removeEventListener("visibilitychange", this.onVisibility);
    const el = this.renderer.domElement;
    el.removeEventListener("pointerdown", this.onPointerDown);
    el.removeEventListener("dblclick", this.onDoubleClick);
    el.removeEventListener("wheel", this.onWheel);
    el.removeEventListener("contextmenu", this.onContextMenu);
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("pointercancel", this.onPointerUp);
    this.vehicle?.dispose(this.scene);
    this.world?.dispose();
    this.skyEnv.dispose(this.scene);
    this.renderer.dispose();
    el.remove();
  }
}

const ENV_SKY_DAY = new THREE.Color();
const ENV_SKY = new THREE.Color();
const ENV_DUSK = new THREE.Color();
const ENV_FOG_NIGHT = new THREE.Color();
const ENV_HEMI_NIGHT = new THREE.Color();
const ENV_SUN_RAMP = new THREE.Color();
const ENV_SUN_DIR = new THREE.Vector3();
const ENV_ORIGIN = new THREE.Vector3();

/** Human label for a horn unit set, e.g. "Dual disc". */
function hornUnitLabel(units: readonly { kind: string }[]): string {
  if (!units.length) return "Disc";
  const kinds = new Set(units.map((u) => u.kind));
  const count = units.length > 1 ? "Dual " : "";
  const name = kinds.size > 1 ? "disc + spiral" : kinds.has("spiral") ? "spiral" : "disc";
  return `${count}${name}`;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Create the WebGL renderer, retrying with safer options on constrained
 * devices/browsers where the preferred context fails. Surfaces a clear error
 * (instead of a blank screen) when WebGL is unavailable entirely.
 */
function createRenderer(): THREE.WebGLRenderer {
  const attempts: THREE.WebGLRendererParameters[] = [
    { antialias: true, powerPreference: "high-performance" },
    { antialias: true, powerPreference: "default" },
    { antialias: false, powerPreference: "default", failIfMajorPerformanceCaveat: false },
  ];
  let lastError: unknown = null;
  for (const params of attempts) {
    try {
      return new THREE.WebGLRenderer(params);
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(`WebGL initialization failed: ${(lastError as Error)?.message ?? lastError}`);
}

export { LIGHT_MODES, CAMERA_VIEWS };
export type { VehicleSpec, LampSchedule, StreetLampTech, FixtureConfig };
