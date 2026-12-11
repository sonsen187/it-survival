import * as THREE from 'three';

/** Procedural sprite textures — no asset files. */
export function softTexture(size = 64): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const r = size / 2;
  const grd = g.createRadialGradient(r, r, 0, r, r, r);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.4, 'rgba(255,255,255,0.55)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function ringTexture(size = 128): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const r = size / 2;
  const grd = g.createRadialGradient(r, r, 0, r, r, r);
  // Thin, soft annular band: transparent core, gentle rise, modest peak, soft falloff.
  grd.addColorStop(0, 'rgba(255,255,255,0)');
  grd.addColorStop(0.7, 'rgba(255,255,255,0)');
  grd.addColorStop(0.85, 'rgba(255,255,255,0.1)');
  grd.addColorStop(0.91, 'rgba(255,255,255,0.55)');
  grd.addColorStop(0.96, 'rgba(255,255,255,0.12)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Vertical alpha ramp used by the storm wall. */
export function wallTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 128;
  const g = c.getContext('2d')!;
  const grd = g.createLinearGradient(0, 0, 0, 128);
  grd.addColorStop(0, 'rgba(255,255,255,0)');
  grd.addColorStop(0.55, 'rgba(255,255,255,0.35)');
  grd.addColorStop(1, 'rgba(255,255,255,0.8)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 4, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export interface Burst {
  count: number;
  color: THREE.ColorRepresentation;
  speed: number;
  life: number;
  size: number;
  gravity?: number;
  up?: number;
  drag?: number;
}

const VERT = `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
varying vec3 vColor;
varying float vAlpha;
uniform float uPixel;
void main() {
  vColor = aColor;
  vAlpha = aAlpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uPixel * (1600.0 / max(1.0, -mv.z));
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = `
uniform sampler2D uMap;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec4 t = texture2D(uMap, gl_PointCoord);
  gl_FragColor = vec4(vColor, t.a * vAlpha);
}`;

/** Pooled point sprites; one draw call per blending mode. */
export class Particles {
  readonly object: THREE.Points;
  private readonly cap: number;
  private readonly geo: THREE.BufferGeometry;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly size: Float32Array;
  private readonly alpha: Float32Array;
  private readonly vx: Float32Array;
  private readonly vy: Float32Array;
  private readonly vz: Float32Array;
  private readonly life: Float32Array;
  private readonly max: Float32Array;
  private readonly base: Float32Array;
  private readonly grav: Float32Array;
  private readonly drag: Float32Array;
  private cursor = 0;
  private colorDirty = false;
  private readonly mobile: boolean;
  private readonly tmp = new THREE.Color();

  constructor(cap: number, tex: THREE.Texture, blending: THREE.Blending) {
    this.cap = cap;
    this.mobile = matchMedia('(pointer: coarse)').matches;
    this.pos = new Float32Array(cap * 3);
    this.col = new Float32Array(cap * 3);
    this.size = new Float32Array(cap);
    this.alpha = new Float32Array(cap);
    this.vx = new Float32Array(cap);
    this.vy = new Float32Array(cap);
    this.vz = new Float32Array(cap);
    this.life = new Float32Array(cap);
    this.max = new Float32Array(cap);
    this.base = new Float32Array(cap);
    this.grav = new Float32Array(cap);
    this.drag = new Float32Array(cap);
    for (let i = 0; i < cap; i++) this.pos[i * 3 + 1] = -100;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    this.geo = geo;

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: tex },
        uPixel: { value: Math.min(devicePixelRatio, 2) },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending,
    });
    this.object = new THREE.Points(geo, mat);
    this.object.frustumCulled = false;
  }

  burst(x: number, y: number, z: number, o: Burst): void {
    this.tmp.set(o.color);
    const count = this.mobile ? Math.max(1, Math.round(o.count / 2)) : o.count;
    for (let n = 0; n < count; n++) {
      const i = this.cursor % this.cap;
      this.cursor++;
      const i3 = i * 3;

      this.pos[i3] = x;
      this.pos[i3 + 1] = y;
      this.pos[i3 + 2] = z;

      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const sp = o.speed * (0.35 + Math.random() * 0.9);
      this.vx[i] = Math.sin(phi) * Math.cos(theta) * sp;
      this.vy[i] = Math.cos(phi) * sp + (o.up ?? 0) * (0.5 + Math.random());
      this.vz[i] = Math.sin(phi) * Math.sin(theta) * sp;

      const l = o.life * (0.6 + Math.random() * 0.7);
      this.life[i] = l;
      this.max[i] = l;
      this.base[i] = o.size * (0.55 + Math.random() * 0.8);
      this.grav[i] = o.gravity ?? 0;
      this.drag[i] = o.drag ?? 1.6;

      const b = 0.7 + Math.random() * 0.55;
      this.col[i3] = this.tmp.r * b;
      this.col[i3 + 1] = this.tmp.g * b;
      this.col[i3 + 2] = this.tmp.b * b;

      this.alpha[i] = 1;
      this.size[i] = this.base[i];
    }
    this.colorDirty = true;
  }

  trail(x: number, y: number, z: number, color: THREE.ColorRepresentation, size: number): void {
    this.burst(x, y, z, { count: 1, color, speed: 0.3, life: 0.3, size, drag: 0.6 });
  }

  /** Ring of particles converging on a point; used by whirlwinds and inhales. */
  pull(
    cx: number,
    cy: number,
    cz: number,
    radius: number,
    count: number,
    color: THREE.ColorRepresentation,
    size: number,
    life: number,
    speed = 4,
  ): void {
    this.tmp.set(color);
    for (let n = 0; n < count; n++) {
      const i = this.cursor % this.cap;
      this.cursor++;
      const i3 = i * 3;
      const a = Math.random() * Math.PI * 2;
      const r = radius * (0.7 + Math.random() * 0.3);
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      this.pos[i3] = x;
      this.pos[i3 + 1] = cy + (Math.random() - 0.5) * 0.6;
      this.pos[i3 + 2] = z;
      const sp = speed * (0.6 + Math.random() * 0.6);
      this.vx[i] = (cx - x) / Math.max(0.001, r) * sp;
      this.vy[i] = (Math.random() - 0.4) * 0.8;
      this.vz[i] = (cz - z) / Math.max(0.001, r) * sp;
      const l = life * (0.6 + Math.random() * 0.6);
      this.life[i] = l;
      this.max[i] = l;
      this.base[i] = size * (0.6 + Math.random() * 0.7);
      this.grav[i] = 0;
      this.drag[i] = 0.2;
      const b = 0.7 + Math.random() * 0.5;
      this.col[i3] = this.tmp.r * b;
      this.col[i3 + 1] = this.tmp.g * b;
      this.col[i3 + 2] = this.tmp.b * b;
      this.alpha[i] = 1;
      this.size[i] = this.base[i];
    }
    this.colorDirty = true;
  }

  update(dt: number): void {
    const k = Math.min(dt, 0.05);
    for (let i = 0; i < this.cap; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= k;
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        this.size[i] = 0;
        continue;
      }

      const i3 = i * 3;
      const d = Math.max(0, 1 - this.drag[i] * k);
      this.vx[i] *= d;
      this.vz[i] *= d;
      this.vy[i] = this.vy[i] * d - this.grav[i] * k;

      this.pos[i3] += this.vx[i] * k;
      this.pos[i3 + 1] += this.vy[i] * k;
      this.pos[i3 + 2] += this.vz[i] * k;

      if (this.pos[i3 + 1] < 0.05) {
        this.pos[i3 + 1] = 0.05;
        this.vy[i] *= -0.25;
        this.vx[i] *= 0.6;
        this.vz[i] *= 0.6;
      }

      const f = this.life[i] / this.max[i];
      this.alpha[i] = f;
      this.size[i] = this.base[i] * (0.4 + 0.6 * f);
    }

    (this.geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
    if (this.colorDirty) {
      (this.geo.getAttribute('aColor') as THREE.BufferAttribute).needsUpdate = true;
      this.colorDirty = false;
    }
  }

  reset(): void {
    for (let i = 0; i < this.cap; i++) {
      this.life[i] = 0;
      this.alpha[i] = 0;
      this.size[i] = 0;
      this.pos[i * 3 + 1] = -100;
    }
    (this.geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
    this.cursor = 0;
  }
}

export class Shockwaves {
  private items: {
    mesh: THREE.Mesh;
    mat: THREE.MeshBasicMaterial;
    t: number;
    dur: number;
    from: number;
    to: number;
    alpha: number;
  }[] = [];
  private readonly geo = new THREE.PlaneGeometry(2, 2);

  constructor(
    private scene: THREE.Scene,
    private tex: THREE.Texture,
  ) {}

  spawn(
    x: number,
    z: number,
    color: THREE.ColorRepresentation,
    from: number,
    to: number,
    dur = 0.4,
    alpha = 0.7,
  ): void {
    const mat = new THREE.MeshBasicMaterial({
      map: this.tex,
      color,
      transparent: true,
      opacity: alpha,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(this.geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.12, z);
    mesh.scale.setScalar(from);
    this.scene.add(mesh);
    this.items.push({ mesh, mat, t: 0, dur, from, to, alpha });
  }

  update(dt: number): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.t += dt;
      const k = it.t / it.dur;
      if (k >= 1) {
        this.scene.remove(it.mesh);
        it.mat.dispose();
        this.items.splice(i, 1);
        continue;
      }
      const e = 1 - (1 - k) * (1 - k);
      it.mesh.scale.setScalar(it.from + (it.to - it.from) * e);
      it.mat.opacity = it.alpha * (1 - k) * (1 - k);
    }
  }

  reset(): void {
    for (const it of this.items) {
      this.scene.remove(it.mesh);
      it.mat.dispose();
    }
    this.items = [];
  }
}

/** Stylized humanoid silhouette used for dash/afterimage ghosts. */
export function silhouetteTexture(size = 128): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.strokeStyle = '#ffffff';
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const k = size / 128;
  g.beginPath();
  g.arc(64 * k, 24 * k, 11 * k, 0, Math.PI * 2);
  g.fill();
  g.lineWidth = 24 * k;
  g.beginPath();
  g.moveTo(64 * k, 40 * k);
  g.lineTo(64 * k, 78 * k);
  g.stroke();
  g.lineWidth = 9 * k;
  g.beginPath();
  g.moveTo(64 * k, 48 * k);
  g.lineTo(42 * k, 66 * k);
  g.moveTo(64 * k, 48 * k);
  g.lineTo(86 * k, 66 * k);
  g.moveTo(58 * k, 76 * k);
  g.lineTo(50 * k, 108 * k);
  g.moveTo(70 * k, 76 * k);
  g.lineTo(78 * k, 108 * k);
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Floating combat text sprite source (skill jokes, callouts). */
export function textTexture(text: string, color = '#ffe6b0', font = 84): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.font = `bold ${font}px "Segoe UI", system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowColor = color;
  g.shadowBlur = 30;
  g.fillStyle = color;
  g.fillText(text, 128, 68);
  g.fillText(text, 128, 68);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Ground decal: concentric rune ring with a yin-yang inner mark. */
