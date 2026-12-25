// Pure calculations: hours, pay and summaries. No DOM access here.
import { atTime, addDays, parseKey, dateKey, num, round2 } from './util.js';

const isSet = (v) => v !== undefined && v !== null && v !== '';

/** Start/end Date of a shift. Uses clocked times when present, otherwise scheduled. */
export function shiftTimes(shift, now = new Date()) {
  if (shift.allDay) {
    const start = atTime(shift.date, '00:00');
    return { start, end: addDays(start, 1) };
  }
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
  if (shift.off) return 0;
  if (shift.allDay) return Math.max(0, num(shift.paidHours)); // an all-day shift has no clock times to count
  const { start, end } = shiftTimes(shift, now);
  const h = (end - start) / 36e5 - num(shift.breakMins) / 60;
  return Math.max(0, h);
}

/** An all-day shift marked as paid work that doesn't say how many hours are paid (it counts as 0). */
export const needsPaidHours = (s) => !!s.allDay && !s.off && !isSet(s.paidHours);

export function deliveryMiles(d) {
  if (!d) return 0;
  const s = num(d.odoStart, NaN);
  const e = num(d.odoEnd, NaN);
  if (Number.isFinite(s) && Number.isFinite(e) && e >= s) return e - s;
  return num(d.miles);
}

const RATE_KEYS = ['rate', 'perDelivery', 'perMile', 'farExtra'];

/** A job's pay rates in force on a date: the base rates, overridden by any rate changes dated on or before it. */
export function ratesOn(job, date) {
  const r = Object.fromEntries(RATE_KEYS.map((k) => [k, num(job?.[k])]));
  const changes = [...(job?.rateChanges || [])].filter((c) => c.from && c.from <= date).sort((a, b) => a.from.localeCompare(b.from));
  for (const c of changes) for (const k of RATE_KEYS) if (isSet(c[k])) r[k] = num(c[k]);
  return r;
}

// No fuel to pay for on a bicycle or on foot, or when work provides the vehicle (e.g. a store moped).
export const paysOwnFuel = (job) => !['bike', 'foot'].includes(job?.vehicle) && job?.vehicleOwner !== 'work';

/**
 * Fuel cost per mile/km from how far the vehicle goes on a fill and the pump price.
 * km: economy in litres per 100 km, price per litre.
 * miles + USD: US mpg, price per US gallon. Other miles (UK): imperial mpg, price per litre.
 */
export function fuelCostPerUnit(economy, price, { distanceUnit = 'mi', currency = 'GBP' } = {}) {
  const e = num(economy);
  const p = num(price);
  if (!(e > 0) || !(p > 0)) return 0;
  if (distanceUnit === 'km') return (p * e) / 100;
  if (currency === 'USD') return p / e;
  return (p * 4.54609) / e;
}

/** Money breakdown for one shift. */
export function shiftPay(shift, job, now) {
  if (shift.off) return { hours: 0, rate: 0, wage: 0, deliveries: 0, farDrops: 0, miles: 0, mileagePay: 0, cashTips: 0, cardTips: 0, tips: 0, fuelCost: 0, total: 0, net: 0 };
  const hours = shiftHours(shift, now);
  const rates = ratesOn(job, shift.date);
  const rate = isSet(shift.rate) ? num(shift.rate) : rates.rate;
  const d = shift.delivery || {};
  const isDelivery = !!job?.delivery;
  // Gig apps (Uber Eats, Deliveroo, Just Eat) pay per order: the shift's order pay counts as its wage.
  const fees = isDelivery ? num(d.fees) : 0;
  const wage = hours * rate + fees;
  const deliveries = isDelivery ? num(d.count) : 0;
  const miles = isDelivery ? deliveryMiles(d) : 0;
  // Far drops are counted within deliveries and earn the job's far-drop extra on top.
  const farDrops = isDelivery ? Math.min(num(d.far), deliveries) : 0;
  const mileagePay = isDelivery ? deliveries * rates.perDelivery + farDrops * rates.farExtra + miles * rates.perMile : 0;
  const cashTips = isDelivery ? num(d.cashTips) : 0;
  const cardTips = isDelivery ? num(d.cardTips) : 0;
  const tips = cashTips + cardTips + num(shift.otherTips);
  const fuelCost = isDelivery && paysOwnFuel(job) ? miles * num(job.costPerMile) : 0;
  const total = wage + mileagePay + tips;
  return { hours, rate, wage, deliveries, farDrops, miles, mileagePay, cashTips, cardTips, tips, fuelCost, total, net: total - fuelCost };
}

/** Has this shift happened (or is happening)? */
export function isWorked(shift, now = new Date()) {
  if (shift.off) return false;
  if (shift.actualStart) return true;
  return shiftTimes(shift, now).start <= now;
}

export function summarize(shifts, jobsById, now = new Date()) {
  const sum = { shifts: 0, hours: 0, wage: 0, mileagePay: 0, tips: 0, cashTips: 0, cardTips: 0, deliveries: 0, miles: 0, fuelCost: 0, total: 0, net: 0, deliveryHours: 0 };
  for (const s of shifts) {
    if (s.off) continue;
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

/**
 * The driving done in your own car, for a car app such as MotorMate. Only what matters to the car goes in:
 * no drops, pay, tips or notes. Ids stay the same, so sending it again updates instead of duplicating.
 * `missing` counts worked shifts left out because no distance was typed in.
 */
export function carMiles(shifts, jobsById, { unit = 'mi', now = new Date() } = {}) {
  const inOwnCar = (job) => !!job?.delivery && (job.vehicle || 'car') === 'car' && job.vehicleOwner !== 'work';
  const worked = shifts.filter((s) => isWorked(s, now) && inOwnCar(jobsById[s.jobId]));
  const trips = worked
    .filter((s) => deliveryMiles(s.delivery) > 0)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((s) => {
      const from = num(s.delivery.odoStart, NaN);
      const to = num(s.delivery.odoEnd, NaN);
      return {
        id: String(s.id),
        date: s.date,
        purpose: jobsById[s.jobId].name || 'Work',
        distance: round2(deliveryMiles(s.delivery)),
        ...(to >= from ? { odometerStart: from, odometerEnd: to } : {}),
      };
    });
  return { file: { format: 'car-miles', version: 1, source: 'WorkMate', unit, trips }, missing: worked.length - trips.length };
}
