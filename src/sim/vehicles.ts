// Factory vehicle definitions. All lighting characteristics derive strictly
// from these real-world factory specifications — no arbitrary user overrides.
import { createLampUnit, normalizeLampUnit, type LampUnit, type VehicleLampTech } from "./lamps";

export type OpticType = "fluted-reflector" | "reflector" | "projector" | "multi-reflector" | "laser-projector";
export type BodyStyle = "wagon" | "hatch" | "sedan" | "pickup" | "van" | "suv" | "gt" | "coupe";
export type WheelStyle = "steelie" | "classic" | "alloy5" | "mesh" | "aero" | "sport" | "rally" | "utility";
export type CameraView = "driver" | "bonnet" | "exterior" | "rear" | "lamps" | "orbit";
export type HeadlightMode =
  | "off"
  | "parking"
  | "low"
  | "high"
  | "low_high"
  | "auto";

export interface BeamAssembly {
  tech: VehicleLampTech;
  optic: OpticType;
  /** Bulb socket / lamp code for inspection. */
  bulbCode: string;
  /** Lamp lumens (per side, as installed). */
  lumens: number;
  watts: number;
  cct: number;
  /** Total optical efficiency from lamp to road. */
  efficiency: number;
  /** Peak luminous intensity factor relative to spread. */
  peakFactor: number;
  /** Full cone angle in degrees used by the renderer. */
  coneDegrees: number;
  /** Beam reach classification, metres (derived from optics). */
  reachMeters: number;
  /** Horizontal spread asymmetry: positive kicks to the right (RHT). */
  asymmetry: number;
  cutoff: "sharp" | "soft";
  /** Chromatic cutoff dispersion strength (projectors only). */
  chromaticFringe?: boolean;
  description: string;
}

export interface TailAssembly {
  tech: "incandescent" | "halogen" | "led";
  design: "block" | "cluster" | "strip" | "stacked" | "column" | "ring" | "oled-bar" | "round";
  sequential: boolean;
  tailLumens: number;
  brakeLumens: number;
  chmsl: boolean;
  reverseLumens: number;
  description: string;
}

export interface VehicleSpec {
  id: string;
  name: string;
  category: string;
  year: number;
  body: BodyStyle;
  paint: number;
  paintName: string;
  accentColor: number;
  caliperColor: number;
  wheelStyle: WheelStyle;
  wheelRadius: number;
  dashTheme: "amber" | "green" | "ice" | "oled";
  length: number;
  width: number;
  height: number;
  wheelBase: number;
  headlampY: number;
  eyeHeight: number;
  cgHeight: number;
  /** Drag area Cd * A (m^2). */
  cdA: number;
  driverSide: "left" | "right";
  maxPowerKw: number;
  massKg: number;
  drive: "fwd" | "rwd" | "awd";
  low: BeamAssembly;
  high: BeamAssembly;
  /** True if low and high circuits operate together in LOW + HIGH mode. */
  simultaneousLowHigh: boolean;
  circuitNote: string;
  /** Separate physical chamber for high beam vs dual-filament/bi-xenon single chamber. */
  quadLamp: boolean;
  /** Round headlamp pods vs rectangular/sculpted housing. */
  headlampShape: "round-twin" | "rect-classic" | "sculpted" | "tall" | "slim" | "rally-pod";
  drl: boolean;
  roofMarkers?: boolean;
  fog: boolean;
  fogTech?: "halogen" | "led";
  fogColor?: "white" | "yellow";
  autoHeadlights: boolean;
  parkingLumens: number;
  tail: TailAssembly;
  factoryAimDownPercent: number;
  /** Battery voltage engine off (ACC) vs charging alternator voltage (RUN). */
  batteryVolts: number;
  electricalVolts: number;
}

