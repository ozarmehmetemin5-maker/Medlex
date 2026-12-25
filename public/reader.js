/* MEDLEX reader, part 3 of 3: the reading desk. Opens a book, turns and draws pages, shows the translation beside, instead of
   or over the page, runs translations and keeps the reader's place. Text work is in reader-text.js; the side panel, drawer,
   selection bar and notes are in reader-panel.js. All three share window.ReaderCore. */
{
const R = window.ReaderCore ||= {}, { make, icon, button } = R, esc = v => Shell.esc(v), calm = () => Shell.calm();
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), wait = ms => new Promise(r => setTimeout(r, ms)), num = n => Number(n || 0).toLocaleString('tr-TR');
const idle = fn => window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 600 }) : setTimeout(fn, 60);
const MODES = [['original', 'Orijinal', 'original'], ['dual', 'Yan yana', 'dual'], ['turkish', 'Türkçe', 'turkish'], ['overlay', 'Sayfa üstünde', 'overlay']];
const STEPS = [.5, .67, .8, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4], CAP = 1180; // reading a page wider than this strains the eye
const PANEL = '<svg class="i" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="3" y="4.5" width="18" height="15" rx="1.8"/><path d="M14.5 4.5v15"/><circle class="n" cx="17.8" cy="9" r="1.1"/></svg>';
const DEFAULTS = { mode: '', solo: 'width', dual: 'width', over: 'lens', theme: '', size: 17, wide: 'orta', font: 'kitap', marks: 'unknown', night: 'soluk', panel: true, panelW: 392 };
Object.assign(R, { id: null, book: null, h: null, n: 0, pages: 0, flow: false, mode: 'dual', form: 'desktop', turn: 0, data: new Map(), views: new Map(), figures: new Map(), jobs: new Map(), flips: new Set(), flipAll: 'tr', active: null, query: '', p: { ...DEFAULTS }, open: false });

/* ---------- frame ---------- */
const ib = (act, label, ico, more = '') => `<button type="button" class="ib" data-do="${act}" aria-label="${label}" title="${label}" ${more}>${ico[0] === '<' ? ico : Icon(ico)}</button>`;
const FRAME = `<div class="rd" data-form="desktop">
  <header class="rdTop">
    <div class="rdLeft">${ib('back', 'Kitaplığa dön', 'back')}${ib('drawer', 'İçindekiler', 'outline', 'aria-expanded="false"')}<div class="rdTitle"><b></b><span></span></div></div>
    <div class="seg rdModes" role="group" aria-label="Görünüm">${MODES.map(([k, n, i]) => `<button type="button" data-mode="${k}" aria-pressed="false" title="${n}">${Icon(i, 20)}<span>${n}</span></button>`).join('')}</div>
    <div class="rdTools">${ib('search', 'Kitapta ara', 'search')}${ib('look', 'Yazı ve görünüm', 'text', 'aria-expanded="false"')}${ib('mark', 'Yer imi koy', 'bookmark', 'aria-pressed="false"')}${ib('moon', 'Gece görünümü', 'moon', 'aria-pressed="false"')}${ib('panel', 'Yan panel', PANEL, 'aria-expanded="false"')}${ib('more', 'Diğer işlemler', 'more', 'aria-expanded="false"')}</div>
  </header>
  <div class="rdBody">
    <aside class="rdDrawer" aria-label="Kitap içinde gezin" hidden></aside>
    <div class="rdStage">
      <div class="rdRun" hidden></div>
      <div class="rdDock" role="group" aria-label="Sayfa araçları">
        ${ib('prev', 'Önceki sayfa', 'back')}<form class="pn num"><input name="page" inputmode="text" autocomplete="off" enterkeyhint="go" aria-label="Sayfa numarası"><span></span></form>${ib('next', 'Sonraki sayfa', 'next')}<i class="ln"></i>
        <span class="zoom">${ib('out', 'Küçült', '<svg class="i" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M5 12h14"/></svg>')}<button type="button" class="pc num" data-do="fit" title="Genişliğe veya sayfaya sığdır"></button>${ib('in', 'Büyüt', '<svg class="i" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>')}<i class="ln"></i></span>
        <button type="button" class="ib modeBtn" data-do="modes" aria-expanded="false" aria-label="Görünüm">${Icon('dual')}</button>
        ${ib('lens', 'Sayfayı açıkla', 'lens')}${ib('marks', 'Terim işaretleri', 'highlight', 'aria-expanded="false"')}
        <span class="split"><button type="button" class="btn go" data-do="translate">Sayfayı çevir</button><button type="button" class="btn caret" data-do="tmenu" aria-label="Çeviri seçenekleri" aria-expanded="false">${Icon('up', 16)}</button></span>
      </div>
      <div class="rdSheet"><div class="rdPane a" tabindex="0" role="region" aria-label="Özgün sayfa"></div><div class="rdPane b" tabindex="0" role="region" aria-label="Türkçe çeviri"></div></div>
    </div>
    <aside class="rdSide" aria-label="Yan panel" hidden></aside>
  </div>
  <p class="rdCredit" hidden></p>
  <p class="rdSay" role="status" aria-live="polite"></p>
</div>`;
const $ = (s, r = R.root) => r.querySelector(s), $$ = (s, r = R.root) => [...r.querySelectorAll(s)];
const say = t => { const p = $('.rdSay'); p.textContent = ''; setTimeout(() => p.textContent = t, 30); };

/* ---------- what the reader prefers, kept separately for phones ---------- */
const prefKey = () => R.form === 'phone' ? 'reader-phone' : 'reader';
let prefTimer;
function setPref(change) { Object.assign(R.p, change); clearTimeout(prefTimer); const k = prefKey(), v = { ...R.p }; prefTimer = setTimeout(() => Store.put('pref', k, v), 500); }
function readPrefs() { R.p = { ...DEFAULTS, ...(R.form === 'phone' ? { mode: 'original', size: 18, panel: false } : { mode: 'dual' }), ...Store.get('pref', prefKey()) }; if (!MODES.some(m => m[0] === R.p.mode)) R.p.mode = 'dual'; }
const themeNow = () => R.p.theme || (document.documentElement.dataset.theme === 'dark' || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme:dark)').matches) ? 'gece' : 'gun');
function dress() {
  const b = document.body, s = $('.rd').style, t = themeNow();
  if (R.open) { b.dataset.paper = t; b.dataset.night = R.p.night; }
  s.setProperty('--rs', R.p.size + 'px'); s.setProperty('--col', Math.round(R.p.size * ({ dar: 31, orta: 38, genis: 50 }[R.p.wide] || 38)) + 'px'); s.setProperty('--rf', R.p.font === 'sade' ? 'var(--ui)' : 'var(--read)'); s.setProperty('--side', R.p.panelW + 'px');
  const m = $('[data-do=moon]'); m.setAttribute('aria-pressed', t === 'gece'); m.replaceChildren(icon(t === 'gece' ? 'sun' : 'moon', 22)); m.title = t === 'gece' ? 'Gündüz görünümü' : 'Gece görünümü'; m.setAttribute('aria-label', m.title);
}

/* ---------- shape of the desk ---------- */
const usesPage = () => R.mode !== 'turkish' && !(R.mode === 'dual' && R.form === 'phone');
const usesText = () => R.mode === 'turkish' || R.mode === 'dual';
const onCanvas = () => usesPage() && !R.flow;
function measure() {
  const w = R.root.clientWidth || innerWidth, h = innerHeight, form = w < 720 ? 'phone' : w < 1100 ? 'tablet' : 'desktop', was = R.form;
  R.form = form; const rd = $('.rd'); rd.dataset.form = form; rd.dataset.split = form === 'tablet' && h > w ? 'stack' : 'side'; return was !== form;
}
function shape() { // mode and layout attributes; the pages themselves are drawn by place()
  const rd = $('.rd'), both = R.mode === 'dual' && R.form !== 'phone';
  rd.dataset.mode = R.mode; rd.dataset.flow = R.flow ? '1' : ''; rd.dataset.both = both ? '1' : '';
  $('.rdPane.a').hidden = !usesPage(); $('.rdPane.b').hidden = !usesText();
  $$('.rdModes button').forEach(b => { b.setAttribute('aria-pressed', b.dataset.mode === R.mode); b.hidden = R.flow && b.dataset.mode === 'overlay'; });
  const m = MODES.find(x => x[0] === R.mode), mb = $('.modeBtn'); mb.replaceChildren(icon(m[2], 22)); mb.setAttribute('aria-label', 'Görünüm: ' + m[1]);
  $('.rdDock .zoom').hidden = !(onCanvas() && R.mode !== 'dual') || R.form === 'phone';
}
function setMode(mode, keep) {
  if (R.flow && mode === 'overlay') mode = 'dual';
  if (mode === R.mode && !keep) return;
  const y = R.active ? null : ratioY(); R.mode = mode; setPref({ mode }); shape(); place({ y: y ?? 0, block: R.active, still: true }); R.panel?.modeChanged?.();
}
const mainPane = () => usesPage() ? $('.rdPane.a') : $('.rdPane.b');
const anchor = () => { // the paragraph at the top of the reading column, and how much of it has been passed
  const p = mainPane(); if (onCanvas() || p.scrollTop < 4) return null; const top = p.getBoundingClientRect().top; for (const e of $$('.rdArt .bk', p)) { const r = e.getBoundingClientRect(); if (r.bottom > top + 2) return { b: e.dataset.b, o: +((top - r.top) / Math.max(1, r.height)).toFixed(3) }; } return null; };
const toAnchor = a => { const p = mainPane(), e = a && !onCanvas() && p.querySelector(`.rdArt .bk[data-b="${CSS.escape(a.b)}"]`); if (!e) return false; const r = e.getBoundingClientRect(); p.scrollTop += r.top - p.getBoundingClientRect().top + a.o * r.height; return true; };
const ratioY = () => { const p = mainPane(); return p.scrollHeight > p.clientHeight + 4 ? +(p.scrollTop / p.scrollHeight).toFixed(4) : 0; };

