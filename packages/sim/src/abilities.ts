import {
  CC_FLOOR,
  CC_WINDOW,
  GCD,
  HIT_NUMBER_MIN,
  PLAYER_RADIUS,
  TICK_DT,
  TICK_RATE,
  WOUNDED_HEAL_MUL,
} from './constants';
import { segmentBlocked, segmentBlockedT, segmentCircleT } from './collision';
import { KITS, abilityById, basicById, basicTiming } from './kits';
import type { AbilityDef, BasicDef, CastKind, HitDef, StatusDef } from './skill';
import type {
  CastInput,
  CastState,
  EffectState,
  MapData,
  MatchState,
  PlayerInput,
  PlayerState,
  StatusTick,
} from './types';

function ticks(seconds: number): number {
  return Math.ceil(seconds * TICK_RATE);
}

function ramp(base: number, to: number, range: number, distance: number): number {
  if (to === 0 || range <= 0) return base;
  const t = distance / range;
  return base + (to - base) * (t < 0 ? 0 : t > 1 ? 1 : t);
}

function resolveStatus(def: StatusDef): StatusTick {
  return {
    kind: def.kind,
    ticks: ticks(def.duration),
    chance: def.chance ?? 1,
    amount: def.amount ?? 0,
    primaryOnly: def.primaryOnly ?? false,
  };
}

function distance(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(bx - ax, bz - az);
}

function findPlayer(state: MatchState, id: string | undefined): PlayerState | undefined {
  if (!id) return undefined;
  return state.players.find((p) => p.id === id);
}

function visible(p: PlayerState, other: PlayerState, map: MapData): boolean {
  if (other.id === p.id || !other.alive) return false;
  return !segmentBlocked(p.x, p.z, other.x, other.z, map);
}

function nearestVisible(
  state: MatchState,
  p: PlayerState,
  limit: number,
  map: MapData,
): PlayerState | undefined {
  let best: PlayerState | undefined;
  let bestD = Infinity;
  for (const other of state.players) {
    if (!visible(p, other, map)) continue;
    const d = distance(p.x, p.z, other.x, other.z);
    if (d > limit || d >= bestD) continue;
    best = other;
    bestD = d;
  }
  return best;
}

function nearestToPoint(
  state: MatchState,
  p: PlayerState,
  x: number,
  z: number,
  radius: number,
  reach: number,
  map: MapData,
): PlayerState | undefined {
  let best: PlayerState | undefined;
  let bestD = Infinity;
  for (const other of state.players) {
    if (!visible(p, other, map)) continue;
    if (distance(p.x, p.z, other.x, other.z) > reach) continue;
    const d = distance(x, z, other.x, other.z);
    if (d > radius || d >= bestD) continue;
    best = other;
    bestD = d;
  }
  return best;
}

function hitRadius(hits: HitDef[]): number {
  let radius = 0;
  for (const hit of hits) {
    if (hit.shape === 'circle' || hit.shape === 'self' || hit.shape === 'projectile') {
      radius = Math.max(radius, hit.radius ?? 0);
    }
  }
  return radius;
}

function startCast(p: PlayerState, ability: string, slot: number, castId: number): CastState {
  return {
    ability,
    slot,
    phase: 'windup',
    ticks: 0,
    elapsed: 0,
    x: p.x,
    z: p.z,
    dx: Math.sin(p.yaw),
    dz: Math.cos(p.yaw),
    castId,
    pending: [],
    sx: p.x,
    sz: p.z,
    step: 0,
  };
}

