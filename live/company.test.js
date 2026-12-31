/* The wall between companies. Both sample companies use the same people and site ids on purpose, so a mix-up would show. */
const test = require('node:test'), assert = require('node:assert/strict'), store = require('./store.js'), { server } = require('./server.js'), { fill } = require('./sample.js');
let data, app, base, box, clock;
test.beforeEach(async () => { clock = Date.parse('2027-01-13T10:00:00Z'); box = []; data = await store.open(); await fill(data, clock); await fill(data, clock, 'other', 'Other Group'); app = server({ data, secret: 'x'.repeat(40), vaultKey: 'ab'.repeat(32), secure: false, clock: () => clock, mail: m => { box.push(m); } }); await new Promise(r => app.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + app.address().port; });
test.afterEach(async () => { app.closeAllConnections(); await new Promise(r => app.close(r)); await data.close(); });
const post = (p, body, headers = {}) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const codeFor = async email => { await post('/api/code', { email }); await new Promise(r => setTimeout(r, 5)); return box.filter(m => m.to === email && /sign-in code/.test(m.subject)).at(-1).text.slice(0, 6); };
const session = cookie => { const get = async p => { const x = await fetch(base + p, { headers: { cookie } }); return { status: x.status, text: await x.text() }; }; return { get, json: async p => JSON.parse((await get(p)).text), do: async (action, args = {}) => { const x = await post('/api/do', { action, args }, { cookie }); return { status: x.status, ...(await x.json()) }; }, doc: b => post('/api/doc', b, { cookie }) }; };
const signIn = async name => { const email = name + '@example.com', r = await post('/api/login', { email, code: await codeFor(email) }); return session(r.headers.get('set-cookie').split(';')[0]); };
const PAY = ni => ({ first: 'Ben', last: 'Okafor', ni }), PDF = Buffer.from('%PDF-1.4 made up').toString('base64');
const tables = () => data.tx(q => q("select c.relname as t, c.relrowsecurity as walled, exists (select 1 from information_schema.role_table_grants g where g.table_name = c.relname and g.grantee = 'rota_app') as open, coalesce((select array_agg(p.policyname::text) from pg_policies p where p.tablename = c.relname and p.permissive = 'PERMISSIVE'), '{}') as rules from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'"));
// Every row the other company holds, in every table.
const held = async co => { const o = {}; for (const { t } of await tables()) if (!['companies', 'login_codes', 'sessions'].includes(t)) o[t] = await data.tx(q => q(`select to_jsonb(x) as r from ${t} x where company_id = $1 order by to_jsonb(x)::text`, [co])); return o; };
async function both() {
  const a = await signIn('owner'), b = await signIn('other.owner');
  for (const [w, ni] of [[a, 'AB123456C'], [b, 'CE654321D']]) { await w.do('saveRecord', { id: 'ben', contact: { phone: '07700 90012' + (w === a ? 1 : 2) }, payroll: PAY(ni) }); assert.equal((await w.doc({ person: 'ben', kind: 'P60', name: 'a.pdf', data: PDF })).status, 200); }
  await b.do('saveSales', { rows: [{ site: 'quay', date: '2027-01-20', forecast: 98765 }] }); return { a, b };
}

test('every table the app can reach is walled off by company, including any added later', async () => {
  const l = await tables(); assert.ok(l.length > 15); for (const { t, walled, open, rules } of l) if (open) { assert.ok(walled, t + ' has no wall'); assert.deepEqual(rules, ['company'], t); }
  assert.deepEqual(l.filter(x => !x.open).map(x => x.t).sort(), ['companies', 'login_codes', 'sessions']);
});
test('the database gives each kind of login none of another company’s rows, and takes none', async () => {
  await both(); const theirs = await held('other'); for (const t of ['shifts', 'people', 'pay', 'payroll', 'docs', 'contacts', 'sales', 'members', 'changes']) assert.ok(theirs[t].length, t + ' has something to steal');
  for (const { t, open } of await tables()) if (open) for (const [role, person] of [['owner', null], ['manager', 'amy'], ['staff', 'ben'], ['agent', null]]) {
    const as = sql => data.tx(async q => { await store.become(q, { company: 'demo', role, person, sites: ['quay'] }); return q(sql); });
    assert.equal((await as(`select count(*)::int as n from ${t} where company_id <> 'demo'`))[0].n, 0, `${role} reads ${t}`);
    for (const sql of [`update ${t} set company_id = company_id where company_id = 'other'`, `delete from ${t} where company_id = 'other'`]) await as(sql).catch(e => assert.match(e.message, /permission denied/));
  }
  assert.deepEqual(await held('other'), theirs, 'nothing of theirs changed');
});
test('through the app, one company’s work never shows in or changes the other', async () => {
  const { a, b } = await both(), theirs = await held('other'), bs = await b.json('/api/state'), doc = (await b.json('/api/record?id=ben')).docs[0].id;
  assert.equal((await a.get('/api/doc?id=' + doc)).status, 404); for (const [act, id] of [['delShift', bs.shifts[0].id], ['answer', bs.requests[0].id], ['delDoc', doc]]) assert.equal((await a.do(act, { id, yes: true })).status, 409, act); assert.equal((await a.do('delLogin', { email: 'other.owner@example.com' })).status, 409);
  await a.do('savePerson', { id: 'ben', name: 'Ben Changed', roles: ['Kitchen'], sites: ['quay'], rate: 20, contract: 10, allow: 5 }); await a.do('saveSales', { rows: [{ site: 'quay', date: '2027-01-20', forecast: 1 }] }); await a.do('saveRecord', { id: 'ben', payroll: { ni: 'AB999999C' } }); await a.do('publish', { site: 'all', week: '2027-01-11' });
  assert.deepEqual(await held('other'), theirs, 'the same ids in the other company are untouched');
  const seen = (await Promise.all(['/api/state', '/api/records', '/api/record?id=ben', '/api/history', '/api/payroll?from=2027-01-01&to=2027-01-31', ...['report', 'hours', 'everyone', 'shifts'].map(k => `/api/payroll.csv?kind=${k}&from=2027-01-01&to=2027-01-31`)].map(async p => { const r = await a.get(p); assert.equal(r.status, 200, p); return r.text; }))).join('\n');
  for (const x of ['CE654321D', '900122', '98765', 'other.', 'Other Group']) assert.ok(!seen.includes(x), x);
});
test('someone who works for two companies picks one, and is only ever inside that one', async () => {
  const { a, b } = await both(), email = 'both@example.com'; await a.do('saveLogin', { email, role: 'manager', sites: ['quay'], fresh: true }); await b.do('saveLogin', { email, role: 'owner', fresh: true }); assert.match(box.filter(m => m.to === email).at(-1).text, /Other Group/, 'the invite says which company');
  const wrong = await post('/api/login', { email, code: '000000x' }); assert.equal(wrong.status, 401); assert.ok(!(await wrong.text()).includes('Group'), 'companies are not named until the code is right');
  const code = await codeFor(email), r = await post('/api/login', { email, code }); assert.equal(r.headers.get('set-cookie'), null, 'not signed in yet'); assert.deepEqual((await r.json()).choose, [{ id: 'other', name: 'Other Group' }, { id: 'demo', name: 'Sample Group' }]);
  assert.equal((await post('/api/login', { email, code, company: 'nowhere' })).status, 401); const x = await post('/api/login', { email, code, company: 'demo' }), me = (await session(x.headers.get('set-cookie').split(';')[0]).json('/api/state')).me; assert.deepEqual([me.company, me.role], ['Sample Group', 'manager'], 'not the owner they are elsewhere');
  assert.equal((await post('/api/login', { email, code, company: 'other' })).status, 401, 'the code works once');
  const only = await post('/api/login', { email: 'ben@example.com', code: await codeFor('ben@example.com'), company: 'other' }); assert.equal(only.status, 401, 'you cannot pick a company you are not in');
});
