/* MEDLEX server. No packages needed: node server.js
   Serves the site in public/, keeps shared books and each reader's own records, signs people in with Google,
   and passes translation requests on to Gemini so that the key never reaches the browser. */
'use strict';
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib'), crypto = require('node:crypto'), { pipeline } = require('node:stream/promises'), { Transform } = require('node:stream');
const { DiskStore } = require('./depo.js');

const env = process.env, PUBLIC = path.join(__dirname, 'public'), DATA = env.DATA_DIR || path.join(__dirname, 'veri');
const store = new DiskStore(DATA);
const CLIENT = (env.GOOGLE_CLIENT_ID || '').trim(), ADMINS = new Set((env.ADMIN_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean));
const KEY = (env.GEMINI_API_KEY || '').trim(), MODEL = env.GEMINI_MODEL || 'gemini-3.8-flash', GEMINI = env.GEMINI_URL || 'https://generativelanguage.googleapis.com';
const num = (v, d) => Number(v) > 0 ? Number(v) : d;
const FILE_MAX = 32 * 1024 * 1024, DOC_MAX = 256 * 1024, FILES_MAX = 100000, DEPOT = num(env.DEPO_GB, 20) * 1024 ** 3, DAILY = num(env.YZ_GUNLUK, 150), OWN_MAX = num(env.KULLANICI_MB, 50) * 1024 ** 2;
const SECRET = env.SESSION_SECRET || (() => { const f = path.join(DATA, 'oturum-anahtari'); try { return fs.readFileSync(f, 'utf8'); } catch { const s = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(f, s, { mode: 0o600 }); return s; } })();

class Refused extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }
const no = (status, code) => { throw new Refused(status, code); };

/* ---------- who is asking ---------- */
const sign = s => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');
const seal = o => { const s = Buffer.from(JSON.stringify(o)).toString('base64url'); return s + '.' + sign(s); };
function unseal(t) {
  const [s, m] = String(t || '').split('.'); if (!s || !m) return null; const a = Buffer.from(sign(s)), b = Buffer.from(m);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { const o = JSON.parse(Buffer.from(s, 'base64url')); return o.exp > Date.now() ? o : null; } catch { return null; }
}
const cookie = (req, name) => (req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(name + '='))?.slice(name.length + 1);
const isLocal = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) && !req.headers['x-forwarded-for'] && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host || '');
function person(req) {
  const o = unseal(cookie(req, 'medlex')); if (o && CLIENT) return { id: o.id, name: o.name, admin: ADMINS.has(o.email) };
  return !CLIENT && isLocal(req) ? { id: 'yerel', name: 'Bu bilgisayar', admin: true } : null; // without Google sign-in only this very computer may write
}
const setCookie = (req, value, age) => {
  const https = req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted, frame = env.CEREZ_IFRAME === '1';
  return `medlex=${value}; Path=/; HttpOnly; Max-Age=${age}; ${frame ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax' + (https ? '; Secure' : '')}`;
};
let certs = { keys: [], until: 0 };
async function googleKeys() {
  if (certs.until < Date.now()) { const r = await fetch('https://www.googleapis.com/oauth2/v3/certs'); if (!r.ok) no(502, 'upstream_error'); certs = { keys: (await r.json()).keys, until: Date.now() + 3600e3 }; }
  return certs.keys;
}
function verify(token, keys, client, now = Date.now()) { // a Google ID token; returns its claims or null
  try {
    const [h, p, s] = String(token).split('.'), head = JSON.parse(Buffer.from(h, 'base64url')), c = JSON.parse(Buffer.from(p, 'base64url')), jwk = keys.find(k => k.kid === head.kid);
    if (head.alg !== 'RS256' || !jwk || !crypto.verify('RSA-SHA256', Buffer.from(h + '.' + p), crypto.createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(s, 'base64url'))) return null;
    return client && c.aud === client && ['accounts.google.com', 'https://accounts.google.com'].includes(c.iss) && c.exp * 1000 > now && c.email_verified === true && /^\d+$/.test(c.sub) ? c : null;
  } catch { return null; }
}

