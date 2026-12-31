/* Employee records, documents, uploads of staff and sales, the payroll file and agent keys. */
const crypto = require('crypto'), R = require('../logic.js'), F = require('./fields.js'), { Stop, need, find, mine, runs, text, list, saveShift, delShift } = require('./actions.js');

const sha = v => crypto.createHash('sha256').update(v).digest('hex');
/* Locks details and documents. about ties each one to its owner, so a locked value cannot be moved to someone else. */
function vault(hex) {
  const key = Buffer.from(hex || '', 'hex'); if (key.length !== 32) throw new Error('A 32 byte vault key is needed');
  return {
    lock(data, about) { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(about)), body = Buffer.concat([c.update(data), c.final()]); return Buffer.concat([iv, c.getAuthTag(), body]); },
    open(box, about) { box = Buffer.from(box); const d = crypto.createDecipheriv('aes-256-gcm', key, box.subarray(0, 12)).setAAD(Buffer.from(about)).setAuthTag(box.subarray(12, 28)); return Buffer.concat([d.update(box.subarray(28)), d.final()]); }
  };
}
const about = (c, kind, id) => [c.me.company, kind, id].join('|');
const openPay = (c, r) => JSON.parse(c.vault.open(Buffer.from(r.locked, 'base64'), about(c, 'payroll', r.person_id)));
const getPay = async (c, id) => { const r = (await c.q('select person_id, locked from payroll where person_id = $1', [id]))[0]; return r ? openPay(c, r) : {}; };
const getContact = async (c, id) => (await c.q('select data from contacts where person_id = $1', [id]))[0]?.data || {};
const putPay = (c, id, v) => c.q('insert into payroll values ($1, $2, $3) on conflict (company_id, person_id) do update set locked = excluded.locked', [c.me.company, id, c.vault.lock(JSON.stringify(v), about(c, 'payroll', id)).toString('base64')]);
const putContact = (c, id, v) => c.q('insert into contacts values ($1, $2, $3) on conflict (company_id, person_id) do update set data = excluded.data', [c.me.company, id, v]);
// The record of changes says which boxes changed, never what was typed in them.
const changed = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => a[k] !== b[k]);
const runsPerson = (c, p) => c.me.role === 'owner' || c.me.role === 'manager' && p.sites.some(s => runs(c.me, s));