export function tryCast(
  state: MatchState,
  p: PlayerState,
  cast: CastInput,
  map: MapData,
): boolean {
  if (!p.alive || p.stunTicks > 0 || p.swapTicks > 0) return false;
  // A skill may cut the recovery tail of a basic swing.
  if (p.cast && p.cast.slot === -1 && p.cast.phase === 'recovery') p.cast = null;
  if (p.cast !== null || p.gcdTicks > 0) return false;
  const kit = KITS[p.kit];
  if (!kit) return false;
  const ab = kit.abilities[cast.slot];
  if (!ab || p.cd[cast.slot] > 0) return false;

  const dxRaw = cast.x - p.x;
  const dzRaw = cast.z - p.z;
  const distRaw = Math.hypot(dxRaw, dzRaw);

  let tx = cast.x;
  let tz = cast.z;
  let targetId: string | undefined;

  if (ab.cast === 'self') {
    tx = p.x;
    tz = p.z;
  } else {
    let dx: number;
    let dz: number;
    if (distRaw > 1e-3) {
      dx = dxRaw / distRaw;
      dz = dzRaw / distRaw;
    } else {
      dx = Math.sin(p.yaw);
      dz = Math.cos(p.yaw);
    }

    if (ab.cast === 'target') {
      const named = findPlayer(state, cast.targetId);
      const target =
        named &&
        visible(p, named, map) &&
        distance(p.x, p.z, named.x, named.z) <= ab.range
          ? named
          : nearestVisible(state, p, ab.range, map);
      if (!target) return false;
      targetId = target.id;
      tx = target.x;
      tz = target.z;
      p.yaw = Math.atan2(tx - p.x, tz - p.z);
    } else if (ab.cast === 'point') {
      if (distRaw > ab.range && distRaw > 0) {
        tx = p.x + dx * ab.range;
        tz = p.z + dz * ab.range;
      }
      if (distRaw > 1e-3) p.yaw = Math.atan2(dx, dz);
      const named = findPlayer(state, cast.targetId);
      const primary =
        named &&
        visible(p, named, map) &&
        distance(p.x, p.z, named.x, named.z) <= ab.range + PLAYER_RADIUS
          ? named
          : nearestToPoint(
              state,
              p,
              tx,
              tz,
              hitRadius(ab.hits) + PLAYER_RADIUS,
              ab.range + PLAYER_RADIUS,
              map,
            );
      targetId = primary?.id;
    } else {
      if (distRaw > ab.range && distRaw > 0) {
        tx = p.x + dx * ab.range;
        tz = p.z + dz * ab.range;
      }
      if (distRaw > 1e-3) p.yaw = Math.atan2(dx, dz);
    }
  }

  const castId =
    p.nextCastId++ * (state.players.length || 1) + Math.max(0, state.players.indexOf(p));
  p.cast = startCast(p, ab.id, cast.slot, castId);
  p.cast.ticks = ticks(ab.timeline.windup);
  p.cast.x = tx;
  p.cast.z = tz;
  p.cast.targetId = targetId;
  p.cast.cid = cast.cid;
  const dx = tx - p.x;
  const dz = tz - p.z;
  const len = Math.hypot(dx, dz);
  if (len > 1e-6) {
    p.cast.dx = dx / len;
    p.cast.dz = dz / len;
  } else {
    p.cast.dx = Math.sin(p.yaw);
    p.cast.dz = Math.cos(p.yaw);
  }
  p.cast.pending = ab.hits
    .map((hit, i) => ({ at: Math.round(hit.at * TICK_RATE), i }))
    .sort((a, b) => a.at - b.at || a.i - b.i);
  return true;
}

export function tryBasicAttack(
  state: MatchState,
  p: PlayerState,
  input: PlayerInput,
  map: MapData,
): boolean {
  if (!p.alive || p.stunTicks > 0 || p.swapTicks > 0) return false;
  // Basics are not skills: no GCD, and the only gate is the weapon cycle.
  if (p.cast !== null || p.atkCd > 0) return false;
  const kit = KITS[p.kit];
  if (!kit) return false;
  const basic = kit.basic;
  const limit = basic.range + PLAYER_RADIUS;

  let target: PlayerState | undefined;
  const named = findPlayer(state, input.targetId);
  if (named && visible(p, named, map)) {
    if (distance(p.x, p.z, named.x, named.z) <= limit) target = named;
  }
  if (!target) {
    target = nearestVisible(state, p, limit, map);
  }

  let tx: number;
  let tz: number;
  if (target) {
    tx = target.x;
    tz = target.z;
    p.yaw = Math.atan2(tx - p.x, tz - p.z);
  } else {
    const ax = p.x + (input.aimX - p.x);
    const az = p.z + (input.aimZ - p.z);
    if (Math.hypot(ax - p.x, az - p.z) > 1e-3) {
      p.yaw = Math.atan2(ax - p.x, az - p.z);
    }
    tx = p.x + Math.sin(p.yaw) * basic.range;
    tz = p.z + Math.cos(p.yaw) * basic.range;
  }

  const castId =
    p.nextCastId++ * (state.players.length || 1) + Math.max(0, state.players.indexOf(p));
  const step = basic.hits.length > 0 ? p.combo % basic.hits.length : 0;
  const timing = basicTiming(basic, step);
  p.cast = startCast(p, basic.id, -1, castId);
  p.atkCd = ticks(timing.cycle);
  p.cast.ticks = ticks(timing.timeline.windup);
  p.cast.x = tx;
  p.cast.z = tz;
  p.cast.targetId = target?.id;
  p.cast.step = step;
  p.cast.cid = input.acid;
  if (basic.comboReset > 0) p.comboTicks = ticks(basic.comboReset);
  const dx = tx - p.x;
  const dz = tz - p.z;
  const len = Math.hypot(dx, dz);
  if (len > 1e-6) {
    p.cast.dx = dx / len;
    p.cast.dz = dz / len;
  }
  return true;
}

