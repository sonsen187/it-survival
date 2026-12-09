import { PLAYER_RADIUS, TICK_DT, TICK_RATE } from './constants';
import { moveAndCollide, pointInAnyBox, segmentBlocked } from './collision';
import {
  KITS,
  type AbilityDef,
  type AoeEffectDef,
  type DashEffectDef,
  type DomeEffectDef,
  type ProjectileEffectDef,
  type ShieldEffectDef,
  type StealthEffectDef,
} from './kit';
import type {
  CastInput,
  EffectState,
  MapData,
  MatchState,
  PlayerInput,
  PlayerState,
} from './types';

function ticks(seconds: number): number {
  return Math.ceil(seconds * TICK_RATE);
}

export function tryCast(
  state: MatchState,
  p: PlayerState,
  cast: CastInput,
  map: MapData,
): boolean {
  if (!p.alive || p.stunTicks > 0 || p.swapTicks > 0) return false;
  const kit = KITS[p.kit];
  if (!kit) return false;
  const ab: AbilityDef | undefined = kit.abilities[cast.slot];
  if (!ab) return false;
  if (p.cd[cast.slot] > 0) return false;

  const dxRaw = cast.x - p.x;
  const dzRaw = cast.z - p.z;
  const distRaw = Math.hypot(dxRaw, dzRaw);

  if (ab.cast === 'self') {
    applySelf(p, ab);
  } else if (ab.cast === 'direction') {
    let dx = dxRaw;
    let dz = dzRaw;
    if (distRaw < 0.5) {
      dx = Math.sin(p.yaw);
      dz = Math.cos(p.yaw);
    } else {
      dx /= distRaw;
      dz /= distRaw;
    }
    if (ab.effect.kind === 'dash') applyDash(state, p, ab, dx, dz, map);
    else spawnProjectile(state, p, ab, dx, dz, cast.cid);
  } else {
    let tx = cast.x;
    let tz = cast.z;
    if (distRaw > ab.range && distRaw > 0) {
      tx = p.x + (dxRaw / distRaw) * ab.range;
      tz = p.z + (dzRaw / distRaw) * ab.range;
    }
    spawnAoe(state, p, ab, tx, tz, cast.cid);
  }

  p.cd[cast.slot] = ticks(ab.cooldown);
  return true;
}

function applySelf(p: PlayerState, ab: AbilityDef): void {
  if (ab.effect.kind === 'shield') {
    const e = ab.effect as ShieldEffectDef;
    p.shield = Math.max(p.shield, e.amount);
    p.shieldTicks = ticks(e.duration);
  } else if (ab.effect.kind === 'stealth') {
    const e = ab.effect as StealthEffectDef;
    p.stealthTicks = ticks(e.duration);
  } else if (ab.effect.kind === 'dome') {
    const e = ab.effect as DomeEffectDef;
    p.domeTicks = ticks(e.duration);
    p.domeReduction = e.reduction;
  }
}

/** Tank passive: CC or a blocked hit grants one stack (cap from the kit). */
export function gainStack(state: MatchState, ownerId: string): void {
  const owner = state.players.find((p) => p.id === ownerId);
  if (!owner) return;
  const kit = KITS[owner.kit];
  if (!kit || kit.passive.kind !== 'stack_basic') return;
  owner.stacks = Math.min(kit.passive.maxStacks, owner.stacks + 1);
  owner.stackTicks = ticks(kit.passive.decay);
}

function applyDash(
  state: MatchState,
  p: PlayerState,
  ab: AbilityDef,
  dx: number,
  dz: number,
  map: MapData,
): void {
  const e = ab.effect as DashEffectDef;
  const steps = Math.max(1, Math.ceil(e.distance / 0.4));
  const stepLen = e.distance / steps;
  for (let i = 0; i < steps; i++) {
    moveAndCollide(p, dx * stepLen, dz * stepLen, map);
  }

  for (const other of state.players) {
    if (!other.alive || other.id === p.id) continue;
    if (Math.hypot(other.x - p.x, other.z - p.z) <= e.radius + PLAYER_RADIUS) {
      damagePlayer(state, other, e.damage, p.id);
      if (e.stun && other.alive) {
        other.stunTicks = Math.max(other.stunTicks, ticks(e.stun));
      }
      gainStack(state, p.id);
    }
  }
}

