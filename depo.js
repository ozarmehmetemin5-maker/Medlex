/* MEDLEX storage: records (small JSON documents) and files (books, parts, covers), kept on disk.
   To move to Firestore + Cloud Storage, write another class with the same methods (they may be async, the server awaits them)
   and let blob() in server.js stream the object instead of reading a path.
     get(path) -> value | undefined        list(collection) -> [[id, value]]   direct children only
     set(path, value)   del(path)          used(prefix) -> bytes of the records below a path
     putFile(tempPath, type, size) -> id   file(id) -> {path, type, size} | null
     delFile(id)                           files() -> [{id, type, size, created}] */
'use strict';
const fs = require('node:fs'), fsp = require('node:fs/promises'), path = require('node:path'), { createHash, randomBytes } = require('node:crypto');

class DiskStore {
  constructor(dir) {
    this.dir = path.resolve(dir); this.docs = new Map(); this.kids = new Map(); this.blobs = new Map(); this.sizes = new Map(); this.line = new Map();
    for (const d of ['kayit', 'dosya', 'gecici']) fs.mkdirSync(path.join(this.dir, d), { recursive: true });
    for (const f of fs.readdirSync(path.join(this.dir, 'gecici'))) fs.rmSync(path.join(this.dir, 'gecici', f), { force: true });
    for (const f of fs.readdirSync(path.join(this.dir, 'kayit'))) if (f.endsWith('.json')) {
      try { const { p, v } = JSON.parse(fs.readFileSync(path.join(this.dir, 'kayit', f), 'utf8')); this.#keep(p, v); } catch { console.error('Okunamayan kayıt atlandı:', f); }
    }
    const kept = new Set(fs.readdirSync(path.join(this.dir, 'dosya'))); // a file without its record: the server stopped between the two writes, nobody was told its id
    for (const f of kept) if (/^as_[0-9a-f]{32}$/.test(f) && !kept.has(f + '.json')) fs.rmSync(path.join(this.dir, 'dosya', f), { force: true });
    for (const f of fs.readdirSync(path.join(this.dir, 'dosya'))) if (f.endsWith('.json')) {
      try { const b = JSON.parse(fs.readFileSync(path.join(this.dir, 'dosya', f), 'utf8')); if (fs.existsSync(this.#blob(b.id))) this.blobs.set(b.id, b); } catch { console.error('Okunamayan dosya kaydı atlandı:', f); }
    }
  }
  #name(p) { return path.join(this.dir, 'kayit', createHash('sha256').update(p).digest('hex') + '.json'); }
  #blob(id) { return path.join(this.dir, 'dosya', id); }
  #keep(p, v) {
    this.docs.set(p, v); this.sizes.set(p, Buffer.byteLength(JSON.stringify(v)));
    const i = p.lastIndexOf('/'), c = p.slice(0, i); if (!this.kids.has(c)) this.kids.set(c, new Set()); this.kids.get(c).add(p.slice(i + 1));
  }
  #turn(p, fn) { // writes to one record happen in order
    const next = (this.line.get(p) || Promise.resolve()).catch(() => { }).then(fn); this.line.set(p, next);
    const done = () => { if (this.line.get(p) === next) this.line.delete(p); }; next.then(done, done); return next;
  }
  get(p) { return this.docs.get(p); }
  list(c) { return [...this.kids.get(c) || []].map(id => [id, this.docs.get(c + '/' + id)]); }
  set(p, v) {
    return this.#turn(p, async () => {
      const to = this.#name(p), tmp = to + '.' + randomBytes(4).toString('hex') + '.tmp';
      await fsp.writeFile(tmp, JSON.stringify({ p, v })); await fsp.rename(tmp, to); this.#keep(p, v);
    });
  }
  del(p) {
    return this.#turn(p, async () => {
      await fsp.rm(this.#name(p), { force: true }); this.docs.delete(p); this.sizes.delete(p);
      const i = p.lastIndexOf('/'), c = p.slice(0, i), k = this.kids.get(c); k?.delete(p.slice(i + 1)); if (k && !k.size) this.kids.delete(c);
    });
  }
  used(prefix) { let n = 0; for (const [p, s] of this.sizes) if (p.startsWith(prefix + '/')) n += s; return n; }
  tempPath() { return path.join(this.dir, 'gecici', randomBytes(12).toString('hex')); }
  async putFile(temp, type, size) {
    const id = 'as_' + randomBytes(16).toString('hex'), b = { id, type, size, created: new Date().toISOString() };
    await fsp.rename(temp, this.#blob(id)); await fsp.writeFile(this.#blob(id) + '.json', JSON.stringify(b)); this.blobs.set(id, b); return id;
  }
  file(id) { const b = this.blobs.get(id); return b ? { path: this.#blob(id), type: b.type, size: b.size } : null; }
  async delFile(id) { if (!this.blobs.delete(id)) return; await fsp.rm(this.#blob(id), { force: true }); await fsp.rm(this.#blob(id) + '.json', { force: true }); }
  files() { return [...this.blobs.values()]; }
}
module.exports = { DiskStore };
