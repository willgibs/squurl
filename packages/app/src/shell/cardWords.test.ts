import type { Item } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import { cardText, cardWordsOf, linesFor, nameFor, oneLine } from "./cardWords.tsx";

const base = {
  id: "itm_01",
  kind: "image",
  width: 800,
  height: 600,
  addedAt: "2026-12-14T12:00:00.000Z",
  updatedAt: "2026-12-14T12:00:00.000Z",
  viewCount: 0,
  rev: 1,
  tags: [],
  collectionIds: [],
} as unknown as Item;
const of = (over: Partial<Item>) => ({ ...base, ...over }) as Item;

describe("cardWordsOf", () => {
  it("gives a note words always, a link, post, file or video words without a picture", () => {
    expect(cardWordsOf(of({ kind: "note", note: "a" }), "medium")?.always).toBe(true);
    for (const kind of ["url", "post", "file", "video"] as const) {
      expect(cardWordsOf(of({ kind }), "medium")?.always).toBe(false);
    }
  });

  it("gives an image or a GIF no words", () => {
    expect(cardWordsOf(of({ kind: "image" }), "large")).toBeNull();
    expect(cardWordsOf(of({ kind: "gif" }), "small")).toBeNull();
  });

  it("builds the words once per record and card size", () => {
    const item = of({ kind: "note", note: "a" });
    expect(cardWordsOf(item, "small")).toBe(cardWordsOf(item, "small"));
    expect(cardWordsOf(item, "small")).not.toBe(cardWordsOf(item, "large"));
  });
});

describe("cardText", () => {
  it("gives a note its title and its own lines, cleaned line by line", () => {
    const t = cardText(
      of({ kind: "note", title: "Kerning notes", note: "\nOne\u202e\r\n\nTwo  three\n" }),
    );
    expect(t).toEqual({ kind: "note", title: "Kerning notes", text: "One\n\nTwo three" });
  });

  it("starts a note with no title at its text, and one of one word is that word", () => {
    expect(cardText(of({ kind: "note", note: "Kerning" }))).toEqual({
      kind: "note",
      title: "",
      text: "Kerning",
    });
  });

  it("keeps only the start of a very long note", () => {
    const t = cardText(of({ kind: "note", note: "word ".repeat(4000) }));
    expect(t?.kind === "note" && t.text.length).toBeLessThanOrEqual(4000);
  });

  it("gives a link its title and site, or its address with no title", () => {
    const url = "https://www.example.com/type-specimens?x=1";
    expect(cardText(of({ kind: "url", title: "Type specimens", url }))).toEqual({
      kind: "link",
      glyph: "url",
      title: "Type specimens",
      site: "example.com",
    });
    expect(cardText(of({ kind: "post", url }))).toEqual({
      kind: "link",
      glyph: "post",
      title: "example.com/type-specimens",
      site: "example.com",
    });
  });

  it("gives a link from before addresses were kept its title and no site", () => {
    expect(cardText(of({ kind: "url", title: "Old" }))).toEqual({
      kind: "link",
      glyph: "url",
      title: "Old",
      site: "",
    });
  });

  it("gives a file its name and its kind, type and size", () => {
    const t = cardText(
      of({ kind: "file", fileName: "reel.mkv", mime: "application/octet-stream", byteSize: 0 }),
    );
    expect(t).toEqual({
      kind: "file",
      glyph: "file",
      name: "reel.mkv",
      meta: "File · MKV · 0 bytes",
    });
  });

  it("gives a video with no frame its name and its line", () => {
    const t = cardText(
      of({ kind: "video", fileName: "clip.avi", mime: "video/avi", byteSize: 117_000 }),
    );
    expect(t).toEqual({
      kind: "file",
      glyph: "video",
      name: "clip.avi",
      meta: "Video · AVI · 117 KB",
    });
  });

  it("gives a file with no name its title, else its label", () => {
    expect(cardText(of({ kind: "file", title: "Reel" }))).toMatchObject({
      name: "Reel",
      meta: "File",
    });
    expect(cardText(of({ kind: "file" }))).toMatchObject({
      name: expect.stringMatching(/^File, added/),
    });
  });
});

describe("the card's lines", () => {
  it("cuts a long file name in its middle, keeping its start and extension", () => {
    // Not all hex digits: a name of those alone is a hash, which names nothing (labels.ts).
    const name = `${"a".repeat(295)}z.mkv`;
    const t = cardText(of({ kind: "file", fileName: name }));
    const cut = nameFor(t?.kind === "file" ? t.name : "", 260);
    expect(cut.length).toBeLessThan(80);
    expect(cut.startsWith("aaaa")).toBe(true);
    expect(cut.endsWith(".mkv")).toBe(true);
    expect(cut).toContain("…");
    expect(nameFor("reel.mkv", 260)).toBe("reel.mkv");
    const one = nameFor(name, 180 - 38, 1);
    expect(one.length).toBeLessThanOrEqual(16);
    expect(one.endsWith(".mkv")).toBe(true);
  });

  it("fits whole lines to the card, keeping a captioned card's bottom clear", () => {
    expect(linesFor(195, false)).toBe(8);
    expect(linesFor(195, false, 20)).toBe(7);
    expect(linesFor(195, true)).toBe(6);
    expect(linesFor(10, true)).toBe(1);
  });

  it("gives a Small card one line: the title, the address, the name or the note's first", () => {
    expect(oneLine({ kind: "note", title: "", text: "First\nSecond" })).toBe("First");
    expect(oneLine({ kind: "note", title: "T", text: "First" })).toBe("T");
    expect(oneLine({ kind: "link", glyph: "url", title: "a.com/b", site: "a.com" })).toBe(
      "a.com/b",
    );
    expect(oneLine({ kind: "file", glyph: "file", name: "reel.mkv", meta: "" })).toBe("reel.mkv");
  });
});
