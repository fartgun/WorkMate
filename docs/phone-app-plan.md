# Plan: turning WorkMate into a phone app

_Written December 2026. Platform facts change quickly, so re-check the linked sources before building each step._

## Short version

- **Keep the PWA as the main app, and add a Capacitor wrapper later, Android first.** All the existing HTML/CSS/JS keeps working inside Capacitor, so this is not a rewrite.
- **The first job is the same for every route: move saved data out of `localStorage`.** Anything that runs without the app open (a service worker, a native notification handler, a widget) can't read `localStorage`. Until data lives somewhere those parts can reach, notification buttons can't log a delivery.
- **On Android, buttons that log a delivery or finish a shift from a notification are possible as a PWA today**, with no app store and no server. On iPhone they are not possible as a PWA. They need the native app plus a little Swift (a Live Activity).
- **The native app keeps the same promise: no account, no server, data only on the phone.** It also gets some extra protection, such as a fingerprint/Face ID lock and backups to Files without the share sheet.

## Where the app is today

Read from the repo at commit `98393f3`:

| Area | Today | What it means for a phone app |
|---|---|---|
| Storage | One JSON blob in `localStorage` (`workmate.v1`, `js/store.js`), plus daily safety copies in IndexedDB | `localStorage` is page-only. The service worker and native code can't see it. |
| Live shift | `state.live = { shiftId }`; `clock-in`, `drop`, `undo-drop`, `tip` and `finishShift()` in `js/app.js` | These are the actions to expose on a notification. |
| Finishing | `finishShift()` stops the clock, sets `wrapPending` and asks for mileage afterwards. The Today screen already nudges about un-wrapped shifts (`app.js:220`). | A "Finish" button on a notification fits this flow: stop the clock right away, then ask for the last bits next time the app opens. |
| Offline | `sw.js` caches the shell, network-first | Already works offline. Capacitor ships the files inside the app, so the service worker isn't needed there. |
| Device bits used | `navigator.vibrate`, `navigator.share` (backups), `navigator.storage.persist()`, `.ics` export for reminders | All have native plugin equivalents that work better on iPhone. |
| Sync between copies | `storage` event keeps a tab and the installed app in step | Needs replacing when storage moves (see step 1). |

## Options

### A. Stay a PWA (and improve it)

**Good:** free, no store review, updates instantly on GitHub Pages, one codebase, already installed this way.

**Limits:**
- **iPhone:** web push works only for apps added to the home screen (iOS 16.4+), and **iOS ignores notification action buttons** for web apps, so a notification can only open the app. There is no Background Sync or Periodic Sync, no background location, no widgets and no Live Activities. Safari can also clear a web app's storage if the app isn't used for a few weeks; this happens less once the app is on the home screen, but it's still the biggest data risk.
- **Android (Chrome):** notification action buttons work, and the service worker can handle them without opening the app. But a web app can't schedule a notification for later without a push server, can't run in the background or track location there, and has no home-screen widget.

### B. Capacitor wrapper (recommended next step)

Capacitor (currently v9) puts the existing web app inside a native iOS/Android shell and gives JavaScript access to native plugins. The web code stays nearly unchanged.

**Good:** reuses everything; native local notifications with action buttons and exact scheduling (no server); native storage the OS won't clear; access to widgets, Live Activities, background location, biometrics and the file system through plugins or small bits of native code.

**Costs:**
- **Android:** you need Android Studio. Play Store costs $25 once. Without the store: Google's developer verification begins enforcing on certified phones from 30 September 2026 in a few countries, with the rest of the world in 2027. A free hobbyist account lets you share a build with up to 20 devices, and installing your own build over ADB keeps working.
- **iPhone:** needs a Mac with Xcode. Installing on your own phone with a free Apple ID works, but the build expires after 7 days. The App Store or TestFlight needs the $99/year developer programme.
- Two app builds to keep up to date as well as the web version.

### C. Full native rewrite (Swift/Kotlin, or React Native/Flutter)

Not worth it. It would throw away about 2,300 lines of working, tested code for gains that Capacitor plus small native pieces already give.

### Recommendation

Do the steps in order. Each step is useful on its own, so you can stop after any of them.

