/* MEDLEX shell: routing, dialogs, voice, capabilities. Views register themselves with Shell.on(name, {show, hide}). */
{
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const calm = () => matchMedia('(prefers-reduced-motion:reduce)').matches;
const views = {}, caps = { sample: null, tts: null, downloads: null, images: false, seen: false }, capFns = new Set();
let current = null;

/* ---------- routes ---------- */
const routes = { ortak: 'ortak', kitaplik: 'kitaplik', okumalar: 'okumalar', sozluk: 'sozluk', tekrar: 'tekrar', oku: 'okumalar', defter: 'tekrar', ekle: 'okumalar' };
const home = () => window.Store?.all('book').some(b => !b.shared) ? 'kitaplik' : 'ortak'; // the shared shelves greet a reader without own books
function parse() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (h.startsWith('kitap-')) return { view: 'okuma', param: h.slice(6) };
  const [name, ...rest] = h.split('-');
  return { view: routes[name] || home(), param: rest.join('-') || (['oku', 'ekle'].includes(name) ? name : '') };
}
function show() {
  const to = parse();
  if (!views[to.view]) return;
  const swap = () => {
    const from = current; current = to.view;
    if (from && from !== to.view) views[from]?.hide?.();
    document.querySelectorAll('.view').forEach(v => v.hidden = v.id !== 'v-' + to.view);
    document.body.classList.toggle('reading', to.view === 'okuma');
    document.querySelectorAll('.rail a.go').forEach(a => a.dataset.view === to.view ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
    if (from !== to.view) scrollTo(0, 0);
    return views[to.view].show?.(to.param);
  };
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  if (current && current !== to.view && document.startViewTransition && !calm()) document.startViewTransition(swap); else swap();
}
const go = hash => { const h = '#' + String(hash).replace(/^#/, ''); location.hash === h ? show() : location.hash = h; };
addEventListener('hashchange', show);

/* ---------- small layers ---------- */
let toastTimer;
function toast(text, { action, label = 'Geri al', ms } = {}) {
  const t = $('toast'); t.textContent = text;
  if (action) { const b = document.createElement('button'); b.textContent = label; b.onclick = () => { t.textContent = ''; action(); }; t.append(b); }
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.textContent = '', ms || (action ? 9000 : 4000));
}
function dialog(html, { onOpen, label, wide } = {}) {
  const d = document.createElement('dialog'), back = document.activeElement;
  if (label) d.setAttribute('aria-label', label); if (wide) d.style.width = 'min(920px,calc(100vw - 24px))';
  d.innerHTML = `<div class="in">${html}</div>`; document.body.append(d);
  let dirty = false; d.addEventListener('input', () => dirty = !!d.querySelector('form[data-guard]'));
  d.addEventListener('cancel', e => { if (dirty) { e.preventDefault(); toast('Kaydetmediğin değişiklikler var.', { action: () => d.close(), label: 'Yine de kapat' }); } });
  d.addEventListener('click', e => { if ((e.target === d && !dirty) || e.target.closest('[data-close]')) d.close(); });
  d.addEventListener('close', () => { d.remove(); if (back?.isConnected) back.focus({ preventScroll: true }); });
  d.showModal(); onOpen?.(d); return { el: d, close: () => d.close() };
}
const confirm = ({ title, text = '', yes = 'Tamam', no = 'Vazgeç', bad = false }) => new Promise(ok => {
  let answer = false;
  dialog(`<h2 class="t2">${esc(title)}</h2>${text ? `<p class="muted" style="margin-top:10px">${esc(text)}</p>` : ''}<div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:24px"><button class="btn main" data-yes ${bad ? 'style="background:#a81f2d;border-color:#a81f2d"' : ''}>${esc(yes)}</button><button class="btn" data-close>${esc(no)}</button></div>`,
    { label: title, onOpen(d) { d.querySelector('[data-yes]').onclick = () => { answer = true; d.close(); }; d.addEventListener('close', () => ok(answer)); } });
});
let openMenu = null;
function menu(anchor, items) {
  if (openMenu) { const same = openMenu.anchor === anchor; openMenu.close(); if (same) return; }
  const m = document.createElement('div'); m.className = 'menu'; m.setAttribute('role', 'menu');
  for (const it of items.filter(Boolean)) { const b = document.createElement('button'); b.setAttribute('role', 'menuitem'); b.innerHTML = (it.icon ? Icon(it.icon, 20) : '') + `<span>${esc(it.label)}</span>`; if (it.bad) b.style.color = 'var(--bad)'; if (it.on) b.insertAdjacentHTML('beforeend', `<span style="margin-left:auto">${Icon('check', 18)}</span>`); b.onclick = () => { close(); anchor.focus({ preventScroll: true }); it.run(); }; m.append(b); }
  const host = anchor.closest('dialog') || document.body; host.append(m);
  const r = anchor.getBoundingClientRect(), w = m.offsetWidth, h = m.offsetHeight, hr = host === document.body ? { left: -scrollX, top: -scrollY } : host.getBoundingClientRect();
  const left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w)), top = r.bottom + h + 12 > innerHeight && r.top > h ? r.top - h - 6 : r.bottom + 6;
  m.style.left = left - hr.left + (host.scrollLeft || 0) + 'px'; m.style.top = top - hr.top + (host.scrollTop || 0) + 'px'; anchor.setAttribute('aria-expanded', 'true');
  const out = e => { if (!m.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) close(); };
  const keys = e => { const all = [...m.children], i = all.indexOf(document.activeElement); if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); anchor.focus(); } else if (/Arrow(Down|Up)/.test(e.key)) { e.preventDefault(); all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length].focus(); } else if (e.key === 'Tab') close(); };
  function close() { m.remove(); anchor.setAttribute('aria-expanded', 'false'); removeEventListener('pointerdown', out, true); m.removeEventListener('keydown', keys); openMenu = null; }
  setTimeout(() => addEventListener('pointerdown', out, true)); m.addEventListener('keydown', keys); m.firstChild?.focus({ preventScroll: true }); openMenu = { anchor, close };
}

