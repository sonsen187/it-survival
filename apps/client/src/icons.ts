/** Hand-authored 24×24 glyphs; stroke-based so they scale and recolor freely. */

export interface KitIconSet {
  emblem: string;
  basic: string;
  skills: [string, string, string, string];
}

const ICONS: Record<string, string> = {
  orb: '<circle cx="12" cy="12" r="3.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="7" opacity=".4"/>',
  fire_orb:
    '<circle cx="15" cy="9" r="3.6" fill="currentColor" stroke="none"/><path d="M11 12.4c-3 1.4-4.8 3.8-5.4 7 2.8-.2 5.2-1.4 7-3.3" opacity=".75"/><path d="M9.5 13.5c-1.2.9-2 2-2.4 3.4" opacity=".45"/>',
  fire_ring:
    '<ellipse cx="12" cy="14.5" rx="8" ry="3.6"/><path d="M8 10.5c-.8-1.6-.6-3.2.4-4.6.2 1.4 1 2.3 2 3 .9-1 1.2-2.2 1-3.6 1.7 1.3 2.4 3.1 1.8 4.8" opacity=".85"/>',
  flame_shield:
    '<path d="M12 3l6.5 2.5v5.7c0 4.2-2.8 7.2-6.5 9-3.7-1.8-6.5-4.8-6.5-9V5.5z"/><path d="M12 8.4c.7 1.3 1.9 2 1.9 3.6a1.9 1.9 0 1 1-3.8 0c0-1.6 1.2-2.3 1.9-3.6z" fill="currentColor" stroke="none"/>',
  meteor:
    '<circle cx="16" cy="8" r="3" fill="currentColor" stroke="none"/><path d="M12.5 11.5L5.5 18.5" opacity=".6"/><path d="M14 13l-4.5 4.5" opacity=".45"/><path d="M3.5 20.5l1.4-4.2M3.5 20.5l4.2-1.4" opacity=".8"/>',
  claws:
    '<path d="M4 18c1-5 3.5-9 7-12"/><path d="M7 20c1.2-4.8 3.6-8.5 7-11"/><path d="M11.5 20.5c1.4-4 4-7 7.5-9.5"/>',
  dash: '<path d="M3 12h8"/><path d="M4 6.5l6 5.5-6 5.5"/><path d="M11 6.5l6 5.5-6 5.5"/>',
  kunai:
    '<path d="M12 2.5l3.2 8.2-3.2 5.8-3.2-5.8z"/><path d="M8.5 10.5h7"/><circle cx="12" cy="19" r="2.2"/>',
  stealth:
    '<path d="M2.5 12S6 7.2 12 7.2s9.5 4.8 9.5 4.8-3.5 4.8-9.5 4.8S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.6"/><path d="M4 20L20 4"/>',
  execute:
    '<path d="M6.5 10.5a5.5 5.5 0 0 1 11 0v2.2c0 .8-.6 1.4-1.4 1.4H14v1.8h-4v-1.8H7.9c-.8 0-1.4-.6-1.4-1.4z"/><circle cx="9.7" cy="10.5" r="1.15" fill="currentColor" stroke="none"/><circle cx="14.3" cy="10.5" r="1.15" fill="currentColor" stroke="none"/><path d="M10.5 19.5h3"/>',
  mace: '<path d="M4.5 19.5L12 12"/><circle cx="15" cy="9" r="3" fill="currentColor" stroke="none"/><path d="M18 6l2-2M18.8 9.5l2.7.4M14.5 5.8l-.6-2.6"/>',
  shield:
    '<path d="M12 3l6.8 2.6v5.9c0 4.3-2.9 7.4-6.8 9.5-3.9-2.1-6.8-5.2-6.8-9.5V5.6z"/><path d="M12 8v7M8.8 11.2h6.4"/>',
  charge:
    '<path d="M3 8.5l5-4M3 14l5-4M3 19.5l5-4"/><path d="M15.5 4.5l1.6 3.4 3.4.5-2.5 2.4.6 3.4-3.1-1.7-3.1 1.7.6-3.4-2.5-2.4 3.4-.5z" fill="currentColor" stroke="none"/>',
  hook: '<path d="M17 3v7.5a5.5 5.5 0 0 1-11 0V9"/><path d="M6 9L4 5.5M6 9l3-1.5"/><circle cx="17" cy="3.5" r="1.6"/>',
  dome:
    '<path d="M4 18a8 8 0 0 1 16 0"/><path d="M2.5 18h19"/><path d="M12 18v-4.5"/><circle cx="12" cy="11.5" r="2"/>',
  flame:
    '<path d="M12 3c.6 3.4-3 4.9-3 8a3 3 0 0 0 6 0c0-1.2-.4-2-.4-2 2.4 1.4 3.4 3.4 3.4 5.4a5.9 5.9 0 1 1-11.8 0C6.6 9.3 11.5 7 12 3z"/>',
  mask:
    '<path d="M4 12c0-4.1 3.6-7 8-7s8 2.9 8 7-3.6 7-8 7-8-2.9-8-7z"/><path d="M8 10h3M13 10h3"/><path d="M9.5 14.5c.8.8 1.7 1.1 2.5 1.1s1.7-.3 2.5-1.1"/>',
  tower_shield:
    '<path d="M12 3l6.8 2.5v5.9c0 4.3-2.9 7.4-6.8 9.5-3.9-2.1-6.8-5.2-6.8-9.5V5.5z"/><path d="M8 9v4.5h2V9M14 9v4.5h2V9M10 13.5v3h4v-3"/>',
};

export const KIT_ICONS: Record<string, KitIconSet> = {
  hoa_linh: {
    emblem: 'flame',
    basic: 'orb',
    skills: ['fire_orb', 'fire_ring', 'flame_shield', 'meteor'],
  },
  hac_anh: {
    emblem: 'mask',
    basic: 'claws',
    skills: ['dash', 'kunai', 'stealth', 'execute'],
  },
  thiet_bich: {
    emblem: 'tower_shield',
    basic: 'mace',
    skills: ['shield', 'charge', 'hook', 'dome'],
  },
};

export const KIT_ACCENT: Record<string, string> = {
  hoa_linh: '#ff7a3d',
  hac_anh: '#b07cff',
  thiet_bich: '#ffd27a',
};

export function icon(name: string): string {
  return (
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" ' +
    `stroke-linecap="round" stroke-linejoin="round">${ICONS[name] ?? ICONS.orb}</svg>`
  );
}