1. **Data layer refactor (web, small).** Needed for everything else.
2. **Android notification buttons as a PWA.** Free, ships to the current app straight away.
3. **Capacitor Android build.** Adds scheduled shift reminders, an ongoing "on shift" notification, a home-screen widget or Quick Settings tile, and storage the OS won't clear.
4. **Capacitor iPhone build**, only if you or others use an iPhone. Live Activity with buttons, plus a Lock Screen and Control Center button for "+1 delivery".

## Step 1: move data where background code can reach it

_Done in December 2026 (`js/store.js`, `js/actions.js`). The localStorage copy is still written as a fallback; it can be dropped once everyone has opened the new version._

**Problem:** a notification button runs in the service worker (PWA) or in native code (Capacitor). Neither can read `localStorage`.

**Change:**
- Store the state in IndexedDB (database `workmate`, one record holding the same JSON the app saves today). The app already uses IndexedDB for safety copies, so the pattern is in `store.js`.
- Keep `state` in memory as now. On load, read from IndexedDB. On first run after the update, copy the `localStorage` value across and keep the old key for one release as a fallback.
- Add a small **action queue**: background code doesn't rewrite the whole state. It appends `{ type: 'drop' | 'finish' | 'clock-in', at, shiftId }` records. When the app opens or becomes visible (`visibilitychange` already re-renders at `app.js:1644`), it applies queued actions with the same functions the buttons use, then clears the queue. This keeps the pay logic in one place, makes the "two copies open" safety work the same way as now, and means a crash halfway can't corrupt the main data.
- Replace the `storage` event sync with a `BroadcastChannel('workmate')` message after each save, which also reaches the service worker.
- Tests: add unit tests for applying queued actions (drop while the app is closed, finish while closed, a duplicate finish), and an e2e case that writes to the queue and reloads.

In Capacitor the same queue works, written through a native plugin (see the privacy section) instead of IndexedDB.

## Step 2: notification buttons on Android (PWA)

_Done in December 2026 (`sw.js`, `js/notify.js`). The notification shows the drop count and start time, not money, because it is visible on the Lock Screen. It can be turned off in Settings._

**What you'd see:** after **Clock in**, a notification "On shift · Domino's · 3 drops · £14.40" with buttons **+1 Delivery** and **Finish**.

**How:**
- On clock-in, the page calls `registration.showNotification(title, { tag: 'live-shift', renotify: false, requireInteraction: true, actions: [{ action: 'drop', title: '+1 Delivery' }, { action: 'finish', title: 'Finish' }], data: { shiftId } })`. Re-showing with the same `tag` updates it in place after each drop.
- In `sw.js`, a `notificationclick` handler checks `event.action`:
  - `drop`: append a drop to the queue, update the notification text (count and earnings), vibrate. Don't open a window.
  - `finish`: append a finish with the time pressed. Replace the notification with "Finished 23:42 · tap to add mileage", which opens the app on the wrap-up sheet. The clock stops at the moment of the tap, which matches how `finishShift()` works today.
  - no action (tapping the body): focus or open the app.
- The service worker needs the earnings maths to show "£14.40". Either import `calc.js`/`pay.js` (they are pure functions) or just show the drop count.
- Ask for notification permission when the person first clocks in, not on launch.

**Limits:** Android can still clear the notification if the person swipes it away (`requireInteraction` only keeps it on screen). Nothing can be scheduled ahead (for example "shift starts in 30 min") without a push server, so keep using the `.ics` calendar reminders on the web. On iPhone none of this appears: the notification shows, but without buttons.

## Step 3: Capacitor Android

- `npm i @capacitor/core @capacitor/cli @capacitor/android`, `npx cap init`, with `webDir` pointing at a copy of the app files (a tiny copy script, since the app has no build step). Skip registering `sw.js` when `Capacitor.isNativePlatform()`.
- **Notifications:** `@capacitor/local-notifications` with `registerActionTypes()` for `drop` and `finish`. It also schedules real reminders before each shift from the rota, replacing the `.ics` workaround (Android 12+ needs the exact-alarm permission for on-time reminders).
- **Buttons that don't open the app:** the plugin's action listener runs in the web view, so the app process has to be running. For a true "tap without opening", add a small native piece (a Kotlin `BroadcastReceiver` of about 50 lines) that writes the action to the queue and updates the notification. This is the one bit of non-JavaScript code on Android.
- **Ongoing notification:** mark the live-shift notification `ongoing` so it can't be swiped away while you're on shift. A foreground service is only needed if background location is added.
- **Extras that become easy:** a Quick Settings tile ("+1 Delivery" from the pull-down shade), a home-screen widget showing tonight's total, app shortcuts on long-press of the icon (Clock in / +1 Delivery), stronger vibration patterns (`@capacitor/haptics`), and keeping the screen awake while on shift.

