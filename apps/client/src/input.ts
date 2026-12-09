import * as THREE from 'three';

const GROUND = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const SLOTS: Record<string, number> = { KeyQ: 0, KeyE: 1, KeyR: 2, KeyF: 3 };

export interface Aim {
  dx: number;
  dz: number;
  px: number;
  pz: number;
}

export class Input {
  private keys = new Set<string>();
  private pointer = new THREE.Vector2(0, 0);
  private ray = new THREE.Raycaster();
  private hit = new THREE.Vector3();
  private casts: number[] = [];
  /** Ability slots currently held, oldest press first. */
  private held: number[] = [];
  private respawn = false;
  /** Basic attack sources are tracked separately so releasing one never cancels the other. */
  private mouseAttack = false;
  private keyAttack = false;
  private interact = false;
  private lockCycle = 0;

  constructor(private canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (SLOTS[e.code] !== undefined && !e.repeat) {
        const slot = SLOTS[e.code];
        const i = this.held.indexOf(slot);
        if (i >= 0) this.held.splice(i, 1);
        this.held.push(slot);
      }
      if (e.code === 'Enter') this.respawn = true;
      if (e.code === 'Space') {
        e.preventDefault();
        this.keyAttack = true;
      }
      if (e.code === 'KeyV' && !e.repeat) this.interact = true;
      if (e.code === 'Tab') {
        e.preventDefault();
        if (!e.repeat) this.lockCycle += e.shiftKey ? -1 : 1;
      }
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'Space') this.keyAttack = false;
      const slot = SLOTS[e.code];
      if (slot === undefined) return;
      const i = this.held.indexOf(slot);
      if (i < 0) return;
      this.held.splice(i, 1);
      this.casts.push(slot);
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.held.length = 0;
      this.casts.length = 0;
      this.mouseAttack = false;
      this.keyAttack = false;
      this.interact = false;
    });

    canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 0) this.mouseAttack = true;
    });
    window.addEventListener('pointerup', (e) => {
      if (e.button === 0) this.mouseAttack = false;
    });

    canvas.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect();
      this.pointer.set(
        ((e.clientX - r.left) / r.width) * 2 - 1,
        -((e.clientY - r.top) / r.height) * 2 + 1,
      );
    });
  }

  /** Camera has fixed world orientation, so WASD maps straight to world axes. */
  move(): { x: number; z: number } {
    let x = 0;
    let z = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) z -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) z += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
    const l = Math.hypot(x, z);
    if (l > 0) {
      x /= l;
      z /= l;
    }
    return { x, z };
  }

  aim(from: { x: number; z: number }, camera: THREE.Camera): Aim {
    this.ray.setFromCamera(this.pointer, camera);
    const ok = this.ray.ray.intersectPlane(GROUND, this.hit);
    if (!ok) return { dx: 0, dz: 1, px: from.x, pz: from.z + 1 };

    const dx = this.hit.x - from.x;
    const dz = this.hit.z - from.z;
    const l = Math.hypot(dx, dz);
    if (l < 0.001) return { dx: 0, dz: 1, px: this.hit.x, pz: this.hit.z };
    return { dx: dx / l, dz: dz / l, px: this.hit.x, pz: this.hit.z };
  }

  takeCast(): number | null {
    return this.casts.shift() ?? null;
  }

  /** Most recently pressed ability slot that is still held, if any. */
  aimingSlot(): number | null {
    return this.held.length > 0 ? this.held[this.held.length - 1] : null;
  }

  /** Tab / Shift+Tab accumulator; positive cycles forward. */
  takeLockCycle(): number {
    const n = this.lockCycle;
    this.lockCycle = 0;
    return n;
  }

  /** True while either LMB or Space is held. */
  isAttacking(): boolean {
    return this.mouseAttack || this.keyAttack;
  }

  takeRespawn(): boolean {
    const r = this.respawn;
    this.respawn = false;
    return r;
  }

  /** V accumulator: true once per press, until consumed. */
  takeInteract(): boolean {
    const i = this.interact;
    this.interact = false;
    return i;
  }
}
