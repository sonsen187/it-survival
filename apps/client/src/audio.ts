/**
 * Procedural SFX: no audio assets. Layered synthesis, generated reverb IR,
 * compressor on the master bus, voice cap and duplicate guard.
 */
interface ToneOpts {
  from: number;
  to: number;
  dur: number;
  type?: OscillatorType;
  gain: number;
  pan?: number;
  lowpass?: number;
  verb?: number;
  delay?: number;
}

interface NoiseOpts {
  dur: number;
  type?: BiquadFilterType;
  freq: number;
  sweepTo?: number;
  q?: number;
  gain: number;
  pan?: number;
  lowpass?: number;
  verb?: number;
}

export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private verbIn: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private muted = false;
  private voices = 0;
  private last = new Map<string, number>();
  private readonly maxVoices = 28;

  unlock(): void {
    if (!this.ctx) {
      const ctx = new AudioContext();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.3;

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 12;
      comp.ratio.value = 5;
      comp.attack.value = 0.003;
      comp.release.value = 0.22;

      master.connect(comp).connect(ctx.destination);
      this.master = master;

      const len = Math.floor(ctx.sampleRate * 0.8);
      const ir = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        for (let i = 0; i < len; i++) {
          const t = i / len;
          d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 2.8);
        }
      }
      const verb = ctx.createConvolver();
      verb.buffer = ir;
      const verbGain = ctx.createGain();
      verbGain.gain.value = 0.55;
      const verbIn = ctx.createGain();
      verbIn.gain.value = 1;
      verbIn.connect(verb).connect(verbGain).connect(master);
      this.verbIn = verbIn;

      const nb = ctx.createBuffer(1, Math.floor(ctx.sampleRate), ctx.sampleRate);
      const nd = nb.getChannelData(0);
      for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
      this.noise = nb;
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  isMuted(): boolean {
    return this.muted;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.3, this.ctx.currentTime, 0.02);
    }
    return this.muted;
  }

  private claim(): boolean {
    return !!this.ctx && !!this.master && !this.muted && this.voices < this.maxVoices;
  }

  private release(): void {
    this.voices = Math.max(0, this.voices - 1);
  }

  private gate(name: string, ms: number): boolean {
    if (!this.claim()) return false;
    const now = performance.now();
    if (now - (this.last.get(name) ?? -1e9) < ms) return false;
    this.last.set(name, now);
    return true;
  }

  private out(node: AudioNode, pan: number, verb: number): void {
    const ctx = this.ctx!;
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    node.connect(p);
    p.connect(this.master!);
    if (verb > 0.001 && this.verbIn) {
      const send = ctx.createGain();
      send.gain.value = Math.min(1, verb);
      p.connect(send);
      send.connect(this.verbIn);
    }
  }

  private tone(o: ToneOpts): void {
    if (!this.claim()) return;
    const ctx = this.ctx!;
    const t0 = ctx.currentTime + (o.delay ?? 0);

    const osc = ctx.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(Math.max(1, o.from), t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.to), t0 + o.dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.gain), t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);

    osc.connect(g);
    let tail: AudioNode = g;
    if (o.lowpass) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = o.lowpass;
      tail.connect(lp);
      tail = lp;
    }
    this.out(tail, o.pan ?? 0, o.verb ?? 0.04);

    this.voices++;
    osc.onended = () => this.release();
    osc.start(t0);
    osc.stop(t0 + o.dur + 0.05);
  }

  private noiseBurst(o: NoiseOpts): void {
    if (!this.claim() || !this.noise) return;
    const ctx = this.ctx!;
    const t0 = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noise;

    const f = ctx.createBiquadFilter();
    f.type = o.type ?? 'bandpass';
    f.frequency.setValueAtTime(Math.max(20, o.freq), t0);
    if (o.sweepTo) {
      f.frequency.exponentialRampToValueAtTime(Math.max(20, o.sweepTo), t0 + o.dur);
    }
    f.Q.value = o.q ?? 0.8;

    const g = ctx.createGain();
    g.gain.setValueAtTime(Math.max(0.0002, o.gain), t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);

    src.connect(f);
    let tail: AudioNode = f;
    if (o.lowpass) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = o.lowpass;
      tail.connect(lp);
      tail = lp;
    }
    tail.connect(g);
    this.out(g, o.pan ?? 0, o.verb ?? 0.05);

    this.voices++;
    src.onended = () => this.release();
    src.start(t0);
    src.stop(t0 + o.dur + 0.02);
  }

  basic(kind: 'projectile' | 'melee', pan = 0): void {
    if (kind === 'melee') {
      if (!this.gate('melee', 40)) return;
      this.noiseBurst({
        dur: 0.16,
        type: 'bandpass',
        freq: 2400,
        sweepTo: 500,
        q: 1.2,
        gain: 0.22,
        pan,
        verb: 0.06,
      });
      this.tone({ from: 320, to: 110, dur: 0.08, type: 'sine', gain: 0.08, pan });
    } else {
      if (!this.gate('shoot', 40)) return;
      this.tone({
        from: 1250,
        to: 260,
        dur: 0.08,
        type: 'sawtooth',
        gain: 0.09,
        pan,
        verb: 0.05,
      });
      this.noiseBurst({ dur: 0.04, type: 'highpass', freq: 2400, gain: 0.09, pan });
    }
  }

  cast(slot: number): void {
    if (!this.gate(`cast${slot}`, 60)) return;
    switch (slot) {
      case 0:
        this.tone({ from: 780, to: 160, dur: 0.2, type: 'sawtooth', gain: 0.16, verb: 0.12 });
        this.noiseBurst({ dur: 0.12, freq: 700, sweepTo: 300, gain: 0.1, verb: 0.1 });
        break;
      case 1:
        this.tone({ from: 200, to: 620, dur: 0.26, type: 'sine', gain: 0.14, verb: 0.2 });
        this.noiseBurst({ dur: 0.2, freq: 500, sweepTo: 1400, gain: 0.08, verb: 0.15 });
        break;
      case 2:
        this.tone({ from: 320, to: 760, dur: 0.18, type: 'triangle', gain: 0.14, verb: 0.22 });
        this.tone({
          from: 1400,
          to: 1800,
          dur: 0.12,
          type: 'sine',
          gain: 0.05,
          delay: 0.03,
          verb: 0.25,
        });
        break;
      default:
        this.tone({ from: 90, to: 38, dur: 0.9, type: 'sine', gain: 0.28, verb: 0.35 });
        this.noiseBurst({ dur: 0.6, type: 'lowpass', freq: 700, q: 0.7, gain: 0.16, verb: 0.3 });
        break;
    }
  }

  hit(pan = 0, level = 1): void {
    const l = Math.max(0, Math.min(1, level));
    if (l < 0.04 || !this.gate('hit', 28)) return;
    const lp = 900 + 14000 * l;

    this.noiseBurst({
      dur: 0.035,
      type: 'highpass',
      freq: 2600,
      q: 0.7,
      gain: 0.14 * l,
      pan,
      lowpass: lp,
    });
    this.tone({ from: 165, to: 58, dur: 0.12, type: 'sine', gain: 0.17 * l, pan, lowpass: lp });
    this.noiseBurst({
      dur: 0.08,
      freq: 950,
      q: 1.1,
      gain: 0.08 * l,
      pan,
      verb: 0.05,
      lowpass: lp,
    });
  }

  kill(): void {
    if (!this.gate('kill', 250)) return;
    this.tone({ from: 190, to: 48, dur: 0.5, type: 'sawtooth', gain: 0.2, verb: 0.3 });
    this.noiseBurst({ dur: 0.28, freq: 480, q: 0.8, gain: 0.16, verb: 0.35 });
  }

  pickup(): void {
    if (!this.gate('pickup', 150)) return;
    this.tone({ from: 640, to: 920, dur: 0.08, type: 'triangle', gain: 0.16, verb: 0.12 });
    this.tone({
      from: 960,
      to: 1280,
      dur: 0.08,
      type: 'triangle',
      gain: 0.12,
      delay: 0.08,
      verb: 0.16,
    });
  }

  death(): void {
    if (!this.gate('death', 400)) return;
    this.tone({ from: 140, to: 40, dur: 0.85, type: 'sine', gain: 0.28, verb: 0.4 });
    this.noiseBurst({ dur: 0.6, type: 'lowpass', freq: 380, q: 0.6, gain: 0.18, verb: 0.35 });
  }

  zone(): void {
    if (!this.gate('zone', 300)) return;
    this.tone({ from: 880, to: 880, dur: 0.1, type: 'square', gain: 0.09, verb: 0.25 });
    this.tone({ from: 660, to: 660, dur: 0.1, type: 'square', gain: 0.09, delay: 0.14, verb: 0.25 });
  }

  ui(): void {
    if (!this.gate('ui', 50)) return;
    this.tone({ from: 620, to: 560, dur: 0.035, type: 'square', gain: 0.07, verb: 0.02 });
  }

  start(): void {
    if (!this.gate('start', 1000)) return;
    this.tone({ from: 220, to: 220, dur: 0.5, type: 'sine', gain: 0.1, verb: 0.3 });
    this.tone({ from: 330, to: 330, dur: 0.5, type: 'sine', gain: 0.08, delay: 0.06, verb: 0.3 });
    this.tone({ from: 440, to: 440, dur: 0.55, type: 'sine', gain: 0.07, delay: 0.12, verb: 0.35 });
  }
}
