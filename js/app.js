import { state, update, save, onChange, onSaved, takeQueued, jobById, templateById, shiftById, replaceAll, migrate, problems, snapshot, listSnapshots, restoreSnapshot, requestPersist } from './store.js';
import { addDrop, finishLive, applyQueued, newDelivery } from './actions.js';
import { noticeSupported, noticeAllowed, noticeUnasked, askForNotice, refreshNotice, loadNoticeState } from './notify.js';
import { isNative, onNative, nativeTakeQueued, nativeTakeLaunchWrap, nativeShareFile } from './native.js';
import { shiftPay, shiftTimes, summarize, shiftsBetween, isWorked, dayKeys, deliveryMiles, ratesOn, fuelCostPerUnit, needsPaidHours, carMiles } from './calc.js';
import { holidayYear, previousYear, allowanceFor, withAllowance, isLeave, leaveAmount, holidaySummary, leaveRuns, leaveWarnings, holidayPayAmount, leavePay, dayPayOn, withDayPay } from './holiday.js';
import { periodsBetween, payStreams, periodAmount, holidayPayItems, leavePayEntries, streamKey, streamLabel, SCHEDULE_TYPES, defaultSchedule } from './pay.js';
import { SHIFT_ICONS, iconSvg, typeIcon, typeLetter } from './icons.js';
import { shiftsCsv, shiftsIcs, backupJson, backupName, driveBackupName, mileageLogCsv } from './exporters.js';
import { checkForUpdate, updateReady, appVersion, installUpdate, APK_URL } from './update.js';
import { readFile, planImport, planTotals, applyImport, undoImport, csvTemplate } from './importer.js';
import { mileageRelief, taxablePay, estimateTaxBack, TAX_YEARS, taxYearOf, taxYearLabel, YEARS_BACK, claimable } from './tax.js';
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
    <span class="grow"><span class="title">${esc(tpl?.name || job?.name || 'Shift')}${live ? ' <span class="tag live-tag">live</span>' : ''}${['added', 'replaced'].includes(s.importedFrom?.how) ? ' <span class="tag">from file</span>' : ''}</span><span class="sub">${esc(sub)}</span></span>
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
  items.push(...holidayPayItems(allHolidayPay(), jobsById(), fromKey, toKey));
  return items.sort((a, b) => a.period.payday.localeCompare(b.period.payday));
}

// Typed in by hand, plus what the days off bring in.
const allHolidayPay = () => [...(state.holidayPay || []), ...leavePayEntries(state.shifts, state.jobs)];
const hasPaySetup = () => state.jobs.some((j) => payStreams(j).length) || !!allHolidayPay().length;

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

  const noHours = missingPaidHours();
  if (noHours.length && !live) {
    const old = noHours.filter((s) => s.was24).length;
    html += `<button class="nudge" data-action="paid-hours">
      ${icon('pen')}
      <span class="grow"><b>${noHours.length === 1 ? 'One all-day shift needs its hours' : `${noHours.length} all-day shifts need their hours`}</b><small>${old ? 'Used to count as 24 hours. Tap to see what changed' : 'Counted as 0 hours until you add them'}</small></span>
      ${icon('arrow')}
    </button>`;
  }
  if (!live) html += holidayNudges();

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
    ${holidayBlock()}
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
    if (t.off && t.holiday) leaveAdded(t.jobId, [key]);
    navigator.vibrate?.(10);
  }
  document.querySelector(`[data-date="${key}"]`)?.classList.add('pop');
}

const shiftFromTemplate = (t, date) => ({ id: uid(), jobId: t.jobId, templateId: t.id, date, start: t.start, end: t.end, breakMins: num(t.breakMins), ...typeFields(t) });
// What a shift takes from its type besides the times.
const typeFields = (t) => ({ ...(t.allDay ? { allDay: true } : {}), ...(t.off ? { off: true } : {}), ...(t.off && t.holiday ? { holiday: true } : {}), ...(t.allDay && !t.off && t.paidHours !== undefined ? { paidHours: t.paidHours } : {}) });

// ---------- HOLIDAY ----------
const tracksHoliday = (job) => !!job?.holiday?.yearEnd;
const amountText = (n, u) => `${round2(n)} ${u === 'hours' ? 'hour' : 'day'}${round2(n) === 1 ? '' : 's'}`;
const shortDay = (key) => fmtDate(parseKey(key), { day: 'numeric', month: 'short' });
const spanText = (from, to) => (from === to ? fmtDate(parseKey(from)) : `${fmtDate(parseKey(from))} – ${fmtDate(parseKey(to))}`);
const leaveType = (jobId) => state.templates.find((t) => t.jobId === jobId && t.off && t.holiday);

function warningText(w, job) {
  if (w.type === 'over') return `That's ${amountText(w.by, job.holiday.unit)} more than you have for the holiday year ending ${shortDay(w.end)}.`;
  if (w.type === 'run') return `That's ${plural(w.days, 'day')} in one go. The most is ${w.max}.`;
  if (w.type === 'period') return `That's ${plural(w.days, 'day')} within ${plural(w.months, 'month')}. The most is ${w.max}.`;
  return `Holiday isn't allowed on ${fmtDate(parseKey(w.date))}${w.note ? ` (${w.note})` : ''}.`;
}

// Leave can also be added from the calendar and the shift form. It always saves; this only says what to check.
function leaveAdded(jobId, dates) {
  const job = jobById(jobId);
  const w = leaveWarnings(dates, state.shifts, job, todayKey());
  if (w.length) toast(`Added, but check: ${warningText(w[0], job)}`, { label: 'Holiday', fn: () => holidaySheet(job.id) });
}

const resetSoon = (job, sum) => sum.left > 0 && sum.daysToReset <= num(job.holiday.warnDays, 60);
const resetText = (sum) => `${sum.daysToReset === 1 ? 'Resets tomorrow' : `Resets in ${sum.daysToReset} days`}, on ${fmtDate(addDays(parseKey(sum.end), 1), { day: 'numeric', month: 'long' })}`;

function holidayNudges() {
  return state.jobs.filter(tracksHoliday).map((job) => {
    const sum = holidaySummary(state.shifts, job, todayKey());
    if (!resetSoon(job, sum)) return '';
    return `<button class="nudge subtle" data-action="holiday" data-id="${job.id}">${iconSvg('palm')}<span class="grow"><b>${amountText(sum.left, sum.unit)} of holiday left to book</b><small>${state.jobs.length > 1 ? `${esc(job.name)} · ` : ''}${resetText(sum)}</small></span>${icon('arrow')}</button>`;
  }).join('');
}

function holidayBlock() {
  if (!state.jobs.length) return '';
  return `<section class="block" id="holiday-block"><div class="block-head"><h2>Holiday</h2></div>
    ${state.jobs.map((job) => {
      if (!tracksHoliday(job)) return `<button class="row" data-action="holiday-settings" data-id="${job.id}" style="--c:${job.color}"><span class="tick"></span><span class="grow"><span class="title">Track your holiday</span><span class="sub">${state.jobs.length > 1 ? `${esc(job.name)} · ` : ''}days taken, booked and left</span></span><span class="chev">›</span></button>`;
      const sum = holidaySummary(state.shifts, job, todayKey());
      return `<button class="row" data-action="holiday" data-id="${job.id}" style="--c:${job.color}"><span class="tick"></span><span class="grow"><span class="title">${sum.left === null ? 'Holiday' : sum.left < 0 ? `${amountText(-sum.left, sum.unit)} over` : `${amountText(sum.left, sum.unit)} left`}</span><span class="sub">${state.jobs.length > 1 ? `${esc(job.name)} · ` : ''}${resetText(sum)}</span></span><span class="chev">›</span></button>`;
    }).join('')}
  </section>`;
}

// Opens the days off that a worked-out holiday pay entry comes from.
const leaveLink = (e) => `data-action="edit-leave" data-id="${e.jobId}" data-from="${e.from}" data-to="${e.to}" data-year="${jobById(e.jobId).holiday.yearEnd ? holidayYear(jobById(e.jobId).holiday.yearEnd, e.from).end : ''}"`;

