// Add shifts from a file (a WorkMate backup or a CSV) to what's already here, without replacing anything.
// readFile -> planImport (what would happen, nothing saved) -> applyImport -> undoImport.
// No DOM and no saving in here, so it's all unit-tested.
import { ratesOn, shiftTimes, shiftPay, deliveryMiles } from './calc.js';
import { uid, num, pad, round2, hhmm, dateKey } from './util.js';

const CLOSE = 15; // minutes: starts (and ends) this near count as the same

// The CSV's columns. The names match shiftsCsv() in exporters.js, plus two that it doesn't have.
// WorkMate's own export can be read back in: columns not listed here are worked out, so they're ignored.
export const CSV_COLUMNS = ['Date', 'Job', 'Shift type', 'Start', 'End', 'Break (min)', 'Hours', 'Rate', 'Deliveries', 'Far drops', 'Distance', 'Cash tips', 'Card tips', 'Other tips', 'Notes'];
export const csvTemplate = () => CSV_COLUMNS.map((c) => (/[",]/.test(c) ? `"${c}"` : c)).join(',') + '\r\n';

const isBlank = (v) => v === undefined || v === null || v === '' || v === 0;
/** "Domino's " and "dominos" are the same name. */
export const nameKey = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// ---------- reading ----------
/** Splits CSV text into rows of cells, each with its line number. Handles quotes, and ; or tab separators. */
export function csvRows(text) {
  const src = String(text).replace(/^\uFEFF/, '');
  const head = src.split(/\r?\n/, 1)[0];
  const sep = [',', ';', '\t'].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const rows = [];
  let cells = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let startLine = 1;
  const endRow = () => {
    cells.push(cell);
    if (cells.some((c) => c.trim())) rows.push({ line: startLine, cells: cells.map((c) => c.trim()) });
    cells = [];
    cell = '';
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '\n') line++;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; } else if (c === sep) { cells.push(cell); cell = ''; } else if (c === '\n') { endRow(); startLine = line; } else if (c !== '\r') cell += c;
  }
  if (quoted) throw new Error('A quote mark is opened but never closed');
  endRow();
  return rows;
}

/** 2026-07-04, 04/07/2026 or 4/7/26 (day first) -> '2026-07-04', or null. */
export function readDate(v) {
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v);
  let [y, mo, d] = m ? m.slice(1).map(Number) : [];
  if (!m) {
    m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/.exec(v);
    if (!m) return null;
    [d, mo, y] = m.slice(1).map(Number);
    if (y < 100) y += 2000;
  }
  const x = new Date(y, mo - 1, d);
  return x.getFullYear() === y && x.getMonth() === mo - 1 && x.getDate() === d ? dateKey(x) : null;
}

/** 17:00, 17:00:00, 17.00 or 5:00 pm -> '17:00', or null. */
export function readTime(v) {
  const m = /^(\d{1,2})[:.](\d{2})(?::\d{2})?\s*([ap]m)?$/i.exec(v);
  if (!m) return null;
  let h = Number(m[1]);
  const pm = m[3]?.toLowerCase();
  if (pm && (h < 1 || h > 12)) return null;
  if (pm) h = (h % 12) + (pm === 'pm' ? 12 : 0);
  return h < 24 && Number(m[2]) < 60 ? `${pad(h)}:${m[2]}` : null;
}

const NUMBERS = [['Break (min)', 'breakMins'], ['Hours', 'hours'], ['Rate', 'rate'], ['Deliveries', 'count'], ['Far drops', 'far'], ['Distance', 'miles'], ['Cash tips', 'cashTips'], ['Card tips', 'cardTips'], ['Other tips', 'otherTips'], ['Total tips', 'tips']];

