// Physically-motivated car horn synthesis (Web Audio output, real horn
// acoustics in the model).
//
// Each horn unit is a reed driven air column: a sawtooth reed rich in
// harmonics feeds a high-Q Helmholtz/pipe resonance at the unit's tone and a
// formant low-pass that shapes the flare. Two unit families:
//   disc   — short compression chamber, high-Q peak, strong upper harmonics,
//            bright metallic edge, fast bark;
//   spiral — long wrapped trumpet air column, lower formant, rounder attack,
//            more low-mid body, longer decay tail.
// Dual-tone sets sum both units (intermodulation beats, ~1.35x loudness).
//
// Wear is acoustic, not cosmetic: aging detunes the reed, raises damping,
// loses output, adds buzz distortion and a crackling onset — exactly what a
// corroded diaphragm sounds like.

export type HornKind = "disc" | "spiral";

export interface HornUnitSpec {
  kind: HornKind;
  /** Fundamental reed/pipe tone in Hz (real disc horns ≈ 320–520 Hz). */
  toneHz: number;
  /** Pair detune in Hz for the double-reed beating of one physical unit. */
  detuneHz?: number;
}

interface UnitNodes {
  osc: OscillatorNode;
  osc2: OscillatorNode;
  gain: GainNode;
}

export class Horn {
  wear = 0;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private units: UnitNodes[] = [];
  private playing = false;

  constructor(private specs: HornUnitSpec[] = []) {
    if (specs.length === 0) this.specs = [{ kind: "disc", toneHz: 400 }];
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  /** 0 = new, 1 = fully worn out. */
  setWear(w: number): void {
    this.wear = Math.max(0, Math.min(1, w));
  }

  press(): void {
    if (this.playing) return;
    this.playing = true;
    try {
      const ctx = this.ensureContext();
      if (!ctx || !this.master) return;
      const master = this.master;
      const now = ctx.currentTime;
      const wear = this.wear;

      // Worn horns sag in pitch and buzz; new ones bark clean.
      const sag = 1 - wear * 0.07;
      const loudness = (this.specs.length > 1 ? 0.21 : 0.155) * (1 - wear * 0.55);

      this.units = this.specs.map((spec) => {
        const pipe = ctx.createBiquadFilter();
        // Flare resonance: disc = high-Q bright peak, spiral = lower, wider.
        pipe.type = "bandpass";
        pipe.frequency.value = spec.toneHz * sag * (spec.kind === "spiral" ? 0.92 : 1);
        pipe.Q.value = spec.kind === "disc" ? 7.5 - wear * 3.2 : 4.2 - wear * 1.8;

        const formant = ctx.createBiquadFilter();
        formant.type = "lowpass";
        formant.frequency.value = (spec.kind === "disc" ? 3100 : 2100) * (1 - wear * 0.45);
        formant.Q.value = 0.7;

        const dist = ctx.createWaveShaper();
        const curve = new Float32Array(256);
        const drive = 1.6 + wear * 2.6; // worn diaphragm buzz
        for (let i = 0; i < 256; i++) {
          const x = (i / 255) * 2 - 1;
          curve[i] = Math.tanh(x * drive);
        }
        dist.curve = curve;

        const gain = ctx.createGain();
        gain.gain.value = 0.5;

        // Double reed pair (the beating that makes real horns shimmer).
        const detune = spec.detuneHz ?? (spec.kind === "disc" ? 2.6 : 1.7);
        const osc = ctx.createOscillator();
        osc.type = "sawtooth";
        osc.frequency.value = spec.toneHz * sag;
        const osc2 = ctx.createOscillator();
        osc2.type = "sawtooth";
        osc2.frequency.value = spec.toneHz * sag + detune * (1 + wear * 0.9);

        osc.connect(pipe);
        osc2.connect(pipe);
        pipe.connect(formant);
        formant.connect(dist);
        dist.connect(gain);
        gain.connect(master);
        osc.start(now);
        osc2.start(now);
        return { osc, osc2, gain };
      });

      // Onset: worn horns crackle before the tone settles.
      if (wear > 0.35) {
        const crackle = ctx.createBufferSource();
        const len = Math.floor(ctx.sampleRate * 0.05);
        const buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) {
          data[i] = (Math.random() * 2 - 1) * (1 - i / len) * wear * 0.35;
        }
        crackle.buffer = buf;
        const cg = ctx.createGain();
        cg.gain.value = 0.2;
        crackle.connect(cg);
        cg.connect(master);
        crackle.start(now);
      }

      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setValueAtTime(0.0001, now);
      const attack = spec_attack(this.specs);
      this.master.gain.exponentialRampToValueAtTime(loudness, now + attack);
    } catch {
      // Audio is a garnish — never fatal.
    }
  }

  release(): void {
    if (!this.playing) return;
    this.playing = false;
    const ctx = this.ctx;
    const master = this.master;
    const units = this.units;
    this.units = [];
    try {
      if (!ctx || !master) return;
      const now = ctx.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), now);
      // Spiral horns decay with a longer tail than discs.
      const tail = this.specs.some((s) => s.kind === "spiral") ? 0.16 : 0.09;
      master.gain.exponentialRampToValueAtTime(0.0001, now + tail * (1 + this.wear * 0.7));
      for (const u of units) {
        try {
          u.osc.stop(now + tail + 0.1);
          u.osc2.stop(now + tail + 0.1);
          u.osc.disconnect();
          u.osc2.disconnect();
          u.gain.disconnect();
        } catch {
          // already stopped
        }
      }
    } catch {
      // ignore
    }
  }

  dispose(): void {
    this.release();
    try {
      void this.ctx?.close();
    } catch {
      // ignore
    }
    this.ctx = null;
    this.master = null;
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    type AudioCtor = typeof AudioContext;
    const Ctor: AudioCtor | undefined =
      typeof AudioContext !== "undefined"
        ? AudioContext
        : (globalThis as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
    if (!Ctor) return null;
    const ctx = new Ctor();
    const master = ctx.createGain();
    master.gain.value = 0.0001;
    master.connect(ctx.destination);
    this.ctx = ctx;
    this.master = master;
    void ctx.resume?.().catch(() => undefined);
    return ctx;
  }
}

/** Disc horns bark on fast; spirals swell in slightly. */
function spec_attack(specs: HornUnitSpec[]): number {
  return specs.some((s) => s.kind === "spiral") ? 0.038 : 0.022;
}
