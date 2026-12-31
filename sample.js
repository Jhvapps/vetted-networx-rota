/* Invented sites, people, pay and sales. Dates are built around the current week. */
function sampleData(today, now) {
  const R = Rota, mon = R.monday(today), db = { v: 1, sites: [['quay', 'Quayside Café'], ['station', 'Station Kitchen'], ['market', 'Market Bar']].map(([id, name]) => ({ id, name })), roles: ['Front of house', 'Kitchen', 'Bar'], people: [], shifts: [], requests: [], punches: [], sales: {}, actual: {}, target: { quay: 24, station: 24, market: 18 }, groups: [], templates: [], news: [] };
  const F = 'Front of house', K = 'Kitchen', B = 'Bar';
  [['amy', 'Amy Cole', [F, B], ['quay'], 13.2, 32, [], 47, 48], ['ben', 'Ben Okafor', [K], ['quay'], 15.5, 40, [], 60, 62], ['cara', 'Cara Lyle', [F], ['quay'], 12.9, 20, [1], 28, 31], ['dev', 'Dev Anand', [K, F], ['quay'], 14, 24, [0], 33, 34],
   ['ella', 'Ella Marsh', [F], ['station'], 13.4, 35, [], 51, 52], ['finn', 'Finn Doyle', [K], ['station'], 15.2, 40, [], 58, 61], ['gita', 'Gita Rao', [F, K], ['station'], 13.8, 24, [0], 29, 29],
   ['hal', 'Hal Price', [B], ['market'], 14.2, 38, [], 55, 57], ['isla', 'Isla Byrne', [B, F], ['market'], 13.3, 30, [], 40, 42], ['jon', 'Jon Reyes', [K], ['market'], 15, 32, [2], 37, 40]
  ].forEach(([id, name, roles, sites, rate, contract, off, kept, booked]) => db.people.push({ id, name, roles, sites, rate, contract, off, kept, booked, allow: Math.round(contract / 40 * 28) }));
  [['kit', 'Kit Lawson', [F, B], 14.5, 'Hal Price', 22, 22], ['leah', 'Leah Stone', [K], 16.5, 'Ben Okafor', 18, 19], ['max', 'Max Adeyemi', [F, K], 14.8, 'Ella Marsh', 12, 13], ['nora', 'Nora Quinn', [B], 15, 'Isla Byrne', 31, 32]
  ].forEach(([id, name, roles, rate, by, kept, booked]) => db.people.push({ id, name, roles, sites: [], rate, contract: 0, off: [], network: true, by, kept, booked }));
  db.groups = [['g1', 'Supervisors', ['amy', 'finn', 'hal']], ['g2', 'Weekend team', ['cara', 'dev', 'gita', 'isla']]].map(([id, name, people]) => ({ id, name, people }));
  // person or - for open, site, role, days, start, end
  const plan = [['amy', 'quay', F, [0, 2, 3, 4], '08:00', '16:00'], ['ben', 'quay', K, [0, 1, 2, 3, 4], '07:00', '15:00'], ['cara', 'quay', F, [4, 5, 6], '10:00', '16:00'], ['dev', 'quay', K, [5], '08:00', '16:00'], ['dev', 'quay', F, [1], '08:00', '16:00'], ['-', 'quay', K, [6], '08:00', '14:00'],
    ['ella', 'station', F, [0, 1, 2, 4, 5], '07:00', '14:00'], ['finn', 'station', K, [0, 1, 2, 3, 4], '06:30', '14:30'], ['gita', 'station', F, [3, 6], '08:00', '15:00'], ['gita', 'station', K, [5], '07:00', '14:00'], ['gita', 'quay', F, [1], '09:00', '13:00'],
    ['hal', 'market', B, [2, 3, 4, 5], '17:00', '01:00'], ['isla', 'market', B, [0, 1, 6], '16:00', '23:00'], ['isla', 'market', F, [4, 5], '17:00', '23:00'], ['jon', 'market', K, [3, 4, 5, 6], '15:00', '22:00'], ['-', 'market', B, [5], '18:00', '01:00']];
  [-7, 0].forEach(w => plan.forEach(([p, site, role, days, start, end]) => days.forEach(d => db.shifts.push({ id: R.uid('s'), site, role, date: R.add(mon, d + w), start, end, brk: 30, pid: p === '-' ? (w ? (site === 'quay' ? 'ben' : 'nora') : null) : p, live: true, offer: 0, note: '' }))));
  const base = { quay: [620, 580, 690, 760, 980, 1350, 1240], station: [840, 860, 890, 900, 940, 720, 480], market: [420, 460, 780, 1150, 1980, 2350, 1050] };
  Object.entries(base).forEach(([s, v]) => v.forEach((x, d) => [-7, 0, 7].forEach(w => { db.sales[s + '|' + R.add(mon, d + w)] = x; })));
  const swing = [1.06, 0.88, 1.02, 0.95, 1.1, 1, 0.93];
  Object.entries(base).forEach(([s, v]) => v.forEach((x, d) => [-7, 0].forEach(w => { const day = R.add(mon, d + w); if (day < today) db.actual[s + '|' + day] = Math.round(x * swing[d]); })));
  const jitter = [0, -4, 3, 12, -2, 0, 6, 1];
  db.shifts.forEach((s, i) => { const [a, b] = R.span(s); if (!s.pid || s.date > today || s.date === today && !(now >= a + 15)) return; const old = s.date < mon; db.punches.push({ id: R.uid('c'), sid: s.id, pid: s.pid, in: a + jitter[i % 8], out: now < b + 15 ? null : b + jitter[(i + 3) % 8], ok: old }); });
  const open = db.shifts.find(s => !s.pid && s.site === 'market'); if (open) open.offer = 1;
  db.requests.push({ id: 'r1', type: 'leave', pid: 'cara', from: R.add(mon, 11), to: R.add(mon, 13), days: 2, note: 'Family weekend', st: 'pending' });
  db.requests.push({ id: 'r0', type: 'leave', pid: 'cara', from: R.add(mon, 2), to: R.add(mon, 3), days: 2, note: '', st: 'approved' });
  const h = db.shifts.find(s => s.pid === 'amy' && s.date === R.add(mon, 4));
  if (h) { h.role = F; db.requests.push({ id: 'r2', type: 'handover', sid: h.id, pid: 'amy', to: 'gita', note: 'Dentist', st: 'pending' }); }
  db.sites.forEach(s => R.saveTemplate(db, 'Normal week', s.id, mon));
  db.news.push({ id: 'n1', site: 'all', date: today, text: 'New winter menu starts Monday. Tasting at 3pm on Sunday for anyone free.' });
  return db;
}
