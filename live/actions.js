/* Everything a person can do, and who may do it. Runs on the server, so a phone cannot skip a rule. */
const R = require('../logic.js'), { stamp, real } = require('./store.js');

class Stop extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
const need = (ok, message, status) => { if (!ok) throw new Stop(message, status); };
const text = (v, max, what) => { need(typeof v === 'string', what + ' is missing'); v = v.trim(); need(v && v.length <= max, `${what} needs 1 to ${max} characters`); return v; };
const note = v => String(v ?? '').trim().slice(0, 120);
const date = v => { need(/^20\d\d-\d\d-\d\d$/.test(v) && !isNaN(Date.parse(v)) && R.iso(R.day(v)) === v, 'That is not a date'); return v; };
const time = v => { need(/^([01]\d|2[0-3]):[0-5]\d$/.test(v), 'That is not a time'); return v; };
const number = (v, min, max, what) => { need(v !== '' && v != null && Number.isFinite(+v) && +v >= min && +v <= max, `${what} must be between ${min} and ${max}`); return +v; };
const list = (v, from, what) => { need(Array.isArray(v) && v.every(x => from.includes(x)), what + ' not recognised'); return [...new Set(v)]; };

/* c: { db, me, now, today, tell(personIds, subject, body), tellManagers(site, subject, body) } */
const runs = (me, site) => me.role === 'owner' || (me.role === 'manager' || me.role === 'agent') && me.sites.includes(site);
const mine = (c, site) => need(runs(c.me, site), 'You do not run that site', 403);
const find = (l, id, what) => { const x = l.find(y => y.id === id); need(x, what + ' has gone', 409); return x; };
const siteName = (c, id) => c.db.sites.find(s => s.id === id).name;
const when = s => `${s.date.slice(8)}/${s.date.slice(5, 7)}, ${s.start} to ${s.end}`;
const about = (c, s) => `${s.role}, ${siteName(c, s.site)}, ${when(s)}`;
const scope = (c, site) => { if (site !== 'all') { mine(c, site); return [site]; } return c.db.sites.map(s => s.id).filter(s => runs(c.me, s)); };
const week = v => { need(R.weekday(date(v)) === 0, 'That is not the start of a week'); return v; };
// Shifts go to each site's own staff only.
const onTeam = (db, s, pid) => R.ring(s, R.person(db, pid)) === 1;
const self = c => { need(c.me.person, 'Your login is not linked to a staff record', 403); return R.person(c.db, c.me.person); };
const dropStrangers = (db, had) => { let n = 0; db.shifts.forEach(s => { if (!had.has(s.id) && s.pid && !onTeam(db, s, s.pid)) { s.pid = null; n++; } }); return n; };
const added = (n, opened) => n ? `${n} draft shift${n > 1 ? 's' : ''} added${opened ? `, ${opened} left open` : ''}` : 'Those shifts are already here';

