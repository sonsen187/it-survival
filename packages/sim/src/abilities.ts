import {
  BURN_DETONATE,
  BURN_DPS,
  BURN_MAX,
  BURN_TICKS,
  MARK_MULT,
  MARK_TICKS,
  PLAYER_RADIUS,
  SUNDER_MULT,
  SUNDER_TICKS,
  TICK_DT,
  TICK_RATE,
} from './constants';
import { moveAndCollide, segmentBlocked, segmentBlockedT, segmentCircleT } from './collision';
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
  Slot,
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

  // Face the cast direction; self casts keep the current facing.
  if (ab.cast !== 'self' && distRaw > 0.5) {
    p.yaw = Math.atan2(dxRaw, dzRaw);
  }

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
    if (ab.effect.kind === 'dash') applyDash(state, p, ab, dx, dz, map, cast.slot);
    else spawnProjectile(state, p, ab, dx, dz, cast.slot, cast.cid);
  } else {
    let tx = cast.x;
    let tz = cast.z;
    if (distRaw > ab.range && distRaw > 0) {
      tx = p.x + (dxRaw / distRaw) * ab.range;
      tz = p.z + (dzRaw / distRaw) * ab.range;
    }
    spawnAoe(state, p, ab, tx, tz, cast.slot, cast.cid);
  }

  state.actions.push({ owner: p.id, kind: 'cast', slot: cast.slot, x: p.x, z: p.z });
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

/** Hỏa Linh Burn: adding stacks refreshes the full duration; capped at BURN_MAX. */
function applyBurn(target: PlayerState, stacks: number, ownerId: string): void {
  if (!target.alive || stacks <= 0) return;
  target.burnStacks = Math.min(BURN_MAX, target.burnStacks + stacks);
  target.burnTicks = ticks(BURN_TICKS);
  target.burnOwner = ownerId;
}

/** Hắc Ảnh Mark: only one mark exists at a time; the newest assassin owns it. */
function applyMark(target: PlayerState, ownerId: string): void {
  if (!target.alive) return;
  target.markTicks = ticks(MARK_TICKS);
  target.markOwner = ownerId;
}

/** Thiết Bích Sunder: refreshes to the full duration on every hook. */
function applySunder(target: PlayerState): void {
  if (!target.alive) return;
  target.sunderTicks = ticks(SUNDER_TICKS);
}

function clearStatuses(p: PlayerState): void {
  p.burnStacks = 0;
  p.burnTicks = 0;
  p.burnOwner = '';
  p.markTicks = 0;
  p.markOwner = '';
  p.sunderTicks = 0;
}

function applyDash(
  state: MatchState,
  p: PlayerState,
  ab: AbilityDef,
  dx: number,
  dz: number,
  map: MapData,
  slot: Slot,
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
      if (other.alive && p.kit === 'hac_anh' && slot === 0) applyMark(other, p.id);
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
  slot: Slot,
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
    slot,
    kit: p.kit,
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
  slot: Slot,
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
    slot,
    kit: p.kit,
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
      named.stealthTicks <= 0 &&
      Math.hypot(named.x - p.x, named.z - p.z) <= limit &&
      !segmentBlocked(p.x, p.z, named.x, named.z, map)
    ) {
      target = named;
    }
  }

  if (!target) {
    let bestD = Infinity;
    for (const other of state.players) {
      if (other.id === p.id || !other.alive || other.stealthTicks > 0) continue;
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
    if (basic.executeBonus && target.hp / target.maxHp < basic.executeBonus.threshold) {
      dmg *= basic.executeBonus.multiplier;
    }
    if (basic.shieldBonus !== undefined && p.shield > 0) {
      dmg *= basic.shieldBonus;
    }
    if (basic.markBonus !== undefined && target.markTicks > 0 && target.markOwner === p.id) {
      dmg *= basic.markBonus;
      target.markTicks = 0;
      target.markOwner = '';
    }
    damagePlayer(state, target, dmg, p.id, 'basic');
    if (basic.burnStacks !== undefined && target.alive) applyBurn(target, basic.burnStacks, p.id);

    // Splash never recurses: secondaries take a flat fraction of the primary hit.
    const splash = basic.splash;
    if (splash) {
      for (const other of state.players) {
        if (!other.alive || other.id === p.id || other.id === target.id) continue;
        if (Math.hypot(other.x - target.x, other.z - target.z) > splash.radius) continue;
        damagePlayer(state, other, dmg * splash.factor, p.id);
      }
    }
  }

  state.actions.push({ owner: p.id, kind: 'basic', x: p.x, z: p.z });
  p.atkCd = ticks(basic.cooldown);
  return true;
}

