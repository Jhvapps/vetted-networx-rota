{
const R = Rota, $ = s => document.querySelector(s), KEY = 'vn-rota-live';
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// The server's clock decides what day it is, not the phone's.
const nowMin = () => Math.floor(db.now + (Date.now() - got) / 60000), today = () => R.iso(Math.floor(nowMin() / 1440));

const D = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], M = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const short = d => +d.slice(8) + ' ' + M[+d.slice(5, 7) - 1], long = d => D[R.weekday(d)] + ' ' + short(d);
const gbp = (n, p = 0) => '£' + n.toLocaleString('en-GB', { minimumFractionDigits: p, maximumFractionDigits: p }), hrs = n => n.toLocaleString('en-GB', { maximumFractionDigits: 2 }) + 'h';
let testing = false, db, ui = {}, got = 0, seen = '', timer, busy = false, history = null, recs = null, own = null, pay = null, dirty = false, asked = '', mark = null; // mark: the row to point out after a search

function save() { try { localStorage.setItem(KEY, JSON.stringify(ui)); } catch { } } // which page you were on, never any rota data
async function call(path, body) {
  let r, v; try { r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); v = await r.json(); } catch { throw new Error('No connection. Nothing was changed.'); }
  if (r.status === 401 && path !== '/api/login') { db = null; testing = !!v.test; $('#dlg').close(); signInPage(); } if (!r.ok) throw new Error(v.error); return v;
}
async function refresh(quiet) {
  const v = await call('/api/state'), { now, ...rest } = v, same = JSON.stringify(rest) === seen; db = v; got = Date.now(); seen = JSON.stringify(rest); if (!same) recs = own = pay = null;
  if (!ui.view) { let kept = {}; try { kept = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { } ui = { view: 'home', site: 'all', week: R.monday(today()), day: today(), span: 'week', by: 'person', sort: 'name', only: '', tab: 'mine', ...kept, mode: db.me.role === 'staff' ? 'staff' : kept.mode || 'manager' }; }
  if (db.me.role === 'staff') ui.mode = 'staff'; else if (!db.me.person) ui.mode = 'manager'; ui.me = db.me.person;
  if (ui.site !== 'all' && !db.sites.some(s => s.id === ui.site)) ui.site = 'all'; if (db.sites.length === 1) ui.site = db.sites[0].id; if (ui.view === 'settings' && db.me.role !== 'owner') ui.view = 'home';
  if (!quiet || !same) draw();
}
function signInPage(email = '') {
  document.body.className = 'staff out'; $('#top').innerHTML = `<div class="brand">${LOGO}<span>Vetted Networx</span></div>`; $('#toast').innerHTML = '';
  $('#main').innerHTML = `<div class="phone"><h1>Sign in to your rota</h1>${email ? `<form class="item" id="codeForm" data-email="${esc(email)}"><p>If <b>${esc(email)}</b> has a login, a six-digit code is on its way. It works for 10 minutes.</p>${testing ? '<p><b>Test version: nothing is really emailed.</b> <a href="/test-mail" target="_blank">See your code here</a></p>' : ''}<label>Code<input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required></label><p id="smsg" class="small red" aria-live="polite"></p><button class="main">Sign in</button><button type="button" data-a="again">Use a different email or get a new code</button></form>` : `<form class="item" id="emailForm"><label>Your email<input id="email" type="email" autocomplete="email" maxlength="200" required></label><p id="smsg" class="small red" aria-live="polite"></p><button class="main">Email me a code</button><p class="small soft">No password needed. Your manager sets up your login.</p></form>`}${testing ? `<div class="item testers"><h2>Test version</h2><p class="soft">Tap one to look around. These people are invented.</p>${[['owner', 'Owner, all sites'], ['manager', 'Manager, Quayside Café'], ['ben', 'Staff, Ben in the kitchen']].map(([k, t]) => `<button class="main" data-a="tester" data-v="${k}@example.com">${t}</button>`).join('')}</div>` : ''}</div>`;
  if (email || !testing) $(email ? '#code' : '#email').focus();
}
// Someone in more than one company picks which one to open.
let entry = null;
async function enter(v) {
  const { choose } = await call('/api/login', v); if (!choose) { entry = null; $('#main').innerHTML = ''; return refresh(); }
  entry = v; $('#main').innerHTML = `<div class="phone"><h1>Which company?</h1><div class="item testers"><p class="soft">You only see the one you pick. Sign out to switch.</p>${choose.map(c => `<button class="main" data-a="company" data-id="${esc(c.id)}">${esc(c.name)}</button>`).join('')}<p id="smsg" class="small red" aria-live="polite"></p><button data-a="again">Start again</button></div></div>`;
}
const P = id => R.person(db, id), siteName = id => db.sites.find(s => s.id === id)?.name || db.names[id] || '', shift = id => db.shifts.find(s => s.id === id);
const mySite = id => db.sites.some(s => s.id === id);
const here = s => ui.site === 'all' ? db.sites.some(x => x.id === s.site) : s.site === ui.site;
const role = r => 'r' + Math.max(0, db.roles.indexOf(r)) % 5;
const kept = p => p.booked ? p.kept + ' of ' + p.booked + ' shifts kept' : 'New, no shifts yet';
const when = s => long(s.date) + ', ' + s.start + ' to ' + s.end;
const opt = (v, t, on, dis) => `<option value="${esc(v)}"${on ? ' selected' : ''}${dis ? ' disabled' : ''}>${esc(t)}</option>`;

// Every change goes to the server, which decides. Then the screen shows what the server now says.
async function send(action, args = {}) {
  if (busy) return false; busy = true; document.body.classList.add('busy');
  try { const { message } = await call('/api/do', { action, args }); $('#dlg').close(); await refresh(); toast(message); return true; }
  catch (e) { const m = $('#dlg').open && $('#dlg .answer'); if (m) m.textContent = e.message; else { if (db && action !== 'saveSales') await refresh().catch(() => { }); toast(e.message); } return false; }
  finally { busy = false; document.body.classList.remove('busy'); }
}
function toast(m) { clearTimeout(timer); $('#toast').innerHTML = `<div>${esc(m)}</div>`; timer = setTimeout(() => $('#toast').innerHTML = '', 8000); }

const waiting = () => db.requests.filter(r => r.st === 'pending');
const openShifts = () => db.shifts.filter(s => !s.pid && s.date >= today() && R.span(s)[0] > nowMin() && here(s)).sort((a, b) => R.span(a)[0] - R.span(b)[0]);
const toFill = () => db.shifts.filter(s => !s.pid && R.span(s)[0] > nowMin());
const siteSelect = () => `<select id="site" data-c="site" aria-label="Site">${db.sites.length === 1 ? '' : opt('all', 'All sites', ui.site === 'all')}${db.sites.map(s => opt(s.id, s.name, s.id === ui.site)).join('')}</select>`;

const LOGO = '<svg class="logo" viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="14" fill="#0e1a17"/><path d="M32 12 52 32 32 52 12 32Z" fill="#06855b"/><path d="M12 32 32 12 32 52Z" fill="#0fb87f"/><path d="M22 22 32 44 42 22 32 32Z" fill="#fff"/></svg>';
const ICON = {
  home: 'M4 11 12 4l8 7v9h-5v-6H9v6H4z', rota: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4', fill: 'M4 4h16v16H4zM9 4v16M15 4v16M4 12h16', asks: 'M4 4h16v16H4zM8 12l3 3 5-6',
  team: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20c0-4 3-6 6-6s6 2 6 6M16 4.5a3.5 3.5 0 0 1 0 6M18 14.500c2 1 3 3 3 5.500', sales: 'M17 8a4 4 0 0 0-8 0v4c0 3-1 5-3 7h12M6 13h8', time: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2', report: 'M4 20h16M7 20v-7M12 20V5M17 20v-10', news: 'M4 5h16v11H10l-4 4v-4H4z', settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 4.500v5M8 14.500v5', search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l5 5', more: 'M5 12h.01M12 12h.01M19 12h.01'
};
const icon = k => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[k]}"/></svg>`;
const NAV = [['home', 'Home'], ['rota', 'Rota'], ['fill', 'Shifts'], ['asks', 'Requests'], ['team', 'Staff'], ['time', 'Timesheets'], ['sales', 'Sales'], ['report', 'Reports'], ['news', 'News']], pages = () => db.me.role === 'owner' ? [...NAV, ['settings', 'Settings']] : NAV;
function draw() {
  const staff = ui.mode === 'staff', n = { fill: toFill().length, asks: waiting().length };
  const link = ([k, t], i) => `<button data-a="view" data-v="${k}" class="${i > 3 ? 'wide' : ''}"${ui.view === k ? ' aria-current="page"' : ''}>${icon(k)}<span>${t}</span>${n[k] ? `<span class="n">${n[k]}</span>` : ''}</button>`;
  if (ui.only.startsWith('g:') && !group()) ui.only = '';
  $('#top').innerHTML = `<div class="brand">${LOGO}<span>Vetted Networx</span></div>${staff ? '' : `<button class="search" data-a="search" aria-label="Search">${icon('search')}<span>Search</span></button><nav aria-label="Main">${pages().map(link).join('')}<button data-a="more" class="narrow"${pages().slice(4).some(x => x[0] === ui.view) ? ' aria-current="page"' : ''}>${icon('more')}<span>More</span></button></nav>`}<div class="swap row">${db.me.role !== 'staff' && db.me.person ? `<button data-a="mode">${staff ? 'Manager view' : 'My shifts'}</button>` : ''}<button data-a="leaveApp">Sign out</button></div>`;
  document.body.classList.toggle('staff', staff); document.body.classList.remove('out');
  $('#main').innerHTML = (staff ? staffView() : ({ home, rota, fill, asks, time, sales, report, news, team, settings })[ui.view]()) + `<p class="sample small soft">${esc(db.me.company)}. Signed in as ${esc(db.me.email)}.</p>`;
}

function home() {
  const t = today(), sheets = db.punches.filter(p => !p.ok && p.out != null).length, open = toFill().length, drafts = db.shifts.filter(s => !s.live && s.date >= t && mySite(s.site)).length;
  const todo = [[open, 'shifts to fill', 'fill', 'Fill them'], [waiting().length, 'requests waiting for you', 'asks', 'Answer'], [sheets, 'timesheets to check', 'time', 'Check'], [drafts, 'draft shifts staff cannot see yet', 'rota', 'Open rota']].filter(x => x[0]);
  return `<div class="head"><div><h1>Today, ${long(t)}</h1></div></div><div class="home"><section><h2>Who is on</h2>${db.sites.map(x => { const l = db.shifts.filter(s => s.site === x.id && s.date === t).sort((a, b) => a.start.localeCompare(b.start)); return `<div class="item"><h3>${esc(x.name)}</h3>${l.map(s => { const p = db.punches.find(c => c.sid === s.id); return `<div class="line"><i class="dot ${s.pid ? role(s.role) : 'gap'}"></i><span><b>${s.pid ? esc(P(s.pid).name) : 'Open'}</b><small>${esc(s.role)}</small></span><span>${s.start} to ${s.end}<small>${p ? (p.out == null ? 'On shift now' : 'Finished') : R.span(s)[1] < nowMin() ? 'Not clocked in' : 'Due'}</small></span></div>`; }).join('') || '<p class="soft small">Nobody rostered</p>'}</div>`; }).join('')}</section>
  <section><h2>Needs you</h2><div class="item">${todo.map(([n, m, v, b]) => `<div class="line"><strong>${n}</strong><span>${m}</span><button data-a="todo" data-v="${v}">${b}</button></div>`).join('') || '<p>All clear.</p>'}</div></section></div>`;
}

