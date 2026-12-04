// Deterministic, connected procedural road networks.
import { mulberry32, randInt, randRange, pick, type Rng } from "./rng";
import type { StreetLampTech } from "./lamps";

export type RoadClass = "highway" | "arterial" | "local" | "residential" | "industrial";
export type Zone = "urban" | "residential" | "rural" | "industrial";
export type FixtureConfig = "single-long" | "single-short" | "twin-long" | "twin-short";

export interface Vec2 {
  x: number;
  z: number;
}

export interface RoadNode {
  id: number;
  x: number;
  z: number;
  roundabout: boolean;
  degree: number;
}

export interface RoadEdge {
  id: number;
  a: number;
  b: number;
  points: Vec2[];
  width: number;
  lanes: number;
  roadClass: RoadClass;
  sidewalk: boolean;
  bridge: boolean;
  tunnel: boolean;
  length: number;
  zone: Zone;
}

export interface BuildingLot {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  rot: number;
  seed: number;
  style: "house" | "apartment" | "office" | "warehouse" | "shop";
}

export interface PropItem {
  type: "tree" | "sign" | "parking" | "pole" | "barrier";
  x: number;
  z: number;
  rot: number;
  scale: number;
  seed: number;
}

export interface StreetlightPlan {
  id: string;
  x: number;
  z: number;
  rotation: number;
  tech: StreetLampTech;
  fixture: FixtureConfig;
  side: 1 | -1;
  group: string;
}

export type RoadPreset = "mixed" | "urban" | "suburban" | "rural" | "industrial" | "highway";

export interface RoadNetwork {
  seed: string;
  preset: RoadPreset;
  size: number;
  nodes: RoadNode[];
  edges: RoadEdge[];
  buildings: BuildingLot[];
  props: PropItem[];
  streetlights: StreetlightPlan[];
  spawn: { x: number; z: number; heading: number };
}

export const ROAD_PRESETS: Record<RoadPreset, { label: string; size: number; grid: number; spacing: number; density: number; lampSpacing: number; description: string }> = {
  mixed: { label: "Mixed metropolitan", size: 1500, grid: 6, spacing: 185, density: 0.75, lampSpacing: 44, description: "Connected urban core, residential districts and a peripheral expressway." },
  urban: { label: "Dense urban", size: 1200, grid: 7, spacing: 140, density: 1, lampSpacing: 32, description: "Tight grid, arterials, frequent junctions and roundabouts." },
  suburban: { label: "Suburban", size: 1400, grid: 6, spacing: 175, density: 0.6, lampSpacing: 48, description: "Curving residential streets, cul-de-sacs and local shops." },
  rural: { label: "Rural countryside", size: 1800, grid: 5, spacing: 260, density: 0.22, lampSpacing: 85, description: "Winding unlit country roads, sparse farms and long sight lines." },
  industrial: { label: "Industrial zone", size: 1300, grid: 6, spacing: 170, density: 0.85, lampSpacing: 40, description: "Wide industrial roads, warehouses and HPS/HPMV lighting." },
  highway: { label: "Highway corridor", size: 2000, grid: 5, spacing: 300, density: 0.3, lampSpacing: 55, description: "High-speed expressway with interchanges, bridges and service roads." },
};

function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function pointSegDist(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const l2 = dx * dx + dz * dz;
  if (l2 === 0) return dist(p, a);
  let t = ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.z - (a.z + t * dz));
}

export function edgeLength(points: Vec2[]): number {
  let l = 0;
  for (let i = 1; i < points.length; i++) l += dist(points[i - 1], points[i]);
  return l;
}

export function sampleEdge(edge: RoadEdge, t: number): { p: Vec2; tangent: Vec2 } {
  const target = t * edge.length;
  let acc = 0;
  for (let i = 1; i < edge.points.length; i++) {
    const a = edge.points[i - 1];
    const b = edge.points[i];
    const seg = dist(a, b);
    if (acc + seg >= target || i === edge.points.length - 1) {
      const f = seg === 0 ? 0 : (target - acc) / seg;
      const p = { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f };
      const tangent = { x: (b.x - a.x) / (seg || 1), z: (b.z - a.z) / (seg || 1) };
      return { p, tangent };
    }
    acc += seg;
  }
  const p = edge.points[edge.points.length - 1];
  return { p, tangent: { x: 1, z: 0 } };
}

