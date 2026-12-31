/* Reads a file on the person's own device. Nothing is sent anywhere: the PDF and photo readers are served by this app. */
const Reader = (() => {
  const MB = 1048576, V = '/vendor/'; let ocr = null;
  const esc = v => { v = String(v ?? ''); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  /* Excel files are zipped XML. Reads the first sheet as CSV. */
  async function excel(buf) {
    const v = new DataView(buf), b = new Uint8Array(buf), dec = new TextDecoder(), files = {}; let e = buf.byteLength - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw new Error('That Excel file is damaged');
    let p = v.getUint32(e + 16, true); for (let n = v.getUint16(e + 10, true); n--;) { const len = v.getUint16(p + 28, true); files[dec.decode(b.subarray(p + 46, p + 46 + len))] = { how: v.getUint16(p + 10, true), size: v.getUint32(p + 20, true), full: v.getUint32(p + 24, true), at: v.getUint32(p + 42, true) }; p += 46 + len + v.getUint16(p + 30, true) + v.getUint16(p + 32, true); }
    const xml = async name => { const f = files[name]; if (!f) return null; if (f.full > 30 * MB) throw new Error('That Excel file is too big'); const s = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true), raw = b.slice(s, s + f.size), t = f.how ? await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text() : dec.decode(raw); return new DOMParser().parseFromString(t, 'application/xml'); };
    const book = await xml('xl/workbook.xml'); if (!book) throw new Error('That is not an Excel file this can read'); const all = (d, t) => d ? [...d.getElementsByTagNameNS('*', t)] : [], rels = await xml('xl/_rels/workbook.xml.rels'), id = [...all(book, 'sheet')[0].attributes].find(a => a.localName === 'id' && a.prefix)?.value, to = all(rels, 'Relationship').find(r => r.getAttribute('Id') === id)?.getAttribute('Target') || 'worksheets/sheet1.xml';
    const sheet = await xml(to.startsWith('/') ? to.slice(1) : 'xl/' + to), words = all(await xml('xl/sharedStrings.xml'), 'si').map(s => all(s, 't').map(t => t.textContent).join('')), style = await xml('xl/styles.xml'), old = all(book, 'workbookPr')[0]?.getAttribute('date1904') === '1', own = Object.fromEntries(all(style, 'numFmt').map(f => [f.getAttribute('numFmtId'), f.getAttribute('formatCode')]));
    const isDate = all(all(style, 'cellXfs')[0], 'xf').map(x => { const n = x.getAttribute('numFmtId'); return +n >= 14 && +n <= 17 || +n === 22 || /[dy]/i.test((own[n] || '').replace(/"[^"]*"|\[[^\]]*\]/g, '')); }), rows = [];
    for (const r of all(sheet, 'row')) { const row = []; let next = 0; for (const c of all(r, 'c')) { const ref = /^[A-Z]+/.exec(c.getAttribute('r') || '')?.[0], i = ref ? [...ref].reduce((n, x) => n * 26 + x.charCodeAt(0) - 64, 0) - 1 : next; next = i + 1; if (i > 200) continue; const t = c.getAttribute('t'), raw = all(c, 'v')[0]?.textContent ?? ''; let x = t === 's' ? words[+raw] : t === 'inlineStr' ? all(c, 't').map(y => y.textContent).join('') : t === 'e' ? '' : raw; if (!t || t === 'n') { if (raw && isDate[+c.getAttribute('s')]) x = new Date(Math.round((+raw + (old ? 1462 : 0) - 25569) * 864e5)).toISOString().slice(0, 10); else if (raw) x = String(Math.round(+raw * 100) / 100); } row[i] = x; } rows.push(Array.from(row, esc).join(',')); if (rows.length > 5000) throw new Error('That sheet is over 5,000 rows'); }
    return rows.join('\n');
  }
  // Table lines make the reader skip whole rows, so long straight lines are painted out first.
  function unline(c) {
    const g = c.getContext('2d'), { width: W, height: H } = c, im = g.getImageData(0, 0, W, H), d = im.data, long = Math.max(90, Math.round(W / 16)), kill = new Uint8Array(W * H), n = new Uint32Array(256); let sum = 0;
    const lum = i => (d[i * 4] * 3 + d[i * 4 + 1] * 6 + d[i * 4 + 2]) / 10 | 0; for (let i = 0; i < W * H; i += 7) { n[lum(i)]++; sum++; } let k = 0, paper = 255; while (paper > 0 && (k += n[paper]) < sum / 4) paper--; const cut = paper * .72;
    const runs = (A, B, at) => { for (let a = 0; a < A; a++) for (let b = 0, s = -1; b <= B; b++) { const dark = b < B && lum(at(a, b)) < cut; if (dark && s < 0) s = b; if (!dark && s >= 0) { if (b - s >= long) for (let j = s; j < b; j++) kill[at(a, j)] = 1; s = -1; } } };
    runs(H, W, (y, x) => y * W + x); runs(W, H, (x, y) => y * W + x); for (let i = 0; i < W * H; i++) if (kill[i]) d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = paper; g.putImageData(im, 0, 0);
  }
  async function look(canvas, say) {
    canvas = Object.assign(document.createElement('canvas'), { width: canvas.width, height: canvas.height, src: canvas }); canvas.getContext('2d', { willReadFrequently: true }).drawImage(canvas.src, 0, 0); unline(canvas);
    say('Reading the picture. The first one takes a few seconds'); const T = (await import(V + 'ocr/tesseract.esm.min.js')).default;
    ocr ||= T.createWorker('eng', 1, { workerPath: V + 'ocr/worker.min.js', workerBlobURL: false, corePath: V + 'ocr', langPath: V + 'ocr', gzip: true }).then(async w => { await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' }); return w; }); let w; try { w = await ocr; } catch { ocr = null; throw new Error('The picture reader did not start. Reload the page and try again'); }
    const { data } = await w.recognize(canvas, {}, { text: true, blocks: true }); return (data.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines)).map(l => ({ text: l.text, sure: Math.min(100, ...l.words.filter(x => /\d/.test(x.text)).map(x => x.confidence)) }));
  }
  // Turned the right way up, small print made bigger, and grey, which reads better than colour.
  async function picture(file) {
    let i; try { i = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { throw new Error('This browser cannot open that picture. Save it as JPG or PNG, or take a screenshot of it'); }
    const long = Math.max(i.width, i.height), k = Math.min(2600 / long, long < 1300 ? 2 : 1), c = Object.assign(document.createElement('canvas'), { width: Math.round(i.width * k), height: Math.round(i.height * k) }), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.filter = 'grayscale(1)'; g.drawImage(i, 0, 0, c.width, c.height); i.close(); return c;
  }
  const small = c => { const k = Math.min(1, 1100 / c.width), s = Object.assign(document.createElement('canvas'), { width: Math.round(c.width * k), height: Math.round(c.height * k) }); s.getContext('2d').drawImage(c, 0, 0, s.width, s.height); return s.toDataURL('image/jpeg', .7); };
  async function pdf(buf, say) {
    const P = await import(V + 'pdf/pdf.min.mjs'); P.GlobalWorkerOptions.workerSrc = V + 'pdf/pdf.worker.min.mjs'; let d; try { d = await P.getDocument({ data: buf, wasmUrl: V + 'pdfwasm/', isEvalSupported: false, disableFontFace: true }).promise; } catch (e) { throw new Error(e?.name === 'PasswordException' ? 'That PDF has a password. Save a copy without one' : 'That PDF could not be opened'); }
    try {
      if (d.numPages > 20) throw new Error('That PDF is over 20 pages. Upload just the sales pages'); const lines = [], pics = [];
      for (let n = 1; n <= d.numPages; n++) {
        say(`Reading page ${n} of ${d.numPages}`); const page = await d.getPage(n), items = (await page.getTextContent()).items.filter(t => t.str?.trim()).map(t => ({ s: t.str, x: t.transform[4], y: t.transform[5], h: Math.abs(t.transform[3]) || t.height || 8 }));
        if (items.map(t => t.s).join('').length > 15) { const rows = []; for (const t of items.sort((a, b) => b.y - a.y || a.x - b.x)) { const r = rows.at(-1); if (r && Math.abs(r.y - t.y) < t.h * .5) r.l.push(t); else rows.push({ y: t.y, l: [t] }); } lines.push(...rows.map(r => ({ text: r.l.sort((a, b) => a.x - b.x).map(t => t.s).join(' ') }))); continue; }
        // No text in it, so it is a scan: draw the page and read the picture.
        const one = page.getViewport({ scale: 1 }), view = page.getViewport({ scale: Math.min(3, 2400 / Math.max(one.width, one.height)) }), c = Object.assign(document.createElement('canvas'), { width: Math.ceil(view.width), height: Math.ceil(view.height) }); await page.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: view }).promise; lines.push(...await look(c, say)); if (pics.length < 5) pics.push(small(c));
      }
      return { lines, pics };
    } finally { d.loadingTask?.destroy(); }
  }
  /* Returns { csv } for a spreadsheet, or { lines, pics } for a PDF or picture. What the file is depends on what is in it, not its name. */
  async function read(file, say) {
    if (file.size > 25 * MB) throw new Error('That file is over 25 MB'); const buf = await file.arrayBuffer(), b = new Uint8Array(buf.slice(0, 12)), s = String.fromCharCode(...b);
    if (s.startsWith('PK')) return { csv: await excel(buf) }; if (s.startsWith('\xd0\xcf\x11\xe0')) throw new Error('That is an old Excel file. Save it as .xlsx or CSV'); if (s.startsWith('%PDF')) return pdf(buf, say);
    if (/^image\//.test(file.type) || /\.(jpe?g|png|webp|heic|heif|gif|bmp|tiff?)$/i.test(file.name)) { const c = await picture(file); return { lines: await look(c, say), pics: [small(c)] }; }
    if (/\.(csv|tsv|txt)$/i.test(file.name) || /^text\//.test(file.type)) return { csv: new TextDecoder().decode(buf) }; throw new Error('Use CSV, Excel, PDF or a photo');
  }
  return { read, stop() { ocr?.then(w => w.terminate()).catch(() => { }); ocr = null; } };
})();
