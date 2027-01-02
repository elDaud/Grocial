// Grocial regression suite: a small set of precise cases for the behaviour that matters most.
// Each case checks exact numbers or exact state, and most guard a bug that was found and fixed.
// Run from the repo root (Node + the preinstalled Playwright/Chromium):
//   node tests/regression.test.js            # everything (about 2 minutes)
//   node tests/regression.test.js "[bags]"   # one area: [math] [halal] [detect] [form] [list] [bags] [saved] [shop] [budget] [table] [variety] [settings] [storage] [ui] [bar] [history] [share] [review] [tour] [install]
// Add one precise case for every new bug you fix; prefer extending a table-driven case over adding a new test.
const fs = require('fs');
const path = require('path');
const { open, P, stored, text, test, run, eq, ok, NEUTRAL } = require('./harness');

// ---------- helpers ----------
async function withPage(data, fn, opts) {
  const o = await open(data, opts);
  try { await fn(o.page); eq(o.errors, [], 'page errors'); } finally { await o.ctx.close(); }
}
const plan = page => text(page, '#planOut');
// receipts as { Store: [line meta text...] } and the big total
const receipts = page => page.evaluate(() => {
  const out = { total: document.querySelector('#planOut .big')?.textContent, stores: {} };
  for (const r of document.querySelectorAll('#planOut .rcpt')) out.stores[r.querySelector('h3 span').textContent] = [...r.querySelectorAll('.ln')].map(l => l.querySelector('.mut').textContent + ' = ' + l.children[1].textContent);
  return out;
});
const singles = page => page.$$eval('#planOut table.singles tr', trs => trs.map(t => t.cells[0].textContent + ' ' + t.cells[1].textContent));
async function addItem(page, name, qty, unit) {
  await page.fill('#pick', name);
  if (qty !== undefined) await page.fill('#pqty', String(qty));
  if (unit) await page.selectOption('#punit', unit);
  await page.click('#addItem');
}
const withMore = (p, m) => { p.more = {}; for (const [s, a] of Object.entries(m)) p.more[s] = a.map(([price, size, unit]) => ({ price, size, unit, src: 'manual', at: '2026-12-01' })); return p; };
// Clear list asks first: a second tap within 3 seconds clears
const clearList = async (page) => { await page.click('#clearList'); await page.click('#clearList'); };
const prices = (page) => page.goto(page.url().split('#')[0] + '#prices');
// the add-product form is on the Price list tab (#add opens it) and shows one store at a time, picked in the Store dropdown
const form = (page) => page.goto(page.url().split('#')[0] + '#add');
const st = (page, sid) => page.selectOption('#fstore', sid);

// =====================================================================
// [math] unit conversion, totals, quantities
// =====================================================================
test('[math] every size unit converts to the compare-by rate', () => {
  // [compare-by, size unit, price, size, expected rate]
  const C = [['lb', 'oz', 4, 16, '$4.00'], ['lb', 'kg', 2.20462, 1, '$1.00'], ['lb', 'g', 2.20462, 1000, '$1.00'],
    ['gal', 'half gal', 2, 1, '$4.00'], ['gal', 'qt', 1, 1, '$4.00'], ['gal', 'fl oz', 1, 128, '$1.00'], ['gal', 'L', 1, 3.78541, '$1.00'],
    ['each', 'dozen', 6, 1, '$0.50'], ['each', 'pack of 6', 3, 1, '$0.50'], ['box12', 'box of 18', 6, 1, '$4.00'],
    ['box12', 'box of 14', 7, 1, '$6.00'], ['box18', 'dozen', 2, 1, '$3.00'], ['box12', 'each', 0.25, 1, '$3.00']];
  const prods = C.map((c, i) => P('r' + i, 'Item' + i, 'Dairy', c[0], { walmart: [c[2], c[3], c[1]] }));
  return withPage({ products: prods }, async page => {
    await prices(page); await page.click('#pNext'); // 13 products: the last 3 are behind the button
    const got = await page.$$eval('#ptable tbody tr', trs => Object.fromEntries(trs.map(t => [t.cells[0].querySelector('strong').textContent, t.cells[2].querySelector('span').textContent])));
    eq(C.map((c, i) => got['Item' + i]), C.map(c => c[4]));
  });
});

test('[math] receipt lines add up to subtotals and the total; rates show whole cents', () => withPage(
  { products: [P('a', 'A', 'Dairy', 'each', { walmart: [1, 3, 'each'] }), P('b', 'B', 'Dairy', 'each', { walmart: [1, 3, 'each'] }), P('c', 'C', 'Dairy', 'each', { walmart: [1, 3, 'each'] })],
    list: { items: [{ id: 'a', qty: 1 }, { id: 'b', qty: 1 }, { id: 'c', qty: 1 }] } }, async page => {
    const r = await receipts(page);
    eq(r.stores.Walmart, ['1 piece @ $0.33 = $0.33', '1 piece @ $0.33 = $0.33', '1 piece @ $0.33 = $0.33']);
    eq(r.total, '$0.99');
  }));

test('[math] quantities: blank means 1, 0 or negative is refused, list edits clamp to 0..10000, qty 0 adds no store', () => withPage(
  { products: [P('a', 'Apples', 'Fruits', 'lb', { walmart: [2, 1, 'lb'] }), P('b', 'Bread', 'Cereals', 'each', { wegmans: [3, 1, 'each'] })] }, async page => {
    await addItem(page, 'Apples', -2);
    ok((await text(page, '#pickHint')).includes('above 0'), 'negative refused');
    await addItem(page, 'Apples', 0);
    eq((await stored(page)).list.items, [], '0 refused');
    await addItem(page, 'Apples', '');
    await addItem(page, 'Bread', 1);
    await page.fill('#slist input[data-q="b"]', '-5'); await page.dispatchEvent('#slist input[data-q="b"]', 'change');
    await page.fill('#slist input[data-q="a"]', '99999'); await page.dispatchEvent('#slist input[data-q="a"]', 'change');
    eq((await stored(page)).list.items, [{ id: 'a', qty: 10000 }, { id: 'b', qty: 0 }]);
    const r = await receipts(page);
    eq(Object.keys(r.stores), ['Walmart'], 'qty 0 item creates no Wegmans trip');
    eq(r.total, '$20000.00');
  }));

test('[math] a size unit the app does not know is treated as no price, not as 1', () => withPage(
  { products: [P('a', 'Apples', 'Fruits', 'lb', { walmart: [4, 16, 'ounce'], wegmans: [3, 1, 'lb'] })], list: { items: [{ id: 'a', qty: 1 }] } }, async page => {
    eq(Object.keys((await receipts(page)).stores), ['Wegmans']);
  }));

test('[math] trip cost: $0 splits stores, savings banner is exact; a higher cost consolidates', () => withPage(
  { products: [P('a', 'A', 'Fruits', 'lb', { walmart: [1, 1, 'lb'], wegmans: [3, 1, 'lb'] }), P('b', 'B', 'Fruits', 'lb', { walmart: [5, 1, 'lb'], wegmans: [2, 1, 'lb'] }), P('c', 'C', 'Fruits', 'lb', { walmart: [1, 1, 'lb'] })],
    list: { items: [{ id: 'a', qty: 1 }, { id: 'b', qty: 1 }, { id: 'c', qty: 1 }] } }, async page => {
    let r = await receipts(page);
    eq([r.total, Object.keys(r.stores)], ['$4.00', ['Walmart', 'Wegmans']]);
    ok((await plan(page)).includes('Saves $3.00 vs. only Walmart'));
    eq(await singles(page), ['Walmart $7.00'], 'Wegmans lacks C, so it is not a single-store option');
    await settingsPage(page); await page.fill('#s-trip', '4');
    r = await receipts(page);
    eq([r.total, Object.keys(r.stores)], ['$7.00', ['Walmart']]);
  }));

// =====================================================================
// [halal] meat only from Zubaidah, fish from anywhere
// =====================================================================
test('[halal] meat goes to Zubaidah even when cheaper elsewhere; fish goes to the cheapest store', () => withPage(
  { products: [P('c', 'Chicken thighs', 'Meats', 'lb', { walmart: [1, 1, 'lb'], zubaidah: [3, 1, 'lb'] }), P('f', 'Salmon fillet', 'Meats', 'lb', { walmart: [8, 1, 'lb'], zubaidah: [12, 1, 'lb'] })],
    list: { items: [{ id: 'c', qty: 2 }, { id: 'f', qty: 1 }] } }, async page => {
    const r = await receipts(page);
    eq(r.stores, { Walmart: ['1 lb @ $8.00 = $8.00'], Zubaidah: ['2 lb @ $3.00 = $6.00'] });
    await prices(page);
    const rows = await page.$$eval('#ptable tbody tr', trs => trs.map(t => t.innerText));
    // meat shows only the halal store's price; fish shows every store
    ok(!rows.find(r => r.includes('Chicken')).includes('$1.00') && rows.find(r => r.includes('Salmon')).includes('$8.00'), rows.join('\n'));
  }));

test('[halal] meat with no Zubaidah price is left out with a warning, and the rest of the plan works', () => withPage(
  { products: [P('m', 'Goat meat', 'Meats', 'lb', { walmart: [5, 1, 'lb'] }), P('a', 'Apples', 'Fruits', 'lb', { walmart: [2, 1, 'lb'] })], list: { items: [{ id: 'm', qty: 1 }, { id: 'a', qty: 1 }] } }, async page => {
    const t = await plan(page);
    ok(t.includes('No price yet for: Goat meat') && t.includes('Meat needs a Zubaidah price') && t.includes('$2.00'), t);
  }));

// =====================================================================
// [detect] category and compare-by from the product name
// =====================================================================
test('[detect] tricky names get the right category and unit', () => withPage({}, async page => {
  await form(page);
  const C = [['Whole milk', 'Dairy', 'gal'], ['Eggs', 'Dairy', 'box12'], ['18 eggs', 'Dairy', 'box18'], ['Egg noodles', 'Cereals', 'lb'], ['Eggplant', 'Vegetables', 'lb'],
    ['Green beans', 'Vegetables', 'lb'], ['Chickpeas', 'Cereals', 'lb'], ['Cherry tomatoes', 'Vegetables', 'lb'], ['Peanut butter', 'Cereals', 'lb'], ['Ghee', 'Dairy', 'lb'],
    ['Orange juice', 'Fruits', 'gal'], ['Heavy cream', 'Dairy', 'gal'], ['Butternut squash', 'Vegetables', 'lb'], ['Pineapples', 'Fruits', 'each'], ['Oranges', 'Fruits', 'lb'],
    ['Basmati rice', 'Cereals', 'lb'], ['Atta flour', 'Cereals', 'lb'], ['Roti', 'Cereals', 'lb'], ['Corn tortillas', 'Cereals', 'lb'], ['Cornstarch', 'Cereals', 'lb'],
    ['Chicken leg pieces', 'Meats', 'lb'], ['Leg quarters', 'Meats', 'lb'], ['Boneless chicken', 'Meats', 'lb'], ['Bone-in chicken', 'Meats', 'lb'], ['Mutton chops', 'Meats', 'lb'],
    ['Ribeye steaks', 'Meats', 'lb'], ['Tilapia', 'Meats', 'lb'], ['Karela', 'Vegetables', 'lb'], ['Lettuce', 'Vegetables', 'each'],
    // spices and condiments, including names that would otherwise be vegetables or fruit
    ['Turmeric powder', 'Spices', 'lb'], ['Black pepper', 'Spices', 'lb'], ['Garlic powder', 'Spices', 'lb'], ['Red chili powder', 'Spices', 'lb'], ['Garam masala', 'Spices', 'lb'],
    ['Cumin seeds', 'Spices', 'lb'], ['Salt', 'Spices', 'lb'], ['Coriander powder', 'Spices', 'lb'], ['Ketchup', 'Condiments', 'lb'], ['Mango pickle', 'Condiments', 'lb'],
    ['Tomato paste', 'Condiments', 'lb'], ['Olive oil', 'Condiments', 'gal'], ['Corn oil', 'Condiments', 'gal'], ['Soy sauce', 'Condiments', 'gal'], ['Apple cider vinegar', 'Condiments', 'gal'],
    ['Bell peppers', 'Vegetables', 'lb'], ['Garlic', 'Vegetables', 'lb'], ['Coriander', 'Vegetables', 'each'], ['Salted butter', 'Dairy', 'lb'],
    // snacks, and names with a snack word that are something else
    ['Potato chips', 'Snacks', 'lb'], ['Salt and vinegar chips', 'Snacks', 'lb'], ['Tortilla chips', 'Snacks', 'lb'], ['Chocolate chip cookies', 'Snacks', 'lb'], ['Granola bars', 'Snacks', 'lb'],
    ['Cheese crackers', 'Snacks', 'lb'], ['Almonds', 'Snacks', 'lb'], ['Dark chocolate', 'Snacks', 'lb'], ['Nimko', 'Snacks', 'lb'], ['Popcorn chicken', 'Meats', 'lb'], ['Chocolate milk', 'Dairy', 'gal'],
    ['Cookies and cream ice cream', 'Dairy', 'gal'], ['Almond milk', 'Dairy', 'gal'], ['Almond flour', 'Cereals', 'lb'], ['Peanut oil', 'Condiments', 'gal']];
  const bad = [];
  for (const [n, c, u] of C) {
    await page.fill('#fname', ''); await page.fill('#fname', n);
    const got = await page.evaluate(() => [document.querySelector('#fcat').value, document.querySelector('#funit').value]);
    if (got[0] !== c || got[1] !== u) bad.push(`${n}: ${got} (want ${c},${u})`);
  }
  eq(bad, []);
}));

test('[detect] a name the app does not know points to Miscellaneous, and saves there', () => withPage({}, async page => {
  await form(page);
  await page.fill('#fname', 'Dish soap');
  eq([await page.inputValue('#fcat'), await text(page, '#guessNote')], ['', 'Pick a category. If none fits, choose Miscellaneous.']);
  await page.selectOption('#fcat', 'Miscellaneous'); await page.fill('#pr-walmart', '3'); await page.click('#save');
  eq((await stored(page)).products.map(p => [p.name, p.category]), [['Dish soap', 'Miscellaneous']]);
}));

test('[detect] a guess from a half-typed word is undone; a manual category choice is never overwritten', () => withPage({}, async page => {
  await form(page);
  for (const ch of 'Cornstarc') await page.type('#fname', ch);   // "Corn" -> Vegetables on the way, "Cornstarc" matches nothing
  eq(await page.evaluate(() => [document.querySelector('#fcat').value, document.querySelector('#funit').value]), ['', 'lb']);
  await page.fill('#fname', '');
  await page.selectOption('#fcat', 'Fruits');
  await page.fill('#fname', 'Whole milk');
  eq(await page.inputValue('#fcat'), 'Fruits', 'manual category kept');
}));

// =====================================================================
// [form] add / edit products
// =====================================================================
test('[form] save refuses empty names, duplicates (case and spaces ignored) and prices of 0 or less', () => withPage(
  { products: [P('m', 'Whole milk', 'Dairy', 'gal', { walmart: [3, 1, 'gal'] })] }, async page => {
    await form(page);
    await page.click('#save'); ok((await text(page, '#fmsg')).includes('name first'));
    await page.fill('#fname', '  whole   MILK '); await page.click('#save'); ok((await text(page, '#fmsg')).includes('already in the list'));
    await page.fill('#fname', 'Ghee'); await page.fill('#pr-walmart', '-2'); await page.click('#save'); ok((await text(page, '#fmsg')).includes('must be above 0'));
    eq((await stored(page)).products.length, 1);
  }));

test('[form] edit keeps the id; deleting the product while editing it cancels the edit', () => withPage(
  { products: [P('m', 'Whole milk', 'Dairy', 'gal', { walmart: [3, 1, 'gal'] })] }, async page => {
    await prices(page); await page.click('[data-ed="m"]');
    await page.fill('#pr-walmart', '3.5'); await page.click('#save');
    eq((await stored(page)).products.map(p => [p.id, p.prices.walmart.price]), [['m', 3.5]]);
    await prices(page); await page.click('[data-ed="m"]');
    await prices(page); await page.click('[data-del="m"]'); await page.click('[data-del="m"]');
    eq(await text(page, '#formTitle'), 'Add a product to the price list');
  }));

test('[form] typing a new item in the shopping list while editing does not overwrite the edited product', () => withPage(
  { products: [P('m', 'Whole milk', 'Dairy', 'gal', { walmart: [3, 1, 'gal'] })] }, async page => {
    await prices(page); await page.click('[data-ed="m"]');
    await page.click('#t-plan'); await addItem(page, 'Ghee', 2);
    await st(page, 'alaqsa'); await page.fill('#pr-alaqsa', '9'); await page.click('#save');
    const s = await stored(page);
    eq(s.products.map(p => p.name).sort(), ['Ghee', 'Whole milk']);
    eq(s.list.items.length, 1, 'Ghee added to the list');
    eq(await page.inputValue('#pqty'), '1', 'qty box reset');
  }));

test('[form] egg boxes start each store on a dozen, and a price per single egg is flagged', () => withPage({}, async page => {
  await form(page);
  // shopper review bug A: Unit started on "each", so a $2.97 box became $35.64
  await page.fill('#fname', 'Eggs dozen');
  eq(await page.inputValue('#funit'), 'box12');
  eq(await page.$$eval('#sforms select', e => [...new Set(e.map(x => x.value))]), ['dozen']);
  await page.fill('#pr-walmart', '2.97'); await page.dispatchEvent('#pr-walmart', 'input');
  eq(await text(page, '#rt-walmart'), '$2.97 per box of 12');
  await page.selectOption('#su-walmart', 'each');
  ok((await text(page, '#rt-walmart')).includes('priced as single eggs. If the price is for a box, set Unit to dozen.'), await text(page, '#rt-walmart'));
  await page.selectOption('#su-walmart', 'dozen');
  await st(page, 'wegmans'); await page.fill('#pr-wegmans', '13'); await page.dispatchEvent('#pr-wegmans', 'input');
  ok((await text(page, '#fstore')).includes('Wegmans · $13.00/box of 12 ⚠'), 'the dropdown flags it too');
  ok((await text(page, '#rt-wegmans')).includes('This is 4x the cheapest store.'), await text(page, '#rt-wegmans'));
  await page.selectOption('#funit', 'box18');   // switching box sizes moves stores still on the old default
  eq(await page.$$eval('#sforms select', e => [...new Set(e.map(x => x.value))]), ['box of 18']);
}));

test('[form] meat locks the other stores; fish keeps every store open', () => withPage({}, async page => {
  await form(page);
  await page.fill('#fname', 'Chicken breasts');
  ok(await page.isVisible('#meatNote') && await page.isDisabled('#pr-walmart') && !(await page.isDisabled('#pr-zubaidah')));
  eq(await page.inputValue('#fstore'), 'zubaidah', 'meat jumps to Zubaidah');
  eq(await page.$$eval('#fstore option', os => os.filter(o => o.disabled).map(o => o.value)), ['walmart', 'wegmans', 'alaqsa']);
  ok(await page.isVisible('#pr-zubaidah'));
  await page.fill('#fname', 'Shrimp');
  ok(await page.isVisible('#fishNote') && !(await page.isDisabled('#pr-walmart')));
  eq(await page.$$eval('#fstore option', os => os.filter(o => o.disabled).length), 0);
}));

test('[form] several sizes per store: add, see each rate, save, edit and remove', () => withPage({}, async page => {
  await form(page);
  await page.fill('#fname', 'Oranges');
  await page.fill('#pr-walmart', '2.99'); await page.fill('#sz-walmart', '2');
  await page.click('[data-more="walmart"]'); await page.fill('#mo-walmart .mpr', '5.99'); await page.fill('#mo-walmart .msz', '5');
  eq(await text(page, '#rt-walmart'), '$1.50 per lb · 2 lb bag\n$1.20 per lb · 5 lb bag');
  await page.click('#save');
  let p = (await stored(page)).products[0];
  eq([p.prices.walmart.size, p.more.walmart.map(e => [e.price, e.size])], [2, [[5.99, 5]]]);
  await prices(page); await page.click('[data-ed]');
  eq(await page.inputValue('#mo-walmart .mpr'), '5.99');
  await page.click('#mo-walmart .mrm'); await page.click('#save');
  p = (await stored(page)).products[0];
  ok(!p.more, 'extra size removed');
}));

// =====================================================================
// [list] shopping list with units
// =====================================================================
const FOODS = [P('egg', 'Eggs', 'Dairy', 'box12', { walmart: [3, 1, 'dozen'] }), P('milk', 'Whole milk', 'Dairy', 'gal', { walmart: [3.5, 1, 'gal'] }),
  P('ban', 'Bananas', 'Fruits', 'each', { walmart: [0.25, 1, 'each'] })];

test('[list] the Unit dropdown starts on the product unit and lists every size for it', () => withPage({ products: FOODS }, async page => {
  const opts = async v => { await page.fill('#pick', v); return page.evaluate(() => { const s = document.querySelector('#punit'); return [s.value, [...s.options].map(o => o.textContent).join(', ')]; }); };
  eq(await opts('eggs'), ['box of 12', 'boxes of 12, boxes of 14, boxes of 18, boxes of 30, single eggs']);
  eq(await opts('Whole milk'), ['gal', 'gal, half gal, qt, L, fl oz']);
  eq(await opts('Bananas'), ['each', 'pieces, dozen, packs of 6']);
  eq(await opts('Mutton chops'), ['lb', 'lb, oz, kg, g'], 'likely unit for a product not in the price list');
  eq(await opts(''), ['', 'Unit']);
}));

test('[list] buying in another size is priced and stored correctly, and can be changed on the row', () => withPage({ products: FOODS }, async page => {
  await addItem(page, 'Eggs', 2, 'box of 18');
  await addItem(page, 'Whole milk', 2, 'qt');
  eq((await stored(page)).list.items, [{ id: 'egg', qty: 2, u: 'box of 18' }, { id: 'milk', qty: 2, u: 'qt' }]);
  // Walmart sells eggs by the dozen and milk by the gallon: whole packs, and the receipt says what to pick up
  eq((await receipts(page)).stores.Walmart, ['2 boxes of 18 (sold as box of 12: buy 3 boxes of 12) = $9.00', '2 qt (sold as gal: buy 1 gal) = $3.50']);
  await page.locator('#slist select[data-u="egg"]').selectOption('box of 12');
  eq((await stored(page)).list.items[0], { id: 'egg', qty: 2 }, 'default unit is not stored');
  eq((await receipts(page)).total, '$9.50');
}));

test('[list] adding the same product in another size adds it up in the unit already on the list', () => withPage({ products: FOODS }, async page => {
  await addItem(page, 'Eggs', 1);
  await addItem(page, 'Eggs', 1, 'box of 18');
  eq((await stored(page)).list.items, [{ id: 'egg', qty: 2.5 }]);
}));

test('[list] a new product typed in the list is saved with the chosen qty and size', () => withPage({ products: FOODS }, async page => {
  await addItem(page, 'Brown eggs', 3, 'box of 18');
  ok((await text(page, '#pickHint')).startsWith('Not in the price list'));
  eq(await page.inputValue('#fname'), 'Brown eggs');
  await page.waitForSelector('#fname', { state: 'visible' });
  ok(page.url().endsWith('#prices'), 'the form opens on the Price list tab');
  await st(page, 'alaqsa'); await page.fill('#pr-alaqsa', '5'); await page.selectOption('#su-alaqsa', 'box of 18'); await page.click('#save');
  const s = await stored(page), id = s.products.find(p => p.name === 'Brown eggs').id;
  eq(s.list.items.find(i => i.id === id), { id, qty: 3, u: 'box of 18' });
}));

test('[list] a product is found by a variety or brand it is sold as, and "sugar" also shows Powdered sugar', async () => {
  const L = (price, size, unit, label) => ({ price, size, unit, label, at: '2026-12-31', src: 'manual' });
  const products = [
    { ...P('pas', 'Pasta', 'Cereals', 'lb', {}), prices: { walmart: L(0.99, 1, 'lb', 'Rotini') } },
    { ...P('chi', 'Chips', 'Snacks', 'lb', {}), prices: { walmart: L(3, 1, 'lb', 'Potato'), alaqsa: L(2, 1, 'lb', 'Kurkure') } },
    P('sug', 'Sugar', 'Condiments', 'lb', { walmart: [3, 4, 'lb'] }), P('pow', 'Powdered sugar', 'Condiments', 'lb', { walmart: [2, 2, 'lb'] }),
    P('mil', 'Milk', 'Dairy', 'gal', { walmart: [3, 1, 'gal'] }), P('eva', 'Evaporated milk', 'Dairy', 'lb', {}), P('on', 'Onions', 'Vegetables', 'lb', {}),
  ];
  await withPage({ products }, async page => {
    const names = async q => { await page.fill('#pick', ''); await page.click('#pick'); await page.keyboard.type(q); return page.$$eval('#sugg li:not(.new) strong', l => l.map(x => x.textContent)); };
    eq(await names('rotini'), ['Pasta (Rotini)']);
    eq(await names('pasta'), [], 'own name, nothing else by it: closed');
    eq(await names('penne'), ['Pasta'], 'a shape with no price yet');
    ok((await page.textContent('#sugg li')).includes('no Penne price yet'));
    eq(await names('lays'), ['Chips'], 'a brand with no price yet');
    eq(await names('sugar'), ['Sugar', 'Powdered sugar']);
    eq(await names('milk'), ['Milk', 'Evaporated milk']);
    eq(await names('onion'), [], 'other spelling of the same name');
    eq(await names('kukure'), ['Chips (Kurkure)'], 'one letter off');
    eq(await names('chips kurk'), ['Chips (Kurkure)']);
    eq(await names('kurkure'), ['Chips (Kurkure)']);
    ok((await page.textContent('#sugg li')).includes('$2.00/lbAl-Aqsa'));
    await page.click('#sugg li');
    eq([await page.inputValue('#pick'), await page.inputValue('#punit')], ['Chips (Kurkure)', 'bag:1']);
    await page.click('#addItem');
    eq((await stored(page)).list.items, [{ id: 'chi', qty: 1, u: 'bag:1', k: 'Kurkure' }]);
    await page.evaluate(() => (location.hash = '#prices')); await page.fill('#q', 'rotini');
    eq(await page.$$eval('#ptable tbody tr[data-row]', l => l.map(x => x.dataset.row)), ['pas']);
  });
});

test('[list] apple varieties: appl, gal and honey, with and without a saved price for the variety', async () => {
  const L = (price, label) => ({ price, size: 1, unit: 'lb', label, at: '2026-12-31', src: 'manual' });
  const rest = [P('h', 'Honey', 'Condiments', 'lb', { walmart: [4, 1, 'lb'] }), P('j', 'Apple juice', 'Miscellaneous', 'gal', {})];
  const sub = async (page, q) => { await page.fill('#pick', q); await page.focus('#pick'); return page.$$eval('#sugg li:not(.new) .sgn', l => l.map(x => x.children[0].textContent + ': ' + x.children[1].textContent)); };
  await withPage({ products: [{ ...P('a', 'Apples', 'Fruits', 'lb', {}), prices: { walmart: L(1.5, 'Gala'), alaqsa: L(2, 'Honeycrisp') } }, ...rest] }, async page => {
    eq(await sub(page, 'appl'), ['Apples: Fruits · Gala, Honeycrisp', 'Apple juice: Miscellaneous']);
    eq(await sub(page, 'gal'), ['Apples (Gala): Fruits']);
    eq(await sub(page, 'honey'), ['Honey: Condiments', 'Apples (Honeycrisp): Fruits']);
  });
  await withPage({ products: [P('a', 'Apples', 'Fruits', 'lb', { walmart: [1.5, 1, 'lb'] }), ...rest] }, async page => {
    eq(await sub(page, 'gal'), ['Apples: Fruits · no Gala price yet']);
    eq(await sub(page, 'honey'), ['Honey: Condiments', 'Apples: Fruits · no Honeycrisp price yet']);
  });
});

