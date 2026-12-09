import { ARENA, KITS, TICK_DT, TICK_RATE, segmentBlocked } from '@is/sim';
import type { ActionEvent, HitEvent, LootItem, MapData, PlayerInput, PlayerState, Slot } from '@is/sim';
import type { EndMsg, LobbyMsg, SnapshotMsg } from '@is/protocol';
import { Net } from './net';
import { Input, type Aim } from './input';
import { Interpolator, Prediction } from './predict';
import type { Pose } from './predict';
import { World } from './render';
import { Sfx } from './audio';
import { Practice } from './practice';
import { KIT_ACCENT, KIT_ICONS, icon } from './icons';

declare global {
  interface Window {
    __m0?: { net: Net; pred: Prediction; interp: Interpolator; world: World; sfx: Sfx };
    __practice?: Practice;
  }
}

const params = new URLSearchParams(location.search);
const isDev = import.meta.env.DEV;
const uncapped = isDev && params.get('fps') === 'uncapped';
const isPractice = params.has('practice');

const canvas = document.getElementById('c') as HTMLCanvasElement;
const debugEl = document.getElementById('debug') as HTMLDivElement;
const zoneEl = document.getElementById('zoneInfo') as HTMLSpanElement;
const aliveEl = document.getElementById('aliveInfo') as HTMLSpanElement;
const bottomEl = document.getElementById('bottom') as HTMLDivElement;
const emblemEl = document.getElementById('emblem') as HTMLDivElement;
const kitNameEl = document.getElementById('kitName') as HTMLDivElement;
const hpFillEl = document.getElementById('hpFill') as HTMLDivElement;
const hpTextEl = document.getElementById('hpText') as HTMLSpanElement;
const stacksEl = document.getElementById('stacks') as HTMLDivElement;
const skillbarEl = document.getElementById('skillbar') as HTMLDivElement;
const swapEl = document.getElementById('swapInfo') as HTMLDivElement;
const swapTextEl = swapEl.querySelector('span') as HTMLSpanElement;
const swapBarEl = swapEl.querySelector('i') as HTMLElement;
const deadEl = document.getElementById('deadInfo') as HTMLDivElement;
const flashEl = document.getElementById('flash') as HTMLDivElement;
const vignetteEl = document.getElementById('vignette') as HTMLDivElement;
const overlay = document.getElementById('overlay') as HTMLDivElement;
const floaters = document.getElementById('floaters') as HTMLDivElement;
const killfeed = document.getElementById('killfeed') as HTMLDivElement;
const pStatsEl = document.getElementById('pStats') as HTMLDivElement;
const pLogEl = document.getElementById('pLog') as HTMLDivElement;
const promptEl = document.getElementById('prompt') as HTMLDivElement;
const skillTipEl = document.getElementById('skillTip') as HTMLDivElement;
const zoneWarnEl = document.getElementById('zoneWarn') as HTMLDivElement;
const minimapEl = document.getElementById('minimap') as HTMLCanvasElement;
const minimapCtx = minimapEl.getContext('2d') as CanvasRenderingContext2D;

const KIT_COLORS: Record<string, number> = {
  hoa_linh: 0xff7a3d,
  hac_anh: 0xb07cff,
  thiet_bich: 0xffd27a,
};
const KIT_FILL: Record<string, string> = Object.fromEntries(
  Object.entries(KIT_COLORS).map(
    ([kit, c]) => [kit, `#${c.toString(16).padStart(6, '0')}`] as const,
  ),
);
const MINIMAP_SIZE = 180;

const ROLE_LABEL: Record<string, string> = {
  basic: 'Đánh thường',
  poke: 'Cấu rỉa',
  cc: 'Khống chế',
  defense: 'Phòng thủ',
  burst: 'Sát thương lớn',
  mobility: 'Cơ động',
};

const CAST_LABEL: Record<string, string> = {
  direction: 'Theo hướng',
  point: 'Chỉ định điểm',
  self: 'Tự thân',
};

function abilityTip(kitId: string, slot: number): string {
  const ability = KITS[kitId]?.abilities[slot];
  if (!ability) return '';
  const range = ability.range > 0 ? `${ability.range}m` : 'tự thân';
  return (
    `${ability.name} · ${ROLE_LABEL[ability.role] ?? ability.role}\n` +
    `${CAST_LABEL[ability.cast] ?? ability.cast} · Tầm ${range} · Hồi ${ability.cooldown}s\n` +
    ability.description
  );
}

function basicTip(kitId: string): string {
  const basic = KITS[kitId]?.basic;
  if (!basic) return '';
  const kind = basic.kind === 'melee' ? 'Cận chiến' : 'Tầm xa';
  return (
    'Đánh thường · LMB / Space\n' +
    `${kind} · Sát thương ${basic.damage} · Tầm ${basic.range}m · Hồi ${basic.cooldown}s\n` +
    basic.description
  );
}

/** Passive text for the currently built HUD kit. */
function passiveTip(): string {
  const kit = KITS[barKit];
  return kit ? `${kit.name}\n${kit.passiveText}` : '';
}

/** Small fixed tooltip above the hovered trigger; never eats pointer events. */
function showTip(text: string, anchor: HTMLElement): void {
  if (!text) return;
  skillTipEl.textContent = text;
  skillTipEl.classList.add('on');

  const rect = anchor.getBoundingClientRect();
  const w = skillTipEl.offsetWidth;
  const h = skillTipEl.offsetHeight;
  const half = w / 2 + 8;
  const cx = Math.max(half, Math.min(window.innerWidth - half, rect.left + rect.width / 2));
  const top = Math.max(h + 8, rect.top - 8);
  skillTipEl.style.left = `${cx}px`;
  skillTipEl.style.top = `${top}px`;
}

function hideTip(): void {
  skillTipEl.classList.remove('on');
}

function bindPassiveTip(el: HTMLElement): void {
  el.addEventListener('pointerenter', () => showTip(passiveTip(), el));
  el.addEventListener('pointerleave', hideTip);
}

