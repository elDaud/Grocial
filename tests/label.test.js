// Shelf labels: the parser on text as it was read from real labels, the reader on a drawn label, and the dialog.
// The label texts were read from photos on Open Prices (Open Food Facts, ODbL); no photo is in this repository.
const { open, P, stored, text, test, run, eq, ok } = require('./harness');
const { parseLabel } = require('../js/label');
const R = require('../js/receipt');

// [text, left, middle height, right, letter height] and [price, left, top, right, height, how sure]
const label = (boxes, prices = [], w = 1280, h = 742) => ({
  w, h,
  boxes: boxes.map(([t, x0, y, x1, lh]) => ({ text: t, x0, y0: y, x1, y1: y, h: lh, conf: 97 })),
  prices: prices.map(([n, x0, y0, x1, ph, conf = 97]) => ({ n, x0, y0, x1, y1: y0 + ph, h: ph, conf })),
});
const at = (...a) => { const g = parseLabel(label(...a), R); return g && [g.name, g.price, g.size, g.unit, g.unsure]; };
const everyday = (...a) => { const g = parseLabel(label(...a), R), c = R.commonName(g.name, g.code); return [c.name, c.kind]; };

const SOY = [[['31', 955, 175, 1007, 46], ['100Z KIK SOY SAUCE', 216, 179, 622, 42], ['UNIT PRICE', 546, 251, 748, 39], ['32.7', 553, 331, 723, 111], ['327', 237, 359, 476, 237], ['PERFOZ', 575, 408, 720, 39], ['SNAP', 913, 512, 1025, 43], ['FAC 2 CAP 18 0002', 679, 557, 1031, 39]], [[3.27, 276, 228, 491, 259]]];
const SOUP = [[['35 302', 174, 55, 333, 41], ['S SEL COND SOUP TOMATO', 149, 134, 670, 40], ['10.750Z', 126, 182, 241, 45], ['199', 348, 233, 507, 79], ['ea', 529, 287, 574, 31], ['Member Price!', 253, 407, 697, 64], ['149', 375, 635, 607, 149], ['ea', 699, 753, 770, 49], ['13.9e', 682, 858, 773, 54], ['Thru Thu. Nov. 26', 402, 889, 643, 43], ['PER OUNCE', 663, 893, 796, 44]], [[1.49, 362, 546, 616, 235]], 960, 1244];
const KETCHUP = [[['27', 966, 156, 1025, 49], ['HNZ SIMPLY KTCH 190Z', 252, 164, 730, 44], ['397$448', 274, 312, 735, 180], ['SAVE 0.51¢', 243, 481, 470, 44], ['FAC 2 CAP 20 1445', 689, 566, 1052, 45]], [[3.97, 294, 215, 474, 216]], 1280, 709];
const CRISP = [[['086000757027', 175, 147, 368, 31], ['3197', 570, 167, 779, 112], ['08/09/26', 66, 182, 168, 28], ['927353', 294, 203, 443, 43], ['PER POUND', 593, 248, 742, 24], ['RV FBJ CHL CRSP XTRACRNCH 6 OZ', 132, 335, 750, 55]], [], 1280, 461];
const BANANA = [[['BANANA PREM PER LB', 168, 170, 700, 47], ['C', 388, 255, 388, 47], ['16', 184, 361, 369, 223], ['UNIT PRICE', 298, 539, 464, 34], ['16.0', 255, 644, 505, 122], ['PER LB', 327, 736, 423, 33], ['4011', 967, 791, 1031, 29]], [[6.16, 138, 607, 360, 245, 0]], 1280, 996];

test('[label] price, pack size and name from labels of different stores', () => {
  eq(at(...SOY), ['10OZ KIK SOY SAUCE', 3.27, 10, 'oz', false], 'Walmart: the price, not the unit price');
  eq(at(...SOUP), ['S SEL COND SOUP TOMATO', 1.49, 10.75, 'oz', false], 'Safeway: what members pay');
  eq(at(...KETCHUP), ['HEINZ SIMPLY KETCHUP 19OZ', 3.97, 19, 'oz', false], 'Walmart rollback: not the old price');
  eq(at(...BANANA).slice(1, 4), [0.16, 1, 'lb'], 'sold by weight');
});

test('[label] a price that cannot be read is left empty, never filled with the unit price', () => {
  eq(at(...CRISP).slice(1), [null, 6, 'oz', true]);
  eq(parseLabel(label([['HELLO', 10, 10, 90, 20]]), R), null);
  eq(parseLabel(label([]), R), null);
});

test('[label] no printed size: it is worked out from the unit price', () => {
  const [b, p] = SOY;
  eq(at(b.map((x) => (x[0] === '100Z KIK SOY SAUCE' ? ['KIK SOY SAUCE', ...x.slice(1)] : x)), p).slice(1, 4), [3.27, 10, 'fl oz']);
});

test('[label] names become the ones shoppers use', () => {
  eq(everyday(...SOY), ['Soy sauce', '']);
  eq(everyday(...KETCHUP), ['Ketchup', '']);
  eq(everyday(...BANANA), ['Bananas', '']);
  for (const [n, want] of [['VICOLO PIZZA ITALIAN SAUSAGE', 'Pizza'], ['COMSTOCK PIE FILLING STRAWBERRY', 'Pie filling'], ['ITALIAN SAUSAGE', 'Sausage'], ['APPLE PIE', 'Apple pie']]) eq(R.commonName(n).name, want, n);
});

