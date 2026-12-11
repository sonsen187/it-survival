import {
  PLAYER_ACCEL,
  PLAYER_SEPARATION,
  PLAYER_SPEED,
  TICK_DT,
  TICK_RATE,
} from './constants';
import { moveAndCollide } from './collision';
import {
  beginCastActive,
  damagePlayer,
  executeCastHits,
  healPlayer,
  stepEffects,
  stepStatusTimers,
  tryBasicAttack,
  tryCast,
} from './abilities';
import { KITS, abilityById, basicById, basicTiming } from './kits';
import { zoneForTick } from './zone';
import type { MoveDef } from './skill';
import type { MapData, MatchState, PlayerInput, PlayerState, StepOptions } from './types';

export function createPlayer(
  id: string,
  x: number,
  z: number,
  kit = 'tay_khong',
): PlayerState {
  const def = KITS[kit] ?? KITS.tay_khong;
  return {
    id,
    x,
    z,
    vx: 0,
    vz: 0,
    yaw: 0,
    hp: def.hp,
    maxHp: def.hp,
    atk: def.atk,
    ack: 0,
    kit: def.id,
    cd: [0, 0, 0, 0],
    atkCd: 0,
    gcdTicks: 0,
    cast: null,
    nextCastId: 1,
    shield: 0,
    shieldTicks: 0,
    rootTicks: 0,
    stunTicks: 0,
    woundedTicks: 0,
    slowTicks: 0,
    slowPct: 0,
    evadeTicks: 0,
    evadePct: 0,
    drTicks: 0,
    drPct: 0,
    speedTicks: 0,
    speedPct: 0,
    combo: 0,
    comboTicks: 0,
    ccCount: 0,
    ccTick: 0,
    swapTicks: 0,
    swapKit: '',
    swapCd: [0, 0, 0, 0],
    alive: true,
    kills: 0,
    damageDealt: 0,
  };
}