test('[list] typing shows matching products; picking one fills it in, an unknown name offers to add it', () => withPage(
  { products: [...FOODS, P('mp', 'Milk powder', 'Dairy', 'lb', { alaqsa: [5, 1, 'lb'] }), P('cm', 'Coconut milk', 'Dairy', 'gal', {})] }, async page => {
    const names = () => page.$$eval('#sugg li', l => l.map(x => x.textContent));
    await page.click('#pick'); await page.keyboard.type('mil');
    eq(await names(), ['🥛Milk powderDairy$5.00/lbAl-Aqsa', '🥥Coconut milkDairyno price', '🥛Whole milkDairy$3.50/galWalmart', 'Not here? + Add "mil" to the price list'], 'starts-with first, then a word starting with it; + Add is always offered when no name matches exactly');
    await page.keyboard.type('k wh');   // "milk wh": every word must match
    eq(await names(), ['🥛Whole milkDairy$3.50/galWalmart', 'Not here? + Add "milk wh" to the price list']);
    await page.click('#sugg li');
    eq([await page.inputValue('#pick'), await page.inputValue('#punit'), await page.evaluate(() => document.activeElement.id)], ['Whole milk', 'gal', 'pqty']);
    ok(await page.isHidden('#sugg'), 'list closes after a pick');
    // keyboard: arrow down + Enter picks; Enter with nothing highlighted still means Add
    await page.fill('#pick', ''); await page.click('#pick'); await page.keyboard.type('ban');
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    eq(await page.inputValue('#pick'), 'Bananas');
    await page.click('#pick'); await page.keyboard.press('Enter');
    eq((await stored(page)).list.items, [{ id: 'ban', qty: 1 }]);
    // an exact name shows no list; a new name offers to add it
    await page.click('#pick'); await page.keyboard.type('Eggs'); ok(await page.isHidden('#sugg'), 'exact name: no list');
    await page.fill('#pick', ''); await page.keyboard.type('Saffron');
    eq(await names(), ['+ Add "Saffron" to the price list']);
    await page.click('#sugg li');
    await page.waitForSelector('#fname', { state: 'visible' });
    ok(page.url().endsWith('#prices'), page.url());
    eq([await page.inputValue('#fname'), await page.inputValue('#fcat')], ['Saffron', 'Spices']);
  }));

// price buttons under each list item: every store with a price; green cheapest, red priciest, yellow the store used
const PB = [P('o', 'Onions', 'Vegetables', 'lb', { walmart: [1.2, 1, 'lb'], wegmans: [1.5, 1, 'lb'], zubaidah: [1, 1, 'lb'], alaqsa: [0.9, 1, 'lb'] }),
  P('c', 'Chicken thighs', 'Meats', 'lb', { walmart: [2, 1, 'lb'], zubaidah: [4, 1, 'lb'] }), P('m', 'Milk', 'Dairy', 'gal', { walmart: [3, 1, 'gal'], wegmans: [3.5, 1, 'gal'] })];
const buttons = (page, id) => page.$$eval('#slist [data-pid="' + id + '"]', bs => bs.map(b => [b.dataset.ps, b.querySelector('strong').textContent, b.className.replace('pb', '').trim()].join(' ').trim()));
test('[list] price buttons show each store, colour the cheapest, priciest and chosen store, and tapping one moves the item', () => withPage(
  { products: PB, list: { items: [{ id: 'o', qty: 2 }, { id: 'c', qty: 1 }, { id: 'm', qty: 1 }] } }, async page => {
    eq(await buttons(page, 'o'), ['walmart $2.40', 'wegmans $3.00 hi', 'zubaidah $2.00', 'alaqsa $1.80 lo use']);
    eq(await buttons(page, 'c'), ['zubaidah $4.00 use'], 'halal: meat only shows Zubaidah');
    await page.click('#slist [data-pid="o"][data-ps="zubaidah"]');
    eq((await stored(page)).list.items[0], { id: 'o', qty: 2, s: 'zubaidah' });
    eq(await buttons(page, 'o'), ['walmart $2.40', 'wegmans $3.00 hi', 'zubaidah $2.00 on', 'alaqsa $1.80 lo']);
    eq((await receipts(page)).stores, { Walmart: ['1 gal @ $3.00 = $3.00'], Zubaidah: ['2 lb @ $1.00 = $2.00', '1 lb @ $4.00 = $4.00'] });
    ok((await text(page, '#slist')).includes('You picked Zubaidah.'));
    await page.click('#t-shop');
    ok((await text(page, '#shopOut')).includes('Onions'), 'the in-store checklist follows the pick');
    await page.click('#t-plan');
    await page.click('#slist [data-auto="o"]');
    eq((await stored(page)).list.items[0], { id: 'o', qty: 2 }, 'Use the best plan clears the pick');
    await page.click('#slist [data-pid="m"][data-ps="wegmans"]'); await page.click('#slist [data-pid="m"][data-ps="wegmans"]');
    eq((await stored(page)).list.items[2], { id: 'm', qty: 1 }, 'tapping your pick again clears it');
    await page.reload(); await page.waitForFunction(() => document.querySelector('#status').textContent.includes('on this device'));
    await page.click('#slist [data-pid="m"][data-ps="wegmans"]'); await page.reload();
    await page.waitForFunction(() => document.querySelector('#status').textContent.includes('on this device'));
    eq(await buttons(page, 'm'), ['walmart $3.00 lo', 'wegmans $3.50 hi on'], 'a pick survives a reload');
  }));

test('[list] price buttons keep focus after a tap; a pick at a store whose price was removed is dropped', () => withPage(
  { products: PB, list: { items: [{ id: 'o', qty: 2 }, { id: 'm', qty: 1, s: 'wegmans' }] } }, async page => {
    await page.click('#slist [data-pid="o"][data-ps="walmart"]');
    eq(await page.evaluate(() => document.activeElement.dataset.ps + ' ' + document.activeElement.className.replace(/\s+/g, ' ')), 'walmart pb on');
    await prices(page); await page.click('[data-ed="m"]'); await page.selectOption('#fstore', 'wegmans');
    await page.fill('#pr-wegmans', ''); await page.click('#save');
    await page.click('#t-plan'); await page.waitForTimeout(50);
    eq((await stored(page)).list.items[1], { id: 'm', qty: 1 });
  }));

test('[list] leaving the new-product form without saving: a later product is not added to the list', () => withPage({ products: FOODS }, async page => {
  await addItem(page, 'Zzz test');
  await page.waitForSelector('#fname', { state: 'visible' });
  await page.click('#t-plan'); await page.click('#t-prices');
  await page.fill('#fname', 'Black pepper'); await page.fill('#pr-walmart', '3'); await page.click('#save');
  eq((await stored(page)).list.items, []);
  ok(page.url().endsWith('#prices'), 'stays on the Price list');
}));

test('[list] a picked store is used even when the trip rules would skip it', () => withPage(
  { settings: {}, products: PB, list: { items: [{ id: 'o', qty: 2 }, { id: 'm', qty: 1 }] } }, async page => {
    eq(Object.keys((await receipts(page)).stores), ['Walmart'], 'default rules: one store');
    await page.click('#slist [data-pid="o"][data-ps="wegmans"]');
    // onions must come from Wegmans now, and the milk follows: a $5 trip to Walmart isn't worth saving $0.50
    eq((await receipts(page)).stores, { Wegmans: ['2 lb @ $1.50 = $3.00', '1 gal @ $3.50 = $3.50'] });
    eq(await buttons(page, 'm'), ['walmart $3.00 lo', 'wegmans $3.50 hi use'], 'milk follows the plan, not a pick');
    ok((await text(page, '#slist')).includes('Bought at Wegmans to keep to fewer stores (+$0.50)'), 'says why the cheapest store is skipped');
  }));

// =====================================================================
// [bags] fruit in fixed-weight bags
// =====================================================================
const OR = () => withMore(P('or', 'Oranges', 'Fruits', 'lb', { walmart: [2.99, 2, 'lb'], wegmans: [3.99, 3, 'lb'] }), { walmart: [[5.99, 5, 'lb']], wegmans: [[6.49, 5, 'lb']] });

test('[bags] the Unit dropdown offers every store bag size', () => withPage({ products: [OR()] }, async page => {
  await page.fill('#pick', 'Oranges');
  eq(await page.$$eval('#punit option', os => os.map(o => o.textContent)), ['lb', 'oz', 'kg', 'g', 'bags of 2 lb (Walmart)', 'bags of 3 lb (Wegmans)', 'bags of 5 lb (Walmart, Wegmans)']);
}));

test('[bags] bag sizes show as "Also sold as" chips under the Product box; a tap picks it in Unit', () => withPage({ products: [OR()] }, async page => {
  await page.fill('#pick', 'Oranges');
  eq(await page.$$eval('#pickHint [data-pk]', bs => bs.map(b => b.textContent)), ['2 lb bag · Walmart', '3 lb bag · Wegmans', '5 lb bag · Walmart, Wegmans']);
  eq(await page.$$eval('#punit optgroup', gs => gs.map(g => g.label)), ['Any amount', 'Bags at your stores'], 'Unit list is grouped');
  await page.fill('#pqty', '');
  await page.click('#pickHint [data-pk="bag:5"]');
  eq(await page.$eval('#punit', s => s.value), 'bag:5', 'chip picks the bag');
  eq(await page.$eval('#pqty', s => s.value), '1', 'empty qty becomes 1 bag');
  eq(await page.$eval('#pickHint [data-pk="bag:5"]', b => b.getAttribute('aria-pressed')), 'true');
  await page.click('#pickHint [data-pk="bag:5"]');
  eq(await page.$eval('#punit', s => s.value), 'lb', 'second tap goes back to the basic unit');
  await page.selectOption('#punit', 'bag:2');
  eq(await page.$$eval('#pickHint .pk.on', bs => bs.map(b => b.dataset.pk)), ['bag:2'], 'chips follow the dropdown');
  await page.fill('#pick', 'Milk');
  eq(await page.$$eval('#pickHint [data-pk]', bs => bs.length), 0, 'no chips without bags');
}));

test('[bags] a bag is compared with the same-weight bag at other stores', () => withPage(
  { products: [OR()], list: { items: [{ id: 'or', qty: 2, u: 'bag:5' }] } }, async page => {
    eq((await receipts(page)).stores, { Walmart: ['2 bags of 5 lb @ $5.99 = $11.98'] });
    eq(await singles(page), ['Walmart $11.98', 'Wegmans $12.98']);
  }));

test('[bags] with no same-weight bag, the nearest smaller or bigger bag is used, not the cheapest size', () => withPage(
  { products: [withMore(P('ap', 'Apples', 'Fruits', 'lb', { walmart: [3, 2, 'lb'], wegmans: [4.2, 3, 'lb'] }), { walmart: [[9, 10, 'lb']] })], list: { items: [{ id: 'ap', qty: 1, u: 'bag:3' }] } }, async page => {
    // Walmart's nearest to 3 lb is its 2 lb bag, not its 10 lb bag; 3 lb needs two 2 lb bags ($6.00)
    eq((await receipts(page)).stores, { Wegmans: ['1 bag of 3 lb @ $4.20 = $4.20'] });
    eq(await singles(page), ['Wegmans $4.20', 'Walmart $6.00']);
  }));

test('[bags] with no same-weight bag, the cheapest whole bags that cover the amount are bought; the receipt names them', () => withPage(
  { products: [OR()], list: { items: [{ id: 'or', qty: 2, u: 'bag:4' }] } }, async page => {
    // 2 x 4 lb = 8 lb. Walmart: four 2 lb bags ($11.96) beat two 5 lb bags ($11.98). Wegmans: three 3 lb bags ($11.97)
    eq((await receipts(page)).stores, { Walmart: ['2 bags of 4 lb (sold in 2 lb bags: buy 4 bags) = $11.96'] });
    eq(await singles(page), ['Walmart $11.96', 'Wegmans $11.97']);
  }));

// Potatoes come in 3, 4, 5 and 10 lb bags across the stores
const POT = (walmart, wegmans, more = {}) => withMore(P('po', 'Potatoes', 'Vegetables', 'lb', { walmart, wegmans }), more);
test('[bags] a bigger bag at the same store is bought when it costs less in total; the plan and in-store list say so', () => withPage(
  { products: [POT([4, 4, 'lb'], [6, 5, 'lb'], { walmart: [[3.5, 5, 'lb']] })], list: { items: [{ id: 'po', qty: 1, u: 'bag:4' }] } }, async page => {
    eq(await receipts(page), { total: '$3.50', stores: { Walmart: ['1 bag of 4 lb (buy 1 bag of 5 lb instead: saves $0.50) = $3.50'] } });
    await page.goto(page.url().split('#')[0] + '#shop');
    eq(await text(page, '#shopOut .tick .tq'), '1 bag of 5 lb (list: 1 bag of 4 lb, saves $0.50)');
  }));

test('[bags] one size smaller is allowed only when it is cheaper per lb than every full-size option; never two sizes down', () => withPage(
  { products: [POT([5, 5, 'lb'], [3.6, 4, 'lb'])], list: { items: [{ id: 'po', qty: 1, u: 'bag:5' }] } }, async page => {
    // 5 lb asked: Wegmans' 4 lb bag is $0.90/lb against Walmart's $1.00/lb, so it wins
    eq((await receipts(page)).stores, { Wegmans: ['1 bag of 5 lb (one size smaller: buy 1 bag of 4 lb) = $3.60'] });
  }).then(() => withPage(
  { products: [POT([5, 5, 'lb'], [4.4, 4, 'lb'])], list: { items: [{ id: 'po', qty: 1, u: 'bag:5' }] } }, async page => {
    // at $1.10/lb the smaller bag is just less food: Wegmans covers 5 lb with two 4 lb bags ($8.80), Walmart's 5 lb wins
    eq((await receipts(page)).stores, { Walmart: ['1 bag of 5 lb @ $5.00 = $5.00'] });
  })));

test('[bags] a smaller bag two sizes down is never bought as one bag', () => withPage(
  { products: [POT([5, 5, 'lb'], [1.5, 3, 'lb'], { walmart: [[4.4, 4, 'lb']] })], list: { items: [{ id: 'po', qty: 1, u: 'bag:5' }] } }, async page => {
    // 3 lb is two sizes below 5 lb (4 lb sits between), so Wegmans must cover 5 lb: two 3 lb bags, $3.00
    eq((await receipts(page)).stores, { Wegmans: ['1 bag of 5 lb (sold in 3 lb bags: buy 2 bags) = $3.00'] });
  }));

test('[bags] milk and eggs too: whole packs, a cheaper size, and one size smaller only when cheaper per unit', async () => {
  const milk = (wegmans) => [P('mk', 'Whole milk', 'Dairy', 'gal', { walmart: [3.5, 1, 'gal'], wegmans })];
  // half gallons at $3.00 a gallon beat Walmart's gallon per gallon: one half gallon, labelled
  await withPage({ products: milk([1.5, 0.5, 'gal']), list: { items: [{ id: 'mk', qty: 1 }] } }, async page => {
    eq((await receipts(page)).stores, { Wegmans: ['1 gal (one size smaller: buy 1 half gal) = $1.50'] });
  });
  // at $3.80 a gallon it's just less milk: two half gallons ($3.80) lose to Walmart's gallon
  await withPage({ products: milk([1.9, 0.5, 'gal']), list: { items: [{ id: 'mk', qty: 1 }] } }, async page => {
    eq((await receipts(page)).stores, { Walmart: ['1 gal @ $3.50 = $3.50'] });
  });
  const eggs = (walmart, wegmans) => [P('eg', 'Eggs', 'Dairy', 'box12', wegmans ? { walmart, wegmans } : { walmart })];
  // 18 eggs where only boxes of 12 are sold: two whole boxes, not 1.5
  await withPage({ products: eggs([3, 12, 'each']), list: { items: [{ id: 'eg', qty: 1, u: 'box of 18' }] } }, async page => {
    eq((await receipts(page)).stores, { Walmart: ['1 box of 18 (sold as box of 12: buy 2 boxes of 12) = $6.00'] });
  });
  // Wegmans' 18 ($0.233 an egg) beats a dozen at $0.25 an egg, so no smaller box
  await withPage({ products: eggs([3, 12, 'each'], [4.2, 18, 'each']), list: { items: [{ id: 'eg', qty: 1, u: 'box of 18' }] } }, async page => {
    eq((await receipts(page)).stores, { Wegmans: ['1 box of 18 @ $4.20 = $4.20'] });
  });
  // a dozen at $0.208 an egg is the better deal: one box of 12, labelled
  await withPage({ products: eggs([2.5, 12, 'each'], [4.2, 18, 'each']), list: { items: [{ id: 'eg', qty: 1, u: 'box of 18' }] } }, async page => {
    eq((await receipts(page)).stores, { Walmart: ['1 box of 18 (one size smaller: buy 1 box of 12) = $2.50'] });
  });
});

test('[bags] a bag on the list keeps working after that store price is removed; meat packs elsewhere are not offered', () => withPage(
  { products: [P('or', 'Oranges', 'Fruits', 'lb', { alaqsa: [1.5, 1, 'lb'] }), P('l', 'Lamb chops', 'Meats', 'lb', { walmart: [20, 3, 'lb'], zubaidah: [9, 1, 'lb'] })],
    list: { items: [{ id: 'or', qty: 1, u: 'bag:5' }] } }, async page => {
    eq(await page.inputValue('#slist select'), 'bag:5');
    eq((await receipts(page)).total, '$7.50');
    await page.fill('#pick', 'Lamb chops');
    eq(await page.$$eval('#punit option', os => os.map(o => o.textContent)), ['lb', 'oz', 'kg', 'g']);
  }));

// =====================================================================
// [saved] saved lists
// =====================================================================
test('[saved] save by name, re-save updates it, Load replaces the list and skips deleted products', () => withPage(
  { products: FOODS, list: { items: [{ id: 'egg', qty: 2, u: 'box of 18' }, { id: 'gone', qty: 1 }] } }, async page => {
    await page.fill('#slName', 'Weekly staples'); await page.click('#slSave');
    await addItem(page, 'Whole milk', 1);
    await page.fill('#slName', '  weekly   STAPLES '); await page.press('#slName', 'Enter');
    ok((await text(page, '#slMsg')).startsWith('Updated'), await text(page, '#slMsg'));
    let s = await stored(page);
    eq(s.saved.lists.map(l => [l.name, l.items.length]), [['Weekly staples', 3]]);
    await clearList(page); await addItem(page, 'Bananas', 6);
    await page.click('[data-sl-load]');
    eq((await stored(page)).list.items, [{ id: 'egg', qty: 2, u: 'box of 18' }, { id: 'milk', qty: 1 }]);
  }));

test('[saved] + Add merges into the current list in each item unit; delete needs two clicks; survives reload', () => withPage(
  { products: FOODS, list: { items: [{ id: 'egg', qty: 1 }] } }, async page => {
    await page.fill('#slName', 'Eggs 18'); await clearList(page); await addItem(page, 'Eggs', 1, 'box of 18'); await page.click('#slSave');
    await clearList(page); await addItem(page, 'Eggs', 1);
    await page.click('[data-sl-add]');
    eq((await stored(page)).list.items, [{ id: 'egg', qty: 2.5 }], '1 box of 12 + 1 box of 18');
    await page.reload(); await page.waitForFunction(() => document.querySelector('#status').textContent.includes('on this device'));
    eq(await page.$$eval('#savedLists strong', e => e.map(x => x.textContent)), ['Eggs 18']);
    await page.click('[data-sl-del]'); eq((await stored(page)).saved.lists.length, 1, 'first click only arms');
    await page.click('[data-sl-del]'); eq((await stored(page)).saved.lists.length, 0);
  }));

// =====================================================================
// [shop] in-store checklist
// =====================================================================
const TRIP = [P('egg', 'Eggs', 'Dairy', 'box12', { walmart: [3.2, 1, 'dozen'], alaqsa: [2.99, 1, 'dozen'] }), P('milk', 'Whole milk', 'Dairy', 'gal', { walmart: [3.5, 1, 'gal'] }),
  P('chk', 'Chicken thighs', 'Meats', 'lb', { zubaidah: [3, 1, 'lb'] }), P('x', 'Saffron', 'Cereals', 'lb', {})];
const TRIP_LIST = { items: [{ id: 'egg', qty: 2 }, { id: 'milk', qty: 1 }, { id: 'chk', qty: 3 }, { id: 'x', qty: 1 }] };

test('[shop] the checklist follows the plan, one card per store, with qty, unit and price; ticks survive a reload', () => withPage(
  { products: TRIP, list: TRIP_LIST }, async page => {
    const cards = () => page.$$eval('#shopOut .shop', cs => cs.map(c => [c.querySelector('h2').innerText.replace(/\s+/g, ' '), [...c.querySelectorAll('.tick')].map(t => t.innerText.replace(/\s+/g, ' '))]));
    eq(await cards(), [['Walmart $3.50', ['Whole milk $3.50 paid today? 1 gal ✎ New price']], ['Zubaidah $9.00', ['Chicken thighs $9.00 paid today? 3 lb ✎ New price']], ['Al-Aqsa $5.98', ['Eggs $5.98 paid today? 2 boxes of 12 ✎ New price']], ['No price yet', ['Saffron 1 lb']]]);
    eq(await text(page, '#shopProg'), '0 of 4 items in your cart.');
    ok((await text(page, '#shopHint')).startsWith('Two ways to change a price: tap the price for what you paid at the counter today'), await text(page, '#shopHint'));
    await page.click('[data-tick="egg"]'); await page.click('[data-tick="x"]');
    await page.reload(); await page.waitForFunction(() => document.querySelector('#status').textContent.includes('on this device'));
    eq(await text(page, '#shopProg'), '2 of 4 items in your cart.');
    eq(await page.$$eval('#shopOut .tick.done .tn', e => e.map(x => x.textContent)), ['Eggs', 'Saffron']);
    await page.click('#shopReset'); eq((await stored(page)).shop.checked, {});
  }, { hash: '#shop' }));

const MANY = [...Array.from({ length: 23 }, (_, i) => P('v' + i, 'Veg ' + String(i + 1).padStart(2, '0'), 'Vegetables', 'lb', { walmart: [1, 1, 'lb'] })), P('mk', 'Whole milk', 'Dairy', 'gal', { walmart: [3, 1, 'gal'] })];
test('[prices] the price list shows 10 products, then the next 10 each time, until all are shown', () => withPage({ products: MANY }, async page => {
  await prices(page);
  const n = () => page.locator('#ptable tr[data-row]').count();
  const btn = () => text(page, '#pNext');
  eq([await n(), await btn()], [10, 'See next 10 products']);
  ok((await text(page, '#pCount')).startsWith('Showing 10 of 24.'));
  // the next products open where the button was: the page doesn't jump
  await page.locator('#pNext').scrollIntoViewIfNeeded();
  const y = await page.evaluate(() => scrollY);
  await page.tap('#pNext'); eq([await n(), await btn()], [20, 'See next 4 products']);
  ok(Math.abs((await page.evaluate(() => scrollY)) - y) < 3, 'no jump');
  await page.tap('#pNext'); eq(await n(), 24); ok(await page.isHidden('#pMore'), 'all shown: no button');
  // a category or a search starts at 10 again, and finds products that weren't on screen
  await page.tap('#cats [data-c="Vegetables"]'); eq([await n(), await btn()], [10, 'See next 10 products']);
  await page.fill('#q', 'veg 23'); eq(await n(), 1); ok(await page.isHidden('#pMore'), 'few matches: no button');
  await page.fill('#q', ''); await page.tap('#cats [data-c="All"]'); eq(await n(), 10);
  // a product you just added shows even when its place is past the first 10
  await page.evaluate(() => (document.querySelector('#addBox').open = true));
  await page.fill('#fname', 'Zucchini'); await page.selectOption('#fcat', 'Vegetables'); await page.fill('#pr-walmart', '2'); await page.click('#save');
  await page.waitForFunction(() => document.querySelector('#fmsg').textContent.includes('Saved Zucchini'));
  ok(await page.isVisible('#ptable tr:has-text("Zucchini")'), 'just saved: shown');
  eq([await n(), await btn()], [11, 'See next 10 products']);
  await page.tap('#pNext'); await page.tap('#pNext'); eq(await n(), 25); ok(await page.isHidden('#pMore'));
}, { viewport: { width: 393, height: 660 }, context: { isMobile: true, hasTouch: true } }));

test('[shop] the "Two ways to change a price" text has See less / See more, remembered on this device', () => withPage(
  { products: TRIP, list: TRIP_LIST }, async page => {
    const hint = async () => (await text(page, '#shopHint')).replace(/\s+/g, ' ').trim();
    eq(await hint(), 'Two ways to change a price. See more', 'a phone starts with one line');
    await page.tap('#shopHintSize');
    const full = await hint();
    ok(full.startsWith('Two ways to change a price: tap the price') && full.endsWith('(updates your price list). See less'), full);
    await page.tap('#shopHintSize');
    eq(await hint(), 'Two ways to change a price. See more');
    eq(await page.getAttribute('#shopHint', 'aria-expanded'), 'false');
    await page.reload(); await page.waitForFunction(() => document.querySelector('#status').textContent.includes('on this device'));
    eq(await hint(), 'Two ways to change a price. See more', 'stays short after a reload');
    await page.focus('#shopHint'); await page.keyboard.press('Enter');
    eq(await hint(), full, 'See more brings it all back');
  }, { hash: '#shop', viewport: { width: 393, height: 660 }, context: { isMobile: true, hasTouch: true } }));

test('[shop] the store name and total stay at the top, right under the Scan receipt bar, while going down its list', () => withPage(
  { products: Array.from({ length: 14 }, (_, i) => P('p' + i, 'Item ' + i, 'Dairy', 'lb', { walmart: [1, 1, 'lb'] })), list: { items: Array.from({ length: 14 }, (_, i) => ({ id: 'p' + i, qty: 1 })) } }, async page => {
    await page.click('#t-shop'); await page.waitForSelector('#shopOut .tick');
    await page.evaluate(() => document.querySelectorAll('#shopOut .tick')[8].scrollIntoView({ block: 'start' }));
    eq(await page.$eval('#shopOut .shop h2', h => [Math.round(h.getBoundingClientRect().top - document.querySelector('#shopBar').getBoundingClientRect().bottom), h.innerText.replace(/\s+/g, ' ')]), [0, 'Walmart $14.00']);
    eq(await page.$eval('#shopBar', b => b.getBoundingClientRect().top), 0);
    ok(await tapTarget(page, '#shopOut .shop h2'), 'nothing covers it');
  }, { viewport: { width: 390, height: 700 } }));

test('[shop] Paid at starts on the ticked items at each store; a store with nothing ticked starts empty', () => withPage(
  { products: TRIP, list: TRIP_LIST }, async page => {
    const paid = () => page.$$eval('#paidRow input', e => e.map(i => [i.dataset.paid, i.value, i.placeholder]));
    eq(await paid(), [['walmart', '', '3.50'], ['zubaidah', '', '9.00'], ['alaqsa', '', '5.98']]);
    await page.click('[data-tick="milk"]');
    eq(await paid(), [['walmart', '3.50', '3.50'], ['zubaidah', '', '9.00'], ['alaqsa', '', '5.98']]);
    await page.fill('#paid-walmart', '3.25');       // a typed amount survives more ticks
    await page.click('[data-tick="egg"]');
    eq(await paid(), [['walmart', '3.25', '3.50'], ['zubaidah', '', '9.00'], ['alaqsa', '5.98', '5.98']]);
    await page.click('#finLog');                    // shopper review bug C: Zubaidah was skipped, so it isn't logged
    eq((await stored(page)).budget.trips.map(t => [t.store, t.amount]), [['walmart', 3.25], ['alaqsa', 5.98]]);
  }, { hash: '#shop' }));

test('[shop] Log to budget saves one trip per store with what was paid, split by category, then clears ticks and removes the bought items', () => withPage(
  { products: TRIP, list: TRIP_LIST }, async page => {
    await page.click('[data-tick="egg"]'); await page.click('[data-tick="chk"]');
    await page.fill('#paid-alaqsa', '6.50');        // paid more than planned
    await page.click('#finLog');
    const s = await stored(page);
    eq(s.budget.trips.map(t => [t.store, t.amount, t.cats]), [['zubaidah', 9, { Meats: 9 }], ['alaqsa', 6.5, { Dairy: 6.5 }]]);
    eq([s.shop.checked, s.list.items.map(i => i.id)], [{}, ['milk', 'x']], 'unbought milk and saffron stay on the list');
    ok((await text(page, '#finMsg')).startsWith('Logged $15.50'), await text(page, '#finMsg'));
    ok((await text(page, '#finish')).includes('Remove the items I bought from my list'));
    await page.click('[data-tick="milk"]'); await page.click('[data-tick="x"]'); await page.click('#finLog');
    ok((await text(page, '#shopOut')).includes('Your shopping list is empty'));
    eq(await page.isVisible('#shopHint'), false, 'no price hint on an empty list');
  }, { hash: '#shop' }));