/* ---------- page data: blocks and saved translation ---------- */
function load(n) {
  let d = R.data.get(n); if (d) { R.data.delete(n); R.data.set(n, d); return d; }
  const h = R.h, id = R.id; d = { n, pc: null, tr: null, ready: false, job: R.jobs.get(n) || null };
  d.wait = Promise.all([h.page(n).catch(e => { d.error = e; return null; }), Promise.resolve(MedAI.cached ? MedAI.cached(id, n) : Store.pageGet(id, 'tr', n)).catch(() => null)]).then(([pc, tr]) => { d.pc = pc || { n, blocks: [], scanned: false, chars: 0 }; d.tr = d.tr || tr || null; d.text = d.pc.blocks.map(b => R.flat(b.rows?.length ? b.rows : b.text)).join('\n'); d.ready = true; return d; });
  R.data.set(n, d);
  for (const k of R.data.keys()) { if (R.data.size <= 14) break; if (Math.abs(k - R.n) > 1 && !R.jobs.has(k)) { R.data.delete(k); for (const [f, p] of R.figures) if (f.startsWith(k + ':')) { p.then(u => u && URL.revokeObjectURL(u)).catch(() => { }); R.figures.delete(f); } } }
  return d;
}
R.figure = (n, blockId) => { const k = n + ':' + blockId; if (!R.figures.has(k)) R.figures.set(k, Promise.resolve(R.h.figure(n, blockId)).then(b => b ? URL.createObjectURL(b) : null)); return R.figures.get(k); };
const whole = tr => !!tr && !tr.missing && !tr.cut, hasTr = n => whole(R.data.get(n)?.tr) || Store.pageList(R.id, 'tr').includes(n);

/* ---------- original page on canvas ---------- */
const free = c => { if (c) c.width = c.height = 0; };
function viewOf(n) {
  let v = R.views.get(n); if (v) return v;
  const layers = { lights: make('div', 'lights'), hot: make('div', 'hot'), canvas: make('canvas'), text: make('div', 'textLayer'), marks: make('div', 'marks'), patches: make('div', 'patches') };
  v = { n, ...layers, el: make('div', 'pgv', layers.canvas, layers.lights, layers.hot, layers.text, layers.marks, layers.patches), width: 0, drawn: '' }; layers.hot.hidden = true; v.el.view = v;
  R.views.set(n, v); return v;
}
function dropView(n) { const v = R.views.get(n); if (!v) return; v.ctrl?.abort(); free(v.canvas); v.el.remove(); R.views.delete(n); }
const zoomKey = () => R.mode === 'dual' ? 'dual' : R.mode === 'overlay' && R.form === 'phone' ? 'over' : 'solo', natural = v => v.size.w * 96 / 72;
function fitWidth(v) {
  const pane = $('.rdPane.a'), pad = R.form === 'phone' ? 0 : R.mode === 'dual' ? 0 : 52, room = Math.max(200, pane.clientWidth - pad), z = R.p[zoomKey()], ratio = v.size.w / v.size.h;
  if (z === 'lens') return Math.round(room * 1.75); // Turkish laid over a whole page is too small for a phone: start at about one column
  if (z === 'page') return Math.max(200, Math.min(room, (pane.clientHeight - (R.form === 'phone' ? 84 : 118)) * ratio));
  return z === 'width' || !(+z) ? Math.min(room, Math.max(CAP, 0)) : Math.max(160, natural(v) * z);
}
function setWidth(v, w) { v.width = w; v.el.style.width = w + 'px'; v.el.style.aspectRatio = v.size.w + '/' + v.size.h; v.el.style.setProperty('--pw', w + 'px'); scaleText(v); }
const scaleText = v => v.text.style.setProperty('--total-scale-factor', String(v.width / v.size.w));
const LIMIT = 15e6; // pixels in one canvas; phones refuse more
function draw(v) {
  const w = Math.round(v.width), dpr = Math.min(Math.max(1, devicePixelRatio || 1), 3, Math.sqrt(LIMIT / (w * w * v.size.h / v.size.w))), key = w + '@' + dpr.toFixed(2);
  if (v.want === key && !v.failed) return v.drawing;
  v.ctrl?.abort(); const ctrl = v.ctrl = new AbortController(), c = document.createElement('canvas'), h = R.h; v.want = key; v.failed = null;
  return v.drawing = (async () => {
    await h.render(v.n, c, { cssWidth: w, dpr, signal: ctrl.signal });
    if (ctrl.signal.aborted || h !== R.h) return free(c);
    c.removeAttribute('style'); const old = v.canvas; old.replaceWith(c); free(old); v.canvas = c; v.px = null; v.drawn = key; v.el.classList.add('in'); v.at = performance.now();
    if (!v.layered) { // the words are laid once; zooming only changes their scale
      const t = make('div', 'textLayer'); await Promise.resolve(h.textLayer(v.n, t, { cssWidth: w })).catch(() => { }); if (h !== R.h) return;
      v.text.replaceWith(t); v.text = t; v.layered = true; v.index = null; v.hits = null; scaleText(v);
    }
  })().catch(e => { free(c); if (ctrl.signal.aborted || e?.name === 'AbortError' || /cancel/i.test(e?.name || '')) { if (v.want === key) v.want = ''; return; } v.want = ''; v.failed = e || new Error('render'); });
}
function pageFailed(v) {
  v.el.querySelector('.rdOops')?.remove(); if (!v.failed) return;
  v.el.append(make('div', 'rdOops', icon('warn', 28), make('b', '', 'Bu sayfa çizilemedi'), make('p', 'muted', 'Dosyanın bu sayfası bozuk olabilir. Diğer sayfalar etkilenmez.'), button('btn', 'Yeniden dene', () => { v.want = ''; R.turn++; showOriginal(R.turn); })));
}
async function showOriginal(turn) {
  const n = R.n, pane = $('.rdPane.a');
  if (R.flow) { const d = load(n); if (!d.ready) await d.wait; if (turn !== R.turn) return; pane.replaceChildren(R.article(n, d, 'en')); return; }
  const v = viewOf(n);
  if (!v.size) { try { v.size = await R.h.size(n); } catch { v.size = { w: 595, h: 842 }; } if (turn !== R.turn) return; }
  const rd = $('.rd'), stack = (R.form === 'tablet' && innerHeight > R.root.clientWidth) || (R.mode === 'dual' && v.size.w > v.size.h * 1.25); rd.dataset.split = stack ? 'stack' : 'side'; // a wide page needs the whole width
  setWidth(v, fitWidth(v)); v.hot.hidden = true;
  if (pane.firstChild !== v.el) pane.replaceChildren(v.el);
  pane.classList.toggle('over', v.width > pane.clientWidth + 1); paintZoom();
  await draw(v); pageFailed(v); if (turn !== R.turn) return;
  dressPage(v);
}
function dressPage(v = R.views.get(R.n)) { if (!v?.el.isConnected || !v.drawn) return; const d = load(v.n); const run = () => { if (v.el.isConnected && v.n === R.n) { R.markPage(v, d); R.patchPage(v, d); if (R.active) hot(R.active); } }; R.markPage(v, d); d.ready ? run() : d.wait.then(run); }
function tidy() { for (const n of [...R.views.keys()]) if (Math.abs(n - R.n) > 1) dropView(n); }
function ahead(turn) { // the next page is drawn before it is asked for
  idle(async () => {
    for (const n of [R.n + 1, R.n - 1]) {
      if (turn !== R.turn || !R.h || n < 1 || n > R.pages) continue;
      const d = load(n); if (!onCanvas()) { await d.wait; continue; }
      if (n < R.n && R.views.has(n) && R.views.get(n).drawn) continue;
      const v = viewOf(n); if (!v.size) try { v.size = await R.h.size(n); } catch { continue; }
      if (turn !== R.turn) return; setWidth(v, fitWidth(v)); if (v.width < 2200) await draw(v);
    }
  });
}

