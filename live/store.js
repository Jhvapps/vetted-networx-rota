/* Reads a company out of Postgres into the shape the rota rules use, and writes back only what changed. */
const fs = require('fs'), path = require('path');

const zone = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
// Real minutes (since 1970, UTC) to the minutes a clock on the wall in the UK would show, and back.
const wall = e => { const p = Object.fromEntries(zone.formatToParts(new Date(e * 60000)).map(x => [x.type, +x.value])); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) / 60000; };
const real = w => { const guess = w - (wall(w) - w); return w - (wall(guess) - guess); };

async function open(dir) {
  const { PGlite } = await import('@electric-sql/pglite');
  const pg = new PGlite(dir);
  if (!(await pg.query("select to_regclass('public.companies') as t")).rows[0].t) await pg.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  if (!(await pg.query("select to_regclass('public.payroll') as t")).rows[0].t) await pg.exec(fs.readFileSync(path.join(__dirname, 'schema-2.sql'), 'utf8'));
  if (!(await pg.query("select to_regclass('public.agent_access') as t")).rows[0].t) await pg.exec(fs.readFileSync(path.join(__dirname, 'schema-3.sql'), 'utf8'));
  return { tx: fn => pg.transaction(t => fn((sql, args) => t.query(sql, args).then(r => r.rows))), close: () => pg.close() };
}

// From here to the end of the transaction the database itself limits what can be seen.
async function become(q, me) {
  await q("select set_config('app.company', $1, true), set_config('app.role', $2, true), set_config('app.person', $3, true), set_config('app.sites', $4, true)", [me.company, me.role, me.person || '', me.sites.join(',')]);
  await q('set local role rota_app');
}

// table: [key columns, rows from the rota shape]
const TABLES = {
  sites: [['id'], db => db.sites.map((s, pos) => ({ id: s.id, name: s.name, target: db.target[s.id] ?? 25, pos }))],
  roles: [['name'], db => db.roles.map((name, pos) => ({ name, pos }))],
  people: [['id'], db => db.people.map(p => ({ id: p.id, name: p.name, roles: p.roles, sites: p.sites, contract: p.contract, allow: p.allow, off: p.off }))],
  pay: [['person_id'], db => db.people.filter(p => p.rate != null).map(p => ({ person_id: p.id, rate: p.rate }))],
  members: [['email'], db => db.members.map(m => ({ email: m.email, role: m.role, sites: m.sites, person_id: m.person }))],
  shifts: [['id'], db => db.shifts.map(s => ({ id: s.id, site: s.site, role: s.role, date: s.date, start: s.start, end: s.end, brk: s.brk, pid: s.pid, live: s.live, offer: s.offer, note: s.note }))],
  requests: [['id'], db => db.requests.map(r => ({ id: r.id, type: r.type, sid: r.sid ?? null, pid: r.pid, to: r.type === 'leave' ? null : r.to ?? null, from: r.from ?? null, until: r.type === 'leave' ? r.to : null, days: r.days ?? null, note: r.note || '', st: r.st }))],
  clock_ins: [['id'], db => db.punches.map(p => ({ id: p.id, sid: p.sid, pid: p.pid, in_at: new Date(p.inE * 60000).toISOString(), out_at: p.outE == null ? null : new Date(p.outE * 60000).toISOString(), ok: p.ok }))],
  sales: [['site', 'date'], db => [...new Set([...Object.keys(db.sales), ...Object.keys(db.actual)])].map(k => ({ site: k.split('|')[0], date: k.split('|')[1], forecast: db.sales[k] ?? null, actual: db.actual[k] ?? null }))],
  groups: [['id'], db => db.groups.map(g => ({ id: g.id, name: g.name, people: g.people }))],
  templates: [['id'], db => db.templates.map(t => ({ id: t.id, name: t.name, site: t.site, shifts: t.shifts }))],
  news: [['id'], db => db.news.map(n => ({ id: n.id, site: n.site, date: n.date, text: n.text }))]
};
const empty = () => ({ v: 1, sites: [], roles: [], people: [], members: [], shifts: [], requests: [], punches: [], sales: {}, actual: {}, target: {}, groups: [], templates: [], news: [] });

