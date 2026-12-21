// The "On shift" notification with +1 Delivery and Finish buttons.
//  - Web (Chrome on Android): drawn by sw.js from the saved data, so it looks the same whether the
//    app is open or closed. This file asks for permission and tells sw.js when to redraw it.
//  - Android app: drawn by the app's Android code (ShiftNotice.java). This file sends it what to show.
import { isNative, nativeNoticeState, nativeAskNotice, nativeUpdateNotice } from './native.js';

// Chrome on Android (and desktop) shows up to 2 buttons. iPhone and Firefox show none, so there
// the notification would only be noise and we don't offer it.
export const noticeSupported = () =>
  isNative || ('serviceWorker' in navigator && 'Notification' in window && 'showNotification' in (window.ServiceWorkerRegistration?.prototype || {}) && (Notification.maxActions || 0) >= 2);

// In the app the answer comes from Android, so it's kept here and refreshed when the app opens.
let nativeGranted = false;
let nativeAskable = true;
export async function loadNoticeState() {
  if (!isNative) return;
  try {
    const r = await nativeNoticeState();
    nativeGranted = !!r.granted;
    nativeAskable = !!r.askable;
  } catch {}
}

export const noticeAllowed = () => (isNative ? nativeGranted : noticeSupported() && Notification.permission === 'granted');

// True when the phone hasn't been asked yet (so asking would show a prompt).
export const noticeUnasked = () => (isNative ? !nativeGranted && nativeAskable : noticeSupported() && Notification.permission === 'default');

// Must be called straight from a tap. Returns true when notifications may be shown.
export async function askForNotice() {
  if (isNative) {
    try {
      nativeGranted = await nativeAskNotice();
    } catch {
      nativeGranted = false;
    }
    nativeAskable = false;
    return nativeGranted;
  }
  if (!noticeSupported()) return false;
  if (Notification.permission !== 'default') return Notification.permission === 'granted';
  try {
    return (await Notification.requestPermission()) === 'granted';
  } catch {
    return false;
  }
}

// Redraws (or removes) the notification from what is saved now.
export function refreshNotice(st) {
  if (isNative) {
    if (!st) return;
    const shift = st.live ? st.shifts.find((s) => s.id === st.live.shiftId) : null;
    const job = shift ? st.jobs.find((j) => j.id === shift.jobId) || {} : null;
    const live = shift && st.settings.shiftNotice !== false
      ? { shiftId: shift.id, job: job.name || '', delivery: !!job.delivery, drops: Number(shift.delivery?.count) || 0, startedAt: new Date(shift.actualStart).getTime() }
      : null;
    const wrapPending = st.shifts.filter((s) => s.wrapPending).map((s) => s.id);
    nativeUpdateNotice(live, wrapPending).catch(() => {});
    return;
  }
  if (!('serviceWorker' in navigator) || !('Notification' in window)) return;
  navigator.serviceWorker.ready.then((r) => r.active?.postMessage({ type: 'refresh-notice' })).catch(() => {});
}