function applyBuff(p: PlayerState, ab: AbilityDef): void {
  const buff = ab.buff;
  if (!buff) return;
  if (buff.shieldPct !== undefined && buff.shieldDur !== undefined) {
    p.shield = Math.max(p.shield, p.maxHp * buff.shieldPct);
    p.shieldTicks = Math.max(p.shieldTicks, ticks(buff.shieldDur));
  }
  if (buff.healPct !== undefined) healPlayer(p, p.maxHp * buff.healPct);
  if (buff.dr !== undefined && buff.drDur !== undefined) {
    p.drPct = Math.max(p.drPct, buff.dr);
    p.drTicks = Math.max(p.drTicks, ticks(buff.drDur));
  }
  if (buff.speed !== undefined && buff.speedDur !== undefined) {
    p.speedPct = Math.max(p.speedPct, buff.speed);
    p.speedTicks = Math.max(p.speedTicks, ticks(buff.speedDur));
  }
  if (buff.evade !== undefined && buff.evadeDur !== undefined) {
    p.evadePct = Math.max(p.evadePct, buff.evade);
    p.evadeTicks = Math.max(p.evadeTicks, ticks(buff.evadeDur));
  }
}

export function beginCastActive(state: MatchState, p: PlayerState): void {
  const c = p.cast;
  if (!c) return;
  const ab = c.slot === -1 ? undefined : abilityById(c.ability);
  const basic = c.slot === -1 ? basicById(c.ability) : undefined;
  const def = ab ?? basic;
  if (!def) {
    p.cast = null;
    return;
  }

  c.phase = 'active';
  c.ticks = 0;
  c.elapsed = 0;
  c.sx = p.x;
  c.sz = p.z;

  if (basic) {
    c.ticks = ticks(basicTiming(basic, c.step).timeline.active);
    const total = basic.hits.length;
    c.pending = [{ at: 0, i: Math.min(total - 1, Math.max(0, c.step)) }];
    p.combo = total > 0 ? (p.combo + 1) % total : 0;
    p.comboTicks = basic.comboReset > 0 ? ticks(basic.comboReset) : 0;
  } else if (ab) {
    c.ticks = ticks(ab.timeline.active);
    p.cd[c.slot] = ticks(ab.cooldown);
    p.gcdTicks = ticks(GCD);
  }

  if (ab) applyBuff(p, ab);
  state.actions.push({
    owner: p.id,
    kind: basic ? 'basic' : 'cast',
    ability: c.ability,
    ...(basic ? { step: c.step } : { slot: c.slot as 0 | 1 | 2 | 3 }),
    x: p.x,
    z: p.z,
  });

  executeCastHits(state, p);
  if (ab?.free) p.cast = null;
}

function registerCastHit(
  state: MatchState,
  castId: number,
  targetId: string,
  maxPerTarget: number,
): boolean {
  if (maxPerTarget <= 0) return true;
  const key = `${castId}:${targetId}`;
  const count = state.castHits[key] ?? 0;
  if (count >= maxPerTarget) return false;
  state.castHits[key] = count + 1;
  return true;
}