export const VEHICLES: VehicleSpec[] = [
  {
    id: "classic-1986",
    name: "Valiant 240 Turbo Estate",
    category: "Classic Wagon",
    year: 1986,
    body: "wagon",
    paint: 0x224436,
    paintName: "Nordic Pine Green",
    accentColor: 0xb8bec4,
    caliperColor: 0x5c6066,
    wheelStyle: "classic",
    wheelRadius: 0.33,
    dashTheme: "green",
    length: 4.78,
    width: 1.72,
    height: 1.46,
    wheelBase: 2.64,
    headlampY: 0.78,
    eyeHeight: 1.24,
    cgHeight: 0.54,
    cdA: 0.84,
    driverSide: "left",
    maxPowerKw: 114,
    massKg: 1360,
    drive: "rwd",
    low: {
      tech: "halogen",
      optic: "fluted-reflector",
      bulbCode: "H4 60/55W (P43t)",
      lumens: 1350,
      watts: 55,
      cct: 3050,
      efficiency: 0.52,
      peakFactor: 16,
      coneDegrees: 54,
      reachMeters: 38,
      asymmetry: 0.2,
      cutoff: "soft",
      description: "Fluted-glass parabolic reflector with H4 dipped filament. Warm tungsten-amber fill, gentle vertical lens striations, soft diffuse cutoff.",
    },
    high: {
      tech: "halogen",
      optic: "fluted-reflector",
      bulbCode: "H4 60/55W (P43t)",
      lumens: 1550,
      watts: 60,
      cct: 3100,
      efficiency: 0.56,
      peakFactor: 34,
      coneDegrees: 38,
      reachMeters: 98,
      asymmetry: 0,
      cutoff: "soft",
      description: "Single-chamber H4 high filament through fluted glass; classic broad warm flood beam.",
    },
    simultaneousLowHigh: false,
    circuitNote: "Single H4 envelope thermal interlock — dipped filament disconnects when high beam latches (flash-to-pass energizes briefly).",
    quadLamp: false,
    headlampShape: "rect-classic",
    drl: false,
    fog: true,
    fogTech: "halogen",
    fogColor: "yellow",
    autoHeadlights: false,
    parkingLumens: 6,
    tail: {
      tech: "incandescent",
      design: "block",
      sequential: false,
      tailLumens: 22,
      brakeLumens: 140,
      chmsl: false,
      reverseLumens: 105,
      description: "Segmented horizontal 6-cell incandescent block lamps with classic amber blinkers (pre-CHMSL specification).",
    },
    factoryAimDownPercent: 1.3,
    batteryVolts: 12.1,
    electricalVolts: 13.4,
  },
  {
    id: "compact-1998",
    name: "Aster 1.6 GLi",
    category: "Compact Hatch",
    year: 1998,
    body: "hatch",
    paint: 0x8d949e,
    paintName: "Quartz Silver",
    accentColor: 0x1b1e22,
    caliperColor: 0x62666b,
    wheelStyle: "steelie",
    wheelRadius: 0.32,
    dashTheme: "amber",
    length: 3.92,
    width: 1.68,
    height: 1.42,
    wheelBase: 2.46,
    headlampY: 0.74,
    eyeHeight: 1.2,
    cgHeight: 0.51,
    cdA: 0.67,
    driverSide: "left",
    maxPowerKw: 74,
    massKg: 990,
    drive: "fwd",
    low: {
      tech: "halogen",
      optic: "reflector",
      bulbCode: "H4 60/55W (P43t)",
      lumens: 1500,
      watts: 55,
      cct: 3200,
      efficiency: 0.58,
      peakFactor: 18,
      coneDegrees: 52,
      reachMeters: 44,
      asymmetry: 0.24,
      cutoff: "soft",
      description: "Free-form clear-lens H4 halogen reflector; warm filament output with soft stepped cutoff and generous near-field spill.",
    },
    high: {
      tech: "halogen",
      optic: "reflector",
      bulbCode: "H4 60/55W (P43t)",
      lumens: 1650,
      watts: 60,
      cct: 3200,
      efficiency: 0.62,
      peakFactor: 38,
      coneDegrees: 34,
      reachMeters: 112,
      asymmetry: 0,
      cutoff: "soft",
      description: "H4 main filament in clear multi-surface reflector; broad central hotspot with noticeable alternator voltage response.",
    },
    simultaneousLowHigh: false,
    circuitNote: "Single-relay H4 circuit drops low filament during sustained high beam to prevent quartz overheat.",
    quadLamp: false,
    headlampShape: "sculpted",
    drl: false,
    fog: false,
    autoHeadlights: false,
    parkingLumens: 8,
    tail: {
      tech: "incandescent",
      design: "cluster",
      sequential: false,
      tailLumens: 25,
      brakeLumens: 155,
      chmsl: true,
      reverseLumens: 120,
      description: "Compact wrap-around incandescent clusters with soft-fade amber turn lamps and rear-window CHMSL.",
    },
    factoryAimDownPercent: 1.2,
    batteryVolts: 12.2,
    electricalVolts: 13.6,
  },
  {
    id: "executive-2006",
    name: "Meridian E320 CDI",
    category: "Executive Sedan",
    year: 2006,
    body: "sedan",
    paint: 0x1e242e,
    paintName: "Obsidian Graphite",
    accentColor: 0xc2c8ce,
    caliperColor: 0x767c84,
    wheelStyle: "mesh",
    wheelRadius: 0.34,
    dashTheme: "ice",
    length: 4.86,
    width: 1.82,
    height: 1.45,
    wheelBase: 2.85,
    headlampY: 0.78,
    eyeHeight: 1.22,
    cgHeight: 0.5,
    cdA: 0.63,
    driverSide: "left",
    maxPowerKw: 165,
    massKg: 1690,
    drive: "rwd",
    low: {
      tech: "xenon",
      optic: "projector",
      bulbCode: "D2S 35W (P32d-2)",
      lumens: 3200,
      watts: 35,
      cct: 4300,
      efficiency: 0.68,
      peakFactor: 23,
      coneDegrees: 48,
      reachMeters: 72,
      asymmetry: 0.32,
      cutoff: "sharp",
      chromaticFringe: true,
      description: "D2S bi-xenon ellipsoidal projector with solenoid shutter. Vivid blue-violet HV ignition flash, razor-sharp ECE Z-step cutoff with blue chromatic fringe.",
    },
    high: {
      tech: "xenon",
      optic: "projector",
      bulbCode: "D2S Bi-Xenon + H7 Assist",
      lumens: 3200,
      watts: 35,
      cct: 4300,
      efficiency: 0.7,
      peakFactor: 50,
      coneDegrees: 30,
      reachMeters: 200,
      asymmetry: 0,
      cutoff: "sharp",
      description: "Bi-xenon shutter lifts to expose the full 35 W arc in high beam; regulated ballast unaffected by idle voltage.",
    },
    simultaneousLowHigh: true,
    circuitNote: "Bi-xenon projector maintains wide dipped foreground while solenoid shutter opens the upper high-beam field.",
    quadLamp: true,
    headlampShape: "round-twin",
    drl: false,
    fog: true,
    fogTech: "halogen",
    fogColor: "white",
    autoHeadlights: true,
    parkingLumens: 10,
    tail: {
      tech: "led",
      design: "strip",
      sequential: false,
      tailLumens: 18,
      brakeLumens: 135,
      chmsl: true,
      reverseLumens: 95,
      description: "Instant-response LED light-guide tail/brake bars paired with conventional turn indicators and LED CHMSL.",
    },
    factoryAimDownPercent: 1.0,
    batteryVolts: 12.4,
    electricalVolts: 13.9,
  },
  {
    id: "pickup-2014",
    name: "Titan F-250 Utility",
    category: "Heavy Pickup",
    year: 2014,
    body: "pickup",
    paint: 0x7c2924,
    paintName: "Canyon Crimson",
    accentColor: 0x222529,
    caliperColor: 0x5c6066,
    wheelStyle: "utility",
    wheelRadius: 0.42,
    dashTheme: "ice",
    length: 5.52,
    width: 2.02,
    height: 1.92,
    wheelBase: 3.38,
    headlampY: 1.1,
    eyeHeight: 1.62,
    cgHeight: 0.74,
    cdA: 1.28,
    driverSide: "left",
    maxPowerKw: 224,
    massKg: 2480,
    drive: "awd",
    low: {
      tech: "halogen",
      optic: "projector",
      bulbCode: "H11 55W (PGJ19-2)",
      lumens: 1450,
      watts: 55,
      cct: 3250,
      efficiency: 0.61,
      peakFactor: 20,
      coneDegrees: 52,
      reachMeters: 52,
      asymmetry: 0.25,
      cutoff: "sharp",
      chromaticFringe: false,
      description: "Elevated halogen projector mounted at 1.10 m; cleaner cutoff than open reflectors with classic warm 3250 K filament ramp and voltage sensitivity.",
    },
    high: {
      tech: "halogen",
      optic: "reflector",
      bulbCode: "HB3 / 9005 65W",
      lumens: 1850,
      watts: 65,
      cct: 3300,
      efficiency: 0.66,
      peakFactor: 44,
      coneDegrees: 34,
      reachMeters: 140,
      asymmetry: 0,
      cutoff: "soft",
      description: "Independent HB3 deep-bowl parabolic high-beam chamber with strong long-throw warm hotspot.",
    },
    simultaneousLowHigh: true,
    circuitNote: "Independent dual-chamber H11 + HB3 circuits allow true simultaneous low + high illumination (240 W total front load).",
    quadLamp: true,
    headlampShape: "tall",
    drl: false,
    roofMarkers: true,
    fog: true,
    fogTech: "halogen",
    fogColor: "white",
    autoHeadlights: true,
    parkingLumens: 12,
    tail: {
      tech: "incandescent",
      design: "stacked",
      sequential: false,
      tailLumens: 28,
      brakeLumens: 170,
      chmsl: true,
      reverseLumens: 140,
      description: "Tall vertical incandescent pickup lamp housings with roof-cab CHMSL and five amber cab clearance markers.",
    },
    factoryAimDownPercent: 1.5,
    batteryVolts: 12.3,
    electricalVolts: 14.0,
  },
  {
    id: "van-2016",
    name: "Transit Cargo 350",
    category: "Commercial Van",
    year: 2016,
    body: "van",
    paint: 0xd6dbe0,
    paintName: "Fleet Glacier White",
    accentColor: 0x1d2024,
    caliperColor: 0x55595e,
    wheelStyle: "steelie",
    wheelRadius: 0.37,
    dashTheme: "ice",
    length: 5.42,
    width: 2.0,
    height: 2.34,
    wheelBase: 3.3,
    headlampY: 1.04,
    eyeHeight: 1.76,
    cgHeight: 0.84,
    cdA: 1.48,
    driverSide: "left",
    maxPowerKw: 140,
    massKg: 2320,
    drive: "rwd",
    low: {
      tech: "xenon",
      optic: "projector",
      bulbCode: "D3S 35W Mercury-Free",
      lumens: 3200,
      watts: 35,
      cct: 4350,
      efficiency: 0.67,
      peakFactor: 22,
      coneDegrees: 52,
      reachMeters: 74,
      asymmetry: 0.3,
      cutoff: "sharp",
      chromaticFringe: true,
      description: "High-mounted D3S Xenon HID projector providing crisp 4350 K dipped coverage with elevated cab vantage.",
    },
    high: {
      tech: "halogen",
      optic: "reflector",
      bulbCode: "H1 55W Auxiliary",
      lumens: 1550,
      watts: 55,
      cct: 3200,
      efficiency: 0.64,
      peakFactor: 42,
      coneDegrees: 35,
      reachMeters: 135,
      asymmetry: 0,
      cutoff: "soft",
      description: "Separate H1 warm 3200 K halogen reflector high beam — reveals authentic mixed-color HID/Halogen layering in LOW + HIGH mode!",
    },
    simultaneousLowHigh: true,
    circuitNote: "Mixed-technology dual circuit: regulated 4350 K D3S Xenon stays on alongside instant-flash 3200 K H1 halogen main beam.",
    quadLamp: true,
    headlampShape: "tall",
    drl: true,
    roofMarkers: true,
    fog: true,
    fogTech: "halogen",
    fogColor: "white",
    autoHeadlights: true,
    parkingLumens: 10,
    tail: {
      tech: "halogen",
      design: "column",
      sequential: false,
      tailLumens: 26,
      brakeLumens: 165,
      chmsl: true,
      reverseLumens: 135,
      description: "Full-height vertical barn-door rear lamp columns with roof-mounted high stop lamp.",
    },
    factoryAimDownPercent: 1.4,
    batteryVolts: 12.4,
    electricalVolts: 14.1,
  },
  {
    id: "ev-2020",
    name: "Voltaris Model Y LR",
    category: "Electric Crossover",
    year: 2020,
    body: "suv",
    paint: 0xdce1e7,
    paintName: "Pearl Silver-White",
    accentColor: 0x16191e,
    caliperColor: 0x3b424d,
    wheelStyle: "aero",
    wheelRadius: 0.37,
    dashTheme: "oled",
    length: 4.74,
    width: 1.88,
    height: 1.62,
    wheelBase: 2.89,
    headlampY: 0.88,
    eyeHeight: 1.38,
    cgHeight: 0.56,
    cdA: 0.62,
    driverSide: "left",
    maxPowerKw: 268,
    massKg: 1920,
    drive: "awd",
    low: {
      tech: "led",
      optic: "multi-reflector",
      bulbCode: "6-Die SMD Matrix LED",
      lumens: 2600,
      watts: 24,
      cct: 5700,
      efficiency: 0.74,
      peakFactor: 24,
      coneDegrees: 52,
      reachMeters: 76,
      asymmetry: 0.34,
      cutoff: "sharp",
      description: "Multi-emitter 6-die LED low beam with faceted micro-reflectors; instant switching, flat wide shelf, individual emitter degradation.",
    },
    high: {
      tech: "led",
      optic: "reflector",
      bulbCode: "6-Die LED High Module",
      lumens: 3000,
      watts: 30,
      cct: 5700,
      efficiency: 0.74,
      peakFactor: 54,
      coneDegrees: 28,
      reachMeters: 230,
      asymmetry: 0,
      cutoff: "sharp",
      description: "Dedicated instant-on LED high-beam reflectors with crisp central hotspot and constant-current regulation.",
    },
    simultaneousLowHigh: true,
    circuitNote: "Independent constant-current buck drivers operate dipped and main LED arrays simultaneously at 54 W per headlamp.",
    quadLamp: true,
    headlampShape: "slim",
    drl: true,
    fog: true,
    fogTech: "led",
    fogColor: "white",
    autoHeadlights: true,
    parkingLumens: 12,
    tail: {
      tech: "led",
      design: "ring",
      sequential: true,
      tailLumens: 18,
      brakeLumens: 145,
      chmsl: true,
      reverseLumens: 115,
      description: "C-ring LED signature tail lamps with crisp sequential amber LED indicators and hatch spoiler CHMSL.",
    },
    factoryAimDownPercent: 0.9,
    batteryVolts: 12.8,
    electricalVolts: 14.2,
  },
  {
    id: "laser-gt-2022",
    name: "Aurelius R8 LM",
    category: "Laser GT Coupe",
    year: 2022,
    body: "gt",
    paint: 0x26569e,
    paintName: "Ascari Cobalt Blue",
    accentColor: 0x111318,
    caliperColor: 0xc92a2a,
    wheelStyle: "sport",
    wheelRadius: 0.35,
    dashTheme: "oled",
    length: 4.54,
    width: 1.96,
    height: 1.26,
    wheelBase: 2.66,
    headlampY: 0.68,
    eyeHeight: 1.07,
    cgHeight: 0.42,
    cdA: 0.64,
    driverSide: "left",
    maxPowerKw: 382,
    massKg: 1580,
    drive: "rwd",
    low: {
      tech: "led",
      optic: "projector",
      bulbCode: "6-Die LED Bi-Projector",
      lumens: 2850,
      watts: 26,
      cct: 5900,
      efficiency: 0.76,
      peakFactor: 25,
      coneDegrees: 50,
      reachMeters: 80,
      asymmetry: 0.36,
      cutoff: "sharp",
      chromaticFringe: true,
      description: "Low-slung LED optical projector with crisp dispersion fringe; wide neutral-white foreground.",
    },
    high: {
      tech: "laser",
      optic: "laser-projector",
      bulbCode: "3×450nm Laser-Phosphor",
      lumens: 4200,
      watts: 32,
      cct: 6000,
      efficiency: 0.82,
      peakFactor: 118,
      coneDegrees: 20,
      reachMeters: 540,
      asymmetry: 0,
      cutoff: "sharp",
      chromaticFringe: true,
      description: "Triple 450 nm blue laser diodes focused onto remote Ce:YAG phosphor inside a specialized projector; extreme long-range punch with active thermal protection.",
    },
    simultaneousLowHigh: true,
    circuitNote: "LED dipped projector remains active to anchor foreground width while the remote-phosphor laser spot projector reaches past 500 m.",
    quadLamp: true,
    headlampShape: "slim",
    drl: true,
    fog: false,
    autoHeadlights: true,
    parkingLumens: 14,
    tail: {
      tech: "led",
      design: "oled-bar",
      sequential: true,
      tailLumens: 22,
      brakeLumens: 165,
      chmsl: true,
      reverseLumens: 120,
      description: "Full-width segmented OLED-style LED rear light bar with sweeping sequential indicators and engine-deck CHMSL.",
    },
    factoryAimDownPercent: 0.8,
    batteryVolts: 12.9,
    electricalVolts: 14.4,
  },
  {
    id: "rally-2024",
    name: "Stratos WRC-S",
    category: "Rally Sport Coupe",
    year: 2024,
    body: "coupe",
    paint: 0xc88a1c,
    paintName: "Tarmac Ochre Gold",
    accentColor: 0x14171c,
    caliperColor: 0xf59f00,
    wheelStyle: "rally",
    wheelRadius: 0.35,
    dashTheme: "amber",
    length: 4.22,
    width: 1.88,
    height: 1.38,
    wheelBase: 2.58,
    headlampY: 0.77,
    eyeHeight: 1.18,
    cgHeight: 0.47,
    cdA: 0.74,
    driverSide: "left",
    maxPowerKw: 295,
    massKg: 1320,
    drive: "awd",
    low: {
      tech: "led",
      optic: "projector",
      bulbCode: "Matrix LED Quad-Pod",
      lumens: 2700,
      watts: 25,
      cct: 5600,
      efficiency: 0.75,
      peakFactor: 24,
      coneDegrees: 54,
      reachMeters: 78,
      asymmetry: 0.34,
      cutoff: "sharp",
      chromaticFringe: true,
      description: "Wide-angle motorsport LED projector tuned for tight winding roads with sharp corner illumination.",
    },
    high: {
      tech: "laser",
      optic: "laser-projector",
      bulbCode: "Laser + Auxiliary Rally Pod",
      lumens: 4500,
      watts: 38,
      cct: 5800,
      efficiency: 0.8,
      peakFactor: 96,
      coneDegrees: 26,
      reachMeters: 460,
      asymmetry: 0,
      cutoff: "sharp",
      description: "Bumper-mounted quad rally pod with laser-phosphor spot cores and wider peripheral stage fill.",
    },
    simultaneousLowHigh: true,
    circuitNote: "Heavy-duty dual-bus rally relay keeps dipped projectors lit together with the quad laser-assisted bonnet pod.",
    quadLamp: true,
    headlampShape: "rally-pod",
    drl: true,
    fog: true,
    fogTech: "led",
    fogColor: "yellow",
    autoHeadlights: true,
    parkingLumens: 12,
    tail: {
      tech: "led",
      design: "round",
      sequential: true,
      tailLumens: 20,
      brakeLumens: 160,
      chmsl: true,
      reverseLumens: 125,
      description: "Twin motorsport round LED afterburner rings with sweeping sequential outer indicator bars and wing CHMSL.",
    },
    factoryAimDownPercent: 0.9,
    batteryVolts: 12.8,
    electricalVolts: 14.3,
  },
];

