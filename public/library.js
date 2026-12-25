/* MEDLEX library view (Kitaplık). Contracts: DESIGN.md and ARCHITECTURE.md.
   Everything that comes out of a file, the account or the reader's keyboard is untrusted: esc() or textContent. */
{
const BRANCHES = ['Anatomi', 'Histoloji', 'Fizyoloji', 'Biyokimya', 'Mikrobiyoloji', 'Patoloji', 'Farmakoloji', 'Kardiyoloji', 'Hematoloji', 'Endokrinoloji', 'Nöroloji', 'Göğüs', 'Gastroenteroloji', 'Nefroloji', 'Cerrahi', 'Pediatri', 'Kadın Doğum', 'Psikiyatri', 'Dahiliye', 'Diğer'];
const FIXED_TABS = [['all', 'Tümü'], ['reading', 'Okuduklarım'], ['list', 'Okuma listem'], ['fav', 'Favoriler'], ['done', 'Bitenler']];
const SORTS = [['read', 'Son okunan'], ['added', 'Eklenme tarihi'], ['title', 'Kitap adı'], ['author', 'Yazar'], ['progress', 'İlerleme']];
const ACCEPT = '.pdf,.epub,.txt,.md,application/pdf,application/epub+zip,text/plain,text/markdown';
const UNDO_MS = 10000;

/* ---------- small helpers ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fold = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = v => new Intl.NumberFormat('tr').format(v);
const ms = v => typeof v === 'number' ? v : Date.parse(v) || 0;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const phone = () => matchMedia('(max-width: 719px)').matches;
const langOf = b => /^[a-z]{2,3}(-[a-z0-9]+)*$/i.test(b.lang || '') ? b.lang : 'en';
const branchOf = b => BRANCHES.includes(b.branch) ? b.branch : 'Diğer';
const bytes = n => n >= 1e9 ? num(Math.round(n / 1e8) / 10) + ' GB' : n >= 1e6 ? num(Math.round(n / 1e6)) + ' MB' : num(Math.max(1, Math.round(n / 1e3))) + ' KB';
const day = v => new Date(ms(v)).toLocaleDateString('tr', { day: 'numeric', month: 'long', year: 'numeric' });
const ago = v => {
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ms(v)).setHours(0, 0, 0, 0)) / 864e5);
  if (days <= 0) return 'bugün';
  const f = new Intl.RelativeTimeFormat('tr', { numeric: 'auto' });
  return days < 7 ? f.format(-days, 'day') : days < 30 ? f.format(-Math.round(days / 7), 'week') : days < 365 ? f.format(-Math.round(days / 30), 'month') : f.format(-Math.round(days / 365), 'year');
};
const spell = min => { const h = Math.floor(min / 60), m = Math.round(min % 60); return h ? `${h} saat${m ? ` ${m} dakika` : ''}` : `${Math.max(1, m)} dakika`; };
const rows = list => { // Store.all may hand back values, [key, value] pairs, a Map or an object
  const a = Array.isArray(list) ? list : list instanceof Map ? [...list.values()] : Object.values(list || {});
  return a.map(x => Array.isArray(x) ? x[1] : x && x.value && x.key !== undefined ? x.value : x).filter(Boolean);
};

/* ---------- what a book's data says ---------- */
function ranges(b) { // pages really read, merged and clipped to the book
  const last = b.pages || Infinity, out = [];
  const raw = (b.progress?.read || []).map(r => [Math.max(1, r[0] | 0), Math.min(last, r[1] | 0)]).filter(r => r[1] >= r[0]).sort((x, y) => x[0] - y[0]);
  for (const r of raw) { const p = out[out.length - 1]; p && r[0] <= p[1] + 1 ? p[1] = Math.max(p[1], r[1]) : out.push(r); }
  return out;
}
const readCount = b => ranges(b).reduce((n, r) => n + r[1] - r[0] + 1, 0);
function percent(b) {
  if (b.status === 'done') return 100;
  if (!b.pages) return 0;
  const done = readCount(b) || (b.progress?.page > 1 ? b.progress.page : 0);
  return done ? clamp(Math.round(done / b.pages * 100), 1, 99) : 0;
}
const lastRead = b => Math.max(ms(b.progress?.at), ms(b.opened));
function stateText(b) { const p = percent(b); return p === 100 ? 'Bitti' : p ? `%${p} okundu` : lastRead(b) ? 'Yeni başladın' : 'Henüz açılmadı'; }
const CHAPTER = /^\s*(?:(?:chapter|bölüm|ch\.?)\s+(\d{1,3})\b|(\d{1,3})(?=[.\s:–—-]+\D))[\s.:–—-]*(.*)$/i;
function chapterAt(b, page) {
  const list = (b.outline || []).filter(o => o.page > 0 && o.page <= page);
  if (!list.length) return null;
  const top = Math.min(...list.map(o => o.depth | 0)), at = list.map(o => o.depth | 0).lastIndexOf(top);
  const pick = [list[at], ...list.slice(at + 1).filter(o => (o.depth | 0) === top + 1).reverse()];
  for (const o of pick) { const m = CHAPTER.exec(o.title); if (m) return { no: +(m[1] || m[2]), title: m[3], entry: o }; }
  return { title: String(list[at].title || '').trim(), entry: list[at] };
}
const pageName = (b, n) => esc(Books.pageLabel?.(b, n) || num(n)); // the number printed on the page
function whereText(b) {
  const page = b.progress?.page || 1, c = chapterAt(b, page), shown = pageName(b, page);
  return c?.no ? `${c.no}. bölüm, sayfa ${shown}` : c?.title ? `${c.title.slice(0, 70)}, sayfa ${shown}` : `Sayfa ${shown}`;
}
const editionText = b => { const e = String(b.edition || '').trim(); return !e ? '' : /^\d+\.?$/.test(e) ? `${parseInt(e, 10)}. baskı` : e; };
const byline = b => [b.author, editionText(b)].filter(Boolean).join(', ');
const nameOf = b => String(b.title || b.fileName || 'Adsız kitap');

/* ---------- covers ----------
   A real cover when the book has one, otherwise tissue of its branch with a title plate.
   Long English words first shrink the type, then break at a proper point (gastro-intestinal), never at random. */
const ROOTS = 'gastro entero cardio neuro electro encephalo oto rhino laryngo hepato nephro haemato hemato immuno patho physio psycho micro histo cyto ophthalmo dermato osteo broncho radio pharmaco thrombo angio echo myo gynaeco gyneco onco rheumato anaesthesio anesthesio epidemio endo inter intra trans hyper hypo para peri'.split(' ');
const TAILS = 'logy logical logic logist graphy graphic pathy pathology scopy plasty tomy therapy intestinal vascular biology surgery genesis metabolism'.split(' ');
function hyphenate(word) {
  const w = word.toLowerCase(), cuts = new Set();
  for (const r of ROOTS) for (let i = w.indexOf(r); i >= 0; i = w.indexOf(r, i + 1)) cuts.add(i + r.length);
  for (const t of TAILS) { const i = w.lastIndexOf(t); if (i > 2) cuts.add(i); }
  let good = [...cuts].filter(i => i > 2 && i < w.length - 2).sort((a, b) => a - b).filter((c, i, a) => !i || c - a[i - 1] > 2);
  if (!good.length) { const mid = w.length / 2, all = [...w.matchAll(/[aeiouıöü](?=[^aeiouıöü\W][aeiouıöü])/g)].map(m => m.index + 1).filter(i => i > 3 && i < w.length - 3); good = all.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid)).slice(0, 1); }
  let out = '', from = 0; for (const c of good) { out += word.slice(from, c) + '\u00ad'; from = c; }
  return out + word.slice(from);
}
const soft = text => String(text ?? '').split(' ').map(w => w.length > 13 && /^[\p{L}(“"',.;:)”]+$/u.test(w) ? hyphenate(w) : w).join(' '); // for titles outside the cover
const ruler = document.createElement('canvas').getContext('2d');
function plate(b, small) { // title split at the colon, type size from the longest word
  const full = nameOf(b).trim(), cut = full.search(/:\s|\s[–—]\s/), split = cut > 3 && cut < 70;
  const main = split ? full.slice(0, cut) : full, sub = split ? full.slice(cut).replace(/^[:\s–—]+/, '') : '';
  ruler.font = '600 100px Gelasio, Georgia, serif';
  const wide = w => ruler.measureText(w).width / 100, limit = small ? 6 : 8.4;
  const words = main.split(/\s+/).map(w => wide(w) > limit && !/[-/]/.test(w) ? hyphenate(w) : w);
  const longest = Math.max(1, ...words.flatMap(w => w.split(/[\u00ad\-/]/).map((p, i, a) => wide(p) + (a.length > 1 ? .4 : 0))));
  const size = Math.min(main.length > 58 ? 8.6 : main.length > 36 ? 9.6 : 11, 73 / longest);
  return `<div class="plate" style="--fs:${size.toFixed(2)}"><b>${esc(words.join(' '))}</b>${sub && !small ? `<em>${esc(sub)}</em>` : ''}${b.author ? `<span>${esc(b.author)}</span>` : ''}</div>`;
}
const coverHTML = (b, { small = false } = {}) => `<div class="coverBox"><div class="cover lb-cover gen" lang="${esc(langOf(b))}" data-cover="${esc(b.id)}"><div class="art"></div>${plate(b, small)}<span class="lb-away">${Icon('device', 17)}Bu cihazda değil</span></div></div>`;

const covers = new Map(), wides = new Set(); // book id -> url | null, once known; first pages lying on their side
const titled = id => !!covers.get(id) && !wides.has(id); // the cover itself shows the title
async function coverUrl(id) {
  const shared = window.Catalog?.coverUrl(id); if (shared) { covers.set(id, shared); return shared; }
  if (!covers.has(id)) covers.set(id, await Promise.resolve(window.Books?.coverUrl?.(id)).catch(() => null) || null);
  return covers.get(id);
}
const Painter = { // only what is on screen, newest first, few at a time
  queue: [], busy: 0,
  watch(root) { for (const el of $$('[data-cover]:not([data-seen])', root)) { el.dataset.seen = ''; this.eye.observe(el); } },
  eye: new IntersectionObserver(list => { for (const e of list) { const i = Painter.queue.indexOf(e.target); if (e.isIntersecting && i < 0) Painter.queue.push(e.target); else if (!e.isIntersecting && i >= 0) Painter.queue.splice(i, 1); } Painter.pump(); }, { rootMargin: '500px 0px' }),
  async pump() { while (this.busy < 3 && this.queue.length) { const el = this.queue.shift(); this.eye.unobserve(el); this.busy++; this.paint(el).catch(() => {}).finally(() => { this.busy--; this.pump(); }); } },
  async paint(el) {
    const id = el.dataset.cover, b = S.books.get(id) || el.book, art = $('.art', el);
    if (!b) return;
    const url = await coverUrl(id);
    if (url && await this.real(el, url)) return;
    art.style.backgroundImage = `url("${await Tissue.url(branchOf(b), 'b' + id, 250, 190, 1.6)}")`;
    el.classList.add('in');
  },
  real(el, url) {
    return new Promise(ok => {
      const img = new Image(); img.alt = ''; img.decoding = 'async'; img.draggable = false;
      img.onload = () => { const wide = img.naturalWidth > img.naturalHeight * 1.05; el.classList.toggle('wide', wide); if (wide) wides.add(el.dataset.cover); else el.classList.remove('gen'); el.closest('.lb-bk')?.classList.toggle('real', !wide); $('.art', el).replaceChildren(img); el.classList.add('in'); ok(true); };
      img.onerror = () => { covers.set(el.dataset.cover, null); el.closest('.lb-bk')?.classList.remove('real'); ok(false); };
      img.src = url;
    });
  }
};

/* ---------- state ---------- */
const S = { root: null, books: new Map(), files: new Map(), names: [], prefs: { view: 'grid', sort: 'read' }, tab: 'all', branch: '', q: '', picking: null, removing: new Map(), cards: new Map(), ready: false, page: null, active: null, broken: null };
const ui = {}; // the view's fixed elements, filled by build()
const book = id => S.books.get(id);
const isShared = b => !!b?.shared; // the reader's record of a book in the shared library; the book itself is not theirs to remove
const away = id => S.files.get(id) === false && !isShared(S.books.get(id)) && !window.Catalog?.has(id);
const pool = () => [...S.books.values()].filter(b => !S.removing.has(b.id));
const all = () => pool().filter(b => !isShared(b)); // Kitaplığım holds the reader's own books; shared ones appear only in the lists the reader makes
const listed = () => pool().filter(b => b.list || (b.collections || []).length || !isShared(b));
const announce = text => { ui.live.textContent = ''; requestAnimationFrame(() => ui.live.textContent = text); };
const toast = (text, opt) => window.Shell?.toast(text, opt);
const collections = () => { const names = [...S.names]; for (const b of pool()) for (const c of b.collections || []) if (!names.includes(c)) names.push(c); return names; };

async function savePrefs() { try { await Store.put('pref', 'library', { ...S.prefs, collections: S.names, removing: [...S.removing.keys()] }); } catch { /* a view preference is not worth a message */ } }
async function patchBook(id, changes) { // merge over the newest copy: the reader writes progress into the same record
  const now = await Promise.resolve(Store.get('book', id)).catch(() => null) || book(id);
  if (!now) return;
  const next = { ...now, ...(typeof changes === 'function' ? changes(now) : changes) };
  S.books.set(id, next); refresh({ soft: true });
  try { await Store.put('book', id, next); } catch { toast('Değişiklik kaydedilemedi. Bağlantını denetleyip yeniden dene.'); }
}

/* ---------- list logic ---------- */
function visible() {
  const words = fold(S.q).split(/\s+/).filter(Boolean);
  const list = (S.tab === 'list' || S.tab.startsWith('c:') ? pool() : all()).filter(b => {
    if (S.tab === 'list' ? !b.list : S.tab === 'reading' ? b.status !== 'reading' : S.tab === 'fav' ? !b.fav : S.tab === 'done' ? b.status !== 'done' : S.tab.startsWith('c:') && !(b.collections || []).includes(S.tab.slice(2))) return false;
    if (S.branch && branchOf(b) !== S.branch) return false;
    if (!words.length) return true;
    if (b.hayOf !== b.title + b.author) Object.defineProperties(b, { hay: { value: fold([b.title, b.author, branchOf(b), b.publisher, b.year, b.edition, ...(b.tags || []), ...(b.collections || [])].join(' ')), configurable: true }, hayOf: { value: b.title + b.author, configurable: true } });
    return words.every(w => b.hay.includes(w));
  });
  const text = (x, y) => String(x || '\uffff').localeCompare(String(y || '\uffff'), 'tr', { sensitivity: 'base', numeric: true }), bare = t => String(t || '').replace(/^(the|an?)\s+/i, '');
  const by = { read: (a, b) => (lastRead(b) || ms(b.added)) - (lastRead(a) || ms(a.added)), added: (a, b) => ms(b.added) - ms(a.added), title: (a, b) => text(bare(nameOf(a)), bare(nameOf(b))), author: (a, b) => text(a.author, b.author) || text(nameOf(a), nameOf(b)), progress: (a, b) => percent(b) - percent(a) || lastRead(b) - lastRead(a) };
  return list.sort(by[S.prefs.sort] || by.read);
}

/* ---------- cards ---------- */
function cardHTML(b) {
  const p = percent(b), title = nameOf(b), lang = esc(langOf(b)), state = isShared(b) && !window.Catalog?.has(b.id) ? 'Yayından kaldırıldı' : stateText(b);
  return `<a class="lb-open" href="#kitap-${esc(b.id)}" aria-label="${esc([title, b.author, isShared(b) ? 'Ortak Kütüphane’den' : '', state, away(b.id) ? 'dosyası bu cihazda değil' : ''].filter(Boolean).join(', '))}">${coverHTML(b)}<span class="lb-tick" aria-hidden="true">${Icon('check', 18)}</span></a>
<div class="lb-meta" aria-hidden="true"><h3 lang="${lang}" title="${esc(title)}">${esc(soft(title))}</h3><p class="lb-by">${esc(b.author || 'Yazar bilinmiyor')}</p><p class="lb-state">${b.fav ? `<span class="lb-fav">${Icon('heart', 16)}</span>` : ''}${isShared(b) ? `<span class="lb-ours" title="Ortak Kütüphane’den">${Icon('shared', 16)}</span>` : ''}${esc(state)}</p>${p ? `<div class="bar"><i style="width:${p}%"></i></div>` : ''}</div>
<span class="lb-col lb-branch" aria-hidden="true">${esc(branchOf(b))}</span><span class="lb-col lb-last" aria-hidden="true">${lastRead(b) ? esc(ago(lastRead(b))) : ''}</span>
<button class="ib lb-more" aria-label="${esc(title)}: işlemler" aria-haspopup="menu">${Icon('more')}</button>`;
}
const signature = b => JSON.stringify([b.title, b.author, b.branch, b.fav, b.status, b.progress, b.pages, b.opened, away(b.id), isShared(b) && !!window.Catalog?.has(b.id), S.stamp]);
function card(b) {
  let el = S.cards.get(b.id);
  const sig = signature(b);
  if (!el) { el = document.createElement('li'); el.className = 'lb-bk'; el.dataset.id = b.id; S.cards.set(b.id, el); }
  if (el.sig !== sig) {
    const focus = el.contains(document.activeElement) && document.activeElement.className;
    el.sig = sig; el.innerHTML = cardHTML(b);
    el.classList.toggle('away', away(b.id)); el.classList.toggle('real', titled(b.id));
    Painter.watch(el);
    if (focus) (focus.includes('lb-more') ? $('.lb-more', el) : $('.lb-open', el)).focus({ preventScroll: true });
  }
  const open = $('.lb-open', el), on = S.picking?.ids.has(b.id);
  if (S.picking) { open.setAttribute('role', 'checkbox'); open.setAttribute('aria-checked', on); } else { open.removeAttribute('role'); open.removeAttribute('aria-checked'); }
  el.classList.toggle('picked', !!on);
  return el;
}

/* ---------- drawing ---------- */
function refresh({ soft = false, move = false } = {}) { // soft: data changed; move: the reader changed the list
  if (!S.ready) return;
  const list = visible(), total = all().length, first = !listed().length;
  if (S.tab.startsWith('c:') && !collections().includes(S.tab.slice(2))) { S.tab = 'all'; return refresh({ soft, move }); }
  S.list = list;
  ui.wrap.classList.toggle('first', first); ui.wrap.classList.toggle('picking', !!S.picking); ui.wrap.classList.toggle('rows', S.prefs.view === 'list'); ui.wrap.classList.toggle('searching', !!S.q);
  drawHero(); drawTabs(); drawInfo(list); drawTools();
  const nodes = list.map(card);
  if (!first && total && total <= 3 && S.tab === 'all' && !S.q && !S.branch && !S.picking) nodes.push(ui.ghost);
  const same = nodes.length === ui.shelf.children.length && nodes.every((n, i) => n === ui.shelf.children[i]);
  if (!same) (move || soft) && ui.shelf.children.length ? flip(() => ui.shelf.replaceChildren(...nodes)) : ui.shelf.replaceChildren(...nodes);
  if (!list.some(b => b.id === S.active)) S.active = list[0]?.id;
  for (const b of list) rove(S.cards.get(b.id), b.id === S.active);
  drawNone(list); drawPicking(); drawSpace();
  if (S.page && !book(S.page.id)) S.page.close(); else if (soft) S.page?.redraw();
}
const rove = (el, on) => { $('.lb-open', el).tabIndex = on ? 0 : -1; $('.lb-more', el).tabIndex = on ? 0 : -1; };

function flip(change) { // moves what is on screen from its old place to the new one; input stays free
  if (calm() || document.hidden) return change();
  const near = fn => { for (const el of ui.shelf.children) { const r = el.getBoundingClientRect(); if (r.top > innerHeight + 100) break; if (r.bottom > -100) fn(el, r); } };
  const old = new Map(); near((el, r) => { old.set(el, r); el.getAnimations().forEach(a => a.cancel()); });
  change();
  const ease = 'cubic-bezier(.2,.75,.2,1)', todo = [];
  near((el, r) => { const o = old.get(el); if (!o) todo.push([el, [{ opacity: 0, transform: 'scale(.97)' }, { opacity: 1, transform: 'none' }], 200]); else if (o.left !== r.left || o.top !== r.top) todo.push([el, [{ transform: `translate(${o.left - r.left}px,${o.top - r.top}px)` }, { transform: 'none' }], 280]); });
  for (const [el, frames, duration] of todo) el.animate(frames, { duration, easing: ease });
}
function changeList(fn) { // a tab, filter, sort or search: keep the shelf's head in place, then move the books
  const head = ui.head.getBoundingClientRect().top + scrollY, stuck = ui.head.getBoundingClientRect().top <= 1 && scrollY > 0;
  fn(); refresh({ move: true });
  if (stuck && !S.q) scrollTo({ top: Math.min(head, ui.anchor.getBoundingClientRect().top + scrollY), behavior: 'instant' });
}

/* the slide: the book last read */
function drawHero() {
  const list = all(), current = list.filter(lastRead).sort((a, b) => lastRead(b) - lastRead(a))[0] || list.sort((a, b) => ms(b.added) - ms(a.added))[0];
  ui.hero.hidden = !!S.q || !!S.picking;
  if (!current) return drawWelcome();
  const p = percent(current), gone = away(current.id), started = !!lastRead(current), branch = branchOf(current);
  const sig = JSON.stringify([current.id, current.title, byline(current), branch, current.progress?.page, p, gone, started, S.stamp]);
  if (ui.hero.sig === sig) return;
  const sameTissue = ui.hero.tissue === current.id + branch + gone;
  ui.hero.sig = sig; ui.hero.tissue = current.id + branch + gone;
  const label = `<p class="muted lb-where">${started ? `Kaldığın yer: ${esc(whereText(current))}` : 'Kitaplığına yeni eklendi'}</p><h2 lang="${esc(langOf(current))}">${esc(soft(nameOf(current)))}</h2>${byline(current) ? `<p class="muted">${esc(byline(current))}</p>` : ''}${p ? `<div class="lb-prow num" role="img" aria-label="Yüzde ${p} okundu"><div class="bar"><i style="width:${p}%"></i></div>%${p}</div>` : ''}<div class="lb-acts"><button class="btn" data-do="${gone ? 'attach' : 'read'}">${gone ? 'Dosyayı seç' : started ? 'Okumaya devam et' : 'Okumaya başla'}</button>${gone ? '<p class="muted small">Dosyası bu cihazda değil. Notların ve çevirilerin duruyor.</p>' : ''}</div>`;
  if (sameTissue) { $('.label', ui.hero).innerHTML = label; }
  else {
    ui.hero.innerHTML = `<section class="slide lb-slide${gone ? ' away' : ''}" aria-label="Son okuduğun kitap"><div class="label">${label}</div><div class="tissue"><span class="lens"></span><span class="cap">Çizim: ${esc(Tissue.name(branch))}</span></div><a class="lb-cur${gone ? ' away' : ''}" href="#kitap-${esc(current.id)}" tabindex="-1" aria-hidden="true">${coverHTML(current, { small: phone() })}</a></section>`;
    tissue($('.tissue', ui.hero), branch, 'h' + current.id); Painter.watch(ui.hero);
  }
  ui.hero.onclick = e => {
    const act = e.target.closest('[data-do]')?.dataset.do;
    if (act === 'attach') attach(current.id); else if (act === 'read') enter(current.id, $('.lb-cur .cover', ui.hero));
    else if (e.target.closest('.lb-cur')) { e.preventDefault(); gone ? openPage(current.id, $('.lb-cur .cover', ui.hero)) : enter(current.id, $('.lb-cur .cover', ui.hero)); }
  };
}
/* first visit */
function drawWelcome() {
  const demo = window.DemoBook, sig = 'welcome' + !!demo;
  if (ui.hero.sig === sig) return;
  ui.hero.sig = sig; ui.hero.tissue = '';
  const sample = demo && { id: 'demo', title: demo.title, author: demo.author, branch: demo.branch || 'Dahiliye', lang: 'en' };
  ui.hero.innerHTML = `<section class="slide lb-slide lb-welcome" aria-label="Başlangıç"><div class="label"><h2>Tıp kitabını ekle, İngilizcesini Türkçesiyle yan yana oku</h2><p class="muted">PDF, EPUB, TXT veya MD seçebilirsin. ${matchMedia('(hover:hover)').matches ? 'Dosyayı bu sayfaya bırakman da yeter; kitabın' : 'Kitabın'} bu cihazda kalır.</p><div class="lb-acts"><button class="btn" data-do="add">${Icon('add')}Kitap ekle</button>${demo ? '<button class="btn quiet" data-do="demo">Ortak Kütüphane’ye bak</button>' : ''}</div></div><div class="tissue"><span class="lens"></span><span class="cap">Çizim: ${esc(Tissue.name('Nefroloji'))}</span></div>${demo ? `<button class="lb-cur" data-do="demo" tabindex="-1" aria-hidden="true">${coverHTML(sample, { small: phone() })}</button>` : ''}</section>`;
  if (demo) { const el = $('[data-cover]', ui.hero); el.book = sample; covers.set('demo', demo.shared?.coverUrl || null); }
  tissue($('.tissue', ui.hero), 'Nefroloji', 'karsilama'); Painter.watch(ui.hero);
  ui.hero.onclick = e => { const act = e.target.closest('[data-do]')?.dataset.do; if (act === 'add') pickFiles(); if (act === 'demo') Shell.go('#ortak'); };
}
async function tissue(el, branch, seed) { // one sharp drawing serves both the slide and its loupe
  const glass = $('.lens', el), ZOOM = 2.1, w = Math.ceil((el.clientWidth || 700) / 80) * 80, h = Math.ceil((el.clientHeight || 440) / 40) * 40;
  const url = await Tissue.url(branch, seed, w, h, matchMedia('(hover:hover)').matches ? ZOOM : Math.min(2, devicePixelRatio || 1.5)).catch(() => null);
  if (!url || !el.isConnected) return;
  el.style.backgroundImage = `url("${url}")`; el.classList.add('in');
  let raf = 0;
  el.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const box = el.getBoundingClientRect(), k = Math.max(box.width / w, box.height / h), r = glass.clientWidth / 2;
      const x = e.clientX - box.left, y = e.clientY - box.top, ox = (box.width - w * k) / 2, oy = (box.height - h * k) / 2;
      glass.style.cssText = `left:${x}px;top:${y}px;background-image:url("${url}");background-size:${w * k * ZOOM}px ${h * k * ZOOM}px;background-position:${r - (x - ox) * ZOOM}px ${r - (y - oy) * ZOOM}px`;
    });
  });
}

