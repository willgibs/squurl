import { crc32, deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { samePicture } from "./same-picture.ts";

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A PNG of `pixels` (RGBA, `width` wide), compressed at `level`, with any extra chunks. */
function png(width: number, pixels: number[][], level = 6, extra: Buffer[] = []): Buffer {
  const height = pixels.length / width;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const rows: number[] = [];
  for (let y = 0; y < height; y++) {
    rows.push(0, ...pixels.slice(y * width, (y + 1) * width).flat());
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    ...extra,
    chunk("IDAT", deflateSync(Buffer.from(rows), { level })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const width = 8;
const picture = Array.from({ length: width * 6 }, (_, i) => [(i * 29) % 256, 120, 200, 255]);
const changed = (at: number, pixel: number[]) => picture.map((p, i) => (i === at ? pixel : p));

describe("samePicture", () => {
  it("is the same picture when only the bytes differ (#256 kept such reduced baselines)", () => {
    const a = png(width, picture, 9);
    const b = png(width, picture, 0);
    const c = png(width, picture, 6, [
      chunk("tEXt", Buffer.from("Comment\u0000same pixels", "latin1")),
    ]);
    expect(a.equals(b)).toBe(false);
    expect(samePicture(a, b)).toBe(true);
    expect(samePicture(c, a)).toBe(true);
  });

  it("is the same picture when a pixel moves less than the check's threshold", () => {
    const off = picture[5]?.map((v, i) => (i === 1 ? v + 1 : v)) ?? [];
    expect(samePicture(png(width, changed(5, off)), png(width, picture))).toBe(true);
  });

  it("is another picture when one pixel differs past the threshold, or the size differs", () => {
    expect(samePicture(png(width, changed(5, [255, 0, 0, 255])), png(width, picture))).toBe(false);
    expect(samePicture(png(width / 2, picture), png(width, picture))).toBe(false);
  });
});
