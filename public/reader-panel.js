/* MEDLEX reader, part 2 of 3: everything beside the page. The panel (Terim, Sohbet, Açıkla, Notlar), the drawer (chapters,
   pages, bookmarks, search), the bar over a selection, and editing a translated paragraph. Shares window.ReaderCore. */
{
const R = window.ReaderCore ||= {}, { make, icon, button } = R, calm = () => Shell.calm();
const COLOURS = [['sari', 'Sarı'], ['pembe', 'Pembe'], ['mor', 'Mor'], ['mavi', 'Mavi']], MARKED = { term: 'Tıbbi terim', abbr: 'Kısaltma', latin: 'Latince', drug: 'İlaç' };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7), short = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
const copy = async text => { try { await navigator.clipboard.writeText(text); Shell.toast('Kopyalandı.'); } catch { Shell.toast('Kopyalanamadı. Metni seçip kopyalayabilirsin.'); } };
const written = (e, text) => { e.innerHTML = Shell.md(text); e.querySelectorAll('.cite').forEach(b => b.textContent = 's. ' + R.labelOf(+b.dataset.page)); }; // Shell.md escapes the text before it adds its own tags
const lines = (...w) => { const e = make('div', 'wait'); for (const x of w) { const s = make('div', 'skel'); s.style.width = x; e.append(s); } return e; };
const oops = (text, again) => { const e = make('div', 'rdNote bad', icon('warn', 20), make('p', '', text)); if (again) e.append(button('btn quiet', 'Yeniden dene', again)); return e; };
const aiMissing = what => make('p', 'muted', `${what} için giriş yapman gerekiyor ya da yapay zekâ kapalı. Terimler, notlar ve arama çalışır.`);
let side, drawer, body, foot, tabsEl; const panes = {}, P = { tab: 'terim', isOpen: false, tall: false };
const TABS = [['terim', 'Terim'], ['sohbet', 'Sohbet'], ['acikla', 'Açıkla'], ['notlar', 'Notlar']];

/* ---------- the panel itself ---------- */
function mount(s, d) {
  side = s; drawer = d;
  const grip = make('div', 'grip'); grip.tabIndex = 0; grip.setAttribute('role', 'separator'); grip.setAttribute('aria-orientation', 'vertical'); grip.setAttribute('aria-label', 'Panel genişliği');
  const pull = button('pull', '', null); pull.setAttribute('aria-label', 'Paneli büyüt'); pull.append(make('i'));
  tabsEl = make('div', 'tabs'); tabsEl.setAttribute('role', 'group'); tabsEl.setAttribute('aria-label', 'Panel bölümü');
  for (const [k, n] of TABS) { const b = button('', n, () => open(k)); b.dataset.tab = k; tabsEl.append(b); }
  tabsEl.append(button('ib closeSide', 'Paneli kapat', () => close(), 'close', 20)); body = make('div', 'sbody'); body.tabIndex = -1; foot = make('div', 'sfoot');
  for (const [k] of TABS) { panes[k] = make('div', 'tabp ' + k); body.append(panes[k]); } side.append(grip, pull, tabsEl, body, foot);
  body.addEventListener('click', e => { const c = e.target.closest('.cite'); if (c) R.jump(+c.dataset.page, { quote: c.dataset.quote || c.closest('[data-cites]')?.cites?.find(x => +x.page === +c.dataset.page)?.quote }); });
  resizing(grip); pulling(pull); composer(); selection(); return P;
}
function open(tab = P.tab, { focus } = {}) {
  const was = P.isOpen; if (!was) P.back = document.activeElement; P.tab = tab; P.isOpen = true; side.hidden = false; tabsEl.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tab === tab));
  for (const k in panes) panes[k].hidden = k !== tab; foot.hidden = tab !== 'sohbet'; if (R.form === 'desktop') R.setPref({ panel: true });
  R.$('[data-do=panel]').setAttribute('aria-expanded', 'true'); R.$('.rd').dataset.side = '1'; ({ terim: paintTerm, sohbet: paintChat, acikla: paintExplain, notlar: paintNotes })[tab](); body.scrollTop = 0;
  if ((R.form === 'tablet' || (R.form === 'desktop' && innerWidth < 1500)) && drawer && !drawer.hidden) closeDrawer(); if (!was) cover(); if (focus || (!was && P.back?.matches?.(':focus-visible') && R.form !== 'phone')) body.focus({ preventScroll: true });
}
function close(silent) {
  if (!P.isOpen) return; P.isOpen = false; side.hidden = true; delete R.$('.rd').dataset.side; R.$('[data-do=panel]').setAttribute('aria-expanded', 'false'); if (!silent && R.form === 'desktop') R.setPref({ panel: false });
  P.tall = false; cover(); R.$('.rdSheet').style.translate = ''; R.$$('.mk.sel').forEach(m => m.classList.remove('sel')); if (!silent && side.contains(document.activeElement) || document.activeElement === document.body) (P.back?.isConnected ? P.back : R.$('.rdPane:not([hidden])'))?.focus?.({ preventScroll: true });
}
function cover() { // on phones the sheet takes the lower part; the page gets room to scroll above it
  side.classList.toggle('tall', P.tall); const rd = R.$('.rd'), h = R.form === 'phone' && P.isOpen ? Math.round(innerHeight * (P.tall ? .9 : .5)) : 0; rd.style.setProperty('--cover', h + 'px'); side.querySelector('.pull').setAttribute('aria-label', P.tall ? 'Paneli küçült' : 'Paneli büyüt');
}
const covers = () => { if (R.form !== 'phone' || !P.isOpen) return 0; return Math.max(0, R.$('.rdStage').getBoundingClientRect().bottom - (innerHeight * (P.tall ? .1 : .5)) - 70); };
function reveal(rect) { // the tapped word stays in sight
  if (!rect || !P.isOpen) return; const pane = R.$('.rdPane:not([hidden])' + (R.mode === 'dual' && R.form !== 'phone' && rect.left > innerWidth / 2 && !R.$('.rd[data-split=stack]') ? '.b' : ''));
  if (R.form === 'phone') return setTimeout(() => pane && R.into(pane, rect.top, rect.bottom - rect.top), 30);
  if (R.form === 'tablet') { const over = rect.right + 18 - (innerWidth - side.offsetWidth); R.$('.rdSheet').style.translate = over > 0 ? `${-Math.min(over, side.offsetWidth)}px 0` : ''; }
}
function resizing(grip) {
  const set = w => { w = R.clamp(Math.round(w), 320, Math.min(620, innerWidth * .55)); R.$('.rd').style.setProperty('--side', w + 'px'); R.setPref({ panelW: w }); };
  grip.onpointerdown = e => { e.preventDefault(); grip.setPointerCapture(e.pointerId); grip.onpointermove = m => set(side.getBoundingClientRect().right - m.clientX); };
  grip.onpointerup = grip.onpointercancel = () => grip.onpointermove = null; grip.onkeydown = e => { if (/Arrow(Left|Right)/.test(e.key)) { e.preventDefault(); e.stopPropagation(); set(side.offsetWidth + (e.key === 'ArrowLeft' ? 24 : -24)); } };
}
function pulling(pull) {
  let y = 0, dy = 0, on = false; const area = [pull, tabsEl];
  for (const a of area) {
    a.addEventListener('pointerdown', e => { if (R.form !== 'phone') return; on = true; y = e.clientY; dy = 0; }); a.addEventListener('pointermove', e => { if (!on) return; dy = e.clientY - y; if (Math.abs(dy) > 6) { if (!a.hasPointerCapture(e.pointerId)) a.setPointerCapture(e.pointerId); side.style.transition = 'none'; side.style.transform = `translateY(${Math.max(P.tall ? 0 : -innerHeight * .4, dy)}px)`; } });
    const end = () => { if (!on) return; on = false; side.style.transition = side.style.transform = ''; if (Math.abs(dy) < 40) return; if (dy > 0) P.tall ? (P.tall = false, cover()) : close(); else { P.tall = true; cover(); } }; a.addEventListener('pointerup', end); a.addEventListener('pointercancel', end);
  }
  pull.addEventListener('click', () => { if (Math.abs(dy) > 6) return; P.tall = !P.tall; cover(); });
}