export function createMatch(ids: string[], map: MapData): MatchState {
  const players = ids.map((id, i) => {
    const s = map.spawns[i % map.spawns.length];
    return createPlayer(id, s.x, s.z);
  });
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

export function spawnLoot(state: MatchState, map: MapData): void {
  for (const k of map.kitSpawns) {
    state.loot.push({ id: state.nextLootId++, kind: 'kit', x: k.x, z: k.z, kit: k.kit });
  }
  for (const h of map.healSpawns) {
    state.loot.push({ id: state.nextLootId++, kind: 'heal', x: h.x, z: h.z });
  }
}

export function idleInput(p: PlayerState): PlayerInput {
  return {
    seq: p.ack,
    moveX: 0,
    moveZ: 0,
    aimX: Math.sin(p.yaw),
    aimZ: Math.cos(p.yaw),
  };
}

function completeSwap(p: PlayerState): void {
  p.kit = p.swapKit;
  p.cd = [p.swapCd[0], p.swapCd[1], p.swapCd[2], p.swapCd[3]];
  const def = KITS[p.kit];
  if (def) {
    const ratio = p.maxHp > 0 ? p.hp / p.maxHp : 1;
    p.maxHp = def.hp;
    p.atk = def.atk;
    p.hp = p.alive
      ? Math.min(p.maxHp, Math.max(1, Math.round(def.hp * ratio)))
      : p.hp;
  }
  p.swapKit = '';
  p.swapCd = [0, 0, 0, 0];
  p.cast = null;
  p.gcdTicks = 0;
  p.combo = 0;
  p.comboTicks = 0;
  p.woundedTicks = 0;
  p.slowTicks = 0;
  p.slowPct = 0;
  p.evadeTicks = 0;
  p.evadePct = 0;
  p.drTicks = 0;
  p.drPct = 0;
  p.speedTicks = 0;
  p.speedPct = 0;
  p.ccCount = 0;
  p.ccTick = 0;
}

function travelStep(
  p: PlayerState,
  c: NonNullable<PlayerState['cast']>,
  move: MoveDef,
  dt: number,
  pointCast: boolean,
  map: MapData,
): void {
  const travel = move.travel;
  if (!travel) return;
  const per = travel.speed * dt;
  const done = Math.max(0, c.elapsed - 1) * per;
  let total = travel.distance;
  if (pointCast) {
    const aim = Math.hypot(c.x - c.sx, c.z - c.sz);
    if (aim > 0.01) total = Math.min(total, aim);
  }
  const step = Math.min(per, total - done);
  if (step <= 0) return;
  p.vx = 0;
  p.vz = 0;
  moveAndCollide(p, c.dx * step, c.dz * step, map);
}

function advanceCast(
  state: MatchState,
  p: PlayerState,
  input: PlayerInput,
  map: MapData,
  dt: number,
  stunned: boolean,
  rooted: boolean,
): boolean {
  const c = p.cast;
  if (!c) return false;
  const ab = c.slot === -1 ? undefined : abilityById(c.ability);
  const basic = c.slot === -1 ? basicById(c.ability) : undefined;
  const def = ab ?? basic;
  if (!def) {
    p.cast = null;
    return false;
  }
  const move = ab?.move;

  if (stunned && (c.phase !== 'active' || move?.channel)) {
    p.cast = null;
    return false;
  }

  if (c.phase === 'windup') {
    c.ticks--;
    if (c.ticks <= 0) beginCastActive(state, p);
    return false;
  }

  if (c.phase === 'active') {
    c.elapsed++;
    c.ticks--;
    executeCastHits(state, p);
    let travelled = false;
    if (move?.travel && !rooted) {
      travelStep(p, c, move, dt, ab?.cast === 'point', map);
      travelled = true;
    }
    if (c.ticks <= 0) {
      const timing = basic ? basicTiming(basic, c.step) : null;
      c.phase = 'recovery';
      // The weapon cycle, not the clip fragment, decides when the swing ends.
      c.ticks = timing
        ? Math.max(
            0,
            Math.ceil(timing.cycle * TICK_RATE) -
              Math.ceil(timing.timeline.windup * TICK_RATE) -
              Math.ceil(timing.timeline.active * TICK_RATE),
          )
        : ab
          ? Math.ceil(ab.timeline.recovery * TICK_RATE)
          : 0;
      if (c.ticks <= 0) p.cast = null;
    }
    return travelled;
  }

  if (stunned) {
    p.cast = null;
    return false;
  }
  // Moving cuts the recovery tail of any cast without keepRecovery. Basics
  // root only through windup + active, then the player can run again.
  if ((input.moveX !== 0 || input.moveZ !== 0) && !move?.keepRecovery) {
    p.cast = null;
    return false;
  }
  c.ticks--;
  if (c.ticks <= 0) p.cast = null;
  return false;
}

export function stepPlayer(
  state: MatchState,
  p: PlayerState,
  input: PlayerInput,
  map: MapData,
  dt = TICK_DT,
): void {
  if (!p.alive) return;

  for (let i = 0; i < 4; i++) if (p.cd[i] > 0) p.cd[i]--;
  if (p.atkCd > 0) p.atkCd--;
  if (p.gcdTicks > 0) p.gcdTicks--;

  const stunned = p.stunTicks > 0;
  const rooted = p.rootTicks > 0;
  const slowed = p.slowTicks > 0;
  const hasted = p.speedTicks > 0;
  stepStatusTimers(p);
  if (p.swapTicks > 0) {
    p.swapTicks--;
    if (p.swapTicks === 0 && p.swapKit) completeSwap(p);
  }

  const def = KITS[p.kit];
  const baseSpeed = def?.speed ?? PLAYER_SPEED;
  const speedMul = (hasted ? 1 + p.speedPct : 1) * (slowed ? 1 - p.slowPct : 1);

  let travelled = false;
  if (p.cast) {
    travelled = advanceCast(state, p, input, map, dt, stunned, rooted);
  }

  let mx = input.moveX;
  let mz = input.moveZ;
  let len = Math.hypot(mx, mz);
  if (len > 1) {
    mx /= len;
    mz /= len;
    len = 1;
  }
  if (stunned || rooted) {
    mx = 0;
    mz = 0;
    len = 0;
  }

  let speed = baseSpeed * speedMul;
  const cast = p.cast;
  if (cast) {
    const ab = cast.slot === -1 ? undefined : abilityById(cast.ability);
    if (cast.phase === 'windup') {
      // Melee basics step into the target while winding up ("bước nửa bước",
      // "bước tới đẩy chưởng"); otherwise body separation plus a fleeing
      // target puts every cone hit permanently out of reach.
      const basic = cast.slot === -1 ? basicById(cast.ability) : undefined;
      const lunges = basic?.hits.some((hit) => hit.shape === 'cone') ?? false;
      if (lunges && !stunned && !rooted) {
        const target = cast.targetId
          ? state.players.find((o) => o.id === cast.targetId)
          : undefined;
        const dx = target ? target.x - p.x : cast.dx;
        const dz = target ? target.z - p.z : cast.dz;
        const d = Math.hypot(dx, dz);
        if (d > 0.01) {
          mx = dx / d;
          mz = dz / d;
        }
        speed = baseSpeed * speedMul;
      } else {
        speed = 0;
      }
    } else if (cast.phase === 'active') {
      if (ab?.move?.travel) speed = 0;
      else speed = baseSpeed * (ab?.move?.activeSpeed ?? 0) * speedMul;
    } else if (ab?.move?.keepRecovery) {
      speed = baseSpeed * speedMul;
    } else {
      speed = 0;
    }
  }

  if (!travelled) {
    const targetVx = mx * speed;
    const targetVz = mz * speed;
    let ax = targetVx - p.vx;
    let az = targetVz - p.vz;
    const al = Math.hypot(ax, az);
    const maxDv = PLAYER_ACCEL * dt;
    if (al > maxDv && al > 0) {
      ax = (ax / al) * maxDv;
      az = (az / al) * maxDv;
    }
    p.vx += ax;
    p.vz += az;
    moveAndCollide(p, p.vx * dt, p.vz * dt, map);
  }

  if (!p.cast && !input.attack && len > 0) p.yaw = Math.atan2(mx, mz);
  p.ack = input.seq;
}

/** Steps one player, dropping the old kit when a queued swap completes this tick. */
function stepPlayerAndDropKit(
  state: MatchState,
  p: PlayerState,
  input: PlayerInput,
  map: MapData,
  dropKit: boolean,
): void {
  const prevKit = p.kit;
  const prevCd: [number, number, number, number] = [p.cd[0], p.cd[1], p.cd[2], p.cd[3]];
  const wasSwapping = p.swapTicks > 0;
  stepPlayer(state, p, input, map, TICK_DT);
  if (!dropKit || !wasSwapping || p.swapTicks !== 0 || p.kit === prevKit) return;
  if (prevKit === 'tay_khong') return;
  state.loot.push({
    id: state.nextLootId++,
    kind: 'kit',
    x: p.x,
    z: p.z,
    kit: prevKit,
    cd: prevCd,
  });
}

function pickUpLoot(state: MatchState, interactIds: Set<string>): void {
  for (const p of state.players) {
    if (!p.alive || p.isBot) continue;

    for (let i = state.loot.length - 1; i >= 0; i--) {
      const item = state.loot[i];
      if (item.kind !== 'heal' || p.hp >= p.maxHp) continue;
      if (Math.hypot(p.x - item.x, p.z - item.z) > 1.2) continue;
      healPlayer(p, 300);
      state.loot.splice(i, 1);
    }

    if (!interactIds.has(p.id) || p.swapTicks > 0) continue;

    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < state.loot.length; i++) {
      const item = state.loot[i];
      if (item.kind !== 'kit' || !item.kit) continue;
      const d = Math.hypot(p.x - item.x, p.z - item.z);
      if (d > 1.2 || d >= bestD) continue;
      best = i;
      bestD = d;
    }
    if (best < 0) continue;

    const item = state.loot[best];
    p.swapTicks = TICK_RATE;
    p.swapKit = item.kit!;
    p.swapCd = item.cd
      ? [item.cd[0], item.cd[1], item.cd[2], item.cd[3]]
      : [0, 0, 0, 0];
    state.loot.splice(best, 1);
  }
}