const manager = {
  saveShift(c, a) {
    const { db } = c, i = a.shift || {}, old = a.fresh ? null : find(db.shifts, i.id, 'That shift');
    if (old) { mine(c, old.site); need(old.rev === i.rev, 'Someone else changed this shift while you had it open. Open it again to see their version.', 409); }
    const s = { id: old ? old.id : R.uid('s'), live: old ? old.live : false, offer: old ? old.offer : 0, site: i.site, role: i.role, date: date(i.date), start: time(i.start), end: time(i.end), brk: Math.round(number(i.brk, 0, 240, 'Break')), pid: i.pid || null, note: note(i.note) };
    need(db.sites.some(x => x.id === s.site), 'Pick a site'); mine(c, s.site); need(db.roles.includes(s.role), 'Pick a role');
    need(R.paidMins(s) > 0, 'The break is as long as the shift');
    const moved = old && ['site', 'role', 'date', 'start', 'end', 'pid'].some(k => old[k] !== s[k]);
    if (old && db.punches.some(p => p.sid === s.id)) need(['site', 'date', 'pid'].every(k => old[k] === s[k]), 'Someone has clocked in for this shift. Only its times, role and note can change.', 409);
    else if (s.pid && (!old || moved)) { find(db.people, s.pid, 'That person'); need(onTeam(db, s, s.pid), 'They are not on this site’s team'); const bad = R.checks(db, s, s.pid).find(x => x.stop); need(!bad, bad && bad.m, 409); }
    if (moved) { R.closeRequests(db, s.id); s.offer = 0; }
    if (old && old.live && moved) {
      if (old.pid && old.pid !== s.pid) c.tell([old.pid], 'A shift was taken off your rota', about(c, old));
      if (s.pid) c.tell([s.pid], old.pid === s.pid ? 'Your shift has changed' : 'You have a new shift', about(c, s));
    }
    if (old) Object.assign(old, s); else db.shifts.push(s);
    return old ? 'Shift saved' : 'Added as a draft';
  },
  delShift(c, a) {
    const s = find(c.db.shifts, a.id, 'That shift'); mine(c, s.site); need(!c.db.punches.some(p => p.sid === s.id), 'Someone has clocked in for this shift, so it cannot be deleted', 409);
    c.db.shifts = c.db.shifts.filter(x => x !== s); R.closeRequests(c.db, s.id); if (s.live && s.pid && s.date >= c.today) c.tell([s.pid], 'A shift was taken off your rota', about(c, s)); return 'Shift deleted';
  },
  copyWeek(c, a) { week(a.week); const had = new Set(c.db.shifts.map(s => s.id)); let n = 0, o = 0; scope(c, a.site).forEach(s => { const r = R.copyWeek(c.db, a.week, s); n += r.n; o += r.opened; }); return added(n, o + dropStrangers(c.db, had)); },
  autofill(c, a) { week(a.week); const n = scope(c, a.site).reduce((t, s) => t + R.autofill(c.db, a.week, s, c.today), 0); return n ? `${n} filled as draft${n > 1 ? 's' : ''}. Check, then publish.` : 'Nobody at the site has the skill and spare contract hours. Try Shifts.'; },
  publish(c, a) {
    week(a.week); const sites = scope(c, a.site), l = c.db.shifts.filter(s => !s.live && sites.includes(s.site) && R.inWeek(s, a.week)); l.forEach(s => { s.live = true; });
    c.tell([...new Set(l.filter(s => s.pid && s.date >= c.today).map(s => s.pid))], 'Your rota is ready', `New shifts are up for the week starting ${a.week.slice(8)}/${a.week.slice(5, 7)}.`);
    return l.length ? 'Published. Staff can see it now.' : 'Nothing to publish';
  },
  saveTemplate(c, a) { week(a.week); need(a.site !== 'all', 'Pick one site first'); mine(c, a.site); R.saveTemplate(c.db, text(a.name, 40, 'Name'), a.site, a.week); return 'Template saved'; },
  useTemplate(c, a) { week(a.week); const t = find(c.db.templates, a.id, 'That template'), had = new Set(c.db.shifts.map(s => s.id)); mine(c, t.site); const r = R.useTemplate(c.db, t.id, a.week); return added(r.n, r.opened + dropStrangers(c.db, had)); },
  delTemplate(c, a) { const t = find(c.db.templates, a.id, 'That template'); mine(c, t.site); c.db.templates = c.db.templates.filter(x => x !== t); return 'Template deleted'; },
  offer(c, a) {
    const s = find(c.db.shifts, a.id, 'That shift'); mine(c, s.site); need(!s.pid, 'That shift has been filled', 409); need(R.span(s)[0] > c.now, 'That shift has already started', 409);
    const l = R.eligible(c.db, s, 1); need(l.length, 'Nobody on this site’s team is free for it', 409); s.offer = 1; s.live = true;
    c.tell(l.map(p => p.id), 'A shift is going', about(c, s) + '. Open the rota to say you can work it.'); return `Offered to ${l.length} on this site’s team`;
  },
  answer(c, a) {
    const r = find(c.db.requests, a.id, 'That request'), s = r.sid && c.db.shifts.find(x => x.id === r.sid); need(r.st === 'pending', 'This request is no longer waiting', 409);
    if (r.type === 'leave') need(R.person(c.db, r.pid).sites.some(x => runs(c.me, x)) || c.me.role === 'owner', 'You do not run their site', 403); else { need(s, 'That shift has gone', 409); mine(c, s.site); }
    need(r.pid !== c.me.person || c.me.role === 'owner', 'Someone else has to answer your own request', 403);
    if (a.yes) {
      if (s) need(onTeam(c.db, s, r.type === 'claim' ? r.pid : r.to), 'They are not on this site’s team', 409);
      const why = R.approve(c.db, r.id); need(!why, 'Not approved: ' + why, 409);
    } else r.st = 'no';
    const what = r.type === 'leave' ? `Time off, ${r.from} to ${r.to}` : about(c, s); c.tell([r.pid, ...(r.type === 'handover' ? [r.to] : [])], a.yes ? 'Approved' : 'Declined', what);
    return a.yes ? 'Approved' : 'Declined';
  },
  savePunch(c, a) {
    const p = find(c.db.punches, a.id, 'That clock-in'), s = find(c.db.shifts, p.sid, 'That shift'), t = R.mins(time(a.time)); mine(c, s.site); need(!p.ok, 'Reopen the timesheet first', 409); need(p.outE != null, 'They are still on shift', 409); need(p.pid !== c.me.person || c.me.role === 'owner', 'Someone else has to change your own hours', 403);
    // Take whichever day puts the new time closest to the old one.
    const near = old => { const base = Math.floor(old / 1440) * 1440 + t; return [base - 1440, base, base + 1440].sort((x, y) => Math.abs(x - old) - Math.abs(y - old))[0]; };
    if (a.k === 'in') p.inE = real(near(p.in)); else if (a.k === 'out') p.outE = real(near(p.out)); else throw new Stop('Not recognised');
    need(p.outE > p.inE, 'Clock out has to be after clock in'); need(p.outE - p.inE <= 1440, 'That is more than 24 hours'); stamp(p); return 'Time corrected';
  },
  okPunch(c, a) { const p = find(c.db.punches, a.id, 'That clock-in'); mine(c, find(c.db.shifts, p.sid, 'That shift').site); need(p.outE != null, 'They are still on shift', 409); need(p.pid !== c.me.person || c.me.role === 'owner', 'Someone else has to approve your own hours', 403); p.ok = !!a.ok; return 'Timesheet updated'; },
  okAll(c, a) { week(a.week); const sites = scope(c, a.site); let own = 0; c.db.punches.forEach(p => { const s = c.db.shifts.find(x => x.id === p.sid); if (p.ok || p.outE == null || !sites.includes(s.site) || !R.inWeek(s, a.week)) return; if (p.pid === c.me.person && c.me.role !== 'owner') own++; else p.ok = true; }); return 'Timesheets approved' + (own ? '. Someone else has to approve yours.' : ''); },
  savePerson(c, a) {
    const { db, me } = c, old = a.id ? find(db.people, a.id, 'That person') : null, all = db.sites.map(s => s.id);
    if (old) need(me.role === 'owner' || old.sites.some(s => runs(me, s)), 'They do not work at your site', 403);
    const picked = list(a.sites, all, 'Site'); picked.forEach(s => need(runs(me, s) || old?.sites.includes(s), 'You do not run that site', 403));
    const sites = [...new Set([...picked, ...(old ? old.sites.filter(s => !runs(me, s)) : [])])], v = { name: text(a.name, 60, 'Name'), roles: list(a.roles, db.roles, 'Skill'), sites, rate: number(a.rate, 0, 500, 'Hourly pay'), contract: number(a.contract, 0, 80, 'Contract hours'), allow: number(a.allow, 0, 60, 'Holiday days') };
    need(v.roles.length && sites.length, 'Pick at least one skill and one site');
    if (old) {
      need(me.role === 'owner' || old.id !== me.person || old.rate === v.rate && old.contract === v.contract && old.allow === v.allow, 'Ask the owner to change your own pay, hours or holiday', 403);
      const left = db.shifts.filter(s => s.pid === old.id && R.span(s)[1] > c.now && !sites.includes(s.site)).length; need(!left, `They still have ${left} shift${left > 1 ? 's' : ''} at the site you are taking them off. Move those first.`, 409);
      Object.assign(old, v);
    } else db.people.push({ id: R.uid('p'), off: [], kept: 0, booked: 0, ...v });
    return 'Saved ' + v.name;
  },
  saveGroup(c, a) {
    const { db, me } = c, old = a.id ? find(db.groups, a.id, 'That group') : null, name = text(a.name, 40, 'Name'), seen = db.people.filter(p => me.role === 'owner' || p.sites.some(s => runs(me, s))).map(p => p.id);
    need(!db.groups.some(g => g !== old && g.name.toLowerCase() === name.toLowerCase()), 'There is already a group with that name.', 409);
    const people = [...list(a.people, seen, 'Person'), ...(old ? old.people.filter(p => !seen.includes(p)) : [])]; if (old) Object.assign(old, { name, people }); else db.groups.push({ id: R.uid('g'), name, people }); return 'Saved ' + name;
  },
  delGroup(c, a) { const g = find(c.db.groups, a.id, 'That group'); need(c.me.role === 'owner' || g.people.every(id => R.person(c.db, id)?.sites.some(s => runs(c.me, s))), 'That group has people from other sites. Ask the owner.', 403); c.db.groups = c.db.groups.filter(x => x !== g); return 'Group deleted'; },
  post(c, a) { if (a.site === 'all') need(c.me.role === 'owner', 'Pick your site', 403); else mine(c, a.site); c.db.news.push({ id: R.uid('n'), site: a.site, date: c.today, text: text(a.text, 400, 'Message') }); return 'Posted'; },
  unpost(c, a) { const n = find(c.db.news, a.id, 'That post'); if (n.site === 'all') need(c.me.role === 'owner', 'Only the owner can remove this', 403); else mine(c, n.site); c.db.news = c.db.news.filter(x => x !== n); return 'Removed'; },
  sales(c, a) { mine(c, a.site); const k = a.site + '|' + date(a.date), to = a.k === 'actual' ? c.db.actual : c.db.sales; if (a.value === '' || a.value == null) delete to[k]; else to[k] = number(a.value, 0, 1e6, 'Sales'); return 'Sales saved'; },
  target(c, a) { need(c.db.sites.some(s => s.id === a.site), 'Pick a site'); mine(c, a.site); c.db.target[a.site] = number(a.value, 0, 100, 'Target'); return 'Target saved'; }
};

