import type { ShapeKind } from './skill';

export interface Vec2 {
  x: number;
  z: number;
}

export type Slot = 0 | 1 | 2 | 3;
export type CastPhase = 'windup' | 'active' | 'recovery';

export interface CastInput {
  slot: Slot;
  x: number;
  z: number;
  /** Client-side id used to reconcile the predicted effect with the server one. */
  cid?: number;
  /** Locked enemy for `target` casts. */
  targetId?: string;
}

export interface PlayerInput {
  seq: number;
  moveX: number;
  moveZ: number;
  aimX: number;
  aimZ: number;
  cast?: CastInput;
  attack?: boolean;
  /** Client-side id for the predicted basic attack. */
  acid?: number;
  /** Explicit basic attack target; falls back to the nearest visible enemy. */
  targetId?: string;
  /** Opt-in loot interaction (kit equip). */
  interact?: boolean;
}

/** One cast's deterministic timeline state; basic attacks use slot -1. */
export interface CastState {
  /** Ability or basic id. */
  ability: string;
  slot: number;
  phase: CastPhase;
  /** Remaining ticks in the current phase. */
  ticks: number;
  /** Ticks since the active phase started; 0 during windup. */
  elapsed: number;
  /** Aim point snapshotted when the windup started. */
  x: number;
  z: number;
  /** Unit cast direction. */
  dx: number;
  dz: number;
  targetId?: string;
  cid?: number;
  /** Unique per cast; effects spawned by this cast carry it. */
  castId: number;
  /** Outstanding hits: active-relative tick and index into the def's hit list. */
  pending: { at: number; i: number }[];
  /** Caster position at active start (line origin). */
  sx: number;
  sz: number;
  /** Basic combo step used by this swing (0 for skills). */
  step: number;
}

export interface PlayerState {
  id: string;
  x: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  hp: number;
  maxHp: number;
  /** Attack stat; damage defs are fractions of it. */
  atk: number;
  ack: number;
  kit: string;
  /** Remaining cooldown ticks per slot. */
  cd: [number, number, number, number];
  /** Remaining ticks until the next basic attack. */
  atkCd: number;
  /** Global cooldown ticks shared by every offensive cast. */
  gcdTicks: number;
  cast: CastState | null;
  nextCastId: number;
  shield: number;
  shieldTicks: number;
  rootTicks: number;
  stunTicks: number;
  /** Heal received is halved while this is positive. */
  woundedTicks: number;
  slowTicks: number;
  slowPct: number;
  evadeTicks: number;
  evadePct: number;
  drTicks: number;
  drPct: number;
  /** Buff speed bonus fraction while speedTicks > 0. */
  speedTicks: number;
  speedPct: number;
  /** Basic combo step and the idle timer that resets it. */
  combo: number;
  comboTicks: number;
  /** Consecutive-CC counter inside the diminishing window. */
  ccCount: number;
  ccTick: number;
  /** Remaining channel ticks while equipping a looted kit. */
  swapTicks: number;
  swapKit: string;
  swapCd: [number, number, number, number];
  alive: boolean;
  kills: number;
  /** Total HP damage dealt this match after shield, excluding overkill and zone damage. */
  damageDealt: number;
  /** Server-side bots never loot, per the M2 design decision. */
  isBot?: boolean;
}

/** Pre-resolved status attached to an effect, durations in ticks. */
export interface StatusTick {
  kind: 'stun' | 'root' | 'wounded' | 'slow';
  ticks: number;
  chance: number;
  amount: number;
  primaryOnly: boolean;
}

/** Runtime data for a persistent ground field. */
export interface FieldState {
  radius: number;
  interval: number;
  tickIn: number;
  damage: number;
  volleyEvery: number;
  volleyIn: number;
  beyond: number;
  volleyDamage: number;
  volleySpeed: number;
}

export interface EffectState {
  id: number;
  kind: 'projectile' | 'burst' | 'field';
  owner: string;
  ability: string;
  castId: number;
  x: number;
  z: number;
  /** Projectile velocity; burst cone/line direction (unit). */
  vx: number;
  vz: number;
  radius: number;
  /** Cone aperture in degrees. */
  angle: number;
  /** Line length. */
  length: number;
  /** Absolute HP damage at the base distance. */
  damage: number;
  /** Absolute HP damage at `damageRange`; 0 = no ramp. */
  damageTo: number;
  damageRange: number;
  ttl: number;
  delay: number;
  traveled: number;
  maxDistance: number;
  pierce: boolean;
  /** Enemies already hit by this projectile. */
  hitIds: number[];
  /** Per-cast hit cap on one enemy; 0 = unlimited. */
  maxPerTarget: number;
  status: StatusTick[];
  /** Status duration scale at `statusRange`; 0 = no ramp. */
  statusTo: number;
  statusRange: number;
  field: FieldState | null;
  cid?: number;
  slot: number;
  shape: ShapeKind;
  /** Primary cast target (locked enemy) for target skills. */
  primary?: string;
  /** Basic combo step 4: heavier hit feedback. */
  heavy?: boolean;
  /** Basic combo step that spawned this effect, for step-specific VFX. */
  step?: number;
}

export interface LootItem {
  id: number;
  kind: 'kit' | 'heal';
  x: number;
  z: number;
  kit?: string;
  cd?: [number, number, number, number];
}

export interface BoxCollider {
  x: number;
  z: number;
  hw: number;
  hd: number;
}

export interface KitSpawn {
  x: number;
  z: number;
  kit: string;
}

export interface MapData {
  size: number;
  boxes: BoxCollider[];
  spawns: Vec2[];
  kitSpawns: KitSpawn[];
  healSpawns: Vec2[];
}

export interface HitEvent {
  x: number;
  z: number;
  amount: number;
  /** Attacker position at the moment of a basic attack hit. */
  sx?: number;
  sz?: number;
  basic?: boolean;
  /** Ability id that caused the hit, for VFX/audio. */
  ability?: string;
  /** Kit id of the damage owner at the moment of the hit. */
  kit?: string;
  /** The defender dodged (evade buff); amount is 0. */
  evaded?: boolean;
  /** Heavy hit (basic combo step 4). */
  heavy?: boolean;
  /** Basic combo step (0-based) that caused the hit, for VFX. */
  step?: number;
}

export interface StepOptions {
  zone?: boolean;
  loot?: boolean;
  end?: boolean;
}

export interface KillEvent {
  killer: string | null;
  victim: string;
}

/** One-shot combat action broadcast to remote clients for fx/audio. */
export interface ActionEvent {
  owner: string;
  kind: 'basic' | 'cast';
  ability: string;
  /** Basic combo step (0..3). */
  step?: number;
  slot?: Slot;
  x: number;
  z: number;
}

export interface MatchState {
  tick: number;
  players: PlayerState[];
  effects: EffectState[];
  nextEffectId: number;
  loot: LootItem[];
  nextLootId: number;
  ended: boolean;
  winner: string | null;
  hits: HitEvent[];
  kills: KillEvent[];
  /** Successful combat actions since the last snapshot drain. */
  actions: ActionEvent[];
  /** Hits per `${castId}:${targetId}` for fan caps; pruned with the cast's effects. */
  castHits: Record<string, number>;
}