test('[shop] a sale price paid in the store changes the trip and the budget, never the price list', () => withPage(
  { products: TRIP, list: TRIP_LIST }, async page => {
    const before = (await stored(page)).products;
    const card = sid => page.locator('.shop', { has: page.locator(`[data-off="${sid}"]`) }).innerText().then(t => t.replace(/\s+/g, ' '));
    // milk on sale: tap its price, type what you paid
    await page.click('[data-edit="milk"]');
    eq(await page.inputValue('#ped-in'), '3.50');
    await page.fill('#ped-in', '2.99'); await page.press('#ped-in', 'Enter');
    let c = await card('walmart');
    ok(c.startsWith('Walmart $2.99 In cart $2.99 · saved $0.51') && c.includes('$3.50 $2.99'), c);
    eq((await stored(page)).shop.checked.milk, true, 'entering a paid price ticks the item');
    // 10% off everything at Al-Aqsa today: eggs $5.98 -> $5.38
    await page.click('[data-off="alaqsa"]');
    await page.fill('#off-in', '10'); await page.click('[data-osave="alaqsa"]');
    c = await card('alaqsa');
    ok(c.startsWith('Al-Aqsa $5.38 In cart $0.00 10% off today'), c);   // nothing ticked yet, so nothing saved yet
    await page.click('[data-tick="egg"]');
    ok((await card('alaqsa')).startsWith('Al-Aqsa $5.38 In cart $5.38 · saved $0.60'), await card('alaqsa'));
    eq(await page.$$eval('#paidRow input', e => e.map(i => [i.dataset.paid, i.value])), [['walmart', '2.99'], ['zubaidah', ''], ['alaqsa', '5.38']]);
    // a reload keeps the sale prices
    await page.reload(); await page.waitForFunction(() => document.querySelector('#status').textContent.includes('on this device'));
    eq((await stored(page)).shop.paid, { milk: 2.99 });
    eq((await stored(page)).shop.off, { alaqsa: 10 });
    // back to the regular price
    await page.click('[data-edit="milk"]'); await page.click('[data-pclear="milk"]');
    ok((await card('walmart')).startsWith('Walmart $3.50 In cart $3.50'), await card('walmart'));
    await page.click('[data-edit="milk"]'); await page.fill('#ped-in', '2.99'); await page.click('[data-psave="milk"]');
    await page.click('#finLog');
    const s = await stored(page);
    eq(s.budget.trips.map(t => [t.store, t.amount, t.cats]), [['walmart', 2.99, { Dairy: 2.99 }], ['alaqsa', 5.38, { Dairy: 5.38 }]]);
    ok((await text(page, '#finMsg')).includes('Sale prices saved you $1.11.'), await text(page, '#finMsg'));
    eq(s.products, before, 'price list untouched');
    eq([s.shop.paid, s.shop.off], [{}, {}], 'sale prices end with the trip');
  }, { hash: '#shop' }));

const MIX = [P('milk', 'Whole milk', 'Dairy', 'gal', { walmart: [3.5, 1, 'gal'] }), P('rice', 'Basmati rice', 'Cereals', 'lb', { walmart: [10, 1, 'lb'] }),
  P('tom', 'Tomatoes', 'Vegetables', 'lb', { walmart: [4, 1, 'lb'] })];
test('[shop] savings and the budget split count only ticked items; % off over 100 is refused with a message', () => withPage(
  { products: MIX, list: { items: [{ id: 'milk', qty: 1 }, { id: 'rice', qty: 1 }, { id: 'tom', qty: 1 }] } }, async page => {
    await page.click('[data-off="walmart"]');
    await page.fill('#off-in', '150'); await page.click('[data-osave="walmart"]');
    eq(await text(page, '#off-msg'), 'Enter a % from 0 to 100.');
    await page.fill('#off-in', '10'); await page.press('#off-in', 'Enter');
    await page.click('[data-tick="milk"]');
    const card = (await page.locator('.shop').first().innerText()).replace(/\s+/g, ' ');
    ok(card.startsWith('Walmart $15.75 In cart $3.15 · saved $0.35'), card);   // shopper review round 2, bug 1
    await page.click('[data-info="i-saved-walmart"]');
    ok((await text(page, '#i-saved-walmart')).startsWith("Saved vs. regular prices on the items you've ticked"));
    eq(await page.inputValue('#paid-walmart'), '3.15');
    await page.click('#finLog');
    const s = await stored(page);
    eq(s.budget.trips.map(t => [t.store, t.amount, t.cats]), [['walmart', 3.15, { Dairy: 3.15 }]]);   // bug 2: no rice or tomatoes
    ok((await text(page, '#finMsg')).endsWith('Sale prices saved you $0.35.'), await text(page, '#finMsg'));
  }, { hash: '#shop' }));

test('[shop] the price editor asks for the total paid, not the per-unit price', () => withPage(
  { products: MIX, list: { items: [{ id: 'tom', qty: 2 }] } }, async page => {
    await page.click('[data-edit="tom"]');
    eq(await text(page, 'label[for="ped-in"]'), 'Total you paid for 2 lb (not the per-lb price) $');
  }, { hash: '#shop' }));

test('[budget] a logged trip can be edited: remove a wrong item, add tax, change the amount of a manual trip', () => withPage(
  { products: MIX, list: { items: [{ id: 'milk', qty: 1 }, { id: 'rice', qty: 1 }, { id: 'tom', qty: 1 }] } }, async page => {
    await page.click('[data-tick="milk"]'); await page.click('[data-tick="rice"]');
    await page.fill('#paid-walmart', '13.50'); await page.click('#finLog');
    let t = (await stored(page)).budget.trips[0];
    eq([t.amount, t.items], [13.5, [{ n: 'Whole milk', c: 'Dairy', a: 3.5 }, { n: 'Basmati rice', c: 'Cereals', a: 10 }]]);
    await page.goto(page.url().split('#')[0] + '#budget');
    await page.click(`[data-tedit="${t.id}"]`);
    const rows = () => page.$$eval('#te-rows .erow', rs => rs.map(r => [r.querySelector('.en').value, r.querySelector('.ec').value, r.querySelector('.ea').value]));
    eq(await rows(), [['Whole milk', 'Dairy', '3.50'], ['Basmati rice', 'Cereals', '10.00']]);
    eq(await text(page, '#te-total'), '$13.50');
    await page.click('#te-rows .erow:nth-child(2) [data-erm]');            // rice was added by mistake
    await page.click('[data-eadd]'); await page.fill('#te-rows .erow:last-child .ea', '0.28');
    eq(await text(page, '#te-total'), '$3.78');
    await page.click(`[data-esave="${t.id}"]`);
    t = (await stored(page)).budget.trips[0];
    eq([t.amount, t.cats, t.items.map(x => x.n)], [3.78, { Dairy: 3.5, Tax: 0.28 }, ['Whole milk', 'Tax']]);
    ok((await text(page, '#bBy')).includes('Tax'), await text(page, '#bBy'));
    // a trip typed by hand: one "Not split" entry; change its amount and store
    await page.fill('#tAmt', '20'); await page.click('#tAdd');
    const m = (await stored(page)).budget.trips[1];
    await page.click(`[data-tedit="${m.id}"]`);
    eq(await rows(), [['Trip', 'Not split', '20.00']]);
    await page.fill('#te-rows .ea', '22.40'); await page.selectOption('#te-store', 'alaqsa');
    await page.click(`[data-esave="${m.id}"]`);
    const m2 = (await stored(page)).budget.trips[1];
    eq([m2.amount, m2.store, m2.cats, m2.items], [22.4, 'alaqsa', undefined, undefined]);
    // emptying a trip is refused; delete is the way to remove it
    await page.click(`[data-tedit="${m.id}"]`); await page.click('#te-rows [data-erm]'); await page.click(`[data-esave="${m.id}"]`);
    ok((await text(page, '#te-msg')).startsWith('A trip needs a total above $0.'));
  }, { hash: '#shop' }));

test('[budget] the pencil on the last trip moves the page so the trip and Save trip are both on the screen, on phones and computers', async () => {
  const m = new Date().toISOString().slice(0, 8);
  const trips = [1, 2, 3, 4, 5].map(i => ({ id: 't' + i, date: m + '01', store: 'walmart', amount: 10 * i, note: '', cats: { Dairy: 5, Cereals: 10 * i - 5 }, items: [{ n: 'Milk', c: 'Dairy', a: 5 }, { n: 'Rice', c: 'Cereals', a: 10 * i - 5 }] }));
  for (const viewport of [{ width: 360, height: 740 }, { width: 390, height: 844 }, { width: 1280, height: 640 }])
    await withPage({}, async page => {
      await page.evaluate(t => { const d = JSON.parse(localStorage.getItem('gco-v1')); d.budget = { monthly: 600, trips: t }; localStorage.setItem('gco-v1', JSON.stringify(d)); }, trips);
      await page.reload();
      const pen = page.locator('[data-tedit]').last();
      await pen.waitFor();
      // the last trip just above the bottom of the screen (or the tab bar)
      await pen.evaluate(e => e.scrollIntoView({ block: 'end' }));
      await pen.click();
      await page.waitForFunction(() => {
        const nav = document.querySelector('nav').getBoundingClientRect(), floor = nav.top > innerHeight / 2 ? nav.top : innerHeight;
        const ed = document.querySelector('.tedit'), row = ed.previousElementSibling.getBoundingClientRect();
        return row.top >= 0 && ed.querySelector('[data-esave]').getBoundingClientRect().bottom <= floor;
      }, null, { timeout: 4000 });
    }, { viewport, hash: '#budget' });
});

test('[ui] (i) buttons open and close their help text', () => withPage({ products: MIX }, async page => {
  await form(page);
  eq(await page.isVisible('#i-cmp'), false);
  await page.click('[data-info="i-cmp"]');
  ok((await text(page, '#i-cmp')).startsWith('How stores are compared.'));
  eq(await page.getAttribute('[data-info="i-cmp"]', 'aria-expanded'), 'true');
  await page.click('[data-info="i-cmp"]');
  eq(await page.isVisible('#i-cmp'), false);
  const box = await page.locator('[data-info="i-cmp"]').boundingBox();
  ok(box.width >= 44 && box.height >= 44, JSON.stringify(box));
  await page.click('#t-plan'); await page.click('#tripSettings summary'); await page.click('#tripMore summary'); await page.click('[data-info="i-trip"]');
  ok((await text(page, '#i-trip')).includes('Meat only comes from stores marked as halal'));
}));

// a Galaxy A34 running Samsung Internet: a 384 px wide touch screen. Taps here are real touch taps, not clicks.
const A34 = { viewport: { width: 384, height: 854 }, context: { isMobile: true, hasTouch: true, deviceScaleFactor: 2.8125,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-A346B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36' } };
// the element a finger on the centre of sel would land on is sel itself (nothing on top of it)
const tapTarget = (page, sel) => page.$eval(sel, el => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!hit && el.contains(hit); });
test('[ui] phone (Galaxy A34): tapping the tabs switches views, and tapping Add or a suggestion adds to the list', () => withPage({ products: MIX }, async page => {
  const shown = () => page.$$eval('main > section', ss => ss.filter(s => !s.classList.contains('hide')).map(s => s.id));
  for (const v of ['shop', 'prices', 'budget', 'settings', 'plan']) {
    await page.locator('#t-' + v).scrollIntoViewIfNeeded();
    ok(await tapTarget(page, '#t-' + v), 'tab covered: ' + v);
    await page.tap('#t-' + v);
    await page.waitForFunction(v => !document.querySelector('#v-' + v).classList.contains('hide'), v, { timeout: 3000 }).catch(() => {});
    eq(await shown(), ['v-' + v], v);
  }
  // type part of a name, tap the suggestion, then tap Add (suggestions open must not cover Add)
  await page.tap('#pick'); await page.keyboard.type('whole');
  ok(await page.isVisible('#sugg li[data-i="0"]'), 'suggestion shown');
  ok(await tapTarget(page, '#addItem'), 'Add covered while suggestions are open');
  await page.tap('#sugg li[data-i="0"]');
  eq(await page.inputValue('#pick'), 'Whole milk');
  await page.fill('#pqty', '2'); await page.tap('#addItem');
  eq((await stored(page)).list.items.map(i => [i.id, i.qty]), [['milk', 2]]);
  // a full name typed and Add tapped straight away
  await page.tap('#pick'); await page.keyboard.type('Basmati rice'); await page.tap('#addItem');
  eq((await stored(page)).list.items.map(i => i.id), ['milk', 'rice']);
  ok((await text(page, '#slist')).includes('Basmati rice'));
}, A34));

// After an update a phone can keep an old cached js/app.js next to the new index.html: the tabs and Add then did
// nothing at all. index.html links every CSS/JS file with a hash of its contents, so a changed file is a new URL.
test('[ui] index.html links css and js with up-to-date content stamps (run node tools/stamp.js)', async () => {
  const { check } = require('../tools/stamp');
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'index.html'), 'utf8');
  for (const [rel, { want, found }] of Object.entries(check(html))) eq(found, [want], rel + ' stamp in index.html (run node tools/stamp.js)');
});
// light-dark() needs Chrome 123+; on older Samsung Internet every colour written with it was dropped
test('[ui] no CSS that older Samsung Internet drops (light-dark())', async () => {
  const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'css', 'app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  ok(!/light-dark\(/.test(css), 'css/app.css uses light-dark()');
});

// =====================================================================
// [budget] monthly budget
// =====================================================================
const thisMonth = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
const lastMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };

test('[budget] spent, left and the meter for this month; by store and by category; over budget is flagged', () => {
  const m = thisMonth();
  return withPage({ settings: {}, budget: undefined, products: [], list: { items: [] } }, async page => {
    await page.evaluate(m => {
      const d = JSON.parse(localStorage.getItem('gco-v1'));
      d.budget = { monthly: 100, trips: [{ id: 't1', date: m + '-01', store: 'walmart', amount: 30, cats: { Dairy: 20, Fruits: 10 } }, { id: 't2', date: m + '-02', store: 'zubaidah', amount: 40 }] };
      localStorage.setItem('gco-v1', JSON.stringify(d));
    }, m);
    await page.reload(); await page.waitForFunction(() => document.querySelector('#status').textContent.includes('on this device'));
    await page.goto(page.url().split('#')[0] + '#budget');
    const t = await text(page, '#bSum');
    ok(t.includes('$70.00') && t.includes('of $100.00 budget') && t.includes('$30.00 left'), t);
    eq(await page.$eval('#bSum .meter i', i => i.style.width), '70%');
    eq(await page.$$eval('#bBy .bars', bs => bs.map(b => b.innerText.replace(/\s+/g, ' ').trim())), ['Zubaidah $40.00 Walmart $30.00', 'Not split $40.00 Dairy $20.00 Fruits $10.00']);
    const y = sel => page.$eval(sel, e => e.getBoundingClientRect().top);
    ok(await y('#bSum .meter') < await y('#bLimit') && await y('#bLimit') < await y('#bBy .bars'), 'the monthly budget is above By store');
    // the donut: one part per category; tapping a part or its row names it in the middle
    const parts = await page.$$eval('#bDonut circle', c => c.map(x => [x.dataset.c, x.dataset.p, x.dataset.v]));
    eq(parts, [['Dairy', '29%', '$20.00'], ['Fruits', '14%', '$10.00'], ['Not split', '57%', '$40.00']]);
    eq((await text(page, '.dmid')).split(/\s*\n\s*/), ['$70.00', 'spent']);
    await page.click('#bCats .br:has-text("Fruits")');
    eq((await text(page, '.dmid')).split(/\s*\n\s*/), ['14%', 'Fruits', '$10.00']);
    await page.fill('#bLimit', '50'); await page.dispatchEvent('#bLimit', 'change');
    ok((await text(page, '#bSum')).includes('Over budget by $20.00'));
    eq((await stored(page)).budget.monthly, 50);
  });
});

test('[budget] log a trip by hand, see it under its month, delete it with two clicks', () => withPage({}, async page => {
  const lm = lastMonth();
  await page.fill('#tAmt', ''); await page.click('#tAdd'); ok((await text(page, '#tMsg')).includes('Enter the amount'));
  await page.fill('#tDate', lm + '-15'); await page.selectOption('#tStore', 'other'); await page.fill('#tAmt', '42.5'); await page.fill('#tNote', 'Eid groceries'); await page.click('#tAdd');
  eq((await stored(page)).budget.trips.map(t => [t.date, t.store, t.amount, t.note]), [[lm + '-15', 'other', 42.5, 'Eid groceries']]);
  eq(await page.$$eval('#bTrips tr', r => r.map(x => x.innerText.replace(/\s+/g, ' ').trim())), [lm.slice(5) + '/15 Other storeEid groceries $42.50 ✎ ✕'.replace('storeEid', 'store Eid')]);
  await page.click('#bNext');
  eq(await page.$$eval('#bTrips tr', r => r.length), 0, 'this month has no trips');
  await page.click('#bPrev');
  await page.click('[data-trip]'); eq((await stored(page)).budget.trips.length, 1);
  await page.click('[data-trip]'); eq((await stored(page)).budget.trips.length, 0);
}, { hash: '#budget' }));

// =====================================================================
// [table] price list
// =====================================================================
const BASE = [P('m', 'Milk', 'Dairy', 'gal', { walmart: [3, 1, 'gal'], wegmans: [1.5, 1, 'half gal'] }), P('a', 'Apples', 'Fruits', 'lb', { walmart: [2, 1, 'lb'] }),
  P('l', 'Lamb chops', 'Meats', 'lb', { zubaidah: [9, 1, 'lb'] })];

test('[table] sorted by category then name; ties both highlighted; filter, search and "no matches"', () => withPage({ products: BASE }, async page => {
  eq(await page.$$eval('#ptable tbody strong', e => e.map(x => x.textContent)), ['Milk', 'Apples', 'Lamb chops']);
  eq(await page.$$eval('#ptable tbody tr:first-child .best', e => e.length), 2, 'Walmart and Wegmans tie at $3.00/gal');
  await page.click('[data-c="Fruits"]'); eq(await page.$$eval('#ptable tbody strong', e => e.map(x => x.textContent)), ['Apples']);
  await page.fill('#q', 'kiwi'); ok((await text(page, '#ptable tbody')).includes('No products match "kiwi" in Fruits'));
}, { hash: '#prices' }));

test('[table] delete needs two clicks, also after the table re-renders, and removes the item from the list', () => withPage(
  { products: BASE, list: { items: [{ id: 'm', qty: 1 }] } }, async page => {
    await page.click('[data-del="m"]'); eq(await text(page, '[data-del="m"]'), 'Delete?');
    await page.fill('#q', 'mil');                        // re-render resets the armed button
    await page.click('[data-del="m"]'); eq((await stored(page)).products.length, 3, 'one click after re-render must not delete');
    await page.click('[data-del="m"]');
    const s = await stored(page);
    eq([s.products.length, s.list.items], [2, []]);
  }, { hash: '#prices' }));

// =====================================================================
// [variety] a labelled price (e.g. Honeycrisp at Walmart) can be bought exactly, at that store
// =====================================================================
test('[variety] the form saves a label for the main price and each extra price; the price list shows it', () => withPage({}, async page => {
  await form(page);
  await page.fill('#fname', 'Apples'); await page.selectOption('#funit', 'lb');
  await page.fill('#pr-walmart', '1.99'); await page.fill('#vl-walmart', '  Gala ');
  await page.click('[data-more="walmart"]');
  await page.fill('#mo-walmart .mpr', '2.49'); await page.fill('#mo-walmart .mlb', 'Honey   crisp');
  await page.click('#save');
  const p = (await stored(page)).products[0];
  eq([p.prices.walmart.label, p.more.walmart.map(m => [m.price, m.label])], ['Gala', [[2.49, 'Honey crisp']]]);
  await prices(page);
  ok((await text(page, '#ptable')).includes('Gala · 2 prices'), await text(page, '#ptable'));
}));

test('[variety] buying a variety uses that store and price only, together with the trip rules', () => {
  const apples = withMore(P('a', 'Apples', 'Fruits', 'lb', { walmart: [1.99, 1, 'lb'], wegmans: [1.49, 1, 'lb'] }), { walmart: [[2.49, 1, 'lb']] });
  apples.prices.walmart.label = 'Gala'; apples.more.walmart[0].label = 'Honeycrisp';
  const milk = P('m', 'Milk', 'Dairy', 'gal', { walmart: [4, 1, 'gal'], wegmans: [3, 1, 'gal'] });
  return withPage({ settings: {}, products: [apples, milk], list: { items: [{ id: 'm', qty: 2 }, { id: 'a', qty: 2, u: 'var:walmart:Honeycrisp' }] } }, async page => {
    // Honeycrisp is only at Walmart, so Walmart is needed. Wegmans would save $2 on milk: under the default rules
    // ($6 basket < $25, $2 < $5 savings) the milk joins Walmart; with no rules it splits
    let r = await receipts(page);
    eq(r.stores, { Walmart: ['2 gal @ $4.00 = $8.00', '2 lb @ $2.49 = $4.98'] });
    await settingsPage(page);
    for (const k of ['minBasket', 'minSave', 'trip']) await page.uncheck('#u-' + k);
    r = await receipts(page);
    eq(r.stores, { Walmart: ['2 lb @ $2.49 = $4.98'], Wegmans: ['2 gal @ $3.00 = $6.00'] });
// the list kept the kind as the unit ("var:walmart:Honeycrisp", as above) until it got its own place
    eq([await page.inputValue('#slist [data-k]'), await page.$$eval('#slist [data-u^="a"] option', os => os.map(o => o.textContent))], ['Honeycrisp', ['lb (loose)']]);
  });
});

// =====================================================================
// [settings] store rules: the optimizer itself is unit-tested in tests/optimizer.test.js; these check the wiring
// =====================================================================
// Walmart has everything; Wegmans is $4 cheaper on cereal ($12 of items) and $8 cheaper on a big milk order ($30)
const RULES = [P('m', 'Milk', 'Dairy', 'gal', { walmart: [4, 1, 'gal'], wegmans: [3, 1, 'gal'] }),
  P('c', 'Cereal', 'Cereals', 'each', { walmart: [8, 1, 'each'], wegmans: [6, 1, 'each'] }),
  P('r', 'Rice', 'Cereals', 'lb', { walmart: [1, 1, 'lb'], wegmans: [2, 1, 'lb'] }),
  P('k', 'Chicken thighs', 'Meats', 'lb', { zubaidah: [3, 1, 'lb'] })];
// Trip settings is a dropdown under the shopping list; open it if it's closed
const settingsPage = async page => {
  if (!page.url().endsWith('#plan') && page.url().includes('#')) await page.goto(page.url().split('#')[0] + '#plan');
  if (!(await page.$eval('#tripSettings', d => d.open))) await page.click('#tripSettings summary');
  if (!(await page.$eval('#tripMore', d => d.open))) await page.click('#tripMore summary');
};
// the plan comparison table as text (it can be folded away, so read textContent): one line per row, cells split by |
const trade = page => page.$eval('#planOut', o => [...o.querySelectorAll('.tradeoff tr, .warn')].map(tr => tr.cells ? [...tr.cells].map(c => c.textContent.replace(/\s+/g, ' ').trim()).join(' | ') : tr.textContent.trim()).join('\n'));

test('[settings] defaults ($25 basket, $5 savings, $5 trip) keep a small saving at the main store and say why', () => withPage(
  { settings: {}, products: RULES, list: { items: [{ id: 'c', qty: 2 }, { id: 'r', qty: 20 }] } }, async page => {
    // split: Walmart $20 rice + Wegmans $12 cereal = $32; Walmart alone $36. Wegmans saves $4 on $12: under both minimums
    let r = await receipts(page);
    eq([r.total, Object.keys(r.stores)], ['$36.00', ['Walmart']]);
    const t = await trade(page);
    ok(/1 store.* \| \$36\.00 \| \$36\.00 \| Your plan/.test(t) && /2 stores.* \| \$32\.00 \| \$37\.00/.test(t), t);
    ok(t.includes('Skipped: Wegmans gets only $12.00 of items (minimum $25)'), t);
    ok(!(await plan(page)).includes('Settings:'), 'no rules sentence on the plan');
    eq(await page.$eval('.tradeoff', d => d.open), true, 'a skipped cheaper plan opens the comparison');
    eq([await page.$$eval('nav a', as => as.map(a => a.textContent.trim())), await page.$eval('#tripSettings', d => d.open), await text(page, '#tripSettings > summary')],
      [['Plan my shopping', 'In store', 'Price list', 'Budget', 'Settings'], false, 'Trip settings'], 'Trip settings live on the plan (the Settings tab is only text size, buttons and colours) and start closed');
    await settingsPage(page);
    eq(await page.$$eval('.setcard input[type=range]', is => is.map(i => i.value)), ['5', '25', '5', '4']);
    eq(await page.isChecked('#s-zubaidahFixed'), true);
    // drop the rules and the split wins, live
    await page.fill('#s-minBasket', '10'); await page.fill('#s-minSave', '4'); await page.fill('#s-trip', '0');
    ok(/2 stores.* \| \$32\.00 \| \$32\.00 \| Your plan/.test(await trade(page)), await trade(page));
    eq(await text(page, '#tripSettings > summary'), 'Trip settings (changed)');
    await page.goto(page.url().split('#')[0] + '#plan');
    r = await receipts(page);
    eq([r.total, Object.keys(r.stores)], ['$32.00', ['Walmart', 'Wegmans']]);
    await settingsPage(page); await page.fill('#s-minSave', '5');
    eq(Object.keys((await receipts(page)).stores), ['Walmart'], '$4 saving is under a $5 minimum');
    await page.click('#s-reset');
    eq(await page.$$eval('.setcard input[type=range]', is => is.map(i => i.value)), ['5', '25', '5', '4']);
    eq((await stored(page)).settings, {});
  }));

test('[settings] each rule can be ticked off; savings moves in 50-cent steps', () => withPage(
  { settings: {}, products: RULES, list: { items: [{ id: 'c', qty: 2 }, { id: 'r', qty: 20 }] } }, async page => {
    // Wegmans: $12 of items, saves $4. Defaults keep Walmart only
    await settingsPage(page);
    eq(await page.getAttribute('#s-minSave', 'step'), '0.5');
    await page.fill('#s-minSave', '4.5'); eq(await text(page, '#s-minSaveV'), '$4.50');
    await page.fill('#s-minSave', '5');
    await page.uncheck('#u-minBasket');
    eq([await page.isDisabled('#s-minBasket'), await text(page, '#s-minBasketV')], [true, 'off']);
    ok((await trade(page)).includes('Skipped: Wegmans saves only $4.00 (minimum $5)'), 'savings rule still on');
    await page.uncheck('#u-minSave');
    ok((await trade(page)).includes('Costs $1.00 more'), 'now only the $5 trip cost keeps Walmart alone');
    await page.uncheck('#u-trip');
    let r = await receipts(page);
    eq([r.total, Object.keys(r.stores)], ['$32.00', ['Walmart', 'Wegmans']]);
    await page.uncheck('#u-maxStores');
    eq(await text(page, '#tripSettings > summary'), 'Trip settings (changed)');
    eq((await stored(page)).settings, { minSave: 5, on: { minBasket: false, minSave: false, trip: false, maxStores: false } });
    await page.reload(); await page.waitForFunction(() => document.querySelector('#status').textContent.includes('on this device'));
    eq(await page.$$eval('.rule input', is => is.map(i => i.checked)), [false, false, false, false]);
    await settingsPage(page); await page.check('#u-trip');
    eq(Object.keys((await receipts(page)).stores), ['Walmart'], 'trip cost back on: $32 + $5 > $36');
    await page.click('#s-reset');
    eq([await page.$$eval('.rule input', is => is.map(i => i.checked)), (await stored(page)).settings], [[true, true, true, true], {}]);
  }));

test('[settings] the summary at the top of Trip settings says what the rules do, highlights changes, shrinks with See less', () => withPage(
  { settings: {}, products: RULES, list: { items: [{ id: 'c', qty: 2 }] } }, async page => {
    await page.click('#tripSettings summary');
    const sum = () => page.$eval('#tripSumText', e => { const c = e.cloneNode(true); c.querySelector('#tripSumSize')?.remove(); return c.textContent.replace(/\s+/g, ' ').trim(); });
    const changed = () => page.$$eval('#tripSumText strong.ch', bs => bs.map(b => b.textContent));
    const DEF = "Fewer stores, small savings skipped.You'll shop at up to 4 stores, plus Zubaidah for meat. A store is skipped if it saves you less than $5 or you'd buy under $25 there. Each extra trip counts as $5.";
    eq(await sum(), DEF);
    eq([await changed(), await page.$eval('#tripMore', d => d.open), await page.isVisible('#s-minSave'), await page.textContent('#tripSumSize')],
      [[], false, true, 'See less'], 'defaults: nothing highlighted, the savings slider stays in view, More options closed');
    eq(await page.$$eval('#tripSumText p:last-child > *:last-child', b => b.map(x => x.id)), ['tripSumSize'], 'See less ends the summary text, on its line');
    await page.click('#tripMore summary');
    await page.fill('#s-minSave', '4.5'); await page.fill('#s-maxStores', '2');
    await page.uncheck('#u-minBasket'); await page.uncheck('#s-zubaidahFixed');
    const CH = "Fewer stores, small savings skipped.You'll shop at up to 2 stores. A store is skipped if it saves you less than $4.50. Each extra trip counts as $5. Zubaidah counts as a store for meat.";
    eq([await sum(), await changed()], [CH, ['2 stores', '$4.50', 'Zubaidah counts as a store for meat.']], 'changed rules are highlighted');
    await page.click('#tripSumSize');
    eq([await sum(), await page.textContent('#tripSumSize')], ['Up to 2 stores · min $4.50 saving · $5 a trip', 'See more'], 'See less: one short line');
    await page.reload(); await page.waitForFunction(() => document.querySelector('#status').textContent.includes('on this device'));
    await page.click('#tripSettings summary');
    eq(await sum(), 'Up to 2 stores · min $4.50 saving · $5 a trip', 'the short summary and the settings survive a reload');
    await page.click('#tripMore summary'); await page.click('#s-reset');
    eq([await sum(), await changed()], ['Up to 4 stores · min $5 saving · min $25 basket · $5 a trip', []]);
    await page.click('#tripSumSize');
    eq(await sum(), DEF, 'See more brings the full summary back');
    for (const k of ['minSave', 'minBasket', 'trip', 'maxStores']) await page.uncheck('#u-' + k);
    eq(await sum(), "Lowest prices, even if it takes more stores.You'll shop at as many stores as it takes, plus Zubaidah for meat.", 'every rule off');
  }));

