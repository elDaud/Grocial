// Grocial receipt parser: pure functions that make sense of the text on a receipt.
// Used by js/app.js in the browser (window.GrocialReceipt) and by tests/receipt.test.js in Node.
//
// parseReceipt(lines, { stores, today })
//   lines:  strings, or { text, conf } from js/receipt-reader.js (conf 0-100: how sure the reader was)
//   stores: [{ id, n }], the user's stores; today: "YYYY-MM-DD", so a date in the future is not believed
//   returns { store, storeName, date, items, tax, subtotal, total, guessed, card, sum, diff }
//     store, date, subtotal, total: null when not found
//     storeName: the name at the top when it's none of your stores, to ask "Is this a new store?"; else null
//     guessed: true when no line said "total" and the last price is taken for it, because the items add up to it
//     items: [{ name, raw, qty, unit, price, off, paid, unsure, code, y, h }]
//       code: the item number printed next to the name (a UPC, a produce number or the store's own), if any
//       y, h: where the line is on the photo, to find the same line in another reading
//       price: the line's price before its discount, off: the discount (0 or more), paid: price - off
//       qty and unit ("each" or "lb"): from a "2 @ 1.49" or "2.66 lb @ .54" line, "x2" or "QTY 2", else 1 and "each"
//       qtyGuess: the count is only a number in front of the name ("2 WHOLE MILK"), which can be part of the name
//       unsure: shown in yellow on the review screen
//     sum: items + tax; diff: total - sum (null without a total). 0 means everything adds up.
//
// bestOf(readings, options)    the same, from several readings of one photo
// matchItem(name, products, code)  which of [{ id, names }] a receipt name such as "GV WHL MLK" means
// commonName(name, code)       what to call it when it's new: { name: "Cheddar cheese", kind: "Sharp", known }
// choose(name, products, code) both of these: one of your products, or else what to add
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
  const PRICE = new RegExp("(^|[\\s$-])(-\\s?)?\\$?\\s?(-)?(" + DIG + "{1,3})\\s?([.,])\\s?(" + DIG + "{2})(?![\\d%])(-(?=[\\sA-Za-z*\\d]|$))?((?:\\s?(?!LB|lb|1b|Ib|OZ|oz|KG|kg|EA|ea|CT|PK|%|\\/|-?\\$?\\d[.,\\d])(?:[A-Za-z*]{1,2}\\d?|\\d(?!\\d)|[^\\w\\s%]{1,3}[A-Za-z]?)){0,3})\\s*$");
  // the same with the point lost, for lines that end in a tax flag: "BLACKBERRIES 6 OZ 4 49 F", "WB VIT D MILK 339 F"
  const POINTLESS = /^(.*\S)\s+\$?(\d{1,2}) ?(\d{2})\s?(?:[FBTNXHf]{1,2}\d?|[\u00a7\u00a2\u00a9\u00b0])\s*[^\w\s]?$/;
  function endPrice(text) {
    // Walmart's flag O touching the price reads as a third decimal: "0.050" is 0.05 O
    text = text
      .replace(/(\s\d{1,3}\.\d{2})0$/, "$1 O")
      .replace(/(^|\s)([-$]?)\.(\d{2})(?=[^\d.]*$|-)/, "$1$20.$3") // ".50 F" is 0.50
      .replace(/(\s\$?\d{1,3}\.)(\d)\s(\2\d)(?!\d)/, "$1$3") // "6.9 99": two pieces of one price
      .replace(/(\d{2}-)\d$/, "$1"); // the flag after a minus, misread
    // ".29-T" with its point lost
    if (OFF.test(key(text))) text = text.replace(/\s(\d{2})-\s?[A-Z]?$/, " 0.$1-");
    const lost = !PRICE.test(text) && !/@|\/\s?(?:[l1I]b|ea)/i.test(text) && POINTLESS.exec(text);
    if (lost && letters(lost[1]) >= 3) return { n: +(lost[2] + "." + lost[3]), before: lost[1].trim(), fixed: true };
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
  const LB = "(?:[lI1|iW][bB][sS]?|LBS?|1b|Ib)";
  const WEIGHT = new RegExp(NUM + "\\s*(" + LB + "|kg|oz)\\.?\\s*(?:@|©|®|&|a|at|x)[\\s\'`.:-]*\\$?\\s*(?:[1lI|](?:[.,][0O]+)?\\s*" + LB + "\\s*/?\\s*)?\\$?\\s*" + NUM + "\\s*(?:/?\\s*" + LB + ")?", "i");
  // how many items the receipt itself says it has: "# ITEMS SOLD 10", "TOTAL NUMBER OF ITEMS SOLD = 6", "Sold Items: 18",
  // "Items in Transaction:9", "6 ITEMS". Anything sold by weight is one
  const SOLD = /\bITEMS? SOLD\D{0,4}(\d{1,3})$|\bSOLD ITEMS?\D{0,4}(\d{1,3})$|^ITEMS IN TRANSACTION\D{0,3}(\d{1,3})$|^(\d{1,3}) ITEMS$/i;
  function soldCount(texts) {
    for (const t of texts) {
      const m = SOLD.exec(t.trim());
      if (m) return +(m[1] || m[2] || m[3] || m[4]);
    }
    return null;
  }
  const COUNT = new RegExp("(?:^|\\s)(\\d{1,2})\\s*(?:EA\\.?\\s*)?(?:@|©|®|AT|X)\\s*(?:(\\d{1,2})\\s*(?:/|FOR)\\s*)?\\$?\\s*" + "(\\d{0,3}[.,]\\d{2})(?:\\s*(?:/\\s*)?(?:EA|EACH))?", "i");
  const num = (s) => +String(s).replace(",", ".");
  // the @ reads as other things: "28 1.00" is 2 @ 1.00, "38 5/4 00" is 3 @ 5/4.00, "1.86 lb 8079 /lb" is 1.86 lb @0.79 /lb
  const unAt = (text) =>
    text
      .replace(/^([\d.,]+\s?(?:lb|1b|Ib|\|b))\s+(?=1 ?(?:lb|1b|Ib|\|b)\s?\/)/i, "$1 @ ") // "1.03 lb  1 lb /1.88": not read at all
      .replace(/^(\d{1,2})\s+(?=\$\d+[.,]\d{2} ?ea\b)/i, "$1 @ ")
      .replace(/^(\d{1,2})\s?[08Q\u00a9]\s(?=\$\d+[.,]\d{2}$)/, "$1 @ ") // "2 0 $4.49"
      .replace(/^@\s?(\d) for \$?(\d+[.,]\d{2})(?= +\$?(\d+[.,]\d{2}))/i, (m, n, of, paid) => Math.max(1, Math.round((num(paid) * n) / num(of))) + " @ " + n + "/" + of) // the count is missing
      .replace(/^(\d{1,2} [8@\u00a90GQ] \d ?\/ ?\d{1,2}[.,]\d{2})(?: [A-Z]){1,3}$/, "$1")
      .replace(/^(\d)0(\d\s?\/\s?\d{1,2}[.,]\d{2})$/, "$1 @ $2") // "102/4.00"
      .replace(/^(\d)[0@](\d[.,]\d{2})(?=\s+[A-Za-z]{2}.*\d[.,]\d{2})/, "$1 @ $2") // "402.49 HONEY NUT CEREAL  9.96"
      .replace(/^(\d{1,2}) (\d{2}) ?(?=[l1I|][bB] ?[@\u00a9])/, "$1.$2 ")
      .replace(/^(\d)[8@\u00a90GQ]\s+(\d{1,2}[.,]\d{2})$/, "$1 @ $2")
      .replace(/^(\d{1,2}?)\s?[8@\u00a90GQ]?\s*\b(\d)\s?\/\s?(\d{1,2})[.,\s](\d{2})$/, "$1 @ $2/$3.$4")
      .replace(/^(\d{1,2}\s?EA)\s+[A-Z08]\s+(\d{1,2})[.,](\d{2}\s?\/)/i, "$1 @ $2.$3")
      .replace(/([.,]\d+\s*(?:lb|1b|Ib|Wb|\|b)\.?)\s+[^\s\d]{1,2}\s+(?=\$?\d+[.,]\d{2}\s?\/)/, "$1 @ ")
      .replace(/([.,]\d+\s*(?:lb|1b|Ib|\|b)\.?)\s+[8@\u00a9]\s?(\d)[.,]?(\d{2}\s?\/)/, "$1 @ $2.$3");
  function detail(text) {
    text = unAt(text);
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
    const m = /(?:^|\s)QTY[\s:.]*(\d{1,2})(?=\s|$)/i.exec(text) || /(?<!\d)\s[x×]\s?(\d{1,2})$/i.exec(text) || /^(\d{1,2})\s?[x×]\s(?=\s*[A-Za-z])/i.exec(text);
    if (m && +m[1] > 0) return { text: cut(text, m), qty: +m[1] };
    const l = /^(\d{1,2})\s+(?=[A-Za-z]{2})(?!(?:LBS?|OZ|CT|CNT|PK|PACK|GAL|QT|ML|KG|G|PC|PCS|IN|INCH|DOZ|DZ|UP)\b)/i.exec(text);
    return l && +l[1] > 0 ? { text, lead: +l[1] } : { text };
  }
  const cut = (text, m) => (text.slice(0, m.index) + " " + text.slice(m.index + m[0].length)).trim();

  // ---------- what a line is ----------
  const key = (s) => s.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
  // "T OT A L", "10TAL", "SUBTOT", "SHOUNT DUE", "sxxe BALANCE": the words that matter most, as they get misread
  const money = (text) =>
    key(text)
      .replace(/\bT ?[O0] ?T ?A ?[L1I]\b/g, "TOTAL")
      .replace(/\b[1I][O0]TA[L1]\b/g, "TOTAL")
      .replace(/\b(?:SUB|SUS|SU8|S8|SB|B) ?T[O0]T(?:A[L1I]?)?\b/g, "SUBTOTAL")
      .replace(/\b[A-Z]{1,3}OUNT DUE\b/, "AMOUNT DUE")
      .replace(/^(?:[A-Z0-9]{1,6} )?BAL ?L?ANCE(?= |$)/, "BALANCE");
  const BARCODE = /\d{10,}/; // a line with one is an item: "TOTAL 03 001600027484 F 3.54" is a box of Total
  const SUBTOTAL = /\bSUB ?T[O0]TA[L1]\b|\bNET SALES\b/;
  const TAX = /^(?:[A-Z0-9]{1,2} ){0,2}(?:SALES )?(?:STATE |LOCAL |COUNTY |FOOD )?TA[XK](?:ES)?\d?\b(?! FREE)|\bSALES TAX\b|^(?!.*\bINCL).*[A-Z0-9] TAX \d+ \d\d$|^ROUNDING\b|\bTOTAL TAX\b|\bTAXABLE \d/;
  const FEE = /\d\.\d+\s?%/; // "OVRLND GIF: 1.00% $0.34", below the subtotal
  // printed for information under an item: not another item, and not taken off again
  const INFO = /\b(?:REG(?:ULAR)?|RE[A-Z]|MVP|CARD|CLUB|MEMBER) ?PRICE\b|\bCARD ?SAV|\bPRICE YOU PAY\b|\bCARTWHEEL\b|\b\d+ OFF \d|\bREFUND VAL|\bTARE\b|\bNEW BAL\b|\bREDUCED TO CLEAR\b|\bWAS \d|^RABAIS\b|\bSAV(?:E|ED|INGS?)\b/;
  const DEPOSIT = /\bCRV\b|\bCA R?EDEMP|\bB(?:OT)?TL?E? DEP\w*|\bBOTTLE SALES\b|\bCONTAINER DEP|\bCARB(?:ONATED)? DEP\w*|^(?:[A-Z] )?DEPOSIT\b|\b(?:CHECKOUT|REUSABLE|RE?CYC\w*) BAGS?\b|\bBAG (?:FEE|CHARGE|TAX)\b/;
  // money off that is sometimes printed without its minus
  const COUPON = /\b(E ?CPN|CPN|COUP[O0]N|DISCOUNT|CONTAINER TEND)\b/;
  const TOTAL = /^(?:GRAND |ORDER |PURCHASE |YOUR )?T[O0]TA[L1](?: (?:DUE|PURCHASE|SALE|AMOUNT|USD|INCL GST))?(?: \d|$)|^(?:BALANCE(?: DUE)?|BAL[A-Z]{2,5} DUE|AMOUNT DUE)(?: \d|$)/;
  // what the card paid is the total too, for when the total itself can't be read. Cash isn't: it comes with change
  const PAID = /\b(VISA|MASTERCARD|MASTER CARD|AMEX|DISCOVER|DEBIT|CREDIT|USD)\b/;
  // money lines that aren't things you bought
  const SKIP =
    /\b(CHANGE( DUE)?|TEND(ER(ED)?)?|CASH|DEBIT|CREDIT|VISA|MASTERCARD|MASTER CARD|AMEX|DISCOVER|EBT|SNAP|GIFT CARD|PAYMENT|APPROVED|APPROVAL|AUTH|ACCOUNT|ACCT|CARD|REF|TERMINAL|AMOUNT PAID|PAY FROM|BALANCE|POINTS|TID|ITEMS? SOLD|NUMBER OF ITEMS|ITEM COUNT|YOU SAVED|TOTAL SAVINGS|TOTAL SAVED|SAVINGS TOTAL|YOUR SAVINGS|TOTAL DISCOUNTS?|T[O0]TA[L1])\b/;
  // "CASH" and the like also start product names (cashews); only the whole word counts, and food words win
  const FOODY = /\b(CARD(AMOM)?S? POWDER|GREETING CARD|CASHEWS?|EGGS?)\b/;
  const OFF = /\b(DISC(OUNT)?S?|COUPONS?|CPN|SAVINGS?|SAVED?|SALE|PROMO(TION)?|MARKDOWN|ROLLBACK|SHOPPERS CLUB|CLUB|INSTANT|OFF|REWARDS?|MFR|MEMBER)\b/;
  const VOID = /\b(VOID(ED)?|REFUND|RETURN(ED)?|CANCEL(LED)?)\b/;

  // the parts of the store, printed above what comes from them
  const PART = /^(?:GROCERY|PRODUCE|DAIRY|MEAT|DELI|BAKERY|BAKED GOODS|FROZEN|REFRIG(?:ERATED)?(?: FROZEN)?|SEAFOOD|LIQUOR|FLORAL|MISC(?:ELLANEOUS)?|GEN(?:ERAL)? MERCH\w*|HOME|CLOTHING|HEALTH BEAUTY COSMETICS|HEALTH AND BEAUTY|CLEANING SUPPLIES|ENTERTAINMENT ELECTRONICS|PET|BABY|STATIONERY|SPECIALTY|T|F|N)$/;

  // "GV WHL MLK  007874235186 F" -> "GV WHL MLK"
  function cleanName(s) {
    return s
      .replace(/\s+(?:NewPRC|CANCEL)\s*$/i, "")
      .replace(/\b[TIl1][O0]\s?LB\b/g, "10LB") // "TOLB"
      .replace(/[$|_~*=“”"«»{}\[\]<>\\]+/g, " ")
      .replace(/\b[\dOoIlSB]*\d{5}[\dOoIlSB]*[A-Z]{0,2}\b/g, " ") // barcodes and item numbers
      .replace(/^\s*(?:\d{1,2}\s+(?=\D))?/, (m) => (/^\s*\d+\s+$/.test(m) && !/^\s*\d+\s+(?:LB|OZ|CT|PK|GAL|PC|UP)\b/i.test(s) ? "" : m))
      .replace(/^\s*(?:SC|WT|DP)\s+(?=[A-Z0-9])/, "") // Shoppers Club, weighed, deposit
      .replace(/(?<!\bVIT(?:AMIN)?)(?:\s+(?:[FNTXOBAPREHI]|TF|K[FI]|[FN][FNTSCB]|TA|TFP|NF))+\s*$/i, "") // tax flags left at the end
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
  const PLAIN = /^(WHOLE|FRESH|SAVE|SUPER|FAMILY|FARM|FARMERS|GREEN|INDIAN|ASIAN|INTERNATIONAL)$/; // also on items: "WHOLE MILK" isn't Whole Foods
  const GENERIC = /^(THE|STORE|STORES|SHOP|MARKET|SUPERMARKET|GROCERY|GROCERIES|FOOD|FOODS|HALAL|MEAT|MEATS|INC|LLC|AND|OF|MART)$/;
  function findStore(texts, stores) {
    // only the top and the bottom name the store: in between, "Wegmans" can be a brand name on an item
    const near = [...texts.slice(0, 10), ...texts.slice(-8)].map(key);
    for (const s of stores) {
      const words = key(s.n).split(" ").filter((w) => w.length > 1);
      const own = words.filter((w) => !GENERIC.test(w));
      const want = own.length && !own.every((w) => PLAIN.test(w)) ? own : words;
      if (!want.length) continue;
      const joined = want.join("");
      const hit = near.some((t) => {
        const ws = t.split(" ");
        const has = (w) => ws.some((x) => (w.length >= 6 ? oneOff(x, w) || x === w + "S" : x === w));
        return want.every(has) || (joined.length >= 6 && t.replace(/ /g, "").includes(joined));
      });
      if (hit) return s.id;
    }
    const name = layoutStore(texts);
    return (name && stores.find((s) => key(s.n).replace(/ /g, "").includes(name.toUpperCase().replace(/[^A-Z]/g, "")))?.id) || null;
  }
  // the logo is often unreadable, but the words and the layout give these away
  const LAYOUT = [
    ["Sam's Club", /\bSAM ?S CLUB\b|\bCLUB MANAGER\b/],
    ["Walmart", /\bST.{0,2} \d+ [O0]P.{0,2} \d+|\bTC.? \d{4} \d{4}|SAVE MONEY LIVE BETTER|LOW PRICES YOU CAN TRUST/],
    ["Wegmans", /(?:(?:^|\n)(?:SC )?(?:\d{4,6} )?W(?:EG|G|B) [A-Z]{2}[^]*){3}|\bSHOPPERS CLUB\b|\bDAY YOU GET \w{2,4} BEST\b|\b\d\d \d\d \d\d [O0]{0,2}P .{0,2}\d{5,6}\b/],
    ["Aldi", /\bHELP ALDI\b|(?:\d \d\d F[ABC]\b[^]*){3}|\bTELL ALDI\b|\bLIKE ALDI\b|\bALDI (?:US|TRUTH)\b/],
    ["Kroger", /\bKROGER (?:SAVINGS|PLUS)\b|\bCASHIER WAS CHEC\b/],
    ["Publix", /\bSAVINGS AT PUBLIX\b/],
    ["Whole Foods", /(?:^|\n)WHOLE\nFOODS\b|\bSAVINGS WITH PRIME\b|\bWFM COM\b|\bNET SALES\b|\b365 (?:[O0]G|WFM)\b|\bHEALTHIEST GROCERY\b/],
    ["Costco", /(?:^|\n).{0,3}WHOLESALE\n|\bBOTTOM OF BASKET\b|\bBOB COUNT\b|\bTPD \d|\bINSTANT SAVINGS\b|\bSHOP CARD\b|(?:\bKS [A-Z]{3}[^]*){3}/],
    ["Target", /\bEXPECT M\w{2,3} PAY LESS\b|\bTARGET (?:COM|PHARMACY|CIRCLE)\b|\bRED ?CARD\b|(?:^|\n)HEALTH BEAUTY COSMETICS\b/],
    ["Trader Joe's", /\bTRADER JOE/],
    // "Spicy and Fresh Bazaar" in tiny print under the logo, or the shop's phone number
    ["Spresh", /\b[SB]P?\w{1,4} AND \w{2,3}SH B\w{0,3}AR\b|\b716 836 0200\b/],
  ];
  // other big stores, by the name at the top
  const CHAIN = /^(?:.{0,4} |O|W)?(ASDA|SAFEWAY|PUBLIX|MEIJER|FOOD ?LION|SHOP ?RITE|ALBERTSONS|H E B|HEB|WINCO|HARRIS TEETER|GIANT EAGLE|GIANT|STOP SHOP|STOP AND SHOP|PRICE CHOPPER|TOPS|LIDL|SPROUTS|HY VEE|FRED MEYER|RALPHS|COSTCO|TARGET|KROGER|W?EGMANS|ALDI|WALMART|WHOLE ?FOODS|TRADER ?JOE ?S|SAFEWAYS|BROOKSHIRE ?S|BJ ?S|GROCERY ?OUTLET|KEY FOOD|WEIS|MARKET BASKET|PRICE ?RITE|SMART FINAL|SMART AND FINAL|SAVE MART|QFC|FRY ?S|KING SOOPERS|CITY MARKET|FRESH THYME|NATURAL GROCERS|H MART|99 RANCH|STATER BROS|VONS|ACME|JEWEL OSCO|SHAW ?S|HANNAFORD|INGLES|PIGGLY WIGGLY|WINN ?DIXIE|DOLLAR GENERAL|DOLLAR TREE|FAMILY DOLLAR|WALGREENS|CVS|RITE AID|AMAZON FRESH)\b/;
  function layoutStore(texts) {
    const top = texts.slice(0, 12).map((t) => CHAIN.exec(key(t))?.[1]).find(Boolean);
    const known = { "FOOD LION": "Food Lion", FOODLION: "Food Lion", "SHOP RITE": "ShopRite", SHOPRITE: "ShopRite", HEB: "H-E-B", "H E B": "H-E-B", "TRADER JOE S": "Trader Joe's", "TRADERJOE S": "Trader Joe's", TRADERJOES: "Trader Joe's", EGMANS: "Wegmans", WHOLEFOODS: "Whole Foods", "HY VEE": "Hy-Vee", "STOP SHOP": "Stop & Shop", "STOP AND SHOP": "Stop & Shop", WINCO: "WinCo", SAFEWAYS: "Safeway", BROOKSHIRES: "Brookshire's", "BROOKSHIRE S": "Brookshire's", BJS: "BJ's", "BJ S": "BJ's", GROCERYOUTLET: "Grocery Outlet", PRICERITE: "Price Rite", "SMART FINAL": "Smart & Final", "SMART AND FINAL": "Smart & Final", QFC: "QFC", FRYS: "Fry's", "FRY S": "Fry's", CVS: "CVS", SHAWS: "Shaw's", "SHAW S": "Shaw's", WINNDIXIE: "Winn-Dixie" };
    if (top) return known[top] || top.toLowerCase().replace(/(^| )[a-z]/g, (c) => c.toUpperCase());
    const all = texts.map(key).join("\n");
    return LAYOUT.find(([, re]) => re.test(all))?.[0] || null;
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

  // the item number on a line: Walmart's 12 digits ("007874235186"), a produce number ("000000004011KI" is 4011), or
  // the short number a store like Costco prints in front of the name
  function codeOf(text, numbered) {
    const long = /\b(\d{10,14})(?!\d)/.exec(text)?.[1];
    if (long) return /^0{5,}[1-9]\d{3,4}$/.test(long) ? long.replace(/^0+/, "") : long;
    if (/^\d{4,9}$/.test(text)) return text;
    return (numbered && /^\W*(?:[A-Z]{1,2}\s+)?(\d{2,7})\s+[A-Za-z]/.exec(text)?.[1]) || null;
  }
  // "BALANCE 29 74": on a total, a space between two numbers is the point
  const spaced = (text) => {
    const m = /\s\$?(\d{1,3}) (\d{2})\W*$/.exec(text);
    return m && +(m[1] + "." + m[2]) > 0 ? +(m[1] + "." + m[2]) : null;
  };

  const BARE = /^\W*(?:[A-Z]{1,2}\s+)?\d{4,9}\s+[A-Za-z]{3}/;
  // ---------- the whole receipt ----------
  const tidy = (t) =>
    String(t)
      .replace(/[—–−]/g, "-")
      .replace(/£\s?/g, "$")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^\W*was \$?\d+[.,]\d\d now (?=\$?\d)/i, "") // "was 9.49 now 5.50": only the second is paid
      .replace(/(\d[.,]\d{2}-?) CT$/, "$1 T"); // Meijer's tax flag, not a count
  // Safeway and Albertsons print two prices, "Price" and "You Pay", and the savings again on the next line, with the count
  // in front of the name (its @ is read as 0, 8 or 9): "20 SIMPLY PEACH  7.98  6.00 S". Only what's paid stays on the line
  function twoPrices(lines) {
    // an order from a store's website: "LEMONS  $0.69  Qty: 3  $2.07"
    for (const l of lines) {
      const m = /^(.*[A-Za-z]{3}.*?)\s\$?\d+\.\d{2}\sQty:? ?(\d+(?:\.\d+)?) ?([lI1]b|oz|gal)?\s\$?(\d+\.\d{2})$/i.exec(l.text);
      if (m) Object.assign(l, { text: m[1] + " " + m[4], n: /b$/i.test(m[3] || "") || Number.isInteger(+m[2]) ? +m[2] : 1, lb: /b$/i.test(m[3] || "") });
    }
    const from = lines.findIndex((l) => /\bYOU PAY\b/i.test(l.text));
    if (from < 0 || !/\bPRICE\b/i.test(lines[from].text)) return;
    const stop = lines.findIndex((l, i) => i > from && /\bBAL ?L?ANCE\b/i.test(l.text));
    for (let i = (stop < 0 ? lines.length : stop) - 1; i > from; i--) {
      const l = lines[i];
      if (/\bSAVIN|\bST[O0]\w{2} C[O0]UP|\bC[O0]UP[O0]N\b/i.test(l.text)) {
        lines.splice(i, 1);
        continue;
      }
      const m = /^(.*[A-Za-z]{2}.*?)\s\$?(\d{1,3}[.,]\d{2})\s(\$?\d{1,3}[.,]\d{2}(?:\s?[A-Z0-9]{1,2})?)$/.exec(l.text);
      if (!m) continue;
      let name = m[1];
      const n = /^((?:\S*\d{4,}\S*\s)?)(\d{1,2})(?: ?@|[0689\u00a9\u00ae])\s(?=[A-Z])/.exec(name) || /^(\S*\d{4,}\S*\s)(\d)\s(?=[A-Z])/.exec(name);
      if (n) name = n[1] + name.slice(n[0].length);
      l.text = name + " " + m[3];
      l.was = +m[2].replace(",", ".");
      if (n && +n[2] > 0) l.n = +n[2];
    }
  }
  function parseReceipt(input, { stores = [], today = null } = {}) {
    const lines = (input || [])
      .map((l) => (typeof l === "string" ? { text: l, conf: 100 } : { text: String(l?.text ?? ""), conf: +(l?.conf ?? 100), y: l?.y, h: l?.h }))
      .map((l) => ({ ...l, text: tidy(l.text) }))
      .filter((l) => l.text);
    // where prices under a dollar are printed ".50 F", "50 F" is one that lost its point
    if (lines.some((l) => /[A-Z]{3} \.\d{2} [FTBN]$/.test(l.text)))
      for (const l of lines) if (/[A-Z]{3} \d{2} [FTBN]$/.test(l.text)) Object.assign(l, { text: l.text.replace(/ (\d{2} [FTBN])$/, " .$1"), conf: Math.min(l.conf, SURE - 1) });
    twoPrices(lines);
    // Kroger's stores print the sale's minus in front of the price: "PORK LOIN  -$ 10.33 F", and the savings below it
    if (lines.some((l) => /\bLOYALTY SAV/i.test(l.text))) for (const l of lines) if (!/\bSAV/i.test(l.text)) l.text = l.text.replace(/\s-\s?\$\s?(?=\d+[.,]\d{2} ?[A-Z]?$)/, " ");
    const texts = lines.map((l) => l.text);
    const items = [];
    let deposit = 0, // for bottles and bags: paid, but not a product
      tax = 0,
      subtotal = null,
      total = null,
      card = null, // what the card paid
      pend = null, // a name whose price is on the next line: { name, raw, conf }
      ahead = null, // a "2 @ 1.49" line that came before its item
      taxAt = 0,
      voided = false, // the line above says the next one is taken back
      above = null; // an item number on a line of its own, above its item
    const maybes = []; // money off without a minus: [item, amount], settled by the total
    // Costco and others print an item number in front of every name; "365 BALSAMIC" or "7UP" on its own is a name
    const NUMBERED = /^\W*(?:[A-Z]{1,2}\s+)?\d{2,9}\s+[A-Za-z]/i,
      priced = lines.filter((l) => endPrice(l.text)?.n > 0 && ![SUBTOTAL, TAX, TOTAL, SKIP].some((re) => re.test(money(l.text)))),
      numbered = priced.length > 2 && priced.filter((l) => NUMBERED.test(l.text)).length >= priced.length / 2;
    const add = (name, raw, price, how, d) => {
      const priceRaw = line; // the line the price is on, which can be the one below the name
      if (numbered && name && NUMBERED.test(raw))
        name = name
          .replace(/^[A-Z]{1,2}\s+(?=[A-Z0-9])/i, (m) => (/^\W*[A-Z]{1,2}\s+\d/i.test(raw) ? "" : m))
          .replace(/^\d{2,7}\s+(?=[A-Za-z])/, "")
          .replace(/\s[I1F]$/, "");
      items.push({
        name: name || "Item",
        code: codeOf(raw, numbered) || above,
        y: how.y,
        h: how.h,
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
    // "0000325310 / 990929  2.40-", "TPD/1797225 2.00-": money off the item with that number
    const ofCode = (t) => {
      const m = /\/\s?(\d{3,7})\b/.exec(t);
      return m && items.findLast((x) => x.code === m[1]);
    };
    // an item (not a total or a payment) at this price
    const costs = (t, price) => !!t && Math.abs((endPrice(t)?.n ?? NaN) - price) <= 0.02 && ![SUBTOTAL, TAX, TOTAL, SKIP].some((re) => re.test(key(t)));
    const fits = (d, price) => (d && Math.abs(d.cost - price) <= 0.02 ? d : null);
    let line = "";
    for (const [i, { text, conf, y, h }] of lines.entries()) {
      line = text;
      const coded = BARCODE.test(text) || (numbered && /^\W*(?:[A-Z]{1,2}\s+)?\d{4,9}\s+[A-Za-z]/.test(text) && !SUBTOTAL.test(key(text))),
        k = coded ? key(text) : money(text),
        food = coded || FOODY.test(k);
      if (/^\W*\d{4,14}\W*$/.test(text)) {
        above = codeOf(text.replace(/\D/g, ""), false) || null;
        continue;
      }
      const p = endPrice(text);
      if (total != null || (items.length && /\bSAVINGS SUMMARY\b/.test(k))) break; // after the total come cards, points and offers
      if (PAID.test(k) && !food && !/\b(SAV|OFF|CASH BACK)/.test(k)) {
        if (p && p.n > 0 && items.length) card = card ?? p.n;
        pend = ahead = null;
        continue;
      }
      if (SUBTOTAL.test(k)) {
        const n = p?.n ?? spaced(text);
        if (n != null) subtotal = n;
        pend = ahead = null;
        continue;
      }
      // Safeway: "****  TAX  .51  BAL  3.47"
      const bal = /\bTAX\s+(\d*\.\d{2})\s+BAL\w*\s+(\d*[.,]?\d{2})\s*$/i.exec(text);
      if (bal) {
        tax = +bal[1];
        total = /[.,]/.test(bal[2]) ? num(bal[2]) : +bal[2] / 100;
        continue;
      }
      if (!food && (TAX.test(k) || (subtotal != null && FEE.test(text) && !/^-|\s-\$?\d/.test(text)))) {
        // the same tax again further down explains it: "A 8.250% TAX 3.63"
        if (p && p.n > 0 && !(p.n === tax && i - taxAt > 1)) {
          tax = /\bTOTAL TAX\b/.test(k) ? p.n : r2(tax + p.n);
          taxAt = i;
        }
        pend = ahead = null;
        continue;
      }
      // Publix's order total is before the tax, and its grand total after it
      if (/^ORDER TOTAL\b/.test(k) && texts.slice(i + 1, i + 5).some((t) => /^GRAND T[O0]TA[L1]\b/.test(key(t)))) {
        if (p) subtotal = p.n;
        pend = ahead = null;
        continue;
      }
      if (!coded && TOTAL.test(k) && !/\bSAV|\bITEMS?\b|\bDISC|\bNUMBER\b/.test(k)) {
        const n = p?.n ?? spaced(text);
        if (n > 0 || (n === 0 && items.length && Math.abs(items.reduce((a, x) => a + x.paid, 0)) < 0.005)) total = n;
        pend = ahead = null;
        continue;
      }
      if (!food && SKIP.test(k) && !COUPON.test(k)) {
        pend = null;
        continue;
      }
      if (/\bSAVED \d+ \d\d OFF \d/.test(k) || (!items.length && /^(SPECIALS|COUPONS|SAVINGS)\b/.test(k))) continue;
      // bottle deposits, bag fees
      if (DEPOSIT.test(k) && p && !/\bTOTAL\b/.test(k)) {
        deposit = r2(deposit + p.n);
        pend = ahead = null;
        continue;
      }
      if (/^YOUR CASHIER\b|^(?:ITEMS?|\d+ ITEMS?|SPECIALS|ITEM PRICE|PURCHASE)(?: PRICE)?(?: [\d ]+)?$|\bORIG \d+ \d\d EA\b/.test(k)) continue;
      if (!coded && INFO.test(k) && !(p?.n < 0) && !COUPON.test(k) && !detail(text)) continue;
      // "2.66 lb @ .54/lb  1.44": belongs to the name above it, to the item above it, or to the item that follows
      // "0.7595 @ $4.99": pounds, though it doesn't say so
      const lbs = /^(\d{1,2}\.\d{2,4}) ?@ ?\$?(\d{1,3}\.\d{2}) ?\/?$/.exec(text),
        over = lbs && items.findLast((x, j) => j >= items.length - 1 && x.qty === 1 && Math.abs(x.price - lbs[1] * lbs[2]) <= 0.02);
      if (over) {
        over.qty = Math.round(lbs[1] * 1000) / 1000;
        over.unit = "lb";
        continue;
      }
      const d = detail(text);
      if (d) {
        // "2 @ 1.49" alone: its last price is the price each, not what the line cost
        const whole = p && detail(p.before),
          cost = whole ? p.n : null;
        const own = cleanName(whole ? whole.rest : d.rest),
          at = { conf, fixed: !!whole && p.fixed, y, h },
          last = items.at(-1);
        if (letters(own) >= 3 && !/^(EA|EACH|LBS?|FOR|NET|TARE|WT)$/i.test(own)) {
          if (cost != null) add(own, text, cost, at, d);
          else pend = { name: own, raw: text, conf, d };
        } else if (cost == null && !(!pend && last?.qty === 1 && Math.abs(last.price - d.cost) <= 0.02) && costs(lines[i + 1]?.text, d.cost)) {
          ahead = d; // the next line costs exactly this: it's that item's, whatever name (or store) is above
        } else if (pend && (cost != null || d.cost > 0)) {
          add(pend.name, pend.raw, cost ?? d.cost, { conf: Math.min(conf, pend.conf), fixed: at.fixed, y, h }, d);
          pend = null;
        } else if (last && !last.off && last.qty === 1 && Math.abs(last.price - (cost ?? d.cost)) <= 0.02) {
          last.qty = d.qty;
          last.unit = d.unit;
        } else ahead = { ...d, cost: cost ?? d.cost };
        continue;
      }
      // Whole Foods: "Qty 4 Reg $3.49 ea" under the item it's about
      const ea = /^QTY[\s:.]*(\d{1,2})\s+(?:REG\s+)?\$?\d{1,3}\.\d{2}\s*EA\.?$/i.exec(text);
      if (ea) {
        if (!pend && items.length && items.at(-1).qty === 1) items.at(-1).qty = +ea[1] || 1;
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
        if (PART.test(k)) {
          pend = null;
          continue;
        }
        if (VOID.test(k)) {
          voided = true;
          continue;
        }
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
      if (voided && p.n > 0 && !items.some((x) => x.price === p.n && x.name === name)) voided = false;
      if (!coded && p.n > 0 && items.length && COUPON.test(k)) {
        const about = ofCode(text) || items.at(-1);
        maybes.push([about, p.n]);
        about.unsure = true;
        pend = null;
        continue;
      }
      if (p.n < 0 || voided) {
        const cutBy = Math.abs(p.n),
          code = codeOf(text, numbered),
          // taken back: the same item at the same price, which can be further up
          back = voided || VOID.test(k) || coded ? items.findLast((x) => Math.abs(x.paid - cutBy) < 0.005 && (VOID.test(k) || (code && x.code === code) || x.name === name)) : null,
          last = ofCode(text) || (subtotal == null && items.at(-1)); // below the subtotal it's money off everything
        voided = false;
        if (back) items.splice(items.indexOf(back), 1);
        // paper coupons are rung up at the end, for anything on the receipt
        else if (last && cutBy <= last.paid + 0.004 && !/\bSCANNED COUPON\b/.test(k)) {
          last.off = r2(last.off + cutBy);
          last.paid = r2(last.price - last.off);
          if (conf < SURE || p.fixed) last.unsure = true;
        } else {
          // a discount on the whole receipt
          add(named ? name.replace(/^[MHSV]C\s+(?=SCANNED)/, "") : "Discount", text, -cutBy, { conf, fixed: p.fixed, y, h });
        }
        pend = null;
        continue;
      }
      // "WAS 5.00", "REG 3.99": what it used to cost, not another item
      if (/^(WAS|REG(ULAR)?|ORIG(INAL)?|COMPARE)\b/.test(k) || (OFF.test(k) && /^(YOU |SHOPPERS CLUB |MEMBER |TOTAL )?SAV/.test(k))) continue;
      if (named) {
        const { was, n, lb } = lines[i];
        add(name, text, p.n, { conf, fixed: p.fixed, lead: q.lead, y, h }, fits(ahead, p.n) || said || (n ? { qty: n, unit: lb ? "lb" : "each", cost: p.n } : null));
        if (was > p.n) Object.assign(items.at(-1), { price: was, off: r2(was - p.n) });
      }
      else if (pend) add(pend.name, pend.raw, p.n, { conf: Math.min(conf, pend.conf), fixed: p.fixed, y, h }, pend.d || fits(ahead, p.n) || said);
      else if (/^\W*\d+([.,]\d+)? \d/.test(text)) continue; // "19 1.940 0.44": a weight that couldn't be read
      else add("", text, p.n, { conf, fixed: true, y, h }); // a price with no readable name
      pend = ahead = above = null;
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
      let run = tax + deposit;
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
    // a price without a name that is about as much as everything above it: what the card paid, its line half covered
    if (total == null && card == null && subtotal == null) {
      let run = 0;
      for (const [i, x] of items.entries()) {
        if (i > 2 && x.name === "Item" && x.paid >= run - 0.005 && x.paid < 1.13 * run) {
          total = x.paid;
          tax = r2(total - run);
          guessed = true;
          items.length = i;
          break;
        }
        run += x.paid;
      }
    }
    tax = r2(tax + deposit);
    total = total ?? card;
    // white on black, and not read. A subtotal can have the deposits in it already
    if (total == null && subtotal > 0 && tax > 0) total = r2(subtotal + tax - (Math.abs(items.reduce((a, x) => a + x.paid, deposit) - subtotal) < 0.005 ? deposit : 0));
    // "FS" (food stamps) and "SCL FS" (scale) in front of the names
    if (items.length > 2 && items.filter((x) => /^(?:SCL )?FS [A-Z0-9]/.test(x.name)).length > 0.5 * items.length) for (const x of items) x.name = x.name.replace(/^(?:SCL )?FS\s+(?=[A-Z0-9])|^SCL\s+/, "");
    // "Item Count: 7" says more was bought than the lines do: a number in front of a name wasn't read
    const many = +(/^ITEM COUNT (\d{1,3})$/.exec(texts.map(key).find((k) => /^ITEM COUNT \d/.test(k)) || "") || [])[1];
    if (many > items.reduce((a, x) => a + (x.unit === "lb" ? 1 : x.qty), 0)) for (const x of items) if (x.unit !== "lb" && x.qty === 1) x.unsure = true;
    // "CURRY LEAVES  W": the same letter after every name
    if (items.length > 3 && items.filter((x) => /[A-Z0-9)] W$/.test(x.name)).length > 0.6 * items.length) for (const x of items) x.name = x.name.replace(/ W$/, "").trim();
    // Sam's Club's flag F touches the names: "ALMOND MILKF"
    if (items.length > 3 && items.filter((x) => /[A-Z0-9]F$/.test(x.name)).length > 0.6 * items.length) for (const x of items) x.name = x.name.replace(/([A-Z0-9])F$/, "$1").trim();
    // coupons without a minus: taken off, unless the receipt only adds up without them
    const paid = () => items.reduce((a, x) => a + x.paid, 0),
      right = () => [total == null ? null : total - tax, subtotal].some((n) => n != null && Math.abs(n - paid()) < 0.005);
    if (maybes.length && !right())
      for (const [x, n] of maybes) {
        if (!items.includes(x)) continue;
        x.off = r2(x.off + n);
        x.paid = r2(x.price - x.off);
      }
    // one numbered item has no price (a pen went over it), and one price is missing: they belong together
    const short = r2((subtotal ?? (total == null ? 0 : total - tax)) - paid()),
      bare = lines.filter((l) => BARE.test(l.text) && !endPrice(l.text) && !detail(l.text) && !items.some((x) => x.raw === l.text));
    if (numbered && short > 0.2 && short < 60 && bare.length === 1) {
      line = bare[0].text;
      const after = texts.slice(lines.indexOf(bare[0]) + 1),
        at = items.findIndex((x) => after.includes(x.priceRaw));
      add(cleanName(line.replace(/^\W*(?:[A-Z]{1,2}\s+)?\d{4,9}\s+/, "").replace(/\s\S{0,3}[.,]\S{0,2}$/, "")), line, short, { ...bare[0], conf: 0 });
      if (at >= 0) items.splice(at, 0, items.pop());
    }
    // the tax couldn't be read, but the items make up the subtotal: the rest is tax
    if (total != null && subtotal != null && Math.abs(subtotal - deposit - paid()) < 0.005 && total - subtotal >= 0 && total - subtotal < 0.13 * subtotal) tax = r2(total - subtotal + deposit);
    if (total != null && subtotal != null && !deposit && Math.abs(subtotal - paid()) < 0.005 && total - subtotal >= 0 && total - subtotal < 0.13 * subtotal) tax = r2(total - subtotal);
    const store = findStore(texts, stores);
    const sumItems = r2(items.reduce((a, x) => a + x.paid, 0));
    return { store, storeName: store ? null : layoutStore(texts) || guessStore(lines), date: findDate(texts, today), items, tax, subtotal, total, card, guessed, sold: soldCount(texts), ...check(sumItems, tax, total) };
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
      settle(best, [got, ...all.map((x) => x.r)].filter((r) => r !== best));
    }
    // what this reading missed and another one has
    for (const f of ["store", "date", "sold"]) best[f] = best[f] ?? common(all.map((x) => x.r[f]).filter((v) => v != null));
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
        const alts = priced.filter((x) => x.n !== n && x.n > 0);
        return { text: l.text, conf: alts.length ? Math.min(l.conf, SURE - 1) : l.conf, y: r.y, h: r.h };
      });
  }
  // The receipt doesn't add up, but it says itself what the items cost together. One change that makes it right is
  // taken and marked unsure: another price seen for an item, an item only another reading has, or a line that isn't
  // one, or else two prices seen for two items. Only when there is a single way to do it: wrong prices can cancel out.
  function settle(r, others) {
    const all = [r, ...others],
      total = common(all.map((o) => o.total).filter((v) => v != null)) ?? common(all.map((o) => o.card).filter((v) => v != null)),
      sub = common(all.map((o) => o.subtotal).filter((v) => v != null));
    const S = r2(r.items.reduce((a, x) => a + x.paid, 0)),
      near = (a, b) => a.y != null && b.y != null && Math.abs(a.y - b.y) < 0.6 * Math.min(a.h || 0.01, b.h || 0.01);
    // what the items should come to, and the tax and the total that go with it
    const aims = [];
    const aim = (sum, tax, of) => sum > 0 && tax >= 0 && tax < 0.13 * sum && !aims.some((a) => a.sum === r2(sum)) && aims.push({ sum: r2(sum), tax: r2(tax), total: r2(of) });
    if (total != null) for (const tax of new Set(all.map((o) => o.tax))) aim(total - tax, tax, total);
    if (total != null && sub != null) aim(sub, total - sub, total);
    else if (sub != null) aim(sub, r.tax, sub + r.tax);
    const ways = [];
    for (const a of aims) {
      const gap = r2(a.sum - S);
      if (!gap) {
        ways.length = 0;
        ways.push({ a });
        break;
      }
      for (const x of r.items) {
        for (const o of others) {
          const y = o.items.find((y) => near(x, y));
          if (y && y.price > 0 && Math.abs(y.paid - x.paid - gap) < 0.005) ways.push({ a, x, y });
        }
        if (x.unsure && x.paid > 0 && r.items.length > 2 && Math.abs(x.paid + gap) < 0.005) ways.push({ a, x });
      }
      for (const o of others)
        for (const y of o.items) if (gap > 0 && y.y != null && Math.abs(y.paid - gap) < 0.005 && !r.items.some((x) => near(x, y))) ways.push({ a, y });
    }
    const one = ways.filter((w, i) => ways.findIndex((v) => v.a === w.a && v.x === w.x && (v.y === w.y || (v.y && w.y && v.y.paid === w.y.paid && (v.x || near(v.y, w.y))))) === i);
    if (!one.length) {
      // two prices that both read differently another time, in the only pair that makes it right
      const pairs = [];
      for (const a of aims.slice(0, 1)) {
        const swaps = r.items.flatMap((x) => {
          const seen = others.map((o) => o.items.find((y) => near(x, y))).filter((y) => y && y.price > 0 && y.paid !== x.paid);
          return seen.filter((y, i) => seen.findIndex((z) => z.paid === y.paid) === i).map((y) => ({ x, y, d: y.paid - x.paid }));
        });
        for (const [i, s] of swaps.entries()) for (const t of swaps.slice(i + 1)) if (s.x !== t.x && Math.abs(s.d + t.d - (a.sum - S)) < 0.005) pairs.push([a, s, t]);
      }
      if (pairs.length === 1) {
        const [a, ...two] = pairs[0];
        for (const { x, y } of two) Object.assign(x, { price: y.price, off: y.off, paid: y.paid, unsure: true });
        return void Object.assign(r, { tax: a.tax, total: a.total }, check(a.sum, a.tax, a.total));
      }
    }
    if (one.length !== 1) {
      if (total != null && r.total == null) Object.assign(r, { total }, check(S, r.tax, total));
      return;
    }
    const { a, x, y } = one[0];
    if (x && y) Object.assign(x, { price: y.price, off: y.off, paid: y.paid, unsure: true });
    else if (x) r.items.splice(r.items.indexOf(x), 1);
    else if (y) {
      const at = r.items.findIndex((z) => z.y > y.y);
      r.items.splice(at < 0 ? r.items.length : at, 0, { ...y, unsure: true });
    }
    Object.assign(r, { tax: a.tax, total: a.total }, check(r.items.reduce((a, x) => a + x.paid, 0), a.tax, a.total));
  }
  // sum and diff again after the user fixes something on the review screen
  function check(itemsSum, tax, total) {
    const sum = r2(itemsSum + (tax || 0));
    return { sum, diff: total == null ? null : r2(total - sum) };
  }

  // ---------- which product a receipt name means ----------
  // Nothing here knows your products: these lists only say how receipts write things. A receipt name is put in full
  // words and those are compared with the names in your Price list. When in doubt the answer is "Is this ...?".
  // The short forms receipts use; anything else is matched by its letters (CHKN -> chicken)
  const SHORT = {
    rsn: "raisin", rsns: "raisin", macaron: "macaron", frnch: "french", vngr: "vinegar", drs: "dressing", olv: "olive", oliv: "olive", ckie: "cookie", whl: "whole", mlk: "milk", org: "organic", og: "organic", orgnc: "organic", chkn: "chicken", ckn: "chicken", chk: "chicken", chckn: "chicken", brst: "breast", brsts: "breast", brs: "breast", bst: "breast", thgh: "thigh", thig: "thigh",
    drmstk: "drumstick", drum: "drumstick", tndr: "tenderloin", tndrln: "tenderloin", tenderlo: "tenderloin", tender: "tenderloin", bnls: "boneless", bnlss: "boneless", bl: "boneless", bnl: "boneless", sknls: "skinless", sknlss: "skinless", sl: "skinless",
    grnd: "ground", grd: "ground", gr: "ground", cutlt: "cutlet", cutl: "cutlet", cutlts: "cutlet", bf: "beef", bnna: "banana", bnn: "banana", tom: "tomato", toms: "tomato", tomat: "tomato", grp: "grape", pot: "potato", ptto: "potato", potat: "potato", onn: "onion", oni: "onion", grn: "green", rd: "red", ylw: "yellow", yel: "yellow", yllw: "yellow", wht: "white",
    blk: "black", brn: "brown", swt: "sweet", chs: "cheese", chz: "cheese", chse: "cheese", chees: "cheese", ched: "cheddar", chd: "cheddar", chdr: "cheddar", chddr: "cheddar", chedd: "cheddar", mozz: "mozzarella", parm: "parmesan", parmesn: "parmesan",
    shp: "sharp", shrp: "sharp", xshp: "extra sharp", shr: "shredded", shrd: "shredded", shred: "shredded", slcd: "sliced", slcs: "sliced", slc: "sliced", sli: "sliced", btr: "butter", bttr: "butter", bttrmlk: "buttermilk", brd: "bread", brea: "bread", ww: "whole wheat",
    yog: "yogurt", ygrt: "yogurt", ygt: "yogurt", yogt: "yogurt", yogrt: "yogurt", yoghurt: "yogurt", grk: "greek", flr: "flour", sgr: "sugar", veg: "vegetable", oj: "orange juice", jce: "juice", juic: "juice", jui: "juice", avo: "avocado", avoc: "avocado",
    strwbry: "strawberry", strwbrry: "strawberry", strawb: "strawberry", straw: "strawberry", strw: "strawberry", strbry: "strawberry", blubry: "blueberry", bluebry: "blueberry", blueb: "blueberry", raspb: "raspberry", spearmint: "spearmint gum", raspbry: "raspberry", raspbrry: "raspberry", ltc: "lettuce", lett: "lettuce", ltuce: "lettuce", rom: "romaine", spin: "spinach",
    pnt: "peanut", pb: "peanut butter", crm: "cream", crmy: "creamy", lg: "large", lrg: "large", lge: "large", bsmti: "basmati", bsmt: "basmati", ppr: "pepper", pepp: "pepper", peps: "pepper", grlc: "garlic", cuke: "cucumber", cuc: "cucumber", cucmbr: "cucumber", cilntro: "cilantro", cilan: "cilantro",
    broc: "broccoli", brocc: "broccoli", brcl: "broccoli", caul: "cauliflower", caulif: "cauliflower", carr: "carrot", appl: "apple", apl: "apple", ons: "onion", pprs: "pepper", pepprs: "pepper", jasm: "jasmine", hrts: "heart", ban: "banana", bban: "banana", apls: "apple", orng: "orange", orngs: "orange", hcrisp: "honeycrisp", hnycrsp: "honeycrisp", sdls: "seedless", sdlss: "seedless", seedle: "seedless", seedl: "seedless", seedls: "seedless", mush: "mushroom", mshrm: "mushroom", mushrm: "mushroom",
    asprgs: "asparagus", aspar: "asparagus", zuc: "zucchini", zucc: "zucchini", rf: "reduced fat", ff: "fat free", nf: "nonfat", vit: "vitamin", uns: "unsalted", unslt: "unsalted", unsltd: "unsalted", sltd: "salted", slt: "salt", trky: "turkey", trk: "turkey", saus: "sausage", sausg: "sausage",
    jal: "jalapeno", jalap: "jalapeno", chil: "chili", chile: "chili", chilli: "chili", cof: "coffee", coff: "coffee", spag: "spaghetti", sauc: "sauce", wrp: "wrap", chickn: "chicken", tky: "turkey", cott: "cottage", hrt: "heart", bellas: "bella", pepercrn: "peppercorn", artchk: "artichoke", itln: "italian", italn: "italian", beverag: "beverage", sq: "squash", cm: "cream", dand: "dandelion", lavend: "lavender", prbtc: "probiotic", prebtc: "prebiotic", flss: "floss", hbscus: "hibiscus", greentea: "green tea", crackr: "cracker", burito: "burrito", pers: "persian", cndtnr: "conditioner", cnditinr: "conditioner", bisq: "bisque", marin: "marinara", clvr: "clover", ja: "jack", tnders: "tender", tnder: "tender", blbrry: "blueberry", mng: "mango", keit: "keitt", drgnfrt: "dragon fruit", msct: "muscat", gng: "ginger", grssfd: "grassfed", kfr: "kefir", kmbch: "kombucha", sala: "salad", sorbt: "sorbet", clby: "colby", brkfst: "breakfast", ket: "ketchup", ppr: "pepper", blck: "black", squas: "squash", cooki: "cookie", evoo: "extra virgin olive oil", olv: "olive", but: "butter", bkd: "baked", btton: "button", gree: "green", garl: "garlic", tortil: "tortilla", tam: "tamale", strawberr: "strawberry", conditio: "conditioner", macadamia: "macadamia", smkd: "smoked", squeez: "squeeze", whl: "whole", vegie: "veggie", chuncks: "chunk", spnkopita: "spanakopita", mpl: "maple", yo: "yogurt", grk: "greek", raspbry: "raspberry", blueb: "blueberry", blubry: "blueberry", blues: "blueberry", hazlnt: "hazelnut", haznt: "hazelnut", hwc: "heavy whipping cream", chedr: "cheddar", mozza: "mozzarella", str: "strip", ricota: "ricotta", ck: "cake", ckie: "cookie", ckies: "cookie", choc: "chocolate", van: "vanilla", snk: "snack", drssng: "dressing", almd: "almond", almds: "almond", watr: "water", wtr: "water", acv: "apple cider vinegar", cran: "cranberry", crans: "cranberry", cukes: "cucumber", syrp: "syrup", dmstk: "drumstick", dmstks: "drumstick", drumstk: "drumstick", sndwch: "sandwich", sndwh: "sandwich", mdjl: "medjool", stk: "steak", stks: "steak", rnd: "round", bsc: "biscuit", bisc: "biscuit", dgfd: "dog food", dg: "dog", hvy: "heavy", whp: "whipping", whip: "whipping", psta: "pasta", salame: "salami", strawpres: "strawberry preserve", pres: "preserve", phl: "philadelphia", chix: "chicken", bnty: "bounty", frtsn: "fruit snack", frt: "fruit", crck: "cracker", crckr: "cracker", crckrs: "cracker", conditionr: "conditioner", shmp: "shampoo", frz: "frozen", froz: "frozen", spearmnt: "spearmint", rtsr: "rotisserie", lnchmt: "lunchmeat", tac: "taco", flakes: "flake", eggo: "waffle", eggowaffles: "waffle", zooanimalcr: "animal cracker", sce: "sauce", soya: "soy", mince: "ground", tiss: "tissue", facl: "facial", ndl: "noodle", ndls: "noodle", yogu: "yogurt", brocl: "broccoli", crois: "croissant", croiss: "croissant", backrib: "rib", tort: "tortilla", gran: "granulated", granu: "granulated", oats: "oat", hommus: "hummus", dress: "dressing", dtrgnt: "detergent",
    litr: "litter", littr: "litter", cki: "chicken", dmsk: "drumstick", dmsks: "drumstick", crum: "crumble", crumb: "crumb", twl: "towel", twls: "towel", grnola: "granola", brkfst: "breakfast", chdrs: "cheddar", mayo: "mayonnaise", must: "mustard", ketch: "ketchup", dtrg: "detergent", deod: "deodorant", deodrnt: "deodorant", tthpst: "toothpaste", napk: "napkin", papr: "paper", bttry: "battery", spnch: "spinach", ptatos: "potato", ptatoes: "potato", tomatos: "tomato", potatos: "potato", avocdo: "avocado", mshrms: "mushroom", clry: "celery", cabb: "cabbage", brussel: "brussels", zucch: "zucchini", asprg: "asparagus", pinapl: "pineapple", pineapp: "pineapple", wtrmln: "watermelon", cantlpe: "cantaloupe", clem: "clementine", clems: "clementine", tang: "tangerine", mand: "mandarin", nect: "nectarine", rasp: "raspberry", blkbry: "blackberry", blackb: "blackberry", cerl: "cereal", crl: "cereal", oatml: "oatmeal", tortla: "tortilla", bgl: "bagel", bgls: "bagel", mffn: "muffin", mffns: "muffin", pzza: "pizza", pizz: "pizza", sndw: "sandwich", shrmp: "shrimp", slmn: "salmon", tlpia: "tilapia", bcn: "bacon", turk: "turkey", prk: "pork", chp: "chop", chps: "chip", ptzl: "pretzel", pretz: "pretzel", popcrn: "popcorn", lemnade: "lemonade", smthie: "smoothie", hmms: "hummus", guac: "guacamole", mozzar: "mozzarella", chedr: "cheddar",
    orgn: "organic", organ: "organic", clnsr: "cleanser", deo: "deodorant", hnd: "hand", clnr: "cleaner", lotn: "lotion", ltn: "lotion", det: "detergent", detrg: "detergent", lav: "lavender", liq: "liquid", orgnl: "original", adv: "advanced", cocnt: "coconut", trt: "treat", trts: "treat", tpaste: "toothpaste", tpst: "toothpaste", prtn: "protein", prot: "protein", prote: "protein", shwr: "shower", hny: "honey", bdy: "body", wsh: "wash", scrb: "scrub", fcl: "facial", clnsng: "cleansing", pwd: "powder", pwdr: "powder", lmn: "lemon", chc: "chocolate", choco: "chocolate", spry: "spray", spr: "spray", shamp: "shampoo", shmpo: "shampoo", lndry: "laundry", dsh: "dish", tabs: "tablet", pwr: "power", vnla: "vanilla", chry: "cherry", sop: "soap", cfe: "coffee", cffe: "coffee", cinn: "cinnamon", cin: "cinnamon", supp: "supplement", rmvr: "remover", bby: "baby", mthwsh: "mouthwash", ital: "italian", chrcl: "charcoal", crml: "caramel", carml: "caramel", smkd: "smoked", rlf: "relief", mx: "mix", mag: "magnesium", caps: "capsule", msk: "mask", cttn: "cotton", skn: "skin", cer: "cereal", grpfrt: "grapefruit", ctrl: "control", almnd: "almond", pch: "peach", dshwshr: "dishwasher", dw: "dishwasher", swss: "swiss", buttr: "butter", creamr: "creamer", crmr: "creamer", tmto: "tomato", chee: "cheese", chse: "cheese", pto: "potato", enrg: "energy", enrgy: "energy", wps: "wipe", flvrd: "flavored", grnla: "granola", alm: "almond", sntzr: "sanitizer", sunscrn: "sunscreen", blm: "balm", kttn: "kitten", vanl: "vanilla", blck: "black", rspbry: "raspberry", unsw: "unsweetened", chick: "chicken", pnpl: "pineapple", ktchp: "ketchup", rstd: "roasted", butr: "butter", sge: "sausage", spk: "sparkling", sprk: "sparkling", sprklng: "sparkling", drd: "dried", mngo: "mango", mpl: "maple", syr: "syrup", whle: "whole", sdw: "sandwich", pumpk: "pumpkin", pmpkn: "pumpkin", fsh: "fish", crnch: "crunch", crnbry: "cranberry", trtla: "tortilla", strby: "strawberry", rnch: "ranch", rce: "rice", lmnd: "lemonade", tryki: "teriyaki", tstd: "toasted", sld: "salad", grvy: "gravy", crn: "corn", gngr: "ginger", sprd: "spread", snflwr: "sunflower", blbry: "blueberry", blbrry: "blueberry", stw: "stew", kmbch: "kombucha", vngr: "vinegar", brkfs: "breakfast", swch: "sandwich", icecrm: "ice cream", spcy: "spicy", crspy: "crispy", grld: "grilled", smth: "smooth", srdgh: "sourdough", dnt: "donut", dnts: "donut", strbry: "strawberry", hmbrgr: "hamburger", brgr: "burger", brgrs: "burger", mtbl: "meatball", mtbls: "meatball", pstr: "pastry", srln: "sirloin", ribey: "ribeye", tenderl: "tenderloin", waterm: "watermelon", rasin: "raisin", brrto: "burrito", brito: "burrito",
    poulet: "chicken", pollo: "chicken", boeuf: "beef", porc: "pork", poitrine: "breast", poit: "breast", lait: "milk", leche: "milk", oeuf: "egg", oeufs: "egg", huevos: "egg", fromage: "cheese", beurre: "butter", oignon: "onion", oignons: "onion", cebolla: "onion", tomate: "tomato", tomates: "tomato", carotte: "carrot", carottes: "carrot", laitue: "lettuce", champignon: "mushroom", champignons: "mushroom", fraise: "strawberry", fraises: "strawberry", riz: "rice", arroz: "rice", farine: "flour", sucre: "sugar", azucar: "sugar", saucisse: "sausage", saucisses: "sausage", saucis: "sausage", jambon: "ham", jamon: "ham", bifteck: "steak", moutarde: "mustard", yogourt: "yogurt", aguacate: "avocado", manzana: "apple", biere: "beer", cerveza: "beer",
  };
  // words that don't say what the product is: brands, sizes, packaging, and the codes stores start their names with
  const NOISE = /^(gv|great|value|mm|marketside|weg|wego|wegf|wegh|wegmans|wb|wbo|wg|wgo|fyfga|sc|dp|wt|mr|kro|ks|kirkland|signature|cv|og|wfm|tj|organic|fresh|large|small|medium|sm|med|jumbo|xl|bag|bagged|box|pack|pk|ct|cnt|count|oz|lb|gal|gallon|half|each|ea|pc|np|btl|bottle|jug|plastic|plas|plst|pla|qt|qrt|quart|pint|pt|tub|carton|bunch|bulk|loose|size|sz|family|fam|fp|usda|the|of|and|a|with|food|you|feel|good|about|natural|nat|premium|prem|classic|original|orig|brand|dozen|doz|dz|plain|pln|regular|reg|iodized|table|goya|tyson|perdue|dole|sunkist|horizon|lactaid|fairlife|hood|skippy|jif|philly|philadelphia|kraft|heinz|simply|tropicana|holland|eggland|driscoll|ps|lrw|we|wl|fn|fc|frm|[b-z]|halfgal|gg|mp|srbb|srbbs|wpo|bb|bh|br|th|prsl|psst|lucerne|luc|signature|sel|bowl|basket|bowlandbasket|marketpantry|favorite|day|simple|truth|pvl|sr|essential|everyday|creamery|creameries|non|usa|imported|\d.*)$/;
  // what a product can say about itself and still be that product: "red" and "sweet" onions are onions
  const words = (t) => new Set(t.split(" "));
  const KIND = Object.fromEntries(
    Object.entries({
      milk: "2% 1% skim whole reduced low lowfat nonfat skim fat free vitamin homogenized lactose percent",
      egg: "grade aa white brown cage free range omega pasture raised extra",
      butter: "salted unsalted sweet cream creamy crunchy smooth stick quarter fat reduced red cultured european euro style irish",
      yogurt: "greek whole lowfat nonfat low fat free vanilla strawberry blueberry peach chobani fage oikos yoplait stonyfield nonfat",
      cheese: "shredded sliced block sharp extra mild american",
      cheddar: "cheese shredded sliced block sharp extra mild white yellow",
      brie: "cheese double triple cream",
      feta: "cheese crumble crumbled",
      mozzarella: "cheese shredded sliced ball whole part skim low moisture",
      bread: "rye marble sourdough pumpernickel white wheat whole grain multigrain multi green sandwich sliced loaf honey",
      rice: "white long grain jasmine basmati extra",
      pasta: "spaghetti penne rotini elbow macaroni linguine fettuccine angel hair rigatoni ziti farfalle fusilli orzo shell bowtie cavatappi orecchiette gigli bucatini italian semolina",
      cereal: "raisin bran cheerio corn flake frosted honey honeycomb crunch",
      sugar: "granulated white pure cane",
      flour: "all purpose ap white unbleached bleached enriched",
      oil: "pure",
      chicken: "breast thigh tenderloin drumstick wing leg quarter boneless skinless whole cutlet split free range halal",
      breast: "boneless skinless cutlet split",
      thigh: "boneless skinless",
      beef: "lean grass fed chuck angus",
      salmon: "atlantic fillet filet portion wild caught farm raised sockeye",
      kiwi: "green gold super",
      chard: "red green rainbow swiss",
      apple: "gala fuji opal envy jazz empire mcintosh cortland ambrosia honeycrisp granny smith red green golden delicious pink lady braeburn macintosh mcintosh",
      banana: "yellow red",
      orange: "navel valencia cara",
      grape: "red green white black seedless",
      lemon: "yellow",
      lime: "persian green",
      mango: "red yellow ataulfo tommy",
      strawberry: "red pint quart",
      avocado: "hass has",
      onion: "red yellow white sweet vidalia spanish cooking brown pearl",
      potato: "red white yellow gold golden russet yukon idaho baking baby new",
      tomato: "red roma plum grape cherry cherub vine ripe beefsteak slicing campari on medley heirloom cluster mini sweet",
      pepper: "bell green red yellow orange mini sweet rainbow multi color",
      cucumber: "seedless seeded english mini persian garden select green long japanese hothouse",
      carrot: "baby whole cut peeled shredded orange",
      lettuce: "green red leaf romaine iceberg boston butter living heart head",
      spinach: "baby leaf flat",
      broccoli: "crown floret green",
      cauliflower: "white floret head",
      mushroom: "white baby bella cremini crimini whole sliced button portabella beech enoki shiitake oyster king cap cp prt bunashimeji maitake",
      garlic: "white peeled head",
      ginger: "root",
      cilantro: "leaf",
      coffee: "ground dark medium light roast k cup bean colombian breakfast blend house",
      tea: "black green",
      juice: "pulp calcium simply tropicana squeezed not from concentrate",
      ketchup: "tomato squeeze",
    }).map(([k, v]) => [k, words(v)]),
  );
  // words that make it another product, unless yours has the word too: "TOMATO SOUP" isn't tomatoes
  const OTHER = words(
    "croissant quiche sub waffle wafer biscuit pastry strudel gum seltzer sparkling ball pattie flax peel lemonade limeade soup sauce salsa cracker cake cupcake cookie candy chocolate chip nugget gravy broth stock seasoning dressing mix scented cleaner detergent soap shampoo conditioner lotion bar snack pie muffin roll bagel pizza juice powder paste bread bun sausage bacon jerky pickle jam jelly preserve syrup vinegar water soda ice cream yogurt kale salad hummus dip spread frosting pudding cereal granola oatmeal enchilada burrito taco ravioli lasagna sticker dog cat baby kid popcorn pretzel puff ring tart danish donut bouillon base tuna wine beer candle creamer smoothie shake kombucha noodle ramen stuffing crouton curry spice rub marinade meal dinner entree bowl wrap sandwich patty burger",
  );
  const NOT = Object.fromEntries(
    Object.entries({
      milk: "coconut almond oat soy soymilk cashew rice goat evaporated condensed dry strawberry vanilla",
      butter: "peanut almond cashew apple cocoa shea body",
      egg: "plant reese cadbury substitute white",
      cheese: "cottage goat mac macaroni feta blue ricotta parmesan string curl kraft velveeta amy",
      potato: "sweet yam fry hash mashed tot",
      onion: "green french crispy",
      pepper: "black crushed ground flake roasted hot jalapeno chili serrano dr",
      rice: "krispie cauliflower puffed fried brown spanish vinegar",
      sugar: "snap brown powdered confectioner free pea",
      bread: "garlic banana crumb corn pudding",
      orange: "chicken fanta crush mandarin",
      apple: "cider dried pineapple caramel",
      tomato: "sun dried canned diced crushed stewed condensed",
      corn: "syrup starch dog",
      ginger: "ale snap gingerale",
      garlic: "salt minced granulated",
      lemon: "coffee pepper lime",
      lime: "tortilla",
      grape: "tomato leaf",
      oil: "olive tuna motor essential",
      coffee: "filter maker",
      chicken: "breakfast noodle canned rotisserie buffalo",
      beef: "corned liver",
      carrot: "cake",
      spinach: "artichoke",
      tea: "tree",
      flour: "almond coconut wheat rice corn chickpea",
    }).map(([k, v]) => [k, words(v)]),
  );
  // names that say what it is without the word itself
  const MEANS = [
    [/\bpepper rainbow\b|\brainbow pepper\b/, "bell pepper"],
    [/\b(?:rigatoni|ziti|farfalle|fusilli|orzo|cavatappi|orecchiette|gigli|bucatini|fettuccine|vermicelli|tagliatelle|pappardelle)\b|\bpate ali/, "pasta"],
    [/\bstonyfield\b|\bstnfld\b|\bstnyfld\b/, "yogurt"],
    [/\boat (?:sqr?|square)\b|\bfroot loop\b|\bcinnamon toast cr|\bspecial k\b|\bcap n? ?crunch\b|\bmini wheat\b|\bhoney bunch|\b(?:rice|corn|wheat) chex\b/, "cereal"],
    [/\bpain (?:blanc|blc|ble|brun)\b|\bvillag\w* pain\b/, "bread"],
    [/\bpain h(?:ot)? dog\b/, "hot dog bun"],
    [/^(?!.*%).*\bvitamin d\b/, "whole milk"],
    [/\breduced fat 2\b.*\bgal|\b2%? reduced fat\b.*\bgal|\b[12]% (?:gal|l f|low ?fat|reduced fat)\b/, "milk"],
    [/\bskippy\b|\bjif\b|\bpeter pan\b|\bp pan\b|^(?:crunchy|creamy) butter$/, "peanut butter"],
    [/\braisin bran\b|\bcheerio\b|\bcorn flake\b|\bfrosted flake\b|\blucky charm\b|\bhoneycomb\b/, "cereal"],
    [/\blarge aa\b|\baa (?:18|12)\b/, "egg"],
    [/\bbasmati\b|\bjasmine\b/, "rice"],
    [/\b(?:green|red|black|white) seedless\b|\bseedless (?:green|red|black|white)\b/, "grape"],
    [/\b(?:gala|fuji|honeycrisp|braeburn)\b|\bgranny (?:sm|smith)\b|\bpink lady\b/, "apple"],
    [/\bnavel\b/, "orange"],
    [/\brusset\b|\byukon\b/, "potato"],
    [/\bboneless (?:skinless )?(?:breast|thigh)\b/, "chicken"],
    [/\bphilly\b|\bphiladelphia\b/, "cream cheese"],
    [/\bchobani\b|\bfage\b|\boikos\b|\byoplait\b/, "yogurt"],
    [/\b(?:cheddar|mozzarella|parmesan|provolone|gouda|colby|swiss)\b/, "cheese"],
    [/\bromaine\b|\biceberg\b|\b(?:green|red) leaf\b/, "lettuce"],
    [/\bcremini\b|\bcrimini\b|\bportabella\b/, "mushroom"],
    [/\bsimply (?:lemon|lime)\b/, "lemonade"],
    [/\bsimply orange\b|\btropicana\b/, "orange juice"],
    [/^(?!.*\b(?:flour|pasta|tortilla|spaghetti|pita|bagel|bun|cracker|wrap)\b).*(?:100% whole wheat|\bwheat (?:loaf|multi)|\bwhite (?:green|grain)\b)/, "bread"],
    [/^(?!.*\b(?:black|crushed|flake|roasted|hot|chili|jalapeno)\b).*(?:\bpepper (?:green|red|yellow|orange)\b|\b(?:green|red|yellow|orange) pepper\b)/, "bell pepper"],
  ];
  // two of these never mean the same product: "2% milk" isn't your whole milk
  const RIVALS = [
    { whole: 1, vitamin: 1, "2%": 2, reduced: 2, "1%": 3, low: 3, lowfat: 3, skim: 4, nonfat: 4, "0%": 4 },
    { red: 1, green: 2, yellow: 3, white: 4, black: 5, brown: 6, purple: 7 },
    { breast: 1, thigh: 2, drumstick: 3, leg: 3, wing: 4, tenderloin: 5, ground: 6 },
    { basmati: 1, jasmine: 2, brown: 3 },
    { salted: 1, unsalted: 2 },
  ];
  // the numbers on fruit and vegetable stickers, the same in every store; a 9 in front is organic
  const PLU = {};
  for (const [name, codes] of Object.entries({
    banana: "4011 4186", "bell pepper": "4065 4688 4689 3121 4680 4681", cucumber: "4062 4593", tomato: "4087 4664 4799 4064 4063 4805 3151", onion: "4093 4082 4663 4665 4166 4159 4161", "green onion": "4068",
    potato: "4072 4073 4083 4725 4727", "sweet potato": "4074 4816 4817", garlic: "4608", ginger: "4612", cilantro: "4889", parsley: "4899", dill: "4891 4892", mint: "4896", broccoli: "4060 4548", cauliflower: "4079 4572", cabbage: "4069 4554",
    eggplant: "4081", okra: "4655", zucchini: "4067", celery: "4070", spinach: "4090", carrot: "4562 4094", lettuce: "4061 4075 4076 4640", jalapeno: "4693", serrano: "4709", avocado: "4046 4225 4770", lemon: "4053 4033 4958", lime: "4048 4305",
    orange: "4012 4013 3107 3108 4384", grape: "4022 4023 4056 4498 4499", mango: "4051 4959 4961 4312", watermelon: "4031 4032 3421", pineapple: "4029 4430", kiwi: "4030", peach: "4037 4038 4044",
    apple: "4015 4016 4017 4018 4020 4021 4101 4103 4129 4130 4131 4132 4133 4134 4135 4139 4152 4173 4174 3283 4128",
  }))
    for (const c of codes.split(" ")) PLU[c] = name;
  const pluOf = (code) => PLU[/^9\d{4}$/.test(code || "") ? code.slice(1) : code] || null;

  const singular = (w) =>
    w === "cookies" || w === "brownies" ? w.slice(0, -1) : w.length > 4 && w.endsWith("ies") ? w.slice(0, -3) + "y" : w.length > 4 && /(ches|shes|xes|oes|sses)$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith("s") && !/(ss|us|is)$/.test(w) ? w.slice(0, -1) : w;
  // no space printed or read between the maker and the product: "BUTTERYBREAD", "57554BLUEBERRIES"
  const ENDS = /^(.{2,}?)(waffles?|bread|cheese|butter|crackers?|cookies?|tortillas?|yogurt|cereal|sausages?|chicken|salmon|shrimp|potatoes|tomatoes|(?:straw|blue|rasp|black)berr(?:y|ies)|bananas?|carrots?|onions?|mushrooms|spinach|broccoli|lettuce|juice|sauce|coffee|water|towels?|detergent|noodles?|pasta|pizza)$/;
  const WHOLE = /^(short|corn|ginger|flat|sweet|crisp|sour)bread$|^applesauce$|^head ?cheese$/;
  const apart = (w) => {
    const m = w.length >= 9 && !WHOLE.test(w) && ENDS.exec(w);
    return m ? [m[1], m[2]] : [w];
  };
  const wordsOf = (s) =>
    String(s || "")
      .replace(/([a-z])([A-Z])/g, "$1 $2") // "GrassFed"
      .toLowerCase()
      .replace(/(?<![\d.])0(?=[a-z]{2})|(?<=[a-z])0(?![\d.])/g, "o") // a zero read for the letter: "y0gurt"
      .replace(/\b([a-z]{4,})\d+\b/g, "$1") // "WATR500"
      .replace(/^p(?=(?:nut)? butter)/, "peanut")
      .replace(/\b(?=[a-z0]{5,}\b|ev00\b)[a-z]{2,}0+[a-z0]*\b/g, (w) => w.replace(/0/g, "o")) // "MUSHR00M", "EV00"
      .replace(/^org(?!an)(?=[a-z]{5})/, "") // "ORGRASPBERY"
      .replace(/\bic cream\b|\bic$|ice ?cre?a?m$|ice crmpc$/, "ice cream")
      .replace(/\bw(?:a?te?r|tr) enh\w*/, "water enhancer")
      .replace(/\b(almond|peanut|pnt) bt\b/, "$1 butter")
      .replace(/ in (?:\w+ )?(?:oli|oil|sauce|water|brine|juice|tomato\w*|oli\w*|wat)$/, "")
      .replace(/(?<=[a-z]{2})pc$|(?<= [a-z]{2,})pc(?= |$)/, " ") // "CRESCENT ROLLPC": the price was cut // "SARDINES IN OLIVE OIL"
      .replace(/\bm(?:a?c)\s?(?:&|\/)\s?ch(?:s|eese)?\b/g, "macaroni cheese")
      .replace(/\b(ks |wtr |)al?mds? (?=orig|van|unsw)/, "almond milk ")
      .replace(/\bb\/s\b/g, "boneless skinless")
      .replace(/^[vuh]eg (?!oil|broth|stock|soup|juice|mix|med|blend|burger|tray|dip|short|etable)(?=\S+ )/, "weg ") // Wegmans' WEG, misread
      .replace(/(\d)\s%/g, "$1%")
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9% ]+/g, " ")
      .replace(/\b(?:wh(?:l|ole)?|100%) wht\b/g, "whole wheat")
      .replace(/\bgr(?:an(?:ny)?)? sm(?:i?th?)?\b/g, "granny smith")
      .replace(/\b0(?=r?g\b)/g, "o") // "0G", "0RG"
      .replace(/\b(ckn|chkn)(?=[a-z]{3})/g, "$1 ")
      .split(" ")
      .filter(Boolean)
      .flatMap(apart)
      .flatMap((w) => (Object.hasOwn(SHORT, w) ? SHORT[w] : w).split(" "))
      .map((w) => singular(Object.hasOwn(KIND, singular(w.replace(/[fi]$/, ""))) ? w.replace(/[fi]$/, "") : w)); // "BEEFF": the tax flag stuck to the name
  // a receipt name in full words, with what goes without saying added
  function readName(name, code) {
    let got = wordsOf(name);
    // Publix starts its own brand with PB: "PB G BSC STHRN 20C" isn't peanut butter
    if (/^pb \S+ \S+/i.test(name) && !/\b(cr\w*|jel\w*|cup\w*|honey|choc\w*|crunch\w*|smooth)\b/i.test(name)) got = got.slice(2);
    // CH is cheese next to a kind of cheese, and chicken elsewhere: too short to guess. WH milk is whole
    if (got.some((w) => /^(cheddar|swiss|cream|mozzarella|goat|curd|parmesan|sharp|philly)$/.test(w))) got = got.map((w) => (w === "ch" ? "cheese" : w));
    if (got.includes("milk")) got = got.map((w) => (w === "wh" ? "whole" : w));
    if (got.includes("cond")) got = got.map((w) => (w === "cond" ? (got.includes("soup") || got.includes("milk") ? "condensed" : "conditioner") : w));
    if (got.includes("apple")) got = got.map((w) => (w === "hny" || w === "hc" ? "honeycrisp" : w));
    if (got.includes("pepper")) got = got.map((w, i) => (w === "boneless" && /^bl$/i.test(String(name).split(/\s+/)[i] || "") ? "bell" : w));
    if (got.includes("juice")) got = got.map((w) => (w === "or" ? "orange" : w));
    const text = got.join(" "),
      say = MEANS.filter(([re]) => re.test(text)).map((x) => x[1]);
    const plu = pluOf(code);
    if (plu) say.push(plu);
    const more = new Set(say.join(" ").split(" ").filter((w) => w && !got.includes(w)));
    return [...got, ...more];
  }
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
  // "breast", "gala", "shredded": says which one, not something else. The last word can be cut off: "PLAS", "CROW"
  const fine = (g, last, kinds) => kinds.some((k) => k.has(g) || (last && g.length >= 2 && [...k].some((w) => w.startsWith(g))));
  // -1: they contradict each other; 1: the product says which kind and the receipt doesn't; 0: fine
  function rivals(got, all) {
    let open = 0;
    for (const set of RIVALS) {
      const of = (ws) => ws.map((w) => (Object.hasOwn(set, w) ? set[w] : 0)).filter(Boolean),
        a = of(got),
        b = of(all);
      if (b.length && a.length && !a.some((x) => b.includes(x))) return -1;
      if (b.length && !a.length) open = 1;
    }
    return open;
  }
  // { id, sure } or null. sure: every word matched and nothing on the receipt says it's something else.
  // code: the item number printed next to the name, if any; a produce number says what it is on its own
  function matchItem(name, products, code) {
    const said = shopperName(name);
    if (said) {
      const p = shopperIn(said, name, products);
      return p ? { id: p.id, sure: true } : null;
    }
    name = noZeros(name);
    const got = readName(name, code);
    if (!got.length) return null;
    const sticker = pluOf(code)?.split(" "); // whatever the name was read as
    let best = null,
      tie = false;
    for (const p of products)
      for (const n of p.names) {
        const all = wordsOf(n),
          main = all.filter((w) => !NOISE.test(w));
        const want = main.length ? main : all;
        if (!want.length) continue;
        const open = rivals(got, all);
        if (open < 0) continue;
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
        const kinds = want.map((w) => KIND[w]).filter(Boolean),
          nots = [OTHER, ...want.map((w) => NOT[w]).filter(Boolean)];
        const left = got.filter((g, i) => !used.has(i) && !NOISE.test(g) && !want.includes(g));
        if (left.some((g) => !kinds.some((k) => k.has(g)) && nots.some((k) => k.has(g)))) continue; // something else
        const extra = sticker && want.every((w) => sticker.includes(w)) ? 0 : left.filter((g) => !fine(g, g === got.at(-1), kinds)).length;
        // half fits: only worth asking about when the receipt says nothing else ("salt" for "Pink salt", not "brown rice" for "Basmati rice")
        const half = missing > 0 && missing === want.length / 2 && !extra;
        if (missing && !half && (want.length < 2 || missing > want.length / 2 - 0.01)) continue; // less than half fits
        // the last word usually says what a product is: "whole milk" is not "whole wheat"
        if (missing && !got.some((g) => wordScore(g, want.at(-1)) > 0)) continue;
        // "iodized salt" is Iodized salt before it is Salt, and "salt" is Salt before it is Iodized salt
        const same = main.length < all.length ? (all.every((w) => got.includes(w)) ? 0.02 : -0.02) : 0;
        const score = same + pts / want.length + want.length * 0.05 - extra * 0.15 - missing * 0.3 - (left.length - extra) * 0.01;
        if (best && best.id !== p.id && Math.abs(score - best.score) < 1e-9) tie = true;
        if (!best || score > best.score + 1e-9) {
          best = { id: p.id, sure: !missing && extra === 0 && !open, score, half };
          tie = false;
        }
      }
    return best && (best.half || best.score >= 0.35) ? { id: best.id, sure: best.sure && !tie } : null;
  }

  // the ids of the products closest to a receipt name, best first, for picking one by hand: anything with a word in common
  function closest(name, products, max = 5) {
    const got = readName(name).filter((g) => !NOISE.test(g));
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

  // What to call something you buy for the first time: its everyday name, and the variety that this one is.
  // Words on the left, all on the receipt, make the name on the right; the first that fits
  const COMMON = [
    // from South Asian groceries
    "soy wadi:Soya chunks", "soya wadi:Soya chunks", "soy chunk:Soya chunks", "soya chunk:Soya chunks", "pakodi:Pakoda", "pakoda:Pakoda", "pakora:Pakoda", "paratha:Paratha", "curry leave:Curry leaves", "curry leaf:Curry leaves", "goat curry:Goat",
    "idli rava:Idli rava", "idli batter:Idli batter", "dosa batter:Dosa batter", "atta:Atta", "maida:Maida", "besan:Besan", "sooji:Sooji", "suji:Sooji", "rava:Sooji", "poha:Poha", "toor dal:Toor dal", "moong dal:Moong dal", "masoor dal:Masoor dal", "urad dal:Urad dal", "chana dal:Chana dal",
    "chana masala:Chana masala", "garam masala:Garam masala", "biryani masala:Biryani masala", "kabuli chana:Chickpeas", "kala chana:Kala chana", "rajma:Kidney beans", "papad:Papad", "achar:Achar", "chapati:Roti", "roti:Roti", "ginger garlic paste:Ginger garlic paste",
    "jeera powder:Cumin powder", "jeera:Cumin seeds", "haldi:Turmeric powder", "turmeric powder:Turmeric powder", "dhania powder:Coriander powder", "methi:Methi", "karela:Bitter gourd", "bhindi:Okra", "lauki:Bottle gourd", "opo squash:Bottle gourd", "tindora:Tindora", "dahi:Yogurt", "bhujia:Bhujia", "jaggery:Jaggery", "rusk:Rusk", "rooh afza:Rooh Afza",
    "shredded coconut:Shredded coconut", "shredded coco:Shredded coconut", "shredded cocoa:Shredded coconut", "pizza crust:Pizza crust", "shredded pizza:Cheese", "angel hair:Pasta", "kiwi fruit:Kiwis",
    "tomato plum:Tomatoes", "mango drink:Mango drink", "coconut sugar:Coconut sugar", "curry paste:Curry paste", "mozzarella stick:Mozzarella sticks", "candy grape:Grapes", "sourdough:Sourdough bread", "corn dog:Corn dogs", "granola bar:Granola bars", "protein bar:Protein bars", "cereal bar:Cereal bars", "snack bar:Snack bars", "ice cream bar:Ice cream bars", "bar soap:Soap", "whole omega:Milk", "milk omega:Milk", "sr cream:Sour cream", "gv taco:Taco seasoning", "sorbet:Sorbet", "enchilada:Enchiladas", "risotto:Risotto", "chocolate bar:Chocolate", "chocolate disc:Chocolate", "multi pepper:Bell pepper", "liquid soap:Hand soap", "tea lavender:Tea", "peanut butter bar:Granola bars", "peanut butter cup:Candy", "rice bowl:Frozen meals", "corndog:Corn dogs", "basil paste:Basil paste", "garlic paste:Garlic paste", "ginger paste:Ginger paste", "caraway seed:Caraway seeds", "poppy seed:Poppy seeds", "mustard seed:Mustard seeds", "fennel seed:Fennel seeds", "cumin seed:Cumin seeds", "sesame seed:Sesame seeds", "hemp heart:Hemp seeds", "hemp seed:Hemp seeds", "flaxseed meal:Flaxseed", "flax seed:Flaxseed", "flax meal:Flaxseed", "bay leaf:Bay leaves", "corn starch:Corn starch", "coconut cream:Coconut cream", "coconut amino:Coconut aminos", "brown rice:Brown rice", "cream wheat:Cream of wheat", "fruit leather:Fruit snacks", "fruit cup:Fruit cups", "rice milk:Rice milk", "egg substitute:Egg substitute", "filet mignon:Steak", "short rib:Short ribs", "back rib:Pork ribs", "backrib:Pork ribs", "spare rib:Pork ribs", "pork rib:Pork ribs", "tuna steak:Tuna steak", "mahi:Mahi mahi", "fish nugget:Fish nuggets", "poblano:Poblano peppers", "serrano:Serrano peppers", "cauliflower rice:Cauliflower rice", "riced cauliflower:Cauliflower rice", "slaw mix:Coleslaw mix", "coleslaw mix:Coleslaw mix", "snap pea:Snap peas", "snow pea:Snow peas", "frozen fruit:Frozen fruit", "sport drink:Sports drink", "sports drink:Sports drink", "k cup:Coffee pods", "coffee pod:Coffee pods", "cold brew:Cold brew coffee", "drink mix:Drink mix", "wax paper:Wax paper", "scrub brush:Scrub brush", "steel wool:Steel wool", "ant trap:Ant traps", "q tip:Cotton swabs", "cold medicine:Cold medicine", "allergy medicine:Allergy medicine", "eye drop:Eye drops", "greeting card:Greeting cards", "gift card:Gift cards", "spaghetti squash:Squash", "butternut:Butternut squash", "zucchini squash:Zucchini", "lemon zest:Lemon zest", "garlic salt:Garlic salt", "canola oil:Canola oil", "peanut oil:Peanut oil", "chili crisp:Chili crisp", "chili oil:Chili oil", "queso dip:Queso dip", "onion dip:Onion dip", "spinach dip:Spinach dip", "veggie dip:Veggie dip", "alfredo sauce:Alfredo sauce", "rice pilaf:Rice pilaf", "mandarin orange:Mandarins", "veggie straw:Veggie straws", "veggie chip:Veggie straws", "cheese puff:Cheese puffs", "cheez puffed:Cheese puffs", "cheese puffed:Cheese puffs", "dinner roll:Dinner rolls", "coconut roll:Coconut rolls", "rotisserie chicken:Rotisserie chicken", "pork shoulder:Pork shoulder", "pork butt:Pork shoulder", "pork belly:Pork belly", "lamb chop:Lamb chops", "crab leg:Crab legs", "crab meat:Crab meat", "crab cake:Crab cakes", "lobster tail:Lobster", "broccoli rabe:Broccoli rabe", "corn cob:Corn", "french toast:French toast", "hot chocolate:Hot chocolate", "sunflower butter:Sunflower butter", "cornbread mix:Cornbread mix", "muffin mix:Muffin mix", "pizza dough:Pizza dough", "pie dough:Pie crust", "cookie dough:Cookie dough", "swiss chard:Swiss chard", "chard:Swiss chard", "beef patty:Burgers", "stew meat:Stew meat", "pizza roll:Pizza rolls", "hard seltzer:Hard seltzer", "egg white:Egg whites", "plastic wrap:Plastic wrap", "soy beverage:Soy milk", "oat beverage:Oat milk", "almond beverage:Almond milk", "tomato sauce:Tomato sauce", "tomato paste:Tomato paste", "cinnamon stick:Cinnamon sticks", "cinnamon steak:Cinnamon sticks", "cottage cheese:Cottage cheese", "sour cream:Sour cream", "custard tart:Tarts", "sushi roll:Sushi", "california roll:Sushi", "goat slice:Goat cheese", "dutch goat:Goat cheese", "facial cleanse:Face wash", "facial cleanser:Face wash", "facial tissue:Tissues", "hand wipe:Wipes", "pomegranate seed:Pomegranate", "ice cream cone:Ice cream cones", "hold cone:Ice cream cones", "olive oil chip:Potato chips", "oil chip:Potato chips", "oil potato chip:Potato chips", "cinnamon square:Cereal", "fruit o:Cereal", "honey o:Cereal", "taco season:Taco seasoning", "bar mango:Fruit bars", "bar guava:Fruit bars", "mango bar:Fruit bars", "string cheese:String cheese", "baby wipe:Baby wipes", "pot pie:Pot pie", "chicken wrap:Wraps", "bone broth:Bone broth", "lego:Toys", "stick vac:Vacuum", "shine muscat:Grapes", "korean muscat:Grapes", "muscat:Grapes", "ataulfo:Mango", "baby bella:Mushrooms", "bella mushroom:Mushrooms",
    "kiwi berry:Kiwi berries", "ice cream bar:Ice cream bars", "ice cream sandwich:Ice cream sandwiches", "ice cream cone:Ice cream cones", "ice cream:Ice cream", "gelato:Gelato", "sorbetto:Sorbet", "sriracha:Sriracha", "cassava chip:Cassava chips", "berry medley:Frozen fruit", "dragon fruit:Dragon fruit", "vegetable medley:Mixed vegetables", "chocolate sandwich:Cookies", "chocolate milk bar:Chocolate", "mung bean sprout:Bean sprouts", "bean sprout:Bean sprouts", "beetroot:Beets", "mineral water:Sparkling water", "salad bar:Salad", "rice porridge:Porridge", "starch noodle:Noodles", "potato noodle:Noodles", "bread dumpling:Dumplings", "whipping cream:Heavy cream", "heavy whip:Heavy cream", "chicken tender:Chicken tenders", "nutritional yeast:Nutritional yeast", "mct oil:MCT oil", "chicken stock:Broth", "beef stock:Broth", "tea mint:Mints", "pepper jack cheese:Pepper Jack cheese", "black pepper jack:Pepper Jack cheese", "whipped cream:Whipped cream", "seafood mushroom:Mushrooms", "mushroom seasoning:Seasoning", "ginger shot:Ginger shots", "pressed ginger:Ginger shots",
    "olive oil:Olive oil", "tortilla chip:Tortilla chips", "trek mix:Trail mix", "trail mix:Trail mix", "tartar sauce:Tartar sauce", "seed spread:Seed butter", "almond butter pretzel:Pretzels", "mochi:Mochi", "gummy krab:Gummies", "gummy bear:Gummies", "almond butter chocolate:Chocolate", "marinara:Pasta sauce", "sauce marinara:Pasta sauce", "zero sugar extra:Soda", "oyster smoked:Oysters", "mandarin:Mandarins", "tamale:Tamales", "mustard green:Mustard greens", "collard:Collard greens", "arugula:Arugula", "honey turkey:Turkey", "ham steak:Ham", "salt butter:Butter", "salted butter:Butter", "spring mix:Salad", "chop kit:Salad", "split pea:Split peas", "crescent roll:Crescent rolls", "chicken strip:Chicken tenders", "rice drink:Rice milk", "half pan:Pans", "roasted peanut butter:Peanut butter", "peanut butter honey:Peanut butter",
    "bok choy:Bok choy", "water enhancer:Water enhancer", "energy drink:Energy drink", "bacon bit:Bacon bits", "colby jack:Colby Jack cheese", "goat cheese:Goat cheese", "pizza sauce:Pizza sauce", "chocolate syrup:Chocolate syrup", "bone broth:Bone broth", "beef broth:Beef broth", "chili bean:Chili beans", "roast beef:Roast beef", "fruit punch:Fruit punch", "potato puff:Tater tots", "potato tot:Tater tots", "soy beverage:Soy milk", "dipping sauce:Dipping sauce", "baby bella:Mushrooms", "shiitake:Mushrooms", "enoki:Mushrooms", "portabella:Mushrooms", "dragon fruit:Dragon fruit", "mixed nut:Mixed nuts", "mix nut:Mixed nuts", "sun dried tomato:Sun-dried tomatoes", "sundried tomato:Sun-dried tomatoes", "dill spear:Pickles", "bean sprout:Bean sprouts", "breakfast sandwich:Breakfast sandwiches", "peanut butter crunchy:Peanut butter", "pot pie:Pot pies", "sweet potato noodle:Noodles",
    "sauce pate:Pasta sauce", "hot dog bun:Hot dog buns", "oat cereal:Cereal", "hamburger bun:Hamburger buns", "pita chip:Pita chips", "beef stick:Beef sticks", "beef jerky:Beef jerky", "jerky:Jerky", "brussels sprout:Brussels sprouts", "bean sprout:Bean sprouts", "spring roll:Spring rolls", "egg roll:Egg rolls", "pork tenderloin:Pork tenderloin", "beef tenderloin:Beef tenderloin", "turkey bacon:Turkey bacon", "monterey jack:Monterey Jack cheese", "american cheese:American cheese", "blue cheese:Blue cheese", "protein powder:Protein powder", "protein shake:Protein shake", "graham cracker:Graham crackers", "marshmallow:Marshmallows", "pie crust:Pie crust", "ice pop:Ice pops", "veggie burger:Veggie burgers", "baby formula:Baby formula", "baby food:Baby food", "food container:Food containers", "light bulb:Light bulbs", "hand sanitizer:Hand sanitizer", "glass cleaner:Glass cleaner", "parchment paper:Parchment paper", "cotton swab:Cotton swabs", "cotton ball:Cotton balls",
    "kale salad:Salad", "cobb salad:Salad", "caesar salad:Salad", "greek salad:Salad", "chicken salad:Chicken salad", "potato salad:Potato salad", "egg salad:Egg salad", "tuna salad:Tuna salad", "salad kit:Salad", "sub:Sub sandwich", "quiche:Quiche", "puff pastry:Puff pastry", "waffle:Waffles", "wafer:Wafers", "crescent roll:Crescent rolls", "cinnamon roll:Cinnamon rolls", "biscuit:Biscuits", "fish stick:Fish sticks", "potato pattie:Hash browns", "cheese ball:Cheese balls", "fruit snack:Fruit snacks", "animal cracker:Animal crackers", "taco shell whole:Taco shells", "taco seasoning:Taco seasoning", "hot cocoa:Hot cocoa", "cocoa:Cocoa", "stuffing:Stuffing", "bread mix:Bread mix", "bread crumb:Bread crumbs", "sardine:Sardines", "pickle:Pickles", "sauerkraut:Sauerkraut", "olive:Olives", "raisin chocolate:Chocolate raisins", "raisin:Raisins", "date:Dates", "flax seed:Flax seeds", "food color:Food coloring", "rotisserie:Rotisserie chicken", "frozen vegetable:Frozen vegetables", "root beer:Root beer", "rootbeer:Root beer", "apple cider vinegar:Apple cider vinegar", "sparkling apple:Sparkling apple juice", "cranberry whole:Cranberries", "pepper jack:Pepper jack cheese", "brie:Brie cheese", "gouda:Gouda cheese", "provolone:Provolone cheese", "colby:Colby cheese", "ricotta:Ricotta cheese", "goat cheese:Goat cheese", "dog snack:Dog treats", "paper towel:Paper towels", "baby wipe:Baby wipes", "wipe:Wipes", "round steak:Round steak", "steak:Steak", "lunchmeat:Lunch meat", "lunch meat:Lunch meat", "cat litter:Cat litter", "lip balm:Lip balm", "chapstick:Lip balm",
    "grape tomato:Grape tomatoes", "cherry tomato:Cherry tomatoes", "potato wedge:Potato wedges", "potato sliced:Sliced potatoes", "bounty towel:Paper towels", "mashed potato:Mashed potatoes", "hash brown:Hash browns", "french fry:French fries", "fried rice:Fried rice", "rice cake:Rice cakes", "macaroni cheese:Macaroni and cheese", "mac cheese:Macaroni and cheese", "chicken noodle:Chicken noodle soup", "noodle:Noodles", "ramen:Ramen", "cole slaw:Coleslaw", "coleslaw:Coleslaw", "trail mix:Trail mix", "granola bar:Granola bars", "granola:Granola", "protein bar:Protein bars", "garbanzo:Chickpeas", "refried bean:Refried beans", "baked bean:Baked beans", "navy bean:Navy beans", "great northern bean:Great northern beans", "oyster sauce:Oyster sauce", "hoisin sauce:Hoisin sauce", "sriracha sauce:Sriracha", "sriracha:Sriracha", "teriyaki sauce:Teriyaki sauce", "worcestershire:Worcestershire sauce", "bbq sauce:BBQ sauce", "barbecue sauce:BBQ sauce", "alfredo:Alfredo sauce", "pesto:Pesto", "sesame seed:Sesame seeds", "chia seed:Chia seeds", "vinegar:Vinegar", "maple syrup:Maple syrup", "pancake syrup:Pancake syrup", "pancake mix:Pancake mix", "cake mix:Cake mix", "brownie mix:Brownie mix", "baking powder:Baking powder", "baking soda:Baking soda", "vanilla extract:Vanilla extract", "chocolate chip cookie:Cookies", "chocolate chip:Chocolate chips", "semi sweet:Chocolate chips", "dark chocolate:Dark chocolate", "ranch dressing:Ranch dressing", "dressing:Salad dressing", "half half:Half and half", "creamer:Coffee creamer", "evaporated milk:Evaporated milk", "condensed milk:Condensed milk", "buttermilk:Buttermilk", "margarine:Margarine", "almond unsweetened:Almond milk", "coconut oil:Coconut oil", "canola:Canola oil", "cooking spray:Cooking spray", "sparkling water:Sparkling water", "spring water:Water", "purified water:Water", "drinking water:Water", "lemonade:Lemonade", "cranberry juice:Cranberry juice", "grape juice:Grape juice", "sports drink:Sports drink", "energy drink:Energy drink", "ginger ale:Ginger ale", "ground cinnamon:Cinnamon", "cat food:Cat food", "dog food:Dog food", "cat litter:Cat litter", "dog treat:Dog treats", "toothpaste:Toothpaste", "toothbrush:Toothbrush", "mouthwash:Mouthwash", "shampoo:Shampoo", "conditioner:Conditioner", "body wash:Body wash", "hand soap:Hand soap", "bar soap:Bar soap", "deodorant:Deodorant", "fabric softener:Fabric softener", "dryer sheet:Dryer sheets", "bleach:Bleach", "aluminum foil:Aluminum foil", "plastic wrap:Plastic wrap", "sandwich bag:Sandwich bags", "freezer bag:Freezer bags", "paper plate:Paper plates", "battery:Batteries", "diaper:Diapers", "baby wipe:Baby wipes", "napkin:Napkins", "sponge:Sponges", "hot dog bun:Hot dog buns", "hamburger bun:Hamburger buns", "hot dog:Hot dogs", "pork chop:Pork chops", "pork loin:Pork loin", "pork rib:Pork ribs", "strip steak:Strip steak", "ny strip:Strip steak", "ribeye:Ribeye steak", "sirloin:Sirloin steak", "beef stew:Stew beef", "beef rib:Beef ribs", "ham:Ham", "sausage:Sausage", "pepperoni:Pepperoni", "salami:Salami", "tuna:Tuna", "cod:Cod", "crab:Crab", "cream mushroom:Cream of mushroom soup", "tomato soup:Tomato soup", "vegetable soup:Vegetable soup", "soup:Soup", "pumpkin pie:Pumpkin pie", "apple pie:Apple pie", "croissant:Croissants", "muffin english:English muffins", "muffin:Muffins", "donut:Donuts", "doughnut:Donuts", "cookie:Cookies", "cracker:Crackers", "cake:Cake", "pie:Pie", "pizza:Pizza", "popcorn:Popcorn", "pretzel:Pretzels", "wheat thin:Crackers", "corn tortilla:Tortillas", "taco shell:Taco shells", "frozen vegetable:Frozen vegetables", "mixed vegetable:Mixed vegetables", "mini pepper:Mini peppers", "guacamole:Guacamole", "tofu:Tofu", "jam:Jam", "jelly:Jelly", "preserve:Jam",
    "peanut butter:Peanut butter", "almond butter:Almond butter", "cream cheese:Cream cheese", "cottage cheese:Cottage cheese", "cheddar:Cheddar cheese", "mozzarella:Mozzarella cheese", "parmesan:Parmesan cheese", "swiss cheese:Swiss cheese", "feta:Feta cheese", "string cheese:String cheese", "sour cream:Sour cream", "ice cream:Ice cream", "whipping cream:Whipping cream", "heavy cream:Heavy cream", "orange juice:Orange juice", "apple juice:Apple juice", "almond milk:Almond milk", "oat milk:Oat milk", "soy milk:Soy milk", "coconut milk:Coconut milk", "chocolate milk:Chocolate milk", "coconut water:Coconut water",
    "olive oil:Olive oil", "vegetable oil:Vegetable oil", "canola oil:Canola oil", "avocado oil:Avocado oil", "sesame oil:Sesame oil", "brown sugar:Brown sugar", "powdered sugar:Powdered sugar", "tomato sauce:Tomato sauce", "tomato paste:Tomato paste", "tomato diced:Diced tomatoes", "pasta sauce:Pasta sauce", "soy sauce:Soy sauce", "hot sauce:Hot sauce", "apple sauce:Applesauce", "salsa:Salsa", "hummus:Hummus", "chicken broth:Chicken broth", "chicken stock:Chicken stock", "chicken noodle soup:Chicken noodle soup",
    "sweet potato:Sweet potatoes", "potato chip:Potato chips", "tortilla chip:Tortilla chips", "green onion:Green onions", "green bean:Green beans", "black bean:Black beans", "kidney bean:Kidney beans", "pinto bean:Pinto beans", "garlic bread:Garlic bread", "banana bread:Banana bread", "bell pepper:Bell peppers", "black pepper:Black pepper", "jalapeno:Jalapeños", "raisin bran:Raisin Bran", "corn flake:Corn flakes", "paper towel:Paper towels", "bath tissue:Toilet paper", "toilet paper:Toilet paper", "toilet tissue:Toilet paper", "facial tissue:Tissues", "dish soap:Dish soap", "laundry detergent:Laundry detergent", "dish detergent:Dish soap", "trash bag:Trash bags",
    "ground beef:Ground beef", "ground turkey:Ground turkey", "ground chicken:Ground chicken", "ground pork:Ground pork", "chicken breast:Chicken breast", "chicken thigh:Chicken thighs", "chicken wing:Chicken wings", "chicken drumstick:Chicken drumsticks", "chicken tenderloin:Chicken tenders", "chicken leg:Chicken legs", "turkey breast:Turkey breast", "chicken nugget:Chicken nuggets", "chuck roast:Chuck roast",
    "milk:Milk", "butter:Butter", "yogurt:Yogurt", "cheese:Cheese", "egg:Eggs", "bread:Bread", "bagel:Bagels", "tortilla:Tortillas", "pita:Pita bread", "rice:Rice", "spaghetti:Pasta", "penne:Pasta", "rotini:Pasta", "macaroni:Pasta", "linguine:Pasta", "pasta:Pasta", "cereal:Cereal", "oatmeal:Oatmeal", "oat:Oats", "sugar:Sugar", "flour:Flour", "salt:Salt", "honey:Honey", "ketchup:Ketchup", "mustard:Mustard", "mayonnaise:Mayonnaise", "coffee:Coffee", "tea:Tea",
    "chicken:Chicken", "salmon:Salmon", "shrimp:Shrimp", "tilapia:Tilapia", "bacon:Bacon",
    "banana:Bananas", "apple:Apples", "orange:Oranges", "clementine:Clementines", "grape:Grapes", "lemon:Lemons", "lime:Limes", "mango:Mangoes", "strawberry:Strawberries", "blueberry:Blueberries", "raspberry:Raspberries", "blackberry:Blackberries", "cherry:Cherries", "peach:Peaches", "pear:Pears", "plum:Plums", "pineapple:Pineapple", "watermelon:Watermelon", "cantaloupe:Cantaloupe", "kiwi:Kiwis", "avocado:Avocados", "coconut:Coconut",
    "onion:Onions", "potato:Potatoes", "tomato:Tomatoes", "cucumber:Cucumbers", "carrot:Carrots", "lettuce:Lettuce", "spinach:Spinach", "broccoli:Broccoli", "cauliflower:Cauliflower", "cabbage:Cabbage", "celery:Celery", "kale:Kale", "zucchini:Zucchini", "squash:Squash", "eggplant:Eggplant", "okra:Okra", "asparagus:Asparagus", "mushroom:Mushrooms", "garlic:Garlic", "ginger:Ginger", "cilantro:Cilantro", "parsley:Parsley", "mint:Mint", "dill:Dill", "corn:Corn", "beet:Beets", "radish:Radishes", "lentil:Lentils", "chickpea:Chickpeas",
    "cashew:Cashews", "pecan:Pecans", "walnut:Walnuts", "pistachio:Pistachios", "almond:Almonds", "peanut:Peanuts", "nectarine:Nectarines", "mandarin:Mandarins", "tangerine:Tangerines", "papaya:Papaya", "pomegranate:Pomegranate", "grapefruit:Grapefruit", "apricot:Apricots", "arugula:Arugula", "artichoke:Artichokes", "leek:Leeks", "turnip:Turnips", "serrano:Serrano peppers", "basil:Basil", "rosemary:Rosemary", "thyme:Thyme", "cumin:Cumin", "turmeric:Turmeric", "paprika:Paprika", "cinnamon:Cinnamon", "quinoa:Quinoa", "turkey:Turkey", "salad:Salad", "water:Water", "soda:Soda", "cola:Soda", "candy:Candy", "gum:Gum", "chip:Chips", "crisp:Chips", "pea:Peas", "chard:Swiss chard", "cranberry:Cranberries", "medjool:Dates", "chicken drumstick:Chicken drumsticks", "drumstick:Chicken drumsticks", "thigh:Chicken thighs", "rye:Bread", "picante:Salsa", "syrup:Syrup", "juice:Juice", "cream whipped:Whipped cream", "chocolate:Chocolate", "soap:Soap", "wine:Wine", "beer:Beer",
    // one word that is a product by itself; after all the others, so that they only name what nothing else did
    "edamame:Edamame", "tenderloin:Tenderloin", "cornichon:Cornichons", "comte:Comte cheese", "gruyere:Gruyere cheese", "manchego:Manchego cheese", "asiago:Asiago cheese", "havarti:Havarti cheese", "muenster:Muenster cheese", "camembert:Camembert cheese", "gorgonzola:Gorgonzola cheese", "fontina:Fontina cheese", "pecorino:Pecorino cheese", "halloumi:Halloumi", "paneer:Paneer", "mascarpone:Mascarpone", "burrata:Burrata", "queso:Queso", "litter:Cat litter", "langostino:Langostino tails", "lobster:Lobster", "scallop:Scallops", "clam:Clams", "mussel:Mussels", "halibut:Halibut", "trout:Trout", "catfish:Catfish", "anchovy:Anchovies", "lamb:Lamb", "veal:Veal", "duck:Duck", "brisket:Brisket", "meatball:Meatballs", "bratwurst:Bratwurst", "chorizo:Chorizo", "prosciutto:Prosciutto", "pancetta:Pancetta", "pastrami:Pastrami", "kielbasa:Kielbasa", "beef:Beef", "pork:Pork",
    "tempeh:Tempeh", "kimchi:Kimchi", "gnocchi:Gnocchi", "ravioli:Ravioli", "tortellini:Tortellini", "lasagna:Lasagna", "couscous:Couscous", "barley:Barley", "polenta:Polenta", "burrito:Burritos", "enchilada:Enchiladas", "dumpling:Dumplings", "wonton:Wontons", "samosa:Samosas", "naan:Naan", "falafel:Falafel", "pancake:Pancakes", "baguette:Baguette", "ciabatta:Ciabatta", "focaccia:Focaccia", "brioche:Brioche", "brownie:Brownies", "cupcake:Cupcakes", "cheesecake:Cheesecake", "pudding:Pudding", "gelato:Gelato", "sorbet:Sorbet", "kombucha:Kombucha", "seltzer:Sparkling water", "smoothie:Smoothie", "eggnog:Eggnog", "cider:Cider", "vodka:Vodka", "whiskey:Whiskey", "tequila:Tequila", "champagne:Champagne", "caper:Capers", "tahini:Tahini", "gravy:Gravy", "caramel:Caramel", "nougat:Nougat", "licorice:Licorice", "molasses:Molasses", "cornstarch:Cornstarch", "yeast:Yeast", "oregano:Oregano", "nutmeg:Nutmeg", "cardamom:Cardamom", "chive:Chives", "tarragon:Tarragon", "sage:Sage",
    "fig:Figs", "prune:Prunes", "guava:Guavas", "lychee:Lychees", "persimmon:Persimmons", "plantain:Plantains", "yuca:Yuca", "parsnip:Parsnips", "rutabaga:Rutabaga", "jicama:Jicama", "fennel:Fennel", "shallot:Shallots", "scallion:Green onions", "endive:Endive", "watercress:Watercress", "macadamia:Macadamia nuts", "hazelnut:Hazelnuts", "sunscreen:Sunscreen", "ibuprofen:Ibuprofen", "multivitamin:Vitamins", "tampon:Tampons", "floss:Dental floss", "razor:Razors", "candle:Candles", "charcoal:Charcoal", "tournedos:Steak",
  ].map((x) => [x.split(":")[0].split(" "), x.split(":")[1]]);
  const SAID = new Set(COMMON.flatMap((x) => x[0]));
  // makers whose name is, on nearly every receipt, one kind of thing
  const MAKER = [
    [/\bkurkure\b/, "Chips"], [/\bfougasse\b/, "Bread"], [/\bhor(?:izon)?\b.*\bdha\b/, "Milk"], [/\bgvwhtvn\b/, "Vinegar"], [/\bgr ?bf\b/, "Ground beef"], [/\bcarnitas\b.*\bbur(?:r\w*)?$/, "Burritos"], [/\bstarry\b/, "Soda"], [/\bpav bhaji\b.*\b(?:puffs?|ju|jum\w*)\b/, "Puff"], [/\bpav bhaji\b/, "Pav bhaji"], [/^(?!.*\bgarni).*\b(?:bqt|bouquet)\b/, "Flowers"], [/\bcheetos?\b/, "Cheetos"], [/\btabasco\b|\bredhot\b|\bred hot\b|\btapatio\b|\bcholula\b/, "Hot sauce"], [/^(?!.*\b(?:broth|crumb|bread|stock)).*\bp(?:ro)?gr[eu]?ss?s?[uo]?\w*\b|^(?!.*\b(?:broth|stock|sauce|bean|juice)).*\bc(?:a?mp)b(?:e?l)*s?\b/, "Soup"], [/\bcanada dry\b|\bpoppi?\b|\bolipop\b|\bschweppes\b|\bmtn dew\b|\bmountain dew\b|\b7 ?up\b|\bfanta\b(?! grape)/, "Soda"],
    [/\balani\b|\bmonster (?!cookie)|\bmonster\w{4,}|\bmegamonster\w*|\brockstar\b/, "Energy drink"], [/^simply (?!orange|lemon|lime|oj)(?:\w+)$/, "Juice"], [/\blaughing cow\b|\bbabybel\b/, "Cheese"], [/\bmeow mix\b|\b9 ?lives\b/, "Cat food"], [/\bsantitas\b/, "Tortilla chips"], [/\bmio (?!mio)/, "Water enhancer"], [/\butz (?:ket|pot|rip|wav|chip)/, "Potato chips"], [/\bhrshy?s?\b(?!.*(?:syr|coc|milk))|\bhersheys? (?:s )?(?:min|bar|nug|dark|milk choc)|\bghirardelli\b|\blindt\b/, "Chocolate"], [/\b(?:trolli|sour patch|swedish fish|airheads?|mike ?(?:and|n) ?ike)\b/, "Candy"],
    [/\bdaisy (?:single|cott)/, "Cottage cheese"], [/\bgood culture\b/, "Cottage cheese"], [/\bnissin\b|\bmaruchan\b|\btop ramen\b/, "Ramen"], [/\bstarkist\b|\bstrkst\b|\bbumble ?bee\b|\bbmbe\b/, "Tuna"], [/\bstumptown\b|\bmax(?:well)? h(?:ou)?se\b|\blavazza\b/, "Coffee"], [/\bscotch ?brite\b/, "Sponges"], [/\bozarka\b|\bcrystal geyser\b|\barrowhead\b/, "Water"], [/\byogi\b|\btrad(?:itional)? (?:og|org|med)|\bbigelow\b|\btwinings\b|\blipton\b/, "Tea"], [/\bamy ?s (?:scr|br|bowl|mac|ench|bur)/, "Frozen meals"], [/\bkind bar\b|\blarabar\b|\bluna bar\b|\bclif\b|\brxbar\b/, "Protein bars"], [/\bcuties\b|\bhalos\b/, "Mandarins"], [/\bdove men (?:bw|body)/, "Body wash"], [/\bheluva\b/, "Dip"], [/\bjust bare\b/, "Chicken"], [/\bgraza\b/, "Olive oil"],
    [/^(?!.*\b(?:cereal|milk|cream|creamer|syrup|cookies?|baking|cocoa|pudding|spread|butter cups cer)\b).*\b(?:butterfinger|snickers|twix|kit kat|skittles|starburst|haribo|sweetarts?|milky way|jolly rancher|twizzlers?|reeses?|reese s)\b/, "Candy"], [/^(?:hershey\w* (?:s )?)?kisses\b/, "Candy"],
    [/\bice (?:breakers?|cubes?) (?:spearm|pepperm|winterg|gum)|\btrident\b/, "Gum"], [/\bbaileys\b/, "Baileys"], [/\b(?:heineken|corona|budweiser|bud light|coors|miller lite|modelo|stella artois|guinness|blue moon|samuel adams|sam adams?|sam ad|shiner|michelob|yuengling|labatt)\b/, "Beer"], [/\bwhite claw\b|\btruly hard\b/, "Hard seltzer"],
    [/\bchomps\b|\bslim jim\b/, "Beef sticks"], [/\bjack link\w*\b/, "Beef jerky"], [/^(?!.*\b(?:sauce|sce|pesto)\b).*\b(?:barilla|delverde|de cecco|ronzoni|creamette)\b/, "Pasta"], [/\bgoldfish\b|\bcheez ?its?\b/, "Crackers"], [/^(?!.*\bdip\b).*\b(?:lays|lay s|ruffles)\b/, "Potato chips"], [/^(?!.*\b(?:dip|salsa|queso)\b).*\btostitos\b/, "Tortilla chips"], [/\bfritos\b/, "Corn chips"], [/\bpop ?tarts?\b/, "Toaster pastries"],
    [/\b(?:perrier|pellegrino|topo chico|saratoga sparkling)\b/, "Sparkling water"], [/\b(?:aquafina|dasani|poland spring|evian|deer park|nursery (?:pure )?water|nursery pure)\b/, "Water"], [/\bliquid iv\b/, "Electrolyte mix"], [/\bred bull\b|\bmonster energy\b|\bcelsius\b/, "Energy drink"],
    [/\bziploc (?:cont|food st)\w*/, "Food containers"], [/\balways (?:maxi|ultra|infin)\w*/, "Pads"], [/\btampax\b/, "Tampons"], [/\bold spice\b(?!.*(?:wash|shamp))|\bsecret (?:invis|outlast|clin)\w*|\bspeed stick\b/, "Deodorant"], [/\birish spring\b(?!.*wash)/, "Bar soap"], [/\bdowny\b/, "Fabric softener"], [/\bwindex\b/, "Glass cleaner"], [/\bdawn (?:dish|ultra|plat)\w*/, "Dish soap"], [/\bfriskies\b|\bfancy feast\b/, "Cat food"], [/\btidy cats?\b/, "Cat litter"],
    [/\blean cuisin\w*\b|\bstouffer\w*\b|\bmarie callend\w*\b/, "Frozen meals"], [/\breddi ?wh?ip\b/, "Whipped cream"], [/\bbreyers\b|\bben jerry\w*\b|\bhaagen\b/, "Ice cream"], [/\bpeet s\b|\bstarbucks\b|\bdunkin\b/, "Coffee"], [/\bh and h\b/, "Half and half"], [/\bkc master\w*\b|\bsweet baby ray\w*\b/, "BBQ sauce"], [/\bkraft ?din\w*\b|\bannie s? ?(?:mac|shells)\b|\bvelveeta shells\b/, "Macaroni and cheese"], [/\bnutell?a\w*\b/, "Nutella"], [/\bsplenda\b/, "Sweetener"], [/\bfolger\w*\b/, "Coffee"], [/\bsoftsoap\b/, "Hand soap"], [/\bziploc sn?a?nd\w*\b/, "Sandwich bags"], [/\bhugg?(?:ies)? wipe/, "Baby wipes"], [/\bl ?p sauce\b|\blea perrin\w*\b/, "Worcestershire sauce"], [/\bv8\b/, "Vegetable juice"], [/\bbiscoff\b/, "Cookies"],
    [/\b(?:cabernet|merlot|chardonnay|pinot|sauvignon|riesling|malbec|prosecco|bordeaux|sancerre|medoc|emilion|rioja|cotes d\w+|zinfandel|shiraz|syrah|moscato|chianti)\b/, "Wine"],
    [/\bbounty\b/, "Paper towels"], [/\bcottonelle\b|\bcharmin\b|\bchrmn\b|\bangel soft\b/, "Toilet paper"], [/\bpuffs (?:tiss|fac|plus|ultra)\w*|^puffs\b|\bkleenex\b/, "Tissues"], [/\bduracell\b|\benergizer\b/, "Batteries"], [/\bcolgate\b|\bcrest\b|\bsensodyne\b|\bpronamel\b/, "Toothpaste"], [/\bgain\b|\btide\b|\bpersil\b/, "Laundry detergent"], [/\bcascade\b/, "Dishwasher detergent"], [/\bpowerade\b|\bgatorade\b/, "Sports drink"],
    [/\bcountry crock\b|\bcntry crock\b/, "Margarine"], [/\blistoo?erine\b/, "Mouthwash"], [/\bbarebells\b|\bquest bar\b|\bkind bar\b/, "Protein bars"], [/\bcheetos?\b/, "Cheetos"], [/\bdoritos?\b/, "Doritos"], [/\bpringles?\b/, "Potato chips"], [/\bla ?croix\b|\bspindrift\b/, "Sparkling water"], [/\bwheat thins?\b|\btriscuits?\b|\britz\b/, "Crackers"], [/\boreos?\b|\bc\w*ahoy\b|\bchips ahoy\b/, "Cookies"], [/\bpepsi\b|\bcoke\b|\bcoca ?cola\b|\bsprite\b|\bdr pepper\b/, "Soda"], [/\bprego\b|\bragu\b/, "Pasta sauce"], [/\bhellmann?s?\b/, "Mayonnaise"], [/\bfolgers\b|\bmaxwell house\b/, "Coffee"], [/\bhuggies\b|\bpampers\b|\bluvs\b/, "Diapers"],
  ];
  // chips are bought by brand, so the brand is the variety: "LAYS MAGIC MASALA" is Chips, Lay's
  const CHIPS = [[/\blay ?s\b/, "Lay's"], [/\bruffles\b/, "Ruffles"], [/\bpringles?\b/, "Pringles"], [/\bkurkure\b/, "Kurkure"], [/\butz\b/, "Utz"], [/\bcape cod\b/, "Cape Cod"], [/\bkettle brand\b/, "Kettle Brand"]];
  // parathas too: "DEEP ALOO PARATHA 38" is Aloo paratha, Deep
  const PARATHA = [[/\bdeep\b/, "Deep"], [/\bhaldiram\w*\b/, "Haldiram's"], [/\ba+shirva+d\b/, "Aashirvaad"], [/\bvadilal\b/, "Vadilal"], [/\bswad\b/, "Swad"], [/\bashoka\b/, "Ashoka"], [/\bkawan\b/, "Kawan"]];
  const byMaker = (name, low) => {
    const of = /^(?:Potato chips|Chips)$/.test(name) && CHIPS.find(([re]) => re.test(low));
    const filled = name === "Puff" && /\bpav bhaji\b/.test(low); // a pastry, by its filling: Vadilal's Pav Bhaji Jumbo Puff
    return { name, kind: of ? of[1] : filled ? "Pav bhaji" : "", known: true, clear: true, head: of ? "chips" : null, maker: true };
  };
  // A short form that isn't in SHORT, when only one word it knows can be meant: all the consonants and none in another
  // order ("KETCHP", "SMTHIES"), or its beginning ("CONDITIO", "CHOCOLA")
  let KNOWN = null;
  const within = (g, w) => {
    let i = 0;
    for (const c of w) if (c === g[i]) i++;
    return i === g.length;
  };
  const bare = (w) => w[0] + w.slice(1).replace(/[aeiouy]/g, "").replace(/(.)\1+/g, "$1");
  // Spresh's till prints 20 letters of a name and drops the rest: "VADILAL PUNJABI SAMO", "DEEP ALOO PARATHA 38".
  // So the last word, or the last number, of a name that long may be only its beginning
  const cutOff = (name) => /^\S.{18}\S(?: [A-Z])?$/.test(String(name || ""));
  function inFull(g, last, cut) {
    if (g.length < 4 || !/^[a-z]+$/.test(g) || NOISE.test(g)) return g;
    KNOWN ||= [...new Set([...SAID, ...PHRASES.flatMap((x) => x[0]), ...Object.keys(FORMS), ...Object.values(KIND).flatMap((k) => [...k]), ...OTHER])].filter((w) => w.length > 4);
    if (KNOWN.includes(g) || SAID.has(g) || OTHER.has(g) || Object.hasOwn(KIND, g) || KNOWN.includes(singular(g))) return g;
    const b = bare(g),
      fits = KNOWN.filter((w) => w[0] === g[0] && w.length > g.length && ((g.length >= (last ? (cut ? 4 : 5) : 6) && w.startsWith(g)) || (b.length >= 3 && b.length >= g.length - 2 && b === bare(w) && within(g, w))));
    return fits.length === 1 ? fits[0] : g;
  }
  // said on every pack, so not a variety
  const USUAL = /^(vitamin|homogenized|grade|aa|pure|loaf|cane|enriched|all|purpose|stick|brand|frozen|bulk|sliced|lean|cooking|pulp|not|from|concentrate|squeezed|ball|head|in|on|and|crown|pint|quart|percent|sandwich|each)$/;
  // { name, kind, known }: "WEG SHARP CHED SHR" -> Cheddar cheese, "Sharp shredded". Not known: only the receipt's words
  // "SM00THIES", "L0TUS R00T", "0RG": a zero inside a word is the letter
  const noZeros = (t) => String(t || "").replace(/(?<=[A-Za-z])0+(?=[A-Za-z])/g, (z) => "O".repeat(z.length)).replace(/(?<=[a-z])1(?=[a-z])/g, "l").replace(/^A2(?=[A-Z]{4})/, "A2 ").replace(/\b0(?=[A-Za-z]{2}[A-Za-z ])/g, "O").replace(/(?<=[A-Za-z]{3})0\b/g, "O");
  // "CUT MEAT", "HALAL MEAT": a meat counter's line that doesn't say which animal. It can be another one every time, so
  // it's never filled in, and what it was is never remembered
  const anyMeat = (name) => /^(?:(?:FRESH|FRZN?|FROZEN|HALAL|CUT|CUTS|MIX|MIXED|CURRY|BONE IN|W BONE|WITH BONE|BNLS|BONELESS|SMALL|LARGE|REDUCED?|LB|\d+) )*MEATS?(?: (?:CUT|CUTS|MIX|MIXED|CURRY|BONE IN|W BONE|WITH BONE|BNLS|BONELESS|SMALL|LARGE|HALAL|LB|\d+))*$/.test(key(noZeros(name)).trim());
  // Flour goes by what shoppers call it. "UNBLEACHED" says how it was made, not which flour it is: on its own it's all
  // purpose flour, next to another word it's that one ("UNBLEACHED BREAD FLOUR"). Whole wheat, almond and the like are
  // read as before
  function flourOf(name) {
    const got = readName(name);
    if (!got.includes("flour") || got.some((w) => /^(tortilla|wrap|wheat|taco|burrito|tostada|chip)$/.test(w))) return null;
    const low = " " + String(name).toLowerCase().replace(/[^a-z]+/g, " ") + " ";
    for (const [re, called] of [
      [/ self ?(?:rising|risng|rsng|rise|ris) | slf (?:rising|rsng|ris) /, "Self rising flour"],
      [/ bread | brd /, "Bread flour"],
      [/ cake /, "Cake flour"],
      [/ pastry | pstry /, "Pastry flour"],
    ])
      if (re.test(low)) return called;
    if (got.some((w) => /^(almond|coconut|rice|corn|chickpea|gram|oat|rye|spelt|cassava|tapioca|potato|semolina|buckwheat|barley|millet|sorghum|atta|maida|besan|masa)$/.test(w))) return null;
    return / (?:ap|a p|all purp\w*|all prps\w*|unbl\w*|unblch\w*|bleach\w*|blch\w*|white|wht|plain) /.test(low) ? "All purpose flour" : null;
  }
  // Labels name how a food is made or cut; shoppers don't. [the receipt's words, what it's called, its variety, your
  // product that is the same thing under a wider name]. A line that also names a dish made with it isn't one of these
  const SHOPPER = [
    [/ confect\w* | 10x | powd\w* sugar | sugar powd\w* | icing sugar /, "Powdered sugar"],
    [/ chick ?peas? | garbanzos? /, "Chickpeas"],
    [/ (?:gr?nd|ground) (?:beef )?(?:chuck|round|sirloin|sirl) | (?:chuck|round|sirloin) (?:gr?nd|ground) | (?:beef|bf) (?:7[05]|8[05]|9[0356]) ?(?:0?[4-7]|1[05]|2[05]|30)?\b /, "Ground beef"],
    [/ dishwashing liq\w* | dish liq\w* /, "Dish soap"],
    [/ neufch\w* /, "Cream cheese"],
    [/ american singles | singles american | process\w* (?:american )?cheese | american cheese | american chs /, "Cheese", "American", "Cheese"],
    [/ lactaid /, "Milk", "Lactose free"],
    [/ black pepper | (?:pepper|ppr) (?:black|blk) | blk (?:pepper|ppr) /, "Black pepper", "", "Pepper"],
    [/ tom\w* puree /, "Tomato puree"],
    [/ evap\w* (?:milk|mlk) | (?:milk|mlk) evap\w* /, "Evaporated milk"],
    [/ lemon (?:juice|jce) /, "Lemon juice"],
    [/ lime (?:juice|jce) /, "Lime juice"],
    [/ bitter (?:melon|gourd) | karela /, "Bitter melon"],
    [/ aubergines? | brinjal /, "Eggplant"],
    [/ saltines? /, "Crackers", "Saltine"],
    [/ spr?kl\w* (?:water|wtr|watr) /, "Sparkling water"],
  ];
  const DISH = / (?:salad|soup|hummus|dip|chips?|snack\w*|cookies?|cake|donuts?|pasta|burgers?|patt\w+|sauce|ravioli|pizza|bread|bagels?|roll\w*|meatballs?|creamers?|ice|popcorn|jerky|sausages?|steaks?|chocolate|choc|mix|kit|beans|sandwich\w*|crisps?|noodles?|tea|dressing|marinade|marinated|rub|cashews?|almonds?|salami|turkey|chicken|chkn|ckn|pork|ham|bacon|tuna|salmon|cottage|cot|sour|pills?|caplets?|supplement) /;
  function shopperName(name) {
    if (anyMeat(name)) return null;
    const flour = flourOf(name);
    if (flour) return { name: flour, kind: "", wider: flour === "All purpose flour" ? "Flour" : null };
    const low = " " + noZeros(name).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() + " ",
      hit = SHOPPER.find(([re]) => re.test(low));
    if (!hit || DISH.test(low.replace(/ garbanzo beans /, " garbanzo "))) return null;
    return { name: hit[1], kind: hit[2] || "", wider: hit[3] || null };
  }
  // your product for it: by that name, by the receipt's own words, or by its wider name
  const shopperIn = (s, name, products) => {
    const by = (n) => products.find((p) => p.names.some((x) => plainWords(x) === plainWords(n)));
    const own = by(name), // not "SUGAR 10X", which would be your Sugar
      part = own && own.names.every((x) => wordsOf(x).every((w) => wordsOf(s.name).includes(w)));
    return by(s.name) || (part ? null : own) || (s.wider && by(s.wider)) || null;
  };
  function commonName(name, code) {
    name = noZeros(name);
    if (anyMeat(name)) return { name: "Meat", kind: "", known: true, clear: false, head: null };
    const said = shopperName(name);
    if (said) return { name: said.name, kind: said.kind, known: true, clear: true, head: said.name === "Cheese" ? "cheese" : null };
    // a long word with one letter misread: "STRAUBERRIES"
    const got = readName(name, code).map((g, i, all) => inFull(g, i === all.length - 1 || (cutOff(name) && i === all.length - 2 && all[i + 1].length === 1), cutOff(name))).map((g) => (g.length >= 8 && !SAID.has(g) && !NOISE.test(g) ? [...SAID].find((w) => w.length >= 7 && w[0] === g[0] && oneOff(g, w)) || g : g)),
      cap = (t) => t && t[0].toUpperCase() + t.slice(1);
    const low = String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, " "),
      made = MAKER.find(([re]) => re.test(low));
    if (made) return byMaker(made[1], low);
    const brand = BRANDS.find(([re]) => re.test(low));
    if (brand) {
      const into = madeOf(got);
      if (!into || into[1] === brand[1] || (into[0] && TASTE.test(into[0]))) return byMaker(brand[1], low);
    }
    for (const [need, called] of COMMON) {
      if (!need.every((w) => got.includes(w))) continue;
      if (called === "Black pepper" && got.some((w) => /^(chicken|turkey|pork|beef|ham|salmon|tuna|bacon|cashew)$/.test(w))) continue; // seasoned with it
      if (need[0] === need[1] && got.filter((w) => w === need[0]).length < 2) continue; // "half half"
      const head = need.at(-1),
        kinds = need.map((w) => KIND[w]).filter(Boolean),
        left = got.filter((w) => !need.includes(w) && (!NOISE.test(w) || /^\d%$/.test(w))),
        // "TOMATO SOUP", "RICE KRISPIES": made of it, not it
        nots = [OTHER.has(head) || need.length > 1 ? new Set() : OTHER, ...need.map((w) => (OTHER.has(head) ? null : NOT[w])).filter(Boolean)];
      if (left.some((w) => !kinds.some((k) => k.has(w)) && nots.some((k) => k.has(w)))) break;
      const of = wordsOf(called);
      // words it doesn't know: a maker's in front of "cheese" is fine, not one after "milk" (Duds) or next to a flavor
      const odd = left.filter((w) => w.length > 1 && !ALSO.test(w) && !of.includes(w) && !kinds.some((k) => k.has(w)) && !USUAL.test(w) && !NOISE.test(w)),
        many = PLURAL.test(head) && new RegExp("(?:s|ies)[^a-z]*$", "i").test(String(name).trim()) && got.filter((w) => w !== code).at(-1) === head,
        first = got.findIndex((w) => w.length > 1 && !NOISE.test(w)) === got.indexOf(head), // "OLIVES GRILLED", "BLUEBERRIES REALLY BIG"
        clear = !odd.length || many || need.length > 1 || (OTHER.has(head) && !FLAVOR.test(head)) || (!FLAVOR.test(head) && odd.every((w) => got.indexOf(w) < got.indexOf(head)));
      let kind = (called === "Tomatoes" ? got : left).filter((w) => kinds.some((k) => k.has(w)) && !USUAL.test(w) && !called.toLowerCase().includes(w));
      // "MILK LOW FAT 2%" is 2% milk, and "MILK LOW" is low fat
      if (head === "milk") kind = kind.some((w) => /^\d%$/.test(w)) ? kind.filter((w) => /%$/.test(w) || !/^(low|fat|lowfat|reduced|fit)$/.test(w)) : kind.join() === "low" ? ["low", "fat"] : kind;
      // how it's made or cut, not a kind anyone asks for: "sweet cream" butter, "part skim" mozzarella, ginger "root"
      kind = kind.filter((w) => !({ butter: /^(sweet|cream)$/, sugar: /^granulated$/, ginger: /^root$/, mozzarella: /^(part|skim)$/, mushroom: /^(whole|prt|cp)$/ }[head] || /^$/).test(w));
      if (head === "yogurt") kind = kind.flatMap((w) => (w === "lowfat" ? ["low", "fat"] : w));
      if (head === "mushroom") kind = /\b(?:crimini|cremini|baby bella)\b/i.test(name) ? ["baby", "bella"] : kind;
      // pasta goes by its shape: spaghetti, rotini
      if (called === "Pasta" && !kind.length && head !== "pasta") kind = need.includes("macaroni") && /elb/i.test(name) ? ["elbow"] : need;
      // "GNOCCHI POTATO", "FOCACCIA ROASTED TOMATO": a food made of it stands there too
      if (!clear || odd.some((w) => /^(gnocchi|focaccia|ravioli|tortellini|burrito|tamale|enchilada|empanada|dumpling|pizza|soup|chowder|risotto)$/.test(w))) {
        const into = madeOf(got);
        if (into?.[2] && into[1] !== called && into[0] !== head) return { name: into[1], kind: "", known: true, clear: true, head: null };
      }
      if (called === "Paratha") {
        const by = PARATHA.find(([re]) => re.test(low));
        return { name: /\b(?:aloo|alu)\b/.test(low) ? "Aloo paratha" : called, kind: by ? by[1] : "", known: true, clear: true, head };
      }
      const led = (first && (!FLAVOR.test(head) || new RegExp("\\b" + head.replace(/y$/, "(?:y|ie)") + "(?:e?s)\\b", "i").test(name))) && !/^(chicken|pork|beef|turkey|fish|clam|lobster|crab|shrimp|egg|mustard|tortilla|rice|cheese)$/.test(head);
      return { name: called, kind: cap([...new Set(kind)].join(" ")) || "", known: true, clear: clear || led, head };
    }
    const made2 = madeOf(got);
    // "WB VANILLA" is Wegmans ice cream. It could be something else that tastes of it, so it's only offered
    if (!made2 && got.includes("vanilla") && got.every((w) => w === "vanilla" || NOISE.test(w) || w.length < 3)) return { name: "Ice cream", kind: "Vanilla", known: true, clear: false, head: null };
    if (made2) return { name: made2[1], kind: "", known: true, clear: made2[2], head: null };
    // nothing it surely is: the receipt's own words, written out
    const own = String(name || "")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[^a-z0-9%&']+/)
      .filter((w) => w && !/^\d+$/.test(w) && !/^(gv|weg|wb|wgo?|kro|sc|dp|wt|mm|ks|sfwy|pc|np|mvp|\d+(oz|ct|pk|lb|g|kg|x|p))$/.test(w))
      .map((w) => (Object.hasOwn(SHORT, w) ? SHORT[w] : w));
    return { name: cap(own.join(" ")) || "", kind: "", known: false, clear: false, head: null };
  }
  // says how it's cut, grown or packed, whatever it is
  const ALSO = /^(really|big|teeny|tiny|jumbo|grilled|pitted|persian|yellow|white|green|red|golden|black|brown|blue|purple|seedless|vine|keitt|batch|sweet|steamed|baked|heart|cut|chunk|chunky|quick|peeled|trimmed|washed|ready|ripe|seeded|plant|live|stem|stalk|leaf|leave|hydro|hydroponic|greenhouse|local|wild|grown|farm|select|choice|fancy|extra|super|thick|thin|crispy|crunchy|style|homestyle|traditional|fine|coarse|kosher|unsalted|salted|roasted|button|bean|floret|spear|tip|slice|sliced|diced|chopped|halve|piece|value|pure|real|lite|light|low|reduced|free|fat|sodium|gluten|new|deli|snack|fresh|tender|artisan|gourmet|imported|unsweetened|raw|dry|dried|toasted|baby|petite|wedge|strip|tray|clamshell|pod|loose|or|on|in)$/;
  // drinks, candy and soap come in these: "CRUSH GRAPE" isn't grapes
  // more than one of them is the fruit itself: a flavor is printed as "STRAWBERRY", not "DRSCL STRAWBERRIES"
  const PLURAL = /^(apple|orange|grape|lemon|lime|cherry|strawberry|blueberry|raspberry|blackberry|peach|pear|plum|mango|kiwi|banana|cranberry|almond|peanut|pecan|walnut|onion|date)$/;
  const FLAVOR = /^(apple|orange|grape|lemon|lime|cherry|strawberry|blueberry|raspberry|blackberry|peach|pear|plum|mango|pineapple|watermelon|kiwi|banana|coconut|honey|mint|ginger|lemonade|chocolate|almond|peanut|pecan|walnut|cinnamon|butter|cheese ball|cocoa|cranberry|chip|crisp|bar|corn|pepper|onion|garlic|salt|ball|date|soap|cream)$/;
  // Brands that stand for one thing: "CHOBANI PEACH" is yogurt. A line that names another thing goes by that
  // ("OREO ICE CREAM"); the maker's own words for it don't change it
  const BRANDS = Object.entries({
    Candy: "olips|m ms?|hershey\\w*|kisses|nerds|sour patch|swedish fish|life ?savers|werthers?|tootsie|airheads?|laffy taffy|mike ike|hot tamales|jelly belly|whoppers|junior mints|almond joy|3 musketeers|payday|trolli|sixlets|smarties|charleston chew|milk duds",
    Chocolate: "milka|lindt|lindor|ghirardelli|ghir|godiva|ferrero|toblerone|cadbury|dove (?:choc\\w*|prom\\w*|dark|milk)|endangered species|endspecies|chocolove|tonys choc\\w*",
    Cookies: "oreos?|chips ahoy|nutter butter|fig newtons?|milano|famous amos|lorna doone|teddy grahams?|tates|voortman|keebler",
    Crackers: "ritz|triscuits?|wheat thins|club crkr|town house|wasa|marys gone|simple mills",
    Cereal: "cheerios?|froot loops|frosted flakes|frosted mini|lucky charms|cinn\\w* toast|raisin bran|special k|kix|trix|cocoa puffs|cap n crunch|grape nuts|kashi|honey bunches|pebbles|corn flakes|rice krispies|shredded wheat|wheaties|golden grahams|cookie crisp|corn pops|apple jacks|magic spoon|post cereal|kelloggs?",
    "Rice Krispies treats": "krispies? tr\\w*",
    "Potato chips": "lays|ruffles|kettle brand|cape cod|utz|wavy lays",
    "Tortilla chips": "tostitos?|takis|siete chip\\w*|late july|on the border",
    "Corn chips": "fritos?|bugles",
    "Pita chips": "stacys?",
    Popcorn: "smartfood|skinny ?pop|boom ?chicka\\w*|orville|pop secret|act ii",
    Pretzels: "snyders?|rold gold|dots pretz\\w*",
    "Snack mix": "chex mix",
    Soda: "coca ?cola|coke|pepsi|sprite|fanta|7 ?up|dr pepper|mtn dew|mountain dew|canada dry|schweppes|a w root|mug root|barqs|crush|sunkist soda|jarritos|poppi|olipop|zevia|reeds|virgils|squirt|fresca",
    "Sports drink": "gatorade|gtrde|powerade|body ?armor|propel|prime hydration",
    Water: "smart ?water|fiji|essentia|crystal geyser|arrowhead|zephyrhills|ozarka|ice mountain|voss|core hydration|lifewtr|liquid death",
    "Sparkling water": "la ?croix|bubly|spindrift|polar seltz\\w*|waterloo|sparkling ice|gerolsteiner",
    "Iced tea": "pure leaf|snapple|gold peak|arizona|honest tea|lipton iced",
    Tea: "bigelow|celestial|twinings|tazo|yogi|traditional medic\\w*|harney|tetley",
    "Energy drink": "celsius|reign|bang energy|c4 energy|red bull|5 hour",
    Juice: "ocean spray|capri sun|hi c|sunny d\\w*|bolthouse|naked juice|odwalla|minute maid|juicy juice|suja|honest kids|welchs? 100",
    "Vegetable juice": "v8",
    Kombucha: "gts|synergy|health ade|brew ?dr\\w*|humm|kevita",
    "Drink mix": "kool ?aid|crystal light|nesquik|ovaltine|country time",
    Yogurt: "chobani|chbni|chob|oikos|fage|dannon|activia|yoplait|siggis?|noosa|two good|go ?gurt|danimals|greek gods|stonyfield|stnyfld|wallaby|brown cow",
    Kefir: "lifeway",
    Creamer: "coffee ?mate|intl delight|international delight|nut ?pods",
    "Oat milk": "oatly|planet oat",
    "Ice cream": "talenti|magnum|klondike|drumstick|edys|dreyers|blue bell|halo top|good humor|haagen|ben jerry\\w*|breyers|friendlys|tillamook ic|van leeuwen|jenis",
    "Ice pops": "popsicle|outshine|fla vor ice|otter pops|jonny pops",
    Pizza: "digiorno|di ?giorn\\w*|red baron|tombstone|freschetta|totinos? (?:party|pizza)|screamin sicil\\w*|ellios|celeste",
    "Pizza rolls": "totinos? rol\\w*|totinos",
    Waffles: "eggo|kodiak waf\\w*",
    Sandwiches: "uncrustables?|hot pockets?",
    "Frozen meals": "lean cuisine|stouffers?|healthy choice|smart ones|marie callend\\w*|hungry man|banquet",
    "Fish sticks": "gortons?",
    "Hot dogs": "ball park|nathans?|hebrew national",
    Sausage: "johnsonville|jvlle",
    Pepperoni: "hormel pepp\\w*",
    "Lunch kits": "lunchables?",
    Spam: "spam",
    Cheese: "velveeta slices|sargento|boursin|babybel|polly o|laughing cow",
    "Macaroni and cheese": "kraft dinner|velveeta shells|mac n cheese|mac cheese|mac chs|shells n (?:c|ch\\w*)|shells cheese|deluxe shells|annies shells",
    "Ranch dressing": "hidden valley|hdn vly",
    Mayonnaise: "hellmanns?|hlmn\\w*|best foods|dukes|kewpie",
    Mustard: "grey poupon|guldens",
    "Hot sauce": "franks red\\w*|valentina|crystal hot",
    "BBQ sauce": "sweet baby ray\\w*|stubbs|bulls eye",
    "Steak sauce": "a 1 steak|a1 steak",
    "Worcestershire sauce": "lea perrin\\w*",
    "Soy sauce": "kikkoman|san j",
    "Pasta sauce": "prego|ragu|raos?(?! spa| pen| pasta)|classico",
    Salsa: "pace pic\\w*|pace chunk\\w*",
    "Canned tomatoes": "ro ?tel|hunts tom\\w*|muir glen|cento",
    Seasoning: "danos?|tajin|old bay|slap ya mama|lawrys|mrs dash|tony chach\\w*|everything but the bagel|sazon|adobo",
    Shortening: "crisco short\\w*",
    "Cooking spray": "pam",
    Flour: "king arthur|gold medal|white lily",
    "Pancake mix": "bisquick|pearl milling|krusteaz",
    "Maple syrup": "mrs butterw\\w*|log cabin",
    "Whipped topping": "cool whip",
    "Cake mix": "duncan hines",
    "Chocolate spread": "nutella",
    Rice: "kohinoor|ben s original|bens original|uncle bens|minute rice|success rice|mahatma|royal basmati",
    Broth: "swanson|better than boull\\w*",
    "Baked beans": "bushs?",
    "Canned pasta": "chef boyardee|spaghettios",
    Tortillas: "mission|guerrero|banderita|tia rosa|siete tort\\w*",
    Bread: "wonder|natures own|dave s|daves killer|sara lee|arnold|oroweat|brownberry|home pride|ezekiel|pepperidge farm? (?:whl|white|wheat|swirl)|schwebels|bimbo",
    Rolls: "kings hawaiian|martins potato",
    "English muffins": "thomas",
    "Snack cakes": "hostess|little debbie|tastykake|twinkies|entenmanns?",
    "Toaster pastries": "pop ?tarts?",
    "Protein bars": "clif|larabar|rxbar|quest|barebells|built bar|think thin|perfect bar|gomacro|kind",
    "Granola bars": "nature valley|quaker chewy|nutri ?grain|fiber one",
    Diapers: "huggies|pampers|luvs|pull ups",
    "Baby food": "gerber|beech ?nut|happy ?baby|plum organics|once upon a farm",
    "Baby formula": "enfamil|similac",
    "Protein powder": "vital protein\\w*|vitalprotein\\w*|orgain|premier protein powd\\w*",
    "Protein shake": "premier protein|muscle milk|fairlife core|core power|ensure|boost original",
    "Cat food": "fancy feast|friskies|meow mix|sheba|9 lives",
    "Dog food": "pedigree|blue buffalo|cesar|rachael ray|alpo",
    "Dog treats": "milk ?bones?|greenies|beggin|pup peroni",
    "Cat treats": "temptations",
    "Cat litter": "tidy cats?|fresh step|scoop away",
    "Dish soap": "dawn|palmolive|ajax dish",
    "Dishwasher detergent": "cascade|finish (?:quant|powerb|tab|deterg)\\w*",
    "Laundry detergent": "tide|persil|gain (?:liq|flings|laun|deterg)\\w*|gain|arm hammer (?:liq|laun|det)\\w*|purex|woolite",
    "Fabric softener": "downy|snuggle",
    "Dryer sheets": "bounce",
    "Glass cleaner": "windex",
    "Air freshener": "febreze|glade|air wick",
    Cleaner: "mr clean|fabuloso|pine sol|scrubbing bubb\\w*|formula 409|soft scrub",
    "Trash bags": "glad (?:kitch|force|tall|trash|drawst)\\w*|hefty (?:strong|ultra|trash|tall)\\w*",
    "Storage bags": "ziploc|zplc",
    "Paper towels": "brawny|viva|sparkle",
    "Hand soap": "softsoap",
    Toothpaste: "crest|sensodyne|colgate|aquafresh|toms of maine",
    "Mouthwash": "listerine|scope|act fluor\\w*",
    Shampoo: "pantene|head shoulders|h s shamp\\w*|tresemme|garnier fructis|herbal essence\\w*|aussie|ogx|suave shamp\\w*",
    Deodorant: "degree|axe|arrid|right guard|native deod\\w*",
    Razors: "gillette|schick",
    "Lip balm": "chapstick|chap stick|burts bees|lipbalm|lip balm|carmex",
    "Pain reliever": "tylenol|advil|aleve|motrin|excedrin|ibuprofen|acetaminophen|aspirin|naproxen",
    "Allergy medicine": "claritin|zyrtec|allegra|benadryl|loratadine|cetirizine|flonase",
    Antacid: "tums|pepto|rolaids|pepcid|omeprazole|alka seltz\\w*",
    "Cold medicine": "ny ?quil|day ?quil|mucinex|robitussin|theraflu|sudafed|delsym",
    Bandages: "band ?aids?",
    Lotion: "aveeno|cetaphil|cerave|eucerin|jergens|lubriderm",
    "Vegan butter": "earth balance|violife plant b\\w*|miyokos",
    Margarine: "i cant believe|imperial marg\\w*|country crock|blue bonnet|parkay",
  }).map(([n, w]) => [new RegExp("\\b(?:" + w + ")\\b"), n]);
  // these say how it tastes or looks, not that it's something else
  const TASTE = /^(sandwich|mint|caramel|chocolate|fudge|truffle|cookie|taco|bean|berry|melon|roll|puff|punch|cake|straw|cheese|butter|sprout|franks?|bar|cola|pie|candy|cacao|toast|salad|stock|soap|towel|glaze|dip|biscuit)$/;

  // Foods and other things that are made out of, taste of or go with something else. When nothing above fits, the last
  // of these on the receipt says what it is: "PESTO CHICKEN WRAP" is a wrap. Words together first, then single ones
  const PHRASES = [
    "macaron:Macarons", "curry paste:Curry paste", "mozzarella stick:Mozzarella sticks", "serrano sauce:Hot sauce", "chili crisp:Chili crisp", "coconut sugar:Coconut sugar", "noodle dumpling:Egg noodles", "mochi:Mochi", "goat cheese:Goat cheese", "ice cream:Ice cream", "ice pop:Ice pops", "ice cream bar:Ice cream bars", "fudge bar:Fudge bars", "fig bar:Fig bars", "fruit bar:Fruit bars", "energy bar:Protein bars", "snack bar:Snack bars", "cereal bar:Cereal bars", "nut bar:Nut bars", "mixed nut:Mixed nuts", "mix nut:Mixed nuts", "brazil nut:Brazil nuts", "sunflower seed:Sunflower seeds", "pumpkin seed:Pumpkin seeds", "hemp seed:Hemp seeds", "coconut flour:Coconut flour", "almond flour:Almond flour", "bone broth:Bone broth", "beef broth:Beef broth", "vegetable broth:Vegetable broth", "beef stock:Beef stock", "chocolate syrup:Chocolate syrup", "dish washing:Dish soap", "fruit punch:Fruit punch", "protein drink:Protein shake", "energy shot:Energy drink", "roast beef:Roast beef", "corned beef:Corned beef", "beef jerky:Beef jerky", "beef pattie:Ground beef", "beef patty:Ground beef", "sausage patty:Sausage", "chili bean:Chili beans", "green bean:Green beans", "lima bean:Lima beans", "lentil soup:Soup", "crushed tomato:Canned tomatoes", "sun dried tomato:Sun-dried tomatoes", "dill spear:Pickles", "lotus root:Lotus root", "bamboo shoot:Bamboo shoots", "dragon fruit:Dragon fruit", "passion fruit:Passion fruit", "star fruit:Star fruit", "napa cabbage:Cabbage", "mung bean sprout:Bean sprouts", "crab cake:Crab cakes", "fish fillet:Fish fillets", "onion ring:Onion rings", "tater tot:Tater tots", "potato puff:Tater tots", "potato tot:Tater tots", "cotton candy:Candy", "corn dog:Corn dogs", "pot pie:Pot pies", "mac cheese:Macaroni and cheese", "cheese stick:Cheese sticks", "cheese spread:Cheese spread", "coffee filter:Coffee filters", "coffee creamer:Creamer", "sea salt:Salt", "pink salt:Pink salt", "chili powder:Chili powder", "garlic powder:Garlic powder", "onion powder:Onion powder", "curry powder:Curry powder", "cocoa powder:Cocoa powder", "milk powder:Powdered milk", "dry milk:Powdered milk", "crushed pepper:Crushed red pepper", "pepper flake:Crushed red pepper", "cayenne:Cayenne pepper", "soy milk:Soy milk", "soy beverage:Soy milk", "oat beverage:Oat milk", "almond beverage:Almond milk", "lactose milk:Milk", "sweet tea:Tea", "iced tea:Iced tea", "tea bag:Tea", "whipped topping:Whipped cream", "cooking wine:Cooking wine", "fish sauce:Fish sauce", "dipping sauce:Dipping sauce", "wing sauce:Wing sauce", "steak sauce:Steak sauce", "pizza sauce:Pizza sauce", "cranberry sauce:Cranberry sauce", "cheese sauce:Cheese sauce", "mineral water:Sparkling water", "water enhancer:Water enhancer", "vitamin water:Vitamin water", "tonic water:Tonic water",
    "eye cream:Eye cream", "hand cream:Hand cream", "face wash:Face wash", "hand wash:Hand soap", "facial cleanser:Face wash", "body lotion:Lotion", "body cream:Lotion", "body butter:Lotion", "face mask:Face mask", "face cream:Face cream", "shower gel:Body wash", "bubble bath:Bubble bath", "shaving cream:Shaving cream", "shave gel:Shaving cream", "hair color:Hair color", "hair spray:Hairspray", "nail polish:Nail polish", "makeup remover:Makeup remover", "lip gloss:Lip gloss", "diaper cream:Diaper cream", "pain relief:Pain reliever", "pain reliever:Pain reliever", "allergy relief:Allergy medicine", "cold flu:Cold medicine", "cough drop:Cough drops", "fish oil:Fish oil", "castor oil:Castor oil", "baby oil:Baby oil", "infant formula:Baby formula", "baby cereal:Baby cereal", "pet food:Pet food", "bird food:Bird food", "bird seed:Bird food", "puppy food:Dog food", "kitten food:Cat food", "cat treat:Cat treats", "rawhide:Dog treats", "laundry soap:Laundry detergent", "laundry pod:Laundry detergent", "laundry pac:Laundry detergent", "laundry liquid:Laundry detergent", "dishwasher:Dishwasher detergent", "fabric softene:Fabric softener", "floor cleaner:Floor cleaner", "toilet cleaner:Toilet cleaner", "bathroom cleaner:Bathroom cleaner", "disinfecting wipe:Disinfecting wipes", "stain remover:Stain remover", "air freshener:Air freshener", "bathroom tissue:Toilet paper", "tall kitchen bag:Trash bags", "storage bag:Storage bags", "gallon bag:Storage bags", "lunch bag:Lunch bags", "cotton pad:Cotton pads", "tin foil:Aluminum foil", "cling wrap:Plastic wrap", "light bulb:Light bulbs", "cupcake liner:Cupcake liners", "paper cup:Paper cups", "plastic cup:Plastic cups", "plastic fork:Plastic cutlery", "plastic spoon:Plastic cutlery",
  ].map((x) => [x.split(":")[0].split(" "), x.split(":")[1]]);
  const FORMS = Object.fromEntries(
    (
      "wrap:Wraps butterbun:Buns creambun:Buns focaccia:Focaccia_bread enchilada:Enchiladas japchae:Japchae hacao:Dumplings zuppa:Soup burrito:Burritos taquito:Taquitos taco:Tacos tamale:Tamales tostada:Tostadas quesadilla:Quesadillas empanada:Empanadas pierogi:Pierogies pierogie:Pierogies gyoza:Dumplings potsticker:Dumplings dumpling:Dumplings wonton:Wontons sushi:Sushi calzone:Calzones stromboli:Stromboli pizza:Pizza sandwich:Sandwiches slider:Sliders burger:Burgers hamburger:Hamburgers frank:Hot_dogs wiener:Hot_dogs sausage:Sausage bratwurst:Bratwurst meatloaf:Meatloaf meatball:Meatballs jerky:Jerky bologna:Bologna spam:Canned_meat krab:Crab " +
      "coriander:Coriander peppercorn:Peppercorns allspice:Allspice cornstarch:Corn_starch flaxseed:Flaxseed agave:Agave tzatziki:Tzatziki grit:Grits challah:Challah batard:Bread boule:Bread baguette:Baguette cotija:Cotija_cheese ghee:Ghee bison:Bison liver:Liver lox:Smoked_salmon haddock:Haddock swordfish:Swordfish flounder:Flounder sole:Sole calamari:Calamari squid:Calamari octopus:Octopus sturgeon:Sturgeon caviar:Caviar pomelo:Pomelo pluot:Pluots longan:Longan rambutan:Rambutan starfruit:Starfruit honeydew:Honeydew yam:Yams habanero:Habanero_peppers broccolini:Broccolini portobello:Mushrooms bella:Mushrooms taro:Taro cassava:Cassava yuca:Yuca tomatillo:Tomatillos microgreen:Microgreens lemongrass:Lemongrass pierogy:Pierogies acai:Acai sake:Sake dolma:Dolmas dolmade:Dolmas nori:Seaweed gim:Seaweed wasabi:Wasabi broom:Broom mop:Mop glove:Gloves pad:Pads calcium:Calcium citracal:Calcium flower:Flowers rose:Flowers bouquet:Flowers firewood:Firewood toy:Toys sock:Socks vacuum:Vacuum vac:Vacuum enchilada:Enchiladas prosciutto:Prosciutto multivitamin:Vitamins probiotic:Probiotics hopia:Pastries shortbread:Shortbread_cookies raviolo:Ravioli brush:Brushes " +
      "soup:Soup chowder:Soup bisque:Soup ramen:Ramen pho:Pho stew:Stew chili:Chili broth:Broth stock:Broth bouillon:Bouillon gravy:Gravy curry:Curry risotto:Risotto stuffing:Stuffing noodle:Noodles ravioli:Ravioli tortellini:Tortellini lasagna:Lasagna gnocchi:Gnocchi salad:Salad slaw:Coleslaw hummus:Hummus guacamole:Guacamole dip:Dip spread:Spread salsa:Salsa sauce:Sauce pesto:Pesto dressing:Salad_dressing ranch:Ranch_dressing marinade:Marinade glaze:Glaze seasoning:Seasoning rub:Seasoning syrup:Syrup jam:Jam jelly:Jelly preserve:Preserves marmalade:Marmalade relish:Relish pickle:Pickles kimchi:Kimchi miso:Miso tofu:Tofu tempeh:Tempeh seitan:Seitan applesauce:Applesauce puree:Puree " +
      "cake:Cake cupcake:Cupcakes cheesecake:Cheesecake pie:Pie tart:Tarts cobbler:Cobbler brownie:Brownies cookie:Cookies cracker:Crackers biscuit:Biscuits scone:Scones muffin:Muffins donut:Donuts donette:Donuts doughnut:Donuts danish:Danish pastry:Pastries croissant:Croissants strudel:Strudel eclair:Eclairs macaron:Macarons macaroon:Macaroons bagel:Bagels bun:Buns roll:Rolls loaf:Bread bread:Bread brioche:Brioche baguette:Baguette flatbread:Flatbread cornbread:Cornbread naan:Naan pita:Pita_bread lavash:Flatbread tortilla:Tortillas crouton:Croutons pancake:Pancakes waffle:Waffles crepe:Crepes toast:Toast muesli:Muesli granola:Granola cereal:Cereal oatmeal:Oatmeal " +
      "chip:Chips crisp:Chips straw:Straws popcorn:Popcorn pretzel:Pretzels puff:Puffs seaweed:Seaweed candy:Candy gummy:Gummies gummie:Gummies gumdrop:Candy lollipop:Candy marshmallow:Marshmallows fudge:Fudge truffle:Truffles chocolate:Chocolate caramel:Caramels mint:Mints gum:Gum pudding:Pudding gelatin:Gelatin jello:Gelatin custard:Custard gelato:Gelato sorbet:Sorbet sherbet:Sherbet popsicle:Ice_pops frosting:Frosting icing:Frosting sprinkle:Sprinkles sundae:Ice_cream mochi:Mochi " +
      "kefir:Kefir yogurt:Yogurt creamer:Creamer eggnog:Eggnog oatmilk:Oat_milk almondmilk:Almond_milk soymilk:Soy_milk juice:Juice soda:Soda cola:Soda seltzer:Sparkling_water lemonade:Lemonade limeade:Limeade punch:Fruit_punch kombucha:Kombucha smoothie:Smoothies lassi:Lassi horchata:Horchata shake:Shakes latte:Coffee_drink frappuccino:Coffee_drink cappuccino:Coffee_drink espresso:Coffee cider:Cider matcha:Matcha tea:Tea coffee:Coffee electrolyte:Electrolyte_drink ipa:Beer lager:Beer ale:Beer pilsner:Beer stout:Beer beer:Beer wine:Wine vodka:Vodka rum:Rum gin:Gin tequila:Tequila whiskey:Whiskey margarita:Margarita_mix vinegar:Vinegar psyllium:Psyllium collagen:Collagen protein:Protein_powder whey:Protein_powder creatine:Creatine probiotic:Probiotics vitamin:Vitamins multivitamin:Vitamins melatonin:Melatonin magnesium:Magnesium zinc:Zinc biotin:Biotin antacid:Antacid ibuprofen:Ibuprofen acetaminophen:Acetaminophen aspirin:Aspirin supplement:Supplements " +
      "cashewyurt:Yogurt horseradish:Horseradish tamarind:Tamarind persimmon:Persimmons durian:Durian jackfruit:Jackfruit napa:Cabbage daikon:Radishes sprout:Sprouts lentil:Lentils bean:Beans franks:Hot_dogs quinoa:Quinoa yeast:Yeast sirloin:Sirloin_steak loin:Pork_loin andouille:Sausage mandarin:Mandarins cutie:Mandarins melon:Melon berry:Berries medley:Mixed_vegetables cottage:Cottage_cheese grillo:Pickles gouda:Gouda_cheese brie:Brie_cheese cheddar:Cheddar_cheese mozzarella:Mozzarella_cheese cheese:Cheese butter:Butter chimi:Chimichangas chimichanga:Chimichangas takoyaki:Takoyaki blues:Blueberries " +
      "bonbon:Chocolate truffles:Chocolate cacao:Chocolate oyster:Oysters chestnut:Chestnuts " +
      "lotion:Lotion moisturizer:Moisturizer cleanser:Face_wash serum:Face_serum toner:Toner sunscreen:Sunscreen shampoo:Shampoo conditioner:Conditioner hairspray:Hairspray deodorant:Deodorant antiperspirant:Deodorant toothpaste:Toothpaste toothbrush:Toothbrush mouthwash:Mouthwash floss:Dental_floss razor:Razors soap:Soap bodywash:Body_wash wipe:Wipes tissue:Tissues napkin:Napkins towel:Paper_towels diaper:Diapers bandage:Bandages bandaid:Bandages mascara:Mascara lipstick:Lipstick eyeliner:Eyeliner foundation:Foundation ointment:Ointment condom:Condoms tampon:Tampons pantiliner:Pantiliners " +
      "detergent:Laundry_detergent softener:Fabric_softener bleach:Bleach cleaner:Cleaner disinfectant:Disinfectant sponge:Sponges litter:Cat_litter battery:Batteries batterie:Batteries candle:Candles charcoal:Charcoal foil:Aluminum_foil freshener:Air_freshener repellent:Insect_repellent lighter:Lighters bulb:Light_bulbs"
    )
      .split(" ")
      .map((x) => x.split(":"))
      .map(([w, n]) => [w, n.replace(/_/g, " ")]),
  );
  // too wide to fill in: "sauce" says less than you'd call it
  const WIDE = /^(taco|cheese|butter|cacao|sauce|spread|dip|pad|rose|brush|flower|toy|sole|roll|puff|mint|straw|bean|berry|medley|sprout|shake|protein|vitamin|toast|chili|punch|cottage|loin|rub|stock|melon|truffle|frank|puree|soap|towel|bar|glaze|foundation|mask|toner|gin|rum|cutie|supplement)$/;
  function madeOf(got) {
    for (const [need, name] of PHRASES) if (need.every((w) => got.includes(w))) return [null, name, true];
    const w = got.findLast((w) => Object.hasOwn(FORMS, w));
    return w ? [w, FORMS[w], !WIDE.test(w)] : null;
  }
  // What a line on a receipt is: { id, sure } for one of your products, { id: null, add } for something new. add is
  // commonName()'s answer; add.clear says that it's safe to fill in, else it's only offered
  const plainWords = (t) => wordsOf(t).filter((w) => !NOISE.test(w)).sort().join(" ");
  function choose(name, products, code) {
    if (anyMeat(name)) return { id: null, sure: false, add: commonName(name) };
    const said = shopperName(name);
    if (said) {
      const p = shopperIn(said, name, products);
      return { id: p?.id || null, sure: !!p, add: commonName(name) };
    }
    const m = matchItem(name, products, code),
      add = commonName(name, code);
    // both know it, but say different things: "BREAD DUMPLINGS" isn't your Bread
    const own = m && products.find((p) => p.id === m.id).names.flatMap((n) => wordsOf(n)),
      apart = m?.sure && add.clear && !add.maker && !wordsOf(add.name).some((w) => own.includes(w) || own.some((k) => KIND[k]?.has(w) || KIND[w]?.has(k))),
      exact = m?.sure && add.clear && products.find((p) => p.id !== m.id && p.names.some((n) => plainWords(n) === plainWords(add.name)) && wordsOf(add.name).length > own.length);
    if (exact) return { id: exact.id, sure: true, add };
    // "SHRED CHEDDAR" is your Cheese, in the variety Cheddar
    const cheese = add.clear && /^(Cheddar|Mozzarella|Swiss|Provolone|Gouda|Colby|Colby Jack|Pepper Jack|Monterey Jack|American|Muenster|Havarti) cheese$/i.exec(add.name),
      isCheese = (p) => p.names.some((n) => plainWords(n) === "cheese");
    if (cheese && m?.sure && isCheese(products.find((p) => p.id === m.id))) return { ...m, add: { ...add, kind: cheese[1], head: "cheese" } };
    if (m?.sure && !apart && !(add.maker && !products.find((p) => p.id === m.id).names.some((n) => wordsOf(n).some((w) => wordsOf(add.name).includes(w))))) return { ...m, add };
    if (add.known) {
      const bare = plainWords,
        is = bare(add.name),
        same = products.find((p) => p.names.some((n) => bare(n) === is));
      if (same) return { id: same.id, sure: add.clear, add };
      // only "FLOUR": most likely your All purpose flour, so it's asked
      const ap = add.name === "Flour" && shopperIn({ name: "All purpose flour" }, "All purpose flour", products);
      if (ap) return { id: ap.id, sure: false, add };
      // potato chips are your Chips
      const chips = add.clear && add.name === "Potato chips" && products.find((p) => p.names.some((n) => bare(n) === bare("Chips")));
      if (chips) return { id: chips.id, sure: true, add };
      // aloo paratha is your Paratha when you have no Aloo paratha
      const para = add.name === "Aloo paratha" && products.find((p) => p.names.some((n) => bare(n) === bare("Paratha")));
      if (para) return { id: para.id, sure: true, add };
      const plain = cheese && products.find(isCheese);
      if (plain) return { id: plain.id, sure: true, add: { ...add, kind: cheese[1], head: "cheese" } };
      if (add.maker) return { id: null, sure: false, add };
      if (m) {
        // "Coconut water" isn't your Water, but Cheddar may well be your Cheese
        const words = products.find((p) => p.id === m.id).names.flatMap((n) => wordsOf(n)),
          more = wordsOf(add.name).filter((w) => !words.includes(w));
        if (more.length && more.every((w) => !words.some((k) => KIND[k]?.has(w) || KIND[w]?.has(k)))) return { id: null, sure: false, add };
      }
    }
    return m ? { ...m, add } : { id: null, sure: false, add };
  }
  // sold in kinds at different prices: Gala and Honeycrisp apples. Other kinds ("large" eggs) go by the product's name
  const VARIED = /^(cheese|apple|orange|grape|potato|tomato|onion|mango|lettuce|rice|cherry|pear|plum|mushroom|bell|pepper|chips|paratha)$/;

  // the name in full words, for guessing its category: "GRND BF" -> "ground beef"
  const plain = (name) => readName(name).join(" ");
  // ---------- how much is in the pack ----------
  // units as the app writes them, and how many lb, pieces or gal each is
  const MEASURE = { lb: { lb: 1, oz: 1 / 16, kg: 2.20462, g: 0.00220462 }, each: { each: 1, dozen: 12, "box of 14": 14, "box of 18": 18, "box of 30": 30, "pack of 6": 6, bunch: 1, head: 1 }, gal: { gal: 1, "half gal": 0.5, qt: 0.25, "fl oz": 1 / 128, L: 0.264172, ml: 0.000264172 } };
  const UNITS = { "FL OZ": "fl oz", FLOZ: "fl oz", LB: "lb", LBS: "lb", "#": "lb", OZ: "oz", CT: "each", CNT: "each", COUNT: "each", PK: "each", PACK: "each", PC: "each", PCS: "each", P: "each", GAL: "gal", QT: "qt", PT: "pt", PINT: "pt", LTR: "L", LITER: "L", L: "L", ML: "ml", KG: "kg", GM: "g", G: "g", DOZ: "dozen", DZ: "dozen" };
  // more than this isn't a pack from a grocery shelf: "365 L" is a brand, "24/7" isn't a size
  const MOST = { lb: 50, oz: 200, "fl oz": 200, each: 1000, gal: 5, qt: 8, pt: 8, L: 10, ml: 5000, kg: 25, g: 5000, dozen: 15 };
  // every size a receipt name gives: "SODA 12PK 12OZ" -> [{ size: 12, unit: "each" }, { size: 12, unit: "oz" }]
  function sizesOf(name) {
    const k = String(name || "")
      .toUpperCase()
      .replace(/(\d)\s?0Z\b/g, "$1OZ") // "160Z", "2.5 0Z"
      .replace(/(\d)O(?=\s?(?:OZ|LB|CT|PK)\b)/g, "$10")
      .replace(/\bHALF ?(?=GAL|LB)/g, "1/2 ");
    const out = [];
    // "1 1/2 LB", "12/12OZ", "6X1.5L", "10.5 OZ"
    const re = /(?:(\d+(?:\.\d+)?)\s?[X/]\s?|(\d+)\s+(?=[1-3]\/[2-4]\s?-?[A-Z]))?(?:([1-3]\/[2-4])|(\d*\.?\d+))\s?-?(FL ?OZ|LBS?|#(?!\d)|OZ|COUNT|CNT|CT|PACK|PK|PCS?|P|GAL(?:LON)?|QT|PINT|PT|ML|LTR|LITER|L|KG|GM|G|DOZ|DZ)(?![A-Z])/g;
    for (const m of k.matchAll(re)) {
      if (m[5] === "L" && cutOff(name) && /^(?: [A-Z])?$/.test(k.slice(m.index + m[0].length))) continue; // "2L" may be a cut "2LB"
      if (/\d$/.test(k.slice(0, m.index)) || (m[5] === "L" && /^\/?F/.test(k.slice(m.index + m[0].length)))) continue; // "L/F" is low fat
      let n = +m[4];
      if (m[3]) n = m[3][0] / m[3][2] + (+m[2] || 0);
      // "1/2 GAL" and "3/4 LB" are a half and three quarters, "12/12 OZ" is twelve of them
      else if (m[1] && /[1-3]\s?\/\s?[2-4]\s?-?[A-Z#]/.test(m[0]) && +m[1] < n) n = m[1] / n;
      else if (m[1]) n *= m[1];
      const u = UNITS[m[5].replace("GALLON", "GAL").replace("FLOZ", "FL OZ")];
      if (!(n > 0) || n > MOST[u] || (m[5] === "P" && n < 3)) continue;
      out.push(u === "pt" ? { size: n * 16, unit: "fl oz" } : u === "gal" && n === 0.5 ? { size: 1, unit: "half gal" } : { size: Math.round(n * 1e4) / 1e4, unit: u });
    }
    // "EGGS 2 X 12", "LG EGGS 18": a bare number of eggs
    const eggs = /\bEGGS?\b/.test(k) && !out.length && /(?:\b(\d)\s?X\s?)?\b(12|18|24|30|36|60)\b/.exec(k);
    if (eggs) out.push({ size: eggs[2] * (eggs[1] || 1), unit: "each" });
    if (!out.length) {
      if (/\bHG\b/.test(k)) out.push({ size: 1, unit: "half gal" });
      else if (/\bGAL(LON)?\b/.test(k)) out.push({ size: 1, unit: "gal" });
      else if (/\bDO?Z(EN)?\b/.test(k)) out.push({ size: 1, unit: "dozen" });
      else if (/\bQU?A?R?T\b/.test(k)) out.push({ size: 1, unit: "qt" });
      else if (/\b(PINT|PT)\b/.test(k)) out.push({ size: 16, unit: "fl oz" });
    }
    return out;
  }
  const sizeOf = (name) => sizesOf(name)[0] || null;

  // the size most stores sell, only ever offered as a question. The first name found in the product's own is used
  const USUALLY = [
    ["almond milk|oat milk|soy milk|creamer", 1, "half gal"], ["buttermilk|half and half", 1, "qt"], ["evaporated milk|condensed milk|coconut milk", 0, ""], ["milk", 1, "gal"], ["heavy cream|whipping cream", 16, "fl oz"], ["ice cream", 1.5, "qt"],
    ["cream cheese", 8, "oz"], ["sour cream|cottage cheese", 16, "oz"], ["peanut butter", 16, "oz"], ["almond butter", 12, "oz"], ["butter", 1, "lb"], ["yogurt", 32, "oz"], ["cheese", 8, "oz"], ["bread", 20, "oz"], ["brown sugar|powdered sugar", 2, "lb"], ["sugar", 4, "lb"], ["flour", 5, "lb"],
    ["pasta|spaghetti", 1, "lb"], ["oats", 42, "oz"], ["black beans|kidney beans|pinto beans|chickpeas", 15, "oz"], ["salt", 26, "oz"], ["ketchup", 32, "oz"], ["orange juice", 52, "fl oz"], ["juice|lemonade", 64, "fl oz"], ["olive oil", 17, "fl oz"], ["oil", 48, "fl oz"], ["vinegar", 32, "fl oz"], ["coffee", 12, "oz"], ["hummus", 10, "oz"],
    ["strawberries|carrots", 1, "lb"], ["potatoes", 5, "lb"], ["onions", 3, "lb"], ["mushrooms", 8, "oz"], ["grape tomatoes|cherry tomatoes", 10, "oz"],
  ].map(([re, size, unit]) => [new RegExp("\\b(?:" + re + ")\\b"), size, unit]);

  // The sizes to tap when the receipt doesn't say, most usual first. The first name found in the product's own is used
  const PACKS = [
    ["flour|atta|maida|besan|sugar", "5 lb,2 lb,10 lb,20 lb"], ["rice", "10 lb,20 lb,5 lb,2 lb"], ["almond milk|oat milk|soy milk|creamer", "1 half gal,1 qt,32 fl oz"], ["condensed milk|evaporated milk|coconut milk", ""], ["buttermilk|half and half|heavy cream|whipping cream", "1 qt,16 fl oz,1 half gal"],
    ["milk", "1 gal,1 half gal,1 qt"], ["ice cream", "1.5 qt,1 half gal,16 fl oz"], ["cream cheese", "8 oz,16 oz"], ["peanut butter|almond butter", "16 oz,12 oz,28 oz,40 oz"], ["butter", "1 lb,8 oz,2 lb"], ["shredded cheese|cheese", "8 oz,16 oz,2 lb,5 lb"], ["yogurt|sour cream|cottage cheese|curd|dahi", "32 oz,16 oz,24 oz,5 lb"],
    ["parathas?", "4 each,16 each,5 each"], ["bread", "20 oz,24 oz,16 oz"], ["pasta|spaghetti|macaroni", "1 lb,12 oz,9 oz,2 lb"], ["salt", "26 oz,3 lb,4 lb"], ["olive oil", "17 fl oz,1 L,2 L"], ["oil", "48 fl oz,1 gal,1 half gal,32 fl oz"], ["juice|lemonade", "64 fl oz,52 fl oz,1 gal"],
    ["lentils?|dal|beans?|chickpeas|peas", "2 lb,4 lb,1 lb,15 oz"], ["potato(?:es)?", "5 lb,10 lb,3 lb,1 lb"], ["onions?", "3 lb,2 lb,5 lb,10 lb"], ["eggs?", "1 dozen,1 box of 18,1 box of 30,1 pack of 6"],
  ].map(([re, list]) => [new RegExp("\\b(?:" + re + ")\\b"), list]);
  const ANY = { lb: "1 lb,8 oz,2 lb,5 lb", gal: "1 half gal,1 gal,1 qt,16 fl oz", each: "1 each,4 each,6 each,12 each", box12: "1 dozen,1 box of 18,1 box of 30", box18: "1 box of 18,1 dozen,1 box of 30" };
  // at most four of [{ size, unit }]: first the ones given (the guess, your own packs), then the usual ones. The ones
  // that give a normal price per lb come first, and the others only make it up to three
  function packChoices({ food = "", cmp, each, first = [], range = null }) {
    const M = MEASURE[BOX[cmp] ? "each" : cmp] || {},
      amount = (e) => +e.size * (M[e.unit] ?? NaN),
      rate = (e) => (each / amount(e)) * (BOX[cmp] || 1),
      found = PACKS.find(([re]) => re.test(food.toLowerCase())),
      sizes = (list) => (list || "").split(",").map((t) => ({ size: parseFloat(t), unit: t.replace(/^\S+ /, "") })).filter((e) => amount(e) > 0),
      usual = sizes(found?.[1]),
      out = [];
    for (const e of [...first, ...(usual.length ? usual : sizes(ANY[cmp]))])
      if (amount(e) > 0 && !out.some((o) => Math.abs(amount(o) / amount(e) - 1) < 0.01)) out.push({ size: +e.size, unit: e.unit });
    const fits = (e) => !range || (rate(e) >= range.lo - 0.005 && rate(e) <= range.hi + 0.005),
      fit = out.filter(fits);
    return [...fit, ...out.filter((e) => !fits(e))].slice(0, Math.min(4, Math.max(3, fit.length)));
  }

  // How much one of a line is, for its price per lb, piece or gal: { size, unit, sure, why, rate }.
  //   line: { name, each: the price of one, weighed }     cmp: what the product is compared by (lb, each, box12, box18, gal)
  //   food: the product's name     kept: [{ size, unit, price, exact }] what this line was last time, exact by item number
  //   own: [{ size, unit, price }] your saved prices of it at this store     range: { lo, hi } normal prices per cmp, or null
  // The first that applies: the weight or size on the receipt, the size you confirmed before, the pack in your Price
  // list at about this price, and else a guess. sure: safe to save without asking. why, when it isn't:
  //   none .. no idea, it has to be typed      usual .. what most stores sell      moved .. your pack, at quite another price
  //   mixed . it could be one of several       odd .... the price per lb it gives isn't normal for this food
  const BOX = { box12: 12, box18: 18 };
  function packOf({ name, each, weighed, cmp, food = "", kept = [], own = [], range = null }) {
    const kind = BOX[cmp] ? "each" : cmp,
      M = MEASURE[kind],
      amount = (e) => +e.size * (M[e.unit] ?? NaN),
      rate = (e) => (each / amount(e)) * (BOX[cmp] || 1),
      near = (e, by) => each / e.price > 1 / by - 1e-9 && each / e.price < by + 1e-9,
      byPrice = (a, b) => Math.abs(a.price - each) - Math.abs(b.price - each),
      odd = (e) => !!range && !(rate(e) >= range.lo - 0.005 && rate(e) <= range.hi + 0.005);
    const done = (e, sure, why = "") => {
      if (sure && odd(e)) (sure = false), (why = "odd");
      return { size: e.size, unit: e.unit, sure, why, rate: rate(e) };
    };
    const none = { size: "", unit: BOX[cmp] === 12 ? "dozen" : BOX[cmp] === 18 ? "box of 18" : Object.keys(M)[0], sure: false, why: "none", rate: null };
    if (weighed) return kind === "lb" ? done({ size: 1, unit: "lb" }, true) : none;
    // written on the receipt. An ounce of milk is a fluid ounce, and "EACH ... 40 CT" is one out of a box of 40
    let said = sizesOf(name).map((s) => (kind === "gal" && s.unit === "oz" ? { ...s, unit: "fl oz" } : s));
    const count = said.find((s) => s.unit === "each" && s.size > 1);
    if (kind === "each" && /\bEA(CH)?\b/i.test(name)) said = [];
    said = said.filter((s) => amount(s) > 0);
    if (BOX[cmp])
      said = said.map((s) => {
        const n = amount(s);
        return n === 18 ? { size: 1, unit: "box of 18" } : n % 12 ? { size: n, unit: "each" } : { size: n / 12, unit: "dozen" };
      });
    if (said.length) {
      // "12PK 12OZ" can be 12 oz in all or 12 of 12 oz: your own size of it tells, or the only one with a normal price
      const all = said.length === 1 && kind !== "each" && count ? [said[0], { size: Math.round(said[0].size * count.size * 100) / 100, unit: said[0].unit }] : said;
      if (all.length === 1) return done(all[0], true);
      const was = [...kept, ...own].find((e) => all.some((s) => Math.abs(amount(s) / amount(e) - 1) < 0.01)),
        fit = range ? all.filter((s) => !odd(s)) : [];
      if (was) return done(all.find((s) => Math.abs(amount(s) / amount(was) - 1) < 0.01), true);
      return fit.length === 1 ? done(fit[0], true) : done(fit[0] || all[0], false, "mixed");
    }
    // what you said it was last time. A name can stand for more than one size, an item number can't
    const last = kept.find((e) => amount(e) > 0 && (e.exact || near(e, 1.25)));
    if (last) return done(last, true);
    // the pack in your Price list, when the price says it's the same one
    const mine = own.filter((e) => amount(e) > 0 && e.price > 0).sort(byPrice),
      close = mine.filter((e) => near(e, 1.25)),
      sizes = (es) => new Set(es.map((e) => amount(e).toFixed(3))).size;
    if (close.length && (sizes(close) === 1 || Math.abs(close[0].price - each) < 0.005)) return done(close[0], true);
    if (close.length) return done(close[0], false, "mixed");
    if (mine.length && near(mine[0], 1.6)) return done(mine[0], false, "moved");
    // sold by the piece: one, unless it's a bag of them
    if (kind === "each" && !BOX[cmp]) return /\b(BAG|BG|PK|PACK|MULTI)\b/i.test(name) ? none : done({ size: 1, unit: "each" }, true);
    if (BOX[cmp]) return done({ size: 1, unit: none.unit }, false, "usual");
    const text = food.toLowerCase(),
      u = USUALLY.find(([re]) => re.test(text)),
      guess = u && { size: u[1], unit: u[2] };
    return guess && amount(guess) > 0 && !odd(guess) ? done(guess, false, "usual") : none;
  }
  // The normal range of a food out of data/price-guide.json, per cmp, or null. A longer name that has the food's name in
  // it ("boneless chicken breast fillet") gets twice the room, like tools/merge-prices.js does
  const foodKey = (t) => wordsOf(t).join(" ");
  function rangeOf(guide, names, cmp) {
    const ks = names.map(foodKey);
    let best = null;
    for (const g of guide || []) {
      if (g.u !== cmp) continue;
      for (const n of g.n) {
        const k = foodKey(n);
        if (ks.includes(k)) return { lo: g.lo, hi: g.hi };
        if (ks.some((x) => (" " + x + " ").includes(" " + k + " ")) && (!best || k.length > best.len)) best = { len: k.length, lo: g.lo / 2, hi: g.hi * 2 };
      }
    }
    return best && { lo: best.lo, hi: best.hi };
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

  const api = { parseReceipt, bestOf, check, commonName, choose, anyMeat, VARIED, matchItem, closest, plain, sizeOf, sizesOf, packOf, packChoices, rangeOf, findDuplicate, priceAdvice };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.GrocialReceipt = api;
})(typeof window !== "undefined" ? window : this);
