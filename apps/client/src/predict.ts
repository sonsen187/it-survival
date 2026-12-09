import {
  KITS,
  TICK_DT,
  TICK_RATE,
  stepEffects,
  stepPlayer,
  tryBasicAttack,
  tryCast,
  type EffectState,
  type MapData,
  type MatchState,
  type PlayerInput,
  type PlayerState,
} from '@is/sim';
import type { SnapshotMsg } from '@is/protocol';

export interface Pose {
  x: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  shield: number;
  domeTicks: number;
  burnStacks: number;
  marked: boolean;
  sunder: boolean;
  kit: string;
}

export interface EffectPose {
  id: number;
  kind: 'projectile' | 'aoe';
  x: number;
  z: number;
  radius: number;
  delay: number;
  owner: string;
  cid?: number;
  slot?: number;
  kit?: string;
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export class Prediction {
  state: PlayerState;
  pending: PlayerInput[] = [];
  private map: MapData;
  private ex = 0;
  private ez = 0;
  private prevX: number;
  private prevZ: number;
  private prevYaw: number;
  private fx: MatchState = {
    tick: 0,
    players: [],
    effects: [],
    nextEffectId: 1,
    loot: [],
    nextLootId: 1,
    ended: false,
    winner: null,
    hits: [],
    kills: [],
    actions: [],
  };
  private pendingCasts: { seq: number; slot: number }[] = [];
  private pendingBasics: number[] = [];
  private cidToEffect = new Map<number, number>();
  private recentCids = new Map<number, number>();
  private swung = false;

  constructor(spawn: { x: number; z: number }, map: MapData, kit: string) {
    this.map = map;
    const maxHp = KITS[kit]?.hp ?? 1000;
    this.state = {
      id: 'local',
      x: spawn.x,
      z: spawn.z,
      vx: 0,
      vz: 0,
      yaw: 0,
      hp: maxHp,
      maxHp,
      ack: 0,
      kit,
      cd: [0, 0, 0, 0],
      atkCd: 0,
      shield: 0,
      shieldTicks: 0,
      rootTicks: 0,
      stunTicks: 0,
      stealthTicks: 0,
      stacks: 0,
      stackTicks: 0,
      burnStacks: 0,
      burnTicks: 0,
      burnOwner: '',
      markTicks: 0,
      markOwner: '',
      sunderTicks: 0,
      domeTicks: 0,
      domeReduction: 0,
      swapTicks: 0,
      swapKit: '',
      swapCd: [0, 0, 0, 0],
      alive: true,
      kills: 0,
      damageDealt: 0,
    };
    this.prevX = spawn.x;
    this.prevZ = spawn.z;
    this.prevYaw = 0;
  }

  applyLocal(input: PlayerInput): void {
    this.prevX = this.state.x;
    this.prevZ = this.state.z;
    this.prevYaw = this.state.yaw;

    this.fx.tick++;
    this.fx.players = [this.state];
    this.fx.actions = [];
    const castOk = input.cast ? this.predictCast(input) : false;

    let basic = false;
    if (input.attack && tryBasicAttack(this.fx, this.state, input, this.map)) {
      basic = true;
      this.swung = true;
      if (input.acid !== undefined) {
        this.recentCids.set(input.acid, performance.now() + 3000);
        this.pendingBasics.push(input.seq);
      }
    }

    let facing: number | undefined;
    if (basic && input.targetId !== undefined) {
      // No remote target locally; aim matches the server-side target facing.
      facing = Math.atan2(input.aimX, input.aimZ);
    } else if (castOk || basic) {
      facing = this.state.yaw;
    }

    stepPlayer(this.state, input, this.map, TICK_DT);
    if (facing !== undefined) this.state.yaw = facing;
    this.pending.push(input);
    if (this.pending.length > 120) this.pending.shift();

    this.fx.players = [this.state];
    stepEffects(this.fx, this.map);

    for (const [cid, id] of this.cidToEffect) {
      if (!this.fx.effects.some((e) => e.id === id)) this.cidToEffect.delete(cid);
    }

    const now = performance.now();
    for (const [cid, expires] of this.recentCids) {
      if (expires < now) this.recentCids.delete(cid);
    }
  }

  /** True when this cid belongs to a projectile we already render locally. */
  wasPredicted(cid: number): boolean {
    return this.recentCids.has(cid);
  }

  consumeSwing(): boolean {
    const s = this.swung;
    this.swung = false;
    return s;
  }

  /** Runs the same cast code locally so VFX and cooldown are immediate. */
  private predictCast(input: PlayerInput): boolean {
    const cast = input.cast;
    if (!cast) return false;

    const before = this.fx.effects.length;
    if (!tryCast(this.fx, this.state, cast, this.map)) return false;

    this.pendingCasts.push({ seq: input.seq, slot: cast.slot });
    if (cast.cid !== undefined) this.recentCids.set(cast.cid, performance.now() + 3000);
    if (cast.cid !== undefined && this.fx.effects.length > before) {
      const eff = this.fx.effects[this.fx.effects.length - 1];
      if (eff) this.cidToEffect.set(cast.cid, eff.id);
    }
    return true;
  }

  /** Server refused the cast: drop the ghost before it flies anywhere. */
  removePredicted(cid: number): void {
    const id = this.cidToEffect.get(cid);
    if (id === undefined) return;
    this.fx.effects = this.fx.effects.filter((e) => e.id !== id);
    this.cidToEffect.delete(cid);
  }

  localEffectPoses(): Map<number, EffectPose> {
    const out = new Map<number, EffectPose>();
    for (const e of this.fx.effects) {
      out.set(-e.id, {
        id: -e.id,
        kind: e.kind,
        x: e.x,
        z: e.z,
        radius: e.radius,
        delay: e.delay,
        owner: this.state.id,
        cid: e.cid,
        slot: e.slot,
        kit: e.kit,
      });
    }
    return out;
  }

  /** Server state at ack, then replay every input the server has not seen. */
  reconcile(server: PlayerState): void {
    if (!server.alive) {
      this.pending = [];
      this.pendingCasts = [];
      this.pendingBasics = [];
      this.fx.effects = [];
      this.cidToEffect.clear();
      this.recentCids.clear();
      this.state = { ...server };
      this.ex = 0;
      this.ez = 0;
      return;
    }

    this.pending = this.pending.filter((i) => i.seq > server.ack);
    this.pendingCasts = this.pendingCasts.filter((c) => c.seq > server.ack);
    this.pendingBasics = this.pendingBasics.filter((s) => s > server.ack);

    const s: PlayerState = { ...server, cd: [...server.cd] };
    for (const i of this.pending) stepPlayer(s, i, this.map, TICK_DT);

    // Keep predicted cooldowns alive until the server has actually seen them.
    for (const c of this.pendingCasts) {
      s.cd[c.slot] = Math.max(s.cd[c.slot], this.state.cd[c.slot]);
    }
    if (this.pendingBasics.length > 0) {
      s.atkCd = Math.max(s.atkCd, this.state.atkCd);
    }

    this.ex = this.state.x - s.x;
    this.ez = this.state.z - s.z;
    if (Math.abs(this.ex) > 5 || Math.abs(this.ez) > 5) {
      this.ex = 0;
      this.ez = 0;
    }
    this.state = s;
  }

  /** Render-only offset; decays without touching the simulated position. */
  smooth(dt: number): void {
    const k = Math.exp(-12 * dt);
    this.ex *= k;
    this.ez *= k;
  }

  renderPose(alpha: number): Pose {
    const a = Math.min(1, Math.max(0, alpha));
    const s = this.state;
    return {
      x: this.prevX + (s.x - this.prevX) * a + this.ex,
      z: this.prevZ + (s.z - this.prevZ) * a + this.ez,
      yaw: lerpAngle(this.prevYaw, s.yaw, a),
      hp: s.hp,
      maxHp: s.maxHp,
      alive: s.alive,
      shield: s.shield,
      domeTicks: s.domeTicks,
      burnStacks: s.burnStacks,
      marked: s.markTicks > 0,
      sunder: s.sunderTicks > 0,
      kit: s.kit,
    };
  }
}

interface Snapshot {
  tick: number;
  players: Map<string, PlayerState>;
  effects: Map<number, EffectState>;
}

export class Interpolator {
  private buf: Snapshot[] = [];
  private offset = Number.NaN;

