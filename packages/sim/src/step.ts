import {
  PLAYER_ACCEL,
  PLAYER_MAX_HP,
  PLAYER_SEPARATION,
  PLAYER_SPEED,
  TICK_DT,
  TICK_RATE,
} from './constants';
import { moveAndCollide } from './collision';
import { stepEffects, stepStatuses, tryBasicAttack, tryCast, damagePlayer } from './abilities';
import { KITS } from './kit';
import { zoneForTick } from './zone';
import type { MapData, MatchState, PlayerInput, PlayerState, StepOptions } from './types';

export function createPlayer(id: string, x: number, z: number, kit = 'hoa_linh'): PlayerState {
  const maxHp = KITS[kit]?.hp ?? PLAYER_MAX_HP;
  return {
    id,
    x,
    z,
    vx: 0,
    vz: 0,
    yaw: 0,
    hp: maxHp,
    maxHp,
    ack: 0,
    kit,
    cd: [0, 0, 0, 0],
    atkCd: 0,
    shield: 0,
    shieldTicks: 0,
    rootTicks: 0,
    stunTicks: 0,
    stealthTicks: 0,
    stacks: 0,
    stackTicks: 0,
    burnStacks: 0,
    burnTicks: 0,
    burnOwner: '',
    markTicks: 0,
    markOwner: '',
    sunderTicks: 0,
    domeTicks: 0,
    domeReduction: 0,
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

export function stepPlayer(
  p: PlayerState,
  input: PlayerInput,
  map: MapData,
  dt: number,
): void {
  if (!p.alive) return;

  for (let i = 0; i < 4; i++) if (p.cd[i] > 0) p.cd[i]--;
  if (p.atkCd > 0) p.atkCd--;
  if (p.shieldTicks > 0) {
    p.shieldTicks--;
    if (p.shieldTicks === 0) p.shield = 0;
  }

  const stealthed = p.stealthTicks > 0;
  if (p.stealthTicks > 0) p.stealthTicks--;
  const stunned = p.stunTicks > 0;
  if (p.stunTicks > 0) p.stunTicks--;
  const rooted = p.rootTicks > 0;
  if (p.rootTicks > 0) p.rootTicks--;
  if (p.domeTicks > 0) p.domeTicks--;
  if (p.stackTicks > 0) {
    p.stackTicks--;
    if (p.stackTicks === 0) p.stacks = 0;
  }
  if (p.swapTicks > 0) {
    p.swapTicks--;
    if (p.swapTicks === 0 && p.swapKit) {
      p.kit = p.swapKit;
      p.cd = [p.swapCd[0], p.swapCd[1], p.swapCd[2], p.swapCd[3]];

      const kit = KITS[p.kit];
      if (kit) {
        p.maxHp = kit.hp;
        if (p.hp > p.maxHp) p.hp = p.maxHp;
        if (kit.passive.kind !== 'stack_basic') {
          p.stacks = 0;
          p.stackTicks = 0;
        }
      }

      p.swapKit = '';
      p.swapCd = [0, 0, 0, 0];
    }
  }

  const held = rooted || stunned;
  let mx = held ? 0 : input.moveX;
  let mz = held ? 0 : input.moveZ;
  const len = Math.hypot(mx, mz);
  if (len > 1) {
    mx /= len;
    mz /= len;
  }

  const speed = PLAYER_SPEED * (stealthed ? 1.2 : 1);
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

  // Facing follows movement only outside combat actions; while attack is held,
  // keep the last attack facing instead of snapping back every tick.
  if (len > 0 && !input.attack && !input.cast) p.yaw = Math.atan2(mx, mz);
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
  stepPlayer(p, input, map, TICK_DT);
  if (!dropKit || !wasSwapping || p.swapTicks !== 0 || p.kit === prevKit) return;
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
      p.hp = Math.min(p.maxHp, p.hp + 300);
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
  stepStatuses(state);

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
