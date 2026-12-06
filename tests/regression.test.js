// Grocial regression suite: the hard test cases for the app, kept for future validation.
// Every case here once exposed a bug (now fixed) or guards behaviour that is easy to break
// (unit conversion, halal rule, trip-cost optimizer, auto-detect, storage, price table).
//
// Run from the repo root (needs only Node and the Playwright that ships with the environment):
//   node tests/regression.test.js              # all cases (~5-8 minutes)
//   node tests/regression.test.js "[form]"     # one section: [optimizer], [form] or [ui]
//   node tests/regression.test.js "halal"      # any name filter
// Run the whole suite after every change to index.html. Add a case here for each new bug.
const { run } = require('./harness');

// =====================================================================
// [optimizer] section
// =====================================================================
{
// Optimizer and math tests. Run: node tests/agent-optimizer.test.js [filter]
const { open, P, stored, test, eq, ok } = require('./harness');

// Opens the app on the Plan tab and parses the plan panel.
async function plan(products, items, settings = {}) {
  const o = await open({ products, list: { items }, settings });
  const info = await readPlan(o.page);
  return { ...o, ...info };
}
async function readPlan(page) {
  return page.evaluate(() => {
    const el = document.querySelector('#planOut');
    const receipts = {};
    for (const r of el.querySelectorAll('.rcpt')) {
      const h = r.querySelectorAll('h3 > span');
      receipts[h[0].textContent] = {
        head: h[1].textContent,
        subtotal: r.querySelector('.tot span:last-child').textContent,
        lines: [...r.querySelectorAll('.ln')].map(l => ({ text: l.children[0].textContent, meta: l.querySelector('.mut').textContent, cost: l.children[1].textContent })),
      };
    }
    const singles = [...el.querySelectorAll('table tr')].map(tr => [tr.cells[0].textContent, tr.cells[1].textContent]);
    return {
      txt: el.innerText,
      big: el.querySelector('.big')?.textContent,
      save: el.querySelector('.save')?.textContent || null,
      summary: el.querySelector('.total > span:nth-child(2)')?.textContent || null,
      warns: [...el.querySelectorAll('.warn')].map(w => w.textContent),
      receipts, singles,
    };
  });
}
const cents = s => Math.round(parseFloat(String(s).replace(/[^0-9.\-]/g, '')) * 100);
const noBadText = (txt, where = '') => { for (const bad of ['NaN', 'undefined', 'Infinity', 'null', 'e+']) ok(!txt.includes(bad), `"${bad}" shown in UI ${where}: ${JSON.stringify(txt.slice(0, 400))}`); };
async function done(o) { await o.ctx.close(); eq(o.errors, [], 'page errors'); }

// ---------- rate normalization ----------
const RATE_CASES = [
  // [compare-by, size unit, price, size, expected rate per compare unit]
  ['lb', 'lb', 3, 2, '$1.50'],
  ['lb', 'oz', 4, 16, '$4.00'],
  ['lb', 'kg', 11.0231, 1, '$5.00'],
  ['lb', 'g', 2.20462, 1000, '$1.00'],
  ['each', 'each', 2, 4, '$0.50'],
  ['each', 'dozen', 6, 1, '$0.50'],
  ['each', 'box of 18', 9, 1, '$0.50'],
  ['each', 'box of 30', 15, 1, '$0.50'],
  ['each', 'pack of 6', 3, 1, '$0.50'],
  ['each', 'bunch', 2, 1, '$2.00'],
  ['each', 'head', 1.5, 1, '$1.50'],
  ['gal', 'gal', 4, 1, '$4.00'],
  ['gal', 'half gal', 2, 1, '$4.00'],
  ['gal', 'qt', 1.25, 1, '$5.00'],
  ['gal', 'fl oz', 6.4, 64, '$12.80'],
  ['gal', 'L', 1, 1, '$3.79'],
  ['gal', 'ml', 1, 500, '$7.57'],
  ['box12', 'dozen', 3, 1, '$3.00'],
  ['box12', 'box of 18', 4.5, 1, '$3.00'],
  ['box12', 'each', 0.25, 1, '$3.00'],
  ['box12', 'box of 30', 7.5, 1, '$3.00'],
  ['box18', 'dozen', 3, 1, '$4.50'],
  ['box18', 'box of 18', 5, 1, '$5.00'],
  ['box18', 'box of 30', 10, 1, '$6.00'],
];
test('[optimizer] rate normalization: every size unit and compare-by (plan receipt + price table)', async () => {
  const prods = RATE_CASES.map((c, i) => P('r' + i, `Item ${i} ${c[0]} ${c[1]}`, 'Dairy', c[0], { walmart: [c[2], c[3], c[1]] }));
  const o = await plan(prods, prods.map(p => ({ id: p.id, qty: 1 })));
  const lines = o.receipts.Walmart.lines;
  const fails = [];
  RATE_CASES.forEach((c, i) => {
    const l = lines.find(l => l.text.startsWith(`Item ${i} `));
    const shown = l && +(l.meta.split('@ $')[1] || 'NaN');
    if (!l || !(Math.abs(shown - +c[4].slice(1)) < 0.005) || l.cost !== c[4]) fails.push(`${c[0]}/${c[1]}: expected ${c[4]}, got ${l && l.meta} ${l && l.cost}`);
  });
  await o.page.goto(o.page.url().split('#')[0] + '#prices');
  const rows = await o.page.evaluate(() => [...document.querySelectorAll('#ptable tbody tr')].map(tr => [tr.cells[0].querySelector('strong').textContent, tr.cells[2].querySelector('span')?.textContent]));
  RATE_CASES.forEach((c, i) => { const r = rows.find(r => r[0].startsWith(`Item ${i} `)); if (!r || !(Math.abs(+String(r[1]).slice(1) - +c[4].slice(1)) < 0.005)) fails.push(`table ${c[0]}/${c[1]}: expected ${c[4]}, got ${r && r[1]}`); });
  eq(fails, [], 'rate mismatches');
  await done(o);
});

test('[optimizer] box12 vs box18 compare-by display unit labels in receipt', async () => {
  const o = await plan([P('e12', 'Eggs 12', 'Dairy', 'box12', { walmart: [3, 1, 'dozen'] }), P('e18', 'Eggs 18', 'Dairy', 'box18', { walmart: [5, 1, 'box of 18'] })],
    [{ id: 'e12', qty: 2 }, { id: 'e18', qty: 1 }]);
  const m = o.receipts.Walmart.lines.map(l => l.meta);
  eq(m, ['2 boxes of 12 @ $3.00', '1 box of 18 @ $5.00']);
  eq(o.big, '$11.00');
  await done(o);
});

// ---------- halal rule ----------
test('[optimizer] halal: meat cheaper at Walmart still goes to Zubaidah', async () => {
  const o = await plan([P('m', 'Chicken', 'Meats', 'lb', { walmart: [1, 1, 'lb'], alaqsa: [2, 1, 'lb'], zubaidah: [4, 1, 'lb'] })], [{ id: 'm', qty: 2 }]);
  eq(Object.keys(o.receipts), ['Zubaidah']);
  eq(o.big, '$8.00');
  eq(o.singles, [['Zubaidah', '$8.00']], 'only Zubaidah can be a single store for meat');
  eq(o.save, null);
  await done(o);
});

test('[optimizer] halal: meat without Zubaidah price is unpriced and warned; rest of plan still works', async () => {
  const o = await plan([P('m', 'Beef', 'Meats', 'lb', { walmart: [1, 1, 'lb'] }), P('k', 'Milk', 'Dairy', 'gal', { walmart: [3, 1, 'gal'] })], [{ id: 'm', qty: 1 }, { id: 'k', qty: 1 }]);
  eq(o.big, '$3.00');
  ok(o.warns.some(w => w.includes('No price yet for: Beef')), 'unpriced warning');
  ok(o.warns.some(w => w.includes('Zubaidah price')), 'meat warning');
  eq(o.singles, [['Walmart', '$3.00']]);
  await done(o);
});

test('[optimizer] halal: meat-only list with no Zubaidah price shows the no-prices message', async () => {
  const o = await plan([P('m', 'Lamb', 'Meats', 'lb', { walmart: [1, 1, 'lb'], wegmans: [1, 1, 'lb'] })], [{ id: 'm', qty: 1 }]);
  ok(o.txt.includes('None of the items on your list have prices yet'), o.txt);
  await done(o);
});

// ---------- unpriced / mixed ----------
test('[optimizer] unpriced items listed in warning (plural) and excluded from total', async () => {
  const o = await plan([P('a', 'Apples', 'Fruits', 'lb', { walmart: [2, 1, 'lb'] }), P('b', 'Kiwi', 'Fruits', 'each', {}), P('c', 'Dates', 'Fruits', 'lb', { wegmans: [0, 1, 'lb'] })],
    [{ id: 'a', qty: 1 }, { id: 'b', qty: 3 }, { id: 'c', qty: 1 }]);
  eq(o.big, '$2.00');
  ok(o.warns.some(w => w.includes('Kiwi, Dates') && w.includes('include them')), JSON.stringify(o.warns));
  eq(o.summary, '1 store · 1 item');
  await done(o);
});

test('[optimizer] mixed list: cheapest store per item at trip $0, receipts and savings correct', async () => {
  const prods = [
    P('milk', 'Milk', 'Dairy', 'gal', { walmart: [3.5, 1, 'gal'], wegmans: [4, 1, 'gal'], alaqsa: [1.9, 0.5, 'half gal'] }), // alaqsa 3.80/gal
    P('rice', 'Rice', 'Cereals', 'lb', { walmart: [10, 10, 'lb'], alaqsa: [8, 10, 'lb'] }), // walmart 1.00, alaqsa .80
    P('chk', 'Chicken', 'Meats', 'lb', { walmart: [2, 1, 'lb'], zubaidah: [3.5, 1, 'lb'] }),
    P('egg', 'Eggs', 'Dairy', 'box12', { wegmans: [2.4, 1, 'dozen'], walmart: [3.6, 1, 'box of 18'] }), // weg 2.40, wal 2.40 tie
  ];
  const o = await plan(prods, [{ id: 'milk', qty: 2 }, { id: 'rice', qty: 5 }, { id: 'chk', qty: 3 }, { id: 'egg', qty: 1 }]);
  // milk walmart 7.00, rice alaqsa 4.00, chicken zub 10.50, eggs walmart 2.40 (tie -> walmart, already used)
  eq(o.big, '$23.90');
  eq(Object.keys(o.receipts), ['Walmart', 'Zubaidah', 'Al-Aqsa']);
  eq(o.receipts.Walmart.subtotal, '$9.40');
  eq(o.summary, '3 stores · 4 items');
  // no single store has chicken except Zubaidah, which lacks the rest -> no single-store table
  eq(o.singles, []);
  ok(o.txt.includes('No single store has prices for every item'), 'no single store message');
  eq(o.save, null);
  await done(o);
});

// ---------- trip cost ----------
const TRIP_PRODS = [
  P('a', 'A', 'Dairy', 'each', { walmart: [1, 1, 'each'], wegmans: [3, 1, 'each'] }),
  P('b', 'B', 'Dairy', 'each', { walmart: [5, 1, 'each'], wegmans: [2, 1, 'each'] }),
];
test('[optimizer] trip cost: $0 splits stores; savings banner vs cheapest single store', async () => {
  const o = await plan(TRIP_PRODS, [{ id: 'a', qty: 1 }, { id: 'b', qty: 1 }]);
  eq(o.big, '$3.00');
  eq(Object.keys(o.receipts), ['Walmart', 'Wegmans']);
  eq(o.save, 'Saves $2.00 vs. only Wegmans'); // singles: walmart 6, wegmans 5
  eq(o.singles, [['Wegmans', '$5.00'], ['Walmart', '$6.00']]);
  await done(o);
});
test('[optimizer] trip cost: slider consolidates to one store when the extra trip costs more than it saves', async () => {
  const o = await plan(TRIP_PRODS, [{ id: 'a', qty: 1 }, { id: 'b', qty: 1 }]);
  const setTrip = async v => { await o.page.locator('#trip').evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('input')); }, v); return readPlan(o.page); };
  let r = await setTrip(1);
  eq(Object.keys(r.receipts), ['Walmart', 'Wegmans'], 'trip $1 < $2 saving keeps split');
  r = await setTrip(2); // exact tie: 3+2 == 5 -> prefer fewer stores? first found subset wins (walmart{6} vs split{5} vs wegmans{5})
  eq(Object.keys(r.receipts), ['Wegmans'], 'tie at trip $2 should consolidate to a single store');
  r = await setTrip(3);
  eq(Object.keys(r.receipts), ['Wegmans']);
  eq(r.big, '$5.00');
  eq(r.save, null);
  eq(await o.page.locator('#tripV').textContent(), '3');
  await o.page.waitForTimeout(800);
  eq((await stored(o.page)).settings.trip, 3, 'trip saved');
  await done(o);
});
test('[optimizer] trip cost: three-store plan drops only the least valuable store', async () => {
  const prods = [
    P('a', 'A', 'Dairy', 'each', { walmart: [1, 1, 'each'], wegmans: [5, 1, 'each'], alaqsa: [5, 1, 'each'] }),
    P('b', 'B', 'Dairy', 'each', { walmart: [5, 1, 'each'], wegmans: [1, 1, 'each'], alaqsa: [5, 1, 'each'] }),
    P('c', 'C', 'Dairy', 'each', { walmart: [5, 1, 'each'], wegmans: [4, 1, 'each'], alaqsa: [1, 1, 'each'] }),
  ];
  // alaqsa saves 3 on C, walmart saves 4 on A; trip 3.5 -> drop alaqsa only
  const o = await plan(prods, prods.map(p => ({ id: p.id, qty: 1 })), { trip: 3.5 });
  eq(Object.keys(o.receipts), ['Walmart', 'Wegmans']);
  eq(o.big, '$6.00');
  await done(o);
});
test('[optimizer] ties between stores: tied item does not add an extra store', async () => {
  const prods = [
    P('a', 'A', 'Dairy', 'each', { wegmans: [1, 1, 'each'] }),
    P('b', 'B', 'Dairy', 'each', { walmart: [2, 1, 'each'], wegmans: [2, 1, 'each'], alaqsa: [2, 1, 'each'] }),
  ];
  const o = await plan(prods, [{ id: 'a', qty: 1 }, { id: 'b', qty: 1 }]);
  eq(Object.keys(o.receipts), ['Wegmans']);
  eq(o.summary, '1 store · 2 items');
  eq(o.save, null);
  await done(o);
});
test('[optimizer] ties: identical single-store totals do not show a savings banner', async () => {
  const prods = [P('a', 'A', 'Dairy', 'each', { walmart: [2, 1, 'each'], wegmans: [2, 1, 'each'] })];
  const o = await plan(prods, [{ id: 'a', qty: 1 }]);
  eq(Object.keys(o.receipts), ['Walmart']);
  eq(o.singles, [['Walmart', '$2.00'], ['Wegmans', '$2.00']]);
  eq(o.save, null);
  await done(o);
});

