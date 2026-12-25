/* MEDLEX Smart Library - books.js: the book engine. No UI. Exposes window.Books (see ARCHITECTURE.md).

   Books come from PDF (vendored pdf.js), EPUB (JSZip) and TXT/MD files. Files stay in IndexedDB on this device and are
   read in slices, never as a whole. All strings returned are plain text, never HTML.

   Additions to the contract, all optional for callers:
     import()        also returns {stored, notice}: stored=false means the book opens for this visit only, notice is the reason in Turkish.
     Block           may carry parts:[box, ...] when a paragraph continues in the next column (box is its largest part),
                     ordered:true on numbered list items, labels:[{text, box}] on figures (words printed inside the picture).
     PageContent     carries reason when scanned=true: "image" | "outlined" | "encoding" | "ocr".
     Book.labels     compact PDF page labels, "firstPage:style:firstNumber:prefix|..."; read it with Books.pageLabel(book, n)
                     and Books.pageOf(book, "xii"). null when labels are simply 1, 2, 3...
     Handle          also has first {w,h} (size of page 1, synchronous), label(n) and outline({signal}).

   Worker: vendor/pdf.worker.js runs as a module worker. If the browser refuses it (old engine, strict sandbox), the same
   file is imported into the page instead; everything still works, only less smoothly. */