function drawTabs() {
  const list = [...FIXED_TABS, ...collections().map(c => ['c:' + c, c])], sig = JSON.stringify(list);
  if (ui.tabs.sig !== sig) {
    ui.tabs.sig = sig;
    ui.tabs.innerHTML = list.map(([id, name]) => `<button data-tab="${esc(id)}">${esc(name)}</button>`).join('') + `<button class="lb-newcol" data-new>${Icon('add', 18)}Koleksiyon</button>`;
  }
  for (const b of $$('[data-tab]', ui.tabs)) b.setAttribute('aria-pressed', b.dataset.tab === S.tab);
}
function drawTools() {
  const sort = SORTS.find(s => s[0] === S.prefs.sort)?.[1], rowsOn = S.prefs.view === 'list';
  ui.sort.setAttribute('aria-label', `Sırala: ${sort}`); ui.sort.title = `Sırala: ${sort}`;
  ui.filter.setAttribute('aria-label', S.branch ? `Alan: ${S.branch}` : 'Alana göre süz'); ui.filter.title = ui.filter.ariaLabel; ui.filter.classList.toggle('on', !!S.branch);
  if (ui.viewBtn.now !== rowsOn) { ui.viewBtn.now = rowsOn; ui.viewBtn.innerHTML = Icon(rowsOn ? 'grid' : 'outline'); ui.viewBtn.title = rowsOn ? 'Kapakları göster' : 'Liste olarak göster'; ui.viewBtn.setAttribute('aria-label', ui.viewBtn.title); }
}
function drawInfo(list) { // only when it says something: a collection, a filter or a search
  const col = S.tab.startsWith('c:') && S.tab.slice(2), show = !S.picking && (col || S.branch || S.q);
  ui.info.hidden = !show; ui.clear.hidden = !S.q;
  if (!show) return;
  ui.info.innerHTML = `<p class="num" role="status">${num(list.length)} kitap</p>${S.branch ? `<button class="lb-chip" data-do="nobranch" aria-label="${esc(S.branch)} süzgecini kaldır">${esc(S.branch)}${Icon('close', 16)}</button>` : ''}${col && !S.q ? `<span class="lb-colacts"><button class="btn quiet" data-do="fill">${Icon('add')}Kitap seç</button><button class="ib" data-do="colmenu" aria-haspopup="menu" aria-label="${esc(col)}: koleksiyon işlemleri" title="Koleksiyon işlemleri">${Icon('more')}</button></span>` : ''}`;
}
function drawNone(list) {
  const total = listed().length; let html = '';
  if (total && !list.length) {
    const col = S.tab.startsWith('c:');
    if (S.q) html = `<h2 class="t2">“${esc(S.q)}” için kitap bulunamadı</h2><p>Kitap adı, yazar, alan ve etiketlerde arandı.</p><button class="btn" data-do="noq">Aramayı temizle</button>`;
    else if (S.branch) html = `<h2 class="t2">Bu bölümde ${esc(S.branch)} kitabı yok</h2><p>Süzgeci kaldırınca diğer kitapların görünür.</p><button class="btn" data-do="nobranch">Süzgeci kaldır</button>`;
    else if (col) html = `<h2 class="t2">Bu koleksiyon henüz boş</h2><p>Kitaplığından birkaç kitap seç, birlikte dursunlar.</p><button class="btn main" data-do="fill">Kitap seç</button>`;
    else if (S.tab === 'list') html = '<h2 class="t2">Okuma listen boş</h2><p>Ortak Kütüphane’den ya da kendi kitaplarından okumak istediklerini buraya ekleyebilirsin.</p><a class="btn main" href="#ortak">Ortak Kütüphane’ye git</a>';
    else if (S.tab === 'all') html = '<h2 class="t2">Henüz kendi kitabın yok</h2><p>Kendi eklediğin kitaplar yalnız sende görünür. Ortak Kütüphane’den seçtiklerin “Okuma listem”de duruyor.</p><button class="btn" data-do="mylist">Okuma listemi aç</button>';
    else if (S.tab === 'fav') html = '<h2 class="t2">Henüz favorin yok</h2><p>Bir kitabın üç noktalı menüsünden “Favorilere ekle”yi seç.</p><button class="btn" data-do="all">Tüm kitapları göster</button>';
    else if (S.tab === 'done') html = '<h2 class="t2">Henüz bitirdiğin kitap yok</h2><p>Bir kitabı bitirince kitap bilgilerinde “Bitti”yi işaretle.</p><button class="btn" data-do="all">Tüm kitapları göster</button>';
    else html = '<h2 class="t2">Şu an okuduğun kitap yok</h2><p>Bir kitabı açtığında burada görünür.</p><button class="btn" data-do="all">Tüm kitapları göster</button>';
  }
  if (ui.none.now !== html) { ui.none.now = html; ui.none.innerHTML = html; ui.none.hidden = !html; }
  drawInsideOffer();
}
async function drawSpace() {
  clearTimeout(drawSpace.t);
  drawSpace.t = setTimeout(async () => {
    const here = all().filter(b => S.files.get(b.id)).length;
    const use = await Promise.resolve(window.Books?.usage?.()).catch(() => null);
    ui.space.hidden = !here || !use;
    if (here && use) ui.space.innerHTML = `${Icon('device', 18)}<span class="num">${num(here)} kitabın dosyası bu cihazda. MEDLEX toplam ${bytes(use.used || 0)} yer kullanıyor.</span>`;
  }, 250);
}

