// Pay schedules: when each kind of pay lands, and which days of work it covers.
import { addDays, dateKey, parseKey } from './util.js';
import { shiftPay, shiftsBetween, isWorked } from './calc.js';
import { holidayPayAmount, isLeave, leavePay } from './holiday.js';

/*
Schedule shape:
  { type: 'weekly', every: 1|2|4, anchor: 'YYYY-MM-DD' (any known payday), lag }
  { type: 'monthlyDate', day: 1-31, weekendAdjust: bool, lag }
  { type: 'lastWeekday', weekday: 0-6, lag }        e.g. last Friday of the month
  { type: 'lastWorkingDay', lag }                    last Mon–Fri of the month
Monthly types may set monthPeriod: 'payday' (period runs up to payday, minus lag), 'month' (that calendar month) or 'prevMonth' (the month before).
`lag` = days between the end of the pay period and payday (0 = period ends on payday).
*/

export const SCHEDULE_TYPES = [
  ['weekly', 'Every week / every few weeks'],
  ['monthlyDate', 'Monthly on a date'],
  ['lastWeekday', 'Monthly, last weekday of a kind (e.g. last Friday)'],
  ['lastWorkingDay', 'Monthly, last working day'],
];

const daysInMonth = (y, m) => new Date(y, m + 1, 0).getDate();

function monthlyPayday(sch, y, m) {
  const last = new Date(y, m, daysInMonth(y, m));
  if (sch.type === 'monthlyDate') {
    const d = new Date(y, m, Math.min(Math.max(1, Number(sch.day) || 1), daysInMonth(y, m)));
    if (sch.weekendAdjust) {
      if (d.getDay() === 6) return addDays(d, -1);
      if (d.getDay() === 0) return addDays(d, -2);
    }
    return d;
  }
  if (sch.type === 'lastWeekday') {
    const back = (last.getDay() - Number(sch.weekday ?? 5) + 7) % 7;
    return addDays(last, -back);
  }
  // lastWorkingDay
  let d = last;
  while (d.getDay() === 0 || d.getDay() === 6) d = addDays(d, -1);
  return d;
}

/** Paydays falling in [from, to] (Dates at local midnight). */
export function paydaysBetween(sch, from, to) {
  const out = [];
  if (!sch) return out;
  if (sch.type === 'weekly') {
    if (!sch.anchor) return out;
    const anchor = parseKey(sch.anchor);
    const step = 7 * (Number(sch.every) || 1);
    const diff = Math.round((from - anchor) / 864e5);
    let d = addDays(anchor, Math.floor(diff / step) * step);
    while (d < from) d = addDays(d, step);
    for (; d <= to; d = addDays(d, step)) out.push(d);
    return out;
  }
  for (let y = from.getFullYear(), m = from.getMonth() - 1; new Date(y, m, 1) <= addDays(to, 31); m++) {
    const d = monthlyPayday(sch, y + Math.floor(m / 12), ((m % 12) + 12) % 12);
    if (d >= from && d <= to) out.push(d);
  }
  return out.sort((a, b) => a - b);
}

/** Pay periods whose payday is in [from, to]: { payday, start, end } as date keys. */
export function periodsBetween(sch, from, to) {
  const lag = Math.max(0, Number(sch?.lag) || 0);
  const days = paydaysBetween(sch, addDays(from, -70), addDays(to, 1));
  const out = [];
  for (let i = 1; i < days.length; i++) {
    const pd = days[i];
    if (pd < from || pd > to) continue;
    if (sch.type !== 'weekly' && sch.monthPeriod && sch.monthPeriod !== 'payday') {
      const m = pd.getMonth() - (sch.monthPeriod === 'prevMonth' ? 1 : 0);
      out.push({ payday: dateKey(pd), start: dateKey(new Date(pd.getFullYear(), m, 1)), end: dateKey(new Date(pd.getFullYear(), m + 1, 0)) });
      continue;
    }
    out.push({
      payday: dateKey(pd),
      start: dateKey(addDays(days[i - 1], -lag + 1)),
      end: dateKey(addDays(pd, -lag)),
    });
  }
  return out;
}

export const COMPONENTS = {
  wage: { label: 'Wages', field: 'wage' },
  mileage: { label: 'Mileage pay', field: 'mileagePay' },
  tips: { label: 'App tips', field: 'cardTips' },
};

