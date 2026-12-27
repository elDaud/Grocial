// Grocial receipt reader, the part that reads: runs beside the page so the app never freezes. js/receipt-reader.js
// starts it and gives it the picture; nothing here can reach the network once its files are in.
//
//   in:  { files: { ort, mjs, wasm, det, rec } }   addresses (blob:) of the files in vendor/ocr
//        { pic: { data, w, h } }                   RGBA, the part of the photo to read
//        { look: { data, w, h } }                  a small copy, to see where the print is and how big
//   out: { found: [{ cx, cy, w, h, a }] }          for a look: the middle, size and angle of each piece of print
//        { at } 0 to 1, then { boxes: [{ x0, y0, x1, y1, h, text, conf }], w, h } or { error }
//          x0,y0 - x1,y1: the middle of the left and the right end of a piece of print; h: its height
//
// Two small networks (PP-OCRv6): one marks where there is print, the other reads each piece.
"use strict";
// what each output of the second network means; the first is "nothing". The Chinese ones are cut away (vendor/ocr/README.md)
const CHARS = "_!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz¢£©®°¼½¾€ ";
let det, rec;

self.onmessage = async ({ data: m }) => {
  try {
    if (m.files) await load(m.files);
    else if (m.look) self.postMessage(await ready.then(() => find(m.look)).then((b) => ({ found: b })));
    else self.postMessage(await readAll(m.pic));
  } catch (e) {
    self.postMessage({ error: String((e && e.message) || e) });
  }
};
let ready;
function load(f) {
  return (ready = (async () => {
    importScripts(f.ort);

    ort.env.wasm.wasmPaths = { mjs: f.mjs, wasm: f.wasm };
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
    ort.env.logLevel = "error";
    const get = async (u) => new Uint8Array(await (await fetch(u)).arrayBuffer());
    const how = { executionProviders: ["wasm"], graphOptimizationLevel: "all" };
    det = await ort.InferenceSession.create(await get(f.det), how);
    rec = await ort.InferenceSession.create(await get(f.rec), how);
  })());
}

async function readAll(pic) {
  await ready;
  let boxes = await find(pic);
  // most pieces taller than wide: the photo lies on its side. Which side shows when it's read
  const side = boxes.filter((b) => b.w >= b.h * 1.5 && Math.abs(Math.cos(b.a)) < 0.5).length;
  let turns = [pic];
  if (side > boxes.length / 2) turns = [turn(pic, 1), turn(pic, 3)];
  let best = null;
  for (const [i, p] of turns.entries()) {
    if (p !== pic) boxes = await find(p);
    const few = turns.length > 1 ? [...boxes].sort((a, b) => b.w - a.w).slice(0, 12) : [];
    let c = 0;
    for (const b of few) c += (await readOne(p, b)).conf;
    if (!best || c > best.c) best = { c, p, boxes };
  }
  const out = [];
  const todo = best.boxes;
  for (const [i, b] of todo.entries()) {
    const r = await readOne(best.p, b);
    if (r.text.trim() && r.conf >= 40) out.push({ ...ends(b), h: b.h, ...r });
    if (i % 4 === 0) self.postMessage({ at: 0.3 + (0.7 * i) / todo.length });
  }
  return { boxes: out, w: best.p.w, h: best.p.h };
}
function turn(p, quarters) {
  const w = p.h,
    h = p.w,
    s = new Uint32Array(p.data.buffer, p.data.byteOffset, p.w * p.h),
    d = new Uint32Array(w * h);
  for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) d[quarters === 1 ? x * w + (w - 1 - y) : (h - 1 - x) * w + y] = s[y * p.w + x];
  return { data: new Uint8ClampedArray(d.buffer), w, h };
}

// ---------- where there is print ----------
const MEAN = [0.485, 0.456, 0.406],
  STD = [0.229, 0.224, 0.225];
