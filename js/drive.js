// Automatic backups to the person's own Google Drive.
// There's no WorkMate server: the phone talks to Google directly, and the copy lands in the
// person's own Drive. WorkMate only asks for Google's "drive.file" permission, which lets it see
// the files it made itself (the "WorkMate backups" folder) and nothing else in their Drive.
import { GOOGLE_CLIENT_ID } from './config.js';
import { isNative } from './native.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const TOKEN_KEY = 'workmate.driveToken'; // short-lived (1 hour) Google pass, kept off backups
const FOLDER = 'WorkMate backups';
const KEEP = 30; // daily copies kept in Drive
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const NAME = /^workmate-backup-\d{4}-\d{2}-\d{2}\.json$/;

// Not in the Android app yet: Google doesn't allow its sign-in window inside apps, so the app
// will need Android's own Google sign-in for this. Until then the app backs up through Android's share menu.
export const driveAvailable = () => !!GOOGLE_CLIENT_ID && !isNative;

// Google's sign-in code. Loaded ahead of time where possible, because the sign-in window has to
// open straight from a tap, and phones block it if the tap had to wait for a download first.
let loading = null;
export function loadGoogle() {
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
  const t = savedToken();
  try { localStorage.removeItem(TOKEN_KEY); } catch {}
  if (t) window.google?.accounts?.oauth2?.revoke?.(t, () => {});
}

export class NeedsTap extends Error {
  constructor() { super('Tap to back up to Google Drive'); this.needsTap = true; }
}

// Gets a Google pass. Without `tap`, only uses one we already have (no window can open).
// With `tap`, call it straight from a button press, before any await.
export function getToken({ tap = false, consent = false } = {}) {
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

async function api(url, opts = {}) {
  const token = savedToken();
  if (!token) throw new NeedsTap();
  const res = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${token}`, ...(opts.headers || {}) } });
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
  const r = await api(`${API}/files?q=${q(`'${folder}' in parents and trashed=false`)}&fields=files(id,name,modifiedTime)&pageSize=200`);
  const files = (r.files || []).filter((f) => NAME.test(f.name)).sort((a, b) => b.name.localeCompare(a.name));
  return { folder, files };
}

// One file per day: today's is updated in place, and only the newest KEEP days are kept.
export async function uploadBackup(name, json) {
  const { folder, files } = await listBackups();
  const existing = files.find((f) => f.name === name);
  const boundary = `workmate${Math.random().toString(36).slice(2)}`;
  const meta = existing ? {} : { name, parents: [folder], mimeType: 'application/json' };
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${json}\r\n--${boundary}--`;
  await api(`${UPLOAD}/files${existing ? `/${existing.id}` : ''}?uploadType=multipart&fields=id`, {
    method: existing ? 'PATCH' : 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  const old = files.filter((f) => f.name !== name).slice(KEEP - 1);
  await Promise.all(old.map((f) => api(`${API}/files/${f.id}`, { method: 'DELETE' }).catch(() => {})));
}

export const downloadBackup = (id) => api(`${API}/files/${id}?alt=media`);
