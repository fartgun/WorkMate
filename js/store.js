// Persistent app state, kept on this device.
// The main copy lives in IndexedDB (database "workmate"), because that is the only storage the
// notification buttons (which run in sw.js while the app is closed) can read and write.
// A second copy is still written to localStorage, where all versions before December 2026 kept it,
// so nobody's shifts are lost while phones move over. On load, the two copies are compared.
// Safety nets:
//  - unreadable saved data is set aside (never silently overwritten)
//  - failed saves are reported instead of lost quietly
//  - other open copies of the app (e.g. a Chrome tab and the installed app) stay in sync
//  - daily safety copies are kept in IndexedDB (see snapshots below)

const KEY = 'workmate.v1';
const listeners = new Set();
const SCHEMA = 6;
let lastRaw = null; // what this copy last read from or wrote to storage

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
    holidayPay: [], // see js/holiday.js
    live: null, // { shiftId }
    lastImport: null, // what the last "Add shifts from a file" did, so it can be undone (see importer.js)
  };
}

export const problems = []; // messages for the UI to show once

// ---------- main database (IndexedDB) ----------
// sw.js opens the same database with the same layout; keep the two in step.
//  - "data":  one record, key "state": { raw, lsFailed } (raw is the same JSON as localStorage)
//  - "queue": notes left by notification buttons, applied by the app (see actions.js)
const MAIN_DB = 'workmate';
let mainDb = null;
function openMain() {
  mainDb ||= new Promise((resolve, reject) => {
    const req = indexedDB.open(MAIN_DB, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('data')) d.createObjectStore('data');
      if (!d.objectStoreNames.contains('queue')) d.createObjectStore('queue', { autoIncrement: true });
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => { req.result.close(); mainDb = null; };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Database blocked'));
  }).catch((e) => { mainDb = null; throw e; });
  return mainDb;
}

function mainTx(store, mode, fn) {
  return openMain().then((d) => new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Aborted'));
  }));
}

// Gives up after a short wait, so a stuck database can't leave the app on a blank screen.
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

async function readMain() {
  try {
    return (await withTimeout(mainTx('data', 'readonly', (s) => s.get('state')), 2500)) || null;
  } catch (e) {
    console.warn('Main database unavailable', e);
    return null;
  }
}

let writing = Promise.resolve();
function writeMain(raw, lsFailed) {
  // Writes are chained so they land in the order they were made.
  writing = writing.then(() => mainTx('data', 'readwrite', (s) => s.put({ raw, lsFailed, at: new Date().toISOString() }, 'state'))).catch((e) => {
    console.warn('Saving to the main database failed', e);
    if (lsFailed) window.dispatchEvent(new CustomEvent('workmate:save-error', { detail: e }));
  });
  return writing;
}

// Takes all the notes left by notification buttons, and removes them in the same step, so two
// open copies of the app can never both apply the same drop.
export async function takeQueued() {
  try {
    const d = await openMain();
    return await new Promise((resolve, reject) => {
      const t = d.transaction('queue', 'readwrite');
      const q = t.objectStore('queue');
      const req = q.getAll();
      req.onsuccess = () => { if (req.result.length) q.clear(); };
      t.oncomplete = () => resolve(req.result || []);
      t.onerror = () => reject(t.error);
    });
  } catch (e) {
    console.warn('Reading notification actions failed', e);
    return [];
  }
}

const parse = (raw) => migrate(JSON.parse(raw));

async function load() {
  let raw = null;
  let local = null;
  let localBad = false;
  try {
    raw = localStorage.getItem(KEY);
    if (raw) local = parse(raw);
  } catch (e) {
    console.error('Failed to load data', e);
    if (raw) {
      localBad = true;
      try { localStorage.setItem(`${KEY}.unreadable.${Date.now()}`, raw); } catch {}
    }
  }

  const rec = await readMain();
  let main = null;
  try { if (rec?.raw) main = parse(rec.raw); } catch (e) { console.error('Main copy unreadable', e); }

  // Which copy is newest? Every save writes localStorage first (instantly) and then the database,
  // so localStorage is the newest unless it is missing, unreadable, or its last save failed
  // (rec.lsFailed, e.g. the phone was out of space).
  let pick = local;
  let pickRaw = raw;
  if (main && (!local || (rec.lsFailed && rec.raw !== raw))) {
    pick = main;
    pickRaw = rec.raw;
  }
  if (localBad) {
    problems.push(main
      ? "Part of your saved data couldn't be read, so it was set aside. Your second copy was fine and has been loaded. Check your latest shifts look right."
      : "Your saved data couldn't be read, so it was set aside. Restore a safety copy or backup in You → Your data.");
  }
  lastRaw = raw;
  if (!pick) return defaults();
  // First run after the update (or a copy that fell behind): bring both copies in line.
  if (pickRaw !== raw) {
    try { localStorage.setItem(KEY, pickRaw); lastRaw = pickRaw; } catch {}
  }
  if (rec?.raw !== pickRaw) writeMain(pickRaw, false);
  return pick;
}

// Jobs saved before work profiles existed have no profile. Back then the app was built for Domino's,
// so a delivery job keeps its Domino's extras (far drops, rota links) and anything else is a regular job.
// Holiday pay for each day off (late December 2026): older data has none set, so no pay appears by itself.
function migrateJob(j) {
  if (!j || typeof j !== 'object') return j;
  const out = 'profile' in j ? { ...j } : { ...j, profile: j.delivery ? 'dominos' : '' };
  if (out.holiday) out.holiday = { ...out.holiday, dayPay: Array.isArray(out.holiday.dayPay) ? out.holiday.dayPay.filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p?.from)) : [] };
  return out;
}

