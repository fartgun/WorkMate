# WorkMate for Android

The Android app is the same web app (index.html, css/, js/) inside a [Capacitor](https://capacitorjs.com) shell, plus a little Android code in `app/src/main/java/uk/workmate/app/`:

- `ShiftNotice.java` draws the "On shift" notification (timer, drop count, **+1 Delivery** and **Finish**).
- `ShiftActionReceiver.java` runs when those buttons are pressed, without opening the app. It leaves a note in a queue; the app applies the notes with its normal code (`js/actions.js`) next time it's open.
- `WorkMatePlugin.java` is what the web code calls (`js/native.js`): the notification, the queue, Google Drive permission, and sharing files (backups, CSV, calendar).

## Building

Needs Node 24, JDK 21 and the Android SDK.

```
npm install
npm run android:sync          # copies the web app into the Android project
cd android && ./gradlew assembleDebug
```

### Release builds

People install the release build, signed with WorkMate's own key so each version installs over the last and keeps its data. The key is not in this repository. Set `WORKMATE_KEYSTORE` (path to the key), `WORKMATE_KEYSTORE_PASSWORD` and `WORKMATE_KEY_ALIAS`, then `./gradlew assembleRelease`. Bump `versionCode` in `app/build.gradle` for every release.

## Differences from the web version

- **Google Drive backups** use Android's own Google permission screen (`AuthorizationClient` in Google Play services), because Google blocks its web sign-in inside apps. Only the way it gets a pass differs; uploading, listing and restoring is the same `js/drive.js`. The pass is kept in memory only, and Capacitor's logging is off (`loggingBehavior` in `capacitor.config.json`) so it never reaches the phone's log. Google only accepts builds whose signing key it has been told about: see [docs/google-drive-setup.md](../docs/google-drive-setup.md).
- **No offline cache (`sw.js`)**: the app's files are built in.
- **Data** lives in the app's private storage, which Android doesn't clear to free space. It's separate from the browser's copy, so moving over means **Back up now** in the browser, then **Restore from a backup file** in the app (or **Restore from Google Drive**, if the web version backs up there).
- **Android's own phone backup** (`allowBackup`) is left on. It may bring data back after a reinstall, but Android decides when it runs, so don't rely on it.