/**
 * A job's pay streams: each distinct schedule and the pay components it carries.
 * job.pay = { wage: schedule|null, mileage: 'wage'|'none'|schedule, tips: 'wage'|'mileage'|'none'|schedule }
 */
export function payStreams(job) {
  const pay = job?.pay;
  if (!pay?.wage) return [];
  const streams = { wage: { key: 'wage', job, schedule: pay.wage, components: ['wage'] } };
  const place = (comp, target) => {
    if (!target || target === 'none') return;
    if (typeof target === 'string') return streams[target]?.components.push(comp);
    streams[comp] = { key: comp, job, schedule: target, components: [comp] };
  };
  if (job.delivery) {
    place('mileage', pay.mileage);
    place('tips', pay.tips === 'mileage' && !streams.mileage ? 'wage' : pay.tips);
  }
  return Object.values(streams);
}

/** Expected amount for one stream over one period, split into worked and still-planned. */
export function periodAmount(stream, period, shifts, now = new Date()) {
  const list = shiftsBetween(shifts, period.start, period.end).filter((s) => s.jobId === stream.job.id);
  const res = { worked: 0, planned: 0, hours: 0, deliveries: 0, parts: {}, shifts: list.length };
  for (const s of list) {
    const p = shiftPay(s, stream.job, now);
    const done = isWorked(s, now);
    for (const c of stream.components) {
      const v = p[COMPONENTS[c].field];
      res.parts[c] = (res.parts[c] || 0) + (done ? v : 0);
      if (done) res.worked += v;
      else res.planned += v;
    }
    if (done) {
      res.hours += p.hours;
      res.deliveries += p.deliveries;
    }
  }
  return res;
}

export const streamKey = (stream, period) => `${stream.job.id}:${stream.key}:${period.payday}`;

/**
 * Holiday pay worked out from the days off, one entry per payday, in the same shape as a typed-in one.
 * It lands on the wage payday that covers the day off, or the date set on that day (work can pay it later).
 */
export function leavePayEntries(shifts, jobs) {
  const out = [];
  for (const job of jobs) {
    if (!job.holiday) continue;
    const days = shifts.filter((s) => isLeave(s, job) && leavePay(s, job) > 0).sort((a, b) => a.date.localeCompare(b.date));
    if (!days.length) continue;
    const wage = payStreams(job).find((x) => x.key === 'wage');
    const periods = wage ? periodsBetween(wage.schedule, addDays(parseKey(days[0].date), -7), addDays(parseKey(days[days.length - 1].date), 100)) : [];
    const byDay = new Map();
    for (const s of days) {
      const date = s.leavePayOn || periods.find((p) => s.date >= p.start && s.date <= p.end)?.payday || s.date;
      if (!byDay.has(date)) byDay.set(date, { id: `days:${date}`, auto: true, jobId: job.id, date, amount: 0, days: 0, from: s.date, to: s.date });
      const e = byDay.get(date);
      e.amount += leavePay(s, job);
      e.days++;
      e.to = s.date;
    }
    out.push(...byDay.values());
  }
  return out;
}

/** Holiday pay landing in [fromKey, toKey], in the same shape as the other pay items. */
export function holidayPayItems(entries, jobsById, fromKey, toKey) {
  return (entries || [])
    .filter((e) => jobsById[e.jobId] && e.date >= fromKey && e.date <= toKey)
    .map((e) => ({
      stream: { key: 'holiday', job: jobsById[e.jobId], components: [] },
      period: { payday: e.date },
      amt: { worked: holidayPayAmount(e, jobsById[e.jobId]), planned: 0, hours: 0, deliveries: 0, parts: {}, shifts: 0 },
      key: `${e.jobId}:holiday:${e.id}`,
      entry: e,
    }));
}

export const streamLabel = (stream) => stream.key === 'holiday' ? 'Holiday pay' : stream.components.map((c) => (c === 'tips' ? stream.job.appTipLabel || COMPONENTS.tips.label : c === 'wage' && stream.job.gig ? 'App payout' : COMPONENTS[c].label)).join(' + ');

export const defaultSchedule = (type = 'weekly') => ({ type, every: 1, anchor: '', day: 28, weekday: 5, weekendAdjust: true, monthPeriod: 'payday', lag: 1 });
