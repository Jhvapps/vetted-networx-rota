/* What the sales finder makes of the words in a PDF or photo. */
const test = require('node:test'), assert = require('node:assert/strict'), { parse, doubts } = require('./readsales.js');
const sites = [{ id: 'quay', name: 'Quayside Café' }, { id: 'market', name: 'Market Bar' }], O = { today: '2027-01-20', week: '2027-01-18', sites, site: 'quay', kind: 'actual' };
const go = (t, o = {}) => parse(t.trim().split('\n').map(text => ({ text })), { ...O, ...o }), short = r => r.map(x => [x.date, x.site, x.forecast, x.actual]);
test('a table with a day on each line', () => {
  assert.deepEqual(short(go(`Weekly sales
Date Forecast Actual
Mon 18 Jan 2027 £1,200.00 £1,180.50
Tue 19 Jan 2027 £900.00 £1,015.25
Total £2,100.00 £2,195.75`)), [['2027-01-18', 'quay', 1200, 1180.5], ['2027-01-19', 'quay', 900, 1015.25]]);
});
test('net sales win over VAT, gross and covers', () => {
  assert.deepEqual(short(go(`Day Covers Gross Sales VAT Net Sales
18/01/2027 84 1,416.60 236.10 1,180.50
19/01/2027 71 1,218.30 203.05 1,015.25`)), [['2027-01-18', 'quay', null, 1180.5], ['2027-01-19', 'quay', null, 1015.25]]);
});
test('one day’s till report', () => {
  const r = go(`MARKET BAR
Z REPORT 0412
Date: 18/01/2027
Food 640.10
Drinks 540.40
VAT 236.10
Net sales £1,180.50
Gross sales £1,416.60
Card 1,300.00
Printed 19/01/2027 09:12`); assert.deepEqual(short(r), [['2027-01-18', 'market', null, 1180.5]]); assert.match(r[0].note, /1416.6/);
});
test('days across the top', () => {
  assert.deepEqual(short(go(`Week commencing 11/01/2027
Mon Tue Wed Thu Fri Sat Sun
Forecast 900 900 950 1,000 1,500 1,900 1,200
Actual 880 910 1,002 990 1,610 1,875 1,140`)).map(r => [r[0], r[2], r[3]]), [['2027-01-11', 900, 880], ['2027-01-12', 900, 910], ['2027-01-13', 950, 1002], ['2027-01-14', 1000, 990], ['2027-01-15', 1500, 1610], ['2027-01-16', 1900, 1875], ['2027-01-17', 1200, 1140]]);
});
test('missing years and plain day names are guessed, and say so', () => {
  const r = go(`30 Dec 700.00\nMonday 850.00\nTuesday 912.40`); assert.deepEqual(r.map(x => [x.date, x.actual]), [['2026-12-30', 700], ['2027-01-18', 850], ['2027-01-19', 912.4]]); assert.ok(r.every(x => /Check the date/.test(x.note)));
});
test('forecast is used when that is what the file is', () => { assert.deepEqual(short(go('18th January 2027 1200\n19th January 2027 900', { kind: 'forecast' })), [['2027-01-18', 'quay', 1200, null], ['2027-01-19', 'quay', 900, null]]); });
test('a site named on the line is used, and an unclear day is left for the person', () => {
  assert.deepEqual(short(go('18/01/2027 Market Bar £500.00\n18/01/2027 Quayside Café £700.00', { site: '' })), [['2027-01-18', 'market', null, 500], ['2027-01-18', 'quay', null, 700]]);
  const r = go('Total sales £1,180.50'); assert.deepEqual([r[0].date, r[0].actual], ['', 1180.5]); assert.match(r[0].note, /Pick the day/); assert.match(parse([{ text: '18/01/2027 £500.00', sure: 40 }], O)[0].note, /Hard to read/);
});
test('words, phone numbers and impossible dates are not sales', () => { assert.deepEqual(go('Tel 01273 123456\nThank you for visiting\nPage 1 of 2\nPrinted 18/01/2027 09:10\nVAT No 123 4567 89\n32/01/2027 12:30'), []); });
test('a skipped day, or a total that does not add up, is pointed out', () => {
  const t = 'Date Forecast Net sales\nMon 18 Jan 2027 £1,200.00 £1,180.50\nWed 20 Jan 2027 £950.00 £987.60\nTotal £3,050.00 £3,183.35'.split('\n').map(text => ({ text })), d = doubts(t, parse(t, O), O); assert.equal(d.length, 2); assert.match(d[0], /Tue,? 19 Jan/); assert.match(d[1], /3183\.35/);
  t.splice(2, 0, { text: 'Tue 19 Jan 2027 £900.00 £1,015.25' }); assert.deepEqual(doubts(t, parse(t, O), O), []);
});
