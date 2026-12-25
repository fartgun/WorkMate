// When WorkMate runs as the Android app (Capacitor), these reach the app's own Android code
// (android/app/src/main/java/uk/workmate/app/WorkMatePlugin.java). In a browser they do nothing.
const cap = globalThis.Capacitor;

export const isNative = !!cap?.isNativePlatform?.();

const call = (method, opts = {}) => cap.nativePromise('WorkMate', method, opts);

// Native events: 'queued' (a notification button was pressed) and 'openWrap' ({ shiftId }).
export function onNative(event, fn) {
  if (!isNative) return;
  cap.nativeCallback('WorkMate', 'addListener', { eventName: event }, (data) => fn(data || {}));
}

export const nativeNoticeState = () => call('noticeState');
export const nativeAskNotice = async () => !!(await call('askNotice'))?.granted;
export const nativeUpdateNotice = (live, wrapPending) => call('updateNotice', { live, wrapPending });
export const nativeTakeQueued = async () => (await call('takeQueued'))?.notes || [];
export const nativeTakeLaunchWrap = async () => (await call('takeLaunchWrap'))?.shiftId || null;
export const nativeShareFile = (name, text, mime, title) => call('shareFile', { name, text, mime, title });
export const nativeAppInfo = () => call('appInfo');
export const nativeInstallUpdate = (url) => call('installUpdate', { url });
// A Google Drive pass from Android: { token }, { needsTap }, { cancelled } or { refused }.
export const nativeDriveToken = ({ tap = false, choose = false } = {}) => call('driveToken', { tap, choose });
export const nativeDriveForget = (token) => call('driveForget', { token });
