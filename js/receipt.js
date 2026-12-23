// Grocial receipt parser: pure functions that make sense of the text on a receipt.
// Used by js/app.js in the browser (window.GrocialReceipt) and by tests/receipt.test.js in Node.
//
// parseReceipt(lines, { stores, today })
//   lines:  strings, or { text, conf } from js/receipt-reader.js (conf 0-100: how sure the reader was)
//   stores: [{ id, n }], the user's stores; today: "YYYY-MM-DD", so a date in the future is not believed
//   returns { store, storeName, date, items, tax, subtotal, total, guessed, sum, diff }
//     store, date, subtotal, total: null when not found
//     storeName: the name at the top when it's none of your stores, to ask "Is this a new store?"; else null
//     guessed: true when no line said "total" and the last price is taken for it, because the items add up to it
//     items: [{ name, raw, qty, unit, price, off, paid, unsure }]
//       price: the line's price before its discount, off: the discount (0 or more), paid: price - off
//       qty and unit ("each" or "lb"): from a "2 @ 1.49" or "2.66 lb @ .54" line, "x2" or "QTY 2", else 1 and "each"
//       qtyGuess: the count is only a number in front of the name ("2 WHOLE MILK"), which can be part of the name
//       unsure: shown in yellow on the review screen
//     sum: items + tax; diff: total - sum (null without a total). 0 means everything adds up.
//
// bestOf(readings, options)    the same, from several readings of one photo
// matchItem(name, products)    which of [{ id, names }] a receipt name such as "GV WHL MLK" means
// closest(name, products)      the ids of the few products most like it, for picking one by hand
// plain(name), sizeOf(name)    the name in full words; the pack size in it, if any
// findDuplicate(trip, trips)   the logged trip that this receipt probably already is
// priceAdvice(saved, item)     whether "Save this price to my Price list" starts ticked
(function (root) {
  const r2 = (n) => Math.round((n + (n < 0 ? -1e-9 : 1e-9)) * 100) / 100;
  const SURE = 70; // below this the reader was guessing

  // ---------- reading one line ----------
  // letters the reader mixes up with digits, only fixed inside something that is otherwise a price
  const DIG = "[\\dOoIlSB]";
  const fixDigits = (s) => s.replace(/[Oo]/g, "0").replace(/[Il]/g, "1").replace(/S/g, "5").replace(/B/g, "8");
  // a price at the end of a line: "3.48", "$3.48", "-1.00", "1.00-", "3.48 N", "3 .48 F", "3,48". After it may come tax
  // flags and what the reader makes of them, of creases and of specks: "$0.99 *", "1.99 \u00a9", "0.99 Ff." - never a unit or a %
  const PRICE = new RegExp("(^|[\\s$-])(-\\s?)?\\$?\\s?(-)?(" + DIG + "{1,3})\\s?([.,])\\s?(" + DIG + "{2})(?![\\d%])(-(?=\\s|$))?((?:\\s?(?!LB|lb|1b|Ib|OZ|oz|KG|kg|EA|ea|CT|PK|%|\\/|-?\\$?\\d[.,\\d])(?:[A-Za-z*]{1,2}\\d?|\\d(?!\\d)|[^\\w\\s%]{1,3}[A-Za-z]?)){0,3})\\s*$");
  function endPrice(text) {
    const m = PRICE.exec(text) || PRICE.exec(text.replace(/\$(\d{1,3}) (\d{2})(?!\d)/, "$$$1,$2")); // "$1 99": the point is lost, so it's read as unsure
    if (!m) return null;
    const digits = m[4] + m[6];
    if (!/\d/.test(digits)) return null; // "SO.SO" is a word
    // "0.99 -" is a price and a speck; only "1.00-" is a discount
    // a minus right after a name's hyphen ("7-UP") never gets here: it needs a space or $ in front of the price
    // with a gap ("_- 6.48") it's a speck too, unless the line is about a discount
    const gap = /-\s/.test(m[2] || "") || (m[1] === "-" && /^-\s/.test(m[0]));
    const neg = (!gap || OFF.test(key(text))) && !!(m[2] || m[3] || m[7] || m[1] === "-");
    const n = +(fixDigits(m[4]) + "." + fixDigits(m[6]));
    return { n: neg ? -n : n, before: text.slice(0, m.index).trim(), fixed: /\D/.test(digits) || m[5] === "," };
  }
  // "2.66 lb @ 1 lb /0.54", "1.25 lb @ $0.59/lb", "2 @ 1.49", "2 AT 1 FOR 1.98", "3 @ 2/5.00"
  const NUM = "(\\d*[.,]?\\d+)";
  const LB = "(?:[lI1|i][bB][sS]?|LBS?|1b|Ib)";
  const WEIGHT = new RegExp(NUM + "\\s*(" + LB + "|kg|oz)\\.?\\s*(?:@|©|®|&|a|at|x)[\\s\'`.:-]*\\$?\\s*(?:[1lI|](?:[.,][0O]+)?\\s*" + LB + "\\s*/?\\s*)?\\$?\\s*" + NUM + "\\s*(?:/?\\s*" + LB + ")?", "i");
  const COUNT = new RegExp("(?:^|\\s)(\\d{1,2})\\s*(?:EA\\.?\\s*)?(?:@|©|®|AT|X)\\s*(?:(\\d{1,2})\\s*(?:/|FOR)\\s*)?\\$?\\s*" + "(\\d{0,3}[.,]\\d{2})(?:\\s*(?:/\\s*)?(?:EA|EACH))?", "i");
  const num = (s) => +String(s).replace(",", ".");
  function detail(text) {
    let m = WEIGHT.exec(text);
    if (m) {
      const oz = /oz/i.test(m[2]),
        kg = /kg/i.test(m[2]),
        qty = num(m[1]) * (oz ? 1 / 16 : kg ? 2.20462 : 1);
      if (qty > 0 && qty < 100) return { qty: Math.round(qty * 1000) / 1000, unit: "lb", cost: r2(num(m[1]) * num(m[3])), rest: cut(text, m) };
    }
    m = COUNT.exec(text);
    if (m && +m[1] > 0) return { qty: +m[1], unit: "each", cost: r2((+m[1] / (+m[2] || 1)) * num(m[3])), rest: cut(text, m) };
    return null;
  }
  // a count next to the name, on a line with a price: { text, qty } or { text, lead } or { text }
  //   "MILK 2 3.48" or "2 MILK 3.48" costing 6.96: proven by the sum. "MILK x2", "2 x MILK", "MILK QTY 2": said in words
  //   "2 MILK": lead, which may as well be part of the name ("7 UP") or a line number
  function countIn(text, price) {
    const u = /\s\$?(\d{0,3}[.,]\d{2})(?:\s+(\d{1,2}))?$/.exec(text);
    if (u) {
      const rest = text.slice(0, u.index).trim(),
        n = u[2] ? [null, "", u[2]] : /^(.*\D)\s(\d{1,2})$/.exec(rest) || (/^\d{1,2}\s/.test(rest) ? [null, rest.replace(/^\d+\s+/, ""), /^\d+/.exec(rest)[0]] : null);
      if (n && +n[2] > 0 && Math.abs(+n[2] * num(u[1]) - price) <= 0.02) return { text: u[2] ? rest : n[1], qty: +n[2] };
    }
    const m = /(?:^|\s)QTY[\s:.]*(\d{1,2})(?=\s|$)/i.exec(text) || /\s[x×]\s?(\d{1,2})$/i.exec(text) || /^(\d{1,2})\s?[x×]\s(?=\s*[A-Za-z])/i.exec(text);
    if (m && +m[1] > 0) return { text: cut(text, m), qty: +m[1] };
    const l = /^(\d{1,2})\s+(?=[A-Za-z]{2})(?!(?:LBS?|OZ|CT|CNT|PK|PACK|GAL|QT|ML|KG|G|PC|PCS|IN|INCH|DOZ|DZ|UP)\b)/i.exec(text);
    return l && +l[1] > 0 ? { text, lead: +l[1] } : { text };
  }
  const cut = (text, m) => (text.slice(0, m.index) + " " + text.slice(m.index + m[0].length)).trim();

  // ---------- what a line is ----------
  const key = (s) => s.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
  const SUBTOTAL = /\bSUB ?T[O0]TA[L1]\b/;
  const TAX = /^(?:[A-Z]{2} )?(?:SALES )?(?:STATE |LOCAL |COUNTY |FOOD )?TAX(?:ES)?\b(?! FREE)|\bSALES TAX\b/;
  const TOTAL = /^(?:GRAND |ORDER |PURCHASE |YOUR )?T[O0]TA[L1](?: (?:DUE|PURCHASE|SALE|AMOUNT|USD))?(?: \d|$)|^(?:BALANCE(?: DUE)?|BAL[A-Z]{2,5} DUE|AMOUNT DUE)(?: \d|$)/;
  // what the card paid is the total too, for when the total itself can't be read. Cash isn't: it comes with change
  const PAID = /\b(VISA|MASTERCARD|MASTER CARD|AMEX|DISCOVER|DEBIT|CREDIT|USD)\b/;
  // money lines that aren't things you bought
  const SKIP =
    /\b(CHANGE( DUE)?|TEND(ER(ED)?)?|CASH|DEBIT|CREDIT|VISA|MASTERCARD|MASTER CARD|AMEX|DISCOVER|EBT|SNAP|GIFT CARD|PAYMENT|APPROVED|APPROVAL|AUTH|ACCOUNT|ACCT|CARD|REF|TERMINAL|AMOUNT PAID|PAY FROM|BALANCE|POINTS|ITEMS? SOLD|NUMBER OF ITEMS|ITEM COUNT|YOU SAVED|TOTAL SAVINGS|TOTAL SAVED|SAVINGS TOTAL|YOUR SAVINGS|TOTAL DISCOUNTS?|T[O0]TA[L1])\b/;
  // "CASH" and the like also start product names (cashews); only the whole word counts, and food words win
  const FOODY = /\b(CARD(AMOM)?S? POWDER|GREETING CARD|CASHEWS?|EGGS?)\b/;
  const OFF = /\b(DISC(OUNT)?S?|COUPONS?|CPN|SAVINGS?|SAVED?|SALE|PROMO(TION)?|MARKDOWN|ROLLBACK|SHOPPERS CLUB|CLUB|INSTANT|OFF|REWARDS?|MFR|MEMBER)\b/;
  const VOID = /\b(VOID(ED)?|REFUND|RETURN(ED)?)\b/;

  // "GV WHL MLK  007874235186 F" -> "GV WHL MLK"
  function cleanName(s) {
    return s
      .replace(/[$|_~*=“”"«»{}\[\]<>\\]+/g, " ")
      .replace(/\b[\dOoIlSB]*\d{5}[\dOoIlSB]*[A-Z]{0,2}\b/g, " ") // barcodes and item numbers
      .replace(/^\s*(?:\d{1,2}\s+(?=\D))?/, (m) => (/^\s*\d+\s+$/.test(m) && !/^\s*\d+\s+(?:LB|OZ|CT|PK|GAL|PC|UP)\b/i.test(s) ? "" : m))
      .replace(/(?<!\bVIT(?:AMIN)?)(?:\s+(?:[FNTXOBAPREH]|TF|KF|NF|FS))+\s*$/i, "") // tax flags left at the end
      .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9%)]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }
  const letters = (s) => (s.match(/[A-Za-z]/g) || []).length;

  // ---------- store and date ----------
  function oneOff(a, b) {
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
  }
  const GENERIC = /^(THE|STORE|STORES|SHOP|MARKET|SUPERMARKET|GROCERY|GROCERIES|FOOD|FOODS|HALAL|MEAT|MEATS|INC|LLC|AND|OF|MART)$/;
  function findStore(texts, stores) {
    // only the top and the bottom name the store: in between, "Wegmans" can be a brand name on an item
    const near = [...texts.slice(0, 10), ...texts.slice(-8)].map(key);
    for (const s of stores) {
      const words = key(s.n).split(" ").filter((w) => w.length > 1);
      const own = words.filter((w) => !GENERIC.test(w));
      const want = own.length ? own : words;
      if (!want.length) continue;
      const joined = want.join("");
      const hit = near.some((t) => {
        const ws = t.split(" ");
        const has = (w) => ws.some((x) => (w.length >= 6 ? oneOff(x, w) || x === w + "S" : x === w));
        return want.every(has) || (joined.length >= 6 && t.replace(/ /g, "").includes(joined));
      });
      if (hit) return s.id;
    }
    // the logo is often unreadable, but the layout gives these two away
    const all = texts.map(key).join("\n");
    const by = (re) => stores.find((s) => re.test(key(s.n)))?.id;
    if (/\bST \d+ OP \d+/.test(all) || /\bTC \d{4} \d{4}/.test(all) || /SAVE MONEY LIVE BETTER/.test(all)) return by(/WALMART|WAL MART/) || null;
    if (/\bSHOPPERS CLUB\b/.test(all)) return by(/WEGMANS?/) || null;
    return null;
  }
  // the name at the top of a receipt from a store you don't have, only ever offered as a question: the first clear line
  // before the prices that is words, and not an address, a phone number, a greeting or a slogan
  const NOT_NAME =
    /\b(THANKS?|WELCOME|RECEIPT|INVOICE|ORDER|CUSTOMER|COPY|CASHIER|MANAGER|MGR|TEL|PHONE|FAX|WWW|HTTPS?|COM|OPEN|HOURS|DATE|TIME|SAVE|SHOPPING|SHOPPED|CALL|VISIT|SALE|REGISTER|REG|LANE|TERMINAL|TRANSACTION|GUEST|HELLO|QTY|ITEMS?|PRICE|DETAILS?|STREET|ROAD|AVENUE|BLVD|HWY|HIGHWAY|PKWY|PLAZA|SUITE)\b/;
  const CITY =
    /[\s,](A[LKZR]|C[AOT]|D[EC]|FL|GA|HI|I[DLNA]|K[SY]|LA|M[EDAINSOT]|N[EVHJMYCD]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[TA]|W[AVIY])\.?(\s+\d{5}(-\d+)?)?$/;
  function guessStore(ls) {
    const priced = ls.findIndex((l) => endPrice(l.text)),
      top = ls.slice(0, priced < 0 ? 8 : Math.min(priced, 8));
    for (const { text, conf } of top) {
      const t = text
        .replace(/\b(STORE|NO\.?)?\s*#\s*\d+.*$/i, "")
        .replace(/[,\s]+(INC|LLC|LTD|CORP)\b\.?\s*$/i, "")
        .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9)]+$/g, "")
        .trim();
      if (conf < 80 || t.length > 40 || letters(t) < 3 || letters(t) < 0.7 * t.length || !/[A-Za-z]{3}/.test(t)) continue;
      if (NOT_NAME.test(key(t)) || CITY.test(t.toUpperCase()) || /^\d+\s/.test(t)) continue;
      return t === t.toUpperCase() ? t.toLowerCase().replace(/(^|[\s\-&.(/])([a-z])/g, (m, a, b) => a + b.toUpperCase()) : t;
    }
    return null;
  }
  const MONTHS = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ");
  function findDate(texts, today) {
    const iso = (y, m, d) => {
      y = +y < 100 ? 2000 + +y : +y;
      const t = new Date(Date.UTC(y, m - 1, d));
      if (t.getUTCMonth() !== m - 1 || t.getUTCDate() !== +d) return null;
      const s = t.toISOString().slice(0, 10);
      // not in the future, and not older than 2 years: more likely a misread or an offer's end date
      if (today && (s > today || Date.parse(today) - Date.parse(s) > 730 * 864e5)) return null;
      return s;
    };
    const found = [];
    texts.forEach((t) => {
      const u = t.toUpperCase();
      const timed = /\d{1,2}:\d{2}/.test(u); // a sale's date has the time next to it
      for (const m of u.matchAll(/(?:^|\D)(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4}|\d{2})(?!\d)/g)) found.push([iso(m[3], +m[1], +m[2]), timed]);
      for (const m of u.matchAll(/(?:^|\D)(20\d{2})-(\d{2})-(\d{2})(?!\d)/g)) found.push([iso(m[1], +m[2], +m[3]), timed]);
      for (const m of u.matchAll(/\b([A-Z]{3})[A-Z]*\.? (\d{1,2}),? ?(20\d{2})\b/g)) if (MONTHS.includes(m[1])) found.push([iso(m[3], MONTHS.indexOf(m[1]) + 1, +m[2]), timed]);
    });
    const good = found.filter((x) => x[0]);
    return (good.find((x) => x[1]) || good[0])?.[0] || null;
  }

  // ---------- the whole receipt ----------
  const tidy = (t) => String(t).replace(/[—–−]/g, "-").replace(/\s+/g, " ").trim();
  function parseReceipt(input, { stores = [], today = null } = {}) {
    const lines = (input || [])
      .map((l) => (typeof l === "string" ? { text: l, conf: 100 } : { text: String(l?.text ?? ""), conf: +(l?.conf ?? 100) }))
      .map((l) => ({ ...l, text: tidy(l.text) }))
      .filter((l) => l.text);
    const texts = lines.map((l) => l.text);
    const items = [];
    let tax = 0,
      subtotal = null,
      total = null,
      card = null, // what the card paid
      pend = null, // a name whose price is on the next line: { name, raw, conf }
      ahead = null; // a "2 @ 1.49" line that came before its item
    const add = (name, raw, price, how, d) => {
      const priceRaw = line; // the line the price is on, which can be the one below the name
      items.push({
        name: name || "Item",
        raw,
        priceRaw,
        qty: d?.qty || 1,
        unit: d?.unit || "each",
        price: r2(price),
        off: 0,
        paid: r2(price),
        qtyGuess: false,
        lead: how.lead,
        unsure: how.conf < SURE || how.fixed || letters(name) < 3 || price >= 200 || (!!d && Math.abs(d.cost - price) > 0.02),
      });
    };
    // an item (not a total or a payment) at this price
    const costs = (t, price) => !!t && Math.abs((endPrice(t)?.n ?? NaN) - price) <= 0.02 && ![SUBTOTAL, TAX, TOTAL, SKIP].some((re) => re.test(key(t)));
    const fits = (d, price) => (d && Math.abs(d.cost - price) <= 0.02 ? d : null);
    let line = "";
    for (const [i, { text, conf }] of lines.entries()) {
      line = text;
      const k = key(text),
        food = FOODY.test(k);
      const p = endPrice(text);
      if (total != null) break; // after the total come cards, points and offers
      if (PAID.test(k) && !food && !/\b(SAV|OFF|CASH BACK)/.test(k)) {
        if (p && p.n > 0 && items.length) card = card ?? p.n;
        pend = ahead = null;
        continue;
      }
      if (SUBTOTAL.test(k)) {
        if (p) subtotal = p.n;
        pend = ahead = null;
        continue;
      }
      if (!food && TAX.test(k)) {
        if (p && p.n > 0) tax = r2(tax + p.n);
        pend = ahead = null;
        continue;
      }
      if (TOTAL.test(k) && !/\bSAV|\bITEMS?\b|\bDISC/.test(k)) {
        if (p && p.n > 0) total = p.n;
        pend = ahead = null;
        continue;
      }
      if (!food && SKIP.test(k)) {
        pend = null;
        continue;
      }
      // "2.66 lb @ .54/lb  1.44": belongs to the name above it, to the item above it, or to the item that follows
      const d = detail(text);
      if (d) {
        // "2 @ 1.49" alone: its last price is the price each, not what the line cost
        const whole = p && detail(p.before),
          cost = whole ? p.n : null;
        const own = cleanName(whole ? whole.rest : d.rest),
          at = { conf, fixed: !!whole && p.fixed },
          last = items.at(-1);
        if (letters(own) >= 3 && !/^(EA|EACH|LBS?|FOR|NET|TARE|WT)$/i.test(own)) {
          if (cost != null) add(own, text, cost, at, d);
          else pend = { name: own, raw: text, conf, d };
        } else if (cost == null && !(!pend && last?.qty === 1 && Math.abs(last.price - d.cost) <= 0.02) && costs(lines[i + 1]?.text, d.cost)) {
          ahead = d; // the next line costs exactly this: it's that item's, whatever name (or store) is above
        } else if (pend && (cost != null || d.cost > 0)) {
          add(pend.name, pend.raw, cost ?? d.cost, { conf: Math.min(conf, pend.conf), fixed: at.fixed }, d);
          pend = null;
        } else if (last && !last.off && last.qty === 1 && Math.abs(last.price - (cost ?? d.cost)) <= 0.02) {
          last.qty = d.qty;
          last.unit = d.unit;
        } else ahead = { ...d, cost: cost ?? d.cost };
        continue;
      }
      const q = p ? countIn(p.before, p.n) : /^QTY[\s:.]*(\d{1,2})$/i.exec(text);
      if (!p && q) {
        // "QTY 2" on its own: the name above it, still without a price, or else the item above it
        if (pend) pend.qty = +q[1] || 1;
        else if (items.length && items.at(-1).qty === 1) items.at(-1).qty = +q[1] || 1;
        continue;
      }
      if (!p) {
        // a name on its own; anything above the first item is the store's address
        const name = cleanName(text);
        if (VOID.test(k)) continue;
        pend = letters(name) >= 3 ? { name, raw: text, conf } : pend;
        continue;
      }
      if (p.n === 0) {
        pend = null;
        continue;
      }
      const name = cleanName(q.text),
        qty = q.qty || (letters(name) < 2 && pend?.qty),
        said = qty ? { qty, unit: "each", cost: p.n } : null,
        named = letters(name) >= 2;
      if (p.n < 0) {
        const last = items.at(-1),
          cutBy = -p.n;
        if (last && VOID.test(k) && Math.abs(last.paid - cutBy) < 0.005) items.pop();
        else if (last && cutBy <= last.paid + 0.004) {
          last.off = r2(last.off + cutBy);
          last.paid = r2(last.price - last.off);
          if (conf < SURE || p.fixed) last.unsure = true;
        } else {
          // a discount on the whole receipt
          add(named ? name : "Discount", text, p.n, { conf, fixed: p.fixed });
        }
        pend = null;
        continue;
      }
      // "WAS 5.00", "REG 3.99": what it used to cost, not another item
      if (/^(WAS|REG(ULAR)?|ORIG(INAL)?|COMPARE)\b/.test(k) || (OFF.test(k) && /^(YOU |SHOPPERS CLUB |MEMBER |TOTAL )?SAV/.test(k))) continue;
      if (named) add(name, text, p.n, { conf, fixed: p.fixed, lead: q.lead }, fits(ahead, p.n) || said);
      else if (pend) add(pend.name, pend.raw, p.n, { conf: Math.min(conf, pend.conf), fixed: p.fixed }, pend.d || fits(ahead, p.n) || said);
      else add("", text, p.n, { conf, fixed: true }); // a price with no readable name
      pend = ahead = null;
    }
    // numbers in front of the names: 1, 2, 3 down the receipt are line numbers; a column with a 1 in it is the count;
    // else it's a guess, and a big one is more likely part of the name
    const leads = items.filter((x) => x.lead),
      inOrder = leads.every((x, i) => x.lead === i + 1),
      column = !inOrder && leads.some((x) => x.lead === 1);
    for (const x of items) {
      if (x.lead > 1 && x.qty === 1 && x.unit === "each" && !(inOrder && leads.length > 2) && (column || x.lead < 10)) {
        x.qty = x.lead;
        x.qtyGuess = !column;
        x.unsure = x.unsure || x.qtyGuess;
      }
      delete x.lead;
    }
    // the word "total" can be unreadable: when the receipt ends in a price that is exactly the sum of the items above
    // it, that's probably the total. Three items of 1, 2 and 3 look the same, so it's a guess and the user is told.
    let guessed = false;
    if (total == null && card == null) {
      let run = tax;
      for (let i = 0; i < items.length; i++) {
        if (i > 1 && Math.abs(items[i].paid - run) < 0.005 && items.slice(i).every((x) => x.paid === items[i].paid)) {
          total = items[i].paid;
          guessed = true;
          items.length = i;
          break;
        }
        run += items[i].paid;
      }
    }
    total = total ?? card;
    const store = findStore(texts, stores);
    const sumItems = r2(items.reduce((a, x) => a + x.paid, 0));
    return { store, storeName: store ? null : guessStore(lines), date: findDate(texts, today), items, tax, subtotal, total, guessed, ...check(sumItems, tax, total) };
  }
  // ---------- several readings of one photo ----------
  // A creased or faded receipt reads differently each time: one reading loses a line, another a digit. bestOf takes
  // the readings of a photo ([{ text, conf, y, h }], y and h as shares of the picture's height) and returns the
  // parse that adds up; when none does, the readings are put together line by line, most common price first, and
  // where they disagree the prices that make the receipt add up are taken and marked unsure.
  function bestOf(readings, opts) {
    const all = (readings || []).filter((r) => r && r.length).map((ls) => {
      const lines = ls.map((l) => ({ ...l, text: tidy(l.text) }));
      return { lines, r: parseReceipt(lines, opts) };
    });
    if (!all.length) return parseReceipt([], opts);
    const score = ({ r }) => (addsUp(r) ? (r.guessed ? 500 : 1000) : 0) + r.items.filter((x) => !x.unsure).length + r.items.length * 0.5 + (r.total != null ? 2 : 0) + (r.date ? 0.5 : 0) + (r.store ? 0.5 : 0);
    all.sort((a, b) => score(b) - score(a));
    let best = all[0].r;
    if (!addsUp(best) && all.length > 1) {
      const m = merge(all.map((x) => x.lines)),
        got = parseReceipt(m, opts);
      if (got.items.length >= best.items.length || addsUp(got)) best = got;
      fit(best, m, all.map((x) => x.r));
    }
    // what this reading missed and another one has
    for (const f of ["store", "date"]) best[f] = best[f] ?? common(all.map((x) => x.r[f]).filter((v) => v != null));
    best.storeName = best.store ? null : common(all.map((x) => x.r.storeName).filter(Boolean));
    return best;
  }
  const addsUp = (r) => r.items.length > 0 && r.diff != null && Math.abs(r.diff) < 0.005;
  const common = (vs) => {
    const n = new Map();
    for (const v of vs) n.set(v, (n.get(v) || 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  };
  // one list of lines out of several: lines at the same height are the same line
  function merge(readings) {
    const rows = [];
    for (const lines of readings) {
      const taken = new Set();
      for (const l of lines) {
        const near = rows
          .filter((r) => !taken.has(r) && Math.abs(r.y - l.y) < 0.6 * Math.min(r.h, l.h))
          .sort((a, b) => Math.abs(a.y - l.y) - Math.abs(b.y - l.y))[0];
        if (near) (near.all.push(l), taken.add(near));
        else {
          const r = { y: l.y, h: l.h, all: [l] };
          rows.push(r);
          taken.add(r);
        }
      }
    }
    return rows
      .sort((a, b) => a.y - b.y)
      .map((r) => {
        const priced = r.all.map((l) => ({ l, n: endPrice(l.text)?.n })).filter((x) => x.n != null);
        // "2 AT 1 FOR 3.15  6.30" proves itself: 2 x 3.15 is 6.30. Else the price most readings saw
        const proven = priced.find(({ l, n }) => {
          const before = endPrice(l.text).before,
            d = detail(before);
          return d && Math.abs(d.cost - n) <= 0.02;
        });
        const n = proven ? proven.n : common(priced.map((x) => x.n)),
          from = proven ? [proven.l] : priced.length ? priced.filter((x) => x.n === n).map((x) => x.l) : r.all;
        const l = from.sort((a, b) => b.conf - a.conf)[0];
        const alts = [...new Set(priced.map((x) => x.n))].filter((x) => x !== n && x > 0);
        return { text: l.text, conf: alts.length ? Math.min(l.conf, SURE - 1) : l.conf, alts };
      });
  }
  // the readings disagree on some prices: take the other ones when exactly those make it add up
  function fit(r, lines, others) {
    const totals = [r.total, ...others.map((o) => o.total)].filter((v) => v != null),
      total = common(totals);
    if (total == null || addsUp(r)) return;
    const taxes = [...new Set([r.tax, ...others.map((o) => o.tax)])];
    const open = r.items.map((x) => ({ x, alts: lines.find((l) => l.text === x.priceRaw)?.alts || [] })).filter((o) => o.alts.length);
    const sum = r.items.reduce((a, x) => a + x.paid, 0);
    // one price at most, and only when there is one way to do it: two wrong prices can cancel each other out
    const ways = [];
    for (const tax of taxes) {
      if (Math.abs(sum + tax - total) < 0.005) ways.push({ tax });
      for (const { x, alts } of open) for (const n of alts) if (Math.abs(sum + n - x.price + tax - total) < 0.005) ways.push({ tax, x, n });
    }
    const way = ways.find((w) => !w.x) || (ways.length === 1 ? ways[0] : null);
    if (!way) return;
    if (way.x) Object.assign(way.x, { price: way.n, paid: r2(way.n - way.x.off), unsure: true });
    Object.assign(r, { tax: way.tax, total }, check(r.items.reduce((a, x) => a + x.paid, 0), way.tax, total));
  }
  // sum and diff again after the user fixes something on the review screen
  function check(itemsSum, tax, total) {
    const sum = r2(itemsSum + (tax || 0));
    return { sum, diff: total == null ? null : r2(total - sum) };
  }

  // ---------- which product a receipt name means ----------
  // the short forms receipts use; anything else is matched by its letters (CHKN -> chicken)
  const SHORT = {
    whl: "whole", mlk: "milk", org: "organic", chkn: "chicken", ckn: "chicken", chk: "chicken", brst: "breast", thgh: "thigh", bnls: "boneless", sknls: "skinless",
    grnd: "ground", bf: "beef", bnna: "banana", bnn: "banana", tom: "tomato", toms: "tomato", pot: "potato", ptto: "potato", onn: "onion", grn: "green", rd: "red", ylw: "yellow", wht: "white",
    brn: "brown", swt: "sweet", chs: "cheese", chz: "cheese", chdr: "cheddar", mozz: "mozzarella", btr: "butter", bttr: "butter", brd: "bread", yog: "yogurt", ygrt: "yogurt", ygt: "yogurt",
    flr: "flour", sgr: "sugar", veg: "vegetable", oj: "orange juice", jce: "juice", avo: "avocado", strwbry: "strawberry", blubry: "blueberry", ltc: "lettuce", rom: "romaine", spin: "spinach",
    pnt: "peanut", pb: "peanut butter", crm: "cream", lg: "large", lrg: "large", egg: "egg", bsmti: "basmati", ppr: "pepper", grlc: "garlic", cuke: "cucumber", cilntro: "cilantro",
  };
  // words that don't say what the product is: brands, sizes, packaging
  const NOISE = /^(gv|great|value|mm|marketside|weg|wegmans|organic|fresh|large|small|medium|bag|bagged|box|pack|pk|ct|count|oz|lb|gal|gallon|half|each|ea|family|fam|usda|the|of|and|a|food|you|feel|good|about|natural|premium|classic|original|brand|dozen|doz|dz|plain|pln|regular|iodized|table|\d.*)$/;
  const singular = (w) =>
    w.length > 4 && w.endsWith("ies") ? w.slice(0, -3) + "y" : w.length > 4 && /(ches|shes|xes|oes|sses)$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith("s") && !/(ss|us|is)$/.test(w) ? w.slice(0, -1) : w;
  const wordsOf = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9% ]+/g, " ")
      .split(" ")
      .filter(Boolean)
      .flatMap((w) => (SHORT[w] || w).split(" "))
      .map(singular);
  // 1 = the same word, 0.7 = a shortened one: "bana" or "bnana" for banana. Never from fewer than 3 letters.
  function wordScore(r, w) {
    if (r === w) return 1;
    if (r.length >= 6 && w.length >= 6 && oneOff(r, w)) return 0.9;
    if (r.length < 3 || r.length >= w.length || r[0] !== w[0]) return 0;
    if (w.startsWith(r)) return r.length >= 4 || r.length / w.length >= 0.5 ? 0.7 : 0;
    // letters left out, in order, all the consonants kept
    let i = 0;
    for (const c of w) if (c === r[i]) i++;
    const cons = (x) => x.replace(/[aeiou]/g, "").replace(/(.)\1+/g, "$1");
    return i === r.length && cons(r) === cons(w) ? 0.7 : 0;
  }
  // { id, sure } or null. sure: every word matched and nothing on the receipt says it's something else
  function matchItem(name, products) {
    const got = wordsOf(name);
    if (!got.length) return null;
    let best = null;
    for (const p of products)
      for (const n of p.names) {
        const all = wordsOf(n),
          main = all.filter((w) => !NOISE.test(w));
        const want = main.length ? main : all;
        if (!want.length) continue;
        const used = new Set();
        let pts = 0,
          missing = 0;
        for (const w of want) {
          let b = 0,
            bi = -1;
          got.forEach((g, i) => {
            const s = used.has(i) ? 0 : wordScore(g, w);
            if (s > b) (b = s), (bi = i);
          });
          if (bi >= 0) used.add(bi);
          else missing++;
          pts += b;
        }
        const extra = got.filter((g, i) => !used.has(i) && !NOISE.test(g)).length;
        // half fits: only worth asking about when the receipt says nothing else ("salt" for "Pink salt", not "brown rice" for "Basmati rice")
        const half = missing > 0 && missing === want.length / 2 && !extra;
        if (missing && !half && (want.length < 2 || missing > want.length / 2 - 0.01)) continue; // less than half fits
        // the last word usually says what a product is: "whole milk" is not "whole wheat"
        if (missing && !got.some((g) => wordScore(g, want.at(-1)) > 0)) continue;
        // "iodized salt" is Iodized salt before it is Salt
        const same = main.length < all.length && all.every((w) => got.includes(w)) ? 0.02 : 0;
        const score = same + pts / want.length + want.length * 0.05 - extra * 0.15 - missing * 0.3;
        if (!best || score > best.score + 1e-9) best = { id: p.id, sure: !missing && extra === 0, score, half };
      }
    return best && (best.half || best.score >= 0.35) ? { id: best.id, sure: best.sure } : null;
  }

  // the ids of the products closest to a receipt name, best first, for picking one by hand: anything with a word in common
  function closest(name, products, max = 5) {
    const got = wordsOf(name).filter((g) => !NOISE.test(g));
    return products
      .map((p) => ({
        id: p.id,
        score: Math.max(
          0,
          ...p.names.map((n) => {
            const want = wordsOf(n).filter((w) => !NOISE.test(w));
            return want.reduce((a, w) => a + Math.max(0, ...got.map((g) => wordScore(g, w))), 0) / Math.max(1, want.length);
          }),
        ),
      }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, max)
      .map((x) => x.id);
  }

  // the name in full words, for guessing its category: "GRND BF" -> "ground beef"
  const plain = (name) => wordsOf(name).join(" ");
  // the pack size in a receipt name: "BASMATI RICE 10LB" -> { size: 10, unit: "lb" }; units as the app writes them
  const UNITS = { LB: "lb", LBS: "lb", OZ: "oz", CT: "each", CNT: "each", PK: "each", GAL: "gal", QT: "qt", L: "L", ML: "ml", KG: "kg", G: "g", DOZ: "dozen", DZ: "dozen" };
  function sizeOf(name) {
    const k = String(name || "").toUpperCase();
    const m = /(\d+(?:\.\d+)?)\s?-?(LBS?|OZ|CT|CNT|PK|GAL|QT|ML|L|KG|G|DOZ|DZ)\b/.exec(k);
    if (m && +m[1] > 0) return { size: +m[1], unit: UNITS[m[2]] };
    if (/\b(HALF|1\/2|HF) ?GAL(LON)?\b|\bHG\b/.test(k)) return { size: 1, unit: "half gal" };
    if (/\bGAL(LON)?\b/.test(k)) return { size: 1, unit: "gal" };
    if (/\bDO?Z(EN)?\b/.test(k)) return { size: 1, unit: "dozen" };
    return null;
  }

  // ---------- already logged? ----------
  // same store, same day and nearly the same total ($1 or 2%, since typed totals get rounded), or the exact total a
  // day apart (logged after midnight, or the next morning)
  function findDuplicate(trip, trips) {
    const day = (s) => Date.parse(s + "T00:00:00Z") / 864e5;
    const near = (trips || [])
      .filter((t) => t.store === trip.store)
      .map((t) => ({ t, days: Math.abs(day(t.date) - day(trip.date)), gap: Math.abs(t.amount - trip.total) }))
      .filter((x) => (x.days === 0 && x.gap <= Math.max(1, trip.total * 0.02) + 1e-9) || (x.days === 1 && x.gap < 0.005))
      .sort((a, b) => a.days - b.days || a.gap - b.gap);
    return near[0]?.t || null;
  }

  // ---------- save this price? ----------
  // saved: the price list's price for the same amount at this store (null if none); item: { price, off }.
  // price: what would be saved, always the price before a discount. ask: why the box is there at all.
  //   new ....... not in the price list at this store: ticked
  //   same ...... nothing to save: no box
  //   sale ...... the receipt shows a discount: not ticked
  //   lower ..... could be a sale: not ticked
  //   higher .... most likely a real increase: ticked
  function priceAdvice(saved, { price, off = 0 }) {
    const p = r2(price);
    if (saved == null) return { why: "new", tick: true, price: p };
    const d = r2(p - saved);
    if (d === 0) return { why: "same", tick: false, price: p };
    if (off > 0) return { why: "sale", tick: false, price: p };
    return d < 0 ? { why: "lower", tick: false, price: p } : { why: "higher", tick: true, price: p };
  }

  const api = { parseReceipt, bestOf, check, matchItem, closest, plain, sizeOf, findDuplicate, priceAdvice };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.GrocialReceipt = api;
})(typeof window !== "undefined" ? window : this);