async function find(p) {
  const W = Math.max(32, Math.round(p.w / 32) * 32),
    H = Math.max(32, Math.round(p.h / 32) * 32),
    n = W * H,
    x = new Float32Array(3 * n);
  for (let v = 0, i = 0; v < H; v++) {
    const sy = Math.min(p.h - 1, ((v + 0.5) * p.h) / H - 0.5);
    for (let u = 0; u < W; u++, i++) {
      const sx = Math.min(p.w - 1, ((u + 0.5) * p.w) / W - 0.5);
      for (let c = 0; c < 3; c++) x[c * n + i] = (at(p, sx, sy, 2 - c) / 255 - MEAN[c]) / STD[c]; // blue first
    }
  }
  const t = new ort.Tensor("float32", x, [1, 3, H, W]);
  const r = await det.run({ [det.inputNames[0]]: t });
  const m = r[det.outputNames[0]].data;
  self.postMessage({ at: 0.3 });
  return pieces(m, W, H).map((b) => {
    const kx = p.w / W,
      ky = p.h / H; // nearly the same
    return { cx: b.cx * kx, cy: b.cy * ky, w: b.w * kx, h: b.h * ky, a: b.a };
  });
}
function at(p, x, y, c) {
  x = Math.max(0, x);
  y = Math.max(0, y);
  const x0 = x | 0,
    y0 = y | 0,
    x1 = Math.min(p.w - 1, x0 + 1),
    y1 = Math.min(p.h - 1, y0 + 1),
    fx = x - x0,
    fy = y - y0,
    d = p.data,
    a = y0 * p.w,
    b = y1 * p.w;
  return (d[(a + x0) * 4 + c] * (1 - fx) + d[(a + x1) * 4 + c] * fx) * (1 - fy) + (d[(b + x0) * 4 + c] * (1 - fx) + d[(b + x1) * 4 + c] * fx) * fy;
}
// the blobs in the map, each as a slanted rectangle, made a bit bigger since the network marks only the core of the print
function pieces(m, W, H) {
  const seen = new Uint8Array(W * H),
    stack = new Int32Array(W * H);
  // one blob of dots from `s`: its dots, or null when it's a speck
  const blob = (s) => {
    let n = 1,
      sum = 0;
    const dots = [];
    stack[0] = s;
    seen[s] = 1;
    while (n) {
      const i = stack[--n],
        x = i % W,
        y = (i / W) | 0;
      dots.push(i);
      sum += m[i];
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const u = x + dx,
            v = y + dy,
            j = v * W + u;
          if (u >= 0 && v >= 0 && u < W && v < H && !seen[j] && m[j] > 0.2) (seen[j] = 1), (stack[n++] = j);
        }
    }
    return dots.length < 12 || sum / dots.length < 0.4 ? null : dots;
  };
  const shape = (dots) => {
    const rows = new Map(); // the ends of every row are enough for the hull
    for (const i of dots) {
      const x = i % W,
        y = (i / W) | 0,
        r = rows.get(y);
      if (!r) rows.set(y, [x, x]);
      else if (x < r[0]) r[0] = x;
      else if (x > r[1]) r[1] = x;
    }
    const pts = [];
    for (const [y, [a, b]] of rows) pts.push([a, y], [b + 1, y], [a, y + 1], [b + 1, y + 1]);
    return smallest(hull(pts));
  };
  const blobs = [];
  for (let s = 0; s < m.length; s++) {
    if (seen[s] || m[s] <= 0.2) continue;
    const dots = blob(s);
    if (dots) blobs.push({ dots, r: shape(dots) });
  }
  const mid = (a) => a.sort((x, y) => x - y)[a.length >> 1] || 0,
    tall = mid(blobs.map((b) => Math.min(b.r.w, b.r.h))),
    flat = blobs.map((b) => b.r).filter((r) => r.w > 4 * r.h && Math.abs(Math.cos(r.a)) > 0.7),
    slope = mid(flat.map((r) => Math.tan(r.a))),
    out = [];
  // a column of prices printed close together comes out as one tall blob: it's cut where the lines next to it run
  for (const { dots, r } of blobs) {
    const xs = [W, 0, H, 0];
    for (const i of dots) {
      const x = i % W,
        y = (i / W) | 0;
      if (x < xs[0]) xs[0] = x;
      if (x > xs[1]) xs[1] = x;
      if (y < xs[2]) xs[2] = y;
      if (y > xs[3]) xs[3] = y;
    }
    const w = xs[1] - xs[0],
      high = xs[3] - xs[2] - Math.abs(slope) * w;
    if (high < 1.6 * tall || w > 7 * tall || flat.length < 5) {
      out.push(r);
      continue;
    }
    const cx = (xs[0] + xs[1]) / 2,
      rows = [];
    for (const f of flat) {
      if (Math.abs(f.cx - cx) < (f.w + w) / 2) continue; // above or below it, not next to it
      const cy = f.cy + (cx - f.cx) * ((slope + Math.tan(f.a)) / 2);
      if (cy > xs[2] + 0.2 * tall && cy < xs[3] - 0.2 * tall) rows.push(cy);
    }
    rows.sort((p, q) => p - q);
    const own = rows.filter((y, i) => !i || y - rows[i - 1] > 0.5 * tall);
    if (own.length < 2) {
      out.push(r);
      continue;
    }
    for (const cy of own) {
      let x0 = W,
        x1 = 0;
      for (const i of dots) {
        const x = i % W;
        if (Math.abs(((i / W) | 0) - cy) > tall / 2) continue;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
      }
      if (x1 > x0) out.push({ cx: (x0 + x1) / 2, cy, w: x1 - x0, h: tall, a: Math.atan(slope) });
    }
  }
  return out
    .filter((r) => Math.min(r.w, r.h) >= 3)
    .map((r) => {
      const grow = Math.min((r.w * r.h * 1.4) / (r.w + r.h), 1.6 * tall); // both sides together
      return { ...r, w: r.w + grow, h: r.h + grow };
    })
    .sort((a, b) => a.cy - b.cy);
}
function hull(p) {
  p.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (ps) => {
    const o = [];
    for (const q of ps) {
      while (o.length > 1 && (o.at(-1)[0] - o.at(-2)[0]) * (q[1] - o.at(-2)[1]) <= (o.at(-1)[1] - o.at(-2)[1]) * (q[0] - o.at(-2)[0])) o.pop();
      o.push(q);
    }
    o.pop();
    return o;
  };
  return [...half(p), ...half([...p].reverse())];
}
function smallest(h) {
  let best = null;
  for (let i = 0; i < h.length; i++) {
    const [ax, ay] = h[i],
      [bx, by] = h[(i + 1) % h.length],
      a = Math.atan2(by - ay, bx - ax),
      c = Math.cos(a),
      s = Math.sin(a);
    let u0 = Infinity,
      u1 = -Infinity,
      v0 = Infinity,
      v1 = -Infinity;
    for (const [x, y] of h) {
      const u = x * c + y * s,
        v = y * c - x * s;
      if (u < u0) u0 = u;
      if (u > u1) u1 = u;
      if (v < v0) v0 = v;
      if (v > v1) v1 = v;
    }
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area) best = { area, a, w: u1 - u0, h: v1 - v0, cx: ((u0 + u1) / 2) * c - ((v0 + v1) / 2) * s, cy: ((u0 + u1) / 2) * s + ((v0 + v1) / 2) * c };
  }
  // the long side is the line of print, read left to right; something nearly square stands upright
  let { a, w, h: t, cx, cy } = best;
  const flat = Math.abs(Math.cos(a)) >= 0.707;
  if (w > t * 1.5 || t > w * 1.5 ? w < t : !flat) [w, t, a] = [t, w, a + Math.PI / 2];
  if (Math.cos(a) < -1e-6) a += Math.PI;
  return { cx, cy, w, h: t, a: Math.atan2(Math.sin(a), Math.cos(a)) };
}
function ends(b) {
  const c = (Math.cos(b.a) * b.w) / 2,
    s = (Math.sin(b.a) * b.w) / 2;
  return { x0: b.cx - c, y0: b.cy - s, x1: b.cx + c, y1: b.cy + s };
}

