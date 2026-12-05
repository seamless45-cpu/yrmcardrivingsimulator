// Cabin media audio: user-uploaded music played through a simulated 3-way
// active speaker system (subwoofer / mid woofer / tweeter) with a real
// crossover network, bass boost and per-band analysers that drive the
// visible cone-excursion physics on the cabin speaker meshes.

export type AudioBand = "sub" | "woofer" | "tweeter";

export interface BandLevels {
  sub: number;
  woofer: number;
  tweeter: number;
}

interface BandChain {
  in: GainNode;
  lowpass?: BiquadFilterNode;
  highpass?: BiquadFilterNode;
  gain: GainNode;
  analyser: AnalyserNode;
  buf: Uint8Array<ArrayBuffer>;
}

export class CabinAudio {
  private ctx: AudioContext | null = null;
  private el: HTMLAudioElement | null = null;
  private src: MediaElementAudioSourceNode | null = null;
  private preGain: GainNode | null = null;
  private bassBoost: BiquadFilterNode | null = null;
  private bands: Record<AudioBand, BandChain> | null = null;
  private objectUrl: string | null = null;
  private loadedName = "";
  playing = false;
  volume = 0.7;
  bassBoostDb = 6;
  crossoverLoHz = 90;
  crossoverHiHz = 2600;

  get trackName(): string {
    return this.loadedName;
  }