/* ---------- Terim ---------- */
const T = { hit: null, detail: new Map(), at: 0 };
let v1 = null;
function known(t) { // pronunciation and word parts written for the reading units
  if (!v1) { v1 = new Map(); for (const u of [...(window.MedUnits || []), ...Store.all('unit')]) for (const x of u?.terms || []) for (const f of [x.t, ...(x.forms || [])]) { const k = Srs.key(f); if (!v1.has(k)) v1.set(k, x); } } return v1.get(Srs.key(t));
}
let forms = null;
function split(word) { // word parts from the root atlas, only when they cover the whole word
  const w = word.toLowerCase(); if (!/^[a-z]{6,24}$/.test(w)) return []; if (!forms) { forms = new Map(); for (const r of window.MedRoots || []) for (const f of r.forms) { const b = f.replace(/-/g, ''); if (b.length > 1) (forms.get(b) || forms.set(b, []).get(b)).push([f, r]); } }
  let best = null; const walk = (i, out, len) => { if (best && out.length >= best.length) return; if (i === w.length) { if (out.length > 1) best = out; return; } for (let j = w.length; j > i + 1; j--) for (const [f, r] of forms.get(w.slice(i, j)) || []) { if (r.kind === 'ön ek' && i) continue; if (r.kind === 'son ek' && j !== w.length) continue; if (f.startsWith('-') && j !== w.length) continue; if (f.endsWith('-') && j === w.length) continue; if (j - i < 3 && r.kind === 'kök') continue; walk(j, [...out, [i === 0 && j < w.length ? w.slice(i, j) + '-' : j === w.length ? '-' + w.slice(i, j) : w.slice(i, j), r.tr]], len + j - i); } if (out.length && /[oi]/.test(w[i]) && i + 3 < w.length) walk(i + 1, out, len); };
  walk(0, [], 0); return best || [];
}
function sentenceAt(text, a, b) { const s = String(text || ''); let i = a, j = b; while (i > 0 && !(/[.!?]/.test(s[i - 1]) && /\s/.test(s[i] || ' ') && /[\p{Lu}(]/u.test(s.slice(i).trim()[0] || ''))) i--; while (j < s.length && !(/[.!?]/.test(s[j]) && /^\s+[\p{Lu}(]|^$/u.test(s.slice(j + 1, j + 4)))) j++; return short(s.slice(i, j + 1), 420); }
function source(hit) { // the English and Turkish sentence this word was met in
  const d = R.data.get(hit.n || R.n), b = R.blocksOf(d).find(x => x.id === hit.block), en = b ? R.flat(b.rows?.length ? b.rows : b.text) : '', tr = b ? R.flat(R.translated(d, b.id) || '') : ''; let sEn = '', sTr = '';
  if (hit.lang === 'en' && hit.text) sEn = sentenceAt(hit.text, hit.start, hit.end); else if (en) { const p = R.englishHits(en, d).find(x => x.term.t === hit.term.t); if (p) sEn = sentenceAt(en, p.start, p.end); }
  if (hit.lang === 'tr' && hit.text) sTr = sentenceAt(hit.text, hit.start, hit.end); else if (tr && b) { const p = R.turkishHits(tr, en, d).find(x => x.term.t === hit.term.t); if (p) sTr = sentenceAt(tr, p.start, p.end); }
  return { en: sEn, tr: sTr };
}
function term(hit, rect) { T.hit = hit; T.edit = false; T.places = null; T.busy = false; T.err = ''; T.src = source(hit); open('terim'); reveal(rect); findPlaces(); }
const kindOf = t => ({ t: 'term', a: 'abbr', l: 'latin', d: 'drug' })[R.KIND[t.kind] || 't'];
function about(t) { const x = known(t.t), d = T.detail.get(Srs.key(t.t)), c = Words.get(t.t), parts = d?.parts?.length ? d.parts : x?.parts?.length ? x.parts : c?.parts?.length ? c.parts : R.KIND[t.kind] === 'a' ? [] : split(t.t); return { ipa: d?.ipa || x?.ipa || c?.ipa || '', parts: parts.filter(p => Array.isArray(p) && p[0]).slice(0, 7), detail: d?.detail || '', latin: d?.latin || '', note: x?.note || '' }; }
function card() { const { term: t } = T.hit, a = about(t); return { ...Srs.make({ id: 'x', t: t.t, cat: kindOf(t), ipa: a.ipa, gen: t.tr, ctx: t.tr, note: t.exp || '', parts: a.parts, s: 's' }, { id: 'kitap-' + R.id, title: R.book.title, terms: [], sentences: [{ id: 's', en: T.src.en, tr: T.src.tr, p: 0 }] }, Date.now()), book: R.id, page: T.hit.n || R.n }; }
function paintTerm() {
  const box = panes.terim; if (!T.hit) return pageTerms(box);
  const { term: t, ambiguous, candidates } = T.hit, a = about(t), k = R.KIND[t.kind] || 't', c = Words.get(t.t), saved = c && c.saved !== false, out = [];
  const w = make('h2', 'rdWord', t.t); w.lang = k === 'l' ? 'la' : 'en'; out.push(button('btn quiet backw', 'Bu sayfadaki terimler', () => { T.hit = null; R.$$('.mk.sel').forEach(m => m.classList.remove('sel')); paintTerm(); }, 'back', 16), make('div', 'whead', w, button('ib', `${t.t}, dinle`, () => Shell.say(t.t, { lang: 'en' }), 'sound')));
  const sub = make('p', 'wsub', a.ipa ? make('span', 'ipa', a.ipa) : null, make('span', 'kind' + k.toUpperCase(), MARKED[kindOf(t)])); out.push(sub);
  if (t.full) { const f = make('p', 'full', t.full); f.lang = 'en'; out.push(f); }
  if (T.busy) out.push(lines('60%', '100%', '92%', '40%')); else if (ambiguous && candidates?.length) out.push(meanings(t, candidates)); else if (T.edit) out.push(editTurkish(t));
  else if (t.tr) { out.push(make('div', 'trow', make('p', 'rdMean', t.tr), button('ib', 'Türkçe karşılığını değiştir', () => { T.edit = true; paintTerm(); panes.terim.querySelector('.ted input')?.focus(); }, 'edit', 19))); if (t.exp) out.push(make('p', 'exp', t.exp)); }
  if (T.err) out.push(oops(T.err, T.retry)); if (a.detail) out.push(make('p', 'exp', a.detail)); if (a.latin && k !== 'l') { const l = make('p', 'muted small', 'Latincesi: ', make('i', '', a.latin)); out.push(l); }
  if (t.tr && !T.edit && !(ambiguous && candidates?.length)) {
    const add = button('btn ' + (saved && !c.known ? '' : 'main'), saved && !c.known ? 'Sözlüğünde' : 'Sözlüğüme ekle', () => { Words.toggleSave(t.t, card); paintTerm(); panes.terim.querySelector('.tacts .btn')?.focus({ preventScroll: true }); }, saved && !c.known ? 'check' : null, 18), kn = button('btn', c?.known ? 'Biliniyor' : 'Biliyorum', () => { const now = Words.toggleKnown(t.t, card); Shell.toast(now ? 'Biliniyor olarak işaretlendi; bu terim artık çizilmez.' : 'Yeniden bilinmeyenlere alındı.'); paintTerm(); }, c?.known ? 'check' : null, 18);
    add.setAttribute('aria-pressed', !!(saved && !c.known)); kn.setAttribute('aria-pressed', !!c?.known); out.push(make('div', 'tacts', add, kn));
  }
  if (a.parts.length) { const r = make('div', 'roots'); for (const [p, m] of a.parts) { const b = make('b', '', String(p)); b.lang = 'en'; r.append(make('div', '', b, make('span', '', String(m ?? '')))); } out.push(r); const kin = Words.kin(a.parts, t.t); if (kin) { const p = make('p', 'kin', `Aynı kökten (${kin.root.forms[0]}, ${kin.root.tr}): `); kin.ex.forEach(([x, m], i) => { const b = make('b', '', x); b.lang = 'en'; p.append(i ? ', ' : '', b, ' ' + m); }); out.push(p); } }
  if (!T.busy && !T.err && MedAI.available?.() && !T.detail.has(Srs.key(t.t)) && t.tr) out.push(button('btn quiet more', a.ipa && a.parts.length ? 'Bu cümledeki anlamını açıkla' : 'Okunuşunu ve kökenini getir', () => ask(t.t), 'lens', 19));
  out.push(make('h3', 't3', 'Bu kitapta'), places()); box.replaceChildren(...out);
}
function pageTerms(box) { // before a word is chosen: the words of this page worth a look
  const d = R.data.get(R.n), seen = new Set(), rows = []; if (d?.ready) for (const b of R.blocksOf(d)) for (const h of R.englishHits(R.flat(b.rows?.length ? b.rows : b.text), d)) { const k = Srs.key(h.term.t); if (seen.has(k) || R.BASIC.has(k) || R.knows(h.term.t)) continue; seen.add(k); rows.push({ ...h, block: b.id, lang: 'en', n: R.n, text: R.flat(b.rows?.length ? b.rows : b.text) }); }
  const e = make('div', 'words'); for (const h of rows.slice(0, 40)) { const w = make('b', '', h.term.t); w.lang = 'en'; const b = button('wrow', '', () => { term(h); R.activate(h.block, { from: null }); }); b.append(w, make('span', '', short(String(h.term.tr).split(/[;/]/)[0], 60))); e.append(b); }
  box.replaceChildren(make('p', 'muted', 'Altı çizili bir terime dokun ya da bir sözcük seç; anlamı, okunuşu ve kökü burada açılır.'), ...(rows.length ? [make('h3', 't3', 'Bu sayfadaki terimler'), e] : []));
}
function meanings(t, list) {
  const e = make('div', 'means', make('p', 'muted', 'Bu kısaltmanın birden çok anlamı var. Bu kitapta hangisi?'));
  for (const c of list) { const b = button('mean1', '', () => { Terms.addPersonal({ t: t.t, tr: c.tr, kind: 'abbr', exp: c.full ? `“${c.full}” ifadesinin kısaltması.` : c.exp, book: R.id }); T.hit = { ...T.hit, ambiguous: false, candidates: null, term: { ...c, t: t.t, kind: 'abbr' } }; paintTerm(); Shell.toast(`${t.t} bu kitapta “${c.tr}” olarak kullanılacak.`); }); const f = make('span', '', c.full || c.exp || ''); f.lang = 'en'; b.append(make('b', '', c.tr), f); e.append(b); } return e;
}
function editTurkish(t) {
  const f = make('form', 'ted'), i = make('input'), l = make('label', 'f', 'Bu kitaptaki Türkçe karşılığı', i); i.value = t.tr; i.maxLength = 120; const ok = make('button', 'btn main', 'Bu kitapta kullan'); f.append(l, make('p', 'muted small', 'Bundan sonra çevrilen sayfalarda bu karşılık kullanılır. Eski sayfaları istersen yeniden çevirebilirsin.'), make('div', 'tacts', ok, button('btn', 'Vazgeç', () => { T.edit = false; paintTerm(); })));
  f.onsubmit = e => { e.preventDefault(); const tr = i.value.trim(); if (!tr) return i.focus(); Terms.addPersonal({ t: t.t, tr, kind: t.kind, exp: t.exp, book: R.id }); T.hit = { ...T.hit, term: { ...t, tr } }; T.edit = false; const card = Words.get(t.t); if (card && (!card.book || card.book === R.id)) Words.save({ ...card, ctx: tr, gen: card.gen === t.tr || card.gen === card.ctx ? tr : card.gen }); paintTerm(); Shell.toast(`“${t.t}” için “${tr}” kaydedildi.`); }; return f;
}
async function ask(text) { // meaning from Gemini, for words the dictionary lacks or when the reader wants more
  const my = ++T.at; T.busy = !T.hit.term.tr; T.err = ''; T.retry = () => ask(text); paintTerm(); if (!T.busy) panes.terim.querySelector('.more')?.replaceWith(lines('70%', '96%', '50%'));
  try { const d = await MedAI.define(text, T.src.en || T.src.tr, R.book); if (my !== T.at) return; T.detail.set(Srs.key(text), d || {}); if (d && !T.hit.term.tr) T.hit = { ...T.hit, term: { t: d.t || text, tr: d.tr || '', kind: d.kind || 'term', exp: d.exp || '', full: d.full } }; T.detail.set(Srs.key(T.hit.term.t), d || {}); } catch (e) { if (my !== T.at) return; T.err = MedAI.errorText?.(e) || 'Anlam getirilemedi.'; }
  T.busy = false; if (P.tab === 'terim') paintTerm();
}
let placeCtrl;
const wordStem = t => /^[A-Z\d-]+s?$/.test(t) || t.length < 7 ? t : t.replace(/(ies|es|y|s|um|us|is|a)$/, ''); // finds plurals too
async function findPlaces() { // other pages with this word; stops early in long books
  placeCtrl?.abort(); const c = placeCtrl = new AbortController(), t = T.hit.term.t, q = T.q = wordStem(t), found = []; T.places = { list: found, done: false }; const show = () => { if (T.hit?.term.t === t && P.tab === 'terim') panes.terim.querySelector('.places')?.replaceWith(places()); }, timer = setTimeout(() => { if (T.places?.list === found) T.places.cut = true; c.abort(); }, 3500);
  const add = h => { if (h && found.length < 6 && !found.some(x => x.n === h.n && x.snippet === h.snippet)) { found.push(h); show(); } if (found.length >= 6 && !c.signal.aborted) { T.places.cut = true; c.abort(); } };
  try { const r = await R.h.search(q, { signal: c.signal, onHit: add }); for (const h of r || []) add(h); } catch { } clearTimeout(timer); if (T.places?.list === found) { T.places.done = true; show(); }
}
function lit(text, q) { const f = document.createDocumentFragment(); let at = 0; for (const [a, b] of R.locate(text, q, { all: true, fold: true })) { f.append(text.slice(at, a), make('b', '', text.slice(a, b))); at = b; } f.append(text.slice(at)); return f; }
function places() {
  const e = make('div', 'places'), p = T.places, t = T.hit.term.t; if (!p?.list.length) { e.append(p?.done ? make('p', 'muted small', p.cut ? 'İlk sayfalarda bulunamadı.' : 'Başka sayfada geçmiyor.') : lines('88%', '64%')); if (p?.done && !p.cut) return e; }
  for (const h of p?.list || []) { const s = make('span', '', lit(h.snippet || '', T.q || t)); s.lang = 'en'; const b = button('place', '', () => { R.query = T.q || t; R.jump(h.n, { block: h.blockId, flash: true }); }); b.append(make('small', 'num', 's. ' + R.labelOf(h.n)), s); e.append(b); }
  if (p?.cut) e.append(button('btn quiet', 'Kitabın tamamında ara', () => { openDrawer('ara'); search(t); }, 'search', 18)); return e;
}
P.define = (text, sentence, info = {}) => { const hit = Terms.lookup(text, { bookId: R.id }); T.hit = hit ? { term: hit, ambiguous: hit.ambiguous, candidates: hit.candidates, ...info } : { term: { t: text, tr: '', kind: 'term', exp: '' }, ...info }; T.edit = false; T.err = ''; T.src = { en: sentence || '', tr: '' }; open('terim'); findPlaces(); if (!hit) { if (MedAI.available?.()) ask(text); else { T.err = 'Bu sözcük sözlükte yok. Açıklama için giriş yapman gerekiyor ya da yapay zekâ kapalı.'; T.retry = null; paintTerm(); } } };

/* ---------- Sohbet ---------- */
const C = { m: [], ctrl: null, scope: 'page', live: null };
const chatLoad = () => { const v = Store.get('chat', 'kitap:' + R.id); C.m = Array.isArray(v?.m) ? v.m : []; }, chatSave = () => { C.m = C.m.slice(-60); C.m.length ? Store.put('chat', 'kitap:' + R.id, { m: C.m, at: Date.now() }) : Store.del('chat', 'kitap:' + R.id); };
function composer() {
  const f = make('form', 'ask'), t = make('textarea'), go = make('button', 'btn main send'); t.rows = 1; t.placeholder = 'Kitaba sor'; t.setAttribute('aria-label', 'Sorunu yaz'); t.enterKeyHint = 'send';
  const scope = make('div', 'seg'); scope.setAttribute('role', 'group'); scope.setAttribute('aria-label', 'Yanıtın dayanağı'); for (const [k, n] of [['page', 'Bu sayfa'], ['book', 'Bütün kitap']]) { const b = button('', n, () => { C.scope = k; paintFoot(); }); b.dataset.k = k; scope.append(b); }
  const grow = () => { t.style.height = 'auto'; t.style.height = Math.min(150, t.scrollHeight + 3) + 'px'; }; t.oninput = grow; t.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); f.requestSubmit(); } };
  f.onsubmit = e => { e.preventDefault(); if (C.ctrl) return C.ctrl.abort(); const q = t.value.trim(); if (!q) return t.focus(); t.value = ''; grow(); send(q); }; foot.append(scope, f); f.append(t, go); C.t = t; C.go = go; C.scopeEl = scope; C.grow = grow; paintFoot();
}
function paintFoot() { const on = !!C.ctrl; C.go.replaceChildren(icon(on ? 'stop' : 'up', 20)); C.go.setAttribute('aria-label', on ? 'Yanıtı durdur' : 'Soruyu gönder'); C.scopeEl.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.k === C.scope)); }
function firstQuestions() { // drawn from what is on this page
  const d = R.data.get(R.n), bs = R.blocksOf(d), name = b => short(R.flat(R.translated(d, b.id) || b.text), 60).replace(/[.:]$/, ''), hs = bs.filter(b => b.type === 'h' && !/^(chapter|part|bölüm)\s/i.test(b.text || '')).map(name).filter(x => x.length > 3), cap = bs.find(b => b.type === 'caption'), out = [];
  if (hs[0]) out.push(`“${hs[0]}” konusunu kısaca anlatır mısın?`); if (hs[1]) out.push(`“${hs[1]}” neden önemli?`); if (cap) { const m = name(cap).match(/^(tablo|şekil|table|figure)\s*[\d.]+/i); if (m) out.push(`${m[0].replace(/^table/i, 'Tablo').replace(/^figure/i, 'Şekil')} ne anlatıyor?`); } if (hs[2] && out.length < 4) out.push(`“${hs[2]}” bölümünden sınavda ne sorulabilir?`); if (!out.length) out.push('Bu sayfanın ana fikri ne?', 'Bu sayfada bilmem gereken terimler hangileri?'); return out;
}
function answer(m) {
  const e = make('div', 'rdAns'), t = make('div', 'rdMd'); written(t, m.text || ''); e.dataset.cites = '1'; e.cites = m.cites || []; e.append(t);
  const quoted = (m.cites || []).filter(c => c?.quote); if (quoted.length) { const l = make('div', 'cites', make('p', 'small muted', 'Dayandığı yerler')); for (const c of quoted.slice(0, 6)) { const q = make('span', '', '“' + short(c.quote, 130) + '”'); q.lang = 'en'; const b = button('place cite', ''); b.dataset.page = c.page; b.dataset.quote = c.quote; b.append(make('small', 'num', 's. ' + R.labelOf(+c.page)), q); l.append(b); } e.append(l); }
  const honest = m.grounded === false && /kitab\S*|sayfa\S*|verilen metin\S*/i.test(m.text) && /(yanıt|bilgi|karşılı|açıkla)[^.]{0,60}(yok|bulunm|içermi|geçmi|yer almı|verilmi|bulamad)/i.test(m.text) && !/kitap dışı bilgi/i.test(m.text) && m.text.length < 900;
  if (m.grounded === false && !honest) e.append(make('div', 'rdNote loose', icon('warn', 20), make('p', '', m.note || 'Yanıt kitaptan bir alıntıyla doğrulanamadı; genel bilgi içeriyorsa kaynağından doğrula.')));
  if (m.note && (m.grounded !== false || honest)) e.append(make('p', 'small muted', String(m.note))); if (m.stopped) e.append(make('p', 'small muted', 'Yanıt yarıda durduruldu.')); return e;
}
function paintChat() {
  const box = panes.sohbet, out = []; if (!MedAI.available?.()) { foot.hidden = true; if (!C.m.length) { box.replaceChildren(aiMissing('Sohbet')); return; } } else foot.hidden = P.tab !== 'sohbet';
  if (!C.m.length && !C.live) { out.push(make('p', 'lead', 'Yanıtlar kitabın sayfalarına dayanır ve hangi sayfadan geldiğini gösterir.')); const l = make('div', 'firsts'); for (const q of firstQuestions()) l.append(button('first', q, () => send(q))); out.push(l); }
  for (const m of C.m) out.push(m.role === 'user' ? make('p', 'rdQ', m.text) : answer(m));
  if (C.live) { C.live.el = make('div', 'rdAns live'); out.push(C.live.el); paintLive(); } if (C.err) out.push(oops(C.err, () => { const q = C.m.at(-1)?.role === 'user' ? C.m.pop().text : ''; C.err = ''; if (q) send(q); }));
  if (C.m.length && !C.live) out.push(button('btn quiet clear', 'Sohbeti temizle', async () => { if (await Shell.confirm({ title: 'Bu kitabın sohbeti silinsin mi?', yes: 'Sohbeti sil', bad: true })) { C.m = []; C.err = ''; chatSave(); paintChat(); } }, 'trash', 18)); box.replaceChildren(...out);
}
function paintLive() { const l = C.live; if (!l?.el) return; if (!l.text) { l.el.replaceChildren(make('p', 'stain', l.note || (C.scope === 'book' ? 'Kitapta ilgili sayfalar aranıyor' : 'Sayfa okunuyor'))); return; } const near = body.scrollHeight - body.scrollTop - body.clientHeight < 90, d = make('div', 'rdMd'); written(d, l.text); l.el.replaceChildren(d); if (near) body.scrollTop = body.scrollHeight; }
async function send(q) {
  if (C.ctrl || !R.canAsk()) return; const id = R.id, ctrl = C.ctrl = new AbortController(), history = C.m.slice(-12); C.m.push({ role: 'user', text: q, at: Date.now() }); C.live = { text: '' }; C.err = ''; paintFoot(); paintChat(); body.scrollTop = body.scrollHeight; let frame = 0;
  try { const r = await MedAI.ask(R.h, R.book, history, q, { signal: ctrl.signal, scope: C.scope, page: R.n, onProgress(p) { if (!C.live) return; C.live.note = p?.phase === 'tarama' && p.total ? `Kitap taranıyor, ${R.num(p.done)} / ${R.num(p.total)} sayfa` : p?.phase === 'yanıt' ? 'Yanıt yazılıyor' : ''; if (!C.live.text) paintLive(); }, onText({ text }) { if (!C.live) return; C.live.text = text; frame ||= requestAnimationFrame(() => { frame = 0; paintLive(); }); } }); if (R.id !== id) return; C.m.push({ role: 'assistant', text: r.text, cites: r.cites || [], grounded: r.grounded, note: r.note || '', at: Date.now() }); R.say('Yanıt hazır.'); }
  catch (e) { if (R.id !== id) return; const part = C.live?.text; if (ctrl.signal.aborted) { if (part) C.m.push({ role: 'assistant', text: part, cites: [], stopped: true, at: Date.now() }); else { C.m.pop(); C.t.value = q; C.grow(); } } else C.err = MedAI.errorText?.(e) || 'Yanıt alınamadı.'; }
  finally { if (C.ctrl === ctrl) { C.ctrl = null; C.live = null; } if (R.id === id) { chatSave(); paintFoot(); if (P.tab === 'sohbet' && P.isOpen) { const y = body.scrollTop; paintChat(); body.scrollTop = y; } } }
}

