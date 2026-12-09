import { ARENA, KITS, TICK_DT, TICK_RATE, segmentBlocked } from '@is/sim';
import type { HitEvent, MapData, PlayerInput, PlayerState, Slot } from '@is/sim';
import type { LobbyMsg } from '@is/protocol';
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
let lobbyKey = '';
let lastSwapTicks = 0;
let wasAlive = true;
let lastZoneRadius = 0;
let barKit = '';
let heroSlots: SlotUi[] = [];
let allSlots: HTMLDivElement[] = [];
let metaAt = 0;
let lockId: string | null = null;

let practicePose: Pose = {
  x: 0,
  z: 0,
  yaw: 0,
  hp: 0,
  maxHp: 1,
  alive: false,
  shield: 0,
  domeTicks: 0,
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
  const p = new Prediction(msg.spawn, map, msg.kit);
  pred = p;
  buildBar(msg.kit);
  seq = 0;
  castCid = 0;
  lockId = null;
  live = true;
  lastSwapTicks = 0;
  wasAlive = true;
  lastZoneRadius = 0;
  sfx.start();
  if (isDev) window.__m0 = { net, pred: p, interp, world, sfx };
  console.log('[start]', msg.kit, msg.spawn);
};

net.onSnapshot = (msg) => {
  interp.push(msg, performance.now());
  alive = msg.alive;
  zoneRadius = msg.zone.radius;
  zoneNext = msg.zone.nextAt;
  world.setZone(zoneRadius);
  world.setLoot(msg.loot);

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
  if (self) pred.reconcile(self);
};

net.onEnd = (msg) => {
  live = false;
  const winner = msg.stats.find((s) => s.id === msg.winner);
  showEnd(winner?.name ?? null);
};

if (practice) initPractice(practice);
else net.connect();

function applyHitFx(hit: HitEvent, self: { x: number; z: number } | null): void {
  world.hit(hit.x, hit.z);
  spawnDamage(hit.amount, hit.x, hit.z);
  if (hit.basic && hit.sx !== undefined && hit.sz !== undefined) {
    world.tracer(hit.sx, hit.sz, hit.x, hit.z);
  }
  if (!self) return;
  const d = Math.hypot(hit.x - self.x, hit.z - self.z);
  const level = Math.max(0, 1 - d / 55);
  if (level > 0.05) {
    const p = world.project(hit.x, 1, hit.z);
    const pan = p ? Math.max(-0.8, Math.min(0.8, (p.x / innerWidth) * 2 - 1)) : 0;
    sfx.hit(pan, level);
  }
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
  buildBar('hoa_linh');
  hideOverlay();
  document.body.classList.add('practice');
  zoneEl.textContent = 'PHÒNG TẬP';
  aliveEl.style.display = 'none';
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

  practice.step(pin, dt);

  const ticks = practice.state.tick - tickBefore;
  if (ticks > 0) {
    if (pendingCast) {
      const expected = Math.max(0, castBefore - ticks);
      if (p.cd[pendingCast.slot] > expected) {
        sfx.cast(pendingCast.slot);
        world.cast(pendingCast.slot, p.x, p.z);
      }
      pendingCast = null;
    }
    if (c.attack && p.atkCd > Math.max(0, atkBefore - ticks)) {
      const kind = KITS[p.kit]?.basic.kind ?? 'projectile';
      sfx.basic(kind);
      world.attack(p.kit);
      if (kind === 'melee') world.swing(p.x, p.z);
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
  practicePose.kit = p.kit;

  world.setAim(p.x, p.z, aim.px, aim.pz, p.alive);
  world.update(practicePose, remotes, practice.effects(), dt);
  world.setAttackRange(p.x, p.z, c.range, c.ringOn);
  world.setLock(c.lockX, c.lockZ, c.lockOn);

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

function showEnd(winnerName: string | null): void {
  lobbyKey = '';
  overlay.style.display = 'flex';
  const panel = document.createElement('div');
  panel.className = 'panel';
  const title = document.createElement('h2');
  title.textContent = winnerName ? `${winnerName} thắng` : 'Không ai sống sót';
  const note = document.createElement('p');
  note.textContent = 'Trận mới sau 10 giây';
  panel.append(title, note);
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

  bottomEl.style.setProperty('--kit', KIT_ACCENT[kitId] ?? '#5aa9ff');
  emblemEl.innerHTML = icon(set.emblem);
  kitNameEl.textContent = kit.name;

  skillbarEl.innerHTML = '';
  heroSlots = [];
  allSlots = [];

  const entries: { key: string; glyph: string; role: string; cd: number | null }[] = [
    { key: 'LMB', glyph: set.basic, role: 'basic', cd: null },
    ...kit.abilities.map((a, i) => ({
      key: 'QERF'[i],
      glyph: set.skills[i],
      role: a.role,
      cd: i,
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
    skillbarEl.appendChild(el);
    allSlots.push(el);

    if (e.cd !== null) {
      heroSlots[e.cd] = {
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
  if (practice) {
    zoneEl.textContent = 'PHÒNG TẬP';
    aliveEl.textContent = '';
    debugEl.textContent =
      `fps ${fps.toFixed(0)}   practice   ${practice.player.kit}` +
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
    `pending ${pred ? pred.pending.length : 0}   seq ${seq}   players ${net.playerCount}` +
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
    const held = live && pred.state.alive && input.isAttacking();
    const aim = input.aim(pred.state, world.camera);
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
      let steps = 0;
      while (acc >= TICK_DT && steps < 4) {
        acc -= TICK_DT;
        steps++;

        const slot = input.takeCast();
        if (slot !== null) {
          sfx.cast(slot);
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
        });
      }

      if (pred.consumeSwing()) {
        const kind = KITS[pred.state.kit]?.basic.kind ?? 'projectile';
        sfx.basic(kind);
        world.attack(pred.state.kit);
        if (kind === 'melee') world.swing(pred.state.x, pred.state.z);
      }
    } else {
      input.takeCast();
    }

    if (pred.state.swapTicks > 0 && lastSwapTicks === 0) sfx.pickup();
    lastSwapTicks = pred.state.swapTicks;
    if (!pred.state.alive && wasAlive) sfx.death();
    wasAlive = pred.state.alive;
    if (zoneRadius > 0 && lastZoneRadius > 0 && zoneRadius !== lastZoneRadius) sfx.zone();
    if (zoneRadius > 0) lastZoneRadius = zoneRadius;

    pred.smooth(dt);
    const alpha = Math.min(1, acc / TICK_DT);
    const pose = pred.renderPose(alpha);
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
  } else {
    world.setAttackRange(0, 0, 0, false);
    world.setLock(0, 0, false);
  }

  world.render();

  if (now - hudAt > 33) {
    hudAt = now;
    if (practice) updateHud(practice.player);
    else if (pred) updateHud(pred.state);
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