/** Keep character bodies from stacking into an unreadable pile. */
function separatePlayers(state: MatchState, map: MapData): void {
  const min = PLAYER_SEPARATION;
  const min2 = min * min;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < state.players.length; i++) {
      const a = state.players[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < state.players.length; j++) {
        const b = state.players[j];
        if (!b.alive) continue;
        let dx = b.x - a.x;
        let dz = b.z - a.z;
        const d2 = dx * dx + dz * dz;
        if (d2 >= min2) continue;

        let d = Math.sqrt(d2);
        if (d < 1e-4) {
          const angle = ((i * 13 + j * 7) % 24) * (Math.PI / 12);
          dx = Math.cos(angle);
          dz = Math.sin(angle);
          d = 1;
        }
        const push = (min - d) * 0.5;
        const nx = dx / d;
        const nz = dz / d;
        moveAndCollide(a, -nx * push, -nz * push, map);
        moveAndCollide(b, nx * push, nz * push, map);
      }
    }
  }
}

function applyZone(state: MatchState): void {
  const zone = zoneForTick(state.tick);
  if (zone.damage <= 0) return;

  for (const p of state.players) {
    if (!p.alive) continue;
    if (Math.hypot(p.x, p.z) > zone.radius) {
      damagePlayer(state, p, zone.damage * TICK_DT, '');
    }
  }
}