function applyStatus(
  state: MatchState,
  target: PlayerState,
  st: StatusTick,
  distanceFromOrigin: number,
  statusTo: number,
  statusRange: number,
): void {
  if (!target.alive) return;
  if (st.chance < 1 && Math.random() >= st.chance) return;
  let duration = st.ticks;
  if (statusRange > 0 && statusTo > 0) {
    const t = distanceFromOrigin / statusRange;
    duration = Math.round(
      st.ticks + (ticks(statusTo) - st.ticks) * (t < 0 ? 0 : t > 1 ? 1 : t),
    );
  }
  if (st.kind === 'stun' || st.kind === 'root') {
    const window = ticks(CC_WINDOW);
    if (target.ccCount > 0 && state.tick - target.ccTick <= window) target.ccCount++;
    else target.ccCount = 1;
    target.ccTick = state.tick;
    const factor = Math.pow(0.5, target.ccCount - 1);
    duration = Math.max(ticks(CC_FLOOR), Math.round(duration * factor));
    if (st.kind === 'stun') target.stunTicks = Math.max(target.stunTicks, duration);
    else target.rootTicks = Math.max(target.rootTicks, duration);
    return;
  }
  if (st.kind === 'wounded') {
    target.woundedTicks = Math.max(target.woundedTicks, duration);
    return;
  }
  target.slowPct = Math.max(target.slowPct, st.amount);
  target.slowTicks = Math.max(target.slowTicks, duration);
}

function applyStatuses(
  state: MatchState,
  target: PlayerState,
  statuses: StatusTick[],
  primaryId: string | undefined,
  distanceFromOrigin: number,
  statusTo: number,
  statusRange: number,
): void {
  for (const st of statuses) {
    if (st.primaryOnly && target.id !== primaryId) continue;
    applyStatus(state, target, st, distanceFromOrigin, statusTo, statusRange);
  }
}

function burstCenter(
  state: MatchState,
  p: PlayerState,
  c: CastState,
  kind: CastKind,
): { x: number; z: number } {
  if (kind === 'self') return { x: p.x, z: p.z };
  if (kind === 'target') {
    const target = findPlayer(state, c.targetId);
    if (target?.alive) return { x: target.x, z: target.z };
  }
  return { x: c.x, z: c.z };
}

function addBurstEffect(
  state: MatchState,
  p: PlayerState,
  c: CastState,
  hit: HitDef,
  x: number,
  z: number,
): void {
  state.effects.push({
    id: state.nextEffectId++,
    kind: 'burst',
    owner: p.id,
    ability: c.ability,
    castId: c.castId,
    x,
    z,
    vx: c.dx,
    vz: c.dz,
    radius: hit.radius ?? 0,
    angle: hit.angle ?? 0,
    length: hit.length ?? 0,
    damage: p.atk * hit.damage,
    damageTo: hit.damageRamp ? p.atk * hit.damageRamp.to : 0,
    damageRange: hit.damageRamp?.over ?? 0,
    ttl: ticks(0.35),
    delay: 0,
    traveled: 0,
    maxDistance: 0,
    pierce: hit.pierce ?? false,
    hitIds: [],
    maxPerTarget: hit.maxPerTarget ?? 0,
    status: (hit.status ?? []).map(resolveStatus),
    statusTo: hit.statusRamp?.to ?? 0,
    statusRange: hit.statusRamp?.over ?? 0,
    field: null,
    cid: c.cid,
    slot: c.slot,
    shape: hit.shape,
    primary: c.targetId,
  });
}

function addFieldEffect(
  state: MatchState,
  p: PlayerState,
  c: CastState,
  hit: HitDef,
  x: number,
  z: number,
): void {
  const def = hit.field!;
  const interval = Math.max(1, ticks(def.interval));
  const every = def.volley ? Math.max(1, ticks(def.volley.every)) : 0;
  state.effects.push({
    id: state.nextEffectId++,
    kind: 'field',
    owner: p.id,
    ability: c.ability,
    castId: c.castId,
    x,
    z,
    vx: 0,
    vz: 0,
    radius: def.radius,
    angle: 0,
    length: 0,
    damage: 0,
    damageTo: 0,
    damageRange: 0,
    ttl: ticks(def.duration),
    delay: 0,
    traveled: 0,
    maxDistance: 0,
    pierce: false,
    hitIds: [],
    maxPerTarget: hit.maxPerTarget ?? 0,
    status: [],
    statusTo: 0,
    statusRange: 0,
    field: {
      radius: def.radius,
      interval,
      tickIn: interval,
      damage: p.atk * def.damage,
      volleyEvery: every,
      volleyIn: every,
      beyond: def.volley?.beyond ?? 0,
      volleyDamage: def.volley ? p.atk * def.volley.damage : 0,
      volleySpeed: def.volley?.speed ?? 0,
    },
    cid: c.cid,
    slot: c.slot,
    shape: 'circle',
    primary: c.targetId,
  });
}

