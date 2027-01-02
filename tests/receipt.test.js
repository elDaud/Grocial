// Tests for the receipt scan's two building blocks:
//   js/receipt.js ......... text to store, date, items and total; product matching; duplicate check; price advice (pure Node)
//   js/receipt-reader.js .. photo to text, on the device (one drawn receipt read in a browser, a few seconds)
// and for the Scan receipt dialog in js/app.js, with the reader's answer given by the test
//   node tests/receipt.test.js            # everything
//   node tests/receipt.test.js "[parse]"  # one area: [parse] [match] [dup] [price] [read] [scan]
const { parseReceipt, bestOf, check, matchItem, closest, sizeOf, findDuplicate, priceAdvice } = require('../js/receipt');
const { open, P, stored, text, test, run, eq, ok } = require('./harness');

const stores = [{ id: 'walmart', n: 'Walmart' }, { id: 'wegmans', n: 'Wegmans' }, { id: 'zubaidah', n: 'Zubaidah' }, { id: 'alaqsa', n: 'Al-Aqsa' }];
const parse = (t) => parseReceipt(typeof t === 'string' ? t.split('\n') : t, { stores, today: '2026-12-22' });
const q2 = (t) => parse(t).items.map((x) => [x.name, x.qty, x.price]);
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

test("[parse] Walmart's own app: a receipt opened as a screenshot, with 1.0 lb, health items (H) and two tax lines", () => {
  const r = parse(`WAL*MART
ST# 1234 OP# 1111 TE# 22 TR# 3333
PLAIN SALT   007874200001 F     0.94
EQ LIC SHMP 019434600002 H     9.47
TOMATO ROMA 000000004087 F
1.35 lb @ 1.0 1b /1.27       1.71
VITAMIN D 007874200003 H     5.00
SUBTOTAL     17.12
TAX 1 8.75 %        0.87
TAX 12    0 %        0.00
TOTAL     17.99
WMP MASTERCARD CREDIT TEND     17.99
09/02/26 11:22:33`);
  eq([r.store, r.date, r.tax, r.total, r.diff], ['walmart', '2026-09-02', 0.87, 17.99, 0]);
  eq(short(r), [['PLAIN SALT', 1, 'each', 0.94, 0, ''], ['EQ LIC SHMP', 1, 'each', 9.47, 0, ''], ['TOMATO ROMA', 1.35, 'lb', 1.71, 0, ''], ['VITAMIN D', 1, 'each', 5, 0, '']]);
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

// readings of a creased receipt, one line per row: [y, conf, text]
const reading = (...ls) => ls.map(([y, conf, t]) => ({ y: y / 100, h: 0.02, conf, text: t }));
const both = (...rs) => bestOf(rs, { stores, today: '2026-12-22' });

test('[parse] creases: specks after a price are not flags, a lost "Total" is found by the sum', () => {
  const r = parse("GREEN CHUTNEY $1.99 ©\nMASALA CHIPS $0.99 -\nTOMATO CHIPS   $0.99 °°\nSALTED PEAS W $1 50 *\nBUA OE     5.47\nUSA\n12/18/2026   10:20:30");
  eq(short(r).map((x) => [x[0], x[3], x[5]]), [['GREEN CHUTNEY', 1.99, ''], ['MASALA CHIPS', 0.99, ''], ['TOMATO CHIPS', 0.99, ''], ['SALTED PEAS W', 1.5, '?']]);
  eq([r.total, r.diff, r.guessed], [5.47, 0, true]);
  // more items after such a price: it was an item
  eq(short(parse('A JAM 1.00\nB JAM 2.00\nC JAM 3.00\nD JAM 9.00')).length, 4);
  // read as "total" it isn't a guess
  eq(parse('A JAM 1.00\nB JAM 2.00\nTOTAL 3.00').guessed, false);
  // a percentage or a weight is not a price, and "1.00-" is still a discount
  eq(short(parse('MILK 2% 3.48\nTAX 8.75 %\nJAM 4.00\nCOUPON 1.00-\nTOTAL 6.48')).map((x) => [x[0], x[3], x[4]]), [['MILK 2%', 3.48, 0], ['JAM', 4, 1]]);
});

test('[parse] several readings: what one loses another has; two wrong prices that cancel out are not believed', () => {
  // the real prices are 4.75, 3.25 and 2 x 3.15 = 6.30; no reading has them all
  const r = both(
    reading([10, 90, 'CUPS 50CT 4.75'], [13, 82, 'PLATES 35CT 3.25'], [16, 45, 'BOWLS 25CT'], [19, 69, '2 AT 1 FOR   315. 4.30'], [30, 95, 'TOTAL 14.30']),
    reading([10, 50, 'CUPS 50CT 4.75'], [13, 74, 'PLATES 35CT 3.25'], [16, 48, 'B0WLS 25CT'], [19, 53, '2AT 1 FOR 3e15u_- 4,30'], [30, 52, 'TOTAL ~ 14.30']),
    reading([10, 80, 'CUPS 50CT 4.75'], [13, 80, 'PLATES 35CT 5.25'], [16, 53, 'BOWLS 25CT   ¢'], [19, 73, '2 AT 1 FOR    3.15     6.30     :       |'], [30, 96, 'TOTAL 14.30'], [40, 90, '12/19/26 10:20:30']));
  eq(short(r), [['CUPS 50CT', 1, 'each', 4.75, 0, ''], ['PLATES 35CT', 1, 'each', 3.25, 0, '?'], ['BOWLS 25CT', 2, 'each', 6.3, 0, '?']]);
  eq([r.total, r.diff, r.date], [14.3, 0, '2026-12-19']);
  // a line only one reading saw is kept
  eq(short(both(reading([10, 90, 'MILK 3.00'], [20, 90, 'TOTAL 5.00']), reading([13, 60, 'JAM 2.00'], [20, 90, 'TOTAL 5.00']))).map((x) => x[0]), ['MILK', 'JAM']);
  // one price differs and only the other one adds up: taken, but yellow
  eq(short(both(reading([10, 90, 'MILK 3.00'], [13, 90, 'JAM 2.00'], [20, 90, 'TOTAL 7.00']), reading([13, 60, 'JAM 4.00'], [20, 90, 'TOTAL 7.00']))).map((x) => [x[3], x[5]]), [[3, ''], [4, '?']]);
  eq(both().items, []);
});

test('[parse] a store you do not have: its name is offered, never an address, a greeting or a poor reading', () => {
  const name = (...ls) => parse([...ls, 'MILK 3.00', 'JAM SHOP 2.00', 'TOTAL 5.00'].map((l) => (typeof l === 'string' ? { text: l, conf: 95 } : l))).storeName;
  eq(name('WELCOME TO', 'Trader Joe\'s', '12 SAMPLE RD', 'BUFFALO, NY 14200'), "Trader Joe's");
  eq(name('* SAVE A LOT #1234 *', 'BUFFALO NY'), null); // "save" reads like a slogan: left for you to type
  eq(name('ALDI', 'STORE #12'), 'Aldi');
  eq(name('AL-NOOR HALAL MEAT & GROCERY INC.'), 'Al-Noor Halal Meat & Grocery');
  eq([name('BUFFALO, NY 14200', '(716) 555-0100', 'THANK YOU'), name({ text: 'SPRXSH', conf: 40 }), name()], [null, null, null]);
  eq([name('WEGMANS'), parse(WALMART).storeName], [null, null]);
});

test('[parse] counts: said, proven by the sum, or only a guess that is yellow', () => {
  const q = (t) => parse(t + '\nTOTAL 99.99').items.map((x) => [x.name, x.qty, x.price, x.qtyGuess ? 'guess' : x.unsure ? '?' : '']);
  const two = [['WHOLE MILK', 2, 7.2, '']];
  for (const t of ['WHOLE MILK\n2 AT 1 FOR 3.60 7.20', '2 @ 3.60\nWHOLE MILK 7.20', 'WHOLE MILK 7.20\n2 @ 3.60', 'WHOLE MILK 2 x 3.60 7.20', 'WHOLE MILK x2 7.20', '2 x WHOLE MILK 7.20', 'WHOLE MILK QTY 2 7.20',
    'WHOLE MILK\nQTY: 2 7.20', 'WHOLE MILK 7.20\nQTY 2', 'WHOLE MILK 2 3.60 7.20', '2 WHOLE MILK 3.60 7.20', 'WHOLE MILK 3.60 2 7.20', '2 WHOLE MILK 7.20\n2 @ 3.60']) eq(q(t), two, t);
  eq(q('2 WHOLE MILK 7.20'), [['WHOLE MILK', 2, 7.2, 'guess']]);
  // a column of counts has a 1 in it; 1, 2, 3 are line numbers
  eq(q('1 MILK 3.00\n2 EGGS 6.00\n1 JAM 2.00').map((x) => [x[1], x[3]]), [[1, ''], [2, ''], [1, '']]);
  eq(q('1 MILK 3.00\n2 EGGS 6.00\n3 JAM 2.00').map((x) => [x[1], x[3]]), [[1, ''], [1, ''], [1, '']]);
  // sizes and names with a number
  for (const t of ['4 LB SUGAR', '2% MILK', '7 UP', '24 CRAYONS', 'WATER 12X330ML', 'SUGAR 4LB']) eq(q(t + ' 3.00')[0][1], 1, t);
});

test('[parse] a count above the first item belongs to it, not to the store above', () => {
  eq(q2('Corner Shop\n2 @ 3.24\nSUGAR 4LB 6.48'), [['SUGAR 4LB', 2, 6.48]]);
  eq(q2('Corner Shop\nGINGER\n1.20 LB @ 2.49/LB\nJAM 4.00'), [['GINGER', 1.2, 2.99], ['JAM', 1, 4]]);
  // a receipt with one item: the subtotal is the same price
  eq(q2('MILK 7.20\n2 @ 3.60\nSUBTOTAL 7.20'), [['MILK', 2, 7.2]]);
});

test('[match] short receipt names find the product; something else is left alone', () => {
  const m = (n) => { const r = matchItem(n, PRODUCTS); return r ? r.id + (r.sure ? '' : '?') : null; };
  eq(['GV WHL MLK', 'BANANAS', 'BNNAS', 'EGGS LG 18CT', 'BASMATI RICE 10LB', 'GRN ONIONS', 'ONIONS 3LB', 'CORIANDER', 'GRND TURKEY', 'GV WHL WHT FLR'].map(m),
    ['milk', 'ban', 'ban', 'ceg', 'rice', 'gon', 'on', 'cil', 'gt', 'flour']); // WHT can be white or wheat, but WHL WHT is whole wheat
  eq(['PAPER TOWEL', 'DOG FOOD', 'BATTERIES AA', ''].map(m), [null, null, null, null]);
  // the right kind of thing with other words on it: offered, but not sure
  eq([m('ELLENOS YOG'), m('CHOBANI YOG')], ['yog?', 'yog']); // a brand it doesn't know may be a flavor
});

test('[match] the closest products for picking by hand, even from a garbled name', () => {
  const ps = [['g', 'Garlic'], ['gg', 'Ginger garlic paste'], ['w', 'Whole wheat flour'], ['m', 'Whole milk'], ['r', 'Roma tomatoes']].map(([id, n]) => ({ id, names: [n] }));
  eq([closest('GARLIC wi O', ps), closest('WHL MLK', ps), closest('TOMATO RQ', ps), closest('5 LB BAG', ps), closest('', ps)], [['g', 'gg'], ['m', 'w'], ['r'], [], []]);
});

test('[match] pack sizes in a receipt name', () => {
  eq(['BASMATI RICE 10LB', 'EGGS LG 18CT', 'WHOLE MILK GAL', 'MILK HALF GAL', 'BANANAS', '7UP'].map(sizeOf),
    [{ size: 10, unit: 'lb' }, { size: 18, unit: 'each' }, { size: 1, unit: 'gal' }, { size: 1, unit: 'half gal' }, null, null]);
});

test('[size] every way a receipt writes a pack size, and what only looks like one', () => {
  const { sizesOf } = require('../js/receipt');
  const m = (n) => sizesOf(n).map((s) => s.size + ' ' + s.unit).join(', ');
  eq(['1/2 GAL MILK', 'GRND BF 1 1/2 LB', 'COKE 12/12OZ', 'WATER 6X1.5L', 'SPAG 160Z', 'BASIL 2.5 0Z', '5# POTATOES', 'OJ 52 FL OZ', 'EGGS 2 X 12', 'KS 5DZ EGGS', 'LG AA EGGS 18P', 'SODA 12PK 12OZ', 'STRAWB PT'].map(m),
    ['1 half gal', '1.5 lb', '144 oz', '9 L', '16 oz', '2.5 oz', '5 lb', '52 fl oz', '24 each', '5 dozen', '18 each', '12 each, 12 oz', '16 fl oz']);
  eq(['365 L NON GMO BRW EGG', 'WEG MILK-1 % L/F', 'GU 1 LF MLK', '7UP', 'BANANAS', 'ONEBITE3MEAT'].map(m), ['', '', '', '', '', '']);
});

test('[size] the pack a price is for: sure only when the receipt, your last answer or your own price says so', () => {
  const { packOf, rangeOf } = require('../js/receipt');
  const guide = require('../data/price-guide.json').items;
  const p = (name, each, cmp, food, more = {}) => { const k = packOf({ name, each, cmp, food, range: rangeOf(guide, [food], cmp), ...more }); return [k.size, k.unit, k.sure, k.why]; };
  eq(p('BANANAS', 0.58, 'lb', 'Bananas', { weighed: true }), [1, 'lb', true, '']);
  eq(p('BASMATI RICE 10LB', 11.5, 'lb', 'Basmati rice'), [10, 'lb', true, '']);
  eq(p('MILK 128OZ', 3.5, 'gal', 'Milk'), [128, 'fl oz', true, '']);
  eq(p('AVOCADOS EACH HASS 40 CT', 0.99, 'each', 'Avocados'), [1, 'each', true, '']); // 40 to a box, not 40 bought
  eq(p('EGGS 2 X 12', 7.49, 'box12', 'Eggs'), [2, 'dozen', true, '']);
  // a lost point: 10.5 oz read as 105 oz
  eq(p('CHEDDAR 105OZ', 4.5, 'lb', 'Cheddar cheese'), [105, 'oz', false, 'odd']);
  eq(p('GV WHL MLK', 3.48, 'gal', 'Whole milk'), [1, 'gal', false, 'usual']);
  eq(p('GV CUMIN', 1.48, 'lb', 'Cumin'), ['', 'lb', false, 'none']);
  eq(p('AVOCADO BAG', 4.47, 'each', 'Avocados'), ['', 'each', false, 'none']);
  // what it was last time: by item number whatever the price, by name only at about the same price
  const kept = (price, exact) => ({ kept: [{ size: 0.5, unit: 'gal', price, exact }] });
  eq([p('GV WHL MLK', 3.48, 'gal', 'Whole milk', kept(1.9, true)).slice(2), p('GV WHL MLK', 2, 'gal', 'Whole milk', kept(1.9, false)).slice(0, 3), p('GV WHL MLK', 3.48, 'gal', 'Whole milk', kept(1.9, false)).slice(2)], [[true, ''], [0.5, 'gal', true], [false, 'usual']]);
  // your own price
  const own = (...own) => ({ own });
  eq(p('CARROTS', 1.98, 'lb', 'Carrots', own({ size: 2, unit: 'lb', price: 1.84 })), [2, 'lb', true, '']);
  eq(p('CARROTS', 2.7, 'lb', 'Carrots', own({ size: 2, unit: 'lb', price: 1.84 })), [2, 'lb', false, 'moved']);
  eq(p('RICE', 5.2, 'lb', 'Rice', own({ size: 2, unit: 'lb', price: 5 }, { size: 5, unit: 'lb', price: 5.6 })), [2, 'lb', false, 'mixed']);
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
      if (res.readings.length !== 1) throw new Error('a clear photo is read once');
      return res.readings[0];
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

test('[parse] Whole Foods counts under the item, the item count the receipt prints, and what is never an item', () => {
  const at = (ls) => parseReceipt(ls, { stores, today: '2027-01-01' });
  const r = at(['Whole Foods Market', 'HASS MED AVOCADO $2.98 F', 'Qty 2 $1.49 ea', 'ELLNOS PSSN FRUIT YOGURT $10.00 F', 'Qty 4 Reg $3.49 ea', 'Savings ($3.96)', 'Total: $12.98', 'Sold Items: 6']);
  eq(r.items.map((x) => [x.qty, x.paid]), [[2, 2.98], [4, 10]]);
  eq([r.sold, r.diff], [6, 0]);
  for (const [l, n] of [['# ITEMS SOLD 10', 10], ['TOTAL NUMBER OF ITEMS SOLD = 9', 9], ['Items in Transaction:5', 5], ['6 ITEMS', 6]]) eq(at(['MILK 2.00', 'TOTAL 2.00', l]).sold, n, l);
  eq(at(['MILK 2.00', 'TOTAL 2.00']).sold, null);
  eq(at(["Trader Joe's", 'MILK 2.00', 'E CA EDEMP VA 0.10', 'TOTAL 2.10', 'TID 2.10']).items.map((x) => x.name), ['MILK']);
});

test('[match] flour goes by the name shoppers use: unbleached alone is all purpose, next to another word it is that flour', () => {
  const { choose } = require('../js/receipt');
  const at = (n, ...ps) => { const c = choose(n, ps.map((x) => ({ id: x, names: [x] }))); return [c.id, c.sure, c.add.name, c.add.kind]; };
  for (const n of ['WB FLR UNBLEACH', 'GM AP FLOUR', 'GV ALL PURP FLOUR 5LB', 'WB FLR BLEACHED']) eq(at(n), [null, false, 'All purpose flour', ''], n);
  eq(['KA BREAD FLOUR UNBLEACHED', 'CAKE FLOUR UNBLCH', 'PASTRY FLOUR', 'SELF RISING FLOUR', 'FLOUR TORTILLA'].map((n) => at(n)[2]), ['Bread flour', 'Cake flour', 'Pastry flour', 'Self rising flour', 'Tortillas']);
  eq(at('WB FLR UNBLEACH', 'Flour').slice(0, 2), ['Flour', true]);
  eq(at('WB FLR UNBLEACH', 'Flour', 'All purpose flour').slice(0, 2), ['All purpose flour', true]);
  eq(at('WB FLR UNBLEACH', 'Whole wheat flour').slice(0, 2), [null, false]);
  eq(at('KA BREAD FLOUR UNBLEACHED', 'Flour', 'Bread').slice(0, 2), [null, false]);
  eq(at('WHOLE WHEAT FLOUR', 'Flour', 'Whole wheat flour').slice(0, 2), ['Whole wheat flour', true]);
  eq(at('WB FLOUR', 'All purpose flour').slice(0, 2), ['All purpose flour', false]);
  eq([at('MILK GALLON LOW FAT 2%')[3], at('MILK ORGANIC GALLON LOW')[3], at('365WFM REDUCED FAT MILK')[3]], ['2%', 'Low fat', 'Reduced fat']);
});

test('[match] label words become the names shoppers use, and a dish made with it stays the dish', () => {
  const { choose } = require('../js/receipt');
  const at = (n, ...ps) => { const c = choose(n, ps.map((x) => ({ id: x, names: [x] }))); return [c.add.name, c.add.kind, c.id, c.sure]; };
  for (const [n, name, kind] of [['WB SUGAR GRANULATED', 'Sugar', ''], ['SUGAR 10X', 'Powdered sugar', ''], ['CHICK PEAS', 'Chickpeas', ''], ['GROUND CHUCK', 'Ground beef', ''], ['GRND SIRLOIN', 'Ground beef', ''], ['BEEF 80/20', 'Ground beef', ''],
    ['DISHWASHING LIQUID', 'Dish soap', ''], ['NEUFCHATEL', 'Cream cheese', ''], ['LACTAID', 'Milk', 'Lactose free'], ['PEPPER BLACK GROUND', 'Black pepper', ''], ['TOMATO PUREE', 'Tomato puree', ''], ['EVAP MILK', 'Evaporated milk', ''], ['LEMON JUICE', 'Lemon juice', ''],
    ['WB BUTTER SWEET CREAM', 'Butter', ''], ['MOZZ PART SKIM SHRED', 'Mozzarella cheese', 'Shredded'], ['CRIMINI MUSHROOMS', 'Mushrooms', 'Baby bella'], ['WB ROTINI PASTA', 'Pasta', 'Rotini'], ['ELBOW MACARONI', 'Pasta', 'Elbow']]) eq(at(n).slice(0, 2), [name, kind], n);
  eq(at('EVAP MILK', 'Milk').slice(2), [null, false]);
  eq(at('CHICK PEAS', 'Chicken').slice(2), [null, false]);
  eq(at('SUGAR 10X', 'Sugar').slice(2), [null, false]);
  eq(at('GROUND CHUCK', 'Ground beef').slice(2), ['Ground beef', true]);
  eq(at('SALTINES', 'Saltines').slice(2), ['Saltines', true]);
  for (const n of ['BLACK PEPPER CHICKEN', 'LACTAID COTTAGE CHS', 'CHICKPEA SALAD', 'GROUND BEEF CHILI']) ok(!['Black pepper', 'Milk', 'Chickpeas'].includes(at(n)[0]), n);
});

// ---------- [scan] the dialog ----------
// opens a tab, answers the reader with these lines, picks a "photo" and waits for the review
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const day = (n) => { const d = new Date(Date.now() + n * 864e5); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const us = (iso) => iso.slice(5, 7) + '/' + iso.slice(8) + '/' + iso.slice(2, 4);
const walmart = (body, total, date = day(0)) => ('Walmart\n' + body + '\nTOTAL ' + total + '\n' + us(date) + ' 14:32:11').split('\n').map((t) => ({ text: t, conf: 95 }));
async function scan(page, tab, lines, auto) {
  await page.evaluate((l) => { window.GrocialReader.read = async () => { if (!l) throw new Error('unreadable'); return { readings: [l] }; }; }, lines);
  await page.click('#t-' + tab);
  await page.locator('#v-' + tab + ' [data-scan]').first().click();
  await page.setChecked('#scAuto', !!auto);
  await page.setInputFiles('#scGal', { name: 'r.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForFunction((a) => !/^(Scan|Reading)/.test(document.querySelector('#scT').textContent) && !(a && document.querySelector('[data-sc=save]')?.disabled), auto);
}
const withScan = async (data, fn, opts) => {
  const o = await open(data, opts);
  try { await fn(o.page); eq(o.errors, [], 'page errors'); } finally { await o.ctx.close(); }
};
const save = async (page) => { await page.click('[data-sc=save]'); await page.waitForFunction(() => document.querySelector('#scT').textContent === 'Saved', null, { timeout: 4000 }); return text(page, '#scBody > ul'); };
const ticks = (page) => page.$$eval('#scRows .scrow', (ls) => ls.map((l) => l.querySelector('[data-f=save]')?.checked ?? null));
const WEEK = () => ({
  products: [P('m', 'Whole milk', 'Dairy', 'gal', { walmart: [3.48, 1, 'gal'], wegmans: [3.99, 1, 'gal'] }), P('b', 'Bananas', 'Fruits', 'lb', { walmart: [0.6, 1, 'lb'] }),
    P('r', 'Basmati rice', 'Cereals', 'lb', { wegmans: [9.98, 10, 'lb'] }), P('e', 'Eggs', 'Dairy', 'box12', { walmart: [3, 1, 'dozen'] }), P('c', 'Carrots', 'Vegetables', 'lb', { walmart: [1.84, 2, 'lb'] })],
  list: { items: [{ id: 'm', qty: 1 }, { id: 'b', qty: 3 }, { id: 'r', qty: 10 }, { id: 'e', qty: 1 }, { id: 'c', qty: 2 }] },
});
const TRIP = 'GV WHL MLK GAL 2.98 N\nBANANAS\n2.00 lb @ 1 lb /0.70 1.40 N\nBASMATI RICE 10LB 11.50 N\nEGGS 18CT 5.00 O\nMARKDOWN 1.00-\nPAPER TOWEL 9.97 X\nTAX 1 0.87';

test('[scan] In store: prices ticked by the rules, bought items leave the list, the trip is logged and adds up', () => withScan(WEEK(), async (page) => {
  await page.click('#t-shop');
  await page.check('[data-tick=c]'); // ticked, but not on the receipt
  await scan(page, 'shop', walmart(TRIP, '30.72'));
  eq(await text(page, '#scT'), 'Check your receipt');
  eq([await page.inputValue('#scStore'), await page.inputValue('#scDate'), await page.inputValue('#scTotal'), await text(page, '#scSums')], ['walmart', day(0), '30.72', '✓ The items add up to the total.']);
  // milk is cheaper than saved (maybe a sale), bananas went up, rice is new at Walmart, eggs are a new pack, the towels are bought for the first time
  eq(await ticks(page), [false, true, true, true, true]);
  ok((await text(page, '#scRows li:nth-child(1)')).includes('Was $3.48, now $2.98'));
  ok((await text(page, '#scOpts')).includes("You ticked this, but it isn't on the receipt"));
  await page.uncheck('[data-keep=c]');
  const done = await save(page);
  ok(done.includes('4 prices saved') && done.includes('$30.72 at Walmart logged') && done.includes('4 items taken off'), done);
  const d = await stored(page), pr = Object.fromEntries(d.products.map((p) => [p.id, p]));
  eq([pr.m.prices.walmart.price, pr.b.prices.walmart.price, pr.r.prices.walmart.price, pr.r.prices.walmart.size], [3.48, 0.7, 11.5, 10]);
  // the price before the discount, for the 18 pack, next to the dozen
  eq([pr.e.prices.walmart.price, pr.e.more.walmart.map((e) => [e.price, e.size, e.unit])], [3, [[5, 1, 'box of 18']]]);
  eq([d.list.items.map((i) => i.id), d.shop.checked], [['c'], {}]);
  const t = d.budget.trips[0];
  eq([d.budget.trips.length, t.store, t.date, t.amount, t.cats], [1, 'walmart', day(0), 30.72, { Dairy: 6.98, Fruits: 1.4, Cereals: 11.5, Miscellaneous: 9.97, Tax: 0.87 }]);
  const pt = d.products.find((p) => p.name === 'Paper towels');
  eq([d.products.length, pt.prices.walmart.price, d.settings?.scanNames?.['paper towel'] ?? pt.id], [6, 9.97, pt.id]);
}));

test('[scan] a receipt that proves itself is saved without a review; Undo puts everything back, Change opens it', () => withScan(WEEK(), async (page) => {
  const see = async () => { const d = await stored(page); return JSON.parse(JSON.stringify({ products: d.products.slice().sort((a, b) => (a.id < b.id ? -1 : 1)), list: d.list.items, trips: d.budget.trips, checked: d.shop.checked, names: d.settings?.scanNames, sizes: d.settings?.scanSizes })); };
  await page.click('#t-shop');
  await page.check('[data-tick=m]');
  const was = await see();
  await scan(page, 'shop', walmart(TRIP, '30.72'), true);
  const done = await text(page, '#scBody');
  ok(done.includes('add up to $30.72') && done.includes('$30.72 at Walmart logged') && done.includes('items taken off'), done);
  ok(done.includes('1 price not saved: tap to see why'), done);
  eq(await page.locator('#scLeft li').allTextContents(), ['Whole milk, $2.98: lower than your $3.48, it may be a sale']);
  eq(await page.locator('.scnamed li').allTextContents(), ['Bananas, 1 lb, $0.70', 'Basmati rice, 10 lb, $11.50', 'Eggs, box of 18, $5.00', 'Paper towels, each, $9.97']);
  const now = await see();
  eq([now.trips.length, now.trips[0].amount, now.list.length, now.products.length], [1, 30.72, 1, 6]);
  await page.click('[data-sc=undo]');
  await page.waitForFunction(() => document.querySelector('#scT').textContent === 'Undone');
  eq(await see(), was);
  await page.click('[data-sc=again]');
  eq(await page.isChecked('#scAuto'), true);
  await page.click('#scClose');
  await scan(page, 'shop', walmart(TRIP, '30.72'), true);
  await page.click('[data-sc=redo]');
  await page.waitForFunction(() => document.querySelector('#scT').textContent === 'Check your receipt');
  eq([await see(), await page.locator('#scRows > li').count()], [was, 5]);
  await save(page);
  eq((await stored(page)).budget.trips.length, 1);
}));

test('[scan] a receipt with a doubt is shown first, and says why', () => withScan(WEEK(), async (page) => {
  const sold = (n) => [...walmart('MILK 3.48\nBANANAS 1.40', '4.88'), { text: '# ITEMS SOLD ' + n, conf: 95 }];
  for (const [ls, why] of [
    [walmart('MILK 3.48\nBANANAS 1.40', '5.88'), "don't add up"],
    [sold(4), 'says it has 4 items, and 2 were read'],
    [walmart('MILK 3.48', '3.48').slice(0, -1), "the date couldn't be read"],
    [walmart('MILK 3.48', '3.48').slice(1), "isn't one of yours"],
  ]) {
    await scan(page, 'budget', ls, true);
    eq(await text(page, '#scT'), 'Check your receipt');
    ok((await text(page, '#scWhy')).includes(why), await text(page, '#scWhy'));
    await page.click('#scClose');
  }
  eq((await stored(page)).budget?.trips?.length || 0, 0);
  await scan(page, 'budget', walmart('MILK 3.48\nLAYS CLASSIC 3.99\nKETTLE CHIPS 1.00\nQZX WFT 2.00', '10.47', day(-2)), true);
  eq(await page.locator('#scLeft li').allTextContents(), ["MILK, $3.48: it may be Whole milk, but that isn't certain", "Potato chips, $3.99: the receipt doesn't say the size", "KETTLE CHIPS, $1.00: it may be Chips, but that isn't certain", "QZX WFT, $2.00: the product isn't clear"]);
  await page.click('[data-sc=undo]');
  await page.waitForFunction(() => document.querySelector('#scT').textContent === 'Undone');
  await page.click('#scClose');
  await scan(page, 'budget', sold(2), true);
  eq([await text(page, '#scT'), (await stored(page)).budget.trips.length], ['Saved', 1]);
  await page.click('#scClose');
  await scan(page, 'budget', sold(2), true);
  ok((await text(page, '#scWhy')).includes('already be in your budget'));
}));

test('[scan] without logging: items are ticked at what you paid, one planned for another store counts here', () => withScan(WEEK(), async (page) => {
  await scan(page, 'shop', walmart(TRIP, '30.72'));
  await page.uncheck('[data-o=log]');
  const done = await save(page);
  ok(done.includes('4 items ticked'), done);
  const d = await stored(page);
  eq([Object.keys(d.shop.checked).sort(), d.shop.paid.m, d.shop.paid.r, d.list.items.find((i) => i.id === 'r').s, d.budget.trips.length], [['b', 'e', 'm', 'r'], 2.98, 11.5, 'walmart', 0]);
}));

test('[scan] Budget: an older receipt leaves the list alone and never beats a newer price', () => withScan(WEEK(), async (page) => {
  await page.evaluate((at) => { const d = JSON.parse(localStorage.getItem('gco-v1')); d.products[1].prices.walmart.at = at; localStorage.setItem('gco-v1', JSON.stringify(d)); }, day(-1));
  await page.reload();
  await scan(page, 'budget', walmart('BANANAS\n2.00 lb @ 1 lb /0.70 1.40 N\nBASMATI RICE 10LB 11.50', '12.90', day(-5)));
  eq([await page.isChecked('[data-o=take]'), await ticks(page)], [false, [false, true]]);
  await page.click('#scClose'); // the same from In store: old receipts don't tick today's list, yesterday's does
  await scan(page, 'shop', walmart('BANANAS 1.40\nBASMATI RICE 10LB 11.50', '12.90', day(-5)));
  eq(await page.isChecked('[data-o=take]'), false);
  await page.fill('#scDate', day(-1));
  eq(await page.isChecked('[data-o=take]'), true);
  await page.fill('#scDate', day(-5));
  await save(page);
  const d = await stored(page), rice = d.products.find((p) => p.id === 'r');
  eq([d.list.items.length, d.budget.trips[0].date, rice.prices.walmart.at, rice.hist.walmart[0].ts.slice(0, 10)], [5, day(-5), day(-5), day(-5)]);
}));

test('[scan] a trip already logged: skipped by default, or replaced, or logged anyway', () => withScan({ ...WEEK(), settings: undefined }, async (page) => {
  const seed = () => page.evaluate((date) => { const d = JSON.parse(localStorage.getItem('gco-v1')); d.budget = { monthly: 600, trips: [{ id: 'old', date, store: 'walmart', amount: 10, note: 'by hand' }] }; localStorage.setItem('gco-v1', JSON.stringify(d)); }, day(0));
  for (const [pick, want] of [['skip', [['old', 10, false]]], ['replace', [['old', 9.97, true]]], ['both', [['old', 10, false], ['new', 9.97, true]]]]) {
    await seed();
    await page.reload();
    await scan(page, 'budget', walmart('PAPER TOWEL 9.97 X', '9.97'));
    ok((await text(page, '#scOpts')).includes('This looks like a trip you already logged: Walmart'));
    eq(await page.isChecked('[name=scdup][value=skip]'), true);
    await page.check(`[name=scdup][value=${pick}]`);
    ok((await text(page, '#scOpts')).includes('$10.00 → ' + { skip: '$10.00', replace: '$9.97', both: '$19.97' }[pick] + ' of $600.00'), pick);
    await save(page);
    eq((await stored(page)).budget.trips.map((t) => [t.id === 'old' ? 'old' : 'new', t.amount, !!t.items]), want, pick);
  }
}));

test('[scan] fixing lines: yellow goes, a gap warns, the logged trip still equals the total', () => withScan(WEEK(), async (page) => {
  const ls = walmart('MLIK 3.48\nCHOBANI YOG 5.28', '10.00');
  ls[1].conf = 30;
  await scan(page, 'budget', ls);
  eq(await page.$$eval('#scRows .scrow', (l) => l.map((x) => x.classList.contains('unsure'))), [true, false]);
  ok((await text(page, '#scSums')).includes('A line may be missing ($1.24)'));
  await page.fill('#scRows li:nth-child(1) [data-f=name]', 'Whole milk');
  eq([await page.getAttribute('#scRows li:nth-child(1) [data-f=pid]', 'value'), await page.$$eval('#scRows .unsure', (l) => l.length)], ['m', 0]);
  await page.click('#scRows li:nth-child(2) [data-sc=del]');
  await page.click('[data-sc=add]');
  await page.locator('#scRows li:last-child [data-f=name]').fill('Honey');
  await page.locator('#scRows li:last-child [data-f=paid]').fill('6');
  // a new product: added only when asked, and only with a size
  await page.locator('#scRows > li:last-child [data-f=pid]').click();
  await page.click('[data-pick=new]');
  await page.click('[data-sc=save]');
  eq(await text(page, '#scMsg'), 'Enter the pack size for Honey, or untick its price.');
  await page.locator('#scRows li:last-child [data-f=size]').fill('2');
  await save(page);
  const d = await stored(page), h = d.products.find((p) => p.name === 'Honey');
  eq([h.category, h.unit, h.prices.walmart.price, h.prices.walmart.size, h.prices.walmart.unit], ['Condiments', 'lb', 6, 2, 'lb']);
  eq([d.budget.trips[0].amount, d.budget.trips[0].items.map((x) => [x.n, x.a])], [10, [['Whole milk', 3.48], ['Honey', 6], ['Not read from the receipt', 0.52]]]);
}));

test('[scan] a total worked out from the items, not read, says so', () => withScan(WEEK(), async (page) => {
  await scan(page, 'shop', ['A JAM 1.99', 'B JAM 0.99', 'C JAM 0.99', 'BUA OE 3.97'].map((t) => ({ text: t, conf: 95 })));
  eq([await page.locator('#scRows .scrow').count(), await page.inputValue('#scTotal')], [3, '3.97']);
  ok((await text(page, '#scSums')).includes("couldn't be read"), 'the guess is pointed out');
}));

const lines = (t) => t.split('\n').map((x) => ({ text: x, conf: 95 }));
const NEW = `THANK YOU FOR SHOPPING\nAL NOOR MARKET LLC\n12 SAMPLE RD\nBUFFALO, NY 14200\nWHOLE MILK GAL 4.10\nBANANAS\n2.00 lb @ 1 lb /0.70 1.40\nTOTAL 5.50\n${us(day(0))} 14:32:11`;
const names = async (page) => (await stored(page)).stores?.stores?.map((s) => s.name) ?? null;

test('[scan] a new store: asked first, added only on Save, with its prices and the trip', () => withScan(WEEK(), async (page) => {
  await scan(page, 'budget', lines(NEW));
  ok((await text(page, '#scNew')).includes('Is Al Noor Market a new store?'));
  eq([await page.inputValue('#scStore'), await page.inputValue('#scNewName'), await ticks(page)], ['', 'Al Noor Market', [null, null]]);
  await page.click('[data-sc=save]'); // unanswered: nothing is guessed
  eq(await text(page, '#scMsg'), 'Pick the store, or add it as a new one.');
  // the name can be fixed; Cancel after saying yes adds nothing
  await page.fill('#scNewName', 'Al Noor');
  await page.click('[data-sc=addstore]');
  eq([await page.inputValue('#scStore'), await text(page, '#scNew')], ['al-noor', 'Al Noor will be added to your stores when you save.']);
  await page.locator('#scan [data-sc=close]').last().click();
  ok(!(await names(page))?.includes('Al Noor'), 'cancel adds no store');
  await scan(page, 'budget', lines(NEW));
  await page.click('[data-sc=addstore]');
  eq(await ticks(page), [true, true]);
  const done = await save(page);
  ok(done.includes('Al Noor Market added to your stores.') && done.includes('2 prices saved') && done.includes('$5.50 at Al Noor Market logged'), done);
  const d = await stored(page);
  eq((await names(page)).filter((n) => n === 'Al Noor Market').length, 1);
  eq([d.products.find((p) => p.id === 'm').prices['al-noor-market'].price, d.budget.trips.map((t) => t.store)], [4.1, ['al-noor-market']]);
  // the next receipt knows it
  await page.click('[data-sc=close]');
  await scan(page, 'budget', lines(NEW));
  eq([await page.inputValue('#scStore'), await text(page, '#scNew')], ['al-noor-market', '']);
}));

test('[scan] new store: No, one of yours after all, typed in by hand, or one you archived', () => withScan(WEEK(), async (page) => {
  await scan(page, 'budget', lines(NEW));
  await page.click('[data-sc=nostore]');
  eq([await text(page, '#scNew'), await page.inputValue('#scStore')], ['', '']);
  await page.selectOption('#scStore', 'new');
  await page.fill('#scNewName', 'wal mart');
  await page.click('[data-sc=addstore]'); // the name of a store you have picks that one
  eq([await page.inputValue('#scStore'), await page.locator('#scStore option').count()], ['walmart', 7]);
  // changing your mind after yes: the store isn't added
  await page.selectOption('#scStore', 'new');
  await page.fill('#scNewName', 'Aldi');
  await page.click('[data-sc=addstore]');
  await page.selectOption('#scStore', 'walmart');
  await save(page);
  ok(!(await names(page))?.includes('Aldi'));
  await page.click('[data-sc=close]');
  // archived
  await page.evaluate(() => { document.querySelector('[data-st=wegmans] [data-sarch]').click(); });
  await scan(page, 'budget', lines(NEW.replace('AL NOOR MARKET LLC', 'WEGMANS')));
  ok((await text(page, '#scNew')).includes('Use Wegmans again?'));
  await page.click('[data-sc=addstore]');
  ok((await save(page)).includes('Wegmans is compared again.'));
  eq((await stored(page)).stores.stores.find((s) => s.id === 'wegmans').archived, undefined);
}));

test('[scan] picking a product: closest matches first, a search box, and the two other choices always there', () => withScan(WEEK(), async (page) => {
  await scan(page, 'budget', walmart('MILK SOY 3.48\nQQ THING 2.00', '5.48'));
  const row = '#scRows > li:nth-child(1) ', pid = () => page.getAttribute(row + '[data-f=pid]', 'value');
  const shown = () => page.$$eval('#scFindL li', (l) => l.map((x) => x.textContent));
  eq([await pid(), await text(page, row + '[data-f=pid]')], ['new', '+ Add as a new product']);
  await page.click(row + '[data-f=pid]');
  eq(await shown(), ['Not in my Price list', '+ Add as a new product', 'Closest matches', 'Whole milk', 'Everything else, A to Z', 'Bananas', 'Basmati rice', 'Carrots', 'Eggs']);
  await page.fill('#scFind', 'ric');
  eq(await shown(), ['Not in my Price list', '+ Add as a new product', 'Found', 'Basmati rice']);
  await page.fill('#scFind', 'zzzz');
  eq(await shown(), ['Not in my Price list', '+ Add as a new product', 'No product by that name in your Price list']);
  // Escape closes the picker and not the receipt; a second tap and a tap elsewhere close it too
  await page.press('#scFind', 'Escape');
  eq([await page.locator('.scfind').count(), await page.locator('#scan').evaluate((d) => d.open)], [0, true]);
  await page.click(row + '[data-f=pid]');
  await page.click(row + '[data-f=pid]');
  eq(await page.locator('.scfind').count(), 0);
  await page.click(row + '[data-f=pid]');
  await page.click('#scRows > li:nth-child(2) [data-f=pid]');
  eq([await page.locator('.scfind').count(), (await shown())[2]], [1, 'Your products, A to Z']);
  // by keyboard, then by tap
  await page.click(row + '[data-f=pid]');
  await page.fill('#scFind', 'milk');
  for (const k of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter']) await page.press('#scFind', k);
  eq([await pid(), await page.locator('.scfind').count(), await page.evaluate(() => document.activeElement.dataset.f)], ['m', 0, 'pid']);
  await page.click(row + '[data-f=pid]');
  eq(await page.locator('[data-pick=m]').getAttribute('aria-selected'), 'true');
  await page.click('.scfix [data-pick=""]');
  eq(await pid(), '');
}));

test('[scan] Qty: filled in, changes the price of one, and a guess is never ticked', () => withScan(WEEK(), async (page) => {
  await scan(page, 'budget', walmart('GV WHL MLK GAL\n2 AT 1 FOR 3.60 7.20\n2 EGGS 18CT 10.00\nBANANAS\n2.00 lb @ 1 lb /0.70 1.40\nBASMATI RICE 10LB 23.00', '41.60'));
  const row = (n) => '#scRows > li:nth-child(' + n + ') ', qty = (n) => page.inputValue(row(n) + '[data-f=qty]'), each = (n) => text(page, row(n) + '.scqty .mut');
  eq([await qty(1), await each(1), await qty(2), await each(2), await qty(3), await each(3), await qty(4), await each(4)], ['2', '$3.60 each', '2', '$5.00 each', '2', 'lb · $0.70 per lb', '1', '']);
  eq(await ticks(page), [true, false, true, true]);
  ok((await text(page, row(2))).includes('Did you buy 2? Check the Qty'));
  eq(await page.$$eval('#scRows > li', (l) => l.map((x) => x.classList.contains('unsure'))), [false, true, false, false]);
  // typing keeps the field, clears the yellow and starts the tick over
  await page.fill(row(2) + '[data-f=qty]', '2');
  await page.fill(row(4) + '[data-f=qty]', '2');
  eq([await each(4), await ticks(page), await page.evaluate(() => document.activeElement.dataset.f), await page.$$eval('#scRows .unsure', (l) => l.length)], ['$11.50 each', [true, true, true, true], 'qty', 0]);
  await page.fill(row(2) + '[data-f=qty]', ''); // empty counts as one
  eq(await each(2), '');
  await page.fill(row(2) + '[data-f=qty]', '2');
  await save(page);
  const d = await stored(page), at = (id) => { const x = d.products.find((p) => p.id === id); return [x.prices.walmart, ...(x.more?.walmart || [])].map((e) => [e.price, e.size, e.unit]); };
  eq([at('m'), at('r')], [[[3.6, 1, 'gal']], [[11.5, 10, 'lb']]]);
  ok(at('e').some((e) => e[0] === 5), JSON.stringify(at('e')));
  eq([d.budget.trips[0].amount, d.budget.trips[0].items.map((x) => x.a)], [41.6, [7.2, 10, 1.4, 23]]);
}));

test('[scan] eggs at a new store: saved for the box, whatever way the receipt writes it', () => withScan(WEEK(), async (page) => {
  for (const [line, qty, size, unit, sure = true] of [['EGGS 12CT 3.25', '1', '1', 'dozen'], ['2 @ 3.25\nEGGS 12CT 6.50', '2', '1', 'dozen'], ['EGGS DOZEN 3.25', '1', '1', 'dozen'], ['EGGS 3.25', '1', '1', 'dozen', false], ['EGGS 18CT 3.25', '1', '1', 'box of 18']]) {
    await scan(page, 'budget', lines('AL NOOR MARKET\n' + line + '\nTOTAL 6.50'));
    await page.click('[data-sc=addstore]');
    eq([await page.inputValue('[data-f=qty]'), await page.inputValue('[data-f=size]'), await page.inputValue('[data-f=su]'), await ticks(page)], [qty, size, unit, [sure]], line); // no number of eggs on it: asked, not assumed
    ok((await text(page, '.scsize span:first-child')).includes('$3.25 for'), line);
    if (line !== 'EGGS 18CT 3.25') await page.click('#scClose');
  }
  await save(page);
  const e = (await stored(page)).products.find((p) => p.id === 'e').prices['al-noor-market'];
  eq([e.price, e.size, e.unit], [3.25, 1, 'box of 18']);
}));

test('[scan] a size that is not on the receipt is asked once, then remembered', () => withScan(WEEK(), async (page) => {
  await scan(page, 'budget', walmart('GV SOUR CREAM 007874200001 F 2.18 N', '2.18'));
  eq([await page.inputValue('[data-f=size]'), await page.inputValue('[data-f=su]'), await ticks(page)], ['16', 'oz', [false]]);
  ok((await text(page, '.scask')).startsWith("Is it 16 oz? The receipt doesn't say."), await text(page, '.scask'));
  await page.fill('[data-f=size]', '24');
  await page.press('[data-f=size]', 'Tab');
  eq(await ticks(page), [true]);
  await save(page);
  const e = (await stored(page)).products.find((p) => p.name === 'Sour cream').prices.walmart;
  eq([e.price, e.size, e.unit], [2.18, 24, 'oz']);
  await page.click('#scBody [data-sc=close]');
  // much dearer than last time, but the same item number: the same tub
  await scan(page, 'budget', walmart('GV SOUR CREAM 007874200001 F 3.98 N', '3.98'));
  eq([await page.inputValue('[data-f=size]'), await page.inputValue('[data-f=su]'), await ticks(page), await page.locator('.scask').count()], ['24', 'oz', [true], 0]);
}));

test('[scan] a price per lb that cannot be right is not ticked, and says why', () => withScan(WEEK(), async (page) => {
  await scan(page, 'budget', walmart('BASMATI RICE 1OZ 11.50 N', '11.50'));
  eq(await ticks(page), [false]);
  ok((await text(page, '.scask')).includes("isn't a usual price for Basmati rice"), await text(page, '.scask'));
}));

test('[scan] an unchanged price takes the date of the receipt, and never an older one', () => withScan(WEEK(), async (page) => {
  const at = (n) => page.evaluate((at) => { const d = JSON.parse(localStorage.getItem('gco-v1')); Object.assign(d.products[1].prices.walmart, { at, ts: at }); localStorage.setItem('gco-v1', JSON.stringify(d)); }, day(n));
  const seen = async () => { const p = (await stored(page)).products.find((x) => x.id === 'b'); return [p.prices.walmart.price, p.prices.walmart.at, (p.hist?.walmart || []).length]; };
  await at(-30);
  await page.reload();
  await scan(page, 'budget', walmart('BANANAS\n2.00 lb @ 1 lb /0.60 1.20 N', '1.20', day(-3)));
  ok((await text(page, '#scRows')).includes('Same as your Price list'));
  ok((await save(page)).includes('1 price unchanged, now dated'));
  eq(await seen(), [0.6, day(-3), 0]);
  await page.click('#scBody [data-sc=close]');
  await scan(page, 'budget', walmart('BANANAS\n2.00 lb @ 1 lb /0.60 1.20 N', '1.20', day(-9)));
  ok(!(await save(page)).includes('unchanged'));
  eq(await seen(), [0.6, day(-3), 0]);
}));

test('[scan] unreadable photo: shown with Type it in; closing saves nothing and forgets the photo', () => withScan(WEEK(), async (page) => {
  await scan(page, 'budget', null); // the first one only turns automatic saving off
  await page.click('#scClose');
  const before = JSON.stringify(await stored(page));
  await scan(page, 'budget', null);
  eq([await text(page, '#scT'), await page.locator('#scBody img.scphoto').count()], ["Couldn't read this receipt", 1]);
  const src = await page.getAttribute('#scBody img.scphoto', 'src');
  await page.click('[data-sc=type]');
  eq([await text(page, '#scT'), await page.inputValue('#scStore'), await page.locator('#scRows li').count()], ['Type in your receipt', '', 1]);
  await page.fill('#scRows [data-f=paid]', '4');
  await page.click('[data-sc=save]');
  eq(await text(page, '#scMsg'), 'Pick the store.');
  await page.evaluate(() => { const f = URL.revokeObjectURL; window.gone = []; URL.revokeObjectURL = (u) => (window.gone.push(u), f.call(URL, u)); });
  await page.click('#scClose');
  await page.waitForFunction(() => window.gone.length);
  eq([JSON.stringify(await stored(page)), await page.evaluate(() => window.gone)], [before, [src]]);
}));

test('[scan] phone: the bar stays on top of a long list with the store name under it, at every text size', () => withScan({
  products: Array.from({ length: 30 }, (_, i) => P('p' + i, 'Item ' + i, 'Dairy', 'each', { [i % 2 ? 'walmart' : 'wegmans']: [2, 1, 'each'] })),
  list: { items: Array.from({ length: 30 }, (_, i) => ({ id: 'p' + i, qty: 1 })) },
}, async (page) => {
  for (const fs of ['1', '1.3']) {
    await page.evaluate((v) => localStorage.setItem('grocial-display', JSON.stringify({ fs: v, bs: v === '1' ? '1' : '1.4' })), fs);
    await page.reload();
    await page.click('#t-shop');
    await page.evaluate(() => window.scrollTo(0, document.querySelector('.shop').getBoundingClientRect().top + scrollY + 500));
    await page.waitForTimeout(150);
    const b = await page.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return { top: r('#shopBar').top, end: r('#shopBar').bottom, h: r('.shop h2').top, over: document.documentElement.scrollWidth - innerWidth, btn: r('#shopBar button').right }; });
    ok(Math.abs(b.top) < 1 && Math.abs(b.end - b.h) < 1.5 && b.over <= 0 && b.btn <= 390, fs + ' ' + JSON.stringify(b));
  }
  await page.locator('[data-tick]').nth(5).check();
  eq(await text(page, '#shopProg'), '1 of 30 items in your cart.');
  await page.click('#shopBar [data-scan]');
  const box = await page.locator('#scan').boundingBox();
  ok(box.x >= 0 && box.x + box.width <= 390, JSON.stringify(box));
}, { viewport: { width: 390, height: 844 }, context: { isMobile: true, hasTouch: true } }));

test('[scan] the same new product on two lines is one product with one price', () => withScan(WEEK(), async (page) => {
  await scan(page, 'budget', walmart('AVOCADO 0.98 F\nAVOCADO 0.98 F', '1.96'));
  for (const i of [0, 1]) { const r = page.locator('#scRows .scrow').nth(i); await r.locator('.scpid').click(); await r.locator('[data-pick=new]').click(); }
  const done = await save(page);
  ok(done.includes('1 price saved'), done);
  const a = (await stored(page)).products.filter((p) => p.name === 'Avocados');
  eq([a.length, a[0].prices.walmart.price, a[0].more, a[0].hist.walmart.length], [1, 0.98, undefined, 1]);
}));

test('[scan] bought for the first time: added under its common name with the variety, another variety keeps its own price', () => withScan(WEEK(), async (page) => {
  await scan(page, 'budget', walmart('GALA APPLES 3LB 3.99 F\nHNYCRSP APPLES 3LB 5.99 F\nQQ THING 2.00', '11.98'));
  const row = (i) => '#scRows > li:nth-child(' + i + ') ';
  eq([await page.inputValue(row(1) + '[data-f=nuName]'), await page.inputValue(row(1) + '[data-f=kind]'), await page.inputValue(row(2) + '[data-f=kind]')], ['Apples', 'Gala', 'Honeycrisp']);
  eq([await text(page, row(3) + '[data-f=pid]'), await page.locator(row(3) + '[data-f=nuName]').count()], ['Not in my Price list', 0]); // no idea what it is: left to you
  await page.click(row(3) + '[data-sc=addnew]');
  eq(await page.inputValue(row(3) + '[data-f=nuName]'), 'Qq thing');
  await save(page);
  const a = (await stored(page)).products.filter((p) => p.name === 'Apples');
  eq([a.length, a[0].category, a[0].prices.walmart.label, a[0].prices.walmart.price, a[0].more.walmart.map((e) => [e.label, e.price])], [1, 'Fruits', 'Gala', 3.99, [['Honeycrisp', 5.99]]]);
  // the next receipt fills it in, and each price is compared with its own variety's
  await page.click('[data-sc=again]').catch(() => {});
  await page.reload();
  await scan(page, 'budget', walmart('HNYCRSP APPLES 3LB 6.49 F', '6.49'));
  eq(await page.getAttribute(row(1) + '[data-f=pid]', 'value'), a[0].id);
  ok((await text(page, row(1))).includes('Was $5.99, now $6.49'), await text(page, row(1)));
}));

test('[scan] a new product can be given another name and variety before it is saved', () => withScan(WEEK(), async (page) => {
  await scan(page, 'budget', walmart('AVOCADO 0.98 F', '0.98'));
  await page.fill('[data-f=nuName]', 'Olive oil'); // compared by the ounce, so it asks for the bottle's size
  await page.press('[data-f=nuName]', 'Tab');
  await page.waitForSelector('[data-f=save]:not(:checked)');
  await page.fill('[data-f=nuName]', 'Green avocado');
  await page.press('[data-f=nuName]', 'Tab');
  await page.waitForSelector('[data-f=save]:checked');
  await page.fill('[data-f=kind]', 'Hass');
  await save(page);
  const p = (await stored(page)).products.find((x) => x.name === 'Green avocado');
  eq([p.prices.walmart.price, p.prices.walmart.label], [0.98, 'Hass']);
}));

test('[match] choose: one of yours when both ways agree, something new under its common name, and flavors only offered', () => {
  const { choose } = require('../js/receipt');
  const P = ['Milk', 'Dates', 'Water', 'Cheese', 'Butter'].map((n) => ({ id: n, names: [n] }));
  const m = (n) => { const x = choose(n, P); return x.id ? x.id + (x.sure ? '' : '?') : '+' + x.add.name + (x.add.clear ? '' : '?'); };
  eq(['TERRA DATES', 'COCONUT WATER', 'P BUTTER', 'CHEDDAR SLCS', 'KS WATR500', 'CRUSH GRAPE', 'BNTY SAS TOWELS', 'RUCK SACK'].map(m), ['Dates', '+Coconut water', '+Peanut butter', 'Cheese', 'Water', '+Soda', '+Paper towels', '+Ruck sack?']);
});

test('[match] a missing space, the plural of a fruit, brands and French or Spanish words', () => {
  const { commonName } = require('../js/receipt');
  const m = (n) => { const x = commonName(n); return x.name + (x.known && x.clear ? '' : '?'); };
  eq(['BUTTERYBREAD', '57554BLUEBERRIES', 'WLKRS SHORTBREAD', 'CORNBREAD'].map(m), ['Bread', 'Blueberries', 'Shortbread cookies', 'Cornbread']);
  eq(['DRSCL OG STRAWBERRIES', 'DRSCL STRAWBERRY', 'FANTA GRAPE'].map(m), ['Strawberries', 'Strawberries?', 'Soda']); // one of them may be a flavor
  eq(['CORONA EXTRA 12PK', 'SNICKERS', 'SNICKERS ICE CREAM', 'TIDY CATS'].map(m), ['Beer', 'Candy', 'Ice cream', 'Cat litter']);
  eq(['POULET HACHE', 'CEBOLLA BLANCA', 'PAIN RELIEVER'].map(m), ['Chicken?', 'Onions?', 'Pain reliever']);
});

test('[parse] a price without its name, or a name without its price', () => {
  const p = (t) => { const r = parseReceipt(t.split('\n')); return [r.items.map((x) => [x.name, x.qty, x.paid]), r.tax, r.total]; };
  // a pen went over one price: it's what the total is short of
  eq(p('E 284601 KS ALMONDS 12.99\nE 61576 SWEET POTATO\nE 47825 GREEN GRAPES 7.89\nE 44004 KS TORTILLA 4.99\nSUBTOTAL 30.86\nTAX 1.00\nTOTAL 31.86')[0][1], ['SWEET POTATO', 1, 4.99]);
  // a thumb is over "VISA": the price as big as everything above it isn't an item
  eq(p('Whole Milk 2.89 FB\nKetchup 1.59 FB\nSalt 0.29 FB\nPears 3.79 FB\n8.70').slice(1), [0.14, 8.7]);
  eq(p('WINE\nwas 9.49 now 5.50 N\nCAB STEAK 3.09 F\nTOTAL 8.59')[0], [['WINE', 1, 5.5], ['CAB STEAK', 1, 3.09]]);
  eq(p('LFWY FARMER CHEESE\n2 $5.49 ea $10.98 FT\nDRSCL STRAWBERRIES\n@ 2 for $7.00 $3.50 FT\nBROC CROWNS\n1.03 lb 1 lb /1.88 1.94 N')[0], [['LFWY FARMER CHEESE', 2, 10.98], ['DRSCL STRAWBERRIES', 1, 3.5], ['BROC CROWNS', 1.03, 1.94]]);
});

test('[match] plain salt is Salt; a kind of salt is asked about; another kind of rice is not', () => {
  const m = (n, ...names) => { const x = matchItem(n, names.map((y) => ({ id: y, names: [y] }))); return x && [x.id, x.sure]; };
  for (const n of ['PLAIN SALT', 'IODIZED SALT 26OZ', 'TABLE SALT']) eq(m(n, 'Garlic salt', 'Salt'), ['Salt', true], n);
  eq(m('IODIZED SALT', 'Salt', 'Iodized salt'), ['Iodized salt', true]);
  eq(m('PLAIN SALT', 'Iodized salt'), ['Iodized salt', true]);
  eq(m('PLAIN SALT', 'Pink salt'), ['Pink salt', false]);
  eq(m('BROWN RICE', 'Basmati rice'), null);
  eq(m('WHOLE WHEAT', 'Whole milk'), null);
});

test('[scan] iPhone: the form never moves sideways, and each item is its own card', () => withScan(WEEK(), async (page) => {
  await scan(page, 'budget', walmart('PLAIN SALT 0.98\nHIMALAYANPINKROCKSALTEXTRAFINEGROUND 4.98\n' + TRIP, '36.68'));
  // an iPhone's date box is wider than its column
  await page.addStyleTag({ content: '#scDate { width: 260px; max-width: none }' });
  const r = await page.evaluate(() => {
    const d = document.querySelector('#scan'), c = getComputedStyle(d), li = [...document.querySelectorAll('.scrow')].map((x) => x.getBoundingClientRect());
    return [c.overflowX, c.touchAction, li.slice(1).every((b, i) => b.top - li[i].bottom >= 10), li.every((b) => b.right <= d.getBoundingClientRect().right)];
  });
  eq(r, ['hidden', 'pan-y pinch-zoom', true, true]);
}, { viewport: { width: 393, height: 852 }, context: { isMobile: true, hasTouch: true } }));

test('[parse] Wegmans: a club discount with a tax flag comes off, the balance is the total, the slogan names the store', () => {
  const r = parse('1315 MAIN STREET\n07/09/26 OP# 426758\nWEG MILK-1 % L/F 3.27 F\nSC 25817 WEG MILK-1 % L/F 1.28-F\nBLACKBERRIES 6 OZ 4 49 F\nWB VIT D MILK 339 F\nTAX 0.00\nsxxe BALANCE 9 87\nEvery day you get cur best!');
  eq(short(r), [['WEG MILK-1 % L/F', 1, 'each', 3.27, 1.28, ''], ['BLACKBERRIES 6 OZ', 1, 'each', 4.49, 0, '?'], ['WB VIT D MILK', 1, 'each', 3.39, 0, '?']]);
  eq([r.store, r.total, r.diff], ['wegmans', 9.87, 0]);
});

test('[parse] Wegmans: a lost @ above the item is a count or a weight, never an item of its own', () => {
  eq(short(parse('28 1.00\nWEG PASTA 2.00 F\n38 5/4 00\nLIMES 2.40 F\n1.86 lb 8079 /lb\nRED BANANAS 1.47 F\nBALANCE 5.87')),
    [['WEG PASTA', 2, 'each', 2, 0, ''], ['LIMES', 3, 'each', 2.4, 0, ''], ['RED BANANAS', 1.86, 'lb', 1.47, 0, '']]);
});

test('[parse] Walmart: a voided item goes, TAX1 is tax, a flag O touching the price, a cereal called Total', () => {
  const r = parse('PEANUT BUTTR 005160026499 F 4.54 O\nDEPOSIT FEE 060538899422 F 0.050\nTOTAL 03 001600027484 F 3.54 N\nPEANUT BUTTR 005160026499 F 4.54 O\n** VOIDED ENTRY **\nPEANUT BUTTR 005160026499 F 4.54-Y\nBANANAS 000000004011KI 1.98 N\nSUBTOTAL 10.11\nTAX1 7.7500 % 0.31\nTOTAL 10.42');
  eq(r.items.map((x) => [x.name, x.code, x.paid]), [['PEANUT BUTTR', '005160026499', 4.54], ['TOTAL 03', '001600027484', 3.54], ['BANANAS', '4011', 1.98]]);
  eq([r.tax, r.total, r.diff], [0.36, 10.42, 0]); // a deposit isn't a product
});

test('[parse] Costco: the numbers in front of the names go, money off belongs to the item with that number', () => {
  const r = parse('E 18010 LAMB RB RCK 20.57\nE 45510 DAWN PLATINM 12.39\nE 77053 GRAPE TOMATO 7.99\n0000325310 / 45510 2.40-\nTPD/18010 3.00-\nSUBTOTAL 35.55\nTAX 0.00\n**** TOTAL 35.55');
  eq(short(r).map((x) => [x[0], x[3], x[4]]), [['LAMB RB RCK', 20.57, 3], ['DAWN PLATINM', 12.39, 2.4], ['GRAPE TOMATO', 7.99, 0]]);
  eq(r.diff, 0);
});

test('[parse] savings and regular prices are not items; a coupon without its minus comes off; Whole Foods fees are tax', () => {
  let r = parse('SODA 1.67 B\nSC KROGER SAVINGS 0.82\nTIDE OXI $11.99\nRegular Price $11.99\nMFR COUPON $2.00\nTOTAL 11.66');
  eq([r.items.map((x) => [x.name, x.paid]), r.diff], [[['SODA', 1.67], ['TIDE OXI', 9.99]], 0]);
  r = parse('BANZA WAFFLES $6.49 FT\n*Sale* $4.99 -$1.50\nSubtotal: $6.49\nTotal Savings: -$1.50\nNet Sales: $4.99\nOVRLND GIF: 1.00% $0.05\nTax: 4.60% $0.23\nTotal: $5.27');
  eq([r.items.map((x) => [x.price, x.off]), r.tax, r.diff], [[[6.49, 1.5]], 0.28, 0]);
});

test('[parse] "WHOLE MILK" is not Whole Foods, and Sam\'s Club is not Walmart', () => {
  const st = [...stores, { id: 'wf', n: 'Whole Foods' }, { id: 'sams', n: "Sam's Club" }];
  eq(parseReceipt(['ALDI', 'Your cashier today was Barbara', 'Whole Milk 2.89 FB'], { stores: st }).store, st.find((s) => /aldi/i.test(s.n))?.id ?? null);
  eq(parseReceipt(['CLUB MANAGER ROBERT', 'EGGS 5.00', 'TOTAL 5.00', 'TC# 7147 2780 9761 9995'], { stores: st }).store, 'sams');
});

test('[match] store brands and short forms: filled in when it can only be that, asked or left alone when not', () => {
  const names = ['Milk', 'Eggs', 'Chicken', 'Cheddar cheese', 'Cheese', 'Butter', 'Peanut butter', 'Tomatoes', 'Onions', 'Grapes', 'Bell pepper', 'Potatoes', 'Coffee', 'Bread'],
    ps = names.map((n) => ({ id: n, names: [n] }));
  const m = (n, code) => { const r = matchItem(n, ps, code); return r ? r.id + (r.sure ? '' : '?') : null; };
  eq(['WB VIT D MILK', 'WEG SHARP CHED SHR', 'WEG COFFEE FAM PK', 'WEG LG AA EGGS 18P', 'CKN TENDERLO', 'CRMY PNT BTR', 'RED SDLS GRAPES', 'PEPPER GREEN', 'TOMATO RED PLUM', '3 YLW ONION', 'Bnlss Chkn Breasts', 'KRO FLOUR'].map((n) => m(n)),
    ['Milk', 'Cheddar cheese', 'Coffee', 'Eggs', 'Chicken', 'Peanut butter', 'Grapes', 'Bell pepper', 'Tomatoes', 'Onions', 'Chicken', null]);
  // another product with the same word in it
  eq(['COCONUT MILK', 'CHKN NOODLE SOUP', 'GARLIC BREAD', 'SOUR CREAM', 'EGG ROLLS', 'PRAWN CRACKERS', 'SWT POTATO', 'GRAPE JELLY', 'CHEEZE IT CRACKER'].map((n) => m(n)), [null, null, null, null, null, null, null, null, null]);
  eq(matchItem('SIMPLY LEMON', [{ id: 'Lemons', names: ['Lemons'] }]), null); // lemonade
  // the number on the sticker says it when the name can't
  eq([m('XQ ZZRT', '4011'), m('T0NATQ', '4664'), m('YLW', '94093')], [null, 'Tomatoes', 'Onions']);
});

test('[match] another kind is never filled in: 2% is not whole milk, thighs are not breasts, green is not red', () => {
  const m = (n, ...ns) => { const x = matchItem(n, ns.map((y) => ({ id: y, names: [y] }))); return x && [x.id, x.sure]; };
  eq(m('GV 2% MLK', 'Whole milk'), null);
  eq(m('GV WHL MLK', '2% milk'), null);
  eq(m('MILK GAL', '2% milk'), ['2% milk', false]);
  eq(m('GV 2% MLK', 'Whole milk', '2% milk'), ['2% milk', true]);
  eq(m('CKN THIGH BNLS', 'Chicken breast'), null);
  eq(m('GREEN ONIONS', 'Red onions'), null);
  eq(m('WB VIT D MILK', 'Whole milk'), ['Whole milk', true]);
});

test('[scan] a product you pick for a name is filled in on the next receipt, by its name or its item number', () => withScan(WEEK(), async (page) => {
  const T = (l) => walmart(l + '\nBANANAS 1.40', '6.40');
  const names = () => page.$$eval('#scRows .scpid span', (e) => e.map((x) => x.textContent));
  await scan(page, 'budget', T('ZQX DRY GDS 007874235186 5.00 N'));
  eq(await names(), ['Not in my Price list', 'Bananas']);
  await page.click('#scRows li:nth-child(1) .scpid');
  await page.click('#scf-r');
  await save(page);
  await page.click('[data-sc=close]');
  await page.reload(); // it's kept
  await scan(page, 'budget', T('ZQX DRY GDS 5.00 N')); // the same name
  eq(await names(), ['Basmati rice', 'Bananas']);
  ok((await text(page, '#scRows li:nth-child(1)')).includes('you picked this last time'));
  await page.click('#scClose');
  await scan(page, 'budget', T('ZOX BRY 6DS 007874235186 5.00 N')); // misread, but the number is right
  eq(await names(), ['Basmati rice', 'Bananas']);
  // changed your mind: the newest choice wins, and "Not in my Price list" stays blank
  await page.click('#scRows li:nth-child(1) .scpid');
  await page.click('#scf-none');
  await save(page);
  await page.click('[data-sc=close]');
  await scan(page, 'budget', T('ZQX DRY GDS 007874235186 5.00 N'));
  eq(await names(), ['Not in my Price list', 'Bananas']);
}));

test('[parse] two price columns: "You Pay" counts, a deposit is not an item, savings lines go', () => {
  const r = parse('SAFEWAY\nPrice You Pay\nGROCERY\n2 @ LUCERNE MILK 7.98 5.98 S\nMember Savings -2.00\nCHEDDAR CHEESE 4.99 4.99 S\nCA REDEMP VAL 0.10 0.10\nTAX 0.00\n**** BALANCE 11.07');
  eq(r.items.map((x) => [x.name, x.qty, x.paid ?? x.price]), [['LUCERNE MILK', 2, 5.98], ['CHEDDAR CHEESE', 1, 4.99]]);
  eq([r.total, r.diff], [11.07, 0]);
});

test('[parse] an order from a store\'s website, and pounds without "lb"', () => {
  let r = parse('LEMONS $0.69 Qty: 3 $2.07\nCARROTS $1.50 Qty: 1 $1.50\nTotal $3.57');
  eq([r.items.map((x) => [x.name, x.qty, x.price]), r.diff], [[['LEMONS', 3, 2.07], ['CARROTS', 1, 1.5]], 0]);
});

test('[match] what a product is made of or packed in does not name it', () => {
  const { commonName } = require('../js/receipt');
  const m = (n) => { const x = commonName(n); return x.name + (x.known && x.clear ? '' : '?'); };
  eq(['BR WHP SALT BUTTER', 'BKD BEANS IN TOMATO', 'SMOKED OYSTERS IN OLIVE', 'SIMPLY GRAPE', 'CHICKEN GYOZA', 'GRANOLA BAR CHOC', 'PRETZEL ALMOND BUTTER'].map(m), ['Butter', 'Baked beans', 'Oysters', 'Juice', 'Dumplings', 'Granola bars', 'Pretzels']);
  // letters that fit exactly one word are filled out; "ORIG" stays original
  eq(['SM ORG BLUEB', 'TUSC OLV OIL'].map(m), ['Blueberries', 'Olive oil']);
});

test('[match] "FOCACCIA ROASTED TOMATO" is not a tomato, and a brand can name a product', () => {
  const { commonName } = require('../js/receipt');
  const m = (n) => { const x = commonName(n); return x.name + (x.known && x.clear ? '' : '?'); };
  eq(['FOCACCIA ROASTED TOMATO', 'SRBB GNOCCHI POTAT', 'MOZZ STICKS', 'A2YOGURT', 'SUNMAID RSN', 'CHEERIOS'].map(m), ['Focaccia bread', 'Gnocchi', 'Mozzarella sticks', 'Yogurt', 'Raisins', 'Cereal']);
});

test('[parse] Trader Joe\'s "2 0 $4.49" is 2 at 4.49, and a deposit in the subtotal is not added again', () => {
  let r = parse("TRADER JOE'S\nMILK LACTOSE FREE HG LF $3.99\nBURRITO BREAKFAST CHICKE $8.98\n2 0 $4.49\nBottle Deposit $0.10\n2 0 $0.05\nBalance to pay $13.07\nVISA $13.07");
  eq([r.items.map((x) => [x.name, x.qty]), r.diff], [[['MILK LACTOSE FREE HG LF', 1], ['BURRITO BREAKFAST CHICKE', 2]], 0]);
  r = parse('COSTCO\nWHOLESALE\nE 1465518 SUJA GINGER 12.99\nE 0600000 CA REDEMP VA 0.30\nE 879104 SOURDOUGH 8.39\nSUBTOTAL 21.68\nTAX 0.00');
  eq([r.items.length, r.total, r.diff], [2, 21.68, 0]);
});

test('[parse] "FS" and "SCL" in front of names go, weights and numbers bought stay, and the item count is checked', () => {
  const { choose } = require('../js/receipt');
  const text = (n) => 'ZUBAIDAH SUPERMARKET\nItem Count: 7\nSCL FS TOMATO PLUM $4.36\n1.75 ib @ $2.49/1b\n1 FS SHEZAN MANGO DRINK 250 $3.49\nFS BUTTERBUN/ CREAMBUN $5.99\n' + n + 'FS MILKA $3.99\n1 FS OLIPS MIST $0.99\nFS CUT MEAT $12.40\n1 FS ONION TOLB YELLOW $2.99\nSubtotal $34.21\nGRAND TOTAL $34.21\nCredit $34.21';
  let r = parse(text(''));
  eq(r.items.map((x) => [x.name, x.qty, x.price]), [['TOMATO PLUM', 1.75, 4.36], ['SHEZAN MANGO DRINK 250', 1, 3.49], ['BUTTERBUN/ CREAMBUN', 1, 5.99], ['MILKA', 1, 3.99], ['OLIPS MIST', 1, 0.99], ['CUT MEAT', 1, 12.4], ['ONION 10LB YELLOW', 1, 2.99]]);
  eq([r.total, r.diff, r.items.some((x) => x.unsure)], [34.21, 0, false]);
  eq(r.items.map((x) => { const { add } = choose(x.name, []); return add.name + (add.kind ? ' ' + add.kind : '') + (add.clear ? '' : '?'); }), ['Tomatoes Plum', 'Mango drink', 'Buns', 'Chocolate', 'Candy', 'Meat?', 'Onions Yellow']);
  eq(parse(text('2 ')).items[3].qty, 2);
  r = parse(text('').replace('Count: 7', 'Count: 8'));
  eq(r.items[3].unsure, true);
});

test('[match] "CUT MEAT" does not say which meat; "LUNCH MEAT" and "GOAT MEAT" do', () => {
  const { anyMeat, choose } = require('../js/receipt');
  eq(['CUT MEAT', 'HALAL MEAT', 'MEAT W/BONE', 'FRESH MEAT CUT', 'MEAT', 'GOAT MEAT', 'LUNCH MEAT', 'BEEF STEW MEAT', 'MEATBALLS', 'MEAT LOVERS PIZZA', 'CRAB MEAT'].map(anyMeat), [true, true, true, true, true, false, false, false, false, false, false]);
  eq(choose('CUT MEAT', [{ id: 'b', names: ['Beef', 'Meat'] }]).id, null);
});

test('[scan] "CUT MEAT" asks which meat every time, line by line, and is not remembered', () => withScan({ ...WEEK(), products: [...WEEK().products, P('g', 'Goat', 'Meats', 'lb', {})] }, async (page) => {
  const T = walmart('CUT MEAT 12.40 N\nCUT MEAT 6.00 N\nBANANAS 1.40', '19.80');
  const names = () => page.$$eval('#scRows .scpid span', (e) => e.map((x) => x.textContent));
  await scan(page, 'budget', T);
  eq(await names(), ['Not in my Price list', 'Not in my Price list', 'Bananas']);
  ok((await text(page, '#scRows li:nth-child(1)')).includes('Which meat is it?'));
  await page.click('#scRows li:nth-child(1) [data-meat=Goat]');
  await page.click('#scRows li:nth-child(2) [data-meat=Chicken]');
  eq((await names())[0], 'Goat');
  eq(await page.inputValue('#scRows li:nth-child(2) [data-f=nuName]'), 'Chicken');
  await save(page);
  await page.click('[data-sc=close]');
  const kept = await page.evaluate(() => JSON.stringify(localStorage));
  ok(!/CUT MEAT/.test(kept), 'nothing is kept for CUT MEAT');
  ok(/Chicken/.test(kept), 'the budget says what it was');
  await scan(page, 'budget', T);
  eq(await names(), ['Not in my Price list', 'Not in my Price list', 'Bananas']);
  eq(await page.$$eval('#scRows .scmeat', (e) => e.length), 2);
}));

test('[match] South Asian groceries, and what "PIZZA" and "CURRY" are only part of', () => {
  const { choose } = require('../js/receipt');
  const P = [['c', 'Cheese'], ['p', 'Pasta'], ['r', 'Rice'], ['k', 'Okra']].map(([id, n]) => ({ id, names: [n] }));
  const m = (n) => { const c = choose(n, P); return c.sure ? c.id : c.add.name + (c.add.known && c.add.clear ? '' : '?'); };
  eq(['SWAD SOYA WADI 400G', 'DEEP RIBON PAKODI 20', 'KOHINOOR EXTAR FINE', 'ASHOKA SHREDDED COCO', 'DEEP ALOO PARATHA 38', 'CURRY LEAVES', 'BHINDI', 'GOAT CURRY CUT'].map(m), ['Soya chunks', 'Pakoda', 'r', 'Shredded coconut', 'Aloo paratha', 'Curry leaves', 'k', 'Goat']);
  eq(['PILLS PIZZA CRUST', 'WB SHREDDED PIZZA', 'DECECCO ANGEL HAIR', 'KIWI FRUIT', 'WB VANILLA', 'WB VANILLA EXTRACT'].map(m), ['Pizza crust', 'c', 'p', 'Kiwis', 'Ice cream?', 'Vanilla extract']);
});

test('[parse] the same letter after every name is not part of it, a weight under its item, and bag charges', () => {
  let r = parse('Spresh\nSWAD SOYA WADI 400G W $3.99 F\nASHOKA SHREDDED COCO $4.49 F\nGREEN CHILLI SMALL W\n0.36 1b @ $3.99/ 1b $1.44 F\nCURRY LEAVES W $1.00 F\nSQUASH W\n1.61 1b @ $3.49/ 1b $5.62 F\nBALANCE DUE $16.54\nDebit Card $16.54');
  eq(r.items.map((x) => [x.name, x.qty, x.unit]), [['SWAD SOYA WADI 400G', 1, 'each'], ['ASHOKA SHREDDED COCO', 1, 'each'], ['GREEN CHILLI SMALL', 0.36, 'lb'], ['CURRY LEAVES', 1, 'each'], ['SQUASH', 1.61, 'lb']]);
  eq([r.total, r.diff], [16.54, 0]);
  r = parse('Wegmans\n5# WHITE POTATO 3.99 F\n1.26 1b @ 2.49 /1b\nPEPPER GREEN 3.14 F\n2 @ 0.99\nCILANTRO BUNCH 1.98 F\nCHKOUT BAG CHARGE 0.05 T\nTAX 0.73\n**** BALANCE 9.89');
  eq([r.items.map((x) => x.qty), r.tax, r.diff], [[1, 1.26, 2], 0.78, 0]);
});

test('[match] chips go by their brand as the variety, and Spresh is known by the line under its logo', () => {
  const { choose } = require('../js/receipt');
  const m = (n, names) => { const c = choose(n, names.map((x) => ({ id: x, names: [x] }))); return [c.id || c.add.name, c.sure || (c.add.known && c.add.clear), c.add.kind]; };
  eq(m('LAYS MAGIC MASALA', ['Chips']), ['Chips', true, "Lay's"]);
  eq(m('KURKURE MASALA MUNCH W', ['Chips']), ['Chips', true, 'Kurkure']);
  eq(m('KURKURE MASALA MUNCH W', ['Milk']), ['Chips', true, 'Kurkure']);
  eq(m('WEG POTATO CHIPS', ['Chips']), ['Chips', true, '']);
  const shop = [...stores, { id: 'spresh', n: 'Spresh' }];
  for (const top of ['Bpy and insh Bzar', 'Bpiy and Frash Baar', '(716) 836-0200']) {
    const at = (list) => parseReceipt([top, 'THANK YOU FOR SHOPPING WITH US', 'LAYS MAGIC MASALA $0.99 F', 'BALANCE DUE $0.99'], { stores: list, today: '2026-12-28' });
    eq([at(shop).store, at(stores).storeName], ['spresh', 'Spresh'], top);
  }
  eq(parseReceipt(['Rice and Fish Bar', 'LAYS MAGIC MASALA $0.99 F', 'BALANCE DUE $0.99'], { stores: shop, today: '2026-12-28' }).store, null);
});

test('[match] soda, flowers, pav bhaji and the kind of cheese', () => {
  const { choose } = require('../js/receipt');
  const m = (n, names) => { const c = choose(n, names.map((x) => ({ id: x, names: [x] }))); return [c.id || c.add.name, c.sure || (c.add.known && c.add.clear), c.add.kind]; };
  eq(m('STARRY 10PK', ['Soda']), ['Soda', true, '']);
  eq(m('BQT - ROSE (SS)', ['Milk']), ['Flowers', true, '']);
  // Vadilal's Pav Bhaji Jumbo Puff is a pastry; the receipt cuts its name off after "JU"
  eq(m('VADILAL PAV BHAJI JU W', ['Milk']), ['Puff', true, 'Pav bhaji']);
  eq(m('VADILAL PAV BHAJI JU W', ['Puff'])[0], 'Puff');
  eq(m('MTR PAV BHAJI 300G', ['Milk']), ['Pav bhaji', true, '']);
  eq(m('PUFFS TISSUE', ['Puff'])[0], 'Tissues');
  eq(m('WB SHRED CHEDDAR', ['Cheese']), ['Cheese', true, 'Cheddar']);
  eq(m('WB SHRED CHEDDAR', ['Cheese', 'Cheddar cheese'])[0], 'Cheddar cheese');
});
test('[match] parathas keep their brand as the variety, and 4 or 16 pieces are two packs', () => {
  const { choose, sizeOf, packChoices } = require('../js/receipt');
  const m = (n, names) => { const c = choose(n, names.map((x) => ({ id: x, names: [x] }))); return [c.id || c.add.name, c.sure || (c.add.known && c.add.clear), c.add.kind]; };
  eq(m('DEEP ALOO PARATHA 38', []), ['Aloo paratha', true, 'Deep']);
  eq(m('DEEP ALOO PARATHA 38', ['Paratha', 'Aloo paratha']), ['Aloo paratha', true, 'Deep']);
  eq(m('DEEP ALOO PARATHA 38', ['Paratha']), ['Paratha', true, 'Deep']);
  eq(m('HALDIRAM ALOO PARATHA', ['Aloo paratha']), ['Aloo paratha', true, "Haldiram's"]);
  eq(m('VADILAL MALABAR PARA W', ['Aloo paratha'])[0], 'Paratha', 'not every paratha is aloo');
  eq(m('ALOO PARATHA', []), ['Aloo paratha', true, '']);
  eq(['DEEP PARATHA 4PC', 'DEEP ALOO PARATHA 16P', 'PARATHA 16 PCS'].map(sizeOf), [4, 16, 16].map((size) => ({ size, unit: 'each' })));
  eq(packChoices({ food: 'Aloo paratha', cmp: 'each', each: 3.99 }).map((e) => e.size), [4, 16, 5]);
});

test('[match] a name cut at 20 letters: the last word is finished, a cut number is not a size', () => {
  const { choose, sizeOf } = require('../js/receipt');
  const m = (n) => { const a = choose(n, []).add; return [a.name, a.known && a.clear]; };
  eq(m('VADILAL PUNJABI SAMO'), ['Samosas', true]);
  eq(m('VADILAL MALABAR PARA W'), ['Paratha', true]);
  eq(m('PUNJABI SAMO')[1], false, 'a short name is not cut, so nothing is filled in');
  eq(['DEEP RIBON PAKODI 20', 'DEEP ALOO PARATHA 38', 'SWAD SOOJI COARSE 2L', 'SWAD SOOJI COARSE 2L W'].map(sizeOf), [null, null, null, null]);
  eq([sizeOf('SWAD SOYA WADI 400G'), sizeOf('SWAD SUNFLOWER OIL 2L')?.unit, sizeOf('AMUL GHEE 1L')], [{ size: 400, unit: 'g' }, 'L', { size: 1, unit: 'L' }]);
});
test('[parse] a soda deposit counts to the total but is not a product', () => {
  const r = parseReceipt(['Wegmans', '12/31/26', 'STARRY 10PK 6.99 B', 'DP CARB DEPOSIT (.50) 0.50 F', 'BQT - ROSE (SS) 4.00 T', 'TAX 0.00', '**** BALANCE 11.49'], { stores, today: '2027-01-01' });
  eq(r.items.map((x) => [x.name, x.price]), [['STARRY 10PK', 6.99], ['BQT - ROSE (SS)', 4]]);
  eq([r.tax, r.total, r.diff], [0.5, 11.49, 0]); // deposits go with the tax
});
test('[size] butter at 2.49 is offered as 1 lb, not saved by itself', () => {
  const { packOf, rangeOf } = require('../js/receipt');
  const k = packOf({ name: 'WB UNS BUTTER 1/4S', each: 2.49, cmp: 'lb', food: 'Butter', range: rangeOf(require('../data/price-guide.json').items, ['Butter'], 'lb') });
  eq([k.size, k.unit, k.sure, k.why], [1, 'lb', false, 'usual']);
});

test('[size] the sizes to tap: the guess first, then usual ones at a normal price', () => {
  const { packChoices, rangeOf } = require('../js/receipt');
  const at = (food, cmp, each, first) => packChoices({ food, cmp, each, first, range: rangeOf(require('../data/price-guide.json').items, [food], cmp) }).map((e) => e.size + ' ' + e.unit);
  eq(at('Flour', 'lb', 2.49)[0], '5 lb');
  eq(at('Butter', 'lb', 2.49, [{ size: 1, unit: 'lb' }]), ['1 lb', '8 oz', '2 lb']);
  eq(at('Eggs', 'box12', 3.25)[0], '1 dozen');
  ok(at('Something new', 'lb', 4).length > 1);
});

test('[scan] tap a size, or type another: only one of them counts', () => withScan(WEEK(), async (page) => {
  await scan(page, 'budget', walmart('GV SOUR CREAM 007874200001 F 2.18 N', '2.18'));
  const on = () => page.locator('.scpick [aria-pressed=true]').allInnerTexts();
  const all = await page.locator('.scpick button').allInnerTexts();
  ok(all[0] === '16 oz' && all.includes('32 oz'), all);
  eq([await on(), await ticks(page)], [[], [false]]); // nothing picked for you
  await page.click('.scpick button:text-is("32 oz")');
  eq([await on(), await page.inputValue('[data-f=size]'), await ticks(page)], [['32 oz'], '32', [true]]);
  await page.click('.scpick button:text-is("16 oz")');
  eq([await on(), await page.inputValue('[data-f=size]')], [['16 oz'], '16']);
  await page.locator('[data-f=size]').pressSequentially('0'); // typing, no tap needed first
  eq(await on(), []);
  await page.fill('[data-f=size]', '20');
  await page.press('[data-f=size]', 'Tab');
  eq([await on(), await ticks(page)], [[], [true]]);
  await save(page);
  const e = (await stored(page)).products.find((p) => p.name === 'Sour cream').prices.walmart;
  eq([e.price, e.size, e.unit], [2.18, 20, 'oz']);
}));

test('[scan] what it comes in: the usual one is picked, a change is remembered', () => withScan(WEEK(), async (page) => {
  await scan(page, 'budget', walmart('GV SOUR CREAM 007874200001 F 2.18 N', '2.18'));
  eq(await page.inputValue('[data-f=cont]'), 'tub');
  await page.click('.scpick button:text-is("16 oz")');
  await page.selectOption('[data-f=cont]', 'pack');
  await save(page);
  const p = (await stored(page)).products.find((x) => x.name === 'Sour cream');
  eq([p.cont, p.prices.walmart.size, p.prices.walmart.unit], ['pack', 16, 'oz']);
}));

run();
