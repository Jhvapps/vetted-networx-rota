/* Runs the rota on this Mac only, with invented staff. Emails are not sent: read them at /test-mail. */
const crypto = require('crypto'), fs = require('fs'), path = require('path'), store = require('./store.js'), { server } = require('./server.js'), { fill } = require('./sample.js');
(async () => {
  const data = await store.open(process.env.ROTA_DATA || path.join(__dirname, '.data')), box = [];
  if (!(await data.tx(q => q('select 1 from companies limit 1'))).length) await fill(data, Date.now());
  await data.tx(q => q("update companies set founding = true where id = 'demo'")); // the invented company stands in for a founding one
  // The key that unlocks payroll details and documents. Kept out of the repo. Lose it and they cannot be read.
  const keyFile = process.env.ROTA_KEY || path.join(__dirname, '.vault-key'); if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  const app = server({ data, vaultKey: fs.readFileSync(keyFile, 'utf8').trim(), secret: crypto.randomBytes(32).toString('hex'), secure: false, mail: m => { box.unshift({ at: new Date().toLocaleTimeString('en-GB'), ...m }); box.length = Math.min(box.length, 100); }, testMail: () => 'TEST MAILBOX. Nothing here was sent.\n\n' + box.map(m => `${m.at}  To: ${m.to}\n${m.subject}\n${m.text}`).join('\n\n----\n\n') });
  app.listen(+process.env.PORT || 4178, '127.0.0.1', () => console.log('Rota: http://localhost:' + app.address().port + '  Test mailbox: /test-mail'));
  const stop = () => app.close(() => data.close().then(() => process.exit(0))); process.on('SIGINT', stop); process.on('SIGTERM', stop);
})();
