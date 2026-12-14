// Grocial store optimizer: one pure function that picks which stores to visit.
// Used by js/app.js in the browser (window.GrocialOpt) and by tests/optimizer.test.js in Node.
//
// planStores({ stores, items, fixed, free, opts })
//   stores: store ids in display order, e.g. ["walmart", "wegmans", "zubaidah", "alaqsa", "aldi"]
//   items:  one entry per priced list line: { costs: { walmart: 3.2, wegmans: null, ... } }
//           (cost of that whole line at the store, null/undefined = no price there)
//   fixed:  stores you visit anyway (the halal meat store when the list has meat, there is only one such
//           store and the setting is on). A fixed stop is always in the plan, adds no trip cost, has no
//           minimums and does not count toward the store limit.
//   free:   like fixed, but for a choice of stores (several halal meat stores): a plan may use any of them,
//           and the one with the biggest basket is the free stop. Any other free store in the same plan
//           counts like a normal store.
//   opts:   { minBasket, minSave, trip, maxStores } (missing values use DEFAULTS)
//
// Rules, for every set of stores that can price every item:
//   - each item goes to its cheapest store in the set
//   - the main store is the counted store with the biggest basket; every other counted store is an "extra"
//   - each extra store adds `trip` to the score
//   - an extra store is allowed only if its basket is at least minBasket AND removing it would
//     cost at least minSave more (its saving over buying those items at your other stores).
//     A store that is the only source of an item is always allowed.
//   - counted stores must not exceed maxStores (if no plan fits, the limit is relaxed and flagged)
// The plan with the lowest score (items + trip costs) wins; ties go to fewer stores.
//
// Which sets are tried: with up to 12 stores, every set (at most 4,095). With more, only stores that have
// a price for something on the list, and if that is still more than 12, every set of up to maxStores
// counted stores plus one (so the trade-off can show one store more), capped at MAX_SETS. If none of those
// can price the list, a greedy pick is used and the result is flagged `approx`.
(function (root) {
  const DEFAULTS = { minBasket: 25, minSave: 5, trip: 5, maxStores: 3 };
  const cents = (x) => Math.round(x * 100 + 1e-7) / 100;
  const has = (v) => v != null && isFinite(v);

  const MAX_SETS = 30000;
  // every k-subset of arr with k <= maxK, in lexicographic order, until `limit` sets
  function smallSets(arr, maxK, limit) {
    const out = [];
    const rec = (start, cur) => {
      if (out.length >= limit) return;
      if (cur.length) out.push(cur.slice());
      if (cur.length === maxK) return;
      for (let i = start; i < arr.length && out.length < limit; i++) {
        cur.push(arr[i]);
        rec(i + 1, cur);
        cur.pop();
      }
    };
    rec(0, []);
    // order by size first, then as listed, so ties are broken the same way as for a full search
    return out.sort((x, y) => x.length - y.length);
  }

  function planStores({ stores, items, fixed = [], free = [], opts = {} }) {
    const o = { ...DEFAULTS };
    for (const k of Object.keys(DEFAULTS)) if (has(opts[k])) o[k] = +opts[k];
    fixed = fixed.filter((f) => stores.includes(f));
    free = free.filter((f) => stores.includes(f) && !fixed.includes(f));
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

    // one candidate plan for a set of stores, or null when it can't price the list or wastes a trip
    function evaluate(sub) {
      if (fixed.some((f) => !sub.includes(f))) return null;
      const a = assign(sub);
      if (items.length - a.miss < coverable) return null;
      const baskets = Object.fromEntries(sub.map((s) => [s, 0]));
      a.pick.forEach((s, i) => s && (baskets[s] += items[i].costs[s]));
      // a store that gets nothing is a wasted trip: the same plan exists without it
      if (sub.some((s) => !fixed.includes(s) && baskets[s] < 0.005)) return null;
      for (const s of sub) baskets[s] = cents(baskets[s]);
      // of the free stores in this set, the one with the biggest basket is the free stop
      const freeIn = sub.filter((s) => free.includes(s));
      const freeStop = freeIn.reduce((b, s) => (b == null || baskets[s] > baskets[b] + 1e-9 ? s : b), null);
      const exempt = (s) => fixed.includes(s) || s === freeStop;
      const counted = sub.filter((s) => !exempt(s));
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
      return {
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
      };
    }

    // the sets of stores to try (see the note at the top)
    let pool = stores;
    if (pool.length > 12) pool = stores.filter((s) => fixed.includes(s) || items.some((it) => has(it.costs[s])));
    let sets;
    if (pool.length <= 12) {
      sets = [];
      for (let m = 1; m < 1 << pool.length; m++) sets.push(pool.filter((s, i) => (m >> i) & 1));
    } else {
      const rest = pool.filter((s) => !fixed.includes(s));
      const maxK = Math.max(1, o.maxStores + (free.length ? 1 : 0) + 1);
      sets = smallSets(rest, maxK, MAX_SETS).map((sub) => (fixed.length ? stores.filter((s) => fixed.includes(s) || sub.includes(s)) : sub));
      if (fixed.length) sets.unshift(stores.filter((s) => fixed.includes(s)));
    }
    const plans = [];
    for (const sub of sets) {
      const p = evaluate(sub);
      if (p) plans.push(p);
    }
    let approx = false;
    if (!plans.length && pool.length > 12) {
      // greedy: start from the fixed stops, add the store that prices the most missing items (then the cheapest), repeat
      const sub = stores.filter((s) => fixed.includes(s));
      while (assign(sub).miss > items.length - coverable) {
        let best = null;
        for (const s of pool) {
          if (sub.includes(s)) continue;
          const t = assign([...sub, s]);
          if (!best || t.miss < best.t.miss || (t.miss === best.t.miss && t.total < best.t.total - 1e-9)) best = { s, t };
        }
        if (!best) break;
        sub.push(best.s);
      }
      const ordered = stores.filter((s) => sub.includes(s));
      // drop any store the final set no longer uses
      const used = new Set(assign(ordered).pick.filter(Boolean));
      const p = evaluate(ordered.filter((s) => used.has(s) || fixed.includes(s)));
      if (p) {
        plans.push(p);
        approx = true;
      }
    }
    if (!plans.length) return { chosen: null, options: [], skipped: null, relaxed: null, opts: o, approx, tried: sets.length };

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

    return { chosen, options, skipped, relaxed, opts: o, approx, tried: sets.length };
  }

  const api = { planStores, DEFAULTS, MAX_SETS };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.GrocialOpt = api;
})(typeof window !== "undefined" ? window : this);
