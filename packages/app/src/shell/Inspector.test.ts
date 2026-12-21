import type { Collection, Item } from "@squurl/api/types";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Inspector } from "./Inspector.tsx";
import { tagName } from "./labels.ts";

// A name an agent or an import chose: a bidi override, a zero-width space and far too long.
const HOSTILE = `\u202Egnp.exe\u200B ${"x".repeat(300)}`;

const item = {
  id: "itm_01",
  kind: "image",
  width: 10,
  height: 10,
  addedAt: "2026-03-04T12:00:00.000Z",
  updatedAt: "2026-03-04T12:00:00.000Z",
  viewCount: 0,
  rev: 1,
  tags: [{ id: "tag_01", name: HOSTILE }],
  collectionIds: ["col_01"],
} as unknown as Item;
const collections = [{ id: "col_01", name: HOSTILE }] as unknown as Collection[];

const render = (it: Item = item) =>
  renderToStaticMarkup(
    createElement(Inspector, {
      item: it,
      collections,
      onRename: async () => {},
      onNote: async () => {},
      tags: [],
      edits: {
        addTag: async () => {},
        removeTag: async () => {},
        addToCollection: async () => {},
        removeFromCollection: async () => {},
        newCollection: () => {},
      },
      onClose: () => {},
    }),
  );

describe("tag names", () => {
  it("are cleaned and cut like any untrusted name", () => {
    const name = tagName({ name: HOSTILE });
    expect(name).not.toMatch(/[\u202E\u200B]/u);
    expect(name.startsWith("gnp.exe")).toBe(true);
    expect(Array.from(name).length).toBeLessThanOrEqual(60);
    expect(tagName({ name: "\u200B " })).toBe("Tag");
  });

  it("never cut through an emoji or a combining mark, and fall back when nothing is left", () => {
    const family = "👨\u200D👩\u200D👧";
    for (const tail of [family, "é", "🇫🇷"]) {
      const name = tagName({ name: `${"x".repeat(58)}${tail.repeat(5)}` });
      expect(name.endsWith("…")).toBe(true);
      expect(name.slice(0, -1)).toBe(`${"x".repeat(58)}${tail}`);
    }
    for (const empty of ["", "   ", "\n\t", "\u202E\u2066", "\u200B\uFEFF"]) {
      expect(tagName({ name: empty })).toBe("Tag");
    }
    expect(tagName({ name: "line\nbreak" })).toBe("line break");
  });

  it("reach the Inspector only cleaned", () => {
    const html = render();
    expect(html).not.toMatch(/[\u202E\u200B]/u);
    expect(html).not.toContain("x".repeat(250));
    expect(html).toContain(tagName({ name: HOSTILE }));
  });
});

describe("the source", () => {
  it("is left out when the item has no source link", () => {
    const html = render({ ...item, fileName: "poster.png" } as Item);
    expect(html).not.toContain("Source");
    expect(html).not.toContain("Added in Squurl");
  });

  it("shows a source title only cleaned, and the host when nothing is left", () => {
    const url = "https://example.com/a";
    expect(render({ ...item, sourceUrl: url, sourceTitle: HOSTILE } as Item)).not.toMatch(
      /[\u202E\u200B]/u,
    );
    expect(render({ ...item, sourceUrl: url, sourceTitle: "\u200B" } as Item)).toContain(
      ">example.com</a>",
    );
  });
});

describe("a link's address", () => {
  const url = "https://studio.example.com/work/harbour-festival-posters";
  const link = { ...item, kind: "url", url, sourceUrl: url } as Item;

  it("is shown once under Link when the link was saved on its own", () => {
    const html = render(link);
    expect(html).toContain("<h3>Link</h3>");
    expect(html).not.toContain("Source");
    expect(html).not.toContain("Found on");
    const text = html.replace(/<[^>]+>/g, "|");
    expect(text.split("studio.example.com|/|work|/|harbour-festival-posters").length).toBe(2);
    // left to right, the site and each segment isolated
    expect(html).toMatch(/dir="ltr"[^>]*><bdi>studio\.example\.com<\/bdi>\/<bdi>work<\/bdi>/);
    expect(html).toContain(`href="${url}"`);
  });

  it("adds the found-on site, cleaned, when the page differs", () => {
    const html = render({
      ...link,
      kind: "post",
      sourceUrl: "https://www.journal.example.org/2026/11/notes",
      sourceTitle: HOSTILE,
    } as Item);
    expect(html).toContain("Found on");
    expect(html).toContain("><bdi>journal.example.org</bdi></a>");
    expect(html).toContain('href="https://www.journal.example.org/2026/11/notes"');
    expect(html).not.toMatch(/[\u202E\u200B]/u);
  });

  it("falls back to Source for a link with no address of its own", () => {
    const html = render({ ...link, url: undefined } as Item);
    expect(html).toContain("<h3>Source</h3>");
    expect(html).not.toContain("<h3>Link</h3>");
  });
});

describe("the Inspector names each kind as its card does (lane IN1)", () => {
  const plain = { ...item, tags: [], collectionIds: [] } as unknown as Item;
  const titleOf = (html: string) => /<textarea[^>]*aria-label="Title"[^>]*>/.exec(html)?.[0] ?? "";
  const url = "https://www.example.org/notes/grids-and-margins";

  it("gives a link without a title, a PDF and a file the names their cards show", () => {
    const cases: [Partial<Item>, string][] = [
      [{ kind: "url", url, sourceUrl: url }, "example.org/notes/grids-and-margins"],
      [
        { kind: "file", mime: "application/pdf", fileName: "Spring poster brief.pdf" },
        "Spring poster brief.pdf",
      ],
      [{ kind: "file", mime: "application/zip", fileName: "fonts.zip" }, "fonts.zip"],
    ];
    for (const [fields, name] of cases) {
      const field = titleOf(render({ ...plain, ...fields } as Item));
      expect(field).toContain(`placeholder="${name}"`);
      expect(field).toContain("data-named");
    }
  });

  it("says Untitled only when nothing names the item", () => {
    const field = titleOf(render(plain));
    expect(field).toContain('placeholder="Untitled"');
    expect(field).not.toContain("data-named");
  });

  it("leaves out rows that do not apply: a note and a PDF have no pixel size", () => {
    const note = render({
      ...plain,
      kind: "note",
      note: "Warmer red",
      width: 800,
      height: 600,
    } as Item);
    expect(note).not.toContain("800 × 600");
    expect(note).not.toContain("<dt>Size</dt>");
    const pdf = render({
      ...plain,
      kind: "file",
      mime: "application/pdf",
      fileName: "brief.pdf",
      width: 612,
      height: 792,
      byteSize: 594,
    } as Item);
    expect(pdf).not.toContain("612 × 792");
    expect(pdf).toContain("594 bytes");
  });

  it("shows a note's words once: on its page, not again under Note", () => {
    const note = render({ ...plain, kind: "note", note: "Warmer red for the poster" } as Item);
    expect(note).not.toContain("Warmer red for the poster</textarea>");
    expect(note).not.toContain('id="sq-inspector-note"');
    expect(render(plain)).toContain('id="sq-inspector-note"');
  });
});
