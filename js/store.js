// Persistent app state, kept in localStorage on this device.

const KEY = 'workmate.v1';
const listeners = new Set();

function guessLocale() {
  const lang = (navigator.language || 'en-US').toUpperCase();
  const region = lang.split('-')[1] || 'US';
  const currency = { GB: 'GBP', AU: 'AUD', NZ: 'NZD', CA: 'CAD', IE: 'EUR', DE: 'EUR', FR: 'EUR', NL: 'EUR', ES: 'EUR', IT: 'EUR', IN: 'INR', ZA: 'ZAR' }[region] || 'USD';
  const distanceUnit = ['US', 'GB'].includes(region) ? 'mi' : 'km';
  return { currency, distanceUnit };
}

export function defaults() {
  return {
    version: 1,
    settings: { ...guessLocale(), weekStart: 1 },
    jobs: [],
    templates: [],
    shifts: [],
    live: null, // { shiftId }
  };
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaults();
    return migrate(JSON.parse(raw));
  } catch (e) {
    console.error('Failed to load data', e);
    return defaults();
  }
}

export function migrate(data) {
  const d = defaults();
  return {
    ...d,
    ...data,
    settings: { ...d.settings, ...(data.settings || {}) },
    jobs: data.jobs || [],
    templates: data.templates || [],
    shifts: data.shifts || [],
  };
}

export let state = load();

export function save() {
  localStorage.setItem(KEY, JSON.stringify(state));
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

export const jobById = (id) => state.jobs.find((j) => j.id === id);
export const templateById = (id) => state.templates.find((t) => t.id === id);
export const shiftById = (id) => state.shifts.find((s) => s.id === id);

// Ask the browser not to evict our data under storage pressure.
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
