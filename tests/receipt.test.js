// Tests for the receipt scan's two building blocks:
//   js/receipt.js ......... text to store, date, items and total; product matching; duplicate check; price advice (pure Node)
//   js/receipt-reader.js .. photo to text, on the device (one drawn receipt read in a browser, a few seconds)
//   node tests/receipt.test.js            # everything
//   node tests/receipt.test.js "[parse]"  # one area: [parse] [match] [dup] [price] [read]
const { parseReceipt, check, matchItem, findDuplicate, priceAdvice } = require('../js/receipt');
const { open, test, run, eq, ok } = require('./harness');

const stores = [{ id: 'walmart', n: 'Walmart' }, { id: 'wegmans', n: 'Wegmans' }, { id: 'zubaidah', n: 'Zubaidah' }, { id: 'alaqsa', n: 'Al-Aqsa' }];
const parse = (t) => parseReceipt(typeof t === 'string' ? t.split('\n') : t, { stores, today: '2026-12-22' });
// an item in short: [name, qty, unit, price, discount, unsure]
const short = (r) => r.items.map((x) => [x.name, x.qty, x.unit, x.price, x.off, x.unsure ? '?' : '']);

const WALMART = `Walmart
Save money. Live better.
716-555-0100 Mgr. SAM
ST# 02355 OP# 009042 TE# 42 TR# 02431
GV WHL MLK 007874235186 F    3.48 N
BANANAS      000000004011KF
2.66 1b @ 1 1b /0.54         1.44 N
EGGS LG 18CT 007874212345 F    4.12 0
CHOBANI YOG 081829001234 F
4 AT 1 FOR 1.32             5.28 N
FIJI APPLE   000000004131KF
3.12 1b @'1 1b /1.47         4.59 N
PAPER TOWEL 003700012345      9.97 X
SUBTOTAL     28.88
TAX 1     8.750 %      0.87
TOTAL     29.75
VISA TEND     29.75
CHANGE DUE      0.00
# ITEMS SOLD 14
TC# 1234 5678 9012 3456 7890
12/20/26     14:32:17`;

const WEGMANS = `WEGMANS
AMHERST STREET
(716) 555-0199
ORG BABY SPINACH           4.99 F
2 @ 1.49
WEG GREEK YOGURT           2.98 F
1.85 lb @ 0.59 /1b
BANANAS                    1.09 F
CHEDDAR CHS SHRP           5.49 F
SHOPPERS CLUB SAVINGS    1.00-
BASMATI RICE 10LB         14.99 F
TAX                 0.00
**** BALANCE            28.54
VISA               28.54
TOTAL NUMBER OF ITEMS SOLD = 7
12/19/26 6:45 PM 0025 12 0143 208`;

test('[parse] Walmart: weights and multiples on the line below the name, tax, total, date', () => {
  const r = parse(WALMART);
  eq([r.store, r.date, r.subtotal, r.tax, r.total, r.sum, r.diff], ['walmart', '2026-12-20', 28.88, 0.87, 29.75, 29.75, 0]);
  eq(short(r), [['GV WHL MLK', 1, 'each', 3.48, 0, ''], ['BANANAS', 2.66, 'lb', 1.44, 0, ''], ['EGGS LG 18CT', 1, 'each', 4.12, 0, ''],
    ['CHOBANI YOG', 4, 'each', 5.28, 0, ''], ['FIJI APPLE', 3.12, 'lb', 4.59, 0, ''], ['PAPER TOWEL', 1, 'each', 9.97, 0, '']]);
});

test('[parse] Wegmans: weights and multiples on the line above, a discount belongs to the item before it', () => {
  const r = parse(WEGMANS);
  eq([r.store, r.date, r.total, r.sum, r.diff], ['wegmans', '2026-12-19', 28.54, 28.54, 0]);
  eq(short(r), [['ORG BABY SPINACH', 1, 'each', 4.99, 0, ''], ['WEG GREEK YOGURT', 2, 'each', 2.98, 0, ''], ['BANANAS', 1.85, 'lb', 1.09, 0, ''],
    ['CHEDDAR CHS SHRP', 1, 'each', 5.49, 1, ''], ['BASMATI RICE 10LB', 1, 'each', 14.99, 0, '']]);
  eq(r.items[3].paid, 4.49);
});