interface BuildContext {
  rng: Rng;
  net: RoadNetwork;
  preset: (typeof ROAD_PRESETS)[RoadPreset];
}

function zoneAt(net: RoadNetwork, x: number, z: number, preset: RoadPreset): Zone {
  const d = Math.hypot(x, z) / (net.size * 0.5);
  if (preset === "industrial") return d < 0.75 ? "industrial" : "rural";
  if (preset === "rural") return "rural";
  if (preset === "urban") return d < 0.55 ? "urban" : "residential";
  if (preset === "highway") return d < 0.35 ? "industrial" : "rural";
  if (d < 0.32) return "urban";
  if (d < 0.72) return "residential";
  return "rural";
}

function lampTechFor(zone: Zone, preset: RoadPreset, rng: Rng): StreetLampTech {
  if (preset === "industrial" && zone !== "rural") return pick(rng, ["hps", "hps", "hpmv", "led"] as const);
  if (preset === "rural") return pick(rng, ["hps", "hps", "lps", "led"] as const);
  if (zone === "urban") return pick(rng, ["led", "led", "hps", "hpmv"] as const);
  if (zone === "residential") return pick(rng, ["led", "hps", "hpmv", "fluorescent"] as const);
  return pick(rng, ["hps", "lps", "hpmv", "led"] as const);
}

export function generateNetwork(seed: string, preset: RoadPreset = "mixed", density = 1): RoadNetwork {
  const cfg = { ...ROAD_PRESETS[preset], density: Math.min(1.5, ROAD_PRESETS[preset].density * density) };
  const rng = mulberry32(hashSeed(seed + ":" + preset));
  const net: RoadNetwork = {
    seed,
    preset,
    size: cfg.size,
    nodes: [],
    edges: [],
    buildings: [],
    props: [],
    streetlights: [],
    spawn: { x: 0, z: 0, heading: 0 },
  };
  const ctx: BuildContext = { rng, net, preset: cfg };
  buildGraph(ctx);
  buildRoads(ctx);
  buildEnvironment(ctx);
  return net;
}

