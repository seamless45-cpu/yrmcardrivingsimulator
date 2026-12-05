// Three.js world construction: roads, structures, streetlight fixtures,
// per-lamp aging and a pooled dynamic-light system for performance.
//
// Performance design:
//  - All static geometry is merged into a handful of draw calls.
//  - Streetlight structures are one merged mesh; lenses are one InstancedMesh;
//    luminaire glow is a single Points object.
//  - The real-light pool keeps a CONSTANT number of spot lights (unused ones at
//    zero intensity) so light counts never change and shaders never recompile.
import * as THREE from "three";
import {
  createLampUnit,
  getStreetLampSpec,
  normalizeLampUnit,
  stepLamp,
  type LampUnit,
  type StreetLampTech,
} from "./lamps";
import {
  sampleEdge,
  type FixtureConfig,
  type RoadEdge,
  type RoadNetwork,
  type StreetlightPlan,
} from "./roadgen";
import { mulberry32, type Rng } from "./rng";
import { aimingWallTexture, asphaltTextures, reflectionStreakTexture, streetPoolTexture, windowTexture } from "./textures";
import { createBulbModel, type BulbRig } from "./bulbModels";
import { LUX } from "./photometry";

export interface LampSchedule {
  mode: "manual" | "schedule" | "dusk_dawn" | "always";
  onTime: string; // HH:MM
  offTime: string;
  manualOn: boolean;
}

export interface Streetlight {
  id: string;
  x: number;
  z: number;
  rotation: number;
  tech: StreetLampTech;
  fixture: FixtureConfig;
  group: string;
  heads: LampUnit[];
  headNodes: THREE.Object3D[];
  headWorld: THREE.Vector3[];
  headQuat: THREE.Quaternion[];
  schedule: LampSchedule;
  root: THREE.Group;
  failedNotified: boolean;
  poleHeight: number;
  /** Cached parsed schedule (avoids string parsing every frame). */
  scheduleRef: LampSchedule | null;
  onMinutes: number;
  offMinutes: number;
  /** Last rendered output per head (quantised) to skip redundant updates. */
  lastOutput: number[];
}

export interface SerializedStreetlight {
  id: string;
  x: number;
  z: number;
  rotation: number;
  tech: StreetLampTech;
  fixture: FixtureConfig;
  group: string;
  schedule: LampSchedule;
  heads: LampUnit[];
}

export interface WorldLampReport {
  id: string;
  kind: "streetlight" | "vehicle";
  tech: string;
  location: string;
  unit: LampUnit;
  headIndex?: number;
}

// A small pool of real luminaires. All fixtures always render their lens/glow;
// the pool holds the nearest operating heads as true dynamic lights.
const POOL_SIZE = 6;
const UP = new THREE.Vector3(0, 1, 0);

// Scratch objects for per-frame wet reflection streak orientation.
const STREAK_POS = new THREE.Vector3();
const STREAK_DIR = new THREE.Vector3();
const STREAK_QUAT = new THREE.Quaternion();
const STREAK_SCALE = new THREE.Vector3();
const STREAK_MAT = new THREE.Matrix4();
const ZERO_STREAK_MAT = new THREE.Matrix4().makeScale(0, 0, 0);

class GeometryBatch {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];
  colors: number[] = [];
  indices: number[] = [];
  private base = 0;
  private hasColor = false;
  private tmp = new THREE.Vector3();
  private nm = new THREE.Matrix3();

  add(g: THREE.BufferGeometry, matrix?: THREE.Matrix4, color?: THREE.Color): void {
    const p = g.getAttribute("position");
    const n = g.getAttribute("normal");
    const uv = g.getAttribute("uv");
    if (matrix) this.nm.getNormalMatrix(matrix);
    for (let i = 0; i < p.count; i++) {
      this.tmp.set(p.getX(i), p.getY(i), p.getZ(i));
      if (matrix) this.tmp.applyMatrix4(matrix);
      this.positions.push(this.tmp.x, this.tmp.y, this.tmp.z);
      if (n) {
        this.tmp.set(n.getX(i), n.getY(i), n.getZ(i));
        if (matrix) this.tmp.applyMatrix3(this.nm).normalize();
        this.normals.push(this.tmp.x, this.tmp.y, this.tmp.z);
      }
      if (uv) this.uvs.push(uv.getX(i), uv.getY(i));
      if (color) {
        this.colors.push(color.r, color.g, color.b);
        this.hasColor = true;
      }
    }
    if (g.index) {
      const idx = g.index;
      for (let i = 0; i < idx.count; i++) this.indices.push(this.base + idx.getX(i));
    } else {
      for (let i = 0; i < p.count; i++) this.indices.push(this.base + i);
    }
    this.base += p.count;
  }

  get vertexCount(): number {
    return this.base;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    if (this.normals.length) g.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    if (this.uvs.length) g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uvs, 2));
    if (this.hasColor) g.setAttribute("color", new THREE.Float32BufferAttribute(this.colors, 3));
    g.setIndex(this.base > 65535 ? new THREE.Uint32BufferAttribute(this.indices, 1) : new THREE.Uint16BufferAttribute(this.indices, 1));
    g.computeBoundingSphere();
    return g;
  }
}

function ribbonGeometry(points: { x: number; z: number }[], width: number, y: number | ((t: number) => number), offset = 0): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const total = points.length - 1;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(points.length - 1, i + 1)];
    const tx = next.x - prev.x;
    const tz = next.z - prev.z;
    const len = Math.hypot(tx, tz) || 1;
    const nx = -tz / len;
    const nz = tx / len;
    const t = i / Math.max(1, total);
    const yy = typeof y === "function" ? y(t) : y;
    positions.push(p.x + nx * (width / 2 + offset), yy, p.z + nz * (width / 2 + offset));
    positions.push(p.x - nx * (width / 2 + offset), yy, p.z - nz * (width / 2 + offset));
    uvs.push(0, t * 14, 1, t * 14);
    if (i < total) {
      const b = i * 2;
      indices.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

function quadBetween(a: THREE.Vector3, b: THREE.Vector3, width: number, yOffset: number): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(b, a);
  dir.normalize();
  const side = new THREE.Vector3().crossVectors(dir, UP).normalize().multiplyScalar(width / 2);
  const pa = a.clone().add(new THREE.Vector3(0, yOffset, 0));
  const pb = b.clone().add(new THREE.Vector3(0, yOffset, 0));
  const verts = [pa.clone().add(side), pa.clone().sub(side), pb.clone().add(side), pb.clone().sub(side)];
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(verts.flatMap((v) => [v.x, v.y, v.z]), 3));
  g.setIndex([0, 2, 1, 1, 2, 3]);
  g.computeVertexNormals();
  return g;
}

export function bridgeDeckY(t: number): number {
  return 5.5 * Math.pow(Math.sin(Math.PI * Math.max(0, Math.min(1, t))), 1.4);
}

const GEO: Record<string, THREE.BufferGeometry> = {
  pole10: new THREE.CylinderGeometry(0.09, 0.17, 10, 8),
  pole8: new THREE.CylinderGeometry(0.09, 0.17, 8, 8),
  base: new THREE.CylinderGeometry(0.24, 0.3, 0.5, 8),
  housing: new THREE.BoxGeometry(0.68, 0.18, 0.34),
  lens: new THREE.BoxGeometry(0.58, 0.035, 0.26),
  armLong: new THREE.CylinderGeometry(0.05, 0.06, 1.87, 7),
  armShort: new THREE.CylinderGeometry(0.05, 0.06, 0.85, 7),
  armTwinLong: new THREE.CylinderGeometry(0.05, 0.06, 1.87, 7),
  armTwinShort: new THREE.CylinderGeometry(0.05, 0.06, 0.85, 7),
};