// The Domino's rota types used to show a house for Close and a car for Rush. Swap those old
// defaults for the clearer padlock and lightning bolt; an icon the driver picked themselves stays.
const OLD_ROTA_ICONS = { close: ['home', 'lock'], r: ['car', 'zap'] };
function migrateTemplate(t) {
  const swap = t && OLD_ROTA_ICONS[t.rotaCode];
  return swap && t.icon === swap[0] ? { ...t, icon: swap[1] } : t;
}

// Holiday tracking (December 2026): an unpaid shift type called Annual leave or Holiday counts
// towards the allowance, and so do the days already on the calendar with it.
const HOLIDAY_NAME = /^\s*(annual leave|holidays?|leave)\s*$/i;
const migrateHolidayType = (t) => (t && !('holiday' in t) ? { ...t, holiday: !!t.off && HOLIDAY_NAME.test(t.name || '') } : t);
function migrateShift(s, templates, version) {
  const out = { ...s };
  if (s.off && !('holiday' in s) && templates.some((t) => t?.id === s.templateId && t.holiday)) out.holiday = true;
  // All-day paid shifts used to count as 24 hours. Mark the old ones, so the app can say whose totals moved.
  if (!(version >= 3) && s.allDay && !s.off && s.paidHours === undefined) out.was24 = true;
  return out;
}

// Backups made before December 2026 don't say whether a Google Drive backup is due (`due`: when it
// became due, or null) or whether Google needs a tap first.
function migrateDrive(settings) {
  const v = settings.drive;
  if (!v || typeof v !== 'object') return settings;
  return { ...settings, drive: { ...v, due: typeof v.due === 'string' ? v.due : null, needsTap: v.needsTap === true } };
}

// The mileage estimate used to ask for a tax rate. It now works the rate out from pay, and only needs to
// know whether Scottish rates apply. `taxYears` holds what the driver typed in for each tax year.
function migrateTax(settings) {
  const { taxRate, ...rest } = settings;
  const ok = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const years = Object.entries(ok(rest.taxYears) ? rest.taxYears : {}).filter(([y, v]) => /^\d{4}$/.test(y) && ok(v));
  const region = ['uk', 'scotland'].includes(rest.taxRegion) ? rest.taxRegion : [19, 21, 42].includes(Number(taxRate)) ? 'scotland' : 'uk';
  return { ...rest, taxRegion: region, taxYears: Object.fromEntries(years) };
}

// Undo for the last import only works if its note is whole; without one there's just nothing to undo.
const obj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const migrateImport = (v) => (obj(v) && obj(v.added) && obj(v.jobs) && obj(v.templates) && Array.isArray(v.changed) && v.changed.every((c) => obj(c?.before) && c.before.id) ? v : null);

export function migrate(data) {
  const d = defaults();
  const templates = Array.isArray(data?.templates) ? data.templates.map(migrateTemplate).map(migrateHolidayType) : [];
  const out = {
    ...d,
    ...data,
    version: SCHEMA,
    settings: migrateTax(migrateDrive({ ...d.settings, ...(data?.settings || {}) })),
    jobs: Array.isArray(data?.jobs) ? data.jobs.map(migrateJob) : [],
    templates,
    shifts: Array.isArray(data?.shifts) ? data.shifts.filter((s) => s && s.id && /^\d{4}-\d{2}-\d{2}$/.test(s.date)).map((s) => migrateShift(s, templates, data.version)) : [],
    holidayPay: Array.isArray(data?.holidayPay) ? data.holidayPay.filter((e) => e && e.id && /^\d{4}-\d{2}-\d{2}$/.test(e.date)) : [],
    lastImport: migrateImport(data?.lastImport),
    received: data?.received && typeof data.received === 'object' ? data.received : {},
  };
  // A live marker pointing at a shift that no longer exists would break the Today screen.
  if (out.live && !out.shifts.some((s) => s.id === out.live.shiftId)) out.live = null;
  return out;
}

export let state = await load();

// Tells the service worker that the data changed, once the database has it, so the
// "On shift" notification can be updated.
const savedHooks = new Set();
export const onSaved = (fn) => savedHooks.add(fn);

export function save() {
  const raw = JSON.stringify(state);
  let lsFailed = false;
  try {
    localStorage.setItem(KEY, raw);
    lastRaw = raw;
  } catch (e) {
    console.error('Save failed', e);
    lsFailed = true;
  }
  // If localStorage failed but the database worked, the data is still safe, so only warn
  // when both fail (writeMain does that).
  writeMain(raw, lsFailed).then(() => savedHooks.forEach((fn) => fn()));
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
    lastRaw = e.newValue;
    listeners.forEach((fn) => fn());
  } catch {}
});

// Phones freeze or suspend the app in the background (and browsers keep paused pages in the
// back/forward cache). A paused copy misses the 'storage' events above, so when it comes back it
// could still hold old data, e.g. no live shift, and its next save would wipe the shift that another
// copy started. So whenever the app comes back to the front, take what is saved before doing anything.
export function resync() {
  let raw;
  try { raw = localStorage.getItem(KEY); } catch { return false; }
  if (!raw || raw === lastRaw) return false;
  try {
    state = migrate(JSON.parse(raw));
    lastRaw = raw;
  } catch {
    return false;
  }
  listeners.forEach((fn) => fn());
  return true;
}
window.addEventListener('pageshow', (e) => { if (e.persisted) resync(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) resync(); });
window.addEventListener('focus', () => resync());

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
