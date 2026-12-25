# Turning on Google Drive backups

WorkMate can save each driver's data to **their own** Google Drive after every shift.
Before it can, Google needs to know WorkMate exists. That's a one-off job for whoever hosts
WorkMate (about 15 minutes, free). Drivers never have to do this part.

You only make a "client ID": a public name tag that tells Google "this is WorkMate, at this web
address". It isn't a password and it gives you no access to anyone's Drive.

## 1. Make a Google Cloud project

1. Go to <https://console.cloud.google.com/> and sign in with your Google account.
2. Top bar → project picker → **New project**. Name it `WorkMate`. Create.

## 2. Switch on the Drive API

1. Menu → **APIs & Services → Library**.
2. Search **Google Drive API** → **Enable**.

## 3. Set up the sign-in screen drivers will see

1. Menu → **Google Auth Platform** (older screens call it **OAuth consent screen**) → **Get started**.
2. App name `WorkMate`, your email as support email. Audience: **External**. Contact email: yours. Agree and create.
3. **Data access** → **Add or remove scopes** → tick `.../auth/drive.file`
   ("See, edit, create and delete only the specific Google Drive files you use with this app") → Update → Save.
   This is the only permission WorkMate asks for. It can't see anything else in someone's Drive.
4. **Audience** → while you're testing, add your own and your coworker's Gmail addresses under **Test users**.
   When you're ready for other drivers, press **Publish app**. Because WorkMate only asks for
   `drive.file`, Google treats it as low-risk and shouldn't need a review.

## 4. Make the client ID

1. **Clients** (or **Credentials → Create credentials → OAuth client ID**).
2. Application type: **Web application**. Name: `WorkMate web`.
3. **Authorised JavaScript origins** → Add URI → `https://fartgun.github.io`
   (the address WorkMate is hosted at, with nothing after `.io`).
   Leave **Authorised redirect URIs** empty.
4. Create, then copy the **Client ID** (it ends in `.apps.googleusercontent.com`).

## 5. Put it in WorkMate

Open `js/config.js` and paste it between the quotes:

```js
export const GOOGLE_CLIENT_ID = '1234567890-abc123.apps.googleusercontent.com';
```

Commit that to `main`. Once the site updates, drivers will see
**Back up automatically to Google Drive** under **You → Your data**.

## 6. The Android app: make an Android client ID

The app uses the **same Google Cloud project**, so it can see the backups the web version made. Google
recognises the app by its package name and the fingerprint (SHA-1) of the key it was signed with, so
nothing needs pasting into the code. The SHA-1 is not a secret: it can be read from any copy of the app.

1. Get the SHA-1 of the **release key**. Either of these works:
   - From the key: `keytool -list -v -keystore /path/to/workmate-release.jks -alias workmate`, type the
     key's password, and copy the line that starts `SHA1:`.
   - From a built app, no password needed: `apksigner verify --print-certs app/WorkMate.apk`
     (`apksigner` is in the Android SDK, under `build-tools`). Copy `certificate SHA-1 digest`. If Google
     won't take it as it is, put a colon after every two characters.
2. Go to <https://console.cloud.google.com/auth/clients> and check the project at the top is the **WorkMate** one.
3. **Create client** → Application type: **Android**. Name: `WorkMate Android`.
4. Package name: `uk.workmate.app`. Paste the SHA-1. **Create**. There is nothing to copy back.
   It can take a few minutes, sometimes a few hours, before Google accepts it.

### Test builds

A build made with `./gradlew assembleDebug` is signed with a different key, made by the computer that built
it. For Drive backups to work in it:

1. On that computer run
   `keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android`
   and copy the `SHA1:` line.
2. Make a second Android client ID the same way: name `WorkMate Android test`, the same package name, the test SHA-1.

A test build can't be installed over the release app, or the other way round, because the keys differ.
Android makes you uninstall first, **which wipes the app's data**, so save a backup before you do.
A test version signed with the release key installs over the top and needs no extra client ID.

### If it doesn't connect

- "Google doesn't recognise this version of WorkMate" (error 10): the package name or SHA-1 doesn't match, the
  client is in a different project, or Google hasn't caught up yet.
- "Google sign-in didn't work" (error 8): Google's general "something went wrong" code. The message says whether it
  stopped before or after picking an account, and what Google said. Check the Android client ID as for error 10, and
  try again later if you've only just made it.
- Google says access is blocked, or the app isn't available to you: add that Gmail address under
  **Audience → Test users**, or publish the app (below).

## 7. Publish, so drivers don't have to reconnect every week

While the project is in **Testing**, only listed test users can connect, and
[Google ends each person's permission after 7 days](https://support.google.com/cloud/answer/15549945?hl=en).
WorkMate then asks them to tap to connect again. Go to **Audience** → **Publish app** to stop that.

## How it behaves for drivers

- Connect once. After that, every time they finish a shift WorkMate saves a copy to a
  **WorkMate backups** folder in their Drive (one file per day, last 30 days kept).
- On the web, Google's pass lasts about an hour, so a small Google window may flash up when they finish
  a shift. That's normal. The Android app gets a new pass by itself.
- In the Android app, a copy is saved when the shift finishes and again once the miles and tips are in. If there's
  no signal it stays due, and WorkMate tries again when the signal is back or the app is next opened. Finishing a
  shift never waits for it. **You → Your data** shows the last backup that worked and any problem.
- The app's files are called `workmate-backup-app-DATE.json` and the web version's `workmate-backup-DATE.json`.
  Each keeps its own last 30 days, and either version can restore both.
- If today's copy in Drive has more shifts in it than the phone does (a reinstall that hasn't been restored yet),
  the app keeps it under a name with `-kept-` in it instead of replacing it.
- WorkMate can only save while it's open. Finishing a shift from the notification with the app closed backs up
  the next time it's opened. If a backup is more than 3 days old, the Today screen
  shows a **Tap to back up to Google Drive** button.
- New phone: install WorkMate, tap **Restore from Google Drive** on the welcome screen, pick the same
  Google account.
- Drivers who don't connect Drive get a **Back up now** button after a shift if their last backup is
  over a day old.
