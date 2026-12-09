import * as THREE from 'three';
import type { LootItem, MapData } from '@is/sim';
import type { EffectPose, Pose } from './predict';
import { Flashes, Particles, Shockwaves, ringTexture, softTexture, wallTexture } from './vfx';
import { CharacterLibrary, KIT_MODEL } from './characters';

interface AnimState {
  mixer: THREE.AnimationMixer;
  /** Filtered lower-body locomotion loops (legs/root), keyed by clip name. */
  lower: Map<string, THREE.AnimationAction>;
  /** Filtered upper-body locomotion loops (spine/arms/head), keyed by clip name. */
  upper: Map<string, THREE.AnimationAction>;
  /** Filtered upper-body one-shots (cast/basic/pickup), keyed by clip name. */
  oneShots: Map<string, THREE.AnimationAction>;
  /** Full-body Death_A, kept out of the layer maps. */
  death: THREE.AnimationAction | null;
  /** Filtered upper Hit_A, converted to an additive clip against filtered Idle. */
  flinch: THREE.AnimationAction | null;
  /** Flinch finished inside mixer.update; stop it once update returns, outside the mixer loop. */
  flinchDone: boolean;
  lowerClip: string;
  lowerAction: THREE.AnimationAction | null;
  upperClip: string;
  upperAction: THREE.AnimationAction | null;
  oneShot: THREE.AnimationAction | null;
  dead: boolean;
  lastX: number;
  lastZ: number;
  lastT: number;
}

interface PlayerVisual {
  group: THREE.Group;
  body?: THREE.Mesh;
  nose?: THREE.Mesh;
  /** Instance slot in the shared health-bar meshes; -1 when unassigned. */
  barIndex: number;
  /** World-space height of the health bar, derived from the model bounds. */
  barY: number;
  shield: THREE.Mesh;
  dome: THREE.Mesh;
  /** Instance slot in the shared blob-shadow mesh; -1 when unassigned. */
  shadowIndex: number;
  ring?: THREE.Mesh;
  /** Additive status halo outside the kit ring: marks, burn stacks, sunder. */
  statusRing?: THREE.Mesh;
  model?: THREE.Group;
  anim?: AnimState;
  fallback: boolean;
  kit: string;
}

const KIT_ACCENT: Record<string, number> = {
  hoa_linh: 0xff7a3d,
  hac_anh: 0xb07cff,
  thiet_bich: 0xffd27a,
};

/** Per-ability VFX tint; keys are `${kit}:${slot}`. */
const ABILITY_FX: Record<string, number> = {
  'hoa_linh:0': 0xff7a3d,
  'hoa_linh:1': 0xff4d3d,
  'hoa_linh:3': 0xff2e1f,
  'hac_anh:1': 0xb07cff,
  'hac_anh:3': 0xd45cff,
  'thiet_bich:2': 0xffd27a,
};

/** Ability tint when known, else the kit accent, else the neutral impact orange. */
function effectColor(kit?: string, slot?: number): number {
  if (kit !== undefined && slot !== undefined) {
    const fx = ABILITY_FX[`${kit}:${slot}`];
    if (fx !== undefined) return fx;
  }
  return (kit !== undefined ? KIT_ACCENT[kit] : undefined) ?? 0xffb057;
}

const ANIM_CLIPS = [
  'Idle',
  'Running_A',
  'Running_Strafe_Left',
  'Running_Strafe_Right',
  'Walking_Backwards',
  'Death_A',
  'Hit_A',
  'Spellcast_Raise',
  'Spellcast_Shoot',
  'Spellcast_Long',
  '1H_Melee_Attack_Chop',
  'Dualwield_Melee_Attack_Slice',
  'PickUp',
];

/** Locomotion loops are split into a lower/upper track pair and played as two layers. */
const LOOP_CLIPS: Record<string, true> = {
  Idle: true,
  Running_A: true,
  Running_Strafe_Left: true,
  Running_Strafe_Right: true,
  Walking_Backwards: true,
};

/** These own the upper body only while they play; the lower locomotion loop keeps running. */
const ONE_SHOT_CLIPS: Record<string, true> = {
  Spellcast_Raise: true,
  Spellcast_Shoot: true,
  Spellcast_Long: true,
  '1H_Melee_Attack_Chop': true,
  Dualwield_Melee_Attack_Slice: true,
  PickUp: true,
};

/** Lower-body bone names; every other bone is upper-body. */
const LOWER_BONE = /root|hips|upperleg|lowerleg|foot|toes|kneeik|heelik|ik-foot|ik-toe|control-foot|control-heel|control-toe/i;

/** Track names are `bone.property`, and GLTFLoader strips dots from bone names. */
function isLowerTrack(trackName: string): boolean {
  const dot = trackName.indexOf('.');
  return LOWER_BONE.test(dot < 0 ? trackName : trackName.slice(0, dot));
}

/** Copy of the clip containing only the lower- or upper-body tracks. */
function layerClip(clip: THREE.AnimationClip, lower: boolean): THREE.AnimationClip {
  const tracks = clip.tracks.filter((track) => isLowerTrack(track.name) === lower);
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}

/**
 * Upper Hit_A converted to a delta from upper Idle at frame 0. Returns null when the
 * additive conversion has no usable tracks, so the caller can skip the flinch entirely.
 */
function additiveFlinchClip(
  hit: THREE.AnimationClip,
  idle: THREE.AnimationClip,
): THREE.AnimationClip | null {
  const delta = layerClip(hit, false);
  const reference = layerClip(idle, false);
  if (delta.tracks.length === 0 || reference.tracks.length === 0) return null;

  const refs = new Set(
    reference.tracks.map((track) => `${track.name}:${track.ValueTypeName}`),
  );
  if (delta.tracks.some((track) => !refs.has(`${track.name}:${track.ValueTypeName}`))) return null;

  // makeClipAdditive mutates the target tracks, so feed it private copies.
  const additive = new THREE.AnimationClip(
    hit.name,
    hit.duration,
    delta.tracks.map((track) => track.clone()),
  );
  THREE.AnimationUtils.makeClipAdditive(additive, 0, reference);
  return additive.tracks.length > 0 ? additive : null;
}

