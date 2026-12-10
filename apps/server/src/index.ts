import { WebSocketServer, WebSocket } from 'ws';
import {
  ARENA,
  KITS,
  SNAPSHOT_RATE,
  TICK_RATE,
  createMatch,
  createPlayer,
  spawnLoot,
  stepMatch,
  zoneForTick,
  type MatchState,
  type PlayerInput,
  type PlayerState,
  type Vec2,
} from '@is/sim';
import type { ClientMsg, LobbyMsg, ServerMsg } from '@is/protocol';
import { botInput, makeBrain, type BotBrain } from './bot';

const PORT = Number(process.env.PORT ?? 8080);
const SLOTS = 20;
const DEFAULT_KIT = 'tay_khong';
const AOI_RADIUS = 72;
const AOI_R2 = AOI_RADIUS * AOI_RADIUS;
const MSG_BUCKET_CAP = 120;
const MSG_REFILL_PER_SEC = 60;
const LOBBY_MS = 5000;
const RESULT_MS = 10000;

type Phase = 'lobby' | 'live' | 'ended';

interface Human {
  ws: WebSocket;
  id: string;
  name: string;
  kit: string;
}

let phase: Phase = 'lobby';
let match: MatchState | null = null;
let lobbyEndsAt = 0;
let endedAt = 0;
let lastLobbyAt = 0;
let snapshotAcc = 0;
let nextId = 0;
let botSeq = 0;
let rejects: { owner: string; cid: number }[] = [];

const humans = new Map<WebSocket, Human>();
const queued = new Set<WebSocket>();
const queues = new Map<string, PlayerInput[]>();
const names = new Map<string, string>();
let brains: BotBrain[] = [];

const wss = new WebSocketServer({ port: PORT, maxPayload: 4096 });

function send(ws: WebSocket, msg: ServerMsg): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function lobbyMessage(state: 'countdown' | 'waiting'): LobbyMsg {
  const countdown =
    lobbyEndsAt > 0 ? Math.max(0, Math.ceil((lobbyEndsAt - performance.now()) / 1000)) : 5;
  return {
    t: 'lobby',
    state,
    countdown,
    players: [...humans.values()].map((h) => ({ id: h.id, name: h.name, kit: h.kit })),
  };
}

function sendLobby(ws: WebSocket, state: 'countdown' | 'waiting'): void {
  send(ws, lobbyMessage(state));
}

function sendLobbies(): void {
  for (const ws of humans.keys()) {
    sendLobby(ws, queued.has(ws) ? 'waiting' : 'countdown');
  }
}

/**
 * ARENA has 12 ring spawns; extra 20-slot players wrap inward in rings of
 * 2.5m so nobody starts stacked inside the same body.
 */
function spawnFor(spawns: Vec2[], index: number): Vec2 {
  const base = spawns[index % spawns.length];
  const ring = Math.floor(index / spawns.length);
  if (ring === 0) return base;
  const r = Math.max(1e-3, Math.hypot(base.x, base.z));
  const scale = Math.max(0, (r - ring * 2.5) / r);
  return { x: base.x * scale, z: base.z * scale };
}

function startMatch(now: number): void {
  const participants = [...humans.values()].filter((h) => !queued.has(h.ws));
  if (participants.length === 0) {
    lobbyEndsAt = 0;
    return;
  }

  const m = createMatch([], ARENA);
  const spawns = [...ARENA.spawns];
  for (let i = spawns.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [spawns[i], spawns[j]] = [spawns[j], spawns[i]];
  }

  let si = 0;
  for (const h of participants) {
    const s = spawnFor(spawns, si++);
    m.players.push(createPlayer(h.id, s.x, s.z, h.kit));
    names.set(h.id, h.name);
  }

  brains = [];
  const botCount = Math.max(0, SLOTS - participants.length);
  for (let i = 0; i < botCount; i++) {
    const s = spawnFor(spawns, si++);
    const id = `bot${i + 1}`;
    const bot = createPlayer(id, s.x, s.z, 'tay_khong');
    bot.isBot = true;
    m.players.push(bot);
    names.set(id, `Bot ${i + 1}`);
    brains.push(makeBrain(id, i));
  }

  spawnLoot(m, ARENA);
  queues.clear();
  for (const p of m.players) queues.set(p.id, []);

  for (const h of participants) {
    const p = m.players.find((x) => x.id === h.id)!;
    send(h.ws, { t: 'start', tick: 0, spawn: { x: p.x, z: p.z }, kit: p.kit });
  }

  match = m;
  phase = 'live';
  lobbyEndsAt = 0;
  snapshotAcc = 0;
  rejects = [];
  console.log(`[match] start ${m.players.length} entities (${participants.length} human)`);
}

