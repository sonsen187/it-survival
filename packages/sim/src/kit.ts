import type { AbilityRole, CastType } from './types';

export interface ProjectileEffectDef {
  kind: 'projectile';
  speed: number;
  damage: number;
  radius: number;
  range: number;
  /** Hook: pull the hit target to 2m in front of the caster. */
  pull?: boolean;
}

export interface AoeEffectDef {
  kind: 'aoe';
  radius: number;
  damage: number;
  delay: number;
  root: number;
  /** Multiplies damage by 2 when the target is below this HP fraction. */
  execute?: number;
}

export interface ShieldEffectDef {
  kind: 'shield';
  amount: number;
  duration: number;
}

export interface DashEffectDef {
  kind: 'dash';
  distance: number;
  damage: number;
  radius: number;
  stun?: number;
}

export interface StealthEffectDef {
  kind: 'stealth';
  duration: number;
  speedMul: number;
}

export interface DomeEffectDef {
  kind: 'dome';
  duration: number;
  reduction: number;
}

export type AbilityEffectDef =
  | ProjectileEffectDef
  | AoeEffectDef
  | ShieldEffectDef
  | DashEffectDef
  | StealthEffectDef
  | DomeEffectDef;

export type PassiveDef =
  | { kind: 'range_damage'; minDistance: number; multiplier: number }
  | { kind: 'kill_cd_refund'; factor: number }
  | { kind: 'stack_basic'; maxStacks: number; perStackMaxHp: number; decay: number };

export interface AbilityDef {
  name: string;
  role: AbilityRole;
  cast: CastType;
  cooldown: number;
  range: number;
  effect: AbilityEffectDef;
}

export interface BasicDef {
  kind: 'projectile' | 'melee';
  damage: number;
  range: number;
  cooldown: number;
  speed?: number;
  radius?: number;
}

export interface KitDef {
  id: string;
  name: string;
  archetype: 'mage' | 'assassin' | 'tank';
  hp: number;
  passive: PassiveDef;
  basic: BasicDef;
  abilities: [AbilityDef, AbilityDef, AbilityDef, AbilityDef];
}

export const HOA_LINH: KitDef = {
  id: 'hoa_linh',
  name: 'Hỏa Linh',
  archetype: 'mage',
  hp: 1000,
  passive: { kind: 'range_damage', minDistance: 8, multiplier: 1.12 },
  basic: { kind: 'projectile', damage: 60, range: 8, cooldown: 0.85, speed: 18, radius: 0.4 },
  abilities: [
    {
      name: 'Hỏa Cầu',
      role: 'poke',
      cast: 'direction',
      cooldown: 3.5,
      range: 13,
      effect: { kind: 'projectile', speed: 22, damage: 140, radius: 0.5, range: 13 },
    },
    {
      name: 'Vòng Lửa',
      role: 'cc',
      cast: 'point',
      cooldown: 9,
      range: 10,
      effect: { kind: 'aoe', radius: 3.5, damage: 60, delay: 0, root: 1 },
    },
    {
      name: 'Kết Giới',
      role: 'defense',
      cast: 'self',
      cooldown: 12,
      range: 0,
      effect: { kind: 'shield', amount: 200, duration: 2 },
    },
    {
      name: 'Thiên Thạch',
      role: 'burst',
      cast: 'point',
      cooldown: 45,
      range: 14,
      effect: { kind: 'aoe', radius: 5, damage: 350, delay: 1, root: 0 },
    },
  ],
};