test('[settings] Trip settings: Close and Done close it (wide and phone), number boxes take 2 decimals, a tap anywhere on the summary switches', () => withPage(
  { settings: {}, products: RULES, list: { items: [{ id: 'c', qty: 2 }, { id: 'r', qty: 20 }] } }, async page => {
    await page.click('#tripSettings summary');
    eq(await page.isVisible('#tripClose'), true, 'Close shows while open');
    await page.click('#tripClose');
    eq([await page.$eval('#tripSettings', d => d.open), await page.isVisible('#tripClose')], [false, false], '✕ Close closes it');
    await page.click('#tripSettings summary'); await page.click('#tripMore summary');
    eq(await page.$$eval('.tsfoot button', bs => bs.map(b => b.textContent)), ['Default trip settings', 'Done']);
    const r = await page.evaluate(() => [document.querySelector('#s-reset').getBoundingClientRect(), document.querySelector('#tripDone').getBoundingClientRect(), document.querySelector('.tsfoot').getBoundingClientRect()]);
    ok(Math.abs(r[0].top - r[1].top) < 2 && Math.abs(r[1].right - r[2].right) < 2, 'Done sits on the same line, right-aligned');
    // number boxes: up to 2 decimals, kept in range, whole stores for the store limit
    await page.fill('#n-minSave', '4.37');
    eq([(await stored(page)).settings.minSave, await text(page, '#s-minSaveV'), await page.inputValue('#s-minSave')], [4.37, '$4.37', '4.5'], 'a typed value is used exactly; the slider moves near it');
    ok((await text(page, '#tripSumText')).includes('$4.37'), 'the summary follows a typed value');
    await page.fill('#n-minBasket', '99'); await page.press('#n-minBasket', 'Tab');
    eq([(await stored(page)).settings.minBasket, await page.inputValue('#n-minBasket')], [60, '60'], 'kept within the slider range');
    await page.fill('#n-trip', '2.555'); await page.press('#n-trip', 'Tab');
    eq([(await stored(page)).settings.trip, await page.inputValue('#n-trip')], [2.56, '2.56'], 'rounded to cents');
    await page.fill('#n-maxStores', '2.6'); await page.press('#n-maxStores', 'Tab');
    eq((await stored(page)).settings.maxStores, 3, 'whole stores');
    await page.fill('#s-minBasket', '30');
    eq(await page.inputValue('#n-minBasket'), '30', 'moving a slider updates its box');
    await page.uncheck('#u-trip');
    eq(await page.isDisabled('#n-trip'), true, 'a rule that is off greys out its box');
    // the summary switches with a tap anywhere on it, not only on See less
    await page.click('#tripSumText .tshead');
    eq(await text(page, '#tripSumSize'), 'See more', 'a tap on the text shows less');
    await page.click('#tripSum', { position: { x: 5, y: 5 } });
    eq(await text(page, '#tripSumSize'), 'See less', 'a tap on the box shows more');
    await page.focus('#tripSum'); await page.keyboard.press('Enter');
    eq(await text(page, '#tripSumSize'), 'See more', 'Enter works too');
    eq(await text(page, '.halalnote'), 'Your halal store: Zubaidah. Mark another store as halal in Stores.');
    await page.click('#tripDone');
    eq(await page.$eval('#tripSettings', d => d.open), false, 'Done closes it');
    // phones: Close and Done close the drop-down under the plan bar
    await page.setViewportSize({ width: 390, height: 844 });
    for (const b of ['#tripClose', '#tripDone']) {
      await page.click('#pbTrip');
      if (!(await page.$eval('#tripMore', d => d.open))) await page.click('#tripMore summary');
      await page.click(b);
      eq([await page.locator('#tripDrop').isHidden(), await page.getAttribute('#pbTrip', 'aria-expanded')], [true, 'false'], b + ' closes the phone drop-down');
    }
  }));

test('[settings] Zubaidah meat stop: free when on; a counted store with a trip cost when off', () => withPage(
  { settings: { minBasket: 0, minSave: 0, trip: 5, maxStores: 1 }, products: RULES, list: { items: [{ id: 'm', qty: 10 }, { id: 'k', qty: 2 }] } }, async page => {
    let r = await receipts(page);
    eq([r.total, Object.keys(r.stores)], ['$36.00', ['Wegmans', 'Zubaidah']]);
    ok(!(await trade(page)).includes('trips'), 'the Zubaidah meat stop adds no trip cost');
    await settingsPage(page); await page.uncheck('#s-zubaidahFixed');
    const t = await trade(page);
    ok(t.includes('the store limit was raised'), 'meat forces a second store past the 1-store limit\n' + t);
  }));

test('[settings] store limit and the in-store checklist follow the rules', () => withPage(
  { settings: { minBasket: 0, minSave: 0, trip: 0, maxStores: 3 }, products: RULES, list: { items: [{ id: 'm', qty: 10 }, { id: 'r', qty: 20 }] } }, async page => {
    eq(Object.keys((await receipts(page)).stores), ['Walmart', 'Wegmans']);
    await settingsPage(page); await page.fill('#s-maxStores', '1');
    eq(Object.keys((await receipts(page)).stores), ['Walmart']);
    await page.goto(page.url().split('#')[0] + '#shop');
    eq(await page.$$eval('#shopOut .shop h2 span:first-child', hs => hs.map(h => h.textContent)), ['Walmart']);
  }));

// =====================================================================
// [storage] persistence and bad data
// =====================================================================
test('[storage] list, units, products, store rules and area survive a reload', () => withPage({ products: FOODS }, async page => {
  await addItem(page, 'Eggs', 2, 'box of 18');
  await settingsPage(page); await page.fill('#s-trip', '7');
  await page.fill('#s-minBasket', '40'); await page.uncheck('#s-zubaidahFixed');
  await prices(page); await page.fill('#area', '14623'); await page.press('#area', 'Tab');
  await page.waitForTimeout(1000);
  await page.reload(); await page.waitForFunction(() => document.querySelector('#status').textContent.includes('on this device'));
  eq(await page.inputValue('#area'), '14623');
  eq((await stored(page)).settings, { minBasket: 40, minSave: 0, trip: 7, maxStores: 3, zubaidahFixed: false, area: '14623' });
  await settingsPage(page);
  eq([await page.inputValue('#s-trip'), await page.inputValue('#s-minBasket'), await page.isChecked('#s-zubaidahFixed')], ['7', '40', false]);
  await page.goto(page.url().split('#')[0] + '#plan');
  eq(await page.inputValue('#slist select'), 'box of 18');
}));

test('[storage] corrupted saved data never stops the app from starting', async () => {
  const bad = [{ products: { x: 1 }, list: {} }, { products: [{ id: 'n' }, null, P('a', 'Apples', 'Fruits', 'weird', { walmart: [2, 1, 'lb'] })], list: { items: 'x' } },
    { products: [P('a', 'Apples', 'Fruits', 'lb', null)], list: { items: [{ id: 'a', qty: 'abc' }, { qty: 2 }] } }];
  for (const d of bad) await withPage(d, async page => {
    ok((await text(page, '#planOut')).length > 0);
    ok(!(await page.content()).includes('undefined'), 'no "undefined" shown');
  });
});

test('[storage] product names and units are escaped, never run as HTML', () => withPage(
  { products: [P('x', '<img src=x onerror="window.__x=1">', 'Dairy', 'lb', { walmart: [1, 1, '<b>lb</b>'] })], list: { items: [{ id: 'x', qty: 1 }] } }, async page => {
    await prices(page);
    eq(await page.evaluate(() => [window.__x, document.querySelectorAll('main img, main b').length]), [undefined, 0]);
  }));

// starter prices: a test file, not the real data/starter-prices.json
const STARTER = { items: [
  { name: 'Whole milk', cohort: 'Dairy', store: 'Walmart', price: 3, size: 1, unit: 'gal', updated: '2026-12-01' },
  { name: 'Whole milk', cohort: 'Dairy', store: 'Wegmans', price: 2, unit: 'half gal', updated: '2026-12-02' },
  { name: 'Eggs', cohort: 'Dairy', store: 'Al-Aqsa', price: 4, unit: 'dozen', updated: '2026-12-03' },
  { name: 'Oranges', cohort: 'Fruits', store: 'Walmart', price: 1, unit: 'per lb', updated: '2026-12-01' },
  { name: 'Oranges', cohort: 'Fruits', store: 'Walmart', price: 4, size: 5, unit: 'lb', updated: '2026-12-01' },
  { name: 'Lamb chops', cohort: 'Meats', store: 'Zubaidah', price: 9, unit: 'lb', updated: '2026-12-01' },
  { name: 'Bad row', cohort: 'Gadgets', store: 'Walmart', price: 1, unit: 'lb' },
  { name: 'No price', cohort: 'Dairy', store: 'Target', price: 1, unit: 'lb' },
] };
test('[storage] a first visit loads the starter prices once; edits and deletes survive a reload', async () => {
  const { page, ctx } = await open({}, { fresh: true, starter: STARTER });
  try {
    const ps = (await stored(page)).products;
    eq(ps.map(p => [p.id, p.name, p.category, p.unit, p.updated]), [
      ['s-whole-milk', 'Whole milk', 'Dairy', 'gal', '2026-12-02'], ['s-eggs', 'Eggs', 'Dairy', 'box12', '2026-12-03'],
      ['s-oranges', 'Oranges', 'Fruits', 'lb', '2026-12-01'], ['s-lamb-chops', 'Lamb chops', 'Meats', 'lb', '2026-12-01']]);
    eq(ps[0].prices.wegmans, { price: 2, size: 1, unit: 'half gal', src: 'starter', at: '2026-12-02' });
    eq(ps[2].more, { walmart: [{ price: 4, size: 5, unit: 'lb', src: 'starter', at: '2026-12-01' }] });
    await prices(page);
    eq(await page.$$eval('#ptable tbody tr', r => r.length), 4);
    // delete Eggs, change milk's Walmart price, then reload: the starter file must not come back
    await page.click('#ptable [data-del="s-eggs"]'); await page.click('#ptable [data-del="s-eggs"]');
    await page.click('#ptable [data-ed="s-whole-milk"]'); await page.fill('#pr-walmart', '3.5'); await page.click('#save');
    await page.reload(); await page.waitForFunction(() => document.querySelector('#status').textContent.includes('on this device'));
    const after = (await stored(page)).products;
    eq(after.map(p => p.name).sort(), ['Lamb chops', 'Oranges', 'Whole milk']);
    eq(after.find(p => p.id === 's-whole-milk').prices.walmart.price, 3.5);
  } finally { await ctx.close(); }
});

test('[storage] Reset to starter prices restores starter products and keeps the ones you added', async () => {
  const { page, ctx } = await open({ products: [P('mine', 'Basmati rice', 'Cereals', 'lb', { walmart: [10, 10, 'lb'] }),
    P('old', 'whole milk', 'Dairy', 'gal', { walmart: [9, 1, 'gal'] })] }, { starter: STARTER });
  try {
    eq((await stored(page)).products.length, 2, 'saved data: the starter file is not loaded');
    await prices(page);
    await page.click('#starterReset');
    eq((await stored(page)).products.length, 2, 'first tap only asks');
    await page.click('#starterReset');
    await page.waitForFunction(() => document.querySelector('#starterMsg').textContent.startsWith('Restored'));
    const ps = (await stored(page)).products;
    eq(ps.map(p => p.id), ['mine', 'old', 's-eggs', 's-oranges', 's-lamb-chops']);
    eq([ps[1].name, ps[1].prices.walmart.price], ['Whole milk', 3], 'same name: replaced, id kept');
  } finally { await ctx.close(); }
});

test('[storage] with no starter file a first visit starts empty and still works', async () => {
  const { page, ctx, errors } = await open({}, { fresh: true, starter: 404 });
  try {
    eq((await stored(page)).products, []);
    eq(errors.filter(e => !/404/.test(e)), []);
  } finally { await ctx.close(); }
});

// =====================================================================
// [ui] tabs, layout, Claude-only features
// =====================================================================
test('[ui] opening #plan does not jump past the header; the estimate button is hidden outside Claude', () => withPage({ products: BASE }, async page => {
  eq(await page.evaluate(() => scrollY), 0);
  await page.click('#t-plan'); eq(await page.evaluate(() => scrollY), 0);
  ok(!(await page.isVisible('#estimate')));
  ok(!(await page.isVisible('#fname')) && !(await page.isVisible('#addBox')), 'the add-product form is not on the Plan tab');
  await prices(page); ok(await page.isVisible('#addBox summary') && !(await page.isVisible('#fname')), 'Price list: form starts closed');
}, { hash: '#plan' }));

test('[ui] at 375px wide nothing runs off the screen', () => withPage(
  { products: [...FOODS, OR()], list: { items: [{ id: 'egg', qty: 2, u: 'box of 18' }, { id: 'or', qty: 1, u: 'bag:5' }, { id: 'ban', qty: 6 }] } }, async page => {
    await page.fill('#pick', 'Oranges');
    const over = () => page.evaluate(() => [...document.querySelectorAll('main *, nav')].filter(e => e.offsetParent && e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('nav')).map(e => e.tagName + '#' + e.id));
    eq(await over(), [], 'plan');
    for (const v of ['shop', 'budget', 'prices']) { await page.click('#t-' + v); eq(await over(), [], v); }
    await page.click('#addBox summary'); await page.fill('#fname', 'Eggs'); eq(await over(), [], 'add-product form');
  }, { viewport: { width: 375, height: 800 } }));

// App settings tab: text size, button size and colours, kept on this device in their own key
test('[settings] app settings: text and button size scale the whole app, survive a reload, and fit a 375px phone', () => withPage(
  { products: [...FOODS, OR()], list: { items: [{ id: 'egg', qty: 2, u: 'box of 18' }, { id: 'or', qty: 1, u: 'bag:5' }, { id: 'ban', qty: 6 }] } }, async page => {
    const size = () => page.evaluate(() => ({
      body: parseFloat(getComputedStyle(document.body).fontSize),
      h2: parseFloat(getComputedStyle(document.querySelector('#v-plan h2')).fontSize),
      add: Math.round(document.querySelector('#addItem').getBoundingClientRect().height),
    }));
    const base = await size();
    eq(base.add, 44, 'normal button height');
    await page.click('#t-settings');
    eq(await page.$$eval('#v-settings input:checked:not([name=mode])', a => a.map(i => i.name + '=' + i.value)), ['fs=1', 'bs=1', 'theme='], 'defaults ticked');
    await page.click('#setFs label:nth-child(5)'); // Extra large text
    await page.click('#setBs label:nth-child(5)'); // Extra large buttons
    await page.click('#setTheme label:nth-child(4)'); // Dark
    eq(await page.evaluate(() => JSON.parse(localStorage.getItem('grocial-display'))), { fs: '1.3', bs: '1.4', theme: 'dark' });
    await page.reload();
    eq(await page.evaluate(() => document.documentElement.dataset.theme), 'dark', 'theme after reload');
    await page.click('#t-plan');
    await page.waitForFunction(() => !document.querySelector('#v-plan').classList.contains('hide'));
    const big = await size();
    eq([big.body / base.body, big.h2 / base.h2].map(x => +x.toFixed(2)), [1.3, 1.3], 'text 1.3x');
    ok(big.add >= 61, 'Add button 1.4x tall: ' + big.add);
    // the main app data is untouched, and Start over-style wipes of gco-v1 leave the display choice alone
    eq((await stored(page)).list.items.length, 3);
    const over = () => page.evaluate(() => [...document.querySelectorAll('main *')].filter(e => e.offsetParent && e.getBoundingClientRect().right > innerWidth + 1).map(e => e.tagName + '#' + e.id + '.' + e.className));
    for (const v of ['plan', 'shop', 'budget', 'prices', 'settings']) {
      await page.click('#t-' + v);
      await page.waitForFunction(v => !document.querySelector('#v-' + v).classList.contains('hide'), v);
      eq(await over(), [], v + ' at XL');
    }
    await page.click('#setReset');
    eq(await page.evaluate(() => JSON.parse(localStorage.getItem('grocial-display'))), { fs: '1', bs: '1', theme: 'dark' }, 'reset keeps colours');
  }, { viewport: { width: 375, height: 800 } }));

// =====================================================================
// [bar] phone: sticky "Best plan" bar above the list, and the plan as a bottom sheet
// =====================================================================
// a Galaxy A34 at its narrowest CSS size (360 x 800), with real touch taps
const A34S = { viewport: { width: 360, height: 800 }, context: A34.context };
// the bar's text, whitespace collapsed: [main button, manual row]
const bar = page => page.evaluate(() => {
  const b = document.querySelector('#planBar');
  if (!b || b.classList.contains('hide') || !b.offsetParent && getComputedStyle(b).position !== 'fixed' && !b.getClientRects().length) return null;
  // textContent: the words as written (the label is shown in capitals by CSS only)
  const t = e => e && !e.classList.contains('hide') ? e.textContent.replace(/\s+/g, ' ').trim() : '';
  return [t(b.querySelector('#pbOpen')), t(b.querySelector('#pbMan'))];
});
// the bottom sheet as { total, stores: { Store: [lines] } }, or null while closed
const sheet = page => page.evaluate(() => {
  const s = document.querySelector('#planSheet');
  if (s.hidden) return null;
  const out = { head: s.querySelector('.shhead').innerText.replace(/\s+/g, ' ').trim(), stores: {} };
  for (const g of s.querySelectorAll('.shstore')) out.stores[g.querySelector('h3').innerText.replace(/\s+/g, ' ').trim()] = [...g.querySelectorAll('li')].map(l => l.innerText.replace(/\s+/g, ' ').trim());
  return out;
});

test('[bar] phone: the bar shows the best plan and the cheapest single store, and updates as each item is tapped in', () => withPage({ products: PB }, async page => {
  eq(await bar(page), null, 'no bar while the list is empty');
  await page.tap('#pick'); await page.keyboard.type('Onions'); await page.fill('#pqty', '2'); await page.tap('#addItem');
  eq(await bar(page), ['Best plan $1.80 · 1 store View', ''], 'no single-store line when one store is the best plan');
  await page.tap('#pick'); await page.keyboard.type('Milk'); await page.tap('#addItem');
  eq(await bar(page), ['Best plan $4.80 · 2 stores View Walmart only $5.40', '']);
  eq(await text(page, '#planOut .big'), '$4.80', 'the bar matches the plan');
  await page.tap('#pick'); await page.keyboard.type('Chicken thighs'); await page.tap('#addItem');
  eq(await bar(page), ['Best plan $8.80 · 3 stores View', ''], 'no store has every item: no single-store line');
  // it stays at the top of the screen while you scroll down the list and the plan
  await page.evaluate(() => document.querySelector('#tripSettings').scrollIntoView());
  const r = await page.$eval('#planBar', e => { const b = e.getBoundingClientRect(); return [Math.round(b.top), b.height > 0]; });
  eq(r, [0, true], 'stuck to the top');
  ok(await tapTarget(page, '#pbOpen'), 'nothing covers the bar');
}, A34S));

test('[bar] desktop: no bar, layout unchanged', () => withPage({ products: PB, list: { items: [{ id: 'o', qty: 2 }] } }, async page => {
  eq(await page.isVisible('#planBar'), false);
  eq(await page.isVisible('#pbOpen'), false);
  const cols = await page.$eval('#v-plan .grid', g => getComputedStyle(g).gridTemplateColumns.split(' ').length);
  eq(cols, 2, 'list and plan side by side');
}));

test('[bar] manual picks: the pick is fixed, the rest re-optimized, the total shows the difference from the best plan; Reset clears every pick', () => withPage(
  { products: PB, list: { items: [{ id: 'o', qty: 2 }, { id: 'c', qty: 1 }, { id: 'm', qty: 1 }] } }, async page => {
    eq(await bar(page), ['Best plan $8.80 · 3 stores View', '']);
    await page.tap('#slist [data-pid="o"][data-ps="zubaidah"]');
    eq(await bar(page), ['Your plan $9.00 · 2 stores View +$0.20 vs best ($8.80)', '1 manual Use best plan']);
    await page.tap('#slist [data-pid="m"][data-ps="wegmans"]');
    eq(await bar(page), ['Your plan $9.50 · 2 stores View +$0.70 vs best ($8.80)', '2 manual Use best plan']);
    eq(await text(page, '#planOut .big'), '$9.50', 'the bar matches the plan');
    ok(await tapTarget(page, '#pbReset'), 'Reset is not covered');
    const box = await page.locator('#pbReset').boundingBox();
    ok(box.height >= 40 && box.width >= 44, 'Reset is big enough to tap: ' + JSON.stringify(box));
    await page.tap('#pbReset');
    eq((await stored(page)).list.items, [{ id: 'o', qty: 2 }, { id: 'c', qty: 1 }, { id: 'm', qty: 1 }], 'Reset clears every pick');
    eq(await bar(page), ['Best plan $8.80 · 3 stores View', '']);
    eq(await buttons(page, 'o'), ['walmart $2.40', 'wegmans $3.00 hi', 'zubaidah $2.00', 'alaqsa $1.80 lo use'], 'items are back on their best store');
  }, A34S));

test('[bar] manual picks with the trip rules: the other items follow the pick; a pick that adds a store says so', () => withPage(
  { settings: {}, products: PB, list: { items: [{ id: 'o', qty: 2 }, { id: 'm', qty: 1 }] } }, async page => {
    eq(await bar(page), ['Best plan $5.40 · 1 store View', '']);
    await page.tap('#slist [data-pid="o"][data-ps="wegmans"]');
    // the milk moves to Wegmans too: a $5 trip to Walmart isn't worth saving $0.50
    eq(await bar(page), ['Your plan $6.50 · 1 store View +$1.10 vs best ($5.40)', '1 manual Use best plan']);
    await page.tap('#slist [data-pid="o"][data-ps="alaqsa"]');
    // cheaper on items, but Al-Aqsa is an extra stop the rules would skip
    eq(await bar(page), ['Your plan $4.80 · 2 stores View $0.60 less, 1 more store than best ($5.40)', '1 manual Use best plan']);
  }, A34S));

test('[bar] tapping the bar opens the plan as a bottom sheet by store; one tap closes it; tabs and Add still work', () => withPage(
  { products: PB, list: { items: [{ id: 'o', qty: 2 }, { id: 'c', qty: 1 }, { id: 'm', qty: 1, s: 'wegmans' }] } }, async page => {
    eq(await sheet(page), null);
    await page.tap('#pbOpen');
    eq(await sheet(page), { head: 'Your plan $9.30 · 3 stores +$0.50 vs best ($8.80)', stores: {
      'Wegmans $3.50': ['Milk 1 gal $3.50 manual'], 'Zubaidah $4.00': ['Chicken thighs 1 lb $4.00'], 'Al-Aqsa $1.80': ['Onions 2 lb $1.80'] } });
    eq(await page.getAttribute('#pbOpen', 'aria-expanded'), 'true');
    ok(await tapTarget(page, '#shClose'), 'close button not covered');
    await page.tap('#shClose');
    eq(await sheet(page), null, 'the close button closes it');
    eq(await page.getAttribute('#pbOpen', 'aria-expanded'), 'false');
    // tapping outside the panel closes it too
    await page.tap('#pbOpen');
    await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished))); // after the slide-up
    const panel = await page.locator('#planSheet .shpanel').boundingBox();
    ok(panel.y > 80 && panel.y + panel.height <= 800 + 1, 'the panel sits at the bottom: ' + JSON.stringify(panel));
    await page.touchscreen.tap(180, 30);
    eq(await sheet(page), null, 'a tap above the panel closes it');
    // Escape closes it (keyboards); "See full plan" closes it and scrolls to the plan
    await page.tap('#pbOpen'); await page.keyboard.press('Escape');
    eq(await sheet(page), null, 'Escape closes it');
    await page.tap('#pbOpen'); await page.tap('#shFull');
    eq(await sheet(page), null);
    const top = await page.$eval('#planOut', e => Math.round(e.getBoundingClientRect().top));
    ok(top >= 0 && top < 400, 'scrolled to the full plan: ' + top);
    // the sheet follows changes to the list while open
    await page.tap('#pbOpen');
    await page.evaluate(() => document.querySelector('#planSheet .shbody').innerHTML.length > 0);
    await page.tap('#shClose');
    // tabs and Add still work afterwards
    await page.evaluate(() => scrollTo(0, 0));
    for (const v of ['shop', 'prices', 'plan']) {
      await page.tap('#t-' + v);
      await page.waitForFunction(v => !document.querySelector('#v-' + v).classList.contains('hide'), v, { timeout: 3000 }).catch(() => {});
      eq(await page.isVisible('#v-' + v), true, v);
    }
    eq(await page.isVisible('#planBar'), true, 'bar back on the Plan tab');
    await page.tap('#pick'); await page.keyboard.type('Onions'); await page.tap('#addItem');
    eq((await stored(page)).list.items.find(i => i.id === 'o').qty, 3, 'Add still works');
    eq(await bar(page), ['Your plan $10.20 · 3 stores View +$0.50 vs best ($9.70)', '1 manual Use best plan']);
  }, A34S));

// =====================================================================
// [stores] the store list as saved data: add, rename, Compare on/off, halal tag, archive, many stores
// =====================================================================
const chips = page => page.$$eval('#chips li', ls => ls.map(l => l.textContent.trim()));
const storeRow = (page, id) => '#stList [data-st="' + id + '"]';
const ST = (id, name, color, x = {}) => ({ id, name, color, ...x });
const FOUR = [ST('walmart', 'Walmart', '#2a64c5'), ST('wegmans', 'Wegmans', '#8a4b2f'), ST('zubaidah', 'Zubaidah', '#1f7a4c', { tags: ['halal-meat'] }), ST('alaqsa', 'Al-Aqsa', '#b8770a')];

test('[stores] nothing saved: the four starting stores, nothing new written, and the header links to Edit stores', () => withPage(
  { products: [P('m', 'Milk', 'Dairy', 'gal', { walmart: [3, 1, 'gal'] })] }, async page => {
    eq(await chips(page), ['Walmart', 'Wegmans', 'Zubaidah · halal meat', 'Al-Aqsa', 'Fish from any store', 'Edit stores']);
    eq('stores' in (await stored(page)), false, 'no store list is written until one is changed');
    await page.click('#chips a[href="#stores"]');
    await page.waitForFunction(() => !document.querySelector('#v-prices').classList.contains('hide'));
    eq([await page.isVisible('#v-prices'), await page.evaluate(() => document.querySelector('#storesBox').open)], [true, true]);
    eq(await page.$$eval('#stList [data-st]', ls => ls.map(l => l.dataset.st)), ['walmart', 'wegmans', 'zubaidah', 'alaqsa']);
    ok((await text(page, '#stCount')).includes('4 compared'));
  }));

