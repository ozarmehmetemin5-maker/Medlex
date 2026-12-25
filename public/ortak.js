/* MEDLEX shared library view (Ortak Kütüphane): shelves for everyone, and the administrator's desk.
   Data comes from Catalog, the reader's own place and lists from Store. Everything drawn here is escaped. */
{
const K = Library.kit, { $, $$, esc, fold, num, bytes, day, calm, phone, branchOf, langOf, nameOf, byline, editionText, soft, coverHTML, Painter, percent, lastRead, whereText } = K;
const O = { root: null, tab: '', q: '', page: null, sig: '' }, ui = {}, DRAFTS = ':taslak';
const rec = id => Store.get('book', id), entry = id => Catalog.get(id) || Catalog.all().find(e => e.id === id);
const started = id => lastRead(rec(id) || {}) > 0;
const attr = e => esc(e.id);
const ready = e => { const t = Store.pageList(e.id, 'tr').length; return !t ? '' : t >= e.pages ? 'Türkçesi hazır' : `${num(t)} sayfası Türkçe`; };
const hidden = e => e.status !== 'live';
const draftsOf = () => Catalog.admin ? Catalog.all().filter(hidden) : [];
const toast = (t, o) => Shell.toast(t, o);

/* ---------- the books shown ---------- */
function found() {
  const words = fold(O.q).split(/\s+/).filter(Boolean);
  return Catalog.books().filter(e => { const hay = fold([e.title, e.author, e.publisher, e.year, e.branch, e.about, ...Catalog.shelvesOf(e)].join(' ')); return words.every(w => hay.includes(w)); });
}
const byAge = (a, b) => (b.pick - a.pick) || b.added - a.added || nameOf(a).localeCompare(nameOf(b), 'tr');
function bookHTML(e) {
  const r = rec(e.id), p = r ? percent(r) : 0, state = e.status === 'uploading' ? (Catalog.job?.id === e.id && Catalog.job.state !== 'done' ? 'Yükleniyor' : 'Yarım kaldı') : hidden(e) ? 'Taslak' : r?.status === 'done' ? 'Bitti' : started(e.id) ? `%${p} okundu` : ready(e) || (e.pages ? `${num(e.pages)} sayfa` : '');
  return `<li class="ot-bk" data-id="${attr(e)}"><button class="ot-open" data-open="${attr(e)}" aria-label="${esc([nameOf(e), e.author, state, r?.list ? 'okuma listende' : ''].filter(Boolean).join(', '))}">${coverHTML(e)}${r?.list ? `<span class="ot-mine" title="Okuma listende">${Icon('bookmark', 18)}</span>` : ''}</button>
<div class="ot-meta" aria-hidden="true"><h3 lang="${esc(langOf(e))}">${esc(soft(nameOf(e)))}</h3><p class="by">${esc(e.author || '')}</p><p class="num">${esc(state)}</p>${p ? `<div class="bar"><i style="width:${p}%"></i></div>` : ''}</div></li>`;
}
function plant(root) { for (const el of $$('[data-cover]', root)) el.book = entry(el.dataset.cover); Painter.watch(root); }

/* ---------- the view ---------- */
function build(section) {
  O.root = section; section.classList.add('ot-view');
  section.innerHTML = `<div class="wrap ot"><header class="lb-top"><div class="ot-head"><h1 class="t1">Ortak Kütüphane</h1></div><div class="find lb-find">${Icon('search')}<input type="search" placeholder="Kitap, yazar veya konu ara" aria-label="Ortak Kütüphane’de ara" autocomplete="off" enterkeyhint="search"></div><div class="ot-admin" hidden><button class="btn main" data-do="add">${Icon('add')}<span>Kitap ekle</span></button><button class="ib" data-do="desk" aria-label="Yönetim" title="Yönetim" aria-haspopup="menu">${Icon('more')}</button></div></header>
<section class="ot-up" aria-label="Kitap yükleme" hidden></section><div class="lb-hero ot-hero"></div><div class="lb-head ot-tabs"><div class="tabs scroll" role="group" aria-label="Kategoriler"></div></div><p class="ot-note" role="status" hidden></p><div class="ot-body"></div></div>`;
  Object.assign(ui, { hero: $('.ot-hero', section), tabs: $('.tabs', section), body: $('.ot-body', section), find: $('input', section), admin: $('.ot-admin', section), note: $('.ot-note', section), head: $('.ot-tabs', section) });
  let t = 0; ui.find.oninput = () => { clearTimeout(t); t = setTimeout(() => { O.q = ui.find.value.trim(); draw(); }, 60); };
  ui.find.onkeydown = e => { if (e.key === 'Escape' && ui.find.value) { e.preventDefault(); ui.find.value = O.q = ''; draw(); } };
  section.addEventListener('click', click);
  section.addEventListener('keydown', e => { if (e.key === '/' && !e.target.closest('input,textarea,select')) { e.preventDefault(); ui.find.focus(); } const li = e.target.closest?.('.ot-open') && e.target.closest('.ot-bk'), to = li && (e.key === 'ArrowRight' ? li.nextElementSibling : e.key === 'ArrowLeft' ? li.previousElementSibling : null); if (to) { e.preventDefault(); $('.ot-open', to)?.focus(); } });
}
function click(e) {
  const b = e.target.closest('[data-open]'); if (b) return open(b.dataset.open, $('.cover', b));
  const tab = e.target.closest('[data-tab]'); if (tab) { const stuck = scrollY > ui.head.offsetTop; O.tab = tab.dataset.tab; draw(); if (stuck) scrollTo({ top: ui.head.offsetTop, behavior: 'instant' }); return; }
  const a = e.target.closest('[data-do]'); if (!a) return; const id = a.dataset.id;
  ({ read: () => read(id, $('.lb-cur .cover', ui.hero)), info: () => open(id, $('.lb-cur .cover', ui.hero)), list: () => toggleList(id), add: () => addBook(), desk: () => desk(a), noq: () => { ui.find.value = O.q = ''; draw(); ui.find.focus(); }, own: () => Shell.go('#kitaplik'), retry: () => location.reload() })[a.dataset.do]?.();
}
function draw() {
  if (!O.root) return;
  const books = Catalog.books(), order = Catalog.shelfOrder(), drafts = draftsOf(), state = Catalog.state();
  const shelves = order.map(name => [name, books.filter(e => Catalog.shelvesOf(e).includes(name)).sort(byAge)]).filter(s => s[1].length);
  if (O.tab === DRAFTS ? !drafts.length : O.tab && !shelves.some(s => s[0] === O.tab)) O.tab = '';
  ui.admin.hidden = !Catalog.admin; hero(books);
  const note = state === 'error' ? 'Ortak Kütüphane’ye ulaşılamadı. Son bilinen raflar gösteriliyor.' : state === 'slow' && !books.length ? 'Raflar bekleniyor.' : ''; ui.note.hidden = !note; ui.note.textContent = note;
  ui.head.hidden = !!O.q || (shelves.length < 2 && !drafts.length);
  const tabs = [['', 'Tüm raflar'], ...shelves.map(s => [s[0], s[0]]), ...(drafts.length ? [[DRAFTS, `Taslaklar (${num(drafts.length)})`]] : [])].map(([v, n]) => `<button data-tab="${esc(v)}" aria-pressed="${v === O.tab}">${esc(n)}</button>`).join('');
  if (ui.tabs.was !== tabs) { const y = ui.tabs.scrollLeft, f = ui.tabs.contains(document.activeElement); ui.tabs.was = tabs; ui.tabs.innerHTML = tabs; ui.tabs.scrollLeft = y; if (f) $('[aria-pressed=true]', ui.tabs)?.focus({ preventScroll: true }); }
  const grid = (title, list, sub = '') => `<section class="ot-shelf"><header><h2 class="t2">${esc(title)}</h2><p class="muted num">${sub || num(list.length) + ' kitap'}</p></header><ul class="ot-grid">${list.map(bookHTML).join('')}</ul></section>`;
  let html;
  if (O.q) { const list = found(); html = list.length ? grid(`“${O.q}”`, list) : `<div class="empty"><h2 class="t2">“${esc(O.q)}” için ortak kitap bulunamadı</h2><p>Kitap adı, yazar, kategori ve açıklamalarda arandı.</p><button class="btn" data-do="noq">Aramayı temizle</button></div>`; }
  else if (O.tab === DRAFTS) html = grid('Taslaklar', drafts, 'Yalnız yöneticiler görür');
  else if (O.tab) html = grid(O.tab, shelves.find(s => s[0] === O.tab)[1]);
  else if (shelves.length) html = shelves.map(([name, list]) => `<section class="ot-shelf"><header><h2 class="t2">${esc(name)}</h2><p class="muted num">${num(list.length)} kitap</p>${list.length > 3 && shelves.length > 1 ? `<button class="btn quiet" data-tab="${esc(name)}">Tümünü gör</button>` : ''}</header><div class="ot-rail"><ul class="ot-row scroll" aria-label="${esc(name)}">${list.map(bookHTML).join('')}</ul></div></section>`).join('');
  else if (state === 'loading' || state === 'slow') html = `<section class="ot-shelf" aria-hidden="true"><ul class="ot-grid">${'<li class="ot-bk"><div class="cover skel"></div></li>'.repeat(4)}</ul></section>`;
  else html = `<div class="empty"><h2 class="t2">Ortak rafta şu anda kitap yok</h2><p>${Catalog.admin ? 'Eklediğin kitaplar bütün kullanıcıların raflarında görünür.' : 'Yönetici kitap ekleyince burada görünecek. Kendi kitaplarını Kitaplığım’a ekleyebilirsin.'}</p>${Catalog.admin ? `<button class="btn main" data-do="add">${Icon('add')}Kitap ekle</button>` : '<button class="btn" data-do="own">Kitaplığım’a git</button>'}</div>`;
  if (O.sig !== html) { // keep the place in each row, and the focus
    const at = new Map($$('.ot-row', ui.body).map(r => [r.ariaLabel, r.scrollLeft])), f = ui.body.contains(document.activeElement) && document.activeElement.dataset.open;
    O.sig = html; ui.body.innerHTML = html; plant(ui.body); for (const r of $$('.ot-row', ui.body)) r.scrollLeft = at.get(r.ariaLabel) || 0; if (f) $(`[data-open="${CSS.escape(f)}"]`, ui.body)?.focus({ preventScroll: true });
  }
}
function hero(books) {
  const now = books.filter(e => started(e.id) && rec(e.id)?.status !== 'done').sort((a, b) => lastRead(rec(b.id)) - lastRead(rec(a.id)))[0], e = now || [...books].sort(byAge)[0];
  ui.hero.hidden = !e || !!O.q || !!O.tab; if (ui.hero.hidden) return;
  const r = rec(e.id), p = r ? percent(r) : 0, branch = branchOf(e), about = !now && e.about, sig = JSON.stringify([e.id, e.title, e.cover, byline(e), about, p, r?.list, r?.progress?.page, !!now, ready(e)]); if (ui.hero.sig === sig) return;
  const fresh = ui.hero.of !== e.id + e.cover + branch; ui.hero.sig = sig; ui.hero.of = e.id + e.cover + branch;
  const label = `<p class="muted lb-where">${now ? `Kaldığın yer: ${esc(whereText(r))}` : e.pick ? 'Öne çıkan kitap' : 'Rafta'}</p><h2 lang="${esc(langOf(e))}">${esc(soft(nameOf(e)))}</h2>${byline(e) ? `<p class="muted">${esc([byline(e), !now && ready(e)].filter(Boolean).join('. '))}</p>` : ''}${about ? `<p class="ot-about">${esc(about)}</p>` : ''}${p ? `<div class="lb-prow num" role="img" aria-label="Yüzde ${p} okundu"><div class="bar"><i style="width:${p}%"></i></div>%${p}</div>` : ''}<div class="lb-acts"><button class="btn" data-do="read" data-id="${attr(e)}">${now ? 'Okumaya devam et' : 'Okumaya başla'}</button><button class="btn quiet" data-do="list" data-id="${attr(e)}" aria-pressed="${!!r?.list}">${Icon(r?.list ? 'check' : 'bookmark', 20)}${r?.list ? 'Okuma listende' : 'Okuma listeme ekle'}</button></div>`;
  if (!fresh) return void ($('.label', ui.hero).innerHTML = label);
  ui.hero.innerHTML = `<section class="slide lb-slide" aria-label="${now ? 'Okumaya devam et' : 'Öne çıkan kitap'}"><div class="label">${label}</div><div class="tissue"><span class="lens"></span><span class="cap">Çizim: ${esc(Tissue.name(branch))}</span></div><button class="lb-cur" data-do="info" data-id="${attr(e)}" aria-label="${esc(nameOf(e))}: kitap bilgileri">${coverHTML(e, { small: phone() })}</button></section>`;
  K.tissue($('.tissue', ui.hero), branch, 'o' + e.id); plant(ui.hero);
}
function read(id, cover) {
  O.page?.close(); if (cover?.isConnected && document.startViewTransition && !calm()) { cover.style.viewTransitionName = 'book-cover'; setTimeout(() => { cover.style.viewTransitionName = ''; }, 1200); }
  Shell.go('#kitap-' + id);
}
function toggleList(id) {
  const on = !rec(id)?.list; Catalog.keep(id, { list: on });
  toast(on ? 'Okuma listene eklendi' : 'Okuma listenden çıkarıldı', on ? { label: 'Listemi aç', action: () => { Shell.go('#kitaplik'); $('[data-tab=list]', document.getElementById('v-kitaplik'))?.click(); } } : undefined);
}

/* ---------- one book ---------- */
function open(id, from) {
  const e0 = entry(id); if (!e0) return toast('Bu kitap artık Ortak Kütüphane’de değil.'); if (O.page) return;
  const P = { id, outlineOpen: new Set(), tr: [], allOutline: false }, rect = from?.isConnected && from.getBoundingClientRect();
  const d = Shell.dialog('<article class="lb-page ot-page"></article>', { label: nameOf(e0), onOpen(el) { P.el = $('.lb-page', el); const box = P.el.closest('dialog'); box.classList.add('lb-pagebox'); box.addEventListener('close', () => { if (O.page === P) O.page = null; }, { once: true }); P.el.addEventListener('click', ev => pageClick(ev, P)); drawPage(P); $('.lb-label .btn', P.el)?.focus({ preventScroll: true }); } });
  P.close = () => { O.page = null; d.close(); }; O.page = P;
  if (rect?.width && !calm()) { const c = $('.lb-side .cover', P.el), to = c.getBoundingClientRect(); c.animate([{ transform: `translate(${rect.left - to.left}px,${rect.top - to.top}px) scale(${rect.width / to.width})`, transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], { duration: 300, easing: 'cubic-bezier(.2,.75,.2,1)' }); }
}
function licenceHTML(e) {
  const l = Catalog.licenceOf(e), c = e.licence; if (!l) return '<p class="muted">Telif bilgisi henüz girilmedi.</p>';
  const link = (u, t) => u ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(t)}</a>` : esc(t);
  return `<dl class="ot-lic"><dt>Lisans</dt><dd>${link(l.url, l.name)}</dd>${c.holder ? `<dt>Hak sahibi</dt><dd>${esc(c.holder)}</dd>` : ''}${c.source ? `<dt>Kaynak</dt><dd>${link(c.source, new URL(c.source).hostname.replace(/^www\./, ''))}</dd>` : ''}</dl><p class="muted">${l.note ? esc(l.note) : Catalog.mayShare(e) ? `${l.nc ? 'Ticari olmayan kullanım için paylaşılıyor. ' : ''}Metin değiştirilmeden sunulur; Türkçe çeviriler MEDLEX’te yapay zekâyla hazırlanır ve özgün metnin yerine geçmez.` : 'Kitap olduğu gibi sunulur. Yaptırdığın çeviriler yalnız sende görünür, başkalarıyla paylaşılmaz.'}</p>`;
}
function drawPage(P) {
  const e = entry(P.id); if (!e) { P.close?.(); return; }
  const r = rec(e.id), b = { ...e, ...(r || {}), ...Object.fromEntries(['title', 'author', 'outline', 'labels', 'pages', 'branch'].map(k => [k, e[k]])) }, p = r ? percent(r) : 0, go = started(e.id), branch = branchOf(e);
  P.tr = Store.pageList(e.id, 'tr'); const top = $('.lb-main', P.el)?.scrollTop, y = P.el.scrollTop, side = JSON.stringify([e.title, e.author, e.cover, branch]), f = P.el.contains(document.activeElement) && document.activeElement.dataset.do;
  if (P.side !== side) {
    P.side = side; P.el.innerHTML = `<div class="lb-side"><div class="tissue"></div><div class="lb-big">${coverHTML(e)}</div><div class="lb-label"></div></div><div class="lb-main"></div><button class="ib lb-x" data-do="close" aria-label="Kapat">${Icon('close')}</button>`;
    const t = $('.tissue', P.el); Tissue.url(branch, 'p' + e.id, 420, 320, 1.6).then(u => { t.style.backgroundImage = `url("${u}")`; t.classList.add('in'); }, () => { }); $('.cover', P.el).book = e; Painter.paint($('.cover', P.el)).catch(() => { });
  }
  $('.lb-label', P.el).innerHTML = `${go ? `<p class="muted">Kaldığın yer: ${esc(whereText(r))}</p>` : ''}${p ? `<div class="lb-prow num" role="img" aria-label="Yüzde ${p} okundu"><div class="bar"><i style="width:${p}%"></i></div>%${p}</div>` : ''}<button class="btn" data-do="read">${go ? 'Okumaya devam et' : hidden(e) ? 'Kitabı önizle' : 'Okumaya başla'}</button>`;
  const mine = Catalog.admin ? Catalog.ownPages(e.id).filter(n => !e.tr.includes(n)).length : 0, facts = [editionText(e), e.year, e.publisher, e.pages && `${num(e.pages)} sayfa`].filter(Boolean).join(', '), cols = r?.collections || [], notes = Store.all('note').filter(n => n.book === e.id).length;
  $('.lb-main', P.el).innerHTML = `<header><p class="muted">${esc(Catalog.shelvesOf(e).join(', '))}${hidden(e) ? ' <b class="ot-draft">Yayında değil</b>' : ''}</p><h2 class="t2" lang="${esc(langOf(e))}">${esc(soft(nameOf(e)))}</h2>${e.author ? `<p class="lb-author">${esc(e.author)}</p>` : ''}${facts ? `<p class="muted num">${esc(facts)}</p>` : ''}
<div class="ot-acts"><button class="btn${r?.list ? ' on' : ''}" data-do="list" aria-pressed="${!!r?.list}">${Icon(r?.list ? 'check' : 'bookmark', 20)}${r?.list ? 'Okuma listende' : 'Okuma listeme ekle'}</button><button class="btn quiet" data-do="col" aria-haspopup="menu">${Icon('folder', 20)}Koleksiyona ekle</button></div></header>
${e.about ? `<section><p class="ot-text">${esc(e.about)}</p></section>` : ''}
<section><h3 class="t3">Türkçe çeviri</h3><p class="muted">${P.tr.length >= e.pages && e.pages ? 'Kitabın bütün sayfalarının Türkçesi hazır.' : P.tr.length ? `${num(P.tr.length)} sayfanın Türkçesi hazır. Diğerlerini okurken tek dokunuşla çevirtebilirsin.` : 'Sayfaları okurken tek dokunuşla çevirtebilir, terimlerin açıklamasını görebilirsin.'}</p></section>
${go ? K.readingHTML(b, P) : ''}${K.outlineHTML(b, P)}
${notes || cols.length ? `<section><h3 class="t3">Sende</h3><p class="muted">${esc([notes && `${num(notes)} not ve vurgun var`, cols.length && `Koleksiyonların: ${cols.join(', ')}`].filter(Boolean).join('. '))}</p></section>` : ''}
<section><h3 class="t3">Telif ve lisans</h3>${licenceHTML(e)}</section>
${Catalog.admin ? `<section class="ot-desk"><h3 class="t3">Yönetim</h3><p class="muted">${e.status === 'uploading' ? 'Kitabın dosyası henüz tamamlanmadı. Yüklenen bölümler duruyor.' : hidden(e) ? 'Bu kitabı şu anda yalnız yöneticiler görüyor.' : 'Bu kitap bütün kullanıcıların rafında.'}${e.size ? ` Ortak depoda ${bytes(e.size)} yer tutuyor.` : ''}</p><div class="lb-acts"><button class="btn" data-do="edit">${Icon('edit', 20)}Düzenle</button>${e.status === 'uploading' ? (Catalog.job?.id === e.id && ['run', 'check'].includes(Catalog.job.state) ? '<button class="btn main" data-do="watch">Yüklemeyi izle</button>' : '<button class="btn main" data-do="resume">Dosyayı seç ve kaldığı yerden sürdür</button><input type="file" class="ot-again" accept=".pdf,application/pdf" hidden>') : hidden(e) ? '<button class="btn main" data-do="live">Yayına al</button>' : '<button class="btn" data-do="off">Yayından kaldır</button>'}${mine && !e.shipped ? `<button class="btn" data-do="share">Çevirdiğim ${num(mine)} sayfayı herkese aç</button>` : ''}${e.tr.length && !e.shipped ? '<button class="btn quiet" data-do="unshare">Ortak çevirileri geri al</button>' : ''}${e.shipped ? '' : '<button class="btn bad" data-do="kill">Kalıcı olarak sil</button>'}</div><p class="ot-say" role="status"></p></section>` : ''}`;
  if (top) $('.lb-main', P.el).scrollTop = top; if (y) P.el.scrollTop = y; if (f) $(`[data-do=${f}]`, P.el)?.focus({ preventScroll: true });
}
function pageClick(ev, P) {
  const el = ev.target.closest('[data-do]'); if (!el) return; const e = entry(P.id), v = el.dataset.v, status = t => { const s = $('.ot-say', P.el); if (s) s.textContent = t; };
  const run = async (busy, fn, ok) => { el.disabled = true; status(busy); try { const x = await fn(); if (ok) toast(typeof ok === 'function' ? ok(x) : ok); if (O.page === P) drawPage(P); } catch (x) { el.disabled = false; status(Catalog.errorText(x)); $('.ot-say', P.el)?.classList.add('msg'); } };
  ({
    close: () => P.close(), read: () => read(e.id, $('.lb-side .cover', P.el)), list: () => { Catalog.keep(e.id, { list: !rec(e.id)?.list }); drawPage(P); }, col: () => collect(e.id, el, P),
    jump: () => { Catalog.keep(e.id, b => ({ progress: { ...b.progress, page: +v, y: 0 } })); read(e.id); }, kids: () => { P.outlineOpen.has(+v) ? P.outlineOpen.delete(+v) : P.outlineOpen.add(+v); drawPage(P); $(`[data-do=kids][data-v="${v}"]`, P.el)?.focus({ preventScroll: true }); }, alloutline: () => { P.allOutline = true; drawPage(P); },
    resume: () => { const i = $('.ot-again', P.el); i.onchange = async () => { const f = i.files[0]; i.value = ''; if (!f) return; status('Dosya denetleniyor'); try { await Catalog.resume(e.id, f); P.close(); toast('Yükleme kaldığı yerden sürüyor'); } catch (x) { status(Catalog.errorText(x)); } }; i.click(); }, watch: () => P.close(),
    edit: () => { P.close(); form({ entry: e }); }, live: () => run('Yayına alınıyor', () => Catalog.setStatus(e.id, 'live'), 'Kitap yayında, bütün kullanıcılar görebilir'),
    off: async () => { if (await Shell.confirm({ title: 'Kitap yayından kaldırılsın mı?', text: `“${nameOf(e)}” kullanıcıların raflarından ve listelerinden erişilemez olur. Kayıt, kapak, dosya ve ortak çeviriler taslaklarda durur; kullanıcıların notları silinmez.`, yes: 'Yayından kaldır' })) run('Yayından kaldırılıyor', () => Catalog.setStatus(e.id, 'draft'), 'Kitap yayından kaldırıldı, taslaklarda duruyor'); },
    share: async () => { if (!Catalog.mayShare(e)) return status('Bu kitabın lisansı çevirisinin paylaşılmasına izin vermiyor. Okurlar kendi çevirilerini yaptırabilir.'); if (await Shell.confirm({ title: 'Çevirilerin herkese açılsın mı?', text: 'Bu kitapta çevirdiğin ve düzenlediğin sayfalar bütün kullanıcılara hazır gelir, yeniden çevrilmeleri gerekmez. Açmadan önce kontrol ettiğinden emin ol.', yes: 'Herkese aç' })) run('Çeviriler ekleniyor', () => Catalog.share(e.id, (k, n) => status(`${num(k)}/${num(n)} sayfa eklendi`)), n => `${num(n)} sayfanın Türkçesi herkese açıldı`); },
    unshare: async () => { if (await Shell.confirm({ title: 'Ortak çeviriler geri alınsın mı?', text: 'Hazır çeviriler kullanıcılardan kalkar. Kullanıcıların kendi yaptırdığı çeviriler ve seninkiler durur.', yes: 'Geri al', bad: true })) run('Geri alınıyor', () => Catalog.unshare(e.id), 'Ortak çeviriler geri alındı'); },
    kill: async () => { if (await Shell.confirm({ title: 'Kitap kalıcı olarak silinsin mi?', text: `“${nameOf(e)}” herkes için silinir: dosyası, kapağı, kaydı ve ortak çevirileri. Bu işlem geri alınamaz. Geçici olarak gizlemek için “Yayından kaldır”ı kullan.`, yes: 'Kalıcı olarak sil', bad: true })) run('Siliniyor', async () => { await Catalog.destroy(e.id, (k, n) => status(`Siliniyor, ${num(k)}/${num(n)} bölüm`)); P.close(); }, 'Kitap kalıcı olarak silindi'); }
  })[el.dataset.do]?.();
}
function collect(id, anchor, P) { // the reader's own collections, shared with Kitaplığım
  const names = K.collections(), had = rec(id)?.collections || [];
  Shell.menu(anchor, [...names.map(n => ({ icon: 'folder', label: n, on: had.includes(n), run: async () => { Catalog.keep(id, b => ({ collections: had.includes(n) ? (b.collections || []).filter(c => c !== n) : [...new Set([...(b.collections || []), n])] })); drawPage(P); } })), { icon: 'add', label: 'Yeni koleksiyon', run: () => nameDialog('Yeni koleksiyon', '', 'Oluştur', async n => { Catalog.keep(id, {}); await K.addCollection(id, n); if (O.page === P) drawPage(P); }) }]);
}
function nameDialog(title, value, yes, done) {
  const d = Shell.dialog(`<form class="lb-name"><h2 class="t2">${esc(title)}</h2><label class="f">Ad<input name="n" maxlength="60" autocomplete="off" value="${esc(value)}"></label><p class="lb-err" role="alert"></p><div class="lb-acts"><button class="btn main">${esc(yes)}</button><button type="button" class="btn quiet" data-close>Vazgeç</button></div></form>`, { label: title, onOpen(el) { const f = $('form', el); setTimeout(() => { f.n.focus(); f.n.select(); }, 30); f.onsubmit = async e => { e.preventDefault(); const n = f.n.value.replace(/\s+/g, ' ').trim(); if (!n) return void ($('.lb-err', f).textContent = 'Bir ad yaz.'); try { $('.btn.main', f).disabled = true; await done(n); d.close(); } catch (x) { $('.btn.main', f).disabled = false; $('.lb-err', f).textContent = Catalog.errorText(x); } }; } });
}

/* ---------- the administrator's desk ---------- */
function desk(anchor) { Shell.menu(anchor, [{ icon: 'add', label: 'Kitap ekle', run: addBook }, { icon: 'shared', label: 'Rafları düzenle', run: shelvesDialog }, { icon: 'device', label: 'Ortak depo', run: storageDialog }]); }
async function storageDialog() {
  const d = Shell.dialog('<div class="ot-store"><h2 class="t2">Ortak depo</h2><p class="muted" role="status">Ölçülüyor.</p></div>', { label: 'Ortak depo' }), box = $('.ot-store', d.el), u = await Catalog.storage(), books = Catalog.all().filter(e => !e.shipped);
  const files = books.reduce((n, e) => n + e.size, 0); box.innerHTML = `<h2 class="t2">Ortak depo</h2>${u ? `<p class="num"><b>${u.bytes ? bytes(u.bytes) : '0 KB'}</b> / ${bytes(u.maxBytes)} dolu</p><div class="bar"><i style="width:${Math.min(100, Math.max(u.bytes ? 1 : 0, u.bytes / u.maxBytes * 100)).toFixed(1)}%"></i></div>` : `<p class="muted">Kullanım bilgisi alınamadı. Kitap dosyalarının toplamı ${files ? bytes(files) : '0 KB'}.</p>`}<p class="muted">Her kitap burada bir kez durur, kullanıcı sayısı arttıkça kopyalanmaz. ${u ? `Şu anda en çok ${Catalog.mb(Math.max(0, u.maxBytes - u.bytes) * .998)} büyüklüğünde bir PDF sığar.` : ''} Büyük PDF’ler küçük bölümler hâlinde yüklenir, kesilirse kaldığı yerden sürer.</p><p class="ot-say" role="status"></p><div class="lb-acts"><button class="btn" data-close>Kapat</button><button class="btn quiet" data-stray>Sahipsiz bölümleri ara</button></div>`;
  $('[data-stray]', box).onclick = async ev => { const b = ev.target, say = $('.ot-say', box); b.disabled = true; say.textContent = 'Aranıyor'; try { const l = await Catalog.strays(); if (!l.length) say.textContent = 'Sahipsiz bölüm yok.'; else { const n = Catalog.mb(l.reduce((x, a) => x + a.sizeBytes, 0)); if (await Shell.confirm({ title: 'Sahipsiz bölümler silinsin mi?', text: `Hiçbir kitaba bağlı olmayan ${num(l.length)} dosya bölümü ${n} yer tutuyor. Yarım kalmış yüklemelere dokunulmaz.`, yes: 'Sil', bad: true })) { say.textContent = 'Siliniyor'; await Catalog.sweep(l); say.textContent = `${n} yer açıldı.`; } else say.textContent = ''; } } catch (x) { say.textContent = Catalog.errorText(x); } b.disabled = false; };
}
function shelvesDialog() {
  const names = Catalog.shelfOrder(), all = Catalog.all(); let list = [...names];
  const row = (n, i) => `<li><span>${esc(n)}</span><small class="num muted">${num(all.filter(e => Catalog.shelvesOf(e).includes(n)).length)}</small><button class="ib" data-m="up" data-i="${i}" aria-label="${esc(n)}: yukarı taşı"${i ? '' : ' disabled'}>${Icon('up')}</button><button class="ib" data-m="down" data-i="${i}" aria-label="${esc(n)}: aşağı taşı"${i < list.length - 1 ? '' : ' disabled'}>${Icon('down')}</button><button class="ib" data-m="name" data-i="${i}" aria-label="${esc(n)}: adını değiştir">${Icon('edit')}</button></li>`;
  const d = Shell.dialog('<div class="ot-shelves"><h2 class="t2">Rafları düzenle</h2><p class="muted">Raflar bütün kullanıcılarda bu sırayla görünür. Bir kitabın hangi raflarda durduğunu kitabın düzenleme ekranından seçersin.</p><ul></ul><p class="lb-err" role="alert"></p><div class="lb-acts"><button class="btn main" data-m="save">Sırayı kaydet</button><button class="btn quiet" data-close>Vazgeç</button></div></div>', { label: 'Rafları düzenle' }), box = $('.ot-shelves', d.el), paint = () => { $('ul', box).innerHTML = list.map(row).join('') || '<li>Henüz raf yok.</li>'; }; paint();
  box.onclick = async ev => { const b = ev.target.closest('[data-m]'); if (!b) return; const i = +b.dataset.i, m = b.dataset.m; if (m === 'up' || m === 'down') { const j = i + (m === 'up' ? -1 : 1);[list[i], list[j]] = [list[j], list[i]]; paint(); ($(`[data-m=${m}][data-i="${j}"]:not(:disabled)`, box) || $(`[data-i="${j}"]:not(:disabled)`, box))?.focus(); }
    if (m === 'name') { d.close(); nameDialog('Rafın adını değiştir', list[i], 'Kaydet', async n => { const real = all.some(e => e.shelves.includes(list[i])); if (real) await Catalog.renameShelf(list[i], n); else { for (const e of all) if (Catalog.shelvesOf(e).includes(list[i])) await Catalog.update(e.id, { shelves: [n] }); await Catalog.saveShelves(list.map(s => s === list[i] ? n : s)); } toast('Rafın adı değişti'); }); }
    if (m === 'save') { b.disabled = true; try { await Catalog.saveShelves(list); d.close(); toast('Raf sırası kaydedildi'); } catch (x) { b.disabled = false; $('.lb-err', box).textContent = Catalog.errorText(x); } } };
}

async function addBook() { // a file from the device, or one of the administrator's own books
  const own = []; for (const b of K.pages()) if (b.kind !== 'epub' && !Catalog.all().some(e => e.id === b.id) && await Books.hasFile(b.id)) own.push(b);
  const ctrl = new AbortController(), d = Shell.dialog(`<div class="ot-add"><h2 class="t2">Ortak Kütüphane’ye kitap ekle</h2><p class="muted">Kitap bir kez yüklenir, bütün kullanıcılar aynı kopyayı okur. Yalnız herkese açma hakkın olan kitapları ekle: kendi eserlerin, açık lisanslı kitaplar ya da hak sahibinden yazılı izin aldıkların.</p><label class="ot-pick">${Icon('upload', 26)}<b>PDF veya metin dosyası seç</b><small class="ot-free">Büyük kitaplar bölümler hâlinde yüklenir</small><input type="file" class="vh" accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"></label>${own.length ? `<h3 class="t3">Kitaplığından seç</h3><div class="lb-choices">${own.slice(0, 60).map(b => `<button data-own="${esc(b.id)}">${Icon('library')}<span>${esc(nameOf(b))}</span><small>${esc(b.author || '')}</small></button>`).join('')}</div>` : ''}<p class="lb-err" role="alert"></p></div>`, { label: 'Ortak Kütüphane’ye kitap ekle' });
  d.el.addEventListener('close', () => ctrl.abort()); const box = $('.ot-add', d.el);
  const take = async (file, own) => {
    const err = $('.lb-err', box), pick = $('.ot-pick', box); err.textContent = ''; if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf' && file.size > Catalog.MAX) return void (err.textContent = Catalog.errorText({ code: 'too_large' })); if (/\.epub$/i.test(file.name)) return void (err.textContent = 'EPUB dosyaları ortak depoya konamıyor. Kitabın PDF sürümünü ekle.');
    const was = pick.innerHTML; pick.classList.add('busy'); pick.innerHTML = `<b role="status">Kitap okunuyor</b><div class="bar"><i></i></div>`;
    try { const id0 = await Books.idOf(file), half = Catalog.all().find(e => e.id === id0 && e.status === 'uploading'); if (half) { await Catalog.resume(id0, file); d.close(); return toast('Bu kitap yarım kalmıştı, kaldığı yerden sürüyor'); } await Catalog.room(file.size);
      const { book, cover } = await Books.inspect(file, { signal: ctrl.signal, onProgress: ({ ratio }) => { const i = $('.bar i', pick); if (i) i.style.width = Math.round(ratio * 100) + '%'; } }); if (Catalog.all().some(e => e.id === book.id)) throw { dup: true }; const risk = book.kind === 'pdf' ? await Books.audit(file).catch(() => null) : null; d.close(); form({ risk, file, book: { ...book, ...(own ? Object.fromEntries(['title', 'author', 'year', 'edition', 'publisher', 'branch'].filter(k => own[k]).map(k => [k, own[k]])) : {}) }, cover }); }
    catch (x) { if (ctrl.signal.aborted) return; pick.classList.remove('busy'); pick.innerHTML = was; $('input', pick).onchange = change; err.textContent = ['room', 'busy', 'other'].includes(x?.code) ? x.message : x?.dup ? 'Bu kitap zaten Ortak Kütüphane’de.' : Books.errorText(x) || 'Bu dosya açılamadı. Bozuk olabilir; başka bir kopyayla dene.'; }
  };
  const change = ev => { const f = ev.target.files[0]; if (f) take(f); }; $('input', box).onchange = change;
  box.addEventListener('click', async ev => { const b = ev.target.closest('[data-own]'); if (!b) return; const r = rec(b.dataset.own), blob = await Books.fileOf(r.id); if (blob) take(new File([blob], r.fileName || (r.kind === 'text' ? 'kitap.txt' : 'kitap.pdf'), { type: blob.type }), r); });
}
async function shrink(file) { // any picture becomes a cover of ordinary size
  const b = await createImageBitmap(file), k = Math.min(1, 640 / b.width, 960 / b.height), c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(b.width * k)), height: Math.max(1, Math.round(b.height * k)) }); c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); b.close?.();
  return new Promise((ok, no) => c.toBlob(x => x ? ok(x) : no(new Error('image')), 'image/jpeg', .86));
}
function form({ entry: e, file, book, cover, risk }) { // the same sheet adds and edits
  const b = e || { ...book, about: '', shelves: [], pick: false, licence: {} }, c = b.licence || {}, names = [...new Set([...Catalog.shelfOrder(), branchOf(b)])], chosen = new Set(e ? e.shelves : []), live = e && !hidden(e); let art = null, busy = false, sent = false;
  const shot = cover ? URL.createObjectURL(cover) : e ? Catalog.coverUrl(e.id) : null, ctrl = new AbortController();
  const d = Shell.dialog(`<form class="ot-form" data-guard><h2 class="t2">${e ? 'Ortak kitabı düzenle' : 'Kitabın bilgileri'}</h2><div class="ot-cols"><div class="ot-art"><div class="cover">${shot ? `<img alt="Kapak" src="${esc(shot)}">` : `<div class="art"></div>`}</div><label class="btn quiet">${Icon('image', 20)}Kapağı değiştir<input type="file" class="vh" accept="image/*" name="art"></label></div><div class="ot-fields">${K.metaFields(b, false)}<label class="f">Yayınevi<input name="publisher" value="${esc(b.publisher)}" maxlength="120" autocomplete="off"></label></div></div>
<label class="f">Açıklama<textarea name="about" rows="4" maxlength="1200" placeholder="Kitap ne anlatıyor, kimin işine yarar?">${esc(b.about)}</textarea></label>
<fieldset><legend>Raflar</legend><div class="lb-chips ot-chips"></div><div class="ot-new"><input name="shelf" maxlength="60" autocomplete="off" aria-label="Yeni raf adı" placeholder="Yeni raf adı"><button type="button" class="btn" data-shelf>Ekle</button></div><p class="muted small">Seçmezsen kitap, alanının adını taşıyan rafta durur.</p></fieldset>
<label class="ot-check"><input type="checkbox" name="pick"${b.pick ? ' checked' : ''}><span>Öne çıkan kitap olarak göster</span></label>
${e?.shipped ? '' : `<fieldset class="ot-rights"><legend>Telif ve lisans</legend><label class="f">Bu kitabı hangi hakla paylaşıyorsun?<select name="kind"><option value="">Seç</option>${Object.entries(Catalog.LICENCES).map(([k, l]) => `<option value="${k}"${c.kind === k ? ' selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label><p class="ot-hint muted"></p><label class="f">Hak sahibi<input name="holder" value="${esc(c.holder)}" maxlength="200" autocomplete="off" placeholder="Yazar veya yayınevi"></label><label class="f" data-for="source">Kitabın yayımlandığı adres<input name="source" type="url" value="${esc(c.source)}" maxlength="500" autocomplete="off" placeholder="https://"></label><label class="f" data-for="note">İznin ayrıntısı<textarea name="note" rows="2" maxlength="600" placeholder="Kimden, ne zaman, hangi kapsamda">${esc(c.note)}</textarea></label><label class="ot-check" data-for="note"><input type="checkbox" name="translate"${c.translate ? ' checked' : ''}><span>İzin, Türkçe çevirinin paylaşılmasını da kapsıyor</span></label><label class="ot-check"><input type="checkbox" name="confirmed"${c.confirmed ? ' checked' : ''}><span>Bu kitabı MEDLEX kullanıcılarına açma hakkım olduğunu onaylıyorum</span></label></fieldset>`}
${risk?.scripts || risk?.files || risk?.action ? `<p class="ot-risk">${Icon('warn', 20)}<span>Bu PDF ${[risk.scripts && 'betik', risk.files && 'ekli dosya', risk.action && 'açılınca çalışan bir işlem'].filter(Boolean).join(', ')} içeriyor. MEDLEX bunları çalıştırmaz ve okurlara vermez; yine de dosyanın kaynağından emin ol.</span></p>` : ''}
<p class="lb-err" role="alert"></p><div class="ot-send" hidden><p role="status"></p><div class="bar run"><i></i></div></div><div class="lb-acts ot-foot">${e ? '<button class="btn main" value="save">Kaydet</button>' : '<button class="btn main" value="live">Yayına al</button><button class="btn" value="draft">Taslak olarak kaydet</button>'}<button type="button" class="btn quiet" data-stop>Vazgeç</button></div></form>`, { label: e ? 'Ortak kitabı düzenle' : 'Kitabın bilgileri', wide: true });
  const f = $('form', d.el), err = $('.lb-err', f), chips = $('.ot-chips', f), send = $('.ot-send', f);
  const paintChips = () => { chips.innerHTML = names.map(n => `<button type="button" class="lb-chip" data-v="${esc(n)}" aria-pressed="${chosen.has(n)}">${chosen.has(n) ? Icon('check', 16) : ''}${esc(n)}</button>`).join(''); }; paintChips();
  chips.onclick = ev => { const x = ev.target.closest('[data-v]'); if (!x) return; chosen.has(x.dataset.v) ? chosen.delete(x.dataset.v) : chosen.add(x.dataset.v); paintChips(); $(`[data-v="${CSS.escape(x.dataset.v)}"]`, chips)?.focus(); };
  const newShelf = () => { const i = f.elements.shelf, n = i.value.replace(/\s+/g, ' ').trim(); if (!n) return i.focus(); const known = names.find(x => fold(x) === fold(n)) || n; if (!names.includes(known)) names.push(known); chosen.add(known); i.value = ''; paintChips(); i.focus(); }; $('[data-shelf]', f).onclick = newShelf; f.elements.shelf.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); newShelf(); } };
  const rights = () => { if (!f.elements.kind) return; const l = Catalog.LICENCES[f.elements.kind.value], k = f.elements.kind.value; for (const x of $$('[data-for=source]', f)) x.hidden = !l?.url || k === 'pd'; for (const x of $$('[data-for=note]', f)) x.hidden = k !== 'perm'; $('.ot-hint', f).textContent = !l ? 'Telifli ders kitapları, satın alınmış olsa bile izin olmadan paylaşılamaz.' : [l.share === false ? 'Bu lisans uyarlamaya izin vermez: çeviriler herkese açılamaz, her okur kendi çevirisini yaptırır.' : l.share ? 'Kitabı ve Türkçe çevirisini paylaşabilirsin.' : 'İznin kapsamını aşağıya yaz.', l.nc && 'Ticari kullanım yasak: MEDLEX ücretli olursa bu kitap ücretli bölümde sunulamaz.', l.cite && 'Hak sahibi, lisans ve kaynak okurken her sayfada gösterilir.'].filter(Boolean).join(' '); }; rights(); if (f.elements.kind) f.elements.kind.onchange = rights;
  f.elements.art.onchange = async ev => { const x = ev.target.files[0]; if (!x) return; try { art = await shrink(x); $('.ot-art .cover', f).innerHTML = `<img alt="Kapak" src="${URL.createObjectURL(art)}">`; } catch { err.textContent = 'Bu görsel açılamadı. JPG veya PNG dene.'; } };
  if (!shot) Tissue.url(branchOf(b), 'b' + b.id, 250, 330, 1.4).then(u => { const a = $('.ot-art .art', f); if (a) a.style.backgroundImage = `url("${u}")`; }, () => { });
  $('[data-stop]', f).onclick = () => { if (busy) { ctrl.abort(); $('[role=status]', send).textContent = 'Durduruluyor'; } else d.close(); };
  d.el.addEventListener('cancel', ev => { if (busy) { ev.preventDefault(); ev.stopImmediatePropagation(); } }, true); d.el.addEventListener('click', ev => { if (busy && ev.target === d.el) ev.stopImmediatePropagation(); }, true); d.el.addEventListener('close', () => { if (cover && shot) URL.revokeObjectURL(shot); });
  f.onsubmit = async ev => {
    ev.preventDefault(); if (busy || sent) return; const how = ev.submitter?.value || (e ? 'save' : 'live'), el = f.elements, m = K.metaValues(f);
    if (el.shelf.value.trim()) newShelf();
    const fields = { title: m.title || '', author: m.author, edition: m.edition, year: +m.year || 0, publisher: m.publisher, branch: m.branch, about: el.about.value.trim(), shelves: [...chosen], pick: el.pick.checked };
    if (el.kind) fields.licence = { kind: el.kind.value, holder: el.holder.value.trim(), source: Catalog.LICENCES[el.kind.value]?.url && el.kind.value !== 'pd' ? el.source.value.trim() : '', note: el.kind.value === 'perm' ? el.note.value.trim() : '', translate: el.kind.value === 'perm' && el.translate.checked, confirmed: el.confirmed.checked ? c.confirmed || Date.now() : 0 };
    err.textContent = !fields.title ? 'Kitap adını yaz.' : ''; const wrong = !e?.shipped && (how === 'live' || live) ? Catalog.problems({ ...b, ...fields, licence: { ...fields.licence, source: /^https:\/\/\S+$/.test(fields.licence.source) ? fields.licence.source : '' } }) : []; if (wrong[0] && !err.textContent) err.textContent = wrong[0]; if (err.textContent) return err.scrollIntoView({ block: 'nearest' });
    busy = true; $$('button:not([data-stop]),input,select,textarea', f).forEach(x => x.disabled = true); send.hidden = false; const say = t => { $('[role=status]', send).textContent = t; }; send.scrollIntoView({ block: 'nearest' });
    try {
      if (e) { say('Kaydediliyor'); await Catalog.update(e.id, fields, art); K.forgetCover(e.id); } else await Catalog.add({ file, book, cover: art || cover, fields, status: how, onPhase: say, signal: ctrl.signal });
      sent = true; busy = false; d.close(); const id = e?.id || book.id, n = e ? 0 : Catalog.ownPages(id).length;
      toast(e ? 'Değişiklikler herkes için kaydedildi' : Catalog.job?.id === id && Catalog.job.state !== 'done' ? 'Yükleme başladı. Bu sırada MEDLEX’te gezinebilirsin' : how === 'live' ? 'Kitap Ortak Kütüphane’de yayında' : 'Kitap taslaklara kaydedildi', n && how === 'live' ? { label: `${num(n)} çeviri sayfanı da aç`, action: () => open(id) } : undefined);
    } catch (x) { busy = false; if (ctrl.signal.aborted) { d.close(); return toast('Yükleme durduruldu, kitap eklenmedi'); } $$('button,input,select,textarea', f).forEach(y => y.disabled = false); send.hidden = true; err.textContent = Catalog.errorText(x); err.scrollIntoView({ block: 'nearest' }); }
  };
}

/* The upload runs beside everything else; this card tells how it goes. */
const clock = s => s < 50 ? 'bir dakikadan az' : s < 5400 ? `yaklaşık ${num(Math.max(1, Math.round(s / 60)))} dk` : `yaklaşık ${num(Math.round(s / 360) / 10)} saat`;
function upCard(j) {
  const box = $('.ot-up', O.root); if (!box) return; box.hidden = !j || j.state === 'done'; if (!j) return;
  if (j.state === 'done') { if (!j.told) { j.told = true; const e = entry(j.id); toast(`“${j.title}” yüklendi${e && !hidden(e) ? ', Ortak Kütüphane’de yayında' : ''}`, { label: 'Kitabı aç', action: () => open(j.id) }); } return; }
  const p = j.size ? j.sent / j.size : 0, pct = Math.floor(p * 100), run = j.state === 'run', key = j.id + j.state; if (box.key !== key) {
    box.key = key; box.innerHTML = `<div class="ot-uptop"><b></b><span class="num"></span></div><div class="bar" role="progressbar" aria-label="Yükleme" aria-valuemin="0" aria-valuemax="100"><i></i></div><p class="num muted"></p><div class="lb-acts">${run ? '<button class="btn" data-up="pause">Duraklat</button>' : j.state === 'check' ? '' : '<button class="btn main" data-up="go">Devam et</button>'}${j.state === 'check' ? '' : '<button class="btn quiet" data-up="drop">Vazgeç ve sil</button>'}</div>`;
    box.onclick = async ev => { const a = ev.target.closest('[data-up]')?.dataset.up; if (a === 'pause') { ev.target.disabled = true; Catalog.job.pause(); } if (a === 'go') try { await Catalog.goOn(); } catch (x) { toast(Catalog.errorText(x)); } if (a === 'drop' && await Shell.confirm({ title: 'Yüklemeden vazgeçilsin mi?', text: 'Şimdiye kadar yüklenen bölümler ve taslak kayıt silinir.', yes: 'Vazgeç ve sil', bad: true })) { const id = Catalog.job.id; try { await Catalog.destroy(id); toast('Yükleme silindi'); } catch (x) { toast(Catalog.errorText(x)); } } };
  }
  $('b', box).textContent = j.title; $('.ot-uptop span', box).textContent = '%' + num(pct); $('.bar i', box).style.width = p * 100 + '%'; $('.bar', box).setAttribute('aria-valuenow', pct);
  $('p', box).textContent = [`${Catalog.mb(j.sent)} / ${Catalog.mb(j.size)}`, run && j.rate && `saniyede ${num(Math.round(j.rate / 1e5) / 10)} MB`, run && j.left != null && `kalan süre ${clock(j.left)}`, j.state === 'paused' && 'Duraklatıldı', j.note].filter(Boolean).join(' · ').replace(/ · /g, ', ');
}

function init(section) {
  build(section); let t = 0; const later = () => { clearTimeout(t); t = setTimeout(() => { if (!section.hidden) draw(); if (O.page) drawPage(O.page); }, 60); };
  Catalog.onJob(j => { upCard(j); if (O.last !== j?.state) { O.last = j?.state; draw(); if (O.page) drawPage(O.page); } }); Shell.on('ortak', { show() { draw(); } }); Catalog.on(later); Store.on(c => { if (c.kind === 'load' || c.type === 'book' || c.type === 'pages') later(); });
}
window.Ortak = { init, open };
}
