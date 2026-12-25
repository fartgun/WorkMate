// End-to-end test: drives the real app in a phone-sized Chromium with a faked clock.
// Run: node tests/e2e.cjs   (serves the app itself on a free port)
const { chromium, devices } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');

const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const SHOTS = process.env.SHOTS; // optional folder for screenshots

function serve() {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0].split('#')[0]);
    const file = path.join(ROOT, url.endsWith('/') ? url + 'index.html' : url);
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(0, () => r(server)));
}

const rotaLink = (base, rows) => base + '#add=' + Buffer.from(JSON.stringify({ s: rows })).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// Waits for an async check in the page. page.waitForFunction can't do this: it takes the promise
// itself as a yes and carries on at once.
async function until(page, fn) {
  for (let i = 0; i < 200; i++) {
    if (await page.evaluate(fn)) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Gave up waiting for ${fn}`);
}

let step = 0;
async function check(name, fn) {
  step++;
  try {
    await fn();
    console.log(`ok ${step} - ${name}`);
  } catch (e) {
    console.log(`not ok ${step} - ${name}\n  ${String(e.message).split('\n').join('\n  ')}`);
    process.exitCode = 1;
    throw e;
  }
}

(async () => {
  const server = await serve();
  const BASE = `http://localhost:${server.address().port}/`;
  const browser = await chromium.launch();
  const errors = [];
  const newPage = async (ctx) => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => m.type() === 'error' && !/favicon|Failed to load resource|Failed to load data/.test(m.text()) && errors.push(m.text()));
    p.on('dialog', (d) => d.accept(d.type() === 'prompt' ? (d.message().includes('ERASE') ? 'ERASE' : d.defaultValue()) : undefined));
    return p;
  };
  const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'en-GB', timezoneId: 'Europe/London', acceptDownloads: true, serviceWorkers: 'block' });
  await ctx.route('https://accounts.google.com/**', (r) => r.abort()); // never talk to the real Google in tests
  const p = await newPage(ctx);
  await p.clock.install({ time: new Date('2026-12-17T15:00:00Z') });
  const state = () => p.evaluate(() => window.workmate.state());
  const shot = (n) => SHOTS && p.screenshot({ path: path.join(SHOTS, `${String(step).padStart(2, '0')}-${n}.png`) });
  const tab = (v) => p.click(`.tabbar [data-view=${v}]`);
  const submitSheet = () => p.click('#sheet form button[type=submit]');

  try {
    await check('welcome screen loads', async () => {
      await p.goto(BASE);
      await p.waitForSelector('.welcome');
      await shot('welcome');
    });

    await check('set up delivery job with pay schedules and a rate change', async () => {
      await p.fill('[name=name]', 'Griffin');
      await p.click('.profile-btn[value=dominos]');
      await p.fill('[name=rate]', '12.76');
      await p.fill('[name=perDelivery]', '1.80');
      await p.fill('[name=farExtra]', '0.25');
      await p.click('[data-action=rc-add]');
      await p.fill('[name=rc_from]', '2027-01-12');
      await p.fill('[name=rc_perDelivery]', '1.30');
      await p.fill('[name=w_anchor]', '2026-12-21');
      await p.fill('[name=m_anchor]', '2026-12-23');
      await p.fill('[name=m_lag]', '2');
      const preview = await p.textContent('[data-sched=w] [data-preview]');
      assert.match(preview, /Mon 21 Dec/);
      await submitSheet();
      const st = await state();
      assert.equal(st.jobs.length, 1);
      assert.equal(st.jobs[0].pay.wage.every, 4);
      assert.equal(st.jobs[0].pay.mileage.lag, 2);
      assert.equal(st.jobs[0].rateChanges[0].perDelivery, 1.3);
      assert.equal(st.jobs[0].farExtra, 0.25);
      assert.equal(st.jobs[0].profile, 'dominos');
      assert.equal(st.jobs[0].vehicle, 'car');
      assert.deepEqual(st.templates.map((t) => t.name).sort(), ['Close', 'Late', 'Rush'], "Domino's profile sets up rota types");
      assert.deepEqual(Object.fromEntries(st.templates.map((t) => [t.name, t.icon])), { Rush: 'zap', Late: 'moon', Close: 'lock' }, 'rota types get padlock / moon / bolt icons');
      assert.equal(st.settings.name, 'Griffin');
    });

    await check('rota link adds shifts, skips duplicates, creates Rush/Late types', async () => {
      const rows = [['2026-12-14', '17:00', 'R'], ['2026-12-15', '16:30', 'L'], ['2026-12-16', '16:30', 'L'], ['2026-12-17', '16:30', 'L'], ['2026-12-18', '17:15', 'R'], ['2026-12-20', '17:00', 'Close']];
      await p.goto(rotaLink(BASE, rows));
      await p.waitForSelector('[data-form=rota]');
      await shot('rota-import');
      await submitSheet();
      let st = await state();
      assert.equal(st.shifts.length, 6);
      assert.deepEqual(st.templates.map((t) => t.name).sort(), ['Close', 'Late', 'Rush']);
      assert.equal(new URL(await p.evaluate(() => location.href)).hash, '');
      await p.goto(rotaLink(BASE, rows.slice(0, 2)));
      await p.waitForSelector('[data-form=rota]');
      assert.equal(await p.locator('.rota-line.dup').count(), 2);
      await submitSheet();
      st = await state();
      assert.equal(st.shifts.length, 6, 'duplicates must not be added');
    });

    await check('nudge fills in past shifts; a 0-drop shift stops nagging', async () => {
      await p.waitForSelector('.nudge');
      const counts = ['12', '15', '0'];
      for (const c of counts) {
        await p.click('.nudge:not(.subtle)');
        await p.fill('[name=count]', c);
        if (c !== '0') { await p.fill('[name=cashTips]', '5'); await p.fill('[name=cardTips]', '3.5'); }
        await submitSheet();
        await p.waitForTimeout(250);
      }
      assert.equal(await p.locator('.nudge:not(.subtle)').count(), 0, 'nudge should be gone');
    });

    await check('clock in for the scheduled shift, log drops and tips, undo', async () => {
      await p.clock.setFixedTime(new Date('2026-12-17T16:28:00Z'));
      await p.click('[data-action=clock-in][data-id]');
      for (let i = 0; i < 6; i++) await p.click('.drop-btn');
      await p.click('.toast button');
      await p.click('[data-action=tip-quick][data-v="3"]');
      // Drop 6 now has a £3 cash tip; give it a TipJar tip too, then add drop 7 with its own tip.
      await p.click('[data-action=tip]');
      await p.check('[name=tipType][value=card]');
      await p.fill('[name=amount]', '1');
      await submitSheet();
      await p.click('.drop-btn');
      await p.click('[data-action=tip]');
      await p.check('[name=tipType][value=card]');
      await p.fill('[name=amount]', '2.50');
      await submitSheet();
      await p.click('[data-action=undo-drop]');
      await p.click('[data-action=odo]');
      await p.fill('[name=odoStart]', '52010');
      await submitSheet();
      const st = await state();
      const s = st.shifts.find((x) => x.id === st.live.shiftId);
      assert.equal(s.date, '2026-12-17');
      assert.equal(s.delivery.count, 6);
      assert.equal(s.delivery.cashTips, 3, 'cash tip on drop 6 kept');
      assert.equal(s.delivery.cardTips, 1, "undone drop 7 took only its own TipJar tip");
      // Undo drop 6, which had both kinds of tip
      await p.click('[data-action=undo-drop]');
      const s2 = (await state()).shifts.find((x) => x.id === s.id);
      assert.equal(s2.delivery.cashTips, 0);
      assert.equal(s2.delivery.cardTips, 0);
      await p.click('.drop-btn');
      await shot('live');
    });

    await check('app reload mid-shift keeps the live shift', async () => {
      await p.reload();
      await p.waitForSelector('.live');
      assert.equal(await p.textContent('#drop-count'), '6');
    });

    await check('old house / car icons on saved rota types become padlock / bolt', async () => {
      await p.evaluate(() => {
        const st = JSON.parse(localStorage.getItem('workmate.v1'));
        for (const t of st.templates) if (t.rotaCode === 'close') t.icon = 'home'; else if (t.rotaCode === 'r') t.icon = 'car'; else if (t.rotaCode === 'l') t.icon = 'star';
        localStorage.setItem('workmate.v1', JSON.stringify(st));
      });
      await p.reload();
      await p.waitForSelector('.live');
      const icons = Object.fromEntries((await state()).templates.filter((t) => t.rotaCode).map((t) => [t.rotaCode, t.icon]));
      assert.deepEqual(icons, { r: 'zap', l: 'star', close: 'lock' }, "a driver's own pick (star) is kept");
      await p.evaluate(() => { window.workmate.state().templates.find((t) => t.rotaCode === 'l').icon = 'moon'; window.workmate.save(); });
    });

    await check('app killed mid-shift and reopened hours later: time and drops carry on', async () => {
      // Nothing keeps running while the app is closed; the timer comes from the saved clock-in time.
      await p.goto('about:blank');
      await p.clock.setFixedTime(new Date('2026-12-17T19:43:00Z'));
      await p.goto(BASE);
      await p.waitForSelector('.live');
      assert.equal(await p.textContent('.live .timer'), '3:15:00');
      assert.equal(await p.textContent('#drop-count'), '6');
      assert.match(await p.textContent('.live-since'), /16:28/);
    });

    await check('a paused copy coming back takes the saved data before saving over it', async () => {
      // Simulate another copy saving while this one was frozen in the background (no storage event).
      await p.evaluate(() => {
        const st = JSON.parse(localStorage.getItem('workmate.v1'));
        st.shifts.push({ id: 'saved-while-paused', jobId: st.jobs[0].id, date: '2027-06-01', start: '17:00', end: '21:00', breakMins: 0 });
        localStorage.setItem('workmate.v1', JSON.stringify(st));
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await p.click('.drop-btn');
      let saved = JSON.parse(await p.evaluate(() => localStorage.getItem('workmate.v1')));
      assert.ok(saved.shifts.some((s) => s.id === 'saved-while-paused'), 'other copy\'s change kept');
      assert.ok(saved.live, 'still on shift');
      assert.equal(saved.shifts.find((s) => s.id === saved.live.shiftId).delivery.count, 7);
      await p.click('[data-action=undo-drop]');
      await p.evaluate(() => {
        const st = window.workmate.state();
        st.shifts = st.shifts.filter((s) => s.id !== 'saved-while-paused');
        window.workmate.save();
      });
      saved = JSON.parse(await p.evaluate(() => localStorage.getItem('workmate.v1')));
      assert.equal(saved.shifts.find((s) => s.id === saved.live.shiftId).delivery.count, 6);
    });

    await check('finish stops the clock first; "still on shift" undoes it', async () => {
      await p.clock.setFixedTime(new Date('2026-12-18T00:30:00Z'));
      await p.click('[data-action=clock-out]');
      await p.waitForSelector('[data-form=clockout]');
      let st = await state();
      assert.equal(st.live, null, 'clock stopped as soon as Finish was tapped');
      assert.ok(st.shifts.find((x) => x.date === '2026-12-17').actualEnd);
      await p.click('[data-action=unfinish]');
      st = await state();
      assert.ok(st.live, 'back on shift');
      assert.equal(st.shifts.find((x) => x.date === '2026-12-17').actualEnd, undefined);
      await p.waitForSelector('.live');
    });

    await check('clock out after midnight, mileage and far drops asked afterwards', async () => {
      await p.clock.setFixedTime(new Date('2026-12-18T00:40:00Z'));
      await p.click('[data-action=clock-out]');
      await p.waitForSelector('[data-form=clockout] [name=odoEnd]');
      // Closing the app before filling it in leaves a reminder on the Today screen.
      await p.reload();
      await p.waitForSelector('[data-action=wrap-up]');
      assert.equal((await state()).live, null);
      await p.clock.setFixedTime(new Date('2026-12-18T01:05:00Z'));
      await p.click('[data-action=wrap-up]');
      await p.fill('[name=far]', '2');
      await p.fill('[name=odoEnd]', '52061');
      await submitSheet();
      await p.waitForSelector('.wrapped');
      await shot('wrapped');
      const st = await state();
      const s = st.shifts.find((x) => x.date === '2026-12-17' && x.actualEnd);
      assert.equal(st.live, null);
      assert.equal(s.end, '00:40');
      const hours = (new Date(s.actualEnd) - new Date(s.actualStart)) / 36e5;
      assert.equal(hours.toFixed(2), '8.20');
      assert.match(await p.textContent('.wrapped'), /8h 12m/);
      assert.equal(s.delivery.far, 2);
      assert.equal(s.delivery.odoEnd, 52061);
      assert.equal(s.wrapPending, undefined);
      await p.click('.wrapped [data-action=close-sheet]');
      assert.equal(await p.locator('[data-action=wrap-up]').count(), 0, 'reminder gone once filled in');
    });

    await check('calendar: paint a shift type on and off, day sheet, payday markers', async () => {
      await tab('calendar');
      await p.click('[data-action=paint] >> nth=0');
      await p.click('[data-date="2026-12-29"]');
      assert.equal((await state()).shifts.filter((s) => s.date === '2026-12-29').length, 1);
      await p.click('[data-date="2026-12-29"]');
      assert.equal((await state()).shifts.filter((s) => s.date === '2026-12-29').length, 0);
      await p.click('[data-action=paint] >> nth=0');
      assert.ok(await p.locator('[data-date="2026-12-21"] .payday').count(), 'wage payday marked');
      assert.ok(await p.locator('[data-date="2026-12-23"] .payday').count(), 'mileage payday marked');
      await p.click('[data-date="2026-12-24"]');
      await p.waitForSelector('#sheet:not([hidden])');
      await p.click('.sheet-close');
      await shot('rota');
    });

    await check('shift type with icon, all-day leave does not count as work', async () => {
      await p.click('.chip.add');
      await p.click('[data-action=type-preset] >> text=Annual leave');
      await submitSheet();
      await p.click('[data-action=paint] >> text=Annual leave');
      await p.click('[data-date="2026-12-31"]');
      await p.click('[data-action=paint] >> text=Annual leave');
      const st = await state();
      const leave = st.shifts.find((s) => s.date === '2026-12-31');
      assert.equal(leave.allDay, true);
      assert.equal(leave.off, true);
    });

    await check('custom shift type with no icon shows the first letter of its name', async () => {
      await p.click('.chip.add');
      await p.fill('[data-form=template] [name=name]', 'training');
      assert.equal((await p.textContent('#tp-pill .si-letter')).trim(), 'T', 'preview shows T');
      assert.equal((await p.textContent('.icon-pick [data-letter]')).trim(), 'T', 'icon picker offers the letter');
      await shot('type-letter-form');
      await submitSheet();
      assert.equal((await p.textContent('[data-action=paint] >> text=training >> .si-letter')).trim(), 'T');
      await shot('type-letter-rota');
    });

    await check('phone calendar file has reminders and all-day events', async () => {
      await p.click('[data-action=sync-calendar]');
      const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-action=do-export-ics]')]);
      const ics = fs.readFileSync(await dl.path(), 'utf8');
      assert.match(ics, /BEGIN:VCALENDAR/);
      assert.match(ics, /TRIGGER:-PT60M/);
      assert.match(ics, /DTSTART;VALUE=DATE:20261231/);
      assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, (ics.match(/END:VEVENT/g) || []).length);
    });

    await check('pay tab: expected amounts and "actually got" check', async () => {
      await tab('pay');
      await p.waitForSelector('.pay-card');
      await shot('pay');
      const st = await state();
      // Mileage paid 23 Dec covers Tue 15 – Mon 21: 15 + 12 + 6 drops at £1.80
      const text = await p.textContent('main');
      assert.match(text, /Mileage pay/);
      assert.match(text, /£59\.90/, 'mileage for 15–21 Dec: 33 drops × £1.80 + 2 far × £0.25 (TipJar paid by the app, so not included)');
      assert.match(text, /£321\.55/, 'wages to 20 Dec: (4 + 6.5 + 6.5 + 8.2)h × £12.76');
      assert.ok(st.jobs[0].pay);
    });

    await check('stats: every period renders', async () => {
      await tab('stats');
      for (const per of ['week', 'month', 'tax', 'year', 'all']) {
        await p.click(`[data-p=${per}]`);
        await p.waitForSelector('.hero-money');
        await p.click('.bar >> nth=0');
      }
      await p.click('[data-p=month]');
      await shot('stats');
    });

    await check('settings screen and job edit keep data intact', async () => {
      await tab('settings');
      await p.click('[data-action=edit-job]');
      await submitSheet();
      const st = await state();
      assert.equal(st.jobs[0].rateChanges.length, 1);
      assert.equal(st.jobs[0].pay.mileage.anchor, '2026-12-23');
      await shot('you');
    });

    await check('car miles export leaves drops and pay behind', async () => {
      const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-action=export-car-miles]')]);
      const text = require('fs').readFileSync(await dl.path(), 'utf8');
      const trip = JSON.parse(text).trips.find((t) => t.odometerEnd === 52061);
      assert.equal(trip.distance, 51);
      assert.ok(!/tips|count|perDelivery|notes/i.test(text), text);
      await shot('car-miles');
    });

    await check('backup → erase → restore gives back identical data', async () => {
      const before = await state();
      const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-action=export-backup]')]);
      const file = await dl.path();
      await p.click('[data-action=reset]');
      await p.waitForSelector('.welcome');
      assert.equal((await state()).shifts.length, 0);
      await p.setInputFiles('#import-file', file);
      await p.waitForTimeout(300);
      const after = await state();
      const strip = (s) => JSON.stringify({ ...s, settings: { ...s.settings, lastBackup: 0 } });
      assert.equal(strip(after), strip(before));
    });

    await check('privacy explainer opens from settings', async () => {
      await tab('settings');
      await p.click('[data-action=privacy]');
      await p.waitForSelector('#sheet h2:has-text("Your data stays on your phone")');
      await p.click('.sheet-close');
      await p.waitForSelector('#sheet', { state: 'hidden' });
    });

    await check('safety copies exist and can be restored', async () => {
      await tab('settings');
      await p.click('[data-action=safety-copies]');
      await p.waitForSelector('[data-action=restore-snapshot]');
      const n = await p.locator('[data-action=restore-snapshot]').count();
      assert.ok(n >= 1);
      await p.click('[data-action=restore-snapshot] >> nth=0');
      await p.waitForTimeout(400);
      assert.ok((await state()).shifts.length > 0);
    });

    await check('two open copies (Chrome tab + installed app) do not overwrite each other', async () => {
      const p2 = await newPage(ctx);
      await p2.goto(BASE);
      await p2.waitForSelector('.page-head');
      await p2.evaluate(() => {
        const st = window.workmate.state();
        st.shifts.push({ id: 'from-tab-2', jobId: st.jobs[0].id, date: '2027-01-05', start: '17:00', end: '21:00', breakMins: 0 });
        window.workmate.save();
      });
      // Wait until the first copy has heard about it (and redrawn) before typing into it.
      await p.waitForFunction(() => window.workmate.state().shifts.some((s) => s.id === 'from-tab-2'));
      // Now the first copy saves something unrelated
      await tab('settings');
      await p.fill('[data-key=weeklyGoal]', '300');
      await p.press('[data-key=weeklyGoal]', 'Tab');
      await p.waitForFunction(() => JSON.parse(localStorage.getItem('workmate.v1')).settings.weeklyGoal === 300, null, { timeout: 3000 }).catch(() => {});
      const saved = JSON.parse(await p.evaluate(() => localStorage.getItem('workmate.v1')));
      assert.ok(saved.shifts.some((s) => s.id === 'from-tab-2'), 'shift added in the other copy survived');
      assert.equal(saved.settings.weeklyGoal, 300);
      await p2.close();
    });

    await check('unreadable saved data is set aside, not overwritten', async () => {
      const p3 = await newPage(await browser.newContext({ serviceWorkers: 'block' }));
      await p3.goto(BASE);
      await p3.evaluate(() => localStorage.setItem('workmate.v1', '{broken json'));
      const alerts = [];
      p3.removeAllListeners('dialog');
      p3.on('dialog', (d) => { alerts.push(d.message()); d.accept(); });
      await p3.reload();
      await p3.waitForTimeout(300);
      assert.ok(alerts.some((a) => /set aside/.test(a)));
      const keys = await p3.evaluate(() => Object.keys(localStorage));
      assert.ok(keys.some((k) => k.startsWith('workmate.v1.unreadable.')));
      await p3.close();
    });

    await check('data survives a full reload', async () => {
      const before = (await state()).shifts.length;
      await p.reload();
      await p.waitForSelector('.page-head');
      assert.equal((await state()).shifts.length, before);
    });

    await check('job picker offers Domino\'s and Regular job only', async () => {
      await p.clock.setFixedTime(new Date('2026-12-27T18:00:00Z'));
      await p.goto(BASE);
      await tab('settings');
      await p.click('[data-action=pick-profile]');
      const offered = await p.$$eval('.profile-btn', (els) => els.map((e) => e.dataset.preset));
      assert.deepEqual(offered, ['dominos', '']);
      await p.click('[data-action=close-sheet]');
    });

    await check('Domino\'s on own moped: far drops shown, fuel cost worked out from mpg', async () => {
      await tab('settings');
      await p.click('[data-action=pick-profile]');
      await p.click('.profile-btn[data-preset=dominos]');
      assert.equal(await p.isVisible('[name=farExtra]'), true, 'far drops for Domino\'s');
      assert.deepEqual(await p.$$eval('[name=profile] option', (els) => els.map((e) => e.value)), ['dominos', ''], 'hidden kinds not offered');
      await p.check('[name=vehicle][value=moped]', { force: true });
      assert.match(await p.getAttribute('[name=economy]', 'placeholder'), /100/, 'moped-sized mpg hint');
      await p.fill('[name=name]', 'Pizza place');
      await p.fill('[name=perDelivery]', '1.50');
      await p.fill('[name=economy]', '100');
      await p.fill('[name=fuelPrice]', '1.40');
      assert.equal(await p.inputValue('[name=costPerMile]'), '0.064');
      await submitSheet();
      let st = await state();
      const j = st.jobs.find((x) => x.name === 'Pizza place');
      assert.equal(j.profile, 'dominos');
      assert.equal(j.vehicle, 'moped');
      assert.equal(j.costPerMile, 0.064);
      assert.equal(j.economy, 100);
      assert.equal(j.gig, false);

      // Switch to a store moped: no fuel to pay. To a regular job and back.
      await p.click(`[data-action=edit-job][data-id="${j.id}"]`);
      await p.check('[name=vehicleOwner][value=work]', { force: true });
      assert.equal(await p.isVisible('[name=costPerMile]'), false);
      await p.selectOption('[name=profile]', '');
      assert.equal(await p.isChecked('[name=delivery]'), false, 'regular job stops delivery tracking');
      assert.equal(await p.isVisible('[name=farExtra]'), false);
      await p.selectOption('[name=profile]', 'dominos');
      await submitSheet();
      st = await state();
      assert.equal(st.jobs.find((x) => x.id === j.id).vehicleOwner, 'work');
      assert.equal(st.jobs.find((x) => x.id === j.id).delivery, true);
    });

    await check('a Deliveroo job saved earlier still works and keeps its kind', async () => {
      await p.evaluate(() => {
        const st = window.workmate.state();
        st.jobs.push({ id: 'roo', name: 'Deliveroo', color: '#12a594', rate: 0, delivery: true, gig: true, vehicle: 'moped', perDelivery: 0, perMile: 0, costPerMile: 0, appTipLabel: 'In-app tips', profile: 'deliveroo', vehicleOwner: 'own', rateChanges: [], pay: { wage: null, tips: 'wage' } });
        window.workmate.save();
      });
      await p.reload();
      await tab('settings');
      await p.click('[data-action=edit-job][data-id="roo"]');
      assert.equal(await p.inputValue('[name=profile]'), 'deliveroo', 'its kind is still listed for it');
      await p.click('[data-action=close-sheet]');
      await tab('home');
      await p.click('[data-action=clock-in][data-job="roo"]');
      for (let i = 0; i < 4; i++) await p.click('.drop-btn');
      await p.clock.setFixedTime(new Date('2026-12-27T21:00:00Z'));
      await p.click('[data-action=clock-out]');
      await p.fill('[name=fees]', '31.40');
      await p.fill('[name=cardTips]', '3');
      await submitSheet();
      await p.waitForSelector('.wrapped');
      assert.match(await p.textContent('.wrapped'), /£34\.40/, 'order pay + tips');
      await p.click('.wrapped [data-action=close-sheet]');
      const s = (await state()).shifts.find((x) => x.jobId === 'roo');
      assert.equal(s.delivery.fees, 31.4);
      assert.equal(s.delivery.count, 4);
    });

    await check('data saved before work profiles still loads, as a Domino\'s job', async () => {
      const p4 = await newPage(await browser.newContext({ ...devices['Pixel 7'], locale: 'en-GB', timezoneId: 'Europe/London', serviceWorkers: 'block' }));
      await p4.goto(BASE);
      const legacy = {
        version: 2,
        settings: { currency: 'GBP', distanceUnit: 'mi', weekStart: 1, name: 'Griffin' },
        jobs: [
          { id: 'old', name: 'Delivery driver', color: '#0090ff', rate: 12.76, delivery: true, perDelivery: 1.3, perMile: 0, farExtra: 0.25, costPerMile: 0.1, appTipLabel: 'TipJar', rateChanges: [], pay: { wage: null } },
          { id: 'shop', name: 'Shop', color: '#46a758', rate: 11, delivery: false, rateChanges: [], pay: { wage: null } },
        ],
        templates: [],
        shifts: [
          { id: 's1', jobId: 'old', date: '2026-12-10', start: '17:00', end: '23:00', breakMins: 0, delivery: { count: 12, far: 2, cashTips: 5, cardTips: 3, miles: 30 } },
          { id: 's2', jobId: 'shop', date: '2026-12-11', start: '09:00', end: '17:00', breakMins: 30 },
        ],
        received: {},
        live: null,
      };
      await p4.evaluate((d) => localStorage.setItem('workmate.v1', JSON.stringify(d)), legacy);
      await p4.reload();
      await p4.waitForSelector('.page-head');
      const st = await p4.evaluate(() => window.workmate.state());
      assert.equal(st.shifts.length, 2);
      assert.deepEqual(st.shifts, legacy.shifts, 'shifts untouched');
      assert.equal(st.jobs.find((j) => j.id === 'old').profile, 'dominos');
      assert.equal(st.jobs.find((j) => j.id === 'shop').profile, '');
      await p4.click('.tabbar [data-view=settings]');
      assert.match(await p4.textContent('[data-action=edit-job][data-id=old]'), /Domino's delivery/);
      await p4.close();
    });

    await check('shifts saved before this update move into the new database, and load from it if localStorage is lost', async () => {
      const c = await browser.newContext({ ...devices['Pixel 7'], locale: 'en-GB', timezoneId: 'Europe/London', serviceWorkers: 'block' });
      const p5 = await newPage(c);
      await p5.goto(BASE);
      const old = { version: 2, settings: { currency: 'GBP', distanceUnit: 'mi', weekStart: 1 }, jobs: [{ id: 'j', name: "Domino's", profile: 'dominos', delivery: true, rate: 12, perDelivery: 1.5, rateChanges: [], pay: { wage: null } }], templates: [], shifts: [{ id: 'k1', jobId: 'j', date: '2026-12-15', start: '17:00', end: '23:00', breakMins: 0, delivery: { count: 9, cashTips: 4, cardTips: 2 } }], received: {}, live: null };
      await p5.evaluate((d) => localStorage.setItem('workmate.v1', JSON.stringify(d)), old);
      await p5.reload();
      await p5.waitForSelector('.tabbar');
      const readDb = () => p5.evaluate(() => new Promise((res, rej) => {
        const r = indexedDB.open('workmate', 1);
        r.onsuccess = () => { const g = r.result.transaction('data').objectStore('data').get('state'); g.onsuccess = () => { r.result.close(); res(g.result); }; g.onerror = rej; };
        r.onerror = rej;
      }));
      await p5.waitForFunction(() => new Promise((res) => { const r = indexedDB.open('workmate', 1); r.onsuccess = () => { const g = r.result.transaction('data').objectStore('data').get('state'); g.onsuccess = () => { r.result.close(); res(!!g.result); }; }; }));
      const rec = await readDb();
      assert.deepEqual(JSON.parse(rec.raw).shifts, old.shifts, 'copied into the database unchanged');
      // A change is saved to both copies.
      await p5.evaluate(() => { window.workmate.state().settings.name = 'Sam'; window.workmate.save(); });
      await p5.waitForFunction(() => new Promise((res) => { const r = indexedDB.open('workmate', 1); r.onsuccess = () => { const g = r.result.transaction('data').objectStore('data').get('state'); g.onsuccess = () => { r.result.close(); res(JSON.parse(g.result.raw).settings.name === 'Sam'); }; }; }));
      assert.equal(JSON.parse(await p5.evaluate(() => localStorage.getItem('workmate.v1'))).settings.name, 'Sam');
      // If the old copy disappears, the database copy is used and the old copy is put back.
      await p5.evaluate(() => localStorage.removeItem('workmate.v1'));
      await p5.reload();
      await p5.waitForSelector('.tabbar');
      const st = await p5.evaluate(() => window.workmate.state());
      assert.deepEqual(st.shifts, old.shifts);
      assert.equal(st.settings.name, 'Sam');
      assert.ok(await p5.evaluate(() => localStorage.getItem('workmate.v1')), 'localStorage copy restored');
      await c.close();
    });

    // Google Drive backups, against a pretend Google (no real account or network needed).
    const drive = { files: {}, n: 0, gis: 0 };
    const fakeGoogle = async (c) => {
      await c.route('**/js/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "export const GOOGLE_CLIENT_ID = 'test-client';" }));
      await c.addInitScript(() => {
        window.google = { accounts: { oauth2: {
          initTokenClient: (cfg) => ({ requestAccessToken: () => { window.__gis = (window.__gis || 0) + 1; setTimeout(() => cfg.callback({ access_token: 'tok', expires_in: 3599, scope: cfg.scope })); } }),
          revoke: (t, cb) => cb && cb(),
        } } };
      });
      await c.route('https://www.googleapis.com/**', async (r) => {
        const req = r.request();
        const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
        const json = (o, status = 200) => r.fulfill({ status, headers: { ...cors, 'Content-Type': 'application/json' }, body: JSON.stringify(o) });
        if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
        if (req.headers().authorization !== 'Bearer tok') return json({ error: 'auth' }, 401);
        const url = new URL(req.url());
        const id = url.pathname.split('/files/')[1];
        const list = Object.values(drive.files);
        if (req.method() === 'GET' && !id) {
          const qy = url.searchParams.get('q');
          const parent = /'([^']+)' in parents/.exec(qy)?.[1];
          const files = qy.includes('google-apps.folder') ? list.filter((f) => f.folder) : list.filter((f) => f.parents?.includes(parent));
          return json({ files: files.map(({ id, name, modifiedTime, description }) => ({ id, name, modifiedTime, description })) });
        }
        if (req.method() === 'GET') return r.fulfill({ headers: { ...cors, 'Content-Type': 'application/json' }, body: drive.files[id].body });
        if (req.method() === 'DELETE') { delete drive.files[id]; return r.fulfill({ status: 204, headers: cors }); }
        const raw = req.postData();
        if (req.method() === 'PATCH' && !url.pathname.startsWith('/upload')) { Object.assign(drive.files[id], JSON.parse(raw)); return json({ id }); }
        if (url.pathname === '/drive/v3/files') { const f = { id: `f${++drive.n}`, folder: true, ...JSON.parse(raw) }; drive.files[f.id] = f; return json({ id: f.id }); }
        const parts = raw.split(/--workmate\w+(?:--)?\r?\n?/).filter((x) => x.trim()).map((x) => x.split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, ''));
        const f = id ? drive.files[id] : { id: `f${++drive.n}` };
        Object.assign(f, JSON.parse(parts[0]), { body: parts[1], modifiedTime: new Date().toISOString() });
        drive.files[f.id] = f;
        return json({ id: f.id });
      });
    };
    const backups = () => Object.values(drive.files).filter((f) => !f.folder);
    const dctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'en-GB', timezoneId: 'Europe/London', serviceWorkers: 'block' });
    await fakeGoogle(dctx);
    const dp = await newPage(dctx);
    await dp.clock.install({ time: new Date('2026-12-28T10:00:00Z') });
    const dstate = () => dp.evaluate(() => window.workmate.state());

    await check('after a shift, people not on Drive backups get a one-tap Back up button', async () => {
      const mine = await state();
      await dp.goto(BASE);
      await dp.evaluate((d) => localStorage.setItem('workmate.v1', JSON.stringify(d)), { ...mine, live: null, settings: { ...mine.settings, lastBackup: '2026-12-20T10:00:00Z' } });
      await dp.reload();
      await dp.click(`[data-action=clock-in][data-job="${mine.jobs[0].id}"]`);
      await dp.clock.setFixedTime(new Date('2026-12-28T13:00:00Z'));
      await dp.click('[data-action=clock-out]');
      await dp.click('#sheet form button[type=submit]');
      await dp.waitForSelector('.wrapped [data-action=export-backup]');
      assert.ok(await dp.isVisible('.wrapped [data-action=drive-connect]'), 'offers automatic backups');
      assert.equal(backups().length, 0);
      await dp.click('.wrapped [data-action=close-sheet]');
    });

    await check('connecting Google Drive saves a backup straight away', async () => {
      await dp.click('.tabbar [data-view=settings]');
      await dp.click('[data-action=drive-connect]');
      await dp.click('[data-action=drive-go]');
      await dp.waitForFunction(() => window.workmate.state().settings.drive?.lastAt);
      const files = backups();
      assert.equal(files.length, 1);
      assert.equal(files[0].name, 'workmate-backup-2026-12-28.json');
      assert.equal(JSON.parse(files[0].body).shifts.length, (await dstate()).shifts.length);
      assert.match(await dp.textContent('.safety'), /Backing up to Google Drive/);
      assert.ok(!(await dp.evaluate(() => localStorage.getItem('workmate.v1'))).includes('"tok"'), 'Google pass is not in the saved data or backups');
    });

    await check('finishing a shift backs up to Drive, asking Google again once the pass has run out', async () => {
      await dp.clock.setFixedTime(new Date('2026-12-29T17:00:00Z'));
      await dp.reload();
      const before = await dp.evaluate(() => window.__gis || 0);
      await dp.click('.tabbar [data-view=home]');
      await dp.click(`[data-action=clock-in][data-job="${(await dstate()).jobs[0].id}"]`);
      await dp.clock.setFixedTime(new Date('2026-12-29T21:00:00Z'));
      await dp.click('[data-action=clock-out]');
      await dp.click('#sheet form button[type=submit]');
      await dp.waitForSelector('.wrapped');
      await dp.waitForFunction(() => window.workmate.state().settings.drive.lastAt.startsWith('2026-12-29'));
      assert.equal(await dp.evaluate(() => window.__gis), before + 1, 'Google asked once, from the tap');
      assert.ok(!(await dp.isVisible('.wrapped [data-action=export-backup]')), 'no manual backup button for Drive users');
      const files = backups().map((f) => f.name).sort();
      assert.deepEqual(files, ['workmate-backup-2026-12-28.json', 'workmate-backup-2026-12-29.json']);
      const latest = JSON.parse(backups().find((f) => f.name.endsWith('29.json')).body);
      assert.ok(latest.shifts.some((s) => s.actualEnd?.startsWith('2026-12-29')), 'tonight\'s shift is in the backup');
    });

    await check('only the newest 30 days are kept in Drive', async () => {
      const folder = Object.values(drive.files).find((f) => f.folder).id;
      for (let d = 1; d <= 35; d++) drive.files[`old${d}`] = { id: `old${d}`, name: `workmate-backup-2026-10-${String(d).padStart(2, '0')}.json`, parents: [folder], body: '{}' };
      await dp.click('.wrapped [data-action=close-sheet]');
      await dp.clock.setFixedTime(new Date('2026-12-30T09:00:00Z'));
      await dp.click('.tabbar [data-view=settings]');
      await dp.click('[data-action=drive-backup]');
      await dp.waitForFunction(() => window.workmate.state().settings.drive.lastAt.startsWith('2026-12-30'));
      const names = backups().map((f) => f.name).sort();
      assert.equal(names.length, 30);
      assert.equal(names.at(-1), 'workmate-backup-2026-12-30.json');
      assert.ok(names.includes('workmate-backup-2026-12-28.json'));
    });

    await check('new phone: restore from Google Drive brings everything back', async () => {
      const want = await dstate();
      const nctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'en-GB', timezoneId: 'Europe/London', serviceWorkers: 'block' });
      await fakeGoogle(nctx);
      const np = await newPage(nctx);
      await np.clock.install({ time: new Date('2026-12-30T12:00:00Z') });
      await np.goto(BASE);
      await np.click('.welcome [data-action=drive-restore]');
      await np.click('[data-action=drive-restore-file] >> nth=0');
      await np.waitForSelector('.tabbar');
      await np.waitForFunction(() => window.workmate.state().shifts.length > 0);
      const got = await np.evaluate(() => window.workmate.state());
      assert.equal(got.shifts.length, want.shifts.length);
      assert.deepEqual(got.jobs, want.jobs);
      assert.equal(got.settings.drive.on, true, 'keeps backing up on the new phone');
      await nctx.close();
    });

    await check('stopping Drive backups', async () => {
      await dp.click('[data-action=drive-off]');
      const st = await dstate();
      assert.equal(st.settings.drive.on, false);
      assert.equal(await dp.evaluate(() => localStorage.getItem('workmate.driveToken')), null);
      assert.ok(await dp.isVisible('[data-action=drive-connect]'));
      await dctx.close();
    });

    // "On shift" notification with +1 Delivery and Finish, using the real service worker.
    await check('notification: shows on shift, +1 Delivery and Finish work from it, also with the app closed', async () => {
      // The cut-down headless browser can't show notifications; the full one can.
      const nb = await chromium.launch({ channel: 'chromium' });
      try {
        const c = await nb.newContext({ ...devices['Pixel 7'], locale: 'en-GB', timezoneId: 'Europe/London' });
        await c.grantPermissions(['notifications'], { origin: BASE.replace(/\/$/, '') });
        const np = await newPage(c);
        await np.goto(BASE);
        const now = new Date();
        const start = new Date(now.getTime() - 2 * 36e5);
        const day = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
        const seed = { version: 2, settings: { currency: 'GBP', distanceUnit: 'mi', weekStart: 1 }, jobs: [{ id: 'j', name: "Domino's", profile: 'dominos', delivery: true, rate: 12, perDelivery: 1.5, rateChanges: [], pay: { wage: null } }], templates: [], shifts: [{ id: 'live1', jobId: 'j', date: day, start: '17:00', end: '23:00', breakMins: 0, actualStart: start.toISOString(), delivery: { count: 3, cashTips: 0, cardTips: 0, drops: [] } }], received: {}, live: { shiftId: 'live1' } };
        await np.evaluate((d) => localStorage.setItem('workmate.v1', JSON.stringify(d)), seed);
        await np.reload();
        await np.waitForSelector('.live');
        await np.evaluate(() => navigator.serviceWorker.ready);
        const notes = (tag) => np.evaluate(async (t) => (await (await navigator.serviceWorker.ready).getNotifications({ tag: t })).map((n) => ({ title: n.title, body: n.body, actions: n.actions.map((a) => a.title), data: n.data })), tag);
        await np.evaluate(() => window.workmate.save()); // first save tells the service worker
        await until(np, async () => (await (await navigator.serviceWorker.ready).getNotifications({ tag: 'live-shift' })).length === 1);
        let [n] = await notes('live-shift');
        assert.equal(n.title, "On shift · Domino's");
        assert.match(n.body, /^3 drops · since /);
        assert.ok(!/£/.test(n.body), 'no money amounts on the Lock Screen');
        assert.deepEqual(n.actions, ['+1 Delivery', 'Finish']);
        const sw = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'));
        const press = (action, tag = 'live-shift') => sw.evaluate(async ([a, t]) => {
          const [x] = await self.registration.getNotifications({ tag: t });
          await handleNotice(a, x);
        }, [action, tag]);

        // A redraw that read the data before a shift was saved must not finish last and take the notification away.
        await sw.evaluate(async () => {
          const real = readSaved;
          let first = true;
          readSaved = async () => {
            const r = await real();
            if (!first) return r;
            first = false;
            await new Promise((done) => setTimeout(done, 300)); // slow phone
            return { ...r, st: { ...r.st, live: null } }; // as it was before clocking in
          };
          await Promise.all([refreshNotice(), refreshNotice()]);
          readSaved = real;
        });
        assert.equal((await notes('live-shift')).length, 1, 'the newest redraw wins');

        // +1 Delivery with the app open: counted straight away, notification updated.
        await press('drop');
        await np.waitForFunction(() => window.workmate.state().shifts[0].delivery.count === 4);
        await until(np, async () => (await (await navigator.serviceWorker.ready).getNotifications({ tag: 'live-shift' }))[0]?.body.startsWith('4 drops'));
        assert.equal(await np.textContent('#drop-count'), '4');

        // +1 Delivery twice with the app closed: added when it opens again.
        const url = np.url();
        await np.close();
        await press('drop');
        await press('drop');
        [n] = await sw.evaluate(async () => (await self.registration.getNotifications({ tag: 'live-shift' })).map((x) => ({ body: x.body })));
        assert.match(n.body, /^6 drops/, 'notification counts notes not yet applied');
        let np2 = await newPage(c);
        await np2.goto(url);
        await np2.waitForSelector('.live');
        await np2.waitForFunction(() => window.workmate.state().shifts[0].delivery.count === 6);
        assert.equal(await np2.textContent('#drop-count'), '6');
        await np2.close();

        // Finish with the app closed: clock stops at the tap, "tap to add mileage" opens the wrap-up.
        await press('finish');
        const done = await sw.evaluate(async () => (await self.registration.getNotifications({ tag: 'shift-finished' })).map((x) => ({ title: x.title, body: x.body })));
        assert.equal(done.length, 1);
        assert.match(done[0].title, /^Finished /);
        assert.equal(await sw.evaluate(async () => (await self.registration.getNotifications({ tag: 'live-shift' })).length), 0);
        // A second Finish from an old notification does nothing.
        await sw.evaluate(() => handleNotice('finish', { tag: 'live-shift', data: { shiftId: 'live1' }, close() {} }));
        np2 = await newPage(c);
        await np2.goto(BASE + '?wrap=live1');
        await np2.waitForSelector('#sheet form[data-form=clockout]');
        assert.equal(new URL(np2.url()).search, '', 'link tidied up');
        const st = await np2.evaluate(() => window.workmate.state());
        assert.equal(st.live, null);
        assert.equal(st.shifts[0].wrapPending, true);
        assert.equal(st.shifts[0].delivery.count, 6);
        assert.ok(Math.abs(new Date(st.shifts[0].actualEnd) - Date.now()) < 60e3);
        await np2.click('#sheet form[data-form=clockout] button[type=submit]');
        await until(np2, async () => (await (await navigator.serviceWorker.ready).getNotifications({ tag: 'shift-finished' })).length === 0);
        // Turned off in Settings: no notification on the next shift.
        await np2.keyboard.press('Escape'); // close the shift summary
        await np2.click('.tabbar [data-view=settings]');
        const toggle = np2.locator('[data-change=shift-notice]');
        assert.ok(await toggle.isChecked());
        await toggle.uncheck();
        assert.equal((await np2.evaluate(() => window.workmate.state())).settings.shiftNotice, false);
      } finally {
        await nb.close();
      }
    });

    await check('mileage tax back: an honest estimate, log for HMRC, boxes for other pay and tax paid', async () => {
      const ctxT = await browser.newContext({ ...devices['Pixel 7'], locale: 'en-GB', timezoneId: 'Europe/London', acceptDownloads: true, serviceWorkers: 'block' });
      const pt = await newPage(ctxT);
      await pt.clock.install({ time: new Date('2026-12-20T12:00:00Z') });
      await pt.goto(BASE);
      await pt.evaluate(() => {
        const data = {
          version: 3,
          // Saved by an older version, which asked for a tax rate instead.
          settings: { currency: 'GBP', distanceUnit: 'mi', weekStart: 1, name: 'Sam', taxRate: 21 },
          jobs: [{ id: 'dom', name: "Domino's", color: '#0090ff', rate: 12.76, delivery: true, profile: 'dominos', vehicle: 'moped', vehicleOwner: 'own', perDelivery: 0.5, perMile: 0, farExtra: 0, costPerMile: 0, rateChanges: [], pay: { wage: null } }],
          templates: [],
          shifts: [
            { id: 's1', jobId: 'dom', date: '2026-12-01', start: '17:00', end: '22:00', breakMins: 0, delivery: { count: 10, odoStart: 1000, odoEnd: 1050, cashTips: 0, cardTips: 0 } },
            { id: 's2', jobId: 'dom', date: '2026-12-02', start: '17:00', end: '22:00', breakMins: 0, delivery: { count: 10, miles: 50, cashTips: 0, cardTips: 0 } },
            { id: 's3', jobId: 'dom', date: '2026-12-03', start: '17:00', end: '22:00', breakMins: 0, delivery: { count: 4, cashTips: 0, cardTips: 0 } },
          ],
        };
        localStorage.setItem('workmate.v1', JSON.stringify(data));
        return new Promise((res) => { const r = indexedDB.deleteDatabase('workmate'); r.onsuccess = r.onerror = r.onblocked = res; });
      });
      await pt.reload();
      await pt.click('.tabbar [data-view=stats]');
      const saved = await pt.evaluate(() => window.workmate.state());
      assert.equal(saved.settings.taxRegion, 'scotland', 'a Scottish rate becomes Scotland');
      assert.ok(!('taxRate' in saved.settings));
      assert.equal(saved.shifts.length, 3);
      // 100 moped miles × 24p = £24, minus 20 drops × 50p = £10, so £14 to claim. Three shifts' pay is
      // far under the Personal Allowance, so nothing comes back.
      const row = await pt.textContent('[data-action=mileage-tax].row');
      assert.match(row, /About £0 back from HMRC \(estimate\)/);
      if (SHOTS) { await pt.waitForTimeout(900); await pt.screenshot({ path: path.join(SHOTS, '37-main.png') }); }
      assert.match(row, /about £191\.40, which is under the £12,570/);
      assert.match(row, /100 business miles · 5\.0 miles a drop · 1 shift with no miles/);
      await pt.click('[data-action=mileage-tax].row');
      const sheet = await pt.textContent('#sheet-body');
      assert.match(sheet, /HMRC allows£24\.00/);
      assert.match(sheet, /You can claim tax back on£14\.00/);
      assert.match(sheet, /This is an estimate/);
      assert.ok(await pt.isEnabled('[data-action=mileage-log]'), 'the log still downloads at £0');
      if (SHOTS) { await pt.waitForTimeout(900); await pt.screenshot({ path: path.join(SHOTS, '37-mileage-zero.png') }); }
      assert.match(sheet, /store's postcode/);
      const title = () => pt.textContent('#sheet-body h2');
      const box = async (key, v) => { await pt.fill(`[data-key=${key}]`, v); await pt.dispatchEvent(`[data-key=${key}]`, 'change'); };
      await pt.selectOption('[data-change=tax-region]', 'uk');
      await box('otherPay', '20000');
      assert.match(await title(), /About £2\.80 back/);
      await box('taxPaid', '1.50');
      assert.match(await title(), /About £1\.50 back/);
      assert.match(await pt.textContent('#tax-why'), /can't get back more income tax than you've paid/);
      if (SHOTS) await pt.screenshot({ path: path.join(SHOTS, '37-mileage-tax.png') });
      await pt.check('[data-change=tax-none]');
      assert.match(await title(), /About £0 back/);
      assert.match(await pt.textContent('#tax-why'), /don't pay income tax/);
      await pt.uncheck('[data-change=tax-none]');
      assert.match(await title(), /About £1\.50 back/, 'the boxes are remembered');
      const [dl] = await Promise.all([pt.waitForEvent('download'), pt.click('[data-action=mileage-log]')]);
      assert.equal(dl.suggestedFilename(), 'workmate-mileage-log-2026-27.csv');
      const csv = fs.readFileSync(await dl.path(), 'utf8').split('\n');
      assert.equal(csv.length, 5, 'header, 2 shifts, total, claim');
      assert.match(csv[1], /^2026-12-01,17:00,22:00,Moped\/motorcycle,,,.*10 drops.*,10,1000,1050,50,12,5$/);
      assert.match(csv[4], /^Claim,.*,14,$/);
      // Postcode on the job goes into the log, and the reminder goes.
      await pt.click('#sheet [data-action=edit-job]');
      await pt.fill('[name=storePostcode]', 'ab1 2cd');
      await pt.click('#sheet form button[type=submit]');
      assert.equal((await pt.evaluate(() => window.workmate.state())).jobs[0].storePostcode, 'AB1 2CD');
      // A store moped can't be claimed, so the block goes.
      await pt.evaluate(() => { const st = window.workmate.state(); st.jobs[0].vehicleOwner = 'work'; window.workmate.save(); });
      await pt.reload();
      await pt.click('.tabbar [data-view=stats]');
      assert.equal(await pt.isVisible('[data-action=mileage-tax]'), false);
      await ctxT.close();
    });

    await check('Android app: shift notification, its buttons and share-menu backups', async () => {
      // A stand-in for the app's Android code (WorkMatePlugin.java), recording what the page asks of it.
      const ctxA = await browser.newContext({ ...devices['Pixel 7'], locale: 'en-GB', timezoneId: 'Europe/London' });
      await ctxA.addInitScript(() => {
        // What Android keeps between launches (granted, queued notes, the wrap-up to open) survives a reload.
        const kept = JSON.parse(sessionStorage.getItem('__android') || '{"queue":[],"granted":false,"wrap":null}');
        const fake = (window.__android = { calls: [], listeners: {}, ...kept });
        window.addEventListener('pagehide', () => sessionStorage.setItem('__android', JSON.stringify({ queue: fake.queue, granted: fake.granted, wrap: fake.wrap })));
        window.Capacitor = {
          isNativePlatform: () => true,
          nativePromise: async (plugin, method, opts) => {
            fake.calls.push({ method, opts: JSON.parse(JSON.stringify(opts || {})) });
            if (method === 'noticeState') return { granted: fake.granted, askable: !fake.granted };
            if (method === 'askNotice') return { granted: (fake.granted = true) };
            if (method === 'takeQueued') { const notes = fake.queue; fake.queue = []; return { notes }; }
            if (method === 'takeLaunchWrap') { const shiftId = fake.wrap; fake.wrap = null; return { shiftId }; }
            if (method === 'appInfo') return { versionCode: 3, versionName: '1.0.2' };
            return {};
          },
          nativeCallback: (plugin, method, opts, cb) => { fake.listeners[opts.eventName] = cb; return 'cb'; },
        };
      });
      let published = { versionCode: 3, versionName: '1.0.2', apk: 'https://raw.githubusercontent.com/fartgun/WorkMate/main/app/WorkMate.apk', notes: [] };
      await ctxA.route('https://raw.githubusercontent.com/**', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(published), headers: { 'Access-Control-Allow-Origin': '*' } }));
      const pa = await newPage(ctxA);
      await pa.clock.install({ time: new Date('2026-12-28T18:00:00Z') });
      const calls = (m) => pa.evaluate((m) => window.__android.calls.filter((c) => c.method === m).map((c) => c.opts), m);
      const st = () => pa.evaluate(() => window.workmate.state());
      await pa.goto(BASE);
      await pa.waitForSelector('.welcome');
      assert.ok(await pa.isVisible('[data-action=drive-restore]'), 'can restore from Drive on a new phone');
      assert.equal(await pa.evaluate(() => navigator.serviceWorker.getRegistrations().then((r) => r.length)), 0, 'no offline cache needed in the app');
      await pa.click('.profile-btn[value=dominos]');
      await pa.fill('[name=rate]', '12.76');
      await pa.fill('[name=perDelivery]', '1.80');
      await pa.click('#sheet form button[type=submit]');
      const job = (await st()).jobs[0];

      // First clock-in asks Android for notification permission, then shows the shift.
      await pa.click(`[data-action=clock-in][data-job="${job.id}"]`);
      await pa.waitForFunction(() => window.__android.calls.some((c) => c.method === 'askNotice'));
      await pa.waitForFunction(() => window.__android.calls.some((c) => c.method === 'updateNotice' && c.opts.live));
      await pa.click('.drop-btn');
      await pa.waitForFunction(() => window.__android.calls.filter((c) => c.method === 'updateNotice').pop().opts.live?.drops === 1);
      const live = (await calls('updateNotice')).pop().live;
      const shiftId = (await st()).live.shiftId;
      assert.deepEqual({ ...live, startedAt: typeof live.startedAt }, { shiftId, job: job.name, delivery: true, drops: 1, startedAt: 'number' });

      // +1 Delivery twice on the notification while the app is open: applied straight away.
      await pa.evaluate((id) => {
        window.__android.queue.push({ type: 'drop', at: new Date().toISOString(), shiftId: id, id: 'n1' }, { type: 'drop', at: new Date().toISOString(), shiftId: id, id: 'n2' });
        window.__android.listeners.queued();
      }, shiftId);
      await pa.waitForFunction(() => window.workmate.state().shifts[0].delivery.count === 3);
      // A note for some other shift is ignored.
      await pa.evaluate(() => { window.__android.queue.push({ type: 'drop', at: new Date().toISOString(), shiftId: 'old', id: 'n3' }); window.__android.listeners.queued(); });
      await pa.clock.runFor(500);
      assert.equal((await st()).shifts[0].delivery.count, 3);

      // Finish pressed on the notification while the app was closed; opened from "Finished · tap to add mileage".
      await pa.clock.setFixedTime(new Date('2026-12-28T22:00:00Z'));
      await pa.evaluate((id) => { window.__android.queue.push({ type: 'finish', at: '2026-12-28T21:30:00.000Z', shiftId: id, id: 'n4' }); window.__android.wrap = id; }, shiftId);
      await pa.reload();
      await pa.waitForSelector('#sheet:not([hidden]) form');
      let s = (await st()).shifts[0];
      assert.equal(s.actualEnd, '2026-12-28T21:30:00.000Z', 'clock stopped when Finish was pressed');
      assert.equal((await st()).live, null);
      await pa.waitForFunction(() => { const c = window.__android.calls.filter((c) => c.method === 'updateNotice').pop(); return c && !c.opts.live; });
      assert.deepEqual((await calls('updateNotice')).pop().wrapPending, [shiftId], 'keeps "tap to add mileage" until wrapped up');

      // Backups go through Android's share menu.
      await pa.click('[data-action=close-sheet]');
      await pa.click('.tabbar [data-view=settings]');
      await pa.waitForSelector('[data-action=drive-connect]'); // offered, but off until turned on
      assert.equal((await calls('driveToken')).length, 0, 'Google is not asked until they turn it on');
      assert.match(await pa.textContent('.safety'), /Protected storage/);
      await pa.click('[data-action=export-backup]');
      await pa.waitForFunction(() => window.__android.calls.some((c) => c.method === 'shareFile'));
      const share = (await calls('shareFile'))[0];
      assert.match(share.name, /^workmate-backup-.*\.json$/);
      assert.equal(JSON.parse(share.text).shifts.length, 1);
      assert.ok((await st()).settings.lastBackup, 'marked as backed up');
      await pa.click('[data-action=export-csv-all]');
      await pa.waitForFunction(() => window.__android.calls.some((c) => c.method === 'shareFile' && c.opts.mime === 'text/csv'));

      // Updates: up to date, then a new version is published and "Check for updates" finds it.
      assert.match(await pa.textContent('#main'), /WorkMate 1\.0\.2/);
      assert.equal(await pa.isVisible('text=Get the Android app'), false, 'no download link inside the app');
      await pa.click('[data-action=check-update]');
      await pa.waitForSelector('.toast:has-text("newest version")');
      published = { ...published, versionCode: 4, versionName: '1.0.3', notes: ['Check for updates in the app'] };
      await pa.click('[data-action=check-update]');
      await pa.waitForSelector('#sheet [data-action=install-update]');
      assert.match(await pa.textContent('#sheet-body'), /WorkMate 1\.0\.3[\s\S]*Check for updates in the app/);
      await pa.click('[data-action=install-update]');
      await pa.waitForFunction(() => window.__android.calls.some((c) => c.method === 'installUpdate'));
      assert.equal((await calls('installUpdate'))[0].url, published.apk);
      await pa.click('.tabbar [data-view=home]');
      await pa.waitForSelector('.nudge[data-action=update-sheet]:has-text("WorkMate 1.0.3 is ready")');
      await ctxA.close();
    });

    // The Android app's own Google sign-in (WorkMatePlugin.java), with the same pretend Drive.
    const android = async (time) => {
      const c = await browser.newContext({ ...devices['Pixel 7'], locale: 'en-GB', timezoneId: 'Europe/London' });
      await fakeGoogle(c);
      await c.route('https://raw.githubusercontent.com/**', (r) => r.abort());
      await c.addInitScript(() => {
        delete window.google; // the web sign-in must not be used in the app
        // google: 'ask' (not allowed yet), 'ok' (allowed), 'offline', 'close' (person closes the window)
        const a = (window.__a = { google: sessionStorage.getItem('g') || 'ask', token: 'tok', calls: [], forgot: [], queue: [], cb: {} });
        window.setGoogle = (v) => { a.google = v; sessionStorage.setItem('g', v); };
        window.Capacitor = {
          isNativePlatform: () => true,
          nativePromise: async (plugin, method, opts) => {
            if (method === 'driveToken') {
              a.calls.push(opts);
              if (a.google === 'offline') throw Object.assign(new Error('x'), { code: 'offline' });
              if (a.google === 'broken') throw new Error("Google sign-in didn't work (error 8). It stopped before you picked an account. Google said: <b>test</b>");
              if (a.google === 'close') return opts.tap ? { cancelled: true } : { needsTap: true };
              if (a.google === 'ask') { if (!opts.tap) return { needsTap: true }; window.setGoogle('ok'); }
              return { token: a.token };
            }
            if (method === 'driveForget') { a.forgot.push(opts.token); a.token = 'tok'; return {}; }
            if (method === 'takeQueued') { const notes = a.queue; a.queue = []; return { notes }; }
            if (method === 'noticeState' || method === 'askNotice') return { granted: true };
            return {};
          },
          nativeCallback: (plugin, method, opts, cb) => { a.cb[opts.eventName] = cb; return 'cb'; },
        };
      });
      const page = await newPage(c);
      await page.clock.install({ time: new Date(time) });
      await page.goto(BASE);
      return { c, page, st: () => page.evaluate(() => window.workmate.state()) };
    };
    const seedApp = async (page, shifts = 1, settings = {}) => {
      const list = Array.from({ length: shifts }, (_, i) => ({ id: `s${i}`, jobId: 'j', date: `2026-12-${String(i + 1).padStart(2, '0')}`, start: '17:00', end: '22:00', breakMins: 0, delivery: { count: 5, miles: 20 } }));
      await page.evaluate((d) => localStorage.setItem('workmate.v1', JSON.stringify(d)), { version: 2, settings: { currency: 'GBP', distanceUnit: 'mi', weekStart: 1, ...settings }, jobs: [{ id: 'j', name: 'Test job', color: '#0090ff', profile: 'dominos', delivery: true, rate: 12, perDelivery: 1.5, rateChanges: [], pay: { wage: null } }], templates: [], shifts: list, received: {}, live: null });
      await page.reload();
      await page.waitForSelector('.tabbar');
    };
    const body = (name) => JSON.parse(backups().find((f) => f.name === name).body);
    drive.files = {};

    await check('Android app: connect Drive, then every shift backs up without a share menu', async () => {
      const { c, page, st } = await android('2026-12-28T10:00:00Z');
      await seedApp(page, 1);
      await page.click('.tabbar [data-view=settings]');
      // Closing Google's window changes nothing.
      await page.evaluate(() => window.setGoogle('close'));
      await page.click('[data-action=drive-connect]');
      await page.click('[data-action=drive-go]');
      await page.clock.runFor(300);
      assert.ok(!(await st()).settings.drive?.on);
      // An error stays on screen, with what Google said, and goes on the next try.
      await page.evaluate(() => window.setGoogle('broken'));
      await page.click('[data-action=drive-go]');
      await page.waitForSelector('#drive-error .callout');
      await page.clock.runFor(10000);
      assert.match(await page.textContent('#drive-error'), /error 8.*Google said: <b>test<\/b>/);
      assert.ok(!(await st()).settings.drive?.on);
      await page.evaluate(() => window.setGoogle('ask'));
      await page.click('[data-action=drive-go]');
      await page.waitForFunction(() => window.workmate.state().settings.drive?.lastAt);
      const first = (await page.evaluate(() => window.__a.calls)).filter((x) => x.tap && x.choose);
      assert.equal(first.length, 3, 'connecting lets them choose the Google account');
      assert.deepEqual(backups().map((f) => f.name), ['workmate-backup-app-2026-12-28.json']);
      assert.equal(backups()[0].description, '1 shift');

      // Finish: backed up at once, before the last bits are filled in, and again after.
      await page.clock.setFixedTime(new Date('2026-12-29T17:00:00Z'));
      await page.click('.tabbar [data-view=home]');
      await page.click('[data-action=clock-in]');
      await page.clock.setFixedTime(new Date('2026-12-29T21:00:00Z'));
      await page.click('[data-action=clock-out]');
      await page.waitForFunction(() => window.workmate.state().settings.drive.lastAt.startsWith('2026-12-29') && !window.workmate.state().settings.drive.due);
      assert.equal(body('workmate-backup-app-2026-12-29.json').shifts.length, 2);
      await page.fill('#sheet [name=miles]', '31');
      await page.click('#sheet form button[type=submit]');
      await page.waitForSelector('.toast:has-text("Backed up to Google Drive")');
      assert.ok(body('workmate-backup-app-2026-12-29.json').shifts.some((s) => s.delivery?.miles === 31), 'miles added at the end are in the backup');
      assert.ok(!(await page.isVisible('.wrapped [data-action=export-backup]')), 'no share-menu backup asked for');

      // Finish pressed on the notification.
      await page.click('.wrapped [data-action=close-sheet]');
      await page.clock.setFixedTime(new Date('2026-12-30T17:00:00Z'));
      await page.click('[data-action=clock-in]');
      await page.clock.setFixedTime(new Date('2026-12-30T21:00:00Z'));
      await page.evaluate(() => { window.__a.queue.push({ type: 'finish', at: new Date().toISOString(), shiftId: window.workmate.state().live.shiftId, id: 'n1' }); window.__a.cb.queued(); });
      await page.waitForFunction(() => window.workmate.state().settings.drive.lastAt.startsWith('2026-12-30'));
      assert.equal(body('workmate-backup-app-2026-12-30.json').shifts.length, 3);

      // Google's pass is not saved anywhere on the phone, nor in the backup.
      const saved = await page.evaluate(() => JSON.stringify({ ...localStorage }));
      assert.ok(!/"tok"|driveToken/.test(saved));
      assert.ok(backups().every((f) => !f.body.includes('"tok"')));
      await c.close();
    });

    await check('Android app: no signal keeps the backup due, says so, and sends it later', async () => {
      drive.files = {};
      const { c, page, st } = await android('2026-12-28T17:00:00Z');
      await seedApp(page, 1, { drive: { on: true, lastAt: '2026-12-28T16:00:00.000Z', problem: null } });
      await page.evaluate(() => window.setGoogle('offline'));
      await page.click('[data-action=clock-in]');
      await page.clock.setFixedTime(new Date('2026-12-28T21:00:00Z'));
      await page.click('[data-action=clock-out]');
      await page.click('#sheet form button[type=submit]');
      await page.waitForSelector('.wrapped', { timeout: 5000 });
      await page.waitForFunction(() => window.workmate.state().settings.drive.problem);
      let dr = (await st()).settings.drive;
      assert.ok(dr.due, 'still due');
      assert.equal(backups().length, 0);
      await page.click('.wrapped [data-action=close-sheet]');
      await page.click('.tabbar [data-view=settings]');
      assert.match(await page.textContent('.safety'), /didn't finish[\s\S]*Couldn't reach Google[\s\S]*Last one that worked: .*28 Dec/);
      // Signal comes back, and Android is still holding a pass Google no longer takes.
      await page.evaluate(() => { window.setGoogle('ok'); window.__a.token = 'old'; window.dispatchEvent(new Event('online')); });
      await page.waitForFunction(() => !window.workmate.state().settings.drive.due);
      dr = (await st()).settings.drive;
      assert.equal(dr.problem, null);
      assert.deepEqual(await page.evaluate(() => window.__a.forgot), ['old']);
      assert.equal(body('workmate-backup-app-2026-12-28.json').shifts.length, 2);

      // Google wants them to connect again: the Today screen asks for one tap.
      await page.evaluate(() => window.setGoogle('ask'));
      await page.clock.setFixedTime(new Date('2026-12-29T09:00:00Z'));
      await page.reload();
      await page.waitForSelector('.nudge[data-action=drive-backup]:has-text("connect again")');
      await page.click('.nudge[data-action=drive-backup]');
      await page.waitForFunction(() => window.workmate.state().settings.drive.lastAt.startsWith('2026-12-29'));
      assert.equal(await page.isVisible('.nudge[data-action=drive-backup]'), false);
      await c.close();
    });

    await check('Android app: restore on a new phone from the app or web copies, and never replace a fuller backup', async () => {
      const folder = Object.values(drive.files).find((f) => f.folder).id;
      const data = body('workmate-backup-app-2026-12-29.json');
      drive.files.web = { id: 'web', name: 'workmate-backup-2026-12-27.json', modifiedTime: '2026-12-27T22:00:00Z', parents: [folder], body: JSON.stringify({ ...data, shifts: data.shifts.slice(0, 1) }) };
      // Reinstalled, one new shift, connected without restoring first.
      const a = await android('2026-12-29T12:00:00Z');
      await seedApp(a.page, 1);
      await a.page.click('.tabbar [data-view=settings]');
      await a.page.click('[data-action=drive-connect]');
      await a.page.click('[data-action=drive-go]');
      await a.page.waitForFunction(() => window.workmate.state().settings.drive?.lastAt);
      const kept = backups().find((f) => /^workmate-backup-app-2026-12-29-kept-\d+\.json$/.test(f.name));
      assert.equal(JSON.parse(kept.body).shifts.length, 2, 'the fuller copy is still there');
      await a.c.close();

      const b = await android('2026-12-29T13:00:00Z');
      await b.page.click('.welcome [data-action=drive-restore]');
      await b.page.waitForSelector('[data-action=drive-restore-file]');
      assert.match(await b.page.textContent('#sheet-body'), /Android app[\s\S]*web version/);
      await b.page.click(`[data-action=drive-restore-file][data-id="${kept.id}"]`);
      await b.page.waitForFunction(() => window.workmate.state().shifts.length === 2);
      const got = await b.st();
      assert.deepEqual(got.shifts, data.shifts);
      assert.deepEqual(got.jobs, data.jobs);
      assert.equal(got.settings.drive.on, true);
      await b.c.close();
      const w = await android('2026-12-29T14:00:00Z');
      await w.page.click('.welcome [data-action=drive-restore]');
      await w.page.click('[data-action=drive-restore-file][data-id=web]');
      await w.page.waitForFunction(() => window.workmate.state().shifts.length === 1);
      await w.c.close();
    });

    await check('a backup from before automatic app backups still loads', async () => {
      const { c, page, st } = await android('2026-12-28T10:00:00Z');
      await seedApp(page, 3, { drive: { on: false, lastAt: '2026-12-20T10:00:00.000Z', problem: null } });
      const s = await st();
      assert.equal(s.shifts.length, 3);
      assert.deepEqual(s.settings.drive, { on: false, lastAt: '2026-12-20T10:00:00.000Z', problem: null, due: null, needsTap: false });
      await c.close();
    });

    // Holiday, and all-day shifts that used to count as 24 hours. Opens a backup from before both.
    const hctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'en-GB', timezoneId: 'Europe/London', serviceWorkers: 'block' });
    const hp = await newPage(hctx);
    await hp.clock.install({ time: new Date('2026-08-20T10:00:00Z') });
    const hs = () => hp.evaluate(() => window.workmate.state());
    const hshot = (n) => SHOTS && hp.screenshot({ path: path.join(SHOTS, `${String(step).padStart(2, '0')}-${n}.png`) });
    const oldBackup = {
      app: 'WorkMate', version: 2, settings: { currency: 'GBP', distanceUnit: 'mi', weekStart: 1 },
      jobs: [{ id: 'j', name: 'Test job', color: '#0090ff', profile: '', delivery: false, rate: 10, rateChanges: [], pay: { wage: { type: 'weekly', every: 4, anchor: '2026-08-03', lag: 1 } } }],
      templates: [
        { id: 'al', name: 'Annual leave', icon: 'palm', jobId: 'j', allDay: true, off: true, start: '09:00', end: '17:00', color: '#46a758' },
        { id: 'tr', name: 'Training', icon: 'star', jobId: 'j', allDay: true, off: false, start: '09:00', end: '17:00', color: '#e5484d' },
      ],
      shifts: [
        { id: 'a', jobId: 'j', templateId: 'al', date: '2026-07-06', start: '09:00', end: '17:00', allDay: true, off: true },
        { id: 'b', jobId: 'j', templateId: 'tr', date: '2026-08-10', start: '09:00', end: '17:00', breakMins: 0, allDay: true },
        { id: 'c', jobId: 'j', date: '2026-08-31', start: '09:00', end: '14:00', breakMins: 0 },
      ],
      received: {}, live: null,
    };

    await check('old backup: all-day shifts no longer count as 24 hours, and the app says which moved', async () => {
      await hp.goto(BASE);
      await hp.setInputFiles('#import-file', { name: 'old.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(oldBackup)) });
      await hp.waitForFunction(() => window.workmate.state().shifts.length === 3);
      const s = await hs();
      assert.equal(s.shifts.find((x) => x.id === 'a').holiday, true, 'old annual leave counts as holiday');
      assert.deepEqual(s.holidayPay, []);
      await hp.click('.nudge[data-action=paid-hours]');
      assert.match(await hp.textContent('#sheet-body'), /10 Aug 2026[\s\S]*was 24h, £240\.00/);
      await hshot('paid-hours');
      await hp.fill('[name=h_b]', '7.5');
      await hp.click('#sheet form button[type=submit]');
      await hp.waitForSelector('.nudge[data-action=paid-hours]', { state: 'detached' });
      const b = (await hs()).shifts.find((x) => x.id === 'b');
      assert.equal(b.paidHours, 7.5);
      assert.ok(!('was24' in b));
    });

    await check('holiday: set up, book over the reset date, warnings never block', async () => {
      await hp.click('.tabbar [data-view=calendar]');
      await hp.click('#holiday-block [data-action=holiday-settings]');
      await hp.fill('[name=endDay]', '30');
      await hp.selectOption('[name=endMonth]', '9');
      await hp.fill('[name=allowance]', '10.5');
      await hp.fill('[name=maxRun]', '5');
      await hp.click('[data-action=bl-add]');
      await hp.fill('[name=bl_from]', '2026-09-28');
      await hp.fill('[name=bl_note]', 'Stock take');
      await hshot('holiday-settings');
      await hp.click('#sheet form button[type=submit]');
      await hp.waitForSelector('#holiday-sum');
      assert.match(await hp.textContent('#sheet-body'), /9\.5 days left[\s\S]*Taken1 day[\s\S]*42 days/);
      await hp.click('[data-action=book-leave]');
      await hp.fill('[name=from]', '2026-09-27');
      await hp.fill('[name=to]', '2026-10-03');
      assert.equal(await hp.inputValue('[name=amount]'), '7');
      assert.match(await hp.textContent('#leave-check'), /7 days in one go\. The most is 5[\s\S]*isn't allowed on Mon,? 28 Sept? \(Stock take\)/);
      await hshot('book-leave');
      await hp.click('#sheet form button[type=submit]');
      await hp.waitForSelector('#holiday-sum');
      assert.match(await hp.textContent('#sheet-body'), /5\.5 days left/); // 4 of the 7 are before the reset
      await hshot('holiday');
      assert.equal((await hs()).shifts.filter((x) => x.holiday).length, 8);
      await hp.selectOption('[data-change=holiday-year]', '2027-09-30');
      assert.match(await hp.textContent('#sheet-body'), /7\.5 days left[\s\S]*Carried over/);
      await hp.fill('[name=carry]', '1.5');
      await hp.click('[data-form=carry] button[type=submit]');
      await hp.waitForSelector('#sheet-body:has-text("9 days left")');
      await hp.click('[data-action=edit-leave]');
      await hp.fill('#sheet input[type=number] >> nth=0', '0.5');
      await hp.click('#sheet form button[type=submit]');
      await hp.waitForSelector('#sheet-body:has-text("9.5 days left")');
      await hp.click('[data-action=close-sheet]');
      await hp.click('.tabbar [data-view=home]');
      await hp.waitForSelector('.nudge[data-action=holiday]:has-text("5.5 days of holiday left")');
    });

    await check('holiday pay: lands on a payday after the time off, apart from wages and stats', async () => {
      await hp.click('.tabbar [data-view=stats]');
      await hp.click('[data-action=stats-period][data-p=year]');
      const facts = async () => (await hp.textContent('.facts')).replace(/£[\d.,]+holiday pay, not in the total/, '').trim();
      const before = await facts();
      await hp.click('.tabbar [data-view=pay]');
      await hp.click('[data-action=holiday-pay]');
      assert.equal(await hp.inputValue('[name=payday]'), '2026-08-31');
      await hp.fill('[name=hours]', '14');
      assert.match(await hp.textContent('[data-preview]'), /£140\.00/);
      await hshot('holiday-pay');
      await hp.click('#sheet form button[type=submit]');
      const card = hp.locator('.pay-card', { hasText: 'Holiday pay' });
      await card.waitFor();
      assert.match(await card.textContent(), /£140\.00/);
      assert.match(await hp.textContent('.page-head'), /£215\.00/); // 7.5 hours' wages plus the holiday pay
      await hshot('pay-with-holiday');
      await hp.click('.tabbar [data-view=stats]');
      await hp.waitForSelector('.facts:has-text("holiday pay, not in the total")');
      assert.equal(await facts(), before, 'hours, rate and wages are the same');
      // Fixing the amount to match the payslip.
      await hp.click('.tabbar [data-view=pay]');
      await hp.click('.pay-card [data-action=holiday-pay]');
      await hp.fill('[name=amount]', '131.25');
      await hp.click('#sheet form button[type=submit]');
      await hp.waitForSelector('.pay-card:has-text("£131.25")');
      const s = await hs();
      assert.equal(s.holidayPay.length, 1);
      await hp.reload();
      assert.deepEqual((await hs()).holidayPay, JSON.parse(JSON.stringify(s.holidayPay)));
    });
    await check('holiday pay: each day booked off adds its own, and the pay date can move', async () => {
      const old = await hs();
      assert.deepEqual(old.jobs[0].holiday.dayPay, [], 'nothing appears until a day is given a figure');
      await hp.click('.tabbar [data-view=calendar]');
      await hp.click('#holiday-block [data-action=holiday]');
      await hp.click('#sheet .nudge[data-action=holiday-settings]');
      await hp.fill('[name=dayAmount]', '40');
      if (SHOTS) await hp.locator('[name=dayAmount]').scrollIntoViewIfNeeded();
      await hshot('day-pay-setting');
      await hp.click('#sheet form button[type=submit]');
      await hp.waitForSelector('#holiday-sum');
      await hp.click('[data-action=book-leave]');
      await hp.fill('[name=from]', '2026-08-24');
      await hp.fill('[name=to]', '2026-08-25');
      assert.match(await hp.textContent('#leave-pay'), /£80\.00 on Mon,? 31 Aug/);
      await hshot('book-with-pay');
      await hp.click('#sheet form button[type=submit]');
      await hp.waitForSelector('#sheet-body:has-text("for 2 days off")');
      await hshot('holiday-with-pay');
      await hp.click('[data-action=close-sheet]');
      await hp.click('.tabbar [data-view=pay]');
      const card = hp.locator('.pay-card', { hasText: 'for 2 days off' });
      assert.match(await card.textContent(), /Holiday pay.*£80\.00/s);
      await hshot('pay-by-day');
      // Work pays it a month later.
      await card.locator('[data-action=edit-leave]').click();
      await hp.fill('[name=leavePayOn]', '2026-09-28');
      await hp.click('#sheet form button[type=submit]');
      await hp.waitForSelector('#sheet-body:has-text("due Mon")');
      await hp.reload();
      await hp.waitForFunction(() => window.workmate);
      const s = await hs();
      assert.deepEqual(s.shifts.filter((x) => ['2026-08-24', '2026-08-25'].includes(x.date)).map((x) => x.leavePayOn), ['2026-09-28', '2026-09-28']);
      assert.equal(s.holidayPay.length, old.holidayPay.length, 'nothing extra is typed in');
      await hctx.close();
    });

    await check('add shifts from a file: preview, clash, mark, undo, and the same file twice', async () => {
      const ictx = await browser.newContext({ ...devices['Pixel 7'], locale: 'en-GB', timezoneId: 'Europe/London', acceptDownloads: true, serviceWorkers: 'block' });
      const ip = await newPage(ictx);
      await ip.clock.install({ time: new Date('2026-12-20T12:00:00Z') });
      const is = () => ip.evaluate(() => window.workmate.state());
      const ishot = async (n) => { if (SHOTS) { await ip.waitForTimeout(900); await ip.screenshot({ path: path.join(SHOTS, `import-${n}.png`) }); } };
      await ip.goto(BASE);
      // Saved by an older version, with a shift running now.
      await ip.evaluate(() => {
        localStorage.setItem('workmate.v1', JSON.stringify({
          version: 3, settings: { currency: 'GBP', distanceUnit: 'mi', weekStart: 1, name: 'Sam' },
          jobs: [{ id: 'dom', name: "Domino's", color: '#0090ff', rate: 12, delivery: true, profile: 'dominos', vehicle: 'moped', vehicleOwner: 'own', perDelivery: 0.5, rateChanges: [], pay: { wage: null } }],
          templates: [{ id: 'cl', jobId: 'dom', name: 'Close', icon: 'lock', color: '#0090ff', start: '17:00', end: '23:00' }],
          shifts: [
            { id: 's1', jobId: 'dom', date: '2026-12-01', start: '17:00', end: '22:00', breakMins: 0, delivery: { count: 10, cashTips: 0, cardTips: 0 } },
            { id: 'live', jobId: 'dom', date: '2026-12-20', start: '11:00', end: '16:00', breakMins: 0, actualStart: '2026-12-20T11:00:00.000Z' },
          ],
          live: { shiftId: 'live' },
        }));
        return new Promise((res) => { const r = indexedDB.deleteDatabase('workmate'); r.onsuccess = r.onerror = r.onblocked = res; });
      });
      await ip.reload();
      await ip.waitForFunction(() => window.workmate);
      const start = await is();
      assert.deepEqual([start.shifts.length, start.lastImport], [2, null], 'older data loads with nothing to undo');
      const pick = async (text, name = 'work rota.csv') => {
        await ip.click('.tabbar [data-view=settings]');
        await ip.click('[data-action=add-file]');
        await ip.setInputFiles('#add-file', { name, mimeType: 'text/csv', buffer: Buffer.from(text) });
        await ip.waitForSelector('[data-action=imp-go]');
      };
      await ip.click('.tabbar [data-view=settings]');
      await ip.click('[data-action=add-file]');
      await ishot('start');
      const [dl] = await Promise.all([ip.waitForEvent('download'), ip.click('[data-action=csv-template]')]);
      assert.match(fs.readFileSync(await dl.path(), 'utf8'), /^Date,Job,Shift type,Start,End,Break \(min\)/);
      await ip.click('#sheet [data-action=close-sheet]');
      await ip.waitForSelector('#sheet', { state: 'hidden' });

      const file = ['Date,Job,Shift type,Start,End,Break (min),Deliveries,Cash tips', '2026-12-01,Dominos,,17:00,22:00,,12,4.50', '02/12/2026,Dominos,Close,17:00,00:30,,8,', '2026-12-03,Dominos,Late,17:00,22:00,,,', '2026-12-20,Dominos,,11:00,16:00,,,', 'soon,Dominos,,17:00,22:00,,,'].join('\n');
      await pick(file);
      assert.ok(await ip.isDisabled('[data-action=imp-go]'), 'waits for an answer about "Late"');
      await ip.selectOption('[data-change=imp-type]', 'none');
      const table = await ip.textContent('#imp-counts');
      assert.match(table, /New shifts2.*Already there0.*Clash with yours1.*Can't be added2/s);
      assert.match(await ip.textContent('#imp-bad'), /Line 6.*Line 5.*shift you're on now/s);
      await ishot('preview');
      assert.equal((await is()).shifts.length, 2, 'nothing saved yet');
      await ip.locator('.clash label', { hasText: 'Fill blanks' }).click();
      if (SHOTS) await ip.locator('.clash').scrollIntoViewIfNeeded();
      await ishot('clash');
      assert.match(await ip.textContent('[data-action=imp-go]'), /Add 2 shifts and change 1/);
      await ip.click('[data-action=imp-go]');
      await until(ip, async () => window.workmate.state().shifts.length === 4);
      let s = await is();
      const s1 = s.shifts.find((x) => x.id === 's1');
      assert.deepEqual([s1.delivery.count, s1.delivery.cashTips], [10, 4.5], 'only the blank was filled');
      assert.deepEqual(s.shifts.find((x) => x.id === 'live'), start.shifts.find((x) => x.id === 'live'), 'the running shift is untouched');
      assert.deepEqual(s.live, { shiftId: 'live' });
      assert.equal(s.jobs.length, 1);

      // Again: nothing new. Then undo from Settings, which survives a reload.
      await ip.reload();
      await ip.waitForFunction(() => window.workmate);
      await pick(file);
      await ip.selectOption('[data-change=imp-type]', 'none');
      assert.match(await ip.textContent('#imp-counts'), /New shifts0.*Already there2/s);
      assert.ok(await ip.isDisabled('[data-action=imp-go]'));
      await ip.click('#sheet .btn[data-action=close-sheet]');
      await ip.waitForSelector('#sheet', { state: 'hidden' });
      await ip.click('.tabbar [data-view=stats]');
      await ip.click('[data-p=all]');
      await ishot('list');
      const added = s.shifts.find((x) => x.date === '2026-12-02');
      await ip.click(`[data-action=edit-shift][data-id="${added.id}"]`);
      assert.match(await ip.textContent('#shift-source'), /Added from work rota\.csv on 20 Dec 2026/);
      await ip.click('#sheet .sheet-close');
      await ip.waitForSelector('#sheet', { state: 'hidden' });
      await ip.click('.tabbar [data-view=settings]');
      await ip.click('[data-action=undo-import]');
      await until(ip, async () => window.workmate.state().shifts.length === 2);
      s = await is();
      assert.deepEqual(s.shifts, start.shifts, 'back exactly as it was');
      assert.equal(await ip.isVisible('[data-action=undo-import]'), false);
      await ip.click('[data-action=safety-copies]');
      await ip.waitForSelector('text=Before adding shifts from a file');
      await ictx.close();
    });

    await check('light mode renders', async () => {
      await p.emulateMedia({ colorScheme: 'light' });
      await tab('home');
      await shot('light-today');
      await p.emulateMedia({ colorScheme: 'dark' });
    });

    await check('no errors anywhere in the run', async () => {
      assert.deepEqual(errors, []);
    });
  } catch {
    // failure already reported
  } finally {
    await browser.close();
    server.close();
    console.log(process.exitCode ? '\nFAILED' : `\nAll ${step} checks passed`);
  }
})();
