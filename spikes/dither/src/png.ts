import { toBase64 } from "./base64.ts";
import type { Bitmap } from "./bitmap.ts";

// A dependency-free PNG writer for 1-bit tiles: indexed colour, bit depth 1,
// palette [black, black] with tRNS [0, 255], so set bits are opaque black and
// clear bits are transparent. Deflate uses stored (uncompressed) blocks; a 4x4
// tile at 2x (16x16 px) is 113 bytes, an 8x8 tile at 3x (48x48 px) is 383.
// Why PNG at all: WebKit re-rasterises an SVG mask image for every element and
// every frame it changes, which made stepped SVG masks the slowest technique.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = (CRC_TABLE[(c ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (const x of bytes) {
    a = (a + x) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function zlibStored(raw: Uint8Array): Uint8Array {
  const blocks = Math.max(1, Math.ceil(raw.length / 65535));
  const z = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  let o = 0;
  z[o++] = 0x78;
  z[o++] = 0x01;
  for (let i = 0; i < blocks; i++) {
    const chunk = raw.subarray(i * 65535, Math.min(raw.length, (i + 1) * 65535));
    const len = chunk.length;
    z[o++] = i === blocks - 1 ? 1 : 0;
    z[o++] = len & 0xff;
    z[o++] = (len >> 8) & 0xff;
    z[o++] = ~len & 0xff;
    z[o++] = (~len >> 8) & 0xff;
    z.set(chunk, o);
    o += len;
  }
  const ad = adler32(raw);
  z[o++] = ad >>> 24;
  z[o++] = (ad >>> 16) & 0xff;
  z[o++] = (ad >>> 8) & 0xff;
  z[o++] = ad & 0xff;
  return z;
}

/** Encodes a 1-bit image (one byte per pixel, 0 or 1) as an indexed PNG. */
export function encodePng1(width: number, height: number, bits: Uint8Array): Uint8Array {
  const stride = Math.ceil(width / 8);
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (bits[y * width + x]) raw[y * (stride + 1) + 1 + (x >> 3)] = (raw[y * (stride + 1) + 1 + (x >> 3)] ?? 0) | (0x80 >> (x & 7));
    }
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 1; // bit depth
  ihdr[9] = 3; // indexed colour
  const chunks: [string, Uint8Array][] = [
    ["IHDR", ihdr],
    ["PLTE", new Uint8Array(6)], // two black entries
    ["tRNS", Uint8Array.of(0, 255)], // index 0 transparent, 1 opaque
    ["IDAT", zlibStored(raw)],
    ["IEND", new Uint8Array(0)],
  ];
  const size = 8 + chunks.reduce((a, [, d]) => a + 12 + d.length, 0);
  const png = new Uint8Array(size);
  png.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  let p = 8;
  const pv = new DataView(png.buffer);
  for (const [type, data] of chunks) {
    pv.setUint32(p, data.length);
    for (let i = 0; i < 4; i++) png[p + 4 + i] = type.charCodeAt(i);
    png.set(data, p + 8);
    pv.setUint32(p + 8 + data.length, crc32(png, p + 4, p + 8 + data.length));
    p += 12 + data.length;
  }
  return png;
}

/** A bitmap as a PNG data URL, `cellPx` device pixels per cell. */
export function bitmapPngUrl(b: Bitmap, cellPx: number): string {
  const W = b.w * cellPx;
  const H = b.h * cellPx;
  const px = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) px[y * W + x] = b.bits[Math.floor(y / cellPx) * b.w + Math.floor(x / cellPx)] ?? 0;
  }
  return `data:image/png;base64,${toBase64(encodePng1(W, H, px))}`;
}
