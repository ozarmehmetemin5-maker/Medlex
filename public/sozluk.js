/* Sözlük: the reader's own words, the MEDLEX medical dictionary and the root atlas behind one search. */
{
const { esc } = Shell, root = document.getElementById('v-sozluk');
const low = s => String(s).replace(/[İIı]/g, 'i').toLowerCase();
const st = { tab: 'kelimelerim', q: '', status: 'Tümü', field: 'Tümü', shown: 60 };
const kinds = { t: ['Terim', 'T'], a: ['Kısaltma', 'A'], l: ['Latince', 'L'], d: ['İlaç', 'D'] };
let lex = null;
const pageName = c => { const b = c.book && Store.get('book', c.book); return b && window.Books?.pageLabel?.(b, c.page) || c.page; };
const lexicon = () => lex ||= (window.LexiconParts || []).flat().map(([t, tr, k, exp, alias, field]) => ({ t, tr, k, exp, alias: alias || [], field, key: low(t), means: low(tr).replace(/\([^)]*\)/g, '').split(/[,;]/).map(x => x.trim()), hay: low([t, tr, ...(alias || [])].join('\n')) })).sort((a, b) => a.t.localeCompare(b.t, 'en', { sensitivity: 'base' }));

function frame() {
  root.innerHTML = `<div class="wrap"><header class="top"><h1 class="t1">Sözlük</h1><div class="find">${Icon('search')}<input id="sq" type="search" placeholder="İngilizce, Türkçe veya kısaltma ara" aria-label="Sözlükte ara" value="${esc(st.q)}"></div></header>
    <div class="tabs scroll" role="group" aria-label="Sözlük bölümü">${[['kelimelerim', 'Kelimelerim'], ['tip', 'Tıp sözlüğü'], ['kokler', 'Kök atlası']].map(([k, n]) => `<button data-tab="${k}" aria-pressed="${st.tab === k}">${n}</button>`).join('')}</div>
    <div id="sf" class="filters"></div><div id="sl" class="lexlist"></div></div>`;
  root.querySelector('#sq').oninput = e => { st.q = e.target.value; st.shown = 60; paint(); };
  root.querySelector('.tabs').onclick = e => { const t = e.target.dataset.tab; if (!t) return; st.tab = t; st.field = 'Tümü'; st.shown = 60; root.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tab === t)); filters(); paint(); };
  root.onclick = click; filters(); paint();
}
function filters() {
  const f = root.querySelector('#sf'); let list, cur;
  if (st.tab === 'kelimelerim') { list = ['Tümü', 'Vadesi geldi', 'Yeni', 'Çalışılıyor', 'Öğrenildi', 'Biliniyor']; cur = st.status; }
  else { list = ['Tümü', ...[...new Set(st.tab === 'tip' ? lexicon().map(e => e.field) : (window.MedRoots || []).map(r => r.field))].filter(Boolean).sort((a, b) => a.localeCompare(b, 'tr'))]; cur = st.field; }
  f.innerHTML = `<label class="f inl">${st.tab === 'kelimelerim' ? 'Durum' : 'Alan'}<select id="sfs">${list.map(x => `<option ${x === cur ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label><span id="sc" class="muted small num" role="status"></span>${st.tab === 'kelimelerim' && Words.all().length ? `<button class="btn quiet" data-anki>${Icon('download', 20)}Anki için aktar</button>` : ''}`;
  f.querySelector('select').onchange = e => { st[st.tab === 'kelimelerim' ? 'status' : 'field'] = e.target.value; st.shown = 60; paint(); };
}
function paint() {
  const l = root.querySelector('#sl'), c = root.querySelector('#sc'), q = low(st.q.trim()); let rows, html;
  if (st.tab === 'kelimelerim') {
    const now = Date.now(); rows = Words.all().filter(x => (st.status === 'Tümü' || Srs.status(x, now) === st.status) && (!q || low([x.t, x.gen, x.ctx].join(' ')).includes(q))).sort((a, b) => a.k.localeCompare(b.k));
    if (!Words.all().length) { c.textContent = ''; l.innerHTML = `<div class="empty"><p>Sözlüğün, okurken eklediğin kelimelerle oluşur. Her kelime, onu ilk gördüğün cümleyle birlikte saklanır.</p><a class="btn main" href="#kitaplik">Kitaplığa git</a></div>`; return; }
    html = x => `<li><button class="row" data-card="${esc(x.k)}"><b lang="en">${esc(x.t)}</b><span>${esc(x.ctx || x.gen)}${x.en ? `<q lang="en">${esc(x.en.length > 120 ? x.en.slice(0, 118) + '…' : x.en)}</q><cite>${esc(x.unitTitle)}${x.page ? `, s. ${esc(pageName(x))}` : ''}</cite>` : ''}</span><small>${esc(Srs.status(x, now))}</small></button><button class="ib" data-say="${esc(x.t)}" aria-label="${esc(x.t)} dinle">${Icon('sound', 20)}</button></li>`;
  } else if (st.tab === 'tip') {
    rows = lexicon().filter(e => (st.field === 'Tümü' || e.field === st.field) && (!q || e.hay.includes(q)));
    if (q) { const rank = e => e.key === q ? 0 : e.means.includes(q) ? 1 : e.alias.some(x => low(x) === q) ? 2 : e.key.startsWith(q) ? 3 : e.means.some(m => m.startsWith(q)) ? 4 : 5; rows.forEach(e => e.r = rank(e)); rows.sort((a, b) => a.r - b.r || a.t.length - b.t.length); }
    html = e => `<li><button class="row" data-lex="${lexicon().indexOf(e)}"><b lang="${e.k === 'l' ? 'la' : 'en'}">${esc(e.t)}</b><span>${esc(e.tr)}</span><small class="kind${(kinds[e.k] || kinds.t)[1]}">${(kinds[e.k] || kinds.t)[0]}</small></button><button class="ib" data-say="${esc(e.t)}" aria-label="${esc(e.t)} dinle">${Icon('sound', 20)}</button></li>`;
  } else {
    rows = (window.MedRoots || []).filter(r => (st.field === 'Tümü' || r.field === st.field) && (!q || low([...r.forms, r.tr, ...r.ex.flat()].join(' ')).includes(q)));
    html = r => `<li class="rootrow"><div class="rootk"><b lang="en">${esc(r.forms.join(', '))}</b><span>${esc(r.tr)}</span><small>${esc(r.kind)}, ${esc(r.from)}</small></div><p>${r.ex.map(([w, m]) => `<span><b lang="en">${esc(w)}</b> ${esc(m)}</span>`).join('')}</p></li>`;
  }
  c.textContent = rows.length + (st.tab === 'kokler' ? ' kök' : st.tab === 'tip' ? ' madde' : ' kelime');
  l.innerHTML = rows.length ? `<ul>${rows.slice(0, st.shown).map(html).join('')}</ul>${rows.length > st.shown ? '<button class="btn" data-more style="margin-top:20px">Daha fazla göster</button>' : ''}` : `<div class="empty"><p>“${esc(st.q)}” için sonuç yok.</p></div>`;
}
const asCard = e => ({ ...Srs.make({ id: 'x', t: e.t, cat: { a: 'abbr', l: 'latin', d: 'drug' }[e.k] || 'term', ipa: '', gen: e.tr, ctx: e.tr, note: e.exp, parts: [], s: '' }, { id: 'sozluk', title: 'Tıp sözlüğü', sentences: [], terms: [] }, Date.now()) });
function click(ev) {
  const b = ev.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.say) Shell.say(d.say, { lang: 'en' }); else if ('more' in d) { st.shown += 120; paint(); }
  else if ('anki' in d) Shell.save('medlex-anki.txt', Srs.tsv(Words.all()));
  else if (d.card) wordDialog(d.card);
  else if (d.lex) {
    const e = lexicon()[d.lex], has = () => { const c = Words.get(e.t); return c && !c.known; };
    Shell.dialog(`<div class="hd"><h2 class="word" lang="en">${esc(e.t)}</h2><button class="ib" data-say aria-label="Dinle">${Icon('sound')}</button><button class="ib" data-close aria-label="Kapat">${Icon('close')}</button></div>
      <p class="mean">${esc(e.tr)}</p><p class="muted">${esc(e.exp)}</p>${e.alias.length ? `<p class="small muted" style="margin-top:14px">Diğer biçimleri: <span lang="en">${esc(e.alias.join(', '))}</span></p>` : ''}<p class="small muted" style="margin-top:4px">${kinds[e.k]?.[0] || 'Terim'}${e.field ? ', ' + esc(e.field) : ''}</p>
      <div class="acts"><button class="btn main" data-add>${has() ? 'Sözlüğümden çıkar' : 'Sözlüğüme ekle'}</button></div>`, { label: e.t, onOpen(el) { el.querySelector('[data-say]').onclick = () => Shell.say(e.t, { lang: 'en' }); el.querySelector('[data-add]').onclick = x => { Words.toggleSave(e.t, () => asCard(e)); x.target.textContent = has() ? 'Sözlüğümden çıkar' : 'Sözlüğüme ekle'; }; } });
  }
}
function wordDialog(k) {
  const c = Store.get('card', k); if (!c) return; const kin = Words.kin(c.parts, c.t);
  Shell.dialog(`<div class="hd"><h2 class="word" lang="en">${esc(c.t)}</h2><button class="ib" data-say aria-label="Dinle">${Icon('sound')}</button><button class="ib" data-close aria-label="Kapat">${Icon('close')}</button></div>
    ${c.ipa ? `<p class="muted">${esc(c.ipa)}</p>` : ''}<p class="mean">${esc(c.ctx || c.gen)}</p>${c.gen && c.gen !== c.ctx ? `<p class="muted">Genel anlamı: ${esc(c.gen)}</p>` : ''}${c.note ? `<p class="muted" style="margin-top:8px">${esc(c.note)}</p>` : ''}
    <div style="margin:18px 0">${Words.roots(c.parts)}</div>${kin ? `<p class="small muted">${esc(kin.root.forms[0])} (${esc(kin.root.tr)}) geçen başka terimler: ${kin.ex.map(([w, m]) => `<b lang="en">${esc(w)}</b> ${esc(m)}`).join(', ')}</p>` : ''}
    ${c.en ? `<blockquote class="quote"><p lang="en">${esc(c.en)}</p>${c.tr ? `<p class="muted">${esc(c.tr)}</p>` : ''}<footer>${c.book && Store.get('book', c.book) ? `<a href="#kitap-${esc(c.book)}">${esc(c.unitTitle)}, s. ${esc(pageName(c))}</a>` : esc(c.unitTitle)}</footer></blockquote>` : ''}
    <div class="acts"><button class="btn" data-edit>${Icon('edit', 20)}Düzenle</button><button class="btn bad" data-del>${Icon('trash', 20)}Çıkar</button></div>`, { label: c.t, onOpen(el) {
    el.querySelector('[data-say]').onclick = () => Shell.say(c.t, { lang: 'en' });
    el.querySelector('[data-del]').onclick = () => { el.close(); Store.del('card', k); Shell.toast('Sözlüğünden çıkarıldı.', { action: () => Store.put('card', k, c) }); };
    el.querySelector('[data-edit]').onclick = () => { el.close(); Shell.dialog(`<h2 class="t2">Kelimeyi düzenle</h2><form data-guard class="fm"><label class="f">Türkçesi<input id="wc" maxlength="200" required value="${esc(c.ctx || c.gen)}"></label><label class="f">Notun<textarea id="wn" rows="4" maxlength="600">${esc(c.note)}</textarea></label><div class="acts"><button class="btn main">Kaydet</button><button type="button" class="btn" data-close>Vazgeç</button></div></form>`, { label: 'Kelimeyi düzenle', onOpen(f) { f.querySelector('form').onsubmit = ev => { ev.preventDefault(); Store.put('card', k, { ...Store.get('card', k), ctx: f.querySelector('#wc').value.trim(), note: f.querySelector('#wn').value.trim() }); f.close(); }; } }); };
  } });
}
Shell.on('sozluk', { show: frame });
Store.on(e => { if (Shell.view === 'sozluk' && st.tab === 'kelimelerim' && (e.type === 'card' || e.kind === 'load')) paint(); });
}
