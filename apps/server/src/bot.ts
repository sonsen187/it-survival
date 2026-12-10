import {
  KITS,
  PLAYER_RADIUS,
  TICK_RATE,
  pointInAnyBox,
  segmentBlocked,
  zoneForTick,
  type AbilityDef,
  type AbilityTag,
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
  targetId: string | null;
  seenTick: number;
  /** Smoothed world-space waypoints for the current destination. */
  path: Vec2[];
  /** `navCellIndex` of the current path goal; -1 before the first search. */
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
  { reactionMs: 450, errorDeg: 6 },
  { reactionMs: 350, errorDeg: 3.5 },
  { reactionMs: 250, errorDeg: 1.8 },
];

/** Comfortable range each kit wants to hold while its skills are available. */
const SPACING: Record<string, number> = {
  thai_hu_kiem_tong: 6.5,
  ham_son_chuy_mon: 1.2,
  xich_diem_long_bang: 1.6,
};

const VISION_RANGE = 55;
const RETREAT_ENTER = 0.35;
const RETREAT_EXIT = 0.45;
const RETREAT_RANGE = 16;
const RETREAT_DISTANCE = 12;
const ZONE_MARGIN = 4;

/** Rebuild at most this often, plus early when the destination cell changes. */
const REPATH_TICKS = 15;
/** Never run A* more often than this even while the goal crosses cells. */
const REPATH_MIN_TICKS = 3;
const WAYPOINT_ARRIVE = 0.8;

/** Cycle difficulty so every match mixes easy, medium and hard bots. */
export function makeBrain(id: string, index: number): BotBrain {
  const t = TIERS[index % TIERS.length];
  return {
    id,
    reactionTicks: Math.round((t.reactionMs / 1000) * TICK_RATE),
    errorRad: (t.errorDeg * Math.PI) / 180,
    targetId: null,
    seenTick: 0,
    path: [],
    pathGoalKey: -1,
    pathIndex: 0,
    nextPathTick: 0,
    lastPathTick: -REPATH_MIN_TICKS,
    strafeDir: 1,
    retreating: false,
  };
}

/** Where to put a projectile/AoE so it reaches the target's future position. */
function leadAim(target: PlayerState, dist: number, ab: AbilityDef): Vec2 {
  let at = 0;
  let speed = 0;
  for (const hit of ab.hits) {
    if (hit.damage > 0 || hit.field) {
      at = hit.at;
      speed = hit.speed ?? 0;
      break;
    }
  }
  const travel = ab.timeline.windup + at + (speed > 0 ? dist / speed : 0);
  return { x: target.x + target.vx * travel, z: target.z + target.vz * travel };
}

