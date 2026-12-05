// Physically differentiated lamp technology specifications, spectral
// warm-up / cool-down curves, electrical & thermal behaviour, aging and
// statistical Weibull failure physics.
import { rngFrom, weibull, type Rng } from "./rng";

export type VehicleLampTech = "halogen" | "xenon" | "led" | "laser" | "matrix-led";
export type StreetLampTech =
  | "led"
  | "hps"
  | "lps"
  | "hpmv"
  | "fluorescent"
  | "incandescent";
export type LampTech = VehicleLampTech | StreetLampTech;

export type FailureComponent =
  | "lamp"
  | "filament"
  | "ballast"
  | "ignitor"
  | "driver"
  | "starter"
  | "led_emitter"
  | "laser_diode"
  | "phosphor"
  | "thermal";

export type LampPhase =
  | "off"
  | "cooling"
  | "restrike"
  | "preheat"
  | "igniting"
  | "warming"
  | "on"
  | "derated"
  | "cycling"
  | "failed";

export interface LampSpec {
  tech: LampTech;
  label: string;
  shortLabel: string;
  /** Industry socket / bulb designation for inspection & 3D bulb model. */
  designation: string;
  baseType: string;
  /** Correlated colour temperature in Kelvin at rated steady-state (nominal). */
  cct: number;
  /** Nominal steady-state CRI (Ra) for laboratory reference. */
  cri: number;
  /** Luminous flux of a new lamp at rated power (lumens). */
  lumens: number;
  watts: number;
  /** Nominal supply voltage (V) used for electrical/current telemetry. */
  nominalVolts: number;
  /** Rated median life, hours (B50 / L70 depending on technology). */
  ratedLifeHours: number;
  /** Weibull shape (>1 = wear-out failures). */
  weibullShape: number;
  /** Fractional lumen loss per 1000 operating hours (technology specific). */
  depreciationPerKHours: number;
  /** Warm-up time constant in seconds (0 = instant). */
  warmupSeconds: number;
  /** Thermal cool-down afterglow duration for filament lamps (seconds). */
  afterglowSeconds: number;
  /** Restrike delay after a hot switch-off, seconds. */
  restrikeSeconds: number;
  /** Whether flux follows supply voltage (unregulated filament) or is regulated by ballast/driver. */
  regulated: boolean;
  /** Number of independent emitter dies (LED modules). */
  emitterCount: number;
  /** Luminous efficacy, lm/W. */
  efficacy: number;
  /** Aux control gear present (for maintenance inspection). */
  controlGear: string;
  description: string;
  anatomy: string[];
}

export const VEHICLE_LAMP_SPECS: Record<VehicleLampTech, LampSpec> = {
  halogen: {
    tech: "halogen",
    label: "Halogen (Tungsten Filament)",
    shortLabel: "Halogen",
    designation: "H4 / H7 Quartz",
    baseType: "P43t 3-lug flange",
    cct: 3200,
    cri: 100,
    lumens: 1500,
    watts: 55,
    nominalVolts: 13.2,
    ratedLifeHours: 900,
    weibullShape: 3.2,
    depreciationPerKHours: 0.055,
    warmupSeconds: 0.16,
    afterglowSeconds: 0.28,
    restrikeSeconds: 0,
    regulated: false,
    emitterCount: 1,
    efficacy: 27,
    controlGear: "Direct relay / fuse (unregulated)",
    description:
      "Incandescent tungsten coil sealed in halogen-halide quartz glass. Warm 3200 K spectrum, slight rise and amber cool-down afterglow, sensitive to alternator voltage (flux ∝ V^3.4) and cold switch-on thermal shock.",
    anatomy: [
      "P43t steel 3-lug mounting flange & 3 brass spade terminals",
      "Fused quartz UV-block capsule pressurized with halogen gas",
      "Internal molybdenum low-beam glare cutoff cup",
      "Dual helical tungsten coils (55 W dipped / 60 W main)",
      "Anti-glare silver-ceramic dome tip",
    ],
  },
  xenon: {
    tech: "xenon",
    label: "Xenon HID (Arc Discharge)",
    shortLabel: "Xenon HID",
    designation: "D2S / D1S Metal-Halide",
    baseType: "P32d-2 ceramic collar",
    cct: 4300,
    cri: 75,
    lumens: 3200,
    watts: 35,
    nominalVolts: 13.5,
    ratedLifeHours: 2500,
    weibullShape: 2.4,
    depreciationPerKHours: 0.028,
    warmupSeconds: 5.5,
    afterglowSeconds: 0.04,
    restrikeSeconds: 6,
    regulated: true,
    emitterCount: 1,
    efficacy: 91,
    controlGear: "35 W AC ballast + 23 kV ignitor",
    description:
      "High-voltage arc through xenon gas and metal-halide salts. Ignites with a vivid blue-violet strike flash, dips briefly, then ramps through cyan-white to regulated 4300 K. Aged bulbs color-shift toward ice-blue and magenta-pink before cycling.",
    anatomy: [
      "P32d-2 keyed ceramic/PPS base with HV shielding ring",
      "UV-absorbing outer quartz jacket",
      "Spherical inner quartz arc chamber with metal-halide salts",
      "Opposed thoriated-tungsten discharge electrodes (4.2 mm gap)",
      "Alumina-sleeved external high-voltage return lead",
    ],
  },
  led: {
    tech: "led",
    label: "LED (Multi-Emitter Array)",
    shortLabel: "LED",
    designation: "Matrix SMD 6-Die",
    baseType: "Thermal flange heatsink",
    cct: 5700,
    cri: 72,
    lumens: 2600,
    watts: 24,
    nominalVolts: 13.8,
    ratedLifeHours: 15000,
    weibullShape: 1.8,
    depreciationPerKHours: 0.006,
    warmupSeconds: 0,
    afterglowSeconds: 0,
    restrikeSeconds: 0,
    regulated: true,
    emitterCount: 6,
    efficacy: 108,
    controlGear: "Constant-current buck/boost LED driver",
    description:
      "Instant-on semiconductor array driven by regulated current. Zero warm-up or afterglow; junction heat causes modest stationary thermal droop relieved by airflow. Late-life wear drops individual emitter dies before driver failure.",
    anatomy: [
      "CNC-finned anodized aluminum heatsink chassis",
      "Direct-bonded copper MCPCB thermal substrate",
      "6 independent InGaN blue dies w/ Ce:YAG yellow phosphor",
      "Silicone primary optical micro-domes & gold bond wires",
      "Integrated NTC junction thermistor & weather-pack plug",
    ],
  },
  "matrix-led": {
    tech: "matrix-led",
    label: "Matrix LED (Pixel-Selectable Array)",
    shortLabel: "Matrix LED",
    designation: "84-Pixel Digital Matrix",
    baseType: "Sealed LED array cartridge",
    cct: 5500,
    cri: 75,
    lumens: 5400,
    watts: 42,
    nominalVolts: 13.2,
    ratedLifeHours: 30000,
    weibullShape: 2.1,
    depreciationPerKHours: 0.006,
    warmupSeconds: 0,
    afterglowSeconds: 0.02,
    restrikeSeconds: 0,
    regulated: true,
    emitterCount: 84,
    efficacy: 128,
    controlGear: "Pixel matrix ECU + CAN glare-relief controller",
    description:
      "Individually addressable LED pixel array with a camera-driven glare-relief controller. Segments switch within 5 ms to carve oncoming traffic out of the high beam while keeping full illumination everywhere else; PWM-dimmable per pixel with near-zero warm-up.",
    anatomy: [
      "84 individually addressable LED dies on a ceramic substrate",
      "Free-form reflector + per-pixel micro-lens optic stack",
      "Matrix ECU with CAN bus camera input & segment driver ICs",
      "Copper-core PCB heat spreader with active thermal sensing",
      "Sealed vented housing with hydrophobic front lens coating",
    ],
  },
  laser: {
    tech: "laser",
    label: "Laser-Phosphor (Remote Converter)",
    shortLabel: "Laser",
    designation: "450 nm Tri-Diode Phosphor",
    baseType: "Sealed optical cartridge",
    cct: 6000,
    cri: 70,
    lumens: 4200,
    watts: 32,
    nominalVolts: 14.0,
    ratedLifeHours: 10000,
    weibullShape: 2.0,
    depreciationPerKHours: 0.009,
    warmupSeconds: 0.045,
    afterglowSeconds: 0.015,
    restrikeSeconds: 0,
    regulated: true,
    emitterCount: 3,
    efficacy: 131,
    controlGear: "Laser safety driver + active thermal controller",
    description:
      "Three 450 nm blue GaN laser diodes focus onto a remote ceramic yellow phosphor wafer, achieving extreme spot luminance for 500 m+ projection. Fleeting blue ignition tick; active thermal derating protects the phosphor while stationary.",
    anatomy: [
      "3 × 450 nm TO-9 GaN blue laser diode cans",
      "Aspheric collimating micro-lenses & beam combiner mirror",
      "Remote Ce:YAG ceramic yellow phosphor converter wafer",
      "Sapphire dichroic spreader & copper micro-channel sink",
      "Optical interlock photodiode & dual-stage driver",
    ],
  },
};

