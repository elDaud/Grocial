// Shared Playwright helpers for Grocial regression tests. No npm install needed:
// uses the globally available `playwright` package. Run: node tests/regression.test.js
const path = require('path');
const { chromium } = require('playwright');
const APP = 'file://' + path.resolve(__dirname, '..', 'index.html');

let browser;
async function getBrowser() { return browser || (browser = await chromium.launch()); }
async function closeBrowser() { if (browser) await browser.close(); browser = null; }

// Product factory. prices: { walmart:[price,size,unit], ... }
function P(id, name, category, unit, prices) {
  const out = {};
  for (const [s, v] of Object.entries(prices || {})) out[s] = { price: v[0], size: v[1], unit: v[2], src: v[3] || 'manual', at: '2026-12-01' };
  return { id, name, category, unit, prices: out, updated: '2026-12-01' };
}

// Opens the app with seeded localStorage data. Returns { page, errors }.
async function open(data = {}, opts = {}) {
  const b = await getBrowser();
  const ctx = await b.newContext({ viewport: opts.viewport || { width: 1280, height: 900 } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|fonts/.test(m.text())) errors.push(m.text()); });
  const seed = { products: data.products || [], list: data.list || { items: [] }, settings: data.settings || {} };
  await page.addInitScript(s => { if (!localStorage.getItem('__seeded')) { localStorage.setItem('gco-v1', s); localStorage.setItem('__seeded', '1'); } }, JSON.stringify(seed));
  await page.goto(APP + (opts.hash || ''));
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('browser only'), null, { timeout: 8000 });
  return { page, errors, ctx };
}
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('gco-v1') || '{}'));
const text = (page, sel) => page.locator(sel).innerText();

// Tiny test runner
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }
async function run() {
  let pass = 0, fail = 0;
  const only = process.argv[2];
  for (const t of tests) {
    if (only && !t.name.includes(only)) continue;
    try { await t.fn(); pass++; console.log('  ✓ ' + t.name); }
    catch (e) { fail++; console.log('  ✗ ' + t.name + '\n      ' + String(e && e.message || e).split('\n').join('\n      ')); }
  }
  await closeBrowser();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
}
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || 'not equal') + `\n expected: ${JSON.stringify(b)}\n actual:   ${JSON.stringify(a)}`); }
function ok(c, msg) { if (!c) throw new Error(msg || 'assertion failed'); }

module.exports = { APP, open, P, stored, text, test, run, eq, ok, getBrowser, closeBrowser };