function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function buildGraph(ctx: BuildContext): void {
  const { rng, net, preset } = ctx;
  const n = preset.grid;
  const half = ((n - 1) * preset.spacing) / 2;
  const nodeAt = new Map<string, number>();
  for (let gz = 0; gz < n; gz++) {
    for (let gx = 0; gx < n; gx++) {
      const id = net.nodes.length;
      const jitter = preset.spacing * 0.28;
      const x = -half + gx * preset.spacing + randRange(rng, -jitter, jitter);
      const z = -half + gz * preset.spacing + randRange(rng, -jitter, jitter);
      net.nodes.push({ id, x, z, roundabout: false, degree: 0 });
      nodeAt.set(`${gx},${gz}`, id);
    }
  }
  // Candidate neighbour edges, then a randomized spanning tree guarantees connectivity.
  const candidates: [number, number][] = [];
  for (let gz = 0; gz < n; gz++) {
    for (let gx = 0; gx < n; gx++) {
      const a = nodeAt.get(`${gx},${gz}`)!;
      if (gx + 1 < n) candidates.push([a, nodeAt.get(`${gx + 1},${gz}`)!]);
      if (gz + 1 < n) candidates.push([a, nodeAt.get(`${gx},${gz + 1}`)!]);
    }
  }
  // Shuffle
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  const parent = net.nodes.map((_, i) => i);
  const find = (a: number): number => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]];
      a = parent[a];
    }
    return a;
  };
  const union = (a: number, b: number): boolean => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return false;
    parent[ra] = rb;
    return true;
  };
  const chosen: [number, number][] = [];
  for (const [a, b] of candidates) {
    if (union(a, b)) chosen.push([a, b]);
  }
  // Add loops / alternative routes.
  for (const [a, b] of candidates) {
    if (chosen.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) continue;
    if (rng() < 0.28) chosen.push([a, b]);
  }
  // Expressway: a high-speed chain across the map (horizontal-ish).
  const highwayNodes: number[] = [];
  const row = Math.floor(n / 2);
  for (let gx = 0; gx < n; gx++) highwayNodes.push(nodeAt.get(`${gx},${row}`)!);
  for (let i = 1; i < highwayNodes.length; i++) {
    const a = highwayNodes[i - 1];
    const b = highwayNodes[i];
    const existing = chosen.findIndex(([x, y]) => (x === a && y === b) || (x === b && y === a));
    if (existing >= 0) chosen.splice(existing, 1);
    chosen.push([a, b]);
  }
  net.nodes.forEach((node) => (node.degree = 0));
  net.edges = chosen.map(([a, b], id) => {
    const na = net.nodes[a];
    const nb = net.nodes[b];
    na.degree++;
    nb.degree++;
    const isHighway = highwayNodes.includes(a) && highwayNodes.includes(b) && Math.abs(highwayNodes.indexOf(a) - highwayNodes.indexOf(b)) === 1;
    const mid = { x: (na.x + nb.x) / 2, z: (na.z + nb.z) / 2 };
    const zone = zoneAt(net, mid.x, mid.z, net.preset);
    let roadClass: RoadClass = isHighway ? "highway" : "local";
    if (!isHighway) {
      if (zone === "urban") roadClass = rng() < 0.5 ? "arterial" : "local";
      else if (zone === "industrial") roadClass = "industrial";
      else if (zone === "residential") roadClass = "residential";
      else roadClass = "local";
    }
    const curved = !isHighway && rng() < 0.7;
    const dx = nb.x - na.x;
    const dz = nb.z - na.z;
    const len = Math.hypot(dx, dz);
    const nx = -dz / (len || 1);
    const nz = dx / (len || 1);
    const bend = curved ? randRange(rng, -0.24, 0.24) * len : 0;
    const ctrl = { x: mid.x + nx * bend, z: mid.z + nz * bend };
    const points: Vec2[] = [];
    const steps = Math.max(4, Math.ceil(len / 24));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      points.push({
        x: u * u * na.x + 2 * u * t * ctrl.x + t * t * nb.x,
        z: u * u * na.z + 2 * u * t * ctrl.z + t * t * nb.z,
      });
    }
    const width = isHighway ? 15 : roadClass === "arterial" ? 11 : roadClass === "industrial" ? 10 : roadClass === "residential" ? 6.5 : 7.5;
    const lanes = isHighway ? 4 : roadClass === "arterial" ? 3 : 2;
    return {
      id,
      a,
      b,
      points,
      width,
      lanes,
      roadClass,
      sidewalk: !isHighway && roadClass !== "local",
      bridge: false,
      tunnel: false,
      length: edgeLength(points),
      zone,
    };
  });
  // Roundabouts at a few well-connected interior junctions.
  const roundaboutCandidates = net.nodes.filter((n) => n.degree >= 3 && n.id !== highwayNodes[0] && n.id !== highwayNodes[highwayNodes.length - 1]);
  for (const node of roundaboutCandidates) {
    if (rng() < 0.24) node.roundabout = true;
  }
  // Bridges on one expressway span; a tunnel on another.
  const hwEdges = net.edges.filter((e) => e.roadClass === "highway");
  if (hwEdges.length > 2) {
    hwEdges[1].bridge = true;
    hwEdges[hwEdges.length - 2].tunnel = true;
  }
  const spawnEdge = net.edges.find((e) => e.roadClass !== "highway") ?? net.edges[0];
  const s = sampleEdge(spawnEdge, 0.15);
  net.spawn = { x: s.p.x, z: s.p.z, heading: Math.atan2(s.tangent.x, s.tangent.z) };
}

function buildRoads(ctx: BuildContext): void {
  const { net } = ctx;
  // Node data only; rendering constructs merged asphalt ribbons.
  for (const edge of net.edges) {
    if (edge.roadClass === "highway") continue;
    const a = net.nodes[edge.a];
    const b = net.nodes[edge.b];
    if (a.roundabout || b.roundabout) {
      // Shorten the visual road at roundabout mouths slightly (handled in meshing).
    }
  }
}

