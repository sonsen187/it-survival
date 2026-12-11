import {
  TICK_DT,
  TICK_RATE,
  createPlayer,
  stepEffects,
  stepPlayer,
  tryBasicAttack,
  tryCast,
  type BasicAttackHint,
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
  kit: string;
  dr: boolean;
  wounded: boolean;
  slowed: boolean;
  evading: boolean;
  stunned: boolean;
  rooted: boolean;
  combo: number;
  cast: {
    ability: string;
    slot: number;
    phase: 'windup' | 'active' | 'recovery';
    ticks: number;
    step?: number;
    /** Snapshotted aim point of this cast. */
    x: number;
    z: number;
    /** Unit cast direction. */
    dx: number;
    dz: number;
  } | null;
}

export interface EffectPose {
  id: number;
  kind: 'projectile' | 'burst' | 'field';
  ability: string;
  shape: 'circle' | 'cone' | 'line' | 'projectile' | 'self';
  x: number;
  z: number;
  vx: number;
  vz: number;
  radius: number;
  angle: number;
  length: number;
  ttl: number;
  delay: number;
  owner: string;
  cid?: number;
  slot: number;
  /** Basic combo step (0..3) that spawned the effect; absent for skills. */
  step?: number;
}

/** Action the local prediction actually started this input, for immediate VFX/audio. */
export interface StartedAction {
  kind: 'basic' | 'cast';
  ability: string;
  slot: number;
  /** Basic only: combo step index used by this swing. */
  combo: number;
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function clonePlayer(p: PlayerState): PlayerState {
  return {
    ...p,
    cd: [p.cd[0], p.cd[1], p.cd[2], p.cd[3]],
    swapCd: [p.swapCd[0], p.swapCd[1], p.swapCd[2], p.swapCd[3]],
    cast: p.cast
      ? { ...p.cast, pending: p.cast.pending.map((hit) => ({ at: hit.at, i: hit.i })) }
      : null,
  };
}

/** Fresh scratch match used to replay unacknowledged inputs without spawning effects. */
function makeMatch(): MatchState {
  return {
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
    castHits: {},
  };
}

/** Prediction scratch state has no enemies, so point the strict basic at the aim target. */
function basicHint(input: PlayerInput, p: PlayerState): BasicAttackHint | undefined {
  if (!input.targetId) return undefined;
  const len = Math.hypot(input.aimX, input.aimZ);
  if (len < 1e-6) return undefined;
  return { id: input.targetId, x: p.x + input.aimX / len, z: p.z + input.aimZ / len };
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
  private fx: MatchState = makeMatch();
  private replay: MatchState = makeMatch();
  /** Predicted cast id → the client cid carried by its effects. */
  private castCids = new Map<number, number>();
  private cidCasts = new Map<number, number>();
  private recentCids = new Map<number, number>();
  private rejected = new Set<number>();

  constructor(spawn: { x: number; z: number }, map: MapData, kit: string) {
    this.map = map;
    this.state = createPlayer('local', spawn.x, spawn.z, kit);
    this.prevX = spawn.x;
    this.prevZ = spawn.z;
    this.prevYaw = 0;
  }

  /** Runs one local input exactly like `stepMatch` does for a single actor. */
  applyLocal(input: PlayerInput): StartedAction | null {
    this.prevX = this.state.x;
    this.prevZ = this.state.z;
    this.prevYaw = this.state.yaw;

    this.fx.tick++;
    this.fx.players.length = 0;
    this.fx.players.push(this.state);
    this.fx.actions.length = 0;
    this.fx.hits.length = 0;
    this.fx.kills.length = 0;

    let action: StartedAction | null = null;
    if (input.cast && tryCast(this.fx, this.state, input.cast, this.map)) {
      const cast = this.state.cast;
      if (cast) {
        this.bindCid(cast.castId, input.cast.cid);
        action = { kind: 'cast', ability: cast.ability, slot: cast.slot, combo: 0 };
      }
    }

    const combo = this.state.combo;
    if (input.attack && tryBasicAttack(this.fx, this.state, input, this.map, basicHint(input, this.state))) {
      const cast = this.state.cast;
      if (cast) {
        this.bindCid(cast.castId, input.acid);
        action = { kind: 'basic', ability: cast.ability, slot: -1, combo };
      }
    }

    stepPlayer(this.fx, this.state, input, this.map, TICK_DT);
    this.pending.push(input);
    if (this.pending.length > 120) this.pending.shift();

    stepEffects(this.fx, this.map);

    this.pruneCasts();
    const now = performance.now();
    for (const [cid, expires] of this.recentCids) {
      if (expires < now) this.recentCids.delete(cid);
    }
    return action;
  }

  /** True when this cid belongs to a cast we already render locally. */
  wasPredicted(cid: number): boolean {
    return this.recentCids.has(cid);
  }

  localEffectPoses(): Map<number, EffectPose> {
    const out = new Map<number, EffectPose>();
    for (const e of this.fx.effects) {
      out.set(-e.id, {
        id: -e.id,
        kind: e.kind,
        ability: e.ability,
        shape: e.shape,
        x: e.x,
        z: e.z,
        vx: e.vx,
        vz: e.vz,
        radius: e.radius,
        angle: e.angle,
        length: e.length,
        ttl: e.ttl,
        delay: e.delay,
        owner: this.state.id,
        cid: e.cid ?? this.castCids.get(e.castId),
        slot: e.slot,
        step: e.step,
      });
    }
    return out;
  }

  /** Server refused the cast: drop the ghost before it flies anywhere. */
  removePredicted(cid: number): void {
    this.recentCids.delete(cid);
    this.rejected.add(cid);
    const castId = this.cidCasts.get(cid);
    this.cidCasts.delete(cid);
    if (castId === undefined) return;
    this.castCids.delete(castId);
    this.fx.effects = this.fx.effects.filter((e) => e.castId !== castId);
    this.pending = this.pending.filter((i) => i.cast?.cid !== cid);
  }

  /** Server state at ack, then every input the server has not seen replayed in order. */
  reconcile(server: PlayerState): void {
    if (!server.alive) {
      this.pending = [];
      this.fx.effects = [];
      this.castCids.clear();
      this.cidCasts.clear();
      this.recentCids.clear();
      this.state = clonePlayer(server);
      this.ex = 0;
      this.ez = 0;
      this.prevX = server.x;
      this.prevZ = server.z;
      this.prevYaw = server.yaw;
      return;
    }

    this.pending = this.pending.filter((i) => i.seq > server.ack);

    const s = clonePlayer(server);
    const fx = this.replay;
    fx.tick++;
    fx.players.length = 0;
    fx.players.push(s);
    fx.effects.length = 0;
    fx.castHits = {};
    fx.actions.length = 0;
    fx.hits.length = 0;
    fx.kills.length = 0;

    for (const input of this.pending) {
      const cid = input.cast?.cid;
      if (input.cast && (cid === undefined || !this.rejected.has(cid))) {
        tryCast(fx, s, input.cast, this.map);
      }
      if (input.attack) tryBasicAttack(fx, s, input, this.map, basicHint(input, s));
      stepPlayer(fx, s, input, this.map, TICK_DT);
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
      kit: s.kit,
      dr: s.drTicks > 0,
      wounded: s.woundedTicks > 0,
      slowed: s.slowTicks > 0,
      evading: s.evadeTicks > 0,
      stunned: s.stunTicks > 0,
      rooted: s.rootTicks > 0,
      combo: s.combo,
      cast: s.cast,
    };
  }

  private bindCid(castId: number, cid: number | undefined): void {
    if (cid === undefined) return;
    const prev = this.cidCasts.get(cid);
    if (prev !== undefined) this.castCids.delete(prev);
    this.castCids.set(castId, cid);
    this.cidCasts.set(cid, castId);
    this.recentCids.set(cid, performance.now() + 8000);
  }

  /** Drop cast→cid entries once neither the cast nor any of its effects remain. */
  private pruneCasts(): void {
    for (const castId of this.castCids.keys()) {
      if (this.state.cast?.castId === castId) continue;
      let alive = false;
      for (const e of this.fx.effects) {
        if (e.castId === castId) {
          alive = true;
          break;
        }
      }
      if (alive) continue;
      const cid = this.castCids.get(castId);
      this.castCids.delete(castId);
      if (cid !== undefined && this.cidCasts.get(cid) === castId) this.cidCasts.delete(cid);
    }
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
        kit: pb.kit,
        dr: pb.drTicks > 0,
        wounded: pb.woundedTicks > 0,
        slowed: pb.slowTicks > 0,
        evading: pb.evadeTicks > 0,
        stunned: pb.stunTicks > 0,
        rooted: pb.rootTicks > 0,
        combo: pb.combo,
        cast: pb.cast,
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
        ability: eb.ability,
        shape: eb.shape,
        x: ea ? ea.x + (eb.x - ea.x) * w.f : eb.x,
        z: ea ? ea.z + (eb.z - ea.z) * w.f : eb.z,
        vx: eb.vx,
        vz: eb.vz,
        radius: eb.radius,
        angle: eb.angle,
        length: eb.length,
        ttl: eb.ttl,
        delay: eb.delay,
        owner: eb.owner,
        cid: eb.cid,
        slot: eb.slot,
        step: eb.step,
      });
    }
    return out;
  }
}