const staff = {
  claim(c, a) { const p = self(c), s = find(c.db.shifts, a.id, 'That shift'); need(R.span(s)[0] > c.now && onTeam(c.db, s, p.id) && R.claim(c.db, s.id, p.id), 'That shift is no longer free', 409); c.tellManagers(s.site, p.name + ' can work a shift', about(c, s)); return 'Sent to the manager'; },
  handover(c, a) {
    const p = self(c), s = find(c.db.shifts, a.id, 'That shift'); need(s.pid === p.id && s.live, 'That is not your shift', 403); need(R.span(s)[0] > c.now && !c.db.punches.some(x => x.sid === s.id), 'That shift has already started', 409);
    need(!c.db.requests.some(r => r.type === 'handover' && r.sid === s.id && ['asked', 'pending'].includes(r.st)), 'You have already asked someone', 409); const to = canTake(c.db, s).find(x => x.id === a.to); need(to, 'They are not free for that shift', 409);
    c.db.requests.push({ id: R.uid('r'), type: 'handover', sid: s.id, pid: p.id, to: to.id, note: '', st: 'asked' }); c.tell([to.id], p.name + ' asks you to take a shift', about(c, s)); return 'Asked ' + to.name;
  },
  reply(c, a) { const p = self(c), r = find(c.db.requests, a.id, 'That request'); need(r.type === 'handover' && r.to === p.id, 'That was not sent to you', 403); need(r.st === 'asked', 'This request is no longer waiting', 409); const s = find(c.db.shifts, r.sid, 'That shift'); r.st = a.yes ? 'pending' : 'no'; if (a.yes) c.tellManagers(s.site, `${R.person(c.db, r.pid).name} wants to pass a shift to ${p.name}`, about(c, s)); else c.tell([r.pid], p.name + ' cannot take your shift', about(c, s)); return a.yes ? 'Thanks. Your manager will confirm.' : 'Declined'; },
  clockIn(c, a) {
    const p = self(c), s = find(c.db.shifts, a.id, 'That shift'), [from, to] = R.span(s); need(s.pid === p.id && s.live, 'That is not your shift', 403); need(!c.db.punches.some(x => x.sid === s.id), 'You have already clocked in for this shift', 409); need(!c.db.punches.some(x => x.pid === p.id && x.outE == null), 'Clock out of your other shift first', 409);
    need(c.now >= from - 60 && c.now < to, c.now < from ? 'You can clock in from an hour before the shift starts' : 'That shift has finished. Ask your manager.', 409); c.db.requests.forEach(r => { if (r.sid === s.id && ['asked', 'pending'].includes(r.st)) r.st = 'closed'; });
    c.db.punches.push(stamp({ id: R.uid('c'), sid: s.id, pid: p.id, inE: c.nowE, outE: null, ok: false })); return 'Clocked in';
  },
  clockOut(c, a) { const p = self(c), x = find(c.db.punches, a.id, 'That clock-in'); need(x.pid === p.id, 'That is not your shift', 403); need(x.outE == null, 'You have already clocked out', 409); x.outE = Math.max(c.nowE, x.inE + 1); stamp(x); return 'Clocked out'; },
  leave(c, a) { const p = self(c), from = date(a.from), to = date(a.to); need(to >= from, 'The last day is before the first day'); need(from >= c.today, 'Pick a day from today'); need(R.day(to) - R.day(from) < 366, 'That is more than a year'); const days = number(a.days, 0, 60, 'Holiday days'); c.db.requests.push({ id: R.uid('r'), type: 'leave', pid: p.id, from, to, days, note: note(a.note), st: 'pending' }); p.sites.forEach(s => c.tellManagers(s, p.name + ' wants time off', `${from} to ${to}`)); return 'Request sent'; },
  daysOff(c, a) { self(c).off = list(a.days, [0, 1, 2, 3, 4, 5, 6], 'Day').sort(); return 'Availability saved'; }
};

