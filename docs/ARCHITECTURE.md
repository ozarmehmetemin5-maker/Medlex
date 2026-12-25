# MEDLEX Smart Library — architecture and contracts (v2)
Turkish UI. Static multi-file page in a sandboxed frame hosted on claude.ai. Plain scripts exposing window globals, no build, no minifying our own code. CSP: own files, cdnjs/jsdelivr/unpkg scripts, Google Fonts; no other network. No alert/confirm/prompt, no window.print, no <a download>, no service worker. IndexedDB, blob URLs, own-file workers, own-file fetch() and dynamic import() work. Must work on iPhone Safari 16.4+, Chrome, Firefox, 360px to desktop. All book/AI/DB text is untrusted: escape or textContent.
Site root: /home/claude/medlex/site . v1 (still live, must keep working): app.js app.css units.js srs.js roots.js ingest.js. Read CONTRACT.md for v1 types (Unit, Card).

## Layers
engine (books.js) -> data (store.js) -> intelligence (terms.js, ai.js, lexicon-*.js) -> UI (shell.js, library.js, reader.js)
Book files stay on the reader's device (IndexedDB); only metadata, progress, translations, notes and highlights go to the account, privately per user. A book's text leaves the device only when the reader asks AI for something, and only the pages needed.

## Types
Book = {id, kind:"pdf"|"epub"|"text", title, author, year, edition, publisher, isbn, lang, branch, pages, size, fileName, outline:[{title,page,depth}], added, opened, fav:boolean, collections:[string], tags:[], progress:{page, maxPage, at, read:[[from,to]] , minutes}, status:"new"|"reading"|"done", labels:string|null}
 branch in: Anatomi, Histoloji, Fizyoloji, Biyokimya, Mikrobiyoloji, Patoloji, Farmakoloji, Kardiyoloji, Hematoloji, Endokrinoloji, Nöroloji, Göğüs, Gastroenteroloji, Nefroloji, Cerrahi, Pediatri, Kadın Doğum, Psikiyatri, Dahiliye, Diğer
Block = {id:"p12b3", type:"h"|"p"|"li"|"table"|"figure"|"caption"|"note"|"formula", level?, text, rows?:[[string]], box:[x,y,w,h] /*0..1 of page; null for reflow kinds*/, }
PageContent = {n, w, h, blocks:Block[], scanned:boolean, chars}
PageTr = {n, v:1, src:hash of source text, title?, blocks:{[blockId]: string | [[string]] /*table rows*/}, warn:{[blockId]:string}, terms:[TermHit], at, ocr?:Block[]}
TermHit = {t, tr, kind:"term"|"abbr"|"latin"|"drug", exp:short Turkish explanation, src:"lexicon"|"ai"}
LexEntry = [term, turkish, kind "t"|"a"|"l"|"d", explanation (Turkish, 8-25 words), aliases[] /* plurals, spelling variants, expansion for abbreviations */, field]
Note = {id, book, page, kind:"note"|"ai"|"highlight", title, text /*light markdown*/, quote, color, at}

## books.js  (ENGINE) window.Books
 ready() ; import(file,{onProgress({phase,ratio}),signal}) -> {book, cover:Blob|null, duplicate:boolean}
 attach(id,file) -> verifies it is the same book ; hasFile(id) ; removeFile(id) ; coverUrl(id) -> Promise<url|null> ; usage() -> {used,quota}
 open(id) -> Handle{ kind, pages, size(n)->{w,h}, render(n,canvas,{cssWidth,dpr,signal}), textLayer(n,container,{cssWidth}) (selectable text over the canvas), page(n)->PageContent (cached in IndexedDB), figure(n,blockId)->Blob, image(n,maxSide)->Blob, search(q,{onHit,signal}) -> hits {n,snippet,blockId}, close() }
 kinds: PDF via vendor/pdf.js (vendored pdfjs-dist legacy build), EPUB via vendor/jszip, TXT/MD. EPUB/text become virtual pages of ~2500 chars cut at block ends, with chapter outline; images inside EPUB become figure blocks.
## store.js (LEAD) window.Store
 ready ; put/get/del/all(type,key,value) small synced docs (types unit, card, quiz, book, note, term, chat, pref) ; on(fn) change listener
 pageGet(bookId, kind, n) / pagePut(bookId, kind, n, value) -> lazily synced per-page docs (kind "tr"), IndexedDB cache first ; pageList(bookId,kind)->[n] ; pageDrop(bookId)
## terms.js (AI agent) window.Terms
 load() ; find(text) -> [{start,end,term:LexEntry-like object {t,tr,kind,exp,field}}] longest match, whole words, case rules (abbreviations are case-sensitive), plural tolerant, fast (page < 10 ms after warm-up)
 lookup(str) ; addPersonal({t,tr,kind,exp,book?}) / removePersonal / personal() via Store type "term"; personal beats lexicon ; glossaryFor(text,bookId) -> compact list for prompts (book decisions + personal + lexicon)
 decide(bookId, term, tr) and decisions(bookId): the first accepted Turkish for a term is reused through the whole book.
## ai.js (AI agent) window.MedAI
 init({sample, images:boolean}) ; available() ; errorText(e)
 translate(handle, book, n, {signal,onBlock(blockId,text),onProgress}) -> PageTr  (cache first through Store; one in-flight call per page; streams block by block)
 translateRange(handle, book, from, to, {signal,onPage,onProgress}) sequential, resumable, skips cached, stops on rate_limited
 cached(bookId,n) ; clear(bookId,n)
 explain(handle, book, {pages:[..], mode:"page"|"section"|"simple"|"key"|"note"|"selection", text?, lang:"tr"|"en"}, {signal,onText}) -> {text, cites:[page]}
 ask(handle, book, history, question, {signal,onText,onProgress, scope:"page"|"book", page}) -> {text, cites:[{page,quote}], grounded:boolean}
 define(term, sentence, book) -> TermHit + {detail, latin, ipa, parts}
 estimate(handle, from,to) -> {pages, cached, calls}
## library.js (LIBRARY) / reader.js (READER) / shell.js, design.css, icons.js, tissue.js (LEAD): see DESIGN.md.
