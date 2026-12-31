/* The online demo: invented staff, behind one password, nothing kept. Each copy of the server starts with fresh sample data in memory. */
const crypto = require('crypto'), store = require('./store.js'), { server } = require('./server.js'), { fill } = require('./sample.js');
const PASSWORD = process.env.DEMO_PASSWORD || '', SECRET = process.env.DEMO_SECRET || '', ready = PASSWORD.length >= 12 && SECRET.length >= 32;
const mac = v => crypto.createHmac('sha256', SECRET).update(v).digest('hex'), same = (a, b) => crypto.timingSafeEqual(Buffer.from(mac(a)), Buffer.from(mac(b)));
const tokenFor = email => mac('session|' + email), pass = () => mac('pass|' + PASSWORD);

let app;
async function start() {
  const data = await store.open(), box = []; await fill(data, Date.now());
  // The same sign-ins work on every copy of the server, so a restart does not sign anyone out.
  await data.tx(async q => { for (const m of await q('select company_id, email from members')) await q("insert into sessions (hash, company_id, email, expires) values ($1, $2, $3, now() + interval '30 days')", [crypto.createHash('sha256').update(tokenFor(m.email)).digest('hex'), m.company_id, m.email]); });
  return server({ data, vaultKey: crypto.randomBytes(32).toString('hex'), secret: SECRET, tokenFor, notice: 'Demo with invented staff. Do not type in real details. Changes are wiped from time to time.', mail: m => { box.unshift(m); box.length = Math.min(box.length, 50); }, testMail: () => 'TEST MAILBOX. Nothing here was sent.\n\n' + box.map(m => `To: ${m.to}\n${m.subject}\n${m.text}`).join('\n\n----\n\n') });
}
const CSS = `body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#F6F8F7;color:#0E1A14;font:16px/1.5 'Plus Jakarta Sans',system-ui,sans-serif}form{background:#fff;border:1px solid #d9e2dd;border-radius:14px;padding:32px;width:min(420px,88vw);box-sizing:border-box}h1{font-size:22px;margin:0 0 6px}p{color:#4a5850;margin:0 0 18px}label{font-weight:600}input,button{width:100%;box-sizing:border-box;font:inherit;padding:12px;border-radius:10px;margin-top:6px}input{border:1px solid #8a968f}input:focus{outline:2px solid #06855B;outline-offset:1px}button{margin-top:14px;border:0;background:#06855B;color:#fff;font-weight:600;cursor:pointer}.wrong{color:#A12B2B;margin:12px 0 0}ul{margin:0 0 18px;padding-left:20px;color:#4a5850}li{margin:6px 0}`;
const shell = form => `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Vetted Networx Rota</title><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;600;800&display=swap"><style>${CSS}</style></head><body>${form}</body></html>`;
const page = wrong => shell(`<form method="post" action="/unlock"><h1>Vetted Networx Rota</h1><p>Private demo. All the staff are invented.</p><label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required autofocus><button>Open the demo</button>${wrong ? '<p class="wrong" role="alert">That password is not right. Try again.</p>' : ''}</form>`);
const notice = () => shell('<form method="post" action="/agree"><h1>Before you go in</h1><p>By continuing you agree to this.</p><ul><li><b>You are responsible for any data you put in,</b> and for having the right to use it.</li><li>Do not put real people’s details in this version. Everyone with the password can see them, and data can be wiped at any time.</li><li>Check hours, pay and rotas yourself before you rely on them. We do not promise they are right or that the rota will always work.</li><li>As far as the law allows, Vetted Networx Ltd is not liable for any loss from using it.</li><li>It is private. Do not share the password or what you see.</li></ul><button>I agree, continue</button></form>');
const HEAD = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" };
const read = req => new Promise((ok, no) => { let s = ''; req.on('data', d => { if (s.length < 2000) s += d; }); req.on('end', () => ok(s)); req.on('error', no); });

module.exports = async function demo(req, res) {
  try {
    res.setHeader('x-robots-tag', 'noindex, nofollow');
    if (!ready) { res.writeHead(503, HEAD); return res.end('Not set up yet.'); }
    if (req.method === 'POST' && req.url === '/unlock') {
      if (same(new URLSearchParams(await read(req)).get('password')?.trim() || '', PASSWORD)) { res.writeHead(303, { location: '/', 'cache-control': 'no-store', 'set-cookie': `vn_demo=${pass()}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000` }); return res.end(); }
      await new Promise(r => setTimeout(r, 1500)); res.writeHead(401, HEAD); return res.end(page(true));
    }
    const got = (/(?:^|;\s*)vn_demo=([0-9a-f]{64})(?:;|$)/.exec(req.headers.cookie || '') || [])[1];
    if (!got || !same(got, pass())) { res.writeHead(401, HEAD); return res.end(page(false)); }
    if (req.method === 'POST' && req.url === '/agree') { res.writeHead(303, { location: '/', 'cache-control': 'no-store', 'set-cookie': 'vn_agreed=2; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000' }); return res.end(); }
    if (!/(?:^|;\s*)vn_agreed=2(?:;|$)/.test(req.headers.cookie || '')) { res.writeHead(403, HEAD); return res.end(notice()); }
    app = app || start(); (await app).emit('request', req, res);
  } catch (e) { app = null; console.error(e); if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' }); res.end('{"error":"Something went wrong. Try again."}'); }
};