export interface CastRejection {
  owner: string;
  cid: number;
}

/**
 * Applies queued inputs for one server tick. At most one queued input per
 * player is consumed per tick; extra inputs drain on later ticks, so a burst
 * cannot multiply movement speed. Catch-up is bounded by tick count, not by
 * input burst size.
 */
export function stepMatch(
  state: MatchState,
  queues: Map<string, PlayerInput[]>,
  map: MapData,
  options: StepOptions = {},
): CastRejection[] {
  const rejected: CastRejection[] = [];
  const interactIds = new Set<string>();

  for (const p of state.players) {
    if (!p.alive) continue;

    const q = queues.get(p.id);
    const dropKit = options.loot !== false;
    if (q && q.length > 0) {
      let applied = 0;
      while (q.length > 0 && applied < 1) {
        const input = q.shift()!;
        if (input.interact) interactIds.add(p.id);
        let acted = false;
        if (input.cast) {
          if (tryCast(state, p, input.cast, map)) acted = true;
          else if (input.cast.cid !== undefined) {
            rejected.push({ owner: p.id, cid: input.cast.cid });
          }
        }
        if (input.attack && tryBasicAttack(state, p, input, map)) acted = true;
        const facing = acted ? p.yaw : undefined;
        stepPlayerAndDropKit(state, p, input, map, dropKit);
        if (facing !== undefined) p.yaw = facing;
        applied++;
      }
    } else {
      stepPlayerAndDropKit(state, p, idleInput(p), map, dropKit);
    }
  }

  separatePlayers(state, map);
  if (options.loot !== false) pickUpLoot(state, interactIds);
  if (options.zone !== false) applyZone(state);
  stepEffects(state, map);

  if (options.end !== false && !state.ended && state.players.length > 1) {
    const alive = state.players.filter((p) => p.alive);
    if (alive.length <= 1) {
      state.ended = true;
      state.winner = alive[0]?.id ?? null;
    }
  }

  state.tick++;
  return rejected;
}