/** Rows of a CSV as { row, jobName, typeName, shift, hours }, plus the ones that couldn't be read. */
export function readCsv(text) {
  const [head, ...rows] = csvRows(text);
  const at = {};
  (head?.cells || []).forEach((h, i) => { at[nameKey(h)] ??= i; });
  const missing = ['Date', 'Start'].filter((c) => !(nameKey(c) in at));
  if (!('end' in at) && !('hours' in at)) missing.push('End');
  if (missing.length) throw new Error(`The first line needs column names, and ${missing.join(' and ')} ${missing.length > 1 ? "aren't" : "isn't"} there. The blank template has them all`);
  const items = [];
  const bad = [];
  for (const { line, cells } of rows) {
    const get = (c) => cells[at[nameKey(c)]] ?? '';
    const fail = (why) => bad.push({ row: `Line ${line}`, why });
    const date = readDate(get('Date'));
    if (!date) { fail(get('Date') ? `"${get('Date')}" isn't a date like 2026-07-04 or 04/07/2026` : 'no date'); continue; }
    const v = {};
    let wrong = '';
    for (const [col, key] of NUMBERS) {
      const raw = get(col).replace(/[£$€\s]/g, '').replace(/,(?=\d{3}(\D|$))/g, '');
      if (raw === '') continue;
      if (!/^\d+(\.\d+)?$/.test(raw)) { wrong ||= `${col} is "${get(col)}", which isn't a number`; continue; }
      v[key] = Number(raw);
    }
    if (wrong) { fail(wrong); continue; }
    const start = readTime(get('Start'));
    if (!start) { fail(get('Start') ? `the start time is "${get('Start')}"` : 'no start time'); continue; }
    let end = readTime(get('End'));
    if (get('End') && !end) { fail(`the end time is "${get('End')}"`); continue; }
    if (!end) {
      if (!(v.hours > 0)) { fail('no end time or hours'); continue; }
      const mins = Number(start.slice(0, 2)) * 60 + Number(start.slice(3)) + Math.round(v.hours * 60) + num(v.breakMins);
      if (mins - (Number(start.slice(0, 2)) * 60 + Number(start.slice(3))) >= 1440) { fail('the hours come to a day or more'); continue; }
      end = `${pad(Math.floor(mins / 60) % 24)}:${pad(mins % 60)}`;
    }
    // WorkMate's own export only has a total for tips that aren't cash or card.
    const other = v.otherTips ?? round2(Math.max(0, num(v.tips) - num(v.cashTips) - num(v.cardTips)));
    const delivery = {};
    for (const k of ['count', 'far', 'miles', 'cashTips', 'cardTips']) if (v[k]) delivery[k] = v[k];
    const shift = { date, start, end, breakMins: num(v.breakMins) };
    if (v.rate) shift.rate = v.rate;
    if (other) shift.otherTips = other;
    if (get('Notes')) shift.notes = get('Notes');
    if (Object.keys(delivery).length) shift.delivery = delivery;
    items.push({ row: `Line ${line}`, jobName: get('Job'), typeName: get('Shift type'), shift, hours: num(v.hours) });
  }
  return { kind: 'csv', items, bad, jobs: [], templates: [] };
}

const HHMM = /^([01]?\d|2[0-3]):[0-5]\d$/;
const SAFE_ID = /^[\w-]{1,64}$/;

/** Shifts of a WorkMate backup. `migrate` (from store.js) brings old backups up to date first. */
export function readBackup(raw, migrate) {
  if (!Array.isArray(raw?.shifts) || !Array.isArray(raw?.jobs)) throw new Error("That isn't a WorkMate backup");
  const bad = [];
  const seen = new Set();
  const good = raw.shifts.filter((s, i) => {
    const okTime = (v) => v === undefined || v === null || !Number.isNaN(Date.parse(v));
    const why = !s || typeof s !== 'object' ? "isn't a shift"
      : readDate(s.date || '') !== s.date ? 'no proper date'
        : !s.allDay && !(HHMM.test(s.start || '') && HHMM.test(s.end || '')) ? 'no proper start and end time'
          : !okTime(s.actualStart) || !okTime(s.actualEnd) ? 'the clock-in times are damaged'
            : s.actualStart && !s.actualEnd ? 'it was still running when the backup was made'
              : s.id && seen.has(s.id) ? 'it has the same ID as another shift in the file' : '';
    if (s?.id) seen.add(s.id);
    if (why) bad.push({ row: `Shift ${i + 1}${s?.date ? ` (${s.date})` : ''}`, why });
    return !why;
  }).map((s) => (typeof s.id === 'string' && SAFE_ID.test(s.id) ? s : { ...s, id: uid() }));
  const data = migrate({ ...raw, shifts: good, live: null });
  const jobs = data.jobs.filter((j) => j && SAFE_ID.test(j.id));
  const templates = data.templates.filter((t) => t && SAFE_ID.test(t.id));
  const items = data.shifts.map((s) => {
    const { wrapPending, importedFrom, was24, ...shift } = structuredClone(s);
    return {
      row: s.date, id: s.id, shift, hours: 0,
      jobId: s.jobId, jobName: jobs.find((j) => j.id === s.jobId)?.name || '',
      typeId: s.templateId, typeName: templates.find((t) => t.id === s.templateId)?.name || '',
    };
  });
  return { kind: 'json', items, bad, jobs, templates };
}