/* ---------- translated page ---------- */
R.englishFace = id => R.flips.has(id) !== (R.flipAll === 'en');
async function showText(turn) {
  const n = R.n, pane = $('.rdPane.b'), d = load(n);
  if (!d.ready) { const t = setTimeout(() => { if (turn === R.turn) pane.replaceChildren(skeleton()); }, 120); await d.wait; clearTimeout(t); if (turn !== R.turn) return; }
  paintText(pane, d);
}
function skeleton() { const a = make('div', 'rdArt'); for (const w of ['46%', '100%', '96%', '99%', '61%', '100%', '94%', '72%']) { const s = make('div', 'skel'); s.style.cssText = `width:${w};height:${w === '46%' ? 30 : 16}px;margin-bottom:14px`; a.append(s); } return a; }
const offline = () => navigator.onLine === false;
function paintText(pane = $('.rdPane.b'), d = R.data.get(R.n)) {
  if (!d || !usesText()) return;
  const phone = R.form === 'phone', job = d.job, out = [];
  if (R.mode === 'dual' && phone && (d.tr || job)) out.push(flipBar());
  if (job?.err) out.push(notice('warn', job.err, job.final ? '' : 'Yeniden dene', () => translate(d.n))); else if (!job && d.tr && !whole(d.tr)) out.push(notice('page', d.stopped ? 'Çeviri durduruldu. Gelen paragraflar saklandı.' : 'Bu sayfanın bir bölümü henüz çevrilmedi.', 'Kalanını çevir', () => translate(d.n)));
  if (d.tr?.ocr) out.push(notice('image', 'Bu sayfa taranmış bir görüntü. Yazılar görüntüden okundu; küçük harflerde ve sayılarda yanılma olabilir, özgün sayfayla karşılaştır.'));
  if (!d.tr && (!job || (job.err && !Object.keys(job.got).length))) { if (!job) out.push(invitation(d)); if ((R.mode === 'turkish' || job) && d.pc.blocks.length && d.pc.chars > 0) { const a = R.article(d.n, d, 'en'); a.classList.add('faint'); out.push(a); } }
  else if (!R.blocksOf(d).length && job && !job.err) out.push(make('div', 'rdArt', make('p', 'stain', 'Sayfanın görüntüsü okunuyor. Bu, yazılı sayfalardan daha uzun sürer.')));
  else out.push(R.article(d.n, d, R.mode === 'dual' && phone ? 'flip' : 'tr'));
  pane.replaceChildren(...out); if (job) stainNext(d);
}
const notice = (ico, text, label, run) => { const e = make('div', 'rdNote', icon(ico, 20), make('p', '', text)); if (label) e.append(button('btn quiet', label, run)); return e; };
function flipBar() {
  const s = make('div', 'seg');
  for (const [k, n] of [['tr', 'Türkçe'], ['en', 'İngilizce']]) { const b = button('', n, () => { R.flipAll = k; R.flips.clear(); paintText(); }); b.setAttribute('aria-pressed', R.flipAll === k); s.append(b); }
  return make('div', 'rdFlip', s, make('p', 'muted', 'Bir paragrafa dokun, öteki dildeki hâli açılsın.'));
}
function invitation(d) {
  const e = make('div', 'rdAsk'), can = MedAI.available?.(), scan = d.pc.scanned, blank = !scan && !d.pc.chars && !d.pc.blocks.some(b => b.type === 'figure');
  const [title, text] = d.error ? ['Bu sayfanın yazıları okunamadı', 'Sayfayı özgün görünümde açabilirsin.'] : blank ? ['Bu sayfada yazı yok', 'Boş bir sayfa ya da yalnızca çizim olabilir.']
    : !can ? ['Bu sayfanın çevirisi yok', 'Çeviri için giriş yapman gerekiyor ya da yapay zekâ kapalı. Terimler, notlar ve daha önce çevrilmiş sayfalar çalışır.']
    : offline() ? ['Bağlantı yok', 'Çevrilmiş sayfalar açılır. Yeni sayfa çevirmek için internete bağlan.']
    : scan ? ['Bu sayfa taranmış', Shell.caps.images ? 'Yazılar resmin içinde olduğu için seçilemez. Çevirirken yapay zekâ sayfanın görüntüsünü okur.' : 'Yazılar resmin içinde ve bu görünümde görüntü okunamıyor. Sayfayı özgün hâliyle okuyabilirsin.']
    : ['Bu sayfa henüz çevrilmedi', 'Başlıklar, tablolar ve şekiller yerinde kalır; terimler kitap boyunca aynı karşılıkla çevrilir.'];
  e.append(make('h2', 't2', title), make('p', 'muted', text));
  if (can && !offline() && !blank && !d.error && (!scan || Shell.caps.images)) { const row = make('div', 'rdRow', button('btn main', 'Sayfayı çevir', () => translate(d.n))); if (R.pages > 1) row.append(button('btn', 'Birkaç sayfa çevir', askRange)); e.append(row); }
  return e;
}
function stainNext(d) { // the next paragraph to arrive wears the stain
  const art = $('.rdPane.b .rdArt'); if (!art) return;
  art.querySelectorAll('.stain').forEach(x => x.classList.remove('stain'));
  if (d.job && !d.job.err) art.querySelector('.bk.wait:not(figure)')?.classList.add('stain');
}

/* ---------- moving between pages ---------- */
function go(n, o = {}) {
  if (!R.h) return; n = clamp(Math.round(n) || 1, 1, R.pages);
  if (n === R.n && R.shown) { after(o); return; }
  leave(); o.dir ??= Math.sign(n - R.n); R.n = n; R.shown = true; R.active = null; R.flips.clear(); R.panel?.leaving?.(); place(o);
}
async function place(o = {}) { // shows page R.n in the current mode
  const turn = ++R.turn, sheet = $('.rdSheet'), t0 = performance.now(); paintDock(); shape(); tidy();
  const work = []; if (usesPage()) work.push(showOriginal(turn)); if (usesText()) work.push(showText(turn));
  if (!o.still) for (const p of $$('.rdPane')) { p.scrollTop = 0; if (!R.p.keepX) p.scrollLeft = 0; }
  if (o.y) scrollRatio(o.y);
  if (o.dir && !calm() && !o.still) sheet.animate([{ opacity: .35, transform: `translateX(${o.dir * 26}px)` }, { opacity: 1, transform: 'none' }], { duration: 190, easing: 'cubic-bezier(.2,.75,.2,1)' });
  await Promise.allSettled(work); if (turn !== R.turn) return;
  R.lastTurn = performance.now() - t0; if (!toAnchor(o.spot) && o.y) scrollRatio(o.y);
  R.ready?.(); R.ready = null; after(o); ahead(turn); progress(); R.panel?.pageChanged?.();
}
const scrollRatio = y => { const p = mainPane(); p.scrollTop = y * p.scrollHeight; };
async function after({ block, quote, flash }) {
  if (quote) { const d = await load(R.n).wait; return flashQuote(quote, d); }
  if (block) { const d = load(R.n); await d.wait; activate(block, { from: null, flash }); }
}
const turnBy = d => { const n = R.n + d; if (n < 1 || n > R.pages) { say(d < 0 ? 'Kitabın ilk sayfası.' : 'Kitabın son sayfası.'); nudge(d); return; } go(n, { dir: d }); say('Sayfa ' + labelOf(n)); };
const nudge = d => { if (!calm()) $('.rdSheet').animate([{ transform: 'none' }, { transform: `translateX(${-d * 14}px)` }, { transform: 'none' }], { duration: 220, easing: 'ease-out' }); };
function jump(page, o = {}) { // from an answer, a note or a search: remembers the way back
  const from = R.n, y = ratioY(); if (R.form === 'phone') R.panel?.shrink?.(); go(page, o);
  if (from !== +page) Shell.toast(`s. ${labelOf(+page)} açıldı.`, { label: `s. ${labelOf(from)} sayfasına dön`, action: () => go(from, { y }) });
}
function flashQuote(quote, d) {
  const v = R.views.get(R.n); let block = R.blocksOf(d).find(b => R.locateQuote(R.flat(b.rows?.length ? b.rows : b.text), quote));
  if (onCanvas() && v?.drawn) { const ix = R.indexText(v), hit = R.locateQuote(ix.str, quote); if (hit) { const f = v.el.getBoundingClientRect(), rs = R.rectsOf(v, ...hit, f); for (const r of rs) { const m = make('span', 'flash'); m.style.cssText = `left:${R.pct(r.x)};top:${R.pct(r.y)};width:${R.pct(r.w)};height:${R.pct(r.h)}`; v.lights.append(m); setTimeout(() => m.remove(), 2600); } if (rs[0]) into($('.rdPane.a'), f.top + rs[0].y * f.height, rs[0].h * f.height); } }
  if (block) activate(block.id, { from: null, flash: true, quiet: onCanvas() });
}

/* ---------- page numbers ---------- */
const labelOf = n => String(Books.pageLabel?.(R.book, n) || n); // the number printed on the page
function pageFrom(text) { text = text.trim(); if (!text) return 0; return R.book.labels && Books.pageOf?.(R.book, text) || parseInt(text, 10) || 0; }
function chapterOf(n) { // the heading in force at the top of the page; a chapter that opens on the page wins
  const o = R.book?.outline || [], opens = o.find(x => x.page === n && !(x.depth > 0)); if (opens) return opens; let c = null; for (const x of o) if (x.page < n && (!c || x.page >= c.page)) c = x; return c || o.find(x => x.page === n) || null; }

function paintDock() {
  const n = R.n, input = $('.pn input'), d = R.data.get(n), lab = labelOf(n); if (document.activeElement !== input) input.value = lab; input.style.width = Math.max(R.form === 'phone' ? 42 : 54, lab.length * 11 + 22) + 'px';
  const own = !!R.book?.labels && lab !== String(n); $('.pn span').textContent = own ? `${num(n)} / ${num(R.pages)}` : '/ ' + num(R.pages); $('.pn').classList.toggle('own', own); $('.pn').title = own ? `Basılı sayfa ${lab}, dosyada ${n}. sayfa` : '';
  $('[data-do=prev]').disabled = n <= 1; $('[data-do=next]').disabled = n >= R.pages;
  const c = chapterOf(n), first = (R.book?.outline || []).filter(o => (o.depth || 0) === 0), i = c ? first.findLastIndex(o => o.page <= n) : -1;
  $('.rdTitle b').textContent = R.book?.title || ''; $('.rdTitle span').textContent = i >= 0 ? (c === first[i] ? c.title : `${first[i].title}, ${c.title}`) : R.book?.author || '';
  const mark = !!bookmarkAt(n), mb = $('[data-do=mark]'); mb.setAttribute('aria-pressed', mark); mb.setAttribute('aria-label', mark ? 'Yer imini kaldır' : 'Yer imi koy'); mb.title = mb.getAttribute('aria-label');
  const b = $('.rdDock .go'), job = R.jobs.get(n), phone = R.form === 'phone', done = !job && hasTr(n); b.classList.toggle('done', !!done); b.classList.toggle('off', !done && !job && !(MedAI.available?.() && !offline())); b.classList.toggle('busy', !!job && !job.err);
  b.replaceChildren(...(job && !job.err ? [icon('stop', 18), make('span', 'num', phone ? 'Durdur' : job.total ? `Durdur, ${job.count}/${job.total}` : 'Durdur')] : done ? [icon('check', 18), make('span', '', 'Çevrildi')] : [make('span', '', phone ? 'Çevir' : 'Sayfayı çevir')]));
  b.dataset.do = done ? 'tmenu' : 'translate';
}
function paintZoom() { const v = R.views.get(R.n); if (v?.size) $('.zoom .pc').textContent = `%${Math.round(v.width / natural(v) * 100)}`; }

