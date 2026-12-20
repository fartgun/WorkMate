// The "On shift" notification with +1 Delivery and Finish buttons (Android, Chrome).
// The notification itself is drawn by sw.js from the saved data, so it looks the same whether the
// app is open or closed. This file only asks for permission and tells sw.js when to redraw it.

// Chrome on Android (and desktop) shows up to 2 buttons. iPhone and Firefox show none, so there
// the notification would only be noise and we don't offer it.
export const noticeSupported = () =>
  'serviceWorker' in navigator && 'Notification' in window && 'showNotification' in (window.ServiceWorkerRegistration?.prototype || {}) && (Notification.maxActions || 0) >= 2;

export const noticeAllowed = () => noticeSupported() && Notification.permission === 'granted';

// Must be called straight from a tap. Returns true when notifications may be shown.
export async function askForNotice() {
  if (!noticeSupported()) return false;
  if (Notification.permission !== 'default') return Notification.permission === 'granted';
  try {
    return (await Notification.requestPermission()) === 'granted';
  } catch {
    return false;
  }
}

// Asks sw.js to redraw (or remove) the notification from what is saved now.
export function refreshNotice() {
  if (!('serviceWorker' in navigator) || !('Notification' in window)) return;
  navigator.serviceWorker.ready.then((r) => r.active?.postMessage({ type: 'refresh-notice' })).catch(() => {});
}
