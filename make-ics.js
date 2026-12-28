// Builds upsc-timetable.ics from the timetable data inside index.html.
// GitHub runs this automatically (see .github/workflows/calendar.yml).
// You can also edit upsc-timetable.ics yourself: events you change, add or delete there stay that way.
const fold = l => { const enc = new TextEncoder(); let o = '', n = 0; for (const c of l) { const k = enc.encode(c).length; if (n + k > 73) { o += '\r\n '; n = 1; } o += c; n += k; } return o; };
function build(html) {
  const a = html.lastIndexOf('<script>'), b = html.lastIndexOf('</script>');
  const code = html.slice(a + 8, b), mark = '\nshow(start);';
  if (a < 0 || !code.includes(mark)) throw new Error('Timetable script not found in index.html');
  // Run the page's own script with a dummy page, and stop where it would draw the first day.
  const box = {}, doc = { getElementById: () => ({}), querySelectorAll: () => [] };
  new Function('document', 'window', 'box', code.replace(mark, '\nObject.assign(box,{D,slots,clock,phase,notes});'))(doc, {}, box);
  const { D, slots, clock, phase, notes } = box;

  const site = 'https://mahtabaishaanwar.github.io/upsc-timetable/';
  const esc = s => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  const iso = t => new Date(t).toISOString().replace(/[-:]|\.\d+/g, '');
  const base = i => Date.UTC(2026, 11, 30 + i), day = i => iso(base(i)).slice(0, 8);
  const at = (i, m) => iso(base(i) + (m - 330) * 60000); // page times are India time
  const now = iso(Date.now());
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//UPSC 2027 timetable//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:UPSC 2027 timetable', 'X-WR-TIMEZONE:Asia/Kolkata', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
  const add = (id, from, to, title, text) => out.push('BEGIN:VEVENT', 'UID:' + id + '@upsc-timetable', 'DTSTAMP:' + now, from, to,
    'SUMMARY:' + esc(title), 'DESCRIPTION:' + esc(text + '\n' + site), 'END:VEVENT');
  let count = 0;
  for (const d of D) {
    const s = slots(d), c = clock(s);
    s.forEach((x, k) => {
      if (x[1] === 'Free' || c[k].e <= c[k].m) return;
      add(day(d.i) + '-' + k, 'DTSTART:' + at(d.i, c[k].m), 'DTEND:' + at(d.i, c[k].e), x[1] + ': ' + x[2], phase(d) + '\n' + x[2]);
      count++;
    });
    if (notes[d.i]) add(day(d.i) + '-note', 'DTSTART;VALUE=DATE:' + day(d.i), 'DTEND;VALUE=DATE:' + day(d.i + 1), notes[d.i], notes[d.i]);
  }
  out.push('END:VCALENDAR');
  const ics = out.map(fold).join('\r\n') + '\r\n';
  if (count < 100 || /undefined|NaN/.test(ics)) throw new Error('Calendar looks wrong, so it was not saved');
  return ics;
}
// Split a calendar into its events (by UID) and everything else.
function parse(ics) {
  const lines = ics.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n').filter(l => l.trim());
  const head = [], events = new Map(); let ev = null;
  for (const l of lines) {
    if (l === 'BEGIN:VEVENT') { if (ev) throw new Error('upsc-timetable.ics has an event without END:VEVENT.'); ev = []; }
    if (ev) ev.push(l); else if (l !== 'END:VCALENDAR') head.push(l);
    if (l === 'END:VEVENT') {
      let uid = (ev.find(x => x.startsWith('UID:')) || '').slice(4);
      if (!uid) { uid = 'mine-' + ev.join('|').split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7); ev.splice(1, 0, 'UID:' + uid); }
      events.set(uid, ev); ev = null;
    }
  }
  if (ev || head[0] !== 'BEGIN:VCALENDAR') throw new Error('upsc-timetable.ics has a broken event. Check that every BEGIN:VEVENT has an END:VEVENT.');
  return { head, events };
}
// next: made from the page now. base: made from the page last time. mine: the file as it is, with your edits.
function merge(next, base, mine) {
  const n = parse(next); if (!base || !mine) return next;
  const b = parse(base), m = parse(mine), same = (x, y) => x && y && [x, y].map(e => e.filter(l => !l.startsWith('DTSTAMP')).join('\n')).reduce((p, q) => p === q);
  if (m.events.size < b.events.size / 2) throw new Error('More than half of the events are missing from upsc-timetable.ics, so nothing was changed.');
  const out = new Map();
  for (const [id, e] of n.events) {
    const was = b.events.get(id), now = m.events.get(id);
    if (was && !now) continue;                            // you deleted it
    if (now && !same(now, was)) out.set(id, now);         // you changed it
    else out.set(id, same(now, e) ? now : e);             // follow the page
  }
  for (const [id, e] of m.events) if (!n.events.has(id) && !same(e, b.events.get(id))) out.set(id, e); // you added or changed it
  return [...m.head, ...[...out.values()].flat(), 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
}
if (typeof require === 'function') {
  const fs = require('fs'), read = f => fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
  const file = 'upsc-timetable.ics', baseFile = '.github/calendar-base.ics';
  const base = read(baseFile), next = merge(build(read('index.html').replace(/\r\n/g, '\n')), '', '');
  fs.writeFileSync(file, merge(next, base, read(file)));
  if (!base || parse(base).events.size !== parse(next).events.size || strip(base) !== strip(next)) fs.writeFileSync(baseFile, next);
  console.log(file + ' saved');
}
function strip(s) { return s.replace(/DTSTAMP:\S+/g, ''); }