  reset(): void {
    this.buf = [];
    this.offset = Number.NaN;
  }

  push(msg: SnapshotMsg, now: number): void {
    const players = new Map<string, PlayerState>();
    for (const p of msg.players) players.set(p.id, p);

    const effects = new Map<number, EffectState>();
    for (const e of msg.effects) effects.set(e.id, e);

    this.buf.push({ tick: msg.tick, players, effects });
    if (this.buf.length > 30) this.buf.shift();

    const serverMs = msg.tick * (1000 / TICK_RATE);
    const target = serverMs - now;
    if (Number.isNaN(this.offset)) this.offset = target;
    else this.offset += (target - this.offset) * 0.1;
  }

  private window(now: number): { a: Snapshot; b: Snapshot; f: number } | null {
    if (this.buf.length === 0 || Number.isNaN(this.offset)) return null;

    const t = (now + this.offset - 100) / (1000 / TICK_RATE);
    let a = this.buf[0];
    let b = this.buf[this.buf.length - 1];
    for (const s of this.buf) {
      if (s.tick <= t) a = s;
      if (s.tick >= t) {
        b = s;
        break;
      }
    }

    const span = b.tick - a.tick;
    return { a, b, f: span > 0 ? Math.min(1, Math.max(0, (t - a.tick) / span)) : 0 };
  }

  /** Remote pose at now - 100ms, lerped between the two bracketing snapshots. */
  sample(now: number, selfId: string): Map<string, Pose> {
    const out = new Map<string, Pose>();
    const w = this.window(now);
    if (!w) return out;

    for (const [id, pb] of w.b.players) {
      if (id === selfId) continue;
      const pa = w.a.players.get(id);
      const x = pa ? pa.x + (pb.x - pa.x) * w.f : pb.x;
      const z = pa ? pa.z + (pb.z - pa.z) * w.f : pb.z;
      out.set(id, {
        x,
        z,
        yaw: pa ? lerpAngle(pa.yaw, pb.yaw, w.f) : pb.yaw,
        hp: pb.hp,
        maxHp: pb.maxHp,
        alive: pb.alive,
        shield: pb.shield,
        domeTicks: pb.domeTicks,
        burnStacks: pb.burnStacks,
        marked: pb.markTicks > 0,
        sunder: pb.sunderTicks > 0,
        kit: pb.kit,
      });
    }
    return out;
  }

  sampleEffects(now: number): Map<number, EffectPose> {
    const out = new Map<number, EffectPose>();
    const w = this.window(now);
    if (!w) return out;

    for (const [id, eb] of w.b.effects) {
      const ea = w.a.effects.get(id);
      out.set(id, {
        id,
        kind: eb.kind,
        x: ea ? ea.x + (eb.x - ea.x) * w.f : eb.x,
        z: ea ? ea.z + (eb.z - ea.z) * w.f : eb.z,
        radius: eb.radius,
        delay: eb.delay,
        owner: eb.owner,
        cid: eb.cid,
        slot: eb.slot,
        kit: eb.kit,
      });
    }
    return out;
  }
}