/** Works out what sort of file it is and reads it. */
export function readFile(text, migrate) {
  const t = String(text).replace(/^\uFEFF/, '').trimStart();
  if (!t) throw new Error('The file is empty');
  if (t.startsWith('PK')) throw new Error("That's a spreadsheet file. In Excel or Google Sheets, save it as CSV first");
  if (/^[{[]/.test(t)) {
    let raw;
    try { raw = JSON.parse(t); } catch { throw new Error('The file is damaged or only part of it is there'); }
    return readBackup(raw, migrate);
  }
  return readCsv(t);
}

// ---------- comparing ----------
// Minutes on the clock face, so 5pm is 5pm whether or not the clocks change that night.
const wall = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()) / 6e4;
const span = (s, now) => {
  if (s.actualStart) {
    const t = shiftTimes(s, now);
    return [wall(t.start), wall(t.end)];
  }
  const m = (hm) => Number(hm.split(':')[0]) * 60 + Number(hm.split(':')[1]);
  const day = Date.UTC(...s.date.split('-').map((n, i) => Number(n) - (i === 1 ? 1 : 0))) / 6e4;
  const a = day + m(s.start);
  const b = day + m(s.end);
  return [a, b > a ? b : b + 1440];
};
const kindOf = (s) => (s.off ? (s.holiday ? 'Holiday' : 'Day off') : s.allDay ? 'All day' : 'Set times');

/** The parts of a shift worth comparing, as the driver would see them. */
export function details(s, now) {
  const d = s.delivery || {};
  const t = s.allDay ? null : s.actualStart ? shiftTimes(s, now) : null;
  return {
    job: s.jobId, date: s.date, kind: kindOf(s),
    start: s.allDay ? '' : t ? hhmm(t.start) : s.start, end: s.allDay ? '' : t ? hhmm(t.end) : s.end,
    type: s.templateId, breakMins: num(s.breakMins), paidHours: s.allDay && !s.off ? num(s.paidHours) : 0, rate: num(s.rate),
    count: num(d.count), far: num(d.far), miles: round2(deliveryMiles(d)), cashTips: num(d.cashTips), cardTips: num(d.cardTips), fees: num(d.fees),
    otherTips: num(s.otherTips), notes: String(s.notes || '').trim(),
  };
}

/** Where the file says something different: [{ key, mine, theirs }]. A blank in the file is never a difference. */
export function differences(mine, theirs, now) {
  const a = details(mine, now);
  const b = details(theirs, now);
  const out = [];
  let timesMoved = a.date !== b.date;
  if (!mine.allDay && !theirs.allDay) {
    const [s1, e1] = span(mine, now);
    const [s2, e2] = span(theirs, now);
    if (Math.abs(s1 - s2) <= CLOSE && Math.abs(e1 - e2) <= CLOSE) { b.start = a.start; b.end = a.end; b.date = a.date; timesMoved = false; }
  }
  for (const key of Object.keys(b)) {
    if (isBlank(b[key])) continue;
    const same = typeof b[key] === 'number' ? Math.abs(b[key] - num(a[key])) < 0.006 : a[key] === b[key];
    if (!same) out.push({ key, mine: a[key], theirs: b[key] });
  }
  return Object.assign(out, { timesMoved });
}

// ---------- planning ----------
const jobKeyOf = (it) => nameKey(it.jobName);
const typeKeyOf = (it) => `${jobKeyOf(it)}|${nameKey(it.typeName)}`;

// The shift an item would become, with this phone's job and shift type.
function toShift(it, job, type, kind) {
  const s = structuredClone(it.shift);
  s.jobId = job.id;
  delete s.templateId;
  if (type) s.templateId = type.id;
  if (kind === 'csv' && type?.off) s.off = true;
  if (kind === 'csv' && type?.off && type.holiday) s.holiday = true;
  if (kind === 'csv' && type?.allDay) {
    s.allDay = true;
    const paid = it.hours || type.paidHours;
    if (!type.off && paid !== undefined && paid !== 0) s.paidHours = paid;
  }
  if (!job.delivery && s.delivery) {
    // Not a delivery job here, so its tips would vanish. Keep them as other tips.
    const tips = num(s.delivery.cashTips) + num(s.delivery.cardTips);
    if (tips) s.otherTips = round2(num(s.otherTips) + tips);
    delete s.delivery;
  }
  // The job's own rate on that date is used, so only keep a rate that's different from it.
  if (isBlank(s.rate) || Math.abs(num(s.rate) - ratesOn(job, s.date).rate) < 0.005) delete s.rate;
  return s;
}

// A job made from the file. From a CSV there's only a name, so the driver fills in the rest.
function newJob(file, items) {
  const from = file.jobs.find((j) => j.id === items[0].jobId);
  if (from) return structuredClone(from);
  const delivery = items.some((i) => i.shift.delivery);
  return { id: `new-${nameKey(items[0].jobName) || 'job'}`, name: items[0].jobName || 'New job', color: '#0090ff', rate: 0, delivery, perDelivery: 0, perMile: 0, farExtra: 0, costPerMile: 0, rateChanges: [], pay: { wage: null }, vehicle: 'car', vehicleOwner: 'own', profile: '' };
}

/**
 * What adding this file would do. Saves nothing.
 * map: { jobs: { [name]: jobId | 'new' | 'skip' }, types: { [job|type name]: typeId | 'new' | 'none' } } for names that didn't match.
 */
export function planImport(st, file, map = {}, now = new Date()) {
  const plan = { fresh: [], same: [], clashes: [], bad: [...file.bad], left: 0, askJobs: [], askTypes: [], newJobs: [], newTypes: [], ownRate: 0 };
  const ready = [];
  const jobs = new Map();
  const types = new Map();
  for (const it of file.items) {
    const jk = jobKeyOf(it);
    if (!jobs.has(jk)) {
      const group = file.items.filter((x) => jobKeyOf(x) === jk);
      const found = (jk && st.jobs.find((j) => nameKey(j.name) === jk)) || (it.jobId && st.jobs.find((j) => j.id === it.jobId));
      let pick = found ? found.id : map.jobs?.[jk];
      if (pick && !['new', 'skip'].includes(pick) && !st.jobs.some((j) => j.id === pick)) pick = undefined;
      if (!found) plan.askJobs.push({ key: jk, name: it.jobName, count: group.length, pick });
      let job = st.jobs.find((j) => j.id === pick) || null;
      if (pick === 'new') plan.newJobs.push((job = newJob(file, group)));
      jobs.set(jk, { pick, job });
    }
    const { pick, job } = jobs.get(jk);
    if (pick === 'skip') { plan.left++; continue; }
    if (!job) continue; // waiting for an answer
    let type = null;
    if (nameKey(it.typeName)) {
      const tk = typeKeyOf(it);
      if (!types.has(tk)) {
        const own = st.templates.filter((t) => t.jobId === job.id);
        const found = own.find((t) => nameKey(t.name) === nameKey(it.typeName)) || (it.typeId && own.find((t) => t.id === it.typeId));
        const from = file.templates.find((t) => t.id === it.typeId);
        // A job that's new from the file brings its shift types with it.
        let tp = found ? found.id : map.types?.[tk] || (from && plan.newJobs.includes(job) ? 'new' : undefined);
        if (tp === 'new' && !from) tp = undefined;
        if (tp && !['new', 'none'].includes(tp) && !own.some((t) => t.id === tp)) tp = undefined;
        if (!found && !plan.newJobs.includes(job)) plan.askTypes.push({ key: tk, name: it.typeName, job, count: file.items.filter((x) => typeKeyOf(x) === tk).length, canAdd: !!from, pick: tp });
        else if (!found && !tp) tp = 'none';
        let made = own.find((t) => t.id === tp) || null;
        if (tp === 'new') {
          made = { ...structuredClone(from), jobId: job.id };
          if (st.templates.some((t) => t.id === made.id) || plan.newTypes.some((t) => t.id === made.id)) made.id = uid();
          plan.newTypes.push(made);
        }
        types.set(tk, { pick: tp, type: made });
      }
      const t = types.get(tk);
      if (!t.pick) continue; // waiting for an answer
      type = t.type;
    }
    const s = toShift(it, job, type, file.kind);
    if (!s.allDay && s.start === s.end && !s.actualStart) {
      plan.bad.push({ row: it.row, why: "the start and end are the same time. Days off can only be added if their shift type is an all-day one" });
      continue;
    }
    ready.push({ it, s });
  }
  plan.waiting = plan.askJobs.some((a) => !a.pick) || plan.askTypes.some((a) => !a.pick);
  if (plan.waiting) return plan;

  const live = (x) => x.id === st.live?.shiftId || (x.actualStart && !x.actualEnd);
  const taken = new Map(); // shifts on this phone already matched to a row
  const startGap = (a, b) => Math.abs(span(a, now)[0] - span(b, now)[0]);
  const overlap = (a, b) => {
    const [s1, e1] = span(a, now);
    const [s2, e2] = span(b, now);
    return Math.min(e1, e2) - Math.max(s1, s2);
  };
  const timed = (x) => !x.allDay && !x.off;
  const twin = (a, b) => a.jobId === b.jobId && (a.allDay || b.allDay ? !!a.allDay === !!b.allDay && a.date === b.date : startGap(a, b) <= CLOSE);
  for (const { it, s } of ready) {
    const byId = it.id && st.shifts.find((x) => x.id === it.id);
    const twins = st.shifts.filter((x) => twin(x, s)).sort((a, b) => (a.allDay ? 0 : startGap(a, s) - startGap(b, s)));
    let mine = byId || twins.find((x) => !taken.has(x.id)) || twins[0];
    if (!mine && timed(s)) {
      const over = st.shifts.filter((x) => x.jobId === s.jobId && timed(x) && overlap(x, s) > CLOSE);
      if (over.length > 1) { plan.bad.push({ row: it.row, why: 'it overlaps more than one of your shifts' }); continue; }
      mine = over[0];
    }
    if (mine) {
      if (live(mine)) { plan.bad.push({ row: it.row, why: "it overlaps the shift you're on now, which is never touched" }); continue; }
      if (taken.has(mine.id)) { plan.bad.push({ row: it.row, why: `it's the same shift as ${taken.get(mine.id)} in the file` }); continue; }
      taken.set(mine.id, it.row);
      const diff = differences(mine, s, now);
      if (!diff.length) plan.same.push({ mine, theirs: s, row: it.row });
      else plan.clashes.push({ key: mine.id, mine, theirs: s, diff, row: it.row });
      continue;
    }
    const other = plan.fresh.find((f) => twin(f.shift, s) || (f.shift.jobId === s.jobId && timed(f.shift) && timed(s) && overlap(f.shift, s) > CLOSE));
    if (other) { plan.bad.push({ row: it.row, why: `it overlaps ${other.row} in the file` }); continue; }
    if (s.rate) plan.ownRate++;
    plan.fresh.push({ shift: s, row: it.row });
  }
  // Only make jobs and types that something uses.
  const used = [...plan.fresh.map((f) => f.shift), ...plan.clashes.map((c) => c.theirs)];
  plan.newTypes = plan.newTypes.filter((t) => used.some((s) => s.templateId === t.id));
  plan.newJobs = plan.newJobs.filter((j) => used.some((s) => s.jobId === j.id));
  return plan;
}

// ---------- saving ----------
const DELIVERY_KEYS = ['count', 'far', 'cashTips', 'cardTips', 'fees'];

/** Mine with the file's details put in: all that differ ('theirs'), or only where mine is blank ('fill'). */
export function mergeShift(mine, theirs, how, now) {
  const out = structuredClone(mine);
  const diff = differences(mine, theirs, now);
  const use = new Set(diff.filter((x) => how === 'theirs' || isBlank(x.mine)).map((x) => x.key));
  if (use.has('job')) out.jobId = theirs.jobId;
  if (use.has('type')) out.templateId = theirs.templateId;
  if (use.has('kind')) for (const k of ['allDay', 'off', 'holiday', 'leave', 'paidHours']) { if (theirs[k] === undefined) delete out[k]; else out[k] = theirs[k]; }
  if (how === 'theirs' && (diff.timesMoved || use.has('start') || use.has('end') || use.has('date') || use.has('kind'))) {
    for (const k of ['date', 'start', 'end', 'actualStart', 'actualEnd']) { if (theirs[k] === undefined) delete out[k]; else out[k] = theirs[k]; }
  }
  for (const k of ['breakMins', 'paidHours', 'rate', 'otherTips', 'notes']) if (use.has(k)) out[k] = theirs[k];
  for (const k of DELIVERY_KEYS) if (use.has(k)) (out.delivery ||= {})[k] = theirs.delivery[k];
  if (use.has('count') && theirs.delivery.drops) out.delivery.drops = structuredClone(theirs.delivery.drops);
  if (use.has('miles')) {
    out.delivery ||= {};
    for (const k of ['odoStart', 'odoEnd', 'miles']) { if (theirs.delivery[k] === undefined) delete out.delivery[k]; else out.delivery[k] = theirs.delivery[k]; }
  }
  return out;
}

const print = (x) => {
  // A short fingerprint, to tell later whether something was changed after it was added.
  const s = JSON.stringify(x);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) ^ s.charCodeAt(i)) >>> 0;
  return `${s.length}-${h.toString(36)}`;
};

