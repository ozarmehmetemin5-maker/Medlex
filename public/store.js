/* MEDLEX data layer.
   Small records (books, words, notes...) live in memory, IndexedDB and, when signed in, the reader's private account space.
   Page translations are stored one per page and fetched only when a page is opened. */
{
const DB = 'medlex-store', enc = new TextEncoder();
const plain = v => JSON.parse(JSON.stringify(v));
const hex = s => [...enc.encode(s)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 180);
const safe = s => String(s).replace(/[^\w.-]/g, '_').slice(0, 120);

/* ---------- this device ---------- */
let idb = null;
const mem = { docs: new Map(), pages: new Map(), meta: new Map() }; // used when IndexedDB is unavailable
const openDb = () => new Promise(ok => {
  let r; try { r = indexedDB.open(DB, 1); } catch { return ok(null); }
  r.onupgradeneeded = () => { for (const n of ['docs', 'pages', 'meta']) r.result.createObjectStore(n); };
  r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(r.result); };
  r.onerror = r.onblocked = () => ok(null);
  setTimeout(() => ok(null), 4000);
});
const tx = (name, mode, fn) => new Promise((ok, no) => {
  const t = idb.transaction(name, mode), q = fn(t.objectStore(name));
  t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no(t.error || new Error('storage'));
});
const disk = {
  get: (s, k) => idb ? tx(s, 'readonly', o => o.get(k)) : Promise.resolve(mem[s].get(k)),
  put: (s, k, v) => idb ? tx(s, 'readwrite', o => o.put(v, k)) : (mem[s].set(k, v), Promise.resolve()),
  del: (s, k) => idb ? tx(s, 'readwrite', o => o.delete(k)) : (mem[s].delete(k), Promise.resolve()),
  clear: s => idb ? tx(s, 'readwrite', o => o.clear()) : (mem[s].clear(), Promise.resolve()),
  async all(s) {
    if (!idb) return [...mem[s]];
    const [k, v] = await Promise.all([tx(s, 'readonly', o => o.getAllKeys()), tx(s, 'readonly', o => o.getAll())]);
    return k.map((x, i) => [x, v[i]]);
  }
};

/* ---------- records ---------- */
const docs = new Map(), pending = new Map(), ver = {}, chain = {}, listeners = new Set(), pageMem = new Map();
let root = null, uid = null, saidFull = false, wrote = false;
const hidden = new Set();
const id = (type, key) => type + '_' + hex(key);
const emit = e => { for (const f of listeners) try { f(e); } catch (x) { console.error(x); } };
const problem = (code, message) => emit({ kind: 'problem', code, message });
const mark = k => { pending.set(k, 1); return disk.put('meta', 'pending', [...pending.keys()]).catch(() => { }); };
const unmark = k => { pending.delete(k); return disk.put('meta', 'pending', [...pending.keys()]).catch(() => { }); };
const local = p => p.catch(() => problem('device', 'Bu cihazda saklanamadı. Tarayıcının depolama alanı dolu veya kapalı olabilir.'));

