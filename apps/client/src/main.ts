import {
  ARENA,
  KITS,
  TICK_DT,
  TICK_RATE,
  abilityById,
  basicById,
  basicTiming,
  segmentBlocked,
} from '@is/sim';
import type {
  ActionEvent,
  HitEvent,
  LootItem,
  MapData,
  PlayerInput,
  PlayerState,
  Slot,
} from '@is/sim';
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
    __world?: World;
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
const statusRowEl = document.getElementById('statusRow') as HTMLDivElement;
const castBarEl = document.getElementById('castBar') as HTMLDivElement;
const castNameEl = document.getElementById('castName') as HTMLSpanElement;
const castFillEl = document.getElementById('castFill') as HTMLElement;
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
const mobileSkillEls = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-mslot]'));
const mobileBasicEl = document.getElementById('mBasic') as HTMLButtonElement;

const MINIMAP_SIZE = 180;

const TAG_LABEL: Record<string, string> = {
  poke: 'Cấu rỉa',
  cc: 'Khống chế',
  defense: 'Phòng thủ',
  burst: 'Sát thương lớn',
  mobility: 'Cơ động',
  sustain: 'Hồi phục',
};

const CAST_LABEL: Record<string, string> = {
  direction: 'Theo hướng',
  point: 'Chỉ định điểm',
  self: 'Tự thân',
  target: 'Khóa mục tiêu',
};

const PHASE_LABEL: Record<string, string> = {
  windup: 'tụ lực',
  active: 'ra đòn',
  recovery: 'thu chiêu',
};

function abilityTip(kitId: string, slot: number): string {
  const ability = KITS[kitId]?.abilities[slot];
  if (!ability) return '';
  const tags = ability.tags.map((tag) => TAG_LABEL[tag] ?? tag).join(' · ');
  const range = ability.range > 0 ? `${ability.range}m` : 'tự thân';
  return (
    `${ability.name} · ${tags}\n` +
    `${CAST_LABEL[ability.cast] ?? ability.cast} · Tầm ${range} · Hồi ${ability.cooldown}s\n` +
    ability.description
  );
}

function basicTip(kitId: string): string {
  const basic = KITS[kitId]?.basic;
  if (!basic) return '';
  const quick = basic.steps[0];
  const finisher = basic.steps[basic.steps.length - 1];
  return (
    `${basic.name} · Đánh thường · LMB / Space\n` +
    `Tầm ${basic.range}m · ${basic.steps.length - 1} nhịp ${quick.cycle}s · đòn cuối tụ lực ${finisher.timeline.windup}s\n` +
    basic.description
  );
}

