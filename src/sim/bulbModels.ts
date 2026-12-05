// Procedural 3D light bulb models for all 9 real-world lamp technologies.
// Used inside vehicle headlamp housings, inside nearby/selected streetlight
// luminaires, and inside the interactive 3D Bulb Laboratory inspector.
import * as THREE from "three";
import { isEmitterAlive, type LampTech, type LampUnit } from "./lamps";

export interface BulbRig {
  group: THREE.Group;
  tech: LampTech;
  /** Update emitter glow, spectral colour, blackening, broken coils & dead dies. */
  update(unit: LampUnit, invExposure?: number, secondaryUnit?: LampUnit): void;
  /** Toggle semi-transparent wireframe / cutaway glass for inspecting internals. */
  setCutaway(enabled: boolean): void;
  dispose(): void;
}

function makeHelixCurve(radius: number, length: number, turns: number): THREE.CatmullRomCurve3 {
  const pts: THREE.Vector3[] = [];
  const segs = Math.max(24, turns * 10);
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const a = t * turns * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, (t - 0.5) * length, Math.sin(a) * radius));
  }
  return new THREE.CatmullRomCurve3(pts);
}

function makeCLoopCurve(radius: number): THREE.CatmullRomCurve3 {
  const pts: THREE.Vector3[] = [];
  const segs = 28;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const a = -Math.PI * 0.28 + t * Math.PI * 1.56;
    const ripple = Math.sin(t * Math.PI * 18) * 0.014;
    pts.push(new THREE.Vector3(Math.cos(a) * (radius + ripple), Math.sin(a) * (radius + ripple) * 0.85, ripple * 0.6));
  }
  return new THREE.CatmullRomCurve3(pts);
}

function makeScrewBase(group: THREE.Group, radius: number, height: number, brassColor = 0xc5a24a): void {
  const brass = new THREE.MeshStandardMaterial({ color: brassColor, metalness: 0.88, roughness: 0.28 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 0.92, height, 20), brass);
  body.position.y = height * 0.5;
  group.add(body);
  const rings = 5;
  for (let i = 0; i < rings; i++) {
    const t = (i + 0.5) / rings;
    const thread = new THREE.Mesh(new THREE.TorusGeometry(radius * (0.94 + t * 0.05), radius * 0.065, 6, 20), brass);
    thread.rotation.x = Math.PI / 2 + 0.07;
    thread.position.y = t * height * 0.88 + height * 0.06;
    group.add(thread);
  }
  // Black vitrite glass insulator cone + solder contact button
  const vitrite = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.86, radius * 0.36, height * 0.24, 16),
    new THREE.MeshStandardMaterial({ color: 0x111317, roughness: 0.25, metalness: 0.2 }),
  );
  vitrite.position.y = -height * 0.12;
  group.add(vitrite);
  const contact = new THREE.Mesh(
    new THREE.SphereGeometry(radius * 0.24, 12, 8),
    new THREE.MeshStandardMaterial({ color: 0xc8ccd0, metalness: 0.9, roughness: 0.2 }),
  );
  contact.scale.y = 0.45;
  contact.position.y = -height * 0.24;
  group.add(contact);
}

