// Dynamic bicycle-model vehicle physics, third generation — full powertrain
// + tyre rework.
//
// Powertrain: torque-curve engine with idle governor and rev limiter, six-
// ratio automatic gearbox with kickdown, shift torque-cut and final drive.
// Wheel torque is converted to axle force through the driveline efficiency.
//
// Tyres: slip angles filtered through a relaxation length, a Pacejka-style
// sine curve (progressive build-up, saturated peak, gentle post-peak) and
// combined-slip friction-ellipse limiting. Longitudinal load transfer plus
// aerodynamic downforce shape the normal loads; the handbrake locks the rear
// axle into a low-grip regime so the car rotates. Low-speed motion blends
// into the kinematic bicycle model so parking manoeuvres stay stable, and a
// speed-sensitive steering rack keeps highway inputs small.
//
// Vehicle frame: +x forward, +y to the driver's right, +yaw rate turning
// right.
import type { BodyStyle } from "./vehicles";

export type Gear = "P" | "R" | "N" | "D";

export interface CarPhysicsSpec {
  massKg: number;
  wheelBase: number;
  maxPowerKw: number;
  body: BodyStyle;
  drive: "fwd" | "rwd" | "awd";
  cgHeight?: number;
  cdA?: number;
  wheelRadius?: number;
}

export interface CarControls {
  throttle: number;
  brake: number;
  steer: number;
  handbrake?: boolean;
}

export interface SurfaceState {
  /** Tyre/road friction coefficient. */
  mu: number;
  /** Rolling resistance coefficient. */
  crr: number;
  /** Extra speed-proportional drag (grass, gravel). */
  drag: number;
  offroad: boolean;
  name: string;
}

export const ROAD_SURFACE: SurfaceState = { mu: 1.06, crr: 0.013, drag: 0, offroad: false, name: "Dry asphalt" };
export const WET_ROAD_SURFACE: SurfaceState = { mu: 0.72, crr: 0.015, drag: 0, offroad: false, name: "Wet asphalt" };
export const GRASS_SURFACE: SurfaceState = { mu: 0.52, crr: 0.085, drag: 1.7, offroad: true, name: "Grass / gravel" };

const G = 9.81;
const AIR_DENSITY = 1.225;

/** Automatic gearbox: reverse, neutral, six forward ratios + final drive. */
const GEAR_RATIOS = [3.55, 2.32, 1.68, 1.26, 1.0, 0.82, 0.68];
const FINAL_DRIVE = 3.54;
const DRIVELINE_EFF = 0.92;
const SHIFT_TIME = 0.22; // s of torque cut on upshift
const DOWNSHIFT_TIME = 0.14;

interface GearboxState {
  index: number; // 1..6 in D, -1 in R, 0 in N/P
  target: number;
  shiftTimer: number;
  pendingIndex: number;
}

export class CarPhysics {
  vx = 0; // longitudinal velocity, +forward
  vy = 0; // lateral velocity, +right
  yawRate = 0; // rad/s, +right
  steer = 0; // road-wheel angle, +right
  ax = 0; // longitudinal acceleration, body axis
  ay = 0; // lateral (centripetal) acceleration, +right
  slipFront = 0;
  slipRear = 0;
  wheelSpin = 0;
  rpm = 900;
  surface: SurfaceState = ROAD_SURFACE;

  /** Sprung-mass suspension states: + = nose up / right side up (lean left). */
  suspPitch = 0;
  suspRoll = 0;
  /** Anti-lock braking currently modulating the pedal. */
  absActive = false;

  /** Active forward gear number (1..6), 0 for N/P, -1 for R. */
  gearIndex = 0;
  /** Seconds remaining of the current torque-cut shift (0 = engaged). */
  shiftTimer = 0;
  /** Instantaneous engine crank torque, Nm (telemetry / sound). */
  engineTorqueNm = 0;

