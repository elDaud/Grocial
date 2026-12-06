// Grocial app logic. Loaded by index.html; everything lives in this block so nothing leaks to window.
// Sections, in order:
//   units and sizes ...... stores, categories, size conversions, auto-detect rules (GUESS), shopping-list units
//   storage .............. localStorage (outside Claude) or Claude's synced db; cleaning of saved data
//   tabs ................. #plan / #prices routing
//   optimizer ............ cheapest store per item across store subsets, trip cost, bag-to-bag matching
//   list ................. shopping list: product, qty, unit, add/remove
//   product form ......... add/edit a product, several sizes per store, auto-detect, halal/fish rules
//   estimate with Claude . optional typical-price estimates (only inside Claude)
//   price table .......... search, category filter, edit/delete
//   boot ................. load data and connect to Claude when available
{
  // ---------- units and sizes ----------
  const STORES = [
    { id: "walmart", n: "Walmart", c: "#2a64c5" },
    { id: "wegmans", n: "Wegmans", c: "#8a4b2f" },
    { id: "zubaidah", n: "Zubaidah", c: "#1f7a4c" },
    { id: "alaqsa", n: "Al-Aqsa", c: "#b8770a" },
  ];
  const CATS = ["Dairy", "Vegetables", "Fruits", "Cereals", "Meats"];
  const SIZE = {
    lb: [
      ["lb", 1],
      ["oz", 1 / 16],
      ["kg", 2.20462],
      ["g", 0.00220462],
    ],
    each: [
      ["each", 1],
      ["dozen", 12],
      ["box of 14", 14],
      ["box of 18", 18],
      ["box of 30", 30],
      ["pack of 6", 6],
      ["bunch", 1],
      ["head", 1],
    ],
    gal: [
      ["gal", 1],
      ["half gal", 0.5],
      ["qt", 0.25],
      ["fl oz", 1 / 128],
      ["L", 0.264172],
      ["ml", 0.000264172],
    ],
  };
  const CMP = { lb: ["lb", 1], each: ["each", 1], box12: ["each", 12], box18: ["each", 18], gal: ["gal", 1] };
  const dim = (u) => (CMP[u] || CMP.each)[0];
  const UL = { lb: "lb", each: "piece", gal: "gal", box12: "box of 12", box18: "box of 18" };
  // keyword -> [category, compare-by]; first match wins, so longer/more specific words come first
  // Fish and seafood are in Meats but are halal from any store, so they skip the Zubaidah-only rule
  const FISH =
    /\b(fish|seafood|salmon|tilapia|shrimps?|prawns?|cod|tuna|catfish|swai|basa|pollock|haddock|halibut|snapper|trout|mackerel|sardines?|pomfret|rohu|hilsa|kingfish|mahi|whiting|crabs?|lobsters?|scallops?|clams?|mussels?|squid|calamari)\b/;
  const isFish = (name) => FISH.test(String(name || "").toLowerCase());
  const GUESS = [
    [/\b(juices?|coconut water|nectar|lemonade|limeade)\b/, "Fruits", "gal"],
    [/\b(egg ?nog)\b/, "Dairy", "gal"],
    [/\begg (noodles?|rolls?|wrappers?)\b/, "Cereals", "lb"],
    [/\b18\b.*\beggs?\b|\beggs?\b.*\b18\b/, "Dairy", "box18"],
    [/\beggs?\b/, "Dairy", "box12"],
    [/\b(milk|buttermilk|half ?(and|&) ?half|kefir|lassi|laban)\b/, "Dairy", "gal"],
    [/\b((heavy|whipping|light|ice) cream|creamer)\b/, "Dairy", "gal"],
    [/\b(peanut|almond|cashew|nut|apple|cocoa|sunflower) butter\b/, "Cereals", "lb"],
    [/\bbutter lettuce\b/, "Vegetables", "each"],
    [/\b(green|string|french) beans\b/, "Vegetables", "lb"],
    [/\b(tomato(es)?|karela|lauki|methi)\b/, "Vegetables", "lb"],
    [/\bchick ?peas?\b/, "Cereals", "lb"],
    [/\bcornstarch\b/, "Cereals", "lb"],
    [/\b(yogh?urt|labneh|greek yogurt|cream cheese|sour cream|cottage)\b/, "Dairy", "lb"],
    [/\b(cheese|paneer|mozzarella|cheddar|feta|halloumi|parmesan|butter|ghee|cream)\b/, "Dairy", "lb"],
    [FISH, "Meats", "lb"],
    [
      /\b(chicken|beef|lamb|mutton|goat|veal|turkey|steaks?|ribeye|sirloin|brisket|shanks?|mince|ground (beef|lamb|goat|turkey)|kebabs?|kofta|keema|qeema|meat|liver|gizzards?|wings?|thighs?|drumsticks?|breasts?|legs?|leg (pieces?|quarters?)|boneless|bone[ -]?in|bones?|tenders?|nuggets?|ribs|chops|sausages?)\b/,
      "Meats",
      "lb",
    ],
    [
      /\b(cereal|oats|oatmeal|granola|muesli|corn ?flakes|cheerios|rice|basmati|flour|atta|pasta|spaghetti|noodles|bread|pita|naan|roti|chapatt?is?|parathas?|tortillas?|bagels?|quinoa|couscous|bulgur|semolina|sooji|suji|rava|besan|poha|barley|lentils?|dal|daal|beans)\b/,
      "Cereals",
      "lb",
    ],
    [
      /\b(watermelons?|pineapples?|cantaloupes?|melons?|coconuts?|mango(e?s)?|avocados?|kiwis?|pomegranates?|grapefruits?)\b/,
      "Fruits",
      "each",
    ],
    [
      /\b(apples?|bananas?|oranges?|grapes|strawberr(y|ies)|blueberr(y|ies)|raspberr(y|ies)|berries|pears?|peach(es)?|plums?|cherr(y|ies)|dates|figs|lemons?|limes?|clementines?|mandarins?|apricots?|fruit)\b/,
      "Fruits",
      "lb",
    ],
    [
      /\b(lettuce|cabbage|cauliflower|broccoli|celery|cilantro|coriander|parsley|mint|dill|green onions?|scallions?|kale|corn)\b/,
      "Vegetables",
      "each",
    ],
    [
      /\b(potato(es)?|onions?|tomato(es)?|carrots?|cucumbers?|peppers?|chil(i|e|li)e?s?|garlic|ginger|spinach|okra|eggplants?|zucchini|squash|beans|peas|mushrooms?|beets?|radish(es)?|sweet potato(es)?|vegetables?|veggies)\b/,
      "Vegetables",
      "lb",
    ],
  ];
  function guess(name) {
    const n = name.toLowerCase();
    for (const [re, c, u] of GUESS) if (re.test(n)) return { c, u };
    return null;
  }
  const $ = (s) => document.querySelector(s);
  const esc = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
  const money = (n) =>
    Number.isFinite(+n)
      ? (n < 0 ? "-$" : "$") + (Math.round((Math.abs(n) + 1e-9) * 100) / 100).toFixed(2)
      : "–";
  // rates: whole cents as $1.33; otherwise up to 3 decimals ($1.333), and more for tiny rates so they never show $0.00
  const rmoney = (r) => {
    if (!Number.isFinite(r)) return "–";
    const v = +r.toFixed(r >= 0.01 ? 3 : 4); // round first, so 0.99999 shows as $1.00, not "$1."
    if (Math.abs(v * 100 - Math.round(v * 100)) < 1e-6) return money(v);
    return "$" + String(v);
  };
  const MAXQ = 10000,
    cleanQty = (v) => {
      const q = +v;
      return Number.isFinite(q) ? Math.min(MAXQ, Math.max(0, Math.round(q * 1000) / 1000)) : 0;
    };
  const ul = (u) => UL[u] || "piece";
  const QU = { lb: "lb", each: "pieces", gal: "gal", box12: "boxes of 12", box18: "boxes of 18" };
  // sizes you can buy a product in, per compare-by: [value, singular, plural, amount in the base unit (lb, gal or single items)]
  const QOPTS = {
    lb: [
      ["lb", "lb", "lb", 1],
      ["oz", "oz", "oz", 1 / 16],
      ["kg", "kg", "kg", 2.20462],
      ["g", "g", "g", 0.00220462],
    ],
    gal: [
      ["gal", "gal", "gal", 1],
      ["half gal", "half gal", "half gal", 0.5],
      ["qt", "qt", "qt", 0.25],
      ["L", "L", "L", 0.264172],
      ["fl oz", "fl oz", "fl oz", 1 / 128],
    ],
    each: [
      ["each", "piece", "pieces", 1],
      ["dozen", "dozen", "dozen", 12],
      ["pack of 6", "pack of 6", "packs of 6", 6],
    ],
    box: [
      ["box of 12", "box of 12", "boxes of 12", 12],
      ["box of 14", "box of 14", "boxes of 14", 14],
      ["box of 18", "box of 18", "boxes of 18", 18],
      ["box of 30", "box of 30", "boxes of 30", 30],
      ["each", "single egg", "single eggs", 1],
    ],
  };
  // bag sizes: a per-lb product sold in a fixed bag at a store (e.g. Walmart $4.99 for a 4 lb bag of oranges) can be bought by the bag
  const bagOpt = (w) => {
    const n = String(+(+w).toFixed(2));
    return ["bag:" + n, "bag of " + n + " lb", "bags of " + n + " lb", +n];
  };
  function bagOpts(p) {
    if (!p || p.unit !== "lb") return [];
    const m = new Map();
    for (const st of STORES)
      for (const o of offers(p, st.id)) {
        const w = +o.w.toFixed(2);
        if (Math.abs(w - 1) < 0.005) continue;
        if (!m.has(w)) m.set(w, []);
        if (!m.get(w).includes(st.n)) m.get(w).push(st.n);
      }
    return [...m]
      .sort((a, b) => a[0] - b[0])
      .map(([w, ss]) => {
        const o = bagOpt(w);
        o.push(o[2] + " (" + ss.join(", ") + ")");
        return o;
      });
  }
  const qopts = (cmp, p) => [
    ...(String(cmp).startsWith("box") ? QOPTS.box : QOPTS[cmp] || QOPTS.each),
    ...bagOpts(p),
  ];
  const defU = (cmp) => (cmp === "box12" ? "box of 12" : cmp === "box18" ? "box of 18" : qopts(cmp)[0][0]);
  const qopt = (cmp, u) =>
    (cmp === "lb" && /^bag:\d*\.?\d+$/.test(u || "") && +u.slice(4) > 0 ? bagOpt(u.slice(4)) : null) ||
    qopts(cmp).find((o) => o[0] === u) ||
    qopts(cmp).find((o) => o[0] === defU(cmp));
  const qlabel = (cmp, u, q) => {
    const o = qopt(cmp, u);
    return +q === 1 ? o[1] : o[2];
  };
  // list quantity in the product's compare-by unit, e.g. 2 boxes of 18 eggs = 3 boxes of 12
  const toCmp = (p, it) => (cleanQty(it.qty) * qopt(p.unit, it.u)[3]) / (CMP[p.unit] || CMP.each)[1];
  const unitOpts = (cmp, sel, p) => {
    const os = qopts(cmp, p);
    if (sel && !os.some((o) => o[0] === sel)) os.push(qopt(cmp, sel));
    return os
      .map(
        (o) =>
          '<option value="' +
          esc(o[0]) +
          '"' +
          (o[0] === sel ? " selected" : "") +
          ">" +
          esc(o[4] || o[2]) +
          "</option>",
      )
      .join("");
  };
  const PLURAL = { lb: "lb", each: "pieces", gal: "gal", box12: "boxes of 12", box18: "boxes of 18" };
  const HINT = "Quantity is in the product's unit (lb, piece, gal or egg box).";
  let db = null,
    products = [],
    list = { items: [] },
    settings = {},
    editId = null,
    catF = "All";
  const meatOnly = (p) => p.category === "Meats" && !isFish(p.name);
  // unknown size unit -> null, so a typo like "ounce" is treated as unpriced instead of silently as 1 lb
  const factor = (cmp, su) => (SIZE[dim(cmp)].find((x) => x[0] === su) || [0, null])[1];
  // a store can sell a product in more than one size (e.g. 2 lb and 5 lb bags): the main price plus p.more[store]
  function offers(p, sid) {
    if (meatOnly(p) && sid !== "zubaidah") return [];
    return [p.prices?.[sid], ...(Array.isArray(p.more?.[sid]) ? p.more[sid] : [])]
      .map((e) => {
        if (!e || !(+e.price > 0) || !(+e.size > 0)) return null;
        const f = factor(p.unit, e.unit);
        if (f == null) return null;
        return { e, w: +e.size * f, r: (+e.price / (+e.size * f)) * (CMP[p.unit] || CMP.each)[1] };
      })
      .filter(Boolean);
  }
  // cheapest rate at a store across its sizes
  function rate(p, sid) {
    const os = offers(p, sid);
    return os.length ? Math.min(...os.map((o) => o.r)) : null;
  }
  function bestOffer(p, sid) {
    return offers(p, sid).sort((a, b) => a.r - b.r)[0] || null;
  }
  // buying a bag: use the store's bag of the same weight; if it has none, its nearest smaller or bigger size (loose counts as 1 lb)
  function bagOffer(p, sid, w) {
    const os = offers(p, sid);
    if (!os.length) return null;
    const same = os.filter((o) => Math.abs(o.w - w) < 0.005);
    if (same.length) return same.sort((a, b) => a.r - b.r)[0];
    return os.sort((a, b) => Math.abs(a.w - w) - Math.abs(b.w - w) || b.w - a.w || a.r - b.r)[0];
  }

  // ---------- storage ----------
  const LS = "gco-v1";
  function lsSave() {
    try {
      localStorage.setItem(LS, JSON.stringify({ products, list, settings }));
    } catch (e) {}
  }
  // keep only well-formed data so a corrupted save can't stop the app from starting
  function cleanProducts(a) {
    return (Array.isArray(a) ? a : [])
      .filter((p) => p && typeof p.id === "string" && typeof p.name === "string" && p.name.trim())
      .map((p) => ({
        ...p,
        category: CATS.includes(p.category) ? p.category : "Dairy",
        unit: CMP[p.unit] ? p.unit : "each",
        prices: p.prices && typeof p.prices === "object" ? p.prices : {},
        ...(p.more && typeof p.more === "object"
          ? {
              more: Object.fromEntries(
                Object.entries(p.more)
                  .filter(([k, v]) => Array.isArray(v))
                  .map(([k, v]) => [k, v.filter((e) => e && typeof e === "object")]),
              ),
            }
          : {}),
      }));
  }
  function cleanList(l) {
    return {
      items: (Array.isArray(l?.items) ? l.items : [])
        .filter((i) => i && typeof i.id === "string")
        .map((i) => ({ id: i.id, qty: cleanQty(i.qty), ...(typeof i.u === "string" ? { u: i.u } : {}) })),
    };
  }
  function lsLoad() {
    try {
      const d = JSON.parse(localStorage.getItem(LS) || "{}") || {};
      products = cleanProducts(d.products);
      list = cleanList(d.list);
      settings = d.settings && typeof d.settings === "object" ? d.settings : {};
    } catch (e) {}
  }
  async function putProduct(p) {
    if (db) {
      await db.collection("products").doc(p.id).set(p);
    } else {
      const i = products.findIndex((x) => x.id === p.id);
      i >= 0 ? (products[i] = p) : products.push(p);
      lsSave();
      renderAll();
    }
  }
  async function delProduct(id) {
    if (editId === id) resetForm();
    if (db) {
      await db.collection("products").doc(id).delete();
    } else {
      products = products.filter((x) => x.id !== id);
      lsSave();
      renderAll();
    }
  }
  let listBusy = Promise.resolve();
  function saveList() {
    renderPlan();
    if (db) {
      listBusy = listBusy.then(() => db.doc("state/list").set({ items: list.items })).catch(err);
    } else lsSave();
  }
  let setT;
  function saveSettings() {
    if (!db) {
      lsSave();
      return;
    }
    clearTimeout(setT);
    setT = setTimeout(() => db.doc("state/settings").set(settings).catch(err), 600);
  }
  function err(e) {
    $("#status").textContent = "Could not save: " + (e?.message || e?.code || "error");
  }

  // ---------- tabs ----------
  function route() {
    const v = location.hash === "#prices" ? "prices" : "plan";
    $("#v-plan").classList.toggle("hide", v !== "plan");
    $("#v-add").classList.toggle("hide", v !== "plan");
    $("#v-prices").classList.toggle("hide", v !== "prices");
    $("#t-plan").classList.toggle("on", v === "plan");
    $("#t-prices").classList.toggle("on", v === "prices");
  }
  addEventListener("hashchange", route);

  // ---------- optimizer ----------
  function optimize() {
    const rows = list.items
      .map((it) => ({ it, p: products.find((p) => p.id === it.id) }))
      .filter((r) => r.p && cleanQty(r.it.qty) > 0);
    const trip = +settings.trip || 0;
    const subsets = [];
    for (let m = 1; m < 16; m++) subsets.push(STORES.filter((s, i) => (m >> i) & 1).map((s) => s.id));
    function assign(sub) {
      let total = 0,
        miss = [];
      const lines = rows.map(({ it, p }) => {
        const o = qopt(p.unit, it.u),
          bag = o[0].startsWith("bag:");
        let best = null;
        for (const s of sub) {
          let r,
            mw = null;
          if (bag) {
            const b = bagOffer(p, s, o[3]);
            r = b ? b.r : null;
            mw = b ? b.w : null;
          } else r = rate(p, s);
          if (r != null && (best == null || r < best.r)) best = { s, r, mw };
        }
        if (!best) {
          miss.push(p.name);
          return null;
        }
        const qty = cleanQty(it.qty),
          ur = (best.r * o[3]) / (CMP[p.unit] || CMP.each)[1];
        const cost = Math.round(ur * qty * 100 + 1e-7) / 100;
        total += cost;
        return {
          p,
          qty,
          u: o[0],
          ur,
          s: best.s,
          r: best.r,
          mw: bag && Math.abs(best.mw - o[3]) >= 0.005 ? best.mw : null,
          cost,
        };
      });
      return { sub, lines, total: Math.round(total * 100) / 100, miss };
    }
    const priced = rows.filter(({ p }) => STORES.some((s) => rate(p, s.id) != null));
    const unpriced = rows.filter((r) => !priced.includes(r)).map((r) => r.p.name);
    let best = null;
    for (const sub of subsets) {
      const a = assign(sub);
      if (a.miss.length > unpriced.length) continue;
      const used = new Set(a.lines.filter(Boolean).map((l) => l.s));
      const score = a.total + trip * Math.max(0, used.size - 1);
      if (!best || score < best.score - 1e-9) best = { ...a, used, score };
    }
    const singles = STORES.map((s) => ({ s, a: assign([s.id]) })).filter(
      (x) => x.a.miss.length === unpriced.length,
    );
    return { rows, best, unpriced, singles };
  }
  function renderPlan() {
    const el = $("#planOut");
    const { rows, best, unpriced, singles } = optimize();
    if (!rows.length) {
      el.innerHTML =
        '<div class="card"><p class="big" style="color:var(--mut)">$0.00</p><p class="mut">Add items to your list and the cheapest store for each one appears here, grouped into one receipt per store.</p></div>';
      return;
    }
    if (!best || !best.lines.some(Boolean)) {
      el.innerHTML =
        '<div class="warn">None of the items on your list have prices yet. Add prices in the form below.</div>';
      return;
    }
    const byStore = {};
    best.lines.filter(Boolean).forEach((l) => (byStore[l.s] = byStore[l.s] || []).push(l));
    const cheapSingle = singles.slice().sort((a, b) => a.a.total - b.a.total)[0];
    const meatMissing = rows.some(({ p }) => meatOnly(p) && rate(p, "zubaidah") == null);
    let h =
      '<div class="total"><span class="big">' +
      money(best.total) +
      "</span><span><strong>" +
      best.used.size +
      " store" +
      (best.used.size > 1 ? "s" : "") +
      "</strong> · " +
      best.lines.filter(Boolean).length +
      " item" +
      (best.lines.filter(Boolean).length > 1 ? "s" : "") +
      "</span>";
    if (cheapSingle && best.used.size > 1 && cheapSingle.a.total - best.total > 0.005)
      h +=
        '<span class="save">Saves ' +
        money(cheapSingle.a.total - best.total) +
        " vs. only " +
        esc(cheapSingle.s.n) +
        "</span>";
    h += "</div>";
    if (unpriced.length)
      h +=
        '<div class="warn">No price yet for: ' +
        esc(unpriced.join(", ")) +
        ". Add a price to include " +
        (unpriced.length > 1 ? "them" : "it") +
        ".</div>";
    if (meatMissing)
      h += '<div class="warn">Meat needs a Zubaidah price, since meat is halal-only from Zubaidah.</div>';
    h +=
      '<div class="receipts">' +
      STORES.filter((s) => byStore[s.id])
        .map((s) => {
          const ls = byStore[s.id];
          const t = Math.round(ls.reduce((a, l) => a + l.cost, 0) * 100) / 100;
          return (
            '<div class="rcpt" style="--sc:' +
            s.c +
            '"><h3><span>' +
            esc(s.n) +
            '</span><span class="num">' +
            money(t) +
            "</span></h3>" +
            ls
              .map(
                (l) =>
                  '<div class="ln"><span>' +
                  esc(l.p.name) +
                  ' <span class="mut sm">' +
                  fmtQty(l.qty) +
                  " " +
                  esc(qlabel(l.p.unit, l.u, l.qty)) +
                  " @ " +
                  rmoney(l.ur) +
                  (l.mw != null
                    ? " (priced from its " +
                      esc(String(+l.mw.toFixed(2))) +
                      " lb " +
                      (Math.abs(l.mw - 1) < 0.005 ? "loose price" : "bag") +
                      ")"
                    : "") +
                  "</span></span><span>" +
                  money(l.cost) +
                  "</span></div>",
              )
              .join("") +
            '<div class="tot"><span>Subtotal</span><span>' +
            money(t) +
            "</span></div></div>"
          );
        })
        .join("") +
      "</div>";
    if (singles.length)
      h +=
        '<h3 style="margin-top:20px">If you shop at one store only</h3><div class="scroll"><table><tbody>' +
        singles
          .sort((a, b) => a.a.total - b.a.total)
          .map((x) => "<tr><td>" + esc(x.s.n) + '</td><td class="num">' + money(x.a.total) + "</td></tr>")
          .join("") +
        "</tbody></table></div>";
    else
      h +=
        '<p class="sm mut" style="margin-top:14px">No single store has prices for every item, so a one-store comparison isn\'t possible yet.</p>';
    el.innerHTML = h;
  }
  const fmtQty = (q) => String(+(+q).toFixed(2));

  // ---------- list ----------
  function renderList() {
    $("#plist").innerHTML = products
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((p) => '<option value="' + esc(p.name) + '">')
      .join("");
    const items = list.items
      .map((it) => ({ it, p: products.find((p) => p.id === it.id) }))
      .filter((r) => r.p);
    $("#emptyList").classList.toggle("hide", items.length > 0);
    $("#slist").innerHTML = items
      .map(
        ({ it, p }) =>
          "<li><span>" +
          esc(p.name) +
          '<span class="cat">' +
          esc(p.category) +
          '</span></span><input type="number" min="0" step="any" value="' +
          esc(it.qty) +
          '" data-q="' +
          esc(p.id) +
          '" aria-label="Quantity of ' +
          esc(p.name) +
          '"><select data-u="' +
          esc(p.id) +
          '" aria-label="Unit for ' +
          esc(p.name) +
          '">' +
          unitOpts(p.unit, qopt(p.unit, it.u)[0], p) +
          '</select><button class="x" data-rm="' +
          esc(p.id) +
          '" aria-label="Remove">✕</button></li>',
      )
      .join("");
  }
  function addToList(p, qty, u) {
    const cmp = p.unit || products.find((x) => x.id === p.id)?.unit;
    u = qopt(cmp, u)[0];
    const ex = list.items.find((i) => i.id === p.id);
    if (ex) {
      const eu = qopt(cmp, ex.u);
      ex.qty = cleanQty((+ex.qty || 0) + (qty * qopt(cmp, u)[3]) / eu[3]);
    } // same product again: add it in the unit already on the list
    else list.items.push(u === defU(cmp) ? { id: p.id, qty } : { id: p.id, qty, u });
    renderList();
    saveList();
  }
  const norm = (s) =>
    String(s || "")
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase();
  $("#addItem").onclick = () => {
    const n = norm($("#pick").value);
    const p = products.find((x) => norm(x.name) === n);
    const raw = $("#pqty").value.trim();
    const q = raw === "" ? 1 : +raw;
    if (!(q > 0) || q > MAXQ) {
      $("#pickHint").textContent = "Enter a quantity above 0" + (q > MAXQ ? " and up to " + MAXQ : "") + ".";
      return;
    }
    if (!p) {
      if (n) {
        if (editId) resetForm();
        $("#fname").value = $("#pick").value.trim();
        $("#fname").dispatchEvent(new Event("input"));
        $("#pickHint").textContent = "Not in the price list yet. Fill in its prices below, then save.";
        $("#fname").scrollIntoView({ behavior: "smooth", block: "center" });
        updLook();
      }
      return;
    }
    addToList(p, cleanQty(q), $("#punit").value);
    $("#pick").value = "";
    $("#pqty").value = 1;
    updPickUnit();
  };
  for (const id of ["#pick", "#pqty"])
    $(id).addEventListener("keydown", (e) => {
      if (e.key === "Enter") $("#addItem").click();
    });
  // show the unit next to Qty as you type: the saved product's unit, or the likely unit for a new name
  function updPickUnit() {
    const v = $("#pick").value.trim();
    const p = products.find((x) => norm(x.name) === norm(v));
    const g = !p && v ? guess(v) : null;
    const u = p ? p.unit : g?.u;
    const sel = $("#punit"),
      keep = sel.value;
    sel.disabled = !u;
    sel.innerHTML = u
      ? unitOpts(
          u,
          qopts(u, p).some((o) => o[0] === keep) &&
            sel.dataset.cmp === String(u) &&
            sel.dataset.pid === (p?.id || "")
            ? keep
            : defU(u),
          p,
        )
      : '<option value="">Unit</option>';
    sel.dataset.cmp = u || "";
    sel.dataset.pid = p?.id || "";
    $("#pickHint").textContent = p
      ? "Priced per " + ul(p.unit) + ". Pick another size if you're buying a different one."
      : g
        ? "New product, likely priced per " + ul(g.u) + ". Press Add to enter its prices."
        : HINT;
  }
  $("#pick").addEventListener("input", updPickUnit);
  $("#slist").addEventListener("change", (e) => {
    const uid = e.target.dataset.u;
    if (uid) {
      const it = list.items.find((i) => i.id === uid),
        p = products.find((x) => x.id === uid);
      if (it && p) {
        if (e.target.value === defU(p.unit)) delete it.u;
        else it.u = e.target.value;
        saveList();
      }
      return;
    }
    const id = e.target.dataset.q;
    if (!id) return;
    const it = list.items.find((i) => i.id === id);
    if (it) {
      it.qty = cleanQty(e.target.value);
      e.target.value = it.qty;
      saveList();
    }
  });
  $("#slist").addEventListener("click", (e) => {
    const id = e.target.dataset.rm;
    if (!id) return;
    list.items = list.items.filter((i) => i.id !== id);
    renderList();
    saveList();
  });
  $("#clearList").onclick = () => {
    if (!list.items.length) return;
    list.items = [];
    renderList();
    saveList();
  };
  $("#trip").oninput = (e) => {
    settings.trip = +e.target.value;
    $("#tripV").textContent = settings.trip;
    renderPlan();
    saveSettings();
  };

  // ---------- product form ----------
  $("#fcat").innerHTML = CATS.map((c) => "<option>" + c + "</option>").join("");
  function buildStoreForms() {
    const u = dim($("#funit").value);
    $("#sforms").innerHTML = STORES.map(
      (s) =>
        '<div class="sbox" id="sb-' +
        s.id +
        '" style="--sc:' +
        s.c +
        '"><h3>' +
        s.n +
        '</h3><div class="row"><div><label for="pr-' +
        s.id +
        '">Price $</label><input id="pr-' +
        s.id +
        '" type="number" min="0" step="0.01" inputmode="decimal"></div><div><label for="sz-' +
        s.id +
        '">Pack size</label><input id="sz-' +
        s.id +
        '" type="number" min="0" step="any" value="1"></div><div><label for="su-' +
        s.id +
        '">Unit</label><select id="su-' +
        s.id +
        '">' +
        SIZE[u].map((x) => "<option>" + x[0] + "</option>").join("") +
        '</select></div></div><div id="mo-' +
        s.id +
        '"></div><button type="button" class="linkb" data-more="' +
        s.id +
        '">+ Another size</button><div class="rate" id="rt-' +
        s.id +
        '"></div></div>',
    ).join("");
    updRates();
  }
  function addMoreRow(sid, e) {
    const u = dim($("#funit").value);
    const d = document.createElement("div");
    d.className = "row mrow";
    d.innerHTML =
      '<div><input class="mpr" type="number" min="0" step="0.01" inputmode="decimal" aria-label="Price $" placeholder="Price $"></div><div><input class="msz" type="number" min="0" step="any" value="1" aria-label="Pack size"></div><div><select class="msu" aria-label="Unit">' +
      SIZE[u].map((x) => "<option>" + x[0] + "</option>").join("") +
      '</select></div><button type="button" class="x nf mrm" aria-label="Remove this size">✕</button>';
    $("#mo-" + sid).append(d);
    if (e) {
      d.querySelector(".mpr").value = e.price;
      d.querySelector(".msz").value = e.size;
      if (SIZE[u].some((x) => x[0] === e.unit)) d.querySelector(".msu").value = e.unit;
    }
    return d;
  }
  function readForm() {
    const unit = $("#funit").value,
      prices = {};
    STORES.forEach((s) => {
      const pr = $("#pr-" + s.id).value;
      if (pr !== "") {
        prices[s.id] = {
          price: +pr,
          size: +$("#sz-" + s.id).value || 1,
          unit: $("#su-" + s.id).value,
          src: $("#pr-" + s.id).dataset.src || "manual",
          at: new Date().toISOString().slice(0, 10),
        };
      }
    });
    const more = {};
    STORES.forEach((s) => {
      const rows = [...$("#mo-" + s.id).querySelectorAll(".mrow")]
        .filter((r) => r.querySelector(".mpr").value !== "")
        .map((r) => ({
          price: +r.querySelector(".mpr").value,
          size: +r.querySelector(".msz").value || 1,
          unit: r.querySelector(".msu").value,
          src: "manual",
          at: new Date().toISOString().slice(0, 10),
        }));
      if (rows.length) more[s.id] = rows;
    });
    return {
      name: $("#fname").value.trim().replace(/\s+/g, " "),
      category: $("#fcat").value,
      unit,
      prices,
      ...(Object.keys(more).length ? { more } : {}),
    };
  }
  function updRates() {
    const p = readForm();
    $("#bagNote").classList.toggle("hide", p.unit !== "lb");
    const meat = meatOnly(p);
    $("#meatNote").classList.toggle("hide", !meat);
    $("#fishNote").classList.toggle("hide", !(p.category === "Meats" && !meat));
    STORES.forEach((s) => {
      const r = rate(p, s.id),
        off = meat && s.id !== "zubaidah";
      $("#sb-" + s.id).classList.toggle("off", off);
      for (const k of ["pr-", "sz-", "su-"]) $("#" + k + s.id).disabled = off;
      $("#sb-" + s.id)
        .querySelectorAll(".mrow input,.mrow select,.mrow button,[data-more]")
        .forEach((x) => (x.disabled = off));
      const src = $("#pr-" + s.id).dataset.src;
      const os = offers(p, s.id);
      const bagTxt = (o) => {
        const w = +o.w.toFixed(2);
        return p.unit === "lb" && Math.abs(w - 1) >= 0.005
          ? ' <span class="mut">· ' + esc(String(w)) + " lb bag</span>"
          : "";
      };
      $("#rt-" + s.id).innerHTML =
        r != null
          ? os
              .map(
                (o, i) =>
                  "<div>" +
                  (o.r === r ? "<strong>" + money(o.r) + "</strong>" : money(o.r)) +
                  " per " +
                  UL[p.unit] +
                  bagTxt(o) +
                  (i === 0 && src === "estimate" ? ' <span class="cat">estimate</span>' : "") +
                  "</div>",
              )
              .join("")
          : meat && s.id !== "zubaidah"
            ? '<span class="mut">Not used (halal)</span>'
            : '<span class="mut">No price</span>';
    });
  }
  function updLook() {
    const n = $("#fname").value.trim();
    if (!n) {
      $("#look").innerHTML = "";
      return;
    }
    const q = encodeURIComponent(n);
    $("#look").innerHTML =
      '<span class="mut">Look it up:</span><a href="https://www.walmart.com/search?q=' +
      q +
      '" target="_blank" rel="noopener">Walmart search</a><a href="https://www.wegmans.com/shop/search?query=' +
      q +
      '" target="_blank" rel="noopener">Wegmans search</a>';
  }
  let curDim = "lb",
    touched = { c: false, u: false },
    autoSet = false;
  $("#funit").onchange = (e) => {
    if (e && e.isTrusted) touched.u = true;
    if (dim($("#funit").value) === curDim) {
      updRates();
      return;
    }
    curDim = dim($("#funit").value);
    const keep = STORES.map((s) => [
      $("#pr-" + s.id).value,
      $("#sz-" + s.id).value,
      $("#pr-" + s.id).dataset.src,
      [...$("#mo-" + s.id).querySelectorAll(".mrow")].map((r) => ({
        price: r.querySelector(".mpr").value,
        size: r.querySelector(".msz").value,
      })),
    ]);
    buildStoreForms();
    STORES.forEach((s, i) => {
      $("#pr-" + s.id).value = keep[i][0];
      $("#sz-" + s.id).value = keep[i][1];
      if (keep[i][2]) $("#pr-" + s.id).dataset.src = keep[i][2];
      keep[i][3].forEach((e) => addMoreRow(s.id, e));
    });
    updRates();
  };
  $("#fcat").onchange = (e) => {
    touched.c = true;
    updRates();
  };
  let gT,
    aiAsked = "";
  function applyGuess(c, u, how) {
    let ch = [];
    if (!touched.c && $("#fcat").value !== c) {
      $("#fcat").value = c;
      ch.push(c);
    }
    if (!touched.u && $("#funit").value !== u) {
      $("#funit").value = u;
      $("#funit").onchange();
      ch.push(UL[u]);
    } else updRates();
    autoSet = true;
    $("#guessNote").textContent =
      "Set to " +
      $("#fcat").value +
      ", per " +
      UL[$("#funit").value] +
      (how || "") +
      ". Change either if it's wrong.";
  }
  $("#fname").oninput = () => {
    updLook();
    if (editId) {
      updRates();
      return;
    }
    const n = $("#fname").value.trim();
    clearTimeout(gT);
    if (!n) {
      $("#guessNote").textContent = "";
      return;
    }
    const g = guess(n);
    if (g) {
      applyGuess(g.c, g.u, "");
      return;
    }
    // the name no longer matches: undo an earlier automatic guess (e.g. "corn" while typing "cornstarch")
    $("#guessNote").textContent = "";
    if (autoSet) {
      autoSet = false;
      if (!touched.c) $("#fcat").value = "Dairy";
      if (!touched.u && $("#funit").value !== "lb") {
        $("#funit").value = "lb";
        $("#funit").onchange();
      } else updRates();
    }
    if (!sample) return;
    gT = setTimeout(async () => {
      if (n.length < 3 || aiAsked === n || $("#fname").value.trim() !== n) return;
      aiAsked = n;
      try {
        const r = await sample.json(
          'Classify this grocery product for a price comparison app: "' +
            n +
            '". Reply JSON only: {"category": one of "Dairy","Vegetables","Fruits","Cereals","Meats" (Meats includes poultry and fish; Cereals includes grains, rice, flour, bread, pasta, lentils), "compare": one of "lb","each","gal","box12","box18" (how shoppers compare its price: weight lb, per piece, liquid gallon, or egg boxes)}.',
          { modelTier: "quick" },
        );
        if ($("#fname").value.trim() === n && r && CATS.includes(r.category) && CMP[r.compare])
          applyGuess(r.category, r.compare, " (suggested by Claude)");
      } catch (e) {}
    }, 900);
  };
  $("#sforms").addEventListener("click", (e) => {
    const m = e.target.closest("[data-more]");
    if (m) {
      addMoreRow(m.dataset.more).querySelector(".mpr").focus();
      return;
    }
    const rm = e.target.closest(".mrm");
    if (rm) {
      rm.closest(".mrow").remove();
      updRates();
    }
  });
  $("#sforms").addEventListener("input", (e) => {
    if (e.target.id.startsWith("pr-")) e.target.dataset.src = "manual";
    updRates();
  });
  $("#sforms").addEventListener("change", updRates);
  function resetForm() {
    editId = null;
    touched = { c: false, u: false };
    autoSet = false;
    $("#guessNote").textContent = "";
    $("#fname").value = "";
    $("#fcat").value = "Dairy";
    $("#funit").value = "lb";
    curDim = "lb";
    buildStoreForms();
    updLook();
    $("#formTitle").textContent = "Add a product to the price list";
    $("#cancelEdit").classList.add("hide");
    $("#save").textContent = "Save product";
  }
  function loadForm(p) {
    editId = p.id;
    touched = { c: true, u: true };
    $("#guessNote").textContent = "";
    $("#fname").value = p.name;
    $("#fcat").value = p.category;
    $("#funit").value = p.unit;
    curDim = dim(p.unit);
    buildStoreForms();
    STORES.forEach((s) => {
      const e = p.prices?.[s.id];
      if (e) {
        $("#pr-" + s.id).value = e.price;
        $("#sz-" + s.id).value = e.size;
        $("#su-" + s.id).value = e.unit;
        $("#pr-" + s.id).dataset.src = e.src || "manual";
      }
      (Array.isArray(p.more?.[s.id]) ? p.more[s.id] : []).forEach((m) => addMoreRow(s.id, m));
    });
    updRates();
    updLook();
    $("#formTitle").textContent = "Edit " + p.name;
    $("#cancelEdit").classList.remove("hide");
    $("#save").textContent = "Save changes";
  }
  $("#cancelEdit").onclick = resetForm;
  $("#save").onclick = async () => {
    const f = readForm();
    const m = $("#fmsg");
    if (!f.name) {
      m.textContent = "Give the product a name first.";
      return;
    }
    const bad = [
      ...Object.entries(f.prices),
      ...Object.entries(f.more || {}).flatMap(([s, a]) => a.map((e) => [s, e])),
    ].find(([s, e]) => !(e.price > 0) || !(e.size > 0));
    if (bad) {
      m.textContent = STORES.find((s) => s.id === bad[0]).n + ": price and size must be above 0.";
      return;
    }
    if (editId && !products.some((p) => p.id === editId)) {
      m.textContent = "This product was deleted while you were editing it. Saving it as a new product.";
      editId = null;
    }
    const dup = products.find((p) => norm(p.name) === norm(f.name) && p.id !== editId);
    if (dup) {
      m.textContent = '"' + f.name + '" is already in the list. Use Edit on the Price list tab to change it.';
      return;
    }
    const id = editId || "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    $("#save").disabled = true;
    try {
      await putProduct({ id, ...f, updated: new Date().toISOString().slice(0, 10) });
      m.textContent = m.textContent.startsWith("This product was deleted")
        ? "Saved " + f.name + " again as a new product."
        : "Saved " + f.name + ".";
      const wasNew = !editId;
      resetForm();
      if (wasNew && $("#pickHint").textContent.startsWith("Not in")) {
        addToList(
          { id, unit: f.unit },
          +$("#pqty").value || 1,
          $("#punit").dataset.cmp === f.unit ? $("#punit").value : "",
        );
        $("#pick").value = "";
        $("#pqty").value = 1;
        updPickUnit();
        $("#pickHint").textContent = "Added to your list.";
      }
    } catch (e) {
      m.textContent = "Could not save: " + (e.message || e.code);
    } finally {
      $("#save").disabled = false;
    }
  };

  // ---------- estimate with Claude ----------
  let sample = null;
  $("#estimate").onclick = async () => {
    const m = $("#fmsg");
    const f = readForm();
    if (!f.name) {
      m.textContent = "Type a product name first.";
      return;
    }
    if (!sample) {
      m.textContent = "Estimates are not available in this view.";
      return;
    }
    $("#estimate").disabled = true;
    m.textContent = "Asking Claude for typical prices…";
    try {
      const area = settings.area ? " in or near " + settings.area : " in the United States";
      const r = await sample.json(
        "Give typical current regular shelf prices at Walmart and at Wegmans" +
          area +
          ' for the grocery product: "' +
          f.name +
          '" (category ' +
          f.category +
          '). Use the most common package size. Reply with JSON only: {"walmart":{"price":number,"size":number,"unit":string,"note":string},"wegmans":{...}}. unit must be one of: ' +
          SIZE[dim(f.unit)].map((x) => x[0]).join(", ") +
          ". If you have no reasonable idea for a store, use null for it.",
        { modelTier: "quick" },
      );
      let n = 0;
      for (const s of ["walmart", "wegmans"]) {
        const e = r && r[s];
        if (e && +e.price > 0) {
          $("#pr-" + s).value = (+e.price).toFixed(2);
          $("#sz-" + s).value = +e.size || 1;
          if (SIZE[dim(f.unit)].some((x) => x[0] === e.unit)) $("#su-" + s).value = e.unit;
          $("#pr-" + s).dataset.src = "estimate";
          n++;
        }
      }
      updRates();
      m.textContent = n
        ? "Filled " +
          n +
          " estimate" +
          (n > 1 ? "s" : "") +
          ". These are typical prices, not live ones: check and adjust before saving."
        : "Claude had no confident estimate. Enter prices manually.";
    } catch (e) {
      m.textContent =
        e.code === "not_granted"
          ? "Estimates were not allowed."
          : "Estimate failed: " + (e.message || e.code);
    } finally {
      $("#estimate").disabled = false;
    }
  };

  // ---------- price table ----------
  function renderCats() {
    $("#cats").innerHTML = ["All", ...CATS]
      .map(
        (c) =>
          '<button class="chip' +
          (c === catF ? " on" : "") +
          '" data-c="' +
          c +
          '">' +
          c +
          ' <span class="mut">' +
          (c === "All" ? products.length : products.filter((p) => p.category === c).length) +
          "</span></button>",
      )
      .join("");
  }
  $("#cats").onclick = (e) => {
    const b = e.target.closest("[data-c]");
    if (!b) return;
    catF = b.dataset.c;
    renderCats();
    renderTable();
  };
  $("#q").oninput = renderTable;
  $("#area").onchange = (e) => {
    settings.area = e.target.value.trim();
    saveSettings();
  };
  function renderTable() {
    const q = $("#q").value.trim().toLowerCase();
    const rows = products
      .filter((p) => (catF === "All" || p.category === catF) && (!q || p.name.toLowerCase().includes(q)))
      .sort((a, b) => CATS.indexOf(a.category) - CATS.indexOf(b.category) || a.name.localeCompare(b.name));
    $("#emptyPrices").classList.toggle("hide", products.length > 0);
    clearTimeout(delT);
    pendingDel = null;
    $("#ptable tbody").innerHTML =
      rows
        .map((p) => {
          const rs = STORES.map((s) => rate(p, s.id));
          const min = Math.min(...rs.filter((r) => r != null));
          return (
            "<tr><td><strong>" +
            esc(p.name) +
            '</strong><span class="cat">' +
            esc(p.category) +
            "</span>" +
            (p.updated ? '<span class="src">updated ' + esc(p.updated) + "</span>" : "") +
            "</td><td>per " +
            ul(p.unit) +
            "</td>" +
            STORES.map((s, i) => {
              const r = rs[i],
                bo = bestOffer(p, s.id),
                e = bo?.e,
                n = offers(p, s.id).length;
              if (r == null)
                return (
                  '<td class="num mut">' + (meatOnly(p) && s.id !== "zubaidah" ? "halal: n/a" : "–") + "</td>"
                );
              return (
                '<td class="num"><span class="' +
                (r === min ? "best" : "") +
                '">' +
                rmoney(r) +
                '</span><span class="src">' +
                money(e.price) +
                " / " +
                esc(e.size) +
                " " +
                esc(e.unit) +
                (e.src === "estimate" ? " · estimate" : e.src === "web" ? " · from website" : "") +
                (n > 1 ? " · " + n + " sizes" : "") +
                "</span></td>"
              );
            }).join("") +
            '<td class="num" style="white-space:nowrap"><button class="x" data-add="' +
            esc(p.id) +
            '" title="Add to list">+ List</button> <button class="x" data-ed="' +
            esc(p.id) +
            '">Edit</button> <button class="x" data-del="' +
            esc(p.id) +
            '" aria-label="Delete">✕</button></td></tr>'
          );
        })
        .join("") ||
      (products.length
        ? '<tr><td colspan="7" class="mut">No products match ' +
          (q ? '"' + esc($("#q").value.trim()) + '"' : "") +
          (q && catF !== "All" ? " in " : "") +
          (catF !== "All" ? esc(catF) : "") +
          ".</td></tr>"
        : "");
  }
  let pendingDel = null,
    delT;
  $("#ptable").addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const p = products.find((x) => x.id === (b.dataset.add || b.dataset.ed || b.dataset.del));
    if (!p) return;
    if (b.dataset.add) {
      addToList(p, 1);
      b.textContent = "Added";
      setTimeout(() => (b.textContent = "+ List"), 1200);
    } else if (b.dataset.ed) {
      location.hash = "#plan";
      loadForm(p);
      setTimeout(() => $("#fname").scrollIntoView({ behavior: "smooth", block: "center" }), 50);
    } else if (b.dataset.del) {
      if (pendingDel !== p.id) {
        clearTimeout(delT);
        $("#ptable")
          .querySelectorAll("[data-del]")
          .forEach((x) => (x.textContent = "✕"));
        pendingDel = p.id;
        b.textContent = "Delete?";
        delT = setTimeout(() => {
          pendingDel = null;
          b.textContent = "✕";
        }, 3000);
        return;
      }
      clearTimeout(delT);
      pendingDel = null;
      list.items = list.items.filter((i) => i.id !== p.id);
      saveList();
      await delProduct(p.id).catch(err);
    }
  });

  function renderAll() {
    renderList();
    renderPlan();
    renderCats();
    renderTable();
    $("#trip").value = settings.trip || 0;
    $("#tripV").textContent = settings.trip || 0;
    if (document.activeElement !== $("#area")) $("#area").value = settings.area || "";
  }

  // ---------- boot ----------
  route();
  buildStoreForms();
  lsLoad();
  renderAll();
  (async () => {
    for (let i = 0; i < 30 && !(window.claude && window.claude.use); i++)
      await new Promise((r) => setTimeout(r, 100));
    const c = window.claude;
    if (!c || !c.use) {
      $("#status").textContent = "Saved in this browser only";
      return;
    }
    sample = await c.use("sample").catch(() => null);
    $("#estimate").classList.toggle("hide", !sample);
    db = await c.use("db").catch(() => null);
    if (!db) {
      $("#status").textContent = "Saved in this browser only (sign in to sync)";
      return;
    }
    products = [];
    list = { items: [] };
    renderAll();
    const tm = setTimeout(() => {
      $("#status").textContent = "Saved data can't be reached yet…";
    }, 10000);
    db.collection("products").onSnapshot(
      (s) => {
        if (!s.metadata.fromCache) {
          clearTimeout(tm);
          $("#status").textContent = "Synced · " + s.size + " product" + (s.size === 1 ? "" : "s");
        }
        products = cleanProducts(s.docs.map((d) => ({ ...d.data(), id: d.id })));
        renderAll();
      },
      (e) => {
        clearTimeout(tm);
        $("#status").textContent = "Sync stopped: " + (e.code || "error");
      },
    );
    db.doc("state/list").onSnapshot(
      (s) => {
        if (s.metadata.hasPendingWrites) return;
        list = cleanList(s.exists ? s.data() : null);
        renderList();
        renderPlan();
      },
      () => {},
    );
    db.doc("state/settings").onSnapshot(
      (s) => {
        if (s.metadata.hasPendingWrites) return;
        settings = s.exists ? { ...s.data() } : {};
        renderAll();
      },
      () => {},
    );
  })();
}
