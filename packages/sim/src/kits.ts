import type { AbilityDef, BasicDef, BasicStepTiming, HitDef, KitDef } from './skill';
import type { Slot } from './types';

/**
 * Full skill system data. Everything the simulation and the client need is
 * declared here: costs, ranges, timelines, hit shapes, statuses, buffs, anim
 * clips, VFX/SFX banks and icons. No skill numbers live in engine code.
 */

const SWORD = '#3AA8FF';
const SWORD_2 = '#EAF6FF';
const HAMMER = '#F2B632';
const HAMMER_2 = '#B5482A';
const FIRE = '#FF6A1F';
const FIRE_2 = '#D7261E';

/** Whirl: six hits, one every 0.5s over 3s. */
function whirlHits(): HitDef[] {
  const hits: HitDef[] = [];
  for (let i = 0; i < 6; i++) {
    hits.push({ at: i * 0.5, shape: 'circle', radius: 3.2, damage: 0.5 });
  }
  return hits;
}

/* ------------------------------------------------------------------ */
/* 1. THÁI HƯ KIẾM TÔNG — kiếm, đánh xa                               */
/* ------------------------------------------------------------------ */

export const THAI_HU_KIEM_TONG: KitDef = {
  id: 'thai_hu_kiem_tong',
  name: 'Thái Hư Kiếm Tông',
  hp: 1000,
  atk: 100,
  speed: 5,
  emblem: 'sword_emblem',
  color: SWORD,
  color2: SWORD_2,
  basic: {
    id: 'sword_basic',
    name: 'Lưu Vân Kiếm',
    description:
      'Ba nhịp chém nhanh phóng kiếm khí 11m; nhịp 4 tụ lực, kiếm khí lớn hơn gây sát thương cao.',
    icon: 'sword_basic',
    range: 11,
    steps: [
      { cycle: 0.26, timeline: { windup: 0.05, active: 0.04, recovery: 0.17 } },
      { cycle: 0.26, timeline: { windup: 0.05, active: 0.04, recovery: 0.17 } },
      { cycle: 0.26, timeline: { windup: 0.05, active: 0.04, recovery: 0.17 } },
      { cycle: 0.72, timeline: { windup: 0.32, active: 0.06, recovery: 0.34 } },
    ],
    hits: [
      { at: 0, shape: 'projectile', radius: 1, width: 1, speed: 20, range: 11, damage: 0.24 },
      { at: 0, shape: 'projectile', radius: 1, width: 1, speed: 20, range: 11, damage: 0.24 },
      {
        at: 0,
        shape: 'projectile',
        radius: 1,
        width: 1,
        speed: 20,
        range: 11,
        damage: 0.27,
        pierce: true,
      },
      { at: 0, shape: 'projectile', radius: 1.5, width: 1.5, speed: 24, range: 11, damage: 0.85 },
    ],
    comboReset: 1,
    anim: {
      windup: 'Sword_Regular_A',
      steps: [
        'Sword_Regular_A',
        'Sword_Regular_B',
        'Sword_Regular_C',
        'Sword_Regular_Combo',
      ],
    },
    fx: 'sword_basic',
    sfx: 'sword_basic',
    color: SWORD,
  },
  abilities: [
    {
      id: 'sword_flying_blade',
      name: 'Kinh Hồng Phi Kiếm',
      description:
        'Phi kiếm bay tới điểm chỉ định (12m), cắm xuống gây 180% Công trong vòng 2m; 30% choáng 1s.',
      icon: 'sword_flying_blade',
      slot: 0,
      cast: 'point',
      range: 12,
      cooldown: 12,
      timeline: { windup: 0.4, active: 0.35, recovery: 0.3 },
      hits: [
        {
          at: 0.3,
          shape: 'circle',
          radius: 2,
          damage: 1.8,
          status: [{ kind: 'stun', duration: 1, chance: 0.3 }],
        },
      ],
      tags: ['burst', 'cc'],
      anim: { windup: 'Spell_Simple_Shoot', active: 'Spell_Simple_Shoot' },
      fx: 'sword_flying_blade',
      sfx: 'sword_flying_blade',
      color: SWORD,
    },
    {
      id: 'sword_twin_burst',
      name: 'Lưỡng Nghi Chấn',
      description:
        'Trận đồ âm dương 3m tại điểm chỉ định (11m): hai đợt 110% Công, mỗi đợt 25% choáng 1s.',
      icon: 'sword_twin_burst',
      slot: 1,
      cast: 'point',
      range: 11,
      cooldown: 10,
      timeline: { windup: 0.5, active: 0.5, recovery: 0.35 },
      hits: [
        {
          at: 0,
          shape: 'circle',
          radius: 3,
          damage: 1.1,
          status: [{ kind: 'stun', duration: 1, chance: 0.25 }],
        },
        {
          at: 0.4,
          shape: 'circle',
          radius: 3,
          damage: 1.1,
          status: [{ kind: 'stun', duration: 1, chance: 0.25 }],
        },
      ],
      tags: ['burst', 'cc'],
      anim: { windup: 'Sword_Regular_A', active: 'Sword_Heavy_Combo' },
      fx: 'sword_twin_burst',
      sfx: 'sword_twin_burst',
      color: SWORD_2,
    },
    {
      id: 'sword_shield',
      name: 'Thái Hư Hộ Thể',
      description: 'Khiên bằng 25% máu tối đa trong 5s. Không khóa hành động.',
      icon: 'sword_shield',
      slot: 2,
      cast: 'self',
      range: 0,
      cooldown: 20,
      timeline: { windup: 0.15, active: 5, recovery: 0.15 },
      hits: [],
      buff: { shieldPct: 0.25, shieldDur: 5 },
      free: true,
      tags: ['defense'],
      anim: { windup: 'Sword_Block' },
      fx: 'sword_shield',
      sfx: 'sword_shield',
      color: SWORD,
    },
    {
      id: 'sword_dash_pierce',
      name: 'Nhất Kiếm Quán Hồng',
      description:
        'Lao 14m xuyên mọi địch: 150%→260% Công và choáng 0,5→1,5s theo khoảng cách.',
      icon: 'sword_dash_pierce',
      slot: 3,
      cast: 'direction',
      range: 14,
      cooldown: 15,
      timeline: { windup: 0.6, active: 0.25, recovery: 0.4 },
      hits: [
        {
          at: 0.25,
          shape: 'line',
          length: 14,
          width: 1.5,
          damage: 1.5,
          damageRamp: { to: 2.6, over: 14 },
          status: [{ kind: 'stun', duration: 0.5 }],
          statusRamp: { to: 1.5, over: 14 },
        },
      ],
      move: { travel: { distance: 14, speed: 56 }, channel: true },
      tags: ['mobility', 'burst', 'cc'],
      anim: { windup: 'Sword_Dash' },
      fx: 'sword_dash_pierce',
      sfx: 'sword_dash_pierce',
      color: SWORD_2,
    },
  ],
};