test('[label] a tilted label with small raised cents is read on the device; nothing leaves it', async () => {
  const { page, ctx, errors } = await open({});
  try {
    const out = [];
    page.on('request', (r) => /^(blob|data):/.test(r.url()) || out.push(new URL(r.url()).host));
    const got = await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 1100; c.height = 640;
      const g = c.getContext('2d'), t = (s, size, x, y) => { g.font = size + 'px Arial'; g.fillText(s, x, y); };
      g.fillStyle = '#26231f'; g.fillRect(0, 0, c.width, c.height);
      g.translate(550, 320); g.rotate((3 * Math.PI) / 180);
      g.fillStyle = '#d9d8d2'; g.fillRect(-480, -260, 960, 520);
      g.fillStyle = '#1c1c1c';
      t('SOY SAUCE 10 OZ', 44, -440, -190);
      t('$', 90, -440, -40); t('3', 250, -385, 70); t('27', 125, -240, -18);
      t('UNIT PRICE', 32, 0, -110); t('32.7¢', 90, 0, -20); t('PER OZ', 32, 0, 30);
      const photo = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
      return window.GrocialLabel.parseLabel(await window.GrocialReader.readLabel(photo, () => {}), window.GrocialReceipt);
    });
    eq([got.name, got.price, got.size, got.unit], ['SOY SAUCE 10 OZ', 3.27, 10, 'oz']);
    eq([...new Set(out)], ['grocial.test'], 'only its own files are loaded');
    eq(errors, [], 'page errors');
  } finally { await ctx.close(); }
});

// ---------- the dialog ----------
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const shoot = async (page, l) => {
  await page.evaluate((x) => { window.GrocialReader.readLabel = async () => { if (!x) throw new Error('unreadable'); return x; }; }, l && label(...l));
  await page.setInputFiles('#scGal', { name: 'l.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForFunction(() => /^(Check|Couldn)/.test(document.querySelector('#scT').textContent));
};
const withApp = async (data, fn, opts) => {
  const o = await open(data, opts);
  try { await fn(o.page); eq(o.errors, [], 'page errors'); } finally { await o.ctx.close(); }
};
const save = async (page) => { await page.click('[data-sc=save]'); await page.waitForFunction(() => document.querySelector('#scT').textContent === 'Saved', null, { timeout: 4000 }); };

test('[label] In store: the price and size go to the product you have, then the next label adds a new one', () => withApp(
  { products: [P('s', 'Soy sauce', 'Condiments', 'lb', { walmart: [3.98, 10, 'oz'] })], list: { items: [{ id: 's', qty: 1 }] } }, async (page) => {
    await page.click('#t-shop');
    await page.click('#shopBar [data-scan=label]');
    await shoot(page, SOY);
    eq([await page.inputValue('#scRows [data-f=paid]'), await page.inputValue('#scRows [data-f=size]'), await page.isChecked('#scRows [data-f=save]')], ['3.27', '10', true], 'a lower shelf price is ticked too');
    eq(await page.inputValue('#scStore'), 'walmart', 'the only store on the plan');
    await save(page);
    let d = await stored(page);
    const w = d.products[0].prices.walmart;
    eq([d.products.length, w.price, w.size, w.unit], [1, 3.27, 10, 'oz']);
    eq([(d.budget?.trips || []).length, d.list.items.length], [0, 1], 'no trip is logged and the list stays');
    await page.click('text=Scan the next label');
    await shoot(page, KETCHUP);
    eq([await page.inputValue('#scStore'), await page.inputValue('#scRows [data-f=nuName]')], ['walmart', 'Ketchup'], 'the store is kept');
    await save(page);
    d = await stored(page);
    const k = d.products.find((p) => p.name === 'Ketchup').prices.walmart;
    eq([k.price, k.size, k.unit], [3.97, 19, 'oz']);
  }));

test('[label] a price that was not read has to be typed; an unreadable photo saves nothing', () => withApp({ products: [] }, async (page) => {
  await page.click('#t-prices');
  await page.click('#v-prices [data-scan=label]');
  await shoot(page, null);
  eq(await text(page, '#scT'), "Couldn't read this label");
  await shoot(page, CRISP);
  ok((await text(page, '#scBody')).includes('hard to read'));
  await page.selectOption('#scStore', 'wegmans');
  await page.click('[data-sc=save]');
  ok((await text(page, '#scMsg')).includes('Enter the price'), await text(page, '#scMsg'));
  eq(((await stored(page))?.products || []).length, 0);
}));

test('[label] phone: both scan buttons and the count fit on one line, also on a narrow one', async () => {
  for (const width of [320, 390]) await withApp({ products: [P('s', 'Soy sauce', 'Condiments', 'lb', { walmart: [3.98, 10, 'oz'] })], list: { items: [{ id: 's', qty: 1 }] } }, async (page) => {
    await page.click('#t-shop');
    const b = await page.$$eval('#shopBar .scanb', (l) => l.map((x) => { const r = x.getBoundingClientRect(); return [r.top, r.right]; }));
    eq([b.length, b[0][0] === b[1][0], b.every((x) => x[1] <= width), await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)], [2, true, true, true], width);
  }, { viewport: { width, height: 800 } });
});

run();
