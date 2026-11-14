// Vite plugin serving the procedural demo thumbnails as PNG at /img/<k>.png.
// Each item asks for a unique URL (?i=<id>), so the browser decodes every
// item separately, as it will with real thumbnails.
import { crc32, deflateSync } from "node:zlib";
import type { Connect, Plugin } from "vite";
import { POOL, renderArt } from "./art.ts";

function chunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}

export function encodePng(w: number, h: number, rgb: Uint8Array): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0; // filter: none
    raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 6 })),
    chunk("IEND", new Uint8Array(0)),
  ]);
}

export function demoImages(): Plugin {
  const cache = new Map<number, Buffer>();
  const handler: Connect.NextHandleFunction = (req, res, next) => {
    const m = /^\/(\d+)\.png(?:\?.*)?$/.exec(req.url ?? "");
    const k = m ? Number(m[1]) : -1;
    if (!(k >= 0 && k < POOL)) return next();
    let png = cache.get(k);
    if (!png) {
      const { w, h, rgb } = renderArt(k);
      png = encodePng(w, h, rgb);
      cache.set(k, png);
    }
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.end(png);
  };
  return {
    name: "squurl-demo-images",
    configureServer(server) {
      server.middlewares.use("/img", handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use("/img", handler);
    },
  };
}

/** Where the sample library's art is served and emitted, relative to the page. */
export const SAMPLE_ART_DIR = "sample-art";
/** Narrower than the demo: the sample art ships inside the app bundle. */
const SAMPLE_ART_WIDTH = 360;

/**
 * The sample library's art (procedural and original; no external images): served at
 * `/sample-art/<k>.png` in development and emitted as `sample-art/<k>.png` in a build, so it
 * loads from the page's own origin (the Mac app's CSP allows images only from `'self'`).
 */
export function sampleArt(): Plugin {
  const cache = new Map<number, Buffer>();
  const png = (k: number): Buffer => {
    let out = cache.get(k);
    if (!out) {
      const { w, h, rgb } = renderArt(k, SAMPLE_ART_WIDTH);
      out = encodePng(w, h, rgb);
      cache.set(k, out);
    }
    return out;
  };
  const handler: Connect.NextHandleFunction = (req, res, next) => {
    const m = /^\/(\d+)\.png(?:\?.*)?$/.exec(req.url ?? "");
    const k = m ? Number(m[1]) : -1;
    if (!(k >= 0 && k < POOL)) return next();
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.end(png(k));
  };
  return {
    name: "squurl-sample-art",
    configureServer(server) {
      server.middlewares.use(`/${SAMPLE_ART_DIR}`, handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(`/${SAMPLE_ART_DIR}`, handler);
    },
    generateBundle() {
      for (let k = 0; k < POOL; k++) {
        this.emitFile({ type: "asset", fileName: `${SAMPLE_ART_DIR}/${k}.png`, source: png(k) });
      }
    },
  };
}
