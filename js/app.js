import { state, update, save, onChange, onSaved, takeQueued, jobById, templateById, shiftById, replaceAll, problems, snapshot, listSnapshots, restoreSnapshot, requestPersist } from './store.js';
import { addDrop, finishLive, applyQueued, newDelivery } from './actions.js';
import { noticeSupported, noticeAllowed, noticeUnasked, askForNotice, refreshNotice, loadNoticeState } from './notify.js';
import { isNative, onNative, nativeTakeQueued, nativeTakeLaunchWrap, nativeShareFile } from './native.js';
import { shiftPay, shiftTimes, summarize, shiftsBetween, isWorked, dayKeys, deliveryMiles, ratesOn, fuelCostPerUnit } from './calc.js';
import { periodsBetween, payStreams, periodAmount, streamKey, streamLabel, SCHEDULE_TYPES, defaultSchedule } from './pay.js';
import { SHIFT_ICONS, iconSvg, typeIcon, typeLetter } from './icons.js';
import { shiftsCsv, shiftsIcs, backupJson, backupName, driveBackupName, mileageLogCsv } from './exporters.js';
import { checkForUpdate, updateReady, appVersion, installUpdate, APK_URL } from './update.js';
import { mileageRelief, taxYearOf, taxYearLabel, YEARS_BACK, claimable } from './tax.js';
import { driveAvailable, loadGoogle, getToken, forgetToken, listBackups, uploadBackup, downloadBackup, parseBackupName } from './drive.js';
import {
  uid, esc, dateKey, parseKey, todayKey, addDays, addMonths, startOfWeek, atTime, hhmm,
  fmtTime, fmtDate, fmtHours, fmtDuration, num, round2, weekdayNames, download, COLORS,
} from './util.js';

const $main = document.getElementById('main');
const $sheet = document.getElementById('sheet');
const $sheetBody = document.getElementById('sheet-body');
const $toast = document.getElementById('toast');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

const ui = {
  view: 'home',
  calMonth: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  paint: null,
  statsPeriod: 'week',
  statsOffset: 0,
  statsJob: 'all',
};

// ---------- formatting ----------
const money = (n) => {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: state.settings.currency }).format(n || 0);
  } catch {
    return (n || 0).toFixed(2);
  }
};
const moneyRound = (n) => {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: state.settings.currency, maximumFractionDigits: 0 }).format(n || 0);
  } catch {
    return Math.round(n || 0).toString();
  }
};
const unit = () => state.settings.distanceUnit;
const jobsById = () => Object.fromEntries(state.jobs.map((j) => [j.id, j]));
const jobColor = (s) => templateById(s.templateId)?.color || jobById(s.jobId)?.color || '#8a8174';
const tipLabel = (job) => job?.appTipLabel || 'Card / app';
const timeRange = (s) => {
  const { start, end } = shiftTimes(s);
  return `${fmtTime(start)} – ${s.actualStart && !s.actualEnd ? 'now' : fmtTime(end)}`;
};
const liveShift = () => (state.live ? shiftById(state.live.shiftId) : null);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const daysUntil = (key) => Math.round((parseKey(key) - parseKey(todayKey())) / 864e5);
const whenLabel = (key) => {
  const n = daysUntil(key);
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n > 1 && n < 7) return `in ${n} days`;
  if (n < 0) return fmtDate(parseKey(key));
  return `in ${n} days`;
};
const countUp = (value, fmt = 'money') => `<span data-count="${value}" data-fmt="${fmt}">${fmt === 'money' ? money(value) : fmt === 'round' ? moneyRound(value) : value}</span>`;

