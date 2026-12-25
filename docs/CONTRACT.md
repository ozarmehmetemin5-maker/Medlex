# MedLex Akademi — shared contract
Medical-English reading app for Turkish medical students. Turkish UI. Plain JS, no build, no modules, no npm installs. Files are served side by side from site/.
CSP: scripts only inline/own files/cdnjs.cloudflare.com/cdn.jsdelivr.net/npm; no fetch to other hosts; blob: workers allowed. No alert/confirm/prompt.

Unit = {
 id: string, title: string (English), titleTr: string, branch: "Hematoloji"|"Kardiyoloji"|"Endokrinoloji"|"Diğer",
 level: "Kolay"|"Orta"|"Zor", own: boolean,            // own=true for user-added
 sources: [{title, url, year}],                          // [] allowed for own
 sentences: [{id:"s1", en, tr, p:0}],                    // p = paragraph index
 terms: [{ id:"t1", t:"microcytic", forms:["microcytic"],// exact surface forms as they occur in sentences
   cat:"term"|"phrase"|"abbr", ipa:"/ˌmaɪkrəˈsɪtɪk/", gen:"general Turkish meaning", ctx:"Turkish meaning in this sentence",
   note:"" /* short Turkish note, optional */, parts:[["micro-","küçük"],["cyt","hücre"],["-ic","sıfat eki"]], // [] if none
   s:"s8" /* sentence where first seen */ }],
 quiz: [{id:"q1", kind:"Klinik vaka"|"Tıbbi kavrama"|"Akademik İngilizce", q (English), options:[4 strings], a:index, why (Turkish), terms:["t1"]}]
}
site/units.js  (agent CONTENT): window.MedUnits = [Unit, Unit, Unit];
site/ingest.js (agent INGEST):  window.Ingest = {
 split(text) -> string[]                      // sentence splitter, handles e.g., Fig., Dr., 3.5 mg, vs., i.e., et al.; joins hyphenated line breaks
 manual({title, branch, en, tr}) -> {unit, warning|null}  // pairs sentences; warning (Turkish) if counts differ
 openPdf(file) -> Promise<{pages, render(n, canvas, cssWidth), extract(n)->Promise<{text, scanned}>, image(n)->Promise<Blob jpeg>, close()}>
                                              // must handle 500 MB files: read via File.slice ranges, never whole-file arrayBuffer
 analyze({title, branch, text, images}, {sample, signal, onProgress}) -> Promise<Unit>
 normalize(raw, defaults) -> Unit             // validates/coerces untrusted AI or imported JSON; throws Error with Turkish message
 errorText(e) -> string                       // Turkish viewer copy for every SampleError code + own errors
}
All strings in units are plain text, never HTML.

## Added modules
Card = {k, t, cat, ipa, gen, ctx, note, parts, en, tr, unit, unitTitle, added(ms), ease, ivl(days), reps, lapses, due(ms), last(ms), known:boolean}
 k = Srs.key(t) (lowercase en-US, trimmed, single spaces). known=true means the reader pressed "Biliyorum" (excluded from review).

site/srs.js (agent COACH): window.Srs = {
 key(t), make(term, unit, now) -> Card,                   // picks sentence en/tr by term.s
 grade(card, g 1..4, now) -> new Card (no mutation),      // SM-2 adapted to Tekrar/Zor/İyi/Kolay
 preview(card, now) -> [string x4]                        // Turkish: "10 dk","1 gün","6 gün","2 ay" - must match grade()
 isDue(card, now), status(card, now) -> "Yeni"|"Çalışılıyor"|"Öğrenildi"|"Vadesi geldi"|"Biliniyor",
 queue(cards, now, {newLimit}) -> Card[]                  // overdue first, then new; never two forms of one term in a row where avoidable
 knows(card|undefined) -> boolean                         // counts as known in the coach
 coverage(unit, cardMap) -> {known, total, pct, unknown: Term[]}
 warmup(unit, cardMap, n=6) -> Term[]                     // unknown terms worth learning before reading, by usefulness (frequency in unit, term > abbr > phrase, early position)
 needsHelp(sentence, unit, cardMap) -> boolean            // smart mode: show the Turkish because the sentence still holds unknown terms
 tsv(cards) -> string                                     // Anki import, tabs/newlines cleaned, header lines "#separator:tab" "#html:false"
}
cardMap = Map(k -> Card).

site/roots.js (agent ROOTS): window.MedRoots = [{ id:"cyt", forms:["cyt","cyto-","-cyte"], tr:"hücre", from:"Yunanca kytos", kind:"kök"|"ön ek"|"son ek", field:"Genel"|"Kan"|"Kalp-damar"|"Endokrin"|"Sindirim"|"Solunum"|"Böbrek"|"Sinir"|"Kas-iskelet"|"Hastalık ve işlem", ex:[["erythrocyte","alyuvar"], ... 3-6] }]
 window.findRoot(piece) -> root | undefined               // piece like "micro-", "cyt", "-ic"
