// Unit tests for the pay and time maths. Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shiftTimes, shiftHours, shiftPay, ratesOn, summarize, isWorked, deliveryMiles, fuelCostPerUnit, carMiles } from '../js/calc.js';
import { periodsBetween, payStreams, periodAmount } from '../js/pay.js';
import { typeIcon, typeLetter } from '../js/icons.js';
import { dateKey, parseKey, addDays, startOfWeek } from '../js/util.js';

const d = (s) => new Date(`${s}T00:00`);
const job = { id: 'j', delivery: true, rate: 12.76, perDelivery: 1.8, perMile: 0, costPerMile: 0.15 };

test('normal shift hours and pay', () => {
  const s = { id: 1, jobId: 'j', date: '2026-12-14', start: '17:00', end: '23:00', breakMins: 0, delivery: { count: 10, cashTips: 5, cardTips: 4.5 } };
  assert.equal(shiftHours(s), 6);
  const p = shiftPay(s, job);
  assert.equal(p.wage.toFixed(2), '76.56');
  assert.equal(p.mileagePay, 18);
  assert.equal(p.tips, 9.5);
  assert.equal(p.total.toFixed(2), '104.06');
});

test('overnight shift ends the next day', () => {
  const s = { date: '2026-12-14', start: '17:00', end: '00:30', breakMins: 0 };
  const { start, end } = shiftTimes(s);
  assert.equal(dateKey(end), '2026-12-15');
  assert.equal(shiftHours(s), 7.5);
});

test('unpaid break is taken off', () => {
  assert.equal(shiftHours({ date: '2026-12-14', start: '11:00', end: '23:00', breakMins: 30 }), 11.5);
});

test('clocked times win over planned times', () => {
  const s = { date: '2026-12-14', start: '17:00', end: '21:00', actualStart: new Date('2026-12-14T16:55').toISOString(), actualEnd: new Date('2026-12-14T22:40').toISOString() };
  assert.equal(shiftHours(s).toFixed(3), (5.75).toFixed(3));
});

test('live shift counts up to now', () => {
  const s = { date: '2026-12-14', start: '17:00', end: '21:00', actualStart: new Date('2026-12-14T17:00').toISOString() };
  assert.equal(shiftHours(s, new Date('2026-12-14T19:30')), 2.5);
});

test('clock-in late evening, clock-out after midnight', () => {
  const s = { date: '2026-12-14', start: '23:30', end: '01:15', actualStart: new Date('2026-12-14T23:30').toISOString(), actualEnd: new Date('2026-12-15T01:15').toISOString() };
  assert.equal(shiftHours(s), 1.75);
});

test('rate changes apply from their date', () => {
  const j = { ...job, rateChanges: [{ from: '2027-01-12', perDelivery: 1.3 }, { from: '2027-04-01', rate: 13.5 }] };
  assert.deepEqual(ratesOn(j, '2027-01-11'), { rate: 12.76, perDelivery: 1.8, perMile: 0, farExtra: 0 });
  assert.deepEqual(ratesOn(j, '2027-01-12'), { rate: 12.76, perDelivery: 1.3, perMile: 0, farExtra: 0 });
  assert.deepEqual(ratesOn(j, '2027-05-01'), { rate: 13.5, perDelivery: 1.3, perMile: 0, farExtra: 0 });
  const s = { date: '2027-01-12', start: '17:00', end: '21:00', breakMins: 0, delivery: { count: 10 } };
  assert.equal(shiftPay(s, j).mileagePay, 13);
});

test('a per-shift rate overrides the job rate', () => {
  const s = { date: '2026-12-25', start: '17:00', end: '21:00', rate: 20 };
  assert.equal(shiftPay(s, job).wage, 80);
});

test('leave / sick days earn nothing and are not counted as worked', () => {
  const s = { date: '2026-12-01', allDay: true, off: true, start: '09:00', end: '17:00' };
  assert.equal(shiftPay(s, job).total, 0);
  assert.equal(isWorked(s), false);
  assert.equal(summarize([s], { j: job }).shifts, 0);
  const { start, end } = shiftTimes(s);
  assert.equal((end - start) / 36e5, 24);
});

test('odometer beats typed miles', () => {
  assert.equal(deliveryMiles({ odoStart: 1000, odoEnd: 1042, miles: 5 }), 42);
  assert.equal(deliveryMiles({ miles: 5 }), 5);
  assert.equal(deliveryMiles({ odoStart: 1000 }), 0);
});

test('summary per-hour needs at least 15 minutes', () => {
  const s = { jobId: 'j', date: '2026-12-14', start: '17:00', end: '17:05', breakMins: 0 };
  assert.equal(summarize([s], { j: job }).perHour, 0);
});

const P = (sch, a, b) => periodsBetween(sch, d(a), d(b)).map((p) => `${p.payday} ${p.start}..${p.end}`);

test('4-weekly Monday wages', () => {
  assert.deepEqual(P({ type: 'weekly', every: 4, anchor: '2026-12-21', lag: 1 }, '2026-12-01', '2027-02-01'), [
    '2026-12-21 2026-11-23..2026-12-20',
    '2027-01-18 2026-12-21..2027-01-17',
  ]);
});

test('weekly Wednesday mileage, period Tue–Mon', () => {
  assert.deepEqual(P({ type: 'weekly', every: 1, anchor: '2026-12-23', lag: 2 }, '2026-12-17', '2026-12-31'), [
    '2026-12-23 2026-12-15..2026-12-21',
    '2026-12-30 2026-12-22..2026-12-28',
  ]);
});

test('anchor date in the future still works backwards', () => {
  assert.deepEqual(P({ type: 'weekly', every: 2, anchor: '2027-06-04', lag: 0 }, '2027-01-01', '2027-01-31'), [
    '2027-01-01 2026-12-19..2027-01-01',
    '2027-01-15 2027-01-02..2027-01-15',
    '2027-01-29 2027-01-16..2027-01-29',
  ]);
});

test('last Friday of the month', () => {
  assert.deepEqual(P({ type: 'lastWeekday', weekday: 5, monthPeriod: 'month' }, '2027-01-01', '2027-03-01'), [
    '2027-01-29 2027-01-01..2027-01-31',
    '2027-02-26 2027-02-01..2027-02-28',
  ]);
});

test('monthly on the 31st falls back to month end; weekend moves to Friday', () => {
  const sch = { type: 'monthlyDate', day: 31, weekendAdjust: true, monthPeriod: 'prevMonth' };
  // Feb 2027 ends Sunday 28th -> Friday 26th; Jan 31 2027 is a Sunday -> Friday 29th
  assert.deepEqual(periodsBetween(sch, d('2027-01-01'), d('2027-03-01')).map((p) => p.payday), ['2027-01-29', '2027-02-26']);
});

test('last working day skips weekends', () => {
  assert.deepEqual(periodsBetween({ type: 'lastWorkingDay', monthPeriod: 'payday' }, d('2027-07-01'), d('2027-08-01')).map((p) => p.payday), ['2027-07-30']);
});

