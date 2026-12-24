// Mileage Allowance Relief (UK): tax back for employees who use their own vehicle for work.
// HMRC sets an "approved" amount per business mile. If work pays less than that (Domino's per-drop
// mileage pay), the difference comes off your taxable pay. Relief only gives back income tax you've
// paid, so someone earning less than the Personal Allowance usually gets nothing.
// National Insurance is separate and isn't part of any of this.
// Pure functions, no DOM, so they're unit-tested.
import { shiftPay, isWorked } from './calc.js';
import { holidayPayAmount } from './holiday.js';
import { dateKey, num } from './util.js';

/** UK tax year (6 April to 5 April) a date key falls in, by its starting year: 2026-05-01 -> 2026. */
export function taxYearOf(key) {
  const [y, m, d] = key.split('-').map(Number);
  return m > 4 || (m === 4 && d >= 6) ? y : y - 1;
}

export const taxYearRange = (y) => ({ from: `${y}-04-06`, to: `${y + 1}-04-05` });
export const taxYearLabel = (y) => `${y}/${String(y + 1).slice(2)}`;

// How many years back HMRC lets you claim, besides the current one.
export const YEARS_BACK = 4;

/*
HMRC's figures by tax year (keyed by the year it starts in). Checked on GOV.UK in December 2026.
Only add a year once GOV.UK has published it: a year that isn't here shows no estimate.
  mileage: pounds per business mile (car: first 10,000 miles, carOver: after that)
  uk / scotland: [taxable income up to, rate %], where taxable income is pay after the allowance
*/
const MILES_URL = 'https://www.gov.uk/government/publications/rates-and-allowances-travel-mileage-and-fuel-allowances/travel-mileage-and-fuel-rates-and-allowances';
const TAX_URL = 'https://www.gov.uk/government/publications/rates-and-allowances-income-tax/income-tax-rates-and-allowances-current-and-past';
const TAX_URL_2022 = 'https://www.gov.uk/guidance/rates-and-thresholds-for-employers-2022-to-2023';
const UK_BANDS = [[37700, 20], [125140, 40], [Infinity, 45]];
const OLD_MILEAGE = { car: 0.45, carOver: 0.25, moped: 0.24, bike: 0.2 };

export const TAX_YEARS = {
  2026: {
    allowance: 12570, taperFrom: 100000, uk: UK_BANDS,
    scotland: [[3967, 19], [16956, 20], [31092, 21], [62430, 42], [125140, 45], [Infinity, 48]],
    mileage: { ...OLD_MILEAGE, car: 0.55 },
    taxUrl: TAX_URL, // also https://www.gov.uk/income-tax-rates and https://www.gov.uk/scottish-income-tax
    mileageUrl: MILES_URL,
  },
  2025: {
    allowance: 12570, taperFrom: 100000, uk: UK_BANDS,
    scotland: [[2827, 19], [14921, 20], [31092, 21], [62430, 42], [125140, 45], [Infinity, 48]],
    mileage: OLD_MILEAGE, taxUrl: TAX_URL, mileageUrl: MILES_URL,
  },
  2024: {
    allowance: 12570, taperFrom: 100000, uk: UK_BANDS,
    scotland: [[2306, 19], [13991, 20], [31092, 21], [62430, 42], [125140, 45], [Infinity, 48]],
    mileage: OLD_MILEAGE, taxUrl: TAX_URL, mileageUrl: MILES_URL,
  },
  2023: {
    allowance: 12570, taperFrom: 100000, uk: UK_BANDS,
    scotland: [[2162, 19], [13118, 20], [31092, 21], [125140, 42], [Infinity, 47]],
    mileage: OLD_MILEAGE, taxUrl: TAX_URL, mileageUrl: MILES_URL,
  },
  2022: {
    allowance: 12570, taperFrom: 100000, uk: [[37700, 20], [150000, 40], [Infinity, 45]],
    scotland: [[2162, 19], [13118, 20], [31092, 21], [150000, 41], [Infinity, 46]],
    mileage: OLD_MILEAGE, taxUrl: TAX_URL_2022, mileageUrl: MILES_URL,
  },
};