function spawnProjectile(
  state: MatchState,
  p: PlayerState,
  ab: AbilityDef,
  dx: number,
  dz: number,
  cid?: number,
): void {
  const e = ab.effect as ProjectileEffectDef;
  state.effects.push({
    id: state.nextEffectId++,
    kind: 'projectile',
    owner: p.id,
    x: p.x + dx * 0.9,
    z: p.z + dz * 0.9,
    vx: dx * e.speed,
    vz: dz * e.speed,
    radius: e.radius,
    damage: e.damage,
    ttl: ticks(e.range / e.speed) + 2,
    delay: 0,
    root: 0,
    traveled: 0,
    maxDistance: e.range,
    cid,
    stun: 0,
    pull: e.pull,
  });
}

function spawnAoe(
  state: MatchState,
  p: PlayerState,
  ab: AbilityDef,
  tx: number,
  tz: number,
  cid?: number,
): void {
  const e = ab.effect as AoeEffectDef;
  const delayTicks = ticks(e.delay);
  const eff: EffectState = {
    id: state.nextEffectId++,
    kind: 'aoe',
    owner: p.id,
    x: tx,
    z: tz,
    vx: 0,
    vz: 0,
    radius: e.radius,
    damage: e.damage,
    ttl: delayTicks + ticks(0.45),
    delay: delayTicks,
    root: e.root,
    traveled: 0,
    maxDistance: 0,
    cid,
    execute: e.execute,
    stun: 0,
  };
  state.effects.push(eff);
  if (delayTicks === 0) applyAoe(state, eff);
}

/**
 * Basic attack on LMB. Hitscan with auto-target: uses the explicit
 * `input.targetId` when valid, otherwise the nearest visible enemy in range.
 * Always sets the cooldown even on a whiff.
 */
export function tryBasicAttack(
  state: MatchState,
  p: PlayerState,
  input: PlayerInput,
  map: MapData,
): boolean {
  if (!p.alive || p.stunTicks > 0 || p.swapTicks > 0 || p.atkCd > 0) return false;
  const kit = KITS[p.kit];
  if (!kit) return false;

  const basic = kit.basic;
  const limit = basic.range + PLAYER_RADIUS;

  let target: PlayerState | null = null;
  if (input.targetId !== undefined) {
    const named = state.players.find((o) => o.id === input.targetId);
    if (
      named &&
      named.id !== p.id &&
      named.alive &&
      Math.hypot(named.x - p.x, named.z - p.z) <= limit &&
      !segmentBlocked(p.x, p.z, named.x, named.z, map)
    ) {
      target = named;
    }
  }

  if (!target) {
    let bestD = Infinity;
    for (const other of state.players) {
      if (other.id === p.id || !other.alive) continue;
      const d = Math.hypot(other.x - p.x, other.z - p.z);
      if (d > limit || d >= bestD) continue;
      if (segmentBlocked(p.x, p.z, other.x, other.z, map)) continue;
      target = other;
      bestD = d;
    }
  }

  if (target) {
    p.yaw = Math.atan2(target.x - p.x, target.z - p.z);
    let dmg = basic.damage;
    const passive = kit.passive;
    if (passive.kind === 'stack_basic' && p.stacks > 0) {
      dmg += target.maxHp * passive.perStackMaxHp * p.stacks;
      p.stacks = 0;
      p.stackTicks = 0;
    }
    damagePlayer(state, target, dmg, p.id, 'basic');
  }

  p.atkCd = ticks(basic.cooldown);
  return true;
}

export function applyAoe(state: MatchState, e: EffectState): void {
  for (const p of state.players) {
    if (!p.alive || p.id === e.owner) continue;
    const d = Math.hypot(p.x - e.x, p.z - e.z);
    if (d > e.radius + PLAYER_RADIUS) continue;
    if (e.root > 0) {
      p.rootTicks = Math.max(p.rootTicks, ticks(e.root));
      gainStack(state, e.owner);
    }
    if (e.damage > 0) {
      const lowHp = e.execute !== undefined && p.hp / p.maxHp < e.execute;
      damagePlayer(state, p, e.damage * (lowHp ? 2 : 1), e.owner);
    }
  }
}

