// Grocial receipt reader: turns a photo of a receipt into lines of text, on this device.
// The photo is never uploaded, saved or logged. The reading is done by js/receipt-worker.js with vendor/ocr, which is
// about 13 MB, so nothing here is loaded until the first scan; after that it is kept on the device and also works offline.
//
//   const { readings } = await GrocialReader.read(file, (done) => ..., enough);   // done: 0 to 1
//     readings: one or two, each [{ text, conf, y, h }] top to bottom; conf 0-100, y and h shares of the height.
//       js/receipt.js makes items and prices out of them (bestOf).
//     enough(readings): true when they will do. A clear receipt is read once; a creased or faded one again, larger,
//       since each size loses different lines.
//     A photo that can't be opened or read throws; the app then offers typing it in.
//   const { boxes, prices, w, h } = await GrocialReader.readLabel(file, (done) => ...);   // one shelf label
//     where each piece of print is (js/receipt-worker.js says what is in them). js/label.js makes a product out of them
//   GrocialReader.stop();   // ends a reading in progress, which then throws an error with name "AbortError"
(function (root) {
  const DIR = new URL("vendor/ocr/", document.baseURI).href;
  // a new name drops the old files: change it when vendor/ocr changes
  const CACHE = "grocial-reader-3";
  const LOOK = 1100, // the longest side of the copy that is only looked at, to find the receipt in the photo
    SIZES = [30, 40], // how high its lines are made for reading, one after the other: each finds other lines
    MOST = 5e6, // dots in the picture that is read: more takes a phone too long
    LABEL = 1280, // the longest side of a shelf label's picture
    LIMIT = 90000; // give up after this many milliseconds

  // a file of the reader as a blob: address, from the copy kept on this device when there is one
  const urls = {};
  const ZIPPED = /(?:onnx|wasm)$/; // stored as .gz: half the download. (Every browser that can run the reader can unzip)
  async function unzip(res) {
    const data = await res.arrayBuffer(),
      [a, b] = new Uint8Array(data, 0, 2);
    if (a !== 0x1f || b !== 0x8b) return data; // the server or the browser already did
    return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  }
  function local(name) {
    return (urls[name] ||= (async () => {
      const url = DIR + name + (ZIPPED.test(name) ? ".gz" : "");
      let store = null,
        res = null;
      try {
        store = await caches.open(CACHE);
        for (const k of await caches.keys()) if (/^grocial-reader-/.test(k) && k !== CACHE) await caches.delete(k);
        res = await store.match(url);
      } catch (e) {} // no storage here (private window, plain http): download it each time
      if (!res) {
        res = await fetch(url);
        if (!res.ok) throw new Error("Reader file missing: " + name);
        await store?.put(url, res.clone()).catch(() => {});
      }
      return URL.createObjectURL(new Blob([await unzip(res)], { type: /wasm$/.test(name) ? "application/wasm" : "text/javascript" }));
    })().catch((e) => {
      delete urls[name]; // try again on the next scan
      throw e;
    }));
  }
  // Curled paper: a price sits one line too low for its name, and so do the next few. It shows as a price alone, lines
  // that look fine, then a name alone. Every price in between goes down to the next name
  function straighten(lines) {
    const PRICE = /^\W*-?\$?\d{1,3}[.,]\d\d-?\W*[A-Z]{0,2}\W*([A-Z]{1,2})?$/,
      top = (l) => mid(l.map((b) => b.y0)),
      kind = (l) => {
        const i = l.findIndex((b) => PRICE.test(b.text)),
          words = l.slice(0, i < 0 ? l.length : i).some((b) => /[A-Za-z]{3}/.test(b.text));
        return i < 0 ? (words && !l.some((b) => /\d[.,]\d\d/.test(b.text)) ? "name" : "") : words ? "both" : i === 0 ? "price" : "";
      };
    const rows = [...lines].sort((a, b) => top(a) - top(b));
    for (let i = 1; i < rows.length; i++) {
      if (kind(rows[i]) !== "price" || kind(rows[i - 1]) !== "both") continue;
      let j = i + 1;
      while (j < rows.length && kind(rows[j]) === "both") j++;
      if (j === i + 1 || j - i > 8 || j >= rows.length || kind(rows[j]) !== "name" || /^\W*(SUB|TOTAL|TAX|YOU|SC\b)/i.test(rows[j][0].text)) continue;
      const at = (l) => l.findIndex((b) => PRICE.test(b.text));
      let carry = rows[i].splice(0);
      for (let k = i + 1; k <= j; k++) {
        const own = at(rows[k]) < 0 ? [] : rows[k].splice(at(rows[k]));
        rows[k].push(...carry);
        carry = own;
      }
      lines.splice(lines.indexOf(rows[i]), 1);
    }
  }
  // pieces of print to lines, top to bottom: the name on the left and the price on the right are two pieces. Each line is
  // followed across the paper at its own slant, since paper is held crooked and curls
  const mid = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
  function linesOf(boxes, height) {
    const slant = (b) => (b.y1 - b.y0) / Math.max(1, b.x1 - b.x0),
      long = boxes.filter((b) => b.x1 - b.x0 > 4 * b.h).map(slant).sort((a, b) => a - b),
      usual = long[long.length >> 1] || 0,
      of = (b) => (b.x1 - b.x0 > 6 * b.h ? slant(b) : usual),
      lines = [];
    for (const b of [...boxes].sort((p, q) => p.x0 - q.x0)) {
      let best = null,
        off = 0.55;
      for (const l of lines) {
        const e = l.at(-1),
          dx = b.x0 - e.x1;
        if (dx < -0.8 * e.h) continue;
        const d = Math.abs(b.y0 - e.y1 - (dx * (of(e) + of(b) + 2 * usual)) / 4) / Math.min(b.h, e.h);
        if (d < off) (off = d), (best = l);
      }
      if (best) best.push(b);
      else lines.push([b]);
    }
    // print on something behind the receipt, left of it: "BUFFALO" on a bottle next to "TACO SHELLS  5.79"
    const from = lines.filter((l) => l.length > 1 && /\d[.,]\d\d/.test(l.at(-1).text)).map((l) => l[0].x0).sort((a, b) => a - b),
      edge = from[Math.floor(from.length / 4)];
    if (from.length > 3) for (const l of lines) while (l.length > 1 && l[1].x0 - l[0].x1 > l[0].h && l[0].x1 < edge && !/\d/.test(l[0].text)) l.shift();
    // and right of it: anything in words after the price
    for (const l of lines) {
      const at = l.findIndex((b, i) => i && /\d[.,]\d\d\W*[A-Z]{0,2}\W*$/.test(b.text));
      if (at > 0) while (l.length > at + 1 && /[A-Za-z]{3}/.test(l.at(-1).text)) l.pop();
    }
    straighten(lines);
    return lines
      .map((l) => {
        const n = l.reduce((a, b) => a + b.text.length, 0);
        return { text: l.map((b) => b.text.trim()).join("  "), conf: Math.round(l.reduce((a, b) => a + b.conf * b.text.length, 0) / n), y: mid(l.map((b) => b.y0 - usual * b.x0)) / height, h: mid(l.map((b) => b.h)) / height };
      })
      .sort((a, b) => a.y - b.y);
  }

  async function open(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  // a part of the photo ({ x, y, w, h } in its own dots) as plain dots, k times its size, turned by `turn` around its middle
  function dots(img, part, k, turn = 0) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(part.w * k));
    c.height = Math.max(1, Math.round(part.h * k));
    const g = c.getContext("2d", { willReadFrequently: true });
    g.fillStyle = "#fff"; // a transparent picture would turn black
    g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingQuality = "high";
    if (turn) (g.translate(c.width / 2, c.height / 2), g.rotate(turn), g.translate(-c.width / 2, -c.height / 2));
    g.drawImage(img, part.x, part.y, part.w, part.h, 0, 0, c.width, c.height);
    const { data } = g.getImageData(0, 0, c.width, c.height),
      { width: w, height: h } = c;
    c.width = c.height = 0; // phones run out of memory for these
    return { data, w, h };
  }
  // The receipt in the photo: the largest group of print of about one size. Print on the things around it (cans, a
  // table cloth, another paper) is somewhere else or bigger. Returns { part, high }: where, and how high its lines are
  function receiptIn(found, w, h) {
    const all = { part: { x: 0, y: 0, w, h }, high: 0 };
    if (found.length < 5) return all;
    const high = found.map((b) => b.h).sort((a, b) => a - b)[found.length >> 1],
      left = new Set(found.filter((b) => b.h > 0.5 * high && b.h < 2.2 * high)),
      box = (b) => {
        const c = Math.abs(Math.cos(b.a)),
          s = Math.abs(Math.sin(b.a)),
          x = (b.w * c + b.h * s) / 2,
          y = (b.w * s + b.h * c) / 2;
        return [b.cx - x, b.cy - y, b.cx + x, b.cy + y];
      };
    let best = [];
    while (left.size) {
      const group = [left.values().next().value];
      left.delete(group[0]);
      for (const a of group) {
        const p = box(a);
        for (const b of left) {
          const q = box(b),
            dx = Math.max(p[0] - q[2], q[0] - p[2], 0),
            dy = Math.max(p[1] - q[3], q[1] - p[3], 0);
          if ((dx < 14 * high && dy < high) || (dx < high && dy < 5 * high)) group.push(b), left.delete(b);
        }
      }
      if (group.length > best.length) best = group;
    }
    if (best.length < 5) return all;
    const e = best.map(box),
      m = 4 * high,
      x0 = Math.max(0, Math.min(...e.map((b) => b[0])) - m),
      y0 = Math.max(0, Math.min(...e.map((b) => b[1])) - 2 * m), // the store's logo is above
      x1 = Math.min(w, Math.max(...e.map((b) => b[2])) + m),
      y1 = Math.min(h, Math.max(...e.map((b) => b[3])) + m);
    return { part: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, high: best.map((b) => b.h).sort((a, b) => a - b)[best.length >> 1] };
  }

  // the files of the reader. The worker is small and changes more often, so it has a version of its own: a new one
  // doesn't download the rest again
  const WORKER = "../../js/receipt-worker.js?v=2",
    files = () => Promise.all([WORKER, "ort.wasm.min.js", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm", "det.onnx", "rec.onnx"].map(local));
  let run = null; // the reading in progress: { stop }
  async function read(file, onProgress = () => {}, enough = () => true) {
    stop();
    let worker = null,
      timer;
    const me = {},
      readings = [];
    run = me;
    const ended = new Promise((_, no) => {
      me.stop = () => no(Object.assign(new Error("Stopped"), { name: "AbortError" }));
      timer = setTimeout(() => no(new Error("Reading took too long.")), LIMIT);
    });
    const work = (async () => {
      onProgress(0.02);
      const [code, ort, mjs, wasm, det, rec] = await files();
      if (run !== me) return;
      let at = 0.15; // how far along: each way takes half of what is left, so the bar never goes back
      onProgress(at);
      worker = new Worker(code);
      const ask = (m, move = []) =>
        new Promise((ok, no) => {
          worker.onerror = (e) => no(new Error(e.message || "The reader couldn't start."));
          worker.onmessage = ({ data: d }) => {
            if (d.error) no(new Error(d.error));
            else if (d.boxes || d.found) ok(d);
            else if (run === me) onProgress(at + ((1 - at) / 2) * d.at);
          };
          worker.postMessage(m, move);
        });
      worker.postMessage({ files: { ort, mjs, wasm, det, rec } });
      const img = await open(file),
        W = img.naturalWidth,
        H = img.naturalHeight,
        small = Math.min(1, LOOK / Math.max(W, H)),
        look = dots(img, { x: 0, y: 0, w: W, h: H }, small);
      const { found } = await ask({ look }, [look.data.buffer]);
      const { part, high } = receiptIn(found.map((b) => ({ a: b.a, cx: b.cx / small, cy: b.cy / small, w: b.w / small, h: b.h / small })), W, H);
      for (const size of SIZES) {
        if (run !== me) return;
        const k = Math.min(high ? size / high : 1, Math.sqrt(MOST / (part.w * part.h)), 3),
          pic = dots(img, part, k);
        const { boxes, h } = await ask({ pic }, [pic.data.buffer]);
        readings.push(linesOf(boxes, h));
        if (enough(readings)) break;
        at += (1 - at) / 2;
      }
      onProgress(1);
    })();
    try {
      await Promise.race([work, ended]);
      return { readings };
    } catch (e) {
      // out of time, or out of memory on a big copy: what was read before that still counts
      if (e?.name === "AbortError" || !readings.some((r) => r.length)) throw e;
      return { readings };
    } finally {
      clearTimeout(timer);
      work.catch(() => {});
      ended.catch(() => {});
      if (run === me) run = null;
      worker?.terminate();
    }
  }
  // one shelf label: a smaller picture than a receipt, read once. Turned upright first when it was held crooked
  async function readLabel(file, onProgress = () => {}) {
    stop();
    let worker = null,
      timer;
    const me = {};
    run = me;
    const ended = new Promise((_, no) => {
      me.stop = () => no(Object.assign(new Error("Stopped"), { name: "AbortError" }));
      timer = setTimeout(() => no(new Error("Reading took too long.")), LIMIT);
    });
    const work = (async () => {
      onProgress(0.05);
      const [code, ort, mjs, wasm, det, rec] = await files();
      if (run !== me) return;
      worker = new Worker(code);
      const ask = (m, move) =>
        new Promise((ok, no) => {
          worker.onerror = (e) => no(new Error(e.message || "The reader couldn't start."));
          worker.onmessage = ({ data: d }) => {
            if (d.error) no(new Error(d.error));
            else if (d.boxes || d.found) ok(d);
            else if (run === me) onProgress(0.3 + 0.6 * d.at);
          };
          worker.postMessage(m, move);
        });
      worker.postMessage({ files: { ort, mjs, wasm, det, rec } });
      const img = await open(file),
        W = img.naturalWidth,
        H = img.naturalHeight,
        all = { x: 0, y: 0, w: W, h: H },
        look = dots(img, all, Math.min(1, 640 / Math.max(W, H)));
      const { found } = await ask({ look }, [look.data.buffer]);
      const tilts = found.filter((b) => b.w > 3 * b.h && Math.abs(b.a) < 0.6).map((b) => b.a).sort((a, b) => a - b),
        tilt = tilts[tilts.length >> 1] || 0,
        label = dots(img, all, Math.min(2, LABEL / Math.max(W, H)), Math.abs(tilt) > 0.02 ? -tilt : 0);
      const got = await ask({ label }, [label.data.buffer]);
      onProgress(1);
      return { boxes: got.boxes, prices: got.prices, w: got.w, h: got.h };
    })();
    try {
      return await Promise.race([work, ended]);
    } finally {
      clearTimeout(timer);
      work.catch(() => {});
      ended.catch(() => {});
      if (run === me) run = null;
      worker?.terminate();
    }
  }
  function stop() {
    run?.stop?.();
    run = null;
  }

  root.GrocialReader = { read, readLabel, stop, linesOf };
})(window);
