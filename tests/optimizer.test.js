// Unit tests for the store optimizer (js/optimizer.js). Pure Node, no browser, runs in well under a second:
//   node tests/optimizer.test.js
const { planStores, DEFAULTS } = require('../js/optimizer');
const { test, run, eq, ok } = require('./harness');

const S = ['walmart', 'wegmans', 'zubaidah', 'alaqsa'];
// items from a compact table: [walmart, wegmans, zubaidah, alaqsa] line costs, null = not sold
const items = (...rows) => rows.map(r => ({ costs: Object.fromEntries(S.map((s, i) => [s, r[i]])) }));
const plan = (its, opts = {}, fixed = []) => planStores({ stores: S, items: its, fixed, opts });
const NONE = { minBasket: 0, minSave: 0, trip: 0, maxStores: 3 };
const summary = r => r.options.map(o => [o.k, o.plan.stores.join('+'), o.plan.score, o.ok, o.chosen]);

test('[opt] defaults are $25 basket, $5 savings, $5 trip, 3 stores', () => {
  eq(DEFAULTS, { minBasket: 25, minSave: 5, trip: 5, maxStores: 3 });
});

test('[opt] with no rules every item goes to its cheapest store', () => {
  const r = plan(items([10, 12, null, null], [10, 12, null, null], [20, 15, null, 14]), NONE);
  eq([r.chosen.stores, r.chosen.pick, r.chosen.total, r.chosen.tripCost], [['walmart', 'alaqsa'], ['walmart', 'walmart', 'alaqsa'], 34, 0]);
});

test('[opt] minimum basket: an extra store with too little of the list is skipped, and the reason is given', () => {
  // Wegmans saves $5 on C but only $15 of the list would be bought there
  const its = items([10, 14, null, null], [10, 14, null, null], [20, 15, null, null]);
  let r = plan(its, { ...NONE, minBasket: 25 });
  eq([r.chosen.stores, r.chosen.total], [['walmart'], 40]);
  eq(r.skipped.violations.map(v => [v.store, v.why, v.basket]), [['wegmans', 'basket', 15]]);
  r = plan(its, { ...NONE, minBasket: 15 }); // exactly at the minimum counts
  eq(r.chosen.stores, ['walmart', 'wegmans']);
});

test('[opt] minimum savings: compared with buying those items at the other stores, at the cent', () => {
  const its = items([30, 35, null, null], [30, 25.01, null, null]); // Walmart is main ($30); Wegmans saves $4.99 on B
  eq(plan(its, { ...NONE, minSave: 5 }).chosen.stores, ['walmart']);
  eq(plan(its, { ...NONE, minSave: 4.99 }).chosen.stores, ['walmart', 'wegmans']);
  const v = plan(its, { ...NONE, minSave: 5 }).skipped.violations[0];
  eq([v.store, v.why, v.save], ['wegmans', 'save', 4.99]);
});

test('[opt] main store is the one with the biggest basket; only extras face the rules', () => {
  // Wegmans gets $40, Walmart $10: Wegmans is main, so Walmart's small basket is what gets checked
  const its = items([10, 14, null, null], [50, 40, null, null]);
  let r = plan(its, { ...NONE, minBasket: 25 });
  eq([r.chosen.stores, r.chosen.main, r.chosen.total], [['wegmans'], 'wegmans', 54]);
  r = plan(its, { ...NONE, minBasket: 10 });
  eq([r.chosen.stores, r.chosen.main, r.chosen.extras], [['walmart', 'wegmans'], 'wegmans', ['walmart']]);
});

test('[opt] trip cost is added per extra store and can make one store win', () => {
  const its = items([10, 20, null, null], [25, 15, null, null]); // $35 at either store, $25 split
  let r = plan(its, { ...NONE, trip: 9 });
  eq([r.chosen.stores, r.chosen.tripCost, r.chosen.score], [['walmart', 'wegmans'], 9, 34]);
  r = plan(its, { ...NONE, trip: 11 });
  eq([r.chosen.stores, r.chosen.score], [['walmart'], 35]);
  eq(r.skipped, null, 'nothing was ruled out: the split simply costs more');
});

