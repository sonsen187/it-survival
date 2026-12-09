import {
  KITS,
  PLAYER_RADIUS,
  TICK_RATE,
  pointInAnyBox,
  segmentBlocked,
  zoneForTick,
  type AbilityDef,
  type AbilityRole,
  type CastInput,
  type MapData,
  type MatchState,
  type PlayerInput,
  type PlayerState,
  type Slot,
  type Vec2,
} from '@is/sim';
import { findNavPath, navCellIndex } from './nav';

export interface BotBrain {
  id: string;
  reactionTicks: number;
  errorRad: number;
  aggression: number;
  targetId: string | null;
  seenTick: number;
  /** Smoothed world-space waypoints for the current destination. */
  path: Vec2[];
  /** Destination the cached path was computed for. */
  pathGoal: Vec2 | null;
  /** `navCellIndex` of `pathGoal`; -1 before the first search. */
  pathGoalKey: number;
  /** Next waypoint index in `path`. */
  pathIndex: number;
  /** Tick before which the cached path must not be rebuilt. */
  nextPathTick: number;
  /** Tick of the last A* search, used to debounce goal-cell changes. */
  lastPathTick: number;
  /** Preferred strafe side; flipped only when a wall blocks it. */
  strafeDir: 1 | -1;
  /** Low-HP retreat latch (enter 0.35, exit 0.45). */
  retreating: boolean;
}

const TIERS = [
  { reactionMs: 450, errorDeg: 6, aggression: 0.3 },
  { reactionMs: 350, errorDeg: 3.5, aggression: 0.55 },
  { reactionMs: 250, errorDeg: 1.8, aggression: 0.8 },
];

/** Rebuild at most this often, plus early when the destination cell changes. */
const REPATH_TICKS = 15;
/** Never run A* more often than this even while the goal crosses cells. */
const REPATH_MIN_TICKS = 3;
const RETREAT_ENTER = 0.35;
const RETREAT_EXIT = 0.45;
const RETREAT_RANGE = 14;
/** Keep backing off past the engage radius so the bot does not flip-flop. */
const RETREAT_EXIT_RANGE = RETREAT_RANGE + 2;
const WAYPOINT_ARRIVE = 0.8;

/** 3 easy / 5 medium / 3 hard for an 11-bot match. */
export function makeBrain(id: string, index: number): BotBrain {
  const tier = index < 3 ? 0 : index < 8 ? 1 : 2;
  const t = TIERS[tier];
  return {
    id,
    reactionTicks: Math.round((t.reactionMs / 1000) * TICK_RATE),
    errorRad: (t.errorDeg * Math.PI) / 180,
    aggression: t.aggression,
    targetId: null,
    seenTick: 0,
    path: [],
    pathGoal: null,
    pathGoalKey: -1,
    pathIndex: 0,
    nextPathTick: 0,
    lastPathTick: -REPATH_MIN_TICKS,
    strafeDir: 1,
    retreating: false,
  };
}

/** Where to put a projectile/AoE to hit the target's current velocity. */
function leadAim(target: PlayerState, dist: number, ab: AbilityDef): Vec2 {
  const effect = ab.effect;
  if (effect.kind === 'projectile') {
    const travel = dist / Math.max(0.001, effect.speed);
    return { x: target.x + target.vx * travel, z: target.z + target.vz * travel };
  }
  if (effect.kind === 'aoe' && effect.delay > 0) {
    const travel = effect.delay + 0.2;
    return { x: target.x + target.vx * travel, z: target.z + target.vz * travel };
  }
  return { x: target.x, z: target.z };
}

/** Dash direction while escaping: away from the current target. */
function retreatAim(bot: PlayerState, target: PlayerState, dist: number): Vec2 {
  const dx = bot.x - target.x;
  const dz = bot.z - target.z;
  const d = Math.max(1e-3, Math.hypot(dx, dz));
  const step = Math.max(2, dist);
  return { x: bot.x + (dx / d) * step, z: bot.z + (dz / d) * step };
}

function applyAimError(bot: PlayerState, point: Vec2, errorRad: number): Vec2 {
  const dx = point.x - bot.x;
  const dz = point.z - bot.z;
  const d = Math.hypot(dx, dz);
  if (d < 1e-6) return point;
  const ang = Math.atan2(dz, dx) + (Math.random() * 2 - 1) * errorRad;
  return { x: bot.x + Math.cos(ang) * d, z: bot.z + Math.sin(ang) * d };
}