/**
 * Adds the plan's shifts to st. choices: { [clash key]: 'mine' | 'theirs' | 'fill' }, 'mine' if not given.
 * Leaves a note in st.lastImport so it can be undone. Returns { added, changed }.
 */
export function applyImport(st, plan, choices = {}, source = {}, now = new Date()) {
  const at = now.toISOString();
  const mark = (how) => ({ file: String(source.file || 'a file').slice(0, 120), kind: source.kind, at, how });
  const last = { at, file: mark().file, added: {}, changed: [], jobs: {}, templates: {} };
  const newId = new Map();
  for (const j of plan.newJobs) {
    const id = st.jobs.some((x) => x.id === j.id) || j.id.startsWith('new-') ? uid() : j.id;
    newId.set(j.id, id);
    const job = { ...j, id };
    st.jobs.push(job);
    last.jobs[id] = print(job);
  }
  const jobId = (id) => newId.get(id) || id;
  for (const t of plan.newTypes) {
    const type = { ...t, jobId: jobId(t.jobId) };
    st.templates.push(type);
    last.templates[type.id] = print(type);
  }
  for (const { shift } of plan.fresh) {
    const id = shift.id && !st.shifts.some((s) => s.id === shift.id) ? shift.id : uid();
    const s = { ...structuredClone(shift), id, jobId: jobId(shift.jobId), importedFrom: mark('added') };
    st.shifts.push(s);
    last.added[id] = print(s);
  }
  for (const c of plan.clashes) {
    const how = choices[c.key];
    const i = st.shifts.findIndex((s) => s.id === c.key);
    if (i < 0 || !['theirs', 'fill'].includes(how) || st.live?.shiftId === c.key) continue;
    const before = st.shifts[i];
    const after = mergeShift(before, { ...c.theirs, jobId: jobId(c.theirs.jobId) }, how, now);
    if (print(after) === print(before)) continue;
    after.importedFrom = mark(how === 'theirs' ? 'replaced' : 'filled');
    st.shifts[i] = after;
    last.changed.push({ before: structuredClone(before), after: print(after) });
  }
  const added = Object.keys(last.added).length;
  if (added || last.changed.length) st.lastImport = last;
  return { added, changed: last.changed.length };
}

