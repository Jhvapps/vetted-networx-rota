/* What an employee record holds, and what counts as a valid entry. Used by the server and the screens. */
const Fields = (() => {
  const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
  // Takes 2027-01-31, 31/01/2027, 31-1-27 or 31 Jan 2027. Day first, as in the UK.
  function date(v) {
    v = String(v).trim(); let y, m, d, x;
    if (x = /^(\d{4})-(\d\d)-(\d\d)$/.exec(v)) [, y, m, d] = x; else if (x = /^(?:[a-z]{3,9},? )?(\d\d?)[\/.-](\d\d?)[\/.-](\d{4}|\d\d)$/i.exec(v)) [, d, m, y] = x; else if (x = /^(?:[a-z]{3,9},? )?(\d\d?)[ -]([a-z]{3})[a-z]*[ -](\d{4}|\d\d)$/i.exec(v)) { [, d, m, y] = x; m = MONTHS.indexOf(m.toLowerCase()) + 1; } else return null;
    y = +y; if (y < 100) y += y > 40 ? 1900 : 2000; const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === +d ? t.toISOString().slice(0, 10) : null;
  }
  const money = v => { v = String(v).replace(/[£,\s]/g, ''); return /^\d+(\.\d{1,2})?$/.test(v) ? +v : null; };
  const digits = n => v => { v = String(v).replace(/[\s-]/g, ''); return new RegExp(`^\\d{${n}}$`).test(v) ? v : null; };
  const words = v => { v = String(v).trim().replace(/\s+/g, ' '); return v && v.length <= 200 ? v : null; };
  const ni = v => { v = String(v).replace(/\s/g, '').toUpperCase(); return /^(?!BG|GB|KN|NK|NT|TN|ZZ)[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z]\d{6}[A-D]$/.test(v) ? v : null; };
  const tax = v => { v = String(v).replace(/\s/g, '').toUpperCase(); return /^([SC]?(\d{1,5}[LMNT]|BR|D[0-8]|0T|K\d{1,5})|NT)$/.test(v) ? v : null; };
  const one = o => v => o.find(x => x.toLowerCase() === String(v).trim().toLowerCase()) ?? null;
  const DATE = [date, 'needs a date like 31/01/2027'], MONEY = [money, 'needs an amount like 1234.50'], WORDS = [words, 'is too long'];
  const pick = o => [one(o), 'must be one of: ' + o.join(', '), o];
  // [key, label, [read, what is wrong, choices], kind of box]
  const CONTACT = [['phone', 'Mobile', WORDS, 'tel'], ['email', 'Email', WORDS, 'email'], ['kin', 'Emergency contact', WORDS], ['kinPhone', 'Emergency phone', WORDS, 'tel']];
  const PAYROLL = [
    ['Personal details', [['first', 'First name', WORDS], ['last', 'Last name', WORDS], ['dob', 'Date of birth', DATE, 'date'], ['gender', 'Gender for HMRC', pick(['Female', 'Male'])], ['address', 'Address', WORDS], ['postcode', 'Postcode', WORDS]]],
    ['Tax and National Insurance', [['works', 'Works number in BrightPay', WORDS], ['ni', 'NI number', [ni, 'is not valid. It is two letters, six numbers and a letter, like AB123456C']], ['tax', 'Tax code', [tax, 'needs to look like 1257L']], ['basis', 'Tax basis', pick(['Cumulative', 'Week 1 or month 1'])], ['start', 'Start date', DATE, 'date'], ['starter', 'Starter declaration', pick(['A', 'B', 'C'])], ['loan', 'Student loan', pick(['None', 'Plan 1', 'Plan 2', 'Plan 4', 'Plan 5'])], ['pgLoan', 'Postgraduate loan', pick(['No', 'Yes'])]]],
    ['From their P45', [['oldLeft', 'Left last job on', DATE, 'date'], ['oldPay', 'Pay to date (£)', MONEY], ['oldTax', 'Tax to date (£)', MONEY]]],
    ['Bank', [['bankName', 'Name on account', WORDS], ['sort', 'Sort code', [digits(6), 'needs 6 digits. Spreadsheets can drop a leading zero']], ['account', 'Account number', [digits(8), 'needs 8 digits. Spreadsheets can drop a leading zero']]]]
  ];
  const payroll = PAYROLL.flatMap(g => g[1]), NEED = ['first', 'last', 'dob', 'gender', 'address', 'postcode', 'start', 'ni', 'tax', 'sort', 'account'];
  // Reads a set of boxes. Blank clears a box. Returns { value, wrong: [messages] }.
  function read(list, given, had = {}) {
    const value = { ...had }, wrong = [];
    for (const [k, label, [fn, why]] of list) { if (!(k in given)) continue; const v = given[k]; if (v == null || String(v).trim() === '') { delete value[k]; continue; } const r = fn(v); if (r == null) wrong.push(label + ' ' + why); else value[k] = r; }
    return { value, wrong };
  }
  const missing = p => payroll.filter(f => NEED.includes(f[0]) && p?.[f[0]] == null).map(f => f[1]);
  return { CONTACT, PAYROLL, payroll, read, missing, date, money, KINDS: ['P45', 'P60', 'Starter checklist', 'Contract', 'Right to work', 'Other'] };
})();
if (typeof module !== 'undefined') module.exports = Fields;