/** Kit summary for the emblem and name. */
function kitTip(): string {
  const kit = KITS[barKit];
  if (!kit) return '';
  return `${kit.name}\nMáu ${kit.hp} · Công ${kit.atk} · Tốc ${kit.speed}`;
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

function bindKitTip(el: HTMLElement): void {
  el.addEventListener('pointerenter', () => showTip(kitTip(), el));
  el.addEventListener('pointerleave', hideTip);
}

bindKitTip(emblemEl);
bindKitTip(kitNameEl);

const world = new World(canvas);
const net = new Net();
const input = new Input(canvas);
const interp = new Interpolator();
const sfx = new Sfx();
const practice = isPractice ? new Practice(ARENA, 'tay_khong') : null;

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
let directCastAbility = '';
let directCastAt = 0;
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
let metaAt = 0;
let minimapAt = 0;
let lockId: string | null = null;
let lootItems: LootItem[] = [];
let actionQueue: QueuedAction[] = [];
let statusKey = '';
let wasCasting = false;
interface CastIntent {
  slot: Slot;
  x: number;
  z: number;
  targetId: string | null;
}

let pendingCast: CastIntent | null = null;

interface CastPlan {
  slot: Slot;
  x: number;
  z: number;
  targetId?: string;
}

interface CastStep {
  plan: CastPlan | null;
  chase: { x: number; z: number } | null;
  /** True means the intent is hopeless and should be dropped. */
  done: boolean;
}

let practicePose: Pose = {
  x: 0,
  z: 0,
  yaw: 0,
  hp: 0,
  maxHp: 1,
  alive: false,
  shield: 0,
  kit: '',
  dr: false,
  wounded: false,
  slowed: false,
  evading: false,
  stunned: false,
  rooted: false,
  combo: 0,
  cast: null,
};
let practiceLog: { name: string; amount: number }[] = [];
let practiceRecents: { t: number; amount: number }[] = [];
let practiceTotal = 0;
let practiceHits = 0;
let practiceUiAt = 0;
let hitboxOn = false;

const castFireAt = new Map<string, number>();

function fireLocalCast(
  kind: 'cast' | 'basic',
  ability: string,
  slot: number,
  combo: number,
  x: number,
  z: number,
  yaw: number,
): void {
  // Reconcile can resurrect a cast the local replay already finished; never
  // play the same trigger twice inside one cast window.
  const key = `${kind}:${slot}:${ability}`;
  const now = performance.now();
  const windup = kind === 'cast' ? (abilityById(ability)?.timeline.windup ?? 0) : 0;
  const dedupe = kind === 'basic' ? 120 : Math.max(400, (windup + 0.3) * 1000);
  if (now - (castFireAt.get(key) ?? -1e9) < dedupe) return;
  castFireAt.set(key, now);

  if (kind === 'basic') {
    const basic = basicById(ability);
    const step =
      basic && basic.hits.length > 0
        ? ((combo % basic.hits.length) + basic.hits.length) % basic.hits.length
        : 0;
    const finisher = basic ? step === basic.hits.length - 1 : false;
    const fxDelay = basic && finisher ? basicTiming(basic, step).timeline.windup * 1000 : 0;
    world.basicAt(ability, x, z, yaw, combo, fxDelay);
    sfx.basic(ability, 0, 1, finisher);
  } else {
    world.castAt(ability, x, z, yaw);
    sfx.skill(ability, 0, 1);
  }
}

function fireStarted(kind: 'cast' | 'basic', ability: string, slot: number, combo: number, p: PlayerState): void {
  wasCasting = true;
  const cast = p.cast;
  const yaw = cast ? Math.atan2(cast.dx, cast.dz) : p.yaw;
  fireLocalCast(kind, ability, slot, combo, p.x, p.z, yaw);
}

/**
 * Fallback for casts the local replay cannot resolve (target casts have no
 * remote players in the prediction): fire once when a cast first appears in
 * state and let the null gap re-arm it for the next one.
 */
function detectLocalCast(p: PlayerState): void {
  if (!p.cast) {
    wasCasting = false;
    return;
  }
  if (wasCasting) return;
  wasCasting = true;
  const cast = p.cast;
  // A target cast was already played optimistically on release; the server
  // echo must not replay the same windup.
  if (
    cast.slot !== -1 &&
    cast.ability === directCastAbility &&
    performance.now() - directCastAt < 2000
  ) {
    return;
  }
  fireLocalCast(
    cast.slot === -1 ? 'basic' : 'cast',
    cast.ability,
    cast.slot,
    cast.slot === -1 ? cast.step : 0,
    p.x,
    p.z,
    Math.atan2(cast.dx, cast.dz),
  );
}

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
  pendingCast = null;
  wasCasting = false;
  castFireAt.clear();
  clearPrompt();
  const p = new Prediction(msg.spawn, map, msg.kit);
  pred = p;
  buildBar(msg.kit);
  seq = 0;
  castCid = 0;
  attackCid = 0;
  directCastAbility = '';
  directCastAt = 0;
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
  if (isDev) window.__world = world;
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
    if (r.owner !== localId) continue;
    pred.removePredicted(r.cid);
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
  pendingCast = null;
  actionQueue.length = 0;
  clearPrompt();
  zoneActive = false;
  sfx.setStorm(0);
  if (msg.winner === localId) sfx.victory();
  else sfx.defeat();
  showEnd(msg.winner, msg.stats);
};

function spawnDamage(amount: number, x: number, z: number): void {
  spawnFloater(String(amount), x, z, 'dmg');
}

function spawnFloater(text: string, x: number, z: number, cls: string): void {
  const p = world.project(x, 1.6, z);
  if (!p) return;
  if (p.x < -80 || p.x > innerWidth + 80 || p.y < -80 || p.y > innerHeight + 80) return;

  const el = document.createElement('div');
  el.className = cls;
  el.textContent = text;
  el.style.left = `${p.x}px`;
  el.style.top = `${p.y}px`;
  floaters.appendChild(el);
  window.setTimeout(() => el.remove(), 750);
}