  private gearbox: GearboxState = { index: 1, target: 1, shiftTimer: 0, pendingIndex: 1 };
  private alphaF = 0; // relaxed slip angles
  private alphaR = 0;
  private a: number;
  private b: number;
  private h: number;
  private cdA: number;
  private clA: number;
  private wheelRadius: number;
  private iz: number;
  private cf: number;
  private cr: number;
  private bfB: number;
  private crB: number;
  private maxSteerLow: number;
  private maxBrake: number;
  private peakTorqueNm: number;
  private idleRpm = 780;
  private redlineRpm = 6600;
  private limiterRpm = 7150;
  private suspPitchV = 0;
  private suspRollV = 0;
  private suspK: number;
  private suspC: number;
  private suspSoft = 1;
  private absPulse = 0;

  constructor(private spec: CarPhysicsSpec) {
    const { massKg: m, wheelBase: L } = spec;
    const isFrontHeavy = spec.body === "pickup" || spec.body === "van" || spec.drive === "fwd";
    const isMidEngine = spec.body === "gt";
    this.a = L * (isMidEngine ? 0.54 : isFrontHeavy ? 0.44 : 0.47);
    this.b = L - this.a;
    this.h =
      spec.cgHeight ??
      (spec.body === "van"
        ? 0.84
        : spec.body === "pickup"
          ? 0.74
          : spec.body === "suv"
            ? 0.6
            : spec.body === "gt"
              ? 0.42
              : 0.52);
    this.cdA = spec.cdA ?? 0.68;
    this.clA = spec.body === "gt" ? 0.55 : spec.body === "coupe" ? 0.34 : 0.18;
    this.wheelRadius = spec.wheelRadius ?? 0.34;
    this.iz = m * L * L * (spec.body === "van" || spec.body === "pickup" ? 0.29 : spec.body === "gt" ? 0.21 : 0.25);
    // Cornering stiffness (N/rad). Rear slightly stiffer for predictable understeer balance.
    const sporty = spec.body === "gt" || spec.body === "coupe";
    const utility = spec.body === "van" || spec.body === "pickup";
    this.cf = m * (sporty ? 62 : utility ? 48 : 56);
    this.cr = m * (sporty ? 72 : utility ? 59 : 66);
    // Pacejka stiffness factors derived from the cornering stiffnesses
    // (rear-stiffer setup keeps the familiar mild-understeer balance).
    this.bfB = 8.6 * (this.cf / (m * 58));
    this.crB = 8.6 * (this.cr / (m * 58));
    this.maxSteerLow = ((L < 2.6 ? 35 : L > 3.1 ? 34 : 32) * Math.PI) / 180;
    this.maxBrake = (sporty ? 1.42 : utility ? 1.16 : 1.32) * m * G;
    // Peak crank torque: power-derived with a diesel-ish low-rev bias.
    const powerW = spec.maxPowerKw * 1000;
    this.peakTorqueNm = Math.max(90, (powerW / 4700) * 9.55 * (sporty ? 1.06 : utility ? 1.18 : 1.1));
    this.redlineRpm = sporty ? 7000 : utility ? 5200 : 6400;
    this.limiterRpm = this.redlineRpm + 450;
    this.idleRpm = utility ? 680 : 780;
    if (spec.body === "gt" || spec.body === "coupe") this.idleRpm = 850;
    // Suspension: soft utility springs, firm sports springs (~1 Hz ride).
    const soft = utility ? 1.45 : sporty ? 0.72 : 1;
    this.suspSoft = soft;
    this.suspK = 42 / soft;
    this.suspC = 2 * Math.sqrt(this.suspK) * 0.62;
  }

  get speed(): number {
    return this.vx;
  }

  get lateralG(): number {
    return this.ay / G;
  }

  get longitudinalG(): number {
    return this.ax / G;
  }

  /** True while the gearbox is cutting torque to change ratio. */
  get shifting(): boolean {
    return this.gearbox.shiftTimer > 0;
  }

  reset(vx = 0): void {
    this.vx = vx;
    this.vy = 0;
    this.yawRate = 0;
    this.steer = 0;
    this.ax = 0;
    this.ay = 0;
    this.alphaF = 0;
    this.alphaR = 0;
    this.suspPitch = 0;
    this.suspRoll = 0;
    this.suspPitchV = 0;
    this.suspRollV = 0;
    this.absActive = false;
    this.gearbox = { index: 1, target: 1, shiftTimer: 0, pendingIndex: 1 };
    this.gearIndex = 0;
    this.shiftTimer = 0;
  }