/* ---------- who may do what: the same rules as in the claude.ai edition ---------- */
function allow(me, p, write) {
  const own = /^data\/users\/([^/]+)(\/|$)/.exec(p); if (own) return !!me && own[1] === me.id;
  const top = p.split('/')[0]; if (top === 'catalog' || top === 'shelves') return write ? !!me?.admin : true;
  return top === 'drafts' ? !!me?.admin : false;
}
const goodPath = (p, even) => typeof p === 'string' && p.length < 700 && /^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/.test(p) && (p.split('/').length % 2 === 0) === even;

/* ---------- small helpers ---------- */
async function body(req, max) { const a = []; let n = 0; for await (const c of req) { n += c.length; if (n > max) no(413, 'too_large'); a.push(c); } return Buffer.concat(a); }
const json = async (req, max) => { try { return JSON.parse(await body(req, max)); } catch (e) { if (e instanceof Refused) throw e; no(400, 'invalid_argument'); } };
const send = (res, status, o, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); res.end(JSON.stringify(o)); };

/* ---------- requests ---------- */
const TYPES = { 'application/pdf': b => b.subarray(0, 1024).includes('%PDF-'), 'image/jpeg': b => b[0] === 0xff && b[1] === 0xd8, 'image/png': b => b.subarray(1, 4).toString() === 'PNG', 'image/webp': b => b.subarray(8, 12).toString() === 'WEBP', 'text/plain': b => !b.includes(0) };
const usage = async () => { const f = await store.files(); return { files: f.length, bytes: f.reduce((s, x) => s + x.size, 0), maxFiles: FILES_MAX, maxBytes: DEPOT }; };
const api = {
  async ben(req, res, me) { send(res, 200, { id: me?.id || null, ad: me?.name || '', admin: !!me?.admin, giris: CLIENT || null, yz: !!KEY }); },
  async giris(req, res) {
    if (!CLIENT) no(400, 'not_granted'); const { token } = await json(req, 16384), c = verify(token, await googleKeys(), CLIENT); if (!c) no(401, 'not_granted');
    send(res, 200, {}, { 'Set-Cookie': setCookie(req, seal({ id: 'g' + c.sub, email: c.email.toLowerCase(), name: String(c.name || c.email).slice(0, 80), exp: Date.now() + 30 * 864e5 }), 30 * 86400) });
  },
  async cikis(req, res) { send(res, 200, {}, { 'Set-Cookie': setCookie(req, '', 0) }); },
  async db(req, res, me) {
    const { op, path: p, v } = await json(req, DOC_MAX * 2), write = op === 'set' || op === 'del';
    if (!['get', 'list', 'set', 'del'].includes(op) || !goodPath(p, op !== 'list')) no(400, 'invalid_argument'); if (!allow(me, p, write)) no(403, 'permission_denied');
    if (op === 'get') return send(res, 200, { v: await store.get(p) ?? null }); if (op === 'list') return send(res, 200, { docs: await store.list(p) });
    if (op === 'del') { await store.del(p); return send(res, 200, {}); }
    if (!v || typeof v !== 'object' || Array.isArray(v)) no(400, 'invalid_argument'); const size = Buffer.byteLength(JSON.stringify(v)); if (size > DOC_MAX) no(413, 'too_large');
    if (p.startsWith('data/users/') && await store.used('data/users/' + me.id) + size > OWN_MAX) no(507, 'quota_exceeded');
    await store.set(p, v); send(res, 200, {});
  },
  async yukle(req, res, me) {
    if (!me?.admin) no(403, 'not_granted'); const type = String(req.headers['content-type'] || '').split(';')[0], good = TYPES[type]; if (!good) no(400, 'unsupported_type');
    const u = await usage(), room = u.files < u.maxFiles ? u.maxBytes - u.bytes : 0, temp = store.tempPath(); let n = 0, first = null;
    const watch = new Transform({ transform(c, _, next) { first ??= c; n += c.length; next(n > FILE_MAX ? new Refused(413, 'too_large') : n > room ? new Refused(507, 'quota_or_state') : null, c); } });
    try { await pipeline(req, watch, fs.createWriteStream(temp)); if (!n || !good(first)) no(400, 'unsupported_type'); const id = await store.putFile(temp, type, n); send(res, 200, { id, url: '/_blob/' + id, sizeBytes: n, contentType: type }); }
    catch (e) { fs.rmSync(temp, { force: true }); throw e; }
  },
  async dosyalar(req, res, me) {
    if (!me?.admin) no(403, 'not_granted'); const { op, id } = await json(req, 4096);
    if (op === 'del') { await store.delFile(String(id)); return send(res, 200, {}); }
    send(res, 200, { assets: (await store.files()).map(f => ({ id: f.id, url: '/_blob/' + f.id, contentType: f.type, sizeBytes: f.size, createdAt: f.created })), usage: await usage() });
  },
  yz: askGemini
};

