import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  TICK_DT,
  TICK_RATE,
  createMatch,
  createPlayer,
  damagePlayer,
  stepEffects,
  stepMatch,
  stepPlayer,
  tryBasicAttack,
  tryCast,
  zoneForTick,
  type EffectState,
  type MapData,
  type MatchState,
  type PlayerInput,
} from '@is/sim';
import { Prediction } from '../apps/client/src/predict';

const BASE_MAP: MapData = {
  size: 200,
  boxes: [],
  spawns: [{ x: 0, z: 0 }],
  kitSpawns: [],
  healSpawns: [],
};

function emptyMap(patch: Partial<MapData> = {}): MapData {
  return { ...BASE_MAP, ...patch };
}

function stepEffectsUntilDone(state: MatchState, map: MapData): void {
  for (let i = 0; i < 200 && state.effects.length > 0; i++) stepEffects(state, map);
}

describe('loot: heal and kit swap', () => {
  it('keeps a heal at full HP and consumes it below max', () => {
    const map = emptyMap();
    const state = createMatch(['a'], map);
    const p = state.players[0];
    state.loot.push({ id: state.nextLootId++, kind: 'heal', x: 0, z: 0 });

    stepMatch(state, new Map(), map);
    assert.equal(state.loot.length, 1, 'heal stays on the ground at full HP');
    assert.equal(p.hp, p.maxHp);

    p.hp = 500;
    stepMatch(state, new Map(), map);
    assert.equal(state.loot.length, 0, 'heal is consumed below max HP');
    assert.equal(p.hp, 800);
  });

  it('needs interact to start a swap, then applies the kit after TICK_RATE ticks', () => {
    const map = emptyMap();
    const state = createMatch(['a'], map);
    const p = state.players[0];
    state.loot.push({ id: state.nextLootId++, kind: 'kit', x: 0, z: 0, kit: 'hac_anh' });

    stepMatch(state, new Map(), map);
    assert.equal(p.kit, 'hoa_linh', 'kit is not auto-equipped without interact');
    assert.equal(p.swapTicks, 0);
    assert.equal(state.loot.length, 1);

    const interact = new Map([
      ['a', [{ seq: 1, moveX: 0, moveZ: 0, aimX: 0, aimZ: 1, interact: true }]],
    ]);
    stepMatch(state, interact, map);
    assert.equal(p.swapTicks, TICK_RATE, 'interact consumes the kit and starts a 1s swap');
    assert.equal(p.swapKit, 'hac_anh');
    assert.equal(state.loot.length, 0);

    for (let i = 0; i < TICK_RATE; i++) stepMatch(state, new Map(), map);

    assert.equal(p.kit, 'hac_anh', 'new kit is applied when the swap completes');
    assert.equal(p.maxHp, 1150);
    assert.equal(p.swapTicks, 0);
    assert.equal(state.loot.length, 1, 'old kit drops when the swap completes');

    const dropped = state.loot[0];
    assert.equal(dropped.kind, 'kit');
    assert.equal(dropped.kit, 'hoa_linh');
    assert.equal(dropped.cd?.length, 4, 'dropped kit keeps four cooldown numbers');
    assert.ok(dropped.cd?.every((n) => typeof n === 'number'));
  });
});

describe('zone', () => {
  it('matches the phase timeline at 0/45/150/240/330/360s', () => {
    const phases = [
      { at: 0, radius: 125, damage: 0 },
      { at: 45, radius: 100, damage: 3 },
      { at: 150, radius: 55, damage: 6 },
      { at: 240, radius: 28, damage: 12 },
      { at: 330, radius: 12, damage: 25 },
      { at: 360, radius: 0, damage: 50 },
    ];

    for (const phase of phases) {
      const zone = zoneForTick(phase.at * TICK_RATE);
      assert.equal(zone.radius, phase.radius, `radius at ${phase.at}s`);
      assert.equal(zone.damage, phase.damage, `damage at ${phase.at}s`);
    }
  });

  it('damages players outside the phase radius during stepMatch', () => {
    const map = emptyMap({ size: 300 });
    const state = createMatch(['a'], map);
    const p = state.players[0];
    state.tick = 150 * TICK_RATE;

    p.x = 60; // phase radius is 55 at 150s
    stepMatch(state, new Map(), map);
    assert.ok(p.hp < p.maxHp, 'outside the ring loses HP');
    assert.ok(Math.abs(p.hp - (p.maxHp - 6 * TICK_DT)) < 1e-9);

    p.x = 50; // inside the ring
    p.hp = p.maxHp;
    stepMatch(state, new Map(), map);
    assert.equal(p.hp, p.maxHp, 'inside the ring takes no zone damage');
  });
});

