// Grocial price merger: turns "Send my prices" submissions (GitHub issues labelled price-submission, filed by
// tools/price-inbox) into data/community-prices.json, with no one in the loop. Run by
// .github/workflows/merge-prices.yml every 3 hours and whenever a submission arrives. Node 18+, no dependencies.
//
// For each open submission, oldest first:
//   - junk is dropped: unreadable JSON, prices not above $0 or over $10,000, sizes or units the app can't read,
//     names without letters
//   - outliers are dropped: a price per lb / gallon / piece more than 40% away from what other people report for
//     the same product at the same store (median)
//   - a price nobody else reports yet is checked against data/price-guide.json (normal ranges for about 100
//     groceries) and left out when it falls outside its range; products not in the guide are kept
//   - a submission where most prices are outliers (4 or more prices, over half dropped) is held: it stays open
//     with the label price-held for a person to look at, and nothing from it is used
//   - several sends from the same person in one run: only the newest counts, the others are closed as replaced
// Accepted prices replace that person's earlier pack (one pack per name, or per random id for sends without a name), the file is committed to main, and the
// issue is closed with a short report of what was kept and dropped.
//
// Env: GITHUB_TOKEN, GITHUB_REPOSITORY (owner/name). DRY_RUN=1 prints the result without writing anything.

const API = "https://api.github.com/repos/" + process.env.GITHUB_REPOSITORY;
const FILE = "data/community-prices.json";
const BRANCH = process.env.BRANCH || "main";
const DRY = process.env.DRY_RUN === "1";
const FAR = 0.4;

const SIZE = {
  lb: { lb: 1, oz: 1 / 16, kg: 2.20462, g: 0.00220462 },
  each: { each: 1, piece: 1, dozen: 12, "box of 14": 14, "box of 18": 18, "box of 30": 30, "pack of 6": 6, bunch: 1, head: 1 },
  gal: { gal: 1, "half gal": 0.5, qt: 0.25, "fl oz": 1 / 128, L: 0.264172, ml: 0.000264172 },
};
const CMP = { lb: ["lb", 1], each: ["each", 1], box12: ["each", 12], box18: ["each", 18], gal: ["gal", 1] };
const CATS = ["Dairy", "Vegetables", "Fruits", "Cereals", "Meats", "Spices", "Condiments", "Snacks", "Miscellaneous"];

const key = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w)).join(" ");
const day = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(x || "") ? x : "");
const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};
const rate = (u, e) => {
  const f = SIZE[CMP[u][0]][e.unit];
  return f ? (e.price / (e.size * f)) * CMP[u][1] : null;
};
const per = (u) => (u === "box12" ? "box of 12" : u === "box18" ? "box of 18" : u === "each" ? "piece" : CMP[u][0]);

