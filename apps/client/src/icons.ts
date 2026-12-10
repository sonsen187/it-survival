import { KITS } from '@is/sim';

/**
 * Framed 128×128 badges. Every kit icon carries its kit gradient, so the
 * skillbar, lobby and mobile buttons share one artwork source.
 */

export interface KitIconSet {
  emblem: string;
  basic: string;
  skills: [string, string, string, string];
}

const GLYPHS: Record<string, string> = {
  sword_emblem:
    '<path d="M44 96V40"/><path d="M36 52l8-16 8 16"/><path d="M32 84h24"/>' +
    '<path d="M44 84v12"/><circle cx="44" cy="102" r="4"/>' +
    '<path d="M84 96V40"/><path d="M76 52l8-16 8 16"/><path d="M72 84h24"/>' +
    '<path d="M84 84v12"/><circle cx="84" cy="102" r="4"/>',
  hammer_emblem:
    '<path d="M78 24l26 26-16 16-26-26z"/><path d="M70 32l26 26"/>' +
    '<path d="M74 56L38 92"/><circle cx="32" cy="98" r="6"/>',
  fire_emblem:
    '<path d="M64 22c7 16-12 23-12 42a12 12 0 0024 0c0-7-4-11-4-11 9 6 14 15 14 26 0 16-13 29-27 29S32 95 32 79c0-24 25-33 32-57z"/>' +
    '<path d="M64 58c3 8-6 11-6 19a6 6 0 0012 0c0-5-3-7-3-7 4 3 6 7 6 12a9 9 0 01-18 0c0-10 6-17 9-24z"/>',
  sword_basic:
    '<path d="M30 64h48"/><path d="M66 50l22 14-22 14"/><path d="M42 52v24"/>' +
    '<path d="M30 64h-12"/><path d="M20 46h22"/><path d="M16 82h26"/>',
  sword_flying_blade:
    '<path d="M64 40v52"/><path d="M56 82l8 10 8-10"/><path d="M46 48h36"/>' +
    '<path d="M64 40V28"/><circle cx="64" cy="24" r="6"/>' +
    '<path d="M38 100c8 8 44 8 52 0"/><path d="M46 88c-8 6-10 10-10 14"/>' +
    '<path d="M82 88c8 6 10 10 10 14"/><path d="M44 26l-10-8"/><path d="M84 26l10-8"/>',
  sword_twin_burst:
    '<path d="M28 64l20-20 20 20-20 20z"/><path d="M60 64l20-20 20 20-20 20z"/>' +
    '<path d="M64 24v14"/><path d="M64 90v14"/><path d="M22 40l10 10"/>' +
    '<path d="M106 40l-10 10"/><path d="M22 88l10-10"/><path d="M106 88l-10-10"/>',
  sword_shield:
    '<path d="M64 24l28 10v22c0 18-12 31-28 40-16-9-28-22-28-40V34z"/>' +
    '<path d="M64 42v32"/><path d="M52 54h24"/><path d="M64 74v10"/>',
  sword_dash_pierce:
    '<path d="M22 64h68"/><path d="M78 48l18 16-18 16"/><path d="M50 50v28"/>' +
    '<path d="M22 64h-8"/><path d="M16 40h28"/><path d="M12 88h34"/>',
  hammer_basic:
    '<path d="M70 30l32 22-14 20-32-22z"/><path d="M68 62L38 94"/>' +
    '<circle cx="32" cy="100" r="6"/><path d="M22 86c10 16 44 22 68 6"/>' +
    '<path d="M18 58c-2 18 4 30 16 38"/>',
  hammer_leap:
    '<rect x="40" y="20" width="48" height="26" rx="6"/><path d="M64 46v42"/>' +
    '<path d="M34 94c10 12 50 12 60 0"/><path d="M88 64l-14 20h10l-8 16 20-24h-10z"/>',
  hammer_whirl:
    '<path d="M28 64a36 36 0 0136-36"/><path d="M50 20l14 8-14 8"/>' +
    '<path d="M100 64a36 36 0 01-36 36"/><path d="M78 108l-14-8 14-8"/>' +
    '<rect x="46" y="48" width="36" height="22" rx="6"/><path d="M64 70v18"/>',
  hammer_guard:
    '<path d="M64 24c-14 0-22 10-22 26v20l-8 10h60l-8-10V50c0-16-8-26-22-26z"/>' +
    '<path d="M64 80v10"/><circle cx="64" cy="98" r="7"/>' +
    '<path d="M42 20l-4-10"/><path d="M86 20l4-10"/><path d="M24 44h-10"/><path d="M104 44h10"/>',
  hammer_roar:
    '<path d="M52 44h24l-8 20 8 20H52l8-20z"/>' +
    '<path d="M36 34c-12 14-12 46 0 60"/><path d="M24 26c-16 20-16 60 0 76"/>' +
    '<path d="M92 34c12 14 12 46 0 60"/><path d="M104 26c16 20 16 60 0 76"/>',
  fire_basic:
    '<path d="M64 22c8 16-10 22-10 40a10 10 0 0020 0c0-6-3-10-3-10 8 6 12 14 12 24 0 15-12 26-25 26S33 91 33 76c0-22 23-31 31-54z"/>' +
    '<path d="M22 46h14"/><path d="M16 64h18"/><path d="M22 82h14"/>',
  fire_dragon_fan:
    '<path d="M26 68c10-18 34-22 46-10l16-6-2 14 10 6-12 6c-6 12-24 16-36 8H26z"/>' +
    '<path d="M42 44l-4-14 12 8"/><circle cx="44" cy="62" r="3"/>' +
    '<path d="M88 52c10-8 18-8 24-4"/><path d="M90 64c10-2 18 0 24 6"/>' +
    '<path d="M88 76c8 2 14 8 18 14"/>',
  fire_bind:
    '<path d="M30 98c0-14 14-18 28-18s30-4 30-18-12-20-24-18"/>' +
    '<circle cx="60" cy="42" r="8"/><path d="M52 42l-10-4"/><path d="M52 46l-10 4"/>' +
    '<path d="M94 78c4 8-5 11-5 17a6 6 0 0012 0c0-6-7-9-7-17z"/>',
  fire_drunken_step:
    '<path d="M58 32h12v8c10 4 16 13 16 24 0 14-10 24-22 24S42 78 42 64c0-11 6-20 16-24z"/>' +
    '<path d="M54 24h20"/><path d="M92 38c8-6 14-6 20-2"/><path d="M94 54h18"/>' +
    '<path d="M90 70c8 4 12 10 14 18"/>',
  fire_field:
    '<path d="M24 90c0-12 18-20 40-20s40 8 40 20-18 20-40 20-40-8-40-20z"/>' +
    '<path d="M36 78c0-10 8-14 8-24 4 8 12 10 12 22"/>' +
    '<path d="M58 72c0-12 10-16 10-28 5 10 14 13 14 26"/>' +
    '<path d="M84 78c0-10 6-14 6-22 4 7 10 9 10 20"/>' +
    '<circle cx="44" cy="36" r="6"/><path d="M52 44l8 6"/>' +
    '<circle cx="84" cy="30" r="5"/><path d="M78 40l-6 6"/>',
  unarmed_basic:
    '<path d="M40 48h48a10 10 0 0110 10v20a14 14 0 01-14 14H44a14 14 0 01-14-14V58a10 10 0 0110-10z"/>' +
    '<path d="M44 48v-8a6 6 0 0112 0v8"/><path d="M58 48V36a6 6 0 0112 0v12"/>' +
    '<path d="M72 48v-8a6 6 0 0112 0v8"/><path d="M34 68h52"/>' +
    '<path d="M64 92v8"/><path d="M48 100h32"/><path d="M20 44l10 6"/><path d="M18 70h12"/>',
  unarmed_emblem:
    '<path d="M36 60h36a10 10 0 0110 10v12a14 14 0 01-14 14H40a14 14 0 01-14-14V70a10 10 0 0110-10z"/>' +
    '<path d="M38 60v-8a6 6 0 0112 0v8"/><path d="M54 60V50a6 6 0 0112 0v10"/>' +
    '<path d="M70 60v-6a6 6 0 0112 0v6"/>' +
    '<path d="M86 46l18-10"/><path d="M88 64h20"/><path d="M86 82l18 10"/>',
};