/* ---------- account copy: at most three writes at a time, one per document ---------- */
let busy = 0; const line = [];
const turn = () => new Promise(ok => { busy < 3 ? (busy++, ok()) : line.push(ok); });
const done = () => { const n = line.shift(); n ? n() : busy--; };
const pause = ms => new Promise(r => setTimeout(r, ms));
async function write(ref, value) {
  await turn();
  try {
    for (let i = 0; ; i++) try { return await (value === undefined ? ref.delete() : ref.set(value)); }
    catch (e) { if (i < 2 && ['unavailable', 'resource_exhausted'].includes(e?.code)) await pause(900 * 2 ** i * (1 + Math.random())); else throw e; }
  } finally { done(); }
}
function push(k, ref, value) { // k: pending key; value(): current body or undefined for a deletion
  if (!root) return;
  chain[k] = (chain[k] || Promise.resolve()).then(async () => {
    const v = ver[k]; await write(ref(), await value()); wrote = true;
    if (ver[k] === v) { await unmark(k); emit({ kind: 'synced' }); }
  }).catch(e => {
    if (!wrote && ['invalid_argument', 'not_found', 'not-found', 'permission_denied', 'forbidden'].includes(e?.code)) { if (root) { root = null; problem('device-only', 'Bu bağlantıyla açtığında ilerlemen ve notların yalnızca bu cihazda saklanır.'); } return; } // a visitor without an account space here
    if (e?.code === 'quota_exceeded') { if (!saidFull) problem('account-full', 'Hesabındaki MEDLEX alanı doldu. Eski kitapların çevirilerini silersen yer açılır; yeni kayıtlar bu cihazda duruyor.'); saidFull = true; }
    else problem('account', 'Hesabına kaydedilemedi. Kayıt bu cihazda duruyor, sonra yeniden denenecek.');
  });
}
const pushDoc = i => push(i, () => root.doc(i), () => docs.has(i) ? plain(docs.get(i)) : undefined);
const pageRef = k => { const [b, kind, n] = k.split('|'); return root.doc('bk_' + safe(b)).collection('pages').doc(kind + '_' + n); };
const pushPage = k => push('p:' + k, () => pageRef(k), () => disk.get('pages', k));

const Store = {
  put(type, key, value) {
    const i = id(type, key), body = { type, key, value: plain(value) };
    if (JSON.stringify(body).length > 240000) { problem('too-big', 'Bu kayıt çok büyük olduğu için saklanamadı.'); return false; }
    docs.set(i, body); ver[i] = (ver[i] || 0) + 1; mark(i); local(disk.put('docs', i, body)); pushDoc(i); emit({ kind: 'put', type, key }); return true;
  },
  del(type, key) { const i = id(type, key); if (!docs.has(i)) return; docs.delete(i); ver[i] = (ver[i] || 0) + 1; mark(i); local(disk.del('docs', i)); pushDoc(i); emit({ kind: 'del', type, key }); },
  get: (type, key) => docs.get(id(type, key))?.value,
  all: type => { const out = []; for (const d of docs.values()) if (d.type === type) out.push(d.value); return out; },
  on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  status: () => ({ account: !!root, pending: pending.size, device: !!idb }),

  /* page records */
  /* The reader's own page first; for a shared book, then the translation everyone shares. {own: true}: only the reader's. */
  async pageGet(book, kind, n, { own } = {}) {
    const v = await Store.ownPage(book, kind, n); if (v !== undefined || own) return v;
    return hidden.has([safe(book), kind, +n].join('|')) ? undefined : window.Catalog?.page(book, kind, +n);
  },
  async ownPage(book, kind, n) {
    const k = [safe(book), kind, n].join('|');
    if (pageMem.has(k)) return pageMem.get(k);
    let v = await disk.get('pages', k).catch(() => undefined);
    if (v === undefined && root && (Store.get('pages', book)?.[kind] || []).includes(+n)) {
      const s = await pageRef(k).get().catch(() => null);
      if (s?.exists) { v = plain(s.data()).value; disk.put('pages', k, { value: v }).catch(() => { }); }
    } else v = v?.value;
    if (v !== undefined) { pageMem.set(k, v); if (pageMem.size > 60) pageMem.delete(pageMem.keys().next().value); }
    return v;
  },
  async pagePut(book, kind, n, value) {
    const k = [safe(book), kind, n].join('|'), body = { value: plain(value) };
    if (JSON.stringify(body).length > 240000) { problem('too-big', 'Bu sayfanın kaydı çok büyük olduğu için saklanamadı.'); return false; }
    pageMem.set(k, body.value); ver['p:' + k] = (ver['p:' + k] || 0) + 1;
    await local(disk.put('pages', k, body)); mark('p:' + k); pushPage(k);
    const list = Store.get('pages', book) || {}, have = new Set(list[kind] || []);
    if (!have.has(+n)) Store.put('pages', book, { ...list, [kind]: [...have, +n].sort((a, b) => a - b) });
    emit({ kind: 'page', book, page: +n, what: kind }); return true;
  },
  async pageDel(book, kind, n, { keepShared } = {}) {
    if (!keepShared) hidden.add([safe(book), kind, +n].join('|')); // a shared page set aside: the reader asked for a fresh translation
    if (!(Store.get('pages', book)?.[kind] || []).includes(+n)) return emit({ kind: 'page', book, page: +n, what: kind });
    const k = [safe(book), kind, n].join('|'); pageMem.delete(k); ver['p:' + k] = (ver['p:' + k] || 0) + 1;
    await disk.del('pages', k).catch(() => { }); mark('p:' + k); push('p:' + k, () => pageRef(k), () => undefined);
    const list = Store.get('pages', book); if (list) Store.put('pages', book, { ...list, [kind]: (list[kind] || []).filter(x => x !== +n) });
    emit({ kind: 'page', book, page: +n, what: kind });
  },
  pageList(book, kind) {
    const own = Store.get('pages', book)?.[kind] || [], more = kind === 'tr' ? (window.Catalog?.pages(book) || []).filter(n => !own.includes(n) && !hidden.has([safe(book), kind, n].join('|'))) : [];
    return more.length ? [...own, ...more].sort((a, b) => a - b) : own;
  },
  async pageDrop(book) { const list = Store.get('pages', book) || {}; for (const kind of Object.keys(list)) for (const n of list[kind]) await Store.pageDel(book, kind, n, { keepShared: true }); Store.del('pages', book); }
};

