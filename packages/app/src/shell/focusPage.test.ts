import type { Item, ItemKind } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import { pageOf } from "./focusPage.ts";

let n = 0;
const item = (kind: ItemKind, over: Partial<Item> = {}): Item =>
  ({
    id: `01J00000000000000000000${String(n++).padStart(3, "0")}`,
    kind,
    addedAt: "2026-12-14T10:00:00.000Z",
    width: 800,
    height: 600,
    ...over,
  }) as Item;

describe("pageOf: which saves open as a page", () => {
  it("opens a note as a page always, with or without a picture", () => {
    expect(pageOf(item("note", { note: "a" }), false)?.kind).toBe("note");
    expect(pageOf(item("note", { note: "a" }), true)?.kind).toBe("note");
  });
  it("opens a link, a post and a file as a page only when they have no picture", () => {
    for (const k of ["url", "post"] as const) {
      expect(pageOf(item(k, { url: "https://example.com/" }), false)).toBe(null);
      expect(pageOf(item(k, { url: "https://example.com/" }), true)?.kind).toBe("link");
    }
    expect(pageOf(item("file", { fileName: "a.zip" }), false)).toBe(null);
    expect(pageOf(item("file", { fileName: "a.zip" }), true)?.kind).toBe("file");
  });
  it("opens an SVG as a file while it is not drawn, and as the picture it is after", () => {
    const svg = { mime: "image/svg+xml", fileName: "logo.svg", width: 0, height: 0 };
    expect(pageOf(item("image", svg), true)).toMatchObject({ kind: "file", type: "SVG" });
    expect(pageOf(item("image", { ...svg, color: 0xffffff }), true)).toBe(null);
  });
  it("never opens an image, a GIF or a video as a page", () => {
    for (const k of ["image", "gif", "video"] as const) {
      expect(pageOf(item(k), true)).toBe(null);
      expect(pageOf(item(k), false)).toBe(null);
    }
  });
});

describe("pageOf: a note's lines", () => {
  it("gives the title and the note's own lines, blank lines kept inside, none at the ends", () => {
    const p = pageOf(
      item("note", { title: "Kerning", note: "\n\nOne\n\nTwo\r\nThree\n\n" }),
      false,
    );
    expect(p).toEqual({ kind: "note", title: "Kerning", lines: ["One", "", "Two", "Three"] });
  });
  it("starts with the text when there is no title, and keeps a title alone", () => {
    expect(pageOf(item("note", { note: "Only text" }), false)).toEqual({
      kind: "note",
      title: "",
      lines: ["Only text"],
    });
    expect(pageOf(item("note", { title: "Only title" }), false)).toEqual({
      kind: "note",
      title: "Only title",
      lines: [],
    });
  });
  it("stands the label as the title when there is neither", () => {
    const p = pageOf(item("note"), false);
    expect(p?.kind === "note" && p.title).toMatch(/^Note/);
    expect(p?.kind === "note" && p.lines).toEqual([]);
  });
  it("cleans each line and keeps a 500-character title whole", () => {
    const title = "t".repeat(500);
    const p = pageOf(item("note", { title, note: "a\u200b b\u202e" }), false);
    expect(p?.kind === "note" && p.title).toBe(title);
    expect(p?.kind === "note" && p.lines).toEqual(["a b"]);
  });
});

describe("pageOf: a link's address", () => {
  it("gives the short address in its parts, the site first, and its own title", () => {
    const p = pageOf(
      item("url", { title: "Specimens", url: "https://www.example.com/type/specimens?x=1" }),
      true,
    );
    expect(p).toEqual({
      kind: "link",
      url: "https://www.example.com/type/specimens?x=1",
      parts: ["example.com", "type", "specimens"],
      title: "Specimens",
    });
  });
  it("has no title when the link has none: the address is all it says", () => {
    const p = pageOf(item("url", { url: "https://example.org/type?ref=feed" }), true);
    expect(p?.kind === "link" && [p.title, p.parts]).toEqual(["", ["example.org", "type"]]);
  });
  it("has no address to open for a record without a url", () => {
    const p = pageOf(item("url", { title: "Old link" }), true);
    expect(p?.kind === "link" && [p.title, p.url, p.parts]).toEqual(["Old link", null, []]);
    // With no title either, it still says what it is.
    const bare = pageOf(item("url"), true);
    expect(bare?.kind === "link" && bare.title).toMatch(/^Link/);
  });
});

describe("pageOf: a file's type and name", () => {
  it("keeps a 255-character name whole, with the kind and the size", () => {
    const fileName = `${"n".repeat(251)}.zip`;
    const p = pageOf(
      item("file", { fileName, mime: "application/zip", byteSize: 2_100_000 }),
      true,
    );
    expect(p).toEqual({
      kind: "file",
      name: fileName,
      type: "ZIP",
      facts: "File · ZIP · 2.1 MB",
    });
  });
  it("says 0 bytes, and leaves out a size it does not know", () => {
    const zero = pageOf(
      item("file", { fileName: "a.zip", mime: "application/zip", byteSize: 0 }),
      true,
    );
    expect(zero?.kind === "file" && zero.facts).toBe("File · ZIP · 0 bytes");
    const none = pageOf(item("file", { fileName: "a.sketch" }), true);
    expect(none?.kind === "file" && none.facts).toBe("File · SKETCH");
  });
  it("names a file with no name by its label", () => {
    const p = pageOf(item("file"), true);
    expect(p?.kind === "file" && p.name).toMatch(/^File/);
  });
});