/* ---------- zoom ---------- */
let zoomTimer;
function zoomTo(w, cx, cy) { // keeps the point under the fingers where it is
  const v = R.views.get(R.n), pane = $('.rdPane.a'); if (!v?.size || !v.el.isConnected) return;
  const f = v.el.getBoundingClientRect(), p = pane.getBoundingClientRect(); cx ??= p.left + p.width / 2; cy ??= p.top + p.height / 2;
  const fx = (cx - f.left) / f.width, fy = (cy - f.top) / f.height; w = clamp(w, Math.min(200, natural(v) * .4), natural(v) * 6);
  setWidth(v, w); pane.classList.toggle('over', w > pane.clientWidth + 1);
  const g = v.el.getBoundingClientRect(); pane.scrollLeft += g.left + fx * g.width - cx; pane.scrollTop += g.top + fy * g.height - cy;
  setPref({ [zoomKey()]: +(w / natural(v)).toFixed(3) }); paintZoom(); clearTimeout(zoomTimer); zoomTimer = setTimeout(redrawZoom, 170);
}
function redrawZoom() { const v = R.views.get(R.n); if (!v) return; const t = R.turn; draw(v).then(() => { if (t === R.turn) { dressPage(v); for (const n of [...R.views.keys()]) if (n !== R.n) dropView(n); ahead(t); } }); }
function zoomStep(d) { const v = R.views.get(R.n); if (!v?.size) return; const now = v.width / natural(v), next = d > 0 ? STEPS.find(s => s > now * 1.03) : STEPS.findLast(s => s < now * .97); if (next) zoomTo(next * natural(v)); }
function zoomFit(kind) { setPref({ [zoomKey()]: kind }); for (const n of [...R.views.keys()]) if (n !== R.n) dropView(n); place({ still: true }); say(kind === 'page' ? 'Sayfa sığdırıldı.' : 'Genişliğe sığdırıldı.'); }

/* ---------- linked paragraphs ---------- */
const boxes = b => b?.parts?.length ? b.parts : b?.box ? [b.box] : [];
function hot(id) { // the paragraph's place on the original; two places when it runs over a column
  const v = R.views.get(R.n), b = R.blocksOf(R.data.get(R.n)).find(x => x.id === id); if (!v) return; const at = R.mode === 'overlay' ? [] : boxes(b); v.hot.hidden = !at.length;
  v.hot.replaceChildren(...at.map(([x, y, w, h]) => { const e = make('i'); e.style.cssText = `left:${R.pct(x)};top:${R.pct(y)};width:${R.pct(w)};height:${R.pct(h)}`; return e; }));
}
function into(pane, top, height, aim) { // scrolls only when the place is out of sight
  const p = pane.getBoundingClientRect(), low = p.bottom - (R.form === 'phone' ? 84 : 96) - (R.panel?.covers?.() || 0), hi = p.top + 16; if (top >= hi && top + Math.min(height, 160) <= low) return;
  const want = clamp(aim ?? hi + (low - hi) * .28, hi, Math.max(hi, low - Math.min(height, low - hi))); pane.scrollTo({ top: pane.scrollTop + top - want, behavior: calm() ? 'auto' : 'smooth' });
}
function activate(id, { from, y, flash, quiet, still } = {}) {
  if (!id) { R.active = null; } else R.active = id;
  $$('.rdPane .bk.on').forEach(e => { if (e.dataset.b !== id) e.classList.remove('on'); });
  for (const e of $$(`.rdPane .bk[data-b="${CSS.escape(id || '-')}"]`)) { e.classList.add('on'); if (flash) { e.classList.remove('flashing'); void e.offsetWidth; e.classList.add('flashing'); } const pane = e.closest('.rdPane'); if (!still && !pane.classList.contains(from) && !(pane.classList.contains('a') && quiet)) { const r = e.getBoundingClientRect(); into(pane, r.top, r.height, y); } }
  hot(id); const v = R.views.get(R.n); if (id && !still && from !== 'a' && !quiet && onCanvas() && !v.hot.hidden) { const r = v.hot.firstChild.getBoundingClientRect(); into($('.rdPane.a'), r.top, r.height, y); }
  R.panel?.tools?.(id);
}
R.compare = id => { if (R.form === 'phone') { if (R.mode !== 'dual') setMode('dual'); R.flips.has(id) ? R.flips.delete(id) : R.flips.add(id); setTimeout(() => { paintText(); activate(id, {}); }, 60); } else if (R.mode === 'dual') activate(id, { from: 'b' }); else { R.active = id; setMode('dual'); } };
function blockAt(v, x, y) { const f = v.el.getBoundingClientRect(), px = (x - f.left) / f.width, py = (y - f.top) / f.height; let best = null; let size = 9; for (const b of R.blocksOf(R.data.get(v.n))) for (const q of boxes(b)) if (px >= q[0] - .006 && px <= q[0] + q[2] + .006 && py >= q[1] - .004 && py <= q[1] + q[3] + .004 && q[2] * q[3] < size) { size = q[2] * q[3]; best = b; } return best; }
function hitAt(v, x, y) { const f = v.el.getBoundingClientRect(), px = (x - f.left) / f.width, py = (y - f.top) / f.height; return (v.hits || []).find(h => h.rects.some(r => px >= r.x - .002 && px <= r.x + r.w + .002 && py >= r.y - .002 && py <= r.y + r.h + .003)); }

/* ---------- translating ---------- */
function canAsk() {
  if (!MedAI.available?.()) { Shell.toast('Yapay zekâya ulaşılamıyor. Çevrilmiş sayfalar, terimler ve notlar çalışmaya devam eder.'); return false; }
  if (offline()) { Shell.toast('Bağlantı yok. Yeni çeviri için internete bağlan.'); return false; }
  return true;
}
async function translate(n = R.n, again) {
  const now = R.jobs.get(n); if (now && !now.err) { now.ctrl.abort(); return; }
  if (!canAsk()) return;
  const d = load(n), id = R.id, job = { ctrl: new AbortController(), got: {}, count: 0, total: 0, err: null }; R.jobs.set(n, job); d.job = job; d.stopped = false;
  if (n === R.n) { if (R.mode === 'original') { setMode(R.form === 'phone' ? 'turkish' : 'dual'); } paintDock(); }
  await d.wait; if (again) { await MedAI.clear?.(id, n); d.tr = null; }
  job.total = R.blocksOf(d).filter(b => b.type !== 'figure').length; if (n === R.n) { paintText(); dressPage(); }
  try {
    const tr = await MedAI.translate(R.h, R.book, n, { signal: job.ctrl.signal, onBlock: (b, t, info) => arrive(d, b, t, info), onProgress(p) { if (p?.total && job.ocr == null) { job.total = p.total; } } });
    if (R.id !== id) return; d.tr = tr; d.job = null; R.jobs.delete(n);
    if (n === R.n) { settleAll(d); say(whole(tr) ? 'Sayfanın çevirisi bitti.' : 'Sayfanın bir bölümü çevrildi.'); dressPage(); }
  } catch (e) {
    if (R.id !== id) return; R.jobs.delete(n); d.job = null; d.tr = await Promise.resolve(MedAI.cached?.(id, n)).catch(() => null) || d.tr; // what had arrived is kept
    if (job.ctrl.signal.aborted) d.stopped = true; else { const text = MedAI.errorText?.(e) || 'Çeviri tamamlanamadı.'; d.job = { err: text, got: d.tr ? {} : job.got, ocr: d.tr ? null : job.ocr, final: e?.code === 'already_turkish' }; say(text); if (n === R.n && !usesText()) Shell.toast(text, { label: 'Yeniden dene', action: () => translate(n) }); }
    if (n === R.n) { paintText(); dressPage(); }
  } finally { if (R.id === id) paintDock(); }
}
function arrive(d, blockId, value, info) { // one paragraph is ready; on scanned pages the paragraph itself is new too
  const job = d.job; if (!job || !job.ctrl || value == null) return; const fresh = !(blockId in job.got); job.got[blockId] = value; if (fresh) job.count++;
  if (info?.block && d.pc.scanned) { job.ocr ||= []; if (!job.ocr.some(b => b.id === blockId)) job.ocr.push(info.block); }
  if (d.n !== R.n) return; paintDock();
  if (job.ocr && usesText()) { const p = $('.rdPane.b'), y = p.scrollTop; paintText(); p.scrollTop = y; if (fresh) p.querySelector(`[data-b="${CSS.escape(blockId)}"]`)?.classList.add('settle'); return; }
  const art = $('.rdPane.b .rdArt'); if (usesText() && art?.ctx) { const node = R.redraw(art, blockId); if (node && fresh) node.classList.add('settle'); stainNext(d); }
  if (R.mode === 'overlay') { clearTimeout(d.patchT); d.patchT = setTimeout(() => d.n === R.n && R.patchPage(R.views.get(R.n), d), 90); }
}
function settleAll(d) { // the finished page: same place on screen, now with its warnings and marks
  if (!usesText()) return; const p = $('.rdPane.b'), y = p.scrollTop; paintText(); p.scrollTop = y; if (R.active) activate(R.active, { still: true });
}
async function dropTranslation(n) {
  if (!await Shell.confirm({ title: 'Bu sayfanın çevirisi silinsin mi?', text: 'Elle düzelttiğin paragraflar da silinir. Sayfayı daha sonra yeniden çevirebilirsin.', yes: 'Çeviriyi sil', bad: true })) return;
  await (MedAI.clear ? MedAI.clear(R.id, n) : Store.pageDel(R.id, 'tr', n)); const d = R.data.get(n); if (d) d.tr = null; paintText(); dressPage(); paintDock();
}
function saveEdit(n, blockId, value) {
  const d = R.data.get(n); if (!d?.tr) return; const tr = { ...d.tr, blocks: { ...d.tr.blocks, [blockId]: value }, edited: { ...d.tr.edited, [blockId]: true }, warn: { ...d.tr.warn } }; delete tr.warn[blockId];
  d.tr = tr; Store.pagePut(R.id, 'tr', n, tr); if (n === R.n) { settleAll(d); activate(blockId, { still: true }); dressPage(); } Shell.toast('Düzeltmen kaydedildi.');
}
async function again(n) { if (R.data.get(n)?.tr?.edited && !await Shell.confirm({ title: 'Sayfa yeniden çevrilsin mi?', text: 'Elle düzelttiğin paragrafların yerine yeni çeviri gelir.', yes: 'Yeniden çevir' })) return; translate(n, true); }