export function getVehicle(id: string): VehicleSpec {
  return VEHICLES.find((v) => v.id === id) ?? VEHICLES[0];
}

export function beamCandela(beam: BeamAssembly, lumenFactor: number): number {
  return beam.lumens * lumenFactor * beam.efficiency * beam.peakFactor;
}

/** Independently tracked bulb units for every vehicle lighting circuit. */
export interface VehicleLampState {
  lowLeft: LampUnit;
  lowRight: LampUnit;
  highLeft: LampUnit;
  highRight: LampUnit;
  fogLeft: LampUnit | null;
  fogRight: LampUnit | null;
  parkingLeft: LampUnit;
  parkingRight: LampUnit;
  tailLeft: LampUnit;
  tailRight: LampUnit;
  brakeLeft: LampUnit;
  brakeRight: LampUnit;
  turnLeft: LampUnit;
  turnRight: LampUnit;
  reverseLeft: LampUnit;
  reverseRight: LampUnit;
  chmsl: LampUnit | null;
}

export const VEHICLE_LAMP_LABELS: Record<keyof VehicleLampState, string> = {
  lowLeft: "Low Beam (Left)",
  lowRight: "Low Beam (Right)",
  highLeft: "High Beam (Left)",
  highRight: "High Beam (Right)",
  fogLeft: "Front Fog (Left)",
  fogRight: "Front Fog (Right)",
  parkingLeft: "Parking Lamp (Left)",
  parkingRight: "Parking Lamp (Right)",
  tailLeft: "Tail Lamp (Left)",
  tailRight: "Tail Lamp (Right)",
  brakeLeft: "Brake Lamp (Left)",
  brakeRight: "Brake Lamp (Right)",
  turnLeft: "Turn Signal (Left)",
  turnRight: "Turn Signal (Right)",
  reverseLeft: "Reverse Lamp (Left)",
  reverseRight: "Reverse Lamp (Right)",
  chmsl: "Center Stop (CHMSL)",
};

