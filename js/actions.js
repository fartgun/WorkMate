// The live-shift actions (log a drop, finish the shift), written so they can run from a button in
// the app or from a notification button while the app is closed.
//
// A notification button can't change the saved data directly: it runs in the service worker, which
// may be holding an old copy. Instead it adds a small note to a queue ("drop at 21:14 on shift X").
// When the app opens or comes back to the front it takes the notes and applies them here, with the
// same code the buttons use, so the pay maths stays in one place.
import { uid, hhmm, num } from './util.js';
import { isWorked } from './calc.js';

export const newDelivery = () => ({ count: 0, cashTips: 0, cardTips: 0, drops: [] });
const liveOf = (st) => (st.live ? st.shifts.find((s) => s.id === st.live.shiftId) : null);

// Adds one drop to the live shift. Returns the new drop and count, or null if not on shift.
export function addDrop(st, at = new Date().toISOString(), id = uid()) {
  const s = liveOf(st);
  if (!s) return null;
  const d = (s.delivery ||= newDelivery());
  d.drops ||= [];
  const drop = { id, at, tip: 0, tipType: '' };
  d.drops.push(drop);
  // Drops from a notification can arrive after ones tapped in the app; keep them in time order.
  if (d.drops.length > 1 && d.drops[d.drops.length - 2].at > at) d.drops.sort((a, b) => a.at.localeCompare(b.at));
  d.count = num(d.count) + 1;
  return { shift: s, drop, count: d.count };
}

// Stops the clock on the live shift at `at`. Mileage and the rest are asked for afterwards.
export function finishLive(st, at = new Date()) {
  const s = liveOf(st);
  if (!s) return null;
  const end = new Date(Math.max(new Date(at).getTime(), new Date(s.actualStart).getTime()));
  s.actualEnd = end.toISOString();
  s.start = hhmm(new Date(s.actualStart));
  s.end = hhmm(end);
  st.live = null;
  if (st.jobs.find((j) => j.id === s.jobId)?.delivery) s.wrapPending = true;
  learnFinish(st, s.templateId);
  return s;
}

// Rota shifts only give a start time; learn each finish type's usual end from real clock-outs.
export function learnFinish(st, templateId) {
  const t = st.templates.find((x) => x.id === templateId);
  if (!t?.rotaCode) return;
  const ends = st.shifts
    .filter((x) => x.templateId === t.id && x.actualEnd)
    .sort((a, b) => b.actualEnd.localeCompare(a.actualEnd))
    .slice(0, 8)
    .map((x) => {
      const d = new Date(x.actualEnd);
      const m = d.getHours() * 60 + d.getMinutes();
      return m < 12 * 60 ? m + 24 * 60 : m; // after midnight counts as late night
    })
    .sort((a, b) => a - b);
  if (ends.length < 2) return;
  const med = ends[Math.floor(ends.length / 2)] % (24 * 60);
  const rounded = Math.round(med / 15) * 15;
  const end = `${String(Math.floor(rounded / 60) % 24).padStart(2, '0')}:${String(rounded % 60).padStart(2, '0')}`;
  if (end === t.end) return;
  const old = t.end;
  t.end = end;
  st.shifts.forEach((x) => { if (x.templateId === t.id && !x.actualStart && x.end === old && !isWorked(x)) x.end = end; });
}

// Applies notes left by notification buttons. Each note only counts for the shift it was made on,
// so a stale notification can't add drops to the wrong shift, and a second Finish does nothing.
export function applyQueued(st, notes) {
  const out = { drops: 0, finished: null };
  for (const a of notes || []) {
    if (!a || !st.live || st.live.shiftId !== a.shiftId) continue;
    if (a.type === 'drop') {
      if (addDrop(st, a.at, a.id || uid())) out.drops++;
    } else if (a.type === 'finish') {
      out.finished = finishLive(st, a.at) || out.finished;
    }
  }
  return out;
}