test('[stores] add Aldi by name: saved with a new id and colour, in the product form, and the plan uses its prices', () => withPage(
  { products: [P('m', 'Milk', 'Dairy', 'gal', { walmart: [3.5, 1, 'gal'], wegmans: [4, 1, 'gal'] })], list: { items: [{ id: 'm', qty: 1 }] } }, async page => {
    await page.goto(page.url().split('#')[0] + '#stores');
    await page.fill('#stNew', 'Aldi'); await page.click('#stAdd');
    const s = (await stored(page)).stores.stores;
    eq(s.map(x => x.id), ['walmart', 'wegmans', 'zubaidah', 'alaqsa', 'aldi']);
    eq([s[4].name, /^#[0-9a-f]{6}$/.test(s[4].color), s[0].search], ['Aldi', true, 'https://www.walmart.com/search?q={q}']);
    ok((await text(page, '#stMsg')).startsWith('Added Aldi.'));
    ok((await chips(page)).includes('Aldi'));
    // a price at Aldi through the product form
    await page.click('#ptable [data-ed="m"]');
    await st(page, 'aldi'); await page.fill('#pr-aldi', '2.89'); await page.click('#save');
    eq((await stored(page)).products[0].prices.aldi.price, 2.89);
    eq(await page.$$eval('#ptable thead th', t => t.map(x => x.textContent)), ['Product', 'Unit', 'Walmart', 'Wegmans', 'Zubaidah', 'Al-Aqsa', 'Aldi', '']);
    await page.click('#t-plan');
    eq((await receipts(page)).stores, { Aldi: ['1 gal @ $2.89 = $2.89'] });
    // the same name again, in any case or spacing, is refused
    await page.goto(page.url().split('#')[0] + '#stores');
    await page.fill('#stNew', ' ALDI '); await page.click('#stAdd');
    eq([await text(page, '#stMsg'), (await stored(page)).stores.stores.length], ['You already have a store called Aldi.', 5]);
  }));

test('[stores] a second halal store: meat goes to the cheaper one as the free stop, and the texts name both', () => withPage(
  { products: [P('c', 'Chicken thighs', 'Meats', 'lb', { walmart: [1, 1, 'lb'], zubaidah: [4, 1, 'lb'], hub: [3, 1, 'lb'] }), P('o', 'Onions', 'Vegetables', 'lb', { walmart: [1, 1, 'lb'] })],
    stores: { stores: [...FOUR, ST('hub', 'Halal Hub', '#7a3e9d', { tags: ['halal-meat'] })] },
    list: { items: [{ id: 'c', qty: 2 }, { id: 'o', qty: 1 }] }, settings: { minBasket: 0, minSave: 0, trip: 5, maxStores: 1 } }, async page => {
    eq((await receipts(page)).stores, { Walmart: ['1 lb @ $1.00 = $1.00'], 'Halal Hub': ['2 lb @ $3.00 = $6.00'] });
    ok((await page.$eval('#tripMore', d => d.textContent)).includes('Zubaidah or Halal Hub'), 'Trip settings name both halal stores');
    eq(await chips(page), ['Walmart', 'Wegmans', 'Zubaidah · halal meat', 'Al-Aqsa', 'Halal Hub · halal meat', 'Fish from any store', 'Edit stores']);
    // untick Halal meat on Halal Hub: meat goes back to Zubaidah
    await page.goto(page.url().split('#')[0] + '#stores');
    await page.uncheck(storeRow(page, 'hub') + ' [data-sh]');
    eq((await stored(page)).stores.stores[4].tags, undefined);
    await page.click('#t-plan');
    eq((await receipts(page)).stores, { Walmart: ['1 lb @ $1.00 = $1.00'], Zubaidah: ['2 lb @ $4.00 = $8.00'] });
  }));

test('[stores] Compare off: the store is left out of plans and the form, and editing a product keeps its prices there', () => withPage(
  { products: [P('m', 'Milk', 'Dairy', 'gal', { walmart: [3.5, 1, 'gal'], alaqsa: [3, 1, 'gal'] })], list: { items: [{ id: 'm', qty: 1 }] } }, async page => {
    eq(Object.keys((await receipts(page)).stores), ['Al-Aqsa']);
    await page.goto(page.url().split('#')[0] + '#stores');
    await page.uncheck(storeRow(page, 'alaqsa') + ' [data-son]');
    eq((await stored(page)).stores.stores[3].on, false);
    ok(!(await chips(page)).includes('Al-Aqsa'));
    await page.click('#ptable [data-ed="m"]');
    eq(await page.$$eval('#fstore option', o => o.map(x => x.value)), ['walmart', 'wegmans', 'zubaidah']);
    await page.fill('#pr-walmart', '3.25'); await page.click('#save');
    eq((await stored(page)).products[0].prices.alaqsa.price, 3, 'the price at the store that is off is kept');
    await page.click('#t-plan');
    eq((await receipts(page)).stores, { Walmart: ['1 gal @ $3.25 = $3.25'] });
    // the last compared store can't be turned off
    await page.goto(page.url().split('#')[0] + '#stores');
    for (const id of ['wegmans', 'zubaidah']) await page.uncheck(storeRow(page, id) + ' [data-son]');
    await page.click(storeRow(page, 'walmart') + ' [data-son]');
    eq([await page.isChecked(storeRow(page, 'walmart') + ' [data-son]'), await text(page, '#stMsg')], [true, 'Keep at least one store to compare.']);
  }));

test('[stores] rename, reorder, archive and restore a store with prices; delete an empty one', () => withPage(
  { products: [P('m', 'Milk', 'Dairy', 'gal', { alaqsa: [3, 1, 'gal'] })], stores: { stores: [...FOUR, ST('empty', 'Corner Shop', '#475569')] } }, async page => {
    await page.goto(page.url().split('#')[0] + '#stores');
    await page.fill(storeRow(page, 'alaqsa') + ' [data-sn]', 'Al Aqsa Market'); await page.press(storeRow(page, 'alaqsa') + ' [data-sn]', 'Enter');
    await page.click(storeRow(page, 'alaqsa') + ' [data-smore]'); // the order is behind ⋯
    await page.click(storeRow(page, 'alaqsa') + ' [data-sup]');
    await page.click(storeRow(page, 'alaqsa') + ' [data-smore]');
    let s = (await stored(page)).stores.stores;
    eq(s.map(x => x.id + ':' + x.name), ['walmart:Walmart', 'wegmans:Wegmans', 'alaqsa:Al Aqsa Market', 'zubaidah:Zubaidah', 'empty:Corner Shop']);
    // a store with prices is archived (prices kept); an empty one is deleted
    const more = id => page.click(storeRow(page, id) + ' [data-smore]');
    ok(await page.isHidden(storeRow(page, 'alaqsa') + ' [data-sarch]'), 'Archive is behind ⋯');
    await more('alaqsa');
    ok(await page.isHidden(storeRow(page, 'alaqsa') + ' [data-sdel]'), 'a store with prices has no Delete');
    await page.click(storeRow(page, 'alaqsa') + ' [data-sarch]');
    await more('empty');
    await page.click(storeRow(page, 'empty') + ' [data-sdel]');
    s = (await stored(page)).stores.stores;
    eq([s.map(x => x.id), !!s[2].archived, (await stored(page)).products[0].prices.alaqsa.price], [['walmart', 'wegmans', 'alaqsa', 'zubaidah'], true, 3]);
    eq(await page.$$eval('#ptable thead th', t => t.map(x => x.textContent)), ['Product', 'Unit', 'Walmart', 'Wegmans', 'Zubaidah', '']);
    ok((await page.textContent('#stArchList')).includes('Al Aqsa Market'), await page.textContent('#stArchList'));
    await page.click('#stArch summary'); await page.click('#stArchList [data-srest]');
    eq((await stored(page)).stores.stores.map(x => x.id + (x.archived ? '*' : '')), ['walmart', 'wegmans', 'zubaidah', 'alaqsa']);
  }));

test('[stores] Add store is on top; the title stays on screen while scrolling, and closing from there goes back to the card', () => withPage(
  { products: Array.from({ length: 30 }, (_, i) => P('p' + i, 'Item ' + i, 'Dairy', 'lb', { walmart: [1, 1, 'lb'] })), stores: { stores: [...FOUR, ...['Aldi', 'Lidl', 'Tops', 'Costco'].map(n => ST(n.toLowerCase(), n, '#475569'))] } }, async page => {
    await page.goto(page.url().split('#')[0] + '#stores');
    await page.waitForTimeout(100);
    const top = s => page.$eval(s, e => Math.round(e.getBoundingClientRect().top));
    ok(await top('#stAdd') < await top('#stList'), 'Add store is above the stores');
    await page.evaluate(() => document.querySelector('#stList li:nth-child(6)').scrollIntoView({ block: 'start' }));
    eq(await top('#storesBox > summary'), 0, 'the title sticks');
    ok(await tapTarget(page, '#storesBox > summary'), 'and can be tapped');
    await page.uncheck('#stList li:nth-child(8) [data-son]');
    ok(await tapTarget(page, '#stMsg'), 'the message shows under it');
    await page.click('#storesBox > summary');
    await page.waitForFunction(() => { const d = document.querySelector('#storesBox'), t = d.getBoundingClientRect().top; return !d.open && t >= 0 && t < 300; }, null, { timeout: 2000 });
  }, { viewport: { width: 390, height: 800 } }));

test('[stores] website: + Link takes an address with or without https, Visit opens it; a search link gives its home page', () => withPage(
  { products: [], stores: { stores: [...FOUR, ST('lidl', 'Lidl', '#475569', { search: 'https://www.lidl.com/search?q={q}' })] } }, async page => {
    await page.goto(page.url().split('#')[0] + '#stores');
    const visit = id => page.$eval(storeRow(page, id), l => l.querySelector('a.stweb')?.getAttribute('href') || l.querySelector('.stweb').textContent);
    eq([await visit('lidl'), await visit('alaqsa')], ['https://www.lidl.com/', '+ Link']);
    await page.click(storeRow(page, 'alaqsa') + ' [data-sweb]');
    eq(await page.evaluate(() => document.activeElement.matches('[data-st="alaqsa"] [data-sw]')), true, 'ready to type');
    await page.keyboard.type('javascript:alert(1)'); await page.keyboard.press('Enter');
    eq([await text(page, '#stMsg'), await visit('alaqsa')], ['Use a web address, such as www.aldi.us.', '+ Link']);
    await page.fill(storeRow(page, 'alaqsa') + ' [data-sw]', 'www.alaqsa.example/buffalo'); await page.keyboard.press('Enter');
    eq(await visit('alaqsa'), 'https://www.alaqsa.example/buffalo');
    // Look it up: the store's own search when the app has it, otherwise a Google search of its website
    const look = async () => { await form(page); await page.fill('#fname', ''); await page.fill('#fname', 'Whole milk'); return page.$$eval('#look a', a => a.map(x => x.textContent + ' ' + x.getAttribute('href'))); };
    const own = 'Lidl search https://www.lidl.com/search?q=Whole%20milk', site = 'Al-Aqsa search https://www.google.com/search?q=site%3Aalaqsa.example%20Whole%20milk';
    eq(await look(), [site, own]);
    await page.goto(page.url().split('#')[0] + '#stores');
    await page.click(storeRow(page, 'lidl') + ' [data-smore]'); await page.fill(storeRow(page, 'lidl') + ' [data-sw]', ''); await page.keyboard.press('Enter');
    eq([await visit('lidl'), await look()], ['+ Link', [site]], 'removing the website removes its search too');
    await page.reload(); await page.waitForFunction(() => document.querySelector('#status').textContent.includes('on this device'));
    eq([await visit('alaqsa'), (await stored(page)).stores.stores[3].web], Array(2).fill('https://www.alaqsa.example/buffalo'), 'kept after a reload');
    eq(await page.$eval(storeRow(page, 'alaqsa') + ' a.stweb', x => [x.target, x.rel]), ['_blank', 'noopener']);
  }));

test('[stores] eight stores: 5 table columns plus Other stores, 4 price buttons plus +N, a store limit up to 6, and partly priced stores are named', () => {
  const extra = ['Aldi', 'Lidl', 'Tops', 'Costco'].map((n, i) => ST(n.toLowerCase(), n, ['#0b6e8a', '#7a3e9d', '#c2410c', '#4d7c0f'][i]));
  const all = { walmart: [5, 1, 'lb'], wegmans: [6, 1, 'lb'], zubaidah: [4.5, 1, 'lb'], alaqsa: [4, 1, 'lb'], aldi: [3.5, 1, 'lb'], lidl: [3, 1, 'lb'], tops: [7, 1, 'lb'], costco: [2.5, 1, 'lb'] };
  return withPage({ products: [P('o', 'Onions', 'Vegetables', 'lb', all), P('r', 'Rice', 'Cereals', 'lb', { walmart: [1, 1, 'lb'], costco: [0.9, 1, 'lb'] })],
    stores: { stores: [...FOUR, ...extra] }, list: { items: [{ id: 'o', qty: 1 }, { id: 'r', qty: 1 }] } }, async page => {
    const btn = await page.$$eval('#slist [data-lp="o"] .pb', b => b.map(x => x.dataset.ps || x.textContent));
    eq(btn, ['costco', 'lidl', 'aldi', 'alaqsa', '+4more']);
    await page.click('#slist [data-lpmore="o"]');
    eq((await page.$$('#slist [data-lp="o"] .pb')).length, 8);
    ok((await plan(page)).includes('6 stores are missing some prices') && (await page.textContent('#planOut .partial')).includes('Lidl was compared on 1 of 2 items'), await plan(page));
    await page.click('#t-prices');
    eq(await page.$$eval('#ptable thead th', t => t.map(x => x.textContent)), ['Product', 'Unit', 'Walmart', 'Wegmans', 'Zubaidah', 'Al-Aqsa', 'Aldi', 'Other stores', '']);
    eq(await page.$eval('#ptable tbody tr:first-child td:nth-child(8)', td => [...td.children].map(c => c.textContent)), ['$2.50', 'Costco']);
    eq(await page.$eval('#s-maxStores', e => e.max), '6');
    eq((await chips(page)).slice(-4), ['Lidl', '+2 more', 'Fish from any store', 'Edit stores']);
  });
});

test('[stores] starter prices: a row for a store you added is loaded; a row for a store you don\'t have is skipped', async () => {
  const starter = { items: [{ name: 'Milk', cohort: 'Dairy', store: 'aldi', price: 2.9, unit: 'gal' }, { name: 'Milk', cohort: 'Dairy', store: 'Sams Club', price: 2, unit: 'gal' }, { name: 'Milk', cohort: 'Dairy', store: 'Wegman', price: 3.6, unit: 'gal' }] };
  const { page, ctx } = await open({ products: [], stores: { stores: [...FOUR, ST('aldi', 'ALDI', '#0b6e8a')] } }, { starter });
  try {
    await page.goto(page.url().split('#')[0] + '#prices');
    await page.click('#starterReset'); await page.click('#starterReset');
    await page.waitForFunction(() => document.querySelector('#starterMsg').textContent.startsWith('Restored'));
    eq(Object.keys((await stored(page)).products[0].prices), ['aldi', 'wegmans']);
  } finally { await ctx.close(); }
});

// =====================================================================
// [fix] bugs found in the December review (one case each)
// =====================================================================
test('[fix] halal: meat words are Meats, an unknown name has no category, and a meat-sounding name warns', () => withPage({}, async page => {
  await form(page);
  const cat = async n => { await page.fill('#fname', ''); await page.type('#fname', n); return page.inputValue('#fcat'); };
  for (const n of ['Meatballs', 'Butter chicken', 'Pepperoni', 'Salami', 'Hot dogs', 'Beef bacon', 'Shawarma']) eq(await cat(n), 'Meats', n);
  eq(await cat('Hot dog buns'), 'Cereals');
  eq(await cat('Zzz thing'), '', 'no guess: no category');
  await st(page, 'walmart'); await page.fill('#pr-walmart', '3'); await page.click('#save');
  ok((await text(page, '#fmsg')).startsWith('Pick a category'), await text(page, '#fmsg'));
  // a meat word saved outside Meats warns; Set to Meats fixes it
  await page.fill('#fname', ''); await page.type('#fname', 'Chicken masala');
  eq(await page.inputValue('#fcat'), 'Spices');
  ok(await page.isVisible('#meatAsk'), 'warns: looks like meat');
  await page.click('#setMeats');
  eq(await page.inputValue('#fcat'), 'Meats');
  ok(await page.isHidden('#meatAsk'));
}));

test('[fix] halal: old products that sound like meat are listed; Move to Meats and Not meat clear them', () => withPage(
  { products: [P('mb', 'Meatballs', 'Dairy', 'lb', { walmart: [5, 1, 'lb'] }), P('cm', 'Chicken masala', 'Spices', 'lb', { walmart: [2, 1, 'lb'] }), ...FOODS] }, async page => {
    await prices(page);
    ok(await page.isVisible('#meatCheck'));
    eq(await page.$$eval('#meatCheck strong', s => s.map(x => x.textContent)), ['Meatballs', 'Chicken masala']);
    await page.click('[data-mk-meat="mb"]'); await page.click('[data-mk-not="cm"]');
    ok(await page.isHidden('#meatCheck'));
    const s = await stored(page);
    eq([s.products.find(p => p.id === 'mb').category, s.products.find(p => p.id === 'cm').notMeat], ['Meats', true]);
  }));

test('[fix] the store tick reads Zabiha Halal Meat', () => withPage({}, async page => {
  await prices(page); await page.click('#storesBox summary');
  ok((await text(page, '#stList')).includes('Zabiha Halal Meat'));
}));

test('[fix] names: plurals match, Enter on a partial name picks from the list instead of making a new product', () => withPage({ products: FOODS }, async page => {
  await addItem(page, 'egg');          // Eggs
  await addItem(page, 'BANANA', 2);    // Bananas
  eq((await stored(page)).list.items, [{ id: 'egg', qty: 1 }, { id: 'ban', qty: 2 }]);
  ok(page.url().endsWith('#plan') || !page.url().includes('#prices'), 'stayed on the plan');
  // "milk" is only part of "Whole milk": Add shows the matches; Enter adds the highlighted one
  await page.fill('#pick', 'milk'); await page.click('#addItem');
  ok(!page.url().endsWith('#prices'), 'no new-product form');
  ok((await text(page, '#pickHint')).startsWith('Pick a match'), await text(page, '#pickHint'));
  await page.press('#pick', 'Enter');
  eq(await page.inputValue('#pick'), 'Whole milk');
  await page.click('#addItem');
  eq((await stored(page)).list.items.map(i => i.id), ['egg', 'ban', 'milk']);
  // + Add still makes a new product
  await page.fill('#pick', 'milk'); await page.click('#pick');
  await page.click('#sugg li.new');
  eq(await page.inputValue('#fname'), 'milk');
  await page.waitForTimeout(300); // the form finishes opening
  // saving "Banana" is refused: it's the same product as Bananas
  await page.fill('#fname', 'Banana'); await page.selectOption('#fcat', 'Fruits'); await page.fill('#pr-walmart', '1'); await page.click('#save');
  ok((await text(page, '#fmsg')).includes('already in the list as Bananas'), await text(page, '#fmsg'));
}));

test('[fix] names: built-in other names and Also called find the same product; coriander powder is not cilantro', () => withPage(
  { products: [P('cil', 'Cilantro', 'Vegetables', 'each', { walmart: [0.5, 1, 'each'] }), P('cp', 'Coriander powder', 'Spices', 'lb', { walmart: [6, 1, 'lb'] }),
    P('bp', 'Bell pepper', 'Vegetables', 'lb', { walmart: [2, 1, 'lb'] }), P('lb', 'Laban', 'Dairy', 'gal', { walmart: [5, 1, 'gal'] })] }, async page => {
    await addItem(page, 'capsicum');
    await addItem(page, 'Dhania');
    eq((await stored(page)).list.items.map(i => i.id), ['bp', 'cil']);
    ok((await text(page, '#pickHint')).includes('Added Cilantro'), await text(page, '#pickHint'));
    const names = () => page.$$eval('#sugg li', l => l.map(x => x.textContent.split(/Vegetables|Spices|Dairy/)[0]));
    await page.fill('#pick', ''); await page.click('#pick'); await page.keyboard.type('cilantro pow');
    eq(await names(), ['+ Add "cilantro pow" to the price list'], 'cilantro never finds coriander powder');
    await page.fill('#pick', ''); await page.keyboard.type('fresh corian');
    // Also called: tick, type names, save; the box stays hidden until ticked
    await prices(page); await page.click('#ptable tr:has-text("Laban") button:has-text("Edit")');
    ok(await page.isHidden('#akaBox'), 'hidden until ticked');
    await page.check('#akaOn'); await page.fill('#faka', 'buttermilk drink, Lassi ');
    await page.click('#save');
    eq((await stored(page)).products.find(p => p.id === 'lb').aka, ['buttermilk drink', 'Lassi']);
    ok((await text(page, '#ptable')).includes('also called buttermilk drink, Lassi'));
    await page.goto(page.url().split('#')[0] + '#plan');
    await addItem(page, 'lassi', 2);
    eq((await stored(page)).list.items.map(i => i.id), ['bp', 'cil', 'lb']);
    // unticking removes the names
    await prices(page); await page.click('#ptable tr:has-text("Laban") button:has-text("Edit")');
    ok(await page.isChecked('#akaOn')); await page.uncheck('#akaOn'); await page.click('#save');
    eq((await stored(page)).products.find(p => p.id === 'lb').aka, undefined);
  }));

test('[fix] names: typing dhaniya or coriander on a phone suggests Cilantro, from the first letters to the whole word', () => withPage(
  { products: [P('cil', 'Cilantro', 'Vegetables', 'each', { walmart: [0.97, 1, 'each'] }), P('cp', 'Coriander powder', 'Spices', 'lb', { walmart: [6, 1, 'lb'] }),
    P('gf', 'Gram flour', 'Cereals', 'lb', { walmart: [2, 1, 'lb'] }), P('ok', 'Okra', 'Vegetables', 'lb', { walmart: [3, 1, 'lb'] })] }, async page => {
    const names = () => page.$$eval('#sugg li:not(.new) strong', l => l.map(x => x.textContent));
    const type = async w => { await page.fill('#pick', ''); await page.tap('#pick'); await page.keyboard.type(w); };
    for (const w of ['dha', 'dhani', 'Dhania', 'dhaniya', 'Dhaniya ', 'hara dhan']) { await type(w); eq(await names(), ['Cilantro'], w); }
    for (const w of ['cor', 'coriande']) { await type(w); eq(await names(), ['Coriander powder', 'Cilantro'], w); }
    await type('coriander'); eq(await names(), ['Cilantro', 'Coriander powder'], 'the product it means comes first');
    eq(await page.locator('#sugg li.new').count(), 0, 'already in the price list: no + Add');
    await type('bhin'); eq(await names(), ['Okra']);
    // no false matches: powder is not the leaves, and chickpeas are not chickpea flour
    await type('cilan'); eq(await names(), ['Cilantro']);
    await type('coriander pow'); eq(await names(), ['Coriander powder']);
    await type('chickpeas'); eq(await names(), []);
    // the product's own name still closes the list; tapping the suggestion puts it on the list
    await type('Cilantro'); ok(await page.isHidden('#sugg'), 'own name: no list');
    await type('dhaniya'); await page.tap('#sugg li[data-i="0"]');
    eq(await page.inputValue('#pick'), 'Cilantro'); ok(await page.isHidden('#sugg'), 'closed after the tap');
    await page.tap('#addItem');
    eq((await stored(page)).list.items.map(i => i.id), ['cil']);
  }, { viewport: { width: 393, height: 660 }, context: { isMobile: true, hasTouch: true } }));

test('[fix] a loose amount is priced at the loose price, not a bag rate', () => withPage(
  { products: [withMore(P('or', 'Oranges', 'Fruits', 'lb', { walmart: [1.99, 1, 'lb'], wegmans: [1.49, 1, 'lb'] }), { walmart: [[4.99, 4, 'lb']] })], list: { items: [{ id: 'or', qty: 1 }] } }, async page => {
    eq(await receipts(page), { total: '$1.49', stores: { Wegmans: ['1 lb @ $1.49 = $1.49'] } });
    // buying the bag still uses the bag
    await page.selectOption('#slist select', 'bag:4'); await page.waitForTimeout(100);
    eq(await receipts(page), { total: '$4.99', stores: { Walmart: ['1 bag of 4 lb @ $4.99 = $4.99'] } });
  }));

test('[variety] tap Apples, then choose the kind: one button per kind, and the plan compares every store that sells it', () => {
  const L = (price, label) => ({ price, size: 1, unit: 'lb', label, at: '2026-12-31', src: 'manual' });
  const ap = { ...P('a', 'Apples', 'Fruits', 'lb', {}), prices: { walmart: L(2.2, 'Honeycrisp'), wegmans: L(1.9, 'HONEYCRISP') }, more: { walmart: [L(1.3, 'Fuji')] } };
  return withPage({ products: [ap] }, async page => {
    await page.click('#pick'); await page.keyboard.type('appl');
    ok((await text(page, '#sg0')).includes('from $1.30/lb'));
    await page.click('#sugg li');
    eq(await page.$$eval('#pickHint [data-kind]', l => l.map(x => x.textContent)), ['Honeycrisp $1.90/lb', 'Fuji $1.30/lb']);
    await page.click('#addItem');
    eq(await receipts(page), { total: '$1.30', stores: { Walmart: ['1 lb @ $1.30 = $1.30'] } }, 'no kind chosen: the cheapest');
    await page.selectOption('#slist [data-k]', { label: 'Honeycrisp' }); await page.waitForTimeout(100);
    eq(await receipts(page), { total: '$1.90', stores: { Wegmans: ['1 lb @ $1.90 = $1.90'] } }, 'cheaper at the other store');
  });
});

test('[pack] a tub smaller than a gallon is added as one tub; milk still starts on the gallon', () => withPage(
  { products: [P('ic', 'Ice cream', 'Dairy', 'gal', { wegmans: [3.49, 1.5, 'qt'] }), P('mi', 'Milk', 'Dairy', 'gal', { wegmans: [3, 1, 'gal'], walmart: [1.8, 0.5, 'gal'] })] }, async page => {
    await page.click('#pick'); await page.keyboard.type('ice cr'); await page.click('#sugg li');
    eq(await page.inputValue('#punit'), 'bag:0.375'); await page.click('#addItem');
    await addItem(page, 'Milk', 1);
    eq((await stored(page)).list.items, [{ id: 'ic', qty: 1, u: 'bag:0.375' }, { id: 'mi', qty: 1 }]);
    eq((await receipts(page)).stores, { Wegmans: ['1 tub of 1.5 qt @ $3.49 = $3.49', '1 gal @ $3.00 = $3.00'] });
  }));

test('[variety] a chosen kind goes with the name; Unit offers only how that kind is sold: loose, or its own bags', () => {
  const L = (price, size, label) => ({ price, size, unit: 'lb', label, at: '2026-12-31', src: 'manual' });
  const ap = { ...P('a', 'Apples', 'Fruits', 'lb', {}), prices: { walmart: L(2.2, 1, 'Honeycrisp'), wegmans: L(6, 3, 'Honeycrisp') },
    more: { walmart: [L(4, 2, 'Honeycrisp'), L(5, 5, 'Gala')], wegmans: [L(3, 3, 'Fuji')] } };
  return withPage({ products: [ap] }, async page => {
    const units = sel => page.$$eval(sel + ' option', l => l.map(x => x.textContent));
    await page.click('#pick'); await page.keyboard.type('honeyc'); await page.click('#sugg li');
    eq(await page.inputValue('#pick'), 'Apples (Honeycrisp)');
    eq(await units('#punit'), ['lb (loose)', '2 lb bag, $4.00 (Walmart)', '3 lb bag, $6.00 (Wegmans)'], 'no kind, no oz, no Gala bag');
    eq(await text(page, '#pickHint'), 'Change variety', 'the other kinds stay out of the way');
    await page.selectOption('#punit', 'bag:3'); await page.click('#addItem');
    eq((await stored(page)).list.items, [{ id: 'a', qty: 1, u: 'bag:3', k: 'Honeycrisp' }]);
    eq(await receipts(page), { total: '$6.00', stores: { Wegmans: ['1 bag of 3 lb @ $6.00 = $6.00'] } }, 'not the cheaper Fuji bag');
    ok((await text(page, '#slist li > span')).startsWith('Apples')); eq(await page.$eval('#slist [data-k]', s => s.selectedOptions[0].textContent), 'Honeycrisp');
    // a kind sold only in bags starts on its bag; changing the kind on the line does too
    await page.selectOption('#slist [data-k]', { label: 'Gala' });
    eq((await stored(page)).list.items, [{ id: 'a', qty: 1, u: 'bag:5', k: 'Gala' }]);
    eq(await units('#slist [data-u]'), ['5 lb bag']);
    await page.selectOption('#slist [data-k]', '');
    eq((await stored(page)).list.items, [{ id: 'a', qty: 1, u: 'bag:5' }]);
    ok((await units('#slist [data-u]')).includes('oz'), 'any kind: every size again');
    // the kind button puts the kind in the name and takes it off again
    await page.fill('#pick', 'Apples'); await page.click('#pickHint [data-kind="Fuji"]');
    eq([await page.inputValue('#pick'), await units('#punit')], ['Apples (Fuji)', ['3 lb bag']]);
    await page.click('#pickHint [data-kind=""]'); eq(await page.inputValue('#pick'), 'Apples');
    eq(await page.locator('#pickHint [data-kind]').count(), 3, 'all kinds again');
  });
});

test('[fix] two varieties are two list lines; a variety at a store named with a space works', () => withPage(
  { products: [P('ap', 'Apples', 'Fruits', 'lb', { walmart: [1.5, 1, 'lb', 'manual'], 'price-rite': [1.2, 1, 'lb'] })],
    stores: { stores: [{ id: 'walmart', name: 'Walmart' }, { id: 'price-rite', name: 'Price Rite' }, { id: 'zubaidah', name: 'Zubaidah', tags: ['halal-meat'] }] } }, async page => {
    await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('gco-v1')); d.products[0].prices.walmart.label = 'Honeycrisp'; d.products[0].prices['price-rite'].label = 'Gala'; localStorage.setItem('gco-v1', JSON.stringify(d)); });
    await page.reload(); await page.waitForFunction(() => document.querySelector('#status').textContent.includes('on this device'));
    await addItem(page, 'Apples (Gala)', 2);
    await addItem(page, 'Apples (Honeycrisp)', 3);
    await addItem(page, 'Apples (Gala)', 1);
    eq((await stored(page)).list.items, [{ id: 'ap', qty: 3, k: 'Gala' }, { id: 'ap', qty: 3, k: 'Honeycrisp' }]);
    eq(await receipts(page), { total: '$8.10', stores: { Walmart: ['3 lb @ $1.50 = $4.50'], 'Price Rite': ['3 lb @ $1.20 = $3.60'] } });
    ok(!(await plan(page)).includes('missing some prices'), 'a variety is sold only at its own store: no store counts as missing it');
    // removing one variety keeps the other
    await page.click('#slist [data-rm="ap|Gala"]');
    eq((await stored(page)).list.items, [{ id: 'ap', qty: 3, k: 'Honeycrisp' }]);
  }));