describe('projectiles', () => {
  it('sweeps a fast projectile through a target between tick endpoints', () => {
    const map = emptyMap({ spawns: [{ x: 0, z: 0 }, { x: 5, z: 0 }] });
    const state = createMatch(['owner', 'victim'], map);
    const owner = state.players[0];
    const victim = state.players[1];
    owner.x = 0;
    owner.z = 0;
    victim.x = 5;
    victim.z = 0;

    state.effects.push({
      id: state.nextEffectId++,
      kind: 'projectile',
      owner: owner.id,
      x: 0,
      z: 0,
      vx: 300, // 10m this tick: skips over the target if not swept
      vz: 0,
      radius: 0.1,
      damage: 10,
      ttl: 5,
      delay: 0,
      root: 0,
      traveled: 0,
      maxDistance: 100,
      stun: 0,
    });

    stepEffects(state, map);
    assert.equal(victim.hp, victim.maxHp - 10);
    assert.equal(state.effects.length, 0, 'projectile is consumed by the hit');
  });

  it('stops at a wall before a target behind it', () => {
    const map = emptyMap({
      spawns: [{ x: 0, z: 0 }, { x: 6, z: 0 }],
      boxes: [{ x: 3, z: 0, hw: 0.5, hd: 2 }],
    });
    const state = createMatch(['owner', 'victim'], map);
    const owner = state.players[0];
    const victim = state.players[1];
    owner.x = 0;
    owner.z = 0;
    victim.x = 6;
    victim.z = 0;

    const effect: EffectState = {
      id: state.nextEffectId++,
      kind: 'projectile',
      owner: owner.id,
      x: 0,
      z: 0,
      vx: 300,
      vz: 0,
      radius: 0.1,
      damage: 10,
      ttl: 5,
      delay: 0,
      root: 0,
      traveled: 0,
      maxDistance: 100,
      stun: 0,
    };
    state.effects.push(effect);

    stepEffects(state, map);
    assert.equal(victim.hp, victim.maxHp, 'target behind the wall is untouched');
    assert.equal(state.effects.length, 0, 'projectile dies on the wall');
    assert.ok(effect.x >= 2.5 - 1e-9 && effect.x <= 2.5 + 1e-9, 'stops at the wall face');
  });
});

describe('prediction reconcile', () => {
  it('records pending input and replays it while the server ack is behind', () => {
    const map = emptyMap();
    const pred = new Prediction({ x: 0, z: 0 }, map, 'hoa_linh');

    pred.applyLocal({ seq: 1, moveX: 1, moveZ: 0, aimX: 0, aimZ: 1 });
    assert.equal(pred.pending.length, 1);
    const predictedX = pred.state.x;
    assert.ok(predictedX > 0);

    pred.reconcile(createPlayer('local', 0, 0, 'hoa_linh'));
    assert.equal(pred.pending.length, 1, 'unacked input stays pending');
    assert.equal(pred.state.x, predictedX, 'pending input is replayed from the server state');
  });

  it('clears pending when the server acked and matches the server position', () => {
    const map = emptyMap();
    const pred = new Prediction({ x: 0, z: 0 }, map, 'hoa_linh');
    pred.applyLocal({ seq: 1, moveX: 1, moveZ: 0, aimX: 0, aimZ: 1 });

    pred.reconcile({ ...createPlayer('local', 0, 0, 'hoa_linh'), ack: 1, x: 42, z: 7 });
    assert.equal(pred.pending.length, 0, 'acked input is dropped');
    assert.equal(pred.state.x, 42);
    assert.equal(pred.state.z, 7);
  });
});

