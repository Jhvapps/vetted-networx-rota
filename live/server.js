/* The web server: sign-in, one address to read from, one to change things through. */
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const R = require('../logic.js'), store = require('./store.js'), { Stop, can, view, canTake, runs } = require('./actions.js'), records = require('./records.js'), mcp = require('./mcp.js');

const FILES = { '/': ['public/index.html', 'text/html'], '/app.js': ['public/app.js', 'text/javascript'], '/reader.js': ['public/reader.js', 'text/javascript'], '/readsales.js': ['readsales.js', 'text/javascript'], '/fields.js': ['fields.js', 'text/javascript'], '/logic.js': ['../logic.js', 'text/javascript'], '/styles.css': ['../styles.css', 'text/css'], '/live.css': ['public/live.css', 'text/css'] };
// The PDF and photo readers, sent to the browser so files are read there. Only these names are served.
const KIT = [[/^\/vendor\/ocr\/(tesseract\.esm\.min\.js|worker\.min\.js)$/, 'tesseract.js/dist', 'text/javascript'], [/^\/vendor\/ocr\/(tesseract-core(?:-relaxedsimd|-simd)?-lstm\.wasm\.js)$/, 'tesseract.js-core', 'text/javascript'], [/^\/vendor\/ocr\/(eng\.traineddata\.gz)$/, '@tesseract.js-data/eng/4.0.0_best_int', 'application/octet-stream'], [/^\/vendor\/pdf\/(pdf(?:\.worker|\.renderer)?\.min\.mjs)$/, 'pdfjs-dist/legacy/build', 'text/javascript'], [/^\/vendor\/pdfwasm\/([a-z0-9_]+\.(?:wasm|js))$/, 'pdfjs-dist/wasm', null]];
const LIBS = [__dirname, path.join(__dirname, '..')].map(d => path.join(d, 'node_modules')).find(d => fs.existsSync(d)) || '';
const SAFE = { 'content-security-policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; base-uri 'none'; form-action 'self'; frame-ancestors 'none'", 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' };
const MIN = 60000, CODE_LIFE = 10 * MIN, SESSION_LIFE = 30 * 24 * 60 * MIN;