const weekNav = () => `<div class="row"><button data-a="week" data-v="-7" aria-label="Previous week">←</button><button data-a="week" data-v="0">This week</button><button data-a="week" data-v="7" aria-label="Next week">→</button></div>`;
const NEXT = { day: 'day', week: 'week', month: 'month' };
const picker = () => `<select id="span" data-c="span" aria-label="How much to show">${['day', 'week', 'month'].map(v => opt(v, v[0].toUpperCase() + v.slice(1), v === ui.span)).join('')}</select>`;
const rotaNav = () => `<div class="row"><button data-a="step" data-v="-1" aria-label="Previous ${NEXT[ui.span]}">←</button><button data-a="step" data-v="0">Today</button><button data-a="step" data-v="1" aria-label="Next ${NEXT[ui.span]}">→</button>${picker()}</div>`;
const group = () => db.groups.find(g => 'g:' + g.id === ui.only);
const shown = s => here(s) && (!ui.only || (ui.only === 'gaps' ? !s.pid : group() ? group().people.includes(s.pid) : s.role === ui.only));
const onlySelect = () => `<select id="only" data-c="only" aria-label="Show">${opt('', 'Everyone', !ui.only)}${opt('gaps', 'Only gaps', ui.only === 'gaps')}${db.roles.map(r => opt(r, 'Only ' + r, ui.only === r)).join('')}${db.groups.length ? `<optgroup label="Groups">${db.groups.map(g => opt('g:' + g.id, 'Only ' + g.name, ui.only === 'g:' + g.id)).join('')}</optgroup>` : ''}</select>`;
const addBtn = d => `<button data-a="new" data-d="${d}" data-p="">Add shift</button>`;
function dayView() {
  const d = ui.day, l = db.shifts.filter(s => s.date === d && shown(s)).sort((a, b) => R.span(a)[0] - R.span(b)[0]), base = R.day(d) * 1440, t = R.totals(db, l);
  const from = Math.floor(Math.min(...l.map(s => R.span(s)[0] - base)) / 60), to = Math.ceil(Math.max(...l.map(s => R.span(s)[1] - base)) / 60), width = (to - from) * 60, pos = m => (m - base - from * 60) / width * 100, step = to - from > 12 ? 3 : 2;
  const ticks = []; for (let h = from; h < to; h += step) ticks.push(`<span style="left:${(h - from) / (to - from) * 100}%">${R.clock(h * 60)}</span>`);
  return `<div class="head"><div><div class="row"><h1>${long(d)}</h1>${rotaNav()}</div><p class="soft">${hrs(t.hours)} rostered, ${gbp(t.cost)} wages${t.open ? `, <b class="amber">${t.open} to fill</b>` : ''}</p></div><div class="row">${siteSelect()}${onlySelect()}${addBtn(d)}</div></div>
  ${l.length ? `<div class="item timeline"><div class="lane hours"><b></b><div>${ticks.join('')}</div></div>${l.map(s => { const [a, b] = R.span(s), p = db.punches.find(x => x.sid === s.id); return `<div class="lane"><b>${s.pid ? esc(P(s.pid).name) : 'To fill'}<small>${esc(ui.site === 'all' ? siteName(s.site) : s.role)}</small></b><div><button class="chip ${s.pid ? role(s.role) : 'open'}${s.live ? '' : ' draft'}" data-a="shift" data-id="${esc(s.id)}" style="left:${pos(a)}%;width:${(b - a) / width * 100}%"><b>${s.start} to ${s.end}</b>${p ? R.timing(s, p).text : esc(s.role)}</button></div></div>`; }).join('')}</div>` : '<div class="item"><h2>Nothing to show</h2><p class="soft">Add a shift, or change what is shown.</p></div>'}`;
}
function monthView() {
  const first = ui.day.slice(0, 8) + '01', start = R.monday(first), all = Array.from({ length: 42 }, (_, i) => R.add(start, i)), days = all.slice(0, all[35].slice(0, 7) === first.slice(0, 7) ? 42 : 35), inMonth = d => d.slice(0, 7) === first.slice(0, 7);
  const t = R.totals(db, db.shifts.filter(s => shown(s) && inMonth(s.date)));
  return `<div class="head"><div><div class="row"><h1>${M[+first.slice(5, 7) - 1]} ${first.slice(0, 4)}</h1>${rotaNav()}</div><p class="soft">${hrs(t.hours)} rostered, ${gbp(t.cost)} wages. Pick a day to open it.</p></div><div class="row">${siteSelect()}${onlySelect()}</div></div><div class="month">${D.map(x => `<b>${x}</b>`).join('')}${days.map(d => { const l = db.shifts.filter(s => s.date === d && shown(s)), g = l.filter(s => !s.pid).length, off = new Set(db.requests.filter(r => r.type === 'leave' && R.onLeave(db, r.pid, d)).map(r => r.pid)).size; return `<button data-a="openday" data-d="${d}" class="${inMonth(d) ? '' : 'out'}${d === today() ? ' today' : ''}" aria-label="${long(d)}, ${l.length} shifts, ${g} to fill"><strong>${+d.slice(8)}</strong>${l.length ? `<span>${l.length} <i>shift${l.length > 1 ? 's' : ''}</i></span>` : ''}${g ? `<span class="state gap">${g} <i>to fill</i></span>` : ''}${off ? `<span class="soft"><i>${off} on leave</i></span>` : ''}</button>`; }).join('')}</div>`;
}
function rota() {
  if (ui.span === 'day') return dayView(); if (ui.span === 'month') return monthView();
  const days = D.map((_, i) => R.add(ui.week, i)), list = db.shifts.filter(s => here(s) && R.inWeek(s, ui.week)), t = R.totals(db, list), drafts = list.filter(s => !s.live).length;
  const people = db.people.filter(p => (!p.network && (ui.site === 'all' || p.sites.includes(ui.site))) || list.some(s => s.pid === p.id));
  const ids = db.sites.filter(s => ui.site === 'all' || s.id === ui.site).map(s => s.id), cash = days.map(d => R.money(db, ids, d)), all = cash.reduce((n, m) => n + m.sales, 0), pct = (c, x) => x ? Math.round(c / x * 100) + '%' : '';
  const verdict = m => !m.sales ? 'No sales yet' : Math.abs(m.over) < 1 ? 'On target' : gbp(Math.abs(m.over)) + (m.over > 0 ? ' over' : ' under'), top = Math.max(1, ...cash.map(m => Math.max(m.wages, m.allow)));
  const away = (pid, d) => ui.site === 'all' || !pid ? '' : db.shifts.filter(s => s.pid === pid && s.date === d && s.site !== ui.site).map(s => `<div class="away"><b>${s.start} to ${s.end}</b>At ${esc(siteName(s.site))}</div>`).join('');
  const chip = s => `<button class="chip ${s.pid ? role(s.role) : 'open'}${s.live ? '' : ' draft'}" data-a="shift" data-id="${esc(s.id)}"><b>${s.start} to ${s.end}</b>${esc(s.role)}${ui.by === 'role' && s.pid ? '<br>' + esc(P(s.pid).name) : ''}${ui.site === 'all' ? '<br>' + esc(siteName(s.site)) : ''}${s.live ? '' : '<br>Draft'}${(p => p ? `<span class="clock ${(R.timing(s, p).ok ? '' : 'amber')}">${R.timing(s, p).text}</span>` : '')(db.punches.find(p => p.sid === s.id))}</button>`;
  const at = (pid, d) => list.filter(s => s.pid === pid && s.date === d && shown(s)).sort((a, b) => a.start.localeCompare(b.start));
  const cells = (pid, p) => {
    let out = '';
    for (let i = 0; i < 7; i++) {
      const d = days[i], l = at(pid, d), aw = away(pid, d), leave = p && R.onLeave(db, pid, d);
      if (leave && !l.length && !aw) { let n = 1; while (i + n < 7 && R.onLeave(db, pid, days[i + n]) && !at(pid, days[i + n]).length && !away(pid, days[i + n])) n++; out += `<td colspan="${n}"><div class="holiday"><b>On leave</b>${n > 1 ? long(d) + ' to ' + long(days[i + n - 1]) : long(d)}</div></td>`; i += n - 1; continue; }
      const off = p && p.off.includes(R.weekday(d));
      out += `<td class="${off ? 'off' : ''}">${l.map(chip).join('')}${aw}${l.length || aw ? '' : `<button class="plus" data-a="new" data-d="${d}" data-p="${esc(pid || '')}" aria-label="Add shift, ${esc(p ? p.name : 'open')}, ${long(d)}">${off ? 'Unavailable' : '+'}</button>`}</td>`;
    }
    return out;
  };
  const row = p => `<tr${p.id === mark ? ' class="mark"' : ''}><th class="name" scope="row">${esc(p.name)}<small>${p.network ? 'Trusted network' : hrs(R.weekHours(db, p.id, ui.week)) + ' of ' + p.contract + 'h'}</small></th>${cells(p.id, p)}</tr>`;
  const only = group(), fits = p => !ui.only || (only ? only.people.includes(p.id) : p.roles.includes(ui.only)), own = people.filter(p => !p.network && fits(p)), grouped = new Set(db.groups.flatMap(g => g.people));
  const groups = ui.only === 'gaps' ? [] : [
    ...(ui.by === 'group' ? [...db.groups.filter(g => !only || g === only).map(g => [g.name, own.filter(p => g.people.includes(p.id))]), ['Not in a group', own.filter(p => !grouped.has(p.id))]] : db.roles.map(r => [r, own.filter(p => p.roles[0] === r)])),
    ['Trusted network', people.filter(p => p.network && fits(p))]].filter(g => g[1].length).map(([g, l]) => [g, R.sortPeople(db, l, ui.sort, ui.week)]);
  const byRole = () => db.roles.filter(r => !ui.only || only || ui.only === r).map(r => { const l = list.filter(s => s.role === r && s.pid && shown(s)); return `<tr><th class="name" scope="row">${esc(r)}<small>${hrs(R.totals(db, l).hours)}</small></th>${days.map(d => `<td>${l.filter(s => s.date === d).sort((a, b) => a.start.localeCompare(b.start)).map(chip).join('')}</td>`).join('')}</tr>`; }).join('');
  return `<div class="head"><div><div class="row"><h1>${short(ui.week)} to ${short(days[6])}</h1>${rotaNav()}</div><p class="soft">${hrs(t.hours)} rostered, ${gbp(t.cost)} wages${all ? ', ' + pct(t.cost, all) + ' of sales' : ''}</p></div>
  <div class="row">${siteSelect()}${onlySelect()}<select id="by" data-c="by" aria-label="Rows">${opt('person', 'By person', ui.by === 'person')}${opt('role', 'By role', ui.by === 'role')}${opt('group', 'By group', ui.by === 'group')}</select>${ui.by === 'role' ? '' : `<select id="sort" data-c="sort" aria-label="Order of staff">${[['name', 'A to Z'], ['free', 'Most hours free'], ['first', 'First to start']].map(([v, t]) => opt(v, t, ui.sort === v)).join('')}</select>`}${addBtn(R.inWeek({ date: today() }, ui.week) ? today() : ui.week)}<button class="main" data-a="publish"${drafts ? '' : ' disabled'}>${drafts ? `Publish ${drafts} draft${drafts > 1 ? 's' : ''}` : 'All published'}</button></div></div>
  <div class="scroll" tabindex="0" aria-label="Weekly rota"><table class="rota"><thead><tr><th class="name" scope="col">${ui.by === 'role' ? 'Role' : 'Staff'}</th>${days.map((d, i) => { const l = list.filter(s => s.date === d), x = R.totals(db, l), p = pct(x.cost, cash[i].sales); return `<th scope="col" class="${d === today() ? 'today' : ''}"><b>${long(d)}</b><small>${hrs(x.hours)} rostered</small><small>${gbp(x.cost)} wages${p ? ', ' + p : ''}</small><span class="state ${x.open ? 'gap' : ''}">${x.open ? x.open + ' to fill' : l.length ? 'No gaps' : 'Nothing yet'}</span></th>`; }).join('')}</tr></thead><tbody>
  ${list.some(s => !s.pid && shown(s)) ? `<tr class="openrow"><th class="name" scope="row">To fill<small>${list.filter(s => !s.pid && shown(s)).length} open</small></th>${cells(null)}</tr>` : ''}
  ${ui.by === 'role' && ui.only !== 'gaps' ? byRole() : groups.map(([g, l]) => `<tr class="group"><th colspan="8" scope="rowgroup"><span>${esc(g)}</span></th></tr>${l.map(row).join('')}`).join('')}</tbody></table></div>
  <div class="row tools"><b>Build this week faster</b><button data-a="copy">Copy last week</button><button data-a="templates">Templates</button><button data-a="auto"${t.open ? '' : ' disabled'}>Auto-fill gaps</button>${ui.by === 'group' ? '<button data-a="groups">Edit groups</button>' : ''}</div>
  <section class="item money"><div class="row"><div><h2>Money this week</h2><p class="soft small">The line marks what your target allows. Actual sales replace the forecast once you type them in.</p></div>${ui.site === 'all' ? '' : `<label>Wage target, % of sales<input type="number" id="target" data-c="target" min="0" max="100" step="0.5" value="${esc(db.target[ui.site])}"></label>`}</div>
  ${days.map((d, i) => { const m = cash[i], k = ids[0] + '|' + d, field = (id, t, v) => `<label>${t}<input type="number" min="0" id="${id}-${d}" data-c="${id}" data-d="${d}" value="${esc(v ?? '')}" aria-label="${t} sales, ${long(d)}"></label>`; return `<div class="cash"><b>${long(d)}</b>${ui.site === 'all' ? `<span><small>Forecast</small>${gbp(m.forecast)}</span><span><small>Actual</small>${m.actual == null ? 'Not in' : gbp(m.actual)}</span>` : field('sales', 'Forecast', db.sales[k]) + field('actual', 'Actual', db.actual[k])}<div class="track" role="img" aria-label="Wages ${gbp(m.wages)}, target allows ${gbp(m.allow)}"><i class="${m.over >= 1 ? 'hot' : ''}" style="width:${m.wages / top * 100}%"></i>${m.sales ? `<u style="left:${m.allow / top * 100}%"></u>` : ''}</div><span><b class="${m.sales && m.over >= 1 ? 'amber' : ''}">${verdict(m)}</b><small>${gbp(m.wages)} wages, target ${gbp(m.allow)}</small></span></div>`; }).join('')}</section>
  <p class="small soft">Wages are hourly pay only. Employer National Insurance, pension and holiday pay are not included.</p>`;
}