function chooseCast(
  bot: PlayerState,
  brain: BotBrain,
  target: PlayerState,
  dist: number,
  retreating: boolean,
): CastInput | undefined {
  const kit = KITS[bot.kit];
  if (!kit) return undefined;

  const hpFrac = bot.hp / bot.maxHp;
  const order: AbilityRole[] = retreating
    ? ['defense', 'mobility', 'cc', 'burst', 'poke']
    : ['defense', 'cc', 'burst', 'poke', 'mobility'];

  for (const role of order) {
    const slots: Slot[] = [0, 1, 2, 3];
    if (retreating && role === 'mobility') {
      // Escape order: self-cast stealth before the dash.
      slots.sort(
        (a, b) =>
          Number(kit.abilities[b].cast === 'self') -
          Number(kit.abilities[a].cast === 'self'),
      );
    }

    for (const slot of slots) {
      const ab = kit.abilities[slot];
      if (ab.role !== role) continue;
      if (bot.cd[slot] > 0) continue;
      if (ab.cast !== 'self' && dist > ab.range) continue;
      if (role === 'defense' && hpFrac > 0.45) continue;
      if (role === 'mobility' && !retreating && hpFrac > 0.5 && dist < 8) continue;

      const aim =
        retreating && ab.effect.kind === 'dash'
          ? retreatAim(bot, target, dist)
          : leadAim(target, dist, ab);
      const point = applyAimError(bot, aim, brain.errorRad);
      return { slot, x: point.x, z: point.z };
    }
  }

  return undefined;
}

/**
 * Rebuild the cached path when it is stale, the goal moved to a new nav cell,
 * or the periodic refresh is due. The debounce keeps a target jittering on a
 * cell boundary from triggering A* every tick.
 */
function updatePath(
  brain: BotBrain,
  map: MapData,
  bot: PlayerState,
  tick: number,
  gx: number,
  gz: number,
): boolean {
  const key = navCellIndex(map, gx, gz);
  const goalChanged = key !== brain.pathGoalKey;
  const due = tick >= brain.nextPathTick;
  const debounced = tick - brain.lastPathTick < REPATH_MIN_TICKS;
  if (!due && !(goalChanged && !debounced)) return brain.path.length > 0;

  const found = findNavPath(map, bot.x, bot.z, gx, gz);
  brain.path = found ?? [];
  brain.pathGoal = { x: gx, z: gz };
  brain.pathGoalKey = key;
  brain.pathIndex = 0;
  brain.lastPathTick = tick;
  brain.nextPathTick = tick + REPATH_TICKS;
  return brain.path.length > 0;
}

/** Unit vector toward the next cached waypoint, or null when exhausted. */
function followPath(bot: PlayerState, brain: BotBrain): Vec2 | null {
  if (brain.path.length === 0) return null;

  let i = brain.pathIndex;
  while (
    i < brain.path.length &&
    Math.hypot(brain.path[i].x - bot.x, brain.path[i].z - bot.z) <= WAYPOINT_ARRIVE
  ) {
    i++;
  }
  brain.pathIndex = i;
  if (i >= brain.path.length) return null;

  const dx = brain.path[i].x - bot.x;
  const dz = brain.path[i].z - bot.z;
  const d = Math.hypot(dx, dz);
  if (d < 1e-6) return null;
  return { x: dx / d, z: dz / d };
}

function unitToward(bot: PlayerState, x: number, z: number): Vec2 | null {
  const dx = x - bot.x;
  const dz = z - bot.z;
  const d = Math.hypot(dx, dz);
  if (d < 1e-4) return null;
  return { x: dx / d, z: dz / d };
}

/** Retreat point away from the target, kept inside the map and zone. */
function retreatGoal(
  bot: PlayerState,
  target: PlayerState,
  map: MapData,
  zoneRadius: number,
): Vec2 {
  const dx = bot.x - target.x;
  const dz = bot.z - target.z;
  const d = Math.max(1e-3, Math.hypot(dx, dz));
  const limit = map.size / 2 - 2;

  let x = Math.min(limit, Math.max(-limit, bot.x + (dx / d) * 12));
  let z = Math.min(limit, Math.max(-limit, bot.z + (dz / d) * 12));

  if (zoneRadius < map.size / 2) {
    const maxR = Math.max(1, zoneRadius - 6);
    const r = Math.hypot(x, z);
    if (r > maxR) {
      const scale = maxR / r;
      x *= scale;
      z *= scale;
    }
  }

  return { x, z };
}