test('[parse] a small shop: quantity and price on the same line, a hyphen in the store name', () => {
  const r = parse('AL-AQSA SUPERMARKET\nHALAL MEAT & GROCERY\n12-18-2026  17:20\nONIONS 10LB   6.99\nGINGER\n1.20 LB @ 2.49/LB   2.99\nCHICKPEAS CAN 3 @ 1.29 3.87\nTOTAL   $13.85\nCASH 20.00\nCHANGE 6.15');
  eq([r.store, r.date, r.total, r.diff], ['alaqsa', '2026-12-18', 13.85, 0]);
  eq(short(r), [['ONIONS 10LB', 1, 'each', 6.99, 0, ''], ['GINGER', 1.2, 'lb', 2.99, 0, ''], ['CHICKPEAS CAN', 3, 'each', 3.87, 0, '']]);
});

test('[parse] unsure lines: a poor reading, letters in a price, no name; a missed line shows as a difference', () => {
  const r = parse([{ text: 'MILK 3.48', conf: 40 }, { text: 'BREAD I.97', conf: 95 }, { text: 'RICE 9.98', conf: 95 }, { text: '4.00', conf: 95 }, { text: 'TOTAL 21.43', conf: 95 }]);
  eq(short(r).map((x) => [x[0], x[3], x[5]]), [['MILK', 3.48, '?'], ['BREAD', 1.97, '?'], ['RICE', 9.98, ''], ['Item', 4, '?']]);
  eq([r.sum, r.diff], [19.43, 2]);
  eq(check(21.43, 0, 21.43), { sum: 21.43, diff: 0 }); // after the user adds the line
});

test('[parse] payments, savings and points are not items; cashews and eggs are', () => {
  const r = parse('CASHEWS 7.99\nEGGS 3.99\nYOU SAVED 2.00\nVOIDED ITEM\nJAM 2.50\nVOID JAM 2.50-\nTOTAL SAVINGS 2.00\nTOTAL 11.98\nCOUPON FOR NEXT TIME 5.00');
  eq(short(r).map((x) => [x[0], x[3]]), [['CASHEWS', 7.99], ['EGGS', 3.99]]);
  eq(r.diff, 0);
});

test('[parse] dates: not the future, not an impossible day; the one with a time wins', () => {
  const d = (t) => parse(t).date;
  eq([d('RETURN BY 03/20/27'), d('13/45/26'), d('11/01/26 SURVEY\n12/20/26 14:32'), d('Dec 5, 2026'), d('2026-12-01'), d('no date')], [null, null, '2026-12-20', '2026-12-05', '2026-12-01', null]);
});

test('[parse] an unreadable logo: the layout gives Walmart away; nothing readable gives nothing', () => {
  eq(parse('ST# 02355 OP# 009042 TE# 42\nMILK 3.48').store, 'walmart');
  const r = parse('%% ~~\n. .');
  eq([r.store, r.date, r.items, r.total, r.diff], [null, null, [], null, null]);
  eq(parse([]).items, []);
});

const PRODUCTS = [['milk', 'Whole milk'], ['choc', 'Chocolate milk'], ['ban', 'Bananas'], ['ceg', 'Eggs'], ['rice', 'Basmati rice'], ['ched', 'Cheddar cheese'], ['cil', 'Cilantro', 'coriander', 'dhania'],
  ['gb', 'Ground beef'], ['gt', 'Ground turkey'], ['gon', 'Green onions'], ['on', 'Onions'], ['flour', 'Whole wheat flour'], ['yog', 'Yogurt']].map(([id, ...names]) => ({ id, names }));

test('[match] short receipt names find the product; something else is left alone', () => {
  const m = (n) => { const r = matchItem(n, PRODUCTS); return r ? r.id + (r.sure ? '' : '?') : null; };
  eq(['GV WHL MLK', 'BANANAS', 'BNNAS', 'EGGS LG 18CT', 'BASMATI RICE 10LB', 'GRN ONIONS', 'ONIONS 3LB', 'CORIANDER', 'GRND TURKEY', 'GV WHL WHT FLR'].map(m),
    ['milk', 'ban', 'ban', 'ceg', 'rice', 'gon', 'on', 'cil', 'gt', 'flour?']); // WHT can be white or wheat
  eq(['PAPER TOWEL', 'DOG FOOD', 'BATTERIES AA', ''].map(m), [null, null, null, null]);
  // the right kind of thing with other words on it: offered, but not sure
  eq(m('CHOBANI YOG'), 'yog?');
});

