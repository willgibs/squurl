import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { drawMark, pngContent, readCells, render, stale } from "./icons.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const big = readCells(readFileSync(join(ROOT, "brand/icon/app-icon.svg"), "utf8"), 4, 36, 32);
const micro = readCells(readFileSync(join(ROOT, "brand/icon/acorn-16.svg"), "utf8"), 1, 0, 0);
const at = (px: Uint8Array, n: number, x: number, y: number) => [
  ...px.subarray((y * n + x) * 4, (y * n + x) * 4 + 4),
];

describe("the icon masters", () => {
  it("hold the round 7 acorn (14 by 16) and the 8 by 8 picture", () => {
    expect(Math.max(...big.map((c) => c.x)) + 1).toBe(14);
    expect(Math.max(...big.map((c) => c.y)) + 1).toBe(16);
    expect(micro).toHaveLength(38);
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

  it("passes on the committed files and fails on a changed byte", () => {
    const files = render(ROOT);
    expect(stale(ROOT, files)).toEqual([]);
    for (const f of files.keys()) cpSync(join(ROOT, f), join(tmp, f), { recursive: true });
    cpSync(join(ROOT, "brand"), join(tmp, "brand"), { recursive: true });
    const f = "apps/extension/public/icon/32.png";
    const png = readFileSync(join(tmp, f));
    png[png.length - 20] = (png[png.length - 20] as number) ^ 1;
    writeFileSync(join(tmp, f), png);
    expect(pngContent(png)).toBeNull();
    expect(stale(tmp, render(tmp))).toEqual([f]);
  });
});