/* ---------- Gemini ---------- */
const busy = new Map();
async function askGemini(req, res, me) { // answers line by line: {t: text}* then {end, truncated} or {error}
  if (!KEY) no(503, 'capability_disabled'); if (!me) no(401, 'not_granted');
  const { prompt, images = [], json: asJson } = await json(req, 28 * 1024 * 1024);
  if (typeof prompt !== 'string' || !prompt.trim() || Buffer.byteLength(prompt) > 260 * 1024) no(400, 'prompt_too_large');
  if (!Array.isArray(images) || images.length > 8 || images.some(i => !/^image\/(jpeg|png|webp)$/.test(i?.type) || typeof i.data !== 'string')) no(400, 'image_rejected');
  if ((busy.get(me.id) || 0) >= 3) no(429, 'queue_overflow');
  const day = new Date().toISOString().slice(0, 10), at = 'sayac/' + me.id, had = await store.get(at), n = had?.day === day ? had.n : 0; if (n >= DAILY) no(429, 'usage_limit');
  busy.set(me.id, (busy.get(me.id) || 0) + 1); const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 300e3); res.on('close', () => stop.abort());
  const line = o => { if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(o) + '\n'); };
  try {
    await store.set(at, { day, n: n + 1 });
    const r = await fetch(`${GEMINI}/v1beta/models/${encodeURIComponent(MODEL)}:streamGenerateContent?alt=sse`, { method: 'POST', signal: stop.signal, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [...images.map(i => ({ inlineData: { mimeType: i.type, data: i.data } })), { text: prompt }] }], generationConfig: { maxOutputTokens: 65536, ...(asJson && { responseMimeType: 'application/json' }) } }) });
    if (!r.ok) { console.error('Gemini', r.status, (await r.text()).slice(0, 500)); no(r.status === 429 ? 429 : 502, r.status === 429 ? 'rate_limited' : 'upstream_error'); }
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    let rest = '', reason = '', blocked = false; const dec = new TextDecoder();
    const event = l => { if (!l.startsWith('data:')) return; const e = JSON.parse(l.slice(5)); if (e.promptFeedback?.blockReason) blocked = true; const c = e.candidates?.[0]; if (c?.finishReason) reason = c.finishReason; const t = (c?.content?.parts || []).filter(x => !x.thought && x.text).map(x => x.text).join(''); if (t) line({ t }); };
    for await (const c of r.body) { rest += dec.decode(c, { stream: true }); const all = rest.split(/\r?\n/); rest = all.pop(); all.forEach(event); } if (rest.trim()) event(rest.trim());
    if (blocked || (reason && !['STOP', 'MAX_TOKENS'].includes(reason))) line({ error: 'refused' }); else if (!reason) line({ error: 'upstream_error' }); else line({ end: true, truncated: reason === 'MAX_TOKENS' }); res.end();
  } catch (e) { if (!res.headersSent) throw e instanceof Refused ? e : new Refused(502, 'upstream_error'); line({ error: 'upstream_error' }); res.end(); }
  finally { clearTimeout(timer); const k = busy.get(me.id) - 1; k > 0 ? busy.set(me.id, k) : busy.delete(me.id); }
}