test('[fix] in store: a typed price is dropped when the amount changes; a removed item comes back unticked', () => withPage(
  { products: FOODS, list: { items: [{ id: 'milk', qty: 1 }, { id: 'egg', qty: 1 }] } }, async page => {
    const shopAt = () => page.goto(page.url().split('#')[0] + '#shop');
    await shopAt(); await page.click('#shopOut [data-edit="milk"]'); await page.fill('#ped-in', '3'); await page.click('[data-psave="milk"]');
    eq((await stored(page)).shop.paid, { milk: 3 });
    await page.goto(page.url().split('#')[0] + '#plan');
    await page.fill('#slist input[data-q="milk"]', '4'); await page.dispatchEvent('#slist input[data-q="milk"]', 'change');
    eq((await stored(page)).shop.paid, {}, 'paid price dropped');
    eq((await stored(page)).shop.checked, { milk: true }, 'tick kept');
    await page.click('#slist [data-rm="milk"]');
    eq((await stored(page)).shop.checked, {}, 'tick dropped with the line');
    await addItem(page, 'Whole milk', 2);
    await shopAt();
    ok(!(await page.isChecked('#tk-milk')), 'comes back unticked');
    ok(!(await text(page, '#shopOut')).includes('saved'), await text(page, '#shopOut'));
  }));

test('[fix] Edit keeps the date of a price you did not change', () => withPage(
  { products: [P('milk', 'Whole milk', 'Dairy', 'gal', { walmart: [3.5, 1, 'gal'], wegmans: [3.9, 1, 'gal'] })] }, async page => {
    await prices(page); await page.click('#ptable button:has-text("Edit")');
    await page.fill('#fname', 'Whole milk (gallon)'); await page.click('#save');
    let p = (await stored(page)).products[0];
    eq([p.prices.walmart.at, p.prices.wegmans.at, p.updated], ['2026-12-01', '2026-12-01', '2026-12-01'], 'name only: dates kept');
    await page.click('#ptable button:has-text("Edit")');
    await st(page, 'wegmans'); await page.fill('#pr-wegmans', '3.79'); await page.click('#save');
    p = (await stored(page)).products[0];
    eq(p.prices.walmart.at, '2026-12-01', 'unchanged price keeps its date');
    ok(p.prices.wegmans.at !== '2026-12-01' && p.updated === p.prices.wegmans.at, 'changed price gets today');
  }));

test('[fix] price list search ignores extra spaces and finds other names', () => withPage(
  { products: [...FOODS, P('bp', 'Bell pepper', 'Vegetables', 'lb', { walmart: [2, 1, 'lb'] })] }, async page => {
    await prices(page);
    await page.fill('#q', '  whole   MILK ');
    eq(await page.$$eval('#ptable tbody tr strong', s => s.map(x => x.textContent)), ['Whole milk']);
    await page.fill('#q', 'capsicum');
    eq(await page.$$eval('#ptable tbody tr strong', s => s.map(x => x.textContent)), ['Bell pepper']);
  }));

test('[fix] Clear list needs a second tap', () => withPage({ products: FOODS, list: { items: [{ id: 'milk', qty: 1 }] } }, async page => {
  await page.click('#clearList');
  eq((await stored(page)).list.items.length, 1, 'one tap only asks');
  eq(await text(page, '#clearList'), 'Clear all 1?');
  await page.click('#clearList');
  eq((await stored(page)).list.items, []);
  eq(await text(page, '#clearList'), 'Clear list');
}));

