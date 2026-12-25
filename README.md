# WorkMate

A personal shift planner and pay tracker that runs as an installable phone app (PWA).
No account, no server, no subscription: all data stays on your device.

## Features

**Scheduling (works for any job)**
- Multiple jobs, each with its own colour and hourly rate
- Shift types with icons, colours, all-day and not-paid types (Annual leave, Sick, Appointment) and per-type reminders
- Month calendar with **quick-add mode**: pick a shift type, tap days to add/remove
- All-day shift types can be paid: say how many hours the day is paid, and it counts as 0 until you do
- Repeat a shift weekly, duplicate shifts, overnight shifts, unpaid breaks, per-shift rate overrides
- Send shifts to your phone's calendar (.ics) with reminders, which your calendar turns into notifications

**Delivery driving (switch on per job)**
- Work profiles: Regular job, Other delivery, Domino's delivery (plus Uber Eats, Deliveroo, Just Eat). Far drops, rota links and TipJar only show for Domino's jobs
- Car, moped, bicycle or on foot; your own vehicle or one provided by work (no fuel cost)
- Fuel cost per mile worked out from mpg (or L/100 km) and the pump price
- Live shift mode: clock in/out, running timer and earnings
- Big **+1 Delivery** button, quick tip entry (cash / card), undo
- Odometer start/end or distance driven; pay per delivery and/or per mile
- Optional fuel cost per mile for "after fuel" earnings

**Pay**
- Separate pay schedules per job: wages (e.g. every 4 weeks on a Monday), mileage pay (e.g. weekly on Wednesday) and app tips
- Weekly / fortnightly / 4-weekly, monthly on a date, last Friday of the month, last working day
- Rate changes with start dates (e.g. per-drop rate dropping from 1.80 to 1.30)
- Pay tab: what's landing on each payday and the work it covers, plus "actually got" to check your payslip

**Holiday (per job, Calendar tab)**
- Allowance in days or hours, decimals allowed, for a holiday year that ends on any date
- Taken, booked, left and days until it resets, with a reminder when there's still some left
- A week off can use all 7 days or only the days you'd normally work, and any booking can be changed by hand
- Optional rules that warn but never block: most days in one go, most days within some months, dates when holiday isn't allowed
- Each holiday year keeps its own record. Nothing carries over unless you put it in
- Holiday pay goes on the payday it lands on, by amount or hours, separate from wages. It never changes hours worked or hourly rates

**Stats**
- Week / month / year / all-time totals: wages, mileage pay, tips, hours, all-in hourly rate
- Deliveries per hour, average tip per drop, cash vs card tips
- Earnings chart and a by-day-of-week table (which nights are worth it)
- Mileage tax back: an estimate of the income tax a UK driver can claim back for using their own vehicle, with a mileage log to download. It works out taxable pay from the tax year's shifts plus a box for other jobs, shows £0 when pay is under the Personal Allowance, and never shows more than the tax paid. You can type in the tax paid from a payslip or P60, or say you don't pay income tax. The rates for each tax year, with GOV.UK links, are in `TAX_YEARS` in `js/tax.js`; add a new year once GOV.UK publishes it
- CSV export

**Your data**
- Stored in the browser on this device (localStorage)
- Automatic backups to your own Google Drive, or export/restore a JSON backup from Settings

## Install on your phone

1. Host it (see below) and open the URL on your phone.
2. **iPhone (Safari):** Share → *Add to Home Screen*.
   **Android (Chrome):** menu ⋮ → *Install app* / *Add to Home screen*.
3. It then opens full-screen like a normal app and works offline.

## Hosting with GitHub Pages (free)

Repo → **Settings → Pages** → Source: *Deploy from a branch* → pick the branch and `/ (root)` → Save.
After a minute it is live at `https://<username>.github.io/WorkMate/`.

> Data is tied to the web address. If the address changes (e.g. after transferring the repo
> to another account), export a backup first and restore it on the new address.

## Tests

`npm test` runs the pay/time maths tests and a full walk-through of the app in a phone-sized browser
(set up job, rota link, live shift past midnight, paydays, backup and restore, damaged data, two open copies).
They also run on GitHub for every push.

## Keeping your data safe

- Stored on the phone in the browser's storage, marked as *protected* when the app is installed.
- **Back up automatically to Google Drive** (You tab): after every shift a copy goes to a *WorkMate backups* folder in your own Drive. WorkMate can only see the files it made there. This works on the web and in the Android app. The app's copies have their own names (`workmate-backup-app-DATE.json`), so the two never overwrite each other, and either can restore both. In the app, a backup that can't be sent (no signal) stays due and is tried again whenever the app is open. Needs a one-off setup by whoever hosts the app, see [docs/google-drive-setup.md](docs/google-drive-setup.md).
- **Back up now** (You tab) shares a backup file to Google Drive or anywhere else. Without Drive backups on, the app offers it after a shift if your last backup is over a day old.
- A daily safety copy is kept on the phone for 14 days, to roll back mistakes.
- If two copies of the app are open (installed app and a Chrome tab) they stay in sync instead of overwriting each other.

## Run locally

Any static file server works, e.g. `python3 -m http.server` then open http://localhost:8000.

## Code layout

- `index.html`, `css/app.css` – app shell and styles
- `js/app.js` – views (Today, Calendar, Stats, Settings), forms and actions
- `js/calc.js` – hours/pay calculations (pure functions)
- `js/holiday.js` – holiday allowance, rules and holiday pay (pure functions)
- `js/store.js` – saved data
- `js/exporters.js` – CSV, calendar and backup exports
- `js/drive.js`, `js/config.js` – Google Drive backups (switched on by the client ID in `config.js`)
- `sw.js`, `manifest.webmanifest`, `icons/` – offline support and install

## Credits

Font: [Bricolage Grotesque](https://github.com/ateliertriay/bricolage) (SIL Open Font License), bundled in `fonts/` so the app works offline.