/* ------------------------------------------------------------------ */
/* 2. HÁM SƠN CHÙY MÔN — song chùy, chống chịu                         */
/* ------------------------------------------------------------------ */

export const HAM_SON_CHUY_MON: KitDef = {
  id: 'ham_son_chuy_mon',
  name: 'Hám Sơn Chùy Môn',
  hp: 1300,
  atk: 100,
  speed: 5,
  emblem: 'hammer_emblem',
  color: HAMMER,
  color2: HAMMER_2,
  basic: {
    id: 'hammer_basic',
    name: 'Khai Sơn Chùy',
    description:
      'Ba nhịp quét chùy nhanh trong cung 90° dài 4m; nhịp 4 tụ lực, quét rộng và nặng hơn.',
    icon: 'hammer_basic',
    range: 4,
    steps: [
      { cycle: 0.3, timeline: { windup: 0.07, active: 0.05, recovery: 0.18 } },
      { cycle: 0.3, timeline: { windup: 0.07, active: 0.05, recovery: 0.18 } },
      { cycle: 0.3, timeline: { windup: 0.07, active: 0.05, recovery: 0.18 } },
      { cycle: 0.8, timeline: { windup: 0.36, active: 0.07, recovery: 0.37 } },
    ],
    hits: [
      { at: 0, shape: 'cone', radius: 4, angle: 90, damage: 0.3 },
      { at: 0, shape: 'cone', radius: 4, angle: 90, damage: 0.3 },
      { at: 0, shape: 'cone', radius: 4, angle: 90, damage: 0.36 },
      { at: 0, shape: 'cone', radius: 4.5, angle: 110, damage: 0.9 },
    ],
    comboReset: 1,
    anim: {
      windup: 'Sword_Heavy_Combo',
      steps: [
        'Sword_Heavy_Combo',
        'Sword_Regular_A',
        'Sword_Regular_B',
        'Sword_Heavy_Combo',
      ],
    },
    fx: 'hammer_basic',
    sfx: 'hammer_basic',
    color: HAMMER,
  },
  abilities: [
    {
      id: 'hammer_leap',
      name: 'Lôi Đình Giáng Thế',
      description:
        'Bật theo parabol 11m, nện xuống gây 170% Công trong 2m và định thân mục tiêu chính 1s.',
      icon: 'hammer_leap',
      slot: 0,
      cast: 'point',
      range: 11,
      cooldown: 9,
      timeline: { windup: 0.2, active: 0.5, recovery: 0.35 },
      hits: [
        {
          at: 0.5,
          shape: 'circle',
          radius: 2,
          damage: 1.7,
          status: [{ kind: 'root', duration: 1, primaryOnly: true }],
        },
      ],
      move: { travel: { distance: 11, speed: 22 }, channel: true },
      tags: ['burst', 'cc', 'mobility'],
      anim: { windup: 'Sword_Heavy_Combo', active: 'Sword_Heavy_Combo', arc: 3 },
      fx: 'hammer_leap',
      sfx: 'hammer_leap',
      color: HAMMER,
    },
    {
      id: 'hammer_whirl',
      name: 'Cuồng Phong Loạn Vũ',
      description:
        'Xoay chùy 3s quanh thân 3,2m: 6 nhịp 50% Công. Di chuyển 60% tốc độ, choáng thì ngắt.',
      icon: 'hammer_whirl',
      slot: 1,
      cast: 'self',
      range: 0,
      cooldown: 12,
      timeline: { windup: 0.2, active: 3, recovery: 0.4 },
      hits: whirlHits(),
      move: { activeSpeed: 0.6, channel: true },
      tags: ['burst'],
      anim: { windup: 'Sword_Regular_Combo', spin: 720 },
      fx: 'hammer_whirl',
      sfx: 'hammer_whirl',
      color: HAMMER,
    },
    {
      id: 'hammer_guard',
      name: 'Bất Hoại Kim Thân',
      description:
        'Giảm 35% sát thương nhận vào trong 6s và hồi ngay 10% máu tối đa. Không khóa hành động.',
      icon: 'hammer_guard',
      slot: 2,
      cast: 'self',
      range: 0,
      cooldown: 20,
      timeline: { windup: 0.3, active: 6, recovery: 0.1 },
      hits: [],
      buff: { dr: 0.35, drDur: 6, healPct: 0.1 },
      free: true,
      tags: ['defense', 'sustain'],
      anim: { windup: 'Sword_Block' },
      fx: 'hammer_guard',
      sfx: 'hammer_guard',
      color: HAMMER,
    },
    {
      id: 'hammer_roar',
      name: 'Chấn Thiên Hống',
      description:
        'Gầm chấn động 5m quanh thân: 150% Công và Bị Thương 4s (giảm 50% hồi máu).',
      icon: 'hammer_roar',
      slot: 3,
      cast: 'self',
      range: 0,
      cooldown: 25,
      timeline: { windup: 0.5, active: 0.3, recovery: 0.4 },
      hits: [
        {
          at: 0,
          shape: 'circle',
          radius: 5,
          damage: 1.5,
          status: [{ kind: 'wounded', duration: 4 }],
        },
      ],
      tags: ['cc', 'burst'],
      anim: { windup: 'Sword_Heavy_Combo' },
      fx: 'hammer_roar',
      sfx: 'hammer_roar',
      color: HAMMER_2,
    },
  ],
};