const owner = {
  saveSite(c, a) { const name = text(a.name, 40, 'Name'), old = a.id ? find(c.db.sites, a.id, 'That site') : null; need(!c.db.sites.some(s => s !== old && s.name.toLowerCase() === name.toLowerCase()), 'There is already a site with that name', 409); if (old) old.name = name; else { const id = R.uid('site'); c.db.sites.push({ id, name }); c.db.target[id] = 25; } return 'Saved ' + name; },
  addRole(c, a) { const name = text(a.name, 30, 'Name'); need(!c.db.roles.some(r => r.toLowerCase() === name.toLowerCase()), 'There is already a role with that name', 409); c.db.roles.push(name); return 'Added ' + name; },
  saveLogin(c, a) {
    const { db } = c, email = text(a.email, 200, 'Email').toLowerCase(), old = db.members.find(m => m.email === email); need(/^[^\s@,<>"]+@[^\s@,<>"]+\.[^\s@,<>"]+$/.test(email), 'That is not an email address'); need(!a.fresh || !old, 'That email already has a login', 409); need(['owner', 'manager', 'staff'].includes(a.role), 'Pick what they can do');
    const v = { email, role: a.role, sites: a.role === 'manager' ? list(a.sites, db.sites.map(s => s.id), 'Site') : [], person: a.person || null }; if (v.person) find(db.people, v.person, 'That person');
    need(a.role !== 'staff' || v.person, 'Pick which member of staff this is'); need(a.role !== 'manager' || v.sites.length, 'Pick at least one site'); need(!v.person || !db.members.some(m => m !== old && m.person === v.person), 'That person already has a login', 409); need(!old || old.role !== 'owner' || v.role === 'owner' || db.members.filter(m => m.role === 'owner').length > 1, 'There has to be at least one owner', 409);
    if (old) Object.assign(old, v); else { db.members.push(v); c.mail(email, 'You can now sign in to the rota', `${c.me.companyName} has added you. ` + 'Open the rota and enter this email address. We will send you a six-digit code.'); } return 'Login saved';
  },
  delLogin(c, a) { const m = c.db.members.find(x => x.email === a.email); need(m, 'That login has gone', 409); need(m.role !== 'owner' || c.db.members.filter(x => x.role === 'owner').length > 1, 'There has to be at least one owner', 409); c.db.members = c.db.members.filter(x => x !== m); return 'Login removed. They are signed out.'; }
};

// Who could take this shift instead: free, trained, and on the same site's team.
const canTake = (db, s) => R.eligible(db, s, 1).filter(p => p.id !== s.pid);

const can = (me, action) => me.role === 'agent' ? null : Object.hasOwn(staff, action) ? staff[action] : Object.hasOwn(manager, action) && me.role !== 'staff' ? manager[action] : Object.hasOwn(owner, action) && me.role === 'owner' ? owner[action] : null;

/* What each person's screen is sent. Anything not listed here never leaves the server. */
function view(db, me, today) {
  const base = { v: 1, roles: db.roles, me: { email: me.email, role: me.role, person: me.person, company: me.companyName, ...(me.role === 'owner' && me.founding ? { founding: true } : {}) } }, open = r => ['asked', 'pending'].includes(r.st);
  const punch = p => ({ id: p.id, sid: p.sid, pid: p.pid, in: p.in, out: p.out, adj: p.adj, ok: p.ok });
  if (me.role === 'staff') {
    const p = me.person && R.person(db, me.person); if (!p) return { ...base, sites: [], people: [], shifts: [], requests: [], punches: [], sales: {}, actual: {}, target: {}, groups: [], templates: [], news: [], names: {} };
    const requests = db.requests.filter(r => r.pid === p.id || r.type === 'handover' && r.to === p.id && r.st === 'asked'), asked = new Set(requests.filter(r => r.to === p.id && open(r)).map(r => r.sid)), known = new Set(requests.flatMap(r => r.type === 'handover' ? [r.pid, r.to] : []));
    const shifts = db.shifts.filter(s => s.live && (s.pid === p.id || asked.has(s.id) || !s.pid && s.offer > 0 && s.date >= today && p.sites.includes(s.site)));
    return { ...base, sites: db.sites.filter(s => p.sites.includes(s.id) || shifts.some(x => x.site === s.id)), people: [{ ...p }, ...db.people.filter(x => x !== p && known.has(x.id)).map(x => ({ id: x.id, name: x.name, roles: [], sites: [], off: [] }))], shifts, requests, punches: db.punches.filter(x => x.pid === p.id).map(punch), sales: {}, actual: {}, target: {}, groups: [], templates: [], news: db.news.filter(n => n.site === 'all' || p.sites.includes(n.site)), names: {} };
  }
  const own = s => runs(me, s), sites = db.sites.filter(s => own(s.id)), people = db.people.filter(p => me.role === 'owner' || p.sites.some(own)), ids = new Set(people.map(p => p.id));
  const shifts = db.shifts.filter(s => own(s.site) || s.pid && ids.has(s.pid)).map(s => own(s.site) ? s : { ...s, note: '' }), here = new Set(shifts.filter(s => own(s.site)).map(s => s.id)), pick = o => Object.fromEntries(Object.entries(o).filter(([k]) => own(k.split('|')[0])));
  shifts.forEach(s => { if (s.pid && !ids.has(s.pid)) { const p = R.person(db, s.pid); ids.add(p.id); people.push({ ...p, rate: p.rate ?? 0 }); } });
  return { ...base, sites, people, shifts, requests: db.requests.filter(r => r.type === 'leave' ? ids.has(r.pid) : here.has(r.sid)), punches: db.punches.filter(p => here.has(p.sid) || p.pid === me.person).map(punch), sales: pick(db.sales), actual: pick(db.actual), target: pick(db.target), groups: db.groups.map(g => ({ ...g, people: g.people.filter(id => ids.has(id)) })), templates: db.templates.filter(t => own(t.site)), news: db.news.filter(n => n.site === 'all' || own(n.site)), names: Object.fromEntries(db.sites.map(s => [s.id, s.name])), ...(me.role === 'owner' ? { members: db.members } : {}) };
}
module.exports = { Stop, can, view, canTake, runs, need, find, mine, text, list, saveShift: manager.saveShift, delShift: manager.delShift };