export function runeTexture(size = 256): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const r = size / 2;
  g.strokeStyle = 'rgba(255,255,255,0.95)';
  g.lineWidth = size * 0.025;
  g.beginPath();
  g.arc(r, r, r * 0.9, 0, Math.PI * 2);
  g.stroke();
  g.lineWidth = size * 0.012;
  g.beginPath();
  g.arc(r, r, r * 0.74, 0, Math.PI * 2);
  g.stroke();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const x = r + Math.cos(a) * r * 0.82;
    const y = r + Math.sin(a) * r * 0.82;
    g.beginPath();
    g.arc(x, y, size * 0.018, 0, Math.PI * 2);
    g.fillStyle = 'rgba(255,255,255,0.9)';
    g.fill();
  }
  g.lineWidth = size * 0.018;
  g.beginPath();
  g.arc(r, r, r * 0.52, Math.PI / 2, (Math.PI * 3) / 2);
  g.arc(r, r - r * 0.26, r * 0.26, Math.PI * 1.5, Math.PI / 2, true);
  g.arc(r, r + r * 0.26, r * 0.26, Math.PI * 1.5, Math.PI / 2);
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Ground decal: radial impact cracks. */
export function crackTexture(size = 256): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const r = size / 2;
  g.strokeStyle = 'rgba(255,255,255,0.95)';
  g.lineCap = 'round';
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + Math.sin(i * 3.7) * 0.22;
    let x = r;
    let y = r;
    g.lineWidth = size * (0.016 - i * 0.0006);
    g.beginPath();
    g.moveTo(x, y);
    const len = r * (0.5 + ((i * 37) % 45) / 100);
    const steps = 4;
    for (let s = 0; s < steps; s++) {
      const wobble = Math.sin(i * 5.1 + s * 2.3) * r * 0.06;
      x = r + Math.cos(a) * (len * (s + 1)) / steps + Math.cos(a + 1.57) * wobble;
      y = r + Math.sin(a) * (len * (s + 1)) / steps + Math.sin(a + 1.57) * wobble;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Flat sector mesh in the XZ plane, unit radius, pointing along +Z. */
export function sectorGeometry(angleDeg: number, segments = 40): THREE.BufferGeometry {
  const half = (Math.min(170, Math.max(5, angleDeg)) * Math.PI) / 360;
  const pos: number[] = [0, 0, 0];
  const idx: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = -half + (i / segments) * half * 2;
    pos.push(Math.sin(a), 0, Math.cos(a));
    if (i > 0) idx.push(0, i, i + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

const QUAD_ROT = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));

/**
 * Pooled additive ground decals (rings, runes, cracks); one instanced draw call.
 * Alpha is folded into per-instance color because additive blending ignores opacity.
 */
export class GroundFx {
  readonly object: THREE.InstancedMesh;
  private readonly cap: number;
  private readonly slots: {
    x: number;
    z: number;
    from: number;
    to: number;
    color: THREE.Color;
    alpha: number;
    dur: number;
    t: number;
    active: boolean;
  }[];
  private cursor = 0;
  private readonly mat: THREE.Matrix4;
  private readonly pos: THREE.Vector3;
  private readonly scale: THREE.Vector3;
  private readonly tint: THREE.Color;

  constructor(scene: THREE.Scene, tex: THREE.Texture, cap = 96) {
    this.cap = cap;
    this.slots = new Array(cap);
    for (let i = 0; i < cap; i++) {
      this.slots[i] = {
        x: 0,
        z: 0,
        from: 1,
        to: 1,
        color: new THREE.Color(0xffffff),
        alpha: 0,
        dur: 0,
        t: 0,
        active: false,
      };
    }
    const geo = new THREE.PlaneGeometry(2, 2);
    const material = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.InstancedMesh(geo, material, cap);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.setColorAt(0, new THREE.Color(0x000000));
    mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < cap; i++) mesh.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor!.needsUpdate = true;
    scene.add(mesh);
    this.object = mesh;
    this.mat = new THREE.Matrix4();
    this.pos = new THREE.Vector3();
    this.scale = new THREE.Vector3();
    this.tint = new THREE.Color();
  }

  spawn(
    x: number,
    z: number,
    from: number,
    to: number,
    color: THREE.ColorRepresentation,
    alpha: number,
    dur: number,
  ): void {
    const slot = this.slots[this.cursor];
    this.cursor = (this.cursor + 1) % this.cap;
    slot.x = x;
    slot.z = z;
    slot.from = from;
    slot.to = to;
    slot.color.set(color);
    slot.alpha = alpha;
    slot.dur = dur;
    slot.t = 0;
    slot.active = true;
    const index = this.cursor === 0 ? this.cap - 1 : this.cursor - 1;
    this.paint(slot, index, 0);
  }

  private paint(slot: GroundFx['slots'][number], index: number, k: number): void {
    const s = slot.from + (slot.to - slot.from) * k;
    this.pos.set(slot.x, 0.075, slot.z);
    this.scale.set(s, s, s);
    this.mat.compose(this.pos, QUAD_ROT, this.scale);
    this.object.setMatrixAt(index, this.mat);
    this.tint.copy(slot.color).multiplyScalar(slot.alpha * (1 - k) * (1 - 0.15 * k));
    this.object.setColorAt(index, this.tint);
  }

  update(dt: number): void {
    let dirty = false;
    for (let i = 0; i < this.cap; i++) {
      const slot = this.slots[i];
      if (!slot.active) continue;
      slot.t += dt;
      const k = slot.dur > 0 ? slot.t / slot.dur : 1;
      if (k >= 1) {
        slot.active = false;
        this.pos.set(slot.x, 0.075, slot.z);
        this.scale.set(0, 0, 0);
        this.mat.compose(this.pos, QUAD_ROT, this.scale);
        this.object.setMatrixAt(i, this.mat);
      } else {
        this.paint(slot, i, k);
      }
      dirty = true;
    }
    if (dirty) {
      this.object.instanceMatrix.needsUpdate = true;
      this.object.instanceColor!.needsUpdate = true;
    }
  }

  reset(): void {
    for (let i = 0; i < this.cap; i++) {
      const slot = this.slots[i];
      slot.active = false;
      this.scale.set(0, 0, 0);
      this.pos.set(0, 0.075, 0);
      this.mat.compose(this.pos, QUAD_ROT, this.scale);
      this.object.setMatrixAt(i, this.mat);
    }
    this.object.instanceMatrix.needsUpdate = true;
    this.cursor = 0;
  }
}