bindPassiveTip(emblemEl);
bindPassiveTip(kitNameEl);

const world = new World(canvas);
const net = new Net();
const input = new Input(canvas);
const interp = new Interpolator();
const sfx = new Sfx();
const practice = isPractice ? new Practice(ARENA, 'hoa_linh') : null;

window.addEventListener('pointerdown', () => sfx.unlock(), { once: true });
window.addEventListener('keydown', () => sfx.unlock(), { once: true });
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyM') sfx.toggleMute();
  if (e.code === 'F3') {
    e.preventDefault();
    debugEl.classList.toggle('hide');
  }
});

let map: MapData | null = null;
let localId = '';
let pred: Prediction | null = null;
let seq = 0;
let castCid = 0;
let attackCid = 0;
let live = false;
let alive = 0;
let zoneRadius = 0;
let zoneNext: number | null = null;
let zoneActive = false;
let lobbyKey = '';
let lastSwapTicks = 0;
let lastSelfKit = '';
let lastSelfHp = 0;
let lastSnapKit = '';
let lastSnapMaxHp = 0;
const remoteSwapTicks = new Map<string, number>();
let lastFootX = 0;
let lastFootZ = 0;
let lastFootAlive = false;
let wasAlive = true;
let lastZoneRadius = 0;
let barKit = '';
let heroSlots: SlotUi[] = [];
let allSlots: HTMLDivElement[] = [];
let metaAt = 0;
let minimapAt = 0;
let lockId: string | null = null;
let lootItems: LootItem[] = [];
let actionQueue: QueuedAction[] = [];

let practicePose: Pose = {
  x: 0,
  z: 0,
  yaw: 0,
  hp: 0,
  maxHp: 1,
  alive: false,
  shield: 0,
  domeTicks: 0,
  burnStacks: 0,
  marked: false,
  sunder: false,
  kit: '',
};
let pendingCast: { slot: Slot; x: number; z: number } | null = null;
let practiceLog: { basic: boolean; amount: number }[] = [];
let practiceRecents: { t: number; amount: number }[] = [];
let practiceTotal = 0;
let practiceHits = 0;
let practiceUiAt = 0;

net.onWelcome = (msg) => {
  map = msg.map;
  localId = msg.id;
  world.buildMap(map);
  world.setLocalId(localId);
};

net.onLobby = (msg) => {
  if (live) return;
  showLobby(msg);
};

net.onStart = (msg) => {
  if (!map) return;
  hideOverlay();
  world.reset();
  interp.reset();
  floaters.innerHTML = '';
  killfeed.innerHTML = '';
  actionQueue.length = 0;
  lootItems = [];
  clearPrompt();
  const p = new Prediction(msg.spawn, map, msg.kit);
  pred = p;
  buildBar(msg.kit);
  seq = 0;
  castCid = 0;
  lockId = null;
  live = true;
  lastSwapTicks = 0;
  lastSelfKit = msg.kit;
  lastSelfHp = p.state.hp;
  lastSnapKit = msg.kit;
  lastSnapMaxHp = p.state.maxHp;
  remoteSwapTicks.clear();
  lastFootX = p.state.x;
  lastFootZ = p.state.z;
  lastFootAlive = true;
  wasAlive = true;
  lastZoneRadius = 0;
  zoneActive = false;
  sfx.start();
  sfx.setAmbient(0.08);
  if (isDev) window.__m0 = { net, pred: p, interp, world, sfx };
  console.log('[start]', msg.kit, msg.spawn);
};

net.onSnapshot = (msg) => {
  const now = performance.now();
  interp.push(msg, now);
  alive = msg.alive;
  zoneRadius = msg.zone.radius;
  zoneNext = msg.zone.nextAt;
  zoneActive = true;
  world.setZone(zoneRadius);
  world.setLoot(msg.loot);
  lootItems = msg.loot;
  queueActions(msg, now);
  trackRemotePickups(msg);

  for (const hit of msg.hits) applyHitFx(hit, pred ? pred.state : null);
  for (const k of msg.kills) {
    addKill(k.killerName, k.victimName);
    if (k.killer === localId || k.victim === localId) {
      sfx.kill();
      world.shake(k.killer === localId ? 0.35 : 0.28);
      if (k.killer === localId) {
        flashEl.classList.remove('on');
        void flashEl.offsetWidth;
        flashEl.classList.add('on');
        window.setTimeout(() => flashEl.classList.remove('on'), 220);
      }
    }
  }

  if (!pred) return;
  for (const r of msg.rejected) {
    if (r.owner === localId) pred.removePredicted(r.cid);
  }
  const self = msg.players.find((p) => p.id === localId);
  if (self) {
    if (
      lastSelfHp > 0 &&
      self.hp > lastSelfHp + 1 &&
      self.kit === lastSnapKit &&
      self.maxHp === lastSnapMaxHp
    ) {
      sfx.heal();
    }
    lastSelfHp = self.hp;
    lastSnapKit = self.kit;
    lastSnapMaxHp = self.maxHp;
    pred.reconcile(self);
  }
};

net.onEnd = (msg) => {
  live = false;
  actionQueue.length = 0;
  clearPrompt();
  zoneActive = false;
  sfx.setStorm(0);
  if (msg.winner === localId) sfx.victory();
  else sfx.defeat();
  showEnd(msg.winner, msg.stats);
};

if (practice) initPractice(practice);
else net.connect();

function applyHitFx(hit: HitEvent, self: { x: number; z: number } | null): void {
  if (hit.basic && hit.sx !== undefined && hit.sz !== undefined) {
    world.basicHit(hit.kit ?? '', hit.sx, hit.sz, hit.x, hit.z);
  } else {
    world.hit(hit.x, hit.z);
  }
  spawnDamage(hit.amount, hit.x, hit.z);
  if (!self) return;
  const d = Math.hypot(hit.x - self.x, hit.z - self.z);
  const level = Math.max(0, 1 - d / 55);
  if (level > 0.05) {
    const p = world.project(hit.x, 1, hit.z);
    const pan = p ? Math.max(-0.8, Math.min(0.8, (p.x / innerWidth) * 2 - 1)) : 0;
    sfx.hit(pan, level);
  }
}