/** HMRC's approved amount per mile for a vehicle in a tax year. 0 for a year we have no figures for. */
export function approvedRate(vehicle, year, carMilesSoFar = 0) {
  const m = TAX_YEARS[year]?.mileage;
  if (!m || vehicle === 'foot') return 0;
  if (vehicle === 'moped' || vehicle === 'bike') return m[vehicle];
  return carMilesSoFar < 10000 ? m.car : m.carOver;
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
 * Each job is worked out on its own, as HMRC does for separate employers: its own 10,000 miles, and
 * generous mileage pay in one job doesn't eat into the claim for another.
 */
export function mileageRelief(shifts, jobsById, year, { now = new Date() } = {}) {
  const { from, to } = taxYearRange(year);
  const list = shifts
    .filter((s) => s.date >= from && s.date <= to && !s.off && isWorked(s, now) && jobsById[s.jobId]?.delivery)
    .sort((a, b) => (a.date + (a.actualStart || a.start || '')).localeCompare(b.date + (b.actualStart || b.start || '')));
  const out = { year, rows: [], miles: 0, approved: 0, paid: 0, drops: 0, noMiles: 0, workVehicleMiles: 0 };
  const perJob = {};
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
    const j = (perJob[job.id] ||= { approved: 0, paid: 0, carMiles: 0 });
    const approved = vehicle === 'car' ? carAmount(p.miles, j.carMiles, year) : p.miles * approvedRate(vehicle, year);
    if (vehicle === 'car') j.carMiles += p.miles;
    j.approved += approved;
    j.paid += p.mileagePay;
    out.rows.push({ shift: s, job, vehicle, miles: p.miles, drops: p.deliveries, approved, paid: p.mileagePay });
    out.miles += p.miles;
    out.drops += p.deliveries;
    out.approved += approved;
    out.paid += p.mileagePay;
  }
  // HMRC compares the year's totals: approved amount minus what work paid towards mileage.
  // Anything work paid above the approved amount is taxable pay instead.
  const jobs = Object.values(perJob);
  out.claim = jobs.reduce((n, j) => n + Math.max(0, j.approved - j.paid), 0);
  out.overpaid = jobs.reduce((n, j) => n + Math.max(0, j.paid - j.approved), 0);
  out.milesPerDrop = out.drops ? out.miles / out.drops : 0;
  return out;
}

/**
 * Likely taxable pay in a tax year from what's in WorkMate: wages, app tips, holiday pay, and only the
 * mileage pay HMRC doesn't treat as tax-free (over the approved amount, or not for your own vehicle).
 * Goes by the day worked. Cash and other tips are left out, as tax isn't usually taken from them.
 */
export function taxablePay(shifts, holidayPay, jobsById, year, { now = new Date() } = {}) {
  const { from, to } = taxYearRange(year);
  const today = dateKey(now);
  const out = { wages: 0, appTips: 0, holiday: 0, mileage: mileageRelief(shifts, jobsById, year, { now }).overpaid };
  for (const s of shifts) {
    const job = jobsById[s.jobId];
    if (!job || s.date < from || s.date > to || !isWorked(s, now)) continue;
    const p = shiftPay(s, job, now);
    out.wages += p.wage;
    out.appTips += p.cardTips;
    if (!claimable(job)) out.mileage += p.mileagePay;
  }
  for (const e of holidayPay || []) {
    if (jobsById[e.jobId] && e.date >= from && e.date <= to && e.date <= today) out.holiday += holidayPayAmount(e, jobsById[e.jobId]);
  }
  out.total = out.wages + out.appTips + out.holiday + out.mileage;
  return out;
}

/** Tax-free allowance on this much pay: it shrinks by £1 for every £2 over £100,000. */
export function personalAllowance(pay, year) {
  const t = TAX_YEARS[year];
  return Math.max(0, t.allowance - Math.max(0, pay - t.taperFrom) / 2);
}

/** Income tax on a year's pay. region: 'uk' (England, Wales, Northern Ireland) or 'scotland'. */
export function incomeTax(pay, year, region = 'uk') {
  const t = TAX_YEARS[year];
  if (!t) return 0;
  const taxable = Math.max(0, pay - personalAllowance(pay, year));
  let tax = 0;
  let from = 0;
  for (const [upTo, rate] of t[region] || t.uk) {
    if (taxable <= from) break;
    tax += ((Math.min(taxable, upTo) - from) * rate) / 100;
    from = upTo;
  }
  return tax;
}

const entered = (v) => v !== undefined && v !== null && v !== '';

/**
 * Estimated income tax back for a claim. Never more than the tax paid.
 * details: { otherPay, taxPaid, noTax } as the driver entered them for this tax year.
 * reason says why it's £0 or held down: 'norates' | 'noclaim' | 'notax' | 'nonepaid' | 'under' | 'capped' | ''.
 */
export function estimateTaxBack({ claim, pay, year, region = 'uk', details = {} }) {
  const total = Math.max(0, num(pay)) + Math.max(0, num(details.otherPay));
  const t = TAX_YEARS[year];
  const out = { pay: total, tax: 0, taxBack: 0, reason: '', fromPayslip: false };
  if (!t) return { ...out, reason: 'norates' };
  out.tax = incomeTax(total, year, region);
  if (details.noTax) return { ...out, tax: 0, reason: 'notax' };
  // What the claim takes off the tax bill. It can cross bands, so compare the bill with and without it.
  let relief = out.tax - incomeTax(Math.max(0, total - claim), year, region);
  if (entered(details.taxPaid)) {
    out.fromPayslip = true;
    out.tax = Math.max(0, num(details.taxPaid));
    // They have paid tax, so WorkMate's idea of their pay may be too low: use at least the lowest rate.
    relief = Math.max(relief, (claim * (t[region] || t.uk)[0][1]) / 100);
  }
  if (!(claim > 0)) return { ...out, reason: 'noclaim' };
  if (out.tax < 0.005) return { ...out, reason: out.fromPayslip ? 'nonepaid' : 'under' };
  out.taxBack = Math.min(relief, out.tax);
  if (out.taxBack > out.tax - 0.005) out.reason = 'capped';
  return out;
}

export const VEHICLE_NAMES = { car: 'Car', moped: 'Moped/motorcycle', bike: 'Bicycle' };
