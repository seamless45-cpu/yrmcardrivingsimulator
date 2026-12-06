// Drivable vehicle: sculpted body-type-specific 3D models, recessed headlamp
// housings containing live 3D bulb assemblies, factory lighting rigs, tail and
// sequential signal housings, refined cockpit, rear-view mirror and 6 cameras.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { ConvexGeometry } from "three/addons/geometries/ConvexGeometry.js";
import {
  beamCandela,
  getVehicle,
  type CabinLightTech,
  type CameraView,
  type DashDesign,
  type DashPlacement,
  type HeadlightMode,
  type VehicleLampState,
  type VehicleSpec,
} from "./vehicles";
import {
  getLampSpec,
  stepLamp,
  type LampUnit,
} from "./lamps";
import type { RoadIndex } from "./roadgen";
import { beamPatternTexture, createInstrumentTexture, glareTexture, reflectionStreakTexture, streetPoolTexture, type InstrumentState } from "./textures";
import { createBulbModel, type BulbRig } from "./bulbModels";
import type { Rng } from "./rng";
import { LUX } from "./photometry";
import { CarPhysics, GRASS_SURFACE, ROAD_SURFACE, WET_ROAD_SURFACE, type Gear } from "./carPhysics";

function normalizeAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export interface DriveInput {
  throttle: number;
  brake: number;
  steer: number;
  handbrake?: boolean;
}

export interface LightPower {
  low: boolean;
  high: boolean;
  fog: boolean;
  parking: boolean;
  drl: boolean;
  tail: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  reverse: boolean;
  hazard: boolean;
}

interface SignalSegment {
  mat: THREE.MeshStandardMaterial;
  side: "left" | "right";
  index: number;
  total: number;
  front?: boolean;
}

interface RearEmitter {
  mat: THREE.MeshStandardMaterial;
  kind: "tail" | "brake" | "reverse" | "chmsl" | "plate";
  side: "left" | "right" | "center";
}

interface FrontEmitter {
  mat: THREE.MeshStandardMaterial;
  kind: "low" | "high" | "fog" | "drl" | "park" | "marker";
  side: "left" | "right" | "center";
}

interface VolumetricCone {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  kind: "low" | "high" | "fog";
  side: "left" | "right";
}

interface GlareSprite {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  kind: "low" | "high" | "fog";
  side: "left" | "right";
  baseScale: number;
}

let sharedGlareTex: THREE.Texture | null = null;
function getGlareTex(): THREE.Texture {
  if (!sharedGlareTex) sharedGlareTex = glareTexture();
  return sharedGlareTex;
}

/** Smooth parabolic reflector bowl pointing along +z. */
function reflectorBowlGeometry(radius: number, depth: number): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const r = Math.max(0.008, t * radius);
    const y = (t * t) * depth - depth;
    pts.push(new THREE.Vector2(r, y));
  }
  const geo = new THREE.LatheGeometry(pts, 18);
  geo.rotateX(Math.PI / 2);
  return geo;
}

/**
 * Tapered open volumetric haze cone. Base at z=0 opens toward +z. Axial
 * alpha fades IN from the lamp (so the beam never clips through the car's
 * nose) then falls off with distance.
 */
function beamConeGeometry(rNear: number, rFar: number, length: number): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(rNear, rFar, length, 16, 1, true);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0, length * 0.5);
  const pos = geo.getAttribute("position");
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    const t = z / length;
    // Transparent at the aperture, bright in the near field, gone far away.
    const rise = Math.min(1, t / 0.09);
    const fall = Math.max(0, 1 - t);
    const w = rise * rise * fall * fall;
    colors[i * 3] = w;
    colors[i * 3 + 1] = w;
    colors[i * 3 + 2] = w;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geo;
}

export class Vehicle {
  spec: VehicleSpec;
  lamps: VehicleLampState;
  group = new THREE.Group();
  position = new THREE.Vector3();
  heading = 0;
  speed = 0; // m/s, signed
  steer = 0;
  gear: Gear = "P";
  engineRunning = true;
  handbrake = false;
  cameraView: CameraView = "driver";
  headlightMode: HeadlightMode = "off";
  fogOn = false;
  leftSignal = false;
  rightSignal = false;
  hazard = false;
  odometer = 0;
  trafficSide: "left" | "right" = "right";
  wet = false;
  surfaceName = "Dry asphalt";
  physics: CarPhysics;
  failureQueue: { id: string; component: string }[] = [];
  camZoom = 1;

