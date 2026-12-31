/* Turns the lines read from a PDF or a photo into sales figures. It guesses, so a person always checks before anything is saved. */
const ReadSales = (() => {
  const MON = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' '), DAY = 'mon tue wed thu fri sat sun'.split(' ');
  const iso = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null; };
  const add = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10), monday = d => add(d, -((new Date(d).getUTCDay() + 6) % 7));
  const MONTH = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*', WEEKDAY = '(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?';
  const FORMS = [
    [/\b(20\d\d)-(\d\d)-(\d\d)\b/gi, m => [+m[1], +m[2], +m[3]]],
    [/\b(\d\d?)[\/.-](\d\d?)[\/.-](20\d\d|\d\d)\b/gi, m => [+m[3], +m[2], +m[1]]],
    [new RegExp(`\\b(\\d\\d?)(?:st|nd|rd|th)?(?: of)?[ -]?${MONTH}\\b\\.?,?(?:[ -]?(20\\d\\d|\\d\\d)\\b(?![.,:]\\d))?`, 'gi'), m => [m[3] && +m[3], MON.indexOf(m[2].toLowerCase()) + 1, +m[1]]],
    [new RegExp(`\\b${MONTH}\\.? (\\d\\d?)(?:st|nd|rd|th)?,? (20\\d\\d)\\b`, 'gi'), m => [+m[3], MON.indexOf(m[1].toLowerCase()) + 1, +m[2]]],
    [/(?<![\d\/.,£])(\d\d?)\/(\d\d?)(?![\d\/.,])/g, m => [null, +m[2], +m[1]]]
  ];
  // Finds dates in a line and blanks them out, so a year is never mistaken for money.
  function dates(line, today) {
    const found = []; let rest = line;
    for (const [re, get] of FORMS) rest = rest.replace(re, (...a) => {
      let [y, m, d] = get(a); const at = a.find((x, i) => i && typeof x === 'number'); if (y && y < 100) y += 2000; let guess = !y;
      const v = y ? iso(y, m, d) : [-1, 0, 1].map(k => iso(+today.slice(0, 4) + k, m, d)).filter(Boolean).sort((p, q) => Math.abs(Date.parse(p) - Date.parse(today)) - Math.abs(Date.parse(q) - Date.parse(today)))[0]; if (!v) return a[0]; found.push({ at, date: v, guess }); return ' '.repeat(a[0].length);
    });
    return { found: found.sort((a, b) => a.at - b.at), rest };
  }
  // Money has pounds, pence or a comma. all: take plain whole numbers too.
  function amounts(s, all) {
    return [...s.matchAll(/(?<![\d.,:\/-])([£€]\s?)?(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)(?![\d%:\/]|[.,]\d|(?:st|nd|rd|th)\b)/g)].filter(m => all || m[1] || /[.,]/.test(m[2])).map(m => +m[2].replace(/,/g, '')).filter(n => n <= 1e6);
  }
  const WORD = /(?:\b(forecast|budget|actual|net|gross|total|last year)\s+)?\b(?:sales|takings|revenue|turnover)\b(?:\s+(forecast|budget|actual|net|gross|total)\b)?|\b(?:last year|forecast|budget|actual|net|gross|total|vat|tax|covers|transactions|orders|customers|guests|variance|difference|diff|target|average|spend)\b/gi;
  const kindOf = t => { t = t.toLowerCase(); return /last year|vat|tax|covers|trans|orders|customers|guests|vari|diff|target|average|spend/.test(t) ? 'skip' : /forecast|budget/.test(t) ? 'forecast' : /actual/.test(t) ? 'actual' : /net/.test(t) ? 'net' : /gross/.test(t) ? 'gross' : /sales|takings|revenue|turnover/.test(t) ? 'sales' : 'total'; };
  const labels = s => [...s.matchAll(WORD)].map(m => kindOf(m[0])), BEST = ['actual', 'net', 'sales', 'total', 'gross'];
  // names and nums line up. Returns the forecast, the best sales figure, and any others worth showing.
  function choose(names, nums, kind) {
    const o = {}, f = names.indexOf('forecast'), b = BEST.map(k => names.indexOf(k)).find(i => i >= 0); if (f >= 0) o.forecast = nums[f]; if (b != null) o[f < 0 && kind === 'forecast' ? 'forecast' : 'actual'] = nums[b]; o.others = nums.filter((n, i) => i !== f && i !== b && names[i] !== 'skip'); return o;
  }
  /* lines: [{ text, sure }]. sure is 0 to 100. today and week are dates. Returns rows to check. */
  function parse(lines, { today, week, sites = [], site = '', kind = 'forecast' }) {
    lines = lines.map(l => ({ sure: 100, ...l, text: l.text.replace(/\s+/g, ' ').trim() })).filter(l => l.text); const rows = [], low = lines.map(l => l.text.toLowerCase()), all = low.join('\n');
    const named = t => sites.filter(s => t.includes(s.name.toLowerCase())), inDoc = named(all), where = t => { const l = named(t); return l.length === 1 ? l[0].id : inDoc.length === 1 ? inDoc[0].id : site; };
    const start = lines.find(l => /week|w\/c|commenc|from|period/i.test(l.text) && dates(l.text, today).found.length); let base = start ? monday(dates(start.text, today).found[0].date) : week, head = [], across = null, singles = [];
    const put = (l, d, o, why) => { if (o.forecast == null && o.actual == null) return; const note = [...why, ...(l.sure < 75 ? ['Hard to read'] : []), ...(o.others?.length ? ['Other figures: ' + o.others.slice(0, 4).join(', ')] : [])]; rows.push({ date: d || '', site: where(l.text.toLowerCase()), forecast: o.forecast ?? null, actual: o.actual ?? null, note: note.join('. ') }); };
    for (const l of lines) {
      const { found, rest } = dates(l.text, today), days = [...rest.matchAll(new RegExp(`\\b${WEEKDAY}\\b`, 'gi'))].map(m => DAY.indexOf(m[0].slice(0, 3).toLowerCase())), text = rest.replace(new RegExp(`\\b${WEEKDAY}\\b`, 'gi'), ' '), names = labels(text), aside = /print|page|report run|generated|week|w\/c|commenc|\bfrom\b|period|\btime\b/i.test(text), nums = amounts(text), every = amounts(text, true);
      // Days across the top, figures underneath
      const top = found.length > 1 ? found : !found.length && days.length > 1 ? days.map(i => ({ date: add(base, i), guess: true })) : null;
      if (top && !nums.length && !aside) { across = top.map(t => ({ ...t, sure: 100, got: {} })); continue; }
      if (across && !found.length && !days.length && [across.length, across.length + 1].includes(every.length)) { const k = names[0] || 'sales'; across.forEach((t, i) => { t.got[k] ??= every[i]; t.sure = Math.min(t.sure, l.sure); }); continue; }
      const day = found[0] || (days.length === 1 && (nums.length || every.length) ? { date: add(base, days[0]), guess: true } : null);
      if (!day) { if (names.length && !every.length) head = names; else if (names.some(n => n !== 'skip') && nums.length) singles.push({ l, k: names.find(n => n !== 'skip'), n: nums.at(-1), rank: rank(l.text) }); continue; }
      if (aside && !nums.length) continue;
      const why = day.guess ? ['Check the date'] : [], list = head.length > 1 && every.length === head.length ? every : nums.length ? nums : found.length && !aside ? every : []; if (!list.length) continue;
      if (names.length === list.length && names.some(n => n !== 'skip')) put(l, day.date, choose(names, list, kind), why); else if (head.length === list.length && head.some(n => n !== 'skip')) put(l, day.date, choose(head, list, kind), why); else put(l, day.date, { [kind]: list[0], others: list.slice(1) }, why);
    }
    if (across) for (const t of across) { const k = Object.keys(t.got); put({ text: '', sure: t.sure }, t.date, choose(k, k.map(x => t.got[x]), kind), t.guess ? ['Check the date'] : []); }
    // One day's till report: a date at the top and a list of totals
    if (!rows.length && singles.length) {
      const seen = lines.map(l => ({ d: dates(l.text, today).found, printed: /print|generated|report run/i.test(l.text) })), pick = [seen.filter(x => !x.printed), seen].map(s => [...new Set(s.flatMap(x => x.d.map(y => y.date)))]).find(x => x.length) || [];
      singles.sort((a, b) => a.rank - b.rank); const s = singles[0], others = [...new Set(singles.slice(1).map(x => x.n))].filter(n => n !== s.n), f = singles.find(x => x.k === 'forecast'), a = singles.find(x => x.k !== 'forecast'), o = f && a ? { forecast: f.n, actual: a.n } : { [f ? 'forecast' : kind]: s.n };
      put(s.l, pick.length === 1 ? pick[0] : '', { ...o, others }, pick.length === 1 ? [] : ['Pick the day']);
    }
    return rows;
  }
  /* Things a reader can miss: a day skipped in the middle, or a total that does not match what was found. */
  function doubts(lines, rows, o) {
    const out = [], nice = d => new Date(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
    for (const id of new Set(rows.map(r => r.site))) { const l = rows.filter(r => r.site === id && r.date).map(r => r.date).sort(), gone = []; if (l.length > 1 && Date.parse(l.at(-1)) - Date.parse(l[0]) < 40 * 864e5) for (let d = l[0]; d < l.at(-1); d = add(d, 1)) if (!l.includes(d)) gone.push(nice(d)); if (gone.length && (l.length > 2 || gone.length < 3)) out.push(`No figures were read for ${gone.slice(0, 7).join(', ')}. Check the file and add any that are missing`); }
    if (rows.length > 1) for (const l of lines) { if (!/\b(grand |week(ly)? )?totals?\b/i.test(l.text) || dates(l.text, o.today).found.length) continue; const n = amounts(l.text); if (!n.length) continue; const sums = ['forecast', 'actual'].map(k => rows.reduce((s, r) => s + (r[k] || 0), 0)).filter(Boolean); if (!sums.some(s => n.some(x => Math.abs(x - s) < .02))) out.push(`The days found add up to ${sums.map(s => '£' + s.toFixed(2)).join(' and ')}, but the file’s total line says ${n.map(x => '£' + x.toFixed(2)).join(', ')}. A day may be missing or wrong`); }
    return out;
  }
  const rank = t => { const i = [/\bnet\b.*(sales|total|takings)|(sales|total|takings).*\bnet\b/i, /total (sales|takings|revenue)|(sales|takings|revenue) total/i, /^\W*(sales|takings|revenue)\b/i, /gross/i, /grand total/i, /total/i].findIndex(r => r.test(t)); return i < 0 ? 9 : i; };
  return { parse, doubts };
})();
if (typeof module !== 'undefined') module.exports = ReadSales;