export function applyAoe(state: MatchState, e: EffectState): void {
  const meteor = e.kit === 'hoa_linh' && e.slot === 3;
  const assassinate = e.kit === 'hac_anh' && e.slot === 3;
  const fireRing = e.kit === 'hoa_linh' && e.slot === 1;

  for (const p of state.players) {
    if (!p.alive || p.id === e.owner) continue;
    const d = Math.hypot(p.x - e.x, p.z - e.z);
    if (d > e.radius + PLAYER_RADIUS) continue;
    if (e.root > 0) {
      p.rootTicks = Math.max(p.rootTicks, ticks(e.root));
      gainStack(state, e.owner);
    }

    let amount = e.damage;
    if (meteor) amount += p.burnStacks * BURN_DETONATE;
    const marked = assassinate && p.markTicks > 0 && p.markOwner === e.owner;
    if (marked) amount *= MARK_MULT;

    if (e.damage > 0) {
      const lowHp = e.execute !== undefined && p.hp / p.maxHp < e.execute;
      damagePlayer(state, p, amount * (lowHp ? 2 : 1), e.owner);
    }
    if (meteor) clearBurn(p);
    if (marked) {
      p.markTicks = 0;
      p.markOwner = '';
    }
    if (fireRing && p.alive) applyBurn(p, 1, e.owner);
  }
}

/** Meteor consumes Burn; the HP hit lands before the stacks disappear. */
function clearBurn(p: PlayerState): void {
  p.burnStacks = 0;
  p.burnTicks = 0;
  p.burnOwner = '';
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
  if (target.sunderTicks > 0) amount *= SUNDER_MULT;

  // Skip zone chip damage; only meaningful hits get a number and a spark.
  if (amount >= 5) {
    state.hits.push({
      x: target.x,
      z: target.z,
      amount: Math.round(amount),
      ...(hitKind === 'basic' && owner ? { sx: owner.x, sz: owner.z, basic: true } : {}),
      ...(owner ? { kit: owner.kit } : {}),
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

  if (owner) owner.damageDealt += Math.min(target.hp, amount);
  target.hp -= amount;
  if (target.hp > 0) return;

  target.hp = 0;
  target.alive = false;
  target.vx = 0;
  target.vz = 0;
  clearStatuses(target);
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
      const x1 = e.x;
      const z1 = e.z;
      const x2 = x1 + e.vx * TICK_DT;
      const z2 = z1 + e.vz * TICK_DT;
      const segLen = Math.hypot(e.vx, e.vz) * TICK_DT;

      // Sweep to the first blocking wall or player so fast projectiles cannot tunnel.
      const wallT = segmentBlockedT(x1, z1, x2, z2, map);
      let hit: PlayerState | null = null;
      let hitT = Infinity;
      for (const p of state.players) {
        if (!p.alive || p.id === e.owner) continue;
        const t = segmentCircleT(x1, z1, x2, z2, p.x, p.z, PLAYER_RADIUS + e.radius);
        if (t === null || t >= hitT) continue;
        if (wallT !== null && t > wallT) continue;
        hit = p;
        hitT = t;
      }

      const travelT = hit ? hitT : wallT !== null ? wallT : 1;
      e.x = x1 + (x2 - x1) * travelT;
      e.z = z1 + (z2 - z1) * travelT;
      e.traveled += segLen * travelT;

      if (hit) {
        damagePlayer(state, hit, e.damage, e.owner);
        if (hit.alive) {
          if (e.kit === 'hoa_linh' && e.slot === 0) applyBurn(hit, 2, e.owner);
          else if (e.kit === 'hac_anh' && e.slot === 1) applyMark(hit, e.owner);
          else if (e.kit === 'thiet_bich' && e.slot === 2) applySunder(hit);
        }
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

      if (wallT !== null || e.traveled >= e.maxDistance || --e.ttl <= 0) {
        dead.add(e.id);
      }
    } else if (--e.ttl <= 0) {
      dead.add(e.id);
    }
  }

  if (dead.size > 0) state.effects = state.effects.filter((e) => !dead.has(e.id));
}

/**
 * Status ticks: Burn damage lands first, then timers decrement and expire.
 * Burn/zone chip stays below 5 damage so it never emits a hit number.
 */
export function stepStatuses(state: MatchState): void {
  for (const p of state.players) {
    if (!p.alive) continue;

    if (p.burnTicks > 0 && p.burnStacks > 0) {
      damagePlayer(state, p, p.burnStacks * BURN_DPS * TICK_DT, p.burnOwner);
      if (!p.alive) continue;
    }

    if (p.sunderTicks > 0) p.sunderTicks--;
    if (p.markTicks > 0) {
      p.markTicks--;
      if (p.markTicks === 0) p.markOwner = '';
    }
    if (p.burnTicks > 0) {
      p.burnTicks--;
      if (p.burnTicks === 0) {
        p.burnStacks = 0;
        p.burnOwner = '';
      }
    }
  }
}