const BASIC_CLIP: Record<string, string> = {
  hoa_linh: 'Spellcast_Shoot',
  hac_anh: 'Dualwield_Melee_Attack_Slice',
  thiet_bich: '1H_Melee_Attack_Chop',
};

const CAST_CLIP = ['Spellcast_Raise', 'Spellcast_Shoot', 'Spellcast_Long', 'Spellcast_Long'];

interface EffectVisual {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  kind: 'projectile' | 'aoe';
  /** Ability/kit tint for the mesh, trail and impact VFX. */
  color: number;
  x: number;
  z: number;
  radius: number;
  /** AoE explosion has already been played; never replay on removal. */
  impacted: boolean;
  /** Last observed effect delay in sim ticks. */
  delay: number;
}

/** One short-lived assassin crescent; remove + dispose its material when it expires. */
interface SlashArc {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  born: number;
  base: number;
  scale0: number;
  scale1: number;
  spin: number;
}

const TRACER_COUNT = 16;
const TRACER_MS = 140;
const TRACER_DEFAULT = 0xffd27a;
/** Assassin slash arcs: a single fading draw call each. */
const SLASH_MS = 180;

const BAR_CAPACITY = 128;
const LOOT_CAPACITY = 64;
/** PointsMaterial sizes are not world-sized for a 50° perspective camera; match the old sprite scale. */
const GLOW_SIZE_SCALE = 1 / Math.tan((50 * Math.PI) / 360);
const ZERO_MATRIX = new THREE.Matrix4().makeScale(0, 0, 0);
const UP_AXIS = new THREE.Vector3(0, 1, 0);