function inCone(
  px: number,
  pz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number,
  reach: number,
  halfAngle: number,
): boolean {
  const vx = px - cx;
  const vz = pz - cz;
  const d = Math.hypot(vx, vz);
  if (d > reach) return false;
  if (d < 1e-6) return true;
  const cos = (vx * dx + vz * dz) / d;
  return cos >= Math.cos(halfAngle) - 1e-9;
}

function lineHit(
  px: number,
  pz: number,
  ox: number,
  oz: number,
  dx: number,
  dz: number,
  length: number,
  halfWidth: number,
): number | null {
  const relX = px - ox;
  const relZ = pz - oz;
  const along = relX * dx + relZ * dz;
  const clamped = along < 0 ? 0 : along > length ? length : along;
  const nearestX = ox + dx * clamped;
  const nearestZ = oz + dz * clamped;
  if (distance(px, pz, nearestX, nearestZ) > halfWidth + PLAYER_RADIUS + 1e-6) return null;
  return clamped;
}

function executeBurst(
  state: MatchState,
  p: PlayerState,
  c: CastState,
  hit: HitDef,
  kind: CastKind,
  basic: boolean,
): void {
  const center = burstCenter(state, p, c, kind);
  const isLine = hit.shape === 'line';
  const originX = c.sx;
  const originZ = c.sz;

  if (hit.field) addFieldEffect(state, p, c, hit, center.x, center.z);

  const reach = (hit.radius ?? 0) + PLAYER_RADIUS;
  const halfAngle = ((hit.angle ?? 90) * Math.PI) / 360;
  const statuses = (hit.status ?? []).map(resolveStatus);

  for (const target of state.players) {
    if (!target.alive || target.id === p.id) continue;

    let d: number | null = null;
    if (isLine) {
      d = lineHit(
        target.x,
        target.z,
        originX,
        originZ,
        c.dx,
        c.dz,
        hit.length ?? 0,
        (hit.width ?? 0) / 2,
      );
    } else if (hit.shape === 'cone') {
      if (inCone(target.x, target.z, p.x, p.z, c.dx, c.dz, reach, halfAngle)) {
        d = distance(originX, originZ, target.x, target.z);
      }
    } else if (distance(center.x, center.z, target.x, target.z) <= reach + 1e-6) {
      d = distance(originX, originZ, target.x, target.z);
    }
    if (d === null) continue;
    if (!registerCastHit(state, c.castId, target.id, hit.maxPerTarget ?? 0)) continue;

    let landed = true;
    if (hit.damage > 0) {
      const amount = ramp(
        p.atk * hit.damage,
        hit.damageRamp ? p.atk * hit.damageRamp.to : 0,
        hit.damageRamp?.over ?? 0,
        d,
      );
      landed = damagePlayer(
        state,
        target,
        amount,
        p.id,
        basic ? 'basic' : 'other',
        c.ability,
        basic && c.step === 3,
        c.slot === -1 ? c.step : undefined,
      );
    }
    if (landed && target.alive) {
      applyStatuses(
        state,
        target,
        statuses,
        c.targetId,
        d,
        hit.statusRamp?.to ?? 0,
        hit.statusRamp?.over ?? 0,
      );
    }
  }

  if (!hit.field) {
    addBurstEffect(state, p, c, hit, isLine ? originX : center.x, isLine ? originZ : center.z);
  }
}

