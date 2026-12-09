import { KITS, TICK_DT, createPlayer, stepMatch } from '@is/sim';
import type { MapData, MatchState, PlayerInput, PlayerState } from '@is/sim';
import type { EffectPose, Pose } from './predict';

const RESPAWN_MS = 1000;
const DUMMY_KITS = ['hoa_linh', 'hac_anh', 'thiet_bich'] as const;
const DUMMY_SPAWNS = [
  { x: 0, z: 4.5 },
  { x: 4.2, z: -2 },
  { x: -4.2, z: -2 },
] as const;

/** Local, serverless practice arena with three respawning target dummies. */
export class Practice {
  readonly state: MatchState;
  readonly player: PlayerState;

  private readonly map: MapData;
  private readonly dummies: PlayerState[] = [];
  private readonly homes: Record<string, { x: number; z: number }> = {};
  private readonly respawnAt = new Map<string, number>();
  private dummyHp: number;
  private acc = 0;
  private seq = 0;

  constructor(map: MapData, kit: string, dummyHp = 2000) {
    this.map = map;
    this.dummyHp = dummyHp;

    const player = createPlayer('you', 0, 0, kit);
    this.player = player;

    for (let i = 0; i < DUMMY_KITS.length; i++) {
      const id = `d${i + 1}`;
      const spawn = DUMMY_SPAWNS[i];
      const dummy = createPlayer(id, spawn.x, spawn.z, DUMMY_KITS[i]);
      dummy.isBot = true;
      dummy.maxHp = dummyHp;
      dummy.hp = dummyHp;
      this.dummies.push(dummy);
      this.homes[id] = { x: spawn.x, z: spawn.z };
    }

    this.state = {
      tick: 0,
      players: [player, ...this.dummies],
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
  }

  step(input: PlayerInput, dt: number): void {
    this.checkRespawns();
    this.acc += dt;

    while (this.acc >= TICK_DT) {
      this.acc -= TICK_DT;
      const queued: PlayerInput = { ...input, seq: ++this.seq };
      stepMatch(this.state, new Map([['you', [queued]]]), this.map, {
        zone: false,
        loot: false,
        end: false,
      });
      // Practice has no pickups; discard the kit a dead dummy drops.
      if (this.state.loot.length > 0) this.state.loot = [];
      this.state.actions = [];
      this.trackDeaths();
    }

    this.checkRespawns();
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
        domeTicks: d.domeTicks,
        burnStacks: d.burnStacks,
        marked: d.markTicks > 0,
        sunder: d.sunderTicks > 0,
        kit: d.kit,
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
        x: e.x,
        z: e.z,
        radius: e.radius,
        delay: e.delay,
        owner: e.owner,
        cid: e.cid,
        slot: e.slot,
        kit: e.kit,
      });
    }
    return out;
  }

  resetCooldowns(): void {
    this.player.cd = [0, 0, 0, 0];
    this.player.atkCd = 0;
  }

  heal(): void {
    const p = this.player;
    p.hp = p.maxHp;
    p.alive = true;
    p.rootTicks = 0;
    p.stunTicks = 0;
    p.shield = 0;
    p.shieldTicks = 0;
    p.domeTicks = 0;
    p.domeReduction = 0;
    p.stacks = 0;
    p.stackTicks = 0;
    p.burnStacks = 0;
    p.burnTicks = 0;
    p.burnOwner = '';
    p.markTicks = 0;
    p.markOwner = '';
    p.sunderTicks = 0;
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
    p.kit = kit;
    if (def) p.maxHp = def.hp;
    p.hp = p.maxHp;
    p.cd = [0, 0, 0, 0];
    p.atkCd = 0;
    p.swapTicks = 0;
    p.swapKit = '';
    p.swapCd = [0, 0, 0, 0];
    p.stacks = 0;
    p.stackTicks = 0;
    p.burnStacks = 0;
    p.burnTicks = 0;
    p.burnOwner = '';
    p.markTicks = 0;
    p.markOwner = '';
    p.sunderTicks = 0;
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
    d.cd = [0, 0, 0, 0];
    d.atkCd = 0;
    d.shield = 0;
    d.shieldTicks = 0;
    d.rootTicks = 0;
    d.stunTicks = 0;
    d.stealthTicks = 0;
    d.stacks = 0;
    d.stackTicks = 0;
    d.burnStacks = 0;
    d.burnTicks = 0;
    d.burnOwner = '';
    d.markTicks = 0;
    d.markOwner = '';
    d.sunderTicks = 0;
    d.domeTicks = 0;
    d.domeReduction = 0;
    d.swapTicks = 0;
    d.swapKit = '';
    d.swapCd = [0, 0, 0, 0];
  }
}
