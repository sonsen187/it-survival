import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  GCD,
  KITS,
  KIT_IDS,
  PLAYER_RADIUS,
  TICK_DT,
  TICK_RATE,
  createPlayer,
  damagePlayer,
  healPlayer,
  stepEffects,
  stepMatch,
  stepPlayer,
  tryBasicAttack,
  tryCast,
  type MapData,
  type MatchState,
  type PlayerInput,
  type PlayerState,
  type StepOptions,
} from '@is/sim';
import { Prediction } from '../apps/client/src/predict';

const MAP: MapData = {
  size: 200,
  boxes: [],
  spawns: [{ x: 0, z: 0 }],
  kitSpawns: [],
  healSpawns: [],
};

function arena(entries: { kit: string; x?: number; z?: number }[]): MatchState {
  const players = entries.map((e, i) => createPlayer(`p${i}`, e.x ?? 0, e.z ?? 0, e.kit));
  return {
    tick: 0,
    players,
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

function input(p: PlayerState, patch: Partial<PlayerInput> = {}): PlayerInput {
  return {
    seq: p.ack + 1,
    moveX: 0,
    moveZ: 0,
    aimX: p.x + Math.sin(p.yaw),
    aimZ: p.z + Math.cos(p.yaw),
    ...patch,
  };
}

function runTicks(m: MatchState, count: number, options: StepOptions = {}): void {
  const opts: StepOptions = { zone: false, loot: false, end: false, ...options };
  for (let i = 0; i < count; i++) {
    const queues = new Map<string, PlayerInput[]>();
    for (const p of m.players) queues.set(p.id, [input(p)]);
    stepMatch(m, queues, MAP, opts);
  }
}

function stepActor(m: MatchState, p: PlayerState, count: number, patch: Partial<PlayerInput> = {}): void {
  for (let i = 0; i < count; i++) {
    stepPlayer(m, p, input(p, patch), MAP);
    stepEffects(m, MAP);
  }
}

function approx(actual: number, expected: number, epsilon = 1e-6): void {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${actual} to be within ${epsilon} of ${expected}`,
  );
}

function withRandom<T>(value: number, fn: () => T): T {
  const original = Math.random;
  Math.random = () => value;
  try {
    return fn();
  } finally {
    Math.random = original;
  }
}

describe('cast lifecycle', () => {
  it('cancels a windup on stun without starting the cooldown', () => {
    const m = arena([{ kit: 'thai_hu_kiem_tong' }]);
    const p = m.players[0];
    assert.ok(tryCast(m, p, { slot: 0, x: 5, z: 0 }, MAP));
    assert.equal(p.cast?.ability, 'sword_flying_blade');
    assert.equal(p.cast?.phase, 'windup');
    assert.equal(p.cast?.ticks, Math.ceil(0.4 * TICK_RATE));
    assert.equal(p.cd[0], 0);
    assert.equal(p.gcdTicks, 0);

    stepPlayer(m, p, input(p), MAP);
    p.stunTicks = 30;
    stepPlayer(m, p, input(p), MAP);

    assert.equal(p.cast, null);
    assert.equal(p.cd[0], 0);
    assert.equal(p.gcdTicks, 0);
  });

  it('starts cooldown and GCD on the active phase and blocks with GCD', () => {
    const m = arena([{ kit: 'thai_hu_kiem_tong' }]);
    const p = m.players[0];
    assert.ok(tryCast(m, p, { slot: 0, x: 5, z: 0 }, MAP));
    for (let i = 0; i < Math.ceil(0.4 * TICK_RATE); i++) stepPlayer(m, p, input(p), MAP);
    assert.equal(p.cast?.phase, 'active');
    assert.equal(p.cd[0], Math.ceil(12 * TICK_RATE));
    assert.equal(p.gcdTicks, Math.ceil(GCD * TICK_RATE));
    assert.ok(m.actions.some((a) => a.ability === 'sword_flying_blade' && a.kind === 'cast'));

    p.cast = null;
    assert.equal(tryCast(m, p, { slot: 1, x: 5, z: 0 }, MAP), false);

    const m2 = arena([{ kit: 'thai_hu_kiem_tong' }]);
    const p2 = m2.players[0];
    assert.ok(tryCast(m2, p2, { slot: 2, x: 0, z: 0 }, MAP));
    for (let i = 0; i < Math.ceil(0.15 * TICK_RATE); i++) stepPlayer(m2, p2, input(p2), MAP);
    assert.equal(p2.cast, null);
    assert.equal(p2.shield, 250);
    assert.equal(p2.gcdTicks, Math.ceil(GCD * TICK_RATE));
    assert.equal(tryCast(m2, p2, { slot: 0, x: 5, z: 0 }, MAP), false);
    for (let i = 0; i < Math.ceil(GCD * TICK_RATE) - 1; i++) stepPlayer(m2, p2, input(p2), MAP);
    assert.equal(p2.gcdTicks, 1);
    assert.equal(tryCast(m2, p2, { slot: 0, x: 5, z: 0 }, MAP), false);
    stepPlayer(m2, p2, input(p2), MAP);
    assert.equal(p2.gcdTicks, 0);
    assert.equal(tryCast(m2, p2, { slot: 0, x: 5, z: 0 }, MAP), true);
  });

  it('melee basics step in so a fleeing target stays inside the cone', () => {
    const m = arena([
      { kit: 'ham_son_chuy_mon' },
      { kit: 'thai_hu_kiem_tong', x: 0, z: 2.2 },
    ]);
    const [a, target] = m.players;
    a.yaw = 0;
    target.yaw = 0;
    const attack = { ...input(a), attack: true, targetId: target.id, aimX: 0, aimZ: 1 };
    assert.ok(tryBasicAttack(m, a, attack, MAP));
    for (let i = 0; i < 12; i++) {
      stepMatch(
        m,
        new Map([
          [a.id, [{ ...input(a), attack: i === 0, targetId: target.id, aimX: 0, aimZ: 1 }]],
          [target.id, [{ ...input(target), moveX: 0, moveZ: 1 }]],
        ]),
        MAP,
        { zone: false, loot: false, end: false },
      );
    }
    assert.equal(target.hp, 970);
  });

  it('runs each ability timeline to its declared tick counts', () => {
    for (const kitId of KIT_IDS) {
      const kit = KITS[kitId];
      for (const ab of kit.abilities) {
        const m = arena([{ kit: kitId }, { kit: 'thai_hu_kiem_tong', x: 2, z: 0 }]);
        const p = m.players[0];
        const cast = {
          slot: ab.slot,
          x: 2,
          z: 0,
          ...(ab.cast === 'target' ? { targetId: 'p1' } : {}),
        };
        assert.ok(tryCast(m, p, cast, MAP), `${ab.id} should cast`);
        assert.equal(p.cast?.ability, ab.id);
        assert.equal(p.cast?.ticks, Math.ceil(ab.timeline.windup * TICK_RATE));

        for (let i = 0; i < Math.ceil(ab.timeline.windup * TICK_RATE); i++) {
          stepPlayer(m, p, input(p), MAP);
        }
        assert.equal(p.cd[ab.slot], Math.ceil(ab.cooldown * TICK_RATE), `${ab.id} cd`);
        assert.ok(m.actions.some((a) => a.ability === ab.id), `${ab.id} action`);

        if (ab.free) {
          assert.equal(p.cast, null, `${ab.id} is non-locking`);
          continue;
        }
        assert.equal(p.cast?.phase, 'active', `${ab.id} active`);
        for (let i = 0; i < Math.ceil(ab.timeline.active * TICK_RATE); i++) {
          stepPlayer(m, p, input(p), MAP);
        }
        assert.equal(p.cast?.phase, 'recovery', `${ab.id} recovery`);
        for (let i = 0; i < Math.ceil(ab.timeline.recovery * TICK_RATE); i++) {
          stepPlayer(m, p, input(p), MAP);
        }
        assert.equal(p.cast, null, `${ab.id} ends`);
      }
    }
  });

  it('runs every basic combo step with its own timeline and cycle', () => {
    for (const kitId of KIT_IDS) {
      const kit = KITS[kitId];
      for (let step = 0; step < kit.basic.steps.length; step++) {
        const timing = kit.basic.steps[step];
        const m = arena([{ kit: kitId }, { kit: 'thai_hu_kiem_tong', x: 0, z: 1.5 }]);
        const p = m.players[0];
        p.combo = step;
        assert.ok(tryBasicAttack(m, p, { ...input(p), attack: true, aimX: 0, aimZ: 1.5 }, MAP));
        assert.equal(p.cast?.ability, kit.basic.id);
        assert.equal(p.cast?.slot, -1);
        assert.equal(p.cast?.step, step);
        assert.equal(p.cast?.ticks, Math.ceil(timing.timeline.windup * TICK_RATE));
        assert.equal(p.atkCd, Math.ceil(timing.cycle * TICK_RATE));
        assert.equal(p.gcdTicks, 0, 'basics never start GCD');

        for (let i = 0; i < Math.ceil(timing.timeline.windup * TICK_RATE); i++) {
          stepPlayer(m, p, input(p), MAP);
        }
        assert.equal(p.cast?.phase, 'active');
        assert.equal(p.combo, (step + 1) % kit.basic.hits.length);
        assert.ok(m.actions.some((a) => a.ability === kit.basic.id && a.kind === 'basic'));

        for (let i = Math.ceil(timing.timeline.windup * TICK_RATE); i < Math.ceil(timing.cycle * TICK_RATE); i++) {
          stepPlayer(m, p, input(p), MAP);
        }
        assert.equal(p.cast, null);
        assert.equal(p.atkCd, 0);
      }
    }
  });

  it('only a channeled active phase is interrupted by stun', () => {
    const whirl = arena([{ kit: 'ham_son_chuy_mon' }]);
    const w = whirl.players[0];
    assert.ok(tryCast(whirl, w, { slot: 1, x: 0, z: 0 }, MAP));
    for (let i = 0; i < Math.ceil(0.2 * TICK_RATE); i++) stepPlayer(whirl, w, input(w), MAP);
    assert.equal(w.cast?.phase, 'active');
    w.stunTicks = 30;
    stepPlayer(whirl, w, input(w), MAP);
    assert.equal(w.cast, null);

    const twin = arena([{ kit: 'thai_hu_kiem_tong' }]);
    const t = twin.players[0];
    assert.ok(tryCast(twin, t, { slot: 1, x: 3, z: 0 }, MAP));
    for (let i = 0; i < Math.ceil(0.5 * TICK_RATE); i++) stepPlayer(twin, t, input(t), MAP);
    assert.equal(t.cast?.phase, 'active');
    t.stunTicks = 30;
    stepPlayer(twin, t, input(t), MAP);
    assert.equal(t.cast?.phase, 'active');
  });
});

describe('basic attacks (weapon combo)', () => {
  it('three fast hits then a charged, heavier finisher', () => {
    for (const kitId of KIT_IDS) {
      const basic = KITS[kitId].basic;
      assert.equal(basic.steps.length, 4, kitId);
      assert.equal(basic.hits.length, 4, kitId);
      for (let i = 0; i < 3; i++) {
        assert.ok(basic.steps[i].cycle <= 0.3, `${kitId} step ${i + 1} is fast`);
        assert.ok(
          basic.steps[i].timeline.windup <= 0.08,
          `${kitId} step ${i + 1} has a short windup`,
        );
        assert.ok(
          basic.hits[i].damage < basic.hits[3].damage,
          `${kitId} finisher outdamages step ${i + 1}`,
        );
      }
      const finisher = basic.steps[3];
      assert.ok(finisher.timeline.windup >= 0.3, `${kitId} finisher charges`);
      assert.ok(finisher.cycle >= 0.6, `${kitId} finisher locks the swing`);
      assert.ok(
        basic.hits[3].damage >= Math.max(...basic.hits.slice(0, 3).map((h) => h.damage)) * 2,
        `${kitId} finisher is much heavier`,
      );
    }
  });

  it('ignores GCD and is gated by the weapon cycle', () => {
    const m = arena([{ kit: 'thai_hu_kiem_tong' }, { kit: 'thai_hu_kiem_tong', x: 5 }]);
    const [a, t] = m.players;
    a.gcdTicks = 5;
    assert.ok(tryBasicAttack(m, a, { ...input(a), attack: true, aimX: 5, aimZ: 0 }, MAP));
    assert.equal(a.gcdTicks, 5, 'basic does not consume or set GCD');
    const timing = KITS.thai_hu_kiem_tong.basic.steps[0];
    const cycle = Math.ceil(timing.cycle * TICK_RATE);
    assert.equal(a.atkCd, cycle);

    stepActor(m, a, Math.ceil(timing.timeline.windup * TICK_RATE) + 1);
    assert.equal(a.cast?.phase, 'active');
    stepActor(m, a, Math.ceil(timing.timeline.active * TICK_RATE));
    assert.equal(a.cast?.phase, 'recovery');
    // moving after the hit cuts the recovery tail instantly
    stepPlayer(m, a, input(a, { moveX: 0, moveZ: 1 }), MAP);
    assert.equal(a.cast, null);
    assert.equal(tryBasicAttack(m, a, { ...input(a), attack: true, aimX: 5, aimZ: 0 }, MAP), false);
    while (a.atkCd > 0) stepPlayer(m, a, input(a), MAP);
    assert.ok(tryBasicAttack(m, a, { ...input(a), attack: true, aimX: 5, aimZ: 0 }, MAP));
  });

  it('keeps the weapon cadence while moving after the hit', () => {
    const kit = KITS.thai_hu_kiem_tong;
    const m = arena([{ kit: 'thai_hu_kiem_tong' }, { kit: 'thai_hu_kiem_tong', x: 5 }]);
    const [a, t] = m.players;
    const x0 = a.x;
    const z0 = a.z;
    const starts: number[] = [];
    let seen = 0;

    for (let i = 0; i < 60; i++) {
      const q = new Map<string, PlayerInput[]>([
        [a.id, [{ ...input(a), attack: true, targetId: t.id, moveX: 1, aimX: 1, aimZ: 0 }]],
        [t.id, [input(t)]],
      ]);
      stepMatch(m, q, MAP, { zone: false, loot: false, end: false });
      if (a.cast && a.cast.castId !== seen) {
        seen = a.cast.castId;
        starts.push(i);
      }
    }

    const expected: number[] = [];
    for (let tick = 0, step = 0; tick < 60; ) {
      expected.push(tick);
      tick += Math.ceil(kit.basic.steps[step].cycle * TICK_RATE);
      step = (step + 1) % kit.basic.steps.length;
    }
    assert.deepEqual(starts, expected, 'basics re-arm on the weapon cycle');

    const elapsed = 60 * TICK_DT;
    const travelled = Math.hypot(a.x - x0, a.z - z0);
    assert.ok(
      travelled > kit.speed * elapsed * 0.25,
      `moving cuts recovery, so the caster runs between hits (travelled ${travelled} of ${kit.speed * elapsed})`,
    );
    assert.ok(
      travelled < kit.speed * elapsed * 0.85,
      `the swing still shortens movement, no full-speed kiting (travelled ${travelled} of ${kit.speed * elapsed})`,
    );
  });

  it('lets a skill cut the basic recovery tail', () => {
    const m = arena([{ kit: 'thai_hu_kiem_tong' }, { kit: 'thai_hu_kiem_tong', x: 5 }]);
    const [a] = m.players;
    const timing = KITS.thai_hu_kiem_tong.basic.steps[0];
    assert.ok(tryBasicAttack(m, a, { ...input(a), attack: true, aimX: 5, aimZ: 0 }, MAP));
    stepActor(
      m,
      a,
      Math.ceil(timing.timeline.windup * TICK_RATE) +
        Math.ceil(timing.timeline.active * TICK_RATE),
    );
    assert.equal(a.cast?.phase, 'recovery');
    assert.ok(tryCast(m, a, { slot: 1, x: 5, z: 0 }, MAP));
    assert.equal(a.cast?.ability, 'sword_twin_burst');
  });

  it('unarmed has a 4-hit combo, no skills and its own stats', () => {
    const kit = KITS.tay_khong;
    assert.ok(kit.weaponOnly);
    assert.equal(kit.abilities.length, 0);
    assert.equal(kit.hp, 1000);
    assert.equal(kit.speed, 5.2);
    assert.deepEqual(
      kit.basic.hits.map((h) => h.damage),
      [0.13, 0.13, 0.16, 0.48],
    );
    assert.equal(KIT_IDS.includes('tay_khong'), false, 'not a lobby skill kit');

    const m = arena([{ kit: 'tay_khong' }, { kit: 'thai_hu_kiem_tong', x: 2 }]);
    const [a, t] = m.players;
    assert.equal(a.maxHp, 1000);
    assert.equal(tryCast(m, a, { slot: 0, x: 2, z: 0 }, MAP), false, 'no skills');
    assert.ok(tryBasicAttack(m, a, { ...input(a), attack: true, aimX: 2, aimZ: 0 }, MAP));
    stepActor(m, a, 10);
    assert.equal(t.hp, 987);
  });

  it('starts unarmed and keeps hp ratio + cooldowns across a weapon swap', () => {
    const p = createPlayer('p', 0, 0);
    assert.equal(p.kit, 'tay_khong');
    assert.equal(p.maxHp, 1000);

    const m = arena([{ kit: 'tay_khong' }]);
    const a = m.players[0];
    a.hp = 500;
    m.loot.push({
      id: m.nextLootId++,
      kind: 'kit',
      x: 0,
      z: 0,
      kit: 'xich_diem_long_bang',
      cd: [42, 7, 0, 0],
    });

    const queues = new Map<string, PlayerInput[]>();
    queues.set(a.id, [input(a, { interact: true })]);
    stepMatch(m, queues, MAP, { zone: false, loot: true, end: false });
    for (let i = 0; i < TICK_RATE; i++) {
      const q = new Map<string, PlayerInput[]>();
      q.set(a.id, [input(a)]);
      stepMatch(m, q, MAP, { zone: false, loot: true, end: false });
    }

    assert.equal(a.kit, 'xich_diem_long_bang');
    assert.equal(a.maxHp, 1100);
    assert.equal(a.hp, 550, '50% HP carries to the new max HP');
    assert.deepEqual(a.cd, [42, 7, 0, 0], 'weapon cooldowns survive pickup');
    assert.equal(m.loot.some((l) => l.kind === 'kit' && l.kit === 'tay_khong'), false);
  });

  it('drops a weapon with its remaining cooldown, not a refreshed one', () => {
    const m = arena([{ kit: 'tay_khong' }]);
    const a = m.players[0];
    m.loot.push({ id: m.nextLootId++, kind: 'kit', x: 0, z: 0, kit: 'thai_hu_kiem_tong' });

    const step = (interact: boolean) => {
      const q = new Map<string, PlayerInput[]>();
      q.set(a.id, [input(a, interact ? { interact: true } : {})]);
      stepMatch(m, q, MAP, { zone: false, loot: true, end: false });
    };

    step(true);
    for (let i = 0; i < TICK_RATE; i++) step(false);
    assert.equal(a.kit, 'thai_hu_kiem_tong');
    a.cd[0] = 300;

    const before = a.cd[0];
    m.loot.push({ id: m.nextLootId++, kind: 'kit', x: 0, z: 0, kit: 'ham_son_chuy_mon' });
    step(true);
    for (let i = 0; i < TICK_RATE; i++) step(false);
    assert.equal(a.kit, 'ham_son_chuy_mon');

    const dropped = m.loot.find((l) => l.kind === 'kit' && l.kit === 'thai_hu_kiem_tong');
    assert.ok(dropped);
    assert.ok(dropped.cd && dropped.cd[0] > 0, 'unexpired cooldown travels with the dropped weapon');
    assert.ok(dropped.cd![0] < before, 'and it keeps ticking down');
  });
});

describe('Thái Hư Kiếm Tông', () => {
  it('sword basic runs three fast qi hits then a charged 85% finisher', () => {
    const m = arena([{ kit: 'thai_hu_kiem_tong' }, { kit: 'thai_hu_kiem_tong', x: 5 }]);
    const [a, t] = m.players;
    const basic = KITS.thai_hu_kiem_tong.basic;
    const damage = [24, 24, 27, 85];
    let hp = 1000;

    for (let step = 0; step < 4; step++) {
      const timing = basic.steps[step];
      const wind = Math.ceil(timing.timeline.windup * TICK_RATE);
      const cycle = Math.ceil(timing.cycle * TICK_RATE);
      assert.equal(a.combo, step);
      assert.equal(a.atkCd, 0);
      assert.ok(tryBasicAttack(m, a, { ...input(a), attack: true, aimX: 5, aimZ: 0 }, MAP));
      assert.equal(a.cast?.step, step);
      stepActor(m, a, wind);
      assert.equal(a.cast?.phase, 'active');
      assert.equal(a.combo, (step + 1) % 4);
      stepActor(m, a, 10);
      hp -= damage[step];
      assert.equal(t.hp, hp);
      const remain = cycle - wind - 10;
      if (remain > 0) stepActor(m, a, remain);
      assert.equal(a.cast, null);
    }

    assert.equal(a.combo, 0);
    const basics = m.hits.filter((h) => h.ability === 'sword_basic');
    assert.deepEqual(
      basics.map((h) => h.amount),
      damage,
    );
    assert.equal(basics[3]?.heavy, true);
    assert.equal(basics[0]?.heavy, undefined);
  });

  it('third sword hit pierces every enemy on the projectile path', () => {
    const m = arena([
      { kit: 'thai_hu_kiem_tong' },
      { kit: 'thai_hu_kiem_tong', x: 5 },
      { kit: 'thai_hu_kiem_tong', x: 10 },
    ]);
    const [a, near, far] = m.players;
    assert.equal(KITS.thai_hu_kiem_tong.basic.hits[2].pierce, true);

    a.combo = 2;
    assert.ok(tryBasicAttack(m, a, { ...input(a), attack: true, aimX: 10, aimZ: 0 }, MAP));
    assert.equal(a.cast?.step, 2);
    stepActor(m, a, 45);

    assert.equal(near.hp, 973);
    assert.equal(far.hp, 973, 'the third qi slash cuts through both targets');
    const hits = m.hits.filter((h) => h.ability === 'sword_basic');
    assert.deepEqual(
      hits.map((h) => [h.amount, h.step, h.heavy]),
      [
        [27, 2, undefined],
        [27, 2, undefined],
      ],
    );
  });

  it('fourth sword finisher stops at the first enemy', () => {
    const m = arena([
      { kit: 'thai_hu_kiem_tong' },
      { kit: 'thai_hu_kiem_tong', x: 5 },
      { kit: 'thai_hu_kiem_tong', x: 10 },
    ]);
    const [a, near, far] = m.players;
    assert.equal(KITS.thai_hu_kiem_tong.basic.hits[3].pierce, undefined);

    a.combo = 3;
    assert.ok(tryBasicAttack(m, a, { ...input(a), attack: true, aimX: 10, aimZ: 0 }, MAP));
    assert.equal(a.cast?.step, 3);
    stepActor(m, a, 50);

    assert.equal(near.hp, 915);
    assert.equal(far.hp, 1000);
    const hits = m.hits.filter((h) => h.ability === 'sword_basic');
    assert.equal(hits.length, 1);
    assert.equal(hits[0].amount, 85);
    assert.equal(hits[0].step, 3);
    assert.equal(hits[0].heavy, true);
  });

  it('propagates the combo step for basics only, evades included', () => {
    const m = arena([
      { kit: 'xich_diem_long_bang' },
      { kit: 'ham_son_chuy_mon', x: 0, z: 4 },
    ]);
    const [a] = m.players;
    assert.ok(tryCast(m, a, { slot: 0, x: 0, z: 8 }, MAP));
    stepActor(m, a, Math.ceil(0.45 * TICK_RATE) + 1);
    assert.equal(m.effects.filter((e) => e.kind === 'projectile').length, 5);
    assert.ok(m.effects.every((e) => e.step === undefined));

    stepActor(m, a, 30);
    const skillHits = m.hits.filter((h) => h.ability === 'fire_dragon_fan');
    assert.ok(skillHits.length > 0);
    assert.ok(skillHits.every((h) => h.step === undefined && h.heavy === undefined));

    const ev = arena([{ kit: 'thai_hu_kiem_tong' }, { kit: 'thai_hu_kiem_tong', x: 3 }]);
    const [attacker, evader] = ev.players;
    evader.evadeTicks = 30;
    evader.evadePct = 0.5;
    withRandom(0, () =>
      damagePlayer(ev, evader, 27, attacker.id, 'basic', 'sword_basic', false, 2),
    );
    assert.equal(ev.hits.at(-1)?.evaded, true);
    assert.equal(ev.hits.at(-1)?.step, 2);
  });

  it('basic sword projectile misses beyond its range', () => {
    const m = arena([{ kit: 'thai_hu_kiem_tong' }, { kit: 'thai_hu_kiem_tong', x: 10 }]);
    const [a, t] = m.players;
    assert.ok(
      tryBasicAttack(m, a, { ...input(a), attack: true, targetId: t.id, aimX: 10, aimZ: 0 }, MAP),
    );
    // Windup complete: the qi slash is airborne toward where the target stood.
    stepActor(m, a, Math.ceil(KITS.thai_hu_kiem_tong.basic.steps[0].timeline.windup * TICK_RATE));
    assert.equal(a.cast?.phase, 'active');
    t.x = 20; // out past the projectile's 11m reach before it lands
    stepActor(m, a, 40);
    assert.equal(t.hp, 1000);
  });

  it('basic attack needs a live target in range', () => {
    const lone = arena([{ kit: 'thai_hu_kiem_tong' }]);
    const solo = lone.players[0];
    assert.equal(
      tryBasicAttack(lone, solo, { ...input(solo), attack: true, aimX: 10 }, MAP),
      false,
      'aim alone does not fire a swing',
    );
    assert.equal(solo.cast, null);

    const range = KITS.thai_hu_kiem_tong.basic.range;
    const m = arena([
      { kit: 'thai_hu_kiem_tong' },
      { kit: 'thai_hu_kiem_tong', x: range + PLAYER_RADIUS + 0.5 },
    ]);
    const [a, t] = m.players;
    assert.equal(
      tryBasicAttack(m, a, { ...input(a), attack: true, targetId: t.id, aimX: t.x, aimZ: 0 }, MAP),
      false,
      'a target just outside basic reach is rejected',
    );
    assert.equal(a.cast, null);
  });

  it('Kinh Hồng Phi Kiếm clamps to 12m, deals 180% ATK and can stun', () => {
    const m = arena([{ kit: 'thai_hu_kiem_tong' }, { kit: 'thai_hu_kiem_tong', x: 12 }]);
    const [a, t] = m.players;
    assert.ok(tryCast(m, a, { slot: 0, x: 20, z: 0 }, MAP));
    approx(a.cast!.x, 12);
    stepActor(m, a, Math.ceil(0.4 * TICK_RATE));
    assert.equal(a.cd[0], Math.ceil(12 * TICK_RATE));
    withRandom(0, () => stepActor(m, a, 9));
    assert.equal(t.hp, 820);
    assert.equal(t.stunTicks, 30);
    assert.equal(m.hits.find((h) => h.ability === 'sword_flying_blade')?.amount, 180);

    const miss = arena([{ kit: 'thai_hu_kiem_tong' }, { kit: 'thai_hu_kiem_tong', x: 5, z: 2.5 }]);
    assert.ok(tryCast(miss, miss.players[0], { slot: 0, x: 5, z: 0 }, MAP));
    stepActor(miss, miss.players[0], Math.ceil(0.4 * TICK_RATE) + 9);
    assert.equal(miss.players[1].hp, 1000);
  });

  it('Lưỡng Nghi Chấn hits twice for 110% ATK each', () => {
    const m = arena([
      { kit: 'thai_hu_kiem_tong' },
      { kit: 'thai_hu_kiem_tong', x: 4 },
      { kit: 'thai_hu_kiem_tong', x: 7.5 },
    ]);
    const [a, t, outside] = m.players;
    assert.ok(tryCast(m, a, { slot: 1, x: 4, z: 0 }, MAP));
    withRandom(0, () => stepActor(m, a, Math.ceil(0.5 * TICK_RATE)));
    assert.equal(t.hp, 890);
    assert.equal(t.stunTicks, 30);
    assert.equal(outside.hp, 1000);
    assert.equal(a.cd[1], Math.ceil(10 * TICK_RATE));
    stepActor(m, a, 12);
    assert.equal(t.hp, 780);
    assert.equal(m.hits.filter((h) => h.ability === 'sword_twin_burst').length, 2);
  });

  it('Thái Hư Hộ Thể is a free 25% shield', () => {
    const m = arena([{ kit: 'thai_hu_kiem_tong' }, { kit: 'ham_son_chuy_mon', x: 3 }]);
    const [a, t] = m.players;
    a.hp = 500;
    assert.ok(tryCast(m, a, { slot: 2, x: 0, z: 0 }, MAP));
    assert.equal(a.cast?.phase, 'windup');
    stepActor(m, a, Math.ceil(0.15 * TICK_RATE));
    assert.equal(a.cast, null);
    assert.equal(a.shield, 250);
    assert.equal(a.shieldTicks, Math.ceil(5 * TICK_RATE));
    assert.equal(a.cd[2], Math.ceil(20 * TICK_RATE));
    damagePlayer(m, a, 100, t.id);
    assert.equal(a.shield, 150);
    assert.equal(a.hp, 500);
  });

  it('Nhất Kiếm Quán Hồng dashes 14m, pierces and ramps damage/stun', () => {
    const m = arena([
      { kit: 'thai_hu_kiem_tong' },
      { kit: 'thai_hu_kiem_tong', x: 3 },
      { kit: 'thai_hu_kiem_tong', x: 10 },
    ]);
    const [a, near, far] = m.players;
    assert.ok(tryCast(m, a, { slot: 3, x: 14, z: 0 }, MAP));
    stepActor(m, a, Math.ceil(0.6 * TICK_RATE));
    assert.equal(a.cast?.phase, 'active');
    stepActor(m, a, Math.ceil(0.25 * TICK_RATE));
    approx(a.x, 14);
    assert.equal(a.cast?.phase, 'recovery');
    approx(near.hp, 1000 - (150 + 110 * (3 / 14)));
    approx(far.hp, 1000 - (150 + 110 * (10 / 14)));
    assert.equal(near.stunTicks, 21);
    assert.equal(far.stunTicks, 36);
    assert.equal(a.cd[3], Math.ceil(15 * TICK_RATE) - Math.ceil(0.25 * TICK_RATE));
  });
});

describe('Hám Sơn Chùy Môn', () => {
  it('hammer basic runs three fast sweeps then a charged 90% finisher', () => {
    const m = arena([{ kit: 'ham_son_chuy_mon' }, { kit: 'thai_hu_kiem_tong', x: 0, z: 1.5 }]);
    const [a, t] = m.players;
    const attack = { ...input(a), attack: true, aimX: 0, aimZ: 1.5 };
    const basic = KITS.ham_son_chuy_mon.basic;
    const damage = [30, 30, 36, 90];
    let hp = 1000;

    for (let step = 0; step < 4; step++) {
      const timing = basic.steps[step];
      const wind = Math.ceil(timing.timeline.windup * TICK_RATE);
      const cycle = Math.ceil(timing.cycle * TICK_RATE);
      assert.equal(a.combo, step);
      assert.ok(tryBasicAttack(m, a, attack, MAP));
      assert.equal(a.cast?.step, step);
      stepActor(m, a, wind);
      assert.equal(a.cast?.phase, 'active');
      hp -= damage[step];
      assert.equal(t.hp, hp);
      assert.equal(a.combo, (step + 1) % 4);
      stepActor(m, a, cycle - wind);
      assert.equal(a.atkCd, 0);
      assert.equal(a.cast, null);
    }
    assert.equal(a.combo, 0);

    // stepActor skips body separation; put the pair back at arena spacing.
    a.x = 0;
    a.z = 0;
    a.vx = 0;
    a.vz = 0;
    t.x = 0;
    t.z = 1.5;
    t.vx = 0;
    t.vz = 0;
    assert.ok(tryBasicAttack(m, a, attack, MAP));
    stepActor(m, a, Math.ceil(basic.steps[0].timeline.windup * TICK_RATE));
    assert.equal(t.hp, hp - 30);
    stepActor(m, a, 31);
    assert.equal(a.combo, 0, '1s idle resets to hit 1');
  });

  it('hammer basic cone edge hits at 45° but misses past the arc', () => {
    const angle = (deg: number) => (deg * Math.PI) / 180;
    const edge = 4.0;
    const m = arena([
      { kit: 'ham_son_chuy_mon' },
      { kit: 'thai_hu_kiem_tong', x: 0, z: 1.9 },
      { kit: 'thai_hu_kiem_tong', x: Math.sin(angle(45)) * edge, z: Math.cos(angle(45)) * edge },
      { kit: 'thai_hu_kiem_tong', x: Math.sin(angle(45.2)) * edge, z: Math.cos(angle(45.2)) * edge },
    ]);
    const [a, near, onEdge, outside] = m.players;
    a.rootTicks = 120;
    assert.ok(tryBasicAttack(m, a, { ...input(a), attack: true, aimX: 0, aimZ: 1.5 }, MAP));
    stepActor(m, a, 6);
    assert.equal(near.hp, 970);
    assert.equal(onEdge.hp, 970);
    assert.equal(outside.hp, 1000);
    assert.equal(a.yaw, 0);
  });

  it('Lôi Đình Giáng Thế leaps 8m, hits in 2m and roots only the primary target', () => {
    const m = arena([
      { kit: 'ham_son_chuy_mon' },
      { kit: 'thai_hu_kiem_tong', x: 8 },
      { kit: 'thai_hu_kiem_tong', x: 8, z: 2.2 },
      { kit: 'thai_hu_kiem_tong', x: 8, z: 3 },
    ]);
    const [a, primary, secondary, outside] = m.players;
    assert.ok(tryCast(m, a, { slot: 0, x: 8, z: 0 }, MAP));
    assert.equal(a.cast?.targetId, 'p1');
    stepActor(m, a, Math.ceil(0.2 * TICK_RATE) + Math.ceil(0.5 * TICK_RATE));
    approx(a.x, 8);
    assert.equal(primary.hp, 830);
    assert.equal(secondary.hp, 830);
    assert.equal(outside.hp, 1000);
    assert.equal(primary.rootTicks, 30);
    assert.equal(secondary.rootTicks, 0);
    assert.equal(a.cd[0], Math.ceil(KITS.ham_son_chuy_mon.abilities[0].cooldown * TICK_RATE) - Math.ceil(0.5 * TICK_RATE));
  });

  it('Cuồng Phong Loạn Vũ lands six 50% ATK ticks and moves at 60% speed', () => {
    const m = arena([
      { kit: 'ham_son_chuy_mon' },
      { kit: 'thai_hu_kiem_tong', x: 3.4 },
      { kit: 'thai_hu_kiem_tong', z: 4.0 },
    ]);
    const [a, inside, outside] = m.players;
    assert.ok(tryCast(m, a, { slot: 1, x: 0, z: 0 }, MAP));
    stepActor(m, a, Math.ceil(0.2 * TICK_RATE) + Math.ceil(3 * TICK_RATE));
    assert.equal(inside.hp, 700);
    assert.equal(outside.hp, 1000);
    assert.equal(m.hits.filter((h) => h.ability === 'hammer_whirl').length, 6);
    assert.equal(a.cd[1], Math.ceil(12 * TICK_RATE) - Math.ceil(3 * TICK_RATE));

    const move = arena([{ kit: 'ham_son_chuy_mon' }]);
    const p = move.players[0];
    assert.ok(tryCast(move, p, { slot: 1, x: 0, z: 0 }, MAP));
    stepActor(move, p, Math.ceil(0.2 * TICK_RATE));
    stepActor(move, p, 30, { moveX: 1 });
    assert.ok(p.x > 2, `whirl movement ${p.x}`);
  });

  it('Bất Hoại Kim Thân grants 35% DR and heals 10% max HP for free', () => {
    const m = arena([{ kit: 'ham_son_chuy_mon' }]);
    const p = m.players[0];
    p.hp = 600;
    assert.ok(tryCast(m, p, { slot: 2, x: 0, z: 0 }, MAP));
    stepActor(m, p, Math.ceil(0.3 * TICK_RATE));
    assert.equal(p.cast, null);
    assert.equal(p.hp, 730);
    assert.equal(p.drPct, 0.35);
    assert.equal(p.drTicks, Math.ceil(6 * TICK_RATE));
    assert.equal(p.cd[2], Math.ceil(20 * TICK_RATE));
    damagePlayer(m, p, 100, '');
    assert.equal(p.hp, 665);
  });

  it('Chấn Thiên Hống hits in 5m for 150% ATK and wounds for 4s', () => {
    const m = arena([
      { kit: 'ham_son_chuy_mon' },
      { kit: 'thai_hu_kiem_tong', x: 4.3 },
      { kit: 'thai_hu_kiem_tong', z: 5.6 },
    ]);
    const [a, inside, outside] = m.players;
    assert.ok(tryCast(m, a, { slot: 3, x: 0, z: 0 }, MAP));
    stepActor(m, a, Math.ceil(0.5 * TICK_RATE));
    assert.equal(inside.hp, 850);
    assert.equal(outside.hp, 1000);
    assert.equal(inside.woundedTicks, Math.ceil(4 * TICK_RATE));
    assert.equal(healPlayer(inside, 100), 50);
    assert.equal(inside.hp, 900);
  });
});

describe('Xích Diễm Long Bang', () => {
  it('fire basic cone deals 26% ATK on the fast opener', () => {
    const m = arena([{ kit: 'xich_diem_long_bang' }, { kit: 'thai_hu_kiem_tong', x: 0, z: 2 }]);
    const [a, t] = m.players;
    assert.ok(tryBasicAttack(m, a, { ...input(a), attack: true, aimX: 0, aimZ: 2 }, MAP));
    stepActor(m, a, Math.ceil(0.2 * TICK_RATE));
    assert.equal(t.hp, 974);
    assert.equal(a.combo, 1);
    assert.equal(
      a.atkCd,
      Math.ceil(KITS.xich_diem_long_bang.basic.steps[0].cycle * TICK_RATE) -
        Math.ceil(0.2 * TICK_RATE),
    );
  });

  it('Ngũ Long Phá Không caps at three hits per target and slows', () => {
    const m = arena([
      { kit: 'xich_diem_long_bang' },
      { kit: 'ham_son_chuy_mon', x: 0, z: 1 },
      { kit: 'ham_son_chuy_mon', x: 0, z: 5 },
      { kit: 'ham_son_chuy_mon', x: 0, z: 14 },
    ]);
    const [a, near, pierced, far] = m.players;
    assert.ok(tryCast(m, a, { slot: 0, x: 0, z: 8 }, MAP));
    stepActor(m, a, Math.ceil(0.45 * TICK_RATE));
    assert.equal(a.cd[0], Math.ceil(9 * TICK_RATE));
    stepActor(m, a, 20);
    assert.equal(near.hp, 1090);
    assert.equal(pierced.hp, 1230);
    assert.equal(far.hp, 1300);
    assert.ok(near.slowTicks > 0 && near.slowTicks <= Math.ceil(1.5 * TICK_RATE));
    assert.equal(near.slowPct, 0.3);
    assert.equal(
      m.hits.filter((h) => h.ability === 'fire_dragon_fan' && h.amount === 70 && h.z === 1).length,
      3,
    );
  });

  it('Hỏa Xà Triền Thân tracks a moving target, roots 2s and slows 2s', () => {
    const m = arena([{ kit: 'xich_diem_long_bang' }, { kit: 'thai_hu_kiem_tong', x: 5 }]);
    const [a, t] = m.players;
    assert.ok(tryCast(m, a, { slot: 1, x: 5, z: 0, targetId: 'p1' }, MAP));
    stepActor(m, a, Math.ceil(0.3 * TICK_RATE));
    t.x = 5;
    t.z = 2;
    stepActor(m, a, 5);
    assert.equal(t.hp, 880);
    assert.equal(t.rootTicks, 60);
    assert.equal(t.slowTicks, 60);
    assert.equal(t.slowPct, 0.3);

    const miss = arena([{ kit: 'xich_diem_long_bang' }, { kit: 'ham_son_chuy_mon', x: 10 }]);
    assert.equal(tryCast(miss, miss.players[0], { slot: 1, x: 10, z: 0 }, MAP), false);
  });

  it('Túy Ảnh Mê Tung is a free 8s speed/evade buff', () => {
    const m = arena([{ kit: 'xich_diem_long_bang' }]);
    const p = m.players[0];
    assert.ok(tryCast(m, p, { slot: 2, x: 0, z: 0 }, MAP));
    stepActor(m, p, Math.ceil(0.4 * TICK_RATE));
    assert.equal(p.cast, null);
    assert.equal(p.speedPct, 0.3);
    assert.equal(p.speedTicks, Math.ceil(8 * TICK_RATE));
    assert.equal(p.evadePct, 0.35);
    assert.equal(p.evadeTicks, Math.ceil(8 * TICK_RATE));
    assert.equal(p.cd[2], Math.ceil(18 * TICK_RATE));

    stepActor(m, p, 120, { moveX: 0, moveZ: 1 });
    approx(p.vz, 5.3 * 1.3, 1e-3);

    const m2 = arena([{ kit: 'xich_diem_long_bang' }, { kit: 'thai_hu_kiem_tong' }]);
    const [a2, t2] = m2.players;
    t2.evadeTicks = 30;
    t2.evadePct = 0.35;
    withRandom(0, () => damagePlayer(m2, t2, 100, a2.id));
    assert.equal(t2.hp, 1000);
    assert.equal(m2.hits.at(-1)?.evaded, true);
    assert.equal(m2.hits.at(-1)?.amount, 0);
  });

  it('Phần Địa Hỏa Trận ticks 10 times over 5s and volleys every second', () => {
    const m = arena([
      { kit: 'xich_diem_long_bang' },
      { kit: 'ham_son_chuy_mon', x: 2, z: 5 },
      { kit: 'ham_son_chuy_mon', x: 0, z: 9 },
    ]);
    const [a, inside, ring] = m.players;
    assert.ok(tryCast(m, a, { slot: 3, x: 0, z: 5 }, MAP));
    stepActor(m, a, Math.ceil(0.6 * TICK_RATE) + 170);
    assert.equal(inside.hp, 950);
    assert.equal(ring.hp, 1000);
    assert.equal(m.hits.filter((h) => h.ability === 'fire_field' && h.amount === 35).length, 10);
    assert.equal(m.hits.filter((h) => h.ability === 'fire_field' && h.amount === 60).length, 5);
    assert.equal(m.effects.length, 0);
    assert.equal(a.cd[3], Math.ceil(16 * TICK_RATE) - 170);
  });
});

describe('hit shapes', () => {
  it('circle hits exactly at radius + player radius and misses past it', () => {
    const m = arena([
      { kit: 'ham_son_chuy_mon' },
      { kit: 'thai_hu_kiem_tong', z: 5.4 },
      { kit: 'thai_hu_kiem_tong', z: 5.4001 },
    ]);
    const [a, onEdge, outside] = m.players;
    assert.ok(tryCast(m, a, { slot: 3, x: 0, z: 0 }, MAP));
    stepActor(m, a, Math.ceil(0.5 * TICK_RATE));
    assert.equal(onEdge.hp, 850);
    assert.equal(outside.hp, 1000);
  });

  it('line hits exactly at half width + player radius and misses past it', () => {
    const m = arena([
      { kit: 'thai_hu_kiem_tong' },
      { kit: 'thai_hu_kiem_tong', x: 5, z: 1.15 },
      { kit: 'thai_hu_kiem_tong', x: 5, z: 1.1501 },
    ]);
    const [a, onEdge, outside] = m.players;
    assert.ok(tryCast(m, a, { slot: 3, x: 14, z: 0 }, MAP));
    stepActor(m, a, Math.ceil(0.6 * TICK_RATE) + Math.ceil(0.25 * TICK_RATE));
    approx(onEdge.hp, 1000 - (150 + 110 * (5 / 14)));
    assert.equal(outside.hp, 1000);
  });
});

describe('damage pipeline', () => {
  it('resolves evade, then damage reduction, then shield, then HP', () => {
    const m = arena([{ kit: 'thai_hu_kiem_tong' }, { kit: 'ham_son_chuy_mon' }]);
    const [a, t] = m.players;
    t.hp = 1000;
    t.shield = 100;
    t.drTicks = 60;
    t.drPct = 0.5;
    t.evadeTicks = 60;
    t.evadePct = 1;

    withRandom(0.5, () => damagePlayer(m, t, 100, a.id, 'other', 'sword_flying_blade'));
    assert.equal(t.hp, 1000);
    assert.equal(t.shield, 100);
    assert.equal(m.hits.at(-1)?.evaded, true);

    t.evadePct = 0;
    withRandom(0.99, () => damagePlayer(m, t, 100, a.id, 'other', 'sword_flying_blade'));
    assert.equal(t.shield, 50);
    assert.equal(t.hp, 1000);
    assert.equal(m.hits.at(-1)?.amount, 50);

    withRandom(0.99, () => damagePlayer(m, t, 100, a.id, 'other', 'sword_flying_blade'));
    assert.equal(t.shield, 0);
    assert.equal(t.hp, 1000);

    withRandom(0.99, () => damagePlayer(m, t, 100, a.id, 'other', 'sword_flying_blade'));
    assert.equal(t.hp, 950);
    assert.equal(a.damageDealt, 50);
  });

  it('halves healing on a wounded target', () => {
    const m = arena([{ kit: 'thai_hu_kiem_tong' }]);
    const p = m.players[0];
    p.hp = 500;
    p.woundedTicks = 60;
    assert.equal(healPlayer(p, 100), 50);
    assert.equal(p.hp, 550);
    p.woundedTicks = 0;
    assert.equal(healPlayer(p, 100), 100);
    assert.equal(p.hp, 650);
  });

  it('loot healing respects wounded', () => {
    const m = arena([{ kit: 'thai_hu_kiem_tong' }]);
    const p = m.players[0];
    p.hp = 500;
    p.woundedTicks = 60;
    m.loot.push({ id: 1, kind: 'heal', x: 0, z: 0 });
    runTicks(m, 1, { loot: true });
    assert.equal(p.hp, 650);
    assert.equal(m.loot.length, 0);
  });

  it('death clears the cast and drops the kit', () => {
    const m = arena([{ kit: 'thai_hu_kiem_tong' }, { kit: 'ham_son_chuy_mon' }]);
    const [a, killer] = m.players;
    assert.ok(tryCast(m, a, { slot: 0, x: 5, z: 0 }, MAP));
    assert.notEqual(a.cast, null);
    damagePlayer(m, a, 2000, killer.id);
    assert.equal(a.alive, false);
    assert.equal(a.cast, null);
    assert.equal(a.cd[0], 0);
    assert.equal(m.kills.at(-1)?.victim, a.id);
    assert.equal(m.loot.at(-1)?.kit, 'thai_hu_kiem_tong');
  });
});

describe('crowd control diminishing', () => {
  it('halves stun duration per application and resets after the window', () => {
    const m = arena([{ kit: 'ham_son_chuy_mon', x: 5 }, { kit: 'thai_hu_kiem_tong' }]);
    const t = m.players[0];
    const a = m.players[1];
    t.maxHp = 2000;
    t.hp = 2000;

    const bladeStun = (): number => {
      a.cd[0] = 0;
      a.cast = null;
      a.gcdTicks = 0;
      const before = m.hits.length;
      assert.ok(tryCast(m, a, { slot: 0, x: 5, z: 0 }, MAP));
      for (let i = 0; i < 60; i++) {
        runTicks(m, 1);
        if (m.hits.length > before) return t.stunTicks;
      }
      throw new Error('blade never hit');
    };

    withRandom(0, () => {
      assert.equal(bladeStun(), 30);
      assert.equal(t.ccCount, 1);
      assert.equal(bladeStun(), 15);
      assert.equal(t.ccCount, 2);
      assert.equal(bladeStun(), 8);
      assert.equal(t.ccCount, 3);
      runTicks(m, 181);
      assert.equal(bladeStun(), 30);
      assert.equal(t.ccCount, 1);
    });
  });
});

describe('kit swap and timers', () => {
  it('resets cast, GCD, combo, statuses and CC on a completed swap', () => {
    const m = arena([{ kit: 'thai_hu_kiem_tong' }]);
    const p = m.players[0];
    assert.ok(tryCast(m, p, { slot: 0, x: 5, z: 0 }, MAP));
    p.woundedTicks = 10;
    p.slowTicks = 10;
    p.slowPct = 0.3;
    p.evadeTicks = 10;
    p.evadePct = 0.35;
    p.drTicks = 10;
    p.drPct = 0.35;
    p.speedTicks = 10;
    p.speedPct = 0.3;
    p.gcdTicks = 5;
    p.combo = 2;
    p.comboTicks = 20;
    p.ccCount = 3;
    p.ccTick = 4;
    p.swapTicks = 1;
    p.swapKit = 'ham_son_chuy_mon';
    p.swapCd = [1, 2, 3, 4];

    stepPlayer(m, p, input(p), MAP);

    assert.equal(p.kit, 'ham_son_chuy_mon');
    assert.equal(p.maxHp, KITS.ham_son_chuy_mon.hp);
    assert.equal(p.atk, KITS.ham_son_chuy_mon.atk);
    assert.deepEqual(p.cd, [1, 2, 3, 4]);
    assert.equal(p.cast, null);
    assert.equal(p.gcdTicks, 0);
    assert.equal(p.combo, 0);
    assert.equal(p.comboTicks, 0);
    assert.equal(p.woundedTicks, 0);
    assert.equal(p.slowTicks, 0);
    assert.equal(p.slowPct, 0);
    assert.equal(p.evadeTicks, 0);
    assert.equal(p.evadePct, 0);
    assert.equal(p.drTicks, 0);
    assert.equal(p.drPct, 0);
    assert.equal(p.speedTicks, 0);
    assert.equal(p.speedPct, 0);
    assert.equal(p.ccCount, 0);
    assert.equal(p.ccTick, 0);
    assert.equal(p.swapKit, '');
  });
});

describe('zone', () => {
  it('damages players outside the ring', () => {
    const m = arena([{ kit: 'thai_hu_kiem_tong', x: 200 }]);
    const p = m.players[0];
    m.tick = 151 * TICK_RATE;
    runTicks(m, 1, { zone: true });
    assert.ok(p.hp < p.maxHp);
    approx(p.hp, p.maxHp - 6 * TICK_DT);
  });
});

describe('prediction reconcile', () => {
  it('reconciles server state and replays unacknowledged inputs', () => {
    const pred = new Prediction({ x: 0, z: 0 }, MAP, 'xich_diem_long_bang');
    const server = createPlayer('local', 0, 0, 'xich_diem_long_bang');
    server.ack = 0;
    pred.reconcile(server);
    assert.equal(pred.state.maxHp, 1100);

    pred.pending = [{ seq: 1, moveX: 0, moveZ: 1, aimX: 0, aimZ: 1 }];
    const next = createPlayer('local', 0, 0, 'xich_diem_long_bang');
    next.ack = 0;
    next.hp = 800;
    next.shield = 50;
    next.drTicks = 60;
    next.drPct = 0.35;
    next.woundedTicks = 60;
    next.slowTicks = 60;
    next.slowPct = 0.3;
    next.evadeTicks = 60;
    next.evadePct = 0.35;
    next.combo = 2;

    pred.reconcile(next);
    assert.ok(pred.state.z > next.z, 'pending move was replayed');
    assert.equal(pred.state.hp, 800);
    assert.equal(pred.state.shield, 50);

    const pose = pred.renderPose(1);
    assert.equal(pose.hp, 800);
    assert.equal(pose.maxHp, 1100);
    assert.equal(pose.shield, 50);
    assert.equal(pose.kit, 'xich_diem_long_bang');
    assert.equal(pose.dr, true);
    assert.equal(pose.wounded, true);
    assert.equal(pose.slowed, true);
    assert.equal(pose.evading, true);
    assert.equal(pose.combo, 2);
    assert.equal(pose.cast, null);

    const withCast = createPlayer('local', 0, 0, 'xich_diem_long_bang');
    withCast.ack = 1;
    withCast.cast = {
      ability: 'fire_dragon_fan',
      slot: 0,
      phase: 'windup',
      ticks: 5,
      elapsed: 0,
      x: 5,
      z: 0,
      dx: 1,
      dz: 0,
      castId: 3,
      pending: [{ at: 0, i: 0 }],
      sx: 0,
      sz: 0,
    };
    pred.pending = [];
    pred.reconcile(withCast);
    const castPose = pred.renderPose(0);
    assert.equal(castPose.cast?.ability, 'fire_dragon_fan');
    assert.equal(castPose.cast?.phase, 'windup');
    assert.equal(castPose.cast?.ticks, 5);
  });

  it('predicts local casts, exposes effects and drops rejected cids', () => {
    const pred = new Prediction({ x: 0, z: 0 }, MAP, 'thai_hu_kiem_tong');
    const cast = pred.applyLocal({
      seq: 1,
      moveX: 0,
      moveZ: 0,
      aimX: 0,
      aimZ: 1,
      attack: true,
      targetId: 'dummy',
      acid: 77,
    });
    assert.equal(cast?.kind, 'basic');
    assert.equal(cast?.ability, 'sword_basic');
    assert.equal(pred.wasPredicted(77), true);

    for (let i = 0; i < Math.ceil(0.25 * TICK_RATE) + 2; i++) {
      pred.applyLocal({ seq: 2 + i, moveX: 0, moveZ: 0, aimX: 0, aimZ: 2 });
    }
    const effects = [...pred.localEffectPoses().values()];
    assert.ok(effects.length > 0, 'local projectile exists');
    const shot = effects.find((e) => e.ability === 'sword_basic');
    assert.equal(shot?.kind, 'projectile');
    assert.equal(shot?.shape, 'projectile');
    assert.equal(shot?.cid, 77);

    pred.removePredicted(77);
    assert.equal(pred.wasPredicted(77), false);
    assert.equal([...pred.localEffectPoses().values()].some((e) => e.ability === 'sword_basic'), false);
  });
});