## Step 4: Capacitor iPhone (optional)

- **Notification action buttons** work for native apps. Actions without the `foreground` option run without opening the app, though iOS gives the app only a few seconds, which is enough for writing a queue entry.
- **Live Activity:** the best fit for a shift. It shows a running timer, drops and earnings on the Lock Screen and Dynamic Island, with **+1 Delivery** and **Finish** buttons using App Intents (iOS 17+). This needs a small Swift widget extension. Capacitor plugins exist (for example Capgo's live-activities plugin) but the buttons still need Swift.
- **App Intents** also give "Hey Siri, log a delivery", a Control Center button, and the Action button on newer iPhones, all from the same intent.
- Costs: a Mac, plus $99/year for anything beyond 7-day self-installs.

## App-only features vs web

| Feature | PWA Android | PWA iPhone | Capacitor app |
|---|---|---|---|
| Notification buttons (+1 Delivery, Finish) | Yes | No | Yes, both |
| Scheduled shift reminders with no server | No (use `.ics`) | No (use `.ics`) | Yes, exact time |
| Ongoing "on shift" notification | Partly (can be swiped away) | No | Yes (Android); Live Activity on iPhone |
| Home-screen / Lock Screen widget | No | No | Yes, needs a little native code |
| Siri / Control Center / Quick Settings tile | No | No | Yes, needs native code |
| Background location (auto-mileage) | No | No | Yes, with a foreground service on Android and "Always" permission on iPhone |
| Storage the OS won't clear | Mostly, once installed | Risky | Yes |
| Device info (model, OS, battery) | Limited | Limited | Yes (`@capacitor/device`) |
| Biometric lock | No | No | Yes |
| Save backups straight to a folder | No (share sheet) | No (share sheet) | Yes (`@capacitor/filesystem`) |
| Instant updates without review | Yes | Yes | Web code can be updated live, native parts need a new build |

**Background location / auto-mileage** is the biggest new feature, and the most work. Two ways to do it:

- **Tap-based estimate:** save a GPS point at clock-in, at each **+1 Delivery** and at finish, and add up the straight-line distances. It needs only "while using the app" permission and also works in the PWA. But it reads low, and a forgotten **+1 Delivery** tap drops that whole leg, so it's only a rough guide.
- **Full tracking (recommended for the Android app, as an opt-in):** follow the route all shift with a foreground service, so the miles don't depend on remembering to tap. For Domino's drivers the extra battery cost is small, because the Domino's driver app already keeps location on all shift and Android shares location fixes between apps (to be confirmed by checking battery use on real shifts). The costs that remain: a second "using location" notification, the "Allow all the time" prompt (with Play's background-location declaration), and the build effort. WorkMate can't read the Domino's app's own tracking, because Android keeps each app's data private.
- **Missed-drop nudge (comes free with full tracking):** the clock-in point is the store. If the driver stops for a minute or more away from the store, then heads back, and no drop was logged on that run, WorkMate asks "Looks like you did a drop at 21:14, add it?" This fixes forgotten taps for the drop count as well as the miles.
- **Odometer stays the source of truth.** If start and end readings are entered, those are the shift's miles. GPS fills in only when a reading is missing, and acts as a cross-check ("GPS says 42 mi, odometer says 52, was a reading mistyped?"). Full GPS tracking is usually within a few percent of the odometer; the tap-based estimate always reads low.
- **No-location option:** drivers who don't turn tracking on keep using the odometer, and the Finish flow reminds them to enter the end reading. This covers forgotten readings without any GPS.
- **Privacy rules for location** (other drivers use the app, so these are requirements, not nice-to-haves):
  - **Off by default.** Each driver turns it on in Settings, after a one-screen explanation of what is recorded and when.
  - **Only while clocked in.** Tracking starts at clock-in and stops the moment the shift finishes. It never runs off shift.
  - **Route deleted at wrap-up.** The route passes customers' homes, so it is the sensitive part. Points live in a separate store that is wiped when the shift is wrapped up, leaving only the miles and drop times. The route is never included in backups, CSV exports or safety copies.
  - **No internet permission.** Build the Android app without the `INTERNET` permission. Android shows an app's permissions on its info page and Play listing, so anyone can check that WorkMate can't send location (or anything else) off the phone. To confirm while building: Capacitor serves the app's files locally and the fonts are bundled, so nothing should need the network.

