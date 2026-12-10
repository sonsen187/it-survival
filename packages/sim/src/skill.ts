import type { Slot } from './types';

/** Cast phases; seconds everywhere, converted to ticks at cast time. */
export interface Timeline {
  windup: number;
  active: number;
  recovery: number;
}

export type ShapeKind = 'circle' | 'cone' | 'line' | 'projectile' | 'self';
export type CastKind = 'direction' | 'point' | 'self' | 'target';
export type AbilityTag = 'poke' | 'cc' | 'burst' | 'defense' | 'mobility' | 'sustain';

/** Status the hit applies. Durations are seconds before CC diminishing returns. */
export interface StatusDef {
  kind: 'stun' | 'root' | 'wounded' | 'slow';
  duration: number;
  /** 0..1, default 1. */
  chance?: number;
  /** Slow only: fraction of movement speed removed (0.3 = -30%). */
  amount?: number;
  /** Only the cast's primary target (locked/aimed enemy) receives it. */
  primaryOnly?: boolean;
}

/** Linear distance scaling: value at `over` meters. Base value is the def value. */
export interface Ramp {
  to: number;
  over: number;
}

export interface FieldDef {
  radius: number;
  /** Seconds the field lives once spawned. */
  duration: number;
  /** Seconds between damage ticks. */
  interval: number;
  /** Damage per tick, fraction of ATK. */
  damage: number;
  /** Every `every` seconds fire one projectile at the nearest enemy in the ring. */
  volley?: { every: number; beyond: number; damage: number; speed: number };
}

/** One damage event inside an ability's active phase. */
export interface HitDef {
  /** Seconds after the active phase starts. */
  at: number;
  shape: ShapeKind;
  /** circle/self/projectile: hit radius; cone: reach radius. */
  radius?: number;
  /** cone: full aperture in degrees (default 90). */
  angle?: number;
  /** line: length in meters. */
  length?: number;
  /** line/projectile: hit width in meters. */
  width?: number;
  /** projectile speed, m/s. */
  speed?: number;
  /** projectile range, meters. */
  range?: number;
  /** projectile passes through enemies. */
  pierce?: boolean;
  /** Projectiles spawned per hit (spread fan). */
  count?: number;
  /** Fan spread in degrees, centered on the cast direction. */
  spread?: number;
  /** Damage as a fraction of ATK. 0 = no direct damage (field-only hit). */
  damage: number;
  damageRamp?: Ramp;
  status?: StatusDef[];
  /** Scales status durations by distance like damageRamp. */
  statusRamp?: Ramp;
  /** At most this many hits on the same enemy from one cast (fan cap). */
  maxPerTarget?: number;
  /** Leaves a persistent field centered on the impact point. */
  field?: FieldDef;
}

/** Self buffs applied at the active-phase start. */
export interface BuffDef {
  /** Shield as a fraction of max HP. */
  shieldPct?: number;
  shieldDur?: number;
  /** Instant heal as a fraction of max HP. */
  healPct?: number;
  /** Damage reduction fraction (0.35 = -35% incoming). */
  dr?: number;
  drDur?: number;
  /** Movement speed bonus fraction (0.3 = +30%). */
  speed?: number;
  speedDur?: number;
  /** Dodge chance (0.35 = 35% of hits miss). */
  evade?: number;
  evadeDur?: number;
}

export interface MoveDef {
  /** Dash/leap: travel along the cast line at `speed`, capped at `distance`. */
  travel?: { distance: number; speed: number };
  /** Fraction of normal speed the caster may keep during the active phase. */
  activeSpeed?: number;
  /** Active phase survives stun (otherwise stun cancels the cast). */
  channel?: boolean;
  /** Movement during recovery does not cancel the cast. */
  keepRecovery?: boolean;
}

/** Clip names are from the shared KayKit adventurer rig; '' keeps locomotion. */
export interface AnimDef {
  windup?: string;
  active?: string;
  /** Procedural yaw spin, degrees per second (whirl). */
  spin?: number;
  /** Procedural vertical arc height in meters (leap). */
  arc?: number;
  /** Per-step clip list for basic combo swings. */
  steps?: string[];
}

export interface AbilityDef {
  id: string;
  name: string;
  description: string;
  icon: string;
  slot: Slot;
  cast: CastKind;
  range: number;
  cooldown: number;
  timeline: Timeline;
  hits: HitDef[];
  buff?: BuffDef;
  move?: MoveDef;
  /** Non-locking: buffs apply, the caster keeps full control immediately. */
  free?: boolean;
  tags: AbilityTag[];
  anim: AnimDef;
  /** VFX renderer id (client); usually the ability id. */
  fx: string;
  /** SFX bank id (client); usually the ability id. */
  sfx: string;
  color: string;
}

export interface BasicStepTiming {
  /** Seconds from this swing's start to the earliest start of the next one. */
  cycle: number;
  timeline: Timeline;
}

export interface BasicDef {
  id: string;
  name: string;
  description: string;
  icon: string;
  range: number;
  /** Per-combo-step timing; index matches `hits`. */
  steps: BasicStepTiming[];
  /** One hit per combo step; the caster cycles through them. */
  hits: HitDef[];
  /** Seconds of no attack before the combo returns to step 0. */
  comboReset: number;
  anim: AnimDef;
  fx: string;
  sfx: string;
  color: string;
}

export interface KitDef {
  id: string;
  name: string;
  hp: number;
  atk: number;
  speed: number;
  emblem: string;
  color: string;
  color2: string;
  basic: BasicDef;
  /** Empty for the unarmed weapon kit. */
  abilities: AbilityDef[];
  /** Weapon-only kit: no skill slots, not offered in the lobby. */
  weaponOnly?: boolean;
}