/* ---------- Açıkla ---------- */
const E = { res: new Map(), lang: 'tr', mode: '', ctrl: null, live: '', sel: '' };
const WAYS = [['page', 'Bu sayfayı açıkla', 'page'], ['section', 'Bu bölümü açıkla', 'outline'], ['simple', 'Daha basit anlat', 'simple'], ['key', 'Önemli noktalar', 'target'], ['note', 'Çalışma notu çıkar', 'note']];
function sectionPages() { const c = R.chapterOf(R.n), o = R.book.outline || []; if (!c) return [R.n]; const next = o.find(x => x.page > c.page && (x.depth || 0) <= (c.depth || 0)); let a = c.page, b = Math.max(a, R.n, next ? next.page - 1 : R.pages); if (b - a > 9) { a = Math.max(a, R.n - 4); b = Math.min(b, a + 9); } return Array.from({ length: b - a + 1 }, (_, i) => a + i); }
const eKey = (mode, n = R.n) => [mode, mode === 'section' ? sectionPages()[0] : mode === 'selection' ? E.sel : n, E.lang].join('|');
function paintExplain() {
  const box = panes.acikla; if (!MedAI.available?.()) return box.replaceChildren(aiMissing('Açıklama')); const out = [], sec = sectionPages(), lang = make('div', 'seg langs'); lang.setAttribute('role', 'group'); lang.setAttribute('aria-label', 'Açıklama dili');
  for (const [k, n] of [['tr', 'Türkçe'], ['en', 'İngilizce']]) { const b = button('', n, () => { E.lang = k; paintExplain(); if (E.mode && !E.res.has(eKey(E.mode))) explain(E.mode); }); b.setAttribute('aria-pressed', E.lang === k); lang.append(b); }
  const list = make('div', 'ways'); for (const [k, n, i] of WAYS) { const b = button('way', '', () => explain(k)); b.append(icon(i, 21), make('span', '', n), make('small', 'num', k === 'section' ? `s. ${R.labelOf(sec[0])}${sec.length > 1 ? '–' + R.labelOf(sec.at(-1)) : ''}` : 's. ' + R.labelOf(R.n))); b.setAttribute('aria-pressed', E.mode === k); b.disabled = !!E.ctrl; list.append(b); } out.push(list, lang);
  if (R.form === 'phone' && E.mode && E.mode !== 'selection' && (E.ctrl || E.res.has(eKey(E.mode))) && !E.all) { list.querySelectorAll('.way:not([aria-pressed=true])').forEach(x => x.remove()); list.append(button('btn quiet', 'Başka bir açıklama seç', () => { E.all = true; paintExplain(); }, 'down', 18)); }
  if (E.mode) { const r = E.res.get(eKey(E.mode)), t = E.mode === 'selection' ? 'Seçtiğin bölüm' : WAYS.find(w => w[0] === E.mode)[1], head = make('div', 'ehead', make('h3', 't3', t)); if (E.mode === 'selection' && E.sel) { const q = make('blockquote', 'qt', short(E.sel, 260)); out.push(head, q); } else out.push(head);
    if (E.ctrl) { head.append(button('btn quiet', 'Durdur', () => E.ctrl.abort(), 'stop', 17)); E.el = make('div', 'rdAns live'); out.push(E.el); liveExplain(); } else if (E.err) out.push(oops(E.err, () => explain(E.mode))); else if (r) { const d = make('div', 'rdAns rdMd'); written(d, r.text); out.push(d, make('div', 'tacts', button('btn', 'Not olarak sakla', () => { saveNote({ kind: 'ai', title: `${{ page: 'Sayfa açıklaması', section: 'Bölüm açıklaması', simple: 'Sade anlatım', key: 'Önemli noktalar', note: 'Çalışma notu', selection: 'Seçilen bölümün açıklaması' }[E.mode] || t}, s. ${R.labelOf(r.page)}`, text: r.text, page: r.page, quote: E.mode === 'selection' ? E.sel : '' }); Shell.toast('Notlarına eklendi.', { label: 'Göster', action: () => open('notlar') }); }, 'note', 18), button('btn', 'Kopyala', () => copy(r.text), 'copy', 18), button('ib', 'Yeniden açıkla', () => explain(E.mode, true), 'refresh', 20))); } else if (E.mode !== 'selection') out.pop(); } box.replaceChildren(...out);
}
function liveExplain() { if (!E.el) return; if (!E.live) return E.el.replaceChildren(make('p', 'stain', E.mode === 'section' ? 'Bölümün sayfaları okunuyor' : 'Sayfa okunuyor')); const d = make('div', 'rdMd'); written(d, E.live); E.el.replaceChildren(d); }
async function explain(mode, again) {
  if (E.ctrl) return; E.all = false; E.mode = mode; E.err = ''; const key = eKey(mode), page = R.n, id = R.id; if (E.res.has(key) && !again) { open('acikla'); return; } if (!R.canAsk()) return; const ctrl = E.ctrl = new AbortController(); E.live = ''; open('acikla'); let frame = 0; panes.acikla.querySelector('.ehead')?.scrollIntoView({ block: 'nearest' });
  try { const r = await MedAI.explain(R.h, R.book, { pages: mode === 'section' ? sectionPages() : [page], mode, lang: E.lang, ...(mode === 'selection' && { text: E.sel }) }, { signal: ctrl.signal, onText({ text }) { E.live = text; frame ||= requestAnimationFrame(() => { frame = 0; liveExplain(); }); } }); E.res.set(key, { ...r, page }); R.say('Açıklama hazır.'); }
  catch (e) { if (ctrl.signal.aborted) { if (E.live) E.res.set(key, { text: E.live, cites: [], page }); else E.mode = ''; } else E.err = MedAI.errorText?.(e) || 'Açıklama alınamadı.'; } finally { E.ctrl = null; if (R.id === id && P.tab === 'acikla' && P.isOpen) paintExplain(); }
}