// ---------- what it says ----------
async function readOne(p, b) {
  const H = 48,
    W = Math.max(48, Math.min(2400, Math.round((H * b.w) / b.h))),
    full = Math.ceil(W / 16) * 16, // few different sizes: each new one costs time
    n = full * H,
    x = new Float32Array(3 * n),
    c = Math.cos(b.a),
    s = Math.sin(b.a);
  // a big piece of print is made smaller by averaging, or its thin strokes would be missed
  const step = b.h / H,
    k = Math.max(1, Math.min(3, Math.round(step)));
  for (let v = 0; v < H; v++)
    for (let u = 0; u < W; u++) {
      let r = 0,
        g = 0,
        l = 0;
      for (let j = 0; j < k; j++)
        for (let i = 0; i < k; i++) {
          const du = ((u + (i + 0.5) / k) / W - 0.5) * b.w,
            dv = ((v + (j + 0.5) / k) / H - 0.5) * b.h,
            sx = Math.min(p.w - 1, b.cx + du * c - dv * s - 0.5),
            sy = Math.min(p.h - 1, b.cy + du * s + dv * c - 0.5);
          r += at(p, sx, sy, 0);
          g += at(p, sx, sy, 1);
          l += at(p, sx, sy, 2);
        }
      const o = v * full + u,
        q = k * k * 127.5;
      x[o] = l / q - 1;
      x[n + o] = g / q - 1;
      x[2 * n + o] = r / q - 1;
    }
  const res = await rec.run({ [rec.inputNames[0]]: new ort.Tensor("float32", x, [1, 3, H, full]) });
  const t = res[rec.outputNames[0]],
    [, T, C] = t.dims;
  let text = "",
    sum = 0,
    cnt = 0,
    last = 0;
  for (let i = 0; i < T; i++) {
    let m = 0;
    for (let j = 1; j < C; j++) if (t.data[i * C + j] > t.data[i * C + m]) m = j;
    if (m && m !== last) (text += CHARS[m]), (sum += t.data[i * C + m]), cnt++;
    last = m;
  }
  return { text, conf: cnt ? Math.round((100 * sum) / cnt) : 0 };
}