export const STREET_LAMP_SPECS: Record<StreetLampTech, LampSpec> = {
  led: {
    tech: "led",
    label: "LED Roadway Module",
    shortLabel: "LED",
    designation: "12-Die Roadway COB/Array",
    baseType: "Zhaga / thermal tray",
    cct: 4000,
    cri: 70,
    lumens: 12000,
    watts: 90,
    nominalVolts: 230,
    ratedLifeHours: 100000,
    weibullShape: 1.6,
    depreciationPerKHours: 0.0022,
    warmupSeconds: 0,
    afterglowSeconds: 0,
    restrikeSeconds: 0,
    regulated: true,
    emitterCount: 12,
    efficacy: 133,
    controlGear: "Programmable driver + 10 kV SPD",
    description:
      "Modular 4000 K roadway LED array with surge-protected constant-current driver. Instant switching, minimal depreciation (L70 ≈ 100k h); discrete emitter failures precede driver capacitor wear-out.",
    anatomy: [
      "Die-cast aluminum thermal spreader plate",
      "12 high-efficacy SMD 5050 neutral-white LED emitters",
      "PMMA Type-III asymmetric micro-lens optic sheet",
      "Silicone IP66 perimeter gasket & surge protection module",
    ],
  },
  hps: {
    tech: "hps",
    label: "HPS (High-Pressure Sodium)",
    shortLabel: "HPS",
    designation: "SON-T 150W Tubular",
    baseType: "E40 mogul screw",
    cct: 2050,
    cri: 24,
    lumens: 16000,
    watts: 150,
    nominalVolts: 230,
    ratedLifeHours: 24000,
    weibullShape: 2.2,
    depreciationPerKHours: 0.011,
    warmupSeconds: 180,
    afterglowSeconds: 0.4,
    restrikeSeconds: 60,
    regulated: true,
    emitterCount: 1,
    efficacy: 107,
    controlGear: "Magnetic choke ballast + 4.5 kV ignitor",
    description:
      "Sodium-mercury amalgam arc in a translucent ceramic tube. Strikes dim pale blue-violet (xenon/mercury), climbs through salmon-peach, and settles into rich 2050 K amber-gold. Aged lamps notoriously cycle on/off as arc voltage exceeds ballast hold limit.",
    anatomy: [
      "Nickel-plated brass E40 mogul Edison screw cap",
      "Evacuated clear tubular borosilicate outer jacket",
      "Nickel support frame with barium getter ring & spring spacer",
      "Translucent polycrystalline alumina (PCA) ceramic arc tube",
      "Niobium end-seals containing sodium-mercury amalgam",
    ],
  },
  lps: {
    tech: "lps",
    label: "LPS (Low-Pressure Sodium)",
    shortLabel: "LPS",
    designation: "SOX 90W U-Tube",
    baseType: "BY22d bayonet cap",
    cct: 1800,
    cri: 0,
    lumens: 18000,
    watts: 90,
    nominalVolts: 230,
    ratedLifeHours: 18000,
    weibullShape: 2.0,
    depreciationPerKHours: 0.008,
    warmupSeconds: 420,
    afterglowSeconds: 0.2,
    restrikeSeconds: 28,
    regulated: true,
    emitterCount: 1,
    efficacy: 200,
    controlGear: "High-reactance leak transformer ballast",
    description:
      "Monochromatic 589.3 nm sodium D-line resonance lamp — unmatched 200 lm/W efficacy and 0 CRI. Strikes unmistakable crimson neon-red/pink, slowly melting metallic sodium beads into saturated deep orange-amber over ~7 minutes.",
    anatomy: [
      "BY22d keyed two-pin brass bayonet base",
      "Vacuum outer glass jacket w/ indium-tin-oxide IR mirror",
      "Folded borosilicate U-shaped discharge tube",
      "Internal glass dimples trapping metallic sodium droplets",
      "Dual barium-oxide coated coiled tungsten electrodes",
    ],
  },
  hpmv: {
    tech: "hpmv",
    label: "HPMV (Mercury Vapor)",
    shortLabel: "HPMV",
    designation: "HQL / MBF 125W Ellipsoid",
    baseType: "E27 / E40 screw cap",
    cct: 4100,
    cri: 45,
    lumens: 9000,
    watts: 125,
    nominalVolts: 230,
    ratedLifeHours: 20000,
    weibullShape: 1.9,
    depreciationPerKHours: 0.022,
    warmupSeconds: 240,
    afterglowSeconds: 0.3,
    restrikeSeconds: 300,
    regulated: true,
    emitterCount: 1,
    efficacy: 72,
    controlGear: "Simple series inductive choke ballast",
    description:
      "High-pressure mercury arc inside a phosphor-coated ellipsoid. Starts deep cyan-emerald-blue, slowly pressurizing to cool mint-white. Requires ~5 minutes hot restrike cooldown and famously ages into a dim eerie blue-green glow as phosphor depletes.",
    anatomy: [
      "Brass E27/E40 Edison screw base & vitrite insulator",
      "Ellipsoidal borosilicate bulb w/ YVO4 phosphor coating",
      "Fused quartz inner mercury arc tube w/ liquid droplet",
      "Dual main electrodes + auxiliary starting electrode & resistor",
      "Spring-tensioned steel cage mounting frame",
    ],
  },
  fluorescent: {
    tech: "fluorescent",
    label: "Fluorescent (Linear Tube)",
    shortLabel: "Fluorescent",
    designation: "T8 L58W/840 Linear",
    baseType: "Dual G13 bi-pin caps",
    cct: 4100,
    cri: 82,
    lumens: 6000,
    watts: 58,
    nominalVolts: 230,
    ratedLifeHours: 12000,
    weibullShape: 1.7,
    depreciationPerKHours: 0.02,
    warmupSeconds: 2.6,
    afterglowSeconds: 0.06,
    restrikeSeconds: 0,
    regulated: true,
    emitterCount: 1,
    efficacy: 103,
    controlGear: "Magnetic ballast + bimetal glow starter",
    description:
      "Low-pressure mercury discharge exciting halophosphate/triphosphor coating. Exhibits authentic preheat cathode orange end-glow and double inductive-kick starter blink on ignition. Aged tubes darken at both ends and strobe/fail to latch.",
    anatomy: [
      "Twin aluminum G13 end-caps with brass bi-pin contacts",
      "26 mm soda-lime tube lined with white triphosphor",
      "Tungsten preheat emitter cathodes at both tube ends",
      "Mercury-argon low-pressure fill (blackens ends with age)",
    ],
  },
  incandescent: {
    tech: "incandescent",
    label: "Incandescent (GLS Tungsten)",
    shortLabel: "Incandescent",
    designation: "A60 / P21W GLS 150W",
    baseType: "E27 Edison screw",
    cct: 2700,
    cri: 100,
    lumens: 2200,
    watts: 150,
    nominalVolts: 230,
    ratedLifeHours: 1000,
    weibullShape: 3.5,
    depreciationPerKHours: 0.065,
    warmupSeconds: 0.19,
    afterglowSeconds: 0.34,
    restrikeSeconds: 0,
    regulated: false,
    emitterCount: 1,
    efficacy: 15,
    controlGear: "None (direct mains / switch)",
    description:
      "Classic coiled tungsten filament in argon-nitrogen glass globe. Very warm 2700 K blackbody glow with perceptible turn-on ramp and lingering orange-red turn-off afterglow; low efficacy, glass blackening, and short thermal-shock life.",
    anatomy: [
      "Threaded brass E27 Edison screw base & black vitrite tip",
      "Flared lead-glass stem press & exhaust pinch tube",
      "Radiating molybdenum anchor wires",
      "Coiled-coil C-loop tungsten filament",
      "Clear pear-shaped soda-lime glass envelope",
    ],
  },
};

