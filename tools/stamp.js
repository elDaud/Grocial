// Stamps index.html's CSS and JS links with a hash of each file (css/app.css?v=1a2b3c4d5e), so a phone never runs a
// new index.html with an old, cached js/app.js (or the other way round). That mix broke the tabs and the Add button
// on a Galaxy A34 right after an update. Run after changing any of these files:  node tools/stamp.js
// tests/regression.test.js fails while a stamp is out of date.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const ASSETS = ['css/app.css', 'js/optimizer.js', 'js/receipt.js', 'js/label.js', 'js/receipt-reader.js', 'js/app.js'];
const hash = (rel) => crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex').slice(0, 10);
const ref = (rel) => new RegExp('(["\'])' + rel.replace(/[./]/g, '\\$&') + '(\\?v=[0-9a-f]*)?\\1', 'g');

// { 'css/app.css': { want: 'abc…', found: ['abc…'] }, … } for index.html's current text
function check(html) {
  const out = {};
  for (const rel of ASSETS) {
    const found = [...html.matchAll(ref(rel))].map((m) => (m[2] || '').slice(3));
    out[rel] = { want: hash(rel), found };
  }
  return out;
}

function stamp() {
  const file = path.join(ROOT, 'index.html');
  let html = fs.readFileSync(file, 'utf8');
  for (const rel of ASSETS) {
    const n = (html.match(ref(rel)) || []).length;
    if (n !== 1) throw new Error(`index.html should link ${rel} exactly once, found ${n}`);
    html = html.replace(ref(rel), (m, q) => `${q}${rel}?v=${hash(rel)}${q}`);
  }
  fs.writeFileSync(file, html);
  return check(html);
}

module.exports = { ASSETS, check };
if (require.main === module) {
  const r = stamp();
  for (const [rel, { want }] of Object.entries(r)) console.log(rel + '?v=' + want);
}