/** Pooled fading line ribbons/beams; one additive draw call. */
export class Strips {
  readonly object: THREE.LineSegments;
  private readonly cap: number;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly base: Float32Array;
  private readonly max: Float32Array;
  private readonly life: Float32Array;
  private readonly strength: Float32Array;
  private readonly active: Uint8Array;
  private cursor = 0;
  private dirty = false;
  private readonly tint = new THREE.Color();

  constructor(scene: THREE.Scene, cap = 512) {
    this.cap = cap;
    this.pos = new Float32Array(cap * 6);
    this.col = new Float32Array(cap * 6);
    this.base = new Float32Array(cap * 3);
    this.max = new Float32Array(cap);
    this.life = new Float32Array(cap);
    this.strength = new Float32Array(cap);
    this.active = new Uint8Array(cap);
    const geo = new THREE.BufferGeometry();
    const p = new THREE.BufferAttribute(this.pos, 3);
    p.setUsage(THREE.DynamicDrawUsage);
    const c = new THREE.BufferAttribute(this.col, 3);
    c.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', p);
    geo.setAttribute('color', c);
    const mesh = new THREE.LineSegments(
      geo,
      new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    mesh.frustumCulled = false;
    scene.add(mesh);
    this.object = mesh;
  }

  add(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
    color: THREE.ColorRepresentation,
    alpha = 0.8,
    life = 0.35,
  ): void {
    const i = this.cursor;
    this.cursor = (i + 1) % this.cap;
    const o = i * 6;
    this.pos[o] = x1;
    this.pos[o + 1] = y1;
    this.pos[o + 2] = z1;
    this.pos[o + 3] = x2;
    this.pos[o + 4] = y2;
    this.pos[o + 5] = z2;
    const ch = this.tint.set(color);
    this.base[i * 3] = ch.r;
    this.base[i * 3 + 1] = ch.g;
    this.base[i * 3 + 2] = ch.b;
    this.max[i] = life;
    this.life[i] = life;
    this.strength[i] = alpha;
    this.active[i] = 1;
    const r = ch.r * alpha;
    const g = ch.g * alpha;
    const b = ch.b * alpha;
    this.col[o] = r;
    this.col[o + 1] = g;
    this.col[o + 2] = b;
    this.col[o + 3] = r;
    this.col[o + 4] = g;
    this.col[o + 5] = b;
    this.dirty = true;
  }

  update(dt: number): void {
    for (let i = 0; i < this.cap; i++) {
      if (!this.active[i]) continue;
      this.life[i] -= dt;
      this.dirty = true;
      const o = i * 6;
      if (this.life[i] <= 0) {
        this.active[i] = 0;
        this.col.fill(0, o, o + 6);
        continue;
      }
      const f = (this.life[i] / this.max[i]) * this.strength[i];
      this.col[o] = this.base[i * 3] * f;
      this.col[o + 1] = this.base[i * 3 + 1] * f;
      this.col[o + 2] = this.base[i * 3 + 2] * f;
      this.col[o + 3] = this.col[o];
      this.col[o + 4] = this.col[o + 1];
      this.col[o + 5] = this.col[o + 2];
    }
    if (!this.dirty) return;
    (this.object.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.object.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    this.dirty = false;
  }

  reset(): void {
    this.pos.fill(0);
    this.col.fill(0);
    this.life.fill(0);
    this.active.fill(0);
    this.cursor = 0;
    (this.object.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.object.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
  }
}

/** Pooled rising light pillars; one instanced draw call. */
export class Beams {
  readonly object: THREE.InstancedMesh;
  private readonly cap: number;
  private readonly slots: {
    x: number;
    z: number;
    radius: number;
    height: number;
    color: THREE.Color;
    alpha: number;
    dur: number;
    t: number;
    active: boolean;
  }[];
  private cursor = 0;
  private readonly mat: THREE.Matrix4;
  private readonly pos: THREE.Vector3;
  private readonly scale: THREE.Vector3;
  private readonly tint: THREE.Color;
  private readonly ident = new THREE.Quaternion();

  constructor(scene: THREE.Scene, cap = 24) {
    this.cap = cap;
    this.slots = new Array(cap);
    for (let i = 0; i < cap; i++) {
      this.slots[i] = {
        x: 0,
        z: 0,
        radius: 1,
        height: 1,
        color: new THREE.Color(0xffffff),
        alpha: 0,
        dur: 0,
        t: 0,
        active: false,
      };
    }
    const geo = new THREE.CylinderGeometry(0.5, 0.5, 1, 20, 1, true);
    const mesh = new THREE.InstancedMesh(
      geo,
      new THREE.MeshBasicMaterial({
        map: wallTexture(),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      cap,
    );
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.setColorAt(0, new THREE.Color(0x000000));
    mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < cap; i++) mesh.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor!.needsUpdate = true;
    scene.add(mesh);
    this.object = mesh;
    this.mat = new THREE.Matrix4();
    this.pos = new THREE.Vector3();
    this.scale = new THREE.Vector3();
    this.tint = new THREE.Color();
  }

  spawn(
    x: number,
    z: number,
    radius: number,
    height: number,
    color: THREE.ColorRepresentation,
    alpha: number,
    dur: number,
  ): void {
    const slot = this.slots[this.cursor];
    this.cursor = (this.cursor + 1) % this.cap;
    slot.x = x;
    slot.z = z;
    slot.radius = radius;
    slot.height = height;
    slot.color.set(color);
    slot.alpha = alpha;
    slot.dur = dur;
    slot.t = 0;
    slot.active = true;
    const index = this.cursor === 0 ? this.cap - 1 : this.cursor - 1;
    this.paint(slot, index, 0);
  }

  private paint(slot: Beams['slots'][number], index: number, k: number): void {
    const grow = 0.7 + k * 0.5;
    this.pos.set(slot.x, (slot.height * grow) / 2, slot.z);
    this.scale.set(slot.radius, slot.height * grow, slot.radius);
    this.mat.compose(this.pos, this.ident, this.scale);
    this.object.setMatrixAt(index, this.mat);
    this.tint.copy(slot.color).multiplyScalar(slot.alpha * (1 - k));
    this.object.setColorAt(index, this.tint);
  }

  update(dt: number): void {
    let dirty = false;
    for (let i = 0; i < this.cap; i++) {
      const slot = this.slots[i];
      if (!slot.active) continue;
      slot.t += dt;
      const k = slot.dur > 0 ? slot.t / slot.dur : 1;
      if (k >= 1) {
        slot.active = false;
        this.pos.set(slot.x, 0, slot.z);
        this.scale.set(0, 0, 0);
        this.mat.compose(this.pos, this.ident, this.scale);
        this.object.setMatrixAt(i, this.mat);
      } else {
        this.paint(slot, i, k);
      }
      dirty = true;
    }
    if (dirty) {
      this.object.instanceMatrix.needsUpdate = true;
      this.object.instanceColor!.needsUpdate = true;
    }
  }

  reset(): void {
    for (let i = 0; i < this.cap; i++) {
      const slot = this.slots[i];
      slot.active = false;
      this.scale.set(0, 0, 0);
      this.pos.set(0, 0, 0);
      this.mat.compose(this.pos, this.ident, this.scale);
      this.object.setMatrixAt(i, this.mat);
    }
    this.object.instanceMatrix.needsUpdate = true;
    this.cursor = 0;
  }
}

export class Flashes {
  private items: {
    sprite: THREE.Sprite;
    mat: THREE.SpriteMaterial;
    t: number;
    dur: number;
    base: number;
    size: number;
  }[] = [];

  constructor(
    private scene: THREE.Scene,
    private tex: THREE.Texture,
  ) {}

  spawn(
    x: number,
    y: number,
    z: number,
    color: THREE.ColorRepresentation,
    size: number,
    dur = 0.2,
    alpha = 0.8,
  ): void {
    const mat = new THREE.SpriteMaterial({
      map: this.tex,
      color,
      transparent: true,
      opacity: alpha,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(x, y, z);
    sprite.scale.setScalar(size);
    this.scene.add(sprite);
    this.items.push({ sprite, mat, t: 0, dur, base: alpha, size });
  }

  update(dt: number): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.t += dt;
      const k = it.t / it.dur;
      if (k >= 1) {
        this.scene.remove(it.sprite);
        it.mat.dispose();
        this.items.splice(i, 1);
        continue;
      }
      it.sprite.scale.setScalar(it.size * (1 + k * 0.9));
      it.mat.opacity = it.base * (1 - k);
    }
  }

  reset(): void {
    for (const it of this.items) {
      this.scene.remove(it.sprite);
      it.mat.dispose();
    }
    this.items = [];
  }
}
