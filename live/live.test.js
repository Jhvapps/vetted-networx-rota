/* Tests go through the front door: real sign-in, real database, the same addresses a phone uses. */
const test = require('node:test'), assert = require('node:assert/strict'), store = require('./store.js'), { server } = require('./server.js'), { fill } = require('./sample.js');
const SECRET = 'x'.repeat(40), MON = '2027-01-11', NEXT = '2027-01-18';
let data, app, base, box, clock;

test.beforeEach(async () => {
  clock = Date.parse('2027-01-13T10:00:00Z'); box = []; data = await store.open(); await fill(data, clock); await fill(data, clock, 'other', 'Other Group');
  app = server({ data, secret: SECRET, vaultKey: 'ab'.repeat(32), secure: false, clock: () => clock, mail: m => { box.push(m); } }); await new Promise(r => app.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + app.address().port;
});
test.afterEach(async () => { app.closeAllConnections(); await new Promise(r => app.close(r)); await data.close(); });

const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const lastCode = email => box.filter(m => m.to === email && /sign-in code/.test(m.subject)).at(-1)?.text.slice(0, 6);
async function signIn(name) {
  const email = name + '@example.com'; await post('/api/code', { email }); await new Promise(r => setTimeout(r, 5));
  const r = await post('/api/login', { email, code: lastCode(email) }); assert.equal(r.status, 200); const cookie = r.headers.get('set-cookie').split(';')[0];
  const get = async p => { const x = await fetch(base + p, { headers: { cookie } }); return { status: x.status, body: await x.json() }; };
  return { get, cookie, state: async () => (await get('/api/state')).body, do: async (action, args = {}) => { const x = await post('/api/do', { action, args }, { cookie }); return { status: x.status, ...(await x.json()) }; }, out: () => post('/api/logout', {}, { cookie }) };
}
const mk = (o = {}) => ({ site: 'quay', role: 'Kitchen', date: '2027-01-20', start: '09:00', end: '15:00', brk: 30, pid: null, note: '', ...o });
async function addShift(who, o) { const had = new Set((await who.state()).shifts.map(s => s.id)), r = await who.do('saveShift', { fresh: true, shift: mk(o) }); assert.equal(r.status, 200, r.error); return (await who.state()).shifts.find(s => !had.has(s.id)); }

test('nobody gets in without a code that was emailed to them', async () => {
  assert.equal((await fetch(base + '/api/state')).status, 401); assert.equal((await post('/api/do', { action: 'publish' })).status, 401);
  await post('/api/code', { email: 'amy@nowhere.com' }); assert.equal(box.length, 0);
  await post('/api/code', { email: 'ben@example.com' }); const good = lastCode('ben@example.com'), bad = good === '111111' ? '222222' : '111111';
  assert.equal((await post('/api/login', { email: 'ben@example.com', code: bad })).status, 401); assert.equal((await post('/api/login', { email: 'cara@example.com', code: good })).status, 401);
  assert.equal((await post('/api/login', { email: 'ben@example.com', code: good })).status, 200); assert.equal((await post('/api/login', { email: 'ben@example.com', code: good })).status, 401, 'a code works once');
});
test('codes run out after 10 minutes, five wrong tries or five requests an hour', async () => {
  const email = 'ben@example.com'; await post('/api/code', { email }); clock += 11 * 60000; assert.equal((await post('/api/login', { email, code: lastCode(email) })).status, 401);
  await post('/api/code', { email }); const good = lastCode(email), bad = good === '111111' ? '222222' : '111111'; for (let i = 0; i < 5; i++) await post('/api/login', { email, code: bad }); assert.equal((await post('/api/login', { email, code: good })).status, 401);
  for (let i = 0; i < 6; i++) await post('/api/code', { email }); assert.equal(box.length, 5);
});
test('signing out, or losing your login, ends your access at once', async () => {
  const ben = await signIn('ben'), own = await signIn('owner'); await ben.out(); assert.equal((await ben.get('/api/state')).status, 401);
  const cara = await signIn('cara'); assert.equal((await own.do('delLogin', { email: 'cara@example.com' })).status, 200); assert.equal((await cara.get('/api/state')).status, 401);
  assert.equal((await own.do('delLogin', { email: 'owner@example.com' })).status, 409, 'the last owner stays');
});
test('staff see their own pay and shifts, and nobody else’s', async () => {
  const s = await (await signIn('ben')).state(), all = JSON.stringify(s);
  assert.deepEqual(s.people.filter(p => 'rate' in p).map(p => [p.id, p.rate]), [['ben', 15.5]]); assert.ok(s.shifts.length && s.shifts.every(x => x.pid === 'ben' || x.pid === null)); assert.deepEqual(s.sites.map(x => x.id), ['quay']);
  assert.deepEqual([s.sales, s.actual, s.groups, s.members], [{}, {}, [], undefined]); assert.ok(!all.includes('13.2') && !all.includes('Family weekend'));
});
test('staff cannot do a manager’s or an owner’s job', async () => {
  const ben = await signIn('ben'), s = (await ben.state()).shifts[0];
  for (const [a, v] of [['saveShift', { fresh: true, shift: mk() }], ['delShift', { id: s.id }], ['publish', { week: MON, site: 'all' }], ['answer', { id: 'r1', yes: true }], ['okAll', { week: MON, site: 'all' }], ['savePerson', { id: 'ben', name: 'Ben', roles: ['Kitchen'], sites: ['quay'], rate: 99, contract: 40, allow: 28 }], ['saveLogin', { email: 'ben@example.com', role: 'owner' }], ['constructor', {}], ['__proto__', {}]]) assert.equal((await ben.do(a, v)).status, 403, a);
  assert.equal((await ben.get('/api/history')).status, 403);
});
test('a manager only runs their own site, but can see where their people work elsewhere', async () => {
  const m = await signIn('manager'), own = await signIn('owner'), s = await m.state();
  assert.deepEqual(s.sites.map(x => x.id), ['quay']); assert.ok(s.shifts.filter(x => x.site !== 'quay').every(x => x.pid === 'gita')); assert.ok(!s.people.some(p => p.id === 'hal')); assert.ok(Object.keys(s.sales).every(k => k.startsWith('quay|')));
  assert.equal((await m.do('saveShift', { fresh: true, shift: mk({ site: 'market', role: 'Bar' }) })).status, 403);
  const bar = (await own.state()).shifts.find(x => x.site === 'market' && x.date > '2027-01-13'); for (const [a, v] of [['delShift', { id: bar.id }], ['sales', { site: 'market', date: MON, k: 'sales', value: 1 }], ['target', { site: 'market', value: 1 }], ['post', { site: 'all', text: 'Hi' }], ['saveSite', { name: 'Mine' }]]) assert.equal((await m.do(a, v)).status, 403, a);
  assert.equal((await m.do('savePerson', { id: 'amy', name: 'Amy Cole', roles: ['Bar'], sites: ['quay'], rate: 50, contract: 32, allow: 22 })).status, 403, 'not their own pay');
});
test('one company can never see or touch another’s', async () => {
  const a = await signIn('owner'), b = await signIn('other.owner'), theirs = (await b.state()).shifts.find(s => s.pid); assert.ok(!(await a.state()).shifts.some(s => s.id === theirs.id)); assert.equal((await a.do('delShift', { id: theirs.id })).status, 409);
  // The database refuses too, even if the app were to ask for everything.
  const asRole = (role, person, sql) => data.tx(async q => { await store.become(q, { company: 'demo', role, person, sites: ['quay'] }); return q(sql); });
  assert.deepEqual(await asRole('owner', '', 'select distinct company_id from shifts'), [{ company_id: 'demo' }]); await assert.rejects(asRole('owner', '', "update shifts set company_id = 'other'")); await assert.rejects(asRole('owner', '', 'select * from sessions'));
  assert.deepEqual(await asRole('staff', 'ben', 'select person_id from pay'), [{ person_id: 'ben' }]); await asRole('staff', 'ben', 'update pay set rate = 99'); assert.equal((await a.state()).people.find(p => p.id === 'ben').rate, 15.5);
  assert.deepEqual((await asRole('manager', 'amy', 'select person_id from pay order by 1')).map(r => r.person_id), ['amy', 'ben', 'cara', 'dev', 'gita']); await assert.rejects(asRole('manager', 'amy', "insert into members values ('demo', 'x@x.com', 'owner', '{}', null)"));
});
test('drafts stay hidden until published, then staff are told', async () => {
  const m = await signIn('manager'), ben = await signIn('ben'), s = await addShift(m, { pid: 'ben' }); assert.ok(!(await ben.state()).shifts.some(x => x.id === s.id)); box.length = 0;
  await m.do('publish', { week: NEXT, site: 'quay' }); assert.ok((await ben.state()).shifts.some(x => x.id === s.id)); assert.deepEqual(box.map(x => [x.to, x.subject]), [['ben@example.com', 'Your rota is ready']]);
});
test('an open shift goes to the site’s own staff only, and the manager has the last word', async () => {
  const m = await signIn('manager'), own = await signIn('owner'), ben = await signIn('ben'), finn = await signIn('finn'), s = await addShift(m); box.length = 0;
  await m.do('offer', { id: s.id }); assert.deepEqual(box.map(x => x.to).sort(), ['ben@example.com', 'dev@example.com', 'gita@example.com']); assert.ok(!(await finn.state()).shifts.some(x => x.id === s.id)); assert.equal((await finn.do('claim', { id: s.id })).status, 409);
  assert.equal((await own.do('saveShift', { shift: { ...(await own.state()).shifts.find(x => x.id === s.id), pid: 'finn' } })).status, 400, 'not even the owner can put another site’s staff on it');
  assert.equal((await ben.do('claim', { id: s.id })).status, 200); assert.equal((await ben.do('claim', { id: s.id })).status, 409); let st = await m.state(); assert.equal(st.shifts.find(x => x.id === s.id).pid, null);
  await m.do('answer', { id: st.requests.find(r => r.sid === s.id).id, yes: true }); assert.equal((await ben.state()).shifts.find(x => x.id === s.id).pid, 'ben');
});
test('two managers editing the same shift: the second is told, nothing is lost', async () => {
  const m = await signIn('manager'), own = await signIn('owner'), s = await addShift(m); assert.equal((await own.do('saveShift', { shift: { ...s, start: '10:00' } })).status, 200);
  const r = await m.do('saveShift', { shift: { ...s, start: '08:00' } }); assert.equal(r.status, 409); assert.match(r.error, /Someone else changed/); assert.equal((await m.state()).shifts.find(x => x.id === s.id).start, '10:00');
});
test('two people cannot both win the same shift', async () => {
  const m = await signIn('manager'), ben = await signIn('ben'), dev = await signIn('dev'), s = await addShift(m, { date: '2027-01-21' }); await m.do('offer', { id: s.id }); await ben.do('claim', { id: s.id }); await dev.do('claim', { id: s.id });
  const ids = (await m.state()).requests.filter(r => r.sid === s.id).map(r => r.id); assert.equal(ids.length, 2); const got = await Promise.all(ids.map(id => m.do('answer', { id, yes: true }))); assert.deepEqual(got.map(g => g.status).sort(), [200, 409]);
});
test('the server refuses double bookings, leave, missing skills and made-up input', async () => {
  const m = await signIn('manager'), s = await addShift(m, { pid: 'ben' }); assert.ok(s);
  for (const [o, why] of [[{ pid: 'ben', start: '14:00', end: '18:00' }, /Already working/], [{ pid: 'amy' }, /Not trained/], [{ pid: 'cara', role: 'Front of house', date: '2027-01-13' }, /leave/], [{ pid: 'nobody' }, /gone/], [{ date: '2027-02-30' }, /date/], [{ start: '9am' }, /time/], [{ brk: 400 }, /Break/], [{ role: 'Boss' }, /role/]]) { const r = await m.do('saveShift', { fresh: true, shift: mk(o) }); assert.ok(r.status >= 400 && r.status < 500, JSON.stringify(o)); assert.match(r.error, why); }
});
test('passing a shift on needs the other person, then the manager', async () => {
  const m = await signIn('manager'), ben = await signIn('ben'), dev = await signIn('dev'), s = await addShift(m, { pid: 'ben', date: '2027-01-21' }); await m.do('publish', { week: NEXT, site: 'quay' });
  assert.deepEqual((await ben.get('/api/takers?id=' + s.id)).body, [{ id: 'dev', name: 'Dev Anand' }, { id: 'gita', name: 'Gita Rao' }]); assert.equal((await dev.get('/api/takers?id=' + s.id)).status, 403); assert.equal((await ben.do('handover', { id: s.id, to: 'finn' })).status, 409); assert.equal((await ben.do('handover', { id: s.id, to: 'dev' })).status, 200);
  const r = (await dev.state()).requests.find(x => x.sid === s.id); assert.equal((await ben.do('reply', { id: r.id, yes: true })).status, 403); assert.equal((await m.do('answer', { id: r.id, yes: true })).status, 409); await dev.do('reply', { id: r.id, yes: true }); assert.equal((await m.do('answer', { id: r.id, yes: true })).status, 200); assert.ok((await dev.state()).shifts.some(x => x.id === s.id && x.pid === 'dev'));
});
test('clocking in: only your shift, only near its time, and hours need a manager', async () => {
  const m = await signIn('manager'), ben = await signIn('ben'), dev = await signIn('dev'), s = await addShift(m, { pid: 'dev', role: 'Kitchen', date: '2027-01-14', start: '09:00', end: '15:00' }); await m.do('publish', { week: MON, site: 'quay' });
  assert.equal((await dev.do('clockIn', { id: s.id })).status, 409); clock = Date.parse('2027-01-14T08:55:00Z'); assert.equal((await ben.do('clockIn', { id: s.id })).status, 403); assert.equal((await dev.do('clockIn', { id: s.id })).status, 200); assert.equal((await dev.do('clockIn', { id: s.id })).status, 409); assert.equal((await m.do('delShift', { id: s.id })).status, 409);
  clock = Date.parse('2027-01-14T15:05:00Z'); const p = (await dev.state()).punches.find(x => x.sid === s.id); assert.equal((await ben.do('clockOut', { id: p.id })).status, 403); await dev.do('clockOut', { id: p.id }); assert.equal((await dev.do('okPunch', { id: p.id, ok: true })).status, 403); assert.equal((await m.do('okPunch', { id: p.id, ok: true })).status, 200); assert.equal((await m.do('savePunch', { id: p.id, k: 'out', time: '18:00' })).status, 409);
});
test('a manager cannot sign off their own hours', async () => { const m = await signIn('manager'), own = await signIn('owner'), p = (await m.state()).punches.find(x => x.pid === 'amy' && x.out != null && !x.ok); assert.equal((await m.do('okPunch', { id: p.id, ok: true })).status, 403); await m.do('okAll', { week: MON, site: 'quay' }); assert.equal((await m.state()).punches.find(x => x.id === p.id).ok, false); assert.equal((await own.do('okPunch', { id: p.id, ok: true })).status, 200); });
test('the nights the clocks change are paid for the hours really worked', async () => {
  const R = require('../logic.js'), own = await signIn('owner'), hal = async (date, from, to) => { clock = Date.parse('2027-03-20T12:00:00Z'); const o = await signIn('owner'), s = await addShift(o, { site: 'market', role: 'Bar', pid: 'hal', date, start: '22:00', end: '04:00', brk: 0 }); await o.do('publish', { week: R.monday(date), site: 'market' }); clock = Date.parse(from); const h = await signIn('hal'); assert.equal((await h.do('clockIn', { id: s.id })).status, 200); clock = Date.parse(to); await h.do('clockOut', { id: (await h.state()).punches.find(p => p.sid === s.id).id }); const st = await h.state(), p = st.punches.find(x => x.sid === s.id); return [R.clock(p.in), R.clock(p.out), R.worked(s, p) / 60]; };
  assert.ok(own); assert.deepEqual(await hal('2027-03-27', '2027-03-27T22:00:00Z', '2027-03-28T03:00:00Z'), ['22:00', '04:00', 5]); assert.deepEqual(await hal('2027-10-30', '2027-10-30T21:00:00Z', '2027-10-31T04:00:00Z'), ['22:00', '04:00', 7]);
});
test('every change is recorded with who made it, for the owner', async () => { const m = await signIn('manager'), own = await signIn('owner'); await m.do('target', { site: 'quay', value: 30 }); const h = (await own.get('/api/history')).body[0]; assert.deepEqual([h.email, h.action, h.detail[0].before.target, h.detail[0].after.target], ['manager@example.com', 'target', 24, 30]); });
test('a change sent from another website is refused', async () => { const m = await signIn('manager'); assert.equal((await post('/api/do', { action: 'publish', args: { week: MON, site: 'all' } }, { cookie: m.cookie, origin: 'https://evil.example' })).status, 403); assert.equal((await fetch(base + '/api/do', { method: 'POST', headers: { cookie: m.cookie, 'content-type': 'text/plain' }, body: '{}' })).status, 403); assert.equal((await fetch(base + '/../server.js')).status, 404); });
test('copying and filling a week keeps to each site’s own staff', async () => { const own = await signIn('owner'); assert.equal((await own.do('copyWeek', { week: NEXT, site: 'all' })).status, 200); await own.do('autofill', { week: NEXT, site: 'all' }); const s = await own.state(), l = s.shifts.filter(x => x.date >= NEXT && x.pid); assert.ok(l.length > 30); assert.ok(l.every(x => s.people.find(p => p.id === x.pid).sites.includes(x.site))); });
test('a manager’s own request goes to the owner, who answers it', async () => { const m = await signIn('manager'), own = await signIn('owner'); box.length = 0; await m.do('leave', { from: '2027-02-01', to: '2027-02-02', days: 2 }); assert.deepEqual(box.map(x => x.to), ['owner@example.com']); const r = (await m.state()).requests.find(x => x.pid === 'amy' && x.type === 'leave'); assert.equal((await m.do('answer', { id: r.id, yes: true })).status, 403); assert.equal((await own.do('answer', { id: r.id, yes: true })).status, 200); });
test('one-tap test sign-in does not exist outside the test version', async () => { assert.equal((await post('/api/test-login', { email: 'owner@example.com' })).status, 404); assert.equal((await fetch(base + '/test-mail')).status, 404); assert.equal((await (await fetch(base + '/api/state')).json()).test, undefined); });