test('pay periods never overlap or leave gaps', () => {
  for (const sch of [
    { type: 'weekly', every: 1, anchor: '2026-12-23', lag: 2 },
    { type: 'weekly', every: 4, anchor: '2026-12-21', lag: 1 },
    { type: 'monthlyDate', day: 15, weekendAdjust: true, monthPeriod: 'payday', lag: 3 },
    { type: 'lastWeekday', weekday: 5, monthPeriod: 'prevMonth' },
  ]) {
    const ps = periodsBetween(sch, d('2027-01-01'), d('2027-12-31'));
    for (let i = 1; i < ps.length; i++) {
      assert.equal(dateKey(addDays(parseKey(ps[i - 1].end), 1)), ps[i].start, `${sch.type} ${ps[i].payday}`);
    }
  }
});

test('pay streams: mileage on its own schedule, tips riding along', () => {
  const j = { ...job, pay: { wage: { type: 'weekly', every: 4, anchor: '2026-12-21', lag: 1 }, mileage: { type: 'weekly', every: 1, anchor: '2026-12-23', lag: 2 }, tips: 'mileage' } };
  const st = payStreams(j);
  assert.deepEqual(st.map((x) => [x.key, x.components]), [['wage', ['wage']], ['mileage', ['mileage', 'tips']]]);
  const shifts = [
    { id: 1, jobId: 'j', date: '2026-12-15', start: '17:00', end: '22:00', breakMins: 0, delivery: { count: 10, cardTips: 4, cashTips: 6 } },
    { id: 2, jobId: 'j', date: '2026-12-22', start: '17:00', end: '22:00', breakMins: 0, delivery: { count: 99 } },
  ];
  const a = periodAmount(st[1], { start: '2026-12-15', end: '2026-12-21' }, shifts, new Date('2026-12-30'));
  assert.equal(a.worked, 22); // 10 × 1.80 + 4 card tips; cash tips excluded
});

test('mileage "with wages" joins the wage stream', () => {
  const j = { ...job, pay: { wage: { type: 'weekly', every: 1, anchor: '2026-12-21' }, mileage: 'wage', tips: 'none' } };
  assert.deepEqual(payStreams(j).map((x) => x.components), [['wage', 'mileage']]);
});

test('no wage schedule means no pay streams', () => {
  assert.deepEqual(payStreams({ ...job, pay: { wage: null } }), []);
});

test('week start helper', () => {
  assert.equal(dateKey(startOfWeek(d('2026-12-17'), 1)), '2026-12-14');
  assert.equal(dateKey(startOfWeek(d('2026-12-14'), 1)), '2026-12-14');
  assert.equal(dateKey(startOfWeek(d('2026-12-17'), 0)), '2026-12-13');
});

test('far drops earn the extra on top, capped at the drop count, and follow rate changes', () => {
  const j = { ...job, farExtra: 0.25, rateChanges: [{ from: '2027-01-01', farExtra: 0.3 }] };
  const s = { date: '2026-12-18', start: '17:00', end: '21:00', breakMins: 0, delivery: { count: 10, far: 3 } };
  assert.equal(shiftPay(s, j).mileagePay.toFixed(2), '18.75');
  assert.equal(shiftPay(s, j).farDrops, 3);
  assert.equal(shiftPay({ ...s, date: '2027-01-05' }, j).mileagePay.toFixed(2), '18.90');
  assert.equal(shiftPay({ ...s, delivery: { count: 2, far: 5 } }, j).mileagePay.toFixed(2), '4.10');
  assert.equal(shiftPay(s, job).mileagePay, 18, 'no far extra set: unchanged');
});

test('gig order pay counts as the shift wage', () => {
  const gig = { id: 'g', delivery: true, gig: true, rate: 0, perDelivery: 0, perMile: 0 };
  const s = { date: '2026-12-27', start: '18:00', end: '21:00', breakMins: 0, delivery: { count: 4, fees: 31.4, cardTips: 3 } };
  const p = shiftPay(s, gig);
  assert.equal(p.wage, 31.4);
  assert.equal(p.total.toFixed(2), '34.40');
});

test('fuel cost per mile from economy and pump price', () => {
  assert.equal(fuelCostPerUnit(100, 1.4).toFixed(3), '0.064', 'UK moped: 100 mpg at £1.40 a litre');
  assert.equal(fuelCostPerUnit(45, 1.4).toFixed(3), '0.141', 'UK car');
  assert.equal(fuelCostPerUnit(80, 3.2, { distanceUnit: 'mi', currency: 'USD' }), 0.04, 'US gallons');
  assert.equal(fuelCostPerUnit(2.5, 2, { distanceUnit: 'km', currency: 'EUR' }), 0.05, 'litres per 100 km');
  assert.equal(fuelCostPerUnit('', 1.4), 0);
});

test('no fuel cost on a work-provided moped, a bicycle or on foot', () => {
  const s = { date: '2026-12-14', start: '17:00', end: '23:00', breakMins: 0, delivery: { count: 10, miles: 40 } };
  const moped = { ...job, vehicle: 'moped', costPerMile: 0.064 };
  assert.equal(shiftPay(s, moped).fuelCost.toFixed(2), '2.56');
  assert.equal(shiftPay(s, { ...moped, vehicleOwner: 'work' }).fuelCost, 0);
  assert.equal(shiftPay(s, { ...moped, vehicle: 'bike' }).fuelCost, 0);
  assert.equal(shiftPay(s, job).fuelCost, 6, 'old jobs with no vehicle set still count fuel');
});

test('live shift time comes from the clock-in time, not a running timer', () => {
  const s = { date: '2026-12-17', start: '16:30', end: '22:00', breakMins: 0, actualStart: '2026-12-17T16:28:00Z' };
  // e.g. the app was closed at 17:00 and reopened at 19:43: still 3h 15m worked
  assert.equal(shiftHours(s, new Date('2026-12-17T19:43:00Z')), 3.25);
  assert.equal(shiftTimes(s, new Date('2026-12-17T19:43:00Z')).end.toISOString(), '2026-12-17T19:43:00.000Z');
});

// ---------- notification buttons: notes applied when the app opens ----------
import { addDrop, finishLive, applyQueued } from '../js/actions.js';

const liveState = () => ({
  jobs: [{ id: 'j', delivery: true }],
  templates: [],
  shifts: [{ id: 's1', jobId: 'j', date: '2026-12-20', start: '17:00', end: '23:00', breakMins: 0, actualStart: '2026-12-20T17:00:00.000Z', delivery: { count: 2, cashTips: 0, cardTips: 0, drops: [{ id: 'a', at: '2026-12-20T17:30:00.000Z' }, { id: 'b', at: '2026-12-20T18:30:00.000Z' }] } }],
  live: { shiftId: 's1' },
});

test('drops tapped on the notification while the app was closed are added in time order', () => {
  const st = liveState();
  const r = applyQueued(st, [
    { type: 'drop', at: '2026-12-20T18:00:00.000Z', shiftId: 's1', id: 'n1' },
    { type: 'drop', at: '2026-12-20T19:00:00.000Z', shiftId: 's1', id: 'n2' },
  ]);
  assert.equal(r.drops, 2);
  const d = st.shifts[0].delivery;
  assert.equal(d.count, 4);
  assert.deepEqual(d.drops.map((x) => x.id), ['a', 'n1', 'b', 'n2']);
});

