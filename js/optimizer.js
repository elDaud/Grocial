// Grocial store optimizer: one pure function that picks which stores to visit.
// Used by js/app.js in the browser (window.GrocialOpt) and by tests/optimizer.test.js in Node.
//
// planStores({ stores, items, fixed, opts })
//   stores: store ids in display order, e.g. ["walmart", "wegmans", "zubaidah", "alaqsa"]
//   items:  one entry per priced list line: { costs: { walmart: 3.2, wegmans: null, ... } }
//           (cost of that whole line at the store, null/undefined = not sold there)
//   fixed:  stores you visit anyway (Zubaidah when the list has halal meat and the setting is on).
//           A fixed stop is always in the plan, adds no trip cost, has no minimums and
//           does not count toward the store limit.
//   opts:   { minBasket, minSave, trip, maxStores } (missing values use DEFAULTS)
//
// Rules, for every subset of stores that can price every item:
//   - each item goes to its cheapest store in the subset
//   - the main store is the counted store with the biggest basket; every other counted store is an "extra"
//   - each extra store adds `trip` to the score
//   - an extra store is allowed only if its basket is at least minBasket AND removing it would
//     cost at least minSave more (its saving over buying those items at your other stores).
//     A store that is the only source of an item is always allowed.
//   - counted stores must not exceed maxStores (if no plan fits, the limit is relaxed and flagged)
// The plan with the lowest score (items + trip costs) wins; ties go to fewer stores.
(function (root) {
  const DEFAULTS = { minBasket: 25, minSave: 5, trip: 5, maxStores: 3 };
  const cents = (x) => Math.round(x * 100 + 1e-7) / 100;
  const has = (v) => v != null && isFinite(v);

  function planStores({ stores, items, fixed = [], opts = {} }) {
    const o = { ...DEFAULTS };
    for (const k of Object.keys(DEFAULTS)) if (has(opts[k])) o[k] = +opts[k];
    fixed = fixed.filter((f) => stores.includes(f));
    const coverable = items.filter((it) => stores.some((s) => has(it.costs[s]))).length;

    function assign(sub) {
      let total = 0,
        miss = 0;
      const pick = items.map((it) => {
        let b = null;
        for (const s of sub) if (has(it.costs[s]) && (b == null || it.costs[s] < it.costs[b] - 1e-9)) b = s;
        if (b == null) miss++;
        else total += it.costs[b];
        return b;
      });
      return { pick, total: cents(total), miss };
    }

    const plans = [];
    for (let m = 1; m < 1 << stores.length; m++) {
      const sub = stores.filter((s, i) => (m >> i) & 1);
      if (fixed.some((f) => !sub.includes(f))) continue;
      const a = assign(sub);
      if (items.length - a.miss < coverable) continue;
      const baskets = Object.fromEntries(sub.map((s) => [s, 0]));
      a.pick.forEach((s, i) => s && (baskets[s] += items[i].costs[s]));
      // a store that gets nothing is a wasted trip: the same plan exists without it
      if (sub.some((s) => !fixed.includes(s) && baskets[s] < 0.005)) continue;
      for (const s of sub) baskets[s] = cents(baskets[s]);
      const counted = sub.filter((s) => !fixed.includes(s));
      const main = counted.reduce((b, s) => (b == null || baskets[s] > baskets[b] + 1e-9 ? s : b), null);
      const extras = counted.filter((s) => s !== main);
      const checks = extras.map((s) => {
        const rest = assign(sub.filter((x) => x !== s));
        const needed = rest.miss > a.miss;
        return { store: s, basket: baskets[s], save: needed ? null : cents(rest.total - a.total), needed };
      });
      const violations = [];
      for (const c of checks) {
        if (c.needed) continue;
        if (c.basket < o.minBasket - 0.005) violations.push({ store: c.store, why: "basket", basket: c.basket, save: c.save });
        if (c.save < o.minSave - 0.005) violations.push({ store: c.store, why: "save", basket: c.basket, save: c.save });
      }
      const tripCost = cents(o.trip * extras.length);
      plans.push({
        stores: sub,
        counted,
        main,
        extras,
        pick: a.pick,
        baskets,
        total: a.total,
        tripCost,
        score: cents(a.total + tripCost),
        checks,
        violations,
        over: counted.length > o.maxStores,
      });
    }
    if (!plans.length) return { chosen: null, options: [], skipped: null, relaxed: null, opts: o };

    const better = (a, b) => a.score < b.score - 1e-9 || (Math.abs(a.score - b.score) < 1e-9 && a.stores.length < b.stores.length);
    const bestOf = (ps) => ps.reduce((b, p) => (!b || better(p, b) ? p : b), null);
    let relaxed = null;
    let chosen = bestOf(plans.filter((p) => !p.violations.length && !p.over));
    if (!chosen) {
      relaxed = "maxStores";
      chosen = bestOf(plans.filter((p) => !p.violations.length)) || bestOf(plans);
    }

    // trade-off: the best plan for each number of counted stores
    const ks = [...new Set(plans.map((p) => p.counted.length))].sort((a, b) => a - b);
    const options = ks.map((k) => {
      const p = bestOf(plans.filter((x) => x.counted.length === k));
      return { k, plan: p, ok: !p.violations.length && !p.over, chosen: p === chosen };
    });

    // what the rules ruled out: the cheapest plan overall, if it isn't the one chosen
    const any = bestOf(plans);
    const skipped = any !== chosen && any.score < chosen.score - 1e-9 ? { plan: any, violations: any.violations, over: any.over } : null;

    return { chosen, options, skipped, relaxed, opts: o };
  }

  const api = { planStores, DEFAULTS };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.GrocialOpt = api;
})(typeof window !== "undefined" ? window : this);
