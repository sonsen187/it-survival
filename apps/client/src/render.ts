import * as THREE from 'three';
import {
  TICK_RATE,
  abilityById,
  basicById,
  basicTiming,
  type AbilityDef,
  type BasicDef,
  type LootItem,
  type MapData,
} from '@is/sim';
import type { EffectPose, Pose } from './predict';
import {
  Beams,
  Flashes,
  GroundFx,
  Particles,
  Shockwaves,
  Strips,
  crackTexture,
  ringTexture,
  runeTexture,
  sectorGeometry,
  silhouetteTexture,
  softTexture,
  textTexture,
  wallTexture,
} from './vfx';
import { CharacterLibrary, KIT_MODEL, KIT_WEAPON, type WeaponKind } from './characters';

type CastDef = AbilityDef | BasicDef;

interface AnimState {
  mixer: THREE.AnimationMixer;
  /** Every clip in the shared wuxia set, keyed by name. */
  oneShots: Map<string, THREE.AnimationAction>;
  /** Locomotion loops, backed by actions from `oneShots`. */
  loops: Map<string, THREE.AnimationAction>;
  death: THREE.AnimationAction | null;
  loopAction: THREE.AnimationAction | null;
  /** True while a one-shot owns the pose and the loop is faded out. */
  loopOut: boolean;
  oneShot: THREE.AnimationAction | null;
  dead: boolean;
  lastX: number;
  lastZ: number;
  lastT: number;
  velX: number;
  velZ: number;
  moveClip: string;
  moveAt: number;
  animScale: number;
  yaw: number;
  lean: number;
  /** Feet-on-ground offset applied to the model root. */
  baseY: number;
  castAbility: string;
  castPhase: string;
  castClip: string;
  spinAngle: number;
}

interface SwingTip {
  obj: THREE.Object3D;
  at: number;
  x: number;
  y: number;
  z: number;
  lx: number;
  ly: number;
  lz: number;
}

interface PlayerVisual {
  group: THREE.Group;
  body?: THREE.Mesh;
  nose?: THREE.Mesh;
  barIndex: number;
  barY: number;
  headY: number;
  shield: THREE.Mesh;
  bell: THREE.Mesh;
  bellRim: THREE.Mesh;
  phantoms: THREE.Group;
  whirl?: THREE.Group;
  hammerRig?: {
    holder: THREE.Group;
    prop: THREE.Group;
    side: 1 | -1;
    restHolder: THREE.Euler;
    restProp: THREE.Euler;
    restPos: THREE.Vector3;
  }[];
  shadowIndex: number;
  ring?: THREE.Mesh;
  statusRing: THREE.Mesh;
  tRing: THREE.Mesh;
  tRingMat: THREE.MeshBasicMaterial;
  tSector: THREE.Mesh;
  tSectorMat: THREE.MeshBasicMaterial;
  tLine: THREE.Mesh;
  tLineMat: THREE.MeshBasicMaterial;
  model?: THREE.Group;
  anim?: AnimState;
  fallback: boolean;
  kit: string;
  shieldWas: number;
  domeWas: boolean;
  evadeWas: boolean;
  /** True after a hammer leap reaches its airborne active phase. */
  leapAir: boolean;
  /** Unit cast direction saved for the forward landing smash. */
  leapDx: number;
  leapDz: number;
  castPhase: string;
  lastCastAbility: string;
  castFxAbility: string;
  castFxAt: number;
  sustainT: number;
  combo: number;
  /** Sword blade tip marker; drives the bone-accurate swing trail. */
  swingOn: boolean;
  swingTips: SwingTip[];
  trailCore: number;
  trailGlow: number;
  deliverySword?: THREE.Group;
  deliveryBlade?: THREE.Group;
  deliveryMode: 'rise' | 'drop' | '';
  statusText: THREE.Sprite;
  statusTextMat: THREE.SpriteMaterial;
  statusLabel: string;
  flashFx: THREE.Sprite;
  flashMat: THREE.SpriteMaterial;
  flashUntil: number;
  flashDur: number;
  knockX: number;
  knockZ: number;
  knockAt: number;
  drunkAura: THREE.Mesh;
}

interface EffectVisual {
  id: number;
  root: THREE.Group;
  ability: string;
  kind: 'projectile' | 'burst' | 'field';
  color: number;
  x: number;
  z: number;
  px: number;
  pz: number;
  vx: number;
  vz: number;
  radius: number;
  delay: number;
  initialDelay: number;
  /** Basic combo step (0..3) that spawned this effect; absent for skills. */
  step?: number;
  trail: number;
  impacted: boolean;
  late: boolean;
  /** Optional inset for field rune discs. */
  radiusScale?: number;
  mesh: THREE.Object3D | null;
  sprites: THREE.Sprite[] | null;
  wings: THREE.Mesh[] | null;
}

interface Ghost {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  born: number;
  life: number;
}

interface Coil {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  born: number;
  life: number;
  y: number;
}

interface SwordSlash {
  root: THREE.Group;
  sword: THREE.Group;
  mats: THREE.MeshBasicMaterial[];
  born: number;
  life: number;
  x: number;
  y: number;
  z: number;
  dx: number;
  dz: number;
  travel: number;
  scale: number;
  yaw: number;
  color: number;
}

interface Floater {
  sprite: THREE.Sprite;
  born: number;
  life: number;
  vy: number;
}

interface Flutter {
  sprite: THREE.Sprite;
  born: number;
  life: number;
  ox: number;
  oy: number;
  oz: number;
  phase: number;
}

interface Travel {
  group: THREE.Group;
  ox: number;
  oz: number;
  dx: number;
  dz: number;
  distance: number;
  born: number;
  life: number;
  px: number;
  pz: number;
}

const KIT_ACCENT: Record<string, number> = {
  thai_hu_kiem_tong: 0x3aa8ff,
  ham_son_chuy_mon: 0xf2b632,
  xich_diem_long_bang: 0xff6a1f,
  tay_khong: 0xc9a227,
};

/** Full-body locomotion loops from the wuxia animation set. */
const LOOP_CLIPS: Record<string, true> = {
  Idle_Loop: true,
  Jog_Fwd_Loop: true,
  Sprint_Loop: true,
  Walk_Loop: true,
};
const IDLE_CLIP = 'Idle_Loop';
const DEATH_CLIP = 'Death01';
const HIT_CLIP = 'Hit_Chest';
const HIT_HEAVY_CLIP = 'Hit_Knockback';
/** Nominal ground speed each locomotion loop was authored for (m/s). */
const LOOP_SPEED: Record<string, number> = {
  Jog_Fwd_Loop: 3.5,
  Sprint_Loop: 6,
  Walk_Loop: 1.4,
};
const CHAR_HEIGHT = 1.75;
const CROSS = 0.1;
const BASE_FOV = 45;
const CAM_HEIGHT = 21;
const CAM_BACK = 22;
/** Screen-space look-ahead toward the character's forward (-Z). */
const CAM_LOOK_AHEAD = 1.5;
/** Longest skill reach that must stay on screen; portrait cameras pull back to fit it. */
const FIT_RANGE = 14;
const TAN_HALF_FOV = Math.tan((BASE_FOV * Math.PI) / 360);
const FOV_KICK = 5;
const FOV_KICK_TIME = 0.35;

const BAR_CAPACITY = 128;
const BAR_SCREEN_W = 84;
const BAR_SCREEN_H = 15.75;
const BAR_SCREEN_GAP = 7;
const STATUS_SCREEN_W = 80;
const STATUS_SCREEN_H = 36;
const LOOT_CAPACITY = 64;
const GLOW_SIZE_SCALE = 1 / Math.tan((BASE_FOV * Math.PI) / 360);
const ZERO_MATRIX = new THREE.Matrix4().makeScale(0, 0, 0);
const UP_AXIS = new THREE.Vector3(0, 1, 0);
const SWORD_FLAT_AXIS = new THREE.Vector3(1, 1, 1).normalize();

function shared<T extends THREE.BufferGeometry | THREE.Material>(value: T): T {
  value.userData.shared = true;
  return value;
}

/** Low-poly double-edged blade: diamond cross-section, strong taper, sharp tip. */
function createBladeGeometry(): THREE.BufferGeometry {
  // Local +Y is the blade, X is thickness, Z is width. Centered on Y.
  const rings = [
    { y: -0.475, w: 0.08, t: 0.032 },
    { y: 0.24, w: 0.075, t: 0.026 },
    { y: 0.42, w: 0.045, t: 0.012 },
  ];
  const ringVerts = rings.map((r) => [
    [0, r.y, r.w],
    [r.t, r.y, 0],
    [0, r.y, -r.w],
    [-r.t, r.y, 0],
  ]);
  const positions: number[] = [];
  const tri = (a: number[], b: number[], c: number[]) => positions.push(...a, ...b, ...c);
  for (let r = 0; r < ringVerts.length - 1; r++) {
    const a = ringVerts[r];
    const b = ringVerts[r + 1];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      tri(a[i], a[j], b[j]);
      tri(a[i], b[j], b[i]);
    }
  }
  const tip = [0, 0.475, 0];
  const last = ringVerts[ringVerts.length - 1];
  for (let i = 0; i < 4; i++) tri(last[i], tip, last[(i + 1) % 4]);
  const base = ringVerts[0];
  tri(base[0], base[2], base[1]);
  tri(base[0], base[3], base[2]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

function makeBarTexture(kind: 'bg' | 'fill' | 'ticks'): THREE.CanvasTexture {
  const w = 256;
  const h = 48;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  if (kind === 'bg') {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#26313d');
    grad.addColorStop(0.5, '#0b1119');
    grad.addColorStop(1, '#05080c');
    ctx.fillStyle = grad;
    ctx.fillRect(2, 2, w - 4, h - 4);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#c8a25a';
    ctx.strokeRect(2, 2, w - 4, h - 4);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255,224,160,0.28)';
    ctx.strokeRect(5, 5, w - 10, h - 10);
  } else if (kind === 'fill') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(5, 5, w - 10, h - 10);
    const gloss = ctx.createLinearGradient(0, 0, 0, h);
    gloss.addColorStop(0, 'rgba(255,255,255,0.68)');
    gloss.addColorStop(0.38, 'rgba(255,255,255,0.06)');
    gloss.addColorStop(1, 'rgba(0,0,0,0.3)');
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = gloss;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
  } else {
    for (const p of [0.25, 0.5, 0.75]) {
      const x = 5 + p * (w - 10);
      ctx.fillStyle = 'rgba(3,8,12,0.78)';
      ctx.fillRect(x - 2, 7, 4, h - 14);
    }
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255,221,151,0.55)';
    ctx.strokeRect(3, 3, w - 6, h - 6);
    ctx.fillStyle = 'rgba(255,255,255,0.1)';
    ctx.fillRect(8, 7, w - 16, 8);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const GEO = {
  sphere: shared(new THREE.SphereGeometry(0.35, 10, 8)),
  plane: shared(new THREE.PlaneGeometry(2, 2)),
  range: shared(new THREE.RingGeometry(0.988, 1, 128)),
  bar: shared(new THREE.PlaneGeometry(1, 1)),
  disc: shared(new THREE.CircleGeometry(1, 40)),
  crescent: shared(new THREE.RingGeometry(0.55, 1, 28, 1, Math.PI / 2 - 0.95, 1.9)),
  torus: shared(new THREE.TorusGeometry(1, 0.015, 6, 48)),
  blade: shared(createBladeGeometry()),
  guard: shared(new THREE.BoxGeometry(0.3, 0.05, 0.09)),
  grip: shared(new THREE.CylinderGeometry(0.035, 0.035, 0.2, 8)),
  hammerHead: shared(new THREE.SphereGeometry(0.21, 12, 8)),
  hammerBand: shared(new THREE.TorusGeometry(0.212, 0.025, 6, 20).rotateX(Math.PI / 2)),
  hammerSocket: shared(new THREE.CylinderGeometry(0.08, 0.1, 0.14, 8)),
  hammerWrap: shared(new THREE.CylinderGeometry(0.052, 0.052, 0.025, 8)),
  hammerPommel: shared(new THREE.SphereGeometry(0.055, 8, 6)),
  hammerGrip: shared(new THREE.CylinderGeometry(0.045, 0.045, 0.92, 8)),
  gauntlet: shared(new THREE.DodecahedronGeometry(0.17, 0)),
  gauntletCuff: shared(new THREE.CylinderGeometry(0.14, 0.18, 0.14, 8)),
  gauntletClaw: shared(new THREE.ConeGeometry(0.045, 0.14, 5)),
  cone: shared(new THREE.ConeGeometry(0.5, 1, 6)),
  wing: shared(new THREE.PlaneGeometry(0.9, 0.42)),
};

const W_SWORD = shared(new THREE.MeshBasicMaterial({ color: 0xdff4ff, side: THREE.DoubleSide }));
const W_SWORD_GLOW = shared(
  new THREE.MeshBasicMaterial({
    color: 0x3aa8ff,
    transparent: true,
    opacity: 0.42,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  }),
);
const W_GOLD = shared(new THREE.MeshLambertMaterial({ color: 0xf2b632, flatShading: true }));
const W_IRON = shared(new THREE.MeshLambertMaterial({ color: 0x69727c, flatShading: true }));
const W_IRON_DARK = shared(new THREE.MeshLambertMaterial({ color: 0x272d34, flatShading: true }));
const W_GRIP = shared(new THREE.MeshLambertMaterial({ color: 0x2a1a12 }));
const W_GAUNTLET = shared(new THREE.MeshLambertMaterial({ color: 0xff6a1f, flatShading: true }));
const PHANTOM_MAT = shared(
  new THREE.MeshBasicMaterial({
    color: 0x9fdcff,
    transparent: true,
    opacity: 0.6,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }),
);

function markShared(group: THREE.Group): THREE.Group {
  group.traverse((o) => {
    o.userData.shared = true;
  });
  return group;
}

function buildSwordProp(): THREE.Group {
  const g = new THREE.Group();
  const blade = new THREE.Mesh(GEO.blade, W_SWORD);
  blade.position.y = 0.64;
  const glow = new THREE.Mesh(GEO.blade, W_SWORD_GLOW);
  glow.position.y = 0.64;
  glow.scale.set(1.8, 1.04, 1.9);
  const guard = new THREE.Mesh(GEO.guard, W_GOLD);
  guard.position.y = 0.14;
  guard.rotation.y = Math.PI / 2;
  const grip = new THREE.Mesh(GEO.grip, W_GRIP);
  grip.position.y = 0.02;
  g.add(blade, glow, guard, grip);
  return markShared(g);
}

function buildHammerProp(): THREE.Group {
  const g = new THREE.Group();
  const grip = new THREE.Mesh(GEO.hammerGrip, W_GRIP);
  grip.position.y = 0.44;

  const headGroup = new THREE.Group();
  headGroup.position.y = 0.98;
  const head = new THREE.Mesh(GEO.hammerHead, W_IRON);
  const band = new THREE.Mesh(GEO.hammerBand, W_GOLD);
  const socket = new THREE.Mesh(GEO.hammerSocket, W_GOLD);
  socket.position.y = -0.19;
  headGroup.add(head, band, socket);

  const wrapLow = new THREE.Mesh(GEO.hammerWrap, W_GOLD);
  wrapLow.position.y = 0.16;
  const wrapHigh = new THREE.Mesh(GEO.hammerWrap, W_GOLD);
  wrapHigh.position.y = 0.72;
  const pommel = new THREE.Mesh(GEO.hammerPommel, W_GOLD);
  pommel.position.y = -0.03;

  g.add(grip, headGroup, wrapLow, wrapHigh, pommel);
  return markShared(g);
}

function buildGauntletProp(): THREE.Group {
  const g = new THREE.Group();
  const shell = new THREE.Mesh(GEO.gauntlet, W_GAUNTLET);
  shell.position.y = 0.2;
  shell.scale.set(1.15, 1.3, 1.25);
  const cuff = new THREE.Mesh(GEO.gauntletCuff, W_GOLD);
  cuff.position.y = 0.04;
  g.add(shell, cuff);
  for (let i = -1; i <= 1; i++) {
    const claw = new THREE.Mesh(GEO.gauntletClaw, W_GOLD);
    claw.position.set(i * 0.09, 0.36, 0.03);
    g.add(claw);
  }
  return markShared(g);
}

function phaseTicks(
  def: CastDef,
  phase: 'windup' | 'active' | 'recovery',
  step = 0,
): number {
  const timeline = 'steps' in def ? basicTiming(def, step).timeline : def.timeline;
  const seconds = timeline[phase];
  return Math.max(1, Math.ceil(seconds * TICK_RATE));
}

