// Shared Playwright helpers for Grocial regression tests. No npm install needed:
// uses the globally available `playwright` package. Run: node tests/regression.test.js
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
// The app is served from a fake http origin straight from disk (no server process). file:// is not used because
// Chromium can drop file:// localStorage on reload, which made persistence tests flaky.
const ROOT = path.resolve(__dirname, '..');
const ORIGIN = 'http://grocial.test';
const APP = ORIGIN + '/index.html';
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.json': 'application/json' };
async function serve(route) {
  const rel = decodeURIComponent(new URL(route.request().url()).pathname);
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: 'not found' });
  route.fulfill({ status: 200, contentType: TYPES[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
}

const NEUTRAL = { minBasket: 0, minSave: 0, trip: 0, maxStores: 3 };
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
  // opts.context: extra browser-context options, e.g. a phone ({ isMobile, hasTouch, userAgent })
  const ctx = await b.newContext({ viewport: opts.viewport || { width: 1280, height: 900 }, ...(opts.context || {}) });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await ctx.route(ORIGIN + '/**', serve);
  // opts.starter replaces data/starter-prices.json with this object (or a status code such as 404)
  if (opts.starter !== undefined) await ctx.route(ORIGIN + '/data/starter-prices.json', r => typeof opts.starter === 'number'
    ? r.fulfill({ status: opts.starter, body: '' })
    : r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(opts.starter) }));
  // opts.community replaces data/community-prices.json; opts.inbox sets the "Send my prices" address
  // the app reads the shared prices from GitHub first: never reach the network in tests
  await ctx.route('https://raw.githubusercontent.com/**', r => opts.community !== undefined
    ? r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(opts.community) })
    : r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"grocial":1,"packs":[]}' }));
  const page = await ctx.newPage();
  if (opts.inbox) await page.addInitScript(u => { window.GROCIAL_INBOX = { url: u, to: 'MD' }; }, opts.inbox);
  // opts.communityOff turns the COMMUNITY switch in js/app.js off, as if it were set to false
  if (opts.communityOff) await page.addInitScript(() => { window.GROCIAL_COMMUNITY = false; });
  // opts.feedback sets where the feedback form sends ('' = no form)
  if (opts.feedback !== undefined) await page.addInitScript(u => { window.GROCIAL_FEEDBACK = u; }, opts.feedback);
  // the first-time tour shows on a fresh browser; tests that aren't about it start with it already seen.
  // opts.tour: leave it unseen, so a first visit shows it
  if (!opts.tour) await page.addInitScript(() => { if (localStorage.getItem('grocial-tour') == null) localStorage.setItem('grocial-tour', 'seen'); });
  // a fresh browser starts in lite mode; tests that aren't about it use the full app. opts.lite: start in lite;
  // opts.anyMode: leave the choice to the app
  if (!opts.anyMode) await page.addInitScript(m => { if (localStorage.getItem('grocial-mode') == null) localStorage.setItem('grocial-mode', m); }, opts.lite ? 'lite' : 'full');
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|fonts/.test(m.text())) errors.push(m.text()); });
  // tests that aren't about store rules seed neutral rules (no minimums, no trip cost) so they check prices only;
  // pass settings: {} to get the app's real defaults ($25 basket, $5 savings, $5 trip, 3 stores)
  const seed = { products: data.products || [], list: data.list || { items: [] }, settings: data.settings || NEUTRAL };
  if (data.stores) seed.stores = data.stores; // a saved store list: { stores: [{ id, name, color, ... }] }
  // seed once per context: a reload shows what the app saved, never the seed again
  // opts.fresh: a first visit, nothing saved in this browser
  if (!opts.fresh) await page.addInitScript(s => { if (!localStorage.getItem('__seeded')) { localStorage.setItem('gco-v1', s); localStorage.setItem('__seeded', '1'); } }, JSON.stringify(seed));
  await page.goto(APP + (opts.hash || ''));
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('on this device'), null, { timeout: 8000 });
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

module.exports = { NEUTRAL, APP, open, P, stored, text, test, run, eq, ok, getBrowser, closeBrowser };