/* ---------- files of the site ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.woff': 'font/woff', '.webp': 'image/webp', '.pdf': 'application/pdf' };
const CSP = "default-src 'self'; script-src 'self' blob: 'wasm-unsafe-eval' https://accounts.google.com/gsi/client; worker-src 'self' blob:; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; img-src 'self' blob: data: https:; font-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self' blob: data: https://accounts.google.com/gsi/; frame-src blob: https://accounts.google.com/gsi/; object-src 'none'; base-uri 'none'; form-action 'self'";
const made = new Map(); // file -> {tag, raw, gz}
function site(req, res, p) {
  const f = path.join(PUBLIC, p === '/' ? 'index.html' : p); if (!f.startsWith(PUBLIC + path.sep)) no(404, 'not_found');
  let st; try { st = fs.statSync(f); } catch { no(404, 'not_found'); } if (!st.isFile()) no(404, 'not_found');
  const tag = `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"`, ext = path.extname(f); let m = made.get(f);
  if (m?.tag !== tag) { const raw = fs.readFileSync(f); m = { tag, raw, gz: /\.(html|js|css|json|txt)$/.test(ext) ? zlib.gzipSync(raw) : null }; made.set(f, m); }
  const gz = m.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || ''), out = gz ? m.gz : m.raw;
  const head = { 'Content-Type': MIME[ext] || 'application/octet-stream', ETag: tag, 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding', ...(ext === '.html' && { 'Content-Security-Policy': CSP }) };
  if (req.headers['if-none-match'] === tag) { res.writeHead(304, head); return res.end(); }
  res.writeHead(200, { ...head, ...(gz && { 'Content-Encoding': 'gzip' }), 'Content-Length': out.length }); res.end(req.method === 'HEAD' ? undefined : out);
}
async function blob(req, res, id) {
  const b = await store.file(id); if (!b) no(404, 'not_found');
  res.writeHead(200, { 'Content-Type': b.type, 'Content-Length': b.size, 'Cache-Control': 'private, max-age=31536000, immutable' }); if (req.method === 'HEAD') return res.end(); await pipeline(fs.createReadStream(b.path), res).catch(() => { });
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  try {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.startsWith('/api/')) {
      const name = p.slice(5), run = Object.hasOwn(api, name) ? api[name] : no(404, 'not_found');
      if (req.method !== 'POST' || req.headers['x-medlex'] !== '1') no(405, 'invalid_argument'); // the header keeps other sites from acting in a reader's name
      return await run(req, res, person(req));
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') no(405, 'invalid_argument');
    return p.startsWith('/_blob/') ? await blob(req, res, p.slice(7)) : site(req, res, p);
  } catch (e) {
    if (!(e instanceof Refused) && e?.code !== 'ERR_STREAM_PREMATURE_CLOSE' && !(e instanceof URIError)) console.error(e);
    if (res.headersSent || res.destroyed) return res.destroy(); send(res, e instanceof Refused ? e.status : e instanceof URIError ? 400 : 500, { code: e instanceof Refused ? e.code : 'unavailable' }, { Connection: 'close' });
  }
});
server.requestTimeout = 600e3;
if (require.main === module) server.listen(num(env.PORT, 3000), env.HOST || '0.0.0.0', () => {
  console.log(`MEDLEX açık: http://localhost:${server.address().port}`);
  console.log(`Gemini: ${KEY ? MODEL : 'kapalı (GEMINI_API_KEY yok)'} | Google ile giriş: ${CLIENT ? 'açık' : 'kapalı, yalnız bu bilgisayar yönetici'} | Yönetici: ${ADMINS.size}`);
});
module.exports = { server, verify, allow, goodPath };
