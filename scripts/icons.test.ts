import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync, inflateSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { drawMark, readCells, render, stale } from "./icons.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const big = readCells(
  readFileSync(join(ROOT, "brand/icon/app-icon.svg"), "utf8"),
  4,
  36,
  32,
  14,
  16,
);
const MICRO_SVG = readFileSync(join(ROOT, "brand/icon/acorn-16.svg"), "utf8");
const micro = readCells(MICRO_SVG, 1, 0, 0, 8, 8);
const rows = (cells: typeof big, w: number, h: number) => {
  const g = Array.from({ length: h }, () => Array<string>(w).fill("."));
  for (const c of cells) (g[c.y] as string[])[c.x] = c.kind === "cap" ? "c" : "n";
  return g.map((r) => r.join(""));
};
const at = (px: Uint8Array, n: number, x: number, y: number) => [
  ...px.subarray((y * n + x) * 4, (y * n + x) * 4 + 4),
];

describe("the icon masters", () => {
  it("hold the round 7 acorn and round 18's 8 by 8 picture, cell for cell", () => {
    // biome-ignore format: one row of cells per line
    expect(rows(big, 14, 16)).toEqual([
      ".......nn.....", "......nn......", "...cccccccc...", ".cccccccccccc.", "cccccccccccccc", "cccccccccccccc",
      ".nnnnnnnnnnnn.", ".nn.nnnnnnnnn.", ".nn.nnnnnnnnn.", ".nn.nnnnnnnnn.", "..nnnnnnnnnn..", "..nnnnnnnnnn..",
      "...nnnnnnnn...", "....nnnnnn....", ".....nnnn.....", "......nn......",
    ]);
    // round18/r18.py's MICRO_ROWS.
    // biome-ignore format: one row of cells per line
    expect(rows(micro, 8, 8)).toEqual(["....n...", ".cccccc.", "cccccccc", ".nnnnnn.", ".n.nnnn.", ".nnnnnn.", "..nnnn..", "...nn..."]);
  });

  it("refuse a damaged master rather than draw a wrong picture", () => {
    const stem = '<rect x="4" y="0" width="1" height="1" fill="#161616"/>';
    for (const bad of [
      MICRO_SVG.replace(stem, stem.replace('x="4"', 'x="4.5"')), // not on whole cells
      MICRO_SVG.replace(stem, stem.replace("#161616", "#FF0000")), // a third color
      MICRO_SVG.replace(stem, stem.replace('x="4"', 'x="8"')), // outside the 8 by 8 grid
      MICRO_SVG.replace("</g>", `${stem}</g>`), // a cell drawn twice
      MICRO_SVG.replace(stem, `${stem}<circle r="1"/>`), // something other than a cell
      MICRO_SVG.slice(0, 200), // cut short
      MICRO_SVG.replace(' shape-rendering="crispEdges"', ""), // no group of cells
    ])
      expect(() => readCells(bad, 1, 0, 0, 8, 8)).toThrow();
  });

  it("draw the 16 px pictures cell for cell", () => {
    // The favicon: the tile fills the square; the 8 by 8 picture sits at (4, 4).
    const fav = drawMark(16, big, micro, { micro: true });
    expect(at(fav, 16, 4 + 1, 4 + 1)).toEqual([0x8e, 0x8e, 0x93, 255]); // a cap cell
    expect(at(fav, 16, 4 + 1, 4 + 3)).toEqual([0x16, 0x16, 0x16, 255]); // a nut cell
    expect(at(fav, 16, 4 + 2, 4 + 4)).toEqual([255, 255, 255, 255]); // the highlight, a gap
    expect(at(fav, 16, 0, 0)[3]).toBe(0); // the tile's rounded corner
    // The extension's 16 is inset by one pixel: its edge is clear.
    const ext = drawMark(16, big, micro, { inset: 1, micro: true });
    expect(at(ext, 16, 0, 8)[3]).toBe(0);
    expect(at(ext, 16, 4 + 4, 4)).toEqual([0x16, 0x16, 0x16, 255]); // the stem
  });
});

describe("just icons --check", () => {
  const tmp = mkdtempSync(join(tmpdir(), "icons-"));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  it("passes on the committed files and fails on any changed byte", () => {
    const files = render(ROOT);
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
    const files = render(ROOT);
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
