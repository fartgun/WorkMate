// CSV, calendar (.ics) and backup exports.
import { state, jobById, templateById } from './store.js';
import { shiftPay, shiftTimes } from './calc.js';
import { mileageRelief, taxYearLabel, VEHICLE_NAMES } from './tax.js';
import { isNative } from './native.js';
import { pad, round2, todayKey } from './util.js';

const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function shiftsCsv(shifts) {
  const head = ['Date', 'Job', 'Shift type', 'Start', 'End', 'Break (min)', 'Hours', 'Rate', 'Wage', 'Deliveries', 'Distance', 'Mileage pay', 'Cash tips', 'Card tips', 'Total tips', 'Total earned', 'Fuel cost', 'Net', 'Notes'];
  const rows = [...shifts]
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start))
    .map((s) => {
      const job = jobById(s.jobId);
      const p = shiftPay(s, job);
      const { start, end } = shiftTimes(s);
      const t = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
      return [s.date, job?.name, templateById(s.templateId)?.name, t(start), t(end), s.breakMins || 0, round2(p.hours), p.rate, round2(p.wage), p.deliveries, round2(p.miles), round2(p.mileagePay), round2(p.cashTips), round2(p.cardTips), round2(p.tips), round2(p.total), round2(p.fuelCost), round2(p.net), s.notes];
    });
  return [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
}

// Mileage log for an HMRC tax relief claim: one line per shift, as HMRC asks for (date, reason,
// start and end postcode, miles), with the approved amount and what work paid towards it.
export function mileageLogCsv(year, jobsById, taxRate) {
  const r = mileageRelief(state.shifts, jobsById, year, { taxRate });
  const head = ['Date', 'Start', 'End', 'Vehicle', 'From postcode', 'To postcode', 'Reason', 'Drops', 'Odometer start', 'Odometer end', 'Business miles', 'HMRC approved amount', 'Mileage allowance paid by employer'];
  const rows = r.rows.map(({ shift: s, job, vehicle, miles, drops, approved, paid }) => {
    const { start, end } = shiftTimes(s);
    const t = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const pc = job.storePostcode || '';
    return [s.date, t(start), t(end), VEHICLE_NAMES[vehicle] || vehicle, pc, pc, `Delivery driving for ${job.name}: ${drops} ${drops === 1 ? 'drop' : 'drops'} from the store and back`, drops, s.delivery?.odoStart ?? '', s.delivery?.odoEnd ?? '', round2(miles), round2(approved), round2(paid)];
  });
  const total = ['Total', '', '', '', '', '', `Tax year ${taxYearLabel(year)}`, r.drops, '', '', round2(r.miles), round2(r.approved), round2(r.paid)];
  const claim = ['Claim', '', '', '', '', '', 'Approved amount minus mileage allowance paid', '', '', '', '', round2(r.claim), ''];
  return [head, ...rows, total, claim].map((row) => row.map(csvCell).join(',')).join('\n');
}

const icsDate = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
const icsDay = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
const icsText = (s) => String(s || '').replace(/[\\,;]/g, (c) => '\\' + c).replace(/\n/g, '\\n');

export function shiftsIcs(shifts) {
  const stamp = icsDate(new Date());
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//WorkMate//Shifts//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:WorkMate shifts'];
  for (const s of shifts) {
    const job = jobById(s.jobId);
    const tpl = templateById(s.templateId);
    const { start, end } = shiftTimes(s);
    const title = tpl?.name ? (s.off ? tpl.name : `${tpl.name} · ${job?.name || 'Shift'}`) : job?.name || 'Shift';
    // Reminder: the shift type's setting, else the default from Settings. '' / 'none' = no reminder.
    const rem = tpl?.reminder ?? state.settings.reminder ?? 60;
    lines.push(
      'BEGIN:VEVENT',
      `UID:${s.id}@workmate`,
      `DTSTAMP:${stamp}`,
      ...(s.allDay
        ? [`DTSTART;VALUE=DATE:${icsDay(start)}`, `DTEND;VALUE=DATE:${icsDay(end)}`, 'TRANSP:TRANSPARENT']
        : [`DTSTART:${icsDate(start)}`, `DTEND:${icsDate(end)}`]),
      `SUMMARY:${icsText(title)}`,
      ...(s.notes ? [`DESCRIPTION:${icsText(s.notes)}`] : []),
      ...(rem !== '' && rem !== 'none' && rem !== undefined && rem !== null
        ? ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(title)}`, `TRIGGER:-PT${Number(rem)}M`, 'END:VALARM']
        : []),
      'END:VEVENT'
    );
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

export function backupJson() {
  return JSON.stringify({ app: 'WorkMate', exportedAt: new Date().toISOString(), ...state, live: state.live }, null, 2);
}

export const backupName = () => `workmate-backup-${todayKey()}.json`;
// The Android app's copies in Google Drive have their own name, so they never overwrite the web version's.
export const driveBackupName = () => (isNative ? `workmate-backup-app-${todayKey()}.json` : backupName());