const CUE_RANGE = 55;
const CUE_MIN_LEVEL = 0.03;

/** Distance-attenuated pan/level for a remote world position, or null when inaudible. */
function remoteCue(x: number, z: number): { pan: number; level: number } | null {
  if (!pred) return null;
  const d = Math.hypot(x - pred.state.x, z - pred.state.z);
  const level = Math.max(0, Math.min(1, 1 - d / CUE_RANGE));
  if (level < CUE_MIN_LEVEL) return null;
  const p = world.project(x, 1, z);
  const pan = p ? Math.max(-0.8, Math.min(0.8, (p.x / innerWidth) * 2 - 1)) : 0;
  return { pan, level };
}

/** Remote kit pickups: swapTicks 0 -> >0 for another player in the snapshot. */
function trackRemotePickups(msg: SnapshotMsg): void {
  if (!pred) return;
  const seen = new Set<string>();
  for (const p of msg.players) {
    seen.add(p.id);
    if (p.id === localId) continue;
    const prev = remoteSwapTicks.get(p.id);
    if (prev === 0 && p.swapTicks > 0 && p.alive) {
      const cue = remoteCue(p.x, p.z);
      if (cue) sfx.pickup(cue.pan, cue.level);
    }
    remoteSwapTicks.set(p.id, p.swapTicks);
  }
  for (const id of remoteSwapTicks.keys()) {
    if (!seen.has(id)) remoteSwapTicks.delete(id);
  }
}

/** Footsteps only while alive and actually moving; the engine throttles the rest. */
function trackFootsteps(x: number, z: number, aliveNow: boolean): void {
  const dx = x - lastFootX;
  const dz = z - lastFootZ;
  lastFootX = x;
  lastFootZ = z;
  if (!aliveNow) {
    lastFootAlive = false;
    return;
  }
  if (lastFootAlive && Math.hypot(dx, dz) > 0.02) sfx.footstep(1);
  lastFootAlive = true;
}

function spawnDamage(amount: number, x: number, z: number): void {
  const p = world.project(x, 1.6, z);
  if (!p) return;
  if (p.x < -80 || p.x > innerWidth + 80 || p.y < -80 || p.y > innerHeight + 80) return;

  const el = document.createElement('div');
  el.className = 'dmg';
  el.textContent = String(amount);
  el.style.left = `${p.x}px`;
  el.style.top = `${p.y}px`;
  floaters.appendChild(el);
  window.setTimeout(() => el.remove(), 750);
}

function addKill(killerName: string, victimName: string): void {
  const el = document.createElement('div');
  el.className = 'kill';
  el.textContent = `${killerName} → ${victimName}`;
  killfeed.prepend(el);
  while (killfeed.childElementCount > 6) killfeed.lastElementChild?.remove();
  window.setTimeout(() => el.remove(), 6000);
}

/** Cheap minimap: static boxes plus a handful of dots, redrawn at ~10Hz. */
function drawMinimap(pose: Pose, remotes: Map<string, Pose>): void {
  const m = map;
  if (!m) return;
  const g = minimapCtx;
  const s = MINIMAP_SIZE;
  const k = s / m.size;
  g.clearRect(0, 0, s, s);
  g.fillStyle = '#0a0f15';
  g.fillRect(0, 0, s, s);

  g.fillStyle = '#263442';
  for (const b of m.boxes) {
    const w = Math.max(1, b.hw * 2 * k);
    const h = Math.max(1, b.hd * 2 * k);
    g.fillRect((b.x / m.size + 0.5) * s - w / 2, (b.z / m.size + 0.5) * s - h / 2, w, h);
  }

  if (zoneRadius > 0) {
    g.strokeStyle = 'rgba(255, 110, 90, 0.8)';
    g.lineWidth = 1;
    g.beginPath();
    g.arc(s / 2, s / 2, zoneRadius * k, 0, Math.PI * 2);
    g.stroke();
  }

  for (const item of lootItems) {
    if (item.kind !== 'kit' || !item.kit) continue;
    g.fillStyle = KIT_FILL[item.kit] ?? '#cfe4ff';
    g.fillRect((item.x / m.size + 0.5) * s - 2, (item.z / m.size + 0.5) * s - 2, 4, 4);
  }

  for (const p of remotes.values()) {
    if (!p.alive) continue;
    g.fillStyle = KIT_FILL[p.kit] ?? '#cfe4ff';
    g.beginPath();
    g.arc((p.x / m.size + 0.5) * s, (p.z / m.size + 0.5) * s, 2.5, 0, Math.PI * 2);
    g.fill();
  }

  if (pose.alive) {
    const x = (pose.x / m.size + 0.5) * s;
    const z = (pose.z / m.size + 0.5) * s;
    g.strokeStyle = '#e8f2ff';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x, z);
    g.lineTo(x + Math.sin(pose.yaw) * 8, z + Math.cos(pose.yaw) * 8);
    g.stroke();
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(x, z, 3, 0, Math.PI * 2);
    g.fill();
  }
}

/**
 * Hold-to-aim preview: range ring + point/self target. Hides itself when
 * no ability is held or the local player cannot cast.
 */