/* ---------- Notlar ---------- */
const N = { filter: 'all', edit: null, q: '' };
const notes = () => Store.all('note').filter(n => n.book === R.id).sort((a, b) => a.page - b.page || a.at - b.at);
function saveNote(n) { const v = { id: n.id || uid(), book: R.id, page: R.n, kind: 'note', title: '', text: '', quote: '', color: '', at: Date.now(), ...n }; v.id ||= uid(); Store.put('note', v.id, v); return v; }
function dropNote(n) { Store.del('note', n.id); Shell.toast(n.kind === 'highlight' ? 'Vurgu silindi.' : 'Not silindi.', { action: () => { Store.put('note', n.id, n); P.sync({ type: 'note' }); } }); paintNotes(); }
function paintNotes() {
  const box = panes.notlar, all = notes(), marks = R.book?.marks || [], out = [], sets = [['all', 'Tümü'], ['note', 'Notlar'], ['highlight', 'Vurgular'], ['mark', 'Yer imleri']];
  out.push(make('div', 'nhead', button('btn main', 'Bu sayfaya not yaz', () => newNote(), 'add', 18), all.length ? button('btn', 'Dışa aktar', exportNotes, 'download', 18) : null));
  if (N.draft) out.push(noteForm(N.draft)); if (!all.length && !marks.length) { if (!N.draft) out.push(make('p', 'muted pad', 'Bu kitapta henüz not yok. Metin seçerek vurgulayabilir, seçtiğin yere not düşebilirsin.')); box.replaceChildren(...out); return; }
  const f = make('div', 'seg nf scroll'); for (const [k, n] of sets) { const b = button('', n, () => { N.filter = k; paintNotes(); }); b.setAttribute('aria-pressed', N.filter === k); f.append(b); } out.push(f);
  const rows = [...(N.filter === 'mark' ? [] : all.filter(n => N.filter === 'all' || (N.filter === 'note' ? n.kind !== 'highlight' || n.text : n.kind === 'highlight'))), ...(['all', 'mark'].includes(N.filter) ? marks.map(m => ({ kind: 'mark', page: m.page, title: m.title, id: 'mark' + m.page })) : [])].sort((a, b) => a.page - b.page);
  let page = 0; for (const n of rows) { if (n.page !== page) { page = n.page; out.push(make('h3', 'npage num', 's. ' + R.labelOf(page))); } out.push(N.edit === n.id ? noteForm(n) : noteRow(n)); } if (!rows.length) out.push(make('p', 'muted pad', 'Bu türde kayıt yok.')); box.replaceChildren(...out);
}
function noteRow(n) {
  const e = make('div', 'nrow ' + n.kind + (n.color ? ' c-' + (/^\w+$/.test(n.color) ? n.color : 'sari') : '')); e.dataset.id = n.id; const go = button('nbody', '', () => R.jump(n.page, n.quote && n.lang !== 'tr' ? { quote: n.quote } : { block: n.block, flash: true })); if (n.kind === 'mark') { go.append(icon('bookmark', 19), make('span', '', n.title || 'Yer imi')); e.classList.add('flat'); e.append(go, button('ib', 'Yer imini kaldır', () => { R.toggleMark(n.page); paintNotes(); }, 'close', 18)); return e; }
  if (n.title) go.append(make('b', '', n.title)); if (n.quote) { const q = make('span', 'qt', short(n.quote, 300)); q.lang = n.lang || 'en'; go.append(q); } if (n.kind !== 'ai' && n.text) go.append(make('span', 'nt', n.text)); e.append(go); if (n.kind === 'ai') { const d = make('details'), s = make('summary', '', 'Açıklamayı göster'), t = make('div', 'rdMd rdAns'); written(t, n.text); d.append(s, t); e.append(d); }
  e.append(make('div', 'nacts', button('ib', n.kind === 'highlight' && !n.text ? 'Not ekle' : 'Düzenle', () => { N.edit = n.id; paintNotes(); panes.notlar.querySelector('.nform textarea')?.focus(); }, 'edit', 18), button('ib', 'Sil', () => dropNote(n), 'trash', 18))); return e;
}
function noteForm(n) {
  const f = make('form', 'nform'), t = make('textarea'); t.rows = 4; t.value = n.text || ''; t.placeholder = 'Notun'; t.setAttribute('aria-label', 'Not'); if (n.quote) { const q = make('blockquote', 'qt', short(n.quote, 240)); q.lang = n.lang || 'en'; f.append(q); } f.append(t);
  let color = n.color; if (n.kind === 'highlight') { const row = make('div', 'dots'); for (const [k, name] of COLOURS) { const b = button('dot c-' + k, ''); b.setAttribute('aria-label', name); b.setAttribute('aria-pressed', color === k); b.onclick = () => { color = k; row.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); }; row.append(b); } f.append(row); }
  const done = () => { N.edit = N.draft = null; paintNotes(); }; f.append(make('div', 'tacts', make('button', 'btn main', 'Kaydet'), button('btn', 'Vazgeç', done))); f.onsubmit = e => { e.preventDefault(); if (!t.value.trim() && n.kind !== 'highlight') return t.focus(); N.edit = N.draft = null; saveNote({ ...n, text: t.value.trim(), color }); done(); }; return f;
}
function newNote(info = {}) { N.draft = { page: R.n, kind: 'note', text: '', ...info }; N.edit = null; open('notlar'); panes.notlar.querySelector('.nform textarea')?.focus(); }
P.note = id => { N.filter = 'all'; N.edit = null; open('notlar'); const e = panes.notlar.querySelector(`[data-id="${CSS.escape(id)}"]`); e?.scrollIntoView({ block: 'center' }); e?.classList.add('here'); };
function exportNotes() {
  const b = R.book, clean = s => String(s || '').replace(/\r/g, ''), out = [`# ${b.title}`, [b.author, b.edition, b.year].filter(Boolean).join(', '), '']; let page = 0;
  const all = [...notes(), ...(b.marks || []).map(m => ({ ...m, kind: 'mark' }))].sort((x, y) => x.page - y.page); for (const n of all) { if (n.page !== page) { page = n.page; const c = R.chapterOf(page); out.push(`## s. ${R.labelOf(page)}${c ? `, ${c.title}` : ''}`, ''); } if (n.kind === 'mark') { out.push('Yer imi', ''); continue; } if (n.title) out.push(`**${clean(n.title)}**`, ''); if (n.quote) out.push('> ' + clean(n.quote).replace(/\n/g, '\n> '), ''); if (n.text) out.push(clean(n.text), ''); }
  Shell.save(short(b.title, 60).replace(/[^\p{L}\p{N} -]/gu, '').trim().replace(/\s+/g, '-').toLowerCase() + '-notlar.md', out.join('\n'));
}

