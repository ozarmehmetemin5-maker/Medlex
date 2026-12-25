/* The reader's words: one card per term, shared by the book reader, the reading units, the dictionary and the review. */
{
const esc = v => Shell.esc(v);
const all = () => Store.all('card'), map = () => new Map(all().map(c => [c.k, c])), get = t => Store.get('card', Srs.key(t));
const cats = { term: 'Tıbbi terim', phrase: 'Akademik kalıp', abbr: 'Kısaltma', latin: 'Latince', drug: 'İlaç' };
const Words = {
  all, map, get, cats,
  save(card) { Store.put('card', card.k, card); },
  toggleSave(t, make) { const old = get(t); if (old && !old.known) { Store.del('card', old.k); Shell.toast('Sözlüğünden çıkarıldı.', { action: () => Store.put('card', old.k, old) }); return false; } const c = make(); Store.put('card', c.k, { ...c, saved: true }); Shell.toast('Sözlüğüne eklendi.'); return true; },
  toggleKnown(t, make) { const old = get(t); if (old?.known) old.saved === false ? Store.del('card', old.k) : Store.put('card', old.k, { ...old, known: false }); else { const c = old || { ...make(), saved: false }; Store.put('card', c.k, { ...c, known: true }); } return !old?.known; },
  queue: () => Srs.queue(all(), Date.now(), { newLimit: 20 }),
  roots: parts => parts?.length ? `<div class="roots">${parts.map(([p, m]) => `<div><b lang="en">${esc(p)}</b><span>${esc(m)}</span></div>`).join('')}</div>` : '',
  kin(parts, t) { const found = (parts || []).map(([p]) => window.findRoot?.(p)).filter(Boolean), r = found.find(x => x.kind === 'kök') || found[0], ex = r?.ex?.filter(([w]) => Srs.key(w) !== Srs.key(t)).slice(0, 4); return ex?.length ? { root: r, ex } : null; },
  badge() { const n = Words.queue().length, b = document.getElementById('due'); b.hidden = !n; b.textContent = n; b.setAttribute('aria-label', n + ' kart bekliyor'); }
};
window.Words = Words;
Store.on(e => { if (e.kind === 'load' || e.type === 'card') Words.badge(); });
}