function updateSkillPreview(
  x: number,
  z: number,
  kit: string,
  alive: boolean,
  aim: Aim,
  slot: number | null,
): void {
  const ability = alive && slot !== null ? KITS[kit]?.abilities[slot] : undefined;
  if (!ability) {
    world.setSkillPreview(0, 0, 0, 0, 0, 0, 0, false);
    return;
  }

  const selfCast = ability.cast === 'self' || ability.range <= 0;
  let tx = aim.px;
  let tz = aim.pz;
  if (selfCast) {
    tx = x;
    tz = z;
  } else {
    const dx = tx - x;
    const dz = tz - z;
    const d = Math.hypot(dx, dz);
    if (d > ability.range) {
      tx = x + (dx / d) * ability.range;
      tz = z + (dz / d) * ability.range;
    }
  }

  const radius = selfCast ? 1.2 : ability.effect.kind === 'aoe' ? ability.effect.radius : 0;
  world.setSkillPreview(x, z, tx, tz, ability.range, radius, KIT_COLORS[kit] ?? 0xffffff, true);
}

interface QueuedAction {
  at: number;
  kit: string;
  action: ActionEvent;
}

const ACTION_DELAY_MS = 100;
const PICKUP_RANGE = 1.2;

function queueActions(msg: SnapshotMsg, now: number): void {
  for (const action of msg.actions) {
    if (action.owner === localId) continue;
    const owner = msg.players.find((p) => p.id === action.owner);
    if (!owner) continue;
    actionQueue.push({ at: now + ACTION_DELAY_MS, kit: owner.kit, action });
  }
}

function drainActions(now: number, remotes: Map<string, Pose>): void {
  let keep = 0;
  for (let i = 0; i < actionQueue.length; i++) {
    const queued = actionQueue[i];
    if (queued.at > now) {
      actionQueue[keep++] = queued;
      continue;
    }

    const action = queued.action;
    const actor = remotes.get(action.owner);
    if (!actor || !actor.alive) continue;

    const slot = action.slot ?? 0;
    world.remoteAction(action.owner, action.kind, slot, queued.kit);
    const cue = remoteCue(action.x, action.z);
    if (!cue) continue;
    if (action.kind === 'basic') {
      const kind = KITS[queued.kit]?.basic.kind ?? 'projectile';
      sfx.basic(kind, cue.pan, cue.level, 1);
    } else {
      sfx.cast(slot, cue.pan, cue.level, 1);
    }
  }
  actionQueue.length = keep;
}

function clearPrompt(): void {
  promptEl.classList.remove('on');
  promptEl.textContent = '';
}

function updatePrompt(): void {
  if (practice || !live || !pred || !pred.state.alive || pred.state.swapTicks > 0) {
    clearPrompt();
    return;
  }

  const self = pred.state;
  let best: LootItem | null = null;
  let bestD = PICKUP_RANGE;
  for (const item of lootItems) {
    if (item.kind !== 'kit') continue;
    const d = Math.hypot(item.x - self.x, item.z - self.z);
    if (d <= bestD) {
      bestD = d;
      best = item;
    }
  }

  if (!best) {
    clearPrompt();
    return;
  }

  promptEl.textContent = `V · nhặt ${KITS[best.kit ?? '']?.name ?? best.kit ?? 'kit'}`;
  promptEl.classList.add('on');
}

const LOCK_RANGE = 30;
const ATTACK_LEASH = 4;
const CHASE_START = 0.35;
const ATTACK_SLACK = 0.4;

interface CombatState {
  lockId: string | null;
  targetId: string | null;
  attack: boolean;
  chase: boolean;
  mx: number;
  mz: number;
  ax: number;
  az: number;
  ringOn: boolean;
  range: number;
  lockOn: boolean;
  lockX: number;
  lockZ: number;
}

const combat: CombatState = {
  lockId: null,
  targetId: null,
  attack: false,
  chase: false,
  mx: 0,
  mz: 0,
  ax: 0,
  az: 1,
  ringOn: false,
  range: 3,
  lockOn: false,
  lockX: 0,
  lockZ: 0,
};

/**
 * Liên Quân-style basic targeting shared by online and practice.
 * Lock cycles stay in lockId; the returned object is reused each frame.
 */
function resolveCombat(
  self: PlayerState,
  remotes: Map<string, Pose>,
  mapData: MapData,
  move: { x: number; z: number },
  aim: Aim,
  held: boolean,
  lock: string | null,
  cycle: number,
): CombatState {
  const basic = KITS[self.kit]?.basic;
  const range = basic ? basic.range : 3;
  combat.range = range;
  combat.ringOn = held && self.alive;

  let lockPose = lock !== null ? remotes.get(lock) : undefined;
  if (lockPose && (!lockPose.alive || Math.hypot(lockPose.x - self.x, lockPose.z - self.z) > LOCK_RANGE)) {
    lockPose = undefined;
  }
  if (!lockPose) lock = null;

  if (cycle !== 0) {
    const cands: { id: string; x: number; z: number; d: number }[] = [];
    for (const [id, p] of remotes) {
      if (id === self.id || !p.alive) continue;
      const d = Math.hypot(p.x - self.x, p.z - self.z);
      if (d > LOCK_RANGE) continue;
      if (segmentBlocked(self.x, self.z, p.x, p.z, mapData)) continue;
      cands.push({ id, x: p.x, z: p.z, d });
    }
    cands.sort((a, b) => a.d - b.d);
    if (cands.length === 0) {
      lock = null;
      lockPose = undefined;
    } else {
      let idx = cands.findIndex((c) => c.id === lock);
      // No current lock: a single press picks nearest; extra presses advance
      // further in the pressed direction instead of being collapsed to one.
      if (idx < 0) idx = cycle > 0 ? -1 : 1;
      let next = (idx + cycle) % cands.length;
      if (next < 0) next += cands.length;
      lock = cands[next].id;
      lockPose = remotes.get(lock);
    }
  }

  combat.lockId = lock;
  combat.lockOn = !!lockPose && lockPose.alive;
  combat.lockX = lockPose ? lockPose.x : 0;
  combat.lockZ = lockPose ? lockPose.z : 0;

  let targetId: string | null = null;
  let tx = 0;
  let tz = 0;
  let td = 0;

  if (held && self.alive) {
    const leash = range + ATTACK_LEASH;
    if (lockPose) {
      const d = Math.hypot(lockPose.x - self.x, lockPose.z - self.z);
      if (d <= leash && !segmentBlocked(self.x, self.z, lockPose.x, lockPose.z, mapData)) {
        targetId = lock;
        tx = lockPose.x;
        tz = lockPose.z;
        td = d;
      }
    }
    if (targetId === null) {
      let best = Infinity;
      for (const [id, p] of remotes) {
        if (id === self.id || !p.alive) continue;
        const d = Math.hypot(p.x - self.x, p.z - self.z);
        if (d > leash || d >= best) continue;
        if (segmentBlocked(self.x, self.z, p.x, p.z, mapData)) continue;
        best = d;
        targetId = id;
        tx = p.x;
        tz = p.z;
        td = d;
      }
    }
  }

  combat.targetId = null;
  combat.attack = false;
  combat.chase = false;
  combat.mx = move.x;
  combat.mz = move.z;
  combat.ax = aim.dx;
  combat.az = aim.dz;

  if (!held || !self.alive) return combat;

  if (targetId !== null) {
    let dx = tx - self.x;
    let dz = tz - self.z;
    const l = Math.hypot(dx, dz);
    if (l > 0.0001) {
      dx /= l;
      dz /= l;
    } else {
      dx = 0;
      dz = 1;
    }
    combat.ax = dx;
    combat.az = dz;
    combat.chase = td > range + CHASE_START && td <= range + ATTACK_LEASH;
    if (combat.chase) {
      // Auto-walk into basic range; rooted/stunned players stay put.
      if (self.rootTicks > 0 || self.stunTicks > 0) {
        combat.mx = 0;
        combat.mz = 0;
      } else {
        combat.mx = dx;
        combat.mz = dz;
      }
    } else {
      combat.attack = td <= range + ATTACK_SLACK;
      if (combat.attack) combat.targetId = targetId;
    }
  } else {
    combat.attack = true;
  }

  return combat;
}