## Keeping data private on the device

The rules stay the same as now: **no account, no server, no analytics, nothing leaves the phone unless you share a backup.**

- **Where data lives:** in the native app, the data goes in the app's private sandbox (SQLite via a Capacitor SQLite plugin, or a JSON file through `@capacitor/filesystem`), which other apps can't read. The safety copies move with it.
- **Encryption at rest:** both platforms encrypt app data while the phone is locked. On iPhone, set file protection to "complete until first user authentication" so background actions can still write after the first unlock. For extra protection, SQLCipher-backed SQLite can encrypt the database with a key kept in the Keychain/Keystore.
- **App lock:** an optional Face ID / fingerprint lock on opening (`@capacitor-community/biometric-auth` or similar). Notification buttons keep working, but they show only the drop count, not earnings, if the person turns on "hide amounts on Lock Screen".
- **Lock Screen exposure:** notifications and Live Activities are visible without unlocking. Add a setting to hide money amounts there.
- **Phone backups:** decide whether data goes into iCloud / Google backups. Recommendation: leave it **on**, because losing data is the bigger risk for this app and both backups are encrypted. Document it in the README. On Android this is `android:allowBackup` plus backup rules. Exclude the app-lock key.
- **Location:** opt-in, only while clocked in, route wiped at wrap-up, and no internet permission in the Android app (details under App-only features above).
- **Permissions:** ask for each one (notifications, location) only when the feature is first used, with one line explaining why.
- **Store privacy labels:** "Data not collected" (App Store) and "No data shared/collected" (Play), which stays true as long as there is no analytics or crash-reporting SDK.
- **Moving from web to app:** the native app can't read the web version's storage. The first launch offers **Restore from backup** (the existing JSON backup format), so the person exports from the PWA and imports in the app.

## Rough effort

| Step | Work | Needs |
|---|---|---|
| 1. Data layer + action queue | 1–2 evenings | Nothing new |
| 2. Android PWA notification buttons | 1 evening | Nothing new |
| 3. Capacitor Android | 2–4 evenings (+1 for widget/tile) | Android Studio |
| 4. Capacitor iPhone + Live Activity | 3–5 evenings | Mac, Xcode, $99/yr for more than 7-day installs |

## Open questions

- Users so far: Griffin and one other driver (moped), both on Android, with more drivers at the same store to come. An Android-first build fits that, and the free hobbyist account (up to 20 devices) may be enough before using the Play Store.
- Web version: keep it as the no-install way for new drivers to try WorkMate. Once someone moves to the app, show a banner in their web copy saying the data has moved, so shifts don't get split across two copies (they don't sync).
- Full tracking or tap-based estimate first?

## Sources

- [Capacitor Local Notifications (v9)](https://capacitorjs.com/docs/apis/local-notifications)
- [iOS PWA compatibility notes (firt.dev)](https://firt.dev/notes/pwa-ios/)
- [Apple: sending web push notifications in web apps](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers)
- [Apple developer forums: web push notification actions on iOS](https://developer.apple.com/forums/thread/726793)
- [Android developer verification rollout (Android Developers Blog, March 2026)](https://android-developers.googleblog.com/2026/03/android-developer-verification-rolling-out-to-all-developers.html)
- [Capgo Live Activities plugin](https://capgo.app/docs/plugins/live-activities/)
- [Capawesome Android foreground service plugin](https://capawesome.io/plugins/android-foreground-service)
