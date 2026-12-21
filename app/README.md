# Published Android app

`WorkMate.apk` is the newest release build, and `version.json` describes it. Installed apps read
`version.json` once a day (js/update.js) and offer the update when `versionCode` is higher than theirs.
The web version on Android phones links to `WorkMate.apk` for new drivers.

To publish a new version: bump `versionCode`/`versionName` in android/app/build.gradle, build the
signed release (android/README.md), copy it here as WorkMate.apk, update version.json to match, and merge.
