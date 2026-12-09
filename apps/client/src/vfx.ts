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
  grd.addColorStop(0, 'rgba(255,255,255,0)');
  grd.addColorStop(0.5, 'rgba(255,255,255,0.06)');
  grd.addColorStop(0.78, 'rgba(255,255,255,0.95)');
  grd.addColorStop(0.9, 'rgba(255,255,255,0.2)');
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
  private readonly tmp = new THREE.Color();

  constructor(cap: number, tex: THREE.Texture, blending: THREE.Blending) {
    this.cap = cap;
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
    for (let n = 0; n < o.count; n++) {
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
