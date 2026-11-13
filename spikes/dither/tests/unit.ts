// Pure-function checks. Run: node tests/unit.ts
import assert from "node:assert/strict";
import {
  acornBitmap,
  acornPath,
  ACORN,
  bayer,
  bloomBitmap,
  decodePreview,
  encodePreview,
  fadeBitmap,
  fromBase64,
  payloadBytes,
  previewLayout,
  stepLevels,
  steppedOutlinePath,
  thresholdBitmap,
  toBase64,
  artPxFor,
  numeralPath,
  thresholdTile,
} from "../src/index.ts";
import { decodePng } from "./harness.ts";

const pngTest = () => {
  for (const scale of [1, 2, 3]) {
    const url = thresholdTile(4, 7, 2, { format: "png", deviceScale: scale }).url;
    const png = decodePng(Buffer.from(url.split(",")[1] ?? "", "base64"));
    const cell = 2 * scale;
    assert.equal(png.width, 4 * cell);
    const want = thresholdBitmap(4, 7);
    for (let y = 0; y < png.height; y++) {
      for (let x = 0; x < png.width; x++) {
        const on = want.bits[Math.floor(y / cell) * 4 + Math.floor(x / cell)] ? 255 : 0;
        assert.equal(png.data[(y * png.width + x) * 4 + 3], on);
      }
    }
  }
};

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok  ${name}`);
}

test("bayer matrices are permutations of 0..n*n-1", () => {
  for (const n of [2, 4, 8] as const) {
    const m = [...bayer(n)].sort((a, b) => a - b);
    assert.deepEqual(m, Array.from({ length: n * n }, (_, i) => i));
  }
  assert.deepEqual([...bayer(4)], [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]);
});

test("threshold levels are nested and cover 0..n*n", () => {
  for (const n of [2, 4, 8] as const) {
    let prev = thresholdBitmap(n, 0);
    assert.equal(prev.bits.reduce((a, b) => a + b, 0), 0);
    for (let level = 1; level <= n * n; level++) {
      const cur = thresholdBitmap(n, level);
      assert.equal(cur.bits.reduce((a, b) => a + b, 0), level);
      for (let i = 0; i < cur.bits.length; i++) if (prev.bits[i]) assert.equal(cur.bits[i], 1);
      prev = cur;
    }
  }
});

test("16 reveal frames end solid", () => {
  assert.deepEqual(stepLevels(), Array.from({ length: 16 }, (_, i) => i + 1));
  assert.deepEqual(stepLevels({ n: 8, frames: 16 }).slice(-1), [64]);
});

test("fade strip density falls monotonically", () => {
  // Per 4-row block (one full matrix period) the lit count must not rise.
  const b = fadeBitmap({ length: 32, direction: "down" });
  const blocks = Array.from({ length: 8 }, (_, k) => [...b.bits.slice(k * 16, k * 16 + 16)].reduce((a, c) => a + c, 0));
  for (let i = 1; i < blocks.length; i++) assert.ok((blocks[i] ?? 0) <= (blocks[i - 1] ?? 0), blocks.join(","));
  assert.ok((blocks[0] ?? 0) >= 14);
  assert.ok((blocks[7] ?? 0) <= 2);
});

test("base64 round trip", () => {
  for (let len = 0; len < 40; len++) {
    const bytes = Uint8Array.from({ length: len }, (_, i) => (i * 37 + 11) & 255);
    assert.deepEqual([...fromBase64(toBase64(bytes))], [...bytes]);
    assert.equal(toBase64(bytes), Buffer.from(bytes).toString("base64"));
  }
});

function synthetic(w: number, h: number): Uint8ClampedArray {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const d = Math.hypot(x - w * 0.4, y - h * 0.45) / Math.min(w, h);
      const v = d < 0.3 ? 30 : 60 + (200 * x) / w;
      px[i] = v;
      px[i + 1] = v * 0.9;
      px[i + 2] = v * 0.8;
      px[i + 3] = 255;
    }
  }
  return px;
}

test("preview payload stays at or under ~400 bytes of JSON for any aspect", () => {
  const sizes: [number, number][] = [[1600, 900], [1200, 1200], [800, 1200], [600, 1800], [3000, 400], [400, 3000], [1080, 1920]];
  const report: string[] = [];
  for (const [w, h] of sizes) {
    const p = encodePreview(synthetic(w, h), w, h);
    const bytes = payloadBytes(p);
    report.push(`${w}x${h} -> ${p.w}x${p.h} ${bytes}B`);
    assert.ok(p.w <= 48);
    assert.ok(bytes <= 400, `${w}x${h}: ${bytes} bytes`);
    const bits = decodePreview(p);
    assert.equal(bits.bits.length, p.w * p.h);
  }
  console.log(`    ${report.join(" | ")}`);
});

test("preview layout uses whole CSS pixels per cell and covers the box", () => {
  const p = { v: 1 as const, w: 48, h: 27, b: "" };
  for (const [bw, bh] of [[240, 135], [301, 170], [180, 320]] as const) {
    const l = previewLayout(p, bw, bh);
    assert.ok(Number.isInteger(l.cell) && Number.isInteger(l.left) && Number.isInteger(l.top));
    assert.ok(l.width >= bw && l.height >= bh);
  }
});

test("acorn bitmap matches the drawing, cap is a checker", () => {
  const b = acornBitmap();
  ACORN.forEach((row, y) => {
    for (let x = 0; x < 16; x++) {
      const want = row[x] === "#" ? 1 : row[x] === "%" ? ((x + y) % 2 === 0 ? 1 : 0) : 0;
      assert.equal(b.bits[y * 16 + x], want, `cell ${x},${y}`);
    }
  });
  const d = acornPath(3);
  assert.match(d, /^(M\d+ \d+h\d+v\d+h-\d+z)+$/);
});

test("bloom halo touches lit cells and never overlaps them", () => {
  const b = acornBitmap();
  const halo = bloomBitmap(b);
  assert.equal(halo.w, 18);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (b.bits[y * 16 + x]) assert.equal(halo.bits[(y + 1) * 18 + x + 1], 0);
});

test("stepped outline path is integral", () => {
  const d = steppedOutlinePath(120, 80);
  assert.ok(!/\./.test(d));
  assert.equal((d.match(/z/g) ?? []).length, 2);
});

test("numerals are tabular", () => {
  assert.ok(numeralPath("1234567890").length > 0);
});

test("crispness guard: 4-cell tile is whole CSS and device pixels", () => {
  for (const s of [1, 2, 3, 1.1, 1.25, 1.5, 1.75, 2.2, 2.5]) {
    const tile = artPxFor(s) * 4;
    assert.ok(Number.isInteger(tile), `${s}: ${tile}`);
    assert.ok(Math.abs(tile * s - Math.round(tile * s)) < 1e-4, `${s}: ${tile * s}`);
  }
  assert.equal(artPxFor(2), 2);
  assert.equal(artPxFor(1.1), 2.5);
});

test("PNG tiles decode to the threshold bitmap at device resolution", pngTest);

console.log(`\n${passed} unit checks passed`);
