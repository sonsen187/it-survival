import { PLAYER_RADIUS } from './constants';
import type { BoxCollider, MapData } from './types';

export function pushOut(p: { x: number; z: number }, b: BoxCollider, r = PLAYER_RADIUS): void {
  const cx = Math.max(b.x - b.hw, Math.min(p.x, b.x + b.hw));
  const cz = Math.max(b.z - b.hd, Math.min(p.z, b.z + b.hd));
  const dx = p.x - cx;
  const dz = p.z - cz;
  const d2 = dx * dx + dz * dz;
  if (d2 > r * r) return;

  if (d2 > 1e-9) {
    const d = Math.sqrt(d2);
    const push = (r - d) / d;
    p.x += dx * push;
    p.z += dz * push;
    return;
  }

  // Center inside the box: eject along the axis with the least penetration.
  const left = p.x - (b.x - b.hw);
  const right = b.x + b.hw - p.x;
  const top = p.z - (b.z - b.hd);
  const bottom = b.z + b.hd - p.z;
  const m = Math.min(left, right, top, bottom);
  if (m === left) p.x = b.x - b.hw - r;
  else if (m === right) p.x = b.x + b.hw + r;
  else if (m === top) p.z = b.z - b.hd - r;
  else p.z = b.z + b.hd + r;
}

export function moveAndCollide(
  p: { x: number; z: number },
  dx: number,
  dz: number,
  map: MapData,
): void {
  p.x += dx;
  p.z += dz;

  for (const b of map.boxes) pushOut(p, b);

  const lim = map.size / 2 - PLAYER_RADIUS;
  if (p.x < -lim) p.x = -lim;
  if (p.x > lim) p.x = lim;
  if (p.z < -lim) p.z = -lim;
  if (p.z > lim) p.z = lim;
}

export function pointInAnyBox(x: number, z: number, map: MapData, pad = 0): boolean {
  for (const b of map.boxes) {
    if (
      x > b.x - b.hw - pad &&
      x < b.x + b.hw + pad &&
      z > b.z - b.hd - pad &&
      z < b.z + b.hd + pad
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Earliest entry t in [0, 1] where the segment enters the box, or null when it
 * never does. A segment starting inside the box returns 0.
 */
export function segmentBoxT(
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  b: BoxCollider,
): number | null {
  const dx = x2 - x1;
  const dz = z2 - z1;
  let tmin = 0;
  let tmax = 1;

  const axes = [
    [x1, dx, b.x - b.hw, b.x + b.hw],
    [z1, dz, b.z - b.hd, b.z + b.hd],
  ] as const;

  for (const [p, d, min, max] of axes) {
    if (Math.abs(d) < 1e-9) {
      if (p < min || p > max) return null;
      continue;
    }
    let t1 = (min - p) / d;
    let t2 = (max - p) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  return tmin;
}

/** Earliest box entry t along the segment, or null when no box is entered. */
export function segmentBlockedT(
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  map: MapData,
): number | null {
  let best: number | null = null;
  for (const b of map.boxes) {
    const t = segmentBoxT(x1, z1, x2, z2, b);
    if (t !== null && (best === null || t < best)) best = t;
  }
  return best;
}

/** Line-of-sight test used by bots. */
export function segmentBlocked(
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  map: MapData,
): boolean {
  return segmentBlockedT(x1, z1, x2, z2, map) !== null;
}

/**
 * Earliest entry t in [0, 1] where the segment enters the circle, or null.
 * A segment starting inside the circle returns 0.
 */
export function segmentCircleT(
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  cx: number,
  cz: number,
  r: number,
): number | null {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const fx = x1 - cx;
  const fz = z1 - cz;
  const c = fx * fx + fz * fz - r * r;
  if (c <= 0) return 0;

  const a = dx * dx + dz * dz;
  if (a < 1e-12) return null;

  const b = 2 * (fx * dx + fz * dz);
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;

  const t = (-b - Math.sqrt(disc)) / (2 * a);
  if (t < 0 || t > 1) return null;
  return t;
}