test('finish from the notification stops the clock at the time it was tapped', () => {
  const st = liveState();
  const r = applyQueued(st, [{ type: 'drop', at: '2026-12-20T19:00:00.000Z', shiftId: 's1' }, { type: 'finish', at: '2026-12-20T22:47:00.000Z', shiftId: 's1' }]);
  const s = st.shifts[0];
  assert.equal(r.finished, s);
  assert.equal(st.live, null);
  assert.equal(s.actualEnd, '2026-12-20T22:47:00.000Z');
  assert.equal(s.end, new Date('2026-12-20T22:47:00.000Z').toTimeString().slice(0, 5));
  assert.equal(s.wrapPending, true);
  assert.equal(s.delivery.count, 3);
});

test('a second finish, or taps on an old shift\'s notification, change nothing', () => {
  const st = liveState();
  applyQueued(st, [{ type: 'finish', at: '2026-12-20T22:00:00.000Z', shiftId: 's1' }]);
  const before = JSON.stringify(st);
  const r = applyQueued(st, [
    { type: 'finish', at: '2026-12-20T23:00:00.000Z', shiftId: 's1' },
    { type: 'drop', at: '2026-12-20T23:05:00.000Z', shiftId: 's1' },
  ]);
  assert.equal(JSON.stringify(st), before);
  assert.deepEqual(r, { drops: 0, finished: null });
  // A drop after finishing in the same batch is ignored too.
  const st2 = liveState();
  applyQueued(st2, [{ type: 'finish', at: '2026-12-20T22:00:00.000Z', shiftId: 's1' }, { type: 'drop', at: '2026-12-20T22:01:00.000Z', shiftId: 's1' }]);
  assert.equal(st2.shifts[0].delivery.count, 2);
  // Notes for a different shift than the live one are ignored.
  const st3 = liveState();
  assert.deepEqual(applyQueued(st3, [{ type: 'drop', at: '2026-12-20T19:00:00.000Z', shiftId: 'old' }]), { drops: 0, finished: null });
  assert.equal(st3.shifts[0].delivery.count, 2);
});

test('finish can never end a shift before it started', () => {
  const st = liveState();
  finishLive(st, new Date('2026-12-20T16:00:00.000Z'));
  assert.equal(st.shifts[0].actualEnd, '2026-12-20T17:00:00.000Z');
  assert.equal(addDrop(st), null, 'no drop once off shift');
});

// ---------- mileage tax relief ----------
import { taxYearOf, approvedRate, mileageRelief, taxablePay, incomeTax, personalAllowance, estimateTaxBack, TAX_YEARS } from '../js/tax.js';

test('UK tax year starts on 6 April', () => {
  assert.equal(taxYearOf('2026-04-05'), 2025);
  assert.equal(taxYearOf('2026-04-06'), 2026);
  assert.equal(taxYearOf('2027-01-10'), 2026);
});

test('HMRC approved rates: 55p cars from 2026/27 (45p before), 25p after 10,000, 24p mopeds, 20p bikes', () => {
  assert.equal(approvedRate('car', 2026), 0.55);
  assert.equal(approvedRate('car', 2025), 0.45);
  assert.equal(approvedRate('car', 2026, 10000), 0.25);
  assert.equal(approvedRate('moped', 2026), 0.24);
  assert.equal(approvedRate('bike', 2026), 0.2);
});

test('mileage relief: approved amount minus per-drop mileage pay, own vehicles only', () => {
  const jobs = {
    car: { id: 'car', delivery: true, vehicle: 'car', vehicleOwner: 'own', perDelivery: 1.5, rate: 12 },
    moped: { id: 'moped', delivery: true, vehicle: 'moped', vehicleOwner: 'own', perDelivery: 1, rate: 12 },
    store: { id: 'store', delivery: true, vehicle: 'moped', vehicleOwner: 'work', perDelivery: 0.5, rate: 12 },
  };
  const sh = (id, jobId, date, miles, count) => ({ id, jobId, date, start: '17:00', end: '22:00', delivery: { count, miles } });
  const shifts = [
    sh('a', 'car', '2026-05-01', 60, 10), // approved 60 × 0.55 = 33, paid 15
    sh('b', 'moped', '2026-05-02', 50, 10), // approved 50 × 0.24 = 12, paid 10
    sh('c', 'store', '2026-05-03', 40, 8), // store moped: not claimable
    sh('d', 'car', '2026-05-04', 0, 5), // no miles entered
    sh('e', 'car', '2025-05-01', 100, 10), // last tax year
  ];
  const r = mileageRelief(shifts, jobs, 2026, { now: new Date('2026-12-01T12:00:00') });
  assert.equal(r.miles, 110);
  assert.equal(Math.round(r.approved * 100), 4500);
  assert.equal(Math.round(r.paid * 100), 2500);
  assert.equal(Math.round(r.claim * 100), 2000);
  assert.equal(r.noMiles, 1);
  assert.equal(r.workVehicleMiles, 40);
  assert.equal(r.rows.length, 2);
  assert.equal(r.milesPerDrop, 5.5);
});

test('mileage relief: car miles over 10,000 in a tax year drop to 25p, split within a shift', () => {
  const jobs = { car: { id: 'car', delivery: true, vehicle: 'car', vehicleOwner: 'own', perDelivery: 0, rate: 0 } };
  const shifts = [
    { id: 'a', jobId: 'car', date: '2026-06-01', start: '17:00', end: '22:00', delivery: { count: 0, miles: 9990 } },
    { id: 'b', jobId: 'car', date: '2026-06-02', start: '17:00', end: '22:00', delivery: { count: 0, miles: 20 } },
  ];
  const r = mileageRelief(shifts, jobs, 2026, { now: new Date('2026-12-01T12:00:00') });
  assert.equal(Math.round(r.rows[1].approved * 100), Math.round((10 * 0.55 + 10 * 0.25) * 100));
});

test('mileage relief: never negative when work pays more than HMRC\'s rate', () => {
  const jobs = { m: { id: 'm', delivery: true, vehicle: 'moped', vehicleOwner: 'own', perDelivery: 2, rate: 0 } };
  const r = mileageRelief([{ id: 'a', jobId: 'm', date: '2026-06-01', start: '17:00', end: '22:00', delivery: { count: 10, miles: 30 } }], jobs, 2026, { now: new Date('2026-12-01T12:00:00') });
  assert.equal(r.claim, 0);
});

// ---------- the tax back estimate ----------
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.005, `${msg || ''} expected ${b}, got ${a}`);
const est = (pay, claim, extra = {}) => estimateTaxBack({ pay, claim, year: 2026, ...extra });

test('tax back: under the Personal Allowance it is £0, with the reason', () => {
  const r = est(9000, 500);
  assert.equal(r.taxBack, 0);
  assert.equal(r.reason, 'under');
  assert.equal(est(12570, 500).reason, 'under', 'exactly on the allowance');
});

test('tax back: just over the allowance, never more than the tax paid', () => {
  const r = est(12670, 1000); // £100 over: £20 tax, though 20% of the claim is £200
  near(r.tax, 20);
  near(r.taxBack, 20);
  assert.equal(r.reason, 'capped');
});

test('tax back: well over the allowance, at the rate for the pay, splitting across bands', () => {
  near(est(25000, 1000).taxBack, 200);
  assert.equal(est(25000, 1000).reason, '');
  near(est(60000, 1000).taxBack, 400);
  near(est(50770, 1000).taxBack, 500 * 0.4 + 500 * 0.2, 'half in each band');
  near(est(16000, 1000, { region: 'scotland' }).taxBack, 190);
  near(est(35000, 1000, { region: 'scotland' }).taxBack, 210);
});