describe('damage telemetry', () => {
  it('credits only HP damage after shield absorption', () => {
    const map = emptyMap({ spawns: [{ x: 0, z: 0 }, { x: 2, z: 0 }] });
    const state = createMatch(['attacker', 'victim'], map);
    const attacker = state.players[0];
    const victim = state.players[1];
    victim.shield = 50;
    const hpBefore = victim.hp;

    damagePlayer(state, victim, 80, attacker.id);
    assert.equal(victim.shield, 0);
    assert.equal(victim.hp, hpBefore - 30);
    assert.equal(attacker.damageDealt, 30, 'shield absorption is not counted');
  });

  it('does not credit fully absorbed damage', () => {
    const map = emptyMap({ spawns: [{ x: 0, z: 0 }, { x: 2, z: 0 }] });
    const state = createMatch(['attacker', 'victim'], map);
    const attacker = state.players[0];
    const victim = state.players[1];
    victim.shield = 500;

    damagePlayer(state, victim, 40, attacker.id);
    assert.equal(victim.hp, victim.maxHp);
    assert.equal(attacker.damageDealt, 0);
  });

  it('does not credit zone damage to any player', () => {
    const map = emptyMap({ size: 300 });
    const state = createMatch(['a'], map);
    const p = state.players[0];
    p.x = 60; // outside the 55m ring at 150s
    state.tick = 150 * TICK_RATE;

    stepMatch(state, new Map(), map);
    assert.ok(p.hp < p.maxHp, 'zone still chips HP');
    assert.equal(p.damageDealt, 0, 'zone damage has no owner credit');
  });
});

describe('basic mechanics', () => {
  it('mage basic splashes 40% of the hit within 2.2m of the target', () => {
    const map = emptyMap({
      spawns: [
        { x: 0, z: 0 },
        { x: 5, z: 0 },
        { x: 6.2, z: 0 },
        { x: 8.2, z: 0 },
      ],
    });
    const state = createMatch(['mage', 'primary', 'near', 'far'], map);
    const mage = state.players[0];
    const primary = state.players[1];
    const near = state.players[2];
    const far = state.players[3];

    tryBasicAttack(
      state,
      mage,
      { seq: 1, moveX: 0, moveZ: 0, aimX: 0, aimZ: 1, attack: true, targetId: primary.id },
      map,
    );

    assert.equal(primary.hp, primary.maxHp - 60);
    assert.ok(
      Math.abs(near.hp - (near.maxHp - 60 * 0.4)) < 1e-9,
      'nearby enemy takes 40% of the primary hit',
    );
    assert.equal(far.hp, far.maxHp, 'enemy outside the splash radius is untouched');

    const splashHit = state.hits.find((h) => h.amount === 24);
    assert.ok(splashHit, 'splash emits its own hit event');
    assert.equal(splashHit?.kit, 'hoa_linh');
    assert.equal(splashHit?.basic, undefined, 'splash is not a basic hit');
  });

  it('assassin basic deals 30% extra below 35% HP', () => {
    const map = emptyMap({
      spawns: [
        { x: 0, z: 0 },
        { x: 2, z: 0 },
      ],
    });
    const state = createMatch(['assassin', 'victim'], map);
    const assassin = state.players[0];
    const victim = state.players[1];
    assassin.kit = 'hac_anh';

    victim.hp = victim.maxHp * 0.34;
    const lowHp = victim.hp;
    tryBasicAttack(
      state,
      assassin,
      { seq: 1, moveX: 0, moveZ: 0, aimX: 0, aimZ: 1, attack: true, targetId: victim.id },
      map,
    );
    assert.ok(Math.abs(victim.hp - (lowHp - 80 * 1.3)) < 1e-9);
    assert.equal(state.hits[0]?.amount, 104);

    victim.hp = victim.maxHp * 0.5;
    assassin.atkCd = 0;
    const healthy = victim.hp;
    tryBasicAttack(
      state,
      assassin,
      { seq: 2, moveX: 0, moveZ: 0, aimX: 0, aimZ: 1, attack: true, targetId: victim.id },
      map,
    );
    assert.ok(Math.abs(victim.hp - (healthy - 80)) < 1e-9, 'no bonus at 50% HP');
  });

  it('tank basic deals 25% extra while shielded', () => {
    const map = emptyMap({
      spawns: [
        { x: 0, z: 0 },
        { x: 2, z: 0 },
      ],
    });
    const state = createMatch(['tank', 'victim'], map);
    const tank = state.players[0];
    const victim = state.players[1];
    tank.kit = 'thiet_bich';

    tryBasicAttack(
      state,
      tank,
      { seq: 1, moveX: 0, moveZ: 0, aimX: 0, aimZ: 1, attack: true, targetId: victim.id },
      map,
    );
    assert.ok(Math.abs(victim.hp - (victim.maxHp - 70)) < 1e-9, 'base damage without shield');

    tank.atkCd = 0;
    tank.shield = 120;
    const before = victim.hp;
    tryBasicAttack(
      state,
      tank,
      { seq: 2, moveX: 0, moveZ: 0, aimX: 0, aimZ: 1, attack: true, targetId: victim.id },
      map,
    );
    assert.ok(Math.abs(victim.hp - (before - 70 * 1.25)) < 1e-9, 'shielded hit is 25% stronger');
  });

  it('tags hit events with the owner kit', () => {
    const map = emptyMap({
      spawns: [
        { x: 0, z: 0 },
        { x: 2, z: 0 },
      ],
    });
    const state = createMatch(['attacker', 'victim'], map);
    state.players[0].kit = 'hac_anh';

    damagePlayer(state, state.players[1], 10, 'attacker');
    assert.equal(state.hits[0]?.kit, 'hac_anh');
    assert.equal(state.hits[0]?.basic, undefined);
  });
});

