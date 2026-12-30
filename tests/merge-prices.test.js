// node tests/merge-prices.test.js: the price merger's checks (no network)
const assert = require("assert");
const { cleanPack, checkPack, guideRange, who } = require("../tools/merge-prices.js");
const pack = (by, items) => cleanPack({ grocial: 1, by, stores: [{ id: "a", n: "Al-Aqsa" }], items }, "2026-12-20");
const item = (n, u, price, size, unit) => ({ n, u, p: { a: [{ price, size, unit }] } });
let n = 0;
const t = (name, f) => (f(), n++, console.log("  ✓ " + name));

t("a first-time price outside the guide is left out; one inside is kept", () => {
  const c = checkPack(pack("Sam", [item("rice", "lb", 18.99, 1, "lb"), item("Basmati rice", "lb", 18.99, 10, "lb"), item("cumin powder", "lb", 6.49, 140, "oz")]), []);
  assert.deepStrictEqual([c.kept, c.dropped.length], [1, 2]);
  assert.match(c.dropped[0], /rice at Al-Aqsa: \$18\.99 vs usual \$0\.60 to \$5\.00 per lb/);
});
t("a product not in the guide is kept", () => {
  assert.strictEqual(checkPack(pack("Sam", [item("rooh afza", "each", 99, 1, "each")]), []).kept, 1);
});
t("guide: exact names use the range, longer names get twice the room, units must match", () => {
  assert.deepStrictEqual(guideRange("Cumin powder", "lb"), { lo: 3, hi: 16 });
  assert.deepStrictEqual(guideRange("garlic powder", "lb"), { lo: 0.5, hi: 16 });
  assert.strictEqual(guideRange("garlic", "each"), null);
  assert.ok(guideRange("eggs", "box18"));
});
t("other people's prices still win over the guide", () => {
  const others = [pack("Ali", [item("rice", "lb", 9, 1, "lb")])];
  assert.strictEqual(checkPack(pack("Sam", [item("rice", "lb", 8.5, 1, "lb")]), others).kept, 1);
});
t("sends without a name: a random id keeps people apart, and only goes with Anonymous", () => {
  const send = (by, id, price) => cleanPack({ grocial: 1, by, id, stores: [{ id: "a", n: "Al-Aqsa" }], items: [item("rice", "lb", price, 1, "lb")] }, "2026-12-20");
  const a = send("Anonymous", "0123456789abcdef", 9), b = send("Anonymous", "fedcba9876543210", 8.5);
  assert.strictEqual(a.id, "0123456789abcdef");
  assert.notStrictEqual(who(a), who(b));
  assert.strictEqual(who(a), who(send("Anonymous", "0123456789abcdef", 2)));
  assert.strictEqual(checkPack(b, [a]).kept, 1); // the other Anonymous counts as someone else's report
  assert.strictEqual(send("Ali", "0123456789abcdef", 2).id, undefined);
  assert.strictEqual(send("Anonymous", "<b>@x</b>", 2).id, undefined);
});
console.log("\n" + n + " passed, 0 failed");
