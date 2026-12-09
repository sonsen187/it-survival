import {
  PLAYER_RADIUS,
  pointInAnyBox,
  segmentBlocked,
  type MapData,
  type Vec2,
} from '@is/sim';

/** Grid cell edge length in meters. */
export const NAV_CELL = 2;

/** Inflate walls so a grid cell center keeps the player's body clear. */
const NAV_PAD = PLAYER_RADIUS + 0.25;

const SQRT2 = Math.SQRT2;
const INF = Infinity;

const DIRS_X = [1, -1, 0, 0, 1, 1, -1, -1];
const DIRS_Z = [0, 0, 1, -1, 1, -1, 1, -1];

interface NavGrid {
  nx: number;
  nz: number;
  cell: number;
  minX: number;
  minZ: number;
  walkable: Uint8Array;
  /** 1 when the grid corner at (ix, iz) is too close to a wall. */
  corner: Uint8Array;
  g: Float64Array;
  from: Int32Array;
  closed: Uint8Array;
  heap: number[];
  heapF: number[];
}

/** Built lazily per map object; the server uses one ARENA for every match. */
const GRIDS = new WeakMap<MapData, NavGrid>();

function buildGrid(map: MapData): NavGrid {
  const cell = NAV_CELL;
  const nx = Math.max(1, Math.ceil(map.size / cell));
  const nz = nx;
  const minX = -map.size / 2;
  const minZ = -map.size / 2;
  const half = map.size / 2 - PLAYER_RADIUS;
  const count = nx * nz;
  const walkable = new Uint8Array(count);
  const corner = new Uint8Array(count);

  for (let iz = 0; iz < nz; iz++) {
    const z = minZ + (iz + 0.5) * cell;
    for (let ix = 0; ix < nx; ix++) {
      const x = minX + (ix + 0.5) * cell;
      const insideMap = Math.abs(x) <= half && Math.abs(z) <= half;
      walkable[ix + iz * nx] =
        insideMap && !pointInAnyBox(x, z, map, NAV_PAD) ? 1 : 0;
    }
  }

  for (let iz = 0; iz < nz; iz++) {
    const z = minZ + iz * cell;
    for (let ix = 0; ix < nx; ix++) {
      const x = minX + ix * cell;
      corner[ix + iz * nx] = pointInAnyBox(x, z, map, NAV_PAD) ? 1 : 0;
    }
  }

  return {
    nx,
    nz,
    cell,
    minX,
    minZ,
    walkable,
    corner,
    g: new Float64Array(count),
    from: new Int32Array(count),
    closed: new Uint8Array(count),
    heap: [],
    heapF: [],
  };
}

function getGrid(map: MapData): NavGrid {
  let grid = GRIDS.get(map);
  if (!grid) {
    grid = buildGrid(map);
    GRIDS.set(map, grid);
  }
  return grid;
}

function cellIndex(grid: NavGrid, x: number, z: number): number {
  const ix = Math.min(
    grid.nx - 1,
    Math.max(0, Math.floor((x - grid.minX) / grid.cell)),
  );
  const iz = Math.min(
    grid.nz - 1,
    Math.max(0, Math.floor((z - grid.minZ) / grid.cell)),
  );
  return ix + iz * grid.nx;
}

/** Cache key for a world position's grid cell. */
export function navCellIndex(map: MapData, x: number, z: number): number {
  return cellIndex(getGrid(map), x, z);
}

function cellCenterX(grid: NavGrid, index: number): number {
  return grid.minX + ((index % grid.nx) + 0.5) * grid.cell;
}

function cellCenterZ(grid: NavGrid, index: number): number {
  return grid.minZ + (((index / grid.nx) | 0) + 0.5) * grid.cell;
}