export function createBulbModel(
  tech: LampTech,
  options: { domain?: "vehicle" | "street"; detail?: "high" | "compact" } = {},
): BulbRig {
  const domain = options.domain ?? (tech === "halogen" || tech === "xenon" || tech === "laser" || tech === "matrix-led" ? "vehicle" : "street");
  const compact = options.detail === "compact";
  const group = new THREE.Group();
  const glassMats: { mat: THREE.MeshPhysicalMaterial | THREE.MeshStandardMaterial; baseOpacity: number; baseColor: THREE.Color }[] = [];
  const disposeList: { dispose(): void }[] = [];
  let cutaway = false;

  const trackGlass = (mat: THREE.MeshStandardMaterial, baseOpacity: number, hex: number) => {
    glassMats.push({ mat, baseOpacity, baseColor: new THREE.Color(hex) });
    return mat;
  };

  const applyCutaway = () => {
    for (const g of glassMats) {
      g.mat.wireframe = cutaway;
      g.mat.opacity = cutaway ? 0.28 : g.baseOpacity;
    }
  };

  let updateFn: (unit: LampUnit, inv: number, secondary?: LampUnit) => void = () => {};

  if (tech === "halogen") {
    // --- H4 P43t Dual-Filament Quartz Halogen ---
    const steel = new THREE.MeshStandardMaterial({ color: 0x9aa2ab, metalness: 0.88, roughness: 0.3 });
    const darkMetal = new THREE.MeshStandardMaterial({ color: 0x454b52, metalness: 0.78, roughness: 0.45 });
    const brass = new THREE.MeshStandardMaterial({ color: 0xd0a94c, metalness: 0.9, roughness: 0.25 });

    // 3-lug P43t flange disc
    const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.045, 24), steel);
    flange.position.y = -0.35;
    group.add(flange);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.3;
      const lug = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.04, 0.14), steel);
      lug.position.set(Math.cos(a) * 0.49, -0.35, Math.sin(a) * 0.49);
      lug.rotation.y = -a;
      group.add(lug);
    }
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.34, 0.28, 20), steel);
    collar.position.y = -0.49;
    group.add(collar);
    // 3 brass spade prongs (Ground, Low, High)
    const prongPos = [
      [-0.14, -0.74, 0, 0],
      [0.14, -0.74, 0, 0],
      [0, -0.74, 0.12, Math.PI / 2],
    ];
    for (const [px, py, pz, ry] of prongPos) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.24, 0.1), brass);
      p.position.set(px, py, pz);
      p.rotation.y = ry;
      group.add(p);
    }
    // Neck crimp & glass pinch
    const crimp = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.29, 0.16, 18), steel);
    crimp.position.y = -0.25;
    group.add(crimp);

    // Molybdenum internal lead wires
    for (const [lx, lz, h] of [
      [-0.07, 0.04, 0.86],
      [0.07, 0.04, 0.56],
      [0, -0.06, 0.96],
    ]) {
      const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, h, 6), darkMetal);
      wire.position.set(lx, -0.18 + h * 0.5, lz);
      group.add(wire);
    }

    // Internal low-beam glare cutoff cup (iconic H4 feature!)
    const cupGeo = new THREE.CylinderGeometry(0.095, 0.085, 0.28, 12, 1, true, -Math.PI * 0.55, Math.PI * 1.1);
    const cup = new THREE.Mesh(cupGeo, new THREE.MeshStandardMaterial({ color: 0x626970, metalness: 0.85, roughness: 0.35, side: THREE.DoubleSide }));
    cup.position.set(0, 0.48, -0.02);
    group.add(cup);

    // Primary coil (low beam — sits inside glare cup)
    const lowMat = new THREE.MeshStandardMaterial({ color: 0x3b3f44, emissive: 0xffb866, emissiveIntensity: 0, roughness: 0.4, metalness: 0.7 });
    const highMat = new THREE.MeshStandardMaterial({ color: 0x3b3f44, emissive: 0xffc278, emissiveIntensity: 0, roughness: 0.4, metalness: 0.7 });
    const lowCoil = new THREE.Mesh(
      compact ? new THREE.CylinderGeometry(0.032, 0.032, 0.21, 8) : new THREE.TubeGeometry(makeHelixCurve(0.028, 0.21, 7), 44, 0.011, 6, false),
      lowMat,
    );
    lowCoil.position.set(0, 0.49, 0.02);
    group.add(lowCoil);

    // Secondary coil (high beam — below glare cup)
    const highCoil = new THREE.Mesh(
      compact ? new THREE.CylinderGeometry(0.032, 0.032, 0.2, 8) : new THREE.TubeGeometry(makeHelixCurve(0.028, 0.2, 7), 40, 0.011, 6, false),
      highMat,
    );
    highCoil.position.set(0, 0.18, 0);
    group.add(highCoil);

    // Quartz tubular glass capsule + dome + silver anti-glare tip
    const quartzMat = trackGlass(
      new THREE.MeshStandardMaterial({
        color: 0xe6f0fa,
        transparent: true,
        opacity: 0.24,
        roughness: 0.06,
        metalness: 0.12,
        depthWrite: false,
      }),
      0.24,
      0xe6f0fa,
    );
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 1.0, 20, 1, true), quartzMat);
    tube.position.y = 0.32;
    group.add(tube);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.21, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), quartzMat);
    dome.position.y = 0.82;
    group.add(dome);
    // Silver anti-glare painted cap tip
    const capTip = new THREE.Mesh(
      new THREE.SphereGeometry(0.215, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.36),
      new THREE.MeshStandardMaterial({ color: 0x3b4047, metalness: 0.72, roughness: 0.36 }),
    );
    capTip.position.y = 0.822;
    group.add(capTip);

    // Subtle filament smoke deposit band (darkens with aging/burnout)
    const smokeMat = new THREE.MeshBasicMaterial({ color: 0x1a1512, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
    const smoke = new THREE.Mesh(new THREE.CylinderGeometry(0.205, 0.205, 0.42, 16, 1, true), smokeMat);
    smoke.position.y = 0.62;
    group.add(smoke);

    updateFn = (unit, inv, secondary) => {
      const hi = secondary;
      const o1 = unit.output;
      lowMat.emissive.setRGB(unit.rgbR, unit.rgbG, unit.rgbB);
      lowMat.emissiveIntensity = o1 * 8.5 * inv;
      // Visually sag/break filament coil when burned out!
      const broken1 = unit.failed === "filament";
      lowCoil.rotation.z = broken1 ? 0.32 : 0;
      lowCoil.scale.y = broken1 ? 0.62 : 1;

      if (hi) {
        highMat.emissive.setRGB(hi.rgbR, hi.rgbG, hi.rgbB);
        highMat.emissiveIntensity = hi.output * 8.5 * inv;
        const broken2 = hi.failed === "filament";
        highCoil.rotation.z = broken2 ? -0.35 : 0;
        highCoil.scale.y = broken2 ? 0.6 : 1;
      } else {
        // Standalone inspector: gently light lower coil only if high-beam id
        const isHigh = unit.id.includes("high");
        highMat.emissive.setRGB(unit.rgbR, unit.rgbG, unit.rgbB);
        highMat.emissiveIntensity = isHigh ? o1 * 8.5 * inv : 0;
        lowMat.emissiveIntensity = isHigh ? 0 : o1 * 8.5 * inv;
      }
      const blk = Math.max(unit.blackening, hi?.blackening ?? 0);
      smokeMat.opacity = cutaway ? 0 : blk * 0.55;
      quartzMat.emissive.setRGB(unit.rgbR, unit.rgbG, unit.rgbB);
      quartzMat.emissiveIntensity = o1 * 0.28 * inv;
    };
  } else if (tech === "xenon") {
    // --- D2S P32d-2 Xenon HID Arc Discharge ---
    const pps = new THREE.MeshStandardMaterial({ color: 0x22262c, roughness: 0.62, metalness: 0.15 });
    const collar = new THREE.MeshStandardMaterial({ color: 0xaab2ba, metalness: 0.88, roughness: 0.25 });
    const ceramic = new THREE.MeshStandardMaterial({ color: 0xd8c9b8, roughness: 0.52 });

    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.38, 0.42, 22), pps);
    base.position.y = -0.5;
    group.add(base);
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.07, 24), collar);
    ring.position.y = -0.32;
    group.add(ring);
    // 4 metal spring retention claws
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const claw = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.24, 0.04), collar);
      claw.position.set(Math.cos(a) * 0.2, -0.18, Math.sin(a) * 0.2);
      claw.rotation.y = -a;
      group.add(claw);
    }

    // External ceramic-sleeved HV return wire (signature HID silhouette!)
    const sleeveCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.24, -0.3, 0),
      new THREE.Vector3(0.26, 0.35, 0),
      new THREE.Vector3(0.24, 0.86, 0),
      new THREE.Vector3(0.04, 0.96, 0),
    ]);
    const sleeve = new THREE.Mesh(new THREE.TubeGeometry(sleeveCurve, 22, 0.036, 8, false), ceramic);
    group.add(sleeve);

    // Outer UV-cut quartz jacket
    const outerMat = trackGlass(
      new THREE.MeshStandardMaterial({ color: 0xdfeeff, transparent: true, opacity: 0.22, roughness: 0.05, metalness: 0.15, depthWrite: false }),
      0.22,
      0xdfeeff,
    );
    const outerTube = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 1.12, 18), outerMat);
    outerTube.position.y = 0.36;
    group.add(outerTube);

    // Blown spherical inner quartz arc chamber (clouds with age!)
    const chamberMat = trackGlass(
      new THREE.MeshStandardMaterial({ color: 0xdce8f8, transparent: true, opacity: 0.34, roughness: 0.12, depthWrite: false }),
      0.34,
      0xdce8f8,
    );
    const chamber = new THREE.Mesh(new THREE.SphereGeometry(0.125, 16, 12), chamberMat);
    chamber.scale.set(0.88, 1.28, 0.88);
    chamber.position.y = 0.36;
    group.add(chamber);

    // Opposed tungsten electrodes
    const elecMat = new THREE.MeshStandardMaterial({ color: 0x4b525c, metalness: 0.9, roughness: 0.3 });
    const eBot = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.022, 0.42, 8), elecMat);
    eBot.position.y = 0.07;
    group.add(eBot);
    const eTop = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.016, 0.42, 8), elecMat);
    eTop.position.y = 0.65;
    group.add(eTop);

    // Bowed plasma arc core (real HID arcs curve slightly upward via convection!)
    const arcCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.27, 0),
      new THREE.Vector3(-0.022, 0.36, 0),
      new THREE.Vector3(0, 0.45, 0),
    ]);
    const arcMat = new THREE.MeshBasicMaterial({ color: 0xd8ecff });
    const arcMesh = new THREE.Mesh(new THREE.TubeGeometry(arcCurve, 12, 0.024, 8, false), arcMat);
    group.add(arcMesh);

    // Inner metal-halide salt halo
    const haloMat = new THREE.MeshBasicMaterial({ color: 0x99ccff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const halo = new THREE.Mesh(new THREE.SphereGeometry(0.105, 14, 10), haloMat);
    halo.position.y = 0.36;
    group.add(halo);

    updateFn = (unit, inv) => {
      const o = unit.output;
      const lit = o > 0.01;
      arcMesh.visible = lit;
      const boost = (0.6 + Math.min(1.6, o) * 3.5) * inv;
      arcMat.color.setRGB(unit.rgbR * boost, unit.rgbG * boost, unit.rgbB * boost);
      const rScale = unit.phase === "igniting" ? 1.7 : 0.7 + Math.min(1, o) * 0.55;
      arcMesh.scale.set(rScale, 1, rScale);
      haloMat.color.setRGB(unit.rgbR, unit.rgbG, unit.rgbB);
      haloMat.opacity = Math.min(0.68, o * 0.48);
      // Aged arc tube devitrifies into milky amber-white cloudiness
      chamberMat.opacity = cutaway ? 0.2 : 0.3 + unit.blackening * 0.48;
      chamberMat.roughness = 0.1 + unit.blackening * 0.65;
      chamberMat.emissive.setRGB(unit.rgbR, unit.rgbG, unit.rgbB);
      chamberMat.emissiveIntensity = o * 0.8 * inv;
    };
  } else if (tech === "led" || tech === "matrix-led") {
    // --- Multi-Chip SMD LED Module (6-die auto vs 12-die roadway array) ---
    const isMatrix = tech === "matrix-led";
    const isStreet = domain === "street";
    const alu = new THREE.MeshStandardMaterial({ color: 0x626b74, metalness: 0.84, roughness: 0.32 });
    const darkAlu = new THREE.MeshStandardMaterial({ color: 0x252b33, metalness: 0.78, roughness: 0.42 });
    const copper = new THREE.MeshStandardMaterial({ color: 0xc27042, metalness: 0.88, roughness: 0.28 });
    const pcb = new THREE.MeshStandardMaterial({ color: 0x0f3b2e, roughness: 0.55 });
    const dieMats: THREE.MeshStandardMaterial[] = [];
    const pixelMats: { mat: THREE.MeshStandardMaterial; index: number }[] = [];

    if (isStreet) {
      // Roadway flat 12-die aluminum tray module (4 x 3 SMD 5050 array)
      const plate = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.12, 0.85), alu);
      plate.position.y = -0.08;
      group.add(plate);
      for (let i = -4; i <= 4; i++) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.24, 0.82), darkAlu);
        fin.position.set(i * 0.12, -0.24, 0);
        group.add(fin);
      }
      const board = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.03, 0.68), new THREE.MeshStandardMaterial({ color: 0xe6e8eb, roughness: 0.45 }));
      board.position.y = 0;
      group.add(board);
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 4; c++) {
          const mat = new THREE.MeshStandardMaterial({ color: 0xf4c430, emissive: 0xfff3d6, emissiveIntensity: 0, roughness: 0.25 });
          const die = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.035, 0.14), mat);
          die.position.set((c - 1.5) * 0.22, 0.03, (r - 1) * 0.2);
          group.add(die);
          dieMats.push(mat);
        }
      }
      const opticMat = trackGlass(
        new THREE.MeshStandardMaterial({ color: 0xeef6ff, transparent: true, opacity: 0.24, roughness: 0.08, depthWrite: false }),
        0.24,
        0xeef6ff,
      );
      const lensSheet = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.07, 0.72), opticMat);
      lensSheet.position.y = 0.08;
      group.add(lensSheet);
      group.rotation.x = 0.55;
    } else {
      // Automotive H11 / Matrix finned heatsink bulb with 6 SMD yellow phosphor dies (3 per side)
      const sinkCore = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.3, 0.56, 18), darkAlu);
      sinkCore.position.y = -0.5;
      group.add(sinkCore);
      for (let i = 0; i < 6; i++) {
        const fin = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.032, 22), alu);
        fin.position.y = -0.72 + i * 0.09;
        group.add(fin);
      }
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.07, 20), new THREE.MeshStandardMaterial({ color: 0xc22b2b, roughness: 0.55 }));
      collar.position.y = -0.18;
      group.add(collar);
      const stem = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.88, 0.24), copper);
      stem.position.y = 0.3;
      group.add(stem);
      const tip = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.09, 0.25), darkAlu);
      tip.position.y = 0.76;
      group.add(tip);
      // 3 independent SMD emitter dies on each broad face (+x and -x) = 6 dies total!
      for (const side of [1, -1]) {
        const strip = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.54, 0.17), pcb);
        strip.position.set(side * 0.06, 0.35, 0);
        group.add(strip);
        for (let i = 0; i < 3; i++) {
          const mat = new THREE.MeshStandardMaterial({ color: 0xf6c428, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.22 });
          const die = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.11, 0.11), mat);
          die.position.set(side * 0.072, 0.18 + i * 0.16, 0);
          group.add(die);
          dieMats.push(mat);
        }
      }
      // Matrix variant: an addressable pixel grid over the emitter face.
      // Per-pixel dimming (via group.userData.matrixRelief) carves glare
      // relief holes out of the beam.
      if (isMatrix) {
        for (let row = 0; row < 3; row++) {
          for (let col = 0; col < 8; col++) {
            const mat = new THREE.MeshStandardMaterial({
              color: 0xd8e6ff,
              emissive: 0xeaf2ff,
              emissiveIntensity: 0,
              roughness: 0.2,
            });
            const pixel = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.052, 0.052), mat);
            pixel.position.set(0.088, 0.1 + row * 0.16, -0.2 + col * 0.058);
            group.add(pixel);
            pixelMats.push({ mat, index: row * 8 + col });
          }
        }
      }
    }

    updateFn = (unit, inv) => {
      const o = unit.output;
      for (let i = 0; i < dieMats.length; i++) {
        const alive = isEmitterAlive(unit, i);
        const m = dieMats[i];
        if (!alive) {
          // Dead LED die visually chars brownish-black!
          m.color.setHex(0x2b2218);
          m.emissiveIntensity = 0;
        } else {
          m.color.setHex(0xf5c428);
          m.emissive.setRGB(unit.rgbR, unit.rgbG, unit.rgbB);
          // Scale up brightness when alive so remaining dies stay realistic luminance
          const dieBoost = unit.totalEmitters / Math.max(1, unit.activeEmitters);
          m.emissiveIntensity = o * dieBoost * 6.0 * inv;
        }
      }
      // Matrix pixels follow the glare-relief mask when present.
      if (pixelMats.length) {
        const mask = (group.userData.matrixRelief as number[] | undefined) ?? [];
        const dieBoost2 = unit.totalEmitters / Math.max(1, unit.activeEmitters);
        for (const p of pixelMats) {
          const relief = mask[p.index] ?? 1;
          p.mat.emissiveIntensity = o * dieBoost2 * 5.2 * inv * relief;
        }
      }
    };
  } else if (tech === "laser") {
    // --- Remote-Phosphor Blue Laser Headlight Module ---
    const chassis = new THREE.MeshStandardMaterial({ color: 0x1d232b, metalness: 0.82, roughness: 0.34 });
    const copper = new THREE.MeshStandardMaterial({ color: 0xc97343, metalness: 0.9, roughness: 0.25 });
    const blueAnod = new THREE.MeshStandardMaterial({ color: 0x1d6fe2, metalness: 0.82, roughness: 0.28 });

    // Sealed optical base plate & cooling fins
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.18, 0.72), chassis);
    base.position.y = -0.32;
    group.add(base);
    for (let i = -3; i <= 3; i++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.22, 0.68), copper);
      fin.position.set(i * 0.14, -0.5, 0);
      group.add(fin);
    }
    // Signature BMW/Audi blue anodized laser safety accent bezel
    const accent = new THREE.Mesh(new THREE.BoxGeometry(1.07, 0.04, 0.74), blueAnod);
    accent.position.y = -0.22;
    group.add(accent);

    // 3 × 450 nm TO-9 blue GaN laser diode cans firing inward at remote phosphor!
    const beamMats: THREE.MeshBasicMaterial[] = [];
    const diodeGlowMats: THREE.MeshBasicMaterial[] = [];
    const targetPt = new THREE.Vector3(0.28, 0.18, 0);
    for (let i = 0; i < 3; i++) {
      const zOff = (i - 1) * 0.21;
      const can = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.16, 14), copper);
      can.rotation.z = Math.PI / 2;
      can.position.set(-0.36, 0.08 + (i === 1 ? 0.08 : 0), zOff);
      group.add(can);
      const lensRing = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.012, 6, 14), blueAnod);
      lensRing.rotation.y = Math.PI / 2;
      lensRing.position.set(-0.27, can.position.y, zOff);
      group.add(lensRing);

      const dMat = new THREE.MeshBasicMaterial({ color: 0x1a56ff, toneMapped: false });
      const win = new THREE.Mesh(new THREE.CircleGeometry(0.042, 12), dMat);
      win.rotation.y = Math.PI / 2;
      win.position.set(-0.275, can.position.y, zOff);
      group.add(win);
      diodeGlowMats.push(dMat);

      // Visible 450 nm pump laser beam converging onto phosphor wafer
      const startPt = new THREE.Vector3(-0.27, can.position.y, zOff);
      const bCurve = new THREE.LineCurve3(startPt, targetPt);
      const bMat = new THREE.MeshBasicMaterial({
        color: 0x2674ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const beam = new THREE.Mesh(new THREE.TubeGeometry(bCurve, 2, 0.012, 6, false), bMat);
      group.add(beam);
      beamMats.push(bMat);
    }

    // Copper mounting pillar holding angled remote Ce:YAG yellow phosphor wafer
    const mount = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.56, 0.34), copper);
    mount.position.set(0.36, 0.04, 0);
    group.add(mount);
    const phosphorMat = new THREE.MeshStandardMaterial({ color: 0xf2cb1d, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.25 });
    const wafer = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.22, 0.22), phosphorMat);
    wafer.position.copy(targetPt);
    wafer.rotation.z = 0.22;
    group.add(wafer);

    // Clear protective optical enclosure hood
    const hoodMat = trackGlass(
      new THREE.MeshStandardMaterial({ color: 0xcde4ff, transparent: true, opacity: 0.16, roughness: 0.06, depthWrite: false }),
      0.16,
      0xcde4ff,
    );
    const hood = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.62, 0.66), hoodMat);
    hood.position.y = 0.09;
    group.add(hood);

    updateFn = (unit, inv) => {
      const o = unit.output;
      for (let i = 0; i < 3; i++) {
        const alive = isEmitterAlive(unit, i) && unit.energized && !unit.failed;
        beamMats[i].opacity = alive ? Math.min(0.9, 0.35 + o * 0.55) : 0;
        diodeGlowMats[i].color.setHex(alive ? 0x4ca2ff : 0x0b1526);
      }
      // Phosphor browning at high hours
      phosphorMat.color.setHex(unit.failed === "phosphor" ? 0x3b2a14 : unit.blackening > 0.25 ? 0xb58f1a : 0xf2cb1d);
      phosphorMat.emissive.setRGB(unit.rgbR, unit.rgbG, unit.rgbB);
      phosphorMat.emissiveIntensity = o * 9.5 * inv;
    };
  } else if (tech === "hps") {
    // --- SON-T 150W Tubular High-Pressure Sodium ---
    makeScrewBase(group, 0.26, 0.44, 0xb8b8be);
    group.children.forEach((c) => (c.position.y -= 0.82));

    const wireMat = new THREE.MeshStandardMaterial({ color: 0x8e959c, metalness: 0.88, roughness: 0.32 });
    // Twin internal frame support rods
    const rodL = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 1.32, 6), wireMat);
    rodL.position.set(-0.19, 0.25, 0);
    group.add(rodL);
    const rodR = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.32, 6), wireMat);
    rodR.position.set(0.14, -0.22, 0);
    group.add(rodR);
    // Top dimple spring ring & barium getter disc
    const springRing = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.012, 6, 18), wireMat);
    springRing.rotation.x = Math.PI / 2;
    springRing.position.y = 0.88;
    group.add(springRing);
    const getter = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.015, 12), wireMat);
    getter.rotation.z = Math.PI / 2;
    getter.position.set(-0.19, 0.72, 0);
    group.add(getter);

    // Central translucent PCA ceramic arc tube (iconic slender milk-white cylinder!)
    const arcMat = new THREE.MeshStandardMaterial({
      color: 0xeae4dc,
      emissive: 0xff9b36,
      emissiveIntensity: 0,
      roughness: 0.38,
    });
    const pca = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.92, 16), arcMat);
    pca.position.y = 0.28;
    group.add(pca);
    // Niobium metallic end-seals on the ceramic arc tube
    const niobium = new THREE.MeshStandardMaterial({ color: 0x5c626a, metalness: 0.9, roughness: 0.3 });
    for (const ey of [-0.2, 0.76]) {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.1, 12), niobium);
      cap.position.y = ey;
      group.add(cap);
    }

    // Clear tubular borosilicate outer jacket
    const glassMat = trackGlass(
      new THREE.MeshStandardMaterial({ color: 0xedf4fa, transparent: true, opacity: 0.2, roughness: 0.06, metalness: 0.12, depthWrite: false }),
      0.2,
      0xedf4fa,
    );
    const jacket = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 1.38, 22, 1, true), glassMat);
    jacket.position.y = 0.28;
    group.add(jacket);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.28, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), glassMat);
    dome.position.y = 0.97;
    group.add(dome);

    const blackMat = new THREE.MeshBasicMaterial({ color: 0x261d17, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
    const blackBand = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.072, 0.22, 12), blackMat);
    blackBand.position.y = 0.62;
    group.add(blackBand);

    updateFn = (unit, inv) => {
      const o = unit.output;
      arcMat.emissive.setRGB(unit.rgbR, unit.rgbG, unit.rgbB);
      arcMat.emissiveIntensity = o * 7.2 * inv;
      glassMat.emissive.setRGB(unit.rgbR, unit.rgbG, unit.rgbB);
      glassMat.emissiveIntensity = o * 0.22 * inv;
      blackMat.opacity = unit.blackening * 0.65;
    };
  } else if (tech === "lps") {
    // --- SOX 90W Low-Pressure Sodium Folded U-Tube ---
    const brass = new THREE.MeshStandardMaterial({ color: 0xc5a24a, metalness: 0.88, roughness: 0.28 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.34, 18), brass);
    base.position.y = -0.82;
    group.add(base);
    // BY22d bayonet pins
    for (const sx of [-1, 1]) {
      const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.1, 8), brass);
      pin.rotation.z = Math.PI / 2;
      pin.position.set(sx * 0.26, -0.85, 0);
      group.add(pin);
    }

    // Iconic folded U-tube discharge glass!
    const uPts: THREE.Vector3[] = [
      new THREE.Vector3(-0.11, -0.58, 0),
      new THREE.Vector3(-0.11, 0.72, 0),
      new THREE.Vector3(-0.08, 0.88, 0),
      new THREE.Vector3(0, 0.94, 0),
      new THREE.Vector3(0.08, 0.88, 0),
      new THREE.Vector3(0.11, 0.72, 0),
      new THREE.Vector3(0.11, -0.58, 0),
    ];
    const uCurve = new THREE.CatmullRomCurve3(uPts);
    const uMat = new THREE.MeshStandardMaterial({
      color: 0xf4ede4,
      emissive: 0xff3b30,
      emissiveIntensity: 0,
      roughness: 0.25,
    });
    const uTube = new THREE.Mesh(new THREE.TubeGeometry(uCurve, compact ? 22 : 40, 0.072, 12, false), uMat);
    group.add(uTube);

    // Metallic sodium droplet beads condensed in tube dimples
    const sodiumMat = new THREE.MeshStandardMaterial({ color: 0xcfd6de, metalness: 0.95, roughness: 0.15 });
    const droplets: THREE.Mesh[] = [];
    for (const side of [-1, 1]) {
      for (let i = 0; i < 4; i++) {
        const bead = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 6), sodiumMat);
        bead.position.set(side * 0.165, -0.25 + i * 0.28, 0);
        group.add(bead);
        droplets.push(bead);
      }
    }

    // Outer vacuum glass jacket with faint iridescent indium-oxide IR tint
    const jacketMat = trackGlass(
      new THREE.MeshStandardMaterial({ color: 0xe6f2e2, transparent: true, opacity: 0.22, roughness: 0.07, metalness: 0.2, depthWrite: false }),
      0.22,
      0xe6f2e2,
    );
    const jacket = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 1.62, 22, 1, true), jacketMat);
    jacket.position.y = 0.16;
    group.add(jacket);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.28, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), jacketMat);
    dome.position.y = 0.97;
    group.add(dome);

    updateFn = (unit, inv) => {
      const o = unit.output;
      uMat.emissive.setRGB(unit.rgbR, unit.rgbG, unit.rgbB);
      uMat.emissiveIntensity = o * 6.8 * inv;
      jacketMat.emissive.setRGB(unit.rgbR, unit.rgbG, unit.rgbB);
      jacketMat.emissiveIntensity = o * 0.25 * inv;
      // Solid sodium beads shrink slightly as they vaporize into the discharge!
      const s = 1 - unit.warm * 0.45;
      for (const b of droplets) b.scale.setScalar(s);
    };
  } else if (tech === "hpmv") {
    // --- HQL / MBF 125W Phosphor-Coated Ellipsoid Mercury Vapor ---
    makeScrewBase(group, 0.24, 0.4, 0xc9a84d);
    group.children.forEach((c) => (c.position.y -= 0.78));

    // Inner fused-quartz mercury arc tube (clearly visible in cutaway mode & glows through shell!)
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x7b838c, metalness: 0.85, roughness: 0.35 });
    const frame = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.014, 6, 20), frameMat);
    frame.scale.set(0.85, 1.55, 1);
    frame.position.y = 0.18;
    group.add(frame);

    const innerMat = new THREE.MeshStandardMaterial({ color: 0xdff7f5, emissive: 0x55ffe8, emissiveIntensity: 0, roughness: 0.15 });
    const arcTube = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.32, 8, 14), innerMat);
    arcTube.position.y = 0.2;
    group.add(arcTube);

    // Ellipsoidal phosphor-coated outer envelope (LatheGeometry egg profile!)
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= 18; i++) {
      const t = i / 18;
      const y = -0.38 + t * 1.28;
      const r = t < 0.18 ? 0.21 + t * 0.7 : Math.sin(((t - 0.06) / 0.94) * Math.PI) * 0.5;
      pts.push(new THREE.Vector2(Math.max(0.01, r), y));
    }
    const shellMat = trackGlass(
      new THREE.MeshStandardMaterial({
        color: 0xf0f4f5,
        emissive: 0xbfffe8,
        emissiveIntensity: 0,
        transparent: true,
        opacity: 0.78,
        roughness: 0.42,
      }),
      0.78,
      0xf0f4f5,
    );
    const shell = new THREE.Mesh(new THREE.LatheGeometry(pts, 24), shellMat);
    group.add(shell);

    updateFn = (unit, inv) => {
      const o = unit.output;
      innerMat.emissive.setRGB(unit.rgbR, unit.rgbG, unit.rgbB);
      innerMat.emissiveIntensity = o * 9.0 * inv;
      shellMat.emissive.setRGB(unit.rgbR, unit.rgbG, unit.rgbB);
      shellMat.emissiveIntensity = o * 3.8 * inv;
      // Aged phosphor yellows/darkens gently
      const d = 1 - unit.blackening * 0.35;
      shellMat.color.setRGB(0.92 * d, 0.95 * d, 0.93 * d);
    };
  } else if (tech === "fluorescent") {
    // --- T8 L58W Linear Fluorescent Tube (horizontal orientation) ---
    const alu = new THREE.MeshStandardMaterial({ color: 0xb6bec7, metalness: 0.85, roughness: 0.3 });
    const brass = new THREE.MeshStandardMaterial({ color: 0xd0a94c, metalness: 0.9, roughness: 0.25 });
    const tubeMat = trackGlass(
      new THREE.MeshStandardMaterial({
        color: 0xf4f7f5,
        emissive: 0xe6fff7,
        emissiveIntensity: 0,
        transparent: true,
        opacity: 0.88,
        roughness: 0.32,
      }),
      0.88,
      0xf4f7f5,
    );
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.145, 1.72, 20), tubeMat);
    body.rotation.z = Math.PI / 2;
    group.add(body);

    const cathodeMats: THREE.MeshStandardMaterial[] = [];
    const endDarkMats: THREE.MeshBasicMaterial[] = [];
    for (const sx of [-1, 1]) {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.152, 0.152, 0.14, 18), alu);
      cap.rotation.z = Math.PI / 2;
      cap.position.x = sx * 0.92;
      group.add(cap);
      // Dual G13 brass bi-pin prongs
      for (const pz of [-0.055, 0.055]) {
        const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.12, 8), brass);
        pin.rotation.z = Math.PI / 2;
        pin.position.set(sx * 1.04, 0, pz);
        group.add(pin);
      }
      // Internal glowing preheat tungsten cathode filament ring
      const cMat = new THREE.MeshStandardMaterial({ color: 0x3b3530, emissive: 0xff6b22, emissiveIntensity: 0, roughness: 0.4 });
      const cathode = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.016, 8, 14), cMat);
      cathode.rotation.y = Math.PI / 2;
      cathode.position.x = sx * 0.78;
      group.add(cathode);
      cathodeMats.push(cMat);

      // Aged black mercury-sputter end-bands (unmistakable EOL fluorescent visual!)
      const eMat = new THREE.MeshBasicMaterial({ color: 0x161414, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.149, 0.149, 0.24, 18, 1, true), eMat);
      band.rotation.z = Math.PI / 2;
      band.position.x = sx * 0.73;
      group.add(band);
      endDarkMats.push(eMat);
    }
    group.rotation.y = 0.25;

    updateFn = (unit, inv) => {
      const o = unit.output;
      tubeMat.emissive.setRGB(unit.rgbR, unit.rgbG, unit.rgbB);
      tubeMat.emissiveIntensity = (unit.phase === "preheat" ? 0.08 : o * 4.2) * inv;
      for (const cm of cathodeMats) {
        cm.emissiveIntensity = unit.cathodeGlow * 7.5 * inv;
      }
      for (const em of endDarkMats) {
        em.opacity = cutaway ? 0 : unit.blackening * 0.76;
      }
    };
  } else {
    // --- GLS A60 Classic Pear-Shaped Incandescent Tungsten ---
    makeScrewBase(group, 0.23, 0.36, 0xd0a846);
    group.children.forEach((c) => (c.position.y -= 0.72));

    // Flared lead-glass stem press
    const stemMat = new THREE.MeshStandardMaterial({ color: 0xdbe6f0, transparent: true, opacity: 0.45, roughness: 0.08 });
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.14, 0.48, 14), stemMat);
    stem.position.y = -0.14;
    group.add(stem);

    // Radiating molybdenum anchor wires
    const wireMat = new THREE.MeshStandardMaterial({ color: 0x777e86, metalness: 0.88, roughness: 0.3 });
    for (const a of [-0.7, -0.25, 0.25, 0.7]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.34, 6), wireMat);
      w.position.set(Math.sin(a) * 0.12, 0.22, 0);
      w.rotation.z = -a * 0.9;
      group.add(w);
    }

    // Classic coiled C-loop tungsten filament
    const filMat = new THREE.MeshStandardMaterial({ color: 0x3b3835, emissive: 0xffa644, emissiveIntensity: 0, roughness: 0.35, metalness: 0.7 });
    const fil = new THREE.Mesh(
      compact ? new THREE.TorusGeometry(0.16, 0.015, 6, 14, Math.PI * 1.4) : new THREE.TubeGeometry(makeCLoopCurve(0.19), 52, 0.013, 6, false),
      filMat,
    );
    fil.position.y = 0.28;
    group.add(fil);

    // Pear-shaped A60 soda-lime clear glass envelope
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= 20; i++) {
      const t = i / 20;
      const y = -0.36 + t * 1.18;
      let r: number;
      if (t < 0.28) r = 0.22 + Math.pow(t / 0.28, 1.5) * 0.12;
      else r = Math.sin(((t - 0.1) / 0.9) * Math.PI) * 0.5;
      pts.push(new THREE.Vector2(Math.max(0.008, r), y));
    }
    const globeMat = trackGlass(
      new THREE.MeshStandardMaterial({
        color: 0xfcf6ec,
        transparent: true,
        opacity: 0.24,
        roughness: 0.06,
        metalness: 0.1,
        depthWrite: false,
      }),
      0.24,
      0xfcf6ec,
    );
    const globe = new THREE.Mesh(new THREE.LatheGeometry(pts, 24), globeMat);
    group.add(globe);

    // Tungsten evaporation blackening near top dome
    const sootMat = new THREE.MeshBasicMaterial({ color: 0x1b1512, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
    const soot = new THREE.Mesh(new THREE.SphereGeometry(0.47, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.42), sootMat);
    soot.position.y = 0.34;
    group.add(soot);

    updateFn = (unit, inv) => {
      const o = unit.output;
      filMat.emissive.setRGB(unit.rgbR, unit.rgbG, unit.rgbB);
      filMat.emissiveIntensity = o * 9.5 * inv;
      const broken = unit.failed === "filament";
      fil.rotation.z = broken ? 0.5 : 0;
      fil.scale.setScalar(broken ? 0.72 : 1);
      globeMat.emissive.setRGB(unit.rgbR, unit.rgbG, unit.rgbB);
      globeMat.emissiveIntensity = o * 0.35 * inv;
      sootMat.opacity = cutaway ? 0 : unit.blackening * 0.62;
    };
  }

  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) disposeList.push(m.geometry);
    if (m.material) {
      if (Array.isArray(m.material)) m.material.forEach((x) => disposeList.push(x));
      else disposeList.push(m.material);
    }
  });

  return {
    group,
    tech,
    update: (unit, invExposure = 1, secondaryUnit) => updateFn(unit, invExposure, secondaryUnit),
    setCutaway: (enabled) => {
      cutaway = enabled;
      applyCutaway();
    },
    dispose: () => {
      const seen = new Set<{ dispose(): void }>();
      for (const item of disposeList) {
        if (!seen.has(item)) {
          seen.add(item);
          item.dispose();
        }
      }
    },
  };
}
