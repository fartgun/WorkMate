// Persistent app state, kept in localStorage on this device.
// Safety nets:
//  - unreadable saved data is set aside (never silently overwritten)
//  - failed saves are reported instead of lost quietly
//  - other open copies of the app (e.g. a Chrome tab and the installed app) stay in sync
//  - daily safety copies are kept in IndexedDB (see snapshots below)

const KEY = 'workmate.v1';
const listeners = new Set();
const SCHEMA = 2;

function guessLocale() {
  const lang = (navigator.language || 'en-US').toUpperCase();
  const region = lang.split('-')[1] || 'US';
  const currency = { GB: 'GBP', AU: 'AUD', NZ: 'NZD', CA: 'CAD', IE: 'EUR', DE: 'EUR', FR: 'EUR', NL: 'EUR', ES: 'EUR', IT: 'EUR', IN: 'INR', ZA: 'ZAR' }[region] || 'USD';
  const distanceUnit = ['US', 'GB'].includes(region) ? 'mi' : 'km';
  return { currency, distanceUnit };
}

export function defaults() {
  return {
    version: SCHEMA,
    settings: { ...guessLocale(), weekStart: 1 },
    jobs: [],
    templates: [],
    shifts: [],
    received: {},
    live: null, // { shiftId }
  };
}

export const problems = []; // messages for the UI to show once

function load() {
  let raw = null;
  try {
    raw = localStorage.getItem(KEY);
    if (!raw) return defaults();
    return migrate(JSON.parse(raw));
  } catch (e) {
    console.error('Failed to load data', e);
    if (raw) {
      try { localStorage.setItem(`${KEY}.unreadable.${Date.now()}`, raw); } catch {}
      problems.push("Your saved data couldn't be read, so it was set aside. Restore a safety copy or backup in You → Your data.");
    }
    return defaults();
  }
}

// Jobs saved before work profiles existed have no profile. Back then the app was built for Domino's,
// so a delivery job keeps its Domino's extras (far drops, rota links) and anything else is a regular job.
function migrateJob(j) {
  if (!j || typeof j !== 'object' || 'profile' in j) return j;
  return { ...j, profile: j.delivery ? 'dominos' : '' };
}

export function migrate(data) {
  const d = defaults();
  const out = {
    ...d,
    ...data,
    version: SCHEMA,
    settings: { ...d.settings, ...(data?.settings || {}) },
    jobs: Array.isArray(data?.jobs) ? data.jobs.map(migrateJob) : [],
    templates: Array.isArray(data?.templates) ? data.templates : [],
    shifts: Array.isArray(data?.shifts) ? data.shifts.filter((s) => s && s.id && /^\d{4}-\d{2}-\d{2}$/.test(s.date)) : [],
    received: data?.received && typeof data.received === 'object' ? data.received : {},
  };
  // A live marker pointing at a shift that no longer exists would break the Today screen.
  if (out.live && !out.shifts.some((s) => s.id === out.live.shiftId)) out.live = null;
  return out;
}

export let state = load();

export function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch (e) {
    console.error('Save failed', e);
    window.dispatchEvent(new CustomEvent('workmate:save-error', { detail: e }));
  }
  listeners.forEach((fn) => fn());
}

export function update(fn) {
  fn(state);
  save();
}

export function replaceAll(data) {
  state = migrate(data);
  save();
}

export function onChange(fn) {
  listeners.add(fn);
}

// Another copy of the app saved: take its data so we don't overwrite it later.
window.addEventListener('storage', (e) => {
  if (e.key !== KEY || !e.newValue) return;
  try {
    state = migrate(JSON.parse(e.newValue));
    listeners.forEach((fn) => fn());
  } catch {}
});

export const jobById = (id) => state.jobs.find((j) => j.id === id);
export const templateById = (id) => state.templates.find((t) => t.id === id);
export const shiftById = (id) => state.shifts.find((s) => s.id === id);

// ---------- storage protection ----------
export async function requestPersist() {
  try {
    if (await navigator.storage?.persisted?.()) return true;
    return (await navigator.storage?.persist?.()) || false;
  } catch {
    return false;
  }
}
requestPersist();

// ---------- safety copies (IndexedDB) ----------
// One copy per day, the last 14 days. Guards against mistakes and bugs, e.g. deleting the wrong thing.
const DB = 'workmate-safety';
const STORE = 'snapshots';
const KEEP = 14;

function db() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'day' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const tx = async (mode, fn) => {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(out?.result ?? out);
    t.onerror = () => reject(t.error);
  });
};

export async function listSnapshots() {
  try {
    const all = await tx('readonly', (s) => s.getAll());
    return (all || []).sort((a, b) => b.day.localeCompare(a.day));
  } catch {
    return [];
  }
}

export async function snapshot(label = 'Daily', force = false) {
  try {
    if (!state.shifts.length && !state.jobs.length) return;
    const d = new Date();
    const day = force ? d.toISOString() : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const existing = await listSnapshots();
    if (!force && existing.some((x) => x.day === day)) return;
    await tx('readwrite', (s) => s.put({ day, label, at: d.toISOString(), shifts: state.shifts.length, data: JSON.stringify(state) }));
    const extra = (await listSnapshots()).slice(KEEP);
    if (extra.length) await tx('readwrite', (s) => extra.forEach((x) => s.delete(x.day)));
  } catch (e) {
    console.warn('Snapshot failed', e);
  }
}

export async function restoreSnapshot(day) {
  const snap = (await listSnapshots()).find((x) => x.day === day);
  if (!snap) throw new Error('Safety copy not found');
  await snapshot('Before restoring', true);
  replaceAll(JSON.parse(snap.data));
}