function buildEnvironment(ctx: BuildContext): void {
  const { rng, net, preset } = ctx;
  const occupied: Vec2[] = [];
  const roadDistance = (p: Vec2): number => {
    let best = Infinity;
    for (const e of net.edges) {
      for (let i = 1; i < e.points.length; i++) {
        best = Math.min(best, pointSegDist(p, e.points[i - 1], e.points[i]) - e.width / 2);
      }
    }
    return best;
  };

  // Buildings along roads.
  for (const edge of net.edges) {
    if (edge.roadClass === "highway") continue;
    const spacing = edge.zone === "urban" ? 30 : edge.zone === "residential" ? 38 : edge.zone === "industrial" ? 55 : 95;
    const count = Math.max(1, Math.floor(edge.length / spacing));
    for (let i = 0; i < count; i++) {
      if (rng() > preset.density) continue;
      const t = (i + randRange(rng, 0.25, 0.75)) / count;
      const { p, tangent } = sampleEdge(edge, t);
      const side = rng() < 0.5 ? -1 : 1;
      const setback = edge.width / 2 + randRange(rng, 10, 22);
      const bx = p.x - tangent.z * side * setback;
      const bz = p.z + tangent.x * side * setback;
      const bp = { x: bx, z: bz };
      if (roadDistance(bp) < 8) continue;
      if (occupied.some((o) => Math.hypot(o.x - bx, o.z - bz) < 24)) continue;
      occupied.push(bp);
      const style: BuildingLot["style"] =
        edge.zone === "urban"
          ? pick(rng, ["apartment", "office", "shop"] as const)
          : edge.zone === "industrial"
            ? pick(rng, ["warehouse", "warehouse", "office"] as const)
            : edge.zone === "residential"
              ? pick(rng, ["house", "house", "shop"] as const)
              : "house";
      const w = style === "house" ? randRange(rng, 8, 13) : style === "warehouse" ? randRange(rng, 18, 32) : randRange(rng, 12, 22);
      const d = style === "house" ? randRange(rng, 8, 12) : randRange(rng, 12, 26);
      const h = style === "house" ? randRange(rng, 5, 8) : style === "warehouse" ? randRange(rng, 7, 12) : style === "office" ? randRange(rng, 14, 44) : randRange(rng, 9, 24);
      net.buildings.push({
        x: bx,
        z: bz,
        w,
        d,
        h,
        rot: Math.atan2(tangent.x, tangent.z) + (side < 0 ? Math.PI : 0),
        seed: randInt(rng, 1, 1 << 30),
        style,
      });
      if ((style === "shop" || style === "warehouse") && rng() < 0.6) {
        net.props.push({ type: "parking", x: bx - tangent.z * side * 12, z: bz + tangent.x * side * 12, rot: 0, scale: 1, seed: randInt(rng, 1, 1 << 30) });
      }
    }
  }

  // Trees and roadside objects.
  for (const edge of net.edges) {
    const count = Math.floor(edge.length / 38);
    for (let i = 0; i < count; i++) {
      const t = (i + rng()) / count;
      const { p, tangent } = sampleEdge(edge, t);
      const side = rng() < 0.5 ? -1 : 1;
      const off = edge.width / 2 + randRange(rng, 6, 24);
      const tx = p.x - tangent.z * side * off;
      const tz = p.z + tangent.x * side * off;
      const rd = roadDistance({ x: tx, z: tz });
      if (rd < 3) continue;
      if (rng() < (edge.zone === "rural" ? 0.95 : 0.5)) {
        net.props.push({ type: "tree", x: tx, z: tz, rot: rng() * Math.PI * 2, scale: randRange(rng, 0.75, 1.4), seed: randInt(rng, 1, 1 << 30) });
      }
      if (rng() < 0.12) {
        net.props.push({ type: "sign", x: p.x - tangent.z * side * (edge.width / 2 + 2), z: p.z + tangent.x * side * (edge.width / 2 + 2), rot: Math.atan2(tangent.x, tangent.z), scale: 1, seed: 0 });
      }
      if (rng() < 0.1) {
        net.props.push({ type: "barrier", x: p.x - tangent.z * side * (edge.width / 2 + 1.2), z: p.z + tangent.x * side * (edge.width / 2 + 1.2), rot: Math.atan2(tangent.x, tangent.z), scale: 1, seed: 0 });
      }
    }
  }

  // Utility poles along selected edges.
  for (const edge of net.edges) {
    if (edge.roadClass === "highway" || edge.zone === "urban") continue;
    const count = Math.floor(edge.length / 70);
    for (let i = 0; i <= count; i++) {
      const { p, tangent } = sampleEdge(edge, i / Math.max(1, count));
      net.props.push({
        type: "pole",
        x: p.x - tangent.z * (edge.width / 2 + 4),
        z: p.z + tangent.x * (edge.width / 2 + 4),
        rot: Math.atan2(tangent.x, tangent.z),
        scale: 1,
        seed: 0,
      });
    }
  }

  // Automatic streetlight placement with realistic spacing and mounting side.
  let lampId = 0;
  for (const edge of net.edges) {
    if (edge.roadClass === "highway" && edge.zone === "rural") continue;
    const spacing = edge.zone === "rural" ? preset.lampSpacing * 1.6 : preset.lampSpacing;
    const count = Math.max(1, Math.floor(edge.length / spacing));
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      const { p, tangent } = sampleEdge(edge, t);
      const side: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const off = edge.width / 2 + 1.4;
      net.streetlights.push({
        id: `lamp-${lampId++}`,
        x: p.x - tangent.z * side * off,
        z: p.z + tangent.x * side * off,
        // The outreach arm (local +x) must reach toward the carriageway.
        rotation: Math.atan2(tangent.x, tangent.z) + (side < 0 ? Math.PI : 0),
        tech: lampTechFor(edge.zone, net.preset, rng),
        fixture: pick(rng, ["single-long", "single-long", "single-short", "twin-long", "twin-short"] as const),
        side,
        group: `${edge.zone}-${edge.roadClass}`,
      });
    }
  }
}