export function getLampSpec(tech: LampTech): LampSpec {
  if (tech in VEHICLE_LAMP_SPECS) return VEHICLE_LAMP_SPECS[tech as VehicleLampTech];
  return STREET_LAMP_SPECS[tech as StreetLampTech];
}

export function getStreetLampSpec(tech: StreetLampTech): LampSpec {
  return STREET_LAMP_SPECS[tech];
}

export interface LampUnit {
  id: string;
  tech: LampTech;
  /** Context distinguishes automotive LED (6 dies, 24 W, 5700 K) from street LED (12 dies, 90 W, 4000 K). */
  domain?: "vehicle" | "street";
  /** Accumulated operating hours while energized. */
  hours: number;
  /** Number of off->on transitions. */
  cycles: number;
  /** Deterministic per-unit random seed. */
  seed: number;
  failed: FailureComponent | null;
  /** Lamp replaced counter resets hours; assembly replacements preserved in log. */
  installCount: number;
  /** Warm-up progress 0..1 for the current on-period. */
  warm: number;
  /** Thermal filament / phosphor afterglow tail 0..1 when turned off. */
  afterglow: number;
  /** Restrike countdown (s) for hot discharge lamps. */
  restrike: number;
  /** Time the lamp has been continuously on, seconds. */
  onSeconds: number;
  /** Time since switched off, seconds (for hot restrike). */
  offSeconds: number;
  energized: boolean;
  /** Cached current output fraction 0..1 (can momentarily peak >1 during Xenon HV strike flash!). */
  output: number;
  /** Cached CCT shift in Kelvin caused by aging. */
  cctShift: number;
  /** Transient flicker multiplier (EOL & starter behaviour). */
  flicker: number;
  /** Last simulation time (hours) used for aging, for persistence. */
  lastAgedHours: number;
  /** Accumulated electrical energy consumed while energized (kWh). */
  energyKwh: number;
  /** Cached statistical failure thresholds (hours), sampled from the seed. */
  failureAt: number;
  electronicsAt: number;
  /** Operating phase label for HUD & 3D bulb animation. */
  phase: LampPhase;
  /** Operating temperature estimate (°C) — junction for LED/laser, envelope/arc proxy for others. */
  tempC: number;
  /** Independent emitter state bitmask/count (LED / laser). */
  activeEmitters: number;
  totalEmitters: number;
  /** Supply voltage currently seen by this lamp (V). */
  volts: number;
  /** Envelope blackening / devitrification 0..1 for 3D bulb model. */
  blackening: number;
  /** Fluorescent cathode preheat end-glow 0..1. */
  cathodeGlow: number;
  /** Computed instantaneous spectral sRGB [0..1] (captures non-Planckian colors!). */
  rgbR: number;
  rgbG: number;
  rgbB: number;
  /** Effective displayed CCT estimate (K). */
  effectiveCct: number;
}

export function getUnitSpec(unit: LampUnit): LampSpec {
  if (unit.domain === "street" && unit.tech in STREET_LAMP_SPECS) {
    return STREET_LAMP_SPECS[unit.tech as StreetLampTech];
  }
  if (unit.domain === "vehicle" && unit.tech in VEHICLE_LAMP_SPECS) {
    return VEHICLE_LAMP_SPECS[unit.tech as VehicleLampTech];
  }
  return getLampSpec(unit.tech);
}

export function createLampUnit(
  id: string,
  tech: LampTech,
  seed: number,
  domain: "vehicle" | "street" = tech in VEHICLE_LAMP_SPECS && tech !== "led" ? "vehicle" : "street",
): LampUnit {
  const spec =
    domain === "street" && tech in STREET_LAMP_SPECS
      ? STREET_LAMP_SPECS[tech as StreetLampTech]
      : domain === "vehicle" && tech in VEHICLE_LAMP_SPECS
        ? VEHICLE_LAMP_SPECS[tech as VehicleLampTech]
        : getLampSpec(tech);
  const unit: LampUnit = {
    id,
    tech,
    domain,
    hours: 0,
    cycles: 0,
    seed,
    failed: null,
    installCount: 1,
    warm: 0,
    afterglow: 0,
    restrike: 0,
    onSeconds: 0,
    offSeconds: 1e6,
    energized: false,
    output: 0,
    cctShift: 0,
    flicker: 1,
    lastAgedHours: 0,
    energyKwh: 0,
    failureAt: 0,
    electronicsAt: 0,
    phase: "off",
    tempC: 20,
    activeEmitters: spec.emitterCount,
    totalEmitters: spec.emitterCount,
    volts: spec.nominalVolts,
    blackening: 0,
    cathodeGlow: 0,
    rgbR: 1,
    rgbG: 1,
    rgbB: 1,
    effectiveCct: spec.cct,
  };
  computeLampSpectralColor(unit);
  return unit;
}

