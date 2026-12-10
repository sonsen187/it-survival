import { KIT_IDS, KITS, TICK_DT, createPlayer, stepMatch } from '@is/sim';
import type {
  ActionEvent,
  CastInput,
  MapData,
  MatchState,
  PlayerInput,
  PlayerState,
} from '@is/sim';
import type { EffectPose, Pose } from './predict';

const RESPAWN_MS = 1000;
const DUMMY_SPAWNS = [
  { x: 0, z: 4.5 },
  { x: 4.2, z: -2 },
  { x: -4.2, z: -2 },
] as const;
const BENCH_COLS = 5;
const BENCH_ROWS = 4;

function shortestAngle(d: number): number {
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function castPose(p: PlayerState): Pose['cast'] {
  const c = p.cast;
  if (!c) return null;
  return {
    ability: c.ability,
    slot: c.slot,
    phase: c.phase,
    ticks: c.ticks,
    step: c.step,
    x: c.x,
    z: c.z,
    dx: c.dx,
    dz: c.dz,
  };
}

function clearCombat(p: PlayerState): void {
  p.cast = null;
  p.gcdTicks = 0;
  p.shield = 0;
  p.shieldTicks = 0;
  p.rootTicks = 0;
  p.stunTicks = 0;
  p.woundedTicks = 0;
  p.slowTicks = 0;
  p.slowPct = 0;
  p.evadeTicks = 0;
  p.evadePct = 0;
  p.drTicks = 0;
  p.drPct = 0;
  p.speedTicks = 0;
  p.speedPct = 0;
  p.combo = 0;
  p.comboTicks = 0;
  p.ccCount = 0;
  p.ccTick = 0;
}

function resetCooldowns(p: PlayerState): void {
  p.cd = [0, 0, 0, 0];
  p.atkCd = 0;
  p.gcdTicks = 0;
}

/** Local, serverless practice arena with respawning target dummies. */
export class Practice {
  readonly state: MatchState;
  readonly player: PlayerState;

  private readonly map: MapData;
  private dummies: PlayerState[] = [];
  private homes: Record<string, { x: number; z: number }> = {};
  private readonly respawnAt = new Map<string, number>();
  private dummyHp: number;
  private noCooldown = false;
  private benchmark = false;
  private acc = 0;
  private seq = 0;
  /** Last tick's local position, used to interpolate the render pose. */
  private prevX = 0;
  private prevZ = 0;
  private prevYaw = 0;
  /** One-shot cast buffered until the next simulation tick consumes it. */
  private queuedCast: CastInput | null = null;

  constructor(map: MapData, kit: string, dummyHp = 2000) {
    this.map = map;
    this.dummyHp = dummyHp;

    this.player = createPlayer('you', 0, 0, kit);
    this.prevX = this.player.x;
    this.prevZ = this.player.z;
    this.prevYaw = this.player.yaw;
    this.buildDummies();
    this.state = {
      tick: 0,
      players: [this.player, ...this.dummies],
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

  private benchPosition(index: number): { x: number; z: number } {
    const col = index % BENCH_COLS;
    const row = Math.floor(index / BENCH_COLS);
    return {
      x: (col - (BENCH_COLS - 1) / 2) * 2.4,
      z: 4.5 + row * 2,
    };
  }

  private buildDummies(): void {
    this.dummies = [];
    this.homes = {};
    this.respawnAt.clear();
    const count = this.benchmark ? BENCH_COLS * BENCH_ROWS : DUMMY_SPAWNS.length;
    for (let i = 0; i < count; i++) {
      const pos = this.benchmark ? this.benchPosition(i) : DUMMY_SPAWNS[i];
      const kit = KIT_IDS[i % KIT_IDS.length];
      const dummy = createPlayer(`d${i + 1}`, pos.x, pos.z, kit);
      dummy.isBot = true;
      dummy.maxHp = this.dummyHp;
      dummy.hp = this.dummyHp;
      this.dummies.push(dummy);
      this.homes[dummy.id] = { x: pos.x, z: pos.z };
    }
  }

  step(input: PlayerInput, dt: number): void {
    this.checkRespawns();
    if (input.cast) this.queuedCast = input.cast;
    this.acc += dt;

    while (this.acc >= TICK_DT) {
      this.acc -= TICK_DT;
      this.prevX = this.player.x;
      this.prevZ = this.player.z;
      this.prevYaw = this.player.yaw;
      if (this.noCooldown) resetCooldowns(this.player);
      const queued: PlayerInput = {
        ...input,
        cast: this.queuedCast ?? undefined,
        seq: ++this.seq,
      };
      this.queuedCast = null;
      stepMatch(this.state, new Map([['you', [queued]]]), this.map, {
        zone: false,
        loot: false,
        end: false,
      });
      if (this.noCooldown) resetCooldowns(this.player);
      // Practice has no pickups; discard anything a dead dummy drops.
      if (this.state.loot.length > 0) this.state.loot = [];
      this.trackDeaths();
    }

    this.checkRespawns();
  }

  /** Local render pose interpolated between the last two simulation ticks. */
  renderPosition(): { x: number; z: number; yaw: number } {
    const a = Math.min(1, Math.max(0, this.acc / TICK_DT));
    return {
      x: this.prevX + (this.player.x - this.prevX) * a,
      z: this.prevZ + (this.player.z - this.prevZ) * a,
      yaw: this.prevYaw + shortestAngle(this.player.yaw - this.prevYaw) * a,
    };
  }

  remotes(): Map<string, Pose> {
    const out = new Map<string, Pose>();
    for (const d of this.dummies) {
      out.set(d.id, {
        x: d.x,
        z: d.z,
        yaw: d.yaw,
        hp: d.hp,
        maxHp: d.maxHp,
        alive: d.alive,
        shield: d.shield,
        kit: d.kit,
        dr: d.drTicks > 0,
        wounded: d.woundedTicks > 0,
        slowed: d.slowTicks > 0,
        evading: d.evadeTicks > 0,
        stunned: d.stunTicks > 0,
        rooted: d.rootTicks > 0,
        combo: d.combo,
        cast: castPose(d),
      });
    }
    return out;
  }

  effects(): Map<number, EffectPose> {
    const out = new Map<number, EffectPose>();
    for (const e of this.state.effects) {
      out.set(e.id, {
        id: e.id,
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
        owner: e.owner,
        cid: e.cid,
        slot: e.slot,
        step: e.step,
      });
    }
    return out;
  }

  resetCooldowns(): void {
    resetCooldowns(this.player);
  }

  setNoCooldown(on: boolean): void {
    this.noCooldown = on;
    if (on) resetCooldowns(this.player);
  }

  isNoCooldown(): boolean {
    return this.noCooldown;
  }

  setBenchmark(on: boolean): void {
    if (this.benchmark === on) return;
    this.benchmark = on;
    this.buildDummies();
    this.state.players = [this.player, ...this.dummies];
    this.state.effects = [];
    this.state.hits = [];
    this.state.actions = [];
    this.state.castHits = {};
  }

  isBenchmark(): boolean {
    return this.benchmark;
  }

  heal(): void {
    const p = this.player;
    p.hp = p.maxHp;
    p.alive = true;
    clearCombat(p);
    resetCooldowns(p);
    p.swapTicks = 0;
    p.swapKit = '';
    p.swapCd = [0, 0, 0, 0];
  }

  respawnDummies(): void {
    this.respawnAt.clear();
    for (const d of this.dummies) this.resetDummy(d);
  }

  setKit(kit: string): void {
    const p = this.player;
    const def = KITS[kit];
    if (!def) return;
    p.kit = kit;
    p.maxHp = def.hp;
    p.atk = def.atk;
    p.hp = p.maxHp;
    clearCombat(p);
    resetCooldowns(p);
    p.swapTicks = 0;
    p.swapKit = '';
    p.swapCd = [0, 0, 0, 0];
  }

  setDummyHp(hp: number): void {
    this.dummyHp = hp;
    for (const d of this.dummies) {
      d.maxHp = hp;
      if (d.alive) {
        d.hp = hp;
      } else {
        this.respawnAt.delete(d.id);
        this.resetDummy(d);
      }
    }
  }

  drainHits(): MatchState['hits'] {
    const hits = this.state.hits;
    this.state.hits = [];
    return hits;
  }

  drainActions(): ActionEvent[] {
    const actions = this.state.actions;
    this.state.actions = [];
    return actions;
  }

  private trackDeaths(): void {
    const now = performance.now();
    for (const d of this.dummies) {
      if (d.alive) {
        this.respawnAt.delete(d.id);
      } else if (!this.respawnAt.has(d.id)) {
        this.respawnAt.set(d.id, now + RESPAWN_MS);
      }
    }
  }

  private checkRespawns(): void {
    if (this.respawnAt.size === 0) return;
    const now = performance.now();
    for (const d of this.dummies) {
      const at = this.respawnAt.get(d.id);
      if (at === undefined || now < at) continue;
      this.respawnAt.delete(d.id);
      this.resetDummy(d);
    }
  }

  private resetDummy(d: PlayerState): void {
    const home = this.homes[d.id];
    if (!home) return;
    d.x = home.x;
    d.z = home.z;
    d.vx = 0;
    d.vz = 0;
    d.yaw = 0;
    d.maxHp = this.dummyHp;
    d.hp = d.maxHp;
    d.alive = true;
    clearCombat(d);
    resetCooldowns(d);
    d.kills = 0;
    d.damageDealt = 0;
  }
}
