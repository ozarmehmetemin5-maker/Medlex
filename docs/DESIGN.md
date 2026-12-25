# MEDLEX design direction (binding for every screen)
Read site/design.css, site/icons.js, site/tissue.js, and OPEN the two approved compositions: look2/l1.png + look2/l2.png (library, source look2/library.html) and look2/r1.png (reader, source look2/reader.html). They are the visual contract: keep their proportions, colours, type and calm. Improve details; do not invent another style.

Idea: medicine's own colours. Haematoxylin violet leads, eosin pink supports, white lumen is the ground. The signature object is the glass slide (label + tissue). Every branch has its own hand-drawn tissue (Tissue.url(branch, seed, w, h, zoom)). Tissue is an illustration: caption it "Çizim: ...", never call it a micrograph.

Rules
- Type: Fira (var --ui) for interface, Gelasio (var --read) for book titles, headings and reading text. IPA always in --ui. Nothing under 13px. Turkish sentence case. No tracked capitals, no emoji, no sparkle/magic-wand AI signs (AI = Icon('lens')), no gradients, no glow, no card inside card, no decorative badges.
- Few boxes: structure by space, type and hairlines (--rule). Fill colours are for the slide, the rail, the dock, the primary button and the active state.
- Colour meaning: eosin = selected/being worked on/progress; hema = action; aniline blue = drugs; good/bad only for results. Text colours only from tokens. Both themes (light-dark tokens, data-theme) must read well; book page canvases stay white by day; at night offer dimmed paper.
- Motion: purposeful and short (120-300 ms, --ease). Cover to reader uses the View Transitions API (view-transition-name on the cover) with a plain fallback. Text being translated is "stained" (.stain), each finished block settles in (.settle). No motion loops except while something is really working. All off under prefers-reduced-motion.
- Controls 44px+, visible focus, full keyboard use, real button/a/label elements, aria-pressed/expanded/live where needed, focus returned after dialogs.
- Three layouts designed separately: phone (<720: one column, bottom bar, bottom sheets, thumb reach), tablet (720-1099), desktop (1100+: rail, side inspector). Nothing wider than the screen at 360px. body.reading hides the rail.
- States are designed, not leftover: empty, loading (skeletons shaped like the content), partial, error (what happened, what to do, one action), offline, no AI, no file on this device.
- Words: short, plain, calm Turkish; buttons say what happens ("Sayfayı çevir", "Kitabı kaldır"); no exclamation marks; no jargon (API, token, cache, blok).
- Never present a sample, a guess or an unfinished feature as real.

## Shell contract (LEAD writes shell.js)
index.html loads: design.css, vendor/textlayer.css, library.css, reader.css, app.css; scripts icons, tissue, lexicon-a, lexicon-b, srs, roots, units, ingest, store, terms, books, ai, shell, library, reader, app.
<main class="main"> holds <section class="view" id="v-kitaplik">, "v-okuma" (reader), "v-okumalar", "v-sozluk", "v-tekrar".
window.Shell = { go(hash) , on(view, {show(param), hide()}) registers a view; toast(text,{action,label}); dialog(html,{onOpen(el),label}) -> {close, el}; menu(anchorEl, [{icon,label,run,bad}]); confirm({title,text,yes,bad}) -> Promise<boolean>; esc(s); say(text,{lang,rate}) ; stopSay(); caps {sample,tts,downloads,images} ; onCaps(fn); save(filename,data) ; md(text)->safe HTML for light markdown (#,##,-,**,tables, [s. 12] as <button class="cite" data-page="12">) }
Hashes: #kitaplik, #kitap-<id> (reader), #okumalar, #sozluk, #tekrar. The reader's page number lives in Store, not in the hash.
window.Library = { init(sectionEl) } ; window.Reader = { init(sectionEl) } ; each registers itself with Shell.on.
Events: Store.on(change) tells views to patch themselves; do not rebuild a view the reader is typing in.
A ready book ships with the product: window.DemoBook = {url:"demo/core-concepts.pdf", title..., tr:{[n]:PageTr}} (demo/demo.js). The library offers it in the empty state and later under "Kitap ekle"; it imports like any file through Books.import and its ready translations go into Store with pagePut, labelled as a sample book written for MEDLEX.
Dictionary: "Sözlüğüme ekle" makes a Card (Srs.make-compatible, see CONTRACT.md) stored as Store type "card", with extra fields {book, page}. Srs.key(t) is the key.