/* Reads a spreadsheet saved as CSV, or cells pasted from Google Sheets or Excel. */
function grid(raw) {
  raw = String(raw || '').replace(/^\uFEFF/, ''); need(raw.trim(), 'There is nothing to read'); need(!raw.startsWith('PK'), 'That is an Excel file. Save it as CSV first, or copy and paste the cells.');
  const top = raw.split(/\r?\n/).find(l => l.trim()), by = ['\t', ';', ','].sort((a, b) => top.split(b).length - top.split(a).length)[0], rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < raw.length; i++) { const ch = raw[i]; if (quoted) { if (ch === '"') { if (raw[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch; } else if (ch === '"' && !cell) quoted = true; else if (ch === by) { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && raw[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += ch; }
  need(!quoted, 'A quote mark is not closed. Save the file again and retry.'); row.push(cell); rows.push(row);
  const plain = s => s.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]/g, ''), numbered = rows.map((r, i) => ({ line: i + 1, r })).filter(x => x.r.some(v => v.trim())), head = numbered.shift().r.map(plain);
  need(numbered.length, 'There are headings but no rows under them'); need(numbered.length <= 2000, 'That is over 2,000 rows. Split it up.');
  return { has: names => names.some(n => head.includes(plain(n))), rows: numbered.map(({ line, r }) => ({ line, get: (...names) => { for (const n of names) { const i = head.indexOf(plain(n)); if (i >= 0) return (r[i] || '').trim().replace(/^'(?=[=+\-@])/, ''); } return undefined; } })) };
}

const csv = rows => '\uFEFF' + rows.map(r => r.map(v => { v = String(v ?? ''); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; }).join(',')).join('\r\n') + '\r\n';
const STAFF = ['First name', 'Last name', 'Name on rota', 'Site', 'Role', 'Hourly pay', 'Contract hours', 'Holiday days'], rest = [...F.CONTACT, ...F.payroll].map(f => f[1]).filter(l => !STAFF.includes(l));
const templates = {
  staff: csv([[...STAFF, ...rest]]),
  sales: csv([['Date', 'Site', 'Forecast', 'Actual']])
};

/* Checks every row first. Nothing is saved unless every row is right. */
function readStaff(c, raw) {
  const { db } = c, g = grid(raw), bad = [], out = [], seen = new Set(); need(g.has(['Name on rota', 'Name', 'First name']), 'There is no name column. Use the headings in the blank template.');
  for (const row of g.rows) {
    const name = (row.get('Name on rota') || row.get('Name') || [row.get('First name'), row.get('Last name')].filter(Boolean).join(' ')).replace(/\s+/g, ' ').trim(), wrong = [], key = name.toLowerCase(), same = db.people.filter(p => p.name.toLowerCase() === key), old = same[0];
    if (!name) wrong.push('no name'); else if (name.length > 60) wrong.push('the name is too long'); if (seen.has(key)) wrong.push('this name is in the file twice'); seen.add(key); if (same.length > 1) wrong.push('two people on the rota have this name. Change one first');
    const v = old ? { ...old } : { name, off: [], kept: 0, booked: 0 };
    const several = (label, from, key2) => { const t = row.get(label, label + 's'); if (!t) { if (!old) wrong.push(label + ' is missing'); return; } const l = t.split(/[;\/|,]/).map(x => x.trim()).filter(Boolean).map(x => { const m = from.find(([, n]) => n.toLowerCase() === x.toLowerCase()); if (!m) wrong.push(`${label} “${x}” is not set up`); return m?.[0]; }); v[key2] = [...new Set(l)]; };
    several('Site', db.sites.map(s => [s.id, s.name]), 'sites'); several('Role', db.roles.map(r => [r, r]), 'roles');
    for (const [k, label, max] of [['rate', 'Hourly pay', 500], ['contract', 'Contract hours', 80], ['allow', 'Holiday days', 60]]) { const t = row.get(label); if (!t) { if (!old) wrong.push(label + ' is missing'); continue; } const n = F.money(t); if (n == null || n > max) wrong.push(`${label} must be between 0 and ${max}`); else v[k] = n; }
    if (old && !wrong.length) { const left = db.shifts.filter(s => s.pid === old.id && R.span(s)[1] > c.now && !v.sites.includes(s.site)).length; if (left) wrong.push('they still have shifts at a site you are taking them off'); }
    const given = list => Object.fromEntries(list.map(f => [f[0], row.get(f[1])]).filter(x => x[1])), contact = F.read(F.CONTACT, given(F.CONTACT)), pay = F.read(F.payroll, given(F.payroll)); wrong.push(...contact.wrong, ...pay.wrong);
    if (wrong.length) bad.push({ line: row.line, name, why: wrong.join('. ') }); out.push({ old, v, contact: contact.value, pay: pay.value });
  }
  return { out, bad };
}
function readSales(c, { text: raw, site, kind }) {
  const g = grid(raw), bad = [], out = [], seen = new Set(), names = c.db.sites.filter(s => runs(c.me, s.id)); need(g.has(['Date', 'Day']), 'There is no Date column. Use the headings in the blank template.');
  const cols = { forecast: ['Forecast', 'Forecast sales', 'Budget'], actual: ['Actual', 'Actual sales'] }, plain = ['Sales', 'Net sales', 'Total', 'Amount', 'Takings'], one = !g.has(cols.forecast) && !g.has(cols.actual); need(!one || g.has(plain), 'There is no Forecast, Actual or Sales column.'); if (one) cols[kind === 'actual' ? 'actual' : 'forecast'] = plain;
  const bySite = g.has(['Site', 'Venue', 'Location']); need(bySite || site && site !== 'all', 'There is no Site column, so pick one site first'); if (!bySite) mine(c, site);
  for (const row of g.rows) {
    const wrong = [], d = F.date(row.get('Date', 'Day') || ''), t = row.get('Site', 'Venue', 'Location'), s = bySite ? names.find(x => x.name.toLowerCase() === (t || '').toLowerCase())?.id : site, r = { site: s, date: d };
    if (!d) wrong.push(`“${row.get('Date', 'Day') || ''}” is not a date`); if (!s) wrong.push(t ? `“${t}” is not one of your sites` : 'no site'); if (d && s && seen.has(s + d)) wrong.push('this day is in the file twice for the same site'); seen.add(s + d);
    for (const k of ['forecast', 'actual']) { const v = row.get(...cols[k]); if (!v) continue; const n = F.money(v); if (n == null || n > 1e6) wrong.push(`“${v}” is not a sales amount`); else r[k] = n; }
    if (wrong.length) bad.push({ line: row.line, name: '', why: wrong.join('. ') }); else if ('forecast' in r || 'actual' in r) out.push(r);
  }
  return { out, bad };
}
// null clears a figure, a missing one is left as it was.
function putSales(c, rows) {
  need(Array.isArray(rows) && rows.length && rows.length <= 2000, 'Send between 1 and 2,000 days'); let n = 0;
  for (const r of rows) {
    need(r && typeof r === 'object', 'Not understood'); const s = c.db.sites.find(x => x.id === r.site || x.name.toLowerCase() === String(r.site).toLowerCase()); need(s, 'There is no site called ' + String(r.site).slice(0, 40)); mine(c, s.id); const d = typeof r.date === 'string' && /^20\d\d-/.test(r.date) ? F.date(r.date) : null; need(d, 'Dates must look like 2027-01-31');
    for (const [k, to] of [['forecast', c.db.sales], ['actual', c.db.actual]]) { const v = r[k]; if (v === undefined) continue; const id = s.id + '|' + d, was = to[id]; if (v === null || v === '') delete to[id]; else { const x = F.money(v); need(x != null && x <= 1e6, `${k} on ${d} is not a sales amount`); to[id] = x; } if (was !== to[id]) n++; }
  }
  return n;
}

const founder = c => need(c.me.role === 'owner' && c.me.founding, 'The agent link is only for founding sites', 403);
const forManagers = {
  async saveRecord(c, a) {
    const p = find(c.db.people, a.id, 'That person'); need(runsPerson(c, p), 'They do not work at your site', 403); need(!a.payroll || c.me.role === 'owner', 'Only the owner can change payroll details', 403);
    const wasContact = await getContact(c, p.id), contact = F.read(F.CONTACT, a.contact || {}, wasContact), wasPay = a.payroll ? await getPay(c, p.id) : {}, pay = F.read(F.payroll, a.payroll || {}, wasPay), wrong = [...contact.wrong, ...pay.wrong]; need(!wrong.length, wrong.join('. '));
    const f = [...changed(wasContact, contact.value), ...(a.payroll ? changed(wasPay, pay.value) : [])]; if (!f.length) return 'Nothing changed';
    await putContact(c, p.id, contact.value); if (a.payroll) await putPay(c, p.id, pay.value); c.log.push({ table: 'record', person: p.id, boxes: f }); return 'Saved ' + p.name;
  },
  saveSales(c, a) { const n = putSales(c, a.rows); return n ? 'Sales saved' : 'Nothing changed'; },
  importSales(c, a) {
    const { out, bad } = readSales(c, a), days = out.map(r => r.date).sort(), result = { ready: out.length, bad: bad.slice(0, 20), badCount: bad.length, from: days[0], to: days.at(-1), replaces: out.filter(r => ['forecast', 'actual'].some(k => { const v = (k === 'actual' ? c.db.actual : c.db.sales)[r.site + '|' + r.date]; return k in r && v != null && v !== r[k]; })).length };
    if (!a.commit) return { message: 'Checked', result }; need(!bad.length && out.length, 'Fix the rows listed first'); putSales(c, out); return { message: `${out.length} day${out.length > 1 ? 's' : ''} of sales added`, result };
  }
};
const forOwner = {
  importStaff(c, a) {
    const { out, bad } = readStaff(c, a.text), fresh = out.filter(x => !x.old).length, result = { ready: out.length, fresh, updated: out.length - fresh, bad: bad.slice(0, 20), badCount: bad.length }; if (!a.commit) return { message: 'Checked', result }; need(!bad.length, 'Fix the rows listed first');
    for (const x of out) { const id = x.old ? x.old.id : R.uid('p'); if (x.old) Object.assign(x.old, x.v); else c.db.people.push({ id, ...x.v });
      c.after.push(async () => { if (Object.keys(x.contact).length) await putContact(c, id, { ...await getContact(c, id), ...x.contact }); if (Object.keys(x.pay).length) await putPay(c, id, { ...await getPay(c, id), ...x.pay }); c.log.push({ table: 'record', person: id, boxes: [...Object.keys(x.contact), ...Object.keys(x.pay)] }); }); }
    return { message: `${fresh} added, ${out.length - fresh} updated`, result };
  },
  async delDoc(c, a) { const d = (await c.q('delete from docs where id = $1 returning person_id, kind, name', [a.id]))[0]; need(d, 'That document has gone', 409); c.log.push({ table: 'docs', person: d.person_id, removed: d.kind + ', ' + d.name }); return 'Document deleted'; },
  async setAgents(c, a) {
    founder(c); const sites = list(a.sites, c.db.sites.map(s => s.id), 'Site'); need(!a.on || sites.length, 'Pick at least one site'); const v = { on: !!a.on, sites };
    await c.q('insert into agent_access values ($1, $2, $3) on conflict (company_id) do update set "on" = excluded."on", sites = excluded.sites', [c.me.company, v.on, sites]); c.log.push({ table: 'agent_access', ...v }); return v.on ? 'Agent access is on' : 'Agent access is off';
  },
  async makeKey(c, a) { founder(c); const key = 'vnr_' + crypto.randomBytes(32).toString('hex'), name = text(a.name, 40, 'Name'); await c.q('insert into agent_keys (company_id, id, name, hash, made) values ($1, $2, $3, $4, $5)', [c.me.company, R.uid('k'), name, sha(key), new Date(c.nowE * 60000).toISOString()]); c.log.push({ table: 'agent_keys', added: name }); return { message: 'Key made', result: { key } }; },
  async dropKey(c, a) { const k = (await c.q('delete from agent_keys where id = $1 returning name', [a.id]))[0]; need(k, 'That key has gone', 409); c.log.push({ table: 'agent_keys', removed: k.name }); return 'Key removed. That agent is cut off.'; }
};
/* What an agent may change. Published shifts are left to people, because staff have already seen them. */
const siteOf = (c, v) => { const s = c.db.sites.find(x => c.me.sites.includes(x.id) && (x.id === v || x.name.toLowerCase() === String(v).toLowerCase())); need(s, `There is no site called ${String(v).slice(0, 40)} that you can work on`); return s.id; };
const some = (l, what) => { need(Array.isArray(l) && l.length && l.length <= 100, `Send between 1 and 100 ${what}`); return l; };
const draft = (c, id) => { const s = c.db.shifts.find(x => x.id === id && c.me.sites.includes(x.site)); need(s, 'That shift has gone', 409); need(!s.live, 'That shift is published. A manager has to change it.', 409); return s; };
const forAgents = {
  saveSales: forManagers.saveSales,
  removeSales(c, a) {
    const s = siteOf(c, a.site), [from, to] = [a.from, a.to].map(v => typeof v === 'string' && /^20\d\d-/.test(v) ? F.date(v) : null); need(from && to, 'Dates must look like 2027-01-31'); need(from <= to, 'The last day is before the first'); need(['forecast', 'actual', 'both'].includes(a.which), 'which must be forecast, actual or both'); let n = 0;
    for (const [k, o] of [['forecast', c.db.sales], ['actual', c.db.actual]]) if (a.which === k || a.which === 'both') for (const id of Object.keys(o)) { const [x, d] = id.split('|'); if (x === s && d >= from && d <= to) { delete o[id]; n++; } }
    return n ? `${n} sales figure${n > 1 ? 's' : ''} removed` : 'There was nothing to remove';
  },
  saveShifts(c, a) {
    let added = 0, l = some(a.shifts, 'shifts');
    l.forEach((v, i) => {
      need(v && typeof v === 'object', 'Not understood');
      try {
        const old = v.id ? draft(c, v.id) : null, was = old || { brk: 0, pid: null, note: '' }, has = (k, o) => v[k] === undefined ? was[o] : v[k];
        saveShift(c, { fresh: !old, shift: { id: old?.id, rev: v.rev, site: v.site === undefined && old ? old.site : siteOf(c, v.site), role: has('role', 'role'), date: has('date', 'date'), start: has('start', 'start'), end: has('end', 'end'), brk: has('break_minutes', 'brk'), pid: has('staff', 'pid'), note: has('note', 'note') } }); if (!old) added++;
      } catch (e) { if (e instanceof Stop) e.message = `Shift ${i + 1}: ${e.message.replace(/\.$/, '')}. Nothing was saved.`; throw e; }
    });
    return `${added} added, ${l.length - added} changed, as drafts. A manager has to publish them.`;
  },
  removeShifts(c, a) { const l = [...new Set(some(a.ids, 'shift ids'))]; l.forEach(id => { draft(c, id); delShift(c, { id }); }); return `${l.length} draft shift${l.length > 1 ? 's' : ''} removed`; }
};
const pickAction = (me, name) => { for (const [ok, set] of [[me.role === 'agent', forAgents], [me.role === 'owner' || me.role === 'manager', forManagers], [me.role === 'owner', forOwner]]) if (ok && Object.hasOwn(set, name)) return set[name]; return null; };

// The file has to be what it says it is, whatever its name.
const TYPES = [['application/pdf', b => b.subarray(0, 5).toString('latin1') === '%PDF-'], ['image/jpeg', b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff], ['image/png', b => b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a']];
async function addDoc(c, a) {
  need(c.me.role === 'owner', 'Only the owner can add documents', 403); const p = find(c.db.people, a.person, 'That person'); need(F.KINDS.includes(a.kind), 'Pick what kind of document it is');
  const b = Buffer.from(String(a.data || ''), 'base64'); need(b.length, 'That file is empty'); need(b.length <= 5e6, 'That file is over 5 MB'); const type = TYPES.find(t => t[1](b))?.[0]; need(type, 'Use a PDF, JPG or PNG');
  const id = R.uid('d'), name = String(a.name || a.kind).replace(/[^\w .()-]/g, '_').slice(-100); await c.q('insert into docs values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)', [c.me.company, id, p.id, a.kind, name, type, b.length, new Date(c.nowE * 60000).toISOString(), c.me.email, c.vault.lock(b, about(c, 'docs', id))]);
  c.log.push({ table: 'docs', person: p.id, added: a.kind + ', ' + name }); return a.kind + ' added';
}
async function getDoc(c, id) { const d = (await c.q('select * from docs where id = $1', [id]))[0]; need(d, 'Not found', 404); if (d.person_id !== c.me.person) c.log.push({ table: 'docs', person: d.person_id, opened: d.kind + ', ' + d.name }); return { name: d.name, type: d.type, body: c.vault.open(d.locked, about(c, 'docs', d.id)) }; }

const listDocs = (c, id) => c.q('select id, person_id as person, kind, name, size, at from docs' + (id ? ' where person_id = $1' : '') + ' order by at desc', id ? [id] : []);
async function getRecord(c, id) {
  id = id || c.me.person; const p = find(c.db.people, id, 'That person'), self = p.id === c.me.person, all = c.me.role === 'owner' || self; need(all || runsPerson(c, p), 'You cannot see that', 403);
  return { id: p.id, name: p.name, contact: await getContact(c, p.id), ...(all ? { payroll: await getPay(c, p.id), docs: await listDocs(c, p.id) } : {}) };
}
async function listRecords(c) {
  need(c.me.role === 'owner', 'You cannot do that', 403); const pay = new Map((await c.q('select person_id, locked from payroll')).map(r => [r.person_id, openPay(c, r)])), docs = await listDocs(c);
  return { people: c.db.people.map(p => ({ id: p.id, name: p.name, missing: F.missing(pay.get(p.id)), docs: docs.filter(d => d.person === p.id).map(d => d.kind) })), ...(c.me.founding ? { keys: await c.q('select id, name, made, used from agent_keys order by made'), agents: (await c.q('select "on", sites from agent_access'))[0] || { on: false, sites: c.db.sites.map(s => s.id) } } : {}) };
}
/* The payroll report. Approved hours only, by the date the shift started. site: one site, or all. */
const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
async function payRun(c, from, to, site = 'all') {
  need(c.me.role === 'owner', 'You cannot do that', 403); from = F.date(from || ''); to = F.date(to || ''); need(from && to && from <= to, 'Pick a first and last day'); need(R.day(to) - R.day(from) < 100, 'Pick a pay period of 100 days or less'); need(site === 'all' || c.db.sites.some(s => s.id === site), 'That site has gone', 409);
  const { db } = c, within = s => s.date >= from && s.date <= to && (site === 'all' || s.site === site), punch = new Map(db.punches.map(p => [p.sid, p])), mins = new Map(), wait = new Map(), forgot = new Map(), shifts = [], up = (m, k, n = 1) => m.set(k, (m.get(k) || 0) + n);
  for (const s of db.shifts.filter(within)) {
    const p = punch.get(s.id); if (!p) { if (s.pid && s.live && R.span(s)[1] < c.now) up(forgot, s.pid); continue; } if (!p.ok) { up(wait, p.pid); continue; }
    up(mins, p.pid + '|' + s.site, R.worked(s, p)); shifts.push({ s, p });
  }
  const pay = new Map((await c.q('select person_id, locked from payroll')).map(r => [r.person_id, openPay(c, r)]));
  const people = db.people.filter(p => !p.network).map(p => {
    // Each site is rounded on its own, so these totals match what BrightPay adds up.
    const lines = db.sites.filter(x => mins.has(p.id + '|' + x.id)).map(x => { const hours = r2(mins.get(p.id + '|' + x.id) / 60); return { site: x.name, hours, gross: r2(hours * p.rate) }; }), d = pay.get(p.id) || {}, at = site === 'all' || p.sites.includes(site) || lines.length > 0;
    return { id: p.id, name: p.name, rate: p.rate, contract: p.contract, lines, hours: r2(lines.reduce((n, l) => n + l.hours, 0)), gross: r2(lines.reduce((n, l) => n + l.gross, 0)), at, d, works: d.works || '', starter: at && !!d.start && d.start >= from && d.start <= to, start: d.start, missing: F.missing(d),
      leave: at ? db.requests.filter(r => r.type === 'leave' && r.st === 'approved' && r.pid === p.id && r.from <= to && r.to >= from).map(r => ({ from: r.from, to: r.to, days: r.days, over: r.from < from || r.to > to })) : [] };
  });
  const names = m => [...m].map(([id, n]) => ({ id, name: R.person(db, id).name, n })), sites = db.sites.map(x => { const l = people.flatMap(p => p.lines).filter(y => y.site === x.name); return { name: x.name, hours: r2(l.reduce((n, y) => n + y.hours, 0)), gross: r2(l.reduce((n, y) => n + y.gross, 0)) }; }).filter(x => x.hours);
  return { from, to, site, people: people.filter(p => p.lines.length || p.leave.length || p.starter), everyone: people.filter(p => p.at), sites, waiting: names(wait), forgot: names(forgot), shifts: shifts.sort((a, b) => R.person(db, a.p.pid).name.localeCompare(R.person(db, b.p.pid).name) || a.p.in - b.p.in).map(({ s, p }) => ({ name: R.person(db, p.pid).name, date: s.date, site: db.sites.find(x => x.id === s.site).name, role: s.role, in: R.clock(p.in), out: R.clock(p.out), brk: s.brk || 0, hours: r2(R.worked(s, p) / 60) })) };
}
/* Files for BrightPay. The hours headings are word for word from its own template, downloads.thesaurussoftware.com/csv/HourlyPaymentsCSV.csv.
   The employee headings are the field names in its help pages. No byte mark at the start, so the first heading matches. */
const uk = d => d ? d.split('-').reverse().join('/') : '', bright = rows => csv(rows).slice(1), first = p => p.d.first || p.name.split(' ')[0], last = p => p.d.last || p.name.split(' ').slice(1).join(' ');
const FILES = {
  // The whole report, one row a person. No NI numbers or bank details.
  report(run) {
    const count = (l, id) => l.find(x => x.id === id)?.n || 0, shown = new Set(run.people.map(p => p.id)), rows = [...run.people, ...[...new Map([...run.waiting, ...run.forgot].map(x => [x.id, x])).values()].filter(x => !shown.has(x.id)).map(x => ({ ...x, lines: [], leave: [], missing: [], hours: 0, gross: 0 }))], sum = k => r2(rows.reduce((n, p) => n + p[k], 0)).toFixed(2);
    return csv([['Name', 'Works number', 'Period from', 'Period to', 'Site', 'Approved hours', 'Hourly pay', 'Pay before tax', 'Holiday days', 'Holiday dates', 'New starter from', 'Clock-ins not approved', 'Shifts with no clock-in', 'Payroll details missing'],
      ...rows.map(p => [p.name, p.works, uk(run.from), uk(run.to), p.lines.map(l => l.site + (p.lines.length > 1 ? ' ' + l.hours.toFixed(2) + 'h' : '')).join('; '), p.hours.toFixed(2), p.rate?.toFixed(2), p.gross.toFixed(2), p.leave.reduce((n, l) => n + l.days, 0), p.leave.map(l => uk(l.from) + ' to ' + uk(l.to)).join('; '), p.starter ? uk(p.start) : '', count(run.waiting, p.id), count(run.forgot, p.id), p.missing.join('; ')]),
      ['Total', '', '', '', '', sum('hours'), '', sum('gross')]]);
  },
  hours(run) {
    const l = run.people.filter(p => p.lines.length).map(p => ({ p, lines: p.lines.length > 5 ? [...p.lines.slice(0, 4), { site: 'Other sites', hours: r2(p.lines.slice(4).reduce((n, x) => n + x.hours, 0)) }] : p.lines })), n = Math.max(1, ...l.map(x => x.lines.length)), k = [...Array(n).keys()];
    return bright([['Employee first name', 'Employee surname', 'Employee NINO', 'Employee works number', ...k.flatMap(i => [`Payment ${i + 1} - Rate per hour (if different from standard rate)`, `Payment ${i + 1} - Description`, `Payment ${i + 1} - Number of normal hours`])], ...l.map(({ p, lines }) => [first(p), last(p), p.d.ni, p.works, ...k.flatMap(i => lines[i] ? [p.rate.toFixed(2), lines[i].site, lines[i].hours.toFixed(2)] : ['', '', ''])])]);
  },
  employees(run, contacts, all) {
    const yes = v => v ? 'Yes' : 'No';
    return bright([['Name', 'Surname', 'Works Number', 'National Insurance Number', 'Gender', 'Date of Birth', 'Address Line 1', 'Postcode', 'Email Address', 'Phone Number', 'Tax Code', 'Week/Month 1 Basis', 'Student Loan Plan', 'Postgraduate Loan', 'Start Date', 'Starter Declaration', 'Taxable Pay in Previous Employment', 'Tax in Previous Employment', 'Contracted Hours Per Week', 'Hourly Pay Rate', 'Payment Bank Sort Code', 'Payment Bank Account Name', 'Payment Bank Account Number'],
      ...run.everyone.filter(p => all || p.starter).map(p => { const d = p.d, k = contacts.get(p.id) || {}; return [first(p), last(p), p.works, d.ni, d.gender, uk(d.dob), d.address, d.postcode, k.email, (k.phone || '').replace(/^\+44\s*(\(0\))?\s*/, '0'), d.tax, d.basis ? yes(d.basis !== 'Cumulative') : '', d.loan === 'None' ? '' : d.loan, d.pgLoan, uk(d.start), d.starter, d.oldPay?.toFixed(2), d.oldTax?.toFixed(2), p.contract, p.rate.toFixed(2), d.sort?.replace(/(..)(..)(..)/, '$1-$2-$3'), d.bankName, d.account]; })]);
  },
  shifts: run => csv([['Name', 'Date', 'Site', 'Role', 'In', 'Out', 'Unpaid break (min)', 'Paid hours'], ...run.shifts.map(s => [s.name, uk(s.date), s.site, s.role, s.in, s.out, s.brk, s.hours.toFixed(2)])])
};
async function payFile(c, kind, from, to, site) {
  const run = await payRun(c, from, to, site), all = kind === 'everyone', span = `${run.from} to ${run.to}`; need(['report', 'hours', 'starters', 'everyone', 'shifts'].includes(kind), 'Not found', 404);
  const body = kind === 'report' ? FILES.report(run) : kind === 'hours' ? FILES.hours(run) : kind === 'shifts' ? FILES.shifts(run) : FILES.employees(run, new Map((await c.q('select person_id, data from contacts')).map(r => [r.person_id, r.data])), all);
  c.log.push({ table: 'payroll', file: kind, from: run.from, to: run.to }); return { name: { report: `payroll-report ${span}`, hours: `brightpay-hours ${span}`, starters: `brightpay-new-starters ${span}`, everyone: 'brightpay-all-employees', shifts: `shift-detail ${span}` }[kind] + '.csv', body };
}
// What the screen gets: no NI numbers, bank details or addresses.
const payView = ({ everyone, shifts, people, ...run }) => ({ ...run, everyone: everyone.length, shifts: shifts.length, people: people.map(({ d, at, ...p }) => p) });
module.exports = { vault, sha, pickAction, addDoc, getDoc, getRecord, listRecords, payRun, payView, payFile, templates };
