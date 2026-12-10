import type {
  ActionEvent,
  EffectState,
  HitEvent,
  LootItem,
  MapData,
  PlayerState,
  Vec2,
} from '@is/sim';

export type ClientMsg =
  | { t: 'join'; name: string }
  | { t: 'pick'; kit: string }
  | {
      t: 'input';
      seq: number;
      mx: number;
      mz: number;
      ax: number;
      az: number;
      cs?: number;
      cx?: number;
      cz?: number;
      cc?: number;
      atk?: number;
      ac?: number;
      /** Basic attack target id. */
      at?: string;
      /** Cast target id for `target` skills. */
      ct?: string;
      /** 1 = interact (nhặt kit) trong input này. */
      it?: 1;
    }
  | { t: 'ping'; t0: number };

export type WelcomeMsg = {
  t: 'welcome';
  id: string;
  tickRate: number;
  snapshotRate: number;
  map: MapData;
};

export type LobbyMsg = {
  t: 'lobby';
  state: 'countdown' | 'waiting';
  countdown: number;
  players: { id: string; name: string; kit: string }[];
};

export type StartMsg = {
  t: 'start';
  tick: number;
  spawn: Vec2;
  kit: string;
};

export type SnapshotMsg = {
  t: 'snapshot';
  tick: number;
  players: PlayerState[];
  effects: EffectState[];
  loot: LootItem[];
  rejected: { owner: string; cid: number }[];
  zone: { radius: number; damage: number; nextAt: number | null };
  alive: number;
  hits: HitEvent[];
  kills: { killer: string | null; victim: string; killerName: string; victimName: string }[];
  actions: ActionEvent[];
};

export type EndMsg = {
  t: 'end';
  winner: string | null;
  stats: { id: string; name: string; kills: number; kit: string; damage: number }[];
};

export type ServerMsg =
  | WelcomeMsg
  | LobbyMsg
  | StartMsg
  | SnapshotMsg
  | EndMsg
  | { t: 'pong'; t0: number }
  | { t: 'error'; msg: string };