// ---------- icons (hand-drawn set, stroke 2) ----------
const ICONS = {
  flame: '<path d="M12 3c1 3 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5.2 1.5 1 2.5 2 2.5 0-3-1-5 1-8z"/>',
  coin: '<circle cx="12" cy="12" r="8"/><path d="M14.5 9.5A2.5 2.5 0 0 0 12 8c-1.5 0-2.5.8-2.5 2s1 1.6 2.5 2 2.5.8 2.5 2-1 2-2.5 2a2.5 2.5 0 0 1-2.5-1.5M12 6.5V8M12 16v1.5"/>',
  pen: '<path d="M4 20l4-1 11-11-3-3L5 16z"/><path d="M14 6l3 3"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 20h8"/>',
};
const icon = (n, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;

// ---------- rendering ----------
const VIEWS = { home: viewHome, calendar: viewCalendar, pay: viewPay, stats: viewStats, settings: viewSettings };
function render(animate = false) {
  $main.classList.toggle('enter', animate);
  $main.innerHTML = VIEWS[ui.view]();
  document.querySelectorAll('.tabbar [data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === ui.view));
  tick();
  if (animate) runCountUps();
}
onChange(() => render(false));

function go(view) {
  const run = () => {
    ui.view = view;
    if (view !== 'calendar') ui.paint = null;
    render(true);
    window.scrollTo(0, 0);
  };
  if (document.startViewTransition && !reduceMotion) document.startViewTransition(run);
  else run();
}

function runCountUps() {
  if (reduceMotion) return;
  document.querySelectorAll('[data-count]').forEach((el) => {
    const target = Number(el.dataset.count);
    const fmt = el.dataset.fmt;
    if (!target) return;
    const t0 = performance.now();
    const dur = 700;
    const f = (v) => (fmt === 'money' ? money(v) : fmt === 'round' ? moneyRound(v) : Math.round(v));
    const step = (t) => {
      const k = Math.min(1, (t - t0) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      el.textContent = f(target * e);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

function tick() {
  const s = liveShift();
  document.querySelectorAll('[data-elapsed]').forEach((el) => {
    el.textContent = fmtDuration(Date.now() - new Date(el.dataset.elapsed));
  });
  if (s) {
    const p = shiftPay(s, jobById(s.jobId));
    document.querySelectorAll('[data-live-earned]').forEach((el) => (el.textContent = money(p.total)));
  }
}
setInterval(tick, 1000);

function shiftRow(s, { showDate = true } = {}) {
  const job = jobById(s.jobId);
  const tpl = templateById(s.templateId);
  const p = shiftPay(s, job);
  const worked = isWorked(s);
  const d = parseKey(s.date);
  const live = s.actualStart && !s.actualEnd;
  const sub = [s.allDay ? 'All day' : timeRange(s), state.jobs.length > 1 ? job?.name : null, job?.delivery && worked ? plural(p.deliveries, 'drop') : null].filter(Boolean).join(' · ');
  return `<button class="row" data-action="edit-shift" data-id="${s.id}" style="--c:${jobColor(s)}">
    ${showDate ? `<span class="datebox"><b>${d.getDate()}</b><small>${d.toLocaleDateString(undefined, { weekday: 'short' })}</small></span>` : '<span class="tick"></span>'}
    <span class="grow"><span class="title">${esc(tpl?.name || job?.name || 'Shift')}${live ? ' <span class="tag live-tag">live</span>' : ''}</span><span class="sub">${esc(sub)}</span></span>
    ${s.off ? `<span class="type-ic sm">${typeIcon(tpl)}</span>` : `<span class="amt ${worked ? '' : 'planned'}">${money(p.total)}<small>${fmtHours(p.hours)}</small></span>`}
  </button>`;
}

// ---------- derived data ----------
function needsDetails() {
  const now = new Date();
  const cutoff = dateKey(addDays(now, -21));
  return state.shifts
    .filter((s) => !s.off && jobById(s.jobId)?.delivery && s.date >= cutoff && !(s.actualStart && !s.actualEnd) && !s.logged && !s.actualEnd)
    .filter((s) => shiftTimes(s).end < now && !num(s.delivery?.count))
    .sort((a, b) => a.date.localeCompare(b.date));
}

function weekStreak() {
  const ws = state.settings.weekStart;
  const weeks = new Set(state.shifts.filter((s) => isWorked(s)).map((s) => dateKey(startOfWeek(parseKey(s.date), ws))));
  let w = startOfWeek(new Date(), ws);
  if (!weeks.has(dateKey(w))) w = addDays(w, -7); // this week not started yet – don't break the streak
  let n = 0;
  while (weeks.has(dateKey(w))) {
    n++;
    w = addDays(w, -7);
  }
  return n;
}

function payItems(fromKey, toKey) {
  const items = [];
  for (const job of state.jobs) {
    for (const stream of payStreams(job)) {
      for (const period of periodsBetween(stream.schedule, parseKey(fromKey), parseKey(toKey))) {
        items.push({ stream, period, amt: periodAmount(stream, period, state.shifts), key: streamKey(stream, period) });
      }
    }
  }
  return items.sort((a, b) => a.period.payday.localeCompare(b.period.payday));
}

const hasPaySetup = () => state.jobs.some((j) => payStreams(j).length);

// ---------- HOME ----------
function greeting() {
  const h = new Date().getHours();
  const part = h < 5 ? 'Late one' : h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : 'Evening';
  const name = state.settings.name?.trim();
  return `${part}${name ? `, ${esc(name)}` : ''}.`;
}

function viewHome() {
  if (!state.jobs.length) return viewWelcome();
  const live = liveShift();
  const ws = startOfWeek(new Date(), state.settings.weekStart);
  const weekShifts = shiftsBetween(state.shifts, dateKey(ws), dateKey(addDays(ws, 6)));
  const sum = summarize(weekShifts.filter((s) => isWorked(s)), jobsById());
  const goal = num(state.settings.weeklyGoal);
  const streak = weekStreak();

  let html = `<header class="page-head">
    <p class="eyebrow">${fmtDate(new Date(), { weekday: 'long', day: 'numeric', month: 'long' })}</p>
    <h1>${greeting()}</h1>
  </header>`;

  // Week strip
  html += `<section class="week-strip" data-action="go" data-view="stats">
    <div class="ws-top">
      <div><span class="ws-amt">${countUp(sum.total, 'round')}</span><span class="ws-of">${goal ? ` of ${moneyRound(goal)}` : ' this week'}</span></div>
      ${streak >= 2 ? `<span class="streak">${icon('flame')}${streak}-week streak</span>` : ''}
    </div>
    ${goal ? `<div class="meter"><i style="width:${Math.min(100, (sum.total / goal) * 100)}%"></i></div>` : ''}
    <div class="ws-facts"><span>${fmtHours(sum.hours)}</span>${state.jobs.some((j) => j.delivery) ? `<span>${plural(sum.deliveries, 'drop')}</span><span>${money(sum.tips)} tips</span>` : `<span>${plural(sum.shifts, 'shift')}</span>`}</div>
  </section>`;

  // Nudge for shifts missing their numbers
  const missing = needsDetails();
  if (missing.length && !live) {
    const s = missing[missing.length - 1];
    html += `<button class="nudge" data-action="quick-fill" data-id="${s.id}">
      ${icon('pen')}
      <span class="grow"><b>${missing.length === 1 ? 'One shift needs its numbers' : `${missing.length} shifts need their numbers`}</b><small>${fmtDate(parseKey(s.date))} · takes 10 seconds</small></span>
      ${icon('arrow')}
    </button>`;
  }

  const unwrapped = state.shifts.filter((x) => x.wrapPending && x.actualEnd).sort((a, b) => b.actualEnd.localeCompare(a.actualEnd))[0];
  if (unwrapped && !live) {
    html += `<button class="nudge" data-action="wrap-up" data-id="${unwrapped.id}">
      ${icon('pen')}
      <span class="grow"><b>Add your mileage</b><small>${fmtDate(parseKey(unwrapped.date))} · distance${farOnFor(jobById(unwrapped.jobId)) ? ', far drops' : ''} and tips</small></span>
      ${icon('arrow')}
    </button>`;
  }

  const upd = updateReady();
  if (upd && !live) {
    html += `<button class="nudge subtle" data-action="update-sheet">${icon('arrow')}<span class="grow"><b>WorkMate ${esc(upd.versionName)} is ready</b><small>Tap to see what's new and update</small></span>${icon('arrow')}</button>`;
  }

  if (backupDue() && !live) {
    html += driveOn()
      ? `<button class="nudge subtle" data-action="drive-backup">${icon('coin')}<span class="grow"><b>Tap to back up to Google Drive</b><small>${state.settings.drive.lastAt ? `Last saved ${fmtDate(new Date(state.settings.drive.lastAt))}` : 'Not saved there yet'}. ${isNative ? esc(state.settings.drive.problem || '') : 'Google needs a quick tap now and then.'}</small></span>${icon('arrow')}</button>`
      : `<button class="nudge subtle" data-action="export-backup">${icon('coin')}<span class="grow"><b>${state.settings.lastBackup ? 'Time for a backup' : 'Back up your shifts'}</b><small>Save a copy to Google Drive in two taps</small></span>${icon('arrow')}</button>`;
  }
  html += live ? liveCard(live) : startCard();

  // Next payday
  if (hasPaySetup()) {
    const next = payItems(todayKey(), dateKey(addDays(new Date(), 70))).filter((x) => x.amt.worked + x.amt.planned > 0).slice(0, 2);
    if (next.length) {
      html += `<section class="pay-peek" data-action="go" data-view="pay">
        ${next.map((x) => `<div><p class="eyebrow">${esc(streamLabel(x.stream))} · ${whenLabel(x.period.payday)}</p><b>${money(x.amt.worked)}</b>${x.amt.planned ? `<small>+${moneyRound(x.amt.planned)} planned</small>` : ''}</div>`).join('')}
      </section>`;
    }
  } else if (state.shifts.length > 2) {
    html += `<button class="nudge subtle" data-action="edit-job" data-id="${state.jobs[0].id}" data-focus="pay">${icon('coin')}<span class="grow"><b>Know when you get paid</b><small>Set your paydays to see what's coming in</small></span>${icon('arrow')}</button>`;
  }

  const now = new Date();
  const upcoming = state.shifts
    .filter((s) => !s.actualStart && shiftTimes(s).start > now)
    .sort((a, b) => shiftTimes(a).start - shiftTimes(b).start)
    .slice(0, 5);
  html += `<section class="block"><div class="block-head"><h2>Coming up</h2><button class="link" data-action="new-shift">Add shift</button></div>
    ${upcoming.length ? upcoming.map((s) => shiftRow(s)).join('') : '<p class="empty">Nothing on the rota. Add shifts from the calendar.</p>'}
  </section>`;
  return html;
}

function viewWelcome() {
  return `<section class="welcome">
    <div class="mark big">${document.getElementById('brand-mark').innerHTML}</div>
    <h1>Work<span>Mate</span></h1>
    <p>Your rota, your pay, your tips. All in one place, and it's all yours: nothing leaves this phone.</p>
    <form data-form="welcome">
      ${field('What should I call you?', `<input name="name" placeholder="Your name" autocomplete="given-name" value="${esc(state.settings.name || '')}">`)}
      <p class="fine center">What kind of work is it?</p>
      ${OFFERED.map((x, i) => `<button class="profile-btn${i ? '' : ' primary'}" name="preset" value="${x.key}"><b>${esc(x.name)}</b><small>${esc(x.sub)}</small></button>`).join('')}
    </form>
    ${driveAvailable() ? '<button class="link center-link" data-action="drive-restore">Restore from Google Drive</button>' : ''}
    <button class="link center-link" data-action="import">Restore from a backup file</button>
  </section>`;
}

function startCard() {
  const today = todayKey();
  const now = new Date();
  const candidates = state.shifts
    .filter((s) => !s.actualStart && !s.off && !s.allDay && (s.date === today || s.date === dateKey(addDays(now, -1))))
    .filter((s) => shiftTimes(s).end > now)
    .sort((a, b) => shiftTimes(a).start - shiftTimes(b).start);
  const first = candidates[0];
  return `<section class="start">
    ${first ? `<button class="go-btn" data-action="clock-in" data-id="${first.id}">
        <span class="go-label">Start shift</span>
        <span class="go-sub">${esc(templateById(first.templateId)?.name || jobById(first.jobId)?.name)} · ${timeRange(first)}</span>
      </button>` : ''}
    <div class="start-alt">
      ${state.jobs.map((j) => `<button class="${first ? 'chip-btn' : 'go-btn'}" data-action="clock-in" data-job="${j.id}" style="--c:${j.color}">
        ${first ? `Start ${esc(j.name)} off-rota` : `<span class="go-label">Start shift</span><span class="go-sub">${esc(j.name)} · now</span>`}
      </button>`).join('')}
    </div>
  </section>`;
}

function liveCard(s) {
  const job = jobById(s.jobId);
  const d = s.delivery || {};
  const p = shiftPay(s, job);
  const drops = (d.drops || []).slice(-4).reverse();
  return `<section class="live">
    <div class="live-top"><span class="pulse"></span>On shift<span class="live-since">since ${fmtTime(new Date(s.actualStart))}</span></div>
    <div class="live-numbers">
      <div class="timer" data-elapsed="${s.actualStart}">0:00:00</div>
      <div class="earned"><b data-live-earned>${money(p.total)}</b><small>earned so far</small></div>
    </div>
    ${job?.delivery ? `
      <button class="drop-btn" data-action="drop">
        <span class="drop-count" id="drop-count">${num(d.count)}</span>
        <span class="drop-label">${num(d.count) ? 'Tap after each drop' : 'Tap after your first drop'}</span>
        <span class="drop-plus">+1</span>
      </button>
      <div class="live-actions">
        <button data-action="tip"><b>${money(p.tips)}</b><small>Add tip</small></button>
        ${hasOdo(job) ? `<button data-action="odo"><b>${d.odoStart ? esc(d.odoStart) : '—'}</b><small>Odometer</small></button>` : ''}
        <button data-action="undo-drop" ${num(d.count) ? '' : 'disabled'}><b>↶</b><small>Undo</small></button>
      </div>
      ${drops.length ? `<ol class="drop-log">${drops.map((x, i) => `<li><span>Drop ${num(d.count) - i}</span><span>${fmtTime(new Date(x.at))}</span><span class="${x.tip ? 'tipped' : ''}">${x.tip ? `+${money(x.tip)} ${x.tipType === 'cash' ? 'cash' : esc(tipLabel(job))}` : '·'}</span></li>`).join('')}</ol>` : ''}
    ` : ''}
    <div class="live-foot">
      <button class="btn ghost" data-action="edit-shift" data-id="${s.id}">Edit</button>
      <button class="btn stop" data-action="clock-out">Finish shift</button>
    </div>
  </section>`;
}

// ---------- CALENDAR ----------
function viewCalendar() {
  const m = ui.calMonth;
  const ws = state.settings.weekStart;
  const gridStart = startOfWeek(m, ws);
  const today = todayKey();
  const byDate = {};
  for (const s of state.shifts) (byDate[s.date] ||= []).push(s);
  Object.values(byDate).forEach((arr) => arr.sort((a, b) => shiftTimes(a).start - shiftTimes(b).start));
  const paydays = new Set(payItems(dateKey(gridStart), dateKey(addDays(gridStart, 42))).map((x) => x.period.payday));

  let cells = '';
  for (let i = 0; i < 42; i++) {
    const d = addDays(gridStart, i);
    if (i === 35 && d.getMonth() !== m.getMonth()) break;
    const k = dateKey(d);
    const list = byDate[k] || [];
    cells += `<button class="cal-cell${d.getMonth() !== m.getMonth() ? ' dim' : ''}${k === today ? ' today' : ''}${k < today ? ' past' : ''}${d.getDay() === 0 || d.getDay() === 6 ? ' wkend' : ''}" data-action="day" data-date="${k}">
      <span class="dnum">${d.getDate()}${paydays.has(k) ? '<i class="payday" title="Payday">£</i>' : ''}</span>
      ${list.slice(0, 3).map((s) => pill(s)).join('')}
    </button>`;
  }

  const monthShifts = shiftsBetween(state.shifts, dateKey(m), dateKey(addDays(addMonths(m, 1), -1)));
  const sum = summarize(monthShifts, jobsById());

  return `<header class="page-head row-head">
      <button class="nav-btn" data-action="cal-move" data-n="-1" aria-label="Previous month">‹</button>
      <button class="month-title" data-action="cal-today"><span class="eyebrow">${m.getFullYear()}</span>${m.toLocaleDateString(undefined, { month: 'long' })}</button>
      <button class="nav-btn" data-action="cal-move" data-n="1" aria-label="Next month">›</button>
    </header>
    <div class="paint-bar">
      ${state.templates.map((t) => `<button class="chip${ui.paint === t.id ? ' on' : ''}" style="--c:${t.color || jobById(t.jobId)?.color}" data-action="paint" data-id="${t.id}">${chipIcon(t)}${esc(t.name)}</button>`).join('')}
      <button class="chip add" data-action="new-template">+ Shift type</button>
    </div>
    ${ui.paint ? `<p class="hint">Tap days to add or remove <b>${esc(templateById(ui.paint)?.name)}</b>. Tap the chip again when you're done.</p>` : state.templates.length ? '' : '<p class="hint">Make a shift type (like "Close 5–11") and you can drop it onto days with one tap.</p>'}
    <div class="cal-grid${ui.paint ? ' painting' : ''}">
      ${weekdayNames(ws, 'narrow').map((w) => `<span class="wd">${w}</span>`).join('')}
      ${cells}
    </div>
    <div class="month-sum">
      <div><b>${sum.shifts}</b><small>shifts</small></div>
      <div><b>${fmtHours(sum.hours)}</b><small>hours</small></div>
      <div><b>${moneyRound(sum.wage + sum.mileagePay)}</b><small>pay</small></div>
      <div><b>${moneyRound(sum.tips)}</b><small>tips</small></div>
    </div>
    <p class="fine">Includes planned shifts. <i class="payday">£</i> marks a payday.</p>
    <button class="btn ghost block" data-action="sync-calendar">Send shifts to phone calendar</button>`;
}

function pill(s) {
  const t = templateById(s.templateId);
  const label = t?.short || (s.allDay ? t?.name || 'All day' : fmtShort(s));
  // A letter only helps when the pill shows a time; next to the type's own name or label it would repeat it.
  const icon = t && (SHIFT_ICONS[t.icon] || label !== t.short && label !== t.name) ? typeIcon(t) : '';
  return `<span class="pill" style="--c:${jobColor(s)}">${icon}<span>${esc(label)}</span></span>`;
}
const chipIcon = (t) => typeIcon(t) || '<i></i>';

const fmtShort = (s) => {
  return hhmm(shiftTimes(s).start);
};

function openDay(key) {
  const list = state.shifts.filter((s) => s.date === key).sort((a, b) => shiftTimes(a).start - shiftTimes(b).start);
  const pays = payItems(key, key);
  openSheet(`<p class="eyebrow">${parseKey(key).getFullYear()}</p><h2>${fmtDate(parseKey(key), { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
    ${pays.map((x) => `<p class="pay-note">${icon('coin')} Payday: ${esc(streamLabel(x.stream))} · ${money(x.amt.worked + x.amt.planned)}</p>`).join('')}
    ${list.length ? list.map((s) => shiftRow(s, { showDate: false })).join('') : '<p class="empty">Day off.</p>'}
    ${state.templates.length ? `<div class="chip-wrap">${state.templates.map((t) => `<button class="chip" style="--c:${t.color || jobById(t.jobId)?.color}" data-action="add-template-shift" data-id="${t.id}" data-date="${key}">${chipIcon(t)}${esc(t.name)}</button>`).join('')}</div>` : ''}
    <button class="btn block" data-action="new-shift" data-date="${key}">Custom shift</button>`);
}

function calendarSheet() {
  const last = state.settings.lastCalendarExport;
  const changed = last ? state.shifts.filter((s) => s.date >= todayKey()).length : 0;
  openSheet(`<p class="eyebrow">Phone calendar</p><h2>Put shifts in your calendar</h2>
    <p>WorkMate makes a calendar file of your upcoming shifts. Open it and your phone adds them to Google or Samsung Calendar, <b>with reminders</b> set by each shift type.</p>
    <ol class="steps"><li>Tap <b>Send shifts</b> below.</li><li>Open the downloaded file and pick your calendar app.</li><li>Choose which calendar to add them to, then <b>Import</b>/<b>Save</b>.</li></ol>
    <p class="fine">Tip: in Google Calendar, make a separate calendar called "Work" and import into that. If your rota changes, delete that calendar's old shifts and send them again.${last ? ` Last sent ${fmtDate(new Date(last))}.` : ''}</p>
    ${field('Reminder for shifts without a shift type', `<select data-change="setting" data-key="reminder">${reminderOptions(state.settings.reminder ?? '60')}</select>`)}
    <button class="btn primary block" data-action="do-export-ics">Send shifts${changed ? ` (${changed} upcoming)` : ''}</button>`);
}

// ---------- rota links ----------
// A link like  …/#add=<base64 JSON>  adds a week of shifts. JSON: { s: [[date, start, finishCode], …] }
const FINISH_TYPES = {
  r: { name: 'Rush', end: '21:00', icon: 'zap', color: '#f76b15' },
  l: { name: 'Late', end: '23:00', icon: 'moon', color: '#3e63dd' },
  close: { name: 'Close', end: '00:00', icon: 'lock', color: '#e5484d' },
};

function decodeRotaLink() {
  const m = location.hash.match(/^#add=([\w-]+)/);
  if (!m) return null;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(escape(atob(b64 + '==='.slice((b64.length + 3) % 4))));
    const data = JSON.parse(json);
    if (!Array.isArray(data.s)) throw new Error();
    return data.s.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r[0]) && /^\d{1,2}:\d{2}$/.test(r[1]));
  } catch {
    toast("That rota link didn't work. Ask for a fresh one.");
    return null;
  }
}

function typeForCode(code) {
  const key = String(code || '').trim().toLowerCase();
  const def = FINISH_TYPES[{ rush: 'r', late: 'l', c: 'close' }[key] || key];
  if (!def) return null;
  const ck = Object.keys(FINISH_TYPES).find((k) => FINISH_TYPES[k] === def);
  return state.templates.find((t) => t.rotaCode === ck) || { ...def, rotaCode: ck, isNew: true };
}

function rotaImportSheet(rows) {
  if (!state.jobs.length) return toast('Set up your job first, then open the rota link again.');
  const job = state.jobs.find(isDominos) || state.jobs.find((j) => j.delivery) || state.jobs[0];
  const items = rows.map(([date, start, code], i) => {
    const t = typeForCode(code);
    const dup = state.shifts.some((s) => s.date === date && s.start === start.padStart(5, '0') && s.jobId === job.id);
    return { i, date, start: start.padStart(5, '0'), code, t, dup };
  });
  ui.pendingRota = { items, jobId: job.id };
  const fresh = items.filter((x) => !x.dup).length;
  openSheet(`<p class="eyebrow">From your rota</p><h2>Add ${plural(fresh, 'shift')}?</h2>
    <form data-form="rota">
      ${items.map((x) => `<label class="rota-line${x.dup ? ' dup' : ''}">
        <input type="checkbox" name="pick" value="${x.i}" ${x.dup ? '' : 'checked'}>
        <span class="datebox" style="--c:${x.t?.color || job.color}"><b>${parseKey(x.date).getDate()}</b><small>${parseKey(x.date).toLocaleDateString(undefined, { weekday: 'short' })}</small></span>
        <span class="grow"><b>${x.start}${x.code ? ` → ${esc(x.code)}` : ''}</b><small>${x.dup ? 'already on your rota' : x.t ? `${esc(x.t.name)} · usually done by ${x.t.end}` : 'finish not given'}</small></span>
        ${x.t ? `<span class="type-ic sm" style="--c:${x.t.color}">${typeIcon(x.t)}</span>` : ''}
      </label>`).join('')}
      <p class="fine">Finish times are only a guess for planning your pay. Your real hours come from clocking in and out. You can change the guesses in You → Shift types.</p>
      <button class="btn primary block" type="submit">Add to my rota</button>
    </form>`);
}

function togglePaint(key, cell) {
  const t = templateById(ui.paint);
  if (!t) return;
  const existing = state.shifts.find((s) => s.date === key && s.templateId === t.id);
  if (existing) {
    if (existing.actualStart || num(existing.delivery?.count)) return toast('That shift has logged numbers. Open the day to delete it.');
    update((st) => (st.shifts = st.shifts.filter((s) => s !== existing)));
  } else {
    update((st) => st.shifts.push(shiftFromTemplate(t, key)));
    navigator.vibrate?.(10);
  }
  document.querySelector(`[data-date="${key}"]`)?.classList.add('pop');
}

const shiftFromTemplate = (t, date) => ({ id: uid(), jobId: t.jobId, templateId: t.id, date, start: t.start, end: t.end, breakMins: num(t.breakMins), ...(t.allDay ? { allDay: true } : {}), ...(t.off ? { off: true } : {}) });

// ---------- PAY ----------
function viewPay() {
  if (!hasPaySetup()) {
    return `<header class="page-head"><p class="eyebrow">Pay</p><h1>When's it landing?</h1></header>
      <section class="block">
        <p>Tell WorkMate how each job pays and it'll show what's coming on each payday, and what you should have got on past ones.</p>
        <p class="muted">For example: wages every 4 weeks on a Monday, mileage weekly on a Wednesday.</p>
        ${state.jobs.map((j) => `<button class="btn primary block" data-action="edit-job" data-id="${j.id}" data-focus="pay">Set paydays for ${esc(j.name)}</button>`).join('') || '<p class="muted">Add a job first.</p>'}
      </section>`;
  }
  const today = todayKey();
  const upcoming = payItems(today, dateKey(addDays(new Date(), 63)));
  const past = payItems(dateKey(addDays(new Date(), -150)), dateKey(addDays(new Date(), -1))).reverse().filter((x) => x.amt.worked > 0 || state.received?.[x.key] !== undefined);
  const next = upcoming.find((x) => x.amt.worked + x.amt.planned > 0) || upcoming[0];
  const sameDay = next ? upcoming.filter((x) => x.period.payday === next.period.payday) : [];
  const nextTotal = sameDay.reduce((a, x) => a + x.amt.worked, 0);
  const nextPlanned = sameDay.reduce((a, x) => a + x.amt.planned, 0);

  const card = (x, isPast) => {
    const got = state.received?.[x.key];
    const diff = got !== undefined ? round2(got - x.amt.worked) : null;
    return `<article class="pay-card" style="--c:${x.stream.job.color}">
      <div class="pc-head">
        <span class="datebox"><b>${parseKey(x.period.payday).getDate()}</b><small>${parseKey(x.period.payday).toLocaleDateString(undefined, { month: 'short' })}</small></span>
        <span class="grow"><b>${esc(streamLabel(x.stream))}</b><small>${state.jobs.length > 1 ? `${esc(x.stream.job.name)} · ` : ''}work ${fmtDate(parseKey(x.period.start), { day: 'numeric', month: 'short' })} – ${fmtDate(parseKey(x.period.end), { day: 'numeric', month: 'short' })}</small></span>
        <span class="amt">${money(x.amt.worked)}${!isPast && x.amt.planned ? `<small>+${moneyRound(x.amt.planned)} planned</small>` : `<small>${fmtHours(x.amt.hours)}${x.amt.deliveries ? ` · ${x.amt.deliveries} drops` : ''}</small>`}</span>
      </div>
      ${isPast ? `<label class="got">Actually got <input type="number" inputmode="decimal" step="0.01" placeholder="${round2(x.amt.worked)}" value="${got ?? ''}" data-change="received" data-key="${x.key}">
        ${diff === null ? '' : Math.abs(diff) < 0.01 ? '<span class="tag ok">spot on</span>' : `<span class="tag ${diff < 0 ? 'bad' : 'ok'}">${diff > 0 ? '+' : ''}${money(diff)}</span>`}</label>` : ''}
    </article>`;
  };

  return `<header class="page-head"><p class="eyebrow">Next payday · ${next ? whenLabel(next.period.payday) : '—'}</p>
      <h1 class="hero-money">${countUp(nextTotal)}</h1>
      <p class="muted">${next ? `${fmtDate(parseKey(next.period.payday), { weekday: 'long', day: 'numeric', month: 'long' })} · ${sameDay.map((x) => esc(streamLabel(x.stream))).join(' & ')}` : ''}${nextPlanned ? `<br>+ ${money(nextPlanned)} more if you work your planned shifts` : ''}</p>
    </header>
    <section class="block"><div class="block-head"><h2>Coming in</h2></div>
      ${upcoming.slice(0, 8).map((x) => card(x, false)).join('')}
    </section>
    ${past.length ? `<section class="block"><div class="block-head"><h2>Already paid</h2></div>
      <p class="fine">Pop in what actually landed in your bank to check you were paid right.</p>
      ${past.slice(0, 12).map((x) => card(x, true)).join('')}
    </section>` : ''}
    <p class="fine">Amounts are before tax and NI, worked out from your shifts. Cash tips aren't included because you already have them.</p>
    <div class="center-link">${state.jobs.map((j) => `<button class="link" data-action="edit-job" data-id="${j.id}" data-focus="pay">Pay settings${state.jobs.length > 1 ? ` · ${esc(j.name)}` : ''}</button>`).join('')}</div>`;
}

// ---------- STATS ----------
function statsRange() {
  const now = new Date();
  const o = ui.statsOffset;
  switch (ui.statsPeriod) {
    case 'week': {
      const s = addDays(startOfWeek(now, state.settings.weekStart), 7 * o);
      return { from: s, to: addDays(s, 6), label: `${fmtDate(s, { day: 'numeric', month: 'short' })} – ${fmtDate(addDays(s, 6), { day: 'numeric', month: 'short' })}` };
    }
    case 'month': {
      const s = addMonths(new Date(now.getFullYear(), now.getMonth(), 1), o);
      return { from: s, to: addDays(addMonths(s, 1), -1), label: s.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) };
    }
    case 'tax': {
      // UK tax year: 6 April to 5 April
      const y0 = now < new Date(now.getFullYear(), 3, 6) ? now.getFullYear() - 1 : now.getFullYear();
      const y = y0 + o;
      return { from: new Date(y, 3, 6), to: new Date(y + 1, 3, 5), label: `Tax year ${y}/${String(y + 1).slice(2)}` };
    }
    case 'year': {
      const y = now.getFullYear() + o;
      return { from: new Date(y, 0, 1), to: new Date(y, 11, 31), label: String(y) };
    }
    default: {
      const keys = state.shifts.map((s) => s.date).sort();
      return { from: keys.length ? parseKey(keys[0]) : now, to: now, label: 'All time' };
    }
  }
}

function records(excludeId) {
  const r = { drops: 0, tips: 0, total: 0, perHour: 0, lifetimeDrops: 0 };
  for (const s of state.shifts) {
    if (s.id === excludeId || !isWorked(s)) continue;
    const p = shiftPay(s, jobById(s.jobId));
    r.lifetimeDrops += p.deliveries;
    r.drops = Math.max(r.drops, p.deliveries);
    r.tips = Math.max(r.tips, p.tips);
    r.total = Math.max(r.total, p.total);
    if (p.hours >= 2) r.perHour = Math.max(r.perHour, p.total / p.hours);
  }
  return r;
}

function viewStats() {
  const { from, to, label } = statsRange();
  const fromK = dateKey(from), toK = dateKey(to);
  const jobsMap = jobsById();
  let inRange = shiftsBetween(state.shifts, fromK, toK);
  if (ui.statsJob !== 'all') inRange = inRange.filter((s) => s.jobId === ui.statsJob);
  const worked = inRange.filter((s) => isWorked(s));
  const sum = summarize(worked, jobsMap);
  const hasDelivery = worked.some((s) => jobsMap[s.jobId]?.delivery);
  const appLabel = tipLabel(state.jobs.find((j) => j.delivery));

  let buckets;
  if (ui.statsPeriod === 'week' || ui.statsPeriod === 'month') {
    buckets = dayKeys(fromK, toK).map((k) => ({ label: ui.statsPeriod === 'week' ? parseKey(k).toLocaleDateString(undefined, { weekday: 'narrow' }) : String(parseKey(k).getDate()), long: fmtDate(parseKey(k)), match: (s) => s.date === k }));
  } else {
    const months = [];
    for (let d = new Date(from.getFullYear(), from.getMonth(), 1); d <= to; d = addMonths(d, 1)) months.push(new Date(d));
    buckets = months.map((d) => {
      const prefix = dateKey(d).slice(0, 7);
      return { label: d.toLocaleDateString(undefined, { month: 'narrow' }), long: d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }), match: (s) => s.date.startsWith(prefix) };
    });
  }
  buckets.forEach((b) => (b.sum = summarize(worked.filter(b.match), jobsMap)));
  const max = Math.max(1, ...buckets.map((b) => b.sum.total));
  const showEvery = buckets.length > 16 ? Math.ceil(buckets.length / 8) : 1;

  const chart = `<section class="chart" aria-label="Earnings chart">
      <div class="legend"><span><i class="k-pay"></i>Pay</span><span><i class="k-tips"></i>Tips</span></div>
      <div class="bars">
        ${buckets.map((b, i) => {
          const pay = b.sum.wage + b.sum.mileagePay;
          const tip = b.sum.tips;
          return `<button class="bar" data-action="bar-tip" data-tip="${esc(`${b.long}: ${money(b.sum.total)} · ${money(pay)} pay${tip ? ` + ${money(tip)} tips` : ''} · ${fmtHours(b.sum.hours)}`)}" aria-label="${esc(b.long)} ${money(b.sum.total)}">
            <span class="stack" style="height:${(b.sum.total / max) * 100}%">${tip ? `<span class="seg tips" style="flex:${tip}"></span>` : ''}${pay ? `<span class="seg pay" style="flex:${pay}"></span>` : ''}</span>
            <span class="bl">${i % showEvery === 0 ? b.label : ''}</span>
          </button>`;
        }).join('')}
      </div>
      <p class="readout" id="bar-readout">Tap a bar for the details</p>
    </section>`;

  let weekdayTable = '';
  if (worked.length >= 3) {
    const rows = weekdayNames(state.settings.weekStart, 'short').map((n, i) => {
      const dow = (i + state.settings.weekStart) % 7;
      return { n, ss: summarize(worked.filter((s) => parseKey(s.date).getDay() === dow), jobsMap) };
    }).filter((r) => r.ss.shifts);
    const best = rows.reduce((a, r) => (r.ss.perHour > (a?.ss.perHour || 0) ? r : a), null);
    weekdayTable = `<section class="block"><div class="block-head"><h2>Best nights</h2></div>
      ${best ? `<p class="callout">${icon('trophy')} <span><b>${best.n}</b> pays best: ${money(best.ss.perHour)}/hr all in</span></p>` : ''}
      <table class="tbl"><thead><tr><th></th><th>Shifts</th><th>Avg</th><th>Per hr</th>${hasDelivery ? '<th>Tip/drop</th>' : ''}</tr></thead>
      <tbody>${rows.map(({ n, ss }) => `<tr class="${ss === best?.ss ? 'best' : ''}"><td>${n}</td><td>${ss.shifts}</td><td>${moneyRound(ss.total / ss.shifts)}</td><td>${ss.perHour ? money(ss.perHour) : '–'}</td>${hasDelivery ? `<td>${ss.deliveries ? money(ss.perDelivery) : '–'}</td>` : ''}</tr>`).join('')}</tbody></table></section>`;
  }

  const periods = [['week', 'Week'], ['month', 'Month'], ['tax', 'Tax yr'], ['year', 'Year'], ['all', 'All']];
  return `<div class="seg-ctl">${periods.map(([k, l]) => `<button class="${ui.statsPeriod === k ? 'on' : ''}" data-action="stats-period" data-p="${k}">${l}</button>`).join('')}</div>
    <header class="page-head row-head">
      ${ui.statsPeriod !== 'all' ? '<button class="nav-btn" data-action="stats-move" data-n="-1" aria-label="Previous">‹</button>' : '<span></span>'}
      <div class="center"><p class="eyebrow">${label}</p><h1 class="hero-money">${countUp(sum.total)}</h1></div>
      ${ui.statsPeriod !== 'all' ? '<button class="nav-btn" data-action="stats-move" data-n="1" aria-label="Next">›</button>' : '<span></span>'}
    </header>
    ${state.jobs.length > 1 ? `<select class="job-filter" data-change="stats-job"><option value="all">All jobs</option>${state.jobs.map((j) => `<option value="${j.id}" ${ui.statsJob === j.id ? 'selected' : ''}>${esc(j.name)}</option>`).join('')}</select>` : ''}
    <div class="facts">
      <div><b>${sum.perHour ? money(sum.perHour) : '–'}</b><small>per hour, all in</small></div>
      <div><b>${fmtHours(sum.hours)}</b><small>${plural(sum.shifts, 'shift')}</small></div>
      <div><b>${money(sum.wage)}</b><small>wages</small></div>
      ${hasDelivery ? `<div><b>${money(sum.mileagePay)}</b><small>mileage pay</small></div>` : ''}
    </div>
    ${chart}
    ${hasDelivery ? `<section class="block"><div class="block-head"><h2>On the road</h2></div>
      <div class="facts">
        <div><b>${sum.deliveries}</b><small>drops</small></div>
        <div><b>${sum.deliveriesPerHour ? sum.deliveriesPerHour.toFixed(1) : '–'}</b><small>drops an hour</small></div>
        <div><b>${money(sum.tips)}</b><small>tips · ${money(sum.perDelivery)} a drop</small></div>
        <div><b>${money(sum.cashTips)} / ${money(sum.cardTips)}</b><small>cash / ${esc(appLabel)}</small></div>
        ${sum.miles ? `<div><b>${round2(sum.miles)} ${unit()}</b><small>driven</small></div><div><b>${money(sum.net)}</b><small>after ~${money(sum.fuelCost)} fuel</small></div>` : ''}
      </div></section>` : ''}
    ${mileageTaxBlock(dateKey(to > new Date() ? new Date() : to))}
    ${weekdayTable}
    <section class="block"><div class="block-head"><h2>Shifts</h2><button class="link" data-action="export-csv">Export CSV</button></div>
      ${inRange.length ? [...inRange].sort((a, b) => shiftTimes(b).start - shiftTimes(a).start).map((s) => shiftRow(s)).join('') : '<p class="empty">No shifts in this period.</p>'}
    </section>`;
}

// ---------- APP UPDATES ----------
const onAndroidWeb = () => !isNative && /Android/i.test(navigator.userAgent);

function appSection() {
  if (onAndroidWeb()) {
    return `<section class="block"><div class="block-head"><h2>Android app</h2></div>
      <p class="fine">The app version adds a shift notification with a +1 Drop button you can tap without opening WorkMate. Your data doesn't move over by itself: tap <b>Back up now</b> below first, then <b>Restore from a backup file</b> in the app.</p>
      <a class="btn block" href="${APK_URL}" download="WorkMate.apk">Get the Android app</a>
    </section>`;
  }
  if (!isNative) return '';
  const v = appVersion();
  const upd = updateReady();
  return `<section class="block"><div class="block-head"><h2>App</h2></div>
    <p class="fine">WorkMate ${v ? esc(v.versionName) : ''}${upd ? ` · <b>${esc(upd.versionName)} is ready</b>` : ''}</p>
    ${upd ? '<button class="btn primary block" data-action="update-sheet">See what\'s new and update</button>' : '<button class="btn block" data-action="check-update">Check for updates</button>'}
  </section>`;
}

function updateSheet() {
  const upd = updateReady();
  if (!upd) return;
  const notes = Array.isArray(upd.notes) ? upd.notes : [];
  openSheet(`<p class="eyebrow">Update</p><h2>WorkMate ${esc(upd.versionName)}</h2>
    ${notes.length ? `<ul class="steps">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
    <p class="fine">Your shifts and settings stay as they are.${state.live ? " You're on shift: it's safe to update, your shift keeps running." : ''} Android will ask you to confirm the install.</p>
    <button class="btn primary block" data-action="install-update">Update now</button>`);
}

function checkForUpdateQuietly() {
  if (!isNative) return;
  checkForUpdate().then((u) => { if (u && ['home', 'settings'].includes(ui.view)) render(); }).catch(() => {});
}

// ---------- MILEAGE TAX RELIEF ----------
// UK employees using their own vehicle can claim tax back on HMRC's approved rate per business mile,
// minus what work pays towards mileage (see js/tax.js). Shown for UK settings only.
const ukMiles = () => state.settings.currency === 'GBP' && (state.settings.distanceUnit || 'mi') === 'mi';
const taxRate = () => num(state.settings.taxRate ?? 20);

function mileageTaxBlock(dayKey) {
  if (!ukMiles() || !state.jobs.some(claimable)) return '';
  const year = taxYearOf(dayKey);
  const r = mileageRelief(state.shifts, jobsById(), year, { taxRate: taxRate() });
  if (!r.rows.length && !r.noMiles) return '';
  return `<section class="block"><div class="block-head"><h2>Mileage tax back</h2><button class="link" data-action="mileage-tax" data-year="${year}">Details</button></div>
    <button class="row" data-action="mileage-tax" data-year="${year}"><span class="grow"><span class="title">${r.taxBack >= 0.005 ? `About ${money(r.taxBack)} back from HMRC` : 'Nothing to claim yet'}</span><span class="sub">Tax year ${taxYearLabel(year)} · ${round2(r.miles)} business miles${r.milesPerDrop ? ` · ${r.milesPerDrop.toFixed(1)} miles a drop` : ''}${r.noMiles ? ` · ${plural(r.noMiles, 'shift')} with no miles` : ''}</span></span><span class="chev">›</span></button>
  </section>`;
}

function mileageTaxSheet(year) {
  ui.taxYear = year;
  const jm = jobsById();
  const r = mileageRelief(state.shifts, jm, year, { taxRate: taxRate() });
  const thisYear = taxYearOf(todayKey());
  const years = [];
  for (let y = thisYear; y >= thisYear - YEARS_BACK; y--) years.push(y);
  const noPostcode = state.jobs.filter((j) => claimable(j) && !j.storePostcode);
  const rates = [[20, '20% (basic rate)'], [40, '40% (higher rate)'], [19, '19% (Scotland, starter)'], [21, '21% (Scotland, intermediate)'], [42, '42% (Scotland, higher)']];
  openSheet(`<p class="eyebrow">Mileage tax back</p><h2>${r.taxBack >= 0.005 ? `About ${money(r.taxBack)}` : 'Nothing to claim yet'}</h2>
    <div class="two">
      ${field('Tax year', `<select data-change="mileage-year">${years.map((y) => `<option value="${y}" ${y === year ? 'selected' : ''}>${taxYearLabel(y)}${y === thisYear ? ' (this one)' : ''}</option>`).join('')}</select>`)}
      ${field('Your tax rate', `<select data-change="tax-rate">${rates.map(([v, l]) => `<option value="${v}" ${taxRate() === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
    </div>
    <table class="tbl"><tbody>
      <tr><td>Business miles</td><td>${round2(r.miles)}</td></tr>
      <tr><td>HMRC allows</td><td>${money(r.approved)}</td></tr>
      <tr><td>Work paid towards mileage</td><td>− ${money(r.paid)}</td></tr>
      <tr class="best"><td>You can claim</td><td>${money(r.claim)}</td></tr>
      <tr><td>Tax back at ${taxRate()}%</td><td><b>${money(r.taxBack)}</b></td></tr>
    </tbody></table>
    <p class="fine">HMRC's rate per business mile: cars ${year >= 2026 ? '55p' : '45p'} for the first 10,000 miles then 25p, mopeds and motorcycles 24p, bicycles 20p. Your per-drop mileage pay counts against it. Only your own vehicle counts.${r.workVehicleMiles ? ` ${round2(r.workVehicleMiles)} miles on a vehicle from work don't count.` : ''}</p>
    ${r.noMiles ? `<p class="callout">${icon('arrow')} <span>${plural(r.noMiles, 'shift')} this tax year ${r.noMiles === 1 ? 'has' : 'have'} no miles, so ${r.noMiles === 1 ? "it isn't" : "they aren't"} counted. Open ${r.noMiles === 1 ? 'it' : 'each one'} from your shifts list and add the miles.</span></p>` : ''}
    ${noPostcode.length ? `<p class="callout">${icon('arrow')} <span>HMRC asks for the start and end postcode of each journey. Add your store's postcode to ${noPostcode.map((j) => `<button class="link" data-action="edit-job" data-id="${j.id}">${esc(j.name)}</button>`).join(', ')}.</span></p>` : ''}
    <button class="btn primary block" data-action="mileage-log" data-year="${year}" ${r.rows.length ? '' : 'disabled'}>Mileage log for HMRC (CSV)</button>
    <h3 class="form-sec">How to claim</h3>
    <ol class="steps">
      <li>Download the mileage log above and keep it. HMRC can ask to see it.</li>
      <li>Claim on GOV.UK: search "claim tax relief for your job expenses", choose vehicles, and enter the business miles and the mileage allowance your work paid.</li>
      <li>If you fill in a Self Assessment tax return, claim on that instead.</li>
      <li>You can claim for this tax year and the 4 before it.</li>
    </ol>
    <p class="fine">Commuting from home to the store doesn't count, so start the odometer at the store. This is a guide, not tax advice: check your payslip for the mileage you were paid.</p>`);
}

// ---------- SETTINGS ----------
function viewSettings() {
  const st = state.settings;
  const currencies = ['GBP', 'USD', 'EUR', 'AUD', 'NZD', 'CAD', 'INR', 'ZAR'];
  if (!currencies.includes(st.currency)) currencies.unshift(st.currency);
  const r = records();
  return `<header class="page-head"><p class="eyebrow">Settings</p><h1>${esc(st.name?.trim() || 'You')}</h1>
      ${r.lifetimeDrops ? `<p class="muted">${r.lifetimeDrops.toLocaleString()} deliveries logged · best night ${money(r.total)}</p>` : ''}</header>
    <section class="block"><div class="block-head"><h2>Jobs</h2><button class="link" data-action="pick-profile">Add job</button></div>
      ${state.jobs.map((j) => {
        const rt = ratesOn(j, todayKey());
        return `<button class="row" data-action="edit-job" data-id="${j.id}" style="--c:${j.color}"><span class="tick"></span><span class="grow"><span class="title">${esc(j.name)}</span><span class="sub">${esc(profileName(j))} · ${money(rt.rate)}/hr${j.delivery ? ` · ${money(rt.perDelivery)} a drop · ${(VEHICLES.find((v) => v[0] === (j.vehicle || 'car')) || VEHICLES[0])[1].toLowerCase()}${j.vehicleOwner === 'work' ? ' (work’s)' : ''}` : ''}${payStreams(j).length ? ' · paydays set' : ''}</span></span><span class="chev">›</span></button>`;
      }).join('') || '<p class="empty">No jobs yet.</p>'}
    </section>
    <section class="block"><div class="block-head"><h2>Shift types</h2><button class="link" data-action="new-template">Add</button></div>
      ${state.templates.map((t) => `<button class="row" data-action="edit-template" data-id="${t.id}" style="--c:${t.color || jobById(t.jobId)?.color}"><span class="type-ic">${typeIcon(t)}</span><span class="grow"><span class="title">${esc(t.name)}</span><span class="sub">${t.allDay ? 'All day' : `${t.start}–${t.end}${num(t.breakMins) ? ` · ${t.breakMins}m break` : ''}`}${t.off ? ' · not paid work' : ''}${t.reminder && t.reminder !== 'none' ? ' · reminder' : ''}</span></span><span class="chev">›</span></button>`).join('') || '<p class="empty">Reusable shifts like "Close 17:00–23:00". Drop them onto the calendar in one tap.</p>'}
    </section>
    <section class="block"><div class="block-head"><h2>You</h2></div>
      ${field('Name', `<input data-change="setting" data-key="name" value="${esc(st.name || '')}" placeholder="Your name">`)}
      ${field('Weekly target (optional)', `<input data-change="setting" data-key="weeklyGoal" type="number" inputmode="decimal" value="${esc(st.weeklyGoal ?? '')}" placeholder="e.g. 300">`)}
      <div class="two">
        ${field('Currency', `<select data-change="setting" data-key="currency">${currencies.map((c) => `<option ${c === st.currency ? 'selected' : ''}>${c}</option>`).join('')}</select>`)}
        ${field('Distance', `<select data-change="setting" data-key="distanceUnit"><option value="mi" ${st.distanceUnit === 'mi' ? 'selected' : ''}>Miles</option><option value="km" ${st.distanceUnit === 'km' ? 'selected' : ''}>Kilometres</option></select>`)}
      </div>
      ${field('Week starts on', `<select data-change="setting" data-key="weekStart">${[1, 0, 6].map((d) => `<option value="${d}" ${st.weekStart === d ? 'selected' : ''}>${weekdayNames(d, 'long')[0]}</option>`).join('')}</select>`)}
      ${noticeSupported() ? `<label class="toggle"><input type="checkbox" data-change="shift-notice" ${st.shiftNotice !== false && noticeAllowed() ? 'checked' : ''}> "On shift" notification with +1 Delivery and Finish buttons</label>
        ${!noticeAllowed() && !noticeUnasked() ? '<p class="muted">Notifications are blocked for WorkMate. Allow them in your phone settings to use this.</p>' : ''}` : ''}
    </section>
    ${appSection()}
    <section class="block"><div class="block-head"><h2>Your data</h2></div>
      <button class="row" data-action="privacy"><span class="grow"><span class="title">Your privacy</span><span class="sub">Your shifts and pay stay on this phone. Nobody else sees them.</span></span><span class="chev">›</span></button>
      <div class="safety">
        <p><b>${ui.persisted ? '✓ Protected storage' : '• Normal storage'}</b><small>${ui.persisted ? "Your phone won't clear this to free up space." : 'Install the app to your home screen for protected storage.'}</small></p>
        <p><b>${st.lastBackup ? `✓ Backed up ${fmtDate(new Date(st.lastBackup))}` : '! Never backed up'}</b><small>A backup is a file you keep somewhere else, like Google Drive. It's what saves you if the phone is lost or Chrome's data is cleared.</small></p>
        ${driveAvailable() ? driveStatus() : ''}
      </div>
      ${driveAvailable() ? (driveOn()
        ? '<button class="btn primary block" data-action="drive-backup">Back up to Google Drive now</button><button class="btn block" data-action="drive-restore">Restore from Google Drive</button><button class="btn block" data-action="export-backup">Save a backup file</button>'
        : '<button class="btn primary block" data-action="drive-connect">Back up automatically to Google Drive</button><button class="btn block" data-action="export-backup">Back up now (file)</button>')
      : '<button class="btn primary block" data-action="export-backup">Back up now</button>'}
      <button class="btn block" data-action="safety-copies">Safety copies (last 14 days)</button>
      <button class="btn block" data-action="import">Restore a backup file</button>
      ${driveOn() ? '<button class="link center-link" data-action="drive-off">Stop Google Drive backups</button>' : ''}
      <button class="btn block" data-action="export-ics">Add shifts to phone calendar</button>
      <button class="btn block" data-action="export-csv-all">Export all shifts (CSV)</button>
      <button class="btn danger-ghost block" data-action="reset">Erase everything</button>
    </section>`;
}

// ---------- backups ----------
async function backupNow() {
  const json = backupJson();
  const name = backupName();
  const mark = () => update((st) => (st.settings.lastBackup = new Date().toISOString()));
  if (isNative) {
    // Android's share menu: save it to Drive or Files, or send it to yourself.
    try {
      await nativeShareFile(name, json, 'application/json', 'Save your WorkMate backup');
      mark();
    } catch (e) {
      alert(e.message || "Couldn't make the backup file");
    }
    return;
  }
  try {
    const file = new File([json], name, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: 'WorkMate backup' });
      mark();
      toast('Backed up');
      return;
    }
  } catch (e) {
    if (e?.name === 'AbortError') return; // closed the share sheet
  }
  download(name, json, 'application/json');
  mark();
  toast('Backup saved to Downloads');
}

function backupDue() {
  if (state.shifts.filter((s) => isWorked(s)).length < (isNative && driveOn() ? 1 : 5)) return false;
  if (isNative && driveOn()) {
    // The app can back up by itself, so only ask for a tap when Google needs one or it has been failing for a day.
    const { due, needsTap } = state.settings.drive;
    if (needsTap || (due && Date.now() - new Date(due) > 864e5)) return true;
  }
  const last = driveOn() ? state.settings.drive.lastAt : state.settings.lastBackup;
  return !last || Date.now() - new Date(last) > (driveOn() ? 3 : 14) * 864e5;
}

// After a shift, people not on Drive backups get a one-tap reminder if their last backup is over a day old.
const backupStale = () => !state.settings.lastBackup || Date.now() - new Date(state.settings.lastBackup) > 864e5;

// ---------- Google Drive backups ----------
// Each driver's backups go to their own Google Drive. WorkMate can only save while it's open, so it
// backs up when a shift is finished (a tap, so Google can show its sign-in window if it needs to)
// and quietly whenever the app is opened while Google still trusts it (about an hour after a tap).
// The Android app can get a new pass without a tap, so there a backup is marked as due when a shift
// finishes and is tried again whenever the app is open, until one works.
const driveOn = () => driveAvailable() && !!state.settings.drive?.on;
let driveBusy = false;

function driveStatus() {
  const d = state.settings.drive || {};
  if (!d.on) return `<p><b>• Google Drive backups off</b><small>Turn on to save a copy to your own Google Drive after every shift. Only you can see it.</small></p>`;
  const last = d.lastAt ? `${fmtDate(new Date(d.lastAt))} at ${fmtTime(new Date(d.lastAt))}` : null;
  if (d.problem) return `<p><b>! Google Drive backup didn't finish</b><small>${esc(d.problem)} ${last ? `Last one that worked: ${last}.` : 'None has worked yet.'}</small></p>`;
  return `<p><b>✓ Backing up to Google Drive</b><small>${last ? `Last saved ${last}` : 'Not saved yet'}, in the "WorkMate backups" folder in your Drive.</small></p>`;
}

// Marks a backup as needed, so the app keeps trying until one works (Android app only).
function driveDue() {
  if (isNative && driveOn()) update((st) => (st.settings.drive = { ...st.settings.drive, due: new Date().toISOString() }));
}

// What to tell the person when a backup in the app didn't work.
function driveProblem(e) {
  if (e.needsTap) return 'Google needs you to connect again. Tap to back up to Google Drive.';
  if (e.code === 'offline' || e instanceof TypeError || e.name === 'TimeoutError') return "Couldn't reach Google. WorkMate will try again while it's open.";
  return e.message;
}

let driveAgain = false; // something changed while a backup was being sent
// Call with tap: true only straight from a button press (nothing awaited before it).
async function driveBackup({ tap = false, quiet = true } = {}) {
  if (driveBusy && isNative) driveAgain = true;
  if (!driveOn() || driveBusy || !state.shifts.length) return false;
  driveBusy = true;
  try {
    await getToken({ tap });
    const due = state.settings.drive.due;
    await uploadBackup(driveBackupName(), backupJson(), isNative ? { shifts: state.shifts.length } : {});
    const at = new Date().toISOString();
    update((st) => {
      const d = st.settings.drive;
      // Still due if another shift was finished or wrapped up while this copy was being sent.
      st.settings.drive = { ...d, lastAt: at, problem: null, needsTap: false, due: d.due === due ? null : d.due };
      st.settings.lastBackup = at;
    });
    if (!quiet) toast('Backed up to Google Drive');
    return true;
  } catch (e) {
    if (isNative) {
      if (!e.cancelled) update((st) => (st.settings.drive = { ...st.settings.drive, problem: driveProblem(e), needsTap: !!e.needsTap }));
      if (!quiet && !e.cancelled) toast(driveProblem(e));
      return false;
    }
    if (!e.needsTap && !e.cancelled) update((st) => (st.settings.drive = { ...st.settings.drive, problem: e.message }));
    if (!quiet && !e.cancelled) toast(e.message);
    return false;
  } finally {
    driveBusy = false;
    if (driveAgain) {
      driveAgain = false;
      if (state.settings.drive?.due) driveBackup();
    }
  }
}

// Quiet backup when the app is opened: only if Google still trusts us and it's been a while.
function driveBackupIfDue() {
  const last = state.settings.drive?.lastAt;
  if (isNative && driveOn() && navigator.onLine && state.settings.drive.due) return void driveBackup();
  if (driveOn() && navigator.onLine && (!last || Date.now() - new Date(last) > 6 * 36e5)) driveBackup();
}

function driveConnectSheet() {
  loadGoogle().catch(() => {});
  openSheet(`<p class="eyebrow">Automatic backups</p><h2>Back up to your Google Drive</h2>
    <ul class="plain-list">
      <li>After each shift, WorkMate saves a copy of your data to a <b>WorkMate backups</b> folder in <b>your own</b> Google Drive. It keeps the last 30 days.</li>
      <li>WorkMate can only see the files it made. It can't see anything else in your Drive.</li>
      <li>Nobody else gets a copy, including whoever made WorkMate. There's no WorkMate server.</li>
      <li>Lose your phone? Install WorkMate on the new one and tap <b>Restore from Google Drive</b>.</li>
      ${isNative ? '<li>No signal? WorkMate tries again when the app is open.</li>' : "<li>Now and then Google shows a quick sign-in window when you finish a shift. That's it checking it's still you.</li>"}
    </ul>
    <button class="btn primary block" data-action="drive-go">Connect Google Drive</button>
    <p class="fine">You can stop it any time in You → Your data. Your backups stay in your Drive until you delete them.</p>`);
}

async function restoreData(data, label) {
  if (!Array.isArray(data?.shifts) || !Array.isArray(data?.jobs)) throw new Error('That is not a WorkMate backup');
  if (state.shifts.length && !confirm(`Replace what's on this phone with ${label} (${plural(data.shifts.length, 'shift')})?`)) return false;
  data = { ...data };
  delete data.app;
  delete data.exportedAt;
  await snapshot('Before restoring a backup', true);
  replaceAll(data);
  go('home');
  toast('Backup restored');
  return true;
}

// ---------- sheets / forms ----------
// Closing waits for the slide-down before emptying the sheet. Opening another sheet in that
// moment cancels the wait, otherwise it would wipe the new sheet.
let sheetCloseTimer = null;
function openSheet(html) {
  clearTimeout(sheetCloseTimer);
  $sheetBody.innerHTML = html;
  $sheet.hidden = false;
  $sheet.querySelector('.sheet').scrollTop = 0;
  requestAnimationFrame(() => $sheet.classList.add('open'));
}
function closeSheet() {
  $sheet.classList.remove('open');
  clearTimeout(sheetCloseTimer);
  sheetCloseTimer = setTimeout(() => {
    if ($sheet.classList.contains('open')) return;
    $sheet.hidden = true;
    $sheetBody.innerHTML = '';
  }, 220);
}

let toastTimer;
function toast(msg, action) {
  $toast.innerHTML = `<span>${esc(msg)}</span>${action ? `<button data-action="toast-act">${esc(action.label)}</button>` : ''}`;
  $toast.classList.add('show');
  toast.act = action?.fn;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $toast.classList.remove('show'), action ? 5000 : 2600);
}

const field = (label, input, extra = '') => `<label class="field ${extra}"><span>${label}</span>${input}</label>`;
const moneyInput = (name, value, placeholder = '0.00') => `<input name="${name}" type="number" inputmode="decimal" step="0.01" min="0" value="${esc(value ?? '')}" placeholder="${placeholder}">`;
const colorPicker = (current, allowNone = false) => `<div class="colors">${allowNone ? `<label><input type="radio" name="color" value="" ${!current ? 'checked' : ''}><span class="none"></span></label>` : ''}${COLORS.map((c) => `<label><input type="radio" name="color" value="${c}" ${c === current ? 'checked' : ''}><span style="background:${c}"></span></label>`).join('')}</div>`;
const wdOptions = (sel) => weekdayNames(0, 'long').map((n, i) => `<option value="${i}" ${Number(sel) === i ? 'selected' : ''}>${n}</option>`).join('');

function scheduleEditor(p, sch) {
  const x = { ...defaultSchedule(), ...(sch || {}) };
  return `<div class="sched" data-sched="${p}">
    ${field('How often', `<select name="${p}_type">${SCHEDULE_TYPES.map(([v, l]) => `<option value="${v}" ${x.type === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
    <div class="two" data-show="weekly">
      ${field('Every', `<select name="${p}_every">${[1, 2, 4].map((n) => `<option value="${n}" ${Number(x.every) === n ? 'selected' : ''}>${n === 1 ? 'week' : `${n} weeks`}</option>`).join('')}</select>`)}
      ${field('A payday you know', `<input type="date" name="${p}_anchor" value="${x.anchor || ''}">`)}
    </div>
    <div class="two" data-show="monthlyDate">
      ${field('Day of the month', `<input type="number" name="${p}_day" min="1" max="31" value="${x.day}">`)}
      <label class="toggle"><input type="checkbox" name="${p}_weekendAdjust" ${x.weekendAdjust ? 'checked' : ''}> Weekend → Friday before</label>
    </div>
    <div data-show="lastWeekday">${field('Which day', `<select name="${p}_weekday">${wdOptions(x.weekday)}</select>`)}</div>
    <div data-show="monthly">${field('Pays for', `<select name="${p}_monthPeriod"><option value="payday" ${x.monthPeriod === 'payday' ? 'selected' : ''}>Work up to payday</option><option value="month" ${x.monthPeriod === 'month' ? 'selected' : ''}>That calendar month</option><option value="prevMonth" ${x.monthPeriod === 'prevMonth' ? 'selected' : ''}>The month before</option></select>`)}</div>
    <div data-show="lag">${field('Pay period ends how many days before payday?', `<input type="number" name="${p}_lag" min="0" max="60" value="${num(x.lag)}">`)}</div>
    <p class="preview" data-preview></p>
  </div>`;
}

function readSchedule(fd, p) {
  const type = fd.get(`${p}_type`);
  return {
    type,
    every: num(fd.get(`${p}_every`), 1),
    anchor: fd.get(`${p}_anchor`) || '',
    day: num(fd.get(`${p}_day`), 28),
    weekendAdjust: fd.get(`${p}_weekendAdjust`) === 'on',
    weekday: num(fd.get(`${p}_weekday`), 5),
    monthPeriod: fd.get(`${p}_monthPeriod`) || 'payday',
    lag: num(fd.get(`${p}_lag`)),
  };
}

function refreshSchedules(form) {
  if (!form) return;
  const fd = new FormData(form);
  form.querySelectorAll('[data-sched]').forEach((box) => {
    const p = box.dataset.sched;
    const sch = readSchedule(fd, p);
    const monthly = sch.type !== 'weekly';
    box.querySelectorAll('[data-show]').forEach((el) => {
      const s = el.dataset.show;
      el.hidden = !(s === sch.type || (s === 'monthly' && monthly) || (s === 'lag' && (!monthly || sch.monthPeriod === 'payday')));
    });
    const pv = box.querySelector('[data-preview]');
    if (sch.type === 'weekly' && !sch.anchor) {
      pv.innerHTML = 'Pick the date of any payday you know, past or future.';
      return;
    }
    const next = periodsBetween(sch, parseKey(todayKey()), addDays(new Date(), 400))[0];
    pv.innerHTML = next ? `Next payday <b>${fmtDate(parseKey(next.payday))}</b>, for work <b>${fmtDate(parseKey(next.start), { weekday: 'short', day: 'numeric', month: 'short' })} – ${fmtDate(parseKey(next.end), { weekday: 'short', day: 'numeric', month: 'short' })}</b>` : '';
  });
  form.querySelectorAll('[data-mode-for]').forEach((el) => {
    el.hidden = form.elements[el.dataset.modeFor]?.value !== 'own';
  });
  const del = form.elements.delivery?.checked;
  form.querySelectorAll('[data-delivery-only]').forEach((el) => (el.hidden = !del));
  const prof = form.elements.profile?.value ?? '';
  form.querySelectorAll('[data-profiles]').forEach((el) => (el.hidden = !el.dataset.profiles.split(' ').includes(prof)));
  const vehicle = fd.get('vehicle') || 'car';
  const motor = MOTOR.includes(vehicle);
  form.querySelectorAll('[data-motor-only]').forEach((el) => (el.hidden = !motor));
  form.querySelectorAll('[data-own-fuel]').forEach((el) => (el.hidden = !motor || fd.get('vehicleOwner') === 'work'));
  form.querySelectorAll('[data-own-vehicle]').forEach((el) => (el.hidden = fd.get('vehicleOwner') === 'work' || fd.get('vehicle') === 'foot'));
  const eco = form.elements.economy;
  if (eco) eco.placeholder = `e.g. ${vehicle === 'moped' ? eco.dataset.ecoMoped : eco.dataset.ecoCar}`;
}

const rcRow = (c = {}) => `<div class="rc-row">
  ${field('From', `<input type="date" name="rc_from" value="${c.from || ''}">`)}
  ${field('Hourly', `<input type="number" inputmode="decimal" step="0.01" name="rc_rate" value="${c.rate ?? ''}" placeholder="same">`)}
  ${field('Per drop', `<input type="number" inputmode="decimal" step="0.01" name="rc_perDelivery" value="${c.perDelivery ?? ''}" placeholder="same">`)}
  <div data-profiles="dominos">${field('Far extra', `<input type="number" inputmode="decimal" step="0.01" name="rc_farExtra" value="${c.farExtra ?? ''}" placeholder="same">`)}</div>
  ${field('Note', `<input name="rc_note" value="${esc(c.note || '')}" placeholder="e.g. Rhyl reopens">`, 'wide')}
  <button type="button" class="rc-x" data-action="rc-remove" aria-label="Remove">×</button>
</div>`;

// For now WorkMate is for Domino's drivers (Griffin, Dec 2026), so the other delivery kinds are
// hidden from the pickers. Jobs already saved with them keep working and keep their kind.
const PROFILES = [
  { key: 'dominos', name: "Domino's delivery", sub: 'Per-drop mileage, far drops, TipJar, Rush / Late / Close rota' },
  { key: 'delivery', name: 'Other delivery', sub: 'Any driving or riding job: drops, tips and mileage', hidden: true },
  { key: 'ubereats', name: 'Uber Eats', sub: 'Self-employed · pay per order · weekly payout', gig: true, hidden: true },
  { key: 'deliveroo', name: 'Deliveroo', sub: 'Self-employed · pay per order · weekly invoice', gig: true, hidden: true },
  { key: 'justeat', name: 'Just Eat', sub: 'Self-employed · pay per order · weekly payout', gig: true, hidden: true },
  { key: '', name: 'Regular job', sub: 'Shop, café, warehouse… hours and pay only' },
];
const OFFERED = PROFILES.filter((x) => !x.hidden);
// What each gig app does, so the job starts set up right. Payout days vary, so the user confirms their own.
const GIG = {
  ubereats: { name: 'Uber Eats', color: '#46a758', note: "Uber's earnings week runs Monday 4am to Monday 3:59am and is paid out automatically once a week. Set a payout day you've had." },
  deliveroo: { name: 'Deliveroo', color: '#12a594', note: 'Deliveroo invoices weekly for Monday to Sunday orders. Boosts show on the invoice, not in the app, so use "Actually got" on the Pay tab to catch them.' },
  justeat: { name: 'Just Eat', color: '#f76b15', note: 'Just Eat pays a Transit Pay per order, weekly to your bank. You keep all tips.' },
};
const profileOf = (key) => PROFILES.find((x) => x.key === key);
const VEHICLES = [['car', 'Car'], ['moped', 'Moped'], ['bike', 'Bicycle'], ['foot', 'On foot']];
const MOTOR = ['car', 'moped'];
const hasOdo = (job) => !['bike', 'foot'].includes(job?.vehicle);
// Far drops, rota links and TipJar are Domino's things: only Domino's jobs show them.
const isDominos = (job) => job?.profile === 'dominos';
const profileName = (job) => profileOf(job?.profile ?? '')?.name || 'Regular job';
// How fuel economy is written where the user lives (see fuelCostPerUnit).
function economyLabels() {
  const { distanceUnit, currency } = state.settings;
  if (distanceUnit === 'km') return { economy: 'Litres per 100 km', price: 'Fuel price per litre', moped: '2.5', car: '6' };
  if (currency === 'USD') return { economy: 'Miles per gallon', price: 'Fuel price per gallon', moped: '80', car: '30' };
  return { economy: 'Miles per gallon', price: 'Fuel price per litre', moped: '100', car: '45' };
}
const isDeliveryPreset = (p) => p === 'delivery' || p === 'dominos' || !!GIG[p];

// Next date (today or later) falling on a weekday, 0 = Sunday.
function nextWeekday(wd) {
  const d = new Date();
  return dateKey(addDays(d, (wd - d.getDay() + 7) % 7));
}

function profilePicker() {
  openSheet(`<p class="eyebrow">New job</p><h2>What kind of work?</h2>
    ${OFFERED.map((x) => `<button class="profile-btn" data-action="new-job" data-preset="${x.key}"><b>${esc(x.name)}</b><small>${esc(x.sub)}</small></button>`).join('')}`);
}

function jobForm(job, preset, focus) {
  const dom = !job && preset === 'dominos';
  const gig = job ? job.gig && GIG[job.profile] : !job && GIG[preset];
  const del = isDeliveryPreset(preset);
  const eco = economyLabels();
  const j = job || { name: dom ? "Domino's driver" : gig ? gig.name : del ? 'Delivery driver' : '', color: dom ? '#0090ff' : gig ? gig.color : COLORS[state.jobs.length % COLORS.length], rate: gig ? 0 : '', delivery: del, gig: !!gig, vehicle: 'car', perDelivery: '', perMile: '', costPerMile: '', appTipLabel: dom ? 'TipJar' : gig ? 'In-app tips' : del ? 'App tips' : '', profile: preset || '', vehicleOwner: 'own' };
  const pay = j.pay || {};
  const mode = (v) => (v && typeof v === 'object' ? 'own' : v || 'none');
  openSheet(`<p class="eyebrow">${job ? 'Edit job' : 'New job'}</p><h2>${esc(j.name || 'Your job')}</h2>
    <form data-form="job" data-id="${job?.id || ''}">
      ${field('Kind of work', `<select name="profile">${PROFILES.filter((x) => !x.hidden || x.key === (j.profile ?? '')).map((x) => `<option value="${x.key}" ${(j.profile ?? '') === x.key ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`)}
      ${field('Job name', `<input name="name" required value="${esc(j.name)}" placeholder="e.g. Delivery driver">`)}
      <div class="two">
        ${field('Hourly rate', moneyInput('rate', j.rate))}
        ${field('Colour', colorPicker(j.color))}
      </div>
      <label class="toggle"><input type="checkbox" name="delivery" ${j.delivery ? 'checked' : ''}> I deliver in this job (track drops, tips & mileage)</label>
      <div data-delivery-only>
        ${field('You deliver by', `<div class="seg">${VEHICLES.map(([v, l]) => `<label><input type="radio" name="vehicle" value="${v}" ${(j.vehicle || 'car') === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>`)}
        <div data-motor-only>
          ${field('Whose vehicle?', `<div class="seg">${[['own', 'Mine'], ['work', 'Provided by work']].map(([v, l]) => `<label><input type="radio" name="vehicleOwner" value="${v}" ${(j.vehicleOwner || 'own') === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>`)}
        </div>
        ${Object.entries(GIG).map(([k, g]) => `<p class="fine" data-profiles="${k}">${esc(g.note)} You'll put in what the app says you earned when you finish each shift. Hourly and per-drop pay can stay at 0.</p>`).join('')}
        <p class="fine" data-profiles="dominos">Per-drop rates vary by store and vehicle (car with or without a roof sign, your own moped or a store moped). Check your payslip or ask your manager.</p>
        <div class="two">
          ${field('Paid per drop', moneyInput('perDelivery', j.perDelivery))}
          ${field(`Paid per ${unit()}`, moneyInput('perMile', j.perMile))}
        </div>
        <div data-own-vehicle>${field('Store postcode', `<input name="storePostcode" value="${esc(j.storePostcode || '')}" placeholder="for your HMRC mileage log" autocapitalize="characters">`)}</div>
        <div class="two">
          ${field('App tips are called', `<input name="appTipLabel" value="${esc(j.appTipLabel || '')}" placeholder="e.g. In-app tips">`)}
          <div data-profiles="dominos">${field('Extra per far drop', moneyInput('farExtra', j.farExtra, 'optional'))}</div>
        </div>
        <div data-own-fuel>
          <h3 class="form-sec">Fuel</h3>
          <p class="fine">For earnings after fuel. Fill in how far your vehicle goes and the pump price, and the cost per ${unit()} is worked out for you.</p>
          <div class="two">
            ${field(eco.economy, `<input name="economy" type="number" inputmode="decimal" step="0.1" min="0" value="${esc(j.economy ?? '')}" data-eco-moped="${eco.moped}" data-eco-car="${eco.car}" placeholder="e.g. ${(j.vehicle || 'car') === 'moped' ? eco.moped : eco.car}">`)}
            ${field(eco.price, moneyInput('fuelPrice', j.fuelPrice, 'optional'))}
          </div>
          <div class="two">
            ${field(`Fuel cost per ${unit()}`, `<input name="costPerMile" type="number" inputmode="decimal" step="0.001" min="0" value="${esc(j.costPerMile ?? '')}" placeholder="optional">`)}
          </div>
        </div>
      </div>

      <h3 class="form-sec">Rate changes</h3>
      <p class="fine">Pay going up or down on a date? Add it here. Shifts before the date keep the old rate.</p>
      <div id="rc-list">${(j.rateChanges || []).map(rcRow).join('')}</div>
      <button type="button" class="btn ghost block" data-action="rc-add">+ Add a rate change</button>

      <h3 class="form-sec" id="pay-sec">Paydays</h3>
      ${field('Wages', `<select name="w_mode"><option value="none" ${pay.wage ? '' : 'selected'}>Don't track paydays</option><option value="own" ${pay.wage ? 'selected' : ''}>Track wage paydays</option></select>`)}
      <div data-mode-for="w_mode">${scheduleEditor('w', pay.wage || (gig ? { ...defaultSchedule(), every: 1, lag: preset === 'deliveroo' ? 4 : 2 } : dom ? { ...defaultSchedule(), every: 4, anchor: nextWeekday(1) } : del ? { ...defaultSchedule(), every: 4 } : null))}</div>
      ${dom ? '<p class="fine">Set "a payday you know" to one of your real wage Mondays.</p>' : ''}
      <div data-delivery-only>
        ${field('Drop and mileage pay', `<select name="m_mode"><option value="wage" ${mode(pay.mileage) === 'wage' ? 'selected' : ''}>Paid with wages</option><option value="own" ${mode(pay.mileage) === 'own' ? 'selected' : ''}>Paid on its own schedule</option></select>`)}
        <div data-mode-for="m_mode">${scheduleEditor('m', typeof pay.mileage === 'object' ? pay.mileage : { ...defaultSchedule(), every: 1, lag: 2, anchor: dom ? nextWeekday(3) : '' })}</div>
        ${field('App tips', `<select name="t_mode"><option value="none" ${mode(pay.tips) === 'none' ? 'selected' : ''}>Paid out by the app / don't track</option><option value="wage" ${mode(pay.tips) === 'wage' ? 'selected' : ''}>Paid with wages</option><option value="mileage" ${mode(pay.tips) === 'mileage' ? 'selected' : ''}>Paid with mileage</option><option value="own" ${mode(pay.tips) === 'own' ? 'selected' : ''}>Own schedule</option></select>`)}
        <div data-mode-for="t_mode">${scheduleEditor('t', typeof pay.tips === 'object' ? pay.tips : { ...defaultSchedule(), every: 1 })}</div>
      </div>
      <button class="btn primary block" type="submit">Save</button>
      ${job ? `<button class="btn danger-ghost block" type="button" data-action="delete-job" data-id="${job.id}">Delete job</button>` : ''}
    </form>`);
  const form = $sheetBody.querySelector('form');
  if (!job) form.w_mode.value = 'own';
  if (!job && isDeliveryPreset(preset)) form.m_mode.value = gig ? 'wage' : 'own';
  if (!job && gig) form.t_mode.value = 'wage';
  refreshSchedules(form);
  if (focus === 'pay') setTimeout(() => document.getElementById('pay-sec')?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' }), 260);
}

const REMINDERS = [['none', 'No reminder'], ['0', 'When it starts'], ['15', '15 minutes before'], ['30', '30 minutes before'], ['60', '1 hour before'], ['120', '2 hours before'], ['1440', 'The day before']];
const reminderOptions = (sel) => REMINDERS.map(([v, l]) => `<option value="${v}" ${String(sel) === v ? 'selected' : ''}>${l}</option>`).join('');
const TYPE_PRESETS = [
  { name: 'Close', icon: 'lock', start: '17:00', end: '23:00', color: '#e5484d' },
  { name: 'Lunch', icon: 'sun', start: '11:00', end: '15:00', color: '#12a594' },
  { name: 'Double', icon: 'pizza', start: '11:00', end: '23:00', color: '#f76b15' },
  { name: 'Annual leave', icon: 'palm', allDay: true, off: true, color: '#46a758', reminder: 'none' },
  { name: 'Sick', icon: 'plus', allDay: true, off: true, color: '#8d8d8d', reminder: 'none' },
  { name: 'Appointment', icon: 'clock', start: '10:00', end: '11:00', off: true, color: '#0090ff', reminder: '60' },
];

function templateForm(t, preset) {
  if (!state.jobs.length) return toast('Add a job first.');
  const x = { name: '', short: '', jobId: state.jobs[0].id, start: '17:00', end: '23:00', breakMins: 0, color: COLORS[(state.templates.length * 5) % COLORS.length], icon: 'none', allDay: false, off: false, reminder: '60', ...(t || preset || {}) };
  openSheet(`<p class="eyebrow">${t ? 'Edit shift type' : 'New shift type'}</p><h2>${esc(x.name || 'Shift type')}</h2>
    ${t ? '' : `<p class="fine">Start from one of these, or make your own below.</p><div class="chip-wrap">${TYPE_PRESETS.map((p, i) => `<button type="button" class="chip" style="--c:${p.color}" data-action="type-preset" data-i="${i}">${iconSvg(p.icon)}${esc(p.name)}</button>`).join('')}</div>`}
    <form data-form="template" data-id="${t?.id || ''}" style="--c:${x.color}">
      <div class="type-preview"><span class="pill big" id="tp-pill">${typeIcon(x)}<span>${esc(x.short || x.name || 'Preview')}</span></span></div>
      <div class="two">
        ${field('Name', `<input name="name" required value="${esc(x.name)}" placeholder="e.g. Close, Annual leave">`)}
        ${field('Short label', `<input name="short" maxlength="6" value="${esc(x.short)}" placeholder="blank = start time">`)}
      </div>
      ${field('Icon', `<div class="icon-pick">${Object.keys(SHIFT_ICONS).map((k) => `<label><input type="radio" name="icon" value="${k}" ${x.icon === k ? 'checked' : ''}><span${k === 'none' ? ' data-letter' : ''}>${k === 'none' ? typeLetter(x) || 'Aa' : iconSvg(k)}</span></label>`).join('')}</div>`)}
      ${field('Colour', colorPicker(x.color))}
      ${state.jobs.length > 1 ? field('Job', `<select name="jobId">${state.jobs.map((j) => `<option value="${j.id}" ${j.id === x.jobId ? 'selected' : ''}>${esc(j.name)}</option>`).join('')}</select>`) : `<input type="hidden" name="jobId" value="${x.jobId}">`}
      <label class="toggle"><input type="checkbox" name="allDay" ${x.allDay ? 'checked' : ''}> All day</label>
      <div class="three" data-times ${x.allDay ? 'hidden' : ''}>
        ${field('Start', `<input name="start" type="time" value="${x.start || '09:00'}">`)}
        ${field('End', `<input name="end" type="time" value="${x.end || '17:00'}">`)}
        ${field('Break (min)', `<input name="breakMins" type="number" inputmode="numeric" min="0" value="${num(x.breakMins)}">`)}
      </div>
      <label class="toggle"><input type="checkbox" name="paid" ${x.off ? '' : 'checked'}> Counts as paid work (turn off for leave, sick days, appointments)</label>
      ${field('Reminder (in your phone calendar)', `<select name="reminder">${reminderOptions(x.reminder ?? '60')}</select>`)}
      <button class="btn primary block" type="submit">Save</button>
      ${t ? `<button class="btn danger-ghost block" type="button" data-action="delete-template" data-id="${t.id}">Delete shift type</button>` : ''}
    </form>`);
}

function refreshTypePreview(form) {
  const color = form.elements.color?.value || COLORS[0];
  form.style.setProperty('--c', color);
  form.querySelector('[data-times]').hidden = form.elements.allDay.checked;
  const icon = form.elements.icon?.value;
  const label = form.elements.short.value || (form.elements.allDay.checked ? form.elements.name.value : form.elements.start.value) || 'Preview';
  const name = form.elements.name.value;
  document.getElementById('tp-pill').innerHTML = `${typeIcon({ icon, name })}<span>${esc(label)}</span>`;
  const letterOpt = form.querySelector('.icon-pick [data-letter]');
  if (letterOpt) letterOpt.textContent = typeLetter({ name }) || 'Aa';
}

function shiftForm(s, date, quick = false) {
  if (!state.jobs.length) return toast('Add a job first.');
  const isNew = !s;
  const live = s && s.actualStart && !s.actualEnd;
  const x = s || { jobId: state.jobs[0].id, date: date || todayKey(), start: '17:00', end: '23:00', breakMins: 0, notes: '' };
  const times = s ? shiftTimes(s) : null;
  const d = x.delivery || {};
  const job = jobById(x.jobId);
  const deliveryFields = `<div id="shift-del" ${job?.delivery ? '' : 'hidden'}>
      <div class="three">
        ${field('Drops', `<input name="count" type="number" inputmode="numeric" min="0" value="${num(d.count) || ''}" placeholder="0" ${quick ? 'autofocus' : ''}>`)}
        ${field('Cash tips', moneyInput('cashTips', d.cashTips || ''))}
        ${field(esc(tipLabel(job)), moneyInput('cardTips', d.cardTips || ''))}
      </div>
      ${farField(job, d)}
      ${job?.gig ? field('Order pay from the app', moneyInput('fees', d.fees || '')) : ''}
      <div class="three">
        ${field('Odo start', `<input name="odoStart" type="number" inputmode="decimal" value="${esc(d.odoStart ?? '')}">`)}
        ${field('Odo end', `<input name="odoEnd" type="number" inputmode="decimal" value="${esc(d.odoEnd ?? '')}">`)}
        ${field(`or ${unit()}`, `<input name="miles" type="number" inputmode="decimal" step="0.1" value="${esc(d.miles ?? '')}">`)}
      </div>
    </div>`;
  openSheet(`<p class="eyebrow">${quick ? 'Fill in the numbers' : isNew ? 'New shift' : live ? 'Live shift' : 'Edit shift'}</p>
    <h2>${fmtDate(parseKey(x.date), { weekday: 'long', day: 'numeric', month: 'short' })}</h2>
    <form data-form="shift" data-id="${s?.id || ''}">
      ${quick ? deliveryFields : ''}
      <div class="${quick ? 'collapse' : ''}">
      ${state.jobs.length > 1 || state.templates.length ? `<div class="two">
        ${state.jobs.length > 1 ? field('Job', `<select name="jobId" data-change="shift-job">${state.jobs.map((j) => `<option value="${j.id}" ${j.id === x.jobId ? 'selected' : ''}>${esc(j.name)}</option>`).join('')}</select>`) : ''}
        ${field('Shift type', `<select name="templateId" data-change="shift-tpl"><option value="">Custom</option>${state.templates.map((t) => `<option value="${t.id}" ${t.id === x.templateId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>`)}
      </div>` : ''}
      ${state.jobs.length > 1 ? '' : `<input type="hidden" name="jobId" value="${x.jobId}">`}
      ${state.templates.length ? '' : '<input type="hidden" name="templateId" value="">'}
      ${field('Date', `<input name="date" type="date" required value="${x.date}">`)}
      <div class="three" data-shift-times ${x.allDay ? 'hidden' : ''}>
        ${field('Start', `<input name="start" type="time" required value="${s ? hhmm(times.start) : x.start}">`)}
        ${field('End', live ? '<input disabled value="running">' : `<input name="end" type="time" required value="${s && !live ? hhmm(times.end) : x.end}">`)}
        ${field('Break (min)', `<input name="breakMins" type="number" inputmode="numeric" min="0" value="${num(x.breakMins)}">`)}
      </div>
      ${quick ? '' : deliveryFields}
      <div class="two">
        ${field(`Hourly rate (blank = ${money(ratesOn(job, x.date).rate)})`, moneyInput('rate', x.rate, ''))}
        ${field('Other tips / bonus', moneyInput('otherTips', x.otherTips || ''))}
      </div>
      ${field('Notes', `<textarea name="notes" rows="2">${esc(x.notes || '')}</textarea>`)}
      ${isNew ? field('Repeat weekly', `<select name="repeat">${[0, 1, 2, 3, 4, 6, 8, 12, 26].map((n) => `<option value="${n}">${n ? `for ${n} more week${n > 1 ? 's' : ''}` : "Don't repeat"}</option>`).join('')}</select>`) : ''}
      </div>
      ${quick ? '<button type="button" class="link" data-action="expand-form">Change times or notes</button>' : ''}
      <button class="btn primary block" type="submit">Save</button>
      ${quick ? `<button class="btn ghost block" type="button" data-action="skip-details" data-id="${s.id}">I didn't work this one</button>` : ''}
      ${s && !live && !quick ? `<button class="btn ghost block" type="button" data-action="duplicate-shift" data-id="${s.id}">Copy to another day</button>
        <button class="btn danger-ghost block" type="button" data-action="delete-shift" data-id="${s.id}">Delete shift</button>` : ''}
    </form>`);
  if (quick) setTimeout(() => $sheetBody.querySelector('[name=count]')?.focus(), 260);
}

function tipForm(dropId) {
  const job = jobById(liveShift()?.jobId);
  openSheet(`<p class="eyebrow">Nice one</p><h2>Add a tip</h2>
    <form data-form="tip" data-drop="${dropId || ''}">
      <div class="seg-ctl radio"><label><input type="radio" name="tipType" value="cash" checked><span>Cash</span></label><label><input type="radio" name="tipType" value="card"><span>${esc(tipLabel(job))}</span></label></div>
      <div class="quick-tips">${[1, 2, 3, 5, 10].map((v) => `<button type="button" class="qt" data-action="tip-quick" data-v="${v}">${moneyRound(v)}</button>`).join('')}</div>
      ${field('Or type it', `<input name="amount" type="number" inputmode="decimal" step="0.01" min="0" required>`)}
      <button class="btn primary block" type="submit">Add tip</button>
    </form>`);
}

// Finishing stops the clock straight away; mileage, far drops and the rest are asked for afterwards.
function finishShift() {
  const s = liveShift();
  if (!s) return;
  const undo = { start: s.start, end: s.end, live: state.live };
  update((st) => finishLive(st, new Date()));
  navigator.vibrate?.([20, 40, 20]);
  driveDue();
  if (isNative) driveBackup(); // again once the last bits are filled in
  wrapUpForm(s, undo);
}

function wrapUpForm(s, undo) {
  const job = jobById(s.jobId);
  const d = s.delivery || {};
  const hrs = (new Date(s.actualEnd) - new Date(s.actualStart)) / 36e5;
  pendingUndo = undo;
  openSheet(`<p class="eyebrow">Clocked out ${fmtTime(new Date(s.actualEnd))}</p><h2>Nice one. Last bits?</h2>
    <p class="muted">${fmtTime(new Date(s.actualStart))} – ${fmtTime(new Date(s.actualEnd))} · ${fmtHours(hrs)}</p>
    <form data-form="clockout" data-id="${s.id}">
      ${job?.gig ? field('Order pay the app shows for this shift <small>not tips</small>', moneyInput('fees', d.fees || '')) : ''}
      ${job?.delivery ? `
        <div class="three">
          ${hasOdo(job) ? `${field('Odo end', `<input name="odoEnd" type="number" inputmode="decimal" value="${esc(d.odoEnd ?? '')}" placeholder="reading" autofocus>`)}
          ${field('Odo start', `<input name="odoStart" type="number" inputmode="decimal" value="${esc(d.odoStart ?? '')}">`)}
          ${field(`or ${unit()}`, `<input name="miles" type="number" inputmode="decimal" step="0.1" value="${esc(d.miles ?? '')}">`)}` : field(`${unit() === 'km' ? 'Km' : 'Miles'} covered`, `<input name="miles" type="number" inputmode="decimal" step="0.1" value="${esc(d.miles ?? '')}" autofocus>`)}
        </div>
        <div class="three">
          ${field('Drops', `<input name="count" type="number" inputmode="numeric" min="0" value="${num(d.count)}">`)}
          ${farOnFor(job) ? field(`Far drops <small>+${money(ratesOn(job, s.date).farExtra)}</small>`, `<input name="far" type="number" inputmode="numeric" min="0" value="${num(d.far) || ''}" placeholder="0">`) : ''}
          ${field('Unpaid break (min)', `<input name="breakMins" type="number" inputmode="numeric" min="0" value="${num(s.breakMins) || ''}" placeholder="0">`)}
        </div>
        <div class="two">
          ${field('Cash tips', moneyInput('cashTips', round2(num(d.cashTips))))}
          ${field(esc(tipLabel(job)), moneyInput('cardTips', round2(num(d.cardTips))))}
        </div>` : field('Unpaid break (min)', `<input name="breakMins" type="number" inputmode="numeric" min="0" value="${num(s.breakMins) || ''}" placeholder="0">`)}
      <button class="btn primary block" type="submit">See my night</button>
      ${undo ? '<button class="btn ghost block" type="button" data-action="unfinish">Oops, I\'m still on shift</button>' : ''}
    </form>`);
}
let pendingUndo = null;

const farOnFor = (job) => !!job?.delivery && isDominos(job) && (num(job.farExtra) > 0 || (job.rateChanges || []).some((c) => num(c.farExtra) > 0));

function wrapped(s, before) {
  $toast.classList.remove('show');
  const job = jobById(s.jobId);
  const p = shiftPay(s, job);
  const avg = summarize(state.shifts.filter((x) => x.id !== s.id && x.jobId === s.jobId && isWorked(x)), jobsById());
  const wins = [];
  if (before.total && p.total > before.total) wins.push('Best-paid shift yet');
  if (job?.delivery && before.drops && p.deliveries > before.drops) wins.push('Most drops in a shift');
  if (job?.delivery && before.tips && p.tips > before.tips) wins.push('Biggest tip night');
  const milestones = [50, 100, 250, 500, 1000, 2000, 5000];
  const crossed = milestones.filter((m) => before.lifetimeDrops < m && before.lifetimeDrops + p.deliveries >= m).pop();
  if (crossed) wins.push(`${crossed.toLocaleString()} deliveries all time`);
  const vs = avg.perHour && p.hours >= 1 ? p.total / p.hours - avg.perHour : null;
  const line = (l, v) => (v ? `<li><span>${l}</span><span>${money(v)}</span></li>` : '');
  openSheet(`<div class="wrapped">
    <p class="eyebrow">Shift wrapped · ${fmtDate(parseKey(s.date))}</p>
    <div class="w-total">${countUp(p.total)}</div>
    <p class="muted">${fmtHours(p.hours)}${job?.delivery ? ` · ${plural(p.deliveries, 'drop')}` : ''}${p.hours >= 0.25 ? ` · ${money(p.total / p.hours)}/hr` : ''}</p>
    ${wins.length ? `<div class="wins">${wins.map((w) => `<span>${icon('trophy')}${esc(w)}</span>`).join('')}</div>` : ''}
    <ul class="receipt">
      ${line('Wages', p.wage)}${line('Mileage pay', p.mileagePay)}${line('Cash tips', p.cashTips)}${line(tipLabel(job), p.cardTips)}
      <li class="sum"><span>Total</span><span>${money(p.total)}</span></li>
    </ul>
    ${vs !== null && Math.abs(vs) >= 0.05 ? `<p class="vs ${vs > 0 ? 'up' : 'down'}">${vs > 0 ? '▲' : '▼'} ${money(Math.abs(vs))}/hr ${vs > 0 ? 'above' : 'below'} your usual</p>` : ''}
    <button class="btn primary block" data-action="close-sheet">Done</button>
    ${!driveOn() && backupStale() ? `<button class="btn block" data-action="export-backup">Back up now</button>
      <p class="fine center">${state.settings.lastBackup ? `Last backup ${fmtDate(new Date(state.settings.lastBackup))}` : 'Never backed up'}.${driveAvailable() ? ' <button class="link" data-action="drive-connect">Do it automatically instead</button>' : ''}</p>` : ''}
  </div>`);
  runCountUps();
  if (wins.length) confetti();
}

function confetti() {
  if (reduceMotion) return;
  const c = document.createElement('canvas');
  c.className = 'confetti';
  document.body.appendChild(c);
  const ctx = c.getContext('2d');
  const dpr = devicePixelRatio || 1;
  c.width = innerWidth * dpr;
  c.height = innerHeight * dpr;
  ctx.scale(dpr, dpr);
  const cols = ['#f0b43c', '#ff6b3d', '#f3ede4', '#24a294'];
  const bits = Array.from({ length: 90 }, () => ({ x: innerWidth / 2, y: innerHeight * 0.35, vx: (Math.random() - 0.5) * 12, vy: -Math.random() * 12 - 4, r: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.3, c: cols[(Math.random() * cols.length) | 0], w: 6 + Math.random() * 5 }));
  const t0 = performance.now();
  const frame = (t) => {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const b of bits) {
      b.vy += 0.35; b.vx *= 0.99; b.x += b.vx; b.y += b.vy; b.r += b.vr;
      ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.r); ctx.fillStyle = b.c; ctx.fillRect(-b.w / 2, -b.w / 4, b.w, b.w / 2); ctx.restore();
    }
    if (t - t0 < 2400) requestAnimationFrame(frame);
    else c.remove();
  };
  requestAnimationFrame(frame);
}

function farField(job, d) {
  if (!job?.delivery || !(farOnFor(job) || num(d.far) > 0)) return '';
  return `<div class="two">${field('Far drops (of those)', `<input name="far" type="number" inputmode="numeric" min="0" value="${num(d.far) || ''}" placeholder="0">`)}</div>`;
}

function readDelivery(fd, prev = {}) {
  const opt = (k) => (fd.get(k) === '' || fd.get(k) === null ? undefined : num(fd.get(k)));
  const count = num(fd.get('count'));
  const far = Math.min(fd.has('far') ? num(fd.get('far')) : num(prev.far), count);
  const fees = fd.has('fees') ? num(fd.get('fees')) : num(prev.fees) || undefined;
  return { ...prev, far, count, fees, cashTips: num(fd.get('cashTips')), cardTips: num(fd.get('cardTips')), odoStart: opt('odoStart'), odoEnd: opt('odoEnd'), miles: opt('miles') };
}

const forms = {
  rota(fd) {
    const picked = new Set(fd.getAll('pick').map(Number));
    const { items, jobId } = ui.pendingRota || { items: [] };
    let added = 0;
    update((st) => {
      for (const x of items) {
        if (!picked.has(x.i)) continue;
        let t = x.t && (st.templates.find((tt) => tt.rotaCode === x.t.rotaCode) || null);
        if (x.t && !t) {
          t = { id: uid(), name: x.t.name, short: '', jobId, icon: x.t.icon, color: x.t.color, allDay: false, off: false, reminder: '60', start: x.start, end: x.t.end, breakMins: 0, rotaCode: x.t.rotaCode };
          st.templates.push(t);
        }
        st.shifts.push({ id: uid(), jobId, templateId: t?.id, date: x.date, start: x.start, end: t?.end || hhmm(new Date(atTime(x.date, x.start).getTime() + 5 * 36e5)), breakMins: 0 });
        added++;
      }
    });
    ui.pendingRota = null;
    closeSheet();
    if (added) {
      toast(`${plural(added, 'shift')} added`, { label: 'Send to calendar', fn: () => calendarSheet() });
      confetti();
    }
  },
  welcome(fd, form, submitter) {
    update((st) => (st.settings.name = (fd.get('name') || '').trim()));
    jobForm(null, submitter?.value);
  },
  job(fd, form) {
    const id = form.dataset.id;
    const opt = (v) => (v === '' || v === null ? undefined : num(v));
    const froms = fd.getAll('rc_from');
    const rateChanges = froms.map((from, i) => ({ from, rate: opt(fd.getAll('rc_rate')[i]), perDelivery: opt(fd.getAll('rc_perDelivery')[i]), farExtra: opt(fd.getAll('rc_farExtra')[i]), note: fd.getAll('rc_note')[i]?.trim() || undefined })).filter((c) => c.from);
    const delivery = fd.get('delivery') === 'on';
    const pay = { wage: fd.get('w_mode') === 'own' ? readSchedule(fd, 'w') : null };
    if (delivery) {
      pay.mileage = fd.get('m_mode') === 'own' ? readSchedule(fd, 'm') : fd.get('m_mode');
      pay.tips = fd.get('t_mode') === 'own' ? readSchedule(fd, 't') : fd.get('t_mode');
    }
    const data = {
      name: fd.get('name').trim(), rate: num(fd.get('rate')), color: fd.get('color') || COLORS[0], delivery,
      perDelivery: num(fd.get('perDelivery')), perMile: num(fd.get('perMile')), farExtra: num(fd.get('farExtra')), costPerMile: num(fd.get('costPerMile')),
      appTipLabel: (fd.get('appTipLabel') || '').trim(), rateChanges, pay, vehicle: fd.get('vehicle') || 'car',
      vehicleOwner: fd.get('vehicleOwner') || 'own', economy: opt(fd.get('economy')), fuelPrice: opt(fd.get('fuelPrice')),
      profile: fd.get('profile') ?? '', gig: !!GIG[fd.get('profile')],
      storePostcode: (fd.get('storePostcode') || '').trim().toUpperCase() || undefined,
    };
    update((st) => {
      let jobId = id;
      if (id) Object.assign(st.jobs.find((j) => j.id === id), data);
      else st.jobs.push({ id: (jobId = uid()), ...data });
      // Domino's rotas give a start time and R / L / Close: set those shift types up ready.
      if (data.profile === 'dominos') {
        for (const [ck, def] of Object.entries(FINISH_TYPES)) {
          if (st.templates.some((t) => t.rotaCode === ck)) continue;
          st.templates.push({ id: uid(), name: def.name, short: '', jobId, icon: def.icon, color: def.color, allDay: false, off: false, reminder: '60', start: '17:00', end: def.end, breakMins: 0, rotaCode: ck });
        }
      }
    });
    closeSheet();
    toast(id ? 'Saved' : "Job added. Hit Start shift when you're on.");
  },
  template(fd, form) {
    const id = form.dataset.id;
    const data = {
      name: fd.get('name').trim(), short: fd.get('short').trim(), jobId: fd.get('jobId'), icon: fd.get('icon') || 'none',
      allDay: fd.get('allDay') === 'on', off: fd.get('paid') !== 'on', reminder: fd.get('reminder'),
      start: fd.get('start') || '09:00', end: fd.get('end') || '17:00', breakMins: num(fd.get('breakMins')), color: fd.get('color') || COLORS[0],
    };
    update((st) => {
      if (id) {
        Object.assign(st.templates.find((t) => t.id === id), data);
        // Keep future shifts of this type in step with its all-day / paid settings.
        st.shifts.forEach((s) => { if (s.templateId === id && !isWorked(s) && !s.actualStart) Object.assign(s, { allDay: data.allDay, off: data.off }); });
      } else st.templates.push({ id: uid(), ...data });
    });
    closeSheet();
    toast('Shift type saved');
  },
  shift(fd, form) {
    const id = form.dataset.id;
    const existing = id && shiftById(id);
    const live = existing && existing.actualStart && !existing.actualEnd;
    const job = jobById(fd.get('jobId'));
    const data = {
      jobId: fd.get('jobId'),
      templateId: fd.get('templateId') || undefined,
      date: fd.get('date'),
      start: fd.get('start'),
      end: live ? existing.end : fd.get('end'),
      breakMins: num(fd.get('breakMins')),
      rate: fd.get('rate') === '' ? undefined : num(fd.get('rate')),
      otherTips: num(fd.get('otherTips')) || undefined,
      notes: fd.get('notes').trim(),
    };
    const tpl = templateById(data.templateId);
    data.allDay = !!tpl?.allDay;
    data.off = !!tpl?.off;
    if (job?.delivery && !data.off) data.delivery = readDelivery(fd, existing?.delivery);
    const wasMissing = existing && !num(existing.delivery?.count) && num(data.delivery?.count);
    update((st) => {
      if (existing) {
        if (live) {
          if (data.start !== hhmm(new Date(existing.actualStart)) || data.date !== existing.date) existing.actualStart = atTime(data.date, data.start).toISOString();
        } else {
          delete existing.actualStart;
          delete existing.actualEnd;
        }
        Object.assign(existing, data);
        if (shiftTimes(existing).end < new Date()) existing.logged = true;
      } else {
        const n = num(fd.get('repeat'));
        for (let i = 0; i <= n; i++) st.shifts.push({ id: uid(), ...data, date: dateKey(addDays(parseKey(data.date), 7 * i)) });
      }
    });
    closeSheet();
    if (wasMissing) {
      const p = shiftPay(existing, job);
      const left = needsDetails().length;
      toast(`Logged: ${money(p.total)}${left ? ` · ${left} to go` : ' · all caught up'}`);
    } else toast('Saved');
  },
  tip(fd, form) {
    const amount = round2(num(fd.get('amount')));
    const type = fd.get('tipType');
    if (!amount) return;
    update(() => {
      const s = liveShift();
      if (!s) return;
      const d = (s.delivery ||= { count: 0, cashTips: 0, cardTips: 0, drops: [] });
      d.drops ||= [];
      const drop = d.drops.find((x) => x.id === form.dataset.drop) || d.drops[d.drops.length - 1];
      if (drop) {
        drop.tip = round2(num(drop.tip) + amount);
        drop.tipType = drop.tipType && drop.tipType !== type ? 'mixed' : type;
        if (type === 'cash') drop.cash = round2(num(drop.cash) + amount);
        else drop.card = round2(num(drop.card) + amount);
      }
      if (type === 'cash') d.cashTips = round2(num(d.cashTips) + amount);
      else d.cardTips = round2(num(d.cardTips) + amount);
    });
    closeSheet();
    navigator.vibrate?.([20, 40, 20]);
    toast(`+${money(amount)} tip`);
  },
  odo(fd) {
    update(() => {
      const s = liveShift();
      const d = (s.delivery ||= { count: 0, cashTips: 0, cardTips: 0, drops: [] });
      d.odoStart = fd.get('odoStart') === '' ? undefined : num(fd.get('odoStart'));
    });
    closeSheet();
  },
  clockout(fd, form) {
    const s = shiftById(form.dataset.id);
    if (!s) return closeSheet();
    const job = jobById(s.jobId);
    pendingUndo = null;
    update(() => {
      delete s.wrapPending;
      s.breakMins = num(fd.get('breakMins'));
      if (job?.delivery) s.delivery = readDelivery(fd, s.delivery);
    });
    driveDue();
    driveBackup({ tap: true }).then((ok) => ok && toast('Backed up to Google Drive'));
    wrapped(s, records(s.id));
  },
};

// ---------- actions ----------
const actions = {
  go: (el) => go(el.dataset.view),
  'new-job': (el) => jobForm(null, el.dataset.preset),
  'pick-profile': () => profilePicker(),
  'edit-job': (el) => jobForm(jobById(el.dataset.id), null, el.dataset.focus),
  'delete-job': (el) => {
    const id = el.dataset.id;
    const n = state.shifts.filter((s) => s.jobId === id).length;
    if (!confirm(`Delete this job${n ? ` and its ${plural(n, 'shift')}` : ''}?`)) return;
    update((st) => {
      st.jobs = st.jobs.filter((j) => j.id !== id);
      st.templates = st.templates.filter((t) => t.jobId !== id);
      st.shifts = st.shifts.filter((s) => s.jobId !== id);
      if (st.live && !st.shifts.some((s) => s.id === st.live.shiftId)) st.live = null;
    });
    closeSheet();
  },
  'rc-add': () => {
    document.getElementById('rc-list').insertAdjacentHTML('beforeend', rcRow());
    refreshSchedules(document.querySelector('form[data-form="job"]'));
    document.querySelector('#rc-list .rc-row:last-child input')?.focus();
  },
  'rc-remove': (el) => el.closest('.rc-row').remove(),
  'new-template': () => templateForm(),
  'type-preset': (el) => templateForm(null, TYPE_PRESETS[Number(el.dataset.i)]),
  'sync-calendar': () => calendarSheet(),
  'do-export-ics': () => {
    const from = dateKey(addDays(new Date(), -1));
    const list = state.shifts.filter((s) => s.date >= from);
    download('workmate-shifts.ics', shiftsIcs(list), 'text/calendar');
    update((st) => (st.settings.lastCalendarExport = new Date().toISOString()));
    closeSheet();
    toast(`${plural(list.length, 'shift')} sent. Open the file to add them.`);
  },
  'edit-template': (el) => templateForm(templateById(el.dataset.id)),
  'delete-template': (el) => {
    if (!confirm('Delete this shift type? Shifts already on the calendar stay.')) return;
    update((st) => {
      st.templates = st.templates.filter((t) => t.id !== el.dataset.id);
      st.shifts.forEach((s) => { if (s.templateId === el.dataset.id) delete s.templateId; });
    });
    if (ui.paint === el.dataset.id) ui.paint = null;
    closeSheet();
  },
  'new-shift': (el) => shiftForm(null, el.dataset.date),
  'edit-shift': (el) => shiftForm(shiftById(el.dataset.id)),
  'quick-fill': (el) => shiftForm(shiftById(el.dataset.id), null, true),
  'expand-form': (el) => {
    $sheetBody.querySelector('.collapse')?.classList.remove('collapse');
    el.remove();
  },
  'skip-details': (el) => {
    if (!confirm('Remove this shift? (Pick this if you didn’t end up working it.)')) return;
    update((st) => (st.shifts = st.shifts.filter((s) => s.id !== el.dataset.id)));
    closeSheet();
  },
  'delete-shift': (el) => {
    if (!confirm('Delete this shift?')) return;
    update((st) => (st.shifts = st.shifts.filter((s) => s.id !== el.dataset.id)));
    closeSheet();
  },
  'duplicate-shift': (el) => {
    const s = shiftById(el.dataset.id);
    const date = prompt('Copy to which date? (YYYY-MM-DD)', dateKey(addDays(parseKey(s.date), 7)));
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    update((st) => st.shifts.push({ id: uid(), jobId: s.jobId, templateId: s.templateId, date, start: s.start, end: s.end, breakMins: s.breakMins, rate: s.rate, notes: s.notes }));
    closeSheet();
    toast(`Copied to ${fmtDate(parseKey(date))}`);
  },
  'add-template-shift': (el) => {
    update((st) => st.shifts.push(shiftFromTemplate(templateById(el.dataset.id), el.dataset.date)));
    openDay(el.dataset.date);
  },
  'clock-in': (el) => {
    if (liveShift()) return toast("You're already on shift.");
    const now = new Date();
    update((st) => {
      let s = el.dataset.id && shiftById(el.dataset.id);
      if (!s) {
        s = { id: uid(), jobId: el.dataset.job, date: todayKey(), start: hhmm(now), end: hhmm(new Date(now.getTime() + 4 * 36e5)), breakMins: 0 };
        st.shifts.push(s);
      }
      s.actualStart = now.toISOString();
      delete s.actualEnd;
      if (jobById(s.jobId)?.delivery) s.delivery ||= newDelivery();
      st.live = { shiftId: s.id };
    });
    navigator.vibrate?.(30);
    toast('Clocked in. Drive safe.');
    // First clock-in on a phone that can show notification buttons: ask once, straight from the tap.
    if (noticeSupported() && state.settings.shiftNotice === undefined && noticeUnasked()) {
      askForNotice().then((ok) => update((st) => (st.settings.shiftNotice = ok)));
    }
  },
  'clock-out': () => finishShift(),
  'wrap-up': (el) => {
    const s = shiftById(el.dataset.id);
    if (s) wrapUpForm(s, null);
  },
  unfinish: () => {
    const u = pendingUndo;
    const s = u && shiftById(u.live?.shiftId);
    if (!s) return closeSheet();
    update((st) => {
      delete s.actualEnd;
      delete s.wrapPending;
      s.start = u.start;
      s.end = u.end;
      st.live = u.live;
    });
    pendingUndo = null;
    closeSheet();
    toast('Back on the clock');
  },
  drop: () => {
    const s = liveShift();
    if (!s) return;
    let added;
    update((st) => (added = addDrop(st)));
    const dropId = added.drop.id;
    const count = added.count;
    navigator.vibrate?.(25);
    const per = ratesOn(jobById(s.jobId), s.date).perDelivery;
    const btn = document.querySelector('.drop-btn');
    document.getElementById('drop-count')?.classList.add('bump');
    if (btn && per) {
      const f = document.createElement('span');
      f.className = 'float-up';
      f.textContent = `+${money(per)}`;
      btn.appendChild(f);
      setTimeout(() => f.remove(), 900);
    }
    toast(`Drop ${count} done`, { label: 'Add tip', fn: () => tipForm(dropId) });
  },
  'undo-drop': () => {
    update(() => {
      const d = liveShift()?.delivery;
      if (!d || !num(d.count)) return;
      const last = d.drops?.pop();
      if (last?.tip) {
        // Each drop remembers its cash and app tips separately (older drops only have tip + type).
        const cash = last.cash !== undefined || last.card !== undefined ? num(last.cash) : last.tipType === 'card' ? 0 : last.tip;
        const card = last.cash !== undefined || last.card !== undefined ? num(last.card) : last.tipType === 'card' ? last.tip : 0;
        d.cashTips = Math.max(0, round2(num(d.cashTips) - cash));
        d.cardTips = Math.max(0, round2(num(d.cardTips) - card));
      }
      d.count = num(d.count) - 1;
    });
    toast('Last drop removed');
  },
  tip: () => tipForm(),
  'tip-quick': (el) => {
    const input = $sheetBody.querySelector('[name=amount]');
    input.value = el.dataset.v;
    input.form.requestSubmit();
  },
  odo: () => {
    const d = liveShift()?.delivery || {};
    openSheet(`<p class="eyebrow">Mileage</p><h2>Starting odometer</h2><form data-form="odo">${field('Reading now', `<input name="odoStart" type="number" inputmode="decimal" value="${esc(d.odoStart ?? '')}">`)}<p class="fine">You'll put the end reading in when you finish.</p><button class="btn primary block" type="submit">Save</button></form>`);
    setTimeout(() => $sheetBody.querySelector('input')?.focus(), 260);
  },
  'toast-act': () => { $toast.classList.remove('show'); toast.act?.(); },
  'cal-move': (el) => { ui.calMonth = addMonths(ui.calMonth, num(el.dataset.n)); render(); },
  'cal-today': () => { ui.calMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1); render(); },
  paint: (el) => { ui.paint = ui.paint === el.dataset.id ? null : el.dataset.id; render(); },
  day: (el) => (ui.paint ? togglePaint(el.dataset.date) : openDay(el.dataset.date)),
  'check-update': async (el) => {
    el.disabled = true;
    try {
      const u = await checkForUpdate({ force: true });
      if (u) updateSheet();
      else toast("You've got the newest version");
    } catch (e) {
      toast(e.message);
    }
    render();
  },
  'update-sheet': () => updateSheet(),
  'install-update': async (el) => {
    el.disabled = true;
    el.textContent = 'Downloading…';
    try {
      await installUpdate();
      closeSheet();
    } catch (e) {
      toast(e.message || "Couldn't update");
      el.disabled = false;
      el.textContent = 'Update now';
    }
  },
  'mileage-tax': (el) => mileageTaxSheet(num(el.dataset.year)),
  'mileage-log': (el) => {
    const y = num(el.dataset.year);
    download(`workmate-mileage-log-${taxYearLabel(y).replace('/', '-')}.csv`, mileageLogCsv(y, jobsById(), taxRate()), 'text/csv');
  },
  'stats-period': (el) => { ui.statsPeriod = el.dataset.p; ui.statsOffset = 0; render(true); },
  'stats-move': (el) => { ui.statsOffset += num(el.dataset.n); render(true); },
  'bar-tip': (el) => {
    document.querySelectorAll('.bar.sel').forEach((b) => b.classList.remove('sel'));
    el.classList.add('sel');
    document.getElementById('bar-readout').textContent = el.dataset.tip;
  },
  'export-csv': () => {
    const { from, to } = statsRange();
    download(`workmate-shifts-${dateKey(from)}-to-${dateKey(to)}.csv`, shiftsCsv(shiftsBetween(state.shifts, dateKey(from), dateKey(to))), 'text/csv');
  },
  'export-csv-all': () => download(`workmate-shifts-all-${todayKey()}.csv`, shiftsCsv(state.shifts), 'text/csv'),
  'export-ics': () => calendarSheet(),
  'export-backup': () => backupNow(),
  'drive-connect': () => driveConnectSheet(),
  'drive-go': async () => {
    try {
      if (!window.google?.accounts?.oauth2) await loadGoogle(); // not preloaded yet: the window may be blocked, tap again
      await getToken({ tap: true, consent: true });
    } catch (e) {
      if (!e.cancelled) toast(e.message);
      return;
    }
    update((st) => (st.settings.drive = { ...st.settings.drive, on: true, problem: null, needsTap: false }));
    closeSheet();
    if (!(await driveBackup({ quiet: false })) && !state.shifts.length) toast('Connected. WorkMate will back up after your first shift.');
  },
  'drive-backup': () => driveBackup({ tap: true, quiet: false }),
  'drive-off': () => {
    if (!confirm('Stop backing up to Google Drive? Backups already in your Drive stay there.')) return;
    forgetToken();
    update((st) => (st.settings.drive = { ...st.settings.drive, on: false, problem: null, needsTap: false, due: null }));
    toast('Google Drive backups stopped');
  },
  'drive-restore': async () => {
    try {
      if (!window.google?.accounts?.oauth2) await loadGoogle();
      // In the app, someone who hasn't connected yet picks which Google account their backups are in.
      await getToken({ tap: true, consent: isNative && !driveOn() });
      const { files } = await listBackups();
      // The last 14 days with a backup. A day can have one from the app and one from the web version.
      const days = [...new Set(files.map((f) => parseBackupName(f.name).day))].slice(0, 14);
      const recent = files.filter((f) => days.includes(parseBackupName(f.name).day));
      const mixed = new Set(files.map((f) => parseBackupName(f.name).app)).size > 1;
      openSheet(`<p class="eyebrow">Google Drive</p><h2>Pick a backup</h2>
        ${files.length ? recent.map((f, i) => `<button class="row" data-action="drive-restore-file" data-id="${esc(f.id)}"><span class="grow"><span class="title">${fmtDate(new Date(f.modifiedTime), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })} · ${fmtTime(new Date(f.modifiedTime))}</span><span class="sub">${i ? esc(f.name) : 'Newest'}${mixed ? ` · ${parseBackupName(f.name).app ? 'Android app' : 'web version'}` : ''}</span></span><span class="chev">›</span></button>`).join('') : '<p class="empty">No WorkMate backups in this Google account yet. Check you picked the same Google account as on your old phone.</p>'}`);
    } catch (e) {
      if (!e.cancelled) toast(e.message);
    }
  },
  'drive-restore-file': async (el) => {
    try {
      const data = await downloadBackup(el.dataset.id);
      if (await restoreData(data, 'this Google Drive backup')) {
        // They use Drive, so keep backing up there on this phone.
        update((st) => (st.settings.drive = { ...st.settings.drive, on: true, problem: null, needsTap: false }));
        closeSheet();
      }
    } catch (e) {
      alert(`Couldn't restore: ${e.message}`);
    }
  },
  privacy: () => openSheet(`<p class="eyebrow">Your privacy</p><h2>Your data stays on your phone</h2>
    <div class="safety">
      <p><b>No account, no sign-up</b><small>Your shifts, pay, tips and miles are saved on this phone only.</small></p>
      <p><b>Nobody else can see it</b><small>WorkMate has no server. Not the person who made it, not your employer, not anyone.</small></p>
      <p><b>No tracking</b><small>No location, no ads, no analytics.</small></p>
      <p><b>It only leaves when you send it</b><small>Back up now, the CSV exports and Add shifts to phone calendar make a file and you pick where it goes.</small></p>
      ${driveAvailable() ? `<p><b>Google Drive backups ${driveOn() ? 'are on' : 'are off unless you turn them on'}</b><small>When on, a copy goes to a WorkMate backups folder in your own Google Drive after each shift. WorkMate can only see the files it made there, and nobody else gets a copy.</small></p>` : ''}
      <p><b>The website only loads the app</b><small>Like any web page, the site WorkMate comes from sees that the app was opened. It never sees what you type.</small></p>
      <p><b>You're in control</b><small>Erase everything wipes it all. Clearing Chrome's data does too, so keep a backup. Use a screen lock, as anyone holding your unlocked phone can open the app.</small></p>
    </div>
    <p class="fine">Want to check? It works with flight mode on, and the code is public on GitHub (fartgun/WorkMate).</p>`),
  'safety-copies': async () => {
    const list = await listSnapshots();
    openSheet(`<p class="eyebrow">Undo button</p><h2>Safety copies</h2>
      <p class="fine">WorkMate quietly keeps a copy of your data each day, on this phone. If something goes wrong, like a deleted job or a bad restore, roll back to one of these. They don't replace a backup: if the phone is lost, these go with it.</p>
      ${list.length ? list.map((x) => `<button class="row" data-action="restore-snapshot" data-day="${x.day}"><span class="grow"><span class="title">${fmtDate(new Date(x.at), { weekday: 'short', day: 'numeric', month: 'short' })} · ${fmtTime(new Date(x.at))}</span><span class="sub">${esc(x.label)} · ${plural(x.shifts, 'shift')}</span></span><span class="chev">›</span></button>`).join('') : '<p class="empty">No copies yet. The first is made today.</p>'}`);
  },
  'restore-snapshot': async (el) => {
    if (!confirm('Roll back to this copy? What you have now is kept as another safety copy first.')) return;
    try {
      await restoreSnapshot(el.dataset.day);
      closeSheet();
      toast('Rolled back');
    } catch (e) {
      alert(e.message);
    }
  },
  import: () => document.getElementById('import-file').click(),
  reset: async () => {
    if (!confirm('Erase ALL WorkMate data on this phone? Save a backup first if unsure.')) return;
    if (prompt('Type ERASE to confirm') !== 'ERASE') return;
    await snapshot('Before erasing', true);
    replaceAll({});
    go('home');
    toast('All data erased');
  },
  'close-sheet': () => closeSheet(),
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const fn = actions[el.dataset.action];
  if (fn) {
    e.preventDefault();
    fn(el, e);
  }
});

document.addEventListener('submit', (e) => {
  const form = e.target.closest('[data-form]');
  if (!form) return;
  e.preventDefault();
  forms[form.dataset.form]?.(new FormData(form), form, e.submitter);
});

document.addEventListener('input', (e) => {
  const form = e.target.closest('form[data-form="job"]');
  if (form && ['economy', 'fuelPrice'].includes(e.target.name)) {
    const c = fuelCostPerUnit(form.economy.value, form.fuelPrice.value, state.settings);
    if (c) form.costPerMile.value = c.toFixed(3);
  }
  if (form) refreshSchedules(form);
  const tf = e.target.closest('form[data-form="template"]');
  if (tf) refreshTypePreview(tf);
});

document.addEventListener('change', (e) => {
  const jobFormEl = e.target.closest('form[data-form="job"]');
  if (jobFormEl && e.target.name === 'profile') jobFormEl.delivery.checked = e.target.value !== '';
  if (jobFormEl) refreshSchedules(jobFormEl);
  const tf = e.target.closest('form[data-form="template"]');
  if (tf) refreshTypePreview(tf);
  const el = e.target.closest('[data-change]');
  if (!el) return;
  switch (el.dataset.change) {
    case 'mileage-year':
      mileageTaxSheet(num(el.value));
      break;
    case 'tax-rate':
      update((st) => (st.settings.taxRate = num(el.value)));
      mileageTaxSheet(ui.taxYear);
      break;
    case 'setting': {
      const k = el.dataset.key;
      const v = k === 'weekStart' ? Number(el.value) : k === 'weeklyGoal' ? (el.value === '' ? undefined : num(el.value)) : el.value;
      update((st) => (st.settings[k] = v));
      break;
    }
    case 'shift-notice': {
      if (!el.checked) {
        update((st) => (st.settings.shiftNotice = false));
        break;
      }
      askForNotice().then((ok) => {
        update((st) => (st.settings.shiftNotice = ok));
        if (!ok) toast('Notifications are blocked for WorkMate. Allow them in your phone settings first.');
      });
      break;
    }
    case 'received': {
      const v = el.value === '' ? undefined : round2(num(el.value));
      update((st) => {
        st.received ||= {};
        if (v === undefined) delete st.received[el.dataset.key];
        else st.received[el.dataset.key] = v;
      });
      break;
    }
    case 'shift-job':
      document.getElementById('shift-del').hidden = !jobById(el.value)?.delivery;
      break;
    case 'shift-tpl': {
      const t = templateById(el.value);
      if (!t) break;
      const f = el.form;
      f.start.value = t.start;
      if (f.end) f.end.value = t.end;
      f.breakMins.value = num(t.breakMins);
      f.jobId.value = t.jobId;
      document.getElementById('shift-del').hidden = !jobById(t.jobId)?.delivery || !!t.off;
      f.querySelector('[data-shift-times]').hidden = !!t.allDay;
      break;
    }
    case 'stats-job':
      ui.statsJob = el.value;
      render();
      break;
  }
});

document.getElementById('import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    await restoreData(JSON.parse(await file.text()), 'this backup');
  } catch (err) {
    alert(`Couldn't restore: ${err.message}`);
  }
});

document.querySelectorAll('.tabbar [data-view]').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));

$sheet.addEventListener('click', (e) => { if (e.target === $sheet) closeSheet(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$sheet.hidden) closeSheet(); });

// Swipe the sheet down to close it.
(() => {
  const sheet = $sheet.querySelector('.sheet');
  let y0 = null, dy = 0;
  sheet.addEventListener('touchstart', (e) => { y0 = sheet.scrollTop <= 0 ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
  sheet.addEventListener('touchmove', (e) => {
    if (y0 === null) return;
    dy = Math.max(0, e.touches[0].clientY - y0);
    if (dy > 0) sheet.style.transform = `translateY(${dy}px)`;
  }, { passive: true });
  sheet.addEventListener('touchend', () => {
    sheet.style.transform = '';
    if (y0 !== null && dy > 90) closeSheet();
    y0 = null;
  });
})();

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  render();
  driveBackupIfDue();
  runQueue();
  checkForUpdateQuietly();
  // Notifications may have been switched on or off in the phone's settings meanwhile.
  if (isNative) loadNoticeState().then(() => { refreshNotice(state); if (ui.view === 'settings') render(); });
});

// ---------- notification buttons ----------
// Drops and finishes tapped on the "On shift" notification are left as notes by sw.js.
// Apply them with the same code as the app's own buttons.
let queueRunning = null;
let queueAgain = false;
function runQueue() {
  if (queueRunning) {
    queueAgain = true; // a button was pressed while the last notes were being applied
    return queueRunning;
  }
  queueRunning = Promise.all([takeQueued(), isNative ? nativeTakeQueued().catch(() => []) : []]).then(([a, b]) => {
    const notes = [...a, ...b].sort((x, y) => String(x.at).localeCompare(String(y.at)));
    if (!notes.length) return null;
    let res;
    update((st) => (res = applyQueued(st, notes)));
    if (res.finished) {
      driveDue();
      if (isNative) driveBackup();
    }
    if (res.drops && !res.finished) toast(`${plural(res.drops, 'drop')} added from the notification`);
    return res;
  }).finally(() => {
    queueRunning = null;
    if (queueAgain) {
      queueAgain = false;
      runQueue();
    }
  });
  return queueRunning;
}

// Opening the app from "Finished · tap to add mileage" shows the wrap-up straight away.
function openWrapFromLink() {
  const params = new URLSearchParams(location.search);
  const id = params.get('wrap');
  if (!id) return;
  params.delete('wrap');
  history.replaceState(null, '', location.pathname + (params.toString() ? `?${params}` : '') + location.hash);
  wrapPendingShift(id);
}
function wrapPendingShift(id) {
  const s = shiftById(id);
  if (s?.wrapPending && s.actualEnd) wrapUpForm(s, null);
}

if ('BroadcastChannel' in window) {
  new BroadcastChannel('workmate').addEventListener('message', (e) => {
    if (e.data?.type === 'queued') runQueue();
  });
}
navigator.serviceWorker?.addEventListener('message', (e) => {
  if (e.data?.type === 'open-wrap') runQueue().then(() => wrapPendingShift(e.data.shiftId));
});
onSaved(() => refreshNotice(state));
onNative('queued', () => runQueue());
onNative('openWrap', (d) => runQueue().then(() => wrapPendingShift(d.shiftId)));

render(true);
problems.forEach((m) => alert(m));
runQueue().then(openWrapFromLink).then(async () => {
  if (!isNative) return;
  const id = await nativeTakeLaunchWrap().catch(() => null);
  if (id) wrapPendingShift(id);
});
loadNoticeState().then(() => refreshNotice(state));
checkForUpdateQuietly();
window.addEventListener('workmate:save-error', () => toast("Couldn't save. Your phone may be out of space. Back up now!", { label: 'Back up', fn: backupNow }));
snapshot('Daily');
if (driveAvailable() && navigator.onLine && (driveOn() || !state.jobs.length)) loadGoogle().catch(() => {});
driveBackupIfDue();
if (isNative) {
  // A backup that couldn't be sent: try when the signal comes back, and every few minutes while open.
  window.addEventListener('online', driveBackupIfDue);
  setInterval(() => { if (!document.hidden && state.settings.drive?.due) driveBackupIfDue(); }, 5 * 60e3);
}
(isNative ? Promise.resolve(true) : requestPersist()).then((p) => {
  ui.persisted = p;
  if (ui.view === 'settings') render();
});
{
  const rows = decodeRotaLink();
  if (rows?.length) rotaImportSheet(rows);
}
window.addEventListener('hashchange', () => {
  const rows = decodeRotaLink();
  if (rows?.length) rotaImportSheet(rows);
});

// The Android app has its files built in, so it doesn't need the offline cache.
if ('serviceWorker' in navigator && location.protocol !== 'file:' && !isNative) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

window.workmate = { state: () => state, save, deliveryMiles };