function initPractice(p: Practice): void {
  map = ARENA;
  world.buildMap(ARENA);
  world.setLocalId('you');
  world.setLoot([]);
  world.setZone(0);
  actionQueue.length = 0;
  lootItems = [];
  zoneActive = false;
  lastFootX = p.player.x;
  lastFootZ = p.player.z;
  lastFootAlive = true;
  clearPrompt();
  buildBar('hoa_linh');
  hideOverlay();
  document.body.classList.add('practice');
  zoneEl.textContent = 'PHÒNG TẬP';
  aliveEl.style.display = 'none';
  sfx.setAmbient(0.08);
  sfx.setStorm(0);
  if (isDev) window.__practice = p;

  const kitRow = document.getElementById('pKits');
  const kitBtns = kitRow
    ? Array.from(kitRow.querySelectorAll<HTMLButtonElement>('button[data-pkit]'))
    : [];
  for (const btn of kitBtns) {
    const kit = btn.dataset.pkit;
    if (kit === p.player.kit) btn.classList.add('sel');
    btn.addEventListener('click', () => {
      if (!kit) return;
      p.setKit(kit);
      buildBar(kit);
      for (const b of kitBtns) b.classList.toggle('sel', b === btn);
      sfx.ui();
      practiceUiAt = 0;
      updatePracticePanel();
    });
  }

  const hpSelect = document.getElementById('pDummyHp') as HTMLSelectElement | null;
  if (hpSelect) {
    hpSelect.addEventListener('change', () => {
      const hp = Number(hpSelect.value);
      if (Number.isFinite(hp) && hp > 0) p.setDummyHp(hp);
      sfx.ui();
      practiceUiAt = 0;
    });
  }

  const bind = (id: string, fn: () => void) => {
    document.getElementById(id)?.addEventListener('click', () => {
      fn();
      sfx.ui();
      practiceUiAt = 0;
      updatePracticePanel();
    });
  };
  bind('pResetCd', () => p.resetCooldowns());
  bind('pHeal', () => p.heal());
  bind('pResetDummies', () => p.respawnDummies());

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code === 'KeyT') p.resetCooldowns();
    else if (e.code === 'KeyH') p.heal();
    else if (e.code === 'KeyG') p.respawnDummies();
    else return;
    sfx.ui();
    practiceUiAt = 0;
    updatePracticePanel();
  });

  updatePracticePanel();
}

function updatePracticePanel(): void {
  if (!practice) return;
  let recent = 0;
  for (const d of practiceRecents) recent += d.amount;
  const dps = recent / 5;
  pStatsEl.textContent =
    `DPS 5s   ${dps.toFixed(0)}\n` +
    `Tổng ST  ${Math.round(practiceTotal)}\n` +
    `Số đòn   ${practiceHits}`;

  const lines: HTMLDivElement[] = [];
  for (let i = practiceLog.length - 1; i >= 0; i--) {
    const h = practiceLog[i];
    const el = document.createElement('div');
    el.textContent = `${h.basic ? 'đánh thường' : 'chiêu'} ${h.amount}`;
    lines.push(el);
  }
  pLogEl.replaceChildren(...lines);
}