function holidaySheet(jobId, yearEndKey) {
  const job = jobById(jobId);
  if (!tracksHoliday(job)) return holidaySettings(jobId);
  const h = job.holiday;
  const today = todayKey();
  const thisYear = holidayYear(h.yearEnd, today);
  const year = yearEndKey ? holidayYear(h.yearEnd, yearEndKey) : thisYear;
  const sum = holidaySummary(state.shifts, job, today, year);
  const current = year.end === thisYear.end;
  const prev = previousYear(h.yearEnd, year);
  const last = holidaySummary(state.shifts, job, today, prev);
  const runs = leaveRuns(state.shifts.filter((s) => s.date >= year.start && s.date <= year.end), job);
  const paid = allHolidayPay().filter((e) => e.jobId === job.id && e.date >= year.start && e.date <= year.end).sort((a, b) => a.date.localeCompare(b.date));
  // Every year with something in it, plus next year for booking ahead.
  const ends = new Set([thisYear.end, year.end, holidayYear(h.yearEnd, dateKey(addDays(parseKey(thisYear.end), 1))).end]);
  for (const s of state.shifts) if (isLeave(s, job)) ends.add(holidayYear(h.yearEnd, s.date).end);
  for (const a of h.allowances || []) if (a.from <= today) ends.add(holidayYear(h.yearEnd, a.from).end);
  const u = sum.unit;
  openSheet(`<p class="eyebrow">Holiday${state.jobs.length > 1 ? ` · ${esc(job.name)}` : ''}</p>
    <h2>${sum.left === null ? 'No allowance set' : sum.left < 0 ? `${amountText(-sum.left, u)} over` : `${amountText(sum.left, u)} left`}</h2>
    ${field('Holiday year', `<select data-change="holiday-year" data-id="${job.id}">${[...ends].sort().reverse().map((e) => { const y = holidayYear(h.yearEnd, e); return `<option value="${e}" ${e === year.end ? 'selected' : ''}>${shortDay(y.start)} ${y.start.slice(0, 4)} – ${shortDay(e)} ${e.slice(0, 4)}${e === thisYear.end ? ' (this one)' : ''}</option>`; }).join('')}</select>`)}
    <table class="tbl" id="holiday-sum"><tbody>
      ${sum.total === null ? '' : `<tr><td>Allowance</td><td>${amountText(sum.allowance, u)}</td></tr>${sum.carried ? `<tr><td>Carried over</td><td>${amountText(sum.carried, u)}</td></tr>` : ''}`}
      <tr><td>Taken</td><td>${amountText(sum.taken, u)}</td></tr>
      <tr><td>Booked</td><td>${amountText(sum.booked, u)}</td></tr>
      ${sum.left === null ? '' : `<tr class="best"><td>Left</td><td>${amountText(sum.left, u)}</td></tr>`}
      ${current ? `<tr><td>Until it resets</td><td>${plural(sum.daysToReset, 'day')}</td></tr>` : ''}
    </tbody></table>
    ${current && resetSoon(job, sum) ? `<p class="callout">${iconSvg('palm')} <span>You still have holiday left. ${resetText(sum)}, and it won't carry over unless your work agrees.</span></p>` : ''}
    <button class="btn primary block" data-action="book-leave" data-id="${job.id}">Book time off</button>
    <button class="btn block" data-action="holiday-pay" data-job="${job.id}">Add holiday pay</button>
    <h3 class="form-sec">Time off</h3>
    ${!h.dayPay?.length ? `<button class="nudge subtle" data-action="holiday-settings" data-id="${job.id}">${icon('coin')}<span class="grow"><b>Get holiday pay added for you</b><small>Say what a day off pays and it goes on the right payday</small></span>${icon('arrow')}</button>` : ''}
    ${runs.length ? runs.map((r) => `<button class="row" data-action="edit-leave" data-id="${job.id}" data-from="${r.from}" data-to="${r.to}" data-year="${year.end}"><span class="grow"><span class="title">${spanText(r.from, r.to)}</span><span class="sub">${amountText(r.amount, u)} off your allowance${r.to <= today ? ' · taken' : r.from > today ? ' · booked' : ' · now'}</span></span><span class="chev">›</span></button>`).join('') : '<p class="empty">Nothing in this holiday year.</p>'}
    ${paid.length ? `<h3 class="form-sec">Holiday pay</h3>${paid.map((e) => `<button class="row" ${e.auto ? leaveLink(e) : `data-action="holiday-pay" data-id="${e.id}"`}><span class="grow"><span class="title">${money(holidayPayAmount(e, job))}</span><span class="sub">${e.date > today ? 'due' : 'paid'} ${fmtDate(parseKey(e.date))}${e.auto ? ` · for ${plural(e.days, 'day')} off` : ''}${e.note ? ` · ${esc(e.note)}` : ''}</span></span><span class="chev">›</span></button>`).join('')}` : ''}
    ${sum.total !== null && year.end >= thisYear.end ? `<form data-form="carry" data-id="${job.id}" data-year="${year.end}">
      <h3 class="form-sec">Carried over</h3>
      <p class="fine">Nothing carries over by itself.${last.left > 0 ? ` You had ${amountText(last.left, u)} left in the year before.` : ''} If your work lets you bring some into this year, put it here.</p>
      <div class="two">${field(u === 'hours' ? 'Hours' : 'Days', `<input name="carry" type="number" inputmode="decimal" step="any" min="0" value="${sum.carried || ''}" placeholder="0">`)}<button class="btn block" type="submit">Save</button></div>
    </form>` : ''}
    <button class="link center-link" data-action="holiday-settings" data-id="${job.id}">Holiday settings</button>`);
}

const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(2024, i, 1).toLocaleDateString(undefined, { month: 'long' }));
const blockedRow = (b = {}) => `<div class="rc-row">
  ${field('From', `<input type="date" name="bl_from" value="${b.from || ''}">`)}
  ${field('To', `<input type="date" name="bl_to" value="${b.to || ''}">`)}
  ${field('Note', `<input name="bl_note" value="${esc(b.note || '')}" placeholder="e.g. Christmas">`, 'wide')}
  <button type="button" class="rc-x" data-action="rc-remove" aria-label="Remove">×</button>
</div>`;

function holidaySettings(jobId) {
  const job = jobById(jobId);
  const h = job.holiday || {};
  const [m, d] = (h.yearEnd || '12-31').split('-').map(Number);
  const allowance = h.yearEnd ? allowanceFor(h, holidayYear(h.yearEnd, todayKey())) : null;
  const work = h.workDays || [1, 2, 3, 4, 5];
  const dp = dayPayOn(h, '9999-12-31');
  const opt = (name, v, ph) => `<input name="${name}" type="number" inputmode="decimal" step="any" min="0" value="${v ?? ''}" placeholder="${ph}">`;
  openSheet(`<p class="eyebrow">Holiday settings</p><h2>${esc(job.name)}</h2>
    <form data-form="holiday" data-id="${job.id}">
      <p class="fine">Your contract, payslip or manager can tell you these.</p>
      <div class="two">
        ${field('Holiday year ends on', `<input name="endDay" type="number" inputmode="numeric" min="1" max="31" required value="${d}">`)}
        ${field('of', `<select name="endMonth">${MONTHS.map((x, i) => `<option value="${i + 1}" ${i + 1 === m ? 'selected' : ''}>${x}</option>`).join('')}</select>`)}
      </div>
      <div class="two">
        ${field('Allowance for the year', `<input name="allowance" type="number" inputmode="decimal" step="any" min="0" required value="${allowance ?? ''}">`)}
        ${field('Counted in', `<select name="unit"><option value="days" ${h.unit === 'hours' ? '' : 'selected'}>Days</option><option value="hours" ${h.unit === 'hours' ? 'selected' : ''}>Hours</option></select>`)}
      </div>
      <div data-hours-only>${field('Hours a day off uses', opt('hoursPerDay', h.hoursPerDay, 'e.g. 8'))}</div>
      ${field('A week off uses', `<select name="count"><option value="all" ${h.count === 'working' ? '' : 'selected'}>All 7 days</option><option value="working" ${h.count === 'working' ? 'selected' : ''}>Only the days I'd normally work</option></select>`)}
      <div data-working-only>${field('Days you normally work', `<div class="seg">${weekdayNames(1, 'narrow').map((n, i) => `<label><input type="checkbox" name="workDay" value="${(i + 1) % 7}" ${work.includes((i + 1) % 7) ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div>`)}</div>
      <p class="fine">Not sure? Ask at work. You can change this later and the days left are worked out again.</p>
      <h3 class="form-sec">Holiday pay (optional)</h3>
      <p class="fine">What you're paid for each day off. WorkMate adds it to your paydays when you book time off. Your payslip shows it, or ask at work: it's often an average of past weeks.</p>
      <div class="two">
        ${field('Amount for each day', moneyInput('dayAmount', dp?.amount))}
        ${field('or hours for each day', opt('dayHours', dp?.hours, ''))}
      </div>
      ${field('For days off from', `<input name="dayFrom" type="date" value="${todayKey()}">`)}
      <p class="fine">${dp ? 'Days off before this date keep the pay they had.' : 'Put an earlier date to include time off you have already had. Leave out any you typed holiday pay in for, or it counts twice.'}</p>
      <h3 class="form-sec">Rules at work (optional)</h3>
      <p class="fine">WorkMate warns you about these but never stops you booking.</p>
      <div class="two">
        ${field('Most days in one go', opt('maxRun', h.maxRun, 'no limit'))}
        ${field('Warn before the reset', opt('warnDays', h.warnDays, '60 days'))}
      </div>
      <div class="two">
        ${field('Most days', opt('maxInPeriod', h.maxInPeriod, 'no limit'))}
        ${field('within this many months', `<input name="periodMonths" type="number" inputmode="numeric" step="1" min="1" max="12" value="${h.periodMonths ?? ''}" placeholder="e.g. 3">`)}
      </div>
      <h3 class="form-sec">Dates when holiday isn't allowed</h3>
      <div id="bl-list">${(h.blocked || []).map(blockedRow).join('')}</div>
      <button type="button" class="btn ghost block" data-action="bl-add">+ Add dates</button>
      <button class="btn primary block" type="submit">Save</button>
      ${h.yearEnd ? `<button class="btn danger-ghost block" type="button" data-action="holiday-off" data-id="${job.id}">Stop tracking holiday</button>` : ''}
    </form>`);
  refreshHolidayForm($sheetBody.querySelector('form'));
}

function refreshHolidayForm(form) {
  form.querySelector('[data-hours-only]').hidden = form.unit.value !== 'hours';
  form.querySelector('[data-working-only]').hidden = form.count.value !== 'working';
}

function bookLeaveSheet(jobId) {
  const job = jobById(jobId);
  const tomorrow = dateKey(addDays(new Date(), 1));
  openSheet(`<p class="eyebrow">Holiday</p><h2>Book time off</h2>
    <form data-form="leave" data-id="${job.id}">
      <div class="two">
        ${field('First day off', `<input name="from" type="date" required value="${tomorrow}">`)}
        ${field('Last day off', `<input name="to" type="date" required value="${tomorrow}">`)}
      </div>
      ${field(`${job.holiday.unit === 'hours' ? 'Hours' : 'Days'} off your allowance`, '<input name="amount" type="number" inputmode="decimal" step="any" min="0">')}
      <div id="leave-check"></div>
      <button class="btn primary block" type="submit">Add to my calendar</button>
      <p class="fine">This only keeps track for you. You still need to ask your work for the time off.</p>
    </form>`);
  refreshLeaveForm($sheetBody.querySelector('form'), true);
}

// The days in the booking form that aren't already leave, as shifts ready to add.
function leaveDraft(form) {
  const job = jobById(form.dataset.id);
  const { from, to } = Object.fromEntries(new FormData(form));
  if (!from || !to || to < from || dayKeys(from, to).length > 366) return null;
  const have = new Set(state.shifts.filter((s) => isLeave(s, job)).map((s) => s.date));
  const days = dayKeys(from, to);
  const auto = days.filter((k) => !have.has(k)).map((date) => ({ id: uid(), jobId: job.id, date, start: '09:00', end: '17:00', breakMins: 0, allDay: true, off: true, holiday: true }));
  const usual = round2(auto.reduce((a, s) => a + leaveAmount(s, job), 0));
  return { job, days, auto, usual };
}

// A total typed in by hand is shared out over the days that count (or all of them if none do).
function withTotal(draft, total) {
  if (total === '' || round2(num(total)) === draft.usual) return draft.auto;
  const counted = draft.auto.filter((s) => leaveAmount(s, draft.job) > 0);
  const over = counted.length ? counted : draft.auto;
  return draft.auto.map((s) => ({ ...s, leave: over.includes(s) ? num(total) / over.length : 0 }));
}

function refreshLeaveForm(form, datesChanged) {
  const box = form.querySelector('#leave-check');
  const draft = leaveDraft(form);
  form.querySelector('[type=submit]').disabled = !draft?.auto.length;
  if (!draft) {
    box.innerHTML = '<p class="callout"><span>The last day can\'t be before the first day.</span></p>';
    return;
  }
  if (datesChanged) form.amount.value = draft.usual;
  const list = withTotal(draft, form.amount.value);
  const all = [...state.shifts, ...list];
  const warn = leaveWarnings(list.map((s) => s.date), all, draft.job, todayKey());
  const pays = leavePayEntries(list, [draft.job]);
  const clash = state.shifts.filter((s) => s.jobId === draft.job.id && !s.off && draft.days.includes(s.date) && !s.actualStart);
  const sum = holidaySummary(all, draft.job, todayKey(), holidayYear(draft.job.holiday.yearEnd, form.from.value));
  box.innerHTML = `${draft.auto.length < draft.days.length ? `<p class="fine">${plural(draft.days.length - draft.auto.length, 'day')} already booked off, so ${draft.days.length - draft.auto.length === 1 ? "it won't" : "they won't"} be added twice.</p>` : ''}
    ${warn.map((w) => `<p class="callout warn">${icon('flame')} <span>${esc(warningText(w, draft.job))}</span></p>`).join('')}
    ${clash.length ? `<p class="callout">${icon('pen')} <span>You have ${plural(clash.length, 'shift')} on your calendar in these dates, first on ${fmtDate(parseKey(clash.map((s) => s.date).sort()[0]))}. ${clash.length === 1 ? 'It stays' : 'They stay'} until you delete ${clash.length === 1 ? 'it' : 'them'}.</span></p>` : ''}
    ${pays.length ? `<p class="fine" id="leave-pay">Holiday pay: ${pays.map((e) => `${money(e.amount)} on ${fmtDate(parseKey(e.date))}`).join(', then ')}. You can change the date or amount afterwards.</p>` : ''}
    ${sum.left === null ? '' : `<p class="fine">Leaves you with ${sum.left < 0 ? `${amountText(-sum.left, sum.unit)} over` : amountText(sum.left, sum.unit)} for the year ending ${shortDay(sum.end)}.</p>`}`;
}

// A value every day in the list has, or undefined; and whether the days differ.
const mixed = (list, k) => list.some((s) => s[k] !== list[0][k]);
const shared = (list, k) => (mixed(list, k) ? undefined : list[0]?.[k]);

function editLeaveSheet(jobId, from, to, year) {
  const job = jobById(jobId);
  const list = state.shifts.filter((s) => isLeave(s, job) && s.date >= from && s.date <= to).sort((a, b) => a.date.localeCompare(b.date));
  openSheet(`<p class="eyebrow">Time off</p><h2>${spanText(from, to)}</h2>
    <form data-form="edit-leave" data-id="${job.id}" data-year="${year}">
      <p class="fine">How much each day takes off your allowance, in ${job.holiday.unit === 'hours' ? 'hours' : 'days'}. Clear a box to go back to the usual amount.</p>
      ${list.map((s) => field(fmtDate(parseKey(s.date), { weekday: 'long', day: 'numeric', month: 'long' }), `<input name="d_${s.id}" type="number" inputmode="decimal" step="any" min="0" value="${s.leave === undefined ? '' : round2(num(s.leave))}" placeholder="${round2(leaveAmount({ ...s, leave: undefined }, job))}">`)).join('')}
      <h3 class="form-sec">Holiday pay</h3>
      <div class="two">
        ${field('For each day', moneyInput('leavePay', shared(list, 'leavePay'), mixed(list, 'leavePay') ? 'different days' : list.length ? round2(leavePay({ ...list[0], leavePay: undefined }, job)) || '0.00' : '0.00'))}
        ${field('Paid on', `<input name="leavePayOn" type="date" value="${shared(list, 'leavePayOn') ?? ''}">`)}
      </div>
      <p class="fine">Leave these blank for the usual pay on the usual payday. Change the date if work pays it later. If you'd rather type holiday pay in yourself, put 0 here.</p>
      <button class="btn primary block" type="submit">Save</button>
      <button class="btn danger-ghost block" type="button" data-action="delete-leave" data-id="${job.id}" data-from="${from}" data-to="${to}" data-year="${year}">Remove this time off</button>
    </form>`);
}

// Holiday pay goes on a payday, not on the days off: it's often paid weeks later, when you're back at work.
function holidayPaySheet(entry, jobId) {
  const job = jobById(entry?.jobId || jobId) || state.jobs[0];
  const wage = payStreams(job).find((x) => x.key === 'wage');
  const today = todayKey();
  const days = wage ? periodsBetween(wage.schedule, addDays(new Date(), -190), addDays(new Date(), 100)).map((x) => x.payday) : [];
  const date = entry?.date || days.find((k) => k >= today) || today;
  const other = !days.includes(date);
  openSheet(`<p class="eyebrow">Holiday pay</p><h2>${entry ? 'Edit holiday pay' : 'Add holiday pay'}</h2>
    <form data-form="holiday-pay" data-id="${entry?.id || ''}">
      ${state.jobs.length > 1 ? field('Job', `<select name="jobId" ${entry ? '' : 'data-change="holiday-pay-job"'}>${state.jobs.map((j) => `<option value="${j.id}" ${j.id === job.id ? 'selected' : ''}>${esc(j.name)}</option>`).join('')}</select>`) : `<input type="hidden" name="jobId" value="${job.id}">`}
      ${field('Payday it lands on', `<select name="payday">${days.map((k) => `<option value="${k}" ${k === date ? 'selected' : ''}>${fmtDate(parseKey(k), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}${k >= today && k === days.find((x) => x >= today) ? ' (next)' : ''}</option>`).join('')}<option value="" ${other ? 'selected' : ''}>Another date</option></select>`)}
      <div data-other-date ${other ? '' : 'hidden'}>${field('Date', `<input name="date" type="date" value="${date}">`)}</div>
      <div class="two">
        ${field('Amount before tax', moneyInput('amount', entry?.amount))}
        ${field('or hours paid', `<input name="hours" type="number" inputmode="decimal" step="any" min="0" value="${entry?.hours ?? ''}">`)}
      </div>
      ${field('Hourly rate for those hours', moneyInput('rate', entry?.rate, 'usual'))}
      <p class="preview" data-preview></p>
      ${field('Note', `<input name="note" value="${esc(entry?.note || '')}" placeholder="e.g. week off in August">`)}
      ${dayPayOn(job.holiday, today) ? '<p class="fine">Days off already bring in their own holiday pay, so only add something extra here.</p>' : ''}
      <p class="fine">Use the amount on your payslip if you have it. Holiday pay is often an average of past weeks, so it may not match your usual rate. It's kept apart from wages and doesn't change your hours or hourly rate.</p>
      <button class="btn primary block" type="submit">Save</button>
      ${entry ? `<button class="btn danger-ghost block" type="button" data-action="delete-holiday-pay" data-id="${entry.id}">Delete</button>` : ''}
    </form>`);
  refreshHolidayPayForm($sheetBody.querySelector('form'));
}

function readHolidayPay(form) {
  const f = Object.fromEntries(new FormData(form));
  const opt = (v) => (v === '' || v === undefined ? undefined : num(v));
  return { jobId: f.jobId, date: f.payday || f.date, amount: opt(f.amount), hours: opt(f.hours), rate: opt(f.rate), note: (f.note || '').trim() || undefined };
}

function refreshHolidayPayForm(form) {
  form.querySelector('[data-other-date]').hidden = !!form.payday.value;
  const e = readHolidayPay(form);
  const v = e.date ? holidayPayAmount(e, jobById(e.jobId)) : 0;
  form.querySelector('[data-preview]').innerHTML = v ? `<b>${money(v)}</b> holiday pay on <b>${fmtDate(parseKey(e.date))}</b>` : 'Put in the amount or the hours.';
}

// ---------- all-day shifts with no paid hours ----------
const missingPaidHours = () => state.shifts.filter(needsPaidHours).sort((a, b) => a.date.localeCompare(b.date));

function paidHoursSheet() {
  const list = missingPaidHours();
  if (!list.length) return closeSheet();
  const old = list.filter((s) => s.was24);
  openSheet(`<p class="eyebrow">All-day shifts</p><h2>How many hours were paid?</h2>
    ${old.length ? `<p class="callout">${icon('pen')} <span>WorkMate used to count these as 24 hours a day, which was wrong. ${old.length === 1 ? 'The one' : `The ${old.length}`} marked below now count${old.length === 1 ? 's' : ''} as 0 until you fill in the hours, so your totals have moved.</span></p>` : '<p class="fine">All-day shifts count as 0 hours until you say how many are paid.</p>'}
    <form data-form="paid-hours">
      ${list.map((s) => {
        const job = jobById(s.jobId);
        const was = s.was24 ? Math.max(0, 24 - num(s.breakMins) / 60) : 0;
        const rate = shiftPay(s, job).rate;
        return field(`${fmtDate(parseKey(s.date), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })} · ${esc(templateById(s.templateId)?.name || job?.name || 'Shift')}${was ? ` <small>was ${fmtHours(was)}, ${money(was * rate)}</small>` : ''}`, `<input name="h_${s.id}" type="number" inputmode="decimal" step="any" min="0" max="24" placeholder="hours paid">`);
      }).join('')}
      <p class="fine">Was it holiday or sick leave? Leave it empty, then open the shift and change its type to Annual leave or Sick.</p>
      <button class="btn primary block" type="submit">Save</button>
    </form>`);
}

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
        <span class="grow"><b>${esc(streamLabel(x.stream))}</b><small>${state.jobs.length > 1 ? `${esc(x.stream.job.name)} · ` : ''}${x.entry?.auto ? `for ${plural(x.entry.days, 'day')} off, ${spanText(x.entry.from, x.entry.to)} · <button class="link" ${leaveLink(x.entry)}>Edit</button>` : x.entry ? `${x.entry.note ? esc(x.entry.note) : 'separate from wages'} · <button class="link" data-action="holiday-pay" data-id="${x.entry.id}">Edit</button>` : `work ${fmtDate(parseKey(x.period.start), { day: 'numeric', month: 'short' })} – ${fmtDate(parseKey(x.period.end), { day: 'numeric', month: 'short' })}`}</small></span>
        <span class="amt">${money(x.amt.worked)}${!isPast && x.amt.planned ? `<small>+${moneyRound(x.amt.planned)} planned</small>` : x.entry ? '' : `<small>${fmtHours(x.amt.hours)}${x.amt.deliveries ? ` · ${x.amt.deliveries} drops` : ''}</small>`}</span>
      </div>
      ${isPast ? `<label class="got">Actually got <input type="number" inputmode="decimal" step="0.01" placeholder="${round2(x.amt.worked)}" value="${got ?? ''}" data-change="received" data-key="${x.key}">
        ${diff === null ? '' : Math.abs(diff) < 0.01 ? '<span class="tag ok">spot on</span>' : `<span class="tag ${diff < 0 ? 'bad' : 'ok'}">${diff > 0 ? '+' : ''}${money(diff)}</span>`}</label>` : ''}
    </article>`;
  };

  return `<header class="page-head"><p class="eyebrow">Next payday · ${next ? whenLabel(next.period.payday) : '—'}</p>
      <h1 class="hero-money">${countUp(nextTotal)}</h1>
      <p class="muted">${next ? `${fmtDate(parseKey(next.period.payday), { weekday: 'long', day: 'numeric', month: 'long' })} · ${[...new Set(sameDay.map((x) => esc(streamLabel(x.stream))))].join(' & ')}` : ''}${nextPlanned ? `<br>+ ${money(nextPlanned)} more if you work your planned shifts` : ''}</p>
    </header>
    <section class="block"><div class="block-head"><h2>Coming in</h2></div>
      ${upcoming.slice(0, 8).map((x) => card(x, false)).join('') || '<p class="empty">Nothing coming up.</p>'}
      <button class="btn ghost block" data-action="holiday-pay">Add holiday pay</button>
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
  // Shown on its own: holiday pay isn't in the totals, so it can't change hours or hourly rates.
  const holidayPaid = holidayPayItems(allHolidayPay(), jobsMap, fromK, toK).filter((x) => ui.statsJob === 'all' || x.stream.job.id === ui.statsJob).reduce((a, x) => a + x.amt.worked, 0);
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
      ${holidayPaid ? `<div><b>${money(holidayPaid)}</b><small>holiday pay, not in the total</small></div>` : ''}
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
// Everything the mileage estimate needs for one tax year (from the shifts, plus what was typed in).
function mileageTax(year) {
  const jm = jobsById();
  const details = state.settings.taxYears?.[year] || {};
  const relief = mileageRelief(state.shifts, jm, year);
  const pay = taxablePay(state.shifts, allHolidayPay(), jm, year);
  return { ...relief, details, workPay: pay, est: estimateTaxBack({ claim: relief.claim, pay: pay.total, year, region: state.settings.taxRegion, details }) };
}
const allowanceOf = (year) => moneyRound(TAX_YEARS[year].allowance);
const taxBackTitle = ({ est }) =>
  est.reason === 'norates' ? 'No estimate for this tax year' : est.reason === 'noclaim' ? 'Nothing to claim yet' : est.taxBack >= 0.005 ? `About ${money(est.taxBack)} back` : 'About £0 back';
// Why it's £0 or held down, in one plain sentence.
function taxBackReason({ est, claim }, year) {
  const soFar = year === taxYearOf(todayKey()) ? ' so far' : '';
  switch (est.reason) {
    case 'norates': return "WorkMate doesn't have HMRC's rates for this tax year, so it can't work out an estimate.";
    case 'notax': return "You've said you don't pay income tax, so there's no tax to get back.";
    case 'nonepaid': return "You've entered £0 income tax paid, so there's no tax to get back.";
    case 'under': return `Your taxable pay${soFar} is about ${money(est.pay)}, which is under the ${allowanceOf(year)} you can earn before paying income tax, so there's no tax to get back.`;
    case 'capped': return `You can't get back more income tax than you've paid, which is about ${money(est.tax)}${soFar}.`;
    default: return '';
  }
}

function mileageTaxBlock(dayKey) {
  if (!ukMiles() || !state.jobs.some(claimable)) return '';
  const year = taxYearOf(dayKey);
  const r = mileageTax(year);
  if (!r.rows.length && !r.noMiles) return '';
  return `<section class="block"><div class="block-head"><h2>Mileage tax back</h2><button class="link" data-action="mileage-tax" data-year="${year}">Details</button></div>
    <button class="row" data-action="mileage-tax" data-year="${year}"><span class="grow"><span class="title">${r.est.taxBack >= 0.005 ? `About ${money(r.est.taxBack)} back from HMRC (estimate)` : r.est.reason === 'noclaim' || r.est.reason === 'norates' ? taxBackTitle(r) : 'About £0 back from HMRC (estimate)'}</span>${r.est.taxBack < 0.005 && r.est.reason !== 'noclaim' ? `<span class="sub wrap">${taxBackReason(r, year)}</span>` : ''}<span class="sub">Tax year ${taxYearLabel(year)} · ${round2(r.miles)} business miles${r.milesPerDrop ? ` · ${r.milesPerDrop.toFixed(1)} miles a drop` : ''}${r.noMiles ? ` · ${plural(r.noMiles, 'shift')} with no miles` : ''}</span></span><span class="chev">›</span></button>
  </section>`;
}

// The parts of the sheet that change as the driver fills in the boxes, so typing isn't interrupted.
function mileageTaxResult(r, year) {
  const { est, details } = r;
  const why = taxBackReason(r, year);
  return {
    head: `<h2>${taxBackTitle(r)}</h2>
    <p class="fine">This is an estimate, not a promise from HMRC.</p>
    ${why ? `<p class="callout" id="tax-why">${icon('coin')} <span>${why}</span></p>` : ''}`,
    table: `<table class="tbl"><tbody>
      <tr><td>Business miles</td><td>${round2(r.miles)}</td></tr>
      <tr><td>HMRC allows</td><td>${money(r.approved)}</td></tr>
      <tr><td>Work paid towards mileage</td><td>− ${money(r.paid)}</td></tr>
      <tr class="best"><td>You can claim tax back on</td><td>${money(r.claim)}</td></tr>
      ${details.noTax ? '' : `<tr><td>Taxable pay in WorkMate${year === taxYearOf(todayKey()) ? ' so far' : ''}</td><td>${money(r.workPay.total)}</td></tr>
      ${num(details.otherPay) ? `<tr><td>Pay from other jobs</td><td>${money(num(details.otherPay))}</td></tr>` : ''}
      <tr><td>${est.fromPayslip ? 'Income tax paid (you entered)' : 'Income tax on that (estimate)'}</td><td>${money(est.tax)}</td></tr>`}
      <tr><td>Estimated tax back</td><td><b>${money(est.taxBack)}</b></td></tr>
    </tbody></table>`,
  };
}

function refreshMileageTax(year) {
  const parts = mileageTaxResult(mileageTax(year), year);
  document.getElementById('tax-head').innerHTML = parts.head;
  document.getElementById('tax-table').innerHTML = parts.table;
}

function mileageTaxSheet(year) {
  ui.taxYear = year;
  const r = mileageTax(year);
  const { details } = r;
  const rates = TAX_YEARS[year];
  const parts = mileageTaxResult(r, year);
  const p = (n) => `${Math.round(n * 100)}p`;
  const thisYear = taxYearOf(todayKey());
  const years = [];
  for (let y = thisYear; y >= thisYear - YEARS_BACK; y--) years.push(y);
  const noPostcode = state.jobs.filter((j) => claimable(j) && !j.storePostcode);
  openSheet(`<p class="eyebrow">Mileage tax back</p><div id="tax-head">${parts.head}</div>
    <div class="two">
      ${field('Tax year', `<select data-change="mileage-year">${years.map((y) => `<option value="${y}" ${y === year ? 'selected' : ''}>${taxYearLabel(y)}${y === thisYear ? ' (this one)' : ''}</option>`).join('')}</select>`)}
      ${field('Where you live', `<select data-change="tax-region"><option value="uk">Rest of the UK</option><option value="scotland" ${state.settings.taxRegion === 'scotland' ? 'selected' : ''}>Scotland</option></select>`)}
    </div>
    <div id="tax-table">${parts.table}</div>
    <h3 class="form-sec">Make the estimate better</h3>
    <label class="toggle"><input type="checkbox" data-change="tax-none" ${details.noTax ? 'checked' : ''}> I don't pay income tax</label>
    ${details.noTax ? '' : `<div class="two">
      ${field('Pay from other jobs', `<input type="number" inputmode="decimal" min="0" step="0.01" data-change="tax-detail" data-key="otherPay" value="${esc(details.otherPay ?? '')}" placeholder="0.00">`)}
      ${field('Income tax paid this year', `<input type="number" inputmode="decimal" min="0" step="0.01" data-change="tax-detail" data-key="taxPaid" value="${esc(details.taxPaid ?? '')}" placeholder="Optional">`)}
    </div>
    <p class="fine">Both are for ${taxYearLabel(year)}. Pay from other jobs means pay before tax from jobs that aren't in WorkMate. Income tax paid covers all your jobs: it's on your payslip ("tax paid to date") or P60, and is used instead of the estimate. Don't include National Insurance.</p>`}
    <p class="fine">Taxable pay counts wages, app tips and holiday pay by the day worked or paid. It leaves out mileage pay up to HMRC's approved amount, and cash and other tips.${rates ? ` The tax-free allowance for ${taxYearLabel(year)} is ${allowanceOf(year)} (<a href="${rates.taxUrl}" target="_blank" rel="noopener">GOV.UK</a>).` : ''}</p>
    <p class="fine">${rates ? `HMRC's rate per business mile: cars ${p(rates.mileage.car)} for the first 10,000 miles then ${p(rates.mileage.carOver)}, mopeds and motorcycles ${p(rates.mileage.moped)}, bicycles ${p(rates.mileage.bike)} (<a href="${rates.mileageUrl}" target="_blank" rel="noopener">GOV.UK</a>). ` : ''}Your per-drop mileage pay counts against it. Only your own vehicle counts.${r.workVehicleMiles ? ` ${round2(r.workVehicleMiles)} miles on a vehicle from work don't count.` : ''}</p>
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
    <p class="fine">Commuting from home to the store doesn't count, so start the odometer at the store. This is an estimate, not tax advice: check your payslip for the mileage you were paid.</p>`);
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
      <button class="btn block" data-action="add-file">Add shifts from a file</button>
      ${state.lastImport ? `<button class="btn ghost block" data-action="undo-import">${esc(undoImportText(state.lastImport))}</button>` : ''}
      ${driveOn() ? '<button class="link center-link" data-action="drive-off">Stop Google Drive backups</button>' : ''}
      <button class="btn block" data-action="export-ics">Add shifts to phone calendar</button>
      <button class="btn block" data-action="export-csv-all">Export all shifts (CSV)</button>
      ${state.jobs.some((j) => j.delivery) ? '<button class="btn block" data-action="export-car-miles">Export car miles (for MotorMate)</button>' : ''}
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
    <div id="drive-error" role="alert"></div>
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

// ---------- add shifts from a file ----------
// Nothing is saved until the driver taps Add. See js/importer.js for how shifts are matched.
const importSource = (s) => {
  const f = s.importedFrom;
  if (!f) return '';
  const how = { added: 'Added from', replaced: 'Changed to match', filled: 'Blanks filled in from' }[f.how] || 'Added from';
  return `${how} ${f.file}${f.at ? ` on ${fmtDate(new Date(f.at), { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}`;
};
const DIFF_LABELS = { job: 'Job', date: 'Date', kind: 'Kind', start: 'Start', end: 'End', type: 'Shift type', breakMins: 'Break (min)', paidHours: 'Hours paid', rate: 'Hourly rate', count: 'Drops', far: 'Far drops', miles: 'Distance', cashTips: 'Cash tips', cardTips: 'App tips', fees: 'Order pay', otherTips: 'Other tips', notes: 'Notes' };

function addFileSheet() {
  openSheet(`<p class="eyebrow">Your data</p><h2>Add shifts from a file</h2>
    <p>This adds shifts to what's already here. Nothing is replaced, and you see what will happen before anything is saved.</p>
    <ul class="plain-list">
      <li>A <b>WorkMate backup</b> works as it is. Only its shifts are added, not its settings, pay ticks or holiday pay.</li>
      <li>For shifts from work or a spreadsheet, fill in the <b>blank template</b> with one line per shift and save it as CSV.</li>
    </ul>
    <button class="btn primary block" data-action="pick-add-file">Choose a file</button>
    <button class="btn block" data-action="csv-template">Download the blank template</button>
    <p class="fine">Date, Start and End are needed. Dates can be 2026-07-04 or 04/07/2026. A shift past midnight goes on the day it started.</p>`);
}

async function openAddFile(file) {
  try {
    const parsed = readFile(await file.text(), migrate);
    if (!parsed.items.length && !parsed.bad.length) throw new Error('There are no shifts in it');
    ui.imp = { file: parsed, name: file.name, map: { jobs: {}, types: {} }, choices: {} };
    importPreview();
  } catch (e) {
    alert(`Couldn't read ${file.name}: ${e.message}.`);
  }
}

const planNow = () => planImport(state, ui.imp.file, ui.imp.map);

function importPreview(keepScroll = false) {
  const { name, choices } = ui.imp;
  const plan = planNow();
  const names = Object.fromEntries([...state.jobs, ...plan.newJobs].map((j) => [j.id, j]));
  const types = Object.fromEntries([...state.templates, ...plan.newTypes].map((t) => [t.id, t]));
  const show = (key, v) => {
    if (v === undefined || v === null || v === '' || v === 0) return '<span class="muted">blank</span>';
    if (key === 'job') return esc(names[v]?.name || 'Unknown job');
    if (key === 'type') return esc(types[v]?.name || 'Unknown type');
    if (key === 'date') return fmtDate(parseKey(v), { day: 'numeric', month: 'short', year: 'numeric' });
    if (['rate', 'cashTips', 'cardTips', 'fees', 'otherTips'].includes(key)) return money(v);
    return esc(v);
  };
  const day = (s) => fmtDate(parseKey(s.date), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const when = (s) => (s.allDay ? 'All day' : timeRange(s));
  const line = (s) => `<li><b>${day(s)}</b> · ${esc(when(s))}${state.jobs.length + plan.newJobs.length > 1 ? ` · ${esc(names[s.jobId]?.name || '')}` : ''}</li>`;
  const list = (items, n = 100) => `<ul class="plain-list">${items.slice(0, n).join('')}${items.length > n ? `<li>and ${items.length - n} more</li>` : ''}</ul>`;
  const pickJob = (a) => field(a.name ? `Which job is "${esc(a.name)}"? (${plural(a.count, 'shift')})` : `Which job are these for? (${plural(a.count, 'shift')} with no job)`, `<select data-change="imp-job" data-key="${esc(a.key)}">
      <option value="">Choose...</option>
      ${state.jobs.map((j) => `<option value="${esc(j.id)}" ${a.pick === j.id ? 'selected' : ''}>${esc(j.name)}</option>`).join('')}
      <option value="new" ${a.pick === 'new' ? 'selected' : ''}>Add it as a new job</option>
      <option value="skip" ${a.pick === 'skip' ? 'selected' : ''}>Leave these shifts out</option></select>`);
  const pickType = (a) => field(`Which ${esc(a.job.name)} shift type is "${esc(a.name)}"? (${plural(a.count, 'shift')})`, `<select data-change="imp-type" data-key="${esc(a.key)}">
      <option value="">Choose...</option>
      ${state.templates.filter((t) => t.jobId === a.job.id).map((t) => `<option value="${esc(t.id)}" ${a.pick === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
      <option value="none" ${a.pick === 'none' ? 'selected' : ''}>No shift type</option>
      ${a.canAdd ? `<option value="new" ${a.pick === 'new' ? 'selected' : ''}>Add it as a new type</option>` : ''}</select>`);
  const clash = (c) => {
    const how = choices[c.key] || 'mine';
    const opt = (v, l) => `<label><input type="radio" name="c_${esc(c.key)}" value="${v}" data-change="imp-choice" data-key="${esc(c.key)}" ${how === v ? 'checked' : ''}><span>${l}</span></label>`;
    return `<div class="clash"><p><b>${day(c.mine)}</b> · ${esc(when(c.mine))}</p>
      <table class="tbl"><thead><tr><th></th><th>Yours</th><th>In the file</th></tr></thead><tbody>
      ${c.diff.map((x) => `<tr><td>${x.key === 'miles' ? (unit() === 'km' ? 'Kilometres' : 'Miles') : DIFF_LABELS[x.key]}</td><td>${show(x.key, x.mine)}</td><td>${show(x.key, x.theirs)}</td></tr>`).join('')}
      </tbody></table>
      <div class="seg-ctl radio">${opt('mine', 'Keep mine')}${opt('theirs', 'Use theirs')}${opt('fill', 'Fill blanks')}</div></div>`;
  };
  const changes = plan.clashes.filter((c) => ['theirs', 'fill'].includes(choices[c.key])).length;
  const totals = planTotals(state, plan);
  const button = plan.waiting ? 'Answer the questions above first'
    : plan.fresh.length || changes ? [plan.fresh.length ? `Add ${plural(plan.fresh.length, 'shift')}` : '', changes ? `${plan.fresh.length ? 'change' : 'Change'} ${changes}` : ''].filter(Boolean).join(' and ') : 'Nothing to add';
  const top = keepScroll ? $sheet.querySelector('.sheet').scrollTop : 0;
  openSheet(`<p class="eyebrow">Add shifts from a file</p><h2>Check before adding</h2>
    <p class="fine">${esc(name)}. Nothing is saved yet.</p>
    ${plan.askJobs.map(pickJob).join('')}
    ${plan.askTypes.map(pickType).join('')}
    ${plan.waiting ? '' : `<table class="tbl" id="imp-counts"><tbody>
      <tr class="best"><td>New shifts</td><td>${plan.fresh.length}</td></tr>
      <tr><td>Already there</td><td>${plan.same.length}</td></tr>
      <tr><td>Clash with yours</td><td>${plan.clashes.length}</td></tr>
      <tr><td>Can't be added</td><td>${plan.bad.length}</td></tr>
      ${plan.left ? `<tr><td>Left out by you</td><td>${plan.left}</td></tr>` : ''}
    </tbody></table>
    ${plan.fresh.length ? `<p class="fine">The new shifts come to ${fmtHours(totals.hours)} and ${money(totals.total)}, using each job's pay rates on the day.${plan.ownRate ? ` ${plural(plan.ownRate, 'shift')} ${plan.ownRate === 1 ? 'has its' : 'have their'} own hourly rate in the file, which is kept.` : ''}</p>
      ${plan.newJobs.length ? `<p class="callout">${icon('coin')} <span>${esc(plan.newJobs.map((j) => j.name).join(', '))} will be added as a new job. Check its pay rates afterwards.</span></p>` : ''}
      <details><summary>See the new shifts</summary>${list(plan.fresh.map((f) => line(f.shift)))}</details>` : ''}
    ${plan.bad.length ? `<h3 class="form-sec">Can't be added</h3><div id="imp-bad">${list(plan.bad.map((b) => `<li><b>${esc(b.row)}</b>: ${esc(b.why)}</li>`))}</div>` : ''}
    ${plan.clashes.length ? `<h3 class="form-sec">Clashes</h3><p class="fine">These are already on your phone but the file says something different. Yours is kept unless you choose otherwise. Anything blank in the file never wipes yours.</p>${plan.clashes.map(clash).join('')}` : ''}`}
    <button class="btn primary block" data-action="imp-go" ${plan.waiting || !(plan.fresh.length || changes) ? 'disabled' : ''}>${button}</button>
    <button class="btn ghost block" data-action="close-sheet">Cancel</button>`);
  $sheet.querySelector('.sheet').scrollTop = top;
}

async function undoLastImport() {
  await snapshot('Before undoing added shifts', true);
  let r;
  update((st) => { r = undoImport(st); });
  render();
  toast(`${[r.removed ? `${plural(r.removed, 'shift')} taken out` : '', r.restored ? `${r.restored} put back as before` : '', r.kept ? `${r.kept} kept, as you've changed ${r.kept === 1 ? 'it' : 'them'} since` : ''].filter(Boolean).join(', ') || 'Nothing to undo'}`);
}
const undoImportText = (l) => {
  const n = Object.keys(l.added).length;
  return `Undo adding from ${l.file} (${[n ? plural(n, 'shift') : '', l.changed.length ? `${l.changed.length} changed` : ''].filter(Boolean).join(', ')})`;
};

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
  { name: 'Annual leave', icon: 'palm', allDay: true, off: true, holiday: true, color: '#46a758', reminder: 'none' },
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
      <div data-type-hours>${field('Hours paid for the day', `<input name="paidHours" type="number" inputmode="decimal" step="any" min="0" max="24" value="${x.paidHours ?? ''}" placeholder="counts as 0 until filled in">`)}</div>
      <label class="toggle" data-type-holiday><input type="checkbox" name="holiday" ${x.holiday ? 'checked' : ''}> Comes off my holiday allowance</label>
      ${field('Reminder (in your phone calendar)', `<select name="reminder">${reminderOptions(x.reminder ?? '60')}</select>`)}
      <button class="btn primary block" type="submit">Save</button>
      ${t ? `<button class="btn danger-ghost block" type="button" data-action="delete-template" data-id="${t.id}">Delete shift type</button>` : ''}
    </form>`);
}

function refreshTypePreview(form) {
  const color = form.elements.color?.value || COLORS[0];
  form.style.setProperty('--c', color);
  form.querySelector('[data-times]').hidden = form.elements.allDay.checked;
  form.querySelector('[data-type-hours]').hidden = !form.elements.allDay.checked || !form.elements.paid.checked;
  form.querySelector('[data-type-holiday]').hidden = form.elements.paid.checked;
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
      <div data-paid-hours ${x.allDay && !x.off ? '' : 'hidden'}>${field('Hours paid', `<input name="paidHours" type="number" inputmode="decimal" step="any" min="0" max="24" value="${x.paidHours ?? ''}" placeholder="counts as 0 until filled in">`)}</div>
      <div data-leave ${x.off && x.holiday && tracksHoliday(job) ? '' : 'hidden'}>${field('Off your holiday allowance', `<input name="leave" type="number" inputmode="decimal" step="any" min="0" value="${x.leave === undefined ? '' : round2(num(x.leave))}" placeholder="usual amount">`)}</div>
      ${quick ? '' : deliveryFields}
      <div class="two">
        ${field(`Hourly rate (blank = ${money(ratesOn(job, x.date).rate)})`, moneyInput('rate', x.rate, ''))}
        ${field('Other tips / bonus', moneyInput('otherTips', x.otherTips || ''))}
      </div>
      ${field('Notes', `<textarea name="notes" rows="2">${esc(x.notes || '')}</textarea>`)}
      ${isNew ? field('Repeat weekly', `<select name="repeat">${[0, 1, 2, 3, 4, 6, 8, 12, 26].map((n) => `<option value="${n}">${n ? `for ${n} more week${n > 1 ? 's' : ''}` : "Don't repeat"}</option>`).join('')}</select>`) : ''}
      </div>
      ${s?.importedFrom ? `<p class="fine" id="shift-source">${esc(importSource(s))}</p>` : ''}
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
      holiday: fd.get('paid') !== 'on' && fd.get('holiday') === 'on', paidHours: fd.get('paidHours') ? num(fd.get('paidHours')) : undefined,
    };
    update((st) => {
      if (id) {
        Object.assign(st.templates.find((t) => t.id === id), data);
        // Keep future shifts of this type in step with its all-day / paid settings.
        // Shifts already worked keep their pay; whether days off come off the allowance applies to all of them.
        st.shifts.forEach((s) => {
          if (s.templateId !== id) return;
          if ((s.off || !isWorked(s)) && !s.actualStart) {
            Object.assign(s, { allDay: data.allDay, off: s.date >= todayKey() ? data.off : s.off });
            s.holiday = !!s.off && data.holiday;
          }
          if (s.allDay && !s.off && !isWorked(s) && data.paidHours !== undefined) s.paidHours = data.paidHours;
        });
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
    // A leave day whose type was deleted, or that was booked from the Holiday page, stays leave.
    if (!tpl && existing?.holiday && existing.off) Object.assign(data, { allDay: existing.allDay, off: true });
    data.holiday = data.off && (tpl ? !!tpl.holiday : !!existing?.holiday);
    data.leave = data.holiday && fd.get('leave') !== '' ? num(fd.get('leave')) : undefined;
    // Left as it was (its stored share can have more decimals than the box shows).
    if (data.leave !== undefined && existing?.leave !== undefined && data.leave === round2(existing.leave)) data.leave = existing.leave;
    data.paidHours = data.allDay && !data.off && fd.get('paidHours') !== '' ? num(fd.get('paidHours')) : undefined;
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
    if (data.paidHours !== undefined || !data.allDay || data.off) update(() => { if (existing) delete existing.was24; });
    closeSheet();
    if (wasMissing) {
      const p = shiftPay(existing, job);
      const left = needsDetails().length;
      toast(`Logged: ${money(p.total)}${left ? ` · ${left} to go` : ' · all caught up'}`);
    } else toast('Saved');
    if (data.holiday) leaveAdded(data.jobId, [data.date]);
  },
  holiday(fd, form) {
    const job = jobById(form.dataset.id);
    const opt = (k) => (fd.get(k) === '' || fd.get(k) === null ? undefined : num(fd.get(k)));
    const yearEnd = `${String(num(fd.get('endMonth'))).padStart(2, '0')}-${String(num(fd.get('endDay'))).padStart(2, '0')}`;
    const tos = fd.getAll('bl_to');
    const notes = fd.getAll('bl_note');
    const blocked = fd.getAll('bl_from').map((from, i) => ({ from, to: tos[i] && tos[i] > from ? tos[i] : from, note: notes[i].trim() })).filter((b) => b.from).sort((a, b) => a.from.localeCompare(b.from));
    const old = job.holiday || {};
    const year = holidayYear(yearEnd, todayKey());
    const allowance = num(fd.get('allowance'));
    const first = !tracksHoliday(job);
    // Holiday pay for each day off: only a changed figure starts a new one.
    const dp = dayPayOn(old, '9999-12-31');
    const dayAmount = opt('dayAmount');
    const dayHours = dayAmount === undefined ? opt('dayHours') : undefined;
    const samePay = dayAmount === dp?.amount && dayHours === dp?.hours;
    const pay = dayAmount !== undefined ? { amount: dayAmount } : dayHours !== undefined ? { hours: dayHours } : { amount: 0 };
    const dayPay = samePay || (!dp && dayAmount === undefined && dayHours === undefined) ? old.dayPay || [] : withDayPay(old.dayPay, pay, fd.get('dayFrom') || todayKey());
    update((st) => {
      // Last year's record stays as it was: only this year on follows the new settings.
      if (!first) st.shifts.forEach((s) => { if (isLeave(s, job) && s.date < year.start && s.leave === undefined) s.leave = leaveAmount(s, job); });
      job.holiday = {
        ...old, yearEnd, unit: fd.get('unit'), hoursPerDay: opt('hoursPerDay'), count: fd.get('count'), workDays: fd.getAll('workDay').map(Number),
        maxRun: opt('maxRun'), maxInPeriod: opt('maxInPeriod'), periodMonths: opt('periodMonths'), warnDays: opt('warnDays'), blocked, dayPay,
        allowances: allowanceFor(old, year) === allowance && old.yearEnd === yearEnd ? old.allowances : withAllowance(old.allowances, allowance, year),
      };
    });
    holidaySheet(job.id);
    toast(first ? 'Holiday tracking is on' : 'Saved');
  },
  carry(fd, form) {
    const { id, year } = form.dataset;
    update(() => {
      const h = jobById(id).holiday;
      h.carry = { ...h.carry, [year]: num(fd.get('carry')) };
    });
    holidaySheet(id, year);
    toast('Saved');
  },
  leave(fd, form) {
    const draft = leaveDraft(form);
    if (!draft?.auto.length) return;
    const list = withTotal(draft, fd.get('amount'));
    const jobId = draft.job.id;
    update((st) => {
      let t = leaveType(jobId);
      if (!t) {
        t = { id: uid(), short: '', jobId, start: '09:00', end: '17:00', breakMins: 0, ...TYPE_PRESETS.find((x) => x.holiday) };
        st.templates.push(t);
      }
      st.shifts.push(...list.map((s) => ({ ...s, templateId: t.id })));
    });
    holidaySheet(jobId, holidayYear(draft.job.holiday.yearEnd, list[0].date).end);
    toast(`${plural(list.length, 'day')} added to your calendar`);
  },
  'edit-leave'(fd, form) {
    update((st) => st.shifts.forEach((s) => {
      const v = fd.get(`d_${s.id}`);
      if (v === null) return;
      if (v === '') delete s.leave;
      else if (s.leave === undefined || num(v) !== round2(s.leave)) s.leave = num(v);
      // Left as they are when the box wasn't touched, so days that differ aren't flattened.
      for (const k of ['leavePay', 'leavePayOn']) {
        const box = form.elements[k];
        if (box.value === box.defaultValue) continue;
        if (box.value === '') delete s[k];
        else s[k] = k === 'leavePay' ? num(box.value) : box.value;
      }
    }));
    holidaySheet(form.dataset.id, form.dataset.year);
    toast('Saved');
  },
  'holiday-pay'(fd, form) {
    const e = readHolidayPay(form);
    if (!e.date) return toast('Pick the date it lands on.');
    if (!holidayPayAmount(e, jobById(e.jobId))) return toast('Put in the amount or the hours.');
    const id = form.dataset.id;
    update((st) => {
      st.holidayPay ||= [];
      const old = st.holidayPay.find((x) => x.id === id);
      if (old) {
        if (old.jobId !== e.jobId && st.received) {
          const from = `${old.jobId}:holiday:${id}`;
          if (st.received[from] !== undefined) st.received[`${e.jobId}:holiday:${id}`] = st.received[from];
          delete st.received[from];
        }
        Object.assign(old, e);
      } else st.holidayPay.push({ id: uid(), ...e });
    });
    closeSheet();
    toast(`Holiday pay saved for ${fmtDate(parseKey(e.date))}`);
  },
  'paid-hours'(fd) {
    let n = 0;
    update((st) => st.shifts.forEach((s) => {
      const v = fd.get(`h_${s.id}`);
      if (!v) return;
      s.paidHours = num(v);
      delete s.was24;
      n++;
    }));
    closeSheet();
    if (n) toast(`${plural(n, 'shift')} updated`);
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
      st.holidayPay = (st.holidayPay || []).filter((e) => e.jobId !== id);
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
  holiday: (el) => holidaySheet(el.dataset.id),
  'holiday-settings': (el) => holidaySettings(el.dataset.id),
  'holiday-off': (el) => {
    if (!confirm('Stop tracking holiday for this job? Your allowance, rules and the holiday pay worked out from them are removed. Time off already on your calendar stays.')) return;
    update(() => delete jobById(el.dataset.id).holiday);
    closeSheet();
  },
  'bl-add': () => document.getElementById('bl-list').insertAdjacentHTML('beforeend', blockedRow()),
  'book-leave': (el) => bookLeaveSheet(el.dataset.id),
  'edit-leave': (el) => editLeaveSheet(el.dataset.id, el.dataset.from, el.dataset.to, el.dataset.year),
  'delete-leave': (el) => {
    if (!confirm('Remove this time off from your calendar?')) return;
    const { id, from, to, year } = el.dataset;
    const job = jobById(id);
    update((st) => (st.shifts = st.shifts.filter((s) => !(isLeave(s, job) && s.date >= from && s.date <= to))));
    holidaySheet(id, year);
  },
  'holiday-pay': (el) => holidayPaySheet(state.holidayPay?.find((e) => e.id === el.dataset.id), el.dataset.job),
  'delete-holiday-pay': (el) => {
    if (!confirm('Delete this holiday pay?')) return;
    update((st) => {
      const e = st.holidayPay.find((x) => x.id === el.dataset.id);
      st.holidayPay = st.holidayPay.filter((x) => x !== e);
      if (e && st.received) delete st.received[`${e.jobId}:holiday:${e.id}`];
    });
    closeSheet();
  },
  'paid-hours': () => paidHoursSheet(),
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
    update((st) => st.shifts.push({ id: uid(), jobId: s.jobId, templateId: s.templateId, date, start: s.start, end: s.end, breakMins: s.breakMins, rate: s.rate, notes: s.notes, ...typeFields(s) }));
    closeSheet();
    toast(`Copied to ${fmtDate(parseKey(date))}`);
  },
  'add-template-shift': (el) => {
    const t = templateById(el.dataset.id);
    update((st) => st.shifts.push(shiftFromTemplate(t, el.dataset.date)));
    if (t.off && t.holiday) leaveAdded(t.jobId, [el.dataset.date]);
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
    download(`workmate-mileage-log-${taxYearLabel(y).replace('/', '-')}.csv`, mileageLogCsv(y, jobsById()), 'text/csv');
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
  'export-car-miles': () => {
    const { file, missing } = carMiles(state.shifts, jobsById(), { unit: unit() });
    if (!file.trips.length) return toast('No miles in your own car yet. Add the distance or odometer to a shift first.');
    download(`car-miles-${todayKey()}.json`, JSON.stringify(file, null, 2), 'application/json');
    toast(`${plural(file.trips.length, 'shift')} sent${missing ? `. ${plural(missing, 'shift')} left out with no miles` : ''}.`);
  },
  'export-ics': () => calendarSheet(),
  'export-backup': () => backupNow(),
  'drive-connect': () => driveConnectSheet(),
  'drive-go': async () => {
    const shown = document.getElementById('drive-error');
    if (shown) shown.innerHTML = '';
    try {
      if (!window.google?.accounts?.oauth2) await loadGoogle(); // not preloaded yet: the window may be blocked, tap again
      await getToken({ tap: true, consent: true });
    } catch (e) {
      if (e.cancelled) return;
      // Stays on screen, so it can be read out or sent to someone who can help.
      const box = document.getElementById('drive-error');
      if (box) box.innerHTML = `<p class="callout warn">${icon('flame')} <span>${esc(e.message)}</span></p>`;
      else toast(e.message);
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
  'add-file': () => addFileSheet(),
  'pick-add-file': () => document.getElementById('add-file').click(),
  'csv-template': () => download('workmate-blank-template.csv', csvTemplate(), 'text/csv'),
  'imp-go': async (el) => {
    if (!ui.imp) return;
    el.disabled = true;
    await snapshot('Before adding shifts from a file', true);
    // Worked out again from what's saved now, in case a shift was finished while the preview was open.
    const plan = planNow();
    if (plan.waiting) return importPreview(true);
    let r;
    update((st) => { r = applyImport(st, plan, ui.imp.choices, { file: ui.imp.name, kind: ui.imp.file.kind }); });
    ui.imp = null;
    closeSheet();
    render();
    toast([r.added ? `${plural(r.added, 'shift')} added` : '', r.changed ? `${r.changed} changed` : ''].filter(Boolean).join(', ') || 'Nothing added', r.added || r.changed ? { label: 'Undo', fn: undoLastImport } : undefined);
    if (driveOn() && (r.added || r.changed)) {
      driveDue();
      driveBackup({ quiet: true });
    }
  },
  'undo-import': () => {
    if (confirm(`${undoImportText(state.lastImport)}? Shifts you've changed since are kept.`)) undoLastImport();
  },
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
  const hp = e.target.closest('form[data-form="holiday-pay"]');
  if (hp) refreshHolidayPayForm(hp);
  const lf = e.target.closest('form[data-form="leave"]');
  if (lf) refreshLeaveForm(lf, e.target.name !== 'amount');
  const hf = e.target.closest('form[data-form="holiday"]');
  if (hf) refreshHolidayForm(hf);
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
    case 'holiday-year':
      holidaySheet(el.dataset.id, el.value);
      break;
    case 'holiday-pay-job':
      holidayPaySheet(null, el.value);
      break;
    case 'imp-job':
    case 'imp-type':
      ui.imp.map[el.dataset.change === 'imp-job' ? 'jobs' : 'types'][el.dataset.key] = el.value || undefined;
      importPreview(true);
      break;
    case 'imp-choice':
      ui.imp.choices[el.dataset.key] = el.value;
      importPreview(true);
      break;
    case 'mileage-year':
      mileageTaxSheet(num(el.value));
      break;
    case 'tax-region':
      update((st) => (st.settings.taxRegion = el.value));
      mileageTaxSheet(ui.taxYear);
      break;
    case 'tax-none':
    case 'tax-detail': {
      const [k, v] = el.dataset.change === 'tax-none' ? ['noTax', el.checked] : [el.dataset.key, el.value === '' ? '' : Math.max(0, num(el.value))];
      update((st) => {
        const y = { ...(st.settings.taxYears?.[ui.taxYear] || {}), [k]: v };
        if (v === '' || v === false) delete y[k];
        st.settings.taxYears = { ...st.settings.taxYears, [ui.taxYear]: y };
      });
      if (el.dataset.change === 'tax-detail') refreshMileageTax(ui.taxYear);
      else {
        const top = $sheet.querySelector('.sheet').scrollTop;
        mileageTaxSheet(ui.taxYear);
        $sheet.querySelector('.sheet').scrollTop = top;
      }
      break;
    }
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
      f.querySelector('[data-paid-hours]').hidden = !t.allDay || !!t.off;
      if (t.paidHours !== undefined) f.paidHours.value = t.paidHours;
      f.querySelector('[data-leave]').hidden = !(t.off && t.holiday && tracksHoliday(jobById(t.jobId)));
      break;
    }
    case 'stats-job':
      ui.statsJob = el.value;
      render();
      break;
  }
});

document.getElementById('add-file').addEventListener('change', (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (file) openAddFile(file);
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