test('tax back: income tax paid, typed in from a payslip, is the cap instead of the estimate', () => {
  const r = est(25000, 1000, { details: { taxPaid: 50 } });
  near(r.taxBack, 50);
  assert.equal(r.reason, 'capped');
  near(est(25000, 1000, { details: { taxPaid: 2486 } }).taxBack, 200);
  // WorkMate only knows about part of the pay, but the payslip shows tax was paid.
  near(est(5000, 1000, { details: { taxPaid: 900 } }).taxBack, 200);
  assert.equal(est(25000, 1000, { details: { taxPaid: 0 } }).taxBack, 0);
  assert.equal(est(25000, 1000, { details: { taxPaid: 0 } }).reason, 'nonepaid');
});

test('tax back: other pay counts, "I don\'t pay income tax" wins, unknown years give no estimate', () => {
  near(est(9000, 1000, { details: { otherPay: 10000 } }).taxBack, 200);
  assert.deepEqual([est(25000, 1000, { details: { noTax: true, taxPaid: 500 } })].map((r) => [r.taxBack, r.reason])[0], [0, 'notax']);
  assert.equal(est(25000, 0).reason, 'noclaim');
  assert.equal(est(25000, 1000, { year: 2027 }).reason, 'norates');
  assert.equal(approvedRate('car', 2027), 0, 'no guessing future mileage rates');
});