test('[dup] same store, day and nearly the same total is the same trip', () => {
  const trips = [{ id: 'a', store: 'walmart', date: '2026-12-20', amount: 48.1 }, { id: 'b', store: 'walmart', date: '2026-12-20', amount: 12 }, { id: 'c', store: 'wegmans', date: '2026-12-19', amount: 30 }];
  const d = (store, date, total) => findDuplicate({ store, date, total }, trips)?.id || null;
  eq([d('walmart', '2026-12-20', 48.1), d('walmart', '2026-12-20', 48), d('walmart', '2026-12-20', 12.4)], ['a', 'a', 'b']);
  // a day apart only with the exact total; another store, day or total is another trip
  eq([d('walmart', '2026-12-21', 48.1), d('walmart', '2026-12-21', 48), d('wegmans', '2026-12-20', 48.1), d('walmart', '2026-12-20', 25), d('walmart', '2026-12-13', 48.1)], ['a', null, null, null, null]);
});

test('[price] "Save this price" starts ticked for a new product or a higher price, never for a sale or a lower one', () => {
  eq(priceAdvice(null, { price: 5, off: 1 }), { why: 'new', tick: true, price: 5 }); // the price before the discount
  eq(priceAdvice(3.48, { price: 3.48, off: 0.5 }), { why: 'same', tick: false, price: 3.48 });
  eq(priceAdvice(3.48, { price: 3.98, off: 0.5 }), { why: 'sale', tick: false, price: 3.98 });
  eq(priceAdvice(3.48, { price: 2.98 }), { why: 'lower', tick: false, price: 2.98 });
  eq(priceAdvice(3.48, { price: 3.79 }), { why: 'higher', tick: true, price: 3.79 });
});

test('[read] a tilted, shadowed photo is read on the device and adds up; nothing leaves it', async () => {
  const { page, ctx, errors } = await open({});
  try {
    const out = [];
    page.on('request', (r) => /^(blob|data):/.test(r.url()) || out.push(r.method() + ' ' + new URL(r.url()).host));
    await page.addScriptTag({ url: 'http://grocial.test/js/receipt-reader.js' });
    const lines = await page.evaluate(async (text) => {
      const ls = text.split('\n'), c = document.createElement('canvas'), H = ls.length * 38 + 80;
      c.width = 1100; c.height = H + 120;
      const g = c.getContext('2d');
      g.fillStyle = '#5b4a3a'; g.fillRect(0, 0, c.width, c.height); // a table
      g.translate(c.width / 2, c.height / 2); g.rotate((2.5 * Math.PI) / 180);
      g.fillStyle = '#f3f1ea'; g.fillRect(-430, -H / 2, 860, H);
      g.fillStyle = '#33302e'; g.font = '30px monospace';
      ls.forEach((l, i) => g.fillText(l, -400, -H / 2 + 60 + i * 38));
      g.setTransform(1, 0, 0, 1, 0, 0);
      const s = g.createLinearGradient(0, 0, c.width, c.height);
      s.addColorStop(0, 'rgba(0,0,0,0)'); s.addColorStop(1, 'rgba(0,0,0,.45)');
      g.fillStyle = s; g.fillRect(0, 0, c.width, c.height);
      const photo = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.8));
      const seen = [], res = await window.GrocialReader.read(photo, (p) => seen.push(p));
      if (seen.at(-1) !== 1 || seen.some((p, i) => p < seen[i - 1])) throw new Error('progress: ' + seen);
      return res.lines;
    }, WALMART.replace("@'1", '@ 1').replace(/1b/g, 'lb').replace('4.12 0', '4.12 O'));
    const r = parse(lines);
    eq([r.store, r.total, r.sum, r.diff], ['walmart', 29.75, 29.75, 0]);
    eq(r.items.map((x) => [x.name, x.price]), parse(WALMART).items.map((x) => [x.name, x.price]));
    eq([...new Set(out)], ['GET grocial.test'], 'only its own files are loaded');
    // a file that isn't a picture, and stopping halfway
    const errs = await page.evaluate(async () => {
      const fail = (p) => p.then(() => 'read', (e) => e.name);
      const bad = await fail(window.GrocialReader.read(new Blob(['x'], { type: 'image/jpeg' })));
      const c = document.createElement('canvas'); c.width = c.height = 600;
      const p = window.GrocialReader.read(await new Promise((r) => c.toBlob(r)));
      window.GrocialReader.stop();
      return [bad !== 'read' && bad !== 'AbortError', await fail(p)];
    });
    eq(errs, [true, 'AbortError']);
    eq(errors, [], 'page errors');
  } finally { await ctx.close(); }
});

run();