export class World {
  scene: THREE.Scene;
  network: RoadNetwork;
  streetlights: Streetlight[] = [];
  private rng: Rng;
  private lampGroup = new THREE.Group();
  private pool: THREE.SpotLight[] = [];
  private poolTargets: THREE.Object3D[] = [];
  private assigned: ({ lamp: Streetlight; head: number } | null)[] = new Array(POOL_SIZE).fill(null);
  private assignedSet = new Set<string>();
  private cookie: THREE.Texture | null;
  private poolDecalTex: THREE.CanvasTexture;
  private asphaltMaps: { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture };
  private wallTex: THREE.CanvasTexture;
  private materials = new Map<string, THREE.Material>();
  private windowMaterials: THREE.MeshLambertMaterial[] = [];
  private lampMesh: THREE.Mesh | null = null;
  private lensMesh: THREE.InstancedMesh | null = null;
  private poolMesh: THREE.InstancedMesh | null = null;
  private poolMat: THREE.MeshBasicMaterial;
  private streakMesh: THREE.InstancedMesh | null = null;
  private streakMat: THREE.MeshBasicMaterial;
  private streakTex: THREE.CanvasTexture;
  private glowPoints: THREE.Points | null = null;
  private glowMaterial: THREE.PointsMaterial;
  private selectionRing: THREE.Mesh;
  private selectedId: string | null = null;
  private nightFactor = 1;
  private lastAssign = -1;
  private tmp = new THREE.Vector3();
  private tmpColor = new THREE.Color();
  private failedQueue: { id: string; component: string }[] = [];
  private lampById = new Map<string, Streetlight>();
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private bridgeSamples: { x: number; z: number; y: number; half: number }[][] = [];
  private headInstance: { lamp: Streetlight; head: number; key: string }[] = [];
  private detailBulbs = new Map<string, { rig: BulbRig; holder: THREE.Group; tech: StreetLampTech }>();
  private exposure = 0;
  private invExposure = 1;
  private wet = false;
  private asphaltMat: THREE.MeshStandardMaterial | null = null;
  private shoulderMat: THREE.Material | null = null;
  private parkingMat: THREE.MeshStandardMaterial | null = null;
  /** Spawn pose facing the calibrated Photometric Headlamp Aiming Wall (15 m away). */
  readonly aimWallPose: { x: number; z: number; heading: number };

  constructor(scene: THREE.Scene, network: RoadNetwork) {
    this.scene = scene;
    this.network = network;
    this.rng = mulberry32(network.seed.length * 7919 + 17);
    this.cookie = null;
    this.poolDecalTex = streetPoolTexture();
    this.asphaltMaps = asphaltTextures();
    this.wallTex = aimingWallTexture();
    const bayX = network.size * 0.62;
    const bayZ = 0;
    this.aimWallPose = { x: bayX, z: bayZ - 15, heading: 0 };
    this.glowMaterial = new THREE.PointsMaterial({
      map: makeGlowTexture(),
      size: 2.9,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.poolMat = new THREE.MeshBasicMaterial({
      map: this.poolDecalTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.streakTex = reflectionStreakTexture();
    this.streakMat = new THREE.MeshBasicMaterial({
      map: this.streakTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.selectionRing = new THREE.Mesh(
      new THREE.RingGeometry(0.95, 1.35, 28),
      new THREE.MeshBasicMaterial({ color: 0xfbbf24, side: THREE.DoubleSide, transparent: true, opacity: 0.9, toneMapped: false }),
    );
    this.selectionRing.rotation.x = -Math.PI / 2;
    this.selectionRing.visible = false;
    this.scene.add(this.selectionRing);

    this.buildStatic();
    this.buildAimingWallBay(bayX, bayZ);
    this.scene.add(this.lampGroup);
    this.buildLightPool();
    for (const plan of this.network.streetlights) this.createStreetlight(plan);
    this.rebuildLampVisuals();
  }

  private mat(key: string, params: THREE.MeshStandardMaterialParameters | THREE.MeshLambertMaterialParameters): THREE.Material {
    let m = this.materials.get(key);
    if (!m) {
      const useStandard = key === "asphalt" || key === "parking" || key === "barrier" || key === "marking";
      m = useStandard
        ? new THREE.MeshStandardMaterial(params as THREE.MeshStandardMaterialParameters)
        : new THREE.MeshLambertMaterial(params as THREE.MeshLambertMaterialParameters);
      this.materials.set(key, m);
    }
    return m;
  }

  private buildStatic(): void {
    const net = this.network;
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(6500, 6500),
      this.mat("ground", { color: net.preset === "rural" ? 0x4a6b3a : 0x51684a }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.12;
    ground.receiveShadow = true;
    this.scene.add(ground);

    const asphalt = new GeometryBatch();
    const shoulder = new GeometryBatch();
    const marking = new GeometryBatch();
    const sidewalk = new GeometryBatch();
    const structures = new GeometryBatch();
    const green = new GeometryBatch();

    for (const edge of net.edges) {
      const yFn = edge.bridge ? (t: number) => bridgeDeckY(t) : () => 0;
      if (edge.sidewalk) sidewalk.add(ribbonGeometry(edge.points, edge.width + 3.4, (t) => yFn(t) + 0.02));
      asphalt.add(ribbonGeometry(edge.points, edge.width, (t) => yFn(t) + 0.06));
      shoulder.add(ribbonGeometry(edge.points, edge.width + 1.6, (t) => yFn(t) + 0.025));
      this.buildMarkings(edge, marking, yFn);
      if (edge.bridge) this.buildBridge(edge, structures, yFn);
      if (edge.tunnel) this.buildTunnel(edge, structures);
      if (edge.bridge) {
        const samples: { x: number; z: number; y: number; half: number }[] = [];
        for (let i = 0; i <= 40; i++) {
          const t = i / 40;
          const { p } = sampleEdge(edge, t);
          samples.push({ x: p.x, z: p.z, y: bridgeDeckY(t) + 0.06, half: edge.width / 2 + 2 });
        }
        this.bridgeSamples.push(samples);
      }
    }

    // Junction discs and roundabouts merged into the asphalt / green batches.
    for (const node of net.nodes) {
      if (node.degree < 3) continue;
      const disc = new THREE.CircleGeometry(node.roundabout ? 16 : 9.5, 28);
      disc.rotateX(-Math.PI / 2);
      asphalt.add(disc, new THREE.Matrix4().makeTranslation(node.x, 0.07, node.z));
      if (node.roundabout) {
        green.add(new THREE.CylinderGeometry(7.2, 7.2, 0.35, 28), new THREE.Matrix4().makeTranslation(node.x, 0.18, node.z));
        green.add(new THREE.CylinderGeometry(1.6, 2.2, 2.6, 8), new THREE.Matrix4().makeTranslation(node.x, 1.6, node.z));
      }
    }

    const addMesh = (batch: GeometryBatch, material: THREE.Material, receive = true, cast = false) => {
      const mesh = new THREE.Mesh(batch.build(), material);
      mesh.receiveShadow = receive;
      mesh.castShadow = cast;
      mesh.matrixAutoUpdate = false;
      this.scene.add(mesh);
      return mesh;
    };
    this.buildBuildings();
    this.buildProps(marking);
    this.shoulderMat = this.mat("shoulder", { color: 0x6b6156 });
    addMesh(shoulder, this.shoulderMat);
    addMesh(sidewalk, this.mat("sidewalk", { color: 0x9aa0a3 }));
    const asphaltMat = this.mat("asphalt", {
      color: 0xa6aab2,
      map: this.asphaltMaps.map,
      roughnessMap: this.asphaltMaps.roughnessMap,
      roughness: 0.94,
      metalness: 0.02,
    }) as THREE.MeshStandardMaterial;
    this.asphaltMat = asphaltMat;
    addMesh(asphalt, asphaltMat);
    // Road markings use a mild metallic/glossy finish so headlamp beams glint
    // off the paint like real retro-reflective thermoplastic.
    addMesh(marking, this.mat("marking", { color: 0xe9e7dc, metalness: 0.24, roughness: 0.46, envMapIntensity: 0.7 }), false);
    addMesh(structures, this.mat("concrete", { color: 0x8c8d8a }), true, true);
    if (green.vertexCount > 0) addMesh(green, this.mat("island", { color: 0x5c7d4c }), true, false);
  }

  /** Dark, streetlight-free calibrated ECE/SAE 15 m / 25 m Photometric Aiming Wall Bay. */
  private buildAimingWallBay(cx: number, wallZ: number): void {
    const apron = new THREE.Mesh(
      new THREE.PlaneGeometry(32, 56),
      this.asphaltMat ?? this.mat("asphalt", { color: 0x24262a, roughness: 0.94 }),
    );
    apron.rotation.x = -Math.PI / 2;
    apron.position.set(cx, 0.055, wallZ - 24);
    apron.receiveShadow = true;
    apron.matrixAutoUpdate = false;
    apron.updateMatrix();
    this.scene.add(apron);

    // Calibrated reference wall facing -z (toward parked vehicle at wallZ - 15)
    const wall = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 4.5),
      new THREE.MeshStandardMaterial({ map: this.wallTex, roughness: 0.96, metalness: 0 }),
    );
    wall.position.set(cx, 2.25, wallZ);
    wall.rotation.y = Math.PI;
    wall.receiveShadow = true;
    this.scene.add(wall);

    const backing = new THREE.Mesh(
      new THREE.BoxGeometry(24.4, 4.7, 0.4),
      this.mat("concrete", { color: 0x565a5e }),
    );
    backing.position.set(cx, 2.35, wallZ + 0.24);
    backing.castShadow = true;
    backing.receiveShadow = true;
    this.scene.add(backing);

    // Distance tape stripes on the apron (5 m, 10 m, 15 m, 25 m, 35 m) + centerline
    const tapeMat = this.mat("marking", { color: 0xe9e7dc });
    const centerTape = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 46), tapeMat);
    centerTape.rotation.x = -Math.PI / 2;
    centerTape.position.set(cx, 0.08, wallZ - 23);
    this.scene.add(centerTape);

    for (const d of [5, 10, 15, 25, 35]) {
      const bar = new THREE.Mesh(new THREE.PlaneGeometry(d === 15 ? 8 : 5, d === 15 ? 0.22 : 0.12), tapeMat);
      bar.rotation.x = -Math.PI / 2;
      bar.position.set(cx, 0.08, wallZ - d);
      this.scene.add(bar);
    }

    // Subtle distance bollards along the left edge so high-beam throw depth pops clearly!
    const postMat = this.mat("barrier", { color: 0xc8ccd0, roughness: 0.45 });
    for (let d = 5; d <= 40; d += 5) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.95, 0.16), postMat);
      post.position.set(cx - 11, 0.475, wallZ - d);
      this.scene.add(post);
      const postR = post.clone();
      postR.position.x = cx + 11;
      this.scene.add(postR);
    }
  }