async function load(q, Rota, nowWall) {
  const db = empty(), num = v => v == null ? null : +v;
  for (const s of await q('select id, name, target from sites order by pos, id')) { db.sites.push({ id: s.id, name: s.name }); db.target[s.id] = +s.target; }
  db.roles = (await q('select name from roles order by pos, name')).map(r => r.name);
  db.people = (await q('select p.*, y.rate from people p left join pay y on y.company_id = p.company_id and y.person_id = p.id order by p.name, p.id')).map(p => ({ id: p.id, name: p.name, roles: p.roles, sites: p.sites, contract: +p.contract, allow: +p.allow, off: p.off, rate: num(p.rate), kept: 0, booked: 0 }));
  db.members = (await q('select * from members order by email')).map(m => ({ email: m.email, role: m.role, sites: m.sites, person: m.person_id }));
  db.shifts = (await q('select id, site, role, date::text, "start", "end", brk, pid, live, offer, note, rev from shifts order by date, "start", id'));
  db.requests = (await q('select id, type, sid, pid, "to", "from"::text, until::text, days, note, st from requests order by id')).map(({ until, days, ...r }) => r.type === 'leave' ? { ...r, to: until, days: +days } : r);
  db.punches = (await q('select id, sid, pid, extract(epoch from in_at) / 60 as i, extract(epoch from out_at) / 60 as o, ok from clock_ins order by in_at')).map(p => stamp({ id: p.id, sid: p.sid, pid: p.pid, ok: p.ok, inE: Math.round(+p.i), outE: p.o == null ? null : Math.round(+p.o) }));
  for (const s of await q('select site, date::text, forecast, actual from sales')) { const k = s.site + '|' + s.date; if (s.forecast != null) db.sales[k] = +s.forecast; if (s.actual != null) db.actual[k] = +s.actual; }
  db.groups = await q('select id, name, people from groups order by name, id');
  db.templates = await q('select id, name, site, shifts from templates order by name, id');
  db.news = await q('select id, site, date::text, text from news order by date, id');
  // Shifts kept, out of published shifts that have finished. Worked out from clock-ins, never typed in.
  const came = new Set(db.punches.map(p => p.sid)), by = new Map(db.people.map(p => [p.id, p]));
  for (const s of db.shifts) if (s.pid && s.live && Rota.span(s)[1] < nowWall) { const p = by.get(s.pid); p.booked++; if (came.has(s.id)) p.kept++; }
  return db;
}
// Adds what the wall clock said. adj puts right the hour gained or lost when the clocks change.
function stamp(p) { p.in = wall(p.inE); p.out = p.outE == null ? null : wall(p.outE); p.adj = p.outE == null ? 0 : p.outE - p.inE - (p.out - p.in); return p; }

const snapshot = db => Object.fromEntries(Object.entries(TABLES).map(([t, [, rows]]) => [t, structuredClone(rows(db))]));
async function save(q, company, before, db) {
  const after = snapshot(db), diff = [], name = c => '"' + c + '"';
  const keyed = (t, l) => new Map((l || []).map(r => [JSON.stringify(TABLES[t][0].map(k => r[k])), r]));
  const jobs = Object.keys(TABLES).map(t => [t, keyed(t, before[t]), keyed(t, after[t])]);
  for (const [t, , now] of jobs) if (now.size !== after[t].length) throw new Error('Two rows share a key in ' + t);
  // Deletes run child tables first, inserts run parent tables first.
  for (const [t, old, now] of [...jobs].reverse()) for (const [k, r] of old) if (!now.has(k)) {
    const key = TABLES[t][0]; await q(`delete from ${t} where company_id = $1 and ${key.map((c, i) => name(c) + ' = $' + (i + 2)).join(' and ')}`, [company, ...key.map(c => r[c])]); diff.push({ table: t, before: r });
  }
  for (const [t, old, now] of jobs) for (const [k, r] of now) {
    const o = old.get(k); if (o && JSON.stringify(o) === JSON.stringify(r)) continue;
    const cols = Object.keys(r), key = TABLES[t][0], set = cols.filter(c => !key.includes(c)).map(c => `${name(c)} = excluded.${name(c)}`);
    if (t === 'shifts') set.push('rev = shifts.rev + 1');
    await q(`insert into ${t} (company_id, ${cols.map(name).join(', ')}) values (${['', ...cols].map((_, i) => '$' + (i + 1)).join(', ')}) on conflict (company_id, ${key.map(name).join(', ')}) do update set ${set.join(', ')}`, [company, ...cols.map(c => r[c])]);
    diff.push({ table: t, before: o || null, after: r });
  }
  return diff;
}
module.exports = { open, become, load, save, snapshot, empty, stamp, wall, real };