test('income tax by year: allowance taper, and every year has its figures and GOV.UK links', () => {
  near(incomeTax(12570, 2026), 0);
  near(incomeTax(50270, 2026), 7540);
  near(personalAllowance(110000, 2026), 7570);
  near(personalAllowance(130000, 2026), 0);
  near(incomeTax(12570 + 3967, 2026, 'scotland'), 3967 * 0.19);
  near(incomeTax(160000, 2022), 37700 * 0.2 + (150000 - 37700) * 0.4 + 10000 * 0.45);
  for (const [y, t] of Object.entries(TAX_YEARS)) {
    for (const u of [t.taxUrl, t.mileageUrl]) assert.match(u, /^https:\/\/www\.gov\.uk\//, y);
    for (const b of [t.uk, t.scotland]) assert.equal(b.at(-1)[0], Infinity, y);
  }
});

test('two jobs: pay adds up, mileage is worked out per job, tax-free mileage is left out of pay', () => {
  const now = new Date('2026-12-01T12:00:00');
  const jobs = {
    a: { id: 'a', delivery: true, vehicle: 'car', vehicleOwner: 'own', perDelivery: 1, rate: 10 },
    b: { id: 'b', delivery: true, vehicle: 'moped', vehicleOwner: 'own', perDelivery: 3, rate: 10 },
    shop: { id: 'shop', rate: 20 },
    store: { id: 'store', delivery: true, vehicle: 'moped', vehicleOwner: 'work', perDelivery: 0.5, rate: 10 },
  };
  const sh = (jobId, date, delivery) => ({ id: jobId + date, jobId, date, start: '10:00', end: '15:00', delivery });
  const shifts = [
    sh('a', '2026-06-01', { count: 10, miles: 100, cashTips: 7, cardTips: 4 }), // allowed 55, paid 10: claim 45
    sh('b', '2026-06-02', { count: 10, miles: 100 }), // allowed 24, paid 30: 6 over, so taxable
    sh('shop', '2026-06-03'),
    sh('store', '2026-06-04', { count: 10, miles: 40 }), // store's moped: £5 mileage pay is taxable
    sh('shop', '2026-12-20'), // not worked yet
    sh('shop', '2026-04-05'), // last tax year
  ];
  const holidayPay = [{ id: 'h', jobId: 'shop', date: '2026-07-01', amount: 80 }, { id: 'later', jobId: 'shop', date: '2027-01-10', amount: 80 }];
  near(mileageRelief(shifts, jobs, 2026, { now }).claim, 45, 'job b being paid over the odds does not reduce job a');
  const pay = taxablePay(shifts, holidayPay, jobs, 2026, { now });
  near(pay.wages, 50 + 50 + 100 + 50);
  near(pay.appTips, 4);
  near(pay.holiday, 80);
  near(pay.mileage, 6 + 5);
  near(pay.total, 345);
});

test('past 10,000 miles: each job has its own 10,000, and the estimate follows', () => {
  const now = new Date('2026-12-01T12:00:00');
  const car = (id) => ({ id, delivery: true, vehicle: 'car', vehicleOwner: 'own', perDelivery: 0, rate: 0 });
  const jobs = { a: car('a'), b: car('b') };
  const sh = (jobId, date, miles) => ({ id: jobId + date, jobId, date, start: '10:00', end: '15:00', delivery: { count: 0, miles } });
  const one = mileageRelief([sh('a', '2026-06-01', 9000), sh('a', '2026-06-02', 3000)], jobs, 2026, { now });
  near(one.claim, 10000 * 0.55 + 2000 * 0.25);
  near(est(30000, one.claim).taxBack, 1200);
  near(mileageRelief([sh('a', '2026-06-01', 9000), sh('b', '2026-06-02', 3000)], jobs, 2026, { now }).claim, 12000 * 0.55);
});

test('shift type with no icon shows the first letter of its name', () => {
  assert.equal(typeLetter({ name: 'training' }), 'T');
  assert.equal(typeLetter({ name: '  (Early) shift' }), 'E');
  assert.equal(typeLetter({ name: '', short: 'MTG' }), 'M');
  assert.equal(typeLetter({ name: '' }), '');
  assert.match(typeIcon({ icon: 'none', name: 'Stock take' }), /si-letter[^>]*>S</);
  assert.match(typeIcon({ icon: 'lock', name: 'Close' }), /<svg/);
  assert.equal(typeIcon(undefined), '');
});

test('car miles export: own car only, and nothing about drops or pay', () => {
  const jobs = { car: { name: 'Pizza', delivery: true, perDelivery: 1.8 }, moped: { delivery: true, vehicle: 'moped' }, theirs: { delivery: true, vehicleOwner: 'work' }, office: {} };
  const shift = (id, jobId, date, delivery, more) => ({ id, jobId, date, start: '17:00', end: '23:00', delivery, notes: 'private', ...more });
  const { file, missing } = carMiles([
    shift('b', 'car', '2026-12-02', { count: 4, miles: '20.5', cashTips: 3 }),
    shift('a', 'car', '2026-12-01', { count: 9, odoStart: '1000', odoEnd: 1040 }),
    shift('c', 'car', '2026-12-03', { count: 2 }),
    shift('d', 'car', '2026-12-04', { odoStart: 1100, odoEnd: 1000, miles: 12 }),
    shift('e', 'car', '2026-12-30', { miles: 5 }),
    shift('f', 'car', '2026-12-05', { miles: 5 }, { off: true }),
    shift('g', 'moped', '2026-12-05', { miles: 5 }),
    shift('h', 'theirs', '2026-12-05', { miles: 5 }),
    shift('i', 'office', '2026-12-05'),
    shift('j', 'deleted-job', '2026-12-05', { miles: 5 }),
  ], jobs, { now: d('2026-12-20') });
  assert.equal(missing, 1);
  assert.deepEqual(file, {
    format: 'car-miles', version: 1, source: 'WorkMate', unit: 'mi',
    trips: [
      { id: 'a', date: '2026-12-01', purpose: 'Pizza', distance: 40, odometerStart: 1000, odometerEnd: 1040 },
      { id: 'b', date: '2026-12-02', purpose: 'Pizza', distance: 20.5 },
      { id: 'd', date: '2026-12-04', purpose: 'Pizza', distance: 12 },
    ],
  });
});

// ---------- Google Drive backups ----------
const { parseBackupName, sortBackups, backupsToDelete } = await import('../js/drive.js');
const named = (...names) => names.map((name) => ({ id: name, name }));

test('Drive backups: tells the app and web copies apart and ignores other files', () => {
  assert.deepEqual(parseBackupName('workmate-backup-2026-12-28.json'), { app: false, day: '2026-12-28', kept: false });
  assert.deepEqual(parseBackupName('workmate-backup-app-2026-12-28.json'), { app: true, day: '2026-12-28', kept: false });
  assert.deepEqual(parseBackupName('workmate-backup-app-2026-12-28-kept-123.json'), { app: true, day: '2026-12-28', kept: true });
  assert.equal(parseBackupName('holiday.json'), null);
});

test('Drive backups: newest day first, then newest saved within the day', () => {
  const files = [
    { name: 'workmate-backup-2026-12-27.json', modifiedTime: '2026-12-29T09:00:00Z' },
    { name: 'workmate-backup-app-2026-12-28.json', modifiedTime: '2026-12-28T20:00:00Z' },
    { name: 'workmate-backup-2026-12-28.json', modifiedTime: '2026-12-28T22:00:00Z' },
    { name: 'notes.txt' },
  ];
  assert.deepEqual(sortBackups(files).map((f) => f.name), ['workmate-backup-2026-12-28.json', 'workmate-backup-app-2026-12-28.json', 'workmate-backup-2026-12-27.json']);
});

test('Drive backups: clearing out old days only touches the same version\'s copies', () => {
  const files = named('workmate-backup-app-2026-12-01.json', 'workmate-backup-app-2026-12-02.json', 'workmate-backup-app-2026-12-03.json', 'workmate-backup-2026-11-01.json', 'other.json');
  assert.deepEqual(backupsToDelete(files, 'workmate-backup-app-2026-12-04.json', 3).map((f) => f.name), ['workmate-backup-app-2026-12-01.json']);
  assert.deepEqual(backupsToDelete(files, 'workmate-backup-2026-12-04.json', 1).map((f) => f.name), ['workmate-backup-2026-11-01.json']);
});

test('Drive backups: a copy set aside today is never cleared out today', () => {
  const files = named('workmate-backup-app-2026-12-04-kept-1.json', 'workmate-backup-app-2026-12-03.json');
  assert.deepEqual(backupsToDelete(files, 'workmate-backup-app-2026-12-04.json', 1).map((f) => f.name), ['workmate-backup-app-2026-12-03.json']);
});

// ---------- all-day shifts and holiday ----------
const H = await import('../js/holiday.js');
const { holidayPayItems } = await import('../js/pay.js');
const { needsPaidHours } = await import('../js/calc.js');
const dayList = (from, n) => Array.from({ length: n }, (_, i) => dateKey(addDays(parseKey(from), i)));
const off = (date, extra = {}) => ({ id: date, jobId: 'j', date, allDay: true, off: true, holiday: true, ...extra });
const hol = (h = {}) => ({ ...job, holiday: { yearEnd: '03-31', unit: 'days', count: 'all', allowances: [{ from: '2025-04-01', amount: 28 }], ...h } });

test('a paid all-day shift counts its paid hours, and 0 (not 24) until they are filled in', () => {
  const s = { jobId: 'j', date: '2026-08-03', allDay: true };
  assert.equal(shiftHours(s), 0);
  assert.equal(shiftPay(s, job).wage, 0);
  assert.equal(needsPaidHours(s), true);
  assert.equal(shiftHours({ ...s, paidHours: 7.5 }), 7.5);
  assert.equal(shiftPay({ ...s, paidHours: 7.5 }, job).wage.toFixed(2), '95.70');
  assert.equal(needsPaidHours({ ...s, paidHours: 0 }), false);
  assert.equal(needsPaidHours({ ...s, off: true }), false);
});

test('holiday year that crosses New Year', () => {
  assert.deepEqual(H.holidayYear('03-31', '2026-12-25'), { start: '2026-04-01', end: '2027-03-31' });
  assert.deepEqual(H.holidayYear('03-31', '2027-01-02'), { start: '2026-04-01', end: '2027-03-31' });
  assert.deepEqual(H.holidayYear('03-31', '2027-03-31'), { start: '2026-04-01', end: '2027-03-31' });
  assert.deepEqual(H.holidayYear('03-31', '2027-04-01'), { start: '2027-04-01', end: '2028-03-31' });
  assert.deepEqual(H.holidayYear('12-31', '2026-06-01'), { start: '2026-01-01', end: '2026-12-31' });
  assert.deepEqual(H.holidayYear('02-29', '2027-02-28'), { start: '2026-03-01', end: '2027-02-28' });
  assert.deepEqual(H.holidayYear('02-29', '2028-02-29'), { start: '2027-03-01', end: '2028-02-29' });
});

test('taken, booked, left and days to the reset', () => {
  const shifts = [...dayList('2026-12-20', 7).map((d) => off(d)), off('2027-02-10'), { ...off('2027-02-11'), jobId: 'other' }, { id: 'x', jobId: 'j', date: '2027-02-12', off: true }];
  const s = H.holidaySummary(shifts, hol(), '2026-12-22');
  assert.equal(s.taken, 3);
  assert.equal(s.booked, 5);
  assert.equal(s.left, 20);
  assert.equal(s.daysToReset, 100);
});

test('leave that crosses the reset date comes off each year', () => {
  const j = hol();
  const shifts = dayList('2027-03-29', 7).map((d) => off(d));
  assert.equal(H.holidaySummary(shifts, j, '2027-03-01').booked, 3);
  assert.equal(H.holidaySummary(shifts, j, '2027-03-01', H.holidayYear('03-31', '2027-04-01')).booked, 4);
});

test('decimal allowances and part days', () => {
  const j = hol({ allowances: [{ from: '2025-04-01', amount: 22.4 }] });
  const s = H.holidaySummary([off('2026-05-01', { leave: 0.5 }), off('2026-05-02', { leave: 0.1 }), off('2026-05-03', { leave: 0.2 })], j, '2026-06-01');
  assert.equal(s.taken, 0.8);
  assert.equal(s.left, 21.6);
});

test('an allowance in hours, and only working days counting', () => {
  const j = hol({ unit: 'hours', hoursPerDay: 7.5, count: 'working', workDays: [1, 2, 3, 4, 5], allowances: [{ from: '2025-04-01', amount: 150 }] });
  const s = H.holidaySummary(dayList('2026-08-03', 7).map((d) => off(d)), j, '2026-09-01'); // Monday to Sunday
  assert.equal(s.taken, 37.5);
  assert.equal(s.left, 112.5);
});

test('a new holiday year starts fresh, keeps last year, and only carries over what you say', () => {
  const first = H.holidayYear('03-31', '2026-05-01');
  const second = H.holidayYear('03-31', '2027-05-01');
  const j = hol({ allowances: H.withAllowance(H.withAllowance([], 28, first), 30, second) });
  const shifts = dayList('2026-08-01', 10).map((d) => off(d));
  assert.equal(H.holidaySummary(shifts, j, '2027-05-01', first).left, 18, 'last year keeps its own allowance');
  assert.equal(H.holidaySummary(shifts, j, '2027-05-01').left, 30, 'nothing carried over');
  j.holiday.carry = { [second.end]: 2.5 };
  assert.equal(H.holidaySummary(shifts, j, '2027-05-01').left, 32.5);
  assert.equal(H.allowanceFor(j.holiday, H.holidayYear('03-31', '2025-05-01')), null, 'years before tracking have no allowance');
});

test('holiday rules warn about too long, too much in a period, blocked dates and going over', () => {
  const j = hol({ maxRun: 14, maxInPeriod: 14, periodMonths: 2, blocked: [{ from: '2026-12-20', to: '2026-12-27', note: 'Christmas' }] });
  const week = dayList('2026-06-01', 7);
  const check = (dates, before = []) => H.leaveWarnings(dates, [...before, ...dates].map((d) => off(d)), j, '2026-05-01').map((w) => w.type);
  assert.deepEqual(check(week), []);
  assert.deepEqual(check(dayList('2026-06-01', 14)), []);
  assert.deepEqual(check(dayList('2026-06-01', 15)), ['run', 'period']);
  assert.deepEqual(check(dayList('2026-06-08', 8), week), ['run', 'period'], 'joins up with leave already booked');
  assert.deepEqual(check(dayList('2026-07-20', 8), week), ['period']);
  assert.deepEqual(check(dayList('2026-08-01', 8), week), [], 'two months on, the count starts again');
  assert.deepEqual(check(['2026-12-27']), ['blocked']);
  assert.deepEqual(check(['2026-12-28']), []);
  assert.deepEqual(check(['2027-02-01'], dayList('2026-04-01', 28)), ['over'], 'an old long stretch is not blamed on the new day');
});

test('days not normally worked do not split a stretch of leave', () => {
  const j = hol({ count: 'working', workDays: [1, 2, 3, 4, 5], maxRun: 9 });
  const dates = [...dayList('2026-06-01', 5), ...dayList('2026-06-08', 5)]; // two weeks, Monday to Friday
  assert.deepEqual(H.leaveWarnings(dates, dates.map((d) => off(d)), j, '2026-05-01'), [{ type: 'run', days: 10, max: 9 }]);
});

test('leave next to each other is one stretch', () => {
  const runs = H.leaveRuns([...dayList('2027-03-26', 4), '2027-05-01'].map((d) => off(d)), hol()); // over a clock change
  assert.deepEqual(runs.map((r) => [r.from, r.to, r.amount]), [['2027-03-26', '2027-03-29', 4], ['2027-05-01', '2027-05-01', 1]]);
});

test('holiday pay on a day I worked is separate and changes no hours, rates or stats', () => {
  const worked = { id: 'w', jobId: 'j', date: '2026-09-07', start: '17:00', end: '22:00', breakMins: 0, delivery: { count: 5 } };
  const leave = dayList('2026-08-03', 3).map((d) => off(d));
  const now = new Date('2026-10-01T12:00');
  const before = summarize([worked], { j: job }, now);
  const items = holidayPayItems([{ id: 'h', jobId: 'j', date: '2026-09-07', hours: 21 }, { id: 'g', jobId: 'gone', date: '2026-09-07', amount: 5 }], { j: job }, '2026-09-01', '2026-09-30');
  assert.equal(items.length, 1);
  assert.equal(items[0].amt.worked.toFixed(2), '267.96');
  assert.equal(items[0].period.payday, '2026-09-07');
  assert.equal(items[0].amt.hours, 0);
  assert.deepEqual(summarize([worked, ...leave].filter((s) => isWorked(s, now)), { j: job }, now), before);
});

test('holiday pay: a typed amount wins, hours use the rate on that payday', () => {
  const j = { ...job, rateChanges: [{ from: '2026-10-01', rate: 13 }] };
  assert.equal(H.holidayPayAmount({ date: '2026-11-02', hours: 10 }, j), 130);
  assert.equal(H.holidayPayAmount({ date: '2026-11-02', hours: 10, rate: 12.5 }, j), 125);
  assert.equal(H.holidayPayAmount({ date: '2026-11-02', hours: 10, amount: 118.4 }, j), 118.4);
});

// ---------- add shifts from a file ----------
import { readFile, readCsv, readDate, readTime, planImport, applyImport, undoImport, csvTemplate, CSV_COLUMNS } from '../js/importer.js';

const impNow = new Date('2026-12-01T12:00:00');
const store = (shifts = []) => ({
  jobs: [{ id: 'dom', name: "Domino's", delivery: true, profile: 'dominos', rate: 11, perDelivery: 1, rateChanges: [{ from: '2026-04-01', rate: 12 }] }, { id: 'shop', name: 'Shop', rate: 10 }],
  templates: [{ id: 'cl', jobId: 'dom', name: 'Close', start: '17:00', end: '23:00' }, { id: 'al', jobId: 'dom', name: 'Annual leave', allDay: true, off: true, holiday: true }],
  shifts, holidayPay: [], live: null, lastImport: null,
});
const csv = (...rows) => ['Date,Job,Shift type,Start,End,Break (min),Rate,Deliveries,Distance,Cash tips,Notes', ...rows].join('\n');
const plan = (st, text, map) => planImport(st, readFile(text, (x) => x), map, impNow);
const counts = (p) => [p.fresh.length, p.same.length, p.clashes.length, p.bad.length];
const doImport = (st, text, choices, map) => applyImport(st, plan(st, text, map), choices, { file: 'old.csv', kind: 'csv' }, impNow);

test('import: a clean CSV, using the pay rates on each date, marked with where it came from', () => {
  const st = store();
  const text = csv('2026-03-20,dominos,close,17:00,22:00,30,,10,40,5.50,"Busy, wet"', '20/05/2026,Domino\'s,,5:00 pm,10:00 pm,,,,,,', '2026-05-21,Domino\'s,,17:00,21:00,,15,,,,');
  assert.deepEqual(counts(plan(st, text)), [3, 0, 0, 0]);
  assert.equal(st.shifts.length, 0, 'the preview saves nothing');
  assert.deepEqual(doImport(st, text), { added: 3, changed: 0 });
  assert.equal(st.jobs.length, 2, "no second Domino's");
  const [a, b, c] = st.shifts;
  assert.deepEqual([a.jobId, a.templateId, a.notes, a.delivery.count, a.breakMins], ['dom', 'cl', 'Busy, wet', 10, 30]);
  assert.equal(shiftPay(a, st.jobs[0]).wage, 4.5 * 11, 'before the pay rise');
  assert.equal(shiftPay(b, st.jobs[0]).wage, 5 * 12, 'after it');
  assert.equal(b.date, '2026-05-20');
  assert.equal(shiftPay(c, st.jobs[0]).wage, 4 * 15, 'its own rate in the file is kept');
  assert.deepEqual([a.importedFrom.file, a.importedFrom.how], ['old.csv', 'added']);
});

test('import: the same file twice adds nothing the second time', () => {
  const st = store();
  const text = csv('2026-05-20,Dominos,Close,17:00,22:00,30,13,10,40.25,5.50,x', '2026-05-21,Shop,,09:00,17:00,,,,,,', '2026-05-21,Shop,,10:00,16:00,,,,,,');
  doImport(st, text);
  assert.equal(st.shifts.length, 2, 'the overlapping line is reported, not added');
  const before = JSON.stringify(st.shifts);
  const p = plan(st, text);
  assert.deepEqual(counts(p), [0, 2, 0, 1]);
  assert.deepEqual(applyImport(st, p, {}, {}, impNow), { added: 0, changed: 0 });
  assert.equal(JSON.stringify(st.shifts), before);
  assert.ok(st.lastImport, 'the first import can still be undone');
});

test('import: a clash keeps mine unless told otherwise, and blanks never wipe anything', () => {
  const mine = () => ({ id: 'm', jobId: 'dom', date: '2026-05-20', start: '17:05', end: '22:00', breakMins: 0, notes: 'mine', delivery: { count: 8, cashTips: 0, cardTips: 3, odoStart: 100, odoEnd: 130 } });
  const text = csv('2026-05-20,Dominos,,17:00,22:00,30,,10,,5.50,');
  const go = (choices) => { const st = store([mine()]); const p = plan(st, text); assert.deepEqual(counts(p), [0, 0, 1, 0]); applyImport(st, p, choices, { file: 'f' }, impNow); return st; };
  assert.deepEqual(plan(store([mine()]), text).clashes[0].diff.map((d) => d.key), ['breakMins', 'count', 'cashTips'], 'five minutes on the start is not a difference');
  assert.deepEqual(go({}).shifts, [mine()]);
  const theirs = go({ m: 'theirs' }).shifts[0];
  assert.deepEqual([theirs.delivery.count, theirs.delivery.cashTips, theirs.delivery.cardTips, theirs.breakMins, theirs.notes, theirs.start], [10, 5.5, 3, 30, 'mine', '17:05']);
  assert.equal(deliveryMiles(theirs.delivery), 30);
  const fill = go({ m: 'fill' }).shifts[0];
  assert.deepEqual([fill.delivery.count, fill.delivery.cashTips, fill.breakMins], [8, 5.5, 30]);
  // Different start, same hours of the evening: a clash, not a second shift.
  const p = plan(store([mine()]), csv('2026-05-20,Dominos,,18:00,23:00,,,,,,'));
  assert.deepEqual(counts(p), [0, 0, 1, 0]);
});

test('import: bad rows are listed with the reason and the rest still go in', () => {
  const st = store();
  const p = plan(st, csv('31/02/2026,Dominos,,17:00,22:00,,,,,,', '2026-05-20,Dominos,,25:00,22:00,,,,,,', '2026-05-20,Dominos,,17:00,,,,,,,', '2026-05-20,Dominos,,17:00,22:00,,,lots,,,', '2026-05-22,Dominos,,17:00,17:00,,,,,,', '2026-05-23,Dominos,,17:00,22:00,,,,,,'));
  assert.deepEqual(counts(p), [1, 0, 0, 5]);
  assert.match(p.bad[0].why, /31\/02\/2026/);
  assert.match(p.bad.find((b) => b.row === 'Line 5').why, /Deliveries is "lots"/);
  assert.throws(() => readCsv('Day,From\n1,2'), /Date and Start and End/);
  assert.throws(() => readFile('PK\u0003', (x) => x), /save it as CSV/);
  assert.throws(() => readFile('{"shifts": [', (x) => x), /damaged/);
  assert.equal(readDate('4/7/26'), '2026-07-04');
  assert.equal(readTime('12:15 am'), '00:15');
  assert.equal(readTime('9.30'), '09:30');
});

test('import: an overnight shift, two shifts on one day, and hours instead of an end time', () => {
  const st = store();
  const text = 'Date;Job;Start;End;Hours;Break (min)\n2026-05-20;Dominos;11:00;14:00;;\n2026-05-20;Dominos;18:00;01:30;;\n2026-05-22;Dominos;20:00;;5,5;\n2026-05-23;Dominos;20:00;;5.5;30';
  const p = plan(st, text);
  assert.deepEqual(counts(p), [3, 0, 0, 1], '5,5 is not guessed at');
  doImport(st, text);
  assert.deepEqual(st.shifts.map((s) => shiftHours(s)), [3, 7.5, 5.5]);
  assert.equal(st.shifts[2].end, '02:00');
  assert.deepEqual(counts(plan(st, text)), [0, 3, 0, 1]);
});

test('import: shifts on the nights the clocks change have the right hours and still match', () => {
  const tz = process.env.TZ;
  process.env.TZ = 'Europe/London';
  try {
    const st = store();
    const text = csv('2026-10-24,Dominos,,20:00,03:00,,,,,,', '2026-03-28,Dominos,,20:00,03:00,,,,,,');
    doImport(st, text);
    assert.deepEqual(st.shifts.map((s) => shiftHours(s)), [8, 6]);
    assert.deepEqual(counts(plan(st, text)), [0, 2, 0, 0]);
    // Logged with the clock buttons: 8pm to 3am, an hour longer than it looks.
    const mine = { id: 'm', jobId: 'dom', date: '2026-10-24', start: '20:00', end: '03:00', actualStart: '2026-10-24T19:00:00.000Z', actualEnd: '2026-10-25T03:00:00.000Z' };
    assert.deepEqual(counts(plan(store([mine]), text)), [1, 1, 0, 0]);
  } finally {
    if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
  }
});

test('import: undo takes it all back, but keeps anything changed since', () => {
  const st = store([{ id: 'm', jobId: 'dom', date: '2026-05-20', start: '17:00', end: '22:00', delivery: { count: 8 } }]);
  const before = JSON.stringify([st.jobs, st.templates, st.shifts]);
  const text = csv('2026-05-20,Dominos,,17:00,22:00,,,10,,,', '2026-05-21,Dominos,,17:00,22:00,,,,,,', '2026-05-22,Cafe,,09:00,12:00,,,,,,');
  const map = { jobs: { cafe: 'new' } };
  assert.deepEqual(doImport(st, text, { m: 'theirs' }, map), { added: 2, changed: 1 });
  assert.equal(st.jobs.length, 3);
  assert.deepEqual(undoImport(st), { removed: 2, restored: 1, kept: 0 });
  assert.equal(JSON.stringify([st.jobs, st.templates, st.shifts]), before);
  assert.equal(st.lastImport, null);
  doImport(st, text, {}, map);
  st.shifts.find((s) => s.date === '2026-05-22').notes = 'I added this';
  assert.deepEqual(undoImport(st), { removed: 1, restored: 0, kept: 1 });
  assert.equal(st.jobs.length, 3, 'its job stays too');
});

test('import: names that do not match are asked about, never guessed', () => {
  const st = store();
  const text = csv('2026-05-20,Pizza place,Late,17:00,22:00,,,,,,', '2026-05-21,,,17:00,22:00,,,,,,');
  const p = plan(st, text);
  assert.ok(p.waiting);
  assert.deepEqual(p.askJobs.map((a) => a.name), ['Pizza place', '']);
  const p2 = plan(st, text, { jobs: { pizzaplace: 'dom', '': 'skip' } });
  assert.deepEqual([p2.waiting, p2.askTypes.map((a) => a.name)], [true, ['Late']]);
  const p3 = plan(st, text, { jobs: { pizzaplace: 'dom', '': 'skip' }, types: { 'pizzaplace|late': 'cl' } });
  assert.deepEqual([p3.waiting, p3.left, p3.fresh[0].shift.templateId, p3.newJobs.length], [false, 1, 'cl', 0]);
});

test('import: a WorkMate backup matches by ID, skips running shifts and never touches mine', () => {
  const live = { id: 'live', jobId: 'dom', date: '2026-12-01', start: '10:00', end: '14:00', actualStart: new Date('2026-12-01T10:00:00').toISOString() };
  const st = store([{ id: 'a', jobId: 'dom', date: '2026-05-20', start: '17:00', end: '22:00', breakMins: 0 }, live]);
  st.live = { shiftId: 'live' };
  const backup = {
    app: 'WorkMate', version: 1, live: { shiftId: 'r' },
    jobs: [{ id: 'other', name: 'dominos', delivery: true, rate: 99 }],
    templates: [{ id: 'x', jobId: 'other', name: 'Early' }],
    shifts: [
      { id: 'a', jobId: 'other', date: '2026-05-21', start: '17:00', end: '22:00' }, // same ID, moved a day
      { id: 'b', jobId: 'other', templateId: 'x', date: '2026-05-25', start: '08:00', end: '12:00', rate: 11.5 },
      { id: 'r', jobId: 'other', date: '2026-11-30', start: '08:00', end: '12:00', actualStart: '2026-11-30T08:00:00.000Z' },
      { id: 'l', jobId: 'other', date: '2026-12-01', start: '11:00', end: '13:00' },
      { id: '"><b>', jobId: 'other', date: '2026-05-26', start: '08:00', end: '12:00' },
      { jobId: 'other', date: 'soon' },
    ],
  };
  const text = JSON.stringify(backup);
  const map = { types: { 'dominos|early': 'new' } };
  assert.ok(plan(st, text).waiting, 'asks about the Early type');
  const p = plan(st, text, map);
  assert.deepEqual(counts(p), [2, 0, 1, 3]);
  assert.deepEqual(p.clashes[0].diff.map((x) => x.key), ['date']);
  assert.match(p.bad.map((b) => b.why).join(), /still running.*shift you're on now/);
  const liveBefore = JSON.stringify(live);
  applyImport(st, p, { live: 'theirs' }, { file: 'b.json', kind: 'json' }, impNow);
  assert.equal(JSON.stringify(st.shifts.find((s) => s.id === 'live')), liveBefore);
  assert.deepEqual(st.live, { shiftId: 'live' });
  assert.equal(st.shifts[0].date, '2026-05-20');
  const b = st.shifts.find((s) => s.id === 'b');
  assert.deepEqual([b.jobId, b.templateId, b.rate], ['dom', 'x', 11.5]);
  assert.equal(st.templates.find((t) => t.id === 'x').jobId, 'dom');
  assert.ok(st.shifts.every((s) => /^[\w-]+$/.test(s.id)), 'odd IDs are replaced');
});

test('import: leave days from a CSV use the all-day shift type, next to a shift worked that day', () => {
  const st = store([{ id: 'w', jobId: 'dom', date: '2026-05-20', start: '17:00', end: '22:00' }]);
  const text = csv('2026-05-20,Dominos,Annual leave,00:00,00:00,,,,,,');
  assert.deepEqual(counts(plan(st, text)), [1, 0, 0, 0]);
  doImport(st, text);
  assert.deepEqual([st.shifts[1].allDay, st.shifts[1].off, st.shifts[1].holiday], [true, true, true]);
  assert.deepEqual(counts(plan(st, text)), [0, 1, 0, 0]);
});

test('import: the blank template has every column and no shifts', () => {
  assert.equal(csvTemplate().trim(), CSV_COLUMNS.join(','));
  assert.deepEqual(readCsv(csvTemplate()).items, []);
});

// ---------- holiday pay for each day off ----------
const { leavePayEntries } = await import('../js/pay.js');
const payJob = (h = {}, extra = {}) => ({ ...hol({ dayPay: [{ from: '2026-01-01', amount: 50 }], ...h }), pay: { wage: { type: 'weekly', every: 4, anchor: '2026-08-03', lag: 1 } }, ...extra });

test('holiday pay: every day off is paid, on the payday that covers it', () => {
  const shifts = dayList('2026-07-30', 7).map((d) => off(d)); // paid Mon 3 Aug (to 2 Aug) and Mon 31 Aug
  const e = leavePayEntries(shifts, [payJob()]);
  assert.deepEqual(e.map((x) => [x.date, x.amount, x.days, x.from, x.to]), [['2026-08-03', 200, 4, '2026-07-30', '2026-08-02'], ['2026-08-31', 150, 3, '2026-08-03', '2026-08-05']]);
  const items = holidayPayItems(e, { j: payJob() }, '2026-08-01', '2026-08-31');
  assert.equal(items.reduce((a, x) => a + x.amt.worked, 0), 350);
});

test('holiday pay: the pay date or amount can be different for a booking', () => {
  const shifts = [off('2026-08-10', { leavePayOn: '2026-10-26' }), off('2026-08-11', { leavePay: 61.5 }), off('2026-08-12', { leavePay: 0 })];
  assert.deepEqual(leavePayEntries(shifts, [payJob()]).map((x) => [x.date, x.amount]), [['2026-10-26', 50], ['2026-08-31', 61.5]]);
});

test('holiday pay: by the hour at the rate on the day, half days, and days that use no allowance', () => {
  const j = payJob({ dayPay: [{ from: '2026-01-01', hours: 8 }], count: 'working', workDays: [1, 2, 3, 4, 5] }, { rate: 10, rateChanges: [{ from: '2026-08-11', rate: 12 }] });
  assert.equal(H.leavePay(off('2026-08-10'), j), 80);
  assert.equal(H.leavePay(off('2026-08-11'), j), 96);
  assert.equal(H.leavePay(off('2026-08-11', { leave: 0.5 }), j), 48);
  assert.equal(H.leavePay(off('2026-08-15'), j), 0, 'a Saturday that is not a working day');
  const byHours = payJob({ unit: 'hours', hoursPerDay: 8 });
  assert.equal(H.leavePay(off('2026-08-10', { leave: 4 }), byHours), 25);
});

test('holiday pay: a new figure only counts from its date, and nothing is paid until it is set', () => {
  const dayPay = H.withDayPay([{ from: '2026-01-01', amount: 50 }], { amount: 55 }, '2026-08-11');
  const j = payJob({ dayPay });
  assert.deepEqual(['2025-12-31', '2026-08-10', '2026-08-11'].map((d) => H.leavePay(off(d), j)), [0, 50, 55]);
  assert.deepEqual(leavePayEntries([off('2026-08-10')], [payJob({ dayPay: [] })]), []);
  assert.deepEqual(leavePayEntries([off('2026-08-10')], [payJob({}, { pay: null })]).map((x) => x.date), ['2026-08-10'], 'no paydays set: on the day itself');
});

test('holiday pay from days off never changes hours or earnings on a day also worked', () => {
  const worked = { id: 'w', jobId: 'j', date: '2026-08-10', start: '17:00', end: '22:00' };
  const j = payJob();
  const now = new Date('2026-12-01T12:00:00');
  assert.deepEqual(summarize([worked, off('2026-08-10')], { j }, now), summarize([worked], { j }, now));
});