export const HAC_ANH: KitDef = {
  id: 'hac_anh',
  name: 'Hắc Ảnh',
  archetype: 'assassin',
  hp: 1150,
  passive: { kind: 'kill_cd_refund', factor: 0.3 },
  basic: { kind: 'melee', damage: 80, range: 2.5, cooldown: 0.71 },
  abilities: [
    {
      name: 'Lướt',
      role: 'mobility',
      cast: 'direction',
      cooldown: 5,
      range: 5,
      effect: { kind: 'dash', distance: 5, damage: 150, radius: 2 },
    },
    {
      name: 'Phi Tiêu',
      role: 'burst',
      cast: 'direction',
      cooldown: 6,
      range: 9,
      effect: { kind: 'projectile', speed: 20, damage: 120, radius: 0.5, range: 9 },
    },
    {
      name: 'Tàng Hình',
      role: 'mobility',
      cast: 'self',
      cooldown: 14,
      range: 0,
      effect: { kind: 'stealth', duration: 2, speedMul: 1.2 },
    },
    {
      name: 'Ám Sát',
      role: 'burst',
      cast: 'point',
      cooldown: 50,
      range: 3,
      effect: { kind: 'aoe', radius: 1.5, damage: 250, delay: 0, root: 0, execute: 0.35 },
    },
  ],
};

export const THIET_BICH: KitDef = {
  id: 'thiet_bich',
  name: 'Thiết Bích',
  archetype: 'tank',
  hp: 1600,
  passive: { kind: 'stack_basic', maxStacks: 3, perStackMaxHp: 0.06, decay: 8 },
  basic: { kind: 'melee', damage: 70, range: 3, cooldown: 1 },
  abilities: [
    {
      name: 'Khiên',
      role: 'defense',
      cast: 'self',
      cooldown: 10,
      range: 0,
      effect: { kind: 'shield', amount: 300, duration: 3 },
    },
    {
      name: 'Dash Choáng',
      role: 'cc',
      cast: 'direction',
      cooldown: 8,
      range: 6,
      effect: { kind: 'dash', distance: 6, damage: 100, radius: 2, stun: 0.6 },
    },
    {
      name: 'Móc',
      role: 'cc',
      cast: 'direction',
      cooldown: 12,
      range: 8,
      effect: { kind: 'projectile', speed: 45, damage: 80, radius: 0.9, range: 8, pull: true },
    },
    {
      name: 'Thành Trì',
      role: 'defense',
      cast: 'self',
      cooldown: 55,
      range: 0,
      effect: { kind: 'dome', duration: 4, reduction: 0.4 },
    },
  ],
};

export const KITS: Record<string, KitDef> = {
  [HOA_LINH.id]: HOA_LINH,
  [HAC_ANH.id]: HAC_ANH,
  [THIET_BICH.id]: THIET_BICH,
};

const MAGE_ROLES: AbilityRole[] = ['defense', 'poke', 'cc', 'burst'];

/** Composition rules from the design doc; violated kits fail at import time. */
export function validateKit(kit: KitDef): void {
  if (!kit.basic) throw new Error(`kit ${kit.id}: missing basic attack`);
  const roles = kit.abilities.map((a) => a.role);

  if (kit.archetype === 'mage') {
    const got = [...roles].sort();
    const want = [...MAGE_ROLES].sort();
    if (got.join(',') !== want.join(',')) {
      throw new Error(`kit ${kit.id}: mage needs [${want.join(', ')}], got [${got.join(', ')}]`);
    }
    return;
  }

  if (kit.archetype === 'assassin') {
    const burst = roles.filter((r) => r === 'burst').length;
    const mobility = roles.filter((r) => r === 'mobility').length;
    if (burst !== 2 || mobility < 1 || mobility > 2) {
      throw new Error(`kit ${kit.id}: assassin needs 2 burst + 1-2 mobility, got [${roles.join(', ')}]`);
    }
    return;
  }

  if (kit.archetype === 'tank') {
    const defense = roles.filter((r) => r === 'defense').length;
    const cc = roles.filter((r) => r === 'cc').length;
    if (defense !== 2 || cc !== 2) {
      throw new Error(`kit ${kit.id}: tank needs 2 defense + 2 cc, got [${roles.join(', ')}]`);
    }
  }
}

validateKit(HOA_LINH);
validateKit(HAC_ANH);
validateKit(THIET_BICH);