function practiceFrame(now: number, dt: number, cycle: number): void {
  if (!practice) return;
  const p = practice.player;
  const remotes = practice.remotes();
  const move = input.move();
  const aim = input.aim(p, world.camera);
  const aimSlot = input.aimingSlot();
  const interact = input.takeInteract();

  const picked = input.takeCast();
  if (picked !== null) pendingCast = { slot: picked as Slot, x: aim.px, z: aim.pz };

  const held = input.isAttacking() && p.alive;
  const c = resolveCombat(p, remotes, ARENA, move, aim, held, lockId, cycle);
  lockId = c.lockId;

  const tickBefore = practice.state.tick;
  const atkBefore = p.atkCd;
  const castBefore = pendingCast ? p.cd[pendingCast.slot] : 0;

  const pin: PlayerInput = {
    seq: 0,
    moveX: c.mx,
    moveZ: c.mz,
    aimX: c.ax,
    aimZ: c.az,
    attack: c.attack,
  };
  if (pendingCast) pin.cast = { slot: pendingCast.slot, x: pendingCast.x, z: pendingCast.z };
  if (c.attack && c.targetId !== null) pin.targetId = c.targetId;
  if (interact) pin.interact = true;

  practice.step(pin, dt);

  const ticks = practice.state.tick - tickBefore;
  if (ticks > 0) {
    if (pendingCast) {
      const expected = Math.max(0, castBefore - ticks);
      if (p.cd[pendingCast.slot] > expected) {
        sfx.cast(pendingCast.slot, 0, 1, 2);
        world.cast(pendingCast.slot, p.x, p.z);
      }
      pendingCast = null;
    }
    if (c.attack && p.atkCd > Math.max(0, atkBefore - ticks)) {
      const kind = KITS[p.kit]?.basic.kind ?? 'projectile';
      sfx.basic(kind, 0, 1, 2);
      world.attack(p.kit);
      world.basicSwing(p.kit, p.x, p.z, p.yaw);
    }
  }

  for (const hit of practice.drainHits()) {
    applyHitFx(hit, p);
    practiceTotal += hit.amount;
    practiceHits++;
    practiceRecents.push({ t: now, amount: hit.amount });
    practiceLog.push({ basic: !!hit.basic, amount: hit.amount });
    if (practiceLog.length > 6) practiceLog.shift();
  }
  while (practiceRecents.length > 0 && now - practiceRecents[0].t > 5000) {
    practiceRecents.shift();
  }

  practicePose.x = p.x;
  practicePose.z = p.z;
  practicePose.yaw = p.yaw;
  practicePose.hp = p.hp;
  practicePose.maxHp = p.maxHp;
  practicePose.alive = p.alive;
  practicePose.shield = p.shield;
  practicePose.domeTicks = p.domeTicks;
  practicePose.burnStacks = p.burnStacks;
  practicePose.marked = p.markTicks > 0;
  practicePose.sunder = p.sunderTicks > 0;
  practicePose.kit = p.kit;
  trackFootsteps(p.x, p.z, p.alive);

  world.setAim(p.x, p.z, aim.px, aim.pz, p.alive);
  world.update(practicePose, remotes, practice.effects(), dt);
  world.setAttackRange(p.x, p.z, c.range, c.ringOn);
  world.setLock(c.lockX, c.lockZ, c.lockOn);
  updateSkillPreview(p.x, p.z, p.kit, p.alive, aim, aimSlot);

  if (now - practiceUiAt >= 100) {
    practiceUiAt = now;
    updatePracticePanel();
  }
}

function hideOverlay(): void {
  overlay.style.display = 'none';
  overlay.innerHTML = '';
  lobbyKey = '';
}

function showLobby(msg: LobbyMsg): void {
  // Rebuild only when the roster changes; the countdown updates text in place
  // so a 500ms refresh cannot swap the button out from under a click.
  const stateKey = `${msg.state}|${msg.players.map((p) => p.id + p.kit).join(',')}`;
  if (stateKey !== lobbyKey) {
    lobbyKey = stateKey;
    overlay.style.display = 'flex';
    hideTip();

    const selected = msg.players.find((p) => p.id === localId)?.kit ?? '';
    const buttons = Object.values(KITS)
      .map((k) => {
        const set = KIT_ICONS[k.id];
        const accent = KIT_ACCENT[k.id] ?? '#5aa9ff';
        return (
          `<button data-kit="${k.id}"${k.id === selected ? ' class="sel"' : ''} style="--kit:${accent}">` +
          `<span class="pickicon">${icon(set ? set.emblem : 'orb')}</span>${k.name}</button>`
        );
      })
      .join('');

    overlay.innerHTML =
      `<div class="panel"><h2>Chọn kit</h2>` +
      `<div class="kits">${buttons}</div>` +
      `<p data-role="status"></p>` +
      `<p class="dim">${msg.players.length} người trong phòng · tối đa 12</p></div>`;

    overlay.querySelectorAll<HTMLButtonElement>('button[data-kit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sfx.ui();
        const kit = btn.getAttribute('data-kit');
        if (kit) net.send({ t: 'pick', kit });
      });
    });
  }

  const status = overlay.querySelector('[data-role="status"]');
  if (status) {
    status.textContent =
      msg.state === 'countdown'
        ? `Bắt đầu sau ${msg.countdown}s`
        : 'Đang chờ trận kế tiếp...';
  }
}

function showEnd(winnerId: string | null, stats: EndMsg['stats']): void {
  lobbyKey = '';
  hideTip();
  overlay.style.display = 'flex';
  const panel = document.createElement('div');
  panel.className = 'panel end';
  const winner = stats.find((s) => s.id === winnerId);
  const title = document.createElement('h2');
  title.textContent = winner ? `${winner.name} thắng` : 'Không ai sống sót';

  const table = document.createElement('table');
  table.className = 'scoreboard';
  const head = document.createElement('tr');
  for (const label of ['Người chơi', 'Kit', 'Kills', 'Damage']) {
    const th = document.createElement('th');
    th.textContent = label;
    if (label === 'Kills' || label === 'Damage') th.className = 'num';
    head.append(th);
  }
  const thead = document.createElement('thead');
  thead.append(head);
  const tbody = document.createElement('tbody');
  const rows = [...stats]
    .sort((a, b) => b.kills - a.kills || b.damage - a.damage)
    .slice(0, 12);
  for (const s of rows) {
    const tr = document.createElement('tr');
    if (winnerId !== null && s.id === winnerId) tr.className = 'winner';
    const name = document.createElement('td');
    name.textContent = s.name;
    const kit = document.createElement('td');
    kit.textContent = KITS[s.kit]?.name ?? s.kit;
    const kills = document.createElement('td');
    kills.className = 'num';
    kills.textContent = String(s.kills);
    const damage = document.createElement('td');
    damage.className = 'num';
    damage.textContent = String(s.damage);
    tr.append(name, kit, kills, damage);
    tbody.append(tr);
  }
  table.append(thead, tbody);

  const note = document.createElement('p');
  note.textContent = 'Trận mới sau 10 giây';
  panel.append(title, table, note);
  overlay.replaceChildren(panel);
}