  /** Load a user media file (object URL + element source graph). */
  loadFile(file: File): void {
    this.teardownElement();
    const el = document.createElement("audio");
    if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
      try {
        el.src = URL.createObjectURL(file);
        this.objectUrl = el.src;
      } catch {
        // sandbox without Blob URLs — element keeps a blank src
      }
    }
    el.loop = true;
    el.preload = "auto";
    el.volume = 1;
    this.el = el;
    this.loadedName = file.name;
    try {
      const ctx = this.ensureGraph();
      if (!ctx || !this.preGain) return;
      this.src = ctx.createMediaElementSource(el);
      this.src.connect(this.preGain);
    } catch {
      // Cross-origin / unsupported — element plays without the graph.
    }
  }

  setPlaying(on: boolean): void {
    this.playing = on;
    const el = this.el;
    if (!el) return;
    try {
      if (on) void el.play().catch(() => undefined);
      else el.pause();
    } catch {
      // jsdom or autoplay policy — visuals degrade, never fatal.
    }
  }

  setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v));
    if (this.preGain && this.ctx) {
      this.preGain.gain.value = this.volume;
    }
  }

  /** Bass boost shelf in dB (0–18). */
  setBassBoost(db: number): void {
    this.bassBoostDb = Math.min(18, Math.max(0, db));
    if (this.bassBoost && this.ctx) {
      this.bassBoost.gain.value = this.bassBoostDb;
    }
  }

  /** Per-band gain trim in dB (−12…+12). */
  setBandGain(band: AudioBand, db: number): void {
    const chain = this.bands?.[band];
    if (!chain) return;
    chain.gain.gain.value = Math.pow(10, Math.min(12, Math.max(-12, db)) / 20);
  }

  /** 3-way crossover points (sub/woofer split, woofer/tweeter split). */
  setCrossover(loHz: number, hiHz: number): void {
    this.crossoverLoHz = Math.min(400, Math.max(40, loHz));
    this.crossoverHiHz = Math.min(12000, Math.max(800, hiHz));
    if (!this.bands || !this.ctx) return;
    this.bands.sub.lowpass?.frequency.setTargetAtTime(this.crossoverLoHz, this.ctx.currentTime, 0.02);
    this.bands.woofer.highpass?.frequency.setTargetAtTime(this.crossoverLoHz, this.ctx.currentTime, 0.02);
    this.bands.woofer.lowpass?.frequency.setTargetAtTime(this.crossoverHiHz, this.ctx.currentTime, 0.02);
    this.bands.tweeter.highpass?.frequency.setTargetAtTime(this.crossoverHiHz, this.ctx.currentTime, 0.02);
  }

  /** RMS levels per band, 0..1 — drives the visible cone excursion. */
  levels(): BandLevels {
    const out: BandLevels = { sub: 0, woofer: 0, tweeter: 0 };
    if (!this.bands) return out;
    (["sub", "woofer", "tweeter"] as AudioBand[]).forEach((b) => {
      const chain = this.bands![b];
      chain.analyser.getByteTimeDomainData(chain.buf);
      let sum = 0;
      for (let i = 0; i < chain.buf.length; i++) {
        const v = (chain.buf[i] - 128) / 128;
        sum += v * v;
      }
      out[b] = Math.min(1, Math.sqrt(sum / chain.buf.length) * 3.2);
    });
    return out;
  }

  dispose(): void {
    this.setPlaying(false);
    this.teardownElement();
    try {
      void this.ctx?.close();
    } catch {
      // ignore
    }
    this.ctx = null;
    this.bands = null;
    this.preGain = null;
    this.bassBoost = null;
  }

  private teardownElement(): void {
    try {
      this.el?.pause();
    } catch {
      // ignore
    }
    if (this.objectUrl) {
      try {
        URL.revokeObjectURL(this.objectUrl);
      } catch {
        // ignore
      }
    }
    this.el = null;
    this.src = null;
    this.objectUrl = null;
    this.loadedName = "";
    this.playing = false;
  }

  private ensureGraph(): AudioContext | null {
    if (this.ctx && this.bands) return this.ctx;
    type AudioCtor = typeof AudioContext;
    const Ctor: AudioCtor | undefined =
      typeof AudioContext !== "undefined"
        ? AudioContext
        : (globalThis as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
    if (!Ctor) return null;
    const ctx = new Ctor();
    const preGain = ctx.createGain();
    preGain.gain.value = this.volume;
    const bassBoost = ctx.createBiquadFilter();
    bassBoost.type = "lowshelf";
    bassBoost.frequency.value = 110;
    bassBoost.gain.value = this.bassBoostDb;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 4;
    preGain.connect(bassBoost);
    bassBoost.connect(comp);

    const makeBand = (
      band: AudioBand,
      lo: boolean,
      hi: boolean,
    ): BandChain => {
      const inNode = ctx.createGain();
      const gain = ctx.createGain();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      comp.connect(inNode);
      let node: AudioNode = inNode;
      if (lo) {
        const lowpass = ctx.createBiquadFilter();
        lowpass.type = "lowpass";
        lowpass.frequency.value = band === "sub" ? this.crossoverLoHz : this.crossoverHiHz;
        lowpass.Q.value = 0.72;
        node.connect(lowpass);
        node = lowpass;
        const chain: BandChain = {
          in: inNode,
          lowpass,
          gain,
          analyser,
          buf: new Uint8Array(analyser.fftSize),
        };
        if (hi) {
          const highpass = ctx.createBiquadFilter();
          highpass.type = "highpass";
          highpass.frequency.value = this.crossoverLoHz;
          highpass.Q.value = 0.72;
          node.connect(highpass);
          node = highpass;
          chain.highpass = highpass;
        }
        node.connect(gain);
        gain.connect(analyser);
        analyser.connect(ctx.destination);
        return chain;
      }
      const highpass = ctx.createBiquadFilter();
      highpass.type = "highpass";
      highpass.frequency.value = this.crossoverHiHz;
      highpass.Q.value = 0.72;
      node.connect(highpass);
      node = highpass;
      node.connect(gain);
      gain.connect(analyser);
      analyser.connect(ctx.destination);
      return {
        in: inNode,
        highpass,
        gain,
        analyser,
        buf: new Uint8Array(analyser.fftSize),
      };
    };

    this.bands = {
      sub: makeBand("sub", true, false),
      woofer: makeBand("woofer", true, true),
      tweeter: makeBand("tweeter", false, false),
    };
    this.ctx = ctx;
    this.preGain = preGain;
    this.bassBoost = bassBoost;
    void ctx.resume?.().catch(() => undefined);
    return ctx;
  }
}