/* ---------- moving around ---------- */
function enter(id, coverEl) { // the shell runs the view transition; the cover only has to carry the shared name
  if (coverEl?.isConnected && document.startViewTransition && !calm()) {
    coverEl.style.viewTransitionName = 'book-cover';
    setTimeout(() => { coverEl.style.viewTransitionName = ''; }, 1200);
  }
  Shell.go('#kitap-' + id);
}
async function enterAt(id, page, coverEl) { // the reader's place lives in the book's record
  await patchBook(id, b => ({ progress: { ...b.progress, page, y: 0 } }));
  S.page?.close(); enter(id, coverEl);
}
function openCard(id) { const el = $('.cover', S.cards.get(id)); away(id) ? openPage(id, el) : enter(id, el); }

function shelfKeys(e) {
  const cur = e.target.closest('.lb-bk'); if (!cur || !cur.dataset.id || e.altKey || e.ctrlKey || e.metaKey) return;
  if (S.picking && e.key === ' ') { e.preventDefault(); return pick(cur.dataset.id); }
  const cards = $$('.lb-bk[data-id]', ui.shelf), i = cards.indexOf(cur), top = cards[0].offsetTop, cols = Math.max(1, cards.findIndex(c => c.offsetTop !== top) < 0 ? cards.length : cards.findIndex(c => c.offsetTop !== top));
  const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols, Home: -i, End: cards.length - 1 - i }[e.key];
  if (step === undefined) return;
  e.preventDefault();
  let to = i + step;
  if (e.key === 'ArrowDown' && to >= cards.length) to = Math.floor(i / cols) < Math.floor((cards.length - 1) / cols) ? cards.length - 1 : i;
  if (cards[to]) focusCard(cards[to]);
}
function focusCard(el) {
  const old = S.cards.get(S.active); if (old?.isConnected) rove(old, false);
  S.active = el.dataset.id; rove(el, true); $('.lb-open', el).focus({ preventScroll: true });
  const r = el.getBoundingClientRect(), top = ui.head.offsetHeight + 16, low = innerHeight - (innerWidth < 900 ? 90 : 24);
  if (r.top < top || r.bottom > low) scrollBy({ top: r.top < top ? r.top - top : Math.min(r.bottom - low, r.top - top), behavior: calm() ? 'instant' : 'smooth' });
}

function cardMenu(id, anchor) {
  const b = book(id), gone = away(id), started = !!lastRead(b);
  if (isShared(b)) return Shell.menu(anchor, [
    window.Catalog?.has(id) && { icon: 'original', label: started ? 'Okumaya devam et' : 'Okumaya başla', run: () => openCard(id) },
    window.Catalog?.has(id) && { icon: 'note', label: 'Kitap bilgileri', run: () => openPage(id) },
    { icon: 'folder', label: 'Koleksiyona ekle', run: () => addToCollection([id]) },
    b.list && { icon: 'close', label: 'Okuma listemden çıkar', run: () => unlist([b]) },
    S.tab.startsWith('c:') && { icon: 'close', label: 'Bu koleksiyondan çıkar', run: () => patchBook(id, x => ({ collections: (x.collections || []).filter(c => c !== S.tab.slice(2)) })) }
  ]);
  Shell.menu(anchor, [
    gone ? { icon: 'upload', label: 'Dosyayı seç', run: () => attach(id) } : { icon: 'original', label: started ? 'Okumaya devam et' : 'Okumaya başla', run: () => openCard(id) },
    { icon: 'note', label: 'Kitap bilgileri', run: () => openPage(id, $('.cover', S.cards.get(id))) },
    { icon: 'heart', label: b.fav ? 'Favorilerden çıkar' : 'Favorilere ekle', run: () => patchBook(id, { fav: !b.fav }) },
    { icon: 'bookmark', label: b.list ? 'Okuma listemden çıkar' : 'Okuma listeme ekle', run: () => patchBook(id, { list: !b.list }) },
    { icon: 'folder', label: 'Koleksiyona ekle', run: () => addToCollection([id]) },
    { icon: 'check', label: 'Birden çok kitap seç', run: () => startPicking(null, id) },
    { icon: 'trash', label: 'Kitabı kaldır', bad: true, run: () => removeBooks([id]) }
  ]);
}

