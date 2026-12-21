import type { Item } from "@squurl/api/types";
import { createElement, Fragment, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  cardText,
  cardWordsOf,
  linesFor,
  nameFor,
  noteBox,
  oneLine,
  plainHeight,
} from "./cardWords.tsx";
import { CARD_FILE_MISSING } from "./messages.ts";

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
const html = (node: ReactNode) => renderToStaticMarkup(createElement(Fragment, null, node));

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

  it("gives a missing file words that always show and say so, whatever its kind", () => {
    for (const kind of ["image", "gif", "video", "file"] as const) {
      const words = cardWordsOf(of({ kind, fileName: "lost.png", byteSize: 4000 }), "medium", true);
      expect(words?.always).toBe(true);
      const drawn = html(words?.render(229, 112, false));
      expect(drawn).toContain("lost.png");
      expect(drawn).toContain(CARD_FILE_MISSING);
      expect(drawn).not.toContain("4 KB");
    }
    // A note or a link has no file to miss: the same words as ever.
    const note = of({ kind: "note", note: "a" });
    expect(cardWordsOf(note, "medium", true)).toBe(cardWordsOf(note, "medium"));
    const link = of({ kind: "url", url: "https://a.com/b" });
    expect(cardWordsOf(link, "small", true)).toBe(cardWordsOf(link, "small"));
  });

  it("stands a file's glyph at the top and its name and line at the foot, at every size", () => {
    const item = of({ kind: "file", fileName: "Palette export.sqx", byteSize: 4000 });
    for (const size of ["small", "medium", "large"] as const) {
      const drawn = html(cardWordsOf(item, size)?.render(229, plainHeight(size, false), false));
      expect(drawn.indexOf("sq-card-words-glyph")).toBeLessThan(drawn.indexOf("sq-card-words-end"));
      expect(drawn).toContain("Palette export.sqx");
      expect(drawn).toContain("File · SQX · 4 KB");
    }
  });

  it("fits a link's title over its site on its short card, at every size (lane LS1)", () => {
    const item = of({
      kind: "url",
      title: "Type specimens from the foundry archive, every weight and width",
      url: "https://www.example.com/specimens/archive",
    });
    // Two lines at every size: Small cut it to one (lane LF2).
    const lines = { small: 2, medium: 2, large: 2 } as const;
    for (const size of ["small", "medium", "large"] as const) {
      for (const clear of [false, true]) {
        const drawn = html(cardWordsOf(item, size)?.render(229, plainHeight(size, clear), clear));
        expect(drawn.indexOf("sq-card-words-glyph")).toBeLessThan(
          drawn.indexOf("sq-card-words-end"),
        );
        expect(drawn).toContain(`-webkit-line-clamp:${lines[size]}`);
        expect(drawn).toContain("example.com");
      }
    }
  });

  it("makes a card with no picture as tall as its words: glyph, name lines and line", () => {
    // 10 + 20 + 8, two 20 px name lines, a 16 px meta line and its 4 px gap, 10.
    expect(plainHeight("small", false)).toBe(108);
    // 4 px more room under the glyph; lines of 21 and 17 at Medium, 24 and 20 at Large.
    expect(plainHeight("medium", false)).toBe(115);
    expect(plainHeight("large", false)).toBe(124);
    // The Trash's caption keeps its 48 px at the foot.
    expect(plainHeight("medium", true)).toBe(153);
  });

  it("steps the words' type with the card size, 13 / 14 / 16 px (lane LF2)", () => {
    const px = { small: 13, medium: 14, large: 16 } as const;
    for (const item of [
      of({ kind: "note", note: "Warmer red for the spring poster" }),
      of({ kind: "url", title: "Type specimens", url: "https://example.com/a" }),
      of({ kind: "file", fileName: "Palette export.sqx", byteSize: 4000 }),
    ]) {
      for (const size of ["small", "medium", "large"] as const) {
        const drawn = html(cardWordsOf(item, size)?.render(229, 300, false));
        expect(drawn).toContain(`--sq-card-words-size:${px[size]}px`);
      }
    }
  });

  it("gives a file's name two lines at Small before it cuts the middle (lane LF2)", () => {
    const name = "Moodboard references, spring issue.sqx";
    const item = of({ kind: "file", fileName: name, byteSize: 4000 });
    const drawn = html(cardWordsOf(item, "small")?.render(180, plainHeight("small", false), false));
    expect(drawn).toContain("-webkit-line-clamp:2");
    expect(drawn).toContain(name);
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
    // In Large's 24 px lines.
    expect(linesFor(195, false, 0, 24)).toBe(7);
  });

  it("gives a note its whole lines and room under them where longer words fade (lane NS1)", () => {
    // Small's plain card: four 20 px lines, and 18 px under them that reach into the inset.
    expect(noteBox(plainHeight("small", false), false)).toEqual({ lines: 4, height: 98 });
    // Large's: four 24 px lines.
    expect(noteBox(plainHeight("large", false), false, 0, 24)).toEqual({ lines: 4, height: 114 });
    // Never less than 0.7 of a line of room: with 10 px to spare a line gives way to it.
    expect(noteBox(100, false)).toEqual({ lines: 3, height: 80 });
    // A title above, a captioned card's clear bottom, and a card too small for a line.
    expect(noteBox(195, false, 20)).toEqual({ lines: 7, height: 160 });
    expect(noteBox(195, true)).toEqual({ lines: 6, height: 140 });
    expect(noteBox(10, true)).toEqual({ lines: 1, height: 20 });
    const drawn = html(
      cardWordsOf(of({ kind: "note", note: "Warmer red" }), "small")?.render(180, 108, false),
    );
    // Solid over its lines, fading under them; no ellipsis.
    expect(drawn).toContain("height:98px");
    expect(drawn).toContain("--sq-card-words-solid:80px");
    expect(drawn).not.toContain("line-clamp");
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
