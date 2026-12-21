// node tests/feedback-script.test.js: tools/feedback/Code.gs with Google's services faked (no network)
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const code = fs.readFileSync(path.join(__dirname, "../tools/feedback/Code.gs"), "utf8");
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString("base64");

function google() {
  const props = {}, rows = [], files = [], made = [];
  const g = { rows, files, made, trashed: false, day: "2026-12-21", fail: false };
  const folder = (name) => (made.push(name), {
    getId: () => "id:" + name, isTrashed: () => g.trashed, createFolder: folder,
    createFile: (b) => (files.push(b), { getUrl: () => "https://drive/" + b.name }),
  });
  const shots = folder("Screenshots");
  made.length = 0;
  const sheet = { appendRow: (r) => { if (g.fail) throw new Error("no"); rows.push(r); }, setFrozenRows() {}, setColumnWidth() {} };
  const book = { getId: () => "book", getSheets: () => [sheet] };
  const ctx = {
    console: { error() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => (props[k] = v) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    Session: { getScriptTimeZone: () => "America/New_York" },
    Utilities: {
      formatDate: (d, z, f) => (f === "yyyy-MM-dd" ? g.day : g.day + " 10.00.00"),
      base64Decode: (s) => [...new Int8Array(Buffer.from(s, "base64"))],
      newBlob: (bytes, type, name) => ({ bytes, type, name }),
    },
    DriveApp: { createFolder: folder, getFolderById: () => shots, getFileById: () => ({ isTrashed: () => g.trashed, moveTo() {} }) },
    SpreadsheetApp: { create: (n) => (made.push("sheet " + n), book), openById: () => book },
    ContentService: { MimeType: { JSON: "json" }, createTextOutput: (t) => ({ setMimeType: () => JSON.parse(t) }) },
  };
  vm.runInNewContext(code, ctx);
  g.post = (d) => ctx.doPost({ postData: { contents: typeof d === "string" ? d : JSON.stringify(d) } });
  return g;
}
let n = 0;
const t = (name, f) => (f(google()), n++, console.log("  ✓ " + name));
const same = (a, b) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b));

t("the first note makes the folder and sheet; later notes reuse them", (g) => {
  same(g.post({ kind: "problem", text: " Total is wrong ", name: "Amina", images: [JPG, JPG] }), { ok: true });
  same(g.post({ kind: "idea", text: "Sort by aisle" }), { ok: true });
  same(g.made, ["Grocial feedback", "Screenshots", "sheet Grocial feedback"]);
  same(g.rows[0], ["When", "Type", "Message", "Name", "Screenshots", "Status"]);
  same(g.rows[1].slice(1), ["Problem", "Total is wrong", "Amina", "https://drive/2026-12-21 10.00.00 1.jpg\nhttps://drive/2026-12-21 10.00.00 2.jpg", "New"]);
  same(g.rows[2].slice(1), ["Idea", "Sort by aisle", "", "", "New"]);
  same(g.files.map((f) => f.type), ["image/jpeg", "image/jpeg"]);
});
t("they are made again if you put them in the bin", (g) => {
  g.post({ kind: "idea", text: "first note" });
  g.trashed = true;
  g.post({ kind: "idea", text: "second note" });
  assert.strictEqual(g.made.length, 6);
});
t("a message or name can't run as a spreadsheet formula", (g) => {
  g.post({ kind: "idea", text: '=IMPORTXML("http://x")', name: "+1" });
  same(g.rows[1].slice(2, 4), ["'=IMPORTXML(\"http://x\")", "'+1"]);
});
t("anything that isn't a note from the app is refused and saves nothing", (g) => {
  const ok = { kind: "idea", text: "hello there" };
  for (const bad of ["not json", "null", { ...ok, text: " a " }, { ...ok, kind: "toString" }, { ...ok, images: [JPG, JPG, JPG, JPG] },
    { ...ok, images: [Buffer.from("<svg/>").toString("base64")] }, { ...ok, images: ["A".repeat(2100000)] }, { ...ok, images: [5] }])
    same(g.post(bad), { ok: false, error: "bad-note" });
  same([g.rows.length, g.made.length], [0, 0]);
});
t("daily limits: 100 notes, 60 images, then open again the next day", (g) => {
  for (let i = 0; i < 20; i++) g.post({ kind: "idea", text: "with images", images: [JPG, JPG, JPG] });
  same(g.post({ kind: "idea", text: "one more image", images: [JPG] }), { ok: false, error: "full-today" });
  for (let i = 0; i < 80; i++) same(g.post({ kind: "idea", text: "just words" }), { ok: true });
  same(g.post({ kind: "idea", text: "just words" }), { ok: false, error: "full-today" });
  g.day = "2026-12-22";
  same(g.post({ kind: "idea", text: "just words" }), { ok: true });
});
t("long notes are cut; a Google error is reported", (g) => {
  g.post({ kind: "idea", text: "x".repeat(5000), name: "n".repeat(90) });
  same([g.rows[1][2].length, g.rows[1][3].length], [1500, 30]);
  g.fail = true;
  same(g.post({ kind: "idea", text: "hello there" }), { ok: false, error: "not-saved" });
});
console.log("\n" + n + " passed, 0 failed");