// ---------- single store table ----------
test('[optimizer] single-store table excludes stores missing an item and is sorted by total', async () => {
  const prods = [
    P('a', 'A', 'Dairy', 'each', { walmart: [1, 1, 'each'], wegmans: [2, 1, 'each'], zubaidah: [3, 1, 'each'], alaqsa: [1.5, 1, 'each'] }),
    P('b', 'B', 'Dairy', 'each', { walmart: [4, 1, 'each'], zubaidah: [1, 1, 'each'], alaqsa: [3, 1, 'each'] }),
  ];
  const o = await plan(prods, [{ id: 'a', qty: 1 }, { id: 'b', qty: 1 }]);
  eq(o.singles, [['Zubaidah', '$4.00'], ['Al-Aqsa', '$4.50'], ['Walmart', '$5.00']]);
  eq(o.big, '$2.00');
  eq(o.save, 'Saves $2.00 vs. only Zubaidah');
  await done(o);
});

// ---------- quantities ----------
test('[optimizer] qty 0 item: does not add a store with a $0.00 receipt', async () => {
  const prods = [P('a', 'A', 'Dairy', 'each', { walmart: [1, 1, 'each'] }), P('b', 'B', 'Dairy', 'each', { wegmans: [1, 1, 'each'] })];
  const o = await plan(prods, [{ id: 'a', qty: 1 }, { id: 'b', qty: 0 }]);
  eq(o.big, '$1.00');
  eq(Object.keys(o.receipts), ['Walmart'], 'a 0-quantity item should not create a Wegmans trip/receipt');
  await done(o);
});
test('[optimizer] negative quantity in saved list must not reduce the total', async () => {
  const prods = [P('a', 'A', 'Dairy', 'each', { walmart: [1, 1, 'each'] }), P('b', 'B', 'Dairy', 'each', { walmart: [3, 1, 'each'] })];
  const o = await plan(prods, [{ id: 'a', qty: 5 }, { id: 'b', qty: -2 }]);
  ok(!o.txt.includes('-$') && !o.txt.includes('$-'), 'negative money shown: ' + o.txt);
  ok(cents(o.big) >= 500, 'total reduced by negative qty: ' + o.big);
  await done(o);
});
test('[optimizer] negative quantity typed in the list input is rejected/clamped', async () => {
  const prods = [P('a', 'A', 'Dairy', 'each', { walmart: [2, 1, 'each'] })];
  const o = await plan(prods, [{ id: 'a', qty: 1 }]);
  await o.page.locator('#slist input').fill('-3');
  await o.page.locator('#slist input').dispatchEvent('change');
  const r = await readPlan(o.page);
  ok(!r.big.includes('-'), 'big total negative: ' + r.big);
  const q = (await stored(o.page)).list.items[0].qty;
  ok(q >= 0, 'stored qty negative: ' + q);
  await done(o);
});
test('[optimizer] negative quantity in the Add box is rejected', async () => {
  const prods = [P('a', 'Apples', 'Fruits', 'lb', { walmart: [2, 1, 'lb'] })];
  const o = await plan(prods, []);
  await o.page.fill('#pick', 'Apples');
  await o.page.fill('#pqty', '-4');
  await o.page.click('#addItem');
  const items = (await stored(o.page)).list.items;
  ok(!items.length || items[0].qty > 0, 'negative qty added: ' + JSON.stringify(items));
  await done(o);
});
test('[optimizer] fractional and blank quantities in list input', async () => {
  const prods = [P('a', 'Apples', 'Fruits', 'lb', { walmart: [2, 1, 'lb'] })];
  const o = await plan(prods, [{ id: 'a', qty: 1 }]);
  const inp = o.page.locator('#slist input');
  await inp.fill('0.25'); await inp.dispatchEvent('change');
  let r = await readPlan(o.page);
  eq(r.big, '$0.50'); eq(r.receipts.Walmart.lines[0].meta, '0.25 lb @ $2.00');
  await inp.fill(''); await inp.dispatchEvent('change');
  r = await readPlan(o.page);
  eq(r.big, '$0.00');
  noBadText(r.txt);
  eq((await stored(o.page)).list.items[0].qty, 0);
  await done(o);
});
test('[optimizer] string quantities from saved data are handled numerically', async () => {
  const prods = [P('a', 'Apples', 'Fruits', 'lb', { walmart: [2, 1, 'lb'] })];
  const o = await plan(prods, [{ id: 'a', qty: '1.5' }]);
  eq(o.big, '$3.00');
  eq(o.receipts.Walmart.lines[0].meta, '1.5 lb @ $2.00');
  await done(o);
});
test('[optimizer] huge quantity: no Infinity / exponent notation in UI', async () => {
  const prods = [P('a', 'Rice', 'Cereals', 'lb', { walmart: [2, 1, 'lb'] }), P('b', 'Oats', 'Cereals', 'lb', { walmart: [2, 1, 'lb'] })];
  const o = await plan(prods, [{ id: 'a', qty: 1e21 }, { id: 'b', qty: 1e308 }]);
  noBadText(o.txt, 'for huge qty');
  await done(o);
});
test('[optimizer] Add with qty 0 is rejected with a hint; blank defaults to 1', async () => {
  const prods = [P('a', 'Apples', 'Fruits', 'lb', { walmart: [2, 1, 'lb'] })];
  const o = await plan(prods, []);
  await o.page.fill('#pick', 'Apples'); await o.page.fill('#pqty', '0'); await o.page.click('#addItem');
  eq((await stored(o.page)).list.items, []);
  ok((await o.page.innerText('#pickHint')).includes('above 0'), 'hint asks for a quantity above 0');
  await o.page.fill('#pqty', ''); await o.page.click('#addItem');
  eq((await stored(o.page)).list.items, [{ id: 'a', qty: 1 }]);
  await done(o);
});

// ---------- fmtQty ----------
test('[optimizer] fmtQty display: 0.5, 2.25, 1.5, 10, 0.1', async () => {
  const qs = [0.5, 2.25, 1.5, 10, 0.1];
  const prods = qs.map((q, i) => P('q' + i, 'Q' + i, 'Fruits', 'lb', { walmart: [1, 1, 'lb'] }));
  const o = await plan(prods, qs.map((q, i) => ({ id: 'q' + i, qty: q })));
  eq(o.receipts.Walmart.lines.map(l => l.meta.split(' ')[0]), ['0.5', '2.25', '1.5', '10', '0.1']);
  await done(o);
});
test('[optimizer] fmtQty display: 1.999 and 1.001 round without a trailing dot', async () => {
  const qs = [1.999, 1.001, 3.0001];
  const prods = qs.map((q, i) => P('q' + i, 'Q' + i, 'Fruits', 'lb', { walmart: [1, 1, 'lb'] }));
  const o = await plan(prods, qs.map((q, i) => ({ id: 'q' + i, qty: q })));
  eq(o.receipts.Walmart.lines.map(l => l.meta.split(' ')[0]), ['2', '1', '3']);
  await done(o);
});

// ---------- rounding / totals ----------
test('[optimizer] rounding: receipt line costs add up to the receipt subtotal', async () => {
  const prods = [1, 2, 3].map(i => P('t' + i, 'T' + i, 'Dairy', 'each', { walmart: [1, 3, 'each'] })); // 0.3333 each
  const o = await plan(prods, prods.map(p => ({ id: p.id, qty: 1 })));
  const r = o.receipts.Walmart;
  const sum = r.lines.reduce((a, l) => a + cents(l.cost), 0);
  eq(sum, cents(r.subtotal), `lines ${r.lines.map(l => l.cost).join('+')} vs subtotal ${r.subtotal}`);
  await done(o);
});
test('[optimizer] rounding: receipt subtotals add up to the big total', async () => {
  const prods = [
    P('a', 'A', 'Dairy', 'each', { walmart: [1, 3, 'each'] }), // .3333
    P('b', 'B', 'Dairy', 'each', { wegmans: [1, 3, 'each'] }),
    P('c', 'C', 'Dairy', 'each', { alaqsa: [1, 3, 'each'] }),
  ];
  const o = await plan(prods, prods.map(p => ({ id: p.id, qty: 1 })));
  const sum = Object.values(o.receipts).reduce((a, r) => a + cents(r.subtotal), 0);
  eq(sum, cents(o.big), `subtotals ${Object.values(o.receipts).map(r => r.subtotal).join('+')} vs total ${o.big}`);
  await done(o);
});
test('[optimizer] rounding: half-cent costs round up (2.01/lb x 0.5 lb = $1.01)', async () => {
  const o = await plan([P('a', 'A', 'Fruits', 'lb', { walmart: [2.01, 1, 'lb'] })], [{ id: 'a', qty: 0.5 }]);
  eq(o.big, '$1.01');
  await done(o);
});
test('[optimizer] rounding: line "qty @ rate" matches line cost', async () => {
  const o = await plan([P('a', 'A', 'Dairy', 'each', { walmart: [4, 3, 'each'] })], [{ id: 'a', qty: 2 }]); // 1.3333/ea
  const l = o.receipts.Walmart.lines[0];
  // originally shown as "2 piece @ $1.33" with cost $2.67 (2 x 1.33 = 2.66). Rate now shows 3 decimals.
  const shownRate = +l.meta.split('@ $')[1];
  eq(l.cost, '$' + (Math.round(2 * shownRate * 100) / 100).toFixed(2), 'line arithmetic as displayed: ' + l.meta + ' = ' + l.cost);
  await done(o);
});

// ---------- invalid saved units ----------
test('[optimizer] unknown compare-by unit in saved product: no "undefined" in the UI', async () => {
  const o = await plan([P('a', 'Weird', 'Dairy', 'kg', { walmart: [2, 1, 'each'] })], [{ id: 'a', qty: 1 }]);
  noBadText(o.txt, 'plan');
  const li = await o.page.locator('#slist input').getAttribute('aria-label');
  ok(!li.includes('undefined'), 'list aria-label: ' + li);
  await o.page.goto(o.page.url().split('#')[0] + '#prices');
  const t = await o.page.locator('#ptable').innerText();
  ok(!t.includes('undefined'), 'price table: ' + t);
  await done(o);
});
test('[optimizer] unknown size unit (e.g. "ounce", or a gal unit on a lb product) is not silently treated as 1 lb', async () => {
  const o = await plan([
    P('a', 'Cheese', 'Dairy', 'lb', { walmart: [4, 16, 'ounce'], wegmans: [5, 1, 'lb'] }),
    P('b', 'Butter', 'Dairy', 'lb', { walmart: [1, 1, 'gal'], wegmans: [3, 1, 'lb'] }),
  ], [{ id: 'a', qty: 1 }, { id: 'b', qty: 1 }]);
  // walmart rates for these entries are meaningless; plan must not pick them at $0.25/lb and $1/lb
  eq(Object.keys(o.receipts), ['Wegmans'], 'picked an entry with an unrecognized unit: ' + o.txt);
  await done(o);
});

// ---------- zero / negative prices and sizes ----------
test('[optimizer] zero or negative price/size entries are ignored, never NaN/Infinity', async () => {
  const o = await plan([
    P('a', 'A', 'Dairy', 'each', { walmart: [0, 1, 'each'], wegmans: [-1, 1, 'each'], zubaidah: [2, 0, 'each'], alaqsa: [3, -2, 'each'] }),
    P('b', 'B', 'Dairy', 'each', { walmart: [2, 1, 'each'] }),
  ], [{ id: 'a', qty: 1 }, { id: 'b', qty: 1 }]);
  eq(o.big, '$2.00');
  ok(o.warns.some(w => w.includes('No price yet for: A')), JSON.stringify(o.warns));
  noBadText(o.txt);
  await done(o);
});
test('[optimizer] string prices/sizes from saved data are coerced', async () => {
  const p = P('a', 'A', 'Dairy', 'lb', { walmart: ['3.00', '2', 'lb'] });
  const o = await plan([p], [{ id: 'a', qty: 1 }]);
  eq(o.big, '$1.50');
  await done(o);
});
test('[optimizer] tiny per-unit rate is not shown as "@ $0.00"', async () => {
  const o = await plan([P('a', 'Salt', 'Cereals', 'lb', { walmart: [0.5, 1000, 'lb'] })], [{ id: 'a', qty: 10 }]);
  ok(!/@ \$0\.00(?!\d)/.test(o.receipts.Walmart.lines[0].meta), o.receipts.Walmart.lines[0].meta);
  await done(o);
});

// ---------- misc ----------
test('[optimizer] list item whose product was deleted is ignored', async () => {
  const o = await plan([P('a', 'A', 'Dairy', 'each', { walmart: [1, 1, 'each'] })], [{ id: 'a', qty: 1 }, { id: 'gone', qty: 3 }]);
  eq(o.big, '$1.00'); eq(o.summary, '1 store · 1 item');
  await done(o);
});
test('[optimizer] empty list shows $0.00 placeholder', async () => {
  const o = await plan([], []);
  eq(o.big, '$0.00');
  await done(o);
});


}