export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;

  private meshes = new Map<string, PlayerVisual>();
  private pendingBasicFx: {
    at: number;
    ability: string;
    x: number;
    z: number;
    yaw: number;
    combo: number;
  }[] = [];
  private effects = new Map<number, EffectVisual>();
  private lastSeen = new Map<string, number>();
  private target = new THREE.Vector3();
  private localId = '';

  private aimLine: THREE.Line;
  private aimRing: THREE.Mesh;
  private rangeRing: THREE.Mesh;
  private lockRing: THREE.Mesh;

  private pvRange: THREE.Mesh;
  private pvRangeMat: THREE.MeshBasicMaterial;
  private pvRing: THREE.Mesh;
  private pvRingMat: THREE.MeshBasicMaterial;
  private pvDisc: THREE.Mesh;
  private pvDiscMat: THREE.MeshBasicMaterial;
  private pvSector: THREE.Mesh;
  private pvSectorMat: THREE.MeshBasicMaterial;
  private pvSectorAngle = -1;
  private pvLine: THREE.Mesh;
  private pvLineMat: THREE.MeshBasicMaterial;

  private barBg!: THREE.InstancedMesh;
  private barFill!: THREE.InstancedMesh;
  private barFrame!: THREE.InstancedMesh;
  private barNext = 0;
  private barFree: number[] = [];
  private barRight = new THREE.Vector3();
  private barView = new THREE.Vector3();
  private shadowMesh!: THREE.InstancedMesh;
  private shadowNext = 0;
  private shadowFree: number[] = [];
  private shadowQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));

  private zoneRing: THREE.Mesh;
  private zoneWall: THREE.Mesh;
  private mapRoot: THREE.Group | null = null;

  private kitMesh!: THREE.InstancedMesh;
  private healMesh!: THREE.InstancedMesh;
  private kitGlow!: THREE.Points;
  private healGlow!: THREE.Points;
  private kitGlowPos!: Float32Array;
  private kitGlowCol!: Float32Array;
  private healGlowPos!: Float32Array;
  private healGlowCol!: Float32Array;
  private kitLoot: LootItem[] = [];
  private healLoot: LootItem[] = [];
  private kitSlot = new Map<number, number>();
  private healSlot = new Map<number, number>();
  private lootSeen = new Set<number>();
  private lootCap = LOOT_CAPACITY;

  private flashes: {
    mesh: THREE.Mesh;
    mat: THREE.MeshBasicMaterial;
    start: number;
    until: number;
    ms: number;
    from: number;
    to: number;
    base: number;
  }[] = [];

  private ghosts: Ghost[] = [];
  private slashes: SwordSlash[] = [];
  private coils: Coil[] = [];
  private floaters: Floater[] = [];
  private flutters: Flutter[] = [];
  private travels: Travel[] = [];
  private timers: { at: number; run: () => void }[] = [];

  private scratch = new THREE.Vector3();
  private tmpMat = new THREE.Matrix4();
  private tmpQuat = new THREE.Quaternion();
  private tmpPos = new THREE.Vector3();
  private tmpScale = new THREE.Vector3();
  private tmpColor = new THREE.Color();
  private tmpGlow = new THREE.Color();
  private qModel = new THREE.Quaternion();
  private qBone = new THREE.Quaternion();
  private qDesired = new THREE.Quaternion();
  private qRest = new THREE.Quaternion();
  private qIdentity = new THREE.Quaternion();
  private dirScratch = new THREE.Vector3();
  private frontWorld = new THREE.Vector3();
  private frontLocal = new THREE.Vector3();
  private frontForward = new THREE.Vector3();
  private frontRight = new THREE.Vector3();
  private swingTipWorld = new THREE.Vector3();
  private swingTipLocal = new THREE.Vector3();
  private fx: Particles;
  private dust: Particles;
  private waves: Shockwaves;
  private glows: Flashes;
  private groundRings: GroundFx;
  private groundRunes: GroundFx;
  private groundCracks: GroundFx;
  private strips: Strips;
  private beams: Beams;
  private softTex: THREE.Texture;
  private ringTex: THREE.Texture;
  private runeTex: THREE.Texture;
  private crackTex: THREE.Texture;
  private neTex: THREE.Texture | null = null;
  private silhouetteTex: THREE.Texture;
  private statusTextures = new Map<string, THREE.Texture>();
  private hitStopUntil = 0;

  private trauma = 0;
  private camScale = 1;
  private renderScale = Math.min(devicePixelRatio, 1);
  private fpsAcc = 0;
  private fpsFrames = 0;
  private chars = new CharacterLibrary();
  private hitboxDebug = false;
  private fovKick = 0;
  private sectors = new Map<number, THREE.BufferGeometry>();
  private defs = new Map<string, CastDef | null>();
  private colors = new Map<string, number>();
  private twinSeq = new Map<string, number>();

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1));
    this.renderer.setSize(innerWidth, innerHeight);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b0f14);
    this.scene.fog = new THREE.Fog(0x0b0f14, 55, 95);

    this.camera = new THREE.PerspectiveCamera(BASE_FOV, innerWidth / innerHeight, 0.5, 600);
    this.camera.position.set(0, CAM_HEIGHT, CAM_BACK);

    this.scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x0a1018, 1.1));
    this.scene.add(new THREE.AmbientLight(0x93a6bb, 0.55));
    const dir = new THREE.DirectionalLight(0xffffff, 1.4);
    dir.position.set(40, 90, 30);
    this.scene.add(dir);

    const camParam = import.meta.env.DEV
      ? Number(new URLSearchParams(location.search).get('cam'))
      : NaN;
    this.camScale = Number.isFinite(camParam) && camParam >= 0.3 && camParam <= 2 ? camParam : 1;

    this.softTex = softTexture();
    this.ringTex = ringTexture();
    this.runeTex = runeTexture();
    this.crackTex = crackTexture();
    this.silhouetteTex = silhouetteTexture();
    this.fx = new Particles(640, this.softTex, THREE.AdditiveBlending);
    this.dust = new Particles(260, this.softTex, THREE.NormalBlending);
    this.scene.add(this.fx.object);
    this.scene.add(this.dust.object);
    this.waves = new Shockwaves(this.scene, this.ringTex);
    this.glows = new Flashes(this.scene, this.softTex);
    this.groundRings = new GroundFx(this.scene, this.ringTex, 96);
    this.groundRunes = new GroundFx(this.scene, this.runeTex, 32);
    this.groundCracks = new GroundFx(this.scene, this.crackTex, 40);
    this.strips = new Strips(this.scene, 512);
    this.beams = new Beams(this.scene, 24);
    this.chars.loadAll();

    window.addEventListener('resize', () => {
      this.renderer.setSize(innerWidth, innerHeight);
      this.camera.aspect = innerWidth / innerHeight;
      this.camera.updateProjectionMatrix();
    });

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    this.aimLine = new THREE.Line(
      g,
      new THREE.LineBasicMaterial({ color: 0x5aa9ff, transparent: true, opacity: 0.35 }),
    );
    this.aimLine.frustumCulled = false;
    this.scene.add(this.aimLine);

    this.aimRing = new THREE.Mesh(
      GEO.plane,
      new THREE.MeshBasicMaterial({
        map: this.ringTex,
        color: 0x5aa9ff,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.aimRing.rotation.x = -Math.PI / 2;
    this.aimRing.position.y = 0.07;
    this.aimRing.scale.setScalar(0.42);
    this.scene.add(this.aimRing);

    this.rangeRing = new THREE.Mesh(
      GEO.range,
      new THREE.MeshBasicMaterial({
        color: 0xffc45a,
        transparent: true,
        opacity: 0.34,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.rangeRing.rotation.x = -Math.PI / 2;
    this.rangeRing.position.y = 0.08;
    this.rangeRing.visible = false;
    this.scene.add(this.rangeRing);

    this.lockRing = new THREE.Mesh(
      GEO.plane,
      new THREE.MeshBasicMaterial({
        map: this.ringTex,
        color: 0xff5a36,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.lockRing.rotation.x = -Math.PI / 2;
    this.lockRing.position.y = 0.09;
    this.lockRing.scale.setScalar(0.8);
    this.lockRing.visible = false;
    this.scene.add(this.lockRing);

    this.pvRangeMat = this.previewMaterial(0x5aa9ff, 0.32);
    this.pvRange = this.groundMesh(GEO.range, this.pvRangeMat, 0.082);
    this.pvRingMat = this.previewMaterial(0xffffff, 0.52);
    this.pvRingMat.map = this.ringTex;
    this.pvRing = this.groundMesh(GEO.plane, this.pvRingMat, 0.09);
    this.pvDiscMat = this.previewMaterial(0xffffff, 0.14);
    this.pvDisc = this.groundMesh(GEO.disc, this.pvDiscMat, 0.085);
    this.pvSectorMat = this.previewMaterial(0xffffff, 0.28);
    this.pvSector = new THREE.Mesh(this.sector(90), this.pvSectorMat);
    this.pvSector.position.y = 0.085;
    this.pvSector.visible = false;
    this.scene.add(this.pvSector);
    this.pvLineMat = this.previewMaterial(0xffffff, 0.3);
    this.pvLine = new THREE.Mesh(GEO.plane, this.pvLineMat);
    this.pvLine.rotation.x = -Math.PI / 2;
    this.pvLine.position.y = 0.085;
    this.pvLine.visible = false;
    this.scene.add(this.pvLine);

    this.barBg = new THREE.InstancedMesh(
      GEO.bar,
      new THREE.MeshBasicMaterial({
        map: makeBarTexture('bg'),
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      BAR_CAPACITY,
    );
    this.barBg.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.barBg.frustumCulled = false;
    this.barBg.renderOrder = 20;
    this.barFill = new THREE.InstancedMesh(
      GEO.bar,
      new THREE.MeshBasicMaterial({
        map: makeBarTexture('fill'),
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        color: 0xffffff,
      }),
      BAR_CAPACITY,
    );
    this.barFill.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.barFill.frustumCulled = false;
    this.barFill.renderOrder = 21;
    this.barFrame = new THREE.InstancedMesh(
      GEO.bar,
      new THREE.MeshBasicMaterial({
        map: makeBarTexture('ticks'),
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      BAR_CAPACITY,
    );
    this.barFrame.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.barFrame.frustumCulled = false;
    this.barFrame.renderOrder = 22;
    for (let i = 0; i < BAR_CAPACITY; i++) {
      this.barBg.setMatrixAt(i, ZERO_MATRIX);
      this.barFill.setMatrixAt(i, ZERO_MATRIX);
      this.barFrame.setMatrixAt(i, ZERO_MATRIX);
      this.barFill.setColorAt(i, this.tmpColor.setHex(0x51e08a));
    }
    this.barBg.instanceMatrix.needsUpdate = true;
    this.barFill.instanceMatrix.needsUpdate = true;
    this.barFrame.instanceMatrix.needsUpdate = true;
    this.barFill.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.barFill.instanceColor!.needsUpdate = true;
    this.scene.add(this.barBg, this.barFill, this.barFrame);

    this.shadowMesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1.6, 1.6),
      new THREE.MeshBasicMaterial({
        map: this.softTex,
        color: 0x000000,
        transparent: true,
        opacity: 0.4,
        depthWrite: false,
      }),
      BAR_CAPACITY,
    );
    this.shadowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shadowMesh.frustumCulled = false;
    for (let i = 0; i < BAR_CAPACITY; i++) this.shadowMesh.setMatrixAt(i, ZERO_MATRIX);
    this.shadowMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.shadowMesh);

    this.buildLootObjects(LOOT_CAPACITY);

    this.zoneRing = new THREE.Mesh(
      new THREE.RingGeometry(0.985, 1, 128),
      new THREE.MeshBasicMaterial({
        color: 0xff5544,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.zoneRing.rotation.x = -Math.PI / 2;
    this.zoneRing.position.y = 0.09;
    this.scene.add(this.zoneRing);

    this.zoneWall = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, 1, 64, 1, true),
      new THREE.MeshBasicMaterial({
        map: wallTexture(),
        color: 0xff5544,
        transparent: true,
        opacity: 0.5,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.BackSide,
      }),
    );
    this.zoneWall.visible = false;
    this.zoneWall.position.y = 3.5;
    this.scene.add(this.zoneWall);
  }

  private previewMaterial(color: number, opacity: number): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
  }

  private groundMesh(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    y: number,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = y;
    mesh.visible = false;
    this.scene.add(mesh);
    return mesh;
  }

  setZone(radius: number): void {
    this.zoneRing.visible = radius > 0.5;
    this.zoneWall.visible = radius > 0.5;
    if (radius > 0.5) {
      this.zoneRing.scale.setScalar(radius);
      this.zoneWall.scale.set(radius, 7, radius);
      this.zoneWall.position.y = 3.5;
    }
  }

  setLoot(items: LootItem[]): void {
    this.syncLoot('kit', items);
    this.syncLoot('heal', items);
    this.refreshLootCounts();
    this.paintLoot(performance.now() / 1000);
  }

  private syncLoot(kind: 'kit' | 'heal', items: LootItem[]): void {
    const list = kind === 'kit' ? this.kitLoot : this.healLoot;
    const slots = kind === 'kit' ? this.kitSlot : this.healSlot;
    const seen = this.lootSeen;
    seen.clear();

    for (const item of items) {
      if (item.kind !== kind) continue;
      seen.add(item.id);
      if (slots.has(item.id)) continue;
      if (list.length >= this.lootCap) this.growLoot(list.length + 1);
      slots.set(item.id, list.length);
      list.push(item);
    }

    for (let i = list.length - 1; i >= 0; i--) {
      if (seen.has(list[i].id)) continue;
      slots.delete(list[i].id);
      const last = list.pop()!;
      if (i < list.length) {
        list[i] = last;
        slots.set(last.id, i);
      }
    }
  }

  private growLoot(need: number): void {
    let cap = this.lootCap;
    while (cap < need) cap *= 2;
    this.disposeLootObjects();
    this.lootCap = cap;
    this.buildLootObjects(cap);
    this.refreshLootCounts();
  }

  private buildLootObjects(capacity: number): void {
    this.kitMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      capacity,
    );
    this.healMesh = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.35, 10, 8),
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      capacity,
    );
    for (const mesh of [this.kitMesh, this.healMesh]) {
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.visible = false;
      mesh.setColorAt(0, this.tmpColor.setHex(0xffffff));
      mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
      mesh.instanceColor!.needsUpdate = true;
      this.scene.add(mesh);
    }

    this.kitGlowPos = new Float32Array(capacity * 3);
    this.kitGlowCol = new Float32Array(capacity * 3);
    this.kitGlow = this.makeGlowPoints(this.kitGlowPos, this.kitGlowCol, 2.2 * GLOW_SIZE_SCALE);
    this.healGlowPos = new Float32Array(capacity * 3);
    this.healGlowCol = new Float32Array(capacity * 3);
    this.healGlow = this.makeGlowPoints(this.healGlowPos, this.healGlowCol, 1.4 * GLOW_SIZE_SCALE);
  }

  private makeGlowPoints(pos: Float32Array, col: Float32Array, size: number): THREE.Points {
    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(pos, 3);
    const colAttr = new THREE.BufferAttribute(col, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    colAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('color', colAttr);
    geo.setDrawRange(0, 0);
    const points = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        map: this.softTex,
        size,
        transparent: true,
        vertexColors: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    points.frustumCulled = false;
    points.visible = false;
    this.scene.add(points);
    return points;
  }

  private disposeLootObjects(): void {
    const objects: (THREE.InstancedMesh | THREE.Points)[] = [
      this.kitMesh,
      this.healMesh,
      this.kitGlow,
      this.healGlow,
    ];
    for (const obj of objects) {
      this.scene.remove(obj);
      obj.geometry.dispose();
      const mat = obj.material as THREE.Material | THREE.Material[];
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat.dispose();
      if ((obj as THREE.InstancedMesh).isInstancedMesh) (obj as THREE.InstancedMesh).dispose();
    }
  }

  private refreshLootCounts(): void {
    const kit = this.kitLoot.length;
    const heal = this.healLoot.length;
    this.kitMesh.count = kit;
    this.healMesh.count = heal;
    this.kitMesh.visible = kit > 0;
    this.healMesh.visible = heal > 0;
    this.kitGlow.geometry.setDrawRange(0, kit);
    this.healGlow.geometry.setDrawRange(0, heal);
    this.kitGlow.visible = kit > 0;
    this.healGlow.visible = heal > 0;
  }

  private paintLoot(tsec: number): void {
    this.paintLootKind(
      this.kitLoot,
      this.kitMesh,
      this.kitGlow,
      this.kitGlowPos,
      this.kitGlowCol,
      0.5,
      0.8,
      true,
      tsec,
    );
    this.paintLootKind(
      this.healLoot,
      this.healMesh,
      this.healGlow,
      this.healGlowPos,
      this.healGlowCol,
      0.6,
      1,
      false,
      tsec,
    );
  }

  private paintLootKind(
    list: LootItem[],
    mesh: THREE.InstancedMesh,
    glow: THREE.Points,
    glowPos: Float32Array,
    glowCol: Float32Array,
    baseY: number,
    scale: number,
    spin: boolean,
    tsec: number,
  ): void {
    const count = list.length;
    for (let i = 0; i < count; i++) {
      const item = list[i];
      const y = baseY + Math.sin(tsec * 2 + item.id) * 0.07;
      this.tmpPos.set(item.x, y, item.z);
      if (spin) this.tmpQuat.setFromAxisAngle(UP_AXIS, tsec * 1.2);
      else this.tmpQuat.identity();
      this.tmpScale.setScalar(scale);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      mesh.setMatrixAt(i, this.tmpMat);

      const color =
        item.kind === 'kit'
          ? item.kit
            ? KIT_ACCENT[item.kit] ?? 0x5aa9ff
            : 0x5aa9ff
          : 0x4ade80;
      this.tmpColor.setHex(color);
      mesh.setColorAt(i, this.tmpColor);

      const o = i * 3;
      glowPos[o] = item.x;
      glowPos[o + 1] = y;
      glowPos[o + 2] = item.z;
      this.tmpGlow.copy(this.tmpColor).multiplyScalar(0.3 + Math.sin(tsec * 3 + item.id) * 0.12);
      glowCol[o] = this.tmpGlow.r;
      glowCol[o + 1] = this.tmpGlow.g;
      glowCol[o + 2] = this.tmpGlow.b;
    }
    if (count === 0) return;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    (glow.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (glow.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
  }

  shake(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  /** Display-only freeze: simulation keeps stepping, visuals almost stop. */
  hitStop(ms: number): void {
    this.hitStopUntil = Math.max(this.hitStopUntil, performance.now() + ms);
  }

  private shakeAt(x: number, z: number, amount: number): void {
    const d = Math.hypot(x - this.target.x, z - this.target.z);
    if (d < 32) this.trauma = Math.min(1, this.trauma + amount * (1 - d / 32));
  }

  project(x: number, y: number, z: number): { x: number; y: number } | null {
    this.scratch.set(x, y, z).project(this.camera);
    if (this.scratch.z > 1) return null;
    return {
      x: (this.scratch.x * 0.5 + 0.5) * innerWidth,
      y: (-this.scratch.y * 0.5 + 0.5) * innerHeight,
    };
  }

  setHitboxDebug(on: boolean): void {
    this.hitboxDebug = on;
    if (on) return;
    for (const v of this.meshes.values()) {
      v.tRing.visible = false;
      v.tSector.visible = false;
      v.tLine.visible = false;
    }
  }

  setAim(fromX: number, fromZ: number, toX: number, toZ: number, visible: boolean): void {
    this.aimLine.visible = visible;
    this.aimRing.visible = visible;
    if (!visible) return;

    const pos = this.aimLine.geometry.getAttribute('position') as THREE.BufferAttribute;
    pos.setXYZ(0, fromX, 0.06, fromZ);
    pos.setXYZ(1, toX, 0.06, toZ);
    pos.needsUpdate = true;
    this.aimRing.position.set(toX, 0.07, toZ);
  }

  setAttackRange(x: number, z: number, radius: number, on: boolean): void {
    this.rangeRing.visible = on;
    if (!on) return;
    this.rangeRing.position.set(x, 0.08, z);
    this.rangeRing.scale.setScalar(Math.max(0.05, radius));
  }

  setLock(x: number, z: number, on: boolean): void {
    this.lockRing.visible = on;
    if (!on) return;
    this.lockRing.position.set(x, 0.09, z);
  }

  private sector(angle: number): THREE.BufferGeometry {
    const key = Math.round(angle);
    let geo = this.sectors.get(key);
    if (!geo) {
      geo = sectorGeometry(key);
      geo.userData.shared = true;
      this.sectors.set(key, geo);
    }
    return geo;
  }

  /** Hold-to-aim shape preview straight from the ability's first hit. */
  setCastPreview(
    ability: AbilityDef | null,
    ox: number,
    oz: number,
    tx: number,
    tz: number,
    dx: number,
    dz: number,
  ): void {
    this.pvRange.visible = false;
    this.pvRing.visible = false;
    this.pvDisc.visible = false;
    this.pvSector.visible = false;
    this.pvLine.visible = false;
    if (!ability) return;

    const hit = ability.hits[0];
    const color = new THREE.Color(ability.color).getHex();
    this.pvRangeMat.color.setHex(color);
    this.pvRingMat.color.setHex(color);
    this.pvDiscMat.color.setHex(color);
    this.pvSectorMat.color.setHex(color);
    this.pvLineMat.color.setHex(color);

    if (ability.range > 0) {
      this.pvRange.visible = true;
      this.pvRange.position.set(ox, 0.082, oz);
      this.pvRange.scale.setScalar(ability.range);
    }

    switch (ability.cast) {
      case 'self':
        this.showPreviewCircle(ox, oz, hit?.radius ?? 1.2);
        return;
      case 'point':
      case 'target':
        this.showPreviewCircle(tx, tz, hit?.radius ?? 1);
        return;
      case 'direction': {
        const len = Math.hypot(dx, dz) || 1;
        const ux = dx / len;
        const uz = dz / len;
        const yaw = Math.atan2(ux, uz);
        if (hit?.shape === 'cone') {
          this.showPreviewSector(ox, oz, yaw, hit.radius ?? 2, hit.angle ?? 90);
        } else if (hit?.shape === 'line') {
          this.showPreviewLine(ox, oz, yaw, hit.length ?? ability.range, hit.width ?? 1);
        } else if (hit?.shape === 'projectile') {
          this.showPreviewLine(ox, oz, yaw, hit.range ?? ability.range, hit.width ?? 1);
        } else {
          this.showPreviewCircle(ox, oz, hit?.radius ?? 1.2);
        }
        return;
      }
    }
  }

  private showPreviewCircle(x: number, z: number, radius: number): void {
    this.pvRing.visible = true;
    this.pvRing.position.set(x, 0.09, z);
    this.pvRing.scale.setScalar(Math.max(0.05, radius) * 1.08);
    this.pvDisc.visible = true;
    this.pvDisc.position.set(x, 0.085, z);
    this.pvDisc.scale.setScalar(Math.max(0.05, radius));
  }

  private showPreviewSector(x: number, z: number, yaw: number, radius: number, angle: number): void {
    this.pvSector.visible = true;
    if (this.pvSectorAngle !== Math.round(angle)) {
      this.pvSectorAngle = Math.round(angle);
      this.pvSector.geometry = this.sector(angle);
    }
    this.pvSector.position.set(x, 0.085, z);
    this.pvSector.rotation.y = yaw;
    this.pvSector.scale.set(radius, 1, radius);
  }

  private showPreviewLine(x: number, z: number, yaw: number, length: number, width: number): void {
    this.pvLine.visible = true;
    this.pvLine.rotation.set(Math.PI / 2, 0, -yaw);
    this.pvLine.position.set(
      x + Math.sin(yaw) * (length / 2),
      0.085,
      z + Math.cos(yaw) * (length / 2),
    );
    this.pvLine.scale.set(width / 2, Math.max(0.05, length) / 2, 1);
  }

  private defOf(ability: string): CastDef | null {
    let def = this.defs.get(ability);
    if (def === undefined) {
      def = abilityById(ability) ?? basicById(ability) ?? null;
      this.defs.set(ability, def);
    }
    return def;
  }

  private statusTexture(text: string, color: string): THREE.Texture {
    const key = `${text}:${color}`;
    let tex = this.statusTextures.get(key);
    if (!tex) {
      tex = textTexture(text, color, 54);
      this.statusTextures.set(key, tex);
    }
    return tex;
  }

  private colorOf(ability: string): number {
    let color = this.colors.get(ability);
    if (color === undefined) {
      const def = this.defOf(ability);
      color = def ? new THREE.Color(def.color).getHex() : 0xffb057;
      this.colors.set(ability, color);
    }
    return color;
  }

  private actorAt(x: number, z: number): PlayerVisual | null {
    const me = this.meshes.get(this.localId);
    if (me && me.group.visible && Math.hypot(me.group.position.x - x, me.group.position.z - z) < 4) {
      return me;
    }
    return this.visualAt(x, z, 2.5);
  }

  private visualAt(x: number, z: number, radius: number): PlayerVisual | null {
    let best: PlayerVisual | null = null;
    let bd = radius;
    for (const v of this.meshes.values()) {
      if (!v.group.visible) continue;
      const d = Math.hypot(v.group.position.x - x, v.group.position.z - z);
      if (d <= bd) {
        bd = d;
        best = v;
      }
    }
    return best;
  }

  private later(delay: number, run: () => void): void {
    this.timers.push({ at: performance.now() / 1000 + delay, run });
  }

  castAt(ability: string, x: number, z: number, yaw: number): void {
    const v = this.actorAt(x, z);
    if (v) this.beginCast(v, ability, x, z, yaw, performance.now(), true);
    else this.castWindupFx(ability, x, z, yaw);
  }

  basicAt(ability: string, x: number, z: number, yaw: number, combo: number, fxDelayMs = 0): void {
    const v = this.actorAt(x, z);
    const def = this.defOf(ability);
    if (v) {
      const steps = def?.anim.steps;
      const step =
        steps && steps.length > 0 ? ((combo % steps.length) + steps.length) % steps.length : 0;
      const clip = steps?.[step] ?? def?.anim.windup;
      if (clip) this.playOneShot(v, clip);
      v.castFxAbility = ability;
      v.castFxAt = performance.now();
      v.combo = combo;
    }
    // The charged finisher releases after its windup; keep the impact FX on
    // the same frame as the damage instead of at charge start.
    if (fxDelayMs > 0) {
      this.pendingBasicFx.push({ at: performance.now() + fxDelayMs, ability, x, z, yaw, combo });
    } else {
      this.basicFx(ability, x, z, yaw, combo);
    }
  }

  private flushBasicFx(now: number): void {
    for (let i = this.pendingBasicFx.length - 1; i >= 0; i--) {
      const f = this.pendingBasicFx[i];
      if (f.at > now) continue;
      this.basicFx(f.ability, f.x, f.z, f.yaw, f.combo);
      this.pendingBasicFx.splice(i, 1);
    }
  }

  hitAt(
    x: number,
    z: number,
    ability: string | null,
    evaded: boolean,
    srcX?: number,
    srcZ?: number,
    heavy = false,
    step?: number,
  ): void {
    if (evaded) {
      this.waves.spawn(x, z, 0xdfefff, 0.35, 1.6, 0.3, 0.6);
      this.fx.burst(x, 1.0, z, {
        count: 8,
        color: 0xbfe8ff,
        speed: 4.5,
        life: 0.28,
        size: 0.32,
        gravity: 2,
        up: 0.6,
      });
      this.glows.spawn(x, 1.05, z, 0xffffff, 1.8, 0.16, 0.55);
      this.hitAnimAt(x, z);
      return;
    }

    const ms = heavy ? 120 : 80;
    let dir = 0;
    if (srcX !== undefined && srcZ !== undefined) {
      const dl = Math.hypot(x - srcX, z - srcZ);
      if (dl > 1e-4) dir = Math.atan2(x - srcX, z - srcZ);
    }
    const target = this.visualAt(x, z, 2.6);
    if (target) {
      target.flashUntil = performance.now() + ms;
      target.flashDur = ms;
      if (srcX !== undefined && srcZ !== undefined) {
        let dx = x - srcX;
        let dz = z - srcZ;
        const len = Math.hypot(dx, dz);
        if (len > 1e-4) {
          dx /= len;
          dz /= len;
        } else {
          dx = 0;
          dz = 1;
        }
        const push = heavy ? 0.85 : 0.38;
        target.knockX = dx * push;
        target.knockZ = dz * push;
        target.knockAt = performance.now();
      }
    }
    // Only hits the local camera is close to should freeze the display; a
    // fight on the far side of the arena must not stall local controls.
    if (Math.hypot(x - this.target.x, z - this.target.z) < 24) {
      this.hitStop(heavy ? 80 : 50);
    }
    if (heavy) this.shakeAt(x, z, 0.24);
    this.hitFx(ability ?? '', x, z, heavy, step, dir);
    this.hitAnimAt(x, z, heavy);
  }

  /** Real dodge feedback: the only place the NÉ text comes from. */
  evadeFx(x: number, z: number): void {
    this.spawnFloater(x, z, 2.7, 'NÉ');
    this.waves.spawn(x, z, 0xbfe8ff, 0.32, 1.35, 0.26, 0.55);
    this.glows.spawn(x, 1.05, z, 0xffffff, 1.6, 0.14, 0.5);
    this.fx.burst(x, 1.0, z, {
      count: 8,
      color: 0xbfe8ff,
      speed: 4.2,
      life: 0.26,
      size: 0.3,
      gravity: 2,
      up: 0.6,
    });
    for (const side of [-1, 1]) {
      const mat = new THREE.MeshBasicMaterial({
        color: side < 0 ? 0xffd27a : 0xff8a3d,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
        side: THREE.DoubleSide,
      });
      const wing = new THREE.Mesh(GEO.wing, mat);
      wing.position.set(x + side * 0.42, 1.15, z);
      wing.rotation.set(0.35, side * 0.5, side * 0.75);
      wing.scale.set(0.7, 0.7, 0.7);
      this.scene.add(wing);
      this.flashes.push({
        mesh: wing,
        mat,
        start: performance.now(),
        until: performance.now() + 280,
        ms: 280,
        from: 0.7,
        to: 1.45,
        base: 0.8,
      });
    }
    this.spawnButterflies(x, z, 2);
  }

  remoteAction(ownerId: string, ability: string, kind: 'basic' | 'cast', step?: number): void {
    const v = this.meshes.get(ownerId);
    if (!v) return;
    const x = v.group.position.x;
    const z = v.group.position.z;
    const yaw = v.group.rotation.y;
    if (kind === 'basic') this.basicAt(ability, x, z, yaw, step ?? v.combo);
    else this.castAt(ability, x, z, yaw);
  }

  private beginCast(
    v: PlayerVisual,
    ability: string,
    x: number,
    z: number,
    yaw: number,
    now: number,
    withFx: boolean,
  ): void {
    v.lastCastAbility = ability;
    const def = this.defOf(ability);
    if (def?.anim.windup) this.playOneShot(v, def.anim.windup);
    if (!withFx) return;
    if (v.castFxAbility === ability && now - v.castFxAt < 450) return;
    v.castFxAbility = ability;
    v.castFxAt = now;
    this.castWindupFx(ability, x, z, yaw);
  }

  private castWindupFx(ability: string, x: number, z: number, yaw: number): void {
    const color = this.colorOf(ability);
    const dx = Math.sin(yaw);
    const dz = Math.cos(yaw);
    switch (ability) {
      case 'sword_flying_blade': {
        this.handGlow(x + dx * 0.45, 1.25, z + dz * 0.45, color, 0xdff4ff);
        this.fx.pull(x, 1.2, z, 1.2, 8, 0x9fdcff, 0.3, 0.35, 2);
        break;
      }
      case 'sword_twin_burst':
        this.groundRunes.spawn(x, z, 2.2, 3, color, 0.85, 0.55);
        this.fx.pull(x, 0.8, z, 2.4, 12, 0x4466ff, 0.35, 0.5, 3);
        break;
      case 'sword_dash_pierce':
        this.handGlow(x + dx * 0.35, 1.1, z + dz * 0.35, 0xeaf6ff, color);
        this.strips.add(
          x - dx * 0.5,
          0.3,
          z - dz * 0.5,
          x + dx * 3,
          0.3,
          z + dz * 3,
          0x9fdcff,
          0.8,
          0.3,
        );
        break;
      case 'hammer_leap':
        this.dust.burst(x, 0.3, z, {
          count: 6,
          color: 0x9c8a6a,
          speed: 2.6,
          life: 0.4,
          size: 0.8,
          gravity: 1.2,
          up: 0.3,
        });
        break;
      case 'hammer_whirl':
        this.dust.pull(x, 0.9, z, 2.4, 9, 0x9c8a6a, 0.8, 0.5, 4);
        this.handGlow(x + dx * 0.5, 1.25, z + dz * 0.5, color, 0xffe6a0);
        break;
      case 'hammer_guard':
        this.groundRings.spawn(x, z, 0.7, 1.7, color, 0.55, 0.35);
        break;
      case 'hammer_roar':
        this.fx.pull(x, 1.0, z, 2.6, 16, 0xf2b632, 0.4, 0.4, 5);
        this.dust.pull(x, 0.3, z, 2.6, 8, 0x9c8a6a, 0.8, 0.5, 3);
        break;
      case 'fire_dragon_fan': {
        for (let i = 0; i < 5; i++) {
          const a = yaw + ((i - 2) / 4) * (60 * Math.PI) / 180;
          this.handGlow(x + Math.sin(a) * 0.6, 1.15, z + Math.cos(a) * 0.6, color, 0xffd27a);
        }
        break;
      }
      case 'fire_bind': {
        this.groundRunes.spawn(x, z, 0.9, 1.25, color, 0.75, 0.5);
        this.fx.burst(x, 1.0, z, {
          count: 10,
          color,
          speed: 2.4,
          life: 0.45,
          size: 0.32,
          gravity: -1.2,
          up: 0.5,
        });
        break;
      }
      case 'fire_field':
        this.groundRings.spawn(x, z, 0.6, 1.4, color, 0.5, 0.55);
        this.fx.burst(x, 0.3, z, {
          count: 14,
          color,
          speed: 3,
          life: 0.5,
          size: 0.35,
          gravity: -1.5,
          up: 1,
        });
        break;
      case 'sword_shield':
        this.groundRings.spawn(x, z, 0.7, 1.2, 0x9fdcff, 0.7, 0.25);
        break;
      default:
        this.handGlow(x + dx * 0.4, 1.1, z + dz * 0.4, color, 0xffffff);
        break;
    }
  }

  private launchSnake(x: number, z: number, yaw: number, distance: number, life: number): void {
    const group = new THREE.Group();
    group.add(this.effectGlow(0xff6a1f, 1.3, 0.9));
    group.add(this.effectGlow(0xffd27a, 0.6, 0.9));
    group.position.set(x, 0.95, z);
    this.scene.add(group);
    this.travels.push({
      group,
      ox: x,
      oz: z,
      dx: Math.sin(yaw),
      dz: Math.cos(yaw),
      distance,
      born: performance.now(),
      life: life * 1000,
      px: x,
      pz: z,
    });
  }

  private castActiveFx(
    v: PlayerVisual,
    def: CastDef,
    ability: string,
    pose: Pose,
  ): void {
    const color = this.colorOf(ability);
    const x = pose.x;
    const z = pose.z;
    const yaw = pose.yaw;
    const dx = Math.sin(yaw);
    const dz = Math.cos(yaw);
    switch (ability) {
      case 'sword_dash_pierce': {
        const len = def.hits[0]?.length ?? 12;
        this.strips.add(x, 1.0, z, x + dx * len, 1.0, z + dz * len, 0xeaf6ff, 1, 0.6);
        this.strips.add(x, 0.6, z, x + dx * len, 0.6, z + dz * len, 0x9fdcff, 0.7, 0.5);
        this.strips.add(x, 1.4, z, x + dx * len, 1.4, z + dz * len, 0x3aa8ff, 0.6, 0.4);
        this.fx.burst(x + dx * 1.2, 1.0, z + dz * 1.2, {
          count: 14,
          color: 0xdff4ff,
          speed: 5,
          life: 0.3,
          size: 0.35,
          gravity: 2,
          up: 0.8,
        });
        this.glows.spawn(x, 1.0, z, 0xffffff, 2.6, 0.2, 0.75);
        if (v === this.meshes.get(this.localId)) this.fovKick = FOV_KICK_TIME;
        break;
      }
      case 'hammer_leap':
        this.dust.burst(x, 0.3, z, {
          count: 8,
          color: 0x9c8a6a,
          speed: 3.2,
          life: 0.45,
          size: 0.8,
          gravity: 1.2,
          up: 0.3,
        });
        this.glows.spawn(x, 0.25, z, 0xffd27a, 1.5, 0.16, 0.5);
        break;
      case 'hammer_whirl':
        this.whirlFx(v, x, z);
        break;
      case 'hammer_guard':
        break;
      case 'hammer_roar':
        this.waves.spawn(x, z, color, 0.6, 3.5, 0.45, 0.8);
        this.dust.pull(x, 0.3, z, 3.5, 10, 0x9c8a6a, 0.9, 0.6, 5);
        this.fx.burst(x, 0.8, z, {
          count: 16,
          color,
          speed: 6,
          life: 0.45,
          size: 0.45,
          gravity: 7,
          up: 1.2,
        });
        this.shakeAt(x, z, 0.24);
        break;
      case 'fire_dragon_fan':
        this.handGlow(x + dx * 0.7, 1.2, z + dz * 0.7, color, 0xffd27a);
        this.fx.burst(x + dx * 0.7, 1.2, z + dz * 0.7, {
          count: 10,
          color: 0xffd27a,
          speed: 4,
          life: 0.3,
          size: 0.35,
          gravity: 0,
          up: 0.4,
        });
        break;
      case 'fire_bind':
        this.handGlow(x + dx * 0.5, 1.1, z + dz * 0.5, color, 0xffd27a);
        break;
      case 'fire_field':
        this.groundCracks.spawn(x, z, 2.6, 3.2, 0xff3b1f, 0.6, 0.7);
        this.fx.burst(x, 0.4, z, {
          count: 16,
          color,
          speed: 3.6,
          life: 0.5,
          size: 0.4,
          gravity: -1.5,
          up: 1.2,
        });
        break;
      default: {
        const clip = def.anim.active;
        if (clip) this.playOneShot(v, clip);
        break;
      }
    }
  }

  private handGlow(x: number, y: number, z: number, color: number, core: number): void {
    this.glows.spawn(x, y, z, color, 1.8, 0.2, 0.7);
    this.glows.spawn(x, y, z, core, 0.9, 0.14, 0.9);
    this.fx.burst(x, y, z, {
      count: 4,
      color,
      speed: 1.6,
      life: 0.25,
      size: 0.3,
      gravity: -0.6,
      up: 0.4,
    });
  }

  private basicFx(ability: string, x: number, z: number, yaw: number, combo: number): void {
    const dx = Math.sin(yaw);
    const dz = Math.cos(yaw);
    const color = this.colorOf(ability);
    const step = ((combo % 4) + 4) % 4;
    const heavy = step === 3;
    if (
      ability !== 'sword_basic' &&
      ability !== 'hammer_basic' &&
      ability !== 'fire_basic'
    ) {
      this.weaponTrail(ability, x, z, yaw, step);
    }
    switch (ability) {
      case 'sword_basic':
        // The X / flurry slashes live at the hit location. The finisher's
        // delivery must stay a narrow blade — no crescent/fan on the way in.
        if (heavy) {
          this.glows.spawn(x + dx * 1.2, 1.0, z + dz * 1.2, 0xdff4ff, 1.6, 0.16, 0.6);
          this.shakeAt(x, z, 0.16);
        }
        this.fx.burst(x + dx * 1.2, 0.9, z + dz * 1.2, {
          count: heavy ? 6 : 3,
          color: 0x9fdcff,
          speed: 3,
          life: 0.25,
          size: 0.3,
          gravity: 2,
          up: 0.5,
        });
        break;
      case 'hammer_basic': {
        this.dust.burst(x + dx * 1.1, 0.35, z + dz * 1.1, {
          count: 3,
          color: 0x9c8a6a,
          speed: 2.2,
          life: 0.4,
          size: 0.7,
          gravity: 1.2,
          up: 0.3,
        });
        if (heavy) {
          this.groundCracks.spawn(x + dx * 1.4, z + dz * 1.4, 0.8, 1.7, color, 0.8, 0.7);
          this.dust.burst(x + dx * 1.2, 0.35, z + dz * 1.2, {
            count: 5,
            color: 0x8f7f63,
            speed: 3.8,
            life: 0.55,
            size: 0.9,
            gravity: 1.4,
            up: 0.4,
          });
          this.shakeAt(x, z, 0.2);
        }
        break;
      }
      case 'fire_basic':
        this.glows.spawn(x + dx * 1.0, 1.0, z + dz * 1.0, 0xffd27a, heavy ? 2.6 : 1.8, 0.18, 0.85);
        this.fx.burst(x + dx * 1.1, 1.0, z + dz * 1.1, {
          count: heavy ? 9 : 6,
          color,
          speed: 4.5,
          life: 0.3,
          size: 0.4,
          gravity: 4,
          up: 0.8,
        });
        break;
      case 'unarmed_basic':
        this.crescentFlash(
          x + dx * (heavy ? 0.85 : 0.55),
          z + dz * (heavy ? 0.85 : 0.55),
          yaw,
          0xffe9a8,
          heavy ? 1.4 : 0.8,
          step === 0 ? -0.5 : step === 1 ? 0.5 : 0,
        );
        this.dust.burst(x + dx * 0.6, 0.55, z + dz * 0.6, {
          count: heavy ? 4 : 2,
          color: 0xc9a227,
          speed: 2.2,
          life: 0.3,
          size: 0.45,
          gravity: 2,
          up: 0.4,
        });
        break;
      default:
        this.crescentFlash(x + dx, z + dz, yaw, color);
        break;
    }
  }

  /** Per-step swing arc: left slash, right slash, thrust/spin, heavy overhead. */
  private weaponTrail(ability: string, x: number, z: number, yaw: number, step: number): void {
    const heavy = step === 3;
    const color = this.colorOf(ability);
    const core =
      ability === 'hammer_basic'
        ? 0xffd27a
        : ability === 'fire_basic'
          ? 0xffd27a
          : ability === 'unarmed_basic'
            ? 0xffe9a8
            : 0xdff4ff;
    const reach =
      ability === 'hammer_basic'
        ? 3.0
        : ability === 'sword_basic'
          ? 2.5
          : ability === 'fire_basic'
            ? 2.7
            : 1.8;
    const segments = heavy ? 12 : 7;

    let a0: number;
    let a1: number;
    let y0: number;
    let y1: number;
    if (step === 0) {
      a0 = yaw - 1.05;
      a1 = yaw + 0.2;
      y0 = 1.45;
      y1 = 0.7;
    } else if (step === 1) {
      a0 = yaw + 1.05;
      a1 = yaw - 0.2;
      y0 = 0.7;
      y1 = 1.45;
    } else if (step === 2) {
      a0 = yaw - 0.35;
      a1 = yaw + 0.35;
      y0 = 1.0;
      y1 = 1.0;
    } else {
      a0 = yaw - 1.45;
      a1 = yaw + 1.45;
      y0 = 1.8;
      y1 = 0.55;
    }

    const width = heavy ? 1.05 : 0.8;
    let px = 0;
    let py = 0;
    let pz = 0;
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const a = a0 + (a1 - a0) * t;
      const r = 0.35 + t * reach;
      const bx = x + Math.sin(a) * r;
      const bz = z + Math.cos(a) * r;
      const by = y0 + (y1 - y0) * t;
      if (i > 0) {
        this.strips.add(px, py + 0.05, pz, bx, by + 0.05, bz, core, width, 0.2);
        this.strips.add(px, py - 0.12, pz, bx, by - 0.12, bz, color, width * 0.7, 0.26);
      }
      px = bx;
      py = by;
      pz = bz;
    }

    if (step === 2) {
      const fx = x + Math.sin(yaw);
      const fz = z + Math.cos(yaw);
      this.strips.add(fx, 1.0, fz, x + Math.sin(yaw) * (reach + 0.5), 1.0, z + Math.cos(yaw) * (reach + 0.5), core, 1, 0.16);
      this.strips.add(x, 0.45, z, x + Math.sin(yaw) * reach, 0.75, z + Math.cos(yaw) * reach, color, 0.65, 0.2);
    }
    if (heavy) {
      this.waves.spawn(x + Math.sin(yaw) * 0.8, z + Math.cos(yaw) * 0.8, color, 0.45, 2.5, 0.3, 0.65);
      this.glows.spawn(
        x + Math.sin(yaw) * 1.7,
        y1 + 0.15,
        z + Math.cos(yaw) * 1.7,
        core,
        3.1,
        0.2,
        0.8,
      );
      this.shakeAt(x, z, 0.18);
    }
  }

  private crescentFlash(
    x: number,
    z: number,
    yaw: number,
    color: number,
    scale = 1.1,
    tilt = 0,
  ): void {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(GEO.crescent, mat);
    mesh.position.set(x, 0.85, z);
    mesh.rotation.set(-Math.PI / 2, 0, -yaw + Math.PI / 2 + tilt);
    mesh.scale.setScalar(scale);
    this.scene.add(mesh);
    this.flashes.push({
      mesh,
      mat,
      start: performance.now(),
      until: performance.now() + 220,
      ms: 220,
      from: scale,
      to: scale * 1.55,
      base: 0.85,
    });
  }

  /**
   * Spectral sword with its blade on local +Z, centered on the root origin.
   * Materials are freshly allocated (never shared) so callers can fade and
   * dispose them; the geometry itself comes from the shared GEO pool.
   */
  private spectralSword(out?: THREE.MeshBasicMaterial[]): THREE.Group {
    const core = new THREE.MeshBasicMaterial({
      color: 0xf2f9ff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const aura = new THREE.MeshBasicMaterial({
      color: 0x4db8ff,
      transparent: true,
      opacity: 0.4,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const hilt = new THREE.MeshBasicMaterial({
      color: 0xbfe8ff,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const holder = new THREE.Group();
    const blade = new THREE.Mesh(GEO.blade, core);
    blade.position.y = 0.66;
    blade.scale.set(1.15, 1, 0.7);
    const glow = new THREE.Mesh(GEO.blade, aura);
    glow.position.y = 0.66;
    glow.scale.set(1.8, 1.04, 1.45);
    const guard = new THREE.Mesh(GEO.guard, hilt);
    guard.position.y = 0.15;
    guard.scale.set(1.7, 1.5, 1.2);
    guard.rotation.y = Math.PI / 2;
    const grip = new THREE.Mesh(GEO.grip, hilt);
    grip.position.y = 0.03;
    grip.scale.set(1, 1.4, 1);
    const pommel = new THREE.Mesh(GEO.sphere, hilt);
    pommel.position.y = -0.16;
    pommel.scale.setScalar(0.09);
    holder.add(blade, glow, guard, grip, pommel);
    holder.quaternion.setFromAxisAngle(SWORD_FLAT_AXIS, (Math.PI * 2) / 3);
    holder.position.z = -0.64;
    const g = new THREE.Group();
    g.add(holder);
    if (out) out.push(core, aura, hilt);
    return g;
  }

  /**
   * Third-hit projectile: a flat, top-down spectral sword silhouette. The
   * blade lies in the XZ plane so the camera sees a sword, not a glowing log.
   */
  private spectralGreatsword(): THREE.Group {
    const fillMat = new THREE.MeshBasicMaterial({
      color: 0xdff4ff,
      transparent: true,
      opacity: 0.82,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const auraMat = new THREE.MeshBasicMaterial({
      color: 0x3aa8ff,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const hiltMat = new THREE.MeshBasicMaterial({
      color: 0xdff4ff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const shape = new THREE.Shape();
    shape.moveTo(0, 1.5);
    shape.lineTo(0.11, 1.18);
    shape.lineTo(0.125, 0.22);
    shape.lineTo(0.085, 0);
    shape.lineTo(-0.085, 0);
    shape.lineTo(-0.125, 0.22);
    shape.lineTo(-0.11, 1.18);
    shape.closePath();
    const bladeGeo = new THREE.ShapeGeometry(shape);
    bladeGeo.rotateX(Math.PI / 2);
    bladeGeo.translate(0, 0, -0.55);
    const blade = new THREE.Mesh(bladeGeo, fillMat);
    const aura = new THREE.Mesh(bladeGeo, auraMat);
    aura.position.y = -0.03;
    aura.scale.set(1.06, 1, 1.03);
    const guard = new THREE.Mesh(GEO.guard, hiltMat);
    guard.position.set(0, 0.01, -0.62);
    guard.scale.set(2, 0.6, 1.2);
    const grip = new THREE.Mesh(GEO.grip, hiltMat);
    grip.rotation.x = Math.PI / 2;
    grip.position.set(0, 0.01, -0.82);
    grip.scale.set(1.1, 1.6, 1.1);
    const pommel = new THREE.Mesh(GEO.sphere, hiltMat);
    pommel.position.set(0, 0.01, -1.0);
    pommel.scale.setScalar(0.07);
    const g = new THREE.Group();
    g.add(aura, blade, guard, grip, pommel);
    for (const sx of [-1, 1]) {
      const cap = new THREE.Mesh(GEO.sphere, hiltMat);
      cap.position.set(sx * 0.3, 0.01, -0.62);
      cap.scale.setScalar(0.06);
      g.add(cap);
    }
    const tipGlow = this.effectGlow(0xdff4ff, 0.55, 0.5);
    tipGlow.position.set(0, 0.03, 0.9);
    g.add(tipGlow);
    return g;
  }

  /** Lingering diagonal slash ribbon, using the pooled Strips. */
  private slashStreak(
    x: number,
    y: number,
    z: number,
    yaw: number,
    color: number,
    length: number,
    life: number,
    alpha: number,
  ): void {
    const dx = Math.sin(yaw);
    const dz = Math.cos(yaw);
    this.strips.add(
      x - dx * length,
      y,
      z - dz * length,
      x + dx * length,
      y,
      z + dz * length,
      0xffffff,
      alpha,
      life,
    );
    this.strips.add(
      x - dx * length * 0.85,
      y - 0.08,
      z - dz * length * 0.85,
      x + dx * length * 0.85,
      y - 0.08,
      z + dz * length * 0.85,
      color,
      alpha * 0.8,
      life * 0.85,
    );
  }

  /**
   * Ghost sword sliding across a hit point. Consecutive hits use opposite
   * yaws, crossing into an X. `tilt` rolls the blade out of the ground plane.
   */
  private ghostSlash(
    x: number,
    z: number,
    yaw: number,
    tilt: number,
    lifeMs: number,
    scale: number,
    travel: number,
    streakLife: number,
    y = 1.05,
    color = 0xdff4ff,
  ): void {
    const dx = Math.sin(yaw);
    const dz = Math.cos(yaw);
    const root = new THREE.Group();
    root.position.set(x, y, z);
    root.rotation.y = yaw;
    const pivot = new THREE.Group();
    pivot.rotation.x = tilt;
    const mats: THREE.MeshBasicMaterial[] = [];
    const sword = this.spectralSword(mats);
    sword.scale.setScalar(scale);
    pivot.add(sword);
    root.add(pivot);
    this.scene.add(root);
    for (const m of mats) m.userData.baseOpacity = m.opacity;
    this.slashes.push({
      root,
      sword,
      mats,
      born: performance.now(),
      life: lifeMs,
      x,
      y,
      z,
      dx,
      dz,
      travel,
      scale,
      yaw,
      color,
    });
    this.slashStreak(x, y, z, yaw, color, travel + 0.5, streakLife, 0.9);
  }

  /** Charged finisher impact: the established seven-cut burst on the target. */
  private finisherFlurry(x: number, z: number, dir: number): void {
    for (let i = 0; i < 7; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const yaw = dir + (i - 3) * 0.46 + (i % 2 === 0 ? 0.12 : -0.12) + side * 0.95;
      const y = 0.8 + ((i * 37) % 5) * 0.16;
      this.later(i * 0.034, () => {
        this.ghostSlash(x, z, yaw, -0.38 * side, 150, 1.2, 1.0, 0.38, y, 0xeaf6ff);
      });
    }
    this.waves.spawn(x, z, 0xeaf6ff, 0.45, 3.0, 0.4, 0.75);
    this.waves.spawn(x, z, 0x3aa8ff, 0.3, 2.0, 0.3, 0.55);
    this.glows.spawn(x, 1.05, z, 0xffffff, 3.2, 0.22, 0.9);
    this.fx.burst(x, 1.0, z, {
      count: 16,
      color: 0xeaf6ff,
      speed: 7.5,
      life: 0.4,
      size: 0.4,
      gravity: 10,
      up: 1.8,
    });
    this.shakeAt(x, z, 0.2);
  }

  /** Tween ghost slashes: sweep across the hit point, fade, then dispose. */
  private updateSwordSlashes(now: number): void {
    for (let i = this.slashes.length - 1; i >= 0; i--) {
      const s = this.slashes[i];
      const k = (now - s.born) / s.life;
      if (k >= 1) {
        this.scene.remove(s.root);
        for (const m of s.mats) m.dispose();
        this.slashes.splice(i, 1);
        continue;
      }
      const off = (k * 2 - 1) * s.travel;
      s.root.position.set(s.x + s.dx * off, s.y, s.z + s.dz * off);
      s.root.rotation.y = s.yaw + (k - 0.5) * 0.3;
      s.sword.scale.setScalar(s.scale * (0.7 + 0.3 * Math.min(1, k / 0.3)));
      const fade = k < 0.22 ? k / 0.22 : 1 - (k - 0.22) / 0.78;
      for (const m of s.mats) {
        m.opacity = (m.userData.baseOpacity as number) * Math.max(0, fade);
      }
    }
  }

  private hitFx(
    ability: string,
    x: number,
    z: number,
    heavy = false,
    step?: number,
    dir = 0,
  ): void {
    const color = ability ? this.colorOf(ability) : 0xffb057;
    switch (ability) {
      case 'sword_basic':
        if (step === 0 || step === 1) {
          const yaw = dir + (step === 0 ? -0.95 : 0.95);
          this.ghostSlash(x, z, yaw, step === 0 ? 0.38 : -0.38, 170, 1.7, 1.4, 0.48, 1.1);
          this.fx.burst(x, 1.0, z, {
            count: 7,
            color: 0xeaf6ff,
            speed: 6.5,
            life: 0.3,
            size: 0.34,
            gravity: 9,
            up: 1.6,
          });
          this.waves.spawn(x, z, 0x9fdcff, 0.35, 1.5, 0.26, 0.55);
          this.glows.spawn(x, 1.0, z, 0xdff4ff, 1.8, 0.14, 0.6);
          this.shakeAt(x, z, 0.05);
          break;
        }
        if (step === 2) {
          this.ghostSlash(x, z, dir + 0.95, -0.38, 160, 1.6, 1.5, 0.5, 1.1, 0xeaf6ff);
          this.waves.spawn(x, z, 0xeaf6ff, 0.5, 2.3, 0.32, 0.65);
          this.waves.spawn(x, z, 0x3aa8ff, 0.28, 1.5, 0.24, 0.5);
          this.glows.spawn(x, 1.05, z, 0xffffff, 2.8, 0.18, 0.8);
          this.fx.burst(x, 1.05, z, {
            count: 14,
            color: 0xeaf6ff,
            speed: 8.5,
            life: 0.4,
            size: 0.42,
            gravity: 10,
            up: 1.6,
          });
          this.shakeAt(x, z, 0.16);
          break;
        }
        if (step === 3 || heavy) {
          this.finisherFlurry(x, z, dir);
          break;
        }
        this.fx.burst(x, 1.0, z, {
          count: 6,
          color: 0xeaf6ff,
          speed: 6.5,
          life: 0.3,
          size: 0.34,
          gravity: 9,
          up: 1.6,
        });
        this.waves.spawn(x, z, 0x9fdcff, 0.4, 1.6, 0.3, 0.6);
        this.glows.spawn(x, 1.0, z, 0xdff4ff, 1.8, 0.16, 0.65);
        this.shakeAt(x, z, 0.06);
        break;
      case 'unarmed_basic':
        this.fx.burst(x, 0.9, z, {
          count: heavy ? 8 : 4,
          color: 0xffe9a8,
          speed: 4.5,
          life: 0.26,
          size: 0.32,
          gravity: 6,
          up: 1.1,
        });
        this.dust.burst(x, 0.5, z, {
          count: heavy ? 4 : 2,
          color: 0xc9a227,
          speed: 2,
          life: 0.28,
          size: 0.5,
          gravity: 1.4,
          up: 0.3,
        });
        this.waves.spawn(x, z, 0xffe9a8, heavy ? 0.6 : 0.35, heavy ? 2.2 : 1.4, 0.3, 0.55);
        this.glows.spawn(x, 0.9, z, 0xffd27a, heavy ? 2.4 : 1.5, 0.15, 0.6);
        this.shakeAt(x, z, heavy ? 0.14 : 0.04);
        break;
      case 'sword_flying_blade':
        this.waves.spawn(x, z, 0xdff4ff, 0.5, 2.2, 0.38, 0.75);
        this.groundCracks.spawn(x, z, 1.4, 2, 0x9fdcff, 0.6, 0.6);
        this.fx.burst(x, 0.9, z, {
          count: 12,
          color: 0xeaf6ff,
          speed: 7,
          life: 0.4,
          size: 0.4,
          gravity: 10,
          up: 1.4,
        });
        this.fx.burst(x, 0.6, z, {
          count: 8,
          color: 0x3aa8ff,
          speed: 5,
          life: 0.55,
          size: 0.5,
          gravity: 15,
        });
        this.shakeAt(x, z, 0.14);
        break;
      case 'sword_twin_burst':
        this.beams.spawn(x, z, 0.9, 4.5, 0xffffff, 0.7, 0.26);
        this.waves.spawn(x, z, 0xffffff, 0.6, 2.8, 0.35, 0.7);
        this.fx.burst(x, 0.8, z, {
          count: 14,
          color: 0xdfefff,
          speed: 6,
          life: 0.4,
          size: 0.42,
          gravity: 7,
          up: 1.2,
        });
        this.shakeAt(x, z, 0.13);
        break;
      case 'sword_shield':
        this.waves.spawn(x, z, 0x9fdcff, 0.7, 1.8, 0.3, 0.55);
        break;
      case 'sword_dash_pierce':
        this.crescentFlash(x, z, Math.atan2(x - this.target.x, z - this.target.z), 0xeaf6ff);
        this.fx.burst(x, 0.9, z, {
          count: 10,
          color: 0xdff4ff,
          speed: 6,
          life: 0.3,
          size: 0.36,
          gravity: 6,
          up: 1.2,
        });
        this.shakeAt(x, z, 0.1);
        break;
      case 'hammer_basic':
        this.fx.burst(x, 0.9, z, {
          count: heavy ? 8 : 5,
          color: 0xffd27a,
          speed: heavy ? 6.5 : 5,
          life: 0.32,
          size: 0.4,
          gravity: 9,
          up: 1.2,
        });
        this.waves.spawn(x, z, color, heavy ? 0.7 : 0.45, heavy ? 2.8 : 2, 0.3, 0.6);
        this.dust.burst(x, 0.35, z, {
          count: heavy ? 6 : 3,
          color: 0x8f7f63,
          speed: 2.4,
          life: 0.4,
          size: 0.8,
          gravity: 1.2,
          up: 0.3,
        });
        this.shakeAt(x, z, heavy ? 0.18 : 0.08);
        break;
      case 'hammer_leap':
        // The landing burst effect owns the ground impact VFX; a hit does not
        // need a second copy of it.
        break;
      case 'hammer_whirl':
        this.fx.burst(x, 0.9, z, {
          count: 6,
          color: 0xffd27a,
          speed: 4,
          life: 0.26,
          size: 0.32,
          gravity: 6,
          up: 1,
        });
        this.shakeAt(x, z, 0.04);
        break;
      case 'hammer_guard':
        this.waves.spawn(x, z, color, 0.7, 1.9, 0.3, 0.55);
        this.glows.spawn(x, 1.0, z, 0xffe6a0, 1.8, 0.2, 0.6);
        break;
      case 'hammer_roar':
        this.groundCracks.spawn(x, z, 0.9, 1.6, 0xff3b2f, 0.8, 4);
        this.waves.spawn(x, z, 0xff5533, 0.5, 2.2, 0.4, 0.7);
        this.fx.burst(x, 1.0, z, {
          count: 10,
          color: 0xff6a4d,
          speed: 5,
          life: 0.4,
          size: 0.38,
          gravity: 8,
          up: 1.2,
        });
        this.shakeAt(x, z, 0.12);
        break;
      case 'fire_basic':
        this.fx.burst(x, 0.9, z, {
          count: heavy ? 10 : 6,
          color,
          speed: heavy ? 6.5 : 5,
          life: 0.32,
          size: 0.42,
          gravity: 7,
          up: 1.2,
        });
        this.glows.spawn(x, 0.95, z, 0xffd27a, heavy ? 3 : 1.8, 0.18, 0.7);
        this.waves.spawn(x, z, 0xff6a1f, heavy ? 0.6 : 0.35, heavy ? 2.3 : 1.4, 0.28, 0.5);
        this.shakeAt(x, z, heavy ? 0.12 : 0.05);
        break;
      case 'fire_dragon_fan':
        this.fx.burst(x, 0.9, z, {
          count: 12,
          color,
          speed: 5.5,
          life: 0.35,
          size: 0.42,
          gravity: 5,
          up: 0.8,
        });
        this.waves.spawn(x, z, 0x6fb7ff, 0.4, 1.6, 0.3, 0.55);
        this.shakeAt(x, z, 0.05);
        break;
      case 'fire_bind':
        this.spawnCoil(x, z);
        this.groundRunes.spawn(x, z, 0.6, 1.1, color, 0.75, 0.5);
        this.fx.burst(x, 0.9, z, {
          count: 12,
          color,
          speed: 4.5,
          life: 0.4,
          size: 0.36,
          gravity: 2,
          up: 0.8,
        });
        this.shakeAt(x, z, 0.07);
        break;
      case 'fire_drunken_step':
        break;
      case 'fire_field':
        this.fx.burst(x, 0.4, z, {
          count: 7,
          color,
          speed: 3.4,
          life: 0.3,
          size: 0.32,
          gravity: -1,
          up: 0.6,
        });
        break;
      default:
        this.waves.spawn(x, z, color, 0.35, 1.6, 0.3, 0.5);
        this.fx.burst(x, 0.8, z, {
          count: 8,
          color,
          speed: 4.5,
          life: 0.3,
          size: 0.36,
          gravity: 7,
          up: 1,
        });
        break;
    }
  }

  private leapLandingFx(x: number, z: number, dx: number, dz: number): void {
    const len = Math.hypot(dx, dz);
    const fx = len > 1e-4 ? dx / len : 0;
    const fz = len > 1e-4 ? dz / len : 1;
    const sx = -fz;
    const sz = fx;
    const cx = x + fx * 1.2;
    const cz = z + fz * 1.2;
    // Two hammer heads land side by side ahead of the player; the ground
    // effect lives at those impact points instead of under the feet.
    for (const side of [-1, 1]) {
      const ix = cx + sx * 0.32 * side;
      const iz = cz + sz * 0.32 * side;
      this.groundCracks.spawn(ix, iz, 0.3, 1.4, 0xffcf6a, 0.8, 0.85);
      this.dust.burst(ix, 0.3, iz, {
        count: 5,
        color: 0x9c8a6a,
        speed: 3.6,
        life: 0.6,
        size: 0.9,
        gravity: 1.4,
        up: 0.55,
      });
      this.fx.burst(ix, 0.45, iz, {
        count: 6,
        color: 0xffd27a,
        speed: 5.5,
        life: 0.45,
        size: 0.42,
        gravity: 13,
        up: 1.8,
      });
      this.glows.spawn(ix, 0.5, iz, 0xfff0c0, 1.8, 0.18, 0.7);
    }
    this.dust.burst(cx, 0.25, cz, {
      count: 5,
      color: 0x9c8a6a,
      speed: 2.4,
      life: 0.45,
      size: 0.8,
      gravity: 1.2,
      up: 0.35,
    });
    this.shakeAt(x, z, 0.42);
  }

  private whirlFx(v: PlayerVisual, x: number, z: number): void {
    this.dust.burst(x, 0.3, z, {
      count: 5,
      color: 0x9c8a6a,
      speed: 2.6,
      life: 0.4,
      size: 0.7,
      gravity: 1.2,
      up: 0.3,
    });
    const group = this.ensureWhirl(v);
    group.visible = true;
  }

  private ensureWhirl(v: PlayerVisual): THREE.Group {
    if (v.whirl) return v.whirl;
    const group = new THREE.Group();
    const coneMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xffcf8a) },
        uTime: { value: 0 },
        uAlpha: { value: 1 },
      },
      vertexShader: `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
      fragmentShader: `
uniform vec3 uColor;
uniform float uTime;
uniform float uAlpha;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float a = atan(p.y, p.x);
  float band = sin(a * 9.0 + r * 16.0 - uTime * 10.0);
  float streak = smoothstep(0.62, 0.98, band);
  float fade = smoothstep(0.08, 0.3, r) * (1.0 - smoothstep(0.72, 1.0, r));
  gl_FragColor = vec4(uColor, (0.008 + streak * 0.07) * uAlpha * fade);
}`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const vortex = new THREE.Mesh(new THREE.CircleGeometry(2.2, 48), coneMat);
    vortex.rotation.x = -Math.PI / 2;
    vortex.position.y = 0.12;
    group.add(vortex);
    group.userData.vortexMat = coneMat;
    group.visible = false;
    v.group.add(group);
    v.whirl = group;
    return group;
  }

  private drunkFx(x: number, z: number, yaw: number): void {
    const dx = Math.sin(yaw);
    const dz = Math.cos(yaw);
    this.dust.burst(x, 1.1, z, {
      count: 10,
      color: 0x8a2be2,
      speed: 2.2,
      life: 0.55,
      size: 0.3,
      gravity: 12,
      up: 0.3,
    });
    this.fx.burst(x, 1.0, z, {
      count: 8,
      color: 0xffb057,
      speed: 2.8,
      life: 0.5,
      size: 0.28,
      gravity: -0.8,
      up: 0.6,
    });
    for (let i = 1; i <= 3; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      this.later(i * 0.09, () =>
        this.spawnGhost(
          x - dx * (1.1 + i * 0.55) + dz * side * 0.3,
          z - dz * (1.1 + i * 0.55) - dx * side * 0.3,
        ),
      );
    }
    this.spawnButterflies(x, z);
  }

  private spawnGhost(x: number, z: number): void {
    const mat = new THREE.SpriteMaterial({
      map: this.silhouetteTex,
      color: 0xff9a4a,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(x, 1.2, z);
    sprite.scale.set(1.15, 2.3, 1);
    this.scene.add(sprite);
    this.ghosts.push({ sprite, mat, born: performance.now(), life: 700 });
  }

  private spawnButterflies(x: number, z: number, count = 6): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.9 + Math.random() * 1.1;
      const mat = new THREE.SpriteMaterial({
        map: this.softTex,
        color: i % 2 === 0 ? 0xffd27a : 0xff6a1f,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.position.set(x + Math.cos(a) * r, 1.7 + Math.random() * 1.1, z + Math.sin(a) * r);
      sprite.scale.setScalar(0.3);
      this.scene.add(sprite);
      this.flutters.push({
        sprite,
        born: performance.now(),
        life: 1000 + Math.random() * 600,
        ox: sprite.position.x,
        oy: sprite.position.y,
        oz: sprite.position.z,
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  private spawnFloater(x: number, z: number, y: number, text: string): void {
    if (!this.neTex) this.neTex = textTexture(text);
    const mat = new THREE.SpriteMaterial({
      map: this.neTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(x, y, z);
    sprite.scale.set(2.4, 1.2, 1);
    this.scene.add(sprite);
    this.floaters.push({ sprite, born: performance.now(), life: 950, vy: 0.9 });
  }

  private spawnCoil(x: number, z: number): void {
    for (let i = 0; i < 3; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i === 1 ? 0xffd27a : 0xff6a1f,
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(GEO.torus, mat);
      mesh.position.set(x, 0.45 + i * 0.5, z);
      mesh.rotation.x = Math.PI / 2;
      mesh.scale.setScalar(0.85 + i * 0.2);
      this.scene.add(mesh);
      this.coils.push({ mesh, mat, born: performance.now(), life: 700, y: 0.45 + i * 0.5 });
    }
  }

  buildMap(map: MapData): void {
    this.disposeMap();

    const root = new THREE.Group();
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(map.size, map.size),
      new THREE.MeshBasicMaterial({ color: 0x141b23 }),
    );
    ground.rotation.x = -Math.PI / 2;
    root.add(ground);

    const grid = new THREE.GridHelper(map.size, map.size / 5, 0x1e2a36, 0x18222c);
    root.add(grid);

    const h = 3;
    const boxes = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshLambertMaterial({ color: 0x2b3644 }),
      map.boxes.length,
    );
    boxes.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    this.tmpQuat.identity();
    for (let i = 0; i < map.boxes.length; i++) {
      const b = map.boxes[i];
      this.tmpPos.set(b.x, h / 2, b.z);
      this.tmpScale.set(b.hw * 2, h, b.hd * 2);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      boxes.setMatrixAt(i, this.tmpMat);
    }
    boxes.instanceMatrix.needsUpdate = true;
    boxes.computeBoundingSphere();
    root.add(boxes);

    this.scene.add(root);
    this.mapRoot = root;
  }

  private disposeMap(): void {
    const root = this.mapRoot;
    if (!root) return;
    this.scene.remove(root);
    root.traverse((o) => {
      const obj = o as unknown as {
        isMesh?: boolean;
        isLine?: boolean;
        isInstancedMesh?: boolean;
        geometry?: THREE.BufferGeometry;
        material?: THREE.Material | THREE.Material[];
        dispose?: () => void;
      };
      if (!obj.isMesh && !obj.isLine) return;
      obj.geometry?.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
      for (const mat of mats) mat.dispose();
      if (obj.isInstancedMesh) obj.dispose?.();
    });
    this.mapRoot = null;
  }

  setLocalId(id: string): void {
    this.localId = id;
  }

  private aura(color: number, alpha: number, fill = 0.08): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(color) },
        uAlpha: { value: alpha },
        uFill: { value: fill },
      },
      vertexShader: `
varying vec3 vN;
varying vec3 vV;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`,
      fragmentShader: `
uniform vec3 uColor;
uniform float uAlpha;
uniform float uFill;
varying vec3 vN;
varying vec3 vV;
void main() {
  float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
  gl_FragColor = vec4(uColor, (uFill + f * 0.9) * uAlpha);
}`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
  }

  /**
   * Prop builders run along +Y. The hand bone's finger axis is +Y too, but a
   * gripped handle runs through the fist along the knuckle line, which is the
   * hand's +Z. Rotating the holder by 90 degrees about X leaves the blade out
   * of the thumb side instead of extending the fingers; the offset puts the
   * grip in the palm. The mesh inherits the model's ~0.95 uniform scale.
   */
  private mountProp(
    bone: THREE.Object3D | undefined,
    prop: THREE.Group,
    scale: number,
    y: number,
    rotX = 0,
  ): THREE.Group | null {
    if (!bone) return null;
    const holder = new THREE.Group();
    holder.position.y = y;
    holder.rotation.x = rotX;
    holder.scale.setScalar(scale);
    holder.add(prop);
    bone.add(holder);
    return holder;
  }

  private addSwingTip(v: PlayerVisual, obj: THREE.Object3D): void {
    v.swingTips.push({
      obj,
      at: 0,
      x: 0,
      y: 0,
      z: 0,
      lx: 0,
      ly: 0,
      lz: 0,
    });
  }

  private attachWeapons(v: PlayerVisual, model: THREE.Group): void {
    const kind: WeaponKind | undefined = KIT_WEAPON[v.kit];
    if (!kind) return;
    const right = model.getObjectByName('hand_r');
    const left = model.getObjectByName('hand_l');
    if (kind === 'sword') {
      const sword = buildSwordProp();
      this.mountProp(right, sword, 0.8, 0.06, Math.PI / 2);
      const tip = new THREE.Object3D();
      tip.position.y = 1.15;
      sword.add(tip);
      this.addSwingTip(v, tip);
      v.trailCore = 0xf2f9ff;
      v.trailGlow = 0x9fdcff;
      return;
    }
    if (kind === 'hammer') {
      const rh = buildHammerProp();
      const lh = buildHammerProp();
      rh.rotation.set(0, 0, 5.89);
      lh.rotation.set(0, 0, 0.39);
      const rhHolder = this.mountProp(right, rh, 1.0, 0.08, 0);
      const lhHolder = this.mountProp(left, lh, 1.0, 0.08, 0);
      const rig: NonNullable<PlayerVisual['hammerRig']> = [];
      if (rhHolder) {
        rig.push({
          holder: rhHolder,
          prop: rh,
          side: 1,
          restHolder: rhHolder.rotation.clone(),
          restProp: rh.rotation.clone(),
          restPos: rhHolder.position.clone(),
        });
      }
      if (lhHolder) {
        rig.push({
          holder: lhHolder,
          prop: lh,
          side: -1,
          restHolder: lhHolder.rotation.clone(),
          restProp: lh.rotation.clone(),
          restPos: lhHolder.position.clone(),
        });
      }
      v.hammerRig = rig;
      const rt = new THREE.Object3D();
      rt.position.y = 0.98;
      rh.add(rt);
      const lt = new THREE.Object3D();
      lt.position.y = 0.98;
      lh.add(lt);
      this.addSwingTip(v, rt);
      this.addSwingTip(v, lt);
      v.trailCore = 0xffe6a0;
      v.trailGlow = 0xf2b632;
      return;
    }
    this.mountProp(right, buildGauntletProp(), 1.0, 0);
    this.mountProp(left, buildGauntletProp(), 1.0, 0);
    if (right) this.addSwingTip(v, right);
    if (left) this.addSwingTip(v, left);
    v.trailCore = 0xffe9a8;
    v.trailGlow = 0xff6a1f;
  }

  private ensure(id: string, kit: string): PlayerVisual {
    const name = KIT_MODEL[kit];
    const existing = this.meshes.get(id);

    if (existing) {
      const upgrade = !!name && this.chars.has(name) && existing.fallback;
      if (upgrade || existing.kit !== kit) {
        this.disposeVisual(existing);
        this.meshes.delete(id);
      } else {
        return existing;
      }
    }

    const group = new THREE.Group();

    const shield = new THREE.Mesh(new THREE.SphereGeometry(1.1, 16, 12), this.aura(0x66ccff, 0.9));
    shield.position.y = 0.9;
    shield.visible = false;

    const bellProfile = [
      new THREE.Vector2(0.12, 2.5),
      new THREE.Vector2(0.3, 2.44),
      new THREE.Vector2(0.43, 2.22),
      new THREE.Vector2(0.57, 1.85),
      new THREE.Vector2(0.73, 1.4),
      new THREE.Vector2(0.95, 0.9),
      new THREE.Vector2(1.18, 0.46),
      new THREE.Vector2(1.38, 0.24),
      new THREE.Vector2(1.52, 0.16),
    ];
    const bell = new THREE.Mesh(new THREE.LatheGeometry(bellProfile, 20), this.aura(0xffd27a, 0.8, 0.18));
    bell.position.y = 0.05;
    bell.visible = false;
    const bellGold = new THREE.MeshBasicMaterial({
      color: 0xffd27a,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const bellTop = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), bellGold);
    bellTop.position.y = 2.55;
    const bellHandle = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.035, 6, 16), bellGold);
    bellHandle.rotation.x = Math.PI / 2;
    bellHandle.position.y = 2.7;
    const bellClapper = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), bellGold);
    bellClapper.position.y = 0.6;
    bell.add(bellTop, bellHandle, bellClapper);

    const bellRimMat = bellGold.clone();
    bellRimMat.opacity = 0.5;
    const bellRim = new THREE.Mesh(
      new THREE.TorusGeometry(1.55, 0.015, 6, 60),
      bellRimMat,
    );
    bellRim.rotation.x = Math.PI / 2;
    bellRim.position.y = 0.2;
    bellRim.visible = false;

    const phantoms = new THREE.Group();
    for (let i = 0; i < 4; i++) {
      const blade = new THREE.Mesh(GEO.blade, PHANTOM_MAT);
      const a = (i / 4) * Math.PI * 2;
      blade.position.set(Math.cos(a) * 1.15, 0.9 + (i % 2) * 0.35, Math.sin(a) * 1.15);
      blade.rotation.z = Math.PI / 2;
      blade.rotation.y = -a;
      blade.scale.setScalar(0.9);
      phantoms.add(blade);
    }
    phantoms.visible = false;

    const tRingMat = this.previewMaterial(0xffffff, 0.3);
    tRingMat.map = this.ringTex;
    const tSectorMat = this.previewMaterial(0xffffff, 0.22);
    const tLineMat = this.previewMaterial(0xffffff, 0.22);

    const statusTextMat = new THREE.SpriteMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    });
    const statusText = new THREE.Sprite(statusTextMat);
    statusText.scale.set(2.4, 1.1, 1);
    statusText.renderOrder = 30;
    statusText.visible = false;

    const flashMat = new THREE.SpriteMaterial({
      map: this.silhouetteTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
    });
    const flashFx = new THREE.Sprite(flashMat);
    flashFx.position.y = 1.2;
    flashFx.scale.set(1.35, 2.7, 1);
    flashFx.visible = false;

    const drunkAura = new THREE.Mesh(new THREE.SphereGeometry(0.82, 16, 10), this.aura(0xff8a3d, 0.9));
    drunkAura.position.y = 1.0;
    drunkAura.visible = false;

    const visual: PlayerVisual = {
      group,
      barIndex: this.allocBar(),
      barY: 2.0,
      headY: 1.8,
      shield,
      bell,
      bellRim,
      phantoms,
      shadowIndex: this.allocShadow(),
      fallback: true,
      kit,
      shieldWas: 0,
      domeWas: false,
      evadeWas: false,
      leapAir: false,
      leapDx: 0,
      leapDz: 1,
      castPhase: '',
      lastCastAbility: '',
      castFxAbility: '',
      castFxAt: 0,
      sustainT: 0,
      combo: 0,
      swingOn: false,
      swingTips: [],
      trailCore: 0xf2f9ff,
      trailGlow: 0x9fdcff,
      deliveryMode: '',
      statusText,
      statusTextMat,
      statusLabel: '',
      flashFx,
      flashMat,
      flashUntil: 0,
      flashDur: 0,
      knockX: 0,
      knockZ: 0,
      knockAt: 0,
      drunkAura,
      statusRing: new THREE.Mesh(
        GEO.plane,
        new THREE.MeshBasicMaterial({
          map: this.ringTex,
          color: 0xffffff,
          transparent: true,
          opacity: 0.32,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      ),
      tRing: new THREE.Mesh(GEO.plane, tRingMat),
      tRingMat,
      tSector: new THREE.Mesh(this.sector(90), tSectorMat),
      tSectorMat,
      tLine: new THREE.Mesh(GEO.plane, tLineMat),
      tLineMat,
    };

    visual.tRing.rotation.x = -Math.PI / 2;
    visual.tRing.position.y = 0.06;
    visual.tRing.visible = false;
    visual.tSector.position.y = 0.06;
    visual.tSector.visible = false;
    visual.tLine.rotation.x = Math.PI / 2;
    visual.tLine.position.y = 0.06;
    visual.tLine.visible = false;
    group.add(visual.tRing, visual.tSector, visual.tLine);

    group.add(shield, bell, bellRim, phantoms, statusText, flashFx, drunkAura);

    visual.statusRing.rotation.x = -Math.PI / 2;
    visual.statusRing.position.y = 0.065;
    visual.statusRing.scale.setScalar(1.55);
    visual.statusRing.visible = false;
    group.add(visual.statusRing);

    if (id === this.localId) {
      const ring = new THREE.Mesh(
        GEO.plane,
        new THREE.MeshBasicMaterial({
          map: this.ringTex,
          color: KIT_ACCENT[kit] ?? 0x5aa9ff,
          transparent: true,
          opacity: 0.4,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.05;
      ring.scale.setScalar(0.88);
      group.add(ring);
      visual.ring = ring;
    }

    const asset = name ? this.chars.clone(name) : null;

    if (asset) {
      const model = asset.scene;
      model.updateMatrixWorld(true);

      const natural = new THREE.Box3().setFromObject(model);
      const naturalHeight = natural.max.y - natural.min.y;
      const scale = naturalHeight > 0.1 ? CHAR_HEIGHT / naturalHeight : 1;
      const baseY = -natural.min.y * scale;
      model.scale.setScalar(scale);
      model.position.y = baseY;
      model.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(model);
      visual.headY = bounds.max.y;
      visual.barY = Math.max(2.0, bounds.max.y + 0.35);
      const boundSphere = bounds.getBoundingSphere(new THREE.Sphere());
      boundSphere.radius *= 2;
      const inverse = new THREE.Matrix4();
      const localSphere = new THREE.Sphere();
      model.traverse((o) => {
        o.userData.shared = true;
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.frustumCulled = true;
        const skinned = mesh as THREE.SkinnedMesh;
        if (skinned.isSkinnedMesh) {
          inverse.copy(mesh.matrixWorld).invert();
          localSphere.copy(boundSphere).applyMatrix4(inverse);
          skinned.boundingSphere = localSphere.clone();
        }

        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats) {
          const std = mat as THREE.MeshStandardMaterial;
          if (std.isMeshStandardMaterial) {
            std.metalness = 0;
            std.roughness = 0.92;
            std.emissive = new THREE.Color(0x2b2b2b);
            std.emissiveMap = std.map;
          }
        }
      });
      group.add(model);
      this.attachWeapons(visual, model);

      const mixer = new THREE.AnimationMixer(model);
      const oneShots = new Map<string, THREE.AnimationAction>();
      const loops = new Map<string, THREE.AnimationAction>();
      for (const clip of asset.clips) {
        const action = mixer.clipAction(clip);
        oneShots.set(clip.name, action);
        if (LOOP_CLIPS[clip.name]) loops.set(clip.name, action);
      }

      const death = oneShots.get(DEATH_CLIP) ?? null;
      if (death) {
        death.setLoop(THREE.LoopOnce, 1);
        death.clampWhenFinished = true;
      }

      const anim: AnimState = {
        mixer,
        oneShots,
        loops,
        death,
        loopAction: null,
        loopOut: false,
        oneShot: null,
        dead: false,
        lastX: 0,
        lastZ: 0,
        lastT: 0,
        velX: 0,
        velZ: 0,
        moveClip: IDLE_CLIP,
        moveAt: 0,
        animScale: 1,
        yaw: 0,
        lean: 0,
        baseY,
        castAbility: '',
        castPhase: '',
        castClip: '',
        spinAngle: 0,
      };

      mixer.addEventListener('finished', (e) => {
        const ev = e as unknown as { action?: THREE.AnimationAction };
        if (anim.oneShot && ev.action === anim.oneShot) {
          anim.oneShot = null;
        }
      });

      this.startLoops(anim);

      visual.model = model;
      visual.anim = anim;
      visual.fallback = false;
    } else {
      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(0.4, 0.4, 1.6, 12),
        new THREE.MeshLambertMaterial({ color: 0x5aa9ff }),
      );
      body.position.y = 0.8;

      const nose = new THREE.Mesh(
        new THREE.BoxGeometry(0.2, 0.2, 0.55),
        new THREE.MeshLambertMaterial({ color: 0xffffff }),
      );
      nose.position.set(0, 1.2, 0.45);

      group.add(body, nose);
      visual.body = body;
      visual.nose = nose;
    }

    this.scene.add(group);
    this.meshes.set(id, visual);
    return visual;
  }

  private disposeVisual(v: PlayerVisual): void {
    this.clearDelivery(v);
    this.scene.remove(v.group);
    this.freeBarSlot(v.barIndex);
    this.freeShadowSlot(v.shadowIndex);
    v.anim?.mixer.stopAllAction();
    v.group.traverse((o) => {
      if (o.userData.shared) return;
      const obj = o as THREE.Mesh & THREE.Sprite;
      if (obj.geometry && !obj.geometry.userData.shared) obj.geometry.dispose();
      const mat = obj.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) {
        for (const m of mat) if (!m.userData.shared) m.dispose();
      } else if (mat && !mat.userData.shared) {
        mat.dispose();
      }
    });
  }

  private allocBar(): number {
    const slot = this.barFree.pop();
    if (slot !== undefined) return slot;
    if (this.barNext >= BAR_CAPACITY) return -1;
    return this.barNext++;
  }

  private freeBarSlot(index: number): void {
    if (index < 0) return;
    this.barBg.setMatrixAt(index, ZERO_MATRIX);
    this.barFill.setMatrixAt(index, ZERO_MATRIX);
    this.barFrame.setMatrixAt(index, ZERO_MATRIX);
    this.barBg.instanceMatrix.needsUpdate = true;
    this.barFill.instanceMatrix.needsUpdate = true;
    this.barFrame.instanceMatrix.needsUpdate = true;
    this.barFree.push(index);
  }

  private allocShadow(): number {
    const slot = this.shadowFree.pop();
    if (slot !== undefined) return slot;
    if (this.shadowNext >= BAR_CAPACITY) return -1;
    return this.shadowNext++;
  }

  private freeShadowSlot(index: number): void {
    if (index < 0) return;
    this.shadowMesh.setMatrixAt(index, ZERO_MATRIX);
    this.shadowMesh.instanceMatrix.needsUpdate = true;
    this.shadowFree.push(index);
  }

  private hideBar(index: number): void {
    if (index < 0) return;
    this.barBg.setMatrixAt(index, ZERO_MATRIX);
    this.barFill.setMatrixAt(index, ZERO_MATRIX);
    this.barFrame.setMatrixAt(index, ZERO_MATRIX);
  }

  private hideShadow(index: number): void {
    if (index < 0) return;
    this.shadowMesh.setMatrixAt(index, ZERO_MATRIX);
  }

  private startLoops(a: AnimState): void {
    for (const action of a.loops.values()) action.stop();
    a.loopAction = null;
    a.loopOut = false;
    const idle = a.loops.get(IDLE_CLIP) ?? a.loops.values().next().value ?? null;
    if (!idle) return;
    idle.reset().setLoop(THREE.LoopRepeat, Infinity).setEffectiveWeight(1).play();
    a.loopAction = idle;
  }

  private resetLayers(a: AnimState): void {
    for (const action of a.oneShots.values()) action.stop();
    a.death?.stop();
    a.loopAction = null;
    a.loopOut = false;
    a.oneShot = null;
    a.lastT = 0;
    a.velX = 0;
    a.velZ = 0;
    a.moveClip = IDLE_CLIP;
    a.moveAt = 0;
    a.animScale = 1;
    a.yaw = 0;
    a.lean = 0;
    a.castAbility = '';
    a.castPhase = '';
    a.castClip = '';
    a.spinAngle = 0;
    this.startLoops(a);
  }

  private animate(v: PlayerVisual, pose: Pose, dt: number): void {
    const a = v.anim!;
    a.mixer.update(dt);

    if (!pose.alive) {
      if (!a.dead) {
        a.dead = true;
        v.swingOn = false;
        this.clearDelivery(v);
        this.playDeath(v);
      }
      if (v.model) {
        v.model.rotation.set(0, 0, 0);
        v.model.position.y = a.baseY;
      }
      return;
    }

    if (a.dead) {
      a.dead = false;
      this.resetLayers(a);
    }

    const now = performance.now();
    const first = a.lastT === 0;
    const span = Math.min(0.1, Math.max(0.001, (now - a.lastT) / 1000));
    const dx = pose.x - a.lastX;
    const dz = pose.z - a.lastZ;
    // Frame-to-frame deltas are noisy (prediction corrections, hitches), so
    // drive the locomotion state from an EMA of world velocity.
    if (!first) {
      const k = 1 - Math.exp(-16 * span);
      a.velX += (dx / span - a.velX) * k;
      a.velZ += (dz / span - a.velZ) * k;
    }
    a.lastX = pose.x;
    a.lastZ = pose.z;
    a.lastT = now;

    const speed = Math.hypot(a.velX, a.velZ);
    const sin = Math.sin(pose.yaw);
    const cos = Math.cos(pose.yaw);
    const localZ = a.velX * sin + a.velZ * cos;

    // The sim turns the whole character toward movement, so the only
    // directional case left is slow backwards motion.
    const moving = speed >= (a.moveClip === IDLE_CLIP ? 0.7 : 0.35);
    let clip = IDLE_CLIP;
    if (moving) {
      const backward = localZ < -0.35;
      if (backward && speed < 2.6) clip = 'Walk_Loop';
      else if (speed >= 4.6) clip = 'Sprint_Loop';
      else clip = 'Jog_Fwd_Loop';

      // Short hold keeps the loop from flapping around the speed thresholds.
      if (now - a.moveAt < 160 && a.moveClip !== IDLE_CLIP) {
        const ok =
          a.moveClip === 'Walk_Loop'
            ? backward && speed < 3.2
            : a.moveClip === 'Sprint_Loop'
              ? speed > 3.9
              : !backward && speed < 5.3;
        if (ok) clip = a.moveClip;
      }
    }
    if (clip !== a.moveClip) {
      a.moveClip = clip;
      a.moveAt = now;
    }

    const nominal = LOOP_SPEED[clip] ?? 1;
    const targetScale = clip === IDLE_CLIP ? 1 : Math.min(1.8, Math.max(0.6, speed / nominal));
    a.animScale += (targetScale - a.animScale) * (1 - Math.exp(-10 * span));

    // Lean into sharp turns; the model yaw itself belongs to the sim.
    let dyaw = pose.yaw - a.yaw;
    while (dyaw > Math.PI) dyaw -= Math.PI * 2;
    while (dyaw < -Math.PI) dyaw += Math.PI * 2;
    a.yaw = pose.yaw;
    const leanTarget = first
      ? 0
      : Math.min(0.3, Math.max(-0.3, -(dyaw / span) * Math.min(speed, 6) * 0.012));
    a.lean += (leanTarget - a.lean) * (1 - Math.exp(-12 * span));
    if (v.model) v.model.rotation.z = Math.abs(a.lean) > 0.001 ? a.lean : 0;

    if (!a.oneShot) this.loopTo(v, clip);
    if (a.loopAction) a.loopAction.timeScale = a.animScale;

    this.castAnim(v, pose, dt);
  }

  private castAnim(v: PlayerVisual, pose: Pose, dt: number): void {
    const a = v.anim;
    const model = v.model;
    const cast = pose.cast;
    if (!a) return;

    if (!cast) {
      this.clearDelivery(v);
      if (a.castAbility) {
        a.castAbility = '';
        a.castPhase = '';
        if (a.oneShot && a.castClip) {
          const castAction = a.oneShots.get(a.castClip);
          if (castAction && a.oneShot === castAction) this.stopOneShot(v);
        }
        a.castClip = '';
      }
      if (v.swingOn) {
        v.swingOn = false;
      }
      if (model) {
        if (model.rotation.y !== 0) model.rotation.y = 0;
        if (model.position.y !== a.baseY) model.position.y = a.baseY;
      }
      a.spinAngle = 0;
      return;
    }

    const def = this.defOf(cast.ability);
    if (def && cast.ability === 'sword_flying_blade') this.updateDelivery(v, cast, def);
    else this.clearDelivery(v);
    const newCast = a.castAbility !== cast.ability;
    if (newCast) {
      a.castAbility = cast.ability;
      a.castPhase = '';
      a.castClip = '';
      v.swingOn = false;
    }
    if (newCast && def && cast.ability === 'fire_bind') {
      const ox = v.group.position.x;
      const oz = v.group.position.z;
      const dx = cast.x - ox;
      const dz = cast.z - oz;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.05) {
        const windup = 'timeline' in def ? def.timeline.windup : 0.3;
        const hitAt = def.hits[0]?.at ?? 0.15;
        this.launchSnake(
          ox,
          oz,
          Math.atan2(dx, dz),
          Math.min(dist, def.range),
          Math.max(0.12, windup + hitAt),
        );
      }
    }
    if (a.castPhase !== cast.phase) {
      a.castPhase = cast.phase;
      const basic = cast.slot === -1;
      const steps = def?.anim.steps;
      const step = cast.step ?? 0;
      const stepClip =
        steps && steps.length > 0
          ? steps[((step % steps.length) + steps.length) % steps.length]
          : def?.anim.windup;
      // Basics resolve the whole combo step from `steps`; skills map windup
      // and active separately. Recovery never restarts a clip.
      let clip: string | undefined;
      if (basic) {
        if (cast.phase === 'windup' || (cast.phase === 'active' && !a.castClip)) clip = stepClip;
      } else if (cast.phase === 'windup') {
        clip = def?.anim.windup;
      } else if (cast.phase === 'active') {
        clip = def?.anim.active;
      }
      if (clip) {
        this.playOneShot(v, clip);
        a.castClip = clip;
        if (basic && v.swingTips.length > 0) {
          v.swingOn = true;
          for (const tip of v.swingTips) tip.at = 0;
        }
        // Play the swing inside its phase instead of letting a long clip get
        // cut off at active; that mismatch read as a delayed, mushy attack.
        if (def) {
          const phaseSec = phaseTicks(def, cast.phase, cast.step ?? 0) / TICK_RATE;
          const action = a.oneShots.get(clip);
          if (action && phaseSec > 0.02) {
            action.timeScale = Math.min(2.4, Math.max(0.9, action.getClip().duration / phaseSec));
          }
        }
      } else if (!basic && cast.phase === 'active' && a.castClip) {
        this.stopOneShot(v);
        a.castClip = '';
      }
    }

    if (!model || !def) return;
    if (cast.phase === 'active') {
      if (def.anim.spin) {
        a.spinAngle += ((def.anim.spin * Math.PI) / 180) * dt;
        model.rotation.y = a.spinAngle % (Math.PI * 2);
      }
      if (def.anim.arc) {
        const total = phaseTicks(def, 'active', cast.step ?? 0);
        const progress = Math.min(1, Math.max(0, 1 - cast.ticks / total));
        model.position.y = a.baseY + def.anim.arc * Math.sin(Math.PI * progress);
      }
    } else {
      if (model.rotation.y !== 0) model.rotation.y = 0;
      if (model.position.y !== a.baseY) model.position.y = a.baseY;
      a.spinAngle = 0;
    }
  }

  private clearDelivery(v: PlayerVisual): void {
    if (!v.deliverySword) return;
    this.scene.remove(v.deliverySword);
    this.disposeLoose(v.deliverySword);
    v.deliverySword = undefined;
    v.deliveryBlade = undefined;
    v.deliveryMode = '';
  }

  private makeDelivery(v: PlayerVisual, x: number, z: number): void {
    const blade = buildSwordProp();
    blade.scale.set(1.05, 1.7, 0.55);
    const group = new THREE.Group();
    group.add(blade);
    const glow = this.effectGlow(0xdff4ff, 0.9, 0.3);
    glow.position.y = 0.9;
    group.add(glow);
    group.position.set(x, 0.15, z);
    group.rotation.y = Math.atan2(v.group.position.x - x, v.group.position.z - z);
    this.scene.add(group);
    v.deliverySword = group;
    v.deliveryBlade = blade;
  }

  /**
   * Skill 1: sword shoots up from the caster's body and vanishes (tip up).
   * On active, a fresh sword drops straight down (tip down) at the aim point.
   */
  private updateDelivery(
    v: PlayerVisual,
    cast: NonNullable<Pose['cast']>,
    def: CastDef,
  ): void {
    const tipLen = 1.19 * 1.7;
    const mode = cast.phase === 'windup' ? 'rise' : cast.phase === 'active' ? 'drop' : '';
    if (!mode) {
      this.clearDelivery(v);
      return;
    }
    if (v.deliveryMode !== mode || !v.deliverySword || !v.deliveryBlade) {
      this.clearDelivery(v);
      if (mode === 'rise') this.makeDelivery(v, v.group.position.x, v.group.position.z);
      else this.makeDelivery(v, cast.x, cast.z);
      v.deliveryMode = mode;
      this.groundRings.spawn(
        cast.x,
        cast.z,
        0.5,
        def.hits[0]?.radius ?? 2,
        this.colorOf(cast.ability),
        0.55,
        0.8,
      );
    }
    const group = v.deliverySword;
    const blade = v.deliveryBlade;
    if (!group || !blade) return;
    if (mode === 'rise') {
      const total = Math.max(1, phaseTicks(def, 'windup'));
      const k = Math.max(0, Math.min(1, 1 - cast.ticks / total));
      const ease = 1 - (1 - k) * (1 - k);
      group.position.y = 0.15 + (7.5 - 0.15) * ease;
      blade.rotation.z = 0;
      return;
    }
    const hitAt = Math.max(0.05, def.hits[0]?.at ?? 0.3);
    const activeTotal = Math.max(1, phaseTicks(def, 'active'));
    const hitTicks = Math.max(1, Math.round(hitAt * TICK_RATE));
    const elapsed = Math.max(0, activeTotal - cast.ticks);
    const k = Math.max(0, Math.min(1, elapsed / hitTicks));
    if (k >= 1) {
      this.clearDelivery(v);
      return;
    }
    group.position.set(
      cast.x,
      tipLen + (7.0 - tipLen) * (1 - k) * (1 - k),
      cast.z,
    );
    blade.rotation.z = Math.PI;
  }

  private loopTo(v: PlayerVisual, clip: string): void {
    const a = v.anim;
    if (!a) return;
    const next = a.loops.get(clip) ?? a.loops.get(IDLE_CLIP) ?? null;
    if (!next) return;
    if (a.loopAction === next) {
      if (a.loopOut) {
        a.loopOut = false;
        next.reset().setLoop(THREE.LoopRepeat, Infinity).fadeIn(CROSS).play();
      }
      return;
    }
    const prev = a.loopAction;
    next.reset().setLoop(THREE.LoopRepeat, Infinity).fadeIn(CROSS).play();
    if (prev && prev !== next) prev.fadeOut(CROSS);
    a.loopAction = next;
    a.loopOut = false;
  }

  private flinch(v: PlayerVisual, heavy = false): void {
    const a = v.anim;
    if (!a || a.dead) return;
    this.playOneShot(v, heavy ? HIT_HEAVY_CLIP : HIT_CLIP);
  }

  private playOneShot(v: PlayerVisual, clip: string): void {
    const a = v.anim;
    if (!a || a.dead) return;
    const next = a.oneShots.get(clip);
    if (!next) return;
    if (a.oneShot === next && next.isRunning()) return;
    if (a.oneShot && a.oneShot !== next) a.oneShot.fadeOut(CROSS);
    if (a.loopAction && !a.loopOut) {
      a.loopAction.fadeOut(CROSS);
      a.loopOut = true;
    }
    next.reset().setLoop(THREE.LoopOnce, 1);
    next.clampWhenFinished = false;
    next.timeScale = 1;
    next.fadeIn(CROSS).play();
    a.oneShot = next;
  }

  private stopOneShot(v: PlayerVisual): void {
    const a = v.anim;
    if (!a) return;
    if (a.oneShot) {
      a.oneShot.fadeOut(CROSS);
      a.oneShot = null;
    }
  }

  private playDeath(v: PlayerVisual): void {
    const a = v.anim;
    if (!a) return;
    if (a.loopAction) {
      a.loopAction.fadeOut(CROSS);
      a.loopAction = null;
    }
    a.loopOut = false;
    if (a.oneShot) {
      a.oneShot.fadeOut(CROSS);
      a.oneShot = null;
    }
    const next = a.death;
    if (!next) return;
    next.clampWhenFinished = true;
    next.timeScale = 1;
    next.reset().setLoop(THREE.LoopOnce, 1).fadeIn(CROSS).play();
  }

  private hitAnimAt(x: number, z: number, heavy = false): void {
    let best: PlayerVisual | null = null;
    let bd = 1.5;
    for (const v of this.meshes.values()) {
      if (!v.anim || !v.group.visible || v.anim.dead) continue;
      const d = Math.hypot(v.group.position.x - x, v.group.position.z - z);
      if (d < bd) {
        bd = d;
        best = v;
      }
    }
    if (best) this.flinch(best, heavy);
  }

  private castTelegraph(
    v: PlayerVisual,
    def: CastDef | null,
    cast: NonNullable<Pose['cast']>,
    pose: Pose,
    enemy: boolean,
    now: number,
  ): void {
    const hit = def?.hits[0];
    const activeDebug = this.hitboxDebug && cast.phase === 'active';
    const show = enemy && cast.phase === 'windup';
    const color = activeDebug ? 0xff3bff : def ? this.colorOf(cast.ability) : 0xffffff;
    const alpha = activeDebug ? 0.34 : 0.5 + Math.sin(now * 0.012) * 0.12;

    v.tRing.visible = false;
    v.tSector.visible = false;
    v.tLine.visible = false;
    if (!hit || (!show && !activeDebug)) return;

    v.tRingMat.color.setHex(color);
    v.tSectorMat.color.setHex(color);
    v.tLineMat.color.setHex(color);
    v.tRingMat.opacity = alpha;
    v.tSectorMat.opacity = alpha;
    v.tLineMat.opacity = alpha;

    // The cast snapshot owns the aim; only direction shapes stay anchored to
    // the moving caster. Direction comes from the unit vector the sim saved.
    const directional = !def || !('cast' in def) || def.cast === 'direction';
    const ox = directional ? pose.x : cast.x;
    const oz = directional ? pose.z : cast.z;
    const yaw = Math.atan2(cast.dx, cast.dz);
    if (hit.shape === 'cone') {
      v.tSector.visible = true;
      const angle = hit.angle ?? 90;
      if (v.tSector.geometry !== this.sector(angle)) v.tSector.geometry = this.sector(angle);
      v.tSector.position.set(ox, 0.06, oz);
      v.tSector.rotation.y = directional ? yaw : Math.atan2(cast.x - pose.x, cast.z - pose.z);
      v.tSector.scale.set(hit.radius ?? 2, 1, hit.radius ?? 2);
      return;
    }
    if (hit.shape === 'line') {
      const length = hit.length ?? 6;
      const width = (hit.width ?? 1) / 2;
      v.tLine.visible = true;
      v.tLine.position.set(
        ox + Math.sin(yaw) * (length / 2),
        0.06,
        oz + Math.cos(yaw) * (length / 2),
      );
      v.tLine.rotation.set(Math.PI / 2, 0, -yaw);
      v.tLine.scale.set(width, length / 2, 1);
      return;
    }
    if (hit.shape === 'projectile') {
      const length = hit.range ?? 6;
      const width = (hit.width ?? 1) / 2;
      v.tLine.visible = true;
      v.tLine.position.set(
        ox + Math.sin(yaw) * (length / 2),
        0.06,
        oz + Math.cos(yaw) * (length / 2),
      );
      v.tLine.rotation.set(Math.PI / 2, 0, -yaw);
      v.tLine.scale.set(width, length / 2, 1);
      return;
    }
    v.tRing.visible = true;
    v.tRing.position.set(directional ? pose.x : cast.x, 0.06, directional ? pose.z : cast.z);
    v.tRing.scale.setScalar(Math.max(0.4, hit.radius ?? 0.9) * 1.08);
  }

  private updateCast(v: PlayerVisual, id: string, pose: Pose, now: number): void {
    const cast = pose.cast;
    if (!cast) {
      if (v.castPhase) {
        v.castPhase = '';
        v.castFxAbility = '';
        v.lastCastAbility = '';
        v.tRing.visible = false;
        v.tSector.visible = false;
        v.tLine.visible = false;
      }
      return;
    }
    const def = this.defOf(cast.ability);
    if (v.lastCastAbility !== cast.ability) {
      this.beginCast(v, cast.ability, pose.x, pose.z, pose.yaw, now, true);
    }
    if (cast.phase === 'active' && v.castPhase !== 'active' && def) {
      this.castActiveFx(v, def, cast.ability, pose);
    }
    v.castPhase = cast.phase;
    this.castTelegraph(v, def, cast, pose, id !== this.localId, now);
  }

  private updateSustain(v: PlayerVisual, pose: Pose, dt: number): void {
    const kit = pose.kit;
    const alive = pose.alive;

    const shieldOn = alive && pose.shield > 0;
    v.shield.visible = shieldOn;
    v.phantoms.visible = shieldOn && kit === 'thai_hu_kiem_tong';
    if (shieldOn) {
      (v.shield.material as THREE.ShaderMaterial).uniforms.uAlpha.value =
        0.55 + Math.sin(performance.now() * 0.006) * 0.15;
      v.phantoms.rotation.y += dt * 1.8;
    }
    if (v.shieldWas > 0 && pose.shield === 0 && alive) {
      this.waves.spawn(pose.x, pose.z, 0x9fdcff, 1.2, 2.2, 0.35, 0.7);
      this.fx.burst(pose.x, 0.9, pose.z, {
        count: 16,
        color: 0xdff4ff,
        speed: 5,
        life: 0.4,
        size: 0.4,
        gravity: 5,
        up: 0.8,
      });
    }
    v.shieldWas = pose.shield;

    const bellOn = alive && pose.dr && kit === 'ham_son_chuy_mon';
    v.bell.visible = bellOn;
    v.bellRim.visible = bellOn;
    if (!v.domeWas && bellOn) {
      v.bell.scale.setScalar(0.35);
      v.bellRim.scale.setScalar(0.35);
      this.waves.spawn(pose.x, pose.z, 0xffd27a, 0.7, 2.1, 0.35, 0.65);
    }
    if (bellOn) {
      const s = Math.min(1, v.bell.scale.x + dt * 4.5);
      v.bell.scale.setScalar(s);
      v.bellRim.scale.setScalar(s);
      v.bell.rotation.y += dt * 0.35;
      (v.bell.material as THREE.ShaderMaterial).uniforms.uAlpha.value =
        0.65 + Math.sin(performance.now() * 0.004) * 0.1;
    } else {
      v.bell.scale.setScalar(1);
      v.bellRim.scale.setScalar(1);
    }
    v.domeWas = bellOn;

    const drunkOn = alive && pose.evading && kit === 'xich_diem_long_bang';
    if (drunkOn && !v.evadeWas) this.drunkFx(pose.x, pose.z, pose.yaw);
    v.drunkAura.visible = drunkOn;
    if (drunkOn) {
      const mat = v.drunkAura.material as THREE.ShaderMaterial;
      mat.uniforms.uAlpha.value = 0.7 + Math.sin(performance.now() * 0.008) * 0.2;
      v.drunkAura.rotation.y += dt * 1.4;
      v.drunkAura.scale.setScalar(1 + Math.sin(performance.now() * 0.006) * 0.06);
      v.sustainT -= dt;
      if (v.sustainT <= 0) {
        v.sustainT = 0.6;
        this.spawnButterflies(pose.x, pose.z, 2);
        this.fx.burst(pose.x + (Math.random() - 0.5) * 1.2, 1.2, pose.z + (Math.random() - 0.5) * 1.2, {
          count: 1,
          color: 0xffb057,
          speed: 0.5,
          life: 0.5,
          size: 0.24,
          gravity: -0.6,
        });
      }
    }
    v.evadeWas = drunkOn;

    const whirlOn =
      alive &&
      kit === 'ham_son_chuy_mon' &&
      pose.cast?.ability === 'hammer_whirl' &&
      pose.cast.phase === 'active';
    if (v.whirl || whirlOn) {
      const group = this.ensureWhirl(v);
      group.visible = whirlOn;
      if (whirlOn) {
        group.rotation.y += dt * 6;
        const mat = group.userData.vortexMat as THREE.ShaderMaterial | undefined;
        if (mat) mat.uniforms.uTime.value = performance.now() / 1000;
      }
    }
  }

  private paint(id: string, v: PlayerVisual, pose: Pose, dt: number): void {
    const now = performance.now();
    const cast = pose.cast;
    if (cast?.ability === 'hammer_leap' && cast.phase === 'active') {
      v.leapAir = true;
      v.leapDx = cast.dx;
      v.leapDz = cast.dz;
    } else if (v.leapAir) {
      v.leapAir = false;
      if (pose.alive) this.leapLandingFx(pose.x, pose.z, v.leapDx, v.leapDz);
    }
    let kx = 0;
    let kz = 0;
    if (v.knockAt > 0) {
      const f = 1 - (now - v.knockAt) / 120;
      if (f > 0) {
        kx = v.knockX * f;
        kz = v.knockZ * f;
      } else {
        v.knockAt = 0;
      }
    }
    v.group.position.set(pose.x + kx, 0, pose.z + kz);
    v.group.rotation.y = pose.yaw;
    v.combo = pose.combo;

    if (v.flashUntil > now) {
      v.flashFx.visible = true;
      v.flashMat.opacity = Math.min(1, (v.flashUntil - now) / Math.max(1, v.flashDur));
    } else {
      v.flashFx.visible = false;
    }

    if (v.body) {
      const bodyMat = v.body.material as THREE.MeshLambertMaterial;
      if (!pose.alive) bodyMat.color.setHex(0x4b5563);
      else bodyMat.color.setHex(id === this.localId ? 0x5aa9ff : 0xff9a5a);
    }
    if (v.nose) v.nose.visible = pose.alive;

    if (v.ring) v.ring.visible = pose.alive;

    if (v.statusRing) {
      let color = 0;
      let label = '';
      if (pose.alive && pose.stunned) {
        color = 0xffffff;
        label = 'CHOÁNG';
      } else if (pose.alive && pose.rooted) {
        color = 0x51f28a;
        label = 'ĐỊNH';
      } else if (pose.alive && pose.dr) color = 0xffd27a;
      else if (pose.alive && pose.wounded) color = 0xff4d4d;
      else if (pose.alive && pose.slowed) color = 0x6fb7ff;
      v.statusRing.visible = color !== 0;
      if (color !== 0) {
        const mat = v.statusRing.material as THREE.MeshBasicMaterial;
        if (mat.color.getHex() !== color) mat.color.setHex(color);
        mat.opacity = 0.28 + Math.sin(now * 0.0045 + pose.x + pose.z) * 0.1;
      }
      if (label !== v.statusLabel) {
        v.statusLabel = label;
        v.statusTextMat.map = label
          ? this.statusTexture(label, label === 'CHOÁNG' ? '#ffffff' : '#b8ffd0')
          : null;
        v.statusTextMat.needsUpdate = true;
      }
      v.statusText.visible = label !== '';
    }

    this.updateSustain(v, pose, dt);
    this.updateCast(v, id, pose, now);

    const frac = pose.maxHp > 0 ? Math.max(0, Math.min(1, pose.hp / pose.maxHp)) : 0;
    if (v.barIndex >= 0) {
      if (pose.alive) {
        const head = this.tmpPos.set(pose.x, v.headY, pose.z).project(this.camera);
        const ndcX = head.x;
        const ndcY = head.y;
        const ndcZ = head.z;
        const centerPx = BAR_SCREEN_GAP + BAR_SCREEN_H / 2;
        this.tmpPos.set(ndcX, ndcY + (centerPx * 2) / innerHeight, ndcZ).unproject(this.camera);
        const barX = this.tmpPos.x;
        const barY = this.tmpPos.y;
        const barZ = this.tmpPos.z;
        this.barView.copy(this.tmpPos).applyMatrix4(this.camera.matrixWorldInverse);
        const depth = Math.max(0.1, -this.barView.z);
        const pxPerWorld = innerHeight / (2 * Math.tan((this.camera.fov * Math.PI) / 360) * depth);
        const barW = BAR_SCREEN_W / pxPerWorld;
        const barH = BAR_SCREEN_H / pxPerWorld;
        this.tmpQuat.copy(this.camera.quaternion);
        this.barRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion);

        this.tmpPos.set(barX, barY, barZ);
        this.tmpScale.set(barW, barH, 1);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        this.barBg.setMatrixAt(v.barIndex, this.tmpMat);

        const fillW = Math.max(0.001, frac) * barW;
        this.tmpPos
          .set(barX, barY, barZ)
          .addScaledVector(this.barRight, -(barW - fillW) / 2);
        this.tmpScale.set(fillW, barH, 1);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        this.barFill.setMatrixAt(v.barIndex, this.tmpMat);
        this.barFill.setColorAt(
          v.barIndex,
          this.tmpColor.setHex(id === this.localId ? 0x51e08a : 0xff4d5a),
        );

        this.tmpPos.set(barX, barY, barZ);
        this.tmpScale.set(barW, barH, 1);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        this.barFrame.setMatrixAt(v.barIndex, this.tmpMat);

        if (v.statusText.visible) {
          const textPx = BAR_SCREEN_GAP + BAR_SCREEN_H + 6 + STATUS_SCREEN_H / 2;
          const bob = Math.sin(now * 0.006) * 2;
          this.tmpPos
            .set(ndcX, ndcY + ((textPx + bob) * 2) / innerHeight, ndcZ)
            .unproject(this.camera);
          v.statusText.position.set(
            this.tmpPos.x - v.group.position.x,
            this.tmpPos.y - v.group.position.y,
            this.tmpPos.z - v.group.position.z,
          );
          v.statusText.scale.set(STATUS_SCREEN_W / pxPerWorld, STATUS_SCREEN_H / pxPerWorld, 1);
        }
      } else {
        this.hideBar(v.barIndex);
      }
    }

    if (v.shadowIndex >= 0) {
      if (pose.alive) {
        this.tmpPos.set(pose.x, 0.03, pose.z);
        this.tmpScale.setScalar(1);
        this.tmpMat.compose(this.tmpPos, this.shadowQuat, this.tmpScale);
        this.shadowMesh.setMatrixAt(v.shadowIndex, this.tmpMat);
      } else {
        this.hideShadow(v.shadowIndex);
      }
    }

    if (v.anim) this.animate(v, pose, dt);
    this.poseHammerRig(v, pose, dt);
    this.swingTrail(v);
  }

  private poseHammerRig(v: PlayerVisual, pose: Pose, dt: number): void {
    const rig = v.hammerRig;
    const model = v.model;
    if (!rig || !model) return;
    const cast = pose.cast;
    const phase = cast?.phase;
    const leap =
      pose.alive &&
      cast?.ability === 'hammer_leap' &&
      (phase === 'windup' || phase === 'active' || phase === 'recovery');
    const whirl =
      pose.alive &&
      cast?.ability === 'hammer_whirl' &&
      (phase === 'windup' || phase === 'active');
    const leapDef = leap ? abilityById('hammer_leap') : null;
    const leapProgress =
      leap && leapDef && cast
        ? phase === 'active'
          ? Math.min(1, Math.max(0, 1 - cast.ticks / Math.max(1, phaseTicks(leapDef, 'active'))))
          : phase === 'recovery'
            ? 1
            : 0
        : 0;
    const special = leap || whirl;
    if (special) {
      model.getWorldQuaternion(this.qModel);
      this.frontForward.set(0, 0, 1).applyQuaternion(this.qModel);
      this.frontRight.set(1, 0, 0).applyQuaternion(this.qModel);
    }
    const baseY = v.anim?.baseY ?? 0;
    const lift = model.position.y - baseY;
    const k = 1 - Math.exp(-(special ? 70 : 22) * Math.max(0.001, dt));
    for (const r of rig) {
      const bone = r.holder.parent;
      if (special && bone) {
        // Both mauls are carried at a grip point in front of the chest:
        // side by side while airborne, driven down/forward together for the
        // smash, and held ahead of the body during the spin.
        let dx: number;
        let dy: number;
        let dz: number;
        let height: number;
        let ahead: number;
        let lateral: number;
        if (whirl) {
          dx = r.side * 0.06;
          dy = 0.05;
          dz = 1;
          height = 1.25;
          ahead = 0.32;
          lateral = r.side * 0.28;
        } else {
          const swing = Math.min(1, Math.max(0, (leapProgress - 0.6) / 0.28));
          dx = r.side * (0.07 + 0.07 * swing);
          dy = 0.28 - 0.94 * swing;
          dz = 0.98 - 0.25 * swing;
          height = 1.5 - 0.4 * swing;
          ahead = 0.3 + 0.05 * swing;
          lateral = r.side * 0.18;
        }
        this.dirScratch.set(dx, dy, dz).normalize().applyQuaternion(this.qModel);
        this.qDesired.setFromUnitVectors(UP_AXIS, this.dirScratch);
        bone.getWorldQuaternion(this.qBone);
        this.qDesired.premultiply(this.qBone.invert());
        r.holder.quaternion.slerp(this.qDesired, k);
        r.prop.quaternion.slerp(this.qIdentity, k);
        this.frontWorld.copy(v.group.position);
        this.frontWorld.y += lift + height;
        this.frontWorld.addScaledVector(this.frontForward, ahead);
        this.frontWorld.addScaledVector(this.frontRight, lateral);
        bone.worldToLocal(this.frontLocal.copy(this.frontWorld));
        r.holder.position.lerp(this.frontLocal, k);
        continue;
      }
      this.qRest.setFromEuler(r.restHolder);
      r.holder.quaternion.slerp(this.qRest, k);
      this.qRest.setFromEuler(r.restProp);
      r.prop.quaternion.slerp(this.qRest, k);
      r.holder.position.lerp(r.restPos, k);
    }
  }

  /**
   * Bone-accurate weapon swing trail: samples every attached weapon tip and
   * emits a ribbon segment only when that tip moves relative to the character,
   * so walking never paints a slash.
   */
  private swingTrail(v: PlayerVisual): void {
    if (!v.swingOn || v.swingTips.length === 0 || !v.anim || v.anim.dead) return;
    const now = performance.now();
    const core = v.trailCore;
    const glow = v.trailGlow;
    for (const tip of v.swingTips) {
      tip.obj.getWorldPosition(this.swingTipWorld);
      this.swingTipLocal.copy(this.swingTipWorld);
      v.group.worldToLocal(this.swingTipLocal);
      const lx = this.swingTipLocal.x;
      const ly = this.swingTipLocal.y;
      const lz = this.swingTipLocal.z;
      if (tip.at === 0) {
        tip.at = now;
        tip.x = this.swingTipWorld.x;
        tip.y = this.swingTipWorld.y;
        tip.z = this.swingTipWorld.z;
        tip.lx = lx;
        tip.ly = ly;
        tip.lz = lz;
        continue;
      }
      if (now - tip.at < 16) continue;
      tip.at = now;
      const ddx = lx - tip.lx;
      const ddy = ly - tip.ly;
      const ddz = lz - tip.lz;
      // Ignore body translation: only weapon movement in character space cuts.
      if (ddx * ddx + ddy * ddy + ddz * ddz < 0.0025) continue;
      const tx = this.swingTipWorld.x;
      const ty = this.swingTipWorld.y;
      const tz = this.swingTipWorld.z;
      const sx = tx - tip.x;
      const sz = tz - tip.z;
      const len = Math.hypot(sx, sz);
      const ox = len > 1e-4 ? (-sz / len) * 0.04 : 0;
      const oz = len > 1e-4 ? (sx / len) * 0.04 : 0;
      this.strips.add(tip.x, tip.y, tip.z, tx, ty, tz, core, 0.95, 0.26);
      this.strips.add(
        tip.x + ox,
        tip.y - 0.03,
        tip.z + oz,
        tx + ox,
        ty - 0.03,
        tz + oz,
        glow,
        0.6,
        0.3,
      );
      this.strips.add(
        tip.x - ox,
        tip.y - 0.06,
        tip.z - oz,
        tx - ox,
        ty - 0.06,
        tz - oz,
        glow,
        0.4,
        0.34,
      );
      tip.x = tx;
      tip.y = ty;
      tip.z = tz;
      tip.lx = lx;
      tip.ly = ly;
      tip.lz = lz;
    }
  }

  private spawnEffect(id: number, pose: EffectPose): EffectVisual {
    const root = new THREE.Group();
    root.position.set(pose.x, 0, pose.z);
    const v: EffectVisual = {
      id,
      root,
      ability: pose.ability,
      kind: pose.kind,
      color: this.colorOf(pose.ability),
      x: pose.x,
      z: pose.z,
      px: pose.x,
      pz: pose.z,
      vx: pose.vx,
      vz: pose.vz,
      radius: pose.radius,
      delay: pose.delay,
      initialDelay: pose.delay,
      step: pose.step,
      trail: 0,
      impacted: false,
      late: false,
      mesh: null,
      sprites: null,
      wings: null,
    };
    if (pose.kind === 'projectile') this.buildProjectile(v, pose);
    else if (pose.kind === 'burst') {
      if (pose.ability === 'sword_twin_burst') {
        const key = `${pose.owner}:twin`;
        const seq = this.twinSeq.get(key) ?? 0;
        this.twinSeq.set(key, seq + 1);
        v.late = seq % 2 === 1;
      }
      this.buildBurst(v, pose);
    } else this.buildField(v, pose);
    this.scene.add(root);
    this.effects.set(id, v);
    return v;
  }

  private effectMaterial(color: number, opacity = 0.9): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
  }

  private effectGlow(color: number, size: number, opacity = 0.8): THREE.Sprite {
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.softTex,
        color,
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    sprite.scale.setScalar(size);
    return sprite;
  }

  private buildProjectile(v: EffectVisual, pose: EffectPose): void {
    if (pose.ability === 'fire_dragon_fan') {
      const wingMat = this.effectMaterial(0xff4d1a, 0.7);
      const wingL = new THREE.Mesh(GEO.wing, wingMat);
      wingL.rotation.x = -Math.PI / 2;
      wingL.rotation.z = 0.5;
      wingL.position.set(-0.55, 0.02, 0.05);
      wingL.scale.set(1.1, 0.8, 1);
      const wingR = new THREE.Mesh(GEO.wing, wingMat);
      wingR.rotation.x = -Math.PI / 2;
      wingR.rotation.z = -0.5;
      wingR.position.set(0.55, 0.02, 0.05);
      wingR.scale.set(1.1, 0.8, 1);
      v.root.add(wingL, wingR);
      v.wings = [wingL, wingR];
      const sprites: THREE.Sprite[] = [];
      for (let i = 0; i < 7; i++) {
        const sprite = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: this.softTex,
            color: i === 0 ? 0xffd27a : i < 3 ? 0xff9a3d : i < 5 ? v.color : 0xd7261e,
            transparent: true,
            opacity: 0.95 - i * 0.08,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        );
        sprite.scale.setScalar(0.7 - i * 0.075);
        v.root.add(sprite);
        sprites.push(sprite);
      }
      v.sprites = sprites;
      v.root.position.y = 1.0;
      return;
    }

    if (pose.ability === 'sword_flying_blade') {
      const sword = buildSwordProp();
      sword.scale.setScalar(1.45);
      v.root.add(sword);
      v.mesh = sword;
      const glow = this.effectGlow(0xdff4ff, 2.2, 0.6);
      v.root.add(glow);
      v.root.position.y = 1.05;
      return;
    }

    if (pose.ability === 'sword_basic') {
      if (pose.step === 2) {
        // Third hit: a compact, flat spectral greatsword flying tip-first.
        const sword = this.spectralGreatsword();
        v.root.add(sword);
        v.mesh = sword;
        v.root.add(this.effectGlow(0x9fdcff, 1.0, 0.25));
        v.root.position.y = 1.0;
        return;
      }
      if (pose.step === 3) {
        // Finisher delivery: a clean white blade streak; the cluster appears on hit.
        const mesh = new THREE.Mesh(GEO.blade, this.effectMaterial(0xf2f9ff, 0.95));
        mesh.rotation.x = Math.PI / 2;
        mesh.scale.set(3.0, 2.8, 0.55);
        v.root.add(mesh);
        v.mesh = mesh;
        v.root.add(this.effectGlow(0xdff4ff, 1.3, 0.4));
        v.root.position.y = 1.0;
        return;
      }
      if (pose.step === 0 || pose.step === 1) {
        // Fast hits: a thin spectral blade streak; the X appears at the hits.
        const mesh = new THREE.Mesh(GEO.blade, this.effectMaterial(0xeaf6ff, 0.9));
        mesh.rotation.x = Math.PI / 2;
        mesh.scale.set(1.5, 2.4, 0.6);
        v.root.add(mesh);
        v.mesh = mesh;
        v.root.add(this.effectGlow(0x9fdcff, 1.3, 0.5));
        v.root.position.y = 0.95;
        return;
      }
      // Charged finisher / legacy unstepped basics: heavy crescent telegraph.
      const mesh = new THREE.Mesh(GEO.crescent, this.effectMaterial(0xdff4ff, 0.95));
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.z = -Math.PI / 2;
      mesh.scale.setScalar(Math.max(0.8, pose.radius));
      v.root.add(mesh);
      v.mesh = mesh;
      const glow = this.effectGlow(0x9fdcff, 1.6, 0.55);
      v.root.add(glow);
      v.root.position.y = 0.9;
      return;
    }

    const mesh = new THREE.Mesh(GEO.sphere, this.effectMaterial(v.color));
    mesh.scale.setScalar(Math.max(0.6, pose.radius / 0.35));
    v.root.add(mesh);
    v.mesh = mesh;
    v.root.add(this.effectGlow(v.color, 2.0, 0.7));
    v.root.position.y = 0.95;
  }

  private buildBurst(v: EffectVisual, pose: EffectPose): void {
    const def = this.defOf(pose.ability);
    const hit = def?.hits[0];
    if (pose.ability === 'sword_flying_blade') {
      this.groundRings.spawn(pose.x, pose.z, 0.5, pose.radius, v.color, 0.65, 0.5);
      return;
    }
    if (pose.ability === 'sword_twin_burst') {
      const mat = this.effectMaterial(v.color, 0.6);
      mat.map = this.runeTex;
      const mesh = new THREE.Mesh(GEO.disc, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = 0.08;
      mesh.scale.setScalar(pose.radius);
      v.root.add(mesh);
      v.mesh = mesh;
      this.groundRunes.spawn(pose.x, pose.z, pose.radius * 0.9, pose.radius, v.color, 0.8, 0.55);
      return;
    }
    if (pose.ability === 'fire_bind') {
      this.groundRunes.spawn(pose.x, pose.z, 0.5, 0.9, v.color, 0.7, 0.6);
      return;
    }
    if (pose.ability === 'fire_field') {
      this.groundRunes.spawn(pose.x, pose.z, pose.radius * 0.85, pose.radius, v.color, 0.75, 0.5);
      this.groundCracks.spawn(pose.x, pose.z, pose.radius * 0.9, pose.radius, 0xff3b1f, 0.7, 0.6);
      return;
    }
    if (hit?.shape === 'circle' && pose.ability !== 'hammer_leap' && pose.ability !== 'hammer_whirl') {
      this.groundRings.spawn(pose.x, pose.z, pose.radius * 0.65, pose.radius, v.color, 0.5, 0.35);
    }
  }

  private buildField(v: EffectVisual, pose: EffectPose): void {
    const rune = this.effectMaterial(v.color, 0.38);
    rune.map = this.runeTex;
    const disc = new THREE.Mesh(GEO.disc, rune);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.085;
    disc.scale.setScalar(pose.radius * 0.82);
    v.root.add(disc);
    v.mesh = disc;
    v.radiusScale = 0.82;

    const swirl = new THREE.Mesh(GEO.disc, this.effectMaterial(0xffd27a, 0.3));
    swirl.material.map = this.softTex;
    swirl.rotation.x = -Math.PI / 2;
    swirl.position.y = 0.09;
    swirl.scale.setScalar(pose.radius * 0.9);
    v.root.add(swirl);

    const edge = new THREE.Mesh(GEO.torus, this.effectMaterial(v.color, 0.3));
    edge.rotation.x = Math.PI / 2;
    edge.position.y = 0.12;
    edge.scale.setScalar(pose.radius);
    v.root.add(edge);

    this.groundCracks.spawn(pose.x, pose.z, pose.radius * 0.9, pose.radius * 1.05, 0xff3b1f, 0.65, pose.ttl / TICK_RATE);
  }

  private updateEffect(v: EffectVisual, pose: EffectPose, dt: number, nowSec: number): void {
    v.px = v.x;
    v.pz = v.z;
    v.x = pose.x;
    v.z = pose.z;
    v.vx = pose.vx;
    v.vz = pose.vz;
    v.radius = pose.radius;
    v.delay = pose.delay;

    if (v.kind === 'projectile') {
      this.updateProjectile(v, dt, nowSec);
      return;
    }
    if (v.kind === 'burst') {
      this.updateBurst(v, pose, nowSec);
      return;
    }
    v.root.position.set(v.x, 0, v.z);
    if (v.mesh) {
      v.mesh.rotation.z += dt * 0.8;
      const pulse = 1 + Math.sin(nowSec * 5) * 0.03;
      v.mesh.scale.setScalar(v.radius * pulse * (v.radiusScale ?? 1));
    }
    v.trail -= dt;
    if (v.trail <= 0) {
      v.trail = 0.07;
      const a = Math.random() * Math.PI * 2;
      const r = v.radius * (0.85 + Math.random() * 0.15);
      this.fx.burst(v.x + Math.cos(a) * r, 0.3, v.z + Math.sin(a) * r, {
        count: 1,
        color: v.color,
        speed: 0.4,
        life: 0.5,
        size: 0.3,
        gravity: -1.6,
        up: 0.3,
      });
      if (Math.random() < 0.4) {
        this.dust.trail(v.x + (Math.random() - 0.5) * 2, 0.1, v.z + (Math.random() - 0.5) * 2, 0x4a4f55, 0.6);
      }
    }
  }

  private updateProjectile(v: EffectVisual, dt: number, nowSec: number): void {
    v.root.position.set(v.x, v.root.position.y === 0 ? 0.9 : v.root.position.y, v.z);
    const yaw = Math.atan2(v.vx, v.vz);
    v.root.rotation.y = yaw;
    if (v.ability === 'sword_flying_blade' && v.mesh) {
      v.mesh.rotation.y += dt * 16;
    }
    if (v.sprites) {
      for (let i = 0; i < v.sprites.length; i++) {
        const sprite = v.sprites[i];
        sprite.position.set(
          Math.sin(nowSec * 9 - i * 0.8) * i * 0.12,
          Math.sin(nowSec * 7 - i * 0.6) * 0.1,
          -i * 0.36,
        );
      }
      if (v.wings) {
        const flap = 1 + Math.sin(nowSec * 20) * 0.35;
        v.wings[0].scale.x = 1.1 * flap;
        v.wings[1].scale.x = 1.1 * flap;
      }
      this.fx.trail(
        v.x - Math.sin(yaw) * 2.4,
        0.55,
        v.z - Math.cos(yaw) * 2.4,
        0x5a2a14,
        0.6,
      );
    } else if (v.ability === 'sword_flying_blade') {
      this.strips.add(v.px, 1.05, v.pz, v.x, 1.05, v.z, 0xdff4ff, 0.9, 0.22);
      this.strips.add(v.px, 0.75, v.pz, v.x, 0.75, v.z, 0x3aa8ff, 0.65, 0.32);
    } else if (v.ability === 'sword_basic') {
      if (v.step === 2) {
        // Flat greatsword trail: two lines on the blade's actual plane.
        this.strips.add(v.px, 1.0, v.pz, v.x, 1.0, v.z, 0xf2f9ff, 0.9, 0.22);
        this.strips.add(v.px, 0.9, v.pz, v.x, 0.9, v.z, 0x3aa8ff, 0.55, 0.3);
      } else if (v.step === 3) {
        this.strips.add(v.px, 1.0, v.pz, v.x, 1.0, v.z, 0xf2f9ff, 1.1, 0.22);
        this.strips.add(v.px, 0.8, v.pz, v.x, 0.8, v.z, 0x9fdcff, 0.8, 0.3);
      } else {
        this.strips.add(v.px, 0.9, v.pz, v.x, 0.9, v.z, 0x9fdcff, 0.7, 0.14);
      }
    } else {
      v.trail -= dt;
      if (v.trail <= 0) {
        v.trail = 0.03;
        this.fx.trail(v.x, 0.9, v.z, v.color, 0.4);
      }
    }
  }

  private updateBurst(v: EffectVisual, pose: EffectPose, nowSec: number): void {
    v.root.position.set(v.x, 0, v.z);
    if (!v.impacted && v.delay <= 0) {
      v.impacted = true;
      if (v.mesh && (v.ability === 'sword_flying_blade' || v.ability === 'sword_twin_burst')) {
        v.mesh.visible = false;
      }
      this.impact(v);
    }
    if (!v.impacted && v.ability === 'sword_flying_blade' && v.mesh) {
      const k = v.initialDelay > 0 ? Math.max(0, v.delay / v.initialDelay) : 0;
      v.mesh.position.y = 0.8 + 2.2 * k;
      v.mesh.rotation.y += 0.35;
    }
    if (!v.impacted && v.ability === 'sword_twin_burst' && v.mesh) {
      v.mesh.rotation.z += 0.03;
      ((v.mesh as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity =
        0.4 + Math.sin(nowSec * 14) * 0.2;
    }
  }

  private impact(v: EffectVisual): void {
    const x = v.x;
    const z = v.z;
    const color = v.color;
    const radius = v.radius;
    switch (v.ability) {
      case 'sword_flying_blade':
        this.waves.spawn(x, z, 0xdff4ff, 0.6, 2.2, 0.4, 0.8);
        this.waves.spawn(x, z, 0x3aa8ff, 0.3, 1.4, 0.28, 0.6);
        this.groundCracks.spawn(x, z, 1.6, 2, 0x9fdcff, 0.65, 0.6);
        this.fx.burst(x, 0.9, z, {
          count: 14,
          color: 0xeaf6ff,
          speed: 7,
          life: 0.4,
          size: 0.42,
          gravity: 10,
          up: 1.5,
        });
        this.fx.burst(x, 0.6, z, {
          count: 8,
          color: 0x3aa8ff,
          speed: 5,
          life: 0.6,
          size: 0.5,
          gravity: 15,
        });
        this.shakeAt(x, z, 0.16);
        break;
      case 'sword_twin_burst': {
        const late = v.late;
        this.beams.spawn(
          x,
          z,
          late ? 1.1 : 1.8,
          late ? 8 : 6,
          late ? 0xffffff : 0x3a5cff,
          late ? 0.95 : 0.9,
          0.32,
        );
        this.glows.spawn(x, 1.4, z, late ? 0xffffff : 0x4466ff, 5, 0.28, 0.95);
        this.waves.spawn(x, z, late ? 0xffffff : 0x4466ff, 0.6, radius * 1.1, 0.4, 0.75);
        this.fx.burst(x, 0.6, z, {
          count: 14,
          color: late ? 0xffffff : 0x4466ff,
          speed: 6,
          life: 0.4,
          size: 0.45,
          gravity: 6,
          up: 1.2,
        });
        this.shakeAt(x, z, 0.14);
        break;
      }
      case 'hammer_roar':
        for (let i = 0; i < 3; i++) {
          this.later(i * 0.1, () => {
            this.waves.spawn(x, z, 0xf2b632, 0.6, 3.5, 0.45, 0.75);
            this.dust.pull(x, 0.3, z, 3.2, 6, 0x9c8a6a, 0.9, 0.4, 6);
          });
        }
        this.fx.burst(x, 0.9, z, {
          count: 16,
          color: 0xff6a4d,
          speed: 6,
          life: 0.4,
          size: 0.45,
          gravity: 7,
          up: 1.2,
        });
        this.shakeAt(x, z, 0.26);
        break;
      case 'fire_bind':
        this.spawnCoil(x, z);
        this.groundRunes.spawn(x, z, 0.8, 1.4, color, 0.8, 0.6);
        this.groundCracks.spawn(x, z, 0.9, 1.4, color, 0.7, 0.7);
        this.fx.burst(x, 0.8, z, {
          count: 14,
          color,
          speed: 4.5,
          life: 0.45,
          size: 0.4,
          gravity: 3,
          up: 1,
        });
        this.shakeAt(x, z, 0.1);
        break;
      case 'fire_field':
        this.groundRunes.spawn(x, z, radius * 0.8, radius, color, 0.8, 0.6);
        this.groundCracks.spawn(x, z, radius * 0.85, radius, 0xff3b1f, 0.75, 0.7);
        this.waves.spawn(x, z, color, 0.5, radius * 1.05, 0.4, 0.7);
        this.fx.burst(x, 0.4, z, {
          count: 18,
          color,
          speed: 4.5,
          life: 0.55,
          size: 0.4,
          gravity: -1.4,
          up: 1.2,
        });
        this.shakeAt(x, z, 0.12);
        break;
      default:
        this.waves.spawn(x, z, color, 0.4, Math.max(1.2, radius), 0.35, 0.6);
        this.fx.burst(x, 0.7, z, {
          count: 10,
          color,
          speed: 5.5,
          life: 0.35,
          size: 0.4,
          gravity: 8,
          up: 1.2,
        });
        break;
    }
  }

  private disposeLoose(root: THREE.Object3D): void {
    root.traverse((o) => {
      if (o.userData.shared) return;
      const obj = o as THREE.Mesh & THREE.Sprite;
      if (obj.geometry && !obj.geometry.userData.shared) obj.geometry.dispose();
      const mat = obj.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) {
        for (const m of mat) if (!m.userData.shared) m.dispose();
      } else if (mat && !mat.userData.shared) {
        mat.dispose();
      }
    });
  }

  private removeEffect(v: EffectVisual): void {
    this.scene.remove(v.root);
    this.disposeLoose(v.root);
    if (v.kind === 'projectile') {
      if (v.ability === 'sword_basic' && v.step === 2) {
        // The piercing greatsword ends with a much bigger detonation than the
        // generic projectile puff.
        this.waves.spawn(v.x, v.z, 0xeaf6ff, 0.55, 3.4, 0.45, 0.85);
        this.waves.spawn(v.x, v.z, 0x3aa8ff, 0.35, 2.3, 0.34, 0.6);
        this.glows.spawn(v.x, v.root.position.y, v.z, 0xdff4ff, 4.2, 0.24, 0.8);
        this.fx.burst(v.x, v.root.position.y, v.z, {
          count: 20,
          color: 0xeaf6ff,
          speed: 8,
          life: 0.45,
          size: 0.45,
          gravity: 10,
          up: 1.6,
        });
        this.fx.burst(v.x, v.root.position.y, v.z, {
          count: 10,
          color: 0x3aa8ff,
          speed: 5,
          life: 0.55,
          size: 0.5,
          gravity: 13,
        });
        this.shakeAt(v.x, v.z, 0.16);
      } else {
        this.fx.burst(v.x, v.root.position.y, v.z, {
          count: 6,
          color: v.color,
          speed: 3.5,
          life: 0.28,
          size: 0.34,
          gravity: 5,
          up: 0.8,
        });
      }
    }
    this.effects.delete(v.id);
  }

  private paintEffects(effects: Map<number, EffectPose>, dt: number): void {
    const now = performance.now() / 1000;
    for (const [id, pose] of effects) {
      let v = this.effects.get(id);
      if (!v) v = this.spawnEffect(id, pose);
      this.updateEffect(v, pose, dt, now);
    }
    for (const [id, v] of this.effects) {
      if (!effects.has(id)) this.removeEffect(v);
    }
  }

  private updateFxTimers(now: number): void {
    for (let i = this.timers.length - 1; i >= 0; i--) {
      const timer = this.timers[i];
      if (timer.at > now) continue;
      this.timers.splice(i, 1);
      timer.run();
    }
  }

  private updateTransients(now: number, dt: number): void {
    for (let i = this.ghosts.length - 1; i >= 0; i--) {
      const ghost = this.ghosts[i];
      const k = (now * 1000 - ghost.born) / ghost.life;
      if (k >= 1) {
        this.scene.remove(ghost.sprite);
        ghost.mat.dispose();
        this.ghosts.splice(i, 1);
        continue;
      }
      ghost.mat.opacity = 0.45 * (1 - k);
      ghost.sprite.position.y = 1.2 + k * 0.3;
    }

    for (let i = this.coils.length - 1; i >= 0; i--) {
      const coil = this.coils[i];
      const k = (now * 1000 - coil.born) / coil.life;
      if (k >= 1) {
        this.scene.remove(coil.mesh);
        coil.mat.dispose();
        this.coils.splice(i, 1);
        continue;
      }
      coil.mesh.rotation.z += dt * 4;
      coil.mesh.position.y = coil.y + k * 0.5;
      coil.mat.opacity = 0.75 * (1 - k);
      coil.mesh.scale.setScalar(1 + k * 0.5);
    }

    for (let i = this.floaters.length - 1; i >= 0; i--) {
      const floater = this.floaters[i];
      const k = (now * 1000 - floater.born) / floater.life;
      if (k >= 1) {
        this.scene.remove(floater.sprite);
        floater.sprite.material.dispose();
        this.floaters.splice(i, 1);
        continue;
      }
      floater.sprite.position.y += floater.vy * dt;
      floater.sprite.material.opacity = 0.95 * (1 - k);
    }

    for (let i = this.travels.length - 1; i >= 0; i--) {
      const travel = this.travels[i];
      const k = (now * 1000 - travel.born) / travel.life;
      if (k >= 1) {
        this.scene.remove(travel.group);
        this.disposeLoose(travel.group);
        this.travels.splice(i, 1);
        continue;
      }
      const dist = travel.distance * (1 - (1 - k) * (1 - k));
      const nx = travel.ox + travel.dx * dist;
      const nz = travel.oz + travel.dz * dist;
      const y = 0.95;
      travel.group.position.set(nx, y, nz);
      const wobble = Math.sin(now * 22) * 0.25;
      this.strips.add(
        travel.px + travel.dz * wobble,
        y,
        travel.pz - travel.dx * wobble,
        nx + travel.dz * wobble,
        y + Math.cos(now * 18) * 0.15,
        nz - travel.dx * wobble,
        0xff6a1f,
        0.85,
        0.12,
      );
      if (Math.random() < 0.5) this.fx.trail(nx, y, nz, 0xff6a1f, 0.35);
      travel.px = nx;
      travel.pz = nz;
    }

    for (let i = this.flutters.length - 1; i >= 0; i--) {
      const flutter = this.flutters[i];
      const k = (now * 1000 - flutter.born) / flutter.life;
      if (k >= 1) {
        this.scene.remove(flutter.sprite);
        flutter.sprite.material.dispose();
        this.flutters.splice(i, 1);
        continue;
      }
      flutter.sprite.position.set(
        flutter.ox + Math.sin(now * 3 + flutter.phase) * 0.5,
        flutter.oy + k * 1.2 + Math.sin(now * 5 + flutter.phase) * 0.15,
        flutter.oz + Math.cos(now * 2.6 + flutter.phase) * 0.5,
      );
      flutter.sprite.material.opacity = 0.9 * (1 - k);
    }
  }

  update(
    local: Pose,
    remotes: Map<string, Pose>,
    effects: Map<number, EffectPose>,
    dt: number,
  ): void {
    const now = performance.now();
    this.flushBasicFx(now);
    // Hitstop is display-only: the simulation keeps its real tick rate, but
    // animation, particles and trails almost stop for a few frames.
    const fdt = now < this.hitStopUntil ? dt * 0.05 : dt;
    // Adaptive resolution with a wide hysteresis band: downscale below 50
    // FPS, upscale only above 59, so it settles instead of pulsing.
    this.fpsAcc += dt;
    this.fpsFrames++;
    if (this.fpsAcc >= 2) {
      const fps = this.fpsFrames / this.fpsAcc;
      this.fpsAcc = 0;
      this.fpsFrames = 0;
      const cap = Math.min(devicePixelRatio, 1);
      let next = this.renderScale;
      if (!document.hidden) {
        if (fps < 50 && next > 0.7) next = Math.max(0.7, next * 0.9);
        else if (fps > 59 && next < cap) next = Math.min(cap, next * 1.05);
      }
      if (Math.abs(next - this.renderScale) > 1e-3) {
        this.renderScale = next;
        this.renderer.setPixelRatio(next);
      }
    }
    const k = 1 - Math.pow(0.0015, dt);
    this.target.lerp(this.tmpPos.set(local.x, 0, local.z), k);

    if (this.fovKick > 0) {
      this.fovKick = Math.max(0, this.fovKick - dt);
      const p = 1 - this.fovKick / FOV_KICK_TIME;
      this.camera.fov = BASE_FOV + FOV_KICK * Math.sin(Math.PI * p);
      this.camera.updateProjectionMatrix();
    }

    const tsec = now * 0.001;
    this.trauma = Math.max(0, this.trauma - dt * 2.2);
    const s = this.trauma * this.trauma;
    const ox = Math.sin(tsec * 47) * 0.7 * s;
    const oz = Math.cos(tsec * 39) * 0.45 * s;
    const oy = Math.sin(tsec * 53) * 0.25 * s;
    // PerspectiveCamera FOV is vertical: on a narrow screen the horizontal
    // reach shrinks, so pull the camera back until a 14m target still fits.
    const aspect = innerWidth / Math.max(1, innerHeight);
    const need = FIT_RANGE / (TAN_HALF_FOV * aspect);
    const baseDist = Math.hypot(CAM_HEIGHT, CAM_BACK) * this.camScale;
    const fit = this.camScale * Math.max(1, need / baseDist);
    this.camera.position.set(
      this.target.x + ox,
      CAM_HEIGHT * fit + oy,
      this.target.z + CAM_BACK * fit + oz,
    );
    const camDist = Math.hypot(CAM_HEIGHT * fit, CAM_BACK * fit);
    const fog = this.scene.fog as THREE.Fog;
    fog.near = Math.max(55, camDist - 25);
    fog.far = Math.max(95, camDist + 55);
    this.camera.lookAt(
      this.target.x + ox * 0.4,
      0,
      this.target.z - CAM_LOOK_AHEAD + oz * 0.4,
    );
    this.camera.updateMatrixWorld();

    const me = this.ensure(this.localId, local.kit);
    this.paint(this.localId, me, local, fdt);

    for (const [id, pose] of remotes) {
      if (id === this.localId) continue;
      const v = this.ensure(id, pose.kit);
      this.paint(id, v, pose, fdt);
      v.group.visible = true;
      this.lastSeen.set(id, now);
    }

    for (const [id, v] of this.meshes) {
      if (id === this.localId || remotes.has(id)) continue;
      if (now - (this.lastSeen.get(id) ?? 0) > 350) {
        v.group.visible = false;
        this.hideBar(v.barIndex);
        this.hideShadow(v.shadowIndex);
      }
    }

    this.barBg.instanceMatrix.needsUpdate = true;
    this.barFill.instanceMatrix.needsUpdate = true;
    this.barFrame.instanceMatrix.needsUpdate = true;
    this.barFill.instanceColor!.needsUpdate = true;
    this.shadowMesh.instanceMatrix.needsUpdate = true;

    const nowMs = performance.now();
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      const left = f.until - nowMs;
      if (left <= 0) {
        this.scene.remove(f.mesh);
        f.mat.dispose();
        this.flashes.splice(i, 1);
        continue;
      }
      const t = 1 - left / f.ms;
      f.mesh.scale.setScalar(f.from + (f.to - f.from) * t);
      f.mat.opacity = f.base * (1 - t);
    }

    if (this.lockRing.visible) {
      (this.lockRing.material as THREE.MeshBasicMaterial).opacity =
        0.62 + 0.18 * Math.sin(nowMs * 0.006);
    }

    this.updateSwordSlashes(nowMs);
    this.paintEffects(effects, fdt);
    this.updateFxTimers(now / 1000);
    this.updateTransients(now / 1000, fdt);

    this.fx.update(fdt);
    this.dust.update(fdt);
    this.waves.update(fdt);
    this.glows.update(fdt);
    this.groundRings.update(fdt);
    this.groundRunes.update(fdt);
    this.groundCracks.update(fdt);
    this.strips.update(fdt);
    this.beams.update(fdt);

    this.paintLoot(tsec);
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  reset(): void {
    this.pendingBasicFx.length = 0;
    for (const [, v] of this.meshes) this.disposeVisual(v);
    this.meshes.clear();
    this.lastSeen.clear();
    this.barNext = 0;
    this.barFree.length = 0;
    this.shadowNext = 0;
    this.shadowFree.length = 0;

    for (const [, v] of this.effects) {
      this.scene.remove(v.root);
    }
    this.effects.clear();

    this.setLoot([]);

    for (const f of this.flashes) {
      this.scene.remove(f.mesh);
      f.mat.dispose();
    }
    this.flashes = [];

    for (const ghost of this.ghosts) {
      this.scene.remove(ghost.sprite);
      ghost.mat.dispose();
    }
    this.ghosts = [];

    for (const slash of this.slashes) {
      this.scene.remove(slash.root);
      for (const m of slash.mats) m.dispose();
    }
    this.slashes = [];

    for (const coil of this.coils) {
      this.scene.remove(coil.mesh);
      coil.mat.dispose();
    }
    this.coils = [];

    for (const floater of this.floaters) {
      this.scene.remove(floater.sprite);
      floater.sprite.material.dispose();
    }
    this.floaters = [];

    for (const flutter of this.flutters) {
      this.scene.remove(flutter.sprite);
      flutter.sprite.material.dispose();
    }
    this.flutters = [];

    for (const travel of this.travels) {
      this.scene.remove(travel.group);
      this.disposeLoose(travel.group);
    }
    this.travels = [];
    this.twinSeq.clear();
    this.timers = [];

    this.fx.reset();
    this.dust.reset();
    this.waves.reset();
    this.glows.reset();
    this.groundRings.reset();
    this.groundRunes.reset();
    this.groundCracks.reset();
    this.strips.reset();
    this.beams.reset();
    this.zoneWall.visible = false;
    this.rangeRing.visible = false;
    this.lockRing.visible = false;
    this.aimLine.visible = false;
    this.aimRing.visible = false;
    this.pvRange.visible = false;
    this.pvRing.visible = false;
    this.pvDisc.visible = false;
    this.pvSector.visible = false;
    this.pvLine.visible = false;
    this.trauma = 0;
    this.fovKick = 0;
    this.hitStopUntil = 0;
    this.camera.fov = BASE_FOV;
    this.camera.updateProjectionMatrix();
    this.hitboxDebug = false;
    this.target.set(0, 0, 0);
  }
}
