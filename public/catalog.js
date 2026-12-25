/* MEDLEX shared library (Ortak Kütüphane), data side.
   One copy of every shared book lives on the server: the file and cover as assets, the record in db `catalog/<id>`, finished
   translations in `catalog/<id>/pages/tr_<n>`. Only administrators (editors of MEDLEX) can write there; the server enforces it.
   Drafts and withdrawn books are in `drafts`, which readers cannot read at all.
   Whatever a reader does (place, notes, marks, lists) goes into the reader's own space through Store and never touches the catalogue. */
{
const plain = v => JSON.parse(JSON.stringify(v)), wait = ms => new Promise(r => setTimeout(r, ms));
const text = (v, n) => typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').trim().slice(0, n) : '';
const int = v => Number.isFinite(+v) ? Math.max(0, Math.round(+v)) : 0;
const ref = v => /^[\w-]{8,80}$/.test(v || '') ? v : '';
const MAX = 32 * 1024 * 1024, WHOLE = 8 * 1024 * 1024; // the store takes at most 32 MiB in one piece; PDFs above 8 MiB travel in parts (parts.js), so their size is bounded only by the free space

/* Licences. share: may finished translations (an adaptation) be offered to everyone? */
const LICENCES = {
  own: { name: 'Kendi eserimiz', share: true, note: 'Hak sahibi bu kitabı MEDLEX okurlarına açtı.' },
  pd: { name: 'Kamu malı / CC0', share: true, url: 'https://creativecommons.org/publicdomain/' },
  by: { name: 'CC BY 4.0', share: true, url: 'https://creativecommons.org/licenses/by/4.0/', cite: true },
  'by-sa': { name: 'CC BY-SA 4.0', share: true, url: 'https://creativecommons.org/licenses/by-sa/4.0/', cite: true },
  'by-nc': { name: 'CC BY-NC 4.0', share: true, url: 'https://creativecommons.org/licenses/by-nc/4.0/', cite: true, nc: true },
  'by-nc-sa': { name: 'CC BY-NC-SA 4.0', share: true, url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/', cite: true, nc: true },
  'by-nd': { name: 'CC BY-ND 4.0', share: false, url: 'https://creativecommons.org/licenses/by-nd/4.0/', cite: true },
  'by-nc-nd': { name: 'CC BY-NC-ND 4.0', share: false, url: 'https://creativecommons.org/licenses/by-nc-nd/4.0/', cite: true, nc: true },
  perm: { name: 'Hak sahibinden yazılı izin', share: null, cite: true }
};
const licenceOf = e => LICENCES[e?.licence?.kind] || null;
const mayShare = e => { const l = licenceOf(e); return !!l && (l.share === null ? !!e.licence.translate : l.share); };

function clean(raw, id) { // a stored record, made safe to draw and to open
  if (!raw || typeof raw !== 'object' || !ref(id)) return null;
  const kind = raw.kind === 'text' ? 'text' : 'pdf', lic = raw.licence || {};
  return { id, kind, title: text(raw.title, 300) || 'Adsız kitap', author: text(raw.author, 200), year: int(raw.year), edition: text(raw.edition, 40), publisher: text(raw.publisher, 120), isbn: text(raw.isbn, 20), lang: text(raw.lang, 12), branch: text(raw.branch, 40) || 'Diğer', pages: int(raw.pages), size: int(raw.size), fileName: text(raw.fileName, 160), labels: typeof raw.labels === 'string' ? raw.labels.slice(0, 2000) : null,
    outline: (Array.isArray(raw.outline) ? raw.outline : []).slice(0, 700).map(o => ({ title: text(o?.title, 200), page: int(o?.page) || 1, depth: Math.min(5, int(o?.depth)) })).filter(o => o.title),
    about: text(raw.about, 1200), shelves: [...new Set((Array.isArray(raw.shelves) ? raw.shelves : []).map(s => text(s, 60)).filter(Boolean))].slice(0, 6), file: ref(raw.file), cover: ref(raw.cover), parts: Math.min(100000, int(raw.parts)), goal: raw.goal === 'draft' ? 'draft' : 'live', pick: !!raw.pick,
    licence: { kind: LICENCES[lic.kind] ? lic.kind : '', holder: text(lic.holder, 200), source: /^https:\/\/\S+$/.test(lic.source || '') ? lic.source.slice(0, 500) : '', note: text(lic.note, 600), translate: !!lic.translate, confirmed: int(lic.confirmed) },
    tr: [...new Set((Array.isArray(raw.tr) ? raw.tr : []).map(int).filter(Boolean))].sort((a, b) => a - b), added: int(raw.added), updated: int(raw.updated), status: ['live', 'draft', 'off', 'uploading'].includes(raw.status) ? raw.status : 'live' };
}

/* ---------- the book that ships with MEDLEX ---------- */
const demo = window.DemoBook, SHIPPED = demo?.shared ? clean({ ...demo.shared, title: demo.title, author: demo.author, year: demo.year, branch: demo.branch, kind: 'pdf', status: 'live', tr: demo.shared.tr }, demo.shared.id) : null;
if (SHIPPED) SHIPPED.shipped = true;

/* ---------- state ---------- */
const live = new Map(), draft = new Map(), fns = new Set(), pageMem = new Map(), C = { state: 'loading', admin: false, assets: null, db: null, shelves: [] };
const emit = () => { for (const f of fns) try { f(); } catch (e) { console.error(e); } };
const books = () => { const out = [...live.values()].filter(e => e.status === 'live' && (e.file || e.parts || e.shipped)); if (SHIPPED && !live.has(SHIPPED.id)) out.unshift(SHIPPED); return out; };
const get = id => { const e = live.get(id) || (SHIPPED?.id === id ? SHIPPED : null); return e && e.status !== 'off' ? e : C.admin ? draft.get(id) || (e?.shipped ? e : null) : null; };
function take(map, docs) { map.clear(); for (const d of docs) { const e = clean(d.data(), d.id); if (!e) continue; if (SHIPPED?.id === e.id) { e.shipped = true; e.tr = SHIPPED.tr; e.pages = SHIPPED.pages; e.outline = SHIPPED.outline; e.labels = SHIPPED.labels; } map.set(e.id, e); } }
const remember = () => { try { localStorage.setItem('medlex:ortak', JSON.stringify({ books: [...live.values()].slice(0, 200), shelves: C.shelves })); } catch { } };

async function start() {
  try { const old = JSON.parse(localStorage.getItem('medlex:ortak') || 'null'); for (const b of old?.books || []) { const e = clean(b, b.id); if (e) { e.shipped = SHIPPED?.id === e.id; live.set(e.id, e); } } C.shelves = Array.isArray(old?.shelves) ? old.shelves.map(s => text(s, 60)).filter(Boolean) : []; } catch { }
  if (!window.claude?.use) { C.state = 'local'; return emit(); }
  const use = async n => { try { return await window.claude.use(n); } catch { return null; } };
  const [db, user] = await Promise.all([use('db'), use('user')]);
  if (!db) { C.state = 'local'; return emit(); }
  C.db = db; C.admin = !!await user?.canEdit?.();
  await new Promise(ok => {
    const slow = setTimeout(() => { if (C.state === 'loading') { C.state = 'slow'; emit(); } ok(); }, 10000);
    db.collection('catalog').onSnapshot(s => { if (s.metadata?.fromCache && !s.docs.length && live.size) return; take(live, s.docs); C.state = 'ready'; remember(); clearTimeout(slow); emit(); ok(); }, () => { C.state = 'error'; clearTimeout(slow); emit(); ok(); });
    db.doc('shelves/order').onSnapshot(s => { C.shelves = (Array.isArray(s.data?.()?.list) ? s.data().list : []).map(x => text(x, 60)).filter(Boolean); remember(); emit(); }, () => { });
    if (C.admin) db.collection('drafts').onSnapshot(s => { take(draft, s.docs); emit(); }, () => { });
  });
  if (C.admin) { C.assets = await use('assets'); emit(); }
}

/* ---------- reading ---------- */
const manifest = async (id, at = where(id)) => { const s = await C.db.doc(`${at}/${id}/files/main`).get(); return s.exists ? plain(s.data()) : null; };
const loans = new Map(); // book id -> download under way
class CatalogError extends Error { constructor(code, message) { super(message); this.code = code; } }
async function download(e, { signal, onProgress } = {}) {
  let r; try { r = await fetch(e.shipped ? demo.url : '/_blob/' + e.file, { signal }); } catch (x) { if (signal?.aborted) throw x; throw new CatalogError('offline', 'Kitap getirilemedi. İnternet bağlantını denetleyip yeniden dene.'); }
  if (!r.ok) throw new CatalogError('gone', 'Bu kitabın dosyasına şu anda ulaşılamıyor.');
  const parts = [], reader = r.body?.getReader?.(); let got = 0;
  if (!reader) parts.push(await r.blob()); else for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; if (got > MAX * 1.1) { reader.cancel(); throw new CatalogError('gone', 'Bu kitabın dosyası beklenenden büyük.'); } onProgress?.(e.size ? Math.min(1, got / e.size) : 0, got); }
  return new File(parts, e.fileName || (e.kind === 'text' ? 'kitap.txt' : 'kitap.pdf'), { type: e.kind === 'text' ? 'text/plain' : 'application/pdf' });
}
/* Makes the book readable in this visit. The file comes from the shared store each time and is not kept on the device. */
async function borrow(id, opt = {}) {
  if (await Books.hasFile(id)) return;
  const e = get(id); if (!e) throw new CatalogError('withdrawn', 'Bu kitap Ortak Kütüphane’den kaldırıldı.');
  if (e.status === 'uploading') throw new CatalogError('early', 'Bu kitabın yüklenmesi henüz bitmedi.');
  if (e.parts) { // stays on the server: only the parts a page needs are fetched
    let list; try { list = await manifest(id); } catch { throw new CatalogError('offline', 'Kitap getirilemedi. İnternet bağlantını denetleyip yeniden dene.'); }
    if (!Parts.sound(list)) throw new CatalogError('gone', 'Bu kitabın dosyasına şu anda ulaşılamıyor.'); return Books.link(id, Parts.source(list), record(id));
  }
  if (!loans.has(id)) loans.set(id, download(e, opt).then(f => Books.lend(id, f, record(id))).finally(() => loans.delete(id)));
  return loans.get(id);
}
/* The reader's own record of a shared book: private, separate for everyone. A book the reader also added alone keeps its own record. */
const META = ['kind', 'title', 'author', 'year', 'edition', 'publisher', 'isbn', 'lang', 'branch', 'pages', 'size', 'fileName', 'outline', 'labels'];
function record(id) {
  const e = get(id), had = Store.get('book', id); if (!e) return had || null; if (had && !had.shared) return had;
  const meta = Object.fromEntries(META.map(k => [k, plain(e[k] ?? null)])), base = had || { id, shared: true, list: false, fav: false, collections: [], tags: [], status: 'new', added: Date.now(), progress: { page: 1, maxPage: 0, read: [], minutes: 0 } };
  return { ...base, ...meta };
}
function keep(id, change) { const r = record(id); if (!r) return null; const next = { ...r, ...(typeof change === 'function' ? change(r) : change) }; Store.put('book', id, next); return next; }
async function page(id, kind, n) {
  if (kind !== 'tr') return undefined; const e = get(id); if (!e || !e.tr.includes(+n)) return undefined;
  if (e.shipped) return plain(demo.shared.pagesTr?.[n] || demo.tr[n]);
  const k = id + '|' + n; if (pageMem.has(k)) return pageMem.get(k);
  try { const s = await C.db.doc(`catalog/${id}/pages/tr_${+n}`).get(), v = s.exists ? plain(s.data()).value : undefined; if (v && typeof v === 'object' && v.blocks) { pageMem.set(k, v); if (pageMem.size > 40) pageMem.delete(pageMem.keys().next().value); return v; } } catch { }
  return undefined;
}

/* ---------- administration: every write below is refused by the server for anyone else ---------- */
const need = () => { if (!C.admin || !C.db) throw new CatalogError('forbidden', 'Bu işlem yalnızca MEDLEX yöneticisine açık.'); };
const WHY = { too_large: 'Düz metin dosyaları en çok 32 MB olabilir. Büyük kitapların PDF sürümünü ekle.', file_gone: 'Kitap dosyası artık okunamıyor. Taşınmış ya da silinmiş olabilir; aynı dosyayı yeniden seçip devam et.', unsupported_type: 'Bu dosya türü ortak depoya konamıyor. PDF veya düz metin kullan.', quota_or_state: 'Ortak depoda yer kalmadı. Kullanılmayan bir kitabı kalıcı olarak silersen yer açılır.', rate_limited: 'Çok sık denendi. Biraz bekleyip yeniden dene.', quota_exceeded: 'Ortak kayıt alanı doldu.', invalid_argument: 'Kayıt yazılamadı. Yönetici yetkin değişmiş olabilir; sayfayı yenile.', not_granted: 'Ortak depoya yükleme izni yok. Sayfayı yenileyip yeniden dene.', invalid_request: 'Dosya okunamadı. Düz metin dosyaları UTF-8 biçiminde olmalı.' };
for (const k of ['not_found', 'not-found', 'permission_denied', 'forbidden']) WHY[k] = WHY.invalid_argument;
const errorText = e => e instanceof CatalogError ? e.message : window.Books?.errorText?.(e) || WHY[e?.code] || 'İşlem tamamlanamadı. Bağlantını denetleyip yeniden dene.';
const once = async fn => { try { return await fn(); } catch (e) { if (!['store_unavailable', 'unavailable'].includes(e?.code)) throw e; await wait(900 + Math.random() * 600); return fn(); } };
const where = id => live.has(id) || !draft.has(id) ? 'catalog' : 'drafts';
function body(e) { const { shipped, status, ...b } = e; return plain({ ...b, status }); }
const problems = e => [!e.title && 'Kitap adını yaz.', !e.licence.kind && 'Telif durumunu seç.', !e.licence.holder && e.licence.kind !== 'pd' && 'Hak sahibini yaz.', licenceOf(e)?.url && e.licence.kind !== 'pd' && !e.licence.source && 'Kitabın açık lisanslı kaynağının adresini yaz (https ile başlamalı).', e.licence.kind === 'perm' && e.licence.note.length < 10 && 'Aldığın iznin kimden, ne zaman ve hangi kapsamda olduğunu yaz.', !e.licence.confirmed && 'Kitabı herkese açma hakkın olduğunu onayla.'].filter(Boolean);

async function add({ file, book, cover, fields, status, onPhase = () => { }, signal }) {
  need(); if (!C.assets) throw new CatalogError('forbidden', 'Ortak depoya yükleme bu görünümde kapalı. Yönetici hesabınla giriş yap.');
  const big = book.kind === 'pdf' && file.size > WHOLE; if (!big && file.size > MAX) throw { code: 'too_large' }; if (book.kind === 'epub') throw new CatalogError('type', 'EPUB dosyaları ortak depoya konamıyor. Kitabın PDF sürümünü ekle.');
  if (get(book.id) || draft.has(book.id)) throw new CatalogError('dup', 'Bu kitap zaten Ortak Kütüphane’de.');
  const e = clean({ ...book, ...fields, fileName: file.name, size: file.size, added: Date.now(), updated: Date.now(), status }, book.id), wrong = status === 'live' ? problems(e) : []; if (wrong.length) throw new CatalogError('fields', wrong[0]);
  if (big) return begin(e, file, cover, status);
  const up = []; const stop = () => { if (signal?.aborted) throw new CatalogError('cancelled', 'Yükleme durduruldu.'); };
  try {
    onPhase('Kitap ortak depoya yükleniyor'); const f = await once(() => C.assets.upload(file, { type: e.kind === 'text' ? 'text/plain' : 'application/pdf' })); up.push(f.id); e.file = f.id; stop();
    if (cover) { onPhase('Kapak yükleniyor'); const c = await once(() => C.assets.upload(cover, { type: cover.type || 'image/jpeg' })); up.push(c.id); e.cover = c.id; stop(); }
    onPhase('Kayıt yazılıyor'); await once(() => C.db.doc(`${status === 'live' ? 'catalog' : 'drafts'}/${e.id}`).set(body(e))); return e;
  } catch (x) { await Promise.all(up.map(a => C.assets.delete(a).catch(() => { }))); throw x; } // leave no file without a record
}
/* ---------- large books: sent in parts, can stop and go on ----------
   The record waits among the drafts as "uploading" with the list of finished parts, so any administrator can finish it on any device with the same file. */
let job = null; const jobNote = change => { if (job) Object.assign(job, change); for (const f of jobFns) f(job); }, jobFns = new Set();
async function room(size) { const u = await C.assets.list().then(r => r.usage).catch(() => null); if (!u) return; const free = u.maxBytes - u.bytes, needs = Parts.stored(size); if (needs > free || Parts.count(size) + 1 > u.maxFiles - u.files) throw new CatalogError('room', `Ortak depoda yeterli yer yok: kitap ${mb(needs)}, boş alan ${mb(Math.max(0, free))}. Yer açmak için kullanılmayan bir kitabı kalıcı olarak sil.`); }
const mb = n => n >= 1e9 ? (n / 1e9).toLocaleString('tr-TR', { maximumFractionDigits: 2 }) + ' GB' : Math.round(n / 1e6).toLocaleString('tr-TR') + ' MB';
const busy = () => { if (job && job.state !== 'done') throw new CatalogError('busy', 'Şu anda başka bir kitap yükleniyor. O bitince ya da durdurulunca yeniden dene.'); };
async function begin(e, file, cover, status) {
  busy(); await room(file.size); e = { ...e, status: 'uploading', goal: status, parts: Parts.count(file.size), size: file.size };
  if (cover) e.cover = (await once(() => C.assets.upload(cover, { type: cover.type || 'image/jpeg' }))).id;
  try { await once(() => C.db.doc('drafts/' + e.id).set(body(e))); } catch (x) { if (e.cover) await C.assets.delete(e.cover).catch(() => { }); throw x; }
  draft.set(e.id, e); emit(); run(e.id, file, null); return e;
}
async function resume(id, file) { // the same file, chosen again
  need(); busy(); const e = draft.get(id); if (!e || e.status !== 'uploading') throw new CatalogError('gone', 'Yarım kalan yükleme bulunamadı.');
  if (await Books.idOf(file) !== id) throw new CatalogError('other', 'Bu, yarım kalan kitabın dosyası değil. Aynı dosyayı seç.');
  run(id, file, await manifest(id, 'drafts'));
}
function run(id, file, had) {
  const ctrl = new AbortController(), marks = [], e = draft.get(id); let lock = null; const leave = ev => { ev.preventDefault(); ev.returnValue = ''; };
  job = { id, title: e.title, size: file.size, sent: 0, rate: 0, left: null, state: 'run', note: '', file, pause() { ctrl.abort(); } }; jobNote({}); addEventListener('beforeunload', leave); navigator.wakeLock?.request?.('screen').then(l => { if (job?.state === 'run') lock = l; else l.release(); }, () => { });
  const progress = (sent, size) => { const now = performance.now(); marks.push([now, sent]); while (marks.length > 2 && now - marks[0][0] > 30000) marks.shift(); const [t0, s0] = marks[0], rate = now - t0 > 1500 ? (sent - s0) / (now - t0) * 1000 : 0; jobNote({ sent, rate, left: rate ? (size - sent) / rate : null, state: 'run', note: '' }); };
  const finished = (async () => {
    try {
      const list = await Parts.send(file, { had, signal: ctrl.signal, upload: b => C.assets.upload(b, { type: 'application/pdf' }), save: l => C.db.doc(`drafts/${id}/files/main`).set(l), onProgress: progress, onWait: w => { marks.length = 0; jobNote({ rate: 0, left: null, note: w === 'offline' ? 'Bağlantı yok. Gelince kaldığı yerden sürecek.' : w === 'busy' ? 'Depo yoğun, biraz sonra sürecek.' : 'Bağlantı zayıf, yeniden deneniyor.' }); } });
      jobNote({ state: 'check', note: 'Yüklenen dosya denetleniyor', left: null }); for (const i of new Set([0, list.ids.length >> 1, list.ids.length - 1])) await Parts.check(list, i);
      const now = draft.get(id); if (!now) throw new DOMException('stopped', 'AbortError'); const done = { ...now, status: now.goal, updated: Date.now() }, at = now.goal === 'live' ? 'catalog' : 'drafts';
      if (at === 'catalog') { await once(() => C.db.doc(`catalog/${id}/files/main`).set(list)); await once(() => C.db.doc('catalog/' + id).set(body(done))); await once(() => C.db.doc(`drafts/${id}/files/main`).delete()); await once(() => C.db.doc('drafts/' + id).delete()); } else await once(() => C.db.doc('drafts/' + id).set(body(done)));
      jobNote({ state: 'done', note: '', file: null });
    } catch (x) { if (x?.name === 'AbortError') jobNote({ state: 'paused', note: '', rate: 0, left: null }); else jobNote({ state: 'failed', note: x?.code === 'quota_or_state' ? 'Ortak depoda yer kalmadı. Yer açıp devam edebilirsin.' : errorText(x), rate: 0, left: null }); }
    finally { removeEventListener('beforeunload', leave); lock?.release?.().catch(() => { }); }
  })(); job.over = finished;
}
const goOn = async () => { const j = job; if (!j?.file || !['paused', 'failed'].includes(j.state)) return; await room(j.size - j.sent); run(j.id, j.file, await manifest(j.id, 'drafts')); };
async function sentOf(id) { const l = await manifest(id, 'drafts').catch(() => null), e = draft.get(id); if (!l || !e) return 0; const n = l.ids.filter(Boolean).length; return Math.min(1, n / l.ids.length); }
async function dropParts(list, onStep = () => { }) { const ids = (list?.ids || []).filter(Boolean); let k = 0; const lane = async () => { while (ids.length) { const a = ids.shift(); await once(() => C.assets.delete(a)).catch(() => { }); onStep(++k); } }; await Promise.all([lane(), lane(), lane(), lane()]); }
/* Parts that no record points at: left by a tab closed at the wrong moment. Refuses to guess when a list cannot be read. */
async function strays() {
  need(); if (job && !['done', 'paused', 'failed'].includes(job.state)) throw new CatalogError('busy', 'Yükleme sürerken temizlik yapılamaz.'); const used = new Set(), { assets } = await C.assets.list();
  for (const [c, m] of [['catalog', live], ['drafts', draft]]) { const snap = await C.db.collection(c).get(); if (snap.metadata?.fromCache) throw new CatalogError('offline', 'Kayıtlar okunamadı. Biraz sonra yeniden dene.'); for (const d of snap.docs) { const e = clean(d.data(), d.id); if (!e) continue; used.add(e.file); used.add(e.cover); if (e.parts) for (const a of (await manifest(e.id, c))?.ids || []) used.add(a); } }
  return assets.filter(a => !used.has(a.id) && Date.now() - Date.parse(a.createdAt) > 3600e3);
}
async function sweep(list) { need(); await dropParts({ ids: list.map(a => a.id) }); }

async function update(id, fields, cover) {
  need(); const e = get(id) || draft.get(id); if (!e) throw new CatalogError('gone', 'Kitap bulunamadı.'); const next = clean({ ...e, ...fields, updated: Date.now() }, id); next.shipped = e.shipped;
  if (e.status === 'live') { const w = problems(next); if (w.length && !e.shipped) throw new CatalogError('fields', w[0]); }
  let old = ''; if (cover) { next.cover = (await once(() => C.assets.upload(cover, { type: cover.type || 'image/jpeg' }))).id; old = e.cover; }
  await once(() => C.db.doc(`${where(id)}/${id}`).set(body(next))); if (old) C.assets?.delete(old).catch(() => { });
}
async function setStatus(id, status) { // withdrawing moves the record out of the readers' reach; file, cover and translations stay
  need(); const e = get(id) || draft.get(id) || (SHIPPED?.id === id ? { ...SHIPPED } : live.get(id)); if (!e) throw new CatalogError('gone', 'Kitap bulunamadı.');
  if (status === 'live') { const w = problems(e); if (w.length && !e.shipped) throw new CatalogError('fields', w[0]); }
  if (e.shipped) return void await once(() => C.db.doc('catalog/' + id).set(body({ ...e, status: status === 'live' ? 'live' : 'off', updated: Date.now() })));
  const [to, from] = status === 'live' ? ['catalog', 'drafts'] : ['drafts', 'catalog'];
  if (e.status === 'uploading') throw new CatalogError('early', 'Bu kitabın yüklenmesi henüz bitmedi.');
  if (e.parts) { const l = await manifest(id, from); if (!Parts.sound(l)) throw new CatalogError('gone', 'Kitabın dosya listesi okunamadı.'); await once(() => C.db.doc(`${to}/${id}/files/main`).set(l)); } // the way to the file moves along, so readers lose it with the book
  await once(() => C.db.doc(`${to}/${id}`).set(body({ ...e, status, updated: Date.now() }))); await once(() => C.db.doc(`${from}/${id}`).delete()); if (e.parts) await once(() => C.db.doc(`${from}/${id}/files/main`).delete());
}
async function destroy(id, onStep = () => { }) { // for good, for everyone: record first, so that nobody meets a book without a file
  need(); const e = get(id) || draft.get(id); if (!e || e.shipped) return; if (job?.id === id && job.state !== 'done') { job.pause(); await job.over; job = null; jobNote({}); }
  const lists = e.parts ? [await manifest(id, 'catalog').catch(() => null), await manifest(id, 'drafts').catch(() => null)] : [];
  for (const c of ['catalog', 'drafts']) await once(() => C.db.doc(`${c}/${id}`).delete());
  for (const n of e.tr) await once(() => C.db.doc(`catalog/${id}/pages/tr_${n}`).delete()).catch(() => { }); for (const a of [e.file, e.cover]) if (a) await C.assets?.delete(a).catch(() => { });
  const all = new Set(lists.flatMap(l => l?.ids || []).filter(Boolean)); if (all.size) { await dropParts({ ids: [...all] }, k => onStep(k, all.size)); for (const c of ['catalog', 'drafts']) await once(() => C.db.doc(`${c}/${id}/files/main`).delete()).catch(() => { }); }
}
const ownPages = id => (Store.get('pages', id)?.tr || []);
async function share(id, onPage = () => { }) { // offers the administrator's own finished translations to every reader
  need(); const e = get(id) || draft.get(id); if (!e || e.shipped) return 0; if (!mayShare(e)) throw new CatalogError('licence', 'Bu kitabın lisansı çevirisinin paylaşılmasına izin vermiyor. Okurlar kendi çevirilerini yaptırabilir.');
  const done = new Set(e.tr); let k = 0; const mine = ownPages(id);
  for (const n of mine) { const v = await Store.pageGet(id, 'tr', n, { own: true }); if (!v?.blocks || v.missing || v.cut) continue; const clear = plain(v); await once(() => C.db.doc(`catalog/${id}/pages/tr_${n}`).set({ value: clear })); pageMem.delete(id + '|' + n); done.add(n); onPage(++k, mine.length); }
  await once(() => C.db.doc(`${where(id)}/${id}`).set(body({ ...e, tr: [...done], updated: Date.now() }))); return k;
}
async function unshare(id) { need(); const e = get(id) || draft.get(id); if (!e || e.shipped) return; await once(() => C.db.doc(`${where(id)}/${id}`).set(body({ ...e, tr: [], updated: Date.now() }))); for (const n of e.tr) { pageMem.delete(id + '|' + n); await once(() => C.db.doc(`catalog/${id}/pages/tr_${n}`).delete()).catch(() => { }); } }
async function saveShelves(list) { need(); await once(() => C.db.doc('shelves/order').set({ list: [...new Set(list.map(s => text(s, 60)).filter(Boolean))].slice(0, 60) })); }
async function renameShelf(from, to) { need(); to = text(to, 60); if (!to || to === from) return; for (const [c, m] of [['catalog', live], ['drafts', draft]]) for (const e of m.values()) if (e.shelves.includes(from)) await once(() => C.db.doc(`${c}/${e.id}`).set(body({ ...e, shelves: [...new Set(e.shelves.map(s => s === from ? to : s))] }))); await saveShelves(shelfOrder().map(s => s === from ? to : s)); }
const shelvesOf = e => e.shelves.length ? e.shelves : [e.branch];
const shelfOrder = () => { const names = new Set(C.shelves), rest = new Set(); for (const e of [...books(), ...(C.admin ? draft.values() : [])]) for (const s of shelvesOf(e)) if (!names.has(s)) rest.add(s); return [...names, ...[...rest].sort((a, b) => a.localeCompare(b, 'tr'))]; };

window.Catalog = { get job() { return job; }, onJob: f => { jobFns.add(f); }, resume, goOn, sentOf, strays, sweep, room, mb, LICENCES, MAX, licenceOf, mayShare, books, get, has: id => !!get(id), all: () => [...books(), ...(SHIPPED && live.get(SHIPPED.id)?.status === 'off' ? [live.get(SHIPPED.id)] : []), ...draft.values()], record, keep, borrow, page, pages: id => get(id)?.tr || [], ownPages,
  coverUrl: id => { const e = get(id); return !e ? null : e.cover ? '/_blob/' + e.cover : e.shipped ? demo.shared.coverUrl : null; }, shelvesOf, shelfOrder, on: f => { fns.add(f); return () => fns.delete(f); }, state: () => C.state, get admin() { return C.admin; }, canUpload: () => !!C.assets, storage: async () => (await C.assets?.list?.().catch(() => null))?.usage || null,
  add, update, setStatus, destroy, share, unshare, saveShelves, renameShelf, problems, errorText, ready: null };
Catalog.ready = Store.ready.then(start).catch(() => { C.state = 'error'; emit(); });
}
