import * as THREE from 'three';
import type { LootItem, MapData } from '@is/sim';
import type { EffectPose, Pose } from './predict';
import { Flashes, Particles, Shockwaves, ringTexture, softTexture, wallTexture } from './vfx';
import { CharacterLibrary, KIT_MODEL } from './characters';

interface AnimState {
  mixer: THREE.AnimationMixer;
  actions: Map<string, THREE.AnimationAction>;
  current: string;
  action: THREE.AnimationAction | null;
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
  barBg: THREE.Mesh;
  barFill: THREE.Mesh;
  shield: THREE.Mesh;
  dome: THREE.Mesh;
  shadow: THREE.Mesh;
  ring?: THREE.Mesh;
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

const ANIM_CLIPS = [
  'Idle',
  'Running_A',
  'Death_A',
  'Hit_A',
  'Spellcast_Raise',
  'Spellcast_Shoot',
  'Spellcast_Long',
  '1H_Melee_Attack_Chop',
  'Dualwield_Melee_Attack_Slice',
  'PickUp',
];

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
  x: number;
  z: number;
  radius: number;
}

interface TracerLine {
  line: THREE.Line;
  mat: THREE.LineBasicMaterial;
  born: number;
}

const TRACER_COUNT = 16;
const TRACER_MS = 140;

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
  private tracers: TracerLine[] = [];
  private tracerNext = 0;
  private zoneRing: THREE.Mesh;
  private lootMeshes = new Map<number, THREE.Mesh>();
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

    const tracerColor = 0xffd27a;
    for (let i = 0; i < TRACER_COUNT; i++) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      const mat = new THREE.LineBasicMaterial({
        color: tracerColor,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const line = new THREE.Line(g, mat);
      line.frustumCulled = false;
      line.visible = false;
      this.scene.add(line);
      this.tracers.push({ line, mat, born: -Infinity });
    }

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
    const seen = new Set<number>();

    for (const item of items) {
      seen.add(item.id);
      let mesh = this.lootMeshes.get(item.id);
      if (mesh) continue;

      const isKit = item.kind === 'kit';
      const color = isKit
        ? item.kit === 'hac_anh'
          ? 0xb07cff
          : item.kit === 'thiet_bich'
            ? 0xffd27a
            : 0x5aa9ff
        : 0x4ade80;
      const geo = isKit
        ? new THREE.BoxGeometry(0.8, 0.8, 0.8)
        : new THREE.SphereGeometry(0.35, 10, 8);
      mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color }));
      mesh.position.set(item.x, isKit ? 0.5 : 0.6, item.z);
      mesh.userData.baseY = isKit ? 0.5 : 0.6;
      mesh.userData.isKit = isKit;

      const glow = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.softTex,
          color,
          transparent: true,
          opacity: 0.42,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      glow.scale.setScalar(isKit ? 2.2 : 1.4);
      mesh.add(glow);
      mesh.userData.glow = glow;

      this.scene.add(mesh);
      this.lootMeshes.set(item.id, mesh);
    }

    for (const [id, mesh] of this.lootMeshes) {
      if (seen.has(id)) continue;
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      const glow = mesh.userData.glow as THREE.Sprite | undefined;
      glow?.material.dispose();
      this.lootMeshes.delete(id);
    }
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

    for (const [, v] of this.effects) {
      this.scene.remove(v.mesh);
      v.mat.dispose();
    }
    this.effects.clear();

    for (const [, mesh] of this.lootMeshes) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      const glow = mesh.userData.glow as THREE.Sprite | undefined;
      glow?.material.dispose();
    }
    this.lootMeshes.clear();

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
    this.tracerNext = 0;
    for (const tr of this.tracers) {
      tr.line.visible = false;
      tr.mat.opacity = 0;
      tr.born = -Infinity;
    }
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

  /** Basic-attack tracer; pooled additive lines that fade over ~140ms. */
  tracer(x1: number, z1: number, x2: number, z2: number): void {
    const slot = this.tracers[this.tracerNext];
    this.tracerNext = (this.tracerNext + 1) % TRACER_COUNT;
    const pos = slot.line.geometry.getAttribute('position') as THREE.BufferAttribute;
    pos.setXYZ(0, x1, 1.05, z1);
    pos.setXYZ(1, x2, 1.05, z2);
    pos.needsUpdate = true;
    slot.mat.opacity = 0.9;
    slot.line.visible = true;
    slot.born = performance.now();
  }

  buildMap(map: MapData): void {
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(map.size, map.size),
      new THREE.MeshLambertMaterial({ color: 0x141b23 }),
    );
    ground.rotation.x = -Math.PI / 2;
    this.scene.add(ground);

    const grid = new THREE.GridHelper(map.size, map.size / 5, 0x1e2a36, 0x18222c);
    this.scene.add(grid);

    for (const b of map.boxes) {
      const h = 3;
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(b.hw * 2, h, b.hd * 2),
        new THREE.MeshLambertMaterial({ color: 0x2b3644 }),
      );
      mesh.position.set(b.x, h / 2, b.z);
      this.scene.add(mesh);
    }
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

    const barBg = new THREE.Mesh(
      new THREE.BoxGeometry(1.1, 0.07, 0.1),
      new THREE.MeshBasicMaterial({ color: 0x05080c }),
    );
    barBg.position.y = 2.1;

    const barFill = new THREE.Mesh(
      new THREE.BoxGeometry(1, 0.1, 0.12),
      new THREE.MeshBasicMaterial({ color: 0x4ade80 }),
    );
    barFill.position.y = 2.1;

    const shield = new THREE.Mesh(new THREE.SphereGeometry(1.1, 16, 12), this.aura(0x66ccff, 0.9));
    shield.position.y = 0.9;
    shield.visible = false;

    const dome = new THREE.Mesh(new THREE.SphereGeometry(2.6, 20, 14), this.aura(0xffd27a, 0.6));
    dome.position.y = 0.9;
    dome.visible = false;

    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.6, 1.6),
      new THREE.MeshBasicMaterial({
        map: this.softTex,
        color: 0x000000,
        transparent: true,
        opacity: 0.4,
        depthWrite: false,
      }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.03;

    const visual: PlayerVisual = {
      group,
      barBg,
      barFill,
      shield,
      dome,
      shadow,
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
      model.traverse((o) => {
        o.userData.shared = true;
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.frustumCulled = false;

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
      const actions = new Map<string, THREE.AnimationAction>();
      for (const clipName of ANIM_CLIPS) {
        const clip = THREE.AnimationClip.findByName(asset.clips, clipName);
        if (clip) actions.set(clipName, mixer.clipAction(clip));
      }

      const anim: AnimState = {
        mixer,
        actions,
        current: '',
        action: null,
        oneShot: null,
        dead: false,
        lastX: 0,
        lastZ: 0,
        lastT: performance.now(),
      };

      mixer.addEventListener('finished', (e) => {
        const ev = e as unknown as { action?: THREE.AnimationAction };
        if (anim.oneShot && ev.action === anim.oneShot) anim.oneShot = null;
      });

      const idle = actions.get('Idle');
      if (idle) {
        idle.play();
        anim.current = 'idle';
        anim.action = idle;
      }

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

    group.add(barBg, barFill, shield, dome, shadow);
    this.scene.add(group);
    this.meshes.set(id, visual);
    return visual;
  }

  private disposeVisual(v: PlayerVisual): void {
    this.scene.remove(v.group);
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

  private animate(v: PlayerVisual, pose: Pose, dt: number): void {
    const a = v.anim!;
    a.mixer.update(dt);

    if (!pose.alive) {
      if (!a.dead) {
        a.dead = true;
        this.playDeath(v);
      }
      return;
    }

    if (a.dead) {
      a.dead = false;
      a.current = '';
      a.action = null;
    }

    const now = performance.now();
    const span = Math.max(0.001, (now - a.lastT) / 1000);
    const speed = a.lastT > 0 ? Math.hypot(pose.x - a.lastX, pose.z - a.lastZ) / span : 0;
    a.lastX = pose.x;
    a.lastZ = pose.z;
    a.lastT = now;

    if (a.oneShot) return;

    const want = speed > 0.55 ? 'run' : 'idle';
    this.loopTo(v, want);
    if (want === 'run' && a.action) {
      a.action.timeScale = Math.min(1.7, Math.max(0.7, speed / 4.5));
    }
  }

  private loopTo(v: PlayerVisual, key: 'idle' | 'run'): void {
    const a = v.anim!;
    if (a.current === key) return;
    const next = a.actions.get(key === 'run' ? 'Running_A' : 'Idle');
    if (!next) return;
    next.reset().setLoop(THREE.LoopRepeat, Infinity).fadeIn(0.15).play();
    if (a.action && a.action !== next) a.action.fadeOut(0.15);
    a.action = next;
    a.current = key;
  }

  private playOneShot(v: PlayerVisual, clip: string): void {
    const a = v.anim;
    if (!a) return;
    const next = a.actions.get(clip);
    if (!next) return;
    if (a.oneShot === next && next.isRunning()) return;
    if (a.oneShot && a.oneShot !== next) a.oneShot.fadeOut(0.08);
    if (a.action && a.action !== next) a.action.fadeOut(0.08);
    next.reset().setLoop(THREE.LoopOnce, 1).fadeIn(0.08).play();
    next.clampWhenFinished = false;
    a.oneShot = next;
    a.action = next;
    a.current = '';
  }

  private playDeath(v: PlayerVisual): void {
    const a = v.anim;
    if (!a) return;
    const next = a.actions.get('Death_A');
    if (!next) return;
    if (a.action && a.action !== next) a.action.fadeOut(0.12);
    next.reset().setLoop(THREE.LoopOnce, 1).fadeIn(0.12).play();
    next.clampWhenFinished = true;
    a.oneShot = next;
    a.action = next;
    a.current = 'dead';
  }

  private hitAnimAt(x: number, z: number): void {
    let best: PlayerVisual | null = null;
    let bd = 1.5;
    for (const v of this.meshes.values()) {
      if (!v.anim || !v.group.visible) continue;
      const d = Math.hypot(v.group.position.x - x, v.group.position.z - z);
      if (d < bd) {
        bd = d;
        best = v;
      }
    }
    if (best) this.playOneShot(best, 'Hit_A');
  }

  attack(kit: string): void {
    const v = this.meshes.get(this.localId);
    if (!v?.anim) return;
    this.playOneShot(v, BASIC_CLIP[kit] ?? 'Spellcast_Shoot');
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

    v.barBg.visible = pose.alive;
    v.barFill.visible = pose.alive;
    v.shield.visible = pose.alive && pose.shield > 0;
    v.dome.visible = pose.alive && pose.domeTicks > 0;
    v.shadow.visible = pose.alive;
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

    const frac = pose.maxHp > 0 ? Math.max(0, Math.min(1, pose.hp / pose.maxHp)) : 0;
    v.barFill.scale.x = Math.max(0.001, frac);
    v.barFill.position.x = -(1 - frac) * 0.5;
    (v.barFill.material as THREE.MeshBasicMaterial).color.setHex(
      frac > 0.5 ? 0x4ade80 : frac > 0.25 ? 0xfbbf24 : 0xef4444,
    );

    if (v.anim) this.animate(v, pose, dt);
  }

  private paintEffects(effects: Map<number, EffectPose>): void {
    const now = performance.now() / 1000;

    for (const [id, e] of effects) {
      let v = this.effects.get(id);
      if (!v) {
        if (e.kind === 'projectile') {
          const mat = new THREE.MeshBasicMaterial({ color: 0xff9a4a });
          const mesh = new THREE.Mesh(this.projGeo, mat);
          this.scene.add(mesh);
          v = { mesh, mat, kind: e.kind, x: e.x, z: e.z, radius: 0 };
        } else {
          const mat = new THREE.MeshBasicMaterial({
            map: this.ringTex,
            color: 0xffb057,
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
          v = { mesh, mat, kind: e.kind, x: e.x, z: e.z, radius: e.radius };
        }
        this.effects.set(id, v);

        if (e.owner && e.owner !== this.localId) {
          const rv = this.meshes.get(e.owner);
          if (rv?.anim) {
            const clip =
              e.kind === 'projectile'
                ? BASIC_CLIP[rv.kit] ?? 'Spellcast_Shoot'
                : CAST_CLIP[0];
            this.playOneShot(rv, clip);
          }
        }
      }

      v.x = e.x;
      v.z = e.z;

      if (e.kind === 'projectile') {
        v.mesh.position.set(e.x, 0.9, e.z);
        if (Math.random() < 0.7) this.fx.trail(e.x, 0.9, e.z, 0xff8a3d, 0.34);
      } else {
        v.radius = e.radius;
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

      if (v.kind === 'aoe' && v.radius > 0) {
        this.waves.spawn(v.x, v.z, 0xffb057, v.radius * 0.35, v.radius * 1.05, 0.45, 0.6);
        this.fx.burst(v.x, 0.7, v.z, {
          count: 16,
          color: 0xff9a4a,
          speed: 7,
          life: 0.45,
          size: 0.55,
          gravity: 9,
          up: 1.4,
        });
        this.dust.burst(v.x, 0.5, v.z, {
          count: 9,
          color: 0x7a8796,
          speed: 3,
          life: 0.6,
          size: 1,
          gravity: 1.2,
          up: 0.4,
        });
        this.shakeAt(v.x, v.z, 0.12);
      } else if (v.kind === 'projectile') {
        this.fx.burst(v.x, 0.9, v.z, {
          count: 5,
          color: 0xffb057,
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
      if (now - (this.lastSeen.get(id) ?? 0) > 350) v.group.visible = false;
    }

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

    for (const tr of this.tracers) {
      if (!tr.line.visible) continue;
      const left = 1 - (nowMs - tr.born) / TRACER_MS;
      if (left <= 0) {
        tr.line.visible = false;
        tr.mat.opacity = 0;
      } else {
        tr.mat.opacity = left * 0.9;
      }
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
    for (const [id, loot] of this.lootMeshes) {
      const base = (loot.userData.baseY as number) ?? 0.5;
      loot.position.y = base + Math.sin(tsec * 2 + id) * 0.07;
      if (loot.userData.isKit) loot.rotation.y = tsec * 1.2;
      const glow = loot.userData.glow as THREE.Sprite | undefined;
      if (glow) {
        (glow.material as THREE.SpriteMaterial).opacity = 0.3 + Math.sin(tsec * 3 + id) * 0.12;
      }
    }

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