// data/price-guide.json: [{ n: [names], u, lo, hi }]. An exact name uses its range; a longer name that contains a
// guide name ("boneless chicken breast fillet") gets twice the room, since it may be a different product.
let GUIDE = [];
try {
  GUIDE = require("../data/price-guide.json").items.flatMap((g) => g.n.map((n) => ({ k: key(n), u: g.u, lo: g.lo, hi: g.hi })));
} catch (e) {}
function guideRange(name, u) {
  const k = key(name);
  let best = null;
  for (const g of GUIDE) {
    if (g.u !== u) continue;
    if (g.k === k) return { lo: g.lo, hi: g.hi };
    if ((" " + k + " ").includes(" " + g.k + " ") && (!best || g.k.length > best.k.length)) best = g;
  }
  return best && { lo: best.lo / 2, hi: best.hi * 2 };
}
const text = (s, n) => String(s || "").replace(/[\u0000-\u001f\u007f@`]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

// the same checks the app makes on a share, so nothing it would refuse gets in
function cleanPack(d, sentAt) {
  if (!d || d.grocial !== 1 || !Array.isArray(d.items)) return null;
  const by = text(d.by, 30);
  if (!/\p{L}/u.test(by)) return null;
  // sent without a name: the app's random id tells one Anonymous from another
  const id = by === "Anonymous" && /^[0-9a-f]{16}$/.test(d.id || "") ? d.id : "";
  const stores = {};
  for (const x of Array.isArray(d.stores) ? d.stores : []) if (x && typeof x.id === "string" && /\p{L}/u.test(x.n || "")) stores[text(x.id, 40)] = text(x.n, 40);
  const items = [];
  for (const it of d.items.slice(0, 3000)) {
    const n = text(it?.n, 80);
    if (!/\p{L}/u.test(n) || !CMP[it?.u]) continue;
    const p = {};
    for (const [sid, es] of Object.entries(it.p && typeof it.p === "object" ? it.p : {})) {
      if (!stores[sid] || !Array.isArray(es)) continue;
      const ok = es
        .filter((e) => e && +e.price > 0 && +e.price < 1e4 && +e.size > 0 && +e.size < 1e4 && SIZE[CMP[it.u][0]][e.unit])
        .slice(0, 10)
        .map((e) => ({ price: Math.round(+e.price * 100) / 100, size: +e.size, unit: e.unit, ...(text(e.label, 40) ? { label: text(e.label, 40) } : {}), at: (day(e.at) && day(e.at) <= sentAt ? day(e.at) : sentAt) }));
      if (ok.length) p[sid] = ok;
    }
    if (Object.keys(p).length)
      items.push({ n, ...(Array.isArray(it.aka) && it.aka.length ? { aka: it.aka.map((x) => text(x, 80)).filter((x) => /\p{L}/u.test(x)).slice(0, 10) } : {}), ...(CATS.includes(it.c) ? { c: it.c } : {}), u: it.u, p });
  }
  return items.length ? { grocial: 1, by, ...(id ? { id } : {}), ...(text(d.area, 40) ? { area: text(d.area, 40) } : {}), at: sentAt, stores, items } : null;
}

// who a pack is from: its name, or the random id of someone who left the name empty
const who = (pk) => (pk.id ? "#" + pk.id : key(pk.by));

// rates other people report: "product|store" -> [rate]
function reference(packs, from) {
  const m = new Map();
  for (const pk of packs) {
    if (who(pk) === who(from)) continue;
    for (const it of pk.items)
      for (const [sid, es] of Object.entries(it.p))
        for (const e of es) {
          const r = rate(it.u, e);
          if (r == null) continue;
          const k = key(it.n) + "|" + CMP[it.u][0] + "|" + key(pk.stores[sid]);
          m.set(k, [...(m.get(k) || []), r]);
        }
  }
  return m;
}
function checkPack(pack, packs) {
  const ref = reference(packs, pack);
  const dropped = [];
  let total = 0, single = 0;
  for (const it of pack.items)
    for (const [sid, es] of Object.entries(it.p)) {
      it.p[sid] = es.filter((e) => {
        total++;
        const r = rate(it.u, e),
          others = ref.get(key(it.n) + "|" + CMP[it.u][0] + "|" + key(pack.stores[sid]));
        if (!others) {
          const g = guideRange(it.n, it.u);
          if (!g || (r >= g.lo && r <= g.hi)) return single++, true;
          dropped.push(it.n + " at " + pack.stores[sid] + ": $" + r.toFixed(2) + " vs usual $" + g.lo.toFixed(2) + " to $" + g.hi.toFixed(2) + " per " + per(it.u));
          return false;
        }
        const md = median(others);
        if (Math.abs(r - md) / md <= FAR) return true;
        dropped.push(it.n + " at " + pack.stores[sid] + ": $" + r.toFixed(2) + " vs usual $" + md.toFixed(2) + " per " + per(it.u));
        return false;
      });
      if (!it.p[sid].length) delete it.p[sid];
    }
  pack.items = pack.items.filter((it) => Object.keys(it.p).length);
  return { total, kept: total - dropped.length, dropped, single, held: total >= 4 && dropped.length > total / 2 };
}

async function gh(path, opts = {}) {
  const r = await fetch(path.startsWith("http") ? path : API + path, {
    ...opts,
    headers: { Authorization: "Bearer " + process.env.GITHUB_TOKEN, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json", ...(opts.headers || {}) },
  });
  if (!r.ok) throw new Error((opts.method || "GET") + " " + path + ": " + r.status + " " + (await r.text()).slice(0, 300));
  return r.status === 204 ? null : r.json();
}
const say = (n, body) => (DRY ? console.log("#" + n + ": " + body) : gh("/issues/" + n + "/comments", { method: "POST", body: JSON.stringify({ body }) }));
const close = (n, reason = "completed") => (DRY ? null : gh("/issues/" + n, { method: "PATCH", body: JSON.stringify({ state: "closed", state_reason: reason }) }));

async function main() {
  const issues = (await gh("/issues?labels=price-submission&state=open&sort=created&direction=asc&per_page=100")).filter((i) => !i.pull_request && !i.labels.some((l) => l.name === "price-held"));
  if (!issues.length) return console.log("No new submissions.");
  const cur = await gh("/contents/" + FILE + "?ref=" + BRANCH).catch(() => null);
  const doc = cur ? JSON.parse(Buffer.from(cur.content, "base64").toString("utf8")) : { grocial: 1, packs: [] };
  // stores are { id: name } while checking, [{ id, n }] in the file (the app's share format)
  const toMap = (st) => (Array.isArray(st) ? Object.fromEntries(st.filter((x) => x && x.id).map((x) => [x.id, x.n])) : st || {});
  let packs = (Array.isArray(doc.packs) ? doc.packs : []).filter((p) => p && p.grocial === 1 && Array.isArray(p.items)).map((p) => ({ ...p, stores: toMap(p.stores) }));

  // newest send per person wins
  const parsed = issues.map((i) => {
    const m = String(i.body || "").match(/```json\s*([\s\S]*?)```/);
    let pack = null;
    try {
      pack = m && cleanPack(JSON.parse(m[1]), i.created_at.slice(0, 10));
    } catch (e) {}
    return { i, pack };
  });
  const newest = new Map();
  for (const x of parsed) if (x.pack) newest.set(who(x.pack), x);

  const done = [];
  for (const x of parsed) {
    const n = x.i.number;
    if (!x.pack) {
      done.push(() => say(n, "Nothing usable in this send (no prices the app can read). Closed without changes.").then(() => close(n, "not_planned")));
      continue;
    }
    if (newest.get(who(x.pack)) !== x) {
      done.push(() => say(n, "A newer send from " + x.pack.by + " replaced this one.").then(() => close(n, "not_planned")));
      continue;
    }
    const c = checkPack(x.pack, packs);
    if (c.held) {
      done.push(async () => {
        await say(n, "Held for a person to check: " + c.dropped.length + " of " + c.total + " prices are far from what others report.\n\n- " + c.dropped.slice(0, 20).join("\n- ") + "\n\nRemove the `price-held` label to try again, or close this issue to discard it.");
        if (!DRY) await gh("/issues/" + n + "/labels", { method: "POST", body: JSON.stringify({ labels: ["price-held"] }) });
      });
      continue;
    }
    // nothing left after the checks: keep the person's earlier prices
    if (x.pack.items.length) packs = [...packs.filter((p) => who(p) !== who(x.pack)), x.pack];
    done.push(() =>
      say(
        n,
        "Added to the shared price list: " + c.kept + " of " + c.total + " prices" + (c.single ? " (" + c.single + " not reported by anyone else yet)" : "") + "." +
          (c.dropped.length ? "\n\nLeft out as outliers (far from what others report or from the usual price; often a wrong size or unit):\n- " + c.dropped.slice(0, 20).join("\n- ") : ""),
      ).then(() => close(n)),
    );
  }

  packs.sort((a, b) => a.by.localeCompare(b.by) || String(a.id || "").localeCompare(String(b.id || "")));
  const file = packs.map((p) => ({ ...p, stores: Object.entries(p.stores).map(([id, n]) => ({ id, n })) }));
  const out = JSON.stringify({ grocial: 1, note: doc.note || "Shared prices, merged by tools/merge-prices.js. One pack per person.", updated: new Date().toISOString().slice(0, 10), packs: file }, null, 1) + "\n";
  if (DRY) console.log(out.slice(0, 2000));
  else if (!cur || Buffer.from(cur.content, "base64").toString("utf8") !== out)
    await gh("/contents/" + FILE, {
      method: "PUT",
      body: JSON.stringify({ message: "Update shared prices from " + issues.length + " submission" + (issues.length === 1 ? "" : "s"), content: Buffer.from(out).toString("base64"), branch: BRANCH, ...(cur ? { sha: cur.sha } : {}) }),
    });
  // report on each issue only after the file is saved
  for (const f of done) await f();
}

if (require.main === module) main().catch((e) => ((process.exitCode = 1), console.error(e)));
module.exports = { cleanPack, checkPack, guideRange, who };