/** Fill any newly introduced fields when deserializing an older save file. */
export function normalizeLampUnit(raw: Partial<LampUnit>, domain: "vehicle" | "street"): LampUnit {
  const tech = (raw.tech ?? "halogen") as LampTech;
  const fresh = createLampUnit(raw.id ?? "lamp", tech, raw.seed ?? 1, raw.domain ?? domain);
  Object.assign(fresh, raw);
  fresh.domain = raw.domain ?? domain;
  const spec = getUnitSpec(fresh);
  if (!Number.isFinite(fresh.totalEmitters) || fresh.totalEmitters <= 0) fresh.totalEmitters = spec.emitterCount;
  if (!Number.isFinite(fresh.activeEmitters)) fresh.activeEmitters = fresh.failed ? 0 : fresh.totalEmitters;
  if (!Number.isFinite(fresh.tempC)) fresh.tempC = 20;
  if (!Number.isFinite(fresh.afterglow)) fresh.afterglow = 0;
  if (!Number.isFinite(fresh.volts)) fresh.volts = spec.nominalVolts;
  if (!Number.isFinite(fresh.blackening)) fresh.blackening = computeBlackening(fresh);
  if (!Number.isFinite(fresh.cathodeGlow)) fresh.cathodeGlow = 0;
  if (!fresh.phase) fresh.phase = fresh.failed ? "failed" : fresh.energized ? "on" : "off";
  computeLampSpectralColor(fresh);
  return fresh;
}

/** Failure threshold in hours, sampled once per unit from a Weibull distribution. */
export function failureThresholdHours(unit: LampUnit): number {
  if (unit.failureAt > 0) return unit.failureAt;
  const spec = getUnitSpec(unit);
  const r = rngFrom(unit.seed ^ 0x9e3779b9);
  const u = r();
  const cycleWear =
    unit.tech === "halogen" || unit.tech === "incandescent"
      ? 1 + unit.cycles / 3600
      : unit.tech === "fluorescent"
        ? 1 + unit.cycles / 8000
        : unit.tech === "xenon"
          ? 1 + unit.cycles / 14000
          : 1 + unit.cycles / 60000;
  unit.failureAt = (weibull(spec.ratedLifeHours, spec.weibullShape, u) / cycleWear) * (0.9 + r() * 0.2);
  return unit.failureAt;
}

/** Secondary electronics failure threshold, also Weibull distributed. */
export function electronicsThresholdHours(unit: LampUnit): number {
  if (unit.electronicsAt > 0) return unit.electronicsAt;
  const r = rngFrom(unit.seed ^ 0x85ebca6b);
  const base =
    unit.tech === "xenon"
      ? 6000
      : unit.tech === "hps" || unit.tech === "lps" || unit.tech === "hpmv"
        ? 30000
        : unit.tech === "fluorescent"
          ? 14000
          : unit.tech === "led"
            ? unit.domain === "street"
              ? 75000
              : 24000
            : unit.tech === "laser"
              ? 36000
              : 1e9;
  unit.electronicsAt = weibull(base, 1.5, r());
  return unit.electronicsAt;
}

export function lumenMaintenance(unit: LampUnit): number {
  const spec = getUnitSpec(unit);
  const aged = Math.max(0, unit.hours);
  let maint = 1 - spec.depreciationPerKHours * (aged / 1000);
  if (unit.tech === "hpmv") {
    // Mercury vapour suffers severe phosphor wear yet continues burning dim blue-green.
    maint = Math.max(0.28, Math.exp(-aged / 28000));
  } else if (unit.tech === "led") {
    // Exponential L70 lumen curve multiplied by surviving emitter die fraction.
    const l70Life = spec.ratedLifeHours;
    const dieRatio = unit.totalEmitters > 0 ? unit.activeEmitters / unit.totalEmitters : 1;
    maint = Math.max(0.25, Math.pow(0.7, aged / l70Life)) * dieRatio;
  } else if (unit.tech === "laser") {
    const dieRatio = unit.totalEmitters > 0 ? unit.activeEmitters / unit.totalEmitters : 1;
    maint = Math.max(0.22, Math.pow(0.75, aged / spec.ratedLifeHours)) * dieRatio;
  } else {
    const accel = aged > spec.ratedLifeHours * 0.8 ? 0.91 : 1;
    maint = maint * accel;
  }
  return Math.max(0.12, Math.min(1, maint));
}

export function computeBlackening(unit: LampUnit): number {
  const thr = Math.max(1, failureThresholdHours(unit));
  const frac = Math.min(1.25, unit.hours / thr);
  switch (unit.tech) {
    case "incandescent":
      return Math.min(0.85, Math.pow(frac, 1.35) * 0.75);
    case "halogen":
      return Math.min(0.55, Math.pow(frac, 1.8) * 0.45 + (unit.failed === "filament" ? 0.25 : 0));
    case "fluorescent":
      return Math.min(0.92, Math.pow(frac, 1.2) * 0.85);
    case "xenon":
      return Math.min(0.7, Math.pow(frac, 1.4) * 0.65);
    case "hps":
      return Math.min(0.55, Math.pow(frac, 1.5) * 0.5);
    case "hpmv":
      return Math.min(0.72, Math.pow(frac, 1.3) * 0.68);
    case "lps":
      return Math.min(0.35, Math.pow(frac, 1.6) * 0.3);
    case "laser":
      return Math.min(0.45, Math.pow(frac, 1.7) * 0.4);
    default:
      return Math.min(0.25, Math.pow(frac, 2) * 0.2);
  }
}

export function agingCctShift(unit: LampUnit): number {
  const h = unit.hours;
  const spec = getUnitSpec(unit);
  const lifeFrac = h / Math.max(1, spec.ratedLifeHours);
  switch (unit.tech) {
    case "xenon":
      // HID salt depletion pushes arc from 4300 K -> 6500 K icy blue -> magenta-pink at EOL.
      return Math.min(2600, lifeFrac * 2200);
    case "hps":
      return Math.min(480, lifeFrac * 380);
    case "hpmv":
      return Math.min(1800, lifeFrac * 1500);
    case "halogen":
      return -Math.min(320, lifeFrac * 280);
    case "incandescent":
      return -Math.min(380, lifeFrac * 340);
    case "fluorescent":
      return Math.min(600, lifeFrac * 450);
    case "led":
      return Math.min(480, lifeFrac * 350);
    case "laser":
      return -Math.min(420, lifeFrac * 360); // slight phosphor yellowing/browning
    default:
      return 0;
  }
}

export interface LampEnvironment {
  /** Supply voltage (V) — alternator voltage for vehicles, mains for streetlights. */
  volts?: number;
  /** Ambient air temperature (°C). */
  ambientTempC?: number;
  /** Vehicle airflow speed (m/s) used for heatsink cooling on LED / Laser. */
  airflowMs?: number;
}

export interface LampStepResult {
  justFailed: FailureComponent | null;
  cycled: boolean;
}

/**
 * Deterministic check for whether die `index` (0..totalEmitters-1) is alive at
 * `unit.hours`. Die `totalEmitters - 1` stays alive until full lamp wear-out so
 * `survivingEmitters` and the 3D/UI die dots always match exactly.
 */
