// Holiday allowance and holiday pay. Pure functions, no DOM, so they're unit-tested.
//
// Leave: each day off is a shift marked { off: true, holiday: true }, so it shows on the calendar.
//   `leave` on it is how much it takes off the allowance; when it isn't set, the job's setting decides.
//   `leavePay` (an amount) and `leavePayOn` (a date) replace that day's usual holiday pay and payday.
// Pay: worked out from the days off (dayPay below), plus any typed in: entries in state.holidayPay, { id, jobId, date (the payday), amount | hours, rate, note }.
//   They're kept apart from shifts because the money often lands on a different date from the time
//   off, and so that it never changes hours worked, hourly rates or best nights.
//
// job.holiday = {
//   yearEnd: 'MM-DD', unit: 'days' | 'hours', hoursPerDay,
//   allowances: [{ from: 'YYYY-MM-DD', amount }]   what the allowance is from that holiday year on
//   carry: { 'YYYY-MM-DD' (a year's last day): amount brought in from the year before }
//   count: 'all' | 'working', workDays: [0-6]       which days off use the allowance
//   dayPay: [{ from: 'YYYY-MM-DD', amount | hours }]  holiday pay for each day off from that date on
//   maxRun, maxInPeriod, periodMonths, blocked: [{ from, to, note }], warnDays
// }
import { addDays, dateKey, parseKey, num } from './util.js';
import { ratesOn } from './calc.js';

const isSet = (v) => v !== undefined && v !== null && v !== '';
const lastDay = (y, m) => new Date(y, m + 1, 0).getDate();
const next = (key, n = 1) => dateKey(addDays(parseKey(key), n));
// Rounded, so a clock change in between can't make it a day short.
export const daysBetween = (a, b) => Math.round((parseKey(b) - parseKey(a)) / 864e5);
const tidy = (n) => Math.round(n * 1000) / 1000; // 0.1 + 0.2 shouldn't show as 0.30000000000000004

function yearEndIn(yearEnd, y) {
  const [m, d] = yearEnd.split('-').map(Number);
  return dateKey(new Date(y, m - 1, Math.min(d, lastDay(y, m - 1))));
}

/** The holiday year a date falls in: { start, end } as date keys, both included. */
export function holidayYear(yearEnd, key) {
  let y = Number(key.slice(0, 4));
  if (key > yearEndIn(yearEnd, y)) y++;
  return { start: next(yearEndIn(yearEnd, y - 1)), end: yearEndIn(yearEnd, y) };
}

export const previousYear = (yearEnd, year) => holidayYear(yearEnd, next(year.start, -1));

/** The allowance for a holiday year, or null for years before it was set up. */
export function allowanceFor(h, year) {
  const list = [...(h?.allowances || [])].filter((a) => a.from <= year.end).sort((a, b) => a.from.localeCompare(b.from));
  return list.length ? num(list[list.length - 1].amount) : null;
}

/** Sets the allowance from the current holiday year on. Earlier years keep what they had. */
export function withAllowance(allowances, amount, year) {
  const before = (allowances || []).filter((a) => a.from < year.start);
  return [...before, { from: year.start, amount: num(amount) }];
}

export const isLeave = (s, job) => !!s.off && !!s.holiday && (!job || s.jobId === job.id);

/** Whether a day off uses the allowance under the job's setting. */
export function dayCounts(key, h) {
  if (h?.count !== 'working') return true;
  return (h.workDays || []).includes(parseKey(key).getDay());
}

/** What one day off takes from the allowance, in the job's unit. */
export function leaveAmount(s, job) {
  if (isSet(s.leave)) return Math.max(0, num(s.leave));
  const h = job?.holiday;
  if (!dayCounts(s.date, h)) return 0;
  return h?.unit === 'hours' ? num(h.hoursPerDay) : 1;
}

/** Taken, booked and left for the holiday year `today` (or the given year) is in. */
export function holidaySummary(shifts, job, today, year = holidayYear(job.holiday.yearEnd, today)) {
  const h = job.holiday;
  const out = { ...year, unit: h.unit || 'days', allowance: allowanceFor(h, year), carried: num(h.carry?.[year.end]), taken: 0, booked: 0 };
  for (const s of shifts) {
    if (!isLeave(s, job) || s.date < year.start || s.date > year.end) continue;
    out[s.date <= today ? 'taken' : 'booked'] += leaveAmount(s, job);
  }
  out.taken = tidy(out.taken);
  out.booked = tidy(out.booked);
  out.total = out.allowance === null ? null : tidy(out.allowance + out.carried);
  out.left = out.total === null ? null : tidy(out.total - out.taken - out.booked);
  out.daysToReset = daysBetween(today, year.end) + 1; // the new year starts the day after it ends
  return out;
}

