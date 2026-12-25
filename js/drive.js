// Automatic backups to the person's own Google Drive.
// There's no WorkMate server: the phone talks to Google directly, and the copy lands in the
// person's own Drive. WorkMate only asks for Google's "drive.file" permission, which lets it see
// the files it made itself (the "WorkMate backups" folder) and nothing else in their Drive.
import { GOOGLE_CLIENT_ID } from './config.js';
import { isNative, nativeDriveToken, nativeDriveForget } from './native.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const TOKEN_KEY = 'workmate.driveToken'; // short-lived (1 hour) Google pass, kept off backups (web version only)
const FOLDER = 'WorkMate backups';
const KEEP = 30; // daily copies kept in Drive
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
// The web version's copies are workmate-backup-DATE.json and the Android app's are
// workmate-backup-app-DATE.json, so the two never overwrite each other. Either can restore both.
// "-kept-..." is a fuller copy that the app set aside instead of replacing (see uploadBackup).
const NAME = /^workmate-backup-(app-)?(\d{4}-\d{2}-\d{2})(-kept-\d+)?\.json$/;

/** Reads a backup's file name: { app, day, kept }, or null if it isn't one of WorkMate's. */
export function parseBackupName(name) {
  const m = NAME.exec(name || '');
  return m && { app: !!m[1], day: m[2], kept: !!m[3] };
}

/** Newest day first, then newest saved first within a day. */
export const sortBackups = (files) => files
  .filter((f) => parseBackupName(f.name))
  .sort((a, b) => parseBackupName(b.name).day.localeCompare(parseBackupName(a.name).day) || String(b.modifiedTime || '').localeCompare(String(a.modifiedTime || '')));

/** Copies to delete after saving `name`: the same version's (app or web) beyond the newest KEEP days. */
export function backupsToDelete(files, name, keep = KEEP) {
  const mine = parseBackupName(name);
  const same = files.filter((f) => f.name !== name && parseBackupName(f.name)?.app === mine.app);
  const days = [...new Set([mine.day, ...same.map((f) => parseBackupName(f.name).day)])].sort().reverse();
  const kept = new Set([mine.day, ...days.filter((d) => d !== mine.day).slice(0, keep - 1)]);
  return same.filter((f) => !kept.has(parseBackupName(f.name).day));
}

export const driveAvailable = () => !!GOOGLE_CLIENT_ID;

// The Android app's Google pass. Only ever held in memory: anything saved on the phone could end up
// in Android's own phone backup.
let appToken = null;

// Google's sign-in code. Loaded ahead of time where possible, because the sign-in window has to
// open straight from a tap, and phones block it if the tap had to wait for a download first.
let loading = null;
export function loadGoogle() {
  if (isNative) return Promise.resolve(); // the app uses Android's own Google sign-in
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  loading ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = resolve;
    s.onerror = () => {
      loading = null;
      s.remove();
      reject(new Error("Couldn't reach Google. Check your signal and try again."));
    };
    document.head.appendChild(s);
  });
  return loading;
}

function savedToken() {
  try {
    const t = JSON.parse(localStorage.getItem(TOKEN_KEY));
    if (t?.token && t.exp > Date.now() + 60e3) return t.token;
  } catch {}
  return null;
}

export function forgetToken() {
  if (isNative) {
    // Google's permission covers the web version too, so it isn't withdrawn here: that would stop
    // the web version's backups as well.
    if (appToken) nativeDriveForget(appToken).catch(() => {});
    appToken = null;
    return;
  }
  const t = savedToken();
  try { localStorage.removeItem(TOKEN_KEY); } catch {}
  if (t) window.google?.accounts?.oauth2?.revoke?.(t, () => {});
}

export class NeedsTap extends Error {
  constructor() { super('Tap to back up to Google Drive'); this.needsTap = true; }
}

// Android's Google sign-in. It gives a new pass without asking again once the person has said yes.
// Without `tap` nothing is shown. `choose` lets them pick which Google account.
async function getAppToken({ tap, choose }) {
  const r = await nativeDriveToken({ tap, choose });
  if (r?.cancelled) throw Object.assign(new Error('Google sign-in was closed.'), { cancelled: true });
  if (r?.refused) throw new Error('WorkMate needs the Google Drive box ticked to save backups.');
  if (!r?.token) throw new NeedsTap();
  appToken = r.token;
  return appToken;
}

