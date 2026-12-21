// Shift-type icons. Drawn on a 24×24 grid, stroked, so they sit nicely at small sizes.
export const SHIFT_ICONS = {
  none: '',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  sunrise: '<path d="M4 18h16M7 18a5 5 0 0 1 10 0M12 6v4M5 11l1.5 1.5M19 11l-1.5 1.5M9 7l3-3 3 3"/>',
  moon: '<path d="M19 14.5A7.5 7.5 0 1 1 9.5 5a6 6 0 0 0 9.5 9.5z"/>',
  coffee: '<path d="M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3.5v2.5M11.5 3.5v2.5"/>',
  pizza: '<path d="M12 21L3.5 6.5a17 17 0 0 1 17 0z"/><path d="M5.3 9.5a14 14 0 0 1 13.4 0"/><circle cx="10.5" cy="12" r="1"/><circle cx="13.5" cy="15" r="1"/>',
  car: '<path d="M4 16v-3.5L6 7.5h12l2 5V16M4 16h16M4 16v2.5M20 16v2.5M4.5 12.5h15"/><circle cx="8" cy="14.2" r=".6"/><circle cx="16" cy="14.2" r=".6"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5M12 14.5v2"/>',
  zap: '<path d="M13 3L5 13.5h6L10 21l8-10.5h-6z"/>',
  home: '<path d="M4 10.5L12 4l8 6.5V20h-5v-6H9v6H4z"/>',
  suitcase: '<rect x="3.5" y="7.5" width="17" height="12" rx="2"/><path d="M9 7.5V5h6v2.5M8 7.5v12M16 7.5v12"/>',
  palm: '<path d="M12 21c0-5 .5-9 2-12M14 9c-1-3-4-4.5-8-3.5M14 9c1-3 4-4 7-2.5M14 9c-3 0-5.5 2-6 5M14 9c3 0 5 2 5.5 5"/>',
  plus: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8.5v7M8.5 12h7"/>',
  book: '<path d="M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5zM12 6.5v13"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  pound: '<circle cx="12" cy="12" r="8.5"/><path d="M14.5 8.5a2.5 2.5 0 0 0-4.5 1.5v6.5M9 16.5h6M8.5 12.5h4.5"/>',
  phone: '<path d="M6.5 4h3l1.5 4-2 1.5a11 11 0 0 0 5.5 5.5l1.5-2 4 1.5v3a2 2 0 0 1-2 2A16 16 0 0 1 4.5 6a2 2 0 0 1 2-2z"/>',
  people: '<circle cx="9" cy="8.5" r="3"/><circle cx="16.5" cy="9.5" r="2.5"/><path d="M3.5 19c.5-3.5 2.8-5.5 5.5-5.5s5 2 5.5 5.5M15 13.6c2.7-.4 5 1.3 5.5 5.4"/>',
  star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>',
  wrench: '<path d="M14.5 4.5a4.5 4.5 0 0 0 5 6L11 19a2.1 2.1 0 0 1-3-3l8.5-8.5a4.5 4.5 0 0 1-2-3z"/>',
  dumbbell: '<path d="M7 8v8M17 8v8M4.5 10v4M19.5 10v4M7 12h10"/>',
};

export const iconSvg = (key, cls = 'si') =>
  SHIFT_ICONS[key] ? `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${SHIFT_ICONS[key]}</svg>` : '';

// A shift type with no icon picked shows the first letter of its name instead (e.g. "Training" → T).
export const typeLetter = (t) => ((t?.name || t?.short || '').match(/[\p{L}\p{N}]/u)?.[0] || '').toUpperCase();
export const typeIcon = (t, cls = 'si') => {
  if (SHIFT_ICONS[t?.icon]) return iconSvg(t.icon, cls);
  const l = typeLetter(t);
  return l ? `<b class="si-letter" aria-hidden="true">${l}</b>` : '';
};
