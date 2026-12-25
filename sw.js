// Offline support: cache the app so it opens without signal.
const CACHE = 'workmate-v14';
const SHELL = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'js/app.js', 'js/calc.js', 'js/util.js', 'js/exporters.js', 'js/importer.js', 'js/pay.js', 'js/holiday.js', 'js/icons.js', 'js/store.js', 'js/drive.js', 'js/config.js', 'js/actions.js', 'js/notify.js', 'js/native.js', 'js/tax.js', 'js/update.js', 'fonts/bricolage.woff2',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

// Network first, so new versions show up straight away; fall back to the cache when offline.
// On a weak signal a request can hang for a long time instead of failing, which would leave the app
// stuck on a blank screen mid-shift. So if the network hasn't answered in a few seconds, open from
// the cache and let the network copy update the cache in the background.
// After one slow answer, the rest of the app's files come straight from the cache for a while,
// so a bad signal costs one short wait rather than one per file.
const NETWORK_WAIT = 3000;
const SLOW_FOR = 30000;
let slowUntil = 0;

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = async () => (await cache.match(e.request, { ignoreSearch: true })) || (await cache.match('index.html'));
      const network = fetch(e.request, { cache: 'no-cache' }).then((res) => {
        if (res.ok) cache.put(e.request, res.clone());
        return res;
      });
      e.waitUntil(network.catch(() => {}));
      try {
        let timer;
        const wait = Date.now() < slowUntil ? 0 : NETWORK_WAIT;
        const slow = new Promise((resolve) => (timer = setTimeout(resolve, wait, null)));
        const first = await Promise.race([network, slow]);
        clearTimeout(timer);
        if (first) return first;
        slowUntil = Date.now() + SLOW_FOR;
        return (await cached()) || (await network);
      } catch {
        return (await cached()) || Response.error();
      }
    })
  );
});

// ---------- "On shift" notification (Android) ----------
// Buttons on the notification work while the app is closed. They don't change the saved shifts
// directly: they add a note to the "queue" in the app's database, and the app applies the notes
// with its own code the next time it opens (see js/actions.js). The notification text is worked
// out here from the saved data plus any notes not yet applied.
// The database layout must match openMain() in js/store.js.
const LIVE_TAG = 'live-shift';
const DONE_TAG = 'shift-finished';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('workmate', 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('data')) d.createObjectStore('data');
      if (!d.objectStoreNames.contains('queue')) d.createObjectStore('queue', { autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function dbRun(store, mode, fn) {
  const d = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const t = d.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => resolve(req && req.result);
      t.onerror = () => reject(t.error);
    });
  } finally {
    d.close();
  }
}

async function readSaved() {
  const rec = await dbRun('data', 'readonly', (s) => s.get('state'));
  const queue = (await dbRun('queue', 'readonly', (s) => s.getAll())) || [];
  let st = null;
  try { st = rec && rec.raw ? JSON.parse(rec.raw) : null; } catch {}
  return { st, queue };
}

// The live shift as it will be once the queued notes are applied (null if not on shift).
function liveNow(st, queue) {
  if (!st || !st.live) return null;
  const shift = (st.shifts || []).find((s) => s.id === st.live.shiftId);
  if (!shift) return null;
  const mine = queue.filter((a) => a.shiftId === shift.id);
  if (mine.some((a) => a.type === 'finish')) return null;
  const job = (st.jobs || []).find((j) => j.id === shift.jobId) || {};
  const drops = (Number(shift.delivery && shift.delivery.count) || 0) + mine.filter((a) => a.type === 'drop').length;
  return { shift, job, drops };
}

const timeOf = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

async function closeTagged(tag, keep) {
  const list = await self.registration.getNotifications({ tag });
  list.forEach((n) => { if (!keep || !keep(n)) n.close(); });
}

// Draws, updates or removes the notification to match what is saved. One at a time, in order:
// if two ran together, one that read the data before a shift was saved could finish last and take
// the new notification away.
let redrawing = Promise.resolve();
function refreshNotice() {
  const next = redrawing.catch(() => {}).then(redrawNotice);
  redrawing = next;
  return next;
}

async function redrawNotice() {
  const { st, queue } = await readSaved();
  const live = liveNow(st, queue);
  const on = st && st.settings && st.settings.shiftNotice !== false && self.Notification && Notification.permission === 'granted';
  // "Finished · tap to add mileage" goes once that shift is wrapped up in the app.
  await closeTagged(DONE_TAG, (n) => {
    const s = st && (st.shifts || []).find((x) => x.id === (n.data && n.data.shiftId));
    return on && (queue.some((a) => a.type === 'finish' && a.shiftId === (n.data && n.data.shiftId)) || (s && s.wrapPending));
  });
  if (!live || !on) return closeTagged(LIVE_TAG);
  const { shift, job, drops } = live;
  const actions = job.delivery
    ? [{ action: 'drop', title: '+1 Delivery' }, { action: 'finish', title: 'Finish' }]
    : [{ action: 'finish', title: 'Finish shift' }];
  // Amounts are left off on purpose: notifications show on the Lock Screen.
  const body = [job.delivery ? plural(drops, 'drop') : null, `since ${timeOf(shift.actualStart)}`].filter(Boolean).join(' · ');
  await self.registration.showNotification(`On shift${job.name ? ` · ${job.name}` : ''}`, {
    tag: LIVE_TAG,
    body,
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    silent: true,
    renotify: false,
    requireInteraction: true,
    actions,
    data: { shiftId: shift.id },
  });
}

const tell = (msg) => { try { new BroadcastChannel('workmate').postMessage(msg); } catch {} };
const noteId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

async function handleNotice(action, n) {
  const shiftId = n.data && n.data.shiftId;
  if (n.tag === LIVE_TAG && (action === 'drop' || action === 'finish')) {
    const { st, queue } = await readSaved();
    const live = liveNow(st, queue);
    // An old notification for a shift that has already finished: just tidy it away.
    if (!live || live.shift.id !== shiftId) return refreshNotice();
    const at = new Date().toISOString();
    await dbRun('queue', 'readwrite', (s) => s.add({ type: action, at, shiftId, id: noteId() }));
    tell({ type: 'queued' });
    if (action === 'drop') return refreshNotice();
    n.close();
    return self.registration.showNotification(`Finished ${timeOf(at)}`, {
      tag: DONE_TAG,
      body: live.job.delivery ? 'Tap to add mileage and tips' : 'Tap to check your shift',
      icon: 'icons/icon-192.png',
      badge: 'icons/icon-192.png',
      data: { shiftId },
    });
  }
  // Tapped the notification itself: open the app (on the wrap-up for a finished shift).
  if (n.tag === DONE_TAG) n.close();
  const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const win = wins.find((w) => 'focus' in w);
  if (win) {
    await win.focus();
    if (n.tag === DONE_TAG) win.postMessage({ type: 'open-wrap', shiftId });
    return;
  }
  return self.clients.openWindow(n.tag === DONE_TAG ? `./?wrap=${encodeURIComponent(shiftId)}` : './');
}

self.addEventListener('notificationclick', (e) => {
  e.waitUntil(handleNotice(e.action, e.notification).catch((err) => console.warn('Notification action failed', err)));
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'refresh-notice') e.waitUntil(refreshNotice().catch(() => {}));
});
