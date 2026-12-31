/* The online demo: nothing without the password, and sign-ins that work on every copy of the server. */
process.env.DEMO_PASSWORD = 'test-password-only'; process.env.DEMO_SECRET = 'x'.repeat(40);
const test = require('node:test'), assert = require('node:assert/strict'), http = require('http');
const copy = async () => { delete require.cache[require.resolve('./demo.js')]; const app = http.createServer(require('./demo.js')); await new Promise(r => app.listen(0, '127.0.0.1', r)); return { app, base: 'http://127.0.0.1:' + app.address().port }; };
const jar = r => r.headers.get('set-cookie').split(';')[0];
test('the demo is locked, opens with the password, and a sign-in survives a move to another copy', async () => {
  const one = await copy(), two = await copy();
  try {
    for (const p of ['/', '/app.js', '/api/state', '/mcp', '/test-mail', '/vendor/pdf/pdf.min.mjs']) assert.equal((await fetch(one.base + p)).status, 401, p);
    assert.equal((await fetch(one.base + '/api/test-login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"email":"owner@example.com"}' })).status, 401);
    const unlock = password => fetch(one.base + '/unlock', { method: 'POST', body: new URLSearchParams({ password }), redirect: 'manual' }); assert.equal((await unlock('wrong')).status, 401);
    const r = await unlock('test-password-only'); assert.equal(r.status, 303); const inside = jar(r), stopped = await fetch(one.base + '/', { headers: { cookie: inside } }); assert.equal(stopped.status, 403); assert.match(await stopped.text(), /You are responsible for any data you put in/); assert.equal((await fetch(one.base + '/api/state', { headers: { cookie: inside } })).status, 403);
    assert.equal((await fetch(one.base + '/agree', { method: 'POST', redirect: 'manual' })).status, 401, 'agreeing does not get round the password'); const door = inside + '; ' + jar(await fetch(one.base + '/agree', { method: 'POST', headers: { cookie: inside }, redirect: 'manual' })); assert.match(await (await fetch(one.base + '/live.css', { headers: { cookie: door } })).text(), /Demo with invented staff/);
    const post = (base, path, body, cookie) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
    const cookie = door + '; ' + jar(await post(one.base, '/api/test-login', { email: 'owner@example.com' }, door)); assert.equal((await fetch(one.base + '/api/state', { headers: { cookie } })).status, 200);
    const s = await fetch(two.base + '/api/state', { headers: { cookie } }); assert.equal(s.status, 200); assert.equal((await s.json()).me.email, 'owner@example.com');
    await post(one.base, '/api/logout', {}, cookie); assert.equal((await fetch(one.base + '/api/state', { headers: { cookie } })).status, 200, 'one person signing out does not sign the others out');
  } finally { for (const c of [one, two]) { c.app.closeAllConnections(); c.app.close(); } }
});