/* ---------- voice ---------- */
const quiet = ['stopped', 'viewer_stopped', 'cancelled', 'replaced'];
async function speak(text, { rate = 1, lang } = {}) { // rejects with {code}
  if (caps.tts) return caps.tts.speak(String(text).slice(0, 1900), lang ? { rate, language: lang } : { rate });
  if (!window.speechSynthesis) throw { code: 'none' };
  await new Promise((ok, no) => {
    const u = new SpeechSynthesisUtterance(text); u.lang = lang === 'tr' ? 'tr-TR' : 'en-US'; u.rate = rate; u.onend = ok; u.onerror = e => no({ code: /cancel|interrupt/.test(e.error) ? 'stopped' : 'none' });
    speechSynthesis.cancel(); speechSynthesis.speak(u); setTimeout(() => { if (!speechSynthesis.speaking && !speechSynthesis.pending) no({ code: 'none' }); }, 2500);
  });
}
const voiceError = e => { if (!quiet.includes(e?.code)) toast({ rate_limited: 'Ses sınırına ulaşıldı. Biraz sonra yeniden dene.', busy: 'Dikte açıkken ses çalınamaz.', not_granted: 'Ses bu sayfa için kapalı.' }[e?.code] || 'Ses bu cihazda çalınamadı.'); };
const say = (text, opt) => speak(text, opt).catch(voiceError);
const stopSay = () => { try { caps.tts?.stop(); } catch { } try { window.speechSynthesis?.cancel(); } catch { } };

/* ---------- files ---------- */
async function save(filename, data) {
  if (caps.downloads) try { await caps.downloads.save({ filename, data }); return true; } catch (e) { if (/cancel|declin|denied/.test(e?.code || '')) return false; }
  if (typeof data === 'string') try { await navigator.clipboard.writeText(data); toast('Dosya indirilemedi; içerik panoya kopyalandı.'); return true; } catch { }
  toast('Bu görünümde dosya kaydedilemiyor.'); return false;
}

/* ---------- light markdown; the text is escaped before anything else ---------- */
function inline(s) {
  return esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[\s(])\*(?!\s)([^*]+?)\*(?=[\s).,;:]|$)/g, '$1<em>$2</em>')
    .replace(/\[s\.\s*([\d\s,;–-]+)\]/g, (_, list) => list.split(/[,;]/).map(x => x.trim()).filter(Boolean).map(x => `<button class="cite" data-page="${parseInt(x, 10)}">s. ${x}</button>`).join(' '));
}
function md(text) {
  const out = [], lines = String(text ?? '').replace(/\r/g, '').split('\n'); let list = null, para = [];
  const flush = () => { if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`); para = []; if (list) out.push(`</${list}>`); list = null; };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], h = l.match(/^\s*(#{1,4})\s+(.*)/), b = l.match(/^\s*(?:[-*•])\s+(.*)/), n = l.match(/^\s*\d+[.)]\s+(.*)/);
    if (/^\s*\|.*\|\s*$/.test(l)) {
      flush(); const rows = []; while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++].trim().slice(1, -1).split('|').map(c => c.trim())); i--;
      const head = rows[1]?.every(c => /^:?-{2,}:?$/.test(c)) ? rows.splice(0, 2)[0] : null;
      out.push(`<div class="scroll"><table>${head ? `<thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead>` : ''}<tbody>${rows.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
    } else if (h) { flush(); const t = Math.min(4, h[1].length + 2); out.push(`<h${t}>${inline(h[2])}</h${t}>`); }
    else if (b || n) { const kind = b ? 'ul' : 'ol'; if (para.length || list !== kind) { flush(); out.push(`<${kind}>`); list = kind; } out.push(`<li>${inline((b || n)[1])}</li>`); }
    else if (!l.trim()) flush(); else { if (list) flush(); para.push(l.trim()); }
  }
  flush(); return out.join('');
}

window.Shell = { go, on: (v, h) => { views[v] = h; }, get view() { return current; }, toast, dialog, confirm, menu, esc, md, speak, say, stopSay, voiceError, save, caps, calm, onCaps: fn => { capFns.add(fn); if (caps.seen) fn(caps); return () => capFns.delete(fn); } };

/* ---------- start ---------- */
window.Shell.start = async () => {
  document.querySelectorAll('[data-icon]').forEach(e => e.outerHTML = Icon(e.dataset.icon, +e.dataset.size || 24));
  document.querySelectorAll('[data-logo]').forEach(e => e.innerHTML = Logo(38));
  Store.on(e => { if (e.kind === 'problem') toast(e.message, { ms: 8000 }); });
  await Store.ready; show();
  const use = async n => { try { return await window.claude?.use?.(n) || null; } catch { return null; } };
  const settle = () => { caps.seen = true; for (const f of capFns) f(caps); };
  use('sample').then(async s => { caps.sample = s; caps.images = !!(await s?.limits?.().catch(() => null))?.images; window.MedAI?.init({ sample: s, images: caps.images }); settle(); });
  use('tts').then(t => { caps.tts = t; if (caps.seen) settle(); }); use('downloads').then(d => { caps.downloads = d; if (caps.seen) settle(); });
};
}
