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
  private respawn = false;
  private attacking = false;
  private lockCycle = 0;

  constructor(private canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (SLOTS[e.code] !== undefined) this.casts.push(SLOTS[e.code]);
      if (e.code === 'Enter') this.respawn = true;
      if (e.code === 'Space') e.preventDefault();
      if (e.code === 'Tab') {
        e.preventDefault();
        if (!e.repeat) this.lockCycle += e.shiftKey ? -1 : 1;
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.attacking = false;
    });

    canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 0) this.attacking = true;
    });
    window.addEventListener('pointerup', () => {
      this.attacking = false;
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

  /** Tab / Shift+Tab accumulator; positive cycles forward. */
  takeLockCycle(): number {
    const n = this.lockCycle;
    this.lockCycle = 0;
    return n;
  }

  isAttacking(): boolean {
    return this.attacking;
  }

  takeRespawn(): boolean {
    const r = this.respawn;
    this.respawn = false;
    return r;
  }
}