/** Nearest walkable cell, searched in expanding rings around the input cell. */
function nearestWalkable(grid: NavGrid, index: number): number {
  if (grid.walkable[index] === 1) return index;

  const nx = grid.nx;
  const cx = index % nx;
  const cz = (index / nx) | 0;
  const maxR = Math.max(grid.nx, grid.nz);

  let best = -1;
  let bestD = INF;
  const consider = (x: number, z: number): void => {
    if (x < 0 || z < 0 || x >= grid.nx || z >= grid.nz) return;
    const i = x + z * nx;
    if (grid.walkable[i] !== 1) return;
    const dx = x - cx;
    const dz = z - cz;
    const d = dx * dx + dz * dz;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  };

  for (let r = 1; r <= maxR; r++) {
    for (let d = -r; d <= r; d++) {
      consider(cx + d, cz - r);
      consider(cx + d, cz + r);
    }
    for (let d = -r + 1; d <= r - 1; d++) {
      consider(cx - r, cz + d);
      consider(cx + r, cz + d);
    }

    // Every cell in ring r is at least r away, so once a candidate exists and
    // r exceeds its distance no later ring can be closer.
    if (best >= 0 && r * r > bestD) return best;
  }

  return best;
}

function heapPush(grid: NavGrid, node: number, f: number): void {
  const heap = grid.heap;
  const heapF = grid.heapF;
  let i = heap.length;
  heap.push(node);
  heapF.push(f);

  while (i > 0) {
    const parent = (i - 1) >> 1;
    if (heapF[parent] <= f) break;
    heap[i] = heap[parent];
    heapF[i] = heapF[parent];
    i = parent;
  }
  heap[i] = node;
  heapF[i] = f;
}

function heapPop(grid: NavGrid): number {
  const heap = grid.heap;
  const heapF = grid.heapF;
  const top = heap[0];
  const lastNode = heap.pop()!;
  const lastF = heapF.pop()!;

  if (heap.length > 0) {
    const n = heap.length;
    let i = 0;
    while (true) {
      const left = i * 2 + 1;
      if (left >= n) break;
      const right = left + 1;
      const child = right < n && heapF[right] < heapF[left] ? right : left;
      if (heapF[child] >= lastF) break;
      heap[i] = heap[child];
      heapF[i] = heapF[child];
      i = child;
    }
    heap[i] = lastNode;
    heapF[i] = lastF;
  }

  return top;
}

function octile(x: number, z: number, gx: number, gz: number): number {
  const dx = Math.abs(x - gx);
  const dz = Math.abs(z - gz);
  return dx + dz + (SQRT2 - 2) * Math.min(dx, dz);
}

function pointSegmentDistance2(
  px: number,
  pz: number,
  x1: number,
  z1: number,
  x2: number,
  z2: number,
): number {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const len2 = dx * dx + dz * dz;
  if (len2 < 1e-12) {
    const ex = px - x1;
    const ez = pz - z1;
    return ex * ex + ez * ez;
  }
  let t = ((px - x1) * dx + (pz - z1) * dz) / len2;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const qx = x1 + dx * t - px;
  const qz = z1 + dz * t - pz;
  return qx * qx + qz * qz;
}

/**
 * `segmentBlocked` plus a body-radius clearance test, so smoothing cannot cut
 * a corner closer than the player can physically slide past.
 */
function segmentClearsBody(
  map: MapData,
  x1: number,
  z1: number,
  x2: number,
  z2: number,
): boolean {
  if (segmentBlocked(x1, z1, x2, z2, map)) return false;

  const clearance = PLAYER_RADIUS + 0.02;
  const limit2 = clearance * clearance;
  for (const b of map.boxes) {
    const minX = b.x - b.hw;
    const maxX = b.x + b.hw;
    const minZ = b.z - b.hd;
    const maxZ = b.z + b.hd;
    if (pointSegmentDistance2(minX, minZ, x1, z1, x2, z2) < limit2) return false;
    if (pointSegmentDistance2(maxX, minZ, x1, z1, x2, z2) < limit2) return false;
    if (pointSegmentDistance2(minX, maxZ, x1, z1, x2, z2) < limit2) return false;
    if (pointSegmentDistance2(maxX, maxZ, x1, z1, x2, z2) < limit2) return false;
  }
  return true;
}