/* ------------------------------------------------------------------ */
/* 3. XÍCH DIỄM LONG BANG — hỏa chưởng, linh hoạt                     */
/* ------------------------------------------------------------------ */

export const XICH_DIEM_LONG_BANG: KitDef = {
  id: 'xich_diem_long_bang',
  name: 'Xích Diễm Long Bang',
  hp: 1100,
  atk: 100,
  speed: 5.3,
  emblem: 'fire_emblem',
  color: FIRE,
  color2: FIRE_2,
  basic: {
    id: 'fire_basic',
    name: 'Liệt Diễm Chưởng',
    description:
      'Ba nhịp chưởng lửa nhanh trong cung 70° dài 5m; nhịp 4 tụ lực, chưởng lửa lớn hơn gây sát thương cao.',
    icon: 'fire_basic',
    range: 5,
    steps: [
      { cycle: 0.26, timeline: { windup: 0.05, active: 0.04, recovery: 0.17 } },
      { cycle: 0.26, timeline: { windup: 0.05, active: 0.04, recovery: 0.17 } },
      { cycle: 0.26, timeline: { windup: 0.05, active: 0.04, recovery: 0.17 } },
      { cycle: 0.7, timeline: { windup: 0.3, active: 0.06, recovery: 0.34 } },
    ],
    hits: [
      { at: 0, shape: 'cone', radius: 5, angle: 70, damage: 0.26 },
      { at: 0, shape: 'cone', radius: 5, angle: 70, damage: 0.26 },
      { at: 0, shape: 'cone', radius: 5, angle: 70, damage: 0.32 },
      { at: 0, shape: 'cone', radius: 5.5, angle: 80, damage: 0.78 },
    ],
    comboReset: 1,
    anim: {
      windup: 'Punch_Jab',
      steps: ['Punch_Jab', 'Punch_Cross', 'Sword_Regular_A', 'Sword_Heavy_Combo'],
    },
    fx: 'fire_basic',
    sfx: 'fire_basic',
    color: FIRE,
  },
  abilities: [
    {
      id: 'fire_dragon_fan',
      name: 'Ngũ Long Phá Không',
      description:
        'Năm rồng lửa xòe 60°, xuyên thấu 11m: 70% Công mỗi rồng, tối đa 3 rồng mỗi địch, làm chậm 30% trong 1,5s.',
      icon: 'fire_dragon_fan',
      slot: 0,
      cast: 'direction',
      range: 11,
      cooldown: 9,
      timeline: { windup: 0.45, active: 0.5, recovery: 0.35 },
      hits: [
        {
          at: 0,
          shape: 'projectile',
          count: 5,
          spread: 60,
          radius: 0.45,
          width: 0.9,
          speed: 14,
          range: 11,
          pierce: true,
          damage: 0.7,
          maxPerTarget: 3,
          status: [{ kind: 'slow', duration: 1.5, amount: 0.3 }],
        },
      ],
      tags: ['poke', 'cc'],
      anim: { windup: 'Spell_Simple_Shoot', active: 'Spell_Simple_Shoot' },
      fx: 'fire_dragon_fan',
      sfx: 'fire_dragon_fan',
      color: FIRE,
    },
    {
      id: 'fire_bind',
      name: 'Hỏa Xà Triền Thân',
      description:
        'Rắn lửa quấn mục tiêu trong 9m: 120% Công, định thân 2s và làm chậm 30% trong 2s.',
      icon: 'fire_bind',
      slot: 1,
      cast: 'target',
      range: 9,
      cooldown: 14,
      timeline: { windup: 0.3, active: 0.2, recovery: 0.3 },
      hits: [
        {
          at: 0.15,
          shape: 'circle',
          radius: 0.9,
          damage: 1.2,
          status: [
            { kind: 'root', duration: 2 },
            { kind: 'slow', duration: 2, amount: 0.3 },
          ],
        },
      ],
      tags: ['cc', 'burst'],
      anim: { windup: 'Spell_Simple_Shoot', active: 'Spell_Simple_Shoot' },
      fx: 'fire_bind',
      sfx: 'fire_bind',
      color: FIRE_2,
    },
    {
      id: 'fire_drunken_step',
      name: 'Túy Ảnh Mê Tung',
      description: 'Uống rượu: +30% tốc chạy và +35% né trong 8s. Không khóa hành động.',
      icon: 'fire_drunken_step',
      slot: 2,
      cast: 'self',
      range: 0,
      cooldown: 18,
      timeline: { windup: 0.4, active: 8, recovery: 0 },
      hits: [],
      buff: { speed: 0.3, speedDur: 8, evade: 0.35, evadeDur: 8 },
      free: true,
      tags: ['defense', 'mobility'],
      anim: { windup: 'Consume' },
      fx: 'fire_drunken_step',
      sfx: 'fire_drunken_step',
      color: FIRE,
    },
    {
      id: 'fire_field',
      name: 'Phần Địa Hỏa Trận',
      description:
        'Vòng lửa 3,2m tại điểm chỉ định (10m), sống 5s: 35% Công mỗi 0,5s. Mỗi 1s bắn hỏa cầu 60% vào địch gần nhất trong 3m ngoài vành.',
      icon: 'fire_field',
      slot: 3,
      cast: 'point',
      range: 10,
      cooldown: 16,
      timeline: { windup: 0.6, active: 0.3, recovery: 0.3 },
      hits: [
        {
          at: 0,
          shape: 'circle',
          radius: 3.2,
          damage: 0,
          field: {
            radius: 3.2,
            duration: 5,
            interval: 0.5,
            damage: 0.35,
            volley: { every: 1, beyond: 3, damage: 0.6, speed: 12 },
          },
        },
      ],
      tags: ['poke', 'burst'],
      anim: { windup: 'Sword_Heavy_Combo', active: 'Sword_Heavy_Combo' },
      fx: 'fire_field',
      sfx: 'fire_field',
      color: FIRE,
    },
  ],
};