/* a run of pages: goes on while the reader reads, can pause and resume */
function askRange() {
  if (!canAsk()) return; const from = hasTr(R.n) ? Math.min(R.pages, R.n + 1) : R.n, c = chapterOf(R.n), next = (R.book.outline || []).find(o => o.page > R.n && !(o.depth > 0)), end = c ? (next ? next.page - 1 : R.pages) : 0;
  Shell.dialog(`<h2 class="t2">Birkaç sayfa çevir</h2><p class="muted" style="margin-top:8px">Sen okumaya devam ederken sayfalar sırayla çevrilir. İstediğin an duraklatabilirsin.</p>
    <form class="rdRange"><label class="f">İlk sayfa<input name="a" inputmode="${R.book.labels ? 'text' : 'numeric'}" value="${esc(labelOf(from))}"></label><label class="f">Son sayfa<input name="b" inputmode="${R.book.labels ? 'text' : 'numeric'}" value="${esc(labelOf(Math.min(R.pages, from + 4)))}"></label>
    ${end >= from && end - from < 80 ? `<button type="button" class="btn quiet" data-chap>Bölümün sonuna kadar (s. ${esc(labelOf(end))})</button>` : ''}
    <p class="est" role="status"></p><div class="rdActs"><button class="btn main">Çevirmeye başla</button><button type="button" class="btn" data-close>Vazgeç</button></div></form>`, {
    label: 'Birkaç sayfa çevir', onOpen(dl) {
      const f = dl.querySelector('form'), est = f.querySelector('.est'), okb = f.querySelector('.btn.main'); let t = 0;
      const read = () => { const a = clamp(pageFrom(f.a.value), 0, R.pages), b = clamp(pageFrom(f.b.value), 0, R.pages); return a && b ? [Math.min(a, b), Math.max(a, b)] : null; };
      const count = async () => { const r = read(), my = ++t; okb.disabled = true; if (!r) { est.textContent = `${labelOf(1)} ile ${labelOf(R.pages)} arasında iki sayfa yaz.`; return; } est.textContent = 'Sayfalar sayılıyor.'; const e = await Promise.resolve(MedAI.estimate(R.h, r[0], r[1], R.book)).catch(() => null); if (my !== t) return;
        const all = r[1] - r[0] + 1, cached = e?.cached ?? 0, left = e ? (e.calls ?? all - cached) : all; okb.disabled = !left;
        est.textContent = !left ? `Bu ${num(all)} sayfanın hepsi zaten çevrilmiş ya da boş.` : `${num(all)} sayfa seçtin.${cached ? ` ${num(cached)} sayfa zaten çevrilmiş, yeniden çevrilmez.` : ''} ${num(left)} sayfa günlük yapay zekâ hakkından harcar.${left > 40 ? ' Bu uzun bir iş; hakkın dolarsa çeviri durur ve sonra kaldığı yerden sürer.' : ''}`; };
      let deb; f.oninput = () => { clearTimeout(deb); deb = setTimeout(count, 250); }; f.querySelector('[data-chap]')?.addEventListener('click', () => { f.b.value = labelOf(end); count(); }); count();
      f.onsubmit = e => { e.preventDefault(); const r = read(); if (!r || okb.disabled) return; dl.close(); startRun(...r); };
    }
  });
}
function startRun(from, to) { R.run?.ctrl?.abort(); R.run = { from, to, at: 0, state: 'run', book: R.id }; Store.put('pref', 'run:' + R.id, { from, to }); runOn(); }
async function runOn() {
  const run = R.run, h = R.h, book = R.book; if (!run) return; run.ctrl = new AbortController(); run.state = 'run'; run.err = ''; const mine = run.ctrl; count(); paintRun();
  function count() { const have = Store.pageList(run.book, 'tr'); run.total = run.to - run.from + 1; run.done = have.filter(n => n >= run.from && n <= run.to).length; }
  try {
    await MedAI.translateRange(h, book, run.from, run.to, { signal: mine.signal, onProgress(p) { const n = p?.page; if (n >= run.from && n <= run.to) run.at = n; count(); paintRun(); },
      onPage(n, tr) { run.at = n || run.at; count(); paintRun(); const d = R.id === run.book && R.data.get(n); if (d && tr !== undefined) { if (tr?.blocks) d.tr = tr; else Store.pageGet(run.book, 'tr', n).then(x => { d.tr = x || d.tr; n === R.n && settleAll(d); }); if (n === R.n) { settleAll(d); dressPage(); paintDock(); } } } });
    if (mine.signal.aborted) throw 0; run.state = 'done'; Store.del('pref', 'run:' + run.book); Shell.toast(`${labelOf(run.from)}–${labelOf(run.to)}. sayfaların çevirisi bitti.`); setTimeout(() => { if (R.run === run) { R.run = null; paintRun(); } }, 2500);
  } catch (e) { if (R.run !== run || run.ctrl !== mine) return; run.state = 'pause'; if (!mine.signal.aborted) run.err = MedAI.errorText?.(e) || 'Çeviri durdu.'; }
  count(); paintRun(); if (!R.open && R.h === h && run.state !== 'run') shut();
}
function paintRun() {
  const e = $('.rdRun'), r = R.run; e.hidden = !r; $('.rd').dataset.run = r ? '1' : ''; if (!r) return; const on = r.state === 'run', left = Math.max(0, r.total - r.done);
  const text = r.err || (r.state === 'done' ? 'Çeviri bitti.' : `${on ? (r.at ? `s. ${labelOf(r.at)} çevriliyor` : 'Çeviri başlıyor') : 'Çeviri duraklatıldı'}. ${num(r.done)} / ${num(r.total)} sayfa hazır${!on && left ? `, ${num(left)} kaldı` : ''}.`);
  const part = r.done / Math.max(1, r.total) * 100 + '%', look = r.state + (r.err ? '!' : ''); if (e.run === r && e.look === look && e.firstChild) { e.querySelector('p').textContent = text; e.querySelector('.bar i').style.width = part; return; } // keeps its buttons in place under the finger
  e.run = r; e.look = look; const bar = make('div', 'bar', make('i')); bar.firstChild.style.width = part;
  const had = e.contains(document.activeElement) && document.activeElement.dataset.k; e.replaceChildren(make('p', 'num', text), bar); if (r.err) e.prepend(icon('warn', 20));
  if (r.state !== 'done') { const a = button('btn quiet', on ? 'Duraklat' : 'Sürdür', () => { if (r.state === 'run') r.ctrl.abort(); else if (canAsk()) runOn(); }); a.dataset.k = 'a'; e.append(a); if (!on) { const b = button('ib', 'Bu işi kaldır', () => { R.run = null; Store.del('pref', 'run:' + R.id); paintRun(); }, 'close', 18); e.append(b); } if (had) a.focus(); }
}

/* ---------- place, time and bookmarks in the book's record ---------- */
const bookmarkAt = n => (R.book?.marks || []).find(m => +m.page === n);
function patchBook(change) { const b = Store.get('book', R.id); if (!b) return; R.book = { ...b, ...change(b) }; Store.put('book', R.id, R.book); }
function toggleMark(n = R.n) { const had = bookmarkAt(n), c = chapterOf(n); patchBook(b => ({ marks: had ? (b.marks || []).filter(m => +m.page !== n) : [...(b.marks || []), { page: n, title: c?.title || '', at: Date.now() }].sort((x, y) => x.page - y.page) })); paintDock(); R.panel?.drawer?.(); say(had ? 'Yer imi kaldırıldı.' : 'Yer imi kondu.'); if (had && n !== R.n) return; Shell.toast(had ? 'Yer imi kaldırıldı.' : `s. ${labelOf(n)} için yer imi kondu.`, { action: () => toggleMark(n) }); }
const track = { minutes: 0, seen: 0, dirty: false, last: 0, t: 0 };
const touch = () => { track.last = Date.now(); };
function progress() { track.dirty = true; track.seen = Date.now(); clearTimeout(track.t); track.t = setTimeout(saveProgress, 400); }
function leave() { if (R.h && R.n && track.seen && Date.now() - track.seen > 6000) (track.read ||= new Set()).add(R.n); }
function joined(ranges, pages) { const all = [...(ranges || []).map(r => [r[0], r[1]]), ...pages.map(p => [p, p])].sort((a, b) => a[0] - b[0]), out = []; for (const r of all) { const l = out.at(-1); if (l && r[0] <= l[1] + 1) l[1] = Math.max(l[1], r[1]); else out.push(r); } return out; }
function saveProgress() {
  clearTimeout(track.t); if (!track.dirty || !R.h || !R.id || !R.n) return; track.dirty = false; leave(); const read = [...(track.read || [])], min = track.minutes; track.read = null; track.minutes = 0;
  patchBook(b => ({ status: b.status === 'done' ? 'done' : 'reading', progress: { ...b.progress, page: R.n, y: ratioY(), spot: anchor(), maxPage: Math.max(b.progress?.maxPage || 0, R.n), at: Date.now(), read: joined(b.progress?.read, read), minutes: +((b.progress?.minutes || 0) + min).toFixed(2) } }));
}
setInterval(() => { if (R.open && R.h && !document.hidden && Date.now() - track.last < 90000) { track.minutes += .25; track.dirty = true; if (track.minutes >= 2) saveProgress(); } }, 15000);

