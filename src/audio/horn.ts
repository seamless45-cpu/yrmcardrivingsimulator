// Synthesized dual-tone car horn (Web Audio, zero assets).
//
// Two slightly-beating pairs of sawtooth reeds through a low-pass and a
// soft-clip shaper give the classic electromagnetic-horn timbre; a short
// attack/release envelope avoids clicks. The context is created lazily on
// the first press so browsers that require a user gesture are satisfied.

export class Horn {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private voiceBus: AudioNode | null = null;
  private voices: OscillatorNode[] = [];
  private playing = false;

  get isPlaying(): boolean {
    return this.playing;
  }

  press(): void {
    if (this.playing) return;
    this.playing = true;
    try {
      const ctx = this.ensureContext();
      if (!ctx || !this.master || !this.voiceBus) return;
      const now = ctx.currentTime;
      // Two reed tones (≈F#4 + B4), each doubled with a small beat detune.
      const freqs = [370, 372.5, 466, 469];
      this.voices = freqs.map((f) => {
        const osc = ctx.createOscillator();
        osc.type = "sawtooth";
        osc.frequency.value = f;
        osc.connect(this.voiceBus!);
        osc.start(now);
        return osc;
      });
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setValueAtTime(0.0001, now);
      this.master.gain.exponentialRampToValueAtTime(0.16, now + 0.025);
    } catch {
      // Audio is a garnish — never fatal.
    }
  }

  release(): void {
    if (!this.playing) return;
    this.playing = false;
    const ctx = this.ctx;
    const master = this.master;
    const voices = this.voices;
    this.voices = [];
    try {
      if (!ctx || !master) return;
      const now = ctx.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), now);
      master.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
      for (const v of voices) {
        try {
          v.stop(now + 0.12);
          v.disconnect();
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
    this.voiceBus = null;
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
    // Tone chain: low-pass → soft-clip → master gain → destination.
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 2400;
    filter.Q.value = 0.6;
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const x = (i / 255) * 2 - 1;
      curve[i] = Math.tanh(x * 1.9);
    }
    shaper.curve = curve;
    const master = ctx.createGain();
    master.gain.value = 0.0001;
    filter.connect(shaper);
    shaper.connect(master);
    master.connect(ctx.destination);
    this.ctx = ctx;
    this.master = master;
    this.voiceBus = filter;
    void ctx.resume?.().catch(() => undefined);
    return ctx;
  }
}