  setSelectedLamp(id: string | null): void {
    this.selectedId = id;
    const lamp = id ? this.lampById.get(id) : undefined;
    if (lamp) {
      this.selectionRing.position.set(lamp.x, 0.14, lamp.z);
      this.selectionRing.visible = true;
    } else {
      this.selectionRing.visible = false;
    }
  }

  private buildMarkings(edge: RoadEdge, batch: GeometryBatch, yFn: (t: number) => number): void {
    const dashLen = edge.roadClass === "highway" ? 4 : 3;
    const gap = edge.roadClass === "highway" ? 8 : 6;
    const period = dashLen + gap;
    const laneOffsets: number[] = [];
    if (edge.lanes >= 4) laneOffsets.push(-edge.width / 4, edge.width / 4);
    else if (edge.lanes === 3) laneOffsets.push(-edge.width / 6, edge.width / 6);
    else laneOffsets.push(0);
    for (const offset of laneOffsets) {
      let d = 0;
      while (d < edge.length) {
        const t0 = d / edge.length;
        const t1 = Math.min(edge.length, d + dashLen) / edge.length;
        const a = sampleEdge(edge, t0);
        const b = sampleEdge(edge, t1);
        const nx = -a.tangent.z;
        const nz = a.tangent.x;
        const pa = new THREE.Vector3(a.p.x + nx * offset, yFn(t0) + 0.1, a.p.z + nz * offset);
        const pb = new THREE.Vector3(b.p.x + nx * offset, yFn(t1) + 0.1, b.p.z + nz * offset);
        batch.add(quadBetween(pa, pb, offset === 0 ? 0.16 : 0.12, 0));
        d += period;
      }
    }
    for (const side of [-1, 1]) {
      const off = side * (edge.width / 2 - 0.35);
      for (let i = 1; i < edge.points.length; i++) {
        const t0 = (i - 1) / (edge.points.length - 1);
        const t1 = i / (edge.points.length - 1);
        const a = sampleEdge(edge, t0);
        const b = sampleEdge(edge, t1);
        const na = new THREE.Vector3(-a.tangent.z, 0, a.tangent.x);
        const nb = new THREE.Vector3(-b.tangent.z, 0, b.tangent.x);
        const pa = new THREE.Vector3(a.p.x + na.x * off, yFn(t0) + 0.1, a.p.z + na.z * off);
        const pb = new THREE.Vector3(b.p.x + nb.x * off, yFn(t1) + 0.1, b.p.z + nb.z * off);
        batch.add(quadBetween(pa, pb, 0.13, 0));
      }
    }
  }

  private buildBridge(edge: RoadEdge, batch: GeometryBatch, yFn: (t: number) => number): void {
    for (let i = 1; i < 5; i++) {
      const t = i / 5;
      const { p } = sampleEdge(edge, t);
      const h = yFn(t);
      batch.add(new THREE.CylinderGeometry(0.8, 1.1, h, 10), new THREE.Matrix4().makeTranslation(p.x, h / 2 - 0.2, p.z));
    }
    batch.add(ribbonGeometry(edge.points, 0.35, (t) => yFn(t) + 1.0, edge.width / 2 + 0.4));
    batch.add(ribbonGeometry(edge.points, 0.35, (t) => yFn(t) + 1.0, -edge.width / 2 - 0.4));
  }

  private buildTunnel(edge: RoadEdge, batch: GeometryBatch): void {
    for (let i = 1; i < edge.points.length; i++) {
      const t0 = (i - 1) / (edge.points.length - 1);
      const t1 = i / (edge.points.length - 1);
      if (t0 < 0.32 || t1 > 0.7) continue;
      const a = sampleEdge(edge, t0);
      const b = sampleEdge(edge, t1);
      const len = Math.hypot(b.p.x - a.p.x, b.p.z - a.p.z);
      const mid = new THREE.Vector3((a.p.x + b.p.x) / 2, 0, (a.p.z + b.p.z) / 2);
      const rot = Math.atan2(b.p.x - a.p.x, b.p.z - a.p.z);
      const m = new THREE.Matrix4().makeRotationY(rot);
      const left = new THREE.Matrix4().makeTranslation(mid.x - Math.cos(rot) * (edge.width / 2 + 1.4), 2.75, mid.z + Math.sin(rot) * (edge.width / 2 + 1.4)).multiply(m);
      const right = new THREE.Matrix4().makeTranslation(mid.x + Math.cos(rot) * (edge.width / 2 + 1.4), 2.75, mid.z - Math.sin(rot) * (edge.width / 2 + 1.4)).multiply(m);
      const roofM = new THREE.Matrix4().makeTranslation(mid.x, 5.8, mid.z).multiply(m);
      batch.add(new THREE.BoxGeometry(0.6, 5.5, len + 0.3), left);
      batch.add(new THREE.BoxGeometry(0.6, 5.5, len + 0.3), right);
      batch.add(new THREE.BoxGeometry(edge.width + 3, 0.8, len + 0.3), roofM);
    }
  }

