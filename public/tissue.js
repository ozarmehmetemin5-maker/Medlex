/* MEDLEX tissue art: every branch gets its own hand-coded histology field, drawn in H&E colours.
   Tissue.paint(canvas, branch, seed) draws; Tissue.url(branch, seed, w, h) gives a cached blob URL. */
{
const TAU = Math.PI * 2;
const rng = s => { let a = 1779033703; for (const c of String(s)) a = Math.imul(a ^ c.charCodeAt(0), 3432918353), a = a << 13 | a >>> 19;
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
const C = { lumen: '#fff8fa', pale: '#fbdde7', eosin: '#f3a9c0', eosin2: '#e77fa3', deep: '#cf5684', rim: '#a83a72', hema: '#4b2c86', hema2: '#6a48a8', hema3: '#2f1a5c', lilac: '#c9b3e2' };

/* ---------- small geometry kit ---------- */
function kit(ctx, W, H, r) {
  const rnd = (a, b) => a + (b - a) * r(), pick = a => a[Math.floor(r() * a.length)];
  const fill = (c, a = 1) => { ctx.globalAlpha = a; ctx.fillStyle = c; ctx.fill(); ctx.globalAlpha = 1; };
  const line = (c, w, a = 1) => { ctx.globalAlpha = a; ctx.strokeStyle = c; ctx.lineWidth = w; ctx.stroke(); ctx.globalAlpha = 1; };
  const smooth = p => { // closed soft outline through points
    ctx.beginPath(); const n = p.length, m = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    ctx.moveTo(...m(p[n - 1], p[0])); for (let i = 0; i < n; i++) ctx.quadraticCurveTo(...p[i], ...m(p[i], p[(i + 1) % n])); ctx.closePath(); };
  const blob = (x, y, rx, ry = rx, rot = 0, wob = .12, n = 12) => { const o = rnd(0, 9), p = [];
    for (let i = 0; i < n; i++) { const t = i / n * TAU, k = 1 + wob * (Math.sin(t * 2 + o) * .6 + Math.sin(t * 3 + o * 2.3) * .5 + rnd(-.3, .3)), a = Math.cos(t) * rx * k, b = Math.sin(t) * ry * k;
      p.push([x + a * Math.cos(rot) - b * Math.sin(rot), y + a * Math.sin(rot) + b * Math.cos(rot)]); }
    smooth(p); return p; };
  const nucleus = (x, y, rx, ry = rx, rot = 0, c = C.hema, a = .92) => {
    blob(x, y, rx, ry, rot, .1, 10); fill(c, a);
    ctx.save(); ctx.clip();
    for (let i = 0, n = Math.max(2, rx * ry / 9 | 0); i < Math.min(n, 9); i++) { ctx.beginPath(); ctx.arc(x + rnd(-rx, rx) * .8, y + rnd(-rx, rx) * .8, rnd(.12, .3) * Math.min(rx, ry), 0, TAU); fill(i % 3 ? C.hema3 : C.lilac, i % 3 ? .5 : .34); }
    ctx.restore(); };
  const scatter = (d, fn, pad = 0) => { // jittered hex grid
    let k = 0; for (let y = -d * pad; y < H + d * (1 + pad); y += d * .866, k++) for (let x = -d * pad + (k % 2) * d / 2; x < W + d * (1 + pad); x += d) fn(x + rnd(-.24, .24) * d, y + rnd(-.24, .24) * d); };
  const voronoi = pts => pts.map((p, i) => { // clip a big square by bisectors of near neighbours
    let poly = [[p[0] - 1e3, p[1] - 1e3], [p[0] + 1e3, p[1] - 1e3], [p[0] + 1e3, p[1] + 1e3], [p[0] - 1e3, p[1] + 1e3]];
    const near = pts.map((q, j) => [(q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2, j]).sort((a, b) => a[0] - b[0]).slice(1, 15);
    for (const [, j] of near) { const q = pts[j], mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2, nx = q[0] - p[0], ny = q[1] - p[1], out = [], s = v => (v[0] - mx) * nx + (v[1] - my) * ny;
      for (let k = 0; k < poly.length; k++) { const a = poly[k], b = poly[(k + 1) % poly.length], sa = s(a), sb = s(b); if (sa <= 0) out.push(a); if (sa * sb < 0) { const t = sa / (sa - sb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); } }
      poly = out; if (!poly.length) break; }
    return { p, poly }; });
  const shrink = (poly, c, k) => poly.map(v => [c[0] + (v[0] - c[0]) * k, c[1] + (v[1] - c[1]) * k]);
  const walk = (poly, step, fn) => { for (let i = 0, carry = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), t = Math.atan2(b[1] - a[1], b[0] - a[0]); let d = carry; for (; d < L; d += step) fn(a[0] + (b[0] - a[0]) * d / L, a[1] + (b[1] - a[1]) * d / L, t); carry = d - L; } };
  const dense = poly => { const q = []; walk(poly, 16, (x, y) => q.push([x, y])); return q.length > 4 ? q : poly; };
  const stroma = (n, c, a) => { for (let i = 0; i < n; i++) { const x = rnd(-W * .1, W), y = rnd(0, H), l = rnd(80, 260), t = rnd(-.5, .5); ctx.beginPath(); ctx.moveTo(x, y); ctx.bezierCurveTo(x + l * .3, y + rnd(-26, 26), x + l * .6, y + l * t * .5 + rnd(-26, 26), x + l, y + l * t); line(c, rnd(1, 5), a); } };
  return { rnd, pick, fill, line, smooth, blob, nucleus, scatter, voronoi, shrink, walk, dense, stroma };
}

/* ---------- fields ---------- */
const F = {
  muscle(ctx, W, H, k) { // cardiac muscle: branching striated fibres, central nuclei, intercalated discs
    const { rnd, nucleus, fill, line } = k, tilt = rnd(-.2, -.1), band = 34;
    ctx.fillStyle = C.pale; ctx.fillRect(0, 0, W, H); ctx.save(); ctx.translate(W / 2, H / 2); ctx.rotate(tilt);
    const L = Math.hypot(W, H) / 2 + 60, off = rnd(0, 9), wave = (x, j) => Math.sin(x / 150 + j * .5 + off) * 9 + Math.sin(x / 61 + j * 1.7) * 3;
    for (let j = -Math.ceil(L / band); j < L / band; j++) { const y0 = j * band, top = [], bot = [], thin = rnd(.8, .93);
      for (let x = -L; x <= L; x += 14) { const w = band * thin * (.5 + .05 * Math.sin(x / 90 + j * 2)); top.push([x, y0 + wave(x, j) - w]); bot.unshift([x, y0 + wave(x, j) + w]); }
      ctx.beginPath(); [...top, ...bot].forEach((p, i) => i ? ctx.lineTo(...p) : ctx.moveTo(...p)); ctx.closePath(); fill(j % 3 ? C.eosin : '#ee97b3'); ctx.save(); ctx.clip();
      for (let x = -L; x < L; x += 5.2) { const y = y0 + wave(x, j); ctx.beginPath(); ctx.moveTo(x, y - band * .55); ctx.quadraticCurveTo(x + 2.6, y, x, y + band * .55); line(C.eosin2, 1.7, .5); }
      ctx.beginPath(); top.forEach((p, i) => i ? ctx.lineTo(p[0], p[1] + 3) : ctx.moveTo(p[0], p[1] + 3)); line('#fff', 3, .32);
      for (let x = -L + rnd(0, 140); x < L; x += rnd(130, 210)) { const y = y0 + wave(x, j); ctx.beginPath(); ctx.moveTo(x, y - band * .5); let s = 1; for (let q = -band * .5; q < band * .5; q += 6, s = -s) ctx.lineTo(x + s * 3.4, y + q + 6); line(C.rim, 3, .72); }
      ctx.restore();
      for (let x = -L + rnd(20, 170); x < L; x += rnd(135, 230)) nucleus(x, y0 + wave(x, j), rnd(12, 17), rnd(5.4, 7.4), rnd(-.08, .08));
      if (j % 4 === 1) for (let x = -L; x < L; x += rnd(90, 210)) nucleus(x, y0 + wave(x, j) + band * .5, rnd(7, 11), 2.3, 0, C.hema3); }
    ctx.restore(); },
  blood(ctx, W, H, k) { // smear: erythrocytes with pale centres, granulocytes, a lymphocyte, platelets
    const { rnd, scatter, blob, fill, line, nucleus } = k; ctx.fillStyle = C.lumen; ctx.fillRect(0, 0, W, H); const d = 47, white = [];
    for (let t = 0; white.length < Math.max(2, W * H / 90000) && t < 200; t++) { const p = [rnd(50, W - 50), rnd(50, H - 50)]; if (white.every(q => Math.hypot(q[0] - p[0], q[1] - p[1]) > 175)) white.push(p); }
    scatter(d, (x, y) => { if (rnd(0, 1) < .1 || white.some(q => Math.hypot(q[0] - x, q[1] - y) < 53)) { if (rnd(0, 1) < .5) { blob(x, y, 3.6, 3, 0, .3, 7); fill(C.hema2, .55); } return; }
      const R = rnd(17.5, 21.5), e = rnd(.87, 1), a = rnd(0, 3); ctx.save(); ctx.translate(x, y); ctx.rotate(a); ctx.scale(1, e);
      const g = ctx.createRadialGradient(0, 0, R * .1, 0, 0, R); g.addColorStop(0, '#fdeaf0'); g.addColorStop(.34, '#f9cedb'); g.addColorStop(.74, C.eosin2); g.addColorStop(1, '#df6f97');
      ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU); ctx.fillStyle = g; ctx.globalAlpha = .94; ctx.fill(); ctx.globalAlpha = 1; ctx.restore(); }, 1);
    white.forEach(([x, y], i) => { blob(x, y, 38, 36, 0, .05); fill(i % 3 === 2 ? '#d9c8ef' : '#f7dbe8'); line('#d9a9c8', 1.3, .8);
      if (i % 3 === 2) { nucleus(x + 2, y, 29, 28); return; }
      for (let g = 0; g < 110; g++) { const t = rnd(0, TAU), q = Math.sqrt(rnd(0, 1)) * 33; ctx.beginPath(); ctx.arc(x + Math.cos(t) * q, y + Math.sin(t) * q, i % 3 ? 1.2 : 1.9, 0, TAU); fill(i % 3 ? C.hema2 : C.deep, i % 3 ? .36 : .7); }
      const n = i % 3 ? 4 : 2, s = rnd(0, TAU); let p; for (let q = 0; q < n; q++) { const t = s + q * (i % 3 ? 1.35 : 2.5), nx = x + Math.cos(t) * 16, ny = y + Math.sin(t) * 16; if (p) { ctx.beginPath(); ctx.moveTo(...p); ctx.quadraticCurveTo(x, y, nx, ny); line(C.hema, 4); } p = [nx, ny]; }
      for (let q = 0; q < n; q++) { const t = s + q * (i % 3 ? 1.35 : 2.5); nucleus(x + Math.cos(t) * 16, y + Math.sin(t) * 16, i % 3 ? 11 : 14, i % 3 ? 9.4 : 12, t); } }); },
  follicle(ctx, W, H, k) { // thyroid follicles: colloid ringed by cuboidal cells
    const { rnd, scatter, voronoi, shrink, smooth, fill, line, walk, nucleus, dense, stroma, blob } = k; ctx.fillStyle = '#f7c6d5'; ctx.fillRect(0, 0, W, H); stroma(60, C.eosin2, .22);
    const pts = []; scatter(118, (x, y) => pts.push([x, y]), 1.5);
    for (const { p, poly } of voronoi(pts)) { if (poly.length < 3) continue; const s = rnd(.8, .9), o = dense(shrink(poly, p, s)); smooth(o); fill('#efb0c6'); line('#d98aaa', 1.4, .7);
      const inn = shrink(o, p, .73); smooth(inn); fill('#fff6f8'); const col = shrink(o, p, rnd(.63, .7)); smooth(col); fill(rnd(0, 1) < .3 ? '#ef8fb0' : '#f2a0bb');
      ctx.save(); ctx.clip(); for (let i = 0; i < 4; i++) { blob(p[0] + rnd(-30, 30), p[1] + rnd(-30, 30), rnd(9, 26), rnd(7, 18), rnd(0, 3), .3); fill('#f8bccf', .55); } ctx.restore();
      walk(shrink(o, p, .865), 15.5, (x, y, t) => nucleus(x + rnd(-1, 1), y + rnd(-1, 1), 5.7, 4.9, t)); }
    for (let i = 0; i < W * H / 9000; i++) nucleus(rnd(0, W), rnd(0, H), rnd(5, 9), 2, rnd(0, 3), C.hema3, .0); },
  glomerulus(ctx, W, H, k) { // renal cortex: capillary tufts in Bowman space among tubules
    const { rnd, scatter, blob, fill, line, nucleus } = k; ctx.fillStyle = '#f8cfdc'; ctx.fillRect(0, 0, W, H); const g = [], R = Math.min(118, Math.max(82, Math.min(W, H) * .24));
    for (let t = 0; t < 400 && g.length < Math.max(1, W * H / 170000); t++) { const p = [rnd(R * .7, W - R * .7), rnd(R * .7, H - R * .7)]; if (g.every(q => Math.hypot(q[0] - p[0], q[1] - p[1]) > R * 2.7)) g.push(p); }
    scatter(66, (x, y) => { if (g.some(q => Math.hypot(q[0] - x, q[1] - y) < R + 31)) return; const a = rnd(26, 33), b = rnd(25, 31), t = rnd(0, 3), prox = rnd(0, 1) < .62; blob(x, y, a, b, t, .1); fill(prox ? '#ee93b0' : '#f7bccd'); line('#d47fa0', 1.3, .8);
      blob(x, y, a * (prox ? .3 : .5), b * (prox ? .27 : .5), t, .2, 9); fill(C.lumen); const n = prox ? 5 : 8, s = rnd(0, 6); for (let i = 0; i < n; i++) { const q = s + i / n * TAU + rnd(-.2, .2), f = prox ? .67 : .76; nucleus(x + Math.cos(q) * a * f, y + Math.sin(q) * b * f, 5.4, 5); } }, 1);
    for (const [x, y] of g) { blob(x, y, R, R * .96, 0, .04, 18); fill(C.lumen); line('#c86a93', 3.4); for (let i = 0; i < 26; i++) { const t = i / 26 * TAU; nucleus(x + Math.cos(t) * R * .985, y + Math.sin(t) * R * .95, 6.4, 2.4, t + Math.PI / 2, C.hema3); }
      const lobes = 7; for (let l = 0; l < lobes; l++) { const t = l / lobes * TAU + .3; blob(x + Math.cos(t) * R * .4, y + Math.sin(t) * R * .4, R * .37, R * .34, t, .14); fill('#ef9db8'); } blob(x, y, R * .48, R * .46); fill('#ef9db8');
      for (let i = 0; i < 70; i++) { const t = rnd(0, TAU), q = Math.sqrt(rnd(0, 1)) * R * .66, a = rnd(4, 8.5); blob(x + Math.cos(t) * q, y + Math.sin(t) * q, a, a * rnd(.6, 1), rnd(0, 3), .2, 8); fill(i % 4 ? '#fde9ef' : '#e0678f', i % 4 ? .95 : .85); line('#d1698f', 1.2, .8); }
      for (let i = 0; i < 62; i++) { const t = rnd(0, TAU), q = Math.sqrt(rnd(0, 1)) * R * .7; nucleus(x + Math.cos(t) * q, y + Math.sin(t) * q, rnd(4.4, 6), rnd(3.6, 5), t); } } },
  neuron(ctx, W, H, k) { // grey matter: large multipolar neurons with branching processes among glia
    const { rnd, blob, fill, line, nucleus } = k; ctx.fillStyle = '#fce6ed'; ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < W * H / 420; i++) { const x = rnd(0, W), y = rnd(0, H), l = rnd(8, 34), t = rnd(0, TAU); ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + rnd(-9, 9), y + rnd(-9, 9), x + Math.cos(t) * l, y + Math.sin(t) * l); line(C.eosin, rnd(.6, 1.6), .42); }
    for (let i = 0; i < W * H / 4600; i++) { const x = rnd(0, W), y = rnd(0, H); blob(x, y, 9, 8.4); fill('#fff5f8', .8); nucleus(x, y, rnd(4.4, 6.6)); }
    const cells = []; for (let t = 0; t < 600 && cells.length < Math.max(3, W * H / 46000); t++) { const p = [rnd(0, W), rnd(0, H)]; if (cells.every(q => Math.hypot(q[0] - p[0], q[1] - p[1]) > 170)) cells.push(p); }
    const branch = (x, y, t, w, l, d) => { const pts = [[x, y]]; let a = t; for (let i = 0; i < 6; i++) { a += rnd(-.24, .24); x += Math.cos(a) * l / 6; y += Math.sin(a) * l / 6; pts.push([x, y]); }
      for (let i = 1; i < pts.length; i++) { ctx.beginPath(); ctx.moveTo(...pts[i - 1]); ctx.lineTo(...pts[i]); ctx.lineCap = 'round'; line('#a0529a', Math.max(.8, w * (1 - i / 8)), .92); } if (d > 0) { branch(x, y, a + rnd(.3, .62), w * .4, l * .66, d - 1); branch(x, y, a - rnd(.3, .62), w * .4, l * .6, d - 1); } };
    for (const [x, y] of cells) { const S = rnd(23, 32), n = 5, o = rnd(0, TAU); for (let i = 0; i < n; i++) { const t = o + i / n * TAU + rnd(-.25, .25); branch(x + Math.cos(t) * S * .5, y + Math.sin(t) * S * .5, t, S * .56, rnd(70, 118), 2); }
      const p = []; for (let i = 0; i < n * 2; i++) { const t = o + i / (n * 2) * TAU, q = i % 2 ? S * .74 : S * 1.16; p.push([x + Math.cos(t) * q, y + Math.sin(t) * q]); } k.smooth(p); fill('#b163a6'); ctx.save(); ctx.clip(); for (let i = 0; i < 44; i++) { blob(x + rnd(-S, S), y + rnd(-S, S), rnd(1.6, 3.6), rnd(1.4, 2.6), 0, .3, 6); fill(C.hema, .5); } ctx.restore();
      blob(x, y, S * .43, S * .41); fill('#f1d9ee'); line('#8a4a9c', 1.2); ctx.beginPath(); ctx.arc(x + 1, y, S * .14, 0, TAU); fill(C.hema3); } },
  alveoli(ctx, W, H, k) { // lung: airy polygons with thin nucleated septa and a bronchiole
    const { rnd, scatter, voronoi, shrink, dense, smooth, fill, line, walk, nucleus, blob } = k; ctx.fillStyle = '#e97fa4'; ctx.fillRect(0, 0, W, H); const pts = [], bx = W * rnd(.2, .8), by = H * rnd(.3, .7), B = Math.min(W, H) * .17;
    scatter(74, (x, y) => { if (Math.hypot(x - bx, y - by) > B + 34) pts.push([x, y]); }, 1.5);
    for (const { p, poly } of voronoi(pts)) { if (poly.length < 3) continue; const o = dense(shrink(poly, p, rnd(.88, .93))); smooth(o); fill(C.lumen); line(C.deep, 1, .5); walk(shrink(poly, p, .985), rnd(22, 34), (x, y, t) => nucleus(x, y, 5.6, 3, t)); if (rnd(0, 1) < .12) nucleus(p[0] + 9, p[1] - 5, 6.4); }
    blob(bx, by, B + 22, B + 16, 0, .06); fill('#ee94b2'); blob(bx, by, B + 6, B, 0, .08, 16); fill('#e06c96'); const inner = blob(bx, by, B * .8, B * .74, 0, .16, 18); fill(C.lumen); walk(shrink(inner, [bx, by], 1.1), 8.4, (x, y, t) => nucleus(x, y, 3.3, 7, t)); },
  crypt(ctx, W, H, k) { // colon: rosettes of goblet cells round a small lumen
    const { rnd, scatter, blob, fill, line, nucleus, stroma } = k; ctx.fillStyle = '#f6bccf'; ctx.fillRect(0, 0, W, H); stroma(70, C.eosin2, .25); const at = []; scatter(108, (x, y) => at.push([x, y]), 1);
    for (let i = 0; i < W * H / 520; i++) nucleus(rnd(0, W), rnd(0, H), rnd(3, 4.6), rnd(2.6, 3.6), rnd(0, 3), C.hema, .85);
    for (const [x, y] of at) { const R = rnd(44, 49), n = 15, o = rnd(0, 6); blob(x, y, R + 3, R, 0, .04, 16); fill('#eb8cab'); line('#c86a93', 1.6);
      for (let i = 0; i < n; i++) { const t = o + i / n * TAU; nucleus(x + Math.cos(t) * R * .86, y + Math.sin(t) * R * .84, 4, 6.4, t); if (i % 4 !== 3) { blob(x + Math.cos(t) * R * .54, y + Math.sin(t) * R * .53, 11.4, 7.2, t, .06, 10); fill('#fdf0f6'); line('#d9a4c4', .9, .9); } } blob(x, y, 9, 6, rnd(0, 3), .3, 9); fill('#fff'); line('#c86a93', 1.2); } },
  bone(ctx, W, H, k) { // compact bone: osteons with lamellae, lacunae, central canals
    const { rnd, scatter, voronoi, shrink, dense, smooth, fill, line, blob } = k; ctx.fillStyle = '#eaa0b9'; ctx.fillRect(0, 0, W, H); const pts = []; scatter(154, (x, y) => pts.push([x, y]), 1.5);
    for (const { p, poly } of voronoi(pts)) { if (poly.length < 3) continue; const o = dense(poly), tone = k.pick(['#f6c4d3', '#f3b6c9', '#f8d0dc']); smooth(shrink(o, p, .97)); fill(tone); line('#b9537f', 2.2, .7);
      for (let s = .88; s > .24; s -= .11) { smooth(shrink(o, p, s)); line('#d97a9d', 1.5, .5); if (s < .85) { const ring = shrink(o, p, s + .05), m = Math.max(5, Math.round(s * 15)), a0 = rnd(0, 1); for (let i = 0; i < m; i++) { const q = ring[Math.floor((i + a0) / m * ring.length) % ring.length], t = Math.atan2(q[1] - p[1], q[0] - p[0]); for (let c = -2; c < 3; c++) { ctx.beginPath(); ctx.moveTo(q[0] + Math.cos(t + 1.57) * c * 2.4, q[1] + Math.sin(t + 1.57) * c * 2.4); ctx.lineTo(q[0] + Math.cos(t + 1.57) * c * 2.8 + Math.cos(t) * 8, q[1] + Math.sin(t + 1.57) * c * 2.8 + Math.sin(t) * 8); line(C.rim, .6, .55); } blob(q[0], q[1], 6.6, 2.3, t + Math.PI / 2, .1, 8); fill(C.hema3, .92); } } }
      blob(p[0], p[1], 14, 12, rnd(0, 3), .1); fill(C.lumen); line(C.rim, 2); blob(p[0] + 3, p[1] - 1, 5, 4); fill('#e0678f'); } },
  gram(ctx, W, H, k) { // Gram stain: violet cocci in clusters and chains, pink rods
    const { rnd, fill, line, blob } = k; ctx.fillStyle = '#fff3f6'; ctx.fillRect(0, 0, W, H); for (let i = 0; i < 16; i++) { blob(rnd(0, W), rnd(0, H), rnd(50, 130), rnd(40, 90), rnd(0, 3), .25); fill('#fbdce6', .5); }
    for (let i = 0; i < W * H / 3000; i++) { const x = rnd(0, W), y = rnd(0, H), t = rnd(0, Math.PI), l = rnd(13, 21); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(t) * l, y + Math.sin(t) * l); ctx.lineCap = 'round'; line(C.deep, 9); line('#f08aac', 4.6, .85); }
    const ball = (x, y, R) => { ctx.beginPath(); ctx.arc(x, y, R, 0, TAU); fill(C.hema); ctx.beginPath(); ctx.arc(x - R * .3, y - R * .32, R * .36, 0, TAU); fill('#a78bd6', .75); };
    for (let c = 0; c < W * H / 21000; c++) { const x = rnd(0, W), y = rnd(0, H), n = 9 + rnd(0, 16) | 0; for (let i = 0; i < n; i++) { const q = 9.2 * Math.sqrt(i), t = i * 2.4; ball(x + Math.cos(t) * q + rnd(-1.4, 1.4), y + Math.sin(t) * q + rnd(-1.4, 1.4), rnd(6.8, 8)); } }
    for (let c = 0; c < W * H / 34000; c++) { let x = rnd(0, W), y = rnd(0, H), t = rnd(0, TAU); for (let i = 0; i < 11; i++) { ball(x, y, 6.6); t += rnd(-.4, .4); x += Math.cos(t) * 12.6; y += Math.sin(t) * 12.6; } } },
  tumour(ctx, W, H, k) { // pathology: crowded pleomorphic nuclei, mitoses, prominent nucleoli
    const { rnd, scatter, blob, fill, line, nucleus, stroma } = k; ctx.fillStyle = '#eea4bd'; ctx.fillRect(0, 0, W, H); stroma(26, '#f9d3df', .6);
    scatter(37, (x, y) => { const R = rnd(15, 22); blob(x, y, R, R * rnd(.8, 1), rnd(0, 3), .16); fill('#e889a9', .62); line('#d2668f', .9, .5); const a = rnd(8, 14.6), m = rnd(0, 1);
      if (m < .035) { for (const s of [-1, 1]) for (let i = 0; i < 7; i++) { ctx.beginPath(); ctx.moveTo(x + (i - 3) * 2.6, y + s * 5); ctx.lineTo(x + (i - 3) * 2.2, y + s * 9.4); ctx.lineCap = 'round'; line(C.hema3, 2.6); } return; }
      nucleus(x, y, a, a * rnd(.66, 1), rnd(0, 3), m < .4 ? C.hema : C.hema2, .93); if (m > .45) { ctx.beginPath(); ctx.arc(x + rnd(-3, 3), y + rnd(-3, 3), rnd(1.8, 3.2), 0, TAU); fill('#f3a9c8'); } }, 1); },
  liver(ctx, W, H, k) { // hepatic plates radiating from central veins, pale sinusoids between
    const { rnd, blob, fill, line, nucleus, walk } = k; ctx.fillStyle = C.lumen; ctx.fillRect(0, 0, W, H); const D = 330, veins = []; for (let y = rnd(-40, 90), r = 0; y < H + D; y += D * .86, r++) for (let x = rnd(-30, 90) + (r % 2) * D / 2; x < W + D; x += D) veins.push([x, y]);
    const cell = 25; for (let y = -10, r = 0; y < H + 20; y += cell * .84, r++) for (let x = -10 + (r % 2) * cell / 2; x < W + 20; x += cell) { let b = 1e9, v; for (const q of veins) { const d = Math.hypot(q[0] - x, q[1] - y); if (d < b) b = d, v = q; } if (b < 32) continue;
      const t = Math.atan2(y - v[1], x - v[0]), spokes = Math.max(9, Math.round(b * TAU / 44)), f = Math.abs(((t / TAU * spokes) % 1 + 1) % 1 - .5), px = x + rnd(-2, 2), py = y + rnd(-2, 2); if (f > .37) { if (rnd(0, 1) < .3) nucleus(px, py, 6, 2.2, t, C.hema3); continue; }
      blob(px, py, 13.4, 11.2, t, .07, 9); fill(k.pick(['#ee97b3', '#f1a5bd', '#ea8aaa'])); line('#d1698f', .9, .6); nucleus(px, py, 5.2); if (rnd(0, 1) < .1) nucleus(px + 5, py + 4, 4.4); }
    for (const [x, y] of veins) { const p = blob(x, y, 25, 22, 0, .08, 14); fill('#fff'); line(C.rim, 2, .7); walk(p, 21, (a, b, t) => nucleus(a, b, 6, 2, t, C.hema3)); } },
  fat(ctx, W, H, k) { // adipose: chicken-wire cells with nuclei pressed to the rim, one vessel
    const { rnd, scatter, voronoi, shrink, dense, smooth, fill, line, blob, nucleus } = k; ctx.fillStyle = '#e88cac'; ctx.fillRect(0, 0, W, H); const pts = []; scatter(82, (x, y) => pts.push([x, y]), 1.5);
    for (const { p, poly } of voronoi(pts)) { if (poly.length < 3) continue; const o = dense(shrink(poly, p, .955)); smooth(o); fill(k.pick(['#fff7f9', '#fffafb', '#fdeff4'])); if (rnd(0, 1) < .75) { const q = o[Math.floor(rnd(0, o.length))], t = Math.atan2(q[1] - p[1], q[0] - p[0]); nucleus(q[0] - Math.cos(t) * 3, q[1] - Math.sin(t) * 3, 9, 3.2, t + Math.PI / 2); } }
    const x = W * rnd(.25, .75), y = H * rnd(.3, .7); blob(x, y, 44, 38, .3, .07); fill('#e06c96'); blob(x, y, 29, 24, .3, .1); fill(C.lumen); for (let i = 0; i < 18; i++) { ctx.beginPath(); ctx.arc(x + rnd(-15, 15), y + rnd(-12, 12), 6, 0, TAU); fill('#e7779c', .9); } },
  cartilage(ctx, W, H, k) { // growth plate: columns of chondrocytes in a lilac matrix
    const { rnd, blob, fill, line, nucleus } = k; ctx.fillStyle = '#dccbee'; ctx.fillRect(0, 0, W, H); for (let i = 0; i < 40; i++) { blob(rnd(0, W), rnd(0, H), rnd(40, 120), rnd(16, 40), rnd(-.4, .4), .3); fill(i % 2 ? '#cdb8e6' : '#f3d6e6', .4); }
    for (let x = 10, c = 0; x < W + 30; x += 45, c++) { const o = rnd(0, 9); for (let y = rnd(-20, 10); y < H + 20;) { const g = y / H, h = 11 + g * 17, w = 15 + g * 3, X = x + Math.sin(y / 120 + o) * 7; blob(X, y + h / 2, w + 3.4, h * .62, rnd(-.12, .12), .07, 10); fill('#b99ddc', .8); blob(X, y + h / 2, w, h * .5, 0, .08, 10); fill('#fdf3f8'); nucleus(X + rnd(-3, 3), y + h / 2, 5 + g * 2, 3.4 + g * 2); y += h * rnd(1.08, rnd(0, 1) < .14 ? 2.5 : 1.22); } } },
  villi(ctx, W, H, k) { // intestinal villi: finger-like folds with a brush border
    const { rnd, smooth, fill, line, walk, nucleus, blob } = k; ctx.fillStyle = C.lumen; ctx.fillRect(0, 0, W, H); const w = 104;
    const fold = (x, base, h, dir) => { const L = [], R = []; for (let i = 0; i <= 14; i++) { const t = i / 14, y = base - dir * h * t, a = w * .38 * (t > .82 ? Math.sqrt(Math.max(0, 1 - ((t - .82) / .18) ** 2)) : 1) + Math.sin(t * 9 + x) * 3, s = Math.sin(t * 2.6 + x) * 13; L.push([x - a + s, y]); R.unshift([x + a + s, y]); }
      const p = [...L, ...R]; smooth(p); fill('#ea8bab'); line('#c65c89', 2.4); const c = [x, base - dir * h * .45], core = p.map(q => [q[0] + (x + Math.sin(((base - q[1]) / dir / h) * 2.6 + x) * 13 - q[0]) * .5, q[1] + dir * 13]); smooth(core); fill('#f9d2de'); ctx.save(); ctx.clip(); for (let i = 0; i < 46; i++) nucleus(x + rnd(-24, 24), base - dir * rnd(0, h), rnd(3, 4.6), rnd(2.4, 3.6), rnd(0, 3)); ctx.restore();
      const mid = p.map(q => [q[0] + (x + Math.sin(((base - q[1]) / dir / h) * 2.6 + x) * 13 - q[0]) * .28, q[1] + dir * 7]); let i = 0; walk(mid.slice(0, -1), 9.6, (a, b, t) => { if (Math.abs(b - base) < 6) return; i++ % 6 === 5 ? (blob(a + Math.sin(t) * 6, b - Math.cos(t) * 6, 5.4, 7.6, t, .05, 9), fill('#fdf0f6'), line('#d9a4c4', .8)) : nucleus(a, b, 3.1, 6.6, t); }); };
    for (let x = -w * .3, i = 0; x < W + w; x += w * 1.02, i++) fold(x + rnd(-6, 6), H + 26, H * rnd(.5, .62), 1); for (let x = w * .25; x < W + w; x += w * 1.02) fold(x + rnd(-6, 6), -26, H * rnd(.3, .42), -1); },
  skin(ctx, W, H, k) { // skin: keratin, rete ridges, collagen bundles
    const { rnd, smooth, fill, line, nucleus, stroma } = k; ctx.fillStyle = '#f7c3d3'; ctx.fillRect(0, 0, W, H); for (let i = 0; i < W * H / 1900; i++) { const x = rnd(-60, W), y = rnd(H * .32, H + 20), l = rnd(50, 130), t = rnd(-.35, .35); ctx.beginPath(); ctx.moveTo(x, y); ctx.bezierCurveTo(x + l * .3, y - 13, x + l * .6, y + 15, x + l, y + l * t); ctx.lineCap = 'round'; line(k.pick(['#ee94b1', '#f3abc1', '#e67c9f']), rnd(4, 9), .8); if (i % 6 === 0) nucleus(x + l / 2, y, 8, 2, t, C.hema3); }
    const a = rnd(0, 6), low = x => H * .37 + Math.sin(x / 47 + a) * 37 + Math.sin(x / 21 + a) * 9, top = x => H * .15 + Math.sin(x / 110 + a) * 9; ctx.beginPath(); ctx.moveTo(-9, top(0)); for (let x = -9; x < W + 20; x += 8) ctx.lineTo(x, top(x)); for (let x = W + 20; x > -20; x -= 8) ctx.lineTo(x, low(x)); ctx.closePath(); fill('#d874a0'); ctx.save(); ctx.clip();
    for (let y = 0, r = 0; y < H * .6; y += 12.6, r++) for (let x = -9 + (r % 2) * 8; x < W + 12; x += 16.5) { const d = low(x) - y; if (d < 0 || y < top(x)) continue; nucleus(x + rnd(-2, 2), y + rnd(-2, 2), d < 19 ? 4.4 : 5.2, d < 19 ? 7 : d > 74 ? 2.4 : 4.2, d < 19 ? .1 : 0, d < 19 ? C.hema3 : C.hema, d > 74 ? .6 : .92); } ctx.restore();
    ctx.beginPath(); ctx.rect(0, 0, W, 0); ctx.fillStyle = C.lumen; ctx.beginPath(); ctx.moveTo(0, 0); for (let x = 0; x < W + 12; x += 8) ctx.lineTo(x, top(x) - 2); ctx.lineTo(W + 12, 0); ctx.closePath(); ctx.fill(); for (let i = 0; i < 9; i++) { ctx.beginPath(); for (let x = -9; x < W + 12; x += 9) ctx.lineTo(x, top(x) - 2 - i * 4.6 - Math.sin(x / 37 + i * 1.7) * 3.4); line(k.pick(['#e2638f', '#ee93b0', '#d65787']), rnd(1.6, 3.4), .82 - i * .06); } }
};
const map = { Kardiyoloji: 'muscle', Hematoloji: 'blood', Endokrinoloji: 'follicle', Nefroloji: 'glomerulus', Nöroloji: 'neuron', Psikiyatri: 'neuron', Göğüs: 'alveoli', Gastroenteroloji: 'crypt', Anatomi: 'bone', Mikrobiyoloji: 'gram', Patoloji: 'tumour', Farmakoloji: 'liver', Biyokimya: 'fat', Pediatri: 'cartilage', Histoloji: 'villi', Fizyoloji: 'crypt', Cerrahi: 'skin', 'Kadın Doğum': 'glomerulus', Dahiliye: 'liver', Diğer: 'villi' };
const names = { muscle: 'Kalp kası', blood: 'Kan yayması', follicle: 'Tiroid folikülleri', glomerulus: 'Böbrek korteksi', neuron: 'Nöronlar', alveoli: 'Alveoller', crypt: 'Kolon kriptleri', bone: 'Kompakt kemik', gram: 'Gram boyama', tumour: 'Atipik çekirdekler', liver: 'Karaciğer plakları', fat: 'Yağ dokusu', cartilage: 'Büyüme plağı', villi: 'İnce bağırsak villusları', skin: 'Deri' };
function paint(canvas, branch, seed = 'medlex', zoom = 1) {
  const ctx = canvas.getContext('2d'), W = canvas.width / zoom, H = canvas.height / zoom, r = rng(branch + '|' + seed);
  ctx.setTransform(zoom, 0, 0, zoom, 0, 0); ctx.lineJoin = 'round'; F[map[branch] || 'villi'](ctx, W, H, kit(ctx, W, H, r)); ctx.setTransform(1, 0, 0, 1, 0, 0);
}
const cache = new Map();
function url(branch, seed, w, h, zoom = 1) {
  const key = [branch, seed, w, h, zoom].join('|');
  if (!cache.has(key)) cache.set(key, new Promise((ok, no) => { const run = () => { const c = document.createElement('canvas'); c.width = Math.round(w * zoom); c.height = Math.round(h * zoom); paint(c, branch, seed, zoom); c.toBlob(b => { c.width = c.height = 0; b ? ok(URL.createObjectURL(b)) : no(new Error('tissue')); }, 'image/webp', .86); }; (window.requestIdleCallback || setTimeout)(run, { timeout: 400 }); }));
  return cache.get(key);
}
window.Tissue = { paint, url, name: b => names[map[b] || 'villi'], kinds: Object.keys(F), branches: Object.keys(map) };
}