export function botInput(
  state: MatchState,
  brain: BotBrain,
  map: MapData,
  nextSeq: () => number,
): PlayerInput {
  const seq = nextSeq();
  const bot = state.players.find((p) => p.id === brain.id);
  if (!bot || !bot.alive) return { seq, moveX: 0, moveZ: 0, aimX: 0, aimZ: 1 };

  let target: PlayerState | null = null;
  let bestDist = Infinity;
  for (const p of state.players) {
    if (p.id === bot.id || !p.alive || p.stealthTicks > 0) continue;
    const d = Math.hypot(p.x - bot.x, p.z - bot.z);
    if (d > 55 || d >= bestDist) continue;
    if (segmentBlocked(bot.x, bot.z, p.x, p.z, map)) continue;
    bestDist = d;
    target = p;
  }

  if (target) {
    if (brain.targetId !== target.id) {
      brain.targetId = target.id;
      brain.seenTick = state.tick;
    }
  } else {
    brain.targetId = null;
  }

  const hpFrac = bot.hp / bot.maxHp;
  if (hpFrac < RETREAT_ENTER) brain.retreating = true;
  else if (hpFrac > RETREAT_EXIT) brain.retreating = false;
  const retreating =
    brain.retreating && target !== null && bestDist <= RETREAT_EXIT_RANGE;

  const kit = KITS[bot.kit];
  const preferred =
    kit?.archetype === 'assassin' ? 3 : kit?.archetype === 'tank' ? 4 : 10;

  const zone = zoneForTick(state.tick);
  const distCenter = Math.hypot(bot.x, bot.z);
  const outsideZone = distCenter > zone.radius - 4 && distCenter > 0.001;

  let mx = 0;
  let mz = 0;
  let navGoal: Vec2 | null = null;
  let usePath = false;

  if (outsideZone) {
    // The shrinking zone always overrides whatever chase/retreat wanted.
    navGoal = { x: 0, z: 0 };
    usePath = true;
  } else if (target) {
    const dx = target.x - bot.x;
    const dz = target.z - bot.z;
    const inv = 1 / Math.max(0.001, bestDist);
    const ux = dx * inv;
    const uz = dz * inv;
    const blocked = segmentBlocked(bot.x, bot.z, target.x, target.z, map);

    if (retreating) {
      navGoal = retreatGoal(bot, target, map, zone.radius);
      usePath = segmentBlocked(bot.x, bot.z, navGoal.x, navGoal.z, map);
    } else if (bestDist > preferred + 2 || blocked) {
      navGoal = { x: target.x, z: target.z };
      usePath = bestDist > 10 || blocked;
    } else if (bestDist < preferred - 1) {
      mx = -ux;
      mz = -uz;
    } else {
      // In band: orbit. Only flip when a wall blocks this side and the
      // other side is clear, so corridors cannot cause per-tick jitter.
      let dir = brain.strafeDir;
      let sx = -uz * dir;
      let sz = ux * dir;
      if (pointInAnyBox(bot.x + sx * 2.2, bot.z + sz * 2.2, map, PLAYER_RADIUS + 0.2)) {
        const alt: 1 | -1 = dir === 1 ? -1 : 1;
        const ax = -uz * alt;
        const az = ux * alt;
        if (!pointInAnyBox(bot.x + ax * 2.2, bot.z + az * 2.2, map, PLAYER_RADIUS + 0.2)) {
          brain.strafeDir = alt;
          dir = alt;
          sx = ax;
          sz = az;
        }
      }
      mx = sx;
      mz = sz;
    }
  } else if (distCenter > 20) {
    // No visible target: converge on the shrine.
    navGoal = { x: 0, z: 0 };
    usePath = distCenter > 26 || segmentBlocked(bot.x, bot.z, 0, 0, map);
  }

  if (navGoal) {
    let dir: Vec2 | null = null;
    if (usePath && updatePath(brain, map, bot, state.tick, navGoal.x, navGoal.z)) {
      dir = followPath(bot, brain);
    }
    if (!dir) dir = unitToward(bot, navGoal.x, navGoal.z);
    if (dir) {
      mx = dir.x;
      mz = dir.z;
    }
  }

  let cast: CastInput | undefined;
  if (target) {
    const reacted = state.tick - brain.seenTick >= brain.reactionTicks;
    const far = bestDist > 14;
    if (reacted && !far) {
      cast = chooseCast(bot, brain, target, bestDist, retreating);
    }
  }

  const inBasicRange = !!target && !!kit && bestDist <= kit.basic.range;

  return {
    seq,
    moveX: mx,
    moveZ: mz,
    aimX: target ? target.x - bot.x : 0,
    aimZ: target ? target.z - bot.z : 1,
    cast,
    attack: inBasicRange,
  };
}
