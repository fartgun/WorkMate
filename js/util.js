import { isNative, nativeShareFile } from './native.js';
// Small helpers shared across the app.

export const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const pad = (n) => String(n).padStart(2, '0');

/** Local date -> 'YYYY-MM-DD' */
export const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** 'YYYY-MM-DD' -> local Date at midnight */
export const parseKey = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export const todayKey = () => dateKey(new Date());

export const addDays = (d, n) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

export const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1);

export const startOfWeek = (d, weekStart = 1) => {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = (x.getDay() - weekStart + 7) % 7;
  return addDays(x, -diff);
};

/** 'HH:MM' + date key -> Date */
export const atTime = (key, hhmm) => {
  const d = parseKey(key);
  const [h, m] = (hhmm || '00:00').split(':').map(Number);
  d.setHours(h, m, 0, 0);
  return d;
};

export const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

export const fmtTime = (d) =>
  d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export const fmtDate = (d, opts = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  d.toLocaleDateString(undefined, opts);

export const fmtHours = (h) => {
  const mins = Math.round(h * 60);
  const hh = Math.floor(mins / 60);
  const mm = mins % 60;
  return mm ? `${hh}h ${pad(mm)}m` : `${hh}h`;
};

export const fmtDuration = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
};

export const num = (v, fallback = 0) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
};

export const round2 = (n) => Math.round(n * 100) / 100;

export const weekdayNames = (weekStart = 1, style = 'short') => {
  const base = new Date(2024, 0, 7); // a Sunday
  return Array.from({ length: 7 }, (_, i) =>
    addDays(base, (i + weekStart) % 7).toLocaleDateString(undefined, { weekday: style })
  );
};

export function download(filename, text, type = 'text/plain') {
  // The Android app can't download files: it opens Android's share menu instead (save or send it).
  if (isNative) return nativeShareFile(filename, text, type).catch((e) => alert(e.message || "Couldn't share the file"));
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export const COLORS = ['#e5484d', '#f76b15', '#f0b43c', '#46a758', '#12a594', '#0090ff', '#3e63dd', '#8e4ec6', '#d6409f', '#a18072', '#8d8d8d', '#5c5c5c'];