describe('facing', () => {
  it('stepPlayer faces movement, never the aim vector', () => {
    const map = emptyMap();
    const p = createPlayer('a', 0, 0);

    stepPlayer(p, { seq: 1, moveX: 0, moveZ: 1, aimX: 1, aimZ: 0 }, map, TICK_DT);
    assert.ok(Math.abs(p.yaw) < 1e-9, 'moving +Z faces +Z');

    p.x = 0;
    p.z = 0;
    p.vx = 0;
    p.vz = 0;
    stepPlayer(p, { seq: 2, moveX: 1, moveZ: 0, aimX: 0, aimZ: 1 }, map, TICK_DT);
    assert.ok(Math.abs(p.yaw - Math.PI / 2) < 1e-9, 'moving +X faces +X');
  });

  it('a basic attack faces its target and beats movement for the tick', () => {
    const map = emptyMap({
      spawns: [
        { x: 0, z: 0 },
        { x: 0, z: 3 },
      ],
    });
    const state = createMatch(['attacker', 'victim'], map);
    const input: PlayerInput = {
      seq: 1,
      moveX: 1,
      moveZ: 0,
      aimX: 0,
      aimZ: 1,
      attack: true,
      targetId: 'victim',
    };

    stepMatch(state, new Map([['attacker', [input]]]), map);
    const attacker = state.players[0];
    assert.ok(Math.abs(attacker.yaw) < 1e-9, 'faces the +Z target, not +X movement');
    assert.ok(attacker.x > 0, 'movement still applies');
  });

  it('a cast faces its cast direction and beats movement for the tick', () => {
    const map = emptyMap();
    const state = createMatch(['caster'], map);
    const input: PlayerInput = {
      seq: 1,
      moveX: 0,
      moveZ: 1,
      aimX: 0,
      aimZ: 1,
      cast: { slot: 0, x: 5, z: 0 },
    };

    stepMatch(state, new Map([['caster', [input]]]), map);
    assert.ok(Math.abs(state.players[0].yaw - Math.PI / 2) < 1e-9);
  });

  it('prediction faces aim for a target-locked local basic', () => {
    const map = emptyMap();
    const pred = new Prediction({ x: 0, z: 0 }, map, 'hoa_linh');

    pred.applyLocal({
      seq: 1,
      moveX: 0,
      moveZ: 1,
      aimX: 1,
      aimZ: 0,
      attack: true,
      targetId: 'victim',
    });
    assert.ok(Math.abs(pred.state.yaw - Math.PI / 2) < 1e-9);
  });
});