/** Leave grouped into stretches of days next to each other, oldest first. */
export function leaveRuns(shifts, job) {
  const days = shifts.filter((s) => isLeave(s, job)).sort((a, b) => a.date.localeCompare(b.date));
  const runs = [];
  for (const s of days) {
    const r = runs[runs.length - 1];
    if (r && s.date <= next(r.to)) {
      r.to = s.date;
      r.shifts.push(s);
    } else runs.push({ from: s.date, to: s.date, shifts: [s] });
  }
  return runs.map((r) => ({ ...r, amount: tidy(r.shifts.reduce((a, s) => a + leaveAmount(s, job), 0)) }));
}

// The day `months` months after a date (31 Jan + 1 month = 28 or 29 Feb).
function plusMonths(key, months) {
  const d = parseKey(key);
  const y = d.getFullYear();
  const m = d.getMonth() + months;
  const last = new Date(y, m + 1, 0);
  return dateKey(new Date(last.getFullYear(), last.getMonth(), Math.min(d.getDate(), last.getDate())));
}

/**
 * Things to check about days off, given everything booked (the new days included in `shifts`).
 * These only warn: nothing here stops a booking. Returns a list of
 *   { type: 'over', end, by }            more than the allowance for the year ending `end`
 *   { type: 'run', days, max }           too many days in one go
 *   { type: 'period', days, max, months } too many days within a set period
 *   { type: 'blocked', date, note }      a date when holiday isn't allowed
 */
export function leaveWarnings(dates, shifts, job, today) {
  const h = job?.holiday;
  if (!h || !dates.length) return [];
  const out = [];
  const mine = new Set(dates);
  if (h.yearEnd) {
    const ends = new Set(dates.map((d) => holidayYear(h.yearEnd, d).end));
    for (const end of [...ends].sort()) {
      const sum = holidaySummary(shifts, job, today, holidayYear(h.yearEnd, end));
      if (sum.left !== null && sum.left < 0) out.push({ type: 'over', end, by: -sum.left });
    }
  }
  // Days that count, once each. Days not normally worked don't break up a stretch of leave.
  const booked = [...new Set(shifts.filter((s) => isLeave(s, job) && leaveAmount(s, job) > 0).map((s) => s.date))].sort();
  if (num(h.maxRun) > 0) {
    let run = [];
    let worst = 0;
    const check = () => { if (run.some((d) => mine.has(d))) worst = Math.max(worst, run.length); };
    for (const d of booked) {
      let gap = run.length ? next(run[run.length - 1]) : d;
      while (gap < d && !dayCounts(gap, h)) gap = next(gap);
      if (gap !== d) {
        check();
        run = [];
      }
      run.push(d);
    }
    check();
    if (worst > num(h.maxRun)) out.push({ type: 'run', days: worst, max: num(h.maxRun) });
  }
  if (num(h.maxInPeriod) > 0 && num(h.periodMonths) > 0) {
    let worst = 0;
    for (const d of booked) {
      const end = plusMonths(d, num(h.periodMonths));
      const inside = booked.filter((x) => x >= d && x < end);
      if (inside.some((x) => mine.has(x))) worst = Math.max(worst, inside.length);
    }
    if (worst > num(h.maxInPeriod)) out.push({ type: 'period', days: worst, max: num(h.maxInPeriod), months: num(h.periodMonths) });
  }
  for (const b of h.blocked || []) {
    const hit = [...dates].sort().find((d) => d >= b.from && d <= (b.to || b.from));
    if (hit) out.push({ type: 'blocked', date: hit, note: b.note || '' });
  }
  return out;
}

/** Sets the holiday pay for each day off from a date on. Days off before it keep what they had. */
export function withDayPay(dayPay, pay, from) {
  return [...(dayPay || []).filter((p) => p.from < from), { from, ...pay }];
}

/** The holiday pay setting in force on a date, or null. */
export function dayPayOn(h, key) {
  const list = (h?.dayPay || []).filter((p) => p.from <= key).sort((a, b) => a.from.localeCompare(b.from));
  return list[list.length - 1] || null;
}

/** Holiday pay for one day off. A half day pays half, and a day that uses no allowance pays nothing. */
export function leavePay(s, job) {
  if (isSet(s.leavePay)) return Math.max(0, num(s.leavePay));
  const p = dayPayOn(job?.holiday, s.date);
  if (!p) return 0;
  const full = isSet(p.amount) ? num(p.amount) : num(p.hours) * ratesOn(job, s.date).rate;
  const uses = leaveAmount(s, job);
  const usual = job.holiday.unit === 'hours' ? num(job.holiday.hoursPerDay) : 1;
  return full * (usual > 0 ? uses / usual : uses > 0 ? 1 : 0);
}

/** What a holiday pay entry is worth: the amount if given, otherwise hours at the rate on that payday. */
export function holidayPayAmount(entry, job) {
  if (isSet(entry.amount)) return num(entry.amount);
  return num(entry.hours) * (isSet(entry.rate) ? num(entry.rate) : ratesOn(job, entry.date).rate);
}