  private buildBuildings(): void {
    const net = this.network;
    const litFractions = [0.45, 0.45, 0.15, 0.3, 0.6, 0.15];
    const batches = litFractions.map(() => new GeometryBatch());
    const roofs = new GeometryBatch();
    const palette = [0x8b8f92, 0x7d8b96, 0xb9a58d, 0x9aa0a6, 0xa39b8f, 0x8f9aa1];
    for (const b of net.buildings) {
      const v = b.style === "warehouse" ? (b.seed % 2 === 0 ? 2 : 5) : b.style === "house" ? (b.seed % 2 === 0 ? 3 : 4) : b.seed % 2;
      const color = new THREE.Color(palette[b.seed % palette.length]);
      const m = new THREE.Matrix4().makeRotationY(b.rot).setPosition(b.x, b.h / 2, b.z);
      batches[v].add(new THREE.BoxGeometry(b.w, b.h, b.d), m, color);
      if (b.style !== "warehouse") {
        roofs.add(new THREE.BoxGeometry(b.w + 0.3, 0.4, b.d + 0.3), new THREE.Matrix4().makeRotationY(b.rot).setPosition(b.x, b.h + 0.2, b.z));
      }
    }
    batches.forEach((batch, i) => {
      if (batch.vertexCount === 0) return;
      const tex = windowTexture(1000 + i * 977, litFractions[i]);
      const mat = new THREE.MeshLambertMaterial({ map: tex.map, emissive: 0xffffff, emissiveMap: tex.emissive, emissiveIntensity: 0, vertexColors: true });
      this.windowMaterials.push(mat);
      const mesh = new THREE.Mesh(batch.build(), mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.scene.add(mesh);
    });
    if (roofs.vertexCount > 0) {
      const mesh = new THREE.Mesh(roofs.build(), this.mat("roof", { color: 0x3c3f42 }));
      mesh.matrixAutoUpdate = false;
      this.scene.add(mesh);
    }
  }

  private buildProps(marking: GeometryBatch): void {
    const net = this.network;
    const trees = net.props.filter((p) => p.type === "tree");
    const dummy = new THREE.Object3D();
    if (trees.length > 0) {
      const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18, 0.28, 2.6, 7), this.mat("trunk", { color: 0x5a4230 }), trees.length);
      const crowns = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.8, 1), this.mat("leaves", { color: 0x3d6b35, flatShading: true }), trees.length);
      trees.forEach((t, i) => {
        dummy.position.set(t.x, 1.3 * t.scale, t.z);
        dummy.scale.setScalar(t.scale);
        dummy.rotation.y = t.rot;
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);
        dummy.position.y = (2.6 + 1.5) * t.scale;
        dummy.scale.setScalar(t.scale * (0.9 + (t.seed % 10) / 25));
        dummy.updateMatrix();
        crowns.setMatrixAt(i, dummy.matrix);
      });
      trunks.castShadow = true;
      crowns.castShadow = true;
      trunks.computeBoundingSphere();
      crowns.computeBoundingSphere();
      this.scene.add(trunks, crowns);
    }

    const poleBatch = new GeometryBatch();
    const wirePts: number[] = [];
    const poles = net.props.filter((p) => p.type === "pole");
    for (const p of poles) {
      poleBatch.add(new THREE.CylinderGeometry(0.11, 0.16, 8.5, 7), new THREE.Matrix4().makeTranslation(p.x, 4.25, p.z));
      const am = new THREE.Matrix4().makeTranslation(p.x, 8.3, p.z).multiply(new THREE.Matrix4().makeRotationY(p.rot));
      poleBatch.add(new THREE.BoxGeometry(1.6, 0.1, 0.1), am);
    }
    for (let i = 0; i < poles.length; i++) {
      for (let j = i + 1; j < poles.length; j++) {
        const a = poles[i];
        const b = poles[j];
        const d = Math.hypot(a.x - b.x, a.z - b.z);
        if (d > 12 && d < 82) {
          const mid = new THREE.Vector3((a.x + b.x) / 2, 8.1 - d * 0.02, (a.z + b.z) / 2);
          wirePts.push(a.x, 8.35, a.z, mid.x, mid.y, mid.z, mid.x, mid.y, mid.z, b.x, 8.35, b.z);
        }
      }
    }
    if (poleBatch.vertexCount > 0) {
      const mesh = new THREE.Mesh(poleBatch.build(), this.mat("pole", { color: 0x4b4038 }));
      mesh.matrixAutoUpdate = false;
      this.scene.add(mesh);
    }
    if (wirePts.length) {
      const wg = new THREE.BufferGeometry();
      wg.setAttribute("position", new THREE.Float32BufferAttribute(wirePts, 3));
      const wires = new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: 0x141414, transparent: true, opacity: 0.75, toneMapped: false }));
      wires.matrixAutoUpdate = false;
      this.scene.add(wires);
    }

    const signBatch = new GeometryBatch();
    const signBoards = new GeometryBatch();
    const barrierBatch = new GeometryBatch();
    const parkingBatch = new GeometryBatch();
    const parkingLines = new GeometryBatch();
    for (const p of net.props) {
      if (p.type === "parking") {
        const lot = new THREE.PlaneGeometry(18, 12);
        lot.rotateX(-Math.PI / 2);
        lot.rotateY(p.rot);
        parkingBatch.add(lot, new THREE.Matrix4().makeTranslation(p.x, 0.015, p.z));
        for (let k = -2; k <= 2; k++) {
          const line = new THREE.PlaneGeometry(0.12, 5);
          line.rotateX(-Math.PI / 2);
          parkingLines.add(line, new THREE.Matrix4().makeTranslation(p.x + k * 3, 0.025, p.z));
        }
      } else if (p.type === "sign") {
        signBatch.add(new THREE.CylinderGeometry(0.05, 0.05, 2.4, 6), new THREE.Matrix4().makeTranslation(p.x, 1.2, p.z));
        signBoards.add(new THREE.BoxGeometry(0.65, 0.65, 0.05), new THREE.Matrix4().makeRotationY(p.rot).setPosition(p.x, 2.3, p.z));
      } else if (p.type === "barrier") {
        barrierBatch.add(new THREE.BoxGeometry(0.18, 0.55, 3.2), new THREE.Matrix4().makeRotationY(p.rot).setPosition(p.x, 0.55, p.z));
      }
    }
    if (signBatch.vertexCount > 0) {
      const m = new THREE.Mesh(signBatch.build(), this.mat("signPole", { color: 0x777a7c }));
      m.matrixAutoUpdate = false;
      this.scene.add(m);
    }
    if (signBoards.vertexCount > 0) {
      const m = new THREE.Mesh(signBoards.build(), this.mat("signBoard", { color: 0x2b6cb0 }));
      m.matrixAutoUpdate = false;
      this.scene.add(m);
    }
    if (barrierBatch.vertexCount > 0) {
      const m = new THREE.Mesh(barrierBatch.build(), this.mat("barrier", { color: 0x8f9294, metalness: 0.5, roughness: 0.6 }));
      m.matrixAutoUpdate = false;
      this.scene.add(m);
    }
    if (parkingBatch.vertexCount > 0) {
      this.parkingMat = this.mat("parking", { color: 0x2c2e31, roughness: 1 }) as THREE.MeshStandardMaterial;
      const m = new THREE.Mesh(parkingBatch.build(), this.parkingMat);
      m.matrixAutoUpdate = false;
      m.receiveShadow = true;
      this.scene.add(m);
    }
    if (parkingLines.vertexCount > 0) marking.add(parkingLines.build());
  }

  // ------------------------- Streetlights -------------------------

  private fixtureDimensions(fixture: FixtureConfig): { pole: number; arm: number; heads: number; tilt: number; poleGeo: THREE.BufferGeometry; armGeo: THREE.BufferGeometry } {
    switch (fixture) {
      case "single-long": return { pole: 10, arm: 2.2, heads: 1, tilt: 0.18, poleGeo: GEO.pole10, armGeo: GEO.armLong };
      case "single-short": return { pole: 8, arm: 1.0, heads: 1, tilt: 0.12, poleGeo: GEO.pole8, armGeo: GEO.armShort };
      case "twin-long": return { pole: 10, arm: 2.2, heads: 2, tilt: 0.18, poleGeo: GEO.pole10, armGeo: GEO.armTwinLong };
      case "twin-short": return { pole: 8, arm: 1.0, heads: 2, tilt: 0.12, poleGeo: GEO.pole8, armGeo: GEO.armTwinShort };
    }
  }

  createStreetlight(plan: StreetlightPlan, schedule?: LampSchedule): Streetlight {
    const { pole, arm, heads, tilt, armGeo } = this.fixtureDimensions(plan.fixture);
    const root = new THREE.Group();
    root.position.set(plan.x, 0, plan.z);
    root.rotation.y = plan.rotation;
    const headNodes: THREE.Object3D[] = [];
    const headWorld: THREE.Vector3[] = [];
    const headQuat: THREE.Quaternion[] = [];
    const lampUnits: LampUnit[] = [];
    for (let h = 0; h < heads; h++) {
      const side = heads === 1 ? 0 : h === 0 ? -1 : 1;
      const armLen = arm * (heads === 1 ? 1 : 0.85);
      const node = new THREE.Group();
      const hx = side === 0 ? armLen * 0.92 : side * armLen * 0.82;
      const hy = pole - 0.85 - Math.abs(side) * 0.3;
      node.position.set(hx, hy, 0);
      node.rotation.z = -tilt;
      node.userData.armLen = armLen;
      node.userData.side = side;
      node.userData.armGeo = armGeo;
      root.add(node);
      headNodes.push(node);
      headWorld.push(new THREE.Vector3());
      headQuat.push(new THREE.Quaternion());
      lampUnits.push(createLampUnit(`${plan.id}-h${h}`, plan.tech, hashId(plan.id + h), "street"));
    }
    this.lampGroup.add(root);
    const light: Streetlight = {
      id: plan.id,
      x: plan.x,
      z: plan.z,
      rotation: plan.rotation,
      tech: plan.tech,
      fixture: plan.fixture,
      group: plan.group,
      heads: lampUnits,
      headNodes,
      headWorld,
      headQuat,
      schedule: schedule ?? { mode: "dusk_dawn", onTime: "18:00", offTime: "06:00", manualOn: false },
      root,
      failedNotified: false,
      poleHeight: pole,
      scheduleRef: null,
      onMinutes: 0,
      offMinutes: 0,
      lastOutput: new Array(heads).fill(-1),
    };
    this.streetlights.push(light);
    this.lampById.set(light.id, light);
    return light;
  }

  /** Rebuild merged luminaire geometry, lens instances and glow points. */
  rebuildLampVisuals(): void {
    if (this.lampMesh) {
      this.scene.remove(this.lampMesh);
      this.lampMesh.geometry.dispose();
      this.lampMesh = null;
    }
    if (this.lensMesh) {
      this.scene.remove(this.lensMesh);
      this.lensMesh.dispose();
      this.lensMesh = null;
    }
    if (this.poolMesh) {
      this.scene.remove(this.poolMesh);
      this.poolMesh.dispose();
      this.poolMesh = null;
    }
    if (this.streakMesh) {
      this.scene.remove(this.streakMesh);
      this.streakMesh.dispose();
      this.streakMesh = null;
    }
    if (this.glowPoints) {
      this.scene.remove(this.glowPoints);
      this.glowPoints.geometry.dispose();
      this.glowPoints = null;
    }
    this.clearDetailBulbs();
    const structure = new GeometryBatch();
    this.headInstance = [];
    const local = new THREE.Matrix4();
    for (const lamp of this.streetlights) {
      lamp.root.updateMatrixWorld(true);
      const dims = this.fixtureDimensions(lamp.fixture);
      structure.add(dims.poleGeo, local.makeTranslation(0, dims.pole / 2, 0).premultiply(lamp.root.matrixWorld));
      structure.add(GEO.base, local.makeTranslation(0, 0.25, 0).premultiply(lamp.root.matrixWorld));
      for (let h = 0; h < lamp.headNodes.length; h++) {
        const node = lamp.headNodes[h];
        const side = node.userData.side as number;
        const armLen = node.userData.armLen as number;
        const phi = (side < 0 ? 1 : -1) * (Math.PI / 2 - 0.28);
        const armM = new THREE.Matrix4()
          .makeRotationZ(phi)
          .setPosition(side * armLen * 0.42, dims.pole - 0.5 - Math.abs(side) * 0.3, 0)
          .premultiply(lamp.root.matrixWorld);
        structure.add(node.userData.armGeo as THREE.BufferGeometry, armM);
        structure.add(GEO.housing, node.matrixWorld);
        node.getWorldPosition(lamp.headWorld[h]);
        node.getWorldQuaternion(lamp.headQuat[h]);
        lamp.lastOutput[h] = -1;
        this.headInstance.push({ lamp, head: h, key: `${lamp.id}#${h}` });
      }
    }
    if (structure.vertexCount > 0) {
      this.lampMesh = new THREE.Mesh(structure.build(), this.mat("lampStructure", { color: 0x33383b }));
      this.lampMesh.castShadow = true;
      this.lampMesh.matrixAutoUpdate = false;
      this.scene.add(this.lampMesh);
    }
    const total = Math.max(1, this.headInstance.length);
    this.lensMesh = new THREE.InstancedMesh(GEO.lens, new THREE.MeshBasicMaterial({ color: 0xffffff }), total);
    this.lensMesh.count = this.headInstance.length;
    this.lensMesh.frustumCulled = false;
    const lensLocal = new THREE.Matrix4().makeTranslation(0, -0.1, 0);
    const positions = new Float32Array(total * 3);
    const colors = new Float32Array(total * 3);
    this.headInstance.forEach((entry, i) => {
      const node = entry.lamp.headNodes[entry.head];
      this.lensMesh!.setMatrixAt(i, new THREE.Matrix4().multiplyMatrices(node.matrixWorld, lensLocal));
      const p = entry.lamp.headWorld[entry.head];
      positions[i * 3] = p.x;
      positions[i * 3 + 1] = p.y - 0.12;
      positions[i * 3 + 2] = p.z;
      this.lensMesh!.setColorAt(i, this.tmpColor.setRGB(0.02, 0.02, 0.02));
    });
    this.lensMesh.instanceMatrix.needsUpdate = true;
    if (this.lensMesh.instanceColor) this.lensMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.lensMesh);

    // Single-draw-call ground light pools for distant energized streetlights (auto-fade when owning a real SpotLight!)
    const poolGeo = new THREE.PlaneGeometry(1, 1);
    poolGeo.rotateX(-Math.PI / 2);
    this.poolMesh = new THREE.InstancedMesh(poolGeo, this.poolMat, total);
    this.poolMesh.count = this.headInstance.length;
    this.poolMesh.frustumCulled = false;
    const pMat = new THREE.Matrix4();
    const pQuat = new THREE.Quaternion();
    const pScale = new THREE.Vector3();
    const pPos = new THREE.Vector3();
    const upAxis = new THREE.Vector3(0, 1, 0);
    this.headInstance.forEach((entry, i) => {
      const { lamp, head } = entry;
      const spec = getStreetLampSpec(lamp.tech);
      const hp = lamp.headWorld[head];
      const side = (lamp.headNodes[head].userData.side as number) || 1;
      const throwVec = new THREE.Vector3(2.8 * (side === 0 ? 1 : side), 0, 0).applyAxisAngle(upAxis, lamp.rotation);
      const radiusW = lamp.tech === "incandescent" ? 13 : lamp.tech === "fluorescent" ? 18 : lamp.tech === "lps" ? 29 : 24;
      const radiusL = radiusW * 1.25 * Math.pow(spec.lumens / 12000, 0.16);
      pPos.set(hp.x + throwVec.x, 0.095, hp.z + throwVec.z);
      pQuat.setFromAxisAngle(upAxis, lamp.rotation);
      pScale.set(radiusW, 1, radiusL);
      pMat.compose(pPos, pQuat, pScale);
      this.poolMesh!.setMatrixAt(i, pMat);
      this.poolMesh!.setColorAt(i, this.tmpColor.setRGB(0, 0, 0));
    });
    this.poolMesh.instanceMatrix.needsUpdate = true;
    if (this.poolMesh.instanceColor) this.poolMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.poolMesh);

    // Wet-asphalt reflection streaks: one additive smear per head, stretched
    // from the light's ground contact toward the camera (matrices refresh in
    // updateLightPool; colours refresh with the lens colours below).
    const streakGeo = new THREE.PlaneGeometry(1, 1);
    streakGeo.rotateX(-Math.PI / 2);
    // Bright (source) end at local z = 0, faded tail runs toward +z (the camera).
    streakGeo.translate(0, 0, 0.5);
    this.streakMesh = new THREE.InstancedMesh(streakGeo, this.streakMat, total);
    this.streakMesh.count = this.headInstance.length;
    this.streakMesh.frustumCulled = false;
    this.headInstance.forEach((_, i) => {
      this.streakMesh!.setMatrixAt(i, ZERO_STREAK_MAT);
      this.streakMesh!.setColorAt(i, this.tmpColor.setRGB(0, 0, 0));
    });
    this.streakMesh.instanceMatrix.needsUpdate = true;
    if (this.streakMesh.instanceColor) this.streakMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.streakMesh);

    const glowGeo = new THREE.BufferGeometry();
    glowGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    glowGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    glowGeo.computeBoundingSphere();
    this.glowPoints = new THREE.Points(glowGeo, this.glowMaterial);
    this.glowPoints.frustumCulled = false;
    this.scene.add(this.glowPoints);
    this.lastAssign = -1;
    this.setSelectedLamp(this.selectedId);
    this.updateLampVisuals(true);
  }

  private clearDetailBulbs(): void {
    for (const d of this.detailBulbs.values()) {
      this.scene.remove(d.holder);
      d.rig.dispose();
    }
    this.detailBulbs.clear();
  }

  /** Keep live 3D bulb models mounted beneath the 4 nearest + selected streetlight heads. */
  private syncDetailBulbs(cameraPos: THREE.Vector3): void {
    const wanted = new Map<string, { lamp: Streetlight; head: number }>();
    if (this.selectedId) {
      const sel = this.lampById.get(this.selectedId);
      if (sel) {
        for (let h = 0; h < sel.heads.length; h++) wanted.set(`${sel.id}#${h}`, { lamp: sel, head: h });
      }
    }
    for (let i = 0; i < Math.min(4, POOL_SIZE); i++) {
      const a = this.assigned[i];
      if (!a) continue;
      if (a.lamp.headWorld[a.head].distanceToSquared(cameraPos) < 42 * 42) {
        wanted.set(`${a.lamp.id}#${a.head}`, a);
      }
    }
    for (const [key, item] of this.detailBulbs) {
      const w = wanted.get(key);
      if (!w || w.lamp.tech !== item.tech) {
        this.scene.remove(item.holder);
        item.rig.dispose();
        this.detailBulbs.delete(key);
      }
    }
    for (const [key, { lamp, head }] of wanted) {
      let entry = this.detailBulbs.get(key);
      if (!entry) {
        const holder = new THREE.Group();
        const pos = lamp.headWorld[head];
        holder.position.set(pos.x, pos.y - 0.14, pos.z);
        holder.quaternion.copy(lamp.headQuat[head]);
        const rig = createBulbModel(lamp.tech, { domain: "street", detail: "compact" });
        if (lamp.tech === "fluorescent") {
          rig.group.scale.setScalar(0.3);
        } else if (lamp.tech === "led") {
          rig.group.scale.setScalar(0.32);
          rig.group.rotation.x = Math.PI;
        } else {
          // Horizontal roadway socket orientation inside cobra-head lantern
          rig.group.scale.setScalar(0.24);
          rig.group.rotation.z = -Math.PI / 2;
        }
        holder.add(rig.group);
        // Dropped clear polycarbonate refractor bowl around the bulb
        const bowl = new THREE.Mesh(
          new THREE.SphereGeometry(0.28, 12, 8, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5),
          new THREE.MeshBasicMaterial({ color: 0xe6eff8, transparent: true, opacity: 0.16, depthWrite: false, toneMapped: false }),
        );
        bowl.scale.set(1.18, 0.55, 0.58);
        bowl.position.y = 0.04;
        holder.add(bowl);
        this.scene.add(holder);
        entry = { rig, holder, tech: lamp.tech };
        this.detailBulbs.set(key, entry);
      }
      entry.rig.update(lamp.heads[head], this.invExposure);
    }
  }

  setLampTransform(id: string, x: number, z: number, rotation: number): void {
    const lamp = this.lampById.get(id);
    if (!lamp) return;
    lamp.x = x;
    lamp.z = z;
    lamp.rotation = rotation;
    lamp.root.position.set(x, 0, z);
    lamp.root.rotation.y = rotation;
    this.rebuildLampVisuals();
  }

  private buildLightPool(): void {
    for (let i = 0; i < POOL_SIZE; i++) {
      const target = new THREE.Object3D();
      this.scene.add(target);
      const spot = new THREE.SpotLight(0xffffff, 0, 85, Math.PI / 2.7, 0.55, 2);
      spot.target = target;
      spot.castShadow = false;
      spot.visible = true; // constant light count: never toggle visibility
      this.scene.add(spot);
      this.pool.push(spot);
      this.poolTargets.push(target);
    }
  }

  removeStreetlight(id: string): void {
    const lamp = this.lampById.get(id);
    if (!lamp) return;
    this.lampGroup.remove(lamp.root);
    this.streetlights = this.streetlights.filter((l) => l.id !== id);
    this.lampById.delete(id);
    this.rebuildLampVisuals();
  }

  duplicateStreetlight(id: string): Streetlight | null {
    const lamp = this.lampById.get(id);
    if (!lamp) return null;
    const copy = this.createStreetlight(
      {
        id: `lamp-custom-${Date.now()}-${Math.floor(Math.random() * 1e5)}`,
        x: lamp.x + Math.cos(lamp.rotation) * 12,
        z: lamp.z + Math.sin(lamp.rotation) * 12,
        rotation: lamp.rotation,
        tech: lamp.tech,
        fixture: lamp.fixture,
        side: 1,
        group: lamp.group,
      },
      { ...lamp.schedule },
    );
    this.rebuildLampVisuals();
    return copy;
  }

  getLamp(id: string): Streetlight | undefined {
    return this.lampById.get(id);
  }

  private syncSchedule(lamp: Streetlight): void {
    if (lamp.scheduleRef === lamp.schedule) return;
    lamp.scheduleRef = lamp.schedule;
    const [onH, onM] = lamp.schedule.onTime.split(":").map(Number);
    const [offH, offM] = lamp.schedule.offTime.split(":").map(Number);
    lamp.onMinutes = (Number.isFinite(onH) ? onH : 18) * 60 + (Number.isFinite(onM) ? onM : 0);
    lamp.offMinutes = (Number.isFinite(offH) ? offH : 6) * 60 + (Number.isFinite(offM) ? offM : 0);
  }

  private isLampPowered(lamp: Streetlight, ambient: number, minutes: number): boolean {
    this.syncSchedule(lamp);
    const s = lamp.schedule;
    if (s.mode === "always") return true;
    if (s.mode === "manual") return s.manualOn;
    if (s.mode === "dusk_dawn") return ambient < 0.32;
    const on = lamp.onMinutes;
    const off = lamp.offMinutes;
    if (on === off) return false;
    if (on < off) return minutes >= on && minutes < off;
    return minutes >= on || minutes < off;
  }

  /** Advance lamp operating hours, warm-up and failure state. */
  updateLamps(
    dtSeconds: number,
    ambient: number,
    minutes: number,
    timeScale: number,
    ambientTempC = 14,
    stagger = false,
  ): void {
    const totalDt = dtSeconds * timeScale;
    if (totalDt <= 0) return;
    // Sub-step so schedules, warm-up and switching cycles remain consistent
    // even when simulating a day per second or fast-forwarding months.
    const steps = Math.min(240, Math.max(1, Math.ceil(totalDt / 60)));
    const sub = totalDt / steps;
    const minuteStep = sub / 60;
    const env = { ambientTempC };
    const n = this.streetlights.length;
    let start = 0;
    let end = n;
    if (stagger && n > 90) {
      // Low-end CPU relief: step lamps in thirds across frames. Each lamp
      // still receives the full dt on its turn, so aging stays exact.
      const slice = Math.ceil(n / 3);
      start = this.lampCursor;
      end = Math.min(n, start + slice);
      if (start >= n) {
        start = 0;
        end = Math.min(n, slice);
      }
      this.lampCursor = end >= n ? 0 : end;
    }
    const powers = this.powerCache.length >= steps ? this.powerCache : (this.powerCache = new Array<boolean>(steps));
    for (let i = start; i < end; i++) {
      const lamp = this.streetlights[i];
      // Schedule power is per lamp, not per head — compute once per substep.
      for (let s = 0; s < steps; s++) powers[s] = this.isLampPowered(lamp, ambient, minutes + s * minuteStep);
      for (let h = 0; h < lamp.heads.length; h++) {
        const unit = lamp.heads[h];
        for (let s = 0; s < steps; s++) {
          const res = stepLamp(unit, sub, powers[s], this.rng, env);
          if (res.justFailed) {
            this.failedQueue.push({ id: lamp.id, component: res.justFailed });
            break;
          }
        }
      }
    }
    this.updateLampVisuals(false);
  }

  private lampCursor = 0;
  private powerCache: boolean[] = [];

  /** Refresh lens, distant ground pool & glow colours using true spectral RGB. */
  private updateLampVisuals(force: boolean): void {
    if (!this.lensMesh || !this.glowPoints) return;
    const colorAttr = this.glowPoints.geometry.getAttribute("color") as THREE.BufferAttribute;
    let lensDirty = false;
    let glowDirty = false;
    let poolDirty = false;
    let streakDirty = false;
    for (let i = 0; i < this.headInstance.length; i++) {
      const { lamp, head, key } = this.headInstance[i];
      const unit = lamp.heads[head];
      const inSpotPool = this.assignedSet.has(key);
      // Pack output + spectral colour hash + pool flag so warm-up color sweeps trigger refresh too!
      const q = unit.failed
        ? 0
        : Math.round(unit.output * 20) +
          Math.round(unit.rgbR * 15) * 100 +
          Math.round(unit.rgbG * 15) * 2000 +
          Math.round(unit.rgbB * 15) * 40000 +
          (inSpotPool ? 1000000 : 0);
      if (!force && q === lamp.lastOutput[head]) continue;
      lamp.lastOutput[head] = q;
      const out = unit.failed ? 0 : Math.min(1.2, unit.output);
      const r = unit.rgbR;
      const g = unit.rgbG;
      const b = unit.rgbB;
      const lensGain = (0.02 + out * 2.6) * this.invExposure;
      this.lensMesh.setColorAt(i, this.tmpColor.setRGB(r * lensGain, g * lensGain, b * lensGain));
      // Glow PointsMaterial has toneMapped: false -> direct display-referred colour!
      colorAttr.setXYZ(i, r * out, g * out, b * out);
      if (this.poolMesh) {
        if (inSpotPool || out <= 0.02) {
          this.poolMesh.setColorAt(i, this.tmpColor.setRGB(0, 0, 0));
        } else {
          const spec = getStreetLampSpec(lamp.tech);
          const fluxScale = Math.min(1.15, Math.sqrt(spec.lumens / 12000));
          const pGain = out * fluxScale;
          this.poolMesh.setColorAt(i, this.tmpColor.setRGB(r * pGain, g * pGain, b * pGain));
        }
        poolDirty = true;
      }
      if (this.streakMesh) {
        const spec = getStreetLampSpec(lamp.tech);
        const sGain = out * Math.min(1.2, Math.sqrt(spec.lumens / 12000)) * 0.9;
        this.streakMesh.setColorAt(i, this.tmpColor.setRGB(r * sGain, g * sGain, b * sGain));
        streakDirty = true;
      }
      lensDirty = true;
      glowDirty = true;
    }
    if (lensDirty && this.lensMesh.instanceColor) this.lensMesh.instanceColor.needsUpdate = true;
    if (poolDirty && this.poolMesh?.instanceColor) this.poolMesh.instanceColor.needsUpdate = true;
    if (streakDirty && this.streakMesh?.instanceColor) this.streakMesh.instanceColor.needsUpdate = true;
    if (glowDirty) colorAttr.needsUpdate = true;
  }

  /** Fast-forward lamp aging by whole days while preserving schedule hours. */
  fastForwardLamps(seconds: number): void {
    const days = seconds / 86400;
    for (const lamp of this.streetlights) {
      this.syncSchedule(lamp);
      const s = lamp.schedule;
      let onHoursPerDay: number;
      if (s.mode === "always") onHoursPerDay = 24;
      else if (s.mode === "manual") onHoursPerDay = s.manualOn ? 24 : 0;
      else if (s.mode === "dusk_dawn") onHoursPerDay = 12;
      else {
        const on = lamp.onMinutes;
        const off = lamp.offMinutes;
        const duration = on === off ? 0 : on < off ? off - on : 1440 - (on - off);
        onHoursPerDay = duration / 60;
      }
      for (let h = 0; h < lamp.heads.length; h++) {
        const unit = lamp.heads[h];
        let remaining = days;
        while (remaining > 0.0001) {
          const frac = Math.min(1, remaining);
          const onH = onHoursPerDay * frac;
          const offH = 24 * frac - onH;
          if (onH > 0) {
            const res = stepLamp(unit, onH * 3600, true, this.rng);
            if (res.justFailed) this.failedQueue.push({ id: lamp.id, component: res.justFailed });
          }
          if (offH > 0) stepLamp(unit, offH * 3600, false, this.rng);
          remaining -= frac;
        }
      }
    }
    this.updateLampVisuals(false);
  }

  /** Assign the finite real-light pool to the nearest operating luminaires. */
  updateLightPool(cameraPos: THREE.Vector3, now: number): void {
    if (this.lastAssign < 0 || now - this.lastAssign > 0.25) {
      this.lastAssign = now;
      const candidates: { lamp: Streetlight; head: number; d: number }[] = [];
      for (const lamp of this.streetlights) {
        for (let h = 0; h < lamp.heads.length; h++) {
          const unit = lamp.heads[h];
          if (!unit.energized || unit.output < 0.02 || unit.failed) continue;
          const d = lamp.headWorld[h].distanceToSquared(cameraPos);
          if (d < 150 * 150) candidates.push({ lamp, head: h, d });
        }
      }
      candidates.sort((a, b) => a.d - b.d);
      this.assignedSet.clear();
      for (let i = 0; i < POOL_SIZE; i++) {
        if (i < candidates.length) {
          this.assigned[i] = { lamp: candidates[i].lamp, head: candidates[i].head };
          this.assignedSet.add(`${candidates[i].lamp.id}#${candidates[i].head}`);
        } else {
          this.assigned[i] = null;
        }
      }
      this.updateLampVisuals(false);
    }
    for (let i = 0; i < POOL_SIZE; i++) {
      const entry = this.assigned[i];
      const spot = this.pool[i];
      if (!entry) {
        spot.intensity = 0;
        continue;
      }
      const { lamp, head } = entry;
      const unit = lamp.heads[head];
      const spec = getStreetLampSpec(lamp.tech);
      const pos = lamp.headWorld[head];
      spot.position.copy(pos);
      const side = (lamp.headNodes[head].userData.side as number) || 1;
      this.tmp.set(0.35 * (side === 0 ? 1 : side), -1, 0).normalize().applyQuaternion(lamp.headQuat[head]);
      const target = this.poolTargets[i];
      target.position.copy(pos).addScaledVector(this.tmp, 12);
      target.updateMatrixWorld();
      const dist = pos.distanceTo(cameraPos);
      const fade = THREE.MathUtils.clamp((150 - dist) / 50, 0, 1);
      spot.intensity = spec.lumens * unit.output * 0.72 * 2.6 * LUX * fade;
      spot.color.setRGB(unit.rgbR, unit.rgbG, unit.rgbB);
      spot.distance = lamp.tech === "lps" ? 95 : lamp.tech === "incandescent" ? 42 : 74;
    }
    this.updateReflectionStreaks(cameraPos);
    this.syncDetailBulbs(cameraPos);
  }

  /**
   * Wet-road light reflections: stretch each luminaire's reflection from its
   * ground contact point toward the camera (the smear a lamp paints on a
   * rain-slick road), fading with distance.
   */
  private updateReflectionStreaks(cameraPos: THREE.Vector3): void {
    const mesh = this.streakMesh;
    if (!mesh) return;
    const active = this.wet && this.nightFactor > 0.04;
    mesh.visible = active;
    if (!active) return;
    for (let i = 0; i < this.headInstance.length; i++) {
      const { lamp, head } = this.headInstance[i];
      const hp = lamp.headWorld[head];
      const side = (lamp.headNodes[head].userData.side as number) || 1;
      const throwVec = new THREE.Vector3(2.8 * (side === 0 ? 1 : side), 0, 0).applyAxisAngle(UP, lamp.rotation);
      // Origin: where the light pool touches the road.
      STREAK_POS.set(hp.x + throwVec.x, 0.11, hp.z + throwVec.z);
      STREAK_DIR.set(cameraPos.x - STREAK_POS.x, 0, cameraPos.z - STREAK_POS.z);
      const dist = STREAK_DIR.length() || 1;
      STREAK_DIR.divideScalar(dist);
      const yaw = Math.atan2(STREAK_DIR.x, STREAK_DIR.z);
      const radiusW = lamp.tech === "incandescent" ? 13 : lamp.tech === "fluorescent" ? 18 : lamp.tech === "lps" ? 29 : 24;
      const length = THREE.MathUtils.clamp(dist * 0.72, 5, 38);
      const width = radiusW * 0.62;
      STREAK_QUAT.setFromAxisAngle(UP, yaw);
      STREAK_SCALE.set(width, 1, length);
      STREAK_MAT.compose(STREAK_POS, STREAK_QUAT, STREAK_SCALE);
      mesh.setMatrixAt(i, STREAK_MAT);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  /** Wet-weather response: lower roughness and darker albedo on paved areas. */
  setWet(wet: boolean): void {
    if (this.wet === wet) return;
    this.wet = wet;
    if (this.asphaltMat) {
      this.asphaltMat.color.setHex(wet ? 0x626872 : 0xa6aab2);
      this.asphaltMat.roughness = wet ? 0.34 : 0.94;
      this.asphaltMat.metalness = wet ? 0.28 : 0.02;
    }
    if (this.parkingMat) {
      this.parkingMat.color.setHex(wet ? 0x17191c : 0x2c2e31);
      this.parkingMat.roughness = wet ? 0.36 : 1;
    }
    if (this.shoulderMat) {
      (this.shoulderMat as THREE.MeshLambertMaterial).color.setHex(wet ? 0x3c3833 : 0x6b6156);
    }
  }

  /** Exposure changes alter how emissive surfaces map to the display. */
  setExposure(exposure: number): void {
    if (this.exposure > 0 && Math.abs(exposure - this.exposure) / this.exposure < 0.04) return;
    this.exposure = exposure;
    this.invExposure = 1 / exposure;
    this.updateLampVisuals(true);
  }

  updateEnvironmentLighting(nightFactor: number): void {
    this.nightFactor = nightFactor;
    const windowGain = nightFactor * 0.85 * this.invExposure;
    for (const m of this.windowMaterials) m.emissiveIntensity = windowGain;
    this.glowMaterial.opacity = 0.08 + nightFactor * 0.68;
    // Ground-pool decal visibility follows night contrast naturally (invisible in direct noon sun)
    this.poolMat.opacity = nightFactor * (this.wet ? 0.44 : 0.32);
    // Wet reflection streaks only exist on rain-slick roads after dusk.
    this.streakMat.opacity = (this.wet ? 1 : 0) * nightFactor * 0.62;
    void this.nightFactor;
  }

  /** Replace failed/degraded lamps. Returns true if something was replaced. */
  maintainLamp(lampId: string, headIndex: number, action: "lamp" | "electronics" | "assembly"): boolean {
    const lamp = this.lampById.get(lampId);
    if (!lamp) return false;
    if (action === "assembly") {
      for (const unit of lamp.heads) {
        const fresh = createLampUnit(unit.id, lamp.tech, (unit.seed + 0x68bc21eb) | 0, "street");
        Object.assign(unit, fresh);
      }
    } else {
      const unit = lamp.heads[headIndex];
      if (!unit) return false;
      if (action === "electronics") {
        unit.failed = null;
        unit.electronicsAt = 0;
        unit.seed = (unit.seed + 0x27d4eb2f) | 0;
      } else {
        const fresh = createLampUnit(unit.id, lamp.tech, (unit.seed + 0x68bc21eb) | 0, "street");
        fresh.installCount = unit.installCount + 1;
        Object.assign(unit, fresh);
      }
    }
    this.updateLampVisuals(true);
    return true;
  }

  setGroupSchedule(group: string, schedule: LampSchedule): void {
    for (const lamp of this.streetlights) {
      if (group === "*" || lamp.group === group) lamp.schedule = { ...schedule };
    }
  }

  groups(): string[] {
    return Array.from(new Set(this.streetlights.map((l) => l.group))).sort();
  }

  takeFailures(): { id: string; component: string }[] {
    const q = this.failedQueue;
    this.failedQueue = [];
    return q;
  }

  /** True when inside the paved Photometric Aiming Wall test apron. */
  isOnApron(x: number, z: number): boolean {
    const cx = this.aimWallPose.x;
    return Math.abs(x - cx) <= 16 && z <= 4 && z >= -52;
  }

  /** Height of the drivable surface (bridges only). */
  heightAt(x: number, z: number): number {
    let best = 0;
    for (const samples of this.bridgeSamples) {
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        const dx = s.x - x;
        const dz = s.z - z;
        if (dx * dx + dz * dz < s.half * s.half && s.y > best) best = s.y;
      }
    }
    return best;
  }

  pickGround(camera: THREE.Camera, ndc: THREE.Vector2): THREE.Vector3 | null {
    this.raycaster.setFromCamera(ndc, camera);
    const hit = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.groundPlane, hit) ? hit : null;
  }

  /** Analytic picking against poles and arms (merged geometry cannot be raycast per lamp). */
  pickLamp(camera: THREE.Camera, ndc: THREE.Vector2): Streetlight | null {
    this.raycaster.setFromCamera(ndc, camera);
    const ray = this.raycaster.ray;
    const v0 = new THREE.Vector3();
    const v1 = new THREE.Vector3();
    let best: Streetlight | null = null;
    let bestD = Infinity;
    for (const lamp of this.streetlights) {
      const dist = ray.origin.distanceTo(v0.set(lamp.x, lamp.poleHeight, lamp.z));
      const threshold = Math.max(0.55, dist * 0.014);
      v0.set(lamp.x, 0, lamp.z);
      v1.set(lamp.x, lamp.poleHeight + 0.2, lamp.z);
      let d = ray.distanceSqToSegment(v0, v1);
      for (const h of lamp.headWorld) {
        v0.set(lamp.x, lamp.poleHeight - 0.5, lamp.z);
        v1.copy(h);
        d = Math.min(d, ray.distanceSqToSegment(v0, v1));
      }
      if (d < threshold * threshold && d < bestD) {
        bestD = d;
        best = lamp;
      }
    }
    return best;
  }

  exportStreetlights(): SerializedStreetlight[] {
    return this.streetlights.map((l) => ({
      id: l.id,
      x: l.x,
      z: l.z,
      rotation: l.rotation,
      tech: l.tech,
      fixture: l.fixture,
      group: l.group,
      schedule: l.schedule,
      heads: l.heads,
    }));
  }

  importStreetlights(data: SerializedStreetlight[]): void {
    this.clearStreetlights();
    for (const d of data) {
      const light = this.createStreetlight(
        { id: d.id, x: d.x, z: d.z, rotation: d.rotation, tech: d.tech, fixture: d.fixture, side: 1, group: d.group },
        d.schedule,
      );
      for (let i = 0; i < light.heads.length && i < d.heads.length; i++) {
        light.heads[i] = normalizeLampUnit(d.heads[i], "street");
      }
    }
    this.rebuildLampVisuals();
  }

  clearStreetlights(): void {
    for (const lamp of [...this.streetlights]) {
      this.lampGroup.remove(lamp.root);
    }
    this.streetlights = [];
    this.lampById.clear();
    this.rebuildLampVisuals();
  }

  dispose(): void {
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry && !Object.values(GEO).includes(mesh.geometry as THREE.BufferGeometry)) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
    this.clearDetailBulbs();
    this.materials.forEach((m) => m.dispose());
    this.cookie?.dispose();
    this.poolDecalTex.dispose();
    this.asphaltMaps.map.dispose();
    this.asphaltMaps.roughnessMap.dispose();
    this.wallTex.dispose();
    this.poolMat.dispose();
    this.streakTex.dispose();
    this.streakMat.dispose();
    this.glowMaterial.dispose();
  }
}

function kelvinColor(cct: number): THREE.Color {
  return kelvinColorInto(cct, new THREE.Color());
}

function kelvinColorInto(cct: number, target: THREE.Color): THREE.Color {
  const k = cct / 100;
  let r: number, g: number, b: number;
  if (k <= 66) {
    r = 255;
    g = 99.47 * Math.log(k) - 161.12;
    b = k <= 19 ? 0 : 138.52 * Math.log(k - 10) - 305.04;
  } else {
    r = 329.7 * Math.pow(k - 60, -0.1332);
    g = 288.12 * Math.pow(k - 60, -0.0755);
    b = 255;
  }
  return target.setRGB(Math.min(1, r / 255), Math.min(1, g / 255), Math.min(1, b / 255));
}

let glowTexture: THREE.Texture | null = null;
function makeGlowTexture(): THREE.Texture {
  if (glowTexture) return glowTexture;
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.25, "rgba(255,255,255,0.55)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  glowTexture = new THREE.CanvasTexture(c);
  return glowTexture;
}

function hashId(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export { kelvinColor };