describe('status: Burn', () => {
  it('applies Burn from basic, Fire Ring and Fireball, capped at 3 stacks', () => {
    const map = emptyMap({ spawns: [{ x: 0, z: 0 }, { x: 4, z: 0 }] });
    const state = createMatch(['mage', 'victim'], map);
    const mage = state.players[0];
    const victim = state.players[1];

    tryBasicAttack(
      state,
      mage,
      { seq: 1, moveX: 0, moveZ: 0, aimX: 1, aimZ: 0, attack: true, targetId: 'victim' },
      map,
    );
    assert.equal(victim.burnStacks, 1, 'basic applies 1 Burn');
    assert.equal(victim.burnTicks, 3 * TICK_RATE);
    assert.equal(victim.burnOwner, 'mage');

    assert.ok(tryCast(state, mage, { slot: 1, x: 4, z: 0 }, map));
    assert.equal(victim.burnStacks, 2, 'Fire Ring applies 1 Burn after its damage');
    assert.equal(victim.rootTicks, TICK_RATE);
    assert.equal(victim.burnTicks, 3 * TICK_RATE, 'new Burn refreshes the timer');

    assert.ok(tryCast(state, mage, { slot: 0, x: 4, z: 0 }, map));
    stepEffectsUntilDone(state, map);
    assert.equal(victim.burnStacks, 3, 'Fireball adds 2 Burn but caps at 3');
    assert.equal(victim.burnTicks, 3 * TICK_RATE);
    assert.equal(victim.burnOwner, 'mage');
  });

  it('ticks 8 DPS per stack for 3s, credits the owner and emits no hit numbers', () => {
    const map = emptyMap({ spawns: [{ x: 0, z: 0 }, { x: 4, z: 0 }] });
    const state = createMatch(['mage', 'victim'], map);
    const mage = state.players[0];
    const victim = state.players[1];

    tryBasicAttack(
      state,
      mage,
      { seq: 1, moveX: 0, moveZ: 0, aimX: 1, aimZ: 0, attack: true, targetId: 'victim' },
      map,
    );
    assert.ok(tryCast(state, mage, { slot: 0, x: 4, z: 0 }, map));
    stepEffectsUntilDone(state, map);
    assert.equal(victim.burnStacks, 3);

    const before = victim.hp;
    state.hits = [];
    for (let i = 0; i < 3 * TICK_RATE; i++) {
      stepMatch(state, new Map(), map, { zone: false, end: false });
    }

    assert.ok(
      Math.abs(victim.hp - (before - 3 * 8 * 3)) < 1e-6,
      '3 stacks deal 8 DPS each for 3s',
    );
    assert.equal(state.hits.length, 0, 'Burn ticks stay below the hit-number threshold');
    assert.equal(victim.burnStacks, 0);
    assert.equal(victim.burnTicks, 0);
    assert.equal(victim.burnOwner, '');
    assert.ok(Math.abs(mage.damageDealt - (60 + 140 + 72)) < 1e-6, 'Burn damage is credited');
  });

  it('meteor adds 40 per Burn stack and clears Burn', () => {
    const map = emptyMap({ spawns: [{ x: 0, z: 0 }, { x: 5, z: 0 }] });
    const state = createMatch(['mage', 'victim'], map);
    const mage = state.players[0];
    const victim = state.players[1];
    victim.burnStacks = 2;
    victim.burnTicks = 3 * TICK_RATE;
    victim.burnOwner = 'mage';

    const before = victim.hp;
    assert.ok(tryCast(state, mage, { slot: 3, x: 5, z: 0 }, map));
    stepEffectsUntilDone(state, map);

    assert.ok(
      Math.abs(victim.hp - (before - (350 + 2 * 40))) < 1e-6,
      'meteor gains +40 damage per Burn stack',
    );
    assert.equal(victim.burnStacks, 0, 'meteor consumes Burn');
    assert.equal(victim.burnTicks, 0);
    assert.equal(victim.burnOwner, '');
  });
});

