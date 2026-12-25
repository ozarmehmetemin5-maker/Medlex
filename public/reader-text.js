/* MEDLEX reader, part 1 of 3: text. Turns a page's blocks into an article, finds terms in both languages, knows where
   each word stands on the original page, and lays the Turkish over it. Book text only ever enters the page as text nodes. */
{
const R = window.ReaderCore ||= {};
const KIND = { term: 't', abbr: 'a', latin: 'l', drug: 'd', t: 't', a: 'a', l: 'l', d: 'd' };
const make = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids.filter(k => k != null && k !== false)); return e; };
const icon = (name, size = 20) => { const t = document.createElement('template'); t.innerHTML = Icon(name, size); return t.content.firstChild; };
const button = (cls, label, run, ico, size) => { const b = make('button', cls); b.type = 'button'; if (ico) { b.append(icon(ico, size)); if (/\bib\b/.test(cls)) b.setAttribute('aria-label', label); else b.append(make('span', '', label)); } else b.textContent = label; if (run) b.onclick = run; return b; };

/* ---------- terms ---------- */
const hitOf = new WeakMap(); // marked element -> {term, start, end, ambiguous, candidates, block, lang}
const knows = t => { const c = Words.get(t); return !!c && (c.known || !!Srs.knows?.(c)); };
const branch = () => R.book?.branch;
const englishHits = (text, d) => { try { return Terms.find(text, { context: d?.text, bookId: R.id, branch: branch() }); } catch (e) { console.error(e); return []; } };
const WORD = /[\p{L}\p{N}₀-₉]+(?:['’ʼ]\p{L}+)?/gu;
const ascii = w => Terms.asciiTr ? Terms.asciiTr(w) : w.toLocaleLowerCase('tr');
const stem = w => Terms.stemTr ? Terms.stemTr(w) : w.toLocaleLowerCase('tr');

// The Turkish wording of the English terms in one paragraph, found again inside its translation ("konjesyon" in "konjesyonun").
function turkishHits(text, source, d) {
  const want = [], add = (hit, phrase) => { const w = [...String(phrase).matchAll(WORD)].map(m => m[0]), s = w.map(stem); if (s.length && s.length < 8 && s.join('').length > 1) want.push({ hit, stems: s, bare: w.map(ascii) }); };
  const said = Terms.decisions?.(R.id) || {}, low = source.toLowerCase();
  for (const h of englishHits(source, d)) {
    const { t, tr, kind } = h.term;
    if (KIND[kind] === 'a') want.push({ hit: h, raw: [...t.matchAll(WORD)].map(m => m[0]) });
    if (!h.ambiguous) for (const p of String(tr).split(/[,;/()]/)) add(h, p);
    if (said[t]) add(h, said[t]);
  }
  for (const t of d?.tr?.terms || []) if (t?.t && t.tr && low.includes(String(t.t).toLowerCase())) { add({ term: t }, t.tr); if (KIND[t.kind] === 'a') want.push({ hit: { term: t }, raw: [...String(t.t).matchAll(WORD)].map(m => m[0]) }); }
  want.sort((a, b) => (b.stems || b.raw).length - (a.stems || a.raw).length);
  const words = [...text.matchAll(WORD)].map(m => ({ s: m.index, e: m.index + m[0].length, raw: m[0].replace(/['’ʼ].*$/, ''), k: stem(m[0]), a: ascii(m[0]) })), taken = new Set(), out = [];
  for (const w of want) for (let i = 0; i + (w.stems || w.raw).length <= words.length; i++) {
    const len = (w.stems || w.raw).length;
    if (!(w.raw ? w.raw.every((x, n) => words[i + n].raw === x) : w.stems.every((x, n) => words[i + n].k === x || (w.bare[n].length > 4 && words[i + n].a.startsWith(w.bare[n]) && words[i + n].a.length < w.bare[n].length + 8)))) continue;
    let free = true; for (let n = 0; n < len; n++) if (taken.has(i + n)) free = false;
    if (!free) continue;
    for (let n = 0; n < len; n++) taken.add(i + n);
    out.push({ ...w.hit, start: words[i].s, end: words[i + len - 1].e });
  }
  return out.sort((a, b) => a.start - b.start);
}
// Words every medical student knows stay tappable but are not underlined unless all terms are asked for.
const BASIC = new Set('heart blood lung lungs liver kidney kidneys brain skin bone bones muscle muscles stomach patient disease diseases disorder syndrome symptom symptoms sign diagnosis treatment therapy drug drugs infection inflammation pain fever cancer cell cells tissue organ vein veins artery arteries nerve nerves virus bacteria hormone hormones enzyme enzymes protein proteins glucose oxygen dose chronic acute fatigue cough death mortality blood pressure heart failure heart rate vomiting nausea water sodium urine surgery physical examination clinical examination'.split(' ').concat(['lateral', 'bilateral', 'unilateral', 'anterior', 'posterior', 'proximal', 'distal', 'world health organization', 'blood pressure', 'heart failure', 'heart rate', 'side effect', 'physical examination']));
const plainHead = b => b?.type === 'h';
// Which hits are drawn: all of them, only the first of each unknown term on the page, or none. The rest stay tappable on the original.
function drawn(hits, seen) {
  if (R.p.marks === 'off') return [];
  if (R.p.marks === 'all') return hits;
  return hits.filter(h => { const k = Srs.key(h.term.t); if (seen.has(k) || BASIC.has(k) || knows(h.term.t)) return false; seen.add(k); return true; });
}

/* ---------- finding a passage again ---------- */
function squeeze(s, fold) { // one space for any gap, plain quotes and dashes; map leads back to the original places
  let out = '', gap = false; const map = [];
  for (let i = 0; i < s.length; i++) {
    let c = s[i];
    if (c === '\u00AD') continue;
    if (/\s/.test(c)) { gap = out.length > 0; continue; }
    if (gap) { out += ' '; map.push(i - 1); gap = false; }
    if (/[“”„«»]/.test(c)) c = '"'; else if (/[‘’ʼ]/.test(c)) c = "'"; else if (/[‐-―−]/.test(c)) c = '-';
    if (fold) { const l = c.toLowerCase(); c = l.length === 1 ? l : c; }
    out += c; map.push(i);
  }
  return { text: out, map };
}
function locate(hay, needle, { all = false, fold = false } = {}) {
  const h = squeeze(hay, fold), n = squeeze(String(needle || ''), fold).text, out = []; if (!n) return out;
  for (let i = h.text.indexOf(n); i >= 0; i = h.text.indexOf(n, i + n.length)) { out.push([h.map[i], h.map[i + n.length - 1] + 1]); if (!all || out.length > 200) break; }
  return out;
}
// A quotation from an answer may be shortened or cut at a line end: try all of it, then its longest opening.
function locateQuote(hay, quote) {
  const q = String(quote || '').replace(/^[\s"“…]+|[\s"”…]+$/g, ''); let hit = locate(hay, q, { fold: true })[0];
  const words = q.split(/\s+/); for (let n = Math.min(words.length - 1, 14); !hit && n >= 4; n -= 2) hit = locate(hay, words.slice(0, n).join(' '), { fold: true })[0];
  return hit;
}
const highlights = (n, lang) => Store.all('note').filter(x => x.kind === 'highlight' && x.book === R.id && +x.page === n && (x.lang || 'en') === lang && x.quote);
function lightsIn(text, n, lang, blockId) {
  const out = [];
  for (const h of highlights(n, lang)) if (!h.block || h.block === blockId) { const p = locate(text, h.quote)[0]; if (p) out.push({ a: p[0], b: p[1], cls: 'hl c-' + (/^\w+$/.test(h.color) ? h.color : 'sari'), note: h.id }); }
  if (R.query) for (const [a, b] of locate(text, R.query, { all: true, fold: true })) out.push({ a, b, cls: 'found' });
  return out;
}

/* ---------- text with its marks ---------- */
function rich(text, hits, lights, info) {
  const cuts = new Set([0, text.length]); for (const h of hits) cuts.add(h.start).add(h.end); for (const l of lights) cuts.add(l.a).add(l.b);
  const at = [...cuts].filter(x => x >= 0 && x <= text.length).sort((a, b) => a - b), out = document.createDocumentFragment();
  for (let i = 0; i + 1 < at.length; i++) {
    const a = at[i], b = at[i + 1]; let node = document.createTextNode(text.slice(a, b));
    const h = hits.find(x => x.start <= a && x.end >= b);
    if (h) {
      const m = make('span', 'mk ' + (KIND[h.term.kind] || 't') + (knows(h.term.t) ? ' known' : ''), node); m.tabIndex = 0; m.setAttribute('role', 'button');
      hitOf.set(m, { ...h, ...info, text }); node = m;
    }
    for (const l of lights) if (l.a <= a && l.b >= b) { const m = make('mark', l.cls, node); if (l.note) m.dataset.note = l.note; node = m; }
    out.append(node);
  }
  return out;
}

/* ---------- blocks ---------- */
const MARKER = /^\s*([•▪◦●■–—*-]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)])\s+/;
const KICKER = /^(chapter|part|section|unit|bölüm|kısım|ünite)\s+[\divxlc]+\.?$|^\d+\.?\s*(bölüm|kısım|ünite)$/i;
const blocksOf = d => d?.tr?.ocr?.length && !(d.job?.ocr?.length > d.tr.ocr.length) ? d.tr.ocr : d?.job?.ocr?.length ? d.job.ocr : d?.pc?.blocks || [];
const translated = (d, id) => d?.job?.got?.[id] ?? d?.tr?.blocks?.[id];
const flat = v => Array.isArray(v) ? v.map(r => Array.isArray(r) ? r.join(' ') : r).join(' ') : String(v ?? '');

function faceOf(b, ctx) { // what this block shows now
  const tr = translated(ctx.d, b.id), en = { v: b.rows?.length ? b.rows : b.text || '', lang: 'en' };
  if (ctx.lang === 'en' || (ctx.lang === 'flip' && R.englishFace(b.id))) return en;
  return tr == null || (typeof tr === 'string' && !tr.trim()) ? { ...en, wait: true } : { v: tr, lang: 'tr' };
}
function fill(node, text, b, ctx, face) {
  text = String(text ?? ''); const source = flat(b.rows?.length ? b.rows : b.text);
  const hits = face.wait || plainHead(b) ? [] : drawn(face.lang === 'tr' ? turkishHits(text, source, ctx.d) : englishHits(text, ctx.d), ctx.seen[face.lang]);
  node.append(rich(text, hits, face.wait ? [] : lightsIn(text, ctx.n, face.lang, b.id), { block: b.id, lang: face.lang, n: ctx.n }));
}
function tableNode(b, ctx, face) {
  const rows = Array.isArray(face.v) ? face.v.filter(Array.isArray) : null, wrap = make('div', 'tbl');
  if (!rows?.length) { const p = make('p'); fill(p, flat(face.v), b, ctx, face); wrap.append(p); return wrap; }
  const t = make('table'), cols = Math.max(...rows.map(r => r.length)), head = make('thead'), body = make('tbody');
  rows.forEach((r, i) => { const tr = make('tr'); for (let c = 0; c < cols; c++) { const cell = make(i ? 'td' : 'th'); if (!i) cell.scope = 'col'; fill(cell, r[c], b, ctx, face); if (String(r[c] ?? '').length < 13) cell.className = 'nw'; tr.append(cell); } (i ? body : head).append(tr); });
  t.append(head, body); wrap.append(t); wrap.tabIndex = -1; return wrap;
}
function figureNode(b, ctx) {
  const box = b.box, size = ctx.d.pc || {}, f = make('figure'), hold = make('button', 'rdFig skel'), img = make('img'); hold.type = 'button';
  const ratio = box && size.w ? (box[2] * size.w) / Math.max(1, box[3] * size.h) : 1.5; hold.style.aspectRatio = ratio.toFixed(3); hold.style.width = `min(100%,${Math.round(Math.min(ratio, 2.4) * 380)}px)`;
  hold.setAttribute('aria-label', 'Şekli büyüt'); img.alt = ''; hold.append(img); f.append(hold);
  R.figure(ctx.n, b.id).then(url => { if (!url) throw 0; img.onload = () => { hold.classList.remove('skel'); hold.style.aspectRatio = ''; }; img.src = url; hold.onclick = () => R.enlarge(url, f.querySelector('figcaption')?.textContent || b.text || ''); })
    .catch(() => { hold.replaceWith(make('p', 'muted small', 'Bu şekil sayfadan alınamadı; özgün sayfada görebilirsin.')); });
  return f;
}
function blockNode(b, ctx) {
  const face = faceOf(b, ctx); let n;
  if (b.type === 'h') { const l = Math.min(3, Math.max(1, b.level || 2)); n = make(KICKER.test(String(b.text).trim()) ? 'p' : 'h' + (l + 1)); if (n.tagName === 'P') n.className = 'ch'; fill(n, face.v, b, ctx, face); }
  else if (b.type === 'table') n = tableNode(b, ctx, face);
  else if (b.type === 'figure') n = figureNode(b, ctx);
  else if (b.type === 'li') { n = make('li'); const s = flat(face.v), m = s.match(MARKER); n.append(make('span', 'bul', m && /[\da-z]/i.test(m[1]) ? m[1] : '•')); const t = make('span', 'rdTx'); fill(t, m ? s.slice(m[0].length) : s, b, ctx, face); n.append(t); }
  else { n = make(ctx.as || 'p', { note: 'fn', caption: 'cap', formula: 'fx' }[b.type] || ''); fill(n, flat(face.v), b, ctx, face); }
  n.dataset.b = b.id; n.classList.add('bk'); n.lang = face.lang; if (face.wait) n.classList.add('wait');
  return n;
}
function warnNode(b, d) {
  const w = d.tr?.warn?.[b.id]; if (!w) return null;
  const p = make('div', 'rdWarn', icon('warn', 20), make('span', '', String(w))); p.dataset.warn = b.id;
  p.append(button('btn quiet', 'Özgünü göster', () => R.compare(b.id))); return p;
}

// The whole page as an article. lang: 'tr', 'en' or 'flip' (phone: each paragraph turns between the two).
function article(n, d, lang) {
  const art = make('article', 'rdArt ' + { tr: 'rdTr', en: 'rdEn', flip: 'flip' }[lang]), ctx = { n, d, lang, seen: { en: new Set(), tr: new Set() } }, blocks = blocksOf(d); let list = null, notes = null, before = '';
  art.ctx = ctx;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i], next = blocks[i + 1]; let node;
    if (b.type !== 'li') list = null; if (b.type !== 'note') notes = null; const prev = before; before = b.type === 'caption' && ['table', 'figure'].includes(next?.type || before) ? 'table' : b.type;
    if (b.type === 'caption' && next?.type === 'table') { // caption first, then its table
      before = 'table'; node = blockNode(next, ctx); const t = node.querySelector('table'), c = blockNode(b, { ...ctx, as: 'caption' }); if (t) t.prepend(c); else node.prepend(c); art.append(node); i++;
      const w = warnNode(next, d); if (w) art.append(w); continue;
    }
    if (b.type === 'figure') { node = blockNode(b, ctx); if (next?.type === 'caption') { node.append(blockNode(next, { ...ctx, as: 'figcaption' })); node.querySelector('img')?.setAttribute('alt', flat(next.text).slice(0, 200)); i++; } art.append(node); continue; }
    node = blockNode(b, ctx);
    if (b.type === 'li') { if (!list) art.append(list = make('ul', 'rdList')); list.append(node); }
    else if (b.type === 'note') { if (!notes) art.append(notes = make('div', 'rdNotes' + (['table', 'figure'].includes(prev) ? ' own' : ''))); notes.append(node); }
    else art.append(node);
    if (lang !== 'en') { const w = warnNode(b, d); if (w) (list || art).append(w); }
  }
  return art;
}
function redraw(art, id) { // one block again, in place; returns the new node
  const old = art.querySelector(`[data-b="${CSS.escape(id)}"]`), b = blocksOf(art.ctx.d).find(x => x.id === id); if (!old || !b) return null;
  if (b.type === 'figure') return old;
  const as = { CAPTION: 'caption', FIGCAPTION: 'figcaption' }[old.tagName], node = blockNode(b, { ...art.ctx, as }), cap = old.querySelector('caption');
  if (cap) node.querySelector('table')?.prepend(cap);
  if (old.classList.contains('on')) node.classList.add('on');
  old.replaceWith(node); return node;
}

/* ---------- words on the original page ---------- */
function indexText(v) { // one running string for the text layer, with line-end hyphens undone, and the way back to its nodes
  if (v.index) return v.index;
  const segs = []; let str = '', top = null, broke = false;
  const walk = document.createTreeWalker(v.text, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    if (node.nodeType === 1) { if (node.tagName === 'BR') broke = true; continue; }
    if (!node.data) continue;
    const y = node.parentElement?.style.top || ''; if (top !== null && y !== top && Math.abs(parseFloat(y) - parseFloat(top)) > .35) broke = true; top = y;
    if (broke && str) {
      if (/[\p{L}][-\u00AD\u2010]$/u.test(str) && /^\p{Ll}/u.test(node.data)) { str = str.slice(0, -1); segs.at(-1).len--; }
      else if (!/\s$/.test(str)) str += ' ';
    }
    broke = false; segs.push({ node, at: str.length, len: node.data.length }); str += node.data;
  }
  return v.index = { str, segs };
}
function placeIn(ix, pos, end) { // position in the string -> [node, offset]
  let lo = 0, hi = ix.segs.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ix.segs[m].at <= pos - (end ? 1 : 0)) lo = m; else hi = m - 1; }
  const s = ix.segs[lo]; return s ? [s.node, Math.max(0, Math.min(s.len, pos - s.at))] : null;
}
function rectsOf(v, a, b, frame) { // places of str[a..b) as fractions of the page
  const ix = indexText(v), p = placeIn(ix, a), q = placeIn(ix, b, true); if (!p || !q) return [];
  const r = document.createRange(); try { r.setStart(...p); r.setEnd(...q); } catch { return []; }
  const out = [];
  for (const c of r.getClientRects()) {
    if (c.width < 1 || c.height < 1) continue;
    const box = { x: (c.left - frame.left) / frame.width, y: (c.top - frame.top) / frame.height, w: c.width / frame.width, h: c.height / frame.height }, last = out.at(-1);
    if (last && Math.abs(last.y - box.y) < box.h * .5 && box.x < last.x + last.w + .02 && box.x > last.x - .02) { const e = Math.max(last.x + last.w, box.x + box.w); last.x = Math.min(last.x, box.x); last.w = e - last.x; last.h = Math.max(last.h, box.h); } else out.push(box);
  }
  return out;
}
function offsetIn(ix, node, off) { const s = ix.segs.find(x => x.node === node); return s ? s.at + Math.min(off, s.len) : -1; }
const pct = x => (x * 100).toFixed(3) + '%';
const put = (e, r) => { e.style.cssText = `left:${pct(r.x)};top:${pct(r.y)};width:${pct(r.w)};height:${pct(r.h)}`; return e; };

function markPage(v, d) { // term underlines, highlights and search hits over the original
  const frame = v.el.getBoundingClientRect(); if (!frame.width || !v.drawn) return;
  const ix = indexText(v), over = document.createDocumentFragment(), under = document.createDocumentFragment();
  if (!v.hits) v.hits = englishHits(ix.str, { text: ix.str }).map(h => ({ ...h, lang: 'en', n: v.n, text: ix.str, rects: rectsOf(v, h.start, h.end, frame) })).filter(h => h.rects.length);
  const covered = R.mode === 'overlay' && d?.tr;
  const heads = blocksOf(d).filter(b => plainHead(b) && b.box).map(b => b.box), inHead = h => { const r = h.rects[0], x = r.x + r.w / 2, y = r.y + r.h / 2; return heads.some(b => x >= b[0] && x <= b[0] + b[2] && y >= b[1] - .003 && y <= b[1] + b[3] + .003); };
  if (!covered) for (const h of drawn(v.hits.filter(h => !inHead(h)), new Set())) h.rects.forEach((r, i) => {
    const m = put(make('span', 'mk ' + (KIND[h.term.kind] || 't') + (knows(h.term.t) ? ' known' : '')), r); hitOf.set(m, h);
    if (!i) { m.setAttribute('role', 'button'); m.setAttribute('aria-label', h.term.t + ', terim'); m.tabIndex = R.mode === 'dual' ? -1 : 0; }
    over.append(m);
  });
  const paint = (a, b, cls, note) => { for (const r of rectsOf(v, a, b, frame)) { const m = put(make('span', cls), r); if (note) m.dataset.note = note; under.append(m); } };
  for (const h of highlights(v.n, 'en')) { const p = locate(ix.str, h.quote)[0]; if (p) paint(...p, 'hl c-' + (/^\w+$/.test(h.color) ? h.color : 'sari'), h.id); }
  if (R.query) for (const [a, b] of locate(ix.str, R.query, { all: true, fold: true })) paint(a, b, 'found');
  v.marks.replaceChildren(over); v.lights.replaceChildren(under);
}

/* ---------- Turkish laid over the page ---------- */
function pageColours(canvas) { // a small copy of the page, to match each patch to its paper and ink
  const w = Math.min(560, canvas.width), h = Math.round(canvas.height * w / canvas.width); if (!w || !h) return null;
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true });
  try { g.drawImage(canvas, 0, 0, w, h); const { data } = g.getImageData(0, 0, w, h); c.width = 0; return { w, h, data }; } catch { return null; }
}
function coloursIn(px, [x, y, w, h]) {
  if (!px) return { paper: '#fff', ink: '#1d1030' };
  const x0 = Math.max(0, Math.floor(x * px.w) - 1), x1 = Math.min(px.w - 1, Math.ceil((x + w) * px.w) + 1), y0 = Math.max(0, Math.floor(y * px.h) - 1), y1 = Math.min(px.h - 1, Math.ceil((y + h) * px.h) + 1), count = new Map();
  const at = (i, j) => { const k = (j * px.w + i) * 4; return [px.data[k], px.data[k + 1], px.data[k + 2]]; };
  for (let i = x0; i <= x1; i += 2) for (const j of [y0, y1]) { const c = at(i, j).map(v => v >> 2).join(); count.set(c, (count.get(c) || 0) + 1); }
  const paper = [...count].sort((a, b) => b[1] - a[1])[0]?.[0].split(',').map(v => Math.min(255, v * 4 + 3)) || [255, 255, 255];
  let far = 0, ink = [29, 16, 48];
  for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) { const c = at(i, j), d = Math.abs(c[0] - paper[0]) + Math.abs(c[1] - paper[1]) + Math.abs(c[2] - paper[2]); if (d > far) { far = d; ink = c; } }
  return { paper: `rgb(${paper})`, ink: far > 240 ? `rgb(${ink})` : '#1d1030' };
}
function footOf(px, [x, y, w, h], most) { // how far below the box the paper may be covered without hiding a printed rule
  if (!px) return most; const x0 = Math.floor(x * px.w), x1 = Math.min(px.w - 1, Math.ceil((x + w) * px.w)), from = Math.round((y + h * .9) * px.h), to = Math.ceil((y + h + most) * px.h), at = i => px.data[i * 4] + px.data[i * 4 + 1] + px.data[i * 4 + 2];
  for (let j = from; j <= to && j < px.h; j++) { let n = 0; const paper = at(j * px.w + Math.max(0, x0 - 2)); for (let i = x0; i <= x1; i++) if (Math.abs(at(j * px.w + i) - paper) > 60) n++; if (n > (x1 - x0) * .8) return Math.max(0, (j - 1) / px.h - y - h); }
  return most;
}
const PAD = .004, FOOT = .0075; // the patch reaches a little past the letters it covers; the tails of g, p and y need most
function patchPage(v, d) {
  if (R.mode !== 'overlay' || !(d?.tr || d?.job) || !v.drawn) { v.patches.replaceChildren(); return; }
  const blocks = blocksOf(d).filter(b => b.box && b.type !== 'figure' && b.type !== 'formula'), all = blocksOf(d).filter(b => b.box).flatMap(b => b.parts?.length ? b.parts : [b.box]), px = v.px ||= pageColours(v.canvas), ctx = { n: v.n, d, lang: 'tr', seen: { en: new Set(), tr: new Set() } };
  const H = v.width / v.size.w * v.size.h, made = [];
  v.patches.replaceChildren();
  const put1 = (b, box, face, node, chars) => {
    const [x, y, w, h] = box, p = make('div', 'patch bk ' + b.type), in_ = make('div', 'pin', node), col = coloursIn(px, box);
    // room below, up to the next thing in the same column
    const below = Math.min(1, ...all.filter(o => o[1] >= y + h - .004 && o[0] < x + w && o[0] + o[2] > x).map(o => o[1])) - (y + h), room = h + Math.max(0, Math.min(below - .006, h * .4 + .008)), hpx = h * H, wpx = w * v.width;
    const est = b.type === 'table' ? hpx / ((b.rows?.length || 4) * 1.75) : Math.min(hpx / 1.12, Math.sqrt(wpx * hpx / (Math.max(1, chars) * .575)));
    p.style.cssText = `left:${pct(x - PAD)};top:${pct(y - PAD * .6)};width:${pct(w + PAD * 2)};min-height:${pct(h + PAD * .6 + footOf(px, box, Math.min(FOOT, Math.max(.0015, below * .6))))}`; p.style.setProperty('--paper', col.paper); p.style.setProperty('--pink', col.ink);
    p.dataset.b = b.id; p.lang = 'tr'; if (d.job && !v.laid?.has(b.id)) { p.classList.add('new'); (v.laid ||= new Set()).add(b.id); } p.append(in_); v.patches.append(p); made.push({ p, in_, est, room: room * H, wide: wpx });
  };
  for (const b of blocks) {
    const face = faceOf(b, ctx); if (face.wait) continue; const src = flat(b.rows?.length ? b.rows : b.text);
    if (b.type === 'table') { put1(b, b.box, face, tableNode(b, ctx, face), src.length); continue; }
    const parts = b.parts?.length > 1 ? b.parts : [b.box], area = parts.reduce((s, q) => s + q[2] * q[3], 0), text = flat(face.v); let from = 0;
    parts.forEach((box, i) => { // a paragraph that goes on in the next column is shared out by the room each half has
      let to = i === parts.length - 1 ? text.length : from + Math.round(text.length * box[2] * box[3] / area); while (to < text.length && !/\s/.test(text[to])) to++;
      const node = document.createDocumentFragment(); if (b.type === 'li' && !i && !b.ordered && !MARKER.test(text)) node.append('• '); fill(node, text.slice(from, to).trim(), b, ctx, face); put1(b, box, face, node, src.length * box[2] * box[3] / area); from = to;
    });
  }
  // the largest size that fits, found for all patches at once so the page is laid out only a few times
  for (const m of made) { m.lo = m.est * .58; m.hi = m.est * 1.02; }
  for (let step = 0; step < 7; step++) {
    for (const m of made) { m.mid = (m.lo + m.hi) / 2; m.in_.style.fontSize = m.mid + 'px'; }
    for (const m of made) m.fits = m.in_.offsetHeight <= m.room + 1 && m.in_.scrollWidth <= m.in_.clientWidth + 1;
    for (const m of made) if (m.fits) m.lo = m.mid; else m.hi = m.mid;
  }
  for (const m of made) {
    const least = m.est * .72, size = Math.max(least, m.lo), cut = m.lo < least; m.in_.style.fontSize = `calc(var(--pw)*${(size / v.width).toFixed(6)})`;
    if (cut) { m.p.classList.add('cut'); m.p.style.height = pct(m.room / H); } if (cut || size < 10.5) m.p.classList.add('tiny');
  }
}

Object.assign(R, { BASIC, KIND, make, icon, button, hitOf, knows, englishHits, turkishHits, locate, locateQuote, blocksOf, translated, flat, article, blockNode, redraw, indexText, rectsOf, offsetIn, markPage, patchPage, highlights, pct });
}
