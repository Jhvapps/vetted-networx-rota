/* Lets an AI agent read, add and remove sales and draft shifts, at the sites the owner has switched on. Model Context Protocol over HTTP, one reply per message. */
const R = require('../logic.js');
const KNOWN = ['2025-11-25', '2025-06-18', '2025-03-26'], day = { type: 'string', description: 'A date like 2027-01-31' }, clock = { type: 'string', description: 'A time like 17:30' }, site = { type: 'string', description: 'Site name or id from list_sites' };
const shape = (properties, required = []) => ({ type: 'object', properties, required }), reads = { readOnlyHint: true };
const TOOLS = [
  { name: 'list_sites', description: 'The sites you can work on, with the wage target for each as a % of sales, and the roles a shift can have.', inputSchema: shape({}), annotations: reads },
  { name: 'read_sales', description: 'Forecast and actual sales in pounds, by site and day.', inputSchema: shape({ from: day, to: day }, ['from', 'to']), annotations: reads },
  { name: 'save_sales', description: 'Add or change forecast or actual sales in pounds. A figure you leave out is not changed. If one row is wrong, nothing is saved.', inputSchema: shape({ rows: { type: 'array', maxItems: 2000, items: shape({ site, date: day, forecast: { type: ['number', 'null'] }, actual: { type: ['number', 'null'] } }, ['site', 'date']) } }, ['rows']), annotations: { idempotentHint: true, destructiveHint: true } },
  { name: 'remove_sales', description: 'Remove sales figures for one site between two dates, both included. There is no undo, so check with the person first.', inputSchema: shape({ site, from: day, to: day, which: { type: 'string', enum: ['forecast', 'actual', 'both'] } }, ['site', 'from', 'to', 'which']), annotations: { idempotentHint: true, destructiveHint: true } },
  { name: 'list_staff', description: 'Staff at your sites: name, roles, which of your sites they work at, contract hours. No pay or personal details.', inputSchema: shape({}), annotations: reads },
  { name: 'read_rota', description: 'Shifts by date. Each has an id and a rev, needed to change it. published means staff can see it, and you cannot change or remove it.', inputSchema: shape({ from: day, to: day }, ['from', 'to']), annotations: reads },
  { name: 'save_shifts', description: 'Add shifts as drafts, or change drafts. Leave id out to add. To change one, send its id and rev and only what changes. staff is an id from list_staff, or null to leave the shift open. Staff see nothing until a manager publishes. If one is wrong, nothing is saved.', inputSchema: shape({ shifts: { type: 'array', maxItems: 100, items: shape({ id: { type: 'string' }, rev: { type: 'integer' }, site, role: { type: 'string' }, date: day, start: clock, end: { type: 'string', description: 'A time like 23:00. Earlier than the start means the next day.' }, break_minutes: { type: 'integer' }, staff: { type: ['string', 'null'] }, note: { type: 'string' } }) } }, ['shifts']), annotations: { destructiveHint: true } },
  { name: 'remove_shifts', description: 'Remove draft shifts by id. There is no undo, so check with the person first. Published shifts are refused.', inputSchema: shape({ ids: { type: 'array', maxItems: 100, items: { type: 'string' } } }, ['ids']), annotations: { destructiveHint: true } }
];
const CHANGES = { save_sales: 'saveSales', remove_sales: 'removeSales', save_shifts: 'saveShifts', remove_shifts: 'removeShifts' };
const range = a => { const at = /^\d{4}-\d\d-\d\d$/; if (!at.test(a.from) || !at.test(a.to)) throw Object.assign(new Error('Dates must look like 2027-01-31'), { status: 400 }); return d => d >= a.from && d <= a.to; };
/* Each one sees only the sites that are switched on. */
const READS = {
  list_sites: (db, me) => ({ sites: db.sites.filter(s => me.sites.includes(s.id)).map(s => ({ id: s.id, name: s.name, wage_target_percent: db.target[s.id] })), roles: db.roles }),
  read_sales(db, me, a) { const ok = range(a); return [...new Set([...Object.keys(db.sales), ...Object.keys(db.actual)])].map(k => ({ k, id: k.split('|')[0], date: k.split('|')[1] })).filter(x => me.sites.includes(x.id) && ok(x.date)).map(({ k, id, date }) => ({ site: db.sites.find(s => s.id === id).name, date, forecast: db.sales[k] ?? null, actual: db.actual[k] ?? null })).sort((x, y) => (x.date + x.site).localeCompare(y.date + y.site)); },
  list_staff: (db, me) => db.people.filter(p => p.sites.some(s => me.sites.includes(s))).map(p => ({ id: p.id, name: p.name, roles: p.roles, sites: p.sites.filter(s => me.sites.includes(s)), contract_hours: p.contract })),
  read_rota(db, me, a) { const ok = range(a); return db.shifts.filter(s => me.sites.includes(s.site) && ok(s.date)).map(s => ({ id: s.id, rev: s.rev, site: s.site, role: s.role, date: s.date, start: s.start, end: s.end, break_minutes: s.brk, staff: s.pid, staff_name: s.pid ? R.person(db, s.pid).name : null, note: s.note, published: s.live })); }
};
/* read(fn) runs fn(db, me). change(action, args) makes a change and returns a message. */
async function answer(m, { read, change }) {
  const ok = result => ({ jsonrpc: '2.0', id: m.id, result }), no = (code, message) => ({ jsonrpc: '2.0', id: m?.id ?? null, error: { code, message } });
  if (Array.isArray(m) || m?.jsonrpc !== '2.0' || typeof m.method !== 'string') return no(-32600, 'Not a valid message');
  if (m.id === undefined) return null;
  if (m.method === 'initialize') return ok({ protocolVersion: KNOWN.includes(m.params?.protocolVersion) ? m.params.protocolVersion : KNOWN[0], capabilities: { tools: {} }, serverInfo: { name: 'vetted-networx-rota', version: '1.1.0' } });
  if (m.method === 'ping') return ok({}); if (m.method === 'tools/list') return ok({ tools: TOOLS }); if (m.method !== 'tools/call') return no(-32601, 'Not supported');
  const name = m.params?.name, a = m.params?.arguments || {}, say = v => ok({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v) }] });
  try {
    if (Object.hasOwn(READS, name)) return say(await read((db, me) => READS[name](db, me, a)));
    if (Object.hasOwn(CHANGES, name)) return say(await change(CHANGES[name], a)); return no(-32602, 'There is no tool with that name');
  } catch (e) { if (!e.status) throw e; return ok({ isError: true, content: [{ type: 'text', text: e.message }] }); }
}
module.exports = { answer };
