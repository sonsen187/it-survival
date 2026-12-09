export interface Vec2 {
  x: number;
  z: number;
}

export type Slot = 0 | 1 | 2 | 3;
export type AbilityRole = 'poke' | 'cc' | 'burst' | 'defense' | 'mobility';
export type CastType = 'direction' | 'point' | 'self';

export interface CastInput {
  slot: Slot;
  x: number;
  z: number;
  /** Client-side id used to reconcile the predicted effect with the server one. */
  cid?: number;
}

export interface PlayerInput {
  seq: number;
  moveX: number;
  moveZ: number;
  aimX: number;
  aimZ: number;
  cast?: CastInput;
  attack?: boolean;
  /** Client-side id for the predicted basic attack projectile. */
  acid?: number;
  /** Explicit basic attack target; falls back to the nearest visible enemy. */
  targetId?: string;
  /** Opt-in loot interaction (kit equip). */
  interact?: boolean;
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
  ack: number;
  kit: string;
  /** Remaining cooldown ticks per slot. */
  cd: [number, number, number, number];
  /** Remaining ticks until the next basic attack. */
  atkCd: number;
  shield: number;
  shieldTicks: number;
  rootTicks: number;
  stunTicks: number;
  stealthTicks: number;
  stacks: number;
  stackTicks: number;
  /** Hỏa Linh Burn stacks (max 3); refreshed by each new application. */
  burnStacks: number;
  /** Remaining Burn ticks before the stacks expire. */
  burnTicks: number;
  /** Player credited for Burn tick damage, including the final tick. */
  burnOwner: string;
  /** Remaining Hắc Ảnh Mark ticks; consumed by the marker's basic or Ám Sát. */
  markTicks: number;
  /** Assassin id that applied the current Mark. */
  markOwner: string;
  /** Remaining Thiết Bích Sunder ticks; amplifies all incoming damage. */
  sunderTicks: number;
  domeTicks: number;
  domeReduction: number;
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

export interface EffectState {
  id: number;
  kind: 'projectile' | 'aoe';
  owner: string;
  x: number;
  z: number;
  vx: number;
  vz: number;
  radius: number;
  damage: number;
  ttl: number;
  delay: number;
  root: number;
  traveled: number;
  maxDistance: number;
  cid?: number;
  /** Slot (0..3) of the ability that spawned the effect, for kit-specific VFX. */
  slot?: Slot;
  /** Caster's kit id at spawn time, for kit-specific VFX. */
  kit?: string;
  execute?: number;
  stun: number;
  pull?: boolean;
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
  /** Kit id of the damage owner at the moment of the hit. */
  kit?: string;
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
}
