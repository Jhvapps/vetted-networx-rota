/* Rota rules. No screen code in here, so it can be tested on its own and moved into another app. */
const Rota = (() => {
  const day = d => Math.round(Date.parse(d + 'T00:00:00Z') / 864e5);
  const iso = n => new Date(n * 864e5).toISOString().slice(0, 10);
  const add = (d, n) => iso(day(d) + n);
  const weekday = d => (day(d) + 3) % 7; // Monday = 0
  const monday = d => add(d, -weekday(d));
  const mins = t => +t.slice(0, 2) * 60 + +t.slice(3, 5);
  const clock = m => { m = ((m % 1440) + 1440) % 1440; return String(m / 60 | 0).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
  const uid = p => p + Math.random().toString(36).slice(2, 10);

  // A shift that ends at or before it starts runs past midnight.
  const span = s => { const a = day(s.date) * 1440 + mins(s.start); let b = day(s.date) * 1440 + mins(s.end); if (b <= a) b += 1440; return [a, b]; };
  const paidMins = s => { const [a, b] = span(s); return Math.max(0, b - a - (s.brk || 0)); };
  const person = (db, id) => db.people.find(p => p.id === id);
  const cost = (db, s) => { const p = person(db, s.pid); return p ? paidMins(s) / 60 * p.rate : 0; };
  const inWeek = (s, mon) => s.date >= mon && s.date <= add(mon, 6);
  const onLeave = (db, pid, from, to = from) => db.requests.some(r => r.type === 'leave' && r.st === 'approved' && r.pid === pid && r.from <= to && r.to >= from);

  // stop = cannot be rostered. warn = the manager may go ahead.
  function checks(db, s, pid) {
    const out = [], p = person(db, pid); if (!p) return out;
    const stop = m => out.push({ stop: true, m }), warn = m => out.push({ stop: false, m });
    const [a, b] = span(s);
    if (!p.roles.includes(s.role)) stop('Not trained for ' + s.role);
    if (onLeave(db, pid, s.date, iso(Math.floor((b - 1) / 1440)))) stop('On approved leave');
    let week = paidMins(s), rest = false;
    for (const o of db.shifts) {
      if (o.pid !== pid || o.id === s.id) continue;
      const [c, d] = span(o);
      if (a < d && c < b) stop('Already working ' + o.start + ' to ' + o.end);
      else if (Math.max(a - d, c - b) < 660) rest = true;
      if (inWeek(o, monday(s.date))) week += paidMins(o);
    }
    if (rest) warn('Less than 11 hours between shifts');
    if (week > 2880) warn('Over 48 hours this week');
    if ((p.off || []).includes(weekday(s.date))) warn('Said they cannot work this day');
    return out;
  }
  const blocked = (db, s, pid) => checks(db, s, pid).some(c => c.stop);

  // Who hears about an open shift: 1 = the site's own team, 2 = your other sites, 3 = the trusted network.
  const ring = (s, p) => p.network ? 3 : p.sites.includes(s.site) ? 1 : 2;
  const eligible = (db, s, n) => db.people
    .filter(p => ring(s, p) === n && !checks(db, s, p.id).length)
    .sort((x, y) => (y.kept / y.booked || 0) - (x.kept / x.booked || 0) || x.name.localeCompare(y.name));
  const canClaim = (db, s, pid) => { const p = person(db, pid); return !!p && !s.pid && s.live && s.offer >= ring(s, p) && !blocked(db, s, pid); };

  function claim(db, sid, pid) {
    const s = db.shifts.find(x => x.id === sid);
    if (!s || !canClaim(db, s, pid) || db.requests.some(r => r.type === 'claim' && r.sid === sid && r.pid === pid && r.st === 'pending')) return false;
    db.requests.push({ id: uid('r'), type: 'claim', sid, pid, st: 'pending' }); return true;
  }
  // Moving or clearing a shift makes any earlier requests about it out of date.
  const closeRequests = (db, sid, except) => db.requests.forEach(r => { if (r.sid === sid && r.id !== except && ['pending', 'asked'].includes(r.st)) r.st = 'closed'; });

  // Returns '' when done, or the reason it could not be done.
  function approve(db, rid) {
    const r = db.requests.find(x => x.id === rid);
    if (!r || r.st !== 'pending') return 'This request is no longer waiting';
    if (r.type === 'leave') {
      r.st = 'approved';
      db.shifts.forEach(s => { if (s.pid === r.pid && onLeave(db, r.pid, s.date, iso(Math.floor((span(s)[1] - 1) / 1440))) && !db.punches.some(p => p.sid === s.id)) { closeRequests(db, s.id); s.pid = null; s.offer = 0; } });
      return '';
    }
    const s = db.shifts.find(x => x.id === r.sid), to = r.type === 'claim' ? r.pid : r.to;
    if (!s) return 'That shift has gone';
    if (r.type === 'claim' ? s.pid : s.pid !== r.pid) return 'That shift has changed hands';
    const bad = checks(db, s, to).find(c => c.stop); if (bad) return bad.m;
    s.pid = to; s.offer = 0; r.st = 'approved'; closeRequests(db, s.id, r.id); return '';
  }

  // Adds a set of shifts as drafts. Anyone who can no longer work theirs leaves it open.
  function bringIn(db, list, mon) {
    let n = 0, opened = 0;
    const there = db.shifts.filter(s => inWeek(s, mon)); // each one already there answers for one incoming shift
    list.forEach(o => {
      const s = { note: '', ...o, id: uid('s'), live: false, offer: 0 };
      const k = there.findIndex(x => x.site === s.site && x.date === s.date && x.start === s.start && x.end === s.end && x.role === s.role);
      if (k >= 0) { there.splice(k, 1); return; }
      const p = person(db, s.pid);
      if (s.pid && (!p || p.network || blocked(db, s, s.pid))) { s.pid = null; opened++; }
      db.shifts.push(s); n++;
    });
    return { n, opened };
  }
  const copyWeek = (db, mon, site) => bringIn(db, db.shifts.filter(s => inWeek(s, add(mon, -7)) && (!site || s.site === site)).map(s => ({ ...s, date: add(s.date, 7) })), mon);
  const saveTemplate = (db, name, site, mon) => { const t = { id: uid('t'), name, site, shifts: db.shifts.filter(s => s.site === site && inWeek(s, mon)).map(s => ({ d: weekday(s.date), role: s.role, start: s.start, end: s.end, brk: s.brk, pid: s.pid })) }; db.templates.push(t); return t; };
  const useTemplate = (db, id, mon) => { const t = db.templates.find(x => x.id === id); return bringIn(db, t.shifts.map(({ d, ...s }) => ({ ...s, site: t.site, date: add(mon, d) })), mon); };

  const weekHours = (db, pid, mon) => db.shifts.filter(s => s.pid === pid && inWeek(s, mon)).reduce((n, s) => n + paidMins(s), 0) / 60;
  // Suggests the site's own staff for open shifts: whoever is furthest below contract, with no warnings and never over contract.
  // Shifts already offered out are left alone, and everything filled becomes a draft for the manager to check.
  function autofill(db, mon, site, from) {
    let n = 0;
    db.shifts.filter(s => !s.pid && !s.offer && inWeek(s, mon) && s.date >= from && (!site || s.site === site)).sort((a, b) => span(a)[0] - span(b)[0]).forEach(s => {
      const gap = p => p.contract - weekHours(db, p.id, mon), best = eligible(db, s, 1).filter(p => gap(p) >= paidMins(s) / 60).sort((x, y) => gap(y) - gap(x))[0];
      if (best) { s.pid = best.id; s.live = false; n++; }
    });
    return n;
  }
  const leaveLeft = (db, p, year) => (p.allow || 0) - db.requests.filter(r => r.type === 'leave' && r.pid === p.id && r.st === 'approved' && r.from.slice(0, 4) === year).reduce((n, r) => n + (r.days || 0), 0);

  // Order staff rows: by name, by contract hours still free this week, or by who starts first this week.
  function sortPeople(db, people, how, week) {
    const names = (a, b) => a.name.localeCompare(b.name);
    if (how === 'free') { const left = p => p.contract - weekHours(db, p.id, week); return [...people].sort((a, b) => left(b) - left(a) || names(a, b)); }
    if (how === 'first') { const first = p => Math.min(...db.shifts.filter(s => s.pid === p.id && inWeek(s, week)).map(s => span(s)[0]), 1e12); return [...people].sort((a, b) => first(a) - first(b) || names(a, b)); }
    return [...people].sort(names);
  }
  // Search people, sites and pages. Every word typed has to match something in the entry.
  function find(entries, text) {
    const plain = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(), words = plain(text).split(/\s+/).filter(Boolean);
    return words.length ? entries.filter(e => { const t = plain(e.text); return words.every(w => t.includes(w)); }).sort((a, b) => plain(b.title).startsWith(words[0]) - plain(a.title).startsWith(words[0])) : [];
  }
  // One day's money for the sites given. Real sales win over the forecast once they are typed in.
  function money(db, sites, d) {
    const o = { forecast: 0, actual: null, sales: 0, wages: 0, allow: 0 };
    sites.forEach(id => {
      const k = id + '|' + d, f = +db.sales[k] || 0, real = db.actual[k], sales = real == null ? f : real;
      o.forecast += f; if (real != null) o.actual = (o.actual || 0) + real;
      o.sales += sales; o.allow += sales * (db.target[id] || 0) / 100;
      o.wages += totals(db, db.shifts.filter(s => s.site === id && s.date === d)).cost;
    });
    o.over = o.wages - o.allow; return o;
  }
  // Plain words for how a clock-in compares with the plan. Under 5 minutes counts as on time.
  function timing(s, p) {
    const [a, b] = span(s), late = p.in - a, early = p.out == null ? 0 : b - p.out, out = [];
    if (late >= 5) out.push(late + ' min late'); if (early >= 5) out.push('left ' + early + ' min early'); if (-early >= 5) out.push('stayed ' + -early + ' min over');
    return { ok: !out.length, text: out.length ? out.join(', ') : p.out == null ? 'On shift' : 'On time' };
  }
  const worked = (s, p) => p.out == null ? null : Math.max(0, p.out - p.in + (p.adj || 0) - (s.brk || 0)); // adj: set by the live version when the clocks change mid-shift
  function totals(db, list) {
    let m = 0, c = 0, open = 0;
    list.forEach(s => { if (s.pid) { m += paidMins(s); c += cost(db, s); } else open++; });
    return { hours: m / 60, cost: c, open };
  }
  return { day, iso, add, weekday, monday, mins, clock, uid, span, paidMins, person, cost, inWeek, onLeave, checks, blocked, ring, eligible, canClaim, claim, closeRequests, approve, copyWeek, saveTemplate, useTemplate, weekHours, autofill, leaveLeft, sortPeople, find, money, timing, worked, totals };
})();
if (typeof module !== 'undefined') module.exports = Rota;