function inAoi(x: number, z: number, self: PlayerState): boolean {
  const dx = x - self.x;
  const dz = z - self.z;
  return dx * dx + dz * dz <= AOI_R2;
}

function sendSnapshots(): void {
  if (!match) return;
  const zone = zoneForTick(match.tick);
  const alive = match.players.filter((p) => p.alive).length;

  const hits = match.hits.splice(0);
  const actions = match.actions.splice(0);
  const kills = match.kills.splice(0).map((k) => ({
    killer: k.killer,
    victim: k.victim,
    killerName: k.killer ? (names.get(k.killer) ?? k.killer) : 'Vòng bo',
    victimName: names.get(k.victim) ?? k.victim,
  }));

  for (const [ws, h] of humans) {
    if (queued.has(ws)) continue;
    const self = match.players.find((p) => p.id === h.id);
    if (!self) continue;
    // Only send entities inside the recipient's area of interest.
    const players = match.players.filter(
      (p) => p.id === self.id || inAoi(p.x, p.z, self),
    );
    const effects = match.effects.filter((e) => inAoi(e.x, e.z, self));
    const loot = match.loot.filter((l) => inAoi(l.x, l.z, self));
    const localHits = hits.filter((hit) => inAoi(hit.x, hit.z, self));
    // Own actions are played locally by the sender's client, so never echo them back.
    const localActions = actions.filter((a) => a.owner !== self.id && inAoi(a.x, a.z, self));
    send(ws, {
      t: 'snapshot',
      tick: match.tick,
      players,
      effects,
      loot,
      rejected: rejects.filter((r) => r.owner === h.id),
      zone,
      alive,
      hits: localHits,
      kills,
      actions: localActions,
    });
  }
  rejects = [];
}

function sendEnd(): void {
  if (!match) return;
  const stats = match.players.map((p) => ({
    id: p.id,
    name: names.get(p.id) ?? p.id,
    kills: p.kills,
    kit: p.kit,
    damage: Math.round(p.damageDealt),
  }));
  for (const [ws] of humans) {
    if (queued.has(ws)) continue;
    send(ws, { t: 'end', winner: match.winner, stats });
  }
  console.log(`[match] end winner=${match.winner ?? 'none'}`);
}

function dropOnDisconnect(id: string): void {
  if (!match) return;
  const p = match.players.find((x) => x.id === id);
  if (!p || !p.alive) return;
  p.alive = false;
  p.hp = 0;
  p.vx = 0;
  p.vz = 0;
  match.loot.push({
    id: match.nextLootId++,
    kind: 'kit',
    x: p.x,
    z: p.z,
    kit: p.kit,
    cd: [p.cd[0], p.cd[1], p.cd[2], p.cd[3]],
  });
}