function fill() {
  const list = openShifts();
  return `<div class="head"><div><h1>Shifts to fill</h1><p class="soft">Shifts go to each site’s own staff. You approve everyone.</p></div>${siteSelect()}</div>${list.map(s => {
    const claims = waiting().filter(r => r.type === 'claim' && r.sid === s.id), e = R.eligible(db, s, 1);
    return `<article class="item"><div class="row"><div><h2>${esc(s.role)}, ${esc(siteName(s.site))}</h2><p class="soft">${when(s)}${s.live ? '' : ' (draft)'}</p></div><button data-a="shift" data-id="${esc(s.id)}">Edit shift</button></div>${claims.map(ask).join('')}
    <div class="team"><ul>${e.map(p => `<li>${esc(p.name)}<small>${kept(p)}</small></li>`).join('') || '<li class="soft">Nobody on this site’s team is free with this skill</li>'}</ul>${!e.length ? '' : s.offer ? '<b class="small">Offered to the team</b>' : `<button class="main" data-a="offer" data-id="${esc(s.id)}">Offer to ${e.length} on the team</button>`}</div></article>`;
  }).join('') || '<div class="item"><h2>Every upcoming shift is covered</h2><p class="soft">Open shifts show up here as soon as you add one.</p></div>'}`;
}

function ask(r) {
  const p = P(r.pid), s = r.sid && shift(r.sid), who = r.type === 'claim' ? r.pid : r.to;
  const title = r.type === 'leave' ? `${p.name} wants time off` : r.type === 'claim' ? `${p.name} wants this shift` : `${p.name} wants to pass a shift to ${P(r.to).name}`;
  const hit = r.type === 'leave' ? db.shifts.filter(x => x.pid === r.pid && x.date >= r.from && x.date <= r.to).length : 0, notes = s ? R.checks(db, s, who) : [];
  return `<div class="item"><div class="row"><div><h3>${esc(title)}</h3><p class="soft">${r.type === 'leave' ? long(r.from) + ' to ' + long(r.to) : s ? esc(s.role) + ', ' + esc(siteName(s.site)) + '. ' + when(s) : ''}${r.note ? '. ' + esc(r.note) : ''}</p>${r.type === 'claim' ? `<p class="small">${kept(p)}${p.network ? ', trusted network' : ''}</p>` : ''}${r.type === 'leave' ? `<p class="small">Uses ${esc(r.days)} of ${R.leaveLeft(db, p, r.from.slice(0, 4))} days left</p>` : ''}${hit ? `<p class="small amber">${hit} shift${hit > 1 ? 's' : ''} will become open</p>` : ''}${notes.map(c => `<p class="small ${c.stop ? 'red' : 'amber'}">${esc(c.m)}</p>`).join('')}</div><div class="row"><button data-a="no" data-id="${esc(r.id)}">Decline</button><button class="main" data-a="yes" data-id="${esc(r.id)}">Approve</button></div></div></div>`;
}
const asks = () => `<div class="head"><div><h1>Requests</h1><p class="soft">Nothing changes on the rota until you approve it.</p></div></div>${waiting().map(ask).join('') || '<div class="item"><h2>Nothing waiting</h2></div>'}`;