/* ------------------------------------------------------------------ */
/* 4. TAY KHÔNG — vũ khí không có kỹ năng                             */
/* ------------------------------------------------------------------ */

export const TAY_KHONG: KitDef = {
  id: 'tay_khong',
  name: 'Tay Không',
  hp: 1000,
  atk: 100,
  speed: 5.2,
  emblem: 'unarmed_emblem',
  color: '#C9A227',
  color2: '#F3E5AB',
  weaponOnly: true,
  basic: {
    id: 'unarmed_basic',
    name: 'Liên Hoàn Quyền',
    description:
      'Ba nhịp đấm đá siêu nhanh trong 2,5m; nhịp 4 tụ lực tung đòn nặng.',
    icon: 'unarmed_basic',
    range: 2.5,
    steps: [
      { cycle: 0.24, timeline: { windup: 0.05, active: 0.04, recovery: 0.15 } },
      { cycle: 0.24, timeline: { windup: 0.05, active: 0.04, recovery: 0.15 } },
      { cycle: 0.24, timeline: { windup: 0.05, active: 0.04, recovery: 0.15 } },
      { cycle: 0.7, timeline: { windup: 0.3, active: 0.06, recovery: 0.34 } },
    ],
    hits: [
      { at: 0, shape: 'cone', radius: 2.5, angle: 90, damage: 0.13 },
      { at: 0, shape: 'cone', radius: 2.5, angle: 90, damage: 0.13 },
      { at: 0, shape: 'cone', radius: 2.5, angle: 90, damage: 0.16 },
      { at: 0, shape: 'cone', radius: 2.8, angle: 100, damage: 0.48 },
    ],
    comboReset: 1,
    anim: {
      windup: 'Punch_Jab',
      steps: ['Punch_Jab', 'Punch_Cross', 'Kick_Side', 'Kick_Spin'],
    },
    fx: 'unarmed_basic',
    sfx: 'unarmed_basic',
    color: '#C9A227',
  },
  abilities: [],
};
export const KITS: Record<string, KitDef> = {
  [THAI_HU_KIEM_TONG.id]: THAI_HU_KIEM_TONG,
  [HAM_SON_CHUY_MON.id]: HAM_SON_CHUY_MON,
  [XICH_DIEM_LONG_BANG.id]: XICH_DIEM_LONG_BANG,
  [TAY_KHONG.id]: TAY_KHONG,
};

