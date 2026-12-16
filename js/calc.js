// Pure calculations: hours, pay and summaries. No DOM access here.
import { atTime, addDays, parseKey, dateKey, num } from './util.js';

/** Start/end Date of a shift. Uses clocked times when present, otherwise scheduled. */
export function shiftTimes(shift, now = new Date()) {
  let start = shift.actualStart ? new Date(shift.actualStart) : atTime(shift.date, shift.start);
  let end;
  if (shift.actualEnd) end = new Date(shift.actualEnd);
  else if (shift.actualStart && !shift.actualEnd) end = now; // live
  else {
    end = atTime(shift.date, shift.end);
    if (end <= start) end = addDays(end, 1); // overnight
  }
  return { start, end };
}

export function shiftHours(shift, now) {
  const { start, end } = shiftTimes(shift, now);
  const h = (end - start) / 36e5 - num(shift.breakMins) / 60;
  return Math.max(0, h);
}

export function deliveryMiles(d) {
  if (!d) return 0;
  const s = num(d.odoStart, NaN);
  const e = num(d.odoEnd, NaN);
  if (Number.isFinite(s) && Number.isFinite(e) && e >= s) return e - s;
  return num(d.miles);
}

/** Money breakdown for one shift. */
export function shiftPay(shift, job, now) {
  const hours = shiftHours(shift, now);
  const rate = shift.rate !== undefined && shift.rate !== '' && shift.rate !== null ? num(shift.rate) : num(job?.rate);
  const wage = hours * rate;
  const d = shift.delivery || {};
  const isDelivery = !!job?.delivery;
  const deliveries = isDelivery ? num(d.count) : 0;
  const miles = isDelivery ? deliveryMiles(d) : 0;
  const mileagePay = isDelivery ? deliveries * num(job.perDelivery) + miles * num(job.perMile) : 0;
  const cashTips = isDelivery ? num(d.cashTips) : 0;
  const cardTips = isDelivery ? num(d.cardTips) : 0;
  const tips = cashTips + cardTips + num(shift.otherTips);
  const fuelCost = isDelivery ? miles * num(job.costPerMile) : 0;
  const total = wage + mileagePay + tips;
  return { hours, rate, wage, deliveries, miles, mileagePay, cashTips, cardTips, tips, fuelCost, total, net: total - fuelCost };
}

/** Has this shift happened (or is happening)? */
export function isWorked(shift, now = new Date()) {
  if (shift.actualStart) return true;
  return shiftTimes(shift, now).start <= now;
}

export function summarize(shifts, jobsById, now = new Date()) {
  const sum = { shifts: 0, hours: 0, wage: 0, mileagePay: 0, tips: 0, cashTips: 0, cardTips: 0, deliveries: 0, miles: 0, fuelCost: 0, total: 0, net: 0, deliveryHours: 0 };
  for (const s of shifts) {
    const job = jobsById[s.jobId];
    const p = shiftPay(s, job, now);
    sum.shifts++;
    for (const k of ['hours', 'wage', 'mileagePay', 'tips', 'cashTips', 'cardTips', 'deliveries', 'miles', 'fuelCost', 'total', 'net']) sum[k] += p[k];
    if (job?.delivery) sum.deliveryHours += p.hours;
  }
  sum.perHour = sum.hours >= 0.25 ? sum.total / sum.hours : 0;
  sum.perDelivery = sum.deliveries ? sum.tips / sum.deliveries : 0;
  sum.deliveriesPerHour = sum.deliveryHours >= 0.25 ? sum.deliveries / sum.deliveryHours : 0;
  return sum;
}

/** Shifts whose date falls in [fromKey, toKey] inclusive. */
export function shiftsBetween(shifts, fromKey, toKey) {
  return shifts.filter((s) => s.date >= fromKey && s.date <= toKey);
}

/** List of day keys from a to b inclusive. */
export function dayKeys(fromKey, toKey) {
  const out = [];
  for (let d = parseKey(fromKey); dateKey(d) <= toKey; d = addDays(d, 1)) out.push(dateKey(d));
  return out;
}