/** Damage interrupts a kit equip; the pending kit falls back to the ground. */
function cancelSwap(state: MatchState, p: PlayerState): void {
  if (p.swapTicks <= 0) return;
  state.loot.push({
    id: state.nextLootId++,
    kind: 'kit',
    x: p.x,
    z: p.z,
    kit: p.swapKit,
    cd: [p.swapCd[0], p.swapCd[1], p.swapCd[2], p.swapCd[3]],
  });
  p.swapTicks = 0;
  p.swapKit = '';
  p.swapCd = [0, 0, 0, 0];
}

export function damagePlayer(
  state: MatchState,
  target: PlayerState,
  amount: number,
  ownerId: string,
  hitKind: 'basic' | 'other' = 'other',
): void {
  if (!target.alive) return;
  if (amount > 0 && target.swapTicks > 0) cancelSwap(state, target);

  const owner = state.players.find((p) => p.id === ownerId);
  if (owner) {
    const kit = KITS[owner.kit];
    if (kit && kit.passive.kind === 'range_damage') {
      const d = Math.hypot(target.x - owner.x, target.z - owner.z);
      if (d > kit.passive.minDistance) amount *= kit.passive.multiplier;
    }
  }

  if (target.domeTicks > 0) amount *= 1 - target.domeReduction;

  // Skip zone chip damage; only meaningful hits get a number and a spark.
  if (amount >= 5) {
    state.hits.push({
      x: target.x,
      z: target.z,
      amount: Math.round(amount),
      ...(hitKind === 'basic' && owner ? { sx: owner.x, sz: owner.z, basic: true } : {}),
    });
  }

  if (target.shield > 0) {
    const absorbed = Math.min(target.shield, amount);
    target.shield -= absorbed;
    amount -= absorbed;
    if (absorbed > 0) gainStack(state, target.id);
    if (target.shield <= 0) {
      target.shield = 0;
      target.shieldTicks = 0;
    }
  }
  if (amount <= 0) return;

  target.hp -= amount;
  if (target.hp > 0) return;

  target.hp = 0;
  target.alive = false;
  target.vx = 0;
  target.vz = 0;
  state.kills.push({ killer: owner ? owner.id : null, victim: target.id });
  state.loot.push({
    id: state.nextLootId++,
    kind: 'kit',
    x: target.x,
    z: target.z,
    kit: target.kit,
    cd: [target.cd[0], target.cd[1], target.cd[2], target.cd[3]],
  });

  if (!owner) return;
  owner.kills++;
  const kit = KITS[owner.kit];
  if (kit && kit.passive.kind === 'kill_cd_refund') {
    for (let i = 0; i < 4; i++) {
      owner.cd[i] = Math.floor(owner.cd[i] * (1 - kit.passive.factor));
    }
  }
}

export function stepEffects(state: MatchState, map: MapData): void {
  const dead = new Set<number>();

  for (const e of state.effects) {
    if (e.delay > 0) {
      e.delay--;
      if (e.delay === 0) applyAoe(state, e);
      if (--e.ttl <= 0) dead.add(e.id);
      continue;
    }

    if (e.kind === 'projectile') {
      e.x += e.vx * TICK_DT;
      e.z += e.vz * TICK_DT;
      e.traveled += Math.hypot(e.vx, e.vz) * TICK_DT;

      if (pointInAnyBox(e.x, e.z, map)) {
        dead.add(e.id);
        continue;
      }

      let hit: PlayerState | null = null;
      for (const p of state.players) {
        if (!p.alive || p.id === e.owner) continue;
        if (Math.hypot(p.x - e.x, p.z - e.z) <= PLAYER_RADIUS + e.radius) {
          hit = p;
          break;
        }
      }

      if (hit) {
        damagePlayer(state, hit, e.damage, e.owner);
        if (e.pull && hit.alive) {
          const owner = state.players.find((p) => p.id === e.owner);
          if (owner) {
            const dx = hit.x - owner.x;
            const dz = hit.z - owner.z;
            const d = Math.hypot(dx, dz);
            if (d > 1e-6) {
              hit.x = owner.x + (dx / d) * 2;
              hit.z = owner.z + (dz / d) * 2;
              moveAndCollide(hit, 0, 0, map);
            }
            gainStack(state, owner.id);
          }
        }
        dead.add(e.id);
        continue;
      }

      if (e.traveled >= e.maxDistance || --e.ttl <= 0) dead.add(e.id);
    } else if (--e.ttl <= 0) {
      dead.add(e.id);
    }
  }

  if (dead.size > 0) state.effects = state.effects.filter((e) => !dead.has(e.id));
}