export function isEmitterAlive(unit: LampUnit, index: number): boolean {
  if (unit.failed) return false;
  if (unit.totalEmitters <= 1) return true;
  if (index >= unit.totalEmitters - 1) return true;
  const thr = failureThresholdHours(unit);
  const lifeFrac = unit.hours / Math.max(1, thr);
  if (lifeFrac < 0.62) return true;
  const r = rngFrom(unit.seed ^ 0x4f1bbcdc);
  for (let i = 0; i <= index; i++) {
    const dieFailFrac = 0.62 + r() * 0.37;
    if (i === index) return lifeFrac < dieFailFrac;
  }
  return true;
}

function survivingEmitters(unit: LampUnit, lampThreshold: number): number {
  if (unit.totalEmitters <= 1) return unit.failed ? 0 : 1;
  const lifeFrac = unit.hours / Math.max(1, lampThreshold);
  if (lifeFrac < 0.62) return unit.totalEmitters;
  const r = rngFrom(unit.seed ^ 0x4f1bbcdc);
  let alive = unit.totalEmitters;
  for (let i = 0; i < unit.totalEmitters - 1; i++) {
    const dieFailFrac = 0.62 + r() * 0.37;
    if (lifeFrac >= dieFailFrac) alive--;
  }
  return Math.max(1, alive);
}

/**
 * Advance a lamp by dt seconds of simulated time while `powerAvailable`.
 * Aging remains mathematically consistent under time acceleration because
 * operating hours accumulate from simulated seconds, not wall-clock frames.
 */
