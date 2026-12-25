/* MEDLEX large files. The shared store accepts at most 32 MiB in one piece, so a book travels and rests as many small parts.
   Each part is a complete little PDF that carries 4 MiB of the book as an attachment; the list of parts lives in the database.
   Three jobs, kept apart: send() uploads and can stop and go on, source() reads any byte range back, nothing here draws pages.
   Neither ever holds the whole book: send() reads one part per lane, source() keeps the last few parts. */
{
const PIECE = 4 * 1024 * 1024, LANES = 3, enc = new TextEncoder(), IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const wait = (ms, signal) => new Promise((ok, no) => { const t = setTimeout(done, ms); function done() { clearTimeout(t); signal?.removeEventListener('abort', stop); ok(); } function stop() { clearTimeout(t); no(new DOMException('stopped', 'AbortError')); } if (signal?.aborted) return stop(); signal?.addEventListener('abort', stop, { once: true }); });
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const digest = async buf => hex(await crypto.subtle.digest('SHA-256', buf)).slice(0, 32);
const pad = (n, k = 10) => String(n).padStart(k, '0');

/* ---------- the container ---------- */
function shell(n, length) { // the bytes before and after the attachment; the part before always has the same length
  const at = []; let head = '%PDF-1.7\n'; const put = t => { at.push(head.length); head += t; };
  put('1 0 obj\n<</Type/Catalog/Pages 2 0 R/Names<</EmbeddedFiles<</Names[(part)4 0 R]>>>>>>\nendobj\n');
  put('2 0 obj\n<</Type/Pages/Kids[3 0 R]/Count 1>>\nendobj\n'); put('3 0 obj\n<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 80]/Resources<<>>>>\nendobj\n');
  put(`4 0 obj\n<</Type/Filespec/F(medlex-${pad(n, 6)}.part)/EF<</F 5 0 R>>>>\nendobj\n`); put(`5 0 obj\n<</Type/EmbeddedFile/Length ${pad(length)}>>\nstream\n`);
  const end = '\nendstream\nendobj\n', xref = head.length + length + end.length;
  return { head, tail: `${end}xref\n0 6\n0000000000 65535 f \n${at.map(a => pad(a) + ' 00000 n \n').join('')}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n` };
}
const HEAD = shell(0, PIECE).head.length, count = size => Math.ceil(size / PIECE), stored = size => size + count(size) * (HEAD + 400);

/* ---------- sending ---------- */
const FINAL = new Set(['unsupported_type', 'too_large', 'invalid_request', 'quota_or_state', 'not_granted', 'capability_disabled', 'capability_removed', 'upstream_auth', 'forbidden']);
/* had: a list from an earlier attempt, or null. save(list) is called after every part, one call at a time.
   Resolves with the full list; rejects with AbortError when stopped, or the store's error when it cannot go on. */
async function send(file, { had, upload, save, onProgress = () => { }, onWait = () => { }, signal }) {
  const n = count(file.size), list = had && had.size === file.size && had.piece === PIECE && had.ids?.length === n ? { ...had, ids: [...had.ids], sums: [...had.sums] } : { size: file.size, piece: PIECE, head: HEAD, ids: Array(n).fill(''), sums: Array(n).fill('') };
  const todo = list.ids.map((id, i) => id ? -1 : i).filter(i => i >= 0), len = i => Math.min(PIECE, file.size - i * PIECE); let sent = list.ids.reduce((s, id, i) => s + (id ? len(i) : 0), 0), failed = null, saving = Promise.resolve(), waiting = 0;
  const stop = new AbortController(), off = () => stop.abort(); signal?.addEventListener('abort', off, { once: true }); if (signal?.aborted) stop.abort();
  const keep = () => saving = saving.then(async () => { for (let k = 0; ; k++) try { return await save({ ...list, ids: [...list.ids], sums: [...list.sums] }); } catch (e) { if (k >= 6 || stop.signal.aborted) throw e; await wait(1500 * 2 ** k, stop.signal); } });
  const online = async () => { while (navigator.onLine === false) { onWait('offline'); await Promise.race([wait(4000, stop.signal), new Promise(ok => addEventListener('online', ok, { once: true }))]); } };
  const one = async i => {
    let bytes; try { bytes = await file.slice(i * PIECE, i * PIECE + len(i)).arrayBuffer(); } catch { throw { code: 'file_gone' }; }
    const sum = await digest(bytes), { head, tail } = shell(i, bytes.byteLength), blob = new Blob([enc.encode(head), bytes, enc.encode(tail)], { type: 'application/pdf' }); bytes = null;
    for (let k = 0; ; k++) {
      if (stop.signal.aborted) throw new DOMException('stopped', 'AbortError'); await online();
      try { const r = await upload(blob); if (r.sizeBytes && r.sizeBytes !== blob.size) throw { code: 'upstream_error' }; list.ids[i] = r.id; list.sums[i] = sum; sent += len(i); break; }
      catch (e) { if (e?.name === 'AbortError' || FINAL.has(e?.code) || k >= 9) throw e; waiting++; onWait(e?.code === 'rate_limited' ? 'busy' : 'retry'); try { await wait(Math.min(45000, 1200 * 2 ** k) * (.8 + Math.random() * .4), stop.signal); } finally { waiting--; } }
    }
    onProgress(sent, file.size); await keep();
  };
  const lane = async () => { while (todo.length && !failed) await one(todo.shift()); };
  onProgress(sent, file.size);
  try { await Promise.all(Array.from({ length: LANES }, () => lane().catch(e => { failed ||= e; stop.abort(); throw e; }))); await saving; return list; }
  catch { await saving.catch(() => { }); throw signal?.aborted ? new DOMException('stopped', 'AbortError') : failed; }
  finally { signal?.removeEventListener('abort', off); }
}

/* ---------- reading ---------- */
const sound = l => !!l && Number.isSafeInteger(l.size) && l.size > 0 && l.piece > 0 && Array.isArray(l.ids) && l.ids.length === Math.ceil(l.size / l.piece) && l.ids.every(x => /^[\w-]{8,80}$/.test(x)) && Array.isArray(l.sums) && l.sums.length === l.ids.length;
async function part(list, i, signal) { // one part, checked against its sum
  for (let k = 0; ; k++) {
    try {
      const r = await fetch('/_blob/' + list.ids[i], { signal }); if (!r.ok) throw Object.assign(new Error('part ' + r.status), { gone: r.status === 404 });
      const all = await r.arrayBuffer(), n = Math.min(list.piece, list.size - i * list.piece), bytes = all.slice(list.head, list.head + n);
      if (bytes.byteLength !== n || await digest(bytes) !== list.sums[i]) throw new Error('part damaged');
      return bytes;
    } catch (e) { if (e?.name === 'AbortError' || k >= (e?.gone ? 1 : 3)) throw e; await wait(500 * 2 ** k, signal); }
  }
}
function source(list) {
  const held = new Map(), most = IOS ? 5 : 12;
  const get = i => { let p = held.get(i); if (p) held.delete(i); else { p = part(list, i); p.catch(() => held.delete(i)); } held.set(i, p); while (held.size > most) held.delete(held.keys().next().value); return p; };
  return { size: list.size, get held() { return held.size; }, async read(begin, end) {
    begin = Math.max(0, begin); end = Math.min(list.size, end); if (end <= begin) return new ArrayBuffer(0);
    const a = Math.floor(begin / list.piece), b = Math.floor((end - 1) / list.piece), out = new Uint8Array(end - begin), got = await Promise.all(Array.from({ length: b - a + 1 }, (_, k) => get(a + k)));
    got.forEach((buf, k) => { const base = (a + k) * list.piece, from = Math.max(begin, base), to = Math.min(end, base + buf.byteLength); out.set(new Uint8Array(buf, from - base, to - from), from - begin); }); return out.buffer;
  } };
}
window.Parts = { PIECE, count, stored, send, source, sound, check: part, shell };
}