// Gets a Google pass. Without `tap`, only uses one we already have (no window can open).
// With `tap`, call it straight from a button press, before any await.
export function getToken({ tap = false, consent = false } = {}) {
  if (isNative) return getAppToken({ tap, choose: consent });
  const have = savedToken();
  if (have) return Promise.resolve(have);
  if (!tap || !window.google?.accounts?.oauth2) return Promise.reject(new NeedsTap());
  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: SCOPE,
      callback: (r) => {
        if (r.error || !r.access_token) return reject(new Error(r.error_description || 'Google said no'));
        if (!String(r.scope || '').split(' ').includes(SCOPE)) return reject(new Error('WorkMate needs the Google Drive box ticked to save backups.'));
        try { localStorage.setItem(TOKEN_KEY, JSON.stringify({ token: r.access_token, exp: Date.now() + (Number(r.expires_in) || 3600) * 1000 })); } catch {}
        resolve(r.access_token);
      },
      error_callback: (e) => {
        const err = new Error(e?.type === 'popup_failed_to_open' ? 'Your phone blocked the Google window. Tap again.' : 'Google sign-in was closed.');
        err.cancelled = e?.type === 'popup_closed';
        reject(err);
      },
    });
    client.requestAccessToken({ prompt: consent ? 'consent' : '' });
  });
}

// In the app, a request that gets nowhere on a weak signal is given up on, so it can be tried again.
const APP_WAIT = 60e3;

async function api(url, opts = {}, retried = false) {
  const token = isNative ? appToken : savedToken();
  if (!token) throw new NeedsTap();
  const res = await fetch(url, { ...opts, ...(isNative ? { signal: AbortSignal.timeout(APP_WAIT) } : {}), headers: { Authorization: `Bearer ${token}`, ...(opts.headers || {}) } });
  if (res.status === 401 && isNative) {
    // Android was still holding an old pass: drop it and get a fresh one, once.
    appToken = null;
    await nativeDriveForget(token).catch(() => {});
    if (retried) throw new NeedsTap();
    await getAppToken({ tap: false });
    return api(url, opts, true);
  }
  if (res.status === 401) {
    try { localStorage.removeItem(TOKEN_KEY); } catch {}
    throw new NeedsTap();
  }
  if (!res.ok) throw new Error(`Google Drive didn't take it (error ${res.status}). WorkMate will try again later.`);
  return res.status === 204 ? null : res.json();
}

const q = (s) => encodeURIComponent(s);

async function folderId() {
  const r = await api(`${API}/files?q=${q(`name='${FOLDER}' and mimeType='application/vnd.google-apps.folder' and trashed=false`)}&fields=files(id)`);
  if (r.files?.length) return r.files[0].id;
  const f = await api(`${API}/files?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: FOLDER, mimeType: 'application/vnd.google-apps.folder' }),
  });
  return f.id;
}

// WorkMate's backups in Drive, newest first.
export async function listBackups() {
  const folder = await folderId();
  const r = await api(`${API}/files?q=${q(`'${folder}' in parents and trashed=false`)}&fields=files(id,name,modifiedTime,description)&pageSize=200`);
  return { folder, files: sortBackups(r.files || []) };
}

const shiftCount = (f) => Number(/^(\d+) shifts?$/.exec(f?.description || '')?.[1]) || 0;

// One file per day: today's is updated in place, and only the newest KEEP days are kept.
// The app passes `shifts`, how many are in this copy. If today's copy in Drive has more than that
// (say WorkMate was reinstalled and not restored yet), it's kept under another name, not replaced.
export async function uploadBackup(name, json, { shifts } = {}) {
  const { folder, files } = await listBackups();
  let existing = files.find((f) => f.name === name);
  if (existing && shifts !== undefined && shiftCount(existing) > shifts) {
    await api(`${API}/files/${existing.id}?fields=id`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name.replace(/\.json$/, `-kept-${Date.now()}.json`) }),
    });
    existing = null;
  }
  const boundary = `workmate${Math.random().toString(36).slice(2)}`;
  const meta = existing ? {} : { name, parents: [folder], mimeType: 'application/json' };
  if (shifts !== undefined) meta.description = `${shifts} ${shifts === 1 ? 'shift' : 'shifts'}`;
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${json}\r\n--${boundary}--`;
  await api(`${UPLOAD}/files${existing ? `/${existing.id}` : ''}?uploadType=multipart&fields=id`, {
    method: existing ? 'PATCH' : 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  await Promise.all(backupsToDelete(files, name).map((f) => api(`${API}/files/${f.id}`, { method: 'DELETE' }).catch(() => {})));
}

export const downloadBackup = (id) => api(`${API}/files/${id}?alt=media`);