/** Spatial hash for fast nearest-road queries while driving. */
export class RoadIndex {
  private cell = 48;
  private map = new Map<string, { a: Vec2; b: Vec2; cls: RoadClass }[]>();
  private net: RoadNetwork;
  constructor(net: RoadNetwork) {
    this.net = net;
    for (const e of net.edges) {
      for (let i = 1; i < e.points.length; i++) {
        const a = e.points[i - 1];
        const b = e.points[i];
        const minX = Math.floor(Math.min(a.x, b.x) / this.cell);
        const maxX = Math.floor(Math.max(a.x, b.x) / this.cell);
        const minZ = Math.floor(Math.min(a.z, b.z) / this.cell);
        const maxZ = Math.floor(Math.max(a.z, b.z) / this.cell);
        for (let cx = minX; cx <= maxX; cx++) {
          for (let cz = minZ; cz <= maxZ; cz++) {
            const key = `${cx},${cz}`;
            const arr = this.map.get(key) ?? [];
            arr.push({ a, b, cls: e.roadClass });
            this.map.set(key, arr);
          }
        }
      }
    }
  }
  private probe: Vec2 = { x: 0, z: 0 };
  private nearestOut = { distance: Infinity, roadClass: null as RoadClass | null };

  nearest(x: number, z: number): { distance: number; roadClass: RoadClass | null } {
    const cx = Math.floor(x / this.cell);
    const cz = Math.floor(z / this.cell);
    const probe = this.probe;
    probe.x = x;
    probe.z = z;
    const out = this.nearestOut;
    let best = Infinity;
    let cls: RoadClass | null = null;
    outer: for (let r = 0; r <= 2; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          const arr = this.map.get(`${cx + dx},${cz + dz}`);
          if (!arr) continue;
          for (let i = 0; i < arr.length; i++) {
            const seg = arr[i];
            const d = pointSegDist(probe, seg.a, seg.b);
            if (d < best) {
              best = d;
              cls = seg.cls;
            }
          }
        }
      }
      if (best < this.cell * (r + 1)) break outer;
    }
    out.distance = best;
    out.roadClass = cls;
    return out;
  }
  get network(): RoadNetwork {
    return this.net;
  }
}