/** Dash/leap direction while escaping: away from the current target. */
function retreatAim(bot: PlayerState, target: PlayerState, range: number): Vec2 {
  const dx = bot.x - target.x;
  const dz = bot.z - target.z;
  const d = Math.max(1e-3, Math.hypot(dx, dz));
  const step = Math.max(2, range);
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

function clampAim(bot: PlayerState, point: Vec2, range: number): Vec2 {
  if (range <= 0) return point;
  const dx = point.x - bot.x;
  const dz = point.z - bot.z;
  const d = Math.hypot(dx, dz);
  if (d <= range || d < 1e-6) return point;
  return { x: bot.x + (dx / d) * range, z: bot.z + (dz / d) * range };
}

function tagOrder(bot: PlayerState, retreating: boolean): AbilityTag[] {
  if (retreating) return ['defense', 'sustain', 'mobility', 'cc', 'burst', 'poke'];
  if (bot.hp / bot.maxHp < 0.5) return ['defense', 'sustain', 'cc', 'burst', 'mobility', 'poke'];
  return ['cc', 'burst', 'poke', 'mobility', 'defense', 'sustain'];
}

function chooseCast(
  bot: PlayerState,
  brain: BotBrain,
  target: PlayerState,
  dist: number,
  retreating: boolean,
  map: MapData,
): CastInput | undefined {
  const kit = KITS[bot.kit];
  if (!kit) return undefined;
  if (bot.cast || bot.gcdTicks > 0 || bot.stunTicks > 0 || bot.swapTicks > 0) return undefined;

  const hpFrac = bot.hp / bot.maxHp;
  const spacing = SPACING[kit.id] ?? 4;
  const blocked = segmentBlocked(bot.x, bot.z, target.x, target.z, map);
  const meleePurse = kit.basic.range <= 2;
  const fleeingAway =
    target.vx * (target.x - bot.x) + target.vz * (target.z - bot.z) > 2 * Math.max(1, dist);

  for (const tag of tagOrder(bot, retreating)) {
    for (let i = 0; i < kit.abilities.length; i++) {
      const ab = kit.abilities[i];
      if (!ab.tags.includes(tag)) continue;
      if (bot.cd[i] > 0) continue;
      if (tag === 'defense' && hpFrac > 0.55) continue;
      if (tag === 'defense' && (bot.shieldTicks > 0 || bot.drTicks > 0 || bot.evadeTicks > 0)) {
        continue;
      }
      if (tag === 'sustain' && hpFrac > 0.9) continue;

      const travel = ab.move?.travel;
      if (!retreating && meleePurse && fleeingAway && dist > 2.5 && !ab.free && !travel && ab.timeline.windup >= 0.3) continue;
      const lead = leadAim(target, dist, ab);
      const leadDist = Math.hypot(lead.x - bot.x, lead.z - bot.z);
      if (!retreating && travel) {
        // A gap closer only connects when the target's predicted position is
        // inside its travel distance; leaping from max range always whiffs.
        if (dist < spacing + 2 || leadDist > travel.distance) continue;
      }

      if (ab.cast === 'target') {
        if (dist > ab.range || blocked) continue;
        // A single-target hit lands at the target's current position; only
        // spend it when the target cannot walk out of the hit radius.
        const wind = ab.timeline.windup + (ab.hits[0]?.at ?? 0);
        const closing =
          target.vx * (bot.x - target.x) + target.vz * (bot.z - target.z) > 0;
        if (!closing && dist > 2.5 && Math.hypot(target.vx, target.vz) * wind > 1) {
          continue;
        }
        return { slot: i as Slot, x: target.x, z: target.z, targetId: target.id };
      }

      if (ab.cast === 'self') {
        const reach = ab.hits.reduce(
          (max, hit) => (hit.damage > 0 ? Math.max(max, hit.radius ?? 0) : max),
          0,
        );
        if (reach > 0 && dist > reach + PLAYER_RADIUS) continue;
      }

      if (ab.cast === 'point' || ab.cast === 'direction') {
        if (dist > ab.range) continue;
        if (blocked && !(retreating && travel)) continue;
      }

      let aim: Vec2;
      if (retreating && travel) {
        aim = retreatAim(bot, target, ab.range);
      } else {
        aim = clampAim(bot, lead, ab.range);
        if (ab.cast === 'point' && !travel) {
          const reach =
            ab.hits.reduce((max, hit) => Math.max(max, hit.radius ?? 0), 0) + PLAYER_RADIUS;
          if (Math.hypot(aim.x - lead.x, aim.z - lead.z) > reach) continue;
        }
      }
      aim = applyAimError(bot, aim, brain.errorRad);
      return {
        slot: i as Slot,
        x: aim.x,
        z: aim.z,
        targetId: ab.cast === 'point' ? target.id : undefined,
      };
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

  let x = Math.min(limit, Math.max(-limit, bot.x + (dx / d) * RETREAT_DISTANCE));
  let z = Math.min(limit, Math.max(-limit, bot.z + (dz / d) * RETREAT_DISTANCE));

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

/** Nearest visible enemy, keeping the current target while it stays in sight. */
function pickTarget(
  state: MatchState,
  brain: BotBrain,
  bot: PlayerState,
  map: MapData,
): PlayerState | null {
  const current = brain.targetId
    ? state.players.find((p) => p.id === brain.targetId && p.alive)
    : undefined;
  if (current) {
    const d = Math.hypot(current.x - bot.x, current.z - bot.z);
    if (d <= VISION_RANGE + 5 && !segmentBlocked(bot.x, bot.z, current.x, current.z, map)) {
      return current;
    }
  }

  let best: PlayerState | null = null;
  let bestDist = VISION_RANGE;
  for (const p of state.players) {
    if (p.id === bot.id || !p.alive) continue;
    const d = Math.hypot(p.x - bot.x, p.z - bot.z);
    if (d > bestDist) continue;
    if (segmentBlocked(bot.x, bot.z, p.x, p.z, map)) continue;
    best = p;
    bestDist = d;
  }

  if (best) {
    if (best.id !== brain.targetId) {
      brain.targetId = best.id;
      brain.seenTick = state.tick;
    }
  } else {
    brain.targetId = null;
  }
  return best;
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

  const target = pickTarget(state, brain, bot, map);
  const hpFrac = bot.hp / bot.maxHp;
  const targetHpFrac = target ? target.hp / target.maxHp : 1;
  if (hpFrac < RETREAT_ENTER && targetHpFrac > hpFrac + 0.05) brain.retreating = true;
  else if (hpFrac > RETREAT_EXIT || targetHpFrac <= hpFrac + 0.05) brain.retreating = false;

  const kit = KITS[bot.kit];
  const targetDist = target ? Math.hypot(target.x - bot.x, target.z - bot.z) : Infinity;
  const retreating =
    brain.retreating && target !== null && targetDist <= RETREAT_RANGE;

  const zone = zoneForTick(state.tick);
  const centerDist = Math.hypot(bot.x, bot.z);
  const outsideZone = centerDist > zone.radius - ZONE_MARGIN && centerDist > 0.001;

  let mx = 0;
  let mz = 0;
  let navGoal: Vec2 | null = null;
  let usePath = false;

  if (outsideZone) {
    // The shrinking zone always overrides whatever chase/retreat wanted.
    navGoal = { x: 0, z: 0 };
    usePath = segmentBlocked(bot.x, bot.z, 0, 0, map);
  } else if (target) {
    const dx = target.x - bot.x;
    const dz = target.z - bot.z;
    const inv = 1 / Math.max(0.001, targetDist);
    const ux = dx * inv;
    const uz = dz * inv;
    const blocked = segmentBlocked(bot.x, bot.z, target.x, target.z, map);
    const spacing = kit ? (SPACING[kit.id] ?? 4) : 4;
    const offenseReady =
      !!kit &&
      kit.abilities.some(
        (ab, i) => bot.cd[i] === 0 && ab.hits.some((hit) => hit.damage > 0 || hit.field),
      );
    const desired = !offenseReady && kit ? Math.min(spacing, kit.basic.range * 0.8) : spacing;

    if (retreating) {
      navGoal = retreatGoal(bot, target, map, zone.radius);
      usePath = segmentBlocked(bot.x, bot.z, navGoal.x, navGoal.z, map);
    } else if (targetDist > desired + 0.4) {
      navGoal = { x: target.x, z: target.z };
      usePath = blocked;
    } else if (targetDist < desired - 0.6) {
      const bx = bot.x - ux * 2;
      const bz = bot.z - uz * 2;
      if (!pointInAnyBox(bx, bz, map, PLAYER_RADIUS + 0.2)) {
        mx = -ux;
        mz = -uz;
      }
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
  } else if (centerDist > 20) {
    // No visible target: converge on the shrine.
    navGoal = { x: 0, z: 0 };
    usePath = segmentBlocked(bot.x, bot.z, 0, 0, map);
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
  if (target && state.tick - brain.seenTick >= brain.reactionTicks) {
    cast = chooseCast(bot, brain, target, targetDist, retreating, map);
  }

  const canBasic =
    !!target &&
    !!kit &&
    !cast &&
    bot.cast === null &&
    bot.gcdTicks === 0 &&
    bot.atkCd === 0 &&
    bot.stunTicks === 0 &&
    bot.swapTicks === 0 &&
    targetDist <= kit.basic.range + PLAYER_RADIUS;

  return {
    seq,
    moveX: mx,
    moveZ: mz,
    aimX: target ? target.x - bot.x : 0,
    aimZ: target ? target.z - bot.z : 1,
    cast,
    attack: canBasic,
    targetId: canBasic ? target.id : undefined,
  };
}
