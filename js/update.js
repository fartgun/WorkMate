// Updates for the Android app. The newest version is published in this repository (app/), and the
// app checks it once a day, or when "Check for updates" is tapped. Updating downloads the new
// install file and opens Android's installer; data stays because each version has the same key.
import { isNative, nativeAppInfo, nativeInstallUpdate } from './native.js';

const BASE = 'https://raw.githubusercontent.com/fartgun/WorkMate/main/app/';
export const LATEST_URL = `${BASE}version.json`;
export const APK_URL = `${BASE}WorkMate.apk`; // also offered to Android phones in the web version
const KEY = 'workmate.update';
const DAY = 864e5;

let info = null; // this app's version
let latest = null; // newest published version, when newer than this one

export const updateReady = () => latest;
export const appVersion = () => info;

function remembered() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}

/** Returns the newer version if there is one, else null. Without `force`, checks at most once a day. */
export async function checkForUpdate({ force = false } = {}) {
  if (!isNative) return null;
  info ||= await nativeAppInfo().catch(() => null);
  if (!info) return null;
  const saved = remembered();
  let v = saved.latest;
  if (force || !saved.at || Date.now() - saved.at > DAY) {
    const res = await fetch(`${LATEST_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error("Couldn't check for updates. Check your signal and try again.");
    v = await res.json();
    try { localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), latest: v })); } catch {}
  }
  latest = v && Number(v.versionCode) > Number(info.versionCode) ? v : null;
  return latest;
}

export const installUpdate = () => nativeInstallUpdate(latest?.apk || APK_URL);