function spawnProjectiles(
  state: MatchState,
  p: PlayerState,
  c: CastState,
  hit: HitDef,
): void {
  const count = Math.max(1, hit.count ?? 1);
  const spread = ((hit.spread ?? 0) * Math.PI) / 180;
  const baseAngle = Math.atan2(c.dz, c.dx);
  const speed = hit.speed ?? 14;
  const range = hit.range ?? 8;
  const statuses = (hit.status ?? []).map(resolveStatus);
  for (let i = 0; i < count; i++) {
    const offset = count === 1 ? 0 : (i / (count - 1) - 0.5) * spread;
    const angle = baseAngle + offset;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    state.effects.push({
      id: state.nextEffectId++,
      kind: 'projectile',
      owner: p.id,
      ability: c.ability,
      castId: c.castId,
      x: p.x,
      z: p.z,
      vx: dx * speed,
      vz: dz * speed,
      radius: hit.radius ?? 0.4,
      angle: 0,
      length: 0,
      damage: p.atk * hit.damage,
      damageTo: hit.damageRamp ? p.atk * hit.damageRamp.to : 0,
      damageRange: hit.damageRamp?.over ?? 0,
      ttl: ticks(range / speed) + 2,
      delay: 0,
      traveled: 0,
      maxDistance: range,
      pierce: hit.pierce ?? false,
      hitIds: [],
      maxPerTarget: hit.maxPerTarget ?? 0,
      status: statuses,
      statusTo: hit.statusRamp?.to ?? 0,
      statusRange: hit.statusRamp?.over ?? 0,
      field: null,
      cid: c.cid,
      slot: c.slot,
      shape: 'projectile',
      primary: c.targetId,
      heavy: c.slot === -1 && c.step === 3,
      step: c.slot === -1 ? c.step : undefined,
    });
  }
}

export function executeCastHits(state: MatchState, p: PlayerState): void {
  const c = p.cast;
  if (!c || c.phase !== 'active') return;
  const ab = c.slot === -1 ? undefined : abilityById(c.ability);
  const basic = c.slot === -1 ? basicById(c.ability) : undefined;
  const def: AbilityDef | BasicDef | undefined = ab ?? basic;
  if (!def) {
    p.cast = null;
    return;
  }
  const kind: CastKind = ab ? ab.cast : 'direction';
  while (c.pending.length > 0 && c.pending[0].at <= c.elapsed) {
    const { i } = c.pending.shift()!;
    const hit = def.hits[i];
    if (!hit) continue;
    if (hit.shape === 'projectile') spawnProjectiles(state, p, c, hit);
    else executeBurst(state, p, c, hit, kind, basic !== undefined);
  }
}

function emitHit(
  state: MatchState,
  owner: PlayerState | undefined,
  target: PlayerState,
  amount: number,
  basic: boolean,
  ability: string | undefined,
  evaded: boolean,
  heavy: boolean,
  step?: number,
): void {
  state.hits.push({
    x: target.x,
    z: target.z,
    amount: evaded ? 0 : Math.round(amount),
    ...(owner ? { sx: owner.x, sz: owner.z } : {}),
    ...(basic ? { basic: true } : {}),
    ...(ability ? { ability } : {}),
    ...(owner ? { kit: owner.kit } : {}),
    ...(evaded ? { evaded: true } : {}),
    ...(heavy ? { heavy: true } : {}),
    ...(step !== undefined ? { step } : {}),
  });
}

export function healPlayer(p: PlayerState, amount: number): number {
  if (!p.alive || amount <= 0) return 0;
  const mul = p.woundedTicks > 0 ? WOUNDED_HEAL_MUL : 1;
  const healed = Math.min(p.maxHp - p.hp, amount * mul);
  if (healed <= 0) return 0;
  p.hp += healed;
  return healed;
}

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

function killPlayer(state: MatchState, target: PlayerState, owner: PlayerState | undefined): void {
  target.hp = 0;
  target.alive = false;
  target.vx = 0;
  target.vz = 0;
  target.cast = null;
  target.shield = 0;
  target.shieldTicks = 0;
  target.rootTicks = 0;
  target.stunTicks = 0;
  target.woundedTicks = 0;
  target.slowTicks = 0;
  target.slowPct = 0;
  target.evadeTicks = 0;
  target.evadePct = 0;
  target.drTicks = 0;
  target.drPct = 0;
  target.speedTicks = 0;
  target.speedPct = 0;
  target.combo = 0;
  target.comboTicks = 0;
  target.swapTicks = 0;
  target.swapKit = '';
  target.swapCd = [0, 0, 0, 0];
  state.kills.push({ killer: owner ? owner.id : null, victim: target.id });
  if (target.kit === 'tay_khong') return;
  state.loot.push({
    id: state.nextLootId++,
    kind: 'kit',
    x: target.x,
    z: target.z,
    kit: target.kit,
    cd: [target.cd[0], target.cd[1], target.cd[2], target.cd[3]],
  });
  if (owner) owner.kills++;
}

