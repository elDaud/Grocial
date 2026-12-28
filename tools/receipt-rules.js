// The receipt scan's rules, checked against what a line really was. Shared by tools/receipt-rules.html (upload a
// receipt, correct what the scan got wrong, copy a report) and by whoever changes js/receipt.js with that report:
//   node tools/receipt-rules.js report.json          # each line of the report, and what the rules say about it now
//   node tools/receipt-rules.js report.json --save   # also keeps the ones they get right in tests/receipt-cases.json,
//                                                      so node tests/receipt.test.js "[cases]" fails if one breaks
// tests/receipt-cases.json is public: it holds only the words on the receipt and what they mean, never a store, date,
// price or anything about the buyer.
(function (root) {
  const flat = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
  // "Tomatoes" and "Plum": how a product and its variety are written in one box
  const full = (name, kind) => name + (kind && !flat(name).includes(flat(kind)) ? ", " + kind : "");

  // what the scan makes of a line's name: { text, sure, meat }. sure: filled in by itself; not sure: only offered
  // products: [{ id, name, names }]
  function say(R, products, name, code) {
    if (R.anyMeat(name)) return { text: "", sure: false, meat: true };
    const c = R.choose(name, products, code),
      own = c.id != null && products.find((p) => p.id === c.id);
    if (own) return { text: full(own.name, c.add?.kind), sure: !!c.sure, meat: false };
    if (c.add?.known && c.add.name) return { text: full(c.add.name, c.add.kind), sure: !!c.add.clear, meat: false };
    return { text: "", sure: false, meat: false };
  }
  // data/price-guide.json as a price list, for someone who has none yet
  const guideList = (items) => items.map((x, i) => ({ id: "g" + i, name: x.n[0][0].toUpperCase() + x.n[0].slice(1), names: x.n }));
  // "Tomatoes, plum" and "Plum tomato" are the same answer
  const words = (s) => flat(s).split(" ").map((w) => w.replace(/IES$/, "Y").replace(/OES$/, "O").replace(/(?<=[^S])S$/, "")).sort().join(" ");
  const same = (a, b) => words(a) === words(b);

  // The printed lines a report may carry: the items only. What's above them (address, phone, cashier) and below the
  // total (card, points, member) stays out, and so does any long number in between
  const PRIVATE = /\b(CARD|VISA|MASTER ?CARD|AMEX|DEBIT|CREDIT|ACCOUNT|ACCT|MEMBER|CUSTOMER|CUST|CASHIER|SHOPPER|SERVED|HOST|PHONE|TEL|NAME|APPROVAL|AUTH|REWARDS?|LOYALTY)\b|\(?\d{3}\)?[-. ]\d{3}[-. ]\d{4}|@\w+\.\w/i;
  function itemLines(lines, items) {
    const texts = lines.map((l) => String(l.text ?? l)),
      at = (raw) => texts.findIndex((t) => flat(t) === flat(raw)),
      spots = items.flatMap((x) => [at(x.raw), at(x.priceRaw)]).filter((i) => i >= 0);
    if (!spots.length) return [];
    return texts
      .slice(Math.min(...spots), Math.max(...spots) + 1)
      .filter((t) => !PRIVATE.test(t))
      .map((t) => t.replace(/\d{6,}/g, (n) => (/^0+\d{4,5}$/.test(n) ? n : "0".repeat(n.length))));
  }

  const api = { say, same, guideList, itemLines };
  if (typeof module !== "object" || !module.exports) return void (root.GrocialRules = api);
  module.exports = api;
  if (require.main !== module) return;

  const fs = require("fs"),
    path = require("path"),
    R = require("../js/receipt"),
    products = guideList(require("../data/price-guide.json").items),
    CASES = path.join(__dirname, "../tests/receipt-cases.json"),
    [file, flag] = process.argv.slice(2);
  if (!file) return void console.log("node tools/receipt-rules.js report.json [--save]");
  const report = JSON.parse(fs.readFileSync(file, "utf8")),
    cases = JSON.parse(fs.readFileSync(CASES, "utf8"));
  let right = 0,
    kept = 0,
    all = 0;
  for (const r of report.receipts || []) {
    console.log("\n" + (r.store || "?") + (r.note ? "\n  note: " + r.note : ""));
    for (const f of ["store", "date", "total"]) if (String(r[f] ?? "") !== String(r[f + "Read"] ?? "")) console.log("  " + f + " read as " + (r[f + "Read"] ?? "nothing") + ", is " + r[f]);
    for (const x of r.items || []) {
      const extra = x.missed ? "MISSED LINE" : x.not ? "NOT AN ITEM" : [x.qty !== x.qtyRead && "qty " + x.qtyRead + " -> " + x.qty, x.paid !== x.paidRead && "price " + x.paidRead + " -> " + x.paid].filter(Boolean).join(", ");
      if (x.missed || x.not || !x.want) {
        console.log("  -  " + (x.read || x.want) + (extra ? "  [" + extra + "]" : "  (no answer given)"));
        continue;
      }
      const now = say(R, products, x.read, x.code),
        good = now.meat || same(now.text, x.want);
      all++;
      right += good;
      console.log("  " + (good ? (now.sure ? "ok" : "ok, asks") : "XX") + "  " + x.read + "  is " + x.want + (good ? "" : ", rules say " + (now.text || "nothing")) + (extra ? "  [" + extra + "]" : ""));
      if (flag !== "--save" || now.meat || !good || cases.some((c) => same(c.read, x.read) && c.code === x.code)) continue;
      cases.push({ read: x.read, ...(x.code ? { code: x.code } : {}), is: now.text, sure: now.sure });
      kept++;
    }
  }
  console.log("\n" + right + " of " + all + " names right" + (flag === "--save" ? ", " + kept + " kept as new tests" : ""));
  if (kept) fs.writeFileSync(CASES, "[\n" + cases.map((c) => "  " + JSON.stringify(c)).join(",\n") + "\n]\n");
})(typeof window !== "undefined" ? window : this);