interface SlotUi {
  el: HTMLDivElement;
  cd: HTMLDivElement;
  text: HTMLDivElement;
  wasCooling: boolean;
}

function buildBar(kitId: string): void {
  const kit = KITS[kitId];
  const set = KIT_ICONS[kitId];
  if (!kit || !set) return;
  barKit = kitId;
  hideTip();

  bottomEl.style.setProperty('--kit', KIT_ACCENT[kitId] ?? '#5aa9ff');
  emblemEl.innerHTML = icon(set.emblem);
  kitNameEl.textContent = kit.name;

  skillbarEl.innerHTML = '';
  heroSlots = [];
  allSlots = [];

  const entries: { key: string; glyph: string; role: string; slot: number | null }[] = [
    { key: 'LMB', glyph: set.basic, role: 'basic', slot: null },
    ...kit.abilities.map((a, i) => ({
      key: 'QERF'[i],
      glyph: set.skills[i],
      role: a.role,
      slot: i,
    })),
  ];

  for (const e of entries) {
    const el = document.createElement('div');
    el.className = 'slot';
    el.dataset.key = e.key;
    el.innerHTML =
      `<div class="ic">${icon(e.glyph)}</div>` +
      `<div class="cd"></div><div class="cdt"></div>` +
      `<div class="key">${e.key}</div>` +
      `<div class="role ${e.role}"></div>`;
    const tip = e.slot === null ? basicTip(kitId) : abilityTip(kitId, e.slot);
    el.addEventListener('pointerenter', () => showTip(tip, el));
    el.addEventListener('pointerleave', hideTip);
    skillbarEl.appendChild(el);
    allSlots.push(el);

    if (e.slot !== null) {
      heroSlots[e.slot] = {
        el,
        cd: el.querySelector('.cd') as HTMLDivElement,
        text: el.querySelector('.cdt') as HTMLDivElement,
        wasCooling: false,
      };
    }
  }
}

function updateHud(s: PlayerState): void {
  const kit = KITS[s.kit];
  if (!kit) return;
  if (s.kit !== barKit) buildBar(s.kit);

  const frac = s.maxHp > 0 ? Math.max(0, Math.min(1, s.hp / s.maxHp)) : 0;
  hpFillEl.style.width = `${(frac * 100).toFixed(1)}%`;
  hpFillEl.className = frac > 0.5 ? '' : frac > 0.25 ? 'warn' : 'low';
  hpTextEl.textContent = `${Math.ceil(s.hp)} / ${Math.round(s.maxHp)}`;
  vignetteEl.classList.toggle('on', s.alive && frac < 0.25);

  stacksEl.classList.toggle('on', s.stacks > 0);
  if (s.stacks > 0) stacksEl.textContent = `x${s.stacks}`;

  for (let i = 0; i < heroSlots.length; i++) {
    const ui = heroSlots[i];
    const ticks = s.cd[i] ?? 0;
    const cooling = ticks > 0;

    if (cooling) {
      const full = kit.abilities[i].cooldown * TICK_RATE;
      const p = Math.min(100, (ticks / full) * 100);
      ui.el.classList.add('cooling');
      ui.cd.style.setProperty('--p', `${p.toFixed(1)}%`);
      const sec = ticks * TICK_DT;
      ui.text.textContent = sec >= 10 ? String(Math.ceil(sec)) : sec.toFixed(1);
    } else {
      ui.el.classList.remove('cooling');
    }

    if (ui.wasCooling && !cooling) {
      ui.el.classList.remove('ready');
      void ui.el.offsetWidth;
      ui.el.classList.add('ready');
    }
    ui.wasCooling = cooling;
  }

  const dead = !s.alive;
  deadEl.classList.toggle('on', dead);
  for (const el of allSlots) el.classList.toggle('dead', dead);

  if (s.swapTicks > 0) {
    swapEl.classList.add('on');
    swapTextEl.textContent = `Đổi kit → ${KITS[s.swapKit]?.name ?? s.swapKit}`;
    const p = Math.max(0, Math.min(1, 1 - s.swapTicks / TICK_RATE));
    swapBarEl.style.width = `${(p * 100).toFixed(1)}%`;
  } else {
    swapEl.classList.remove('on');
  }
}

