export const TICK_RATE = 30;
export const TICK_DT = 1 / TICK_RATE;
export const SNAPSHOT_RATE = 20;

export const PLAYER_SPEED = 5;
export const PLAYER_ACCEL = 60;
export const PLAYER_RADIUS = 0.4;
export const PLAYER_SEPARATION = 1.6;
export const PLAYER_MAX_HP = 1000;
export const PLAYER_ATK = 100;

/** Global cooldown shared by every offensive cast, seconds. */
export const GCD = 0.3;
/** Repeated crowd control inside this window is halved each time, seconds. */
export const CC_WINDOW = 6;
/** A controlled target is never locked for less than this, seconds. */
export const CC_FLOOR = 0.15;
/** Wounded targets receive this fraction of all healing. */
export const WOUNDED_HEAL_MUL = 0.5;
/** Hits below this amount skip the floating number. */
export const HIT_NUMBER_MIN = 5;
