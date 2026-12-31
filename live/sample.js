/* Puts the prototype's invented people into the real database. Never real staff. */
const fs = require('fs'), path = require('path'), R = require('../logic.js'), store = require('./store.js');
const invented = new Function('Rota', fs.readFileSync(path.join(__dirname, '../sample.js'), 'utf8') + ';return sampleData')(R);

async function fill(data, ms, company = 'demo', name = 'Sample Group') {
  const now = store.wall(Math.floor(ms / 60000)), s = invented(R.iso(Math.floor(now / 1440)), now), staff = s.people.filter(p => !p.network), ids = new Set(staff.map(p => p.id));
  staff.find(p => p.id === 'gita').sites = ['station', 'quay'];
  const team = x => ids.has(x.pid) && staff.find(p => p.id === x.pid).sites.includes(x.site), db = { ...store.empty(), ...s, people: staff };
  db.shifts.forEach(x => { if (x.pid && !team(x)) x.pid = null; x.offer = 0; });
  db.punches = s.punches.filter(p => db.shifts.find(x => x.id === p.sid).pid).map(p => ({ ...p, inE: store.real(p.in), outE: p.out == null ? null : store.real(p.out) }));
  const login = (email, role, sites, person) => ({ email, role, sites, person });
  db.members = [login('owner@example.com', 'owner', [], null), login('manager@example.com', 'manager', ['quay'], 'amy'), ...staff.filter(p => p.id !== 'amy').map(p => login(p.id + '@example.com', 'staff', [], p.id))].map(m => ({ ...m, email: company === 'demo' ? m.email : company + '.' + m.email }));
  await data.tx(async q => { await q('insert into companies (id, name, founding) values ($1, $2, $3)', [company, name, company === 'demo']); await store.save(q, company, {}, db); });
}
module.exports = { fill };
