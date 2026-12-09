import {
  KITS,
  TICK_RATE,
  segmentBlocked,
  zoneForTick,
  type AbilityRole,
  type CastInput,
  type MapData,
  type MatchState,
  type PlayerInput,
  type PlayerState,
  type Slot,
} from '@is/sim';

export interface BotBrain {
  id: string;
  reactionTicks: number;
  errorRad: number;
  aggression: number;
  targetId: string | null;
  seenTick: number;
}

const TIERS = [
  { reactionMs: 450, errorDeg: 6, aggression: 0.3 },
  { reactionMs: 350, errorDeg: 3.5, aggression: 0.55 },
  { reactionMs: 250, errorDeg: 1.8, aggression: 0.8 },
];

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
  };
}

function chooseCast(
  bot: PlayerState,
  dist: number,
  px: number,
  pz: number,
): CastInput | undefined {
  const kit = KITS[bot.kit];
  if (!kit) return undefined;

  const hpFrac = bot.hp / bot.maxHp;
  const order: AbilityRole[] = ['defense', 'cc', 'burst', 'poke', 'mobility'];

  for (const role of order) {
    for (let slot = 0; slot < 4; slot++) {
      const ab = kit.abilities[slot];
      if (ab.role !== role) continue;
      if (bot.cd[slot] > 0) continue;
      if (ab.cast !== 'self' && dist > ab.range) continue;
      if (role === 'defense' && hpFrac > 0.45) continue;
      if (role === 'mobility' && hpFrac > 0.5 && dist < 8) continue;
      return { slot: slot as Slot, x: px, z: pz };
    }
  }
  return undefined;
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

  const kit = KITS[bot.kit];
  const preferred =
    kit?.archetype === 'assassin' ? 3 : kit?.archetype === 'tank' ? 4 : 10;

  let mx = 0;
  let mz = 0;

  if (target) {
    const dx = target.x - bot.x;
    const dz = target.z - bot.z;
    const d = Math.max(0.001, Math.hypot(dx, dz));
    const ux = dx / d;
    const uz = dz / d;

    if (d > preferred + 2) {
      mx = ux;
      mz = uz;
    } else if (d < preferred - 1) {
      mx = -ux;
      mz = -uz;
    } else {
      mx = -uz;
      mz = ux;
    }
  } else {
    // No visible target: converge on the shrine so the map does not go quiet.
    const d = Math.hypot(bot.x, bot.z);
    if (d > 20) {
      mx = -bot.x / d;
      mz = -bot.z / d;
    }
  }

  const zone = zoneForTick(state.tick);
  const distCenter = Math.hypot(bot.x, bot.z);
  if (distCenter > zone.radius - 4 && distCenter > 0.001) {
    mx = -bot.x / distCenter;
    mz = -bot.z / distCenter;
  }

  let cast: CastInput | undefined;
  if (target) {
    const reacted = state.tick - brain.seenTick >= brain.reactionTicks;
    const far = bestDist > 14;
    if (reacted && !far) {
      const err = (Math.random() * 2 - 1) * brain.errorRad;
      const ang = Math.atan2(target.z - bot.z, target.x - bot.x) + err;
      const px = bot.x + Math.cos(ang) * bestDist;
      const pz = bot.z + Math.sin(ang) * bestDist;
      cast = chooseCast(bot, bestDist, px, pz);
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