function applyHitFx(hit: HitEvent, self: { x: number; z: number } | null): void {
  if (hit.evaded) {
    world.evadeFx(hit.x, hit.z);
  } else {
    world.hitAt(hit.x, hit.z, hit.ability ?? null, false, hit.sx, hit.sz, !!hit.heavy, hit.step);
    spawnDamage(hit.amount, hit.x, hit.z);
  }
  if (!self || hit.evaded) return;
  const d = Math.hypot(hit.x - self.x, hit.z - self.z);
  const level = Math.max(0, 1 - d / 55);
  if (level > 0.05) {
    const p = world.project(hit.x, 1, hit.z);
    const pan = p ? Math.max(-0.8, Math.min(0.8, (p.x / innerWidth) * 2 - 1)) : 0;
    if (hit.basic) sfx.impact(hit.ability ?? '', pan, level, !!hit.heavy);
    else sfx.hit(pan, level);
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
    g.fillStyle = KIT_ACCENT[item.kit] ?? '#cfe4ff';
    g.fillRect((item.x / m.size + 0.5) * s - 2, (item.z / m.size + 0.5) * s - 2, 4, 4);
  }

  for (const p of remotes.values()) {
    if (!p.alive) continue;
    g.fillStyle = KIT_ACCENT[p.kit] ?? '#cfe4ff';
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
 * Hold-to-aim preview: range ring plus the point/target/locked shape of the
 * held ability. Hides itself when nothing is held or the local player is dead.
 */
function updateCastPreview(
  x: number,
  z: number,
  kit: string,
  aliveNow: boolean,
  aim: Aim,
  slot: number | null,
  target: Pose | undefined,
): void {
  const ability = aliveNow && slot !== null ? KITS[kit]?.abilities[slot] : undefined;
  if (!ability) {
    world.setCastPreview(null, x, z, x, z, aim.dx, aim.dz);
    return;
  }

  let tx = aim.px;
  let tz = aim.pz;
  if (ability.cast === 'self') {
    tx = x;
    tz = z;
  } else if (target && target.alive) {
    tx = target.x;
    tz = target.z;
  }

  let dx = tx - x;
  let dz = tz - z;
  const d = Math.hypot(dx, dz);
  if (ability.cast !== 'self' && d > ability.range && d > 1e-4) {
    dx = (dx / d) * ability.range;
    dz = (dz / d) * ability.range;
    tx = x + dx;
    tz = z + dz;
  }
  if (d > 1e-4) {
    dx /= d;
    dz /= d;
  } else {
    dx = aim.dx;
    dz = aim.dz;
  }
  world.setCastPreview(ability, x, z, tx, tz, dx, dz);
}

interface QueuedAction {
  at: number;
  action: ActionEvent;
}

const ACTION_DELAY_MS = 100;
const PICKUP_RANGE = 1.2;

function queueActions(msg: SnapshotMsg, now: number): void {
  for (const action of msg.actions) {
    if (action.owner === localId) continue;
    const owner = msg.players.find((p) => p.id === action.owner);
    if (!owner) continue;
    actionQueue.push({ at: now + ACTION_DELAY_MS, action });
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

    world.remoteAction(action.owner, action.ability, action.kind, action.step);
    const cue = remoteCue(action.x, action.z);
    if (!cue) continue;
    if (action.kind === 'basic') sfx.basic(action.ability, cue.pan, cue.level, action.step === 3);
    else sfx.skill(action.ability, cue.pan, cue.level);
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
const CAST_SLACK = 0.4;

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
  if (
    lockPose &&
    (!lockPose.alive || Math.hypot(lockPose.x - self.x, lockPose.z - self.z) > LOCK_RANGE)
  ) {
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

function nearestTarget(
  self: PlayerState,
  remotes: Map<string, Pose>,
  maxRange: number,
  mapData: MapData,
): string | null {
  let best: string | null = null;
  let bestD = Infinity;
  for (const [id, p] of remotes) {
    if (id === self.id || !p.alive) continue;
    const d = Math.hypot(p.x - self.x, p.z - self.z);
    if (d > maxRange || d >= bestD) continue;
    if (segmentBlocked(self.x, self.z, p.x, p.z, mapData)) continue;
    best = id;
    bestD = d;
  }
  return best;
}

function makeCastIntent(
  slot: Slot,
  aim: Aim,
  lock: string | null,
  self: PlayerState,
  remotes: Map<string, Pose>,
  mapData: MapData,
  drag: boolean,
): CastIntent {
  const ability = KITS[self.kit]?.abilities[slot];
  let targetId = ability?.cast === 'target' ? lock : null;
  let x = aim.px;
  let z = aim.pz;

  // Tap-to-cast: snap to the nearest visible living enemy inside the skill's
  // range. A drag keeps the mouse aim untouched.
  if (ability && !drag && ability.cast !== 'self') {
    const autoId = nearestTarget(self, remotes, ability.range, mapData);
    const auto = autoId ? remotes.get(autoId) : undefined;
    if (auto) {
      x = auto.x;
      z = auto.z;
      if (ability.cast === 'target') targetId = autoId;
    }
  }

  if (ability?.cast === 'target') {
    const locked = targetId ? remotes.get(targetId) : undefined;
    if (!locked || !locked.alive) {
      targetId = nearestTarget(self, remotes, ability.range + ATTACK_LEASH, mapData);
    }
    const target = targetId ? remotes.get(targetId) : undefined;
    if (target) {
      x = target.x;
      z = target.z;
    }
  }

  if (targetId) {
    const target = remotes.get(targetId);
    if (!target || !target.alive) targetId = null;
  }

  return { slot, x, z, targetId };
}

/**
 * Decides whether a queued skill can fire now, should chase its locked target
 * first, or has to wait for the current cast/GCD to finish.
 */
function stepCastIntent(
  self: PlayerState,
  intent: CastIntent,
  remotes: Map<string, Pose>,
  mapData: MapData,
): CastStep {
  const ability = KITS[self.kit]?.abilities[intent.slot];
  if (!ability) return { plan: null, chase: null, done: true };
  if (!self.alive || self.swapTicks > 0 || self.stunTicks > 0) {
    return { plan: null, chase: null, done: true };
  }
  if (self.cd[intent.slot] > 0) return { plan: null, chase: null, done: true };
  if (self.gcdTicks > 0) return { plan: null, chase: null, done: false };
  // A skill may cancel the recovery tail of a basic swing.
  if (self.cast !== null && !(self.cast.slot === -1 && self.cast.phase === 'recovery')) {
    return { plan: null, chase: null, done: false };
  }

  const targetPose = intent.targetId ? remotes.get(intent.targetId) : undefined;
  const target = targetPose && targetPose.alive ? targetPose : undefined;
  if (ability.cast === 'target' && !target) return { plan: null, chase: null, done: true };

  if (ability.cast === 'self') {
    return {
      plan: { slot: intent.slot, x: self.x, z: self.z },
      chase: null,
      done: false,
    };
  }

  const tx = target ? target.x : intent.x;
  const tz = target ? target.z : intent.z;
  const dx = tx - self.x;
  const dz = tz - self.z;
  const d = Math.hypot(dx, dz);

  const reach =
    ability.cast === 'target' ? Math.max(0.5, ability.range - 0.75) : ability.range + CAST_SLACK;
  if (target && d > reach) {
    if (!segmentBlocked(self.x, self.z, target.x, target.z, mapData)) {
      if (self.rootTicks > 0) return { plan: null, chase: null, done: true };
      return { plan: null, chase: { x: dx / d, z: dz / d }, done: false };
    }
  }

  let px = tx;
  let pz = tz;
  if (d > ability.range && d > 1e-4) {
    px = self.x + (dx / d) * ability.range;
    pz = self.z + (dz / d) * ability.range;
  }
  return {
    plan: {
      slot: intent.slot,
      x: px,
      z: pz,
      targetId: ability.cast === 'target' ? intent.targetId ?? undefined : undefined,
    },
    chase: null,
    done: false,
  };
}

function initPractice(p: Practice): void {
  map = ARENA;
  world.buildMap(ARENA);
  world.setLocalId('you');
  world.setLoot([]);
  world.setZone(0);
  world.setHitboxDebug(false);
  actionQueue.length = 0;
  lootItems = [];
  zoneActive = false;
  pendingCast = null;
  wasCasting = false;
  castFireAt.clear();
  lastFootX = p.player.x;
  lastFootZ = p.player.z;
  lastFootAlive = true;
  clearPrompt();
  buildBar(p.player.kit);
  hideOverlay();
  document.body.classList.add('practice');
  zoneEl.textContent = 'PHÒNG TẬP';
  aliveEl.style.display = 'none';
  sfx.setAmbient(0.08);
  sfx.setStorm(0);
  if (isDev) {
    window.__practice = p;
    window.__world = world;
  }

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

  const noCdBtn = document.getElementById('pNoCd') as HTMLButtonElement | null;
  const benchBtn = document.getElementById('pBench') as HTMLButtonElement | null;
  const hitboxBtn = document.getElementById('pHitbox') as HTMLButtonElement | null;

  const syncToggles = () => {
    noCdBtn?.classList.toggle('on', p.isNoCooldown());
    benchBtn?.classList.toggle('on', p.isBenchmark());
    hitboxBtn?.classList.toggle('on', hitboxOn);
  };

  const toggleNoCd = () => {
    p.setNoCooldown(!p.isNoCooldown());
    syncToggles();
  };
  const toggleBench = () => {
    p.setBenchmark(!p.isBenchmark());
    syncToggles();
  };
  const toggleHitbox = () => {
    hitboxOn = !hitboxOn;
    world.setHitboxDebug(hitboxOn);
    syncToggles();
  };

  const bind = (id: string, fn: () => void) => {
    document.getElementById(id)?.addEventListener('click', () => {
      fn();
      sfx.ui();
      practiceUiAt = 0;
      updatePracticePanel();
    });
  };
  if (noCdBtn) {
    noCdBtn.addEventListener('click', () => {
      toggleNoCd();
      sfx.ui();
      practiceUiAt = 0;
    });
  }
  if (benchBtn) {
    benchBtn.addEventListener('click', () => {
      toggleBench();
      sfx.ui();
      practiceUiAt = 0;
      updatePracticePanel();
    });
  }
  if (hitboxBtn) {
    hitboxBtn.addEventListener('click', () => {
      toggleHitbox();
      sfx.ui();
    });
  }
  bind('pHeal', () => p.heal());
  bind('pResetDummies', () => p.respawnDummies());
  syncToggles();

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (e.code === 'KeyT') toggleNoCd();
    else if (e.code === 'KeyH') p.heal();
    else if (e.code === 'KeyG') p.respawnDummies();
    else if (e.code === 'KeyB') toggleHitbox();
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
  const p = practice.player;
  let castLine = '';
  if (p.cast) {
    const name =
      p.cast.slot === -1
        ? basicById(p.cast.ability)?.name ?? p.cast.ability
        : abilityById(p.cast.ability)?.name ?? p.cast.ability;
    castLine = `\nPha     ${name} · ${PHASE_LABEL[p.cast.phase] ?? p.cast.phase} (${p.cast.ticks}t)`;
  }
  pStatsEl.textContent =
    `DPS 5s   ${dps.toFixed(0)}\n` + `Tổng ST  ${Math.round(practiceTotal)}\n` + `Số đòn   ${practiceHits}` + castLine;

  const lines: HTMLDivElement[] = [];
  for (let i = practiceLog.length - 1; i >= 0; i--) {
    const h = practiceLog[i];
    const el = document.createElement('div');
    el.textContent = `${h.name} ${h.amount}`;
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

  const held = input.attackIntent() && p.alive;
  const c = resolveCombat(p, remotes, ARENA, move, aim, held, lockId, cycle);
  lockId = c.lockId;

  const picked = input.takeCast();
  if (picked !== null && p.alive) {
    pendingCast = makeCastIntent(picked.slot as Slot, aim, c.lockId, p, remotes, ARENA, picked.drag);
  }

  let castPlan: CastPlan | null = null;
  if (pendingCast) {
    const step = stepCastIntent(p, pendingCast, remotes, ARENA);
    if (step.plan) {
      castPlan = step.plan;
      pendingCast = null;
    } else if (step.chase) {
      c.mx = step.chase.x;
      c.mz = step.chase.z;
      c.ax = step.chase.x;
      c.az = step.chase.z;
      c.attack = false;
    } else if (step.done) {
      pendingCast = null;
    }
  }
  if (pendingCast) c.attack = false;

  const pin: PlayerInput = {
    seq: 0,
    moveX: c.mx,
    moveZ: c.mz,
    aimX: c.ax,
    aimZ: c.az,
    attack: c.attack,
  };
  if (castPlan) {
    pin.cast = {
      slot: castPlan.slot,
      x: castPlan.x,
      z: castPlan.z,
      targetId: castPlan.targetId,
    };
  }
  if (c.attack && c.targetId !== null) pin.targetId = c.targetId;
  if (interact) pin.interact = true;

  practice.step(pin, dt);
  detectLocalCast(p);

  for (const action of practice.drainActions()) {
    if (action.owner === p.id) continue;
    world.remoteAction(action.owner, action.ability, action.kind, action.step);
  }

  for (const hit of practice.drainHits()) {
    applyHitFx(hit, p);
    if (hit.evaded) continue;
    practiceTotal += hit.amount;
    practiceHits++;
    practiceRecents.push({ t: now, amount: hit.amount });
    const name = hit.ability ? abilityById(hit.ability)?.name ?? hit.ability : 'chiêu';
    practiceLog.push({ name: hit.basic ? 'đánh thường' : name, amount: hit.amount });
    if (practiceLog.length > 6) practiceLog.shift();
  }
  while (practiceRecents.length > 0 && now - practiceRecents[0].t > 5000) {
    practiceRecents.shift();
  }

  const view = practice.renderPosition();
  practicePose.x = view.x;
  practicePose.z = view.z;
  practicePose.yaw = view.yaw;
  practicePose.hp = p.hp;
  practicePose.maxHp = p.maxHp;
  practicePose.alive = p.alive;
  practicePose.shield = p.shield;
  practicePose.kit = p.kit;
  practicePose.dr = p.drTicks > 0;
  practicePose.wounded = p.woundedTicks > 0;
  practicePose.slowed = p.slowTicks > 0;
  practicePose.evading = p.evadeTicks > 0;
  practicePose.stunned = p.stunTicks > 0;
  practicePose.rooted = p.rootTicks > 0;
  practicePose.combo = p.combo;
  practicePose.cast = p.cast
    ? {
        ability: p.cast.ability,
        slot: p.cast.slot,
        phase: p.cast.phase,
        ticks: p.cast.ticks,
        step: p.cast.step,
        x: p.cast.x,
        z: p.cast.z,
        dx: p.cast.dx,
        dz: p.cast.dz,
      }
    : null;
  trackFootsteps(p.x, p.z, p.alive);

  world.setAim(view.x, view.z, aim.px, aim.pz, p.alive);
  world.update(practicePose, remotes, practice.effects(), dt);
  world.setAttackRange(view.x, view.z, c.range, c.ringOn);
  world.setLock(c.lockX, c.lockZ, c.lockOn);
  const previewTargetId = pendingCast?.targetId ?? c.lockId;
  const previewTarget = previewTargetId ? remotes.get(previewTargetId) : undefined;
  updateCastPreview(
    view.x,
    view.z,
    p.kit,
    p.alive,
    aim,
    pendingCast?.slot ?? aimSlot,
    previewTarget,
  );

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
  // The roster only changes the player count; the countdown updates in place.
  const stateKey = `${msg.state}|${msg.players.length}`;
  if (stateKey !== lobbyKey) {
    lobbyKey = stateKey;
    overlay.style.display = 'flex';
    hideTip();

    overlay.innerHTML =
      `<div class="panel"><h2>Vào trận</h2>` +
      `<p data-role="status"></p>` +
      `<p class="dim">Bắt đầu tay không — nhặt vũ khí trên bản đồ · ${msg.players.length} người trong phòng · tối đa 20</p></div>`;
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
  el: HTMLElement;
  cd: HTMLElement;
  text: HTMLElement;
  wasCooling: boolean;
}

interface SlotRef {
  ui: SlotUi;
  basic: boolean;
  index: number;
}

let slotRefs: SlotRef[] = [];

function makeSlotUi(el: HTMLElement): SlotUi {
  return {
    el,
    cd: el.querySelector('.cd, .mcd') as HTMLElement,
    text: el.querySelector('.cdt, .mcdt') as HTMLElement,
    wasCooling: false,
  };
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
  slotRefs = [];

  const entries: { key: string; glyph: string; role: string; slot: number | null }[] = [
    { key: 'LMB', glyph: set.basic, role: 'basic', slot: null },
    ...kit.abilities.map((a, i) => ({
      key: String(i + 1),
      glyph: set.skills[i],
      role: a.tags[0] ?? 'burst',
      slot: i,
    })),
  ];

  for (const e of entries) {
    const el = document.createElement('div');
    el.className = 'slot';
    el.dataset.key = e.key;
    el.innerHTML =
      `<div class="ic">${icon(e.glyph)}</div>` +
      `<div class="gcd"></div><div class="cd"></div><div class="cdt"></div>` +
      `<div class="key">${e.key}</div>` +
      `<div class="role ${e.role}"></div>`;
    const tip = e.slot === null ? basicTip(kitId) : abilityTip(kitId, e.slot);
    el.addEventListener('pointerenter', () => showTip(tip, el));
    el.addEventListener('pointerleave', hideTip);
    skillbarEl.appendChild(el);
    slotRefs.push({ ui: makeSlotUi(el), basic: e.slot === null, index: e.slot ?? 0 });
  }

  mobileBasicEl.innerHTML =
    `<span class="mic">${icon(set.basic)}</span><span class="mk">ĐÁNH</span>` +
    `<i class="mcd"></i><b class="mcdt"></b>`;
  slotRefs.push({ ui: makeSlotUi(mobileBasicEl), basic: true, index: 0 });

  for (let i = 0; i < mobileSkillEls.length; i++) {
    const el = mobileSkillEls[i];
    if (!kit.abilities[i]) {
      el.style.display = 'none';
      continue;
    }
    el.style.display = '';
    el.innerHTML =
      `<span class="mic">${icon(set.skills[i])}</span><span class="mk">${i + 1}</span>` +
      `<i class="mcd"></i><b class="mcdt"></b>`;
    slotRefs.push({ ui: makeSlotUi(el), basic: false, index: i });
  }
}

function updateSlot(ui: SlotUi, ticks: number, cooldown: number, gcd: boolean): void {
  const cooling = ticks > 0;
  if (cooling) {
    const full = Math.max(1, Math.ceil(cooldown * TICK_RATE));
    const p = Math.min(100, (ticks / full) * 100);
    ui.el.classList.add('cooling');
    ui.cd.style.setProperty('--p', `${p.toFixed(1)}%`);
    const sec = ticks * TICK_DT;
    ui.text.textContent = sec >= 10 ? String(Math.ceil(sec)) : sec.toFixed(1);
  } else {
    ui.el.classList.remove('cooling');
  }

  if (ui.wasCooling && !cooling && ui.el.classList.contains('slot')) {
    ui.el.classList.remove('ready');
    void ui.el.offsetWidth;
    ui.el.classList.add('ready');
  }
  ui.wasCooling = cooling;
  ui.el.classList.toggle('gcd', gcd);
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

  for (const ref of slotRefs) {
    if (ref.basic) {
      // The basic cycle is a rhythm, not a cooldown: never show a sweep/timer.
      updateSlot(ref.ui, 0, 1, false);
    } else {
      updateSlot(ref.ui, s.cd[ref.index], kit.abilities[ref.index].cooldown, s.gcdTicks > 0);
    }
    ref.ui.el.classList.toggle('dead', !s.alive);
  }

  const cast = s.cast;
  if (cast) {
    const def = cast.slot === -1 ? basicById(cast.ability) : abilityById(cast.ability);
    const timeline = def
      ? 'steps' in def
        ? basicTiming(def, cast.step ?? 0).timeline
        : def.timeline
      : undefined;
    const sec =
      cast.phase === 'windup'
        ? timeline?.windup ?? 0
        : cast.phase === 'active'
          ? timeline?.active ?? 0
          : timeline?.recovery ?? 0;
    const total = Math.max(1, Math.ceil(sec * TICK_RATE));
    const progress = 1 - Math.min(1, cast.ticks / total);
    castBarEl.classList.add('on');
    castNameEl.textContent = `${def?.name ?? cast.ability} · ${PHASE_LABEL[cast.phase] ?? cast.phase}`;
    castFillEl.style.width = `${Math.max(0, Math.min(100, progress * 100)).toFixed(1)}%`;
  } else {
    castBarEl.classList.remove('on');
  }

  const chips: string[] = [];
  if (s.shield > 0) chips.push(`<span class="status shield">Khiên ${Math.ceil(s.shield)}</span>`);
  if (s.woundedTicks > 0) chips.push('<span class="status wounded">Bị thương</span>');
  if (s.slowTicks > 0) {
    chips.push(`<span class="status slow">Chậm ${Math.round(s.slowPct * 100)}%</span>`);
  }
  if (s.evadeTicks > 0) {
    chips.push(`<span class="status evade">Né ${Math.round(s.evadePct * 100)}%</span>`);
  }
  if (s.drTicks > 0) chips.push(`<span class="status dr">Giảm ${Math.round(s.drPct * 100)}%</span>`);
  const key = chips.join('');
  if (key !== statusKey) {
    statusKey = key;
    statusRowEl.innerHTML = key;
  }

  deadEl.classList.toggle('on', !s.alive);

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
    const held = live && pred.state.alive && input.attackIntent();
    const aim = input.aim(pred.state, world.camera);
    const aimSlot = input.aimingSlot();
    const c = resolveCombat(pred.state, remotes, map, input.move(), aim, held, lockId, cycle);
    lockId = c.lockId;

    const picked = input.takeCast();
    if (picked !== null && live && pred.state.alive) {
      pendingCast = makeCastIntent(
        picked.slot as Slot,
        aim,
        c.lockId,
        pred.state,
        remotes,
        map,
        picked.drag,
      );
    }

    if (live && pred.state.alive) {
      acc += dt;
      let steps = 0;
      while (acc >= TICK_DT && steps < 4) {
        acc -= TICK_DT;
        steps++;
        const wantInteract = input.takeInteract();
        const self = pred.state;

        let castPlan: CastPlan | null = null;
        if (pendingCast) {
          const step = stepCastIntent(self, pendingCast, remotes, map);
          if (step.plan) {
            castPlan = step.plan;
            pendingCast = null;
          } else if (step.chase) {
            c.mx = step.chase.x;
            c.mz = step.chase.z;
            c.ax = step.chase.x;
            c.az = step.chase.z;
            c.attack = false;
          } else if (step.done) {
            pendingCast = null;
          }
        }
        if (pendingCast) c.attack = false;

        const cast = castPlan
          ? {
              slot: castPlan.slot,
              x: castPlan.x,
              z: castPlan.z,
              cid: ++castCid,
              ...(castPlan.targetId ? { targetId: castPlan.targetId } : {}),
            }
          : undefined;
        if (cast) {
          c.attack = false;
          const ability = KITS[pred.state.kit]?.abilities[cast.slot];
          if (ability?.cast === 'target') {
            // The prediction cannot resolve target casts (no remote players),
            // so start their animation and VFX here; the server decides the hit.
            const yaw = Math.atan2(cast.x - self.x, cast.z - self.z);
            directCastAbility = ability.id;
            directCastAt = performance.now();
            fireLocalCast('cast', ability.id, cast.slot, 0, self.x, self.z, yaw);
          }
        }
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

        const started = pred.applyLocal(msg);
        if (started) {
          fireStarted(started.kind, started.ability, started.slot, started.combo, pred.state);
        }
        net.send({
          t: 'input',
          seq: msg.seq,
          mx: msg.moveX,
          mz: msg.moveZ,
          ax: msg.aimX,
          az: msg.aimZ,
          atk: attack ? 1 : 0,
          ...(cast ? { cs: cast.slot, cx: cast.x, cz: cast.z, cc: cast.cid } : {}),
          ...(cast && cast.targetId ? { ct: cast.targetId } : {}),
          ...(acid !== undefined ? { ac: acid } : {}),
          ...(attack && c.targetId ? { at: c.targetId } : {}),
          ...(wantInteract ? { it: 1 as const } : {}),
        });
      }
    } else {
      input.takeCast();
      input.takeInteract();
      pendingCast = null;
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
    detectLocalCast(pred.state);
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
    const previewTargetId = pendingCast?.targetId ?? c.lockId;
    const previewTarget = previewTargetId ? remotes.get(previewTargetId) : undefined;
    updateCastPreview(
      pose.x,
      pose.z,
      pred.state.kit,
      live && pred.state.alive,
      aim,
      pendingCast?.slot ?? aimSlot,
      previewTarget,
    );
    if (now - minimapAt >= 100) {
      minimapAt = now;
      drawMinimap(pose, remotes);
    }
  } else {
    input.takeCast();
    input.takeInteract();
    world.setAttackRange(0, 0, 0, false);
    world.setLock(0, 0, false);
    world.setCastPreview(null, 0, 0, 0, 0, 0, 1);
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

if (practice) initPractice(practice);
else net.connect();

schedule(frame);

console.log(`[client] tick ${TICK_RATE}Hz render ${uncapped ? 'uncapped' : 'vsync'}`);
