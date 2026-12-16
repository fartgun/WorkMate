import { state, update, save, onChange, jobById, templateById, shiftById, replaceAll } from './store.js';
import { shiftPay, shiftTimes, summarize, shiftsBetween, isWorked, dayKeys, deliveryMiles } from './calc.js';
import { shiftsCsv, shiftsIcs, backupJson, backupName } from './exporters.js';
import {
  uid, esc, dateKey, parseKey, todayKey, addDays, addMonths, startOfWeek, atTime, hhmm,
  fmtTime, fmtDate, fmtHours, fmtDuration, num, round2, weekdayNames, download, COLORS,
} from './util.js';

const $main = document.getElementById('main');
const $sheet = document.getElementById('sheet');
const $sheetBody = document.getElementById('sheet-body');
const $toast = document.getElementById('toast');

const ui = {
  view: 'home',
  calMonth: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  paint: null, // template id when quick-add painting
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
const unit = () => state.settings.distanceUnit;
const jobsById = () => Object.fromEntries(state.jobs.map((j) => [j.id, j]));
const jobColor = (s) => templateById(s.templateId)?.color || jobById(s.jobId)?.color || '#64748b';
const timeRange = (s) => {
  const { start, end } = shiftTimes(s);
  return `${fmtTime(start)} – ${s.actualStart && !s.actualEnd ? 'now' : fmtTime(end)}`;
};
const liveShift = () => (state.live ? shiftById(state.live.shiftId) : null);

// ---------- rendering ----------
function render() {
  const views = { home: viewHome, calendar: viewCalendar, stats: viewStats, settings: viewSettings };
  $main.innerHTML = views[ui.view]();
  document.querySelectorAll('.tabbar [data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === ui.view));
  tick();
}
onChange(render);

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
  const title = [showDate ? fmtDate(parseKey(s.date)) : null, tpl?.name || job?.name || 'Shift'].filter(Boolean).join(' · ');
  const sub = [timeRange(s), state.jobs.length > 1 || tpl ? job?.name : null, job?.delivery && worked ? `${p.deliveries} drops` : null].filter(Boolean).join(' · ');
  return `<button class="shift-row" data-action="edit-shift" data-id="${s.id}">
    <span class="swatch" style="background:${jobColor(s)}"></span>
    <span class="grow"><span class="title">${esc(title)}${s.actualStart && !s.actualEnd ? ' <span class="badge live-badge">LIVE</span>' : ''}</span><span class="sub">${esc(sub)}</span></span>
    <span class="right"><span class="${worked ? '' : 'muted'}">${money(p.total)}</span><small>${fmtHours(p.hours)}</small></span>
  </button>`;
}

// ---------- HOME ----------
function viewHome() {
  if (!state.jobs.length) return viewWelcome();
  const live = liveShift();
  let html = live ? liveCard(live) : startCard();

  // This week
  const ws = startOfWeek(new Date(), state.settings.weekStart);
  const weekShifts = shiftsBetween(state.shifts, dateKey(ws), dateKey(addDays(ws, 6)));
  const worked = weekShifts.filter((s) => isWorked(s));
  const sum = summarize(worked, jobsById());
  const planned = summarize(weekShifts.filter((s) => !isWorked(s)), jobsById());
  const anyDelivery = state.jobs.some((j) => j.delivery);
  html += `<section class="card" data-action="go" data-view="stats">
    <div class="card-head"><h3>This week</h3><span class="muted">${fmtDate(ws, { day: 'numeric', month: 'short' })} – ${fmtDate(addDays(ws, 6), { day: 'numeric', month: 'short' })}</span></div>
    <div class="stat-grid">
      <div><b>${money(sum.total)}</b><span>earned</span></div>
      <div><b>${fmtHours(sum.hours)}</b><span>worked</span></div>
      ${anyDelivery ? `<div><b>${sum.deliveries}</b><span>deliveries</span></div><div><b>${money(sum.tips)}</b><span>tips</span></div>` : `<div><b>${money(sum.perHour)}</b><span>per hour</span></div><div><b>${sum.shifts}</b><span>shifts</span></div>`}
    </div>
    ${planned.shifts ? `<p class="muted small">+ ${planned.shifts} more shift${planned.shifts > 1 ? 's' : ''} planned (${fmtHours(planned.hours)}, ~${money(planned.total)} before tips)</p>` : ''}
  </section>`;

  // Upcoming
  const now = new Date();
  const upcoming = state.shifts
    .filter((s) => !s.actualStart && shiftTimes(s).start > now)
    .sort((a, b) => shiftTimes(a).start - shiftTimes(b).start)
    .slice(0, 6);
  html += `<section class="card"><div class="card-head"><h3>Upcoming</h3><button class="link" data-action="new-shift">+ Add</button></div>
    ${upcoming.length ? upcoming.map((s) => shiftRow(s)).join('') : '<p class="muted">Nothing scheduled. Add shifts from the Calendar tab.</p>'}
  </section>`;

  // Recent
  const recent = state.shifts
    .filter((s) => isWorked(s) && s.id !== live?.id)
    .sort((a, b) => shiftTimes(b).start - shiftTimes(a).start)
    .slice(0, 3);
  if (recent.length) html += `<section class="card"><div class="card-head"><h3>Recent</h3></div>${recent.map((s) => shiftRow(s)).join('')}</section>`;
  return html;
}

function viewWelcome() {
  return `<section class="card welcome">
    <h2>Welcome to WorkMate</h2>
    <p class="muted">Your shift planner and pay tracker. Everything is stored on this device only.</p>
    <p>Start by adding the job you work. You can add more jobs later.</p>
    <button class="btn primary block" data-action="new-job" data-preset="delivery">Add a delivery driving job</button>
    <button class="btn block" data-action="new-job">Add another kind of job</button>
    <button class="btn ghost block" data-action="import">Restore from a backup</button>
  </section>`;
}

function startCard() {
  const today = todayKey();
  const now = new Date();
  // Scheduled shifts today (or started within the last few hours) not yet clocked
  const candidates = state.shifts
    .filter((s) => !s.actualStart && (s.date === today || s.date === dateKey(addDays(now, -1))))
    .filter((s) => shiftTimes(s).end > now)
    .sort((a, b) => shiftTimes(a).start - shiftTimes(b).start);
  return `<section class="card start">
    <h3>Ready to work?</h3>
    ${candidates.map((s) => `<button class="btn primary block" data-action="clock-in" data-id="${s.id}">Start ${esc(templateById(s.templateId)?.name || jobById(s.jobId)?.name || 'shift')} · ${timeRange(s)}</button>`).join('')}
    ${state.jobs.map((j) => `<button class="btn ${candidates.length ? '' : 'primary'} block" data-action="clock-in" data-job="${j.id}"><span class="swatch" style="background:${j.color}"></span> Start ${candidates.length ? 'unscheduled ' : ''}${esc(j.name)} shift now</button>`).join('')}
  </section>`;
}

function liveCard(s) {
  const job = jobById(s.jobId);
  const d = s.delivery || {};
  const p = shiftPay(s, job);
  const drops = (d.drops || []).slice(-5).reverse();
  return `<section class="card live">
    <div class="live-head"><span class="dot"></span> On shift · ${esc(job?.name || '')}</div>
    <div class="elapsed" data-elapsed="${s.actualStart}">0:00:00</div>
    <div class="muted center">Started ${fmtTime(new Date(s.actualStart))}${s.breakMins ? ` · ${s.breakMins}m break` : ''} · <b data-live-earned>${money(p.total)}</b> so far</div>
    ${job?.delivery ? `
      <div class="stat-grid three">
        <div><b>${num(d.count)}</b><span>deliveries</span></div>
        <div><b>${money(p.tips)}</b><span>tips</span></div>
        <div><b>${p.hours > 0.1 ? (num(d.count) / p.hours).toFixed(1) : '–'}</b><span>per hour</span></div>
      </div>
      <button class="btn huge primary block" data-action="drop">+1 Delivery</button>
      <div class="btn-row">
        <button class="btn" data-action="tip">+ Tip</button>
        <button class="btn" data-action="odo">${d.odoStart ? `Odo ${esc(d.odoStart)}` : 'Odometer'}</button>
        <button class="btn" data-action="undo-drop" ${num(d.count) ? '' : 'disabled'}>Undo</button>
      </div>
      ${drops.length ? `<ul class="drops">${drops.map((x, i) => `<li><span>#${num(d.count) - i}</span><span class="muted">${fmtTime(new Date(x.at))}</span><span>${x.tip ? `${money(x.tip)} ${x.tipType}` : '<span class="muted">no tip</span>'}</span></li>`).join('')}</ul>` : ''}
    ` : ''}
    <div class="btn-row">
      <button class="btn" data-action="edit-shift" data-id="${s.id}">Edit</button>
      <button class="btn danger" data-action="clock-out">Clock out</button>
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

  let cells = '';
  for (let i = 0; i < 42; i++) {
    const d = addDays(gridStart, i);
    if (i === 35 && d.getMonth() !== m.getMonth()) break;
    const k = dateKey(d);
    const list = byDate[k] || [];
    cells += `<button class="cal-cell${d.getMonth() !== m.getMonth() ? ' dim' : ''}${k === today ? ' today' : ''}" data-action="day" data-date="${k}">
      <span class="dnum">${d.getDate()}</span>
      ${list.slice(0, 3).map((s) => `<span class="pill" style="--c:${jobColor(s)}">${esc(templateById(s.templateId)?.short || fmtShort(s))}</span>`).join('')}
    </button>`;
  }

  const monthShifts = shiftsBetween(state.shifts, dateKey(m), dateKey(addDays(addMonths(m, 1), -1)));
  const sum = summarize(monthShifts, jobsById());
  const tpls = state.templates;

  return `<div class="cal-head">
      <button class="icon-btn" data-action="cal-move" data-n="-1" aria-label="Previous month">‹</button>
      <button class="cal-title" data-action="cal-today">${m.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</button>
      <button class="icon-btn" data-action="cal-move" data-n="1" aria-label="Next month">›</button>
    </div>
    <div class="paint-bar">
      ${tpls.length ? tpls.map((t) => `<button class="chip${ui.paint === t.id ? ' on' : ''}" style="--c:${t.color || jobById(t.jobId)?.color}" data-action="paint" data-id="${t.id}">${esc(t.short || t.name)}</button>`).join('') : ''}
      <button class="chip add" data-action="new-template">+ Shift type</button>
    </div>
    ${ui.paint ? `<p class="hint">Quick add: tap days to add or remove <b>${esc(templateById(ui.paint)?.name)}</b>. Tap the chip again to stop.</p>` : ''}
    <div class="cal-grid">
      ${weekdayNames(ws, 'narrow').map((w) => `<span class="wd">${w}</span>`).join('')}
      ${cells}
    </div>
    <section class="card">
      <div class="stat-grid">
        <div><b>${sum.shifts}</b><span>shifts</span></div>
        <div><b>${fmtHours(sum.hours)}</b><span>hours</span></div>
        <div><b>${money(sum.wage + sum.mileagePay)}</b><span>pay</span></div>
        <div><b>${money(sum.tips)}</b><span>tips</span></div>
      </div>
      <p class="muted small">Totals for ${m.toLocaleDateString(undefined, { month: 'long' })}, including planned shifts (planned shifts have no tips yet).</p>
    </section>`;
}

const fmtShort = (s) => {
  const d = shiftTimes(s).start;
  return d.getMinutes() ? hhmm(d) : String(d.getHours());
};

function openDay(key) {
  const list = state.shifts.filter((s) => s.date === key).sort((a, b) => shiftTimes(a).start - shiftTimes(b).start);
  openSheet(`<h2>${fmtDate(parseKey(key), { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
    ${list.length ? list.map((s) => shiftRow(s, { showDate: false })).join('') : '<p class="muted">No shifts.</p>'}
    ${state.templates.length ? `<h4>Add</h4><div class="chip-wrap">${state.templates.map((t) => `<button class="chip" style="--c:${t.color || jobById(t.jobId)?.color}" data-action="add-template-shift" data-id="${t.id}" data-date="${key}">+ ${esc(t.name)}</button>`).join('')}</div>` : ''}
    <button class="btn primary block" data-action="new-shift" data-date="${key}">+ Custom shift</button>`);
}

function togglePaint(key) {
  const t = templateById(ui.paint);
  if (!t) return;
  const existing = state.shifts.find((s) => s.date === key && s.templateId === t.id);
  if (existing) {
    if (existing.actualStart || num(existing.delivery?.count)) return toast('That shift has logged data – open the day to delete it.');
    update((st) => (st.shifts = st.shifts.filter((s) => s !== existing)));
  } else {
    update((st) => st.shifts.push(shiftFromTemplate(t, key)));
  }
}

const shiftFromTemplate = (t, date) => ({ id: uid(), jobId: t.jobId, templateId: t.id, date, start: t.start, end: t.end, breakMins: num(t.breakMins) });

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
    case 'year': {
      const y = now.getFullYear() + o;
      return { from: new Date(y, 0, 1), to: new Date(y, 11, 31), label: String(y) };
    }
    default: {
      const keys = state.shifts.map((s) => s.date).sort();
      const from = keys.length ? parseKey(keys[0]) : now;
      return { from, to: now, label: 'All time' };
    }
  }
}

function viewStats() {
  const { from, to, label } = statsRange();
  const fromK = dateKey(from), toK = dateKey(to);
  const jobsMap = jobsById();
  let inRange = shiftsBetween(state.shifts, fromK, toK);
  if (ui.statsJob !== 'all') inRange = inRange.filter((s) => s.jobId === ui.statsJob);
  const worked = inRange.filter((s) => isWorked(s));
  const planned = inRange.filter((s) => !isWorked(s));
  const sum = summarize(worked, jobsMap);
  const psum = summarize(planned, jobsMap);
  const hasDelivery = worked.some((s) => jobsMap[s.jobId]?.delivery);

  // Chart buckets
  let buckets;
  if (ui.statsPeriod === 'week' || ui.statsPeriod === 'month') {
    buckets = dayKeys(fromK, toK).map((k) => ({ key: k, label: ui.statsPeriod === 'week' ? parseKey(k).toLocaleDateString(undefined, { weekday: 'narrow' }) : String(parseKey(k).getDate()), long: fmtDate(parseKey(k)), match: (s) => s.date === k }));
  } else {
    const months = [];
    for (let d = new Date(from.getFullYear(), from.getMonth(), 1); d <= to; d = addMonths(d, 1)) months.push(new Date(d));
    buckets = months.map((d) => {
      const prefix = dateKey(d).slice(0, 7);
      return { key: prefix, label: d.toLocaleDateString(undefined, { month: 'narrow' }), long: d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }), match: (s) => s.date.startsWith(prefix) };
    });
  }
  buckets.forEach((b) => (b.sum = summarize(worked.filter(b.match), jobsMap)));
  const max = Math.max(1, ...buckets.map((b) => b.sum.total));
  const showEvery = buckets.length > 16 ? Math.ceil(buckets.length / 8) : 1;

  const chart = `<div class="chart" role="img" aria-label="Earnings by ${ui.statsPeriod === 'week' || ui.statsPeriod === 'month' ? 'day' : 'month'}">
      <div class="legend"><span><i style="background:var(--series-1)"></i>Pay</span><span><i style="background:var(--series-2)"></i>Tips</span></div>
      <div class="bars">
        ${buckets.map((b, i) => {
          const pay = b.sum.wage + b.sum.mileagePay;
          const tip = b.sum.tips;
          const tipText = tip ? ` + ${money(tip)} tips` : '';
          return `<button class="bar" data-action="bar-tip" data-tip="${esc(`${b.long}: ${money(b.sum.total)} (${money(pay)} pay${tipText}, ${fmtHours(b.sum.hours)})`)}" aria-label="${esc(b.long)} ${money(b.sum.total)}">
            <span class="stack" style="height:${(b.sum.total / max) * 100}%">
              ${tip ? `<span class="seg tips" style="flex:${tip}"></span>` : ''}
              ${pay ? `<span class="seg pay" style="flex:${pay}"></span>` : ''}
            </span>
            <span class="bl">${i % showEvery === 0 ? b.label : ''}</span>
          </button>`;
        }).join('')}
      </div>
      <div class="bar-readout muted small" id="bar-readout">Tap a bar for details</div>
    </div>`;

  // Weekday averages (delivery insight)
  let weekdayTable = '';
  if (worked.length >= 3) {
    const names = weekdayNames(state.settings.weekStart, 'short');
    const rows = names.map((n, i) => {
      const dow = (i + state.settings.weekStart) % 7;
      const ss = summarize(worked.filter((s) => parseKey(s.date).getDay() === dow), jobsMap);
      return { n, ss };
    }).filter((r) => r.ss.shifts);
    weekdayTable = `<section class="card"><div class="card-head"><h3>By day of week</h3></div>
      <table class="tbl"><thead><tr><th></th><th>Shifts</th><th>Avg/shift</th><th>Per hour</th>${hasDelivery ? '<th>Tips/drop</th>' : ''}</tr></thead>
      <tbody>${rows.map(({ n, ss }) => `<tr><td>${n}</td><td>${ss.shifts}</td><td>${money(ss.total / ss.shifts)}</td><td>${money(ss.perHour)}</td>${hasDelivery ? `<td>${ss.deliveries ? money(ss.perDelivery) : '–'}</td>` : ''}</tr>`).join('')}</tbody></table></section>`;
  }

  const periods = [['week', 'Week'], ['month', 'Month'], ['year', 'Year'], ['all', 'All']];
  return `<div class="seg-ctl">${periods.map(([k, l]) => `<button class="${ui.statsPeriod === k ? 'on' : ''}" data-action="stats-period" data-p="${k}">${l}</button>`).join('')}</div>
    <div class="cal-head">
      ${ui.statsPeriod !== 'all' ? '<button class="icon-btn" data-action="stats-move" data-n="-1" aria-label="Previous">‹</button>' : '<span></span>'}
      <span class="cal-title">${label}</span>
      ${ui.statsPeriod !== 'all' ? `<button class="icon-btn" data-action="stats-move" data-n="1" aria-label="Next">›</button>` : '<span></span>'}
    </div>
    ${state.jobs.length > 1 ? `<select class="job-filter" data-change="stats-job"><option value="all">All jobs</option>${state.jobs.map((j) => `<option value="${j.id}" ${ui.statsJob === j.id ? 'selected' : ''}>${esc(j.name)}</option>`).join('')}</select>` : ''}
    <section class="card hero">
      <div class="hero-num">${money(sum.total)}</div>
      <div class="muted">earned over ${fmtHours(sum.hours)} · ${sum.shifts} shift${sum.shifts === 1 ? '' : 's'}</div>
      <div class="stat-grid">
        <div><b>${money(sum.perHour)}</b><span>per hour (all in)</span></div>
        <div><b>${money(sum.wage)}</b><span>wages</span></div>
        ${hasDelivery ? `<div><b>${money(sum.mileagePay)}</b><span>mileage pay</span></div><div><b>${money(sum.tips)}</b><span>tips</span></div>` : ''}
      </div>
      ${psum.shifts ? `<p class="muted small">Plus ${psum.shifts} planned shift${psum.shifts === 1 ? '' : 's'}: ${fmtHours(psum.hours)}, ~${money(psum.total)} before tips.</p>` : ''}
    </section>
    ${chart}
    ${hasDelivery ? `<section class="card"><div class="card-head"><h3>Delivery</h3></div>
      <div class="stat-grid">
        <div><b>${sum.deliveries}</b><span>deliveries</span></div>
        <div><b>${sum.deliveriesPerHour.toFixed(1)}</b><span>per hour</span></div>
        <div><b>${money(sum.perDelivery)}</b><span>avg tip / drop</span></div>
        <div><b>${money(sum.cashTips)} / ${money(sum.cardTips)}</b><span>cash / card tips</span></div>
        <div><b>${round2(sum.miles)} ${unit()}</b><span>driven</span></div>
        <div><b>${money(sum.net)}</b><span>after fuel (~${money(sum.fuelCost)})</span></div>
      </div></section>` : ''}
    ${weekdayTable}
    <section class="card"><div class="card-head"><h3>Shifts</h3><button class="link" data-action="export-csv">Export CSV</button></div>
      ${inRange.length ? [...inRange].sort((a, b) => shiftTimes(b).start - shiftTimes(a).start).map((s) => shiftRow(s)).join('') : '<p class="muted">No shifts in this period.</p>'}
    </section>`;
}

// ---------- SETTINGS ----------
function viewSettings() {
  const st = state.settings;
  const currencies = ['GBP', 'USD', 'EUR', 'AUD', 'NZD', 'CAD', 'INR', 'ZAR'];
  if (!currencies.includes(st.currency)) currencies.unshift(st.currency);
  return `<section class="card"><div class="card-head"><h3>Jobs</h3><button class="link" data-action="new-job">+ Add</button></div>
      ${state.jobs.map((j) => `<button class="shift-row" data-action="edit-job" data-id="${j.id}"><span class="swatch" style="background:${j.color}"></span><span class="grow"><span class="title">${esc(j.name)}</span><span class="sub">${money(j.rate)}/h${j.delivery ? ` · ${money(j.perDelivery)}/drop${num(j.perMile) ? ` · ${money(j.perMile)}/${unit()}` : ''}` : ''}</span></span><span class="right">›</span></button>`).join('') || '<p class="muted">No jobs yet.</p>'}
    </section>
    <section class="card"><div class="card-head"><h3>Shift types</h3><button class="link" data-action="new-template">+ Add</button></div>
      <p class="muted small">Reusable shifts (e.g. "Close 17:00–23:00") for one-tap scheduling in the Calendar.</p>
      ${state.templates.map((t) => `<button class="shift-row" data-action="edit-template" data-id="${t.id}"><span class="swatch" style="background:${t.color || jobById(t.jobId)?.color}"></span><span class="grow"><span class="title">${esc(t.name)} <span class="badge">${esc(t.short || '')}</span></span><span class="sub">${t.start}–${t.end}${num(t.breakMins) ? ` · ${t.breakMins}m break` : ''} · ${esc(jobById(t.jobId)?.name || '')}</span></span><span class="right">›</span></button>`).join('')}
    </section>
    <section class="card"><div class="card-head"><h3>Preferences</h3></div>
      <label class="field"><span>Currency</span><select data-change="setting" data-key="currency">${currencies.map((c) => `<option ${c === st.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      <label class="field"><span>Distance</span><select data-change="setting" data-key="distanceUnit"><option value="mi" ${st.distanceUnit === 'mi' ? 'selected' : ''}>Miles</option><option value="km" ${st.distanceUnit === 'km' ? 'selected' : ''}>Kilometres</option></select></label>
      <label class="field"><span>Week starts</span><select data-change="setting" data-key="weekStart">${[1, 0, 6].map((d) => `<option value="${d}" ${st.weekStart === d ? 'selected' : ''}>${weekdayNames(d, 'long')[0]}</option>`).join('')}</select></label>
    </section>
    <section class="card"><div class="card-head"><h3>Your data</h3></div>
      <p class="muted small">Data lives only on this device, in this browser. Export a backup now and then – especially before changing phone, browser or the app's web address.</p>
      <button class="btn block" data-action="export-backup">Export backup (.json)</button>
      <button class="btn block" data-action="import">Restore backup…</button>
      <button class="btn block" data-action="export-ics">Export shifts to calendar (.ics)</button>
      <button class="btn block" data-action="export-csv-all">Export all shifts (CSV)</button>
      <button class="btn danger ghost block" data-action="reset">Erase everything</button>
    </section>
    <p class="muted small center">WorkMate · ${state.shifts.length} shifts stored</p>`;
}

// ---------- sheets / forms ----------
function openSheet(html) {
  $sheetBody.innerHTML = html;
  $sheet.hidden = false;
  requestAnimationFrame(() => $sheet.classList.add('open'));
}
function closeSheet() {
  $sheet.classList.remove('open');
  setTimeout(() => {
    $sheet.hidden = true;
    $sheetBody.innerHTML = '';
  }, 200);
}

let toastTimer;
function toast(msg, action) {
  $toast.innerHTML = `<span>${esc(msg)}</span>${action ? `<button data-action="toast-act">${esc(action.label)}</button>` : ''}`;
  $toast.classList.add('show');
  toast.act = action?.fn;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $toast.classList.remove('show'), action ? 6000 : 3000);
}

const field = (label, input, extra = '') => `<label class="field ${extra}"><span>${label}</span>${input}</label>`;
const moneyInput = (name, value, placeholder = '0.00') => `<input name="${name}" type="number" inputmode="decimal" step="0.01" min="0" value="${esc(value ?? '')}" placeholder="${placeholder}">`;
const colorPicker = (current) => `<div class="colors">${COLORS.map((c) => `<label><input type="radio" name="color" value="${c}" ${c === current ? 'checked' : ''}><span style="background:${c}"></span></label>`).join('')}</div>`;

function jobForm(job, preset) {
  const j = job || { name: preset === 'delivery' ? 'Delivery driver' : '', color: COLORS[state.jobs.length % COLORS.length], rate: '', delivery: preset === 'delivery', perDelivery: '', perMile: '', costPerMile: '' };
  openSheet(`<h2>${job ? 'Edit job' : 'New job'}</h2>
    <form data-form="job" data-id="${job?.id || ''}">
      ${field('Name', `<input name="name" required value="${esc(j.name)}" placeholder="e.g. Delivery driver">`)}
      ${field('Hourly rate', moneyInput('rate', j.rate))}
      ${field('Colour', colorPicker(j.color))}
      <label class="toggle"><input type="checkbox" name="delivery" ${j.delivery ? 'checked' : ''} data-change="toggle-section" data-target="#job-del"> Delivery driving (track deliveries, tips, mileage)</label>
      <div id="job-del" ${j.delivery ? '' : 'hidden'}>
        ${field('Paid per delivery', moneyInput('perDelivery', j.perDelivery), 'half')}
        ${field(`Paid per ${unit()}`, moneyInput('perMile', j.perMile), 'half')}
        ${field(`Your fuel/running cost per ${unit()} (optional, for "after fuel" figures)`, moneyInput('costPerMile', j.costPerMile))}
      </div>
      <button class="btn primary block" type="submit">Save</button>
      ${job ? `<button class="btn danger ghost block" type="button" data-action="delete-job" data-id="${job.id}">Delete job</button>` : ''}
    </form>`);
}

function templateForm(t) {
  if (!state.jobs.length) return toast('Add a job first.');
  const x = t || { name: '', short: '', jobId: state.jobs[0].id, start: '17:00', end: '23:00', breakMins: 0, color: '' };
  openSheet(`<h2>${t ? 'Edit shift type' : 'New shift type'}</h2>
    <form data-form="template" data-id="${t?.id || ''}">
      ${field('Name', `<input name="name" required value="${esc(x.name)}" placeholder="e.g. Close, Lunch, Double">`)}
      ${field('Short label (calendar)', `<input name="short" maxlength="4" value="${esc(x.short)}" placeholder="e.g. C">`, 'half')}
      ${field('Job', `<select name="jobId">${state.jobs.map((j) => `<option value="${j.id}" ${j.id === x.jobId ? 'selected' : ''}>${esc(j.name)}</option>`).join('')}</select>`, 'half')}
      ${field('Start', `<input name="start" type="time" required value="${x.start}">`, 'third')}
      ${field('End', `<input name="end" type="time" required value="${x.end}">`, 'third')}
      ${field('Break (min)', `<input name="breakMins" type="number" inputmode="numeric" min="0" value="${num(x.breakMins)}">`, 'third')}
      ${field('Colour (blank = job colour)', colorPicker(x.color))}
      <button class="btn primary block" type="submit">Save</button>
      ${t ? `<button class="btn danger ghost block" type="button" data-action="delete-template" data-id="${t.id}">Delete shift type</button>` : ''}
    </form>`);
}

function shiftForm(s, date) {
  if (!state.jobs.length) return toast('Add a job first.');
  const isNew = !s;
  const live = s && s.actualStart && !s.actualEnd;
  const x = s || { jobId: state.jobs[0].id, date: date || todayKey(), start: '17:00', end: '23:00', breakMins: 0, notes: '' };
  const times = s ? shiftTimes(s) : null;
  const startV = s ? hhmm(times.start) : x.start;
  const endV = s && !live ? hhmm(times.end) : x.end;
  const d = x.delivery || {};
  const job = jobById(x.jobId);
  openSheet(`<h2>${isNew ? 'New shift' : live ? 'Live shift' : 'Edit shift'}</h2>
    <form data-form="shift" data-id="${s?.id || ''}">
      ${field('Job', `<select name="jobId" data-change="shift-job">${state.jobs.map((j) => `<option value="${j.id}" ${j.id === x.jobId ? 'selected' : ''}>${esc(j.name)}</option>`).join('')}</select>`, 'half')}
      ${field('Shift type', `<select name="templateId" data-change="shift-tpl"><option value="">Custom</option>${state.templates.map((t) => `<option value="${t.id}" ${t.id === x.templateId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>`, 'half')}
      ${field('Date', `<input name="date" type="date" required value="${x.date}">`)}
      ${field('Start', `<input name="start" type="time" required value="${startV}">`, 'third')}
      ${field('End', live ? '<input disabled value="running">' : `<input name="end" type="time" required value="${endV}">`, 'third')}
      ${field('Break (min)', `<input name="breakMins" type="number" inputmode="numeric" min="0" value="${num(x.breakMins)}">`, 'third')}
      ${field(`Hourly rate (blank = job rate${job ? ` ${money(job.rate)}` : ''})`, moneyInput('rate', x.rate, ''))}
      <div id="shift-del" ${job?.delivery ? '' : 'hidden'}>
        <h4>Delivery</h4>
        ${field('Deliveries', `<input name="count" type="number" inputmode="numeric" min="0" value="${num(d.count) || ''}" placeholder="0">`, 'third')}
        ${field('Cash tips', moneyInput('cashTips', d.cashTips || ''), 'third')}
        ${field('Card tips', moneyInput('cardTips', d.cardTips || ''), 'third')}
        ${field('Odometer start', `<input name="odoStart" type="number" inputmode="decimal" value="${esc(d.odoStart ?? '')}">`, 'third')}
        ${field('Odometer end', `<input name="odoEnd" type="number" inputmode="decimal" value="${esc(d.odoEnd ?? '')}">`, 'third')}
        ${field(`or ${unit()} driven`, `<input name="miles" type="number" inputmode="decimal" step="0.1" value="${esc(d.miles ?? '')}">`, 'third')}
      </div>
      ${field('Other tips / bonus', moneyInput('otherTips', x.otherTips || ''))}
      ${field('Notes', `<textarea name="notes" rows="2">${esc(x.notes || '')}</textarea>`)}
      ${isNew ? field('Repeat weekly', `<select name="repeat">${[0, 1, 2, 3, 4, 6, 8, 12, 26].map((n) => `<option value="${n}">${n ? `for ${n} more week${n > 1 ? 's' : ''}` : "Don't repeat"}</option>`).join('')}</select>`) : ''}
      <button class="btn primary block" type="submit">Save</button>
      ${s ? `<button class="btn ghost block" type="button" data-action="duplicate-shift" data-id="${s.id}">Duplicate to another day</button>` : ''}
      ${s && !live ? `<button class="btn danger ghost block" type="button" data-action="delete-shift" data-id="${s.id}">Delete shift</button>` : ''}
    </form>`);
}

function tipForm(dropId) {
  openSheet(`<h2>Add tip</h2>
    <form data-form="tip" data-drop="${dropId || ''}">
      <div class="seg-ctl radio"><label><input type="radio" name="tipType" value="cash" checked><span>Cash</span></label><label><input type="radio" name="tipType" value="card"><span>Card / app</span></label></div>
      <div class="chip-wrap quick">${[1, 2, 3, 5, 10].map((v) => `<button type="button" class="chip" data-action="tip-quick" data-v="${v}">${money(v)}</button>`).join('')}</div>
      ${field('Amount', `<input name="amount" type="number" inputmode="decimal" step="0.01" min="0" required autofocus>`)}
      <button class="btn primary block" type="submit">Add tip</button>
    </form>`);
  setTimeout(() => $sheetBody.querySelector('[name=amount]')?.focus(), 250);
}

function clockOutForm() {
  const s = liveShift();
  const job = jobById(s.jobId);
  const d = s.delivery || {};
  openSheet(`<h2>Clock out</h2>
    <p class="muted">Started ${fmtTime(new Date(s.actualStart))} · <span data-elapsed="${s.actualStart}"></span></p>
    <form data-form="clockout">
      ${field('Unpaid break (min)', `<input name="breakMins" type="number" inputmode="numeric" min="0" value="${num(s.breakMins)}">`)}
      ${job?.delivery ? `
        ${field('Deliveries', `<input name="count" type="number" inputmode="numeric" min="0" value="${num(d.count)}">`, 'third')}
        ${field('Cash tips', moneyInput('cashTips', round2(num(d.cashTips))), 'third')}
        ${field('Card tips', moneyInput('cardTips', round2(num(d.cardTips))), 'third')}
        ${field('Odometer start', `<input name="odoStart" type="number" inputmode="decimal" value="${esc(d.odoStart ?? '')}">`, 'half')}
        ${field('Odometer end', `<input name="odoEnd" type="number" inputmode="decimal" value="${esc(d.odoEnd ?? '')}">`, 'half')}
        ${field(`or ${unit()} driven`, `<input name="miles" type="number" inputmode="decimal" step="0.1" value="${esc(d.miles ?? '')}">`)}
      ` : ''}
      <button class="btn danger block" type="submit">Clock out now</button>
    </form>`);
  tick();
}

function readDelivery(fd, prev = {}) {
  const opt = (k) => (fd.get(k) === '' || fd.get(k) === null ? undefined : num(fd.get(k)));
  return { ...prev, count: num(fd.get('count')), cashTips: num(fd.get('cashTips')), cardTips: num(fd.get('cardTips')), odoStart: opt('odoStart'), odoEnd: opt('odoEnd'), miles: opt('miles') };
}

const forms = {
  job(fd, form) {
    const id = form.dataset.id;
    const data = { name: fd.get('name').trim(), rate: num(fd.get('rate')), color: fd.get('color') || COLORS[0], delivery: fd.get('delivery') === 'on', perDelivery: num(fd.get('perDelivery')), perMile: num(fd.get('perMile')), costPerMile: num(fd.get('costPerMile')) };
    update((st) => {
      if (id) Object.assign(st.jobs.find((j) => j.id === id), data);
      else st.jobs.push({ id: uid(), ...data });
    });
    closeSheet();
    toast(id ? 'Job saved' : 'Job added – you can start a shift from Home');
  },
  template(fd, form) {
    const id = form.dataset.id;
    const data = { name: fd.get('name').trim(), short: fd.get('short').trim(), jobId: fd.get('jobId'), start: fd.get('start'), end: fd.get('end'), breakMins: num(fd.get('breakMins')), color: fd.get('color') || '' };
    update((st) => {
      if (id) Object.assign(st.templates.find((t) => t.id === id), data);
      else st.templates.push({ id: uid(), ...data });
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
    if (job?.delivery) data.delivery = readDelivery(fd, existing?.delivery);
    update((st) => {
      if (existing) {
        if (live) {
          if (data.start !== hhmm(new Date(existing.actualStart)) || data.date !== existing.date) existing.actualStart = atTime(data.date, data.start).toISOString();
        } else {
          delete existing.actualStart; // times in the form are now the source of truth
          delete existing.actualEnd;
        }
        Object.assign(existing, data);
      } else {
        const n = num(fd.get('repeat'));
        for (let i = 0; i <= n; i++) st.shifts.push({ id: uid(), ...data, date: dateKey(addDays(parseKey(data.date), 7 * i)) });
      }
    });
    closeSheet();
    toast('Shift saved');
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
      if (drop && !drop.tip) {
        drop.tip = amount;
        drop.tipType = type;
      } else if (drop) {
        drop.tip = round2(drop.tip + amount);
        if (drop.tipType !== type) drop.tipType = 'mixed';
      }
      if (type === 'cash') d.cashTips = round2(num(d.cashTips) + amount);
      else d.cardTips = round2(num(d.cardTips) + amount);
    });
    closeSheet();
    toast(`${money(amount)} ${type} tip added`);
  },
  odo(fd) {
    update(() => {
      const s = liveShift();
      const d = (s.delivery ||= { count: 0, cashTips: 0, cardTips: 0, drops: [] });
      d.odoStart = fd.get('odoStart') === '' ? undefined : num(fd.get('odoStart'));
    });
    closeSheet();
  },
  clockout(fd) {
    const s = liveShift();
    const job = jobById(s.jobId);
    update((st) => {
      const now = new Date();
      s.actualEnd = now.toISOString();
      s.start = hhmm(new Date(s.actualStart));
      s.end = hhmm(now);
      s.breakMins = num(fd.get('breakMins'));
      if (job?.delivery) s.delivery = readDelivery(fd, s.delivery);
      st.live = null;
    });
    closeSheet();
    const p = shiftPay(s, job);
    toast(`Shift done: ${fmtHours(p.hours)}, ${money(p.total)}${job?.delivery ? ` (${money(p.tips)} tips)` : ''}`);
  },
};

// ---------- actions ----------
const actions = {
  go: (el) => { ui.view = el.dataset.view; render(); window.scrollTo(0, 0); },
  'new-job': (el) => jobForm(null, el.dataset.preset),
  'edit-job': (el) => jobForm(jobById(el.dataset.id)),
  'delete-job': (el) => {
    const id = el.dataset.id;
    const n = state.shifts.filter((s) => s.jobId === id).length;
    if (!confirm(`Delete this job${n ? ` and its ${n} shift${n > 1 ? 's' : ''}` : ''}?`)) return;
    update((st) => {
      st.jobs = st.jobs.filter((j) => j.id !== id);
      st.templates = st.templates.filter((t) => t.jobId !== id);
      st.shifts = st.shifts.filter((s) => s.jobId !== id);
      if (st.live && !st.shifts.some((s) => s.id === st.live.shiftId)) st.live = null;
    });
    closeSheet();
  },
  'new-template': () => templateForm(),
  'edit-template': (el) => templateForm(templateById(el.dataset.id)),
  'delete-template': (el) => {
    if (!confirm('Delete this shift type? Existing shifts are kept.')) return;
    update((st) => {
      st.templates = st.templates.filter((t) => t.id !== el.dataset.id);
      st.shifts.forEach((s) => { if (s.templateId === el.dataset.id) delete s.templateId; });
    });
    if (ui.paint === el.dataset.id) ui.paint = null;
    closeSheet();
  },
  'new-shift': (el) => shiftForm(null, el.dataset.date),
  'edit-shift': (el) => shiftForm(shiftById(el.dataset.id)),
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
    if (liveShift()) return toast('You are already clocked in.');
    const now = new Date();
    update((st) => {
      let s = el.dataset.id && shiftById(el.dataset.id);
      if (!s) {
        s = { id: uid(), jobId: el.dataset.job, date: todayKey(), start: hhmm(now), end: hhmm(new Date(now.getTime() + 4 * 36e5)), breakMins: 0 };
        st.shifts.push(s);
      }
      s.actualStart = now.toISOString();
      delete s.actualEnd;
      if (jobById(s.jobId)?.delivery) s.delivery ||= { count: 0, cashTips: 0, cardTips: 0, drops: [] };
      st.live = { shiftId: s.id };
    });
    toast('Clocked in – drive safe!');
  },
  'clock-out': () => clockOutForm(),
  drop: () => {
    let dropId, count;
    update(() => {
      const s = liveShift();
      const d = (s.delivery ||= { count: 0, cashTips: 0, cardTips: 0, drops: [] });
      d.drops ||= [];
      dropId = uid();
      d.drops.push({ id: dropId, at: new Date().toISOString(), tip: 0, tipType: '' });
      d.count = num(d.count) + 1;
      count = d.count;
    });
    navigator.vibrate?.(30);
    toast(`Delivery #${count} logged`, { label: 'Add tip', fn: () => tipForm(dropId) });
  },
  'undo-drop': () => {
    update(() => {
      const d = liveShift()?.delivery;
      if (!d || !num(d.count)) return;
      const last = d.drops?.pop();
      if (last?.tip) {
        if (last.tipType === 'card') d.cardTips = round2(num(d.cardTips) - last.tip);
        else d.cashTips = round2(num(d.cashTips) - last.tip);
      }
      d.count = num(d.count) - 1;
    });
    toast('Last delivery removed');
  },
  tip: () => tipForm(),
  'tip-quick': (el) => {
    const input = $sheetBody.querySelector('[name=amount]');
    input.value = el.dataset.v;
    input.form.requestSubmit();
  },
  odo: () => {
    const d = liveShift()?.delivery || {};
    openSheet(`<h2>Starting odometer</h2><form data-form="odo">${field('Odometer reading at start', `<input name="odoStart" type="number" inputmode="decimal" value="${esc(d.odoStart ?? '')}" autofocus>`)}<p class="muted small">You'll enter the end reading when you clock out.</p><button class="btn primary block">Save</button></form>`);
  },
  'toast-act': () => { $toast.classList.remove('show'); toast.act?.(); },
  'cal-move': (el) => { ui.calMonth = addMonths(ui.calMonth, num(el.dataset.n)); render(); },
  'cal-today': () => { ui.calMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1); render(); },
  paint: (el) => { ui.paint = ui.paint === el.dataset.id ? null : el.dataset.id; render(); },
  day: (el) => (ui.paint ? togglePaint(el.dataset.date) : openDay(el.dataset.date)),
  'stats-period': (el) => { ui.statsPeriod = el.dataset.p; ui.statsOffset = 0; render(); },
  'stats-move': (el) => { ui.statsOffset += num(el.dataset.n); render(); },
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
  'export-ics': () => {
    const upcoming = state.shifts.filter((s) => s.date >= dateKey(addDays(new Date(), -7)));
    download('workmate-shifts.ics', shiftsIcs(upcoming), 'text/calendar');
    toast('Open the file to add shifts to your phone calendar');
  },
  'export-backup': () => download(backupName(), backupJson(), 'application/json'),
  import: () => document.getElementById('import-file').click(),
  reset: () => {
    if (!confirm('Erase ALL WorkMate data on this device? Export a backup first if unsure.')) return;
    if (prompt('Type ERASE to confirm') !== 'ERASE') return;
    replaceAll({});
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
  forms[form.dataset.form]?.(new FormData(form), form);
});

document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-change]');
  if (!el) return;
  switch (el.dataset.change) {
    case 'setting': {
      const v = el.dataset.key === 'weekStart' ? Number(el.value) : el.value;
      update((st) => (st.settings[el.dataset.key] = v));
      break;
    }
    case 'toggle-section':
      document.querySelector(el.dataset.target).hidden = !el.checked;
      break;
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
      document.getElementById('shift-del').hidden = !jobById(t.jobId)?.delivery;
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
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.shifts) || !Array.isArray(data.jobs)) throw new Error('Not a WorkMate backup');
    if (state.shifts.length && !confirm(`Replace your current data with this backup (${data.shifts.length} shifts)?`)) return;
    delete data.app;
    delete data.exportedAt;
    replaceAll(data);
    toast('Backup restored');
  } catch (err) {
    alert(`Could not restore: ${err.message}`);
  }
});

document.querySelectorAll('.tabbar [data-view]').forEach((b) =>
  b.addEventListener('click', () => {
    ui.view = b.dataset.view;
    if (ui.view !== 'calendar') ui.paint = null;
    render();
    window.scrollTo(0, 0);
  })
);

$sheet.addEventListener('click', (e) => { if (e.target === $sheet) closeSheet(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$sheet.hidden) closeSheet(); });

// Re-render when returning to the app (e.g. after midnight, or the live timer drifting in background).
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });

render();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// Exposed for debugging in the browser console.
window.workmate = { state: () => state, save, deliveryMiles };