export function stepLamp(
  unit: LampUnit,
  dtSeconds: number,
  powerAvailable: boolean,
  rng: Rng,
  env?: LampEnvironment,
): LampStepResult {
  const spec = getUnitSpec(unit);
  const result: LampStepResult = { justFailed: null, cycled: false };
  const ambientC = env?.ambientTempC ?? 14;
  const volts = env?.volts ?? spec.nominalVolts;
  const airflow = env?.airflowMs ?? 0;
  unit.volts = volts;

  if (unit.failed) {
    unit.energized = false;
    unit.cathodeGlow = 0;
    unit.flicker = 1;
    unit.activeEmitters = 0;
    if (unit.afterglow > 0 && spec.afterglowSeconds > 0) {
      unit.afterglow = Math.max(0, unit.afterglow - dtSeconds / spec.afterglowSeconds);
      unit.output = Math.pow(unit.afterglow, 2.2) * 0.35;
      unit.phase = unit.afterglow > 0.04 ? "cooling" : "failed";
    } else {
      unit.afterglow = 0;
      unit.output = 0;
      unit.phase = "failed";
    }
    unit.tempC += (ambientC - unit.tempC) * Math.min(1, dtSeconds * 0.08);
    unit.blackening = computeBlackening(unit);
    computeLampSpectralColor(unit);
    return result;
  }

  const wasEnergized = unit.energized;
  unit.energized = powerAvailable;

  if (powerAvailable && !wasEnergized) {
    unit.cycles++;
    unit.onSeconds = 0;
    result.cycled = true;
    // Hot restrike cooldown for high-pressure discharge technologies.
    if (spec.restrikeSeconds > 0 && unit.warm > 0.35 && unit.offSeconds < spec.restrikeSeconds * 2.2) {
      const hotFrac = Math.min(1, unit.warm * (1 - unit.offSeconds / (spec.restrikeSeconds * 2.2)));
      unit.restrike = spec.restrikeSeconds * Math.max(0.25, hotFrac);
    } else {
      unit.restrike = 0;
    }
  }

  if (!powerAvailable) {
    unit.offSeconds += dtSeconds;
    unit.onSeconds = 0;
    unit.cathodeGlow = 0;
    unit.flicker = 1;
    unit.restrike = Math.max(0, unit.restrike - dtSeconds);
    const coolTau =
      spec.tech === "hps" || spec.tech === "hpmv" || spec.tech === "lps"
        ? Math.max(20, spec.restrikeSeconds * 1.4)
        : spec.tech === "xenon"
          ? 12
          : Math.max(0.08, spec.warmupSeconds * 1.3);
    unit.warm = Math.max(0, unit.warm - dtSeconds / coolTau);
    unit.tempC += (ambientC - unit.tempC) * Math.min(1, dtSeconds * (0.04 + airflow * 0.004));

    // Real incandescent/halogen & glowing-arc-tube afterglow tail!
    if (spec.afterglowSeconds > 0 && unit.afterglow > 0) {
      unit.afterglow = Math.max(0, unit.afterglow - dtSeconds / spec.afterglowSeconds);
      unit.output = Math.pow(unit.afterglow, 2.3) * (unit.tech === "halogen" || unit.tech === "incandescent" ? 0.55 : 0.14);
      unit.phase = unit.afterglow > 0.03 ? "cooling" : "off";
    } else {
      unit.afterglow = 0;
      unit.output = 0;
      unit.phase = "off";
    }
    computeLampSpectralColor(unit);
    return result;
  }

  // --- Energized ---
  unit.offSeconds = 0;
  unit.onSeconds += dtSeconds;
  const dtHours = dtSeconds / 3600;
  const vRatio = Math.max(0.75, Math.min(1.2, volts / spec.nominalVolts));

  // Unregulated filament life drops sharply with overvoltage: L ∝ (V/V_nom)^-13 (clamped for stability).
  const voltageWearFactor = spec.regulated ? 1 : Math.min(4.5, Math.max(0.35, Math.pow(vRatio, 10)));
  unit.hours += dtHours * voltageWearFactor;
  const liveWatts = spec.regulated
    ? spec.watts * (unit.tech === "lps" ? 1 + Math.min(0.18, (unit.hours / spec.ratedLifeHours) * 0.14) : 1)
    : spec.watts * Math.pow(vRatio, 1.54);
  unit.energyKwh += (liveWatts * dtHours) / 1000;
  unit.lastAgedHours = unit.hours;

  // Cold filament inrush thermal-shock failure on switch-on.
  if (result.cycled && (unit.tech === "halogen" || unit.tech === "incandescent")) {
    const coldFactor = 1 - Math.min(0.85, unit.warm);
    const shock = (unit.cycles / 2200 + (unit.hours / spec.ratedLifeHours) * 0.28) * 0.0014 * coldFactor * Math.pow(vRatio, 4);
    if (rng() < Math.min(0.08, shock)) {
      unit.failed = "filament";
      unit.afterglow = 0.7; // brief final flash/glow
      unit.output = 0.25;
      unit.phase = "failed";
      result.justFailed = "filament";
      unit.blackening = computeBlackening(unit);
      computeLampSpectralColor(unit);
      return result;
    }
  }

  // Wear-out thresholds.
  const lampThreshold = failureThresholdHours(unit);
  if (unit.hours >= lampThreshold) {
    unit.failed =
      unit.tech === "halogen" || unit.tech === "incandescent"
        ? "filament"
        : unit.tech === "led"
          ? "led_emitter"
          : unit.tech === "laser"
            ? rng() < 0.4
              ? "phosphor"
              : "laser_diode"
            : "lamp";
    unit.activeEmitters = 0;
    unit.afterglow = spec.afterglowSeconds > 0 ? 0.5 : 0;
    unit.output = 0;
    unit.phase = "failed";
    result.justFailed = unit.failed;
    unit.blackening = computeBlackening(unit);
    computeLampSpectralColor(unit);
    return result;
  }

  const elecThreshold = electronicsThresholdHours(unit);
  if (unit.hours >= elecThreshold) {
    unit.failed =
      unit.tech === "xenon" || unit.tech === "hps" || unit.tech === "lps" || unit.tech === "hpmv"
        ? rng() < 0.5
          ? "ballast"
          : "ignitor"
        : unit.tech === "fluorescent"
          ? rng() < 0.55
            ? "starter"
            : "ballast"
          : unit.tech === "led"
            ? "driver"
            : unit.tech === "laser"
              ? "thermal"
              : "lamp";
    unit.activeEmitters = 0;
    unit.output = 0;
    unit.phase = "failed";
    result.justFailed = unit.failed;
    computeLampSpectralColor(unit);
    return result;
  }

  // Independent LED / Laser emitter die attrition.
  unit.activeEmitters = survivingEmitters(unit, lampThreshold);

  // Hot restrike cooldown wait (ignitor pulses without sustaining an arc).
  if (unit.restrike > 0) {
    unit.restrike = Math.max(0, unit.restrike - dtSeconds);
    unit.warm = Math.max(0.12, unit.warm - dtSeconds / Math.max(10, spec.restrikeSeconds));
    unit.phase = "restrike";
    // Tiny periodic HV ignitor spark tick on HPS / Xenon.
    const tick = (unit.tech === "hps" || unit.tech === "xenon") && (unit.onSeconds % 2.4) < 0.06 ? 0.04 : 0;
    unit.output = tick;
    unit.afterglow = 0;
    computeLampSpectralColor(unit);
    return result;
  }

  // --- Technology-specific thermal & warm-up dynamics ---
  const lifeFrac = unit.hours / lampThreshold;
  const coldPenalty = ambientC < 6 && unit.tech === "fluorescent" ? 1.55 : 1;
  if (spec.warmupSeconds > 0) {
    unit.warm = Math.min(1, unit.warm + dtSeconds / (spec.warmupSeconds * coldPenalty));
  } else {
    unit.warm = 1;
  }

  // Junction / envelope thermal tracking.
  const targetTemp =
    unit.tech === "led"
      ? ambientC + (unit.domain === "vehicle" ? 72 : 48) / (1 + airflow * 0.045)
      : unit.tech === "laser"
        ? ambientC + 86 / (1 + airflow * 0.055)
        : unit.tech === "halogen"
          ? ambientC + 340 * unit.warm
          : unit.tech === "incandescent"
            ? ambientC + 165 * unit.warm
            : unit.tech === "xenon"
              ? ambientC + 290 * unit.warm
              : unit.tech === "hps"
                ? ambientC + 310 * unit.warm
                : unit.tech === "hpmv"
                  ? ambientC + 260 * unit.warm
                  : unit.tech === "lps"
                    ? ambientC + 210 * unit.warm
                    : ambientC + 46 * unit.warm;
  const tempTau = unit.tech === "led" || unit.tech === "laser" ? 0.045 : 0.08;
  unit.tempC += (targetTemp - unit.tempC) * Math.min(1, dtSeconds * tempTau);

  let curve = 1;
  unit.flicker = 1;
  unit.cathodeGlow = 0;
  unit.phase = "on";

  if (unit.tech === "halogen" || unit.tech === "incandescent") {
    // Filament resistance heating curve + alternator voltage flux law (V^3.4).
    curve = Math.pow(unit.warm, 0.72) * (0.18 + 0.82 * unit.warm);
    const vFlux = Math.pow(vRatio, 3.2);
    curve *= Math.max(0.42, Math.min(1.38, vFlux));
    unit.phase = unit.warm < 0.94 ? "warming" : "on";
    if (lifeFrac > 0.85 && rng() < 0.025 * ((lifeFrac - 0.85) / 0.15)) {
      unit.flicker = 0.65 + rng() * 0.35;
    }
  } else if (unit.tech === "xenon") {
    // 4-stage HID startup: HV xenon strike flash -> immediate dip -> metal halide ramp -> steady arc.
    const t = unit.onSeconds;
    if (t < 0.11 && unit.warm < 0.12) {
      curve = 1.28; // unmistakable bright electric-blue ignition flash!
      unit.phase = "igniting";
    } else if (unit.warm < 0.22) {
      const f = unit.warm / 0.22;
      curve = 0.3 + f * 0.18;
      unit.phase = "warming";
    } else if (unit.warm < 0.98) {
      const f = (unit.warm - 0.22) / 0.76;
      curve = 0.48 + 0.52 * (1 - Math.pow(1 - f, 2.1));
      unit.phase = "warming";
    } else {
      curve = 1;
      unit.phase = "on";
    }
    // Aged Xenon arc instability / momentary drop-out / cycling.
    if (lifeFrac > 0.8) {
      const sev = (lifeFrac - 0.8) / 0.2;
      if (rng() < 0.03 * sev) unit.flicker = 0.22 + rng() * 0.35;
      if (lifeFrac > 0.92) {
        const cyc = (unit.onSeconds % 28) / 28;
        if (cyc > 0.86) {
          unit.flicker = 0;
          unit.phase = "cycling";
        }
      }
    }
  } else if (unit.tech === "led") {
    // Instant semiconductor emission; subtle junction thermal droop when hot & stationary.
    const excessC = Math.max(0, unit.tempC - 55);
    const thermalDroop = Math.max(0.88, 1 - excessC * 0.0018);
    curve = thermalDroop;
    unit.phase = excessC > 26 ? "derated" : "on";
    // Driver capacitor ripple flicker right before driver failure.
    const elecFrac = unit.hours / Math.max(1, elecThreshold);
    if (elecFrac > 0.9 && rng() < 0.09 * ((elecFrac - 0.9) / 0.1)) {
      unit.flicker = rng() < 0.4 ? 0.18 : 0.72;
    }
  } else if (unit.tech === "laser") {
    // Instant lock with brief phosphor rise + active stationary thermal safety derating.
    curve = unit.warm < 0.98 ? 0.35 + 0.65 * unit.warm : 1;
    const excessC = Math.max(0, unit.tempC - 70);
    if (excessC > 0) {
      curve *= Math.max(0.76, 1 - excessC * 0.0065);
      if (excessC > 12) unit.phase = "derated";
    }
    if (unit.warm < 0.85) unit.phase = "igniting";
  } else if (unit.tech === "hps") {
    // SON-T: Penning blue-violet strike (~5%) -> peach transition -> rich 2050 K amber-gold ramp.
    const w = unit.warm;
    if (w < 0.12) {
      curve = 0.04 + (w / 0.12) * 0.07;
      unit.phase = "igniting";
    } else if (w < 0.45) {
      const f = (w - 0.12) / 0.33;
      curve = 0.11 + Math.pow(f, 1.35) * 0.32;
      unit.phase = "warming";
    } else if (w < 0.98) {
      const f = (w - 0.45) / 0.55;
      curve = 0.43 + 0.57 * Math.pow(f, 1.15);
      unit.phase = "warming";
    } else {
      curve = 1;
      unit.phase = "on";
    }
    // Classic HPS end-of-life cycling: rises in voltage, extinguishes, cools & restrikes!
    if (lifeFrac > 0.78) {
      const sev = (lifeFrac - 0.78) / 0.22;
      const period = 110 - 55 * sev;
      const p = (unit.onSeconds % period) / period;
      if (p > 0.64) {
        unit.flicker = 0;
        unit.phase = "cycling";
      } else if (p > 0.56) {
        unit.flicker = 0.25 + rng() * 0.55;
        unit.phase = "cycling";
      }
    }
  } else if (unit.tech === "lps") {
    // SOX: deep crimson neon-red discharge (~7%) -> salmon -> monochromatic 589 nm sodium amber!
    const w = unit.warm;
    if (w < 0.22) {
      curve = 0.06 + (w / 0.22) * 0.08;
      unit.phase = "igniting";
    } else if (w < 0.58) {
      const f = (w - 0.22) / 0.36;
      curve = 0.14 + Math.pow(f, 1.3) * 0.38;
      unit.phase = "warming";
    } else if (w < 0.98) {
      const f = (w - 0.58) / 0.42;
      curve = 0.52 + 0.48 * f;
      unit.phase = "warming";
    } else {
      curve = 1;
      unit.phase = "on";
    }
    if (lifeFrac > 0.88 && rng() < 0.02) unit.flicker = 0.7 + rng() * 0.25;
  } else if (unit.tech === "hpmv") {
    // HQL: dim deep cyan-emerald -> steady cool mint-white.
    const w = unit.warm;
    if (w < 0.15) {
      curve = 0.05 + (w / 0.15) * 0.08;
      unit.phase = "igniting";
    } else if (w < 0.98) {
      const f = (w - 0.15) / 0.85;
      curve = 0.13 + 0.87 * Math.pow(f, 1.45);
      unit.phase = "warming";
    } else {
      curve = 1;
      unit.phase = "on";
    }
    if (lifeFrac > 0.86) {
      const sev = (lifeFrac - 0.86) / 0.14;
      const p = (unit.onSeconds % 140) / 140;
      if (p > 0.8 && sev > 0.5) {
        unit.flicker = 0.18;
        unit.phase = "cycling";
      }
    }
  } else if (unit.tech === "fluorescent") {
    // Classic magnetic ballast + bimetal glow-starter sequence!
    const t = unit.onSeconds;
    const coldMult = ambientC < 6 ? 1.4 : 1;
    if (t < 0.48 * coldMult && unit.warm < 0.35) {
      // Cathode preheat: dim warm orange filaments at tube ends
      unit.cathodeGlow = 1;
      curve = 0.03;
      unit.phase = "preheat";
    } else if (t < 0.64 * coldMult && unit.warm < 0.4) {
      // Starter opens #1: brief white arc flash
      unit.cathodeGlow = 0.6;
      curve = 0.62;
      unit.phase = "igniting";
    } else if (t < 1.05 * coldMult && unit.warm < 0.55) {
      // Second preheat gap
      unit.cathodeGlow = 1;
      curve = 0.05;
      unit.phase = "preheat";
    } else if (t < 1.24 * coldMult && unit.warm < 0.65) {
      // Starter opens #2: latch attempt blink
      unit.cathodeGlow = 0.4;
      curve = 0.78;
      unit.phase = "igniting";
    } else {
      unit.cathodeGlow = 0.15;
      curve = 0.55 + 0.45 * unit.warm;
      unit.phase = unit.warm < 0.96 ? "warming" : "on";
    }
    // End-of-life electrode exhaustion: classic rapid fluorescent blink/strobe!
    if (lifeFrac > 0.78) {
      const sev = (lifeFrac - 0.78) / 0.22;
      const pulse = (unit.onSeconds * (1.8 + sev * 2.5)) % 1;
      if (sev > 0.55 && pulse < 0.45) {
        unit.flicker = 0.06;
        unit.cathodeGlow = 0.95;
        unit.phase = "cycling";
      } else if (rng() < 0.14 * sev) {
        unit.flicker = rng() < 0.5 ? 0.12 : 0.65;
      }
    }
  }

  const maintenance = lumenMaintenance(unit);
  unit.cctShift = agingCctShift(unit);
  unit.blackening = computeBlackening(unit);
  unit.output = Math.max(0, Math.min(1.3, curve * maintenance * unit.flicker));
  unit.afterglow = Math.max(0, Math.min(1, unit.output));
  computeLampSpectralColor(unit);
  return result;
}

