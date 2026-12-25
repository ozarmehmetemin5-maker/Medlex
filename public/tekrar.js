/* Tekrar: spaced review of the reader's words. */
{
const { esc } = Shell, root = document.getElementById('v-tekrar'); let ses = null;
const hit = (text, t) => { const i = text.toLowerCase().indexOf(t.toLowerCase()); return i < 0 ? esc(text) : esc(text.slice(0, i)) + `<mark>${esc(text.slice(i, i + t.length))}</mark>` + esc(text.slice(i + t.length)); };
const days = () => { // honest forecast from the cards' own due dates
  const d0 = new Date(); d0.setHours(24, 0, 0, 0); const out = Array(7).fill(0);
  for (const c of Words.all()) if (!c.known && c.reps && c.due) { const i = c.due < +d0 ? 0 : 1 + Math.floor((c.due - d0) / 864e5); if (i < 7) out[i]++; } return out; };
function home() {
  const n = Words.queue().length, all = Words.all(), known = all.filter(Srs.knows).length, res = Store.all('quiz').sort((a, b) => b.at - a.at), f = days(), top = Math.max(1, ...f), names = [...Array(7)].map((_, i) => i === 0 ? 'Bugün' : i === 1 ? 'Yarın' : new Date(Date.now() + i * 864e5).toLocaleDateString('tr', { weekday: 'short' }));
  root.innerHTML = `<div class="wrap"><header class="top"><h1 class="t1">Tekrar</h1></header>
    <section class="slide"><div class="label"><h2 class="t2">${n ? `${n} kart seni bekliyor` : all.length ? 'Bugünlük bu kadar' : 'Henüz kartın yok'}</h2><p class="muted">${all.length ? `Sözlüğünde ${all.length} kelime var, ${known} tanesini biliyorsun.` : 'Okurken sözlüğüne eklediğin her kelime burada tekrar kartına dönüşür.'}</p>${n ? '<button class="btn" id="go">Tekrara başla</button>' : all.length ? '' : '<a class="btn" href="#kitaplik">Kitaplığa git</a>'}</div><div class="tissue" id="rt"><span class="cap">Çizim: ${esc(Tissue.name('Nöroloji'))}</span></div></section>
    ${f.some(Boolean) ? `<section class="fore"><h2 class="t3">Önümüzdeki yedi gün</h2><div class="days">${f.map((x, i) => `<div><span class="num">${x || ''}</span><i style="height:${x ? Math.max(6, x / top * 100) : 2}%"></i><small>${names[i]}</small></div>`).join('')}</div></section>` : ''}
    ${res.length ? `<section class="res"><h2 class="t3">Son soru sonuçları</h2><ul>${res.slice(0, 6).map(r => `<li><span lang="en">${esc(r.title)}</span><b class="num">${r.good}/${r.total}</b></li>`).join('')}</ul></section>` : ''}</div>`;
  Tissue.url('Nöroloji', 'tekrar', 1000, 440, 1.5).then(u => { const e = document.getElementById('rt'); if (e) { e.style.backgroundImage = `url(${u})`; e.classList.add('in'); } });
  const g = root.querySelector('#go'); if (g) g.onclick = () => { ses = { list: Words.queue().map(c => c.k), total: n, done: 0, again: 0, open: false }; card(); };
}
function card() {
  while (ses.list.length && !Store.get('card', ses.list[0])) ses.list.shift();
  if (!ses.list.length) { root.innerHTML = `<div class="wrap fin"><p class="huge num">${ses.done}</p><h1 class="t1">kart tekrar edildi</h1><p class="muted">${ses.again ? `${ses.again} kez takıldın; o kartlar yakında yeniden gelecek.` : 'Hiçbirinde takılmadın.'}</p><button class="btn main" id="end">Bitir</button></div>`; root.querySelector('#end').onclick = () => { ses = null; home(); }; root.querySelector('#end').focus(); return; }
  const c = Store.get('card', ses.list[0]), pv = Srs.preview(c, Date.now());
  root.innerHTML = `<div class="wrap ses"><div class="sesbar"><button class="ib" id="end" aria-label="Tekrarı bitir">${Icon('close')}</button><div class="bar"><i style="width:${ses.done / (ses.done + ses.list.length) * 100}%"></i></div><span class="num small muted">${ses.list.length} kart kaldı</span></div>
    <article class="fc${ses.open ? ' open' : ''}"><div class="hd"><h1 class="word" lang="en">${esc(c.t)}</h1><button class="ib" id="snd" aria-label="Dinle">${Icon('sound')}</button></div>${c.ipa ? `<p class="muted">${esc(c.ipa)}</p>` : ''}${c.en ? `<p class="sent" lang="en">${hit(c.en, c.t)}</p>` : ''}
    ${ses.open ? `<div class="ans"><p class="mean">${esc(c.ctx || c.gen)}</p>${c.gen && c.gen !== c.ctx ? `<p>${esc(c.gen)}</p>` : ''}${Words.roots(c.parts)}${c.note ? `<p class="muted">${esc(c.note)}</p>` : ''}${c.tr ? `<p class="muted">${esc(c.tr)}</p>` : ''}${c.unitTitle ? `<p class="small muted">${c.book && Store.get('book', c.book) ? `<a href="#kitap-${esc(c.book)}">${esc(c.unitTitle)}</a>, s. ${esc(window.Books?.pageLabel?.(Store.get('book', c.book), c.page) || c.page)}` : esc(c.unitTitle)}</p>` : ''}</div>` : ''}</article>
    <div class="rate">${ses.open ? ['Tekrar', 'Zor', 'İyi', 'Kolay'].map((n, i) => `<button class="btn" data-g="${i + 1}">${n}<small class="num">${esc(pv[i])}</small></button>`).join('') : '<button class="btn main" id="flip">Cevabı göster</button>'}</div></div>`;
  root.querySelector('#end').onclick = () => { ses = null; Shell.stopSay(); home(); }; root.querySelector('#snd').onclick = () => Shell.say(c.t, { lang: 'en' });
  const f = root.querySelector('#flip'); if (f) f.onclick = () => { ses.open = true; card(); }; root.querySelectorAll('[data-g]').forEach(b => b.onclick = () => rate(+b.dataset.g)); (f || root.querySelector('[data-g="3"]')).focus({ preventScroll: true });
}
function rate(g) { const k = ses.list.shift(), c = Srs.grade(Store.get('card', k), g, Date.now()); ses.open = false; ses.done++; if (g === 1) { ses.again++; ses.list.splice(Math.min(4, ses.list.length), 0, k); } Store.put('card', k, c); card(); }
addEventListener('keydown', e => { if (Shell.view !== 'tekrar' || !ses?.list.length || document.querySelector('dialog[open]') || e.ctrlKey || e.metaKey || e.altKey) return; if (!ses.open && e.key === ' ' && !['flip', 'end'].includes(e.target.id)) { e.preventDefault(); root.querySelector('#flip')?.click(); } else if (ses.open && '1234'.includes(e.key)) rate(+e.key); });
Shell.on('tekrar', { show: () => ses ? card() : home(), hide: () => { ses = null; Shell.stopSay(); } });
Store.on(e => { if (Shell.view === 'tekrar' && !ses && e.kind === 'load') home(); });
}