export function createVehicleLampState(vehicle: VehicleSpec, seed: number): VehicleLampState {
  const tailTech = vehicle.tail.tech === "halogen" ? "halogen" : vehicle.tail.tech === "led" ? "led" : "incandescent";
  const fogTech = vehicle.fogTech === "led" ? "led" : "halogen";
  const parkTech = vehicle.drl || tailTech === "led" ? "led" : "incandescent";
  const indTech = vehicle.tail.sequential ? "led" : "incandescent";
  return {
    lowLeft: createLampUnit(`${vehicle.id}-low-l`, vehicle.low.tech, seed ^ 0x1101, "vehicle"),
    lowRight: createLampUnit(`${vehicle.id}-low-r`, vehicle.low.tech, seed ^ 0x1197, "vehicle"),
    highLeft: createLampUnit(`${vehicle.id}-high-l`, vehicle.high.tech, seed ^ 0x2203, "vehicle"),
    highRight: createLampUnit(`${vehicle.id}-high-r`, vehicle.high.tech, seed ^ 0x228b, "vehicle"),
    fogLeft: vehicle.fog ? createLampUnit(`${vehicle.id}-fog-l`, fogTech, seed ^ 0x3305, "vehicle") : null,
    fogRight: vehicle.fog ? createLampUnit(`${vehicle.id}-fog-r`, fogTech, seed ^ 0x337d, "vehicle") : null,
    parkingLeft: createLampUnit(`${vehicle.id}-park-l`, parkTech, seed ^ 0x4407, "vehicle"),
    parkingRight: createLampUnit(`${vehicle.id}-park-r`, parkTech, seed ^ 0x446f, "vehicle"),
    tailLeft: createLampUnit(`${vehicle.id}-tail-l`, tailTech, seed ^ 0x5509, "vehicle"),
    tailRight: createLampUnit(`${vehicle.id}-tail-r`, tailTech, seed ^ 0x5561, "vehicle"),
    brakeLeft: createLampUnit(`${vehicle.id}-brake-l`, tailTech, seed ^ 0x660b, "vehicle"),
    brakeRight: createLampUnit(`${vehicle.id}-brake-r`, tailTech, seed ^ 0x6653, "vehicle"),
    turnLeft: createLampUnit(`${vehicle.id}-turn-l`, indTech, seed ^ 0x770d, "vehicle"),
    turnRight: createLampUnit(`${vehicle.id}-turn-r`, indTech, seed ^ 0x7745, "vehicle"),
    reverseLeft: createLampUnit(`${vehicle.id}-rev-l`, tailTech, seed ^ 0x880f, "vehicle"),
    reverseRight: createLampUnit(`${vehicle.id}-rev-r`, tailTech, seed ^ 0x8837, "vehicle"),
    chmsl: vehicle.tail.chmsl ? createLampUnit(`${vehicle.id}-chmsl`, tailTech === "led" ? "led" : "incandescent", seed ^ 0xaa13, "vehicle") : null,
  };
}

