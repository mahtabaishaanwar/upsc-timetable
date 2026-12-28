// Copies upsc-timetable.ics into Google Calendar. GitHub runs this automatically.
// It only touches events it made itself (marked src=upsc-timetable), never your other events.
const ZONE = 'Asia/Kolkata', MARK = 'upsc-timetable';
function readEvents(ics) {
  const lines = ics.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const text = s => s.replace(/\\([nN,;\\])/g, (m, c) => c === 'n' || c === 'N' ? '\n' : c);
  const when = (v, date) => date ? { date: v.replace(/^(\d{4})(\d\d)(\d\d).*/, '$1-$2-$3') }
    : { dateTime: v.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(Z?)$/, '$1-$2-$3T$4:$5:$6$7') };
  const out = new Map(); let ev = null, inner = 0;
  for (const l of lines) {
    if (l === 'BEGIN:VEVENT') { ev = { recurrence: [] }; continue; }
    if (!ev) continue;
    if (l.startsWith('BEGIN:')) { inner++; continue; }
    if (l === 'END:VEVENT') {
      if (!ev.uid || !ev.start) throw new Error('An event in upsc-timetable.ics has no UID or start time');
      if (!ev.end) ev.end = ev.start.date ? { date: new Date(Date.parse(ev.start.date) + 864e5).toISOString().slice(0, 10) } : ev.start;
      const { uid, ...body } = ev; if (!body.recurrence.length) delete body.recurrence;
      const id = [...new TextEncoder().encode(uid)].map(b => b.toString(16).padStart(2, '0')).join('');
      let h = 5381; for (const c of JSON.stringify(body)) h = (h * 33 + c.codePointAt(0)) >>> 0;
      out.set(id, { ...body, id, status: 'confirmed', extendedProperties: { private: { src: MARK, sig: String(h) } } });
      ev = null; continue;
    }
    if (l.startsWith('END:')) { inner--; continue; }
    if (inner) continue;
    const at = l.indexOf(':'), key = l.slice(0, at), val = l.slice(at + 1), name = key.split(';')[0];
    if (name === 'UID') ev.uid = val;
    else if (name === 'SUMMARY') ev.summary = text(val);
    else if (name === 'DESCRIPTION') ev.description = text(val);
    else if (name === 'LOCATION') ev.location = text(val);
    else if (name === 'RRULE' || name === 'EXDATE') ev.recurrence.push(l);
    else if (name === 'DTSTART' || name === 'DTEND') {
      const t = when(val, /^\d{8}$/.test(val));
      if (t.dateTime) t.timeZone = (key.match(/TZID=([^;]+)/) || [])[1] || ZONE;
      ev[name === 'DTSTART' ? 'start' : 'end'] = t;
    }
  }
  return out;
}
// call(method, path, body) returns { status, data }
async function sync(ics, call, pause = ms => new Promise(r => setTimeout(r, ms))) {
  const want = readEvents(ics);
  if (want.size < 100) throw new Error('Too few events in upsc-timetable.ics, so Google Calendar was not changed');
  const ask = async (method, path, body, ok = []) => {
    for (let n = 0; ; n++) {
      const r = await call(method, path, body), why = JSON.stringify((r.data && r.data.error && r.data.error.errors) || '');
      if (r.status < 300 || ok.includes(r.status)) return r;
      const busy = r.status === 429 || r.status >= 500 || (r.status === 403 && /rateLimit|quota/i.test(why));
      if (!busy || n === 7) throw new Error(method + ' failed: ' + r.status + ' ' + ((r.data && r.data.error && r.data.error.message) || ''));
      await pause(1000 * 2 ** n + Math.random() * 1000);
    }
  };
  const have = new Map(); let page = '';
  do {
    const r = await ask('GET', '?maxResults=2500&privateExtendedProperty=' + encodeURIComponent('src=' + MARK) + (page && '&pageToken=' + encodeURIComponent(page)));
    for (const e of r.data.items || []) have.set(e.id, e);
    page = r.data.nextPageToken || '';
  } while (page);
  const jobs = [], done = { added: 0, changed: 0, removed: 0 };
  for (const [id, e] of want) {
    const old = have.get(id);
    if (!old) jobs.push(async () => { const r = await ask('POST', '', e, [409]); if (r.status === 409) await ask('PUT', '/' + id, e); done.added++; });
    else if (((old.extendedProperties || {}).private || {}).sig !== e.extendedProperties.private.sig) jobs.push(async () => { await ask('PUT', '/' + id, e); done.changed++; });
  }
  for (const id of have.keys()) if (!want.has(id)) jobs.push(async () => { await ask('DELETE', '/' + id, null, [404, 410]); done.removed++; });
  await Promise.all([1, 2, 3, 4].map(async () => { while (jobs.length) await jobs.shift()(); }));
  return done;
}
if (typeof require === 'function') {
  const token = process.env.GOOGLE_TOKEN, base = 'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(process.env.CALENDAR_ID) + '/events';
  const call = async (method, path, body) => {
    const r = await fetch(base + path, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const t = await r.text(); let data = null; try { data = JSON.parse(t); } catch (e) { /* empty reply */ }
    return { status: r.status, data };
  };
  sync(require('fs').readFileSync('upsc-timetable.ics', 'utf8'), call)
    .then(d => console.log(`Google Calendar: ${d.added} added, ${d.changed} changed, ${d.removed} removed`))
    .catch(e => { console.error(e.message); process.exit(1); });
}