(function () {
  "use strict";

  const ENGINE = 1;                      // raise when page() output changes: older cached pages are then rebuilt
  const MAX_FILE = 2 ** 31 - 2 ** 20;    // pdf.js addresses the file through one typed array
  const MAX_EPUB = 300 * 2 ** 20;
  const MAX_CANVAS = 16.7e6;             // pixels; iOS refuses larger canvases
  const VENDOR = new URL("vendor/", document.currentScript?.src || document.baseURI).href;
  const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.platform || "") && navigator.maxTouchPoints > 1);

  /* ---------- errors ---------- */

  class BooksError extends Error {
    constructor(code, message, cause) {
      super(message);
      this.name = code === "cancelled" ? "AbortError" : "BooksError";
      this.code = code;
      if (cause) this.cause = cause;
    }
  }
  const TEXTS = {
    cancelled: "İşlem iptal edildi.",
    unsupported: "Bu dosya türü desteklenmiyor. PDF, EPUB, TXT veya MD dosyası seç.",
    empty: "Dosya boş görünüyor. Başka bir dosya seç.",
    corrupt: "Dosya bozuk veya eksik görünüyor. Yeniden indirip dene.",
    password: "Bu PDF parola korumalı. Parolasını kaldırıp yeniden ekle.",
    drm: "Bu kitap kopya korumalı (DRM) olduğu için açılamıyor. Korumasız bir kopya gerekiyor.",
    too_large: "Bu dosya bu cihazda açılamayacak kadar büyük.",
    remote: "Kitabın bu bölümü getirilemedi. Bağlantını denetleyip yeniden dene.",
    file_read: "Dosya okunamadı. Taşınmış, silinmiş veya buluttan henüz indirilmemiş olabilir; yeniden seç.",
    no_file: "Bu kitabın dosyası bu cihazda yok. Okumak için dosyayı yeniden seç.",
    mismatch: "Seçilen dosya bu kitapla aynı değil. Kitabı eklerken kullandığın dosyayı seç.",
    quota: "Cihazda yeterli depolama alanı yok. Kitap bu ziyarette açılabilir ama kaydedilmedi.",
    storage: "Tarayıcı kitabı bu cihaza kaydetmeye izin vermedi (gizli pencere olabilir). Kitap yalnızca bu ziyarette açılabilir.",
    memory: "Sayfa çizilemedi; cihazın belleği yetersiz olabilir. Diğer sekmeleri kapatıp yeniden dene.",
    engine: "PDF okuyucu başlatılamadı. Sayfayı yenileyip yeniden dene.",
    failed: "Kitap okunurken bir sorun oluştu. Yeniden dene.",
    closed: "Kitap kapatıldı.",
    not_found: "İstenen bölüm bulunamadı.",
    no_image: "Bu kitap türünde sayfa görüntüsü yok.",
  };
  const fail = (code, cause) => new BooksError(code, TEXTS[code], cause);

  // Any failure -> BooksError with a finished Turkish message.
  function asError(e) {
    if (e instanceof BooksError) return e;
    const name = e?.name || "", text = String(e?.message || "");
    if (name === "AbortError") return fail("cancelled", e);
    if (name === "PasswordException") return fail("password", e);
    if (/encrypt|security handler|unknown crypto/i.test(text)) return fail("drm", e);
    if (/InvalidPDFException|FormatError|MissingPDFException|XRef/.test(name) || /invalid pdf|bad xref|xref/i.test(text)) return fail("corrupt", e);
    if (name === "NotReadableError" || name === "NotFoundError") return fail("file_read", e);
    if (name === "RangeError" || /out of memory|allocation|canvas size/i.test(text)) return fail("memory", e);
    return fail("failed", e);
  }

  const checkAbort = (signal) => { if (signal?.aborted) throw fail("cancelled"); };
  function abortable(promise, signal) {
    if (!signal) return promise;
    if (signal.aborted) { promise.catch?.(() => {}); return Promise.reject(fail("cancelled")); }
    let stop;
    const aborted = new Promise((_, reject) => { stop = () => reject(fail("cancelled")); signal.addEventListener("abort", stop, { once: true }); });
    return Promise.race([promise, aborted]).finally(() => signal.removeEventListener("abort", stop));
  }
  // Runs jobs one after another; a failed job does not block the next.
  function queue() {
    let last = Promise.resolve();
    return (job) => { const run = last.then(job); last = run.catch(() => {}); return run; };
  }
  const tick = () => new Promise((r) => setTimeout(r));

  const median = (a) => (a.length ? a.slice().sort((x, y) => x - y)[a.length >> 1] : 0);
  const sum = (a, f) => a.reduce((n, x) => n + f(x), 0);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const list = (v) => (Array.isArray(v) ? v : []);
  // Untrusted metadata -> one clean line.
  function line(v, max = 300) {
    const s = String(v ?? "").replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2028\u2029\u2066-\u2069\uFEFF\uFFFD]+/g, " ").replace(/\s+/g, " ").trim();
    return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
  }

  /* ---------- storage on this device ---------- */

  const DB_NAME = "medlex-library";
  const session = { remote: new Map(), lent: new Set(), files: new Map(), covers: new Map(), books: new Map(), pages: new Map() }; // this visit only
  let dbPromise = null;

  function openDb() {
    return dbPromise ??= new Promise((resolve) => {
      let req;
      try { req = indexedDB.open(DB_NAME, 1); } catch { return resolve(null); }
      req.onupgradeneeded = () => {
        for (const store of ["files", "covers", "books", "pages"]) req.result.createObjectStore(store);
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { db.close(); dbPromise = null; };
        db.onclose = () => { dbPromise = null; };            // iOS drops connections of background pages
        resolve(db);
      };
      req.onerror = req.onblocked = () => resolve(null);
    });
  }
  // One transaction; job returns a request whose result is the outcome.
  async function idb(store, mode, job, retry = true) {
    const db = await openDb();
    if (!db) throw new DOMException("IndexedDB unavailable", "InvalidStateError");
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(store, mode), req = job(tx.objectStore(store));
        tx.oncomplete = () => resolve(req?.result);
        tx.onabort = tx.onerror = () => reject(tx.error || req?.error || new DOMException("aborted", "UnknownError"));
      });
    } catch (e) {
      if (!retry || e?.name !== "InvalidStateError") throw e;
      dbPromise = null;                                        // the connection had been closed behind our back
      return idb(store, mode, job, false);
    }
  }
  const dbGet = (store, key) => idb(store, "readonly", (s) => s.get(key)).catch(() => undefined);
  const dbPut = (store, key, value) => idb(store, "readwrite", (s) => s.put(value, key));
  const dbDel = (store, key) => idb(store, "readwrite", (s) => s.delete(key)).catch(() => {});
  const pagesOf = (id) => IDBKeyRange.bound([id], [id, []]);   // keys are [id, n] and [id, "t", k]

  /* Keeps the file for later visits. Returns null when stored, otherwise the reason: "quota" or "storage". */
  async function storeFile(id, file) {
    const estimate = await navigator.storage?.estimate?.().catch(() => null);
    if (estimate?.quota && file.size * 1.03 > estimate.quota - (estimate.usage || 0)) return "quota";
    try {
      // The browser copies the file itself, straight to disk. A plain Blob wrapper avoids WebKit's trouble with File objects.
      const blob = file.slice(0, file.size, file.type || "application/octet-stream");
      await dbPut("files", id, { blob, name: file.name || "", size: file.size, at: Date.now() });
      const back = (await dbGet("files", id))?.blob;           // some private modes accept the write and lose the content
      if (back?.size !== file.size) throw new Error("not kept");
      await back.slice(Math.max(0, file.size - 16)).arrayBuffer();
    } catch (e) {
      await dbDel("files", id);
      return e?.name === "QuotaExceededError" ? "quota" : "storage";
    }
    navigator.storage?.persist?.().catch(() => {});
    return null;
  }

  // Byte source with one retry: WebKit can lose the backing file of a stored Blob while the page sleeps.
  async function sourceOf(id) {
    const get = async () => session.files.get(id) || (await dbGet("files", id))?.blob;
    let blob = await get();
    if (!blob && session.remote.has(id)) return session.remote.get(id);  // a shared book: read in place, part by part
    if (!blob) throw fail("no_file");
    return {
      size: blob.size,
      async read(begin, end) {
        try { return await blob.slice(begin, end).arrayBuffer(); }
        catch (first) {
          blob = (await get()) || blob;
          try { return await blob.slice(begin, end).arrayBuffer(); } catch { throw fail("file_read", first); }
        }
      },
      blob: () => blob,
    };
  }
  const fileSource = (file) => ({
    size: file.size, blob: () => file,
    read: (begin, end) => file.slice(begin, end).arrayBuffer().catch((e) => { throw fail("file_read", e); }),
  });

  // Identity from size and samples: the same file gets the same id on every device, and 500 MB take milliseconds.
  async function fingerprint(source) {
    const { size } = source, piece = 65536, spans = [];
    if (size <= piece * 12) spans.push([0, size]);
    else for (let i = 0; i < 12; i++) { const at = Math.floor((size - piece) * i / 11); spans.push([at, at + piece]); }
    const parts = [new TextEncoder().encode("medlex1:" + size + ":")];
    for (const [a, b] of spans) parts.push(new Uint8Array(await source.read(a, b)));
    const all = new Uint8Array(sum(parts, (p) => p.length));
    let at = 0;
    for (const p of parts) { all.set(p, at); at += p.length; }
    if (globalThis.crypto?.subtle) {
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", all));
      return "b" + [...hash.subarray(0, 12)].map((x) => x.toString(16).padStart(2, "0")).join("");
    }
    const h = [0x811c9dc5, 0x01000193, 0x9e3779b9]; // no WebCrypto on plain http: three FNV-style lanes
    for (const byte of all) for (let k = 0; k < 3; k++) h[k] = Math.imul(h[k] ^ (byte + k), 16777619 + k * 2) >>> 0;
    return "f" + h.map((x) => x.toString(16).padStart(8, "0")).join("");
  }

  /* ---------- pdf.js ---------- */

  let libPromise = null;
  function pdfLib() {
    return libPromise ??= import(VENDOR + "pdf.js").then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = VENDOR + "pdf.worker.js";
      return lib;
    }).catch((e) => { libPromise = null; throw fail("engine", e); });
  }

  const packs = new Map();
  function pack(name) {
    if (!packs.has(name)) {
      const loading = fetch(VENDOR + name).then((r) => { if (!r.ok) throw new Error(name + " " + r.status); return r.json(); });
      loading.catch(() => packs.delete(name));
      packs.set(name, loading);
    }
    return packs.get(name);
  }
  // Hands pdf.js its CMaps, symbol fonts and image decoders from the packed .json files, loaded on first need.
  class PackedData {
    async fetch({ kind, filename }) {
      const file = kind === "cMapUrl" ? `cmaps-${(await pack("cmaps.json"))[filename]}.json` : kind === "wasmUrl" ? "decoders.json" : "stdfonts.json";
      const base64 = (await pack(file))[filename];
      if (!base64) throw new Error("not packed: " + filename);
      const text = atob(base64), bytes = new Uint8Array(text.length);
      for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
      return bytes;
    }
  }

  // Resolves null if module workers are refused; pdf.js then runs in the page.
  function startWorker() {
    return new Promise((resolve) => {
      let worker, timer;
      const done = (value) => { clearTimeout(timer); if (!value) worker?.terminate(); resolve(value); };
      try {
        worker = new Worker(VENDOR + "pdf.worker.js", { type: "module" });
        worker.addEventListener("message", () => done(worker), { once: true });   // pdf.js announces "ready"
        worker.addEventListener("error", (e) => { e.preventDefault(); done(null); }, { once: true });
        timer = setTimeout(done, 20000, null);
      } catch { done(null); }
    });
  }

  /* One open document with its own worker. pdf.js keeps every byte it has read, so a long visit to a big scanned book
     would fill the memory; the document is silently reopened once it has read too much. */
  class PdfFile {
    constructor(source, password) {
      this.source = source; this.password = password;
      this.busy = 0; this.read = 0; this.closed = false; this.opening = null;
      this.limit = (IOS ? 90 : 400) * 2 ** 20;
    }
    async start() {
      const { source } = this;
      const lib = await pdfLib();
      const worker = await startWorker();
      if (!worker) globalThis.pdfjsWorker ??= await import(VENDOR + "pdf.worker.js").catch((e) => { throw fail("engine", e); });
      const live = { lib, closed: false };
      // pdf.js never settles when a read fails or its worker dies, so every call races against this promise.
      live.broken = new Promise((_, reject) => { live.break = reject; });
      live.broken.catch(() => {});
      worker?.addEventListener("error", () => { live.dead = true; live.break(fail("memory")); });
      const count = (n) => { this.read += n; };
      class Range extends lib.PDFDataRangeTransport {
        requestDataRange(begin, end) {
          source.read(begin, end).then(
            (buffer) => { if (!live.closed) { count(buffer.byteLength); this.onDataRange(begin, new Uint8Array(buffer)); } },
            (e) => { live.dead = true; live.break(asError(e)); });
        }
      }
      const port = new lib.PDFWorker(worker ? { port: worker, verbosity: 0 } : { verbosity: 0 });
      let task;
      live.close = async () => {
        if (live.closed) return;
        live.closed = true;
        live.break(fail("closed"));
        await Promise.race([Promise.resolve(task?.destroy()).catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
        try { port.destroy(); } catch { /* already gone */ }
        worker?.terminate();
      };
      try {
        task = lib.getDocument({
          range: new Range(source.size, null), rangeChunkSize: 2 ** 18, disableAutoFetch: true, disableStream: true,
          worker: port, password: this.password, verbosity: 0,
          BinaryDataFactory: PackedData, useWorkerFetch: false, cMapPacked: true,
          // JBIG2, CCITT and JPEG 2000: WebAssembly from decoders.json, or, where the page may not run it, the *_nowasm_fallback.js files.
          wasmUrl: VENDOR, useWasm: true,
          enableXfa: false, pdfBug: false, stopAtErrors: false, maxImageSize: 2 ** 28,
          ...(IOS ? { canvasMaxAreaInBytes: MAX_CANVAS * 4 } : {}),
        });
        live.doc = await Promise.race([task.promise, live.broken]);
      } catch (e) { await live.close(); throw asError(e); }
      return live;
    }
    // Runs job(doc, lib) on the live document.
    async use(job, signal) {
      checkAbort(signal);
      if (this.closed) throw fail("closed");
      const old = this.opening && await this.opening.catch(() => null);
      if (old && !this.busy && (old.dead || this.read > this.limit)) { this.opening = null; this.read = 0; await old.close(); }
      this.busy++;
      try {
        this.opening ??= this.start().catch((e) => { this.opening = null; throw e; });
        const live = await abortable(this.opening, signal);
        if (this.closed) throw fail("closed");
        return await abortable(Promise.race([job(live.doc, live.lib), live.broken]), signal);
      } catch (e) { throw asError(e); } finally { this.busy--; }
    }
    async close() {
      this.closed = true;
      const live = await this.opening?.catch(() => null);
      await live?.close();
    }
  }

  /* ---------- PDF page -> words, rules and painted areas ---------- */

  const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  const px = (m, x, y) => m[0] * x + m[2] * y + m[4], py = (m, x, y) => m[1] * x + m[3] * y + m[5];
  function boxOf(m, x0, y0, x1, y1) {
    const X = [px(m, x0, y0), px(m, x1, y0), px(m, x0, y1), px(m, x1, y1)], Y = [py(m, x0, y0), py(m, x1, y0), py(m, x0, y1), py(m, x1, y1)];
    return { x: Math.min(...X), y: Math.min(...Y), x2: Math.max(...X), y2: Math.max(...Y) };
  }
  const meet = (a, b) => ({ x: Math.max(a.x, b.x), y: Math.max(a.y, b.y), x2: Math.min(a.x2, b.x2), y2: Math.min(a.y2, b.y2) });
  const join = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), x2: Math.max(a.x2, b.x2), y2: Math.max(a.y2, b.y2) });
  const wide = (b) => b.x2 - b.x, tall = (b) => b.y2 - b.y;
  const area = (b) => Math.max(0, wide(b)) * Math.max(0, tall(b));
  const inside = (b, x, y, pad = 0) => x > b.x - pad && x < b.x2 + pad && y > b.y - pad && y < b.y2 + pad;

  const BOLD = /bold|black|heavy|semib|demi|(^|[-,+_ ])(bd|blk|hv)\b|-?medi(um)?\b/i, ITALIC = /ital|obli|slant|-it\b/i;

  /* Follows the operator list the way pdf.js paints it, but only notes where things land.
     Returns page coordinates in points, y downwards: chars, rules (thin lines), rects (filled or framed areas),
     shapes (curves, polygons, shadings) and images. */
  function readOperators(ops, OPS, objs, viewport) {
    const page = { x: 0, y: 0, x2: viewport.width, y2: viewport.height };
    const out = { chars: [], rules: [], rects: [], shapes: [], images: [], vertical: false };
    let s = {
      m: viewport.transform, clip: page, font: "", fm: 0.001, fs: 0, fd: 1, cs: 0, ws: 0, hs: 1, lead: 0, rise: 0,
      tm: [1, 0, 0, 1, 0, 0], x: 0, y: 0, lx: 0, ly: 0, fill: "#000000", stroke: "#000000", lw: 1, seen: true,
    };
    const stack = [], fonts = new Map(), hidden = [];
    let clipNext = false;
    const save = () => stack.push({ ...s }), restore = () => { if (stack.length) s = stack.pop(); };

    function fontOf(name) {
      if (!fonts.has(name)) {
        let f = null;
        try { f = objs.has(name) ? objs.get(name) : null; } catch { /* font failed to load */ }
        const real = String(f?.name || "").replace(/^[A-Z]{6}\+/, "");
        fonts.set(name, { id: name, name: real, bold: !!(f?.bold || f?.black) || BOLD.test(real), italic: !!f?.italic || ITALIC.test(real), fm: f?.fontMatrix?.[0] || 0.001, vertical: !!f?.vertical, signs: /dingbat|wingding|webding/i.test(real) });
      }
      return fonts.get(name);
    }
    function show(glyphs) {
      const font = fontOf(s.font), m = mul(s.m, s.tm), hs = s.hs * s.fd;
      if (font.vertical) out.vertical = true;
      const ux = m[0] * hs, uy = m[1] * hs, unit = Math.hypot(ux, uy), h = s.fs * Math.hypot(m[2], m[3]);
      if (!unit || !h) return;
      const angle = Math.atan2(uy, ux) / (Math.PI / 2), turn = Math.round(angle);
      const straight = Math.abs(angle - turn) < 0.09 && !hidden.length;       // slanted text is a watermark
      let x = 0;
      for (const g of glyphs) {
        if (typeof g === "number") { x -= g * s.fs / 1000; continue; }
        if (!g) continue;
        const w = g.width * s.fs * font.fm, gap = ((g.isSpace ? s.ws : 0) + s.cs) * s.fd;
        const X = px(m, s.x + x * hs, s.y + s.rise), Y = py(m, s.x + x * hs, s.y + s.rise);
        if (straight && inside(page, X, Y, 2)) {
          // Ornament fonts report plain letters ("n", "l") for squares, dots and ticks.
          const sign = font.signs && /^[\x21-\x7E\uF000-\uF0FF]$/.test(g.unicode || "") ? (/[34\uF0FC\uF0FE]/.test(g.unicode) ? "✓" : "•") : "";
          out.chars.push({ c: sign || g.unicode || (g.isSpace ? " " : "\uFFFD"), X, Y, w: w * unit, adv: (w + gap) * unit, h, turn: turn & 3, font, color: s.fill });
        }
        x += w + gap;
      }
      s.x += x * hs;
    }
    function image(m) {
      const b = meet(boxOf(m, 0, 0, 1, 1), s.clip);
      if (area(b) > 0 && !hidden.length) out.images.push(b);
    }
    function path(op, data, minMax) {
      const clipping = clipNext; clipNext = false;
      if (!minMax || minMax[0] > minMax[2]) { if (clipping) s.clip = { x: 0, y: 0, x2: 0, y2: 0 }; return; }
      const whole = boxOf(s.m, minMax[0], minMax[1], minMax[2], minMax[3]);
      const fills = op !== OPS.stroke && op !== OPS.closeStroke && op !== OPS.endPath;
      const strokes = op !== OPS.fill && op !== OPS.eoFill && op !== OPS.endPath;
      if ((fills || strokes) && !hidden.length) {
        const paper = (c) => typeof c === "string" && /^#f[c-f]f[c-f]f[c-f]$/i.test(c);
        const inkF = fills && s.fill !== null, inkS = strokes && s.stroke !== null && !paper(s.stroke);
        if (inkF || inkS) shapesOf(data?.[0], whole, inkF, inkS, inkF && paper(s.fill));
      }
      if (clipping) s.clip = meet(s.clip, whole);
    }
    function shapesOf(data, whole, inkF, inkS, blank) {
      const line = Math.max(0.1, s.lw * Math.sqrt(Math.abs(s.m[0] * s.m[3] - s.m[1] * s.m[2])));
      const add = (kind, b, extra) => {
        const c = meet(b, s.clip);
        if (wide(c) >= 0 && tall(c) >= 0 && (wide(c) > 0 || tall(c) > 0)) out[kind].push({ ...c, ...extra });
      };
      const rule = (x, y, x2, y2) => {
        const b = { x: Math.min(x, x2), y: Math.min(y, y2), x2: Math.max(x, x2), y2: Math.max(y, y2) };
        add("rules", b, { dir: wide(b) >= tall(b) ? "h" : "v", t: line });
      };
      const area2 = () => { if (!blank || inkS) add("shapes", whole, { n: 1 }); };
      if (!data || !data.length || data.length > 60000) return area2();
      const subs = [];
      let pts = null, curved = false;
      const end = (closed) => { if (pts && pts.length > 1) subs.push({ pts, curved, closed }); pts = null; curved = false; };
      for (let i = 0; i < data.length;) {
        const op = data[i++];
        if (op === 0) { end(false); pts = [[data[i], data[i + 1]]]; i += 2; }
        else if (op === 1) { (pts ||= []).push([data[i], data[i + 1]]); i += 2; }
        else if (op === 2) { curved = true; (pts ||= []).push([data[i + 4], data[i + 5]]); i += 6; }
        else if (op === 3) { curved = true; (pts ||= []).push([data[i + 2], data[i + 3]]); i += 4; }
        else { const first = pts?.[0]; end(true); pts = first ? [first] : null; }
      }
      end(false);
      let odd = 0;
      for (const sub of subs) {
        const P = sub.pts.map(([x, y]) => [px(s.m, x, y), py(s.m, x, y)]);
        const X = P.map((p) => p[0]), Y = P.map((p) => p[1]);
        const b = { x: Math.min(...X), y: Math.min(...Y), x2: Math.max(...X), y2: Math.max(...Y) };
        const axis = !sub.curved && P.every((p, i) => !i || Math.abs(p[0] - P[i - 1][0]) < 0.6 || Math.abs(p[1] - P[i - 1][1]) < 0.6);
        if (axis && P.length === 2 && inkS) rule(X[0], Y[0], X[1], Y[1]);
        else if (axis && P.length <= 6 && P.length >= 2 && (sub.closed || inkF)) {
          if (wide(b) < 2.6 || tall(b) < 2.6) { if (!blank) add("rules", b, { dir: wide(b) >= tall(b) ? "h" : "v", t: Math.min(wide(b), tall(b)) }); }
          else {
            if (inkS) { rule(b.x, b.y, b.x2, b.y); rule(b.x, b.y2, b.x2, b.y2); rule(b.x, b.y, b.x, b.y2); rule(b.x2, b.y, b.x2, b.y2); }
            if (!blank || inkS) add("rects", b, { framed: inkS, filled: inkF && !blank });
          }
        } else if (sub.curved && sub.closed && P.length >= 6 && P.length <= 12 && wide(b) > 30 && P.every(([x, y]) => Math.min(Math.abs(x - b.x), Math.abs(x - b.x2), Math.abs(y - b.y), Math.abs(y - b.y2)) < 0.6)) {
          if (!blank || inkS) add("rects", b, { framed: inkS, filled: inkF && !blank, round: true });     // rounded corners
        } else if (axis && inkS) P.forEach((p, i) => { if (i) rule(P[i - 1][0], P[i - 1][1], p[0], p[1]); });
        else odd++;
      }
      if (odd) { if (!blank || inkS) add("shapes", odd === subs.length ? whole : whole, { n: odd }); }
    }

    const F = ops.fnArray, A = ops.argsArray;
    for (let i = 0; i < F.length; i++) {
      const a = A[i] || [];
      switch (F[i]) {
        case OPS.save: save(); break;
        case OPS.restore: restore(); break;
        case OPS.transform: s.m = mul(s.m, a); break;
        case OPS.setLineWidth: s.lw = a[0]; break;
        case OPS.setFont: { const f = fontOf(a[0]); s.font = f.id; s.fs = Math.abs(a[1]); s.fd = a[1] < 0 ? -1 : 1; break; }
        case OPS.setCharSpacing: s.cs = a[0]; break;
        case OPS.setWordSpacing: s.ws = a[0]; break;
        case OPS.setHScale: s.hs = a[0] / 100; break;
        case OPS.setLeading: s.lead = -a[0]; break;
        case OPS.setTextRise: s.rise = a[0]; break;
        case OPS.beginText: s.tm = [1, 0, 0, 1, 0, 0]; s.x = s.y = s.lx = s.ly = 0; break;
        case OPS.setTextMatrix: s.tm = [...(a[0]?.length ? a[0] : a)]; s.x = s.y = s.lx = s.ly = 0; break;
        case OPS.setLeadingMoveText: s.lead = a[1]; // falls through
        case OPS.moveText: s.x = s.lx += a[0]; s.y = s.ly += a[1]; break;
        case OPS.nextLine: s.x = s.lx; s.y = s.ly += s.lead; break;
        case OPS.showText: case OPS.showSpacedText: show(a[0]); break;
        case OPS.nextLineShowText: s.x = s.lx; s.y = s.ly += s.lead; show(a[0]); break;
        case OPS.nextLineSetSpacingShowText: s.ws = a[0]; s.cs = a[1]; s.x = s.lx; s.y = s.ly += s.lead; show(a[2]); break;
        case OPS.setFillRGBColor: s.fill = a[0]; break;
        case OPS.setStrokeRGBColor: s.stroke = a[0]; break;
        case OPS.setFillColorN: s.fill = "pattern"; break;
        case OPS.setStrokeColorN: s.stroke = "pattern"; break;
        case OPS.setFillTransparent: s.fill = null; break;
        case OPS.setStrokeTransparent: s.stroke = null; break;
        case OPS.clip: case OPS.eoClip: clipNext = true; break;
        case OPS.constructPath: path(a[0], a[1], a[2]); break;
        case OPS.shadingFill: if (area(s.clip) < 0.9 * area(page)) out.shapes.push({ ...s.clip, n: 1 }); break;
        case OPS.paintFormXObjectBegin:
          save();
          if (a[0]) s.m = mul(s.m, a[0]);
          if (a[1]) s.clip = meet(s.clip, boxOf(s.m, a[1][0], a[1][1], a[1][2], a[1][3]));
          break;
        case OPS.beginGroup: save(); break;
        case OPS.paintFormXObjectEnd: case OPS.endGroup: restore(); break;
        case OPS.beginMarkedContent: case OPS.beginMarkedContentProps: hidden.length && hidden.push(0); break;
        case OPS.endMarkedContent: hidden.pop(); break;
        case OPS.paintImageXObject: case OPS.paintImageMaskXObject: case OPS.paintInlineImageXObject: case OPS.paintSolidColorImageMask: image(s.m); break;
        case OPS.paintImageXObjectRepeat: for (let k = 0; k < a[3].length; k += 2) image(mul(s.m, [a[1], 0, 0, a[2], a[3][k], a[3][k + 1]])); break;
        case OPS.paintImageMaskXObjectRepeat: for (let k = 0; k < a[5].length; k += 2) image(mul(s.m, [a[1], a[2] || 0, a[3] || 0, a[4], a[5][k], a[5][k + 1]])); break;
        case OPS.paintInlineImageXObjectGroup: for (const e of a[1]) image(mul(s.m, e.transform)); break;
        case OPS.paintImageMaskXObjectGroup: for (const e of a[0]) image(mul(s.m, e.transform)); break;
      }
    }
    return out;
  }

  const MICRO = /[\u03BC\u00B5](?![\u0370-\u03FF])/g;
  const clean = (c) => c.replace(/[\u{1D400}-\u{1D7FF}\u210E]/gu, (m) => m.normalize("NFKC")).replace(/[\uFB00-\uFB06\u0132\u0133]/g, (l) => l.normalize("NFKC")).replace(MICRO, "µ").replace(/[\u00A0\u2000-\u200A\u202F]/g, " ").replace(/[\u200B-\u200D\u2060\uFEFF]/g, "").replace(/\u2010|\u2011/g, "-").replace(/\u2126/g, "Ω").replace(/\u2206/g, "Δ");

  // The four reading directions are turned so that text always runs to the right.
  const turnTo = {
    0: (x, y) => [x, y], 1: (x, y, W) => [y, W - x], 2: (x, y, W, H) => [W - x, H - y], 3: (x, y, W, H) => [H - y, x],
  };
  const turnBack = {
    0: (x, y) => [x, y], 1: (x, y, W) => [W - y, x], 2: (x, y, W, H) => [W - x, H - y], 3: (x, y, W, H) => [y, H - x],
  };
  function turnBox(b, how, W, H) {
    const [ax, ay] = how(b.x, b.y, W, H), [bx, by] = how(b.x2, b.y2, W, H);
    return { ...b, x: Math.min(ax, bx), y: Math.min(ay, by), x2: Math.max(ax, bx), y2: Math.max(ay, by) };
  }

  /* chars -> words {str, x, x2, y (baseline), h, sp (a space precedes), font, color}, in the page's main direction. */
  function placeWords(raw, W, H) {
    const weight = [0, 0, 0, 0];
    for (const c of raw.chars) if (c.c.trim()) weight[c.turn]++;
    const turn = weight.indexOf(Math.max(...weight)), to = turnTo[turn];
    const seen = new Map(), words = [];
    let cur = null, space = false;
    for (const ch of raw.chars) {
      const text = clean(ch.c);
      if (ch.turn !== turn) { cur = null; continue; }
      const [x, y] = to(ch.X, ch.Y, W, H);
      if (!text.trim()) { cur = null; space = true; continue; }
      // Fake bold paints the same letter twice, slightly shifted.
      const cell = text + Math.round(y / 2), near = seen.get(cell);
      if (near && near.some((k) => Math.abs(k[0] - x) < 0.12 * ch.h && Math.abs(k[1] - y) < 0.12 * ch.h)) continue;
      near ? near.push([x, y]) : seen.set(cell, [[x, y]]);
      const gap = cur ? x - cur.end : 0;
      if (cur && cur.font === ch.font && Math.abs(cur.y - y) < 0.03 * ch.h && Math.abs(cur.h - ch.h) < 0.03 * ch.h && gap < 0.13 * ch.h && gap > -0.4 * ch.h) {
        cur.str += text; cur.x2 = Math.max(cur.x2, x + ch.w); cur.end = x + ch.adv; cur.n += text.length;
      } else {
        const joined = cur && !space && Math.abs(cur.y - y) < ch.h && gap < 0.13 * Math.min(ch.h, cur.h) && gap > -0.4 * ch.h;
        cur = { str: text, x, x2: x + ch.w, end: x + ch.adv, y, h: ch.h, font: ch.font, color: ch.color, sp: space || !joined, glue: !!joined, n: text.length };
        words.push(cur);
      }
      space = false;
    }
    return { words: spreadOut(words), turn, W: turn & 1 ? H : W, H: turn & 1 ? W : H };
  }

  // Letter-spaced headings ("C H A P T E R") arrive as single letters; put their words back together.
  function spreadOut(words) {
    const out = [];
    for (let i = 0; i < words.length;) {
      let j = i;
      while (j + 1 < words.length && words[j].n === 1 && words[j + 1].n === 1 && /\p{L}/u.test(words[j].str) && /\p{L}/u.test(words[j + 1].str) &&
        !words[j + 1].explicit && words[j + 1].font === words[i].font && Math.abs(words[j + 1].y - words[i].y) < 0.5 && words[j + 1].x - words[j].x2 < 0.9 * words[i].h && words[j + 1].x > words[j].x) j++;
      if (j - i < 4) { for (; i <= j; i++) out.push(words[i]); continue; }
      const run = words.slice(i, j + 1), gaps = run.slice(1).map((w, k) => w.x - run[k].x2), usual = median(gaps);
      let cur = { ...run[0] };
      run.slice(1).forEach((w, k) => {
        if (gaps[k] < 1.7 * usual + 0.05 * w.h) { cur.str += w.str; cur.x2 = w.x2; cur.end = w.end; cur.n++; } else { out.push(cur); cur = { ...w, sp: true }; }
      });
      out.push(cur);
      i = j + 1;
    }
    return out;
  }

  // Fallback and quick path: words from pdf.js text items (right-to-left scripts, vertical fonts, neighbouring pages).
  function wordsFromItems(content, viewport) {
    const [a, b, c, d, e, f] = viewport.transform, font = new Map(), chars = [];
    for (const it of content.items) {
      if (!it.str) continue;
      const m = it.transform, ux = a * m[0] + c * m[1], uy = b * m[0] + d * m[1], h = Math.hypot(m[2], m[3]) || Math.hypot(m[0], m[1]);
      if (!h) continue;
      if (!font.has(it.fontName)) font.set(it.fontName, { id: it.fontName, name: "", bold: false, italic: false });
      const base = { h, turn: Math.round(Math.atan2(uy, ux) / (Math.PI / 2)) & 3, font: font.get(it.fontName), color: "" };
      const step = it.width / it.str.length, len = Math.hypot(ux, uy) || 1;
      let at = 0;
      for (const part of it.str.split(/(\s+)/)) {
        if (part) chars.push({ ...base, c: part, X: a * m[4] + c * m[5] + e + ux / len * at * step, Y: b * m[4] + d * m[5] + f + uy / len * at * step, w: part.length * step, adv: part.length * step });
        at += part.length;
      }
    }
    return placeWords({ chars }, viewport.width, viewport.height);
  }

  /* ---------- page layout: words -> blocks in reading order ---------- */

  const SUP = { "+": "⁺", "-": "⁻", "−": "⁻", "–": "⁻", "(": "⁽", ")": "⁾", "=": "⁼" }, SUBS = { "+": "₊", "-": "₋", "−": "₋", "(": "₍", ")": "₎", "=": "₌" };
  [..."⁰¹²³⁴⁵⁶⁷⁸⁹"].forEach((c, i) => { SUP[i] = c; });
  [..."₀₁₂₃₄₅₆₇₈₉"].forEach((c, i) => { SUBS[i] = c; });
  const SUP_LETTER = Object.fromEntries([..."abcdefghijklmnoprstuvwxyz"].map((c, i) => [c, [..."ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻ"][i]]));

  const BULLET = /^\s*(?:[•▪●◦‣■□◆◇►▸➤❖∙·○✓✔\uF0B7\uF0A7]|[-–—](?=\s))\s*/;
  const NUMBERED = /^\s*(?:\(?(\d{1,3}|[a-zA-Z]|[ivxIVX]{1,5})[.)])\s+(?=\S)/;
  const CAPTION = /^\s*(?:e|supplementary |online |web )?(figure|fig|table|box|plate|chart|graph|algorithm|scheme|video|şekil|resim|tablo|çizelge|grafik|kutu|algoritma|foto(?:ğraf)?)\.?\s*(?:[A-Z]{1,2}[-–.]?)?\d+(?:[.\-–]\d+)*[A-Za-z]?(?![\p{L}\d])/iu;
  const FIGURE_WORD = /^\s*(?:e|supplementary |online |web )?(?:figure|fig|plate|chart|graph|algorithm|scheme|video|şekil|resim|grafik|algoritma|foto)/iu;
  const NOTE_MARK = /^\s*(?:[*∗†‡§¶‖#]+|[⁰¹²³⁴⁵⁶⁷⁸⁹]+|[ᵃᵇᶜᵈᵉᶠᵍ])\s*(?=\S)/u;
  const PAGE_NUMBER = /^[\s|·•–—-]*(?:(?:page|sayfa|p\.|s\.)\s*)?(?:\d{1,4}|[ivxl]{1,7})(?:\s*(?:of|\/)\s*\d{1,4})?[\s|·•–—-]*$/i;

  const KEEP_HYPHEN = new Set(("well long short high low iron self end follow beta alpha gamma life drug dose age sex time cost evidence blood " +
    "insulin vitamin hormone heart left right half full two three four one cross x t b").split(" "));

  const COMPOUND_END = /^(?:dependent|independent|induced|related|associated|based|like|free|specific|mediated|binding|resistant|sensitive|acquired|negative|blockers?|onset|threatening|up|lived|standing|derived|bound|containing|responsive|releasing|converting|stimulating|deficient|controlled|quality|sided|shaped)$/;
  const LEADERS = /(?:\.\s?){4,}\s*(?:\d{1,4}|[ivxl]{1,6})$/;       // a line of a contents page

  // Joins wrapped lines. A hyphen at a line end is dropped unless the word is a real compound.
  function joinLines(lines, vocabulary) {
    return lines.reduce((acc, next) => {
      if (!acc) return next;
      if (acc.endsWith("\u00AD")) return acc.slice(0, -1) + next;
      const m = /([\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*)-$/u.exec(acc);
      if (!m) return acc + (/[\d\p{L}][–—/]$/u.test(acc) && /^[\p{L}\p{N}]/u.test(next) ? "" : " ") + next;
      const left = m[1], tail = left.split("-").at(-1), right = (/^[\p{L}\p{N}]+/u.exec(next) || [""])[0];
      if (!right) return acc + " " + next;
      if (/^(?:ing|ed|er|ers|es|ly|al|ness|ments?|able|ance|ence|ity|ive|ous|tions?|sions?|ic|ical)$/.test(right) && tail.length > 1) return acc.slice(0, -1) + next;
      const joined = vocabulary.has((tail + right).toLowerCase()), hyphen = vocabulary.has((tail + "-" + right).toLowerCase());
      const compound = /^[\p{Lu}\p{N}]/u.test(right) || /\p{N}/u.test(tail) || /^\p{Lu}{2,}$/u.test(tail) || tail.length === 1 || KEEP_HYPHEN.has(tail.toLowerCase()) || (COMPOUND_END.test(right) && tail.length > 2);
      return ((hyphen !== joined ? hyphen : compound) ? acc : acc.slice(0, -1)) + next;
    }, "");
  }
  function vocabularyOf(texts) {
    const seen = new Set();
    for (const t of texts) for (const m of t.toLowerCase().matchAll(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu)) {
      if (t[m.index + m[0].length] === "-") continue;               // a broken word proves nothing
      seen.add(m[0]);
      if (m[0].includes("-")) { const p = m[0].split("-"); for (let i = 1; i < p.length; i++) seen.add(p[i - 1] + "-" + p[i]); }
    }
    return seen;
  }

  // Baseline rows; superscripts stay rows of their own.
  function rowsOf(words) {
    const rows = [];
    for (const w of words.slice().sort((p, q) => p.y - q.y)) {
      const row = rows.at(-1);
      if (row && w.y - row.y < 0.25 * Math.min(w.h, row.h)) row.words.push(w);
      else rows.push({ y: w.y, h: w.h, words: [w] });
    }
    rows.forEach((r) => r.words.sort((p, q) => p.x - q.x));
    return rows;
  }
  // Pieces of a row with only word-sized gaps between them.
  function runsOf(row, gap = 0.9) {
    const runs = [];
    for (const w of row.words) {
      const run = runs.at(-1);
      if (run && w.x - run.x2 < gap * Math.min(w.h, run.h)) { run.words.push(w); run.x2 = Math.max(run.x2, w.x2); run.h = Math.max(run.h, w.h); }
      else runs.push({ x: w.x, x2: w.x2, y: w.y, h: w.h, words: [w] });
    }
    for (const r of runs) { r.top = r.y - 0.78 * r.h; r.bot = r.y + 0.22 * r.h; }
    return runs;
  }

  function raise(s, up) {
    if (up && /^[a-z]$/.test(s) && SUP_LETTER[s]) return SUP_LETTER[s];
    const map = up ? SUP : SUBS;
    return /^[\d+\-−–()=,\s]+$/.test(s) && /[\d+\-−–]/.test(s) ? s.replace(/[^,\s]/g, (c) => map[c] || c) : s;
  }

  // Words of one column -> lines with text; raised and lowered words join the line they belong to.
  function toLines(words) {
    const lines = [];
    for (const w of words.slice().sort((p, q) => q.h - p.h)) {
      const away = (l) => Math.abs(w.y - l.y);
      let best = null;
      for (const l of lines) if (away(l) < (w.h < 0.85 * l.h ? 0.62 : 0.3) * l.h && (!best || away(l) < away(best))) best = l;
      if (best) best.words.push(w);
      else lines.push({ y: w.y, h: w.h, words: [w] });
    }
    return lines.sort((p, q) => p.y - q.y).map(finishLine).filter((l) => l.text);
  }
  function finishLine(l) {
    l.words.sort((p, q) => p.x - q.x);
    const share = new Map(), chars = sum(l.words, (w) => w.str.length);
    for (const w of l.words) { const k = Math.round(w.h * 4) / 4; share.set(k, (share.get(k) || 0) + w.str.length); }
    const size = [...share].sort((p, q) => q[1] - p[1] || q[0] - p[0])[0][0];
    const main = l.words.filter((w) => Math.abs(w.h - size) < 0.2);
    const y = median((main.length ? main : l.words).map((w) => w.y));
    let text = "", prev = null;
    for (const w of l.words) {
      let s = w.str;
      if (w.h < 0.86 * size && !w.drop) {
        if (y - w.y > 0.16 * size) s = raise(s, true);
        else if (w.y - y > 0.06 * size) s = raise(s, false);
      }
      const gap = prev ? w.x - prev.x2 : 0, small = prev && Math.min(w.h, prev.h) < 0.86 * size;
      const spaced = prev && !(prev.drop && /^\p{Ll}/u.test(s)) && (gap > 0.13 * size || (w.sp && !w.glue && gap > (small ? 0.09 : 0.04) * size && !/^[,.;:)\]]/.test(s)));
      text += (spaced ? " " : "") + s;
      prev = w;
    }
    const on = (f) => sum(l.words, (w) => (f(w) ? w.str.length : 0)) / chars;
    const fonts = new Map();
    for (const w of l.words) fonts.set(w.font, (fonts.get(w.font) || 0) + w.str.length);
    const x = Math.min(...l.words.map((w) => w.x)), x2 = Math.max(...l.words.map((w) => w.x2));
    const first = l.words[0];
    return {
      y, h: size, x, x2, top: y - 0.78 * size, bot: y + 0.22 * size, text: text.replace(/\s+/g, " ").trim(), words: l.words,
      bold: on((w) => w.font.bold), italic: on((w) => w.font.italic), firstBold: first.font.bold,
      font: [...fonts].sort((p, q) => q[1] - p[1])[0][0], color: l.words[l.words.length >> 1].color,
    };
  }

  /* The x position between two columns, or null. els: runs and atoms {x, x2, top, bot, h, atom}. */
  function findGutter(els, unit) {
    const all = els.filter((e) => e.atom || e.x2 - e.x > 1.2 * e.h);
    if (all.length < 6) return null;
    const left = Math.min(...els.map((e) => e.x)), right = Math.max(...els.map((e) => e.x2)), width = right - left;
    if (width < 14 * unit) return null;
    for (const e of all) e.weight = e.atom ? Math.max(1, (e.bot - e.top) / (1.25 * unit)) : 1;
    const total = sum(all, (e) => e.weight), steps = 400, crossed = new Float64Array(steps + 1);
    for (const e of all) {
      const from = Math.ceil(((e.x + 0.5 - left) / width - 0.18) / 0.64 * steps), to = Math.floor(((e.x2 - 0.5 - left) / width - 0.18) / 0.64 * steps);
      for (let k = Math.max(0, from); k <= Math.min(steps, to); k++) crossed[k] += e.weight;
    }
    const spans = [];
    for (let k = 0; k <= steps; k++) {
      const s = spans.at(-1);
      if (s && Math.abs(s.crossed - crossed[k]) < 0.01) s.to = k; else spans.push({ crossed: crossed[k], from: k, to: k });
    }
    const at = (k) => left + width * (0.18 + 0.64 * k / steps);
    const good = spans.filter((s) => at(s.to) - at(s.from) > 0.45 * unit && s.crossed <= 0.7 * total)
      .sort((p, q) => p.crossed - q.crossed || (q.to - q.from) - (p.to - p.from));
    for (const s of good.slice(0, 6)) {
      const x = at((s.from + s.to) / 2);
      const L = all.filter((e) => e.x2 <= x + 1), R = all.filter((e) => e.x >= x - 1);
      const heavy = (side) => sum(side, (e) => e.weight), n = Math.min(heavy(L), heavy(R));
      if (n < 4) continue;
      // Columns stand side by side: enough printed lines need a partner across the gutter.
      const beside = sum(L, (e) => Math.min(e.weight, sum(R, (o) => (o.top < e.bot + 0.4 * unit && o.bot > e.top - 0.4 * unit ? o.weight : 0))));
      if (beside < Math.max(4, 0.12 * s.crossed)) continue;
      // How much of the column width the printed rows fill; two columns side by side count together.
      const fills = (side, w) => {
        const rows2 = new Set(side.filter((e) => !e.atom).map((e) => Math.round(e.y / 3))).size + sum(side, (e) => (e.atom ? e.weight : 0));
        return sum(side, (e) => (e.x2 - e.x) * e.weight) / rows2 > 0.5 * w;
      };
      const edge = (side) => { const m = new Map(); for (const e of side) { const k = Math.round(e.x / 2); m.set(k, (m.get(k) || 0) + e.weight); } let best = 0; for (const [k, v] of m) best = Math.max(best, v + (m.get(k + 1) || 0)); return best / heavy(side); };
      const slim = Math.min(...[L, R].map((side) => sum(side, (e) => (e.x2 - e.x) * e.weight) / heavy(side))) < 3 * unit;   // page numbers, not a column
      if ((fills(L, x - left) && fills(R, right - x)) || (!slim && s.crossed < 0.04 * total && n >= 12 && edge(R) > 0.5 && edge(L) > 0.5)) return { x, width, left };
    }
    return null;
  }

  /* els -> segments in reading order; each is a list of els from one column. Whatever crosses the gutter cuts the page
     into bands, and each band is read left column first. */
  function order(els, unit, depth = 0) {
    const gutter = depth < 4 && findGutter(els, unit);
    if (!gutter) return els.length ? [els] : [];
    const gx = gutter.x, wideOnes = new Set(els.filter((e) => e.x < gx - 1 && e.x2 > gx + 1));
    const rows = [...wideOnes].filter((e) => !e.atom);
    for (const e of els) if (!wideOnes.has(e) && !e.atom && rows.some((r) => Math.abs(e.y - r.y) < 0.5 * r.h && e.x2 > r.x - 2.2 * r.h && e.x < r.x2 + 1.2 * r.h)) wideOnes.add(e);
    const isLeft = (e) => (e.x + e.x2) / 2 < gx, rest = els.filter((e) => !wideOnes.has(e)), others = rest.filter((e) => !isLeft(e));
    for (const e of rest) { // a large heading at the left with nothing beside it, and right-column text above and below, spans too
      if (!isLeft(e) || e.atom || e.h < 1.3 * unit) continue;
      const beside = others.some((o) => o.bot > e.top - 0.5 * e.h && o.top < e.bot + 0.3 * e.h);
      if (!beside && others.some((o) => o.top > e.bot)) wideOnes.add(e);
    }
    // A heading at the left, nothing beside it and full-width text next below, opens that text.
    for (const e of rest.filter((v) => isLeft(v) && !v.atom && !wideOnes.has(v)).sort((p, q) => q.y - p.y)) {
      if (e.h < 1.08 * unit && !e.words.every((w) => w.font.bold)) continue;
      if (others.some((o) => o.bot > e.top - 0.5 * e.h)) continue;
      const below = els.filter((o) => o !== e && o.top > e.y - 0.1 * e.h).reduce((p, q) => (!p || q.top < p.top ? q : p), null);
      if (below && wideOnes.has(below)) wideOnes.add(e);
    }
    const cuts = [...wideOnes].sort((p, q) => p.top - q.top), columns = rest.filter((e) => !wideOnes.has(e)), out = [];
    const mid = (e) => (e.atom ? (e.top + e.bot) / 2 : e.y - 0.3 * e.h);
    let from = -Infinity, open = null;
    for (const cut of [...cuts, null]) {
      const to = cut ? mid(cut) : Infinity, band = columns.filter((e) => mid(e) >= from && mid(e) < to);
      if (band.length) {
        out.push(...order(band.filter(isLeft), unit, depth + 1), ...order(band.filter((e) => !isLeft(e)), unit, depth + 1));
        open = null;
      }
      if (!cut) break;
      if (!open) out.push(open = []);
      open.push(cut);
      from = to;
    }
    return out.filter((s) => s.length);
  }

  /* Rows in the outer margins, the only places a running head can be: [top rows, bottom rows], each from the edge inwards. */
  function marginRows(P) {
    if (P.margins) return P.margins;
    const rows = rowsOf(P.words), low = P.H * 0.125;
    const describe = (r) => {
      const runs = runsOf(r, 3), text = runs.map((x) => finishLine({ y: r.y, words: x.words.slice() }).text).join("   ");
      const large = Math.max(...r.words.map((w) => w.h)) > 1.45 * P.body, caption = CAPTION.test(text);
      return { ...r, text, runs, key: caption || large ? "" : text.toLowerCase().replace(/[\d\p{P}\p{S}\s]+/gu, "") };
    };
    return P.margins = [
      rows.slice(0, 4).filter((r) => r.y < low).slice(0, 3).map(describe),
      rows.slice(-4).filter((r) => r.y > P.H - low).slice(-3).reverse().map(describe),
    ];
  }

  // Marks page numbers and running heads; near: neighbouring pages, label: this page's printed number.
  function dropRunning(P, near, label) {
    const gone = new Set();
    marginRows(P).forEach((rows, bottom) => {
      const inner = rows.length;
      for (let i = 0; i < inner; i++) {
        const row = rows[i], next = rows[i + 1];
        const repeated = row.key.length > 2 && near.some((N) => marginRows(N)[bottom].some((r) => r.key === row.key && Math.abs(r.y - row.y) < 5));
        if (!bottom && /^\S+\s+(?:\d+|[IVXL]+)$/.test(row.text) && CHAPTER.test(row.text) && P.words.some((w) => w.h > 1.6 * P.body && w.y > row.y && w.y - row.y < 6 * P.body)) break;  // "CHAPTER 3" above its title
        const parts = row.runs.map((r) => finishLine({ y: row.y, words: r.words.slice() }).text);
        const numbered = label && row.text.length < 110 && !CAPTION.test(row.text) &&
          (parts[0] === label || parts.at(-1) === label || row.text.startsWith(label + " ") || row.text.endsWith(" " + label));
        const body = P.words.filter((w) => !row.words.includes(w) && !gone.has(w));
        const clear = !body.length || (bottom ? row.y - row.h - Math.max(...body.map((w) => w.y)) : Math.min(...body.map((w) => w.y - w.h)) - row.y) > (next ? 0.35 : 0.5) * row.h;
        const edge = bottom ? row.y > P.H * 0.93 : row.y < P.H * 0.085;
        if (!(PAGE_NUMBER.test(row.text) && clear) && !repeated && !(numbered && clear && edge)) break;
        row.words.forEach((w) => gone.add(w));
      }
    });
    return gone;
  }

  const FINISHED = /[.?!:…]["')\]”’»⁰¹²³⁴⁵⁶⁷⁸⁹,–\d*†‡]*$/;
  const wordCount = (t) => (t.match(/[\p{L}\p{N}]+/gu) || []).length;

  // A large first letter belongs to the first line of its paragraph.
  function dropCaps(P) {
    for (const cap of P.words) {
      if (cap.str.length !== 1 || cap.h < 1.8 * P.body || !/\p{Lu}/u.test(cap.str)) continue;
      const top = cap.y - 0.68 * cap.h, beside = P.words.filter((w) => w !== cap && w.h < 0.7 * cap.h && w.x > cap.x2 - 3 && w.x < cap.x2 + 1.6 * P.body && w.y > top && w.y < cap.y + 3);
      if (!beside.length) continue;
      const first = beside.reduce((p, q) => (q.y < p.y ? q : p));
      Object.assign(cap, { y: first.y, h: first.h, drop: true });
    }
  }
  // Built-up fractions: words right above and below a short rule become one word, "a/b".
  function fractions(P, free) {
    for (const r of P.rules) {
      if (r.used || r.dir !== "h" || wide(r) < 5 || wide(r) > 0.45 * P.W) continue;
      const near = (up) => P.words.filter((w) => { if (!free(w)) return false; const d = up ? r.y - w.y : w.y - 0.7 * w.h - r.y; return d > -0.15 * w.h && d < 0.8 * P.body && w.x > r.x - 3 && w.x2 < r.x2 + 3; });
      const above = near(true), below = near(false);
      if (!above.length || !below.length || above.length > 14 || below.length > 14) continue;
      const reach = (ws) => Math.max(...ws.map((w) => w.x2)) - Math.min(...ws.map((w) => w.x)), middle = (ws) => (Math.max(...ws.map((w) => w.x2)) + Math.min(...ws.map((w) => w.x))) / 2;
      if (Math.max(reach(above), reach(below)) < 0.75 * wide(r) || Math.abs(middle(above) - middle(below)) > 3) continue;   // centred on each other
      // Nothing else on those two lines, or it is an underlined heading or a table.
      if (P.words.some((w) => !above.includes(w) && !below.includes(w) && ((w.x2 > r.x - 14 && w.x2 < r.x) || (w.x < r.x2 + 14 && w.x > r.x2)) && (Math.abs(w.y - above[0].y) < 1 || Math.abs(w.y - below[0].y) < 1))) continue;
      const text = (ws) => { const t = toLines(ws).map((l) => l.text).join(" "); return /\s/.test(t) ? `(${t})` : t; };
      const size = Math.max(...above.map((w) => w.h), ...below.map((w) => w.h)), str = text(above) + "/" + text(below);
      const main = P.words.filter((w) => !above.includes(w) && !below.includes(w) && Math.abs(w.y - r.y - 0.25 * w.h) < 0.2 * w.h && Math.abs(centre(w) - centre(r)) < 200).map((w) => w.y);
      P.words = P.words.filter((w) => !above.includes(w) && !below.includes(w));
      P.words.push({ str, x: r.x, x2: r.x2, end: r.x2, y: main.length ? median(main) : r.y + 0.25 * size, h: size, font: above[0].font, color: above[0].color, sp: true, glue: false, n: str.length });
      r.used = true;
    }
  }

  /* P: {words, W, H, body, rules, rects, shapes, images} in reading direction. Returns blocks {type, level, text, rows, b, parts}. */
  function layout(P) {
    const taken = new Set();                                       // words used by tables, figures and captions
    const free = (w) => !taken.has(w);
    P.runs = rowsOf(P.words).flatMap((r) => runsOf(r));
    const captions = findCaptions(P, taken);
    const tables = findTables(P, captions, taken);
    const figures = findFigures(P, captions, tables, taken);
    fractions(P, free);
    const panels = findPanels(P, tables, figures, free);
    const vocabulary = vocabularyOf(toLines(P.words.filter((w) => w.str.length > 1)).map((l) => l.text));
    const ctx = { P, vocabulary, body: P.body, font: P.font };

    const atom = (kind, b, extra) => ({ atom: kind, x: b.x, x2: b.x2, top: b.y, bot: b.y2, y: b.y2, h: P.body, ...extra });
    const atoms = [
      ...captions.map((c) => atom("caption", c.b, { block: { type: "caption", text: joinLines(c.lines.map((l) => l.text), vocabulary), b: c.b } })),
      ...tables.map((t) => atom("table", t.b, { block: { type: "table", rows: t.rows, text: t.rows.map((r) => r.join("\t")).join("\n"), b: t.b } })),
      ...figures.map((f) => atom("figure", f.b, { block: { type: "figure", text: "", labels: f.labels, b: f.b } })),
    ];
    const elements = (words, own) => {
      const els = [...rowsOf(words).flatMap((r) => runsOf(r)), ...own], line = toLines(words);
      return order(els, median(line.map((l) => l.h)) || P.body);
    };
    const read = (words, own, inPanel) => paragraphs(elements(words, own), ctx, inPanel);

    const within = (b, e) => inside(b, (e.x + e.x2) / 2, (e.top + e.bot) / 2, 1);
    const rest = P.words.filter(free), inPanel = new Set();
    const panelAtoms = panels.map((b) => {
      const words = rest.filter((w) => !inPanel.has(w) && inside(b, (w.x + w.x2) / 2, w.y - 0.3 * w.h, 1)), own = atoms.filter((a) => !a.used && within(b, a));
      words.forEach((w) => inPanel.add(w)); own.forEach((a) => { a.used = true; });
      return atom("panel", b, { blocks: read(words, own, true) });
    });
    const blocks = read(rest.filter((w) => !inPanel.has(w)), [...atoms.filter((a) => !a.used), ...panelAtoms], false);
    return finishBlocks(blocks, P);
  }

  function paragraphs(segments, { P, vocabulary, body, font }, inPanel) {
    // A box is often set in a smaller size of its own; its headings are judged by that.
    if (inPanel) { const words = segments.flat().filter((e) => !e.atom).flatMap((e) => e.words); body = dominant(words, (w) => Math.round(w.h * 4) / 4) || body; }
    // Lines and atoms of each segment from top to bottom.
    const columns = segments.map((els) => {
      const lines = toLines(els.filter((e) => !e.atom).flatMap((e) => e.words));
      const left = Math.min(...els.map((e) => e.x)), right = Math.max(...els.map((e) => e.x2));
      return { left, right, items: [...lines, ...els.filter((e) => e.atom)].sort((p, q) => (p.atom ? (p.top + p.bot) / 2 : p.y - 0.3 * p.h) - (q.atom ? (q.top + q.bot) / 2 : q.y - 0.3 * q.h)) };
    });
    const pitches = columns.flatMap((c) => c.items.slice(1).flatMap((l, i) => (l.atom || c.items[i].atom || Math.abs(l.h - c.items[i].h) > 0.1 * l.h ? [] : [(l.y - c.items[i].y) / l.h])));
    const pitch = clamp(median(pitches) || 1.25, 1, 2);
    const out = [];
    let flow = null;                                               // the prose block that may continue in the next column
    let flowFull = false;

    const looksBold = (l) => l.bold > 0.85;
    const headish = (l) => l.h > 1.14 * body || (looksBold(l) && l.h > 0.93 * body);
    const marker = (l) => BULLET.test(l.text) || NUMBERED.test(l.text);
    for (const col of columns) {
      const lefts = col.items.filter((i) => !i.atom);
      const main = lefts.filter((l) => l.h > 0.9 * body), left = Math.min(...(main.length ? main : lefts).map((l) => l.x));
      // Where most lines end together, that is the column's edge; a stray longer line does not move it.
      const ending = (x) => lefts.filter((l) => Math.abs(l.x2 - x) < 2.5).length, far = Math.max(...lefts.map((l) => l.x2));
      const usual = lefts.length > 5 ? lefts.map((l) => l.x2).reduce((p, q) => (ending(q) > ending(p) ? q : p)) : far, even = ending(usual) > 0.34 * lefts.length;
      const right = even ? usual : far, width = Math.max(1, right - left);
      // A short rule above small print starts the footnotes of this column.
      const noteRule = P.rules.filter((r) => r.dir === "h" && !r.used && wide(r) > 20 && wide(r) < 0.6 * Math.max(width, 100) + 20 && r.x > col.left - 6 && r.x < col.left + 14 && r.y > P.H * 0.45)
        .filter((r) => { const under = lefts.filter((l) => l.y > r.y); return under.length && under[0].top - r.y < 2 * body && under.every((l) => l.h < 0.95 * body); }).sort((p, q) => p.y - q.y)[0];
      // Indexes and lists of names: most lines end although the next word would still have fitted.
      const ends = lefts.slice(1).filter((l, i) => lefts[i].x2 + 0.35 * l.h + (l.words[0].x2 - l.words[0].x) < right - Math.max(l.h, 0.12 * width)).length;
      const entries = lefts.filter((l) => /,\s*[\dA-Z]?\d+[a-z]?(?:[–,\s-]+\d+[a-z]?)*$/.test(l.text)).length;
      const listing = lefts.length > 9 && !even && (ends > 0.62 * lefts.length || entries > 0.55 * lefts.length) && !lefts.some((l) => centred(l, left, right) && formulaLike(l.text));
      markContents(lefts);
      let prev = null, block = null, first = true;
      const close = () => { block = null; };
      for (const item of col.items) {
        if (item.atom) {
          if (item.atom === "panel") out.push(...item.blocks.map((b) => ({ ...b, panel: true })));
          else out.push(item.block);
          prev = item; close(); continue;
        }
        const l = item, text = l.text, gapBefore = prev ? l.top - prev.bot : 0;
        const under = prev?.atom === "table" && l.h < 0.94 * body && gapBefore < 1.6 * l.h;           // table notes
        const note = under || (noteRule && l.y > noteRule.y) || (block?.type === "note" && !prev.atom && Math.abs(l.h - prev.h) < 0.05 * l.h && gapBefore < 0.9 * l.h) ||
          (!inPanel && l.h < 0.93 * body && l.y > P.H * 0.6 && NOTE_MARK.test(text) && !block);
        if (note) {
          const start = !block || block.type !== "note" || NOTE_MARK.test(text) || (NUMBERED.test(text) && l.x <= block.left + 14);
          if (start) out.push(block = { type: "note", lines: [], left: l.x, under });
          block.lines.push(l); prev = l; continue;
        }
        let joined = false;
        if (l.toc) { // one entry per line; a title that needed two lines comes with its first half
          const half = block && prev && !prev.atom && !prev.toc && block.lines.length < 3 && block.type !== "li" && Math.abs(l.h - prev.h) < 0.05 * l.h && looksBold(l) === looksBold(prev) && l.y - prev.y < 1.4 * l.h;
          if (half) { block.lines.push(l); block.type = "li"; } else out.push(block = { type: "li", lines: [l], left, right, x: l.x, textX: l.x, bodyLeft: left });
          block.toc = true; prev = l; flow = null; first = false; continue;
        }
        if (block?.toc) block = null;
        if (block && prev && !prev.atom && block.type !== "note") {
          const same = Math.abs(l.h - prev.h) < 0.12 * Math.max(l.h, prev.h) && Math.abs(looksBold(l) - looksBold(prev)) === 0;
          const spaced = l.y - prev.y > (block.type === "h" ? 1.55 : 1.32 * pitch) * l.h;
          const finished = FINISHED.test(prev.text), indent = l.x - left, full = prev.x2 > right - 0.14 * width;
          if (marker(l) && (block.type === "li" || finished || !full || BULLET.test(text)) && !(block.type === "li" && l.x > block.textX - 1 && NUMBERED.test(text))) joined = false;
          else if (block.type === "li") joined = !spaced && same && !LEADERS.test(prev.text) && (l.x > block.x + 0.35 * l.h || (!finished && l.x > block.x - 1));
          else if (block.type === "h") joined = same && !spaced && (l.h > 1.14 * body || !finished) && l.color === prev.color;
          else {
            const indented = !prev.words[0].drop && indent > 0.75 * l.h && prev.x - left < 0.5 * l.h && (finished || !full);
            // In wrapped text the first word of a line never fitted on the line above; if it did, the break was meant.
            const before = block.lines.at(-2), narrow = before && Math.abs(before.x2 - prev.x2) < 3, first = l.words[0];
            const fitted = !narrow && prev.x2 + 0.35 * l.h + (first.x2 - first.x) < right - Math.max(0.6 * l.h, (finished ? 0.03 : 0.12) * width);
            const shortEnd = fitted && /^["“(]?[\p{Lu}\d]/u.test(text);
            joined = same && !spaced && !indented && !shortEnd && !(headish(l) && !headish(prev)) && !LEADERS.test(text) && !LEADERS.test(prev.text) && !(listing && indent < 0.5 * l.h);
          }
          // A line that is centred on its own between others is an equation or a title line, not running text.
          if (joined && block.type === "p" && centred(l, left, right) && !centred(prev, left, right) && formulaLike(text)) joined = false;
          if (joined && block.type === "p" && block.formula) joined = false;
          if (joined && block.type === "p" && formulaLike(text) !== formulaLike(prev.text) && prev.x2 < right - 0.25 * width && (/:$/.test(prev.text) || formulaLike(prev.text))) joined = false;
        } else if (!block && first && flow && !inPanel && !headish(l) && !marker(l) && Math.abs(l.h - flow.lines.at(-1).h) < 0.12 * l.h) {
          // Column or band change: an unfinished paragraph goes on here.
          const last = flow.lines.at(-1);
          if (/[-\u00AD]$/.test(last.text) || (!FINISHED.test(last.text) && (flowFull || !/^\p{Lu}/u.test(text)))) { block = flow; joined = true; block.more = true; }
        }
        first = false;
        if (joined) block.lines.push(l);
        else {
          const li = marker(l) ? (BULLET.exec(text) || NUMBERED.exec(text)) : null, big = headish(l);
          block = { type: (li && !(big && l.h > 1.14 * body)) || LEADERS.test(text) ? "li" : big ? "h" : "p", lines: [l], left, right, x: l.x, bodyLeft: left };
          if (block.type === "li") { const w = l.words.find((v) => v.x > l.x + 0.2 * l.h && v !== l.words[0]); block.textX = w ? w.x : l.x + l.h; }
          if (block.type === "p" && centred(l, left, right) && formulaLike(text)) block.formula = true;
          out.push(block);
        }
        block.pagePart = col;
        if (block.type === "p" || block.type === "li") { flow = block; }
        else if (block.type === "h") flow = null;
        prev = l;
        if (flow === block) flowFull = l.x2 > right - 0.12 * width && lefts.length > 1;
      }
    }
    return out.map((b) => (b.lines ? toBlock(b, { vocabulary, body, font }) : b));
  }

  /* Lines of a contents page: a title, then dots or a wide gap, then a page number at the end; the numbers never go
     back. Marks them with l.toc = "Title … 12". */
  function markContents(lines) {
    const found = [];
    for (const l of lines) {
      const words = l.words.filter((w) => !/^[.·•…_\s]+$/.test(w.str)), last = words.at(-1), before = words.at(-2);
      const m = last && /^[.·…_]*(\d{1,4}|[ivxl]{1,7})$/.exec(last.str);
      if (!m || !before) continue;
      const dotted = words.length < l.words.length || /[.…_]{3,}$/.test(before.str) || /^[.…_]{2}/.test(last.str);
      if (!dotted && last.x - before.x2 < 1.8 * l.h) continue;
      const title = finishLine({ y: l.y, words: words.slice(0, -1) }).text.replace(/[\s.·…_]+$/, "");
      if (/\p{L}/u.test(title)) found.push({ l, title, page: m[1], n: /^\d/.test(m[1]) ? +m[1] : 0, dotted });
    }
    const back = found.filter((f, i) => i && f.n < found[i - 1].n).length, dotted = found.filter((f) => f.dotted).length;
    if ((found.length < 5 && dotted < 1) || back > Math.max(0, 0.12 * found.length)) return;
    for (const f of found) f.l.toc = `${f.title} … ${f.page}`;
  }

  const centred = (l, left, right) => l.x - left > 1.2 * l.h && Math.abs((l.x + l.x2) / 2 - (left + right) / 2) < 0.12 * (right - left);
  const formulaLike = (t) => /[=≈≤≥⇌→⇄∝∫∑√]/.test(t) && (t.match(/\p{L}{4,}/gu) || []).length <= 5 && !/[.;]$/.test(t);

  function toBlock(b, { vocabulary, body, font }) {
    const L = b.lines, h = median(L.map((l) => l.h)), ratio = h / body;
    let text = joinLines(L.map((l) => l.toc || l.text), vocabulary).replace(/\u00AD/g, "").replace(/\s+/g, " ").trim();
    text = text.replace(/\s*(?:\.\s?){4,}\s*/g, " … ").replace(/\s*…\s*$/, "…");
    const boxes = [];
    let last = null;
    for (const l of L) {
      const lb = { x: l.x, y: l.top, x2: l.x2, y2: l.bot };
      if (last && lb.y >= last.y - 1 && Math.abs(l.x - last.x) < 0.6 * Math.max(b.right - b.left || 200, 60)) Object.assign(last, join(last, lb));
      else boxes.push(last = lb);
    }
    const res = { type: b.type, text, b: boxes.reduce((p, q) => (area(q) > area(p) ? q : p)) };
    if (boxes.length > 1) res.parts = boxes;
    if (b.toc) return res;
    if (b.type === "li") {
      const num = !BULLET.test(text) && NUMBERED.test(text);
      res.text = num ? text : text.replace(BULLET, "");
      if (num) res.ordered = true;
      return res;
    }
    if (b.type === "note") { res.under = b.under; return res; }
    const words = wordCount(text), sentence = /[.;,]$/.test(text) && words > 5;
    if (b.formula || (b.type === "p" && L.length === 1 && /[=⇌]/.test(text) && formulaLike(text) && words < 14)) { res.type = "formula"; return res; }
    const bold = L.every((l) => l.bold > 0.85), italic = L.every((l) => l.italic > 0.85), caps = /\p{Lu}{3}/u.test(text) && text === text.toUpperCase() && !/\d{3}/.test(text);
    const other = L[0].font !== font;
    if (b.type === "h" && (words > 30 || (sentence && ratio < 1.3) || !/\p{L}/u.test(text) || L.length > 5)) res.type = "p";
    else if (b.type === "p" && L.length === 1 && words <= 10 && words > 0 && !/[=≤≥]/.test(text) && !/[.,;:]$/.test(text) && /^\p{Lu}|^\d/u.test(text) && ((caps && ratio > 0.8 && words > 1) || (italic && other && ratio > 0.95))) res.type = "h";
    if (res.type === "h") res.level = ratio >= 1.75 ? 1 : ratio >= 1.15 ? 2 : bold || caps ? 3 : 4;
    return res;
  }

  function finishBlocks(blocks, P) {
    const out = [];
    for (const b of blocks) {
      if (b.type !== "figure" && b.type !== "table" && !b.text) continue;
      const prev = out.at(-1);
      // Footnote continuation and headings broken by a wide gap.
      if (prev && b.type === "h" && prev.type === "h" && prev.level === b.level && b.level <= 2 && !prev.panel && Math.abs(prev.b.x - b.b.x) < 4 && b.b.y - prev.b.y2 < 0.6 * P.body && b.b.y > prev.b.y2 - 2) {
        prev.text += " " + b.text; prev.b = join(prev.b, b.b); continue;
      }
      out.push(b);
    }
    // Footnotes are read after the page's text; table notes stay with their table.
    const foot = out.filter((b) => b.type === "note" && !b.under);
    return [...out.filter((b) => !foot.includes(b)), ...foot];
  }

  /* ---------- captions, tables, figures, panels ---------- */

  const centre = (b) => (b.x + b.x2) / 2;
  const boxOfWords = (words) => words.reduce((b, w) => join(b, { x: w.x, y: w.y - 0.78 * w.h, x2: w.x2, y2: w.y + 0.22 * w.h }), { x: Infinity, y: Infinity, x2: -Infinity, y2: -Infinity });

  // "Figure 1.2 ..." and "Table 3 ..." paragraphs. Sentences that merely begin with such words are left alone.
  function findCaptions(P, taken) {
    const out = [], runs = P.runs.slice().sort((p, q) => p.y - q.y || p.x - q.x);
    const lineOf = (r) => finishLine({ y: r.y, words: r.words.slice() });
    for (const r of runs) {
      if (r.words.some((w) => taken.has(w))) continue;
      const l = lineOf(r), m = CAPTION.exec(l.text);
      if (!m) continue;
      const after = l.text.slice(m[0].length), next = after.trimStart(), own = l.words.find((w) => w.x > l.x + 1 && !w.glue) || l.words[0];
      const small = l.h < 0.95 * P.body, styled = l.words[0].font !== P.font && l.firstBold, foreign = l.font !== P.font;
      const pointed = /^\s*[.:|—–-]\s*\S/.test(after) || /^\s*[.:|]?\s*$/.test(after);
      const above = runs.find((q) => q !== r && q.y < r.y && r.y - q.y < 1.5 * r.h && Math.abs(q.h - r.h) < 0.05 * r.h && Math.min(q.x2, r.x2) - Math.max(q.x, r.x) > 0.5 * wide(r));
      const inText = above && !FINISHED.test(lineOf(above).text) && !styled;
      if (inText) continue;
      if (!(styled || ((small || foreign) && !/^\p{Ll}/u.test(next)) || (pointed && !above && !/^[\s.:]*\p{Ll}/u.test(after)) || (!above && /^["“(]?\p{Lu}/u.test(next)))) continue;
      const words = r.words.slice();
      for (const q of runs) if (q !== r && Math.abs(q.y - r.y) < 0.3 * r.h && q.x > r.x2 && q.x - r.x2 < 3.2 * r.h && Math.abs(q.h - r.h) < 0.15 * r.h && !q.words.some((w) => taken.has(w))) words.push(...q.words);
      let b = boxOfWords(words), y = r.y, seen = new Set(words);
      const lines = [finishLine({ y, words })], size = lines[0].h;
      for (;;) {                                                    // following lines: same size, tight, aligned
        const below = runs.filter((q) => q.y > y + 0.7 * size && q.y < y + 1.5 * size && Math.abs(q.h - size) < 0.09 * size && !q.words.some((w) => seen.has(w) || taken.has(w)) &&
          Math.min(q.x2, b.x2) - Math.max(q.x, b.x) > 0.3 * Math.min(wide(q), wide(b)) && (Math.abs(q.x - lines.at(-1).x) < 2 * size || Math.abs(q.x - b.x) < 2 * size || Math.abs(centre(q) - centre(b)) < size));
        if (!below.length || CAPTION.test(lineOf(below[0]).text) || NOTE_MARK.test(lineOf(below[0]).text)) break;
        const row = below.filter((q) => Math.abs(q.y - below[0].y) < 0.3 * size), ws = row.flatMap((q) => q.words), l2 = finishLine({ y: below[0].y, words: ws });
        if (lines.length > 24) break;
        // A paragraph in body type right under a caption: another font, or the caption had clearly ended.
        if (l2.font.name !== lines[0].font.name && l2.font.name !== lines.at(-1).font.name && l2.italic === lines.at(-1).italic && FINISHED.test(lines.at(-1).text)) break;
        if (!FIGURE_WORD.test(l.text)) { // a row of short pieces under the caption is the head of the table
          const beside = runs.filter((q) => q !== below[0] && Math.abs(q.y - below[0].y) < 0.3 * size && Math.abs(q.h - below[0].h) < 0.2 * size);
          if (beside.some((q) => (q.x < b.x2 - size && q.x > b.x - size) || (q.x < below[0].x && q.x > b.x - 16 * size && q.words.length < 5 && wide(q) < 10 * size))) break;
        }
        lines.push(l2); ws.forEach((w) => seen.add(w)); b = join(b, boxOfWords(ws)); y = below[0].y;
      }
      const all = [...seen];
      for (const w of P.words) if (!seen.has(w) && w.h < 0.85 * size && inside(b, centre(w), w.y - 0.3 * w.h, 1)) all.push(w);   // raised marks
      const done = toLines(all);
      all.forEach((w) => taken.add(w));
      out.push({ figure: FIGURE_WORD.test(l.text), lines: done, b: boxOfWords(all), h: size });
    }
    return out;
  }

  // Parallel rules at the same height (or x) that touch become one.
  function mergeRules(rules, dir) {
    const [a, a2, c, c2] = dir === "h" ? ["x", "x2", "y", "y2"] : ["y", "y2", "x", "x2"], out = [];
    for (const r of rules.filter((v) => v.dir === dir).sort((p, q) => p[c] - q[c] || p[a] - q[a])) {
      const at = (r[c] + r[c2]) / 2, same = out.findLast((o) => Math.abs(o.at - at) < 1.3 && r[a] <= o.to + 3 && r[a2] >= o.from - 3);
      if (same) { same.from = Math.min(same.from, r[a]); same.to = Math.max(same.to, r[a2]); same.parts.push(r); } else out.push({ at, from: r[a], to: r[a2], t: r.t, parts: [r], soft: r.soft });
    }
    return out;
  }
  function cluster(values, tolerance) {
    const out = [];
    for (const v of values.slice().sort((p, q) => p - q)) (out.length && v - out.at(-1).at(-1) <= tolerance ? out.at(-1) : (out.push([]), out.at(-1))).push(v);
    return out.map((g) => sum(g, (v) => v) / g.length);
  }

  /* Tables with rules: a grid of lines, or a stack of horizontal rules of equal length ("booktabs"), or shaded rows.
     Tables without rules: only below a "Table n" caption, or when several columns line up over many rows. */
  function findTables(P, captions, taken) {
    const H = mergeRules([...P.rules.filter((r) => wide(r) > 12 || r.dir === "v"),
      ...P.rects.filter((r) => r.filled && !r.framed && wide(r) > 60 && tall(r) > 6 && tall(r) < 0.5 * P.H).flatMap((r) => [{ x: r.x, x2: r.x2, y: r.y, y2: r.y, dir: "h", t: 0, soft: true }, { x: r.x, x2: r.x2, y: r.y2, y2: r.y2, dir: "h", t: 0, soft: true }])], "h").filter((r) => r.to - r.from > 24);
    const V = mergeRules(P.rules, "v").filter((r) => r.to - r.from > 6);
    const tables = [], claimed = () => tables.map((t) => t.b);
    const wordsIn = (b) => P.words.filter((w) => !taken.has(w) && inside(b, centre(w), w.y - 0.3 * w.h, 1.5));
    const accept = (t) => {
      if (!t || claimed().some((b) => area(meet(b, t.b)) > 0 && wide(meet(b, t.b)) > 0 && tall(meet(b, t.b)) > 0)) return;
      t.words.forEach((w) => taken.add(w));
      for (const r of [...P.rules, ...P.rects]) if (r.x > t.b.x - 4 && r.x2 < t.b.x2 + 4 && r.y > t.b.y - 4 && r.y2 < t.b.y2 + 4) r.used = true;
      tables.push(t);
    };

    // 1. Grids: horizontal and vertical lines that touch.
    const nodes = [...H.map((r) => ({ r, dir: "h" })), ...V.map((r) => ({ r, dir: "v" }))], root = nodes.map((_, i) => i);
    const find = (i) => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
    nodes.forEach((h, i) => { if (h.dir === "h") nodes.forEach((v, k) => { if (v.dir === "v" && v.r.at > h.r.from - 2.5 && v.r.at < h.r.to + 2.5 && h.r.at > v.r.from - 2.5 && h.r.at < v.r.to + 2.5) root[find(i)] = find(k); }); });
    const groups = new Map();
    nodes.forEach((v, i) => { const k = find(i); (groups.get(k) || groups.set(k, []).get(k)).push(v); });
    for (const g of groups.values()) {
      const hs = g.filter((v) => v.dir === "h").map((v) => v.r), vs = g.filter((v) => v.dir === "v").map((v) => v.r);
      if (hs.length < 2 || vs.length < 1 || hs.length > 400) continue;
      const b = { x: Math.min(...hs.map((r) => r.from), ...vs.map((r) => r.at)), x2: Math.max(...hs.map((r) => r.to), ...vs.map((r) => r.at)), y: Math.min(...hs.map((r) => r.at), ...vs.map((r) => r.from)), y2: Math.max(...hs.map((r) => r.at), ...vs.map((r) => r.to)) };
      if (wide(b) < 50 || tall(b) < 14 || area(b) > 0.92 * P.W * P.H) continue;
      if (P.shapes.filter((s) => s.x > b.x + 1 && s.x2 < b.x2 - 1 && s.y > b.y + 1 && s.y2 < b.y2 - 1).length > 3) continue;  // a chart or flow chart
      const ys = cluster([b.y, b.y2, ...hs.map((r) => r.at)], 3), xs = cluster([b.x, b.x2, ...vs.map((r) => r.at)], 3);
      const covered = (at, lines, lo, hi, key) => { const L = lines.filter((r) => Math.abs(r.at - at) < 4); return sum(L, (r) => Math.min(hi, r.to) - Math.max(lo, r.from)) / (hi - lo); };
      const solidY = sum(ys.slice(1, -1), (y) => Math.min(1, covered(y, hs, b.x, b.x2))) / Math.max(1, ys.length - 2);
      const solidX = sum(xs.slice(1, -1), (x) => Math.min(1, covered(x, vs, b.y, b.y2))) / Math.max(1, xs.length - 2);
      if ((ys.length > 2 && solidY < 0.45) || (xs.length > 2 && solidX < 0.35)) continue;
      accept(readTable(P, b, wordsIn(b), ys, xs.length > 2 ? xs : null, vs, captions));
    }

    // 2. Stacks of horizontal rules with the same ends.
    const open = H.filter((r) => !r.parts.some((p) => p.used) && r.to - r.from > 50 && (r.at > P.margin.top + 2 || r.soft));
    const stacks = [];
    for (const r of open) { const s = stacks.find((q) => Math.abs(q[0].from - r.from) < 7 && Math.abs(q[0].to - r.to) < 7); s ? s.push(r) : stacks.push([r]); }
    for (const s of stacks) {
      s.sort((p, q) => p.at - q.at);
      for (let i = 0; i < s.length - 1; i++) {
        let last = i, columns = 0;
        for (let k = i + 1; k < s.length; k++) {
          const band = { x: s[i].from - 2, x2: s[i].to + 2, y: s[k - 1].at, y2: s[k].at }, words = wordsIn(band);
          if (captions.some((c) => c.b.y > band.y - 1 && c.b.y2 < band.y2 + 1 && centre(c.b) > band.x && centre(c.b) < band.x2)) break;
          if (words.length) {
            const rows = rowsOf(words), dense = rows.map((r) => runsOf(r, 1.1)).filter((R) => R.length === 1 && wide(R[0]) > 0.75 * wide(band) && R[0].words.length > 6);
            if (dense.length >= 2 && dense.length > 0.35 * rows.length) break;
            if (tall(band) > 14 * P.body && !rows.some((r) => runsOf(r, 1).length > 1)) break;
            columns = Math.max(columns, median(rows.map((r) => runsOf(r, 0.9).length)));
          }
          last = k;
        }
        if (last === i || (last === i + 1 && !captions.some((c) => !c.figure && Math.abs(c.b.y2 - s[i].at) < 3 * P.body) && columns < 2)) continue;
        const b = { x: s[i].from, x2: s[last].to, y: s[i].at, y2: s[last].at };
        const inner = H.filter((r) => r.at > b.y + 1 && r.at < b.y2 - 1 && r.from > b.x - 4 && r.to < b.x2 + 4);
        const t = readTable(P, b, wordsIn({ ...b, x: b.x - 2, x2: b.x2 + 2 }), [b.y, ...s.slice(i + 1, last).map((r) => r.at), b.y2], null, [], captions, inner.filter((r) => r.to - r.from < 0.9 * wide(b)));
        if (t) { accept(t); i = last - 1; }
      }
    }

    // 3. No rules: rows below a table caption whose words keep to the same columns.
    for (const c of captions.filter((v) => !v.figure)) {
      if (tables.some((t) => (Math.abs(t.b.y - c.b.y2) < 3.2 * P.body || Math.abs(c.b.y - t.b.y2) < 3.2 * P.body) && Math.min(t.b.x2, c.b.x2) > Math.max(t.b.x, c.b.x))) continue;
      // The table may be wider than its caption: look over the whole column.
      const gutter = findGutter(P.runs.map((r) => ({ ...r })), P.body), split = gutter && (c.b.x2 < gutter.x || c.b.x > gutter.x) ? gutter.x : null;
      const mine = (r) => split === null || (centre(r) < split) === (centre(c.b) < split);
      const below = P.runs.filter((r) => r.y > c.b.y2 && mine(r) && !r.words.some((w) => taken.has(w))).sort((p, q) => p.y - q.y), rows = [];
      const across = Math.max(...P.runs.filter(mine).map((r) => r.x2)) - Math.min(...P.runs.filter(mine).map((r) => r.x));
      let x2 = c.b.x2;
      for (const r of below) {
        const row = rows.at(-1);
        if (row && Math.abs(row.y - r.y) < 0.3 * r.h) { row.runs.push(r); continue; }
        if (row && r.y - row.y > 3.4 * Math.max(r.h, row.runs[0].h)) break;
        if (!row && r.y - c.b.y2 > 3.6 * r.h) break;
        if (rows.length > 1 && r.words.length > 5 && wide(r) > 0.6 * across) break;                  // running text again
        rows.push({ y: r.y, runs: [r] });
      }
      while (rows.length && rows.at(-1).runs.length === 1 && (rows.length < 2 || rows.at(-1).y - rows.at(-2).y > 1.35 * rows.at(-1).runs[0].h)) rows.pop();
      const many = rows.filter((r) => r.runs.length > 1);
      if (many.length < 3 || many.length < 0.45 * rows.length) continue;
      x2 = Math.max(...rows.flatMap((r) => r.runs.map((q) => q.x2)));
      const words = rows.flatMap((r) => r.runs.flatMap((q) => q.words)), b = boxOfWords(words);
      accept(readTable(P, { ...b, x2 }, words, [b.y, b.y2], null, [], captions, [], true));
    }
    return tables;
  }

  // Column borders inside a region without vertical lines: strips that (almost) no row crosses.
  function columnBorders(rows, b, unit) {
    const steps = Math.max(10, Math.round(wide(b))), cover = new Uint16Array(steps + 1), at = (x) => clamp(Math.round((x - b.x) / wide(b) * steps), 0, steps);
    for (const r of rows) {
      const hit = new Uint8Array(steps + 1);
      for (const run of runsOf(r, 0.42)) hit.fill(1, at(run.x), at(run.x2) + 1);
      for (let k = 0; k <= steps; k++) cover[k] += hit[k];
    }
    const allowed = rows.length >= 6 ? Math.max(1, Math.floor(rows.length * 0.1)) : 0, gaps = [];
    for (let k = 0; k <= steps; k++) if (cover[k] <= allowed) { const g = gaps.at(-1); g && g.to === k - 1 ? g.to = k : gaps.push({ from: k, to: k }); }
    const X = (k) => b.x + k / steps * wide(b), out = [];
    for (const g of gaps) {
      if (g.from === 0 || g.to === steps) continue;
      const width = X(g.to) - X(g.from) + 1, mid = X((g.from + g.to) / 2);
      if (width < 0.36 * unit) continue;
      // Rivers of word spaces are narrow and ragged; real columns start or end at one place.
      const right = rows.map((r) => r.words.find((w) => w.x > mid - 1)).filter(Boolean).map((w) => w.x), left = rows.map((r) => r.words.findLast((w) => w.x2 < mid + 1)).filter(Boolean).map((w) => w.x2);
      const lined = (v) => { const m = median(v); return v.filter((x) => Math.abs(x - m) < 2.5).length / Math.max(1, rows.length); };
      if (width < 1.6 * unit && Math.max(lined(right), lined(left)) < (width < 0.6 * unit ? 0.74 : 0.45)) continue;
      if (right.length < 2 || left.length < 1) continue;
      out.push(mid);
    }
    return out;
  }

  /* Words of a region -> rows of cells, or null when the region is not convincingly a table.
     ys: known row borders; xs: known column borders or null; vs: vertical lines; partial: short rules under header groups. */
  function readTable(P, b, words, ys, xs, vs, captions, partial = [], bare = false) {
    if (words.length < 4) return null;
    const unit = median(words.map((w) => w.h)), rows = rowsOf(words.filter((w) => w.h > 0.8 * unit));
    const lines = [];                                               // printed lines, raised marks included
    for (const r of rows) { const l = lines.at(-1); l && r.y - l.y < 0.4 * unit ? l.words.push(...r.words) : lines.push({ y: r.y, words: r.words.slice() }); }
    for (const w of words) if (w.h <= 0.8 * unit) { const l = lines.reduce((p, q) => (Math.abs(q.y - w.y) < Math.abs(p.y - w.y) ? q : p), lines[0]); l?.words.push(w); }
    lines.forEach((l) => l.words.sort((p, q) => p.x - q.x));
    if (!xs) xs = [b.x, ...columnBorders(lines, b, unit), b.x2];
    const cols = xs.length - 1;
    if (cols < 2 || cols > 30 || lines.length < 2) return null;
    const colOf = (w) => { for (let c = 0; c < cols; c++) if (centre(w) < xs[c + 1]) return c; return cols - 1; };
    // A run that crosses a border (a section title inside the table) stays whole, in the column where it starts.
    const cellsOf = (line) => {
      const cells = Array.from({ length: cols }, () => []);
      for (const run of runsOf(line, 0.6)) {
        const group = partial.find((r) => r.at > line.y - 2 && r.at < line.y + 1.3 * unit && r.from <= run.x + 3 && r.to >= run.x2 - 3 && r.to - r.from > 1.3 * (run.x2 - run.x));
        if (group) { cells[colOf({ x: group.from + 3, x2: group.from + 3 })].push(...run.words); continue; }       // a heading over several columns
        const from = colOf(run.words[0]), to = colOf(run.words.at(-1)), whole = to > from && runsOf(line, 0.6).length === 1 && !vs.length;
        for (const w of run.words) cells[whole ? from : colOf(w)].push(w);
      }
      return cells;
    };
    const table = [];                                               // [{cells: [[line words], ...] per column}]
    const bands = ys.slice(1).map((y2, i) => lines.filter((l) => l.y - 0.3 * unit >= ys[i] && l.y - 0.3 * unit < y2)).filter((g) => g.length);
    const ruledRows = bands.length >= 4 && median(bands.map((g) => g.length)) <= 3;
    const all = lines.map((l) => cellsOf(l)), edge = Array.from({ length: cols }, (_, c) => Math.max(0, ...all.filter((r) => r[c].length).map((r) => r[c].at(-1).x2)));
    /* Does printed line b continue the cells of line a? In wrapped text the first word below never fitted above. */
    const wraps = (a, b, row, uneven, apart) => {
      let shown = false;
      for (let c = 0; c < cols; c++) {
        if (!b[c].length) continue;
        if (!row[c].length) { if (apart) { shown = true; continue; } return false; }   // a cell that begins here belongs to a new row
        const first = b[c][0], up = a[c].length ? a[c] : null;
        if (!up) { if (apart) continue; return false; }
        if (up.at(-1).x2 + 0.28 * unit + (first.x2 - first.x) <= edge[c] - 0.3 * unit) return false;
        if (/^[\p{Ll}(]/u.test(first.str) || /[,(–/-]$/.test(up.at(-1).str) || (uneven && up.length > 1)) shown = true;
        else if (c === 0 && !uneven) return false;
      }
      return shown || (uneven && b.filter((x) => x.length).length < Math.max(2, 0.6 * cols));
    };
    bands.forEach((band, n) => {
      const cut = band.map((l) => all[lines.indexOf(l)]), gaps = band.slice(1).map((l, i) => l.y - band[i].y), tight = Math.min(...gaps, Infinity);
      const uneven = gaps.some((g) => g > 1.12 * tight), apart = gaps.filter((g) => g > 1.45 * Math.max(tight, 0.9 * unit)).length > 1, header = n === 0 && bands.length > 1;
      band.forEach((l, i) => {
        const gap = gaps[i - 1], split = header && partial.some((r) => i && r.at > band[i - 1].y - 2 && r.at < l.y);
        const goesOn = i > 0 && !split && (ruledRows ? gap < 1.9 * unit : header ? gap < 1.45 * unit : gap < 0.8 * unit || ((gap < 1.12 * tight || (apart && gap < 1.3 * unit)) && gap < 1.5 * unit && wraps(cut[i - 1], cut[i], table.at(-1).cells, uneven, apart)));
        if (goesOn) cut[i].forEach((ws, c) => ws.length && table.at(-1).cells[c].push(ws));
        else table.push({ cells: cut[i].map((ws) => (ws.length ? [ws] : [])) });
      });
    });
    const vocabulary = vocabularyOf(lines.map((l) => finishLine({ y: l.y, words: l.words.slice() }).text));
    const text = table.map((r) => r.cells.map((c) => joinLines(c.map((ws) => toLines(ws).map((l) => l.text).join(" ")), vocabulary).replace(BULLET, (m) => m.trim() + " ")));
    const flat = text.flat(), used = flat.filter(Boolean).length;
    const keep = [...Array(cols).keys()].filter((c) => text.some((r) => r[c]));
    if (keep.length < 2 || text.length < 2 || used < 0.4 * text.length * keep.length || Math.max(...flat.map((t) => t.length)) > 900) return null;
    const named = captions.some((c) => !c.figure && Math.min(c.b.x2, b.x2) > Math.max(c.b.x, b.x) && (Math.abs(b.y - c.b.y2) < 4 * P.body || Math.abs(c.b.y - b.y2) < 4 * P.body));
    // Two columns of running text between two rules are not a table.
    const long = flat.filter((t) => wordCount(t) > 28).length;
    if (!vs.length && !named && (long > 0.3 * used || (keep.length === 2 && lines.length > 12 && median(lines.map((l) => sum(l.words, (w) => w.str.length))) > 70))) return null;
    if (bare && text.length < 3) return null;
    const box = join(b, boxOfWords(words));
    return { b: box, rows: text.map((r) => keep.map((c) => r[c])), words };
  }

  /* Pictures and drawings: painted areas that lie close together, minus tables, frames, rules and backgrounds. */
  function findFigures(P, captions, tables, taken) {
    const page = { x: 0, y: 0, x2: P.W, y2: P.H }, whole = P.W * P.H;
    const inTable = (b) => tables.some((t) => area(meet(t.b, b)) > 0.6 * Math.max(1, area(b)) || inside(t.b, centre(b), (b.y + b.y2) / 2));
    const usable = (b) => !b.used && !inTable(b) && wide(b) < 1.02 * P.W && area(b) < 0.86 * whole;
    const inks = [
      ...P.images.map((b) => ({ ...meet(b, page), kind: "image", n: 1 })), ...P.shapes.map((b) => ({ ...meet(b, page), kind: "shape", n: b.n })),
      ...P.rects.map((b) => ({ ...b, kind: "rect", n: 1 })), ...P.rules.map((b) => ({ ...b, kind: "rule", n: 1 })),
    ].filter((b) => usable(b) && (b.kind !== "rule" || Math.max(wide(b), tall(b)) < 0.45 * Math.max(P.W, P.H)));
    if (!inks.some((b) => b.kind !== "rule") && inks.length < 5) return [];
    const near = (a, b, d) => a.x < b.x2 + d && b.x < a.x2 + d && a.y < b.y2 + d && b.y < a.y2 + d;
    const unite = (list, d, allowed = () => true) => {
      for (let changed = true; changed;) {
        changed = false;
        for (let i = 0; i < list.length; i++) for (let k = i + 1; k < list.length; k++) if (near(list[i], list[k], d) && allowed(list[i], list[k])) {
          const a = list[i], c = list[k];
          Object.assign(a, join(a, c), { images: a.images + c.images, shapes: a.shapes + c.shapes, rects: a.rects + c.rects, rules: a.rules + c.rules });
          list.splice(k--, 1); changed = true;
        }
      }
      return list;
    };
    // Cheap first pass on a coarse grid keeps drawings with thousands of strokes fast.
    const seeds = [];
    for (const b of inks.sort((p, q) => area(q) - area(p))) {
      const c = { x: b.x, y: b.y, x2: b.x2, y2: b.y2, images: +(b.kind === "image"), shapes: b.kind === "shape" ? b.n : 0, rects: +(b.kind === "rect"), rules: +(b.kind === "rule") };
      const host = seeds.find((s) => near(s, c, 3) && !captions.some((v) => crosses(v.b, join(s, c)) && !crosses(v.b, s)));
      if (host) Object.assign(host, join(host, c), { images: host.images + c.images, shapes: host.shapes + c.shapes, rects: host.rects + c.rects, rules: host.rules + c.rules });
      else seeds.push(c);
    }
    const body = P.runs.filter((r) => !r.words.some((w) => taken.has(w)));
    const prose = body.filter((r) => r.words.length > 5 && Math.abs(r.h - P.body) < 0.08 * P.body && r.words[0].font === P.font);
    const parted = (a, c) => { const u = join(a, c); return captions.some((v) => crosses(v.b, u) && !crosses(v.b, a) && !crosses(v.b, c)) || prose.some((r) => { const rb = { x: r.x, y: r.top, x2: r.x2, y2: r.bot }; return crosses(rb, u) && !crosses(rb, a) && !crosses(rb, c); }); };
    let areas = unite(seeds, 9, (a, c) => !parted(a, c));

    const textIn = (b) => body.filter((r) => inside(b, centre(r), r.y - 0.3 * r.h, 0));
    const captioned = (b) => captions.some((c) => c.figure && Math.min(c.b.x2, b.x2) > Math.max(c.b.x, b.x) && Math.min(Math.abs(c.b.y - b.y2), Math.abs(b.y - c.b.y2)) < 45);
    areas = areas.filter((b) => {
      const w = wide(b), h = tall(b), marks = b.shapes + b.rects + b.rules;
      if (w < 14 || h < 12) return captioned(b) && marks > 1;
      if ((b.y2 < P.margin.top + 4 || b.y > P.margin.bottom - 4 || b.y2 < 0.07 * P.H || b.y > 0.94 * P.H) && h < 50 && !captioned(b)) return false;   // logos in the margins
      const inner = textIn(b), sentences = inner.filter((r) => r.words.length > 5 && wide(r) > 0.55 * w).length;
      if (b.images) return w > 26 && h > 26 && (sentences < 4 || captioned(b));
      if (sentences >= 3 && marks < 14 && !captioned(b)) return false;                                                    // a text box
      if (captioned(b)) return marks > 2 || b.shapes > 0;
      return w > 40 && h > 30 && ((b.shapes >= 2 && marks >= 4) || marks >= 9 || b.shapes >= 6) && inner.length < 0.5 * marks + 6;
    });

    // Words printed in or right beside a picture (axis numbers, labels) belong to it.
    const loose = body.filter((r) => !prose.includes(r));
    for (const b of areas) {
      b.words = new Set();
      const plain = (r) => Math.abs(r.h - P.body) < 0.06 * P.body && r.words[0].font === P.font;
      for (let round = 0, grew = true; grew && round < 6; round++) {
        grew = false;
        for (const r of loose) {
          if (r.words.some((w) => b.words.has(w) || taken.has(w))) continue;
          const rb = { x: r.x, y: r.top, x2: r.x2, y2: r.bot }, within2 = inside(b, centre(r), (r.top + r.bot) / 2, 1);
          const reach = within2 ? 0 : plain(r) ? 0.25 * r.h : (r.words[0].font !== P.font && wide(r) < 0.45 * wide(b) ? 1.75 : 1.05) * r.h;
          if (!within2 && (!near(b, rb, reach) || wide(r) > 0.8 * wide(b) + 20 || r.h > 1.1 * P.body || NOTE_MARK.test(r.words[0].str))) continue;
          const u = join(b, rb);
          if (captions.some((c) => crosses(c.b, u) && !crosses(c.b, b)) || prose.some((q) => crosses({ x: q.x, y: q.top, x2: q.x2, y2: q.bot }, u) && !crosses({ x: q.x, y: q.top, x2: q.x2, y2: q.bot }, b))) continue;
          Object.assign(b, u); r.words.forEach((w) => b.words.add(w)); grew = true;
        }
      }
    }
    unite2(areas);
    // Panels above one caption are one figure.
    for (const c of captions.filter((v) => v.figure)) {
      const mine = areas.filter((b) => Math.min(c.b.x2, b.x2) - Math.max(c.b.x, b.x) > 0.3 * Math.min(wide(c.b), wide(b)) || (b.x > c.b.x - 10 && b.x2 < c.b.x2 + 10));
      const above = mine.filter((b) => b.y2 < c.b.y + 4 && !parted(b, { x: b.x, x2: b.x2, y: c.b.y - 1, y2: c.b.y - 0.5 }) && !captions.some((v) => v !== c && v.b.y > b.y2 - 4 && v.b.y < c.b.y && Math.min(v.b.x2, b.x2) > Math.max(v.b.x, b.x))).sort((p, q) => q.y2 - p.y2);
      for (let i = 1; i < above.length; i++) if (!parted(above[0], above[i]) && (above[0].y - above[i].y2 < 40)) { merge(above[0], above[i]); areas.splice(areas.indexOf(above[i]), 1); }
    }
    function merge(a, c) { Object.assign(a, join(a, c), { images: a.images + c.images }); c.words.forEach((w) => a.words.add(w)); }
    function unite2(list) { for (let i = 0; i < list.length; i++) for (let k = i + 1; k < list.length; k++) if (crosses(list[i], list[k])) { merge(list[i], list[k]); list.splice(k--, 1); } }

    return areas.map((b) => {
      const f = { x: Math.max(0, b.x), y: Math.max(0, b.y), x2: Math.min(P.W, b.x2), y2: Math.min(P.H, b.y2) };
      const words = P.words.filter((w) => !taken.has(w) && (b.words.has(w) || (inside(f, centre(w), w.y - 0.3 * w.h, 0))));
      words.forEach((w) => taken.add(w));
      for (const r of [...P.rects, ...P.rules]) if (inside(f, centre(r), (r.y + r.y2) / 2, 3)) r.used = true;
      const labels = rowsOf(words.filter((w) => w.h > 3)).flatMap((r) => runsOf(r)).map((r) => ({ text: finishLine({ y: r.y, words: r.words }).text, b: { x: r.x, y: r.top, x2: r.x2, y2: r.bot } })).filter((l) => /\p{L}/u.test(l.text)).slice(0, 80);
      return { b: f, labels };
    });
  }
  function crosses(a, b) { return a.x < b.x2 && b.x < a.x2 && a.y < b.y2 && b.y < a.y2; }

  // Framed or shaded boxes that hold text of their own (key points, clinical notes, sidebars).
  function findPanels(P, tables, figures, free) {
    const out = [];
    for (const r of P.rects.filter((b) => !b.used && wide(b) > 70 && tall(b) > 1.8 * P.body && area(b) < 0.62 * P.W * P.H).sort((p, q) => area(q) - area(p))) {
      if ([...tables, ...figures].some((t) => area(meet(t.b, r)) > 0.75 * area(r))) continue;
      const words = P.words.filter((w) => free(w) && inside(r, centre(w), w.y - 0.3 * w.h, 0));
      if (sum(words, (w) => w.str.length) < 12) continue;
      if (rowsOf(words).length === 1 && words[0].h > 1.12 * P.body) continue;                        // a shaded heading
      if (out.some((o) => area(meet(o, r)) > 0.5 * area(r))) continue;                               // frame and filling of one box
      // Text cut by the edge means a decorative area, not a box.
      if (P.words.some((w) => free(w) && w.x < r.x - 1 && w.x2 > r.x + 3 && w.y > r.y + 2 && w.y < r.y2 - 1)) continue;
      out.push({ x: r.x, y: r.y, x2: r.x2, y2: r.y2 });
    }
    // Shaded rows stacked on each other form one box.
    for (let i = 0; i < out.length; i++) for (let k = i + 1; k < out.length; k++) if (Math.abs(out[i].x - out[k].x) < 3 && Math.abs(out[i].x2 - out[k].x2) < 3 && out[k].y < out[i].y2 + 2 && out[i].y < out[k].y2 + 2) { Object.assign(out[i], join(out[i], out[k])); out.splice(k--, 1); }
    return out;
  }

  /* ---------- is the text layer usable? ---------- */

  const COMMON = {
    en: "the of and in to is with for by or are as from that on be at an this may which it not can patients also have has these was than",
    tr: "ve bir bu ile için olarak veya da de olan daha çok gibi en ise ya her kadar sonra göre ancak hem ne hastalarda olur",
    de: "der die und in den von zu das mit sich des auf für ist im dem nicht ein eine als auch es an werden aus er hat dass sie nach bei",
    fr: "de la le et les des en un du une que est pour qui dans par plus pas au sur ne se ce il sont avec ou son",
    es: "de la que el en y los se del las un por con no una su para es al lo como más o pero sus le ha",
    la: "et in est ad cum non ex ab sunt quae qui",
  };
  for (const k of Object.keys(COMMON)) COMMON[k] = new Set(COMMON[k].split(" "));

  // The language whose small words fill most of the text, or "".
  function languageOf(text) {
    const words = text.toLowerCase().match(/\p{L}+/gu) || [];
    if (words.length < 20) return "";
    const score = Object.entries(COMMON).map(([k, set]) => [k, words.filter((w) => set.has(w)).length / words.length]).sort((p, q) => q[1] - p[1]);
    if (score[0][1] >= (score[0][0] === "tr" ? 0.04 : 0.12)) return score[0][0];
    return (text.match(/[ğşıİ]/g) || []).length > words.length * 0.05 ? "tr" : "";
  }

  // "encoding": letters do not mean what is printed; "ocr": recognition so poor that reading it would mislead; "" when fine.
  function textProblem(whole) {
    const text = whole.replace(/(?:[.·•…_\-–]\s*){4,}/g, " ");            // dot leaders of contents pages, blanks to fill in
    const dense = text.replace(/\s/g, ""), n = dense.length;
    if (n < 60) return "";
    const count = (re) => (dense.match(re) || []).length;
    if (count(/[\uE000-\uF8FF\uFFFD\u0000-\u0008\u000E-\u001F\u0080-\u009F]/g) > 0.12 * n) return "encoding";
    const letters = count(/\p{L}/gu), latin = count(/\p{Script=Latin}/gu);
    if (letters < 0.35 * n && count(/[\p{S}\p{P}]/gu) > 0.42 * n && count(/\d/g) < 0.3 * n) return "encoding";
    if (latin < 0.6 * letters || latin < 60) return "";               // another script or a page of figures
    const tokens = text.split(/\s+/).filter((t) => /\p{L}/u.test(t)), words = text.match(/\p{L}{2,}/gu) || [];
    if (words.length < 12) return "";
    const lower = words.map((w) => w.toLowerCase());
    const common = Math.max(...Object.values(COMMON).map((set) => lower.filter((w) => set.has(w)).length)) / lower.length;
    const strange = words.filter((w) => {
      if (/^\p{Lu}{2,6}s?$/u.test(w)) return false;                    // abbreviations
      const plain = w.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/ı/g, "i");
      return (w.length > 3 && !/[aeiouyæœø]/.test(plain)) || /[bcdfghjklmnpqrstvwxz]{6}/.test(plain) || /\p{Ll}{2}\p{Lu}\p{Ll}/u.test(w) || /[aeiou]{5}/.test(plain);
    }).length / words.length;
    // Digits and capitals in the middle of most words, and none of the small words every language has.
    const mixed = tokens.filter((t) => /\p{L}\d\p{L}|\p{Ll}\p{Lu}|\p{L}[<>$?@+~]+\p{L}/u.test(t)).length / tokens.length;
    if (common < 0.04 && (strange > 0.3 || mixed > 0.18)) return "encoding";
    const broken = tokens.filter((t) => /https?:|www\.|@/.test(t) ? false : /[|~\\^<>{}_¬¦]/.test(t.replace(/^[<>~]/, "")) || /\p{Ll}[!;:"*=#$%&?]+\p{L}/u.test(t) || /^[!;:|'~]\p{Ll}/u.test(t) || /\p{Ll}\d+\p{Ll}/u.test(t) || /\p{Ll}'\p{Ll}{3}/u.test(t)).length / tokens.length;
    if (broken > 0.3 || (common < 0.12 && broken + strange > 0.4)) return "ocr";
    return "";
  }

  /* ---------- one PDF page -> PageContent ---------- */

  const mode = (map) => [...map].sort((p, q) => q[1] - p[1])[0]?.[0];
  function dominant(words, key) {
    const m = new Map();
    for (const w of words) { const k = key(w); m.set(k, (m.get(k) || 0) + w.str.length); }
    return mode(m);
  }

  class PdfReader {
    constructor(file, info) {
      this.file = file; this.pages = info.pages; this.labels = info.labels || null;
      this.light = new Map(); this.style = null; this.made = 0; this.serial = queue();
    }

    // Words of a page from its text items only: cheap, enough for margins, sizes and searching.
    lightPage(n) {
      if (!this.light.has(n)) {
        const made = this.file.use(async (doc) => {
          const page = await doc.getPage(n), viewport = page.getViewport({ scale: 1 });
          const P = wordsFromItems(await page.getTextContent(), viewport);
          P.body = dominant(P.words, (w) => Math.round(w.h * 4) / 4) || 10;
          return P;
        });
        made.catch(() => this.light.delete(n));
        this.light.set(n, made);
        if (this.light.size > 16) this.light.delete(this.light.keys().next().value);
      }
      return this.light.get(n);
    }

    // The book's body text size, from pages spread over the book (always the same ones, so results do not vary).
    bodySize() {
      return this.style ??= (async () => {
        const size = new Map(), count = Math.min(7, this.pages);
        for (let i = 0; i < count; i++) {
          const n = 1 + Math.round((this.pages - 1) * (i + 0.5) / count), P = await this.lightPage(n).catch(() => null);
          for (const w of P?.words || []) { const k = Math.round(w.h * 2) / 2; size.set(k, (size.get(k) || 0) + Math.min(w.str.length, 40)); }
        }
        return mode(size) || 0;
      })();
    }

    page(n, signal) { return this.serial(() => { checkAbort(signal); return this.build(n, signal); }); }

    async build(n, signal) {
      const usual = await this.bodySize();
      const { raw, size, words: fromItems } = await this.file.use(async (doc, lib) => {
        const page = await doc.getPage(n), viewport = page.getViewport({ scale: 1 });
        const ops = await page.getOperatorList({ annotationMode: lib.AnnotationMode.DISABLE });
        const read = readOperators(ops, lib.OPS, page.commonObjs, viewport), all = read.chars.map((c) => c.c).join("");
        // Right-to-left and vertical scripts need pdf.js's own ordering.
        const special = read.vertical || (all.match(/[\u0590-\u08FF]/g) || []).length > 0.2 * all.length;
        const items = special ? wordsFromItems(await page.getTextContent(), viewport) : null;
        page.cleanup();
        if (++this.made % 25 === 0) doc.cleanup().catch(() => {});    // drops fonts and images of earlier pages
        return { raw: read, words: items, size: { w: viewport.width, h: viewport.height } };
      }, signal);

      const placed = fromItems || placeWords(raw, size.w, size.h), { turn, W, H } = placed;
      const text = placed.words.map((w) => w.str).join(" "), letters = (text.match(/\p{L}/gu) || []).length;
      const paper = size.w * size.h, whole = { x: 0, y: 0, x2: size.w, y2: size.h };
      const covered = Math.min(1, sum(raw.images, (b) => area(meet(b, whole))) / paper);
      const result = (blocks, reason) => ({
        n, w: round(size.w), h: round(size.h), blocks, scanned: !!reason, ...(reason ? { reason } : {}),
        chars: sum(blocks, (b) => b.text.length),
      });
      if (letters < 50 && covered > 0.5 && !toLines(placed.words).some((l) => CAPTION.test(l.text))) return result([], "image");
      if (letters < 20 && covered < 0.5 && sum(raw.shapes, (s) => s.n) > 250) return result([], "outlined");
      const problem = textProblem(text);
      if (problem) return result([], problem);

      const pageBody = dominant(placed.words, (w) => Math.round(w.h * 4) / 4) || 10;
      const share = sum(placed.words, (w) => (Math.abs(w.h - pageBody) < 0.6 ? w.str.length : 0));
      const body = !usual || (share > 1400 && Math.abs(pageBody - usual) > 0.06 * usual) ? pageBody : usual;
      const to = (b) => turnBox(b, turnTo[turn], size.w, size.h);
      const flip = (r) => ({ ...to(r), dir: turn & 1 ? (r.dir === "h" ? "v" : "h") : r.dir });
      const P = {
        words: placed.words, W, H, body, rules: raw.rules.map(flip), rects: raw.rects.map(to), shapes: raw.shapes.map(to), images: raw.images.map(to),
        font: dominant(placed.words.filter((w) => Math.abs(w.h - body) < 0.6), (w) => w.font) || dominant(placed.words, (w) => w.font),
      };
      if (marginRows(P).flat().length) {
        const near = [n - 2, n - 1, n + 1, n + 2].filter((k) => k >= 1 && k <= this.pages);
        const around = (await Promise.all(near.map((k) => this.lightPage(k).catch(() => null)))).filter(Boolean);
        const gone = dropRunning(P, around, labelAt(this.labels, n) || String(n));
        P.words = P.words.filter((w) => !gone.has(w));
        P.margin = { top: Math.max(0, ...[...gone].filter((w) => w.y < H / 2).map((w) => w.y)), bottom: Math.min(H, ...[...gone].filter((w) => w.y > H / 2).map((w) => w.y - w.h)) };
      } else P.margin = { top: 0, bottom: H };
      checkAbort(signal);

      const unit = (b) => {
        const p = turnBox(b, turnBack[turn], size.w, size.h), c = (v) => Math.round(clamp(v, 0, 1) * 1e4) / 1e4;
        const x = c(p.x / size.w), y = c(p.y / size.h);
        return [x, y, round(c(p.x2 / size.w) - x, 4), round(c(p.y2 / size.h) - y, 4)];
      };
      dropCaps(P);
      const blocks = layout(P).map((b, i) => {
        const o = { id: `p${n}b${i + 1}`, type: b.type, ...(b.level ? { level: b.level } : {}), text: b.text, ...(b.rows ? { rows: b.rows } : {}), box: unit(b.b) };
        if (b.parts) o.parts = b.parts.map(unit);
        if (b.ordered) o.ordered = true;
        if (b.labels?.length) o.labels = b.labels.map((l) => ({ text: l.text, box: unit(l.b) }));
        return o;
      });
      return result(blocks);
    }

    // Plain text of a page for searching; a line per printed line.
    async plain(n, signal) {
      return this.file.use(async (doc) => {
        const content = await (await doc.getPage(n)).getTextContent();
        return content.items.map((i) => (i.str || "") + (i.hasEOL ? "\n" : "")).join("");
      }, signal);
    }
  }
  const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

  /* ---------- page labels ---------- */

  const roman = (n) => [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]].reduce((s, [v, t]) => { while (n >= v) { s += t; n -= v; } return s; }, "");
  const letterLabel = (n) => String.fromCharCode(97 + (n - 1) % 26).repeat(Math.ceil(n / 26));
  const STYLES = { D: String, r: roman, R: (n) => roman(n).toUpperCase(), a: letterLabel, A: (n) => letterLabel(n).toUpperCase() };

  // ["i","ii","1","2"] -> "1:r:1:|3:D:1:"
  function packLabels(labels) {
    if (!labels || labels.every((l, i) => l === String(i + 1))) return null;
    const read = (l) => {
      const m = /^(.*?)(\d+)$/.exec(l);
      if (m && m[2].length < 7) return [["D", +m[2], m[1]]];
      const all = [];
      for (const s of ["r", "R", "a", "A"]) for (let n = 1; n < 400; n++) if (STYLES[s](n) === l) { all.push([s, n, ""]); break; }
      return all;
    };
    const runs = [];
    let run = null;
    labels.forEach((l, i) => {
      const n = i + 1;
      if (run && STYLES[run.style] && run.prefix + STYLES[run.style](run.first + n - run.from) === l) return;
      const next = i + 1 < labels.length ? labels[i + 1] : null, options = read(l);
      const [style, first, prefix] = options.find(([s, k, p]) => next !== null && p + STYLES[s](k + 1) === next) || options[0] || ["", 0, l];
      runs.push(run = { from: n, style, first, prefix: prefix.replace(/[|:]/g, "") });
    });
    return runs.length > 400 ? null : runs.map((r) => [r.from, r.style, r.first, r.prefix].join(":")).join("|");
  }
  const labelRuns = new Map();
  function runsOfLabels(text) {
    if (!labelRuns.has(text)) labelRuns.set(text, String(text).split("|").map((r) => { const [from, style, first, prefix = ""] = r.split(":"); return { from: +from, style, first: +first, prefix }; }));
    return labelRuns.get(text);
  }
  function labelAt(text, n) {
    if (!text) return String(n);
    const run = runsOfLabels(text).findLast((r) => r.from <= n);
    return run ? run.prefix + (STYLES[run.style] ? STYLES[run.style](run.first + n - run.from) : "") : String(n);
  }
  function pageOf(book, label) {
    const want = String(label).trim();
    if (book.labels) for (let n = 1; n <= book.pages; n++) if (labelAt(book.labels, n) === want) return n;
    if (book.labels) for (let n = 1; n <= book.pages; n++) if (labelAt(book.labels, n).toLowerCase() === want.toLowerCase()) return n;
    const n = /^\d+$/.test(want) ? +want : 0;
    return n >= 1 && n <= book.pages ? n : null;
  }

  /* ---------- metadata ---------- */

  const JUNK_TITLE = /^(microsoft|adobe|acrobat|untitled|isimsiz|adsız|başlıksız|document|belge|dokument|doc|page|cover|kapak|layout|slide|presentation|sunu|scan|img|image|print|book|kitap|title|new|copy of|kopya|temp|test|pdf|file|front ?matter|fm|chapter|contents|index)[\s_\-.()\d]*$|^microsoft (word|power)|\.(docx?|pdf|indd|qxp|qxd|p65|tex|dvi|pptx?|rtf|fm|ps|eps|cdr|pmd|epub|txt|md)\b|^(ch(apter)?|bk|isbn)[\s_\-]*\d|www\.|https?:|^[\d\s_.\-]+$|\b(z-lib|libgen|pdfdrive|vk\.com|ebook3000)\b/i;
  const JUNK_AUTHOR = /^(user|admin|administrator|owner|unknown|anonymous|author|pc|hp|dell|lenovo|acer|asus|asustek|casper|windows|mac|microsoft|adobe|scan(ner)?|canon|epson|kullanıcı|yönetici|home|office|test|root|guest|default|none|n\/a|yazar|student|library|pdf.*|.*\b(pdf|acrobat|software|producer|indesign|quark|latex|calibre)\b.*)$/i;

  function goodTitle(v, producers = []) {
    const s = line(v, 200).replace(/^microsoft (office )?(word|powerpoint|excel) - /i, "").replace(/\.(docx?|pdf|indd|pptx?|rtf|epub)$/i, "");
    if ((s.match(/\p{L}/gu) || []).length < 4 || JUNK_TITLE.test(s) || producers.some((p) => p && p === s)) return "";
    if (!/\s/.test(s) && (/[_\d]/.test(s) || s.length > 24)) return "";    // an identifier such as "9780323_FM" or "scan0001"
    if (/^\d{5,}/.test(s)) return "";
    return s;
  }
  function goodAuthor(v) {
    const s = line(v, 200).replace(/\s*;\s*/g, ", ").replace(/,\s*$/, "");
    return !/\p{L}{2}/u.test(s) || JUNK_AUTHOR.test(s) || /@|www\.|https?:/.test(s) || (!/\s/.test(s) && /\d|_/.test(s)) ? "" : s;
  }
  function titleFromFile(name) {
    let s = String(name || "").replace(/\.(pdf|epub|txt|md|markdown|text)$/i, "").replace(/%20|\+/g, " ");
    try { s = decodeURIComponent(s); } catch { /* a stray % */ }
    s = s.replace(/\((?:z-?lib(?:rary)?|libgen|pdfdrive|www)[^)]*\)|\[[^\]]*\]|\b(?:z-lib\.org|libgen\.\w+|pdfdrive(?:\.com)?|vk\.com|ebook3000)\b/gi, " ")
      .replace(/_/g, " ").replace(/(\S)-(?=\S)/g, (m, a, i, all) => (/\s/.test(all) ? m : a + " ")).replace(/\b97[89]\d{10}\b/g, " ").replace(/\s*\(\d+\)\s*$/, "").replace(/\s+/g, " ").trim();
    s = s.replace(/^[\d\s.\-]+(?=\p{L}{3})/u, "");
    return line(s, 160).replace(/^\p{Ll}/u, (c) => c.toLocaleUpperCase("tr")) || "Adsız kitap";
  }

  function isbnIn(text) {
    const found = [];
    for (const m of text.matchAll(/(?:ISBN(?:[-\s]*1[03])?[:\s]*)?((?:97[89][\s\-–]?)?\d(?:[\s\-–]?\d){8}[\s\-–]?[\dXx])(?!\d)/g)) {
      const d = m[1].replace(/[^\dXx]/g, "").toUpperCase(), named = /ISBN/i.test(m[0]) || /ISBN/i.test(text.slice(Math.max(0, m.index - 40), m.index));
      if (d.length === 13 && [...d].reduce((n, c, i) => n + c * (i % 2 ? 3 : 1), 0) % 10 === 0) found.push([named ? 0 : 2, d]);
      else if (d.length === 10 && named && [...d].reduce((n, c, i) => n + (c === "X" ? 10 : +c) * (10 - i), 0) % 11 === 0) {
        const core = "978" + d.slice(0, 9), check = (10 - [...core].reduce((n, c, i) => n + c * (i % 2 ? 3 : 1), 0) % 10) % 10;
        found.push([1, core + check]);
      }
    }
    return found.sort((p, q) => p[0] - q[0])[0]?.[1] || "";
  }

  const ORDINALS = "first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth twenty-first twenty-second".split(" ");
  const SIRA = "birinci ikinci üçüncü dördüncü beşinci altıncı yedinci sekizinci dokuzuncu onuncu".split(" ");
  function editionIn(text) {
    const found = [], add = (n) => { if (n > 0 && n < 60) found.push(n); };
    for (const m of text.matchAll(/\b(\d{1,2})\s?(?:st|nd|rd|th)\s+(?:international |revised |student )?ed(?:ition|\.|n\b)/gi)) add(+m[1]);
    for (const m of text.matchAll(/\b([a-z]+(?:-[a-z]+)?)\s+(?:international |revised )?edition\b/gi)) add(ORDINALS.indexOf(m[1].toLowerCase()) + 1);
    for (const m of text.matchAll(/\b(\d{1,2})\s?[.’']?\s?(?:nci|ncı|üncü|uncu|inci|ıncı)?\s*bas(?:kı|ım)\b/giu)) add(+m[1]);
    for (const m of text.toLocaleLowerCase("tr").matchAll(/(\p{L}+) bas(?:kı|ım)\b/gu)) add(SIRA.indexOf(m[1]) + 1);
    const n = Math.max(0, ...found);
    return n ? `${n}. baskı` : "";
  }
  function yearIn(text) {
    const now = new Date().getFullYear() + 1, ok = (y) => y >= 1850 && y <= now, years = [];
    for (const m of text.matchAll(/(?:©|\(c\)|copyright|telif hakkı)[^\n]{0,60}/gi)) for (const y of m[0].match(/\b(?:18|19|20)\d\d\b/g) || []) if (ok(+y)) years.push(+y);
    if (!years.length) for (const m of text.matchAll(/(?:published|first published|edition|baskı|basım|yayın|printed)[^\n]{0,30}?\b((?:19|20)\d\d)\b/gi)) if (ok(+m[1])) years.push(+m[1]);
    return years.length ? Math.max(...years) : 0;
  }
  const PUBLISHERS = ["Elsevier", "Saunders", "Mosby", "Churchill Livingstone", "Wolters Kluwer", "Lippincott Williams & Wilkins", "McGraw-Hill", "McGraw Hill", "Springer", "Thieme", "Wiley-Blackwell", "Blackwell", "Wiley",
    "Oxford University Press", "Cambridge University Press", "Jones & Bartlett", "F. A. Davis", "F.A. Davis", "Pearson", "CRC Press", "Taylor & Francis", "Academic Press", "Karger", "Hodder Arnold", "Garland Science", "W. H. Freeman", "Macmillan",
    "ASM Press", "World Health Organization", "Nobel Tıp Kitabevleri", "Güneş Tıp Kitabevleri", "Palme Yayıncılık", "Akademisyen Kitabevi", "Hipokrat", "İstanbul Tıp Kitabevleri", "Dünya Tıp Kitabevi", "Atlas Kitapçılık", "Türkiye Klinikleri", "Anıtsal", "Pelikan", "Nobel Akademik"];
  function publisherIn(text) {
    const lower = text.toLowerCase(), named = PUBLISHERS.map((p) => [lower.indexOf(p.toLowerCase()), p]).filter(([i]) => i >= 0).sort((p, q) => p[0] - q[0])[0];
    if (named) return named[1];
    const m = /(?:published by|publisher:|yayınevi:|yayıncı:|(?:©|copyright)[^\n]{0,20}\b(?:19|20)\d\d,?(?: by)?)\s+([\p{Lu}][^\n.,;]{2,50})/iu.exec(text);
    return m && !/all rights|the author|by the/i.test(m[1]) ? line(m[1], 60) : "";
  }

  // [branch, weight, words]; words match at a word start, in titles, subjects and outlines.
  const BRANCHES = [
    ["Anatomi", 3, "anatom netter sobotta gray's moore thieme kas iskelet osteolog topograph dissect diseksiyon musculoskeletal"],
    ["Histoloji", 4, "histolog junqueira embriyol embryol ross pawlina wheater cell-biology doku"],
    ["Fizyoloji", 3, "physiolog fizyolo guyton ganong boron costanzo"],
    ["Biyokimya", 4, "biochem biyokimya harper lehninger stryer metabolism metabolizma enzym molecular moleküler"],
    ["Mikrobiyoloji", 4, "microbiol mikrobiyol jawetz bacteri bakteri virolog viroloj parasit parazit mycolog fungal infectio enfeksiyon immunolog immünoloj antimicrob"],
    ["Patoloji", 3, "patholog patoloj robbins neoplas cytolog sitoloj necrosis"],
    ["Farmakoloji", 4, "pharmac farmako katzung goodman gilman drug ilaç toxicol toksikol"],
    ["Kardiyoloji", 4, "cardiol kardiyol braunwald heart kalp cardiovasc kardiyovask ecg ekg electrocardio elektrokardi coronary koroner arrhythm aritmi echocardio hurst"],
    ["Hematoloji", 4, "hematol haematol wintrobe blood kan-hast anemia anaemia anemi leukemi lösemi lymphom lenfoma coagul hoffbrand thrombo"],
    ["Endokrinoloji", 4, "endocrin endokrin diabet diyabet thyroid tiroid pituitar hipofiz hormon adrenal greenspan"],
    ["Nöroloji", 4, "neurol nöroloj neuroanat nöroanat neurosci adams-and-victor epilep stroke inme headache brain beyin merritt"],
    ["Göğüs", 4, "pulmon respirat göğüs-hast solunum lung akciğer pneumon pnömoni asthma astım copd koah chest thorac fishman"],
    ["Gastroenteroloji", 4, "gastroent hepatol sleisenger liver karaciğer bowel bağırsak digestive sindirim esophag"],
    ["Nefroloji", 4, "nephrol nefroloj kidney böbrek renal brenner dialysis diyaliz electrolyt elektrolit acid-base asit-baz"],
    ["Cerrahi", 4, "surg cerrah schwartz sabiston operative ameliyat trauma travma orthop ortoped bailey"],
    ["Pediatri", 5, "pediatr paediatr nelson child çocuk neonat yenidoğan infant"],
    ["Kadın Doğum", 5, "obstet gynecol gynaecol kadın-hast kadın-doğum jinekol williams pregnan gebelik novak"],
    ["Psikiyatri", 5, "psychiatr psikiyatr kaplan sadock dsm psychopath psikopat mental ruh-sağ"],
    ["Dahiliye", 4, "internal-medicine iç-hastalıkları dahiliye harrison cecil clinical-medicine medicine davidson kumar oxford-handbook"],
  ].map(([name, weight, words]) => [name, weight, words.split(" ").map((w) => w.replace(/-/g, " "))]);

  // parts: [[text, factor], ...]
  function branchOf(parts) {
    const score = new Map();
    for (const [text, factor] of parts) {
      const t = " " + String(text || "").toLocaleLowerCase("en").replace(/i̇/g, "i").replace(/[^\p{L}\p{N}']+/gu, " ") + " ";
      for (const [name, weight, words] of BRANCHES) {
        const hits = words.filter((w) => t.includes(" " + w)).length;
        if (hits) score.set(name, (score.get(name) || 0) + factor * weight * Math.min(3, hits));
      }
    }
    const ranked = [...score].sort((p, q) => q[1] - p[1]);
    if (!ranked.length || ranked[0][1] < 6) return "Diğer";
    // Chapters from many fields and no clear winner: a general medicine text.
    if (ranked.length > 4 && ranked[0][1] < 1.35 * ranked[1][1]) return "Dahiliye";
    return ranked[0][0];
  }

  function newBook(id, kind, file, fields) {
    return {
      id, kind, title: "", author: "", year: 0, edition: "", publisher: "", isbn: "", lang: "", branch: "Diğer", pages: 0,
      size: file.size, fileName: line(file.name, 200), outline: [], added: Date.now(), opened: 0, fav: false, collections: [], tags: [],
      progress: { page: 1, maxPage: 0, at: 0, read: [], minutes: 0 }, status: "new", labels: null, ...fields,
    };
  }

  /* ---------- PDF import ---------- */

  async function outlineOf(doc, signal) {
    const tree = await doc.getOutline().catch(() => null);
    const flat = [];
    const walk = (items, depth) => { for (const i of list(items)) { if (flat.length > 6000) return; flat.push({ title: line(i.title, 160), dest: i.dest, depth }); if (depth < 5) walk(i.items, depth + 1); } };
    walk(tree, 0);
    let kept = flat.filter((e) => e.title);
    for (let deepest = 4; kept.length > 700 && deepest > 0; deepest--) kept = kept.filter((e) => e.depth < deepest);
    kept = kept.slice(0, 1500);
    const pageOfDest = async (dest) => {
      try {
        const d = typeof dest === "string" ? await doc.getDestination(dest) : dest, ref = d?.[0];
        if (Number.isInteger(ref)) return ref + 1;
        return ref && typeof ref === "object" ? await doc.getPageIndex(ref) + 1 : 0;
      } catch { return 0; }
    };
    const out = [];
    for (let i = 0; i < kept.length; i += 50) {
      checkAbort(signal);
      const part = kept.slice(i, i + 50), pages = await Promise.all(part.map((e) => pageOfDest(e.dest)));
      part.forEach((e, k) => { if (pages[k] >= 1 && pages[k] <= doc.numPages) out.push({ title: e.title, page: pages[k], depth: e.depth }); });
    }
    const top = Math.min(...out.map((e) => e.depth));
    // One entry that only repeats the title and holds everything else is not a level.
    const roots = out.filter((e) => e.depth === top);
    const lone = roots.length === 1 && out.length > 3 && out[0] === roots[0] ? 1 : 0;
    return out.slice(lone).map((e) => ({ ...e, depth: Math.max(0, e.depth - top - lone) }));
  }

  /* No outline: the printed contents page, matched to real pages. Reads only the front of the book. */
  async function outlineFromContents(reader, front) {
    const entries = [], start = front.findIndex((p) => p && /^\s*(table of contents|contents|brief contents|içindekiler)\s*$/im.test(p.text));
    if (start < 0) return [];
    for (let i = start; i < front.length && i < start + 14; i++) {
      const lines = toLines(front[i].words), x0 = Math.min(...lines.map((l) => l.x)), before = entries.length;
      for (const l of lines) {
        const m = /^(.{3,140}?)[\s.…·]*\s(\d{1,4}|[ivxl]{1,6})$/.exec(l.text);
        if (!m || !/\p{L}{2}/u.test(m[1]) || PAGE_NUMBER.test(m[1])) continue;
        entries.push({ title: line(m[1].replace(/[\s.…·]+$/, ""), 160), label: m[2], x: l.x - x0, size: l.h, bold: l.bold > 0.8 });
      }
      if (i > start && entries.length - before < 3) break;
    }
    if (entries.length < 3) return [];
    const book = { pages: reader.pages, labels: reader.labels };
    let shift = 0;
    if (!reader.labels) { // printed numbers start after the front matter: find the first chapters to learn by how much
      const votes = new Map(), fold = (s) => s.toLowerCase().replace(/[^\p{L}]+/gu, "");
      for (const e of entries.filter((v) => /^\d+$/.test(v.label) && fold(v.title).length > 6).slice(0, 4)) {
        for (let s = 0; s <= 40 && +e.label + s <= reader.pages; s++) {
          const P = front[+e.label + s - 1] || await reader.lightPage(+e.label + s).catch(() => null);
          if (P && +e.label + s > start + 1 && fold(P.words.map((w) => w.str).join("")).slice(0, 900).includes(fold(e.title.replace(/^(chapter|bölüm)?\s*\d+[.:]?\s*/i, "")))) { votes.set(s, (votes.get(s) || 0) + 1); break; }
        }
      }
      if (!votes.size) return [];
      shift = mode(votes);
    }
    const indents = [...new Set(entries.map((e) => Math.round(e.x / 6)))].sort((p, q) => p - q).slice(0, 4), out = [];
    for (const e of entries) {
      const page = reader.labels ? pageOf(book, e.label) : /^\d+$/.test(e.label) ? +e.label + shift : 0;
      if (page >= 1 && page <= reader.pages) out.push({ title: e.title, page, depth: Math.max(0, indents.indexOf(Math.round(e.x / 6))) });
    }
    return out.every((e, i) => !i || e.page >= out[i - 1].page - 1) ? out : out.filter((e, i) => !i || e.page >= out[i - 1].page);
  }

  const CHAPTER = /^(chapter|part|section|unit|bölüm|kısım|ünite)\s+(\d+|[ivxl]+)\b|^\d+\s*[.:]?\s*(bölüm|kısım|ünite)\b/iu;
  /* Large headings at the top of pages. Called for short books at import, and for long ones only when a reader asks. */
  async function outlineFromHeadings(reader, { from = 1, to = reader.pages, budget = Infinity, signal, onProgress } = {}) {
    const usual = await reader.bodySize(), found = [], until = performance.now() + budget;
    for (let n = from; n <= to; n++) {
      checkAbort(signal);
      if (performance.now() > until) break;
      const P = await reader.lightPage(n).catch(() => null);
      onProgress?.(n / to);
      if (!P) continue;
      const lines = toLines(P.words.filter((w) => w.y < P.H * 0.6)).filter((l) => l.h > 1.45 * usual || CHAPTER.test(l.text)).slice(0, 6);
      if (!lines.length) continue;
      const big = Math.max(...lines.map((l) => l.h)), title = lines.filter((l) => l.h > 0.85 * big).map((l) => l.text).join(" ");
      if (big > 1.45 * usual && wordCount(title) <= 18 && /\p{L}{3}/u.test(title) && !PAGE_NUMBER.test(title)) found.push({ title: line(title, 160), page: n, size: big });
      else if (lines.some((l) => CHAPTER.test(l.text) && l.h > 1.08 * usual)) found.push({ title: line(lines.map((l) => l.text).join(" "), 160), page: n, size: big });
    }
    const chapter = median(found.map((f) => f.size)) * 0.9;
    return found.filter((f) => f.size >= chapter || CHAPTER.test(f.title)).map(({ title, page }) => ({ title, page, depth: 0 }));
  }

  async function readPdf(source, file, id, { password, signal, step }) {
    const pdf = new PdfFile(source, password);
    try {
      step("open", 0.08);
      const base = await pdf.use(async (doc) => {
        const [meta, labels] = await Promise.all([doc.getMetadata().catch(() => null), doc.getPageLabels().catch(() => null)]);
        return { pages: doc.numPages, meta, labels: packLabels(labels) };
      }, signal);
      if (!base.pages) throw fail("corrupt");
      const reader = new PdfReader(pdf, base);

      step("cover", 0.2);
      const cover = await coverOfPdf(pdf, signal).catch((e) => { if (e.code === "cancelled") throw e; return null; });

      step("meta", 0.35);
      const front = [];
      for (let n = 1; n <= Math.min(14, base.pages); n++) {
        const P = await reader.lightPage(n).catch((e) => { if (e.code !== "failed") throw e; return null; });
        checkAbort(signal);
        if (P) P.text = toLines(P.words).map((l) => l.text).join("\n");
        front.push(P || { words: [], text: "" });
      }
      const sample = [];
      for (const share of [0.25, 0.5, 0.75]) sample.push(toLines((await reader.lightPage(Math.max(1, Math.round(base.pages * share))).catch(() => ({ words: [] }))).words).map((l) => l.text).join(" "));

      step("outline", 0.55);
      let outline = await pdf.use((doc) => outlineOf(doc, signal), signal).catch((e) => { if (e.code === "cancelled") throw e; return []; });
      if (outline.length < 2) outline = await outlineFromContents(reader, front).catch(() => []);
      if (outline.length < 2) {
        const short = base.pages <= 150;
        outline = short ? await outlineFromHeadings(reader, { signal, budget: 4000 }) : [];
      }

      const info = base.meta?.info || {}, xmp = (k) => { const v = base.meta?.metadata?.get?.(k); return Array.isArray(v) ? v.join(", ") : v; };
      const producers = [info.Producer, info.Creator];
      const printed = titlePage(front.slice(0, 6));
      const rights = front.filter((p) => /isbn|©|copyright|all rights reserved|hakları? saklıdır|library of congress/i.test(p.text)).map((p) => p.text).join("\n");
      const head = front.slice(0, 5).map((p) => p.text).join("\n");
      const title = goodTitle(info.Title, producers) || goodTitle(xmp("dc:title"), producers) || printed.title || titleFromFile(file.name);
      const body = sample.join(" ");
      const dated = +(/\d{4}/.exec(String(info.CreationDate || ""))?.[0] || 0);
      const book = newBook(id, "pdf", file, {
        title, author: goodAuthor(info.Author) || goodAuthor(xmp("dc:creator")) || printed.author,
        year: yearIn(rights) || yearIn(head) || (dated > 1950 && !/scan/i.test(producers.join(" ")) && textProblem(body) === "" && rights ? dated : 0),
        edition: editionIn(head + "\n" + rights.slice(0, 6000)), publisher: publisherIn(rights) || publisherIn(head.slice(0, 1500)) || line(xmp("dc:publisher"), 60),
        isbn: isbnIn(rights) || isbnIn(head) || isbnIn(line(xmp("prism:isbn") || xmp("pdfx:isbn"))),
        lang: languageOf(body) || languageOf(front.map((p) => p.text).join(" ")) || String(info.Language || "").slice(0, 2).toLowerCase(),
        branch: branchOf([[title, 6], [printed.title, 3], [line(info.Subject), 2.5], [line(info.Keywords), 1], [file.name, 1.5], ...outline.filter((e) => e.depth === 0).slice(0, 80).map((e) => [e.title, 1])]),
        pages: base.pages, outline, labels: base.labels,
      });
      return { book, cover };
    } finally { pdf.close(); }
  }

  // The largest text of the first page that has any, and the names below it.
  function titlePage(front) {
    for (const P of front) {
      const lines = toLines(P.words).filter((l) => /\p{L}/u.test(l.text));
      if (!lines.length || (lines.length > 45 && P !== front[0])) continue;
      const big = Math.max(...lines.filter((l) => (l.text.match(/\p{L}/gu) || []).length > 3).map((l) => l.h));
      if (!(big > 1.25 * median(lines.map((l) => l.h))) && lines.length > 12) continue;
      const at = lines.findIndex((l) => l.h > 0.9 * big && /\p{L}{3}/u.test(l.text)), titleLines = [];
      for (let i = at; i >= 0 && i < lines.length && lines[i].h > 0.86 * big && titleLines.length < 5; i++) titleLines.push(lines[i].text);
      const title = goodTitle(titleLines.join(" "));
      if (!title) continue;
      const names = lines.slice(at + titleLines.length, at + titleLines.length + 14).concat(lines.slice(0, at)).map((l) => l.text).filter((t) => wordCount(t) < 16 && /^\p{Lu}/u.test(t) &&
        (/\b(M\.?D|Ph\.?D|MBBS|FRCP|FACP|MSc|Prof|Dr|Doç|Uzm)\b/.test(t) || /^([Ee]dited |[Ww]ritten )?[Bb]y\s+\p{Lu}/u.test(t) || /\b([Ee]ditör|[Yy]azar|[Ee]ditors?)\b/.test(t)));
      const author = line(names.slice(0, 3).join(", ").replace(/^(edited |written )?by\s+/i, ""), 160);
      return { title, author: wordCount(author) > 1 ? author : "" };
    }
    return { title: "", author: "" };
  }

  /* ---------- drawing ---------- */

  const offscreen = queue();                                        // one hidden canvas at a time keeps memory low
  const toBlob = (canvas, type, quality) => new Promise((r) => canvas.toBlob(r, type, quality));
  async function canvasToJpeg(canvas, quality = 0.86) {
    const blob = await toBlob(canvas, "image/jpeg", quality);
    canvas.width = canvas.height = 0;                               // iOS frees canvas memory only this way
    if (!blob) throw fail("memory");
    return blob;
  }
  // Draws a page, or the part of it given by crop {x, y, x2, y2} in points, scaled by pick(points wide, points high).
  function snapshot(pdf, n, pick, { crop, signal, quality } = {}) {
    return offscreen(() => pdf.use(async (doc, lib) => {
      const page = await doc.getPage(n), base = page.getViewport({ scale: 1 }), c = crop || { x: 0, y: 0, x2: base.width, y2: base.height };
      let scale = pick(wide(c), tall(c));
      scale = Math.min(scale, Math.sqrt(MAX_CANVAS / (wide(c) * tall(c))));
      const viewport = page.getViewport({ scale, offsetX: -c.x * scale, offsetY: -c.y * scale }), canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(wide(c) * scale)); canvas.height = Math.max(1, Math.round(tall(c) * scale));
      const task = page.render({ canvas, viewport, background: "#ffffff", annotationMode: lib.AnnotationMode.ENABLE }), stop = () => task.cancel();
      signal?.addEventListener("abort", stop, { once: true });
      try { await task.promise; } catch (e) { canvas.width = canvas.height = 0; throw signal?.aborted ? fail("cancelled") : e; }
      finally { signal?.removeEventListener("abort", stop); page.cleanup(); }
      return canvasToJpeg(canvas, quality);
    }, signal));
  }
  const coverOfPdf = (pdf, signal) => snapshot(pdf, 1, (w, h) => Math.min(480 / w, 800 / h), { signal, quality: 0.85 });

  /* ---------- open books ---------- */

  const drawing = new WeakMap(), layers = new WeakMap();            // canvas / container -> current job

  class Handle {
    constructor(book, id) { this.id = id; this.kind = book.kind; this.pages = book.pages; this.book = book; this.cache = new Map(); this.closed = false; }
    check(n) {
      if (this.closed) throw fail("closed");
      if (!Number.isInteger(n) || n < 1 || n > this.pages) throw new BooksError("page", `Sayfa numarası 1 ile ${this.pages} arasında olmalı.`);
    }
    label(n) { return labelAt(this.book.labels, n); }

    // Memory first, then IndexedDB, then the book itself.
    async page(n, { signal } = {}) {
      this.check(n); checkAbort(signal);
      if (!this.cache.has(n)) {
        const made = (async () => {
          const stored = await dbGet("pages", [this.id, n]);
          if (stored?.engine === ENGINE) return stored.content;
          const content = await this.make(n);
          dbPut("pages", [this.id, n], { engine: ENGINE, content }).catch(() => {});   // a full disk only costs speed
          return content;
        })();
        made.catch(() => this.cache.delete(n));
        this.cache.set(n, made);
        if (this.cache.size > 40) this.cache.delete(this.cache.keys().next().value);
      }
      return abortable(this.cache.get(n), signal).catch((e) => { throw asError(e); });
    }
    async block(n, blockId, type) {
      const found = (await this.page(n)).blocks.find((b) => b.id === blockId && b.type === type);
      if (!found) throw fail("not_found");
      return found;
    }

    async outline() { return this.book.outline || []; }

    /* Goes through the book page by page. hits: {n, snippet, at:[start, end] inside snippet, blockId}; blockId is filled for
       pages already read and for the first 40 pages with a hit, otherwise null. onHit(hit) as found, onProgress(ratio). */
    async search(query, { onHit, onProgress, signal, limit = 300, perPage = 4 } = {}) {
      const want = fold(line(query, 200)).text.trim(), hits = [];
      if (want.length < 2) return hits;
      let resolved = 0;
      for (let n = 1; n <= this.pages && hits.length < limit; n++) {
        checkAbort(signal);
        if (this.closed) throw fail("closed");
        const text = await this.pageText(n, signal);
        const here = findAll(text, want, perPage);
        if (here.length) {
          const known = this.cache.has(n) || resolved < 40;
          if (known) resolved++;
          const blocks = known ? (await this.page(n, { signal }).catch(() => null))?.blocks || [] : [];
          const inBlocks = [];
          for (const b of blocks) for (const h of findAll(b.rows ? b.rows.map((r) => r.join(" ")).join(" ") : b.text, want, perPage)) if (inBlocks.length < perPage) inBlocks.push({ n, ...h, blockId: b.id });
          for (const h of inBlocks.length ? inBlocks : here.map((v) => ({ n, ...v, blockId: null }))) {
            if (hits.length >= limit) break;
            hits.push(h);
            try { onHit?.(h); } catch { /* a UI error must not stop the search */ }
          }
        }
        if (n % 10 === 0) { try { onProgress?.(n / this.pages); } catch { /* same */ } await tick(); }
      }
      return hits;
    }
    async close() { this.closed = true; this.cache.clear(); }
  }

  /* Letters for searching: no case, accents or Turkish dot differences, ligatures and raised digits as plain ones.
     map[i] is the place in the original text of folded letter i. */
  function fold(s) {
    let text = "", space = true;
    const map = [];
    for (let i = 0; i < s.length; i++) {
      let c = s[i];
      if (c === "\u00AD") continue;
      if ((c === "-" || c === "\u2010") && s[i + 1] === "\n") {         // a word broken at a line end
        let k = i + 1; while (/\s/.test(s[k] || "")) k++;
        if (/\p{Ll}/u.test(s[k] || "")) { i = k - 1; continue; }
      }
      if (/\s/.test(c)) { if (!space) { text += " "; map.push(i); space = true; } continue; }
      space = false;
      if (c > "~") c = c.normalize("NFKD").replace(/\p{M}/gu, "").replace(/ı/g, "i").replace(/[\u2010-\u2015\u2212]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
      for (const d of c.toLowerCase()) { text += d; map.push(i); }
    }
    return { text, map };
  }
  function findAll(s, want, max) {
    const f = fold(s), out = [];
    for (let i = f.text.indexOf(want); i >= 0 && out.length < max; i = f.text.indexOf(want, i + want.length)) {
      const a = f.map[i], b = f.map[i + want.length - 1] + 1;
      let from = Math.max(0, a - 60), to = Math.min(s.length, b + 70);
      while (from > 0 && from > a - 75 && /[\p{L}\p{N}]/u.test(s[from - 1])) from--;
      while (to < s.length && to < b + 85 && /[\p{L}\p{N}]/u.test(s[to])) to++;
      const tidy = (t) => t.replace(/-\n(?=\p{Ll})/gu, "").replace(/\s+/g, " ");
      const before = (from ? "…" : "") + tidy(s.slice(from, a)).replace(/^ /, ""), hit = tidy(s.slice(a, b)), after = tidy(s.slice(b, to)) + (to < s.length ? "…" : "");
      out.push({ snippet: before + hit + after, at: [before.length, before.length + hit.length] });
    }
    return out;
  }

  class PdfHandle extends Handle {
    constructor(book, id, pdf, first) { super(book, id); this.pdf = pdf; this.first = first; this.reader = new PdfReader(pdf, book); this.sizes = new Map(); this.texts = new Map(); }
    make(n) { return this.reader.page(n); }

    async size(n) {
      this.check(n);
      if (!this.sizes.has(n)) this.sizes.set(n, await this.pdf.use(async (doc) => { const v = (await doc.getPage(n)).getViewport({ scale: 1 }); return { w: v.width, h: v.height }; }));
      return this.sizes.get(n);
    }

    /* Draws page n into canvas at cssWidth CSS pixels. Resolves true when drawn, false when a newer render of the same
       canvas took over. Sets the canvas size and its CSS width and height. */
    async render(n, canvas, { cssWidth, dpr, signal } = {}) {
      this.check(n);
      const before = drawing.get(canvas);
      if (before) { before.stale = true; before.task?.cancel(); }
      let finish;
      const job = { stale: false, task: null, done: new Promise((r) => { finish = r; }) };
      drawing.set(canvas, job);
      const stop = () => { job.stopped = true; job.task?.cancel(); };
      signal?.addEventListener("abort", stop, { once: true });
      try {
        await before?.done;
        checkAbort(signal);
        if (job.stale) return false;
        return await this.pdf.use(async (doc, lib) => {
          const page = await doc.getPage(n), base = page.getViewport({ scale: 1 });
          if (job.stale) return false;
          checkAbort(signal);
          const css = Math.max(40, cssWidth || base.width) / base.width, sharp = clamp(dpr || window.devicePixelRatio || 1, 1, 4);
          const scale = Math.min(css * sharp, Math.sqrt(MAX_CANVAS / (base.width * base.height)), 16000 / Math.max(base.width, base.height));
          const viewport = page.getViewport({ scale }), w = Math.max(1, Math.floor(viewport.width)), h = Math.max(1, Math.floor(viewport.height));
          // The same page again (zoom, rotation): draw aside and swap, so the reader never sees a blank page.
          const aside = canvas.medlexPage === this.id + ":" + n && canvas.width > 1, target = aside ? document.createElement("canvas") : canvas;
          target.width = w; target.height = h;
          const place = () => { canvas.style.width = Math.round(base.width * css) + "px"; canvas.style.height = Math.round(base.height * css) + "px"; };
          if (!aside) { canvas.medlexPage = ""; place(); }
          job.task = page.render({ canvas: target, viewport, background: "#ffffff", annotationMode: lib.AnnotationMode.ENABLE });
          try { await job.task.promise; } catch (e) {
            if (aside) target.width = target.height = 0;
            if (job.stale) return false;
            throw job.stopped ? fail("cancelled") : e;
          } finally { page.cleanup(); }
          if (aside) {
            canvas.width = w; canvas.height = h; place();
            const g = canvas.getContext("2d", { alpha: false });
            if (!g) throw fail("memory");
            g.drawImage(target, 0, 0);
            target.width = target.height = 0;
          }
          canvas.medlexPage = this.id + ":" + n;
          return true;
        }, signal);
      } catch (e) {
        if (job.stale) return false;
        throw asError(e);
      } finally {
        signal?.removeEventListener("abort", stop);
        if (drawing.get(canvas) === job) drawing.delete(canvas);
        finish();
      }
    }

    /* Fills container with selectable, invisible text that lies exactly over the canvas. Needs vendor/textlayer.css and a
       positioned parent. Resolves false when a newer call for the same container took over. */
    async textLayer(n, container, { cssWidth, signal } = {}) {
      this.check(n);
      layers.get(container)?.cancel();
      const job = { stale: false, layer: null, cancel() { this.stale = true; try { this.layer?.cancel(); } catch { /* finished */ } } };
      layers.set(container, job);
      try {
        return await this.pdf.use(async (doc, lib) => {
          const page = await doc.getPage(n), base = page.getViewport({ scale: 1 }), scale = Math.max(40, cssWidth || base.width) / base.width;
          const content = await page.getTextContent();
          if (job.stale) return false;
          container.replaceChildren();
          container.classList.add("textLayer");
          container.style.setProperty("--total-scale-factor", String(scale));
          job.layer = new lib.TextLayer({ textContentSource: content, container, viewport: page.getViewport({ scale }) });
          await job.layer.render();
          const end = document.createElement("div");                // catches the pointer between lines, so selections do not jump
          end.className = "endOfContent";
          container.append(end);
          steadySelection(container);
          return !job.stale;
        }, signal);
      } catch (e) { if (job.stale) return false; throw asError(e); }
    }

    async image(n, maxSide = 1600, { signal } = {}) {
      this.check(n);
      return snapshot(this.pdf, n, (w, h) => maxSide / Math.max(w, h), { signal }).catch((e) => { throw asError(e); });
    }
    async figure(n, blockId, { maxSide = 1600, signal } = {}) {
      const [x, y, w, h] = (await this.block(n, blockId, "figure")).box, { w: W, h: H } = await this.size(n);
      const crop = { x: Math.max(0, x * W - 3), y: Math.max(0, y * H - 3), x2: Math.min(W, (x + w) * W + 3), y2: Math.min(H, (y + h) * H + 3) };
      return snapshot(this.pdf, n, (cw, ch) => clamp(maxSide / Math.max(cw, ch), 1, 5), { crop, signal, quality: 0.92 }).catch((e) => { throw asError(e); });
    }

    // Raw page texts are kept in groups of 40, so a second search of a long book is quick.
    async pageText(n, signal) {
      const group = Math.floor((n - 1) / 40), key = [this.id, "t", group];
      if (!this.texts.has(group)) {
        const kept = await dbGet("pages", key);
        this.texts.set(group, kept?.engine === ENGINE ? kept.texts : []);
        if (this.texts.size > 8) this.texts.delete(this.texts.keys().next().value);
      }
      const texts = this.texts.get(group), i = (n - 1) % 40;
      if (typeof texts[i] !== "string") {
        texts[i] = await this.reader.plain(n, signal).catch((e) => { if (e.code === "cancelled" || e.code === "closed" || e.code === "file_read") throw e; return ""; });
        if (i === 39 || n === this.pages) dbPut("pages", key, { engine: ENGINE, texts }).catch(() => {});
      }
      return texts[i];
    }

    // For books without an outline: looks for chapter headings page by page. Takes a while on long books.
    async outline({ signal, onProgress } = {}) {
      if (this.book.outline?.length) return this.book.outline;
      return this.found ??= await outlineFromHeadings(this.reader, { signal, onProgress });
    }
    async close() { await super.close(); await this.pdf.close(); }
  }

  // While a selection is being dragged, .endOfContent covers the gaps between lines.
  function steadySelection(container) {
    if (container.medlexSteady) return;
    container.medlexSteady = true;
    const stop = () => { container.classList.remove("selecting"); document.removeEventListener("pointerup", stop); document.removeEventListener("pointercancel", stop); };
    container.addEventListener("pointerdown", () => { container.classList.add("selecting"); document.addEventListener("pointerup", stop); document.addEventListener("pointercancel", stop); });
  }

  /* ---------- EPUB and plain text: blocks without places, cut into pages of about 2500 characters ---------- */

  const PAGE_CHARS = 2500, MAX_TEXT = 40e6;

  // Very long paragraphs (texts without line breaks) are cut at sentence ends.
  function cutLong(text, max) {
    const out = [];
    while (text.length > max * 1.5) {
      const window = text.slice(0, max), at = Math.max(...[". ", "? ", "! ", "… ", "; "].map((m) => window.lastIndexOf(m))), end = at > max * 0.4 ? at + 1 : window.lastIndexOf(" ") > 0 ? window.lastIndexOf(" ") : max;
      out.push(text.slice(0, end).trim()); text = text.slice(end).trim();
    }
    if (text) out.push(text);
    return out;
  }

  /* blocks: [{type, level?, text, rows?, src?, anchors?, start?}] -> pages of PageContent; places maps anchors to pages.
     start=true asks for a new page (a new chapter file). */
  function paginate(blocks) {
    const pages = [], places = new Map();
    let page = [], size = 0;
    const flush = () => { if (page.length) pages.push(page); page = []; size = 0; };
    const cost = (b) => (b.type === "figure" ? 500 : b.type === "h" ? b.text.length + 60 : b.text.length + 20);
    const whole = blocks.flatMap((b) => ((b.type === "p" || b.type === "li") && b.text.length > PAGE_CHARS * 1.5 ? cutLong(b.text, PAGE_CHARS * 0.8).map((text, i) => ({ ...b, text, ...(i ? { anchors: null, start: false } : {}) })) : [b]));
    whole.forEach((b, i) => {
      const c = cost(b);
      if ((b.start && size > 0) || (size > 0 && size + c > PAGE_CHARS * 1.12) || (b.type === "h" && b.level <= 1 && size > PAGE_CHARS * 0.5)) flush();
      // A heading does not stay alone at the end of a page.
      if (size > PAGE_CHARS * 0.75 && b.type === "h" && whole[i + 1] && size + c + Math.min(cost(whole[i + 1]), 400) > PAGE_CHARS) flush();
      for (const a of b.anchors || []) if (!places.has(a)) places.set(a, pages.length + 1);
      page.push(b); size += c;
    });
    flush();
    return {
      places,
      pages: pages.map((list2, i) => {
        const n = i + 1, sources = {};
        const out = list2.map((b, k) => {
          const id = `p${n}b${k + 1}`;
          if (b.src) sources[id] = b.src;
          return { id, type: b.type, ...(b.level ? { level: b.level } : {}), text: b.text, ...(b.rows ? { rows: b.rows } : {}), ...(b.ordered ? { ordered: true } : {}), box: null };
        });
        return { content: { n, w: 600, h: 800, blocks: out, scanned: false, chars: sum(out, (b) => b.text.length) }, sources };
      }),
    };
  }

  // Keeps finished pages for page(n); in memory too when this browser refuses storage.
  async function keepPages(id, pages) {
    session.pages.set(id, pages);
    try {
      await idb("pages", "readwrite", (s) => { pages.forEach((p, i) => s.put({ engine: ENGINE, content: p.content, sources: p.sources }, [id, i + 1])); return null; });
      session.pages.delete(id);
    } catch { /* the pages stay in memory for this visit */ }
  }

  class ReflowHandle extends Handle {
    constructor(book, id, source) { super(book, id); this.source = source; this.first = { w: 600, h: 800 }; }
    async entry(n) {
      this.check(n);
      const kept = session.pages.get(this.id)?.[n - 1] || await dbGet("pages", [this.id, n]);
      if (kept?.content && (kept.engine === undefined || kept.engine === ENGINE)) return kept;
      this.remade ??= this.remake().catch((e) => { this.remade = null; throw e; });       // cache evicted or engine renewed
      const pages = await this.remade;
      if (!pages[n - 1]) throw fail("not_found");
      return pages[n - 1];
    }
    async make(n) { return (await this.entry(n)).content; }
    async page(n, opts) { return super.page(n, opts); }
    async size(n) { this.check(n); return this.first; }
    async render() { throw fail("no_image"); }
    async textLayer() { throw fail("no_image"); }
    async image() { throw fail("no_image"); }
    async figure() { throw fail("not_found"); }
    async pageText(n) { return (await this.page(n)).blocks.map((b) => (b.rows ? b.rows.map((r) => r.join(" ")).join("\n") : b.text)).join("\n"); }
  }

  /* ---------- EPUB ---------- */

  let zipPromise = null;
  function zipLib() {
    if (window.JSZip) return Promise.resolve(window.JSZip);
    return zipPromise ??= new Promise((resolve, reject) => {
      const tag = document.createElement("script");
      tag.src = VENDOR + "jszip.js";
      tag.onload = () => (window.JSZip ? resolve(window.JSZip) : reject(fail("engine")));
      tag.onerror = () => { zipPromise = null; tag.remove(); reject(fail("engine")); };
      document.head.append(tag);
    });
  }

  /* Reads entries of the archive with limits: names must stay inside, no entry over 60 MB, no more than 600 MB in all,
     and unpacking stops as soon as an entry grows beyond what is allowed, whatever its header claims. */
  class Archive {
    static async open(source) {
      if (source.size > MAX_EPUB) throw fail("too_large");
      const Zip = await zipLib(), data = await source.read(0, source.size);
      const zip = await Zip.loadAsync(data).catch((e) => { throw fail("corrupt", e); });
      const names = Object.keys(zip.files);
      if (names.length > 30000) throw fail("corrupt");
      const a = new Archive();
      a.files = new Map(); a.lower = new Map(); a.total = 0;
      for (const name of names) {
        const f = zip.files[name];
        if (f.dir || (f.unsafeOriginalName && f.unsafeOriginalName !== name && /(^|[\\/])\.\.([\\/]|$)/.test(f.unsafeOriginalName))) continue;
        const clean2 = resolvePath("", name);
        if (clean2) { a.files.set(clean2, f); a.lower.set(clean2.toLowerCase(), clean2); }
      }
      return a;
    }
    find(path) { return this.files.get(path) || this.files.get(this.lower.get(String(path).toLowerCase())); }
    read(path, max = 60e6) {
      const file = this.find(path);
      if (!file) return Promise.resolve(null);
      return new Promise((resolve, reject) => {
        const parts = [];
        let size = 0, over = false;
        const stream = file.internalStream("uint8array");
        stream.on("data", (chunk) => {
          if (over) return;
          size += chunk.length; this.total += chunk.length;
          if (size > max || this.total > 600e6) { over = true; stream.pause(); reject(fail("too_large")); return; }
          parts.push(chunk);
        }).on("error", (e) => reject(fail("corrupt", e))).on("end", () => {
          if (over) return;
          const out = new Uint8Array(size);
          let at = 0;
          for (const p of parts) { out.set(p, at); at += p.length; }
          resolve(out);
        }).resume();
      });
    }
    async text(path, max = 20e6) { const bytes = await this.read(path, max); return bytes ? decode(bytes) : null; }
  }

  // Joins a relative path to a base folder; null when it leaves the archive or is not a path at all.
  function resolvePath(base, path) {
    let p = String(path || "").split("#")[0].split("?")[0].replace(/\\/g, "/");
    try { p = decodeURIComponent(p); } catch { /* a literal % */ }
    if (/^[a-z][a-z0-9+.-]*:/i.test(p) || p.startsWith("//")) return null;
    const out = [];
    for (const part of (p.startsWith("/") ? p : base + "/" + p).split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") { if (!out.length) return null; out.pop(); } else out.push(part);
    }
    return out.join("/") || null;
  }
  const folder = (path) => path.split("/").slice(0, -1).join("/");

  const ENTITIES = { nbsp: 160, mdash: 8212, ndash: 8211, hellip: 8230, lsquo: 8216, rsquo: 8217, ldquo: 8220, rdquo: 8221, bull: 8226, middot: 183, deg: 176, plusmn: 177, micro: 181, times: 215, divide: 247, le: 8804, ge: 8805, ne: 8800,
    asymp: 8776, rarr: 8594, larr: 8592, uarr: 8593, darr: 8595, harr: 8596, copy: 169, reg: 174, trade: 8482, sect: 167, para: 182, dagger: 8224, Dagger: 8225, frac12: 189, frac14: 188, frac34: 190, sup1: 185, sup2: 178, sup3: 179, shy: 173,
    ensp: 8194, emsp: 8195, thinsp: 8201, zwnj: 8204, zwj: 8205, alpha: 945, beta: 946, gamma: 947, delta: 948, epsilon: 949, zeta: 950, eta: 951, theta: 952, iota: 953, kappa: 954, lambda: 955, mu: 956, nu: 957, xi: 958, omicron: 959, pi: 960, rho: 961,
    sigma: 963, sigmaf: 962, tau: 964, upsilon: 965, phi: 966, chi: 967, psi: 968, omega: 969, Alpha: 913, Beta: 914, Gamma: 915, Delta: 916, Theta: 920, Lambda: 923, Pi: 928, Sigma: 931, Phi: 934, Psi: 936, Omega: 937, minus: 8722, infin: 8734, radic: 8730, sum: 8721,
    laquo: 171, raquo: 187, iexcl: 161, iquest: 191, cent: 162, pound: 163, yen: 165, euro: 8364, szlig: 223, aelig: 230, AElig: 198, oelig: 339, OElig: 338, oslash: 248, Oslash: 216, aring: 229, Aring: 197, ccedil: 231, Ccedil: 199, ntilde: 241, Ntilde: 209, ouml: 246, Ouml: 214, uuml: 252, Uuml: 220,
    auml: 228, Auml: 196, eacute: 233, Eacute: 201, egrave: 232, Egrave: 200, ecirc: 234, euml: 235, aacute: 225, Aacute: 193, agrave: 224, acirc: 226, atilde: 227, iacute: 237, igrave: 236, icirc: 238, iuml: 239, oacute: 243, ograve: 242, ocirc: 244, otilde: 245, uacute: 250, ugrave: 249, ucirc: 251 };
  /* Untrusted markup -> inert document. Nothing in it is run, loaded or put into the page. DOCTYPE and entity
     definitions are removed first, so entities can neither expand endlessly nor reach out. */
  function parseMarkup(source, kind = "application/xml") {
    const text = source.replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\]\s*)?>/i, "").replace(/<!ENTITY[\s\S]*?>/gi, "")
      .replace(/&([a-zA-Z][a-zA-Z0-9]{1,30});/g, (m, n) => (/^(amp|lt|gt|quot|apos)$/.test(n) ? m : ENTITIES[n] ? `&#${ENTITIES[n]};` : `&amp;${n};`));
    const parser = new DOMParser();
    let doc = parser.parseFromString(text, kind);
    if (doc.getElementsByTagName("parsererror").length) {
      if (kind === "application/xml" && !/<html[\s>]/i.test(text)) return null;
      doc = parser.parseFromString(text, "text/html");
    }
    return doc;
  }
  const local = (el) => (el.localName || el.nodeName || "").toLowerCase().replace(/^.*:/, "");
  const all = (root, name) => [...(root?.getElementsByTagName("*") || [])].filter((e) => local(e) === name);
  const attr = (el, name) => el?.getAttribute(name) ?? [...(el?.attributes || [])].find((a) => a.name.replace(/^.*:/, "") === name)?.value ?? "";

  const SKIP = new Set("script style head template noscript iframe object embed audio video canvas form input button select textarea link meta title source track annotation annotation-xml".split(" "));
  const BLOCKY = new Set("p div section article main header footer aside h1 h2 h3 h4 h5 h6 ul ol li dl dt dd table figure figcaption blockquote pre hr nav body address center details summary caption".split(" "));

  // Text of an element with raised and lowered digits as Unicode.
  function inlineText(node) {
    if (node.nodeType === 3 || node.nodeType === 4) return node.data.replace(/[\s\u00A0]+/g, " ");
    if (node.nodeType !== 1) return "";
    const name = local(node);
    if (SKIP.has(name) || attr(node, "hidden") === "hidden") return "";
    if (name === "br") return "\n";
    if (name === "img" || name === "image") return "";
    if (name === "math") return attr(node, "alttext") || mathText(node);
    let out = "";
    for (const c of node.childNodes) out += (c.nodeType === 1 && BLOCKY.has(local(c)) ? " " : "") + inlineText(c);
    if (name === "sup" || name === "sub") { const t = out.trim(); return t ? raise(t, name === "sup") : out; }
    return out;
  }
  function mathText(node) {
    const name = local(node), kids = [...node.children], t = (k) => (k ? mathText(k) : "");
    if (SKIP.has(name)) return "";
    if (!kids.length) return node.textContent.trim();
    if (name === "msup") return t(kids[0]) + raise(t(kids[1]), true);
    if (name === "msub") return t(kids[0]) + raise(t(kids[1]), false);
    if (name === "msubsup") return t(kids[0]) + raise(t(kids[1]), false) + raise(t(kids[2]), true);
    if (name === "mfrac") return `(${t(kids[0])})/(${t(kids[1])})`;
    if (name === "msqrt") return `√(${kids.map(t).join("")})`;
    return kids.map(t).join(name === "mrow" || name === "math" || name === "semantics" ? " " : "");
  }
  const tidy = (s) => clean(s).replace(/\u00AD/g, "").replace(/\s+/g, " ").trim();

  /* One chapter document -> blocks. */
  function blocksOf(doc, path) {
    const out = [], base = folder(path);
    let anchors = [path];
    const push = (b) => { if (b.type !== "figure" && !b.text) return; out.push({ ...b, anchors }); anchors = []; };
    const kind = (el) => (attr(el, "type") + " " + attr(el, "role") + " " + (el.getAttribute?.("class") || "")).toLowerCase();
    const picture = (el) => {
      const src = resolvePath(base, attr(el, "src") || attr(el, "href"));
      if (src) push({ type: "figure", text: tidy(attr(el, "alt")).slice(0, 400), src });
    };
    const pictures = (el) => { for (const i of [...all(el, "img"), ...all(el, "image")]) picture(i); };
    function table(el) {
      const caption = all(el, "caption")[0];
      if (caption) push({ type: "caption", text: tidy(inlineText(caption)) });
      const rows = [], held = [];                                   // held: cells reaching down from rows above
      for (const tr of all(el, "tr").filter((r) => { let p = r.parentNode; while (p && local(p) !== "table") p = p.parentNode; return p === el; })) {
        const row = [];
        let c = 0;
        const skip = () => { while (held[c] > 0) { held[c]--; row[c++] = ""; } };
        for (const td of [...tr.children].filter((x) => /^t[dh]$/.test(local(x)))) {
          skip();
          const span = clamp(parseInt(attr(td, "colspan"), 10) || 1, 1, 40), down = clamp(parseInt(attr(td, "rowspan"), 10) || 1, 1, 200);
          row[c] = tidy(inlineText(td));
          for (let k = 0; k < span; k++) { if (k) row[c + k] = ""; held[c + k] = down - 1; }
          c += span;
        }
        skip();
        if (row.some(Boolean)) rows.push(row);
      }
      const cols = Math.max(0, ...rows.map((r) => r.length));
      pictures(el);
      if (cols < 2 || rows.length < 1 || rows.some((r) => r.some((t) => t && t.length > 2500))) {  // a table used for page layout
        for (const r of rows) for (const t of r) push({ type: "p", text: t || "" });
        return;
      }
      const full = rows.map((r) => Array.from({ length: cols }, (_, i) => r[i] || "")), keep = [...Array(cols).keys()].filter((i) => full.some((r) => r[i]));
      const cells = full.map((r) => keep.map((i) => r[i]));
      push({ type: "table", rows: cells, text: cells.map((r) => r.join("\t")).join("\n") });
    }
    // The first paragraph of an item of a numbered list carries the number.
    const numbered = new Set();
    function listItem(el, text) {
      let li = el;
      while (li && local(li) !== "li") li = li.parentNode;
      const ol = li?.parentNode, plain = { type: "li", text: text.replace(BULLET, "") };
      if (!ol || local(ol) !== "ol" || numbered.has(li)) return plain;
      numbered.add(li);
      const n = (parseInt(attr(ol, "start"), 10) || 1) + [...ol.children].filter((x) => local(x) === "li").indexOf(li);
      return { type: "li", text: NUMBERED.test(text) ? text : `${n}. ${plain.text}`, ordered: true };
    }
    function walk(el, inherited) {
      const name = local(el);
      if (SKIP.has(name) || attr(el, "hidden") === "hidden") return;
      const id = el.getAttribute?.("id");
      if (id) anchors.push(path + "#" + id);
      const what = kind(el);
      if (/pagebreak|\btoc\b|landmarks|page-list/.test(what) && name !== "body" && name !== "html" && (name === "nav" || /pagebreak/.test(what))) return;
      const h = /^h([1-6])$/.exec(name);
      if (h) { for (const k of el.getElementsByTagName("*")) { const i = k.getAttribute("id"); if (i) anchors.push(path + "#" + i); } pictures(el); push({ type: "h", level: Math.min(4, +h[1]), text: tidy(inlineText(el)) }); return; }
      if (name === "table") return table(el);
      if (name === "img" || name === "image") return picture(el);
      if (name === "math") return push({ type: "formula", text: tidy(inlineText(el)) });
      if (name === "pre") { for (const part of el.textContent.split(/\n\s*\n/)) push({ type: "p", text: tidy(part) }); return; }
      if (name === "hr") return;
      const ctx = /\b(footnotes?|endnotes?|rearnotes?|doc-footnote|doc-endnotes?)\b/.test(what) ? "note" : name === "figcaption" || name === "caption" || /\b(caption|legend|figcap)/.test(what) ? "caption" : inherited;
      const complex = [...el.childNodes].some((c) => c.nodeType === 1 && (BLOCKY.has(local(c)) || holds(c)));
      if (!complex) {
        pictures(el);
        const raw = inlineText(el), text = tidy(raw);
        if (!text) return;
        let type = ctx || "p";
        if (name === "li" || ctx === "li") type = "li";
        else if (type === "p" && (/\b(equation|formula|math)\b/.test(what) || (el.children.length && formulaLike(text) && text.length < 160 && all(el, "math").length))) type = "formula";
        else if (type === "p" && CAPTION.test(text) && !/^\p{Ll}/u.test(text.replace(CAPTION, "").trim()) && text.length < 700) type = "caption";
        else if (type === "p" && text.length < 90 && el.children.length === 1 && /^(b|strong)$/.test(local(el.children[0])) && tidy(el.children[0].textContent) === text && !/[.,;:]$/.test(text)) { push({ type: "h", level: 3, text }); return; }
        // Verse, addresses and lists written with <br/>: keep the lines apart when there are several.
        if (type === "p" && (raw.match(/\n/g) || []).length > 2) { for (const l of raw.split("\n")) push({ type: "p", text: tidy(l) }); return; }
        push(type === "li" ? listItem(el, text) : { type, text });
        return;
      }
      // Mixed content: loose text between blocks becomes paragraphs of its own.
      let run = [];
      const flush = () => {
        const text = tidy(run.map(inlineText).join(""));
        run = [];
        if (text) push(name === "li" || ctx === "li" ? listItem(el, text) : { type: ctx || "p", text });
      };
      for (const c of el.childNodes) {
        if (c.nodeType === 1 && (BLOCKY.has(local(c)) || holds(c))) { flush(); walk(c, name === "li" && /^(p|div)$/.test(local(c)) && !ctx ? "li" : ctx); } else run.push(c);
      }
      flush();
    }
    // Inline wrappers (a, span) around blocks, and pictures, need a walk of their own.
    function holds(el) { return ["img", "image", "svg", "table"].includes(local(el)) || [...el.getElementsByTagName("*")].some((k) => BLOCKY.has(local(k)) || local(k) === "img" || local(k) === "image"); }
    const body = all(doc, "body")[0] || doc.documentElement;
    if (body) walk(body, "");
    if (out.length && anchors.length) out.at(-1).anchors = [...(out.at(-1).anchors || []), ...anchors];
    return out;
  }

  async function epubPackage(source) {
    const zip = await Archive.open(source);
    const encryption = await zip.text("META-INF/encryption.xml");
    if (encryption) { // obfuscated fonts are harmless; anything else encrypted is DRM
      const doc = parseMarkup(encryption);
      const locked = !doc || all(doc, "encrypteddata").some((d) => !/idpf\.org\/2008\/embedding|ns\.adobe\.com\/pdf\/enc#RC/.test(attr(all(d, "encryptionmethod")[0], "Algorithm")));
      if (locked) throw fail("drm");
    }
    if (zip.find("META-INF/rights.xml") || zip.find("META-INF/sinf.xml")) throw fail("drm");
    const container = await zip.text("META-INF/container.xml"), doc = container && parseMarkup(container);
    let opfPath = doc && resolvePath("", attr(all(doc, "rootfile").find((r) => /oebps-package/.test(attr(r, "media-type"))) || all(doc, "rootfile")[0], "full-path"));
    if (!opfPath || !zip.find(opfPath)) opfPath = [...zip.files.keys()].find((n) => /\.opf$/i.test(n));
    const opfText = opfPath && await zip.text(opfPath), opf = opfText && parseMarkup(opfText);
    if (!opf) throw fail("corrupt");
    const base = folder(opfPath), items = new Map();
    for (const i of all(opf, "item")) { const href = resolvePath(base, attr(i, "href")); if (href) items.set(attr(i, "id"), { href, type: attr(i, "media-type"), props: attr(i, "properties") }); }
    const spine = all(opf, "itemref").map((r) => items.get(attr(r, "idref"))).filter((i) => i && zip.find(i.href));
    const docs = spine.length ? spine : [...items.values()].filter((i) => /html/.test(i.type));
    if (!docs.length) throw fail("corrupt");
    return { zip, opf, base, items, docs, spineTag: all(opf, "spine")[0] };
  }

  async function epubBlocks(pack2, step, signal) {
    const { zip, docs } = pack2, blocks = [];
    let chars = 0;
    for (let i = 0; i < docs.length; i++) {
      step?.("open", 0.1 + 0.5 * i / docs.length);
      checkAbort(signal);
      const text = await zip.text(docs[i].href), doc = text && parseMarkup(text, "application/xhtml+xml");
      if (!doc) continue;
      const part = blocksOf(doc, docs[i].href);
      if (!part.length) continue;
      if (/\bnav\b/.test(docs[i].props || "") && part.every((b) => b.type !== "p")) continue;     // the generated contents page
      part[0].start = true;
      chars += sum(part, (b) => b.text.length);
      if (chars > MAX_TEXT) throw fail("too_large");
      for (const b of part) blocks.push(b);
      if (i % 8 === 7) await tick();
    }
    if (!blocks.length) throw fail("corrupt");
    return blocks;
  }

  async function epubOutline({ zip, opf, base, items, spineTag }, places) {
    const out = [], placeOf = (from, href) => {
      const file = resolvePath(from, href), mark = String(href).split("#")[1];
      let id = mark; try { id = mark && decodeURIComponent(mark); } catch { /* keep as is */ }
      return (id && places.get(file + "#" + id)) || places.get(file) || 0;
    };
    const add = (title, page, depth) => { const t = line(title, 160); if (t && page) out.push({ title: t, page, depth: Math.min(depth, 5) }); };
    const nav = [...items.values()].find((i) => /\bnav\b/.test(i.props));
    const navDoc = nav && parseMarkup(await zip.text(nav.href) || "", "application/xhtml+xml");
    if (navDoc) {
      const toc = all(navDoc, "nav").find((n) => /\btoc\b/.test(attr(n, "type") + attr(n, "role"))) || all(navDoc, "nav")[0];
      const walk = (ol, depth) => { for (const li of [...ol.children].filter((x) => local(x) === "li")) {
        const a = [...li.children].find((x) => /^(a|span)$/.test(local(x))), sub = [...li.children].find((x) => local(x) === "ol"), at = out.length;
        if (a) add(inlineText(a), attr(a, "href") ? placeOf(folder(nav.href), attr(a, "href")) : 0, depth);
        if (sub && depth < 8) { walk(sub, depth + 1); if (a && !attr(a, "href") && out[at]) out.splice(at, 0, { title: line(inlineText(a), 160), page: out[at].page, depth }); }
      } };
      const ol = toc && all(toc, "ol")[0];
      if (ol) walk(ol, 0);
    }
    if (!out.length) {
      const ncxItem = items.get(attr(spineTag, "toc")) || [...items.values()].find((i) => /ncx/.test(i.type)), ncx = ncxItem && parseMarkup(await zip.text(ncxItem.href) || "");
      const walk = (point, depth) => { for (const p of [...point.children].filter((x) => local(x) === "navpoint")) {
        const kids = [...p.children], label = kids.find((x) => local(x) === "navlabel"), content = kids.find((x) => local(x) === "content");
        add(label?.textContent, placeOf(folder(ncxItem.href), attr(content, "src")), depth);
        if (depth < 8) walk(p, depth + 1);
      } };
      const map = ncx && all(ncx, "navmap")[0];
      if (map) walk(map, 0);
    }
    return out.slice(0, 1500);
  }

  // Shrinks a picture; also turns SVG into plain pixels.
  async function shrink(blob, maxSide, type = "image/jpeg") {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const w = img.naturalWidth || 600, h = img.naturalHeight || 800, k = Math.min(/svg/.test(blob.type) ? Infinity : 1, maxSide / Math.max(w, h)), canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(w * k)); canvas.height = Math.max(1, Math.round(h * k));
      const g = canvas.getContext("2d");
      g.fillStyle = "#fff"; g.fillRect(0, 0, canvas.width, canvas.height); g.drawImage(img, 0, 0, canvas.width, canvas.height);
      const out = await toBlob(canvas, type, 0.88);
      canvas.width = canvas.height = 0;
      if (!out) throw fail("memory");
      return out;
    } finally { URL.revokeObjectURL(url); }
  }
  const PICTURES = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", avif: "image/avif", bmp: "image/bmp" };
  async function pictureOf(zip, path) {
    const type = PICTURES[(/\.([a-z]+)$/i.exec(path || "") || [])[1]?.toLowerCase()], bytes = type && await zip.read(path, 60e6);
    return bytes ? new Blob([bytes], { type }) : null;
  }

  async function readEpub(source, file, id, { signal, step }) {
    step("open", 0.08);
    const pack2 = await abortable(epubPackage(source), signal), { zip, opf, base, items } = pack2;
    const blocks = await epubBlocks(pack2, step, signal), { pages, places } = paginate(blocks);
    step("outline", 0.62);
    let outline = await epubOutline(pack2, places).catch(() => []);
    if (outline.length < 2) outline = outlineOfBlocks(pages);
    step("cover", 0.7);
    const meta = (name) => all(opf, name).filter((e) => local(e.parentNode) === "metadata" || local(e.parentNode) === "dc-metadata").map((e) => line(e.textContent, 300)).filter(Boolean);
    const coverId = attr(all(opf, "meta").find((m) => attr(m, "name") === "cover"), "content");
    const guide = all(opf, "reference").find((r) => /cover/.test(attr(r, "type")));
    const candidates = [[...items.values()].find((i) => /cover-image/.test(i.props))?.href, items.get(coverId)?.href, [...items.values()].find((i) => /^image/.test(i.type) && /cover/i.test(i.href))?.href, guide && resolvePath(base, attr(guide, "href")), blocks.slice(0, 12).find((b) => b.src)?.src];
    let cover = null;
    for (const c of candidates) { const blob = c && await pictureOf(zip, c).catch(() => null); cover = blob && await shrink(blob, 720).catch(() => null); if (cover) break; }
    checkAbort(signal);

    step("meta", 0.78);
    const text = pages.slice(0, 400).filter((_, i) => i % 7 === 3 || pages.length < 8).flatMap((p) => p.content.blocks.map((b) => b.text)).join(" ").slice(0, 60000);
    const front = pages.slice(0, 8).flatMap((p) => p.content.blocks.map((b) => b.text)).join("\n");
    const title = goodTitle(meta("title")[0]) || line(meta("title")[0], 200) || titleFromFile(file.name);
    const book = newBook(id, "epub", file, {
      title, author: goodAuthor(meta("creator").slice(0, 6).join(", ")), publisher: line(meta("publisher")[0], 80),
      year: yearIn(front) || +(/\b(1[89]|20)\d\d\b/.exec(meta("date").join(" "))?.[0] || 0), edition: editionIn(title + "\n" + front.slice(0, 8000)),
      isbn: isbnIn(meta("identifier").map((v) => "ISBN " + v.replace(/^urn:isbn:/i, "")).join("\n")) || isbnIn(front),
      lang: languageOf(text) || String(meta("language")[0] || "").slice(0, 2).toLowerCase(),
      branch: branchOf([[title, 6], [meta("subject").join(" "), 2.5], [file.name, 1.5], ...outline.filter((e) => e.depth === 0).slice(0, 80).map((e) => [e.title, 1])]),
      pages: pages.length, outline,
    });
    await keepPages(id, pages);
    return { book, cover };
  }

  function outlineOfBlocks(pages) {
    const heads = pages.flatMap((p) => p.content.blocks.filter((b) => b.type === "h").map((b) => ({ title: line(b.text, 160), page: p.content.n, level: b.level || 2 })));
    const top = Math.min(...heads.map((h) => h.level));
    let kept = heads.filter((h) => h.level <= top + 1);
    if (kept.length > 800) kept = heads.filter((h) => h.level === top);
    return kept.slice(0, 1500).map((h) => ({ title: h.title, page: h.page, depth: h.level - top }));
  }

  class EpubHandle extends ReflowHandle {
    async remake() { return paginate(await epubBlocks(await epubPackage(this.source))).pages; }
    async figure(n, blockId, { maxSide = 1600 } = {}) {
      await this.block(n, blockId, "figure");
      try {
        this.zip ??= Archive.open(this.source).catch((e) => { this.zip = null; throw e; });
        const blob = await pictureOf(await this.zip, (await this.entry(n)).sources?.[blockId]);
        if (!blob) throw fail("not_found");
        return /svg|bmp/.test(blob.type) || blob.size > 3e6 ? await shrink(blob, maxSide) : blob;
      } catch (e) { throw asError(e); }
    }
    async close() { await super.close(); this.zip = null; }
  }
  async function openEpub(book, id, source) { return new EpubHandle(book, id, source); }

  /* ---------- plain text and Markdown ---------- */

  // UTF-8, UTF-16 or, for older Turkish files, windows-1254.
  function decode(bytes) {
    if (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) return new TextDecoder("utf-8").decode(bytes);
    if (bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder("utf-16le").decode(bytes);
    if (bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder("utf-16be").decode(bytes);
    const probe = bytes.subarray(0, 4000), zeros = [0, 0];
    probe.forEach((b, i) => { if (!b) zeros[i & 1]++; });
    if (zeros[1] > probe.length * 0.2) return new TextDecoder("utf-16le").decode(bytes);
    if (zeros[0] > probe.length * 0.2) return new TextDecoder("utf-16be").decode(bytes);
    const declared = /^\s*<\?xml[^>]*encoding=["']([\w-]+)["']/i.exec(String.fromCharCode(...bytes.subarray(0, 200)))?.[1];
    try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { /* not UTF-8 */ }
    try { if (declared && !/^utf-?8$/i.test(declared)) return new TextDecoder(declared).decode(bytes); } catch { /* unknown name */ }
    return new TextDecoder("windows-1254").decode(bytes);
  }

  function textBlocks(source, markdown) {
    const text = source.replace(/\r\n?/g, "\n").replace(/\f/g, "\n\n"), out = [];
    const lines = text.split("\n"), widths = lines.map((l) => l.trim().length).filter((n) => n > 25);
    // Hard-wrapped files have many lines of nearly the same length; there a line end is not a paragraph end.
    const long = widths.length ? widths.slice().sort((p, q) => p - q)[Math.floor(widths.length * 0.9)] : 0;
    const wrapped = long > 30 && long < 130 && widths.filter((n) => n > long * 0.75 && n <= long * 1.15).length > widths.length * 0.45;
    const inline = (s) => (markdown ? s.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, "$2").replace(/(^|[^\w*])[*_](?=\S)([^*_]+?)(?<=\S)[*_](?!\w)/g, "$1$2").replace(/`([^`]+)`/g, "$1").replace(/\\([\\`*_{}[\]()#+\-.!|>])/g, "$1") : s);
    const strip = (s) => tidy(inline(s));
    const vocabulary = vocabularyOf([text.slice(0, 200000)]);
    let para = [];
    const flush = () => {
      if (!para.length) return;
      const t = strip(joinLines(para.map((l) => l.trim()), vocabulary));
      if (t) out.push({ type: CAPTION.test(t) && t.length < 400 && !/^\p{Ll}/u.test(t.replace(CAPTION, "").trim()) ? "caption" : "p", text: t });
      para = [];
    };
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i], t = raw.trim(), prev = (lines[i - 1] || "").trim(), next = (lines[i + 1] || "").trim();
      if (!t) { flush(); continue; }
      if (markdown) {
        const h = /^(#{1,6})\s+(.*?)\s*#*$/.exec(t);
        if (h) { flush(); out.push({ type: "h", level: Math.min(4, h[1].length), text: strip(h[2]) }); continue; }
        if (/^(=+|-{3,})$/.test(next) && !prev && t.length < 120) { flush(); out.push({ type: "h", level: next[0] === "=" ? 1 : 2, text: strip(t) }); i++; continue; }
        if (/^([-*_])(\s*\1){2,}$/.test(t)) { flush(); continue; }
        if (t.includes("|") && /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(next)) {
          flush();
          const cells = (l) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map(strip), rows = [cells(t)];
          for (i += 2; i < lines.length && lines[i].includes("|") && lines[i].trim(); i++) rows.push(cells(lines[i]));
          i--;
          const cols = Math.max(...rows.map((r) => r.length)), even = rows.map((r) => Array.from({ length: cols }, (_, k) => r[k] || ""));
          out.push({ type: "table", rows: even, text: even.map((r) => r.join("\t")).join("\n") });
          continue;
        }
      }
      const alone = !prev && !next, title = CHAPTER.test(t) || (alone && t.length < 80 && !/[.,;:]$/.test(t) && ((t === t.toLocaleUpperCase("tr") && /\p{Lu}{3}/u.test(t)) || (!markdown && /^\d+(\.\d+)*\.?\s+\p{Lu}/u.test(t) && t.length < 70)));
      if (title && t.length < 120 && !para.length) { flush(); out.push({ type: "h", level: CHAPTER.test(t) ? 1 : 2, text: strip(t) }); continue; }
      const li = BULLET.exec(t) || (/^[*+]\s+/.exec(t)) || NUMBERED.exec(t);
      if (li && (!para.length || BULLET.test(t) || /^[*+]\s/.test(t) || !wrapped || /^\s*(1|a|i)[.)]/.test(t) || out.at(-1)?.type === "li")) {
        flush();
        const parts = [t];
        while (i + 1 < lines.length && lines[i + 1].trim() && /^\s{2,}/.test(lines[i + 1]) && !BULLET.test(lines[i + 1]) && !NUMBERED.test(lines[i + 1]) && !/^\s*[*+]\s/.test(lines[i + 1])) parts.push(lines[++i].trim());
        const joined = strip(joinLines(parts, vocabulary)), num = NUMBERED.test(joined) && !BULLET.test(joined);
        out.push({ type: "li", text: num ? joined : joined.replace(BULLET, "").replace(/^[*+]\s+/, ""), ...(num ? { ordered: true } : {}) });
        continue;
      }
      const quote = markdown ? t.replace(/^>\s?/, "") : t;
      if (!wrapped && !markdown) { para.push(quote); flush(); continue; }
      if (para.length && /^\s{2,}\S/.test(raw) && !/^\s/.test(lines[i - 1]) && FINISHED.test(prev)) flush();       // indented first line
      para.push(quote);
    }
    flush();
    return out;
  }

  async function readText(source, file, id, { signal, step }) {
    if (source.size > MAX_TEXT) throw fail("too_large");
    step("open", 0.1);
    const text = decode(new Uint8Array(await abortable(source.read(0, source.size), signal)));
    if ((text.slice(0, 5000).match(/[\u0000-\u0008\uFFFD]/g) || []).length > 50) throw fail("unsupported");
    const blocks = textBlocks(text, /\.(md|markdown)$/i.test(file.name || "") || file.type === "text/markdown");
    if (!blocks.length) throw fail("empty");
    step("outline", 0.5);
    const { pages } = paginate(blocks), outline = outlineOfBlocks(pages), first = blocks[0], front = blocks.slice(0, 40).map((b) => b.text).join("\n");
    checkAbort(signal);
    step("meta", 0.7);
    const title = (first.type === "h" && goodTitle(first.text)) || titleFromFile(file.name);
    const book = newBook(id, "text", file, {
      title, year: yearIn(front), edition: editionIn(front), publisher: publisherIn(front), isbn: isbnIn(front), lang: languageOf(text.slice(0, 60000)),
      branch: branchOf([[title, 6], [file.name, 1.5], ...outline.slice(0, 80).map((e) => [e.title, 1])]), pages: pages.length, outline,
    });
    await keepPages(id, pages);
    return { book, cover: null };
  }
  class TextHandle extends ReflowHandle {
    async remake() { return paginate(textBlocks(decode(new Uint8Array(await this.source.read(0, this.source.size))), /\.(md|markdown)$/i.test(this.book.fileName))).pages; }
  }
  async function openText(book, id, source) { return new TextHandle(book, id, source); }

  /* ---------- public interface ---------- */

  const coverUrls = new Map();

  async function kindOf(file, source) {
    if (!file || typeof file.slice !== "function") throw fail("unsupported");
    if (!file.size) throw fail("empty");
    if (file.size > MAX_FILE) throw fail("too_large");
    const head = new Uint8Array(await source.read(0, Math.min(1024, file.size))), text = String.fromCharCode(...head), name = String(file.name || "").toLowerCase();
    if (text.includes("%PDF-")) return "pdf";
    if (text.startsWith("PK\u0003\u0004")) {
      if (/application\/epub\+zip/.test(text) || /\.epub$/.test(name)) return "epub";
      throw fail("unsupported");
    }
    if (/\.pdf$/.test(name) || /\.epub$/.test(name)) throw fail("corrupt");
    if (/\.(txt|text|md|markdown)$/.test(name) || /^text\/(plain|markdown)/.test(file.type || "")) return "text";
    throw fail("unsupported");
  }

  /* file: File or Blob with a name. opts: onProgress({phase, ratio}), signal, password.
     phase: hash, open, cover, meta, outline, store, done. */
  async function importFile(file, { onProgress, signal, password } = {}) {
    let reached = 0, fresh = null;
    const step = (phase, ratio) => {
      checkAbort(signal);
      reached = Math.max(reached, ratio);
      try { onProgress?.({ phase, ratio: reached }); } catch { /* a UI error must not stop the import */ }
    };
    try {
      step("hash", 0.02);
      const source = fileSource(file || {}), kind = await kindOf(file, source);
      const id = await abortable(fingerprint(source), signal);
      const known = session.books.get(id) || await dbGet("books", id);
      if (known && !session.lent.has(id) && await hasFile(id)) {
        step("done", 1);
        return { book: known, cover: await coverBlob(id), duplicate: true, stored: !session.files.has(id), notice: null };
      }
      const read = { pdf: readPdf, epub: readEpub, text: readText }[kind];
      if (!known) fresh = id;
      const { book, cover } = await read(source, file, id, { password, signal, step });
      step("store", 0.85);
      checkAbort(signal);
      const storing = storeFile(id, file);                          // cannot be interrupted, so a cancelled copy is removed once it ends
      const refused = await abortable(storing, signal).catch((e) => { storing.then(() => removeFile(id, { all: !known })); throw e; });
      session.lent.delete(id);
      if (refused) session.files.set(id, file); else session.files.delete(id);
      session.books.set(id, book);
      await dbPut("books", id, book).catch(() => {});
      if (cover) { session.covers.set(id, cover); await dbPut("covers", id, cover).catch(() => {}); forgetCover(id); }
      step("done", 1);
      return { book, cover: cover || null, duplicate: !!known, stored: !refused, notice: refused ? TEXTS[refused] : null };
    } catch (e) {
      if (fresh) removeFile(fresh, { all: true }).catch(() => {});  // leave nothing of a cancelled import behind
      throw asError(e);
    }
  }

  // Puts the file back for a book known from another device or after removeFile.
  async function attach(id, file, { signal, password } = {}) {
    try {
      const source = fileSource(file || {}), kind = await kindOf(file, source);
      if (await abortable(fingerprint(source), signal) !== id) throw fail("mismatch");
      if (!await dbGet("books", id) || !await coverBlob(id)) {
        const { book, cover } = await { pdf: readPdf, epub: readEpub, text: readText }[kind](source, file, id, { password, signal, step: () => checkAbort(signal) });
        session.books.set(id, book);
        await dbPut("books", id, book).catch(() => {});
        if (cover) { session.covers.set(id, cover); await dbPut("covers", id, cover).catch(() => {}); forgetCover(id); }
      }
      const refused = await storeFile(id, file);
      if (refused) session.files.set(id, file); else session.files.delete(id);
      return { stored: !refused, notice: refused ? TEXTS[refused] : null };
    } catch (e) { throw asError(e); }
  }

  const hasFile = async (id) => session.files.has(id) || session.remote.has(id) || !!await idb("files", "readonly", (s) => s.getKey(id)).catch(() => false);
  const coverBlob = async (id) => session.covers.get(id) || await dbGet("covers", id) || null;
  function forgetCover(id) { const url = coverUrls.get(id); if (url) URL.revokeObjectURL(url); coverUrls.delete(id); }
  async function coverUrl(id) {
    if (!coverUrls.has(id)) {
      const blob = await coverBlob(id);
      if (!blob) return null;
      if (!coverUrls.has(id)) coverUrls.set(id, URL.createObjectURL(blob));
    }
    return coverUrls.get(id);
  }

  // Frees the file and everything derived from it. The cover stays unless {all: true}.
  async function removeFile(id, { all = false } = {}) {
    session.files.delete(id); session.pages.delete(id); session.remote.delete(id);
    await dbDel("files", id);
    await idb("pages", "readwrite", (s) => s.delete(pagesOf(id))).catch(() => {});
    if (all) { session.books.delete(id); session.covers.delete(id); forgetCover(id); await dbDel("books", id); await dbDel("covers", id); }
  }

  /* Shared library. A shared book is stored once, on the server: here its file is only lent for this visit, never kept.
     The bytes must be those of the book asked for, so a wrong or altered file is refused. */
  async function lend(id, file, meta, { signal } = {}) {
    try {
      const source = fileSource(file || {});
      if (await abortable(fingerprint(source), signal) !== id) throw fail("mismatch");
      if (!await dbGet("books", id)) session.books.set(id, { ...meta, id, kind: await kindOf(file, source) });
      if (!await hasFile(id)) { session.files.set(id, file); session.lent.add(id); }
    } catch (e) { throw asError(e); }
  }
  // A large shared book stays on the server: source.read(begin, end) brings only the bytes a page needs.
  async function link(id, source, meta) {
    if (await hasFile(id)) return;
    if (!await dbGet("books", id)) session.books.set(id, { ...meta, id, kind: "pdf" });
    session.remote.set(id, { size: source.size, read: (begin, end) => source.read(begin, end).catch((e) => { throw fail("remote", e); }) });
    session.lent.add(id);
  }
  // What a PDF carries besides pages. MEDLEX never runs or opens any of it; the administrator is told before sharing the file.
  async function audit(file) {
    const pdf = new PdfFile(fileSource(file));
    try {
      return await pdf.use(async (doc) => {
        const [js, files, action] = await Promise.all([doc.getJSActions().catch(() => null), doc.getAttachments().catch(() => null), doc.getOpenAction().catch(() => null)]);
        return { scripts: !!js && Object.keys(js).length > 0, files: files ? Object.keys(files).length || files.size || 0 : 0, action: !!action?.action };
      });
    } catch (e) { throw asError(e); } finally { pdf.close(); }
  }
  const idOf = async (file) => { try { return await fingerprint(fileSource(file)); } catch (e) { throw asError(e); } };
  // Reads what import() reads (book details and cover) without keeping anything on this device.
  async function inspect(file, { signal, onProgress } = {}) {
    try {
      const source = fileSource(file || {}), kind = await kindOf(file, source), id = await abortable(fingerprint(source), signal);
      return await { pdf: readPdf, epub: readEpub, text: readText }[kind](source, file, id, { signal, step: (phase, ratio) => { checkAbort(signal); onProgress?.({ phase, ratio }); } });
    } catch (e) { throw asError(e); }
  }
  const fileOf = async (id) => session.files.get(id) || (await dbGet("files", id))?.blob || null;

  async function usage() {
    const e = await navigator.storage?.estimate?.().catch(() => null);
    return { used: e?.usage || 0, quota: e?.quota || 0 };
  }

  async function open(id, { password } = {}) {
    try {
      const source = await sourceOf(id);
      const book = session.books.get(id) || await dbGet("books", id);
      if (!book) throw fail("no_file");
      if (book.kind === "epub") return await openEpub(book, id, source);
      if (book.kind === "text") return await openText(book, id, source);
      const pdf = new PdfFile(source, password);
      try {
        const first = await pdf.use(async (doc) => { const v = (await doc.getPage(1)).getViewport({ scale: 1 }); return { w: v.width, h: v.height }; });
        return new PdfHandle(book, id, pdf, first);
      } catch (e) { pdf.close(); throw e; }
    } catch (e) { throw asError(e); }
  }

  window.Books = {
    ready: async () => { await openDb(); }, import: importFile, attach, hasFile, removeFile, coverUrl, usage, open, lend, link, audit, idOf, inspect, fileOf,
    pageLabel: (book, n) => labelAt(book?.labels, n), pageOf, info: async (id) => session.books.get(id) || await dbGet("books", id) || null,
    // Turkish message for an error of this engine; null for any other error.
    errorText: (e) => (e instanceof BooksError ? e.message : null),
  };
})();