/** Migrate v1 single-bulb saves or normalize v2 independent L/R bulb saves. */
export function normalizeVehicleLampState(
  vehicle: VehicleSpec,
  raw: Record<string, Partial<LampUnit> | null> | undefined,
  seed: number,
): VehicleLampState {
  const base = createVehicleLampState(vehicle, seed);
  if (!raw) return base;
  const legacyPair: [keyof VehicleLampState, string][] = [
    ["lowLeft", "low"],
    ["lowRight", "low"],
    ["highLeft", "high"],
    ["highRight", "high"],
    ["fogLeft", "fog"],
    ["fogRight", "fog"],
    ["parkingLeft", "parking"],
    ["parkingRight", "parking"],
    ["tailLeft", "tail"],
    ["tailRight", "tail"],
    ["brakeLeft", "brake"],
    ["brakeRight", "brake"],
    ["reverseLeft", "reverse"],
    ["reverseRight", "reverse"],
  ];
  const record = base as unknown as Record<string, LampUnit | null>;
  for (const key of Object.keys(base) as (keyof VehicleLampState)[]) {
    if (record[key] === null) continue;
    const direct = raw[key];
    if (direct) {
      record[key] = normalizeLampUnit(direct, "vehicle");
      continue;
    }
    const fallback = legacyPair.find(([k]) => k === key)?.[1];
    if (fallback && raw[fallback]) {
      const migrated = normalizeLampUnit(
        { ...raw[fallback], id: record[key]!.id, seed: (raw[fallback]!.seed ?? seed) ^ (key.endsWith("Right") ? 0x99 : 0) },
        "vehicle",
      );
      record[key] = migrated;
    }
  }
  return base;
}
