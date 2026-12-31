import type { Item } from "@squurl/api/types";
import { createElement, Fragment, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  addressFor,
  cardText,
  cardWordsOf,
  isBigNote,
  nameFor,
  noteBox,
  noteHeightOf,
  noteLines,
  oneLine,
  openingOf,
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
const SIZES = ["small", "medium", "large"] as const;
/** The words drawn, the card's own parts divided by "|". */
const textOf = (drawn: string) =>
  drawn
    .replace(/^<div[^>]*>|<\/div>$/g, "")
    .replace(/<svg.*?<\/svg>/g, "")
    .replace(/<\/div>/g, "|")
    .replace(/<[^>]*>/g, "")
    .replace(/\|$/, "");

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

  it("leads a file with its extension, then its name and its size, at every size", () => {
    const item = of({ kind: "file", fileName: "Palette export.sqx", byteSize: 4000 });
    for (const size of SIZES) {
      const drawn = html(cardWordsOf(item, size)?.render(229, plainHeight(size, false), false));
      expect(textOf(drawn)).toBe("SQX|Palette export.sqx|4 KB");
    }
    const missing = html(cardWordsOf(item, "medium", true)?.render(229, 122, false));
    expect(textOf(missing)).toBe(`SQX|Palette export.sqx|${CARD_FILE_MISSING}`);
  });

  it("sets a bare link as its address, the site in ink and the path beside it", () => {
    const item = of({ kind: "url", url: "https://www.example.org/notes/grids-and-margins?x=1" });
    const drawn = html(cardWordsOf(item, "medium")?.render(229, 122, false));
    expect(textOf(drawn)).toBe("example.org/notes/grids-and-margins|Link");
    expect(drawn).toContain("<b>example.<wbr/>org</b>/<wbr/>");
    // Large, as it fits two lines; the same address in a narrow Small card is a step down.
    expect(drawn).toContain("data-big");
    expect(html(cardWordsOf(item, "small")?.render(150, 110, false))).not.toContain("data-big");
  });

  it("sets a link with a title as its title over its site", () => {
    const url = "https://www.example.com/specimens/archive";
    const short = of({ kind: "url", title: "Type specimens", url });
    const drawn = html(cardWordsOf(short, "medium")?.render(229, 122, false));
    expect(textOf(drawn)).toBe("Type specimens|example.com");
    expect(drawn).toContain("data-big");
    const long = of({
      kind: "post",
      title: "Type specimens from the foundry archive, every weight and width",
      url,
    });
    const down = html(cardWordsOf(long, "medium")?.render(229, 122, false));
    expect(down).not.toContain("data-big");
    expect(down).toContain("-webkit-line-clamp:3");
  });

  it("gives words their direction, and an address its own", () => {
    const arabic = "\u0643\u062a\u0627\u0628 \u0639\u0646 \u0627\u0644\u062e\u0637";
    const note = html(
      cardWordsOf(of({ kind: "note", note: arabic }), "small")?.render(180, 66, false),
    );
    expect(note).toContain('dir="auto"');
    const url = "https://example.com/%D9%85%D9%84/%D8%B1%D8%A8";
    const link = html(cardWordsOf(of({ kind: "url", url }), "medium")?.render(229, 122, false));
    expect(link).toContain('dir="ltr"');
    expect(link.match(/<bdi>/g)).toHaveLength(2);
  });

  it("makes a card with no picture as tall as its words: extension, two name lines and size", () => {
    // 14 + 32 + 9, two 18 px name lines, 1, a 16 px meta line, 14.
    expect(plainHeight("medium", false)).toBe(122);
    expect(plainHeight("small", false)).toBe(110);
    expect(plainHeight("large", false)).toBe(145);
    // The Trash's caption keeps its 48 px at the foot.
    expect(plainHeight("medium", true)).toBe(156);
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
    expect(t).toMatchObject({ kind: "note", title: "Kerning notes", text: "One\n\nTwo three" });
  });

  it("starts a note with no title at its text, and one of one word is that word", () => {
    expect(cardText(of({ kind: "note", note: "Kerning" }))).toMatchObject({
      kind: "note",
      title: "",
      text: "Kerning",
    });
    // A note with a title and no words is its title, set as they would be.
    expect(cardText(of({ kind: "note", title: "Kerning" }))).toMatchObject({
      title: "",
      text: "Kerning",
    });
  });

  it("takes how much text a note holds from its record", () => {
    expect(cardText(of({ kind: "note", note: "a", textAmount: 1020 }))).toMatchObject({
      amount: 1020,
    });
    expect(cardText(of({ kind: "note", note: "a" }))).toMatchObject({ amount: 0 });
  });

  it("keeps only the start of a very long note", () => {
    const t = cardText(of({ kind: "note", note: "word ".repeat(4000) }));
    expect(t?.kind === "note" && t.text.length).toBeLessThanOrEqual(4000);
  });

  it("gives a link its title and site, or its address with no title", () => {
    const url = "https://www.example.com/type-specimens?x=1";
    expect(cardText(of({ kind: "url", title: "Type specimens", url }))).toEqual({
      kind: "link",
      title: "Type specimens",
      url,
      foot: "example.com",
    });
    expect(cardText(of({ kind: "post", url }))).toEqual({
      kind: "link",
      title: "",
      url,
      foot: "Post",
    });
  });

  it("gives a link from before addresses were kept its title and what it is", () => {
    expect(cardText(of({ kind: "url", title: "Old" }))).toEqual({
      kind: "link",
      title: "Old",
      url: "",
      foot: "Link",
    });
  });

  it("gives a file its extension, its name and its size", () => {
    const t = cardText(
      of({ kind: "file", fileName: "reel.mkv", mime: "application/octet-stream", byteSize: 0 }),
    );
    expect(t).toEqual({ kind: "file", lead: "MKV", name: "reel.mkv", meta: "0 bytes" });
    // No extension: its type, else that it is a file.
    expect(cardText(of({ kind: "file", fileName: "notes", mime: "text/plain" }))).toMatchObject({
      lead: "Text",
    });
    expect(cardText(of({ kind: "file", fileName: "README" }))).toMatchObject({
      lead: "File",
      meta: "File",
    });
  });

  it("says that a file with no frame is a video", () => {
    const t = cardText(
      of({ kind: "video", fileName: "clip.avi", mime: "video/avi", byteSize: 117_000 }),
    );
    expect(t).toEqual({ kind: "file", lead: "AVI", name: "clip.avi", meta: "Video · 117 KB" });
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

describe("a note's height", () => {
  it("sets up to about a sentence large, in up to three lines of its own", () => {
    expect(isBigNote(20)).toBe(true);
    expect(isBigNote(30)).toBe(true);
    expect(isBigNote(31)).toBe(false);
    expect(isBigNote(2012)).toBe(true);
    expect(isBigNote(3012)).toBe(false);
  });

  it("comes from how much text there is and the column alone", () => {
    // Two colors and the paper. Nothing else. (18 ems) at 229 px, large; a paragraph of 72 ems.
    expect(noteLines(18, 229, "medium")).toBe(3);
    expect(noteLines(72, 229, "medium")).toBe(6);
    expect(noteLines(72, 380, "large")).toBe(4);
    // A list grows with its lines, a paragraph with its length.
    expect(noteLines(5025, 229, "medium")).toBe(6);
    expect(noteLines(5120, 229, "medium")).toBe(13);
    expect(noteLines(5025, 474, "large")).toBe(6);
    expect(noteLines(3, 229, "medium")).toBe(1);
    // No card is taller than twelve lines, nor taller than it is wide.
    expect(noteHeightOf("large", false)(700, 474)).toBe(18 + 12 * 24 + 18);
    expect(noteHeightOf("medium", false)(700, 229)).toBe(14 + 9 * 21 + 14);
  });

  it("never makes a card taller than wide, nor shorter with more text", () => {
    for (const size of SIZES) {
      for (const clear of [false, true]) {
        const of = noteHeightOf(size, clear);
        for (let w = 150; w <= 580; w += 10) {
          for (let ems = 32; ems < 700; ems += 7) {
            expect(of(ems + 7, w)).toBeGreaterThanOrEqual(of(ems, w));
            expect(of(ems, w)).toBeLessThanOrEqual(w);
          }
        }
      }
    }
  });

  it("opens a longer one with its title or its first line, and a list with neither", () => {
    expect(openingOf("Kerning", "One\nTwo")).toEqual({ lead: "Kerning", rest: "One\nTwo" });
    expect(openingOf("", "Notes from the visit.\n\nThe reds are not one red.")).toEqual({
      lead: "Notes from the visit.",
      rest: "The reds are not one red.",
    });
    expect(openingOf("", "One long paragraph")).toEqual({ lead: "One long paragraph", rest: "" });
    expect(openingOf("", "grey card\nloupe\ncrops")).toEqual({
      lead: "",
      rest: "grey card\nloupe\ncrops",
    });
    // By the characters that were counted it would fit the wider card; it holds more than those.
    const note = of({ kind: "note", note: "Warmer red. ".repeat(80), textAmount: 330 });
    for (const [size, w, h] of [
      ["medium", 229, 217],
      ["large", 474, 324],
    ] as const)
      expect(html(cardWordsOf(note, size)?.render(w, h, false))).toContain("sq-card-note-lead");
  });

  it("is a card for one word, and keeps the bottom clear for a caption", () => {
    expect(noteHeightOf("medium", false)(4, 229)).toBe(14 + 2 * 25 + 14);
    expect(noteHeightOf("medium", true)(4, 229)).toBe(14 + 2 * 25 + 48);
    // The same function for the same answer: the grid lays out again when it changes.
    expect(noteHeightOf("small", true)).toBe(noteHeightOf("small", true));
    expect(noteHeightOf("small", true)).not.toBe(noteHeightOf("small", false));
  });

  it("holds the lines it was made for, and room under them where longer words fade", () => {
    for (const size of SIZES) {
      for (const clear of [false, true]) {
        for (const amount of [18, 72, 5025]) {
          const h = noteHeightOf(size, clear)(amount, 320);
          const box = noteBox(h, clear, size, isBigNote(amount));
          expect(box.lines).toBe(Math.max(2, noteLines(amount, 320, size)));
          expect(box.height).toBeGreaterThan(box.solid);
        }
      }
    }
    // A title above takes a line; a card too small for one still shows one.
    expect(noteBox(154, false, "medium", false, 1).lines).toBe(5);
    expect(noteBox(10, true, "medium", false).lines).toBe(1);
    const drawn = html(
      cardWordsOf(of({ kind: "note", note: "Warmer red", textAmount: 72 }), "medium")?.render(
        229,
        154,
        false,
      ),
    );
    expect(drawn).toContain("max-height:140px");
    expect(drawn).toContain("--sq-card-solid:126px");
    expect(drawn).not.toContain("line-clamp");
  });
});

describe("a name or an address in its card", () => {
  it("keeps a file name whole while it fits, else cuts its middle and keeps its extension", () => {
    const name = "Moodboard references, spring issue.sqx";
    expect(nameFor(name, 229, "medium")).toBe(name);
    const long = `${"a".repeat(295)}z.mkv`;
    const cut = nameFor(long, 260, "medium");
    expect(cut.length).toBeLessThan(80);
    expect(cut.startsWith("aaaa")).toBe(true);
    expect(cut.endsWith("z.mkv")).toBe(true);
    expect(cut).toContain("…");
  });

  it("keeps an address whole while it fits, else its site and its end", () => {
    const short = "https://example.org/notes/grids-and-margins";
    expect(addressFor(short, 229, "medium").join("/")).toBe("example.org/notes/grids-and-margins");
    const long =
      "https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_grid_layout/Basic_concepts_of_grid_layout";
    expect(addressFor(long, 474, "large").join("/")).toBe(long.slice("https://".length));
    for (const [size, w] of [
      ["small", 150],
      ["small", 180],
      ["medium", 229],
    ] as const) {
      const parts = addressFor(long, w, size);
      expect(parts[0]).toBe("developer.mozilla.org");
      expect(parts[1]).toBe("…");
      expect(parts.at(-1)).toMatch(/layout$/);
    }
  });

  it("gives a card's name in one line: the title, the address, the name or the note's first", () => {
    const note = (title: string, text: string) => oneLine({ kind: "note", title, text, amount: 0 });
    expect(note("", "First\nSecond")).toBe("First");
    expect(note("T", "First")).toBe("T");
    expect(oneLine({ kind: "link", title: "", url: "https://a.com/b", foot: "Link" })).toBe(
      "a.com/b",
    );
    expect(oneLine({ kind: "file", lead: "MKV", name: "reel.mkv", meta: "" })).toBe("reel.mkv");
  });
});