function sanitizeName(name: string): string {
  const clean = name
    .replace(/[<>&"']/g, '')
    .replace(/[\u0000-\u001f]/g, '')
    .trim()
    .slice(0, 24);
  return clean || 'anon';
}

function join(ws: WebSocket, name: string): void {
  if (humans.has(ws)) return;
  const cleanName = sanitizeName(name);
  const h: Human = { ws, id: `p${++nextId}`, name: cleanName, kit: DEFAULT_KIT };
  humans.set(ws, h);

  send(ws, {
    t: 'welcome',
    id: h.id,
    tickRate: TICK_RATE,
    snapshotRate: SNAPSHOT_RATE,
    map: ARENA,
  });

  if (phase === 'live') {
    queued.add(ws);
    sendLobby(ws, 'waiting');
  } else {
    if (phase === 'lobby' && lobbyEndsAt === 0) lobbyEndsAt = performance.now() + LOBBY_MS;
    sendLobby(ws, phase === 'lobby' ? 'countdown' : 'waiting');
  }

  console.log(`[join] ${h.id} "${h.name}" phase=${phase}`);
}

wss.on('connection', (ws) => {
  // Per-connection token bucket, held in this closure.
  let tokens = MSG_BUCKET_CAP;
  let refilledAt = performance.now();

  ws.on('message', (raw) => {
    const now = performance.now();
    tokens = Math.min(
      MSG_BUCKET_CAP,
      tokens + ((now - refilledAt) / 1000) * MSG_REFILL_PER_SEC,
    );
    refilledAt = now;
    if (tokens < 1) {
      ws.close(1008, 'rate');
      return;
    }
    tokens -= 1;

    let msg: ClientMsg;
    try {
      msg = JSON.parse(raw.toString()) as ClientMsg;
    } catch {
      return;
    }

    if (msg.t === 'join') {
      join(ws, typeof msg.name === 'string' ? msg.name : 'anon');
      return;
    }

    if (msg.t === 'ping') {
      send(ws, { t: 'pong', t0: msg.t0 });
      return;
    }

    const h = humans.get(ws);
    if (!h) return;

    if (msg.t === 'pick') {
      // Everyone starts unarmed; weapons are picked up on the map.
      h.kit = DEFAULT_KIT;
      sendLobbies();
      return;
    }

    if (msg.t === 'input') {
      if (phase !== 'live' || queued.has(ws)) return;
      if (![msg.seq, msg.mx, msg.mz, msg.ax, msg.az].every(Number.isFinite)) return;
      const q = queues.get(h.id);
      if (!q) return;
      if (q.length >= 3) q.shift();

      const cast =
        typeof msg.cs === 'number' &&
        msg.cs >= 0 &&
        msg.cs <= 3 &&
        Number.isFinite(msg.cx) &&
        Number.isFinite(msg.cz)
          ? {
              slot: msg.cs as 0 | 1 | 2 | 3,
              x: msg.cx as number,
              z: msg.cz as number,
              cid: Number.isFinite(msg.cc) ? (msg.cc as number) : undefined,
              targetId: typeof msg.ct === 'string' && msg.ct.length <= 32 ? msg.ct : undefined,
            }
          : undefined;

      q.push({
        seq: msg.seq,
        moveX: msg.mx,
        moveZ: msg.mz,
        aimX: msg.ax,
        aimZ: msg.az,
        cast,
        attack: msg.atk === 1,
        acid: Number.isFinite(msg.ac) ? (msg.ac as number) : undefined,
        targetId: typeof msg.at === 'string' && msg.at.length <= 32 ? msg.at : undefined,
        interact: msg.it === 1,
      });
    }
  });

  ws.on('close', () => {
    const h = humans.get(ws);
    if (!h) return;
    dropOnDisconnect(h.id);
    humans.delete(ws);
    queued.delete(ws);
    if (humans.size === 0 && phase === 'lobby') lobbyEndsAt = 0;
    console.log(`[leave] ${h.id} (${humans.size} online)`);
  });
});

// Windows timer granularity is ~15.6ms, so a plain 33ms interval runs slow.
// Step by wall-clock delta and catch up instead.
const TICK_MS = 1000 / TICK_RATE;
let lastTickAt = performance.now();

function tickOnce(now: number): void {
  if (phase === 'lobby') {
    if (now - lastLobbyAt > 500) {
      lastLobbyAt = now;
      sendLobbies();
    }
    if (lobbyEndsAt > 0 && now >= lobbyEndsAt) startMatch(now);
    return;
  }

  if (phase === 'ended') {
    if (now - endedAt >= RESULT_MS) {
      phase = 'lobby';
      match = null;
      queued.clear();
      lobbyEndsAt = humans.size > 0 ? now + LOBBY_MS : 0;
      sendLobbies();
    }
    return;
  }

  if (!match) return;

  for (const b of brains) {
    queues.set(b.id, [botInput(match, b, ARENA, () => ++botSeq)]);
  }
  rejects.push(...stepMatch(match, queues, ARENA));

  snapshotAcc += SNAPSHOT_RATE / TICK_RATE;
  if (snapshotAcc >= 1) {
    snapshotAcc -= 1;
    sendSnapshots();
  }

  if (match.ended) {
    phase = 'ended';
    endedAt = now;
    sendEnd();
  }
}

function loop(): void {
  const now = performance.now();
  let n = Math.floor((now - lastTickAt) / TICK_MS);
  if (n > 5) {
    n = 5;
    lastTickAt = now;
  }
  for (let i = 0; i < n; i++) tickOnce(performance.now());
  if (n > 0) lastTickAt += n * TICK_MS;

  const nextIn = TICK_MS - ((performance.now() - lastTickAt) % TICK_MS);
  setTimeout(loop, Math.max(1, nextIn));
}

loop();

console.log(`[server] ws://localhost:${PORT} tick ${TICK_RATE}Hz snapshot ${SNAPSHOT_RATE}Hz`);
