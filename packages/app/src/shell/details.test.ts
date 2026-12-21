import type { Item } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import {
  addedWords,
  byteWords,
  fileWords,
  hasLength,
  kindWords,
  lengthWords,
  sizeWords,
} from "./details.ts";

const of = (fields: Partial<Item>) => ({ kind: "image", width: 0, height: 0, ...fields }) as Item;

describe("Kind", () => {
  it("names the kind, then the type from the mime or the file name", () => {
    expect(kindWords(of({ mime: "image/png" }))).toBe("Image · PNG");
    expect(kindWords(of({ mime: "image/jpeg" }))).toBe("Image · JPEG");
    expect(kindWords(of({ mime: "image/svg+xml" }))).toBe("Image · SVG");
    expect(kindWords(of({ kind: "gif", mime: "image/gif" }))).toBe("Animated image · GIF");
    expect(kindWords(of({ kind: "video", mime: "video/quicktime" }))).toBe("Video · MOV");
    expect(kindWords(of({ kind: "file", mime: "application/pdf" }))).toBe("File · PDF");
    expect(kindWords(of({ kind: "file", fileName: "notes.Key" }))).toBe("File · KEY");
    expect(kindWords(of({ kind: "url" }))).toBe("Link");
  });

  it("reads application/octet-stream as no type: the extension, else no type word", () => {
    const octet = "application/octet-stream";
    expect(kindWords(of({ kind: "file", mime: octet, fileName: "reel.mkv" }))).toBe("File · MKV");
    expect(kindWords(of({ kind: "file", mime: octet, fileName: "README" }))).toBe("File");
    expect(kindWords(of({ kind: "file", mime: "application/zip", fileName: "a.bin" }))).toBe(
      "File · ZIP",
    );
  });

  it("never lets a hostile type through", () => {
    const word = kindWords(of({ mime: `image/\u202Epng${"x".repeat(100)}` }));
    expect(word).not.toMatch(/\u202E/u);
    expect(Array.from(word).length).toBeLessThanOrEqual("Image · ".length + 12);
  });
});

describe("Size", () => {
  it("gives the pixel size and the file size", () => {
    expect(sizeWords(of({ width: 1600, height: 2000, byteSize: 2_100_000 }))).toBe(
      "1600 × 2000 · 2.1 MB",
    );
    expect(sizeWords(of({ byteSize: 512 }))).toBe("512 bytes");
    expect(sizeWords(of({ width: 10, height: 10 }))).toBe("10 × 10");
    expect(sizeWords(of({}))).toBe("");
    // A link's width and height are its preview's: no size.
    expect(sizeWords(of({ kind: "url", width: 1200, height: 630, byteSize: 9000 }))).toBe("");
  });

  it("leaves out a size that is not the item's own, for every kind (lane IN1)", () => {
    const sized = { width: 800, height: 600, byteSize: 594 };
    // A note has no pixel size (the core gives it 800 × 600) and no file.
    expect(sizeWords(of({ kind: "note", ...sized }))).toBe("");
    expect(sizeWords(of({ kind: "post", ...sized }))).toBe("");
    // A PDF's or another file's width and height are its preview's: its bytes only.
    expect(sizeWords(of({ kind: "file", mime: "application/pdf", ...sized }))).toBe("594 bytes");
    expect(sizeWords(of({ kind: "file", width: 612, height: 792 }))).toBe("");
    // A picture, a GIF and a video have their own pixels.
    for (const kind of ["image", "gif", "video"] as const)
      expect(sizeWords(of({ kind, ...sized }))).toBe("800 × 600 · 594 bytes");
  });

  it("counts bytes the way Finder does", () => {
    expect(byteWords(1)).toBe("1 byte");
    expect(byteWords(999)).toBe("999 bytes");
    expect(byteWords(1000)).toBe("1 KB");
    expect(byteWords(48_400)).toBe("48 KB");
    expect(byteWords(999_960)).toBe("1 MB");
    expect(byteWords(3_250_000_000)).toBe("3.3 GB");
  });
});

describe("Length", () => {
  it("is a clock, for a video or an animated item with a length", () => {
    expect(lengthWords(12.4)).toBe("0:12");
    expect(lengthWords(245)).toBe("4:05");
    expect(lengthWords(3723)).toBe("1:02:03");
    expect(hasLength(of({ kind: "video", duration: 12 }))).toBe(true);
    expect(hasLength(of({ kind: "gif", duration: 2 }))).toBe(true);
    expect(hasLength(of({ kind: "image", duration: 2 }))).toBe(false);
    expect(hasLength(of({ kind: "video" }))).toBe(false);
  });
});

describe("File", () => {
  it("is the whole name, cleaned", () => {
    const long = `${"a".repeat(251)}.png`;
    expect(fileWords(of({ fileName: long }))).toBe(long);
    expect(fileWords(of({ fileName: "\u200Bposter\u202E.png" }))).not.toMatch(/[\u200B\u202E]/u);
  });
});

describe("Added", () => {
  it("is the platform's medium date and short time, nothing hand-made", () => {
    const at = "2026-11-13T04:00:00Z";
    const want = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
    expect(addedWords(at)).toBe(want.format(new Date(at)));
    expect(addedWords("not a date")).toBe("");
  });
});
