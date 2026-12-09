import { TICK_RATE } from './constants';

export interface ZoneState {
  radius: number;
  damage: number;
  /** Seconds until the next shrink, null after the final phase. */
  nextAt: number | null;
}

interface Phase {
  at: number;
  radius: number;
  damage: number;
}

const PHASES: Phase[] = [
  { at: 0, radius: 125, damage: 0 },
  { at: 45, radius: 100, damage: 3 },
  { at: 150, radius: 55, damage: 6 },
  { at: 240, radius: 28, damage: 12 },
  { at: 330, radius: 12, damage: 25 },
  { at: 360, radius: 0, damage: 50 },
];

export function zoneForTick(tick: number): ZoneState {
  const sec = tick / TICK_RATE;
  let idx = 0;
  for (let i = 0; i < PHASES.length; i++) {
    if (sec >= PHASES[i].at) idx = i;
  }
  const phase = PHASES[idx];
  const next = PHASES[idx + 1];
  return {
    radius: phase.radius,
    damage: phase.damage,
    nextAt: next ? Math.max(0, next.at - sec) : null,
  };
}