describe('status: Mark', () => {
  it('Q dash marks hit targets and the assassin basic consumes it for +25%', () => {
    const map = emptyMap({ spawns: [{ x: 0, z: 0 }, { x: 3, z: 0 }] });
    const state = createMatch(['assassin', 'victim'], map);
    const assassin = state.players[0];
    const victim = state.players[1];
    assassin.kit = 'hac_anh';

    assert.ok(tryCast(state, assassin, { slot: 0, x: 3, z: 0 }, map));
    assert.equal(victim.markTicks, 3 * TICK_RATE, 'Lướt marks its hit target');
    assert.equal(victim.markOwner, 'assassin');
    assert.equal(victim.hp, victim.maxHp - 150);

    const before = victim.hp;
    tryBasicAttack(
      state,
      assassin,
      { seq: 1, moveX: 0, moveZ: 0, aimX: 1, aimZ: 0, attack: true, targetId: 'victim' },
      map,
    );
    assert.ok(Math.abs(victim.hp - (before - 80 * 1.25)) < 1e-9, 'marked basic is +25%');
    assert.equal(victim.markTicks, 0, 'basic consumes Mark');
    assert.equal(victim.markOwner, '');
  });

  it('E shuriken marks its target and Mark expires after 3s', () => {
    const map = emptyMap({ spawns: [{ x: 0, z: 0 }, { x: 4, z: 0 }] });
    const state = createMatch(['assassin', 'victim'], map);
    const assassin = state.players[0];
    const victim = state.players[1];
    assassin.kit = 'hac_anh';

    assert.ok(tryCast(state, assassin, { slot: 1, x: 4, z: 0 }, map));
    stepEffectsUntilDone(state, map);
    assert.equal(victim.hp, victim.maxHp - 120);
    assert.equal(victim.markTicks, 3 * TICK_RATE);
    assert.equal(victim.markOwner, 'assassin');

    for (let i = 0; i < 3 * TICK_RATE; i++) {
      stepMatch(state, new Map(), map, { zone: false, end: false });
    }
    assert.equal(victim.markTicks, 0, 'Mark expires after 3s');
    assert.equal(victim.markOwner, '');
  });

  it('Ám Sát adds 25% only for the same assassin and consumes the Mark', () => {
    const map = emptyMap({ spawns: [{ x: 0, z: 0 }, { x: 2, z: 0 }] });
    const state = createMatch(['assassin', 'victim'], map);
    const assassin = state.players[0];
    const victim = state.players[1];
    assassin.kit = 'hac_anh';

    victim.markTicks = 3 * TICK_RATE;
    victim.markOwner = 'assassin';
    const before = victim.hp;
    assert.ok(tryCast(state, assassin, { slot: 3, x: 2, z: 0 }, map));
    assert.ok(
      Math.abs(victim.hp - (before - 250 * 1.25)) < 1e-9,
      'Ám Sát gains +25% against its own Mark',
    );
    assert.equal(victim.markTicks, 0);
    assert.equal(victim.markOwner, '');

    victim.markTicks = 3 * TICK_RATE;
    victim.markOwner = 'other';
    assassin.cd[3] = 0;
    const foreignBefore = victim.hp;
    assert.ok(tryCast(state, assassin, { slot: 3, x: 2, z: 0 }, map));
    assert.ok(
      Math.abs(victim.hp - (foreignBefore - 250)) < 1e-9,
      'a Mark from another assassin grants no bonus',
    );
    assert.equal(victim.markTicks, 3 * TICK_RATE, 'foreign Mark is not consumed');
  });
});

describe('status: Sunder', () => {
  it('R hook applies Sunder and amplifies all damage after dome', () => {
    const map = emptyMap({ spawns: [{ x: 0, z: 0 }, { x: 4, z: 0 }] });
    const state = createMatch(['tank', 'victim'], map);
    const tank = state.players[0];
    const victim = state.players[1];
    tank.kit = 'thiet_bich';

    assert.ok(tryCast(state, tank, { slot: 2, x: 4, z: 0 }, map));
    stepEffectsUntilDone(state, map);
    assert.equal(victim.sunderTicks, 3 * TICK_RATE, 'hook applies Sunder');
    assert.equal(victim.hp, victim.maxHp - 80, 'hook damage itself is not amplified');

    const before = victim.hp;
    damagePlayer(state, victim, 100, tank.id);
    assert.ok(Math.abs(victim.hp - (before - 100 * 1.15)) < 1e-9, 'Sunder amplifies damage');

    victim.domeTicks = 30;
    victim.domeReduction = 0.4;
    const domeBefore = victim.hp;
    damagePlayer(state, victim, 100, tank.id);
    assert.ok(
      Math.abs(victim.hp - (domeBefore - 100 * 0.6 * 1.15)) < 1e-9,
      'Sunder applies after dome reduction',
    );
  });

  it('Sunder expires after 3s and stops amplifying', () => {
    const map = emptyMap({ spawns: [{ x: 0, z: 0 }, { x: 4, z: 0 }] });
    const state = createMatch(['tank', 'victim'], map);
    const tank = state.players[0];
    const victim = state.players[1];
    tank.kit = 'thiet_bich';

    assert.ok(tryCast(state, tank, { slot: 2, x: 4, z: 0 }, map));
    stepEffectsUntilDone(state, map);
    assert.equal(victim.sunderTicks, 3 * TICK_RATE);

    for (let i = 0; i < 3 * TICK_RATE; i++) {
      stepMatch(state, new Map(), map, { zone: false, end: false });
    }
    assert.equal(victim.sunderTicks, 0, 'Sunder expires after 3s');

    const before = victim.hp;
    damagePlayer(state, victim, 100, tank.id);
    assert.ok(Math.abs(victim.hp - (before - 100)) < 1e-9, 'expired Sunder no longer amplifies');
  });
});