function fmtTime(sec: number): string {
  const t = Math.max(0, Math.ceil(sec));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

function updateMeta(): void {
  const info = world.renderer.info.render;
  if (practice) {
    zoneEl.textContent = 'PHÒNG TẬP';
    aliveEl.textContent = '';
    debugEl.textContent =
      `fps ${fps.toFixed(0)}   practice   ${practice.player.kit}` +
      `\ncalls ${info.calls}   tris ${info.triangles}` +
      (sfx.isMuted() ? '   audio off' : '');
    return;
  }
  zoneEl.textContent =
    zoneRadius > 0
      ? `Vòng bo ${Math.round(zoneRadius)}m${zoneNext !== null ? ` · ${fmtTime(zoneNext)}` : ''}`
      : 'Vòng bo —';
  aliveEl.textContent = `còn ${alive}`;
  debugEl.textContent =
    `fps ${fps.toFixed(0)}   rtt ${net.rtt.toFixed(0)}ms   lag ${net.lag}ms\n` +
    `pending ${pred ? pred.pending.length : 0}   seq ${seq}   players ${net.playerCount}\n` +
    `calls ${info.calls}   tris ${info.triangles}` +
    (sfx.isMuted() ? '   audio off' : '');
}

let acc = 0;
let last = performance.now();
let hudAt = 0;
let frames = 0;
let fpsAt = performance.now();
let fps = 0;

function frame(now: number): void {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;

  frames++;
  if (now - fpsAt > 500) {
    fps = (frames * 1000) / (now - fpsAt);
    frames = 0;
    fpsAt = now;
  }

  const cycle = input.takeLockCycle();

  if (practice) {
    practiceFrame(now, dt, cycle);
  } else if (pred && map) {
    const remotes = interp.sample(now, localId);
    drainActions(now, remotes);
    const held = live && pred.state.alive && input.isAttacking();
    const aim = input.aim(pred.state, world.camera);
    const aimSlot = input.aimingSlot();
    const c = resolveCombat(
      pred.state,
      remotes,
      map,
      input.move(),
      aim,
      held,
      lockId,
      cycle,
    );
    lockId = c.lockId;

    if (live && pred.state.alive) {
      acc += dt;
      const interact = acc >= TICK_DT ? input.takeInteract() : false;
      let steps = 0;
      while (acc >= TICK_DT && steps < 4) {
        acc -= TICK_DT;
        steps++;
        const wantInteract = interact && steps === 1;

        const slot = input.takeCast();
        if (slot !== null) {
          sfx.cast(slot, 0, 1, 2);
          world.cast(slot, pred.state.x, pred.state.z);
        }
        const cast =
          slot !== null
            ? { slot: slot as Slot, x: aim.px, z: aim.pz, cid: ++castCid }
            : undefined;
        const attack = c.attack;
        const acid = attack ? ++attackCid : undefined;

        const msg: PlayerInput = {
          seq: ++seq,
          moveX: c.mx,
          moveZ: c.mz,
          aimX: c.ax,
          aimZ: c.az,
          cast,
          attack,
          acid,
          targetId: c.targetId ?? undefined,
          ...(wantInteract ? { interact: true } : {}),
        };
        pred.applyLocal(msg);
        net.send({
          t: 'input',
          seq: msg.seq,
          mx: msg.moveX,
          mz: msg.moveZ,
          ax: msg.aimX,
          az: msg.aimZ,
          atk: attack ? 1 : 0,
          ...(cast ? { cs: cast.slot, cx: cast.x, cz: cast.z, cc: cast.cid } : {}),
          ...(acid !== undefined ? { ac: acid } : {}),
          ...(c.targetId ? { at: c.targetId } : {}),
          ...(wantInteract ? { it: 1 as const } : {}),
        });
      }

      if (pred.consumeSwing()) {
        const kind = KITS[pred.state.kit]?.basic.kind ?? 'projectile';
        sfx.basic(kind, 0, 1, 2);
        world.attack(pred.state.kit);
        world.basicSwing(pred.state.kit, pred.state.x, pred.state.z, pred.state.yaw);
      }
    } else {
      input.takeCast();
      input.takeInteract();
    }

    if (pred.state.swapTicks > 0 && lastSwapTicks === 0) sfx.pickup();
    else if (
      lastSwapTicks > 0 &&
      pred.state.swapTicks === 0 &&
      pred.state.kit !== lastSelfKit
    ) {
      sfx.swapDone();
    }
    lastSwapTicks = pred.state.swapTicks;
    lastSelfKit = pred.state.kit;
    if (!pred.state.alive && wasAlive) sfx.death();
    wasAlive = pred.state.alive;
    if (zoneRadius > 0 && lastZoneRadius > 0 && zoneRadius !== lastZoneRadius) sfx.zone();
    if (zoneRadius > 0) lastZoneRadius = zoneRadius;

    pred.smooth(dt);
    const alpha = Math.min(1, acc / TICK_DT);
    const pose = pred.renderPose(alpha);
    trackFootsteps(pose.x, pose.z, live && pred.state.alive);
    world.setAim(pose.x, pose.z, aim.px, aim.pz, pred.state.alive);
    world.setAttackRange(pose.x, pose.z, c.range, c.ringOn);
    world.setLock(c.lockX, c.lockZ, c.lockOn);
    const effects = interp.sampleEffects(now);
    for (const [id, e] of effects) {
      if (e.owner === localId && e.cid !== undefined && pred.wasPredicted(e.cid)) {
        effects.delete(id);
      }
    }
    for (const [id, e] of pred.localEffectPoses()) effects.set(id, e);
    world.update(pose, remotes, effects, dt);
    updateSkillPreview(pose.x, pose.z, pred.state.kit, live && pred.state.alive, aim, aimSlot);
    if (now - minimapAt >= 100) {
      minimapAt = now;
      drawMinimap(pose, remotes);
    }
  } else {
    input.takeInteract();
    world.setAttackRange(0, 0, 0, false);
    world.setLock(0, 0, false);
    world.setSkillPreview(0, 0, 0, 0, 0, 0, 0, false);
    zoneWarnEl.classList.remove('on');
  }

  world.render();

  if (now - hudAt > 33) {
    hudAt = now;
    if (practice) updateHud(practice.player);
    else if (pred) updateHud(pred.state);
    updatePrompt();
    if (!practice && pred) {
      const s = pred.state;
      const outside = zoneActive && Math.hypot(s.x, s.z) > zoneRadius;
      sfx.setStorm(zoneActive ? (outside ? 1 : 0.12) : 0);
      zoneWarnEl.classList.toggle('on', live && s.alive && outside);
      if (live && s.alive && s.maxHp > 0 && s.hp / s.maxHp < 0.25) sfx.heartbeat();
    }
    if (now - metaAt > 100) {
      metaAt = now;
      updateMeta();
    }
  }

  schedule(frame);
}

function schedule(fn: (t: number) => void): void {
  if (uncapped) setTimeout(() => fn(performance.now()), 0);
  else requestAnimationFrame(fn);
}

schedule(frame);

console.log(`[client] tick ${TICK_RATE}Hz render ${uncapped ? 'uncapped' : 'vsync'}`);