const timeRows = () => db.punches.map(p => ({ p, s: shift(p.sid) })).filter(x => x.s && here(x.s) && R.inWeek(x.s, ui.week)).sort((a, b) => a.p.in - b.p.in);
function time() {
  const rows = timeRows(), left = rows.filter(x => !x.p.ok && x.p.out != null).length, sum = rows.filter(x => x.p.ok).reduce((n, x) => n + (R.worked(x.s, x.p) || 0), 0);
  return `<div class="head"><div><h1>Timesheets</h1><p class="soft">${short(ui.week)} to ${short(R.add(ui.week, 6))}. ${hrs(sum / 60)} approved, ${left} to check.</p></div><div class="row">${siteSelect()}${weekNav()}<button data-a="csv"${rows.some(x => x.p.ok) ? '' : ' disabled'}>Copy for payroll</button><button class="main" data-a="okall"${left ? '' : ' disabled'}>Approve all ${left || ''}</button></div></div>
  ${rows.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Name</th><th>Shift</th><th>Clocked in</th><th>Clocked out</th><th>Paid</th><th>Against rota</th><th>Status</th></tr></thead><tbody>${rows.map(({ p, s }) => { const w = R.worked(s, p), v = w == null ? 0 : w - R.paidMins(s), n = esc(P(p.pid)?.name), f = (k, l) => p[k] == null ? 'Still working' : p.ok ? R.clock(p[k]) : `<input type="time" style="width:120px" id="${k}-${esc(p.id)}" data-c="punch" data-k="${k}" data-id="${esc(p.id)}" value="${R.clock(p[k])}" aria-label="${l}, ${n}">`;
    return `<tr><td data-l="Name"><b>${n}</b></td><td data-l="Shift"><span>${long(s.date)}<br><span class="small soft">${s.start} to ${s.end}, ${esc(s.role)}</span></span></td><td data-l="Clocked in">${f('in', 'Clocked in')}</td><td data-l="Clocked out">${f('out', 'Clocked out')}</td><td data-l="Paid">${w == null ? '' : hrs(w / 60)}</td><td data-l="Against rota"><span class="${Math.abs(v) >= 10 ? 'amber' : 'soft'}">${w == null ? '' : v ? (v > 0 ? '+' : '−') + Math.abs(v) + ' min' : 'Same'}</span></td><td data-l="Status">${p.out == null ? 'On shift' : `<button data-a="ok" data-id="${esc(p.id)}">${p.ok ? 'Reopen' : 'Approve'}</button>`}</td></tr>`; }).join('')}</tbody></table></div>` : '<div class="item"><h2>No clock-ins this week</h2><p class="soft">Staff clock in from their own view.</p></div>'}`;
}

const team = () => `<div class="head"><h1>Staff</h1><div class="row"><button data-a="groups">Groups</button>${db.me.role === 'owner' ? '<button data-a="upload" data-v="staff">Upload staff list</button>' : ''}<button class="main" data-a="person">Add person</button></div></div>${[[false, '']].map(([net]) => `<div class="scroll"><table class="stack"><thead><tr><th>Name</th><th>Skills</th><th>${net ? 'Vouched for by' : 'Sites'}</th><th>Pay</th><th>Record</th><th></th></tr></thead><tbody>${db.people.filter(p => !!p.network === net).map(p => `<tr><td data-l="Name"><span><b>${esc(p.name)}</b>${(g => g ? `<br><span class="small soft">${esc(g)}</span>` : '')(db.groups.filter(g => g.people.includes(p.id)).map(g => g.name).join(', '))}</span></td><td data-l="Skills">${esc(p.roles.join(', '))}</td><td data-l="${net ? 'Vouched by' : 'Sites'}">${esc(net ? p.by : p.sites.map(siteName).join(', '))}</td><td data-l="Pay">${gbp(p.rate, 2)} an hour</td><td data-l="Record">${kept(p)}</td><td data-l="Change"><span class="row"><button data-a="person" data-id="${esc(p.id)}">Edit</button><button data-a="record" data-id="${esc(p.id)}">Details</button></span></td></tr>`).join('')}</tbody></table></div>`).join('')}`;

function report() {
  const sites = db.sites.filter(s => ui.site === 'all' || s.id === ui.site).map(x => { const t = R.totals(db, db.shifts.filter(s => s.site === x.id && R.inWeek(s, ui.week))), sales = D.reduce((n, _, i) => n + (+db.sales[x.id + '|' + R.add(ui.week, i)] || 0), 0); return { ...x, ...t, sales, pct: sales ? t.cost / sales * 100 : 0 }; }), top = Math.max(1, ...sites.map(s => s.pct));
  const people = db.people.filter(p => !p.network && (ui.site === 'all' || p.sites.includes(ui.site)));
  return `<div class="head"><div><h1>Reports</h1><p class="soft">${short(ui.week)} to ${short(R.add(ui.week, 6))}</p></div><div class="row">${siteSelect()}${weekNav()}</div></div><div class="item"><h2>Wages as a share of forecast sales</h2>${sites.map(s => `<div class="barrow"><b>${esc(s.name)}</b><div class="track"><i style="width:${s.pct / top * 100}%"></i></div><span>${s.sales ? Math.round(s.pct) + '%' : 'No forecast'}<small class="soft">${gbp(s.cost)} of ${gbp(s.sales)}, ${hrs(s.hours)}</small></span></div>`).join('')}</div>
  <h2 style="margin:22px 0 10px">Hours against contract</h2><div class="scroll"><table class="stack"><thead><tr><th>Name</th><th>Contract</th><th>Rostered, all sites</th><th>Difference</th><th>Approved hours</th><th>Holiday left</th></tr></thead><tbody>${people.map(p => { const h = R.weekHours(db, p.id, ui.week), v = h - p.contract, w = db.punches.filter(x => x.pid === p.id && x.ok && shift(x.sid) && R.inWeek(shift(x.sid), ui.week)).reduce((n, x) => n + (R.worked(shift(x.sid), x) || 0), 0) / 60; return `<tr><td data-l="Name"><b>${esc(p.name)}</b></td><td data-l="Contract">${hrs(p.contract)}</td><td data-l="Rostered">${hrs(h)}</td><td data-l="Difference" class="${Math.abs(v) > 4 ? 'amber' : ''}">${v > 0 ? '+' : v < 0 ? '−' : ''}${hrs(Math.abs(v))}</td><td data-l="Approved">${hrs(w)}</td><td data-l="Holiday left">${R.leaveLeft(db, p, ui.week.slice(0, 4))} days</td></tr>`; }).join('')}</tbody></table></div>`;
}
const news = () => `<div class="head"><div><h1>News</h1><p class="soft">Staff see this at the top of their shifts.</p></div></div><form class="item" id="newsForm"><div class="two"><label>Who sees it<select id="nsite">${db.me.role === 'owner' ? opt('all', 'All sites') : ''}${db.sites.map(s => opt(s.id, s.name)).join('')}</select></label></div><label>Message<textarea id="ntext" rows="3" maxlength="400" required></textarea></label><div><button class="main">Post</button></div></form>${[...db.news].reverse().map(n => `<div class="item"><div class="row"><div><p>${esc(n.text)}</p><p class="small soft">${n.site === 'all' ? 'All sites' : esc(siteName(n.site))}, ${long(n.date)}</p></div>${n.site !== 'all' || db.me.role === 'owner' ? `<button data-a="unpost" data-id="${esc(n.id)}">Remove</button>` : ''}</div></div>`).join('')}`;

/* Staff */
function staffView() {
  const me = P(ui.me); if (!me) return '<div class="phone"><div class="item"><h2>No staff record yet</h2><p class="soft">Ask the owner to link your login to your name.</p></div></div>'; const mine = db.shifts.filter(s => s.pid === me.id && s.live && R.span(s)[1] >= nowMin() - 60).sort((a, b) => R.span(a)[0] - R.span(b)[0]);
  const on = db.punches.find(p => p.pid === me.id && p.out == null), pick = db.shifts.filter(s => s.date >= today() && R.span(s)[0] > nowMin() && R.canClaim(db, s, me.id)).sort((a, b) => R.span(a)[0] - R.span(b)[0]);
  const body = {
    me: myDetails,
    mine: () => (me.network ? [] : db.news.filter(n => n.site === 'all' || me.sites.includes(n.site)).slice(-2).reverse()).map(n => `<div class="item"><p>${esc(n.text)}</p><p class="small soft">${long(n.date)}</p></div>`).join('') + db.requests.filter(r => r.type === 'handover' && r.st === 'asked' && r.to === me.id && shift(r.sid)).map(r => `<article class="item"><h3>${esc(P(r.pid).name)} asks you to take a shift</h3><p>${when(shift(r.sid))}<br>${esc(shift(r.sid).role)}, ${esc(siteName(shift(r.sid).site))}</p><div class="acts"><button class="main" data-a="take" data-id="${esc(r.id)}">Yes, I can</button><button data-a="refuse" data-id="${esc(r.id)}">No thanks</button></div></article>`).join('')
      + (mine.map(s => { const p = db.punches.find(x => x.sid === s.id), out = db.requests.find(r => r.type === 'handover' && r.sid === s.id && ['asked', 'pending'].includes(r.st)), now = nowMin() >= R.span(s)[0] - 60 && nowMin() < R.span(s)[1] || p && p === on; return `<article class="item ${now ? 'now' : ''}"><h3>${long(s.date)}</h3><p>${s.start} to ${s.end}, ${s.brk || 0} min break<br>${esc(s.role)}, ${esc(siteName(s.site))}</p>${s.note ? `<p class="small">${esc(s.note)}</p>` : ''}<div class="acts">${now && !p && !on ? `<button data-a="in" data-id="${esc(s.id)}">Clock in</button>` : ''}${p && p.out == null ? `<p>Clocked in at ${R.clock(p.in)}</p><button data-a="out" data-id="${esc(p.id)}">Clock out</button>` : p ? `<p>Worked ${R.clock(p.in)} to ${R.clock(p.out)}</p>` : ''}${p || R.span(s)[0] <= nowMin() ? '' : out ? `<p class="small">Waiting for ${out.st === 'asked' ? esc(P(out.to).name) : 'your manager'}</p>` : `<button data-a="pass" data-id="${esc(s.id)}">Ask someone to take it</button>`}</div></article>`; }).join('') || '<div class="item"><h3>No shifts coming up</h3><p class="soft">See what you can pick up.</p></div>'),
    pick: () => pick.map(s => { const sent = db.requests.some(r => r.type === 'claim' && r.sid === s.id && r.pid === me.id && r.st === 'pending'); return `<article class="item"><h3>${long(s.date)}</h3><p>${s.start} to ${s.end}<br>${esc(s.role)}, ${esc(siteName(s.site))}<br>About ${gbp(R.paidMins(s) / 60 * me.rate, 2)} before tax</p>${R.checks(db, s, me.id).map(c => `<p class="small amber">${esc(c.m)}</p>`).join('')}<div class="acts">${sent ? '<p class="small">Sent. Waiting for the manager.</p>' : `<button class="main" data-a="claim" data-id="${esc(s.id)}">I can work this</button>`}</div></article>`; }).join('') || '<div class="item"><h3>Nothing to pick up right now</h3></div>',
    off: () => `<form class="item" id="leave"><h3>Ask for time off</h3>${me.network ? '' : `<p class="soft">${R.leaveLeft(db, me, today().slice(0, 4))} holiday days left this year</p>`}<div class="two"><label>First day<input type="date" id="lf" required min="${today()}"></label><label>Last day<input type="date" id="lt" required min="${today()}"></label></div><label>Holiday days to use<input type="number" id="ld" min="0" max="60" step="0.5" value="1" required></label><label>Reason (optional)<input id="ln" maxlength="80"></label><button class="main">Send request</button></form>${db.requests.filter(r => r.type === 'leave' && r.pid === me.id).map(r => `<div class="item"><b>${long(r.from)} to ${long(r.to)}</b><p class="soft">${{ pending: 'Waiting for your manager', approved: 'Approved', no: 'Declined', closed: 'Closed' }[r.st]}</p></div>`).join('')}<div class="item"><h3>Days I usually cannot work</h3><div class="row">${D.map((d, i) => `<label class="tick"><input type="checkbox" id="off${i}" data-c="off" data-v="${i}"${me.off.includes(i) ? ' checked' : ''}>${d}</label>`).join('')}</div></div>`
  };
  return `<div class="phone"><h1>Hello ${esc(me.name.split(' ')[0])}</h1><div class="tabs">${[['mine', 'My shifts'], ['pick', 'Pick up' + (pick.length ? ` (${pick.length})` : '')], ['off', 'Time off'], ['me', 'My details']].map(([k, t]) => `<button data-a="tab" data-v="${k}" aria-pressed="${ui.tab === k}">${t}</button>`).join('')}</div>${body[ui.tab]()}</div>`;
}

/* Sales, employee records and payroll */
const loading = '<div class="item"><p class="soft">Loading</p></div>';
// Fetches something once, then draws again. Asked for afresh when anything changes.
function load(what, path, put) { if (asked === what) return; asked = what; const mine = db.me.email; call(path).then(v => { if (db?.me.email === mine) put(v); }, e => { if (db) toast(e.message); }).finally(() => { asked = ''; if (db && !dirty) draw(); }); }
const getRecs = () => { if (!recs) load('recs', '/api/records', v => { recs = v; }); return recs; };
function sales() {
  const sites = db.sites.filter(s => ui.site === 'all' || s.id === ui.site), days = D.map((_, i) => R.add(ui.week, i)), v = (o, s, d) => o[s + '|' + d] ?? '';
  const box = (k, o, s, d) => `<input type="number" inputmode="decimal" min="0" max="1000000" step="0.01" data-k="${k}" data-site="${esc(s.id)}" data-d="${d}" value="${esc(v(o, s.id, d))}" aria-label="${k === 'forecast' ? 'Forecast' : 'Actual'}, ${esc(s.name)}, ${long(d)}">`;
  return `<div class="head"><div><h1>Sales</h1><p class="soft">${short(ui.week)} to ${short(R.add(ui.week, 6))}. Wages on the rota are measured against these.</p></div><div class="row">${siteSelect()}${weekNav()}<button data-a="upload" data-v="sales">Upload or paste sales</button></div></div>
  <form id="salesForm">${sites.map(s => { const sum = o => days.reduce((n, d) => n + (+v(o, s.id, d) || 0), 0), f = sum(db.sales), a = sum(db.actual), w = R.totals(db, db.shifts.filter(x => x.site === s.id && R.inWeek(x, ui.week))).cost; return `<section class="item"><h2>${esc(s.name)}</h2><p class="soft">Forecast ${gbp(f)}, actual ${gbp(a)}, wages on the rota ${gbp(w)}${f ? `, ${Math.round(w / f * 100)}% of forecast` : ''}. Target ${esc(db.target[s.id])}%.</p><table class="salesgrid"><thead><tr><th>Day</th><th>Forecast (£)</th><th>Actual (£)</th></tr></thead><tbody>${days.map(d => `<tr><td>${long(d)}</td><td>${box('forecast', db.sales, s, d)}</td><td>${box('actual', db.actual, s, d)}</td></tr>`).join('')}</tbody></table></section>`; }).join('')}<div class="row"><button class="main">Save sales</button></div></form>`;
}
const stampText = t => new Date(t).toLocaleString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
function employees() {
  const v = getRecs(); if (!v) return loading; const ready = v.people.filter(p => !p.missing.length).length;
  return `<section class="item"><div class="row"><div><h2>Employee details</h2><p class="soft">${ready} of ${v.people.length} have everything payroll needs</p></div><div class="row"><a class="btn" href="/staff-template.csv" download>Blank template</a><button class="main" data-a="upload" data-v="staff">Upload staff list</button></div></div><table class="stack"><thead><tr><th>Name</th><th>Payroll details</th><th>Documents</th><th></th></tr></thead><tbody>${v.people.map(p => `<tr><td data-l="Name"><b>${esc(p.name)}</b></td><td data-l="Payroll details"><span class="${p.missing.length ? 'amber' : ''}">${p.missing.length ? (p.missing.length > 3 ? p.missing.length + ' things missing' : 'Missing: ' + esc(p.missing.join(', '))) : 'Complete'}</span></td><td data-l="Documents">${esc(p.docs.join(', ')) || 'None'}</td><td data-l="Open"><button data-a="record" data-id="${esc(p.id)}">Open</button></td></tr>`).join('')}</tbody></table></section>`;
}
const uk = d => d.split('-').reverse().join('/');
const SPANS = { last: ['Last month', () => { const e = R.add(today().slice(0, 8) + '01', -1); return [e.slice(0, 8) + '01', e]; }], month: ['This month', () => { const f = today().slice(0, 8) + '01'; return [f, R.add(R.add(f, 31).slice(0, 8) + '01', -1)]; }], week: ['Last week', () => { const m = R.monday(today()); return [R.add(m, -7), R.add(m, -1)]; }], four: ['Last 4 weeks', () => { const m = R.monday(today()); return [R.add(m, -28), R.add(m, -1)]; }] };
function payroll() {
  if (!ui.from || !ui.to) [ui.from, ui.to] = SPANS.last[1](); if (ui.psite && ui.psite !== 'all' && !mySite(ui.psite)) ui.psite = 'all'; const q = `from=${ui.from}&to=${ui.to}&site=${encodeURIComponent(ui.psite || 'all')}`; if (pay?.q !== q) load('pay' + q, '/api/payroll?' + q, v => { pay = { q, ...v }; });
  const v = pay?.q === q && pay, sum = (l, k) => l.reduce((n, x) => n + x[k], 0), list = l => l.map(x => `${esc(x.name)} (${x.n})`).join(', '), file = (k, t, d, main) => `<div class="line"><span><b>${t}</b><small>${d}</small></span><a class="btn${main ? ' main' : ''}" href="/api/payroll.csv?kind=${k}&${q}" download>Download</a></div>`;
  const top = `<section class="item noprint"><h2>Payroll</h2><form id="payForm"><div class="row">${Object.entries(SPANS).map(([k, [t, f]]) => `<button type="button" data-a="span" data-v="${k}" aria-pressed="${f().join() === ui.from + ',' + ui.to}">${t}</button>`).join('')}</div><div class="oneline"><label>First day<input type="date" id="pfrom" required value="${ui.from}"></label><label>Last day<input type="date" id="pto" required value="${ui.to}"></label><label>Site<select id="psitepick">${opt('all', 'All sites')}${db.sites.map(s => opt(s.id, s.name, s.id === ui.psite)).join('')}</select></label><button>Show</button></div></form></section>`;
  if (!v) return top + loading; const worked = v.people.filter(p => p.lines.length), off = v.people.filter(p => p.leave.length), fresh = v.people.filter(p => p.starter), gaps = v.people.filter(p => p.missing.length);
  const check = [v.waiting.length && `Clock-ins not approved, so not in these totals: ${list(v.waiting)}`, v.forgot.length && `Shifts with no clock-in, so not in these totals: ${list(v.forgot)}`, gaps.length && `Payroll details missing: ${gaps.map(p => esc(p.name)).join(', ')}`].filter(Boolean);
  return top + `<section class="item report"><div class="row"><div><h2>Payroll report</h2><p class="soft">${esc(db.me.company)}, ${ui.psite && ui.psite !== 'all' ? esc(siteName(ui.psite)) : 'all sites'}. ${uk(v.from)} to ${uk(v.to)}</p></div><div class="row noprint"><button data-a="print">Print or save as PDF</button><a class="btn main" href="/api/payroll.csv?kind=report&${q}" download>Download CSV</a></div></div>
  <div class="sums"><div><small>Pay before tax</small><b>${gbp(sum(worked, 'gross'), 2)}</b></div><div><small>Approved hours</small><b>${hrs(sum(worked, 'hours'))}</b></div><div><small>People paid</small><b>${worked.length}</b></div><div><small>New starters</small><b>${fresh.length}</b></div></div>
  ${check.length ? `<div class="checks"><h3>Check before you send</h3><ul>${check.map(x => `<li>${x}</li>`).join('')}</ul></div>` : ''}
  ${worked.length ? `<h3>Pay by person</h3><table class="stack"><thead><tr><th>Name</th><th>Site</th><th class="num">Hours</th><th class="num">Hourly pay</th><th class="num">Pay before tax</th></tr></thead><tbody>${worked.map(p => `<tr><td data-l="Name"><span><b>${esc(p.name)}</b>${p.works ? `<br><small class="soft">Works number ${esc(p.works)}</small>` : ''}</span></td><td data-l="Site"><span>${p.lines.map(l => esc(l.site) + (p.lines.length > 1 ? ', ' + hrs(l.hours) : '')).join('<br>')}</span></td><td data-l="Hours" class="num">${p.hours.toFixed(2)}</td><td data-l="Hourly pay" class="num">${gbp(p.rate, 2)}</td><td data-l="Before tax" class="num">${gbp(p.gross, 2)}</td></tr>`).join('')}<tr class="total"><td data-l="Total"><b>Total</b></td><td data-l="Site"></td><td data-l="Hours" class="num"><b>${sum(worked, 'hours').toFixed(2)}</b></td><td data-l="Hourly pay"></td><td data-l="Before tax" class="num"><b>${gbp(sum(worked, 'gross'), 2)}</b></td></tr></tbody></table>` : '<p>No approved hours in these dates.</p>'}
  ${v.sites.length > 1 ? `<h3>Pay by site</h3>${v.sites.map(s => `<div class="line"><span>${esc(s.name)}</span><span>${s.hours.toFixed(2)}h</span><b>${gbp(s.gross, 2)}</b></div>`).join('')}` : ''}
  <h3>Holiday to pay</h3>${off.length ? off.flatMap(p => p.leave.map(l => `<div class="line"><span>${esc(p.name)}<small>${uk(l.from)} to ${uk(l.to)}${l.over ? '. Runs outside these dates, so check which days to pay now' : ''}</small></span><b>${l.days} day${l.days === 1 ? '' : 's'}</b></div>`)).join('') : '<p class="soft">None approved in these dates</p>'}
  <h3>New starters</h3>${fresh.length ? fresh.map(p => `<div class="line"><span>${esc(p.name)}</span><span>Started ${uk(p.start)}</span></div>`).join('') : '<p class="soft">None with a start date in these dates</p>'}
  <p class="small soft">Pay before tax is approved hours at each person’s current hourly pay. It leaves out holiday pay, tax, National Insurance and pension.</p></section>
  <section class="item noprint"><h2>Files for BrightPay</h2><p class="soft">Your accountant picks each file on BrightPay’s import screen and presses Match Header Row.</p>${file('hours', 'Hours', 'Every pay run. In BrightPay: Import Hourly Payments', true)}${fresh.length ? file('starters', 'New starters', `${s1(fresh.length, 'person').replace('persons', 'people')}. In BrightPay: Import/Update Employees`) : ''}${file('shifts', 'Shift detail', 'Every approved shift, if they have a question')}${file('everyone', 'All employees', 'First set-up only. Using it later could overwrite tax codes in BrightPay')}<p class="small soft" style="margin-top:10px">These hold NI numbers, and the employee files hold bank details. Send them securely, not by plain email.</p></section>`;
}
function myDetails() {
  if (!own) { load('own', '/api/record', v => { own = v; }); return loading; }
  const f = (list, o) => list.filter(x => o[x[0]] != null).map(([k, l, t]) => `<div class="line"><span>${l}</span><b class="long">${esc(t[0] === Fields.date ? o[k].split('-').reverse().join('/') : ['account', 'sort'].includes(k) ? '•••• ' + o[k].slice(-4) : o[k])}</b></div>`).join('');
  return `<div class="item"><h3>My documents</h3>${own.docs.map(docRow).join('') || '<p class="soft">Nothing here yet. Your P60 will show here when your employer adds it.</p>'}</div><div class="item"><h3>What we hold about you</h3>${f(Fields.CONTACT, own.contact) + f(Fields.payroll, own.payroll) || '<p class="soft">Nothing yet</p>'}<p class="small soft" style="margin-top:12px">Something wrong? Tell your manager.</p></div>`;
}
const docRow = d => `<div class="line"><span><b>${esc(d.kind)}</b><small class="long">${esc(d.name)}, ${stampText(d.at)}</small></span><span class="row"><a class="btn" href="/api/doc?id=${encodeURIComponent(d.id)}" download>Download</a>${db.me.role === 'owner' && ui.mode !== 'staff' ? `<button type="button" class="bad" data-a="deldoc" data-id="${esc(d.id)}">Delete</button>` : ''}</span></div>`;
const boxes = (n, list, o) => `<div class="two">${list.map(([k, l, t, kind]) => `<label>${l}${t[2] ? `<select name="${n}.${k}">${opt('', 'Not set', o[k] == null)}${t[2].map(x => opt(x, x, o[k] === x)).join('')}</select>` : `<input name="${n}.${k}" type="${kind || 'text'}" autocomplete="off" maxlength="200" value="${esc(o[k])}">`}</label>`).join('')}</div>`;
const NOTES = { 'From their P45': 'Copy these from the P45 so their tax starts right. Use it only if they left that job in this tax year.', 'Tax and National Insurance': 'The declaration comes from the starter checklist, if they have no P45. A is first job this tax year, B is now their only job, C is they have another job or pension.' };
async function recordDlg(id) {
  let v; try { v = await call('/api/record?id=' + encodeURIComponent(id)); } catch (e) { return toast(e.message); } edit = v;
  openDlg(head(v.name) + `<form id="recordForm"><fieldset><legend>Contact</legend>${boxes('contact', Fields.CONTACT, v.contact)}</fieldset>${v.payroll && db.me.role === 'owner' ? Fields.PAYROLL.map(([t, l]) => `<fieldset><legend>${t}</legend>${NOTES[t] ? `<p class="small soft">${NOTES[t]}</p>` : ''}${boxes('payroll', l, v.payroll)}</fieldset>`).join('') : ''}<p class="answer red small" role="alert"></p><div class="row"><button class="main">Save details</button></div></form>${db.me.role === 'owner' ? `<form id="docForm" class="docs"><h3>Documents</h3><div id="docs">${docList(v.docs)}</div><div class="oneline"><label>Kind<select id="dkind">${Fields.KINDS.map(k => opt(k, k)).join('')}</select></label><label>PDF, JPG or PNG, up to 5 MB<input type="file" id="dfile" accept=".pdf,.jpg,.jpeg,.png" required></label><button>Add document</button></div><p id="dmsg" class="small" aria-live="polite"></p><p class="small soft">They can see and download their own. The app keeps a P45 but does not read it, so type its figures in above. A P60 is for them to keep, and does not feed payroll.</p></form>` : ''}`);
}
const docList = l => l.map(docRow).join('') || '<p class="soft">None yet</p>';
async function docsAgain(m) { recs = null; edit.docs = (await call('/api/record?id=' + encodeURIComponent(edit.id))).docs; $('#docs').innerHTML = docList(edit.docs); $('#dmsg').textContent = m; }
/* Upload a file or paste cells. Checks first, saves on the second press. */
const UP = { staff: ['Upload staff list', 'importStaff', 'One row per person. Someone already on the rota with the same name is updated, and blank cells change nothing.'], sales: ['Upload or paste sales', 'importSales', 'One row per day. Days you leave out are not changed.'] };
function uploadDlg(k) {
  edit = { up: k };
  openDlg(head(UP[k][0]) + `<form id="upForm"><p class="soft">${UP[k][2]} <a href="/${k}-template.csv" download>Get the blank template</a></p>${k === 'sales' ? `<div class="two"><label>Which site<select id="usite">${opt('', 'The file says which site')}${db.sites.map(s => opt(s.id, s.name, s.id === ui.site)).join('')}</select></label><label>If it only says Sales<select id="ukind">${opt('actual', 'It is actual sales')}${opt('forecast', 'It is the forecast')}</select></label></div><label>CSV, Excel, PDF or photos<input type="file" id="ufile" multiple accept=".csv,.tsv,.txt,.xlsx,.pdf,image/*"></label><p class="small soft">Till reports, screenshots and photos all work. Pick several at once if you like. They are read on this device and not kept.</p>` : `<label>CSV or Excel file<input type="file" id="ufile" accept=".csv,.tsv,.txt,.xlsx"></label>`}<label>Or copy the cells from Google Sheets or Excel and paste them here, headings too<textarea id="utext" rows="4"></textarea></label><div id="ufound" aria-live="polite"></div><p class="answer red small" role="alert"></p><div class="row"><button class="main" id="ubtn">Check it</button></div></form>`);
}
/* Files are read here first. Spreadsheets go in the box, then the usual check. PDFs and photos open a list to check by eye. */
async function readFiles(files) {
  const mine = edit, open = () => $('#dlg').open && edit === mine, say = m => { if (open()) $('#ufound').innerHTML = `<p class="soft">${esc(m)}</p>`; }; unready(); $('.answer').textContent = ''; if (busy) return; busy = true; $('#ubtn').disabled = true;
  const o = { today: today(), week: ui.week, sites: db.sites, site: $('#usite')?.value || '', kind: $('#ukind')?.value }, rows = [], pics = [], text = [], bad = []; let csv = null, sheets = 0;
  try {
    for (const f of files.slice(0, 20)) { say('Reading ' + f.name); try { const v = await Reader.read(f, say); if (v.csv != null) { csv = v.csv; sheets++; } else { const l = ReadSales.parse(v.lines, o); rows.push(...l.map(r => ({ ...r, from: f.name }))); pics.push(...v.pics); text.push(...v.lines.map(x => x.text.trim())); if (!l.length) bad.push(f.name + ': no sales figures found'); bad.push(...ReadSales.doubts(v.lines, l, o).map(x => f.name + ': ' + x)); } } catch (e) { bad.push(f.name + ': ' + e.message); } if (!open()) return; }
    if (files.length > 20) bad.push('Only the first 20 files were read');
    if (sheets && files.length > 1) { say(''); $('.answer').textContent = 'Upload a spreadsheet on its own, not with other files.'; return; }
    if (sheets) { $('#utext').value = csv; $('#ufound').innerHTML = ''; } else if (edit.up !== 'sales') { say(''); $('.answer').textContent = bad.join('. ') || 'Use a CSV or Excel file'; } else checkDlg(rows, pics, text, bad);
  } finally { busy = false; if ($('#ubtn')) $('#ubtn').disabled = false; Reader.stop(); }
  if (sheets === 1 && files.length === 1 && open()) await runUpload();
}
function checkDlg(rows, pics, text, bad) {
  edit = { check: true, rows: rows.length ? rows : [{ date: '', site: db.sites.length === 1 ? db.sites[0].id : ui.site === 'all' ? '' : ui.site, forecast: null, actual: null, note: '' }], found: rows.length };
  openDlg(head('Check the figures') + `<form id="checkForm"><p>${rows.length ? `<b>${s1(rows.length, 'day')} found. Nothing is saved yet.</b> The app worked these out from the file and can get one wrong, so check each one.` : '<b>No figures found.</b> Type them in below, or try a clearer photo.'}</p>${bad.map(b => `<p class="small amber">${esc(b)}</p>`).join('')}<div id="crows"></div><div><button type="button" data-a="crow">Add a day</button></div>${pics.length ? `<details${rows.length ? '' : ' open'}><summary>See the file</summary>${pics.map(p => `<img class="seen" src="${p}" alt="The file you uploaded">`).join('')}</details>` : ''}${text.length ? `<details><summary>See the words it read</summary><pre class="small">${esc(text.join('\n').slice(0, 8000))}</pre></details>` : ''}<p class="answer red small" role="alert"></p><div class="row"><button class="main">Save sales</button></div></form>`); drawRows();
}
function drawRows() {
  $('#crows').innerHTML = edit.rows.map((r, i) => `<fieldset class="crow"><legend class="hide">Day ${i + 1}</legend><label>Day<input type="date" data-r="${i}" data-n="date" required value="${esc(r.date)}"></label><label>Site<select data-r="${i}" data-n="site" required>${opt('', 'Pick a site', !r.site)}${db.sites.map(s => opt(s.id, s.name, s.id === r.site)).join('')}</select></label>${['forecast', 'actual'].map(k => `<label>${k === 'forecast' ? 'Forecast' : 'Actual'} (£)<input type="number" inputmode="decimal" min="0" max="1000000" step="0.01" data-r="${i}" data-n="${k}" value="${esc(r[k])}"></label>`).join('')}<button type="button" data-a="uncrow" data-v="${i}" aria-label="Remove day ${i + 1}">Remove</button><p class="small amber" id="cnote${i}">${esc(rowNote(r))}</p></fieldset>`).join('');
}
// Says what needs a look, and what a save would replace.
const rowNote = r => { const had = [['forecast', db.sales], ['actual', db.actual]].filter(([k, o]) => { const v = o[r.site + '|' + r.date]; return r[k] != null && r[k] !== '' && v != null && +v !== +r[k]; }).map(([k, o]) => `Replaces the ${k} of ${gbp(+o[r.site + '|' + r.date], 2)}`); return [r.note, ...had].filter(Boolean).join('. '); };
async function saveCheck() {
  const m = $('.answer'), rows = edit.rows.filter(r => [r.forecast, r.actual].some(v => v != null && v !== '')); m.textContent = ''; if (!rows.length) { m.textContent = 'There are no figures to save'; return; }
  const seen = new Set(); for (const r of rows) { const k = r.site + r.date; if (seen.has(k)) { m.textContent = `${long(r.date)} is there twice for ${siteName(r.site)}. Remove one.`; return; } seen.add(k); }
  const to = rows.map(r => r.date).sort()[0]; if (await send('saveSales', { rows: rows.map(r => ({ site: r.site, date: r.date, ...Object.fromEntries(['forecast', 'actual'].filter(k => r[k] != null && r[k] !== '').map(k => [k, r[k]])) })) })) { ui.week = R.monday(to); ui.day = to; draw(); save(); }
}
const s1 = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
async function runUpload() {
  const k = edit.up, args = { text: $('#utext').value, site: $('#usite')?.value, kind: $('#ukind')?.value }; $('.answer').textContent = '';
  if (edit.ready) { edit.ready = false; const done = await send(UP[k][1], { ...args, commit: true }); if (!done && $('#ubtn')) $('#ubtn').textContent = 'Check it'; else if (done && k === 'sales' && edit.from) { ui.week = R.monday(edit.from); ui.day = edit.from; draw(); save(); } return; }
  if (busy) return; busy = true;
  try {
    const { result: v } = await call('/api/do', { action: UP[k][1], args }); edit.from = v.from;
    $('#ufound').innerHTML = v.badCount ? `<p class="red"><b>${s1(v.badCount, 'row')} to fix. Nothing has been saved.</b></p>${v.bad.map(b => `<p class="small">Row ${b.line}${b.name ? ', ' + esc(b.name) : ''}: ${esc(b.why)}</p>`).join('')}` : k === 'staff' ? `<p><b>${s1(v.fresh, 'new person').replace('persons', 'people')}, ${v.updated} to update.</b> Nothing is saved yet.</p>` : v.ready ? `<p><b>${s1(v.ready, 'day')} of sales, ${short(v.from)} to ${short(v.to)}.</b> ${v.replaces ? s1(v.replaces, 'day') + ' already there will change. ' : ''}Nothing is saved yet.</p>` : '<p class="amber">No sales figures found.</p>';
    edit.ready = !v.badCount && v.ready > 0; $('#ubtn').textContent = edit.ready ? 'Save them' : 'Check it';
  } catch (e) { if (db && $('.answer')) { const l = k === 'sales' && args.text ? ReadSales.parse(args.text.split(/\r?\n/).map(t => ({ text: t.replace(/"([^"]*)"/g, '$1 ').replace(/,(?!\d{3}(?!\d))|[\t;]/g, ' ') })), { today: today(), week: ui.week, sites: db.sites, site: args.site, kind: args.kind }) : []; if (l.length) checkDlg(l, [], [], []); else $('.answer').textContent = e.message; } } finally { busy = false; }
}
const unready = () => { if (edit?.ready) { edit.ready = false; $('#ufound').innerHTML = ''; } if ($('#ubtn')) $('#ubtn').textContent = 'Check it'; };

/* Dialogs */
let edit = null;
function openDlg(html) { $('#dlg').innerHTML = html; if (!$('#dlg').open) $('#dlg').showModal(); }
const head = t => `<div class="row" style="justify-content:space-between;margin-bottom:16px"><h2 id="dlgTitle">${esc(t)}</h2><button type="button" data-a="close">Close</button></div>`;
function shiftDlg(s, fresh) {
  edit = { ...s, fresh: !!fresh };
  openDlg(head(fresh ? 'Add a shift' : 'Edit shift') + `<form id="shiftForm"><div class="two"><label>Site<select id="fsite">${db.sites.map(x => opt(x.id, x.name, x.id === s.site)).join('')}</select></label><label>Role<select id="frole">${db.roles.map(x => opt(x, x, x === s.role)).join('')}</select></label></div><label>Date<input type="date" id="fdate" required value="${s.date}"></label><div class="three"><label>Start<input type="time" id="fstart" required value="${s.start}"></label><label>End<input type="time" id="fend" required value="${s.end}"></label><label>Unpaid break (min)<input type="number" id="fbrk" min="0" max="240" value="${s.brk}"></label></div><label>Who<select id="fpid"></select></label><label>Note for staff<input id="fnote" maxlength="120" value="${esc(s.note)}"></label><div id="fmsg" aria-live="polite"></div><p class="answer small red" role="alert"></p><div class="row"><button class="main" id="fsave">Save shift</button>${fresh ? '' : '<button type="button" class="bad" data-a="del">Delete shift</button>'}</div></form>`);
  who(s.pid);
}
const readShift = () => ({ id: edit.id, rev: edit.rev, live: edit.live, offer: edit.offer, site: $('#fsite').value, role: $('#frole').value, date: $('#fdate').value, start: $('#fstart').value, end: $('#fend').value, brk: Math.max(0, +$('#fbrk').value || 0), pid: $('#fpid').value || null, note: $('#fnote').value.trim() });
function who(pid = $('#fpid').value) {
  const s = readShift(), ok = s.date && s.start && s.end; if (!ok) return;
  $('#fpid').innerHTML = opt('', 'Leave open', !pid) + db.people.filter(p => p.sites.includes(s.site) || p.id === edit.pid).map(p => { const stop = R.checks(db, s, p.id).find(c => c.stop); return opt(p.id, p.name + (stop ? ': ' + stop.m : ''), p.id === pid, stop && p.id !== pid); }).join('');
  s.pid = pid || null; const c = R.checks(db, s, pid), bad = c.some(x => x.stop) || R.paidMins(s) <= 0, clocked = db.punches.some(p => p.sid === s.id);
  if (R.paidMins(s) <= 0) c.push({ stop: true, m: 'The break is as long as the shift' }); if (R.paidMins(s) + s.brk > 360 && s.brk < 20) c.push({ m: 'Over 6 hours needs a break of at least 20 minutes' });
  if (clocked) c.push({ m: 'Someone has clocked in for this shift. Only its times, role and note can change.' });
  ['#fpid', '#fsite', '#fdate'].forEach(x => { $(x).disabled = clocked; }); if ($('[data-a=del]')) $('[data-a=del]').disabled = clocked;
  $('#fmsg').innerHTML = `<p class="small soft">${hrs(R.paidMins(s) / 60)} paid${s.pid ? ', ' + gbp(R.cost(db, s), 2) : ''}${R.mins(s.end) <= R.mins(s.start) ? ', ends the next day' : ''}</p>` + c.map(x => `<p class="small ${x.stop ? 'red' : 'amber'}">${esc(x.m)}</p>`).join('');
  $('#fsave').disabled = bad;
}
function personDlg(p) {
  edit = p || { name: '', roles: [], sites: ui.site === 'all' ? [] : [ui.site], rate: 13, contract: 20, allow: 14, off: [], kept: 0, booked: 0, fresh: true };
  const ticks = (n, l, on) => l.map(([v, t]) => `<label class="tick"><input type="checkbox" name="${n}" value="${esc(v)}"${on.includes(v) ? ' checked' : ''}>${esc(t)}</label>`).join('');
  openDlg(head(p ? 'Edit ' + p.name : 'Add a person') + `<form id="personForm"><label>Name<input id="pname" required maxlength="60" value="${esc(edit.name)}"></label><fieldset><legend>Skills</legend><div class="row">${ticks('prole', db.roles.map(r => [r, r]), edit.roles)}</div></fieldset>${edit.network ? '' : `<fieldset><legend>Sites</legend><div class="row">${ticks('psite', db.sites.map(s => [s.id, s.name]), edit.sites)}</div></fieldset>`}<div class="two"><label>Hourly pay (£)<input type="number" id="prate" min="0" step="0.01" required value="${esc(edit.rate)}"></label><label>Contract hours a week<input type="number" id="phrs" min="0" max="80" step="0.5" required value="${esc(edit.contract)}"></label></div>${edit.network ? '' : `<label>Holiday days a year<input type="number" id="pallow" min="0" max="60" step="0.5" required value="${esc(edit.allow)}"></label>`}<p id="pmsg" class="answer red small" role="alert"></p><button class="main">Save person</button></form>`);
}
function groupsDlg() {
  openDlg(head('Staff groups') + `<p class="soft" style="margin-bottom:12px">Use groups to line up and filter the rota. A person can be in more than one.</p>${db.groups.map(g => `<div class="row grouprow"><span><b>${esc(g.name)}</b><br><span class="small soft">${esc(g.people.map(i => P(i)?.name).filter(Boolean).join(', ') || 'Nobody yet')}</span></span><button data-a="group" data-id="${esc(g.id)}">Edit</button></div>`).join('')}<div style="margin-top:16px"><button class="main" data-a="group">Add group</button></div>`);
}
function groupDlg(g) {
  edit = g || { name: '', people: [], fresh: true };
  openDlg(head(g ? 'Edit ' + g.name : 'Add a group') + `<form id="groupForm"><label>Name<input id="gname" required maxlength="40" value="${esc(edit.name)}"></label><fieldset><legend>Who is in it</legend><div class="two ticks">${R.sortPeople(db, db.people.filter(p => !p.network), 'name').map(p => `<label class="tick"><input type="checkbox" name="gperson" value="${esc(p.id)}"${edit.people.includes(p.id) ? ' checked' : ''}>${esc(p.name)}</label>`).join('')}</div></fieldset><p id="gmsg" class="answer red small" role="alert"></p><div class="row"><button class="main">Save group</button>${g ? '<button type="button" class="bad" data-a="delgroup">Delete group</button>' : ''}</div></form>`);
}
const entries = () => [
  ...db.people.map(p => { const s = db.shifts.filter(s => s.pid === p.id && R.span(s)[1] > nowMin()).sort((a, b) => R.span(a)[0] - R.span(b)[0])[0]; return { kind: 'person', id: p.id, title: p.name, sub: (s ? 'Next shift ' + when(s) + ', ' + siteName(s.site) : 'No shifts coming up') + (p.network ? '. Trusted network' : ''), text: [p.name, ...p.roles, ...p.sites.map(siteName), ...db.groups.filter(g => g.people.includes(p.id)).map(g => g.name), p.network ? 'trusted network' : ''].join(' ') }; }),
  ...db.sites.map(s => ({ kind: 'site', id: s.id, title: s.name, sub: 'Open this site’s rota', text: s.name + ' site' })),
  ...pages().map(([k, t]) => ({ kind: 'view', id: k, title: t, sub: 'Page', text: t }))];
function results() {
  const q = $('#q').value, l = R.find(entries(), q);
  $('#found').innerHTML = l.slice(0, 8).map(x => `<button type="button" data-a="go" data-v="${x.kind}" data-id="${esc(x.id)}"><b>${esc(x.title)}</b><span class="small soft">${esc(x.sub)}</span></button>`).join('') + (l.length > 8 ? `<p class="small soft">${l.length - 8} more. Keep typing to narrow it down.</p>` : '') || `<p class="soft">${q.trim() ? 'Nothing found' : 'Try a name, a skill, a site or a page.'}</p>`;
}
async function passDlg(s) {
  let l; try { l = await call('/api/takers?id=' + encodeURIComponent(s.id)); } catch (e) { return toast(e.message); }
  openDlg(head('Ask someone to take it') + `<p class="soft" style="margin-bottom:12px">${when(s)}. They say yes first, then your manager approves.</p><p class="answer small red" role="alert"></p><div class="acts" style="display:grid;gap:8px">${l.map(p => `<button data-a="passto" data-id="${esc(s.id)}" data-v="${esc(p.id)}">${esc(p.name)}</button>`).join('') || '<p>Nobody on your team with this skill is free. Please speak to your manager.</p>'}</div>`);
}

/* The agent link. Only founding companies have this page, and the server checks that too. */
const CANNOT = 'They cannot see or change pay, payroll details, documents, phone numbers or logins. They cannot publish a rota or touch a published shift.';
function agents() {
  const v = getRecs(); if (!v) return loading; const a = v.agents;
  return `<section class="item agents"><div class="row"><div><h2>Let AI agents in</h2><p class="soft">For Claude Code, Codex or any agent that speaks MCP. Only founding sites have this.</p></div><button role="switch" class="switch" aria-checked="${a.on}" aria-label="Let AI agents in" data-a="agentson"><i></i>${a.on ? 'On' : 'Off'}</button></div>
  <fieldset><legend>Sites they can work on</legend><div class="row">${db.sites.map(s => `<label class="tick"><input type="checkbox" name="asite" data-c="asite" value="${esc(s.id)}"${a.sites.includes(s.id) ? ' checked' : ''}>${esc(s.name)}</label>`).join('')}</div></fieldset>
  <p><b>They can</b> read, add, change and remove sales and draft shifts, and see staff names, roles and contract hours.</p><p class="soft">${CANNOT}</p></section>
  <section class="item"><div class="row"><div><h2>Keys</h2><p class="soft">One for each agent, so you can cut one off without the others. ${a.on ? '' : 'Agents are switched off, so no key works right now.'}</p></div><button data-a="newkey">Make a key</button></div>${v.keys.map(k => `<div class="line"><span><b>${esc(k.name)}</b><small>${k.used ? 'Last used ' + stampText(k.used) : 'Not used yet'}</small></span><button class="bad" data-a="dropkey" data-id="${esc(k.id)}">Remove</button></div>`).join('') || '<p class="soft">No keys yet</p>'}</section>
  <p class="soft">Everything an agent changes is listed under Sites and logins, Who changed what, with the name of its key.</p>`;
}
const saveAgents = on => { const sites = ticked('asite'); recs = null; return send('setAgents', { on, sites }).then(ok => { if (!ok) draw(); }); };
/* Settings, for the owner */
const CAN = { owner: 'Owner, everything', manager: 'Manager', staff: 'Staff' };
const DID = { saveShift: 'Saved a shift', delShift: 'Deleted a shift', copyWeek: 'Copied a week', autofill: 'Auto-filled gaps', publish: 'Published the rota', saveTemplate: 'Saved a template', useTemplate: 'Used a template', delTemplate: 'Deleted a template', offer: 'Offered a shift', answer: 'Answered a request', savePunch: 'Corrected a clock-in', okPunch: 'Checked a timesheet', okAll: 'Approved timesheets', savePerson: 'Saved a staff record', saveGroup: 'Saved a group', delGroup: 'Deleted a group', post: 'Posted news', unpost: 'Removed news', sales: 'Changed sales', target: 'Changed a wage target', claim: 'Asked for a shift', handover: 'Asked to pass on a shift', reply: 'Answered a colleague', clockIn: 'Clocked in', clockOut: 'Clocked out', leave: 'Asked for time off', daysOff: 'Changed availability', saveSite: 'Saved a site', addRole: 'Added a role', saveLogin: 'Saved a login', delLogin: 'Removed a login', saveRecord: 'Changed employee details', saveSales: 'Saved sales', importSales: 'Uploaded sales', importStaff: 'Uploaded a staff list', addDoc: 'Added a document', delDoc: 'Deleted a document', openDoc: 'Opened a document', payFile: 'Downloaded a payroll file', makeKey: 'Made an agent key', dropKey: 'Removed an agent key', setAgents: 'Changed agent access', removeSales: 'Removed sales', saveShifts: 'Saved draft shifts', removeShifts: 'Removed draft shifts' };
function settings() {
  const t = ui.set || 'staff', top = `<div class="head"><h1>Settings</h1></div><div class="tabs settabs">${[['staff', 'Employees'], ['pay', 'Payroll'], ['setup', 'Sites and logins'], ...(db.me.founding ? [['agents', 'AI agents']] : [])].map(([k, l]) => `<button data-a="set" data-v="${k}" aria-pressed="${t === k}">${l}</button>`).join('')}</div>`; if (t === 'staff') return top + employees(); if (t === 'pay') return top + payroll(); if (t === 'agents' && db.me.founding) return top + agents();
  return top + `<section class="item"><h2>Sites</h2>${db.sites.map(s => `<form class="oneline" data-f="site" data-id="${esc(s.id)}"><label>Name<input name="name" maxlength="40" required value="${esc(s.name)}"></label><label>Wage target, % of sales<input type="number" data-c="target" data-site="${esc(s.id)}" min="0" max="100" step="0.5" value="${esc(db.target[s.id])}"></label><button>Save name</button></form>`).join('')}<form class="oneline" data-f="site"><label>New site<input name="name" maxlength="40" required></label><button>Add site</button></form></section>
  <section class="item"><h2>Roles</h2><p class="soft">${esc(db.roles.join(', ')) || 'None yet'}</p><form class="oneline" data-f="role"><label>New role<input name="name" maxlength="30" required></label><button>Add role</button></form></section>
  <section class="item"><div class="row"><h2>Logins</h2><button class="main" data-a="login">Add login</button></div><table class="stack"><thead><tr><th>Email</th><th>Can do</th><th>Name</th><th></th></tr></thead><tbody>${db.members.map(m => `<tr><td data-l="Email"><b class="long">${esc(m.email)}</b></td><td data-l="Can do">${CAN[m.role]}${m.role === 'manager' ? ', ' + esc(m.sites.map(siteName).join(', ')) : ''}</td><td data-l="Name">${esc(P(m.person)?.name || 'Not on the rota')}</td><td data-l="Change"><button data-a="login" data-id="${esc(m.email)}">Edit</button></td></tr>`).join('')}</tbody></table></section>
  <section class="item"><div class="row"><h2>Who changed what</h2><button data-a="history">${history ? 'Update' : 'Show the last 100'}</button></div>${history ? history.map(h => `<div class="line"><span><b>${esc(DID[h.action] || h.action)}</b><small class="long">${esc(P(db.members.find(m => m.email === h.email)?.person)?.name || h.email)}</small></span><span>${new Date(h.at).toLocaleString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span></div>`).join('') || '<p class="soft">Nothing yet</p>' : ''}</section>`;
}
function loginDlg(m) {
  edit = m || { email: '', role: 'staff', sites: [], person: null, fresh: true }; const taken = new Set(db.members.filter(x => x !== m).map(x => x.person));
  openDlg(head(m ? 'Edit login' : 'Add a login') + `<form id="loginForm"><label>Email<input id="lemail" type="email" maxlength="200" required${m ? ' disabled' : ''} value="${esc(edit.email)}"></label><label>What they can do<select id="lrole">${Object.entries(CAN).reverse().map(([k, t]) => opt(k, t, k === edit.role)).join('')}</select></label><label>Who on the rota<select id="lperson">${opt('', 'Not on the rota', !edit.person)}${db.people.filter(p => !taken.has(p.id)).map(p => opt(p.id, p.name, p.id === edit.person)).join('')}</select></label><fieldset id="lsites"><legend>Sites they run</legend><div class="row">${db.sites.map(s => `<label class="tick"><input type="checkbox" name="lsite" value="${esc(s.id)}"${edit.sites.includes(s.id) ? ' checked' : ''}>${esc(s.name)}</label>`).join('')}</div></fieldset><p class="answer red small" role="alert"></p><div class="row"><button class="main">Save login</button>${m ? '<button type="button" class="bad" data-a="dellogin">Remove login</button>' : ''}</div></form>`); loginSites();
}
const loginSites = () => { $('#lsites').hidden = $('#lrole').value !== 'manager'; };
// Nothing can be undone once everyone shares it, so deleting asks for a second press.
const sure = b => { if (b.dataset.sure) return true; b.dataset.sure = 1; b.textContent = 'Press again to confirm'; return false; };

const act = {
  step(e) {
    const n = +e.v; if (!n) ui.day = today();
    else if (ui.span === 'day') ui.day = R.add(ui.day, n);
    else if (ui.span === 'week') ui.day = R.add(ui.week, 7 * n);
    else ui.day = n > 0 ? R.add(ui.day.slice(0, 8) + '28', 4).slice(0, 8) + '01' : R.add(ui.day.slice(0, 8) + '01', -1).slice(0, 8) + '01';
    ui.week = R.monday(ui.day); draw(); save();
  },
  openday(e) { ui.day = e.d; ui.week = R.monday(e.d); ui.span = 'day'; draw(); save(); scrollTo(0, 0); },
  more() { openDlg(head('More') + `<div class="morelist">${pages().slice(4).map(([k, t]) => `<button data-a="view" data-v="${k}">${icon(k)}${t}</button>`).join('')}</div>`); },
  search() { openDlg(head('Search') + '<form id="searchForm"><input id="q" type="search" autocomplete="off" aria-label="Search staff, skills, sites and pages"><div id="found" class="found" aria-live="polite"></div></form>'); results(); $('#q').focus(); },
  go(e) {
    if (e.v === 'view') return act.view({ v: e.id });
    const p = e.v === 'person' && P(e.id), next = p && db.shifts.filter(s => s.pid === p.id && R.span(s)[1] > nowMin()).sort((a, b) => R.span(a)[0] - R.span(b)[0])[0];
    if (!p) ui.site = e.id;
    else {
      if (next) { ui.day = next.date; ui.week = R.monday(next.date); }
      if (ui.site !== 'all' && !(next ? next.site === ui.site : p.sites.includes(ui.site))) ui.site = next?.site || p.sites[0] || 'all';
      if (ui.by === 'role') ui.by = 'person'; mark = p.id;
    }
    ui.only = ''; ui.span = 'week'; act.view({ v: 'rota' });
    const at = $('.mark'); if (at) at.scrollIntoView({ block: 'center' }); else if (p) toast(p.name + ' has no shifts to show'); mark = null;
  },
  groups() { groupsDlg(); }, group(e) { groupDlg(db.groups.find(g => g.id === e.id)); },
  delgroup(e, b) { if (sure(b)) send('delGroup', { id: edit.id }); },
  todo(e) { ui.site = 'all'; ui.only = ''; act.view(e); },
  crow() { edit.rows.push({ ...edit.rows.at(-1), date: edit.rows.at(-1)?.date ? R.add(edit.rows.at(-1).date, 1) : '', site: edit.rows.at(-1)?.site || '', forecast: null, actual: null, note: '' }); drawRows(); }, uncrow(e) { edit.rows.splice(+e.v, 1); drawRows(); },
  span(e) { [ui.from, ui.to] = SPANS[e.v][1](); draw(); save(); }, print() { window.print(); },
  set(e) { ui.set = e.v; draw(); save(); }, record(e) { recordDlg(e.id); }, upload(e) { uploadDlg(e.v); },
  async deldoc(e, b) { if (!sure(b)) return; try { await docsAgain((await call('/api/do', { action: 'delDoc', args: { id: e.id } })).message); } catch (x) { $('#dmsg').textContent = x.message; } },
  newkey() { openDlg(head('Make a key for your agent') + '<form id="keyForm"><label>What is it for<input id="kname" maxlength="40" required placeholder="Claude Code"></label><p class="answer red small" role="alert"></p><button class="main">Make key</button></form>'); },
  agentson(e, b) { saveAgents(b.getAttribute('aria-checked') !== 'true'); },
  async dropkey(e, b) { if (sure(b)) { recs = null; send('dropKey', { id: e.id }); } },
  login(e) { loginDlg(db.members.find(x => x.email === e.id)); }, dellogin(e, b) { if (sure(b)) send('delLogin', { email: edit.email }); },
  async history() { try { history = await call('/api/history'); draw(); } catch (x) { toast(x.message); } },
  again() { signInPage(); }, company(e) { signing(() => enter({ ...entry, company: e.id })); }, tester(e) { signing(async () => { await call('/api/test-login', { email: e.v }); $('#main').innerHTML = ''; await refresh(); }); }, async leaveApp() { try { await call('/api/logout', {}); } catch (x) { return toast(x.message); } try { localStorage.removeItem(KEY); } catch { } db = null; ui = {}; seen = ''; history = recs = own = pay = null; dirty = false; refresh().catch(() => { }); },
  view(e) { if ($('#dlg').open) $('#dlg').close(); ui.view = e.v; draw(); save(); scrollTo(0, 0); }, tab(e) { ui.tab = e.v; draw(); save(); }, mode() { ui.mode = ui.mode === 'staff' ? 'manager' : 'staff'; draw(); save(); scrollTo(0, 0); },
  week(e) { ui.week = +e.v ? R.add(ui.week, +e.v) : R.monday(today()); draw(); save(); }, close() { $('#dlg').close(); },
  new(e) { shiftDlg({ site: ui.site === 'all' ? (P(e.p)?.sites.find(mySite) || db.sites[0]?.id) : ui.site, role: P(e.p)?.roles[0] || db.roles[0], date: e.d, start: '09:00', end: '17:00', brk: 30, pid: e.p || null, note: '' }, true); },
  shift(e) { shiftDlg(shift(e.id)); },
  del(e, b) { if (sure(b)) send('delShift', { id: edit.id }); },
  copy() { send('copyWeek', { week: ui.week, site: ui.site }); },
  auto() { send('autofill', { week: ui.week, site: ui.site }); },
  templates() {
    const l = db.templates.filter(t => ui.site === 'all' || t.site === ui.site);
    openDlg(head('Week templates') + (l.map(t => `<div class="row" style="justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--line)"><span><b>${esc(t.name)}</b><br><span class="small soft">${esc(siteName(t.site))}, ${t.shifts.length} shifts</span></span><span class="row"><button data-a="usetpl" data-id="${esc(t.id)}">Use for ${short(ui.week)}</button><button class="bad" data-a="deltpl" data-id="${esc(t.id)}">Delete</button></span></div>`).join('') || '<p class="soft">None saved yet.</p>') + '<p class="answer red small" role="alert"></p>' + (ui.site === 'all' ? '<p class="small soft" style="margin-top:14px">Pick one site to save its week as a template.</p>' : `<form id="tplForm" style="margin-top:18px"><label>Save this week as<input id="tname" required maxlength="40" placeholder="Summer week"></label><div><button class="main">Save template</button></div></form>`));
  },
  usetpl(e) { send('useTemplate', { id: e.id, week: ui.week }); },
  deltpl(e, b) { if (sure(b)) send('delTemplate', { id: e.id }); },
  unpost(e, b) { if (sure(b)) send('unpost', { id: e.id }); },
  publish() { send('publish', { week: ui.week, site: ui.site }); },
  offer(e) { send('offer', { id: e.id }); },
  yes(e) { send('answer', { id: e.id, yes: true }); },
  no(e) { send('answer', { id: e.id, yes: false }); },
  ok(e) { send('okPunch', { id: e.id, ok: !db.punches.find(p => p.id === e.id).ok }); },
  okall() { send('okAll', { week: ui.week, site: ui.site }); },
  async csv() {
    const q = v => { v = String(v); if (/^[=+\-@\t]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
    const text = [['Name', 'Site', 'Role', 'Date', 'In', 'Out', 'Unpaid break', 'Paid hours', 'Hourly pay', 'Gross pay'], ...timeRows().filter(x => x.p.ok).map(({ p, s }) => { const w = R.worked(s, p) / 60, u = P(p.pid); return [u.name, siteName(s.site), s.role, s.date, R.clock(p.in), R.clock(p.out), s.brk, w.toFixed(2), u.rate.toFixed(2), (w * u.rate).toFixed(2)]; })].map(r => r.map(q).join(',')).join('\n');
    try { await navigator.clipboard.writeText(text); toast('Copied. Paste it into a spreadsheet.'); } catch { openDlg(head('Copy for payroll') + `<label>Select all and copy<textarea rows="10" readonly>${esc(text)}</textarea></label>`); }
  },
  person(e) { personDlg(P(e.id)); }, pass(e) { passDlg(shift(e.id)); },
  passto(e) { send('handover', { id: e.id, to: e.v }); },
  take(e) { send('reply', { id: e.id, yes: true }); }, refuse(e) { send('reply', { id: e.id, yes: false }); },
  claim(e) { send('claim', { id: e.id }); },
  in(e) { send('clockIn', { id: e.id }); },
  out(e) { send('clockOut', { id: e.id }); }
};
document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (!b || b.disabled) return; if (dirty && ['view', 'week', 'go', 'mode', 'leaveApp', 'upload', 'newkey', 'dropkey'].includes(b.dataset.a)) { dirty = false; return toast('You have sales you have not saved. Save them, or press again to leave them.'); } act[b.dataset.a](b.dataset, b); });
document.addEventListener('change', e => {
  const t = e.target, c = t.dataset.c;
  if (t.closest('#shiftForm')) return who(); if (t.id === 'ufile') { if (t.files.length) readFiles([...t.files]); return; } if (t.dataset.r) { const x = edit.rows[t.dataset.r]; x[t.dataset.n] = t.value; $('#cnote' + t.dataset.r).textContent = rowNote(x); return; } if (t.closest('#upForm')) return unready();
  if (c === 'site' && dirty) { dirty = false; t.value = ui.site; toast('You have sales you have not saved. Save them, or pick again to leave them.'); } else if (c === 'site') { ui.site = t.value; draw(); save(); } else if (['span', 'only', 'by', 'sort'].includes(c)) { if (c === 'span' && !R.inWeek({ date: ui.day }, ui.week)) ui.day = ui.week; ui[c] = t.value; draw(); save(); $('#' + c)?.focus(); } else if (t.id === 'lrole') loginSites();
  else if (c === 'sales' || c === 'actual') send('sales', { site: ui.site, date: t.dataset.d, k: c, value: t.value });
  else if (c === 'target') send('target', { site: t.dataset.site || ui.site, value: t.value });
  else if (c === 'off') send('daysOff', { days: [...document.querySelectorAll('[data-c=off]:checked')].map(x => +x.dataset.v) });
  else if (c === 'asite') saveAgents($('.switch').getAttribute('aria-checked') === 'true');
  else if (c === 'punch') { if (!t.value) return draw(); send('savePunch', { id: t.dataset.id, k: t.dataset.k, time: t.value }); }
});
document.addEventListener('input', e => { if (e.target.id === 'q') results(); else if (e.target.id === 'utext') unready(); else if (e.target.closest('#salesForm')) dirty = true; });
async function keepSales(rows) { dirty = false; if (!await send('saveSales', { rows })) dirty = true; }
const ticked = n => [...document.querySelectorAll(`[name=${n}]:checked`)].map(x => x.value), signing = async (fn) => { if (busy) return; busy = true; try { await fn(); } catch (x) { if ($('#smsg')) $('#smsg').textContent = x.message; } finally { busy = false; } };
document.addEventListener('submit', e => {
  e.preventDefault(); const t = e.target, f = t.id;
  if (f === 'emailForm') { const email = $('#email').value.trim(); signing(async () => { await call('/api/code', { email }); signInPage(email); }); }
  else if (f === 'codeForm') signing(() => enter({ email: t.dataset.email, code: $('#code').value }));
  else if (t.dataset.f === 'site') send('saveSite', { id: t.dataset.id, name: t.elements.name.value }); else if (t.dataset.f === 'role') send('addRole', { name: t.elements.name.value });
  else if (f === 'loginForm') send('saveLogin', { fresh: !!edit.fresh, email: $('#lemail').value, role: $('#lrole').value, person: $('#lperson').value, sites: ticked('lsite') });
  else if (f === 'shiftForm') { const s = readShift(); if (edit.fresh || !db.punches.some(p => p.sid === s.id)) { if (R.blocked(db, s, s.pid)) return who(); } send('saveShift', { fresh: edit.fresh, shift: s }); }
  else if (f === 'personForm') send('savePerson', { id: edit.id, name: $('#pname').value, roles: ticked('prole'), sites: ticked('psite'), rate: $('#prate').value, contract: $('#phrs').value, allow: $('#pallow').value });
  else if (f === 'salesForm') { const by = {}; for (const b of t.querySelectorAll('input')) if (b.value !== b.defaultValue) (by[b.dataset.site + b.dataset.d] ||= { site: b.dataset.site, date: b.dataset.d })[b.dataset.k] = b.value === '' ? null : b.value; const rows = Object.values(by); if (!rows.length) { dirty = false; return toast('Nothing changed'); } keepSales(rows); }
  else if (f === 'recordForm') { const o = { id: edit.id, contact: {} }; for (const [k, v] of new FormData(t)) { const [a, b] = k.split('.'); (o[a] ||= {})[b] = v; } recs = own = pay = null; send('saveRecord', o); }
  else if (f === 'docForm') { const d = $('#dfile').files[0], m = $('#dmsg'); if (d.size > 5e6) { m.textContent = 'That file is over 5 MB'; return; } if (busy) return; busy = true; m.textContent = 'Adding'; const rd = new FileReader(); rd.onload = async () => { try { const v = await call('/api/doc', { person: edit.id, kind: $('#dkind').value, name: d.name, data: rd.result.split(',')[1] }); await docsAgain(v.message); $('#dfile').value = ''; } catch (x) { if ($('#dmsg')) $('#dmsg').textContent = x.message; } finally { busy = false; } }; rd.onerror = () => { busy = false; m.textContent = 'That file could not be read'; }; rd.readAsDataURL(d); }
  else if (f === 'upForm') runUpload(); else if (f === 'checkForm') saveCheck();
  else if (f === 'payForm') { ui.from = $('#pfrom').value; ui.to = $('#pto').value; ui.psite = $('#psitepick').value; if (ui.from > ui.to) return toast('The last day is before the first'); draw(); save(); }
  else if (f === 'keyForm') { if (busy) return; busy = true; call('/api/do', { action: 'makeKey', args: { name: $('#kname').value } }).then(({ result: { key } }) => { openDlg(head('Your key') + `<p><b>Copy this now. It is not shown again.</b> Anyone with it can read, change and remove sales and draft shifts at the sites you ticked.${recs?.agents.on ? '' : ' It will not work until you switch agents on.'}</p><label>For Claude Code, paste this in Terminal<textarea rows="5" readonly>claude mcp add --transport http vetted-rota ${location.origin}/mcp --header "Authorization: Bearer ${esc(key)}"</textarea></label><label>For Codex, add this to the file ~/.codex/config.toml, then restart Codex<textarea rows="6" readonly>[mcp_servers.vetted-rota]