  /** Advance the chassis by dt seconds using 120 Hz sub-steps. */
  step(dt: number, input: CarControls, gear: Gear, surface: SurfaceState, engineRunning = true): void {
    if (dt <= 0) return;
    this.surface = surface;
    const steps = Math.max(1, Math.min(12, Math.ceil(dt / (1 / 120))));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) this.integrate(h, input, gear, engineRunning);
    this.stepPowertrain(dt, input, gear, engineRunning);
    this.shiftTimer = this.gearbox.shiftTimer;
    this.gearIndex = gear === "D" ? this.gearbox.index : gear === "R" ? -1 : 0;
    this.rpm = engineRunning ? this.rpm : 0;
    this.engineTorqueNm = engineRunning ? this.engineTorqueNm : 0;
  }

  // ---------------------------------------------------------------- powertrain

  /** Crank torque at rpm for wide-open throttle (Nm). */
  private maxTorqueAt(rpm: number): number {
    const t = Math.max(0, Math.min(1, (rpm - this.idleRpm * 0.6) / 900));
    const peakRpm = this.redlineRpm * 0.55;
    const shape = 1 - 0.42 * Math.pow(Math.max(0, (rpm - peakRpm) / (this.limiterRpm - peakRpm)), 2.2);
    const lowRise = 0.62 + 0.38 * Math.sin((Math.min(rpm, peakRpm) / peakRpm) * (Math.PI / 2));
    return this.peakTorqueNm * t * shape * lowRise;
  }

  /** Pumping / friction losses the engine applies when coasting (Nm). */
  private dragTorqueAt(rpm: number): number {
    return 8 + (rpm / this.limiterRpm) * 34;
  }

  private stepPowertrain(dt: number, input: CarControls, gear: Gear, engineRunning: boolean): void {
    const gb = this.gearbox;
    if (!engineRunning) {
      // Engine off: rpm spins down, no shifts, torque is zero.
      this.rpm += (0 - this.rpm) * Math.min(1, dt * 2.2);
      gb.shiftTimer = 0;
      return;
    }

    // Selector state: P/N free-rev, R uses reverse ratio, D uses the ladder.
    if (gear === "P" || gear === "N") {
      gb.index = 0;
      gb.shiftTimer = 0;
    } else if (gear === "R") {
      gb.index = -1;
      gb.shiftTimer = 0;
    } else if (gb.shiftTimer > 0) {
      gb.shiftTimer = Math.max(0, gb.shiftTimer - dt);
      if (gb.shiftTimer === 0) gb.index = gb.pendingIndex;
    } else if (gb.index < 1) {
      gb.index = 1;
    }

    // Automatic upshift/downshift logic (only in D).
    if (gear === "D" && gb.shiftTimer <= 0) {
      const rpm = this.rpm;
      const throttle = Math.max(0, Math.min(1, input.throttle));
      const upRpm = this.redlineRpm * (throttle > 0.75 ? 1.0 : 0.82);
      const downRpm = this.redlineRpm * 0.34;
      if (rpm > upRpm && gb.index < GEAR_RATIOS.length - 1) {
        gb.pendingIndex = gb.index + 1;
        gb.shiftTimer = SHIFT_TIME;
      } else if (
        gb.index > 1 &&
        (rpm < downRpm || (throttle > 0.72 && rpm < this.redlineRpm * 0.58 && gb.index > 2))
      ) {
        gb.pendingIndex = gb.index - 1;
        gb.shiftTimer = DOWNSHIFT_TIME;
      }
    }

    // Engine speed: follows the driveline through the engaged ratio with
    // inertia; free-revs toward the throttle target in N/P.
    const wheelRps = Math.abs(this.vx) / (2 * Math.PI * this.wheelRadius);
    const ratio = gear === "R" ? GEAR_RATIOS[0] : gear === "D" ? GEAR_RATIOS[Math.max(0, gb.index - 1)] ?? GEAR_RATIOS[0] : 0;
    const coupledRpm = this.idleRpm + wheelRps * ratio * FINAL_DRIVE * 60;
    let targetRpm: number;
    if (gear === "P" || gear === "N") {
      targetRpm = this.idleRpm + Math.max(0, Math.min(1, input.throttle)) * (this.limiterRpm - this.idleRpm - 400);
    } else if (coupledRpm < this.idleRpm) {
      // Clutch slip at standstill: engine idles, not dragged to zero.
      targetRpm = this.idleRpm + Math.max(0, Math.min(1, input.throttle)) * 1800;
    } else {
      targetRpm = Math.min(this.limiterRpm, coupledRpm);
    }
    const rpmRate = gear === "P" || gear === "N" ? 5.2 : 7.5;
    this.rpm += (targetRpm - this.rpm) * Math.min(1, dt * rpmRate);
    if (this.rpm > this.limiterRpm) {
      // Rev limiter: hard cut with decay.
      this.rpm = this.limiterRpm - 120;
      this.engineTorqueNm = 0;
    }
  }

  private engineTorque(gear: Gear, throttleIn: number, engineRunning: boolean): number {
    if (!engineRunning) return 0;
    const throttle = Math.max(0, Math.min(1, throttleIn));
    const wot = this.maxTorqueAt(this.rpm);
    const drag = this.dragTorqueAt(this.rpm);
    let t: number;
    if (gear === "P" || gear === "N") {
      // Free-revving: enough torque to hold the rpm target against losses.
      t = throttle * wot;
    } else {
      // Engine braking only bites once the car is rolling (the clutch slips
      // near standstill so a stopped car cannot be pushed backwards).
      const brakeGate = clamp((Math.abs(this.vx) - 0.25) / 1.5, 0, 1);
      t = throttle * wot - (1 - throttle) * drag * brakeGate;
    }
    // Torque cut during shifts.
    if (this.gearbox.shiftTimer > 0) t *= 0.12;
    this.engineTorqueNm = t;
    return t;
  }

  // ---------------------------------------------------------------- integration

  private integrate(dt: number, input: CarControls, gear: Gear, engineRunning: boolean): void {
    const m = this.spec.massKg;
    const L = this.spec.wheelBase;
    const { mu, crr, drag } = this.surface;
    const vAbs = Math.abs(this.vx);

    // --- Steering rack: speed-sensitive ratio, rate limited, caster self-centring.
    const steerLimit = this.maxSteerLow / (1 + Math.pow(vAbs / 22, 2) * 5.2);
    let target = input.steer * steerLimit;
    let rate: number;
    if (Math.abs(input.steer) < 0.01) {
      target = 0;
      rate = 1.4 + Math.min(4.5, vAbs * 0.4);
    } else {
      rate = 2.6 + 2.4 / (1 + vAbs * 0.09);
    }
    this.steer += clamp(target - this.steer, -rate * dt, rate * dt);
    const cosD = Math.cos(this.steer);
    const sinD = Math.sin(this.steer);

    // --- Normal loads: static split + longitudinal transfer + aero downforce.
    const transfer = (m * this.ax * this.h) / L;
    const downforce = 0.5 * AIR_DENSITY * this.clA * this.vx * this.vx;
    const fzF = Math.max(300, (m * G * this.b) / L - transfer + downforce * 0.46);
    const fzR = Math.max(300, (m * G * this.a) / L + transfer + downforce * 0.54);

    // --- Slip angles, filtered through the tyre relaxation length.
    const vxS = vAbs < 0.5 ? (this.vx < 0 ? -0.5 : 0.5) : this.vx;
    const alphaFG = Math.atan2(this.vy + this.a * this.yawRate, vxS) - this.steer;
    const alphaRG = Math.atan2(this.vy - this.b * this.yawRate, vxS);
    const kRelax = Math.min(1, (vAbs * dt) / 0.35);
    this.alphaF += (alphaFG - this.alphaF) * kRelax;
    this.alphaR += (alphaRG - this.alphaR) * kRelax;
    this.slipFront = this.alphaF;
    this.slipRear = this.alphaR;

    // --- Driveline: engine torque through the engaged ratio.
    const driveF = this.spec.drive === "rwd" ? 0 : this.spec.drive === "awd" ? 0.5 : 1;
    const driveR = 1 - driveF;
    let fxF = 0;
    let fxR = 0;
    const throttle = engineRunning ? Math.max(0, Math.min(1, input.throttle)) : 0;
    const gb = this.gearbox;
    const ratio = gear === "R" ? GEAR_RATIOS[0] : gear === "D" ? GEAR_RATIOS[Math.max(0, gb.index - 1)] ?? GEAR_RATIOS[0] : 0;
    const te = this.engineTorque(gear, throttle, engineRunning);
    if (ratio > 0 && (gear === "D" || gear === "R")) {
      const direction = gear === "R" ? -1 : 1;
      // Anti-stall clutch: below ~8 km/h in gear the driveline slips, so the
      // car creeps smoothly instead of jerking on the idle torque.
      const clutch = clamp(vAbs / 2.4 + 0.22, 0, 1);
      const fDrive = ((te * ratio * FINAL_DRIVE * DRIVELINE_EFF) / this.wheelRadius) * direction * clutch;
      fxF += fDrive * driveF;
      fxR += fDrive * driveR;
    }
    // Service brakes: 64/36 front/rear split with electronic brakeforce
    // distribution — under hard deceleration the bias shifts further forward
    // so the rear axle keeps its lateral grip and the car stays planted.
    // Anti-lock modulates the demand around ~85% of the axle cap so the
    // tyre never saturates: shorter stops and the car stays steerable.
    const brake = Math.max(0, Math.min(1, input.brake));
    if (brake > 0 && vAbs > 0.02) {
      const absOn = brake > 0.55 && vAbs > 2.6;
      this.absPulse += dt * 36;
      const mod = absOn ? 0.7 + 0.3 * (0.5 + 0.5 * Math.sin(this.absPulse)) : 1;
      this.absActive = absOn;
      const fBrake = brake * mod * this.maxBrake;
      const s = Math.sign(this.vx);
      const decelShift = 0.1 * Math.max(0, Math.min(1, Math.abs(this.ax) / 8));
      fxF -= s * fBrake * (0.64 + decelShift);
      fxR -= s * fBrake * (0.36 - decelShift);
    } else {
      this.absActive = false;
    }
    // Handbrake: locks the rear axle (overspeeds rear slip for rotation).
    const hb = Boolean(input.handbrake);
    if (hb && vAbs > 0.02) {
      fxR -= Math.sign(this.vx) * mu * fzR * 0.95;
    }
    // Resistances.
    const rr = crr * m * G * Math.tanh(this.vx * 2.2);
    const aero = 0.5 * AIR_DENSITY * this.cdA * this.vx * Math.abs(this.vx);
    const surfaceDrag = drag * this.vx * m * 0.05;
    fxF -= rr * 0.5 + aero * 0.5 + surfaceDrag * 0.5;
    fxR -= rr * 0.5 + aero * 0.5 + surfaceDrag * 0.5;

    // --- Friction circle per axle, then Pacejka-style lateral response with
    // combined-slip ellipse limiting. Grip is load-sensitive: heavily
    // loaded tyres run at a lower coefficient (real tyre behaviour), which
    // softens the limit when weight transfers hard.
    const loadSens = (fz: number) => 1 - 0.000032 * Math.max(0, fz - m * G * 0.5);
    const capF = mu * loadSens(fzF) * fzF;
    const capR = mu * loadSens(fzR) * fzR * (hb ? 0.62 : 1);
    const driveCapScale = Math.abs(this.steer) > 0.04 && brake < 0.1 ? 0.88 : 0.96;
    fxF = clamp(fxF, -capF, capF * driveCapScale);
    fxR = clamp(fxR, -capR, capR * driveCapScale);
    let fyF = this.pacejka(this.alphaF, capF, this.bfB);
    let fyR = this.pacejka(this.alphaR, capR, this.crB);
    // Combined slip: longitudinal demand eats into lateral capacity. The
    // rear floor is higher so braking in a corner loads the front axle's
    // slip budget first instead of snapping the tail out.
    const usedF = Math.abs(fxF) / (capF + 1e-3);
    const usedR = Math.abs(fxR) / (capR + 1e-3);
    fyF *= Math.sqrt(Math.max(0.12, 1 - usedF * usedF));
    fyR *= Math.sqrt(Math.max(0.26, 1 - usedR * usedR));
    // High-speed stabilising margin.
    const latLoss = 1 - 0.16 * Math.min(1.25, Math.abs(this.vx * this.yawRate) / G);
    fyF *= latLoss;
    fyR *= latLoss;

    // --- Low-speed kinematic blend (parking stability).
    let blend = 0;
    if (vAbs < 2.2) {
      blend = 1 - vAbs / 2.2;
      fyF *= 1 - blend;
      fyR *= 1 - blend;
      const kinematicYaw = (this.vx / L) * Math.tan(this.steer);
      this.yawRate += (kinematicYaw - this.yawRate) * blend * 0.5;
    }

    // --- Equations of motion.
    const fxTotal = fxF + fxR - fyF * sinD;
    const fyTotal = fyF * cosD + fyR;
    const axN = fxTotal / m + this.vy * this.yawRate;
    const dvy = fyTotal / m - this.vx * this.yawRate;
    if (blend < 1) this.yawRate += ((this.a * fyF * cosD - this.b * fyR) / this.iz) * dt;

    // Stability assist: damp yaw toward the steering-requested rate so
    // braking mid-corner cannot break the tail loose. Passive when the
    // handbrake is held — deliberate drifts stay available.
    if (!hb && blend < 1 && vAbs > 4) {
      const yawTarget = (this.vx / L) * Math.tan(this.steer);
      const err = this.yawRate - yawTarget;
      if (Math.abs(err) > 0.09) {
        this.yawRate -= clamp(err * 2.6 * dt, -0.16, 0.16);
        this.vy *= 1 - Math.min(0.3, dt * 1.4);
      }
    }

    this.vx += axN * dt;
    this.vy += dvy * dt;

    // --- Stops and holds.
    if ((brake > 0.45 || hb) && Math.abs(this.vx) < 0.14) this.vx = 0;
    if (gear === "P") {
      const hold = Math.max(0, 1 - dt * 7);
      this.vx *= hold;
      this.vy *= hold;
      this.yawRate *= hold;
    }
    this.vy *= 1 - Math.min(0.25, dt * 0.8);
    this.yawRate *= 1 - Math.min(0.15, dt * 0.5);

    this.ax = axN;
    this.ay = this.vx * this.yawRate;
    this.wheelSpin = this.vx / this.wheelRadius;

    // --- Sprung-mass suspension: pitch (accel/brake dive & squat) and roll
    // (cornering lean) spring toward the load-transfer targets. Soft utility
    // bodies lean more, sports cars stay flat.
    const softness = this.suspSoft;
    const pitchT = clamp(this.ax * 0.0125 * softness, -0.055, 0.055);
    const rollT = clamp(this.ay * 0.011 * softness, -0.055, 0.055);
    this.suspPitchV += ((pitchT - this.suspPitch) * this.suspK - this.suspPitchV * this.suspC) * dt;
    this.suspRollV += ((rollT - this.suspRoll) * this.suspK - this.suspRollV * this.suspC) * dt;
    this.suspPitch += this.suspPitchV * dt;
    this.suspRoll += this.suspRollV * dt;
  }

  /**
   * Pacejka-style lateral force: sine of arctangent gives a linear low-slip
   * region, a saturated peak at the slip optimum and a gentle post-peak
   * falloff — progressive, catchable breakaway. The stiffness factor scales
   * from the axle's cornering stiffness so the understeer balance survives.
   */
  private pacejka(alpha: number, fzCap: number, b: number): number {
    const C = 1.42; // shape factor
    return -fzCap * Math.sin(C * Math.atan(b * alpha));
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