/**
 * Compute authentic instantaneous spectral sRGB (0..1) on the unit.
 * Uses direct physical color mixing for non-blackbody discharge lines
 * (LPS crimson neon & 589 nm amber, HPMV cyan-mint, Xenon EOL pink, etc.).
 */
export function computeLampSpectralColor(unit: LampUnit): void {
  const spec = getUnitSpec(unit);
  const thr = Math.max(1, failureThresholdHours(unit));
  const lifeFrac = Math.min(1.15, unit.hours / thr);
  let r = 1,
    g = 1,
    b = 1;
  let cct = spec.cct + unit.cctShift;

  if (unit.phase === "cooling") {
    // Filament cool-down sweeps smoothly down to deep dull amber-red (~1350 K).
    const k = 1250 + unit.afterglow * (spec.cct - 1250);
    [r, g, b] = kelvinToUnitRgb(k);
    cct = k;
  } else if (unit.tech === "halogen" || unit.tech === "incandescent") {
    const vShift = ((unit.volts / spec.nominalVolts) - 1) * 520;
    const warmK = 1550 + Math.pow(unit.warm, 0.55) * (spec.cct - 1550);
    cct = Math.max(1400, warmK + unit.cctShift + vShift);
    [r, g, b] = kelvinToUnitRgb(cct);
  } else if (unit.tech === "xenon") {
    const w = unit.warm;
    if (unit.phase === "igniting") {
      // Intense electric blue-violet xenon flash (~11,500 K).
      r = 0.64; g = 0.78; b = 1.0; cct = 11500;
    } else if (w < 0.95) {
      // Sweep from 9000 K icy blue -> faint cyan-white -> nominal 4300 K + age shift.
      const k = 9000 - Math.pow(w, 0.75) * (9000 - (spec.cct + unit.cctShift));
      [r, g, b] = kelvinToUnitRgb(k);
      // Slight bluish tint during metal-halide evaporation
      r = lerp(r, 0.78, (1 - w) * 0.3);
      b = Math.min(1, lerp(b, 1.0, (1 - w) * 0.25));
      cct = k;
    } else {
      [r, g, b] = kelvinToUnitRgb(Math.max(3800, spec.cct + unit.cctShift));
    }
    // Iconic end-of-life Xenon HID pink / magenta shift (sodium & scandium iodide loss)!
    if (lifeFrac > 0.76) {
      const pink = Math.min(1, (lifeFrac - 0.76) / 0.24);
      r = lerp(r, 1.0, pink * 0.55);
      g = lerp(g, 0.46, pink * 0.58);
      b = lerp(b, 0.88, pink * 0.48);
    }
  } else if (unit.tech === "led") {
    [r, g, b] = kelvinToUnitRgb(spec.cct + unit.cctShift);
  } else if (unit.tech === "laser") {
    if (unit.phase === "igniting") {
      // Fleeting 450 nm blue-white lock tick
      r = 0.74; g = 0.86; b = 1.0; cct = 9200;
    } else {
      [r, g, b] = kelvinToUnitRgb(spec.cct + unit.cctShift);
    }
  } else if (unit.tech === "hps") {
    const w = unit.warm;
    if (w < 0.14) {
      // Penning xenon/mercury initial strike: dim pale blue-violet-white
      r = 0.76; g = 0.78; b = 1.0; cct = 6800;
    } else if (w < 0.48) {
      // Sodium vaporizing: rose-peach transition
      const f = (w - 0.14) / 0.34;
      r = lerp(0.76, 1.0, f);
      g = lerp(0.78, 0.67, f);
      b = lerp(1.0, 0.46, f);
      cct = lerp(6800, 2900, f);
    } else {
      // Full high-pressure broadened sodium amber-gold
      const f = Math.min(1, (w - 0.48) / 0.52);
      r = 1.0;
      g = lerp(0.67, 0.56, f);
      b = lerp(0.46, 0.2, f);
      cct = lerp(2900, 2050, f);
    }
    if (lifeFrac > 0.82 && unit.phase === "cycling") {
      // Voltage-starved cycling HPS turns faintly pale pink-blue just before quenching
      r = lerp(r, 0.95, 0.35);
      g = lerp(g, 0.58, 0.25);
      b = lerp(b, 0.72, 0.45);
    }
  } else if (unit.tech === "lps") {
    const w = unit.warm;
    if (w < 0.25) {
      // Iconic neon crimson-red/pink Penning start!
      const f = w / 0.25;
      r = 1.0;
      g = lerp(0.18, 0.28, f);
      b = lerp(0.2, 0.16, f);
      cct = 1500;
    } else if (w < 0.62) {
      // Metallic sodium melting -> vivid salmon-orange
      const f = (w - 0.25) / 0.37;
      r = 1.0;
      g = lerp(0.28, 0.58, f);
      b = lerp(0.16, 0.04, f);
      cct = lerp(1500, 1750, f);
    } else {
      // Pure monochromatic 589.3 nm sodium D-doublet deep amber-yellow-orange
      const f = Math.min(1, (w - 0.62) / 0.38);
      r = 1.0;
      g = lerp(0.58, 0.65, f);
      b = lerp(0.04, 0.015, f);
      cct = 1800;
    }
  } else if (unit.tech === "hpmv") {
    const w = unit.warm;
    if (w < 0.2) {
      // Deep cyan-emerald mercury start
      r = 0.28; g = 0.88; b = 0.86; cct = 8500;
    } else {
      const f = Math.min(1, (w - 0.2) / 0.8);
      // Phosphor-corrected cool mint-biased white
      r = lerp(0.28, 0.76, f);
      g = lerp(0.88, 0.98, f);
      b = lerp(0.86, 0.9, f);
      cct = lerp(8500, 4100, f);
    }
    // Phosphor wear makes old mercury vapor shift unmistakably eerie blue-green!
    if (lifeFrac > 0.45) {
      const age = Math.min(1, (lifeFrac - 0.45) / 0.55);
      r = lerp(r, 0.42, age * 0.65);
      g = lerp(g, 0.96, age * 0.25);
      b = lerp(b, 0.85, age * 0.3);
    }
  } else if (unit.tech === "fluorescent") {
    if (unit.phase === "preheat") {
      // Warm orange tungsten cathode end-glow
      r = 1.0; g = 0.48; b = 0.16; cct = 1900;
    } else {
      // Slight green mercury-line peak typical of 4100 K triphosphor/halophosphate tubes
      r = 0.88; g = 0.97; b = 0.94; cct = 4100 + unit.cctShift;
      if (lifeFrac > 0.82 && unit.phase === "cycling") {
        // Depleted mercury/argon end-of-life pink-orange glow
        r = 1.0; g = 0.68; b = 0.64;
      }
    }
  }

  unit.rgbR = clamp01(r);
  unit.rgbG = clamp01(g);
  unit.rgbB = clamp01(b);
  unit.effectiveCct = Math.round(cct);
}