/* sort and field: a popover on wide screens, a bottom sheet on phones */
let popped = null;
function pop(anchor, html, onOpen) {
  if (popped) { const same = popped.anchor === anchor; popped.close(); if (same) return; }
  const el = document.createElement('div'), sheet = phone();
  el.className = `lb-pop ${sheet ? 'sheet' : 'menu'}`; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', anchor.ariaLabel || ''); el.innerHTML = html;
  const shade = sheet && Object.assign(document.createElement('div'), { className: 'lb-shade' });
  if (shade) ui.wrap.append(shade);
  ui.wrap.append(el); anchor.setAttribute('aria-expanded', 'true');
  if (!sheet) { const a = anchor.getBoundingClientRect(), w = el.offsetWidth, below = innerHeight - a.bottom - 20, up = el.offsetHeight > below && a.top - 20 > below; el.style.cssText = `position:fixed;${up ? `bottom:${innerHeight - a.top + 6}px;transform-origin:bottom right` : `top:${a.bottom + 6}px`};left:${clamp(a.right - w, 12, innerWidth - w - 12)}px;max-height:${Math.min(560, up ? a.top - 20 : below)}px`; }
  const out = e => { if (!el.contains(e.target) && !anchor.contains(e.target)) close(false); };
  const key = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const leave = () => close(false);
  function close(back = true) { if (!popped) return; popped = null; el.remove(); shade && shade.remove(); anchor.setAttribute('aria-expanded', 'false'); document.removeEventListener('pointerdown', out, true); removeEventListener('scroll', scrolled); removeEventListener('resize', leave); if (back) anchor.focus({ preventScroll: true }); }
  const y = scrollY, scrolled = () => { if (!sheet && Math.abs(scrollY - y) > 60) close(false); };
  document.addEventListener('pointerdown', out, true); el.addEventListener('keydown', key); addEventListener('scroll', scrolled, { passive: true }); addEventListener('resize', leave);
  popped = { anchor, close }; onOpen(el, close);
  (el.querySelector('input:checked') || el.querySelector('input,button'))?.focus({ preventScroll: true });
}
function sortPop() {
  pop(ui.sort, `<fieldset><legend>Sırala</legend>${SORTS.map(([id, name]) => `<label class="lb-opt"><input type="radio" name="lb-sort" value="${id}"${S.prefs.sort === id ? ' checked' : ''}><span>${name}</span></label>`).join('')}</fieldset><div class="lb-onlyphone"><p class="lb-legend">Görünüm</p><div class="seg"><button data-view="grid" aria-pressed="${S.prefs.view !== 'list'}">${Icon('grid')}Kapaklar</button><button data-view="list" aria-pressed="${S.prefs.view === 'list'}">${Icon('outline')}Liste</button></div><button class="btn" data-pick>${Icon('check')}Birden çok kitap seç</button></div>`, (el, close) => {
    el.onchange = e => { changeList(() => { S.prefs.sort = e.target.value; }); savePrefs(); };
    el.onclick = e => { const v = e.target.closest('[data-view]'); if (v) { close(); setView(v.dataset.view); } if (e.target.closest('[data-pick]')) { close(); startPicking(); } if (e.target.matches('input') && e.detail && !phone()) setTimeout(close, 120); };
  });
}
function filterPop() {
  const count = new Map(); for (const b of all()) count.set(branchOf(b), (count.get(branchOf(b)) || 0) + 1);
  const list = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'tr'));
  const opt = (value, name, n) => `<label class="lb-opt lb-field"><input type="radio" name="lb-branch" value="${esc(value)}"${S.branch === value ? ' checked' : ''}><i class="lb-dot" data-dot="${esc(value)}"></i><span>${esc(name)}</span><small class="num">${num(n)}</small></label>`;
  pop(ui.filter, `<fieldset><legend>Alan</legend>${opt('', 'Tüm alanlar', all().length)}${list.map(([b, n]) => opt(b, b, n)).join('')}</fieldset>`, (el, close) => {
    for (const d of $$('[data-dot]', el)) if (d.dataset.dot) Tissue.url(d.dataset.dot, 'nokta', 90, 90, 1).then(u => { d.style.backgroundImage = `url("${u}")`; }, () => {});
    el.onchange = e => changeList(() => { S.branch = e.target.value; });
    el.onclick = e => { if (e.target.matches('input') && e.detail) setTimeout(close, 120); };
  });
}
function setView(view) { S.prefs.view = view; refresh(); savePrefs(); if (!calm()) ui.shelf.animate([{ opacity: .2 }, { opacity: 1 }], { duration: 180 }); }

/* ---------- choosing several books ---------- */
function startPicking(target = null, firstId) {
  S.picking = { ids: new Set(firstId ? [firstId] : []), target };
  if (target) { S.tab = 'all'; S.branch = ''; }
  refresh({ move: true });
  const el = S.cards.get(firstId || S.active); if (el?.isConnected) focusCard(el);
  announce(target ? `${target} koleksiyonu için kitap seç` : 'Seçim açıldı');
}
function stopPicking() { S.picking = null; refresh({ move: true }); S.cards.get(S.active)?.isConnected && $('.lb-open', S.cards.get(S.active)).focus({ preventScroll: true }); }
function pick(id) { const s = S.picking.ids; s.has(id) ? s.delete(id) : s.add(id); card(book(id)); drawPicking(); }
function drawPicking() {
  const p = S.picking; ui.pick.hidden = !p; if (!p) return;
  const n = p.ids.size, none = n ? '' : ' disabled';
  ui.pick.innerHTML = `<p class="num" role="status">${n ? `${num(n)} kitap seçili` : p.target ? `“${esc(p.target)}” için kitap seç` : 'Kitap seç'}</p>${p.target ? `<button class="btn" data-do="into"${none}>Koleksiyona ekle</button>` : `<button class="ib" data-do="col" aria-label="Koleksiyona ekle" title="Koleksiyona ekle"${none}>${Icon('folder')}</button><button class="ib" data-do="favs" aria-label="Favorilere ekle" title="Favorilere ekle"${none}>${Icon('heart')}</button><button class="ib" data-do="del" aria-label="Kitapları kaldır" title="Kitapları kaldır"${none}>${Icon('trash')}</button>`}<button class="btn quiet" data-do="stop">Bitir</button>`;
}

/* ---------- collections ---------- */
function askName(title, value, yes) {
  return new Promise(ok => {
    let result = null;
    const d = Shell.dialog(`<form class="lb-name"><h2 class="t2">${esc(title)}</h2><label class="f">Koleksiyon adı<input name="n" maxlength="60" autocomplete="off" value="${esc(value)}" placeholder="Örneğin TUS hazırlık"></label><p class="lb-err" role="alert"></p><div class="lb-acts"><button class="btn main">${esc(yes)}</button><button type="button" class="btn quiet" data-x>Vazgeç</button></div></form>`, { label: title, onOpen(el) {
      const form = $('form', el) || el, box = el.closest('dialog') || el;
      box.addEventListener('close', () => ok(result), { once: true });
      form.onsubmit = e => {
        e.preventDefault(); const name = form.n.value.replace(/\s+/g, ' ').trim();
        if (!name) return void ($('.lb-err', form).textContent = 'Bir ad yaz.');
        if (name !== value && collections().some(c => fold(c) === fold(name)) && fold(name) !== fold(value)) return void ($('.lb-err', form).textContent = 'Bu adda bir koleksiyonun var.');
        result = name; d.close(); ok(result);
      };
      $('[data-x]', form).onclick = () => { d.close(); ok(null); };
      setTimeout(() => { form.n.focus(); form.n.select(); }, 30);
    } });
  });
}
async function newCollection(ids) {
  const name = await askName('Yeni koleksiyon', '', 'Oluştur'); if (!name) return null;
  S.names = [...collections(), name]; savePrefs();
  if (ids) await intoCollection(ids, name); else changeList(() => { S.tab = 'c:' + name; });
  return name;
}
async function intoCollection(ids, name) {
  await Promise.all([...ids].map(id => patchBook(id, b => ({ collections: [...new Set([...(b.collections || []), name])] }))));
  toast(ids.length === 1 || ids.size === 1 ? `“${name}” koleksiyonuna eklendi` : `${num(ids.length ?? ids.size)} kitap “${name}” koleksiyonuna eklendi`);
}
function addToCollection(ids) {
  const names = collections(); if (!names.length) return newCollection(ids).then(n => n && S.picking && stopPicking());
  const d = Shell.dialog(`<div class="lb-name"><h2 class="t2">Koleksiyona ekle</h2><div class="lb-choices">${names.map(n => `<button data-c="${esc(n)}">${Icon('folder')}<span>${esc(n)}</span><small class="num">${num(pool().filter(b => (b.collections || []).includes(n)).length)}</small></button>`).join('')}<button data-c-new>${Icon('add')}<span>Yeni koleksiyon</span></button></div></div>`, { label: 'Koleksiyona ekle', onOpen(el) {
    el.addEventListener('click', async e => {
      const c = e.target.closest('[data-c]'), fresh = e.target.closest('[data-c-new]'); if (!c && !fresh) return;
      d.close(); const done = c ? (await intoCollection(ids, c.dataset.c), true) : await newCollection(ids);
      if (done && S.picking) stopPicking();
    });
  } });
}
async function renameCollection(name) {
  const next = await askName('Koleksiyonun adını değiştir', name, 'Kaydet'); if (!next || next === name) return;
  S.names = collections().map(c => c === name ? next : c); S.tab = 'c:' + next;
  await Promise.all(pool().filter(b => (b.collections || []).includes(name)).map(b => patchBook(b.id, x => ({ collections: x.collections.map(c => c === name ? next : c) }))));
  savePrefs(); refresh();
}
async function deleteCollection(name) {
  const held = pool().filter(b => (b.collections || []).includes(name)).map(b => b.id);
  if (!await Shell.confirm({ title: `“${name}” silinsin mi?`, text: held.length ? 'İçindeki kitaplar kitaplığında kalır, yalnız koleksiyon silinir.' : 'Bu koleksiyon boş.', yes: 'Koleksiyonu sil', bad: true })) return;
  const before = collections(); S.names = before.filter(c => c !== name); S.tab = 'all';
  await Promise.all(held.map(id => patchBook(id, b => ({ collections: (b.collections || []).filter(c => c !== name) }))));
  savePrefs(); refresh({ move: true });
  toast('Koleksiyon silindi', { label: 'Geri al', action: async () => { S.names = before; await Promise.all(held.map(id => patchBook(id, b => ({ collections: [...new Set([...(b.collections || []), name])] })))); savePrefs(); refresh(); } });
}

