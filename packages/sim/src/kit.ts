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
  /** Vietnamese player-facing description, including combo hints. */
  description: string;
  role: AbilityRole;
  cast: CastType;
  cooldown: number;
  range: number;
  effect: AbilityEffectDef;
}

export interface BasicDef {
  kind: 'projectile' | 'melee';
  /** Vietnamese player-facing description, including combo hints. */
  description: string;
  damage: number;
  range: number;
  cooldown: number;
  speed?: number;
  radius?: number;
  /** Mage: also hits enemies within `radius` of the primary target for `factor` of the damage. */
  splash?: { radius: number; factor: number };
  /** Assassin: multiplies basic damage against targets below `threshold` HP fraction. */
  executeBonus?: { threshold: number; multiplier: number };
  /** Tank: multiplies basic damage while the attacker has any shield. */
  shieldBonus?: number;
  /** Hỏa Linh: Burn stacks applied on hit. */
  burnStacks?: number;
  /** Hắc Ảnh: multiplies damage against the marker's own Mark, then consumes it. */
  markBonus?: number;
}

export interface KitDef {
  id: string;
  name: string;
  /** Vietnamese passive description with a short combo hint. */
  passiveText: string;
  archetype: 'mage' | 'assassin' | 'tank';
  hp: number;
  passive: PassiveDef;
  basic: BasicDef;
  abilities: [AbilityDef, AbilityDef, AbilityDef, AbilityDef];
}