/* ---------- opening and closing ---------- */
async function show(id) {
  R.open = true; if (measure() || !R.p.mode) readPrefs(); dress(); touch();
  if (R.id === id && R.h) { shape(); const p = Store.get('book', id)?.progress?.page; place({ still: true }); if (p && p !== R.n) go(p); return; }
  shut(); R.id = id; R.book = Store.get('book', id) || null; readPrefs(); dress(); R.mode = R.p.mode; if (R.form === 'phone' && R.mode === 'dual' && !R.book) R.mode = 'turkish';
  const sheet = $('.rdSheet'); sheet.style.viewTransitionName = 'book-cover'; setTimeout(() => sheet.style.viewTransitionName = '', 900);
  const first = new Promise(ok => R.ready = ok); openBook(id).catch(e => { console.error(e); if (R.id === id) trouble('broken', e); });
  return Promise.race([first, wait(320)]);
}
async function openBook(id) {
  const rd = $('.rd'); rd.dataset.state = 'loading'; R.flow = R.book ? R.book.kind !== 'pdf' : false; $('.rdTitle b').textContent = R.book?.title || ''; $('.rdTitle span').textContent = R.book?.author || ''; shape();
  $$('.rdPane').forEach(p => p.replaceChildren(p.classList.contains('a') && !R.flow ? make('div', 'blank skel') : skeleton()));
  $('.rdCredit').hidden = true;
  if (window.Catalog && (!R.book || R.book.shared)) { // a book of the shared library: the reader's own record, the library's file
    await Promise.race([Catalog.ready, new Promise(ok => setTimeout(ok, 12000))]); if (R.id !== id) return;
    if (Catalog.has(id)) { R.book = Catalog.keep(id, {}); $('.rdTitle b').textContent = R.book.title; $('.rdTitle span').textContent = R.book.author || ''; R.flow = R.book.kind !== 'pdf'; }
    else if (R.book) return trouble('withdrawn');
  }
  if (!R.book) return trouble('missing');
  R.panel?.close?.(true); if (Books.ready) await (typeof Books.ready === 'function' ? Books.ready() : Books.ready);
  if (!await Books.hasFile(id)) {
    if (R.id !== id) return; if (!window.Catalog?.has(id)) return trouble('nofile');
    const wait = fetching(); try { await Catalog.borrow(id, { onProgress: wait.at }); } catch (e) { return R.id === id && trouble('fetch', e); } finally { wait.end(); }
  }
  if (R.id !== id) return; credit(id);
  const h = await Books.open(id); if (R.id !== id) return h.close?.();
  Object.assign(R, { h, pages: h.pages || R.book.pages || 1, flow: h.kind !== 'pdf', shown: true }); rd.dataset.state = 'ready'; if (R.flow && R.mode === 'overlay') R.mode = 'dual';
  patchBook(b => ({ opened: Date.now(), status: b.status === 'new' || !b.status ? 'reading' : b.status }));
  const run = Store.get('pref', 'run:' + id); R.run = run ? { ...run, book: id, at: 0, state: 'pause', total: run.to - run.from + 1, done: Store.pageList(id, 'tr').filter(n => n >= run.from && n <= run.to).length } : null; paintRun();
  const at = R.book.progress || {}; R.n = clamp(at.page || 1, 1, R.pages); $('.rdPane.' + (usesPage() ? 'a' : 'b')).focus({ preventScroll: true });
  R.panel?.bookOpened?.(); await place({ y: at.y || 0, spot: at.spot, still: true });
  Promise.resolve(Terms.load?.()).then(() => { if (R.id === id) { for (const v of R.views.values()) v.hits = null; remark(); } }).catch(() => { });
}
function fetching() { // a large shared book takes a moment to arrive: say so, with real progress
  const p = make('p', 'rdFetch', 'Kitap Ortak Kütüphane’den getiriliyor'), bar = make('i'), n = make('b', 'num'); p.append(n, make('span', 'bar', bar)); const t = setTimeout(() => { $('.rdStage').append(p); say('Kitap getiriliyor'); }, 350);
  return { at: r => { bar.style.width = Math.round(r * 100) + '%'; n.textContent = r ? '%' + Math.round(r * 100) : ''; }, end: () => { clearTimeout(t); p.remove(); } };
}
function credit(id) { // the licence and its holder stay in sight on every page, as open licences ask
  const p = $('.rdCredit'), e = R.book?.shared || !Store.get('book', id) ? window.Catalog?.get(id) : null, l = e && Catalog.licenceOf(e); p.hidden = !(l && l.cite); if (p.hidden) return;
  const link = (t, u) => { if (!/^https:\/\//.test(u || '')) return make('span', '', t); const a = make('a', '', t); a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; };
  p.replaceChildren(make('span', 'h', '© ' + e.licence.holder), link(l.name, l.url)); if (e.licence.source) p.append(link('Kaynak', e.licence.source));
}
const homeOf = () => R.book?.shared ? '#ortak' : '#kitaplik';
function shut() {
  if (!R.h && !R.id) return; saveProgress(); for (const j of R.jobs.values()) j.ctrl?.abort(); R.run?.ctrl?.abort(); R.turn++;
  for (const n of [...R.views.keys()]) dropView(n); for (const p of R.figures.values()) p.then(u => u && URL.revokeObjectURL(u)).catch(() => { });
  R.figures.clear(); R.data.clear(); R.jobs.clear(); R.flips.clear(); try { R.h?.close?.(); } catch { } Object.assign(R, { h: null, id: null, book: null, shown: false, run: null, active: null, query: '', flipAll: 'tr' }); R.panel?.bookClosed?.();
}
function hide() {
  saveProgress(); R.open = false; delete document.body.dataset.paper; delete document.body.dataset.night; closePop(); R.panel?.leaving?.(); Shell.stopSay?.(); Shell.toast(''); // an offer such as “go back to page 2” means nothing outside the book
  if (R.run?.state === 'run') { for (const n of [...R.views.keys()]) dropView(n); return; } // the run goes on; the book closes when it ends
  shut();
}
function trouble(kind, e) { // the desk without a page: what happened, what to do, one action
  const rd = $('.rd'); rd.dataset.state = 'trouble'; const box = make('div', 'rdTrouble'), slide = make('div', 'blankSlide', make('i')), back = button('btn', R.book?.shared ? 'Ortak Kütüphane’ye dön' : 'Kitaplığa dön', () => Shell.go(homeOf()));
  const parts = {
    missing: ['Kitap bulunamadı', 'Kaldırılmış ya da başka bir hesaba ait olabilir.', back],
    nofile: ['Kitabın dosyası bu cihazda değil', 'Çevirilerin, notların ve kaldığın yer hesabında duruyor. Okumak için aynı dosyayı bu cihazdan seç; bir yere yüklenmez.', attach()],
    withdrawn: ['Bu kitap yayından kaldırıldı', 'Ortak Kütüphane’de artık bulunmuyor. Notların, vurguların ve kendi çevirilerin sende duruyor.', back],
    fetch: ['Kitap getirilemedi', (window.Catalog && Catalog.errorText(e)) || '', button('btn main', 'Yeniden dene', () => { const id = R.id; R.id = null; show(id); })],
    broken: ['Kitap açılamadı', (e?.message && /[ğüşıöçİ]/i.test(e.message) ? e.message : 'Dosya okunamadı. Bozuk ya da parolalı olabilir.'), button('btn main', 'Yeniden dene', () => { const id = R.id; R.id = null; show(id); })]
  }[kind];
  box.append(slide, make('h2', 't2', parts[0]), make('p', 'muted', parts[1]), make('div', 'rdRow', parts[2], parts[2] === back ? null : back)); $('.rdPane.a').hidden = false; $('.rdPane.b').hidden = true; $('.rdPane.a').replaceChildren(box); R.ready?.();
}
function attach() {
  const l = make('label', 'btn main', 'Dosyayı seç'), i = make('input'); i.type = 'file'; i.accept = '.pdf,.epub,.txt,.md,application/pdf,application/epub+zip,text/plain'; i.className = 'vh'; l.append(i);
  i.onchange = async () => { const file = i.files[0], id = R.id; if (!file) return; const msg = $('.rdTrouble .muted'); msg.textContent = 'Dosya denetleniyor.'; try { const r = await Books.attach(id, file); if (r === false) throw new Error('Bu dosya başka bir kitaba ait görünüyor. Kitabı ilk eklediğin dosyayı seç.'); R.id = null; show(id); } catch (e) { msg.textContent = e?.message || 'Dosya eklenemedi.'; msg.classList.add('msg'); i.value = ''; } }; return l;
}
function remark() { if (!R.h) return; const p = $('.rdPane.b'), y = p.scrollTop, q = $('.rdPane.a'), z = q.scrollTop; if (!p.querySelector('textarea,.editing')) paintText(); if (R.flow && usesPage()) { const d = R.data.get(R.n); if (d?.ready) q.replaceChildren(R.article(R.n, d, 'en')); } p.scrollTop = y; q.scrollTop = z; dressPage(); if (R.active) activate(R.active, { still: true }); }

/* ---------- small panels: look and modes ---------- */
let pop = null;
function closePop(focus) { if (!pop) return; const p = pop; pop = null; p.el.remove(); p.anchor.setAttribute('aria-expanded', 'false'); removeEventListener('pointerdown', p.out, true); if (focus) p.anchor.focus({ preventScroll: true }); }
function openPop(anchor, cls, fill) {
  if (pop) { const same = pop.anchor === anchor; closePop(); if (same) return; }
  const e = make('div', 'rdPop ' + cls); e.setAttribute('role', 'dialog'); fill(e); $('.rd').append(e); anchor.setAttribute('aria-expanded', 'true');
  if (R.form !== 'phone') { const r = anchor.getBoundingClientRect(), o = R.root.getBoundingClientRect(); e.style.left = clamp(r.right - o.left - e.offsetWidth, 10, o.width - e.offsetWidth - 10) + 'px'; if (r.top > innerHeight / 2) e.style.bottom = o.bottom - r.top + 10 + 'px'; else e.style.top = r.bottom - o.top + 8 + 'px'; }
  const out = ev => { if (!e.contains(ev.target) && !anchor.contains(ev.target)) closePop(); }; setTimeout(() => addEventListener('pointerdown', out, true)); pop = { el: e, anchor, out }; e.querySelector('button')?.focus({ preventScroll: true });
}
const choice = (label, list, now, run) => { const s = make('div', 'seg'); s.setAttribute('role', 'group'); s.setAttribute('aria-label', label); for (const [k, n, css] of list) { const b = button('', n, () => { s.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); run(k); }); if (css) b.style.cssText = css; b.setAttribute('aria-pressed', k === now); s.append(b); } return make('div', 'ch', make('span', 'rdLb', label), s); };
function look(anchor) {
  openPop(anchor, 'look', e => {
    e.setAttribute('aria-label', 'Yazı ve görünüm');
    e.append(choice('Zemin', [['gun', 'Gün'], ['sepya', 'Sepya'], ['gece', 'Gece']], themeNow(), t => { setPref({ theme: t }); dress(); nightRow.hidden = t !== 'gece' || R.flow; }));
    const nightRow = choice('Gece özgün sayfa', [['soluk', 'Soluk kâğıt'], ['koyu', 'Koyu kâğıt']], R.p.night, v => { setPref({ night: v }); dress(); }); nightRow.hidden = themeNow() !== 'gece' || R.flow; e.append(nightRow);
    const size = make('div', 'ch', make('span', 'rdLb', 'Yazı boyutu')), val = make('b', 'num', String(R.p.size)), set = d => { const all = [14, 15, 16, 17, 18, 19, 21, 23, 26, 30], i = clamp(all.findIndex(x => x >= R.p.size) + d, 0, all.length - 1); setPref({ size: all[i] }); val.textContent = all[i]; dress(); };
    size.append(make('div', 'step', button('ib', 'Yazıyı küçült', () => set(-1), 'text', 17), val, button('ib', 'Yazıyı büyüt', () => set(1), 'text', 25))); e.append(size);
    if (R.form !== 'phone') e.append(choice('Satır genişliği', [['dar', 'Dar'], ['orta', 'Orta'], ['genis', 'Geniş']], R.p.wide, v => { setPref({ wide: v }); dress(); }));
    e.append(choice('Yazı tipi', [['kitap', 'Kitap', 'font-family:var(--read)'], ['sade', 'Sade']], R.p.font, v => { setPref({ font: v }); dress(); }));
    if (onCanvas()) { const z = make('div', 'rdRow', button('btn', 'Genişliğe sığdır', () => zoomFit('width')), button('btn', 'Sayfayı sığdır', () => zoomFit('page'))); if (R.form !== 'phone') z.append(button('ib', 'Sayfayı küçült', () => zoomStep(-1), 'down', 20), button('ib', 'Sayfayı büyüt', () => zoomStep(1), 'up', 20)); e.append(make('div', 'ch', make('span', 'rdLb', 'Özgün sayfa'), z)); }
  });
}
function modes(anchor) { openPop(anchor, 'modesPop', e => { e.setAttribute('aria-label', 'Görünüm'); for (const [k, n, i] of MODES) if (!(R.flow && k === 'overlay')) { const b = button('', n, () => { closePop(true); setMode(k); }, i, 24); b.setAttribute('aria-pressed', k === R.mode); e.append(b); } }); }
function marksMenu(anchor) { const set = v => () => { setPref({ marks: v }); remark(); say('Terim işaretleri değişti.'); }; Shell.menu(anchor, [{ label: 'Tüm terimleri işaretle', on: R.p.marks === 'all', run: set('all') }, { label: 'Yalnızca bilmediklerim', on: R.p.marks === 'unknown', run: set('unknown') }, { label: 'İşaretleri kapat', on: R.p.marks === 'off', run: set('off') }]); }
function translateMenu(anchor) { const has = !!R.data.get(R.n)?.tr; Shell.menu(anchor, [{ icon: 'page', label: 'Birkaç sayfa çevir', run: askRange }, has && { icon: 'refresh', label: 'Bu sayfayı yeniden çevir', run: () => again(R.n) }, has && { icon: 'trash', label: 'Bu sayfanın çevirisini sil', bad: true, run: () => dropTranslation(R.n) }]); }
function moreMenu(anchor) { const m = bookmarkAt(R.n); Shell.menu(anchor, [{ icon: 'text', label: 'Yazı ve görünüm', run: () => look(anchor) }, { icon: 'outline', label: 'İçindekiler ve sayfalar', run: () => R.panel.openDrawer('icindekiler') }, { icon: 'bookmark', label: m ? 'Yer imini kaldır' : 'Yer imi koy', run: () => toggleMark() }, { icon: 'highlight', label: 'Terim işaretleri', run: () => marksMenu(anchor) }, { icon: 'page', label: 'Birkaç sayfa çevir', run: askRange }]); }
function enlarge(url, caption) { Shell.dialog(`<div class="rdZoomFig"><img alt="${esc(caption)}"></div><p class="muted" style="margin-top:12px">${esc(caption)}</p><div class="rdActs"><button class="btn" data-close>Kapat</button></div>`, { label: 'Şekil', wide: true, onOpen: d => { d.querySelector('img').src = url; } }); }

const ACTS = {
  back: () => Shell.go(homeOf()), drawer: b => R.panel?.toggleDrawer('icindekiler', b), search: b => R.panel?.toggleDrawer('ara', b), look, mark: () => toggleMark(), moon: () => { setPref({ theme: themeNow() === 'gece' ? 'gun' : 'gece' }); dress(); },
  panel: () => R.panel?.toggle(), more: moreMenu, prev: () => turnBy(-1), next: () => turnBy(1), in: () => zoomStep(1), out: () => zoomStep(-1), fit: () => zoomFit(R.p[zoomKey()] === 'width' ? 'page' : 'width'),
  modes, lens: () => R.panel?.open(R.form === 'phone' ? (R.panel.tab || 'terim') : 'acikla'), marks: marksMenu, translate: () => translate(), tmenu: translateMenu
};
Object.assign(R, { $, $$, say, setPref, go, jump, turnBy, load, place, activate, translate, translateMenu, saveEdit, askRange, remark, dressPage, labelOf, chapterOf, hasTr, toggleMark, patchBook, bookmarkAt, usesPage, usesText, onCanvas, into, enlarge, canAsk, clamp, num, closePop, blockAt, hitAt, setMode, free, moved: () => { if (R.h) { shape(); place({ still: true, y: ratioY() }); } } });

/* ---------- pointer, touch and keys ---------- */
const picking = () => { const s = getSelection(); return s && !s.isCollapsed && R.root.contains(s.anchorNode) && String(s).trim().length > 0; };
function openTerm(hit, el, rect) { $$('.mk.sel').forEach(m => m.classList.remove('sel')); if (el) $$('.mk', el.closest('.marks,.rdArt,.patches')).forEach(m => R.hitOf.get(m)?.start === hit.start && R.hitOf.get(m)?.block === hit.block && m.classList.add('sel')); R.panel?.term(hit, rect || el?.getBoundingClientRect()); }
function clickPage(e) { // the original page
  const mk = e.target.closest('.mk'); if (mk && R.hitOf.has(mk)) { e.preventDefault(); return openTerm(R.hitOf.get(mk), mk); }
  if (picking() || e.target.closest('button,a,.patch.open')) return;
  const patch = e.target.closest('.patch'); if (patch) { patch.classList.contains('tiny') ? expand(patch) : activate(R.active === patch.dataset.b ? null : patch.dataset.b, { still: true }); return; }
  const v = R.views.get(R.n); if (!v || R.flow) return clickText(e); closePatch();
  const lit = document.elementsFromPoint(e.clientX, e.clientY).find(x => x.dataset?.note); if (lit) return R.panel?.note(lit.dataset.note);
  const covered = R.mode === 'overlay' && R.data.get(R.n)?.tr, h = !covered && hitAt(v, e.clientX, e.clientY);
  if (h) { const f = v.el.getBoundingClientRect(), r = h.rects[0]; $$('.mk.sel').forEach(m => m.classList.remove('sel')); $$('.marks .mk').forEach(m => R.hitOf.get(m) === h && m.classList.add('sel')); const hb = blockAt(v, e.clientX, e.clientY); return R.panel?.term({ ...h, block: hb?.id }, { top: f.top + r.y * f.height, bottom: f.top + (r.y + r.h) * f.height, left: f.left + r.x * f.width, right: f.left + (r.x + r.w) * f.width }); }
  const b = blockAt(v, e.clientX, e.clientY); activate(b && b.id !== R.active ? b.id : null, { from: 'a', y: b && v.el.getBoundingClientRect().top + b.box[1] * v.el.clientHeight });
}
function clickText(e) {
  const mk = e.target.closest('.mk'); if (mk && R.hitOf.has(mk)) { e.preventDefault(); return openTerm(R.hitOf.get(mk), mk); }
  if (picking() || e.target.closest('button,a,textarea,input,.editing')) return;
  const lit = e.target.closest('[data-note]'); if (lit) return R.panel?.note(lit.dataset.note);
  const b = e.target.closest('.bk'), id = b?.dataset.b; if (!b) return activate(null);
  if (R.mode === 'dual' && R.form === 'phone' && !b.matches('figure') && !(b.classList.contains('wait'))) { R.flips.has(id) ? R.flips.delete(id) : R.flips.add(id); const n = R.redraw(b.closest('.rdArt'), id); n?.classList.add('turned'); return; }
  activate(id === R.active && R.form !== 'phone' ? null : id, { from: b.closest('.rdPane').classList.contains('a') ? 'a' : 'b', y: b.getBoundingClientRect().top });
}
function expand(p) { closePatch(p); const open = p.classList.toggle('open'); if (open) { p.scrollTop = 0; p.append(button('ib shut', 'Kapat', e => { e.stopPropagation(); closePatch(); }, 'close', 18)); const r = p.getBoundingClientRect(), s = $('.rdPane.a').getBoundingClientRect(); p.style.setProperty('--dx', clamp(0, s.left + 8 - r.left, Math.max(s.left + 8 - r.left, s.right - 8 - r.right)) + 'px'); into($('.rdPane.a'), r.top, r.height); } }
const closePatch = but => $$('.patch.open').forEach(p => { if (p !== but) { p.classList.remove('open'); p.querySelector('.shut')?.remove(); } });
let hoverT, hoverId = null;
function hover(e) { // pointing at a paragraph marks its partner; the partner's side moves only after a short stay
  if (e.pointerType && e.pointerType !== 'mouse') return; touch(); const v = R.views.get(R.n), inA = !!e.target.closest('.rdPane.a');
  let id = null, y = 0; if (inA && onCanvas() && v?.size) { const h = hitAt(v, e.clientX, e.clientY); v.el.classList.toggle('point', !!h); const b = blockAt(v, e.clientX, e.clientY); if (b) { id = b.id; y = v.el.getBoundingClientRect().top + b.box[1] * v.el.clientHeight; } } else { const b = e.target.closest('.bk'); if (b) { id = b.dataset.b; y = b.getBoundingClientRect().top; } }
  if (id === hoverId || picking()) return; hoverId = id; clearTimeout(hoverT); if (!id || R.mode === 'original' || $('.editing')) return;
  hoverT = setTimeout(() => activate(id, { from: inA ? 'a' : 'b', y }), 130);
}
/* one finger turns the page when there is nothing left to scroll sideways, two fingers zoom */
let tch = null, lastTap = 0;
function touchStart(e) {
  touch(); const pane = e.target.closest('.rdPane'); if (!pane) return tch = null;
  if (e.touches.length === 2 && pane.classList.contains('a') && onCanvas()) { const [a, b] = e.touches, v = R.views.get(R.n); if (!v?.size) return; tch = { pinch: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), w: v.width }; e.preventDefault(); return; }
  if (e.touches.length !== 1 || e.target.closest('textarea,input,.tbl,.patch.open')) return tch = null;
  const t = e.touches[0], max = pane.scrollWidth - pane.clientWidth; tch = { x: t.clientX, y: t.clientY, at: Date.now(), pane, l: pane.scrollLeft <= 1, r: pane.scrollLeft >= max - 1, dx: 0 };
}
function touchMove(e) {
  if (!tch) return;
  if (tch.pinch && e.touches.length === 2) { e.preventDefault(); const [a, b] = e.touches; zoomTo(tch.w * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / tch.pinch, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2); clearTimeout(zoomTimer); return; }
  if (tch.pinch || e.touches.length !== 1) return; const t = e.touches[0], dx = t.clientX - tch.x, dy = t.clientY - tch.y;
  if (!tch.go) { if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return; if (Math.abs(dy) > Math.abs(dx) * .8 || picking() || (dx < 0 ? !tch.r : !tch.l)) { tch = null; return; } tch.go = true; }
  e.preventDefault(); const edge = (dx > 0 && R.n <= 1) || (dx < 0 && R.n >= R.pages); tch.dx = edge ? dx * .25 : dx; $('.rdSheet').style.transform = `translateX(${tch.dx}px)`;
}
function touchEnd(e) {
  const t = tch, sheet = $('.rdSheet'); if (e.touches.length) { if (!t?.pinch) tch = null; return; } tch = null; if (!t) return;
  if (t.pinch) { redrawZoom(); return; }
  if (!t.go) { const now = Date.now(); if (t.pane.classList.contains('a') && onCanvas() && now - lastTap < 300 && now - t.at < 250) { e.preventDefault(); lastTap = 0; const v = R.views.get(R.n); v.width > t.pane.clientWidth * 1.15 ? zoomFit('width') : zoomTo(v.width * 2.1, t.x, t.y); } else lastTap = now; return; }
  sheet.style.transform = ''; const turn = Math.abs(t.dx) > Math.min(110, innerWidth * .24) || (Math.abs(t.dx) > 36 && Date.now() - t.at < 260), d = t.dx < 0 ? 1 : -1, can = R.n + d >= 1 && R.n + d <= R.pages;
  if (turn && can) turnBy(d); else if (!calm()) sheet.animate([{ transform: `translateX(${t.dx}px)` }, { transform: 'none' }], { duration: 180, easing: 'ease-out' });
}
function keys(e) {
  if (!R.open) return; if (/^(Tab|Arrow|Page|Home|End)/.test(e.key)) $('.rd').dataset.keys = '1'; if (document.querySelector('dialog[open],.menu')) return; touch();
  const t = e.target, typing = t.closest?.('input,textarea,select,[contenteditable]');
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && R.h) { e.preventDefault(); return R.panel?.openDrawer('ara'); }
  if (e.key === 'Escape') { if (pop) { e.preventDefault(); return closePop(true); } if ($('.patch.open')) return closePatch(); if (R.panel?.escape?.(typing)) { e.preventDefault(); return; } if (typing) return; return activate(null); }
  if (typing || e.altKey || !R.h) return;
  if (e.ctrlKey || e.metaKey) { if (onCanvas() && /^[+=\-0]$/.test(e.key)) { e.preventDefault(); e.key === '0' ? zoomFit('width') : zoomStep(e.key === '-' ? -1 : 1); } return; }
  const inSide = t.closest?.('.rdSide,.rdDrawer,.rdPop'), press = t.closest?.('button,a,[role=button],summary');
  if (press?.classList?.contains('mk') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); return openTerm(R.hitOf.get(press), press); }
  const pane = document.activeElement?.closest?.('.rdPane') || mainPane(), scroll = d => pane.scrollBy({ top: d, behavior: calm() ? 'auto' : 'smooth' }), bottom = pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 4;
  const k = e.key, run = f => { e.preventDefault(); f(); };
  if (inSide && !/^(Page(Up|Down)|Arrow(Left|Right))$/.test(k)) return;
  if (k === 'ArrowRight' || k === 'PageDown') return run(() => turnBy(1)); if (k === 'ArrowLeft' || k === 'PageUp') return run(() => turnBy(-1));
  if (k === 'Home') return run(() => go(1)); if (k === 'End') return run(() => go(R.pages));
  if (k === ' ' && !press) return run(() => e.shiftKey ? (pane.scrollTop < 4 ? turnBy(-1) : scroll(-pane.clientHeight * .82)) : bottom ? turnBy(1) : scroll(pane.clientHeight * .82));
  if ((k === 'ArrowDown' || k === 'ArrowUp') && document.activeElement !== pane) return run(() => scroll(k === 'ArrowDown' ? 90 : -90));
  if (onCanvas() && (k === '+' || k === '=')) return run(() => zoomStep(1)); if (onCanvas() && k === '-') return run(() => zoomStep(-1)); if (onCanvas() && k === '0') return run(() => zoomFit('width'));
}

