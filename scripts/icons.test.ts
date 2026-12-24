import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync, inflateSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { draw, encodeArgb, readShapes, render, stale } from "./icons.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
/** Made once: the largest picture of the collection's icon takes most of the time. */
let made: Map<string, Buffer> | undefined;
const ours = () => {
  made ??= render(ROOT);
  return made;
};
const kit = (f: string) => readFileSync(join(ROOT, "brand/kit", f), "utf8");
const TILE = kit("icon/app-icon-solid.svg");
const at = (px: Uint8Array, n: number, x: number, y: number) => [
  ...px.subarray((y * n + x) * 4, (y * n + x) * 4 + 4),
];
const svg = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`;
const SQUARE = '<path d="M10 10 L90 10 L90 90 L10 90 Z" fill="#ff0000"/>';

describe("the icon masters", () => {
  it("draw a shape with the exact cover of each pixel", () => {
    // 10 px for 100 units: the square's edges fall on pixel edges.
    const px = draw(readShapes(svg(SQUARE)), 10, 0.1);
    expect(at(px, 10, 0, 5)).toEqual([0, 0, 0, 0]);
    expect(at(px, 10, 1, 1)).toEqual([255, 0, 0, 255]);
    // 5 px: the same square covers half of each edge pixel and a quarter of a corner's.
    const half = draw(readShapes(svg(SQUARE)), 5, 0.05);
    expect(at(half, 5, 0, 2)).toEqual([255, 0, 0, 128]);
    expect(at(half, 5, 0, 0)).toEqual([255, 0, 0, 64]);
  });

  it("draw a stroke on both sides of its line and a gradient from top to bottom", () => {
    const line = SQUARE.replace('fill="#ff0000"', 'fill="none" stroke="#00ff00" stroke-width="20"');
    const px = draw(readShapes(svg(line)), 10, 0.1);
    expect(at(px, 10, 0, 5)).toEqual([0, 255, 0, 255]); // outside the outline, inside the stroke
    expect(at(px, 10, 1, 5)).toEqual([0, 255, 0, 255]);
    expect(at(px, 10, 5, 5)[3]).toBe(0);
    const ground = draw(readShapes(kit("icon/layers/background.svg")), 100, 1);
    expect(at(ground, 100, 50, 0)).toEqual([0x2d, 0x2d, 0x33, 255]);
    expect(at(ground, 100, 50, 99)).toEqual([0x0e, 0x0e, 0x11, 255]);
  });

  it("refuse what they cannot draw rather than draw a wrong picture", () => {
    for (const bad of [
      svg(SQUARE.replace("L90 90", "Q90 90 80 90")), // a curve
      svg(SQUARE.replace("#ff0000", "red")), // a color by name
      svg(SQUARE.replace("#ff0000", "url(#gone)")), // a gradient that is not there
      svg(`${SQUARE}<circle r="1"/>`), // a shape it does not know
      svg(""), // nothing in it
      TILE.slice(0, 2000), // cut short
      TILE.replace('viewBox="0 0 100 100"', 'viewBox="0 0 128 128"'), // another box
    ])
      expect(() => readShapes(bad)).toThrow();
  });

  it("make a solid light S on a graphite tile at every small size", () => {
    for (const n of [16, 32, 48]) {
      const px = draw(readShapes(TILE), n, n / 92);
      // The S's head, a third of the way in and down; the tile beside its waist; the corner.
      const [r] = at(px, n, Math.floor(n * 0.36), Math.floor(n * 0.36)) as [number];
      expect(r, `${n}`).toBeGreaterThan(220);
      expect(at(px, n, Math.floor(n * 0.12), n / 2)[0], `${n}`).toBeLessThan(60);
      expect(at(px, n, 0, 0)[3], `${n}`).toBeLessThan(128);
    }
  });
});

describe("the icon of a collection saved as a file", () => {
  /** What macOS makes of `encodeArgb`'s bytes. */
  const unpack = (b: Buffer, n: number) => {
    const planes: number[] = [];
    for (let i = 4; i < b.length; ) {
      const c = b[i++] as number;
      if (c < 128) {
        planes.push(...b.subarray(i, i + c + 1));
        i += c + 1;
      } else planes.push(...Array(c - 125).fill(b[i++]));
    }
    const size = n * n;
    return Array.from({ length: size * 4 }, (_, i) => {
      const plane = [1, 2, 3, 0][i % 4] as number;
      return planes[plane * size + Math.floor(i / 4)];
    });
  };

  it("holds every size, and the two small ones as macOS reads them", () => {
    const icns = ours().get("native/App/CollectionFile.icns") as Buffer;
    expect(icns.readUInt32BE(4)).toBe(icns.length);
    const sizes = new Map<string, number | string>();
    const small = readShapes(kit("icon/collection-file-small.svg"));
    for (let i = 8; i < icns.length; i += icns.readUInt32BE(i + 4)) {
      const type = icns.toString("latin1", i, i + 4);
      const data = icns.subarray(i + 8, i + icns.readUInt32BE(i + 4));
      const packed = data.toString("latin1", 0, 4) === "ARGB";
      sizes.set(type, packed ? "ARGB" : data.readUInt32BE(16));
      if (!packed) continue;
      const n = type === "ic04" ? 16 : 32;
      expect(unpack(data, n)).toEqual([...draw(small, n, n / 100)]);
    }
    expect(Object.fromEntries(sizes)).toEqual({
      ic04: "ARGB",
      ic05: "ARGB",
      ic11: 32,
      ic12: 64,
      ic07: 128,
      ic13: 256,
      ic08: 256,
      ic14: 512,
      ic09: 512,
      ic10: 1024,
    });
  });

  it("packs runs and what does not repeat, at their longest too", () => {
    const n = 16;
    const rgba = Uint8Array.from({ length: n * n * 4 }, (_, i) =>
      i % 4 === 3 ? 255 : i % 4 === 0 ? (i / 4) % 251 : i < 520 ? 7 : (i * i) % 253,
    );
    expect(unpack(encodeArgb(rgba), n)).toEqual([...rgba]);
  });
});

describe("the mark drawn by hand in code", () => {
  it("is the kit's, point for point", () => {
    const d = / d="([^"]*)"/.exec(kit("mark/squurl-mark.svg"))?.[1];
    const box = /viewBox="([^"]*)"/.exec(kit("mark/squurl-mark.svg"))?.[1];
    const code = readFileSync(join(ROOT, "packages/ui/src/components/BrandMark.tsx"), "utf8");
    expect(code).toContain(`"${d}"`);
    expect(code).toContain(`viewBox="${box}"`);
  });
});

describe("just icons --check", () => {
  const tmp = mkdtempSync(join(tmpdir(), "icons-"));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  it("passes on the committed files and fails on any changed byte", () => {
    const files = ours();
    expect(stale(ROOT, files)).toEqual([]);
    for (const f of files.keys()) cpSync(join(ROOT, f), join(tmp, f), { recursive: true });
    cpSync(join(ROOT, "brand"), join(tmp, "brand"), { recursive: true });
    const f = "apps/extension/public/icon/32.png";
    const png = readFileSync(join(tmp, f));
    png[png.length - 20] = (png[png.length - 20] as number) ^ 1;
    writeFileSync(join(tmp, f), png);
    expect(stale(tmp, render(tmp))).toEqual([f]);
  });

  it("fails on a PNG with the same pixels in other bytes", () => {
    const files = ours();
    const f = "apps/extension/public/icon/32.png";
    const want = files.get(f) as Buffer;
    const chunk = (type: string, data: Buffer) => {
      const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
      const n = Buffer.alloc(4);
      n.writeUInt32BE(data.length);
      const c = Buffer.alloc(4);
      c.writeUInt32BE(crc32(td));
      return Buffer.concat([n, td, c]);
    };
    // IHDR ends at 33; IDAT follows; IEND is the last 12 bytes.
    const rowsOf = inflateSync(want.subarray(41, want.length - 16));
    const recompressed = Buffer.concat([
      want.subarray(0, 33),
      chunk("IDAT", deflateSync(rowsOf, { level: 1 })),
      want.subarray(want.length - 12),
    ]);
    const annotated = Buffer.concat([
      want.subarray(0, 33),
      chunk("tEXt", Buffer.from("Comment\0edited")),
      want.subarray(33),
    ]);
    for (const png of [recompressed, annotated]) {
      expect(png.equals(want)).toBe(false);
      for (const g of files.keys()) cpSync(join(ROOT, g), join(tmp, g), { recursive: true });
      writeFileSync(join(tmp, f), png);
      expect(stale(tmp, files)).toEqual([f]);
    }
  });
});