export const KIT_IDS = [
  THAI_HU_KIEM_TONG.id,
  HAM_SON_CHUY_MON.id,
  XICH_DIEM_LONG_BANG.id,
] as const;

const ABILITIES: Record<string, { kit: KitDef; def: AbilityDef }> = {};
const BASICS: Record<string, { kit: KitDef; def: BasicDef }> = {};
for (const kit of Object.values(KITS)) {
  BASICS[kit.basic.id] = { kit, def: kit.basic };
  for (const a of kit.abilities) ABILITIES[a.id] = { kit, def: a };
}

export function abilityById(id: string): AbilityDef | undefined {
  return ABILITIES[id]?.def;
}

export function basicById(id: string): BasicDef | undefined {
  return BASICS[id]?.def;
}

/** Timing for a combo step; wraps out-of-range indices into the combo. */
export function basicTiming(basic: BasicDef, step: number): BasicStepTiming {
  const n = basic.steps.length;
  return basic.steps[n > 0 ? ((step % n) + n) % n : 0];
}

/** Kit that owns an ability or basic id (used for damage attribution). */
export function kitBySkill(id: string): KitDef | undefined {
  return ABILITIES[id]?.kit ?? BASICS[id]?.kit;
}

/** Composition rules: every kit ships exactly one basic and four slotted skills. */
export function validateKit(kit: KitDef): void {
  if (!kit.basic) throw new Error(`kit ${kit.id}: missing basic attack`);
  const basic = kit.basic;
  if (basic.steps.length === 0 || basic.steps.length !== basic.hits.length) {
    throw new Error(`kit ${kit.id}: basic needs one timing entry per hit`);
  }
  for (let i = 0; i < basic.steps.length; i++) {
    const step = basic.steps[i];
    const sum = step.timeline.windup + step.timeline.active + step.timeline.recovery;
    if (!(step.cycle > 0) || !(sum > 0)) {
      throw new Error(`kit ${kit.id}: basic step ${i} has an empty timeline`);
    }
    if (Math.abs(sum - step.cycle) > 1e-6) {
      throw new Error(`kit ${kit.id}: basic step ${i} timeline ${sum}s != cycle ${step.cycle}s`);
    }
  }
  if (kit.abilities.length === 0) {
    if (kit.weaponOnly) return;
    throw new Error(`kit ${kit.id}: needs 4 abilities`);
  }
  if (kit.abilities.length !== 4) throw new Error(`kit ${kit.id}: needs 4 abilities`);
  const seen = new Set<string>([kit.basic.id]);
  kit.abilities.forEach((a, i) => {
    if (a.slot !== (i as Slot)) throw new Error(`kit ${kit.id}: ${a.id} slot ${a.slot} != ${i}`);
    if (seen.has(a.id)) throw new Error(`kit ${kit.id}: duplicate skill id ${a.id}`);
    seen.add(a.id);
    const sum = a.timeline.windup + a.timeline.active + a.timeline.recovery;
    if (!(sum > 0)) throw new Error(`kit ${kit.id}: ${a.id} has an empty timeline`);
  });
}

for (const kit of Object.values(KITS)) validateKit(kit);
