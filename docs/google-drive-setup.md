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

## How it behaves for drivers

- Connect once. After that, every time they finish a shift WorkMate saves a copy to a
  **WorkMate backups** folder in their Drive (one file per day, last 30 days kept).
- Google's pass lasts about an hour, so a small Google window may flash up when they finish
  a shift. That's normal.
- WorkMate can only save while it's open. If a backup is more than 3 days old, the Today screen
  shows a **Tap to back up to Google Drive** button.
- New phone: install WorkMate, tap **Restore from Google Drive** on the welcome screen, pick the same
  Google account.
- Drivers who don't connect Drive get a **Back up now** button after a shift if their last backup is
  over a day old.
