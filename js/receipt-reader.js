// Grocial receipt reader: turns a photo of a receipt into lines of text, on this device.
// The photo is never uploaded, saved or logged. The reading is done by Tesseract (vendor/tesseract), which is about
// 7 MB, so nothing here is loaded until the first scan; after that it is kept on the device and also works offline.
//
//   const { readings } = await GrocialReader.read(file, (done) => ..., enough);   // done: 0 to 1
//     readings: up to three, each [{ text, conf, y, h }] top to bottom; conf 0-100, y and h shares of the height.
//       js/receipt.js makes items and prices out of them (bestOf).
//     enough(readings): true when they will do. A clear receipt is read once; a creased or faded one again, larger
//       and with other contrast, since each way loses different lines.
//     A photo that can't be opened or read throws; the app then offers typing it in.
//   GrocialReader.stop();   // ends a reading in progress, which then throws an error with name "AbortError"
(function (root) {
  const DIR = new URL("vendor/tesseract/", document.baseURI).href;
  // a new name drops the old files: change it when vendor/tesseract changes
  const CACHE = "grocial-reader-1";
  const LONG = 3600, // longest side of the picture that is read; bigger is slower, not better
    // the ways to read, in this order. wide: narrower pictures are enlarged to this; squares: how many across the
    // picture the paper's brightness is measured in; dark, light: what turns black and white (shares of the paper's
    // brightness); mode: 4 = a column of lines of different sizes, 6 = one even block
    WAYS = [
      { wide: 1400, squares: 44, dark: 0.35, light: 0.8, mode: "4" },
      { wide: 2300, squares: 41, dark: 0.2, light: 0.9, mode: "4" },
      { wide: 2800, squares: 50, dark: 0.45, light: 0.75, mode: "6" },
    ],
    TABLE = 0.4, // darker than this share of the paper's brightness: not the receipt
    LIMIT = 90000; // give up after this many milliseconds

  // a file of the reader as a blob: address, from the copy kept on this device when there is one
  const urls = {};
  function local(name) {
    return (urls[name] ||= (async () => {
      const url = DIR + name;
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
      // "#.js": Tesseract only takes a core address that ends in js
      return URL.createObjectURL(new Blob([await res.arrayBuffer()], { type: "text/javascript" })) + "#.js";
    })().catch((e) => {
      delete urls[name]; // try again on the next scan
      throw e;
    }));
  }
  function script(src) {
    return new Promise((ok, no) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = ok;
      s.onerror = () => no(new Error("The reader couldn't start."));
      document.head.append(s);
    });
  }

  // The photo made easy to read: grey, the light evened out (shadows and creases fade), the table around the receipt
  // painted white, and turned so the lines of print are level. A tilt of 2 degrees is enough to lose prices.
  async function prepare(file, way) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const w = img.naturalWidth,
        h = img.naturalHeight,
        k = Math.min(Math.max(1, way.wide / w), LONG / Math.max(w, h), 4);
      const c = canvas(w * k, h * k),
        g = c.getContext("2d", { willReadFrequently: true });
      g.imageSmoothingQuality = "high";
      g.drawImage(img, 0, 0, c.width, c.height);
      flatten(g, c.width, c.height, way);
      const a = tilt(c);
      if (Math.abs(a) < 0.1) return c;
      const out = canvas(c.width, c.height),
        o = out.getContext("2d");
      o.imageSmoothingQuality = "high";
      o.translate(c.width / 2, c.height / 2);
      o.rotate((-a * Math.PI) / 180);
      o.drawImage(c, -c.width / 2, -c.height / 2);
      return out;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  function canvas(w, h) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    const g = c.getContext("2d", { willReadFrequently: true });
    g.fillStyle = "#fff"; // a transparent picture would turn black
    g.fillRect(0, 0, c.width, c.height);
    return c;
  }
  function flatten(g, w, h, way) {
    const im = g.getImageData(0, 0, w, h),
      d = im.data,
      B = Math.max(16, Math.round(w / way.squares)),
      bw = Math.ceil(w / B),
      bh = Math.ceil(h / B),
      paper = new Float32Array(bw * bh),
      grey = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < grey.length; i++, p += 4) grey[i] = (d[p] * 77 + d[p + 1] * 150 + d[p + 2] * 29) >> 8;
    // paper: the brightness only a fifth of the square goes above, so print doesn't darken it
    for (let by = 0; by < bh; by++)
      for (let bx = 0; bx < bw; bx++) {
        const hist = new Uint16Array(256);
        let n = 0;
        for (let y = by * B; y < Math.min(h, (by + 1) * B); y += 2) for (let x = bx * B; x < Math.min(w, (bx + 1) * B); x += 2) (hist[grey[y * w + x]]++, n++);
        let v = 255;
        for (let left = n / 5; v > 0 && (left -= hist[v]) > 0; ) v--;
        paper[by * bw + bx] = Math.max(1, v);
      }
    // the receipt is the bright part; squares much darker than it, and than the ones around them, are the table
    const bright = [...paper].sort((a, b) => a - b)[Math.floor(paper.length * 0.75)];
    const at = (x, y) => paper[Math.min(bh - 1, Math.max(0, y)) * bw + Math.min(bw - 1, Math.max(0, x))];
    for (let y = 0, p = 0; y < h; y++) {
      const fy = y / B - 0.5,
        y0 = Math.floor(fy),
        ty = fy - y0;
      for (let x = 0; x < w; x++, p += 4) {
        const fx = x / B - 0.5,
          x0 = Math.floor(fx),
          tx = fx - x0;
        const bg = (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
        const v = bg < bright * TABLE ? 1 : grey[y * w + x] / bg;
        d[p] = d[p + 1] = d[p + 2] = Math.max(0, Math.min(1, (v - way.dark) / (way.light - way.dark))) * 255;
        d[p + 3] = 255;
      }
    }
    g.putImageData(im, 0, 0);
  }
  // how many degrees the print is turned, -10 to 10: at the right angle the rows of a small copy are either full of
  // print or empty, so their ink varies the most from one to the next
  function tilt(c) {
    const k = Math.min(1, 700 / c.width),
      s = canvas(c.width * k, c.height * k),
      g = s.getContext("2d", { willReadFrequently: true });
    g.drawImage(c, 0, 0, s.width, s.height);
    const d = g.getImageData(0, 0, s.width, s.height).data,
      ink = [];
    for (let y = 0; y < s.height; y++) for (let x = 0; x < s.width; x++) if (d[(y * s.width + x) * 4] < 150) ink.push(x, y);
    const step = Math.max(2, 2 * Math.ceil(ink.length / 120000)); // enough dots to tell
    const score = (deg) => {
      const t = Math.tan((deg * Math.PI) / 180),
        rows = new Uint32Array(s.height * 2 + s.width);
      for (let i = 0; i < ink.length; i += step) rows[Math.round(ink[i + 1] - ink[i] * t + s.width / 2)]++;
      let v = 0;
      for (let i = 1; i < rows.length; i++) v += (rows[i] - rows[i - 1]) ** 2;
      return v;
    };
    const best = (from, to, by) => {
      let b = 0,
        bs = -1;
      for (let a = from; a <= to + 1e-9; a += by) {
        const v = score(a);
        if (v > bs) (bs = v), (b = a);
      }
      return b;
    };
    const rough = best(-10, 10, 0.5);
    return best(rough - 0.5, rough + 0.5, 0.1);
  }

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
      const [main, workerPath, corePath] = await Promise.all(["tesseract.min.js", "worker.min.js", "tesseract-core-simd-lstm.wasm.js"].map(local));
      if (!root.Tesseract) await script(main);
      let at = 0.2; // how far along: each way takes half of what is left, so the bar never goes back
      onProgress(at);
      if (run !== me) return;
      const w = await root.Tesseract.createWorker("eng", 1, {
        workerPath,
        corePath,
        langPath: DIR.replace(/\/$/, ""), // the reader keeps its own copy of this one on the device
        workerBlobURL: false,
        logger: (m) => m.status === "recognizing text" && run === me && onProgress(at + ((1 - at) / 2) * m.progress),
        errorHandler: () => {}, // the promise rejects too
      });
      if (run !== me) return void w.terminate();
      worker = w;
      for (const way of WAYS) {
        const pic = await prepare(file, way);
        if (run !== me) return;
        await w.setParameters({ tessedit_pageseg_mode: way.mode, preserve_interword_spaces: "1", user_defined_dpi: "300" });
        const { data } = await w.recognize(pic, {}, { text: false, blocks: true });
        readings.push(
          (data.blocks || [])
            .flatMap((b) => b.paragraphs.flatMap((p) => p.lines))
            .map((l) => ({ text: l.text.replace(/\s+$/, ""), conf: Math.round(l.confidence), y: (l.bbox.y0 + l.bbox.y1) / 2 / pic.height, h: (l.bbox.y1 - l.bbox.y0) / pic.height }))
            .filter((l) => l.text.trim())
            .sort((a, b) => a.y - b.y),
        );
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
  function stop() {
    run?.stop?.();
    run = null;
  }

  root.GrocialReader = { read, stop };
})(window);
