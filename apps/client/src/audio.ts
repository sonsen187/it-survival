/**
 * Procedural SFX: no audio assets. Layered synthesis, generated reverb IR,
 * compressor on the master bus, a voice cap with a priority reserve,
 * per-voice distance attenuation, and continuous ambient/storm noise beds.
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
  level?: number;
  priority?: number;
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
  level?: number;
  priority?: number;
}

const AMBIENT_SCALE = 0.04;
const STORM_SCALE = 0.07;

export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private verbIn: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private ambGain: GainNode | null = null;
  private stormGain: GainNode | null = null;
  private ambientLevel = 0;
  private stormLevel = 0;
  private muted = false;
  private voices = 0;
  private last = new Map<string, number>();
  private readonly maxVoices = 32;
  private readonly voiceReserve = 8;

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

      // Continuous low beds, both silent until setAmbient/setStorm.
      const ambSrc = ctx.createBufferSource();
      ambSrc.buffer = nb;
      ambSrc.loop = true;
      const ambFilter = ctx.createBiquadFilter();
      ambFilter.type = 'lowpass';
      ambFilter.frequency.value = 520;
      ambFilter.Q.value = 0.5;
      const ambGain = ctx.createGain();
      ambGain.gain.value = this.ambientLevel * AMBIENT_SCALE;
      ambSrc.connect(ambFilter).connect(ambGain).connect(master);
      ambSrc.start();
      this.ambGain = ambGain;

      const stormSrc = ctx.createBufferSource();
      stormSrc.buffer = nb;
      stormSrc.loop = true;
      const stormFilter = ctx.createBiquadFilter();
      stormFilter.type = 'lowpass';
      stormFilter.frequency.value = 180;
      stormFilter.Q.value = 1.1;
      const stormGain = ctx.createGain();
      stormGain.gain.value = this.stormLevel * STORM_SCALE;
      stormSrc.connect(stormFilter).connect(stormGain).connect(master);
      stormSrc.start();
      this.stormGain = stormGain;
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

  /** 0..1 bed level. Safe before unlock: stored and applied on unlock. */
  setAmbient(level: number): void {
    this.ambientLevel = Math.max(0, Math.min(1, level));
    this.applyBed(this.ambGain, this.ambientLevel * AMBIENT_SCALE);
  }

  /** 0..1 bed level. Safe before unlock: stored and applied on unlock. */
  setStorm(level: number): void {
    this.stormLevel = Math.max(0, Math.min(1, level));
    this.applyBed(this.stormGain, this.stormLevel * STORM_SCALE);
  }

  private applyBed(node: GainNode | null, value: number): void {
    if (!node || !this.ctx) return;
    node.gain.setTargetAtTime(value, this.ctx.currentTime, 0.35);
  }

  /** priority >= 2 may use every voice; 0/1 leave the reserve free. */
  private claim(priority = 1): boolean {
    if (!this.ctx || !this.master || this.muted) return false;
    const cap = priority >= 2 ? this.maxVoices : this.maxVoices - this.voiceReserve;
    return this.voices < cap;
  }

  private release(): void {
    this.voices = Math.max(0, this.voices - 1);
  }

  private gate(name: string, ms: number, priority = 1): boolean {
    if (!this.claim(priority)) return false;
    const now = performance.now();
    if (now - (this.last.get(name) ?? -1e9) < ms) return false;
    this.last.set(name, now);
    return true;
  }

  private out(node: AudioNode, pan: number, verb: number, level = 1): void {
    const ctx = this.ctx!;
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    node.connect(p);

    let tail: AudioNode = p;
    const l = Math.max(0, Math.min(1, level));
    if (l < 0.999) {
      const g = ctx.createGain();
      g.gain.value = l;
      p.connect(g);
      tail = g;
    }
    tail.connect(this.master!);

    if (verb > 0.001 && this.verbIn) {
      const send = ctx.createGain();
      send.gain.value = Math.min(1, verb);
      tail.connect(send);
      send.connect(this.verbIn);
    }
  }

  private tone(o: ToneOpts): void {
    const level = Math.max(0, Math.min(1, o.level ?? 1));
    if (level <= 0.01 || !this.claim(o.priority ?? 1)) return;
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
    this.out(tail, o.pan ?? 0, o.verb ?? 0.04, level);

    this.voices++;
    osc.onended = () => this.release();
    osc.start(t0);
    osc.stop(t0 + o.dur + 0.05);
  }

  private noiseBurst(o: NoiseOpts): void {
    const level = Math.max(0, Math.min(1, o.level ?? 1));
    if (level <= 0.01 || !this.noise || !this.claim(o.priority ?? 1)) return;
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
    this.out(g, o.pan ?? 0, o.verb ?? 0.05, level);

    this.voices++;
    src.onended = () => this.release();
    src.start(t0);
    src.stop(t0 + o.dur + 0.02);
  }

  basic(kind: 'projectile' | 'melee', pan = 0, level = 1, priority = 2): void {
    if (level <= 0.01) return;
    if (kind === 'melee') {
      if (!this.gate('melee', 40, priority)) return;
      this.noiseBurst({
        dur: 0.16,
        type: 'bandpass',
        freq: 2400,
        sweepTo: 500,
        q: 1.2,
        gain: 0.22,
        pan,
        verb: 0.06,
        level,
        priority,
      });
      this.tone({ from: 320, to: 110, dur: 0.08, type: 'sine', gain: 0.08, pan, level, priority });
    } else {
      if (!this.gate('shoot', 40, priority)) return;
      this.tone({
        from: 1250,
        to: 260,
        dur: 0.08,
        type: 'sawtooth',
        gain: 0.09,
        pan,
        verb: 0.05,
        level,
        priority,
      });
      this.noiseBurst({ dur: 0.04, type: 'highpass', freq: 2400, gain: 0.09, pan, level, priority });
    }
  }

  cast(slot: number, pan = 0, level = 1, priority = 2): void {
    if (level <= 0.01 || !this.gate(`cast${slot}`, 60, priority)) return;
    switch (slot) {
      case 0:
        this.tone({
          from: 780,
          to: 160,
          dur: 0.2,
          type: 'sawtooth',
          gain: 0.16,
          pan,
          verb: 0.12,
          level,
          priority,
        });
        this.noiseBurst({
          dur: 0.12,
          freq: 700,
          sweepTo: 300,
          gain: 0.1,
          pan,
          verb: 0.1,
          level,
          priority,
        });
        break;
      case 1:
        this.tone({
          from: 200,
          to: 620,
          dur: 0.26,
          type: 'sine',
          gain: 0.14,
          pan,
          verb: 0.2,
          level,
          priority,
        });
        this.noiseBurst({
          dur: 0.2,
          freq: 500,
          sweepTo: 1400,
          gain: 0.08,
          pan,
          verb: 0.15,
          level,
          priority,
        });
        break;
      case 2:
        this.tone({
          from: 320,
          to: 760,
          dur: 0.18,
          type: 'triangle',
          gain: 0.14,
          pan,
          verb: 0.22,
          level,
          priority,
        });
        this.tone({
          from: 1400,
          to: 1800,
          dur: 0.12,
          type: 'sine',
          gain: 0.05,
          delay: 0.03,
          pan,
          verb: 0.25,
          level,
          priority,
        });
        break;
      default:
        this.tone({
          from: 90,
          to: 38,
          dur: 0.9,
          type: 'sine',
          gain: 0.28,
          pan,
          verb: 0.35,
          level,
          priority,
        });
        this.noiseBurst({
          dur: 0.6,
          type: 'lowpass',
          freq: 700,
          q: 0.7,
          gain: 0.16,
          pan,
          verb: 0.3,
          level,
          priority,
        });
        break;
    }
  }

  hit(pan = 0, level = 1): void {
    const l = Math.max(0, Math.min(1, level));
    if (l < 0.04) return;
    const priority = l > 0.55 ? 1 : 0;
    if (!this.gate('hit', 28, priority)) return;
    const lp = 900 + 14000 * l;

    this.noiseBurst({
      dur: 0.035,
      type: 'highpass',
      freq: 2600,
      q: 0.7,
      gain: 0.14 * l,
      pan,
      lowpass: lp,
      priority,
    });
    this.tone({ from: 165, to: 58, dur: 0.12, type: 'sine', gain: 0.17 * l, pan, lowpass: lp, priority });
    this.noiseBurst({
      dur: 0.08,
      freq: 950,
      q: 1.1,
      gain: 0.08 * l,
      pan,
      verb: 0.05,
      lowpass: lp,
      priority,
    });
  }

  kill(): void {
    if (!this.gate('kill', 250, 2)) return;
    this.tone({ from: 190, to: 48, dur: 0.5, type: 'sawtooth', gain: 0.2, verb: 0.3, priority: 2 });
    this.noiseBurst({ dur: 0.28, freq: 480, q: 0.8, gain: 0.16, verb: 0.35, priority: 2 });
  }

  pickup(pan = 0, level = 1): void {
    if (level <= 0.01 || !this.gate('pickup', 150, 1)) return;
    this.tone({ from: 640, to: 920, dur: 0.08, type: 'triangle', gain: 0.16, pan, verb: 0.12, level, priority: 1 });
    this.tone({
      from: 960,
      to: 1280,
      dur: 0.08,
      type: 'triangle',
      gain: 0.12,
      delay: 0.08,
      pan,
      verb: 0.16,
      level,
      priority: 1,
    });
  }

  death(): void {
    if (!this.gate('death', 400, 2)) return;
    this.tone({ from: 140, to: 40, dur: 0.85, type: 'sine', gain: 0.28, verb: 0.4, priority: 2 });
    this.noiseBurst({ dur: 0.6, type: 'lowpass', freq: 380, q: 0.6, gain: 0.18, verb: 0.35, priority: 2 });
  }

  zone(): void {
    if (!this.gate('zone', 300, 1)) return;
    this.tone({ from: 880, to: 880, dur: 0.1, type: 'square', gain: 0.09, verb: 0.25, priority: 1 });
    this.tone({ from: 660, to: 660, dur: 0.1, type: 'square', gain: 0.09, delay: 0.14, verb: 0.25, priority: 1 });
  }

  ui(): void {
    if (!this.gate('ui', 50, 1)) return;
    this.tone({ from: 620, to: 560, dur: 0.035, type: 'square', gain: 0.07, verb: 0.02, priority: 1 });
  }

  start(): void {
    if (!this.gate('start', 1000, 2)) return;
    this.tone({ from: 220, to: 220, dur: 0.5, type: 'sine', gain: 0.1, verb: 0.3, priority: 2 });
    this.tone({ from: 330, to: 330, dur: 0.5, type: 'sine', gain: 0.08, delay: 0.06, verb: 0.3, priority: 2 });
    this.tone({ from: 440, to: 440, dur: 0.55, type: 'sine', gain: 0.07, delay: 0.12, verb: 0.35, priority: 2 });
  }

  /** Two low soft thumps. */
  heartbeat(): void {
    if (!this.gate('heartbeat', 700, 2)) return;
    this.tone({
      from: 64,
      to: 40,
      dur: 0.16,
      type: 'sine',
      gain: 0.22,
      lowpass: 170,
      verb: 0.06,
      priority: 2,
    });
    this.tone({
      from: 58,
      to: 36,
      dur: 0.2,
      type: 'sine',
      gain: 0.15,
      delay: 0.22,
      lowpass: 150,
      verb: 0.08,
      priority: 2,
    });
  }

  /** Very short lowpassed noise tick; level is distance attenuation. */
  footstep(level = 1): void {
    const l = Math.max(0, Math.min(1, level));
    if (l <= 0.01 || !this.gate('step', 260, 0)) return;
    this.noiseBurst({
      dur: 0.035,
      type: 'lowpass',
      freq: 760,
      q: 0.7,
      gain: 0.07,
      verb: 0.02,
      level: l,
      priority: 0,
    });
  }

  /** Rising two-tone chime. */
  heal(): void {
    if (!this.gate('heal', 200, 1)) return;
    this.tone({ from: 520, to: 660, dur: 0.12, type: 'triangle', gain: 0.12, verb: 0.22, priority: 1 });
    this.tone({
      from: 780,
      to: 1040,
      dur: 0.2,
      type: 'sine',
      gain: 0.1,
      delay: 0.1,
      verb: 0.28,
      priority: 1,
    });
  }

  /** Short confirming two-tone. */
  swapDone(): void {
    if (!this.gate('swap', 120, 1)) return;
    this.tone({ from: 600, to: 640, dur: 0.06, type: 'triangle', gain: 0.07, verb: 0.05, priority: 1 });
    this.tone({
      from: 860,
      to: 920,
      dur: 0.09,
      type: 'triangle',
      gain: 0.06,
      delay: 0.06,
      verb: 0.08,
      priority: 1,
    });
  }

  /** Bright C-major arpeggio with an octave shimmer. */
  victory(): void {
    if (!this.gate('victory', 1500, 2)) return;
    const notes = [523.25, 659.25, 783.99];
    for (let i = 0; i < notes.length; i++) {
      this.tone({
        from: notes[i],
        to: notes[i] * 1.003,
        dur: 0.35,
        type: 'triangle',
        gain: 0.12 - i * 0.01,
        delay: i * 0.09,
        verb: 0.3,
        priority: 2,
      });
    }
    this.tone({ from: 1046.5, to: 1046.5, dur: 0.5, type: 'sine', gain: 0.05, delay: 0.18, verb: 0.35, priority: 2 });
  }

  /** Low descending three-tone. */
  defeat(): void {
    if (!this.gate('defeat', 1500, 2)) return;
    this.tone({ from: 196, to: 174, dur: 0.4, type: 'triangle', gain: 0.14, verb: 0.3, priority: 2 });
    this.tone({ from: 147, to: 131, dur: 0.45, type: 'triangle', gain: 0.12, delay: 0.22, verb: 0.32, priority: 2 });
    this.tone({ from: 98, to: 65, dur: 0.8, type: 'sine', gain: 0.16, delay: 0.44, verb: 0.4, priority: 2 });
  }
}
