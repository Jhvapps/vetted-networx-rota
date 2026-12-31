const test = require('node:test'), a = require('node:assert/strict'), R = require('./logic.js');
const P = (id, x) => ({ id, name: id, roles: ['Bar'], sites: ['A'], rate: 13, off: [], kept: 9, booked: 10, ...x });
const S = (id, date, start, end, x) => ({ id, site: 'A', role: 'Bar', date, start, end, brk: 0, pid: null, live: true, offer: 0, ...x });
const DB = (shifts = [], people = [P('p1'), P('p2'), P('p3', { sites: ['B'] }), P('n1', { sites: [], network: true })]) => ({ people, shifts, requests: [], punches: [] });
const msgs = (db, s, p) => R.checks(db, s, p).map(c => c.m).join('|');

test('dates and weeks', () => { a.equal(R.monday('2027-01-03'), '2026-12-28'); a.equal(R.monday('2026-12-28'), '2026-12-28'); a.equal(R.add('2026-12-31', 1), '2027-01-01'); a.equal(R.add('2027-03-28', 1), '2027-03-29'); });
test('paid hours, breaks, past midnight and cost', () => {
  a.equal(R.paidMins(S('x', '2026-12-30', '09:00', '17:00', { brk: 30 })), 450);
  a.equal(R.paidMins(S('x', '2026-12-31', '18:00', '02:00')), 480);
  a.equal(R.cost(DB(), S('x', '2026-12-30', '09:00', '17:00', { brk: 30, pid: 'p1' })), 97.5);
});
test('overlap stops, including across midnight', () => {
  const db = DB([S('a', '2026-12-30', '20:00', '02:00', { pid: 'p1' })]);
  a.match(msgs(db, S('b', '2026-12-31', '01:00', '05:00'), 'p1'), /Already working/);
  a.doesNotMatch(msgs(db, S('b', '2026-12-31', '02:00', '05:00'), 'p1'), /Already working/);
});
test('11 hour rest and 48 hour week warn but do not stop', () => {
  const db = DB([S('a', '2026-12-30', '14:00', '23:00', { pid: 'p1' })]);
  const c = R.checks(db, S('b', '2026-12-31', '09:00', '12:00'), 'p1'); a.equal(c.length, 1); a.equal(c[0].stop, false);
  a.equal(R.checks(db, S('b', '2026-12-31', '10:00', '12:00'), 'p1').length, 0);
  const w = DB([0, 1, 2, 3].map(i => S('w' + i, R.add('2026-12-28', i), '08:00', '20:00', { pid: 'p1' })));
  a.equal(R.checks(w, S('z', '2027-01-02', '09:00', '09:30'), 'p1')[0].m, 'Over 48 hours this week');
});
test('untrained and leave stop', () => {
  const db = DB(); db.requests.push({ id: 'l', type: 'leave', pid: 'p1', from: '2026-12-30', to: '2026-12-30', st: 'approved' });
  a.ok(R.blocked(db, S('x', '2026-12-30', '09:00', '10:00'), 'p1'));
  a.ok(R.blocked(db, S('x', '2026-12-29', '20:00', '02:00'), 'p1'));
  a.ok(!R.blocked(db, S('x', '2026-12-29', '20:00', '00:00'), 'p1'));
  a.ok(R.blocked(db, S('x', '2026-12-31', '09:00', '10:00', { role: 'Chef' }), 'p1'));
});
test('offers reach own team, then other sites, then network', () => {
  const s = S('o', '2026-12-30', '09:00', '12:00'), db = DB([s]), who = () => db.people.filter(p => R.canClaim(db, s, p.id)).map(p => p.id).join();
  a.equal(who(), ''); s.offer = 1; a.equal(who(), 'p1,p2'); s.offer = 2; a.equal(who(), 'p1,p2,p3'); s.offer = 3; a.equal(who(), 'p1,p2,p3,n1');
  s.live = false; a.equal(who(), '');
});
test('two claims: one wins, the other closes, no double approval', () => {
  const s = S('o', '2026-12-30', '09:00', '12:00', { offer: 1 }), db = DB([s]);
  a.ok(R.claim(db, 'o', 'p1')); a.ok(!R.claim(db, 'o', 'p1')); a.ok(R.claim(db, 'o', 'p2'));
  a.equal(R.approve(db, db.requests[0].id), ''); a.equal(s.pid, 'p1'); a.equal(db.requests[1].st, 'closed'); a.notEqual(R.approve(db, db.requests[1].id), '');
});
test('claim is refused if they were booked elsewhere since', () => {
  const s = S('o', '2026-12-30', '09:00', '12:00', { offer: 1 }), db = DB([s]); R.claim(db, 'o', 'p1');
  db.shifts.push(S('b', '2026-12-30', '10:00', '14:00', { pid: 'p1' })); a.match(R.approve(db, db.requests[0].id), /Already working/); a.equal(s.pid, null);
});
test('handover moves the shift', () => {
  const s = S('o', '2026-12-30', '09:00', '12:00', { pid: 'p1' }), db = DB([s]); db.requests.push({ id: 'h', type: 'handover', sid: 'o', pid: 'p1', to: 'p2', st: 'asked' });
  a.notEqual(R.approve(db, 'h'), ''); db.requests[0].st = 'pending'; a.equal(R.approve(db, 'h'), ''); a.equal(s.pid, 'p2');
});
test('approved leave opens the shifts, but not ones already clocked', () => {
  const db = DB([S('o', '2026-12-30', '09:00', '12:00', { pid: 'p1' }), S('d', '2026-12-29', '09:00', '12:00', { pid: 'p1' })]);
  db.punches.push({ sid: 'd' }); db.requests.push({ id: 'l', type: 'leave', pid: 'p1', from: '2026-12-29', to: '2026-12-30', st: 'pending' });
  R.approve(db, 'l'); a.equal(db.shifts[0].pid, null); a.equal(db.shifts[1].pid, 'p1');
});
test('copy week makes drafts, runs once, opens blocked shifts', () => {
  const db = DB([S('a', '2026-12-22', '09:00', '12:00', { pid: 'p1' }), S('b', '2026-12-23', '09:00', '12:00', { pid: 'p2' })]);
  db.requests.push({ id: 'l', type: 'leave', pid: 'p2', from: '2026-12-30', to: '2026-12-30', st: 'approved' });
  a.deepEqual(R.copyWeek(db, '2026-12-28'), { n: 2, opened: 1 }); a.equal(R.copyWeek(db, '2026-12-28').n, 0); a.ok(db.shifts.slice(2).every(s => !s.live));
});
test('worked time', () => { a.equal(R.worked({ brk: 30 }, { in: 100, out: 580 }), 450); a.equal(R.worked({}, { in: 1, out: null }), null); });
test('copy week keeps two identical open shifts', () => {
  const db = DB([S('a', '2026-12-22', '09:00', '12:00'), S('b', '2026-12-22', '09:00', '12:00')]);
  a.equal(R.copyWeek(db, '2026-12-28').n, 2); a.equal(R.copyWeek(db, '2026-12-28').n, 0);
});
test('templates save and come back as drafts in any week', () => {
  const db = DB([S('a', '2026-12-23', '09:00', '12:00', { pid: 'p1' }), S('b', '2026-12-24', '18:00', '02:00')]); db.templates = [];
  const t = R.saveTemplate(db, 'Normal', 'A', '2026-12-21'); a.equal(R.useTemplate(db, t.id, '2027-01-04').n, 2); a.equal(R.useTemplate(db, t.id, '2027-01-04').n, 0);
  a.deepEqual(db.shifts.slice(2).map(s => [s.date, s.pid, s.live]), [['2027-01-06', 'p1', false], ['2027-01-07', null, false]]);
});
test('auto-fill stays within contract, skips offered shifts and makes drafts', () => {
  const db = DB([S('a', '2026-12-30', '09:00', '14:00'), S('b', '2026-12-31', '09:00', '14:00'), S('c', '2027-01-01', '09:00', '14:00'), S('d', '2027-01-02', '09:00', '14:00', { offer: 1 })], [P('p1', { contract: 10 }), P('p2', { contract: 6 }), P('p3', { sites: ['B'], contract: 40 })]);
  a.equal(R.autofill(db, '2026-12-28', 'A', '2026-12-30'), 3); a.deepEqual(db.shifts.map(s => s.pid), ['p1', 'p2', 'p1', null]); a.ok(!db.shifts[0].live);
});
test('holiday balance counts approved days in the year', () => {
  const db = DB(); db.requests.push({ type: 'leave', pid: 'p1', from: '2027-02-01', to: '2027-02-03', days: 3, st: 'approved' }, { type: 'leave', pid: 'p1', from: '2027-03-01', to: '2027-03-01', days: 1, st: 'pending' });
  a.equal(R.leaveLeft(db, { id: 'p1', allow: 20 }, '2027'), 17);
});
test('money: real sales beat the forecast, over and under target', () => {
  const d = '2026-12-30', db = DB([S('a', d, '09:00', '19:00', { pid: 'p1' })]); db.sales = { ['A|' + d]: 400, ['B|' + d]: 100 }; db.actual = {}; db.target = { A: 25, B: 20 };
  let m = R.money(db, ['A'], d); a.equal(m.wages, 130); a.equal(m.allow, 100); a.equal(m.over, 30); a.equal(m.actual, null);
  db.actual['A|' + d] = 600; m = R.money(db, ['A', 'B'], d); a.equal(m.actual, 600); a.equal(m.sales, 700); a.equal(m.allow, 170); a.equal(m.over, -40);
  db.actual['A|' + d] = 0; a.equal(R.money(db, ['A'], d).allow, 0);
});
test('clock-in wording, including past midnight', () => {
  const s = S('a', '2026-12-30', '18:00', '02:00'), [i, o] = R.span(s);
  a.equal(R.timing(s, { in: i + 4, out: o }).text, 'On time'); a.equal(R.timing(s, { in: i + 12, out: o - 10 }).text, '12 min late, left 10 min early');
  a.equal(R.timing(s, { in: i, out: null }).text, 'On shift'); a.equal(R.timing(s, { in: i, out: o + 6 }).text, 'stayed 6 min over');
});
test('staff order: name, free hours, first shift', () => {
  const db = { sites: [], roles: [], requests: [], punches: [], people: [{ id: 'z', name: 'Zed', contract: 20 }, { id: 'a', name: 'Ann', contract: 20 }, { id: 'm', name: 'Mo', contract: 40 }],
    shifts: [S('1', '2026-12-29', '09:00', '19:00', { pid: 'a' }), S('2', '2026-12-28', '09:00', '13:00', { pid: 'z' }), S('3', '2026-12-21', '06:00', '10:00', { pid: 'm' })] };
  const order = how => R.sortPeople(db, db.people, how, '2026-12-28').map(p => p.id).join('');
  a.equal(order('name'), 'amz'); a.equal(order('free'), 'mza'); a.equal(order('first'), 'zam'); a.equal(db.people[0].id, 'z');
});
test('search matches every word, ignores accents, best title first', () => {
  const e = [{ title: 'Amy Cole', text: 'Amy Cole Bar Quayside Café' }, { title: 'Bar team', text: 'Bar team' }], f = t => R.find(e, t).map(x => x.title).join();
  a.equal(f('cafe amy'), 'Amy Cole'); a.equal(f('bar'), 'Bar team,Amy Cole'); a.equal(f('amy kitchen'), ''); a.equal(f('  '), '');
});
