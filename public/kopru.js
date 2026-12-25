/* MEDLEX bridge. The site was written for claude.ai and asks for its services through window.claude.use(name).
   This file answers the same calls from MEDLEX's own server: db, user, assets, sample (Gemini) and downloads.
   Voice (tts) is left out on purpose: the site then uses the browser's own voices. */
(() => {
'use strict';
const post = async (name, body, { type, signal } = {}) => {
  let r; try { r = await fetch('/api/' + name, { method: 'POST', signal, headers: { 'X-Medlex': '1', 'Content-Type': type || 'application/json' }, body: type ? body : JSON.stringify(body || {}) }); }
  catch (e) { if (e?.name === 'AbortError') throw e; throw { code: 'upstream_error', message: 'network' }; }
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw j.code === 'usage_limit' ? { code: 'rate_limited', reason: 'usage_limit' } : { code: j.code || 'unavailable', message: 'http ' + r.status }; }
  return r;
};
const call = async (...a) => (await post(...a)).json();
const me = call('ben').catch(() => ({ id: null, admin: false, giris: null, yz: false }));

/* ---------- records ---------- */
const snap = (id, v) => ({ id, exists: v != null, data: () => v == null ? undefined : structuredClone(v), metadata: { fromCache: false } });
const watchers = new Set(), touched = p => { for (const w of watchers) if (p === w.path || p.startsWith(w.path + '/')) w.look(); };
function live(path, read, tell, failed) { // what others change arrives within 20 seconds, what this tab changes at once
  let was = null, on = true, run = Promise.resolve();
  const look = () => run = run.then(async () => { if (!on) return; try { const s = await read(), k = JSON.stringify(s.docs ? s.docs.map(d => [d.id, d.data()]) : [s.data()]); if (on && k !== was) { was = k; tell(s); } } catch (e) { if (was === null) { off(); failed?.(e); } } });
  const w = { path, look }, timer = setInterval(() => { if (!document.hidden) look(); }, 20000), off = () => { on = false; clearInterval(timer); watchers.delete(w); };
  watchers.add(w); look(); return off;
}
const doc = path => { const d = { id: path.split('/').pop(), path, collection: n => collection(path + '/' + n), get: async () => snap(d.id, (await call('db', { op: 'get', path })).v),
  set: async v => { await call('db', { op: 'set', path, v }); touched(path); }, delete: async () => { await call('db', { op: 'del', path }); touched(path); }, onSnapshot: (f, e) => live(path, d.get, f, e) }; return d; };
const collection = path => { const c = { path, doc: id => doc(path + '/' + id), get: async () => ({ docs: (await call('db', { op: 'list', path })).docs.map(([i, v]) => snap(i, v)), metadata: { fromCache: false } }), onSnapshot: (f, e) => live(path, c.get, f, e) }; return c; };

/* ---------- Gemini ---------- */
const base64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => no({ code: 'image_rejected' }); r.readAsDataURL(blob); });
async function ask(prompt, { onText, signal, images = [] } = {}, json = false) {
  const pics = await Promise.all([...images].map(async b => ({ type: b.type, data: await base64(b) })));
  const r = await post('yz', { prompt, images: pics, json }, { signal }), reader = r.body.getReader(), dec = new TextDecoder(); let rest = '', text = '', end = null;
  const line = l => { if (!l.trim()) return; const e = JSON.parse(l); if (e.t) { text += e.t; onText?.({ text, delta: e.t }); } if (e.error) throw { code: e.error, text }; if (e.end) end = e; };
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; rest += dec.decode(value, { stream: true }); const all = rest.split('\n'); rest = all.pop(); all.forEach(line); } line(rest); }
  catch (e) { if (e?.name === 'AbortError' || e?.code) throw e; throw { code: 'upstream_error', text }; }
  if (!end) throw { code: 'upstream_error', text }; if (!text.trim()) throw { code: 'empty_completion' }; return { text, truncated: end.truncated };
}
const sample = (prompt, options) => ask(prompt, options);
sample.json = async (prompt, options) => { const { text, truncated } = await ask(prompt, options, true); try { return JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { throw { code: truncated ? 'truncated' : 'invalid_json', text }; } };
sample.limits = async () => ({ images: true });

const services = {
  db: async () => ({ doc, collection }),
  user: async () => { const m = await me; return { id: async () => m.id, isOwner: async () => m.admin, canEdit: async () => m.admin, can: async n => n === 'data.write' ? !!m.id : m.admin }; },
  assets: async () => (await me).admin ? { upload: (b, o) => call('yukle', b, { type: o?.type || b.type }), delete: id => call('dosyalar', { op: 'del', id }), list: () => call('dosyalar', { op: 'list' }) } : null,
  sample: async () => { const m = await me; return m.yz && m.id ? sample : null; },
  downloads: async () => ({ save: async ({ filename, data }) => { const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: 'text/plain;charset=utf-8' })), a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); } })
};
window.claude = { use: async name => services[name] ? services[name]() : null };

/* ---------- signing in: shown only when the server has a Google client ---------- */
me.then(m => {
  if (!m.giris) return;
  const start = () => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'kp-hesap'; b.textContent = m.id ? (m.ad.trim()[0] || 'H').toLocaleUpperCase('tr') : 'Giriş yap'; if (m.id) { b.classList.add('in'); b.setAttribute('aria-label', 'Hesabım: ' + m.ad); }
    const d = document.createElement('dialog'); d.className = 'kp-kutu'; d.setAttribute('aria-labelledby', 'kpBas');
    d.innerHTML = '<h2 class="t2" id="kpBas"></h2><p class="muted"></p><div class="kp-google"></div><p class="msg" role="alert"></p><div class="kp-son"><button type="button" class="btn" data-cik hidden>Çıkış yap</button><button type="button" class="btn quiet" data-kapat>Kapat</button></div>';
    const $ = s => d.querySelector(s); $('h2').textContent = m.id ? m.ad : 'MEDLEX’e gir'; $('p.muted').textContent = m.id ? 'Notların, ilerlemen ve çevirilerin bu hesapta saklanıyor.' : 'Google hesabınla girince çeviri açılır; notların ve ilerlemen her cihazında görünür.';
    document.body.append(b, d); $('[data-kapat]').onclick = () => d.close(); $('[data-cik]').hidden = !m.id;
    $('[data-cik]').onclick = async () => { try { await post('cikis'); location.reload(); } catch { $('.msg').textContent = 'Çıkış yapılamadı. Bağlantını denetleyip yeniden dene.'; } };
    let loaded = false; b.onclick = () => {
      d.showModal(); if (m.id || loaded) return; loaded = true; const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.onerror = () => { loaded = false; s.remove(); $('.msg').textContent = 'Google girişi yüklenemedi. Bağlantını denetleyip yeniden dene.'; };
      s.onload = () => { google.accounts.id.initialize({ client_id: m.giris, callback: async r => { try { await post('giris', { token: r.credential }); location.reload(); } catch { $('.msg').textContent = 'Giriş yapılamadı. Yeniden dene.'; } } }); google.accounts.id.renderButton($('.kp-google'), { theme: 'outline', size: 'large', text: 'signin_with', locale: 'tr' }); }; document.head.append(s);
    };
  };
  document.readyState === 'loading' ? addEventListener('DOMContentLoaded', start) : start();
});
})();