export const HOA_LINH: KitDef = {
  id: 'hoa_linh',
  name: 'Hỏa Linh',
  passiveText:
    'Nội tại: đánh xa hơn 8m tăng 12% sát thương. Đòn thường gây 1 Bỏng; Thiên Thạch +40 sát thương mỗi stack Bỏng. Combo: Vòng Lửa (E) → Thiên Thạch (F).',
  archetype: 'mage',
  hp: 1000,
  passive: { kind: 'range_damage', minDistance: 8, multiplier: 1.12 },
  basic: {
    kind: 'projectile',
    description:
      'Ném cầu lửa tầm xa, nổ lan 2.2m và gây 1 Bỏng (tối đa 3 stack, 8 DPS/stack trong 3s). Dùng Vòng Lửa để Thiên Thạch giáng trúng.',
    damage: 60,
    range: 8,
    cooldown: 0.85,
    speed: 18,
    radius: 0.4,
    splash: { radius: 2.2, factor: 0.4 },
    burnStacks: 1,
  },
  abilities: [
    {
      name: 'Hỏa Cầu',
      description: 'Bắn cầu lửa xuyên 13m, sát thương 140 và gây 2 Bỏng.',
      role: 'poke',
      cast: 'direction',
      cooldown: 3.5,
      range: 13,
      effect: { kind: 'projectile', speed: 22, damage: 140, radius: 0.5, range: 13 },
    },
    {
      name: 'Vòng Lửa',
      description:
        'Trói kẻ địch trong vòng lửa 1s và gây 1 Bỏng sau sát thương. Combo với Thiên Thạch.',
      role: 'cc',
      cast: 'point',
      cooldown: 9,
      range: 10,
      effect: { kind: 'aoe', radius: 3.5, damage: 60, delay: 0, root: 1 },
    },
    {
      name: 'Kết Giới',
      description: 'Tạo khiên 200 trong 2s, giúp sống sót khi lao vào giao tranh.',
      role: 'defense',
      cast: 'self',
      cooldown: 12,
      range: 0,
      effect: { kind: 'shield', amount: 200, duration: 2 },
    },
    {
      name: 'Thiên Thạch',
      description:
        'Thiên thạch rơi sau 1s gây 350 sát thương, +40 mỗi stack Bỏng và xóa Bỏng. Thả sau Vòng Lửa để chắc chắn trúng.',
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
  passiveText:
    'Nội tại: hạ gục giảm 30% hồi chiêu còn lại. Lướt (Q) và Phi Tiêu (E) gây Dấu; đòn thường/Ám Sát (F) +25% lên mục tiêu bị dấu của mình. Combo: Phi Tiêu → Ám Sát.',
  archetype: 'assassin',
  hp: 1150,
  passive: { kind: 'kill_cd_refund', factor: 0.3 },
  basic: {
    kind: 'melee',
    description:
      'Chém cận chiến; +30% lên mục tiêu dưới 35% máu và +25% lên mục tiêu bị Dấu của mình (xóa Dấu).',
    damage: 80,
    range: 2.5,
    cooldown: 0.71,
    executeBonus: { threshold: 0.35, multiplier: 1.3 },
    markBonus: 1.25,
  },
  abilities: [
    {
      name: 'Lướt',
      description: 'Lướt 5m gây 150 sát thương và gây Dấu lên mục tiêu trúng đòn.',
      role: 'mobility',
      cast: 'direction',
      cooldown: 5,
      range: 5,
      effect: { kind: 'dash', distance: 5, damage: 150, radius: 2 },
    },
    {
      name: 'Phi Tiêu',
      description: 'Phóng phi tiêu 9m gây 120 sát thương và gây Dấu lên mục tiêu.',
      role: 'burst',
      cast: 'direction',
      cooldown: 6,
      range: 9,
      effect: { kind: 'projectile', speed: 20, damage: 120, radius: 0.5, range: 9 },
    },
    {
      name: 'Tàng Hình',
      description: 'Tàng hình 2s và tăng tốc, dùng để áp sát bất ngờ.',
      role: 'mobility',
      cast: 'self',
      cooldown: 14,
      range: 0,
      effect: { kind: 'stealth', duration: 2, speedMul: 1.2 },
    },
    {
      name: 'Ám Sát',
      description:
        'Gây 250 sát thương, nhân đôi lên mục tiêu dưới 35% máu; +25% và xóa Dấu của mình. Combo: Phi Tiêu (E) → Ám Sát (F).',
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
  passiveText:
    'Nội tại: đỡ đòn hoặc trúng chiêu tích stack, đòn thường thêm sát thương theo máu tối đa. Móc (R) gây Suy Yếu +15% sát thương nhận vào. Combo: Móc → Dash Choáng → đòn thường.',
  archetype: 'tank',
  hp: 1600,
  passive: { kind: 'stack_basic', maxStacks: 3, perStackMaxHp: 0.06, decay: 8 },
  basic: {
    kind: 'melee',
    description: 'Đánh cận chiến; +25% sát thương khi còn khiên.',
    damage: 70,
    range: 3,
    cooldown: 1,
    shieldBonus: 1.25,
  },
  abilities: [
    {
      name: 'Khiên',
      description: 'Tạo khiên 300 trong 3s; đòn thường mạnh hơn khi còn khiên.',
      role: 'defense',
      cast: 'self',
      cooldown: 10,
      range: 0,
      effect: { kind: 'shield', amount: 300, duration: 3 },
    },
    {
      name: 'Dash Choáng',
      description: 'Lao 6m gây 100 sát thương và choáng 0.6s, mở đầu cho Móc.',
      role: 'cc',
      cast: 'direction',
      cooldown: 8,
      range: 6,
      effect: { kind: 'dash', distance: 6, damage: 100, radius: 2, stun: 0.6 },
    },
    {
      name: 'Móc',
      description:
        'Móc kéo mục tiêu về trước mặt, gây 80 sát thương và Suy Yếu 3s (+15% sát thương nhận vào). Combo: Móc (R) → Dash Choáng (E).',
      role: 'cc',
      cast: 'direction',
      cooldown: 12,
      range: 8,
      effect: { kind: 'projectile', speed: 45, damage: 80, radius: 0.9, range: 8, pull: true },
    },
    {
      name: 'Thành Trì',
      description:
        'Giảm 40% sát thương nhận vào trong 4s, dùng để giữ vị trí sau khi Móc.',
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