  private bodyRoot = new THREE.Group();
  private exteriorGlass: THREE.Mesh[] = [];
  private wheels: THREE.Group[] = [];
  private frontWheelPivots: THREE.Group[] = [];
  private wheelPivots: THREE.Group[] = [];
  private wheelPivotBase: { x: number; y: number; z: number }[] = [];
  private lowSpot!: THREE.SpotLight;
  private highSpot!: THREE.SpotLight;
  private fogSpot!: THREE.SpotLight;
  private tailSpot!: THREE.SpotLight;
  private reverseSpot!: THREE.SpotLight;
  private lowMap: THREE.Texture | null = null;
  private highMap: THREE.Texture | null = null;
  private fogMap: THREE.Texture | null = null;
  private signalSegments: SignalSegment[] = [];
  private rearEmitters: RearEmitter[] = [];
  private frontEmitters: FrontEmitter[] = [];
  /** Additive ground light pools (front beam wash + rear brake wash). */
  private groundPools: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; kind: "front" | "rear" }[] = [];
  private bulbRigs: { rig: BulbRig; primary: keyof VehicleLampState; secondary?: keyof VehicleLampState; lastQ?: number }[] = [];
  private cones: VolumetricCone[] = [];
  private glares: GlareSprite[] = [];
  private steeringWheel!: THREE.Group;
  private shifterPivot!: THREE.Object3D;
  private signalStalk!: THREE.Object3D;
  private dashBacklightMat!: THREE.MeshStandardMaterial;
  private instrument: ReturnType<typeof createInstrumentTexture>;
  private mirrorTarget: THREE.WebGLRenderTarget;
  private mirrorCamera: THREE.PerspectiveCamera;
  private lastInstrument = 0;
  private signalClock = 0;
  private signalPhase = 0;
  private fwd = new THREE.Vector3();
  private invExposure = 1;
  private bodyRoll = 0;
  private bodyPitch = 0;
  private camFov = 68;
  private bobPhase = 0;
  private currentVolts = 13.8;
  private lampXOffset = 0.56;
  private paintMat: THREE.MeshPhysicalMaterial | null = null;
  private paintBaseRoughness = 0.24;
  private wetApplied: boolean | null = null;
  private reflectionStreaks: THREE.InstancedMesh | null = null;
  private streakTex: THREE.CanvasTexture | null = null;
  private streakMat: THREE.MeshBasicMaterial | null = null;

  constructor(scene: THREE.Scene, spec: VehicleSpec, lamps: VehicleLampState) {
    this.spec = spec;
    this.lamps = lamps;
    // Yaw outermost so suspension pitch/roll tilt in the car's own frame.
    this.group.rotation.order = "YXZ";
    this.currentVolts = spec.electricalVolts;
    this.instrument = createInstrumentTexture(spec.dashTheme);
    this.physics = new CarPhysics({
      massKg: spec.massKg,
      wheelBase: spec.wheelBase,
      maxPowerKw: spec.maxPowerKw,
      body: spec.body,
      drive: spec.drive,
      cgHeight: spec.cgHeight,
      cdA: spec.cdA,
      wheelRadius: spec.wheelRadius,
    });
    this.mirrorTarget = new THREE.WebGLRenderTarget(320, 160, { type: THREE.HalfFloatType });
    this.mirrorCamera = new THREE.PerspectiveCamera(46, 2, 0.15, 420);
    this.group.add(this.bodyRoot);
    this.buildModel();
    this.buildCockpit();
    this.buildLighting();
    this.buildReflectionStreaks(scene);
    this.syncCabinVisibility();
    scene.add(this.group);
  }

  get systemVolts(): number {
    return this.currentVolts;
  }

  private paint(): THREE.MeshPhysicalMaterial {
    // Automotive paint: metallic base coat under a glossy clearcoat so
    // streetlights, headlamps and the sky paint moving specular reflections
    // across the bodywork exactly like real car paint.
    const roughness = this.spec.body === "van" ? 0.42 : 0.24;
    this.paintBaseRoughness = roughness;
    const mat = new THREE.MeshPhysicalMaterial({
      color: this.spec.paint,
      metalness: this.spec.body === "van" ? 0.35 : 0.74,
      roughness,
      clearcoat: 1,
      clearcoatRoughness: 0.055,
      envMapIntensity: 1.05,
    });
    this.paintMat = mat;
    return mat;
  }

  private buildModel(): void {
    const s = this.spec;
    const body = this.bodyRoot;
    const W = s.width;
    const L = s.length;
    const rW = s.wheelRadius;
    const groundClear = s.body === "pickup" ? 0.34 : s.body === "suv" ? 0.24 : s.body === "van" ? 0.26 : s.body === "gt" ? 0.13 : 0.18;
    const paint = this.paint();
    const trim = new THREE.MeshStandardMaterial({ color: s.accentColor === 0x1b1e22 ? 0x16191d : 0x171a1f, roughness: 0.74, metalness: 0.15 });
    const darkRubber = new THREE.MeshStandardMaterial({ color: 0x0f1114, roughness: 0.9, metalness: 0.04 });
    const chrome = new THREE.MeshStandardMaterial({ color: 0xc8ced6, roughness: 0.18, metalness: 0.94 });
    const exhaustMat = new THREE.MeshStandardMaterial({ color: 0x8e96a0, roughness: 0.26, metalness: 0.92 });
    const extGlass = new THREE.MeshStandardMaterial({
      color: 0x0b141d,
      roughness: 0.06,
      metalness: 0.42,
      transparent: true,
      opacity: 0.84,
      envMapIntensity: 1.5,
    });

    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, cast = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = cast;
      m.receiveShadow = true;
      body.add(m);
      return m;
    };

    const addCabinCanopy = (
      beltY: number,
      roofY: number,
      lw: number,
      uw: number,
      lf: number,
      lr: number,
      uf: number,
      ur: number,
      solidRearBox = false,
    ) => {
      const pts = [
        new THREE.Vector3(-lw / 2, beltY, lf),
        new THREE.Vector3(lw / 2, beltY, lf),
        new THREE.Vector3(lw / 2, beltY, lr),
        new THREE.Vector3(-lw / 2, beltY, lr),
        new THREE.Vector3(-uw / 2, roofY, uf),
        new THREE.Vector3(uw / 2, roofY, uf),
        new THREE.Vector3(uw / 2, roofY, ur),
        new THREE.Vector3(-uw / 2, roofY, ur),
      ];
      const canopy = add(new ConvexGeometry(pts), solidRearBox ? paint : extGlass, 0, 0, 0);
      if (!solidRearBox) this.exteriorGlass.push(canopy);
      // Painted roof skin (stays visible in exterior & casts clean shadow)
      const roof = add(new RoundedBoxGeometry(uw * 1.01, 0.06, uf - ur + 0.08, 3, 0.025), paint, 0, roofY + 0.01, (uf + ur) / 2);
      roof.userData.isRoof = true;

      // Sculpted A-pillars & C-pillars connecting beltline to roof (visible inside driver view too!)
      for (const side of [-1, 1]) {
        const aBot = new THREE.Vector3(side * (lw * 0.49), beltY, lf);
        const aTop = new THREE.Vector3(side * (uw * 0.49), roofY, uf);
        const aLen = aBot.distanceTo(aTop);
        const aPillar = new THREE.Mesh(new THREE.BoxGeometry(0.055, aLen, 0.065), paint);
        aPillar.position.copy(aBot).add(aTop).multiplyScalar(0.5);
        aPillar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), aTop.clone().sub(aBot).normalize());
        body.add(aPillar);

        const cBot = new THREE.Vector3(side * (lw * 0.49), beltY, lr);
        const cTop = new THREE.Vector3(side * (uw * 0.49), roofY, ur);
        const cLen = cBot.distanceTo(cTop);
        const cPillar = new THREE.Mesh(new THREE.BoxGeometry(0.065, cLen, 0.14), paint);
        cPillar.position.copy(cBot).add(cTop).multiplyScalar(0.5);
        cPillar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), cTop.clone().sub(cBot).normalize());
        body.add(cPillar);

        // B-pillar
        const midZ = (lf + lr) * 0.5;
        const bPillar = new THREE.Mesh(new THREE.BoxGeometry(0.05, roofY - beltY, 0.085), trim);
        bPillar.position.set(side * ((lw + uw) * 0.245), (beltY + roofY) * 0.5, midZ);
        bPillar.rotation.z = side * Math.atan2((lw - uw) * 0.5, roofY - beltY);
        body.add(bPillar);
      }
      // Interior upper windshield header bar + sun visors
      add(new THREE.BoxGeometry(uw * 0.96, 0.06, 0.09), trim, 0, roofY - 0.02, uf - 0.03, false);
    };

    // --- Body-type-specific sculpted chassis ---
    if (s.body === "wagon") {
      // Classic 1986 boxy estate (Valiant 240 Turbo)
      add(new RoundedBoxGeometry(W, 0.54, L, 3, 0.06), paint, 0, groundClear + 0.34, 0);
      add(new RoundedBoxGeometry(W * 0.95, 0.16, L * 0.34, 3, 0.035), paint, 0, groundClear + 0.67, L * 0.31);
      addCabinCanopy(groundClear + 0.72, s.height, W * 0.88, W * 0.78, L * 0.15, -L * 0.45, L * 0.07, -L * 0.41);
      // Black rubber bumper blocks & side rub strip
      add(new RoundedBoxGeometry(W * 1.03, 0.15, 0.18, 2, 0.03), darkRubber, 0, groundClear + 0.24, L * 0.5 + 0.01);
      add(new RoundedBoxGeometry(W * 1.03, 0.15, 0.18, 2, 0.03), darkRubber, 0, groundClear + 0.25, -L * 0.5 - 0.01);
      for (const side of [-1, 1]) {
        add(new THREE.BoxGeometry(0.035, 0.06, L * 0.94), darkRubber, side * (W * 0.5 + 0.006), groundClear + 0.42, 0, false);
        // Classic chrome roof rails
        add(new THREE.CylinderGeometry(0.018, 0.018, L * 0.44, 8), chrome, side * (W * 0.33), s.height + 0.07, -L * 0.17, false).rotation.x = Math.PI / 2;
      }
      // Classic chrome-framed slatted grille
      add(new RoundedBoxGeometry(W * 0.44, 0.22, 0.05, 2, 0.015), chrome, 0, s.headlampY, L * 0.5 + 0.005);
      add(new THREE.BoxGeometry(W * 0.4, 0.18, 0.055), darkRubber, 0, s.headlampY, L * 0.5 + 0.012);
      const diag = add(new THREE.BoxGeometry(W * 0.34, 0.022, 0.062), chrome, 0, s.headlampY, L * 0.5 + 0.015, false);
      diag.rotation.z = 0.42;
      add(new THREE.CylinderGeometry(0.032, 0.032, 0.16, 10), exhaustMat, -W * 0.3, groundClear + 0.07, -L * 0.5 - 0.04, false).rotation.x = Math.PI / 2;
    } else if (s.body === "hatch") {
      // Compact 1998 5-door hatch (Aster 1.6 GLi)
      add(new RoundedBoxGeometry(W, 0.48, L, 4, 0.11), paint, 0, groundClear + 0.34, 0);
      const hood = add(new RoundedBoxGeometry(W * 0.92, 0.16, L * 0.3, 4, 0.06), paint, 0, groundClear + 0.62, L * 0.31);
      hood.rotation.x = 0.12;
      addCabinCanopy(groundClear + 0.69, s.height, W * 0.85, W * 0.72, L * 0.17, -L * 0.42, L * 0.06, -L * 0.31);
      add(new RoundedBoxGeometry(W * 0.99, 0.15, 0.16, 3, 0.05), darkRubber, 0, groundClear + 0.19, L * 0.49);
      add(new RoundedBoxGeometry(W * 0.99, 0.15, 0.16, 3, 0.05), darkRubber, 0, groundClear + 0.21, -L * 0.49);
      // Small roof hatch lip spoiler
      add(new RoundedBoxGeometry(W * 0.72, 0.05, 0.14, 2, 0.02), paint, 0, s.height - 0.01, -L * 0.34);
      add(new RoundedBoxGeometry(W * 0.42, 0.12, 0.04, 2, 0.02), darkRubber, 0, s.headlampY - 0.03, L * 0.5 + 0.005);
      add(new THREE.CylinderGeometry(0.03, 0.03, 0.14, 10), exhaustMat, -W * 0.28, groundClear + 0.06, -L * 0.5 - 0.03, false).rotation.x = Math.PI / 2;
    } else if (s.body === "sedan") {
      // Executive 2006 3-box sedan (Meridian E320 CDI)
      add(new RoundedBoxGeometry(W, 0.46, L, 5, 0.11), paint, 0, groundClear + 0.36, 0);
      const hood = add(new RoundedBoxGeometry(W * 0.93, 0.17, L * 0.32, 4, 0.06), paint, 0, groundClear + 0.64, L * 0.31);
      hood.rotation.x = 0.07;
      add(new RoundedBoxGeometry(W * 0.92, 0.18, L * 0.23, 4, 0.06), paint, 0, groundClear + 0.65, -L * 0.36);
      addCabinCanopy(groundClear + 0.72, s.height, W * 0.84, W * 0.71, L * 0.16, -L * 0.27, L * 0.04, -L * 0.17);
      // Lower chrome-accented bumpers & side beltline chrome
      add(new RoundedBoxGeometry(W * 0.98, 0.12, 0.14, 3, 0.04), trim, 0, groundClear + 0.13, L * 0.49);
      add(new RoundedBoxGeometry(W * 0.98, 0.12, 0.14, 3, 0.04), trim, 0, groundClear + 0.15, -L * 0.49);
      add(new RoundedBoxGeometry(W * 0.4, 0.2, 0.05, 3, 0.02), chrome, 0, s.headlampY + 0.01, L * 0.5 + 0.006);
      for (let slat = -2; slat <= 2; slat++) {
        add(new THREE.BoxGeometry(W * 0.36, 0.012, 0.06), darkRubber, 0, s.headlampY + 0.01 + slat * 0.03, L * 0.5 + 0.012, false);
      }
      // Subtle hood ornament star base
      add(new THREE.CylinderGeometry(0.014, 0.02, 0.05, 8), chrome, 0, groundClear + 0.75, L * 0.46, false);
      // Twin chrome oval exhaust tips
      for (const sx of [-1, 1]) {
        add(new THREE.CylinderGeometry(0.036, 0.036, 0.16, 12), exhaustMat, sx * W * 0.32, groundClear + 0.08, -L * 0.5 - 0.03, false).rotation.x = Math.PI / 2;
        add(new THREE.BoxGeometry(0.02, 0.025, L * 0.44), chrome, sx * (W * 0.425), groundClear + 0.71, -L * 0.06, false);
      }
    } else if (s.body === "pickup") {
      // Heavy 2014 Crew-Cab Utility Pickup (Titan F-250)
      add(new RoundedBoxGeometry(W, 0.62, L, 4, 0.08), paint, 0, groundClear + 0.42, 0);
      // Tall squared hood
      add(new RoundedBoxGeometry(W * 0.95, 0.28, L * 0.29, 3, 0.06), paint, 0, groundClear + 0.82, L * 0.33);
      // Crew cab canopy (ends ahead of rear bed!)
      addCabinCanopy(groundClear + 0.94, s.height, W * 0.9, W * 0.8, L * 0.19, -L * 0.12, L * 0.1, -L * 0.09);
      // Open recessed cargo bed behind cab
      const bedLen = L * 0.36;
      const bedZ = -L * 0.31;
      const bedY = groundClear + 0.76;
      add(new THREE.BoxGeometry(W * 0.84, 0.08, bedLen), darkRubber, 0, bedY - 0.06, bedZ);
      for (const side of [-1, 1]) {
        add(new RoundedBoxGeometry(0.14, 0.34, bedLen + 0.08, 2, 0.03), paint, side * (W * 0.45), bedY + 0.12, bedZ);
        add(new THREE.BoxGeometry(0.15, 0.035, bedLen + 0.08), darkRubber, side * (W * 0.45), bedY + 0.295, bedZ, false);
        // Side step running boards
        add(new RoundedBoxGeometry(0.18, 0.06, L * 0.42, 2, 0.02), darkRubber, side * (W * 0.52), groundClear + 0.06, L * 0.03);
      }
      // Tailgate
      add(new RoundedBoxGeometry(W * 0.92, 0.36, 0.1, 2, 0.03), paint, 0, bedY + 0.12, -L * 0.49);
      // Heavy steel bumpers + bold chrome grille
      add(new RoundedBoxGeometry(W * 1.03, 0.22, 0.2, 2, 0.04), chrome, 0, groundClear + 0.18, L * 0.5 + 0.02);
      add(new RoundedBoxGeometry(W * 1.03, 0.22, 0.2, 2, 0.04), chrome, 0, groundClear + 0.22, -L * 0.5 - 0.02);
      add(new RoundedBoxGeometry(W * 0.56, 0.4, 0.07, 3, 0.025), chrome, 0, s.headlampY - 0.02, L * 0.5 + 0.01);
      add(new THREE.BoxGeometry(W * 0.5, 0.32, 0.075), darkRubber, 0, s.headlampY - 0.02, L * 0.5 + 0.015);
      for (const bar of [-0.07, 0.07]) {
        add(new THREE.BoxGeometry(W * 0.52, 0.045, 0.082), chrome, 0, s.headlampY - 0.02 + bar, L * 0.5 + 0.02, false);
      }
      add(new THREE.CylinderGeometry(0.048, 0.048, 0.22, 10), exhaustMat, W * 0.38, groundClear + 0.1, -L * 0.49, false).rotation.x = Math.PI / 2;
    } else if (s.body === "van") {
      // High-roof 2016 Commercial Cargo Van (Transit Cargo 350)
      add(new RoundedBoxGeometry(W, 0.66, L, 4, 0.09), paint, 0, groundClear + 0.44, 0);
      // Short steeply sloped cab-forward nose
      const nose = add(new RoundedBoxGeometry(W * 0.94, 0.28, L * 0.19, 3, 0.06), paint, 0, groundClear + 0.84, L * 0.4);
      nose.rotation.x = 0.24;
      // Front cab glass canopy (short!)
      addCabinCanopy(groundClear + 0.96, s.height - 0.12, W * 0.94, W * 0.84, L * 0.34, L * 0.06, L * 0.21, L * 0.05);
      // Solid high-roof cargo box behind B-pillar
      add(new RoundedBoxGeometry(W * 0.96, s.height - (groundClear + 0.72), L * 0.58, 4, 0.11), paint, 0, groundClear + 0.72 + (s.height - (groundClear + 0.72)) * 0.5, -L * 0.2);
      // Stamped cargo side protective moulding & rear barn-door seam
      for (const side of [-1, 1]) {
        add(new THREE.BoxGeometry(0.04, 0.18, L * 0.86), darkRubber, side * (W * 0.5 + 0.005), groundClear + 0.34, -L * 0.02, false);
      }
      add(new THREE.BoxGeometry(0.025, s.height - groundClear - 0.3, 0.03), darkRubber, 0, (s.height + groundClear) * 0.5 + 0.08, -L * 0.5 - 0.005, false);
      add(new RoundedBoxGeometry(W * 1.01, 0.24, 0.18, 3, 0.04), darkRubber, 0, groundClear + 0.18, L * 0.49);
      add(new RoundedBoxGeometry(W * 1.01, 0.22, 0.18, 3, 0.04), darkRubber, 0, groundClear + 0.2, -L * 0.49);
      add(new RoundedBoxGeometry(W * 0.54, 0.28, 0.05, 3, 0.025), darkRubber, 0, s.headlampY - 0.04, L * 0.5 + 0.01);
    } else if (s.body === "suv") {
      // Sleek 2020 Electric Crossover SUV (Voltaris Model Y LR)
      add(new RoundedBoxGeometry(W, 0.52, L, 5, 0.14), paint, 0, groundClear + 0.38, 0);
      const hood = add(new RoundedBoxGeometry(W * 0.94, 0.18, L * 0.32, 4, 0.08), paint, 0, groundClear + 0.68, L * 0.3);
      hood.rotation.x = 0.14;
      // Fastback crossover canopy
      addCabinCanopy(groundClear + 0.76, s.height, W * 0.86, W * 0.71, L * 0.18, -L * 0.39, L * 0.02, -L * 0.21);
      // Minimalist EV lower aero lip & rear diffuser (no grille, no exhaust!)
      add(new RoundedBoxGeometry(W * 0.97, 0.11, 0.12, 3, 0.04), darkRubber, 0, groundClear + 0.11, L * 0.48);
      add(new RoundedBoxGeometry(W * 0.97, 0.13, 0.14, 3, 0.04), darkRubber, 0, groundClear + 0.14, -L * 0.48);
      add(new RoundedBoxGeometry(W * 0.44, 0.07, 0.03, 2, 0.015), darkRubber, 0, groundClear + 0.24, L * 0.5 + 0.005);
      // Carbon ducktail lip spoiler
      add(new RoundedBoxGeometry(W * 0.76, 0.04, 0.12, 2, 0.018), trim, 0, groundClear + 0.79, -L * 0.44);
    } else if (s.body === "gt") {
      // Low wide 2022 Mid-Engine Laser GT (Aurelius R8 LM)
      add(new RoundedBoxGeometry(W, 0.38, L, 5, 0.11), paint, 0, groundClear + 0.29, 0);
      // Wedge front nose sloping low
      const hood = add(new RoundedBoxGeometry(W * 0.94, 0.14, L * 0.34, 4, 0.06), paint, 0, groundClear + 0.51, L * 0.3);
      hood.rotation.x = 0.15;
      // Wide muscular rear haunches
      for (const side of [-1, 1]) {
        add(new RoundedBoxGeometry(0.26, 0.26, L * 0.36, 4, 0.08), paint, side * (W * 0.42), groundClear + 0.54, -L * 0.26);
        // Signature R8-style dark carbon side-blade air intake!
        const blade = add(new RoundedBoxGeometry(0.06, 0.48, 0.42, 2, 0.02), trim, side * (W * 0.485), groundClear + 0.55, -L * 0.12);
        blade.rotation.y = side * 0.08;
      }
      // Mid-engine louvered glass deck
      for (let i = 0; i < 4; i++) {
        add(new THREE.BoxGeometry(W * 0.54, 0.02, 0.12), trim, 0, groundClear + 0.67 - i * 0.025, -L * 0.18 - i * 0.17, false).rotation.x = -0.18;
      }
      // Low teardrop cockpit canopy
      addCabinCanopy(groundClear + 0.58, s.height, W * 0.8, W * 0.64, L * 0.22, -L * 0.21, L * 0.03, -L * 0.09);
      // Carbon front splitter & rear GT diffuser + pedestal wing + quad exhaust
      add(new RoundedBoxGeometry(W * 1.02, 0.045, 0.24, 2, 0.015), trim, 0, groundClear + 0.04, L * 0.49);
      add(new RoundedBoxGeometry(W * 0.94, 0.16, 0.16, 2, 0.03), trim, 0, groundClear + 0.13, -L * 0.49);
      add(new RoundedBoxGeometry(W * 0.48, 0.16, 0.04, 2, 0.015), darkRubber, 0, groundClear + 0.29, L * 0.5 + 0.008);
      // Pedestal carbon rear wing
      add(new RoundedBoxGeometry(W * 0.88, 0.035, 0.22, 2, 0.012), trim, 0, groundClear + 0.88, -L * 0.44);
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.035, 0.24, 0.14), trim, sx * 0.42, groundClear + 0.74, -L * 0.43);
        add(new THREE.BoxGeometry(0.025, 0.13, 0.25), trim, sx * (W * 0.44), groundClear + 0.88, -L * 0.44);
        for (const ox of [-0.07, 0.07]) {
          add(new THREE.CylinderGeometry(0.036, 0.036, 0.14, 10), exhaustMat, sx * (W * 0.28) + ox, groundClear + 0.14, -L * 0.51, false).rotation.x = Math.PI / 2;
        }
      }
    } else {
      // 2024 Rally Sport Coupe (Stratos WRC-S)
      add(new RoundedBoxGeometry(W, 0.46, L, 4, 0.1), paint, 0, groundClear + 0.34, 0);
      const hood = add(new RoundedBoxGeometry(W * 0.93, 0.16, L * 0.32, 4, 0.06), paint, 0, groundClear + 0.62, L * 0.31);
      hood.rotation.x = 0.09;
      // Hood extractor vent
      add(new RoundedBoxGeometry(0.56, 0.035, 0.32, 2, 0.01), trim, 0, groundClear + 0.72, L * 0.32);
      // Widebody box fender arches
      for (const side of [-1, 1]) {
        add(new RoundedBoxGeometry(0.16, 0.32, 0.84, 3, 0.05), paint, side * (W * 0.49), groundClear + 0.32, s.wheelBase * 0.5);
        add(new RoundedBoxGeometry(0.18, 0.34, 0.92, 3, 0.05), paint, side * (W * 0.49), groundClear + 0.34, -s.wheelBase * 0.5);
      }
      addCabinCanopy(groundClear + 0.68, s.height, W * 0.83, W * 0.69, L * 0.16, -L * 0.36, L * 0.02, -L * 0.24);
      // Roof rally air scoop
      add(new RoundedBoxGeometry(0.28, 0.09, 0.34, 2, 0.025), trim, 0, s.height + 0.06, L * 0.0);
      // Tall WRC dual-plane rear wing
      add(new RoundedBoxGeometry(W * 0.9, 0.04, 0.24, 2, 0.015), paint, 0, s.height + 0.04, -L * 0.42);
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.035, 0.38, 0.26), trim, sx * (W * 0.44), s.height - 0.12, -L * 0.42);
        add(new THREE.CylinderGeometry(0.042, 0.042, 0.16, 12), exhaustMat, sx * 0.22, groundClear + 0.1, -L * 0.51, false).rotation.x = Math.PI / 2;
      }
      // Front aero splitter & mesh intake
      add(new RoundedBoxGeometry(W * 1.02, 0.05, 0.22, 2, 0.015), trim, 0, groundClear + 0.05, L * 0.49);
      add(new RoundedBoxGeometry(W * 0.5, 0.16, 0.04, 2, 0.015), darkRubber, 0, groundClear + 0.34, L * 0.5 + 0.008);
    }

    // Common clean exterior details: door handles, side mirrors (correctly facing backward!), wipers, license plates
    const mirrorZ = s.body === "van" ? L * 0.27 : L * 0.14;
    const mirrorY = s.body === "van" ? groundClear + 1.05 : s.body === "pickup" ? groundClear + 1.02 : groundClear + 0.78;
    const wiperZ = s.body === "van" ? L * 0.34 : s.body === "gt" ? L * 0.22 : L * 0.18;
    const wiperY = s.body === "van" ? groundClear + 0.97 : s.body === "pickup" ? groundClear + 0.95 : groundClear + 0.7;

    for (const side of [-1, 1]) {
      // Side skirts
      if (s.body !== "pickup") {
        add(new RoundedBoxGeometry(0.07, 0.09, s.wheelBase * 0.72, 2, 0.02), trim, side * (W * 0.49), groundClear + 0.06, 0, false);
      }
      // Door handles
      const handleMat = s.body === "wagon" || s.body === "sedan" ? chrome : trim;
      add(new RoundedBoxGeometry(0.03, 0.028, 0.14, 2, 0.01), handleMat, side * (W * 0.5 + 0.006), mirrorY - 0.18, s.body === "van" ? L * 0.14 : -L * 0.03, false);
      if (s.body !== "gt" && s.body !== "coupe" && s.body !== "van") {
        add(new RoundedBoxGeometry(0.03, 0.028, 0.14, 2, 0.01), handleMat, side * (W * 0.5 + 0.006), mirrorY - 0.18, -L * 0.2, false);
      }
      // Side mirrors (glass plane oriented toward -z so driver/rear sees reflection!)
      add(new THREE.BoxGeometry(0.11, 0.03, 0.035), trim, side * (W * 0.5 + 0.04), mirrorY, mirrorZ, false);
      add(new RoundedBoxGeometry(0.17, 0.1, 0.11, 3, 0.03), s.body === "van" ? darkRubber : paint, side * (W * 0.5 + 0.11), mirrorY + 0.02, mirrorZ);
      const mGlass = new THREE.Mesh(
        new THREE.PlaneGeometry(0.14, 0.075),
        new THREE.MeshStandardMaterial({ color: 0x45586b, metalness: 0.95, roughness: 0.06 }),
      );
      mGlass.position.set(side * (W * 0.5 + 0.11), mirrorY + 0.02, mirrorZ - 0.057);
      mGlass.rotation.y = Math.PI;
      body.add(mGlass);

      // Wiper blade
      const wiper = add(new THREE.BoxGeometry(0.32, 0.015, 0.018), darkRubber, side * 0.25, wiperY + 0.02, wiperZ + 0.02, false);
      wiper.rotation.x = -0.4;
      wiper.rotation.z = side * 0.12;
    }

    // Plates (front & rear EU-style white/cream slab)
    const plateMat = new THREE.MeshStandardMaterial({ color: 0xdeded6, roughness: 0.45 });
    add(new RoundedBoxGeometry(0.46, 0.1, 0.025, 2, 0.008), plateMat, 0, groundClear + 0.23, L * 0.5 + 0.025, false);
    add(new RoundedBoxGeometry(0.46, 0.1, 0.025, 2, 0.008), plateMat, 0, groundClear + 0.38, -L * 0.5 - 0.022, false);

    // --- Wheels with dark recessed arches, rotors & coloured brake calipers ---
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.92 });
    const rimColor = s.wheelStyle === "steelie" ? 0x3b4047 : s.wheelStyle === "rally" ? 0xe6e8ec : s.wheelStyle === "aero" ? 0x484f59 : 0x9aa2ac;
    const rimMat = new THREE.MeshStandardMaterial({ color: rimColor, metalness: s.wheelStyle === "rally" ? 0.35 : 0.88, roughness: s.wheelStyle === "rally" ? 0.3 : 0.22 });
    const discMat = new THREE.MeshStandardMaterial({ color: 0x62676f, metalness: 0.88, roughness: 0.38 });
    const caliperMat = new THREE.MeshStandardMaterial({ color: s.caliperColor, metalness: 0.55, roughness: 0.32 });
    const wellMat = new THREE.MeshBasicMaterial({ color: 0x050608, toneMapped: false });

    const tireWidth = s.body === "gt" || s.body === "pickup" ? 0.27 : 0.22;
    const tireGeo = new THREE.CylinderGeometry(rW, rW, tireWidth, 24);
    const rimRadius = rW * (s.wheelStyle === "utility" ? 0.56 : s.wheelStyle === "steelie" ? 0.58 : 0.67);
    const rimGeo = new THREE.CylinderGeometry(rimRadius, rimRadius, tireWidth + 0.008, 20);
    const discGeo = new THREE.CylinderGeometry(rimRadius * 0.72, rimRadius * 0.72, 0.03, 16);
    const spokeCount = s.wheelStyle === "mesh" ? 8 : s.wheelStyle === "rally" ? 6 : s.wheelStyle === "aero" ? 5 : s.wheelStyle === "sport" ? 10 : 5;
    const spokeGeo = new THREE.BoxGeometry(0.025, rimRadius * 1.82, s.wheelStyle === "aero" ? 0.085 : s.wheelStyle === "sport" ? 0.026 : 0.042);

    const wPositions = [
      { x: -W / 2 + tireWidth * 0.36, z: s.wheelBase * 0.5, front: true },
      { x: W / 2 - tireWidth * 0.36, z: s.wheelBase * 0.5, front: true },
      { x: -W / 2 + tireWidth * 0.36, z: -s.wheelBase * 0.5, front: false },
      { x: W / 2 - tireWidth * 0.36, z: -s.wheelBase * 0.5, front: false },
    ];
    for (const wp of wPositions) {
      const sign = wp.x > 0 ? 1 : -1;
      // Dark wheel well arch liner
      const well = new THREE.Mesh(new THREE.CylinderGeometry(rW + 0.055, rW + 0.055, tireWidth + 0.06, 16), wellMat);
      well.rotation.z = Math.PI / 2;
      well.position.set(wp.x - sign * 0.05, rW + 0.03, wp.z);
      body.add(well);

      // Keep wheel pivots directly under `this.group` so wheels stay planted on the road during body roll!
      const pivot = new THREE.Group();
      pivot.position.set(wp.x, rW, wp.z);
      const wheel = new THREE.Group();
      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.rotation.z = Math.PI / 2;
      tire.castShadow = true;
      wheel.add(tire);
      const rim = new THREE.Mesh(rimGeo, s.wheelStyle === "steelie" ? rimMat : darkRubber);
      rim.rotation.z = Math.PI / 2;
      wheel.add(rim);
      // Outer metallic lip ring
      const lip = new THREE.Mesh(new THREE.TorusGeometry(rimRadius - 0.015, 0.018, 6, 22), rimMat);
      lip.rotation.y = Math.PI / 2;
      lip.position.x = sign * (tireWidth * 0.5 + 0.002);
      wheel.add(lip);
      // Spokes (non-steelie)
      if (s.wheelStyle !== "steelie") {
        for (let i = 0; i < spokeCount; i++) {
          const sp = new THREE.Mesh(spokeGeo, rimMat);
          sp.rotation.x = (i / spokeCount) * Math.PI;
          sp.position.x = sign * (tireWidth * 0.5 - 0.012);
          wheel.add(sp);
        }
      }
      // Hubcap center lug disc
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(rimRadius * 0.25, rimRadius * 0.25, 0.028, 12), s.wheelStyle === "classic" ? chrome : rimMat);
      hub.rotation.z = Math.PI / 2;
      hub.position.x = sign * (tireWidth * 0.5 + 0.003);
      wheel.add(hub);
      // Brake disc inside wheel
      const disc = new THREE.Mesh(discGeo, discMat);
      disc.rotation.z = Math.PI / 2;
      disc.position.x = sign * (tireWidth * 0.34);
      wheel.add(disc);
      pivot.add(wheel);

      // Static brake caliper attached to steering pivot (doesn't spin with tyre!)
      const cal = new THREE.Mesh(new THREE.BoxGeometry(0.06, rimRadius * 0.55, 0.085), caliperMat);
      cal.position.set(sign * (tireWidth * 0.36), rimRadius * 0.35, wp.front ? -rimRadius * 0.45 : rimRadius * 0.45);
      pivot.add(cal);

      this.group.add(pivot);
      this.wheels.push(wheel);
      this.wheelPivots.push(pivot);
      this.wheelPivotBase.push({ x: pivot.position.x, y: pivot.position.y, z: pivot.position.z });
      if (wp.front) this.frontWheelPivots.push(pivot);
    }
  }

  private buildCockpit(): void {
    const s = this.spec;
    const parent = this.bodyRoot;
    const driverX = s.driverSide === "left" ? -0.4 : 0.4;
    const eyeY = s.eyeHeight;
    const dashY = eyeY - 0.34;
    const dashZ = s.body === "van" ? s.length * 0.22 : s.body === "gt" ? 0.58 : 0.68;

    const dashMat = new THREE.MeshStandardMaterial({ color: 0x13161b, roughness: 0.82 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x20252d, roughness: 0.55, metalness: 0.3 });
    const accentColor =
      s.dashTheme === "amber" ? 0xff9b36 : s.dashTheme === "green" ? 0x4ade80 : s.dashTheme === "oled" ? 0x38bdf8 : 0x7dd3fc;
    this.dashBacklightMat = new THREE.MeshStandardMaterial({
      color: 0x11151b,
      emissive: accentColor,
      emissiveIntensity: 0,
      roughness: 0.4,
    });

    // Multi-tier sculpted dash pad
    const dash = new THREE.Mesh(new RoundedBoxGeometry(s.width * 0.84, 0.22, 0.48, 3, 0.05), dashMat);
    dash.position.set(0, dashY, dashZ);
    parent.add(dash);
    const dashLip = new THREE.Mesh(new THREE.BoxGeometry(s.width * 0.78, 0.022, 0.04), trimMat);
    dashLip.position.set(0, dashY + 0.05, dashZ - 0.23);
    parent.add(dashLip);

    // Subtle illuminated rotary headlight switch + center display screen / vintage radio
    const lightKnob = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.022, 12), this.dashBacklightMat);
    lightKnob.rotation.x = Math.PI / 2;
    lightKnob.position.set(driverX * 1.65, dashY + 0.01, dashZ - 0.24);
    parent.add(lightKnob);

    const screen = new THREE.Mesh(
      new THREE.BoxGeometry(s.year >= 2020 ? 0.28 : 0.18, s.year >= 2020 ? 0.16 : 0.075, 0.022),
      this.dashBacklightMat,
    );
    screen.position.set(0, dashY + (s.year >= 2020 ? 0.14 : 0.04), dashZ - 0.2);
    parent.add(screen);

    // Center console & animated gear selector lever
    const cons = new THREE.Mesh(new RoundedBoxGeometry(0.2, 0.22, 0.66, 3, 0.04), dashMat);
    cons.position.set(0, dashY - 0.2, dashZ - 0.28);
    parent.add(cons);
    this.shifterPivot = new THREE.Group();
    this.shifterPivot.position.set(0, dashY - 0.1, dashZ - 0.36);
    const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.022, 0.18, 8), trimMat);
    stalk.position.y = 0.09;
    this.shifterPivot.add(stalk);
    const knob = new THREE.Mesh(new RoundedBoxGeometry(0.052, 0.065, 0.055, 2, 0.018), dashMat);
    knob.position.y = 0.19;
    this.shifterPivot.add(knob);
    parent.add(this.shifterPivot);

    // Steering column + turn signal stalk
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.042, 0.32, 10), dashMat);
    col.position.set(driverX, dashY + 0.02, dashZ - 0.22);
    col.rotation.x = Math.PI / 2 - 0.28;
    parent.add(col);

    this.signalStalk = new THREE.Group();
    this.signalStalk.position.set(driverX - 0.04, dashY + 0.05, dashZ - 0.26);
    const sigBar = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.12, 6), trimMat);
    sigBar.rotation.z = Math.PI / 2;
    sigBar.position.x = -0.06;
    this.signalStalk.add(sigBar);
    parent.add(this.signalStalk);

    // Steering wheel with top-center motorsport marker on GT/Rally
    this.steeringWheel = new THREE.Group();
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.185, 0.021, 10, 32), new THREE.MeshStandardMaterial({ color: 0x0f1115, roughness: 0.52 }));
    this.steeringWheel.add(rim);
    if (s.body === "gt" || s.body === "coupe") {
      const marker = new THREE.Mesh(
        new THREE.TorusGeometry(0.185, 0.0225, 8, 8, 0.18),
        new THREE.MeshStandardMaterial({ color: s.body === "gt" ? 0xd93025 : 0xf59f00, roughness: 0.4 }),
      );
      marker.rotation.z = Math.PI / 2 - 0.09;
      this.steeringWheel.add(marker);
    }
    for (const ang of [0, Math.PI, -Math.PI / 2]) {
      const sp = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.026, 0.022), trimMat);
      sp.position.set(Math.cos(ang) * 0.085, Math.sin(ang) * 0.085, 0);
      sp.rotation.z = ang;
      this.steeringWheel.add(sp);
    }
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.068, 0.036, 18), dashMat);
    pad.rotation.x = Math.PI / 2;
    this.steeringWheel.add(pad);
    this.steeringWheel.position.set(driverX, dashY + 0.07, dashZ - 0.34);
    this.steeringWheel.rotation.x = -0.32;
    parent.add(this.steeringWheel);

    // Clear, unobstructed instrument cluster binnacle
    const cluster = new THREE.Mesh(
      new THREE.PlaneGeometry(0.32, 0.16),
      new THREE.MeshBasicMaterial({ map: this.instrument.texture, toneMapped: false }),
    );
    cluster.position.set(driverX, dashY + 0.19, dashZ - 0.14);
    cluster.rotation.set(0.24, Math.PI, 0);
    parent.add(cluster);
    const hood = new THREE.Mesh(new RoundedBoxGeometry(0.36, 0.19, 0.14, 3, 0.035), dashMat);
    hood.position.set(driverX, dashY + 0.19, dashZ - 0.06);
    parent.add(hood);

    // Reworked dashboard placements + cabin systems (lights, speakers).
    this.dashRefs = { cluster, hood, driverX, dashY, dashZ, baseRotX: cluster.rotation.x };
    const second = new THREE.Mesh(
      new THREE.PlaneGeometry(0.24, 0.12),
      new THREE.MeshBasicMaterial({ map: this.instrument.texture, toneMapped: false }),
    );
    second.position.set(-driverX * 0.9 + driverX * 0.2, dashY + 0.17, dashZ - 0.14);
    second.rotation.set(0.24, Math.PI, 0);
    second.visible = false;
    parent.add(second);
    this.dashSecond = second;
    this.applyDashPlacement();

    // ---- Windshield wipers: two arms pivoting at the cowl, sweeping the
    // glass plane. Mode drives the sweep rate (off/intermittent/slow/fast).
    {
      const wiperRoot = new THREE.Group();
      wiperRoot.position.set(0, dashY + 0.16, dashZ + 0.26);
      wiperRoot.rotation.x = -0.72;
      parent.add(wiperRoot);
      const armMat = new THREE.MeshStandardMaterial({ color: 0x2a2d31, metalness: 0.7, roughness: 0.42 });
      const bladeMat = new THREE.MeshStandardMaterial({ color: 0x101114, metalness: 0.1, roughness: 0.88 });
      for (const side of [-1, 1] as const) {
        const spin = new THREE.Group();
        spin.position.x = side * 0.3;
        const pivotCap = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.02, 10), armMat);
        pivotCap.rotation.x = Math.PI / 2;
        spin.add(pivotCap);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.55, 0.028), armMat);
        arm.position.set(0, 0.27, 0.012);
        spin.add(arm);
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.47, 0.015), bladeMat);
        blade.position.set(0, 0.27, -0.028);
        spin.add(blade);
        const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.05, 0.05), armMat);
        hinge.position.set(0, 0.52, -0.01);
        spin.add(hinge);
        spin.rotation.x = -0.62;
        wiperRoot.add(spin);
        this.wiperSpins.push(spin);
      }
    }

    for (let i = 0; i < 2; i++) {
      const tech: CabinLightTech = s.cabinLights?.[i]?.tech ?? "incandescent";
      const lampX = i === 0 ? -0.3 : 0.3;
      const fixture = new THREE.Mesh(
        new RoundedBoxGeometry(0.13, 0.028, 0.085, 2, 0.01),
        new THREE.MeshStandardMaterial({ color: 0x24262b, roughness: 0.55, metalness: 0.2 }),
      );
      fixture.position.set(lampX, s.height - 0.105, dashZ - 0.52);
      parent.add(fixture);
      const lensMat = new THREE.MeshBasicMaterial({
        color: 0x2e2c28,
        transparent: true,
        opacity: 0.92,
        toneMapped: false,
      });
      const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.105, 0.058), lensMat);
      lens.position.set(lampX, s.height - 0.121, dashZ - 0.52);
      lens.rotation.x = Math.PI / 2;
      parent.add(lens);
      this.cabinLens.push(lensMat);
      this.cabinTech.push({ tech });
    }

    const speakerSpots: [number, number, number][] = [
      [-0.6, 0.66, dashZ - 0.3],
      [0.6, 0.66, dashZ - 0.3],
      [0, 0.78, dashZ - 1.05],
      [-0.48, s.height - 0.3, dashZ - 0.2],
    ];
    for (const [sx, sy, sz] of speakerSpots) {
      const cone = new THREE.Mesh(
        new THREE.CylinderGeometry(0.072, 0.05, 0.028, 14),
        new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.5, metalness: 0.35 }),
      );
      cone.rotation.x = Math.PI / 2;
      cone.position.set(sx, sy, sz);
      parent.add(cone);
      this.speakerCones.push(cone);
    }

    // Compact live interior rear-view mirror positioned cleanly near upper windshield header
    const mirrorY = s.height - 0.17;
    const mirrorZ = dashZ - 0.14;
    const mirror = new THREE.Mesh(new THREE.PlaneGeometry(0.25, 0.078), new THREE.MeshBasicMaterial({ map: this.mirrorTarget.texture }));
    mirror.position.set(0, mirrorY, mirrorZ);
    mirror.rotation.set(0.08, Math.PI, 0);
    parent.add(mirror);
    const mirrorHousing = new THREE.Mesh(new RoundedBoxGeometry(0.27, 0.095, 0.028, 2, 0.015), dashMat);
    mirrorHousing.position.set(0, mirrorY, mirrorZ + 0.02);
    parent.add(mirrorHousing);

    // Front seats with side bolsters & headrests
    const seatMat = new THREE.MeshStandardMaterial({ color: 0x1a1d23, roughness: 0.9 });
    for (const sx of [-0.4, 0.4]) {
      const seat = new THREE.Mesh(new RoundedBoxGeometry(0.46, 0.16, 0.46, 3, 0.045), seatMat);
      seat.position.set(sx, dashY - 0.28, dashZ - 0.88);
      parent.add(seat);
      const back = new THREE.Mesh(new RoundedBoxGeometry(0.46, 0.62, 0.13, 3, 0.045), seatMat);
      back.position.set(sx, dashY + 0.08, dashZ - 1.09);
      back.rotation.x = -0.15;
      parent.add(back);
      const head = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.15, 0.09, 2, 0.03), seatMat);
      head.position.set(sx, dashY + 0.45, dashZ - 1.13);
      parent.add(head);
    }
  }

  private buildLighting(): void {
    const s = this.spec;
    const parent = this.bodyRoot;
    const W = s.width;
    const L = s.length;
    const frontZ = L * 0.5;
    const rearZ = -L * 0.5;
    const hy = s.headlampY;
    this.lampXOffset = W * 0.34;

    // --- Real-world factory projection maps (linear RGB with chromatic fringes) ---
    this.lowMap = beamPatternTexture(
      { ...s.low, asymmetry: s.low.asymmetry * (this.trafficSide === "left" ? -1 : 1) },
      "low",
    );
    this.highMap = beamPatternTexture(s.high, "high");
    this.fogMap = s.fog
      ? beamPatternTexture({ ...s.low, coneDegrees: 72, asymmetry: 0 }, "fog", { yellowFog: s.fogColor === "yellow" })
      : null;

    // Constant-count spotlight rig (5 lights always visible, zero intensity when off -> 0 shader recompiles!).
    // Factory aim: aim down by `factoryAimDownPercent`% over target distance!
    const lowTargetDist = 75;
    const lowDrop = lowTargetDist * (s.factoryAimDownPercent / 100);
    this.lowSpot = new THREE.SpotLight(0xffffff, 0, 0, THREE.MathUtils.degToRad(s.low.coneDegrees / 2), 0.42, 2);
    this.lowSpot.map = this.lowMap;
    this.lowSpot.position.set(0, hy, frontZ + 0.09);
    this.lowSpot.target.position.set(0, Math.max(-0.6, hy - lowDrop), frontZ + lowTargetDist);
    parent.add(this.lowSpot, this.lowSpot.target);

    const highTargetDist = 200;
    this.highSpot = new THREE.SpotLight(0xffffff, 0, 0, THREE.MathUtils.degToRad(s.high.coneDegrees / 2), 0.32, 2);
    this.highSpot.map = this.highMap;
    this.highSpot.position.set(0, hy + 0.02, frontZ + 0.09);
    this.highSpot.target.position.set(0, hy - 0.35, frontZ + highTargetDist);
    parent.add(this.highSpot, this.highSpot.target);

    this.fogSpot = new THREE.SpotLight(0xffffff, 0, 52, THREE.MathUtils.degToRad(38), 0.52, 2);
    if (this.fogMap) this.fogSpot.map = this.fogMap;
    this.fogSpot.position.set(0, Math.max(0.32, hy - 0.34), frontZ + 0.09);
    this.fogSpot.target.position.set(0, 0, frontZ + 28);
    parent.add(this.fogSpot, this.fogSpot.target);

    this.tailSpot = new THREE.SpotLight(0xff2020, 0, 26, Math.PI / 2.3, 0.8, 2);
    this.tailSpot.position.set(0, hy, rearZ - 0.1);
    this.tailSpot.target.position.set(0, 0.15, rearZ - 18);
    parent.add(this.tailSpot, this.tailSpot.target);

    this.reverseSpot = new THREE.SpotLight(0xe6eeff, 0, 24, Math.PI / 2.5, 0.72, 2);
    this.reverseSpot.position.set(0, hy - 0.12, rearZ - 0.09);
    this.reverseSpot.target.position.set(0, 0, rearZ - 16);
    parent.add(this.reverseSpot, this.reverseSpot.target);

    // --- Detailed Recessed Front Headlamp Housings WITH INTERNAL 3D BULB MODELS! ---
    const housingDark = new THREE.MeshStandardMaterial({ color: 0x0d1014, roughness: 0.42, metalness: 0.45 });
    const chromeBowl = new THREE.MeshStandardMaterial({ color: 0xdce2e8, roughness: 0.08, metalness: 0.98, side: THREE.DoubleSide });
    const projGlass = new THREE.MeshStandardMaterial({
      color: 0xdceeff,
      transparent: true,
      opacity: 0.55,
      roughness: 0.04,
      metalness: 0.22,
    });
    const clearCover = new THREE.MeshStandardMaterial({
      color: s.low.optic === "fluted-reflector" ? 0xf2eee6 : 0xeef5fc,
      transparent: true,
      opacity: s.low.optic === "fluted-reflector" ? 0.36 : 0.18,
      roughness: s.low.optic === "fluted-reflector" ? 0.24 : 0.04,
      metalness: 0.12,
      depthWrite: false,
    });
    const laserBlueAccent = new THREE.MeshStandardMaterial({
      color: 0x1d72f2,
      metalness: 0.82,
      roughness: 0.22,
    });

    const bowlGeo = reflectorBowlGeometry(0.085, 0.075);
    const lowConeGeo = beamConeGeometry(0.11, 2.2, 16);
    const highConeGeo = beamConeGeometry(0.1, 1.9, 28);
    const fogConeGeo = beamConeGeometry(0.08, 1.7, 10);

    // --- Additive ground light pools: a wide warm wash under the beam throw
    // and a red wash behind the car for braking — the "wet asphalt" glow.
    const poolGeo = new THREE.PlaneGeometry(1, 1);
    const frontPoolMat = new THREE.MeshBasicMaterial({
      map: streetPoolTexture(),
      color: 0xffe2b0,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const frontPool = new THREE.Mesh(poolGeo, frontPoolMat);
    frontPool.rotation.x = -Math.PI / 2;
    frontPool.scale.set(9.5, 19, 1);
    frontPool.position.set(0, 0.022, frontZ + 1.4 + 9.5);
    parent.add(frontPool);
    this.groundPools.push({ mesh: frontPool, mat: frontPoolMat, kind: "front" });

    const rearPoolMat = new THREE.MeshBasicMaterial({
      map: streetPoolTexture(),
      color: 0xff2418,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const rearPool = new THREE.Mesh(poolGeo, rearPoolMat);
    rearPool.rotation.x = -Math.PI / 2;
    rearPool.scale.set(7, 10, 1);
    rearPool.position.set(0, 0.022, rearZ - 1.2 - 5);
    parent.add(rearPool);
    this.groundPools.push({ mesh: rearPool, mat: rearPoolMat, kind: "rear" });

    for (const sideNum of [-1, 1] as const) {
      const side: "left" | "right" = sideNum < 0 ? "left" : "right";
      const lowKey: keyof VehicleLampState = side === "left" ? "lowLeft" : "lowRight";
      const highKey: keyof VehicleLampState = side === "left" ? "highLeft" : "highRight";
      const x = sideNum * this.lampXOffset;
      const boxW = s.headlampShape === "slim" ? 0.38 : s.headlampShape === "tall" ? 0.3 : 0.36;
      const boxH = s.headlampShape === "slim" ? 0.13 : s.headlampShape === "tall" ? 0.3 : 0.18;

      const pod = new THREE.Group();
      pod.position.set(x, hy, frontZ + 0.012);
      parent.add(pod);

      // Dark inner headlamp bucket + chrome bezel frame
      const bucket = new THREE.Mesh(new THREE.BoxGeometry(boxW, boxH, 0.11), housingDark);
      bucket.position.z = -0.025;
      pod.add(bucket);
      const bezel = new THREE.Mesh(new RoundedBoxGeometry(boxW + 0.025, boxH + 0.025, 0.025, 2, 0.01), chromeBowl);
      bezel.position.z = 0.02;
      pod.add(bezel);

      // Outer clear/fluted polycarbonate lens cover
      const cover = new THREE.Mesh(new THREE.BoxGeometry(boxW - 0.008, boxH - 0.008, 0.014), clearCover);
      cover.position.z = 0.04;
      pod.add(cover);

      // Low-beam optic chamber (outer side)
      const lowX = s.quadLamp ? sideNum * 0.075 : 0;
      const lowY = s.headlampShape === "tall" ? 0.065 : 0;
      const lowBowl = new THREE.Mesh(bowlGeo, chromeBowl);
      lowBowl.scale.setScalar(s.headlampShape === "slim" ? 0.68 : 0.9);
      lowBowl.position.set(lowX, lowY, 0.026);
      pod.add(lowBowl);

      // Mount REAL scaled 3D light bulb model right inside the low-beam bowl!
      const lowBulb = createBulbModel(s.low.tech, { domain: "vehicle", detail: "compact" });
      lowBulb.group.scale.setScalar(s.headlampShape === "slim" ? 0.052 : 0.062);
      lowBulb.group.rotation.x = Math.PI / 2;
      lowBulb.group.position.set(lowX, lowY, -0.004);
      pod.add(lowBulb.group);
      this.bulbRigs.push({
        rig: lowBulb,
        primary: lowKey,
        secondary: s.quadLamp ? undefined : highKey,
      });

      // Glowing backplate/reflector catch for realistic external lens bounce
      const lowGlowMat = new THREE.MeshStandardMaterial({
        color: 0x22262c,
        emissive: 0xffffff,
        emissiveIntensity: 0,
        roughness: 0.15,
        transparent: true,
        opacity: 0.72,
      });
      if (s.low.optic === "projector" || s.low.optic === "laser-projector") {
        // Convex glass projector lens dome sitting right in front of the D2S/LED bulb!
        const dome = new THREE.Mesh(
          new THREE.SphereGeometry(s.headlampShape === "slim" ? 0.048 : 0.06, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
          projGlass.clone(),
        );
        dome.rotation.x = Math.PI / 2;
        dome.position.set(lowX, lowY, 0.015);
        pod.add(dome);
        const shroud = new THREE.Mesh(new THREE.TorusGeometry(s.headlampShape === "slim" ? 0.05 : 0.062, 0.008, 8, 18), chromeBowl);
        shroud.position.set(lowX, lowY, 0.018);
        pod.add(shroud);
        const pMat = dome.material as THREE.MeshStandardMaterial;
        this.frontEmitters.push({ mat: pMat, kind: "low", side });
      } else {
        const refGlow = new THREE.Mesh(new THREE.CircleGeometry(s.headlampShape === "slim" ? 0.052 : 0.072, 16), lowGlowMat);
        refGlow.position.set(lowX, lowY, -0.025);
        pod.add(refGlow);
        this.frontEmitters.push({ mat: lowGlowMat, kind: "low", side });
      }

      // Separate High-beam optic chamber (inner side, or lower on tall truck/van)
      if (s.quadLamp) {
        const hiX = s.headlampShape === "tall" ? 0 : -sideNum * 0.085;
        const hiY = s.headlampShape === "tall" ? -0.065 : 0;
        const hiBowl = new THREE.Mesh(bowlGeo, chromeBowl);
        hiBowl.scale.setScalar(s.headlampShape === "slim" ? 0.62 : 0.8);
        hiBowl.position.set(hiX, hiY, 0.026);
        pod.add(hiBowl);

        const hiBulb = createBulbModel(s.high.tech, { domain: "vehicle", detail: "compact" });
        hiBulb.group.scale.setScalar(s.high.tech === "laser" ? 0.048 : 0.054);
        hiBulb.group.rotation.x = Math.PI / 2;
        hiBulb.group.position.set(hiX, hiY, -0.004);
        pod.add(hiBulb.group);
        this.bulbRigs.push({ rig: hiBulb, primary: highKey });

        if (s.high.tech === "laser") {
          // Signature anodized blue laser-projector shroud ring!
          const lRing = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.009, 8, 18), laserBlueAccent);
          lRing.position.set(hiX, hiY, 0.02);
          pod.add(lRing);
          const lDome = new THREE.Mesh(new THREE.SphereGeometry(0.044, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), projGlass.clone());
          lDome.rotation.x = Math.PI / 2;
          lDome.position.set(hiX, hiY, 0.015);
          pod.add(lDome);
          this.frontEmitters.push({ mat: lDome.material as THREE.MeshStandardMaterial, kind: "high", side });
        } else {
          const hiGlowMat = new THREE.MeshStandardMaterial({ color: 0x22262c, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.15, transparent: true, opacity: 0.72 });
          const hiGlow = new THREE.Mesh(new THREE.CircleGeometry(s.headlampShape === "slim" ? 0.045 : 0.062, 16), hiGlowMat);
          hiGlow.position.set(hiX, hiY, -0.025);
          pod.add(hiGlow);
          this.frontEmitters.push({ mat: hiGlowMat, kind: "high", side });
        }
      }

      // DRL light-guide signature blade (modern cars)
      if (s.drl) {
        const drlMat = new THREE.MeshStandardMaterial({ color: 0xd0dce8, emissive: 0xf0f7ff, emissiveIntensity: 0, roughness: 0.2 });
        const drl = new THREE.Mesh(new THREE.BoxGeometry(boxW * 0.9, 0.018, 0.022), drlMat);
        drl.position.set(0, -boxH * 0.36, 0.03);
        pod.add(drl);
        this.frontEmitters.push({ mat: drlMat, kind: "drl", side });
      }

      // Small parking / position lamp bulb
      const parkMat = new THREE.MeshStandardMaterial({ color: 0x2c2b28, emissive: 0xffdfad, emissiveIntensity: 0, roughness: 0.25 });
      const park = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6), parkMat);
      park.position.set(-sideNum * (boxW * 0.34), boxH * 0.28, 0.018);
      pod.add(park);
      this.frontEmitters.push({ mat: parkMat, kind: "park", side });

      // Front amber turn signal segment(s)
      const fSegs = s.tail.sequential ? 3 : 1;
      for (let i = 0; i < fSegs; i++) {
        const fMat = new THREE.MeshStandardMaterial({ color: 0x3b1f00, emissive: 0xff9400, emissiveIntensity: 0, roughness: 0.28 });
        const seg = new THREE.Mesh(
          new THREE.BoxGeometry(fSegs === 1 ? 0.065 : (boxW * 0.27), fSegs === 1 ? boxH * 0.72 : 0.018, 0.024),
          fMat,
        );
        if (fSegs === 1) seg.position.set(sideNum * (boxW * 0.44), 0, 0.026);
        else seg.position.set((i - 1) * (boxW * 0.29) * sideNum, boxH * 0.35, 0.03);
        pod.add(seg);
        this.signalSegments.push({ mat: fMat, side, index: i, total: fSegs, front: true });
      }

      // Rally auxiliary bonnet quad lamp pod on Stratos WRC-S!
      if (s.headlampShape === "rally-pod") {
        for (const sub of [0.13, 0.31]) {
          const rPod = new THREE.Group();
          rPod.position.set(sideNum * sub, hy + 0.04, frontZ + 0.05);
          const shell = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.06, 0.1, 14), housingDark);
          shell.rotation.x = Math.PI / 2;
          rPod.add(shell);
          const rLensMat = new THREE.MeshStandardMaterial({ color: 0xdce8f8, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.1 });
          const rLens = new THREE.Mesh(new THREE.CircleGeometry(0.066, 14), rLensMat);
          rLens.position.z = 0.052;
          rPod.add(rLens);
          parent.add(rPod);
          this.frontEmitters.push({ mat: rLensMat, kind: "high", side });
        }
      }

      // Front bumper fog lamp bucket (with authentic selective-yellow lens where equipped!)
      if (s.fog) {
        const isYel = s.fogColor === "yellow";
        const fy = Math.max(0.32, hy - 0.33);
        const fx = sideNum * (W * 0.36);
        const fBucket = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, 0.06), housingDark);
        fBucket.position.set(fx, fy, frontZ - 0.005);
        parent.add(fBucket);
        const fLensMat = new THREE.MeshStandardMaterial({
          color: isYel ? 0x997300 : 0x323840,
          emissive: isYel ? 0xffc414 : 0xffe6ba,
          emissiveIntensity: 0,
          roughness: 0.14,
        });
        const fLens = new THREE.Mesh(new THREE.BoxGeometry(0.135, 0.068, 0.015), fLensMat);
        fLens.position.set(fx, fy, frontZ + 0.025);
        parent.add(fLens);
        this.frontEmitters.push({ mat: fLensMat, kind: "fog", side });

        const fConeMat = new THREE.MeshBasicMaterial({
          color: isYel ? 0xffc820 : 0xffe8c2,
          vertexColors: true,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
          side: THREE.DoubleSide,
        });
        const fCone = new THREE.Mesh(fogConeGeo, fConeMat);
        fCone.position.set(fx, fy, frontZ + 0.3);
        fCone.rotation.x = 0.07;
        fCone.renderOrder = 3;
        parent.add(fCone);
        this.cones.push({ mesh: fCone, mat: fConeMat, kind: "fog", side });

        const fGlareMat = new THREE.SpriteMaterial({
          map: getGlareTex(),
          color: isYel ? 0xffc414 : 0xffe4b0,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          depthTest: true,
          toneMapped: false,
        });
        const fSprite = new THREE.Sprite(fGlareMat);
        fSprite.position.set(fx, fy, frontZ + 0.045);
        parent.add(fSprite);
        this.glares.push({ sprite: fSprite, mat: fGlareMat, kind: "fog", side, baseScale: 0.3 });
      }

      // Subtle weather-reactive atmospheric beam cones (invisible in clear daylight!)
      const lConeMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        vertexColors: true,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
      });
      const lCone = new THREE.Mesh(lowConeGeo, lConeMat);
      lCone.position.set(x + lowX, hy + lowY, frontZ + 0.42);
      lCone.rotation.x = 0.06 + s.factoryAimDownPercent * 0.01;
      lCone.renderOrder = 3;
      parent.add(lCone);
      this.cones.push({ mesh: lCone, mat: lConeMat, kind: "low", side });

      const hConeMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        vertexColors: true,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
      });
      const hCone = new THREE.Mesh(highConeGeo, hConeMat);
      hCone.position.set(x, hy + 0.01, frontZ + 0.42);
      hCone.renderOrder = 3;
      parent.add(hCone);
      this.cones.push({ mesh: hCone, mat: hConeMat, kind: "high", side });

      // Compact aperture flares sitting on the lens face — sized to the
      // lamp so the glow never washes over the surrounding bodywork.
      for (const kind of ["low", "high"] as const) {
        const gMat = new THREE.SpriteMaterial({
          map: getGlareTex(),
          color: 0xffffff,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          depthTest: true,
          toneMapped: false,
        });
        const sp = new THREE.Sprite(gMat);
        sp.position.set(x + (kind === "low" ? lowX : -sideNum * 0.06), hy, frontZ + 0.05);
        parent.add(sp);
        this.glares.push({ sprite: sp, mat: gMat, kind, side, baseScale: kind === "high" ? 0.46 : 0.36 });
      }

      // --- Detailed Factory Taillight Housings (8 distinct architectures!) ---
      const ty = s.body === "pickup" ? 1.08 : s.body === "van" ? 1.24 : s.body === "gt" ? 0.72 : 0.84;
      const tPod = new THREE.Group();
      tPod.position.set(x, ty, rearZ - 0.015);
      parent.add(tPod);

      const tailMat = new THREE.MeshStandardMaterial({ color: 0x3b0608, emissive: 0xff1616, emissiveIntensity: 0, roughness: 0.2 });
      const brakeMat = new THREE.MeshStandardMaterial({ color: 0x450608, emissive: 0xff1a1a, emissiveIntensity: 0, roughness: 0.18 });
      const revMat = new THREE.MeshStandardMaterial({ color: 0x9aa2aa, emissive: 0xedf4ff, emissiveIntensity: 0, roughness: 0.18 });
      const d = s.tail.design;

      if (d === "block") {
        // 1986 Valiant horizontal segmented 6-cell classic estate block
        tPod.add(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.05), housingDark));
        const t1 = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.09, 0.03), tailMat);
        t1.position.set(-sideNum * 0.08, -0.045, -0.022);
        tPod.add(t1);
        const b1 = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.09, 0.03), brakeMat);
        b1.position.set(sideNum * 0.09, -0.045, -0.022);
        tPod.add(b1);
        const rv = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.03), revMat);
        rv.position.set(-sideNum * 0.1, 0.05, -0.022);
        tPod.add(rv);
        const sMat = new THREE.MeshStandardMaterial({ color: 0x4f2700, emissive: 0xff8c00, emissiveIntensity: 0, roughness: 0.28 });
        const sg = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.08, 0.03), sMat);
        sg.position.set(sideNum * 0.09, 0.05, -0.022);
        tPod.add(sg);
        this.signalSegments.push({ mat: sMat, side, index: 0, total: 1 });
      } else if (d === "column" || d === "stacked") {
        // Tall vertical commercial van column / heavy pickup stack
        const colH = d === "column" ? 0.88 : 0.44;
        tPod.position.x = sideNum * (W * 0.43);
        tPod.add(new THREE.Mesh(new THREE.BoxGeometry(0.16, colH, 0.055), housingDark));
        const top = new THREE.Mesh(new THREE.BoxGeometry(0.125, colH * 0.34, 0.03), brakeMat);
        top.position.set(0, colH * 0.27, -0.025);
        tPod.add(top);
        const mid = new THREE.Mesh(new THREE.BoxGeometry(0.125, colH * 0.26, 0.03), tailMat);
        mid.position.set(0, -colH * 0.3, -0.025);
        tPod.add(mid);
        const rv = new THREE.Mesh(new THREE.BoxGeometry(0.12, colH * 0.14, 0.03), revMat);
        rv.position.set(0, -colH * 0.08, -0.025);
        tPod.add(rv);
        const sMat = new THREE.MeshStandardMaterial({ color: 0x4f2700, emissive: 0xff8c00, emissiveIntensity: 0, roughness: 0.25 });
        const sg = new THREE.Mesh(new THREE.BoxGeometry(0.12, colH * 0.16, 0.03), sMat);
        sg.position.set(0, colH * 0.05, -0.025);
        tPod.add(sg);
        this.signalSegments.push({ mat: sMat, side, index: 0, total: 1 });
      } else if (d === "ring" || d === "round") {
        // C-ring EV signature or twin motorsport round LED afterburners
        tPod.add(new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.2, 0.04), housingDark));
        if (d === "round") {
          for (const ox of [-0.09, 0.09]) {
            const ring = new THREE.Mesh(new THREE.TorusGeometry(0.068, 0.018, 8, 22), tailMat);
            ring.position.set(ox, 0.015, -0.022);
            tPod.add(ring);
            const core = new THREE.Mesh(new THREE.CircleGeometry(0.042, 16), brakeMat);
            core.rotation.y = Math.PI;
            core.position.set(ox, 0.015, -0.024);
            tPod.add(core);
          }
        } else {
          const ring = new THREE.Mesh(new THREE.TorusGeometry(0.095, 0.022, 8, 24), tailMat);
          ring.scale.set(1.45, 0.72, 1);
          ring.position.set(0, 0.02, -0.022);
          tPod.add(ring);
          const bar = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.055, 0.025), brakeMat);
          bar.position.set(0, 0.02, -0.024);
          tPod.add(bar);
        }
        const rv = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.032, 0.022), revMat);
        rv.position.set(-sideNum * 0.11, -0.075, -0.022);
        tPod.add(rv);
        const segs = s.tail.sequential ? 4 : 1;
        for (let i = 0; i < segs; i++) {
          const sMat = new THREE.MeshStandardMaterial({ color: 0x3a1c00, emissive: 0xff8c00, emissiveIntensity: 0, roughness: 0.22 });
          const sg = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.024, 0.024), sMat);
          // Sweep from inboard (index 0) outward (index 3)!
          sg.position.set(sideNum * (-0.12 + i * 0.082), -0.068, -0.025);
          tPod.add(sg);
          this.signalSegments.push({ mat: sMat, side, index: i, total: segs });
        }
      } else if (d === "oled-bar") {
        // 2022 Aurelius R8 LM aggressive OLED segmented light blade
        tPod.add(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.14, 0.04), housingDark));
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.032, 0.026), tailMat);
        blade.position.set(0, 0.03, -0.022);
        tPod.add(blade);
        for (let k = -2; k <= 2; k++) {
          const fin = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.055, 0.026), brakeMat);
          fin.position.set(k * 0.082, -0.005, -0.024);
          tPod.add(fin);
        }
        const rv = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.024, 0.022), revMat);
        rv.position.set(-sideNum * 0.15, -0.055, -0.022);
        tPod.add(rv);
        for (let i = 0; i < 5; i++) {
          const sMat = new THREE.MeshStandardMaterial({ color: 0x3a1c00, emissive: 0xff9200, emissiveIntensity: 0, roughness: 0.2 });
          const sg = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.022, 0.025), sMat);
          sg.position.set(sideNum * (-0.17 + i * 0.085), -0.05, -0.025);
          tPod.add(sg);
          this.signalSegments.push({ mat: sMat, side, index: i, total: 5 });
        }
      } else {
        // Strip (2006 sedan) or Cluster (1998 hatch)
        const cw = d === "strip" ? 0.44 : 0.24;
        const ch = d === "strip" ? 0.16 : 0.25;
        tPod.add(new THREE.Mesh(new THREE.BoxGeometry(cw, ch, 0.045), housingDark));
        const tMesh = new THREE.Mesh(new THREE.BoxGeometry(cw * 0.88, ch * 0.34, 0.028), tailMat);
        tMesh.position.set(0, -ch * 0.24, -0.022);
        tPod.add(tMesh);
        const bMesh = new THREE.Mesh(new THREE.BoxGeometry(cw * 0.88, ch * 0.28, 0.028), brakeMat);
        bMesh.position.set(0, ch * 0.26, -0.022);
        tPod.add(bMesh);
        const rv = new THREE.Mesh(new THREE.BoxGeometry(cw * 0.4, ch * 0.2, 0.026), revMat);
        rv.position.set(-sideNum * cw * 0.22, 0, -0.022);
        tPod.add(rv);
        const sMat = new THREE.MeshStandardMaterial({ color: 0x452200, emissive: 0xff8c00, emissiveIntensity: 0, roughness: 0.28 });
        const sg = new THREE.Mesh(new THREE.BoxGeometry(cw * 0.44, ch * 0.22, 0.026), sMat);
        sg.position.set(sideNum * cw * 0.21, 0, -0.022);
        tPod.add(sg);
        this.signalSegments.push({ mat: sMat, side, index: 0, total: 1 });
      }

      this.rearEmitters.push({ mat: tailMat, kind: "tail", side });
      this.rearEmitters.push({ mat: brakeMat, kind: "brake", side });
      this.rearEmitters.push({ mat: revMat, kind: "reverse", side });
    }

    // Center connecting light-bar strip on OLED GT
    if (s.tail.design === "oled-bar") {
      const centerBarMat = new THREE.MeshStandardMaterial({ color: 0x3b0608, emissive: 0xff1616, emissiveIntensity: 0, roughness: 0.2 });
      const centerBar = new THREE.Mesh(new THREE.BoxGeometry(W * 0.38, 0.028, 0.025), centerBarMat);
      centerBar.position.set(0, 0.75, rearZ - 0.036);
      parent.add(centerBar);
      this.rearEmitters.push({ mat: centerBarMat, kind: "tail", side: "center" });
    }

    // Center High-Mounted Stop Lamp (CHMSL) where factory-equipped
    if (s.tail.chmsl) {
      const chmslMat = new THREE.MeshStandardMaterial({ color: 0x330505, emissive: 0xff1818, emissiveIntensity: 0, roughness: 0.2 });
      const cy = s.body === "van" ? s.height - 0.06 : s.body === "pickup" ? s.height - 0.03 : s.height - 0.06;
      const cz = s.body === "van" ? rearZ - 0.02 : s.body === "pickup" ? -L * 0.12 : s.body === "sedan" ? -L * 0.26 : -L * 0.36;
      const chmsl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.038, 0.03), chmslMat);
      chmsl.position.set(0, cy, cz);
      parent.add(chmsl);
      this.rearEmitters.push({ mat: chmslMat, kind: "chmsl", side: "center" });
    }

    // Subtle license-plate illumination strip
    const plateGlowMat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xfff0d4, emissiveIntensity: 0 });
    const plateLamp = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.016, 0.02), plateGlowMat);
    plateLamp.position.set(0, (s.body === "pickup" ? 0.34 : 0.18) + 0.45, rearZ - 0.025);
    parent.add(plateLamp);
    this.rearEmitters.push({ mat: plateGlowMat, kind: "plate", side: "center" });

    // Amber cab roof clearance markers (pickup & commercial van!)
    if (s.roofMarkers) {
      const mMat = new THREE.MeshStandardMaterial({ color: 0x5c3000, emissive: 0xff9414, emissiveIntensity: 0, roughness: 0.28 });
      const mz = s.body === "van" ? L * 0.22 : L * 0.1;
      for (const mx of [-0.52, -0.18, 0, 0.18, 0.52]) {
        const mk = new THREE.Mesh(new RoundedBoxGeometry(0.08, 0.032, 0.07, 2, 0.01), mMat);
        mk.position.set(mx, s.height + (s.body === "van" ? -0.09 : 0.035), mz);
        parent.add(mk);
      }
      this.frontEmitters.push({ mat: mMat, kind: "marker", side: "center" });
    }
  }

  private syncCabinVisibility(): void {
    const inCabin = this.cameraView === "driver";
    for (const g of this.exteriorGlass) g.visible = !inCabin;
  }

  setCameraViewMode(view: CameraView): void {
    this.cameraView = view;
    this.syncCabinVisibility();
  }

  /**
   * Wet-road reflections of the vehicle's own lamps: stretched additive
   * smears running from each lamp's ground contact toward the camera.
   */
  private buildReflectionStreaks(scene: THREE.Scene): void {
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 0, 0.5); // bright source end at z = 0, tail toward +z
    this.streakTex = reflectionStreakTexture();
    this.streakMat = new THREE.MeshBasicMaterial({
      map: this.streakTex,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.reflectionStreaks = new THREE.InstancedMesh(geo, this.streakMat, 6);
    this.reflectionStreaks.frustumCulled = false;
    this.reflectionStreaks.visible = false;
    this.reflectionStreaks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < 6; i++) this.reflectionStreaks.setMatrixAt(i, ZERO);
    scene.add(this.reflectionStreaks);
  }

  private updateReflectionStreaks(cameraPos: THREE.Vector3, nightAmt: number): void {
    const mesh = this.reflectionStreaks;
    if (!mesh) return;
    const active = this.wet && nightAmt > 0.04 && this.cameraView !== "driver" && this.cameraView !== "bonnet";
    mesh.visible = active;
    if (!active) return;
    const L = this.lamps;
    const s = this.spec;
    const x = s.width * 0.34;
    const fz = s.length * 0.5 - 0.03;
    const rz = -s.length * 0.5 + 0.03;
    const out = (u: LampUnit | null) => (u && !u.failed ? u.output : 0);
    const rgb = (u: LampUnit | null, target: THREE.Color) => {
      if (u) target.setRGB(u.rgbR, u.rgbG, u.rgbB);
      else target.setRGB(1, 1, 1);
      return target;
    };
    const tailX = s.width * 0.36;
    const sources: { lx: number; lz: number; o: number; c: THREE.Color; w: number }[] = [
      { lx: -x, lz: fz, o: out(L.lowLeft) + out(L.highLeft) * 0.8, c: rgb(L.lowLeft ?? L.highLeft, STREAK_C1), w: 1.7 },
      { lx: x, lz: fz, o: out(L.lowRight) + out(L.highRight) * 0.8, c: rgb(L.lowRight ?? L.highRight, STREAK_C2), w: 1.7 },
      { lx: -tailX, lz: rz, o: out(L.tailLeft) + out(L.brakeLeft) * 1.6, c: rgb(L.brakeLeft ?? L.tailLeft, STREAK_C3), w: 1.05 },
      { lx: tailX, lz: rz, o: out(L.tailRight) + out(L.brakeRight) * 1.6, c: rgb(L.brakeRight ?? L.tailRight, STREAK_C4), w: 1.05 },
      {
        lx: 0,
        lz: rz - 0.04,
        o: (out(L.brakeLeft) + out(L.brakeRight) + (L.chmsl ? out(L.chmsl) : 0)) / 3,
        c: STREAK_C5.setRGB(1, 0.12, 0.1),
        w: 1.25,
      },
      {
        lx: 0,
        lz: rz - 0.08,
        o: (out(L.reverseLeft) + out(L.reverseRight)) / 2,
        c: STREAK_C6.setRGB(0.82, 0.9, 1),
        w: 1.15,
      },
    ];
    for (let i = 0; i < sources.length; i++) {
      const src = sources[i];
      STREAK_V1.set(src.lx, 0.05, src.lz);
      this.group.localToWorld(STREAK_V1);
      STREAK_V2.set(cameraPos.x - STREAK_V1.x, 0, cameraPos.z - STREAK_V1.z);
      const dist = STREAK_V2.length() || 1;
      STREAK_V2.divideScalar(dist);
      const yaw = Math.atan2(STREAK_V2.x, STREAK_V2.z);
      const length = THREE.MathUtils.clamp(dist * 0.7, 2.2, 22);
      STREAK_Q.setFromAxisAngle(UP_AXIS, yaw);
      STREAK_S.set(src.w, 1, length);
      STREAK_M.compose(STREAK_V1, STREAK_Q, STREAK_S);
      mesh.setMatrixAt(i, STREAK_M);
      const gain = Math.min(1.1, src.o) * nightAmt;
      mesh.setColorAt(i, STREAK_CC.setRGB(src.c.r * gain, src.c.g * gain, src.c.b * gain));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    if (this.streakMat) this.streakMat.opacity = 0.32 + nightAmt * 0.3;
  }

  setTrafficSide(side: "left" | "right"): void {
    this.trafficSide = side;
    if (!this.lowMap) return;
    const next = beamPatternTexture(
      { ...this.spec.low, asymmetry: this.spec.low.asymmetry * (side === "left" ? -1 : 1) },
      "low",
    );
    this.lowSpot.map = next;
    this.lowMap.dispose();
    this.lowMap = next;
  }

  setSpawn(x: number, z: number, heading: number, roadY: number): void {
    this.position.set(x, roadY, z);
    this.heading = heading;
    this.group.position.copy(this.position);
    this.group.rotation.y = heading;
  }

  get forward(): THREE.Vector3 {
    return this.fwd.set(Math.sin(this.heading), 0, Math.cos(this.heading));
  }

  get speedKmh(): number {
    return this.speed * 3.6;
  }

  update(
    dt: number,
    input: DriveInput,
    index: RoadIndex,
    heightAt: (x: number, z: number) => number,
    isPaved?: (x: number, z: number) => boolean,
  ): void {
    if (dt <= 0) return;
    const near = index.nearest(this.position.x, this.position.z);
    const offroad = near.distance > 11.5 && !(isPaved?.(this.position.x, this.position.z) ?? false);
    const surface = offroad ? GRASS_SURFACE : this.wet ? WET_ROAD_SURFACE : ROAD_SURFACE;
    this.surfaceName = surface.name;
    const mergedInput: DriveInput = { ...input, handbrake: this.handbrake || input.handbrake };
    this.physics.step(dt, mergedInput, this.gear, surface, this.engineRunning);
    this.speed = this.physics.vx;
    this.steer = this.physics.steer;
    this.heading -= this.physics.yawRate * dt;
    // Realistic alternator voltage: ACC battery voltage vs running alternator voltage (slight sag at idle)
    const targetV = this.engineRunning
      ? this.spec.electricalVolts - (this.physics.rpm < 1100 ? 0.35 : 0)
      : this.spec.batteryVolts;
    this.currentVolts = THREE.MathUtils.lerp(this.currentVolts, targetV, Math.min(1, dt * 3));

    const fwd = this.forward;
    RIGHT.set(-Math.cos(this.heading), 0, Math.sin(this.heading));
    this.position.addScaledVector(fwd, this.physics.vx * dt);
    this.position.addScaledVector(RIGHT, this.physics.vy * dt);
    const half = index.network.size * 0.78;
    if (Math.abs(this.position.x) > half || Math.abs(this.position.z) > half) {
      this.position.x = THREE.MathUtils.clamp(this.position.x, -half, half);
      this.position.z = THREE.MathUtils.clamp(this.position.z, -half, half);
      this.physics.vx *= 0.5;
      this.physics.vy *= 0.5;
    }
    this.position.y = heightAt(this.position.x, this.position.z);
    this.odometer += Math.abs(this.physics.vx) * dt;

    // Suspension roll & pitch scaled by body type stiffness (van/pickup roll more than GT!)
    const stiffness = this.spec.body === "gt" ? 0.52 : this.spec.body === "coupe" ? 0.65 : this.spec.body === "van" || this.spec.body === "pickup" ? 1.32 : 1;
    const rollTarget = THREE.MathUtils.clamp(this.physics.lateralG * 0.028 * stiffness, -0.095, 0.095);
    const pitchTarget = THREE.MathUtils.clamp(-this.physics.longitudinalG * 0.02 * stiffness, -0.055, 0.055);
    this.bodyRoll = THREE.MathUtils.lerp(this.bodyRoll, rollTarget, Math.min(1, dt * 4.5));
    this.bodyPitch = THREE.MathUtils.lerp(this.bodyPitch, pitchTarget, Math.min(1, dt * 4));
    // NOTE: body pitch/roll are now driven by the suspension model via the
    // group tilt below — bodyRoot stays level to avoid double-tilting.

    // Gear lever & indicator stalk physical animation
    const gearAngle = this.gear === "P" ? -0.35 : this.gear === "R" ? -0.14 : this.gear === "N" ? 0.06 : 0.28;
    this.shifterPivot.rotation.x = THREE.MathUtils.lerp(this.shifterPivot.rotation.x, gearAngle, Math.min(1, dt * 10));
    const stalkAngle = this.leftSignal ? -0.26 : this.rightSignal ? 0.26 : 0;
    this.signalStalk.rotation.z = THREE.MathUtils.lerp(this.signalStalk.rotation.z, stalkAngle, Math.min(1, dt * 12));

    this.group.position.copy(this.position);
    this.group.rotation.y = this.heading;
    for (const w of this.wheels) w.rotation.x += this.physics.wheelSpin * dt;
    for (const p of this.frontWheelPivots) p.rotation.y = -this.steer;

    // Body dynamics: brake dive, accel squat and cornering lean tilt the
    // body group (rotation order YXZ so pitch/roll act in the car's frame).
    // Wheel pivots counter-rotate and shift so the tyres stay vertical and
    // planted — the suspension moves the body around the wheels.
    const pA = this.physics.suspPitch;
    const rA = this.physics.suspRoll;
    this.group.rotation.x = -pA;
    this.group.rotation.z = rA;
    for (let i = 0; i < this.wheelPivots.length; i++) {
      const pv = this.wheelPivots[i];
      const b = this.wheelPivotBase[i];
      pv.rotation.x = pA;
      pv.rotation.z = -rA;
      pv.position.y = b.y - (b.x * rA + b.z * pA);
    }
    this.steeringWheel.rotation.z = -this.steer * 15;
    this.signalClock += dt;
    this.bobPhase += dt * (2 + Math.abs(this.physics.vx) * 0.35);
  }

  setExposure(exposure: number): void {
    this.invExposure = 1 / exposure;
  }

  /** Step every individual vehicle bulb and update spotlights, 3D bulbs, volumetric haze & glare. */
  stepLamps(
    dt: number,
    power: LightPower,
    rng: Rng,
    ambient: number,
    weather: string,
    cameraPos?: THREE.Vector3,
    reliefTargets?: readonly { x: number; z: number }[],
  ): void {
    const s = this.spec;
    const L = this.lamps;
    const lowOn = power.low;
    const highOn = power.high;
    const fogOn = power.fog && s.fog;
    const parkOn = power.parking || power.low || power.high;
    const tailOn = power.tail || parkOn;
    const drlOn = s.drl && (power.drl || this.engineRunning);
    const leftBlink = (power.left || power.hazard) && this.signalPhase < 0.52;
    const rightBlink = (power.right || power.hazard) && this.signalPhase < 0.52;
    const brakeOn = power.brake;
    const reverseOn = power.reverse;

    // Keep indicator blink cadence tied to real-ish time (clamped so accelerated lifespan tests stay smooth)
    const blinkDt = Math.min(0.12, dt);
    this.signalPhase = (this.signalPhase + blinkDt * 1.45) % 1;
    this.updateWipers(blinkDt);

    // Matrix LED glare relief: dim beam segments facing lit streetlights so
    // their fixtures (and the "oncoming" direction) keep full road light
    // while the rest of the high beam stays bright.
    if (reliefTargets && reliefTargets.length && (highOn || lowOn)) {
      const mask = this.reliefMask;
      mask.fill(1);
      const rotY = this.group.rotation.y;
      const px = this.group.position.x;
      const pz = this.group.position.z;
      for (const t of reliefTargets) {
        const dx = t.x - px;
        const dz = t.z - pz;
        if (dx * dx + dz * dz > 180 * 180) continue;
        const rel = normalizeAngle(Math.atan2(dx, dz) - rotY);
        for (let col = 0; col < 8; col++) {
          const a = (col - 3.5) * 0.095;
          const d = Math.abs(rel - a);
          if (d < 0.16) {
            const carve = 1 - d / 0.16;
            for (let row = 0; row < 3; row++) {
              const idx = row * 8 + col;
              mask[idx] = Math.min(mask[idx], 1 - 0.88 * carve);
            }
          }
        }
      }
      for (const entry of this.bulbRigs) {
        const tech = entry.rig.tech;
        if (tech === "matrix-led") entry.rig.group.userData.matrixRelief = mask;
      }
    }

    const env = {
      volts: this.currentVolts,
      ambientTempC: weather === "rain" ? 9 : weather === "fog" ? 7 : 15,
      airflowMs: Math.abs(this.physics.vx),
    };

    const step = (unit: LampUnit | null, on: boolean) => {
      if (!unit) return;
      const res = stepLamp(unit, dt, on, rng, env);
      if (res.justFailed) this.failureQueue.push({ id: unit.id, component: res.justFailed });
    };

    step(L.lowLeft, lowOn);
    step(L.lowRight, lowOn);
    step(L.highLeft, highOn);
    step(L.highRight, highOn);
    step(L.fogLeft, fogOn);
    step(L.fogRight, fogOn);
    step(L.parkingLeft, parkOn);
    step(L.parkingRight, parkOn);
    step(L.tailLeft, tailOn);
    step(L.tailRight, tailOn);
    step(L.brakeLeft, brakeOn);
    step(L.brakeRight, brakeOn);
    step(L.turnLeft, leftBlink);
    step(L.turnRight, rightBlink);
    step(L.reverseLeft, reverseOn);
    step(L.reverseRight, reverseOn);
    step(L.chmsl, brakeOn);

    // Combine Left & Right bulbs into our constant-count spotlights with realistic
    // flux-weighted lateral center & spectral colour (so a single burned-out headlamp
    // halves flux and visibly pulls the beam toward the surviving side!).
    const combinePair = (
      spot: THREE.SpotLight,
      uL: LampUnit | null,
      uR: LampUnit | null,
      cdPerUnit: (o: number) => number,
      baseY: number,
    ) => {
      const oL = uL ? uL.output : 0;
      const oR = uR ? uR.output : 0;
      const sum = oL + oR;
      if (sum <= 0.001) {
        spot.intensity = 0;
        return;
      }
      const wL = oL / sum;
      const wR = oR / sum;
      spot.intensity = (cdPerUnit(oL) + cdPerUnit(oR)) * LUX;
      spot.position.x = (wR - wL) * this.lampXOffset;
      spot.position.y = baseY;
      spot.color.setRGB(
        (uL ? uL.rgbR * wL : 0) + (uR ? uR.rgbR * wR : 0),
        (uL ? uL.rgbG * wL : 0) + (uR ? uR.rgbG * wR : 0),
        (uL ? uL.rgbB * wL : 0) + (uR ? uR.rgbB * wR : 0),
      );
    };

    combinePair(this.lowSpot, L.lowLeft, L.lowRight, (o) => beamCandela(s.low, o), s.headlampY);
    combinePair(this.highSpot, L.highLeft, L.highRight, (o) => beamCandela(s.high, o), s.headlampY + 0.02);
    combinePair(
      this.fogSpot,
      L.fogLeft,
      L.fogRight,
      (o) => beamCandela({ ...s.low, lumens: s.fogTech === "led" ? 950 : 750, efficiency: 0.56, peakFactor: 3.6 }, o),
      Math.max(0.32, s.headlampY - 0.34),
    );

    const inv = this.invExposure;

    // Live 3D light bulbs mounted inside each headlamp housing! Skip the
    // material writes when the quantized glow state is unchanged (big win
    // on low-end GPUs where every emissive write dirties uniforms).
    const lampRec = L as unknown as Record<string, LampUnit | null>;
    const qInv = Math.round(inv * 24);
    for (const entry of this.bulbRigs) {
      const p = lampRec[entry.primary];
      const sec = entry.secondary ? lampRec[entry.secondary] ?? undefined : undefined;
      if (!p) continue;
      const q = Math.round(p.output * 14) + (sec ? Math.round(sec.output * 14) * 32 : 0) + qInv * 2048;
      if (entry.lastQ === q) continue;
      entry.lastQ = q;
      entry.rig.update(p, inv, sec);
    }

    // Front optical chamber emissive bounce, DRLs, parking, roof markers & fog lenses
    for (const fe of this.frontEmitters) {
      if (fe.kind === "low") {
        const u = fe.side === "left" ? L.lowLeft : L.lowRight;
        const sec = !s.quadLamp ? (fe.side === "left" ? L.highLeft : L.highRight) : null;
        const o = Math.max(u.output, sec?.output ?? 0);
        const src = sec && sec.output > u.output ? sec : u;
        fe.mat.emissive.setRGB(src.rgbR, src.rgbG, src.rgbB);
        fe.mat.emissiveIntensity = o * 2.8 * inv;
      } else if (fe.kind === "high") {
        const u = fe.side === "left" ? L.highLeft : L.highRight;
        fe.mat.emissive.setRGB(u.rgbR, u.rgbG, u.rgbB);
        fe.mat.emissiveIntensity = u.output * 3.4 * inv;
      } else if (fe.kind === "fog") {
        const u = fe.side === "left" ? L.fogLeft : L.fogRight;
        const o = u?.output ?? 0;
        if (s.fogColor === "yellow") fe.mat.emissive.setRGB(1.0, 0.74, 0.08);
        else if (u) fe.mat.emissive.setRGB(u.rgbR, u.rgbG, u.rgbB);
        fe.mat.emissiveIntensity = o * 2.6 * inv;
      } else if (fe.kind === "drl") {
        // Real DRL dims down to ~35% as position light when dipped beams engage!
        const lvl = drlOn ? (lowOn ? 0.45 : 1.5) : 0;
        fe.mat.emissiveIntensity = lvl * inv;
      } else if (fe.kind === "park") {
        const u = fe.side === "left" ? L.parkingLeft : L.parkingRight;
        fe.mat.emissive.setRGB(u.rgbR, u.rgbG, u.rgbB);
        fe.mat.emissiveIntensity = u.output * 1.9 * inv;
      } else {
        const o = (L.parkingLeft.output + L.parkingRight.output) * 0.5;
        fe.mat.emissiveIntensity = o * 2.1 * inv;
      }
    }

    // Rear tail / brake / CHMSL / reverse / license-plate lamps (respecting thermal afterglow!)
    for (const re of this.rearEmitters) {
      if (re.kind === "tail") {
        const o =
          re.side === "left"
            ? L.tailLeft.output
            : re.side === "right"
              ? L.tailRight.output
              : (L.tailLeft.output + L.tailRight.output) * 0.5;
        re.mat.emissiveIntensity = o * 1.65 * inv;
      } else if (re.kind === "brake") {
        const tO = re.side === "left" ? L.tailLeft.output : L.tailRight.output;
        const bO = re.side === "left" ? L.brakeLeft.output : L.brakeRight.output;
        re.mat.emissiveIntensity = (tO * 0.65 + bO * 3.4) * inv;
      } else if (re.kind === "chmsl") {
        re.mat.emissiveIntensity = (L.chmsl?.output ?? 0) * 3.5 * inv;
      } else if (re.kind === "reverse") {
        const rO = re.side === "left" ? L.reverseLeft.output : L.reverseRight.output;
        re.mat.emissiveIntensity = rO * 2.6 * inv;
      } else {
        const pO = (L.tailLeft.output + L.tailRight.output) * 0.5;
        re.mat.emissiveIntensity = pO * 1.2 * inv;
      }
    }

    const brakeSum = (L.brakeLeft.output + L.brakeRight.output) * 0.5;
    const tailSum = (L.tailLeft.output + L.tailRight.output) * 0.5;
    const revSum = (L.reverseLeft.output + L.reverseRight.output) * 0.5;
    this.tailSpot.intensity = (brakeSum * 210 * (s.tail.brakeLumens / 100) + tailSum * 16) * LUX;
    this.reverseSpot.intensity = revSum * 175 * (s.tail.reverseLumens / 100) * LUX;

    // Ground light pools track the beam output (front) and braking (rear).
    const nightHere = 1 - THREE.MathUtils.smoothstep(ambient, 0.06, 0.45);
    const frontPower =
      (L.lowLeft.output + L.lowRight.output) * 0.55 + (L.highLeft.output + L.highRight.output) * 0.72;
    const rearPower = brakeSum * 0.85 + tailSum * 0.16;
    for (const p of this.groundPools) {
      const a = Math.min(0.46, (p.kind === "front" ? frontPower : rearPower) * 0.42) * (p.kind === "rear" ? Math.max(0.35, nightHere) : nightHere);
      p.mesh.visible = a > 0.004;
      if (p.mesh.visible) p.mat.opacity = a;
    }

    // Indicators: sequential sweep for LED designs; incandescent retains real filament thermal afterglow!
    for (const seg of this.signalSegments) {
      const unit = seg.side === "left" ? L.turnLeft : L.turnRight;
      let mult = unit.output;
      if (seg.total > 1 && unit.energized) {
        const localPhase = Math.min(1, this.signalPhase / 0.52);
        const litCount = Math.ceil(localPhase * (seg.total + 0.6));
        mult = seg.index < litCount ? unit.output : 0;
      }
      seg.mat.emissiveIntensity = mult * 3.6 * inv;
    }

    // Subtle interior switch/radio backlight when parking/headlamps energized
    this.dashBacklightMat.emissiveIntensity = (parkOn ? 0.55 : this.engineRunning ? 0.16 : 0) * inv;

    // Weather-driven atmospheric Tyndall scattering beam cones (0 in clear day, real scatter in fog/rain!)
    const nightAmt = 1 - THREE.MathUtils.smoothstep(ambient, 0.06, 0.45);
    const scatter =
      weather === "fog" ? 0.088 : weather === "rain" ? 0.03 : weather === "cloudy" ? 0.01 : 0.006;
    const hideInCloseView = this.cameraView === "lamps" ? 0.22 : 1;
    for (const c of this.cones) {
      const u =
        c.kind === "low"
          ? c.side === "left"
            ? L.lowLeft
            : L.lowRight
          : c.kind === "high"
            ? c.side === "left"
              ? L.highLeft
              : L.highRight
            : c.side === "left"
              ? L.fogLeft
              : L.fogRight;
      const o = u?.output ?? 0;
      // High beams cause noticeably stronger forward backscatter glare in fog!
      const kindMult = c.kind === "high" ? (weather === "fog" ? 1.65 : 1.15) : c.kind === "fog" ? 0.6 : 0.85;
      const alpha = Math.min(0.14, o * nightAmt * scatter * kindMult * hideInCloseView);
      c.mesh.visible = alpha > 0.001;
      if (c.mesh.visible && u) {
        if (c.kind === "fog" && s.fogColor === "yellow") c.mat.color.setRGB(1, 0.78, 0.14);
        else c.mat.color.setRGB(u.rgbR, u.rgbG, u.rgbB);
        c.mat.opacity = alpha;
      }
    }

    // Camera-facing subtle headlamp aperture glare sprites (only when viewer is ahead of bumper!)
    let facing = 0;
    if (cameraPos && this.cameraView !== "driver" && this.cameraView !== "bonnet") {
      TO_CAM.copy(cameraPos).sub(this.position).normalize();
      facing = Math.max(0, TO_CAM.dot(this.forward));
      facing = Math.pow(facing, 2.2);
    }
    const glareDamp = this.cameraView === "lamps" ? 0.28 : 0.75;
    for (const g of this.glares) {
      const u =
        g.kind === "low"
          ? g.side === "left"
            ? L.lowLeft
            : L.lowRight
          : g.kind === "high"
            ? g.side === "left"
              ? L.highLeft
              : L.highRight
            : g.side === "left"
              ? L.fogLeft
              : L.fogRight;
      const o = u?.output ?? 0;
      const op = o * facing * (0.2 + nightAmt * 0.8) * glareDamp;
      g.sprite.visible = op > 0.015;
      if (g.sprite.visible && u) {
        if (g.kind === "fog" && s.fogColor === "yellow") g.mat.color.setRGB(1, 0.76, 0.12);
        else g.mat.color.setRGB(u.rgbR, u.rgbG, u.rgbB);
        g.mat.opacity = Math.min(0.55, op);
        const sc = g.baseScale * (0.8 + Math.min(1.2, o) * 0.2);
        g.sprite.scale.set(sc, sc, 1);
      }
    }

    // Rain-slick road: keep the paint clearcoat glossy & stretch lamp
    // reflections across the wet asphalt toward the camera.
    if (this.wet !== this.wetApplied && this.paintMat) {
      this.wetApplied = this.wet;
      this.paintMat.roughness = this.wet ? this.paintBaseRoughness * 0.78 : this.paintBaseRoughness;
      this.paintMat.clearcoatRoughness = this.wet ? 0.025 : 0.055;
      this.paintMat.envMapIntensity = this.wet ? 1.35 : 1.05;
    }
    if (cameraPos) this.updateReflectionStreaks(cameraPos, nightAmt);
  }

  hasAnyFailedLamp(): boolean {
    for (const unit of Object.values(this.lamps) as (LampUnit | null)[]) {
      if (unit?.failed) return true;
    }
    return false;
  }

  updateCamera(camera: THREE.PerspectiveCamera, lookYaw: number, lookPitch: number, dt: number): void {
    const s = this.spec;
    const fwd = this.forward;
    const driverX = s.driverSide === "left" ? -0.4 : 0.4;
    const desired = CAM_DESIRED;
    const target = CAM_TARGET;
    const speed = Math.abs(this.physics.vx);
    const offroadBob = this.surfaceName.startsWith("Grass") ? Math.min(0.045, speed * 0.002) : 0;
    const seatZ = s.body === "van" ? s.length * 0.22 - 0.62 : s.body === "gt" ? -0.14 : -0.04;

    if (this.cameraView === "driver") {
      desired.copy(this.position).addScaledVector(fwd, seatZ);
      desired.y += s.eyeHeight + Math.sin(this.bobPhase) * offroadBob;
      desired.x += Math.cos(this.heading) * driverX;
      desired.z -= Math.sin(this.heading) * driverX;
      const yaw = this.heading + lookYaw;
      const pitch = lookPitch;
      target.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).add(desired);
    } else if (this.cameraView === "bonnet") {
      desired.copy(this.position).addScaledVector(fwd, s.length * 0.3);
      desired.y += s.headlampY + 0.42 + Math.sin(this.bobPhase * 1.3) * offroadBob;
      target
        .set(Math.sin(this.heading + lookYaw * 0.4) * 24, -1.0 + lookPitch * 6, Math.cos(this.heading + lookYaw * 0.4) * 24)
        .add(desired);
    } else if (this.cameraView === "exterior") {
      const distance = (7.2 + speed * 0.045) * this.camZoom;
      const orbitA = this.heading + lookYaw;
      desired.set(
        this.position.x - Math.sin(orbitA) * distance,
        this.position.y + (2.7 + s.height * 0.45 + speed * 0.015) * this.camZoom + lookPitch * 2.4,
        this.position.z - Math.cos(orbitA) * distance,
      );
      target.copy(this.position).addScaledVector(fwd, 1.8);
      target.y += s.height * 0.55;
    } else if (this.cameraView === "orbit") {
      const dist = 5.4 * this.camZoom;
      const a = this.heading + lookYaw + 0.7;
      const elev = THREE.MathUtils.clamp(0.32 - lookPitch * 0.75, 0.08, 1.15);
      desired.set(
        this.position.x + Math.sin(a) * Math.cos(elev) * dist,
        this.position.y + Math.max(0.35, Math.sin(elev) * dist + 0.4),
        this.position.z + Math.cos(a) * Math.cos(elev) * dist,
      );
      target.copy(this.position);
      target.y += s.height * 0.48;
    } else if (this.cameraView === "lamps") {
      // Dedicated close-up camera aimed straight into the front headlamp housing & 3D bulb!
      const dist = 1.65 * this.camZoom;
      const a = this.heading + lookYaw * 0.85;
      const frontCenter = CAM_AUX.copy(this.position).addScaledVector(fwd, s.length * 0.5);
      frontCenter.y += s.headlampY;
      desired.set(
        frontCenter.x + Math.sin(a) * dist,
        frontCenter.y + 0.14 - lookPitch * 0.7,
        frontCenter.z + Math.cos(a) * dist,
      );
      target.copy(frontCenter);
    } else {
      // Rear view camera (inspecting taillights / reversing)
      desired.copy(this.position).addScaledVector(fwd, -s.length * 0.48 - 1.9 * this.camZoom);
      desired.y += s.height * 0.75;
      target.copy(this.position).addScaledVector(fwd, -s.length * 0.45);
      target.y += s.headlampY * 0.95 + lookPitch * 1.4;
    }

    const smoothing = this.cameraView === "driver" || this.cameraView === "lamps" ? 1 : Math.min(1, dt * 8);
    camera.position.lerp(desired, smoothing);
    camera.lookAt(target);
    if (this.cameraView === "driver") {
      camera.rotateZ(THREE.MathUtils.clamp(this.physics.lateralG * 0.011, -0.035, 0.035));
    }
    const baseFov = this.cameraView === "lamps" ? 42 : this.cameraView === "orbit" ? 54 : 68;
    const fovTarget = baseFov + (this.cameraView === "driver" || this.cameraView === "bonnet" ? Math.min(12, speed * 0.16) : 0);
    this.camFov = THREE.MathUtils.lerp(this.camFov, fovTarget, Math.min(1, dt * 4));
    if (Math.abs(camera.fov - this.camFov) > 0.05) {
      camera.fov = this.camFov;
      camera.updateProjectionMatrix();
    }
  }

  updateMirror(renderer: THREE.WebGLRenderer, scene: THREE.Scene, invExposure: number): void {
    const fwd = this.forward;
    const cam = this.mirrorCamera;
    const bg = scene.background as THREE.Color | null;
    const isColor = !!bg && (bg as THREE.Color).isColor === true;
    const savedR = isColor ? bg!.r : 0;
    const savedG = isColor ? bg!.g : 0;
    const savedB = isColor ? bg!.b : 0;
    if (isColor) bg!.multiplyScalar(invExposure);
    cam.position.copy(this.position).addScaledVector(fwd, -this.spec.length * 0.48);
    cam.position.y += this.spec.eyeHeight;
    CAM_TARGET.copy(cam.position).addScaledVector(fwd, -30);
    CAM_TARGET.y -= 0.12;
    cam.lookAt(CAM_TARGET);
    const oldTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(this.mirrorTarget);
    renderer.render(scene, cam);
    renderer.setRenderTarget(oldTarget);
    if (isColor) bg!.setRGB(savedR, savedG, savedB);
  }

  updateInstruments(time: number, state: Omit<InstrumentState, "speedKmh" | "rpm" | "gear" | "volts" | "engineRunning">): void {
    if (time - this.lastInstrument < 0.09) return;
    this.lastInstrument = time;
    // Skip the 512×256 canvas redraw + texture upload when nothing visible
    // changed — a major bandwidth hog on low-end Android GPUs.
    const speedQ = Math.round(this.speedKmh);
    const rpmQ = Math.round(this.physics.rpm / 25) * 25;
    const voltsQ = Math.round(this.currentVolts * 5) / 5;
    let lampsSig = "";
    for (const l of state.lamps) lampsSig += l.on ? "1" : "0";
    const sig = `${speedQ}|${rpmQ}|${this.gear}|${voltsQ}|${this.engineRunning ? 1 : 0}|${state.backlit ? 1 : 0}|${lampsSig}`;
    if (sig === this.lastInstrumentSig) return;
    this.lastInstrumentSig = sig;
    this.instrument.draw({
      speedKmh: this.speedKmh,
      rpm: this.physics.rpm,
      gear: this.gear,
      volts: this.currentVolts,
      engineRunning: this.engineRunning,
      backlit: state.backlit,
      lamps: state.lamps,
    });
  }

  private lastInstrumentSig = "";

  dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
    if (this.reflectionStreaks) {
      scene.remove(this.reflectionStreaks);
      this.reflectionStreaks.dispose();
      this.reflectionStreaks = null;
    }
    this.streakTex?.dispose();
    this.streakTex = null;
    for (const p of this.groundPools) {
      (p.mesh.geometry as THREE.BufferGeometry).dispose();
      p.mat.map?.dispose();
      p.mat.dispose();
    }
    this.groundPools = [];
    this.streakMat?.dispose();
    this.streakMat = null;
    for (const b of this.bulbRigs) b.rig.dispose();
    this.lowMap?.dispose();
    this.highMap?.dispose();
    this.fogMap?.dispose();
    this.instrument.texture.dispose();
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else if (mat) mat.dispose();
    });
    this.mirrorTarget.dispose();
  }

  // ---- Reworked dashboard + cabin systems ------------------------------

  private reliefMask = new Array<number>(24).fill(1);
  /** Windshield wiper mode: off / intermittent / slow / fast. */
  wiperMode: "off" | "intermittent" | "slow" | "fast" = "off";
  private wiperSpins: THREE.Group[] = [];
  private wiperPhase = 0;
  private wiperCycle = 0;
  private dashRefs: {
    cluster: THREE.Mesh;
    hood: THREE.Mesh;
    driverX: number;
    dashY: number;
    dashZ: number;
    baseRotX: number;
  } | null = null;
  private dashSecond: THREE.Mesh | null = null;
  private cabinLens: THREE.MeshBasicMaterial[] = [];
  private cabinOn = [false, false];
  private cabinTech: { tech: CabinLightTech }[] = [];
  private speakerCones: THREE.Mesh[] = [];

  /** Independent switch per cabin light (max 2). */
  setCabinLight(index: number, on: boolean): void {
    const i = index === 1 ? 1 : 0;
    this.cabinOn[i] = on;
    const mat = this.cabinLens[i];
    if (!mat) return;
    const tech = this.cabinTech[i]?.tech ?? "incandescent";
    const glow =
      tech === "led"
        ? [0.82, 0.89, 1.0]
        : tech === "halogen"
          ? [1.0, 0.78, 0.5]
          : [1.0, 0.68, 0.36];
    mat.color.setRGB(
      on ? glow[0] : 0.18,
      on ? glow[1] : 0.17,
      on ? glow[2] : 0.15,
    );
    mat.opacity = on ? 0.98 : 0.92;
  }

  /** Swap a cabin light's bulb technology (incandescent/halogen/LED). */
  setCabinLightTech(index: number, tech: CabinLightTech): void {
    const i = index === 1 ? 1 : 0;
    this.cabinTech[i] = { tech };
    if (this.cabinOn[i]) this.setCabinLight(i, true);
  }

  cabinLightState(): { on: boolean; tech: CabinLightTech }[] {
    return [0, 1].map((i) => ({
      on: this.cabinOn[i],
      tech: this.cabinTech[i]?.tech ?? "incandescent",
    }));
  }

  /** Runtime dashboard placement change (factory-instrument re-layout). */
  setDashPlacement(placement: DashPlacement): void {
    this.spec.dash = { placement, design: this.spec.dash?.design ?? this.spec.dashTheme };
    this.applyDashPlacement();
  }

  /** Runtime dashboard design change (new instrument cluster texture). */
  setDashDesign(design: DashDesign): void {
    this.spec.dash = { placement: this.spec.dash?.placement ?? "cluster", design };
    this.spec.dashTheme = design;
    this.instrument.texture.dispose();
    this.instrument = createInstrumentTexture(design);
    const clusterMat = this.dashRefs?.cluster.material as THREE.MeshBasicMaterial | undefined;
    if (clusterMat) clusterMat.map = this.instrument.texture;
    const secondMat = this.dashSecond?.material as THREE.MeshBasicMaterial | undefined;
    if (secondMat) secondMat.map = this.instrument.texture;
  }

  /** Move the instrument cluster to its factory placement. */
  private applyDashPlacement(): void {
    const refs = this.dashRefs;
    if (!refs) return;
    const placement = this.spec.dash?.placement ?? "cluster";
    const { cluster, hood, driverX, dashY, dashZ, baseRotX } = refs;
    cluster.position.set(driverX, dashY + 0.19, dashZ - 0.14);
    cluster.rotation.set(baseRotX, Math.PI, 0);
    cluster.scale.setScalar(1);
    hood.position.set(driverX, dashY + 0.19, dashZ - 0.06);
    hood.scale.setScalar(1);
    if (this.dashSecond) this.dashSecond.visible = false;
    if (placement === "center-stack") {
      cluster.position.set(driverX * 0.25, dashY + 0.16, dashZ - 0.02);
      cluster.rotation.set(baseRotX - 0.06, Math.PI, 0);
      cluster.scale.setScalar(1.12);
      hood.position.set(driverX * 0.25, dashY + 0.16, dashZ + 0.06);
      hood.scale.setScalar(1.1);
    } else if (placement === "dual-pods") {
      cluster.position.set(driverX - 0.12, dashY + 0.18, dashZ - 0.14);
      cluster.scale.setScalar(0.78);
      hood.scale.setScalar(0.8);
      if (this.dashSecond) {
        this.dashSecond.visible = true;
        this.dashSecond.position.set(-driverX * 0.4 + 0.12, dashY + 0.17, dashZ - 0.14);
        this.dashSecond.rotation.set(baseRotX, Math.PI, 0);
      }
    } else if (placement === "pillar") {
      cluster.position.set(driverX * 0.8, dashY + 0.34, dashZ - 0.42);
      cluster.rotation.set(baseRotX - 0.1, Math.PI, 0);
      cluster.scale.setScalar(0.8);
      hood.position.set(driverX * 0.8, dashY + 0.34, dashZ - 0.35);
      hood.scale.setScalar(0.82);
    }
  }

  /**
   * Windshield wiper sweep: smooth back-and-forth across the glass with a
   * rest pause for intermittent mode. Blades park at the cowl when off.
   */
  updateWipers(dt: number): void {
    if (!this.wiperSpins.length) return;
    const mode = this.wiperMode;
    if (mode === "off") {
      // Ease the blades home.
      for (const spin of this.wiperSpins) {
        spin.rotation.x += (-0.62 - spin.rotation.x) * Math.min(1, dt * 5);
      }
      return;
    }
    const rate = mode === "fast" ? 0.82 : mode === "slow" ? 0.46 : 0.36;
    if (mode === "intermittent") {
      // One sweep burst, then a pause — the classic intermittent relay.
      this.wiperCycle += dt;
      if (this.wiperCycle > 1.25 / rate) this.wiperCycle = 0;
      if (this.wiperCycle > 1.05) {
        for (const spin of this.wiperSpins) {
          spin.rotation.x += (-0.62 - spin.rotation.x) * Math.min(1, dt * 5);
        }
        return;
      }
    }
    this.wiperPhase += dt * rate;
    const t = (Math.sin(this.wiperPhase * Math.PI * 2 - Math.PI / 2) + 1) / 2;
    const eased = t * t * (3 - 2 * t);
    const angle = -0.62 + eased * 1.28;
    for (const spin of this.wiperSpins) spin.rotation.x = angle;
  }

  /**
   * Sound-wave physics: media playback visibly flexes cabin surfaces —
   * woofers push with the bass band, tweeters shimmer, the dash pad breathes.
   */
  applySoundExcursion(bass: number, mid: number, treble: number): void {
    const b = Math.min(1.4, Math.max(0, bass));
    const m = Math.min(1.4, Math.max(0, mid));
    const t = Math.min(1.4, Math.max(0, treble));
    for (let i = 0; i < this.speakerCones.length; i++) {
      const cone = this.speakerCones[i];
      const isTweeter = i === 3;
      const drive = isTweeter ? t : i === 2 ? b * 1.15 : (b + m) * 0.55;
      cone.scale.setScalar(1 + drive * 0.16);
      cone.scale.z = 1 + drive * 0.9;
    }
    if (this.dashRefs) {
      this.dashRefs.hood.rotation.x = b * 0.028;
      this.dashRefs.hood.rotation.z = m * 0.012;
    }
    this.steeringWheel.rotation.z = m * 0.01;
  }
}

const CAM_DESIRED = new THREE.Vector3();
const CAM_AUX = new THREE.Vector3();
const RIGHT = new THREE.Vector3();
const CAM_TARGET = new THREE.Vector3();
const TO_CAM = new THREE.Vector3();
const UP_AXIS = new THREE.Vector3(0, 1, 0);
const STREAK_V1 = new THREE.Vector3();
const STREAK_V2 = new THREE.Vector3();
const STREAK_Q = new THREE.Quaternion();
const STREAK_S = new THREE.Vector3();
const STREAK_M = new THREE.Matrix4();
const STREAK_CC = new THREE.Color();
const STREAK_C1 = new THREE.Color();
const STREAK_C2 = new THREE.Color();
const STREAK_C3 = new THREE.Color();
const STREAK_C4 = new THREE.Color();
const STREAK_C5 = new THREE.Color();
const STREAK_C6 = new THREE.Color();

export { getVehicle, getLampSpec };