/* ---------- removing: nothing is deleted before the undo time is over ---------- */
/* A shared book only leaves the reader's lists. The book, the reader's place and notes stay. */
async function unlist(books) {
  const was = books.map(b => [b.id, b.list, b.collections || []]);
  for (const b of books) await patchBook(b.id, { list: false, collections: [] });
  if (S.picking) stopPicking();
  toast(books.length === 1 ? 'Listenden çıkarıldı. Kitap Ortak Kütüphane’de duruyor' : `${num(books.length)} kitap listenden çıkarıldı`, { action: () => was.forEach(([id, list, collections]) => patchBook(id, { list, collections })) });
}
async function removeBooks(ids) {
  const ours = ids.map(book).filter(isShared); if (ours.length) { await unlist(ours); ids = ids.filter(id => !isShared(book(id))); }
  const list = ids.map(book).filter(Boolean); if (!list.length) return;
  const one = list.length === 1;
  if (!await Shell.confirm({ title: one ? 'Kitap kaldırılsın mı?' : `${num(list.length)} kitap kaldırılsın mı?`, text: `${one ? `“${nameOf(list[0])}”` : 'Seçtiğin kitaplar'} notları, vurguları ve çevirileriyle birlikte silinir. Sözlüğüne eklediğin kelimeler kalır.`, yes: one ? 'Kitabı kaldır' : 'Kitapları kaldır', bad: true })) return;
  S.page?.close(); if (S.picking) S.picking = null;
  for (const b of list) S.removing.set(b.id, setTimeout(() => destroy(b.id), UNDO_MS));
  savePrefs(); refresh({ move: true });
  toast(one ? 'Kitap kaldırıldı' : `${num(list.length)} kitap kaldırıldı`, { label: 'Geri al', action: () => {
    for (const b of list) if (S.removing.has(b.id)) { clearTimeout(S.removing.get(b.id)); S.removing.delete(b.id); }
    savePrefs(); refresh({ move: true });
  } });
}
async function destroy(id) {
  if (isShared(book(id))) return void S.removing.delete(id);
  try {
    await window.Books?.removeFile?.(id, { all: true });
    await Store.pageDrop?.(id);
    for (const n of rows(await Store.all('note'))) if (n.book === id) await Store.del('note', n.id);
    await Store.del('book', id);
  } catch { /* stays on the list of books to remove and is finished at the next start */ return; }
  S.books.delete(id); S.files.delete(id); S.cards.delete(id); covers.delete(id); S.removing.delete(id); savePrefs(); refresh({ soft: true });
}
async function dropFile(id) {
  const b = book(id);
  if (!await Shell.confirm({ title: 'Dosya bu cihazdan kaldırılsın mı?', text: `“${nameOf(b)}” kitaplığında kalır; notların, çevirilerin ve kaldığın yer korunur. Okumak için dosyayı yeniden seçmen gerekir.`, yes: 'Dosyayı kaldır' })) return;
  await Books.removeFile(id); S.files.set(id, false); refresh({ soft: true }); toast('Dosya bu cihazdan kaldırıldı');
}

/* ---------- a book whose file is not on this device ---------- */
async function attach(id, file) {
  file = file || (await choose(false))[0]; if (!file) return;
  const cards = [S.cards.get(id), $('.lb-cur', ui.hero), S.page?.el].filter(Boolean);
  cards.forEach(c => c.classList.add('working')); announce('Dosya denetleniyor');
  try {
    const done = await Books.attach(id, file);
    S.files.set(id, await Books.hasFile(id)); covers.delete(id); S.stamp = Date.now();
    refresh({ soft: true }); toast(done?.notice || 'Dosya yerine kondu, kitabı açabilirsin');
  } catch (e) { toast(errorText(e, 'Bu dosya seçtiğin kitapla eşleşmiyor.')); }
  finally { cards.forEach(c => c.classList.remove('working')); }
}

/* ---------- adding ---------- */
function choose(multiple) {
  return new Promise(ok => { ui.file.multiple = multiple; ui.file.value = ''; ui.file.onchange = () => ok([...ui.file.files]); ui.file.oncancel = () => ok([]); ui.file.click(); });
}
const pickFiles = async () => addFiles(await choose(true));
const addButton = () => pickFiles();