/* ---------- drawer: chapters, pages, bookmarks, search ---------- */
const D = { tab: 'icindekiler', open: new Set(), hits: [], q: '', ctrl: null, see: null, busy: false };
const DTABS = [['icindekiler', 'Bölümler'], ['sayfalar', 'Sayfalar'], ['yerimleri', 'Yer imleri'], ['ara', 'Ara']];
function openDrawer(tab = D.tab) {
  if (!R.h) return; if (R.flow && tab === 'sayfalar') tab = 'icindekiler'; const was = !drawer.hidden; if (!was) D.back = document.activeElement; D.tab = tab; drawer.hidden = false; if (R.form !== 'desktop' && P.isOpen) close(true); R.$('.rd').dataset.drawer = '1'; R.$('[data-do=drawer]').setAttribute('aria-expanded', 'true');
  const tabs = make('div', 'tabs'); tabs.setAttribute('role', 'group'); tabs.setAttribute('aria-label', 'Kitap içinde gezin'); for (const [k, n] of DTABS) if (!(R.flow && k === 'sayfalar')) { const b = button('', n, () => openDrawer(k)); b.setAttribute('aria-pressed', k === tab); tabs.append(b); } tabs.append(button('ib closeSide', 'Kapat', closeDrawer, 'close', 20));
  const box = make('div', 'dbody ' + tab); drawer.replaceChildren(tabs, box); D.see?.disconnect(); D.see = null; ({ icindekiler: chapters, sayfalar: thumbs, yerimleri: bookmarks, ara: searchBox })[tab](box);
}
function closeDrawer() { if (drawer.hidden) return; const inside = drawer.contains(document.activeElement); drawer.hidden = true; D.see?.disconnect(); D.see = null; D.ctrl?.abort(); delete R.$('.rd').dataset.drawer; R.$('[data-do=drawer]').setAttribute('aria-expanded', 'false'); if (R.query) { R.query = ''; R.remark(); } if (inside) (D.back?.isConnected ? D.back : R.$('[data-do=drawer]')).focus({ preventScroll: true }); }
const toggleDrawer = tab => !drawer.hidden && D.tab === tab ? closeDrawer() : openDrawer(tab);
const leaveDrawer = () => { if (R.form !== 'desktop' || (P.isOpen && innerWidth < 1500)) closeDrawer(); };
function chapters(box) {
  const o = R.book.outline || [], now = R.chapterOf(R.n); if (!o.length) { box.append(make('p', 'muted pad', 'Bu kitabın içindekiler listesi yok. Sayfalar sekmesinden ya da arama ile gezinebilirsin.')); return; }
  const base = Math.min(...o.map(x => x.depth || 0)), up = []; let i = o.indexOf(now); if (i >= 0) for (let d = o[i].depth || 0, j = i; j >= 0; j--) if ((o[j].depth || 0) < d || j === i) { up.push(j); d = o[j].depth || 0; } up.forEach(j => D.open.add(j)); const have = new Set(Store.pageList(R.id, 'tr'));
  const list = make('ul', 'toc'); let hideBelow = Infinity;
  o.forEach((c, j) => { const d = (c.depth || 0) - base; if (d > hideBelow) return; hideBelow = Infinity; const kids = (o[j + 1]?.depth || 0) > (c.depth || 0), shown = D.open.has(j); if (kids && !shown) hideBelow = d;
    const li = make('li'), b = button('rdRow', '', () => { R.go(c.page); leaveDrawer(); }); li.style.setProperty('--d', Math.min(d, 4)); if (j === i) b.setAttribute('aria-current', 'true'); const end = o.find((x, k) => k > j && (x.depth || 0) <= (c.depth || 0))?.page || R.pages + 1; let n = 0; for (const p of have) if (p >= c.page && p < Math.max(end, c.page + 1)) n++;
    b.append(make('span', '', c.title), n ? make('small', 'trn', 'TR') : null || '', make('small', 'num', R.labelOf(c.page))); if (n) b.querySelector('.trn').title = `${n} sayfası çevrilmiş`; li.append(kids ? button('ib tog' + (shown ? ' open' : ''), shown ? 'Alt bölümleri gizle' : 'Alt bölümleri göster', () => { shown ? D.open.delete(j) : D.open.add(j); if (shown && up.includes(j)) up.length = 0; const y = box.scrollTop; box.replaceChildren(); chapters2(box); box.scrollTop = y; }, 'next', 16) : make('i', 'tog'), b); list.append(li); });
  box.append(list); if (!D.quiet) setTimeout(() => list.querySelector('[aria-current]')?.scrollIntoView({ block: 'center' })); D.quiet = false;
}
function chapters2(box) { const keep = new Set(D.open), now = R.chapterOf; D.quiet = true; R.chapterOf = () => null; chapters(box); R.chapterOf = now; D.open = keep; }
function thumbs(box) { // drawn only while in sight, one after the other
  const have = new Set(Store.pageList(R.id, 'tr')), marks = new Set((R.book.marks || []).map(m => +m.page)), grid = make('div', 'rdThumbs'), size = R.views.get(R.n)?.size || { w: 3, h: 4 }, queue = []; let busy = false, alive = true;
  const cells = []; for (let n = 1; n <= R.pages; n++) { const b = button('th', '', () => { R.go(n); leaveDrawer(); }); b.dataset.n = n; b.setAttribute('aria-label', `Sayfa ${R.labelOf(n)}${have.has(n) ? ', çevrilmiş' : ''}${marks.has(n) ? ', yer imi var' : ''}`); const p = make('span', 'pic'); p.style.aspectRatio = `${size.w}/${size.h}`; if (n === R.n) b.setAttribute('aria-current', 'true'); b.append(p, make('span', 'num', R.labelOf(n))); if (have.has(n)) b.append(make('small', 'trn', 'TR')); if (marks.has(n)) p.append(icon('bookmark', 20)); cells.push(b); }
  grid.append(...cells); box.append(grid); const work = async () => { if (busy) return; busy = true; while (queue.length && alive && R.h) { const b = queue.pop(); if (!b.seen || b.done) continue; const c = document.createElement('canvas'); try { await R.h.render(+b.dataset.n, c, { cssWidth: 124, dpr: Math.min(2, devicePixelRatio || 1) }); c.removeAttribute('style'); b.done = true; b.querySelector('.pic').prepend(c); } catch { b.done = true; } } busy = false; };
  D.see = new IntersectionObserver(es => { for (const e of es) { const b = e.target; b.seen = e.isIntersecting; if (b.seen && !b.done) queue.push(b); else if (!b.seen && b.done) { const c = b.querySelector('canvas'); if (c) { R.free(c); c.remove(); } b.done = false; } } work(); }, { root: box, rootMargin: '300px' }); const see = D.see; const stop = see.disconnect.bind(see); see.disconnect = () => { alive = false; stop(); grid.querySelectorAll('canvas').forEach(R.free); };
  cells.forEach(c => D.see.observe(c)); requestAnimationFrame(() => cells[R.n - 1]?.scrollIntoView({ block: 'center' }));
}
function bookmarks(box) { const m = R.book.marks || []; box.append(button('btn', R.bookmarkAt(R.n) ? 'Bu sayfanın yer imini kaldır' : 'Bu sayfaya yer imi koy', () => R.toggleMark(), 'bookmark', 19)); if (!m.length) box.append(make('p', 'muted pad', 'Henüz yer imi yok. Dönmek istediğin sayfalara koy.')); const l = make('ul', 'toc'); for (const x of m) { const li = make('li'), b = button('rdRow', '', () => { R.go(x.page); leaveDrawer(); }); b.append(make('span', '', x.title || 'Sayfa ' + R.labelOf(x.page)), make('small', 'num', 's. ' + R.labelOf(x.page))); li.append(b, button('ib', 'Yer imini kaldır', () => R.toggleMark(x.page), 'close', 17)); l.append(li); } box.append(l); }
function searchBox(box) {
  const f = make('form', 'find sfind'), i = make('input'); i.type = 'search'; i.placeholder = 'Kitapta ara'; i.setAttribute('aria-label', 'Kitapta ara'); i.value = D.q; i.enterKeyHint = 'search'; f.append(icon('search', 21), i); f.onsubmit = e => { e.preventDefault(); search(i.value); if (R.form === 'phone') i.blur(); }; let t; i.oninput = () => { clearTimeout(t); t = setTimeout(() => i.value.trim().length > 2 || !i.value ? search(i.value) : 0, 420); }; D.list = make('div', 'hits'); D.info = make('p', 'small muted num'); D.info.setAttribute('role', 'status'); box.append(f, D.info, D.list); D.input = i; paintHits(); setTimeout(() => i.focus({ preventScroll: true }));
}
async function search(q) {
  q = q.trim().slice(0, 120); D.ctrl?.abort(); D.q = q; D.hits = []; D.show = 80; R.query = q; R.remark(); if (D.input && document.activeElement !== D.input) D.input.value = q; if (!q) { D.busy = false; return paintHits(); } const c = D.ctrl = new AbortController(); D.busy = true; paintHits(); let frame = 0; const seen = new Set();
  const add = h => { if (!h || c.signal.aborted) return; const k = h.n + '|' + h.blockId + '|' + h.snippet; if (seen.has(k)) return; seen.add(k); D.hits.push(h); frame ||= requestAnimationFrame(() => { frame = 0; paintHits(); }); };
  try { for (const h of await R.h.search(q, { signal: c.signal, onHit: add }) || []) add(h); for (const n of Store.pageList(R.id, 'tr')) { if (c.signal.aborted) return; const tr = await Store.pageGet(R.id, 'tr', n); for (const [id, v] of Object.entries(tr?.blocks || {})) { const s = R.flat(v), p = R.locate(s, q, { fold: true })[0]; if (p) add({ n, blockId: id, tr: true, snippet: (p[0] > 46 ? '…' : '') + s.slice(Math.max(0, p[0] - 46), p[1] + 80) + (p[1] + 80 < s.length ? '…' : '') }); } } } catch (e) { if (!c.signal.aborted) console.error(e); }
  if (D.ctrl === c) { D.busy = false; D.hits.sort((a, b) => a.n - b.n); paintHits(); }
}
function paintHits() {
  if (!D.list?.isConnected && D.tab !== 'ara') return; if (!D.list) return; D.info.textContent = !D.q ? 'İngilizce metinde ve çevrilmiş sayfalarda arar.' : D.busy ? `Aranıyor. ${R.num(D.hits.length)} sonuç` : D.hits.length ? `${R.num(D.hits.length)} sonuç` : `“${D.q}” bu kitapta geçmiyor.`; const out = []; let page = 0;
  for (const h of D.hits.slice(0, D.show || 80)) { if (h.n !== page) { page = h.n; const c = R.chapterOf(page); out.push(make('p', 'hpage num', `s. ${R.labelOf(page)}`, c ? make('span', '', c.title) : null)); } const s = make('span', '', lit(h.snippet || '', D.q)); s.lang = h.tr ? 'tr' : 'en'; const b = button('place', '', () => { R.query = D.q; R.go(h.n, { block: h.blockId, flash: true }); R.remark(); D.list.querySelectorAll('.now').forEach(x => x.classList.remove('now')); b.classList.add('now'); leaveSearch(); }); b.append(s, h.tr ? make('small', 'trn', 'TR') : null || ''); out.push(b); }
  if (D.hits.length > (D.show || 80)) out.push(button('btn', 'Daha fazla sonuç', () => { D.show += 80; paintHits(); })); D.list.replaceChildren(...out);
}
const leaveSearch = () => { if (R.form === 'desktop' && !(P.isOpen && innerWidth < 1500)) return; const q = R.query; closeDrawer(); R.query = q; R.remark(); };