url = "${location.origin}/mcp"
http_headers = { Authorization = "Bearer ${esc(key)}" }</textarea></label><label>For any other agent, the address<input readonly value="${location.origin}/mcp"></label><label>And the key<input readonly value="${esc(key)}"></label>`); recs = null; draw(); }, x => { if ($('.answer')) $('.answer').textContent = x.message; }).finally(() => { busy = false; }); }
  else if (f === 'searchForm') $('#found button')?.click();
  else if (f === 'groupForm') send('saveGroup', { id: edit.id, name: $('#gname').value, people: ticked('gperson') });
  else if (f === 'tplForm') send('saveTemplate', { name: $('#tname').value, site: ui.site, week: ui.week });
  else if (f === 'newsForm') send('post', { site: $('#nsite').value, text: $('#ntext').value });
  else if (f === 'leave') send('leave', { from: $('#lf').value, to: $('#lt').value, days: $('#ld').value, note: $('#ln').value });
});
// Pick up other people's changes, but never while someone is typing.
setInterval(() => { if (db && !busy && !dirty && !document.hidden && !$('#dlg').open && !document.activeElement?.matches('input, textarea, select')) refresh(true).catch(() => { }); }, 10000);
refresh().catch(e => { if (db !== null) { $('#main').innerHTML = `<div class="phone"><div class="item"><h2>${esc(e.message)}</h2><p>Check your internet, then reload the page.</p></div></div>`; } });
}