const META: Record<string, { c1: string; c2: string }> = {};
for (const kit of Object.values(KITS)) {
  META[kit.emblem] = { c1: kit.color, c2: kit.color2 };
  META[kit.basic.icon] = { c1: kit.color, c2: kit.color2 };
  for (const ability of kit.abilities) {
    META[ability.icon] = { c1: kit.color, c2: kit.color2 };
  }
}

export const KIT_ICONS: Record<string, KitIconSet> = {};
export const KIT_ACCENT: Record<string, string> = {};
for (const [id, kit] of Object.entries(KITS)) {
  KIT_ICONS[id] = {
    emblem: kit.emblem,
    basic: kit.basic.icon,
    // Weapon-only kits have no skills; the basic glyph keeps the mobile layout valid.
    skills: [0, 1, 2, 3].map((i) => kit.abilities[i]?.icon ?? kit.basic.icon) as [
      string,
      string,
      string,
      string,
    ],
  };
  KIT_ACCENT[id] = kit.color;
}

export function icon(name: string): string {
  const glyph = GLYPHS[name];
  const meta = META[name];
  if (!glyph || !meta) return '';
  const gid = `ic-${name}`;
  const hid = `icg-${name}`;
  return (
    '<svg viewBox="0 0 128 128" aria-hidden="true">' +
    `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="${meta.c1}"/><stop offset="1" stop-color="${meta.c2}"/>` +
    `</linearGradient><radialGradient id="${hid}" cx="50%" cy="30%" r="75%">` +
    '<stop offset="0" stop-color="#ffffff" stop-opacity=".3"/>' +
    '<stop offset="1" stop-color="#ffffff" stop-opacity="0"/>' +
    `</radialGradient></defs>` +
    `<rect x="4" y="4" width="120" height="120" rx="16" fill="url(#${gid})"/>` +
    `<rect x="4" y="4" width="120" height="120" rx="16" fill="url(#${hid})"/>` +
    '<rect x="4" y="4" width="120" height="120" rx="16" fill="none" ' +
    'stroke="#050c14" stroke-opacity=".45" stroke-width="3"/>' +
    `<g fill="none" stroke="#08111c" stroke-opacity=".5" stroke-width="13" ` +
    `stroke-linecap="round" stroke-linejoin="round">${glyph}</g>` +
    `<g fill="none" stroke="#f7fbff" stroke-width="7.5" ` +
    `stroke-linecap="round" stroke-linejoin="round">${glyph}</g>` +
    '</svg>'
  );
}
