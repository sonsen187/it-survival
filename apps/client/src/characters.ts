import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

export interface CharAsset {
  scene: THREE.Group;
  clips: THREE.AnimationClip[];
}

/**
 * One rigged wuxia character and one animation-only GLB on the same skeleton.
 * Every player uses the same skinned mesh; the 23 clips are shared by all
 * mixers, so only the model has to be cloned per character.
 */
const MODEL_NAME = 'wuxia_male';
const MODEL_URL = '/models/wuxia_male.glb';
const ANIM_URL = '/models/wuxia_anims.glb';

export const KIT_MODEL: Record<string, string> = {
  thai_hu_kiem_tong: MODEL_NAME,
  ham_son_chuy_mon: MODEL_NAME,
  xich_diem_long_bang: MODEL_NAME,
  tay_khong: MODEL_NAME,
};

export type WeaponKind = 'sword' | 'hammer' | 'gauntlets';

export const KIT_WEAPON: Record<string, WeaponKind> = {
  thai_hu_kiem_tong: 'sword',
  ham_son_chuy_mon: 'hammer',
  xich_diem_long_bang: 'gauntlets',
};

export class CharacterLibrary {
  private model: THREE.Group | null = null;
  private clips: THREE.AnimationClip[] = [];
  private clipsReady = false;
  private loading = false;

  loadAll(): void {
    if (this.loading) return;
    this.loading = true;

    const loader = new GLTFLoader();
    loader.load(
      MODEL_URL,
      (gltf) => {
        this.model = gltf.scene;
      },
      undefined,
      (err) => console.warn('[char] failed to load', MODEL_URL, err),
    );
    loader.load(
      ANIM_URL,
      (gltf) => {
        if (gltf.animations.length === 0) {
          console.warn('[char] no animation clips in', ANIM_URL);
          return;
        }
        this.clips = gltf.animations;
        this.clipsReady = true;
      },
      undefined,
      (err) => console.warn('[char] failed to load', ANIM_URL, err),
    );
  }

  has(name: string): boolean {
    return name === MODEL_NAME && this.model !== null && this.clipsReady;
  }

  clone(name: string): CharAsset | null {
    if (!this.has(name) || !this.model) return null;
    return { scene: cloneSkinned(this.model) as THREE.Group, clips: this.clips };
  }
}