/* ---------- selected text ---------- */
let bar, sel = null, selT;
function selection() {
  bar = make('div', 'rdSel'); bar.hidden = true; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Seçili metin'); bar.onpointerdown = e => e.preventDefault(); R.$('.rd').append(bar);
  document.addEventListener('selectionchange', () => { clearTimeout(selT); selT = setTimeout(read, 180); }); R.$('.rdSheet').addEventListener('pointerup', () => { clearTimeout(selT); selT = setTimeout(read, 30); });
}
const tidyText = s => String(s).replace(/(\p{L})[-\u00AD]\s*\n\s*(\p{Ll})/gu, '$1$2').replace(/\s+/g, ' ').trim();
function read() {
  const s = getSelection(); if (!R.open || !s || s.isCollapsed || !s.rangeCount) return hideBar(); const r = s.getRangeAt(0), a = (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement), pane = a?.closest('.rdPane'); if (!pane || a.closest('.editing,textarea')) return hideBar();
  const layer = a.closest('.textLayer'), blk = a.closest('.bk'); if (!layer && !blk) return hideBar(); let text = tidyText(s), context = ''; if (!text) return hideBar();
  if (layer) { const v = R.views.get(R.n), ix = R.indexText(v), i = R.offsetIn(ix, r.startContainer, r.startOffset), j = r.endContainer.nodeType === 3 ? R.offsetIn(ix, r.endContainer, r.endOffset) : -1; if (i >= 0 && j > i) { text = ix.str.slice(i, j).replace(/\s+/g, ' ').trim(); context = sentenceAt(ix.str, i, j); } }
  else context = short(blk.textContent, 420); const box = r.getBoundingClientRect(); let block = blk?.dataset.b; if (layer) block = R.blockAt(R.views.get(R.n), box.left + Math.min(20, box.width / 2), box.top + 6)?.id;
  sel = { text: text.slice(0, 4000), context, lang: layer ? 'en' : blk.lang || 'tr', block, page: R.n }; showBar(box);
}
function showBar(box) {
  const words = sel.text.split(' ').length, act = (label, ico, run) => { const b = button(R.form === 'phone' ? 'ib' : 'sb', label, () => { const s = sel; clear(); run(s); }, ico, 19); return b; }, dots = make('span', 'dots'); for (const [k, n] of COLOURS) { const b = button('dot c-' + k, '', () => { const s = sel; clear(); lightUp(s, k); }); b.setAttribute('aria-label', 'Vurgula, ' + n.toLocaleLowerCase('tr')); b.title = 'Vurgula'; dots.append(b); }
  const main = button('sb main', sel.lang === 'tr' ? 'Açıkla' : 'Çevir ve açıkla', () => { const s = sel; clear(); meaning(s, words); }, 'lens', 19); bar.replaceChildren(main, dots, act('Not al', 'note', s => newNote({ quote: s.text, lang: s.lang, block: s.block, page: s.page })), act('Kopyala', 'copy', s => copy(s.text)), act('Sor', 'chat', s => { C.scope = 'page'; open('sohbet'); C.t.value = `“${short(s.text, 600)}”\n`; C.grow(); paintFoot(); C.t.focus(); C.t.setSelectionRange(C.t.value.length, C.t.value.length); }));
  bar.hidden = false; if (R.form === 'phone' || matchMedia('(pointer:coarse)').matches) { bar.classList.add('low'); bar.style.left = bar.style.top = ''; return; } bar.classList.remove('low'); const o = R.root.getBoundingClientRect(), w = bar.offsetWidth, h = bar.offsetHeight, top = box.top - h - 10 > 64 ? box.top - h - 10 : Math.min(innerHeight - h - 10, box.bottom + 10); bar.style.left = R.clamp(box.left + box.width / 2 - w / 2 - o.left, 8, o.width - w - 8) + 'px'; bar.style.top = top - o.top + 'px';
}
const hideBar = () => { if (bar && !bar.hidden && !bar.contains(document.activeElement)) bar.hidden = true; }, clear = () => { getSelection()?.removeAllRanges(); bar.hidden = true; sel = null; };
function meaning(s, words) { if (words <= 4 && s.lang !== 'tr') return P.define(s.text.replace(/^[\s.,;:()"“”]+|[\s.,;:()"“”]+$/g, ''), s.context, { block: s.block, n: s.page }); E.sel = s.text; explain('selection'); }
function lightUp(s, color) { const v = saveNote({ kind: 'highlight', quote: s.text, color, lang: s.lang, block: s.block, page: s.page }); Shell.toast('Vurgulandı.', { label: 'Not ekle', action: () => { N.edit = v.id; N.filter = 'all'; open('notlar'); panes.notlar.querySelector('.nform textarea')?.focus(); } }); }