/** Takes the last import back out. Anything changed since (or running now) is kept. Returns { removed, restored, kept }. */
export function undoImport(st) {
  const last = st.lastImport;
  const out = { removed: 0, restored: 0, kept: 0 };
  if (!last) return out;
  st.shifts = st.shifts.filter((s) => {
    if (!(s.id in last.added)) return true;
    if (st.live?.shiftId === s.id || print(s) !== last.added[s.id]) { out.kept++; return true; }
    out.removed++;
    return false;
  });
  for (const c of last.changed) {
    const i = st.shifts.findIndex((s) => s.id === c.before.id);
    if (i < 0) continue;
    if (st.live?.shiftId === c.before.id || print(st.shifts[i]) !== c.after) { out.kept++; continue; }
    st.shifts[i] = c.before;
    out.restored++;
  }
  st.templates = st.templates.filter((t) => !(t.id in last.templates) || print(t) !== last.templates[t.id] || st.shifts.some((s) => s.templateId === t.id));
  st.jobs = st.jobs.filter((j) => !(j.id in last.jobs) || print(j) !== last.jobs[j.id] || [st.shifts, st.templates, st.holidayPay || []].some((list) => list.some((x) => x.jobId === j.id)));
  st.lastImport = null;
  return out;
}

/** What the new shifts come to, for the preview. */
export function planTotals(st, plan, now) {
  const jobs = Object.fromEntries([...st.jobs, ...plan.newJobs].map((j) => [j.id, j]));
  let hours = 0;
  let total = 0;
  for (const { shift } of plan.fresh) {
    const p = shiftPay(shift, jobs[shift.jobId], now);
    hours += p.hours;
    total += p.total;
  }
  return { hours, total };
}