/* ---------- start ---------- */
function init(section) {
  R.root = section; section.innerHTML = FRAME; measure(); readPrefs(); dress();
  const load1 = window.ReaderPanel; R.panel = load1 ? load1.mount($('.rdSide'), $('.rdDrawer')) : null;
  section.addEventListener('click', e => { const b = e.target.closest('[data-do]'), m = e.target.closest('.rdModes [data-mode]'); if (b && section.contains(b) && !b.closest('.rdSide,.rdDrawer')) ACTS[b.dataset.do]?.(b); else if (m && R.h) setMode(m.dataset.mode); });
  $('.rdPane.a').addEventListener('click', clickPage); $('.rdPane.b').addEventListener('click', clickText);
  const sheet = $('.rdSheet'); sheet.addEventListener('pointermove', hover); sheet.addEventListener('pointerleave', () => { clearTimeout(hoverT); hoverId = null; });
  sheet.addEventListener('focusin', e => { const b = e.target.closest?.('.rdArt .bk'); if (b && e.target.matches(':focus-visible') && !b.classList.contains('editing')) activate(b.dataset.b, { from: 'b', y: b.getBoundingClientRect().top }); });
  sheet.addEventListener('touchstart', touchStart, { passive: false }); sheet.addEventListener('touchmove', touchMove, { passive: false }); sheet.addEventListener('touchend', touchEnd, { passive: false }); sheet.addEventListener('touchcancel', () => { tch = null; sheet.style.transform = ''; });
  $('.rdPane.a').addEventListener('wheel', e => { if (!(e.ctrlKey || e.metaKey) || !onCanvas()) return; e.preventDefault(); const v = R.views.get(R.n); if (v?.size) zoomTo(v.width * Math.exp(-clamp(e.deltaY, -60, 60) * .008), e.clientX, e.clientY); }, { passive: false });
  sheet.addEventListener('scroll', () => { touch(); track.dirty = true; clearTimeout(track.t); track.t = setTimeout(saveProgress, 1200); }, { capture: true, passive: true });
  $('.pn').onsubmit = e => { e.preventDefault(); const i = $('.pn input'), n = pageFrom(i.value); const raw = i.value.trim(); i.blur(); if (!raw || !n || n < 1 || raw.startsWith('-')) { i.value = labelOf(R.n); Shell.toast('Bir sayfa numarası yaz.'); } else if (n > R.pages) { i.value = labelOf(R.n); Shell.toast(`Bu kitap ${num(R.pages)} sayfa.`); } else go(n); mainPane().focus({ preventScroll: true }); };
  const field = $('.pn input'); field.onfocus = () => field.select(); field.onblur = () => field.value = labelOf(R.n);
  document.addEventListener('keydown', keys); document.addEventListener('pointerdown', () => { touch(); delete $('.rd').dataset.keys; }, { passive: true });
  addEventListener('pagehide', saveProgress); document.addEventListener('visibilitychange', () => document.hidden ? saveProgress() : touch());
  for (const n of ['online', 'offline']) addEventListener(n, () => { if (R.open && R.h) { paintText(); if (n === 'offline' && R.run?.state === 'run') { R.run.ctrl.abort(); Shell.toast('Bağlantı kesildi; çeviri duraklatıldı.'); } } });
  matchMedia('(prefers-color-scheme:dark)').addEventListener?.('change', () => R.open && dress());
  let sizeT, was = ''; new ResizeObserver(() => { if (!R.open) return; const now = $('.rdStage').clientWidth + 'x' + innerHeight; if (now === was) return; const wide = was.split('x')[0] !== now.split('x')[0]; was = now; clearTimeout(sizeT); sizeT = setTimeout(() => { const mode = R.mode, changed = measure(); if (changed) { readPrefs(); R.mode = mode; dress(); R.panel?.shape?.(); } if (R.h && (wide || changed || R.p[zoomKey()] === 'page') && !(R.form === 'phone' && document.activeElement?.matches?.('input,textarea') && !changed)) { const y = ratioY(), spot = anchor(); shape(); if (!changed && usesPage() && $('.rdPane.b .rdArt')) { const t = ++R.turn; showOriginal(t).then(() => t === R.turn && ahead(t)); if (R.active) activate(R.active, { still: true }); } else if (changed || usesPage()) place({ still: true, y, spot }); } }, 90); }).observe($('.rdStage'));
  let marksT; Store.on(e => { if (!R.open || !R.id) return; if (e.type === 'book' && e.key === R.id || e.kind === 'load') { const b = Store.get('book', R.id); if (b) { R.book = b; if (R.h) paintDock(); } } if (['card', 'term', 'note'].includes(e.type) || e.kind === 'load') { clearTimeout(marksT); marksT = setTimeout(() => { if (e.type === 'term') for (const v of R.views.values()) v.hits = null; remark(); R.panel?.sync?.(e); }, 60); } });
  Shell.onCaps(() => { if (R.open && R.h && !R.jobs.has(R.n)) paintText(); });
  Shell.on('okuma', { show, hide });
}
window.Reader = { init };
}