export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;

  private meshes = new Map<string, PlayerVisual>();
  private effects = new Map<number, EffectVisual>();
  private lastSeen = new Map<string, number>();
  private target = new THREE.Vector3();
  private localId = '';

  private projGeo = new THREE.SphereGeometry(0.35, 10, 8);
  private ringGeo = new THREE.RingGeometry(0.9, 1, 40);
  private aimLine: THREE.Line;
  private aimRing: THREE.Mesh;
  private rangeRing: THREE.Mesh;
  private lockRing: THREE.Mesh;
  private skillRangeRing: THREE.Mesh;
  private skillTargetRing: THREE.Mesh;

  private unitBox = new THREE.BoxGeometry(1, 1, 1);
  private barBg!: THREE.InstancedMesh;
  private barFill!: THREE.InstancedMesh;
  private barNext = 0;
  private barFree: number[] = [];
  private shadowMesh!: THREE.InstancedMesh;
  private shadowNext = 0;
  private shadowFree: number[] = [];
  private shadowQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));

  private tracerMesh!: THREE.LineSegments;
  private tracerPos!: Float32Array;
  private tracerCol!: Float32Array;
  /** Per-slot base RGB, so each tracer fades from its own color. */
  private tracerBase = new Float32Array(TRACER_COUNT * 3);
  private tracerBorn = new Float64Array(TRACER_COUNT).fill(-Infinity);
  private tracerActive = new Uint8Array(TRACER_COUNT);
  private tracerNext = 0;

  /** Crescent segment in the XY plane, centered upward; one draw call per slash. */
  private slashGeo = new THREE.RingGeometry(0.58, 1, 24, 1, Math.PI / 2 - 0.9, 1.8);
  private slashes: SlashArc[] = [];

  private zoneRing: THREE.Mesh;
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
  private scratch = new THREE.Vector3();
  private tmpMat = new THREE.Matrix4();
  private tmpQuat = new THREE.Quaternion();
  private tmpPos = new THREE.Vector3();
  private tmpScale = new THREE.Vector3();
  private tmpColor = new THREE.Color();
  private tmpGlow = new THREE.Color();
  private fx: Particles;
  private dust: Particles;
  private waves: Shockwaves;
  private glows: Flashes;
  private softTex: THREE.Texture;
  private ringTex: THREE.Texture;
  private zoneWall: THREE.Mesh;
  private discGeo = new THREE.PlaneGeometry(2, 2);
  private trauma = 0;
  private camScale = 1;
  private chars = new CharacterLibrary();

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setSize(innerWidth, innerHeight);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b0f14);
    this.scene.fog = new THREE.Fog(0x0b0f14, 55, 95);

    this.camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.5, 600);
    this.camera.position.set(0, 42, 26);

    this.scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x0a1018, 1.1));
    this.scene.add(new THREE.AmbientLight(0x93a6bb, 0.55));
    const dir = new THREE.DirectionalLight(0xffffff, 1.4);
    dir.position.set(40, 90, 30);
    this.scene.add(dir);

    const camParam = import.meta.env.DEV ? Number(new URLSearchParams(location.search).get('cam')) : NaN;
    this.camScale = Number.isFinite(camParam) && camParam >= 0.3 && camParam <= 2 ? camParam : 1;

    this.softTex = softTexture();
    this.ringTex = ringTexture();
    this.fx = new Particles(520, this.softTex, THREE.AdditiveBlending);
    this.dust = new Particles(200, this.softTex, THREE.NormalBlending);
    this.scene.add(this.fx.object);
    this.scene.add(this.dust.object);
    this.waves = new Shockwaves(this.scene, this.ringTex);
    this.glows = new Flashes(this.scene, this.softTex);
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
      new THREE.RingGeometry(0.25, 0.38, 24),
      new THREE.MeshBasicMaterial({
        color: 0x5aa9ff,
        transparent: true,
        opacity: 0.5,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.aimRing.rotation.x = -Math.PI / 2;
    this.aimRing.position.y = 0.07;
    this.scene.add(this.aimRing);

    this.rangeRing = new THREE.Mesh(
      new THREE.RingGeometry(0.95, 1, 96),
      new THREE.MeshBasicMaterial({
        color: 0xffc45a,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.rangeRing.rotation.x = -Math.PI / 2;
    this.rangeRing.position.y = 0.08;
    this.rangeRing.visible = false;
    this.scene.add(this.rangeRing);

    this.lockRing = new THREE.Mesh(
      new THREE.RingGeometry(0.6, 0.74, 40),
      new THREE.MeshBasicMaterial({
        color: 0xff5a36,
        transparent: true,
        opacity: 0.8,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.lockRing.rotation.x = -Math.PI / 2;
    this.lockRing.position.y = 0.09;
    this.lockRing.visible = false;
    this.scene.add(this.lockRing);

    this.skillRangeRing = new THREE.Mesh(
      new THREE.RingGeometry(0.95, 1, 96),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.4,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.skillRangeRing.rotation.x = -Math.PI / 2;
    this.skillRangeRing.position.y = 0.085;
    this.skillRangeRing.visible = false;
    this.scene.add(this.skillRangeRing);

    this.skillTargetRing = new THREE.Mesh(
      new THREE.RingGeometry(0.82, 1, 64),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.75,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.skillTargetRing.rotation.x = -Math.PI / 2;
    this.skillTargetRing.position.y = 0.085;
    this.skillTargetRing.visible = false;
    this.scene.add(this.skillTargetRing);

    this.barBg = new THREE.InstancedMesh(
      this.unitBox,
      new THREE.MeshBasicMaterial({ color: 0x1f2a36 }),
      BAR_CAPACITY,
    );
    this.barBg.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.barBg.frustumCulled = false;
    this.barFill = new THREE.InstancedMesh(
      this.unitBox,
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
      BAR_CAPACITY,
    );
    this.barFill.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.barFill.frustumCulled = false;
    for (let i = 0; i < BAR_CAPACITY; i++) {
      this.barBg.setMatrixAt(i, ZERO_MATRIX);
      this.barFill.setMatrixAt(i, ZERO_MATRIX);
      this.barFill.setColorAt(i, this.tmpColor.setHex(0x4ade80));
    }
    this.barBg.instanceMatrix.needsUpdate = true;
    this.barFill.instanceMatrix.needsUpdate = true;
    this.barFill.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.barFill.instanceColor!.needsUpdate = true;
    this.scene.add(this.barBg, this.barFill);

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

    this.tracerPos = new Float32Array(TRACER_COUNT * 6);
    this.tracerCol = new Float32Array(TRACER_COUNT * 6);
    const tracerGeo = new THREE.BufferGeometry();
    const tracerPosAttr = new THREE.BufferAttribute(this.tracerPos, 3);
    const tracerColAttr = new THREE.BufferAttribute(this.tracerCol, 3);
    tracerPosAttr.setUsage(THREE.DynamicDrawUsage);
    tracerColAttr.setUsage(THREE.DynamicDrawUsage);
    tracerGeo.setAttribute('position', tracerPosAttr);
    tracerGeo.setAttribute('color', tracerColAttr);
    this.tracerMesh = new THREE.LineSegments(
      tracerGeo,
      new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.tracerMesh.frustumCulled = false;
    this.scene.add(this.tracerMesh);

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
        side: THREE.DoubleSide,
      }),
    );
    this.zoneWall.visible = false;
    this.zoneWall.position.y = 3.5;
    this.scene.add(this.zoneWall);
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

  /** Reconciles one loot-pool kind against the authoritative list. */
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

  private flash(
    x: number,
    z: number,
    color: number,
    from: number,
    to: number,
    ms: number,
    base: number,
  ): void {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: base,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.1, z);
    mesh.scale.setScalar(from);
    this.scene.add(mesh);

    const now = performance.now();
    this.flashes.push({ mesh, mat, start: now, until: now + ms, ms, from, to, base });
  }

  swing(x: number, z: number): void {
    this.flash(x, z, 0xffffff, 2.4, 2.4, 140, 0.45);
    this.dust.burst(x, 0.4, z, {
      count: 4,
      color: 0x9aa7b5,
      speed: 1.6,
      life: 0.35,
      size: 0.6,
      gravity: 1,
      up: 0.2,
    });
  }

  hit(x: number, z: number): void {
    this.flash(x, z, 0xff9a4a, 0.5, 1.9, 180, 0.7);
    this.fx.burst(x, 0.9, z, {
      count: 10,
      color: 0xffb057,
      speed: 5.5,
      life: 0.32,
      size: 0.42,
      gravity: 10,
      up: 1.6,
    });
    this.dust.burst(x, 0.5, z, {
      count: 5,
      color: 0x7a8796,
      speed: 2.2,
      life: 0.5,
      size: 0.8,
      gravity: 1.5,
      up: 0.3,
    });
    this.waves.spawn(x, z, 0xffb057, 0.4, 2.6, 0.32, 0.55);
    this.shakeAt(x, z, 0.16);
    this.hitAnimAt(x, z);
  }

  cast(slot: number, x: number, z: number): void {
    const colors = [0xffa64d, 0xffd27a, 0x9fd8ff, 0xff6b4d];
    const color = colors[slot] ?? 0xffa64d;
    this.fx.burst(x, 1.0, z, {
      count: 9,
      color,
      speed: 3.2,
      life: 0.28,
      size: 0.4,
      gravity: 2,
      up: 1.2,
    });
    this.glows.spawn(x, 1.15, z, color, 2.4, 0.22, 0.65);
    this.trauma = Math.min(1, this.trauma + (slot === 3 ? 0.22 : 0.05));

    const v = this.meshes.get(this.localId);
    if (v?.anim) this.playOneShot(v, CAST_CLIP[slot] ?? 'Spellcast_Shoot');
  }

  shake(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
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

  reset(): void {
    for (const [, v] of this.meshes) this.disposeVisual(v);
    this.meshes.clear();
    this.lastSeen.clear();
    this.barNext = 0;
    this.barFree.length = 0;
    this.shadowNext = 0;
    this.shadowFree.length = 0;

    for (const [, v] of this.effects) {
      this.scene.remove(v.mesh);
      v.mat.dispose();
    }
    this.effects.clear();

    this.setLoot([]);

    for (const f of this.flashes) {
      this.scene.remove(f.mesh);
      f.mat.dispose();
    }
    this.flashes = [];

    this.fx.reset();
    this.dust.reset();
    this.waves.reset();
    this.glows.reset();
    this.zoneWall.visible = false;
    this.rangeRing.visible = false;
    this.lockRing.visible = false;
    this.skillRangeRing.visible = false;
    this.skillTargetRing.visible = false;
    this.tracerNext = 0;
    this.tracerBorn.fill(-Infinity);
    this.tracerActive.fill(0);
    this.tracerBase.fill(0);
    this.tracerCol.fill(0);
    (this.tracerMesh.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;

    for (const s of this.slashes) {
      this.scene.remove(s.mesh);
      s.mat.dispose();
    }
    this.slashes = [];
    this.trauma = 0;

    this.target.set(0, 0, 0);
  }

  setAim(
    fromX: number,
    fromZ: number,
    toX: number,
    toZ: number,
    visible: boolean,
  ): void {
    this.aimLine.visible = visible;
    this.aimRing.visible = visible;
    if (!visible) return;

    const pos = this.aimLine.geometry.getAttribute('position') as THREE.BufferAttribute;
    pos.setXYZ(0, fromX, 0.06, fromZ);
    pos.setXYZ(1, toX, 0.06, toZ);
    pos.needsUpdate = true;
    this.aimRing.position.set(toX, 0.07, toZ);
  }

  /** Gold ring at the local player's feet while the basic attack is held. */
  setAttackRange(x: number, z: number, radius: number, on: boolean): void {
    this.rangeRing.visible = on;
    if (!on) return;
    this.rangeRing.position.set(x, 0.08, z);
    this.rangeRing.scale.setScalar(Math.max(0.05, radius));
  }

  /** Thin red ring under the Tab-locked basic-attack target. */
  setLock(x: number, z: number, on: boolean): void {
    this.lockRing.visible = on;
    if (!on) return;
    this.lockRing.position.set(x, 0.09, z);
  }

  /** Hold-to-aim preview: ability range ring at the caster plus target/AoE ring. */
  setSkillPreview(
    x: number,
    z: number,
    tx: number,
    tz: number,
    range: number,
    radius: number,
    color: number,
    on: boolean,
  ): void {
    const showRange = on && range > 0;
    const showTarget = on && radius > 0;
    this.skillRangeRing.visible = showRange;
    this.skillTargetRing.visible = showTarget;
    if (!on) return;

    (this.skillRangeRing.material as THREE.MeshBasicMaterial).color.setHex(color);
    (this.skillTargetRing.material as THREE.MeshBasicMaterial).color.setHex(color);
    if (showRange) {
      this.skillRangeRing.position.set(x, 0.085, z);
      this.skillRangeRing.scale.setScalar(range);
    }
    if (showTarget) {
      this.skillTargetRing.position.set(tx, 0.085, tz);
      this.skillTargetRing.scale.setScalar(radius);
    }
  }

  /** Basic-attack tracer; pooled additive segments that fade over ~140ms from the given color. */
  tracer(x1: number, z1: number, x2: number, z2: number, color = TRACER_DEFAULT): void {
    const i = this.tracerNext;
    this.tracerNext = (i + 1) % TRACER_COUNT;
    const o = i * 6;
    this.tracerPos[o] = x1;
    this.tracerPos[o + 1] = 1.05;
    this.tracerPos[o + 2] = z1;
    this.tracerPos[o + 3] = x2;
    this.tracerPos[o + 4] = 1.05;
    this.tracerPos[o + 5] = z2;
    this.tmpColor.setHex(color);
    const b = i * 3;
    this.tracerBase[b] = this.tmpColor.r;
    this.tracerBase[b + 1] = this.tmpColor.g;
    this.tracerBase[b + 2] = this.tmpColor.b;
    const a = 0.9;
    const r = this.tmpColor.r * a;
    const g = this.tmpColor.g * a;
    const bl = this.tmpColor.b * a;
    this.tracerCol[o] = r;
    this.tracerCol[o + 1] = g;
    this.tracerCol[o + 2] = bl;
    this.tracerCol[o + 3] = r;
    this.tracerCol[o + 4] = g;
    this.tracerCol[o + 5] = bl;
    (this.tracerMesh.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.tracerMesh.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    this.tracerBorn[i] = performance.now();
    this.tracerActive[i] = 1;
  }

  /** Spawn one fading assassin crescent oriented along `facing`. */
  private slashAt(
    x: number,
    z: number,
    facing: number,
    color: number,
    tilt: number,
    scale: number,
  ): void {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(this.slashGeo, mat);
    mesh.position.set(x, 0.72, z);
    // Lean the crescent toward the fixed isometric camera; a little yaw keeps attack
    // direction readable without turning the arc edge-on for sideways attacks.
    mesh.rotation.set(-0.35, facing * 0.35, tilt);
    mesh.scale.setScalar(scale);
    this.scene.add(mesh);
    this.slashes.push({
      mesh,
      mat,
      born: performance.now(),
      base: 0.85,
      scale0: scale,
      scale1: scale * 1.35,
      spin: tilt >= 0 ? 2.4 : -2.4,
    });
  }

  /** Per-kit basic-attack wind-up; `yaw` faces the attack direction. */
  basicSwing(kit: string, x: number, z: number, yaw: number): void {
    const dx = Math.sin(yaw);
    const dz = Math.cos(yaw);
    if (kit === 'hoa_linh') {
      const px = x + dx * 1.1;
      const pz = z + dz * 1.1;
      this.glows.spawn(px, 1.05, pz, 0xff7a3d, 1.7, 0.16, 0.8);
      this.fx.burst(px, 1.05, pz, {
        count: 5,
        color: 0xff9a4a,
        speed: 3.2,
        life: 0.2,
        size: 0.34,
        gravity: 5,
        up: 0.4,
      });
      return;
    }
    if (kit === 'hac_anh') {
      this.slashAt(x + dx * 1.15, z + dz * 1.15, yaw, 0xb07cff, 0.55, 1.15);
      return;
    }
    if (kit === 'thiet_bich') {
      const px = x + dx * 0.9;
      const pz = z + dz * 0.9;
      this.waves.spawn(px, pz, 0xffd27a, 0.35, 1.3, 0.28, 0.45);
      this.dust.burst(px, 0.35, pz, {
        count: 4,
        color: 0x9c8a6a,
        speed: 1.6,
        life: 0.35,
        size: 0.7,
        gravity: 1,
        up: 0.25,
      });
      return;
    }
    this.swing(x, z);
  }

  /** Per-kit basic-attack impact; `sx,sz` is the shooter and `x,z` the target. */
  basicHit(kit: string, sx: number, sz: number, x: number, z: number): void {
    const facing = Math.atan2(x - sx, z - sz);
    if (kit === 'hoa_linh') {
      this.tracer(sx, sz, x, z, 0xff7a3d);
      // A few embers along the hitscan path make the mage bolt readable at top-down scale.
      for (let i = 1; i <= 5; i++) {
        const t = i / 6;
        this.fx.trail(sx + (x - sx) * t, 1.0, sz + (z - sz) * t, 0xff9a4a, 0.3);
      }
      this.fx.burst(x, 0.85, z, {
        count: 10,
        color: 0xff9a4a,
        speed: 5,
        life: 0.3,
        size: 0.45,
        gravity: 9,
        up: 1.2,
      });
      this.glows.spawn(x, 0.95, z, 0xff7a3d, 2.1, 0.2, 0.7);
      this.shakeAt(x, z, 0.07);
      this.hitAnimAt(x, z);
      return;
    }
    if (kit === 'hac_anh') {
      this.slashAt(x, z, facing, 0xb07cff, -0.55, 1.3);
      this.slashAt(x, z, facing, 0xd45cff, 0.55, 1.05);
      this.fx.burst(x, 0.9, z, {
        count: 8,
        color: 0xb07cff,
        speed: 4.6,
        life: 0.28,
        size: 0.4,
        gravity: 8,
        up: 1.1,
      });
      this.shakeAt(x, z, 0.09);
      this.hitAnimAt(x, z);
      return;
    }
    if (kit === 'thiet_bich') {
      this.tracer(sx, sz, x, z, 0xffd27a);
      this.waves.spawn(x, z, 0xffd27a, 0.45, 2.8, 0.42, 0.65);
      this.dust.burst(x, 0.45, z, {
        count: 7,
        color: 0x8f7f63,
        speed: 2.6,
        life: 0.5,
        size: 0.85,
        gravity: 1.4,
        up: 0.35,
      });
      this.shakeAt(x, z, 0.22);
      this.hitAnimAt(x, z);
      return;
    }
    this.hit(x, z);
  }

  buildMap(map: MapData): void {
    this.disposeMap();

    const root = new THREE.Group();
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(map.size, map.size),
      new THREE.MeshLambertMaterial({ color: 0x141b23 }),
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

  private aura(color: number, alpha: number): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(color) },
        uAlpha: { value: alpha },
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
varying vec3 vN;
varying vec3 vV;
void main() {
  float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
  gl_FragColor = vec4(uColor, (0.08 + f * 0.9) * uAlpha);
}`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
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

    const dome = new THREE.Mesh(new THREE.SphereGeometry(2.6, 20, 14), this.aura(0xffd27a, 0.6));
    dome.position.y = 0.9;
    dome.visible = false;

    const visual: PlayerVisual = {
      group,
      barIndex: this.allocBar(),
      barY: 2.0,
      shield,
      dome,
      shadowIndex: this.allocShadow(),
      fallback: true,
      kit,
    };

    if (id === this.localId) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.62, 0.8, 40),
        new THREE.MeshBasicMaterial({
          color: KIT_ACCENT[kit] ?? 0x5aa9ff,
          transparent: true,
          opacity: 0.5,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.05;
      group.add(ring);
      visual.ring = ring;
    }

    const statusRing = new THREE.Mesh(
      new THREE.RingGeometry(1.2, 1.42, 48),
      new THREE.MeshBasicMaterial({
        color: 0xb07cff,
        transparent: true,
        opacity: 0.4,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    statusRing.rotation.x = -Math.PI / 2;
    statusRing.position.y = 0.065;
    statusRing.visible = false;
    group.add(statusRing);
    visual.statusRing = statusRing;

    const asset = name ? this.chars.clone(name) : null;

    if (asset) {
      const model = asset.scene;
      model.updateMatrixWorld(true);

      let scale = 1.3;
      const head = model.getObjectByName('head');
      const foot = model.getObjectByName('footl') ?? model.getObjectByName('footr');
      if (head && foot) {
        const hp = new THREE.Vector3();
        const fp = new THREE.Vector3();
        head.getWorldPosition(hp);
        foot.getWorldPosition(fp);
        const body = hp.y - fp.y;
        if (body > 0.2) scale = 1.55 / body;
      }
      model.scale.setScalar(scale);
      model.position.y = 0;
      model.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(model);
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

      const mixer = new THREE.AnimationMixer(model);
      const lower = new Map<string, THREE.AnimationAction>();
      const upper = new Map<string, THREE.AnimationAction>();
      const oneShots = new Map<string, THREE.AnimationAction>();
      let death: THREE.AnimationAction | null = null;

      for (const clipName of ANIM_CLIPS) {
        const clip = THREE.AnimationClip.findByName(asset.clips, clipName);
        if (!clip) continue;
        if (clipName === 'Death_A') {
          death = mixer.clipAction(clip);
        } else if (LOOP_CLIPS[clipName]) {
          lower.set(clipName, mixer.clipAction(layerClip(clip, true)));
          upper.set(clipName, mixer.clipAction(layerClip(clip, false)));
        } else if (ONE_SHOT_CLIPS[clipName]) {
          oneShots.set(clipName, mixer.clipAction(layerClip(clip, false)));
        }
      }

      const idleClip = THREE.AnimationClip.findByName(asset.clips, 'Idle');
      const hitClip = THREE.AnimationClip.findByName(asset.clips, 'Hit_A');
      const flinchClip =
        idleClip && hitClip ? additiveFlinchClip(hitClip, idleClip) : null;
      const flinch = flinchClip ? mixer.clipAction(flinchClip) : null;
      if (flinch) {
        flinch.setLoop(THREE.LoopOnce, 1);
        flinch.clampWhenFinished = false;
      }

      const anim: AnimState = {
        mixer,
        lower,
        upper,
        oneShots,
        death,
        flinch,
        flinchDone: false,
        lowerClip: '',
        lowerAction: null,
        upperClip: '',
        upperAction: null,
        oneShot: null,
        dead: false,
        lastX: 0,
        lastZ: 0,
        lastT: 0,
      };

      mixer.addEventListener('finished', (e) => {
        const ev = e as unknown as { action?: THREE.AnimationAction };
        if (anim.oneShot && ev.action === anim.oneShot) anim.oneShot = null;
        if (anim.flinch && ev.action === anim.flinch) anim.flinchDone = true;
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

    group.add(shield, dome);
    this.scene.add(group);
    this.meshes.set(id, visual);
    return visual;
  }

  private disposeVisual(v: PlayerVisual): void {
    this.scene.remove(v.group);
    this.freeBarSlot(v.barIndex);
    this.freeShadowSlot(v.shadowIndex);
    v.anim?.mixer.stopAllAction();
    v.group.traverse((o) => {
      if (o.userData.shared) return;
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat?.dispose();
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
    this.barBg.instanceMatrix.needsUpdate = true;
    this.barFill.instanceMatrix.needsUpdate = true;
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
  }

  private hideShadow(index: number): void {
    if (index < 0) return;
    this.shadowMesh.setMatrixAt(index, ZERO_MATRIX);
  }

  private startLoops(a: AnimState): void {
    const lower = a.lower.get('Idle');
    if (lower) {
      lower.reset().play();
      a.lowerAction = lower;
      a.lowerClip = 'Idle';
    }
    const upper = a.upper.get('Idle');
    if (upper) {
      upper.reset().play();
      a.upperAction = upper;
      a.upperClip = 'Idle';
    }
  }

  /** Respawn reset: stop the death/finished actions so both locomotion layers restart clean. */
  private resetLayers(a: AnimState): void {
    for (const action of a.lower.values()) action.stop();
    for (const action of a.upper.values()) action.stop();
    for (const action of a.oneShots.values()) action.stop();
    a.flinch?.stop();
    a.death?.stop();
    a.flinchDone = false;
    a.oneShot = null;
    a.lowerAction = null;
    a.lowerClip = '';
    a.upperAction = null;
    a.upperClip = '';
    a.lastT = 0;
    this.startLoops(a);
  }

  private animate(v: PlayerVisual, pose: Pose, dt: number): void {
    const a = v.anim!;
    a.mixer.update(dt);

    // "finished" fires inside mixer.update; stopping the flinch there would deactivate an
    // action while the mixer iterates its active list, so stop it once update has returned.
    if (a.flinchDone) {
      a.flinchDone = false;
      a.flinch?.stop();
    }

    if (!pose.alive) {
      if (!a.dead) {
        a.dead = true;
        this.playDeath(v);
      }
      return;
    }

    if (a.dead) {
      a.dead = false;
      this.resetLayers(a);
    }

    const now = performance.now();
    const span = Math.max(0.001, (now - a.lastT) / 1000);
    const dx = pose.x - a.lastX;
    const dz = pose.z - a.lastZ;
    const speed = a.lastT > 0 ? Math.hypot(dx, dz) / span : 0;
    a.lastX = pose.x;
    a.lastZ = pose.z;
    a.lastT = now;

    // Movement in the character's local frame: +Z is forward, +X is right.
    const sin = Math.sin(pose.yaw);
    const cos = Math.cos(pose.yaw);
    const localZ = (dx * sin + dz * cos) / span;
    const localX = (dx * cos - dz * sin) / span;

    let clip = 'Idle';
    if (speed >= 0.55) {
      if (localZ < -0.35) clip = 'Walking_Backwards';
      else if (localX > 0.35) clip = 'Running_Strafe_Right';
      else if (localX < -0.35) clip = 'Running_Strafe_Left';
      else clip = 'Running_A';
    }

    const base = Math.min(1.7, Math.max(0.7, speed / 4.5));
    // Backpedal steps read better slightly faster than the raw speed match.
    const timeScale =
      clip === 'Walking_Backwards' ? Math.min(1.7, base * 1.4) : base;

    this.lowerTo(v, clip);
    if (a.lowerAction) a.lowerAction.timeScale = timeScale;

    // Cast/basic one-shots own the upper body; the leg loop keeps running underneath.
    if (!a.oneShot) {
      this.upperTo(v, clip);
      if (a.upperAction) a.upperAction.timeScale = timeScale;
    }
  }

  private lowerTo(v: PlayerVisual, clip: string): void {
    const a = v.anim!;
    if (a.lowerClip === clip) return;
    const next = a.lower.get(clip);
    if (!next) return;
    next.reset().setLoop(THREE.LoopRepeat, Infinity).fadeIn(0.15).play();
    if (a.lowerAction && a.lowerAction !== next) a.lowerAction.fadeOut(0.15);
    a.lowerAction = next;
    a.lowerClip = clip;
  }

  private upperTo(v: PlayerVisual, clip: string): void {
    const a = v.anim!;
    if (a.upperClip === clip) return;
    const next = a.upper.get(clip);
    if (!next) return;
    next.reset().setLoop(THREE.LoopRepeat, Infinity).fadeIn(0.15).play();
    if (a.upperAction && a.upperAction !== next) a.upperAction.fadeOut(0.15);
    a.upperAction = next;
    a.upperClip = clip;
  }

  /** Additive upper-body hit reaction; it layers on top of loops and one-shots. */
  private flinch(v: PlayerVisual): void {
    const a = v.anim;
    if (!a || !a.flinch || a.dead) return;
    a.flinchDone = false;
    a.flinch.reset().setLoop(THREE.LoopOnce, 1).setEffectiveWeight(1).play();
  }

  private playOneShot(v: PlayerVisual, clip: string): void {
    const a = v.anim;
    if (!a || a.dead) return;
    const next = a.oneShots.get(clip);
    if (!next) return;
    if (a.oneShot === next && next.isRunning()) return;
    if (a.oneShot && a.oneShot !== next) a.oneShot.fadeOut(0.08);
    // The one-shot replaces only the upper locomotion layer; legs keep their loop.
    if (a.upperAction) {
      a.upperAction.fadeOut(0.08);
      a.upperAction = null;
      a.upperClip = '';
    }
    next.reset().setLoop(THREE.LoopOnce, 1).fadeIn(0.08).play();
    next.clampWhenFinished = false;
    a.oneShot = next;
  }

  private playDeath(v: PlayerVisual): void {
    const a = v.anim;
    if (!a) return;
    if (a.lowerAction) {
      a.lowerAction.fadeOut(0.12);
      a.lowerAction = null;
    }
    if (a.upperAction) {
      a.upperAction.fadeOut(0.12);
      a.upperAction = null;
    }
    a.lowerClip = '';
    a.upperClip = '';
    if (a.oneShot) {
      a.oneShot.fadeOut(0.12);
      a.oneShot = null;
    }
    if (a.flinch?.isRunning()) a.flinch.fadeOut(0.12);
    const next = a.death;
    if (!next) return;
    next.reset().setLoop(THREE.LoopOnce, 1).fadeIn(0.12).play();
    next.clampWhenFinished = true;
  }

  private hitAnimAt(x: number, z: number): void {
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
    if (best) this.flinch(best);
  }

  attack(kit: string): void {
    const v = this.meshes.get(this.localId);
    if (!v?.anim) return;
    this.playOneShot(v, BASIC_CLIP[kit] ?? 'Spellcast_Shoot');
  }

  /** Plays the attack/cast one-shot on a remote player's model, if one exists. */
  remoteAction(ownerId: string, kind: 'basic' | 'cast', slot: number, kit: string): void {
    const v = this.meshes.get(ownerId);
    if (!v?.anim) return;
    const clip =
      kind === 'basic'
        ? BASIC_CLIP[kit] ?? 'Spellcast_Shoot'
        : CAST_CLIP[slot] ?? 'Spellcast_Shoot';
    this.playOneShot(v, clip);
  }

  private paint(id: string, v: PlayerVisual, pose: Pose, dt: number): void {
    v.group.position.set(pose.x, 0, pose.z);
    v.group.rotation.y = pose.yaw;

    if (v.body) {
      const bodyMat = v.body.material as THREE.MeshLambertMaterial;
      if (!pose.alive) bodyMat.color.setHex(0x4b5563);
      else bodyMat.color.setHex(id === this.localId ? 0x5aa9ff : 0xff9a5a);
    }
    if (v.nose) v.nose.visible = pose.alive;

    v.shield.visible = pose.alive && pose.shield > 0;
    v.dome.visible = pose.alive && pose.domeTicks > 0;
    if (v.ring) v.ring.visible = pose.alive;

    const nowMs = performance.now();
    if (v.shield.visible) {
      (v.shield.material as THREE.ShaderMaterial).uniforms.uAlpha.value =
        0.6 + Math.sin(nowMs * 0.006) * 0.15;
    }
    if (v.dome.visible) {
      (v.dome.material as THREE.ShaderMaterial).uniforms.uAlpha.value =
        0.4 + Math.sin(nowMs * 0.004) * 0.1;
    }

    if (v.statusRing) {
      const active = pose.alive && (pose.marked || pose.burnStacks > 0 || pose.sunder);
      v.statusRing.visible = active;
      if (active) {
        const mat = v.statusRing.material as THREE.MeshBasicMaterial;
        const color = pose.marked
          ? 0xb07cff
          : pose.burnStacks > 0
            ? 0xff7a3d
            : 0xffd27a;
        if (mat.color.getHex() !== color) mat.color.setHex(color);
        const pulse = Math.sin(nowMs * 0.0045 + pose.x * 0.7 + pose.z * 0.7);
        mat.opacity = 0.42 + pulse * 0.16;
      }
    }

    const frac = pose.maxHp > 0 ? Math.max(0, Math.min(1, pose.hp / pose.maxHp)) : 0;
    if (v.barIndex >= 0) {
      if (pose.alive) {
        this.tmpQuat.identity();
        this.tmpPos.set(pose.x, v.barY, pose.z);
        this.tmpScale.set(1.6, 0.24, 0.08);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        this.barBg.setMatrixAt(v.barIndex, this.tmpMat);

        this.tmpPos.set(pose.x - (1 - frac) * 0.75, v.barY, pose.z);
        this.tmpScale.set(Math.max(0.001, frac) * 1.5, 0.22, 0.1);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        this.barFill.setMatrixAt(v.barIndex, this.tmpMat);
        this.barFill.setColorAt(
          v.barIndex,
          this.tmpColor.setHex(frac > 0.5 ? 0x4ade80 : frac > 0.25 ? 0xfbbf24 : 0xef4444),
        );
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
  }

  private aoeImpact(x: number, z: number, radius: number, color: number): void {
    this.waves.spawn(x, z, color, radius * 0.35, radius * 1.05, 0.45, 0.6);
    this.fx.burst(x, 0.7, z, {
      count: 16,
      color,
      speed: 7,
      life: 0.45,
      size: 0.55,
      gravity: 9,
      up: 1.4,
    });
    this.dust.burst(x, 0.5, z, {
      count: 9,
      color: 0x7a8796,
      speed: 3,
      life: 0.6,
      size: 1,
      gravity: 1.2,
      up: 0.4,
    });
    this.shakeAt(x, z, 0.12);
  }

  private paintEffects(effects: Map<number, EffectPose>): void {
    const now = performance.now() / 1000;

    for (const [id, e] of effects) {
      let v = this.effects.get(id);
      if (!v) {
        const color = effectColor(e.kit, e.slot);
        if (e.kind === 'projectile') {
          const mat = new THREE.MeshBasicMaterial({ color });
          const mesh = new THREE.Mesh(this.projGeo, mat);
          this.scene.add(mesh);
          v = {
            mesh,
            mat,
            kind: e.kind,
            color,
            x: e.x,
            z: e.z,
            radius: 0,
            delay: 0,
            impacted: false,
          };
        } else {
          const mat = new THREE.MeshBasicMaterial({
            map: this.ringTex,
            color,
            transparent: true,
            opacity: 0.8,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            side: THREE.DoubleSide,
          });
          const mesh = new THREE.Mesh(this.discGeo, mat);
          mesh.rotation.x = -Math.PI / 2;
          mesh.position.y = 0.07;
          this.scene.add(mesh);
          v = {
            mesh,
            mat,
            kind: e.kind,
            color,
            x: e.x,
            z: e.z,
            radius: e.radius,
            delay: e.delay,
            impacted: false,
          };
          if (e.delay <= 0) {
            this.aoeImpact(e.x, e.z, e.radius, color);
            v.impacted = true;
          }
        }
        this.effects.set(id, v);
      }

      v.x = e.x;
      v.z = e.z;

      if (e.kind === 'projectile') {
        v.mesh.position.set(e.x, 0.9, e.z);
        if (Math.random() < 0.7) this.fx.trail(e.x, 0.9, e.z, v.color, 0.34);
      } else {
        v.radius = e.radius;
        v.delay = e.delay;
        if (!v.impacted && e.delay <= 0) {
          this.aoeImpact(e.x, e.z, e.radius, v.color);
          v.impacted = true;
        }
        v.mesh.position.set(e.x, 0.07, e.z);
        v.mesh.scale.setScalar(e.radius / 0.8);
        v.mat.opacity = e.delay > 0 ? 0.45 + 0.3 * Math.sin(now * 12) : 0.85;
      }
    }

    for (const [id, v] of this.effects) {
      if (effects.has(id)) continue;
      this.scene.remove(v.mesh);
      v.mat.dispose();
      this.effects.delete(id);

      if (v.kind === 'aoe') {
        if (!v.impacted && v.delay <= 0 && v.radius > 0) {
          this.aoeImpact(v.x, v.z, v.radius, v.color);
        }
      } else if (v.kind === 'projectile') {
        this.fx.burst(v.x, 0.9, v.z, {
          count: 5,
          color: v.color,
          speed: 4,
          life: 0.25,
          size: 0.35,
          gravity: 8,
          up: 1,
        });
      }
    }
  }

  update(
    local: Pose,
    remotes: Map<string, Pose>,
    effects: Map<number, EffectPose>,
    dt: number,
  ): void {
    const now = performance.now();

    const me = this.ensure(this.localId, local.kit);
    this.paint(this.localId, me, local, dt);

    for (const [id, p] of remotes) {
      if (id === this.localId) continue;
      const v = this.ensure(id, p.kit);
      this.paint(id, v, p, dt);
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

    let tracerDirty = false;
    for (let i = 0; i < TRACER_COUNT; i++) {
      if (!this.tracerActive[i]) continue;
      const left = 1 - (nowMs - this.tracerBorn[i]) / TRACER_MS;
      if (left <= 0) this.tracerActive[i] = 0;
      const a = left > 0 ? left * 0.9 : 0;
      const o = i * 6;
      const b = i * 3;
      const r = this.tracerBase[b] * a;
      const g = this.tracerBase[b + 1] * a;
      const bl = this.tracerBase[b + 2] * a;
      this.tracerCol[o] = r;
      this.tracerCol[o + 1] = g;
      this.tracerCol[o + 2] = bl;
      this.tracerCol[o + 3] = r;
      this.tracerCol[o + 4] = g;
      this.tracerCol[o + 5] = bl;
      tracerDirty = true;
    }
    if (tracerDirty) {
      (this.tracerMesh.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    }

    for (let i = this.slashes.length - 1; i >= 0; i--) {
      const s = this.slashes[i];
      const t = (nowMs - s.born) / SLASH_MS;
      if (t >= 1) {
        this.scene.remove(s.mesh);
        s.mat.dispose();
        this.slashes.splice(i, 1);
        continue;
      }
      s.mat.opacity = s.base * (1 - t * t);
      s.mesh.scale.setScalar(s.scale0 + (s.scale1 - s.scale0) * t);
      s.mesh.rotation.z += s.spin * dt;
    }

    if (this.lockRing.visible) {
      (this.lockRing.material as THREE.MeshBasicMaterial).opacity =
        0.62 + 0.18 * Math.sin(nowMs * 0.006);
    }

    this.paintEffects(effects);

    this.fx.update(dt);
    this.dust.update(dt);
    this.waves.update(dt);
    this.glows.update(dt);

    const tsec = now * 0.001;
    this.paintLoot(tsec);

    const k = 1 - Math.pow(0.0015, dt);
    this.target.lerp(new THREE.Vector3(local.x, 0, local.z), k);

    this.trauma = Math.max(0, this.trauma - dt * 2.2);
    const s = this.trauma * this.trauma;
    const ox = Math.sin(tsec * 47) * 0.7 * s;
    const oz = Math.cos(tsec * 39) * 0.45 * s;
    const oy = Math.sin(tsec * 53) * 0.25 * s;
    this.camera.position.set(
      this.target.x + ox,
      42 * this.camScale + oy,
      this.target.z + 26 * this.camScale + oz,
    );
    this.camera.lookAt(this.target.x + ox * 0.4, 0, this.target.z + oz * 0.4);
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }
}
