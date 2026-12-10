import { pointInAnyBox } from './collision';
import type { BoxCollider, MapData, Vec2 } from './types';

function ring(count: number, radius: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    out.push({ x: Math.cos(a) * radius, z: Math.sin(a) * radius });
  }
  return out;
}

const BOXES: BoxCollider[] = [
  // Shrine (0,0), 25x25 with four entrances.
  { x: -8, z: -12.5, hw: 4, hd: 1 },
  { x: 8, z: -12.5, hw: 4, hd: 1 },
  { x: -8, z: 12.5, hw: 4, hd: 1 },
  { x: 8, z: 12.5, hw: 4, hd: 1 },
  { x: -12.5, z: -6, hw: 1, hd: 3 },
  { x: -12.5, z: 6, hw: 1, hd: 3 },
  { x: 12.5, z: -6, hw: 1, hd: 3 },
  { x: 12.5, z: 6, hw: 1, hd: 3 },

  // Làng: dense CQC.
  { x: -75, z: -75, hw: 5, hd: 5 },
  { x: -55, z: -77, hw: 4, hd: 4 },
  { x: -77, z: -55, hw: 4, hd: 4 },
  { x: -53, z: -53, hw: 5, hd: 4 },
  { x: -65, z: -52, hw: 3, hd: 1.5 },
  { x: -52, z: -65, hw: 1.5, hd: 3 },

  // Cảng: container lanes.
  { x: 58, z: -72, hw: 7, hd: 2 },
  { x: 72, z: -78, hw: 7, hd: 2 },
  { x: 82, z: -70, hw: 2, hd: 6 },
  { x: 60, z: -56, hw: 6, hd: 2 },
  { x: 76, z: -54, hw: 5, hd: 2 },

  // Mỏ: corridors and chokes.
  { x: -85, z: -2, hw: 8, hd: 1.5 },
  { x: -85, z: 42, hw: 8, hd: 1.5 },
  { x: -100, z: 20, hw: 1.5, hd: 10 },
  { x: -70, z: 10, hw: 1.5, hd: 5 },
  { x: -70, z: 30, hw: 1.5, hd: 5 },
  { x: -90, z: 12, hw: 2, hd: 2 },
  { x: -80, z: 28, hw: 2, hd: 2 },

  // Trạm: station walls.
  { x: 75, z: 15, hw: 6, hd: 1.5 },
  { x: 95, z: 15, hw: 6, hd: 1.5 },
  { x: 75, z: 35, hw: 6, hd: 1.5 },
  { x: 95, z: 35, hw: 6, hd: 1.5 },
  { x: 85, z: 20, hw: 2, hd: 2 },

  // Rừng: tree trunks.
  { x: -50, z: 75, hw: 1.2, hd: 1.2 },
  { x: -30, z: 78, hw: 1.2, hd: 1.2 },
  { x: -45, z: 95, hw: 1.2, hd: 1.2 },
  { x: -28, z: 92, hw: 1.2, hd: 1.2 },
  { x: -52, z: 88, hw: 1.2, hd: 1.2 },

  // Đồi: rocks.
  { x: 45, z: 70, hw: 3, hd: 2 },
  { x: 65, z: 72, hw: 2, hd: 3 },
  { x: 48, z: 90, hw: 2.5, hd: 2.5 },
  { x: 62, z: 92, hw: 2, hd: 2 },

  // Lane cover.
  { x: -20, z: -60, hw: 2, hd: 2 },
  { x: 30, z: -50, hw: 2, hd: 2 },
  { x: 60, z: -20, hw: 2, hd: 2 },
  { x: 60, z: 50, hw: 2, hd: 2 },
  { x: 20, z: 60, hw: 2, hd: 2 },
  { x: -20, z: 60, hw: 2, hd: 2 },
  { x: -60, z: 40, hw: 2, hd: 2 },
  { x: -60, z: -20, hw: 2, hd: 2 },
];

export const ARENA: MapData = {
  size: 250,
  boxes: BOXES,
  spawns: ring(12, 110),
  kitSpawns: [
    { x: 70, z: -65, kit: 'thai_hu_kiem_tong' },
    { x: 55, z: 80, kit: 'thai_hu_kiem_tong' },
    { x: -65, z: -65, kit: 'ham_son_chuy_mon' },
    { x: -40, z: 85, kit: 'ham_son_chuy_mon' },
    { x: 60, z: 60, kit: 'xich_diem_long_bang' },
    { x: -60, z: 60, kit: 'xich_diem_long_bang' },
  ],
  healSpawns: [
    { x: -60, z: -60 },
    { x: 65, z: -60 },
    { x: -90, z: 30 },
    { x: 80, z: 30 },
    { x: -42, z: 78 },
    { x: 58, z: 86 },
    { x: 0, z: -8 },
    { x: 0, z: 8 },
    { x: -20, z: -50 },
    { x: 40, z: -40 },
    { x: 45, z: 45 },
    { x: -45, z: 25 },
  ],
};

function validateMap(map: MapData): void {
  const points: { x: number; z: number; what: string }[] = [
    ...map.spawns.map((p) => ({ ...p, what: 'spawn' })),
    ...map.kitSpawns.map((p) => ({ x: p.x, z: p.z, what: `kit ${p.kit}` })),
    ...map.healSpawns.map((p) => ({ ...p, what: 'heal' })),
  ];
  for (const p of points) {
    if (pointInAnyBox(p.x, p.z, map, 0.7)) {
      throw new Error(`map: ${p.what} at ${p.x},${p.z} is inside a wall`);
    }
  }
}

validateMap(ARENA);
