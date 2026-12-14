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

// ---------- several halal stores, many stores ----------
const S5 = ['walmart', 'wegmans', 'zubaidah', 'alaqsa', 'halalhub'];
const items5 = (...rows) => rows.map(r => ({ costs: Object.fromEntries(S5.map((s, i) => [s, r[i]])) }));

test('[opt] two halal stores as free stops: meat goes to the cheaper one, which adds no trip and is not counted', () => {
  // meat at Zubaidah $12 or Halal Hub $10; milk at Walmart $4
  const its = items5([null, null, 12, null, 10], [4, 5, null, null, null]);
  const r = planStores({ stores: S5, items: its, free: ['zubaidah', 'halalhub'], opts: { ...NONE, trip: 5, maxStores: 1 } });
  eq([r.chosen.stores, r.chosen.counted, r.chosen.tripCost, r.chosen.score, r.relaxed], [['walmart', 'halalhub'], ['walmart'], 0, 14, null]);
});

test('[opt] only one free stop per plan: a second halal store in the same plan counts and costs a trip', () => {
  // goat only at Zubaidah ($20), chicken only at Halal Hub ($8): both stores are needed
  const its = items5([null, null, 20, null, null], [null, null, null, null, 8], [4, null, null, null, null]);
  const r = planStores({ stores: S5, items: its, free: ['zubaidah', 'halalhub'], opts: { ...NONE, trip: 5, maxStores: 3 } });
  eq([r.chosen.stores, r.chosen.counted.length, r.chosen.tripCost, r.chosen.score], [['walmart', 'zubaidah', 'halalhub'], 2, 5, 37]);
});

// a small seeded random number generator, so the many-store cases are the same on every run
const rng = (seed) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
// reference answer by brute force over every set: no minimums, trip cost per extra store, store limit
function brute(stores, its, trip, maxStores) {
  let best = null;
  for (let m = 1; m < 1 << stores.length; m++) {
    const sub = stores.filter((s, i) => (m >> i) & 1);
    if (sub.length > maxStores) continue;
    let total = 0, ok = true;
    const used = new Set();
    for (const it of its) {
      let b = null;
      for (const s of sub) if (it.costs[s] != null && (b == null || it.costs[s] < it.costs[b] - 1e-9)) b = s;
      if (b == null) { ok = false; break; }
      total += it.costs[b]; used.add(b);
    }
    if (!ok || used.size < sub.length) continue;
    const score = Math.round((total + trip * (sub.length - 1)) * 100) / 100;
    if (!best || score < best.score - 1e-9 || (Math.abs(score - best.score) < 1e-9 && sub.length < best.stores.length)) best = { stores: sub, score };
  }
  return best;
}

test('[opt] 16 stores: only sets within the store limit (plus one) are tried, and the answer matches a full search', () => {
  const r0 = rng(7);
  const st = Array.from({ length: 16 }, (_, i) => 's' + i);
  const its = Array.from({ length: 25 }, () => ({ costs: Object.fromEntries(st.map(s => [s, r0() < 0.7 ? Math.round((2 + r0() * 8) * 100) / 100 : null])) }));
  const t = Date.now();
  const r = planStores({ stores: st, items: its, opts: { ...NONE, trip: 1.5, maxStores: 3 } });
  const ms = Date.now() - t;
  const ref = brute(st, its, 1.5, 3);
  eq([r.chosen.stores, r.chosen.score, r.approx], [ref.stores, ref.score, false]);
  ok(r.tried === 2516 && ms < 1000, 'tried ' + r.tried + ' sets in ' + ms + ' ms'); // 16 + 120 + 560 + 1820 sets of 1 to 4 stores, not 65,535
});

test('[opt] 40 stores stay quick; stores with no price for the list are not searched', () => {
  const r0 = rng(11);
  const st = Array.from({ length: 40 }, (_, i) => 's' + i);
  const its = Array.from({ length: 30 }, () => ({ costs: Object.fromEntries(st.map((s, i) => [s, i < 30 && r0() < 0.6 ? Math.round((2 + r0() * 8) * 100) / 100 : null])) }));
  const t = Date.now();
  const r = planStores({ stores: st, items: its, opts: { ...NONE, trip: 2, maxStores: 3 } });
  ok(r.chosen && r.tried <= 30000 && Date.now() - t < 3000, r.tried + ' sets, ' + (Date.now() - t) + ' ms');
  ok(r.chosen.stores.every(s => +s.slice(1) < 30));
});

test('[opt] when no plan within the limit can price everything, a greedy pick covers the list and is flagged approximate', () => {
  // 14 stores, each the only one with a price for one item
  const st = Array.from({ length: 14 }, (_, i) => 's' + i);
  const its = st.map((s, i) => ({ costs: { [s]: 1 + i } }));
  const r = planStores({ stores: st, items: its, opts: { ...NONE, maxStores: 3 } });
  eq([r.approx, r.chosen.stores.length, r.chosen.pick.every(Boolean), r.chosen.total, r.relaxed], [true, 14, true, 105, 'maxStores']);
});

run();