test('[opt] a store that is the only source of an item is always used, whatever the minimums', () => {
  const its = items([10, 12, null, null], [30, 32, null, null], [null, null, null, 2]);
  const r = plan(its, { minBasket: 25, minSave: 5, trip: 5, maxStores: 3 });
  eq([r.chosen.stores, r.chosen.total, r.chosen.tripCost, r.chosen.score], [['walmart', 'alaqsa'], 42, 5, 47]);
  eq(r.chosen.checks.map(c => [c.store, c.needed]), [['alaqsa', true]]);
});

test('[opt] Zubaidah as a fixed meat stop: no trip cost, no minimums, not counted, and it takes other items it is cheapest for', () => {
  // meat only at Zubaidah; rice $1 cheaper at Zubaidah than Walmart
  const its = items([null, null, 20, null], [9, 10, 8, null], [30, 31, null, null]);
  const r = plan(its, { maxStores: 1 }, ['zubaidah']);
  eq([r.chosen.stores, r.chosen.counted, r.chosen.pick, r.chosen.tripCost, r.chosen.score, r.relaxed],
    [['walmart', 'zubaidah'], ['walmart'], ['zubaidah', 'zubaidah', 'walmart'], 0, 58, null]);
});

test('[opt] Zubaidah not fixed: it counts toward the limit and costs a trip', () => {
  const its = items([null, null, 20, null], [9, 10, 8, null], [30, 31, null, null]);
  let r = plan(its, { maxStores: 3 });
  eq([r.chosen.stores, r.chosen.tripCost, r.chosen.score], [['walmart', 'zubaidah'], 5, 63]);
  r = plan(its, { maxStores: 1 }); // no single store prices everything: the limit is relaxed and flagged
  eq([r.chosen.stores, r.relaxed], [['walmart', 'zubaidah'], 'maxStores']);
});

test('[opt] store limit: the best plan within the limit wins', () => {
  // each store is cheapest for one big item
  const its = items([30, 40, 40, 40], [40, 30, 40, 40], [40, 40, 40, 30]);
  eq(plan(its, NONE).chosen.stores, ['walmart', 'wegmans', 'alaqsa']);
  const r = plan(its, { ...NONE, maxStores: 2 });
  eq([r.chosen.stores.length, r.chosen.total, r.skipped.over], [2, 100, true]);
});

test('[opt] trade-off lists the best plan for 1, 2 and 3 stores and marks the one chosen', () => {
  const its = items([30, 40, 40, 40], [40, 30, 40, 40], [40, 40, 40, 30]);
  const r = plan(its); // defaults: $25 basket, $5 savings, $5 trip
  eq(summary(r), [
    [1, 'walmart', 110, true, false],
    [2, 'walmart+wegmans', 105, true, false],
    [3, 'walmart+wegmans+alaqsa', 100, true, true],
  ]);
});

test('[opt] ties go to fewer stores', () => {
  const r = plan(items([10, 15, null, null], [10, 5, null, null]), { ...NONE, trip: 5 }); // $20, $20, or $15 + $5 trip
  eq([r.chosen.stores, r.chosen.score], [['walmart'], 20]);
});

test('[opt] items no store prices are left out; nothing priced gives no plan', () => {
  eq(plan(items([5, 6, null, null], [null, null, null, null]), NONE).chosen.pick, ['walmart', null]);
  eq(plan(items([null, null, null, null]), NONE).chosen, null);
  eq(plan([], NONE).chosen, null);
});

test('[opt] bad or missing options fall back to the defaults', () => {
  const r = plan(items([10, 12, null, null], [20, 15, null, null]), { minBasket: 'x', minSave: null });
  eq(r.opts, DEFAULTS);
});

run();