/* ---------- a paragraph in hand: correct it, have it explained ---------- */
function tools(id) {
  R.$$('.bkTools').forEach(x => x.remove()); if (!id || !R.usesText()) return; const art = R.$('.rdPane.b .rdArt'), node = art?.querySelector(`[data-b="${CSS.escape(id)}"]`), d = R.data.get(R.n); if (!node || node.matches('figure') || !d?.tr || !R.translated(d, id) || node.lang !== 'tr' || node.closest('.editing')) return;
  const t = make('div', 'bkTools', button('ib', 'Paragrafı açıkla', () => { E.sel = R.flat(R.blocksOf(d).find(b => b.id === id)?.text || R.translated(d, id)); explain('selection'); }, 'lens', 18), button('ib', 'Çeviriyi düzelt', () => edit(id), 'edit', 18)); t.style.top = node.offsetTop + (node.offsetParent === art ? 0 : node.offsetParent?.offsetTop || 0) + 'px'; art.append(t);
}
function edit(id) {
  const art = R.$('.rdPane.b .rdArt'), node = art.querySelector(`[data-b="${CSS.escape(id)}"]`), d = R.data.get(R.n), value = d.tr.blocks[id], n = R.n; R.$$('.bkTools').forEach(x => x.remove()); const f = make('form', 'editing'), rows = Array.isArray(value) ? value : null; let read; f.dataset.for = id;
  if (rows) { const t = make('table'), all = rows.map(r => { const tr = make('tr'), cells = r.map(c => { const a = make('textarea'); a.rows = 1; a.value = c ?? ''; a.setAttribute('aria-label', 'Hücre'); tr.append(make('td', '', a)); return a; }); t.append(tr); return cells; }); f.append(make('div', 'tbl', t)); read = () => all.map(r => r.map(a => a.value.trim())); }
  else { const a = make('textarea'); a.value = value; a.lang = 'tr'; a.setAttribute('aria-label', 'Çeviriyi düzelt'); const grow = () => { a.style.height = 'auto'; a.style.height = a.scrollHeight + 4 + 'px'; }; a.oninput = grow; setTimeout(grow); f.append(a); read = () => a.value.trim(); }
  const src = R.blocksOf(d).find(b => b.id === id); if (!rows && src?.text) { const o = make('p', 'muted small'); o.lang = 'en'; o.textContent = src.text; f.prepend(o); } const tag = node.tagName, hold = tag === 'LI' ? make('li', '', f) : f; const back = () => { hold.replaceWith(node); R.activate(id, { still: true }); };
  f.append(make('div', 'tacts', make('button', 'btn main', 'Düzeltmeyi kaydet'), button('btn', 'Vazgeç', back))); f.onsubmit = e => { e.preventDefault(); const v = read(); if (!v.length) return; hold.replaceWith(node); R.saveEdit(n, id, v); }; f.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); back(); } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) f.requestSubmit(); }; node.replaceWith(hold); f.querySelector('textarea').focus();
}

