import type { Collection, Item } from "@squurl/api/types";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Inspector } from "./Inspector.tsx";
import { tagName } from "./labels.ts";

// A name an agent or an import chose: a bidi override, a zero-width space and far too long.
const HOSTILE = `‮gnp.exe​ ${"x".repeat(300)}`;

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
    createElement(Inspector, { item: it, collections, onRename: () => {}, onClose: () => {} }),
  );

describe("tag names", () => {
  it("are cleaned and cut like any untrusted name", () => {
    const name = tagName({ name: HOSTILE });
    expect(name).not.toMatch(/[‮​]/u);
    expect(name.startsWith("gnp.exe")).toBe(true);
    expect(Array.from(name).length).toBeLessThanOrEqual(60);
    expect(tagName({ name: "​ " })).toBe("Tag");
  });

  it("never cut through an emoji or a combining mark, and fall back when nothing is left", () => {
    const family = "👨‍👩‍👧";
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
    expect(html).not.toMatch(/[‮​]/u);
    expect(html).not.toContain("x".repeat(250));
    expect(html).toContain(tagName({ name: HOSTILE }));
  });
});

describe("the source", () => {
  it("shows a file name only cleaned, and a blank one as added in Squurl", () => {
    const html = render({ ...item, fileName: HOSTILE } as Item);
    expect(html).not.toMatch(/[\u202E\u200B]/u);
    expect(html).not.toContain("x".repeat(250));
    expect(render({ ...item, fileName: "\u200B " } as Item)).toContain("Added in Squurl");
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