export function damagePlayer(
  state: MatchState,
  target: PlayerState,
  amount: number,
  ownerId: string,
  hitKind: 'basic' | 'other' = 'other',
  ability?: string,
  heavy = false,
  step?: number,
): boolean {
  if (!target.alive || amount <= 0) return false;
  const owner = state.players.find((p) => p.id === ownerId);
  const basic = hitKind === 'basic';
  if (target.swapTicks > 0) cancelSwap(state, target);

  if (target.evadeTicks > 0 && target.evadePct > 0 && Math.random() < target.evadePct) {
    if (amount >= HIT_NUMBER_MIN)
      emitHit(state, owner, target, 0, basic, ability, true, heavy, step);
    return false;
  }

  let dealt = amount;
  if (target.drTicks > 0 && target.drPct > 0) dealt *= 1 - target.drPct;
  if (dealt >= HIT_NUMBER_MIN)
    emitHit(state, owner, target, dealt, basic, ability, false, heavy, step);

  if (target.shield > 0) {
    const absorbed = Math.min(target.shield, dealt);
    target.shield -= absorbed;
    dealt -= absorbed;
    if (target.shield <= 0) {
      target.shield = 0;
      target.shieldTicks = 0;
    }
  }
  if (dealt <= 0) return true;

  if (owner) owner.damageDealt += Math.min(target.hp, dealt);
  target.hp -= dealt;
  if (target.hp > 0) return true;

  killPlayer(state, target, owner);
  return true;
}

function spawnVolley(state: MatchState, e: EffectState): void {
  const f = e.field;
  if (!f || f.volleySpeed <= 0 || f.volleyDamage <= 0) return;

  let target: PlayerState | undefined;
  let best = Infinity;
  for (const p of state.players) {
    if (!p.alive || p.id === e.owner) continue;
    const d = distance(e.x, e.z, p.x, p.z);
    if (d <= f.radius || d > f.radius + f.beyond || d >= best) continue;
    target = p;
    best = d;
  }
  if (!target) return;

  const dx = (target.x - e.x) / best;
  const dz = (target.z - e.z) / best;
  const speed = f.volleySpeed;
  const range = f.radius + f.beyond;
  state.effects.push({
    id: state.nextEffectId++,
    kind: 'projectile',
    owner: e.owner,
    ability: e.ability,
    castId: e.castId,
    x: e.x,
    z: e.z,
    vx: dx * speed,
    vz: dz * speed,
    radius: 0.5,
    angle: 0,
    length: 0,
    damage: f.volleyDamage,
    damageTo: 0,
    damageRange: 0,
    ttl: ticks(range / speed) + 2,
    delay: 0,
    traveled: 0,
    maxDistance: range,
    pierce: false,
    hitIds: [],
    maxPerTarget: 0,
    status: [],
    statusTo: 0,
    statusRange: 0,
    field: null,
    slot: e.slot,
    shape: 'projectile',
    primary: undefined,
  });
}

function stepField(state: MatchState, e: EffectState): void {
  const f = e.field;
  if (!f) return;

  if (f.tickIn > 0) f.tickIn--;
  if (f.tickIn === 0) {
    f.tickIn = f.interval;
    for (const p of state.players) {
      if (!p.alive || p.id === e.owner) continue;
      if (distance(e.x, e.z, p.x, p.z) > f.radius + PLAYER_RADIUS + 1e-6) continue;
      damagePlayer(state, p, f.damage, e.owner, 'other', e.ability);
    }
  }

  if (f.volleyEvery > 0) {
    f.volleyIn--;
    if (f.volleyIn <= 0) {
      f.volleyIn += f.volleyEvery;
      spawnVolley(state, e);
    }
  }
}

function applyProjectileHit(
  state: MatchState,
  e: EffectState,
  target: PlayerState,
  hitDistance: number,
): void {
  if (!registerCastHit(state, e.castId, target.id, e.maxPerTarget)) return;
  const basic = e.slot === -1;
  let landed = true;
  if (e.damage > 0) {
    const amount = ramp(e.damage, e.damageTo, e.damageRange, hitDistance);
    landed = damagePlayer(
      state,
      target,
      amount,
      e.owner,
      basic ? 'basic' : 'other',
      e.ability,
      e.heavy ?? false,
      e.step,
    );
  }
  if (landed && target.alive) {
    applyStatuses(
      state,
      target,
      e.status,
      e.primary,
      hitDistance,
      e.statusTo,
      e.statusRange,
    );
  }
}