function search(grid: NavGrid, start: number, goal: number): number[] | null {
  const { nx, nz, walkable, corner, g, from, closed, heap, heapF } = grid;
  g.fill(INF);
  from.fill(-1);
  closed.fill(0);
  heap.length = 0;
  heapF.length = 0;

  const gx = goal % nx;
  const gz = (goal / nx) | 0;

  g[start] = 0;
  from[start] = start;
  heapPush(grid, start, octile(start % nx, (start / nx) | 0, gx, gz));

  while (heap.length > 0) {
    const cur = heapPop(grid);
    if (closed[cur] === 1) continue;

    if (cur === goal) {
      const cells: number[] = [];
      let node = goal;
      while (true) {
        cells.push(node);
        if (node === start) break;
        const prev = from[node];
        if (prev < 0) return null;
        node = prev;
      }
      cells.reverse();
      return cells;
    }

    closed[cur] = 1;
    const cx = cur % nx;
    const cz = (cur / nx) | 0;
    const curG = g[cur];

    for (let k = 0; k < 8; k++) {
      const dx = DIRS_X[k];
      const dz = DIRS_Z[k];
      const x = cx + dx;
      const z = cz + dz;
      if (x < 0 || z < 0 || x >= nx || z >= nz) continue;

      const ni = x + z * nx;
      if (walkable[ni] !== 1) continue;

      let cost = 1;
      if (dx !== 0 && dz !== 0) {
        // No diagonal cut through a blocked orthogonal neighbour.
        if (walkable[cx + dx + cz * nx] !== 1) continue;
        if (walkable[cx + (cz + dz) * nx] !== 1) continue;
        // The diagonal passes through the shared grid corner; keep the
        // player's body clear of walls there too.
        const cornerX = cx + (dx > 0 ? 1 : 0);
        const cornerZ = cz + (dz > 0 ? 1 : 0);
        if (corner[cornerX + cornerZ * nx] !== 0) continue;
        cost = SQRT2;
      }

      const ng = curG + cost;
      if (ng >= g[ni]) continue;
      g[ni] = ng;
      from[ni] = cur;
      heapPush(grid, ni, ng + octile(x, z, gx, gz));
    }
  }

  return null;
}

/**
 * A* route from (sx, sz) to (gx, gz) over a ~2m grid, smoothed by line of
 * sight. Returns an empty array when start and goal share a cell and `null`
 * when no route exists.
 */
export function findNavPath(
  map: MapData,
  sx: number,
  sz: number,
  gx: number,
  gz: number,
): Vec2[] | null {
  const grid = getGrid(map);
  const rawStart = cellIndex(grid, sx, sz);
  const start = nearestWalkable(grid, rawStart);
  const goal = nearestWalkable(grid, cellIndex(grid, gx, gz));
  if (start < 0 || goal < 0) return null;
  if (start === goal) return [];

  const cells = search(grid, start, goal);
  if (!cells) return null;

  // Include the start cell centre so smoothing validates the first hop too;
  // it is skipped again whenever the actual position can see further ahead.
  const points: Vec2[] = [
    { x: cellCenterX(grid, start), z: cellCenterZ(grid, start) },
  ];
  for (let i = 1; i < cells.length; i++) {
    const index = cells[i];
    points.push({ x: cellCenterX(grid, index), z: cellCenterZ(grid, index) });
  }

  // Finish on the exact goal when the last grid cell can see it.
  const last = points[points.length - 1];
  if (
    Math.abs(gx) <= map.size / 2 &&
    Math.abs(gz) <= map.size / 2 &&
    Math.hypot(gx - last.x, gz - last.z) > 0.05 &&
    !pointInAnyBox(gx, gz, map, NAV_PAD) &&
    segmentClearsBody(map, last.x, last.z, gx, gz)
  ) {
    points.push({ x: gx, z: gz });
  }

  // Greedy sight-line smoothing: skip every waypoint we can see past.
  const out: Vec2[] = [];
  let ax = sx;
  let az = sz;
  let i = 0;
  while (i < points.length) {
    let j = i;
    while (
      j + 1 < points.length &&
      segmentClearsBody(map, ax, az, points[j + 1].x, points[j + 1].z)
    ) {
      j++;
    }
    out.push(points[j]);
    ax = points[j].x;
    az = points[j].z;
    i = j + 1;
  }

  return out;
}
