/* Sitenin dosyaları teslim edilenle aynı mı? node kontrol.js */
'use strict';
const fs = require('node:fs'), path = require('node:path'), { createHash } = require('node:crypto');
const list = JSON.parse(fs.readFileSync(path.join(__dirname, 'kontrol.json'), 'utf8')), bad = [];
for (const [f, sum] of Object.entries(list)) {
  let b; try { b = fs.readFileSync(path.join(__dirname, 'public', f)); } catch { bad.push('EKSİK    ' + f); continue; }
  if (createHash('sha256').update(b).digest('hex') !== sum) bad.push('DEĞİŞMİŞ ' + f);
}
console.log(bad.length ? bad.join('\n') + `\nFARKLI: ${bad.length} dosya` : `AYNI: ${Object.keys(list).length} dosyanın hepsi teslim edilenle aynı.`);
process.exitCode = bad.length ? 1 : 0;