/* mail({ to, subject, text }) sends an email. secret signs the codes. clock gives the time, so tests can move it. */
function server({ data, mail, secret, vaultKey, secure = true, clock = Date.now, testMail = null, tokenFor = null, notice = '' }) {
  if (!secret || secret.length < 32) throw new Error('A secret of at least 32 characters is needed');
  const vault = records.vault(vaultKey);
  const sign = v => crypto.createHmac('sha256', secret).update(v).digest('hex'), sha = v => crypto.createHash('sha256').update(v).digest('hex'), at = ms => new Date(ms).toISOString();
  const cookie = (v, age) => `vn_rota=${v}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`;
  const post = m => Promise.resolve().then(() => mail(m)).catch(e => console.error('Email not sent:', e.message));

  async function askCode({ email }) {
    email = String(email || '').trim().toLowerCase(); if (!email || email.length > 200) throw new Stop('Type your email address');
    const code = String(crypto.randomInt(1e6)).padStart(6, '0'), now = clock();
    const send = await data.tx(async q => {
      const known = (await q('select 1 from members where email = $1 limit 1', [email])).length, n = (await q('select count(*)::int as n from login_codes where email = $1 and made > $2', [email, at(now - 60 * MIN)]))[0].n;
      if (n >= 5) return false; // counted for unknown addresses too, so the answer never shows who has a login
      await q('delete from login_codes where made < $1', [at(now - 24 * 60 * MIN)]);
      await q('insert into login_codes (email, hash, made, expires) values ($1, $2, $3, $4)', [email, sign(email + '|' + code), at(now), at(now + CODE_LIFE)]); return !!known;
    });
    if (send) post({ to: email, subject: 'Your rota sign-in code', text: `${code}\n\nIt works for 10 minutes. If you did not ask for it, ignore this email.` });
    return { ok: true };
  }
  async function signIn({ email, code, company }) {
    email = String(email || '').trim().toLowerCase(); code = String(code || '').replace(/\s/g, ''); const now = clock(), token = crypto.randomBytes(32).toString('hex');
    const ok = await data.tx(async q => {
      const c = (await q('select * from login_codes where email = $1 order by id desc limit 1 for update', [email]))[0]; if (!c || +c.expires <= now || c.tries >= 5) return false;
      const a = Buffer.from(sign(email + '|' + code)), b = Buffer.from(c.hash); if (!crypto.timingSafeEqual(a, b)) { await q('update login_codes set tries = tries + 1 where id = $1', [c.id]); return false; }
      // In more than one company: ask which, so nobody ends up working in the wrong one. The code stays good until they pick.
      const l = await q('select m.company_id, c.name from members m join companies c on c.id = m.company_id where m.email = $1 order by c.name, c.id', [email]); if (l.length > 1 && !company) return { choose: l.map(x => ({ id: x.company_id, name: x.name })) };
      const m = company ? l.find(x => x.company_id === company) : l[0]; if (!m) return false;
      await q('delete from login_codes where email = $1', [email]); return begin(q, m, email, token, now);
    });
    if (!ok) throw new Stop('That code is wrong or has run out. Ask for a new one.', 401);
    return ok.choose ? ok : { token };
  }
  // One-tap sign-in with no code. Only with invented staff: dev.js on one computer, or the locked demo, which gives everyone who taps a login the same session (tokenFor).
  async function testSignIn({ email }) {
    email = String(email || ''); const token = tokenFor ? tokenFor(email) : crypto.randomBytes(32).toString('hex');
    const ok = await data.tx(async q => { const m = (await q('select company_id from members where email = $1 order by company_id limit 1', [email]))[0]; return m ? begin(q, m, email, token, clock()) : false; });
    if (!ok) throw new Stop('That test login has been removed', 401); return { token };
  }
  async function begin(q, m, email, token, now) {
      await q('delete from sessions where expires < $1', [at(now)]);
      await q('insert into sessions (hash, company_id, email, expires) values ($1, $2, $3, $4) on conflict (hash) do update set expires = excluded.expires', [sha(token), m.company_id, email, at(now + SESSION_LIFE)]); return true;
  }
  const tokenOf = req => (/(?:^|;\s*)vn_rota=([0-9a-f]{64})(?:;|$)/.exec(req.headers.cookie || '') || [])[1];
  async function who(q, req) {
    const t = tokenOf(req), m = t && (await q('select m.*, c.name as company_name, c.founding from sessions s join members m on m.company_id = s.company_id and m.email = s.email join companies c on c.id = s.company_id where s.hash = $1 and s.expires > $2', [sha(t), at(clock())]))[0];
    if (!m) throw new Stop('Please sign in', 401);
    return { company: m.company_id, companyName: m.company_name, founding: m.founding, email: m.email, role: m.role, sites: m.sites, person: m.person_id };
  }
  async function whoAgent(q, req) {
    const key = (/^Bearer (vnr_[0-9a-f]{64})$/.exec(req.headers.authorization || '') || [])[1], k = key && (await q('update agent_keys set used = $2 where hash = $1 returning company_id, name', [records.sha(key), at(clock())]))[0]; if (!k) throw new Stop('That key does not work', 401);
    // Looked up on every request, so switching it off stops an agent at once.
    const on = (await q('select a.sites from agent_access a join companies c on c.id = a.company_id where a.company_id = $1 and a."on" and c.founding', [k.company_id]))[0]; if (!on) throw new Stop('Agent access is switched off', 403);
    return { company: k.company_id, email: 'Agent: ' + k.name, role: 'agent', person: null, sites: on.sites };
  }
  // Runs with the database limited to this person's company.
  const inside = (req, fn, change, find = who) => data.tx(async q => {
    const me = await find(q, req); if (change) await q('select 1 from companies where id = $1 for update', [me.company]); // one change at a time per company
    const nowE = Math.floor(clock() / MIN), now = store.wall(nowE), today = R.iso(Math.floor(now / 1440)); await store.become(q, me); const c = { q, me, vault, log: [], after: [], now, nowE, today, db: await store.load(q, R, now) }, out = await fn(c);
    if (c.log.length) await q('insert into changes (company_id, at, email, action, detail) values ($1, $2, $3, $4, $5)', [me.company, at(clock()), me.email, c.action || 'opened', c.log]); return out;
  });
  async function perform(req, { action, args }, find) {
    const out = [];
    const answer = await inside(req, async c => {
      const run = can(c.me, action) || records.pickAction(c.me, action); if (!run) throw new Stop('You cannot do that', 403);
      const before = store.snapshot(c.db); c.mail = (to, subject, text) => out.push({ to, subject, text });
      c.tell = (ids, subject, body) => ids.forEach(id => { const m = c.db.members.find(x => x.person === id); if (m && m.email !== c.me.email) c.mail(m.email, subject, body); });
      c.tellManagers = (site, subject, body) => { const l = c.db.members.filter(m => m.role === 'manager' && m.sites.includes(site) && m.email !== c.me.email), to = l.length ? l : c.db.members.filter(m => m.role === 'owner'); to.forEach(m => { if (m.email !== c.me.email && !out.some(o => o.to === m.email && o.subject === subject)) c.mail(m.email, subject, body); }); };
      c.action = action; const said = await run(c, args && typeof args === 'object' ? args : {}), diff = await store.save(c.q, c.me.company, before, c.db);
      for (const f of c.after) await f(); c.log.unshift(...diff); return typeof said === 'string' ? { message: said } : said;
    }, true, find);
    out.forEach(post); return answer;
  }
  const state = req => inside(req, async ({ db, me, today, now }) => ({ ...view(db, me, today), today, now }));
  const takers = (req, id) => inside(req, async ({ db, me }) => { const s = db.shifts.find(x => x.id === id && x.pid && x.pid === me.person); if (!s) throw new Stop('That is not your shift', 403); return canTake(db, s).map(p => ({ id: p.id, name: p.name })); });
  const history = req => inside(req, async ({ q, me }) => { if (me.role !== 'owner') throw new Stop('You cannot do that', 403); return q('select id::int, at, email, action, detail from changes order by id desc limit 100'); });
  // Opening a document or making the payroll file is written in the record of changes too.
  const act = (req, action, fn) => inside(req, c => { c.action = action; return fn(c); }, true);
  const file = (res, name, type, body) => { res.writeHead(200, { ...SAFE, 'content-type': type, 'content-disposition': `attachment; filename="${name}"` }); res.end(body); };
  const signOut = async req => { const t = tokenOf(req); if (t && !tokenFor) await data.tx(q => q('delete from sessions where hash = $1', [sha(t)])); };

  const body = (req, max) => new Promise((ok, no) => { let l = [], n = 0; req.on('data', d => { n += d.length; if (n > max) l = []; else l.push(d); }); req.on('end', () => { if (n > max) return no(new Stop('Too much in one go', 413)); try { const v = JSON.parse(Buffer.concat(l).toString() || '{}'); if (!v || typeof v !== 'object') throw 0; ok(v); } catch { no(new Stop('Not understood')); } }); req.on('error', no); });
  return http.createServer(async (req, res) => {
    const reply = (status, v, more = {}) => { res.writeHead(status, { ...SAFE, 'content-type': 'application/json; charset=utf-8', ...more }); res.end(JSON.stringify(v)); };
    try {
      const url = new URL(req.url, 'http://x'), p = url.pathname;
      if (req.method === 'GET') {
        if (Object.hasOwn(FILES, p)) { res.writeHead(200, { ...SAFE, 'content-type': FILES[p][1] + '; charset=utf-8' }); return res.end(fs.readFileSync(path.join(__dirname, FILES[p][0]), 'utf8') + (p === '/live.css' && notice ? `main::before{content:${JSON.stringify(notice)};display:block;padding:10px 14px;margin-bottom:16px;border-radius:10px;background:#fff3d6;color:#5c3d00;font-weight:600;font-size:15px}` : '')); }
        const kit = KIT.map(([re, dir, type]) => { const m = re.exec(p); return m && { type: type || (p.endsWith('.js') ? 'text/javascript' : 'application/wasm'), file: path.join(LIBS, dir, m[1]) }; }).find(Boolean);
        if (kit && fs.existsSync(kit.file)) { res.writeHead(200, { ...SAFE, 'content-type': kit.type, 'cache-control': 'public, max-age=86400' }); return fs.createReadStream(kit.file).pipe(res); }
        if (p === '/api/state') return reply(200, await state(req)); if (p === '/api/takers') return reply(200, await takers(req, url.searchParams.get('id'))); if (p === '/api/history') return reply(200, await history(req));
        const get = k => url.searchParams.get(k);
        if (p === '/api/record') return reply(200, await inside(req, c => records.getRecord(c, get('id')))); if (p === '/api/records') return reply(200, await inside(req, records.listRecords));
        if (p === '/api/doc') { const d = await act(req, 'openDoc', c => records.getDoc(c, get('id'))); return file(res, d.name, d.type, d.body); }
        if (p === '/api/payroll') return reply(200, await inside(req, async c => records.payView(await records.payRun(c, get('from'), get('to'), get('site') || 'all'))));
        if (p === '/api/payroll.csv') { const f = await act(req, 'payFile', c => records.payFile(c, get('kind'), get('from'), get('to'), get('site') || 'all')); return file(res, f.name, 'text/csv; charset=utf-8', f.body); }
        if (p === '/staff-template.csv') return file(res, 'staff-template.csv', 'text/csv; charset=utf-8', records.templates.staff); if (p === '/sales-template.csv') return file(res, 'sales-template.csv', 'text/csv; charset=utf-8', records.templates.sales);
        if (p === '/mcp') { res.writeHead(405, { ...SAFE, allow: 'POST' }); return res.end(); }
        if (testMail && p === '/test-mail') { res.writeHead(200, { ...SAFE, 'content-type': 'text/plain; charset=utf-8' }); return res.end(testMail()); }
      } else if (req.method === 'POST') {
        // Only this site's own pages can send changes.
        if (!/^application\/json\b/.test(req.headers['content-type'] || '') || req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) throw new Stop('Not allowed', 403);
        if (p === '/mcp') {
          await data.tx(q => whoAgent(q, req)); const m = await mcp.answer(await body(req, 1e6), { read: fn => inside(req, c => fn(c.db, c.me), false, whoAgent), change: async (action, args) => (await perform(req, { action, args }, whoAgent)).message });
          if (m) return reply(200, m); res.writeHead(202, SAFE); return res.end();
        }
        if (p === '/api/doc') { await data.tx(q => who(q, req)); const b = await body(req, 7e6); return reply(200, { message: await act(req, 'addDoc', c => records.addDoc(c, b)) }); }
        const b = await body(req, 1e6);
        if (p === '/api/code') return reply(200, await askCode(b)); if (p === '/api/login') { const { token, choose } = await signIn(b); if (choose) return reply(200, { choose }); return reply(200, { ok: true }, { 'set-cookie': cookie(token, SESSION_LIFE / 1000) }); }
        if (testMail && p === '/api/test-login') { const { token } = await testSignIn(b); return reply(200, { ok: true }, { 'set-cookie': cookie(token, SESSION_LIFE / 1000) }); }
        if (p === '/api/logout') { await signOut(req); return reply(200, { ok: true }, { 'set-cookie': cookie('', 0) }); } if (p === '/api/do') return reply(200, await perform(req, b));
      }
      reply(404, { error: 'Not found' });
    } catch (e) { if (e instanceof Stop) return reply(e.status, { error: e.message, ...(testMail && e.status === 401 ? { test: true } : {}) }); console.error(e); reply(500, { error: 'Something went wrong. Nothing was changed.' }); }
  });
}
module.exports = { server };
