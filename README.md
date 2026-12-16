# WorkMate

A personal shift planner and pay tracker that runs as an installable phone app (PWA).
No account, no server, no subscription: all data stays on your device.

## Features

**Scheduling (works for any job)**
- Multiple jobs, each with its own colour and hourly rate
- Shift types (e.g. "Close 17:00–23:00") for one-tap scheduling
- Month calendar with **quick-add mode**: pick a shift type, tap days to add/remove
- Repeat a shift weekly, duplicate shifts, overnight shifts, unpaid breaks, per-shift rate overrides
- Export shifts to your phone's calendar (.ics, with a 1-hour reminder)

**Delivery driving (switch on per job)**
- Live shift mode: clock in/out, running timer and earnings
- Big **+1 Delivery** button, quick tip entry (cash / card), undo
- Odometer start/end or distance driven; pay per delivery and/or per mile
- Optional fuel cost per mile for "after fuel" earnings

**Stats**
- Week / month / year / all-time totals: wages, mileage pay, tips, hours, all-in hourly rate
- Deliveries per hour, average tip per drop, cash vs card tips
- Earnings chart and a by-day-of-week table (which nights are worth it)
- CSV export

**Your data**
- Stored in the browser on this device (localStorage)
- Export/restore a JSON backup from Settings – do this regularly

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

## Run locally

Any static file server works, e.g. `python3 -m http.server` then open http://localhost:8000.

## Code layout

- `index.html`, `css/app.css` – app shell and styles
- `js/app.js` – views (Today, Calendar, Stats, Settings), forms and actions
- `js/calc.js` – hours/pay calculations (pure functions)
- `js/store.js` – saved data
- `js/exporters.js` – CSV, calendar and backup exports
- `sw.js`, `manifest.webmanifest`, `icons/` – offline support and install
