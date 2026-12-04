// Dynamic bicycle-model vehicle physics, second generation.
//
// Vehicle frame: +x forward, +y to the driver's right, +yaw rate turning
// right. Tyre forces come from slip angles filtered through a relaxation
// length, a linear cornering-stiffness region capped by a friction circle,
// and lateral/longitudinal load transfer. Low-speed motion blends into the
// kinematic bicycle model so parking manoeuvres stay stable, and a
// speed-sensitive steering rack keeps highway inputs small.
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

  private alphaF = 0; // relaxed slip angles
  private alphaR = 0;
  private a: number;
  private b: number;
  private h: number;
  private cdA: number;
  private wheelRadius: number;
  private iz: number;
  private cf: number;
  private cr: number;
  private maxSteerLow: number;
  private maxBrake: number;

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
    this.wheelRadius = spec.wheelRadius ?? 0.34;
    this.iz = m * L * L * (spec.body === "van" || spec.body === "pickup" ? 0.29 : spec.body === "gt" ? 0.21 : 0.25);
    // Cornering stiffness (N/rad). Rear slightly stiffer for predictable understeer balance.
    const sporty = spec.body === "gt" || spec.body === "coupe";
    const utility = spec.body === "van" || spec.body === "pickup";
    this.cf = m * (sporty ? 62 : utility ? 48 : 56);
    this.cr = m * (sporty ? 72 : utility ? 59 : 66);
    this.maxSteerLow = ((L < 2.6 ? 35 : L > 3.1 ? 34 : 32) * Math.PI) / 180;
    this.maxBrake = (sporty ? 1.42 : utility ? 1.16 : 1.32) * m * G;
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

  reset(vx = 0): void {
    this.vx = vx;
    this.vy = 0;
    this.yawRate = 0;
    this.steer = 0;
    this.ax = 0;
    this.ay = 0;
    this.alphaF = 0;
    this.alphaR = 0;
  }

  /** Advance the chassis by dt seconds using 120 Hz sub-steps. */
  step(dt: number, input: CarControls, gear: Gear, surface: SurfaceState, engineRunning = true): void {
    if (dt <= 0) return;
    this.surface = surface;
    const steps = Math.max(1, Math.min(12, Math.ceil(dt / (1 / 120))));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) this.integrate(h, input, gear, engineRunning);
    this.rpm = engineRunning ? this.estimateRpm(gear, input.throttle) : 0;
  }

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

    // --- Normal loads with longitudinal load transfer.
    const transfer = (m * this.ax * this.h) / L;
    const fzF = Math.max(300, (m * G * this.b) / L - transfer);
    const fzR = Math.max(300, (m * G * this.a) / L + transfer);

    // --- Slip angles, filtered through the tyre relaxation length.
    const vxS = vAbs < 0.5 ? (this.vx < 0 ? -0.5 : 0.5) : this.vx;
    const alphaFG = Math.atan2(this.vy + this.a * this.yawRate, vxS) - this.steer;
    const alphaRG = Math.atan2(this.vy - this.b * this.yawRate, vxS);
    const kRelax = Math.min(1, (vAbs * dt) / 0.35);
    this.alphaF += (alphaFG - this.alphaF) * kRelax;
    this.alphaR += (alphaRG - this.alphaR) * kRelax;
    this.slipFront = this.alphaF;
    this.slipRear = this.alphaR;

    // --- Longitudinal force demand.
    const driveF = this.spec.drive === "rwd" ? 0 : this.spec.drive === "awd" ? 0.5 : 1;
    const driveR = 1 - driveF;
    let fxF = 0;
    let fxR = 0;
    const throttle = engineRunning ? Math.pow(Math.max(0, Math.min(1, input.throttle)), 0.85) : 0;
    if (gear === "D" && throttle > 0) {
      const kick = this.vx < -0.5 ? 1.3 : 1;
      const fDrive = throttle * Math.min((this.spec.maxPowerKw * 1000) / Math.max(6, vAbs), m * 8.8) * kick;
      fxF += fDrive * driveF;
      fxR += fDrive * driveR;
    } else if (gear === "R" && throttle > 0) {
      const kick = this.vx > 0.5 ? 1.3 : 1;
      const fRev = throttle * Math.min((this.spec.maxPowerKw * 550) / Math.max(5, vAbs), m * 4.6) * kick;
      fxF -= fRev * driveF;
      fxR -= fRev * driveR;
    }
    // Engine braking while coasting in gear (N coasts freely).
    if ((gear === "D" || gear === "R") && input.throttle < 0.05 && vAbs > 0.35) {
      const engine = Math.min(900 + vAbs * 26, m * 1.05);
      fxF -= Math.sign(this.vx) * engine * driveF;
      fxR -= Math.sign(this.vx) * engine * driveR;
    }
    // Service brakes: 64/36 front/rear split.
    const brake = Math.max(0, Math.min(1, input.brake));
    if (brake > 0 && vAbs > 0.02) {
      const fBrake = brake * this.maxBrake;
      const s = Math.sign(this.vx);
      fxF -= s * fBrake * 0.64;
      fxR -= s * fBrake * 0.36;
    }
    // Handbrake applies strong rear-axle braking force (also holds car stopped).
    const hb = Boolean(input.handbrake);
    if (hb && vAbs > 0.02) {
      fxR -= Math.sign(this.vx) * mu * fzR * 0.92;
    }
    // Resistances.
    const rr = crr * m * G * Math.tanh(this.vx * 2.2);
    const aero = 0.5 * AIR_DENSITY * this.cdA * this.vx * Math.abs(this.vx);
    const surfaceDrag = drag * this.vx * m * 0.05;
    fxF -= rr * 0.5 + aero * 0.5 + surfaceDrag * 0.5;
    fxR -= rr * 0.5 + aero * 0.5 + surfaceDrag * 0.5;

    // --- Friction circle per axle (with small traction-control / slip reserve
    // so full-throttle launches while turning retain progressive lateral grip
    // instead of instantly collapsing to zero).
    const capF = mu * fzF;
    const capR = mu * fzR;
    const driveCapScale = Math.abs(this.steer) > 0.04 && brake < 0.1 ? 0.88 : 0.96;
    fxF = clamp(fxF, -capF, capF * driveCapScale);
    fxR = clamp(fxR, -capR, capR * driveCapScale);
    const latLoss = 1 - 0.16 * Math.min(1.25, Math.abs(this.vx * this.yawRate) / G);
    const latCapF = Math.sqrt(Math.max((capF * 0.28) ** 2, capF * capF - fxF * fxF)) * latLoss;
    const latCapR = Math.sqrt(Math.max((capR * 0.34) ** 2, capR * capR - fxR * fxR)) * latLoss;
    let fyF = clamp(-this.cf * this.alphaF, -latCapF, latCapF);
    let fyR = clamp(-this.cr * this.alphaR, -latCapR, latCapR);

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
  }

  private estimateRpm(gear: Gear, throttle: number): number {
    if (gear === "P") return 780;
    if (gear === "N") return 780 + throttle * 4600;
    const wheelRpm = (Math.abs(this.vx) / (2 * Math.PI * this.wheelRadius)) * 60;
    const ratios = [3.4, 2.1, 1.5, 1.15, 0.9, 0.72];
    const idx = Math.min(ratios.length - 1, Math.floor(Math.abs(this.vx) / 10));
    const rpm = 880 + wheelRpm * ratios[idx] * 3.7;
    return Math.min(7200, Math.max(760, rpm));
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
