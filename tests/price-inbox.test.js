// node tests/price-inbox.test.js: the Cloudflare Worker's checks (GitHub is faked, no network)
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const src = fs.readFileSync(path.join(__dirname, "../tools/price-inbox/worker.js"), "utf8");
const SITE = "https://eldaud.github.io";
let filed, ghStatus, n = 0;
globalThis.fetch = async (url, o) => (filed.push({ url, ...JSON.parse(o.body) }), new Response("{}", { status: ghStatus }));

(async () => {
  const worker = (await import("data:text/javascript," + encodeURIComponent(src))).default;
  const send = async (data, origin = SITE) => {
    const r = await worker.fetch(new Request("https://inbox.example/submit", { method: "POST", headers: { Origin: origin }, body: JSON.stringify(data) }), { GITHUB_TOKEN: "t", REPO: "o/r", ORIGINS: "https://elDaud.github.io" });
    return [r.status, await r.json()];
  };
  const note = (feedback) => send({ grocial: 1, feedback });
  const t = async (name, f) => ((filed = []), (ghStatus = 201), await f(), n++, console.log("  ✓ " + name));

  await t("a note becomes one issue labelled feedback", async () => {
    assert.deepStrictEqual(await note({ kind: "idea", text: "Sort by aisle\nand by price", name: "Amina" }), [200, { ok: true }]);
    assert.deepStrictEqual(filed, [{ url: "https://api.github.com/repos/o/r/issues", title: "Idea: Sort by aisle and by price", labels: ["feedback"],
      body: "Sent from the feedback form in the Grocial app.\n\n- Type: Idea\n- From: Amina\n\n> `Sort by aisle`\n>\n> `and by price`\n" }]);
  });
  await t("emails and phone numbers are taken out; prices, dates and sizes stay", async () => {
    await note({ kind: "comment", text: "Mail a.b@mail.com or call (716) 555-0123, +1 716-555-0123, 7165550123", name: "x@y.org" });
    assert.ok(!/mail\.com|555|y\.org/.test(JSON.stringify(filed)), JSON.stringify(filed));
    await note({ kind: "problem", text: "On 2026-12-21 milk was $3.48, $2.97 or 4.99 for 128 oz in 14226" });
    assert.match(filed[1].body, /On 2026-12-21 milk was \$3\.48, \$2\.97 or 4\.99 for 128 oz in 14226/);
  });
  await t("mentions and Markdown can't act in the issue", async () => {
    await note({ kind: "idea", text: "hey @someone `x` ![i](http://e.example/i.png)", name: "@bob" });
    assert.ok(!/[@`]/.test(filed[0].title));
    assert.match(filed[0].body, /- From: bob\n\n> `hey @someone 'x' !\[i\]\(http:\/\/e\.example\/i\.png\)`\n$/);
  });
  await t("empty notes, unknown types and other sites are refused; long notes are cut", async () => {
    for (const f of [{ kind: "idea", text: " " }, { kind: "idea" }, { kind: "toString", text: "hello there" }, "hello there"]) assert.strictEqual((await note(f))[0], 400);
    assert.strictEqual((await send({ grocial: 1, feedback: { kind: "idea", text: "hello there" } }, "https://evil.example"))[0], 403);
    assert.strictEqual(filed.length, 0);
    await note({ kind: "idea", text: "word ".repeat(2000) });
    assert.ok(filed[0].body.length < 1700 && filed[0].title.length < 80);
  });
  await t("a GitHub failure is reported", async () => {
    ghStatus = 500;
    assert.strictEqual((await note({ kind: "idea", text: "hello there" }))[0], 502);
  });
  await t("price shares still work", async () => {
    const pack = { grocial: 1, by: "Ali", area: "14221", items: [{ n: "Milk", p: { w: [{ price: 3 }] } }] };
    assert.deepStrictEqual(await send(pack), [200, { ok: true, products: 1 }]);
    assert.deepStrictEqual([filed[0].title, filed[0].labels], ["Prices from Ali (14221): 1 products", ["price-submission"]]);
  });
  console.log("\n" + n + " passed, 0 failed");
})().catch((e) => (console.error(e), process.exit(1)));
