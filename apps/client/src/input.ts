import * as THREE from 'three';

const GROUND = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const SLOTS: Record<string, number> = {
  Digit1: 0,
  Digit2: 1,
  Digit3: 2,
  Digit4: 3,
  Numpad1: 0,
  Numpad2: 1,
  Numpad3: 2,
  Numpad4: 3,
};

export interface Aim {
  dx: number;
  dz: number;
  px: number;
  pz: number;
}

/** A released skill press; `drag` is true when the pointer travelled past the tap slop. */
export interface CastRelease {
  slot: number;
  drag: boolean;
}

interface Press {
  x: number;
  y: number;
  pointerId: number | null;
  drag: boolean;
}

function isFormTarget(target: EventTarget | null): boolean {
  const tag = (target as HTMLElement | null)?.tagName;
  return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
}

export class Input {
  private keys = new Set<string>();
  private pointer = new THREE.Vector2(0, 0);
  private ray = new THREE.Raycaster();
  private hit = new THREE.Vector3();
  private casts: CastRelease[] = [];
  /** Ability slots currently held, oldest press first. */
  private held: number[] = [];
  /** Pointer state per held slot, used to tell a tap from an aim drag. */
  private presses = new Map<number, Press>();
  private screenX = innerWidth / 2;
  private screenY = innerHeight / 2;
  private respawn = false;
  /** Basic attack sources are tracked separately so releasing one never cancels the other. */
  private mouseAttack = false;
  private keyAttack = false;
  private touchAttack = false;
  private interact = false;
  private lockCycle = 0;
  /** Press starts a short intent window so a queued attack fires the moment the cycle allows. */
  private attackPressedAt = -1e9;

  constructor(private canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      if (isFormTarget(e.target) && e.code !== 'Escape') return;
      this.keys.add(e.code);
      if (SLOTS[e.code] !== undefined && !e.repeat) this.pressSlot(SLOTS[e.code], null);
      if (e.code === 'Enter') this.respawn = true;
      if (e.code === 'Space') {
        e.preventDefault();
        this.keyAttack = true;
        this.attackPressedAt = performance.now();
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
      this.releaseSlot(slot);
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.held.length = 0;
      this.presses.clear();
      this.casts.length = 0;
      this.mouseAttack = false;
      this.keyAttack = false;
      this.touchAttack = false;
      this.interact = false;
      this.attackPressedAt = -1e9;
    });

    canvas.addEventListener('pointerdown', (e) => {
      this.setPointer(e);
      if (e.pointerType === 'mouse') {
        if (e.button === 0) {
          this.mouseAttack = true;
          this.attackPressedAt = performance.now();
        }
      }
    });
    window.addEventListener('pointerup', (e) => {
      if (e.button === 0) this.mouseAttack = false;
    });
    // Window-wide so a captured mobile skill button keeps steering the preview.
    window.addEventListener('pointermove', (e) => {
      this.screenX = e.clientX;
      this.screenY = e.clientY;
      if (e.pointerType === 'mouse' || this.presses.size > 0) this.setPointer(e);
      for (const press of this.presses.values()) {
        if (press.pointerId === null) {
          if (e.pointerType !== 'mouse') continue;
        } else if (press.pointerId !== e.pointerId) {
          continue;
        }
        if (!press.drag && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 12) {
          press.drag = true;
        }
      }
    });
    canvas.addEventListener('pointercancel', () => {
      this.mouseAttack = false;
    });

    this.bindMobile();
  }

  private setPointer(e: PointerEvent): void {
    const r = this.canvas.getBoundingClientRect();
    this.screenX = e.clientX;
    this.screenY = e.clientY;
    this.pointer.set(
      ((e.clientX - r.left) / r.width) * 2 - 1,
      -((e.clientY - r.top) / r.height) * 2 + 1,
    );
  }

  private pressSlot(slot: number, pointerId: number | null): void {
    const i = this.held.indexOf(slot);
    if (i >= 0) this.held.splice(i, 1);
    this.held.push(slot);
    this.presses.set(slot, {
      x: this.screenX,
      y: this.screenY,
      pointerId,
      drag: false,
    });
  }

  private releaseSlot(slot: number): void {
    const i = this.held.indexOf(slot);
    if (i < 0) return;
    this.held.splice(i, 1);
    const press = this.presses.get(slot);
    this.presses.delete(slot);
    const drag =
      !!press &&
      (press.drag || Math.hypot(this.screenX - press.x, this.screenY - press.y) > 12);
    this.casts.push({ slot, drag });
  }

  /** Touch skill buttons: hold for the aim preview, release to cast. */
  private bindMobile(): void {
    for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-mslot]')) {
      const slot = Number(btn.dataset.mslot);
      if (!Number.isFinite(slot)) continue;
      let active: number | null = null;

      const down = (e: PointerEvent) => {
        e.preventDefault();
        active = e.pointerId;
        btn.setPointerCapture(e.pointerId);
        this.screenX = e.clientX;
        this.screenY = e.clientY;
        this.pressSlot(slot, e.pointerId);
      };
      const up = (e: PointerEvent) => {
        if (active !== e.pointerId) return;
        active = null;
        this.releaseSlot(slot);
      };
      const cancel = () => {
        if (active === null) return;
        active = null;
        const i = this.held.indexOf(slot);
        if (i >= 0) this.held.splice(i, 1);
        this.presses.delete(slot);
      };

      btn.addEventListener('pointerdown', down);
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', cancel);
      btn.addEventListener('lostpointercapture', cancel);
    }

    const basic = document.getElementById('mBasic');
    if (!basic) return;
    let active: number | null = null;
    basic.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      active = e.pointerId;
      basic.setPointerCapture(e.pointerId);
      this.touchAttack = true;
      this.attackPressedAt = performance.now();
    });
    const stop = (e: PointerEvent) => {
      if (active !== e.pointerId) return;
      active = null;
      this.touchAttack = false;
    };
    basic.addEventListener('pointerup', stop);
    basic.addEventListener('pointercancel', stop);
    basic.addEventListener('lostpointercapture', () => {
      active = null;
      this.touchAttack = false;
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

  takeCast(): CastRelease | null {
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

  /** True while LMB, Space or the mobile basic button is held. */
  isAttacking(): boolean {
    return this.mouseAttack || this.keyAttack || this.touchAttack;
  }

  /** Held attack or a press within the last 250ms (queued until the weapon cycle opens). */
  attackIntent(now = performance.now()): boolean {
    return this.isAttacking() || now - this.attackPressedAt < 250;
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