/* ---------- what the page tells the panel ---------- */
Object.assign(P, {
  mount, open, close, term, covers, tools, openDrawer, toggleDrawer, drawer: () => { if (!drawer.hidden) { const y = drawer.querySelector('.dbody')?.scrollTop, had = D.tab; if (had !== 'ara' && had !== 'sayfalar') { D.quiet = true; openDrawer(had); drawer.querySelector('.dbody').scrollTop = y; } } },
  toggle: () => P.isOpen ? close() : open(P.tab, { focus: true }), shrink: () => { if (P.isOpen) { P.tall = false; cover(); } }, leaving: () => { bar.hidden = true; },
  pageChanged: () => { if (P.isOpen && P.tab === 'terim' && !T.hit) paintTerm(); if (P.isOpen && P.tab === 'acikla' && !E.ctrl) { if (E.mode !== 'selection' && !E.res.has(eKey(E.mode))) E.mode = ''; paintExplain(); } if (P.isOpen && P.tab === 'sohbet' && !C.m.length && !C.live) paintChat(); if (!drawer.hidden && D.tab === 'sayfalar') { drawer.querySelector('.th[aria-current]')?.removeAttribute('aria-current'); const c = drawer.querySelector(`.th[data-n="${R.n}"]`); c?.setAttribute('aria-current', 'true'); c?.scrollIntoView({ block: 'nearest' }); } else P.drawer(); },
  modeChanged: () => { bar.hidden = true; }, shape: () => { const was = P.isOpen; if (was) { close(true); if (R.form === 'desktop') open(P.tab); } else if (R.form === 'desktop' && R.p.panel && innerWidth >= 1360) open(P.tab); closeDrawer(); cover(); },
  bookOpened: () => { chatLoad(); T.hit = null; E.res.clear(); E.mode = ''; E.err = ''; C.err = ''; C.scope = 'page'; D.q = ''; D.hits = []; D.open.clear(); N.edit = N.draft = null; if (R.form === 'desktop' && R.p.panel && innerWidth >= 1360) open('terim'); }, bookClosed: () => { C.ctrl?.abort(); E.ctrl?.abort(); placeCtrl?.abort(); D.ctrl?.abort(); C.ctrl = null; C.live = null; closeDrawer(); close(true); bar.hidden = true; },
  sync: e => { if (!P.isOpen) return; if (P.tab === 'notlar' && e.type === 'note' && !panes.notlar.querySelector('.nform')) paintNotes(); if (P.tab === 'terim' && e.type === 'card' && !T.edit) paintTerm(); },
  escape: () => { if (!bar.hidden) { clear(); return true; } if (P.isOpen && side.contains(document.activeElement) || (P.isOpen && R.form !== 'desktop')) { close(); return true; } if (!drawer.hidden) { closeDrawer(); return true; } return false; }
});
window.ReaderPanel = P;
}
