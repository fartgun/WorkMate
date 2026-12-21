// Mileage Allowance Relief (UK): tax back for employees who use their own vehicle for work.
// HMRC sets an "approved" amount per business mile. If work pays less than that (Domino's per-drop
// mileage pay), the difference can be claimed, and the tax back is that difference times your tax rate.
// Rates: https://www.gov.uk/tax-relief-for-employees/vehicles-you-use-for-work
// Pure functions, no DOM, so they're unit-tested.
import { shiftPay, isWorked } from './calc.js';
import { num } from './util.js';

/** UK tax year (6 April to 5 April) a date key falls in, by its starting year: 2026-05-01 -> 2026. */
export function taxYearOf(key) {
  const [y, m, d] = key.split('-').map(Number);
  return m > 4 || (m === 4 && d >= 6) ? y : y - 1;
}

export const taxYearRange = (y) => ({ from: `${y}-04-06`, to: `${y + 1}-04-05` });
export const taxYearLabel = (y) => `${y}/${String(y + 1).slice(2)}`;

// How many years back HMRC lets you claim, besides the current one.
export const YEARS_BACK = 4;

/**
 * HMRC's approved amount per mile for a vehicle in a tax year.
 * Cars: 55p for the first 10,000 business miles from 2026/27 (45p before), then 25p.
 * Motorcycles and mopeds 24p, bicycles 20p.
 */
export function approvedRate(vehicle, year, carMilesSoFar = 0) {
  if (vehicle === 'moped') return 0.24;
  if (vehicle === 'bike') return 0.2;
  if (vehicle === 'foot') return 0;
  return carMilesSoFar < 10000 ? (year >= 2026 ? 0.55 : 0.45) : 0.25;
}

// Amount for `miles` car miles starting at `before` miles into the tax year (splits across 10,000).
function carAmount(miles, before, year) {
  const high = Math.max(0, Math.min(miles, 10000 - before));
  return high * approvedRate('car', year, 0) + (miles - high) * approvedRate('car', year, 10000);
}

/** Can this job's miles be claimed? Delivery job, in your own car, moped or bicycle. */
export const claimable = (job) => !!job?.delivery && job.vehicleOwner !== 'work' && job.vehicle !== 'foot';

/**
 * The tax year's relief, worked out shift by shift (in date order, so the 10,000-mile change lands right).
 * Shifts not yet worked, days off and work-owned vehicles are left out.
 */
export function mileageRelief(shifts, jobsById, year, { taxRate = 20, now = new Date() } = {}) {
  const { from, to } = taxYearRange(year);
  const list = shifts
    .filter((s) => s.date >= from && s.date <= to && !s.off && isWorked(s, now) && jobsById[s.jobId]?.delivery)
    .sort((a, b) => (a.date + (a.actualStart || a.start || '')).localeCompare(b.date + (b.actualStart || b.start || '')));
  const out = { year, rows: [], miles: 0, approved: 0, paid: 0, drops: 0, noMiles: 0, workVehicleMiles: 0, carMiles: 0 };
  for (const s of list) {
    const job = jobsById[s.jobId];
    const p = shiftPay(s, job, now);
    if (!claimable(job)) {
      if (job.vehicleOwner === 'work') out.workVehicleMiles += p.miles;
      continue;
    }
    if (!(p.miles > 0)) {
      out.noMiles++;
      continue;
    }
    const vehicle = job.vehicle || 'car';
    const approved = vehicle === 'car' ? carAmount(p.miles, out.carMiles, year) : p.miles * approvedRate(vehicle, year);
    if (vehicle === 'car') out.carMiles += p.miles;
    out.rows.push({ shift: s, job, vehicle, miles: p.miles, drops: p.deliveries, approved, paid: p.mileagePay });
    out.miles += p.miles;
    out.drops += p.deliveries;
    out.approved += approved;
    out.paid += p.mileagePay;
  }
  // HMRC compares the year's totals: approved amount minus what work paid towards mileage.
  out.claim = Math.max(0, out.approved - out.paid);
  out.taxBack = (out.claim * num(taxRate)) / 100;
  out.milesPerDrop = out.drops ? out.miles / out.drops : 0;
  return out;
}

export const VEHICLE_NAMES = { car: 'Car', moped: 'Moped/motorcycle', bike: 'Bicycle' };