test('[ui] in store: New price changes the regular price and logs it; Trip settings drop down from the plan bar', () => withPage({ products: [P('m1', 'Whole milk', 'Dairy', 'gal', { walmart: [3.48, 1, 'gal'], wegmans: [3.19, 1, 'gal'] })], list: { items: [{ id: 'm1', qty: 1 }] } }, async page => {
  await page.goto(page.url().split('#')[0] + '#shop');
  await page.click('button[data-reg="m1"]');
  ok(/New price[\s\S]*New shelf price at Wegmans/.test(await page.locator('.ped').innerText()), 'editor names the store');
  eq(await page.inputValue('#reg-in'), '3.19');
  await page.fill('#reg-in', '2.99');
  await page.press('#reg-in', 'Enter');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('gco-v1')).products[0].prices.wegmans.price === 2.99);
  const p = (await stored(page)).products[0];
  eq(p.hist.wegmans.map(o => o.price), [3.19, 2.99], 'logged in history');
  eq(p.prices.walmart.price, 3.48, 'other store untouched');
  eq((await stored(page)).shop?.paid?.m1, undefined, 'not a sale price');
  ok(/\$2\.99/.test(await page.locator('#shopOut').innerText()), 'checklist shows the new price');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(page.url().split('#')[0] + '#plan');
  await page.click('#pbTrip');
  ok(await page.locator('#tripDrop #tripSettings').isVisible(), 'settings drop down under the bar');
  // the button stays on the bar (not pushed under the settings), and the settings fit on the screen
  const r = await page.evaluate(() => ({ b: document.querySelector('#pbTrip').getBoundingClientRect().bottom, d: document.querySelector('#tripDrop').getBoundingClientRect(), vh: innerHeight }));
  ok(r.b <= r.d.top + 1, 'Trip settings button stays above the settings');
  ok(r.d.bottom <= r.vh, 'settings fit on the screen');
  await page.click('#pbTrip');
  ok(await page.locator('#tripDrop').isHidden(), 'closes again');
}));
// [history] [share] price history and friends' prices
const milk = () => P('m1','Whole milk','Dairy','gal',{walmart:[3.48,1,'gal'],wegmans:[3.79,1,'gal']});
async function editPrice(page, id, sid, price) {
  await page.click(`button[data-ed="${id}"]`);
  await page.evaluate(sid => { const b=[...document.querySelectorAll('#sforms [data-st], .stabs button, button')].find(x=>x.dataset && (x.dataset.st===sid||x.dataset.store===sid)); b && b.click(); }, sid);
  await page.evaluate(([sid,price]) => { const i=document.querySelector('#pr-'+sid); i.value=String(price); i.dispatchEvent(new Event('input',{bubbles:true})); }, [sid,price]);
  await page.click('#save');
}
test('[history] changed price is logged with a timestamp; unchanged store keeps its date', () => withPage({ products:[milk()] }, async page => {
  await page.goto(page.url().split('#')[0]+'#prices');
  await editPrice(page,'m1','walmart',3.29);
  const p=(await stored(page)).products[0];
  eq(p.prices.walmart.price,3.29); ok(/T/.test(p.prices.walmart.ts),'ts on changed');
  eq(p.prices.wegmans.at,'2026-12-01'); ok(!p.prices.wegmans.ts,'no ts on unchanged');
  eq(p.hist.walmart.map(o=>o.price),[3.48,3.29]); eq(p.hist.wegmans,undefined);
  await editPrice(page,'m1','walmart',3.29); // no change
  eq((await stored(page)).products[0].hist.walmart.length,2,'no-op save adds nothing');
  await page.click('button[data-hist="m1"]');
  const t=await page.locator('.histrow').innerText();
  ok(/\$3\.29/.test(t)&&/\$3\.48/.test(t)&&/↓/.test(t), t);
  ok(/lowest in 90 days/.test(await page.locator('#ptable').innerText()),'lowest flag');
}));
test('[share] link round trip: import review, alias, friend price used only where no own price', async () => {
  let link;
  await withPage({ products:[ {...milk()}, P('r1','Basmati rice','Cereals','lb',{zubaidah:[12,10,'lb']}) ], settings:{...NEUTRAL, shareName:'Ali', area:'14221'} }, async page => {
    await page.goto(page.url().split('#')[0]+'#prices');
    await page.evaluate(()=>document.querySelector('#shareBox').open=true); await page.click('#shLink');
    await page.waitForSelector('#shMsg input');
    link = await page.inputValue('#shMsg input'); ok(/#import=z\./.test(link), String(link));
  });
  // friend B: milk under another name, no Zubaidah price for rice, has own Walmart rice price
  await withPage({ products:[ P('x1','Milk whole','Dairy','gal',{walmart:[3.60,1,'gal']}), P('x2','Rice basmati','Cereals','lb',{walmart:[1.5,1,'lb']}) ], list:{items:[{id:'x2',qty:10}]} }, async page => {
    await page.goto(link.replace('http://grocial.test', page.url().split('/index.html')[0]));
    await page.waitForSelector('#shReview table');
    const rows = await page.$$eval('#shReview tbody tr', trs=>trs.map(t=>t.cells[0].innerText.split('\n')[0]+' -> '+t.querySelector('select').selectedOptions[0].textContent));
    eq(rows.sort(), ['Basmati rice -> Same as Rice basmati','Whole milk -> Same as Milk whole']);
    await page.click('#rvGo');
    await page.waitForFunction(()=>/Imported/.test(document.querySelector('#shMsg').textContent));
    const ps=(await stored(page)).products;
    const m=ps.find(p=>p.id==='x1'); eq(m.prices.walmart.price,3.6,'own price untouched'); eq(m.shared.wegmans[0].by,'Ali'); eq(m.shared.wegmans[0].area,'14221'); ok(m.aka.includes('Whole milk'),'alias');
    const r=ps.find(p=>p.id==='x2'); eq(r.shared.zubaidah[0].price,12);
    await page.goto(page.url().split('#')[0]+'#plan');
    const plan=await page.locator('#planOut').innerText();
    ok(/Walmart/.test(plan),'plan'); // 1.5/lb own at walmart beats 1.2/lb? no: 12/10=1.2 cheaper at zubaidah via Ali
    ok(/Rice basmati[\s\S]*Zubaidah|Zubaidah[\s\S]*Rice basmati/.test(plan), plan); // Ali's Zubaidah price is used
    await page.goto(page.url().split('#')[0]+'#prices');
    await page.evaluate(()=>document.querySelector('#shareBox').open=true);
    await page.uncheck('#shUse');
    await page.goto(page.url().split('#')[0]+'#plan');
    ok(!/Zubaidah/.test(await page.locator('#planOut .receipts').innerText()),'off = not used');
    await page.goto(page.url().split('#')[0]+'#prices');
    await page.evaluate(()=>document.querySelector('#shareBox').open=true);
    await page.click('button[data-unshare="Ali"]');
    await page.waitForFunction(()=>/Removed/.test(document.querySelector('#shMsg').textContent));
    ok(!(await stored(page)).products.some(p=>p.shared),'removed');
  });
});
test('[share] Send my prices posts the share to the inbox; community prices are used silently for exact name matches', async () => {
  const o = await open({ products: [P('m1', 'Whole milk', 'Dairy', 'gal', { walmart: [3.48, 1, 'gal'] }), P('e1', 'Eggs', 'Dairy', 'box12', { walmart: [2.97, 1, 'dozen'] })],
      list: { items: [{ id: 'm1', qty: 1 }] }, settings: { ...NEUTRAL, shareName: 'Sara' } },
    { hash: '#prices', inbox: 'https://inbox.example/submit', community: { grocial: 1, packs: [
      { grocial: 1, by: 'Ali', at: new Date().toISOString().slice(0, 10), stores: [{ id: 'w', n: 'Wegmans' }, { id: 'x', n: 'Walmart' }], items: [
        { n: 'Whole Milk', u: 'gal', c: 'Dairy', p: { w: [{ price: 2.99, size: 1, unit: 'gal' }], x: [{ price: 3.29, size: 1, unit: 'gal' }] } },
        { n: 'Eggs', u: 'box12', c: 'Dairy', p: { x: [{ price: 2.49, size: 1, unit: 'dozen', at: '2026-11-20' }] } },
        { n: 'Egg whites', u: 'gal', c: 'Dairy', p: { w: [{ price: 1, size: 1, unit: 'gal' }] } }] },
      { grocial: 1, by: 'Sara', at: '2026-12-10', stores: [{ id: 'w', n: 'Wegmans' }], items: [{ n: 'Eggs', u: 'box12', p: { w: [{ price: 0.5, size: 1, unit: 'dozen' }] } }] }] } });
  try {
    const { page } = o;
    let got;
    await o.ctx.route('https://inbox.example/submit', r => { got = JSON.parse(r.request().postData()); r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"ok":true}' }); });
    await page.evaluate(() => (document.querySelector('#shareBox').open = true));
    await page.click('#shSend');
    await page.waitForFunction(() => /Thank you! Let's build Grocial together and help others in the community save. 2 products sent/.test(document.querySelector('#shMsg').textContent));
    ok(await page.locator('#thanks').isVisible(), 'thank-you dialog');
    eq(await page.locator('#thanksMsg').innerText(), 'Your prices for 2 products are now helping your neighbours shop for less.');
    ok(/first contribution/.test(await page.locator('#thanksCount').innerText()), 'first contribution');
    await page.click('#thanksOk');
    ok(await page.locator('#thanks').isHidden(), 'dialog closes');
    eq([got.by, got.items.map(i => i.n).sort()], ['Sara', ['Eggs', 'Whole milk']]);
    ok(/Shared prices from 1 person/.test(await page.locator('#shComm').innerText()), 'info line');
    // Ali's Whole Milk (exact name) is used at Wegmans; "Egg whites" never lands on Eggs; Sara's own pack is ignored
    await page.waitForFunction(() => /Ali's price/.test(document.querySelector('#ptable').innerHTML));
    const rows = await page.$$eval('#ptable tbody tr', trs => trs.map(t => (t.innerText + ' ' + [...t.querySelectorAll('[title]')].map(e => e.title).join(' ')).replace(/\s+/g, ' ')));
    ok(rows.some(r => /Whole milk/.test(r) && /\$2\.99/.test(r) && /Ali's price/.test(r)), rows.join('\n'));
    ok(!rows.some(r => /^Eggs/.test(r) && /\$0\.5/.test(r)), 'own pack not used');
    // newest price wins: Ali's newer Walmart milk replaces your older one; your Walmart eggs are newer than Ali's
    ok(rows.some(r => /Whole milk/.test(r) && /\$3\.29/.test(r) && !/\$3\.48/.test(r)), 'newer shared price wins');
    ok(rows.some(r => /^Eggs/.test(r) && /\$2\.97/.test(r) && !/Ali's price/.test(r)), 'own newer price wins');
    const st = await stored(page);
    ok(!st.products.some(p => p.shared), 'nothing written to your data');
    await page.goto(page.url().split('#')[0] + '#plan');
    ok(/Wegmans[\s\S]*\$2\.99/.test(await page.locator('#planOut .receipts').innerText()), 'plan uses community price');
    eq(o.errors, [], 'page errors');
  } finally { await o.ctx.close(); }
});

test('[share] Save together without a name goes out as Anonymous; other people without a name stay separate', async () => {
  const at = new Date().toISOString().slice(0, 10), mine = 'aaaaaaaaaaaaaaaa';
  const anon = (id, price) => ({ grocial: 1, by: 'Anonymous', id, at, stores: [{ id: 'w', n: 'Wegmans' }], items: [{ n: 'Whole milk', u: 'gal', c: 'Dairy', p: { w: [{ price, size: 1, unit: 'gal', at }] } }] });
  const o = await open({ products: [P('m1', 'Whole milk', 'Dairy', 'gal', { walmart: [3.48, 1, 'gal'] })], settings: { ...NEUTRAL, anonId: mine } },
    { hash: '#prices', inbox: 'https://inbox.example/submit', community: { grocial: 1, packs: [anon(mine, 1.11), anon('bbbbbbbbbbbbbbbb', 2.99), anon('cccccccccccccccc', 2.79)] } });
  try {
    const { page } = o;
    const sent = [];
    await o.ctx.route('https://inbox.example/submit', r => { sent.push(JSON.parse(r.request().postData())); r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"ok":true}' }); });
    await page.waitForFunction(() => /Shared prices from 2 people/.test(document.querySelector('#shComm').textContent)); // not your own
    const table = await page.locator('#ptable').innerHTML();
    ok(/\$2\.79/.test(table) && !/\$1\.11/.test(table) && /Shared anonymously/.test(table), 'the cheapest of the other two, never your own');
    await page.evaluate(() => (document.querySelector('#shareBox').open = true));
    await page.click('#shSend');
    await page.locator('#thanks').waitFor();
    eq(await text(page, '#thanksT'), 'Thank you! 💚');
    ok((await text(page, '#shMsg')).endsWith('1 product sent to the shared price list as Anonymous.'));
    await page.click('#thanksOk');
    // with a name, the id stays out
    await page.fill('#shName', 'Sara'); await page.dispatchEvent('#shName', 'change');
    await page.click('#shSend');
    await page.locator('#thanks').waitFor();
    eq(await text(page, '#thanksT'), 'Thank you, Sara! 💚');
    eq(sent.map(p => [p.by, p.id]), [['Anonymous', mine], ['Sara', undefined]]);
    await page.click('#thanksOk');
    // a link or file for friends still asks for a name
    await page.fill('#shName', ''); await page.dispatchEvent('#shName', 'change');
    await page.click('#shLink');
    ok((await text(page, '#shMsg')).startsWith('Add your name first'));
    eq(o.errors, [], 'page errors');
  } finally { await o.ctx.close(); }
});

test('[share] near names: spelling, word order and other names match; extra words ask once', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const o = await open({ products: [
      P('c1', 'Green chilli', 'Vegetables', 'lb', { walmart: [2.5, 1, 'lb'] }),
      P('o1', 'Bhindi', 'Vegetables', 'lb', { walmart: [3, 1, 'lb'] }),
      P('v1', 'Vanilla essence', 'Condiments', 'lb', { walmart: [4, 1, 'lb'] }),
      P('r1', 'Basmati rice', 'Cereals', 'lb', { walmart: [2, 1, 'lb'] }),
      P('b1', 'Brown bread', 'Cereals', 'each', { walmart: [3, 1, 'each'] })] },
    { hash: '#prices', community: { grocial: 1, packs: [{ grocial: 1, by: 'Sam', at: today, stores: [{ id: 'z', n: 'Zubaidah' }], items: [
      { n: 'green chili', u: 'lb', p: { z: [{ price: 1.99, size: 1, unit: 'lb', at: today }] } },
      { n: 'Okra', u: 'lb', p: { z: [{ price: 1.49, size: 1, unit: 'lb', at: today }] } },
      { n: 'essesnce vanilla', u: 'lb', p: { z: [{ price: 1.99, size: 1, unit: 'lb', at: today }] } },
      { n: 'rice', u: 'lb', p: { z: [{ price: 1.2, size: 1, unit: 'lb', at: today }] } },
      { n: 'bread', u: 'each', p: { z: [{ price: 2, size: 1, unit: 'each', at: today }] } }] }] } });
  try {
    const { page } = o;
    await page.waitForSelector('#commAsk:not(.hide)');
    const rows = await page.$$eval('#ptable tbody tr', trs => trs.map(t => (t.innerText + ' ' + [...t.querySelectorAll('[title]')].map(e => e.title).join(' ')).replace(/\s+/g, ' ')));
    for (const [n, pr] of [['Green chilli', '$1.99'], ['Bhindi', '$1.49'], ['Vanilla essence', '$1.99']])
      ok(rows.some(r => r.startsWith(n) && r.includes(pr) && /Sam's price/.test(r)), n + ' uses the shared price\n' + rows.join('\n'));
    // rice and bread wait for an answer; nothing is added yet
    eq((await stored(page)).products.length, 5, 'nothing added while asking');
    ok(/Sam shared rice\. Is it the same as your Basmati rice\?[\s\S]*2 to check/.test(await page.locator('#commAsk').innerText()), await page.locator('#commAsk').innerText());
    await page.click('#commAsk button[data-same]');
    await page.waitForFunction(() => /bread/.test(document.querySelector('#commAsk').innerText));
    eq((await stored(page)).products.find(p => p.id === 'r1').aka, ['rice'], 'Same adds the shared name under Also called');
    await page.click('#commAsk button[data-diff]');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('gco-v1')).products.some(p => p.name === 'Bread'));
    ok(await page.locator('#commAsk').isHidden(), 'no more questions');
    const st = await stored(page);
    eq(st.products.length, 6, 'Different adds bread on its own');
    await page.reload();
    await page.waitForFunction(() => /Basmati rice/.test(document.querySelector('#ptable').innerText));
    ok(await page.locator('#commAsk').isHidden(), 'not asked again');
    eq(o.errors, [], 'page errors');
  } finally { await o.ctx.close(); }
});
test('[share] shared products you do not have are added to your price list once; a deleted one can be added back', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const o = await open({ products: [P('m1', 'Whole milk', 'Dairy', 'gal', { walmart: [3.48, 1, 'gal'] })] },
    { hash: '#prices', community: { grocial: 1, packs: [{ grocial: 1, by: 'Sam', at: today, stores: [{ id: 'w', n: 'Walmart' }, { id: 'a', n: 'Aldi' }, { id: 'z', n: 'Zubaidah' }], items: [
      { n: 'Whole milk', u: 'gal', c: 'Dairy', p: { w: [{ price: 2.99, size: 1, unit: 'gal', at: today }] } },
      { n: 'Okra', u: 'lb', c: 'Vegetables', p: { w: [{ price: 2.5, size: 1, unit: 'lb', at: today }], a: [{ price: 1.99, size: 1, unit: 'lb', at: today }] } },
      { n: 'Chicken thigh', u: 'lb', c: 'Meats', p: { w: [{ price: 1.5, size: 1, unit: 'lb', at: today }], z: [{ price: 2.99, size: 1, unit: 'lb', at: today }] } }] }] } });
  try {
    const { page } = o;
    await page.waitForFunction(() => (JSON.parse(localStorage.getItem('gco-v1')).products || []).length === 3);
    let st = await stored(page);
    eq(st.products.map(p => p.name).sort(), ['Chicken thigh', 'Okra', 'Whole milk']);
    eq(st.products.find(p => p.name === 'Okra').prices, {}, 'no prices of your own');
    eq(st.settings.commAdded.sort(), ['chicken thigh', 'okra']);
    const table = await page.locator('#ptable').innerText();
    ok(/Okra[\s\S]*from the community/.test(table) && /Sam's price/.test(await page.locator('#ptable').innerHTML()), table);
    ok(await page.locator('#commBox').isHidden(), 'nothing left to add');
    // delete Okra: it isn't added back on reload, and shows under From the community
    await page.click('#ptable button[data-del="' + st.products.find(p => p.name === 'Okra').id + '"]');
    await page.click('#ptable button[data-del="' + st.products.find(p => p.name === 'Okra').id + '"]').catch(() => {});
    await page.waitForFunction(() => !JSON.parse(localStorage.getItem('gco-v1')).products.some(p => p.name === 'Okra'));
    await page.reload();
    await page.waitForSelector('#commBox:not(.hide)');
    const rows = await page.$$eval('#ctable tbody tr', trs => trs.map(t => t.innerText.replace(/\s+/g, ' ')));
    ok(rows.length === 1 && /^Okra/.test(rows[0]) && /Aldi \$1\.99/.test(rows[0]), rows.join('\n'));
    eq((await stored(page)).products.some(p => p.name === 'Okra'), false, 'not re-added on reload');
    await page.click('#ctable button[data-cadd="okra"]');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('gco-v1')).products.some(p => p.name === 'Okra'));
    eq(o.errors, [], 'page errors');
  } finally { await o.ctx.close(); }
});

test('[share] the COMMUNITY switch off: no shared prices, no Save together, nothing added, earlier community products kept', async () => {
  const today = new Date().toISOString().slice(0, 10);
  let fetched = false;
  const o = await open({ products: [P('m1', 'Whole milk', 'Dairy', 'gal', { walmart: [3.48, 1, 'gal'] }), { ...P('k1', 'Okra', 'Vegetables', 'lb', {}), fromCommunity: true }],
      list: { items: [{ id: 'm1', qty: 1 }] }, settings: { ...NEUTRAL, shareName: 'Sara' } },
    { hash: '#prices', inbox: 'https://inbox.example/submit', communityOff: true, community: { grocial: 1, packs: [{ grocial: 1, by: 'Sam', at: today, stores: [{ id: 'w', n: 'Walmart' }], items: [
      { n: 'Whole milk', u: 'gal', c: 'Dairy', p: { w: [{ price: 2.99, size: 1, unit: 'gal', at: today }] } },
      { n: 'Chicken thigh', u: 'lb', c: 'Meats', p: { w: [{ price: 1.5, size: 1, unit: 'lb', at: today }] } }] }] } });
  try {
    const { page } = o;
    page.on('request', r => { if (/community-prices/.test(r.url())) fetched = true; });
    await page.reload();
    await page.waitForTimeout(500);
    eq(fetched, false, 'shared list not fetched');
    await page.evaluate(() => (document.querySelector('#shareBox').open = true));
    ok(await page.locator('#shSend').isHidden(), 'Save together hidden');
    ok(await page.locator('#shLink').isVisible(), 'friend sharing still there');
    ok(await page.locator('#commBox').isHidden() && await page.locator('#commAsk').isHidden() && await page.locator('#shComm').isHidden(), 'community UI hidden');
    const table = await page.locator('#ptable').innerText();
    ok(!/from the community|\$2\.99/.test(table) && !/Sam's price/.test(await page.locator('#ptable').innerHTML()), table);
    const st = await stored(page);
    eq(st.products.map(p => p.name).sort(), ['Okra', 'Whole milk'], 'nothing added, nothing removed');
    eq(o.errors, [], 'page errors');
  } finally { await o.ctx.close(); }
});

// =====================================================================
// [review] ease-of-use review (Dec 2026): whole bags, plain prices, Start over, local ZIP prices, store pills
// =====================================================================
test('[review] a store that only sells a bigger bag is charged for the whole bag; the receipt says how many to buy', () => withPage(
  { products: [P('on', 'Onions', 'Vegetables', 'lb', { walmart: [1.11, 1, 'lb'], zubaidah: [2.99, 10, 'lb'] })], list: { items: [{ id: 'on', qty: 3 }] } }, async page => {
    // per lb Zubaidah is $0.30, but 3 lb means one 10 lb bag ($2.99); loose at Walmart is $3.33
    eq((await receipts(page)).stores, { Zubaidah: ['3 lb (sold in 10 lb bags: buy 1 bag) = $2.99'] });
    await page.fill('#slist input[type=number]', '12');
    await page.locator('#slist input[type=number]').press('Tab');
    // 12 lb: two Zubaidah bags ($5.98) beat 12 lb loose at Walmart ($13.32)
    eq((await receipts(page)).stores, { Zubaidah: ['12 lb (sold in 10 lb bags: buy 2 bags) = $5.98'] });
  }));

test('[review] rates show whole cents; tiny rates keep their digits', () => withPage(
  { products: [P('s', 'Salt', 'Spices', 'lb', { walmart: [3.001, 1, 'lb'] }), P('t', 'Toothpicks', 'Condiments', 'each', { walmart: [0.5, 100, 'each'] })], list: { items: [{ id: 's', qty: 1 }, { id: 't', qty: 10 }] } }, async page => {
    eq((await receipts(page)).stores, { Walmart: ['1 lb @ $3.00 = $3.00', '10 pieces @ $0.005 = $0.05'] });
  }));

test('[review] Reset to starter prices is hidden with no starter prices; Start over needs a second tap and erases this device', async () => {
  const { page, ctx, errors } = await open({ products: [P('m', 'Milk', 'Dairy', 'gal', { walmart: [3, 1, 'gal'] })], list: { items: [{ id: 'm', qty: 1 }] } }, { hash: '#prices', starter: { items: [] } });
  try {
    await page.waitForTimeout(300);
    eq([await page.isVisible('#starterReset'), await page.isVisible('#startOver'), await page.isVisible('#localNote')], [false, true, true]);
    await page.click('#startOver');
    ok((await text(page, '#starterMsg')).includes('deletes all your products'), 'first tap only warns');
    eq((await stored(page)).products.length, 1);
    await Promise.all([page.waitForEvent('load'), page.click('#startOver')]);
    await page.waitForFunction(() => document.querySelector('#status').textContent.includes('on this device'));
    eq([(await stored(page)).products || [], ((await stored(page)).list || { items: [] }).items], [[], []]);
    eq(errors, [], 'page errors');
  } finally { await ctx.close(); }
});

test('[review] with a ZIP set, shared prices from another ZIP region are left out', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const community = { grocial: 1, packs: [{ grocial: 1, by: 'Sam', area: '14226', at: today, stores: [{ id: 'w', n: 'Wegmans' }], items: [
    { n: 'Whole milk', u: 'gal', p: { w: [{ price: 2.79, size: 1, unit: 'gal', at: today }] } }] }] };
  const run1 = async (area, want) => {
    const { page, ctx, errors } = await open({ products: [P('m', 'Whole milk', 'Dairy', 'gal', { walmart: [3.5, 1, 'gal'] })], list: { items: [{ id: 'm', qty: 1 }] },
      settings: { ...NEUTRAL, ...(area ? { area } : {}) } }, { community });
    try {
      await page.waitForTimeout(500);
      eq(Object.keys((await receipts(page)).stores), want, 'ZIP ' + (area || 'none'));
      eq(errors, [], 'page errors');
    } finally { await ctx.close(); }
  };
  await run1('', ['Wegmans']); // no ZIP: shared prices are used, as before
  await run1('14221', ['Wegmans']); // same 142 region (Buffalo)
  await run1('90210', ['Walmart']); // California: the Buffalo price is not used
});

test('[review] the add-product form picks one store at a time from small store pills', () => withPage({ products: [] }, async page => {
  await prices(page);
  await page.click('#addBox summary');
  await page.fill('#fname', 'Basmati rice');
  eq(await page.$$eval('#spick .spb', bs => bs.map(b => b.textContent.trim())), ['Walmart', 'Wegmans', 'Zubaidah', 'Al-Aqsa']);
  eq(await page.getAttribute('#spick [data-pick=walmart]', 'aria-selected'), 'true');
  await page.fill('#pr-walmart', '12.99'); await page.fill('#sz-walmart', '10');
  eq(await text(page, '#spr-walmart'), '✓', 'a priced store gets a check');
  await page.click('#spick [data-pick=zubaidah]');
  eq([await page.isVisible('#sb-zubaidah'), await page.isVisible('#sb-walmart'), await text(page, '#sb-zubaidah .sbn')], [true, false, 'Zubaidah']);
  await page.fill('#pr-zubaidah', '11.49'); await page.fill('#sz-zubaidah', '10');
  await page.click('#save');
  eq(Object.keys((await stored(page)).products[0].prices).sort(), ['walmart', 'zubaidah']);
}));

test('[review] phone Price list: one line per product that opens to every store', () => withPage(
  { products: [P('m', 'Milk', 'Dairy', 'gal', { walmart: [3.34, 1, 'gal'], wegmans: [3.09, 1, 'gal'] })] }, async page => {
    await page.setViewportSize({ width: 390, height: 844 });
    await prices(page);
    eq(await text(page, '#ptable .rowtog'), 'Milk\n$3.09 per gal at Wegmans', 'summary line');
    ok(!(await page.isVisible('#ptable td.acts')), 'buttons hidden until opened');
    await page.click('#ptable .rowtog');
    ok(await page.isVisible('#ptable td.acts'), 'opens to the buttons');
  }));

// =====================================================================
// [tour] first-time walkthrough and Settings > Help
// =====================================================================
const PHONE = { viewport: { width: 390, height: 844 } };
const tourOpen = page => page.evaluate(() => document.querySelector('#tour').open);
async function practiceAdded(page) {
  await page.waitForSelector('#tour[open]');
  await page.click('#tourBody [data-t=next]');
  await page.click('#tourBody [data-t=next]');
  for (const k of [0, 1, 2]) await page.click(`#tourBody [data-t=add][data-k="${k}"]`);
}
const slide = (page, v) => page.evaluate(v => { const e = document.querySelector('#tSave'); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, v);
const tbar = page => page.textContent('#tourBody .tbar').then(t => t.replace(/\s+/g, ' ').trim());

test('[tour] shows on a first visit only; Skip is remembered after a reload', async () => {
  const { page, ctx, errors } = await open({}, { fresh: true, tour: true, ...PHONE });
  try {
    await page.waitForSelector('#tour[open]', { timeout: 5000 });
    await page.waitForFunction(() => document.querySelector('#tourBody .tstep')?.textContent === 'Step 1 of 7', null, { timeout: 3000 });
    await page.click('#tourBody [data-t=skip]');
    ok(!(await tourOpen(page)), 'closes on Skip');
    eq(await page.evaluate(() => localStorage.getItem('grocial-tour')), 'seen');
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#status').textContent.includes('on this device'));
    await page.waitForTimeout(300);
    ok(!(await tourOpen(page)), 'not shown again');
    eq(errors, [], 'page errors');
  } finally { await ctx.close(); }
});

test('[tour] someone who already has saved data never sees it, and neither does a shared link', async () => {
  for (const [data, opts] of [[{ products: [] }, { tour: true }], [{}, { fresh: true, tour: true, hash: '#import=abc' }]]) {
    const { page, ctx } = await open(data, opts);
    try { await page.waitForTimeout(400); ok(!(await tourOpen(page)), JSON.stringify(opts)); } finally { await ctx.close(); }
  }
});

test('[tour] the savings slider switches the practice plan at $4.80, and nothing of it is saved', async () => {
  const { page, ctx, errors } = await open({}, { fresh: true, tour: true, ...PHONE });
  try {
    await practiceAdded(page);
    eq(await tbar(page), 'Best plan $29.72 · 1 store, Walmart');
    await page.click('#tourBody [data-s=slide]');
    const C = [['5', '$29.72 · 1 store, Walmart'], ['4.5', '$27.34 · 2 stores, Walmart + Wegmans'], ['0', '$27.34 · 2 stores, Walmart + Wegmans'], ['10', '$29.72 · 1 store, Walmart']];
    const got = [];
    for (const [v] of C) { await slide(page, v); got.push((await tbar(page)).replace('Best plan ', '')); }
    eq(got, C.map(c => c[1]));
    await slide(page, '4.5');
    eq(await text(page, '#tSaveHint'), 'The second stop saves $4.80, which clears your bar, so the plan buys the sale oil at Wegmans and the rest at Walmart.');
    await page.click('#tourBody [data-s=peek]');
    ok((await text(page, '#tourBody .tpeek')).includes('$25'), 'shows the real $25 basket, not the practice $10');
    const peek = await text(page, '#tourBody .tpeek');
    ok(peek.includes('Your halal meat store is a free stop') && !peek.includes('Zubaidah'), 'the free stop is any halal store, not one by name');
    await page.click('#tourBody [data-s=done]');
    await page.click('#tourBody [data-t=finish]');
    ok(!(await tourOpen(page)), 'closed');
    const d = await stored(page);
    eq([d.list.items, d.products.length, d.settings.minSave, d.settings.minBasket], [[], 0, undefined, undefined], 'practice list, prices and settings not saved');
    eq(await page.evaluate(() => location.hash), '#plan');
    eq(errors, [], 'page errors');
  } finally { await ctx.close(); }
});

test('[tour] a store and a ZIP added on the stores card are saved for real', async () => {
  const { page, ctx, errors } = await open({}, { fresh: true, tour: true, ...PHONE });
  try {
    await page.waitForSelector('#tour[open]');
    await page.click('#tourBody [data-t=next]');
    await page.click('#tAddBtn');
    await page.fill('#tStNew', 'Walmart');
    await page.keyboard.press('Enter');
    ok((await text(page, '#tStMsg')).includes('already have a store called Walmart'), 'duplicate refused');
    await page.fill('#tStNew', 'Aldi');
    await page.keyboard.press('Enter');
    eq(await page.$$eval('#tPills .tpill:not(.tadd)', ps => ps.map(p => p.firstChild.nextSibling.textContent.trim())), ['Walmart', 'Wegmans', 'Zubaidah', 'Al-Aqsa', 'Aldi']);
    await page.fill('#tZip', '1422'); await page.dispatchEvent('#tZip', 'change');
    await page.fill('#tZip', '14226'); await page.dispatchEvent('#tZip', 'change');
    await page.click('#tourBody [data-t=skip]');
    const d = await stored(page);
    eq([d.settings.area, d.stores.stores.map(s => s.name).at(-1)], ['14226', 'Aldi']);
    ok((await text(page, '#chips')).includes('Aldi'), 'Aldi in the header chips');
    eq(errors, [], 'page errors');
  } finally { await ctx.close(); }
});

// taps a how-to in Settings > Help, opening its group first
async function openHowto(page, name) {
  const b = page.locator(`#helpList button:text-is("${name}")`);
  if (!(await b.isVisible())) await page.locator('.hgrp', { has: page.locator(`button:text-is("${name}")`) }).locator('summary').click();
  await b.click();
}

test('[settings] the how-tos are folded on the Settings tab and open from the ? at the top', () => withPage({ products: [] }, async page => {
  await page.click('#t-settings');
  ok(await page.isHidden('#helpList'), 'folded');
  eq((await text(page, '#howtos > summary')).replace(/\s+/g, ' '), 'How-tos Tutorial (11)');
  await page.click('#howtos > summary');
  const shown = () => page.locator('#helpList button:visible').allInnerTexts();
  const groups = () => page.locator('#helpList .hgrp > summary').allInnerTexts().then(a => a.map(t => t.replace(/\s+/g, ' ').trim()));
  eq(await shown(), ['Replay the welcome tour'], 'the tour is a plain button; the rest is in groups');
  eq(await groups(), ['Plan my shopping (3)', 'At the store and after (4)', 'Prices (3)']);
  await page.click('.hgrp summary:has-text("Plan my shopping")');
  eq(await shown(), ['Replay the welcome tour', 'Buy by the bag', 'Use trip settings', 'Save and reuse a list']);
  await page.click('.hgrp summary:has-text("At the store")');
  eq(await shown(), ['Replay the welcome tour', 'Shop in the store', 'Scan a receipt', 'Scan a shelf label', 'Track your budget'], 'one group open at a time');
  await page.click('.hgrp summary:has-text("At the store")');
  eq(await shown(), ['Replay the welcome tour'], 'a second tap folds it');
  await page.click('.hgrp summary:has-text("Prices")');
  eq(await shown(), ['Replay the welcome tour', 'Add a product and its prices', 'Look up a price online', 'Share prices with friends']);
  await page.click('#howtos > summary');
  await page.click('#helpLink');
  await page.waitForSelector('#helpList button', { state: 'visible', timeout: 2000 });
  await page.click('#howtos > summary');
  await page.click('#helpLink'); // the address is already #help
  ok(await page.isVisible('#helpList'), 'the ? opens them again');
  eq(await shown(), ['Replay the welcome tour'], 'with every group folded');
}, { viewport: { width: 375, height: 800 } }));

test('[tour] going to another tab folds the how-tos and ends a running one', () => withPage({ products: [] }, async page => {
  await page.click('#helpLink');
  await openHowto(page, 'Track your budget');
  await page.waitForTimeout(100);
  eq([page.url().split('#')[1], await page.isVisible('#coach')], ['budget', true], 'the how-to takes you to its tab and stays');
  await page.click('#t-prices');
  await page.waitForFunction(() => document.querySelector('#coach').classList.contains('hide') && !document.querySelector('.hintring'), null, { timeout: 2000 });
  await page.click('#t-settings');
  ok(await page.isHidden('#helpList'), 'folded on return');
}));

test('[tour] Settings > Help replays the tour and points at the real screen', () => withPage({ products: [] }, async page => {
  await page.click('#helpLink');
  eq(await page.evaluate(() => location.hash), '#help');
  await page.waitForSelector('#helpList button', { state: 'visible', timeout: 2000 });
  await openHowto(page, 'Use trip settings');
  ok(await page.isVisible('#coach'), 'hint shows');
  eq(await page.evaluate(() => [location.hash, document.querySelector('.hintring')?.id]), ['#plan', 'tripSettings']);
  await page.click('#coach button.pri');
  eq(await page.evaluate(() => document.querySelector('.hintring')?.id), 's-minSave');
  await page.click('#coach .linkb');
  ok(!(await page.isVisible('#coach')) && !(await page.$('.hintring')), 'Close ends the hint');
  await page.goto(page.url().split('#')[0] + '#help');
  await page.click('#helpList [data-h="0"]');
  await page.waitForSelector('#tour[open]');
  await page.waitForFunction(() => document.querySelector('#tourBody .tstep')?.textContent === 'Step 1 of 7', null, { timeout: 3000 });
}));

// runs a how-to by name; returns the element each step rings (its id, or its first class) and the step's text
async function howto(page, name) {
  await page.click('#helpLink');
  await openHowto(page, name);
  const steps = [];
  while (await page.isVisible('#coach')) {
    steps.push(await page.evaluate(() => {
      const e = document.querySelector('.hintring');
      return [e.id || e.classList[0], e.getBoundingClientRect().height > 0, document.querySelector('#coach p:nth-child(2)').textContent];
    }));
    await page.click('#coach button.pri');
  }
  ok(steps.every(s => s[1]), name + ': every step points at something on screen');
  return steps;
}
const HOWTO_LIST = { products: MIX, list: { items: [{ id: 'milk', qty: 1 }] } };
for (const [size, viewport] of [['phone', { width: 390, height: 844 }], ['wide', { width: 1280, height: 900 }]]) {
  test('[tour] how-tos match the app: in store, sharing, budget and saved lists (' + size + ')', () => withPage(HOWTO_LIST, async page => {
    const ids = async n => (await howto(page, n)).map(s => s[0]);
    const shop = await howto(page, 'Shop in the store');
    eq(shop.map(s => s[0]), ['shopOut', 'tp', 'upd', 'finish']);
    ok(/this trip only/.test(shop[1][2]) && /New price/.test(shop[2][2]), 'the two ways to change a price');
    eq(await ids('Share prices with friends'), ['shName', 'shSend', 'shLink', 'shPick']);
    eq(await ids('Track your budget'), ['bSum', 'bLimit', 'bLimit'], 'no trips yet');
    eq(await ids('Save and reuse a list'), ['slName', 'savedEmpty'], 'no saved lists yet');
    eq(await ids('Scan a receipt'), ['pri', 'pri', 'pri']);
    eq(await ids('Scan a shelf label'), ['ghost', 'ghost', 'pri']);
  }, { viewport, inbox: 'https://inbox.test/' }));

  test('[tour] how-tos for Look it up and Also sold as follow what is typed (' + size + ')', () => withPage({ products: [OR()] }, async page => {
    const ids = async n => (await howto(page, n)).map(s => s[0]);
    eq(await ids('Look up a price online'), ['fname', 'fname', 'storesBox'], 'nothing typed');
    await page.fill('#fname', 'Whole milk');
    eq(await ids('Look up a price online'), ['fname', 'look', 'storesBox']);
    eq(await ids('Buy by the bag'), ['pick', 'punit'], 'nothing typed');
    await page.fill('#pick', 'Oranges');
    eq(await ids('Buy by the bag'), ['pick', 'packs']);
  }, { viewport }));
}

// sets the stored visit count, last seen `mins` ago, and opens the app again
async function visits(page, n, mins) {
  const app = page.url().split('#')[0];
  await page.goto(new URL('data/tour-practice.json', app).href); // leaving the app stores the time, so set it from elsewhere
  await page.evaluate(([n, at]) => localStorage.setItem('grocial-visits', JSON.stringify({ n, at })), [n, Date.now() - mins * 60000]);
  await page.goto(app);
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('on this device'));
}
// Feedback form: opened from the bottom of every tab, sent to the Apps Script in tools/feedback
const FB = 'https://script.example/exec';
test('[feedback] the link on every tab opens the form; a note with a screenshot is sent, and a failed send keeps it', async () => {
  const o = await open({ products: FOODS, settings: { ...NEUTRAL, shareName: 'Sara', area: '14226' } }, { feedback: FB, viewport: { width: 375, height: 800 } });
  try {
    const { page } = o;
    const got = [];
    let answer = { ok: false, error: 'not-saved' };
    await o.ctx.route(FB, r => { got.push({ method: r.request().method(), type: r.request().headers()['content-type'], ...JSON.parse(r.request().postData()) }); r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(answer) }); });
    const said = s => page.waitForFunction(s => document.querySelector('#fbMsg').textContent.includes(s), s);
    await visits(page, 5, 0); // a visit that shows the link
    for (const v of ['shop', 'prices', 'budget', 'settings', 'plan']) {
      await page.click('#t-' + v);
      ok(await page.isVisible('#fbLink'), 'link on ' + v);
    }
    await page.click('#fbLink');
    eq(await page.inputValue('#fbName'), '', 'the sharing name is not filled in for you');
    await page.fill('#fbText', '  a ');
    await page.click('#fbSend');
    await said('Write a few words');
    eq(got.length, 0, 'an empty note is not sent');
    // a 3000x1500 picture is shrunk; a file that isn't an image is refused; the 4th picture is refused
    const png = Buffer.from(await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 3000; c.height = 1500; c.getContext('2d').fillRect(0, 0, 9, 9); return c.toDataURL('image/png').split(',')[1]; }), 'base64');
    const pic = n => ({ name: n + '.png', mimeType: 'image/png', buffer: png });
    await page.setInputFiles('#fbFiles', { name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('not an image') });
    await said("couldn't be opened");
    await page.setInputFiles('#fbFiles', [pic(1), pic(2), pic(3), pic(4)]);
    await said('up to 3');
    eq(await page.locator('#fbThumbs img').count(), 3);
    ok(await page.isDisabled('#fbPick'), 'no more than 3');
    await page.click('#fbThumbs [data-shot="0"]');
    await page.click('#fbThumbs [data-shot="0"]');
    await page.click('#fbKind label:nth-of-type(2)');
    await page.fill('#fbText', 'The total looks wrong');
    await page.fill('#fbName', 'Amina');
    eq(await page.evaluate(() => { const d = document.querySelector('#feedback'); return d.scrollWidth <= d.clientWidth && d.getBoundingClientRect().right <= innerWidth; }), true, 'fits a phone');
    await page.click('#fbSend');
    await said('still here');
    await page.click('#fbClose');
    await page.click('#fbLink');
    eq([await page.inputValue('#fbText'), await page.locator('#fbThumbs img').count()], ['The total looks wrong', 1], 'kept after a failure and after closing');
    answer = { ok: true };
    await page.click('#fbSend');
    await page.waitForSelector('#fbDone', { state: 'visible' });
    eq(await text(page, '#fbThanks'), 'Thank you, Amina!');
    const { images, ...rest } = got[1];
    eq(rest, { method: 'POST', type: 'text/plain;charset=UTF-8', kind: 'problem', text: 'The total looks wrong', name: 'Amina' }, 'only these are sent, with no preflight');
    eq(await page.evaluate(async b => { const i = new Image(); i.src = 'data:image/jpeg;base64,' + b; await i.decode(); return [b.slice(0, 4), i.naturalWidth, i.naturalHeight]; }, images[0]), ['/9j/', 1600, 800], 'a smaller JPEG');
    await page.click('#fbOk');
    ok(await page.isHidden('#feedback'), 'closed');
    await page.click('#fbLink');
    eq([await page.inputValue('#fbText'), await page.locator('#fbThumbs img').count(), await page.isVisible('#fbForm')], ['', 0, true], 'empty for the next note');
    eq(o.errors, [], 'page errors');
  } finally { await o.ctx.close(); }
});
test('[feedback] the link shows on every 5th visit only; Tell Grocial in Settings is always there', () => withPage({ products: [] }, async page => {
  const count = () => page.evaluate(() => JSON.parse(localStorage.getItem('grocial-visits')).n);
  eq([await count(), await page.isVisible('#fbLink')], [1, false], 'first visit');
  const got = [];
  for (let n = 1; n < 11; n++) { await visits(page, n, 31); got.push([await count(), await page.isVisible('#fbLink')]); }
  eq(got.filter(g => g[1]).map(g => g[0]), [5, 10], 'shown on');
  eq(got.map(g => g[0]), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 'each return is one visit');
  await visits(page, 4, 29);
  eq([await count(), await page.isVisible('#fbLink')], [4, false], 'back within 30 minutes: the same visit');
  // leaving after a 40-minute visit isn't a new one
  await page.evaluate(() => {
    localStorage.setItem('grocial-visits', JSON.stringify({ n: 4, at: Date.now() - 2400000 }));
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
  });
  eq([await count(), await page.isVisible('#fbLink')], [4, false], 'leaving');
  // left open on a phone, then brought back an hour later without a reload
  await page.evaluate(() => { localStorage.setItem('grocial-visits', JSON.stringify({ n: 4, at: Date.now() - 3600000 })); document.dispatchEvent(new Event('visibilitychange')); });
  eq([await count(), await page.isVisible('#fbLink')], [5, true], 'coming back is a new visit');
  // opened in a background tab: counted when the tab is first shown, not before
  await page.addInitScript(() => { window.__hid = true; Object.defineProperty(document, 'hidden', { get: () => window.__hid, configurable: true }); });
  await visits(page, 4, 60);
  eq([await count(), await page.isVisible('#fbLink')], [4, false], 'not seen yet');
  await page.evaluate(() => { window.__hid = false; document.dispatchEvent(new Event('visibilitychange')); });
  eq([await count(), await page.isVisible('#fbLink')], [5, true], 'counted once shown');
  await page.evaluate(() => localStorage.setItem('grocial-visits', 'oops'));
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('on this device'));
  ok(await page.isHidden('#fbFoot'), 'a broken count hides the link and nothing else');
  await page.click('#t-settings');
  eq(await text(page, '#fbHelpBtn'), '💡 Tell Grocial');
  await page.click('#fbHelpBtn');
  ok(await page.isVisible('#fbText'), 'Settings opens the form');
}, { feedback: FB, viewport: { width: 375, height: 800 } }));
test('[feedback] no address, no link', async () => {
  for (const feedback of ['', 'javascript:alert(1)'])
    await withPage({ products: [] }, async page => {
      await visits(page, 5, 0);
      ok(await page.isHidden('#fbFoot') && await page.locator('#fbHelp').evaluate(e => e.classList.contains('hide')), 'hidden for "' + feedback + '"');
    }, { feedback });
});

test('[settings] store limit: "Visit at most", 1 to 6, default 4; with only 2 stores a limit of 6 uses both', () => withPage(
  { settings: {}, products: [P('m', 'Milk', 'Dairy', 'gal', { walmart: [4, 1, 'gal'], wegmans: [3, 1, 'gal'] })],
    stores: { stores: FOUR.slice(0, 2) }, list: { items: [{ id: 'm', qty: 1 }] } }, async page => {
    await page.click('#tripSettings summary'); await page.click('#tripMore summary');
    eq([await text(page, '#lbl-maxStores'), await page.$eval('#s-maxStores', e => [e.min, e.max, e.value]), await page.inputValue('#n-maxStores')],
      ['Visit at most 4 stores per trip, not counting the halal meat stop', ['1', '6', '4'], '4']);
    await page.fill('#s-maxStores', '6');
    eq(await text(page, '#lbl-maxStores'), 'Visit at most 6 stores per trip, not counting the halal meat stop');
    eq(await page.$('#maxNote'), null, 'no extra note under the slider');
    ok((await text(page, '#tripSumText')).includes('up to 2 stores (all you compare; your limit is 6)'), await text(page, '#tripSumText'));
    eq((await receipts(page)).total, '$3.00', 'the plan still works');
    await page.uncheck('#u-maxStores');
    eq(await text(page, '#lbl-maxStores'), 'No store limit: visit as many stores as it takes (tick to set a limit)', 'no "at most off stores"');
  }));

// ---------- the check after the store list, how-tos, price list and receipt scan were merged ----------
test('[settings] "(changed)" follows the settings with an empty list too; a limit above your stores does not add the halal store twice', () => withPage(
  { settings: {}, products: MIX }, async page => {
    const sum = () => text(page, '#tripSettings > summary');
    await page.click('#tripSettings summary'); await page.click('#tripMore summary');
    await page.fill('#n-maxStores', '6');
    eq(await sum(), 'Trip settings (changed)');
    const t = await text(page, '#tripSumText');
    ok(t.includes('up to 4 stores (all you compare; your limit is 6).'), t);
    await page.click('#s-reset');
    eq(await sum(), 'Trip settings');
  }));

test('[ui] price list search by plural or other name finds every match, not just 6', () => withPage(
  { products: [...'ABCDEFGH'].map(x => P('a' + x, x + ' apple', 'Fruits', 'lb', { walmart: [1, 1, 'lb'] })) }, async page => {
    await page.click('#t-prices'); await page.fill('#q', 'apples');
    eq(await page.locator('#ptable tbody tr').count(), 8);
  }));

test('[ui] a price saved in the evening gets that day\'s date, and a receipt from the same day is not older', async () => {
  const o = await open({ products: [P('m', 'Whole milk', 'Dairy', 'gal', { walmart: [2, 1, 'gal'] })] }, { context: { timezoneId: 'America/New_York' } });
  const { page } = o;
  try {
    await page.clock.setFixedTime(new Date('2026-12-23T01:30:00Z')); // 8:30 pm on the 22nd
    await page.reload();
    await page.click('#t-prices'); await page.click('#ptable [data-ed=m]'); await page.fill('#pr-walmart', '3'); await page.click('#save');
    const p = (await stored(page)).products[0];
    eq([p.prices.walmart.at, p.updated], ['2026-12-22', '2026-12-22']);
    await page.click('#t-budget'); await page.click('#v-budget [data-scan]'); await page.click('[data-sc=type]');
    await page.selectOption('#scStore', 'walmart'); await page.fill('[data-f=name]', 'Whole milk 1 gal'); await page.fill('[data-f=paid]', '3.40');
    eq(await page.inputValue('#scDate'), '2026-12-22');
    ok((await text(page, '.scmore')).includes('Was $3.00, now $3.40'), await text(page, '.scmore'));
    eq(o.errors, []);
  } finally { await o.ctx.close(); }
});

test('[bar] phone: nothing in the plan bar overlaps at any text size, with and without a manual pick', async () => {
  for (const width of [320, 360, 390]) for (const [fs, bs] of [['1', '1'], ['1.3', '1.4']]) for (const s of [undefined, 'wegmans'])
    await withPage({ products: [P('m', 'Chicken noodles', 'Cereals', 'lb', { walmart: [110, 1, 'lb'], wegmans: [120, 1, 'lb'] }), P('w', 'Eggs', 'Dairy', 'each', { walmart: [120, 1, 'each'], wegmans: [100, 1, 'each'] })],
      list: { items: [{ id: 'm', qty: 1, ...(s ? { s } : {}) }, { id: 'w', qty: 1 }] } }, async page => {
      await page.evaluate(d => localStorage.setItem('grocial-display', JSON.stringify(d)), { fs, bs });
      await page.reload(); await page.waitForSelector('#pbTrip');
      const hits = await page.evaluate(() => {
        const note = document.createRange(); note.selectNodeContents(document.querySelector('#pbOpen .pbn'));
        const b = [note, ...['#pbTrip', '#pbCount', '#pbReset', '.pbgo'].map(q => document.querySelector(q))].map(e => e.getBoundingClientRect()).filter(r => r.width);
        const out = [];
        b.forEach((x, i) => b.slice(i + 1).forEach((y, j) => { if (x.left < y.right - 1 && y.left < x.right - 1 && x.top < y.bottom - 1 && y.top < x.bottom - 1) out.push([i, i + 1 + j]); }));
        if (document.querySelector('#slist li > span').getBoundingClientRect().width < 70) out.push('name squeezed');
        return out;
      });
      eq(hits, [], width + 'px, text ' + fs + (s ? ', manual pick' : ''));
      if (s) { await page.click('#pbCount', { force: true }); ok(await page.isVisible('#planSheet'), 'a tap on "1 manual" still opens the plan'); }
    }, { viewport: { width, height: 800 } });
});

// ---------- home screen tip ----------
const phone = (userAgent, width = 390) => ({ viewport: { width, height: 800 }, context: { isMobile: true, hasTouch: true, userAgent } });
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
// what Chrome sends when the app can be installed; the shopper answers with `outcome`
const offerInstall = (page, outcome) => page.evaluate(outcome => {
  const e = new Event('beforeinstallprompt', { cancelable: true });
  e.prompt = async () => { window.prompted = (window.prompted || 0) + 1; }; e.userChoice = Promise.resolve({ outcome });
  dispatchEvent(e); return e.defaultPrevented;
}, outcome);

test('[install] iPhone: Install is left of the ?, shows three steps, and closing hides it for good but not in Settings', () => withPage({ products: MIX }, async page => {
  const [b, q] = [await page.locator('#instBtn').boundingBox(), await page.locator('#helpLink').boundingBox()];
  ok(b.x + b.width < q.x && q.x - b.x - b.width < 20, 'just left of the ?');
  eq(await text(page, '#instBtn'), 'Install');
  await page.tap('#instBtn');
  eq(await page.locator('#install li').count(), 3);
  const t = await text(page, '#instBody');
  ok(/Share[\s\S]*Add to Home Screen/.test(t), t);
  ok(/starts empty/.test(t), "says the app starts empty");
  ok(!await page.locator('#instGo').count(), 'no Install button on iPhone');
  await page.tap('#instClose');
  await page.waitForSelector('#instBtn', { state: 'hidden' });
  await page.reload();
  ok(await page.isHidden('#instBtn'), 'still hidden after a reload');
  await page.tap('#t-settings'); await page.tap('#instHelpBtn');
  ok(await page.isVisible('#install'), 'Settings opens it again');
}, phone(IPHONE)));

test('[install] Android: steps until the browser offers its prompt, then an Install button that uses it', () => withPage({ products: MIX }, async page => {
  await page.tap('#instBtn');
  eq(await page.locator('#install li').count(), 3);
  ok(await offerInstall(page, 'dismissed'), "the browser's own banner is held back");
  await page.tap('#instGo'); // said no: the steps come back
  await page.waitForSelector('#install li');
  await offerInstall(page, 'accepted');
  await page.tap('#instGo');
  await page.waitForSelector('#install', { state: 'hidden' });
  eq(await page.evaluate(() => window.prompted), 2);
  await page.waitForSelector('#instBtn', { state: 'hidden' });
}, phone(ANDROID)));

// a home screen app on an iPhone: its own, empty storage
const HOMEAPP = { ...phone(IPHONE), fresh: true, tour: true };
const asApp = page => page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
// the clipboard, readable and settable from a test; null = the phone refuses to read it
const clip = (page, v) => page.addInitScript(v => {
  window.clip = v;
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async t => { window.clip = t; }, readText: async () => { if (window.clip == null) throw new Error('no'); return window.clip; } } });
}, v);
const MOVED = { products: MIX, list: { items: [{ id: 'milk', qty: 2 }] }, settings: { area: '14226', minSave: 3 }, stores: { stores: [...FOUR, { id: 'aldi', name: 'Aldi', color: '#112233' }] } };
async function copied() {
  let code, want;
  await withPage(MOVED, async page => {
    await clip(page, ''); await page.evaluate(() => localStorage.setItem('grocial-display', '{"fs":"1.15"}')); await page.reload();
    await page.tap('#instBtn'); await page.tap('#instCopy:enabled');
    await page.waitForFunction(() => window.clip); ok((await text(page, '#instCopy')).includes('Copied'));
    code = await page.evaluate(() => window.clip); want = await stored(page);
  }, phone(IPHONE));
  return { code, want };
}