function stepProjectile(state: MatchState, e: EffectState, map: MapData): boolean {
  const speed = Math.hypot(e.vx, e.vz);
  if (speed <= 1e-6) return true;
  const dx = e.vx / speed;
  const dz = e.vz / speed;
  const stepLen = Math.min(speed * TICK_DT, e.maxDistance - e.traveled);
  if (stepLen <= 0) return false;

  const x1 = e.x;
  const z1 = e.z;
  const x2 = x1 + dx * stepLen;
  const z2 = z1 + dz * stepLen;
  const wallT = segmentBlockedT(x1, z1, x2, z2, map);

  const hits: { index: number; t: number }[] = [];
  for (let i = 0; i < state.players.length; i++) {
    const p = state.players[i];
    if (!p.alive || p.id === e.owner || e.hitIds.includes(i)) continue;
    const t = segmentCircleT(x1, z1, x2, z2, p.x, p.z, PLAYER_RADIUS + e.radius);
    if (t === null || t > 1) continue;
    if (wallT !== null && t > wallT) continue;
    hits.push({ index: i, t });
  }
  hits.sort((a, b) => a.t - b.t);

  for (const hit of hits) {
    const target = state.players[hit.index];
    e.hitIds.push(hit.index);
    applyProjectileHit(state, e, target, e.traveled + stepLen * hit.t);
    if (!e.pierce) {
      e.x = x1 + dx * stepLen * hit.t;
      e.z = z1 + dz * stepLen * hit.t;
      e.traveled += stepLen * hit.t;
      return false;
    }
  }

  const endT = wallT ?? 1;
  e.x = x1 + dx * stepLen * endT;
  e.z = z1 + dz * stepLen * endT;
  e.traveled += stepLen * endT;
  if (wallT !== null) return false;
  return e.traveled < e.maxDistance;
}

function pruneCastHits(state: MatchState): void {
  const live = new Set<number>();
  for (const e of state.effects) live.add(e.castId);
  for (const key of Object.keys(state.castHits)) {
    const castId = Number(key.slice(0, key.indexOf(':')));
    if (!live.has(castId)) delete state.castHits[key];
  }
}

export function stepEffects(state: MatchState, map: MapData): void {
  const dead = new Set<number>();
  const count = state.effects.length;

  for (let i = 0; i < count; i++) {
    const e = state.effects[i];
    if (e.kind === 'field') {
      stepField(state, e);
      if (--e.ttl <= 0) dead.add(e.id);
      continue;
    }
    if (e.kind === 'burst') {
      if (--e.ttl <= 0) dead.add(e.id);
      continue;
    }
    if (e.ttl > 0) e.ttl--;
    if (!stepProjectile(state, e, map) || e.ttl <= 0) dead.add(e.id);
  }

  if (dead.size > 0) state.effects = state.effects.filter((e) => !dead.has(e.id));
  pruneCastHits(state);
}

export function stepStatusTimers(p: PlayerState): void {
  if (p.stunTicks > 0) p.stunTicks--;
  if (p.rootTicks > 0) p.rootTicks--;
  if (p.woundedTicks > 0) p.woundedTicks--;
  if (p.slowTicks > 0) {
    p.slowTicks--;
    if (p.slowTicks === 0) p.slowPct = 0;
  }
  if (p.evadeTicks > 0) {
    p.evadeTicks--;
    if (p.evadeTicks === 0) p.evadePct = 0;
  }
  if (p.drTicks > 0) {
    p.drTicks--;
    if (p.drTicks === 0) p.drPct = 0;
  }
  if (p.speedTicks > 0) {
    p.speedTicks--;
    if (p.speedTicks === 0) p.speedPct = 0;
  }
  if (p.shieldTicks > 0) {
    p.shieldTicks--;
    if (p.shieldTicks === 0) p.shield = 0;
  }
  if (p.comboTicks > 0) {
    p.comboTicks--;
    if (p.comboTicks === 0) p.combo = 0;
  }
}

export function stepStatuses(state: MatchState): void {
  for (const p of state.players) {
    if (!p.alive) continue;
    stepStatusTimers(p);
  }
}