const jobs = []; let working = false, jobNo = 0;
const PHASES = { hash: 'Dosya tanınıyor', check: 'Dosya tanınıyor', read: 'Dosya okunuyor', open: 'Kitap açılıyor', parse: 'Kitap açılıyor', meta: 'Kitap bilgileri okunuyor', outline: 'İçindekiler çıkarılıyor', cover: 'Kapak hazırlanıyor', store: 'Bu cihaza kaydediliyor', save: 'Bu cihaza kaydediliyor', copy: 'Bu cihaza kaydediliyor', fetch: 'Örnek kitap getiriliyor', done: 'Bitiyor' };
const phaseText = p => PHASES[p] || (/\s|[çğıöşü]/i.test(p || '') ? p : 'Hazırlanıyor');
function errorText(e, other = 'Bu dosya açılamadı. Bozuk olabilir; başka bir kopyayla dene.') {
  const own = window.Books?.errorText?.(e); if (own) return own;
  if (e?.name === 'QuotaExceededError') return 'Bu cihazda yer kalmadı. Bir kitabın dosyasını kaldırıp yeniden dene.';
  return e?.message && /[çğıöşüÇĞİÖŞÜ]|\.$/.test(e.message) && !/^[A-Z]\w+Error/.test(e.message) && !(e instanceof TypeError) ? e.message : other;
}
function addFiles(files) {
  if (!files.length) return;
  for (const f of files) {
    const job = { no: ++jobNo, file: f, name: f.name, state: 'wait', phase: '', ratio: 0 };
    if (!/\.(pdf|epub|txt|md|markdown)$/i.test(f.name) && !/pdf|epub|text\//.test(f.type)) { job.state = 'error'; job.text = 'Bu tür dosya açılamıyor. PDF, EPUB, TXT veya MD seç.'; }
    else if (!f.size) { job.state = 'error'; job.text = 'Bu dosya boş.'; }
    jobs.push(job);
  }
  ui.tray.classList.remove('folded'); drawTray(); work();
}
async function work() {
  if (working) return; working = true;
  for (let job; (job = jobs.find(j => j.state === 'wait'));) await runJob(job);
  working = false; drawTray();
}
async function runJob(job) {
  job.state = 'work'; job.ctrl = new AbortController(); drawTray(); announce(`${job.name} ekleniyor`);
  const signal = job.ctrl.signal;
  try {
    const use = await Promise.resolve(Books.usage?.()).catch(() => null);
    if (use?.quota && job.file.size > use.quota - use.used) job.tight = true;
    const had = id => S.books.get(id), known = { has: id => S.books.has(id) && !isShared(had(id)) }; // a shared book the reader now adds becomes their own, with place and notes kept
    const { book: made, stored: kept, notice } = await Books.import(job.file, { signal, onProgress({ phase, ratio }) { job.phase = phase; job.ratio = clamp(ratio || 0, 0, 1); paintJob(job); } });
    const here = await Promise.resolve(Books.hasFile(made.id)).catch(() => false), wasAway = away(made.id);
    S.files.set(made.id, here); covers.delete(made.id); job.id = made.id;
    if (S.removing.has(made.id)) { clearTimeout(S.removing.get(made.id)); S.removing.delete(made.id); savePrefs(); }
    if (known.has(made.id)) { job.state = wasAway ? 'back' : 'dup'; if (wasAway) S.stamp = Date.now(); }
    else {
      const b = { fav: false, collections: [], tags: [], progress: { page: 1, maxPage: 0, read: [], minutes: 0 }, status: 'new', added: Date.now(), ...made, ...Object.fromEntries(['progress', 'marks', 'status', 'fav', 'list', 'collections', 'tags', 'opened'].filter(k => had(made.id)?.[k] != null).map(k => [k, had(made.id)[k]])) };
      if (S.tab.startsWith('c:')) b.collections = [...new Set([...(b.collections || []), S.tab.slice(2)])];
      S.books.set(b.id, b); await Store.put('book', b.id, b);
      job.state = 'done';
      if (!jobs.some(j => j.edit)) job.edit = true;
    }
    if (kept === false || !here) job.warn = notice || 'Dosya bu cihazda saklanamadı. Şimdi okuyabilirsin; sayfayı kapatınca dosyayı yeniden seçmen gerekir.';
    refresh({ soft: true });
    announce(job.state === 'dup' ? `${nameOf(made)} zaten kitaplığında` : `${nameOf(made)} kitaplığına eklendi`);
    if (S.root.hidden) toast(`“${nameOf(made)}” kitaplığına eklendi`);
  } catch (e) {
    if (signal.aborted) job.state = 'cancelled';
    else { job.state = 'error'; job.text = errorText(e); announce(`${job.name} eklenemedi. ${job.text}`); }
  }
  drawTray();
}
function drawTray() {
  for (let i = jobs.length; i--;) if (jobs[i].state === 'cancelled') { jobs[i].el?.remove(); jobs.splice(i, 1); }
  ui.tray.hidden = !jobs.length; if (!jobs.length) return;
  const open = jobs.filter(j => /wait|work/.test(j.state)).length, ok = jobs.filter(j => /done|back/.test(j.state)).length, bad = jobs.filter(j => j.state === 'error').length;
  $('.lb-trayhead b', ui.tray).textContent = open ? jobs.length > 1 ? `${jobs.length} kitaptan ${jobs.length - open + 1}. ekleniyor` : 'Kitap ekleniyor' : ok ? `${num(ok)} kitap eklendi${bad ? `, ${num(bad)} dosya açılamadı` : ''}` : bad ? 'Dosya eklenemedi' : 'Kitaplığında var';
  $('[data-do=trayclose]', ui.tray).hidden = !!open;
  const list = $('ul', ui.tray);
  for (const job of jobs) {
    if (!job.el) { job.el = document.createElement('li'); list.append(job.el); }
    const sig = [job.state, job.edit, job.seen, job.text, job.warn].join('|');
    if (job.el.sig !== sig) { job.el.sig = sig; jobHTML(job); }
  }
}
function jobHTML(job) {
  const b = job.id && book(job.id), x = (act, label, icon) => `<button class="ib" data-job="${act}" aria-label="${esc(job.name)}: ${label}" title="${label}">${Icon(icon)}</button>`;
  const text = { wait: 'Sırada', work: phaseText(job.phase), done: b ? [b.author, branchOf(b)].filter(Boolean).join(', ') : '', back: 'Dosyası yerine kondu', dup: 'Bu kitap zaten kitaplığında', error: job.text }[job.state];
  job.el.className = `lb-job ${job.state}`;
  job.el.innerHTML = `<div class="lb-jobrow"><div class="lb-stain">${b ? coverHTML(b, { small: true }) : '<i></i><i></i>'}</div><div class="lb-jobtext"><b lang="en">${esc(b ? nameOf(b) : job.name)}</b><p${job.state === 'error' ? ' class="bad"' : ''}>${esc(text)}</p></div>${/wait|work/.test(job.state) ? x('stop', 'eklemeyi durdur', 'close') : job.state === 'error' ? x('hide', 'listeden kaldır', 'close') : `<button class="btn quiet" data-job="open">Aç</button>`}</div>${job.warn ? `<p class="notice warn">${esc(job.warn)}</p>` : ''}${job.state === 'done' && !job.seen ? job.edit ? `<form class="lb-check"><p class="t3">Bilgileri kontrol et</p>${metaFields(b)}<div class="lb-acts"><button class="btn main">Kaydet</button><button type="button" class="btn quiet" data-job="skip">Böyle kalsın</button></div></form>` : '<button class="btn quiet lb-later" data-job="edit">Bilgileri kontrol et</button>' : ''}`;
  if (b) Painter.watch(job.el);
  else for (const i of $$('.lb-stain i', job.el)) Tissue.url('Histoloji', 'boya' + job.no % 5, 120, 156, 1).then(u => { i.style.backgroundImage = `url("${u}")`; }, () => {});
  const form = $('form', job.el);
  if (form) {
    form.onsubmit = async e => { e.preventDefault(); const v = metaValues(form); await patchBook(b.id, v); job.seen = true; job.edit = false; nextCheck(); };
    form.elements.branch.onchange = () => patchBook(b.id, { branch: form.elements.branch.value });
  }
  paintJob(job);
}
function paintJob(job) { // called on every progress step: touches two nodes only
  if (job.state !== 'work' || !job.el || job.raf) return;
  job.raf = requestAnimationFrame(() => {
    job.raf = 0; if (job.state !== 'work') return;
    const p = $('.lb-jobtext p', job.el), pct = Math.round(job.ratio * 100);
    p.textContent = phaseText(job.phase) + (pct ? `, %${pct}` : ''); $('.lb-stain', job.el).style.setProperty('--p', job.ratio);
    if (job.phase && job.said !== job.phase) { job.said = job.phase; announce(phaseText(job.phase)); }
  });
}
function nextCheck() { const n = jobs.find(j => j.state === 'done' && !j.seen); if (n && innerWidth >= 720) { n.edit = true; drawTray(); $('input', n.el)?.focus(); } else { drawTray(); $('[data-job=open]', ui.tray)?.focus(); } }
function trayClick(e) {
  const act = e.target.closest('[data-job]')?.dataset.job, job = act && jobs.find(j => j.el.contains(e.target)); if (!job) return;
  if (act === 'stop') { job.ctrl ? job.ctrl.abort() : 0; if (job.state === 'wait') job.state = 'cancelled'; else $('.lb-jobtext p', job.el).textContent = 'Durduruluyor'; drawTray(); }
  if (act === 'hide') { job.state = 'cancelled'; drawTray(); }
  if (act === 'edit') { jobs.forEach(j => { j.edit = j === job; }); drawTray(); $('input', job.el)?.focus(); }
  if (act === 'skip') { job.seen = true; job.edit = false; nextCheck(); }
  if (act === 'open') { const c = S.cards.get(job.id); closeTray(); enter(job.id, c?.isConnected ? $('.cover', c) : null); }
}
function closeTray() { if (jobs.some(j => /wait|work/.test(j.state))) return; jobs.splice(0).forEach(j => j.el?.remove()); drawTray(); }

/* the same fields serve the check after adding and the book page */
const metaFields = (b, more) => `<label class="f">Kitap adı<input name="title" value="${esc(b.title)}" maxlength="300" autocomplete="off"></label><label class="f">Yazar<input name="author" value="${esc(b.author)}" maxlength="200" autocomplete="off"></label><div class="lb-two"><label class="f">Baskı<input name="edition" value="${esc(b.edition)}" maxlength="40" autocomplete="off"></label><label class="f">Yıl<input name="year" value="${esc(b.year || '')}" maxlength="4" inputmode="numeric" autocomplete="off"></label></div>${more ? `<label class="f">Yayınevi<input name="publisher" value="${esc(b.publisher)}" maxlength="120" autocomplete="off"></label>` : ''}<label class="f">Alan<select name="branch">${BRANCHES.map(x => `<option${x === branchOf(b) ? ' selected' : ''}>${x}</option>`).join('')}</select></label>${more ? `<label class="f">Etiketler, virgülle ayır<input name="tags" value="${esc((b.tags || []).join(', '))}" maxlength="300" autocomplete="off"></label>` : ''}`;
function metaValues(form) {
  const v = Object.fromEntries([...new FormData(form)].map(([k, x]) => [k, String(x).trim()]));
  if (!v.title) delete v.title;
  if (v.tags !== undefined) v.tags = [...new Set(v.tags.split(',').map(t => t.trim()).filter(Boolean))].slice(0, 20);
  return v;
}

/* ---------- dropping files anywhere on the view ---------- */
function dropping() {
  let timer = 0;
  const mine = e => S.root && !S.root.hidden && [...(e.dataTransfer?.types || [])].includes('Files');
  const show = on => { clearTimeout(timer); if (on && ui.drop.hidden) { ui.drop.hidden = false; const t = $('.tissue', ui.drop); if (!t.dataset.on) { t.dataset.on = 1; Tissue.url('Gastroenteroloji', 'birak', 900, 520, 1.3).then(u => { t.style.backgroundImage = `url("${u}")`; t.classList.add('in'); }, () => {}); } } else if (!on) ui.drop.hidden = true; };
  for (const ev of ['dragenter', 'dragover']) addEventListener(ev, e => { if (!mine(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; show(true); });
  addEventListener('dragleave', e => { if (mine(e)) { clearTimeout(timer); timer = setTimeout(() => show(false), 140); } });
  addEventListener('drop', e => { if (!mine(e)) return; e.preventDefault(); show(false); addFiles([...e.dataTransfer.files]); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && !ui.drop.hidden) show(false); });
}

/* ---------- the book page ---------- */
async function openPage(id, fromCover) {
  const b0 = book(id); if (isShared(b0)) return window.Ortak?.open(id); if (!b0 || S.page) return;
  const P = { id, editing: false, notes: [], tr: [], allNotes: false, wide: false, outlineOpen: new Set() };
  const from = fromCover?.isConnected && fromCover.getBoundingClientRect();
  const d = Shell.dialog('<article class="lb-page"></article>', { label: nameOf(b0), onOpen(el) {
    P.el = $('.lb-page', el) || el; P.box = el.closest('dialog') || el; P.box.classList.add('lb-pagebox');
    P.box.addEventListener('close', () => { if (S.page === P) S.page = null; }, { once: true });
    P.redraw = () => { if (!P.editing) drawPage(P); };
    drawPage(P);
    P.el.addEventListener('click', e => pageClick(e, P)); $('.lb-label .btn', P.el)?.focus({ preventScroll: true });
  } });
  P.close = () => { S.page = null; d.close(); }; S.page = P;
  if (from && from.width && !calm()) { // the cover travels from the shelf to its page
    const c = $('.lb-side .cover', P.el), to = c.getBoundingClientRect(); P.box.style.overflow = 'visible';
    c.animate([{ transform: `translate(${from.left - to.left}px,${from.top - to.top}px) scale(${from.width / to.width})`, transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], { duration: 300, easing: 'cubic-bezier(.2,.75,.2,1)' }).finished.catch(() => {}).then(() => { P.box.style.overflow = ''; });
  }
  const [notes, tr] = await Promise.all([Promise.resolve(Store.all('note')).then(rows, () => []), Promise.resolve(Store.pageList?.(id, 'tr')).catch(() => [])]);
  P.notes = notes.filter(n => n.book === id).sort((a, b) => ms(b.at) - ms(a.at)); P.tr = [...new Set(tr || [])].map(Number).filter(n => n > 0).sort((a, b) => a - b);
  if (P.notes.length || P.tr.length) P.redraw();
}
function drawPage(P) {
  const b = book(P.id); if (!b) return;
  const p = percent(b), gone = away(b.id), started = !!lastRead(b), branch = branchOf(b), scroller = $('.lb-main', P.el), top = scroller?.scrollTop, y = P.el.scrollTop;
  const facts = [editionText(b), b.year, b.publisher, b.pages && `${num(b.pages)} sayfa`].filter(Boolean).join(', ');
  const focusKey = P.el.contains(document.activeElement) && document.activeElement.dataset.do;
  const side = JSON.stringify([b.title, b.author, branch, gone, S.stamp]);
  const label = `${started ? `<p class="muted">Kaldığın yer: ${esc(whereText(b))}</p>` : ''}${p ? `<div class="lb-prow num" role="img" aria-label="Yüzde ${p} okundu"><div class="bar"><i style="width:${p}%"></i></div>%${p}</div>` : ''}${gone ? '<p class="muted">Dosyası bu cihazda değil. Okumak için aynı dosyayı seç; notların ve çevirilerin duruyor.</p><button class="btn" data-do="attach">Dosyayı seç</button>' : `<button class="btn" data-do="read">${started ? 'Okumaya devam et' : 'Okumaya başla'}</button>`}`;
  if (P.side !== side) {
    P.side = side;
    P.el.innerHTML = `<div class="lb-side${gone ? ' away' : ''}"><div class="tissue"></div><div class="lb-big">${coverHTML(b)}</div><div class="lb-label"></div></div><div class="lb-main"></div><button class="ib lb-x" data-do="close" aria-label="Kapat">${Icon('close')}</button>`;
    const t = $('.tissue', P.el); Tissue.url(branch, 'p' + b.id, 420, 320, 1.6).then(u => { t.style.backgroundImage = `url("${u}")`; t.classList.add('in'); }, () => {});
    Painter.paint($('.cover', P.el)).catch(() => {});
  }
  $('.lb-label', P.el).innerHTML = label;
  $('.lb-main', P.el).innerHTML = P.editing ? `<form class="lb-edit"><h2 class="t2">Kitap bilgilerini düzenle</h2>${metaFields(b, true)}<div class="lb-acts"><button class="btn main">Kaydet</button><button type="button" class="btn quiet" data-do="noedit">Vazgeç</button></div></form>` : `
<header><p class="muted">${esc(branch)}${b.sample ? ', MEDLEX için yazılmış örnek kitap' : ''}</p><h2 class="t2" lang="${esc(langOf(b))}">${esc(soft(nameOf(b)))}</h2>${b.author ? `<p class="lb-author">${esc(b.author)}</p>` : ''}${facts ? `<p class="muted num">${esc(facts)}</p>` : ''}
<div class="lb-row"><div class="seg" role="group" aria-label="Okuma durumu">${[['new', 'Başlamadım'], ['reading', 'Okuyorum'], ['done', 'Bitti']].map(([k, t]) => `<button data-do="status" data-v="${k}" aria-pressed="${(b.status || 'new') === k}">${t}</button>`).join('')}</div><button class="ib fav" data-do="fav" aria-pressed="${!!b.fav}" aria-label="Favori" title="Favori">${Icon('heart')}</button><button class="ib" data-do="edit" aria-label="Bilgileri düzenle" title="Bilgileri düzenle">${Icon('edit')}</button></div></header>
${readingHTML(b, P)}${outlineHTML(b, P)}${notesHTML(P)}
<section><h3 class="t3">Koleksiyonlar</h3><div class="lb-chips">${collections().map(c => `<button class="lb-chip" data-do="col" data-v="${esc(c)}" aria-pressed="${(b.collections || []).includes(c)}">${(b.collections || []).includes(c) ? Icon('check', 16) : ''}${esc(c)}</button>`).join('')}${P.naming ? '<form class="lb-inline"><input name="n" maxlength="60" aria-label="Koleksiyon adı" placeholder="Koleksiyon adı" autocomplete="off"><button class="btn">Ekle</button></form>' : `<button class="lb-chip new" data-do="newcol">${Icon('add', 16)}Yeni koleksiyon</button>`}</div></section>
${b.tags?.length ? `<section><h3 class="t3">Etiketler</h3><p>${esc(b.tags.join(', '))}</p></section>` : ''}
<section><h3 class="t3">Dosya</h3><p class="muted lb-file">${esc([b.fileName, b.size && bytes(b.size), b.added && `${day(b.added)} tarihinde eklendi`].filter(Boolean).join(', '))}</p><div class="lb-acts">${gone ? '' : '<button class="btn" data-do="dropfile">Dosyayı bu cihazdan kaldır</button>'}<button class="btn bad" data-do="remove">Kitabı kaldır</button></div></section>`;
  if (P.editing) { const f = $('form', P.el); f.onsubmit = async e => { e.preventDefault(); const v = metaValues(f); P.editing = false; await patchBook(b.id, v); P.redraw?.(); $('[data-do=edit]', P.el)?.focus(); }; f.elements.title.focus(); $('.lb-main', P.el).scrollTop = 0; }
  else { if (top) $('.lb-main', P.el).scrollTop = top; if (y) P.el.scrollTop = y; if (focusKey) $(`[data-do=${focusKey}]`, P.el)?.focus({ preventScroll: true }); }
  if (P.naming) { const f = $('.lb-inline', P.el); f.n.focus(); f.onsubmit = async e => { e.preventDefault(); const name = f.n.value.replace(/\s+/g, ' ').trim(); P.naming = false; if (!name) return P.redraw(); const known = collections().find(c => fold(c) === fold(name)) || name; if (!S.names.includes(known)) { S.names = [...collections(), known]; savePrefs(); } await patchBook(b.id, x => ({ collections: [...new Set([...(x.collections || []), known])] })); }; }
}
function readingHTML(b, P) { // the book as one long section: stained where it was read
  const read = ranges(b), n = readCount(b), pages = b.pages || 0, now = b.progress?.page, min = b.progress?.minutes;
  const facts = [n && `${num(n)} sayfa okudun`, min >= 1 && `${spell(min)} okudun`, P.tr.length && `${num(P.tr.length)} sayfa çevrildi`, lastRead(b) && `son okuma ${ago(lastRead(b))}`].filter(Boolean);
  if (!facts.length || pages < 2) return `<section><h3 class="t3">Okuma</h3><p class="muted">${lastRead(b) ? `Son okuma ${esc(ago(lastRead(b)))}.` : 'Bu kitabı henüz açmadın. Okudukça geldiğin yerler burada görünür.'}</p></section>`;
  const runs = []; for (const t of P.tr) { const r = runs[runs.length - 1]; r && t === r[1] + 1 ? r[1] = t : runs.push([t, t]); }
  const rect = (r, yy, h, c) => `<rect class="${c}" x="${((r[0] - 1) / pages * 1000).toFixed(2)}" y="${yy}" width="${Math.max(2.4, (r[1] - r[0] + 1) / pages * 1000).toFixed(2)}" height="${h}"/>`;
  const top = Math.min(9, ...(b.outline || []).map(o => o.depth | 0)), ticks = (b.outline || []).filter(o => (o.depth | 0) === top && o.page > 1 && o.page <= pages).slice(0, 80);
  return `<section><h3 class="t3">Okuma</h3><div class="lb-map" role="img" aria-label="${esc(`${num(pages)} sayfalık kitap: ${facts.join(', ')}`)}"><svg viewBox="0 0 1000 40" preserveAspectRatio="none" aria-hidden="true">${ticks.map(o => `<path class="tick" d="M${((o.page - 1) / pages * 1000).toFixed(1)} 0V28"/>`).join('')}${read.map(r => rect(r, 0, 28, 'read')).join('')}${runs.map(r => rect(r, 33, 7, 'tr')).join('')}</svg>${now > 1 ? `<i style="left:${((now - .5) / pages * 100).toFixed(2)}%"></i>` : ''}</div>
<ul class="lb-facts">${n ? `<li><i class="read"></i>${num(n)} sayfa okudun</li>` : ''}${P.tr.length ? `<li><i class="tr"></i>${num(P.tr.length)} sayfa çevrildi</li>` : ''}${min >= 1 ? `<li>Toplam ${esc(spell(min))}</li>` : ''}${lastRead(b) ? `<li>Son okuma ${esc(ago(lastRead(b)))}</li>` : ''}</ul></section>`;
}
function outlineHTML(b, P) {
  const list = (b.outline || []).filter(o => o.title && o.page > 0); if (!list.length) return '';
  const top = Math.min(...list.map(o => o.depth | 0)), here = b.progress?.page > 1 || lastRead(b) ? chapterAt(b, b.progress?.page || 1)?.entry : null, limit = 8;
  const items = []; let parent = null;
  list.forEach((o, i) => { if ((o.depth | 0) === top) { parent = { o, i, kids: [] }; items.push(parent); } else if (parent) parent.kids.push(o); });
  const cut = !P.allOutline && items.length > limit + 2, at = Math.max(0, items.findIndex(x => x.o === here || x.kids.includes(here))), from = cut ? clamp(at - 2, 0, items.length - limit) : 0;
  const row = (o, cls = '') => `<button class="lb-line${o === here ? ' here' : ''}${cls}" data-do="jump" data-v="${o.page | 0}"><span lang="${esc(langOf(b))}">${esc(o.title)}</span>${o === here ? '<small>Buradasın</small>' : ''}<small class="num">${pageName(b, o.page)}</small></button>`;
  return `<section><h3 class="t3">İçindekiler</h3><ul class="lb-outline">${items.slice(from, cut ? from + limit : undefined).map(x => { const open = P.outlineOpen.has(x.i); return `<li><div class="lb-lines">${row(x.o)}${x.kids.length ? `<button class="ib${open ? ' open' : ''}" data-do="kids" data-v="${x.i}" aria-expanded="${open}" aria-label="${esc(x.o.title)}: alt başlıklar">${Icon('down', 18)}</button>` : ''}</div>${open ? `<div class="lb-kids">${x.kids.map(k => row(k)).join('')}</div>` : ''}</li>`; }).join('')}</ul>${cut ? `<button class="btn quiet lb-later" data-do="alloutline">Tümünü göster (${num(items.length)} başlık)</button>` : ''}</section>`;
}
function notesHTML(P) {
  const marks = P.notes.filter(n => n.kind === 'highlight').length, notes = P.notes.length - marks;
  if (!P.notes.length) return '<section><h3 class="t3">Notlar ve vurgular</h3><p class="muted">Bu kitapta henüz notun yok.</p></section>';
  const show = P.allNotes ? P.notes : P.notes.slice(0, 3);
  return `<section><h3 class="t3">Notlar ve vurgular</h3><p class="muted num">${[notes && `${num(notes)} not`, marks && `${num(marks)} vurgu`].filter(Boolean).join(', ')}</p><div class="lb-notes">${show.map(n => `<button class="lb-line" data-do="jump" data-v="${n.page | 0}"><span${n.kind === 'highlight' ? ' class="lb-q"' : ''}>${esc(String(n.kind === 'highlight' ? n.quote || n.text : n.title || n.text || n.quote || '').slice(0, 220))}</span><small class="num">s. ${pageName(book(P.id), n.page | 0)}</small></button>`).join('')}</div>${P.notes.length > 3 && !P.allNotes ? `<button class="btn quiet lb-later" data-do="allnotes">Hepsini göster</button>` : ''}</section>`;
}
function pageClick(e, P) {
  const el = e.target.closest('[data-do]'); if (!el) return;
  const b = book(P.id), v = el.dataset.v, cover = $('.lb-side .cover', P.el);
  const act = {
    close: () => P.close(), read: () => { P.close(); enter(b.id, $('.cover', S.cards.get(b.id) || document.createElement('i')) || cover); }, attach: () => attach(b.id),
    fav: () => patchBook(b.id, { fav: !b.fav }), status: () => patchBook(b.id, { status: v }), edit: () => { P.editing = true; drawPage(P); }, noedit: () => { P.editing = false; drawPage(P); $('[data-do=edit]', P.el).focus(); },
    col: () => patchBook(b.id, x => ({ collections: (x.collections || []).includes(v) ? x.collections.filter(c => c !== v) : [...(x.collections || []), v] })), newcol: () => { P.naming = true; drawPage(P); },
    kids: () => { P.outlineOpen.has(+v) ? P.outlineOpen.delete(+v) : P.outlineOpen.add(+v); drawPage(P); $(`[data-do=kids][data-v="${v}"]`, P.el)?.focus({ preventScroll: true }); }, alloutline: () => { P.allOutline = true; drawPage(P); $('.lb-outline button', P.el)?.focus({ preventScroll: true }); }, allnotes: () => { P.allNotes = true; drawPage(P); $('.lb-notes button', P.el)?.focus({ preventScroll: true }); },
    jump: () => away(b.id) ? toast('Bu sayfaya gitmek için önce kitabın dosyasını seç.') : enterAt(b.id, +v), dropfile: () => dropFile(b.id), remove: () => removeBooks([b.id])
  }[el.dataset.do];
  act?.();
}

/* ---------- searching inside the books on this device ---------- */
let digging = null;
function drawInsideOffer() {
  const q = S.q.trim(), can = q.length > 2 && !!window.Books?.open && all().some(b => S.files.get(b.id));
  if (digging && digging.q !== q) { digging.ctrl.abort(); digging = null; }
  if (digging) return;
  ui.inside.hidden = !can;
  if (can) ui.inside.innerHTML = `<button class="btn" data-dig>${Icon('search')}<span>Kitapların içinde “${esc(q)}” ara</span></button>`;
}
async function dig() {
  const q = S.q.trim(), run = digging = { q, ctrl: new AbortController() }, list = all().filter(b => S.files.get(b.id)); let found = 0;
  ui.inside.innerHTML = `<h2 class="t2">Kitapların içinde “${esc(q)}”</h2><p class="muted num" role="status"></p><div class="lb-hits"></div>`;
  const status = $('[role=status]', ui.inside), out = $('.lb-hits', ui.inside);
  for (const [i, b] of list.entries()) {
    if (digging !== run) return;
    status.innerHTML = `<span class="stain">${i + 1}/${list.length}</span> ${esc(nameOf(b))} aranıyor <button class="btn quiet" data-digstop>Durdur</button>`;
    const one = new AbortController(), stop = () => one.abort(); run.ctrl.signal.addEventListener('abort', stop); let n = 0, box, h;
    const hit = x => {
      if (digging !== run || n >= 5) return; n++; found++;
      if (!box) { box = document.createElement('section'); box.innerHTML = `<h3 class="t3" lang="${esc(langOf(b))}">${esc(nameOf(b))}</h3>`; out.append(box); }
      const line = document.createElement('button'); line.className = 'lb-line'; line.dataset.hit = b.id; line.dataset.page = x.n; line.innerHTML = `<span class="lb-q">${marked(x.snippet, q)}</span><small class="num">s. ${pageName(b, x.n)}</small>`; box.append(line);
      if (n === 5) one.abort();
    };
    try { h = await Books.open(b.id); const hits = await h.search(q, { signal: one.signal, onHit: hit }); if (!n) (hits || []).slice(0, 5).forEach(hit); } catch { /* stopped, or this book cannot be searched */ } finally { h?.close?.(); run.ctrl.signal.removeEventListener('abort', stop); }
  }
  if (digging === run) status.textContent = found ? `${num(list.length)} kitap arandı. Her kitaptan en çok beş yer gösterilir.` : `${num(list.length)} kitabın içinde bulunamadı.`;
}
function marked(text, q) { const s = String(text || ''), i = fold(s).length === s.length ? fold(s).indexOf(fold(q)) : s.toLowerCase().indexOf(q.toLowerCase()); return i < 0 ? esc(s) : esc(s.slice(0, i)) + '<mark>' + esc(s.slice(i, i + q.length)) + '</mark>' + esc(s.slice(i + q.length)); }

/* ---------- start ---------- */
function build(section) {
  S.root = section; section.classList.add('lb-view');
  section.innerHTML = `<div class="wrap lb loading"><header class="lb-top"><h1 class="t1">Kitaplığım</h1><div class="find lb-find">${Icon('search')}<input type="search" placeholder="Kitap, yazar veya konu ara" aria-label="Kitaplıkta ara" autocomplete="off" enterkeyhint="search"><button class="ib lb-clear" aria-label="Aramayı temizle" hidden>${Icon('close')}</button></div><button class="btn main lb-add">${Icon('add')}Kitap ekle</button><input class="lb-input" type="file" accept="${ACCEPT}" hidden></header>
<div class="lb-hero"><div class="slide lb-slide" aria-hidden="true"><div class="label"></div><div class="tissue"></div></div></div>
<div class="lb-anchor"></div><div class="lb-head"><div class="tabs scroll" role="group" aria-label="Raf">${FIXED_TABS.map(([id, n]) => `<button data-tab="${id}" aria-pressed="${id === 'all'}">${n}</button>`).join('')}</div><button class="ib lb-pickbtn" aria-label="Birden çok kitap seç" title="Birden çok kitap seç">${Icon('check')}</button><button class="ib lb-viewbtn"></button><button class="ib lb-sort" aria-haspopup="dialog" aria-expanded="false">${Icon('sort')}</button><button class="ib lb-filter" aria-haspopup="dialog" aria-expanded="false">${Icon('filter')}</button></div>
<div class="lb-info" hidden></div><ul class="lb-shelf" aria-label="Kitaplar">${'<li class="lb-bk" aria-hidden="true"><div class="cover skel"></div><div class="skel lb-skline"></div></li>'.repeat(6)}</ul><div class="lb-none empty" hidden></div><div class="lb-inside" hidden></div><p class="lb-space muted small" hidden></p>
<section class="lb-tray panel" aria-label="Eklenen kitaplar" hidden><header class="lb-trayhead"><b></b><button class="ib" data-do="fold" aria-label="Küçült veya büyüt" aria-expanded="true">${Icon('down')}</button><button class="ib" data-do="trayclose" aria-label="Kapat">${Icon('close')}</button></header><ul></ul></section>
<div class="lb-pickbar" role="toolbar" aria-label="Seçilen kitaplar" hidden></div>
<div class="lb-drop" hidden><div class="slide"><div class="label"><h2>Dosyaları buraya bırak</h2><p class="muted">PDF, EPUB, TXT veya MD. Birden çok dosya bırakabilirsin.</p></div><div class="tissue"></div></div></div>
<p class="lb-live" aria-live="polite"></p></div>`;
  const at = { wrap: '.lb', find: '.lb-find input', clear: '.lb-clear', add: '.lb-add', file: '.lb-input', hero: '.lb-hero', anchor: '.lb-anchor', head: '.lb-head', tabs: '.tabs', pickBtn: '.lb-pickbtn', viewBtn: '.lb-viewbtn', sort: '.lb-sort', filter: '.lb-filter', info: '.lb-info', shelf: '.lb-shelf', none: '.lb-none', inside: '.lb-inside', space: '.lb-space', tray: '.lb-tray', pick: '.lb-pickbar', drop: '.lb-drop', live: '.lb-live' };
  for (const [k, sel] of Object.entries(at)) ui[k] = $(sel, section);
  ui.ghost = document.createElement('li'); ui.ghost.className = 'lb-bk lb-ghost'; ui.ghost.innerHTML = `<button>${Icon('add', 26)}<span>Kitap ekle</span></button>`;
}
function wire() {
  let typing = 0;
  ui.find.oninput = () => { clearTimeout(typing); typing = setTimeout(() => { S.q = ui.find.value.trim(); if (ui.head.getBoundingClientRect().top < 0) scrollTo({ top: 0, behavior: 'instant' }); refresh({ move: true }); }, S.books.size > 200 ? 70 : 20); };
  ui.find.onkeydown = e => { if (e.key === 'Escape' && ui.find.value) { e.preventDefault(); clearSearch(); } if ((e.key === 'ArrowDown' || e.key === 'Enter') && S.list?.length) { e.preventDefault(); focusCard(S.cards.get(S.list[0].id)); } };
  const clearSearch = () => { ui.find.value = S.q = ''; refresh({ move: true }); ui.find.focus(); };
  ui.clear.onclick = clearSearch; ui.add.onclick = addButton; ui.ghost.onclick = addButton;
  ui.tabs.onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.hasAttribute('data-new')) return newCollection(); if (b.dataset.tab !== S.tab) changeList(() => { S.tab = b.dataset.tab; }); const on = $('[aria-pressed=true]', ui.tabs); if (on) ui.tabs.scrollTo({ left: on.offsetLeft - ui.tabs.offsetLeft - 48, behavior: calm() ? 'instant' : 'smooth' }); };
  ui.tabs.onkeydown = e => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return; const list = $$('button', ui.tabs), to = list[list.indexOf(document.activeElement) + d]; if (to) { e.preventDefault(); to.focus(); } };
  ui.sort.onclick = sortPop; ui.filter.onclick = filterPop; ui.viewBtn.onclick = () => setView(S.prefs.view === 'list' ? 'grid' : 'list'); ui.pickBtn.onclick = () => S.picking ? stopPicking() : startPicking();
  const quick = { mylist: () => changeList(() => { S.tab = 'list'; }), nobranch: () => changeList(() => { S.branch = ''; }), noq: clearSearch, all: () => changeList(() => { S.tab = 'all'; S.branch = ''; }), fill: () => startPicking(S.tab.slice(2)), colmenu: el => { const c = S.tab.slice(2); Shell.menu(el, [{ icon: 'edit', label: 'Adını değiştir', run: () => renameCollection(c) }, { icon: 'trash', label: 'Koleksiyonu sil', bad: true, run: () => deleteCollection(c) }]); },
    stop: stopPicking, col: () => addToCollection([...S.picking.ids]), del: () => removeBooks([...S.picking.ids]), fold: () => { const f = ui.tray.classList.toggle('folded'); $('[data-do=fold]', ui.tray).setAttribute('aria-expanded', !f); }, trayclose: closeTray,
    favs: async () => { const ids = [...S.picking.ids]; stopPicking(); await Promise.all(ids.map(id => patchBook(id, { fav: true }))); toast(`${num(ids.length)} kitap favorilere eklendi`); },
    into: async () => { const { ids, target } = S.picking; S.picking = null; S.tab = 'c:' + target; await intoCollection([...ids], target); refresh({ move: true }); } };
  for (const el of [ui.info, ui.none, ui.pick, ui.tray]) el.addEventListener('click', e => { const b = e.target.closest('[data-do]'); if (b) quick[b.dataset.do]?.(b); });
  ui.tray.addEventListener('click', trayClick);
  ui.inside.onclick = e => { const h = e.target.closest('[data-hit]'); if (h) enterAt(h.dataset.hit, +h.dataset.page); if (e.target.closest('[data-dig]')) dig(); if (e.target.closest('[data-digstop]')) { digging?.ctrl.abort(); digging = null; drawInsideOffer(); } };
  let held = 0, heldAt = 0;
  ui.shelf.addEventListener('click', e => {
    const li = e.target.closest('.lb-bk[data-id]'); if (!li) return; const id = li.dataset.id;
    if (e.target.closest('.lb-more')) return cardMenu(id, e.target.closest('.lb-more'));
    if (!e.target.closest('.lb-open')) return;
    if (S.picking) { e.preventDefault(); return Date.now() - heldAt > 500 && pick(id); }
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault(); S.active = id; openCard(id);
  });
  ui.shelf.addEventListener('pointerdown', e => { clearTimeout(held); const li = e.pointerType !== 'mouse' && !S.picking && e.target.closest('.lb-bk[data-id]'); if (li) held = setTimeout(() => { heldAt = Date.now(); startPicking(null, li.dataset.id); }, 520); });
  for (const ev of ['pointerup', 'pointercancel', 'pointermove']) ui.shelf.addEventListener(ev, e => { if (ev !== 'pointermove' || Math.abs(e.movementX) + Math.abs(e.movementY) > 4) clearTimeout(held); }, { passive: true });
  ui.shelf.addEventListener('contextmenu', e => { if (heldAt && Date.now() - heldAt < 800) e.preventDefault(); });
  ui.shelf.addEventListener('focusin', e => { const li = e.target.closest('.lb-bk[data-id]'); if (li && li.dataset.id !== S.active) { const old = S.cards.get(S.active); if (old?.isConnected) rove(old, false); S.active = li.dataset.id; rove(li, true); } });
  ui.shelf.addEventListener('keydown', shelfKeys);
  S.root.addEventListener('keydown', e => { if (e.key === 'Escape' && S.picking && !popped) stopPicking(); if (e.key === '/' && !e.target.closest('input,textarea,select')) { e.preventDefault(); ui.find.focus(); } });
  dropping();
}
async function load() {
  const prefs = await Promise.resolve(Store.get('pref', 'library')).catch(() => null) || {};
  if (SORTS.some(s => s[0] === prefs.sort)) S.prefs.sort = prefs.sort;
  if (prefs.view === 'list') S.prefs.view = 'list';
  S.names = Array.isArray(prefs.collections) ? prefs.collections.map(String) : [];
  S.books = new Map(rows(await Store.all('book')).filter(b => b.id).map(b => [String(b.id), b]));
  if (!all().length && pool().some(b => b.list)) S.tab = 'list';
  for (const id of prefs.removing || []) if (S.books.has(id)) { S.removing.set(id, 0); destroy(id); }
}
async function findFiles() { // which files are here: asked quietly, a few at a time
  const ids = [...S.books.keys()].filter(id => !S.files.has(id));
  for (let i = 0; i < ids.length; i += 40) await Promise.all(ids.slice(i, i + 40).map(async id => { try { S.files.set(id, !!await Books.hasFile(id)); } catch { /* unknown: the reader will say */ } }));
  if (ids.length) refresh({ soft: true });
}
async function init(section) {
  build(section); wire();
  Shell.on?.('kitaplik', {
    show() { if (S.ready) sync(); if (S.y && S.prefs.sort !== 'read') scrollTo({ top: S.y, behavior: 'instant' }); }, // back to the same place on a long shelf
    hide() { S.y = scrollY; popped?.close(false); if (S.picking) stopPicking(); }
  });
  try {
    await Promise.all([Store.ready, window.Books?.ready].map(r => typeof r === 'function' ? r.call(r === Store.ready ? Store : Books) : r));
    await Promise.all([load(), Promise.race([document.fonts?.load('600 20px Gelasio'), wait(400)]).catch(() => {})]);
    S.ready = true;
    const first = visible().slice(0, 18).map(b => coverUrl(b.id)); await Promise.race([Promise.all(first), wait(250)]); // so that titles under real covers do not jump in later
  } catch { S.ready = false; return broken(); }
  ui.wrap.classList.remove('loading'); ui.shelf.replaceChildren(); refresh();
  if (!calm()) { ui.shelf.classList.add('arrive'); setTimeout(() => ui.shelf.classList.remove('arrive'), 1100); }
  Store.on?.(change => {
    if (/problem|synced/.test(change?.kind || '') || (change?.type && !['book', 'note', 'pref'].includes(change.type))) return;
    if (change?.kind === 'page' && S.page?.id !== change.book) return;
    clearTimeout(sync.t); sync.t = setTimeout(sync, 80); });
  window.Catalog?.on(() => { clearTimeout(sync.t); sync.t = setTimeout(sync, 80); });
  await findFiles();
  for (const id of S.books.keys()) { if (!covers.has(id)) { await coverUrl(id); if (titled(id)) S.cards.get(id)?.classList.add('real'); } }
}
async function sync() { // something else changed the account's data
  if (!S.ready) return;
  try { const was = S.books; S.books = new Map(rows(await Store.all('book')).filter(b => b.id).map(b => [String(b.id), b])); for (const id of was.keys()) if (!S.books.has(id)) S.cards.delete(id); refresh({ soft: true }); findFiles(); } catch { /* the shelf stays as it is */ }
}
function broken() {
  ui.wrap.classList.remove('loading'); ui.wrap.classList.add('first'); ui.shelf.replaceChildren(); ui.head.hidden = true;
  ui.hero.innerHTML = '<div class="empty"><h2 class="t2">Kitaplığın açılamadı</h2><p>Kitapların yerinde duruyor. Sayfayı yenileyince çoğunlukla düzelir.</p><button class="btn main">Yeniden dene</button></div>';
  $('button', ui.hero).onclick = () => { const s = S.root; s.replaceChildren(); init(s); };
}
window.Library = { init, open: openPage, add: addFiles, kit: { $, $$, esc, fold, num, bytes, day, ago, calm, phone, clamp, BRANCHES, branchOf, langOf, nameOf, byline, editionText, soft, coverHTML, Painter, tissue, percent, lastRead, whereText, stateText, readingHTML, outlineHTML, ranges, metaFields, metaValues, forgetCover: id => covers.delete(id), collections, addCollection: async (id, name) => { if (!S.names.includes(name)) { S.names = [...collections(), name]; savePrefs(); } await sync(); await intoCollection([id], name); }, pages: all } };
}