test('[install] iPhone: Copy my data in the browser, Paste my data on the app\'s first start brings everything over', async () => {
  const { code, want } = await copied();
  await withPage({}, async page => {
    await asApp(page); await clip(page, code); await page.reload();
    await page.waitForSelector('#bring', { state: 'visible' });
    await page.tap('#bringGo');
    await page.waitForFunction(() => /Whole milk/.test(document.querySelector('#slist')?.textContent));
    const got = await stored(page);
    for (const k of ['products', 'list', 'settings']) eq(got[k], want[k], k);
    eq(got.stores.stores.map(s => s.name).slice(-1), ['Aldi']);
    eq(await page.evaluate(() => document.documentElement.style.getPropertyValue('--fs')), '1.15');
    await page.waitForTimeout(3500); // the start-up check for Claude is over
    ok(await page.isHidden('#bring') && await page.isHidden('#tour'), 'neither the question nor the tour comes back');
  }, HOMEAPP);
});

test('[install] iPhone app: wrong or unreadable clipboard changes nothing, pasting by hand works, and No goes to the tour', async () => {
  const { code } = await copied();
  await withPage({}, async page => {
    await asApp(page); await clip(page, 'eggs and milk'); await page.reload();
    await page.waitForSelector('#bring', { state: 'visible' });
    for (const bad of ['eggs and milk', 'grocial-data:z.AAAA', 'grocial-data:j.e30']) {
      await page.evaluate(() => { document.querySelector('#bringMsg').textContent = ''; });
      await page.evaluate(b => { window.clip = b; }, bad); await page.tap('#bringGo');
      await page.waitForFunction(() => /isn't Grocial data/.test(document.querySelector('#bringMsg').textContent));
    }
    eq((await stored(page)).products, [], 'nothing saved');
    await page.evaluate(() => { window.clip = null; }); await page.tap('#bringGo');
    await page.waitForSelector('#bringText', { state: 'visible' });
    await page.fill('#bringText', code.slice(0, 40) + '\n' + code.slice(40));
    await page.waitForFunction(() => /Whole milk/.test(document.querySelector('#slist')?.textContent));
  }, HOMEAPP);
  await withPage({}, async page => {
    await asApp(page); await page.reload();
    await page.waitForSelector('#bring', { state: 'visible' }); await page.tap('#bringNo');
    await page.waitForSelector('#tour', { state: 'visible' });
  }, HOMEAPP);
});

test('[install] iPhone app that already has data: Settings asks before replacing it; other places have no Paste button', async () => {
  const { code } = await copied();
  const mine = { products: [P('x', 'Old bread', 'Cereals', 'each', { walmart: [2, 1, 'each'] })] };
  await withPage(mine, async page => {
    await asApp(page); await clip(page, code); await page.reload();
    await page.tap('#t-settings'); await page.tap('#bringHelpBtn'); await page.tap('#bringGo');
    ok((await text(page, '#bringMsg')).includes('replaces everything'));
    eq((await stored(page)).products.map(p => p.name), ['Old bread']);
    await page.tap('#bringGo');
    await page.waitForFunction(() => /Whole milk/.test(document.querySelector('#slist')?.textContent));
  }, phone(IPHONE));
  for (const ua of [IPHONE, ANDROID]) await withPage(mine, async page => {
    ok(await page.locator('#bringHelp').evaluate(e => e.classList.contains('hide')));
    if (ua === ANDROID) { await page.tap('#instBtn'); ok(!await page.locator('#instCopy').count(), 'Android keeps its data, no copy needed'); }
  }, phone(ua));
});

test("[install] installing from the browser's own menu hides the button", () => withPage({ products: MIX }, async page => {
  ok(await page.isVisible('#instBtn'));
  await page.evaluate(() => dispatchEvent(new Event('appinstalled')));
  ok(await page.isHidden('#instBtn'));
}, phone(ANDROID)));

test('[install] nothing shows on a computer, in the installed app, or when Chrome says it is installed', async () => {
  const gone = page => page.evaluate(() => ['#instBtn', '#instHelp'].map(q => document.querySelector(q).classList.contains('hide')));
  await withPage({ products: MIX }, async page => {
    eq(await gone(page), [true, true], 'computer');
    ok(!await offerInstall(page, 'accepted'), 'a computer keeps its own install button');
  });
  await withPage({ products: MIX }, async page => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    await page.reload(); eq(await gone(page), [true, true], 'installed app');
  }, phone(IPHONE));
  await withPage({ products: MIX }, async page => {
    await page.addInitScript(() => { navigator.getInstalledRelatedApps = async () => [{ platform: 'webapp' }]; });
    await page.reload(); await page.waitForSelector('#instBtn', { state: 'hidden' });
    eq(await gone(page), [true, false], 'installed, opened in the browser');
  }, phone(ANDROID));
});

test('[install] the button never covers the name, the tagline or the ? at any phone width and text size', async () => {
  for (const width of [320, 360, 390]) for (const [fs, bs] of [['1', '1'], ['1.15', '1.2'], ['1.3', '1.4']])
    await withPage({ products: MIX }, async page => {
      await page.evaluate(d => localStorage.setItem('grocial-display', JSON.stringify(d)), { fs, bs });
      await page.reload();
      eq(await page.evaluate(() => {
        const box = q => { const r = document.createRange(); r.selectNodeContents(document.querySelector(q)); return r.getBoundingClientRect(); };
        const b = document.querySelector('#instBtn').getBoundingClientRect();
        return [box('.brand h1'), box('.tagline'), document.querySelector('#helpLink').getBoundingClientRect()]
          .map(r => r.left < b.right && b.left < r.right && r.top < b.bottom && b.top < r.bottom);
      }), [false, false, false], width + 'px, text ' + fs);
    }, phone(ANDROID, width));
});

test('[install] the manifest has what browsers need to install the app, and its icons are the size they say', () => {
  const root = path.resolve(__dirname, '..'), m = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
  eq([m.name, m.start_url, m.display, !!m.prefer_related_applications], ['Grocial', './', 'standalone', false]);
  for (const i of m.icons) {
    const png = fs.readFileSync(path.join(root, i.src));
    eq(png.readUInt32BE(16) + 'x' + png.readUInt32BE(20), i.sizes, i.src);
  }
  ok(['192x192', '512x512'].every(s => m.icons.some(i => i.sizes === s && !i.purpose)), 'a plain icon in both sizes');
});

test('[ui] phone: the tabs stay at the bottom of the screen, cover nothing, and open each tab at its top', async () => {
  const items = Array.from({ length: 14 }, (_, i) => P('p' + i, 'Item' + i, 'Dairy', 'each', { walmart: [i + 1, 1, 'each'], wegmans: [i + 2, 1, 'each'] }));
  for (const [width, height] of [[320, 568], [390, 844]]) for (const [fs, bs] of [['1', '1'], ['1.3', '1.4']]) {
    await withPage({ products: items, list: { items: items.map(p => ({ id: p.id, qty: 1 })) } }, async page => {
      const at = width + 'px, text ' + fs + ': ';
      await page.evaluate(d => localStorage.setItem('grocial-display', JSON.stringify(d)), { fs, bs });
      await page.reload(); await page.waitForSelector('#pbTrip');
      for (const v of ['shop', 'prices', 'budget', 'settings', 'plan']) {
        await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
        await page.tap('#t-' + v); await page.waitForSelector('#v-' + v + ':not(.hide)');
        eq(await page.evaluate(() => scrollY), 0, at + v + ' opens at its top');
        await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
        const r = await page.evaluate(v => {
          const n = document.querySelector('nav').getBoundingClientRect(), tabs = [...document.querySelectorAll('nav a')];
          return { bottom: Math.round(innerHeight - n.bottom), clear: document.querySelector('#v-' + v).getBoundingClientRect().bottom <= n.top + 1,
            hit: tabs.every(a => { const b = a.getBoundingClientRect(); return a.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)); }),
            fits: tabs.every(a => a.scrollWidth <= a.clientWidth + 1 && a.scrollHeight <= a.clientHeight + 1 && a.offsetHeight >= 44), edged: tabs.every(a => parseFloat(getComputedStyle(a).borderBottomWidth) >= 1) };
        }, v);
        eq(r, { bottom: 0, clear: true, hit: true, fits: true, edged: true }, at + v);
      }
      // Trip settings under the plan bar end above the tabs; the plan sheet covers them
      await page.tap('#pbTrip');
      ok(await page.evaluate(() => document.querySelector('#tripDrop').getBoundingClientRect().bottom <= document.querySelector('nav').getBoundingClientRect().top), at + 'Trip settings above the tabs');
      await page.tap('#pbTrip'); await page.tap('#pbOpen');
      ok(await page.evaluate(() => !document.elementFromPoint(innerWidth / 2, innerHeight - 20).closest('nav')), at + 'the plan sheet covers the tabs');
    }, { viewport: { width, height }, context: { isMobile: true, hasTouch: true } });
  }
  // wider screens keep the tabs in the header
  for (const width of [768, 1280]) await withPage({ products: items }, async page => {
    eq(await page.evaluate(() => [getComputedStyle(document.querySelector('nav')).position, getComputedStyle(document.body).paddingBottom]), ['static', '0px'], width + 'px');
  }, { viewport: { width, height: 900 } });
});

test('[ui] a new version loads by itself on opening or coming back, once, and never over something typed or open', async () => {
  const real = require('fs').readFileSync(require('path').join(__dirname, '..', 'index.html'), 'utf8');
  const ver = v => real.replace(/(css\/app\.css\?v=)\w+/, '$1' + v);
  const o = await open({ products: BASE });
  const { page, ctx } = o;
  try {
    let site = 'aaa', phone = 'aaa', loads = 0, checks = 0; // what the site has, and the copy the phone would open
    await ctx.route(/grocial\.test\/index\.html/, r => {
      const nav = r.request().isNavigationRequest();
      nav ? loads++ : checks++;
      r.fulfill({ status: 200, contentType: 'text/html', body: ver(nav ? phone : site) });
    });
    const shown = () => page.$eval('link[href^="css/app.css"]', l => l.getAttribute('href').split('=')[1]);
    const settle = async n => { for (let i = 0; i < 50 && checks < n; i++) await page.waitForTimeout(50); await page.waitForTimeout(300); await page.waitForSelector('#status:not(:empty)'); eq(checks, n, 'checks'); };
    const back = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.reload(); await settle(1);
    eq([await shown(), loads], ['aaa', 1], 'same version: no reload');
    // coming back to the app on the Price list tab: the new version, still on that tab
    await page.click('#t-prices'); site = phone = 'bbb'; await back(); await settle(3);
    eq([await shown(), loads, page.url().split('#')[1]], ['bbb', 2, 'prices'], 'new version');
    // an old copy keeps coming back: one try, no loop
    site = 'ccc'; await back(); await settle(5); await back(); await settle(6);
    eq([await shown(), loads], ['bbb', 3], 'tried once');
    // something typed, or a window open: left alone
    site = phone = 'ddd'; await page.fill('#q', 'milk'); await back(); await settle(7);
    eq([loads, await page.inputValue('#q')], [3, 'milk'], 'typed');
    phone = 'bbb'; site = 'bbb'; await page.reload(); await settle(8);
    await page.click('#t-budget'); await page.click('#v-budget [data-scan]'); site = phone = 'eee'; await back(); await settle(9);
    eq([loads, await page.isVisible('#scan')], [4, true], 'receipt form open');
    eq(o.errors, []);
  } finally { await ctx.close(); }
});

// ---------- lite mode ----------
// onions are $3 cheaper at Wegmans in a $20 basket: worth it in lite ($2.50), not in the full app ($5 plus a trip)
const LITE_LIST = {
  products: [P('a', 'Rice', 'Cereals', 'lb', { walmart: [30, 1, 'lb'], wegmans: [40, 1, 'lb'] }), P('b', 'Onions', 'Vegetables', 'lb', { walmart: [23, 1, 'lb'], wegmans: [20, 1, 'lb'] })],
  list: { items: [{ id: 'a', qty: 1 }, { id: 'b', qty: 1 }] }, settings: {},
};
const modeOf = page => page.evaluate(() => [document.documentElement.dataset.mode, localStorage.getItem('grocial-mode')]);
test('[lite] a new browser starts in lite and stays there; saved data keeps the full app', async () => {
  const a = await open({}, { fresh: true, anyMode: true });
  eq(await modeOf(a.page), ['lite', 'lite']);
  await a.page.reload();
  eq(await modeOf(a.page), ['lite', 'lite'], 'still lite once the app has saved something');
  eq(a.errors, []);
  await a.ctx.close();
  const b = await open(LITE_LIST, { anyMode: true });
  eq(await modeOf(b.page), ['full', 'full']);
  await b.ctx.close();
});
test('[lite] $2.50 savings rule and automatic rules; the full app keeps its own', async () => {
  const { page, ctx, errors } = await open(LITE_LIST, { lite: true });
  ok((await text(page, '#planOut .total')).includes('$50.00'), 'two stores in lite');
  await page.click('#tripSettings > summary');
  eq(await page.inputValue('#n-minSave'), '2.5');
  ok(/2 items worth about \$50: up to 2 stores, and at least \$10/.test(await text(page, '#tripSumText')), await text(page, '#tripSumText'));
  ok(!(await page.isVisible('#tripMore')), 'other rules hidden');
  await page.fill('#n-minSave', '4');
  ok((await text(page, '#planOut .total')).includes('$53.00'), 'raising it drops the extra store');
  eq((await stored(page)).settings, { minSave: 4 }, 'only the rule that was changed is saved');
  await page.fill('#n-minSave', '2.5');
  await page.goto(page.url().split('#')[0] + '#settings');
  await page.click('#setMode label:has(input[value=full])');
  await page.goto(page.url().split('#')[0] + '#plan');
  ok((await text(page, '#planOut .total')).includes('$53.00'), 'full: $25 minimum basket and $5 trip still apply');
  ok(await page.isVisible('#tripMore'), 'other rules back');
  eq(errors, []);
  await ctx.close();
});
test('[lite] the hidden rules grow with the list', async () => {
  const items = n => ({ products: Array.from({ length: n }, (_, i) => P('p' + i, 'Item ' + i, 'Miscellaneous', 'each', { walmart: [10, 1, 'each'] })), list: { items: Array.from({ length: n }, (_, i) => ({ id: 'p' + i, qty: 1 })) }, settings: {} });
  for (const [n, want] of [[1, 'up to 2 stores, and at least $5 '], [7, 'up to 3 stores, and at least $15 '], [16, 'up to 4 stores, and at least $25 ']]) {
    const { page, ctx } = await open(items(n), { lite: true });
    ok((await page.textContent('#tripSumText')).includes(want), n + ': ' + (await page.textContent('#tripSumText')));
    await ctx.close();
  }
});
test('[lite] each tab hides its advanced options, and saved lists unfold', async () => {
  const d = { ...LITE_LIST };
  const { page, ctx, errors } = await open(d, { lite: true });
  const go = h => page.evaluate(x => (location.hash = x), h);
  const seen = async qs => { const out = []; for (const q of qs) if (await page.locator(q).first().isVisible()) out.push(q); return out; };
  eq(await seen(['#slName', '#tripMore']), []);
  await page.click('#slFold');
  eq(await seen(['#slName']), ['#slName']);
  await go('#shop');
  eq(await seen(['#shopOut .upd', '#shopHint', '#finish .scanb', '#shopHintLite', '#shopOut .tp', '#shopBar .scanb']), ['#shopHintLite', '#shopOut .tp', '#shopBar .scanb']);
  await go('#prices');
  eq(await seen(['#shareBox', '#area', '#startOver', '#q', '#storesBox']), ['#q', '#storesBox']);
  await go('#budget');
  eq(await seen(['#v-budget .scanb', '#bLimit']), ['#v-budget .scanb', '#bLimit'], 'Budget is the same in both');
  await go('#settings');
  eq(await seen(['#setBs', '#setReset', '#setFs', '#setMode']), ['#setFs', '#setMode']);
  await page.click('#howtos > summary');
  ok(!(await page.textContent('#helpList')).includes('Share prices with friends'), 'no how-to for a hidden part');
  eq(errors, []);
  await ctx.close();
});
test('[lite] the full app is suggested on the 10th use, again 10 uses after Not now, and never after Don\'t ask again', async () => {
  const { page, ctx, errors } = await open(LITE_LIST, { lite: true });
  const use = async (d, away = 3600e3) => {
    await page.evaluate(() => (document.body.dataset.x = 1));
    await page.addInitScript(([d, away]) => { if (!sessionStorage.getItem(JSON.stringify(d))) { sessionStorage.setItem(JSON.stringify(d), 1); localStorage.setItem('grocial-lite', JSON.stringify({ ...d, at: Date.now() - away })); } }, [d, away]);
    await page.reload();
    return page.isVisible('#nudge');
  };
  const lite = () => page.evaluate(() => { const { at, ...d } = JSON.parse(localStorage.getItem('grocial-lite')); return d; });
  eq(await lite(), { uses: 1 });
  eq(await use({ uses: 8 }), false, '9th');
  eq(await use({ uses: 9 }, 60e3), false, 'a minute later is the same use');
  eq(await use({ uses: 9 , z: 1}), true, '10th');
  await page.click('#nudge [data-n=later]');
  eq([await page.isVisible('#nudge'), (await lite()).next], [false, 20]);
  eq(await use({ uses: 18, next: 20 }), false);
  eq(await use({ uses: 19, next: 20 }), true, '20th');
  await page.click('#nudge [data-n=off]');
  eq(await use({ uses: 40, next: 20, off: true }), false);
  eq(await use({ uses: 30, next: 20 }), true);
  await page.click('#nudge [data-n=full]');
  eq(await modeOf(page), ['full', 'full']);
  ok((await text(page, '#nudge')).includes("You're in the full app"));
  eq(errors, []);
  await ctx.close();
});
test('[lite] one tap on a suggestion adds it, and an item opens for its unit, stores and Remove', async () => {
  const { page, ctx, errors } = await open({ ...LITE_LIST, list: { items: [{ id: 'a', qty: 1 }] } }, { lite: true, ...PHONE });
  const items = async () => (await stored(page)).list.items;
  eq([await page.isVisible('#pqty'), await page.isVisible('#punit')], [false, false]);
  for (const typed of ['oni', 'Onions']) { // part of the name, then all of it
    await page.fill('#pick', typed);
    await page.click('#sugg li');
  }
  eq(await items(), [{ id: 'a', qty: 1 }, { id: 'b', qty: 2 }], 'the second tap adds one more');
  eq([await page.inputValue('#pick'), await page.evaluate(() => document.activeElement.id)], ['', 'pick'], 'ready for the next item');
  eq(await page.$$eval('#slist [data-ls]', a => a.map(x => x.textContent)), ['Walmart $30.00 for 1 lb', 'Wegmans $40.00 for 2 lb']);
  eq(await page.locator('#slist .pb:visible, #slist select:visible, #slist .x:visible, #lpLegend:visible').count(), 0, 'closed');
  await page.fill('#slist [data-q^=b]', '1');
  await page.locator('#slist [data-q^=b]').blur();
  await page.click('#slist [data-lopen^=b]');
  eq([await page.locator('#slist .pb:visible').count(), await page.locator('#slist select:visible').count(), await page.isVisible('#lpLegend')], [2, 1, true], 'one item open');
  await page.click('#slist li.open [data-ps=walmart]');
  ok((await page.textContent('#slist li.open [data-ls]')).startsWith('Walmart $23.00'), 'picked store shows on the line');
  await page.selectOption('#slist li.open select', { index: 1 });
  eq(await page.locator('#slist li.open').count(), 1, 'still open after a unit change');
  await page.click('#slist li.open .x');
  eq((await items()).length, 1);
  await page.evaluate(() => (location.hash = '#prices'));
  eq(await page.isVisible('#cats'), false);
  await page.selectOption('#catSel', 'Vegetables');
  eq(await page.locator('#ptable tbody tr').count(), 1);
  eq(errors, []);
  await ctx.close();
});
test('[lite] the tour leaves out the trip settings lite hides', async () => {
  const { page, ctx, errors } = await open({}, { fresh: true, tour: true, lite: true });
  await page.waitForFunction(() => /of 6/.test(document.querySelector('.tstep')?.textContent || ''));
  await page.click('[data-t=next]');
  await page.click('#tourBody .pri[data-t=next]');
  for (let k = 0; await page.locator('[data-t=add]').count(); k++) await page.click('[data-t=add][data-k="' + k + '"]');
  await page.click('[data-s=slide]');
  await page.click('[data-s=done]');
  eq(await text(page, '.tstep'), 'Step 6 of 6');
  ok((await text(page, '#tourBody')).includes("starting in Lite"));
  eq(errors, []);
  await ctx.close();
});

// =====================================================================
// [pack] what a product comes in: box, bag, tub, bottle
// =====================================================================
const PACKS = () => [
  P('pa', 'Pasta', 'Cereals', 'lb', { walmart: [0.99, 16, 'oz'], wegmans: [1.09, 1, 'lb'] }),
  P('ch', 'Cheddar cheese', 'Dairy', 'lb', { walmart: [1.99, 8, 'oz'], wegmans: [3.5, 1, 'lb'] }),
  P('cp', 'Chips', 'Snacks', 'each', { walmart: [2.49, 1, 'each'], wegmans: [2.99, 1, 'each'] }),
  P('oi', 'Vegetable oil', 'Condiments', 'gal', { walmart: [4.49, 48, 'fl oz'], wegmans: [9.49, 1, 'gal'] }),
  P('to', 'Tomatoes', 'Vegetables', 'lb', { walmart: [1.5, 1, 'lb'], wegmans: [1.79, 1, 'lb'] }),
];
const LIST = (...a) => ({ items: a.map(([id, qty, u]) => ({ id, qty, ...(u ? { u } : {}) })) });

test('[pack] the list and the plan say box, pack, packet and bottle; loose food stays per lb', () => withPage(
  { products: PACKS(), list: LIST(['pa', 2, 'bag:1'], ['ch', 1, 'bag:0.5'], ['cp', 2], ['to', 3]) }, async (page) => {
    eq((await receipts(page)).stores, { Walmart: ['2 boxes of 16 oz @ $0.99 = $1.98', '1 pack of 8 oz @ $1.99 = $1.99', '2 packets @ $2.49 = $4.98', '3 lb @ $1.50 = $4.50'] });
    await page.fill('#pick', 'Tomatoes');
    eq(await page.$$eval('#pickHint [data-pk]', (bs) => bs.length), 0);
    await page.fill('#pick', 'Pasta');
    eq(await page.$$eval('#pickHint [data-pk]', (bs) => bs.map((b) => b.textContent)), ['16 oz box · Walmart, Wegmans']);
    await page.evaluate(() => (location.hash = '#prices'));
    const t = await page.evaluate(() => document.body.textContent);
    for (const x of ['$0.99 / box of 16 oz', '$1.99 / pack of 8 oz', '$2.49 / packet', '$4.49 / bottle of 48 fl oz', '$1.50 / 1 lb']) ok(t.includes(x), x);
  }));

test('[pack] the word never changes a cost or the store picked', async () => {
  const all = [];
  for (const cont of ['none', undefined, 'box', 'can'])
    await withPage({ products: PACKS().map((p) => ({ ...p, ...(cont ? { cont } : {}) })), list: LIST(['pa', 2, 'bag:1'], ['ch', 1, 'bag:0.5'], ['cp', 2], ['oi', 1], ['to', 3]) }, async (page) => {
      const r = await receipts(page);
      all.push([r.total, Object.entries(r.stores).map(([s, l]) => [s, l.map((x) => x.split(' = ')[1])]), await singles(page)]);
    });
  for (const x of all) eq(x, all[0]);
});

test('[pack] "Comes in" on the form: the usual one is named, your choice is kept', () => withPage({ products: PACKS() }, async (page, errors) => {
  await page.evaluate(() => (location.hash = '#prices'));
  await page.click('[data-ed="pa"]');
  eq([await page.inputValue('#fcont'), await text(page, '#fcont option:first-child')], ['', 'Usual: box']);
  await page.selectOption('#fcont', 'bag');
  await page.click('#save');
  await page.waitForFunction(() => document.querySelector('#fmsg').textContent.startsWith('Saved'));
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('gco-v1')).products.find((p) => p.id === 'pa'));
  eq([(await saved()).cont, (await saved()).prices.walmart.price, (await saved()).prices.walmart.size], ['bag', 0.99, 16]);
  ok((await page.evaluate(() => document.body.textContent)).includes('$0.99 / bag of 16 oz'));
}));

test('[compact] phone: short header with the motto, saved lists folded, empty categories hidden, New price beside the amount; a wide screen keeps them', async () => {
  const d = { products: TRIP, list: TRIP_LIST };
  for (const phone of [true, false]) await withPage(d, async page => {
    const vis = q => page.isVisible(q);
    eq([await vis('.tagline'), await vis('#slName'), await vis('#slFold')], [true, !phone, phone]);
    if (phone) {
      ok(await page.$eval('header.band', h => h.getBoundingClientRect().height) < 125, 'header height');
      eq(await text(page, '#slFold'), 'Save or load a list');
      await page.click('#slFold'); ok(await vis('#slName') && await vis('#slSave'), 'one tap opens the name box and Save list');
      await page.fill('#slName', 'Weekly'); await page.click('#slSave');
      eq(await text(page, '#slFold'), 'Save or load a list (1)'); ok(await vis('[data-sl-load]'), 'the saved list is there to load');
    }
    await page.evaluate(() => (location.hash = '#shop')); await page.waitForSelector('#shopOut .upd');
    eq(await vis('#chips'), !phone, 'stores in the header: on Plan only');
    if (phone) ok(await page.$eval('#shopOut .tick', t => t.getBoundingClientRect().height) < 90, 'item height');
    await page.evaluate(() => (location.hash = '#prices')); await page.waitForSelector('#cats .chip');
    eq(await vis('#cats [data-c="Spices"]'), !phone, 'a category with no products');
    await page.evaluate(() => (location.hash = '#settings')); await page.waitForTimeout(100);
    ok(await vis('.setprev'), 'the Settings preview always shows');
  }, { viewport: { width: phone ? 390 : 1100, height: 844 } });
});

run();
