// Grocial shelf label parser: pure functions that make a product out of the print on a shelf label, from any store.
// Used by js/app.js in the browser (window.GrocialLabel) and by tests/label.test.js in Node.
//
// parseLabel({ boxes, prices, w, h }, { sizesOf })
//   boxes, prices, w, h: from GrocialReader.readLabel (js/receipt-worker.js says what is in them)
//   sizesOf: js/receipt.js, which finds "16 OZ" in a name
//   returns null without any price, else { name, price, regular, size, unit, code, unsure, per }
//     name: the words on the label that say what it is, as printed; R.choose() makes the everyday name out of them
//     price: what it costs today (null: it's there but couldn't be read); regular: the price without the sale, when the label has both (else null)
//     size, unit: how much is in the pack, as printed or worked out from the unit price: $3.27 at 32.7¢ per fl oz is
//       10 fl oz. "" when neither is there
//     per: the unit price on the label, { n: dollars, unit } or null
//     code: the item number (UPC) the way receipts print it, or null
//     unsure: shown in yellow: the price was hard to read, or the size and the unit price don't agree
(function (root) {
  const near = (a, b, by) => Math.abs(a - b) <= by;
  const key = (t) => t.toUpperCase().replace(/[^A-Z0-9%.$/¢]+/g, " ").trim();
  // what the unit price is for. The O and the Z get misread: "PERFOZ", "PER FL 0Z", "PER0UNCE", "/FLOZ"
  const PER = [
    ["fl oz", /(?:PER|\/|¢|^)\s?F\s?[L1I]?\.?\s?[O0][Z2]|PER\s?FLUID|PER\s?F[L1I]/],
    ["lb", /(?:PER|\/)\s?(?:[L1I][B8]S?\b|POUND|PNO)/],
    ["oz", /(?:PER|\/|¢|^)\s?(?:[O0][Z2]|[O0]U?I?NCE)|^PER ?[O0].?$/],
    ["each", /(?:PER|\/)\s?(?:EA\b|EACH|CT\b|COUNT|PIECE|POD|SHEET)/],
    ["qt", /(?:PER|\/)\s?(?:QT|QUART)/],
    ["pt", /(?:PER|\/)\s?(?:PT|PINT)/],
    ["gal", /(?:PER|\/)\s?GAL/],
  ];
  const perOf = (t) => PER.find(([, re]) => re.test(t))?.[0] || null;
  // words on a label that are about the shelf, the sale or the store, not the product
  const SHELF =
    /^PER ?[FOL]|UNIT.{0,6}$|RETAIL|^SELL ?.RI|^SEC\b|^POS\b|^DSD$|WHISHA|NBEST|^F?HSA|^FSA|^UNI?T ?\.?PR|HOT ?SALE|^(?:GLUTEN|FREE|WITHOUT|MADE)$|^(?:PER|\/) ?[A-Z]+$|, ?[A-Z]{2} \d{5}|ROLLB?ACK|LEARANCE|\b(?:UNIT ?PRICE|RETAIL|SELL PRICE|PRICE|PER [A-Z ]{2,}|FAC|CAP|SNAP|EBT|WIC|CRV|DEPOSIT|ROLLBACK|CLEARANCE|WAS|NOW|SAVE|SAVINGS?|SALE|DEAL|WEEKLY|DIGITAL|COUPON|VALID|THRU|EXP|ENDS?|REG|REGULAR|WITH CARD|CARD|MEMBER|YOU PAY|YOU|PAY|REDUCED ON|LIMIT|BUY ?\d?|GET ?\d?|OFF|FREE WITH|MFR|INSTANT|REBATE|REGISTER|FRIDAY|MVP|SPECIAL|HEALTHY SAVINGS|MEMBER ?PRICE|SCAN BARCODE|SINGLE BOTTLE|LAST CHANCE|NEW LOW|LOW PRICE|EVERY ?DAY|MUST BUY|WHEN YOU|LOCAL|AISLE|CASE|CS|UPC|SKU|ITEM|ORD|UNFI|NFI|KEHE|DPCI|TCIN|QF\d+|FINAL COST|ANY VARIETY|SELECT VARIETIES|GROC|FZN GROC|DORY|DAIRY DEPT|EA|EACH|LB)\b/;
  // "ENDS WED", "12/29/26", "FAC 2 CAP 18 0009", "L92 OF 154 P-73", "48t"
  const JUNK = /\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}|\bF?[AE]C ?[\dIL]{0,2} ?C?[A4][PD]?\b ?\d*|\d+ OF \d+|^[^A-Z]*$|^[A-Z]{1,2}\d*$|^\d+[A-Z]{1,2}$|^[A-Z]{1,3}\d{3,}\w*$/;

  // what stores shorten on labels only; the rest is in js/receipt.js. GY and GYO are GV and GVO, misread
  const PRINTED = { MOCH: "MOCHA",
    KTCH: "KETCHUP", GAT: "GATORADE", GADE: "GATORADE", PADE: "POWERADE", SBUX: "STARBUCKS", CHZIT: "CHEEZ IT", KNDR: "KINDERS", HNZ: "HEINZ",
    GY: "GV", GYO: "GV ORG", GVO: "GV ORG", CLV: "CLOVES", FRAP: "FRAPPUCCINO", SSN: "SEASONING", BKNG: "BAKING", VNL: "VANILLA", SPRY: "SPRAY",
    CRCKR: "CRACKERS", CRNCH: "CRUNCHY", CRSP: "CRISP", CHL: "CHILI", CRUN: "CRUNCHY", SAUC: "SAUCE", "O'S": "OS CEREAL", WTR: "WATER", BAGL: "BAGELS",
  };

  const val = (s) => +s.replace(",", ".");
  // one piece of print as money: { n, unit?, cents? } or null. cents: printed with ¢ or with one decimal, so a unit price
  const OF = "(?!\\s?(?:[O0][Z2X]|F\\s?[O0]?[Z2L]|FL\\b|LBS?\\b|L\\b|ML|CT\\b|PK\\b|GAL?\\b|QT|OUN|POU|IN\\b|%))"; // "1.75 OZ" is a size
  const CENTS = new RegExp("(\\d{1,3}[.,]\\d{1,2})\\s?¢"),
    TENTHS = new RegExp("(?:^|\\s)(\\d{1,3}[.,]\\d)(?!\\d)" + OF + "\\s?[cCeE]?(?=$|[\\s\\/a-zA-Z]|\\])", "i"),
    FINE = new RegExp("(?:^|[^\\d.,\\/])(\\d{1,3}[.,]\\d{3})(?!\\d)" + OF, "i"),
    PLAIN = new RegExp("(?:^|[^\\d.,\\/])\\$?\\s?(\\d{1,3})\\s?[.,]\\s?(\\d{2})(?![\\d%.\\/])" + OF, "i");
  function moneyIn(raw) {
    const t = raw.replace(/[€£©]/g, "¢").replace(/\s+/g, " ").trim().replace(/^S(?=\d+[.,]\d\d)/, "$$"),
      k = key(t),
      per = perOf(k);
    let m = CENTS.exec(t) || (!/\$/.test(t) && TENTHS.exec(t)) || /(?:^|\s)(\d{1,2})\s?[¢ce](?=\s?(?:\/|PER))/i.exec(t);
    if (m) return { n: val(m[1]) / 100, per, cents: true };
    m = /^\$?\s?(\d{2})\s?[¢cC]$/.exec(t);
    if (m) return { n: +m[1] / 100, per };
    // "2/$5", "2 FOR $5.00"
    m = /(?:^|\s)(\d{1,2})\s?(?:\/|FOR)\s?\$\s?(\d{1,3}(?:[.,]\d{2})?)(?!\d)/i.exec(t);
    if (m && +m[1] > 1) return { n: Math.round((val(m[2]) / m[1]) * 100) / 100, per: null, many: +m[1] };
    m = FINE.exec(t);
    if (m) return { n: val(m[1]), per, fine: true };
    m = PLAIN.exec(t);
    if (m) return { n: +(m[1] + "." + m[2]), per, dollar: /\$/.test(t) };
    m = /^\$\s?(\d{1,3}) ?(\d{2})$/.exec(t);
    if (m) return { n: +(m[1] + "." + m[2]), per, dollar: true };
    // the point is often too small to read, or not there: "599". Only tall ones count
    m = /^(\d{1,2})(\d{2})$/.exec(t);
    if (m && +t > 24) return { n: +(m[1] + "." + m[2]), per, bare: true };
    return null;
  }

  // 11 digits and a leading 0, the way receipts print it, so what you picked on a receipt is known here too
  const check = (d) => (10 - ([...d].reverse().reduce((a, c, i) => a + c * (i % 2 ? 1 : 3), 0) % 10)) % 10;
  function codeIn(texts) {
    for (const t of texts) {
      const m = /(?:^|[^\d])(\d[\d -]{9,15}\d)(?!\d)/.exec(t.replace(/^[A-Z]?\s?UPC:?/i, " ")),
        d = m && m[1].replace(/\D/g, "");
      if (!d || !/[1-9]\d{5}/.test(d)) continue;
      if (d.length === 11) return "0" + d;
      if (d.length === 12 && check(d.slice(0, 11)) === +d[11]) return "0" + d.slice(0, 11);
      if (d.length === 13 && d[0] === "0" && d[1] !== "0" && check(d.slice(0, 12)) === +d[12]) return d.slice(0, 12);
      if (d.length === 13 && /^00/.test(d)) return "0" + d.slice(2); // "0001111080525"
      if (d.length === 12 || d.length === 13) return d.slice(-12);
    }
    return null;
  }

  // price / unit price is never exact, since the unit price is rounded: the roundest pack in between
  const NICE = [12, 16, 24, 32, 48, 64, 96, 128, 144];
  function sizeFrom(price, per) {
    const half = per.cents || per.fine ? 0.0005 : 0.005;
    if (!(per.n > half)) return null;
    const lo = (price - 0.001) / (per.n + half),
      hi = (price + 0.001) / (per.n - half),
      mid = price / per.n,
      fits = (x) => x >= lo && x <= hi;
    if (hi / lo > 1.12) return null; // could be anything
    const nice = NICE.filter(fits);
    if (nice.length) return nice.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))[0];
    for (const step of [1, 0.5, 0.25, 0.1]) {
      const x = Math.round(mid / step) * step;
      if (x > 0 && fits(x)) return Math.round(x * 100) / 100;
    }
    return Math.round(mid * 100) / 100;
  }
  const OZ = { oz: 1, lb: 16 },
    FL = { "fl oz": 1, pt: 16, qt: 32, "half gal": 64, gal: 128, L: 33.814, ml: 0.033814 };
  // how many of unit b are in one a: lb and oz, pt and fl oz. An oz on a label of a drink is a fluid one
  function inUnits(a, b) {
    if (a === b) return 1;
    if (OZ[a] && OZ[b]) return OZ[a] / OZ[b];
    if (FL[a] && FL[b]) return FL[a] / FL[b];
    if ((a === "oz" && FL[b]) || (b === "oz" && FL[a])) return (FL[a] || 1) / (FL[b] || 1);
    if (a === "kg") return inUnits("lb", b) * 2.20462;
    if (a === "g") return inUnits("lb", b) * 0.00220462;
    return NaN;
  }

  function parseLabel({ boxes = [], prices = [], w = 1, h = 1 }, { sizesOf = () => [] } = {}) {
    const B = boxes.map((b) => ({ ...b, cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, k: key(b.text), m: moneyIn(b.text) }));
    const over = (a, b) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0.25 * Math.min(a.x1 - a.x0, b.x1 - b.x0);
    // the words right above a number, or left of it on the same line (side: only left of it)
    const around = (c, re, where) =>
      B.some((b) => {
        if (b === c.b || !re.test(b.k)) return false;
        const end = b.cy + b.h / 2;
        if (Math.abs(b.cy - c.cy) < 0.4 * Math.max(b.h, c.h)) return c.x0 - b.x1 < 2.5 * b.h && c.x0 - b.x1 > -b.h;
        return where !== "side" && over(b, c) && b.cy < c.cy && c.y0 - end < 0.8 * b.h;
      });
    const all = [],
      hs = B.map((b) => b.h).sort((a, b) => a - b),
      usual = hs[hs.length >> 1] || 1;
    // "47" in tall digits with a small ¢ next to it
    for (const b of B)
      if (/^\d{2}$/.test(b.text.trim()) && b.h > 1.8 * usual && B.some((c) => /^[¢€cCeG]$/.test(c.text.trim()) && Math.abs(c.cy - b.cy) < 0.7 * b.h && Math.abs(c.x0 - b.x1) < 0.5 * b.h)) b.m = { n: +b.text / 100, per: null };
    for (const q of prices) {
      // printed with a point, so it isn't one of these
      if (q.conf < 60 || B.some((b) => /^\$?\d{1,3}\.\d{2}$/.test(b.text.trim()) && b.cx > q.x0 && b.cx < q.x1 && b.cy > q.y0 && b.cy < q.y1)) continue;
      const p = { ...q },
        cx = (p.x0 + p.x1) / 2,
        cy = (p.y0 + p.y1) / 2,
        same = B.find((b) => b.x0 < cx && b.x1 > cx && Math.abs(b.cy - cy) < 0.4 * p.h && /^\$\d{3,5}$/.test(b.text.trim()));
      // the $ read as a digit: "$302" is 3.02, not 30.02 or 53.02
      if (same && same.m && same.m.n < p.n && Math.round(p.n * 100) !== Math.round(same.m.n * 100) && p.conf < 95) p.n = same.m.n;
      all.push({ ...p, cx: (p.x0 + p.x1) / 2, cy: (p.y0 + p.y1) / 2, raised: true });
    }
    for (const b of B) {
      if (!b.m || (b.m.bare && b.h < 1.8 * usual)) continue;
      const c = { ...b.m, b, conf: b.conf, x0: b.x0, x1: b.x1, y0: b.cy - b.h / 2, y1: b.cy + b.h / 2, cx: b.cx, cy: b.cy, h: b.h };
      // the tall digits were already read with their raised cents
      if (all.some((a) => a.raised && c.cx > a.x0 && c.cx < a.x1 && c.cy > a.y0 - 0.2 * a.h && c.cy < a.y1)) continue;
      all.push(c);
    }
    // ---- which number is the unit price ----
    // "PER OZ" on its own belongs to the number above it, or left of it; "PRICE PER POUND" to the one below
    const units = [],
      alone = B.filter((b) => !/\d/.test(b.k) && perOf(b.k)),
      tallest = Math.max(0, ...all.map((c) => c.h));
    for (const c of all) {
      if (c.b && /SAVE|OFF|DEPOSIT|REBATE/.test(c.b.k)) continue;
      const next = alone.find((b) => /^(?:PER|\/)/.test(b.k) && ((over(b, c) && b.cy > c.cy && b.cy - b.h / 2 - c.y1 < 0.9 * Math.max(b.h, 0.3 * c.h)) || (b.h > 0.3 * c.h && Math.abs(b.cy - c.cy) < 0.6 * c.h && b.x0 > c.x1 - 0.5 * b.h && b.x0 - c.x1 < 2 * b.h))),
        head = alone.find((b) => !/^(?:PER|\/)/.test(b.k) && over(b, c) && b.cy < c.cy && c.y0 - b.cy < 1.6 * b.h),
        own = c.per || perOf(next?.k || "") || perOf(head?.k || "");
      // the tallest number is the price, also with a "PER OZ" near it
      // "20.4¢ PER OZ" in one piece is the unit price, so a heading or a "PER OZ" nearby isn't about another number
      if (!c.cents && !c.per && !c.fine && all.some((x) => x !== c && x.per)) continue;
      const titled = B.some((b) => /^UNI?T ?PR/.test(b.k) && !/\d/.test(b.k) && over(b, c) && b.cy < c.cy && c.y0 - b.cy < 1.4 * b.h);
      if (c.h === tallest && !c.cents && !c.per && !titled && (!own || all.some((x) => x !== c))) continue;
      if (c.cents || c.fine || own || around(c, /UNIT ?PR|PRICE PER/)) {
        c.isUnit = true;
        units.push({ n: c.n, unit: own || alone.map((b) => perOf(b.k))[0] || null, cents: !!c.cents, fine: !!c.fine, dollar: !!c.dollar, c });
      }
    }
    // ---- which one is the price ----
    const ours = all.filter((c) => !c.isUnit && c.n > 0 && !(c.b && /SAVE|OFF|DEPOSIT|CASE|\/CS|REBATE/.test(c.b.k)) && !around(c, /^SAVE|DEPOSIT|REBATE/, "side") && !(c.b && !c.dollar && /[A-Z]{3}/.test(c.b.k.replace(/\b(?:EA|EACH|REG|SALE|NOW|WAS)\b/g, ""))));
    const regs = ours.filter((c) => (c.b && /\b(?:REG|WAS|ORIG)/.test(c.b.k)) || around(c, /\b(?:REG|REGULAR|WAS|ORIG)\b/));
    const tall = (c) => c.h * (c.many ? 0.5 : 1); // "4/$10" when you buy four
    const main = ours.filter((c) => !regs.includes(c)).sort((a, b) => tall(b) - tall(a))[0] || regs.sort((a, b) => tall(b) - tall(a))[0] || null;
    if (!main && !units.length) return null;

    // ---- what it is ----
    const text = B.filter((b) => {
      if (b.h > 0 && main && b.cy > main.y0 && b.cy < main.y1 && b.x0 > main.x0 - 0.3 * main.h && b.x1 < main.x1 + 0.1 * main.h) return false; // a piece of the price
      const k = b.k.replace(/^\+?CRV\b|\+CRV\b|\bSNAP\b/g, "").trim();
      if ((k.match(/[A-Z]/g) || []).length < 3 || b.conf < 55) return false;
      if (b.m && !(b.m.cents && k.length > 14)) return false;
      if (JUNK.test(k)) return false;
      // a scrap of "UNIT PRICE" or a badge beside the price
      if (main && k.length < 6 && b.cy > main.y0 - 0.3 * b.h && b.cy < main.y1 && b.x0 > main.x1) return false;
      const rest = k.replace(SHELF, " ").replace(/[^A-Z]/g, "");
      return !SHELF.test(k) || (rest.length >= 9 && !/^PER ?[FOL]|ROLLB|UNIT|PRICE|SAVE|VALID|THRU|COUPON|BUY|FAC|CAP/.test(k));
    }).sort((a, b) => a.cy - b.cy);
    // the lines that belong together: of about one size, one under the other. Another label at the edge isn't near
    let lines = [];
    if (text.length) {
      const pull = (b) => Math.abs(b.cx - (main?.cx ?? w / 2)) / w + 1.5 * (Math.abs(b.cy - (main?.cy ?? h / 2)) / h) - Math.min(0.8, (b.text.length * b.h) / w) + (/^(?:ORGANIC|LOCAL|NEW|VEGAN|GLUTEN ?FREE|KEY)$/.test(b.k) ? 1 : 0),
        seed = [...text].sort((a, b) => pull(a) - pull(b))[0];
      lines = [seed];
      for (let more = true; more; ) {
        more = false;
        for (const b of text) {
          if (lines.includes(b)) continue;
          if (lines.some((l) => b.h < 2.3 * l.h && l.h < 2.3 * b.h && ((over(b, l) && Math.abs(b.cy - l.cy) < 2.6 * Math.max(b.h, l.h)) || (Math.abs(b.cy - l.cy) < 0.5 * Math.max(b.h, l.h) && Math.max(b.x0 - l.x1, l.x0 - b.x1) < 3 * l.h)))) lines.push(b), (more = true);
        }
      }
      lines.sort((a, b) => (Math.abs(a.cy - b.cy) < 0.5 * Math.min(a.h, b.h) ? a.x0 - b.x0 : a.cy - b.cy));
    }
    lines = lines.slice(0, 5); // below the name can be a whole story
    const name = lines.map((b) => b.text.trim()).join(" ").replace(/\+?\bCRV\b|\bSEC:?\s*POS:?|\bPER OUNCE\b|\bNBEST\b|\bEnds ?[\d\/]+/gi, "").replace(/(\d)0Z\b/g, "$1OZ").replace(/[A-Z0-9']+/g, (w) => (Object.hasOwn(PRINTED, w) ? PRINTED[w] : w)).replace(/\s+/g, " ").trim();

    const sizeText = (t) => t.replace(/(\d)\s?F\s?(?:[O0][Z2]?|[Z2])\b/gi, "$1 FL OZ").replace(/\bf ?l? ox\b/gi, "FL OZ").replace(/(\d ?)ox\b/gi, "$1OZ").replace(/\bOUNCES?\b/gi, "OZ").replace(/\bPOUNDS?\b/gi, "LB"),
      said = [name, ...B.filter((b) => !lines.includes(b) && !b.m).map((b) => b.text)].map((t) => sizesOf(sizeText(t))).find((s) => s.length) || [];

    // ---- what it costs ----
    // sold by weight: the unit price is all there is ("$1.49 /LB")
    const sole = !main && units.sort((a, b) => b.c.h - a.c.h)[0];
    // "UNIT PRICE" stands next to a price, which then wasn't read: it's left open. Only a price per lb stands on its own
    const lost = !main && (sole.unit !== "lb" || B.some((b) => /UNIT ?PR|YOU ?PAY/.test(b.k)) || said.some((x) => x.unit !== "each"));
    let price = main ? main.n : lost ? null : sole.n,
      regular = null;
    if (main) {
      const more = ours.filter((c) => c !== main && c.n > main.n + 0.005 && c.n < main.n * 5 && (regs.includes(c) || (c.h > 0.3 * main.h && B.some((b) => /\b(?:SALE|CARD|SAVE|SAVINGS|WAS|REG|ROLLBACK|CLEARANCE|DEAL|MEMBER|ENDS|REBATE|THRU)\b/.test(b.k)))));
      regular = more.sort((a, b) => regs.includes(b) - regs.includes(a) || b.h - a.h)[0]?.n ?? null;
    }

    // ---- how much is in it ----
    const per = units.filter((u) => (u.unit || (u.cents && !/SAVE|OFF/.test(u.c.b?.k || ""))) && u.c !== main).sort((a, b) => !!b.c.per - !!a.c.per || b.c.h - a.c.h)[0] || null;
    const noUnit = !!per && !per.unit; // a unit price without a readable "PER OZ": most are per ounce
    if (noUnit) per.unit = "oz";
    // "28.02" without its ¢
    if (per && main && per.n > main.n && !per.dollar && !per.cents && !per.c.raised) (per.n /= 100), (per.cents = true);
    let size = "",
      unit = "",
      unsure = main ? main.conf < 80 : lost || sole.c.conf < 80;
    if (lost) [size, unit] = said.length ? [said[0].size, said[0].unit] : ["", ""];
    else if (sole || (per?.unit === "lb" && near(per.n, price, 0.006))) [size, unit] = [1, (sole || per).unit || "each"];
    else {
      // the unit price of a sale label can be for either price
      const worked = per ? [price, regular].filter(Boolean).map((p) => sizeFrom(p, per)).filter(Boolean) : [],
        count = said.find((s) => s.unit === "each")?.size || 1,
        fits = (s, x) => near((s.size * inUnits(s.unit, per.unit)) / x, 1, 0.03) || near((s.size * count * inUnits(s.unit, per.unit)) / x, 1, 0.03);
      const weight = said.find((s) => s.unit !== "each") || said[0];
      if (!worked.length) {
        if (weight) [size, unit] = [Math.round(weight.size * (weight.unit === "each" ? 1 : count) * 100) / 100, weight.unit];
      } else {
        const agreed = said.find((s) => worked.some((x) => fits(s, x)));
        if (agreed) {
          const x = worked.find((q) => fits(agreed, q)),
            one = near((agreed.size * inUnits(agreed.unit, per.unit)) / x, 1, 0.03);
          [size, unit] = [Math.round(agreed.size * (one ? 1 : count) * 100) / 100, agreed.unit];
        } else {
          // it says another size than the unit price does: one of them was misread, and the size is printed plainly
          const plain = said.find((s) => s.unit !== "each");
          [size, unit] = plain ? [plain.size, plain.unit] : [worked[0], per.unit];
          if (noUnit || plain) unsure = true;
        }
      }
      if (worked.length && ((unit === "lb" && size > 50) || (/oz/.test(unit) && (size > 400 || size < 0.05)))) unsure = true;
      if (unit === "pt") [size, unit] = [Math.round(size * 1600) / 100, "fl oz"];
    }
    return { name, price, regular, size, unit, code: codeIn(B.map((b) => b.text)), unsure, per: per && { n: per.n, unit: per.unit } };
  }

  const api = { parseLabel, moneyIn, sizeFrom };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.GrocialLabel = api;
})(typeof window === "object" ? window : globalThis);