/* ---------- start ---------- */
async function start() {
  idb = await openDb();
  for (const [k, v] of await disk.all('docs').catch(() => [])) if (v?.type) docs.set(k, v);
  for (const k of await disk.get('meta', 'pending').catch(() => []) || []) pending.set(k, 1);
  let owner = await disk.get('meta', 'uid').catch(() => null);
  try { // records written by the first MEDLEX version
    const old = JSON.parse(localStorage.getItem('medlex:docs') || 'null');
    if (old) {
      const was = new Set(JSON.parse(localStorage.getItem('medlex:pending') || '[]')); owner ||= JSON.parse(localStorage.getItem('medlex:uid') || 'null');
      for (const [k, v] of Object.entries(old)) if (v?.type && !docs.has(k)) { docs.set(k, v); await disk.put('docs', k, v); if (was.has(k)) pending.set(k, 1); }
      for (const k of was) if (!docs.has(k)) pending.set(k, 1);
      await disk.put('meta', 'pending', [...pending.keys()]);
      if (idb) for (const k of ['docs', 'pending']) localStorage.removeItem('medlex:' + k);
    }
  } catch { }
  emit({ kind: 'load' });
  account(owner).catch(() => problem('account', 'Hesabındaki kayıtlara ulaşılamadı; bu cihazdakiler gösteriliyor.'));
}
async function account(owner) {
  const [db, user] = await Promise.all([window.claude?.use?.('db'), window.claude?.use?.('user')]);
  uid = await user?.id?.(); if (!db || !uid) return;
  if (await user.can?.('data.write') === false) return; // may look, may not write: everything stays on this device
  if (owner && owner !== uid) { // someone else used this browser: their records must not be mixed in or shown
    docs.clear(); pending.clear(); pageMem.clear();
    await Promise.all([disk.clear('docs'), disk.clear('pages'), disk.put('meta', 'pending', [])]);
  }
  const col = db.collection('data/users/' + uid), snap = await col.get(), seen = new Set();
  for (const d of snap.docs) {
    const v = d.data(); if (!v?.type) continue; seen.add(d.id);
    if (!pending.has(d.id)) { docs.set(d.id, plain(v)); disk.put('docs', d.id, plain(v)).catch(() => { }); }
  }
  if (!snap.metadata?.fromCache) for (const k of [...docs.keys()]) if (!seen.has(k) && !pending.has(k)) { docs.delete(k); disk.del('docs', k).catch(() => { }); } // removed on another device
  root = col; await disk.put('meta', 'uid', uid).catch(() => { });
  for (const k of [...pending.keys()]) k.startsWith('p:') ? pushPage(k.slice(2)) : pushDoc(k);
  emit({ kind: 'load' });
}
Store.ready = start();
window.Store = Store;
}
