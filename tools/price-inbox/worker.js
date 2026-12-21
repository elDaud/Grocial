// Grocial price inbox: a Cloudflare Worker that receives "Send my prices" from the app and files each one as a
// GitHub issue (label: price-submission) on the Grocial repo. Notes from the app's feedback form come here too and
// become issues labelled feedback; anyone can read those, so emails and phone numbers are taken out first. The GitHub token lives here as a secret, never in
// the app. An agent (or you) reviews the issues and merges the prices into data/community-prices.json.
//
// Settings (Worker > Settings > Variables and Secrets):
//   GITHUB_TOKEN  secret: a fine-grained token for the Grocial repo only, with Issues: Read and write
//   REPO          text:   elDaud/Grocial
//   ORIGINS       text:   https://eldaud.github.io   (comma-separated sites allowed to send; add a test site if needed)

const MAX_BYTES = 200_000; // a share with ~1,500 products; bigger posts are refused
const MAX_BODY = 60_000; // GitHub's issue body limit is 65,536 characters

const FEEDBACK = { idea: "Idea", problem: "Problem", comment: "Comment" };
const MAX_NOTE = 1500;

// plain text only: no @mentions, no line breaks
const clean = (s, n) => String(s || "").replace(/[@\r\n`]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
// feedback issues are public: take out emails and phone numbers
const redact = (s) =>
  s
    .replace(/[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/gi, "[email removed]")
    .replace(/(?<![\d.])(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)/g, "[phone removed]");

// { title, body, labels } for a feedback note, or null when it isn't one
export function feedbackIssue(f) {
  const text = redact(typeof f?.text === "string" ? f.text.slice(0, MAX_NOTE).trim() : "");
  if (text.length < 5 || !Object.hasOwn(FEEDBACK, f.kind)) return null;
  const first = clean(text, 1000);
  const name = clean(redact(typeof f.name === "string" ? f.name : ""), 30);
  return {
    title: FEEDBACK[f.kind] + ": " + (first.length > 70 ? first.slice(0, 69).trim() + "…" : first),
    // each line is quoted as code, so links, images, @mentions and Markdown in a note stay plain text
    body:
      "Sent from the feedback form in the Grocial app.\n\n- Type: " + FEEDBACK[f.kind] + "\n- From: " + (name || "no name given") + "\n\n" +
      text.replace(/`/g, "'").split(/\r\n|\r|\n/).filter((l) => l.trim()).map((l) => "> `" + l.trim() + "`").join("\n>\n") + "\n",
    labels: ["feedback"],
  };
}

export default {
  async fetch(req, env) {
    const origins = String(env.ORIGINS || "https://eldaud.github.io").split(",").map((s) => s.trim().replace(/\/+$/, "").toLowerCase()).filter(Boolean);
    const origin = (req.headers.get("Origin") || "").toLowerCase();
    const cors = {
      "Access-Control-Allow-Origin": origins.includes(origin) ? origin : origins[0],
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    };
    const reply = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { ...cors, "Content-Type": "application/json" } });

    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (req.method !== "POST") return reply(405, { error: "Send a POST from the Grocial app." });
    if (!origins.includes(origin)) return reply(403, { error: "This site can't send prices here." });

    const raw = await req.text();
    if (raw.length > MAX_BYTES) return reply(413, { error: "Too many prices in one send." });
    let pack;
    try {
      pack = JSON.parse(raw);
    } catch {
      return reply(400, { error: "Not JSON." });
    }
    if (pack?.grocial === 1 && pack.feedback) {
      const issue = feedbackIssue(pack.feedback);
      if (!issue) return reply(400, { error: "Write a few words first." });
      return (await file(env, issue)) ? reply(200, { ok: true }) : reply(502, { error: "Couldn't send your note right now. Try again later." });
    }
    const items = Array.isArray(pack?.items) ? pack.items : null;
    if (pack?.grocial !== 1 || !items?.length) return reply(400, { error: "Not a Grocial price share." });

    const by = clean(pack.by, 30) || "A friend";
    const area = clean(pack.area, 40);
    const stores = new Set(items.flatMap((it) => Object.keys(it?.p || {})));
    const json = JSON.stringify(pack);
    const body =
      "Prices sent from the Grocial app.\n\n" +
      "- From: " + by + (area ? " (" + area + ")" : "") + "\n" +
      "- Products: " + items.length + "\n" +
      "- Stores: " + stores.size + "\n" +
      "- Sent: " + new Date().toISOString() + "\n\n" +
      "Review the matches before merging into `data/community-prices.json`.\n\n" +
      "```json\n" + json + "\n```\n";
    if (body.length > MAX_BODY) return reply(413, { error: "Too many prices in one send. Try fewer products." });

    const ok = await file(env, {
      title: "Prices from " + by + (area ? " (" + area + ")" : "") + ": " + items.length + " products",
      body,
      labels: ["price-submission"],
    });
    if (!ok) return reply(502, { error: "Couldn't file the prices right now. Try again later." });
    return reply(200, { ok: true, products: items.length });
  },
};

// opens a GitHub issue; true when it worked
async function file(env, issue) {
  const r = await fetch("https://api.github.com/repos/" + (env.REPO || "elDaud/Grocial") + "/issues", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + env.GITHUB_TOKEN,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "grocial-price-inbox",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(issue),
  });
  return r.ok;
}
