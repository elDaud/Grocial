// Grocial app logic. Loaded by index.html; everything lives in this block so nothing leaks to window.
// Sections, in order:
//   feature switches ..... COMMUNITY: turns the shared price list and Save together on or off; FEEDBACK_URL: the feedback form
//   units and sizes ...... stores, categories, size conversions, auto-detect rules (GUESS), shopping-list units
//   storage .............. localStorage (outside Claude) or Claude's synced db; cleaning of saved data
//   tabs ................. #plan / #shop / #prices / #budget / #settings routing; #trips opens Trip settings on the plan
//   app settings ......... Settings tab: text size, button size and colours, kept on this device only
//   optimizer ............ cost of each line at each store (bag-to-bag matching); store choice is js/optimizer.js
//   settings ............. Trip settings: sliders the optimizer reads: min basket, min savings, trip cost, store limit, Zubaidah stop
//   list ................. shopping list: product, qty, unit, add/remove
//   product form ......... add/edit a product, several sizes per store, auto-detect, halal/fish rules
//   estimate with Claude . optional typical-price estimates (only inside Claude)
//   starter prices ....... data/starter-prices.json, loaded on a first visit; Reset to starter prices
//   price table .......... search, category filter, edit/delete
//   new version check .... reloads the page when the site has a newer version, unless you are in the middle of something
//   home screen tip ...... the Install button beside the ? on phones, its panel, and the same panel from Settings
//   moving data .......... iPhone: Copy my data in the browser, Paste my data in the home screen app
//   shelf label scan ..... one label to a price: js/label.js parses it, the receipt scan's names, review row and saving do the rest
//   receipt scan ......... photo to trip and prices: js/receipt-reader.js reads, js/receipt.js parses, this reviews and saves
//   boot ................. load data and connect to Claude when available
{
  // ---------- feature switches ----------
  // COMMUNITY: the shared price list (data/community-prices.json) and the Save together button. Set it to false to
  // turn both off for everyone: no shared prices are loaded or added to price lists, Save together and the
  // "From the community" section disappear, and nobody's saved data is touched. Sharing with friends by link or
  // file is separate and keeps working. Everything it controls is listed in docs/community-prices.md.
  const COMMUNITY = window.GROCIAL_COMMUNITY !== false && true;

  // FEEDBACK_URL: where the feedback form sends notes, a Google Apps Script (tools/feedback) that saves them in its
  // owner's Google Drive. Empty = no feedback link.
  const FEEDBACK_URL = window.GROCIAL_FEEDBACK ?? "https://script.google.com/macros/s/AKfycbwolbW223tZhfNbD9WepjeAgHZvFvwQUcUQI_2Xy1B5uf6qNNbp_cAREgySVfZ-KnjCdg/exec";

  // ---------- units and sizes ----------
  // the store list is saved data (state/stores), edited in the Stores panel on the Price list tab. These four are
  // the starting list for anyone who hasn't changed it; their ids are what saved prices, lists and trips use.
  // In memory a store is { id, n: name, c: colour, on, archived, tags, search, est }.
  //   on: false ... kept with its prices but not compared; archived: a date, hidden everywhere but old budget trips
  //   tags ........ "halal-meat" marks a store meat may be bought at (the halal rule)
  //   search ...... a store search link with {q} where the product name goes
  //   est ......... included in "Estimate with Claude"
  const DEFAULT_STORES = [
    { id: "walmart", n: "Walmart", c: "#2a64c5", search: "https://www.walmart.com/search?q={q}", est: true },
    { id: "wegmans", n: "Wegmans", c: "#8a4b2f", search: "https://www.wegmans.com/shop/search?query={q}", est: true },
    { id: "zubaidah", n: "Zubaidah", c: "#1f7a4c", tags: ["halal-meat"] },
    { id: "alaqsa", n: "Al-Aqsa", c: "#b8770a" },
  ];
  // colours for new stores, picked in order, skipping ones already used
  const PALETTE = ["#0b6e8a", "#7a3e9d", "#c2410c", "#4d7c0f", "#be185d", "#1d4ed8", "#a16207", "#0f766e", "#6d28d9", "#b91c1c", "#475569", "#15803d"];
  const HALAL = "halal-meat";
  let storeList = DEFAULT_STORES.map((s) => ({ ...s })), // every store, archived ones too, in display order
    STORES = []; // the stores compared: active and not archived, in display order
  const storeById = (id) => storeList.find((s) => s.id === id) || null;
  const halalAt = (id) => !!storeById(id)?.tags?.includes(HALAL);
  const halalStores = () => STORES.filter((s) => halalAt(s.id));
  // "Zubaidah", "Zubaidah or Halal Hub", or "a halal store" when none is active
  const halalNames = () => {
    const h = halalStores().map((s) => s.n);
    return h.length ? (h.length > 1 ? h.slice(0, -1).join(", ") + " or " + h.at(-1) : h[0]) : "a halal store";
  };
  function applyStores() {
    STORES = storeList.filter((s) => s.on !== false && !s.archived);
  }
  applyStores();
  const CATS = ["Dairy", "Vegetables", "Fruits", "Cereals", "Meats", "Spices", "Condiments", "Snacks", "Miscellaneous"];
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
  // the pack unit a store's price starts on: the compare-by unit itself (a dozen for a box of 12), so a
  // $2.97 box of eggs isn't read as $2.97 a single egg
  const natU = (cmp) => (cmp === "box12" ? "dozen" : cmp === "box18" ? "box of 18" : SIZE[dim(cmp)][0][0]);
  // keyword -> [category, compare-by]; first match wins, so longer/more specific words come first
  // Fish and seafood are in Meats but are halal from any store, so they skip the Zubaidah-only rule
  const FISH =
    /\b(fish|seafood|salmon|tilapia|shrimps?|prawns?|cod|tuna|catfish|swai|basa|pollock|haddock|halibut|snapper|trout|mackerel|sardines?|pomfret|rohu|hilsa|kingfish|mahi|whiting|crabs?|lobsters?|scallops?|clams?|mussels?|squid|calamari)\b/;
  const isFish = (name) => FISH.test(String(name || "").toLowerCase());
  // spices and condiments come first, so "garlic powder", "black pepper" or "tomato ketchup" don't land in Vegetables
  const SPICE =
    /\b(spices?|masala|garam|turmeric|haldi|cumin|jeera|zeera|cinnamon|cardamom|elaichi|cloves|nutmeg|mace|paprika|cayenne|oregano|thyme|rosemary|basil leaves|bay leaf|bay leaves|fenugreek seeds|kasuri methi|saffron|zaatar|za'atar|sumac|allspice|star anise|fennel seeds?|saunf|ajwain|carom|nigella|kalonji|mustard seeds?|poppy seeds?|sesame seeds?|peppercorns?|black pepper|white pepper|red pepper flakes|chil(i|e|li) (powder|flakes)|red chil(i|e|li) powder|curry powder|garlic powder|onion powder|ginger powder|coriander (powder|seeds?)|dhania powder|seasoning|salt)\b/;
  const CONDIMENT =
    /\b(ketchup|catsup|mustard|mayo(nnaise)?|sauces?|sriracha|salsa|chutney|pickles?|achaar|achar|relish|vinegar|soy|tahini|hummus|pesto|dressing|honey|jam|jelly|syrup|molasses|(olive|vegetable|canola|corn|sunflower|mustard|sesame|avocado|coconut|cooking) oil|oil|tomato paste|ginger garlic paste|(garlic|ginger) paste)\b/;
  const MEAT =
    /\b(chicken|beef|lamb|mutton|goat|veal|turkey|steaks?|ribeye|sirloin|brisket|shanks?|mince|ground (beef|lamb|goat|turkey)|kebabs?|kabobs?|kofta|keema|qeema|meat|meats|meatballs?|liver|gizzards?|wings?|thighs?|drumsticks?|breasts?|legs?|leg (pieces?|quarters?)|boneless|bone[ -]?in|bones?|tenders?|nuggets?|ribs|chops|sausages?|pepperoni|salami|hot ?dogs?|franks?|frankfurters?|wieners?|bacon|ham|jerky|bologna|chorizo|pastrami|corned beef|patty|patties|shawarma|gyros?|deli|sujuk|sucuk|basturma|pastirma|nihari|haleem)\b/;
  const BUNS = /\b(hot ?dog|hamburger|burger|slider) (buns?|rolls?)\b/;
  // a name with a meat word in it, whatever its category: the form warns when it isn't saved under Meats
  const looksMeat = (name) => {
    const n = String(name || "").toLowerCase();
    return MEAT.test(n) && !BUNS.test(n) && !isFish(n);
  };
  // snacks are matched first, so "potato chips" or "salt and vinegar chips" don't land in Vegetables or Condiments;
  // never for a name with a meat or fish word (halal rule) or for ice cream
  const SNACK =
    /\b(chips|crisps|crackers?|cookies?|biscuits?|popcorn|pretzels?|rusks?|snacks?$|snack (mix|packs?|cakes?)|trail mix|(granola|protein|energy|cereal|snack|candy|chocolate) bars?|rice cakes?|cheesecakes?|cupcakes?|brownies?|dough?nuts?|namkeen|nimk?o|bhujia|chevda|chivda|gumm(y|ies)|marshmallows?|doritos|cheetos|pringles|oreos?|takis)\b/;
  const GUESS = [
    [/\b(oil|vinegar|syrup|soy sauce)\b/, "Condiments", "gal"],
    [SPICE, "Spices", "lb"],
    [CONDIMENT, "Condiments", "lb"],
    [/\b(juices?|coconut water|nectar|lemonade|limeade)\b/, "Fruits", "gal"],
    // buns for burgers and hot dogs are bread, not meat
    [BUNS, "Cereals", "each"],
    // meat comes before dairy and grains, so "butter chicken" or "chicken cheese kebab" is meat (halal rule)
    [FISH, "Meats", "lb"],
    [MEAT, "Meats", "lb"],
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
    [
      /\b(cereal|oats|oatmeal|granola|muesli|corn ?flakes|cheerios|rice|basmati|flour|atta|pasta|spaghetti|noodles|bread|pita|naan|roti|chapatt?is?|parathas?|tortillas?|bagels?|quinoa|couscous|bulgur|semolina|sooji|suji|rava|besan|poha|barley|lentils?|dal|daal|beans)\b/,
      "Cereals",
      "lb",
    ],
    [/\b(chocolates?|cand(y|ies)|nuts|almonds?|cashews?|pistachios?|walnuts?|pecans?|peanuts?|hazelnuts?)\b/, "Snacks", "lb"],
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
    if (SNACK.test(n) && !(MEAT.test(n) || FISH.test(n)) && !/\bice cream\b/.test(n)) return { c: "Snacks", u: "lb" };
    for (const [re, c, u] of GUESS) if (re.test(n)) return { c, u };
    return null;
  }
  const $ = (s) => document.querySelector(s);
  // a red bin icon for Delete (tap twice: the first tap asks "Delete?")
  const TRASH =
    '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/></svg>';
  const esc = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
  // shared names arrive as typed ("milk"); a new product gets a capital first letter ("Milk")
  const capFirst = (t) => String(t).charAt(0).toUpperCase() + String(t).slice(1);
  const money = (n) =>
    Number.isFinite(+n)
      ? (n < 0 ? "-$" : "$") + (Math.round((Math.abs(n) + 1e-9) * 100) / 100).toFixed(2)
      : "–";
  // rates: cents ($1.33); only rates under 10 cents get more decimals, so they never show $0.00
  const rmoney = (r) => {
    if (!Number.isFinite(r)) return "–";
    if (r >= 0.1) return money(r); // shoppers read cents; extra decimals only for rates under 10 cents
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
  // what a product comes in: the word shown with its size ("box of 16 oz"). p.cont is your own choice ("none": sold
  // loose), else the usual one by its name. Only a word: prices are always compared by weight, volume or piece
  const CONTS = ["bag", "box", "pack", "packet", "bottle", "can", "jar", "tub", "carton"];
  const USUAL_CONT = [
    ["can", "canned|soup|tuna|coconut milk|condensed milk|evaporated milk|tomato paste|baked beans"],
    ["carton", "almond milk|oat milk|soy milk|creamer|half and half|buttermilk|(heavy|whipping) cream|broth|stock"],
    ["jar", "(peanut|almond|cashew) butter|jam|jelly|pickles?|achaar|salsa|(pasta|pizza) sauce|honey|mayo(nnaise)?|ghee|olives"],
    ["tub", "ice cream|yogurt|curd|dahi|sour cream|cottage cheese|hummus|margarine"],
    ["bottle", "oil|ketchup|vinegar|syrup|juice|lemonade|mango drink|(soy|hot) sauce|mustard|dressing|shampoo|detergent|dish soap"],
    ["packet", "chips|chocolates?(?! (?:milk|syrup|cake))|candy|cookies|biscuits|pakoda"],
    ["bag", "flour|atta|maida|besan|rice|sugar|lentils?|dal|chickpeas|(dried|dry|black|kidney|pinto) beans|coffee|almonds|cashews|frozen (peas|corn|vegetables|fruit)|shredded coconut|bread|buns|bagels"],
    ["box", "pasta|spaghetti|macaroni|penne|rotini|lasagna|cereal|corn flakes|crackers|tea|butter|granola bars"],
    ["pack", "cheese|paneer|tortillas?|parathas?|naan|tofu|noodles|yeast|soya chunks|masala|pizza crust"],
  ].map(([c, re]) => [c, new RegExp("\\b(?:" + re + ")\\b")]);
  const usualCont = (p) => {
    if (["Vegetables", "Fruits", "Meats"].includes(p.category) && !/\b(frozen|canned)\b/i.test(p.name)) return null;
    const n = String((p.base || p).name || "").toLowerCase();
    return (USUAL_CONT.find(([, re]) => re.test(n)) || [null])[0];
  };
  const contOf = (p) => (!p || String(p.unit).startsWith("box") ? null : p.cont === "none" ? null : CONTS.includes(p.cont) ? p.cont : usualCont(p));
  const conts = (c) => c + (c === "box" ? "es" : "s");
  const nCont = (n, c) => n + " " + (n === 1 ? c : conts(c));
  // a price's size in words: "box of 16 oz", "bag", "pack of 4"; "5 lb" when it isn't in anything
  function sizeWords(p, e) {
    const c = contOf(p);
    if (!c) return e.size + " " + e.unit;
    return e.unit === "each" ? (+e.size === 1 ? c : c + " of " + e.size) : c + " of " + e.size + " " + e.unit;
  }
  // w (in lb or gal) the way the stores' prices write it: 1 lb of pasta is "16 oz"
  function asSold(p, w) {
    if (contOf(p))
      for (const st of STORES) {
        const o = offers(p, st.id).find((x) => Math.abs(x.w - w) < 0.005);
        if (o) return o.e.size + " " + o.e.unit;
      }
    return +w.toFixed(2) + " " + (p?.unit === "gal" ? "gal" : "lb");
  }
  // 1 lb with no container is the loose price, not a pack
  const loose = (p, w) => p.unit === "lb" && Math.abs(w - 1) < 0.005 && !contOf(p);
  // bag sizes: a per-lb product sold in a fixed bag at a store (e.g. Walmart $4.99 for a 4 lb bag of oranges) can be bought by the bag
  // a pack's size as kept in its option: 1.5 qt is 0.375 gal, so gallons need more digits than pounds
  const packW = (unit, w) => +(+w).toFixed(unit === "gal" ? 4 : 2);
  const bagOpt = (w, p) => {
    const n = String(packW(p?.unit, w)),
      c = contOf(p) || "bag",
      z = asSold(p, +n);
    return ["bag:" + n, c + " of " + z, conts(c) + " of " + z, +n];
  };
  function bagOpts(p) {
    if (!p || !(p.unit === "lb" || (p.unit === "gal" && contOf(p)))) return [];
    const m = new Map();
    for (const st of STORES)
      for (const o of offers(p, st.id)) {
        const w = packW(p.unit, o.w);
        if (loose(p, w) || (p.unit === "gal" && QOPTS.gal.some((x) => Math.abs(x[3] - o.w) < 0.005))) continue; // qt, half gal: in the list already
        if (!m.has(w)) m.set(w, []);
        if (!m.get(w).includes(st.n)) m.get(w).push(st.n);
      }
    return [...m]
      .sort((a, b) => a[0] - b[0])
      .map(([w, ss]) => {
        const o = bagOpt(w, p);
        o.push(o[2] + " (" + ss.join(", ") + ")");
        return o;
      });
  }
  const baseOpts = (cmp, p) => {
    const os = String(cmp).startsWith("box") ? QOPTS.box : QOPTS[cmp] || QOPTS.each,
      c = cmp === "each" && contOf(p);
    return c ? os.map((o) => (o[0] === "each" ? ["each", c, conts(c), 1] : o)) : os;
  };
  // kinds: a product's labelled prices ("Honeycrisp", "Gala"), each with the stores that sell it, cheapest first.
  // A list line names the kind it wants in k, apart from its unit: 2 bags of 3 lb (u) of Honeycrisp (k)
  function kindsOf(p) {
    if (!p) return [];
    const by = new Map();
    for (const s of STORES)
      for (const { lab, r } of offers(p.base || p, s.id)) {
        const k = nameKey(lab);
        if (!k) continue;
        if (!by.has(k)) by.set(k, { lab, at: [] });
        const at = by.get(k).at,
          x = at.find((a) => a.s === s);
        x ? (x.r = Math.min(x.r, r)) : at.push({ s, r });
      }
    for (const k of by.values()) k.at.sort((a, b) => a.r - b.r);
    return [...by.values()];
  }
  // a product as one of its kinds: its name says so and only that kind's prices count (see offers). base: the saved product
  const kinded = (p, k) => (p && k ? { ...p, name: p.name + " (" + k + ")", kind: k, base: p } : p);
  const itemP = (it) => kinded(products.find((p) => p.id === it.id), it.k);
  // the sizes to buy a product in. A kind sold by the lb: loose, and the bags it comes in, and nothing it isn't sold as
  const PRODUCE = ["Fruits", "Vegetables"];
  function qopts(cmp, p) {
    const base = baseOpts(cmp, p),
      bags = bagOpts(p);
    if (!p?.kind || cmp !== "lb") return [...base, ...bags];
    const byLb = !bags.length || STORES.some((s) => offers(p, s.id).some((o) => loose(p, o.w)));
    const lb = [...base[0]];
    if (PRODUCE.includes(p.category)) lb[4] = "lb (loose)";
    // one size only: just its name. Several: each with its price and stores
    const many = bags.length + byLb > 1;
    for (const b of bags) b[4] = asSold(p, b[3]) + " " + (contOf(p) || "bag") + (many ? ", " + money(bagCost(p, b[3])) + b[4].replace(/^.*(?= \()/, "") : "");
    return [...(byLb ? [lb] : []), ...bags];
  }
  const defU = (cmp) => (cmp === "box12" ? "box of 12" : cmp === "box18" ? "box of 18" : qopts(cmp)[0][0]);
  // the size a product starts on: its usual unit; a bag when the chosen kind is sold only in bags; and for what's sold
  // by the gal only in less than that, its smallest: one tub of ice cream, not a gallon (3 tubs)
  const startU = (cmp, p) => {
    const os = qopts(cmp, p),
      ws = cmp === "gal" && p ? STORES.flatMap((s) => offers(p, s.id).map((o) => o.w)) : [],
      least = Math.min(...ws);
    if (ws.length && Math.max(...ws) < 0.99) return (os.find((o) => Math.abs(o[3] - least) < 0.005) || os[0])[0];
    return os.some((o) => o[0] === defU(cmp)) ? defU(cmp) : os[0][0];
  };
  const qopt = (cmp, u, p) =>
    ((cmp === "lb" || cmp === "gal") && /^bag:\d*\.?\d+$/.test(u || "") && +u.slice(4) > 0 ? bagOpt(u.slice(4), p || { unit: cmp }) : null) ||
    baseOpts(cmp, p).find((o) => o[0] === u) ||
    baseOpts(cmp, p).find((o) => o[0] === defU(cmp));
  const qlabel = (cmp, u, q, p) => {
    const o = qopt(cmp, u, p);
    return +q === 1 ? o[1] : o[2];
  };
  // a list line's key: the product id, plus the kind when one is chosen, so Gala and Honeycrisp are two lines
  const lk = (it) => it.id + (it.k ? "|" + it.k : "");
  const findLine = (k) => list.items.find((i) => lk(i) === k);
  // list quantity in the product's compare-by unit, e.g. 2 boxes of 18 eggs = 3 boxes of 12
  const toCmp = (p, it) => (cleanQty(it.qty) * qopt(p.unit, it.u)[3]) / (CMP[p.unit] || CMP.each)[1];
  // the unit dropdown: plain sizes first, then store bags and varieties under their own headings, so a shopper
  // opening it sees "Bags at your stores" and not only lb, oz, kg, g
  const unitOpts = (cmp, sel, p) => {
    const os = qopts(cmp, p);
    if (sel && !os.some((o) => o[0] === sel)) os.push(qopt(cmp, sel, p));
    const opt = (o) =>
      '<option value="' + esc(o[0]) + '"' + (o[0] === sel ? " selected" : "") + ">" + esc(o[4] || o[2]) + "</option>";
    const bags = os.filter((o) => o[0].startsWith("bag:")),
      rest = os.filter((o) => !bags.includes(o));
    if (!bags.length || p?.kind) return os.map(opt).join("");
    return (
      '<optgroup label="Any amount">' +
      rest.map(opt).join("") +
      "</optgroup>" +
      '<optgroup label="' + (contOf(p) && contOf(p) !== "bag" ? "Packs" : "Bags") + ' at your stores">' + bags.map(opt).join("") + "</optgroup>"
    );
  };
  const bagCost = (p, w) => Math.min(...STORES.flatMap((s) => offers(p, s.id).filter((o) => Math.abs(o.w - w) < 0.005).map((o) => o.w * o.r)));
  // under the Product box: one short thing at a time, so it fits a phone. A product with kinds: the kinds, as buttons.
  // A chosen kind: where it's cheapest and a way back to the others. No kinds: the bags it's sold in, as buttons
  function packChips(p, cur) {
    const row = (head, bs) => (bs.length ? '<span class="packs">' + head + bs.join(" ") + "</span>" : "");
    const btn = (data, on, name, at) =>
      '<button type="button" class="pk' + (on ? " on" : "") + '" ' + data + ' aria-pressed="' + on + '">' + esc(name) + '<span class="mut">' + esc(at) + "</span></button>";
    const ks = kindsOf(p);
    if (p.kind) {
      const k = ks.find((x) => nameKey(x.lab) === nameKey(p.kind));
      // with several sizes the Unit list has each one's price, and the cheapest store depends on the size
      const sizes = new Set(STORES.flatMap((st) => offers(p, st.id).map((o) => o.w.toFixed(2))));
      return (k && sizes.size === 1 ? "Cheapest at " + esc(k.at[0].s.n) + ". " : "") + (ks.length > 1 ? '<button type="button" class="linkb" data-kind="">Change variety</button>' : "");
    }
    if (ks.length) return row("Which variety? ", ks.map((k) => btn('data-kind="' + esc(k.lab) + '"', false, k.lab, " " + rmoney(k.at[0].r) + "/" + (UL[p.unit] || "piece"))));
    return row("Also sold as: ", bagOpts(p).map((o) => btn('data-pk="' + esc(o[0]) + '"', o[0] === cur, asSold(p, o[3]) + " " + (contOf(p) || "bag"), " · " + o[4].replace(/^.*\(|\)$/g, ""))));
  }
  const PLURAL = { lb: "lb", each: "pieces", gal: "gal", box12: "boxes of 12", box18: "boxes of 18" };
  const HINT = "Quantity is in the product's unit, such as lb or gal.";
  let db = null,
    products = [],
    list = { items: [] },
    settings = {},
    editId = null,
    catF = "All",
    saved = { lists: [] }, // saved shopping lists
    shop = { checked: {}, paid: {}, off: {} }, // in-store ticks and day-of sale prices (paid: line total by product id, off: % by store id); never touch the price list
    budget = { monthly: 0, trips: [] }; // monthly budget and logged trips
  const meatOnly = (p) => p.category === "Meats" && !isFish(p.name);
  // unknown size unit -> null, so a typo like "ounce" is treated as unpriced instead of silently as 1 lb
  const factor = (cmp, su) => (SIZE[dim(cmp)].find((x) => x[0] === su) || [0, null])[1];
  // a store can sell a product in more than one size (e.g. 2 lb and 5 lb bags): the main price plus p.more[store]
  function offerOf(p, e) {
    if (!e || !(+e.price > 0) || !(+e.size > 0)) return null;
    const f = factor(p.unit, e.unit);
    if (f == null) return null;
    return {
      e,
      w: +e.size * f,
      r: (+e.price / (+e.size * f)) * (CMP[p.unit] || CMP.each)[1],
      lab: String(e.label || "").trim(),
    };
  }
  // the newest price wins at each store: your own, unless a friend shared one from a later day (the middle one
  // when several friends did). With no own price, any fresh friend price is used.
  // ts is UTC: its day is the one on this device's clock, or a price saved in the evening would count as tomorrow's
  const dayOf = (e) => (/T/.test(e?.ts || "") && isFinite(Date.parse(e.ts)) ? localDay(new Date(e.ts)) : String(e?.ts || e?.at || "").slice(0, 10));
  const ofKind = (p, os) => (p.kind ? os.filter((o) => o.lab && nameKey(o.lab) === nameKey(p.kind)) : os);
  function offers(p, sid) {
    if (meatOnly(p) && !halalAt(sid)) return [];
    const own = ofKind(p, ownOffers(p, sid));
    if (settings.useShared === false) return own;
    const mine = own.reduce((a, o) => (dayOf(o.e) > a ? dayOf(o.e) : a), "");
    const fs = ofKind(p, friendOffers(p, sid)).filter((o) => !own.length || dayOf(o.e) > mine);
    return fs.length ? [fs[(fs.length - 1) >> 1]] : own;
  }
  function ownOffers(p, sid) {
    return [p.prices?.[sid], ...(Array.isArray(p.more?.[sid]) ? p.more[sid] : [])].map((e) => offerOf(p, e)).filter(Boolean);
  }
  // ---------- friends' prices ----------
  // p.shared[store] holds prices friends shared: { price, size, unit, label?, at, ts?, by }. Only the newest from
  // each friend in the last FRESH_DAYS counts, cheapest first.
  const FRESH_DAYS = 120;
  const ageDays = (t) => {
    const ms = Date.parse(t || "");
    return isFinite(ms) ? (Date.now() - ms) / 864e5 : Infinity;
  };
  const whenOf = (e) => e.ts || e.at || "";
  function friendOffers(p, sid) {
    if (meatOnly(p) && !halalAt(sid)) return [];
    const by = {}; // who: tells people without a name apart in the community prices
    for (const e of [...(Array.isArray(p.shared?.[sid]) ? p.shared[sid] : []), ...communityFor(p.base || p, sid)])
      if (e && e.by && !otherRegion(e.area) && ageDays(whenOf(e)) <= FRESH_DAYS && (!by[e.who || e.by] || whenOf(e) > whenOf(by[e.who || e.by]))) by[e.who || e.by] = e;
    return Object.values(by)
      .map((e) => offerOf(p, e))
      .filter(Boolean)
      .sort((a, b) => a.r - b.r);
  }
  // the friend whose price a store uses for this product, or "" when it's your own price (or none)
  // "today", "yesterday", "5 days ago", "3 weeks ago"
  function ago(t) {
    const d = Math.floor(ageDays(t));
    if (!isFinite(d)) return "";
    if (d < 1) return "today";
    if (d < 2) return "yesterday";
    if (d < 14) return d + " days ago";
    if (d < 60) return Math.round(d / 7) + " weeks ago";
    return Math.round(d / 30) + " months ago";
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
  const allData = () => ({ products, list, settings, saved, shop, budget, ...(storesSaved ? { stores: storesDoc() } : {}) });
  function lsSave() {
    try {
      localStorage.setItem(LS, JSON.stringify(allData()));
    } catch (e) {}
  }
  // keep only well-formed data so a corrupted save can't stop the app from starting
  function cleanProducts(a) {
    return (Array.isArray(a) ? a : [])
      .filter((p) => p && typeof p.id === "string" && typeof p.name === "string" && p.name.trim())
      .map((p) => ({
        ...p,
        category: CATS.includes(p.category) ? p.category : "Miscellaneous",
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
        // a kind used to be kept as the unit: "var:<store>:<kind>"
        .map((i) => (/^var:[^:]*:./.test(i.u) ? { ...i, u: undefined, k: i.u.split(":").slice(2).join(":") } : i))
        .map((i) => ({
          id: i.id,
          qty: cleanQty(i.qty),
          ...(typeof i.u === "string" ? { u: i.u } : {}),
          ...(typeof i.k === "string" && i.k ? { k: i.k } : {}), // the kind: Honeycrisp
          ...(typeof i.s === "string" && i.s ? { s: i.s } : {}), // a store the shopper picked for this item
        })),
    };
  }
  function lsLoad() {
    try {
      const d = JSON.parse(localStorage.getItem(LS) || "{}") || {};
      products = cleanProducts(d.products);
      list = cleanList(d.list);
      settings = d.settings && typeof d.settings === "object" ? d.settings : {};
      saved = cleanSaved(d.saved);
      shop = cleanShop(d.shop);
      budget = cleanBudget(d.budget);
      setStores(d.stores);
    } catch (e) {}
  }
  // ---------- store list ----------
  // saved as { stores: [{ id, name, color, on?, archived?, tags?, search?, estimate? }] }; nothing saved = the
  // starting four, so a user who never edits stores has nothing new written and nothing to migrate
  let storesSaved = false;
  const okColor = (c) => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c);
  const okSearch = (u) => typeof u === "string" && /^https:\/\/[^\s]+$/.test(u) && u.includes("{q}");
  // a store's website as typed ("aldi.us", "https://www.aldi.us/"), as an https address; "" when it isn't one
  function webUrl(v) {
    const t = String(v || "").trim();
    if (!t || t.length > 300 || /\s/.test(t)) return "";
    try {
      const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t.replace(/^http:/i, "https:") : "https://" + t);
      return u.protocol === "https:" && /\.[a-z]{2,}$/i.test(u.hostname) && !u.username ? u.href : "";
    } catch (e) {
      return "";
    }
  }
  // where Visit goes: the website, or the home page of the search link
  const storeSite = (s) => s.web || (s.search ? webUrl(s.search.split("{q}")[0].replace(/^(https:\/\/[^/?#]+).*$/, "$1")) : "");
  const storeKey = (n) => String(n || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  function cleanStores(d) {
    const out = [];
    for (const r of Array.isArray(d?.stores) ? d.stores : []) {
      if (!r || typeof r.id !== "string" || !/^[a-z0-9-]{1,40}$/.test(r.id) || out.some((s) => s.id === r.id)) continue;
      const n = String(r.name ?? r.n ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
      if (!n || out.some((s) => storeKey(s.n) === storeKey(n))) continue;
      const s = { id: r.id, n, c: okColor(r.color ?? r.c) ? (r.color ?? r.c) : "" };
      if (r.on === false) s.on = false;
      if (typeof r.archived === "string" && r.archived) s.archived = r.archived;
      const tags = Array.isArray(r.tags) ? [...new Set(r.tags.filter((t) => typeof t === "string" && /^[a-z0-9-]{1,30}$/.test(t)))] : [];
      if (tags.length) s.tags = tags;
      if (okSearch(r.search)) s.search = r.search;
      if (typeof r.web === "string" && webUrl(r.web)) s.web = webUrl(r.web);
      if (r.estimate === true || r.est === true) s.est = true;
      out.push(s);
    }
    for (const s of out) if (!s.c) s.c = nextColor(out);
    return out;
  }
  function nextColor(list) {
    const used = new Set(list.map((s) => (s.c || "").toLowerCase()));
    return PALETTE.find((c) => !used.has(c)) || PALETTE[list.length % PALETTE.length];
  }
  function storesDoc() {
    return {
      stores: storeList.map((s) => ({
        id: s.id,
        name: s.n,
        color: s.c,
        ...(s.on === false ? { on: false } : {}),
        ...(s.archived ? { archived: s.archived } : {}),
        ...(s.tags?.length ? { tags: s.tags } : {}),
        ...(s.search ? { search: s.search } : {}),
        ...(s.web ? { web: s.web } : {}),
        ...(s.est ? { estimate: true } : {}),
      })),
    };
  }
  // put a saved store list in place (null or an empty list keeps the starting four)
  function setStores(d) {
    const c = cleanStores(d);
    storesSaved = c.length > 0;
    storeList = storesSaved ? c : DEFAULT_STORES.map((s) => ({ ...s }));
    applyStores();
  }
  function saveStores() {
    storesSaved = true;
    applyStores();
    if (db) db.doc("state/stores").set(storesDoc()).catch(err);
    else lsSave();
    storesChanged();
  }
  function cleanSaved(d) {
    return {
      lists: (Array.isArray(d?.lists) ? d.lists : [])
        .filter((l) => l && typeof l.name === "string" && l.name.trim())
        .map((l) => ({
          id: typeof l.id === "string" ? l.id : uid("l"),
          name: l.name.trim(),
          items: cleanList(l).items,
          at: String(l.at || ""),
        })),
    };
  }
  function cleanShop(d) {
    const obj = (x) => (x && typeof x === "object" && !Array.isArray(x) ? x : {});
    const c = obj(d?.checked);
    const nums = (x, max) =>
      Object.fromEntries(
        Object.entries(obj(x))
          .filter(([, v]) => typeof v === "number" && isFinite(v) && v >= 0 && v <= max)
          .map(([k, v]) => [k, Math.round(v * 100) / 100]),
      );
    return {
      checked: Object.fromEntries(
        Object.keys(c)
          .filter((k) => c[k] === true)
          .map((k) => [k, true]),
      ),
      paid: nums(d?.paid, 1e5),
      off: Object.fromEntries(Object.entries(nums(d?.off, 100)).filter(([k, v]) => v > 0 && /^[a-z0-9-]{1,40}$/.test(k))),
    };
  }
  function cleanBudget(d) {
    return {
      monthly: Math.max(0, +d?.monthly || 0),
      trips: (Array.isArray(d?.trips) ? d.trips : [])
        .filter((t) => t && /^\d{4}-\d{2}-\d{2}$/.test(t.date) && +t.amount > 0)
        .map((t) => ({
          id: typeof t.id === "string" ? t.id : uid("t"),
          date: t.date,
          store: typeof t.store === "string" ? t.store : "other",
          amount: Math.round(+t.amount * 100) / 100,
          note: String(t.note || ""),
          ...(t.cats && typeof t.cats === "object" ? { cats: t.cats } : {}),
          ...(Array.isArray(t.items)
            ? {
                items: t.items
                  .filter((x) => x && isFinite(+x.a))
                  .map((x) => ({ n: String(x.n || ""), c: String(x.c || "Other"), a: Math.round(+x.a * 100) / 100 })),
              }
            : {}),
        })),
    };
  }
  // saved lists, ticks and budget are small documents: state/saved, state/shop, state/budget
  const STATE = { saved: () => saved, shop: () => shop, budget: () => budget };
  function saveState(key) {
    if (db)
      db.doc("state/" + key)
        .set(STATE[key]())
        .catch(err);
    else lsSave();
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
  // in-store ticks and typed prices belong to a list line: drop them when the line leaves the list
  function pruneShop() {
    const ks = new Set(list.items.map(lk));
    let ch = false;
    for (const m of [shop.checked, shop.paid])
      for (const k of Object.keys(m))
        if (!ks.has(k)) {
          delete m[k];
          ch = true;
        }
    if (ch) saveState("shop");
  }
  // a typed price is for the amount on the list when it was typed: changing the amount drops it
  function dropPaid(k) {
    if (k in shop.paid) {
      delete shop.paid[k];
      saveState("shop");
    }
  }
  function saveList() {
    pruneShop();
    renderPlan();
    renderShop();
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

  // ---------- starter prices ----------
  // data/starter-prices.json holds hand-typed prices, one row per store price. It's loaded once, when this
  // browser (or this Claude account) has no saved data yet, and again only when "Reset to starter prices" is used.
  // Rows with the same name become one product; a second row for the same store is another size (a bag).
  const STARTER_URL = "data/starter-prices.json";
  const STORE_ALIAS = { walmart: "walmart", wegmans: "wegmans", wegman: "wegmans", zubaidah: "zubaidah", alaqsa: "alaqsa", aqsa: "alaqsa" };
  const UNIT_ALIAS = { piece: "each", pieces: "each", pc: "each", ea: "each", gallon: "gal", gallons: "gal", lbs: "lb", pound: "lb", pounds: "lb" };
  const starterId = (name) => "s-" + norm(name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  // a store column is matched to one of your stores (not archived) by name or id, ignoring case, spaces and
  // punctuation; the old spellings (Wegman, Aqsa) still work. A row for a store you don't have is skipped.
  function starterStore(s) {
    const k = storeKey(s);
    if (!k) return null;
    const live = storeList.filter((x) => !x.archived);
    const hit = live.find((x) => storeKey(x.n) === k || storeKey(x.id) === k);
    if (hit) return hit.id;
    const a = STORE_ALIAS[k.replace(/[^a-z]/g, "")] || STORE_ALIAS[Object.keys(STORE_ALIAS).find((a) => k.startsWith(a))];
    return a && live.some((x) => x.id === a) ? a : null;
  }
  function starterUnit(u) {
    const k = String(u || "").trim().replace(/^per\s+/i, "");
    return UNIT_ALIAS[k.toLowerCase()] || k;
  }
  // which compare-by unit a size unit belongs to (lb, each or gal), or null for an unknown unit
  const unitDim = (u) => Object.keys(SIZE).find((d) => SIZE[d].some((x) => x[0] === u)) || null;
  function starterProducts(json) {
    const rows = Array.isArray(json?.items) ? json.items : [];
    const byName = new Map();
    let skipped = 0;
    for (const r of rows) {
      const name = String(r?.name || "").trim().replace(/\s+/g, " ");
      const sid = starterStore(r?.store);
      const unit = starterUnit(r?.unit);
      const d = unitDim(unit);
      const price = +r?.price,
        size = r?.size == null || r?.size === "" ? 1 : +r.size;
      const cat = CATS.find((c) => c.toLowerCase() === String(r?.cohort || r?.category || "").trim().toLowerCase());
      if (!name || !sid || !d || !cat || !(price > 0) || !(size > 0)) {
        skipped++;
        continue;
      }
      const key = norm(name);
      let p = byName.get(key);
      if (!p) {
        const g = guess(name);
        const cmp = CMP[r.compareBy] && dim(r.compareBy) === d ? r.compareBy : g && dim(g.u) === d ? g.u : d;
        p = { id: starterId(name), name, category: cat, unit: cmp, prices: {}, updated: "", starter: true };
        byName.set(key, p);
      }
      if (dim(p.unit) !== d) {
        skipped++; // e.g. milk per gal at one store and per lb at another
        continue;
      }
      const at = /^\d{4}-\d{2}-\d{2}$/.test(r.updated) ? r.updated : "";
      const e = { price: Math.round(price * 100) / 100, size, unit, src: "starter", ...(at ? { at } : {}) };
      if (String(r.label || "").trim()) e.label = String(r.label).trim();
      if (!p.prices[sid]) p.prices[sid] = e;
      else ((p.more = p.more || {})[sid] = p.more[sid] || []).push(e);
      if (at > p.updated) p.updated = at;
    }
    if (skipped) console.warn("Starter prices: skipped " + skipped + " row(s) with a missing or unknown field");
    return [...byName.values()].map((p) => (p.updated ? p : (({ updated, ...rest }) => rest)(p)));
  }
  async function fetchStarter() {
    try {
      const r = await fetch(STARTER_URL, { cache: "no-store" });
      if (!r.ok) return [];
      return starterProducts(await r.json());
    } catch (e) {
      return [];
    }
  }
  // put the starter products in: replaces a product with the same name, keeps everything the user added
  async function applyStarter(items) {
    for (const s of items) {
      const old = products.find((p) => p.id === s.id || norm(p.name) === norm(s.name));
      const p = old ? { ...s, id: old.id } : s;
      if (db) await db.collection("products").doc(p.id).set(p);
      else {
        const i = products.findIndex((x) => x.id === p.id);
        i >= 0 ? (products[i] = p) : products.push(p);
      }
    }
    if (!db) {
      lsSave();
      renderAll();
    }
  }
  // first visit outside Claude: nothing saved in this browser yet
  async function seedLocal() {
    if (localStorage.getItem(LS) != null) return;
    const items = await fetchStarter();
    if (localStorage.getItem(LS) != null || db) return; // saved something (or signed in) while loading
    if (items.length) await applyStarter(items);
    else lsSave(); // nothing to load: remember the visit so a later starter file doesn't land on top of real data
  }
  // first visit inside Claude: the account has no products and has never been seeded (state/meta)
  const seedDb = { products: null, meta: null, done: false };
  async function maybeSeedDb() {
    if (seedDb.done || seedDb.products == null || seedDb.meta == null) return;
    seedDb.done = true;
    if (seedDb.meta.seeded) return;
    if (seedDb.products === 0) {
      const items = await fetchStarter();
      if (items.length) await applyStarter(items).catch(err);
    }
    db.doc("state/meta").set({ ...seedDb.meta, seeded: today() }).catch(err);
  }
  // Reset to starter prices only shows when there are starter prices to reset to
  fetchStarter()
    .then((items) => $("#starterReset").classList.toggle("hide", !items.length))
    .catch(() => {});
  // Start over (data kept on this device only): tap twice, then everything saved here is erased
  let overArmed = false,
    overT;
  $("#startOver").onclick = () => {
    const b = $("#startOver"),
      m = $("#starterMsg");
    if (!overArmed) {
      overArmed = true;
      b.textContent = "Tap again to erase";
      m.textContent = "This deletes all your products, lists, saved lists, budget and settings.";
      overT = setTimeout(() => {
        overArmed = false;
        b.textContent = "Start over";
        m.textContent = "";
      }, 4000);
      return;
    }
    clearTimeout(overT);
    try {
      localStorage.removeItem(LS);
    } catch (e) {}
    location.hash = "#plan";
    location.reload();
  };
  let resetArmed = false,
    resetT;
  $("#starterReset").onclick = async () => {
    const b = $("#starterReset"),
      m = $("#starterMsg");
    if (!resetArmed) {
      resetArmed = true;
      b.textContent = "Reset? Tap again";
      m.textContent = "Starter prices replace your edits to those products. Products you added stay.";
      resetT = setTimeout(() => {
        resetArmed = false;
        b.textContent = "Reset to starter prices";
        m.textContent = "";
      }, 4000);
      return;
    }
    clearTimeout(resetT);
    resetArmed = false;
    b.textContent = "Reset to starter prices";
    b.disabled = true;
    const items = await fetchStarter();
    try {
      if (!items.length) m.textContent = "No starter prices found.";
      else {
        await applyStarter(items);
        m.textContent = "Restored " + items.length + " starter product" + (items.length === 1 ? "" : "s") + ".";
      }
    } catch (e) {
      err(e);
    }
    b.disabled = false;
  };

  // ---------- tabs ----------
  const VIEWS = ["plan", "shop", "prices", "budget", "settings"];
  let hintView = null; // the tab a running how-to hint points at
  function route() {
    const h = location.hash.slice(1),
      v = h === "add" || h === "stores" ? "prices" : h === "help" ? "settings" : VIEWS.includes(h) ? h : "plan";
    for (const x of VIEWS) {
      $("#v-" + x).classList.toggle("hide", v !== x);
      $("#t-" + x).classList.toggle("on", v === x);
    }
    if (h === "trips") openTrips();
    if (v !== "settings") $("#howtos").open = false; // folded again when you come back
    if (hintView?.classList.contains("hide")) endHint(); // a how-to ends when you go to another tab
    if (h === "stores") {
      $("#storesBox").open = true;
      setTimeout(() => $("#storesBox").scrollIntoView({ block: "start" }), 30);
    }
    if (h === "add") openForm();
    if (h === "help") {
      $("#howtos").open = true; // the ? at the top; the Settings tab leaves them folded
      setTimeout(() => $("#help").scrollIntoView({ block: "start" }), 30);
    }
    if (v !== "plan") closeSugg(), closeSheet(false);
    if (v !== "prices") fromList = false;
    if (v === "shop") renderShop();
    if (v === "budget") renderBudget();
  }
  addEventListener("hashchange", () => (/^#import=/.test(location.hash) ? importFromLink() : route()));

  // on phones the tabs are a bar at the bottom of the screen (css/app.css), so they can be tapped from far down a page:
  // the tab then opens at its top, and tapping the open tab goes back up
  const tabBar = () => (getComputedStyle($("nav")).position === "fixed" ? $("nav").offsetHeight : 0);
  $("nav").addEventListener("click", (e) => {
    if (e.target.closest("a") && tabBar()) scrollTo(0, 0);
  });

  // ---------- app settings ----------
  // text size (--fs) and button size (--bs) scale every font size and tap target in css/app.css; theme forces light
  // or dark. Kept per device in their own key (a phone and a laptop can differ; Start over leaves them alone), and
  // applied before the first paint by the script in index.html's <head>.
  const DISPLAY = "grocial-display",
    DISPLAY_OPTS = { fs: ["0.9", "1", "1.15", "1.3"], bs: ["0.85", "1", "1.2", "1.4"], theme: ["", "light", "dark"] };
  function loadDisplay() {
    let d = {};
    try {
      d = JSON.parse(localStorage.getItem(DISPLAY) || "{}") || {};
    } catch (e) {}
    const out = {};
    for (const [k, opts] of Object.entries(DISPLAY_OPTS)) out[k] = opts.includes(String(d[k] ?? "")) ? String(d[k] ?? "") : opts[k === "theme" ? 0 : 1];
    return out;
  }
  function applyDisplay(d) {
    const r = document.documentElement;
    r.style.setProperty("--fs", d.fs);
    r.style.setProperty("--bs", d.bs);
    if (d.theme) r.dataset.theme = d.theme;
    else delete r.dataset.theme;
    for (const k of Object.keys(DISPLAY_OPTS)) {
      const el = document.querySelector(`input[name="${k}"][value="${d[k]}"]`);
      if (el) el.checked = true;
    }
  }
  let display = loadDisplay();
  function saveDisplay(d) {
    display = d;
    try {
      localStorage.setItem(DISPLAY, JSON.stringify(d));
    } catch (e) {}
    applyDisplay(d);
  }
  applyDisplay(display);
  $("#v-settings").addEventListener("change", (e) => {
    const k = e.target.name;
    if (!(k in DISPLAY_OPTS)) return;
    saveDisplay({ ...display, [k]: e.target.value });
  });
  $("#setReset").onclick = () => saveDisplay({ ...display, fs: "1", bs: "1" });
  // ---------- lite mode ----------
  // Lite is the same app and the same data with the advanced options hidden: anything marked .fullonly is hidden in
  // lite, .liteonly in full (css/app.css). index.html's <head> picks the mode before the first paint: what was chosen
  // on this device, else lite for a browser with nothing saved and full for everyone else.
  // The one trip rule left in lite is "an extra store must save at least" (LITE_SAVE until it's changed). The others
  // follow the shopping list (liteRules), so they never need setting. The full app's own rules are left as they are.
  const MODE = "grocial-mode",
    LITE = "grocial-lite", // { uses, at (last seen), next (use to suggest the full app on), off }
    LITE_SAVE = 2.5,
    NUDGE_EVERY = 10, // uses of lite before the full app is suggested, and again after "Not now"
    NUDGE_TRIPS = 3, // or this many shopping trips logged, if that comes first
    USE_GAP = 30 * 60000; // coming back sooner than this is the same use
  const lite = () => document.documentElement.dataset.mode === "lite";
  let modeNew = false; // the mode was decided on this start, not chosen or kept from before
  function keepMode(m) {
    document.documentElement.dataset.mode = m;
    try {
      localStorage.setItem(MODE, m);
    } catch (e) {}
  }
  try {
    modeNew = localStorage.getItem(MODE) == null;
  } catch (e) {}
  keepMode(lite() ? "lite" : "full"); // also turns an unknown saved value into full
  function renderMode() {
    document.querySelector('input[name="mode"][value="' + (lite() ? "lite" : "full") + '"]').checked = true;
    $("#modeNote").textContent = lite()
      ? "The basics, with fewer buttons. Trip rules adjust to your list. Switch any time; your data stays the same."
      : "Every option, with your own trip rules. Switch any time; your data stays the same.";
    const s = $("#tripSum"); // only the full app's summary folds
    if (lite()) for (const a of ["role", "tabindex", "aria-expanded", "aria-label"]) s.removeAttribute(a);
    else {
      s.setAttribute("role", "button");
      s.setAttribute("tabindex", "0");
      s.setAttribute("aria-label", "Trip settings summary: tap to show more or less");
    }
  }
  function setMode(m) {
    keepMode(m);
    modeNew = false;
    $("#nudge").classList.add("hide");
    renderMode();
    renderHelp();
    closeSugg();
    updPickUnit();
    renderAll();
    renderBudget();
  }
  $("#setMode").addEventListener("change", (e) => setMode(e.target.value));
  $("#slFold").onclick = () => foldSaved(!$("#savedBox").classList.contains("open"));
  function foldSaved(open) {
    $("#savedBox").classList.toggle("open", open);
    $("#slFold").setAttribute("aria-expanded", String(open));
  }
  // the hidden trip rules, from how many items are on the list and about what they cost (meat left out: its halal
  // store is a free stop). No separate trip cost: the savings rule alone says what a stop is worth.
  function liteRules(items, worth) {
    return {
      maxStores: items <= 6 ? 2 : items <= 15 ? 3 : 4,
      minBasket: Math.min(25, Math.max(5, Math.round((worth * 0.2) / 5) * 5)),
      trip: 0,
    };
  }
  let liteList = { items: 0, worth: 0 }; // the list as last planned
  const readLite = () => {
    try {
      return JSON.parse(localStorage.getItem(LITE) || "{}") || {};
    } catch (e) {
      return {};
    }
  };
  const saveLite = (d) => {
    try {
      localStorage.setItem(LITE, JSON.stringify(d));
    } catch (e) {}
  };
  // counts a use of lite, and suggests the full app on the Plan tab when it's time. Runs on opening the app, on coming
  // back to it, and on leaving (which notes the time).
  function liteUse() {
    if (!lite()) return;
    const d = readLite(),
      away = Date.now() - (+d.at || 0);
    if (!document.hidden && (away < 0 || away > USE_GAP)) d.uses = (+d.uses || 0) + 1;
    d.at = Date.now();
    saveLite(d);
    const next = +d.next || NUDGE_EVERY;
    if (!document.hidden && !d.off && (d.uses >= next || (!d.next && budget.trips.length >= NUDGE_TRIPS))) showNudge();
  }
  function showNudge() {
    const can = [
      budget.trips.length >= NUDGE_TRIPS && "Update shelf prices while you shop",
      list.items.length >= 8 && "Set your own store limit, minimum basket and trip cost",
      "Update shelf prices while you shop",
      "Share prices with friends",
      "Set your own store limit, minimum basket and trip cost",
    ].filter(Boolean);
    $("#nudge").innerHTML =
      "<h2>Ready for more?</h2><p>You know your way around Grocial now. In the full app you can also:</p><ul>" +
      [...new Set(can)].slice(0, 3).map((t) => "<li>" + t + "</li>").join("") +
      '</ul><div class="row"><button type="button" class="pri nf" data-n="full">Try the full app</button><button type="button" class="ghost nf" data-n="later">Not now</button><button type="button" class="linkb nf" data-n="off">Don\'t ask again</button></div>';
    $("#nudge").classList.remove("hide");
  }
  $("#nudge").addEventListener("click", (e) => {
    const n = e.target.closest("[data-n]")?.dataset.n;
    if (!n) return;
    const d = readLite();
    if (n === "later") saveLite({ ...d, next: (+d.uses || 0) + NUDGE_EVERY });
    if (n === "off") saveLite({ ...d, off: true });
    if (n === "full") {
      saveLite({ ...d, next: (+d.uses || 0) + NUDGE_EVERY });
      setMode("full");
      $("#nudge").innerHTML =
        '<h2>You\'re in the full app</h2><p>Your list, prices and budget are all here. The plan now follows your own Trip settings, so it can differ a little. To go back, pick Lite in <a href="#settings">Settings</a>.</p><div class="row"><button type="button" class="pri nf" data-n="ok">Got it</button></div>';
      return $("#nudge").classList.remove("hide");
    }
    $("#nudge").classList.add("hide");
  });
  // the add-product form lives at the top of the Price list tab (#add opens it)
  function openForm(focus) {
    $("#addBox").open = true;
    setTimeout(() => {
      $("#addBox").scrollIntoView({ behavior: "smooth", block: "start" });
      if (focus) $(focus).focus({ preventScroll: true });
    }, 30);
  }
  document.addEventListener("click", (e) => {
    if (e.target.closest('a[href="#add"]') && location.hash === "#add") openForm();
  });
  // "Change" next to the rules opens Trip settings, also when the address already ends in #trips
  document.addEventListener("click", (e) => {
    if (!e.target.closest('a[href="#trips"]') || location.hash !== "#trips") return;
    openTrips();
  });
  // Trip settings: on phones, the plan bar's "Trip settings" button drops the settings down under the bar; on wider
  // screens (and with an empty list, when there is no bar) they sit under "Cheapest plan".
  const tripHome = document.createComment("trip settings");
  $("#tripSettings").before(tripHome);
  const barShown = () => !$("#planBar").classList.contains("hide") && getComputedStyle($("#planBar")).display !== "none";
  function tripDrop(open) {
    const d = $("#tripDrop");
    if (open && barShown()) {
      d.append($("#tripSettings"));
      $("#tripSettings").open = true;
      d.hidden = false;
      // the settings open under the bar: if they would run past the bottom of the screen, scroll the bar up to the
      // top (where it sticks) and fit the settings in the room left under it, so they scroll inside the drop-down
      const bar = $("#planBar");
      if (bar.getBoundingClientRect().bottom > innerHeight - tabBar()) window.scrollBy(0, bar.getBoundingClientRect().top);
      d.style.maxHeight = Math.max(160, innerHeight - $("#planBar .pbhead").getBoundingClientRect().bottom - tabBar() - 12) + "px";
    } else {
      tripHome.after($("#tripSettings"));
      d.hidden = true;
    }
    $("#pbTrip").setAttribute("aria-expanded", String(!d.hidden));
    $("#planBar").classList.toggle("tripon", !d.hidden);
  }
  function openTrips() {
    if (barShown()) return tripDrop(true);
    $("#tripSettings").open = true;
    $("#tripSettings").scrollIntoView({ block: "start" });
  }
  $("#pbTrip").onclick = () => tripDrop($("#tripDrop").hidden);
  // ✕ Close at the top and Done next to "Default trip settings" both close Trip settings, on phones and wider screens
  function closeTrips() {
    const wasDrop = !$("#tripDrop").hidden;
    if (wasDrop) tripDrop(false);
    $("#tripSettings").open = false;
    (wasDrop ? $("#pbTrip") : $("#tripSettings > summary")).focus({ preventScroll: true });
    if (!wasDrop) $("#tripSettings").scrollIntoView({ block: "nearest" });
  }
  $("#tripClose").onclick = closeTrips;
  $("#tripDone").onclick = closeTrips;
  // turning a tablet or widening the window past phone size hides the bar: put the settings back under the plan
  window.addEventListener("resize", () => {
    if (!$("#tripDrop").hidden && !barShown()) tripDrop(false);
  });

  // ---------- optimizer ----------
  // settings the optimizer reads (Settings tab); missing values fall back to the defaults
  const OPT_DEF = { ...window.GrocialOpt.DEFAULTS, zubaidahFixed: true };
  const RULES = ["minBasket", "minSave", "trip", "maxStores"];
  // a rule that is ticked off (settings.on[k] === false) has no effect: no minimum, no trip cost, no store limit
  const RULE_OFF = { minBasket: 0, minSave: 0, trip: 0, maxStores: 99 };
  const ruleOn = (k) => !(settings.on && settings.on[k] === false);
  function ruleValue(k) {
    const v = settings[k];
    return v !== undefined && v !== null && v !== "" && isFinite(+v) ? +v : lite() && k === "minSave" ? LITE_SAVE : OPT_DEF[k];
  }
  function optSettings() {
    const o = {};
    if (lite()) {
      const on = ruleOn("minSave");
      return {
        ...liteRules(liteList.items, liteList.worth),
        minSave: on ? ruleValue("minSave") : 0,
        on: { ...Object.fromEntries(RULES.map((k) => [k, true])), minSave: on },
        zubaidahFixed: true,
      };
    }
    for (const k of RULES) o[k] = ruleOn(k) ? ruleValue(k) : RULE_OFF[k];
    if (!ruleOn("maxStores")) o.maxStores = STORES.length;
    o.on = Object.fromEntries(RULES.map((k) => [k, ruleOn(k)]));
    o.zubaidahFixed = settings.zubaidahFixed !== false;
    return o;
  }
  // the rate a store charges for one list line (packs: packLine)
  function lineRate(p, o, s) {
    // any other size (lb, oz, gal, piece...): the store's loose or single price, not a big bag's cheaper rate.
    // With no loose price, its nearest size (as for bags), noted on the receipt for a per-lb product
    const b = bagOffer(p, s, (CMP[p.unit] || CMP.each)[1]);
    return { r: b ? b.r : null, mw: b ? b.w : null };
  }
  // a pack on the list (qty packs of w: a bag of potatoes, a gallon of milk, a box of eggs): at each store, the
  // cheapest way to get at least that much in whole packs of any size it sells (loose counts as 1 lb bags), e.g. one
  // 5 lb bag when it costs less than the 4 lb bag asked for, or two half gallons when there's no gallon.
  // When the asked size is one the product comes in, one size smaller is also allowed (sizes are the ones it comes
  // in at any store: 5 lb asked, 4 lb bag; 18 eggs asked, box of 12), one smaller pack per pack asked for, but only
  // when its price per unit beats the asked size and every bigger one at every store, so a plan never picks it
  // just for being less food.
  // Returns { store: { o: offer, n: packs, cost, same } }; same is the asked size at that store, if it sells it.
  const PACKED = ["gal", "box12", "box18"];
  function packLine(p, w, qty) {
    const need = w * qty,
      base = (CMP[p.unit] || CMP.each)[1],
      near = (a, b) => Math.abs(a - b) < 0.005,
      found = {};
    const sizes = [...new Set(STORES.flatMap((st) => offers(p, st.id).map((o) => packW(p.unit, o.w))))]
      .filter((x) => p.unit !== "lb" || !near(x, 1))
      .sort((a, b) => a - b);
    const down = sizes.some((x) => near(x, w)) ? sizes.filter((x) => x < w - 0.005).pop() : undefined;
    let bestRate = Infinity;
    for (const st of STORES) {
      const os = offers(p, st.id);
      if (!os.length) continue;
      let full = null,
        same = null,
        dn = null;
      for (const o of os) {
        // the asked size keeps its exact amount (1.5 bags stays 1.5 bags); other sizes are bought in whole bags
        const n = near(o.w, w) ? qty : Math.max(1, Math.ceil(need / o.w - 1e-6)),
          c = { o, n, cost: (n * o.w * o.r) / base };
        if (!full || c.cost < full.cost - 1e-9 || (Math.abs(c.cost - full.cost) < 1e-9 && Math.abs(o.w - w) < Math.abs(full.o.w - w))) full = c;
        if (near(o.w, w) && (!same || c.cost < same.cost)) same = c;
        if (down != null && near(o.w, down) && (!dn || o.r < dn.o.r)) dn = { o, n: qty, cost: (qty * o.w * o.r) / base };
        if (o.w > w - 0.005) bestRate = Math.min(bestRate, c.cost / (n * o.w));
      }
      found[st.id] = { full, same, dn };
    }
    const out = {};
    for (const [sid, x] of Object.entries(found)) {
      const small = x.dn && x.dn.o.r / base < bestRate - 1e-9 && x.dn.cost < x.full.cost - 1e-9;
      out[sid] = { ...(small ? x.dn : x.full), same: x.same };
    }
    return out;
  }
  // the cost of one list line at every store; the choice of stores is made by GrocialOpt.planStores (js/optimizer.js)
  function optimize() {
    const rows = list.items
      .map((it) => ({ it, k: lk(it), p: itemP(it) }))
      .filter((r) => r.p && cleanQty(r.it.qty) > 0);
    const ids = STORES.map((s) => s.id);
    const lineAt = rows.map(({ it, p, k }) => {
      const o = qopt(p.unit, it.u, p),
        bag = o[0].startsWith("bag:"),
        qty = cleanQty(it.qty),
        at = {};
      if (bag || PACKED.includes(p.unit)) {
        const base = (CMP[p.unit] || CMP.each)[1],
          bl = packLine(p, o[3], qty);
        for (const s of ids) {
          const x = bl[s];
          if (!x) continue;
          const other = Math.abs(x.o.w - o[3]) >= 0.005,
            cost = Math.round(x.cost * 100 + 1e-7) / 100;
          at[s] = {
            p, k, qty, u: o[0], ur: (x.o.r * o[3]) / base, s, r: x.o.r, cost, pack: o[3],
            // a different pack size: how many to buy, and what it saves over the asked size at this store
            mw: other ? x.o.w : null,
            bags: other ? x.n : 0,
            save: other && x.same ? Math.round((x.same.cost - x.cost) * 100 + 1e-7) / 100 : null,
          };
        }
        return at;
      }
      for (const s of ids) {
        const { r, mw } = lineRate(p, o, s);
        if (r == null) continue;
        const base = (CMP[p.unit] || CMP.each)[1],
          ur = (r * o[3]) / base,
          w = mw != null && (bag || p.unit === "lb") && Math.abs(mw - (bag ? o[3] : 1)) >= 0.005 ? mw : null;
        // a store that only sells this in bigger bags: you pay for whole bags, so 3 lb from a 10 lb bag costs the bag
        const bags = w != null ? Math.max(1, Math.ceil((qty * o[3]) / w - 1e-6)) : 0,
          cost = bags ? (bags * w * r) / base : ur * qty;
        at[s] = { p, k, qty, u: o[0], ur, s, r, mw: w, bags, cost: Math.round(cost * 100 + 1e-7) / 100 };
      }
      return at;
    });
    const pricedIdx = rows.map((r, i) => i).filter((i) => Object.keys(lineAt[i]).length);
    const unpriced = rows.filter((r, i) => !pricedIdx.includes(i)).map((r) => r.p.name);
    // lite mode sets its hidden trip rules from the items that aren't tied to a halal store
    const open = pricedIdx.filter((i) => !meatOnly(rows[i].p));
    liteList = { items: open.length, worth: open.reduce((t, i) => t + Math.min(...Object.values(lineAt[i]).map((l) => l.cost)), 0) };
    const os = optSettings();
    const hasMeat = pricedIdx.some((i) => meatOnly(rows[i].p));
    // the halal meat stop: one halal store is a fixed stop; with several, the plan picks one as the free stop
    const halal = os.zubaidahFixed && hasMeat ? halalStores().map((s) => s.id) : [];
    // items the shopper pinned to a store (price buttons on the list) that still has a price for them
    const manual = pricedIdx.filter((i) => rows[i].it.s && lineAt[i][rows[i].it.s]).length;
    const planWith = (pins) =>
      window.GrocialOpt.planStores({
        stores: ids,
        // a pinned item is priced at its store only, so it's always bought there and the rest are optimized around it
        items: pricedIdx.map((i) => {
          const pin = pins && rows[i].it.s,
            at = pin && lineAt[i][pin] ? { [pin]: lineAt[i][pin] } : lineAt[i];
          return { costs: Object.fromEntries(Object.entries(at).map(([s, l]) => [s, l.cost])) };
        }),
        fixed: halal.length === 1 ? halal : [],
        free: halal.length > 1 ? halal : [],
        opts: os,
      });
    const res = planWith(true);
    // the best plan with no picks, to show what the picks cost
    const free = manual ? planWith(false).chosen : res.chosen;
    let best = null;
    if (res.chosen) {
      const lines = rows.map(() => null);
      pricedIdx.forEach((i, j) => (lines[i] = lineAt[i][res.chosen.pick[j]]));
      best = {
        lines,
        total: res.chosen.total,
        used: new Set(lines.filter(Boolean).map((l) => l.s)),
        plan: res.chosen,
      };
    }
    const singles = STORES.filter((s) => pricedIdx.every((i) => lineAt[i][s.id])).map((s) => ({
      s,
      a: { total: Math.round(pricedIdx.reduce((t, i) => t + lineAt[i][s.id].cost, 0) * 100) / 100 },
    }));
    // stores compared on only part of the list: { store, priced, of } for each active store missing a price
    const partial = pricedIdx.length
      ? STORES.map((s) => ({
          s,
          priced: pricedIdx.filter((i) => lineAt[i][s.id]).length,
          // a store that doesn't sell the chosen variety isn't missing its price
          of: pricedIdx.filter((i) => (!meatOnly(rows[i].p) || halalAt(s.id)) && (!rows[i].it.k || lineAt[i][s.id])).length,
        }))
          .filter((x) => x.priced > 0 && x.priced < x.of)
      : [];
    return { rows, best, unpriced, singles, res, os, lineAt, manual, free, partial };
  }
  // a pack line bought in another size than the list asks for: what to pick up, and why
  // n packs of w in the product's unit: "2 bags of 5 lb", "1 half gal", "2 boxes of 12"
  function packName(p, w, n) {
    const c = contOf(p);
    if (p.unit === "lb" || (c && p.unit === "gal")) return nCont(n, c || "bag") + " of " + asSold(p, w);
    const o = baseOpts(p.unit, p).find((x) => Math.abs(x[3] - w) < 0.005);
    return o ? n + " " + (n === 1 ? o[1] : o[2]) : n + " × " + +w.toFixed(2) + " " + (UL[p.unit] || "piece");
  }
  // "sold in 10 lb bags: buy 2 bags"
  const soldIn = (l) => "sold in " + asSold(l.p, l.mw) + " " + conts(contOf(l.p) || "bag") + ": buy " + nCont(l.bags, contOf(l.p) || "bag");
  function packNote(l) {
    const smaller = l.mw < l.pack - 0.005,
      buy = packName(l.p, l.mw, l.bags);
    if (l.save != null) return "buy " + buy + (smaller ? ", one size smaller" : "") + " instead: saves " + money(l.save);
    if (smaller && l.bags === l.qty) return "one size smaller: buy " + buy;
    if (l.p.unit === "lb") return soldIn(l);
    return "sold as " + packName(l.p, l.mw, 1).replace(/^1 /, "") + ": buy " + buy;
  }
  // in the store: the packs to pick up, with the list's own amount when it differs
  const shopAmount = (l) =>
    l.pack && l.mw != null && !loose(l.p, l.mw)
      ? esc(packName(l.p, l.mw, l.bags)) + ' <span class="mut">(list: ' + fmtQty(l.qty) + " " + esc(qlabel(l.p.unit, l.u, l.qty, l.p)) + (l.save != null ? ", saves " + money(l.save) : "") + ")</span>"
      : fmtQty(l.qty) + " " + esc(qlabel(l.p.unit, l.u, l.qty, l.p));
  const sName = (id) => (storeById(id) || { n: id }).n;
  const dollars = (n) => (Math.abs(n - Math.round(n)) < 0.005 ? "$" + Math.round(n) : money(n));
  // why a plan breaks the settings, in one short phrase
  function whyNot(p, os) {
    const v = p.violations[0];
    if (v && v.why === "basket")
      return esc(sName(v.store)) + " gets only " + money(v.basket) + " of items (minimum " + dollars(os.minBasket) + ")";
    if (v) return esc(sName(v.store)) + " saves only " + money(v.save) + " (minimum " + dollars(os.minSave) + ")";
    if (p.over) return "more than your " + os.maxStores + "-store limit";
    return "";
  }
  // labels count every store you visit, the Zubaidah meat stop included, to match the plan's "2 stores"
  const kLabel = (p) => p.stores.length + " store" + (p.stores.length === 1 ? "" : "s");
  const planStoresLabel = (p) =>
    p.stores.map((s) => esc(sName(s)) + (p.counted.includes(s) ? "" : " (meat stop)")).join(" + ");
  // the trade-off table: the best plan for 1, 2, 3... stores, with trip costs, and which one the settings pick
  function tradeoffHtml(res, os) {
    if (!res.chosen) return "";
    const ch = res.chosen;
    let h = "";
    if (res.options.length > 1) {
      // closed unless a cheaper plan was skipped, so the shopper sees why it wasn't used
      const skipped = res.options.some((o) => !o.chosen && o.plan.total < ch.total - 0.005);
      h +=
        '<details class="tradeoff"' +
        (skipped && !lite() ? " open" : "") +
        "><summary>Compare plans with fewer or more stores</summary>" +
        '<p class="sm">Cheaper plans can be skipped if a store isn\'t worth the trip.</p>' +
        '<div class="scroll"><table><thead><tr><th>Stores</th><th class="num">Groceries</th><th class="num">With trips</th><th></th></tr></thead><tbody>' +
        res.options
          .map((o) => {
            const p = o.plan;
            let note;
            if (o.chosen) note = '<span class="pick">Your plan</span>';
            else if (!o.ok) note = "Skipped: " + whyNot(p, os);
            else note = "Costs " + money(p.score - ch.score) + " more";
            return (
              '<tr class="' +
              (o.chosen ? "on" : o.ok ? "" : "off") +
              '"><td><strong>' +
              kLabel(o.plan) +
              '</strong><div class="sm mut">' +
              planStoresLabel(p) +
              '</div></td><td class="num">' +
              money(p.total) +
              '</td><td class="num"><strong>' +
              money(p.score) +
              "</strong>" +
              (p.tripCost > 0 ? '<div class="sm mut">incl. ' + money(p.tripCost) + " trips</div>" : "") +
              '</td><td class="sm">' +
              note +
              "</td></tr>"
            );
          })
          .join("") +
        "</tbody></table></div></details>";
    }
    if (res.relaxed)
      h +=
        '<div class="warn">Your list needs more than ' +
        os.maxStores +
        " store" +
        (os.maxStores === 1 ? "" : "s") +
        " to price every item, so the store limit was raised for this plan.</div>";
    return h;
  }
  // Trip settings that differ from the defaults, so the button can say "(changed)" instead of a rules sentence
  function tripChanged() {
    const os = optSettings();
    return RULES.some((k) => !os.on[k] || os[k] !== OPT_DEF[k]) || !os.zubaidahFixed;
  }
  // under each list item: what it costs at every store that has a price. Green is the cheapest, red the priciest,
  // yellow the store the plan uses (the optimal one, or the one you tapped)
  const lpOpen = new Set(); // items whose every store price is shown (with more than 5 stores)
  function renderListPrices(o) {
    let any = false;
    for (const el of document.querySelectorAll("#slist [data-lp]")) {
      const i = o.rows.findIndex((r) => r.k === el.dataset.lp);
      const at = i >= 0 ? o.lineAt[i] : null;
      const ls = el.parentElement.querySelector("[data-ls]");
      if (ls) i >= 0 ? liteLineText(o, i, ls) : (ls.textContent = "");
      if (!at || !Object.keys(at).length) {
        el.innerHTML = i >= 0 ? '<span class="sm mut">No price yet</span>' : "";
        continue;
      }
      any = true;
      const it = o.rows[i].it,
        cur = o.best?.lines[i]?.s;
      if (it.s && !at[it.s]) {
        delete it.s; // that store's price was removed: forget the pick so it can't come back on its own
        setTimeout(saveList);
      }
      const cs = Object.values(at).map((l) => l.cost),
        lo = Math.min(...cs),
        hi = Math.max(...cs),
        spread = cs.length > 1 && hi - lo >= 0.005;
      // up to 5 stores: a fixed column per store, so the same store lines up under every item. More: the 4
      // cheapest (and the one the plan uses), sorted by cost, and "+N" to show the rest for this item
      const many = STORES.length > 5,
        open = lpOpen.has(lk(it));
      let shown = STORES.filter((s) => at[s.id]);
      let hidden = 0;
      if (many) {
        shown.sort((a, b) => at[a.id].cost - at[b.id].cost);
        if (!open && shown.length > 5) {
          const keep = shown.slice(0, 4);
          if (cur && !keep.some((s) => s.id === cur)) keep[3] = shown.find((s) => s.id === cur);
          hidden = shown.length - keep.length;
          shown = keep;
        }
      }
      el.innerHTML =
        '<div class="lpb" style="grid-template-columns:repeat(' +
        (many ? Math.min(5, shown.length + (hidden ? 1 : 0)) : Math.max(STORES.length, 1)) +
        ',minmax(0,1fr))">' +
        shown.map((s) => {
          const k = many ? -1 : STORES.indexOf(s);
          const l = at[s.id];
          if (!l) return "";
          const on = s.id === cur,
            mine = on && it.s === s.id,
            tag = spread && Math.abs(l.cost - lo) < 0.005 ? "lo" : spread && Math.abs(l.cost - hi) < 0.005 ? "hi" : "";
          return (
            '<button type="button" class="pb ' +
            tag +
            (mine ? " on" : on ? " use" : "") +
            '"' +
            (k >= 0 ? ' style="grid-column:' + (k + 1) + '"' : "") +
            ' data-ps="' +
            s.id +
            '" data-pid="' +
            esc(lk(it)) +
            '" aria-pressed="' +
            on +
            '" aria-label="' +
            esc(o.rows[i].p.name + " at " + s.n + ": " + money(l.cost) + (tag === "lo" ? ", cheapest" : tag === "hi" ? ", priciest" : "") + (mine ? ", your pick" : on ? ", in your plan" : "")) +
            '"><span>' +
            esc(s.n) +
            "</span><strong>" +
            money(l.cost) +
            "</strong></button>"
          );
        }).join("") +
        (hidden
          ? '<button type="button" class="pb more" data-lpmore="' + esc(lk(it)) + '" aria-label="Show ' + hidden + " more store" + (hidden > 1 ? "s" : "") + '"><strong>+' + hidden + "</strong><span>more</span></button>"
          : "") +
        "</div>" +
        (it.s && at[it.s]
          ? '<p class="sm mut lpnote">You picked ' +
            esc(sName(it.s)) +
            '. <button type="button" class="linkb" data-auto="' +
            esc(lk(it)) +
            '">Use the best plan</button></p>'
          : spread && cur && at[cur] && at[cur].cost - lo >= 0.005
            ? '<p class="sm mut lpnote">Bought at ' +
              esc(sName(cur)) +
              " to keep to fewer stores (+" +
              money(at[cur].cost - lo) +
              ")</p>"
            : "");
    }
    $("#lpLegend").classList.toggle("hide", !any || (lite() && !$("#slist li.open .pb")));
  }
  // ---------- plan bar (phones) ----------
  // a sticky bar above the list: the plan's total and store count, the cheapest single store beside it, or, with
  // manual picks, what the picks cost against the best plan. Tapping it opens the plan by store as a bottom sheet.
  const nStores = (n) => n + " store" + (n === 1 ? "" : "s");
  // "+$0.20 vs best ($8.80)", or for a pick that's cheaper on items but adds a stop the rules skip:
  // "$0.60 less, 1 more store than best ($5.40)"
  function vsBest(o) {
    const d = o.best.total - o.free.total,
      more = o.best.used.size - o.free.stores.length,
      ref = " ($" + o.free.total.toFixed(2) + ")";
    if (d < -0.005)
      return money(-d) + " less" + (more > 0 ? ", " + nStores(more).replace("store", "more store") : "") + " than best" + ref;
    return d > 0.005 ? "+" + money(d) + " vs best" + ref : "same as best" + ref;
  }
  function planSummary(o) {
    const own = o.manual > 0 && o.free;
    const cheapSingle = o.singles.slice().sort((a, b) => a.a.total - b.a.total)[0];
    return {
      label: own ? "Your plan" : "Best plan",
      total: money(o.best.total),
      stores: nStores(o.best.used.size),
      note: own
        ? vsBest(o)
        : cheapSingle && cheapSingle.a.total - o.best.total > 0.005
          ? cheapSingle.s.n + " only " + money(cheapSingle.a.total)
          : "",
    };
  }
  let planNow = null;
  function renderBar(o) {
    planNow = o.best && o.best.lines.some(Boolean) ? o : null;
    $("#planBar").classList.toggle("hide", !planNow);
    if (!planNow) {
      if (!$("#tripDrop").hidden) tripDrop(false);
      closeSheet();
      return;
    }
    const m = planSummary(o);
    // the stores in the plan, in display order: a coloured dot each, and a stripe in their colours under the bar
    const used = STORES.filter((s) => o.best.used.has(s.id));
    const dots = '<span class="pbdots" aria-hidden="true">' + used.map((s) => '<i style="--sc:' + s.c + '"></i>').join("") + "</span>";
    $("#planBar").style.setProperty(
      "--stripe",
      "linear-gradient(90deg," + used.map((s, k) => s.c + " " + (k * 100) / used.length + "% " + ((k + 1) * 100) / used.length + "%").join(",") + ")",
    );
    const bump = $("#pbOpen .pbt") && $("#pbOpen .pbt").textContent !== m.total;
    $("#pbOpen").innerHTML =
      '<span class="pbl">' +
      m.label +
      '</span> <strong class="pbt">' +
      m.total +
      '</strong> <span class="pbs">· ' +
      m.stores +
      "</span>" +
      dots +
      ' <span class="pbgo" aria-hidden="true">View</span>' +
      ' <span class="pbn">' + esc(m.note || "") + "</span>";
    if (bump) $("#pbOpen .pbt").classList.add("bump"); // a short pulse when the total changes
    $("#pbOpen").setAttribute("aria-label", m.label + " " + m.total + ", " + m.stores + (m.note ? ", " + m.note : "") + ". Show the plan by store");
    $("#pbMan").classList.toggle("hide", !(o.manual > 0));
    $("#planBar").classList.toggle("man", o.manual > 0);
    $("#pbCount").textContent = o.manual + " manual";
    $("#pbReset").setAttribute("aria-label", "Reset " + o.manual + " manual pick" + (o.manual === 1 ? "" : "s") + " to the best plan");
    if (!$("#planSheet").hidden) renderSheet();
  }
  function renderSheet() {
    const o = planNow;
    if (!o) return;
    const m = planSummary(o);
    $("#shHead").innerHTML =
      "<span>" + m.label + ' <strong class="pbt">' + m.total + "</strong> · " + m.stores + "</span>" + (m.note ? ' <span class="pbn">' + esc(m.note) + "</span>" : "");
    const by = {};
    o.best.lines.forEach((l, i) => l && (by[l.s] = by[l.s] || []).push({ l, pin: o.rows[i].it.s === l.s }));
    $("#shBody").innerHTML = STORES.filter((s) => by[s.id])
      .map(
        (s) =>
          '<section class="shstore" style="--sc:' +
          s.c +
          '"><h3><span>' +
          esc(s.n) +
          '</span> <span class="num">' +
          money(by[s.id].reduce((a, x) => a + x.l.cost, 0)) +
          "</span></h3><ul>" +
          by[s.id]
            .map(
              ({ l, pin }) =>
                "<li><span>" +
                esc(l.p.name) +
                ' <span class="mut sm">' +
                fmtQty(l.qty) +
                " " +
                esc(qlabel(l.p.unit, l.u, l.qty, l.p)) +
                '</span></span> <span class="num">' +
                money(l.cost) +
                "</span>" +
                (pin ? ' <span class="mtag">manual</span>' : "") +
                "</li>",
            )
            .join("") +
          "</ul></section>",
      )
      .join("") +
      (o.unpriced.length ? '<p class="sm mut">No price yet for: ' + esc(o.unpriced.join(", ")) + ".</p>" : "");
  }
  function openSheet() {
    if (!planNow) return;
    renderSheet();
    $("#planSheet").hidden = false;
    document.body.classList.add("noscroll");
    $("#pbOpen").setAttribute("aria-expanded", "true");
    $("#shClose").focus({ preventScroll: true });
  }
  function closeSheet(back = true) {
    if ($("#planSheet").hidden) return;
    $("#planSheet").hidden = true;
    document.body.classList.remove("noscroll");
    $("#pbOpen").setAttribute("aria-expanded", "false");
    if (back && planNow) $("#pbOpen").focus({ preventScroll: true });
  }
  $("#pbOpen").onclick = openSheet;
  $("#shClose").onclick = () => closeSheet();
  $("#planSheet").addEventListener("click", (e) => {
    if (e.target.closest("[data-shclose]")) closeSheet();
  });
  $("#shFull").onclick = () => {
    closeSheet(false);
    $("#planOut").scrollIntoView({ block: "start" });
  };
  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("#planSheet").hidden) closeSheet();
  });
  // Reset: every manual pick goes back to the plan's choice
  $("#pbReset").onclick = () => {
    let n = 0;
    for (const it of list.items) if (it.s) delete it.s, n++;
    if (n) saveList();
  };

  function renderPlan() {
    const el = $("#planOut");
    const o = optimize();
    renderListPrices(o);
    renderBar(o);
    if (lite()) renderTripSum(); // its rules follow the list
    const { rows, best, unpriced, singles, res, os } = o;
    if (!rows.length) {
      el.innerHTML =
        '<div class="card"><p class="big" style="color:var(--mut)">$0.00</p><p class="mut">Add items to your list and the cheapest store for each one appears here, grouped into one receipt per store.</p></div>';
      return;
    }
    if (!best || !best.lines.some(Boolean)) {
      el.innerHTML =
        '<div class="warn">None of the items on your list have prices yet. Add prices on the <a href="#prices">Price list</a> tab (Edit on a product).</div>';
      return;
    }
    const byStore = {};
    best.lines.filter(Boolean).forEach((l) => (byStore[l.s] = byStore[l.s] || []).push(l));
    const cheapSingle = singles.slice().sort((a, b) => a.a.total - b.a.total)[0];
    const meatMissing = rows.some(({ p }) => meatOnly(p) && !halalStores().some((s) => rate(p, s.id) != null));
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
      h += halalStores().length
        ? '<div class="warn">Meat needs a ' + esc(halalNames()) + " price, since meat is halal-only from " + esc(halalNames()) + ".</div>"
        : '<div class="warn">Meat is bought only at halal stores, and none is on. Tick Zabiha Halal Meat on a store in <a href="#stores">Stores</a>.</div>';
    if (o.partial.length)
      h +=
        '<details class="sm mut partial"><summary>' +
        (o.partial.length === 1 ? esc(o.partial[0].s.n) + " is" : o.partial.length + " stores are") +
        " missing some prices, so they were compared on part of your list</summary><p>" +
        o.partial.map((x) => esc(x.s.n) + " was compared on " + x.priced + " of " + x.of + " items").join("; ") +
        '. Add their missing prices on the <a href="#prices">Price list</a> to compare them fully.</p></details>';
    if (res.approx) h += '<p class="sm mut">With this many stores, the plan is a close estimate rather than the exact best.</p>';
    h += tradeoffHtml(res, os);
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
                  esc(qlabel(l.p.unit, l.u, l.qty, l.p)) +
                  (l.bags ? "" : " @ " + rmoney(l.ur)) +
                  (l.mw != null
                    ? l.pack && !loose(l.p, l.mw)
                      ? " (" + esc(packNote(l)) + ")"
                      : Math.abs(l.mw - 1) < 0.005
                        ? " (priced from its loose price)"
                        : " (" + esc(soldIn(l)) + ")"
                    : "") +
                  "</span>" +
                  "</span><span>" +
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
        '<h3 style="margin-top:20px">If you shop at one store only</h3><div class="scroll"><table class="singles"><tbody>' +
        singles
          .sort((a, b) => a.a.total - b.a.total)
          .map((x) => "<tr><td>" + esc(x.s.n) + '</td><td class="num">' + money(x.a.total) + "</td></tr>")
          .join("") +
        "</tbody></table></div>";
    else
      h +=
        '<p class="sm mut" style="margin-top:14px">No single store has prices for every item, so a one-store comparison isn\'t possible yet.</p>';
    h +=
      '<p style="margin-top:18px"><a class="btnlink" href="#shop">Start shopping: in-store checklist</a></p>';
    el.innerHTML = h;
  }
  const fmtQty = (q) => String(+(+q).toFixed(2));

  // ---------- list ----------
  // lite mode: an item is one line with its name, where to buy it and the quantity. Tapping it opens the unit, the other
  // stores' prices and Remove, for one item at a time. renderListPrices fills in [data-ls].
  let liteOpen = null; // the open item's line key
  const liteLine = (it, p) => {
    const k = lk(it),
      open = k === liteOpen;
    return (
      "<li" + (open ? ' class="open"' : "") + '><button type="button" class="lsum" data-lopen="' + esc(k) + '" aria-expanded="' + open + '"><span>' +
      esc(p.name) + '<span data-ls="' + esc(k) + '"></span></span></button>'
    );
  };
  function liteLineText(o, i, el) {
    const at = o.lineAt[i],
      l = at && (o.best?.lines[i] || Object.values(at).sort((a, b) => a.cost - b.cost)[0]);
    if (!l) return void (el.textContent = "No price yet");
    el.innerHTML = '<i class="dot" style="--sc:' + (storeById(l.s)?.c || "#888") + '"></i>' + esc(sName(l.s)) + " <b>" + money(l.cost) + "</b> for " + fmtQty(l.qty) + " " + esc(qlabel(l.p.unit, l.u, l.qty, l.p));
  }
  function openLine(k) {
    liteOpen = k === liteOpen ? null : k;
    for (const b of document.querySelectorAll("#slist [data-lopen]")) {
      const on = b.dataset.lopen === liteOpen;
      b.parentElement.classList.toggle("open", on);
      b.setAttribute("aria-expanded", String(on));
    }
    $("#lpLegend").classList.toggle("hide", !$("#slist li.open .pb"));
  }
  function renderList() {
    const items = list.items
      .map((it) => ({ it, p: itemP(it) }))
      .filter((r) => r.p);
    $("#emptyList").classList.toggle("hide", items.length > 0);
    $("#slist").innerHTML = items
      .map(
        ({ it, p }) =>
          (lite() ? liteLine(it, p) : kindsOf(p).length || it.k ? '<li class="kn">' : "<li>") +
          "<span>" +
          esc((p.base || p).name) + // the kind is in the menu right under it
          '<span class="cat">' +
          esc(p.category) +
          '</span></span><input type="number" min="0" step="any" value="' +
          esc(it.qty) +
          '" data-q="' +
          esc(lk(it)) +
          '" aria-label="Quantity of ' +
          esc(p.name) +
          '"><select data-u="' +
          esc(lk(it)) +
          '" aria-label="Unit for ' +
          esc(p.name) +
          '">' +
          unitOpts(p.unit, qopt(p.unit, it.u)[0], p) +
          '</select><button class="x" data-rm="' +
          esc(lk(it)) +
          '" aria-label="Remove">✕</button>' +
          kindSel(it, p) +
          '<div class="lp" data-lp="' +
          esc(lk(it)) +
          '"></div></li>',
      )
      .join("");
  }
  // under a list line: which kind to buy, when the product comes in kinds
  function kindSel(it, p) {
    const ks = kindsOf(p).map((k) => k.lab);
    if (it.k && !ks.includes(it.k)) ks.push(it.k);
    if (!ks.length) return "";
    return (
      '<select class="kindsel" data-k="' + esc(lk(it)) + '" aria-label="Variety of ' + esc((p.base || p).name) + '"><option value="">Any variety</option>' +
      ks.map((k) => "<option" + (k === it.k ? " selected" : "") + ">" + esc(k) + "</option>").join("") +
      "</select>"
    );
  }
  function addToList(p, qty, u, kind) {
    const cmp = p.unit || products.find((x) => x.id === p.id)?.unit;
    // no size given: the one it starts on
    if (!u) u = startU(cmp, kinded(products.find((x) => x.id === p.id), kind));
    u = qopt(cmp, u)[0];
    // the same product in a size already on the list adds up in that line's unit; a kind is its own line
    const k = lk({ id: p.id, k: kind }),
      ex = list.items.find((i) => lk(i) === k);
    if (ex) {
      ex.qty = cleanQty((+ex.qty || 0) + (qty * qopt(cmp, u)[3]) / qopt(cmp, ex.u)[3]);
      dropPaid(k);
    } else list.items.push({ id: p.id, qty, ...(u === defU(cmp) ? {} : { u }), ...(kind ? { k: kind } : {}) });
    renderList();
    saveList();
  }
  const norm = (s) =>
    String(s || "")
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase();

  // ---------- product names: plurals, other names ----------
  // a name's key ignores case, spaces, punctuation, accents and plurals: "Tomatoes" = "tomato", "Half & Half" = "half and half"
  const singular = (w) =>
    w.length > 4 && w.endsWith("ies")
      ? w.slice(0, -3) + "y"
      : w.length > 4 && w.endsWith("ie")
        ? w.slice(0, -2) + "y"
        : w.length > 4 && /(ches|shes|xes|oes|sses)$/.test(w)
          ? w.slice(0, -2)
          : w.length > 3 && w.endsWith("s") && !/(ss|us|is)$/.test(w)
            ? w.slice(0, -1)
            : w;
  const nameKey = (s) =>
    norm(s)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/&/g, " and ")
      .replace(/[^\p{L}\p{N} ]+/gu, " ")
      .split(" ")
      .filter(Boolean)
      .map(singular)
      .join(" ");
  // built-in other names for the same product; typing any of them finds a product saved under another.
  // fresh: only the leaves, so "coriander powder" or "coriander seeds" never match cilantro
  const ALIASES = [
    { n: ["cilantro", "coriander", "coriander leaves", "fresh coriander", "dhania", "dhaniya", "hara dhania"], fresh: true },
    { n: ["bell pepper", "capsicum", "shimla mirch", "sweet pepper"] },
    { n: ["eggplant", "brinjal", "baingan", "aubergine"] },
    { n: ["okra", "bhindi", "lady finger", "ladies finger"] },
    { n: ["chickpeas", "garbanzo", "garbanzo beans", "chana", "kabuli chana"] },
    { n: ["zucchini", "courgette"] },
    { n: ["green onion", "scallion", "spring onion"] },
    { n: ["yogurt", "yoghurt", "dahi", "curd"] },
    { n: ["cornstarch", "corn starch", "cornflour", "corn flour"] },
    { n: ["bottle gourd", "lauki", "doodhi", "calabash"] },
    { n: ["bitter gourd", "bitter melon", "karela"] },
    { n: ["fenugreek leaves", "methi"] },
    { n: ["spinach", "palak"] },
    { n: ["potato", "aloo"] },
    { n: ["onion", "pyaz", "pyaaz"] },
    { n: ["tomato", "tamatar"] },
    { n: ["garlic", "lahsun", "lehsun"] },
    { n: ["ginger", "adrak"] },
    { n: ["mint", "pudina"] },
    { n: ["red lentils", "masoor dal", "masoor daal", "masoor"] },
    { n: ["ground beef", "beef mince", "minced beef", "beef keema", "beef qeema"] },
    { n: ["ghee", "clarified butter"] },
    { n: ["whole wheat flour", "atta", "chapati flour", "chapatti flour"] },
    { n: ["all purpose flour", "plain flour", "maida"] },
    { n: ["semolina", "sooji", "suji", "rava"] },
    { n: ["gram flour", "besan", "chickpea flour"] },
    { n: ["cumin", "jeera", "zeera"] },
    { n: ["turmeric", "haldi"] },
    { n: ["cardamom", "elaichi"] },
    { n: ["arugula", "rocket"] },
    { n: ["romaine", "cos lettuce"] },
    { n: ["cantaloupe", "muskmelon"] },
    { n: ["powdered sugar", "icing sugar", "confectioners sugar"] },
    { n: ["baking soda", "bicarbonate of soda", "bicarb"] },
    { n: ["green beans", "string beans", "french beans"] },
  ].map((g) => ({ ...g, k: g.n.map(nameKey) }));
  const NOT_FRESH = /\b(powder|seed|ground)\b/;
  const FRESH_RE = new RegExp("(^| )(" + ALIASES.filter((g) => g.fresh).flatMap((g) => g.k).join("|") + ")( |$)");
  // the same name with one other name swapped in: "fresh capsicum" -> "fresh bell pepper", ...
  function nameVariants(key) {
    const out = [key];
    if (!key) return out;
    for (const g of ALIASES) {
      if (g.fresh && NOT_FRESH.test(key)) continue;
      for (const m of g.k) {
        const re = new RegExp("(^| )" + m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "( |$)");
        if (!re.test(key)) continue;
        for (const o of g.k) if (o !== m) out.push(key.replace(re, "$1" + o + "$2"));
      }
    }
    return [...new Set(out)];
  }
  // while you're still typing an other name ("dhani", "corian"): the product's remaining names, so it shows before
  // the last letter. From 3 letters, and not once the word is a whole name itself ("chickpea" isn't "chickpea flour").
  function unfinishedNames(key) {
    if (key.length < 3 || ALIASES.some((g) => g.k.includes(key))) return [];
    return ALIASES.filter((g) => g.k.some((m) => m.startsWith(key))).flatMap((g) => g.k.filter((m) => !m.startsWith(key)));
  }
  // ---------- loose name matching for shared prices ----------
  // canonKey: built-in other names become one name (bhindi -> okra), doubled letters are squashed (chilli -> chili)
  // and words are sorted (milk whole = whole milk). Two keys are the same product when they are equal, or when one
  // word of 6+ letters is off by a single letter (essesnce = essence). Numbers must match exactly.
  const ALIAS_SWAPS = ALIASES.flatMap((g) =>
    g.k.slice(1).map((m) => ({ fresh: g.fresh, to: g.k[0], re: new RegExp("(^| )" + m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "( |$)") , len: m.length })),
  ).sort((a, b) => b.len - a.len);
  const canonCache = new Map();
  function canonKey(name) {
    const raw = String(name || "");
    if (canonCache.has(raw)) return canonCache.get(raw);
    let k = nameKey(raw);
    const nf = NOT_FRESH.test(k);
    for (const a of ALIAS_SWAPS) if (!(a.fresh && nf)) k = k.replace(a.re, "$1" + a.to + "$2");
    const out = k.split(" ").filter(Boolean).map((w) => (/\d/.test(w) ? w : w.replace(/(.)\1+/g, "$1"))).sort().join(" ");
    if (canonCache.size > 5000) canonCache.clear();
    canonCache.set(raw, out);
    return out;
  }
  function oneOff(a, b) {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
  }
  function closeKeys(a, b) {
    if (a === b) return true;
    const x = a.split(" "), y = b.split(" ");
    return (
      x.length === y.length &&
      x.every((w, i) => w === y[i] || (!/\d/.test(w + y[i]) && Math.min(w.length, y[i].length) >= 6 && oneOff(w, y[i])))
    );
  }
  // extra words: every word of one name is in the other ("rice" and "basmati rice"). Never matched on its own:
  // the app asks once whether the two are the same.
  function nearKeys(a, b) {
    if (a === b) return false;
    const x = a.split(" "), y = b.split(" ");
    const [s, l] = x.length < y.length ? [x, y] : [y, x];
    return s.length > 0 && s.length < l.length && s.every((w) => l.includes(w));
  }
  // a product's names: its own and the ones you added under Also called
  const namesOf = (p) => [p.name, ...(Array.isArray(p.aka) ? p.aka : [])];
  const builtInNames = (name) => {
    const k = nameKey(name);
    return nameVariants(k).filter((v) => v !== k);
  };
  // the product a typed name means: its name, an Also called name, or a built-in other name (in that order)
  function findProduct(v) {
    const k = nameKey(v);
    if (!k) return null;
    const by = (keys, own) => products.find((p) => (own ? [p.name] : namesOf(p)).some((n) => keys.includes(nameKey(n))));
    return by([k], true) || by([k], false) || by(nameVariants(k), false) || null;
  }
  // a name not in the price list: open the add-product form with it, and put it on the list once saved
  function newFromPick() {
    const raw = $("#pqty").value.trim();
    const q = raw === "" ? 1 : +raw;
    if (!(q > 0) || q > MAXQ) {
      $("#pickHint").textContent = "Enter a quantity above 0" + (q > MAXQ ? " and up to " + MAXQ : "") + ".";
      return;
    }
    if (!norm($("#pick").value)) return;
    closeSugg();
    if (editId) resetForm();
    $("#fname").value = $("#pick").value.trim();
    $("#fname").dispatchEvent(new Event("input"));
    $("#pickHint").textContent = "Not in the price list yet. Fill in its prices, then save.";
    fromList = true;
    $("#fmsg").textContent = '"' + $("#fname").value + '" isn\'t in the price list yet. Add a price for any store, then save: it goes straight onto your list.';
    updLook();
    location.hash = "#prices";
    openForm("#pr-" + fStore);
  }
  $("#addItem").onclick = () => {
    closeSugg();
    const typed = $("#pick").value.trim(),
      n = norm(typed);
    const { p, kind } = pickOf(typed);
    const raw = $("#pqty").value.trim();
    const q = raw === "" ? 1 : +raw;
    if (!(q > 0) || q > MAXQ) {
      $("#pickHint").textContent = "Enter a quantity above 0" + (q > MAXQ ? " and up to " + MAXQ : "") + ".";
      return;
    }
    if (!p && n && matchProducts(typed).length) {
      // close matches in the price list: pick one (Enter takes the highlighted one) or choose + Add for a new product
      renderSugg(true);
      suggMark(0);
      $("#pick").focus();
      $("#pickHint").textContent = "Pick a match above (Enter adds the highlighted one), or choose + Add for a new product.";
      return;
    }
    if (!p) return void newFromPick();
    addToList(p, cleanQty(q), $("#punit").value, kind);
    $("#pick").value = "";
    $("#pqty").value = 1;
    updPickUnit();
    if (!kind && nameKey(p.name) !== nameKey(typed)) $("#pickHint").textContent = "Added " + p.name + ' (you typed "' + typed + '").';
  };
  for (const id of ["#pick", "#pqty"])
    $(id).addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !(id === "#pick" && suggAt >= 0)) $("#addItem").click();
    });
  // show the unit next to Qty as you type: the saved product's unit, or the likely unit for a new name
  // what the Product box says: "Apples", or "Apples (Honeycrisp)" once a kind is chosen
  function pickOf(v) {
    const p = findProduct(v),
      m = !p && /^(.+?) \(([^()]+)\)$/.exec(v),
      b = m && findProduct(m[1]),
      k = b && kindsOf(b).find((x) => nameKey(x.lab) === nameKey(m[2]));
    return k ? { p: b, kind: k.lab } : { p, kind: undefined };
  }
  function updPickUnit() {
    const v = $("#pick").value.trim();
    const got = pickOf(v),
      p = kinded(got.p, got.kind);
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
            : startU(u, p),
          p,
        )
      : '<option value="">Unit</option>';
    sel.dataset.cmp = u || "";
    sel.dataset.pid = p?.id || "";
    if (lite()) {
      // no Qty or Unit here: both are on the item's own line in the list
      $("#pickHint").textContent = v && !matchProducts(v).length && !p ? "Not in the price list yet. Press Add to enter its prices." : "Tap a match to add it to your list.";
      return;
    }
    const chips = p ? packChips(p, sel.value) : "";
    $("#pickHint").innerHTML = p && kindsOf(p).length
      ? chips
      : p
      ? esc(
          (nameKey(p.name) !== nameKey(v) ? "That's " + p.name + " in your price list. " : "") +
            "Priced per " + ul(p.unit) + "." + (chips ? "" : " Pick another size under Unit if you're buying a different one."),
        ) + chips
      : esc(
          v && matchProducts(v).length
            ? "Tap your product in the list above."
            : g
              ? "New product, likely priced per " + ul(g.u) + ". Press Add to enter its prices."
              : HINT,
        );
  }
  $("#pickHint").addEventListener("click", (e) => {
    const kb = e.target.closest("[data-kind]");
    if (kb) {
      // the kind joins the name; "Change variety" takes it off and shows them all again
      const { p } = pickOf($("#pick").value.trim());
      if (p) $("#pick").value = kinded(p, kb.dataset.kind).name;
      updPickUnit();
      (kb.dataset.kind ? $("#pqty") : $("#pickHint [data-kind]"))?.focus({ preventScroll: true });
      return;
    }
    const b = e.target.closest("[data-pk]");
    if (!b) return;
    const sel = $("#punit"),
      on = sel.value !== b.dataset.pk;
    sel.value = on ? b.dataset.pk : defU(sel.dataset.cmp);
    for (const x of document.querySelectorAll("#pickHint [data-pk]")) {
      x.classList.toggle("on", on && x === b);
      x.setAttribute("aria-pressed", String(on && x === b));
    }
    if (on && b.dataset.pk.startsWith("bag:") && (!+$("#pqty").value || +$("#pqty").value > 20)) $("#pqty").value = 1;
  });
  $("#punit").addEventListener("change", () => {
    for (const x of document.querySelectorAll("#pickHint [data-pk]")) {
      const on = x.dataset.pk === $("#punit").value;
      x.classList.toggle("on", on);
      x.setAttribute("aria-pressed", String(on));
    }
  });
  $("#pick").addEventListener("input", () => {
    updPickUnit();
    renderSugg();
  });

  // ---------- suggestions while typing a product ----------
  // matches from the price list: names that start with what you typed first, then a word that starts with it, then anywhere
  let sugg = [],
    suggAt = -1;
  // the varieties of a product that the typed words name: "rotini", "pasta rotini" and "kukure" (one letter off) all work.
  // Each label once, at the store where it costs least
  function varsFor(p, q) {
    const words = nameKey(q).split(" ").filter(Boolean);
    if (!words.length) return [];
    const own = namesOf(p).flatMap((n) => nameKey(n).split(" ")),
      hit = (w, x) => x.startsWith(w) || (Math.min(w.length, x.length) >= 6 && oneOff(w, x)),
      out = new Map();
    for (const e of Object.values(p.prices || {}).concat(...Object.values(p.more || {}), ...Object.values(p.shared || {}), ...STORES.map((s) => communityFor(p, s.id)))) {
      const lab = String(e?.label || "").trim(),
        k = nameKey(lab);
      if (!k || out.has(k)) continue;
      const ls = k.split(" ");
      if (words.some((w) => ls.some((x) => hit(w, x))) && words.every((w) => [...ls, ...own].some((x) => hit(w, x)))) out.set(k, lab);
    }
    if (!out.size) return [];
    return kindsOf(p)
      .filter((k) => out.has(nameKey(k.lab)))
      .map((k) => ({ lab: k.lab, ...k.at[0] }))
      .sort((a, b) => a.r - b.r);
  }
  // well-known varieties and brands, so "gal" and "honeyc" find your Apples before you have a price for that kind
  const KINDS = Object.entries({
    Apples: "Gala, Fuji, Honeycrisp, Granny Smith, McIntosh, Pink Lady, Cosmic Crisp, Red Delicious, Golden Delicious, Ambrosia, Envy, Jazz, Empire, Cortland, Braeburn, SnapDragon, Opal",
    Pears: "Bartlett, Anjou, Bosc",
    Oranges: "Navel, Valencia, Cara Cara",
    Mango: "Ataulfo, Alphonso, Kesar, Tommy Atkins",
    Grapes: "Cotton Candy, Concord",
    Potatoes: "Russet, Yukon Gold, Idaho",
    Tomatoes: "Roma, Beefsteak, Campari",
    Mushrooms: "Baby bella, Cremini, Portobello, Shiitake",
    Rice: "Basmati, Jasmine, Sona Masoori, Arborio",
    Pasta: "Rotini, Penne, Spaghetti, Linguine, Fettuccine, Angel hair, Rigatoni, Ziti, Farfalle, Fusilli, Macaroni, Orzo",
    Cheese: "Cheddar, Mozzarella, Provolone, Swiss, Parmesan, Gouda, Colby Jack, Pepper Jack, Feta",
    Chips: "Kurkure, Lay's, Ruffles, Pringles",
  }).map(([n, ks]) => [n, ks.split(", ")]);
  // products of yours that a well-known brand or variety is, though no price of yours says so: "penne" -> Pasta
  function kindOf(q) {
    const key = nameKey(q);
    if (key.length < 3) return [];
    const out = [],
      add = (p, lab) => p && !out.some((x) => x.p === p) && out.push({ p, lab });
    for (const [n, ks] of KINDS) {
      const lab = ks.find((k) => nameKey(k).startsWith(key));
      if (lab) add(findProduct(n), lab);
    }
    const c = window.GrocialReceipt.commonName(q);
    if (!out.length && c.known && c.clear && c.name) {
      const p = findProduct(c.name) || (c.head && (c.kind || / cheese$/i.test(c.name)) && findProduct(c.name.split(" ").at(-1)));
      // "coriander powder" has the product's own name in it: another product, not a kind of Cilantro
      const own = p ? namesOf(p).flatMap((n) => [nameKey(n), ...builtInNames(n)]).flatMap((n) => n.split(" ")) : [];
      if (!key.split(" ").some((w) => own.includes(w))) add(p, c.kind || q);
    }
    return out;
  }
  function matchProducts(q, max = 6) {
    const raw = norm(q);
    if (!raw) return [];
    // what you typed, its plural-free key, and each other name for it; names you're still typing rank last
    const typed = [...new Set([raw, ...nameVariants(nameKey(q))])];
    const queries = [...new Set([...typed, ...unfinishedNames(nameKey(q))])].map((x) => x.split(" ").filter(Boolean));
    return products
      .map((p) => {
        let best = null;
        for (const n of namesOf(p)) {
          const nr = norm(n),
            nk = nameKey(n),
            fresh = !NOT_FRESH.test(nk);
          queries.forEach((words, qi) => {
            const wq = words.join(" ");
            // an other name for fresh leaves (cilantro -> coriander) never finds coriander powder or seeds
            if (!words.length || (!fresh && wq !== raw && wq !== nameKey(q) && FRESH_RE.test(wq))) return;
            if (!words.every((w) => nr.includes(w) || nk.includes(singular(w)))) return;
            const w0 = words[0],
              starts = (x) => x.startsWith(w0) || x.startsWith(singular(w0));
            let score = starts(nr) || starts(nk) ? 0 : nk.split(" ").some(starts) || nr.split(/[^\p{L}\p{N}]+/u).some(starts) ? 1 : 2;
            if (qi >= typed.length) score = 3;
            if (best == null || score < best) best = score;
          });
        }
        // not in its name: a variety or brand it's sold as (rotini -> Pasta, kurkure -> Chips)
        if (best == null && varsFor(p, q).length) best = 1;
        return best == null ? null : { p, score: best };
      })
      .concat(kindOf(q).map(({ p }) => ({ p, score: 4 })))
      .filter((x, i, all) => x && all.findIndex((y) => y && y.p === x.p) === i)
      .sort((a, b) => a.score - b.score || a.p.name.split(" ").length - b.p.name.split(" ").length || a.p.name.localeCompare(b.p.name))
      .slice(0, max)
      .map((x) => x.p);
  }
  function cheapest(p) {
    let best = null;
    for (const s of STORES) {
      const r = rate(p, s.id);
      if (r != null && (!best || r < best.r)) best = { r, s };
    }
    return best;
  }
  // a small picture for each product: its category's, or a closer one for a few common products
  const ICONS = { Dairy: "🥛", Vegetables: "🥕", Fruits: "🍎", Cereals: "🌾", Meats: "🍗", Spices: "🌶️", Condiments: "🍯", Snacks: "🍪", Miscellaneous: "🛒" };
  const ICON_OF = [
    [/\bcoconuts?\b/, null, "🥥"],
    [/\beggs?\b/, "Dairy", "🥚"],
    [/\b(cheese|paneer|mozzarella|cheddar|feta|halloumi|parmesan)\b/, "Dairy", "🧀"],
    [/\b(rice|basmati)\b/, "Cereals", "🍚"],
    [/\b(bread|pita|naan|roti|bagels?|buns?)\b/, "Cereals", "🍞"],
    [/\bbananas?\b/, "Fruits", "🍌"],
    [/\b(potato(es)?)\b/, "Vegetables", "🥔"],
    [/\btomato(es)?\b/, "Vegetables", "🍅"],
  ];
  function icon(p) {
    const n = p.name.toLowerCase();
    if (p.category === "Meats" && isFish(n)) return "🐟";
    return ICON_OF.find(([re, c]) => (!c || c === p.category) && re.test(n))?.[2] || ICONS[p.category] || ICONS.Miscellaneous;
  }
  // the name with the typed words marked: "milk" in "Whole milk"
  function markWords(name, q) {
    const words = norm(q).split(" ").filter(Boolean).sort((a, b) => b.length - a.length);
    if (!words.length) return esc(name);
    const re = new RegExp("(" + words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")", "gi");
    return name
      .split(re)
      .map((x, i) => (i % 2 ? "<mark>" + esc(x) + "</mark>" : esc(x)))
      .join("");
  }
  // the typed words are in the product's own name or an other name, so its varieties aren't what was asked for
  const nameHas = (p, v) => namesOf(p).some((n) => norm(n).includes(norm(v)) || nameKey(n).includes(nameKey(v)));
  // beside a suggestion: the kinds you have prices for, or that the kind you typed has no price yet
  const kindsSold = (p) => {
    const ks = kindsOf(p).map((k) => k.lab);
    return ks.length ? " · " + ks.slice(0, 3).join(", ") + (ks.length > 3 ? " +" + (ks.length - 3) + " more" : "") : "";
  };
  const guessed = (p, v) => {
    const g = kindOf(v).find((x) => x.p === p);
    return g ? " · no " + g.lab + " price yet" : "";
  };
  function renderSugg(force) {
    const v = $("#pick").value.trim(),
      box = $("#sugg");
    if (pickOf(v).kind) return void closeSugg(); // "Apples (Honeycrisp)": chosen already
    const exact = findProduct(v);
    const open = force === true || document.activeElement === $("#pick");
    // typed another name for a product you have (dhaniya for Cilantro): show that product first, don't just close the list
    const other = exact && nameKey(exact.name) !== nameKey(v);
    const all = v && open ? [...new Set([...(exact ? [exact] : []), ...matchProducts(v)])] : [];
    // the full name of a product closes the list, unless others go by it too: Powdered sugar for "sugar"
    sugg = exact && !other && !lite() && all.length < 2
      ? []
      : all
          .flatMap((p) => {
            const vs = p === exact || nameHas(p, v) ? [] : varsFor(p, v).slice(0, 3);
            return vs.length ? vs.map((x) => ({ p, v: x })) : [{ p }];
          })
          .slice(0, 6);
    suggAt = -1;
    const items = sugg.map(({ p, v: kind }, i) => {
      const c = kind || cheapest(p);
      return (
        '<li role="option" id="sg' +
        i +
        '" data-i="' +
        i +
        '"><span class="sgi" aria-hidden="true">' +
        icon(p) +
        '</span><span class="sgn"><strong>' +
        markWords(p.name + (kind ? " (" + kind.lab + ")" : ""), v) +
        '</strong><span class="sm mut">' +
        esc(p.category) +
        esc(kind ? "" : nameHas(p, v) || p === exact ? kindsSold(p) : guessed(p, v)) +
        "</span></span>" +
        (c
          ? '<span class="sgp" style="--sc:' + c.s.c + '"><b>' + (!kind && kindsOf(p).length > 1 ? "from " : "") + rmoney(c.r) + "/" + esc(ul(p.unit)) + '</b><span class="sm"><i class="dot"></i>' + esc(c.s.n) + "</span></span>"
          : '<span class="sm mut">no price</span>') +
        "</li>"
      );
    });
    // nothing in the price list by that name: offer to add it
    if (v && !exact && open)
      items.push('<li role="option" id="sg' + sugg.length + '" data-i="new" class="new"><span>' + (sugg.length ? "Not here? " : "") + '+ Add "' + esc(v) + '" to the price list</span></li>');
    box.innerHTML = items.join("");
    box.classList.toggle("hide", !items.length);
    box.classList.toggle("has", !!sugg.length);
    $("#pick").setAttribute("aria-expanded", String(!!items.length));
    $("#pick").removeAttribute("aria-activedescendant");
  }
  function pickSugg(li) {
    if (li.dataset.i === "new") {
      newFromPick();
      return;
    }
    const { p, v: kind } = sugg[+li.dataset.i] || {};
    if (!p) return;
    if (lite()) {
      // one tap adds it; the box stays ready for the next item
      addToList(p, 1, "", kind?.lab);
      $("#pick").value = "";
      closeSugg();
      updPickUnit();
      $("#pickHint").textContent = "Added " + p.name + (kind ? " (" + kind.lab + ")" : "") + ". Change how many on the list below.";
      $("#pick").focus({ preventScroll: true });
      return;
    }
    $("#pick").value = kinded(p, kind?.lab).name;
    closeSugg();
    updPickUnit();
    $("#pqty").focus();
    $("#pqty").select();
  }
  // highlight suggestion i (-1: none)
  function suggMark(i) {
    const lis = [...$("#sugg").querySelectorAll("li")];
    suggAt = i < lis.length ? i : -1;
    lis.forEach((li, j) => li.classList.toggle("on", j === suggAt));
    if (suggAt >= 0) $("#pick").setAttribute("aria-activedescendant", lis[suggAt].id);
    else $("#pick").removeAttribute("aria-activedescendant");
  }
  function closeSugg() {
    sugg = [];
    suggAt = -1;
    $("#sugg").innerHTML = "";
    $("#sugg").classList.add("hide");
    $("#pick").setAttribute("aria-expanded", "false");
    $("#pick").removeAttribute("aria-activedescendant");
  }
  // pointerdown keeps focus in the box, so the list doesn't close before the tap lands
  $("#sugg").addEventListener("pointerdown", (e) => e.preventDefault());
  $("#sugg").addEventListener("click", (e) => {
    const li = e.target.closest("li");
    if (li) pickSugg(li);
  });
  $("#pick").addEventListener("focus", renderSugg);
  // no close on blur: the list sits in the page flow, and closing it as you tap Qty or Add would move them under your finger
  $("#pick").addEventListener("keydown", (e) => {
    const lis = [...$("#sugg").querySelectorAll("li")];
    if (!lis.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      let at = (suggAt + (e.key === "ArrowDown" ? 1 : -1) + lis.length + 1) % (lis.length + 1);
      suggMark(at === lis.length ? -1 : at);
    } else if (e.key === "Enter" && suggAt >= 0) {
      e.preventDefault();
      e.stopImmediatePropagation();
      pickSugg(lis[suggAt]);
    } else if (e.key === "Escape") closeSugg();
  });
  $("#slist").addEventListener("change", (e) => {
    const kk = e.target.dataset.k,
      uk = kk || e.target.dataset.u;
    if (uk) {
      const it = findLine(uk),
        p = it && products.find((x) => x.id === it.id);
      if (it && p) {
        dropPaid(uk);
        if (kk) {
          e.target.value ? (it.k = e.target.value) : delete it.k;
          // a bag this kind doesn't come in: back to what it's sold as
          const kp = itemP(it);
          if (!qopts(p.unit, kp).some((o) => o[0] === (it.u || defU(p.unit)))) it.u = startU(p.unit, kp);
          if (it.u === defU(p.unit)) delete it.u;
        } else if (e.target.value === defU(p.unit)) delete it.u;
        else it.u = e.target.value;
        // now the same line as another one (e.g. both Gala): add it into that line
        const k = lk(it),
          other = list.items.find((i) => i !== it && lk(i) === k);
        if (liteOpen === uk) liteOpen = k; // the open line stays open
        if (other) {
          other.qty = cleanQty((+other.qty || 0) + ((+it.qty || 0) * qopt(p.unit, it.u)[3]) / qopt(p.unit, other.u)[3]);
          list.items = list.items.filter((i) => i !== it);
          dropPaid(k);
        }
        renderList();
        saveList();
      }
      return;
    }
    const qk = e.target.dataset.q;
    if (!qk) return;
    const it = findLine(qk);
    if (it) {
      const q = cleanQty(e.target.value);
      if (q !== cleanQty(it.qty)) dropPaid(qk);
      it.qty = q;
      e.target.value = it.qty;
      saveList();
    }
  });
  $("#slist").addEventListener("click", (e) => {
    const line = e.target.closest("[data-lopen]");
    if (line) return openLine(line.dataset.lopen);
    const more = e.target.closest("[data-lpmore]");
    if (more) {
      lpOpen.add(more.dataset.lpmore);
      renderPlan();
      return;
    }
    // a price button: buy this item at that store; tapping your pick again (or "Use the best plan") goes back to the plan's choice
    const pb = e.target.closest("[data-ps],[data-auto]");
    if (pb) {
      const it = findLine(pb.dataset.pid || pb.dataset.auto);
      if (!it) return;
      if (pb.dataset.auto || it.s === pb.dataset.ps) delete it.s;
      else if (pb.getAttribute("aria-pressed") === "true" && !it.s) return;
      else it.s = pb.dataset.ps;
      saveList();
      const back = pb.dataset.auto
        ? $('#slist [data-pid="' + CSS.escape(lk(it)) + '"].on')
        : $('#slist [data-pid="' + CSS.escape(lk(it)) + '"][data-ps="' + pb.dataset.ps + '"]');
      back?.focus({ preventScroll: true });
      return;
    }
    const id = e.target.dataset.rm;
    if (!id) return;
    list.items = list.items.filter((i) => lk(i) !== id);
    renderList();
    saveList();
  });
  // two taps, like deleting a product: the first asks, a second within 3 seconds clears
  let clearT = null;
  $("#clearList").onclick = () => {
    const b = $("#clearList");
    if (!list.items.length) return;
    if (!clearT) {
      b.dataset.was = b.textContent;
      b.textContent = "Clear all " + list.items.length + "?";
      clearT = setTimeout(() => {
        clearT = null;
        b.textContent = b.dataset.was;
      }, 3000);
      return;
    }
    clearTimeout(clearT);
    clearT = null;
    b.textContent = b.dataset.was;
    list.items = [];
    renderList();
    saveList();
  };

  // ---------- settings ----------
  // sliders and the Zubaidah toggle; the optimizer reads them through optSettings()
  const SLIDERS = RULES;
  const showRule = (k, v) => (k === "maxStores" ? String(v) : k === "minSave" ? money(v) : dollars(v));
  function renderSettings() {
    // the store limit goes up to one less than the stores compared (at least 3, at most 6)
    for (const k of SLIDERS) {
      const v = ruleValue(k),
        on = ruleOn(k);
      $("#s-" + k).value = v;
      $("#s-" + k).disabled = !on;
      if (document.activeElement !== $("#n-" + k)) $("#n-" + k).value = String(v);
      $("#n-" + k).disabled = !on;
      if (k !== "maxStores") $("#s-" + k + "V").textContent = on ? showRule(k, v) : "off";
      $("#u-" + k).checked = on;
    }
    $("#s-zubaidahFixed").checked = settings.zubaidahFixed !== false;
    renderMaxStores();
    const hs = halalStores().length;
    $(".halalnote").innerHTML =
      (hs ? "Your halal store" + (hs > 1 ? "s" : "") + ': <span class="hN">' + esc(halalNames()) + "</span>." : "You have no halal store yet.") +
      ' Mark ' + (hs ? "another" : "one") + ' store as halal in <a href="#stores">Stores</a>.';
    renderTripSum();
  }
  // the store limit (1 to 6) can be more than the stores you compare: then the plan simply uses every store you have,
  // and the summary says so instead of promising more stores than there are
  const storeCap = () => Math.min(ruleValue("maxStores"), STORES.length);
  function renderMaxStores() {
    const on = ruleOn("maxStores"),
      v = ruleValue("maxStores");
    $("#lbl-maxStores").innerHTML = on
      ? 'Visit at most <span id="s-maxStoresV">' + v + "</span> store" + (v === 1 ? "" : "s") + " per trip, not counting the halal meat stop"
      : "No store limit: visit as many stores as it takes (tick to set a limit)";
  }
  // a summary at the top of Trip settings that says what the rules do, so the rules under "More options" are visible too.
  // "See less" shrinks it to one short line (remembered on this device); a value changed from the default is highlighted
  const SUM_KEY = "grocial-tripsum";
  let sumShort = false;
  try {
    sumShort = localStorage.getItem(SUM_KEY) === "short";
  } catch {}
  function renderTripSum() {
    if (lite()) {
      $("#tripSettings > summary").textContent = "Trip settings";
      $("#pbTrip").dataset.changed = "";
      const r = optSettings(),
        cap = Math.min(r.maxStores, STORES.length),
        n = liteList.items;
      $("#tripSumText").innerHTML =
        '<p class="tshead">Set for your list</p><p>' +
        (n
          ? "For " + plural(n, "item") + " worth about " + dollars(Math.max(1, Math.round(liteList.worth))) + ": up to <strong>" + plural(cap, "store") + "</strong>" +
            (cap > 1 ? ", and at least <strong>" + dollars(r.minBasket) + "</strong> of items at an extra store" : "") + "."
          : "The number of stores and the least to buy at each one adjust to your list.") +
        (halalStores().length ? " " + esc(halalNames()) + " for meat doesn't count as an extra store." : "") +
        "</p>";
      return;
    }
    const tc = tripChanged();
    $("#tripSettings > summary").textContent = tc ? "Trip settings (changed)" : "Trip settings";
    $("#pbTrip").dataset.changed = tc ? "1" : "";
    const val = (k, t) => {
      const ch = !ruleOn(k) || ruleValue(k) !== OPT_DEF[k];
      return "<strong" + (ch ? ' class="ch"' : "") + ">" + esc(t) + "</strong>";
    };
    const on = Object.fromEntries(RULES.map((k) => [k, ruleOn(k)]));
    const v = Object.fromEntries(RULES.map((k) => [k, ruleValue(k)]));
    const meat = halalStores().length && settings.zubaidahFixed !== false;
    const zCh = settings.zubaidahFixed === false ? ' class="ch"' : "";
    let h;
    if (sumShort) {
      // one line: "Up to 3 stores · min $5 saving · min $25 basket · $5 a trip"
      const cap = storeCap(),
        few = cap < v.maxStores;
      const parts = [
        on.maxStores
          ? val("maxStores", "Up to " + v.maxStores + " store" + (v.maxStores === 1 ? "" : "s")) + (few ? " (you have " + cap + ")" : "")
          : val("maxStores", "Any number of stores"),
      ];
      if (on.minSave) parts.push("min " + val("minSave", dollars(v.minSave)) + " saving");
      if (on.minBasket) parts.push("min " + val("minBasket", dollars(v.minBasket)) + " basket");
      if (on.trip) parts.push(val("trip", dollars(v.trip)) + " a trip");
      h = '<p class="tsshort">' + parts.join(" · ") + " " + sizeBtn() + "</p>";
    } else {
      const head = on.minSave || on.minBasket || on.trip ? "Fewer stores, small savings skipped." : "Lowest prices, even if it takes more stores.";
      let t =
        "You'll shop at " +
        (on.maxStores
          ? storeCap() < v.maxStores
            ? "up to " + val("maxStores", storeCap() + " store" + (storeCap() === 1 ? "" : "s")) + " (all you compare; your limit is " + v.maxStores + ")"
            : "up to " + val("maxStores", v.maxStores + " store" + (v.maxStores === 1 ? "" : "s"))
          : val("maxStores", "as many stores as it takes")) +
        // when the limit is more than the stores you have, the number above already counts the halal store
        (meat && !(on.maxStores && storeCap() < v.maxStores) ? ", plus " + esc(halalNames()) + " for meat" : "") +
        ".";
      const skip = [];
      if (on.minSave) skip.push("it saves you less than " + val("minSave", dollars(v.minSave)));
      if (on.minBasket) skip.push("you'd buy under " + val("minBasket", dollars(v.minBasket)) + " there");
      if (skip.length) t += " A store is skipped if " + skip.join(" or ") + ".";
      if (on.trip) t += " Each extra trip counts as " + val("trip", dollars(v.trip)) + ".";
      if (halalStores().length && !meat) t += " <strong" + zCh + ">" + esc(halalNames()) + " counts as a store for meat.</strong>";
      h = '<p class="tshead">' + head + "</p><p>" + t + " " + sizeBtn() + "</p>";
    }
    $("#tripSumText").innerHTML = h;
    $("#tripSum").setAttribute("aria-expanded", String(!sumShort));
  }
  // "See less" / "See more" sits at the end of the summary text, on the same line; a tap anywhere on the summary switches
  const sizeBtn = () => '<span class="tsmore" id="tripSumSize">' + (sumShort ? "See more" : "See less") + "</span>";
  function toggleSum() {
    if (lite()) return;
    sumShort = !sumShort;
    try {
      localStorage.setItem(SUM_KEY, sumShort ? "short" : "full");
    } catch {}
    renderTripSum();
  }
  $("#tripSum").addEventListener("click", (e) => {
    if (!e.target.closest("a")) toggleSum();
  });
  $("#tripSum").addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    toggleSum();
  });
  // the "Two ways to change a price" hint on the In store tab: the same See less / See more, remembered on this device
  const HINT_KEY = "grocial-shophint";
  let hintShort = false;
  try {
    const h = localStorage.getItem(HINT_KEY);
    hintShort = h ? h === "short" : matchMedia("(max-width: 600px)").matches; // a phone starts with the one-line hint
  } catch {}
  function renderShopHint() {
    $("#shopHintMore").classList.toggle("hide", hintShort);
    $("#shopHintSize").textContent = hintShort ? "See more" : "See less";
    $("#shopHint").setAttribute("aria-expanded", String(!hintShort));
  }
  function toggleShopHint() {
    hintShort = !hintShort;
    try {
      localStorage.setItem(HINT_KEY, hintShort ? "short" : "full");
    } catch {}
    renderShopHint();
  }
  renderShopHint();
  $("#shopHint").addEventListener("click", toggleShopHint);
  $("#shopHint").addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    toggleShopHint();
  });


  // a typed value: up to 2 decimals (whole stores for the store limit), kept within the slider's range
  for (const k of SLIDERS)
    $("#n-" + k).addEventListener("input", (e) => {
      const el = e.target;
      if (el.value === "" || !isFinite(+el.value)) return;
      const lo = +$("#s-" + k).min,
        hi = +$("#s-" + k).max;
      let v = Math.min(hi, Math.max(lo, +el.value));
      v = k === "maxStores" ? Math.round(v) : Math.round(v * 100) / 100;
      settings[k] = v;
      $("#s-" + k).value = v;
      if (k === "maxStores") renderMaxStores();
      else $("#s-" + k + "V").textContent = showRule(k, v);
      renderTripSum();
      renderPlan();
      renderShop();
      saveSettings();
    });
  // leaving the box shows the value that is actually used (clamped and rounded)
  for (const k of SLIDERS) $("#n-" + k).addEventListener("change", (e) => (e.target.value = String(ruleValue(k))));
  for (const k of SLIDERS)
    $("#s-" + k).addEventListener("input", (e) => {
      settings[k] = +e.target.value;
      $("#n-" + k).value = e.target.value;
      if (k === "maxStores") renderMaxStores();
      else $("#s-" + k + "V").textContent = showRule(k, settings[k]);
      renderTripSum();
      renderPlan();
      renderShop();
      saveSettings();
    });
  for (const k of SLIDERS)
    $("#u-" + k).addEventListener("change", (e) => {
      settings.on = { ...(settings.on || {}), [k]: e.target.checked };
      if (e.target.checked) delete settings.on[k];
      if (!Object.keys(settings.on).length) delete settings.on;
      renderSettings();
      renderPlan();
      renderShop();
      saveSettings();
    });
  $("#s-zubaidahFixed").addEventListener("change", (e) => {
    settings.zubaidahFixed = e.target.checked;
    renderTripSum();
    renderPlan();
    renderShop();
    saveSettings();
  });
  $("#s-reset").onclick = () => {
    for (const k of [...SLIDERS, "zubaidahFixed", "on"]) delete settings[k];
    renderSettings();
    renderPlan();
    renderShop();
    saveSettings();
  };

  // ---------- product form ----------
  // no category until one is picked or guessed: a name the app doesn't know must not land in Dairy unseen
  $("#fcat").innerHTML = '<option value="">Pick a category</option>' + CATS.map((c) => "<option>" + c + "</option>").join("");
  const sizeOpts = () => {
    const cmp = $("#funit").value;
    return SIZE[dim(cmp)].map((x) => "<option" + (x[0] === natU(cmp) ? " selected" : "") + ">" + x[0] + "</option>").join("");
  };
  function buildStoreForms() {
    const u = dim($("#funit").value);
    $("#fstore").innerHTML = STORES.map((s) => '<option value="' + s.id + '">' + esc(s.n) + "</option>").join("");
    // the store being priced, as big buttons in each store's colour, so it's always clear which store a price is for
    $("#spick").innerHTML = STORES.map(
      (s) =>
        '<button type="button" class="spb" role="tab" data-pick="' +
        s.id +
        '" style="--sc:' +
        s.c +
        '"><span class="spn">' +
        esc(s.n) +
        '</span><span class="spr" id="spr-' +
        s.id +
        '"></span></button>',
    ).join("");
    $("#sforms").innerHTML = STORES.map(
      (s) =>
        '<div class="sbox" id="sb-' +
        s.id +
        '" style="--sc:' +
        s.c +
        '"><h4 class="sbn">' +
        esc(s.n) +
        '</h4><div class="row"><div><label for="pr-' +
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
        sizeOpts() +
        '</select></div></div><input class="vlab" id="vl-' +
        s.id +
        '" placeholder="Variety (optional), e.g. Honeycrisp" aria-label="Variety at ' +
        esc(s.n) +
        '"><div id="mo-' +
        s.id +
        '"></div><button type="button" class="linkb" data-more="' +
        s.id +
        '">+ Another size</button><div class="rate" id="rt-' +
        s.id +
        '"></div></div>',
    ).join("");
    showStore();
    updRates();
  }
  // the form shows one store at a time, picked in the Store dropdown, so it stays short on a phone
  let fStore = STORES[0]?.id,
    fromList = false; // the form was opened by typing a new product in the shopping list: saving adds it there
  function showStore(sid) {
    if (sid) fStore = sid;
    if (!STORES.some((s) => s.id === fStore)) fStore = STORES[0]?.id;
    $("#fstore").value = fStore;
    STORES.forEach((s) => $("#sb-" + s.id)?.classList.toggle("cur", s.id === fStore));
    for (const b of document.querySelectorAll("#spick .spb")) b.setAttribute("aria-selected", String(b.dataset.pick === fStore));
  }
  $("#spick").addEventListener("click", (e) => {
    const b = e.target.closest("[data-pick]");
    if (!b || b.disabled) return;
    showStore(b.dataset.pick);
    $("#pr-" + fStore)?.focus();
  });
  $("#fcont").innerHTML = '<option value="">Usual</option>' + [...CONTS, "none"].map((c) => '<option value="' + c + '">' + (c === "none" ? "none (loose)" : c) + "</option>").join("");
  $("#fcont").onchange = () => updRates();
  $("#fstore").onchange = () => showStore($("#fstore").value);
  function addMoreRow(sid, e) {
    const u = dim($("#funit").value);
    const d = document.createElement("div");
    d.className = "mwrap";
    d.innerHTML =
      '<div class="row mrow"><div><input class="mpr" type="number" min="0" step="0.01" inputmode="decimal" aria-label="Price $" placeholder="Price $"></div><div><input class="msz" type="number" min="0" step="any" value="1" aria-label="Pack size"></div><div><select class="msu" aria-label="Unit">' +
      sizeOpts() +
      '</select></div><button type="button" class="x nf mrm" aria-label="Remove this size">✕</button></div><input class="vlab mlb" placeholder="Variety (optional)" aria-label="Variety">';
    $("#mo-" + sid).append(d);
    if (e) {
      d.querySelector(".mpr").value = e.price;
      d.querySelector(".msz").value = e.size;
      if (SIZE[u].some((x) => x[0] === e.unit)) d.querySelector(".msu").value = e.unit;
      d.querySelector(".mlb").value = e.label || "";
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
          at: today(),
          ...($("#vl-" + s.id).value.trim()
            ? {
                label: $("#vl-" + s.id)
                  .value.trim()
                  .replace(/\s+/g, " "),
              }
            : {}),
        };
      }
    });
    const more = {};
    STORES.forEach((s) => {
      const rows = [...$("#mo-" + s.id).querySelectorAll(".mwrap")]
        .filter((r) => r.querySelector(".mpr").value !== "")
        .map((r) => ({
          price: +r.querySelector(".mpr").value,
          size: +r.querySelector(".msz").value || 1,
          unit: r.querySelector(".msu").value,
          src: "manual",
          at: today(),
          ...(r.querySelector(".mlb").value.trim()
            ? { label: r.querySelector(".mlb").value.trim().replace(/\s+/g, " ") }
            : {}),
        }));
      if (rows.length) more[s.id] = rows;
    });
    const name = $("#fname").value.trim().replace(/\s+/g, " ");
    return {
      name,
      category: $("#fcat").value,
      unit,
      prices,
      ...(Object.keys(more).length ? { more } : {}),
      ...((a) => (a.length ? { aka: a } : {}))(readAka(name)),
      ...($("#fcont").value ? { cont: $("#fcont").value } : {}),
    };
  }
  function updRates() {
    const p = readForm();
    $("#bagNote").classList.toggle("hide", p.unit !== "lb");
    $("#fcontBox").classList.toggle("hide", p.unit.startsWith("box"));
    $("#fcont").options[0].textContent = p.name ? "Usual: " + (usualCont(p) || "none") : "Usual";
    const meat = meatOnly(p);
    $("#meatNote").classList.toggle("hide", !meat);
    $("#fishNote").classList.toggle("hide", !(p.category === "Meats" && !meat));
    $("#meatAsk").classList.toggle("hide", !(looksMeat(p.name) && p.category !== "Meats"));
    STORES.forEach((s) => {
      const r = rate(p, s.id),
        off = meat && !halalAt(s.id);
      $("#sb-" + s.id).classList.toggle("off", off);
      for (const k of ["pr-", "sz-", "su-", "vl-"]) $("#" + k + s.id).disabled = off;
      $("#sb-" + s.id)
        .querySelectorAll(".mwrap input,.mwrap select,.mwrap button,[data-more]")
        .forEach((x) => (x.disabled = off));
      const src = $("#pr-" + s.id).dataset.src;
      const os = offers(p, s.id);
      const bagTxt = (o) => {
        const w = +o.w.toFixed(2);
        return p.unit === "lb" && !loose(p, w)
          ? ' <span class="mut">· ' + esc(contOf(p) ? o.e.size + " " + o.e.unit : w + " lb") + " " + (contOf(p) || "bag") + "</span>"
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
                  (o.lab ? ' <span class="mut">· ' + esc(o.lab) + "</span>" : "") +
                  (i === 0 && src === "estimate" ? ' <span class="cat">estimate</span>' : "") +
                  "</div>",
              )
              .join("")
          : meat && !halalAt(s.id)
            ? '<span class="mut">Not used (halal)</span>'
            : '<span class="mut">No price</span>';
    });
    // flag a rate that's probably a unit mistake: egg boxes priced per single egg, or 4x+ another store
    const rs = STORES.map((s) => (meat && !halalAt(s.id) ? null : rate(p, s.id)));
    const lo = Math.min(...rs.filter((r) => r > 0));
    const warned = new Set();
    STORES.forEach((s, i) => {
      const r = rs[i];
      if (!(r > 0)) return;
      let w = "";
      const box = p.unit === "box12" || p.unit === "box18";
      if (box && $("#su-" + s.id).value === "each" && (+$("#sz-" + s.id).value || 1) < 6)
        w = "That's " + money(r) + " a " + UL[p.unit] + ", priced as single eggs. If the price is for a box, set Unit to " + natU(p.unit) + ".";
      else if (r >= 4 * lo) w = "This is " + Math.floor(r / lo) + "x the cheapest store. Check the pack size and unit.";
      if (w) {
        warned.add(s.id);
        $("#rt-" + s.id).insertAdjacentHTML("beforeend", '<div class="warn">' + esc(w) + "</div>");
      }
    });
    if (meat && !halalAt(fStore) && halalStores().length) showStore(halalStores()[0].id);
    const per = "/" + (UL[p.unit] || "piece");
    [...$("#fstore").options].forEach((o, i) => {
      const s = STORES[i],
        off = meat && !halalAt(s.id);
      o.disabled = off;
      o.textContent =
        s.n + (off ? " (not used: halal)" : rs[i] != null ? " · " + rmoney(rs[i]) + per + (warned.has(s.id) ? " ⚠" : "") : "");
      const b = document.querySelector('#spick [data-pick="' + s.id + '"]');
      if (b) {
        b.disabled = off;
        b.classList.toggle("has", rs[i] != null);
        $("#spr-" + s.id).textContent = off ? "" : rs[i] != null ? (warned.has(s.id) ? "⚠" : "✓") : "";
        b.title = off ? s.n + ": not used for halal meat" : rs[i] != null ? s.n + ": " + rmoney(rs[i]) + per : s.n + ": no price yet";
      }
    });
    const have = STORES.filter((s, i) => rs[i] != null);
    $("#fsum").innerHTML = have.length
      ? "Prices so far: " +
        have
          .map((s) => {
            const r = rs[STORES.indexOf(s)];
            return (
              '<span class="nowrap">' +
              esc(s.n) +
              " " +
              (r === lo && have.length > 1 ? "<strong>" + rmoney(r) + "</strong>" : rmoney(r)) +
              per +
              (warned.has(s.id) ? " ⚠" : "") +
              "</span>"
            );
          })
          .join(" · ") +
        (meat || have.length === STORES.length ? "" : ". Pick another store above to add its price.")
      : meat
        ? ""
        : "Pick a store above, enter its price, then pick the next store.";
  }
  // Also called: other names you type for this product, comma separated; used only while the box is ticked
  function readAka(name) {
    if (!$("#akaOn").checked) return [];
    const out = [];
    for (const x of $("#faka").value.split(/[,;\n]/)) {
      const n = x.trim().replace(/\s+/g, " ").slice(0, 40);
      if (n && nameKey(n) !== nameKey(name) && !out.some((o) => nameKey(o) === nameKey(n))) out.push(n);
    }
    return out.slice(0, 10);
  }
  function updAka() {
    $("#akaBox").classList.toggle("hide", !$("#akaOn").checked);
    const known = builtInNames($("#fname").value);
    $("#akaKnown").textContent = known.length ? "Already found by: " + known.join(", ") + "." : "";
  }
  $("#akaOn").onchange = () => {
    updAka();
    if ($("#akaOn").checked) $("#faka").focus();
  };
  function updLook() {
    const n = $("#fname").value.trim();
    if (!n) {
      $("#look").innerHTML = "";
      return;
    }
    const q = encodeURIComponent(n);
    // each store with a website: its own search page when the app knows it (Walmart, Wegmans), otherwise a Google
    // search of that website only. Nothing is scraped
    const links = STORES.filter(storeSite),
      look = (s) =>
        s.search
          ? s.search.replace("{q}", q)
          : "https://www.google.com/search?q=" + encodeURIComponent("site:" + new URL(storeSite(s)).hostname.replace(/^www\./, "") + " ") + q;
    $("#look").innerHTML = links.length
      ? '<span class="mut">Look it up:</span>' +
        links.map((s) => '<a href="' + esc(look(s)) + '" target="_blank" rel="noopener">' + esc(s.n) + " search</a>").join("")
      : "";
  }
  let curDim = "lb",
    touched = { c: false, u: false },
    autoSet = false;
  let curCmp = "lb";
  $("#funit").onchange = (e) => {
    if (e && e.isTrusted) touched.u = true;
    const was = curCmp;
    curCmp = $("#funit").value;
    if (dim($("#funit").value) === curDim) {
      // same kind of unit (piece to box of 12): move each store still on the old default to the new one
      document.querySelectorAll("#sforms select").forEach((x) => {
        if (x.value === natU(was)) x.value = natU(curCmp);
      });
      updRates();
      return;
    }
    curDim = dim($("#funit").value);
    const keep = STORES.map((s) => [
      $("#pr-" + s.id).value,
      $("#sz-" + s.id).value,
      $("#pr-" + s.id).dataset.src,
      [...$("#mo-" + s.id).querySelectorAll(".mwrap")].map((r) => ({
        price: r.querySelector(".mpr").value,
        size: r.querySelector(".msz").value,
        label: r.querySelector(".mlb").value,
      })),
      $("#vl-" + s.id).value,
    ]);
    buildStoreForms();
    STORES.forEach((s, i) => {
      $("#pr-" + s.id).value = keep[i][0];
      $("#sz-" + s.id).value = keep[i][1];
      if (keep[i][2]) $("#pr-" + s.id).dataset.src = keep[i][2];
      $("#vl-" + s.id).value = keep[i][4];
      keep[i][3].forEach((e) => addMoreRow(s.id, e));
    });
    updRates();
  };
  $("#fcat").onchange = (e) => {
    touched.c = true;
    updRates();
  };
  $("#setMeats").onclick = () => {
    $("#fcat").value = "Meats";
    $("#fcat").onchange();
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
    updAka();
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
    $("#guessNote").textContent = touched.c || n.length < 3 ? "" : "Pick a category. If none fits, choose Miscellaneous.";
    if (autoSet) {
      autoSet = false;
      if (!touched.c) $("#fcat").value = "";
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
            '". Reply JSON only: {"category": one of "Dairy","Vegetables","Fruits","Cereals","Meats","Spices","Condiments","Snacks","Miscellaneous" (Meats includes poultry and fish; Cereals includes grains, rice, flour, bread, pasta, lentils; Spices includes salt and dried herbs; Condiments includes sauces, pickles, oils and vinegar; Snacks includes chips, cookies, crackers, nuts, chocolate and candy; Miscellaneous is anything that fits none of the others), "compare": one of "lb","each","gal","box12","box18" (how shoppers compare its price: weight lb, per piece, liquid gallon, or egg boxes)}.',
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
      rm.closest(".mwrap").remove();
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
    fromList = false;
    touched = { c: false, u: false };
    autoSet = false;
    $("#guessNote").textContent = "";
    $("#fname").value = "";
    $("#akaOn").checked = false;
    $("#faka").value = "";
    $("#fcont").value = "";
    updAka();
    $("#fcat").value = "";
    $("#funit").value = "lb";
    curDim = "lb";
    curCmp = "lb";
    fStore = STORES[0]?.id;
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
    $("#akaOn").checked = !!p.aka?.length;
    $("#faka").value = (p.aka || []).join(", ");
    $("#fcont").value = p.cont === "none" || CONTS.includes(p.cont) ? p.cont : "";
    updAka();
    $("#fcat").value = p.category;
    $("#funit").value = p.unit;
    curDim = dim(p.unit);
    curCmp = p.unit;
    fStore = (STORES.find((s) => p.prices?.[s.id]) || STORES[0]).id;
    buildStoreForms();
    STORES.forEach((s) => {
      const e = p.prices?.[s.id];
      if (e) {
        $("#pr-" + s.id).value = e.price;
        $("#sz-" + s.id).value = e.size;
        $("#su-" + s.id).value = e.unit;
        $("#pr-" + s.id).dataset.src = e.src || "manual";
        $("#vl-" + s.id).value = e.label || "";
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
    if (!f.category) {
      m.textContent = "Pick a category for " + f.name + ". If none fits, choose Miscellaneous.";
      $("#fcat").focus();
      return;
    }
    // saved outside Meats although the name sounds like meat (you saw the warning): remember it's not meat
    if (looksMeat(f.name) && f.category !== "Meats") f.notMeat = true;
    const bad = [
      ...Object.entries(f.prices),
      ...Object.entries(f.more || {}).flatMap(([s, a]) => a.map((e) => [s, e])),
    ].find(([s, e]) => !(e.price > 0) || !(e.size > 0));
    if (bad) {
      m.textContent = sName(bad[0]) + ": price and size must be above 0.";
      showStore(bad[0]);
      return;
    }
    if (editId && !products.some((p) => p.id === editId)) {
      m.textContent = "This product was deleted while you were editing it. Saving it as a new product.";
      editId = null;
    }
    // the same name (plurals and case ignored), or a name another product is also called
    const others = products.filter((p) => p.id !== editId);
    const dup = others.find((p) => nameKey(p.name) === nameKey(f.name));
    if (dup) {
      m.textContent = '"' + f.name + '" is already in the list' + (dup.name !== f.name ? " as " + dup.name : "") + ". Use Edit on the Price list tab to change it.";
      return;
    }
    for (const n of [f.name, ...(f.aka || [])]) {
      const o = others.find((p) => namesOf(p).some((x) => nameKey(x) === nameKey(n)));
      if (o) {
        m.textContent = '"' + n + '" is already a name for ' + o.name + ". Use a different name, or edit " + o.name + ".";
        return;
      }
    }
    const id = editId || "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    // the form shows only the stores you compare: keep the prices this product has at your other stores
    const old = editId && products.find((p) => p.id === editId);
    let changed = !old;
    if (old) {
      const inForm = (sid) => STORES.some((s) => s.id === sid);
      for (const [sid, e] of Object.entries(old.prices || {})) if (!inForm(sid)) f.prices[sid] = e;
      for (const [sid, a] of Object.entries(old.more || {})) if (!inForm(sid)) (f.more = f.more || {})[sid] = a;
      // a price you didn't change keeps the date it was checked (and where it came from); only new or changed ones get today
      const same = (a, b) => a && b && +a.price === +b.price && +a.size === +b.size && a.unit === b.unit && (a.label || "") === (b.label || "");
      const keep = (e, was) =>
        was && same(e, was) ? Object.assign(e, { at: was.at, src: was.src, ts: was.ts }) : ((changed = true), (e.fresh = true), e);
      for (const [sid, e] of Object.entries(f.prices)) if (inForm(sid)) keep(e, old.prices?.[sid]);
      for (const [sid, a] of Object.entries(f.more || {})) {
        if (!inForm(sid)) continue;
        const pool = [...(old.more?.[sid] || [])];
        for (const e of a) {
          const i = pool.findIndex((x) => same(e, x));
          keep(e, i >= 0 ? pool.splice(i, 1)[0] : null);
        }
      }
      // a price taken away also counts as a change
      for (const sid of Object.keys(old.prices || {})) if (inForm(sid) && !f.prices[sid]) changed = true;
      for (const [sid, a] of Object.entries(old.more || {})) if (inForm(sid) && (f.more?.[sid] || []).length !== a.length) changed = true;
      for (const e of [...Object.values(f.prices), ...Object.values(f.more || {}).flat()]) for (const k of ["at", "ts"]) if (e[k] === undefined) delete e[k];
      for (const e of [...Object.values(f.prices), ...Object.values(f.more || {}).flat()]) if (e.src === undefined) e.src = "manual";
    }
    $("#save").disabled = true;
    try {
      const upd = changed || !old.updated ? today() : old.updated;
      const hist = logPrices(old, f);
      pSaved.add(id);
      await putProduct({
        id,
        ...f,
        updated: upd,
        ...(Object.keys(hist).length ? { hist } : {}),
        ...(old?.shared ? { shared: old.shared } : {}),
      });
      m.textContent = m.textContent.startsWith("This product was deleted")
        ? "Saved " + f.name + " again as a new product."
        : "Saved " + f.name + ".";
      const wasNew = !editId,
        toList = fromList;
      resetForm();
      if (wasNew && toList) {
        addToList(
          { id, unit: f.unit },
          +$("#pqty").value || 1,
          $("#punit").dataset.cmp === f.unit ? $("#punit").value : "",
        );
        $("#pick").value = "";
        $("#pqty").value = 1;
        updPickUnit();
        $("#pickHint").textContent = "Saved " + f.name + " and added it to your list.";
        $("#addBox").open = false;
        location.hash = "#plan";
        // show the new item at the bottom of the list
        setTimeout(() => $("#slist li:last-child")?.scrollIntoView({ behavior: "smooth", block: "center" }), 60);
      }
    } catch (e) {
      m.textContent = "Could not save: " + (e.message || e.code);
    } finally {
      $("#save").disabled = false;
    }
  };

  // ---------- price history ----------
  // p.hist[store] keeps every price you saved, oldest first: { price, size, unit, label?, src, ts } (ts = full time;
  // prices saved before history existed carry only their date). A price you didn't change adds nothing.
  const HIST_MAX = 40;
  const obsOf = (e, ts) => ({
    price: +e.price,
    size: +e.size,
    unit: e.unit,
    ...(e.label ? { label: e.label } : {}),
    src: e.src || "manual",
    ts,
  });
  // the history after a save: the old one, plus each new or changed price in the form (f), stamped now
  function logPrices(old, f) {
    const hist = old?.hist ? JSON.parse(JSON.stringify(old.hist)) : {};
    const now = new Date().toISOString();
    const byStore = {};
    for (const [sid, e] of Object.entries(f.prices)) (byStore[sid] = byStore[sid] || []).push(e);
    for (const [sid, a] of Object.entries(f.more || {})) (byStore[sid] = byStore[sid] || []).push(...a);
    for (const [sid, es] of Object.entries(byStore)) {
      const add = es.filter((e) => !old || e.fresh);
      for (const e of es) delete e.fresh;
      if (!add.length) continue;
      // first change since history began: keep the old prices too, dated when they were saved
      if (old && !hist[sid]?.length)
        hist[sid] = [old.prices?.[sid], ...(old.more?.[sid] || [])].filter((e) => e && +e.price > 0).map((e) => obsOf(e, e.ts || e.at || ""));
      for (const e of add) {
        if (e.src !== "estimate") e.ts = now;
        (hist[sid] = hist[sid] || []).push(obsOf(e, now));
      }
      if (hist[sid].length > HIST_MAX) hist[sid].splice(0, hist[sid].length - HIST_MAX);
    }
    return hist;
  }
  // the rate of a saved or shared price, in the product's compare unit (null if its unit doesn't convert)
  const rateOf = (p, e) => offerOf(p, e)?.r ?? null;
  // your current price at a store is the lowest of the last 90 days (with at least 2 prices to compare)
  function lowNote(p, sid, r) {
    const rs = (p.hist?.[sid] || []).filter((o) => ageDays(o.ts) <= 90).map((o) => rateOf(p, o)).filter((x) => x != null);
    return rs.length >= 2 && Math.max(...rs) > r + 0.004 && r <= Math.min(...rs) + 1e-9 ? "lowest in 90 days" : "";
  }
  const fmtWhen = (t) => {
    const d = new Date(/T/.test(t) ? t : t + "T12:00:00");
    if (!isFinite(d)) return "date unknown";
    const day = d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
    return /T/.test(t) ? day + ", " + d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : day;
  };
  // the history panel under a product row: your prices per store, newest first, then friends' prices
  function histHtml(p) {
    const stores = storeList.filter((s) => p.hist?.[s.id]?.length || p.shared?.[s.id]?.length || p.prices?.[s.id]);
    if (!stores.length) return '<p class="mut sm">No prices yet.</p>';
    return stores
      .map((s) => {
        const mine = [...(p.hist?.[s.id] || [])].reverse();
        if (!mine.length && p.prices?.[s.id]) mine.push(obsOf(p.prices[s.id], p.prices[s.id].ts || p.prices[s.id].at || ""));
        const rows = mine.slice(0, 10).map((o, i) => {
          const r = rateOf(p, o),
            prev = mine[i + 1] && rateOf(p, mine[i + 1]),
            d = r != null && prev != null ? r - prev : 0;
          return (
            "<li>" +
            esc(fmtWhen(o.ts)) +
            ": <strong>" +
            money(o.price) +
            "</strong> / " +
            esc(sizeWords(p, o)) +
            (o.label ? " · " + esc(o.label) : "") +
            (r != null ? ' <span class="mut">(' + rmoney(r) + "/" + ul(p.unit) + ")</span>" : "") +
            (o.src === "estimate" ? ' <span class="cat">estimate</span>' : "") +
            (Math.abs(d) >= 0.005 ? ' <span class="' + (d < 0 ? "dn" : "up") + '">' + (d < 0 ? "↓ " : "↑ ") + rmoney(Math.abs(d)) + "</span>" : "") +
            "</li>"
          );
        });
        const fr = Object.values(
          (p.shared?.[s.id] || []).reduce((a, e) => ((!a[e.by] || whenOf(e) > whenOf(a[e.by])) && (a[e.by] = e), a), {}),
        )
          .sort((a, b) => (whenOf(b) > whenOf(a) ? 1 : -1))
          .map((e) => {
            const r = rateOf(p, e),
              old = ageDays(whenOf(e)) > FRESH_DAYS;
            return (
              '<li class="fr' +
              (old ? " mut" : "") +
              '">' +
              esc(e.by) +
              (e.area ? " (" + esc(e.area) + ")" : "") +
              ", " +
              esc(fmtWhen(e.at || e.ts)) +
              ": <strong>" +
              money(e.price) +
              "</strong> / " +
              esc(sizeWords(p, e)) +
              (e.label ? " · " + esc(e.label) : "") +
              (r != null ? ' <span class="mut">(' + rmoney(r) + "/" + ul(p.unit) + ")</span>" : "") +
              (old ? " · too old to use" : "") +
              "</li>"
            );
          });
        return (
          '<div class="hst"><h4><span class="dot" style="--sc:' +
          s.c +
          '"></span>' +
          esc(s.n) +
          "</h4>" +
          (rows.length ? "<ul>" + rows.join("") + "</ul>" : '<p class="mut sm">No prices of yours.</p>') +
          (fr.length ? '<p class="sm mut">Friends</p><ul>' + fr.join("") + "</ul>" : "") +
          "</div>"
        );
      })
      .join("");
  }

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
      for (const s of ["walmart", "wegmans"].filter((id) => STORES.some((x) => x.id === id))) {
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
    // lite mode shows the same choice as a menu
    $("#catSel").innerHTML = ["All", ...CATS]
      .map((c) => '<option value="' + c + '"' + (c === catF ? " selected" : "") + ">" + (c === "All" ? "All categories" : c) + " (" + (c === "All" ? products.length : products.filter((p) => p.category === c).length) + ")</option>")
      .join("");
    $("#cats").innerHTML = ["All", ...CATS]
      .map(
        (c) =>
          '<button class="chip' +
          (c === catF ? " on" : "") +
          (c !== "All" && !products.some((p) => p.category === c) ? " none" : "") +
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
  $("#catSel").onchange = (e) => {
    catF = e.target.value;
    pShown = PSTEP;
    renderCats();
    renderTable();
  };
  $("#cats").onclick = (e) => {
    const b = e.target.closest("[data-c]");
    if (!b) return;
    catF = b.dataset.c;
    pShown = PSTEP;
    renderCats();
    renderTable();
  };
  $("#q").oninput = () => {
    pShown = PSTEP;
    renderTable();
  };
  // the price list shows 10 products at a time; a new search or category starts at 10 again.
  // One you just saved always shows, even when its place is further down.
  const PSTEP = 10;
  let pShown = PSTEP,
    pRows = [];
  const pSaved = new Set();
  const pVisible = () => pRows.filter((p, i) => i < pShown || pSaved.has(p.id));
  $("#pNext").onclick = () => {
    const before = new Set(pVisible().map((p) => p.id));
    for (let n = 0; n < PSTEP && pShown < pRows.length; pShown++) if (!before.has(pRows[pShown].id)) n++;
    renderTable();
    const first = pVisible().find((p) => !before.has(p.id));
    if (first) $('#ptable [data-row="' + CSS.escape(first.id) + '"] .rowtog')?.focus({ preventScroll: true });
  };
  function setArea(v) {
    settings.area = v;
    saveSettings();
    indexCommunity(); // a new ZIP changes which shared prices are local
    renderAll();
  }
  $("#area").onchange = (e) => setArea(e.target.value.trim());
  const histOpen = new Set(); // products whose price history is open on the Price list
  const rowOpen = new Set(); // phones: Price list rows opened to show every store
  $("#ptable").addEventListener("click", (e) => {
    const t = e.target.closest(".rowtog");
    if (!t) return;
    const tr = t.closest("tr"),
      id = tr.dataset.row,
      on = !rowOpen.has(id);
    on ? rowOpen.add(id) : rowOpen.delete(id);
    tr.classList.toggle("open", on);
    t.setAttribute("aria-expanded", String(on));
  });
  function renderTable() {
    const q = norm($("#q").value);
    const found = new Set(q ? matchProducts(q, Infinity) : []);
    pRows = products
      .filter((p) => (catF === "All" || p.category === catF) && (!q || namesOf(p).some((n) => norm(n).includes(q)) || found.has(p)))
      .sort((a, b) => CATS.indexOf(a.category) - CATS.indexOf(b.category) || a.name.localeCompare(b.name));
    const rows = pVisible(),
      left = pRows.length - rows.length;
    $("#pMore").classList.toggle("hide", !left);
    $("#pNext").textContent = "See next " + plural(Math.min(PSTEP, left), "product");
    $("#pCount").textContent = "Showing " + rows.length + " of " + pRows.length + ". Search or pick a category above to find one faster.";
    $("#emptyPrices").classList.toggle("hide", products.length > 0);
    renderMeatCheck();
    clearTimeout(delT);
    pendingDel = null;
    // a column for each of your first 5 stores; with more, one "Other stores" column shows the best of the rest
    const cols = STORES.length > 6 ? STORES.slice(0, 5) : STORES,
      rest = STORES.slice(cols.length);
    $("#ptable thead").innerHTML =
      "<tr><th>Product</th><th>Unit</th>" +
      cols.map((s) => '<th class="num"><span class="dot" style="--sc:' + s.c + '"></span>' + esc(s.n) + "</th>").join("") +
      (rest.length ? '<th class="num">Other stores</th>' : "") +
      "<th></th></tr>";
    $("#ptable tbody").innerHTML =
      rows
        .map((p) => {
          const rs = STORES.map((s) => rate(p, s.id));
          const min = Math.min(...rs.filter((r) => r != null));
          let other = null;
          rest.forEach((s) => {
            const r = rs[STORES.indexOf(s)];
            if (r != null && (!other || r < other.r)) other = { r, s };
          });
          // phones: a one-line summary (cheapest price and where) that opens to every store's price and the buttons
          const bi = rs.findIndex((r) => r != null && r === min),
            sum =
              bi >= 0
                ? '<span class="psum"><b>' + rmoney(min) + "</b> per " + esc(ul(p.unit)) + " at " + esc(STORES[bi].n) + "</span>"
                : '<span class="psum mut">No price yet</span>';
          return (
            '<tr data-row="' +
            esc(p.id) +
            '"' +
            (rowOpen.has(p.id) ? ' class="open"' : "") +
            '><td><button type="button" class="rowtog" aria-expanded="' +
            rowOpen.has(p.id) +
            '"><span class="rtn">' +
            esc(p.name) +
            "</span>" +
            sum +
            '</button><strong class="pname">' +
            esc(p.name) +
            '</strong><span class="cat">' +
            esc(p.category) +
            "</span>" +
            (p.aka?.length ? '<span class="src">also called ' + esc(p.aka.join(", ")) + "</span>" : "") +
            (COMMUNITY && p.fromCommunity && !Object.keys(p.prices || {}).length ? '<span class="src fr">from the community</span>' : "") +
            "</td><td>per " +
            ul(p.unit) +
            "</td>" +
            cols.map((s, i) => {
              const r = rs[i],
                bo = bestOffer(p, s.id),
                e = bo?.e,
                n = offers(p, s.id).length;
              if (r == null)
                return (
                  '<td class="num mut">' + "–" + "</td>"
                );
              return (
                '<td class="num"><span class="' +
                (r === min ? "best" : "") +
                '">' +
                rmoney(r) +
                '</span><span class="src">' +
                money(e.price) +
                " / " +
                esc(sizeWords(p, e)) +
                (e.src === "estimate" ? " · estimate" : e.src === "web" ? " · from website" : "") +
                (bo.lab ? " · " + esc(bo.lab) : "") +
                (n > 1 ? " · " + n + " prices" : "") +
                "</span>" +
                (e.by
                  ? '<span class="src fr" title="' + (e.by === ANON ? "Shared anonymously" : esc(e.by) + "'s price") + '">' + esc(ago(whenOf(e))) + "</span>"
                  : (() => {
                      const lo = lowNote(p, s.id, r),
                        fb = settings.useShared === false ? null : friendOffers(p, s.id)[0];
                      return (
                        (lo ? '<span class="src dn">' + lo + "</span>" : "") +
                        (fb && fb.r < r - 0.004
                          ? '<span class="src fr">Shared: ' + rmoney(fb.r) + " · " + esc(ago(whenOf(fb.e))) + "</span>"
                          : "")
                      );
                    })()) +
                "</td>"
              );
            }).join("") +
            (rest.length
              ? other
                ? '<td class="num"><span class="' + (other.r === min ? "best" : "") + '">' + rmoney(other.r) + '</span><span class="src">' + esc(other.s.n) + "</span></td>"
                : '<td class="num mut">–</td>'
              : "") +
            '<td class="num acts"><button class="x" data-add="' +
            esc(p.id) +
            '" title="Add to list">+ List</button> <button class="x" data-hist="' +
            esc(p.id) +
            '" aria-expanded="' +
            histOpen.has(p.id) +
            '">History</button> <button class="x" data-ed="' +
            esc(p.id) +
            '">Edit</button> <button class="x del" data-del="' +
            esc(p.id) +
            '" aria-label="Delete ' + esc(p.name) + '" title="Delete">' + TRASH + "</button></td></tr>" +
            (histOpen.has(p.id)
              ? '<tr class="histrow"><td colspan="' + (cols.length + (rest.length ? 4 : 3)) + '">' + histHtml(p) + "</td></tr>"
              : "")
          );
        })
        .join("") ||
      (products.length
        ? '<tr><td colspan="' + (cols.length + (rest.length ? 4 : 3)) + '" class="mut">No products match ' +
          (q ? '"' + esc($("#q").value.trim()) + '"' : "") +
          (q && catF !== "All" ? " in " : "") +
          (catF !== "All" ? esc(catF) : "") +
          ".</td></tr>"
        : "");
    renderCommunity();
  }
  // products that sound like meat but aren't under Meats (saved before the halal check), so the Zubaidah rule skips them
  function renderMeatCheck() {
    const sus = products.filter((p) => p.category !== "Meats" && !p.notMeat && looksMeat(p.name));
    $("#meatCheck").classList.toggle("hide", !sus.length);
    $("#meatCheck").innerHTML = sus.length
      ? "<p style=\"margin:0 0 6px\">" +
        (sus.length === 1
          ? "This product sounds like meat but isn't under Meats, so it can be bought at any store, not only"
          : "These products sound like meat but aren't under Meats, so they can be bought at any store, not only") +
        ' <span class="hN">' +
        esc(halalNames()) +
        "</span>.</p>" +
        sus
          .map(
            (p) =>
              '<div class="row" style="align-items:center;gap:8px;margin-top:4px"><strong>' +
              esc(p.name) +
              '</strong> <span class="cat">' +
              esc(p.category) +
              '</span><button type="button" class="ghost nf" data-mk-meat="' +
              esc(p.id) +
              '">Move to Meats</button><button type="button" class="ghost nf" data-mk-not="' +
              esc(p.id) +
              '">Not meat</button></div>',
          )
          .join("")
      : "";
  }
  $("#meatCheck").addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    const p = b && products.find((x) => x.id === (b.dataset.mkMeat || b.dataset.mkNot));
    if (!p) return;
    const q = { ...p };
    if (b.dataset.mkMeat) {
      q.category = "Meats";
      delete q.notMeat;
    } else q.notMeat = true;
    await putProduct(q).catch(err);
  });
  let pendingDel = null,
    delT;
  $("#ptable").addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.hist) {
      histOpen.has(b.dataset.hist) ? histOpen.delete(b.dataset.hist) : histOpen.add(b.dataset.hist);
      renderTable();
      return;
    }
    const p = products.find((x) => x.id === (b.dataset.add || b.dataset.ed || b.dataset.del));
    if (!p) return;
    if (b.dataset.add) {
      addToList(p, 1);
      b.textContent = "Added";
      setTimeout(() => (b.textContent = "+ List"), 1200);
    } else if (b.dataset.ed) {
      loadForm(p);
      $("#fmsg").textContent = "";
      openForm();
    } else if (b.dataset.del) {
      if (pendingDel !== p.id) {
        clearTimeout(delT);
        $("#ptable")
          .querySelectorAll("[data-del]")
          .forEach((x) => ((x.innerHTML = TRASH), x.classList.remove("ask")));
        pendingDel = p.id;
        b.textContent = "Delete?";
        b.classList.add("ask");
        delT = setTimeout(() => {
          pendingDel = null;
          b.innerHTML = TRASH;
          b.classList.remove("ask");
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

  // ---------- small helpers for the sections below ----------
  function uid(prefix) {
    return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }
  // today's local date as YYYY-MM-DD (not UTC)
  function today() {
    return localDay(new Date());
  }
  function localDay(d) {
    return (
      d.getFullYear() +
      "-" +
      String(d.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(d.getDate()).padStart(2, "0")
    );
  }
  const plural = (n, w) => n + " " + w + (n === 1 ? "" : "s");
  const storeName = (id) => storeById(id)?.n || "Other store";
  const storeColor = (id) => storeById(id)?.c || "var(--mut)";

  // ---------- saved lists ----------
  function renderSaved() {
    $("#savedEmpty").classList.toggle("hide", saved.lists.length > 0);
    $("#slFold").textContent = "Save or load a list" + (saved.lists.length ? " (" + saved.lists.length + ")" : "");
    $("#slHelp").classList.toggle("hide", !saved.lists.length);
    $("#savedLists").innerHTML = saved.lists
      .map((l) => {
        const n = l.items.filter((i) => products.some((p) => p.id === i.id)).length;
        return (
          "<li><span><strong>" +
          esc(l.name) +
          '</strong> <span class="mut sm">' +
          plural(n, "item") +
          "</span></span>" +
          '<button class="x" data-sl-load="' +
          esc(l.id) +
          '" title="Replace my list with this one">Load</button>' +
          '<button class="x" data-sl-add="' +
          esc(l.id) +
          '" title="Add these items to my list">+ Add</button>' +
          '<button class="x" data-sl-del="' +
          esc(l.id) +
          '" aria-label="Delete ' +
          esc(l.name) +
          '">✕</button></li>'
        );
      })
      .join("");
  }
  $("#slSave").onclick = () => {
    const name = $("#slName").value.trim().replace(/\s+/g, " "),
      m = $("#slMsg");
    if (!list.items.length) return void (m.textContent = "Add items to your list first.");
    if (!name) return void (m.textContent = "Give the list a name, e.g. Weekly staples.");
    const items = list.items.map((i) => ({ ...i })),
      ex = saved.lists.find((l) => norm(l.name) === norm(name));
    if (ex) Object.assign(ex, { items, at: today() });
    else saved.lists.push({ id: uid("l"), name, items, at: today() });
    saved.lists.sort((a, b) => a.name.localeCompare(b.name));
    saveState("saved");
    renderSaved();
    $("#slName").value = "";
    m.textContent = (ex ? "Updated" : "Saved") + ' "' + name + '" with ' + plural(items.length, "item") + ".";
  };
  $("#slName").addEventListener("keydown", (e) => {
    if (e.key === "Enter") $("#slSave").click();
  });
  $("#savedLists").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const l = saved.lists.find((x) => x.id === (b.dataset.slLoad || b.dataset.slAdd || b.dataset.slDel)),
      m = $("#slMsg");
    if (!l) return;
    if (b.dataset.slLoad) {
      // replace the current list; items whose product was deleted are skipped
      list.items = l.items.filter((i) => products.some((p) => p.id === i.id)).map((i) => ({ ...i }));
      renderList();
      saveList();
      m.textContent = 'Loaded "' + l.name + '".';
    } else if (b.dataset.slAdd) {
      let n = 0;
      for (const i of l.items) {
        const p = products.find((x) => x.id === i.id);
        if (p) (addToList(p, cleanQty(i.qty), i.u || defU(p.unit), i.k), n++);
      }
      m.textContent = "Added " + plural(n, "item") + ' from "' + l.name + '".';
    } else if (b.textContent !== "Delete?") {
      b.textContent = "Delete?";
      setTimeout(() => b.isConnected && (b.textContent = "✕"), 3000);
    } else {
      saved.lists = saved.lists.filter((x) => x !== l);
      saveState("saved");
      renderSaved();
      m.textContent = 'Deleted "' + l.name + '".';
    }
  });

  // ---------- (i) help buttons ----------
  // an (i) button toggles the help text whose id it names; open ones stay open when a section re-renders
  const openInfo = new Set();
  const infoBtn = (id, about) =>
    '<button type="button" class="info" data-info="' + id + '" aria-expanded="' + openInfo.has(id) +
    '" aria-controls="' + id + '" aria-label="About ' + esc(about) + '">i</button>';
  const infoText = (id, text) =>
    '<p class="sm infotext" id="' + id + '"' + (openInfo.has(id) ? "" : " hidden") + ">" + esc(text) + "</p>";
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-info]");
    if (!b) return;
    e.preventDefault();
    const id = b.dataset.info,
      t = document.getElementById(id),
      open = !openInfo.has(id);
    if (open) openInfo.add(id);
    else openInfo.delete(id);
    if (t) t.hidden = !open;
    b.setAttribute("aria-expanded", open);
  });

  // ---------- in-store mode ----------
  // the current plan as a checklist, one card per store, ticks saved so a reload in the store keeps them.
  // Day-of sale prices live in shop.paid (what you paid for a line) and shop.off (a store-wide % off today).
  // They change the in-store totals and what's logged to the budget, never the regular price list.
  const r2 = (n) => Math.round(n * 100) / 100;
  // what a planned line costs today: the price you typed, else the plan's cost less the store's % off
  const paidCost = (l) => (l.k in shop.paid ? shop.paid[l.k] : r2(l.cost * (1 - (shop.off[l.s] || 0) / 100)));
  let editing = null; // product id whose price editor is open, "off:<store>" for a store's % off, "reg:<id>" for a new regular price
  // the saved price a planned line uses at its store: the variety it names, else your cheapest there; with none of
  // your own (a friend's price), a new entry in the same size and unit
  function regEntry(l) {
    const p = l.p.base || l.p, // the saved product: regEntry gives back one of its own entries
      own = [p.prices?.[l.s], ...(Array.isArray(p.more?.[l.s]) ? p.more[l.s] : [])].filter(Boolean);
    const lab = l.p.kind;
    const pick = (lab ? own.filter((e) => nameKey(e.label) === nameKey(lab)) : own)
      .map((e) => ({ e, r: offerOf(p, e)?.r }))
      .filter((x) => x.r != null)
      .sort((a, b) => a.r - b.r)[0];
    if (pick) return pick.e;
    const f = offers(l.p, l.s)[0]?.e;
    return { price: "", size: f ? f.size : 1, unit: f ? f.unit : p.unit === "box12" ? "dozen" : p.unit === "box18" ? "box of 18" : CMP[p.unit]?.[0] || "each", ...(lab ? { label: lab } : {}) };
  }
  async function saveReg(k) {
    const l = (optimize().best?.lines || []).find((x) => x && x.k === k);
    if (!l) return void ((editing = null), renderShop());
    const price = +$("#reg-in").value,
      size = +$("#reg-sz").value;
    if (!($("#reg-in").value.trim() !== "" && price > 0 && price < 1e5)) return void (($("#reg-msg").textContent = "Enter the new price."), $("#reg-in").focus());
    if (!(size > 0 && size < 1e5)) return void (($("#reg-msg").textContent = "Enter the size."), $("#reg-sz").focus());
    const old = l.p.base || l.p,
      e = regEntry(l),
      f = JSON.parse(JSON.stringify(old)),
      nu = { ...e, price: r2(price), size, src: "manual", at: today(), fresh: true };
    delete nu.ts;
    delete nu.by;
    f.prices = f.prices || {};
    const more = Array.isArray(f.more?.[l.s]) ? f.more[l.s] : [];
    const i = more.findIndex((x) => x.price === e.price && x.size === e.size && x.unit === e.unit && (x.label || "") === (e.label || ""));
    if (old.prices?.[l.s] && old.prices[l.s] === e) f.prices[l.s] = nu;
    else if (i >= 0 && old.more[l.s].includes(e)) more[i] = nu;
    else if (!f.prices[l.s]) f.prices[l.s] = nu;
    else ((f.more = f.more || {})[l.s] = [...more, nu]);
    f.hist = logPrices(old, f);
    f.updated = today();
    delete f.fromCommunity;
    editing = null;
    await putProduct(f).catch(err);
    renderShop();
  }
  function renderShop() {
    const { rows, best } = optimize();
    const lines = best ? best.lines.filter(Boolean) : [];
    const by = {};
    lines.forEach((l) => (by[l.s] = by[l.s] || []).push(l));
    const unpriced = rows.filter((r) => !lines.some((l) => l.k === r.k));
    const done = rows.filter((r) => shop.checked[r.k]).length;
    $("#shopReset").classList.toggle("hide", !done);
    $("#finish").classList.toggle("hide", !lines.length);
    $("#shopHint").classList.toggle("hide", !lines.length);
    if (!rows.length) {
      $("#shopProg").textContent = "";
      $("#shopOut").innerHTML =
        '<div class="card"><p class="mut" style="margin:0">Your shopping list is empty. Add items on the Plan tab, then open this page in the store.</p></div>';
      return;
    }
    $("#shopProg").textContent =
      done +
      " of " +
      plural(rows.length, "item") +
      " in your cart" +
      (done === rows.length ? ". All done!" : ".");
    const sum = (ls, f) => r2(ls.reduce((a, l) => a + f(l), 0));
    const tick = (p, sub, l, k) => {
      const on = !!shop.checked[k];
      let price = "";
      if (l) {
        const now = paidCost(l),
          sale = now < l.cost - 0.004 || k in shop.paid;
        price =
          '<button type="button" class="tp' +
          (sale ? " sale" : "") +
          '" data-edit="' +
          esc(k) +
          '" aria-label="Price paid for ' +
          esc(p.name) +
          ": " +
          money(now) +
          '">' +
          (sale && Math.abs(now - l.cost) > 0.004 ? "<s>" + money(l.cost) + "</s> " : "") +
          money(now) +
          '<span class="tpc">paid today?</span></button>';
      }
      let h =
        '<div class="tick' +
        (on ? " done" : "") +
        '"><input type="checkbox" id="tk-' +
        esc(k) +
        '" data-tick="' +
        esc(k) +
        '"' +
        (on ? " checked" : "") +
        '><label class="tn" for="tk-' +
        esc(k) +
        '">' +
        esc(p.name) +
        "</label>" +
        price +
        '<label class="tq" for="tk-' +
        esc(k) +
        '">' +
        sub +
        "</label>" +
        (l
          ? '<button type="button" class="upd fullonly" data-reg="' + esc(k) + '" aria-expanded="' + (editing === "reg:" + k) + '" aria-label="New price for ' + esc(p.name) + " at " + esc(sName(l.s)) + '">✎ New price</button>'
          : "") +
        "</div>";
      if (l && editing === "reg:" + k) {
        const e = regEntry(l);
        h +=
          '<div class="ped reg"><p class="pedh">New price</p><label for="reg-in">New shelf price at ' +
          esc(sName(l.s)) +
          '</label><div class="row regrow"><span class="pre">$</span><input id="reg-in" type="number" min="0" step="0.01" inputmode="decimal" value="' +
          (e.price ? (+e.price).toFixed(2) : "") +
          '"><span class="pre">for</span><input id="reg-sz" type="number" min="0" step="any" inputmode="decimal" aria-label="Size" value="' +
          esc(e.size) +
          '"><span class="pre">' +
          esc(e.unit) +
          (e.label ? " " + esc(e.label) : "") +
          '</span></div><div class="row"><button type="button" class="pri nf" data-rsave="' +
          esc(k) +
          '">Save</button><button type="button" class="ghost nf" data-pcancel>Cancel</button></div><p class="msg" id="reg-msg" role="status"></p><p class="mut sm">Updates your price list, so every future plan uses this price.</p></div>';
      }
      if (l && editing === k)
        h +=
          '<div class="ped today"><p class="pedh">Paid at the counter today</p><label for="ped-in">Total you paid for ' +
          sub +
          (l.p.unit === "box12" || l.p.unit === "box18" ? "" : " (not the per-" + UL[l.p.unit] + " price)") +
          ' $</label><div class="row"><input id="ped-in" type="number" min="0" step="0.01" inputmode="decimal" value="' +
          paidCost(l).toFixed(2) +
          '"><button type="button" class="pri nf" data-psave="' +
          esc(k) +
          '">Save</button>' +
          (k in shop.paid
            ? '<button type="button" class="ghost nf" data-pclear="' + esc(k) + '">Regular price</button>'
            : "") +
          '<button type="button" class="ghost nf" data-pcancel>Cancel</button></div><p class="mut sm">Regular price ' +
          money(l.cost) +
          ". Only this trip and your budget use it; your price list stays the same.</p></div>";
      return h;
    };
    let h = STORES.filter((s) => by[s.id])
      .map((s) => {
        const ls = by[s.id],
          planned = sum(ls, (l) => l.cost),
          now = sum(ls, paidCost),
          cart = sum(
            ls.filter((l) => shop.checked[l.k]),
            paidCost,
          ),
          off = shop.off[s.id] || 0,
          // savings so far: only what's in the cart (ticked) counts
          saved = r2(
            ls.filter((l) => shop.checked[l.k]).reduce((a, l) => a + l.cost - paidCost(l), 0),
          );
        const offEd =
          editing === "off:" + s.id
            ? '<div class="ped"><label for="off-in">% off everything at ' +
              esc(s.n) +
              ' today</label><div class="row"><input id="off-in" type="number" min="0" max="100" step="1" inputmode="decimal" value="' +
              (off || "") +
              '"><button type="button" class="pri nf" data-osave="' +
              s.id +
              '">Save</button>' +
              (off ? '<button type="button" class="ghost nf" data-oclear="' + s.id + '">No discount</button>' : "") +
              '<button type="button" class="ghost nf" data-pcancel>Cancel</button></div><p class="msg" id="off-msg" role="status"></p><p class="mut sm">Items with a price you typed keep that price.</p></div>'
            : "";
        return (
          '<div class="shop" style="--sc:' +
          s.c +
          '"><h2><span>' +
          esc(s.n) +
          '</span><span class="num">' +
          money(now) +
          '</span></h2><div class="ssum"><span>In cart ' +
          money(cart) +
          (saved > 0.004
            ? ' · <strong class="svd">saved ' + money(saved) + "</strong> " + infoBtn("i-saved-" + s.id, "saved")
            : "") +
          '</span><span class="nowrap"><button type="button" class="chip' +
          (off ? " on" : "") +
          '" data-off="' +
          s.id +
          '">' +
          (off ? off + "% off today" : "% off today?") +
          "</button>" +
          infoBtn("i-off-" + s.id, "% off today") +
          "</span></div>" +
          infoText("i-saved-" + s.id, "Saved vs. regular prices on the items you've ticked: your typed prices and % off today.") +
          infoText("i-off-" + s.id, "Store-wide sale, e.g. 10% off. Prices you typed stay as they are.") +
          offEd +
          ls.map((l) => tick(l.p, shopAmount(l), l, l.k)).join("") +
          "</div>"
        );
      })
      .join("");
    if (unpriced.length)
      h +=
        '<div class="shop" style="--sc:var(--mut)"><h2><span>No price yet</span></h2>' +
        unpriced
          .map((r) => tick(r.p, fmtQty(cleanQty(r.it.qty)) + " " + esc(qlabel(r.p.unit, r.it.u, r.it.qty, r.p)), null, r.k))
          .join("") +
        "</div>";
    $("#shopOut").innerHTML = h;
    const ed = $("#ped-in") || $("#off-in") || $("#reg-in");
    if (ed) (ed.focus(), ed.select());
    // what was paid at each store, prefilled with the ticked items there at today's prices (kept if typed).
    // A store with nothing ticked starts empty, so a store you skipped isn't logged; its total is the placeholder.
    const keep = Object.fromEntries(
      [...$("#paidRow").querySelectorAll("input[data-typed]")].map((i) => [i.dataset.paid, i.value]),
    );
    $("#paidRow").innerHTML = STORES.filter((s) => by[s.id])
      .map((s) => {
        const t = sum(by[s.id], paidCost),
          got = by[s.id].filter((l) => shop.checked[l.k]);
        return (
          '<div><label for="paid-' +
          s.id +
          '">Paid at ' +
          esc(s.n) +
          ' $</label><input id="paid-' +
          s.id +
          '" data-paid="' +
          s.id +
          '" type="number" min="0" step="0.01" inputmode="decimal" placeholder="' +
          t.toFixed(2) +
          '"' +
          (s.id in keep ? " data-typed" : "") +
          ' value="' +
          esc(keep[s.id] ?? (got.length ? sum(got, paidCost).toFixed(2) : "")) +
          '"></div>'
        );
      })
      .join("");
  }
  $("#shopOut").addEventListener("change", (e) => {
    const id = e.target.dataset.tick;
    if (!id) return;
    if (e.target.checked) shop.checked[id] = true;
    else delete shop.checked[id];
    saveState("shop");
    renderShop();
  });
  const savePaid = (id) => {
    const v = $("#ped-in").value.trim();
    if (v === "" || !(+v >= 0)) return void $("#ped-in").focus();
    shop.paid[id] = r2(+v);
    shop.checked[id] = true; // you've just picked it up
    editing = null;
    saveState("shop");
    renderShop();
  };
  const saveOff = (sid) => {
    const v = $("#off-in").value.trim() === "" ? 0 : +$("#off-in").value;
    if (!(v >= 0 && v <= 100)) {
      $("#off-msg").textContent = "Enter a % from 0 to 100.";
      return void $("#off-in").focus();
    }
    if (v > 0) shop.off[sid] = r2(v);
    else delete shop.off[sid];
    editing = null;
    saveState("shop");
    renderShop();
  };
  $("#shopOut").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const d = b.dataset;
    if (d.reg) editing = editing === "reg:" + d.reg ? null : "reg:" + d.reg;
    else if (d.rsave) return saveReg(d.rsave);
    else if (d.edit) editing = editing === d.edit ? null : d.edit;
    else if (d.off) editing = editing === "off:" + d.off ? null : "off:" + d.off;
    else if (d.psave) return savePaid(d.psave);
    else if (d.osave) return saveOff(d.osave);
    else if (d.pclear) (delete shop.paid[d.pclear], (editing = null), saveState("shop"));
    else if (d.oclear) (delete shop.off[d.oclear], (editing = null), saveState("shop"));
    else if ("pcancel" in d) editing = null;
    else return;
    renderShop();
  });
  $("#shopOut").addEventListener("keydown", (e) => {
    if (e.key === "Escape" && editing) return void ((editing = null), renderShop());
    if (e.key !== "Enter") return;
    if (e.target.id === "reg-in" || e.target.id === "reg-sz") saveReg(editing.slice(4));
    else if (e.target.id === "ped-in") savePaid(editing);
    else if (e.target.id === "off-in") saveOff(editing.slice(4));
  });
  $("#paidRow").addEventListener("input", (e) => (e.target.dataset.typed = ""));
  $("#shopReset").onclick = () => {
    shop.checked = {};
    saveState("shop");
    renderShop();
  };
  $("#finLog").onclick = () => {
    const { best } = optimize(),
      m = $("#finMsg");
    const lines = best ? best.lines.filter(Boolean) : [];
    const date = today(),
      added = [];
    for (const inp of $("#paidRow").querySelectorAll("input")) {
      const amount = Math.round((+inp.value || 0) * 100) / 100;
      if (!(amount > 0)) continue;
      // split over the items ticked at that store; if none are ticked, over everything planned there
      const all = lines.filter((l) => l.s === inp.dataset.paid),
        got = all.filter((l) => shop.checked[l.k]),
        ls = got.length ? got : all,
        planned = ls.reduce((a, l) => a + paidCost(l), 0) || 1;
      // split what was paid across categories in proportion to the plan
      const cats = {};
      ls.forEach(
        (l) =>
          (cats[l.p.category] =
            Math.round(((cats[l.p.category] || 0) + (paidCost(l) / planned) * amount) * 100) / 100),
      );
      // the items bought, each scaled so they add up to what was paid (the last one takes the rounding)
      let left = amount;
      const items = ls.map((l, i) => {
        const a = i === ls.length - 1 ? r2(left) : r2((paidCost(l) / planned) * amount);
        left -= a;
        return { n: l.p.name, c: l.p.category, a };
      });
      added.push({
        id: uid("t"),
        date,
        store: inp.dataset.paid,
        amount,
        note: "From in-store checklist",
        cats,
        items,
      });
    }
    if (!added.length) return void (m.textContent = "Enter what you paid at a store first.");
    budget.trips.push(...added);
    saveState("budget");
    const saved = r2(
      lines
        .filter((l) => shop.checked[l.k] && added.some((t) => t.store === l.s))
        .reduce((a, l) => a + l.cost - paidCost(l), 0),
    );
    const bought = new Set(Object.keys(shop.checked));
    shop = { checked: {}, paid: {}, off: {} };
    saveState("shop");
    if ($("#finClear").checked) {
      list.items = list.items.filter((i) => !bought.has(lk(i)));
      renderList();
      saveList();
    }
    $("#paidRow").innerHTML = "";
    renderShop();
    renderBudget();
    const total = added.reduce((a, t) => a + t.amount, 0);
    m.textContent =
      "Logged " +
      money(total) +
      " to your " +
      monthName(date.slice(0, 7)) +
      " budget." +
      (saved > 0.004 ? " Sale prices saved you " + money(saved) + "." : "");
  };

  // ---------- budget ----------
  let bMonth = null; // month shown, YYYY-MM; null = this month
  function monthName(m) {
    const [y, mm] = m.split("-").map(Number);
    return new Date(y, mm - 1, 1).toLocaleString("en-US", { month: "long", year: "numeric" });
  }
  function shiftMonth(m, d) {
    const [y, mm] = m.split("-").map(Number),
      x = new Date(y, mm - 1 + d, 1);
    return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0");
  }
  const spentIn = (m) =>
    Math.round(budget.trips.filter((t) => t.date.startsWith(m)).reduce((a, t) => a + t.amount, 0) * 100) /
    100;
  // one colour per category, the same every month. The order is also the order around the donut: neighbours stay
  // easy to tell apart, colour-blind eyes included. What isn't a food category is grey. Values are in css/app.css.
  const CAT_ORDER = ["Dairy", "Fruits", "Condiments", "Cereals", "Snacks", "Vegetables", "Spices", "Meats", "Miscellaneous", "Tax", "Other", "Not split"];
  const catColor = (c) => "var(--c" + (CAT_ORDER.indexOf(c) + 1 || 11) + ")";
  // spending by category as a ring; tapping or pointing at a part (or its row beside the ring) names it in the middle
  function donut(ct) {
    const rows = ct.filter((x) => x[1] > 0).sort((a, b) => CAT_ORDER.indexOf(a[0]) - CAT_ORDER.indexOf(b[0])),
      sum = rows.reduce((a, x) => a + x[1], 0);
    if (rows.length < 2) return "";
    const R = 78,
      C = 2 * Math.PI * R,
      GAP = 2;
    let at = 0;
    const arcs = rows.map(([k, v, c]) => {
      const len = (v / sum) * C,
        pct = Math.round((v / sum) * 100);
      const s =
        '<circle r="' + R + '" cx="100" cy="100" data-c="' + esc(k) + '" data-v="' + money(v) + '" data-p="' + (pct || "under 1") + '%" style="stroke:' + c +
        '" stroke-dasharray="' + Math.max(1, len - GAP).toFixed(2) + " " + C.toFixed(2) + '" stroke-dashoffset="' + (-at).toFixed(2) + '"></circle>';
      at += len;
      return s;
    });
    return (
      '<div class="donut" id="bDonut"><svg viewBox="0 0 200 200" role="img" aria-label="Spending by category: ' +
      esc(rows.map(([k, v]) => k + " " + Math.round((v / sum) * 100) + "%").join(", ")) +
      '"><g transform="rotate(-90 100 100)">' + arcs.join("") + '</g></svg><div class="dmid" data-t="' + money(sum) + '"><b>' + money(sum) + '</b><span class="sm mut">spent</span></div></div>'
    );
  }
  function donutPick(name) {
    const d = $("#bDonut");
    if (!d) return;
    const arcs = [...d.querySelectorAll("circle")],
      on = arcs.find((a) => a.dataset.c === name),
      mid = d.querySelector(".dmid");
    d.classList.toggle("pick", !!on);
    for (const a of arcs) a.classList.toggle("on", a === on);
    for (const r of document.querySelectorAll("#bCats .br")) r.classList.toggle("on", !!on && r.firstElementChild.textContent === name);
    mid.innerHTML = on
      ? "<b>" + on.dataset.p + "</b><span>" + esc(name) + '</span><span class="sm mut">' + on.dataset.v + "</span>"
      : "<b>" + mid.dataset.t + '</b><span class="sm mut">spent</span>';
  }
  const donutAt = (e) => e.target.closest?.("#bDonut circle")?.dataset.c || e.target.closest?.("#bCats .br")?.firstElementChild.textContent;
  $("#bBy").addEventListener("click", (e) => donutPick(donutAt(e)));
  $("#bBy").addEventListener("pointerover", (e) => e.pointerType === "mouse" && donutPick(donutAt(e)));
  $("#bBy").addEventListener("pointerleave", (e) => e.pointerType === "mouse" && donutPick());
  const barRows = (rows, max) =>
    rows
      .map(
        ([label, v, c]) =>
          '<div class="br" style="--sc:' +
          c +
          '"><span>' +
          esc(label) +
          '</span><span class="bar" style="width:' +
          (max > 0 ? Math.max(2, (v / max) * 100) : 0) +
          '%"></span><span>' +
          money(v) +
          "</span></div>",
      )
      .join("");
  function renderBudget() {
    const now = today().slice(0, 7),
      m = bMonth || now,
      lim = budget.monthly;
    const trips = budget.trips
      .filter((t) => t.date.startsWith(m))
      .sort((a, b) => b.date.localeCompare(a.date));
    const spent = spentIn(m);
    $("#bMonth").textContent = monthName(m);
    $("#bNext").disabled = m >= now;
    if (document.activeElement !== $("#bLimit")) $("#bLimit").value = lim || "";
    let h =
      '<div class="total"><span class="big">' +
      money(spent) +
      "</span><span>" +
      (lim ? "of " + money(lim) + " budget" : "spent") +
      "</span></div>";
    if (lim) {
      const left = Math.round((lim - spent) * 100) / 100;
      h +=
        '<div class="meter' +
        (left < 0 ? " over" : "") +
        '"><i style="width:' +
        Math.min(100, (spent / lim) * 100) +
        '%"></i></div>';
      if (left < 0) h += '<p class="warn">Over budget by ' + money(-left) + ".</p>";
      else {
        h += "<p><strong>" + money(left) + "</strong> left";
        if (m === now) {
          const d = new Date(),
            daysLeft = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() - d.getDate() + 1;
          h += ", about " + money(left / daysLeft) + " a day for the " + plural(daysLeft, "day") + " left";
        }
        h += ".</p>";
      }
    } else h += '<p class="mut sm">Set a monthly budget below to track how much is left.</p>';
    $("#bSum").innerHTML = h;
    h = "";
    if (trips.length) {
      const byStore = {},
        byCat = {};
      for (const t of trips) {
        byStore[t.store] = (byStore[t.store] || 0) + t.amount;
        if (t.cats) for (const [c, v] of Object.entries(t.cats)) byCat[c] = (byCat[c] || 0) + v;
        else byCat["Not split"] = (byCat["Not split"] || 0) + t.amount;
      }
      const st = Object.entries(byStore)
        .map(([k, v]) => [storeName(k), v, storeColor(k)])
        .sort((a, b) => b[1] - a[1]);
      const ct = Object.entries(byCat)
        .map(([k, v]) => [k, v, catColor(k)])
        .sort((a, b) => b[1] - a[1]);
      h += '<div class="bsec"><h3>By store</h3><div class="bars">' + barRows(st, st[0][1]) + "</div></div>";
      h +=
        '<div class="bsec"><h3>By category</h3><div class="catsum">' + donut(ct) + '<div class="bars" id="bCats">' + barRows(ct, ct[0][1]) + "</div></div>";
      if (ct.length === 1 && ct[0][0] === "Not split")
        h += '<p class="mut sm">To see categories here, log your trip under Done shopping on the In store tab, or tap ✎ on a trip and add what you bought.</p>';
      h += "</div>";
    }
    $("#bBy").innerHTML = h;
    const hist = [];
    for (let i = 5; i >= 0; i--) {
      const mm = shiftMonth(now, -i);
      hist.push([
        monthName(mm).replace(/ \d+$/, ""),
        spentIn(mm),
        lim && spentIn(mm) > lim ? "var(--acc)" : "var(--ok)",
      ]);
    }
    // months before your first trip say nothing, so the list starts at the first month with one (or this month)
    while (hist.length > 1 && !hist[0][1]) hist.shift();
    $("#bHist").closest(".bsec").classList.toggle("hide", hist.length < 2);
    $("#bHist").innerHTML = barRows(hist, Math.max(lim, ...hist.map((x) => x[1])));
    $("#bNoTrips").classList.toggle("hide", trips.length > 0);
    $("#bTrips tbody").innerHTML = trips
      .map(
        (t) =>
          '<tr><td class="nowrap">' +
          esc(t.date.slice(5).replace("-", "/")) +
          "</td><td>" +
          esc(storeName(t.store)) +
          (t.note ? '<span class="src">' + esc(t.note) + "</span>" : "") +
          '</td><td class="num">' +
          money(t.amount) +
          '</td><td class="num nowrap"><button class="x" data-tedit="' +
          esc(t.id) +
          '" aria-label="Edit trip" aria-expanded="' +
          (tripEdit === t.id) +
          '">✎</button> <button class="x" data-trip="' +
          esc(t.id) +
          '" aria-label="Delete trip">✕</button></td></tr>' +
          (tripEdit === t.id ? tripEditor(t) : ""),
      )
      .join("");
  }
  function buildTripStores() {
    const v = $("#tStore").value;
    $("#tStore").innerHTML =
      STORES.map((s) => '<option value="' + s.id + '">' + esc(s.n) + "</option>").join("") +
      '<option value="other">Other store</option>';
    if (v && [...$("#tStore").options].some((o) => o.value === v)) $("#tStore").value = v;
  }
  buildTripStores();
  $("#tDate").value = today();
  $("#bPrev").onclick = () => ((bMonth = shiftMonth(bMonth || today().slice(0, 7), -1)), renderBudget());
  $("#bNext").onclick = () => ((bMonth = shiftMonth(bMonth || today().slice(0, 7), 1)), renderBudget());
  $("#bLimit").onchange = (e) => {
    budget.monthly = Math.max(0, Math.round((+e.target.value || 0) * 100) / 100);
    saveState("budget");
    renderBudget();
  };
  $("#tAdd").onclick = () => {
    const amount = Math.round((+$("#tAmt").value || 0) * 100) / 100,
      date = $("#tDate").value,
      m = $("#tMsg");
    if (!(amount > 0)) return void (m.textContent = "Enter the amount you paid.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return void (m.textContent = "Pick the date of the trip.");
    budget.trips.push({
      id: uid("t"),
      date,
      store: $("#tStore").value,
      amount,
      note: $("#tNote").value.trim(),
    });
    saveState("budget");
    bMonth = date.slice(0, 7);
    $("#tAmt").value = "";
    $("#tNote").value = "";
    renderBudget();
    m.textContent = "Added " + money(amount) + " at " + storeName($("#tStore").value) + ".";
  };
  // ---- edit a logged trip: date, store, note and its entries (items bought, tax, extras) ----
  let tripEdit = null; // id of the trip whose editor is open
  const ECATS = [...CATS, "Tax", "Other"];
  const entriesOf = (t) =>
    t.items && t.items.length
      ? t.items
      : t.cats && Object.keys(t.cats).length
        ? Object.entries(t.cats).map(([c, a]) => ({ n: c, c, a }))
        : [{ n: t.note || "Trip", c: "Not split", a: t.amount }];
  const entryRow = (x) => {
    const cats = ECATS.includes(x.c) ? ECATS : [...ECATS, x.c];
    return (
      '<div class="erow"><input class="en" aria-label="Item" value="' +
      esc(x.n) +
      '"><select class="ec" aria-label="Category">' +
      cats.map((c) => "<option" + (c === x.c ? " selected" : "") + ">" + esc(c) + "</option>").join("") +
      '</select><input class="ea" type="number" step="0.01" inputmode="decimal" aria-label="Amount $" value="' +
      (x.a === "" ? "" : (+x.a).toFixed(2)) +
      '"><button type="button" class="x" data-erm aria-label="Remove this entry">✕</button></div>'
    );
  };
  function tripEditor(t) {
    return (
      '<tr class="tedit"><td colspan="4"><div class="ped"><div class="row"><div><label for="te-date">Date</label><input id="te-date" type="date" value="' +
      esc(t.date) +
      '"></div><div><label for="te-store">Store</label><select id="te-store">' +
      // a trip at a store that's off or archived keeps its store
      (STORES.some((s) => s.id === t.store) || t.store === "other" || !storeById(t.store)
        ? ""
        : '<option value="' + esc(t.store) + '">' + esc(storeName(t.store)) + "</option>") +
      $("#tStore").innerHTML.replace('value="' + t.store + '"', 'value="' + t.store + '" selected') +
      '</select></div><div style="flex:2 1 160px"><label for="te-note">Note</label><input id="te-note" value="' +
      esc(t.note) +
      '"></div></div><h4>Entries</h4><div id="te-rows">' +
      entriesOf(t).map(entryRow).join("") +
      '</div><button type="button" class="linkb" data-eadd>+ Add tax or an extra item</button><p class="tetot">Total <strong id="te-total"></strong></p><div class="row"><button type="button" class="pri nf" data-esave="' +
      esc(t.id) +
      '">Save trip</button><button type="button" class="ghost nf" data-ecancel>Cancel</button></div><p class="msg" id="te-msg" role="status"></p></div></td></tr>'
    );
  }
  const readEntries = () =>
    [...document.querySelectorAll("#te-rows .erow")].map((r) => ({
      n: r.querySelector(".en").value.trim(),
      c: r.querySelector(".ec").value,
      a: r.querySelector(".ea").value.trim(),
    }));
  const updTripTotal = () => {
    if (!$("#te-total")) return;
    $("#te-total").textContent = money(Math.round(readEntries().reduce((s, x) => s + (+x.a || 0), 0) * 100) / 100);
  };
  // the editor opens under its trip: when it doesn't fit on the screen there (the last trip, on a phone behind the
  // tab bar), the page moves up until the trip is at the top
  function showTripEditor() {
    const ed = $("#bTrips .tedit");
    if (!ed) return;
    const covered = parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0,
      row = ed.previousElementSibling;
    if (row.getBoundingClientRect().top >= 0 && ed.getBoundingClientRect().bottom <= innerHeight - covered) return;
    // not scrollIntoView: on phones it leaves room for the Plan tab's bar, which isn't here
    scrollBy({ top: row.getBoundingClientRect().top - 10, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  function saveTrip(id) {
    const t = budget.trips.find((x) => x.id === id),
      m = $("#te-msg");
    if (!t) return;
    const es = readEntries().filter((x) => x.a !== "" && +x.a !== 0);
    if (es.some((x) => !isFinite(+x.a))) return void (m.textContent = "Check the amounts.");
    const items = es.map((x) => ({ n: x.n || x.c, c: x.c, a: Math.round(+x.a * 100) / 100 })),
      amount = Math.round(items.reduce((s, x) => s + x.a, 0) * 100) / 100,
      date = $("#te-date").value;
    if (!(amount > 0)) return void (m.textContent = "A trip needs a total above $0. To remove it, use ✕.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return void (m.textContent = "Pick the date of the trip.");
    const cats = {};
    for (const x of items) cats[x.c] = Math.round(((cats[x.c] || 0) + x.a) * 100) / 100;
    Object.assign(t, { date, store: $("#te-store").value, note: $("#te-note").value.trim(), amount, items });
    if (Object.keys(cats).length === 1 && cats["Not split"] != null) (delete t.cats, delete t.items);
    else t.cats = cats;
    tripEdit = null;
    bMonth = date.slice(0, 7);
    saveState("budget");
    renderBudget();
  }
  $("#bTrips").addEventListener("input", updTripTotal);
  $("#bTrips").addEventListener("click", (e) => {
    const d = e.target.closest("button")?.dataset || {};
    if (d.tedit) {
      tripEdit = tripEdit === d.tedit ? null : d.tedit;
      renderBudget();
      updTripTotal();
      return showTripEditor();
    }
    if ("eadd" in d) {
      $("#te-rows").insertAdjacentHTML("beforeend", entryRow({ n: "Tax", c: "Tax", a: "" }));
      $("#te-rows .erow:last-child .ea").focus();
      return;
    }
    if ("erm" in d) return void (e.target.closest(".erow").remove(), updTripTotal());
    if (d.esave) return saveTrip(d.esave);
    if ("ecancel" in d) return void ((tripEdit = null), renderBudget());
    const b = e.target.closest("[data-trip]");
    if (!b) return;
    if (b.textContent !== "Delete?") {
      b.textContent = "Delete?";
      setTimeout(() => b.isConnected && (b.textContent = "✕"), 3000);
      return;
    }
    budget.trips = budget.trips.filter((t) => t.id !== b.dataset.trip);
    saveState("budget");
    renderBudget();
  });


  // ---------- stores panel ----------
  // the store list on the Price list tab: add, rename, recolour, reorder, Compare on/off, Halal meat, website,
  // archive (a store with prices or budget trips) or delete (an empty one). Every change is saved at once.
  const pricesAt = (id) => products.filter((p) => p.prices?.[id] || p.more?.[id]?.length).length;
  const tripsAt = (id) => budget.trips.filter((t) => t.store === id).length;
  function stMsg(t) {
    $("#stMsg").textContent = t;
  }
  let stMore = null; // the store whose extra options (website, order, archive) are open
  function renderStores() {
    const live = storeList.filter((s) => !s.archived),
      arch = storeList.filter((s) => s.archived);
    $("#stCount").textContent = "· " + STORES.length + " compared" + (live.length > STORES.length ? ", " + (live.length - STORES.length) + " off" : "");
    // don't redraw under the cursor while a name or link is being typed
    const a = document.activeElement;
    if (a && $("#stList").contains(a) && (a.matches(".stn,.stq"))) return;
    $("#stList").innerHTML = live
      .map((s, i) => {
        const n = pricesAt(s.id),
          nm = esc(s.n);
        return (
          '<li data-st="' + s.id + '" style="--sc:' + s.c + '"' + (s.on === false ? ' class="off"' : "") + '><div class="strow">' +
          '<input type="color" value="' + s.c + '" data-sc aria-label="Colour for ' + nm + '">' +
          '<input class="stn" value="' + nm + '" maxlength="40" data-sn aria-label="Name of ' + nm + '">' +
          '<span class="stb">' +
          (storeSite(s)
            ? '<a class="x stweb" href="' + esc(storeSite(s)) + '" target="_blank" rel="noopener" aria-label="Visit the ' + nm + ' website">Visit ↗</a>'
            : '<button type="button" class="x stweb add" data-sweb aria-label="Add the ' + nm + ' website">+ Link</button>') +
          '<button type="button" class="x" data-smore aria-expanded="' + (stMore === s.id) + '" aria-label="More for ' + nm + '">⋯</button></span></div>' +
          '<div class="stopt"><label class="chk"><input type="checkbox" data-son' + (s.on !== false ? " checked" : "") + "> Compare</label>" +
          '<label class="chk"><input type="checkbox" data-sh' + (s.tags?.includes(HALAL) ? " checked" : "") + "> Zabiha Halal Meat</label></div>" +
          '<div class="stmore' + (stMore === s.id ? "" : " hide") + '"><div class="strow"><span class="sm mut">' + n + " price" + (n === 1 ? "" : "s") + " saved</span>" +
          '<span class="stb"><button type="button" class="x" data-sup aria-label="Move ' + nm + ' up"' + (i ? "" : " disabled") + ">↑</button>" +
          '<button type="button" class="x" data-sdn aria-label="Move ' + nm + ' down"' + (i < live.length - 1 ? "" : " disabled") + ">↓</button>" +
          (n || tripsAt(s.id)
            ? '<button type="button" class="x" data-sarch>Archive</button>'
            : '<button type="button" class="x" data-sdel>Delete</button>') +
          "</span></div>" +
          '<label class="stl1">Website<input class="stq" data-sw inputmode="url" autocapitalize="off" spellcheck="false" value="' + esc(storeSite(s)) + '" placeholder="e.g. www.aldi.us" aria-label="Website of ' + nm + '"></label>' +
          "</div></li>"
        );
      })
      .join("");
    $("#stArch").classList.toggle("hide", !arch.length);
    $("#stArchList").innerHTML = arch
      .map(
        (s) =>
          '<li data-st="' + s.id + '" style="--sc:' + s.c + '"><div class="strow"><span class="dot"></span><strong>' + esc(s.n) +
          '</strong><span class="sm mut">archived ' + esc(s.archived) + " · " + pricesAt(s.id) + ' prices kept</span><button type="button" class="x" data-srest>Restore</button></div></li>',
      )
      .join("");
  }
  // header chips: the stores compared, halal ones marked, and a link to edit them
  function renderChips() {
    const w = 100 / Math.max(STORES.length, 1);
    $("header.band").style.setProperty("--stripe", "linear-gradient(90deg," + STORES.map((s, i) => s.c + " " + i * w + "% " + (i + 1) * w + "%").join(",") + ")");
    const max = 6,
      shown = STORES.slice(0, max);
    $("#chips").innerHTML =
      shown.map((s) => '<li style="--sc:' + s.c + '">' + esc(s.n) + (halalAt(s.id) ? ' <span class="mut">· halal meat</span>' : "") + "</li>").join("") +
      (STORES.length > max ? '<li class="mut">+' + (STORES.length - max) + " more</li>" : "") +
      (halalStores().length ? '<li class="mut">Fish from any store</li>' : "") +
      '<li class="mut"><a href="#stores">Edit stores</a></li>';
  }
  function renderHalalText() {
    for (const e of document.querySelectorAll(".hN")) e.textContent = halalNames();
  }
  // a store id made from its name: "Al-Aqsa" -> "al-aqsa", unique among every store (archived ones too)
  function newStoreId(name) {
    const base = String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "store";
    let id = base,
      k = 2;
    while (storeById(id)) id = base + "-" + k++;
    return id;
  }
  // a name problem, or "" when the name can be used
  function nameProblem(name, id) {
    if (!name) return "Give the store a name.";
    if (name.length > 40) return "Keep the name to 40 characters.";
    const dup = storeList.find((s) => s.id !== id && storeKey(s.n) === storeKey(name));
    return dup ? "You already have a store called " + dup.n + (dup.archived ? " (archived: restore it instead)" : "") + "." : "";
  }
  $("#stAdd").onclick = () => {
    const n = $("#stNew").value.trim().replace(/\s+/g, " ");
    const bad = nameProblem(n);
    if (bad) return stMsg(bad);
    const s = { id: newStoreId(n), n, c: nextColor(storeList) };
    storeList.push(s);
    $("#stNew").value = "";
    stMsg("Added " + n + ". Add its prices on any product (Edit), and it's compared from now on.");
    saveStores();
  };
  $("#stNew").addEventListener("keydown", (e) => {
    if (e.key === "Enter") $("#stAdd").click();
  });
  // the open card's title sticks to the top while you scroll it; closing it from there goes back to the card,
  // not to wherever the page ends up once the card is short again
  for (const d of document.querySelectorAll(".addcard"))
    d.querySelector("summary").addEventListener("click", () => {
      if (d.open && d.getBoundingClientRect().top < 0) d.addEventListener("toggle", () => d.scrollIntoView({ block: "start" }), { once: true });
    });
  function storeOf(el) {
    return storeById(el.closest("[data-st]")?.dataset.st);
  }
  $("#stList").addEventListener("change", (e) => {
    const t = e.target,
      s = storeOf(t);
    if (!s) return;
    if (t.matches("[data-sn]")) {
      const n = t.value.trim().replace(/\s+/g, " ");
      const bad = nameProblem(n, s.id);
      if (bad) {
        t.value = s.n;
        return stMsg(bad);
      }
      if (n === s.n) return;
      stMsg("Renamed " + s.n + " to " + n + ".");
      s.n = n;
    } else if (t.matches("[data-sc]")) {
      if (!okColor(t.value)) return;
      s.c = t.value;
    } else if (t.matches("[data-son]")) {
      if (!t.checked && STORES.length <= 1) {
        t.checked = true;
        return stMsg("Keep at least one store to compare.");
      }
      if (t.checked) delete s.on;
      else s.on = false;
      stMsg(t.checked ? s.n + " is compared again." : s.n + " is off: its prices are kept but it isn't compared.");
      if (!t.checked && halalAt(s.id) && halalStores().length === 1) stMsg(s.n + " is off. Meat now has no halal store to come from.");
    } else if (t.matches("[data-sh]")) {
      const tags = (s.tags || []).filter((x) => x !== HALAL);
      if (t.checked) tags.push(HALAL);
      if (tags.length) s.tags = tags;
      else delete s.tags;
      stMsg(t.checked ? "Meat can now come from " + s.n + "." : s.n + " is no longer a halal meat store.");
    } else if (t.matches("[data-sw]")) {
      const v = t.value.trim(),
        u = webUrl(v);
      if (v && !u) {
        t.value = storeSite(s);
        return stMsg("Use a web address, such as www.aldi.us.");
      }
      // the built-in search link belongs to the old website: it goes when the website is removed or replaced
      if (s.search && (!u || new URL(u).host !== new URL(s.search).host)) delete s.search;
      if (u) s.web = u;
      else delete s.web;
      stMsg(u ? "Saved the website for " + s.n + ". It now shows under Look it up when you add a product." : "Removed the website for " + s.n + ".");
    } else return;
    saveStores();
  });
  $("#stList").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.matches(".stn,.stq")) e.target.blur();
  });
  $("#stList").addEventListener("click", (e) => {
    const b = e.target.closest("button"),
      s = b && storeOf(b);
    if (!s) return;
    if (b.matches("[data-sweb]")) {
      stMore = s.id;
      renderStores();
      $('#stList [data-st="' + s.id + '"] [data-sw]')?.focus();
      return;
    }
    if (b.matches("[data-smore]")) {
      stMore = stMore === s.id ? null : s.id;
      renderStores();
      $('#stList [data-st="' + s.id + '"] [data-smore]')?.focus();
      return;
    }
    const live = storeList.filter((x) => !x.archived);
    if (b.matches("[data-sup],[data-sdn]")) {
      const i = live.indexOf(s),
        j = i + (b.matches("[data-sup]") ? -1 : 1);
      if (j < 0 || j >= live.length) return;
      // swap with the neighbour among the live stores; archived ones keep their places at the end
      [live[i], live[j]] = [live[j], live[i]];
      storeList = [...live, ...storeList.filter((x) => x.archived)];
      saveStores();
      $('#stList [data-st="' + s.id + '"] ' + (b.matches("[data-sup]") ? "[data-sup]" : "[data-sdn]"))?.focus();
      return;
    }
    if (b.matches("[data-sarch],[data-sdel]")) {
      if (s.on !== false && STORES.length <= 1) return stMsg("Keep at least one store to compare.");
      const lastHalal = halalAt(s.id) && halalStores().length === 1 && s.on !== false;
      if (b.matches("[data-sdel]")) {
        storeList = storeList.filter((x) => x !== s);
        stMsg("Deleted " + s.n + "." + (lastHalal ? " Meat now has no halal store to come from." : ""));
      } else {
        s.archived = today();
        stMsg("Archived " + s.n + ". Its " + pricesAt(s.id) + " prices are kept; restore it below." + (lastHalal ? " Meat now has no halal store to come from." : ""));
      }
      saveStores();
    }
  });
  $("#stArchList").addEventListener("click", (e) => {
    const b = e.target.closest("[data-srest]"),
      s = b && storeOf(b);
    if (!s) return;
    delete s.archived;
    // back at the end of the live stores
    storeList = [...storeList.filter((x) => !x.archived && x !== s), s, ...storeList.filter((x) => x.archived)];
    stMsg("Restored " + s.n + ".");
    saveStores();
  });
  // after the store list changes (here, or from another device): rebuild what's drawn per store, keeping
  // whatever is typed in the product form for stores that are still there
  function storesChanged() {
    const keep = {};
    for (const b of document.querySelectorAll("#sforms .sbox")) {
      const id = b.id.slice(3);
      keep[id] = {
        pr: $("#pr-" + id)?.value,
        sz: $("#sz-" + id)?.value,
        su: $("#su-" + id)?.value,
        vl: $("#vl-" + id)?.value,
        src: $("#pr-" + id)?.dataset.src,
        more: [...b.querySelectorAll(".mwrap")].map((r) => ({
          price: r.querySelector(".mpr").value,
          size: r.querySelector(".msz").value,
          unit: r.querySelector(".msu").value,
          label: r.querySelector(".mlb").value,
        })),
      };
    }
    buildStoreForms();
    for (const s of STORES) {
      const k = keep[s.id];
      if (!k) continue;
      $("#pr-" + s.id).value = k.pr;
      $("#sz-" + s.id).value = k.sz;
      if (k.su) $("#su-" + s.id).value = k.su;
      $("#vl-" + s.id).value = k.vl;
      if (k.src) $("#pr-" + s.id).dataset.src = k.src;
      k.more.forEach((e) => addMoreRow(s.id, e));
    }
    updRates();
    updLook();
    buildTripStores();
    renderAll();
  }

  function renderAll() {
    renderChips();
    renderHalalText();
    renderStores();
    renderList();
    renderPlan();
    renderCats();
    renderTable();
    renderSettings();
    if (document.activeElement !== $("#area")) $("#area").value = settings.area || "";
    renderSaved();
    renderShop();
    renderBudget();
    renderShare();
  }

  // ---------- share prices with friends ----------
  // A share is a small JSON "pack" of your own prices (not estimates), sent as a link (#import=..., gzip + base64 in
  // the part of the address that never reaches a server) or a file. Importing one shows each product with its match
  // in your list; nothing is merged until you press Import. A friend's prices go in p.shared, never in your prices.
  // "Contribute prices": posts your share to the price inbox (tools/price-inbox/worker.js), which files it as a GitHub
  // issue for review before it goes into data/community-prices.json. Empty url = no Send button.
  const INBOX = { url: "https://grocial-inbox.mdaud1995.workers.dev/submit", to: "MD", ...(window.GROCIAL_INBOX || {}) };
  // Save together works without a name: the pack goes out as ANON with a random id, so the shared list can tell two
  // people without a name apart and a newer send replaces that person's older one. Packs with a name carry no id.
  const ANON = "Anonymous";
  function anonId() {
    if (!settings.anonId) {
      settings.anonId = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
      saveSettings();
    }
    return settings.anonId;
  }
  const whoOf = (pk) => (pk.id ? "#" + pk.id : nameKey(pk.by));
  const isMine = (pk) => (pk.id ? pk.id === settings.anonId : !!nameKey(settings.shareName || "") && nameKey(pk.by) === nameKey(settings.shareName));
  function packPrices() {
    const items = products
      .map((p) => {
        const pr = {};
        for (const s of storeList) {
          const es = [p.prices?.[s.id], ...(Array.isArray(p.more?.[s.id]) ? p.more[s.id] : [])]
            .filter((e) => e && +e.price > 0 && +e.size > 0 && e.src !== "estimate")
            .map((e) => ({
              price: +e.price,
              size: +e.size,
              unit: e.unit,
              ...(e.label ? { label: e.label } : {}),
              ...(/^\d{4}-\d{2}-\d{2}/.test(e.at || "") ? { at: e.at.slice(0, 10) } : {}),
            }));
          if (es.length) pr[s.id] = es;
        }
        return Object.keys(pr).length ? { n: p.name, ...(p.aka?.length ? { aka: p.aka } : {}), c: p.category, u: p.unit, p: pr } : null;
      })
      .filter(Boolean);
    return {
      grocial: 1,
      by: (settings.shareName || "").trim() || ANON,
      ...(settings.area ? { area: settings.area } : {}),
      at: today(),
      stores: storeList.filter((s) => !s.archived).map((s) => ({ id: s.id, n: s.n })),
      items,
    };
  }
  const b64u = (bytes) => {
    let bin = "";
    for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  const unb64u = (t) => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
  async function encodePack(o) {
    const bytes = new TextEncoder().encode(JSON.stringify(o));
    if (window.CompressionStream) return "z." + b64u(await pipe(bytes, new CompressionStream("gzip")));
    return "j." + b64u(bytes);
  }
  async function decodePack(code) {
    const [tag, body] = String(code).split(".");
    let bytes = unb64u(body || "");
    if (tag === "z") bytes = await pipe(bytes, new DecompressionStream("gzip"));
    else if (tag !== "j") throw new Error("not a Grocial link");
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  // keep only well-formed parts of a friend's pack
  function cleanPack(d) {
    if (!d || d.grocial !== 1 || !Array.isArray(d.items)) return null;
    const day = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(x || "") && x <= today() ? x : "");
    const at = day(d.at) || today();
    const by = String(d.by || "").trim().replace(/\s+/g, " ").slice(0, 30) || "A friend";
    const id = by === ANON && /^[0-9a-f]{16}$/.test(d.id || "") ? d.id : "";
    const area = String(d.area || "").trim().replace(/\s+/g, " ").slice(0, 40);
    const stores = {};
    for (const x of Array.isArray(d.stores) ? d.stores : [])
      if (x && typeof x.id === "string" && typeof x.n === "string" && x.n.trim()) stores[x.id] = x.n.trim().slice(0, 40);
    const items = d.items
      .slice(0, 3000)
      .map((it) => {
        const n = String(it?.n || "").trim().replace(/\s+/g, " ").slice(0, 80);
        if (!n || !CMP[it.u]) return null;
        const p = {};
        for (const [sid, es] of Object.entries(it.p && typeof it.p === "object" ? it.p : {})) {
          if (!stores[sid] || !Array.isArray(es)) continue;
          const okE = es
            .filter((e) => e && +e.price > 0 && +e.price < 1e4 && +e.size > 0 && +e.size < 1e4 && factor(it.u, e.unit) != null)
            .slice(0, 10)
            .map((e) => ({
              price: Math.round(+e.price * 100) / 100,
              size: +e.size,
              unit: e.unit,
              ...(typeof e.label === "string" && e.label.trim() ? { label: e.label.trim().slice(0, 40) } : {}),
              at: day(e.at) || at,
            }));
          if (okE.length) p[sid] = okE;
        }
        if (!Object.keys(p).length) return null;
        const aka = (Array.isArray(it.aka) ? it.aka : []).filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim().slice(0, 80)).slice(0, 10);
        return { n, aka, c: CATS.includes(it.c) ? it.c : null, u: it.u, p };
      })
      .filter(Boolean);
    return { by, ...(id ? { id } : {}), area, at, stores, items };
  }
  let review = null; // a friend's pack waiting for you to check the matches: { pack, rows, missing, none }
  function startReview(d) {
    const pack = cleanPack(d);
    if (!pack || !pack.items.length) {
      review = null;
      $("#shMsg").textContent = "That share has no prices the app can read.";
      return renderReview();
    }
    // their stores, matched to yours by name
    const local = (sid) => storeList.find((s) => !s.archived && storeKey(s.n) === storeKey(pack.stores[sid]))?.id || null;
    const missing = new Set();
    const rows = [];
    for (const it of pack.items) {
      const lp = {};
      for (const [sid, es] of Object.entries(it.p)) {
        const l = local(sid);
        if (l) lp[l] = es;
        else missing.add(pack.stores[sid]);
      }
      if (!Object.keys(lp).length) continue;
      const names = [it.n, ...it.aka];
      const exact = products.find((p) => names.some((n) => namesOf(p).some((x) => nameKey(x) === nameKey(n))));
      const fits = (p) => dim(p.unit) === dim(it.u);
      const cands = exact && fits(exact) ? [exact] : [];
      if (!exact) for (const p of matchProducts(it.n)) if (fits(p) && cands.length < 3) cands.push(p);
      let sel, note = "";
      if (exact && !fits(exact)) (sel = "skip"), (note = "Your " + exact.name + " is priced per " + ul(exact.unit) + ", theirs per " + ul(it.u) + ".");
      else if (exact) sel = "p:" + exact.id;
      else if (cands.length) (sel = "p:" + cands[0].id), (note = "Same product? Check this match.");
      else sel = "new";
      rows.push({ it, lp, cands, sel, note, exact: !!exact && fits(exact) });
    }
    review = { pack, rows, missing: [...missing], none: pack.items.length - rows.length };
    $("#shMsg").textContent = "";
    $("#shareBox").open = true;
    renderReview();
    renderShare();
  }
  // a friend's rate that's far from yours at the same store is most often a size or unit typed wrong
  function outlierNote(r) {
    const p = r.sel.startsWith("p:") && products.find((x) => x.id === r.sel.slice(2));
    if (!p) return "";
    for (const [sid, es] of Object.entries(r.lp)) {
      const mine = ownOffers(p, sid).map((o) => o.r);
      if (!mine.length) continue;
      const theirs = es.map((e) => rateOf({ ...p, unit: p.unit }, e)).filter((x) => x != null);
      const m = Math.min(...mine);
      for (const t of theirs)
        if (Math.abs(t - m) / m > 0.4)
          return sName(sid) + ": " + rmoney(t) + " vs your " + rmoney(m) + " per " + ul(p.unit) + ". Check the size and unit.";
    }
    return "";
  }
  function renderReview() {
    const box = $("#shReview");
    box.classList.toggle("hide", !review);
    if (!review) return void (box.innerHTML = "");
    const { pack, rows, missing, none } = review;
    const priceTxt = (r) =>
      Object.entries(r.lp)
        .map(([sid, es]) => esc(sName(sid)) + " " + es.map((e) => money(e.price) + "/" + esc(e.size) + " " + esc(e.unit)).join(", "))
        .join("; ");
    box.innerHTML =
      '<h3 style="margin:8px 0 4px">' +
      esc(pack.by) +
      (pack.area ? " (" + esc(pack.area) + ")" : "") +
      " shared " +
      plural(rows.length, "product") +
      ", " +
      esc(fmtWhen(pack.at)) +
      '</h3><p class="sm mut">Check where each one goes, then press Import. Your own prices are never changed.' +
      (missing.length ? " Skipped prices at stores you don't have: " + esc(missing.join(", ")) + "." : "") +
      (none ? " " + plural(none, "product") + " had no prices at your stores." : "") +
      '</p><div class="scroll"><table class="stack shrev"><thead><tr><th>Their product</th><th>Their prices</th><th>Goes to</th></tr></thead><tbody>' +
      rows
        .map((r, i) => {
          const warn = r.note || outlierNote(r);
          return (
            "<tr" +
            (warn ? ' class="chk-row"' : "") +
            "><td><strong>" +
            esc(r.it.n) +
            "</strong>" +
            (warn ? '<span class="src warnt">' + esc(warn) + "</span>" : "") +
            '</td><td class="sm">' +
            priceTxt(r) +
            '</td><td><select data-rv="' +
            i +
            '" aria-label="Where ' +
            esc(r.it.n) +
            ' goes">' +
            r.cands.map((p) => '<option value="p:' + esc(p.id) + '"' + (r.sel === "p:" + p.id ? " selected" : "") + ">Same as " + esc(p.name) + "</option>").join("") +
            (r.exact ? "" : '<option value="new"' + (r.sel === "new" ? " selected" : "") + ">Add as a new product</option>") +
            '<option value="skip"' +
            (r.sel === "skip" ? " selected" : "") +
            ">Skip</option></select></td></tr>"
          );
        })
        .join("") +
      '</tbody></table></div><div class="row"><button class="pri nf" id="rvGo">Import ' +
      plural(rows.filter((r) => r.sel !== "skip").length, "product") +
      '</button><button class="ghost nf" id="rvNo">Cancel</button></div>';
  }
  async function doImport() {
    const { pack, rows } = review;
    let got = 0,
      made = 0;
    review = null;
    renderReview();
    for (const r of rows) {
      if (r.sel === "skip") continue;
      let q;
      if (r.sel === "new") {
        const taken = (n) => products.some((p) => namesOf(p).some((x) => nameKey(x) === nameKey(n)));
        if (taken(r.it.n)) continue;
        const g = guess(r.it.n);
        q = {
          id: "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          name: capFirst(r.it.n),
          category: commCat(r.it),
          unit: r.it.u,
          prices: {},
          updated: today(),
          ...(r.it.aka.filter((n) => !taken(n)).length ? { aka: r.it.aka.filter((n) => !taken(n)) } : {}),
        };
        made++;
      } else {
        const p = products.find((x) => x.id === r.sel.slice(2));
        if (!p) continue;
        q = { ...p, shared: { ...(p.shared || {}) } };
        // their name for it becomes another name for yours, unless another product already has it
        const n = r.it.n;
        if (!namesOf(p).some((x) => nameKey(x) === nameKey(n)) && !products.some((o) => o.id !== p.id && namesOf(o).some((x) => nameKey(x) === nameKey(n))))
          q.aka = [...(p.aka || []), n];
      }
      q.shared = q.shared || {};
      for (const [sid, es] of Object.entries(r.lp))
        q.shared[sid] = [
          ...(q.shared[sid] || []).filter((e) => e.by !== pack.by),
          ...es.map((e) => ({ ...e, by: pack.by, ...(pack.area ? { area: pack.area } : {}) })),
        ].slice(-20);
      try {
        await putProduct(q);
        got++;
      } catch (e) {
        err(e);
      }
    }
    $("#shMsg").textContent =
      "Imported " + pack.by + "'s prices for " + plural(got, "product") + (made ? " (" + made + " new)" : "") + "." +
      (settings.useShared === false ? " Tick “Use friends' prices” to use them in plans." : "");
    renderAll();
  }
  // everyone whose prices you've imported: { by: { n: products, at: newest date } }
  function friendsList() {
    const m = {};
    for (const p of products)
      for (const es of Object.values(p.shared || {}))
        for (const e of Array.isArray(es) ? es : []) {
          if (!e?.by) continue;
          const f = (m[e.by] = m[e.by] || { ps: new Set(), at: "", area: "" });
          f.ps.add(p.id);
          if (whenOf(e) > f.at) f.at = whenOf(e);
          if (e.area) f.area = e.area;
        }
    return m;
  }
  function renderShare() {
    if (document.activeElement !== $("#shName")) $("#shName").value = settings.shareName || "";
    $("#shUse").checked = settings.useShared !== false;
    const fl = friendsList(),
      names = Object.keys(fl).sort();
    const people = new Set(community.filter((p) => !isMine(p)).map(whoOf));
    $("#shCount").textContent = names.length ? "(" + plural(names.length, "friend") + ")" : "";
    $("#shComm").classList.toggle("hide", !people.size);
    $("#shComm").textContent = people.size
      ? "Shared prices from " + plural(people.size, "person") .replace("persons", "people") + " are used where you have no price of your own" +
        (settings.useShared === false ? " (turned off below)." : ".")
      : "";
    $("#shFriends").innerHTML = names
      .map(
        (n) =>
          "<li><span><strong>" +
          esc(n) +
          "</strong>" +
          (fl[n].area ? " (" + esc(fl[n].area) + ")" : "") +
          ' <span class="mut sm">' +
          plural(fl[n].ps.size, "product") +
          ", shared " +
          esc(fmtWhen(fl[n].at)) +
          '</span></span><button class="x" data-unshare="' +
          esc(n) +
          '">Remove</button></li>',
      )
      .join("");
  }
  $("#shName").onchange = (e) => {
    settings.shareName = e.target.value.trim().replace(/\s+/g, " ").slice(0, 30);
    saveSettings();
    indexCommunity();
    renderAll();
  };
  $("#shUse").onchange = (e) => {
    settings.useShared = e.target.checked;
    saveSettings();
    renderAll();
    syncCommunity();
  };
  const needName = () => {
    if ((settings.shareName || "").trim()) return false;
    $("#shMsg").textContent = "Add your name first, so friends know whose prices these are. Only Save together works without one.";
    $("#shName").focus();
    return true;
  };
  $("#shLink").onclick = async () => {
    if (needName()) return;
    const pack = packPrices();
    if (!pack.items.length) return void ($("#shMsg").textContent = "You have no prices to share yet.");
    const url = location.href.split("#")[0] + "#import=" + (await encodePack(pack));
    try {
      await navigator.clipboard.writeText(url);
      $("#shMsg").textContent = "Link copied with " + plural(pack.items.length, "product") + ". Paste it in a message to your friends.";
    } catch (e) {
      $("#shMsg").innerHTML = 'Copy this link: <input readonly class="shurl" value="' + esc(url) + '" />';
      $("#shMsg").querySelector("input").select();
    }
  };
  if (COMMUNITY && INBOX.url) {
    $("#shSend").textContent = "🤝 Save together";
    $("#shSend").title = "Add your prices to the shared list everyone's app uses";
    $("#shSend").classList.remove("hide");
    $("#shLink").classList.replace("pri", "ghost");
  }
  $("#shSend").onclick = async () => {
    const pack = packPrices(),
      anon = !(settings.shareName || "").trim();
    if (!pack.items.length) return void ($("#shMsg").textContent = "You have no prices to share yet.");
    if (anon) pack.id = anonId();
    const b = $("#shSend");
    b.disabled = true;
    $("#shMsg").textContent = "Sending…";
    try {
      const r = await fetch(INBOX.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(pack) });
      const d = await r.json().catch(() => ({}));
      const sent = plural(pack.items.length, "product") + " sent to the shared price list" + (anon ? " as " + ANON : "") + ".";
      $("#shMsg").textContent = r.ok
        ? "Thank you! Let's build Grocial together and help others in the community save. " + sent
        : d.error || "Couldn't send right now. Try again later.";
      if (r.ok) {
        // how many times you've contributed from this device, for the thank-you
        settings.contribs = (+settings.contribs || 0) + 1;
        saveSettings();
      }
      if (r.ok && $("#thanks").showModal) {
        const n = settings.contribs,
          nth = n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
        $("#thanksName").textContent = anon ? "" : ", " + pack.by;
        $("#thanksMsg").textContent = "Your prices for " + plural(pack.items.length, "product") + " are now helping your neighbours shop for less.";
        $("#thanksCount").textContent = n > 1 ? "That's your " + nth + " contribution. 🌟" : "Your first contribution. Welcome aboard! 🌟";
        $("#thanks").showModal();
      }
    } catch (e) {
      $("#shMsg").textContent = "Couldn't reach the shared price list. Check your connection, or try again later.";
    } finally {
      b.disabled = false;
    }
  };
  $("#thanks").addEventListener("click", (e) => e.target === $("#thanks") && $("#thanks").close());
  $("#shFile").onclick = () => {
    if (needName()) return;
    const pack = packPrices();
    if (!pack.items.length) return void ($("#shMsg").textContent = "You have no prices to share yet.");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(pack, null, 1)], { type: "application/json" }));
    a.download = "grocial-prices-" + pack.by.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + pack.at + ".json";
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    $("#shMsg").textContent = "Saved a file with " + plural(pack.items.length, "product") + ". Send it to your friends.";
  };
  $("#shPick").onclick = () => $("#shImport").click();
  $("#shImport").onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      startReview(JSON.parse(await file.text()));
    } catch (x) {
      $("#shMsg").textContent = "That file isn't a Grocial price share.";
    }
  };
  $("#shReview").addEventListener("change", (e) => {
    const i = e.target.dataset.rv;
    if (i == null || !review) return;
    review.rows[+i].sel = e.target.value;
    review.rows[+i].note = "";
    renderReview();
  });
  $("#shReview").addEventListener("click", (e) => {
    if (e.target.id === "rvGo") doImport();
    if (e.target.id === "rvNo") (review = null), renderReview(), renderShare(), ($("#shMsg").textContent = "Import cancelled.");
  });
  $("#shFriends").addEventListener("click", async (e) => {
    const by = e.target.dataset?.unshare;
    if (!by) return;
    for (const p of products.filter((x) => Object.values(x.shared || {}).some((es) => es.some((y) => y.by === by)))) {
      const shared = {};
      for (const [sid, es] of Object.entries(p.shared)) {
        const k = es.filter((y) => y.by !== by);
        if (k.length) shared[sid] = k;
      }
      const q = { ...p, shared };
      if (!Object.keys(shared).length) delete q.shared;
      await putProduct(q).catch(err);
    }
    $("#shMsg").textContent = "Removed " + by + "'s prices.";
    renderAll();
  });
  // ---------- community prices ----------
  // data/community-prices.json holds everyone's checked prices: { grocial: 1, packs: [pack, ...] }, one pack per
  // person, kept up to date by tools/merge-prices.js. They're used silently, read-only and never saved into your
  // data: a product gets them when one of its names matches the shared product's name exactly, at stores with
  // the same name as yours, only where you have no price of your own.
  const COMMUNITY_URL = "https://raw.githubusercontent.com/elDaud/Grocial/main/data/community-prices.json";
  let community = [],
    commIdx = new Map(); // nameKey -> [{ store: storeKey, e: entry with by }]
  async function loadCommunity() {
    if (!COMMUNITY) return;
    try {
      // straight from the repo, so a merge shows up within minutes without waiting for the site to rebuild
      let r = await fetch(COMMUNITY_URL, { cache: "no-cache" }).catch(() => null);
      if (!r?.ok) r = await fetch("data/community-prices.json", { cache: "no-cache" });
      if (!r.ok) return;
      const d = await r.json();
      community = (Array.isArray(d?.packs) ? d.packs : []).map(cleanPack).filter(Boolean);
      indexCommunity();
      renderAll();
      syncCommunity();
    } catch (e) {}
  }
  // canon key -> the community keys it matches (exact or one letter off)
  let commLook = new Map();
  function commKeys(c) {
    if (!commLook.has(c)) commLook.set(c, commIdx.has(c) ? [c] : [...commIdx.keys()].filter((k) => closeKeys(c, k)));
    return commLook.get(c);
  }
  // prices are local: with your ZIP set, shared prices from another region (a different first 3 ZIP digits, such as
  // 142 for Buffalo) are left out, so a list from New York and one from California never mix
  const zip3 = (a) => (String(a || "").match(/\b(\d{3})\d{2}\b/) || [])[1] || "";
  const otherRegion = (area) => {
    const mine = zip3(settings.area),
      theirs = zip3(area);
    return !!(mine && theirs && mine !== theirs);
  };
  function indexCommunity() {
    commIdx = new Map();
    commLook = new Map();
    for (const pk of community) {
      if (isMine(pk)) continue; // your own prices come back as yours already
      if (otherRegion(pk.area)) continue;
      for (const it of pk.items)
        for (const n of new Set([it.n, ...it.aka].map(canonKey)))
          for (const [sid, es] of Object.entries(it.p)) {
            const a = commIdx.get(n) || [];
            for (const e of es) a.push({ store: storeKey(pk.stores[sid]), u: it.u, e: { ...e, by: pk.by, who: whoOf(pk), ...(pk.area ? { area: pk.area } : {}) } });
            commIdx.set(n, a);
          }
    }
  }
  // a shared product's category: the app's own rules first (a friend's older app may have saved spices under Dairy)
  const commCat = (it) => guess(it.n)?.c || it.c || "Vegetables";
  // community products none of your products is called: { key, it (first seen), prices: [{ store name, sid?, e, u }] }
  // near: your products whose name differs only by extra words, to ask about once
  function communityOnly() {
    const mine = products.flatMap((p) => namesOf(p).map((n) => ({ p, c: canonKey(n) })));
    const exact = new Set(mine.map((m) => m.c));
    const out = new Map();
    for (const pk of community) {
      if (isMine(pk)) continue;
      for (const it of pk.items) {
        const k = nameKey(it.n);
        const cs = [it.n, ...it.aka].map(canonKey);
        if (cs.some((c) => exact.has(c) || mine.some((m) => closeKeys(c, m.c)))) continue;
        const row = out.get(k) || { key: k, it, prices: [], near: [...new Set(mine.filter((m) => dim(m.p.unit) === dim(it.u) && cs.some((c) => nearKeys(c, m.c))).map((m) => m.p))] };
        for (const [sid, es] of Object.entries(it.p)) {
          const local = storeList.find((s) => !s.archived && storeKey(s.n) === storeKey(pk.stores[sid]));
          // meat is shown only at your halal stores
          if (commCat(it) === "Meats" && !isFish(it.n) && !(local && halalAt(local.id))) continue;
          for (const e of es) if (ageDays(e.at) <= FRESH_DAYS) row.prices.push({ store: local ? local.n : pk.stores[sid], sid: local?.id, c: local?.c, e: { ...e, by: pk.by }, u: it.u });
        }
        if (row.prices.length) out.set(k, row);
      }
    }
    return [...out.values()];
  }
  // every shared product you don't have yet is added to your price list once (no prices of your own: it uses the
  // shared ones). One you delete isn't added back; it stays under "From the community" to add again.
  let syncing = false;
  async function syncCommunity() {
    if (syncing || !community.length || settings.useShared === false || (db && seedDb.products == null)) return;
    const done = new Set(settings.commAdded || []);
    const rows = communityOnly().filter((r) => !done.has(r.key) && !askFor(r));
    if (!rows.length) return;
    syncing = true;
    try {
      const add = rows.map((r) => ({
        id: "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
        name: capFirst(r.it.n),
        category: commCat(r.it),
        unit: r.it.u,
        prices: {},
        updated: today(),
        fromCommunity: true,
      }));
      settings.commAdded = [...done, ...rows.map((r) => r.key)].slice(-3000);
      saveSettings();
      if (db) for (const p of add) await db.collection("products").doc(p.id).set(p);
      else {
        products.push(...add);
        lsSave();
        renderAll();
      }
    } catch (e) {
      err(e);
    } finally {
      syncing = false;
    }
  }
  // "Is Sam's rice the same as your Basmati rice?" Same: the shared name goes under the product's Also called.
  // Different (for every close product): the shared product is added on its own. Asked once per pair.
  const askFor = (r) => r.near.find((p) => !(settings.commNot || []).includes(r.key + "|" + p.id)) || null;
  function renderAsk(rows) {
    const qs = rows.filter((r) => !(settings.commAdded || []).includes(r.key) && askFor(r));
    const box = $("#commAsk");
    box.classList.toggle("hide", !qs.length || settings.useShared === false);
    if (!qs.length) return (box.innerHTML = "");
    const r = qs[0], p = askFor(r), by = r.prices[0]?.e.by || "A friend";
    box.innerHTML =
      "<p><strong>Same product?</strong> " + esc(by) + " shared <strong>" + esc(r.it.n) + "</strong>. Is it the same as your <strong>" + esc(p.name) + "</strong>?" +
      (qs.length > 1 ? ' <span class="mut">(' + qs.length + " to check)</span>" : "") + "</p>" +
      '<div class="row"><button data-same="' + esc(r.key) + '" data-pid="' + esc(p.id) + '">Same</button>' +
      '<button class="ghost" data-diff="' + esc(r.key) + '" data-pid="' + esc(p.id) + '">Different</button></div>';
  }
  $("#commAsk").addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const key = b.dataset.same || b.dataset.diff, p = products.find((x) => x.id === b.dataset.pid);
    const r = communityOnly().find((x) => x.key === key);
    if (!r || !p) return renderAll();
    b.disabled = true;
    if (b.dataset.same) {
      const aka = [...new Set([...(Array.isArray(p.aka) ? p.aka : []), r.it.n])];
      await putProduct({ ...p, aka }).catch(err);
    } else {
      settings.commNot = [...(settings.commNot || []), key + "|" + p.id].slice(-3000);
      saveSettings();
    }
    renderAll();
    syncCommunity();
  });
  function renderCommunity() {
    const q = norm($("#q").value);
    const all = communityOnly();
    renderAsk(all);
    const rows = all
      .filter((r) => (catF === "All" || commCat(r.it) === catF) && (!q || [r.it.n, ...r.it.aka, ...r.prices.map((x) => x.e.label)].some((n) => norm(n).includes(q))))
      .sort((a, b) => CATS.indexOf(commCat(a.it)) - CATS.indexOf(commCat(b.it)) || a.it.n.localeCompare(b.it.n));
    $("#commBox").classList.toggle("hide", !rows.length);
    $("#commCount").textContent = rows.length ? "(" + plural(rows.length, "product") + ")" : "";
    $("#ctable tbody").innerHTML = rows
      .map((r) => {
        const rates = r.prices
          .map((x) => ({ ...x, r: offerOf({ unit: r.it.u }, x.e)?.r }))
          .filter((x) => x.r != null)
          .sort((a, b) => a.r - b.r);
        return (
          "<tr><td><strong>" +
          esc(r.it.n) +
          "</strong>" +
          '<span class="cat">' + esc(commCat(r.it)) + "</span>" +
          "</td><td>" +
          rates
            .map(
              (x, i) =>
                '<span class="cpr' +
                (x.sid ? "" : " mut") +
                '"><span class="dot" style="--sc:' +
                esc(x.c || "#999") +
                '"></span>' +
                esc(x.store) +
                ' <strong class="' +
                (i === 0 ? "best" : "") +
                '">' +
                rmoney(x.r) +
                "</strong>/" +
                ul(r.it.u) +
                ' <span class="src fr" style="display:inline">' +
                esc(x.e.by) +
                ", " +
                esc(ago(x.e.at)) +
                "</span></span>",
            )
            .join("") +
          '</td><td class="num"><button class="x" data-cadd="' +
          esc(r.key) +
          '">+ Add</button></td></tr>'
        );
      })
      .join("");
  }
  $("#ctable").addEventListener("click", async (e) => {
    const k = e.target.dataset?.cadd;
    const r = k && communityOnly().find((x) => x.key === k);
    if (!r) return;
    e.target.disabled = true;
    await putProduct({
      id: "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: capFirst(r.it.n),
      category: commCat(r.it),
      unit: r.it.u,
      prices: {},
      updated: today(),
      fromCommunity: true,
    }).catch(err);
    renderAll();
  });
  function communityFor(p, sid) {
    if (!commIdx.size) return [];
    const st = storeKey(sName(sid)),
      seen = new Set(),
      out = [];
    for (const n of namesOf(p))
      for (const x of commKeys(canonKey(n)).flatMap((k) => commIdx.get(k)))
        if (x.store === st && dim(x.u) === dim(p.unit) && !seen.has(x.e)) seen.add(x.e), out.push(x.e);
    return out;
  }

  // opened from a share link: check the matches once the price list has loaded
  async function importFromLink() {
    const m = location.hash.match(/^#import=(.+)$/);
    if (!m) return;
    history.replaceState(null, "", location.href.split("#")[0] + "#prices");
    route();
    try {
      const d = await decodePack(m[1]);
      setTimeout(() => (startReview(d), $("#shareBox").scrollIntoView({ block: "start" })), window.claude ? 4000 : 0);
    } catch (e) {
      $("#shMsg").textContent = "That share link is broken or cut off. Ask your friend to send it again.";
      $("#shareBox").open = true;
    }
  }

  // ---------- first-time tour ----------
  // A short walkthrough on a first visit: two cards (what Grocial does; your stores, the halal rule and an optional
  // ZIP), then a practice list from data/tour-practice.json where the shopper drags "an extra store is worth it if it
  // saves at least" and watches the best plan switch between one store and two, then a look at the other trip
  // settings. The practice list runs on its own copy of prices and settings, through the same optimizer
  // (GrocialOpt.planStores): nothing in it is saved, and the shopper's list, prices and trip settings are never touched.
  // Only the store added on card 2 and the ZIP are real, and they're saved as they would be on the Price list tab.
  // Shown once per device (TOUR in localStorage, set on Done or Skip). Settings > Help replays it.
  const TOUR = "grocial-tour",
    PRACTICE_URL = "data/tour-practice.json";
  const tourSeen = () => {
    try {
      return localStorage.getItem(TOUR) != null;
    } catch (e) {
      return true; // no storage: don't show a tour we can't remember finishing
    }
  };
  const tourDone = () => {
    try {
      localStorage.setItem(TOUR, "seen");
    } catch (e) {}
  };
  let practice = null,
    tour = null; // { step, card, added, save, adding }
  async function loadPractice() {
    if (practice) return practice;
    try {
      const r = await fetch(PRACTICE_URL, { cache: "no-store" });
      const d = r.ok ? await r.json() : null;
      if (Array.isArray(d?.items) && d.items.length && Array.isArray(d.stores)) practice = d;
    } catch (e) {}
    return practice;
  }
  // the practice plan at a given "extra store must save at least" value
  function practicePlan(save) {
    const d = practice,
      lines = d.items.map((i) => ({ costs: Object.fromEntries(Object.entries(i.prices).map(([s, p]) => [s, Math.round(p * i.qty * 100) / 100])) }));
    const r = window.GrocialOpt.planStores({ stores: d.stores, items: lines, opts: { ...d.settings, minSave: save } });
    const c = r.chosen;
    return { stores: c.stores, total: c.total, pick: c.pick, main: c.main, save: c.checks?.find((x) => x.save != null)?.save };
  }
  // a store's name and colour as the shopper sees it, even after a rename (the practice file uses ids)
  const tStore = (id) => {
    const s = storeById(id) || DEFAULT_STORES.find((x) => x.id === id);
    return { n: s ? s.n : id, c: s ? s.c : "#888" };
  };
  const TSTEPS = ["cards", "add", "cheap", "slide", "peek", "done"];
  function tourStepNo() {
    // what a screen reader hears and the small counter shows: the two cards are steps 1 and 2
    const steps = TSTEPS.filter((s) => s !== "peek" || !lite()), // lite has no other trip settings to look at
      i = steps.indexOf(tour.step);
    return (i === 0 ? tour.card + 1 : i + 2) + " of " + (practice ? steps.length + 1 : 3);
  }
  async function openTour() {
    tour = { step: "cards", card: 0, added: 0, save: practice?.settings.minSave ?? 5, adding: false };
    const d = $("#tour");
    // open first, then draw: showModal focuses the first button it finds, and renderTour moves focus to Next
    if (!d.open) d.showModal ? d.showModal() : d.setAttribute("open", "");
    renderTour();
    loadPractice().then(() => tour && renderTour(true));
  }
  function closeTour(focusList) {
    tourDone();
    tour = null;
    const d = $("#tour");
    if (d.open) d.close ? d.close() : d.removeAttribute("open");
    $("#tourBody").innerHTML = "";
    if (focusList) {
      location.hash = "#plan";
      setTimeout(() => $("#pick").focus(), 30);
    }
  }
  const tourCards = () => [
    {
      art: '<div class="tart tart1"><span>Your list</span><b>→</b><span>the smartest trip</span></div>',
      h: "Spend less on the same groceries",
      p: "Type your grocery list. Grocial finds the smartest way to buy all of it across your stores.",
    },
    {
      art:
        '<div class="tart tart2"><div class="tpills" id="tPills">' +
        STORES.map((s) => '<span class="tpill" style="--sc:' + esc(s.c) + '"><i></i>' + esc(s.n) + (halalAt(s.id) ? " <small>halal meat</small>" : "") + "</span>").join("") +
        (tour.adding
          ? '<form class="taddst" id="tAddSt"><input id="tStNew" maxlength="40" placeholder="e.g. Aldi" aria-label="New store name" autocomplete="off" /><button>Add</button></form>'
          : '<button type="button" class="tpill tadd" id="tAddBtn">+ Add a store</button>') +
        '</div><p class="tmsg" id="tStMsg" role="status"></p></div>',
      h: "Your stores and the halal rule",
      p: "Add any store you shop at, now or later in Price list. Meat comes only from stores marked as halal" + (halalStores().length ? " (now " + esc(halalStores().map((s) => s.n).join(", ")) + ")" : "") + ". Fish can come from any store.",
      zip: true,
    },
  ];
  // the practice list and its best plan, as on the Plan tab
  function tourBoard(ring) {
    const d = practice,
      pl = practicePlan(tour.save),
      two = pl.stores.length > 1;
    const bar =
      '<div class="tbar' + (ring === "bar" ? " tring" : "") + '" style="--sc:' + esc(tStore(pl.main).c) + '"><span class="tbl">Best plan</span> <b>' + money(pl.total) + "</b> <span>· " +
      pl.stores.length + (two ? " stores" : " store") + ", " + pl.stores.map((s) => esc(tStore(s).n)).join(" + ") + "</span></div>";
    const rows = d.items
      .slice(0, tour.added)
      .map((it, k) => {
        const s = pl.pick[k],
          st = tStore(s);
        return (
          '<li><span class="tn">' + esc(it.name) + ' <span class="mut">' + esc(it.qty + " " + it.unit) + '</span> <span class="tprac">practice</span>' +
          (it.sale ? ' <span class="tsale">sale at ' + esc(tStore(it.sale).n) + "</span>" : "") +
          '</span><span class="tat" style="--sc:' + esc(st.c) + '">' + esc(st.n) + " " + money(Math.round(it.prices[s] * it.qty * 100) / 100) + "</span></li>"
        );
      })
      .join("");
    return (
      (tour.added ? bar : "") +
      '<div class="tlist' + (ring === "list" ? " tring" : "") + '"><h3>My shopping list</h3>' +
      (rows ? '<ul class="tl">' + rows + "</ul>" : '<p class="mut sm">Your practice list is empty.</p>') + "</div>"
    );
  }
  const fill = (t, o) => String(t || "").replace(/\{(\w+)\}/g, (m, k) => (k in o ? o[k] : m));
  function renderTour(keep) {
    if (!tour) return;
    const b = $("#tourBody"),
      st = tour.step,
      skip = '<button type="button" class="linkb tskip" data-t="skip">Skip tour</button>';
    let h = "";
    if (st === "cards") {
      const cs = tourCards(),
        last = tour.card === cs.length - 1;
      h =
        '<div class="tdeck" id="tDeck" aria-roledescription="carousel" aria-label="Welcome to Grocial">' +
        cs
          .map(
            (c, i) =>
              '<section class="tcard" aria-roledescription="slide" aria-label="' + (i + 1) + " of " + cs.length + '">' + c.art + "<h2" + (i === 0 ? ' id="tourT"' : "") + ">" + c.h + "</h2><p>" + c.p + "</p>" +
              (c.zip
                ? '<label for="tZip">ZIP code <span class="mut">(optional)</span></label><input id="tZip" inputmode="numeric" maxlength="5" autocomplete="postal-code" placeholder="e.g. 14226" value="' + esc(settings.area || "") +
                  '" /><p class="sm mut tzipn">With a ZIP, you see prices shared by shoppers near you. Without one, you see every shared price.</p>'
                : "") +
              "</section>",
          )
          .join("") +
        '</div><div class="tnav"><button type="button" class="linkb" data-t="skip">Skip</button><div class="tdots" aria-hidden="true">' +
        cs.map((_, i) => "<i" + (i === tour.card ? ' class="on"' : "") + "></i>").join("") +
        '</div><button type="button" class="pri" data-t="next">' + (last ? (practice ? "Try a practice list" : "Start my list") : "Next") + "</button></div>";
    } else {
      const pl = practice && practicePlan(tour.save),
        two = pl && pl.stores.length > 1;
      let coach = "";
      if (st === "add")
        coach =
          '<h2 id="tourT">Add a practice list</h2><p>Tap each one. Quantities are filled in for you. ' + tour.added + " of " + practice.items.length + ' added.</p><div class="tchips">' +
          practice.items.map((it, k) => '<button type="button" class="' + (k === tour.added ? "pri" : "") + '" data-t="add" data-k="' + k + '"' + (k < tour.added ? " disabled" : "") + ">" + esc(it.name) + "</button>").join("") + "</div>";
      if (st === "cheap")
        coach = '<h2 id="tourT">Cheapest is not always best</h2><p>' + esc(fill(practice.hints?.one, { main: tStore(pl.main).n })) + '</p><div class="row"><button type="button" class="pri" data-t="go" data-s="slide">Next</button></div>';
      if (st === "slide")
        coach =
          '<h2 id="tourT">You decide when a trip is worth it</h2><label for="tSave">An extra store is worth it if it saves at least <b id="tSaveV">' + money(tour.save) +
          '</b></label><input id="tSave" type="range" min="0" max="10" step="0.5" value="' + tour.save + '" /><p id="tSaveHint" aria-live="polite">' +
          esc(two ? fill(practice.hints?.two, { save: money(pl.save ?? 0) }) : "Drag it lower and watch the plan change.") +
          '</p><div class="row"><button type="button" class="pri" data-t="go" data-s="' + (lite() ? "done" : "peek") + '">' + (two ? "Got it" : "Skip this step") + "</button></div>";
      if (st === "peek") {
        const v = (k) => (ruleOn(k) ? ruleValue(k) : null);
        const rows = [
          ["An extra store is worth it if it saves at least", v("minSave") == null ? "Off" : money(v("minSave"))],
          ["Buy at least this much at an extra store", v("minBasket") == null ? "Off" : dollars(v("minBasket"))],
          ["Each extra trip costs (gas and time)", v("trip") == null ? "Off" : dollars(v("trip"))],
          ["Visit at most this many stores per trip, not counting the halal meat stop", v("maxStores") == null ? "No limit" : String(v("maxStores"))],
          ["Your halal meat store is a free stop when your list has meat", settings.zubaidahFixed !== false ? "On" : "Off"],
        ];
        coach =
          '<h2 id="tourT">Your own trip settings</h2><p>The practice used a $' + practice.settings.minBasket + " minimum basket and a $" + practice.settings.trip +
          ' trip cost. These are yours, and they shape every plan:</p><table class="tpeek">' + rows.map((r) => "<tr><td>" + r[0] + "</td><td>" + r[1] + "</td></tr>").join("") +
          '</table><p class="sm">Change them any time under Trip settings on the Plan tab.</p><div class="row"><button type="button" class="pri" data-t="go" data-s="done">Next</button></div>';
      }
      if (st === "done")
        coach =
          '<h2 id="tourT">You\'re set</h2><p>' + (practice ? "The practice list is gone and nothing in it was saved. " : "") +
          'Add your own list on the Plan tab. How-tos are in Settings, under Help.' + (lite() ? " You're starting in Lite, which keeps things simple. The full app is one tap away in Settings." : "") + '</p><div class="row"><button type="button" class="pri" data-t="finish">Start my list</button></div>';
      h = '<div class="tboard">' + (practice ? tourBoard(st === "add" ? "list" : st === "done" ? "" : "bar") : "") + '</div><div class="tcoach">' + coach + "</div>";
      if (st !== "done") h += skip;
    }
    h += '<p class="tstep">Step ' + tourStepNo() + "</p>";
    const deck = $("#tDeck"),
      left = deck ? deck.scrollLeft : 0;
    // the practice file arrived: only the labels change, so the ZIP or store name being typed is kept
    if (keep && st === "cards" && $("#tDeck")) return syncCards();
    b.innerHTML = h;
    b.dataset.step = st;
    if (st === "cards") {
      const d = $("#tDeck");
      d.scrollLeft = left || tour.card * d.clientWidth;
      // a swipe moves the dots once it settles; a Next tap's smooth scroll isn't read back halfway
      let sT;
      d.addEventListener("scroll", () => {
        clearTimeout(sT);
        sT = setTimeout(() => {
          const i = Math.round(d.scrollLeft / Math.max(1, d.clientWidth));
          if (tour && i !== tour.card && i >= 0) (tour.card = i), syncCards();
        }, 120);
      }, { passive: true });
    }
    if (st === "slide") $("#tSave").focus();
    else if (!keep) b.querySelector(st === "cards" ? "[data-t=next]" : ".tcoach button:not([disabled])")?.focus();
  }
  // the dots, the Next button and the step counter follow a swipe without redrawing the cards
  function syncCards() {
    const n = tourCards().length,
      last = tour.card === n - 1;
    document.querySelectorAll("#tourBody .tdots i").forEach((x, i) => x.classList.toggle("on", i === tour.card));
    const nx = $("#tourBody [data-t=next]");
    if (nx) nx.textContent = last ? (practice ? "Try a practice list" : "Start my list") : "Next";
    const sn = $("#tourBody .tstep");
    if (sn) sn.textContent = "Step " + tourStepNo();
  }
  function tourCard(i) {
    const d = $("#tDeck"),
      n = tourCards().length;
    tour.card = Math.max(0, Math.min(n - 1, i));
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    d.scrollTo({ left: tour.card * d.clientWidth, behavior: reduce ? "auto" : "smooth" });
    syncCards();
  }
  function tourGo(step) {
    tour.step = step;
    renderTour();
  }
  $("#tourBody").addEventListener("click", (e) => {
    if (!tour) return;
    if (e.target.closest("#tAddBtn")) {
      tour.adding = true;
      renderStorePills();
      $("#tStNew")?.focus();
      return;
    }
    const t = e.target.closest("[data-t]");
    if (!t) return;
    const a = t.dataset.t;
    if (a === "skip") return closeTour(false);
    if (a === "finish") return closeTour(true);
    if (a === "next") {
      if (tour.card < tourCards().length - 1) return tourCard(tour.card + 1);
      return practice ? tourGo("add") : tourGo("done");
    }
    if (a === "go") return tourGo(t.dataset.s);
    if (a === "add") {
      tour.added = Math.max(tour.added, +t.dataset.k + 1);
      return tourGo(tour.added >= practice.items.length ? "cheap" : "add");
    }
  });
  // only the store pills redraw, so the card doesn't jump while a store is added
  function renderStorePills() {
    const w = $("#tPills")?.parentElement;
    if (!w) return;
    const tmp = document.createElement("div");
    tmp.innerHTML = tourCards()[1].art;
    w.replaceWith(tmp.firstElementChild);
  }
  $("#tourBody").addEventListener("submit", (e) => {
    if (e.target.id !== "tAddSt") return;
    e.preventDefault();
    const n = $("#tStNew").value.trim().replace(/\s+/g, " ");
    if (!n) {
      tour.adding = false;
      return renderStorePills();
    }
    const bad = nameProblem(n);
    if (bad) return ($("#tStMsg").textContent = bad);
    storeList.push({ id: newStoreId(n), n, c: nextColor(storeList) });
    saveStores();
    tour.adding = false;
    renderStorePills();
    $("#tStMsg").textContent = "Added " + n + ". Add its prices on the Price list tab.";
    $("#tAddBtn")?.focus();
  });
  $("#tourBody").addEventListener("input", (e) => {
    if (e.target.id !== "tSave") return;
    tour.save = +e.target.value;
    const pl = practicePlan(tour.save),
      two = pl.stores.length > 1;
    $("#tSaveV").textContent = money(tour.save);
    $("#tourBody .tboard").innerHTML = tourBoard("bar");
    $("#tSaveHint").textContent = two ? fill(practice.hints?.two, { save: money(pl.save ?? 0) }) : "Drag it lower and watch the plan change.";
    $("#tourBody .tcoach .row button").textContent = two ? "Got it" : "Skip this step";
  });
  $("#tourBody").addEventListener("change", (e) => {
    if (e.target.id !== "tZip") return;
    const v = e.target.value.trim();
    if (v && !/^\d{5}$/.test(v)) return;
    setArea(v);
  });
  $("#tourBody").addEventListener("keydown", (e) => {
    if (tour?.step !== "cards" || e.target.tagName === "INPUT") return;
    if (e.key === "ArrowRight") tourCard(tour.card + 1);
    if (e.key === "ArrowLeft") tourCard(tour.card - 1);
  });
  $("#tour").addEventListener("cancel", (e) => {
    e.preventDefault(); // Escape: same as Skip
    closeTour(false);
  });
  // a first visit with nothing saved and no shared link to open; inside Claude, an account with no products yet
  function maybeTour() {
    if (tour || tourSeen() || fromLink) return;
    openTour();
  }

  // ---------- help ----------
  // Settings > Help: each how-to points at the real screen, one hint at a time. A step whose element isn't on
  // screen (an empty list has no prices to tap) is skipped; a list of elements means the first one on screen.
  // A how-to with full: true, or a step ending in "full", is about something lite mode hides, so lite leaves it out. A step ending in "lite" is only for lite.
  // The list shows them by need (g is a key of HOWTO_GROUPS), one group open at a time.
  const HOWTO_GROUPS = { plan: "Plan my shopping", store: "At the store and after", prices: "Prices" };
  const HOWTOS = [
    { t: "Replay the welcome tour", tour: true },
    {
      t: "Add a product and its prices",
      g: "prices",
      steps: [
        ["prices", "#addBox", "Open this to add a product. Type its name and Grocial guesses its category and unit.", () => ($("#addBox").open = true)],
        ["prices", "#spick", "Pick a store here, then enter its price and size. Do this for each store you know."],
        ["prices", "#save", "Save it. The product is on your price list and ready for your shopping list."],
      ],
    },
    {
      t: "Look up a price online",
      g: "prices",
      steps: [
        ["prices", "#fname", "Type a product name here, such as Whole milk. A Look it up line then shows below, with a link for each store that has a website.", () => ($("#addBox").open = true)],
        ["prices", ["#look", "#fname"], "Tap a store's link under Look it up to search its website, then come back and type in the price you found."],
        ["prices", "#storesBox", "Store missing from Look it up? Tap + Link next to it here to add its website.", () => ($("#storesBox").open = true)],
      ],
    },
    {
      t: "Buy by the bag",
      g: "plan",
      steps: [
        ["plan", "#pick", "Type a product here. If your stores sell it in bags, or you saved varieties of it, they show as buttons under the box.", null, "full"],
        ["plan", ["#pickHint .packs", "#punit"], "Tap a button to choose it, such as 3 lb bag or Honeycrisp. The Unit menu has the sizes too.", null, "full"],
        ["plan", ["#slist .lsum", "#pick"], "Tap an item on your list to open it, then pick a bag or another size in the menu.", null, "lite"],
      ],
    },
    {
      t: "Use trip settings",
      g: "plan",
      steps: [
        ["plan", "#tripSettings", "Trip settings decide when an extra store is worth the trip.", () => ($("#tripSettings").open = true)],
        ["plan", "#s-minSave", "An extra store only joins your plan if it saves at least this much."],
        ["plan", "#tripMore", "More rules: the least to buy at an extra store, the cost of each trip and the most stores.", () => ($("#tripMore").open = true), "full"],
      ],
    },
    {
      t: "Save and reuse a list",
      g: "plan",
      steps: [
        ["plan", "#slName", "Name your list, such as Weekly staples, and tap Save list.", () => foldSaved(true)],
        ["plan", ["#savedLists", "#savedEmpty"], "Your saved lists show here. Load replaces your list; + Add adds the items to it."],
      ],
    },
    {
      t: "Shop in the store",
      g: "store",
      steps: [
        ["shop", "#shopOut", "Your plan as a big checklist for each store. Tick items as they go in the cart."],
        ["shop", "#shopOut .tp", "Paid a different price today, such as a sale? Tap the price. It changes this trip only."],
        ["shop", "#shopOut .upd", "Has the shelf price changed for good? Tap ✎ New price to update your price list.", null, "full"],
        ["shop", "#finish", "When you're done, log what you paid. It goes to your Budget."],
      ],
    },
    {
      t: "Scan a receipt",
      g: "store",
      steps: [
        ["shop", "#shopBar .scanb:not(.labb)", "Back from the store? Tap Scan receipt, then take or pick a photo. It is read on this device and isn't sent anywhere."],
        ["shop", "#shopBar .scanb:not(.labb)", "Check the items and fix the yellow lines. Save logs the trip to your Budget and updates the prices you ticked."],
        ["budget", "#v-budget .scanb", "The same button is on the Budget tab, for example for an older receipt."],
      ],
    },
    {
      t: "Scan a shelf label",
      g: "store",
      steps: [
        ["shop", "#shopBar .labb", "Tap Scan label and take a photo of one shelf label. Its name, price and pack size are read on this device."],
        ["shop", "#shopBar .labb", "Check it against the label and tap Save. It goes to your Price list, and the next label is one tap away."],
        ["prices", "#v-prices .labb", "The same button is on the Price list tab."],
      ],
    },
    {
      t: "Track your budget",
      g: "store",
      steps: [
        ["budget", "#bSum", "What you spent this month, from the trips you logged."],
        ["budget", "#bLimit", "Set a monthly budget here."],
        ["budget", ["#bBy", "#bLimit"], "Below the monthly budget, the trips you logged show by store and by category. Tap a part of the circle, or its row, to see its share."],
      ],
    },
    {
      t: "Share prices with friends",
      g: "prices",
      full: true,
      steps: [
        ["prices", "#shName", "Type your name so friends know whose prices these are. For Save together you can leave it empty.", () => ($("#shareBox").open = true)],
        ["prices", "#shSend", "Save together adds your prices to the shared list that everyone's Grocial uses."],
        ["prices", "#shLink", "To send them to one friend, copy a link here, or use Download file."],
        ["prices", "#shPick", "Got a file from a friend? Import it here. If they sent a link, just open it."],
      ],
    },
  ];
  const howtoBtns = (g) => HOWTOS.map((h, i) => (h.g === g && !(h.full && lite()) ? '<li><button type="button" class="ghost" data-h="' + i + '">' + esc(h.t) + "</button></li>" : ""));
  function renderHelp() {
    $("#helpList").innerHTML =
      howtoBtns(undefined).join("") + // the tour: a plain button above the groups
      Object.entries(HOWTO_GROUPS)
        .map(([g, name]) => {
          const li = howtoBtns(g).filter(Boolean);
          return '<li><details class="hgrp"><summary>' + esc(name) + ' <span class="mut">(' + li.length + ')</span></summary><ul class="helplist">' + li.join("") + "</ul></details></li>";
        })
        .join("");
    $("#howtoN").textContent = "(" + HOWTOS.filter((h) => !(h.full && lite())).length + ")";
  }
  renderHelp();
  const foldGroups = (except) => {
    for (const d of document.querySelectorAll("#helpList .hgrp")) if (d !== except) d.open = false;
  };
  // on the tap itself, before the group opens, so the page moves once
  $("#helpList").addEventListener("click", (e) => {
    const s = e.target.closest("summary");
    if (s) foldGroups(s.parentElement);
  });
  $("#howtos").addEventListener("toggle", () => $("#howtos").open || foldGroups()); // all folded when you come back
  $("#helpLink").addEventListener("click", () => ($("#howtos").open = true)); // already on #help: no route()
  $("#helpList").onclick = (e) => {
    const b = e.target.closest("[data-h]");
    if (!b) return;
    const h = HOWTOS[+b.dataset.h];
    if (h.tour) {
      location.hash = "#plan";
      return openTour();
    }
    runHint({ ...h, steps: h.steps.filter((s) => !s[4] || s[4] === (lite() ? "lite" : "full")) }, 0);
  };
  let hintAt = null; // the element a hint points at
  function endHint() {
    hintAt?.classList.remove("hintring");
    hintAt = hintView = null;
    $("#coach").classList.add("hide");
  }
  function runHint(h, i) {
    endHint();
    if (i >= h.steps.length) return;
    const [view, sel, msg, prep] = h.steps[i];
    if (location.hash !== "#" + view) location.hash = "#" + view;
    route();
    prep?.();
    const el = [sel].flat().map((q) => $(q)).find((x) => x?.getBoundingClientRect().height);
    if (!el) return runHint(h, i + 1);
    hintAt = el;
    hintView = el.closest("section");
    el.classList.add("hintring");
    el.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    const c = $("#coach"),
      last = i === h.steps.length - 1;
    c.innerHTML =
      '<p class="cn" id="coachT">' + esc(h.t) + " · " + (i + 1) + " of " + h.steps.length + "</p><p>" + esc(msg) + '</p><div class="row"><button type="button" class="pri">' +
      (last ? "Done" : "Next") + '</button><button type="button" class="linkb">Close</button></div>';
    c.classList.remove("hide");
    const [nx, cl] = c.querySelectorAll("button");
    nx.onclick = () => runHint(h, i + 1);
    cl.onclick = endHint;
    nx.focus({ preventScroll: true });
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && hintAt) endHint();
  });

  // ---------- new version check ----------
  // GitHub Pages lets a phone reuse its saved copy of the page for 10 minutes, and the home screen app has no reload
  // button. So on opening, and on coming back to the app, ask the site for the current page; if its ?v= stamps
  // (tools/stamp.js) differ from this page's, reload. Never while something is open, being typed or was typed since
  // the page loaded: then the next opening does it. Each new version is tried once, so it can't reload in a loop.
  if (/^http/.test(location.protocol) && window.top === window) {
    const TRIED = "grocial-version",
      stamps = (doc) => [...doc.querySelectorAll('link[href*="?v="], script[src*="?v="]')].map((x) => x.getAttribute("href") || x.getAttribute("src")).join(" ");
    const mine = stamps(document);
    let typed = false,
      tapped = false, // since the check began
      checking = false;
    addEventListener("input", (e) => (typed ||= !/^(checkbox|radio|range)$/.test(e.target.type)), true);
    for (const ev of ["pointerdown", "keydown"]) addEventListener(ev, () => (tapped = true), true);
    const busy = () => typed || tapped || document.hidden || window.claude || document.querySelector("dialog[open]") || !$("#planSheet").hidden || editId || editing || tripEdit || /^#import=/.test(location.hash);
    const checkVersion = async () => {
      if (checking || document.hidden) return;
      checking = true;
      tapped = false;
      try {
        const r = await fetch(location.pathname + location.search, { cache: "no-cache" }); // also renews the saved copy
        const now = r.ok ? stamps(new DOMParser().parseFromString(await r.text(), "text/html")) : "";
        if (now && now !== mine && !busy() && sessionStorage.getItem(TRIED) !== now) {
          sessionStorage.setItem(TRIED, now);
          location.reload();
        }
      } catch (e) {} // offline: keep the copy we have
      checking = false;
    };
    checkVersion();
    document.addEventListener("visibilitychange", checkVersion);
  }

  // ---------- home screen tip ----------
  // A small Install button beside the ?, in phone browsers only. Its panel has the browser's own install prompt when
  // the browser offers one (Android), or the steps to do it by hand (iPhone, and Android before the prompt is ready).
  // Closing the panel or installing hides the button for good on this device (INST); Settings > Help still opens the
  // panel. Nothing shows on a computer, in the installed app, or inside another page (Claude).
  const INST = "grocial-install";
  const isIphone = /iPhone|iPod/.test(navigator.userAgent),
    isPhone = isIphone || /Android.*Mobile/.test(navigator.userAgent),
    isInstalled = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
  let instPrompt = null, // the browser's install prompt, once it offers one; it can be used once
    instHidden = false; // closed or installed, also when that can't be saved
  try {
    instHidden = localStorage.getItem(INST) != null;
  } catch (e) {}
  const showInstBtn = () => {
    $("#instBtn").classList.toggle("hide", instHidden);
    $(".top").classList.toggle("hasinst", !instHidden);
  };
  function hideInstBtn() {
    instHidden = true;
    showInstBtn();
    try {
      localStorage.setItem(INST, "done");
    } catch (e) {}
  }
  function renderInst() {
    const steps = isIphone
      ? ["Tap <strong>⋯</strong> next to the address bar, then <strong>Share</strong>. No dots? Just tap <strong>Share</strong>.", "Scroll down and tap <strong>Add to Home Screen</strong>.", "Tap <strong>Add</strong>."]
      : ["Tap your browser's menu (<strong>⋮</strong> or <strong>☰</strong>).", "Tap <strong>Add to Home screen</strong> or <strong>Install app</strong>.", "Tap <strong>Install</strong> or <strong>Add</strong>."];
    $("#instBody").innerHTML =
      '<p class="sm mut">Open it with one tap, full screen, like any other app.</p>' +
      (instPrompt ? '<button type="button" class="pri" id="instGo">Install</button>' : "<ol>" + steps.map((s) => "<li>" + s + "</li>").join("") + "</ol>") +
      (isIphone ? '<p class="sm mut">No Add to Home Screen? Open this page in Safari.</p>' : "");
    if (isIphone && hasData()) renderCopy();
  }

  // ---------- moving data ----------
  // An iPhone keeps a home screen app's data apart from the browser's, so the app starts empty. The install panel
  // copies everything saved here as text (DATA_TAG + a pack), and the app offers to paste it: on its first start, and
  // from Settings > Help. It's a one-time copy that replaces what's in the app; the browser keeps its own data.
  const DATA_TAG = "grocial-data:";
  const hasData = () => !!(products.length || list.items.length || saved.lists.length || budget.trips.length || budget.monthly || storesSaved || Object.keys(settings).length);
  function readDisplay() {
    try {
      return JSON.parse(localStorage.getItem(DISPLAY) || "null");
    } catch (e) {
      return null;
    }
  }
  function renderCopy() {
    const box = document.createElement("div");
    box.className = "hint";
    box.innerHTML =
      '<p><strong>Do this first.</strong> The home screen app starts empty. Copy your data here, then paste it when the app asks.</p><button type="button" class="pri" id="instCopy" disabled>Copy my data</button><p id="instCopied" role="status"></p>';
    $("#instBody ol").before(box);
    const btn = box.querySelector("button"),
      say = box.querySelector("#instCopied");
    // packed before the tap: Safari only allows copying right at the tap, not after waiting for something
    encodePack({ data: allData(), display: readDisplay(), mode: lite() ? "lite" : "full" }).then((code) => {
      btn.disabled = false;
      btn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(DATA_TAG + code);
          btn.textContent = "✓ Copied";
          say.textContent = "Now add Grocial with the steps below. Don't copy anything else until you've pasted it in the app.";
        } catch (e) {
          say.textContent = "Couldn't copy. Tap the button to try again.";
        }
      };
    });
  }
  // saves pasted text as this app's data and restarts on it; returns what went wrong, if anything
  async function bringData(text) {
    let d;
    try {
      const t = String(text).replace(/\s/g, "");
      if (t.startsWith(DATA_TAG)) d = await decodePack(t.slice(DATA_TAG.length));
    } catch (e) {}
    if (!Array.isArray(d?.data?.products)) return "That isn't Grocial data. In Safari, tap Copy my data again, then come straight back here.";
    try {
      localStorage.setItem(LS, JSON.stringify(d.data)); // cleaned by lsLoad when the app restarts
      if (d.display && typeof d.display === "object") localStorage.setItem(DISPLAY, JSON.stringify(d.display));
      localStorage.setItem(MODE, d.mode === "lite" ? "lite" : "full"); // an older copy has no mode: it was the full app
    } catch (e) {
      return "Your phone is out of space for this app, so nothing was changed.";
    }
    tourDone();
    history.replaceState(null, "", "#plan");
    location.reload();
    return "";
  }
  // first: the app's first start; closing it goes on to the welcome tour
  function openBring(first) {
    let armed = false;
    const say = (t) => ($("#bringMsg").textContent = t);
    const take = async (text) => say(await bringData(text));
    say("");
    $("#bringText").value = "";
    $("#bringHand").classList.add("hide");
    $("#bringGo").textContent = "Paste my data";
    $("#bringNo").textContent = first ? "No, start fresh" : "Cancel";
    // true once it's fine to replace what's in the app
    const sure = () => {
      if (armed || !hasData()) return true;
      armed = true;
      $("#bringGo").textContent = "Replace and paste";
      say("This replaces everything saved in this app. Tap again to go on.");
      return false;
    };
    $("#bringGo").onclick = async () => {
      if (!sure()) return;
      let text;
      try {
        text = await navigator.clipboard.readText();
      } catch (e) {
        $("#bringHand").classList.remove("hide"); // not allowed, or the Paste bubble was dismissed
        return say("Grocial couldn't read what you copied. Try again, or paste it in the box.");
      }
      take(text);
    };
    $("#bringText").oninput = (e) => e.target.value.trim() && take(e.target.value);
    $("#bringNo").onclick = () => $("#bring").close();
    $("#bring").onclose = () => first && maybeTour();
    $("#bring").showModal();
  }
  const canBring = isIphone && isInstalled && !!$("#bring").showModal;
  if (canBring) {
    $("#bringHelp").classList.remove("hide");
    $("#bringHelpBtn").onclick = () => openBring(false);
  }
  // asked on every start until it's answered: an iPhone may close the app while the shopper is in Safari copying
  function welcome(firstVisit) {
    if (canBring && !tourSeen() && !hasData() && !fromLink) openBring(true);
    else if (firstVisit) maybeTour();
  }

  if (isPhone && !isInstalled && window.top === window && $("#install").showModal) {
    showInstBtn();
    $("#instHelp").classList.remove("hide");
    addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault(); // our button instead of the browser's own banner
      instPrompt = e;
      renderInst();
    });
    addEventListener("appinstalled", () => {
      instPrompt = null;
      hideInstBtn();
      $("#install").close();
    });
    // already installed, and opened in the browser anyway (Chrome on Android can tell; see the manifest)
    navigator.getInstalledRelatedApps?.().then((a) => a.length && hideInstBtn(), () => {});
    $("#instBtn").onclick = $("#instHelpBtn").onclick = () => {
      renderInst();
      $("#install").showModal();
    };
    $("#instBody").onclick = async (e) => {
      if (!e.target.closest("#instGo") || !instPrompt) return;
      const p = instPrompt;
      instPrompt = null;
      try {
        await p.prompt();
        if ((await p.userChoice).outcome === "accepted") return $("#install").close();
      } catch (err) {}
      renderInst(); // said no: the steps by hand, until the browser offers its prompt again
    };
    $("#instClose").onclick = () => $("#install").close();
    $("#install").addEventListener("click", (e) => e.target === $("#install") && $("#install").close());
    $("#install").addEventListener("close", hideInstBtn);
  }

  // ---------- feedback ----------
  // A form that sends { kind, text, name, images } to FEEDBACK_URL, and nothing else. Closing it keeps what was typed
  // until the page is reloaded. "Tell Grocial" in Settings > Help always opens it; the link at the bottom of every
  // tab does too, but shows only on every 5th visit. Visits are counted on this device: { n, at (last seen) }.
  const FB_SHOTS = 3,
    FB_EVERY = 5,
    VISITS = "grocial-visits",
    VISIT_GAP = 30 * 60000; // coming back sooner than this is the same visit
  let fbSeen = false; // the app has been on screen since it was opened
  let fbShots = []; // added screenshots as JPEG data URLs
  // starts a new visit if the last one ended long enough ago; returns the visit number (0 if it can't be kept)
  function countVisit() {
    try {
      const v = JSON.parse(localStorage.getItem(VISITS) || "{}") || {},
        away = Date.now() - (+v.at || 0),
        back = !document.hidden && (away < 0 || away > VISIT_GAP), // leaving after a long visit isn't a new one
        n = Math.max(0, Math.floor(+v.n) || 0) + (back ? 1 : 0);
      // opened in a background tab: nothing has been seen yet, so the visit counts once the tab is shown
      if (!document.hidden || fbSeen) localStorage.setItem(VISITS, JSON.stringify({ n, at: Date.now() }));
      fbSeen ||= !document.hidden;
      return n;
    } catch (e) {
      return 0;
    }
  }
  function fbVisit() {
    const n = countVisit();
    $("#fbFoot").classList.toggle("hide", !n || n % FB_EVERY !== 0);
  }
  if (/^https:\/\//.test(FEEDBACK_URL) && $("#feedback").showModal) {
    $("#fbHelp").classList.remove("hide");
    fbVisit();
    // a phone can keep the app open for days: leaving notes the time, and coming back later is a new visit
    document.addEventListener("visibilitychange", fbVisit);
  }
  const fbSay = (t) => ($("#fbMsg").textContent = t);
  function fbDone(done) {
    $("#fbForm").classList.toggle("hide", done);
    $("#fbDone").classList.toggle("hide", !done);
  }
  $("#fbLink").onclick = $("#fbHelpBtn").onclick = () => {
    fbDone(false);
    $("#feedback").showModal();
  };
  $("#fbClose").onclick = $("#fbOk").onclick = () => $("#feedback").close();
  $("#feedback").addEventListener("click", (e) => e.target === $("#feedback") && $("#feedback").close());
  // redrawn as a JPEG at most 1600px on its longest side: a small upload, without the photo's location and other details
  async function shrinkImage(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight)),
        c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const g = c.getContext("2d");
      g.fillStyle = "#fff"; // a transparent image would turn black
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL("image/jpeg", 0.8);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  function renderShots() {
    $("#fbThumbs").innerHTML = fbShots
      .map((s, i) => '<li><img src="' + s + '" alt="Screenshot ' + (i + 1) + '" /><button type="button" class="x" data-shot="' + i + '" aria-label="Remove screenshot ' + (i + 1) + '">✕</button></li>')
      .join("");
    $("#fbPick").disabled = fbShots.length >= FB_SHOTS;
  }
  $("#fbPick").onclick = () => $("#fbFiles").click();
  $("#fbFiles").onchange = async (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    fbSay("");
    for (const f of files) {
      if (fbShots.length >= FB_SHOTS) {
        fbSay("You can add up to " + FB_SHOTS + " screenshots.");
        break;
      }
      const s = await shrinkImage(f).catch(() => null);
      if (!s) fbSay("That file couldn't be opened as an image.");
      else if (fbShots.length < FB_SHOTS) fbShots.push(s);
    }
    renderShots();
  };
  $("#fbThumbs").onclick = (e) => {
    const b = e.target.closest("[data-shot]");
    if (!b) return;
    fbShots.splice(+b.dataset.shot, 1);
    renderShots();
    $("#fbPick").focus();
  };
  $("#fbForm").onsubmit = async (e) => {
    e.preventDefault();
    const b = $("#fbSend"),
      text = $("#fbText").value.trim(),
      name = $("#fbName").value.trim();
    if (b.disabled) return;
    if (text.length < 5) {
      fbSay("Write a few words first.");
      return $("#fbText").focus();
    }
    b.disabled = true;
    fbSay("Sending…");
    try {
      // no Content-Type header: Apps Script can't answer the extra check browsers make before sending JSON
      const r = await fetch(FEEDBACK_URL, {
        method: "POST",
        body: JSON.stringify({ kind: $("#fbKind input:checked").value, text, name, images: fbShots.map((s) => s.split(",")[1]) }),
      });
      const d = await r.json();
      if (!d.ok)
        return void fbSay(
          d.error === "full-today"
            ? "We've had a lot of notes today. Yours is still here, so please try again tomorrow."
            : "Couldn't send right now. Your note is still here, so try again later.",
        );
      $("#fbText").value = "";
      fbShots = [];
      renderShots();
      fbSay("");
      $("#fbThanks").textContent = "Thank you" + (name ? ", " + name : "") + "!";
      fbDone(true);
      $("#fbDone").focus();
    } catch (x) {
      fbSay("Couldn't send. Check your connection and try again. Your note is still here.");
    } finally {
      b.disabled = false;
    }
  };

  // ---------- receipt scan ----------
  // Scan receipt (In store and Budget tabs): a photo is read on this device (js/receipt-reader.js), made into items
  // and a total (js/receipt.js) and shown for review. Nothing is saved before Save, and the photo is never kept.
  //   scan: { from: "shop" | "budget", photo: blob address, store, date, total, tax, rows, ... } while the dialog is open
  //   row:  { name, read, code, paid, off, qty, qtyGuess, unit, unsure, pid, picked, known, save, size, su } - pid: the product
  //         it was matched to; read: the name before you changed it; code: the item number next to it; picked: chosen by
  //         hand; known: filled in because you chose it for this name on an earlier receipt; save: "Save this price" (null = not touched yet); size, su: the pack the price is for
  const R = window.GrocialReceipt;
  let scan = null;
  const scStore = () => (scan.store && scan.store !== "other" ? scan.store : null);
  // a store being added from a receipt: { id, n, c, s } - s: your own archived or switched-off store, brought back.
  // It only joins your stores on Save
  const scName = (id) => (scan.adding?.id === id ? scan.adding.n : storeName(id));
  const scProduct = (r) => (r.pid && r.pid !== "new" ? products.find((p) => p.id === r.pid) : null) || null;
  const scNamed = (p) => ({ id: p.id, names: namesOf(p) });
  // What you picked for a receipt name is remembered on Save, and filled in on the next receipt:
  //   settings.scanNames = { "walmart|GV WHL MLK": product id, "|GV WHL MLK": the same for any store, "#007874235186": by item number }
  // "" = you said it's not in your Price list, so it isn't guessed again
  function scKeys(name, code) {
    if (R.anyMeat(name)) return []; // "CUT MEAT" is goat one day and chicken the next
    const n = name.toUpperCase().replace(/[^A-Z0-9%]+/g, " ").trim(),
      s = scStore() || "";
    return [
      ...(!code ? [] : code.length > 9 ? ["#" + code] : s ? [s + "#" + code] : []), // a short number is the store's own
      ...(n ? (s ? [s + "|" + n, "|" + n] : ["|" + n]) : []),
    ];
  }
  function scKnown(name, code) {
    const kept = settings.scanNames || {};
    for (const k of scKeys(name, code)) {
      if (!Object.hasOwn(kept, k)) continue;
      if (kept[k] === "" || products.some((p) => p.id === kept[k])) return kept[k];
    }
    return null;
  }
  // The pack a line turned out to be is remembered the same way, with its price then, so it isn't asked again:
  //   settings.scanSizes = { "walmart|GV WHL MLK": [size, unit, price], "#007874235186": ... }, never a name for any store
  const scSizeKeys = (r) => (r.unit === "lb" ? [] : [...scKeys(r.name, r.code), ...(r.read && r.read !== r.name.trim() ? scKeys(r.read, r.code) : [])].filter((k) => k[0] !== "|"));
  function scKept(r) {
    const kept = settings.scanSizes || {};
    return scSizeKeys(r)
      .filter((k) => Object.hasOwn(kept, k) && Array.isArray(kept[k]))
      .map((k) => ({ size: kept[k][0], unit: kept[k][1], price: kept[k][2], exact: k.includes("#") }));
  }
  function scLearnSizes(rows) {
    const kept = { ...settings.scanSizes };
    let n = 0;
    for (const { r, k } of rows)
      for (const key of scSizeKeys(r)) {
        delete kept[key];
        kept[key] = [+k.size, k.unit, k.price];
        n++;
      }
    if (!n) return;
    settings.scanSizes = Object.fromEntries(Object.entries(kept).slice(-2000));
    saveSettings();
  }
  // what foods normally cost (data/price-guide.json), to notice a wrong size. Without it nothing is checked
  let scGuide = null;
  async function scLoadGuide() {
    try {
      scGuide ||= (await (await fetch("data/price-guide.json")).json()).items;
    } catch (e) {}
  }
  function scLearn(rows) {
    const kept = { ...settings.scanNames };
    let n = 0;
    for (const r of rows) {
      const p = scProduct(r),
        fixed = r.read && r.read !== r.name.trim();
      if (r.pid === "new" || !(r.picked || r.added || (p && fixed))) continue;
      for (const k of new Set([...scKeys(r.name, r.code), ...(fixed ? scKeys(r.read, r.code) : [])])) {
        delete kept[k]; // the newest go last
        kept[k] = p?.id || "";
        n++;
      }
    }
    if (!n) return;
    settings.scanNames = Object.fromEntries(Object.entries(kept).slice(-2000));
    saveSettings();
  }
  function scMatch(r) {
    if (r.picked) return;
    const name = r.name.trim(),
      known = scKnown(name, r.code);
    r.known = !!known;
    const a = R.choose(name, products.map(scNamed), r.code);
    r.nu = a.add;
    r.kind = null; // null: worked out by scKind
    r.meat = R.anyMeat(name); // "Which meat is it?"
    if (r.meat) return void Object.assign(r, { pid: null, maybe: null, save: null, size: null });
    if (known != null) return void Object.assign(r, { pid: known || null, maybe: null, save: null, size: null });
    const exact = findProduct(name),
      on = new Set(list.items.map((i) => i.id));
    // something on today's list wins over the same words elsewhere in the price list
    const l = R.matchItem(name, products.filter((p) => on.has(p.id)).map(scNamed), r.code),
      m = exact ? { id: exact.id, sure: true } : l && (l.sure || !a?.sure) ? l : a?.id ? a : null;
    r.pid = m?.sure ? m.id : null;
    r.maybe = m && !m.sure ? m.id : null; // offered as "Is this ...?", never used on its own
    // bought for the first time: added under its everyday name, when the receipt's words are clear enough to have one.
    // A product that goes by that name in the Price list is asked about first
    if (!m && r.nu.name && (r.nu.known ? r.nu.clear : guess(r.nu.name))) {
      const has = findProduct(r.nu.name);
      if (!has) r.pid = "new";
      else if (has.name.toLowerCase() === r.nu.name.toLowerCase()) r.pid = has.id;
      else r.maybe = has.id;
    }
    // one label is one product: a new one, with the name to check, unless the words could mean something else
    // ("STR BAN" is a drink, not bananas). Then it's asked
    if (scan.label && !r.pid && !r.maybe && !(r.nu.known && !r.nu.clear)) r.pid = "new";
    r.save = null;
    r.size = null;
  }
  // the variety of a line, "Gala": typed, or from the receipt when it's a new product or one that is kept in varieties
  function scKind(r) {
    if (r.kind != null) return r.kind.trim();
    const kind = r.nu?.kind || "",
      p = scProduct(r);
    if (!kind || r.pid === "new") return r.pid ? kind : "";
    if (!p || namesOf(p).some((n) => kind.toLowerCase().split(" ").some((w) => n.toLowerCase().includes(w)))) return "";
    const kept = STORES.some((s) => offers(p, s.id).some((o) => o.lab));
    return kept || R.VARIED.test(r.nu.head || "") ? kind : "";
  }
  const scNewName = (r) => (r.nuName ?? r.nu?.name ?? "").trim() || capFirst(r.name.trim().toLowerCase());
  const scQty = (r) => (+r.qty > 0 ? +r.qty : 1);
  // the pack a row's price is for, and your saved price for the same pack: { price, size, unit, cur, saved }
  // size is "" when the receipt doesn't say and your own prices don't tell
  function scPack(r) {
    const p = scProduct(r),
      sid = scStore(),
      cmp = p ? p.unit : scGuess(r).u,
      each = r2(((+r.paid || 0) + (r.off || 0)) / scQty(r)),
      kind = scKind(r).toLowerCase(),
      all = p && sid ? [p.prices?.[sid], ...(Array.isArray(p.more?.[sid]) ? p.more[sid] : [])].filter((e) => offerOf(p, e)) : [],
      // Gala's price never replaces Honeycrisp's
      own = kind ? all.filter((e) => (e.label || "").toLowerCase() === kind || (!e.label && Math.abs(e.price - each) < 0.005)) : all;
    const w = (size, unit) => +size * (factor(cmp, unit) ?? NaN);
    const same = (size, unit) =>
      own.filter((e) => Math.abs(w(e.size, e.unit) / w(size, unit) - 1) < 0.01).sort((a, b) => Math.abs(a.price - each) - Math.abs(b.price - each))[0] || null;
    const names = p ? namesOf(p) : r.pid === "new" ? [scNewName(r)] : [],
      range = R.rangeOf(scGuide, names, cmp),
      rateOf1 = (size, unit) => (each / w(size, unit)) * (CMP[cmp] || CMP.each)[1];
    let k;
    if (r.size != null) {
      // typed on the review screen, so it's yours to judge; an odd price per lb is still pointed out
      const rate = +r.size > 0 ? rateOf1(r.size, r.su) : null;
      k = { size: r.size, unit: r.su, sure: +r.size > 0, why: rate != null && range && (rate < range.lo - 0.005 || rate > range.hi + 0.005) ? "odd" : "", rate };
    } else if (r.lab && (k = labPack(r, cmp))) {
      const rate = rateOf1(k.size, k.unit);
      k = { ...k, sure: !r.unsure, why: range && (rate < range.lo - 0.005 || rate > range.hi + 0.005) ? "odd" : "", rate };
    } else k = R.packOf({ name: r.name, each, weighed: r.unit === "lb", cmp, food: names[0] || "", kept: scKept(r), own: own.filter((e) => e.src !== "estimate"), range });
    if (k.size === "") k.unit = natU(cmp);
    const cur = +k.size > 0 ? same(k.size, k.unit) : null;
    // the sizes to tap, once it had to ask. They stay there after a tap, to pick another
    if (!k.sure && k.why !== "odd") r.asked = true;
    const picks = r.asked && r.unit !== "lb" ? R.packChoices({ food: names[0] || "", cmp, each, range, first: [...(r.size == null && +k.size > 0 ? [k] : r.guess ? [r.guess] : []), ...own.filter((e) => e.src !== "estimate")] }) : [];
    if (r.size == null) r.guess = +k.size > 0 ? { size: k.size, unit: k.unit } : null;
    return { picks, price: each, size: k.size, unit: k.unit, sure: k.sure, why: k.why, rate: k.rate, cmp, cur, saved: cur && cur.src !== "estimate" ? +cur.price : null };
  }
  // the size on a shelf label, in a unit this product is compared by. An oz of a drink is a fluid one
  function labPack(r, cmp) {
    const { size, unit } = r.lab;
    if (!(+size > 0)) return null;
    for (const u of [unit, { oz: "fl oz", "fl oz": "oz" }[unit]]) if (u && factor(cmp, u) != null) return { size, unit: u };
    return null;
  }
  function scGuess(r) {
    const g = (r.pid === "new" && guess(scNewName(r))) || guess(r.name) || guess(R.plain(r.name));
    // nobody knows it, but its label says how much is in it: compared by weight or by volume
    const by = scan?.label && { oz: "lb", lb: "lb", "fl oz": "gal", qt: "gal", gal: "gal" }[r.lab?.unit];
    return g || { c: null, u: by || "each" };
  }
  // what to say and tick for "Save this price to my Price list"
  function scAdvice(r) {
    const p = scProduct(r),
      sid = scStore(),
      k = scPack(r);
    if (!sid || !(k.price > 0) || (+r.paid || 0) < 0) return null;
    const store = scName(sid);
    // a size it doesn't say has to be typed first, so it starts unticked
    if (!p) {
      if (r.pid !== "new") return { k, tick: false, text: null };
      const meat = meatOnly({ name: scNewName(r), category: scGuess(r).c || "" }) && !halalAt(sid);
      return { k, tick: (k.sure || !!scan.label) && !r.qtyGuess && !meat, text: "Add it to my Price list: " + money(k.price) + " at " + store + (meat ? ". Meat is only compared at " + halalNames() : "") };
    }
    const a = R.priceAdvice(k.saved, { price: k.price, off: r.off });
    const old = k.cur && dayOf(k.cur) > scan.date;
    const per = " at " + store;
    if (a.why === "same") return { k, tick: false, same: true, text: "Same as your Price list: " + money(k.saved) + per };
    let text = k.cur && k.saved == null ? money(k.price) + per + " (you only have an estimate)" : money(k.price) + per + " (no price there yet)";
    if (a.why === "sale") text = money(k.price) + " before the discount (your Price list says " + money(k.saved) + ")";
    if (a.why === "lower") text = "Was " + money(k.saved) + ", now " + money(k.price) + ". Tick if it isn't just a sale";
    if (a.why === "higher") text = "Was " + money(k.saved) + ", now " + money(k.price);
    // without a sale on it, a shelf label is the price from now on
    const label = scan.label && !(r.off > 0);
    if (label && a.why === "lower") text = "Was " + money(k.saved) + ", now " + money(k.price);
    if (old) text = money(k.price) + ", but your Price list has a newer one: " + money(k.cur.price);
    const noHalal = meatOnly(p) && !halalAt(sid);
    if (noHalal) text = money(k.price) + ". Meat is only compared at " + halalNames();
    if (scan.label) return { k, tick: !noHalal, text };
    return { k, tick: a.tick && !r.qtyGuess && !old && !noHalal && k.sure, text };
  }
  // why a size has to be checked before its price is saved
  function scAsk(r, k) {
    const food = scProduct(r)?.name || (r.pid === "new" ? scNewName(r) : "this"),
      per = k.rate > 0 ? rmoney(k.rate) + " per " + UL[k.cmp] : "";
    if (k.why === "odd") return per + " isn't a usual price for " + food + ". Check the price and the size.";
    if (k.sure || !k.why) return "";
    if (scan.label && r.lab && r.unsure && +k.size > 0 && !k.why) return "";
    if (k.why === "none") return "The " + (scan.label ? "label" : "receipt") + " doesn't say how much is in it. Pick the size to save the price.";
    const pack = k.size + " " + k.unit;
    if (k.why === "usual") return "Is it " + pack + "? The " + (scan.label ? "label" : "receipt") + " doesn't say. Pick the size to save the price.";
    if (k.why === "moved") return "Is it still " + pack + "? The price is quite different from last time.";
    return "Is it " + pack + "? It could be another size.";
  }
  // why a line's price isn't saved on its own, in a few words
  function scWhyNot(r) {
    const p = scProduct(r),
      sid = scStore(),
      a = scAdvice(r),
      k = a?.k;
    if (r.meat && !p) return "which meat it is isn't clear";
    if (!p && r.pid !== "new") {
      const like = products.find((x) => x.id === r.maybe)?.name || (r.nu?.known ? r.nu.name : "");
      return like ? "it may be " + like + ", but that isn't certain" : "the product isn't clear";
    }
    if (!k) return "no price to save";
    if (meatOnly(p || { name: scNewName(r), category: scGuess(r).c || "" }) && !halalAt(sid)) return "meat is only compared at " + halalNames();
    if (k.why === "odd") return "an unusual price for it";
    if (!k.sure) return "the receipt doesn't say the size";
    if (r.qtyGuess) return "how many you bought isn't clear";
    if (k.cur && dayOf(k.cur) > scan.date) return "your Price list has a newer price";
    if (k.saved != null && k.price < k.saved) return "lower than your " + money(k.saved) + ", it may be a sale";
    return "it needs a check";
  }
  const scSaves = (r) => {
    const a = scAdvice(r);
    return a?.text && !a.same ? (r.save ?? a.tick) : false;
  };
  // the list line a row ticks: the one planned at this store when a product is on the list twice
  function scLines() {
    const plan = optimize().best?.lines || [],
      out = new Map();
    for (const r of scan.rows) {
      const p = scProduct(r);
      if (!p || (+r.paid || 0) < 0) continue;
      const its = list.items.filter((i) => i.id === p.id);
      if (!its.length) continue;
      const at = (i) => plan.find((l) => l && l.k === lk(i))?.s;
      const it = its.find((i) => at(i) === scan.store) || its[0],
        k = lk(it);
      out.set(k, { it, p, paid: r2((out.get(k)?.paid || 0) + (+r.paid || 0)) });
    }
    return out;
  }
  // ticked at this store, but not on the receipt
  function scExtraTicks(lines) {
    return (optimize().best?.lines || []).filter((l) => l && l.s === scan.store && shop.checked[l.k] && !lines.has(l.k));
  }
  // an older receipt leaves today's list alone unless you say so: last week's milk isn't the milk you need now.
  // In store, yesterday's still counts (you scan it the morning after)
  const scTake = () => scan.take ?? (!!scan.date && ageDays(scan.date + "T23:59:59") < (scan.from === "shop" ? 1 : 0));
  // what it comes in: picked on this screen, else the product's own, else the usual one
  const scCont = (r) => r.cont ?? contOf(scProduct(r) || { name: scNewName(r), category: scGuess(r).c || "", unit: scGuess(r).u });
  const scSum = () => R.check(scan.rows.reduce((a, r) => a + (+r.paid || 0), 0), +scan.tax || 0, scan.total === "" || scan.total == null ? null : +scan.total);
  const scAmount = () => (+scan.total > 0 ? r2(+scan.total) : scSum().sum);
  const scDup = () => (scan.date && scAmount() > 0 && scan.store ? R.findDuplicate({ store: scan.store, date: scan.date, total: scAmount() }, budget.trips) : null);

  // ---- screens ----
  function scShow(title, html) {
    $("#scT").textContent = title;
    $("#scBody").innerHTML = html;
    $("#scan").scrollTop = 0;
    $("#scT").focus({ preventScroll: true });
  }
  const SC_PICK =
    '<div class="row"><button type="button" class="pri" data-sc="cam">Take a photo</button><button type="button" data-sc="gal">Pick a photo</button></div>';
  function scStart(from) {
    if (from === "label") return labStart();
    scDrop();
    scan = { from, photo: null };
    scShow(
      "Scan receipt",
      '<p class="sm mut">Lay the receipt flat, fill the picture with it and keep the print sharp. For a long one, hold the phone higher so all of it fits.</p>' +
        SC_PICK +
        '<label class="chk"><input type="checkbox" id="scAuto"' + (settings.scanAsk ? "" : " checked") + " /> <span>Save without asking when everything on the receipt adds up</span></label>" +
        '<p class="sm mut">The photo is read on this device. It isn\'t sent anywhere or saved. The first scan downloads the reader (about 7 MB).</p><p><button type="button" class="linkb" data-sc="type">Type it in instead</button></p>',
    );
    if (!$("#scan").open) $("#scan").showModal();
  }
  // forget the photo and everything read from it
  function scDrop() {
    window.GrocialReader?.stop();
    if (scan?.photo) URL.revokeObjectURL(scan.photo);
    scan = null;
  }
  // ---- saving on its own ----
  // A receipt that proves itself is saved without a review, with Undo: the store is one of yours, the date and the
  // total are printed, the items add up to it, and so does the count of items when the receipt prints one. Anything
  // else is shown first, with the reason. settings.scanAsk = always show it first
  function scDoubt(got) {
    const n = got.items.reduce((a, x) => a + (x.unit === "lb" || x.qty % 1 ? 1 : x.qty), 0);
    if (settings.scanAsk) return "";
    if (!scStore()) return "the store isn't one of yours yet";
    if (scan.noDate) return "the date couldn't be read";
    if (got.total == null || got.guessed) return "the total couldn't be read";
    if (got.diff == null || Math.abs(got.diff) >= 0.005) return "the items don't add up to the total";
    if (got.sold != null && got.sold !== n) return "the receipt says it has " + plural(got.sold, "item") + ", and " + n + (n === 1 ? " was" : " were") + " read";
    if (got.sold == null && got.items.some((x) => x.unsure)) return "a line was hard to read";
    if (scDup()) return "this trip may already be in your budget";
    return null;
  }
  // what a save can change, to put it back
  const scSnap = (got) => ({
    got,
    products: new Map(products.map((p) => [p.id, JSON.stringify(p)])),
    trips: JSON.stringify(budget.trips),
    list: JSON.stringify(list.items),
    shop: JSON.stringify(shop),
    names: settings.scanNames,
    sizes: settings.scanSizes,
  });
  async function scUndo(was) {
    for (const p of products.filter((p) => was.ids.has(p.id))) {
      const old = was.products.get(p.id);
      if (!old) await delProduct(p.id);
      else if (old !== JSON.stringify(p)) await putProduct(JSON.parse(old));
    }
    if (db) products = products.filter((p) => !was.ids.has(p.id)).concat([...was.ids].filter((id) => was.products.has(id)).map((id) => JSON.parse(was.products.get(id))));
    budget.trips = JSON.parse(was.trips);
    list.items = JSON.parse(was.list);
    for (const k of Object.keys(shop)) delete shop[k];
    Object.assign(shop, JSON.parse(was.shop));
    for (const [k, v] of [["scanNames", was.names], ["scanSizes", was.sizes]]) v ? (settings[k] = v) : delete settings[k];
    saveSettings();
    saveState("budget");
    saveState("shop");
    renderList();
    saveList();
    renderAll();
  }
  async function scRead(file) {
    if (!scan) return;
    if (scan.label) return labRead(file);
    const me = scan;
    if (me.photo) URL.revokeObjectURL(me.photo);
    me.photo = URL.createObjectURL(file);
    scShow("Reading your receipt…", '<progress id="scBar" max="1" value="0" aria-label="Reading"></progress><p class="sm mut">This takes a few seconds, longer the first time or for a creased receipt.</p><p><button type="button" class="ghost" data-sc="stop">Stop</button></p>');
    let got = null;
    const guide = scLoadGuide();
    try {
      const parse = (rs) => R.bestOf(rs, { stores: [...STORES, ...storeList.filter((s) => !STORES.includes(s))], today: today() });
      const adds = (r) => r.items.length > 0 && !r.guessed && r.diff != null && Math.abs(r.diff) < 0.005;
      const { readings } = await window.GrocialReader.read(file, (v) => scan === me && $("#scBar") && ($("#scBar").value = v), (rs) => adds(parse(rs)));
      got = parse(readings);
    } catch (e) {
      if (scan !== me || e?.name === "AbortError") return;
    }
    await Promise.race([guide, new Promise((ok) => setTimeout(ok, 1500))]);
    if (scan !== me) return;
    if (!got?.items.length)
      return scShow(
        "Couldn't read this receipt",
        '<p>No prices could be read from this photo. Try again with more light and the receipt flat, or type it in with the photo beside you. Nothing has been saved.</p><img class="scphoto" alt="Your receipt photo" src="' +
          me.photo +
          '" />' +
          SC_PICK +
          '<p><button type="button" data-sc="type">Type it in</button></p>',
      );
    scReview(got);
    const doubt = scDoubt(got);
    if (doubt === null) return scSave(scSnap(got));
    if (doubt) $("#scBody").insertAdjacentHTML("afterbegin", '<p class="warn" id="scWhy"><strong>Not saved yet:</strong> ' + esc(doubt) + ".</p>");
  }
  function scReview(got) {
    Object.assign(scan, {
      typed: !got,
      store: STORES.some((s) => s.id === got?.store) ? got.store : "",
      adding: null,
      // "Is this a new store?": open with the name on the receipt when it's none of your stores
      ask: !!got && !STORES.some((s) => s.id === got.store),
      askName: (got?.store ? storeName(got.store) : got?.storeName) || "",
      date: got?.date || today(),
      noDate: !!got && !got.date,
      total: got?.total ?? "",
      guess: got?.guessed ? got.total : null, // the total, when it was worked out and not read
      tax: got?.tax || "",
      rows: (got?.items || []).map((x) => ({ name: x.name, read: x.name, code: x.code, paid: x.paid, off: x.off, qty: x.qty, unit: x.unit, qtyGuess: x.qtyGuess, unsure: x.unsure })),
      log: true,
      dup: "skip",
      take: null, // take the bought items off the list (or tick them): null = not touched
      keep: {}, // ticked but not on the receipt: false = untick
    });
    if (!got) scan.rows.push(scBlank());
    scan.rows.forEach(scMatch);
    scShow(
      got ? "Check your receipt" : "Type in your receipt",
      (got ? '<p class="sm mut">Yellow lines were hard to read. Fix a name or price, or remove a line. Nothing is saved until you tap Save.</p>' : "") +
        (scan.photo ? '<details><summary>Show the photo</summary><img class="scphoto" alt="Your receipt photo" src="' + scan.photo + '" /></details>' : "") +
        '<div class="row"><div' +
        (got && !scan.store ? ' class="unsure"' : "") +
        '><label for="scStore">Store</label><select id="scStore">' +
        scStoreOptions() +
        "</select></div><div" +
        (scan.noDate ? ' class="unsure"' : "") +
        '><label for="scDate">Date</label><input id="scDate" type="date" max="' +
        today() +
        '" value="' +
        scan.date +
        '" /></div></div><div id="scNew">' +
        scNewStore() +
        '</div><h3>Items</h3><ul class="scrows" id="scRows">' +
        scan.rows.map(scRow).join("") +
        '</ul><p><button type="button" class="linkb" data-sc="add">+ Add a line</button></p><ul class="sctot"><li><span>Items</span><span class="num" id="scItems"></span></li><li><label for="scTax">Tax $</label><input id="scTax" type="number" min="0" step="0.01" inputmode="decimal" value="' +
        (scan.tax === "" ? "" : (+scan.tax).toFixed(2)) +
        '" /></li><li' +
        (got && got.total == null ? ' class="unsure"' : "") +
        '><label for="scTotal"><strong>Total on the receipt $</strong></label><input id="scTotal" type="number" min="0" step="0.01" inputmode="decimal" value="' +
        (scan.total === "" ? "" : (+scan.total).toFixed(2)) +
        '" /></li></ul><div id="scSums" aria-live="polite"></div><div id="scOpts"></div><p class="msg" id="scMsg" role="status"></p><div class="row scsave"><button type="button" class="pri" data-sc="save">Save</button><button type="button" class="ghost nf" data-sc="close">Cancel</button></div>',
    );
    scSide();
  }
  // ---- shelf labels ----
  // Scan label (In store and Price list tabs): one label, any store. The same dialog, row and Save as a receipt, with
  // one line and no trip, so names, varieties and sizes you fix here are known on receipts too, and the other way round
  let labAt = ""; // the store of the last label, for the next one
  function labStart() {
    scDrop();
    const planned = Object.entries(Object.groupBy?.(optimize().best?.lines.filter((l) => l && !shop.checked[l.k]) || [], (l) => l.s) || {}).sort((a, b) => b[1].length - a[1].length)[0]?.[0];
    const store = [labAt, planned].find((id) => STORES.some((s) => s.id === id)) || "";
    scan = { from: "label", label: true, store, photo: null, rows: [] };
    scShow(
      "Scan a shelf label",
      '<p class="sm mut">Hold the phone straight in front of one label and fill the picture with it. Its name, price and size are read.</p><label for="scStore">Which store are you in?</label><select id="scStore">' +
        scStoreOptions(true) +
        "</select>" +
        SC_PICK +
        '<p class="sm mut">The photo is read on this device. It isn\'t sent anywhere or saved. The first scan downloads the reader (about 7 MB).</p>',
    );
    if (!$("#scan").open) $("#scan").showModal();
  }
  async function labRead(file) {
    const me = scan;
    if (me.photo) URL.revokeObjectURL(me.photo);
    me.photo = URL.createObjectURL(file);
    scShow("Reading the label…", '<progress id="scBar" max="1" value="0" aria-label="Reading"></progress><p class="sm mut">This takes a few seconds, longer the first time.</p><p><button type="button" class="ghost" data-sc="stop">Stop</button></p>');
    let got = null;
    const guide = scLoadGuide();
    try {
      got = window.GrocialLabel.parseLabel(await window.GrocialReader.readLabel(file, (v) => scan === me && $("#scBar") && ($("#scBar").value = v)), R);
    } catch (e) {
      if (scan !== me || e?.name === "AbortError") return;
    }
    await Promise.race([guide, new Promise((ok) => setTimeout(ok, 1500))]);
    if (scan !== me) return;
    if (!got)
      return scShow(
        "Couldn't read this label",
        '<p>No price could be read from this photo. Go closer, hold the phone straight and avoid glare. Nothing has been saved.</p><img class="scphoto" alt="Your label photo" src="' + me.photo + '" />' + SC_PICK,
      );
    labReview(got);
  }
  function labReview(got) {
    const price = got.price ?? "";
    Object.assign(scan, {
      adding: null,
      ask: false,
      askName: "",
      date: today(),
      total: "",
      tax: "",
      log: false,
      take: false,
      keep: {},
      dup: "skip",
      rows: [{ name: got.name, read: got.name, code: got.code, paid: price, off: got.regular > price ? r2(got.regular - price) : 0, qty: 1, unit: "each", unsure: got.unsure || got.price == null, lab: { size: got.size, unit: got.unit } }],
    });
    scMatch(scan.rows[0]);
    scShow(
      "Check the label",
      '<p class="sm mut">' +
        (scan.rows[0].unsure ? "<strong>This one was hard to read.</strong> Compare the price and the size with the label." : "Compare it with the label, then save.") +
        '</p><img class="scphoto lab" alt="Your label photo" src="' +
        scan.photo +
        '" /><label for="scStore">Store</label><select id="scStore">' +
        scStoreOptions() +
        '</select><div id="scNew">' +
        scNewStore() +
        '</div><p class="sm mut lablab" aria-hidden="true"><span>Name on the label</span><span>Price $</span></p><ul class="scrows lab" id="scRows">' +
        scan.rows.map(scRow).join("") +
        '</ul><p class="msg" id="scMsg" role="status"></p><div class="row scsave"><button type="button" class="pri" data-sc="save">Save</button><button type="button" class="ghost nf" data-sc="again">Scan again</button></div>',
    );
  }
  const scStoreOptions = (mine) =>
    '<option value="">Pick the store</option>' +
    [...STORES, ...(scan.adding ? [scan.adding] : [])]
      .map((s) => '<option value="' + s.id + '"' + (s.id === scan.store ? " selected" : "") + ">" + esc(s.n) + (s === scan.adding ? " (new)" : "") + "</option>")
      .join("") +
    '<option value="other"' +
    (scan.store === "other" ? " selected" : "") +
    (scan.label ? ' hidden' : "") +
    ">Other store</option>" + (mine ? "" : '<option value="new">+ Add a new store</option>');
  // under the store: the question, or what Save will do about it
  function scNewStore() {
    const a = scan.adding;
    if (a && scan.store === a.id)
      return '<p class="sm">' + (a.s ? esc(a.n) + " will be compared again when you save." : esc(a.n) + " will be added to your stores when you save.") + "</p>";
    if (!scan.ask) return "";
    const name = scan.askName,
      old = storeList.find((s) => storeKey(s.n) === storeKey(name));
    const q = !name
      ? "<strong>Is this a new store?</strong> Type its name to add it, or pick one of your stores above."
      : old
        ? "<strong>Use " + esc(old.n) + " again?</strong> It's in your stores, but " + (old.archived ? "archived." : "not compared.")
        : "<strong>Is " + esc(name) + " a new store?</strong> It isn't in your stores. Fix the name if it's wrong.";
    return (
      '<div class="scnew"><p>' +
      q +
      '</p><label for="scNewName">Store name</label><input id="scNewName" maxlength="40" value="' +
      esc(name) +
      '" /><div class="row"><button type="button" data-sc="addstore">' +
      (old ? "Yes, use it" : "Yes, add it") +
      '</button><button type="button" class="ghost" data-sc="nostore">No</button></div><p class="msg" id="scNewMsg" role="status"></p></div>'
    );
  }
  // the store changed: the picker, the question and every price line follow
  function scStoreDraw() {
    $("#scStore").innerHTML = scStoreOptions();
    $("#scStore").parentElement.classList.toggle("unsure", !scan.store && !scan.typed);
    $("#scNew").innerHTML = scNewStore();
    document.querySelectorAll("#scRows .scrow").forEach((li) => (li.querySelector(".scmore").innerHTML = scMore(scan.rows[+li.dataset.i])));
    scSide();
  }
  function scAddStore() {
    const n = $("#scNewName").value.trim().replace(/\s+/g, " "),
      old = n && storeList.find((s) => storeKey(s.n) === storeKey(n)),
      bad = old ? "" : nameProblem(n);
    if (bad) return ($("#scNewMsg").textContent = bad), $("#scNewName").focus();
    if (old && STORES.includes(old)) scan.store = old.id; // it was one of yours all along
    else {
      scan.adding = old ? { id: old.id, n: old.n, s: old } : { id: newStoreId(n), n, c: nextColor(storeList) };
      scan.store = scan.adding.id;
    }
    scan.ask = false;
    scStoreDraw();
    $("#scStore").focus();
  }
  const scBlank = () => ({ name: "", paid: "", off: 0, qty: 1, unit: "each", unsure: false });
  function scRow(r, i) {
    return (
      '<li class="scrow' +
      (r.unsure ? " unsure" : "") +
      '" data-i="' +
      i +
      '"><div class="scmain"><input data-f="name" aria-label="Item ' +
      (i + 1) +
      '" value="' +
      esc(r.name) +
      '" maxlength="80" /><input data-f="paid" aria-label="Price paid for item ' +
      (i + 1) +
      '" type="number" step="0.01" inputmode="decimal" value="' +
      (r.paid === "" ? "" : (+r.paid).toFixed(2)) +
      '" /><button type="button" class="x" data-sc="del" aria-label="Remove item ' +
      (i + 1) +
      '">✕</button></div><div class="scqty"><label>Qty <input data-f="qty" type="number" min="0" step="any" inputmode="decimal" aria-label="Quantity of item ' +
      (i + 1) +
      '" value="' +
      esc(r.qty) +
      '" /></label><span class="mut">' +
      scEach(r) +
      '</span></div><div class="scmore">' +
      scMore(r) +
      "</div></li>"
    );
  }
  const SC_NONE = "Not in my Price list",
    SC_NEW = "+ Add as a new product";
  // the product picker under a row: a search box, the two choices that aren't products, then the closest matches and
  // the whole Price list, or what the typed words find
  function scFindList(r, q) {
    const opt = (id, name, cls = "") =>
      '<li role="option" id="scf-' + esc(id || "none") + '" data-pick="' + esc(id) + '" aria-selected="' + ((r.pid || "") === id) + '"' + (cls && ' class="' + cls + '"') + "><span>" + name + "</span></li>";
    const head = (t) => '<li role="presentation" class="sch">' + t + "</li>";
    const byId = (id) => products.find((p) => p.id === id);
    const row = (p) => opt(p.id, q ? markWords(p.name + (!nameHas(p, q) && varsFor(p, q)[0] ? " (" + varsFor(p, q)[0].lab + ")" : ""), q) : esc(p.name));
    let list;
    if (q) {
      const hits = matchProducts(q, 30);
      list = hits.length ? hits : R.closest(q, products.map(scNamed)).map(byId);
      list = list.length ? head(hits.length ? "Found" : "Closest to what you typed") + list.map(row).join("") : head("No product by that name in your Price list");
    } else {
      const near = [...new Set([r.pid, r.maybe, ...R.closest(r.name, products.map(scNamed))])].map(byId).filter(Boolean).slice(0, 5),
        rest = products.filter((p) => !near.includes(p)).sort((x, y) => x.name.localeCompare(y.name));
      list = (near.length ? head("Closest matches") + near.map(row).join("") : "") + (rest.length ? head(near.length ? "Everything else, A to Z" : "Your products, A to Z") + rest.map(row).join("") : "");
    }
    return '<ul role="presentation" class="scfix">' + opt("", SC_NONE) + opt("new", SC_NEW) + '</ul><ul role="presentation" class="scall">' + list + "</ul>";
  }
  const SC_MEATS = [["Chicken", "Chicken"], ["Beef", "Beef"], ["Goat", "Goat (mutton)"], ["Lamb", "Lamb"]]; // else it's picked from the Price list
  // next to the Qty: what one costs, before a discount. Weighed items show their pounds
  function scEach(r) {
    const each = scPack(r).price;
    if (r.unit === "lb") return "lb" + (each > 0 ? " · " + money(each) + " per lb" : "");
    return scQty(r) !== 1 && each > 0 ? money(each) + " each" : "";
  }
  function scMore(r) {
    const p = scProduct(r),
      a = scAdvice(r),
      on = p && list.items.some((x) => x.id === p.id);
    const bits = [];
    if (r.qtyGuess) bits.push("Did you buy " + fmtQty(r.qty) + "? Check the Qty");
    if (r.off > 0) bits.push(scan.label ? "on sale, usually " + money(r2(+r.paid + r.off)) : money(r.off) + " off");
    if (on) bits.push("on your list");
    if (p && r.known && !r.picked) bits.push("you picked this last time");
    let h =
      '<span class="mut" aria-hidden="true">In my Price list</span><button type="button" class="scpid" data-sc="find" data-f="pid" aria-expanded="false" aria-label="Product in your Price list: ' +
      esc(p ? p.name : r.pid === "new" ? SC_NEW : SC_NONE) +
      '" value="' +
      esc(r.pid || "") +
      '"><span>' +
      esc(p ? p.name : r.pid === "new" ? SC_NEW : SC_NONE) +
      '</span></button>';
    if (r.pid === "new")
      h +=
        '<div class="scnew"><label>Name<input data-f="nuName" type="text" autocomplete="off" value="' + esc(scNewName(r)) + '" /></label><label>Variety <span class="mut">(optional)</span><input data-f="kind" type="text" autocomplete="off" value="' + esc(scKind(r)) + '" /></label></div>';
    else if (p && scKind(r)) bits.push("variety: " + scKind(r));
    const maybe = !r.pid && r.maybe && products.find((x) => x.id === r.maybe);
    if (r.meat && !r.pid && !r.picked) h += '<p class="scmeat">Which meat is it? ' + SC_MEATS.map(([n, t]) => '<button type="button" class="linkb" data-sc="meat" data-meat="' + n + '">' + t + "</button>").join(" ") + "</p>";
    else if (maybe) h += '<p>Is this ' + esc(maybe.name) + '? <button type="button" class="linkb" data-sc="yes">Yes</button>' + (scan.label ? ' <button type="button" class="linkb" data-sc="addnew">No, add as ' + esc(scNewName(r)) + "</button>" : "") + "</p>";
    else if (!r.pid && !r.known && !r.picked && r.name.trim() && +r.paid > 0) h += '<p>' + (scan.label ? "Is it a new product?" : "First time buying it?") + ' <button type="button" class="linkb" data-sc="addnew">Add as ' + esc(scNewName(r)) + "</button></p>";
    if (bits.length) h += '<p class="mut">' + esc(bits.join(" · ")) + "</p>";
    if (a?.same) h += '<p class="mut">' + esc(a.text) + "</p>";
    else if (a?.text) {
      const yes = scSaves(r);
      h += '<label class="chk"><input type="checkbox" data-f="save"' + (yes ? " checked" : "") + " /> <span>Save this price to my Price list. <span class=\"mut\">" + esc(a.text) + "</span></span></label>";
      if (yes || !a.k.sure || a.k.why || a.k.picks.length)
        h +=
          (scAsk(r, a.k) ? '<p class="scask">' + esc(scAsk(r, a.k)) + "</p>" : "") +
          (a.k.picks.length
            ? '<div class="scpick" role="group" aria-label="Pack size">' +
              a.k.picks.map((e) => '<button type="button" data-sc="size" data-size="' + e.size + '" data-su="' + esc(e.unit) + '" aria-pressed="' + (r.size != null && +r.size === e.size && r.su === e.unit) + '">' + esc(e.size + " " + e.unit) + "</button>").join("") +
              '</div><p class="mut">Or type another size:</p>'
            : "") +
          '<div class="scsize"><span>' +
          money(a.k.price) +
          ' for</span><input data-f="size" type="number" min="0" step="any" inputmode="decimal" aria-label="Pack size" placeholder="size" value="' +
          esc(a.k.size) +
          '" /><select data-f="su" aria-label="Pack unit">' +
          SIZE[dim(a.k.cmp)].map((u) => "<option" + (u[0] === a.k.unit ? " selected" : "") + ">" + esc(u[0]) + "</option>").join("") +
          "</select>" +
          (String(a.k.cmp).startsWith("box") ? "" : '<select data-f="cont" aria-label="Comes in">' + [...(scCont(r) ? [] : [""]), ...CONTS].map((c) => '<option value="' + c + '"' + (c === (scCont(r) || "") ? " selected" : "") + ">" + (c || "loose") + "</option>").join("") + "</select>") +
          '<span class="mut">' +
          (a.k.rate > 0 && !(+a.k.size === 1 && a.k.unit === natU(a.k.cmp)) ? esc(rmoney(a.k.rate) + " per " + UL[a.k.cmp]) : "") +
          "</span></div>";
    }
    return h;
  }
  // everything that follows from the rows: the sum check, the budget, the list. Never holds a field being typed in.
  function scSide() {
    if (scan.label) return; // no trip, so nothing adds up or gets logged
    const s = scSum(),
      amount = scAmount();
    $("#scItems").textContent = money(r2(s.sum - (+scan.tax || 0)));
    $("#scSums").innerHTML =
      s.diff == null
        ? '<p class="warn">The total wasn\'t found, so the sum of the items is used: ' + money(s.sum) + ".</p>"
        : Math.abs(s.diff) < 0.005
          ? scan.guess === +scan.total
            ? '<p class="warn">The word "total" couldn\'t be read. ' + money(s.sum) + " is used because the lines above it add up to it. Check it against your receipt.</p>"
            : '<p class="scok">✓ The items add up to the total.</p>'
          : '<p class="warn">The items add up to ' +
            money(s.sum) +
            ", but the receipt says " +
            money(+scan.total) +
            ". " +
            (s.diff > 0 ? "A line may be missing" : "A price may be too high, or a discount is missing") +
            " (" +
            money(Math.abs(s.diff)) +
            "). You can still save: the budget uses the receipt's total.</p>";
    const lines = scLines(),
      dup = scan.log ? scDup() : null,
      m = scan.date.slice(0, 7),
      n = lines.size,
      take = scTake(),
      ticks = scan.store ? scExtraTicks(lines) : [];
    let h = '<label class="chk"><input type="checkbox" data-o="log"' + (scan.log ? " checked" : "") + " /> <span>Also log to budget";
    if (scan.log && amount > 0 && scan.date) {
      const before = spentIn(m),
        after = r2(before + (dup ? (scan.dup === "skip" ? 0 : scan.dup === "replace" ? amount - dup.amount : amount) : amount));
      h += ' <span class="mut">' + monthName(m) + ": " + money(before) + " → " + money(after) + (budget.monthly ? " of " + money(budget.monthly) : "") + "</span>";
    }
    h += "</span></label>";
    if (dup) {
      const opt = (v, t) => '<label class="chk"><input type="radio" name="scdup" value="' + v + '"' + (scan.dup === v ? " checked" : "") + " /> <span>" + t + "</span></label>";
      h +=
        '<div class="warn"><strong>This looks like a trip you already logged:</strong> ' +
        esc(storeName(dup.store)) +
        ", " +
        esc(fmtWhen(dup.date)) +
        ", " +
        money(dup.amount) +
        "." +
        opt("skip", "Don't log it again") +
        opt("replace", "Replace the old one with this receipt") +
        opt("both", "Log it anyway: it's another trip") +
        "</div>";
    }
    if (n)
      h +=
        '<label class="chk"><input type="checkbox" data-o="take"' +
        (take ? " checked" : "") +
        " /> <span>" +
        (scan.log ? "Take " + (n === 1 ? "the item" : "the " + n + " items") + " I bought off my shopping list" : "Tick the " + plural(n, "item") + " I bought on my shopping list") +
        ' <span class="mut">' +
        esc([...lines.values()].map((x) => x.p.name).join(", ")) +
        "</span></span></label>";
    if (ticks.length && take)
      h +=
        '<div class="warn"><strong>You ticked ' +
        (ticks.length === 1 ? "this, but it isn't" : "these, but they aren't") +
        " on the receipt.</strong> Untick what you didn't buy." +
        ticks
          .map((l) => '<label class="chk"><input type="checkbox" data-keep="' + esc(l.k) + '"' + (scan.keep[l.k] === false ? "" : " checked") + " /> <span>" + esc(l.p.name) + "</span></label>")
          .join("") +
        "</div>";
    $("#scOpts").innerHTML = h;
  }

  // ---- saving ----
  // a row's price in its product: replaces your price for the same pack, else becomes another pack size.
  // Returns false when there was nothing to save
  async function scSavePrice(r) {
    let k = scPack(r);
    const sid = scStore(),
      kind = scKind(r); // before the product changes below
    let p = scProduct(r);
    if (!p) {
      p = findProduct(scNewName(r));
      if (p) {
        // "Add as a new product", but it exists: the same item was on a line above, or it was in the Price list all along
        r.pid = p.id;
        r.kind = kind;
        r.added = true;
        if (factor(p.unit, k.unit) != null) [r.size, r.su] = [k.size, k.unit];
        k = scPack(r);
        if (!(+k.size > 0)) return false;
      } else {
        const g = scGuess(r);
        p = { id: uid("p"), name: scNewName(r), category: g.c || "Miscellaneous", unit: k.cmp, prices: {}, updated: today() };
        r.pid = p.id;
        r.added = true; // remembered: the next receipt fills it in
      }
    }
    if (k.saved === k.price) return false; // the line above was the same item at the same price
    const old = products.find((x) => x.id === p.id) || null,
      f = JSON.parse(JSON.stringify(p)),
      nu = { price: k.price, size: +k.size, unit: k.unit, src: "manual", at: scan.date, fresh: true, ...(kind || k.cur?.label ? { label: kind || k.cur.label } : {}) };
    f.prices = f.prices || {};
    const own = [p.prices?.[sid], ...(Array.isArray(p.more?.[sid]) ? p.more[sid] : [])],
      i = k.cur ? own.indexOf(k.cur) : -1;
    if (i === 0 || !f.prices[sid]) f.prices[sid] = nu;
    else if (i > 0) f.more[sid][i - 1] = nu;
    else (f.more = f.more || {})[sid] = [...(Array.isArray(f.more[sid]) ? f.more[sid] : []), nu];
    f.hist = logPrices(old, f);
    // an older receipt's price is from that day, not from now
    if (scan.date < today()) {
      nu.ts = scan.date + "T12:00:00.000Z";
      if (f.hist[sid]?.length) {
        f.hist[sid].at(-1).ts = nu.ts;
        f.hist[sid].sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
      }
    }
    f.updated = today();
    delete f.fromCommunity;
    if (r.cont) f.cont = r.cont;
    pSaved.add(f.id);
    await putProduct(f);
    // Claude's db answers a moment later: the next row of the same product must build on this one
    if (db) products = [...products.filter((x) => x.id !== f.id), f];
  }
  // the price is what it was: it's from the receipt's day now, unless it was already newer
  async function scSeen(p, cur) {
    const sid = scStore(),
      i = [p.prices?.[sid], ...(Array.isArray(p.more?.[sid]) ? p.more[sid] : [])].indexOf(cur);
    if (i < 0 || dayOf(cur) >= scan.date) return false;
    const f = JSON.parse(JSON.stringify(p)),
      e = i ? f.more[sid][i - 1] : f.prices[sid];
    Object.assign(e, { src: "manual", at: scan.date, ts: scan.date < today() ? scan.date + "T12:00:00.000Z" : new Date().toISOString() });
    f.updated = today();
    await putProduct(f);
    if (db) products = [...products.filter((x) => x.id !== f.id), f];
    return true;
  }
  // auto: the snapshot to go back to, when the receipt saves itself
  async function scSave(auto) {
    const say = (t, el) => (($("#scMsg").textContent = t), el?.focus());
    scan.rows = scan.rows.filter((r) => r.name.trim() || +r.paid);
    const me = scan,
      saves = me.rows.filter(scSaves),
      sames = me.rows.filter((r) => scAdvice(r)?.same),
      amount = scAmount();
    $("#scRows").innerHTML = me.rows.map(scRow).join("");
    scSide();
    if (me.label && !(+me.rows[0]?.paid > 0)) return say("Enter the price on the label.", $('#scRows [data-f="paid"]'));
    if (!me.store) return me.ask ? say("Pick the store, or add it as a new one.", $("#scNewName")) : say("Pick the store.", $("#scStore"));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(me.date) || me.date > today()) return say("Pick the date on the receipt.", $("#scDate"));
    const at = (r, f) => $('#scRows [data-i="' + me.rows.indexOf(r) + '"] [data-f="' + f + '"]');
    const bad = me.rows.find((r) => !isFinite(+r.paid) || r.paid === "");
    if (bad) return say("Enter a price for " + (bad.name || "this line") + ", or remove the line.", at(bad, "paid"));
    if (me.log && !(amount > 0)) return say("Enter the total.", $("#scTotal"));
    const noSize = saves.find((r) => !(+scPack(r).size > 0));
    if (noSize) return say("Enter the pack size for " + noSize.name + ", or untick its price.", at(noSize, "size"));
    const noName = saves.find((r) => !r.name.trim());
    if (noName) return say("Enter a name for this line.", at(noName, "name"));
    const adding = me.adding?.id === me.store ? me.adding : null;
    if (me.label && !saves.length && !sames.length) {
      const r = me.rows[0];
      return say(r?.meat ? "Pick which meat it is." : r && !r.pid ? "Say which product it is first." : "Nothing is ticked to save.");
    }
    if (!me.log && !saves.length && !scLines().size && !adding) return say("Nothing is ticked to save.");
    // the lines that only go to the budget, each with the reason
    const left = me.rows.filter((r) => (+r.paid || 0) > 0 && !saves.includes(r) && !sames.includes(r)).map((r) => [(scProduct(r)?.name || (r.pid === "new" ? scNewName(r) : r.name)) + ", " + money(+r.paid), scWhyNot(r)]);
    const btn = $('[data-sc="save"]');
    if (btn.disabled) return;
    btn.disabled = true;

    const done = [];
    const lines = scLines(),
      take = scTake(),
      drop = take ? scExtraTicks(lines).filter((l) => me.keep[l.k] === false) : [],
      dup = me.log ? scDup() : null;
    // first the store, so its prices and the trip have one to belong to
    if (adding) {
      if (adding.s) {
        const s = storeById(adding.id);
        delete s.archived;
        delete s.on;
      } else storeList.push({ id: adding.id, n: adding.n, c: adding.c });
      saveStores();
      done.push(adding.n + (adding.s ? " is compared again." : " added to your stores."));
    }
    let saved = 0;
    const named = []; // each saved price by name, so a wrong one is seen without opening the receipt
    const sizes = [...sames, ...saves.filter((r) => scPack(r).sure || r.save)].map((r) => ({ r, k: scPack(r) })).filter((x) => +x.k.size > 0);
    for (const r of saves) {
      try {
        const k = scPack(r),
          kind = scKind(r),
          name = scProduct(r)?.name || scNewName(r);
        if ((await scSavePrice(r)) !== false) {
          saved++;
          named.push([name + (kind ? " (" + kind + ")" : ""), +k.size === 1 && /^(each|box)/.test(k.unit) ? k.unit : +k.size + " " + k.unit, money(k.price)].join(", "));
        }
      } catch (e) {
        err(e);
      }
    }
    let seen = 0;
    for (const r of sames) {
      try {
        const { cur } = scPack(r);
        if (cur && (await scSeen(scProduct(r), cur))) seen++;
      } catch (e) {
        err(e);
      }
    }
    scLearn(me.rows);
    scLearnSizes(sizes);
    if (saved) done.push([plural(saved, "price") + " saved to your Price list:", named]);
    if (seen) done.push(plural(seen, "price") + " unchanged, now dated " + (me.date === today() ? "today" : fmtWhen(me.date)) + ".");
    if (me.log && dup && me.dup === "skip") done.push("The trip was already in your budget, so it wasn't logged again.");
    else if (me.log) {
      const items = me.rows.map((r) => {
        const p = scProduct(r);
        return { n: p?.name || (r.pid === "new" && scNewName(r)) || r.name.trim() || "Item", c: p?.category || scGuess(r).c || "Other", a: r2(+r.paid) };
      });
      if (+me.tax) items.push({ n: "Tax", c: "Tax", a: r2(+me.tax) });
      // the entries of a trip always add up to its amount
      const gap = r2(amount - items.reduce((a, x) => a + x.a, 0));
      if (gap) items.push({ n: "Not read from the receipt", c: "Other", a: gap });
      const cats = {};
      for (const x of items) if (x.a) cats[x.c] = r2((cats[x.c] || 0) + x.a);
      const old = dup && me.dup === "replace" ? dup : null,
        trip = { id: old?.id || uid("t"), date: me.date, store: me.store, amount, note: old?.note || "From a receipt", cats, items: items.filter((x) => x.a) };
      budget.trips = old ? budget.trips.map((t) => (t === old || t.id === old.id ? trip : t)) : [...budget.trips, trip];
      bMonth = me.date.slice(0, 7);
      saveState("budget");
      done.push(money(amount) + " at " + storeName(me.store) + (old ? " replaced the old trip in" : " logged to") + " your " + monthName(bMonth) + " budget.");
    }
    if (take && (lines.size || drop.length)) {
      for (const l of drop) (delete shop.checked[l.k], delete shop.paid[l.k]);
      if (me.log) {
        // bought and logged: off the list, so Done shopping can't log them again
        list.items = list.items.filter((i) => !lines.has(lk(i)));
        delete shop.off[me.store];
        if (lines.size) done.push(plural(lines.size, "item") + " taken off your shopping list.");
      } else {
        for (const [k, x] of lines) {
          shop.checked[k] = true;
          shop.paid[k] = x.paid;
          // planned for another store: it was bought here, so it's counted here
          if (offers(products.find((p) => p.id === x.p.id) || x.p, me.store).length) x.it.s = me.store;
        }
        if (lines.size) done.push(plural(lines.size, "item") + " ticked on your shopping list.");
      }
      const typed = $("#paid-" + me.store);
      if (typed) delete typed.dataset.typed;
      saveState("shop");
      renderList();
      saveList();
    }
    renderAll();
    if (scan !== me) return;
    const ul = "<ul>" + done.map((t) => (Array.isArray(t) ? "<li>" + esc(t[0]) + '<ul class="scnamed">' + t[1].map((x) => "<li>" + esc(x) + "</li>").join("") + "</ul></li>" : "<li>" + esc(t) + "</li>")).join("") + "</ul>",
      from = me.from;
    if (auto) {
      auto.ids = new Set(me.rows.map((r) => r.pid));
      scShow(
        "Saved",
        '<p class="scok">✓ ' + esc(scName(me.store)) + ", " + esc(fmtWhen(me.date)) + ": " + plural(me.rows.length, "line") + " add up to " + money(amount) + ".</p>" + ul +
          (left.length
            ? '<details id="scLeft"><summary>' + plural(left.length, "price") + " not saved: tap to see why</summary><p class=\"sm mut\">They are counted in your budget. Tap Change to add a price to your Price list.</p><ul>" +
              left.map(([t, why]) => "<li>" + esc(t) + ': <span class="mut">' + esc(why) + "</span></li>").join("") +
              "</ul></details>"
            : "") +
          '<div class="row"><button type="button" class="pri" data-sc="close">Done</button><button type="button" class="ghost" data-sc="again">Scan another</button></div><div class="row"><button type="button" class="ghost" data-sc="redo">Change</button><button type="button" class="ghost" data-sc="undo">Undo</button></div>',
      );
      scan = { from, photo: me.photo, was: auto }; // the photo stays until this closes
      return;
    }
    if (me.label) {
      labAt = me.store;
      scShow("Saved", ul + '<div class="row"><button type="button" class="pri" data-sc="cam">Scan the next label</button><button type="button" class="ghost" data-sc="close">Done</button></div>');
      scDrop();
      scan = { from, label: true, store: labAt, photo: null, rows: [] };
      return;
    }
    scShow("Saved", ul + '<div class="row"><button type="button" class="pri" data-sc="close">Done</button><button type="button" class="ghost" data-sc="again">Scan another</button></div>');
    scDrop(); // the photo is gone
    scan = { from };
  }

  // ---- buttons and fields ----
  if (R && window.GrocialReader && $("#scan").showModal) {
    document.addEventListener("click", (e) => {
      const b = e.target.closest("[data-scan]");
      if (b) scStart(b.dataset.scan);
    });
    $("#scCam").onchange = $("#scGal").onchange = (e) => {
      const f = e.target.files[0];
      e.target.value = "";
      if (f) scRead(f);
    };
    $("#scan").addEventListener("close", scDrop);
    $("#scClose").onclick = () => $("#scan").close();
    const rowOf = (el) => {
      const li = el.closest(".scrow");
      return li ? { li, r: scan.rows[+li.dataset.i] } : {};
    };
    const more = (li, r) => (li.querySelector(".scmore").innerHTML = scMore(r));
    const allMore = () => document.querySelectorAll("#scRows .scrow").forEach((li) => more(li, scan.rows[+li.dataset.i]));
    $("#scBody").addEventListener("click", (e) => {
      const b = e.target.closest("[data-sc]"),
        hit = e.target.closest("[data-pick]");
      if (!scan) return;
      if (hit) return scPick(hit);
      if (!e.target.closest(".scfind")) {
        const was = $("#scBody .scfind")?.previousElementSibling;
        scFindClose();
        if (was && was === b) return; // the second tap closes it
      }
      if (!b) return;
      const { li, r } = rowOf(b),
        d = b.dataset.sc;
      if (d === "find") scFindOpen(b, r);
      else if (d === "cam") $("#scCam").click();
      else if (d === "gal") $("#scGal").click();
      else if (d === "type") scReview(null);
      else if (d === "stop" || d === "again") scStart(scan.from);
      else if (d === "size") {
        // a size tapped is a size confirmed
        r.su = b.dataset.su;
        r.size = b.dataset.size;
        more(li, r);
        scSide();
        li.querySelector('[data-sc="size"][aria-pressed="true"]')?.focus();
      } else if (d === "close") $("#scan").close();
      else if (d === "save") scSave();
      else if ((d === "undo" || d === "redo") && scan.was) {
        const { got } = scan.was,
          me = scan;
        scUndo(scan.was)
          .then(() => {
            if (scan !== me) return;
            delete me.was;
            if (d === "redo") return scReview(got);
            scShow("Undone", '<p>Nothing from this receipt is saved.</p><div class="row"><button type="button" class="pri" data-sc="close">Done</button><button type="button" class="ghost" data-sc="again">Scan another</button></div>');
          })
          .catch(err);
      }
      else if (d === "addstore") scAddStore();
      else if (d === "nostore") {
        scan.ask = false;
        $("#scNew").innerHTML = "";
        $("#scStore").focus();
      }
      else if (d === "add") {
        scan.rows.push(scBlank());
        $("#scRows").insertAdjacentHTML("beforeend", scRow(scan.rows.at(-1), scan.rows.length - 1));
        $("#scRows li:last-child [data-f=name]").focus();
      } else if (d === "del") {
        scan.rows.splice(scan.rows.indexOf(r), 1);
        $("#scRows").innerHTML = scan.rows.map(scRow).join("");
        scSide();
      } else if (d === "yes") {
        // the same line twice on a receipt is the same product
        const { maybe, name } = r;
        for (const x of scan.rows) if (x.maybe === maybe && x.name === name) Object.assign(x, { pid: maybe, maybe: null, picked: true, save: null, size: null });
        allMore();
        scSide();
        li.querySelector('[data-f="pid"]').focus();
      } else if (d === "meat") {
        // only this line: the next "CUT MEAT" on the receipt can be another meat
        const p = findProduct(b.dataset.meat);
        Object.assign(r, { pid: p ? p.id : "new", nuName: b.dataset.meat, kind: "", picked: true, save: null, size: null });
        more(li, r);
        scSide();
        li.querySelector('[data-f="pid"]').focus();
      } else if (d === "addnew") {
        for (const x of scan.rows) if (x.name === r.name && !x.pid) Object.assign(x, { pid: "new", maybe: null, picked: true, save: null, size: null });
        allMore();
        scSide();
        li.querySelector('[data-f="nuName"]').focus();
      }
    });
    // ---- the product picker ----
    function scFindOpen(b, r) {
      b.setAttribute("aria-expanded", "true");
      b.insertAdjacentHTML(
        "afterend",
        '<div class="scfind"><input id="scFind" type="search" placeholder="Search your products" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls="scFindL" aria-label="Search your products" /><div id="scFindL" role="listbox" aria-label="Products">' +
          scFindList(r, "") +
          "</div></div>",
      );
      // on a phone the keyboard would cover the matches: it opens when you tap the box
      if (matchMedia("(pointer: fine)").matches) $("#scFind").focus({ preventScroll: true });
      b.nextElementSibling.scrollIntoView({ block: "nearest" });
    }
    function scFindClose() {
      const f = $("#scBody .scfind");
      if (!f) return;
      f.previousElementSibling.setAttribute("aria-expanded", "false");
      f.remove();
    }
    function scPick(opt) {
      const { li, r } = rowOf(opt),
        id = opt.dataset.pick;
      Object.assign(r, { pid: id || null, picked: true, maybe: null, save: id === "new" ? true : null, size: null });
      more(li, r);
      scSide();
      li.querySelector('[data-f="pid"]').focus();
    }
    $("#scBody").addEventListener("keydown", (e) => {
      const box = $("#scFind");
      if (!box || !e.target.closest(".scmore")?.contains(box)) return;
      const opts = [...$("#scFindL").querySelectorAll("[data-pick]")],
        at = opts.findIndex((o) => o.classList.contains("on"));
      if (e.key === "Escape") {
        // closes the picker, not the receipt
        e.preventDefault();
        const b = box.closest(".scfind").previousElementSibling;
        scFindClose();
        b.focus();
      } else if (e.target !== box) return;
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const to = e.key === "ArrowDown" ? (at + 1) % opts.length : (at <= 0 ? opts.length : at) - 1;
        opts.forEach((o, i) => o.classList.toggle("on", i === to));
        opts[to].scrollIntoView({ block: "nearest" });
        box.setAttribute("aria-activedescendant", opts[to].id);
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (at >= 0) scPick(opts[at]);
      }
    });
    // typed fields: what depends on them is redrawn, the field itself never is
    $("#scBody").addEventListener("input", (e) => {
      const el = e.target,
        f = el.dataset.f;
      if (!scan?.rows) return;
      if (el.id === "scFind") {
        $("#scFindL").innerHTML = scFindList(rowOf(el).r, el.value.trim());
        el.removeAttribute("aria-activedescendant");
        return;
      }
      if (el.id === "scTax") scan.tax = el.value;
      else if (el.id === "scTotal") scan.total = el.value;
      else if (f === "name" || f === "paid" || f === "qty") {
        const { li, r } = rowOf(el);
        r[f] = el.value;
        if (f === "qty") {
          r.qtyGuess = false;
          r.save = null; // another price each: the tick starts over
        }
        r.unsure = !!r.qtyGuess;
        li.classList.toggle("unsure", r.unsure);
        if (f === "name") scMatch(r);
        li.querySelector(".scqty .mut").textContent = scEach(r);
        more(li, r);
      } else if (f === "nuName" || f === "kind") {
        const { r } = rowOf(el);
        r[f] = el.value;
        r.picked = true; // your word now, so it's kept and remembered
        return;
      } else if (f === "size") {
        const { li, r } = rowOf(el);
        // typing your own lets go of the button
        li.querySelectorAll('[data-sc="size"]').forEach((b) => b.setAttribute("aria-pressed", "false"));
        if (r.su == null || r.size == null) r.su = scPack(r).unit;
        r.size = el.value;
        return;
      } else return;
      el.parentElement.classList.remove("unsure");
      scSide();
    });
    $("#scBody").addEventListener("change", (e) => {
      if (scan?.label && e.target.id === "scStore" && !$("#scNew")) return void (scan.store = labAt = e.target.value);
      if (e.target.id === "scAuto") {
        e.target.checked ? delete settings.scanAsk : (settings.scanAsk = true);
        return saveSettings();
      }
      const el = e.target,
        f = el.dataset.f;
      if (!scan?.rows) return;
      const { li, r } = rowOf(el);
      if (el.id === "scStore") {
        const add = el.value === "new";
        scan.store = add ? "" : el.value;
        scan.ask = add;
        scStoreDraw();
        if (add) {
          el.value = "new";
          $("#scNewName").focus();
        }
        return;
      }
      if (el.id === "scDate") {
        scan.date = el.value;
        el.parentElement.classList.remove("unsure");
        allMore();
      } else if (f === "nuName" || f === "kind") {
        // another name can mean another unit (oil by the oz, not each). Redrawn once the tap that left the field has landed
        const was = li.querySelector('[data-f="su"]')?.value;
        if (f === "nuName" && was && was !== scPack(r).unit)
          setTimeout(() => {
            const to = li.contains(document.activeElement) ? document.activeElement.dataset.f : null;
            more(li, r);
            if (to) li.querySelector('[data-f="' + to + '"]')?.focus();
          }, 250);
        return;
      } else if (f === "save") r.save = el.checked;
      else if (f === "cont") r.cont = el.value;
      else if (f === "su") {
        if (r.size == null) r.size = scPack(r).size;
        r.su = el.value;
      } else if (f === "size") {
        // the size is typed: what it's compared with may change, and so may the tick
      } else if (el.dataset.o === "log") scan.log = el.checked;
      else if (el.dataset.o === "take") scan.take = el.checked;
      else if (el.dataset.keep) scan.keep[el.dataset.keep] = el.checked;
      else if (el.name === "scdup") scan.dup = el.value;
      else return;
      if (li && f) {
        // redraw the part below the row's own fields, and stay on the field that was changed. The size box is left
        // alone while it's being used; its text is redrawn once you're done with it
        if (f === "size") r.save = r.save ?? (+r.size > 0 ? null : false);
        const next = document.activeElement?.closest?.(".scmore") === li.querySelector(".scmore") ? document.activeElement.dataset.f : null;
        more(li, r);
        if (next || f !== "size") li.querySelector('[data-f="' + (f === "size" ? next : f) + '"]')?.focus();
      }
      const key = el.dataset.o ? '[data-o="' + el.dataset.o + '"]' : el.dataset.keep ? '[data-keep="' + CSS.escape(el.dataset.keep) + '"]' : el.name === "scdup" ? '[name="scdup"][value="' + el.value + '"]' : null;
      scSide();
      if (key) $("#scOpts " + key)?.focus();
    });
  } else for (const b of document.querySelectorAll("[data-scan]")) b.classList.add("hide");
  // the store names on the In store tab stick right under the frozen bar, whatever its height (text size, two lines)
  const shopBarFit = () => $("#shopBar").offsetHeight && $("#v-shop").style.setProperty("--shopbar", $("#shopBar").offsetHeight + "px");
  if (window.ResizeObserver) new ResizeObserver(shopBarFit).observe($("#shopBar"));

  // ---------- boot ----------
  const fromLink = /^#import=/.test(location.hash); // a friend's share link: show what was sent, not the tour
  let firstVisit = false; // nothing saved in this browser yet: the first-time tour may show (outside Claude)
  try {
    firstVisit = localStorage.getItem(LS) == null;
  } catch (e) {}
  route();
  lsLoad();
  buildStoreForms();
  buildTripStores();
  renderMode();
  if (lite()) updPickUnit(); // its own hint under the Product box
  renderAll();
  liteUse();
  document.addEventListener("visibilitychange", liteUse);
  seedLocal();
  importFromLink();
  loadCommunity();
  (async () => {
    for (let i = 0; i < 30 && !(window.claude && window.claude.use); i++)
      await new Promise((r) => setTimeout(r, 100));
    const c = window.claude;
    if (!c || !c.use) {
      $("#status").textContent = "Saved on this device";
      $("#startOver").classList.remove("hide");
      $("#localNote").classList.remove("hide");
      welcome(firstVisit);
      return;
    }
    sample = await c.use("sample").catch(() => null);
    $("#estimate").classList.toggle("hide", !sample);
    db = await c.use("db").catch(() => null);
    if (!db) {
      $("#status").textContent = "Saved on this device (sign in to sync)";
      $("#startOver").classList.remove("hide");
      $("#localNote").classList.remove("hide");
      if (firstVisit) maybeTour();
      return;
    }
    products = [];
    list = { items: [] };
    saved = { lists: [] };
    shop = { checked: {} };
    budget = { monthly: 0, trips: [] };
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
        if (!s.metadata.fromCache && seedDb.products == null) {
          seedDb.products = s.size;
          if (s.size && modeNew && lite()) setMode("full"); // an account that was in use before, on a new device
          if (!s.size) maybeTour(); // a new account inside Claude
          syncCommunity();
          maybeSeedDb();
        }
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
    const watch = (key, clean, set) =>
      db.doc("state/" + key).onSnapshot(
        (s) => {
          if (s.metadata.hasPendingWrites) return;
          set(clean(s.exists ? s.data() : null));
          renderAll();
        },
        () => {},
      );
    db.doc("state/meta").onSnapshot(
      (s) => {
        if (s.metadata?.fromCache || seedDb.meta != null) return;
        seedDb.meta = s.exists ? { ...s.data() } : {};
        maybeSeedDb();
      },
      () => {},
    );
    watch("saved", cleanSaved, (v) => (saved = v));
    db.doc("state/stores").onSnapshot(
      (s) => {
        if (s.metadata.hasPendingWrites) return;
        setStores(s.exists ? s.data() : null);
        storesChanged();
      },
      () => {},
    );
    watch("shop", cleanShop, (v) => (shop = v));
    watch("budget", cleanBudget, (v) => (budget = v));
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
