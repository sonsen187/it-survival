import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

export interface CharAsset {
  scene: THREE.Group;
  clips: THREE.AnimationClip[];
}

/** CC0: KayKit Character Pack — Adventurers (kaylousberg.com). */
const FILES: Record<string, string> = {
  mage: '/models/mage.glb',
  rogue: '/models/rogue.glb',
  knight: '/models/knight.glb',
};

export const KIT_MODEL: Record<string, string> = {
  hoa_linh: 'mage',
  hac_anh: 'rogue',
  thiet_bich: 'knight',
};

export class CharacterLibrary {
  private assets = new Map<string, CharAsset>();
  private loading = false;

  loadAll(): void {
    if (this.loading) return;
    this.loading = true;

    const loader = new GLTFLoader();
    for (const [name, url] of Object.entries(FILES)) {
      loader.load(
        url,
        (gltf) => {
          this.assets.set(name, { scene: gltf.scene, clips: gltf.animations });
        },
        undefined,
        (err) => console.warn('[char] load failed', name, err),
      );
    }
  }

  has(name: string): boolean {
    return this.assets.has(name);
  }

  clone(name: string): { scene: THREE.Group; clips: THREE.AnimationClip[] } | null {
    const a = this.assets.get(name);
    if (!a) return null;
    return { scene: cloneSkinned(a.scene) as THREE.Group, clips: a.clips };
  }
}