// =====================================================================
// [form] section
// =====================================================================
{
// QA tests for the add/edit product form. Run: node tests/agent-form.test.js [filter]
const { open, P, stored, text, test, eq, ok } = require('./harness');

// ---------- helpers ----------
const UNITS = ['lb', 'each', 'gal', 'box12', 'box18'];
// Change a <select> the way a real user does (keyboard => trusted change event).
// Playwright's selectOption dispatches untrusted events, which the app ignores for #funit.
async function userSelect(page, sel, value) {
  const opts = await page.$$eval(sel + ' option', os => os.map(o => o.value));
  const cur = await page.$eval(sel, e => e.value);
  let d = opts.indexOf(value) - opts.indexOf(cur);
  await page.focus(sel);
  while (d > 0) { await page.keyboard.press('ArrowDown'); d--; }
  while (d < 0) { await page.keyboard.press('ArrowUp'); d++; }
  eq(await page.$eval(sel, e => e.value), value, 'userSelect failed');
}
const formState = page => page.evaluate(() => ({
  name: document.querySelector('#fname').value,
  cat: document.querySelector('#fcat').value,
  unit: document.querySelector('#funit').value,
  note: document.querySelector('#guessNote').textContent,
}));
async function detect(page, name) {
  await page.fill('#fname', '');
  // put category/unit back to the fresh-form defaults (no user events => not "touched")
  await page.evaluate(() => { document.querySelector('#fcat').value = 'Dairy'; document.querySelector('#funit').value = 'lb'; document.querySelector('#funit').onchange(); });
  await page.fill('#fname', name);
  const s = await formState(page);
  return { cat: s.cat, unit: s.unit };
}
// Runs a detection table on a fresh page; reports every mismatch at once.
async function detectTable(table) {
  const { page, ctx, errors } = await open();
  const bad = [];
  for (const [name, cat, unit] of table) {
    const g = await detect(page, name);
    if (g.cat !== cat || g.unit !== unit) bad.push(`"${name}": expected ${cat}/${unit}, got ${g.cat}/${g.unit}`);
  }
  await ctx.close();
  eq(errors, [], 'page errors');
  ok(!bad.length, bad.length + ' wrong detection(s):\n' + bad.join('\n'));
}
async function setPrice(page, store, price, size, unit) {
  await page.fill('#pr-' + store, String(price));
  if (size != null) await page.fill('#sz-' + store, String(size));
  if (unit != null) await page.selectOption('#su-' + store, unit);
}
const sizeOpts = (page, store = 'walmart') => page.$$eval('#su-' + store + ' option', os => os.map(o => o.value));
const rateText = (page, store) => page.locator('#rt-' + store).innerText();

const MILK = P('pmilk', 'Whole milk', 'Dairy', 'gal', { walmart: [3.5, 1, 'gal'], wegmans: [2.2, 1, 'half gal'] });
const EGGS = P('peggs', 'Eggs', 'Dairy', 'box12', { walmart: [4.2, 1, 'dozen'] });
const GOAT = P('pgoat', 'Halal goat', 'Meats', 'lb', { zubaidah: [8.99, 1, 'lb'] });
const BAN = P('pban', 'Bananas', 'Fruits', 'lb', { walmart: [0.6, 1, 'lb'] });

// ---------- auto-detect: realistic names that should already work ----------
test('[form] auto-detect: dairy names', () => detectTable([
  ['Whole milk', 'Dairy', 'gal'], ['2% milk', 'Dairy', 'gal'], ['Almond milk', 'Dairy', 'gal'], ['Coconut milk', 'Dairy', 'gal'],
  ['Goat milk', 'Dairy', 'gal'], ['Buttermilk', 'Dairy', 'gal'], ['Half and half', 'Dairy', 'gal'], ['Half & half', 'Dairy', 'gal'],
  ['Mango lassi', 'Dairy', 'gal'], ['Laban', 'Dairy', 'gal'], ['Kefir', 'Dairy', 'gal'],
  ['Eggs', 'Dairy', 'box12'], ['Brown eggs', 'Dairy', 'box12'], ['Large egg', 'Dairy', 'box12'],
  ['Greek yogurt', 'Dairy', 'lb'], ['Plain yogurt', 'Dairy', 'lb'], ['Labneh', 'Dairy', 'lb'], ['Cream cheese', 'Dairy', 'lb'],
  ['Sour cream', 'Dairy', 'lb'], ['Paneer', 'Dairy', 'lb'], ['Ghee', 'Dairy', 'lb'], ['Salted butter', 'Dairy', 'lb'],
  ['Cheddar cheese', 'Dairy', 'lb'], ['Feta', 'Dairy', 'lb'], ['Halloumi', 'Dairy', 'lb'], ['Goat cheese', 'Dairy', 'lb'],
]));
test('[form] auto-detect: grains / cereals names', () => detectTable([
  ['Basmati rice', 'Cereals', 'lb'], ['Brown rice', 'Cereals', 'lb'], ['Atta flour', 'Cereals', 'lb'], ['Naan', 'Cereals', 'lb'],
  ['Bread', 'Cereals', 'lb'], ['Pita bread', 'Cereals', 'lb'], ['Spaghetti', 'Cereals', 'lb'], ['Corn flakes', 'Cereals', 'lb'],
  ['Cornflakes', 'Cereals', 'lb'], ['Oats', 'Cereals', 'lb'], ['Red lentils', 'Cereals', 'lb'], ['Toor dal', 'Cereals', 'lb'],
  ['Chana dal', 'Cereals', 'lb'], ['Chickpeas', 'Cereals', 'lb'], ['Kidney beans', 'Cereals', 'lb'], ['Quinoa', 'Cereals', 'lb'],
  ['Semolina', 'Cereals', 'lb'], ['Flour tortillas', 'Cereals', 'lb'], ['Rice flour', 'Cereals', 'lb'], ['Corn flour', 'Cereals', 'lb'],
]));
test('[form] auto-detect: meat names', () => detectTable([
  ['Chicken breast', 'Meats', 'lb'], ['Halal goat', 'Meats', 'lb'], ['Ground beef', 'Meats', 'lb'], ['Lamb chops', 'Meats', 'lb'],
  ['Chicken thighs', 'Meats', 'lb'], ['Beef keema', 'Meats', 'lb'], ['Whole chicken', 'Meats', 'lb'], ['Tilapia', 'Meats', 'lb'],
  ['Salmon fillet', 'Meats', 'lb'], ['Ground turkey', 'Meats', 'lb'], ['Chicken wings', 'Meats', 'lb'],
]));
test('[form] auto-detect: vegetable names', () => detectTable([
  ['Eggplant', 'Vegetables', 'lb'], ['Butternut squash', 'Vegetables', 'lb'], ['Sweet potato', 'Vegetables', 'lb'],
  ['Potatoes', 'Vegetables', 'lb'], ['Red onions', 'Vegetables', 'lb'], ['Tomatoes', 'Vegetables', 'lb'], ['Tomato paste', 'Vegetables', 'lb'],
  ['Frozen peas', 'Vegetables', 'lb'], ['Okra', 'Vegetables', 'lb'], ['Spinach', 'Vegetables', 'lb'], ['Green chilies', 'Vegetables', 'lb'],
  ['Ginger', 'Vegetables', 'lb'], ['Garlic', 'Vegetables', 'lb'], ['Cucumbers', 'Vegetables', 'lb'], ['Carrots', 'Vegetables', 'lb'],
  ['Mushrooms', 'Vegetables', 'lb'], ['Zucchini', 'Vegetables', 'lb'], ['Roma tomatoes', 'Vegetables', 'lb'],
  ['Cauliflower', 'Vegetables', 'each'], ['Cabbage', 'Vegetables', 'each'], ['Lettuce', 'Vegetables', 'each'], ['Cilantro', 'Vegetables', 'each'],
  ['Mint', 'Vegetables', 'each'], ['Corn', 'Vegetables', 'each'], ['Sweet corn', 'Vegetables', 'each'], ['Green onions', 'Vegetables', 'each'],
]));
test('[form] auto-detect: fruit names', () => detectTable([
  ['Pineapple', 'Fruits', 'each'], ['Watermelon', 'Fruits', 'each'], ['Mangoes', 'Fruits', 'each'], ['Avocados', 'Fruits', 'each'],
  ['Pomegranate', 'Fruits', 'each'], ['Coconut', 'Fruits', 'each'], ['Dates', 'Fruits', 'lb'], ['Medjool dates', 'Fruits', 'lb'],
  ['Bananas', 'Fruits', 'lb'], ['Apples', 'Fruits', 'lb'], ['Oranges', 'Fruits', 'lb'], ['Grapes', 'Fruits', 'lb'],
  ['Strawberries', 'Fruits', 'lb'], ['Lemons', 'Fruits', 'lb'], ['Limes', 'Fruits', 'lb'], ['Peaches', 'Fruits', 'lb'],
]));
test('[form] auto-detect: guess note text names the chosen category and unit', async () => {
  const { page, ctx, errors } = await open();
  await page.fill('#fname', 'Eggs');
  eq(await text(page, '#guessNote'), "Set to Dairy, per box of 12. Change either if it's wrong.");
  await page.fill('#fname', '');
  eq(await text(page, '#guessNote'), '');
  await ctx.close(); eq(errors, []);
});

// ---------- auto-detect: bugs ----------
test('[form] auto-detect: "egg noodles" is pasta, not a box of eggs', () => detectTable([
  ['Egg noodles', 'Cereals', 'lb'],
]));
test('[form] auto-detect: "green beans" is a vegetable, not a dry grain', () => detectTable([
  ['Green beans', 'Vegetables', 'lb'], ['Frozen green beans', 'Vegetables', 'lb'],
]));
test('[form] auto-detect: "cherry/plum tomatoes" are vegetables, not fruit', () => detectTable([
  ['Cherry tomatoes', 'Vegetables', 'lb'], ['Plum tomatoes', 'Vegetables', 'lb'],
]));
test('[form] auto-detect: non-dairy "butter" names are not Dairy', async () => {
  const { page, ctx } = await open();
  const bad = [];
  for (const n of ['Peanut butter', 'Almond butter', 'Butter lettuce']) { const g = await detect(page, n); if (g.cat === 'Dairy') bad.push(n + ' -> Dairy/' + g.unit); }
  await ctx.close();
  ok(!bad.length, 'detected as Dairy: ' + bad.join(', '));
});
test('[form] auto-detect: juices and coconut water compare per gallon', () => detectTable([
  ['Orange juice', 'Fruits', 'gal'], ['Apple juice', 'Fruits', 'gal'], ['Mango juice', 'Fruits', 'gal'], ['Coconut water', 'Fruits', 'gal'],
]));
test('[form] auto-detect: liquid creams compare per gallon', () => detectTable([
  ['Heavy cream', 'Dairy', 'gal'], ['Heavy whipping cream', 'Dairy', 'gal'], ['Ice cream', 'Dairy', 'gal'],
]));
test('[form] auto-detect: plural forms are recognized', () => detectTable([
  ['Corn tortillas', 'Cereals', 'lb'], ['Bagels', 'Cereals', 'lb'], ['Kiwis', 'Fruits', 'each'], ['Mangos', 'Fruits', 'each'],
  ['Pineapples', 'Fruits', 'each'], ['Ribeye steaks', 'Meats', 'lb'], ['Sausages', 'Meats', 'lb'], ['Lamb kebabs', 'Meats', 'lb'],
]));
test('[form] auto-detect: "18 eggs" / "eggs 18 ct" compare per box of 18', () => detectTable([
  ['18 eggs', 'Dairy', 'box18'], ['Eggs 18 ct', 'Dairy', 'box18'],
]));
test('[form] auto-detect: common South Asian staples get a guess', () => detectTable([
  ['Roti', 'Cereals', 'lb'], ['Chapati', 'Cereals', 'lb'], ['Paratha', 'Cereals', 'lb'], ['Besan', 'Cereals', 'lb'],
  ['Sooji', 'Cereals', 'lb'], ['Poha', 'Cereals', 'lb'], ['Chick peas', 'Cereals', 'lb'], ['Dahi', 'Dairy', 'lb'], ['Karela', 'Vegetables', 'lb'],
]));
test('[form] auto-detect: a guess made from a partly typed word does not silently stick', async () => {
  const { page, ctx } = await open();
  // typing "Cornstarch" letter by letter matches "corn" (Vegetables/per piece) on the way
  await page.click('#fname'); await page.keyboard.type('Cornstarch');
  const s = await formState(page);
  await ctx.close();
  ok(!(s.cat === 'Vegetables' && s.unit === 'each' && s.note === ''),
    'stale guess from "Corn" kept with no note: ' + JSON.stringify(s));
});
test('[form] auto-detect: typing letter by letter ends on the right guess', async () => {
  const { page, ctx, errors } = await open();
  for (const [n, c, u] of [['eggplant', 'Vegetables', 'lb'], ['corn flakes', 'Cereals', 'lb'], ['chickpeas', 'Cereals', 'lb']]) {
    await page.fill('#fname', ''); await page.click('#fname'); await page.keyboard.type(n);
    const s = await formState(page); eq([s.cat, s.unit], [c, u], n);
  }
  await ctx.close(); eq(errors, []);
});

test('[form] auto-detect: guess note appears even when the guess equals the current values', async () => {
  const { page, ctx } = await open();
  await page.fill('#fname', 'Ghee');  // Dairy/lb == fresh-form defaults
  const note = await text(page, '#guessNote');
  await ctx.close();
  ok(note !== '', 'no "Set to Dairy, per lb" note for Ghee, while Milk gets one; user cannot tell it was recognized');
});

// ---------- manual choice wins ----------
test('[form] manual category choice is not overwritten by later typing', async () => {
  const { page, ctx, errors } = await open();
  await page.fill('#fname', 'Milk');
  await page.selectOption('#fcat', 'Cereals');
  await page.fill('#fname', 'Milk powder chicken');
  const s = await formState(page);
  eq(s.cat, 'Cereals', 'category kept');
  await ctx.close(); eq(errors, []);
});
test('[form] manual compare-by choice (real user select) is not overwritten by later typing', async () => {
  const { page, ctx, errors } = await open();
  await page.fill('#fname', 'Whole milk');
  eq((await formState(page)).unit, 'gal');
  await userSelect(page, '#funit', 'lb');
  await page.fill('#fname', 'Whole milk eggs');
  let s = await formState(page);
  eq(s.unit, 'lb', 'unit kept');
  eq(s.cat, 'Dairy');
  // category untouched -> still auto-detected
  await page.fill('#fname', 'Chicken');
  s = await formState(page);
  eq([s.cat, s.unit], ['Meats', 'lb']);
  await ctx.close(); eq(errors, []);
});

// ---------- compare-by switching & size units ----------
test('[form] auto-detect switching dimension keeps entered prices', async () => {
  const { page, ctx, errors } = await open();
  await setPrice(page, 'walmart', 3.49, 2, 'lb');
  await page.fill('#fname', 'Pineapple');
  eq((await formState(page)).unit, 'each');
  eq(await page.inputValue('#pr-walmart'), '3.49'); eq(await page.inputValue('#sz-walmart'), '2');
  eq(await rateText(page, 'walmart'), '$1.75 per piece');
  await ctx.close(); eq(errors, []);
});
test('[form] size-unit dropdown matches compare-by dimension', async () => {
  const { page, ctx, errors } = await open();
  eq(await sizeOpts(page), ['lb', 'oz', 'kg', 'g']);
  await userSelect(page, '#funit', 'gal');
  eq(await sizeOpts(page), ['gal', 'half gal', 'qt', 'fl oz', 'L', 'ml']);
  await userSelect(page, '#funit', 'box12');
  eq(await sizeOpts(page), ['each', 'dozen', 'box of 14', 'box of 18', 'box of 30', 'pack of 6', 'bunch', 'head']);
  await userSelect(page, '#funit', 'each');
  eq(await sizeOpts(page, 'alaqsa'), ['each', 'dozen', 'box of 14', 'box of 18', 'box of 30', 'pack of 6', 'bunch', 'head']);
  await ctx.close(); eq(errors, []);
});
test('[form] switching compare-by between dimensions keeps prices and sizes', async () => {
  const { page, ctx, errors } = await open();
  await setPrice(page, 'walmart', 3.49, 2, 'lb');
  await setPrice(page, 'alaqsa', 5, 3);
  await userSelect(page, '#funit', 'gal');
  eq(await page.inputValue('#pr-walmart'), '3.49'); eq(await page.inputValue('#sz-walmart'), '2');
  eq(await page.inputValue('#pr-alaqsa'), '5'); eq(await page.inputValue('#sz-alaqsa'), '3');
  eq(await rateText(page, 'walmart'), '$1.75 per gal');
  await userSelect(page, '#funit', 'each');
  eq(await page.inputValue('#pr-walmart'), '3.49');
  eq(await rateText(page, 'walmart'), '$1.75 per piece');
  // same-dimension switch (each -> box12) keeps chosen size unit
  await page.selectOption('#su-walmart', 'dozen');
  await page.selectOption('#funit', 'box12');
  eq(await page.inputValue('#su-walmart'), 'dozen');
  eq(await rateText(page, 'walmart'), '$1.75 per box of 12');
  await ctx.close(); eq(errors, []);
});
test('[form] live rate text normalizes to the compare-by unit', async () => {
  const { page, ctx, errors } = await open();
  eq(await rateText(page, 'walmart'), 'No price');
  await setPrice(page, 'walmart', 2.99, 16, 'oz');
  eq(await rateText(page, 'walmart'), '$2.99 per lb');
  await setPrice(page, 'wegmans', 5, 1, 'kg');
  eq(await rateText(page, 'wegmans'), '$2.27 per lb · 2.2 lb bag');
  await userSelect(page, '#funit', 'gal');
  await setPrice(page, 'walmart', 2.5, 1, 'half gal');
  eq(await rateText(page, 'walmart'), '$5.00 per gal');
  await setPrice(page, 'zubaidah', 1, 32, 'fl oz');
  eq(await rateText(page, 'zubaidah'), '$4.00 per gal');
  await userSelect(page, '#funit', 'box12');
  await setPrice(page, 'walmart', 4.99, 1, 'dozen');
  eq(await rateText(page, 'walmart'), '$4.99 per box of 12');
  await userSelect(page, '#funit', 'box18');
  eq(await rateText(page, 'walmart'), '$7.49 per box of 18');
  await userSelect(page, '#funit', 'each');
  await setPrice(page, 'alaqsa', 3, 1, 'pack of 6');
  eq(await rateText(page, 'alaqsa'), '$0.50 per piece');
  await page.fill('#pr-alaqsa', '');
  eq(await rateText(page, 'alaqsa'), 'No price');
  await ctx.close(); eq(errors, []);
});

// ---------- meat ----------
test('[form] meat: note shown, other stores greyed and marked not used', async () => {
  const { page, ctx, errors } = await open();
  ok(!(await page.isVisible('#meatNote')));
  await setPrice(page, 'walmart', 4, 1);
  await setPrice(page, 'zubaidah', 6, 1);
  await page.fill('#fname', 'Halal goat');
  ok(await page.isVisible('#meatNote'), 'meat note visible');
  for (const s of ['walmart', 'wegmans', 'alaqsa']) {
    ok(await page.$eval('#sb-' + s, e => e.classList.contains('off')), s + ' greyed');
    eq(await rateText(page, s), 'Not used (halal)');
  }
  ok(!(await page.$eval('#sb-zubaidah', e => e.classList.contains('off'))));
  eq(await rateText(page, 'zubaidah'), '$6.00 per lb');
  await page.selectOption('#fcat', 'Vegetables');
  ok(!(await page.isVisible('#meatNote')), 'note hidden again');
  eq(await rateText(page, 'walmart'), '$4.00 per lb');
  await ctx.close(); eq(errors, []);
});
test('[form] meat: non-Zubaidah price inputs are actually disabled', async () => {
  const { page, ctx } = await open();
  await page.fill('#fname', 'Chicken breast');
  const dis = await page.$eval('#pr-walmart', e => e.disabled);
  await ctx.close();
  ok(dis, 'Walmart price input is still editable for meat (only greyed via opacity); its price is saved but never used');
});

// ---------- save validation ----------
test('[form] save: empty or whitespace-only name is rejected', async () => {
  const { page, ctx, errors } = await open();
  await page.click('#save');
  eq(await text(page, '#fmsg'), 'Give the product a name first.');
  await page.fill('#fname', '    ');
  await page.click('#save');
  eq(await text(page, '#fmsg'), 'Give the product a name first.');
  eq((await stored(page)).products, []);
  await ctx.close(); eq(errors, []);
});
test('[form] save: duplicate name is rejected (case-insensitive, trimmed)', async () => {
  const { page, ctx, errors } = await open({ products: [MILK] });
  for (const n of ['whole milk', 'WHOLE MILK', '  Whole milk  ']) {
    await page.fill('#fname', n);
    await page.click('#save');
    ok((await text(page, '#fmsg')).includes('is already in the list'), 'dup msg for ' + JSON.stringify(n));
  }
  eq((await stored(page)).products.length, 1);
  await ctx.close(); eq(errors, []);
});
test('[form] save: duplicate with extra inner whitespace is rejected', async () => {
  const { page, ctx } = await open({ products: [MILK] });
  await page.fill('#fname', 'Whole  milk');
  await page.click('#save');
  const n = (await stored(page)).products.length;
  await ctx.close();
  eq(n, 1, '"Whole  milk" (two spaces) saved as a second product');
});
test('[form] save: negative price is not accepted', async () => {
  const { page, ctx } = await open();
  await page.fill('#fname', 'Okra');
  await setPrice(page, 'walmart', -2, 1);
  await page.click('#save');
  const p = (await stored(page)).products[0];
  await ctx.close();
  ok(!p || !p.prices.walmart || p.prices.walmart.price >= 0, 'saved negative price: ' + JSON.stringify(p && p.prices));
});

// ---------- saved shape & reset ----------
test('[form] save: stored data shape is correct', async () => {
  const { page, ctx, errors } = await open();
  await page.fill('#fname', '  Basmati rice  ');
  await setPrice(page, 'walmart', 12.98, 10, 'lb');
  await setPrice(page, 'alaqsa', 9.5, 4, 'kg');
  await page.fill('#pr-zubaidah', '7'); await page.fill('#sz-zubaidah', '');
  await page.click('#save');
  eq(await text(page, '#fmsg'), 'Saved Basmati rice.');
  const d = await stored(page);
  eq(d.products.length, 1);
  const p = d.products[0];
  eq(Object.keys(p).sort(), ['category', 'id', 'name', 'prices', 'unit', 'updated']);
  eq([p.name, p.category, p.unit], ['Basmati rice', 'Cereals', 'lb']);
  ok(/^p[a-z0-9]+$/.test(p.id), 'id ' + p.id);
  ok(/^\d{4}-\d{2}-\d{2}$/.test(p.updated));
  eq(Object.keys(p.prices).sort(), ['alaqsa', 'walmart', 'zubaidah']);
  const w = p.prices.walmart;
  eq([w.price, w.size, w.unit, w.src], [12.98, 10, 'lb', 'manual']);
  ok(/^\d{4}-\d{2}-\d{2}$/.test(w.at));
  eq([p.prices.alaqsa.size, p.prices.alaqsa.unit], [4, 'kg']);
  eq(p.prices.zubaidah.size, 1, 'blank size defaults to 1');
  await ctx.close(); eq(errors, []);
});
test('[form] save: form resets afterwards', async () => {
  const { page, ctx, errors } = await open();
  await page.fill('#fname', 'Whole milk');
  await userSelect(page, '#funit', 'gal');
  await setPrice(page, 'walmart', 3.5, 1, 'half gal');
  await page.click('#save');
  const s = await formState(page);
  eq(s, { name: '', cat: 'Dairy', unit: 'lb', note: '' });
  eq(await page.inputValue('#pr-walmart'), '');
  eq(await page.inputValue('#sz-walmart'), '1');
  eq(await sizeOpts(page), ['lb', 'oz', 'kg', 'g']);
  eq(await text(page, '#look'), '');
  eq(await text(page, '#formTitle'), 'Add a product to the price list');
  // touched flags reset: next product is auto-detected again
  await page.fill('#fname', 'Eggs');
  eq((await formState(page)).unit, 'box12');
  await ctx.close(); eq(errors, []);
});
test('[form] lookup links appear for the typed name and are URL-encoded', async () => {
  const { page, ctx, errors } = await open();
  await page.fill('#fname', 'Half & half');
  const hrefs = await page.$$eval('#look a', as => as.map(a => a.href));
  eq(hrefs, ['https://www.walmart.com/search?q=Half%20%26%20half', 'https://www.wegmans.com/shop/search?query=Half%20%26%20half']);
  await ctx.close(); eq(errors, []);
});

// ---------- edit flow ----------
async function clickEdit(page, id) {
  await page.goto(page.url().replace(/#.*$/, '') + '#prices');
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('browser only'));
  await page.click(`button[data-ed="${id}"]`);
  await page.waitForSelector('#v-add', { state: 'visible' });
}
test('[form] edit: loads the product into the form', async () => {
  const { page, ctx, errors } = await open({ products: [MILK, EGGS] });
  await clickEdit(page, 'pmilk');
  ok(await page.isVisible('#v-add'), 'form visible');
  eq(await formState(page), { name: 'Whole milk', cat: 'Dairy', unit: 'gal', note: '' });
  eq(await text(page, '#formTitle'), 'Edit Whole milk');
  eq(await text(page, '#save'), 'Save changes');
  ok(await page.isVisible('#cancelEdit'));
  eq(await page.inputValue('#pr-wegmans'), '2.2');
  eq(await page.inputValue('#su-wegmans'), 'half gal');
  eq(await rateText(page, 'wegmans'), '$4.40 per gal');
  eq(await page.inputValue('#pr-zubaidah'), '');
  await ctx.close(); eq(errors, []);
});
test('[form] edit: change and save updates the same product', async () => {
  const { page, ctx, errors } = await open({ products: [MILK, EGGS], list: { items: [{ id: 'pmilk', qty: 2 }] } });
  await clickEdit(page, 'pmilk');
  await page.fill('#pr-walmart', '3.99');
  await page.fill('#pr-wegmans', '');
  await setPrice(page, 'alaqsa', 4.25, 1, 'gal');
  await page.click('#save');
  const d = await stored(page);
  eq(d.products.length, 2);
  const p = d.products.find(x => x.id === 'pmilk');
  eq(p.prices.walmart.price, 3.99);
  ok(!p.prices.wegmans, 'cleared price removed');
  eq(p.prices.alaqsa.price, 4.25);
  eq(d.list.items, [{ id: 'pmilk', qty: 2 }]);
  eq((await formState(page)).name, '');
  eq(await text(page, '#formTitle'), 'Add a product to the price list');
  ok(!(await page.isVisible('#cancelEdit')));
  await ctx.close(); eq(errors, []);
});
test('[form] edit: cancel discards changes and resets the form', async () => {
  const { page, ctx, errors } = await open({ products: [MILK] });
  await clickEdit(page, 'pmilk');
  await page.fill('#pr-walmart', '9.99');
  await page.fill('#fname', 'Renamed');
  await page.click('#cancelEdit');
  eq((await stored(page)).products, [MILK]);
  eq(await formState(page), { name: '', cat: 'Dairy', unit: 'lb', note: '' });
  eq(await page.inputValue('#pr-walmart'), '');
  ok(!(await page.isVisible('#cancelEdit')));
  await ctx.close(); eq(errors, []);
});
test('[form] edit: renaming keeps id, does not re-guess, allows case-only rename, blocks clash', async () => {
  const { page, ctx, errors } = await open({ products: [MILK, EGGS] });
  await clickEdit(page, 'pmilk');
  await page.fill('#fname', 'Eggs');  // clash with other product
  eq(await formState(page).then(s => [s.cat, s.unit]), ['Dairy', 'gal'], 'no re-guess in edit mode');
  await page.click('#save');
  ok((await text(page, '#fmsg')).includes('already in the list'));
  await page.fill('#fname', 'WHOLE MILK');  // case-only rename of itself
  await page.click('#save');
  let d = await stored(page);
  eq(d.products.map(p => [p.id, p.name]), [['pmilk', 'WHOLE MILK'], ['peggs', 'Eggs']]);
  await clickEdit(page, 'pmilk');
  await page.fill('#fname', 'Chicken milk');
  await page.click('#save');
  d = await stored(page);
  eq(d.products.find(p => p.id === 'pmilk'), { ...d.products.find(p => p.id === 'pmilk'), name: 'Chicken milk', category: 'Dairy', unit: 'gal' });
  await ctx.close(); eq(errors, []);
});
test('[form] edit: unknown product typed in shopping list while editing does not overwrite the edited product', async () => {
  const { page, ctx, errors } = await open({ products: [MILK, EGGS] });
  await clickEdit(page, 'pmilk');
  await page.fill('#pick', 'Ghee');
  await page.fill('#pqty', '2');
  await page.click('#addItem');
  const title = await text(page, '#formTitle');
  await page.fill('#pr-zubaidah', '12');
  await page.click('#save');
  const d = await stored(page);
  await ctx.close();
  eq(errors, []);
  const names = d.products.map(p => p.name).sort();
  ok(names.includes('Whole milk') && names.includes('Ghee'),
    'form stayed in edit mode (title "' + title + '"); saving renamed Whole milk -> Ghee. products: ' + JSON.stringify(names) +
    ', list: ' + JSON.stringify(d.list.items));
});
test('[form] edit: saving after the product was deleted does not resurrect it', async () => {
  const { page, ctx } = await open({ products: [MILK, EGGS] });
  await clickEdit(page, 'pmilk');
  await page.evaluate(() => { location.hash = '#prices'; });
  await page.click('button[data-del="pmilk"]'); await page.click('button[data-del="pmilk"]');
  await page.evaluate(() => { location.hash = '#plan'; });
  eq((await stored(page)).products.length, 1);
  await page.click('#save');
  const n = (await stored(page)).products.length;
  await ctx.close();
  eq(n, 1, 'deleted product re-created by Save changes');
});

// ---------- unknown product from the shopping list ----------
test('[form] list flow: unknown product prefills form; saving adds it with the typed qty', async () => {
  const { page, ctx, errors } = await open({ products: [MILK] });
  await page.fill('#pick', '  Ghee ');
  await page.fill('#pqty', '2');
  await page.click('#addItem');
  const fs = await formState(page);
  eq([fs.name, fs.cat, fs.unit], ['Ghee', 'Dairy', 'lb']);
  eq(await text(page, '#pickHint'), 'Not in the price list yet. Fill in its prices below, then save.');
  ok((await text(page, '#look')).includes('Walmart search'));
  eq((await stored(page)).list.items, [], 'nothing added yet');
  await setPrice(page, 'zubaidah', 11.99, 2, 'lb');
  await page.click('#save');
  const d = await stored(page);
  const p = d.products.find(x => x.name === 'Ghee');
  ok(p, 'saved');
  eq(d.list.items, [{ id: p.id, qty: 2 }]);
  eq(await page.inputValue('#pick'), '');
  eq(await text(page, '#pickHint'), 'Added to your list.');
  eq(await page.$$eval('#slist li', ls => ls.length), 1);
  await ctx.close(); eq(errors, []);
});
test('[form] list flow: qty changed before saving is the qty added; Enter key works', async () => {
  const { page, ctx, errors } = await open();
  await page.fill('#pick', 'Halal goat');
  await page.press('#pick', 'Enter');
  eq((await formState(page)).cat, 'Meats');
  await page.fill('#pqty', '3.5');
  await page.fill('#pr-zubaidah', '9');
  await page.click('#save');
  const d = await stored(page);
  eq(d.list.items.map(i => i.qty), [3.5]);
  await ctx.close(); eq(errors, []);
});
test('[form] list flow: a later unrelated save does not add to the list after user moved on', async () => {
  const { page, ctx, errors } = await open();
  await page.fill('#pick', 'Ghee');
  await page.click('#addItem');
  await page.fill('#pick', '');  // user clears pick box: hint resets
  await page.fill('#fname', 'Okra');
  await page.click('#save');
  eq((await stored(page)).list.items, []);
  await ctx.close(); eq(errors, []);
});
test('[form] list flow: qty box resets to 1 after the new product is added', async () => {
  const { page, ctx } = await open();
  await page.fill('#pick', 'Ghee'); await page.fill('#pqty', '4');
  await page.click('#addItem');
  await page.click('#save');
  const q = await page.inputValue('#pqty');
  await ctx.close();
  eq(q, '1', 'normal Add resets qty to 1, this path leaves it at 4 so the next item silently gets qty 4');
});

// ---------- pick hint ----------
test('[form] pick hint: unit wording for lb / each / gal products', async () => {
  const { page, ctx, errors } = await open({ products: [MILK, BAN, P('pmango', 'Mango', 'Fruits', 'each', {})] });
  await page.fill('#pick', 'mango'); eq(await text(page, '#pickHint'), 'Priced per piece. Pick another size if you\'re buying a different one.');
  await page.fill('#pick', 'Bananas'); eq(await text(page, '#pickHint'), 'Priced per lb. Pick another size if you\'re buying a different one.');
  await page.fill('#pick', 'whole milk'); eq(await text(page, '#pickHint'), 'Priced per gal. Pick another size if you\'re buying a different one.');
  await ctx.close(); eq(errors, []);
});
test('[form] pick hint: box products read "boxes of 12", not "box of 12es"', async () => {
  const { page, ctx } = await open({ products: [EGGS] });
  await page.fill('#pick', 'Eggs');
  const t = await text(page, '#pickHint');
  await ctx.close();
  eq(t, 'Priced per box of 12. Pick another size if you\'re buying a different one.');
});
test('[form] pick hint: default hint text is consistent', async () => {
  const { page, ctx } = await open({ products: [EGGS] });
  const initial = await text(page, '#pickHint');
  await page.fill('#pick', 'Eg'); await page.fill('#pick', '');
  const afterTyping = await text(page, '#pickHint');
  await ctx.close();
  eq(afterTyping, initial, 'default hint changes after typing (initial omits "box" though egg boxes exist)');
});

// ---------- misc ----------
test('[form] estimate button is hidden when Claude is not available', async () => {
  const { page, ctx } = await open();
  const vis = await page.isVisible('#estimate');
  await ctx.close();
  ok(!vis, 'estimate button visible in browser-only mode');
});


}

// =====================================================================
// [ui] section
// =====================================================================
{
// UI / list / price table / tabs / persistence / robustness tests.
// Run: node tests/agent-ui.test.js [name-filter]
const path = require('path');
const { APP, open, P, stored, text, test, eq, ok, getBrowser } = require('./harness');

const MILK = P('milk', 'Milk', 'Dairy', 'gal', { walmart: [3, 1, 'gal'], wegmans: [4, 1, 'gal', 'estimate'], zubaidah: [2, 0.5, 'gal', 'web'] });
const RICE = P('rice', 'Basmati rice', 'Cereals', 'lb', { walmart: [10, 10, 'lb'], alaqsa: [10, 160, 'oz'] }); // both $1.00/lb (tie)
const LAMB = P('lamb', 'Lamb chops', 'Meats', 'lb', { walmart: [1, 1, 'lb'], zubaidah: [9, 1, 'lb'] });
const APPLE = P('apple', 'Apples', 'Fruits', 'lb', { wegmans: [2, 1, 'lb'] });
const EGGS = P('eggs', 'Eggs', 'Dairy', 'box12', { walmart: [3, 12, 'each'] });
const BASE = [MILK, RICE, LAMB, APPLE, EGGS];

async function withApp(data, opts, fn) {
  const r = await open(data, opts);
  try { await fn(r); } finally { await r.ctx.close(); }
}
// Click a nav tab and wait for the hashchange-driven route() to show the view.
async function nav(page, which) {
  await page.click('#t-' + which);
  await page.waitForSelector('#v-' + which + ':not(.hide)');
}
// NOTE: harness.open() re-seeds on every reload under file:// (sessionStorage is not kept across
// reloads there), so reload tests use this opener, which guards the seed with a localStorage flag.
async function openPersist(data, opts = {}) {
  const b = await getBrowser();
  const ctx = await b.newContext({ viewport: opts.viewport || { width: 1280, height: 900 } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  const seed = JSON.stringify({ products: data.products || [], list: data.list || { items: [] }, settings: data.settings || {} });
  await page.addInitScript(s => { if (!localStorage.getItem('__seeded')) { localStorage.setItem('gco-v1', s); localStorage.setItem('__seeded', '1'); } }, seed);
  await page.goto(APP + (opts.hash || ''));
  await ready(page);
  return { page, errors, ctx };
}
const ready = page => page.waitForFunction(() => document.querySelector('#status').textContent.includes('browser only'), null, { timeout: 8000 });
async function reload(page) { await page.reload(); await ready(page); }
const noErr = errors => eq(errors, [], 'page/console errors');
const visible = (page, sel) => page.locator(sel).isVisible();
const listNames = page => page.$$eval('#slist li > span:first-child', els => els.map(e => e.firstChild.textContent));
const rowNames = page => page.$$eval('#ptable tbody tr td:first-child strong', els => els.map(e => e.textContent));
const row = (page, name) => page.locator('#ptable tbody tr', { has: page.locator('strong', { hasText: name }) });
async function addItem(page, name, qty) {
  await page.fill('#pick', name);
  if (qty != null) await page.fill('#pqty', String(qty));
  await page.click('#addItem');
}

// ---------------- tabs ----------------
test('[ui] tabs: no hash shows plan tab', () => withApp({ products: BASE }, {}, async ({ page, errors }) => {
  ok(await visible(page, '#v-plan') && await visible(page, '#v-add'), 'plan + add visible');
  ok(!(await visible(page, '#v-prices')), 'prices hidden');
  ok(await page.locator('#t-plan.on').count() === 1, 'plan tab marked on');
  noErr(errors);
}));

test('[ui] tabs: #prices initial hash shows price list', () => withApp({ products: BASE }, { hash: '#prices' }, async ({ page, errors }) => {
  ok(await visible(page, '#v-prices'), 'prices visible');
  ok(!(await visible(page, '#v-plan')) && !(await visible(page, '#v-add')), 'plan hidden');
  ok(await page.locator('#t-prices.on').count() === 1);
  noErr(errors);
}));

test('[ui] tabs: unknown hash falls back to plan', () => withApp({ products: BASE }, { hash: '#nope' }, async ({ page }) => {
  ok(await visible(page, '#v-plan') && !(await visible(page, '#v-prices')));
}));

test('[ui] tabs: clicking nav switches views both ways, back button works', () => withApp({ products: BASE }, {}, async ({ page, errors }) => {
  await nav(page, 'prices');
  ok(await visible(page, '#v-prices') && !(await visible(page, '#v-plan')));
  await nav(page, 'plan');
  ok(await visible(page, '#v-plan') && !(await visible(page, '#v-prices')));
  await page.goBack(); await page.waitForTimeout(100);
  ok(await visible(page, '#v-prices'), 'back returns to prices');
  noErr(errors);
}));

// BUG: <div id="plan"> collides with the #plan tab anchor, so the browser jumps to it.
test('[ui] tabs: loading #plan does not scroll past the header (id="plan" collision)', () => withApp({ products: BASE }, { hash: '#plan' }, async ({ page }) => {
  await page.waitForTimeout(200);
  eq(await page.evaluate(() => scrollY), 0, 'page scrolled on load with #plan');
}));
test('[ui] tabs: clicking "Plan my shopping" while on plan does not jump the page', () => withApp({ products: BASE }, {}, async ({ page }) => {
  await page.click('#t-plan'); await page.waitForTimeout(200);
  eq(await page.evaluate(() => scrollY), 0, 'page jumped to #plan div');
}));

// ---------------- shopping list ----------------
test('[ui] list: add by exact name, input resets', () => withApp({ products: BASE }, {}, async ({ page, errors }) => {
  await addItem(page, 'Milk', 2);
  eq(await listNames(page), ['Milk']);
  eq((await stored(page)).list.items, [{ id: 'milk', qty: 2 }]);
  eq(await page.inputValue('#pick'), ''); eq(await page.inputValue('#pqty'), '1');
  ok(!(await visible(page, '#emptyList')), 'empty message hidden');
  ok((await text(page, '#planOut')).includes('$6.00'), 'plan total = 2 gal * $3/gal at Walmart');
  noErr(errors);
}));

test('[ui] list: add is case-insensitive and trims; Enter key adds', () => withApp({ products: BASE }, {}, async ({ page }) => {
  await addItem(page, '  mIlK ');
  await page.fill('#pick', 'basmati RICE'); await page.press('#pick', 'Enter');
  eq((await stored(page)).list.items, [{ id: 'milk', qty: 1 }, { id: 'rice', qty: 1 }]);
}));

test('[ui] list: adding same product twice sums quantity', () => withApp({ products: BASE }, {}, async ({ page }) => {
  await addItem(page, 'Apples', 2); await addItem(page, 'apples', 1.5);
  eq((await stored(page)).list.items, [{ id: 'apple', qty: 3.5 }]);
  eq(await listNames(page), ['Apples']);
}));

test('[ui] list: unknown name prefills the add-product form', () => withApp({ products: BASE }, {}, async ({ page }) => {
  await addItem(page, 'Dragonfruit');
  eq(await page.inputValue('#fname'), 'Dragonfruit');
  ok((await text(page, '#pickHint')).startsWith('Not in the price list'));
  eq((await stored(page)).list.items, []);
}));

test('[ui] list: empty name does nothing', () => withApp({ products: BASE }, {}, async ({ page, errors }) => {
  await addItem(page, '   ');
  eq((await stored(page)).list.items, []); eq(await page.inputValue('#fname'), '');
  noErr(errors);
}));

test('[ui] list: Add with qty 0 is rejected, blank defaults to 1', () => withApp({ products: BASE }, {}, async ({ page }) => {
  await addItem(page, 'Milk', 0); await addItem(page, 'Apples', '');
  eq((await stored(page)).list.items, [{ id: 'apple', qty: 1 }]);
}));

// BUG: negative quantity accepted by Add -> negative plan total
test('[ui] list: Add with negative qty is rejected/clamped (no negative totals)', () => withApp({ products: BASE }, {}, async ({ page }) => {
  await addItem(page, 'Milk', -3);
  const items = (await stored(page)).list.items;
  ok(items.every(i => i.qty >= 0), 'stored negative qty: ' + JSON.stringify(items));
  ok(!(await text(page, '#planOut')).includes('-'), 'plan shows a negative amount: ' + (await text(page, '#planOut')).slice(0, 80));
}));

// BUG: editing a list quantity to a negative number is stored and priced
test('[ui] list: editing qty to negative is clamped to >= 0', () => withApp({ products: BASE, list: { items: [{ id: 'milk', qty: 1 }] } }, {}, async ({ page }) => {
  await page.fill('#slist input', '-2'); await page.press('#slist input', 'Tab');
  const q = (await stored(page)).list.items[0].qty;
  ok(q >= 0, 'stored qty ' + q);
  ok(!(await text(page, '#planOut')).includes('-$'), 'negative total in plan');
}));

test('[ui] list: editing qty updates plan and storage; blank becomes 0', () => withApp({ products: BASE, list: { items: [{ id: 'milk', qty: 1 }] } }, {}, async ({ page, errors }) => {
  await page.fill('#slist input', '3'); await page.press('#slist input', 'Tab');
  eq((await stored(page)).list.items[0].qty, 3);
  ok((await text(page, '#planOut')).includes('$9.00'));
  await page.fill('#slist input', ''); await page.press('#slist input', 'Tab');
  eq((await stored(page)).list.items[0].qty, 0);
  noErr(errors);
}));

test('[ui] list: remove and clear', () => withApp({ products: BASE, list: { items: [{ id: 'milk', qty: 1 }, { id: 'rice', qty: 2 }, { id: 'apple', qty: 1 }] } }, {}, async ({ page, errors }) => {
  await page.click('#slist button[data-rm="rice"]');
  eq(await listNames(page), ['Milk', 'Apples']);
  eq((await stored(page)).list.items.map(i => i.id), ['milk', 'apple']);
  await page.click('#clearList');
  eq(await listNames(page), []); eq((await stored(page)).list.items, []);
  ok(await visible(page, '#emptyList'));
  ok((await text(page, '#planOut')).includes('$0.00'));
  noErr(errors);
}));

// BUG: hint pluralization: "box of 12es"
test('[ui] list: pick hint pluralizes box units correctly', () => withApp({ products: BASE }, {}, async ({ page }) => {
  await page.fill('#pick', 'Eggs');
  const h = await text(page, '#pickHint');
  ok(!/12es|18es/.test(h), 'hint reads: ' + h);
}));

// BUG: fmtQty leaves a trailing "." (1.999 -> "2.")
test('[ui] plan: receipt quantity formatting has no trailing dot', () => withApp({ products: BASE, list: { items: [{ id: 'apple', qty: 1.999 }] } }, {}, async ({ page }) => {
  const t = await text(page, '#planOut .rcpt');
  ok(!/\d\.\s/.test(t), 'receipt shows: ' + t.replace(/\n/g, ' | '));
}));

// BUG (low): float accumulation shown raw in the qty input
test('[ui] list: summed decimal quantities display cleanly (0.1 + 0.2)', () => withApp({ products: BASE }, {}, async ({ page }) => {
  await addItem(page, 'Apples', 0.1); await addItem(page, 'Apples', 0.2);
  const v = await page.inputValue('#slist input');
  ok(v.length <= 6, 'qty input shows ' + v);
}));

// BUG (low): Enter in the qty field does nothing
test('[ui] list: pressing Enter in the qty field adds the item', () => withApp({ products: BASE }, {}, async ({ page }) => {
  await page.fill('#pick', 'Milk'); await page.fill('#pqty', '2'); await page.press('#pqty', 'Enter');
  eq((await stored(page)).list.items, [{ id: 'milk', qty: 2 }]);
}));

test('[ui] list: item referencing a deleted product is ignored without errors', () => withApp({ products: BASE, list: { items: [{ id: 'gone', qty: 2 }] } }, {}, async ({ page, errors }) => {
  eq(await listNames(page), []);
  ok(await visible(page, '#emptyList'));
  ok((await text(page, '#planOut')).includes('$0.00'));
  await addItem(page, 'Milk');
  eq(await listNames(page), ['Milk']);
  noErr(errors);
}));

// ---------------- persistence ----------------
test('[ui] persist: list, products, trip and area survive reload', async () => {
  const { page, errors, ctx } = await openPersist({ products: BASE });
  try {
    await addItem(page, 'Milk', 2);
    await page.click('summary:has-text("Trip settings")');
    await page.fill('#trip', '7');
    await nav(page, 'prices');
    await row(page, 'Apples').locator('[data-del]').click(); await page.waitForFunction(() => [...document.querySelectorAll('[data-del]')].some(b => b.textContent === 'Delete?'));
    await row(page, 'Apples').locator('[data-del]').click(); await page.waitForFunction(() => ![...document.querySelectorAll('#ptable strong')].some(e => e.textContent === 'Apples'));
    await page.fill('#area', 'Rochester 14623'); await page.press('#area', 'Tab');
    await page.waitForTimeout(800);
    await reload(page);
    eq((await rowNames(page)).length, 4, 'deleted product stays deleted');
    eq(await page.inputValue('#area'), 'Rochester 14623');
    await nav(page, 'plan');
    eq(await listNames(page), ['Milk']);
    eq((await stored(page)).list.items, [{ id: 'milk', qty: 2 }]);
    eq((await stored(page)).settings.trip, 7); eq(await page.inputValue('#trip'), '7'); eq(await page.textContent('#tripV'), '7');
    noErr(errors);
  } finally { await ctx.close(); }
});

test('[ui] persist: product added via form and edited survives reload', async () => {
  const { page, errors, ctx } = await openPersist({ products: BASE });
  try {
    await page.fill('#fname', 'Tahini'); await page.fill('#pr-alaqsa', '5'); await page.click('#save'); await page.waitForFunction(() => document.querySelector('#fmsg').textContent.startsWith('Saved'));
    const msg = await page.innerText('#fmsg');
    await reload(page);
    const names = await page.$$eval('#plist option', o => o.map(x => x.value));
    ok(names.includes('Tahini'), 'Tahini missing after reload; save said: ' + msg + '; list: ' + names.join(', '));
    noErr(errors);
  } finally { await ctx.close(); }
});

// BUG (low): settings are debounced 600ms with no flush on unload -> lost if page closes quickly
test('[ui] persist: trip setting saved even if page is reloaded right away', async () => {
  const { page, ctx } = await openPersist({ products: BASE });
  try {
    await page.click('summary:has-text("Trip settings")');
    await page.fill('#trip', '5');
    // the app must write the setting at once (it used to wait 600 ms); check storage directly,
    // then reload after a pause so Chromium's own async localStorage commit isn't what's tested
    eq((await stored(page)).settings.trip, 5, 'trip not saved immediately');
    await page.waitForTimeout(1000);
    await reload(page);
    eq(await page.inputValue('#trip'), '5', 'trip setting lost');
  } finally { await ctx.close(); }
});

// ---------------- price table ----------------
test('[ui] table: sort by category order then name; chip counts', () => withApp({ products: BASE }, { hash: '#prices' }, async ({ page, errors }) => {
  eq(await rowNames(page), ['Eggs', 'Milk', 'Apples', 'Basmati rice', 'Lamb chops']);
  const chips = await page.$$eval('#cats .chip', els => els.map(e => e.textContent.replace(/\s+/g, ' ').trim()));
  eq(chips, ['All 5', 'Dairy 2', 'Vegetables 0', 'Fruits 1', 'Cereals 1', 'Meats 1']);
  noErr(errors);
}));

test('[ui] table: chip filter and search combine', () => withApp({ products: BASE }, { hash: '#prices' }, async ({ page }) => {
  await page.click('#cats [data-c="Dairy"]');
  eq(await rowNames(page), ['Eggs', 'Milk']);
  ok(await page.locator('#cats [data-c="Dairy"].on').count() === 1);
  await page.fill('#q', 'MIL');
  eq(await rowNames(page), ['Milk']);
  await page.click('#cats [data-c="All"]');
  eq(await rowNames(page), ['Milk']);
  await page.fill('#q', '');
  eq((await rowNames(page)).length, 5);
}));

// BUG (low): no feedback when search/filter matches nothing
test('[ui] table: search with no matches shows a "no matches" message', () => withApp({ products: BASE }, { hash: '#prices' }, async ({ page }) => {
  await page.fill('#q', 'zzzz');
  eq(await rowNames(page), []);
  const t = await text(page, '#v-prices');
  ok(/no (products|match|results)/i.test(t), 'no empty-result message shown');
}));

test('[ui] table: cheapest highlighted, ties both highlighted, meat Zubaidah only, halal n/a', () => withApp({ products: BASE }, { hash: '#prices' }, async ({ page }) => {
  const best = async n => row(page, n).locator('.best').allInnerTexts();
  // Milk: walmart 3, wegmans 4, zubaidah 4 (2/0.5) -> walmart only
  const milkCells = await row(page, 'Milk').locator('td').allInnerTexts();
  eq(await best('Milk'), ['$3.00']);
  ok(milkCells[4].includes('$4.00'));
  eq(await best('Basmati rice'), ['$1.00', '$1.00'], 'tie should highlight both');
  const lamb = await row(page, 'Lamb chops').locator('td').allInnerTexts();
  eq([lamb[2], lamb[3], lamb[5]].map(s => s.trim()), ['halal: n/a', 'halal: n/a', 'halal: n/a']);
  eq(await best('Lamb chops'), ['$9.00']);
  const apple = await row(page, 'Apples').locator('td').allInnerTexts();
  eq(apple[2].trim(), '–');
}));

test('[ui] table: source labels (estimate / from website / manual)', () => withApp({ products: BASE }, { hash: '#prices' }, async ({ page }) => {
  const c = await row(page, 'Milk').locator('td').allInnerTexts();
  ok(/\$3\.00 \/ 1 gal$/.test(c[2].trim()), 'manual: ' + c[2]);
  ok(c[3].includes('estimate'), 'wegmans estimate: ' + c[3]);
  ok(c[4].includes('from website') && c[4].includes('$2.00 / 0.5 gal'), 'zubaidah web: ' + c[4]);
  ok((await text(page, '#ptable')).includes('per box of 12'));
}));

test('[ui] table: + List adds to shopping list, button feedback', () => withApp({ products: BASE }, { hash: '#prices' }, async ({ page, errors }) => {
  const b = row(page, 'Apples').locator('[data-add]');
  await b.click(); eq(await b.innerText(), 'Added');
  await b.click();
  eq((await stored(page)).list.items, [{ id: 'apple', qty: 2 }]);
  await page.waitForTimeout(1300); eq(await b.innerText(), '+ List');
  noErr(errors);
}));

test('[ui] table: delete needs two clicks, resets after 3s, removes from list', () => withApp({ products: BASE, list: { items: [{ id: 'milk', qty: 1 }, { id: 'rice', qty: 1 }] } }, { hash: '#prices' }, async ({ page, errors }) => {
  const d = row(page, 'Milk').locator('[data-del]');
  await d.click(); eq(await d.innerText(), 'Delete?');
  await page.waitForTimeout(3200); eq(await d.innerText(), '✕');
  await d.click(); await d.click();
  ok(!(await rowNames(page)).includes('Milk'));
  const s = await stored(page);
  ok(!s.products.some(p => p.id === 'milk'));
  eq(s.list.items.map(i => i.id), ['rice']);
  ok(!(await page.$$eval('#plist option', o => o.map(x => x.value))).includes('Milk'), 'datalist updated');
  noErr(errors);
}));

// BUG: table re-render resets the button label but pendingDel survives -> one-click delete
test('[ui] table: after a re-render, a single click on ✕ does not delete', () => withApp({ products: BASE }, { hash: '#prices' }, async ({ page }) => {
  await row(page, 'Milk').locator('[data-del]').click();
  await page.fill('#q', 'mil'); // re-renders table; button shows ✕ again
  eq(await row(page, 'Milk').locator('[data-del]').innerText(), '✕');
  await row(page, 'Milk').locator('[data-del]').click();
  ok((await rowNames(page)).includes('Milk'), 'Milk deleted with a single click on a button labelled ✕');
}));

// BUG: arming a second row leaves the first row stuck on "Delete?"
test('[ui] table: arming delete on another row resets the first row label', () => withApp({ products: BASE }, { hash: '#prices' }, async ({ page }) => {
  await row(page, 'Milk').locator('[data-del]').click();
  await row(page, 'Apples').locator('[data-del]').click();
  await page.waitForTimeout(3300);
  eq(await row(page, 'Milk').locator('[data-del]').innerText(), '✕', 'Milk button stuck on "Delete?"');
}));

test('[ui] table: Edit jumps to plan tab with form prefilled; save keeps id', () => withApp({ products: BASE }, { hash: '#prices' }, async ({ page, errors }) => {
  await row(page, 'Milk').locator('[data-ed]').click();
  await page.waitForTimeout(200);
  ok(await visible(page, '#v-add') && !(await visible(page, '#v-prices')));
  eq(await text(page, '#formTitle'), 'Edit Milk');
  eq(await page.inputValue('#fname'), 'Milk'); eq(await page.inputValue('#fcat'), 'Dairy'); eq(await page.inputValue('#funit'), 'gal');
  eq(await page.inputValue('#pr-walmart'), '3'); eq(await page.inputValue('#sz-zubaidah'), '0.5');
  eq(await page.inputValue('#pr-alaqsa'), '');
  ok(await visible(page, '#cancelEdit'));
  await page.fill('#pr-walmart', '2.5'); await page.click('#save');
  const s = await stored(page);
  eq(s.products.filter(p => p.name === 'Milk').map(p => [p.id, p.prices.walmart.price]), [['milk', 2.5]]);
  eq(s.products.find(p => p.id === 'milk').prices.zubaidah.src, 'web', 'src preserved');
  noErr(errors);
}));

// BUG: deleting the product being edited, then saving, resurrects it
test('[ui] table: deleting a product that is open in the edit form cancels the edit', () => withApp({ products: BASE }, { hash: '#prices' }, async ({ page }) => {
  await row(page, 'Apples').locator('[data-ed]').click();
  await nav(page, 'prices');
  const d = row(page, 'Apples').locator('[data-del]'); await d.click(); await d.click();
  await nav(page, 'plan');
  ok(!(await text(page, '#formTitle')).startsWith('Edit'), 'form still says "' + (await text(page, '#formTitle')) + '"');
}));

// ---------------- XSS / injection ----------------
test('[ui] xss: HTML in name/category/unit/size/updated is rendered as text everywhere', async () => {
  const bad = '<img src=x onerror="window.__x=1">';
  const p = P('x"><b>', bad, '<i>Cat</i>', bad, { walmart: [2, '<b>1</b>', bad, 'web'], zubaidah: [1, 1, 'lb'] });
  p.updated = bad;
  const q = P('y', 'Quote "\' & <svg onload=window.__x=2>', 'Dairy', 'lb', { walmart: [1, 1, 'lb'] });
  await withApp({ products: [p, q], list: { items: [{ id: 'x"><b>', qty: 1 }, { id: 'y', qty: 1 }] } }, {}, async ({ page, errors }) => {
    let dialog = false; page.on('dialog', d => { dialog = true; d.dismiss(); });
    const scan = async () => page.evaluate(() => ({ x: window.__x, img: document.querySelectorAll('main img, main svg, main b, main i').length }));
    eq(await scan(), { x: undefined, img: 0 }, 'plan tab');
    ok((await listNames(page)).includes(bad), 'name shown literally in list');
    await nav(page, 'prices');
    eq(await scan(), { x: undefined, img: 0 }, 'prices tab');
    ok((await text(page, '#ptable')).includes(bad));
    await row(page, 'Quote').locator('[data-ed]').click();
    await nav(page, 'prices'); await row(page, bad).locator('[data-add]').click();
    eq((await stored(page)).list.items.find(i => i.id === 'x"><b>').qty, 2, 'id with quotes round-trips through data-attributes');
    eq(await scan(), { x: undefined, img: 0 });
    ok(!dialog); noErr(errors);
  });
});

// ---------------- corrupted storage ----------------
async function openRaw(raw, opts = {}) {
  const b = await getBrowser();
  const ctx = await b.newContext({ viewport: opts.viewport || { width: 1280, height: 900 } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.addInitScript(s => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('gco-v1', s); sessionStorage.setItem('seeded', '1'); } }, raw);
  await page.goto(APP + (opts.hash || ''));
  const booted = await page.waitForFunction(() => document.querySelector('#status').textContent.includes('browser only'), null, { timeout: 5000 }).then(() => true, () => false);
  return { page, errors, ctx, booted };
}
async function rawCase(raw, check) {
  const r = await openRaw(raw);
  try {
    ok(r.booted && !r.errors.length, 'app failed to boot: ' + r.errors.join('; '));
    if (check) await check(r.page);
  } finally { await r.ctx.close(); }
}

test('[ui] corrupt: invalid JSON boots with empty state, and app still works', () => rawCase('{not json', async page => {
  ok(await visible(page, '#emptyList'));
  await nav(page, 'prices'); ok(await visible(page, '#emptyPrices'));
}));
test('[ui] corrupt: null fields / empty object boot', () => rawCase(JSON.stringify({ products: null, list: null, settings: null })));
test('[ui] corrupt: product with prices null or missing works', () => rawCase(JSON.stringify({
  products: [{ id: 'a', name: 'NoPrices', category: 'Dairy', unit: 'lb' }, { id: 'b', name: 'NullPrices', category: 'Dairy', unit: 'lb', prices: null }],
  list: { items: [{ id: 'a', qty: 1 }, { id: 'b', qty: 1 }] }, settings: {}
}), async page => {
  ok((await text(page, '#planOut')).includes('None of the items'));
  await nav(page, 'prices'); eq((await rowNames(page)).length, 2);
  await row(page, 'NoPrices').locator('[data-ed]').click();
  eq(await page.inputValue('#fname'), 'NoPrices');
}));
// BUG: missing list.items crashes boot
test('[ui] corrupt: list without items array does not crash', () => rawCase(JSON.stringify({ products: [MILK], list: {}, settings: {} })));
test('[ui] corrupt: list.items not an array does not crash', () => rawCase(JSON.stringify({ products: [MILK], list: { items: 'x' }, settings: {} })));
// BUG: products not an array crashes boot
test('[ui] corrupt: products stored as an object does not crash', () => rawCase(JSON.stringify({ products: { a: MILK }, list: { items: [] }, settings: {} })));
// BUG: product without a name crashes boot (localeCompare on undefined)
test('[ui] corrupt: product without a name does not crash', () => rawCase(JSON.stringify({ products: [MILK, { id: 'n', category: 'Dairy', unit: 'lb', prices: {} }], list: { items: [] }, settings: {} })));
// BUG: product without unit throws on typing its name in the picker
test('[ui] corrupt: typing a product with missing unit in the picker does not throw', () => rawCase(JSON.stringify({ products: [{ id: 'u', name: 'Mystery', category: 'Dairy', prices: {} }], list: { items: [] }, settings: {} }), async page => {
  const errs = []; page.on('pageerror', e => errs.push(String(e)));
  await page.fill('#pick', 'Mystery'); await page.waitForTimeout(50);
  eq(errs, []);
}));

// ---------------- empty states ----------------
test('[ui] empty: no products and no list', () => withApp({}, {}, async ({ page, errors }) => {
  ok(await visible(page, '#emptyList'));
  ok((await text(page, '#planOut')).includes('$0.00'));
  await page.click('#clearList');
  await nav(page, 'prices');
  ok(await visible(page, '#emptyPrices'));
  eq(await page.locator('#ptable tbody tr').count(), 0);
  noErr(errors);
}));

test('[ui] empty: list items all unpriced show warning', () => withApp({ products: [P('z', 'Zaatar', 'Cereals', 'lb', {})], list: { items: [{ id: 'z', qty: 1 }] } }, {}, async ({ page }) => {
  ok((await text(page, '#planOut')).includes('None of the items on your list have prices yet'));
}));

// ---------------- mobile ----------------
const MOBILE = { viewport: { width: 375, height: 800 } };
async function overflowers(page, skip = '#estimate') {
  return page.evaluate(skip => [...document.querySelectorAll('body *')].filter(e => {
    if (!e.offsetParent && getComputedStyle(e).position !== 'fixed') return false;
    const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < -1);
  }).filter(e => !skip || !e.matches(skip)).map(e => e.tagName + (e.id ? '#' + e.id : '') + '.' + e.className).slice(0, 8), skip);
}
test('[ui] mobile: price table stacks with correct cell labels and no overflow', () => withApp({ products: BASE }, { ...MOBILE, hash: '#prices' }, async ({ page, errors }) => {
  ok(!(await page.locator('#ptable thead').isVisible()), 'thead hidden');
  const labels = await row(page, 'Milk').locator('td').evaluateAll(t => t.map(c => c.dataset.l));
  eq(labels, ['Product', 'Unit', 'Walmart', 'Wegmans', 'Zubaidah', 'Al-Aqsa', '']);
  eq(await overflowers(page), []);
  noErr(errors);
}));
test('[ui] mobile: plan tab with list has no horizontal overflow', () => withApp({ products: BASE, list: { items: BASE.map(p => ({ id: p.id, qty: 1 })) } }, MOBILE, async ({ page, errors }) => {
  eq(await overflowers(page), []);
  noErr(errors);
}));
// BUG (low): long unbroken product names overflow their containers (body has overflow-x:clip so it's silently cut)
test('[ui] mobile: long unbroken product name does not overflow', () => withApp({ products: [P('l', 'Supercalifragilisticexpialidocious-organic-greek-yogurt', 'Dairy', 'lb', { walmart: [1, 1, 'lb'] })], list: { items: [{ id: 'l', qty: 1 }] } }, MOBILE, async ({ page }) => {
  const o1 = await overflowers(page);
  const inList = await page.$eval('#slist li > span:first-child', e => e.scrollWidth > e.clientWidth + 1);
  await nav(page, 'prices');
  const o2 = await overflowers(page);
  ok(!o1.length && !o2.length && !inList, 'overflow: plan=' + JSON.stringify(o1) + ' listSpan=' + inList + ' prices=' + JSON.stringify(o2));
}));

// BUG (low): "Estimate Walmart and Wegmans prices with Claude" button is flex:0 0 auto and wider than a 375px screen
test('[ui] mobile: form buttons fit the 375px viewport', () => withApp({ products: BASE }, MOBILE, async ({ page }) => {
  const r = await page.$eval('#estimate', e => e.getBoundingClientRect().right);
  ok(r <= 375, '#estimate right edge at ' + r + 'px');
}));

// ---------------- misc ----------------
// BUG (low): README says estimate feature is hidden outside Claude, but the button shows
test('[ui] misc: estimate button hidden when running outside Claude', () => withApp({ products: BASE }, {}, async ({ page }) => {
  ok(!(await visible(page, '#estimate')), 'estimate button visible but can only say "not available"');
}));

test('[ui] misc: full happy path produces no console errors', () => withApp({ products: BASE }, {}, async ({ page, errors }) => {
  await addItem(page, 'Milk', 2); await addItem(page, 'Lamb chops', 1); await addItem(page, 'Basmati rice', 3);
  await page.click('summary:has-text("Trip settings")'); await page.fill('#trip', '15');
  const t = await text(page, '#planOut');
  ok(/1 store/.test(t) || /2 stores/.test(t), t.slice(0, 60));
  await nav(page, 'prices'); await page.click('#cats [data-c="Meats"]');
  eq(await rowNames(page), ['Lamb chops']);
  noErr(errors);
}));


}

// =====================================================================
// [halal-fish-units] section: fish exception, chicken cuts, unit next to Qty
// =====================================================================
{
const { open, P, stored, text, test, eq, ok } = require('./harness');
const withPage = async (data, fn, opts) => { const o = await open(data, opts); try { await fn(o.page, o.errors); eq(o.errors, [], 'page errors'); } finally { await o.ctx.close(); } };
const FOODS = [
  P('fish', 'Salmon fillet', 'Meats', 'lb', { walmart: [8, 1, 'lb'], zubaidah: [12, 1, 'lb'] }),
  P('chk', 'Chicken thighs', 'Meats', 'lb', { walmart: [2, 1, 'lb'], zubaidah: [3, 1, 'lb'] }),
  P('milk', 'Whole milk', 'Dairy', 'gal', { walmart: [3.5, 1, 'gal'] }),
  P('egg', 'Eggs', 'Dairy', 'box12', { walmart: [3, 1, 'dozen'] }),
  P('ban', 'Bananas', 'Fruits', 'each', { walmart: [0.25, 1, 'each'] }),
];

test('[halal-fish-units] fish goes to the cheapest store; other meat stays at Zubaidah', () => withPage(
  { products: FOODS, list: { items: [{ id: 'fish', qty: 2 }, { id: 'chk', qty: 3 }] } }, async page => {
    const rc = await page.$$eval('#planOut .rcpt', rs => rs.map(r => r.innerText));
    ok(rc.some(r => r.startsWith('Walmart') && r.includes('Salmon fillet') && !r.includes('Chicken')), 'salmon at Walmart: ' + rc.join(' | '));
    ok(rc.some(r => r.startsWith('Zubaidah') && r.includes('Chicken thighs')), 'chicken at Zubaidah: ' + rc.join(' | '));
    ok((await text(page, '#planOut')).includes('$25.00'), '2x$8 + 3x$3 = $25.00');
  }));

test('[halal-fish-units] price table: fish shows every store, meat shows halal: n/a', () => withPage(
  { products: FOODS }, async page => {
    const rows = await page.$$eval('#ptable tbody tr', trs => trs.map(t => t.innerText));
    const fish = rows.find(r => r.includes('Salmon')), chk = rows.find(r => r.includes('Chicken'));
    ok(!fish.includes('halal: n/a') && fish.includes('$8.00'), 'fish row: ' + fish);
    ok(chk.includes('halal: n/a') && !chk.includes('$2.00'), 'chicken row: ' + chk);
  }, { hash: '#prices' }));

test('[halal-fish-units] auto-detect chicken cuts, other meats and fish as Meats per lb', () => withPage({}, async page => {
  const names = ['Chicken leg pieces', 'Leg quarters', 'Boneless chicken', 'Bone-in chicken', 'Bone chicken', 'Chicken thighs', 'Chicken breasts',
    'Drumsticks', 'Chicken wings', 'Goat meat', 'Mutton chops', 'Beef shank', 'Ground beef', 'Lamb keema', 'Tilapia', 'Shrimp', 'Rohu fish', 'Pomfret', 'Frozen prawns'];
  const bad = [];
  for (const n of names) {
    await page.fill('#fname', ''); await page.fill('#fname', n);
    const [c, u] = await page.evaluate(() => [document.querySelector('#fcat').value, document.querySelector('#funit').value]);
    if (c !== 'Meats' || u !== 'lb') bad.push(`${n} -> ${c}/${u}`);
  }
  eq(bad, [], 'not detected as Meats per lb');
}));

test('[halal-fish-units] form: halal note for meat, fish note and open stores for fish', () => withPage({}, async page => {
  await page.fill('#fname', 'Chicken leg pieces');
  ok(await page.isVisible('#meatNote') && !(await page.isVisible('#fishNote')), 'chicken shows halal note');
  ok(await page.isDisabled('#pr-walmart'), 'walmart disabled for chicken');
  await page.fill('#fname', 'Tilapia');
  ok(!(await page.isVisible('#meatNote')) && await page.isVisible('#fishNote'), 'fish shows fish note');
  ok(!(await page.isDisabled('#pr-walmart')), 'walmart open for fish');
  await page.fill('#pr-walmart', '5'); await page.click('#save');
  const p = (await stored(page)).products.find(x => x.name === 'Tilapia');
  eq([p.category, p.prices.walmart.price], ['Meats', 5]);
}));

test('[units] Unit dropdown next to Qty: right default and every size for the product', () => withPage({ products: FOODS }, async page => {
  const opts = async v => { await page.fill('#pick', v); return page.evaluate(() => { const s = document.querySelector('#punit'); return { dis: s.disabled, val: s.value, opts: [...s.options].map(o => o.textContent) }; }); };
  eq(await opts('Eggs'), { dis: false, val: 'box of 12', opts: ['boxes of 12', 'boxes of 14', 'boxes of 18', 'boxes of 30', 'single eggs'] });
  eq(await opts('whole milk'), { dis: false, val: 'gal', opts: ['gal', 'half gal', 'qt', 'L', 'fl oz'] });
  eq(await opts('Chicken thighs'), { dis: false, val: 'lb', opts: ['lb', 'oz', 'kg', 'g'] });
  eq(await opts('Bananas'), { dis: false, val: 'each', opts: ['pieces', 'dozen', 'packs of 6'] });
  eq((await opts('Mutton chops')).val, 'lb', 'guessed unit for a new product');
  eq((await opts('Orange juice')).val, 'gal', 'guessed unit for a new product');
  eq(await opts(''), { dis: true, val: '', opts: ['Unit'] });
}));

test('[units] buying eggs in boxes of 18 is priced and stored correctly', () => withPage({ products: FOODS }, async page => {
  await page.fill('#pick', 'Eggs'); await page.selectOption('#punit', 'box of 18'); await page.fill('#pqty', '2'); await page.press('#pqty', 'Enter');
  eq((await stored(page)).list.items, [{ id: 'egg', qty: 2, u: 'box of 18' }]);
  const t = await text(page, '#planOut');
  ok(t.includes('2 boxes of 18 @ $4.50') && t.includes('$9.00'), '$3/dozen -> $4.50 per box of 18, x2 = $9.00: ' + t.slice(0, 160));
  eq(await page.inputValue('#slist select'), 'box of 18', 'list row shows the chosen size');
  eq(await page.isDisabled('#punit'), true, 'unit box resets after Add');
}));

test('[units] changing the unit on a list row re-prices it; default unit is not stored', () => withPage(
  { products: FOODS, list: { items: [{ id: 'egg', qty: 2, u: 'box of 18' }, { id: 'milk', qty: 2, u: 'qt' }] } }, async page => {
    let t = await text(page, '#planOut');
    ok(t.includes('2 qt @ $0.875') && t.includes('$1.75'), '2 qt of $3.50/gal milk = $1.75: ' + t.slice(0, 200));
    await page.locator('#slist select').first().selectOption('box of 12');
    eq((await stored(page)).list.items, [{ id: 'egg', qty: 2 }, { id: 'milk', qty: 2, u: 'qt' }]);
    t = await text(page, '#planOut');
    ok(t.includes('2 boxes of 12 @ $3.00') && t.includes('$7.75'), 'eggs $6 + milk $1.75: ' + t.slice(0, 200));
  }));

test('[units] adding the same product in another size adds it up in the list unit', () => withPage({ products: FOODS }, async page => {
  await page.fill('#pick', 'Eggs'); await page.press('#pick', 'Enter');
  await page.fill('#pick', 'Eggs'); await page.selectOption('#punit', 'box of 18'); await page.press('#pick', 'Enter');
  eq((await stored(page)).list.items, [{ id: 'egg', qty: 2.5 }], '1 box of 12 + 1 box of 18 = 2.5 boxes of 12');
  await page.fill('#pick', 'Chicken thighs'); await page.selectOption('#punit', 'oz'); await page.fill('#pqty', '8'); await page.press('#pick', 'Enter');
  ok((await text(page, '#planOut')).includes('8 oz @ $0.188'), 'chicken $3/lb at Zubaidah = $0.1875/oz');
}));

test('[units] a new product added from the list keeps the chosen size', () => withPage({ products: FOODS }, async page => {
  await page.fill('#pick', 'Brown eggs'); await page.selectOption('#punit', 'box of 18'); await page.fill('#pqty', '1'); await page.click('#addItem');
  await page.fill('#pr-walmart', '4.5'); await page.selectOption('#su-walmart', 'box of 18'); await page.click('#save');
  const it = (await stored(page)).list.items.find(i => i.id !== 'egg');
  eq([it.qty, it.u], [1, 'box of 18']);
}));

test('[halal-fish-units] mobile 375px: qty, unit and list rows fit', () => withPage(
  { products: FOODS, list: { items: [{ id: 'egg', qty: 2 }, { id: 'milk', qty: 1 }] } }, async page => {
    await page.fill('#pick', 'Eggs');
    const over = await page.evaluate(() => [...document.querySelectorAll('#punit, #pqty, #addItem, #slist li *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1).map(e => e.outerHTML.slice(0, 60)));
    eq(over, [], 'elements past the right edge');
  }, { viewport: { width: 375, height: 800 } }));
}

// =====================================================================
// [bags] section: fruit sold in fixed-weight bags
// =====================================================================
{
const { open, P, stored, text, test, eq, ok } = require('./harness');
const withPage = async (data, fn, opts) => { const o = await open(data, opts); try { await fn(o.page, o.errors); eq(o.errors, [], 'page errors'); } finally { await o.ctx.close(); } };
const ORANGES = P('or', 'Oranges', 'Fruits', 'lb', { walmart: [4.99, 4, 'lb'], wegmans: [3.99, 3, 'lb'] });
const LOOSE = P('or', 'Oranges', 'Fruits', 'lb', { walmart: [4.99, 4, 'lb'], alaqsa: [1, 1, 'lb'] });
const LAMB = P('lamb', 'Lamb chops', 'Meats', 'lb', { walmart: [20, 3, 'lb'], zubaidah: [9, 1, 'lb'] });

test('[bags] form: bag tip shows for per-lb products and the rate names the bag', () => withPage({}, async page => {
  await page.fill('#fname', 'Oranges');
  ok(await page.isVisible('#bagNote'), 'bag tip visible for per lb');
  await page.fill('#pr-walmart', '4.99'); await page.fill('#sz-walmart', '4');
  eq(await page.innerText('#rt-walmart'), '$1.25 per lb · 4 lb bag');
  await page.selectOption('#su-walmart', 'kg'); await page.fill('#sz-walmart', '2');
  ok((await page.innerText('#rt-walmart')).includes('4.41 lb bag'), '2 kg bag = 4.41 lb');
  await page.fill('#fname', ''); await page.fill('#fname', 'Whole milk');
  ok(!(await page.isVisible('#bagNote')), 'no bag tip for per gallon');
}));

test('[bags] shopping list offers each store bag size and prices by the bag', () => withPage({ products: [ORANGES] }, async page => {
  await page.fill('#pick', 'Oranges');
  const opts = await page.$$eval('#punit option', os => os.map(o => o.textContent));
  eq(opts, ['lb', 'oz', 'kg', 'g', 'bags of 3 lb (Wegmans)', 'bags of 4 lb (Walmart)']);
  await page.selectOption('#punit', 'bag:4'); await page.fill('#pqty', '2'); await page.click('#addItem');
  eq((await stored(page)).list.items, [{ id: 'or', qty: 2, u: 'bag:4' }]);
  const t = await text(page, '#planOut');
  ok(t.includes('2 bags of 4 lb @ $4.99') && t.includes('$9.98'), 'Walmart is cheaper per lb: ' + t.slice(0, 160));
  eq(await page.inputValue('#slist select'), 'bag:4');
}));

test('[bags] a bag is compared per lb, so a cheaper loose price elsewhere wins', () => withPage(
  { products: [LOOSE], list: { items: [{ id: 'or', qty: 2, u: 'bag:4' }] } }, async page => {
    const t = await text(page, '#planOut');
    ok(t.includes('Al-Aqsa') && t.includes('2 bags of 4 lb @ $4.00') && t.includes('$8.00'), '8 lb at $1/lb: ' + t.slice(0, 160));
  }));

test('[bags] adding loose lb and a bag of the same fruit adds up the weight', () => withPage({ products: [ORANGES] }, async page => {
  await page.fill('#pick', 'Oranges'); await page.press('#pick', 'Enter');
  await page.fill('#pick', 'Oranges'); await page.selectOption('#punit', 'bag:3'); await page.press('#pick', 'Enter');
  eq((await stored(page)).list.items, [{ id: 'or', qty: 4 }], '1 lb + one 3 lb bag = 4 lb');
}));

test('[bags] a saved bag keeps working after that store price is removed', () => withPage(
  { products: [P('or', 'Oranges', 'Fruits', 'lb', { alaqsa: [1.5, 1, 'lb'] })], list: { items: [{ id: 'or', qty: 1, u: 'bag:5' }] } }, async page => {
    eq(await page.inputValue('#slist select'), 'bag:5');
    ok((await text(page, '#planOut')).includes('$7.50'), '5 lb at $1.50');
  }));

test('[bags] halal: a non-Zubaidah meat pack is not offered as a bag', () => withPage({ products: [LAMB] }, async page => {
  await page.fill('#pick', 'Lamb chops');
  eq(await page.$$eval('#punit option', os => os.map(o => o.textContent)), ['lb', 'oz', 'kg', 'g']);
}));
}

// =====================================================================
// [multi-size] section: several bag sizes per store, bag-to-bag comparison, egg box of 14
// =====================================================================
{
const { open, P, stored, text, test, eq, ok } = require('./harness');
const withPage = async (data, fn, opts) => { const o = await open(data, opts); try { await fn(o.page, o.errors); eq(o.errors, [], 'page errors'); } finally { await o.ctx.close(); } };
const more = (p, m) => { p.more = {}; for (const [sid, arr] of Object.entries(m)) p.more[sid] = arr.map(([price, size, unit]) => ({ price, size, unit, src: 'manual', at: '2026-12-01' })); return p; };
const OR = () => more(P('or', 'Oranges', 'Fruits', 'lb', { walmart: [2.99, 2, 'lb'], wegmans: [3.99, 3, 'lb'] }), { walmart: [[5.99, 5, 'lb']], wegmans: [[6.49, 5, 'lb']] });

test('[multi-size] form: add a second bag size for a store, save it and edit it', () => withPage({}, async page => {
  await page.fill('#fname', 'Oranges');
  await page.fill('#pr-walmart', '2.99'); await page.fill('#sz-walmart', '2');
  await page.click('[data-more="walmart"]');
  await page.fill('#mo-walmart .mpr', '5.99'); await page.fill('#mo-walmart .msz', '5');
  eq(await page.innerText('#rt-walmart'), '$1.50 per lb · 2 lb bag\n$1.20 per lb · 5 lb bag');
  eq(await page.innerText('#rt-walmart strong'), '$1.20', 'cheapest size is bold');
  await page.click('#save');
  const p = (await stored(page)).products.find(x => x.name === 'Oranges');
  eq([p.prices.walmart.price, p.prices.walmart.size, p.more.walmart.map(e => [e.price, e.size, e.unit])], [2.99, 2, [[5.99, 5, 'lb']]]);
  await page.goto(page.url().split('#')[0] + '#prices');
  await page.click('[data-ed]');
  eq(await page.inputValue('#mo-walmart .mpr'), '5.99', 'edit loads the extra size');
  await page.click('#mo-walmart .mrm');
  eq(await page.$$eval('#mo-walmart .mrow', r => r.length), 0, 'size removed');
  await page.click('#save');
  ok(!(await stored(page)).products.find(x => x.name === 'Oranges').more, 'no extra sizes left');
}));

test('[multi-size] extra sizes survive switching compare-by and are validated', () => withPage({}, async page => {
  await page.fill('#fname', 'Oranges'); await page.click('[data-more="wegmans"]'); await page.fill('#mo-wegmans .mpr', '4'); await page.fill('#mo-wegmans .msz', '3');
  await page.evaluate(() => { const f = document.querySelector('#funit'); f.value = 'each'; f.onchange(); });
  eq(await page.inputValue('#mo-wegmans .mpr'), '4');
  await page.fill('#mo-wegmans .mpr', '-4'); await page.click('#save');
  ok((await page.innerText('#fmsg')).includes('Wegmans: price and size must be above 0'), await page.innerText('#fmsg'));
}));

test('[multi-size] shopping list lists every bag size from every store', () => withPage({ products: [OR()] }, async page => {
  await page.fill('#pick', 'Oranges');
  eq(await page.$$eval('#punit option', os => os.map(o => o.textContent)), ['lb', 'oz', 'kg', 'g', 'bags of 2 lb (Walmart)', 'bags of 3 lb (Wegmans)', 'bags of 5 lb (Walmart, Wegmans)']);
}));

test('[multi-size] a bag is compared with the same-weight bag at other stores', () => withPage(
  { products: [OR()], list: { items: [{ id: 'or', qty: 1, u: 'bag:5' }] } }, async page => {
    const t = await text(page, '#planOut');
    ok(t.includes('Walmart') && t.includes('1 bag of 5 lb @ $5.99') && !t.includes('priced from'), t.slice(0, 200));
    ok(t.includes('Wegmans\t$6.49') || t.includes('Wegmans $6.49') || /Wegmans\s+\$6\.49/.test(t), 'single-store Wegmans uses its 5 lb bag: ' + t);
  }));

test('[multi-size] no same-weight bag: use the nearest smaller or bigger bag, not the cheapest size', () => withPage(
  { products: [more(P('ap', 'Apples', 'Fruits', 'lb', { walmart: [3, 2, 'lb'], wegmans: [4.2, 3, 'lb'] }), { walmart: [[9, 10, 'lb']] })], list: { items: [{ id: 'ap', qty: 1, u: 'bag:3' }] } }, async page => {
    const t = await text(page, '#planOut');
    // Walmart: nearest to 3 lb is its 2 lb bag ($1.50/lb -> $4.50), not its 10 lb bag ($0.90/lb). Wegmans 3 lb bag = $4.20 wins.
    ok(t.includes('Wegmans') && t.includes('1 bag of 3 lb @ $4.20'), t.slice(0, 200));
    ok(/Walmart\s+\$4\.50/.test(t), 'Walmart single-store priced from its 2 lb bag: ' + t);
  }));

test('[multi-size] the receipt says which bag a different-weight price came from', () => withPage(
  { products: [OR()], list: { items: [{ id: 'or', qty: 2, u: 'bag:4' }] } }, async page => {
    // 4 lb wanted. Walmart: 5 lb is nearest ($1.198/lb). Wegmans: 3 and 5 tie, bigger wins ($1.298/lb).
    const t = await text(page, '#planOut');
    ok(t.includes('2 bags of 4 lb @ $4.792 (priced from its 5 lb bag)') && t.includes('$9.58'), t.slice(0, 220));
  }));

test('[multi-size] loose lb on the list uses each store cheapest size; table shows the count', () => withPage(
  { products: [OR()], list: { items: [{ id: 'or', qty: 3 }] } }, async page => {
    ok((await text(page, '#planOut')).includes('3 lb @ $1.198'), 'cheapest size $5.99/5 lb');
    await page.goto(page.url().split('#')[0] + '#prices');
    const row = await page.$eval('#ptable tbody tr', tr => tr.cells[2].innerText);
    ok(row.includes('$1.198') && row.includes('$5.99 / 5 lb') && row.includes('2 sizes'), row);
  }));

test('[multi-size] halal: extra meat sizes at other stores are ignored', () => withPage(
  { products: [more(P('lamb', 'Lamb chops', 'Meats', 'lb', { zubaidah: [9, 1, 'lb'] }), { walmart: [[10, 3, 'lb']], zubaidah: [[24, 3, 'lb']] })], list: { items: [{ id: 'lamb', qty: 3 }] } }, async page => {
    const t = await text(page, '#planOut');
    ok(t.includes('Zubaidah') && !t.includes('Walmart') && t.includes('$24.00'), t.slice(0, 200));
  }));

test('[multi-size] eggs: box of 14 in the shopping list and the price form', () => withPage(
  { products: [P('egg', 'Eggs', 'Dairy', 'box12', { walmart: [3, 1, 'dozen'] })] }, async page => {
    await page.fill('#pick', 'Eggs'); await page.selectOption('#punit', 'box of 14'); await page.click('#addItem');
    ok((await text(page, '#planOut')).includes('1 box of 14 @ $3.50'), await text(page, '#planOut'));
    await page.fill('#fname', 'Brown eggs');
    ok((await page.$$eval('#su-walmart option', os => os.map(o => o.textContent))).includes('box of 14'));
  }));
}

run();