export function replaceLamp(unit: LampUnit): void {
  const fresh = createLampUnit(unit.id, unit.tech, (unit.seed + 0x68bc21eb) | 0, unit.domain);
  fresh.installCount = unit.installCount + 1;
  Object.assign(unit, fresh);
}

export function lampPhaseLabel(unit: LampUnit): string {
  switch (unit.phase) {
    case "failed":
      return `FAILED`;
    case "restrike":
      return `RESTRIKE ${Math.ceil(unit.restrike)}s`;
    case "preheat":
      return "PREHEAT";
    case "igniting":
      return "IGNITING";
    case "warming":
      return `WARM ${Math.round(unit.warm * 100)}%`;
    case "cycling":
      return "CYCLING";
    case "derated":
      return "DERATED";
    case "cooling":
      return "COOLING";
    case "on":
      return "ON";
    default:
      return "OFF";
  }
}

export function conditionLabel(unit: LampUnit): string {
  if (unit.failed) return `FAILED (${unit.failed.replace("_", " ")})`;
  const lifeFrac = unit.hours / Math.max(1, failureThresholdHours(unit));
  const lumens = lumenMaintenance(unit) * 100;
  if (lifeFrac > 0.85 || lumens < 70 || unit.activeEmitters < unit.totalEmitters) return "Degraded";
  if (lifeFrac > 0.6 || lumens < 85) return "Aged";
  return "Good";
}

export function estimatedRemainingHours(unit: LampUnit): number {
  if (unit.failed) return 0;
  return Math.max(0, failureThresholdHours(unit) - unit.hours);
}

export function lampCurrentAmps(unit: LampUnit): number {
  if (!unit.energized || unit.failed || unit.phase === "restrike") return 0;
  const spec = getUnitSpec(unit);
  const v = Math.max(1, unit.volts);
  let watts = spec.watts;
  if (!spec.regulated) {
    const r = v / spec.nominalVolts;
    watts *= Math.pow(r, 1.54);
    // Cold filament draws temporary inrush current
    if (unit.warm < 0.25) watts *= 1 + (1 - unit.warm * 4) * 2.4;
  } else if (unit.tech === "xenon" && unit.warm < 0.4) {
    // HID ballast boosts current to ~65 W during initial cold warm-up!
    watts *= 1.85 - unit.warm * 2.1;
  } else if (unit.tech === "led" || unit.tech === "laser") {
    watts *= unit.totalEmitters > 0 ? unit.activeEmitters / unit.totalEmitters : 1;
  }
  return watts / v;
}

export function lampColorHex(unit: LampUnit): number {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  return (c(unit.rgbR) << 16) | (c(unit.rgbG) << 8) | c(unit.rgbB);
}

export function lampColorCss(unit: LampUnit): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  return `rgb(${c(unit.rgbR)}, ${c(unit.rgbG)}, ${c(unit.rgbB)})`;
}

export function kelvinToUnitRgb(kelvin: number): [number, number, number] {
  const k = Math.max(10, Math.min(400, kelvin / 100));
  let r: number, g: number, b: number;
  if (k <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(k) - 161.1195681661;
    b = k <= 19 ? 0 : 138.5177312231 * Math.log(k - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(k - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(k - 60, -0.0755148492);
    b = 255;
  }
  return [clamp01(r / 255), clamp01(g / 255), clamp01(b / 255)];
}

/** Convert CCT to an sRGB hex. */
export function kelvinToRgb(kelvin: number): number {
  const [r, g, b] = kelvinToUnitRgb(kelvin);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  return (c(r) << 16) | (c(g) << 8) | c(b);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
